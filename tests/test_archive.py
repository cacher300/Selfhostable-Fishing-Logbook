from __future__ import annotations

import io
import json
import tempfile
import zipfile
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

import pytest

from backend import logbook_repository, logbook_store, media_service
from backend.backend_config import DEFAULT_LOGBOOK
from backend.storage.local import LocalLogbookStore
from conftest import make_app
# Importing the production entry point must not start NOAA work or open the
# operator's configured storage while collecting startup tests.
with tempfile.TemporaryDirectory() as server_data, patch.dict("os.environ", {
    "FISH_DATA_DIR": server_data,
    "GREAT_LAKES_CACHE_DIR": str(Path(server_data) / "great-lakes-cache"),
}):
    import server


def v2(partial: dict) -> dict:
    return {**deepcopy(DEFAULT_LOGBOOK), **partial}


def test_legacy_trip_clocks_are_read_without_rewriting_and_saved_canonically(tmp_path: Path) -> None:
    database = tmp_path / "logbook.sqlite3"
    trip = {"id": "old", "title": "Old", "catches": [], "lostFish": [], "extra": {"linesSetTime": "untouched"}}
    old = v2({"trips": [
        {**trip, "linesSetTime": "23:00"},
        {**trip, "id": "both", "linesSetTime": "07:00", "launchTime": "06:00"},
    ]})
    canonical = v2({"trips": [{**trip, "launchTime": "23:00"}, {**trip, "id": "both", "launchTime": "06:00"}]})
    logbook_repository.write(database, old, logbook_store.COLLECTION_KEYS, logbook_store.OBJECT_COLLECTION_KEYS)
    store = LocalLogbookStore(database)
    snapshot = store.read()
    assert snapshot.document == canonical
    assert logbook_repository.read(database, logbook_store.COLLECTION_KEYS) == old
    store.write(old, snapshot.revision)
    assert logbook_repository.read(database, logbook_store.COLLECTION_KEYS) == canonical
    assert "linesSetTime" in old["trips"][0]


def test_archive_contains_v2_logbook_and_media_and_import_restores_it() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        media = uploads / "trip-photos"
        media.mkdir(parents=True)
        (media / "photo.jpg").write_bytes(b"archive-media")
        payload = v2({"trips": [{"id": "sqlite-trip", "title": "SQLite Trip", "weatherFront": "no-front", "catches": [], "lostFish": []}]})
        fish = make_app(root, SECRET_KEY="database-test")
        fish.logbook.write(payload, None)
        exported = fish.client.get("/api/archive")

        assert exported.status_code == 200
        assert exported.headers["Content-Disposition"] == "attachment; filename=fishing-logbook-archive.logbook"
        assert exported.mimetype == "application/zip"
        assert int(exported.headers["Content-Length"]) == len(exported.data)
        with zipfile.ZipFile(io.BytesIO(exported.data)) as bundle:
            manifest = json.loads(bundle.read("manifest.json"))
            assert manifest["archiveVersion"] == 2
            assert manifest["schemaVersion"] == 2
            assert "logbook.sqlite3" not in bundle.namelist()
            assert json.loads(bundle.read("logbook.json")) == payload
            assert "media/trip-photos/photo.jpg" in bundle.namelist()

        fish.logbook.write(v2({"trips": [{"id": "changed", "title": "Changed", "catches": [], "lostFish": []}]}), None)
        (media / "old-only.jpg").write_bytes(b"replace-me")
        imported = fish.client.post(
            "/api/archive",
            data={"archive": (io.BytesIO(exported.data), "fishing-logbook-archive.logbook")},
            headers={"X-CSRF-Token": fish.csrf()},
            content_type="multipart/form-data",
        )

        assert imported.status_code == 200
        assert fish.logbook.read().document == payload
        assert not (media / "old-only.jpg").exists()


def test_queue_backup_matches_actual_files_after_desktop_delete(tmp_path):
    fish = make_app(tmp_path)
    queue = fish.uploads / "queue"
    queue.mkdir(exist_ok=True, parents=True)
    (queue / "gone.jpg").write_bytes(b"old")
    (queue / "new.mp4").write_bytes(b"new")
    (queue / "new.mp4.json").write_text('{"name":"test movie"}')
    fish.logbook.write(v2({"mediaInbox": [{"id": "mobile", "category": "queue", "filename": "gone.jpg"}]}), None)
    headers = {"X-CSRF-Token": fish.csrf()}
    stale = fish.client.delete("/api/photo-queue/gone.jpg", headers={**headers, "If-Match": '"0"'})
    assert stale.status_code == 412
    assert (queue / "gone.jpg").exists()
    response = fish.client.delete("/api/photo-queue/gone.jpg", headers=headers)
    assert response.status_code == 200
    assert fish.logbook.read().document["mediaInbox"] == []
    assert response.headers["ETag"] == fish.logbook.read().revision
    archive = fish.client.get("/api/archive").data
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        [item] = json.loads(bundle.read("logbook.json"))["mediaInbox"]
        assert (item["filename"], item["mediaType"], item["name"]) == ("new.mp4", "video", "test movie")
    response = fish.client.post("/api/archive", data={"archive": (io.BytesIO(archive), "copy.logbook")}, headers=headers)
    assert response.status_code == 200


def test_cloud_archive_export_creates_missing_data_directory() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory) / "not-created-yet"
        payload = v2({"trips": [{"id": "cloud-trip", "title": "Cloud Trip", "catches": [], "lostFish": []}]})

        with (
            patch("backend.cloud_storage.get_logbook", return_value=(payload, "cloud-revision")),
            patch("backend.cloud_storage.list_media", return_value=[]),
        ):
            fish = make_app(root, storage_backend="cloud", cloud_api_url="https://cloud.invalid")
            exported = fish.client.get("/api/archive")

            assert exported.status_code == 200
            with zipfile.ZipFile(io.BytesIO(exported.data)) as bundle:
                assert json.loads(bundle.read("logbook.json")) == payload
            assert root.is_dir()


def test_invalid_stored_logbook_keeps_the_app_open_in_fallback_mode() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        database = root / "logbook.sqlite3"
        logbook_repository.write(
            database,
            v2({"schemaVersion": 1}),
            logbook_store.COLLECTION_KEYS,
            logbook_store.OBJECT_COLLECTION_KEYS,
        )
        fish = make_app(root, SECRET_KEY="recovery-test")

        response = fish.client.get("/")

        assert response.status_code == 200
        assert b"Database unavailable" in response.data
        assert b"safe fallback mode" in response.data
        assert b"Open restore tools" in response.data

        health = fish.client.get("/healthz")
        assert health.status_code == 200
        assert health.get_json() == {"ok": True}


def test_unreadable_database_keeps_app_and_api_available_without_overwriting_it() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        database = root / "logbook.sqlite3"
        database.write_bytes(b"not a sqlite database")
        fish = make_app(root, SECRET_KEY="corrupt-db-test")

        page = fish.client.get("/")
        assert page.status_code == 200
        assert b"Database unavailable" in page.data
        assert b"Fishing Logbook" in page.data

        response = fish.client.get("/api/logbook")
        assert response.status_code == 503
        assert response.get_json()["databaseUnavailable"] is True

        save = fish.client.put(
            "/api/logbook",
            json=v2({"trips": [{"id": "must-not-save"}]}),
            headers={"X-CSRF-Token": fish.csrf()},
        )
        assert save.status_code == 503
        assert database.read_bytes() == b"not a sqlite database"


def test_archive_import_can_replace_unreadable_database() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        database = root / "logbook.sqlite3"
        database.write_bytes(b"not a sqlite database")
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_STORED) as bundle:
            bundle.writestr(
                "manifest.json",
                json.dumps({"archiveVersion": 2, "schemaVersion": 2, "format": "fishing-logbook-archive"}),
            )
            bundle.writestr("logbook.json", json.dumps(v2({"trips": [{"id": "restored"}]})))
        archive.seek(0)

        fish = make_app(root, SECRET_KEY="replace-db-test")
        response = fish.client.post(
            "/api/archive",
            data={"archive": (archive, "logbook.zip")},
            headers={"X-CSRF-Token": fish.csrf()},
            content_type="multipart/form-data",
        )

        assert response.status_code == 200
        assert fish.logbook.read().document["trips"][0]["id"] == "restored"
        assert list(root.glob(".logbook.sqlite3.recovery-*"))


def test_main_starts_when_database_initialization_fails() -> None:
    logbook = server.app.extensions["fish.storage"].logbook
    with (
        patch("server.frontend_is_built", return_value=True),
        patch("server.frontend_build_is_stale", return_value=False),
        patch.object(logbook, "initialize", side_effect=RuntimeError("simulated initialization failure")),
        patch.object(server.app, "run") as app_run,
    ):
        server.main()

    app_run.assert_called_once()


def test_main_refuses_to_start_without_a_built_frontend(capsys) -> None:
    with (
        patch("server.frontend_is_built", return_value=False),
        patch.object(server.app, "run") as app_run,
    ):
        try:
            server.main()
        except SystemExit as exit_error:
            assert exit_error.code == 1
        else:
            raise AssertionError("main() should exit when static/dist is missing")

    app_run.assert_not_called()
    assert "npm run build" in capsys.readouterr().err


def test_archive_round_trip_preserves_logbook_and_media() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        trip_media = uploads / "trip-photos"
        trip_media.mkdir(parents=True)
        (trip_media / "photo.jpg").write_bytes(b"mobile-compatible-media")
        payload = {
            "schemaVersion": 2,
            "trips": [{
                "id": "trip-1",
                "title": "Archive Trip",
                "catches": [],
                "lostFish": [],
                "notePhotos": [{
                    "id": "media-1",
                    "category": "trip-photos",
                    "filename": "photo.jpg",
                    "mediaType": "image",
                }],
            }],
            "lures": [],
            "flashers": [],
        }
        fish = make_app(root, SECRET_KEY="archive-test")
        fish.logbook.write(v2(payload), None)
        exported = fish.client.get("/api/archive")

        assert exported.status_code == 200
        with zipfile.ZipFile(io.BytesIO(exported.data)) as bundle:
            assert all(item.compress_type == zipfile.ZIP_STORED for item in bundle.infolist())
            assert json.loads(bundle.read("manifest.json"))["archiveVersion"] == 2
            assert "logbook.sqlite3" not in bundle.namelist()
            assert json.loads(bundle.read("logbook.json")) == v2(payload)
            assert bundle.read("media/trip-photos/photo.jpg") == b"mobile-compatible-media"

        imported = fish.client.post(
            "/api/archive",
            data={"archive": (io.BytesIO(exported.data), "logbook.zip")},
            headers={"X-CSRF-Token": fish.csrf()},
            content_type="multipart/form-data",
        )
        assert imported.status_code == 200


def test_archive_import_rolls_back_media_when_logbook_write_fails() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        target = uploads / "trip-photos" / "photo.jpg"
        target.parent.mkdir(parents=True)
        target.write_bytes(b"existing-media")
        previous = target.with_name("previous.jpg")
        previous.write_bytes(b"previous-only")
        original = {
            "schemaVersion": 2,
            "trips": [{"id": "original-trip", "title": "Original", "catches": [], "lostFish": []}],
            "lures": [],
            "flashers": [],
        }
        incoming = {
            "schemaVersion": 2,
            "trips": [{"id": "incoming-trip", "title": "Incoming", "catches": [], "lostFish": []}],
            "lures": [],
            "flashers": [],
        }
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_STORED) as bundle:
            bundle.writestr("manifest.json", json.dumps({"archiveVersion": 2, "schemaVersion": 2, "format": "fishing-logbook-archive"}))
            bundle.writestr("logbook.json", json.dumps(v2(incoming)))
            bundle.writestr("media/trip-photos/photo.jpg", b"incoming-media")
        archive.seek(0)

        fish = make_app(root, SECRET_KEY="archive-rollback-test")
        fish.logbook.write(v2(original), None)
        with patch.object(fish.logbook, "install", side_effect=RuntimeError("simulated write failure")):
            response = fish.client.post(
                "/api/archive",
                data={"archive": (archive, "logbook.zip")},
                headers={"X-CSRF-Token": fish.csrf()},
                content_type="multipart/form-data",
            )

        assert response.status_code == 400
        assert target.read_bytes() == b"existing-media"
        assert previous.read_bytes() == b"previous-only"
        assert fish.logbook.read().document["trips"][0]["id"] == "original-trip"


def test_archive_rejects_missing_referenced_media_before_replacing_logbook() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        uploads.mkdir()
        original = v2({"trips": [{"id": "original-trip", "title": "Original", "catches": [], "lostFish": []}]})
        incoming = v2({"trips": [{
            "id": "incoming-trip", "title": "Incoming", "catches": [], "lostFish": [],
            "notePhotos": [{"id": "missing", "category": "trip-photos", "filename": "missing.jpg", "mediaType": "image"}],
        }]})
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_STORED) as bundle:
            bundle.writestr("manifest.json", json.dumps({"archiveVersion": 2, "schemaVersion": 2, "format": "fishing-logbook-archive"}))
            bundle.writestr("logbook.json", json.dumps(incoming))
        archive.seek(0)

        fish = make_app(root, SECRET_KEY="archive-missing-media-test")
        fish.logbook.write(original, None)
        response = fish.client.post(
            "/api/archive", data={"archive": (archive, "missing-media.zip")},
            headers={"X-CSRF-Token": fish.csrf()}, content_type="multipart/form-data",
        )
        assert response.status_code == 400
        assert "missing referenced media" in response.get_json()["error"].lower()
        assert fish.logbook.read().document == original


@pytest.mark.parametrize("media_path", [
    "media/trip-photos/../escape.jpg",
    "media/trip-photos/../../escape.jpg",
    "media/unknown/escape.jpg",
])
def test_archive_import_rejects_unsafe_media_paths_without_replacing_logbook_or_files(tmp_path: Path, media_path: str) -> None:
    fish = make_app(tmp_path, SECRET_KEY="unsafe-archive-path-test")
    original = v2({"trips": [{"id": "original-trip", "title": "Keep this", "catches": [], "lostFish": []}]})
    fish.logbook.write(original, None)

    existing = fish.uploads / "trip-photos" / "existing.jpg"
    existing.parent.mkdir(parents=True, exist_ok=True)
    existing.write_bytes(b"existing media")
    escaped_upload = fish.uploads / "escape.jpg"
    escaped_data = tmp_path / "escape.jpg"
    escaped_upload.write_bytes(b"uploads sentinel")
    escaped_data.write_bytes(b"data sentinel")

    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_STORED) as bundle:
        bundle.writestr("manifest.json", json.dumps({
            "archiveVersion": 2,
            "schemaVersion": 2,
            "format": "fishing-logbook-archive",
        }))
        bundle.writestr("logbook.json", json.dumps(v2({
            "trips": [{"id": "incoming-trip", "title": "Must not install", "catches": [], "lostFish": []}]
        })))
        bundle.writestr(media_path, b"unsafe media")
    archive.seek(0)

    response = fish.client.post(
        "/api/archive",
        data={"archive": (archive, "unsafe.logbook")},
        headers={"X-CSRF-Token": fish.csrf()},
        content_type="multipart/form-data",
    )

    assert response.status_code == 400
    assert "invalid media path" in response.get_json()["error"].lower()
    assert fish.logbook.read().document == original
    assert existing.read_bytes() == b"existing media"
    assert escaped_upload.read_bytes() == b"uploads sentinel"
    assert escaped_data.read_bytes() == b"data sentinel"


def test_orphan_listing_is_read_only() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        orphan = uploads / "trip-photos" / "orphan.jpg"
        orphan.parent.mkdir(parents=True)
        orphan.write_bytes(b"keep-me")
        attached = uploads / "trip-photos" / "attached.jpg"
        attached.write_bytes(b"attached")
        queued = uploads / "queue" / "waiting.jpg"
        queued.parent.mkdir(parents=True)
        queued.write_bytes(b"queued")

        fish = make_app(root, SECRET_KEY="orphan-list-test")
        fish.logbook.write(v2({
            "schemaVersion": 2,
            "trips": [{"id": "trip", "notePhotos": [{"id": "attached", "category": "trip-photos", "filename": "attached.jpg"}]}],
            "lures": [], "flashers": [],
        }), None)
        response = fish.client.get("/api/orphaned-media")

        assert response.status_code == 200
        assert [item["filename"] for item in response.get_json()["media"]] == ["orphan.jpg"]
        assert orphan.read_bytes() == b"keep-me"


def test_media_reference_supports_explicit_category_and_filename() -> None:
    reference = {"category": "trip-photos", "filename": "photo.jpg"}
    assert media_service.media_key_from_reference(reference) == ("trip-photos", "photo.jpg")


def test_queue_claim_rolls_back_when_target_metadata_write_fails() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        queue = uploads / "queue"
        previews = queue / "_previews"
        previews.mkdir(parents=True)
        source = queue / "queued.jpg"
        source.write_bytes(b"queued-original")
        source_metadata = queue / "queued.jpg.json"
        source_metadata.write_text(json.dumps({"mediaType": "image", "previewFilename": "custom-preview.jpg"}))
        source_preview = previews / "custom-preview.jpg"
        source_preview.write_bytes(b"queued-preview")

        fish = make_app(root, PROPAGATE_EXCEPTIONS=False, SECRET_KEY="queue-rollback-test")
        fish.logbook.write(v2({}), None)
        with patch("backend.media_service.UploadLibrary.write_metadata", side_effect=RuntimeError("simulated metadata failure")):
            response = fish.client.post(
                "/api/photo-queue/claim",
                json={"filename": "queued.jpg", "targetCategory": "catch-photos"},
                headers={"X-CSRF-Token": fish.csrf()},
            )

        assert response.status_code == 500
        assert source.read_bytes() == b"queued-original"
        assert source_metadata.is_file()
        assert source_preview.read_bytes() == b"queued-preview"
        assert not [path for path in (uploads / "catch-photos").rglob("*") if path.is_file()]


def test_queue_copy_keeps_source_and_preview_for_review() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        queue = uploads / "queue"
        previews = queue / "_previews"
        previews.mkdir(parents=True)
        source = queue / "queued.jpg"
        source.write_bytes(b"queued-original")
        source_metadata = queue / "queued.jpg.json"
        source_metadata.write_text(json.dumps({"mediaType": "image", "previewFilename": "custom-preview.jpg"}))
        source_preview = previews / "custom-preview.jpg"
        source_preview.write_bytes(b"queued-preview")

        fish = make_app(root, SECRET_KEY="queue-copy-test")
        fish.logbook.write(v2({}), None)
        response = fish.client.post(
            "/api/photo-queue/copy",
            json={"filename": "queued.jpg", "targetCategory": "catch-photos"},
            headers={"X-CSRF-Token": fish.csrf()},
        )

        assert response.status_code == 200
        copied = response.get_json()
        target = uploads / "catch-photos" / copied["filename"]
        target_metadata = target.with_name(f"{target.name}.json")
        target_preview = uploads / "catch-photos" / "_previews" / copied["previewFilename"]
        assert source.read_bytes() == b"queued-original"
        assert source_metadata.is_file()
        assert source_preview.read_bytes() == b"queued-preview"
        assert target.read_bytes() == b"queued-original"
        assert target_metadata.is_file()
        assert target_preview.read_bytes() == b"queued-preview"


def test_queue_delete_removes_metadata_named_preview() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        queue = uploads / "queue"
        previews = queue / "_previews"
        previews.mkdir(parents=True)
        source = queue / "queued.jpg"
        source.write_bytes(b"queued-original")
        metadata = queue / "queued.jpg.json"
        metadata.write_text(json.dumps({"mediaType": "image", "previewFilename": "custom-preview.jpg"}))
        preview = previews / "custom-preview.jpg"
        preview.write_bytes(b"queued-preview")

        fish = make_app(root, SECRET_KEY="queue-delete-test")
        fish.logbook.write(v2({}), None)
        response = fish.client.delete(
            "/api/photo-queue/queued.jpg",
            headers={"X-CSRF-Token": fish.csrf()},
        )

        assert response.status_code == 200
        assert not source.exists()
        assert not metadata.exists()
        assert not preview.exists()
