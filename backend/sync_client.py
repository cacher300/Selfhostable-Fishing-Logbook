"""HTTP client for the Great Lakes Trolling logbook sync API (``/api/v1/sync``).

The transport is injectable so tests can talk to an in-memory service; the
default uses :mod:`urllib` like the other outbound requests in this backend.
"""

from __future__ import annotations

import gzip
import json
import uuid
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen


API_PREFIX = "/api/v1/sync"
USER_AGENT = "FishingLogbook/1.0 (+logbook-sync; desktop)"
REQUEST_TIMEOUT_SECONDS = 120

Transport = Callable[[str, str, dict[str, str], "bytes | None"], "tuple[int, dict[str, str], bytes]"]


class SyncRemoteError(RuntimeError):
    """The sync service refused a request or could not be reached (``status`` 0)."""

    def __init__(self, status: int, message: str, payload: dict | None = None):
        super().__init__(message)
        self.status = status
        self.payload = payload or {}


class StaleRevision(SyncRemoteError):
    """Another device uploaded a newer revision first."""

    def __init__(self, message: str, revision: int):
        super().__init__(412, message, {"revision": revision})
        self.revision = revision


def json_bytes(value: Any) -> bytes:
    """Compact UTF-8 JSON. Text with a lone surrogate (valid JSON, but not UTF-8) stays escaped."""
    try:
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    except UnicodeEncodeError:
        return json.dumps(value, separators=(",", ":"), allow_nan=False).encode("ascii")


def urllib_transport(method: str, url: str, headers: dict[str, str], body: bytes | None) -> tuple[int, dict[str, str], bytes]:
    request = Request(url, data=body, headers=headers, method=method)
    try:
        with urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            return response.status, {key.lower(): value for key, value in response.headers.items()}, response.read()
    except HTTPError as error:
        with error:
            return error.code, {key.lower(): value for key, value in (error.headers or {}).items()}, error.read()
    except (URLError, TimeoutError, OSError) as error:
        raise SyncRemoteError(
            0,
            "Could not reach the Great Lakes Trolling sync service. Check the internet connection and try again.",
        ) from error


def _multipart(fields: dict[str, str], files: dict[str, tuple[str, bytes]]) -> tuple[str, bytes]:
    boundary = f"----fishing-logbook-{uuid.uuid4().hex}"
    parts: list[bytes] = []
    for name, value in fields.items():
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n'
            "Content-Type: text/plain; charset=utf-8\r\n\r\n".encode("utf-8")
            + value.encode("utf-8")
            + b"\r\n"
        )
    for name, (filename, content) in files.items():
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'
            "Content-Type: application/octet-stream\r\n\r\n".encode("utf-8")
            + content
            + b"\r\n"
        )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    return f"multipart/form-data; boundary={boundary}", b"".join(parts)


class SyncClient:
    def __init__(self, server_url: str, token: str = "", transport: Transport = urllib_transport):
        self.server_url = server_url.rstrip("/")
        self.token = token
        self.transport = transport

    def _call(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        body: bytes | None = None,
        headers: dict[str, str] | None = None,
        ok: tuple[int, ...] = (200,),
    ) -> tuple[int, dict[str, str], bytes]:
        request_headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
        if self.token:
            request_headers["Authorization"] = f"Bearer {self.token}"
        if json_body is not None:
            body = json.dumps(json_body).encode("utf-8")
            request_headers["Content-Type"] = "application/json"
        request_headers.update(headers or {})
        status, response_headers, content = self.transport(method, f"{self.server_url}{API_PREFIX}{path}", request_headers, body)
        if status in ok:
            return status, response_headers, content
        try:
            payload = json.loads(content or b"{}")
        except ValueError:
            payload = {}
        if not isinstance(payload, dict):
            payload = {}
        message = str(payload.get("error") or f"The sync service returned HTTP {status}.")
        if status == 412 and isinstance(payload.get("revision"), int):
            raise StaleRevision(message, payload["revision"])
        raise SyncRemoteError(status, message, payload)

    def _json(self, method: str, path: str, **kwargs: Any) -> dict:
        _, _, content = self._call(method, path, **kwargs)
        try:
            payload = json.loads(content)
        except ValueError as error:
            raise SyncRemoteError(502, "The sync service sent an unreadable response.") from error
        if not isinstance(payload, dict):
            raise SyncRemoteError(502, "The sync service sent an unreadable response.")
        return payload

    # Devices ----------------------------------------------------------------------

    def create_vault(self, device_name: str, platform: str = "desktop") -> dict:
        return self._json("POST", "/vaults", json_body={"deviceName": device_name, "platform": platform}, ok=(201,))

    def claim_pairing(self, code: str, device_name: str, platform: str = "desktop") -> dict:
        return self._json(
            "POST", "/pairings/claim", json_body={"code": code, "deviceName": device_name, "platform": platform}, ok=(201,)
        )

    def create_account_vault(self, device_name: str, platform: str = "desktop") -> dict:
        return self._json(
            "POST", "/accounts/vaults", json_body={"deviceName": device_name, "platform": platform}, ok=(201,)
        )

    def connect_account_device(self, device_name: str, platform: str = "desktop") -> dict:
        return self._json(
            "POST", "/accounts/devices", json_body={"deviceName": device_name, "platform": platform}, ok=(201,)
        )

    def claim_account_pairing(self, code: str, device_name: str, platform: str = "desktop") -> dict:
        return self._json(
            "POST", "/accounts/pairings/claim",
            json_body={"code": code, "deviceName": device_name, "platform": platform}, ok=(201,)
        )

    def claim_legacy_vault(self, device_token: str) -> dict:
        return self._json(
            "POST", "/accounts/vault/claim", json_body={"confirm": True},
            headers={"X-Sync-Device": device_token},
        )

    def status(self) -> dict:
        return self._json("GET", "/status")

    def create_pairing(self) -> dict:
        return self._json("POST", "/pairings", json_body={}, ok=(201,))

    def revoke_device(self, device_id: str) -> dict:
        return self._json("DELETE", f"/devices/{quote(device_id, safe='')}")

    # Logbook ----------------------------------------------------------------------

    def get_logbook(self, known_revision: int | None = None) -> dict:
        """The latest revision for a device that last received ``known_revision``.

        ``{notModified: True, revision, share}`` when ``known_revision`` is still the latest
        (``share`` asks this device to upload a full copy for a waiting device); otherwise
        ``{revision, document, documentRevision, changes, updatedBy, forked, waitingFor, canUpload, …}``.
        ``changes`` lists ``{revision, changes, digest}`` to apply in order, to ``document``
        (a full copy of ``documentRevision``) when it is not ``None`` or else to this device's
        copy of ``known_revision``. Both are empty when the website holds nothing usable.
        """
        headers = {"If-None-Match": f'"{known_revision}"'} if known_revision is not None else {}
        status, response_headers, content = self._call("GET", "/logbook", headers=headers, ok=(200, 304))
        if status == 304:
            return {
                "notModified": True,
                "revision": known_revision,
                "share": response_headers.get("x-sync-share", "").strip() == "1",
            }
        try:
            payload = json.loads(content)
            payload["revision"] = int(payload["revision"])
        except (ValueError, KeyError, TypeError) as error:
            raise SyncRemoteError(502, "The sync service sent an unreadable logbook.") from error
        document = payload.get("document")
        changes = payload.get("changes") or []
        if (
            (document is not None and not isinstance(document, dict))
            or not isinstance(changes, list)
            or not all(isinstance(item, dict) and isinstance(item.get("changes"), list) for item in changes)
        ):
            raise SyncRemoteError(502, "The sync service sent an unreadable logbook.")
        payload["changes"] = changes
        document_revision = payload.get("documentRevision")
        payload["documentRevision"] = document_revision if isinstance(document_revision, int) and document is not None else None
        waiting_for = payload.get("waitingFor")
        payload["waitingFor"] = [str(name) for name in waiting_for] if isinstance(waiting_for, list) else []
        payload["notModified"] = False
        payload["share"] = False
        return payload

    def put_logbook(self, document: dict, expected_revision: int, *, base_revision: int | None = None, replace: bool = False) -> int:
        encoded = json_bytes(document)
        headers = {
            "Content-Type": "application/json",
            "Content-Encoding": "gzip",
            "If-Match": f'"{expected_revision}"',
            "X-Sync-Base": f'"{base_revision or 0}"',
        }
        if replace:
            headers["X-Sync-Replace"] = "1"
        payload = self._json("PUT", "/logbook", body=gzip.compress(encoded, 6), headers=headers)
        return int(payload["revision"])

    def patch_logbook(self, changes: list[dict], digest: str, expected_revision: int) -> int:
        """Upload only ``changes`` made to ``expected_revision``; ``digest`` identifies the result."""
        encoded = json_bytes({"changes": changes, "digest": digest})
        headers = {"Content-Type": "application/json", "Content-Encoding": "gzip", "If-Match": f'"{expected_revision}"'}
        payload = self._json("PATCH", "/logbook", body=gzip.compress(encoded, 6), headers=headers)
        return int(payload["revision"])

    def put_snapshot(self, document: dict, revision: int) -> dict:
        """Share a full copy of ``revision`` for a device that cannot use the stored changes."""
        encoded = json_bytes(document)
        headers = {"Content-Type": "application/json", "Content-Encoding": "gzip", "If-Match": f'"{revision}"'}
        return self._json("PUT", "/logbook/snapshot", body=gzip.compress(encoded, 6), headers=headers)

    def ack(
        self,
        revision: int | None,
        received: list[tuple[str, str]] | None = None,
        wants: list[tuple[str, str]] | None = None,
    ) -> dict:
        """Tell the website what this device saved, so it can delete what every device has."""
        body: dict[str, Any] = {}
        if revision is not None:
            body["revision"] = revision
        if received is not None:
            body["received"] = [f"{category}/{filename}" for category, filename in received]
        if wants is not None:
            body["wants"] = [f"{category}/{filename}" for category, filename in wants]
        return self._json("POST", "/ack", json_body=body)

    # Media ------------------------------------------------------------------------

    def list_media(self) -> dict:
        """``{media: [...], wanted: [(category, filename), ...]}``: held media, and media other devices need."""
        payload = self._json("GET", "/media")
        media = payload.get("media")
        wanted = payload.get("wanted")
        keys = []
        for item in wanted if isinstance(wanted, list) else []:
            category, separator, filename = str(item).partition("/")
            if separator and category and filename:
                keys.append((category, filename))
        return {
            "media": [item for item in media if isinstance(item, dict)] if isinstance(media, list) else [],
            "wanted": keys,
        }

    def put_media(self, category: str, filename: str, content: bytes, metadata: dict | None, preview: bytes | None) -> dict:
        fields = {"metadata": json.dumps(metadata)} if metadata else {}
        files = {"file": (filename, content)}
        if preview:
            files["preview"] = (filename, preview)
        content_type, body = _multipart(fields, files)
        return self._json(
            "PUT",
            f"/media/{quote(category, safe='')}/{quote(filename, safe='')}",
            body=body,
            headers={"Content-Type": content_type},
            ok=(201,),
        )

    def get_media(self, category: str, filename: str, *, preview: bool = False) -> bytes:
        suffix = "/preview" if preview else ""
        _, _, content = self._call(
            "GET",
            f"/media/{quote(category, safe='')}/{quote(filename, safe='')}{suffix}",
            headers={"Accept": "application/octet-stream"},
        )
        return content
