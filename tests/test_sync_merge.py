from __future__ import annotations

from copy import deepcopy

import pytest

from backend.backend_config import DEFAULT_LOGBOOK
from backend.logbook_store import validate_logbook
from backend.sync_merge import (
    MISSING,
    SyncMergeError,
    apply_path_value,
    conflict_alternative,
    json_equal,
    merge_documents,
    merge_values,
)


def v2(**collections) -> dict:
    return {**deepcopy(DEFAULT_LOGBOOK), **collections}


def trip(trip_id: str, **fields) -> dict:
    return {"id": trip_id, "title": trip_id.title(), "catches": [], "lostFish": [], **fields}


def spot(spot_id: str, name: str) -> dict:
    return {"id": spot_id, "name": name, "coordinates": {"latitude": 41.5, "longitude": -82.5}, "radiusMeters": 100}


def merge(base, local, remote, **options):
    return merge_documents(base, local, remote, validate_logbook, **options)


def test_sync_normalizes_units_before_comparing_changes_and_adding_records():
    base = v2(trips=[trip("a", catches=[{"id": "one", "length": "24"}])])
    local, remote = deepcopy(base), deepcopy(base)
    local["settings"]["units"].update(fishLength="cm", depth="m", waterTemperature="C")
    local["trips"][0]["catches"][0]["length"] = "60.96"
    remote["trips"][0]["catches"][0]["length"] = "25"
    remote["trips"].append(trip("b", waterTemp="+50,5", catches=[{"id": "two", "length": "24", "fowCaught": "50"}]))
    for first, second in [(local, remote), (remote, local)]:
        result, conflicts, _ = merge(base, first, second)
        assert conflicts == []
        assert result["trips"][0]["catches"][0]["length"] == "63.5"
        assert result["trips"][1]["waterTemp"] == "10.278"
        assert result["trips"][1]["catches"][0] == {"id": "two", "length": "60.96", "fowCaught": "15.24"}
    assert remote["trips"][1]["waterTemp"] == "+50,5"
    switched = apply_path_value(result, ["settings", "units", "fishLength"], "in")
    assert switched["trips"][0]["catches"][0]["length"] == "25"
    local["trips"][0]["catches"][0]["length"] = "70"
    _, [conflict], _ = merge(base, local, remote)
    assert conflict_alternative(conflict) == "63.5"
    assert conflict_alternative(conflict, switched["settings"]["units"]) == "25"


def test_json_equal_follows_json_semantics() -> None:
    assert json_equal({"a": 1, "b": [1.0]}, {"b": [1], "a": 1.0})
    assert not json_equal(True, 1)
    assert not json_equal({"a": None}, {})


def test_edits_to_different_fields_of_the_same_record_both_survive() -> None:
    base = v2(trips=[trip("t1", notes="")])
    local = deepcopy(base)
    local["trips"][0]["title"] = "Morning limit"
    remote = deepcopy(base)
    remote["trips"][0]["notes"] = "Fish deep"

    merged, conflicts, _notes = merge(base, local, remote)

    assert merged["trips"][0]["title"] == "Morning limit"
    assert merged["trips"][0]["notes"] == "Fish deep"
    assert conflicts == []


def test_same_field_conflict_keeps_preferred_side_and_can_switch() -> None:
    base = v2(trips=[trip("t1")])
    local = deepcopy(base)
    local["trips"][0]["title"] = "Local title"
    remote = deepcopy(base)
    remote["trips"][0]["title"] = "Remote title"

    merged, conflicts, _notes = merge(base, local, remote)

    assert merged["trips"][0]["title"] == "Local title"
    [conflict] = conflicts
    assert conflict["kind"] == "edited-both"
    assert conflict["kept"] == "local"
    assert conflict["path"] == ["trips", {"id": "t1"}, "title"]
    assert conflict["localValue"] == "Local title"
    assert conflict["remoteValue"] == "Remote title"
    assert conflict["label"].startswith("Trip “Local title”")

    switched = apply_path_value(merged, conflict["path"], conflict_alternative(conflict))
    assert switched["trips"][0]["title"] == "Remote title"
    assert merged["trips"][0]["title"] == "Local title", "apply_path_value returns a copy"


def test_records_added_on_both_sides_are_kept_in_a_stable_order() -> None:
    base = v2(trips=[trip("a"), trip("b")])
    local = deepcopy(base)
    local["trips"].insert(1, trip("local-new"))
    remote = deepcopy(base)
    remote["trips"].append(trip("remote-new"))

    merged, conflicts, _notes = merge(base, local, remote)

    assert [item["id"] for item in merged["trips"]] == ["a", "local-new", "b", "remote-new"]
    assert conflicts == []


def test_reorder_on_one_side_is_kept() -> None:
    base = v2(trips=[trip("a"), trip("b"), trip("c")])
    local = deepcopy(base)
    local["trips"].append(trip("d"))
    remote = deepcopy(base)
    remote["trips"].reverse()

    merged, _conflicts, _notes = merge(base, local, remote)

    # Remote's new order wins; the local addition follows its local neighbour.
    assert [item["id"] for item in merged["trips"]] == ["c", "d", "b", "a"]


def test_deletion_wins_unless_the_other_side_edited_the_record() -> None:
    base = v2(trips=[trip("deleted"), trip("edited")])
    local = deepcopy(base)
    local["trips"] = []
    assert merge(base, local, base)[0]["trips"] == base["trips"]
    local["deletedTripIds"] = ["deleted", "edited"]
    remote = deepcopy(base)
    remote["trips"][1]["notes"] = "changed elsewhere"

    merged, conflicts, _notes = merge(base, local, remote)

    assert [item["id"] for item in merged["trips"]] == ["edited"]
    assert merged["deletedTripIds"] == ["deleted"]
    assert merged["trips"][0]["notes"] == "changed elsewhere"
    [conflict] = conflicts
    assert conflict["kind"] == "deleted-here"
    assert conflict["kept"] == "remote"
    assert conflict["localDeleted"] is True
    assert conflict_alternative(conflict) is MISSING
    removed = apply_path_value(merged, conflict["path"], MISSING)
    assert removed["trips"] == []


def test_string_lists_merge_as_sets() -> None:
    base = v2()
    local = deepcopy(base)
    local["species"] = [*local["species"], "Cisco"]
    local["species"].remove("Muskie")
    remote = deepcopy(base)
    remote["species"] = [*remote["species"], "Burbot"]

    merged, conflicts, _notes = merge(base, local, remote)

    assert "Cisco" in merged["species"] and "Burbot" in merged["species"]
    assert "Muskie" not in merged["species"]
    assert conflicts == []


def test_first_sync_without_base_unions_records_and_prefers_remote_values() -> None:
    local = v2(trips=[trip("shared", title="Mine"), trip("only-local")])
    local["settings"]["theme"] = "light"
    remote = v2(trips=[trip("shared", title="Theirs"), trip("only-remote")])
    remote["settings"]["theme"] = "dark"

    merged, conflicts, _notes = merge(None, local, remote, prefer="remote")

    assert {item["id"] for item in merged["trips"]} == {"shared", "only-local", "only-remote"}
    assert merged["trips"][0]["title"] == "Theirs"
    assert merged["settings"]["theme"] == "dark"
    assert {conflict["kept"] for conflict in conflicts} == {"remote"}


def test_records_still_referenced_are_restored_after_a_deletion() -> None:
    base = v2(lures=[{"id": "lure1", "name": "Spoon"}])
    local = deepcopy(base)
    local["trips"] = [trip("t1", catches=[{"id": "c1", "species": "Walleye", "lureId": "lure1"}])]
    remote = deepcopy(base)
    remote["lures"] = []

    merged, _conflicts, notes = merge(base, local, remote)

    assert merged["lures"] == [{"id": "lure1", "name": "Spoon"}]
    assert any("Spoon" in note or "lure" in note.lower() for note in notes)


def test_duplicate_names_added_on_two_devices_are_renamed() -> None:
    base = v2()
    local = v2(spots=[spot("s1", "Reef")])
    remote = v2(spots=[spot("s2", "reef")])

    merged, _conflicts, notes = merge(base, local, remote)

    assert sorted(item["name"] for item in merged["spots"]) == ["Reef (2)", "reef"]
    assert notes
    assert validate_logbook(merged) == (True, None)


def test_invalid_field_merge_falls_back_to_whole_records() -> None:
    base = v2(trips=[trip("t1", notes="")])
    local = deepcopy(base)
    local["trips"][0]["title"] = "Pair A"
    remote = deepcopy(base)
    remote["trips"][0]["notes"] = "Pair B"

    def validate(document: dict):
        item = document["trips"][0]
        if item.get("title") == "Pair A" and item.get("notes") == "Pair B":
            return False, "title and notes disagree"
        return validate_logbook(document)

    merged, _conflicts, notes = merge_documents(base, local, remote, validate)

    assert merged["trips"][0]["title"] == "Pair A"
    assert merged["trips"][0]["notes"] == ""
    assert any("whole records" in note for note in notes)


def test_unmergeable_documents_raise_without_returning_a_document() -> None:
    base = v2()
    local = v2(trips=[trip("t1")])
    remote = v2(trips=[trip("t2")])

    with pytest.raises(SyncMergeError, match="could not be merged"):
        merge_documents(base, local, remote, lambda _document: (False, "always invalid"))

    newer = deepcopy(remote)
    newer["schemaVersion"] = 3
    with pytest.raises(SyncMergeError, match="different logbook format"):
        merge(base, local, newer)


def test_merge_values_does_not_mutate_inputs() -> None:
    base = {"items": [{"id": "a", "value": 1}]}
    local = {"items": [{"id": "a", "value": 2}]}
    remote = {"items": [{"id": "a", "value": 3}, {"id": "b", "value": 4}]}
    snapshot = deepcopy((base, local, remote))

    merged, conflicts, omitted = merge_values(base, local, remote, prefer="remote")

    assert merged == {"items": [{"id": "a", "value": 3}, {"id": "b", "value": 4}]}
    assert len(conflicts) == 1 and omitted == 0
    assert (base, local, remote) == snapshot
