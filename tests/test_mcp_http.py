from __future__ import annotations

import anyio
import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from backend.config import AppConfig
from backend.http_app import create_http_app
from backend.storage.local import LocalLogbookStore


def test_streamable_http_mcp_shares_the_logbook_origin_and_keeps_reads_private(tmp_path):
    config = AppConfig(data_dir=tmp_path, testing=True)
    LocalLogbookStore(config.database_file).initialize()
    app = create_http_app(config)

    async def verify():
        async with app.router.lifespan_context(app):
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://fishing.logbook") as web_client:
                page = await web_client.get("/trips")
                assert page.status_code == 200
                assert "http://fishing.logbook/mcp" in page.text
                assert "self-hosted Fishing Logbook website" in page.text

            async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app),
                    base_url="http://fishing.logbook",
                    headers={"Origin": "http://fishing.logbook"},
                    timeout=30,
                ) as http_client:
                async with streamable_http_client("http://fishing.logbook/mcp", http_client=http_client) as (
                    reader,
                    writer,
                    _,
                ):
                    async with ClientSession(reader, writer) as session:
                        await session.initialize()
                        tools = await session.list_tools()
                        tool_names = {tool.name for tool in tools.tools}
                        assert {
                            "list_trips", "get_trip", "list_catches", "summarize_catches", "list_records", "get_record",
                            "get_logbook_settings", "get_advanced_stats", "preview_trip", "create_trip",
                            "preview_logbook_change", "preview_waterbody", "preview_custom_rigging", "apply_logbook_change",
                        } <= tool_names
                        denied = await session.call_tool("preview_logbook_change", {"change": {
                            "action": "add_choice", "collection": "species", "choice": "Walleye",
                        }})
                        assert denied.isError and "Logbook editing is disabled" in denied.content[0].text

                        result = await session.call_tool(
                            "list_trips",
                            {"filters": {"end_date": "1900-01-01"}, "limit": 1},
                        )
                        assert not result.isError
                        assert (result.structuredContent or {}).get("trips") == []

    anyio.run(verify)


def test_streamable_http_mcp_rejects_unapproved_hosts(tmp_path):
    config = AppConfig(data_dir=tmp_path, testing=True)
    LocalLogbookStore(config.database_file).initialize()
    app = create_http_app(config)

    async def verify():
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://not-allowed.example",
            ) as client:
                response = await client.post(
                    "/mcp",
                    headers={"accept": "application/json, text/event-stream"},
                    json={"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {}},
                )
                assert response.status_code == 421

    anyio.run(verify)
