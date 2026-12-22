from __future__ import annotations

import io
import json
import tempfile
import zipfile
from copy import deepcopy
from pathlib import Path

from PIL import Image

from backend.backend_config import DEFAULT_LOGBOOK
from backend.logbook_store import validate_logbook
from backend.shared_trip_archive import ArchiveMedia, SharedTripArchive, archive_preview, build_shared_logbook, create_shared_archive, merge_shared_archive, read_shared_archive
from backend.account_service import AccountRemoteError
from backend.trip_transfer_identity import record_trip_transfer, trip_transfer_identity
from conftest import make_app


def test_shared_trip_converts_measurements_to_recipient_units():
    source = shared_source()
    source["settings"]["units"].update(fishLength="cm", waterTemperature="C", depth="m")
    trip = source["trips"][0]
    trip["notePhotos"] = []
    trip["waterTemp"] = "10"
    trip["catches"][0].update(length="60.96", fowCaught="15.24 FOW", photos=[])
    archive = SharedTripArchive(build_shared_logbook(source, trip["id"]), {})
    merged, _, imported_id = merge_shared_archive(archive, target_logbook(), {"source-jose": "local-jose"}, "add")
    imported = next(t for t in merged["trips"] if t["id"] == imported_id)
    assert imported["waterTemp"] == "50"
    assert imported["catches"][0]["length"] == "24"
    assert imported["catches"][0]["fowCaught"] == "50 FOW"
    assert archive.logbook["trips"][0]["waterTemp"] == "10"


def test_import_preserves_setup_dependencies_and_polygon_but_not_live_state():
    source = shared_source()
    trip = source["trips"][0]
    trip.update(liveStatus="paused", notePhotos=[], wind="NW 10,5 mph")
    trip["gearUsed"][0].update(cheaterLureId="unused-lure", personId="source-jose")
    trip["catches"][0].update(photos=[], quantity="1,000")
    local = target_logbook()
    local["spots"] = [dict(source["spots"][0], id="circle")]
    source["spots"][0].update(boundaryType="polygon", polygon=source["drifts"][0]["polygon"])
    local["lures"] = [{"id": "unused-lure", "name": "Another lure"}]
    source["settings"]["units"]["windSpeed"] = "mph"
    archive = SharedTripArchive(build_shared_logbook(source, trip["id"]), {})
    assert archive.logbook["trips"][0]["liveStatus"] == "completed"
    archive.logbook["trips"][0]["liveStatus"] = "active"
    merged, _, _ = merge_shared_archive(archive, local, {"source-jose": "local-jose"}, "add")
    imported = merged["trips"][-1]
    assert imported["liveStatus"] == "completed" and trip["liveStatus"] == "paused"
    assert imported["wind"] == "NW 16.898 kph"
    assert imported["people"] == local["people"]
    line = imported["gearUsed"][0]
    assert line["personId"] == "local-jose"
    assert line["cheaterLureId"] != "unused-lure"
    assert next(item for item in merged["lures"] if item["id"] == line["cheaterLureId"])["name"] == "Do not share"
    assert merged["rods"][0]["id"] == merged["rodReelCombos"][0]["rodId"]
    assert merged["reels"][0]["id"] == merged["rodReelCombos"][0]["reelId"]
    assert imported["catches"][0]["spotId"] == merged["spots"][1]["id"]
    assert merged["spots"][1]["polygon"] == source["spots"][0]["polygon"]


def shared_source() -> dict:
    return {**deepcopy(DEFAULT_LOGBOOK),
        "trips": [
            {
                "id": "shared-source",
                "title": "Saturday Salmon",
                "method": "Drifting",
                "weatherFront": "post-front",
                "date": "2026-09-20",
                "location": "Lake Ontario",
                "locationId": "loc-source",
                "launch": "Port Credit",
                "launchId": "launch-source",
                "launchTime": "08:00",
                "linesPulledTime": "12:00",
                "people": [{"id": "source-jose", "name": "José Smith"}],
                "gearUsed": [{"id": "line-source", "comboId": "combo-source", "lureId": "lure-source"}],
                "catches": [{
                    "id": "catch-source",
                    "personId": "source-jose",
                    "lureId": "lure-source",
                    "spotId": "spot-source",
                    "driftId": "drift-source",
                    "driftAssignmentMode": "manual",
                    "photos": [{"id": "source-fish-photo", "category": "catch-photos", "filename": "source-fish.jpg"}],
                }],
                "lostFish": [],
                "notePhotos": [{"id": "source-note-photo", "category": "trip-photos", "filename": "source-note.jpg"}],
            },
            {"id": "unrelated-trip", "title": "Do not share", "catches": [], "lostFish": []},
        ],
        "people": [{"id": "source-jose", "name": "José Smith"}, {"id": "unused-person", "name": "Unused"}],
        "locations": [{
            "id": "loc-source",
            "name": "Lake Ontario",
            "coordinates": None,
            "launches": [{"id": "launch-source", "name": "Port Credit", "coordinates": None}],
        }],
        "spots": [{"id": "spot-source", "name": "The Hole", "coordinates": {"latitude": 43.5, "longitude": -79.6}, "radiusMeters": 100}],
        "drifts": [{"id": "drift-source", "name": "Custom Drift", "waterbody": "Niagara River", "polygon": [
            {"latitude": 43.20, "longitude": -79.05}, {"latitude": 43.21, "longitude": -79.05}, {"latitude": 43.21, "longitude": -79.04},
        ]}],
        "lures": [{"id": "lure-source", "name": "Blue Spoon"}, {"id": "unused-lure", "name": "Do not share"}],
        "flashers": [],
        "rods": [{"id": "rod-source", "name": "Downrigger Rod"}],
        "reels": [{"id": "reel-source", "name": "Downrigger Reel"}],
        "rodReelCombos": [{"id": "combo-source", "rodId": "rod-source", "reelId": "reel-source", "shortName": "Downrigger"}],
    }


def test_experiment_assignments_are_validated_and_private_to_the_logbook(tmp_path):
    book = shared_source()
    book["experiments"] = [{
        "id": "experiment", "name": "Private trial",
        "variants": [{"id": "control", "name": "Control"}, {"id": "test", "name": "Test"}],
    }]
    book["trips"][0]["experimentIds"] = ["experiment"]
    line = book["trips"][0]["gearUsed"][0]
    line["experimentAssignments"] = [{"experimentId": "experiment", "variantId": "control"}]
    line["leaderStrengthLb"] = "8.5"
    assert validate_logbook(book) == (True, None)
    shared = build_shared_logbook(book, "shared-source")
    assert "experiments" not in shared
    assert "experimentIds" not in shared["trips"][0]
    assert "experimentAssignments" not in shared["trips"][0]["gearUsed"][0]
    assert shared["trips"][0]["gearUsed"][0]["leaderStrengthLb"] == "8.5"
    assert line["experimentAssignments"][0]["variantId"] == "control"
    book["trips"][0]["catches"][0]["photos"] = []
    book["trips"][0]["notePhotos"] = []
    fish = make_app(tmp_path, SECRET_KEY="experiment-archive")
    fish.logbook.write(book, None)
    response = fish.client.get("/api/archive")
    assert response.status_code == 200
    with zipfile.ZipFile(io.BytesIO(response.data)) as bundle:
        exported = json.loads(bundle.read("logbook.json"))
    assert exported["experiments"] == book["experiments"]
    assert exported["trips"][0]["experimentIds"] == ["experiment"]
    assert exported["trips"][0]["gearUsed"][0]["experimentAssignments"] == line["experimentAssignments"]
    assert exported["trips"][0]["gearUsed"][0]["leaderStrengthLb"] == "8.5"
    incoming = io.BytesIO()
    with zipfile.ZipFile(incoming, "w") as bundle:
        bundle.writestr("manifest.json", json.dumps({
            "format": "fishing-logbook-shared-trip", "sharedTripArchiveVersion": 2, "schemaVersion": 2,
        }))
        bundle.writestr("logbook.json", json.dumps({**book, "trips": book["trips"][:1]}))
    imported = read_shared_archive(io.BytesIO(incoming.getvalue()))
    assert "experiments" not in imported.logbook
    assert "experimentIds" not in imported.logbook["trips"][0]
    assert "experimentAssignments" not in imported.logbook["trips"][0]["gearUsed"][0]
    assert imported.logbook["trips"][0]["gearUsed"][0]["leaderStrengthLb"] == "8.5"
    line["experimentAssignments"][0]["variantId"] = "missing"
    valid, error = validate_logbook(book)
    assert not valid
    assert "variantId" in error


def test_leader_strength_validation():
    book = shared_source()
    line = book["trips"][0]["gearUsed"][0]
    for value in ("", "6", "8.5", ".5"):
        line["leaderStrengthLb"] = value
        assert validate_logbook(book) == (True, None)
    for value in (8, 0, "0", "0.00", "-6", "6 kg", "6 lb", "1,000", "8\n"):
        line["leaderStrengthLb"] = value
        valid, error = validate_logbook(book)
        assert not valid
        assert "trips[0].gearUsed[0].leaderStrengthLb" in error


def target_logbook(with_overlap: bool = False) -> dict:
    trips = [{"id": "local-history", "title": "Keep this trip", "catches": [], "lostFish": []}]
    if with_overlap:
        trips.append({
            "id": "local-overlap",
            "title": "Saturday Salmon",
            "date": "2026-09-20",
            "location": "Lake Ontario",
            "launch": "Port Credit",
            "launchTime": "09:00",
            "linesPulledTime": "11:00",
            "people": [{"id": "local-jose", "name": "Jose Smith"}],
            "catches": [],
            "lostFish": [],
        })
    return {**deepcopy(DEFAULT_LOGBOOK),
        "trips": trips,
        "people": [{"id": "local-jose", "name": "Jose Smith"}],
        "lures": [],
        "flashers": [],
        "settings": {**deepcopy(DEFAULT_LOGBOOK["settings"]), "theme": "dark"},
    }


def test_same_name_combo_is_exact_only_when_mapped_components_match():
    source = shared_source()
    source["trips"][0]["catches"][0]["photos"] = []
    source["trips"][0]["notePhotos"] = []
    local = target_logbook()
    local["rods"] = [
        {"id": "local-rod", "name": "Downrigger Rod"},
        {"id": "other-rod", "name": "Other Rod"},
    ]
    local["reels"] = [
        {"id": "local-reel", "name": "Downrigger Reel"},
        {"id": "other-reel", "name": "Other Reel"},
    ]
    local["rodReelCombos"] = [
        {"id": "wrong-combo", "name": "Downrigger", "shortName": "Downrigger", "rodId": "other-rod", "reelId": "other-reel"},
        {"id": "right-combo", "name": "Different label", "shortName": "Different label", "rodId": "local-rod", "reelId": "local-reel"},
    ]
    local["settings"]["sharedTripLinks"] = {"rodReelCombos:combo-source": "wrong-combo"}
    archive = SharedTripArchive(build_shared_logbook(source, "shared-source"), {})

    preview = archive_preview(archive, local)
    combo = next(item for item in preview["entities"] if item["collection"] == "rodReelCombos")
    assert combo["suggestedLocalId"] == "right-combo"
    assert next(item for item in combo["candidates"] if item["id"] == "wrong-combo")["match"] == "Possible match"
    assert next(item for item in combo["candidates"] if item["id"] == "right-combo")["match"] == "Exact match"

    mappings = {item["key"]: item["suggestedLocalId"] for item in preview["entities"]}
    merged, _, imported_id = merge_shared_archive(archive, local, mappings, "add")
    imported = next(item for item in merged["trips"] if item["id"] == imported_id)
    assert imported["gearUsed"][0]["comboId"] == "right-combo"
    automatically_merged, _, automatic_id = merge_shared_archive(archive, local, {}, "add")
    automatic_trip = next(item for item in automatically_merged["trips"] if item["id"] == automatic_id)
    assert automatic_trip["gearUsed"][0]["comboId"] == "right-combo"


def test_combo_name_breaks_a_tie_between_matching_rod_and_reel_pairs():
    source = shared_source()
    source["trips"][0]["catches"][0]["photos"] = []
    source["trips"][0]["notePhotos"] = []
    source["rodReelCombos"][0]["shortName"] = "Good Rod 1"
    archive = SharedTripArchive(build_shared_logbook(source, "shared-source"), {})
    local = target_logbook()
    local["rods"] = [{"id": "local-rod", "name": "Downrigger Rod"}]
    local["reels"] = [{"id": "local-reel", "name": "Downrigger Reel"}]
    pair = {"rodId": "local-rod", "reelId": "local-reel"}
    local["rodReelCombos"] = [
        {**pair, "id": f"other-combo-{index}", "shortName": f"Alternate combo {index}"}
        for index in range(6)
    ] + [{**pair, "id": "named-combo", "shortName": "good rod 1"}]
    combo_key = "rodReelCombos:combo-source"

    def preview_combo():
        return next(item for item in archive_preview(archive, local)["entities"] if item["key"] == combo_key)

    suggestion = preview_combo()
    assert suggestion["suggestedLocalId"] == "named-combo"
    assert suggestion["matchKind"] == "exact"
    assert suggestion["candidates"][0]["id"] == "named-combo"
    assert suggestion["candidates"][1]["match"] == "Exact match"

    merged, _, trip_id = merge_shared_archive(archive, local, {}, "add")
    trip = next(item for item in merged["trips"] if item["id"] == trip_id)
    assert trip["gearUsed"][0]["comboId"] == "named-combo"
    assert len(merged["rodReelCombos"]) == len(local["rodReelCombos"])

    local["rodReelCombos"].append({**pair, "id": "same-name", "shortName": "Good Rod 1"})
    assert preview_combo()["suggestedLocalId"] == ""
    local["settings"]["sharedTripLinks"] = {combo_key: "other-combo-0"}
    assert preview_combo()["suggestedLocalId"] == "other-combo-0"


def csrf(client) -> dict[str, str]:
    return {"X-CSRF-Token": client.get("/api/csrf-token").get_json()["csrfToken"]}


def archive_for(client) -> bytes:
    response = client.get("/api/trips/shared-source/shared-archive")
    assert response.status_code == 200
    assert response.mimetype == "application/zip"
    assert response.headers["Content-Disposition"].endswith(".trip\"")
    return response.data


def test_shared_trip_preview_defers_reading_and_downloading_media(tmp_path, monkeypatch):
    photo = io.BytesIO()
    Image.new("RGB", (16, 12), "blue").save(photo, "JPEG")
    contents = photo.getvalue()
    source = shared_source()
    archive = create_shared_archive(source, "shared-source", lambda category, name: ArchiveMedia(category, name, contents, {})).getvalue()
    document = build_shared_logbook(source, "shared-source")
    fish = make_app(tmp_path, SECRET_KEY="shared-trip-preview")
    fish.logbook.write(target_logbook(), None)
    client = fish.client
    headers = csrf(client)
    requests = []
    legacy_service = False

    def account_request(method, path):
        assert method == "GET"
        requests.append(path)
        if path.endswith("/preview"):
            if legacy_service:
                raise AccountRemoteError(404, "Not found")
            return 200, {}, json.dumps({"logbook": document}).encode()
        return 200, {}, archive

    reads = []
    read = zipfile.ZipFile.read
    open_entry = zipfile.ZipFile.open

    def record_read(bundle, name, *args):
        reads.append(name)
        return read(bundle, name, *args)

    opened = []

    def record_open(bundle, name, *args, **kwargs):
        opened.append(name)
        return open_entry(bundle, name, *args, **kwargs)

    def open_download(share_id):
        requests.append(f"/api/v1/trip-shares/{share_id}/download")
        return io.BytesIO(archive), str(len(archive))

    monkeypatch.setattr(fish.app.extensions["fish.account"], "account_api_request", account_request)
    monkeypatch.setattr(fish.app.extensions["fish.account"], "open_trip_share_download", open_download)
    monkeypatch.setattr(zipfile.ZipFile, "read", record_read)
    monkeypatch.setattr(zipfile.ZipFile, "open", record_open)

    preview_url = "/api/shared-trip-archive/preview"
    share_path = "/api/v1/trip-shares/test-share"
    review = client.post(preview_url, data={"shareId": "test-share"}, headers=headers)
    assert review.status_code == 200
    assert requests == [f"{share_path}/preview"]
    assert reads == []

    legacy_service = True
    fallback = client.post(preview_url, data={"shareId": "test-share"}, headers=headers)
    assert fallback.status_code == 501
    assert requests == [f"{share_path}/preview"] * 2
    assert reads == []

    local_preview = client.post(preview_url, data={"archive": (io.BytesIO(archive), "shared.trip")}, headers=headers)
    assert local_preview.get_json() == review.get_json()
    assert reads == ["manifest.json", "logbook.json"]

    reads.clear()
    imported = client.post("/api/shared-trip-archive/import", data={"shareId": "test-share", "duplicateAction": "add"}, headers=headers)
    assert imported.status_code == 200
    assert requests[-1] == f"{share_path}/download"
    assert "media/catch-photos/source-fish.jpg" in opened
    trip_id = imported.get_json()["tripId"]
    saved = next(trip for trip in fish.logbook.read().document["trips"] if trip["id"] == trip_id)
    photo_name = saved["catches"][0]["photos"][0]["filename"]
    assert (tmp_path / "uploads" / "catch-photos" / photo_name).read_bytes() == contents


def test_shared_trip_export_and_import_preserve_only_required_records() -> None:
    def jpeg(size: tuple[int, int]) -> bytes:
        output = io.BytesIO()
        Image.new("RGB", size, "blue").save(output, "JPEG")
        return output.getvalue()

    fish_preview = jpeg((16, 12))
    note_original = jpeg((32, 24))
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        for category, filename, content in (
            ("catch-photos", "source-fish.jpg", b"fish"),
            ("trip-photos", "source-note.jpg", note_original),
        ):
            path = uploads / category / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
            metadata = {"mimeType": "image/jpeg"}
            metadata["previewFilename"] = f"{path.stem}-preview.jpg"
            preview = path.parent / "_previews" / metadata["previewFilename"]
            preview.parent.mkdir(parents=True, exist_ok=True)
            preview.write_bytes(fish_preview if filename == "source-fish.jpg" else note_original[:-20])
            (path.with_name(f"{filename}.json")).write_text(json.dumps(metadata))

        fish = make_app(root, SECRET_KEY="shared-trip-export")
        source = shared_source()
        source["trips"][0]["catches"][0]["photos"][0]["previewFilename"] = "source-fish-preview.jpg"
        fish.logbook.write(source, None)
        client = fish.client
        archive = archive_for(client)

        with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
            manifest = json.loads(bundle.read("manifest.json"))
            shared = json.loads(bundle.read("logbook.json"))
            assert manifest["format"] == "fishing-logbook-shared-trip"
            assert len(shared["trips"]) == 1
            assert shared["trips"][0]["id"] == "shared-source"
            assert shared["trips"][0]["launchTime"] == "08:00"
            assert shared["trips"][0]["weatherFront"] == "post-front"
            assert [item["id"] for item in shared["lures"]] == ["lure-source"]
            assert [item["id"] for item in shared["drifts"]] == ["drift-source"]
            assert bundle.read("media/catch-photos/source-fish.jpg") == b"fish"

        fish.logbook.write(target_logbook(), None)
        preview = client.post(
            "/api/shared-trip-archive/preview",
            data={"archive": (io.BytesIO(archive), "shared-trip.trip")},
            headers=csrf(client),
            content_type="multipart/form-data",
        )
        assert preview.status_code == 200
        assert preview.get_json()["people"][0]["suggestedLocalId"] == "local-jose"

        imported = client.post(
            "/api/shared-trip-archive/import",
            data={
                "archive": (io.BytesIO(archive), "shared-trip.trip"),
                "personMappings": json.dumps({"source-jose": "local-jose"}),
                "duplicateAction": "add",
            },
            headers=csrf(client),
            content_type="multipart/form-data",
        )
        assert imported.status_code == 200
        imported_trip_id = imported.get_json()["tripId"]
        stored = fish.logbook.read().document
        assert {trip["id"] for trip in stored["trips"]} == {"local-history", imported_trip_id}
        imported_trip = next(trip for trip in stored["trips"] if trip["id"] == imported_trip_id)
        assert imported_trip["weatherFront"] == "post-front"
        assert imported_trip["people"][0]["id"] == "local-jose"
        assert imported_trip["catches"][0]["personId"] == "local-jose"
        assert next(item for item in stored["drifts"] if item["name"] == "Custom Drift")["id"] == imported_trip["catches"][0]["driftId"]
        imported_photo = imported_trip["catches"][0]["photos"][0]
        imported_filename = imported_photo["filename"]
        assert imported_filename != "source-fish.jpg"
        assert (uploads / "catch-photos" / imported_filename).read_bytes() == b"fish"
        imported_metadata = json.loads((uploads / "catch-photos" / f"{imported_filename}.json").read_text())
        assert imported_photo["previewFilename"] == imported_metadata["previewFilename"] != "source-fish-preview.jpg"
        preview_url = f"/uploads/catch-photos/_previews/{imported_photo['previewFilename']}"
        with client.get(preview_url) as preview_response:
            assert preview_response.data == fish_preview
        note = imported_trip["notePhotos"][0]
        with client.get(f"/uploads/trip-photos/{note['filename']}") as original_response:
            assert original_response.data == note_original
        with client.get(f"/uploads/trip-photos/_previews/{note['previewFilename']}") as rebuilt_preview:
            assert rebuilt_preview.status_code == 200
            with Image.open(io.BytesIO(rebuilt_preview.data)) as rebuilt:
                rebuilt.load()
                assert rebuilt.size == (32, 24)
        assert stored["settings"]["theme"] == "dark"


def test_shared_trip_overlap_requires_explicit_selection_and_can_keep_local_or_replace() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        for category, filename in (("catch-photos", "source-fish.jpg"), ("trip-photos", "source-note.jpg")):
            path = uploads / category / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"media")
            path.with_name(f"{filename}.json").write_text("{}")

        fish = make_app(root, SECRET_KEY="shared-trip-overlap")
        fish.logbook.write(shared_source(), None)
        client = fish.client
        archive = archive_for(client)
        fish.logbook.write(target_logbook(with_overlap=True), None)

        preview = client.post(
            "/api/shared-trip-archive/preview",
            data={"archive": (io.BytesIO(archive), "shared-trip.zip")},
            headers=csrf(client),
            content_type="multipart/form-data",
        )
        assert [item["id"] for item in preview.get_json()["candidates"]] == ["local-overlap"]

        kept = client.post(
            "/api/shared-trip-archive/import",
            data={
                "archive": (io.BytesIO(archive), "shared-trip.zip"),
                "personMappings": json.dumps({"source-jose": "local-jose"}),
                "duplicateAction": "keep-local",
            },
            headers=csrf(client),
            content_type="multipart/form-data",
        )
        assert kept.status_code == 200
        assert kept.get_json()["cancelled"] is True
        assert any(trip["id"] == "local-overlap" for trip in fish.logbook.read().document["trips"])

        replaced = client.post(
            "/api/shared-trip-archive/import",
            data={
                "archive": (io.BytesIO(archive), "shared-trip.zip"),
                "personMappings": json.dumps({"source-jose": "local-jose"}),
                "duplicateAction": "replace",
                "replacementTripId": "local-overlap",
            },
            headers=csrf(client),
            content_type="multipart/form-data",
        )
        assert replaced.status_code == 200
        stored_ids = {trip["id"] for trip in fish.logbook.read().document["trips"]}
        assert "local-history" in stored_ids
        assert replaced.get_json()["tripId"] == "local-overlap"
        assert replaced.get_json()["tripId"] in stored_ids


def test_shared_trip_preview_rejects_full_backup_format_without_mutating_logbook() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        fish = make_app(root, SECRET_KEY="shared-trip-invalid")
        original = target_logbook()
        fish.logbook.write(original, None)
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as bundle:
            bundle.writestr("manifest.json", json.dumps({"format": "fishing-logbook-archive", "archiveVersion": 2}))
            bundle.writestr("logbook.json", json.dumps(original))
        archive.seek(0)
        response = fish.client.post(
            "/api/shared-trip-archive/preview",
            data={"archive": (archive, "backup.zip")},
            headers=csrf(fish.client),
            content_type="multipart/form-data",
        )
        assert response.status_code == 400
        assert "not a supported shared trip archive" in response.get_json()["error"]
        assert fish.logbook.read().document["trips"][0]["id"] == "local-history"


def test_shared_trip_preview_rejects_unsafe_media_paths_without_mutating_logbook() -> None:
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        uploads = root / "uploads"
        fish = make_app(root, SECRET_KEY="shared-trip-unsafe")
        original = target_logbook()
        payload = shared_source()
        payload["trips"] = payload["trips"][:1]
        payload["lures"] = payload["lures"][:1]
        fish.logbook.write(original, None)
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as bundle:
            bundle.writestr("manifest.json", json.dumps({"format": "fishing-logbook-shared-trip", "sharedTripArchiveVersion": 2, "schemaVersion": 2}))
            bundle.writestr("logbook.json", json.dumps(payload))
            bundle.writestr("media/catch-photos/../../escape.jpg", b"unsafe")
        archive.seek(0)
        response = fish.client.post(
            "/api/shared-trip-archive/preview",
            data={"archive": (archive, "unsafe.zip")},
            headers=csrf(fish.client),
            content_type="multipart/form-data",
        )
        assert response.status_code == 400
        assert "invalid media path" in response.get_json()["error"]
        assert fish.logbook.read().document["trips"][0]["id"] == "local-history"


class TransferReceiptStub:
    def __init__(self, metadata, archive, guard_active=None):
        self.metadata = {"tripId": metadata.get("tripId", metadata.get("id")), "version": metadata["version"]}
        self.archive = archive
        self.guard_active = guard_active
        self.acknowledged = []

    def transfer_metadata(self, delivery_id):
        assert delivery_id
        return self.metadata

    def download(self, delivery_id):
        assert delivery_id
        return self.archive, "application/zip"

    def open_download(self, delivery_id):
        assert delivery_id
        return io.BytesIO(self.archive), len(self.archive), "application/zip"

    def acknowledge(self, delivery_id):
        if self.guard_active is not None:
            assert self.guard_active(), "transfer receipt must be acknowledged inside the serialized local write guard"
        self.acknowledged.append(delivery_id)


def _transfer_fixture(source):
    source = deepcopy(source)
    trip = source["trips"][0]
    trip["notePhotos"] = []
    for catch in trip.get("catches", []):
        catch["photos"] = []
    archive = create_shared_archive(source, trip["id"], lambda _category, _filename: None).getvalue()
    identity = trip_transfer_identity(trip)
    return source, archive, identity


def test_transfer_duplicate_from_existing_trip_is_acked_inside_write_guard(tmp_path, monkeypatch):
    source, archive, identity = _transfer_fixture(shared_source())
    fish = make_app(tmp_path, SECRET_KEY="transfer-old-sync-duplicate")
    fish.logbook.write(source, None)
    guard = {"active": False}
    original = fish.logbook.serialize_writes

    from contextlib import contextmanager

    @contextmanager
    def tracked_guard():
        with original():
            guard["active"] = True
            try:
                yield
            finally:
                guard["active"] = False

    monkeypatch.setattr(fish.logbook, "serialize_writes", tracked_guard)
    relay = TransferReceiptStub(identity, archive, lambda: guard["active"])
    fish.app.extensions["fish.trip_transfers"] = relay

    response = fish.client.post(
        "/api/shared-trip-archive/import",
        data={"transferId": "new-delivery", "duplicateAction": "add"},
        headers=csrf(fish.client),
        content_type="multipart/form-data",
    )

    assert response.status_code == 200
    assert response.get_json()["duplicate"] is True
    assert response.get_json()["tripId"] == identity["id"]
    assert relay.acknowledged == ["new-delivery"]
    assert len(fish.logbook.read().document["trips"]) == len(source["trips"])


def test_transfer_does_not_suppress_changed_trip_by_old_receipt_version(tmp_path):
    source, archive, identity = _transfer_fixture(shared_source())
    local = deepcopy(source)
    existing = local["trips"][0]
    record_trip_transfer(existing, origin_id=identity["id"], version=identity["version"], delivery_id="old-delivery")
    existing["title"] = "Edited local copy"
    fish = make_app(tmp_path, SECRET_KEY="transfer-changed-copy")
    fish.logbook.write(local, None)
    relay = TransferReceiptStub(identity, archive)
    fish.app.extensions["fish.trip_transfers"] = relay

    response = fish.client.post(
        "/api/shared-trip-archive/import",
        data={"transferId": "new-delivery", "duplicateAction": "add"},
        headers=csrf(fish.client),
        content_type="multipart/form-data",
    )

    assert response.status_code == 200
    assert response.get_json().get("duplicate") is not True
    assert response.get_json()["tripId"] != existing["id"]
    assert relay.acknowledged == ["new-delivery"]
    assert len(fish.logbook.read().document["trips"]) == len(source["trips"]) + 1


def test_transfer_retry_matches_receipt_history_even_after_local_edit(tmp_path):
    source, archive, identity = _transfer_fixture(shared_source())
    local = deepcopy(source)
    existing = local["trips"][0]
    record_trip_transfer(existing, origin_id=identity["id"], version=identity["version"], delivery_id="first-delivery")
    record_trip_transfer(existing, origin_id=identity["id"], version=identity["version"], delivery_id="second-delivery")
    existing["title"] = "Edited after receipt"
    fish = make_app(tmp_path, SECRET_KEY="transfer-retry-history")
    fish.logbook.write(local, None)
    relay = TransferReceiptStub(identity, archive)
    fish.app.extensions["fish.trip_transfers"] = relay

    response = fish.client.post(
        "/api/shared-trip-archive/import",
        data={"transferId": "first-delivery", "duplicateAction": "add"},
        headers=csrf(fish.client),
        content_type="multipart/form-data",
    )

    assert response.status_code == 200
    assert response.get_json()["duplicate"] is True
    assert response.get_json()["tripId"] == existing["id"]
    assert relay.acknowledged == ["first-delivery"]
    assert len(fish.logbook.read().document["trips"]) == len(source["trips"])
