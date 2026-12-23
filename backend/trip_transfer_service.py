"""Explicit, account-authenticated one-trip delivery relay client."""

from __future__ import annotations

import hashlib
import json
import os
import secrets
import tempfile
import threading
import uuid
from io import BytesIO
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from .account_service import AccountError, AccountRemoteError, USER_AGENT, urllib_transport
from .shared_trip_archive import create_shared_archive
from .trip_transfer_identity import trip_transfer_identity
from .logbook_updates import LOGBOOK_UPDATE_ID, MAX_LOGBOOK_UPDATE_BYTES, merge_updates, plan_updates, update_inventory


class TripTransferService:
    def __init__(self, data_dir: Path, storage, accounts, server_url: str):
        self.directory = Path(data_dir) / "trip-transfers"
        self.storage = storage
        self.accounts = accounts
        self.server_url = server_url.rstrip("/")
        self._lock = threading.RLock()

    @staticmethod
    def _json(content: bytes, description: str) -> dict:
        try:
            result = json.loads(content or b"{}")
        except (ValueError, UnicodeDecodeError) as error:
            raise AccountRemoteError(502, f"The transfer service sent an unreadable {description}.") from error
        if not isinstance(result, dict):
            raise AccountRemoteError(502, f"The transfer service sent an unreadable {description}.")
        return result

    def _identity_path(self, account_id: str) -> Path:
        import hashlib
        safe = hashlib.sha256(account_id.encode("utf-8", "surrogatepass")).hexdigest()
        return self.directory / f"{safe}.json"

    def _identity(self, profile: dict, *, create: bool = True) -> dict:
        account_id = profile.get("accountId") if isinstance(profile, dict) else None
        if not isinstance(account_id, str) or not account_id:
            raise AccountError("The account service did not identify this account.", 502)
        path = self._identity_path(account_id)
        with self._lock:
            try:
                saved = json.loads(path.read_text(encoding="utf-8"))
            except FileNotFoundError:
                saved = None
            except (OSError, ValueError) as error:
                raise AccountError("This installation's trip-transfer identity cannot be read.", 409) from error
            if saved is not None and (not isinstance(saved, dict) or saved.get("accountId") != account_id or not isinstance(saved.get("secret"), str)):
                raise AccountError("This installation's trip-transfer identity cannot be read.", 409)
            if saved is None:
                if not create:
                    return {"accountId": account_id, "deviceId": "", "secret": ""}
                saved = {"accountId": account_id, "deviceId": "", "secret": secrets.token_urlsafe(32)}
                self._write_identity(path, saved)
            return saved

    def _api(self, method: str, path: str, *, profile: dict, json_body: dict | None = None,
             body: bytes | None = None, content_type: str = "application/json", identity: dict | None = None):
        if not path.startswith("/") or "\r" in path or "\n" in path:
            raise AccountError("That trip-transfer request is not supported.", 400)
        local_identity = identity or self._identity(profile)
        headers = {
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
            "X-Transfer-Device": local_identity["secret"],
        }
        token = self.accounts._read_token()
        if not token:
            raise AccountError("Sign in to your Great Lakes Trolling account first.", 401)
        headers["Authorization"] = f"Bearer {token}"
        if json_body is not None:
            body = json.dumps(json_body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            headers["Content-Type"] = "application/json"
        elif body is not None:
            headers["Content-Type"] = content_type
        try:
            status, response_headers, content = self.accounts.transport(
                method, f"{self.server_url}/api/v1/trip-transfers{path}", headers, body
            )
        except (AccountRemoteError, AccountError):
            raise
        except Exception as error:
            raise AccountRemoteError(0, "Could not reach the trip-transfer service. Check the internet connection and try again.") from error
        if status >= 400:
            result = self._json(content, "error")
            raise AccountRemoteError(status, str(result.get("error") or f"The transfer service returned HTTP {status}."), result)
        return status, response_headers, content

    def _ensure_device(self, profile: dict, name: str = "", platform: str = "desktop") -> dict:
        identity = self._identity(profile)
        if identity.get("deviceId") and not str(name or "").strip():
            return identity
        device_name = str(name or "Desktop").strip()[:80] or "Desktop"
        platform = str(platform or "desktop").strip()[:32] or "desktop"
        if identity.get("deviceId") and identity.get("name") == device_name and identity.get("platform") == platform:
            return identity
        _status, _headers, content = self._api("POST", "/devices", profile=profile, identity=identity,
                                                json_body={"name": device_name, "platform": platform})
        response = self._json(content, "device response")
        device_id = response.get("deviceId")
        if not isinstance(device_id, str) or not device_id:
            raise AccountRemoteError(502, "The transfer service did not return a device ID.")
        identity["deviceId"] = device_id
        identity["name"] = device_name
        identity["platform"] = platform
        self._write_identity(self._identity_path(identity["accountId"]), identity)
        return identity

    def _request_id(self, identity: dict, trip_identity: dict, recipients: list[str]) -> tuple[Path, str, dict]:
        path = self._identity_path(identity["accountId"]).with_suffix(".requests.json")
        key_text = json.dumps([trip_identity["id"], trip_identity["version"], sorted(recipients)], separators=(",", ":"))
        key = hashlib.sha256(key_text.encode("utf-8")).hexdigest()
        try:
            values = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            values = {}
        except (OSError, ValueError) as error:
            raise AccountError("Pending trip transfers cannot be read. Try again before sending.", 507) from error
        if not isinstance(values, dict):
            raise AccountError("Pending trip transfers cannot be read. Try again before sending.", 507)
        if not isinstance(values.get(key), str):
            values[key] = str(uuid.uuid4())
            self._write_identity(path, values)
        return path, key, values

    def _write_identity(self, path: Path, value: dict) -> None:
        from .account_service import _atomic_write
        _atomic_write(path, json.dumps(value, separators=(",", ":")).encode("utf-8"))

    def _pending_archive_path(self, request_id: str) -> Path:
        if not request_id or any(character not in "0123456789abcdef-" for character in request_id.lower()):
            raise AccountError("The pending trip transfer ID is invalid.", 507)
        return self.directory / "pending" / f"{request_id}.trip"

    def _make_pending_archive(self, path: Path, document: dict, trip_id: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(f".{path.name}.{secrets.token_hex(8)}.tmp")
        try:
            with tempfile.TemporaryFile() as archive:
                media = self.storage.media
                create_shared_archive(document, trip_id, lambda category, filename: media.shared_archive_item(category, filename, prefer_path=True), output=archive)
                archive.seek(0)
                with temporary.open("xb") as target:
                    while chunk := archive.read(1024 * 1024):
                        target.write(chunk)
                    target.flush()
                    os.fsync(target.fileno())
            os.replace(temporary, path)
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise

    def _profile(self) -> dict:
        status = self.accounts.account_status()
        profile = status.get("account") if status.get("signedIn") else None
        if not isinstance(profile, dict):
            raise AccountError("Sign in to your Great Lakes Trolling account first.", 401)
        return profile

    def devices(self, name: str = "", platform: str = "desktop") -> dict:
        profile = self._profile()
        identity = self._ensure_device(profile, name, platform)
        _status, _headers, content = self._api("GET", "/devices", profile=profile, identity=identity)
        result = self._json(content, "device list")
        if result.get("deviceId") != identity.get("deviceId") or not isinstance(result.get("devices"), list):
            raise AccountRemoteError(502, "The transfer service sent an unreadable device list.")
        return result

    def update_inventory(self, name: str = "", platform: str = "desktop") -> dict:
        profile = self._profile()
        identity = self._ensure_device(profile, name, platform)
        document = self.storage.logbook.read().document
        trips = [*self._relay_inventory(document), *update_inventory(document)]
        _status, _headers, content = self._api("PUT", "/inventory", profile=profile, identity=identity,
                                               json_body={"trips": trips})
        return {**self._json(content, "inventory response"), "deviceId": identity["deviceId"], "localInventory": self.local_inventory(document)}

    @staticmethod
    def _relay_inventory(document: dict) -> list[dict]:
        by_origin: dict[str, dict] = {}
        for trip in document.get("trips", []):
            if not isinstance(trip, dict):
                continue
            identity = trip_transfer_identity(trip)
            existing = by_origin.get(identity["id"])
            if existing is None:
                by_origin[identity["id"]] = identity
            elif existing["version"] != identity["version"]:
                existing["version"] = "multiple-versions"
        return list(by_origin.values())

    @staticmethod
    def local_inventory(document: dict) -> dict:
        return {"trips": [{"localId": trip.get("id"), **trip_transfer_identity(trip),
                           "title": str(trip.get("title") or ""), "date": str(trip.get("date") or "")}
                          for trip in document.get("trips", []) if isinstance(trip, dict)]}

    def local_trips(self) -> dict:
        return self.local_inventory(self.storage.logbook.read().document)

    def logbook_changes(self, recipient_ids=None) -> dict:
        plans = self._logbook_plans(recipient_ids)
        result = {"counts": {device_id: len(payload["entries"]) for device_id, _, payload in plans}}
        if recipient_ids is not None:
            def preview(entry):
                value = entry.get("value")
                label = next((value[key] for key in ("name", "title", "label", "value")
                              if isinstance(value, dict) and isinstance(value.get(key), str) and value[key].strip()), None)
                if label is None and isinstance(value, str) and value.strip():
                    label = value
                return {"scope": entry["scope"], "key": entry["key"], "base": entry["base"], "label": label or entry["key"]}

            result["changes"] = {device_id: [preview(entry) for entry in payload["entries"]]
                                  for device_id, _, payload in plans}
        return result

    def _logbook_plans(self, recipient_ids=None):
        devices = self.devices()
        if not devices.get("logbookUpdates"):
            return []
        recipients = recipient_ids if recipient_ids is not None else [
            device["id"] for device in devices["devices"] if device["id"] != devices["deviceId"]
        ]
        return list(plan_updates(self.storage.logbook.read().document, devices["devices"], recipients,
                                 self.transfers("sent").get("transfers", [])))

    def send_logbook_changes(self, recipient_ids: list[str]) -> dict:
        if not isinstance(recipient_ids, list) or not recipient_ids or len(recipient_ids) > 50 or any(
            not isinstance(item, str) or not item or len(item) > 100 for item in recipient_ids
        ):
            raise AccountError("Choose one or more devices to receive logbook updates.", 400)
        with self._lock:
            profile = self._profile()
            identity = self._ensure_device(profile)
            count = 0
            for device_id, version, payload in self._logbook_plans(recipient_ids):
                content = json.dumps(payload, ensure_ascii=True, separators=(",", ":")).encode("utf-8")
                if len(content) > MAX_LOGBOOK_UPDATE_BYTES:
                    raise AccountError("Logbook updates must be 8 MB or smaller.", 413)
                pending_path, request_key, pending = self._request_id(identity, {"id": LOGBOOK_UPDATE_ID, "version": version}, [device_id])
                request_id = pending[request_key]
                archive_path = self._pending_archive_path(request_id)
                if not archive_path.exists():
                    archive_path.parent.mkdir(parents=True, exist_ok=True)
                    temporary = archive_path.with_suffix(".tmp")
                    temporary.write_bytes(content)
                    os.replace(temporary, archive_path)
                self._upload_pending(profile, identity, pending_path, request_key, pending, archive_path,
                                     {"id": LOGBOOK_UPDATE_ID, "version": version}, [device_id])
                count += len(payload["entries"])
            return {"count": count}

    def receive_logbook_changes(self, transfer_id: str) -> dict:
        transfer = self.transfer_metadata(transfer_id)
        if transfer.get("tripId") != LOGBOOK_UPDATE_ID:
            raise AccountError("This transfer does not contain logbook updates.", 400)
        with self.storage.logbook.serialize_writes():
            snapshot = self.storage.logbook.read()
            receipts = snapshot.document.get("settings", {}).get("logbookUpdateReceipts")
            duplicate = isinstance(receipts, list) and transfer_id in receipts
        if duplicate:
            self.acknowledge(transfer_id)
            return {"applied": 0, "conflicts": 0}
        stream, size, _ = self.open_download(transfer_id)
        with stream:
            if size is not None and int(size) > MAX_LOGBOOK_UPDATE_BYTES:
                raise AccountError("Logbook updates must be 8 MB or smaller.", 413)
            content = stream.read(MAX_LOGBOOK_UPDATE_BYTES + 1)
        if len(content) > MAX_LOGBOOK_UPDATE_BYTES:
            raise AccountError("Logbook updates must be 8 MB or smaller.", 413)
        try:
            payload = json.loads(content)
        except (ValueError, RecursionError) as error:
            raise AccountError("Could not read the logbook updates.", 400) from error
        with self.storage.logbook.serialize_writes():
            snapshot = self.storage.logbook.read()
            merged, applied, conflicts = merge_updates(snapshot.document, payload, transfer_id)
            if merged is not snapshot.document:
                self.storage.logbook.write(merged, snapshot.revision)
        self.acknowledge(transfer_id)
        return {"applied": applied, "conflicts": conflicts}

    def send_trip(self, trip_id: str, recipient_ids: list[str]) -> dict:
        profile = self._profile()
        identity = self._ensure_device(profile)
        if not isinstance(recipient_ids, list) or not recipient_ids or len(recipient_ids) > 100 or any(not isinstance(item, str) or not item or len(item) > 100 for item in recipient_ids):
            raise AccountError("Choose one or more devices to receive this trip.", 400)
        recipient_ids = sorted(set(recipient_ids))
        document = self.storage.logbook.read().document
        trip = next((item for item in document.get("trips", []) if str(item.get("id") or "") == str(trip_id)), None)
        if not trip:
            raise AccountError("The selected trip is no longer available.", 404)
        trip_identity = trip_transfer_identity(trip)
        pending_path, request_key, pending = self._request_id(identity, trip_identity, recipient_ids)
        request_id = pending[request_key]
        archive_path = self._pending_archive_path(request_id)
        if not archive_path.exists():
            self._make_pending_archive(archive_path, document, trip_id)
        return self._upload_pending(profile, identity, pending_path, request_key, pending, archive_path, trip_identity, recipient_ids)

    def _upload_pending(self, profile, identity, pending_path, request_key, pending, archive_path, trip_identity, recipient_ids):
        request_id = pending[request_key]
        archive = archive_path.open("rb")
        try:
            byte_size = archive_path.stat().st_size
            _status, _headers, content = self._api(
                "POST", "/uploads", profile=profile, identity=identity,
                json_body={"requestId": request_id, "tripId": trip_identity["id"], "version": trip_identity["version"],
                           "recipientIds": recipient_ids, "byteSize": byte_size},
            )
            upload = self._json(content, "upload response")
            upload_id = upload.get("uploadId")
            chunk_size = upload.get("maxChunkBytes")
            received = upload.get("receivedBytes", 0)
            if isinstance(upload.get("transfer"), dict):
                archive.close()
                pending.pop(request_key, None)
                self._write_identity(pending_path, pending)
                archive_path.unlink(missing_ok=True)
                return upload["transfer"]
            if not isinstance(upload_id, str) or not upload_id or type(chunk_size) is not int or chunk_size < 1 or type(received) is not int or received < 0 or received > byte_size:
                raise AccountRemoteError(502, "The transfer service sent an unreadable upload response.")
            archive.seek(received)
            offset = received
            while offset < byte_size:
                chunk = archive.read(min(chunk_size, byte_size - offset))
                if not chunk:
                    raise AccountRemoteError(502, "The trip archive could not be read completely.")
                _status, _headers, chunk_content = self._api(
                    "POST", f"/uploads/{upload_id}/{offset}", profile=profile, identity=identity,
                    body=chunk, content_type="application/octet-stream",
                )
                progress = self._json(chunk_content, "upload progress")
                next_offset = progress.get("receivedBytes")
                if type(next_offset) is not int or next_offset <= offset or next_offset > byte_size:
                    raise AccountRemoteError(502, "The transfer service returned invalid upload progress.")
                offset = next_offset
            _status, _headers, complete = self._api("POST", f"/uploads/{upload_id}/complete", profile=profile, identity=identity, json_body={})
            result = self._json(complete, "completed transfer")
            archive.close()
            pending.pop(request_key, None)
            self._write_identity(pending_path, pending)
            archive_path.unlink(missing_ok=True)
            return result
        finally:
            archive.close()

    def transfers(self, box: str) -> dict:
        if box not in {"inbox", "sent"}:
            raise AccountError("That trip-transfer list is not available.", 404)
        profile = self._profile()
        identity = self._ensure_device(profile)
        _status, _headers, content = self._api("GET", f"/{box}", profile=profile, identity=identity)
        result = self._json(content, "trip-transfer list")
        if not isinstance(result.get("transfers"), list):
            raise AccountRemoteError(502, "The transfer service sent an unreadable trip-transfer list.")
        return result

    def transfer_metadata(self, transfer_id: str) -> dict:
        result = self.transfers("inbox")
        transfer = next((item for item in result["transfers"] if isinstance(item, dict) and item.get("id") == transfer_id), None)
        if transfer is None:
            raise AccountError("That incoming trip transfer is no longer available.", 404)
        return transfer

    def open_download(self, transfer_id: str):
        import re
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", transfer_id):
            raise AccountError("That trip transfer is unavailable.", 404)
        profile = self._profile()
        identity = self._ensure_device(profile)
        token = self.accounts._read_token()
        headers = {"User-Agent": USER_AGENT, "Authorization": f"Bearer {token}", "Accept": "application/zip",
                   "X-Transfer-Device": identity["secret"]}
        url = f"{self.server_url}/api/v1/trip-transfers/{transfer_id}/download"
        if self.accounts.transport is urllib_transport:
            try:
                response = urlopen(Request(url, headers=headers), timeout=120)
                return response, response.headers.get("Content-Length"), response.headers.get("Content-Type", "application/zip")
            except HTTPError as error:
                with error:
                    result = self._json(error.read(), "error")
                    raise AccountRemoteError(error.code, str(result.get("error") or "That trip transfer is unavailable."), result) from error
            except OSError as error:
                raise AccountRemoteError(0, "Could not reach the trip-transfer service. Check the internet connection and try again.") from error
        try:
            status, response_headers, content = self.accounts.transport("GET", url, headers, None)
        except AccountRemoteError:
            raise
        except Exception as error:
            raise AccountRemoteError(0, "Could not reach the trip-transfer service. Check the internet connection and try again.") from error
        if status >= 400:
            result = self._json(content, "error")
            raise AccountRemoteError(status, str(result.get("error") or "That trip transfer is unavailable."), result)
        return BytesIO(content), response_headers.get("content-length", str(len(content))), response_headers.get("content-type", "application/zip")

    def download(self, transfer_id: str):
        stream, _size, content_type = self.open_download(transfer_id)
        with stream:
            content = stream.read()
        return content, content_type

    def acknowledge(self, transfer_id: str) -> dict:
        import re
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", transfer_id):
            raise AccountError("That trip transfer is unavailable.", 404)
        profile = self._profile()
        identity = self._ensure_device(profile)
        _status, _headers, content = self._api("POST", f"/{transfer_id}/ack", profile=profile, identity=identity, json_body={})
        return self._json(content, "receipt response")

