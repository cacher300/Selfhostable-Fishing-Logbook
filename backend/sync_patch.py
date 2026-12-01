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
import zlib
from copy import deepcopy
from typing import Any

from .sync_merge import _is_id_list, json_equal

SAFE_INTEGER = 2**53


class PatchError(ValueError):
    """The changes do not apply to this copy of the logbook."""


def diff(old: dict, new: dict) -> list[dict]:
    """The changes that turn ``old`` into ``new``; empty when they are equal."""
    if not isinstance(old, dict) or not isinstance(new, dict):
        raise PatchError("Only logbook documents can be compared.")
    changes: list[dict] = []
    _diff(old, new, [], changes)
    return changes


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
