from __future__ import annotations

import json
from copy import deepcopy
from urllib.parse import urlsplit

from backend.account_service import AccountRemoteError
from backend.backend_config import DEFAULT_LOGBOOK
from backend.trip_transfer_identity import record_trip_transfer
from backend.trip_transfer_service import TripTransferService
from backend.logbook_updates import LOGBOOK_UPDATE_ID, merge_updates, plan_updates, update_inventory


def test_trip_transfer_registration_inventory_and_archive_retry_are_private_and_repeat_safe(fish):
    document = deepcopy(DEFAULT_LOGBOOK)
    document["trips"] = [{
        "id": "local-trip", "title": "Lake Ontario evening", "date": "2026-10-10",
        "gearUsed": [], "catches": [], "lostFish": [],
    }]
    fish.logbook.write(document, None)
    account = fish.app.extensions["fish.account"]
    account.server_url = "https://greatlakestrolling.test"
    account._write_token("private-account-token")

    observed = {"device_secret": None, "inventory": None, "request_ids": [], "uploaded": bytearray(), "fail_once": True}

    def transport(method, url, headers, body):
        path = urlsplit(url).path
        if path.endswith("/api/v1/account/me"):
            assert headers["Authorization"] == "Bearer private-account-token"
            return 200, {"content-type": "application/json"}, b'{"accountId":"account-one","username":"Angler"}'
        if path.endswith("/api/v1/trip-transfers/devices") and method == "POST":
            payload = json.loads(body)
            assert payload == {"name": "Kitchen Desktop", "platform": "desktop"}
            observed["device_secret"] = headers["X-Transfer-Device"]
            return 201, {}, b'{"deviceId":"public-device-id"}'
        if path.endswith("/api/v1/trip-transfers/devices") and method == "GET":
            return 200, {}, b'{"deviceId":"public-device-id","devices":[{"id":"public-device-id","name":"Kitchen Desktop","platform":"desktop","inventoryUpdatedAt":null,"inventory":[]},{"id":"phone-id","name":"Phone","platform":"mobile","inventoryUpdatedAt":null,"inventory":[]}]}'
        if path.endswith("/api/v1/trip-transfers/inventory") and method == "PUT":
            observed["inventory"] = json.loads(body)["trips"]
            return 200, {}, b'{"ok":true}'
        if path.endswith("/api/v1/trip-transfers/uploads") and method == "POST":
            payload = json.loads(body)
            observed["request_ids"].append(payload["requestId"])
            return 201, {}, json.dumps({"uploadId": "upload-one", "maxChunkBytes": 128, "receivedBytes": len(observed["uploaded"])}).encode()
        if path.startswith("/api/v1/trip-transfers/uploads/upload-one/") and path.rsplit("/", 1)[1].isdigit() and method == "POST":
            offset = int(path.rsplit("/", 1)[1])
            assert offset == len(observed["uploaded"])
            observed["uploaded"].extend(body)
            if observed["fail_once"]:
                observed["fail_once"] = False
                raise AccountRemoteError(0, "Test interruption")
            return 200, {}, json.dumps({"receivedBytes": len(observed["uploaded"])}).encode()
        if path.endswith("/api/v1/trip-transfers/uploads/upload-one/complete") and method == "POST":
            return 200, {}, b'{"id":"transfer-one","tripId":"local-trip","version":"sha256:source","title":"Lake Ontario evening","date":"2026-10-10","expiresAt":"2026-10-12T00:00:00Z","deliveries":[{"deviceId":"phone-id","status":"pending"}]}'
        raise AssertionError(f"unhandled: {method} {path}")

    account.transport = transport
    csrf = {"X-CSRF-Token": fish.csrf()}
    registered = fish.client.get("/api/trip-transfers/devices?name=Kitchen%20Desktop")
    assert registered.status_code == 200
    assert registered.get_json()["deviceId"] == "public-device-id"
    assert observed["device_secret"] and observed["device_secret"] != "public-device-id"
    identity_files = list((fish.config.data_dir / "trip-transfers").glob("*.json"))
    identity = json.loads(identity_files[0].read_text(encoding="utf-8"))
    assert identity["deviceId"] == "public-device-id"
    assert identity["secret"] == observed["device_secret"]

    inventory = fish.client.put("/api/trip-transfers/inventory?name=Kitchen%20Desktop", json={}, headers=csrf)
    assert inventory.status_code == 200
    assert observed["inventory"] and observed["inventory"][0]["id"] == "local-trip"
    assert set(observed["inventory"][0]) == {"id", "version"}
    local_trip = inventory.get_json()["localInventory"]["trips"][0]
    assert set(local_trip) == {"localId", "id", "version", "title", "date"}

    failed = fish.client.post("/api/trip-transfers/send", json={"tripId": "local-trip", "recipientIds": ["phone-id"]}, headers=csrf)
    assert failed.status_code == 503
    pending_archives = list((fish.config.data_dir / "trip-transfers" / "pending").glob("*.trip"))
    assert len(pending_archives) == 1
    exact_archive = pending_archives[0].read_bytes()

    sent = fish.client.post("/api/trip-transfers/send", json={"tripId": "local-trip", "recipientIds": ["phone-id"]}, headers=csrf)
    assert sent.status_code == 200
    assert sent.get_json()["id"] == "transfer-one"
    assert len(observed["request_ids"]) == 2 and observed["request_ids"][0] == observed["request_ids"][1]
    assert bytes(observed["uploaded"]) == exact_archive
    assert not pending_archives[0].exists()


def test_inventory_collapses_different_copies_of_one_origin_to_review_sentinel():
    first = {"id": "copy-one", "title": "First copy", "catches": [], "lostFish": []}
    second = {"id": "copy-two", "title": "Second copy", "catches": [], "lostFish": []}
    record_trip_transfer(first, origin_id="origin-trip", version="sha256:first", delivery_id="delivery-first")
    record_trip_transfer(second, origin_id="origin-trip", version="sha256:second", delivery_id="delivery-second")

    inventory = TripTransferService._relay_inventory({"trips": [first, second]})

    assert inventory == [{"id": "origin-trip", "version": "multiple-versions"}]


def test_logbook_delta_applies_new_records_and_preserves_edits_since_inventory():
    desktop = deepcopy(DEFAULT_LOGBOOK)
    desktop["locations"] = []
    desktop["settings"]["timeFormat"] = "12"
    phone = deepcopy(desktop)
    phone["riggings"].append("Custom Three Way")
    phone["locations"].append({
        "id": "new-lake", "name": "New Lake", "coordinates": None, "waterbodyType": "lake",
        "launches": [{"id": "west", "name": "West Ramp", "coordinates": None}],
    })
    phone["rods"].append({"id": "new-rod", "name": "Drift rod", "media": [{"id": "pic", "category": "rods", "filename": "test.jpg"}]})
    phone["settings"]["timeFormat"] = "24"
    receiver = {"id": "desktop", "inventory": update_inventory(desktop)}
    [(recipient, version, payload)] = list(plan_updates(phone, [receiver], ["desktop"], []))
    assert recipient == "desktop"
    assert payload["format"] == LOGBOOK_UPDATE_ID
    assert not list(plan_updates(phone, [receiver], ["desktop"], [{
        "tripId": LOGBOOK_UPDATE_ID, "version": version, "deliveries": [{"deviceId": "desktop", "status": "pending"}],
    }]))
    merged, applied, conflicts = merge_updates(desktop, payload, "receipt")
    assert (applied, conflicts) == (5, 0)
    assert merged["settings"]["timeFormat"] == "24"
    assert merged["locations"] == phone["locations"]
    assert merged["rods"] == [{"id": "new-rod", "name": "Drift rod"}]
    assert "Custom Three Way" in merged["riggings"]
    assert merge_updates(merged, payload, "receipt") == (merged, 0, 0)
    assert not list(plan_updates(phone, [{"id": "desktop", "inventory": update_inventory(merged)}], ["desktop"], []))

    edited = deepcopy(desktop)
    edited["settings"].pop("timeFormat")
    merged, applied, conflicts = merge_updates(edited, payload, "different-receipt")
    assert (applied, conflicts) == (4, 1)
    assert "timeFormat" not in merged["settings"]

