"""Explicit account-authenticated trip transfer endpoints."""

from __future__ import annotations

import re

from flask import Blueprint, Response, current_app, jsonify, request

from ..account_service import AccountError, AccountRemoteError


blueprint = Blueprint("trip_transfers", __name__)


def _service():
    return current_app.extensions["fish.trip_transfers"]


def _body() -> dict:
    payload = request.get_json(silent=True)
    return payload if isinstance(payload, dict) else {}


@blueprint.errorhandler(AccountError)
def transfer_error(exception: AccountError):
    return jsonify({"error": str(exception)}), exception.status


@blueprint.errorhandler(AccountRemoteError)
def transfer_remote_error(exception: AccountRemoteError):
    if exception.status == 0:
        return jsonify({"error": str(exception), "offline": True}), 503
    return jsonify({"error": str(exception)}), exception.status if 400 <= exception.status < 500 else 502


@blueprint.get("/api/trip-transfers/devices")
def devices():
    return jsonify(_service().devices(request.args.get("name", ""), request.args.get("platform", "desktop")))


@blueprint.put("/api/trip-transfers/inventory")
def update_inventory():
    return jsonify(_service().update_inventory(request.args.get("name", ""), request.args.get("platform", "desktop")))


@blueprint.get("/api/trip-transfers/local")
def local_trips():
    return jsonify(_service().local_trips())


@blueprint.post("/api/trip-transfers/send")
def send():
    payload = _body()
    trip_id = payload.get("tripId")
    recipient_ids = payload.get("recipientIds")
    if not isinstance(trip_id, str) or not trip_id or not isinstance(recipient_ids, list):
        return jsonify({"error": "Choose a trip and one or more receiving devices."}), 400
    return jsonify(_service().send_trip(trip_id, recipient_ids))


@blueprint.get("/api/trip-transfers/logbook-changes")
def logbook_changes():
    recipient_ids = request.args.getlist("recipientId")
    return jsonify(_service().logbook_changes(recipient_ids if recipient_ids else None))


@blueprint.post("/api/trip-transfers/logbook-changes/send")
def send_logbook_changes():
    return jsonify(_service().send_logbook_changes(_body().get("recipientIds")))


@blueprint.post("/api/trip-transfers/logbook-changes/<transfer_id>/import")
def receive_logbook_changes(transfer_id: str):
    return jsonify(_service().receive_logbook_changes(transfer_id))


@blueprint.get("/api/trip-transfers/<box>")
def transfers(box: str):
    return jsonify(_service().transfers(box))


@blueprint.get("/api/trip-transfers/<transfer_id>/download")
def download(transfer_id: str):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", transfer_id):
        raise AccountError("That trip transfer is unavailable.", 404)
    stream, size, content_type = _service().open_download(transfer_id)
    def chunks():
        with stream:
            while chunk := stream.read(1024 * 1024):
                yield chunk
    response = Response(chunks(), mimetype=content_type.split(";", 1)[0], headers={
        "Content-Disposition": 'attachment; filename="trip-transfer.trip"',
        "Cache-Control": "private, no-store",
    })
    if size is not None:
        response.headers["Content-Length"] = size
    response.call_on_close(stream.close)
    return response


@blueprint.post("/api/trip-transfers/<transfer_id>/ack")
def acknowledge(transfer_id: str):
    return jsonify(_service().acknowledge(transfer_id))

