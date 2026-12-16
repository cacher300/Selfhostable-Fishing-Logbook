"""Change-only logbook sync: the changes between two logbook documents.

Devices upload the changes from the revision they merged against instead of the
whole logbook, and apply other devices' changes to their copy of that revision.
A change is one of:

- ``{"op": "set", "path": [...], "value": V}`` stores ``V`` at ``path``;
- ``{"op": "remove", "path": [...]}`` deletes it;
- ``{"op": "order", "path": [...], "ids": [...]}`` puts the items of the list
  at ``path`` in the order of ``ids``.

Path segments are object keys or ``{"id": …}`` for an item of an array of objects
with unique ids, the same paths as merge conflicts use. Applying is strict: a
change that does not fit the document raises :class:`PatchError`, and
:func:`digest` of the result must match the digest sent with the changes, so a
device whose copy drifted downloads a full copy instead.

``Mobile/src/domain/services/logbook-sync-patch.ts`` implements the same rules
and must produce the same digests; change both together.
"""

from __future__ import annotations

import json
import re
import zlib
from copy import deepcopy
from typing import Any

from .sync_merge import _is_id_list, json_equal

SAFE_INTEGER = 2**53
MISSING = object()


class PatchError(ValueError):
    """The changes do not apply to this copy of the logbook."""


def diff(old: dict, new: dict) -> list[dict]:
    """The changes that turn ``old`` into ``new``; empty when they are equal."""
    if not isinstance(old, dict) or not isinstance(new, dict):
        raise PatchError("Only logbook documents can be compared.")
    changes: list[dict] = []
    _diff(old, new, [], changes)
    return changes


_RECORD_NAMES = {
    "trips": "Trip", "catches": "Catch", "lostFish": "Lost fish", "gearUsed": "Setup line",
    "expeditions": "Expedition", "spots": "Fishing spot", "drifts": "Drift", "locations": "Waterbody",
    "launches": "Launch", "people": "Person", "lures": "Lure", "flashers": "Flasher", "reels": "Reel",
    "rods": "Rod", "rodReelCombos": "Rod/reel combo", "experiments": "Experiment", "variants": "Variant",
    "mediaInbox": "Queued item",
}
_COLLECTION_PLURALS = {
    "trips": "Trips", "catches": "Catches", "lostFish": "Lost fish", "gearUsed": "Setup lines",
    "expeditions": "Expeditions", "spots": "Fishing spots", "drifts": "Drifts", "locations": "Waterbodies",
    "launches": "Launches", "people": "People", "lures": "Lures", "flashers": "Flashers", "reels": "Reels",
    "rods": "Rods", "rodReelCombos": "Rod/reel combos", "experiments": "Experiments", "variants": "Variants",
    "mediaInbox": "Queued items",
}
_LABEL_FIELDS = ("title", "name", "species", "lineLabel", "label", "text", "date", "startDate")


def _at_path(document: Any, path: list) -> Any:
    value = document
    for segment in path:
        if isinstance(segment, str):
            if not isinstance(value, dict) or segment not in value:
                return MISSING
            value = value[segment]
        else:
            item_id = segment.get("id") if isinstance(segment, dict) else None
            if not isinstance(value, list) or not isinstance(item_id, str):
                return MISSING
            value = next((item for item in value if isinstance(item, dict) and item.get("id") == item_id), MISSING)
            if value is MISSING:
                return MISSING
    return value


def _humanize(value: str) -> str:
    return re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", value).replace("_", " ")


def _record_label(collection: str, item: Any, fallback_id: str = "") -> str:
    name = next((item.get(field) for field in _LABEL_FIELDS if isinstance(item, dict) and isinstance(item.get(field), str) and item[field].strip()), None)
    noun = _RECORD_NAMES.get(collection, _humanize(collection or "Record"))
    return f"{noun} “{(name or fallback_id[:8]).strip()[:60]}”"


def _entity_labels(path: list, before: dict, after: dict) -> list[str]:
    labels: list[str] = []
    prefix: list = []
    collection = ""
    for segment in path:
        if isinstance(segment, str):
            collection = segment
        else:
            item = _at_path(before, [*prefix, segment])
            if item is MISSING:
                item = _at_path(after, [*prefix, segment])
            labels.append(_record_label(collection, item, segment.get("id", "")))
            collection = ""
        prefix.append(segment)
    return labels


def _display_value(value: Any) -> str:
    if value is MISSING:
        return "not set"
    if value is None:
        return "empty"
    if isinstance(value, str):
        return f"“{value[:97] + '…' if len(value) > 100 else value}”"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if len(encoded) <= 100:
        return encoded
    return f"{len(value)} items" if isinstance(value, list) else "updated object"


def summarize_changes(before: dict, after: dict) -> list[dict]:
    """Summarize changed records and fields for a completed sync result."""
    groups: dict[tuple[str, str], dict] = {}
    for change in diff(before, after):
        path = change["path"]
        if path[0] == "deletedTripIds":
            continue
        last = path[-1]
        is_entity = isinstance(last, dict)
        action = "reordered" if change["op"] == "order" else "removed" if change["op"] == "remove" and is_entity else "added" if change["op"] == "set" and is_entity else "updated"
        labels = _entity_labels(path, before, after)
        collection = last if isinstance(last, str) else "records"
        if labels:
            record = " › ".join(labels)
        elif action == "reordered":
            record = _COLLECTION_PLURALS.get(collection, f"{_humanize(collection)} order")
        else:
            record = "Settings" if path[0] == "settings" else "Logbook"
        fields: list[str] = []
        if action == "reordered":
            def names(value: Any) -> str:
                return ", ".join(_record_label(collection, item, str(item.get("id", "")) if isinstance(item, dict) else "") for item in value) if isinstance(value, list) else "none"

            fields.append(f"order: {names(_at_path(before, path))} → {names(_at_path(after, path))}")
        elif action == "updated":
            last_entity = max((index for index, segment in enumerate(path) if isinstance(segment, dict)), default=-1)
            field_segments = [segment for segment in path[last_entity + 1:] if isinstance(segment, str)]
            if path[0] == "settings" and not labels:
                field_segments = field_segments[1:]
            field = " › ".join(_humanize(item) for item in field_segments) or " › ".join(_humanize(item) for item in path if isinstance(item, str))
            fields.append(f"{field}: {_display_value(_at_path(before, path))} → {_display_value(_at_path(after, path))}")
        key = (action, record)
        if key in groups:
            groups[key]["fields"].extend(fields)
        else:
            groups[key] = {"record": record, "action": action, "fields": fields}
    return list(groups.values())


def _diff(old: Any, new: Any, path: list, changes: list[dict]) -> None:
    if json_equal(old, new):
        return
    if isinstance(old, dict) and isinstance(new, dict):
        for key, value in new.items():
            if key in old:
                _diff(old[key], value, [*path, key], changes)
            else:
                changes.append({"op": "set", "path": [*path, key], "value": deepcopy(value)})
        changes.extend({"op": "remove", "path": [*path, key]} for key in old if key not in new)
        return
    if _is_id_list(old) and _is_id_list(new):
        old_items = {item["id"]: item for item in old}
        new_ids = [item["id"] for item in new]
        kept = set(new_ids)
        changes.extend({"op": "remove", "path": [*path, {"id": item["id"]}]} for item in old if item["id"] not in kept)
        for item in new:
            item_path = [*path, {"id": item["id"]}]
            if item["id"] in old_items:
                _diff(old_items[item["id"]], item, item_path, changes)
            else:
                changes.append({"op": "set", "path": item_path, "value": deepcopy(item)})
        # New items are appended, so only a different order needs saying.
        appended = [item["id"] for item in old if item["id"] in kept] + [
            item_id for item_id in new_ids if item_id not in old_items
        ]
        if appended != new_ids:
            changes.append({"op": "order", "path": list(path), "ids": new_ids})
        return
    changes.append({"op": "set", "path": list(path), "value": deepcopy(new)})


def _item_index(items: list, item_id: str) -> int:
    return next(
        (index for index, item in enumerate(items) if isinstance(item, dict) and item.get("id") == item_id),
        -1,
    )


def _segment_id(segment: Any) -> str:
    item_id = segment.get("id") if isinstance(segment, dict) else None
    if not isinstance(item_id, str) or not item_id:
        raise PatchError("A change has an invalid path.")
    return item_id


def _child(node: Any, segment: Any) -> Any:
    if isinstance(segment, str):
        if not isinstance(node, dict) or segment not in node:
            raise PatchError("A change refers to a value this logbook does not have.")
        return node[segment]
    item_id = _segment_id(segment)
    index = _item_index(node, item_id) if isinstance(node, list) else -1
    if index < 0:
        raise PatchError("A change refers to a record this logbook does not have.")
    return node[index]


def _apply(document: dict, change: Any) -> None:
    path = change.get("path") if isinstance(change, dict) else None
    if not isinstance(path, list) or not path:
        raise PatchError("A change has an invalid path.")
    node: Any = document
    for segment in path[:-1]:
        node = _child(node, segment)
    last = path[-1]
    op = change.get("op")
    if op == "set":
        if "value" not in change:
            raise PatchError("A change has no value.")
        value = deepcopy(change["value"])
        if isinstance(last, str):
            if not isinstance(node, dict):
                raise PatchError("A change refers to a value this logbook does not have.")
            node[last] = value
            return
        item_id = _segment_id(last)
        if not isinstance(node, list) or not isinstance(value, dict) or value.get("id") != item_id:
            raise PatchError("A change refers to a record this logbook does not have.")
        index = _item_index(node, item_id)
        if index >= 0:
            node[index] = value
        else:
            node.append(value)
    elif op == "remove":
        if isinstance(last, str):
            _child(node, last)
            del node[last]
        else:
            _child(node, last)
            del node[_item_index(node, _segment_id(last))]
    elif op == "order":
        items = _child(node, last)
        ids = change.get("ids")
        if not isinstance(items, list) or not _is_id_list(items) or not isinstance(ids, list):
            raise PatchError("A change reorders a list this logbook does not have.")
        by_id = {item["id"]: item for item in items}
        if len(ids) != len(items) or not all(isinstance(item_id, str) for item_id in ids) or set(ids) != set(by_id):
            raise PatchError("A change reorders a list this logbook does not have.")
        items[:] = [by_id[item_id] for item_id in ids]
    else:
        raise PatchError("A change has an unknown operation.")


def apply_changes(document: dict, changes: list) -> dict:
    """A copy of ``document`` with ``changes`` applied in order."""
    if not isinstance(document, dict) or not isinstance(changes, list):
        raise PatchError("The changes do not apply to this logbook.")
    result = deepcopy(document)
    try:
        for change in changes:
            _apply(result, change)
    except RecursionError as error:
        raise PatchError("The changes are nested too deeply.") from error
    return result


def _normalized(value: Any) -> Any:
    """Numbers as JavaScript sees them: integers beyond 2**53 are floats, integral floats are integers."""
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return value
    if isinstance(value, int):
        return float(value) if abs(value) >= SAFE_INTEGER else value
    if isinstance(value, float):
        return int(value) if value.is_integer() and abs(value) < SAFE_INTEGER else value
    if isinstance(value, dict):
        return {key: _normalized(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_normalized(item) for item in value]
    raise PatchError("The logbook contains a value that is not JSON.")


def canonical_json(document: Any) -> bytes:
    """Sorted, compact UTF-8 JSON that the mobile app produces identically."""
    try:
        text = json.dumps(_normalized(document), sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    except (ValueError, RecursionError) as error:
        raise PatchError("The logbook cannot be compared.") from error
    # A lone surrogate becomes "\udxxx", as JavaScript's JSON.stringify writes it.
    return text.encode("utf-8", "backslashreplace")


def digest(document: Any) -> str:
    """Identifies a logbook's content so devices can check they hold the same copy."""
    data = canonical_json(document)
    return f"crc32:{zlib.crc32(data):08x}:{len(data)}"
