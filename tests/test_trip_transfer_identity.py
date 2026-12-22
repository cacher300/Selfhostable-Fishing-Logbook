from backend.trip_transfer_identity import record_trip_transfer, trip_transfer_identity


def test_trip_identity_survives_import_remapping_and_changes_when_edited():
    trip = {"id": "original-1", "date": "2026-01-01", "notes": "Lake 🌊", "catches": [{"id": "c1", "quantity": 1.5}], "photo": {"category": "trip-photos", "filename": "fish.jpg", "uri": "file:///local"}}
    source = trip_transfer_identity(trip)
    assert source == {"id": "original-1", "version": "sha256:37a8dfcbbe6b308e203f32cfff7a86b125d1b59dc8d814ed198b2a98c5873890"}
    imported = {**trip, "id": "local-2", "photo": {"category": "trip-photos", "filename": "remapped.jpg"}}
    record_trip_transfer(imported, origin_id=source["id"], version=source["version"], delivery_id="delivery-1")
    assert trip_transfer_identity(imported) == source
    imported["notes"] = "Edited"
    changed = trip_transfer_identity(imported)
    assert changed["id"] == source["id"]
    assert changed["version"] != source["version"]


def test_trip_identity_ignores_device_local_media_paths_and_normalizes_equivalent_wind_units():
    android = {
        "id": "trip-1",
        "date": "2026-11-21",
        "title": "Brown Trout Drifting Trip #2",
        "wind": "S 6.835 mph, gust 14.292 mph",
        "notePhotos": [{"id": "trip-photo-1", "category": "trip-photos", "filename": "android-trip.jpeg", "previewFilename": "android-trip.jpg", "uri": "content://android/photo/1", "assetId": "asset-1"}],
        "catches": [{"id": "catch-1", "species": "Brown Trout", "photos": [{"id": "catch-photo-1", "category": "catch-photos", "filename": "android-catch.jpeg", "previewFilename": "android-catch.jpg", "uri": "file:///android/catch.jpeg", "assetId": "asset-2"}]}],
    }
    desktop = {
        **android,
        "wind": "S 11 kph, gusts 23",
        "notePhotos": [{"id": "trip-photo-1", "category": "trip-photos", "filename": "desktop-trip.jpeg", "previewFilename": "desktop-trip.jpg", "uri": "/uploads/trip-photos/desktop-trip.jpeg"}],
        "catches": [{"id": "catch-1", "species": "Brown Trout", "photos": [{"id": "catch-photo-1", "category": "catch-photos", "filename": "desktop-catch.jpeg", "previewFilename": "desktop-catch.jpg", "uri": "/uploads/catch-photos/desktop-catch.jpeg"}]}],
    }

    assert trip_transfer_identity(android)["version"] == trip_transfer_identity(desktop)["version"]

    desktop["wind"] = "S 12 kph, gusts 23"
    assert trip_transfer_identity(android)["version"] != trip_transfer_identity(desktop)["version"]
    desktop["wind"] = "S 11 kph, gusts 23"
    desktop["catches"][0]["photos"][0]["caption"] = "Different caption"
    assert trip_transfer_identity(android)["version"] != trip_transfer_identity(desktop)["version"]


def test_existing_transfer_receipt_survives_fingerprint_normalization_until_trip_is_edited():
    trip = {"id": "original-1", "date": "2026-01-01", "notes": "Lake 🌊", "catches": [{"id": "c1", "quantity": 1.5}], "photo": {"category": "trip-photos", "filename": "fish.jpg", "uri": "file:///local"}}
    trip["tripTransfer"] = {
        "originId": "source-trip-1",
        "version": "sha256:source-version",
        "deliveryId": "delivery-1",
        "localFingerprint": "sha256:b2195decfb92d9a7ca58801be03869aec2acb743e6198bc4481cd8ade5622603",
    }

    assert trip_transfer_identity(trip) == {"id": "source-trip-1", "version": "sha256:source-version"}
    trip["notes"] = "Edited after import"
    changed = trip_transfer_identity(trip)
    assert changed["id"] == "source-trip-1"
    assert changed["version"] != "sha256:source-version"


def test_trip_identity_tracks_gear_and_expedition_edits_for_safe_transfer_receipts():
    android = {"id": "trip-1", "date": "2026-08-27", "gearUsed": [{"rodId": "rod-android", "comboId": "combo-1"}], "expeditionId": ""}
    desktop = {**android, "gearUsed": [{"rodId": "rod-desktop", "comboId": "combo-1"}], "expeditionId": "expedition-1"}

    assert trip_transfer_identity(android)["version"] != trip_transfer_identity(desktop)["version"]
