from backend.trip_transfer_identity import record_trip_transfer, trip_transfer_identity


def test_trip_identity_survives_import_remapping_and_changes_when_edited():
    trip = {"id": "original-1", "date": "2026-01-01", "notes": "Lake 🌊", "catches": [{"id": "c1", "quantity": 1.5}], "photo": {"category": "trip-photos", "filename": "fish.jpg", "uri": "file:///local"}}
    source = trip_transfer_identity(trip)
    assert source == {"id": "original-1", "version": "sha256:b2195decfb92d9a7ca58801be03869aec2acb743e6198bc4481cd8ade5622603"}
    imported = {**trip, "id": "local-2", "photo": {"category": "trip-photos", "filename": "remapped.jpg"}}
    record_trip_transfer(imported, origin_id=source["id"], version=source["version"], delivery_id="delivery-1")
    assert trip_transfer_identity(imported) == source
    imported["notes"] = "Edited"
    changed = trip_transfer_identity(imported)
    assert changed["id"] == source["id"]
    assert changed["version"] != source["version"]
