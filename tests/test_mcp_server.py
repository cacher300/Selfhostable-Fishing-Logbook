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
from backend.storage.local import LocalLogbookStore


@asynccontextmanager
async def connect(data_dir: Path, *, use_default: bool = False):
    executable = os.environ.get("FISH_TEST_MCP_EXE")
    args = [] if executable else [str(PROJECT_ROOT / "mcp_server.py")]
    env = None
    if use_default:
        env = {"LOCALAPPDATA": str(data_dir.parent)} if executable else {"FISH_DATA_DIR": str(data_dir)}
    else:
        args += ["--data-dir", str(data_dir)]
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
        {"id": "lake", "name": "Lake Erie", "coordinates": {"latitude": 42, "longitude": -81}},
    ]
    book["lures"] = [{"id": "roe", "type": "Roe Bag", "name": "Trout", "color": "Pink", "roeBagStyle": "Floating"}]
    book["trips"] = [
        {"id": "earlier", "date": "2026-06-01", "locationId": "lake", "method": "Trolling"},
        {
            "id": "july",
            "title": "Été trip",
            "date": "2026-07-01",
            "locationId": "lake",
            "method": "Trolling",
            "waterTemp": "64",
            "notes": "private notes",
            "coordinates": {"latitude": 42, "longitude": -81},
            "gearUsed": [{"id": "line", "lureId": "other", "cheaterLureId": "roe"}],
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


def test_stdio_exposes_read_only_tools_and_queries_saved_trips(saved_logbook):
    store, book = saved_logbook

    async def check():
        async with connect(store.database_file.parent) as session:
            tools = (await session.list_tools()).tools
            assert {tool.name for tool in tools} == {"list_trips", "get_trip", "list_catches", "summarize_catches"}
            assert all(tool.annotations.readOnlyHint and not tool.annotations.openWorldHint for tool in tools)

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

            data_dir.mkdir()
            database = data_dir / "logbook.sqlite3"
            original = b"not a SQLite file"
            database.write_bytes(original)
            invalid = await session.call_tool("list_trips", {})
            assert invalid.isError and "Could not read" in invalid.content[0].text
            assert database.read_bytes() == original

    anyio.run(check)
