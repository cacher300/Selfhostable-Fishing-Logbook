"""ASGI host that serves Flask routes and the Streamable HTTP MCP endpoint."""

from __future__ import annotations

from a2wsgi import WSGIMiddleware
from starlette.applications import Starlette
from starlette.routing import Mount

from .app_factory import create_app
from .config import AppConfig
from mcp_server import create_mcp_server, http_transport_security_settings


def create_http_app(config: AppConfig | None = None, *, flask_app=None) -> Starlette:
    config = config or AppConfig.from_env()
    flask_app = flask_app or create_app(config)

    if config.storage_backend != "local":
        return Starlette(routes=[Mount("/", app=WSGIMiddleware(flask_app))])

    mcp_app = create_mcp_server(
        config.database_file,
        transport_security=http_transport_security_settings(),
    ).streamable_http_app()
    mcp_app.router.routes.append(Mount("/", app=WSGIMiddleware(flask_app)))
    return mcp_app
