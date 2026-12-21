"""Account sign-in and friend trip-sharing routes."""

from __future__ import annotations

import json
import re
import secrets
from ipaddress import ip_address
from urllib.parse import parse_qs, quote, urlencode, urlsplit

from flask import Blueprint, Response, current_app, jsonify, redirect, request
from werkzeug.exceptions import RequestEntityTooLarge

from ..account_service import AccountError, AccountRemoteError


blueprint = Blueprint("account", __name__)
TRIP_UPLOAD_REQUEST_BYTES = 85_000_000
PROFILE_PICTURE_UPLOAD_BYTES = 5 * 1024 * 1024


def _service():
    return current_app.extensions["fish.account"]


def _body() -> dict:
    payload = request.get_json(silent=True)
    return payload if isinstance(payload, dict) else {}


def _text(payload: dict, key: str, limit: int = 64) -> str:
    value = payload.get(key)
    return value.strip()[:limit] if isinstance(value, str) else ""


def _trip_upload_body() -> bytes:
    request.max_content_length = TRIP_UPLOAD_REQUEST_BYTES
    try:
        return request.get_data(cache=False)
    except RequestEntityTooLarge as error:
        raise AccountError("Each trip upload request must be 85 MB or smaller.", 413) from error


def _profile_picture_upload_body() -> bytes:
    request.max_content_length = PROFILE_PICTURE_UPLOAD_BYTES
    try:
        return request.get_data(cache=False)
    except RequestEntityTooLarge as error:
        raise AccountError("Choose an image that is 5 MB or smaller.", 413) from error


def _account_api(method: str, path: str, body: bytes | None = None,
                 content_type: str = "application/json", headers: dict[str, str] | None = None) -> Response:
    status, response_headers, content = _service().account_api_request(
        method, path, body=body, content_type=content_type, extra_headers=headers,
    )
    mime = response_headers.get("content-type", "application/json").split(";", 1)[0]
    output_headers = {}
    for header in ("cache-control", "x-content-type-options"):
        if value := response_headers.get(header):
            output_headers[header] = value
    if mime == "application/zip":
        output_headers["Content-Disposition"] = 'attachment; filename="shared-trip.trip"'
    return Response(content, status=status, mimetype=mime, headers=output_headers)


def _safe_resource(resource_id: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", resource_id):
        raise AccountError("That account sharing item is not available.", 404)
    return quote(resource_id, safe="")


def _loopback_callback_uri() -> str | None:
    try:
        origin = urlsplit(f"{request.scheme}://{request.host}")
        port = origin.port if origin.port is not None else (443 if request.scheme == "https" else 80)
        is_loopback = origin.hostname in {"localhost", "127.0.0.1", "::1"} or (
            origin.hostname is not None and ip_address(origin.hostname).is_loopback
        )
    except ValueError:
        return None
    if request.scheme not in {"http", "https"} or not is_loopback or origin.username is not None or origin.password is not None or not 1 <= port <= 65535:
        return None
    return f"{request.scheme}://127.0.0.1:{port}/api/account/oauth/callback"


@blueprint.errorhandler(AccountError)
def account_error(exception: AccountError):
    return jsonify({"error": str(exception)}), exception.status


@blueprint.errorhandler(AccountRemoteError)
def account_remote_error(exception: AccountRemoteError):
    if exception.status == 0:
        return jsonify({"error": str(exception), "offline": True}), 503
    status = exception.status if 400 <= exception.status < 500 else 502
    return jsonify({"error": str(exception)}), status


@blueprint.get("/api/account")
def account_status():
    return jsonify(_service().account_status())


def _oauth_result_page(result: str) -> Response:
    messages = {
        "complete": "Sign-in complete. Return to Fishing Logbook.",
        "cancelled": "Sign-in was cancelled. Return to Fishing Logbook.",
        "failed": "Sign-in could not be completed. Return to Fishing Logbook and try again.",
    }
    nonce = secrets.token_urlsafe(18)
    response = Response(
        f"<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Fishing Logbook sign-in</title><main><h1>Fishing Logbook</h1><p>{messages[result]}</p></main><script nonce=\"{nonce}\">window.close()</script></html>",
        mimetype="text/html",
    )
    response.headers.update({"Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
                             "Content-Security-Policy": f"default-src 'none'; script-src 'nonce-{nonce}'; base-uri 'none'; frame-ancestors 'none'",
                             "X-Content-Type-Options": "nosniff"})
    return response


@blueprint.get("/api/account/oauth/start")
def begin_browser_signin():
    response = redirect(_service().begin_account_oauth(_loopback_callback_uri()))
    response.headers.update({"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    return response


@blueprint.route("/api/account/oauth/start/<provider>", methods=["GET", "POST"])
def begin_provider_signin(provider: str):
    if provider not in {"google", "apple"}:
        raise AccountError("That identity provider is not available.", 404)
    callback_uri = _loopback_callback_uri() if request.method == "GET" else None
    authorization_url = urlsplit(_service().begin_account_oauth(callback_uri))
    next_url = authorization_url.path + (f"?{authorization_url.query}" if authorization_url.query else "")
    provider_url = f"{authorization_url.scheme}://{authorization_url.netloc}/account/signin?{urlencode({'provider': provider, 'next': next_url})}"
    if request.method == "POST":
        state = parse_qs(authorization_url.query)["state"][0]
        open_browser = current_app.extensions.get("fish.open_account_browser")
        if open_browser is not None:
            if authorization_url.scheme != "https" or not open_browser(provider_url):
                _service().cancel_account_oauth(state)
                raise AccountError("Could not open your browser to sign in. Try again.", 502)
        response = jsonify({"url": provider_url, "state": state})
    else:
        response = redirect(provider_url)
    response.headers.update({"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    return response


@blueprint.post("/api/account/oauth/poll")
def poll_signin():
    state = _text(_body(), "state", 129)
    if not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", state):
        raise AccountError("The account sign-in request is invalid or expired.", 400)
    return jsonify(_service().poll_account_oauth(state))


@blueprint.get("/api/account/oauth/callback")
def finish_signin():
    state, code = request.args.get("state", ""), request.args.get("code", "")
    if request.args.get("error"):
        _service().cancel_account_oauth(state)
        return _oauth_result_page("cancelled")
    if not state or not code:
        _service().cancel_account_oauth(state)
        return _oauth_result_page("failed")
    try:
        _service().complete_account_oauth(state, code)
    except (AccountError, AccountRemoteError):
        return _oauth_result_page("failed")
    return _oauth_result_page("complete")


@blueprint.post("/api/account/password-signin")
def password_signin():
    payload = _body()
    username, password = _text(payload, "username", 254), payload.get("password")
    if not username or not isinstance(password, str) or not password or len(password) > 128:
        return jsonify({"error": "Enter your username and password."}), 400
    return jsonify(_service().sign_in_account(username, password))


@blueprint.post("/api/account/logout")
def logout():
    return jsonify(_service().sign_out_account())


@blueprint.get("/api/account/profile-picture")
def profile_picture():
    return _account_api("GET", "/api/v1/account/profile-picture")


@blueprint.put("/api/account/profile-picture")
def update_profile_picture():
    return _account_api(
        "PUT", "/api/v1/account/profile-picture", _profile_picture_upload_body(),
        request.mimetype or "application/octet-stream",
    )


@blueprint.delete("/api/account/profile-picture")
def remove_profile_picture():
    return _account_api("DELETE", "/api/v1/account/profile-picture")


@blueprint.get("/api/account/friends")
def friends():
    return _account_api("GET", "/api/v1/friends")


@blueprint.post("/api/account/friends/requests")
def friend_request():
    payload = _body()
    target = _text(payload, "username", 30).casefold()
    if target:
        profile = _service().account_status().get("account")
        own_username = profile.get("username") if isinstance(profile, dict) else None
        if isinstance(own_username, str) and own_username.strip().casefold() == target:
            raise AccountError("You cannot send a friend request to yourself.", 400)
    return _account_api("POST", "/api/v1/friends/requests", json.dumps(payload).encode("utf-8"))


@blueprint.post("/api/account/friends/requests/<request_id>/<decision>")
def friend_request_decision(request_id: str, decision: str):
    if decision not in {"accept", "decline"}:
        raise AccountError("That account sharing action is not available.", 404)
    return _account_api("POST", f"/api/v1/friends/requests/{_safe_resource(request_id)}/{decision}")


@blueprint.delete("/api/account/friends/requests/<request_id>")
def friend_request_cancel(request_id: str):
    return _account_api("DELETE", f"/api/v1/friends/requests/{_safe_resource(request_id)}")


@blueprint.delete("/api/account/friends/<username>")
def friend_remove(username: str):
    return _account_api("DELETE", f"/api/v1/friends/{quote(username[:30], safe='')}")


@blueprint.get("/api/account/trip-shares/inbox")
def trip_share_inbox():
    return _account_api("GET", "/api/v1/trip-shares/inbox")


@blueprint.get("/api/account/trip-shares/sent")
def trip_share_sent():
    return _account_api("GET", "/api/v1/trip-shares/sent")


@blueprint.post("/api/account/trip-shares/send")
def trip_share_send():
    username = request.headers.get("X-Recipient-Username", "").strip()[:30]
    if not username:
        return jsonify({"error": "Choose a friend's username."}), 400
    return _account_api("POST", "/api/v1/trip-shares/send", _trip_upload_body(), request.mimetype or "application/octet-stream", {"X-Recipient-Username": username})


@blueprint.post("/api/account/trip-shares/uploads")
def trip_upload_start():
    request.max_content_length = 16 * 1024
    return _account_api("POST", "/api/v1/trip-shares/uploads", request.get_data(cache=False))


@blueprint.post("/api/account/trip-shares/uploads/<upload_id>/<int:offset>")
def trip_upload_chunk(upload_id: str, offset: int):
    return _account_api("POST", f"/api/v1/trip-shares/uploads/{_safe_resource(upload_id)}/{offset}", _trip_upload_body(), "application/octet-stream")


@blueprint.post("/api/account/trip-shares/uploads/<upload_id>/complete")
def trip_upload_complete(upload_id: str):
    return _account_api("POST", f"/api/v1/trip-shares/uploads/{_safe_resource(upload_id)}/complete")


@blueprint.delete("/api/account/trip-shares/uploads/<upload_id>")
def trip_upload_cancel(upload_id: str):
    return _account_api("DELETE", f"/api/v1/trip-shares/uploads/{_safe_resource(upload_id)}")


@blueprint.get("/api/account/trip-shares/<share_id>/download")
def trip_share_download(share_id: str):
    stream, size = _service().open_trip_share_download(share_id)
    def chunks():
        with stream:
            while chunk := stream.read(1024 * 1024):
                yield chunk
    response = Response(chunks(), mimetype="application/zip", headers={"Content-Disposition": 'attachment; filename="shared-trip.trip"', "Cache-Control": "private, no-store"})
    if size is not None:
        response.headers["Content-Length"] = size
    response.call_on_close(stream.close)
    return response


@blueprint.delete("/api/account/trip-shares/<share_id>")
def trip_share_delete(share_id: str):
    return _account_api("DELETE", f"/api/v1/trip-shares/{_safe_resource(share_id)}")

