"""Three-way merge of v2 logbook documents for logbook sync.

Each synced device keeps the last document it agreed on with the Great Lakes
Trolling sync service (the *base*). A sync merges the base, this device's
document (*local*) and the service's current document (*remote*):

- A value changed on only one side takes that side's change.
- Objects merge key by key; arrays of objects with unique ``id`` values merge
  item by item; arrays of unique strings merge as sets.
- When both sides changed the same scalar value, ``prefer`` decides which one
  is kept and the other is recorded as a conflict the user can review.
- An item deleted on one side but edited on the other is kept, never lost.

After merging, :func:`repair_document` restores entities that are still
referenced by an ``...Id`` field and renames duplicate names that the schema
forbids. :func:`merge_documents` validates the result and falls back to a
whole-entity merge before giving up, so an invalid document is never stored.

``Mobile/src/domain/services/logbook-sync-merge.ts`` implements the same rules;
change both together.
"""

from __future__ import annotations

import json
import re
import uuid
from copy import deepcopy
from datetime import datetime, timezone
from typing import Any, Callable, Iterable

from .shared_trip_units import convert_incoming_measurements


class _Missing:
    def __repr__(self) -> str:
        return "MISSING"


MISSING: Any = _Missing()
MAX_CONFLICTS = 100
MAX_CONFLICT_VALUE_BYTES = 64 * 1024
LABEL_FIELDS = ("title", "name", "species", "label", "text", "date", "startDate")
COLLECTION_LABELS = {
    "trips": "Trip",
    "expeditions": "Expedition",
    "spots": "Spot",
    "locations": "Waterbody",
    "launches": "Launch",
    "people": "Person",
    "lures": "Lure",
    "flashers": "Flasher",
    "reels": "Reel",
    "rods": "Rod",
    "rodReelCombos": "Rod and reel",
    "catches": "Catch",
    "lostFish": "Lost fish",
    "setupLines": "Setup line",
    "gearUsed": "Setup line",
    "checklists": "Checklist",
    "items": "Item",
    "trollingSpreads": "Trolling spread",
    "savedSetups": "Saved setup",
    "lineHistory": "Line history",
}

Validator = Callable[[dict], "tuple[bool, str | None]"]


class SyncMergeError(ValueError):
    """The merged logbook is invalid even after repairs; nothing was written."""


def json_equal(left: Any, right: Any) -> bool:
    """JSON value equality: ``1 == 1.0`` but ``True != 1``; key order is ignored."""
    if left is right:
        return True
    if isinstance(left, bool) or isinstance(right, bool):
        return isinstance(left, bool) and isinstance(right, bool) and left == right
    if isinstance(left, (int, float)) and isinstance(right, (int, float)):
        return left == right
    if isinstance(left, dict):
        if not isinstance(right, dict) or len(left) != len(right):
            return False
        return all(key in right and json_equal(value, right[key]) for key, value in left.items())
    if isinstance(left, list):
        if not isinstance(right, list) or len(left) != len(right):
            return False
        return all(json_equal(a, b) for a, b in zip(left, right))
    if isinstance(left, (str, type(None))):
        return type(left) is type(right) and left == right
    return False


def _is_id_list(value: Any) -> bool:
    if not isinstance(value, list):
        return False
    seen: set[str] = set()
    for item in value:
        item_id = item.get("id") if isinstance(item, dict) else None
        if not isinstance(item_id, str) or not item_id or item_id in seen:
            return False
        seen.add(item_id)
    return True


def _is_string_set(value: Any) -> bool:
    return isinstance(value, list) and all(isinstance(item, str) for item in value) and len(set(value)) == len(value)


def _humanize(key: str) -> str:
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", key).lower()


def _item_label(collection: str, item: Any) -> str:
    noun = COLLECTION_LABELS.get(collection, _humanize(collection).capitalize())
    if isinstance(item, dict):
        for field in LABEL_FIELDS:
            value = item.get(field)
            if isinstance(value, str) and value.strip():
                return f"{noun} “{value.strip()[:60]}”"
    return noun


def _capped(value: Any) -> tuple[bool, Any]:
    """Return ``(stored, value)``; values too large to keep in sync state are dropped."""
    if value is MISSING:
        return True, MISSING
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if len(encoded.encode("utf-8", "surrogatepass")) > MAX_CONFLICT_VALUE_BYTES:
        return False, None
    return True, value


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


class _Merger:
    def __init__(self, prefer: str, *, coarse: bool = False) -> None:
        if prefer not in {"local", "remote"}:
            raise ValueError("prefer must be 'local' or 'remote'")
        self.prefer = prefer
        self.coarse = coarse
        self.conflicts: list[dict] = []
        self.omitted_conflicts = 0
        self.at = _now_iso()

    def conflict(self, path: list, labels: list[str], kind: str, local: Any, remote: Any, kept: str) -> None:
        if len(self.conflicts) >= MAX_CONFLICTS:
            self.omitted_conflicts += 1
            return
        record: dict[str, Any] = {
            "id": uuid.uuid4().hex,
            "path": deepcopy(path),
            "label": " › ".join(labels) or "Logbook",
            "kind": kind,
            "kept": kept,
            "at": self.at,
        }
        for side, value in (("local", local), ("remote", remote)):
            stored, capped = _capped(value)
            if value is MISSING:
                record[f"{side}Deleted"] = True
            elif stored:
                record[f"{side}Value"] = deepcopy(capped)
            else:
                record[f"{side}TooLarge"] = True
        self.conflicts.append(record)

    def merge(self, base: Any, local: Any, remote: Any, path: list, labels: list[str]) -> Any:
        if json_equal(local, remote):
            return local
        two_way = base is MISSING
        if not two_way:
            if json_equal(base, local):
                return remote
            if json_equal(base, remote):
                return local
        if local is MISSING or remote is MISSING:
            if two_way:
                return remote if local is MISSING else local
            # Deleted on one side, edited on the other: never lose the edit.
            if local is MISSING:
                self.conflict(path, labels, "deleted-here", local, remote, "remote")
                return remote
            self.conflict(path, labels, "deleted-elsewhere", local, remote, "local")
            return local
        inside_item = any(isinstance(segment, dict) for segment in path)
        if not (self.coarse and inside_item):
            if isinstance(local, dict) and isinstance(remote, dict):
                return self.merge_dict(base if isinstance(base, dict) else MISSING, local, remote, path, labels)
            if isinstance(local, list) and isinstance(remote, list):
                list_base = base if isinstance(base, list) else MISSING
                if _is_id_list(local) and _is_id_list(remote) and (list_base is MISSING or _is_id_list(list_base)):
                    return self.merge_id_list(list_base, local, remote, path, labels)
                if _is_string_set(local) and _is_string_set(remote) and (list_base is MISSING or _is_string_set(list_base)):
                    return self.merge_string_set(list_base, local, remote)
        kept = self.prefer
        self.conflict(path, labels, "edited-both", local, remote, kept)
        return local if kept == "local" else remote

    def merge_dict(self, base: Any, local: dict, remote: dict, path: list, labels: list[str]) -> dict:
        result: dict = {}
        keys = list(local) + [key for key in remote if key not in local]
        for key in keys:
            value = self.merge(
                base.get(key, MISSING) if isinstance(base, dict) else MISSING,
                local.get(key, MISSING),
                remote.get(key, MISSING),
                [*path, key],
                [*labels, _humanize(key)],
            )
            if value is not MISSING:
                result[key] = value
        return result

    def merge_id_list(self, base: Any, local: list, remote: list, path: list, labels: list[str]) -> list:
        collection = next((segment for segment in reversed(path) if isinstance(segment, str)), "")
        base_items = {item["id"]: item for item in base} if isinstance(base, list) else {}
        local_items = {item["id"]: item for item in local}
        remote_items = {item["id"]: item for item in remote}
        item_labels = labels[:-1] if labels and labels[-1] == _humanize(collection) else labels
        kept: dict[str, Any] = {}
        for item_id in [*local_items, *(key for key in remote_items if key not in local_items)]:
            source = local_items.get(item_id, remote_items.get(item_id))
            value = self.merge(
                base_items.get(item_id, MISSING) if base is not MISSING else MISSING,
                local_items.get(item_id, MISSING),
                remote_items.get(item_id, MISSING),
                [*path, {"id": item_id}],
                [*item_labels, _item_label(collection, source)],
            )
            if value is not MISSING:
                kept[item_id] = value
        order = _merged_order(
            [item["id"] for item in base] if isinstance(base, list) else [],
            list(local_items),
            list(remote_items),
            kept,
        )
        return [kept[item_id] for item_id in order]

    @staticmethod
    def merge_string_set(base: Any, local: list, remote: list) -> list:
        base_values = set(base) if isinstance(base, list) else set()
        remote_values = set(remote)
        local_values = set(local)
        result = [value for value in local if value in remote_values or value not in base_values]
        present = set(result)
        for value in remote:
            if value not in present and (value not in base_values or value in local_values):
                result.append(value)
                present.add(value)
        return result


def _merged_order(base_ids: list[str], local_ids: list[str], remote_ids: list[str], kept: dict[str, Any]) -> list[str]:
    """Keep one side's order and slot the other side's additions after their neighbours.

    Local order wins unless only the remote side reordered existing items.
    """
    local_set, remote_set, base_set = set(local_ids), set(remote_ids), set(base_ids)
    shared = [item for item in base_ids if item in local_set and item in remote_set]
    local_shared = [item for item in local_ids if item in base_set and item in remote_set]
    remote_shared = [item for item in remote_ids if item in base_set and item in local_set]
    if local_shared == shared and remote_shared != shared:
        primary, secondary = remote_ids, local_ids
    else:
        primary, secondary = local_ids, remote_ids
    result = [item for item in primary if item in kept]
    placed = set(result)
    for index, item in enumerate(secondary):
        if item in placed or item not in kept:
            continue
        position = 0
        for neighbour in reversed(secondary[:index]):
            if neighbour in placed:
                position = result.index(neighbour) + 1
                break
        result.insert(position, item)
        placed.add(item)
    return result


def merge_values(base: Any, local: Any, remote: Any, *, prefer: str = "local", coarse: bool = False) -> tuple[Any, list[dict], int]:
    """Merge three JSON values; returns ``(merged, conflicts, omitted_conflict_count)``.

    ``base`` may be :data:`MISSING` for a two-way union (first sync of a device
    that already had data).
    """
    merger = _Merger(prefer, coarse=coarse)
    merged = merger.merge(base, local, remote, [], [])
    return merged, merger.conflicts, merger.omitted_conflicts


# Repairs -------------------------------------------------------------------------


def _id_arrays(document: Any) -> dict[tuple, list]:
    """Every array of id'd objects, keyed by its path (items addressed by id)."""
    found: dict[tuple, list] = {}

    def walk(value: Any, path: tuple) -> None:
        if isinstance(value, dict):
            for key, item in value.items():
                walk(item, (*path, key))
        elif isinstance(value, list) and _is_id_list(value):
            found[path] = value
            for item in value:
                walk(item, (*path, ("id", item["id"])))

    walk(document, ())
    return found


def referenced_ids(document: Any) -> set[str]:
    """String values of ``...Id`` / ``...Ids`` fields (excluding each object's own ``id``)."""
    found: set[str] = set()
    stack = [document]
    while stack:
        value = stack.pop()
        if isinstance(value, list):
            stack.extend(value)
        elif isinstance(value, dict):
            for key, item in value.items():
                if key.endswith("Id") and isinstance(item, str) and item:
                    found.add(item)
                elif key.endswith("Ids") and key != "deletedTripIds":
                    values = item.values() if isinstance(item, dict) else item if isinstance(item, list) else ()
                    found.update(entry for entry in values if isinstance(entry, str) and entry)
                if isinstance(item, (dict, list)):
                    stack.append(item)
    return found


def _restore_referenced(merged: dict, sources: Iterable[dict], notes: list[str]) -> None:
    sources = [source for source in sources if isinstance(source, dict)]
    changed = True
    while changed:
        changed = False
        references = referenced_ids(merged)
        targets = _id_arrays(merged)
        for source in sources:
            for path, items in _id_arrays(source).items():
                target = targets.get(path)
                if target is None:
                    continue
                present = {item["id"] for item in target}
                for item in items:
                    if item["id"] not in present and item["id"] in references:
                        target.append(deepcopy(item))
                        present.add(item["id"])
                        collection = next((segment for segment in reversed(path) if isinstance(segment, str)), "")
                        notes.append(f"Kept {_item_label(collection, item)} because other records still use it.")
                        changed = True


def _unique_name(name: str, taken: set[str]) -> str:
    counter = 2
    while True:
        candidate = f"{name} ({counter})"
        if candidate.strip().casefold() not in taken:
            return candidate
        counter += 1


def _dedupe_names(items: Any, notes: list[str], noun: str, group: Callable[[dict], str] = lambda _item: "") -> None:
    if not isinstance(items, list):
        return
    taken: dict[str, set[str]] = {}
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str):
            continue
        names = taken.setdefault(group(item), set())
        key = item["name"].strip().casefold()
        if key in names:
            renamed = _unique_name(item["name"].strip(), names)
            notes.append(f"Renamed {noun} “{item['name'].strip()}” to “{renamed}” because both devices used that name.")
            item["name"] = renamed
            key = renamed.casefold()
        names.add(key)


def repair_document(merged: dict, local: dict | None, remote: dict | None) -> list[str]:
    """Fix merge results the schema rejects; returns notes describing each repair."""
    notes: list[str] = []
    _restore_referenced(merged, [source for source in (local, remote) if source is not None], notes)
    _dedupe_names(merged.get("spots"), notes, "spot")
    settings = merged.get("settings")
    if isinstance(settings, dict):
        _dedupe_names(settings.get("checklists"), notes, "checklist")
        _dedupe_names(settings.get("trollingSpreads"), notes, "trolling spread")
        _dedupe_names(
            settings.get("savedSetups"),
            notes,
            "saved setup",
            lambda item: str(item.get("method") or "").strip().casefold(),
        )
        colors = settings.get("speciesMapColors")
        if isinstance(colors, dict):
            seen: set[str] = set()
            for species in list(colors):
                key = species.strip().casefold()
                if key in seen:
                    del colors[species]
                seen.add(key)
    return notes


def _trip_deletions(document: dict) -> set[str]:
    ids = document.get("deletedTripIds", [])
    if not isinstance(ids, list) or not all(isinstance(item, str) and item for item in ids):
        raise SyncMergeError("Invalid trip deletion records.")
    return set(ids)


def merge_documents(
    base: dict | None,
    local: dict,
    remote: dict,
    validate: Validator,
    *,
    prefer: str = "local",
) -> tuple[dict, list[dict], list[str]]:
    """Merge, repair and validate; returns ``(document, conflicts, notes)``.

    Raises :class:`SyncMergeError` when no valid merge can be produced.
    """
    if remote.get("schemaVersion") != local.get("schemaVersion"):
        raise SyncMergeError(
            "The synced logbook uses a different logbook format "
            f"(version {remote.get('schemaVersion')!r}). Update this app on every device, then sync again."
        )
    # Compare edits in the winning units, leaving preference keys intact for conflict reporting.
    settings, _, _ = merge_values(
        base.get("settings", MISSING) if base is not None else MISSING,
        local.get("settings", {}), remote.get("settings", {}), prefer=prefer,
    )
    units = settings.get("units", {})
    base_value = deepcopy(base) if isinstance(base, dict) else MISSING
    local, remote = deepcopy(local), deepcopy(remote)
    for working in (base_value, local, remote):
        if working is not MISSING:
            convert_incoming_measurements(working, units)
    # Absence alone is never a trip deletion. Fill gaps from the common copy
    # before the three-way merge so concurrent edits still win over deletion.
    for side in (local, remote):
        deleted = _trip_deletions(side)
        if base_value is not MISSING:
            deleted -= _trip_deletions(base_value)
            present = {trip["id"]: trip for trip in side["trips"]}
            missing = {trip["id"]: trip for trip in base_value["trips"]
                       if trip["id"] not in present and trip["id"] not in deleted}
            if missing:
                kept = {**present, **deepcopy(missing)}
                order = _merged_order([], list(present), [trip["id"] for trip in base_value["trips"]], kept)
                side["trips"] = [kept[key] for key in order]
    error: str | None = None
    for coarse in (False, True):
        merged, conflicts, omitted = merge_values(base_value, local, remote, prefer=prefer, coarse=coarse)
        notes = repair_document(merged, local, remote)
        if "deletedTripIds" in merged:
            live = {trip["id"] for trip in merged["trips"]}
            merged["deletedTripIds"] = [key for key in merged["deletedTripIds"] if key not in live]
        if omitted:
            notes.append(f"{omitted} more conflicting changes were resolved automatically but not listed.")
        valid, error = validate(merged)
        if valid:
            for conflict in conflicts:
                if conflict["path"][:1] in (["trips"], ["reels"]):
                    conflict["units"] = units
            if coarse:
                notes.append("Some records were merged as whole records because a field-by-field merge was not valid.")
            return merged, conflicts, notes
    raise SyncMergeError(f"The logbooks could not be merged safely ({error}). Nothing was changed.")


# Conflict resolution --------------------------------------------------------------


def _find_item(items: Any, item_id: str) -> int:
    if not isinstance(items, list):
        return -1
    return next((index for index, item in enumerate(items) if isinstance(item, dict) and item.get("id") == item_id), -1)


def apply_path_value(document: dict, path: list, value: Any) -> dict:
    """Return a copy of ``document`` with ``value`` (or :data:`MISSING` to delete) at ``path``."""
    if not path:
        raise SyncMergeError("That conflict cannot be applied.")
    result = deepcopy(document)
    node: Any = result
    for segment in path[:-1]:
        if isinstance(segment, dict):
            index = _find_item(node, str(segment.get("id")))
            if index < 0:
                raise SyncMergeError("The record for this conflict no longer exists.")
            node = node[index]
        else:
            if not isinstance(node, dict) or not isinstance(node.get(segment), (dict, list)):
                raise SyncMergeError("The record for this conflict no longer exists.")
            node = node[segment]
    last = path[-1]
    if isinstance(last, dict):
        if not isinstance(node, list):
            raise SyncMergeError("The record for this conflict no longer exists.")
        index = _find_item(node, str(last.get("id")))
        if value is MISSING:
            if index >= 0:
                del node[index]
        elif index >= 0:
            node[index] = deepcopy(value)
        else:
            node.append(deepcopy(value))
    else:
        if not isinstance(node, dict):
            raise SyncMergeError("The record for this conflict no longer exists.")
        if value is MISSING:
            node.pop(last, None)
        else:
            node[last] = deepcopy(value)
    if path[0] == "settings" and (len(path) == 1 or path[1] == "units"):
        convert_incoming_measurements(result, result.get("settings", {}).get("units", {}),
                                      source=document.get("settings", {}).get("units", {}))
    return result


def conflict_alternative(conflict: dict, destination: dict | None = None) -> Any:
    """The value that was *not* kept for ``conflict`` (MISSING for a deletion)."""
    other = "remote" if conflict.get("kept") == "local" else "local"
    if conflict.get(f"{other}Deleted"):
        return MISSING
    if f"{other}Value" not in conflict:
        raise SyncMergeError("This change is too large to restore automatically.")
    value = conflict[f"{other}Value"]
    source = conflict.get("units")
    if destination is None or source is None or source == destination:
        return value
    # A conflict may outlive a unit switch. Convert only its subtree, never re-round unrelated records.
    path = conflict["path"]
    subtree = deepcopy(value)
    for segment in reversed(path):
        subtree = [subtree] if isinstance(segment, dict) else {segment: subtree}
    convert_incoming_measurements(subtree, destination, source=source)
    for segment in path:
        subtree = subtree[0] if isinstance(segment, dict) else subtree[segment]
    return subtree
