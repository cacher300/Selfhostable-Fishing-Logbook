"""Logbook document, record changes, archives, and Shared Trip ZIPs."""

from __future__ import annotations

import json
import re
from copy import deepcopy
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory, TemporaryFile
from zipfile import ZipFile

from flask import Blueprint, Response, current_app, jsonify, request, send_file
from werkzeug.utils import secure_filename

from ..archive_service import ArchiveImportError, read_import_bundle, write_archive
from ..cloud_storage import CloudStorageError
from ..logbook_store import LogbookStorageError, validate_logbook
from ..media_service import referenced_uploads, scrub_private_photo_metadata
from ..shared_trip_archive import (
    ArchiveMedia,
    SharedTripArchive,
    SharedTripArchiveError,
    archive_preview,
    create_shared_archive,
    merge_shared_archive,
    read_shared_archive,
    validate_shared_trip_document,
)
from ..storage import MediaRequestError, RevisionConflict, Storage
from ..storage.local import parse_revision_tag
from ..account_service import AccountError, AccountRemoteError
from ..trip_transfer_identity import record_trip_transfer, trip_transfer_identity
from . import app_config, read_document, storage


blueprint = Blueprint("logbook", __name__)


def _duplicate_transfer_trip(trips: list, incoming_identity: dict[str, str], delivery_id: str) -> dict | None:
    for trip in trips:
        receipt = trip.get("tripTransfer")
        if isinstance(receipt, dict):
            delivery_ids = receipt.get("deliveryIds")
            if receipt.get("deliveryId") == delivery_id or (
                isinstance(delivery_ids, list) and delivery_id in delivery_ids
            ):
                return trip
        if trip_transfer_identity(trip) == incoming_identity:
            return trip
    return None


def _with_revision(response: Response, revision: str) -> Response:
    if revision:
        response.headers["ETag"] = revision
    return response


@blueprint.get("/api/logbook")
def get_logbook() -> Response:
    snapshot = storage().logbook.read()
    return _with_revision(jsonify(snapshot.document), snapshot.revision)


@blueprint.put("/api/logbook")
def update_logbook() -> tuple[Response, int] | Response:
    payload = request.get_json(silent=True)
    is_valid, error = validate_logbook(payload)
    if not is_valid:
        return jsonify({"error": error}), 400
    stores = storage()
    expected = parse_revision_tag(request.headers.get("If-Match"))
    with stores.logbook.serialize_writes():
        return _save_logbook_document(stores, payload, expected)


def _save_logbook_document(stores: Storage, payload: dict, expected: int | None) -> tuple[Response, int] | Response:
    store = stores.logbook
    # A normal save must never replace an unreadable database with the
    # browser's fallback state. Archive import is the explicit recovery path
    # and is allowed to replace the stored document.
    try:
        snapshot = store.read()
    except LogbookStorageError:
        return jsonify({
            "error": "The stored logbook database is unavailable. Restore a valid archive before saving changes.",
            "databaseUnavailable": True,
        }), 503
    if expected is not None and expected != parse_revision_tag(snapshot.revision):
        raise RevisionConflict(snapshot.revision)
    previous = snapshot.document
    removed = {item["id"] for item in previous["trips"]} - {item["id"] for item in payload["trips"]}
    markers = payload.get("deletedTripIds", [])
    if not isinstance(markers, list) or not all(isinstance(item, str) for item in markers):
        return jsonify({"error": "Invalid trip deletion records."}), 400
    if len(removed) > 1 or removed != set(markers) - set(previous.get("deletedTripIds", [])):
        return jsonify({"error": "Save stopped. Use Delete trip to remove a trip."}), 409
    queue_references = {filename for category, filename in referenced_uploads(payload) if category == "queue"}
    if queue_references:
        previous_queue = {filename for category, filename in referenced_uploads(previous) if category == "queue"}
        added_queue = queue_references - previous_queue
        if any(not stores.media.queue_item_exists(filename) for filename in added_queue):
            return jsonify({"error": "A queued file is no longer available. Reload before saving."}), 409
    revision = store.write_validated(payload, snapshot.revision)
    return _with_revision(jsonify({"ok": True}), revision)


@blueprint.get("/api/archive")
def export_archive() -> tuple[Response, int] | Response:
    """Download the canonical logbook and uploaded media as a portable archive."""
    stores = storage()
    if not stores.logbook.exists():
        return jsonify({"error": "The local SQLite database does not exist yet."}), 404
    document = stores.logbook.read().document
    data_dir = app_config().data_dir
    data_dir.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(prefix="logbook-export-", suffix=".zip", dir=data_dir, delete=False) as temporary:
        archive_path = Path(temporary.name)
    try:
        write_archive(archive_path, document, stores.media)
    except Exception:
        archive_path.unlink(missing_ok=True)
        raise

    def chunks():
        try:
            with archive_path.open("rb") as stream:
                while block := stream.read(1024 * 1024):
                    yield block
        finally:
            archive_path.unlink(missing_ok=True)

    return Response(
        chunks(),
        mimetype="application/zip",
        headers={
            "Content-Disposition": "attachment; filename=fishing-logbook-archive.logbook",
            "Content-Length": str(archive_path.stat().st_size),
        },
    )


@blueprint.post("/api/archive")
def import_archive() -> tuple[Response, int] | Response:
    upload = request.files.get("archive")
    if upload is None:
        return jsonify({"error": "Choose an archive file."}), 400
    stores = storage()
    try:
        with ZipFile(upload.stream) as bundle:
            payload, names = read_import_bundle(bundle)
            payload.pop("deletedTripIds", None)
            with stores.logbook.serialize_writes():
                stores.media.import_archive(bundle, names, lambda: stores.logbook.install(payload))
    except (ArchiveImportError, MediaRequestError) as error:
        return jsonify({"error": str(error)}), 400
    except CloudStorageError:
        raise
    except Exception:
        current_app.logger.exception("Archive import failed")
        return jsonify({"error": "Could not read the archive."}), 400
    return jsonify({"ok": True})


@blueprint.get("/api/trips/<trip_id>/shared-archive")
def export_shared_trip_archive(trip_id: str) -> tuple[Response, int] | Response:
    archive = TemporaryFile()
    try:
        document = read_document()
        media = storage().media
        create_shared_archive(document, trip_id, lambda category, filename: media.shared_archive_item(
            category, filename, prefer_path=True,
        ), output=archive)
        trip = next((item for item in document.get("trips", []) if str(item.get("id") or "") == trip_id), None)
        title = secure_filename(str((trip or {}).get("title") or "trip")) or "trip"
        date = secure_filename(str((trip or {}).get("date") or ""))
        suffix = f"-{date}" if date else ""
        response = send_file(archive, mimetype="application/zip", as_attachment=True,
                             download_name=f"shared-trip{suffix}-{title}.trip", conditional=False)
        response.headers["Content-Disposition"] = f'attachment; filename="shared-trip{suffix}-{title}.trip"'
        response.content_length = archive.seek(0, 2)
        archive.seek(0)
        return response
    except SharedTripArchiveError as error:
        archive.close()
        return jsonify({"error": str(error)}), 400
    except BaseException:
        archive.close()
        raise


def _read_shared_trip_request(*, include_media: bool, staging_dir: Path | None = None) -> SharedTripArchive:
    upload = request.files.get("archive")
    share_id = request.form.get("shareId", "")
    transfer_id = request.form.get("transferId", "")
    if upload is not None and not share_id:
        return read_shared_archive(upload.stream, include_media=include_media, staging_dir=staging_dir)
    if transfer_id:
        if upload is not None or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", transfer_id):
            raise SharedTripArchiveError("Choose a valid incoming trip transfer.")
        transfers = current_app.extensions["fish.trip_transfers"]
        stream, content_length, _content_type = transfers.open_download(transfer_id)
        with stream, TemporaryFile() as archive:
            received = 0
            while chunk := stream.read(1024 * 1024):
                received += len(chunk)
                if received >= 10_000_000_000:
                    raise SharedTripArchiveError("Trip transfer archives must be smaller than 10 GB.")
                archive.write(chunk)
            if content_length is not None and int(content_length) != received:
                raise SharedTripArchiveError("The incoming trip download is incomplete.")
            archive.seek(0)
            return read_shared_archive(archive, include_media=include_media, staging_dir=staging_dir)
    if upload is not None or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", share_id):
        raise SharedTripArchiveError("Choose a shared .trip file or a trip from your inbox.")

    service = current_app.extensions["fish.account"]
    path = f"/api/v1/trip-shares/{share_id}"
    if not include_media:
        try:
            _, _, content = service.account_api_request("GET", f"{path}/preview")
        except AccountRemoteError as error:
            if error.status not in {404, 405}:
                raise
            raise AccountError("This account server requires the .trip file for review.", 501) from error
        else:
            try:
                payload = json.loads(content)
            except (ValueError, UnicodeDecodeError) as error:
                raise AccountRemoteError(502, "The account service sent an unreadable trip preview.") from error
            document = payload.get("logbook") if isinstance(payload, dict) else None
            return SharedTripArchive(validate_shared_trip_document(document), {})
    stream, size = service.open_trip_share_download(share_id)
    with stream, TemporaryFile() as archive:
        received = 0
        while chunk := stream.read(1024 * 1024):
            received += len(chunk)
            if received >= 10_000_000_000:
                raise SharedTripArchiveError("Shared trip archives must be smaller than 10 GB.")
            archive.write(chunk)
        if size is not None and int(size) != received:
            raise SharedTripArchiveError("The shared trip download is incomplete.")
        return read_shared_archive(archive, staging_dir=staging_dir)


@blueprint.post("/api/shared-trip-archive/preview")
def preview_shared_trip_archive() -> tuple[Response, int] | Response:
    try:
        archive = _read_shared_trip_request(include_media=False)
        return jsonify(archive_preview(archive, read_document()))
    except SharedTripArchiveError as error:
        return jsonify({"error": str(error)}), 400
    except (AccountError, AccountRemoteError) as error:
        return jsonify({"error": str(error)}), error.status or 503


@blueprint.post("/api/shared-trip-archive/import")
def import_shared_trip_archive() -> tuple[Response, int] | Response:
    with TemporaryDirectory(prefix="shared-trip-") as staging:
        return _import_shared_trip_archive(Path(staging))


def _import_shared_trip_archive(staging_dir: Path) -> tuple[Response, int] | Response:
    stores = storage()
    transfer_id = request.form.get("transferId", "")
    transfer = None
    try:
        entity_mappings = json.loads(request.form.get("entityMappings", request.form.get("personMappings", "{}")))
        if not isinstance(entity_mappings, dict) or any(
            not isinstance(key, str) or not isinstance(value, str) for key, value in entity_mappings.items()
        ):
            raise SharedTripArchiveError("Shared item matches must be valid selections.")
        action = str(request.form.get("duplicateAction") or "")
        replacement_trip_id = str(request.form.get("replacementTripId") or "")
        if transfer_id:
            transfer = current_app.extensions["fish.trip_transfers"].transfer_metadata(transfer_id)
            if not isinstance(transfer.get("tripId"), str) or not transfer["tripId"] or not isinstance(transfer.get("version"), str) or not transfer["version"]:
                raise AccountRemoteError(502, "The transfer service sent invalid trip identity metadata.")

        if transfer is not None:
            incoming_identity = {"id": transfer["tripId"], "version": transfer["version"]}
            # A duplicate acknowledgement must be serialized with local writes.
            # Otherwise another request could remove or replace the matching trip
            # after this read but before the relay marks its delivery complete.
            with stores.logbook.serialize_writes():
                snapshot = stores.logbook.read()
                duplicate = _duplicate_transfer_trip(snapshot.document.get("trips", []), incoming_identity, transfer_id)
                if duplicate is not None:
                    try:
                        current_app.extensions["fish.trip_transfers"].acknowledge(transfer_id)
                        receipt_pending = False
                    except (AccountError, AccountRemoteError):
                        receipt_pending = True
                    return jsonify({"ok": True, "duplicate": True, "tripId": duplicate["id"], "receiptPending": receipt_pending})
        else:
            snapshot = stores.logbook.read()

        archive = _read_shared_trip_request(include_media=True, staging_dir=staging_dir)
        merged, discarded_media, trip_id = merge_shared_archive(
            archive,
            deepcopy(snapshot.document),
            entity_mappings,
            action,
            replacement_trip_id,
        )
        if action == "keep-local":
            return jsonify({"ok": True, "cancelled": True})
        if transfer is not None:
            imported = next((trip for trip in merged.get("trips", []) if trip.get("id") == trip_id), None)
            if imported is None:
                raise SharedTripArchiveError("The imported trip could not be found after matching.")
            record_trip_transfer(imported, origin_id=transfer["tripId"], version=transfer["version"], delivery_id=transfer_id)
        prepared = [
            ArchiveMedia(item.category, item.filename, item.content, scrub_private_photo_metadata(dict(item.metadata), merged), item.preview)
            for item in archive.media.values()
        ]
        expected_revision = request.headers.get("If-Match") or snapshot.revision
        with stores.logbook.serialize_writes():
            latest = stores.logbook.read()
            if latest.revision != expected_revision:
                raise RevisionConflict(latest.revision)
            if transfer is not None:
                incoming_identity = {"id": transfer["tripId"], "version": transfer["version"]}
                duplicate = _duplicate_transfer_trip(latest.document.get("trips", []), incoming_identity, transfer_id)
                if duplicate is not None:
                    try:
                        current_app.extensions["fish.trip_transfers"].acknowledge(transfer_id)
                        receipt_pending = False
                    except (AccountError, AccountRemoteError):
                        receipt_pending = True
                    return jsonify({"ok": True, "duplicate": True, "tripId": duplicate["id"], "receiptPending": receipt_pending})
            revision = stores.media.import_shared_media(
                prepared,
                lambda: stores.logbook.write(merged, expected_revision),
            )
        receipt_pending = False
        if transfer is not None:
            try:
                current_app.extensions["fish.trip_transfers"].acknowledge(transfer_id)
            except (AccountError, AccountRemoteError):
                receipt_pending = True
        response = jsonify({"ok": True, "tripId": trip_id, "discardedMedia": discarded_media,
                            **({"receiptPending": receipt_pending} if transfer is not None else {})})
        return _with_revision(response, revision)
    except SharedTripArchiveError as error:
        return jsonify({"error": str(error)}), 400
    except (AccountError, AccountRemoteError) as error:
        return jsonify({"error": str(error)}), error.status or 503
    except (TypeError, ValueError, json.JSONDecodeError):
        return jsonify({"error": "Shared trip import selections are invalid."}), 400
