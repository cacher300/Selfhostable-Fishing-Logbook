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
        return jsonify({"supported": False, "allowTripCreation": False, "allowLogbookEdits": False})
    try:
        settings = McpSettingsStore(app_config().data_dir).read()
    except ValueError:
        return jsonify({
            "supported": True,
            "allowTripCreation": False,
            "allowLogbookEdits": False,
            "warning": "Local MCP settings are invalid. MCP write access is off until you save a setting here.",
        })
    return jsonify({
        "supported": True,
        "allowTripCreation": settings.allow_trip_creation,
        "allowLogbookEdits": settings.allow_logbook_edits,
    })


@blueprint.put("/api/mcp-settings")
def update_mcp_settings() -> tuple[Response, int] | Response:
    if not _supported():
        return jsonify({"error": "MCP tools require local Desktop storage."}), 409
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or not payload or any(
        key not in {"allowTripCreation", "allowLogbookEdits"} or type(value) is not bool
        for key, value in payload.items()
    ):
        return jsonify({"error": "Set allowTripCreation and/or allowLogbookEdits to booleans."}), 400
    try:
        with storage().logbook.serialize_writes():
            settings_store = McpSettingsStore(app_config().data_dir)
            try:
                current = settings_store.read()
            except ValueError:
                current = McpSettings()
            settings_store.write(McpSettings(
                allow_trip_creation=payload.get("allowTripCreation", current.allow_trip_creation),
                allow_logbook_edits=payload.get("allowLogbookEdits", current.allow_logbook_edits),
            ))
    except OSError:
        return jsonify({"error": "Could not save the local MCP setting."}), 503
    saved = settings_store.read()
    return jsonify({
        "supported": True,
        "allowTripCreation": saved.allow_trip_creation,
        "allowLogbookEdits": saved.allow_logbook_edits,
    })
