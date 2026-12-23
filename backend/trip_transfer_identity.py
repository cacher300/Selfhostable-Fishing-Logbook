"""Trip lineage and comparable snapshot fingerprints for device transfers."""

import hashlib
import json
import math
import re
import struct

from .logbook_store import canonical_trip_times


_WIND_UNIT_FACTORS = {"kph": 1, "kmh": 1, "km/h": 1, "mph": 1.609344, "kn": 1.852, "kt": 1.852, "kts": 1.852, "knot": 1.852, "knots": 1.852}
_WIND_SPEED = re.compile(r"([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(knots?|kts|kt|kn|km/h|kmh|kph|mph)\b", re.IGNORECASE)
_BARE_GUST = re.compile(r"(\bgusts?\s*)([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))(?![\d.,])(?!\s*(?:knots?|kts|kt|kn|km/h|kmh|kph|mph)\b)", re.IGNORECASE)


def _canonical_wind(value: str) -> str:
    inferred_factor = None

    def with_unit(match):
        nonlocal inferred_factor
        factor = _WIND_UNIT_FACTORS[match.group(2).lower()]
        if inferred_factor is None:
            inferred_factor = factor
        kph = float(match.group(1).replace(",", ".")) * factor
        rounded = math.copysign(math.floor(abs(kph) * 10 + 0.5) / 10, kph)
        text = f"{rounded:.1f}".rstrip("0").rstrip(".")
        return f"{text} kph"

    with_units = _WIND_SPEED.sub(with_unit, value)
    if inferred_factor is None:
        with_bare_gusts = with_units
    else:
        def bare_gust(match):
            kph = float(match.group(2).replace(",", ".")) * inferred_factor
            rounded = math.copysign(math.floor(abs(kph) * 10 + 0.5) / 10, kph)
            text = f"{rounded:.1f}".rstrip("0").rstrip(".")
            return f"{match.group(1)}{text} kph"

        with_bare_gusts = _BARE_GUST.sub(bare_gust, with_units)
    return re.sub(r"\bgusts?\b", "gust", re.sub(r"\s+", " ", with_bare_gusts).strip(), flags=re.IGNORECASE)


def _canonical(value, key=None):
    if value is None or isinstance(value, (str, bool)):
        if key == "wind" and isinstance(value, str):
            return _canonical_wind(value)
        return value
    if isinstance(value, (int, float)):
        return ["n", struct.pack(">d", float(value or 0)).hex()]
    if isinstance(value, list):
        return ["a", [_canonical(item) for item in value]]
    keys = sorted(value, key=lambda key: key.encode("utf-16-be", "surrogatepass"))
    media = isinstance(value.get("category"), str) and isinstance(value.get("filename"), str)
    return ["o", [[key, _canonical(value[key], key)] for key in keys if not (media and key in {"uri", "assetId", "filename", "previewFilename"})]]


def transfer_value_version(value) -> str:
    encoded = json.dumps(_canonical(value), ensure_ascii=False, separators=(",", ":")).encode("utf-8", "backslashreplace")
    return f"sha256:{hashlib.sha256(encoded).hexdigest()}"


def _fingerprint(trip: dict) -> str:
    portable = {key: value for key, value in trip.items() if key != "tripTransfer"}
    return transfer_value_version(canonical_trip_times({"trips": [portable]})["trips"][0])


def _legacy_fingerprint(trip: dict) -> str:
    """The pre-normalization representation used by persisted local receipts."""
    portable = {key: value for key, value in trip.items() if key != "tripTransfer"}
    portable = canonical_trip_times({"trips": [portable]})["trips"][0]

    def legacy(value):
        if value is None or isinstance(value, (str, bool)):
            return value
        if isinstance(value, (int, float)):
            return ["n", struct.pack(">d", float(value or 0)).hex()]
        if isinstance(value, list):
            return ["a", [legacy(item) for item in value]]
        keys = sorted(value, key=lambda key: key.encode("utf-16-be", "surrogatepass"))
        media = isinstance(value.get("category"), str) and isinstance(value.get("filename"), str)
        return ["o", [[key, legacy(value[key])] for key in keys if not (media and key in {"uri", "assetId"})]]

    encoded = json.dumps(legacy(portable), ensure_ascii=False, separators=(",", ":")).encode("utf-8", "backslashreplace")
    return f"sha256:{hashlib.sha256(encoded).hexdigest()}"


def trip_transfer_identity(trip: dict) -> dict[str, str]:
    fingerprint = _fingerprint(trip)
    receipt = trip.get("tripTransfer")
    if isinstance(receipt, dict) and isinstance(receipt.get("originId"), str) and receipt["originId"]:
        version = receipt.get("version")
        if not isinstance(version, str) or receipt.get("localFingerprint") not in {fingerprint, _legacy_fingerprint(trip)}:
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
