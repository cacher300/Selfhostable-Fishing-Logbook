"""Logbook sync with the Great Lakes Trolling website (see ``backend/sync_service.py``)."""

from __future__ import annotations

from flask import Blueprint, Response, current_app, jsonify, request

from ..sync_client import SyncRemoteError
from ..sync_merge import SyncMergeError
from ..sync_service import LogbookSyncService, SyncError


blueprint = Blueprint("sync", __name__)


def _service() -> LogbookSyncService:
    return current_app.extensions["fish.sync"]


def _body() -> dict:
    payload = request.get_json(silent=True)
    return payload if isinstance(payload, dict) else {}


def _text(payload: dict, key: str, limit: int = 64) -> str:
    value = payload.get(key)
    return value.strip()[:limit] if isinstance(value, str) else ""


@blueprint.errorhandler(SyncError)
def sync_error(exception: SyncError) -> tuple[Response, int]:
    return jsonify({"error": str(exception)}), exception.status


@blueprint.errorhandler(SyncMergeError)
def sync_merge_error(exception: SyncMergeError) -> tuple[Response, int]:
    return jsonify({"error": str(exception)}), 409


@blueprint.errorhandler(SyncRemoteError)
def sync_remote_error(exception: SyncRemoteError) -> tuple[Response, int]:
    if exception.status == 0:
        return jsonify({"error": str(exception), "offline": True}), 503
    if request.path.startswith("/api/sync/account/"):
        return jsonify({"error": str(exception)}), exception.status
    if exception.status == 401:
        return jsonify({
            "error": "This computer's sync access was removed. Disconnect, then connect again with a new pairing code.",
            "needsReconnect": True,
        }), 409
    # Website validation errors (bad pairing code, limits) are safe to show;
    # anything else is reported as a gateway failure.
    status = 400 if 400 <= exception.status < 500 else 502
    return jsonify({"error": str(exception)}), status


@blueprint.get("/api/sync")
def sync_status() -> Response:
    return jsonify(_service().status())


@blueprint.get("/api/sync/account")
def account_status() -> Response:
    return jsonify(_service().account_status())


@blueprint.post("/api/sync/account/device-authorization")
def begin_account_signin() -> tuple[Response, int]:
    return jsonify(_service().begin_account_signin()), 201


@blueprint.post("/api/sync/account/device-token")
def poll_account_signin() -> Response:
    payload = _body()
    code = _text(payload, "deviceCode", 128)
    if not code:
        return jsonify({"error": "The account sign-in request is invalid or expired."}), 400
    return jsonify(_service().poll_account_signin(code))


@blueprint.post("/api/sync/account/connect")
def connect_account_device() -> tuple[Response, int]:
    payload = _body()
    strategy = _text(payload, "strategy", 16) or "merge"
    service = _service()
    result = service.connect_account_device(_text(payload, "deviceName"), strategy)
    return jsonify({**service.start(app=current_app._get_current_object()), **result}), 202


@blueprint.post("/api/sync/account/claim")
def claim_legacy_vault_to_account() -> Response:
    return jsonify(_service().claim_legacy_vault_to_account())


@blueprint.post("/api/sync/account/logout")
def sign_out_account() -> Response:
    return jsonify(_service().sign_out_account())


@blueprint.post("/api/sync/create")
def create_vault() -> tuple[Response, int]:
    service = _service()
    service.create_vault(_text(_body(), "deviceName"))
    return jsonify(service.start(app=current_app._get_current_object())), 202


@blueprint.post("/api/sync/pair")
def pair() -> tuple[Response, int]:
    payload = _body()
    code = _text(payload, "code", 32)
    if not code:
        return jsonify({"error": "Enter the pairing code shown on your other device."}), 400
    service = _service()
    service.join_vault(code, _text(payload, "deviceName"), _text(payload, "strategy", 16) or "merge")
    return jsonify(service.start(app=current_app._get_current_object())), 202


@blueprint.post("/api/sync/run")
def run_sync() -> tuple[Response, int]:
    strategy = _text(_body(), "strategy", 16) or None
    return jsonify(_service().start(strategy, app=current_app._get_current_object())), 202


@blueprint.post("/api/sync/pairing-code")
def pairing_code() -> tuple[Response, int]:
    service = _service()
    pairing = service.create_pairing_code()
    # One sync now, while the code is open, leaves this computer's copy on the website for the joining device.
    service.start(app=current_app._get_current_object(), for_pairing=True)
    return jsonify(pairing), 201


@blueprint.get("/api/sync/devices")
def devices() -> Response:
    return jsonify(_service().devices())


@blueprint.delete("/api/sync/devices/<device_id>")
def revoke_device(device_id: str) -> Response:
    return jsonify(_service().revoke_device(device_id))


@blueprint.post("/api/sync/disconnect")
def disconnect() -> Response:
    return jsonify(_service().disconnect())


@blueprint.post("/api/sync/recover")
def recover() -> Response:
    return jsonify(_service().recover_records(_text(_body(), "source")))


@blueprint.post("/api/sync/conflicts/dismiss")
def dismiss_conflicts() -> Response:
    payload = _body()
    if payload.get("all") is True:
        return jsonify(_service().dismiss_conflicts(None))
    conflict_id = _text(payload, "id", 80)
    if not conflict_id:
        return jsonify({"error": "Choose a conflict to dismiss."}), 400
    return jsonify(_service().dismiss_conflicts([conflict_id]))


@blueprint.post("/api/sync/conflicts/resolve")
def resolve_conflict() -> tuple[Response, int] | Response:
    conflict_id = _text(_body(), "id", 80)
    if not conflict_id:
        return jsonify({"error": "Choose a conflict to resolve."}), 400
    service = _service()
    result = service.resolve_conflict(conflict_id)
    if result.get("connected"):
        result = {**service.start(app=current_app._get_current_object()), "localRevision": result.get("localRevision")}
    return jsonify(result)
