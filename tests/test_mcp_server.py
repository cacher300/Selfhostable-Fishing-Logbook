from __future__ import annotations

from contextlib import asynccontextmanager
from copy import deepcopy
import os
from pathlib import Path
import sys

import anyio
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
import pytest

from backend.backend_config import DEFAULT_LOGBOOK
from backend.config import PROJECT_ROOT
from backend.mcp_settings import McpSettings, McpSettingsStore
from backend.storage.local import LocalLogbookStore
from conftest import make_app


@asynccontextmanager
async def connect(data_dir: Path, *, use_default: bool = False, allow_creation: bool = False, allow_edits: bool = False):
    executable = os.environ.get("FISH_TEST_MCP_EXE")
    args = ["--mcp-stdio"] if executable else [str(PROJECT_ROOT / "mcp_server.py")]
    env = None
    if use_default:
        env = {"LOCALAPPDATA": str(data_dir.parent)} if executable else {"FISH_DATA_DIR": str(data_dir)}
    else:
        args += ["--data-dir", str(data_dir)]
    if allow_creation or allow_edits:
        McpSettingsStore(data_dir).write(McpSettings(allow_trip_creation=allow_creation, allow_logbook_edits=allow_edits))
    parameters = StdioServerParameters(
        command=executable or sys.executable,
        args=args,
        env=env,
        cwd=data_dir.parent,
    )
    async with stdio_client(parameters) as (reader, writer):
        async with ClientSession(reader, writer) as session:
            with anyio.fail_after(40):
                await session.initialize()
                yield session


async def result_of(session: ClientSession, tool: str, **arguments):
    result = await session.call_tool(tool, arguments)
    assert not result.isError, result.content
    return result.structuredContent


@pytest.fixture
def saved_logbook(tmp_path):
    # A URI-sensitive character checks that SQLite receives an escaped file path.
    data_dir = tmp_path / "logbook #1"
    store = LocalLogbookStore(data_dir / "logbook.sqlite3")
    book = deepcopy(DEFAULT_LOGBOOK)
    book["locations"] = [
        {
            "id": "lake", "name": "Lake Erie", "coordinates": {"latitude": 42, "longitude": -81},
            "launches": [{"id": "west", "name": "West Ramp", "coordinates": {"latitude": 42, "longitude": -81}}],
        },
    ]
    book["people"] = [{"id": "angler", "name": "Sam"}]
    book["expeditions"] = [{"id": "holiday", "name": "Summer holiday", "startDate": "2026-07-01", "endDate": "2026-07-08"}]
    book["lures"] = [{"id": "roe", "type": "Roe Bag", "name": "Trout", "color": "Pink", "roeBagStyle": "Floating"}]
    book["trips"] = [
        {"id": "earlier", "date": "2026-06-01", "locationId": "lake", "method": "Trolling"},
        {
            "id": "july",
            "title": "Été trip",
            "date": "2026-07-01",
            "locationId": "lake",
            "method": "trolling",
            "targetSpecies": "Walleye",
            "launchId": "west",
            "expeditionId": "holiday",
            "weatherFront": "post-front",
            "weatherFrontSource": "manual",
            "weatherData": {"frontAssessment": {"value": "pre-front"}},
            "waterTemp": "64",
            "launchTime": "08:00",
            "linesPulledTime": "12:00",
            "notes": "private notes",
            "coordinates": {"latitude": 42, "longitude": -81},
            "gearUsed": [{"id": "line", "lureId": "other", "cheaterLureId": "roe", "leaderStrengthLb": "12", "changeNote": "private"}],
            "catches": [
                {
                    "id": "first", "species": "Walleye", "quantity": "3", "weight": "5 lb",
                    "setupLineId": "line", "setupLineTarget": "cheater", "released": True,
                    "manualCoordinates": {"latitude": 42, "longitude": -81}, "notes": "private catch notes",
                },
                {"id": "second", "species": "Perch", "time": "00:00", "timeUnknown": True},
                {"id": "zero", "species": "Walleye", "quantity": 0},
            ],
            "lostFish": [{"id": "miss", "possibleSpecies": "walleye", "quantity": 2}],
        },
    ]
    store.write(book, None)
    return store, book


def test_stdio_lists_trip_tools_and_applies_permission_changes_without_reconnect(saved_logbook):
    store, book = saved_logbook

    async def check():
        async with connect(store.database_file.parent) as session:
            tools = {tool.name: tool for tool in (await session.list_tools()).tools}
            read_tool_names = {
                "list_trips", "get_trip", "list_catches", "summarize_catches", "list_trip_references", "list_trip_setups",
                "list_records", "get_record", "get_logbook_settings", "get_advanced_stats",
            }
            edit_preview_tools = {"preview_logbook_change", "preview_waterbody", "preview_custom_rigging"}
            assert set(tools) == {*read_tool_names, *edit_preview_tools, "preview_trip", "create_trip", "apply_logbook_change"}
            assert all(tools[name].annotations.readOnlyHint and not tools[name].annotations.openWorldHint for name in read_tool_names)
            assert tools["preview_trip"].annotations.readOnlyHint
            assert all(tools[name].annotations.readOnlyHint for name in edit_preview_tools)
            assert not tools["create_trip"].annotations.readOnlyHint
            assert not tools["apply_logbook_change"].annotations.readOnlyHint

            trip_request = {
                "date": "2026-07-05", "method": "Trolling", "targetSpecies": "Walleye", "locationId": "lake",
            }
            denied_preview = await session.call_tool("preview_trip", {"trip": trip_request})
            assert denied_preview.isError and "disabled in Fishing Logbook Settings" in denied_preview.content[0].text

            settings = McpSettingsStore(store.database_file.parent)
            settings.write(McpSettings(allow_trip_creation=True))
            preview = await result_of(session, "preview_trip", trip=trip_request)
            settings.write(McpSettings(allow_trip_creation=False))
            denied_save = await session.call_tool("create_trip", {"preview_id": preview["preview_id"]})
            assert denied_save.isError and "disabled in Fishing Logbook Settings" in denied_save.content[0].text

            page = await result_of(session, "list_trips", limit=1)
            assert [trip["id"] for trip in page["trips"]] == ["july"]
            assert page["next_offset"] == 1
            more = await result_of(session, "list_trips", offset=page["next_offset"])
            assert [trip["id"] for trip in more["trips"]] == ["earlier"]
            assert more["next_offset"] is None

            july_only = {"start_date": "2026-07-01", "end_date": "2026-07-01", "waterbody": "lake ERIE", "method": "trolling"}
            summary = await result_of(session, "summarize_catches", filters=july_only, limit=1)
            assert summary == {
                "tripCount": 1, "landed": 4, "lost": 2, "next_offset": 1,
                "bySpecies": [{"species": "Walleye", "landed": 3, "lost": 2}],
            }

            trip = await result_of(session, "get_trip", trip_id="july")
            assert trip["title"] == "Été trip"
            assert trip["waterTemp"] == "64" and trip["units"]["waterTemperature"] == "F"
            assert trip["waterbody"] == "Lake Erie"
            assert not {"notes", "coordinates", "gearUsed"}.intersection(trip)
            assert trip["weatherFront"] == "pre-front"
            trips = await result_of(session, "list_trips", filters={
                "location_id": "lake", "launch_id": "west", "expedition_id": "holiday",
                "target_species": "walleye", "weather_front": "pre-front",
            })
            assert [item["id"] for item in trips["trips"]] == ["july"]
            references = await result_of(session, "list_trip_references", kind="launches", location_id="lake", query="ramp")
            assert references["references"] == [{"id": "west", "name": "West Ramp"}]
            setups = await result_of(session, "list_trip_setups", trip_id="july")
            assert setups["setups"] == [{"id": "line", "lureId": "other", "cheaterLureId": "roe", "leaderStrengthLb": "12"}]

            page = await result_of(session, "list_catches", trip_id="july", species="WaLLeYe", outcome="all", limit=1)
            first, = page["catches"]
            assert first["lure"] == {"id": "roe", "name": "Trout", "type": "Roe Bag", "color": "Pink", "roeBagStyle": "Floating"}
            assert first["outcome"] == "landed" and first["quantity"] == 3 and first["released"] is True
            assert first["weight"] == "5 lb" and page["units"]["fishWeight"] == "lb"
            assert not {"manualCoordinates", "notes"}.intersection(first)

            more = await result_of(session, "list_catches", trip_id="july", species="WaLLeYe", outcome="all", offset=page["next_offset"])
            lost, = more["catches"]
            assert lost["outcome"] == "lost" and lost["quantity"] == 2 and lost["released"] is None
            assert more["next_offset"] is None
            default = await result_of(session, "list_catches", trip_id="july")
            assert [item["id"] for item in default["catches"]] == ["first", "second"]
            assert default["catches"][1]["time"] is None

            # A save from the app is visible without restarting the MCP client.
            assert store.read().document == book
            book["trips"][1]["catches"][0]["quantity"] = 6
            store.write(book, None)
            changed = await result_of(session, "summarize_catches", filters=july_only)
            assert changed["landed"] == 7

    anyio.run(check)


def test_mcp_reads_complete_records_stats_and_approved_logbook_edits(saved_logbook):
    store, _ = saved_logbook

    async def check():
        async with connect(store.database_file.parent, allow_edits=True) as session:
            trip = await result_of(session, "get_record", collection="trips", record_id="july")
            assert trip["record"]["notes"] == "private notes"
            assert trip["record"]["coordinates"] == {"latitude": 42, "longitude": -81}
            assert trip["record"]["catches"][0]["notes"] == "private catch notes"

            settings = await result_of(session, "get_logbook_settings")
            assert settings["settings"]["units"]["waterTemperature"] == "F"
            rows = await result_of(session, "list_records", collection="lures", query="Trout")
            assert rows["records"][0]["id"] == "roe"

            stats = await result_of(session, "get_advanced_stats", group_by="species", metric="fish")
            walleye = next(row for row in stats["rows"] if row["name"] == "Walleye")
            assert walleye["values"]["fish"] == 3 and "july" in walleye["tripIds"]
            assert walleye["values"]["hours"] == 4 and walleye["values"]["fishPerHour"] == 0.75
            losses = await result_of(session, "get_advanced_stats", group_by="lost_species", metric="lost")
            assert next(row for row in losses["rows"] if row["name"] == "walleye")["values"]["lost"] == 2

            stats_book = store.read().document
            stats_book["trips"][1]["gearUsed"][0]["durationHours"] = 2
            store.write(stats_book, None)
            lure_stats = await result_of(session, "get_advanced_stats", group_by="lure", metric="fishPerHour", filters={"lure": "Trout"})
            trout = next(row for row in lure_stats["rows"] if row["name"] == "Trout")
            assert trout["values"]["fish"] == 3 and trout["values"]["hours"] == 2
            assert trout["values"]["fishPerHour"] == 1.5

            waterbody = await result_of(session, "preview_waterbody", waterbody={
                "name": "Tributary", "waterbody_type": "river", "latitude": 42.5, "longitude": -80.5,
            })
            assert waterbody["before"] is None and waterbody["after"]["waterbodyType"] == "river"
            created = await result_of(session, "apply_logbook_change", preview_id=waterbody["preview_id"])
            assert created["applied"] and any(row["name"] == "Tributary" for row in store.read().document["locations"])

            rigging = await result_of(session, "preview_custom_rigging", name="Carolina rig", detail_fields=[{
                "label": "Leader", "kind": "choice", "choices": ["Short", "Long"],
            }])
            await result_of(session, "apply_logbook_change", preview_id=rigging["preview_id"])
            saved = store.read().document
            assert "Carolina rig" in saved["riggings"]
            option = saved["settings"]["riggingOptions"]["Carolina rig"]
            assert next(iter(option["detailFields"].values()))["choices"] == ["Short", "Long"]

            drift_record = {
                "id": "mcp-drift", "name": "Tributary seam", "waterbody": "tributary",
                "polygon": [
                    {"latitude": 42.0, "longitude": -81.0},
                    {"latitude": 42.1, "longitude": -81.0},
                    {"latitude": 42.1, "longitude": -80.9},
                ],
            }
            invalid_drift = await session.call_tool("preview_logbook_change", {"change": {
                "action": "upsert_record", "collection": "drifts",
                "record": {**drift_record, "waterbody": "Unlisted river"},
            }})
            assert invalid_drift.isError and "Choose a saved waterbody" in invalid_drift.content[0].text
            drift_preview = await result_of(session, "preview_logbook_change", change={
                "action": "upsert_record", "collection": "drifts", "record": drift_record,
            })
            assert drift_preview["after"]["waterbody"] == "Tributary"
            await result_of(session, "apply_logbook_change", preview_id=drift_preview["preview_id"])
            drift_rows = await result_of(session, "list_records", collection="drifts")
            assert drift_rows["records"][0]["waterbody"] == "Tributary"

            saved = store.read().document
            saved["trips"][1]["catches"][0]["driftId"] = "mcp-drift"
            store.write(saved, None)
            drift_stats = await result_of(session, "get_advanced_stats", group_by="drift", metric="fish")
            drift_row = next(row for row in drift_stats["rows"] if row["name"] == "Tributary seam · Tributary")
            assert drift_row["values"]["fish"] == 3 and "july" in drift_row["tripIds"]

            blocked_delete = await session.call_tool("preview_logbook_change", {"change": {
                "action": "delete_record", "collection": "locations", "record_id": waterbody["after"]["id"],
            }})
            assert blocked_delete.isError and "used by saved drifts" in blocked_delete.content[0].text

            choice = await result_of(session, "preview_logbook_change", change={
                "action": "add_choice", "collection": "species", "choice": "Steelhead",
            })
            settings_store = McpSettingsStore(store.database_file.parent)
            settings_store.write(McpSettings(allow_logbook_edits=False))
            denied = await session.call_tool("apply_logbook_change", {"preview_id": choice["preview_id"]})
            assert denied.isError and "Logbook editing is disabled" in denied.content[0].text
            assert "Steelhead" not in store.read().document["species"]

    anyio.run(check)


def test_create_trip_over_stdio_preserves_existing_data_and_resolves_trolling_setup(saved_logbook):
    store, book = saved_logbook
    fish = make_app(store.database_file.parent)
    before = fish.client.get("/api/logbook")
    request = {
        "date": "2026-07-05", "method": "trolling", "targetSpecies": "walleye", "locationId": "lake",
        "launchId": "west", "expeditionId": "holiday", "personIds": ["angler"],
        "launchTime": "23:00", "linesPulledTime": "02:00", "idleHours": 0.5,
        "setups": [{
            "key": "port", "presentation": "Downrigger", "personId": "angler", "cheaterLureId": "roe",
            "lureId": "roe", "startTime": "23:30", "endTime": "01:30",
        }],
        "catches": [{"species": "Walleye", "personId": "angler", "setupKey": "port", "setupLineTarget": "cheater", "weight": "5 lb"}],
        "lostFish": [{"possibleSpecies": "Perch", "setupKey": "port"}],
    }

    async def check():
        async with connect(store.database_file.parent, allow_creation=True) as session:
            tools = {tool.name: tool for tool in (await session.list_tools()).tools}
            assert tools["preview_trip"].annotations.readOnlyHint
            assert not tools["create_trip"].annotations.readOnlyHint
            assert tools["create_trip"].annotations.idempotentHint

            preview = await result_of(session, "preview_trip", trip=request)
            assert store.read().document == book
            candidate = preview["trip"]
            assert candidate["hours"] == 2.5
            assert candidate["title"] == "Walleye Trolling Trip #2"
            assert candidate["launch"] == "West Ramp"
            setup, = candidate["gearUsed"]
            assert setup["lureMinutes"] == 120 and setup["personId"] == "angler"
            assert candidate["catches"][0]["setupLineId"] == setup["id"]
            assert candidate["catches"][0]["timeUnknown"] is True
            assert "released" not in candidate["catches"][0]
            assert candidate["lostFish"][0]["possibleSpecies"] == "Perch"

            created = await result_of(session, "create_trip", preview_id=preview["preview_id"])
            assert not created["already_created"]
            assert created["trip"]["landed"] == created["trip"]["lost"] == 1
            first_save = store.read()
            assert first_save.document == {**book, "trips": [*book["trips"], candidate]}
            latest = fish.client.get("/api/logbook")
            assert latest.get_json() == first_save.document
            assert latest.headers["ETag"] == first_save.revision
            stale_browser_save = fish.client.put("/api/logbook", json=before.get_json(), headers={
                "If-Match": before.headers["ETag"], "X-CSRF-Token": fish.csrf(),
            })
            assert stale_browser_save.status_code == 412
            retry = await result_of(session, "create_trip", preview_id=preview["preview_id"])
            assert retry["already_created"] and retry["trip"] == created["trip"]
            assert store.read().revision == first_save.revision

            events = await result_of(session, "list_catches", trip_id=candidate["id"], outcome="all")
            assert [event["outcome"] for event in events["catches"]] == ["landed", "lost"]
            assert events["catches"][0]["lure"]["id"] == "roe"

    anyio.run(check)


def test_create_trip_refuses_invalid_input_and_stale_previews(saved_logbook):
    store, book = saved_logbook
    request = {"date": "2026-07-05", "method": "Casting", "targetSpecies": "Perch", "locationId": "lake"}

    async def check():
        original_revision = store.read().revision
        async with connect(store.database_file.parent, allow_creation=True) as session:
            for extra, message in (
                ({"date": "2026-02-30"}, "day is out of range"),
                ({"locationId": "missing"}, "locationId must reference"),
                ({"launchId": "missing"}, "launchId for this waterbody"),
                ({"catches": [{"species": "Perch", "personId": "angler"}]}, "Fish personId must reference"),
                ({"catches": [{"species": "Perch", "setupKey": "missing"}]}, "Fish setupKey must match"),
                ({"lostFish": [{"species": "Perch"}]}, "Extra inputs are not permitted"),
            ):
                failed = await session.call_tool("preview_trip", {"trip": {**request, **extra}})
                assert failed.isError and message in failed.content[0].text
            unreviewed = await session.call_tool("create_trip", {"preview_id": "missing"})
            assert unreviewed.isError and "preview is missing" in unreviewed.content[0].text
            assert store.read().revision == original_revision

            preview = await result_of(session, "preview_trip", trip=request)
            changed = {**book, "additiveProperty": {"preserve": True}}
            store.write(changed, original_revision)
            stale = await session.call_tool("create_trip", {"preview_id": preview["preview_id"]})
            assert stale.isError and "logbook changed" in stale.content[0].text
            assert store.read().document == changed

            refreshed = await result_of(session, "preview_trip", trip=request)
            await result_of(session, "create_trip", preview_id=refreshed["preview_id"])
            assert store.read().document == {**changed, "trips": [*changed["trips"], refreshed["trip"]]}

    anyio.run(check)


def test_stdio_returns_tool_errors_for_invalid_requests(saved_logbook):
    store, _ = saved_logbook
    cases = [
        ("get_trip", {"trip_id": "missing"}, "Trip not found"),
        ("list_trips", {"limit": 101}, "less than or equal to 100"),
        ("list_trips", {"filters": {"start_date": "2026-02-30"}}, "day is out of range"),
        ("list_trips", {"filters": {"start_date": "2026-07-02", "end_date": "2026-07-01"}}, "on or before"),
    ]

    async def check():
        async with connect(store.database_file.parent) as session:
            for tool, arguments, message in cases:
                result = await session.call_tool(tool, arguments)
                assert result.isError
                assert message in result.content[0].text

    anyio.run(check)


def test_missing_or_invalid_logbook_is_not_initialized_or_replaced(tmp_path):
    data_dir = tmp_path / "Fishing Logbook"

    async def check():
        async with connect(data_dir, use_default=True) as session:
            missing = await session.call_tool("list_trips", {})
            assert missing.isError and "No saved Desktop logbook found" in missing.content[0].text
            assert not data_dir.exists()

        McpSettingsStore(data_dir).write(McpSettings(allow_trip_creation=True))
        async with connect(data_dir, use_default=True) as session:
            failed_preview = await session.call_tool("preview_trip", {
                "trip": {"date": "2026-07-05", "method": "Casting", "targetSpecies": "Perch", "locationId": "lake"},
            })
            assert failed_preview.isError and "No saved Desktop logbook found" in failed_preview.content[0].text
            assert not (data_dir / "logbook.sqlite3").exists()

            database = data_dir / "logbook.sqlite3"
            original = b"not a SQLite file"
            database.write_bytes(original)
            invalid = await session.call_tool("list_trips", {})
            assert invalid.isError and "Could not read" in invalid.content[0].text
            assert database.read_bytes() == original

    anyio.run(check)


def test_mcp_settings_api_updates_permissions_independently(tmp_path):
    fish = make_app(tmp_path)
    initial = fish.client.get("/api/mcp-settings").get_json()
    assert initial["allowTripCreation"] is False
    assert initial["allowLogbookEdits"] is False

    edit_enabled = fish.client.put("/api/mcp-settings", json={"allowLogbookEdits": True}, headers={
        "X-CSRF-Token": fish.csrf(),
    })
    assert edit_enabled.status_code == 200
    assert edit_enabled.get_json()["allowTripCreation"] is False
    assert edit_enabled.get_json()["allowLogbookEdits"] is True

    trip_enabled = fish.client.put("/api/mcp-settings", json={"allowTripCreation": True}, headers={
        "X-CSRF-Token": fish.csrf(),
    })
    assert trip_enabled.status_code == 200
    assert trip_enabled.get_json()["allowTripCreation"] is True
    assert trip_enabled.get_json()["allowLogbookEdits"] is True
