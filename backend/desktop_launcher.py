"""Run the unchanged web app in a local Windows WebView2 window."""

from __future__ import annotations

import ctypes
from ipaddress import ip_address
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import secrets
import socket
import sys
import threading
import time
from typing import Mapping
import webbrowser

from werkzeug.wrappers import Request, Response

from .config import APP_NAME, AppConfig, windows_data_dir


DEFAULT_PORT = 17861
DEFAULT_MCP_PORT = 17862
logger = logging.getLogger(__name__)


def desktop_config(environ: Mapping[str, str] | None = None) -> AppConfig:
    env = os.environ if environ is None else environ
    data_dir = windows_data_dir(env)
    port = int(env.get("FISH_DESKTOP_PORT", DEFAULT_PORT))
    if not 0 <= port <= 65535:
        raise ValueError("FISH_DESKTOP_PORT must be between 0 and 65535.")
    return AppConfig(
        data_dir=data_dir,
        host="127.0.0.1",
        port=port,
        great_lakes_cache_dir=str(data_dir / "cache"),
        great_lakes_api_url=env.get("GREAT_LAKES_API_URL", "https://greatlakestrolling.com"),
    )


def desktop_mcp_port(environ: Mapping[str, str] | None = None) -> int:
    env = os.environ if environ is None else environ
    port = int(env.get("FISH_DESKTOP_MCP_PORT", DEFAULT_MCP_PORT))
    if not 0 <= port <= 65535:
        raise ValueError("FISH_DESKTOP_MCP_PORT must be between 0 and 65535.")
    return port


class DesktopSession:
    """Keep other local browser origins out of the private desktop server."""

    def __init__(self, app):
        self.app = app
        self.token = secrets.token_urlsafe(32)
        self.origin = ""
        self.bootstrap_path = f"/_desktop/{self.token}"
        self.cookie_name = "fish_desktop"

    def __call__(self, environ, start_response):
        request = Request(environ)
        if request.host_url.rstrip("/") != self.origin:
            response = Response("Invalid desktop host.", status=403)
        elif request.method == "GET" and request.path == self.bootstrap_path:
            response = Response(status=302, headers={"Location": "/"})
            response.set_cookie(self.cookie_name, self.token, httponly=True, samesite="Strict")
            response.headers["Cache-Control"] = "no-store"
            response.headers["Referrer-Policy"] = "no-referrer"
        elif self._is_loopback_oauth_callback(request):
            # The account service sends this top-level navigation from a
            # separate browser window that may not have the WebView's cookie. The
            # callback still validates a random one-time state and PKCE
            # verifier before it can save an account token.
            return self.app(environ, start_response)
        elif request.headers.get("Origin", self.origin) != self.origin:
            response = Response("Invalid desktop origin.", status=403)
        elif not secrets.compare_digest(request.cookies.get(self.cookie_name, "").encode(), self.token.encode()):
            response = Response("Open Fishing Logbook from its desktop application.", status=403)
        else:
            return self.app(environ, start_response)
        return response(environ, start_response)

    @staticmethod
    def _is_loopback_oauth_callback(request: Request) -> bool:
        if request.method != "GET" or request.path != "/api/account/oauth/callback":
            return False
        if not request.args.get("state") or not (request.args.get("code") or request.args.get("error")):
            return False
        try:
            return ip_address(request.remote_addr or "").is_loopback
        except ValueError:
            return False


class DesktopServer:
    def __init__(self, app, port: int, *, mcp_port: int | None = None):
        from waitress import create_server
        import uvicorn

        from mcp_server import create_mcp_server, http_transport_security_settings

        self.session = DesktopSession(app)
        self.connections = {}
        self.server = create_server(self.session, host="127.0.0.1", port=port, map=self.connections)
        self.session.origin = f"http://127.0.0.1:{self.server.effective_port}"
        self.url = self.session.origin + self.session.bootstrap_path
        self.thread = threading.Thread(target=self.server.run, name="desktop-http", daemon=True)
        self.mcp_socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.mcp_socket.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        requested_mcp_port = DEFAULT_MCP_PORT if mcp_port is None and port != 0 else (mcp_port or 0)
        try:
            self.mcp_socket.bind(("127.0.0.1", requested_mcp_port))
        except OSError:
            if requested_mcp_port == 0:
                raise
            logger.warning("Desktop MCP port %s is in use; selecting an available loopback port.", requested_mcp_port)
            self.mcp_socket.bind(("127.0.0.1", 0))
        self.mcp_socket.listen(128)
        self.mcp_socket.setblocking(False)
        self.mcp_http_port = int(self.mcp_socket.getsockname()[1])
        self.mcp_http_url = f"http://127.0.0.1:{self.mcp_http_port}/mcp"
        app.extensions["fish.mcp_http_url"] = self.mcp_http_url
        config = app.extensions["fish.config"]
        self.mcp_app = create_mcp_server(
            config.database_file,
            transport_security=http_transport_security_settings(),
        ).streamable_http_app()
        self.mcp_server = uvicorn.Server(uvicorn.Config(
            self.mcp_app,
            host="127.0.0.1",
            port=self.mcp_http_port,
            lifespan="on",
            log_level="critical",
            access_log=False,
        ))
        self.mcp_thread = threading.Thread(
            target=self.mcp_server.run,
            kwargs={"sockets": [self.mcp_socket]},
            name="desktop-mcp-http",
            daemon=True,
        )

    def __enter__(self):
        self.thread.start()
        self.mcp_thread.start()
        deadline = time.monotonic() + 10
        while not self.mcp_server.started:
            if not self.mcp_thread.is_alive() or time.monotonic() >= deadline:
                self._stop_mcp_server()
                self._stop_web_server()
                raise RuntimeError("The local MCP server did not start.")
            time.sleep(0.01)
        return self

    def __exit__(self, *_):
        self._stop_mcp_server()
        self._stop_web_server()

    def _stop_mcp_server(self):
        self.mcp_server.should_exit = True
        if self.mcp_thread.is_alive():
            self.mcp_thread.join(timeout=10)
        self.mcp_socket.close()
        if self.mcp_thread.is_alive():
            raise RuntimeError("The local MCP server did not stop.")

    def _stop_web_server(self):
        from waitress.wasyncore import close_all

        self.server.close()
        self.server.task_dispatcher.shutdown(timeout=10)
        close_all(self.connections)
        self.thread.join(timeout=10)
        if self.thread.is_alive():
            raise RuntimeError("The desktop HTTP server did not stop.")


class DesktopInstance:
    def __init__(self, data_dir: Path):
        self.path = data_dir / "desktop.lock"
        self.file = None

    def __enter__(self):
        import msvcrt

        self.file = self.path.open("a+b")
        if self.file.tell() == 0:
            self.file.write(b"\0")
            self.file.flush()
        self.file.seek(0)
        try:
            msvcrt.locking(self.file.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as error:
            self.file.close()
            raise RuntimeError("Fishing Logbook is already open for this data folder. Switch to its existing window.") from error
        return self

    def __exit__(self, *_):
        self.file.close()


def run_desktop(config: AppConfig) -> None:
    import webview

    from .app_factory import create_app
    from .frontend_assets import frontend_is_built

    if not frontend_is_built():
        raise RuntimeError("The frontend bundle is missing. Rebuild or download FishingLogbook.exe again.")
    app = create_app(config)
    app.extensions["fish.open_account_browser"] = webbrowser.open_new_tab
    try:
        app.extensions["fish.storage"].logbook.initialize()
    except Exception:
        # Match self-hosted startup: leave recovery/export tools available.
        logger.exception("Could not initialize the database; opening the app in recovery mode.")

    webview.settings["ALLOW_DOWNLOADS"] = True
    webview.settings["ALLOW_FILE_URLS"] = False
    with DesktopServer(app, config.port, mcp_port=desktop_mcp_port()) as server:
        webview.create_window(
            APP_NAME,
            server.url,
            width=1360,
            height=900,
            min_size=(800, 600),
            text_select=True,
            confirm_close=True,
        )
        webview.start(
            gui="edgechromium",
            private_mode=False,
            storage_path=str(config.data_dir / "webview"),
        )


def main() -> int:
    if sys.platform != "win32":
        raise RuntimeError("The executable launcher supports Windows only. Use server.py for self-hosting.")
    log_path = None
    handler = None
    try:
        config = desktop_config()
        config.data_dir.mkdir(parents=True, exist_ok=True)
        with DesktopInstance(config.data_dir):
            log_path = config.data_dir / "desktop.log"
            handler = RotatingFileHandler(log_path, maxBytes=2 * 1024 * 1024, backupCount=2, encoding="utf-8")
            handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
            logging.getLogger().addHandler(handler)
            logger.warning("Starting %s. Data folder: %s", APP_NAME, config.data_dir)
            run_desktop(config)
        return 0
    except Exception as error:
        logger.exception("Desktop startup failed.")
        detail = f"{error}\n\nInstall Microsoft Edge WebView2 Runtime if it is missing."
        if log_path:
            detail += f"\n\nDiagnostics: {log_path}"
        ctypes.windll.user32.MessageBoxW(None, detail, f"{APP_NAME} could not start", 0x10)
        return 1
    finally:
        if handler:
            logging.getLogger().removeHandler(handler)
            handler.close()
