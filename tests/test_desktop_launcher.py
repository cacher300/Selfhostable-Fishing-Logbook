from __future__ import annotations

from http.cookiejar import CookieJar
from http.client import HTTPConnection
import sys
from urllib.error import URLError
from urllib.request import HTTPCookieProcessor, build_opener
from unittest.mock import patch

import anyio
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
import pytest
from werkzeug.test import Client
from werkzeug.wrappers import Response

from backend.desktop_launcher import DesktopInstance, DesktopServer, DesktopSession, desktop_config, desktop_mcp_port


def test_desktop_data_is_persistent_and_independent_of_selfhost_environment(tmp_path):
    config = desktop_config({
        "LOCALAPPDATA": str(tmp_path),
        "HOST": "0.0.0.0",
        "PORT": "invalid",
        "FISH_STORAGE_BACKEND": "cloud",
        "FISH_CLOUD_API_URL": "https://cloud.invalid",
        "SESSION_COOKIE_SECURE": "true",
    })
    assert config.data_dir == tmp_path / "Fishing Logbook"
    assert config.database_file == config.data_dir / "logbook.sqlite3"
    assert config.host == "127.0.0.1"
    assert not config.cloud_enabled
    assert not config.session_cookie_secure
    assert config.great_lakes_cache_dir == str(config.data_dir / "cache")
    assert not config.data_dir.exists()


def test_desktop_allows_disposable_data_and_ephemeral_port(tmp_path):
    config = desktop_config({
        "FISH_DATA_DIR": str(tmp_path),
        "FISH_DESKTOP_PORT": "0",
        "GREAT_LAKES_API_URL": "https://conditions.invalid",
    })
    assert config.data_dir == tmp_path
    assert config.port == 0
    assert config.great_lakes_api_url == "https://conditions.invalid"


def test_desktop_mcp_port_defaults_and_can_be_ephemeral():
    assert desktop_mcp_port({}) == 17862
    assert desktop_mcp_port({"FISH_DESKTOP_MCP_PORT": "0"}) == 0


@pytest.mark.parametrize("port", ["-1", "65536", "bad"])
def test_desktop_rejects_invalid_port(port):
    with pytest.raises(ValueError):
        desktop_config({"FISH_DESKTOP_PORT": port})


@pytest.mark.parametrize("port", ["-1", "65536", "bad"])
def test_desktop_rejects_invalid_mcp_port(port):
    with pytest.raises(ValueError):
        desktop_mcp_port({"FISH_DESKTOP_MCP_PORT": port})


def desktop_client(app):
    session = DesktopSession(app)
    session.origin = "http://127.0.0.1:17861"
    return session, Client(session, Response)


def test_only_bootstrapped_window_can_access_private_routes_and_csrf_stays_required(fish):
    session, client = desktop_client(fish.app)
    origin = session.origin
    for path in ("/", "/api/logbook", "/api/csrf-token", "/uploads/lures/private.jpg"):
        assert client.get(path, base_url=origin).status_code == 403
    response = client.get(session.bootstrap_path, base_url=origin)
    assert response.status_code == 302
    assert response.headers["Location"] == "/"
    assert "HttpOnly" in response.headers["Set-Cookie"]
    assert "SameSite=Strict" in response.headers["Set-Cookie"]
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["Referrer-Policy"] == "no-referrer"
    token = client.get("/api/csrf-token", base_url=origin).json["csrfToken"]
    document = client.get("/api/logbook", base_url=origin)
    assert document.status_code == 200
    assert client.put("/api/logbook", base_url=origin, json=document.json).status_code == 403
    headers = {"X-CSRF-Token": token, "If-Match": document.headers["ETag"]}
    assert client.put("/api/logbook", base_url=origin, json=document.json, headers=headers).status_code == 200


def test_desktop_rejects_rebinding_cross_origin_and_invalid_cookie(fish):
    session, client = desktop_client(fish.app)
    assert client.get(session.bootstrap_path, base_url="http://attacker.invalid:17861").status_code == 403
    client.get(session.bootstrap_path, base_url=session.origin)
    assert client.get("/api/logbook", base_url=session.origin, headers={"Origin": "https://attacker.invalid"}).status_code == 403
    client.set_cookie(session.cookie_name, "\u00e9", domain="127.0.0.1")
    assert client.get("/api/logbook", base_url=session.origin).status_code == 403


def test_server_binds_loopback_serves_and_closes_even_when_window_fails(fish):
    pytest.importorskip("waitress")
    opener = build_opener(HTTPCookieProcessor(CookieJar()))
    with pytest.raises(RuntimeError, match="window failed"):
        with DesktopServer(fish.app, 0) as server:
            assert server.server.effective_host == "127.0.0.1"
            with opener.open(server.url, timeout=5) as response:
                assert response.status == 200
                page = response.read().decode("utf-8")
                assert server.mcp_http_url in page
                assert "Fishing Logbook Desktop" in page
            with opener.open(server.session.origin + "/healthz", timeout=5) as response:
                assert response.status == 200
            connection = HTTPConnection("127.0.0.1", int(server.server.effective_port), timeout=5)
            connection.request("GET", "/healthz", headers={"Cookie": f"fish_desktop={server.session.token}"})
            assert connection.getresponse().read()
            raise RuntimeError("window failed")
    connection.close()
    assert not server.thread.is_alive()
    with pytest.raises(URLError):
        opener.open(server.session.origin + "/healthz", timeout=1)


def test_desktop_mcp_endpoint_uses_local_database_without_webview_cookie(fish):
    pytest.importorskip("uvicorn")
    fish.logbook.initialize()
    with DesktopServer(fish.app, 0, mcp_port=0) as server:
        assert server.mcp_http_url.startswith("http://127.0.0.1:")

        async def verify():
            async with streamable_http_client(server.mcp_http_url) as (reader, writer, _):
                async with ClientSession(reader, writer) as session:
                    await session.initialize()
                    tool_names = {tool.name for tool in (await session.list_tools()).tools}
                    assert {
                        "list_trips", "get_trip", "list_catches", "summarize_catches", "list_records", "get_record",
                        "get_logbook_settings", "get_advanced_stats", "preview_trip", "create_trip",
                        "preview_logbook_change", "preview_waterbody", "preview_custom_rigging", "apply_logbook_change",
                    } <= tool_names
                    denied = await session.call_tool("preview_trip", {"trip": {
                        "date": "2026-01-01", "locationId": "lake", "method": "Trolling", "targetSpecies": "Walleye",
                    }})
                    assert denied.isError and "Trip creation is disabled" in denied.content[0].text
                    result = await session.call_tool(
                        "list_trips",
                        {"filters": {"end_date": "1900-01-01"}, "limit": 1},
                    )
                    assert not result.isError
                    assert (result.structuredContent or {}).get("trips") == []

        anyio.run(verify)
    assert not server.mcp_thread.is_alive()


@pytest.mark.skipif(sys.platform != "win32", reason="Windows instance lock")
def test_second_instance_is_rejected_and_crash_safe_lock_can_be_reused(tmp_path):
    with DesktopInstance(tmp_path):
        with pytest.raises(RuntimeError, match="already open"):
            with DesktopInstance(tmp_path):
                pytest.fail("A second instance acquired the same data folder.")
    with DesktopInstance(tmp_path):
        assert (tmp_path / "desktop.lock").stat().st_size == 1


@pytest.mark.skipif(sys.platform != "win32", reason="Windows error dialog")
def test_startup_error_is_logged_and_returns_failure(tmp_path):
    from backend.desktop_launcher import main

    with (
        patch("backend.desktop_launcher.desktop_config", return_value=desktop_config({"FISH_DATA_DIR": str(tmp_path)})),
        patch("backend.desktop_launcher.run_desktop", side_effect=RuntimeError("test launch failure")),
        patch("backend.desktop_launcher.ctypes.windll.user32.MessageBoxW") as dialog,
    ):
        assert main() == 1
    assert "test launch failure" in (tmp_path / "desktop.log").read_text(encoding="utf-8")
    assert "test launch failure" in dialog.call_args.args[1]
