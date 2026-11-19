from __future__ import annotations

import gzip
import json
import uuid
from copy import deepcopy
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pytest
from werkzeug.test import EnvironBuilder
from werkzeug.wrappers import Request

from backend.backend_config import DEFAULT_LOGBOOK
from backend.shared_trip_archive import ArchiveMedia
from backend.sync_client import SyncRemoteError
from backend.sync_service import LogbookSyncService, SyncError
from conftest import FishTestApp, make_app


SERVER_URL = "https://sync.test"


def _json(status: int, payload: dict) -> tuple[int, dict[str, str], bytes]:
    return status, {"content-type": "application/json"}, json.dumps(payload).encode("utf-8")


class FakeSyncServer:
    """In-memory stand-in for the website's ``/api/v1/sync`` API (one vault)."""

    def __init__(self) -> None:
        self.revision = 0
        self.document: dict | None = None
        self.updated_by: str | None = None
        self.devices: dict[str, dict] = {}
        self.pairings: set[str] = set()
        self.media: dict[tuple[str, str], dict] = {}
        self.max_media_bytes = 95 * 1024 * 1024
        self.before_put_logbook = None

    def publish(self, document: dict, device_name: str = "Phone") -> None:
        self.revision += 1
        self.document = deepcopy(document)
        self.updated_by = device_name

    def _new_device(self, payload: dict) -> dict:
        device = {
            "id": uuid.uuid4().hex,
            "name": payload.get("deviceName") or "Device",
            "platform": payload.get("platform") or "other",
            "token": uuid.uuid4().hex,
        }
        self.devices[device["token"]] = device
        return {
            "vaultId": "vault",
            "deviceId": device["id"],
            "deviceName": device["name"],
            "token": device["token"],
            "revision": self.revision,
        }

    def __call__(self, method: str, url: str, headers: dict[str, str], body: bytes | None):
        assert url.startswith(f"{SERVER_URL}/api/v1/sync/")
        path = urlsplit(url).path.removeprefix("/api/v1/sync")
        payload = json.loads(body) if body and headers.get("Content-Type") == "application/json" and "Content-Encoding" not in headers else {}
        if method == "POST" and path == "/vaults":
            return _json(201, self._new_device(payload))
        if method == "POST" and path == "/pairings/claim":
            if payload.get("code") not in self.pairings:
                return _json(404, {"error": "That pairing code is not valid or has expired."})
            self.pairings.discard(payload["code"])
            return _json(201, self._new_device(payload))
        device = self.devices.get(headers.get("Authorization", "").removeprefix("Bearer "))
        if device is None:
            return _json(401, {"error": "This device is no longer connected."})
        if method == "GET" and path == "/status":
            return _json(200, {
                "revision": self.revision,
                "devices": [
                    {"id": item["id"], "name": item["name"], "platform": item["platform"], "current": item is device}
                    for item in self.devices.values()
                ],
                "limits": {"maxMediaBytes": self.max_media_bytes},
            })
        if method == "POST" and path == "/pairings":
            code = f"CODE-{len(self.pairings) + 1:04d}"
            self.pairings.add(code)
            return _json(201, {"code": code, "expiresAt": "2099-01-01T00:00:00Z", "expiresInSeconds": 600})
        if method == "DELETE" and path.startswith("/devices/"):
            device_id = unquote(path.removeprefix("/devices/"))
            self.devices = {token: item for token, item in self.devices.items() if item["id"] != device_id}
            return _json(200, {"revoked": True, "vaultDeleted": not self.devices})
        if method == "GET" and path == "/logbook":
            if headers.get("If-None-Match") == f'"{self.revision}"':
                return 304, {}, b""
            return _json(200, {"revision": self.revision, "document": deepcopy(self.document), "updatedBy": self.updated_by})
        if method == "PUT" and path == "/logbook":
            if self.before_put_logbook:
                hook, self.before_put_logbook = self.before_put_logbook, None
                hook()
            if headers.get("If-Match") != f'"{self.revision}"':
                return _json(412, {"error": "Stale revision", "revision": self.revision})
            self.publish(json.loads(gzip.decompress(body)), device["name"])
            return _json(200, {"revision": self.revision})
        if method == "GET" and path == "/media":
            return _json(200, {"media": [
                {"category": key[0], "filename": key[1], "metadata": item["metadata"], "hasPreview": item["preview"] is not None}
                for key, item in self.media.items()
            ]})
        if path.startswith("/media/"):
            category, filename, *rest = [unquote(part) for part in path.removeprefix("/media/").split("/")]
            if method == "PUT":
                request = Request(EnvironBuilder(
                    method="PUT", data=body, headers={"Content-Type": headers["Content-Type"]}
                ).get_environ())
                content = request.files["file"].read()
                if len(content) > self.max_media_bytes:
                    return _json(413, {"error": "File is too large."})
                preview = request.files.get("preview")
                self.media[(category, filename)] = {
                    "content": content,
                    "metadata": json.loads(request.form.get("metadata") or "{}"),
                    "preview": preview.read() if preview else None,
                }
                return _json(201, {"category": category, "filename": filename})
            item = self.media.get((category, filename))
            if item is None or (rest and item["preview"] is None):
                return _json(404, {"error": "Not found"})
            return 200, {}, item["preview"] if rest else item["content"]
        return _json(404, {"error": f"Unexpected {method} {path}"})


@pytest.fixture
def server() -> FakeSyncServer:
    return FakeSyncServer()


def device(root: Path, server: FakeSyncServer) -> tuple[FishTestApp, LogbookSyncService]:
    root.mkdir(parents=True, exist_ok=True)
    fish = make_app(root)
    service = LogbookSyncService(fish.config.data_dir, fish.app.extensions["fish.storage"], SERVER_URL, transport=server)
    fish.app.extensions["fish.sync"] = service
    return fish, service


def v2(**collections) -> dict:
    return {**deepcopy(DEFAULT_LOGBOOK), **collections}


def trip(trip_id: str, **fields) -> dict:
    return {"id": trip_id, "title": trip_id, "catches": [], "lostFish": [], **fields}


def document(fish: FishTestApp) -> dict:
    return deepcopy(fish.logbook.read().document)


def save(fish: FishTestApp, updated: dict) -> None:
    fish.logbook.write(updated, fish.logbook.read().revision or None)


def trip_ids(fish: FishTestApp) -> list[str]:
    return [item["id"] for item in document(fish)["trips"]]


def paired(tmp_path: Path, server: FakeSyncServer, shared: dict) -> tuple[FishTestApp, LogbookSyncService, FishTestApp, LogbookSyncService]:
    first, first_sync = device(tmp_path / "first", server)
    second, second_sync = device(tmp_path / "second", server)
    save(first, shared)
    first_sync.create_vault("First")
    first_sync.run()
    second_sync.join_vault(first_sync.create_pairing_code()["code"], "Second", "use-remote")
    second_sync.run()
    return first, first_sync, second, second_sync


def test_two_computers_share_records_and_media(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync = device(tmp_path / "first", server)
    second, second_sync = device(tmp_path / "second", server)
    photo = {"id": "p1", "category": "trip-photos", "filename": "photo.png", "mediaType": "image"}
    first.app.extensions["fish.storage"].media.import_shared_media(
        [ArchiveMedia("trip-photos", "photo.png", b"png-bytes", {"name": "Dock.png", "previewFilename": "photo.jpg"}, b"preview")],
        lambda: first.logbook.write(v2(trips=[trip("first-trip", notePhotos=[photo])]), None),
    )
    save(second, v2(trips=[trip("second-trip")]))

    first_sync.create_vault("First computer")
    created = first_sync.run()
    assert created["pushed"] is True and created["uploadedMedia"] == 1
    assert server.media[("trip-photos", "photo.png")]["preview"] == b"preview"

    second_sync.join_vault(first_sync.create_pairing_code()["code"], "Second computer", "merge")
    joined = second_sync.run()
    assert joined["pulled"] is True and joined["pushed"] is True and joined["downloadedMedia"] == 1
    assert sorted(trip_ids(second)) == ["first-trip", "second-trip"]
    copied = second.app.extensions["fish.storage"].media.shared_archive_item("trip-photos", "photo.png")
    assert copied.content == b"png-bytes"
    assert copied.preview == b"preview"
    assert copied.metadata["name"] == "Dock.png"

    first_sync.run()
    assert sorted(trip_ids(first)) == ["first-trip", "second-trip"]
    assert first_sync.status()["baseRevision"] == second_sync.status()["baseRevision"] == server.revision

    unchanged = first_sync.run()
    assert unchanged["changed"] is False


def test_conflicting_edits_are_listed_and_can_be_switched(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("t1", notes="")]))
    edited = document(first)
    edited["trips"][0]["title"] = "First title"
    save(first, edited)
    first_sync.run()
    edited = document(second)
    edited["trips"][0].update(title="Second title", notes="Second notes")
    save(second, edited)

    result = second_sync.run()

    assert result["conflicts"] == 1
    assert document(second)["trips"][0] == {**edited["trips"][0], "title": "Second title"}
    [conflict] = second_sync.status()["conflicts"]
    assert conflict["kept"] == "local"
    assert conflict["remoteDevice"] == "First"
    assert conflict["remoteValue"] == "First title"

    second_sync.resolve_conflict(conflict["id"])
    assert document(second)["trips"][0]["title"] == "First title"
    assert second_sync.status()["conflicts"] == []
    second_sync.run()
    first_sync.run()
    assert document(first)["trips"][0] == {**edited["trips"][0], "title": "First title"}


def test_upload_after_another_device_synced_first_is_merged_again(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, _second, _second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    save(first, {**document(first), "trips": [*document(first)["trips"], trip("from-first")]})

    def phone_syncs_first() -> None:
        server.publish({**server.document, "trips": [*server.document["trips"], trip("from-phone")]})

    server.before_put_logbook = phone_syncs_first
    first_sync.run()

    assert sorted(item["id"] for item in server.document["trips"]) == ["from-first", "from-phone", "shared"]
    assert sorted(trip_ids(first)) == ["from-first", "from-phone", "shared"]


def test_edit_on_this_computer_during_a_sync_is_kept(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, _second, _second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    server.publish({**server.document, "trips": [*server.document["trips"], trip("from-phone")]})
    original_write = first.logbook.write
    edits = []

    def write_with_concurrent_edit(updated: dict, expected_revision: str | None) -> str:
        if not edits:
            current = document(first)
            edits.append(original_write({**current, "trips": [*current["trips"], trip("typed-meanwhile")]}, expected_revision))
        return original_write(updated, expected_revision)

    first.logbook.write = write_with_concurrent_edit
    first_sync.run()

    assert sorted(trip_ids(first)) == ["from-phone", "shared", "typed-meanwhile"]
    assert sorted(item["id"] for item in server.document["trips"]) == ["from-phone", "shared", "typed-meanwhile"]


def test_replace_options_choose_one_side(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    save(first, v2(trips=[trip("only-first")]))
    save(second, v2(trips=[trip("only-second")]))

    first_sync.run("use-local")
    assert [item["id"] for item in server.document["trips"]] == ["only-first"]
    second_sync.run("use-remote")
    assert trip_ids(second) == ["only-first"]


def test_media_too_large_or_not_uploaded_yet_is_retried(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync = device(tmp_path / "first", server)
    second, second_sync = device(tmp_path / "second", server)
    photo = {"id": "p1", "category": "trip-photos", "filename": "big.jpg", "mediaType": "image"}
    first.app.extensions["fish.storage"].media.import_shared_media(
        [ArchiveMedia("trip-photos", "big.jpg", b"0123456789", {"name": "big.jpg"})],
        lambda: first.logbook.write(v2(trips=[trip("t", notePhotos=[photo])]), None),
    )
    server.max_media_bytes = 5
    first_sync.create_vault("First")
    first_sync.run()
    assert "big.jpg is larger than" in first_sync.status()["warnings"][0]

    second_sync.join_vault(first_sync.create_pairing_code()["code"], "Second", "use-remote")
    second_sync.run()
    assert trip_ids(second) == ["t"]
    assert second_sync.status()["warnings"]
    assert second.app.extensions["fish.storage"].media.shared_archive_item("trip-photos", "big.jpg") is None

    server.max_media_bytes = 1024
    assert first_sync.run()["uploadedMedia"] == 1
    assert second_sync.run()["downloadedMedia"] == 1
    assert second.app.extensions["fish.storage"].media.shared_archive_item("trip-photos", "big.jpg").content == b"0123456789"
    assert second_sync.status()["warnings"] == []


def test_removed_device_must_reconnect_and_disconnect_forgets_credentials(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, _second, second_sync = paired(tmp_path, server, v2())
    second_id = second_sync.status()["deviceId"]
    first_sync.revoke_device(second_id)

    with pytest.raises(SyncRemoteError):
        second_sync.run()
    status = second_sync.status()
    assert status["needsReconnect"] is True and status["lastError"]

    result = first_sync.disconnect()
    assert result["connected"] is False and result["warning"] is None
    assert server.devices == {}
    assert not (Path(first.config.data_dir) / "sync" / "base.json.gz").exists()
    with pytest.raises(SyncError):
        first_sync.run()


def test_sync_routes_require_csrf_hide_the_token_and_sync_in_the_background(tmp_path: Path, server: FakeSyncServer) -> None:
    fish, service = device(tmp_path / "desktop", server)
    save(fish, v2(trips=[trip("route-trip")]))

    assert fish.client.post("/api/sync/create", json={"deviceName": "Office"}).status_code == 403
    token = fish.csrf()
    bad_code = fish.client.post("/api/sync/pair", json={"code": "NOPE", "deviceName": "Office"}, headers={"X-CSRF-Token": token})
    assert bad_code.status_code == 400
    assert "not valid" in bad_code.get_json()["error"]

    created = fish.client.post("/api/sync/create", json={"deviceName": "Office"}, headers={"X-CSRF-Token": token})
    assert created.status_code == 202
    assert created.get_json()["connected"] is True
    if service._worker is not None:
        service._worker.join(10)

    status = fish.client.get("/api/sync").get_json()
    assert status["running"] is False
    assert status["lastSyncAt"] and status["lastError"] is None
    assert status["deviceName"] == "Office"
    assert "token" not in json.dumps(status)
    assert [item["id"] for item in server.document["trips"]] == ["route-trip"]

    code = fish.client.post("/api/sync/pairing-code", headers={"X-CSRF-Token": token})
    assert code.status_code == 201 and code.get_json()["code"]
    devices = fish.client.get("/api/sync/devices").get_json()["devices"]
    assert [item["name"] for item in devices] == ["Office"]
    again = fish.client.post("/api/sync/create", json={}, headers={"X-CSRF-Token": token})
    assert again.status_code == 409
