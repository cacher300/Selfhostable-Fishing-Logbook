"""Portable saved records and preferences exchanged in Trip Sync."""

import json
import re
from copy import deepcopy

from .account_service import AccountError
from .backend_config import DEFAULT_LOGBOOK
from .logbook_store import validate_logbook
from .shared_trip_units import convert_incoming_measurements
from .trip_transfer_identity import transfer_value_version

LOGBOOK_UPDATE_ID = "logbook-updates:v1"
MAX_LOGBOOK_UPDATE_BYTES = 8 * 1024 * 1024
COLLECTIONS = ("locations", "launches", "spots", "drifts", "people", "lures", "flashers", "rods", "reels", "rodReelCombos")
CHOICES = ("species", "methods", "riggings", "lureTypes", "flasherTypes", "waterClarities", "weatherTypes",
           "reelStyles", "rodTypes", "lineTypes", "structureOptions", "flyCategories", "flyPresentations",
           "waterLevels", "lureBladeTypes", "lureSpoonSizes", "lureBeadSizes", "meatRigTypes",
           "softPlasticTypes", "trollingPresentations", "trollingDirections", "setupLineSides")
SETTINGS = ("units", "timeFormat", "hasFishHawk", "defaultPeople", "defaultTrollingSpreadId", "defaultSavedSetupIds",
            "methodTemperatureProfiles", "hiddenLogbookFields", "gearOptions", "chopRanges", "speciesMapColors", "homePort")
NAMED_SETTINGS = ("riggingOptions", "customFields", "recordFields")
SAVED_SETTINGS = ("savedSetups", "trollingSpreads")
LOCAL_MEDIA_FIELDS = {"media", "photo", "uri", "assetId", "photoUrl"}
DEFAULT_UNITS = DEFAULT_LOGBOOK["settings"]["units"]


def _portable(value):
    if isinstance(value, list):
        return [_portable(item) for item in value]
    if isinstance(value, dict):
        return {key: _portable(item) for key, item in value.items() if key not in LOCAL_MEDIA_FIELDS}
    return value


def _entry_id(scope, key):
    return f"{LOGBOOK_UPDATE_ID}:{transfer_value_version([scope, key])[7:]}"


def _choice_key(value):
    if isinstance(value, str):
        return value
    return value.get("value", "") if isinstance(value, dict) else ""


def _versioned(book):
    result = {}
    settings = book.get("settings", {})

    def add(scope, key, value):
        if isinstance(key, str) and 1 <= len(key.encode("utf-16-le", "surrogatepass")) // 2 <= 1024:
            value = _portable(value)
            result[_entry_id(scope, key)] = (transfer_value_version(value), {"scope": scope, "key": key, "value": value})

    canonical_reels = {"reels": deepcopy(book.get("reels", []))}
    convert_incoming_measurements(canonical_reels, DEFAULT_UNITS, source=settings.get("units", {}))
    for scope in COLLECTIONS:
        if scope == "launches":
            continue
        for row in (canonical_reels["reels"] if scope == "reels" else book.get(scope, [])):
            if scope == "locations":
                place = {key: value for key, value in row.items() if key != "launches"}
                add(scope, row.get("id"), place)
                for launch in row.get("launches", []):
                    if row.get("id") and launch.get("id"):
                        key = json.dumps([row["id"], launch["id"]], ensure_ascii=False, separators=(",", ":"))
                        add("launches", key, launch)
            elif scope == "reels":
                add(scope, row.get("id"), {**row, "lineHistory": row.get("lineHistory") or []})
            else:
                add(scope, row.get("id"), row)
    for scope in CHOICES:
        for value in book.get(scope, []):
            add(scope, _choice_key(value), value)
    for key in SETTINGS:
        if key in settings:
            add("settings", key, settings[key])
    for scope in NAMED_SETTINGS:
        for key, value in (settings.get(scope) or {}).items():
            add(scope, key, value)
    for scope in SAVED_SETTINGS:
        for row in settings.get(scope, []):
            add(scope, row.get("id"), row)
    return result


def update_inventory(book):
    return [{"id": LOGBOOK_UPDATE_ID, "version": "1"}] + [
        {"id": key, "version": version} for key, (version, _) in _versioned(book).items()
    ]


def plan_updates(book, devices, recipient_ids, sent):
    local = _versioned(book)
    for device in devices:
        device_id = device.get("id")
        if device_id not in recipient_ids:
            continue
        inventory = {item["id"]: item["version"] for item in device.get("inventory") or []}
        if inventory.get(LOGBOOK_UPDATE_ID) != "1":
            continue
        changes = [
            {**entry, "base": inventory.get(key)}
            for key, (version, entry) in local.items() if inventory.get(key) != version
        ]
        if not changes:
            continue
        payload = {"format": LOGBOOK_UPDATE_ID, "entries": changes}
        version = transfer_value_version(payload)
        if any(item["tripId"] == LOGBOOK_UPDATE_ID and item["version"] == version and any(
            receipt["deviceId"] == device_id and receipt["status"] == "pending" for receipt in item["deliveries"]
        ) for item in sent):
            continue
        yield device_id, version, payload


def _put_record(rows, key, value):
    if not isinstance(value, dict) or value.get("id") != key:
        raise AccountError("Invalid logbook record.", 400)
    for index, row in enumerate(rows):
        if row.get("id") == key:
            rows[index] = {**row, **value}
            return
    rows.append(value)


def merge_updates(document, payload, receipt_id):
    receipts = document.get("settings", {}).get("logbookUpdateReceipts") or []
    receipts = [item for item in receipts if isinstance(item, str)] if isinstance(receipts, list) else []
    if receipt_id in receipts:
        return document, 0, 0
    if not isinstance(payload, dict) or payload.get("format") != LOGBOOK_UPDATE_ID or not isinstance(payload.get("entries"), list):
        raise AccountError("Invalid logbook updates.", 400)
    inventory = _versioned(document)
    changes = []
    seen = set()
    conflicts = 0
    for entry in payload["entries"]:
        if not isinstance(entry, dict) or set(entry) != {"scope", "key", "value", "base"}:
            raise AccountError("Invalid logbook change.", 400)
        scope, key, base = entry["scope"], entry["key"], entry["base"]
        if not isinstance(scope, str) or not isinstance(key, str) or not key or (
            base is not None and (not isinstance(base, str) or not re.fullmatch(r"sha256:[0-9a-f]{64}", base))
        ):
            raise AccountError("Invalid logbook change.", 400)
        entry_id = _entry_id(scope, key)
        if entry_id in seen:
            raise AccountError("Duplicate logbook change.", 400)
        seen.add(entry_id)
        value = _portable(entry["value"])
        local = inventory.get(entry_id, (None,))[0]
        if local == transfer_value_version(value):
            continue
        if local != base:
            conflicts += 1
            continue
        changes.append((scope, key, value))

    book = deepcopy(document)
    settings = book["settings"]
    for scope, key, value in changes:
        if scope == "settings" and key == "units":
            if not isinstance(value, dict):
                raise AccountError("Invalid logbook units.", 400)
            target_units = {**DEFAULT_UNITS, **settings.get("units", {}), **value}
            convert_incoming_measurements(book, target_units)
            settings["units"] = target_units
            break
    for scope, key, value in sorted(changes, key=lambda change: change[0] == "launches"):
        if scope == "settings" and key in SETTINGS:
            if key != "units":
                settings[key] = value
        elif scope == "launches":
            try:
                pair = json.loads(key)
            except ValueError as error:
                raise AccountError("Invalid launch reference.", 400) from error
            if not isinstance(pair, list) or len(pair) != 2 or not all(isinstance(item, str) for item in pair):
                raise AccountError("Invalid launch reference.", 400)
            place = next((item for item in book["locations"] if item["id"] == pair[0]), None)
            if place is None:
                raise AccountError("The launch's waterbody is missing.", 400)
            _put_record(place.setdefault("launches", []), pair[1], value)
        elif scope == "locations":
            if not isinstance(value, dict):
                raise AccountError("Invalid waterbody.", 400)
            old = next((row for row in book["locations"] if row["id"] == key), {})
            _put_record(book["locations"], key, {**value, "launches": old.get("launches", [])})
        elif scope == "reels":
            if not isinstance(value, dict) or value.get("id") != key:
                raise AccountError("Invalid reel.", 400)
            convert_incoming_measurements({"reels": [value]}, settings.get("units", {}), source=DEFAULT_UNITS)
            old = next((row for row in book["reels"] if row["id"] == key), {})
            history = list(old.get("lineHistory") or [])
            for line in value.get("lineHistory") or []:
                if not isinstance(line, dict):
                    raise AccountError("Invalid reel line history.", 400)
                if isinstance(line.get("id"), str) and line["id"]:
                    _put_record(history, line["id"], line)
                elif line not in history:
                    history.append(line)
            _put_record(book["reels"], key, {**value, "lineHistory": history})
        elif scope in COLLECTIONS:
            _put_record(book[scope], key, value)
        elif scope in CHOICES and _choice_key(value) == key:
            listing = book.setdefault(scope, [])
            index = next((index for index, item in enumerate(listing) if _choice_key(item) == key), None)
            if index is None:
                listing.append(value)
            else:
                listing[index] = value
        elif scope in NAMED_SETTINGS and isinstance(value, dict):
            settings.setdefault(scope, {})[key] = value
        elif scope in SAVED_SETTINGS:
            _put_record(settings.setdefault(scope, []), key, value)
        else:
            raise AccountError("Unsupported logbook change.", 400)
    settings["logbookUpdateReceipts"] = [*receipts[-1999:], receipt_id]
    valid, error = validate_logbook(book)
    if not valid:
        raise AccountError(error or "The logbook updates could not be applied.", 400)
    return book, len(changes), conflicts
