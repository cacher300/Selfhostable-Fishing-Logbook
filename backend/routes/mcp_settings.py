"""Local MCP permission settings for the same installation as the logbook."""

from __future__ import annotations

from flask import Blueprint, Response, jsonify, request

from ..mcp_settings import McpSettings, McpSettingsStore
from . import app_config, storage


blueprint = Blueprint("mcp_settings", __name__)


def _supported() -> bool:
    return app_config().storage_backend == "local"


@blueprint.get("/api/mcp-settings")
def get_mcp_settings() -> tuple[Response, int] | Response:
    if not _supported():
        return jsonify({"supported": False, "allowTripCreation": False})
    try:
        settings = McpSettingsStore(app_config().data_dir).read()
    except ValueError:
        return jsonify({
            "supported": True,
            "allowTripCreation": False,
            "warning": "Local MCP settings are invalid. Trip access is off until you save a setting here.",
        })
    return jsonify({"supported": True, "allowTripCreation": settings.allow_trip_creation})


@blueprint.put("/api/mcp-settings")
def update_mcp_settings() -> tuple[Response, int] | Response:
    if not _supported():
        return jsonify({"error": "MCP tools require local Desktop storage."}), 409
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or type(payload.get("allowTripCreation")) is not bool:
        return jsonify({"error": "allowTripCreation must be a boolean."}), 400
    try:
        with storage().logbook.serialize_writes():
            McpSettingsStore(app_config().data_dir).write(McpSettings(payload["allowTripCreation"]))
    except OSError:
        return jsonify({"error": "Could not save the local MCP setting."}), 503
    return jsonify({"supported": True, "allowTripCreation": payload["allowTripCreation"]})
