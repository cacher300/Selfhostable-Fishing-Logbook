"""Trip lineage and comparable snapshot fingerprints for device transfers."""

import hashlib
import json
import struct

from .logbook_store import canonical_trip_times


def _canonical(value):
    if value is None or isinstance(value, (str, bool)):
        return value
    if isinstance(value, (int, float)):
        return ["n", struct.pack(">d", float(value or 0)).hex()]
    if isinstance(value, list):
        return ["a", [_canonical(item) for item in value]]
    keys = sorted(value, key=lambda key: key.encode("utf-16-be", "surrogatepass"))
    media = isinstance(value.get("category"), str) and isinstance(value.get("filename"), str)
    return ["o", [[key, _canonical(value[key])] for key in keys if not (media and key in {"uri", "assetId"})]]


def _fingerprint(trip: dict) -> str:
    portable = {key: value for key, value in trip.items() if key != "tripTransfer"}
    portable = canonical_trip_times({"trips": [portable]})["trips"][0]
    encoded = json.dumps(_canonical(portable), ensure_ascii=False, separators=(",", ":")).encode("utf-8", "backslashreplace")
    return f"sha256:{hashlib.sha256(encoded).hexdigest()}"


def trip_transfer_field_versions(trip: dict) -> dict[str, str]:
    portable = {key: value for key, value in trip.items() if key != "tripTransfer"}
    portable = canonical_trip_times({"trips": [portable]})["trips"][0]
    result = {}
    for key, value in portable.items():
        if key == "id":
            continue
        encoded = json.dumps(_canonical(value), ensure_ascii=False, separators=(",", ":")).encode("utf-8", "backslashreplace")
        result[key] = hashlib.sha256(encoded).hexdigest()[:16]
    return result


def trip_transfer_identity(trip: dict) -> dict[str, str]:
    fingerprint = _fingerprint(trip)
    receipt = trip.get("tripTransfer")
    if isinstance(receipt, dict) and isinstance(receipt.get("originId"), str) and receipt["originId"]:
        version = receipt.get("version")
        if not isinstance(version, str) or fingerprint != receipt.get("localFingerprint"):
            version = fingerprint
        return {"id": receipt["originId"], "version": version}
    return {"id": trip["id"], "version": fingerprint}


def record_trip_transfer(trip: dict, *, origin_id: str, version: str, delivery_id: str) -> None:
    previous = trip.get("tripTransfer")
    receipts = []
    if isinstance(previous, dict) and previous.get("originId") == origin_id:
        receipts = [item for item in previous.get("deliveryIds", []) if isinstance(item, str)] if isinstance(previous.get("deliveryIds"), list) else []
        if isinstance(previous.get("deliveryId"), str):
            receipts.append(previous["deliveryId"])
    receipts.append(delivery_id)
    trip["tripTransfer"] = {
        "originId": origin_id,
        "version": version,
        "deliveryId": delivery_id,
        "deliveryIds": list(dict.fromkeys(receipts)),
        "localFingerprint": _fingerprint(trip),
    }
