from __future__ import annotations

from copy import deepcopy

import pytest

from backend.sync_patch import PatchError, apply_changes, canonical_json, diff, digest

# Mobile/tests/logbook-sync-patch.test.cjs checks the same digests, so both apps agree.
DIGESTS = [
    (
        {"schemaVersion": 3, "trips": [{"id": "t1", "title": "Lake Ontario", "weight": 2.5, "catches": []}]},
        "crc32:36c7a3e3:90",
    ),
    (
        {"a": 1.0, "b": 1e16, "c": 0.0001, "d": 1e-05, "e": 123456789.125, "f": -0.0, "g": 2**53, "h": 1.5e300,
         "i": 0.1, "j": -2.5, "k": -1e-07, "l": 1.2345e-10, "m": 12345678901234567890, "n": 9007199254740991, "o": 100.0},
        "crc32:1f498879:197",
    ),
    (
        {"\u00e9": "\u00fcn\u00efcode \u2713 \U0001F41F", "ctrl": "\u0001\n\t\"\\\u007f\u2028", "z": None, "A": [True, False, None]},
        "crc32:0dcea8e2:86",
    ),
    ({"\U0001F41F": 1, "\uffff": 2, "b": {"\u00e9": 1, "e": 2}}, "crc32:4d6d8537:37"),
    ({"lone": "a\ud800b"}, "crc32:1f76e41d:19"),
]


@pytest.mark.parametrize(("document", "expected"), DIGESTS)
def test_digest_matches_the_mobile_app(document: dict, expected: str) -> None:
    assert digest(document) == expected


def test_canonical_json_writes_numbers_as_javascript_reads_them() -> None:
    assert canonical_json({"b": 2.0, "a": 2**60, "c": 1e-05}) == b'{"a":1.152921504606847e+18,"b":2,"c":1e-05}'


def test_changes_turn_the_old_logbook_into_the_new_one() -> None:
    old = {
        "schemaVersion": 3,
        "trips": [{"id": "a", "title": "A", "catches": [{"id": "c1", "length": 20}]}, {"id": "b", "title": "B"}, {"id": "c"}],
        "settings": {"units": "imperial", "tags": ["x", "y"]},
        "notes": "old",
    }
    new = deepcopy(old)
    new["trips"][0]["catches"][0]["length"] = 21.5
    new["trips"][0]["title"] = "A2"
    new["trips"] = [new["trips"][2], new["trips"][0], {"id": "d", "title": "D"}]
    new["settings"]["tags"] = ["y"]
    new["settings"]["theme"] = "dark"
    del new["notes"]

    changes = diff(old, new)
    assert apply_changes(old, changes) == new
    assert {"op": "remove", "path": ["trips", {"id": "b"}]} in changes
    assert {"op": "set", "path": ["trips", {"id": "a"}, "catches", {"id": "c1"}, "length"], "value": 21.5} in changes
    assert {"op": "set", "path": ["trips", {"id": "d"}], "value": {"id": "d", "title": "D"}} in changes
    assert {"op": "order", "path": ["trips"], "ids": ["c", "a", "d"]} in changes
    assert {"op": "set", "path": ["settings", "tags"], "value": ["y"]} in changes
    assert {"op": "remove", "path": ["notes"]} in changes
    assert old["notes"] == "old"


def test_adding_a_record_is_one_change_and_needs_no_reordering() -> None:
    old = {"schemaVersion": 3, "trips": [{"id": "a", "notes": "x" * 1000}]}
    new = {**old, "trips": [*old["trips"], {"id": "b"}]}
    assert diff(old, new) == [{"op": "set", "path": ["trips", {"id": "b"}], "value": {"id": "b"}}]
    assert diff(new, deepcopy(new)) == []
    assert diff({"n": 1}, {"n": 1.0}) == []


@pytest.mark.parametrize(
    "change",
    [
        {"op": "remove", "path": ["missing"]},
        {"op": "remove", "path": ["trips", {"id": "zz"}]},
        {"op": "set", "path": ["missing", "child"], "value": 1},
        {"op": "set", "path": ["trips", {"id": "x"}], "value": {"id": "other"}},
        {"op": "set", "path": ["trips", "0"], "value": 1},
        {"op": "order", "path": ["trips"], "ids": ["a", "zz"]},
        {"op": "order", "path": ["trips"], "ids": ["a"]},
        {"op": "order", "path": ["trips"], "ids": ["a", "a"]},
        {"op": "order", "path": ["trips"], "ids": ["a", {"id": "b"}]},
        {"op": "move", "path": ["trips"]},
        {"op": "set", "path": [], "value": {}},
        {"op": "set", "path": ["n"]},
    ],
)
def test_changes_that_do_not_fit_the_logbook_are_refused(change: dict) -> None:
    document = {"trips": [{"id": "a"}, {"id": "b"}]}
    with pytest.raises(PatchError):
        apply_changes(document, [change])
    assert document == {"trips": [{"id": "a"}, {"id": "b"}]}
