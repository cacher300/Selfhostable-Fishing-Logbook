"""Logbook sync with the Great Lakes Trolling website (see ``backend/sync_service.py``)."""

from __future__ import annotations

import json
import re
from ipaddress import ip_address
from urllib.parse import quote, urlsplit

from flask import Blueprint, Response, current_app, jsonify, redirect, request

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


def _account_api(method: str, path: str, body: bytes | None = None, content_type: str = "application/json", headers: dict[str, str] | None = None) -> Response:
    status, response_headers, content = _service().account_api_request(method, path, body=body, content_type=content_type, extra_headers=headers)
    mime = response_headers.get("content-type", "application/json").split(";", 1)[0]
    output_headers = {}
    if mime == "application/zip":
        output_headers["Content-Disposition"] = 'attachment; filename="shared-trip.trip"'
    return Response(content, status=status, mimetype=mime, headers=output_headers)


def _safe_account_resource(resource_id: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", resource_id):
        raise SyncError("That account sharing item is not available.", 404)
    return quote(resource_id, safe="")


def _local_account_oauth_callback_uri() -> str:
    try:
        remote = ip_address(request.remote_addr or "")
        origin = urlsplit(f"{request.scheme}://{request.host}")
        port = origin.port if origin.port is not None else (443 if request.scheme == "https" else 80)
    except ValueError as error:
        raise SyncError("Provider sign-in needs a local desktop connection. Open Fishing Logbook on this computer and try again.", 400) from error
    if (
        not remote.is_loopback
        or request.scheme not in {"http", "https"}
        or origin.hostname not in {"127.0.0.1", "localhost", "::1"}
        or origin.username is not None
        or origin.password is not None
        or not 1 <= port <= 65535
    ):
        raise SyncError("Provider sign-in needs a local desktop connection. Open Fishing Logbook on this computer and try again.", 400)
    return f"{request.scheme}://127.0.0.1:{port}/api/sync/account/oauth/callback"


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
            "error": "This computer's sync access was removed. Disconnect, then sign in and connect again.",
            "needsReconnect": True,
        }), 409
    # Website validation errors are safe to show; other failures are a gateway error.
    status = 400 if 400 <= exception.status < 500 else 502
    return jsonify({"error": str(exception)}), status


@blueprint.get("/api/sync")
def sync_status() -> Response:
    return jsonify(_service().status())


@blueprint.get("/api/sync/account")
def account_status() -> Response:
    return jsonify(_service().account_status())


def _account_oauth_result_page(result: str) -> Response:
    messages = {
        "complete": "Sign-in complete. Return to Fishing Logbook.",
        "cancelled": "Sign-in was cancelled. Return to Fishing Logbook.",
        "failed": "Sign-in could not be completed. Return to Fishing Logbook and try again.",
    }
    message = messages[result]
    response = Response(
        f"<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Fishing Logbook sign-in</title><main><h1>Fishing Logbook</h1><p>{message}</p></main></html>",
        mimetype="text/html",
    )
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@blueprint.get("/api/sync/account/oauth/start")
def begin_browser_account_signin() -> Response:
    callback_uri = _local_account_oauth_callback_uri()
    response = redirect(_service().begin_account_oauth(callback_uri))
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@blueprint.get("/api/sync/account/oauth/callback")
def finish_browser_account_signin() -> Response:
    state = request.args.get("state", "")
    if request.args.get("error"):
        _service().cancel_account_oauth(state)
        return _account_oauth_result_page("cancelled")
    code = request.args.get("code", "")
    if not state or not code:
        _service().cancel_account_oauth(state)
        return _account_oauth_result_page("failed")
    try:
        _service().complete_account_oauth(state, code)
    except (SyncError, SyncRemoteError):
        return _account_oauth_result_page("failed")
    return _account_oauth_result_page("complete")


@blueprint.get("/api/sync/account/friends")
def account_friends() -> Response:
    return _account_api("GET", "/api/v1/friends")


@blueprint.post("/api/sync/account/friends/requests")
def account_friend_request() -> Response:
    payload = _body()
    return _account_api("POST", "/api/v1/friends/requests", json.dumps(payload).encode("utf-8"))


@blueprint.post("/api/sync/account/friends/requests/<request_id>/<decision>")
def account_friend_request_decision(request_id: str, decision: str) -> Response:
    if decision not in {"accept", "decline"}:
        raise SyncError("That account sharing action is not available.", 404)
    safe_id = _safe_account_resource(request_id)
    return _account_api("POST", f"/api/v1/friends/requests/{safe_id}/{decision}")


@blueprint.delete("/api/sync/account/friends/requests/<request_id>")
def account_friend_request_cancel(request_id: str) -> Response:
    safe_id = _safe_account_resource(request_id)
    return _account_api("DELETE", f"/api/v1/friends/requests/{safe_id}")


@blueprint.delete("/api/sync/account/friends/<username>")
def account_friend_remove(username: str) -> Response:
    safe_username = quote(username[:30], safe="")
    return _account_api("DELETE", f"/api/v1/friends/{safe_username}")


@blueprint.get("/api/sync/account/trip-shares/inbox")
def account_trip_share_inbox() -> Response:
    return _account_api("GET", "/api/v1/trip-shares/inbox")


@blueprint.get("/api/sync/account/trip-shares/sent")
def account_trip_share_sent() -> Response:
    return _account_api("GET", "/api/v1/trip-shares/sent")


@blueprint.post("/api/sync/account/trip-shares/send")
def account_trip_share_send() -> Response:
    request.max_content_length = 50 * 1024 * 1024
    username = request.headers.get("X-Recipient-Username", "").strip()[:30]
    if not username:
        return jsonify({"error": "Choose a friend's username."}), 400
    payload = request.get_data(cache=False)
    return _account_api("POST", "/api/v1/trip-shares/send", payload, request.mimetype or "application/octet-stream", {"X-Recipient-Username": username})


@blueprint.get("/api/sync/account/trip-shares/<share_id>/download")
def account_trip_share_download(share_id: str) -> Response:
    safe_id = _safe_account_resource(share_id)
    return _account_api("GET", f"/api/v1/trip-shares/{safe_id}/download")


@blueprint.delete("/api/sync/account/trip-shares/<share_id>")
def account_trip_share_delete(share_id: str) -> Response:
    safe_id = _safe_account_resource(share_id)
    return _account_api("DELETE", f"/api/v1/trip-shares/{safe_id}")


@blueprint.post("/api/sync/account/device-authorization")
def begin_account_signin() -> tuple[Response, int]:
    return jsonify(_service().begin_account_signin()), 201


@blueprint.post("/api/sync/account/password-signin")
def password_account_signin() -> Response:
    payload = _body()
    username = _text(payload, "username", 254)
    password = payload.get("password")
    if not username or not isinstance(password, str) or not password or len(password) > 128:
        return jsonify({"error": "Enter your username and password."}), 400
    return jsonify(_service().sign_in_account(username, password))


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
    return jsonify({**service.status(), **result}), 200


@blueprint.post("/api/sync/account/preview")
def preview_first_account_sync() -> Response:
    return jsonify(_service().preview_first_sync())


@blueprint.post("/api/sync/account/claim")
def claim_legacy_vault_to_account() -> Response:
    return jsonify(_service().claim_legacy_vault_to_account())


@blueprint.post("/api/sync/account/logout")
def sign_out_account() -> Response:
    return jsonify(_service().sign_out_account())


@blueprint.post("/api/sync/run")
def run_sync() -> tuple[Response, int]:
    strategy = _text(_body(), "strategy", 16) or None
    return jsonify(_service().start(strategy, app=current_app._get_current_object())), 202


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
    return jsonify(service.resolve_conflict(conflict_id))
