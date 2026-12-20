from __future__ import annotations

import gzip
import json
import os
import uuid
from copy import deepcopy
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

import pytest
from werkzeug.test import EnvironBuilder
from werkzeug.wrappers import Request

from backend.backend_config import DEFAULT_LOGBOOK
from backend.shared_trip_archive import ArchiveMedia
from backend.sync_client import SyncRemoteError
from backend.sync_patch import apply_changes, diff, digest
from backend.sync_service import LogbookSyncService, SyncError
from conftest import FishTestApp, make_app


SERVER_URL = "https://sync.test"


def _json(status: int, payload: dict) -> tuple[int, dict[str, str], bytes]:
    return status, {"content-type": "application/json"}, json.dumps(payload).encode("utf-8")


class FakeSyncServer:
    """In-memory stand-in for the website's ``/api/v1/sync`` relay (one vault).

    Like the website, it holds each revision's changes, full copies only while a
    device needs one, and uploaded media until every device has them; ``expire()``
    simulates the retention period passing.
    """

    def __init__(self) -> None:
        self.revision = 0
        # The latest logbook, rebuilt from every upload for assertions; ``rows`` is what the relay still holds.
        self.document: dict | None = None
        self.rows: dict[tuple[int, str], dict] = {}
        # What devices uploaded ("full", "changes" or "snapshot") and downloaded ("full" or "changes"), in order.
        self.uploads: list[str] = []
        self.downloads: list[str] = []
        self.corrupt_next_changes = False
        self.updated_by: str | None = None
        self.devices: dict[str, dict] = {}
        self.pairings: set[str] = set()
        self.media: dict[tuple[str, str], dict] = {}
        self.wants: dict[str, set[tuple[str, str]]] = {}
        self.forks: dict[int, int] = {}
        self.max_media_bytes = 95 * 1024 * 1024
        self.max_held_media: int | None = None
        self.before_put_logbook = None
        self.fail_acks = 0

    @property
    def stored(self) -> dict | None:
        return self.rows or None

    def publish(
        self, document: dict, device_name: str = "Phone", *, from_revision: int | None = None, changes: bool = False
    ) -> None:
        """Another device uploads ``document``: only its changes from the latest revision when
        ``changes``, otherwise a full copy (continuing from ``from_revision`` when given)."""
        if changes:
            self._store(self.revision + 1, "patch", {"changes": diff(self.document, document), "digest": digest(document)})
        else:
            if from_revision is not None and from_revision < self.revision:
                self.forks[self.revision + 1] = from_revision
            self._store(self.revision + 1, "full", document)
        self.revision += 1
        self.document = deepcopy(document)
        self.updated_by = device_name

    def _store(self, revision: int, kind: str, body: dict) -> None:
        self.rows[(revision, kind)] = {"body": deepcopy(body), "size": len(json.dumps(body))}

    def expire(self) -> None:
        self.rows.clear()
        self.media.clear()

    def _purge(self) -> None:
        oldest = min((item["synced"] for item in self.devices.values()), default=0)
        fulls = {revision for revision, kind in self.rows if kind == "full"}
        patches = {revision for revision, kind in self.rows if kind == "patch"}
        kept_full = max(fulls) if fulls and (max(fulls) > oldest or self.pairings) else None
        for revision in fulls:
            if kept_full is None or revision < kept_full:
                del self.rows[(revision, "full")]
        applied = oldest if kept_full is None else min(oldest, kept_full)
        restart = max((revision for revision in fulls if revision not in patches), default=0)
        for revision in patches:
            if revision <= applied or revision < restart:
                del self.rows[(revision, "patch")]
        self.media = {key: item for key, item in self.media.items() if item["recipients"]}

    def _plan(self, own: int) -> tuple[int | None, int] | None:
        """``(full copy revision or None, revision the patches start after)`` for a device at ``own``."""
        patches = {revision: row["size"] for (revision, kind), row in self.rows.items() if kind == "patch"}
        full = max(((revision, row["size"]) for (revision, kind), row in self.rows.items() if kind == "full"), default=None)

        def chain(start: int) -> int | None:
            needed = range(start + 1, self.revision + 1)
            return sum(patches[revision] for revision in needed) if all(revision in patches for revision in needed) else None

        own_cost = chain(own) if own >= 1 else None
        tail = chain(full[0]) if full is not None else None
        full_cost = full[1] + tail if full is not None and tail is not None else None
        if own_cost is not None and (full_cost is None or own_cost <= full_cost):
            return None, own
        if full is not None and full_cost is not None:
            return full[0], full[0]
        return None

    def _sources(self, device: dict, own: int) -> list[dict]:
        if own >= self.revision:
            return []
        others = [item for item in self.devices.values() if item is not device]
        holders = [item for item in others if item["synced"] >= self.revision]
        if holders:
            return holders
        newest = max((item["synced"] for item in others), default=0)
        return [item for item in others if item["synced"] == newest] if newest > own else []

    def _new_device(self, payload: dict) -> dict:
        device = {
            "id": uuid.uuid4().hex,
            "name": payload.get("deviceName") or "Device",
            "platform": payload.get("platform") or "other",
            "token": uuid.uuid4().hex,
            "synced": 0,
        }
        self.devices[device["token"]] = device
        return {
            "vaultId": "vault",
            "deviceId": device["id"],
            "deviceName": device["name"],
            "token": device["token"],
            "revision": self.revision,
        }

    @staticmethod
    def _revision_header(headers: dict[str, str], name: str) -> int | None:
        value = headers.get(name, "").strip('"')
        return int(value) if value.isdigit() else None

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
                    {"id": item["id"], "name": item["name"], "platform": item["platform"], "current": item is device,
                     "syncedRevision": item["synced"], "upToDate": item["synced"] >= self.revision}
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
            for item in self.media.values():
                item["recipients"].discard(device_id)
            self.wants.pop(device_id, None)
            self._purge()
            return _json(200, {"revoked": True, "vaultDeleted": not self.devices})
        if method == "GET" and path == "/logbook":
            known = self._revision_header(headers, "If-None-Match")
            own = known if known is not None and known <= self.revision else 0
            device["synced"] = own
            self._purge()
            if known == self.revision:
                share = self.revision > 0 and ((bool(self.pairings) and self._plan(0) is None) or any(
                    item["synced"] < self.revision and self._plan(item["synced"]) is None
                    for item in self.devices.values() if item is not device
                ))
                return 304, {"x-sync-share": "1" if share else "0"}, b""
            result = {"revision": self.revision, "updatedBy": self.updated_by, "stored": bool(self.rows),
                      "document": None, "documentRevision": None, "changes": []}
            plan = self._plan(own)
            if plan is not None:
                full_revision, start = plan
                if full_revision is not None:
                    result["document"] = deepcopy(self.rows[(full_revision, "full")]["body"])
                    result["documentRevision"] = full_revision
                    result["forked"] = bool(own) and any(begin < own < end for end, begin in self.forks.items())
                result["changes"] = [
                    {"revision": revision, **deepcopy(self.rows[(revision, "patch")]["body"])}
                    for revision in range(start + 1, self.revision + 1)
                ]
                if self.corrupt_next_changes and result["changes"]:
                    self.corrupt_next_changes = False
                    result["changes"][-1]["digest"] = "crc32:00000000:0"
                self.downloads.append("full" if full_revision is not None else "changes")
            elif self.revision:
                sources = self._sources(device, own)
                result["waitingFor"] = [item["name"] for item in sources]
                result["canUpload"] = not sources
            return _json(200, result)
        if method in {"PUT", "PATCH"} and path == "/logbook":
            if self.before_put_logbook:
                hook, self.before_put_logbook = self.before_put_logbook, None
                hook()
            if headers.get("If-Match") != f'"{self.revision}"':
                return _json(412, {"error": "Stale revision", "revision": self.revision})
            uploaded = json.loads(gzip.decompress(body))
            if method == "PATCH":
                if not self.revision:
                    return _json(409, {"error": "Upload the whole logbook before uploading changes to it."})
                updated = apply_changes(self.document, uploaded["changes"])
                assert digest(updated) == uploaded["digest"]
                self._store(self.revision + 1, "patch", uploaded)
                self.revision += 1
                self.document = updated
                self.updated_by = device["name"]
                self.uploads.append("changes")
                return _json(200, {"revision": self.revision})
            from_revision = None
            if self.revision and headers.get("X-Sync-Replace") != "1":
                own = min(self._revision_header(headers, "X-Sync-Base") or 0, self.revision)
                if own < self.revision and self._plan(own) is None:
                    sources = self._sources(device, own)
                    if sources:
                        names = [item["name"] for item in sources]
                        return _json(409, {"error": f"Waiting for {' and '.join(names)} to share the latest changes.", "waitingFor": names})
                    from_revision = own
            self.publish(uploaded, device["name"], from_revision=from_revision)
            self.uploads.append("full")
            self._purge()
            return _json(200, {"revision": self.revision})
        if method == "PUT" and path == "/logbook/snapshot":
            revision = self._revision_header(headers, "If-Match")
            if revision is None or not 1 <= revision <= self.revision:
                return _json(412, {"error": "Stale revision", "revision": self.revision})
            shared = json.loads(gzip.decompress(body))
            if revision == self.revision:
                assert digest(shared) == digest(self.document)
            if max((number for number, kind in self.rows if kind == "full"), default=0) < revision:
                self._store(revision, "full", shared)
                self._purge()
            self.uploads.append("snapshot")
            return _json(200, {"revision": revision, "stored": (revision, "full") in self.rows})
        if method == "POST" and path == "/ack":
            if self.fail_acks > 0:
                self.fail_acks -= 1
                return _json(503, {"error": "The sync service is busy. Try again in a moment."})
            if isinstance(payload.get("revision"), int):
                device["synced"] = max(device["synced"], min(payload["revision"], self.revision))
            for key in payload.get("received") or []:
                category, _, filename = key.partition("/")
                if (category, filename) in self.media:
                    self.media[(category, filename)]["recipients"].discard(device["id"])
                self.wants.get(device["id"], set()).discard((category, filename))
            if payload.get("wants") is not None:
                self.wants[device["id"]] = {tuple(key.split("/", 1)) for key in payload["wants"]}
            self._purge()
            return _json(200, {"revision": self.revision, "stored": self.stored is not None})
        if method == "GET" and path == "/media":
            self._purge()
            wanted = set().union(*[keys for device_id, keys in self.wants.items() if device_id != device["id"]]) - set(self.media)
            return _json(200, {
                "media": [
                    {"category": key[0], "filename": key[1], "metadata": item["metadata"], "hasPreview": item["preview"] is not None}
                    for key, item in self.media.items()
                ],
                "wanted": sorted(f"{category}/{filename}" for category, filename in wanted),
            })
        if path.startswith("/media/"):
            category, filename, *rest = [unquote(part) for part in path.removeprefix("/media/").split("/")]
            if method == "PUT":
                request = Request(EnvironBuilder(
                    method="PUT", data=body, headers={"Content-Type": headers["Content-Type"]}
                ).get_environ())
                content = request.files["file"].read()
                if len(content) > self.max_media_bytes:
                    return _json(413, {"error": "File is too large."})
                recipients = {item["id"] for item in self.devices.values() if item is not device}
                if not recipients:
                    return _json(201, {"category": category, "filename": filename, "stored": False})
                if self.max_held_media is not None and len(self.media) >= self.max_held_media and (category, filename) not in self.media:
                    return _json(507, {"error": "The website is holding as many photos as it can."})
                preview = request.files.get("preview")
                self.media[(category, filename)] = {
                    "content": content,
                    "metadata": json.loads(request.form.get("metadata") or "{}"),
                    "preview": preview.read() if preview else None,
                    "recipients": recipients,
                }
                return _json(201, {"category": category, "filename": filename, "stored": True})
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


def invite(first_sync: LogbookSyncService) -> str:
    """Show a pairing code; like the app, sync right away so the website holds a copy for the joining device."""
    code = first_sync.create_pairing_code()["code"]
    first_sync.run(for_pairing=True)
    return code


def paired(tmp_path: Path, server: FakeSyncServer, shared: dict) -> tuple[FishTestApp, LogbookSyncService, FishTestApp, LogbookSyncService]:
    first, first_sync = device(tmp_path / "first", server)
    second, second_sync = device(tmp_path / "second", server)
    save(first, shared)
    first_sync.create_vault("First")
    first_sync.run()
    second_sync.join_vault(invite(first_sync), "Second", "use-remote")
    second_sync.run()
    return first, first_sync, second, second_sync


def add_photo(fish: FishTestApp, filename: str, content: bytes = b"png-bytes", **metadata) -> None:
    photo = {"id": filename, "category": "trip-photos", "filename": filename, "mediaType": "image"}
    current = document(fish)
    current["trips"][0].setdefault("notePhotos", []).append(photo)
    fish.app.extensions["fish.storage"].media.import_shared_media(
        [ArchiveMedia("trip-photos", filename, content, {"name": filename, **metadata})],
        lambda: fish.logbook.write(current, fish.logbook.read().revision or None),
    )


def has_media(fish: FishTestApp, filename: str) -> bool:
    return fish.app.extensions["fish.storage"].media.shared_archive_item("trip-photos", filename) is not None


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
    # Nobody else is connected yet, so the website keeps nothing.
    assert created["pushed"] is True and created["uploadedMedia"] == 0
    assert server.stored is None and server.media == {}

    second_sync.join_vault(invite(first_sync), "Second computer", "merge")
    joined = second_sync.run()
    assert joined["pulled"] is True and joined["pushed"] is True and joined["pendingTransfers"] is True
    assert sorted(trip_ids(second)) == ["first-trip", "second-trip"]
    assert not has_media(second, "photo.png")

    # The first computer sends the photo the second one asked for.
    sent = first_sync.run()
    assert sent["uploadedMedia"] == 1 and sorted(trip_ids(first)) == ["first-trip", "second-trip"]
    assert server.media[("trip-photos", "photo.png")]["preview"] == b"preview"
    assert second_sync.run()["downloadedMedia"] == 1
    copied = second.app.extensions["fish.storage"].media.shared_archive_item("trip-photos", "photo.png")
    assert copied.content == b"png-bytes"
    assert copied.preview == b"preview"
    assert copied.metadata["name"] == "Dock.png"

    # Everything was delivered, so the website holds nothing.
    assert server.stored is None and server.media == {}
    assert first_sync.status()["baseRevision"] == second_sync.status()["baseRevision"] == server.revision
    unchanged = first_sync.run()
    assert unchanged["changed"] is False and unchanged["pendingTransfers"] is False


def test_one_letter_and_replaced_photo_transfer_only_changed_parts(tmp_path: Path, server: FakeSyncServer) -> None:
    first, send, second, receive = paired(tmp_path, server, v2(trips=[trip("lake", notes="red")]))
    add_photo(first, "one.png", b"abc")
    add_photo(first, "two.png", b"xyz")
    assert send.run()["uploadedMedia"] == receive.run()["downloadedMedia"] == 2
    edited = document(first)
    edited["trips"][0]["notes"] = "Red"
    save(first, edited)
    assert send.run()["uploadedMedia"] == 0
    assert server.rows[server.revision, "patch"]["body"]["changes"] == [
        {"op": "set", "path": ["trips", {"id": "lake"}, "notes"], "value": "Red"}
    ]
    assert receive.run()["download"] == "changes"
    assert document(second)["trips"][0]["notes"] == "Red"

    for name, data in [("one.png", b"Abc"), ("two.png", b"xyz")]:
        path = second.uploads / "trip-photos" / name
        path.write_bytes(data)
        os.utime(path, (1000000, 1000000))
    sent = receive.run()
    assert sent["upload"] == "changes" and sent["uploadedMedia"] == 1
    assert sent["nextDevices"] == ["First"]
    assert send.run()["downloadedMedia"] == 1
    photo, unchanged = document(first)["trips"][0]["notePhotos"]
    assert unchanged["filename"] == "two.png"
    assert photo["id"] == "one.png"
    assert send.storage.media.shared_archive_item("trip-photos", photo["filename"]).content == b"Abc"
    assert document(first) == document(second)
    assert not send.run()["changed"] and not receive.run()["changed"]


def test_file_backed_queue_syncs_and_does_not_return_after_removal(tmp_path: Path, server: FakeSyncServer) -> None:
    first, send, second, receive = paired(tmp_path, server, v2(mediaInbox=[]))
    send.storage.media.import_shared_media([ArchiveMedia("queue", "queue.png", b"image", {"name": "photo.png"})], lambda: "")
    assert send.run()["uploadedMedia"] == 1
    assert receive.run()["downloadedMedia"] == 1
    assert document(second)["mediaInbox"][0]["name"] == "photo.png"
    receive.storage.media.delete_queue_item("queue.png")
    save(second, {**document(second), "mediaInbox": []})
    assert receive.run()["upload"] == "changes"
    assert send.run()["download"] == "changes"
    assert document(first)["mediaInbox"] == [] and send.storage.media.list_queue() == []
    assert send.run()["upload"] is None
    send.recover_records("previous")
    assert document(first)["mediaInbox"][0]["name"] == "photo.png"
    assert send.storage.media.shared_archive_item("queue", "queue.png").content == b"image"
    assert document(second)["mediaInbox"] == []


def test_a_new_trip_travels_as_a_change_not_the_whole_logbook(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared", notes="x" * 5000)]))
    uploaded = len(server.uploads)
    save(first, {**document(first), "trips": [*document(first)["trips"], trip("new-trip")]})

    sent = first_sync.run()
    assert sent["pushed"] is True and sent["upload"] == "changes" and server.uploads[uploaded:] == ["changes"]
    assert list(server.rows) == [(server.revision, "patch")]
    assert server.rows[(server.revision, "patch")]["body"]["changes"] == [
        {"op": "set", "path": ["trips", {"id": "new-trip"}], "value": trip("new-trip")}]

    received = second_sync.run()
    assert received["pulled"] is True and received["pushed"] is False and received["download"] == "changes"
    assert trip_ids(second) == ["shared", "new-trip"] and document(second) == server.document
    assert server.stored is None
    assert first_sync.run()["download"] is None


def test_changes_that_do_not_fit_this_computer_fall_back_to_a_full_copy(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    save(first, {**document(first), "trips": [*document(first)["trips"], trip("new-trip")]})
    first_sync.run()
    # An open pairing code keeps a full copy on the website, next to the change.
    invite(first_sync)
    assert sorted(server.rows) == [(server.revision, "full"), (server.revision, "patch")]

    server.corrupt_next_changes = True
    received = second_sync.run()
    assert received["download"] == "full" and server.downloads[-2:] == ["changes", "full"]
    assert trip_ids(second) == ["shared", "new-trip"]


def test_changes_from_another_device_are_applied_and_merged(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    phone = deepcopy(server.document)
    phone["trips"][0]["notes"] = "from the phone"
    server.publish(phone, changes=True)
    save(first, {**document(first), "trips": [*document(first)["trips"], trip("typed-here")]})

    merged = first_sync.run()
    assert merged["download"] == "changes" and merged["upload"] == "changes"
    assert trip_ids(first) == ["shared", "typed-here"] and document(first)["trips"][0]["notes"] == "from the phone"
    assert second_sync.run()["download"] == "changes"
    assert document(second) == document(first) == server.document


def test_legacy_clock_patch_merges_and_reaches_both_devices(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared", launchTime="07:00")]))
    phone = deepcopy(server.document)
    del phone["trips"][0]["launchTime"]
    phone["trips"][0]["linesSetTime"] = "08:00"
    server.publish(phone, changes=True)
    local = document(first)
    local["trips"][0]["notes"] = "edited locally"
    save(first, local)
    assert first_sync.run()["upload"] == "changes"
    assert second_sync.run()["download"] == "changes"
    assert document(second) == document(first) == server.document
    assert server.document["trips"] == [trip("shared", launchTime="08:00", notes="edited locally")]


def test_text_with_a_lone_surrogate_syncs(tmp_path: Path, server: FakeSyncServer) -> None:
    # A phone can send half an emoji: JSON keeps it escaped, UTF-8 cannot hold it.
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    phone = deepcopy(server.document)
    phone["trips"][0]["title"] = "Kings \ud83c"
    server.publish(phone, changes=True)
    save(first, {**document(first), "trips": [*document(first)["trips"], trip("typed-here", notes="\udc1f")]})

    merged = first_sync.run()
    assert merged["upload"] == "changes" and document(first)["trips"][0]["title"] == "Kings \ud83c"
    assert second_sync.run()["download"] == "changes"
    assert document(second) == document(first) == server.document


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


def test_reset_cannot_publish_deletions_and_last_sync_can_recover_offline(tmp_path: Path, server: FakeSyncServer) -> None:
    first, send, second, receive = paired(tmp_path, server, v2(trips=[trip("a"), trip("b"), trip("c")]))
    add_photo(first, "lake.png")
    send.run()
    receive.run()
    previous = document(first)
    revision = server.revision
    server.expire()
    for strategy in ("merge", "use-local"):
        save(first, v2())
        assert not send.run(strategy)["pushed"]
        assert document(first) == previous
    save(first, v2(trips=[trip("b", title="Newer")]))
    assert server.revision == revision and document(second) == previous
    assert send.status()["baseRevision"] == revision and has_media(first, "lake.png")
    response = first.client.post("/api/sync/recover", json={"source": "base"}, headers={"X-CSRF-Token": first.csrf()})
    assert response.status_code == 200 and server.revision == revision
    assert sorted(trip_ids(first)) == ["a", "b", "c"]
    assert next(item for item in document(first)["trips"] if item["id"] == "b")["title"] == "Newer"
    assert send.run()["upload"] == "changes"
    receive.run()
    assert document(first) == document(second)


def test_empty_remote_patch_cannot_erase_trips_or_queue(tmp_path: Path, server: FakeSyncServer) -> None:
    first, sync, _, _ = paired(tmp_path, server, v2(trips=[trip("a")]))
    sync.storage.media.import_shared_media([ArchiveMedia("queue", "q.png", b"image", {})], lambda: "")
    sync.run()
    saved = document(first)
    for strategy in ("merge", "use-remote"):
        server.publish(v2(), changes=True)
        assert sync.run(strategy)["pushed"]
        assert document(first) == saved and server.document == saved
        assert sync.storage.media.shared_archive_item("queue", "q.png").content == b"image"


def test_missing_or_damaged_base_does_not_turn_a_reset_into_first_sync(tmp_path: Path, server: FakeSyncServer) -> None:
    first, sync, _, _ = paired(tmp_path, server, v2(people=[{"id": "a", "name": "Ada"}]))
    save(first, v2())
    sync.run()
    assert document(first)["people"] == [{"id": "a", "name": "Ada"}]
    save(first, v2())
    sync._base_path.write_bytes(b"broken")
    for _ in range(2):
        with pytest.raises(SyncError, match="last sync copy"):
            sync.run()
        assert sync.status()["lastError"] and len(server.document["people"]) == 1
        sync._base_path.unlink(missing_ok=True)


def test_confirmed_final_trip_deletion_is_recoverable_and_failed_writes_stop_sync(tmp_path: Path, server: FakeSyncServer, monkeypatch) -> None:
    first, sync, _, _ = paired(tmp_path, server, v2(trips=[trip("local")]))
    add_photo(first, "photo.png")
    sync.run()
    saved = document(first)
    base = sync._read_base()
    server.publish(v2(deletedTripIds=["local"]))

    def disk_full(*args):
        raise OSError("disk full")

    with monkeypatch.context() as patch:
        patch.setattr(sync, "_save_recovery", disk_full)
        with pytest.raises(OSError, match="disk full"):
            sync.run("use-local")
    assert document(first) == saved and sync._read_base() == base
    with monkeypatch.context() as patch:
        patch.setattr(first.logbook, "write", disk_full)
        with pytest.raises(OSError, match="disk full"):
            sync.run("use-remote")
    assert document(first) == saved and sync._read_base() == base and has_media(first, "photo.png")
    assert sync.status()["hasRecovery"]
    sync.run()
    assert trip_ids(first) == []
    assert not sync.run()["changed"]
    sync.recover_records("previous")
    assert trip_ids(first) == ["local"] and not document(first).get("deletedTripIds")
    assert has_media(first, "photo.png")
    assert sync.run()["upload"] == "changes"


def test_even_legacy_replace_options_preserve_every_trip(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    save(first, v2(trips=[trip("only-first")]))
    save(second, v2(trips=[trip("only-second")]))

    first_sync.run("use-local")
    assert sorted(item["id"] for item in server.document["trips"]) == ["only-first", "shared"]
    second_sync.run("use-remote")
    first_sync.run()
    assert sorted(trip_ids(second)) == sorted(trip_ids(first)) == ["only-first", "only-second", "shared"]


def test_empty_host_receives_history_and_only_confirmed_trip_deletion_propagates(tmp_path: Path, server: FakeSyncServer) -> None:
    first, send = device(tmp_path / "first", server)
    second, receive = device(tmp_path / "second", server)
    send.create_vault("Empty")
    save(second, v2(trips=[trip("a"), trip("b"), trip("c")]))
    receive.join_vault(invite(send), "Populated", "use-remote")
    receive.run()
    send.run()
    assert trip_ids(first) == trip_ids(second) == ["a", "b", "c"]
    save(first, v2(trips=[trip("a"), trip("c")]))
    send.run()
    assert sorted(trip_ids(first)) == ["a", "b", "c"]
    save(first, v2(trips=[trip("a"), trip("c")], deletedTripIds=["b"]))
    assert send.run()["upload"] == "changes"
    receive.run()
    assert sorted(trip_ids(second)) == ["a", "c"]
    receive.recover_records("previous")
    assert sorted(trip_ids(second)) == ["a", "b", "c"]
    receive.run()
    send.run()
    assert sorted(trip_ids(first)) == ["a", "b", "c"]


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

    second_sync.join_vault(invite(first_sync), "Second", "use-remote")
    second_sync.run()
    assert trip_ids(second) == ["t"]
    assert second_sync.status()["warnings"]
    assert not has_media(second, "big.jpg")

    first_sync.run()
    assert "big.jpg is larger than" in first_sync.status()["warnings"][0]

    server.max_media_bytes = 1024
    assert first_sync.run()["uploadedMedia"] == 1
    assert second_sync.run()["downloadedMedia"] == 1
    assert second.app.extensions["fish.storage"].media.shared_archive_item("trip-photos", "big.jpg").content == b"0123456789"
    assert second_sync.status()["warnings"] == []


def test_media_waits_on_the_website_until_delivered_and_is_sent_again_on_request(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("t")]))
    add_photo(first, "a.png")
    assert first_sync.run()["uploadedMedia"] == 1
    assert list(server.media) == [("trip-photos", "a.png")]
    assert second_sync.run()["downloadedMedia"] == 1
    assert server.media == {}

    # A photo the website stopped holding before this computer downloaded it is asked for and sent again.
    add_photo(first, "b.png")
    first_sync.run()
    server.media.clear()
    missed = second_sync.run()
    assert missed["pulled"] is True and missed["downloadedMedia"] == 0 and missed["pendingTransfers"] is True
    assert first_sync.run()["uploadedMedia"] == 1
    received = second_sync.run()
    assert received["downloadedMedia"] == 1 and received["pendingTransfers"] is False
    assert has_media(second, "b.png") and server.media == {}


def test_media_request_that_did_not_reach_the_website_is_sent_again(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync = device(tmp_path / "first", server)
    second, second_sync = device(tmp_path / "second", server)
    save(first, v2(trips=[trip("t")]))
    add_photo(first, "a.png")
    first_sync.create_vault("First")
    first_sync.run()

    def wants() -> set[tuple[str, str]]:
        return server.wants.get(second_sync.status()["deviceId"], set())

    second_sync.join_vault(invite(first_sync), "Second", "merge")
    server.fail_acks = 1
    assert second_sync.run()["pendingTransfers"] is True
    assert wants() == set()
    assert first_sync.run()["uploadedMedia"] == 0
    second_sync.run()
    assert wants() == {("trip-photos", "a.png")}

    # A computer that reconnects asks for photos its logbook already references.
    second_sync.disconnect()
    second_sync.join_vault(invite(first_sync), "Second", "merge")
    second_sync.run()
    assert wants() == {("trip-photos", "a.png")}

    assert first_sync.run()["uploadedMedia"] == 1
    received = second_sync.run()
    assert received["downloadedMedia"] == 1 and received["pendingTransfers"] is False
    assert has_media(second, "a.png") and server.media == {}


def test_full_website_sends_remaining_media_after_other_devices_download(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("t")]))
    add_photo(first, "a.png")
    add_photo(first, "b.png")
    server.max_held_media = 1

    result = first_sync.run()
    assert result["pushed"] is True and result["uploadedMedia"] == 1 and result["pendingTransfers"] is True
    assert "holding as many photos" in first_sync.status()["warnings"][0]
    assert second_sync.run()["downloadedMedia"] == 1
    assert first_sync.run()["uploadedMedia"] == 1
    assert second_sync.run()["downloadedMedia"] == 1
    assert has_media(second, "a.png") and has_media(second, "b.png")


def test_device_that_missed_the_copy_waits_for_one_that_has_it(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    save(first, {**document(first), "trips": [*document(first)["trips"], trip("from-first")]})
    first_sync.run()
    server.expire()
    save(second, {**document(second), "trips": [*document(second)["trips"], trip("from-second")]})
    base_revision = second_sync.status()["baseRevision"]

    for strategy in ("use-local", "use-remote"):
        assert second_sync.run(strategy)["waiting"]
        assert server.document["trips"][-1]["id"] == "from-first"
    waiting = second_sync.run()
    assert waiting["waiting"] is True and waiting["waitingFor"] == ["First"] and waiting["pendingTransfers"] is True
    status = second_sync.status()
    assert status["waitingFor"] == ["First"] and status["baseRevision"] == base_revision
    assert sorted(trip_ids(second)) == ["from-second", "shared"]

    # The website asks the first computer to share a full copy for the device that missed the changes.
    shared = first_sync.run()
    assert shared["pushed"] is False and shared["upload"] == "snapshot" and shared["pendingTransfers"] is True
    assert server.uploads[-1] == "snapshot"
    received = second_sync.run()
    assert received["pulled"] is True and received["pushed"] is True
    assert received["download"] == "full" and received["upload"] == "changes"
    assert sorted(trip_ids(second)) == ["from-first", "from-second", "shared"]
    assert second_sync.status().get("waitingFor") is None
    first_sync.run()
    assert sorted(trip_ids(first)) == ["from-first", "from-second", "shared"]
    assert server.stored is None


def test_without_a_device_that_has_the_latest_copy_this_computer_continues_from_its_own(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    save(first, {**document(first), "trips": [*document(first)["trips"], trip("lost-with-first")]})
    first_sync.run()
    server.expire()
    assert second_sync.run()["waitingFor"] == ["First"]

    first_sync.disconnect()
    base_revision = second_sync.status()["baseRevision"]
    result = second_sync.run()
    # Uploaded even though nothing changed, so the website records where this copy continues from.
    assert result["pushed"] is True and result.get("waiting") is False
    assert server.forks == {server.revision: base_revision}
    assert trip_ids(second) == ["shared"]


def test_copy_continued_from_an_older_revision_is_merged_without_losing_newer_records(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    older = deepcopy(server.document)
    older_revision = server.revision
    save(first, {**document(first), "trips": [*document(first)["trips"], trip("from-first")]})
    first_sync.run()
    second_sync.run()
    assert sorted(trip_ids(second)) == ["from-first", "shared"]

    # A phone that never received that change shares its own copy, continuing from the older revision.
    server.publish({**older, "trips": [*older["trips"], trip("from-phone")]}, "Phone", from_revision=older_revision)
    second_sync.run()
    assert sorted(trip_ids(second)) == ["from-first", "from-phone", "shared"]
    assert any("older copy" in note for note in second_sync.status()["notes"])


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


def test_a_computer_that_was_behind_still_leaves_a_copy_for_the_device_it_adds(tmp_path: Path, server: FakeSyncServer) -> None:
    first, first_sync, second, second_sync = paired(tmp_path, server, v2(trips=[trip("shared")]))
    save(second, {**document(second), "trips": [*document(second)["trips"], trip("from-second")]})
    second_sync.run()
    third, third_sync = device(tmp_path / "third", server)

    third_sync.join_vault(invite(first_sync), "Third", "merge")
    result = third_sync.run()

    assert result["waiting"] is False
    assert sorted(trip_ids(third)) == ["from-second", "shared"]
    assert sorted(trip_ids(first)) == ["from-second", "shared"]


def test_status_and_sync_ride_out_a_moment_of_windows_file_locking(tmp_path: Path, server: FakeSyncServer, monkeypatch: pytest.MonkeyPatch) -> None:
    """Windows briefly refuses to open or replace a file another thread uses, e.g. a status poll during a sync."""
    fish, service = device(tmp_path / "desktop", server)
    save(fish, v2(trips=[trip("locked")]))
    service.create_vault("Desktop")
    sync_dir = Path(fish.config.data_dir) / "sync"

    def refuse_first_try(real, target):
        refused = set()

        def call(*args, **kwargs):
            path = Path(target(args))
            if path.parent == sync_dir and path.name not in refused:
                refused.add(path.name)
                raise PermissionError(13, "Access is denied")
            refused.discard(path.name)
            return real(*args, **kwargs)
        return call

    monkeypatch.setattr(os, "replace", refuse_first_try(os.replace, lambda args: args[1]))
    monkeypatch.setattr(Path, "read_text", refuse_first_try(Path.read_text, lambda args: args[0]))
    monkeypatch.setattr(Path, "read_bytes", refuse_first_try(Path.read_bytes, lambda args: args[0]))

    assert service.run()["pushed"] is True
    status = service.status()
    assert status["connected"] is True
    assert status["lastError"] is None
    assert status["baseRevision"] == server.revision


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
    if service._worker is not None:
        service._worker.join(10)
    # Showing a code shares a full copy of the latest revision for the joining device.
    assert server.revision == 1 and server.stored is not None and server.uploads == ["full", "snapshot"]
    devices = fish.client.get("/api/sync/devices").get_json()["devices"]
    assert [item["name"] for item in devices] == ["Office"]
    again = fish.client.post("/api/sync/create", json={}, headers={"X-CSRF-Token": token})
    assert again.status_code == 409


def test_account_signin_enrolls_and_disconnects_the_owned_logbook(tmp_path: Path) -> None:
    calls: list[tuple[str, str, dict[str, str]]] = []

    def account_transport(method: str, url: str, headers: dict[str, str], body: bytes | None):
        path = urlsplit(url).path
        payload = json.loads(body) if body else {}
        calls.append((method, path, headers))
        if path == "/api/v1/account/password-token":
            assert payload["username"] == "LakeAngler"
            return _json(200, {"accessToken": "opaque-account-token"})
        if path == "/api/v1/account/me":
            assert headers.get("Authorization") == "Bearer opaque-account-token"
            return _json(200, {"accountId": "provider|angler", "username": "LakeAngler", "needsUsername": False})
        if path == "/api/v1/sync/accounts/devices":
            assert headers.get("Authorization") == "Bearer opaque-account-token"
            return _json(201, {
                "vaultId": "account-vault",
                "deviceId": "desktop-device",
                "deviceName": "Office",
                "token": "sync-device-token",
                "createdVault": True,
            })
        if path == "/api/v1/sync/devices/desktop-device":
            assert method == "DELETE"
            return _json(200, {"revoked": True})
        if path == "/api/v1/account/logout":
            assert headers.get("Authorization") == "Bearer opaque-account-token"
            return _json(200, {"revoked": "current"})
        raise AssertionError(f"Unexpected account request: {method} {path}")

    fish = make_app(tmp_path / "account-desktop")
    service = LogbookSyncService(fish.config.data_dir, fish.app.extensions["fish.storage"], SERVER_URL, transport=account_transport)

    approved = service.sign_in_account("LakeAngler", "test password")
    assert approved["status"] == "authorized"
    assert "accessToken" not in approved
    assert service.account_status()["account"]["username"] == "LakeAngler"

    assert service.connect_account_device("Office", "merge")["createdVault"] is True
    assert service.status()["accountOwned"] is True
    assert json.loads(service._account_owner_path.read_text(encoding="utf-8")) == {
        "serverUrl": SERVER_URL,
        "accountId": "provider|angler",
    }
    assert "opaque-account-token" not in json.dumps(service.status())
    assert (service.directory / "account-token").read_text(encoding="utf-8") == "opaque-account-token"

    assert service.sign_out_account()["signedOut"] is True
    assert service.status()["connected"] is False
    assert service.account_status()["signedIn"] is False
    assert not (service.directory / "account-token").exists()


def test_desktop_password_signin_keeps_credentials_and_account_token_server_side(tmp_path: Path) -> None:
    def account_transport(method: str, url: str, headers: dict[str, str], body: bytes | None):
        path = urlsplit(url).path
        payload = json.loads(body) if body else {}
        if path == "/api/v1/account/password-token":
            assert method == "POST"
            assert payload == {
                "clientId": "fishing-logbook-desktop",
                "username": "LakeAngler",
                "password": "private test password",
            }
            return _json(200, {"accessToken": "opaque-account-token", "expiresIn": 3600})
        if path == "/api/v1/account/me":
            assert headers.get("Authorization") == "Bearer opaque-account-token"
            return _json(200, {"accountId": "local|angler", "username": "LakeAngler", "needsUsername": False})
        raise AssertionError(f"Unexpected account request: {method} {path}")

    fish = make_app(tmp_path / "account-password-desktop")
    service = LogbookSyncService(
        fish.config.data_dir, fish.app.extensions["fish.storage"], SERVER_URL, transport=account_transport,
    )
    fish.app.extensions["fish.sync"] = service

    result = fish.client.post(
        "/api/sync/account/password-signin",
        json={"username": "LakeAngler", "password": "private test password"},
        headers={"X-CSRF-Token": fish.csrf()},
    )
    assert result.status_code == 200
    result = result.get_json()
    assert result == {
        "status": "authorized",
        "account": {"accountId": "local|angler", "username": "LakeAngler", "needsUsername": False},
    }
    assert (service.directory / "account-token").read_text(encoding="utf-8") == "opaque-account-token"
    assert "private test password" not in json.dumps(service.status())
    assert "opaque-account-token" not in json.dumps(service.status())


def test_desktop_identity_provider_signin_uses_pkce_and_keeps_account_token_server_side(tmp_path: Path) -> None:
    calls: list[tuple[str, str, dict[str, str], bytes | None]] = []
    callback_uri = "http://127.0.0.1:8080/api/sync/account/oauth/callback"

    def account_transport(method: str, url: str, headers: dict[str, str], body: bytes | None):
        path = urlsplit(url).path
        calls.append((method, path, headers, body))
        if path == "/oauth/token":
            payload = parse_qs((body or b"").decode("ascii"))
            assert method == "POST"
            assert payload["grant_type"] == ["authorization_code"]
            assert payload["client_id"] == ["fishing-logbook-desktop"]
            assert payload["code"] == ["one-use-code"]
            assert payload["redirect_uri"] == [callback_uri]
            assert payload["code_verifier"] and headers["Content-Type"] == "application/x-www-form-urlencoded"
            return _json(200, {"access_token": "provider-account-token", "token_type": "Bearer"})
        if path == "/api/v1/account/me":
            assert headers.get("Authorization") == "Bearer provider-account-token"
            return _json(200, {"accountId": "google|angler", "username": "ProviderAngler", "needsUsername": False})
        raise AssertionError(f"Unexpected account request: {method} {path}")

    fish = make_app(tmp_path / "account-provider-desktop")
    service = LogbookSyncService(
        fish.config.data_dir, fish.app.extensions["fish.storage"], SERVER_URL, transport=account_transport,
    )
    fish.app.extensions["fish.sync"] = service

    authorization_url = service.begin_account_oauth(callback_uri)
    authorization = urlsplit(authorization_url)
    params = parse_qs(authorization.query)
    assert authorization.path == "/oauth/authorize"
    assert params["client_id"] == ["fishing-logbook-desktop"]
    assert params["redirect_uri"] == [callback_uri]
    assert params["code_challenge_method"] == ["S256"]
    assert params["code_challenge"] and params["state"]

    result = service.complete_account_oauth(params["state"][0], "one-use-code")
    assert result == {
        "status": "authorized",
        "account": {"accountId": "google|angler", "username": "ProviderAngler", "needsUsername": False},
    }
    assert calls[0][1] == "/oauth/token"
    assert calls[1][1] == "/api/v1/account/me"
    assert (service.directory / "account-token").read_text(encoding="utf-8") == "provider-account-token"
    assert "provider-account-token" not in json.dumps(service.status())


def test_desktop_provider_signin_retries_profile_lookup_without_redeeming_twice(tmp_path: Path) -> None:
    calls: list[dict] = []
    profile_calls = 0

    def account_transport(method: str, url: str, headers: dict[str, str], body: bytes | None):
        nonlocal profile_calls
        path = urlsplit(url).path
        if path == "/oauth/desktop-token":
            payload = json.loads(body or b"{}")
            calls.append(payload)
            assert method == "POST"
            assert headers["Content-Type"] == "application/json"
            if len(calls) == 1:
                return 202, {"content-type": "application/json"}, b'{"status":"pending"}'
            return _json(200, {"access_token": "relayed-provider-token", "token_type": "Bearer"})
        if path == "/api/v1/account/me":
            assert headers.get("Authorization") == "Bearer relayed-provider-token"
            profile_calls += 1
            if profile_calls == 1:
                raise SyncRemoteError(0, "Account service temporarily unavailable")
            return _json(200, {"accountId": "apple|angler", "username": "RemoteAngler", "needsUsername": False})
        raise AssertionError(f"Unexpected account request: {method} {path}")

    fish = make_app(tmp_path / "account-provider-relay")
    service = LogbookSyncService(
        fish.config.data_dir, fish.app.extensions["fish.storage"], SERVER_URL, transport=account_transport,
    )
    fish.app.extensions["fish.sync"] = service

    authorization = urlsplit(service.begin_account_oauth())
    params = parse_qs(authorization.query)
    assert params["redirect_uri"] == [f"{SERVER_URL}/oauth/desktop-callback"]
    assert params["code_challenge_method"] == ["S256"]
    assert params["state"]
    assert service.poll_account_oauth(params["state"][0]) == {"signedIn": False, "status": "pending"}
    with pytest.raises(SyncRemoteError, match="temporarily unavailable"):
        service.poll_account_oauth(params["state"][0])
    assert not (service.directory / "account-token").exists()

    # The next hosted request may land on a different Gunicorn worker.
    another_worker = LogbookSyncService(
        fish.config.data_dir, fish.app.extensions["fish.storage"], SERVER_URL, transport=account_transport,
    )
    signed_in = another_worker.poll_account_oauth(params["state"][0])

    assert signed_in == {
        "signedIn": True,
        "account": {"accountId": "apple|angler", "username": "RemoteAngler", "needsUsername": False},
    }
    assert calls[0]["state"] == params["state"][0] == calls[1]["state"]
    assert calls[0]["codeVerifier"] == calls[1]["codeVerifier"]
    assert calls[0]["clientId"] == "fishing-logbook-desktop"
    assert len(calls) == 2
    assert (service.directory / "account-token").read_text(encoding="utf-8") == "relayed-provider-token"
    assert not service._read_account_oauth_flows()


@pytest.mark.parametrize("provider", ["google", "apple"])
def test_desktop_provider_signin_starts_selected_provider_on_website(tmp_path: Path, provider: str) -> None:
    fish = make_app(tmp_path / f"account-{provider}-start")
    service = LogbookSyncService(
        fish.config.data_dir, fish.app.extensions["fish.storage"], SERVER_URL,
    )
    fish.app.extensions["fish.sync"] = service

    response = fish.client.get(
        f"/api/sync/account/oauth/start/{provider}",
        environ_overrides={"REMOTE_ADDR": "203.0.113.8"},
        headers={"Host": "logbook.example"},
    )

    assert response.status_code == 302
    redirect_url = urlsplit(response.headers["Location"])
    assert f"{redirect_url.scheme}://{redirect_url.netloc}" == SERVER_URL
    assert redirect_url.path == "/account/signin"
    params = parse_qs(redirect_url.query)
    assert params["provider"] == [provider]
    next_url = urlsplit(params["next"][0])
    assert next_url.path == "/oauth/authorize"
    authorization = parse_qs(next_url.query)
    assert authorization["client_id"] == ["fishing-logbook-desktop"]
    callback_uri = urlsplit(authorization["redirect_uri"][0])
    assert callback_uri.geturl() == f"{SERVER_URL}/oauth/desktop-callback"
    assert authorization["code_challenge_method"] == ["S256"]
    assert authorization["code_challenge"]
    assert authorization["state"]
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["Referrer-Policy"] == "no-referrer"


def test_desktop_provider_signin_rejects_unknown_provider(tmp_path: Path) -> None:
    fish = make_app(tmp_path / "account-invalid-provider-start")

    response = fish.client.get("/api/sync/account/oauth/start/facebook")

    assert response.status_code == 404
    assert response.get_json() == {"error": "That identity provider is not available."}


def test_desktop_provider_signin_opens_system_browser_from_authenticated_app(tmp_path: Path) -> None:
    fish = make_app(tmp_path / "account-provider-native")
    fish.app.extensions["fish.sync"] = LogbookSyncService(
        fish.config.data_dir, fish.app.extensions["fish.storage"], SERVER_URL,
    )
    opened = []

    def open_browser(url: str) -> bool:
        opened.append(url)
        return True

    fish.app.extensions["fish.open_account_browser"] = open_browser
    path = "/api/sync/account/oauth/start/apple"
    assert fish.client.post(path).status_code == 403
    assert not opened
    response = fish.client.post(path, headers={"X-CSRF-Token": fish.csrf()})
    assert response.status_code == 200
    data = response.get_json()
    assert opened == [data["url"]]
    provider_request = parse_qs(urlsplit(data["url"]).query)
    assert provider_request["provider"] == ["apple"]
    authorization = parse_qs(urlsplit(provider_request["next"][0]).query)
    assert authorization["state"] == [data["state"]]
    assert authorization["redirect_uri"] == [f"{SERVER_URL}/oauth/desktop-callback"]
