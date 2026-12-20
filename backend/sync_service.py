"""Logbook sync between this desktop app and the Great Lakes Trolling website.

The website only relays: it holds logbook changes and new photos and videos
until every connected device has them (at most a day), then deletes them. Only
changes travel: a device uploads what it changed since the latest revision (see
:mod:`backend.sync_patch`), and the others apply those changes to their copy.
A full copy is only sent for the first upload, for a device that joins or missed
changes that expired, and when a copy continues from an older revision. This
module keeps the device credentials and the last agreed document (the merge
*base*) under ``<data_dir>/sync`` and runs a sync:

1. Fetch what changed since the revision of the base and apply it to the base.
   When the base is already the latest, nothing is downloaded (the website may
   still ask this computer to share a full copy for a device that missed the
   changes). When the changes do not fit the base, download a full copy instead.
   When the website no longer holds what this computer needs, wait for a device
   that has the latest revision, unless no device does and this computer may
   upload its own.
2. Three-way merge with :mod:`backend.sync_merge` (without a base when the
   copy continues from an older revision than this computer's), then validate.
3. Upload media this computer's changes added, and media other devices asked
   for, then upload the changes from the latest revision to the merged document
   with ``If-Match`` (a newer upload from another device restarts the loop).
4. Download media this computer lacks and write the merged document locally
   with the usual revision check (a local edit in between restarts the loop).
5. Record the merged document as the new base, then tell the website what was
   saved and which media are still missing so it can delete what every device
   has and other devices can send the rest.

Syncs run in a background thread guarded by a lock file, so a long first
upload cannot hit the Gunicorn request timeout and only one sync runs across
workers. The device token never leaves this directory or enters the logbook.
"""

from __future__ import annotations

import base64
import hashlib
import gzip
import json
import os
import secrets
import tempfile
import threading
import time
import uuid
import zlib
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, BinaryIO, Callable
from urllib.parse import urlencode, urlsplit
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile

from .backend_config import DEFAULT_LOGBOOK, PREVIEW_DIRNAME
from .logbook_store import OBJECT_COLLECTION_KEYS, LogbookStorageError, canonical_trip_times, validate_logbook
from .media_service import queued_reference, referenced_uploads, scrub_private_photo_metadata
from .shared_trip_archive import ArchiveMedia, rewrite_media_references
from .storage import RevisionConflict, Storage
from .sync_client import (
    USER_AGENT,
    StaleRevision,
    SyncClient,
    SyncRemoteError,
    Transport,
    json_bytes,
    urllib_transport,
)
from .sync_patch import PatchError, apply_changes, diff, digest, summarize_changes
from .sync_merge import (
    MAX_CONFLICTS,
    SyncMergeError,
    apply_path_value,
    conflict_alternative,
    json_equal,
    merge_documents,
)

if os.name == "nt":
    import msvcrt
else:
    import fcntl


STRATEGIES = {"merge", "use-remote", "use-local"}
MAX_ATTEMPTS = 5
MAX_WARNINGS = 20
MAX_PREVIEW_BYTES = 4 * 1024 * 1024
MAX_METADATA_BYTES = 60 * 1024
LOCKED_FILE_ATTEMPTS = 20
PUBLIC_STATE_KEYS = (
    "serverUrl",
    "vaultId",
    "deviceId",
    "deviceName",
    "connectedAt",
    "lastSyncAt",
    "lastAttemptAt",
    "lastError",
    "needsReconnect",
    "lastResult",
    "localRevision",
    "pendingStrategy",
    "conflicts",
    "notes",
    "warnings",
    "waitingFor",
    "accountOwned",
)


class SyncError(RuntimeError):
    """A sync request failed; ``status`` is the HTTP status to report."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


EMPTY_SYNC = "Sync stopped to protect your records. An empty copy cannot replace a saved logbook or erase all trips. Use the device with your records or recover missing records."
BULK_SYNC = "Sync stopped to prevent a large deletion. Export a backup on both devices, then recover missing records under Fix a sync problem."
MISSING_COPY = "The latest synced copy is unavailable. Sync the device with your records first. Nothing was replaced."
BAD_BASE = "The last sync copy cannot be read. Export a backup before reconnecting."
BACKUP_FAILED = "Could not save the recovery copy. Check available storage and try again. Nothing was replaced."


def _record_groups(document: dict) -> dict[str, set]:
    def ids(record: dict, collection: str) -> set:
        return {(collection, str(item.get("id", index))) for index, item in enumerate(record.get(collection) or [])
                if isinstance(item, dict)}

    trips = ids(document, "trips")
    records = set()
    for key in OBJECT_COLLECTION_KEYS | {"experiments"}:
        records.update(ids(document, key))
    settings = document.get("settings") or {}
    for key in ("checklists", "savedSetups", "trollingSpreads", "privatePhotoLocations"):
        records.update(ids(settings, key))
    for key in ("customFields", "recordFields"):
        records.update((key, name) for name in settings.get(key) or {})
    fish = {(trip["id"], *key) for trip in document.get("trips", [])
            for group in ("catches", "lostFish") for key in ids(trip, group)}
    return {"trips": trips, "records": records, "fish": fish, "queue": ids(document, "mediaInbox"),
            "media": referenced_uploads(document)}


def _empty_copy(document: dict, base: dict | None) -> bool:
    if document["trips"] or document.get("mediaInbox") or any(_record_groups(document).values()):
        return False
    if base and not base["trips"] and not _record_groups(base)["records"]:
        return False
    return not (set(document.get("deletedTripIds", [])) - set((base or {}).get("deletedTripIds", [])))


def _protect_records(merged: dict, sources: list[dict | None], base: dict | None = None) -> dict | None:
    """Reject wipes before publishing. Prefer the local pre-deletion copy for recovery."""
    after = _record_groups(merged)
    confirmed = set(merged.get("deletedTripIds", [])) & {trip["id"] for trip in (base or {}).get("trips", [])}
    previous = None
    for source in sources:
        if source is None:
            continue
        remaining = [trip for trip in source["trips"] if trip["id"] not in confirmed]
        if len(remaining) != len(source["trips"]):
            previous = previous or source
        before = _record_groups({**source, "trips": remaining})
        if before["trips"] - after["trips"]:
            raise SyncError("Save stopped. Use Delete trip to remove a trip.", 409)
        if before["records"] and not after["records"]:
            raise SyncError(EMPTY_SYNC, 409)
        for group, old in before.items():
            # Re-uploading photos can legitimately change every storage key.
            lost = len(old) - len(after[group]) if group == "media" else len(old - after[group])
            if lost <= 0:
                continue
            if previous is None:
                previous = source
            # A single catch or queued file can legitimately be removed or assigned.
            if lost == 1 and group in {"fish", "queue", "media"}:
                continue
            if lost * 2 > len(old):
                raise SyncError(BULK_SYNC, 409)
    return previous


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _remote_document(fetched: dict, base: tuple[int, dict, dict] | None) -> tuple[dict | None, str | None]:
    """The website's latest revision rebuilt from what it sent, and whether it came as ``"full"`` or ``"changes"``.

    ``(None, None)`` when the website sent nothing usable. Raises :class:`PatchError`
    when the changes do not lead to exactly the latest revision from this computer's copy.
    """
    changes = fetched.get("changes") or []
    document = fetched.get("document")
    if document is not None:
        start, start_revision, download = document, fetched.get("documentRevision"), "full"
    elif changes:
        if base is None:
            raise PatchError("This computer has no copy to apply the changes to.")
        start, start_revision, download = base[1], base[0], "changes"
    else:
        return None, None
    if not isinstance(start_revision, int):
        raise PatchError("The synced logbook copy has no revision.")
    for expected, item in enumerate(changes, start_revision + 1):
        if item.get("revision") != expected:
            raise PatchError("The synced logbook changes are incomplete.")
        start = apply_changes(start, item["changes"])
    if start_revision + len(changes) != fetched["revision"]:
        raise PatchError("The synced logbook changes are incomplete.")
    expected_digest = changes[-1].get("digest") if changes else None
    if expected_digest is not None and digest(start) != expected_digest:
        raise PatchError("The synced logbook changes led to a different logbook than on the other device.")
    return start, download


def default_device_name() -> str:
    return "Desktop"


class _FileLock:
    """Inter-process lock file; the OS releases it if the process dies.

    ``acquire`` returns a handle that must be passed to ``release``; a second
    ``acquire`` fails while a handle is held, even from the same process.
    """

    def __init__(self, path: Path):
        self.path = path

    def acquire(self, *, blocking: bool = True, timeout: float = 30.0):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        handle = open(self.path, "a+b")
        deadline = time.monotonic() + timeout
        while True:
            try:
                if os.name == "nt":
                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                return handle
            except OSError:
                if not blocking or time.monotonic() >= deadline:
                    handle.close()
                    return None
                time.sleep(0.05)

    @staticmethod
    def release(handle) -> None:
        if handle is None:
            return
        try:
            if os.name == "nt":
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        finally:
            handle.close()


class _ServerMedia:
    """The website's media list, fetched at most once per sync attempt.

    ``held`` media wait on the website for devices to download them;
    ``wanted`` media are needed by other devices but not held.
    """

    def __init__(self, client: SyncClient):
        self._client = client
        self._items: dict[tuple[str, str], dict] | None = None
        self._wanted: set[tuple[str, str]] = set()

    def _load(self) -> dict[tuple[str, str], dict]:
        if self._items is None:
            listing = self._client.list_media()
            self._items = {
                (str(item.get("category")), str(item.get("filename"))): item for item in listing["media"]
            }
            self._wanted = set(listing["wanted"])
        return self._items

    def has(self, key: tuple[str, str]) -> bool:
        return key in self._load()

    def get(self, key: tuple[str, str]) -> dict | None:
        return self._load().get(key)

    def held(self) -> set[tuple[str, str]]:
        return set(self._load())

    def wanted(self) -> set[tuple[str, str]]:
        self._load()
        return set(self._wanted)

    def add(self, key: tuple[str, str], metadata: dict, has_preview: bool) -> None:
        self._load()[key] = {"category": key[0], "filename": key[1], "metadata": metadata, "hasPreview": has_preview}


class _Uploads:
    """Media uploads across the attempts of one sync."""

    def __init__(self, max_media_bytes: int):
        self.max_media_bytes = max_media_bytes
        self.count = 0
        self.tried: set[tuple[str, str]] = set()
        self.sent: set[tuple[str, str]] = set()
        self.replacements: dict[tuple[str, str], ArchiveMedia] = {}
        # The website is holding as much as it may until other devices download it.
        self.blocked = False


def _retry_while_locked(action: Callable[[], Any]) -> Any:
    # Windows refuses to open or replace a file for a moment while another
    # thread reads or replaces it, e.g. a status poll during a running sync.
    for attempt in range(LOCKED_FILE_ATTEMPTS):
        try:
            return action()
        except PermissionError:
            if attempt == LOCKED_FILE_ATTEMPTS - 1:
                raise
            time.sleep(0.01 * (attempt + 1))
    return None


def _atomic_write(path: Path, content: bytes | Callable[[BinaryIO], None]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}-")
    try:
        with os.fdopen(descriptor, "wb") as handle:
            if callable(content):
                content(handle)
            else:
                handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        _retry_while_locked(lambda: os.replace(temporary, path))
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


class LogbookSyncService:
    def __init__(
        self,
        data_dir: Path,
        storage: Storage,
        server_url: str,
        *,
        transport: Transport = urllib_transport,
        validate: Callable[[dict], tuple[bool, str | None]] = validate_logbook,
    ):
        self.directory = Path(data_dir) / "sync"
        self.storage = storage
        self.server_url = server_url.rstrip("/")
        self.transport = transport
        self.validate = validate
        self._state_path = self.directory / "state.json"
        self._base_path = self.directory / "base.json.gz"
        self._recovery_path = self.directory / "before-removal.zip"
        self._account_token_path = self.directory / "account-token"
        self._account_oauth_path = self.directory / "account-oauth-flows.json"
        # Keep the local logbook's account binding even after signing out.
        self._account_owner_path = self.directory / "account-owner.json"
        self._sync_lock = _FileLock(self.directory / "sync.lock")
        self._state_lock = _FileLock(self.directory / "state.lock")
        self._state_thread_lock = threading.Lock()
        self._account_oauth_poll_lock = _FileLock(self.directory / "account-oauth-poll.lock")
        self._worker: threading.Thread | None = None

    # State ------------------------------------------------------------------------

    def _read_state(self) -> dict:
        try:
            state = json.loads(_retry_while_locked(lambda: self._state_path.read_text(encoding="utf-8")))
        except FileNotFoundError:
            return {}
        except (OSError, ValueError):
            return {}
        return state if isinstance(state, dict) else {}

    def _update_state(self, change: Callable[[dict], Any]) -> dict:
        with self._state_thread_lock:
            handle = self._state_lock.acquire(timeout=30)
            if handle is None:
                raise SyncError("Sync settings are busy. Try again.", 503)
            try:
                state = self._read_state()
                replacement = change(state)
                if isinstance(replacement, dict):
                    state = replacement
                _atomic_write(self._state_path, json.dumps(state, indent=2).encode("utf-8"))
                return state
            finally:
                self._state_lock.release(handle)

    def _read_base(self) -> tuple[int, dict, dict] | None:
        try:
            payload = json.loads(gzip.decompress(_retry_while_locked(self._base_path.read_bytes)))
            if type(payload["revision"]) is not int or payload["revision"] < 1 or not isinstance(payload["document"], dict):
                raise SyncError(BAD_BASE, 409)
            return payload["revision"], payload["document"], payload.get("mediaVersions", {})
        except FileNotFoundError:
            return None
        except (OSError, ValueError, KeyError, TypeError, EOFError, zlib.error) as error:
            raise SyncError(BAD_BASE, 409) from error

    def _write_base(self, revision: int, document: dict, versions: dict) -> None:
        payload = {"revision": revision, "document": document, "mediaVersions": versions}
        _atomic_write(self._base_path, gzip.compress(json_bytes(payload), 6))

    def _account_token(self) -> str:
        try:
            return self._account_token_path.read_text(encoding="utf-8").strip()
        except FileNotFoundError:
            return ""

    def _write_account_token(self, token: str | None) -> None:
        if token:
            _atomic_write(self._account_token_path, token.encode("utf-8"))
        else:
            self._account_token_path.unlink(missing_ok=True)

    def _read_account_oauth_flows(self) -> dict:
        try:
            value = json.loads(self._account_oauth_path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except (OSError, ValueError):
            raise SyncError("The pending account sign-in cannot be read. Start again to sign in.", 409)
        return value if isinstance(value, dict) else {}

    def _update_account_oauth_flows(self, change: Callable[[dict], Any]) -> Any:
        with self._state_thread_lock:
            handle = self._state_lock.acquire(timeout=30)
            if handle is None:
                raise SyncError("Sync settings are busy. Try again.", 503)
            try:
                flows = self._read_account_oauth_flows()
                result = change(flows)
                _atomic_write(self._account_oauth_path, json.dumps(flows).encode("utf-8"))
                return result
            finally:
                self._state_lock.release(handle)

    def _account_oauth_relay_uri(self) -> str:
        return f"{self.server_url}/oauth/desktop-callback"

    def begin_account_oauth(self, redirect_uri: str | None = None) -> str:
        redirect_uri = redirect_uri or self._account_oauth_relay_uri()
        parsed = urlsplit(redirect_uri)
        try:
            port = parsed.port
        except ValueError as error:
            raise SyncError("The account sign-in callback is invalid.", 400) from error
        loopback_callback = (
            parsed.scheme in {"http", "https"}
            and parsed.hostname in {"127.0.0.1", "localhost", "::1"}
            and port is not None
            and 1 <= port <= 65535
            and parsed.path == "/api/sync/account/oauth/callback"
            and parsed.query == ""
            and parsed.fragment == ""
        )
        relay_callback = redirect_uri == self._account_oauth_relay_uri()
        if not (loopback_callback or relay_callback) or parsed.username is not None or parsed.password is not None:
            raise SyncError("The account sign-in callback is invalid.", 400)

        state = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(64)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")
        expires_at = time.time() + 10 * 60

        def add_flow(flows: dict) -> None:
            now = time.time()
            for key in list(flows):
                value = flows[key]
                expiry = value.get("expiresAt") if isinstance(value, dict) else None
                if not isinstance(expiry, (int, float)) or expiry <= now:
                    flows.pop(key, None)
            while len(flows) >= 8:
                flows.pop(next(iter(flows)))
            flows[state] = {"codeVerifier": verifier, "redirectUri": redirect_uri, "expiresAt": expires_at}

        self._update_account_oauth_flows(add_flow)
        query = urlencode({
            "client_id": "fishing-logbook-desktop",
            "response_type": "code",
            "redirect_uri": redirect_uri,
            "scope": "logbook",
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        })
        return f"{self.server_url}/oauth/authorize?{query}"

    def poll_account_oauth(self, state: str) -> dict:
        lock = self._account_oauth_poll_lock.acquire(blocking=False)
        if lock is None:
            return {"signedIn": False, "status": "pending"}
        try:
            relay_uri = self._account_oauth_relay_uri()
            flow = self._read_account_oauth_flows().get(state)
            if isinstance(flow, dict) and flow.get("redirectUri") == relay_uri:
                expires_at = flow.get("expiresAt")
                verifier = flow.get("codeVerifier")
                if not isinstance(expires_at, (int, float)) or expires_at <= time.time() or not isinstance(verifier, str):
                    self.cancel_account_oauth(state)
                    return {"signedIn": False, "status": "expired"}
                token = flow.get("accessToken")
                if not isinstance(token, str):
                    result = self._redeem_account_oauth(state, verifier)
                    if result.get("status") == "pending":
                        return {"signedIn": False, "status": "pending"}
                    if result.get("status") == "denied":
                        self.cancel_account_oauth(state)
                        return {"signedIn": False, "status": "denied"}
                    token = result.get("access_token")
                    if result.get("token_type") != "Bearer" or not isinstance(token, str) or not token:
                        raise SyncRemoteError(502, "The account service did not issue a sign-in token.")
                    # A grant is single use. Keep the result private so an
                    # interrupted profile lookup can finish on the next poll.
                    def remember_token(flows: dict) -> None:
                        pending = flows.get(state)
                        if not isinstance(pending, dict):
                            raise SyncError("The account sign-in request is invalid or expired.", 400)
                        pending["accessToken"] = token

                    self._update_account_oauth_flows(remember_token)
                try:
                    signed_in = self._finish_account_signin(token)
                except (SyncError, SyncRemoteError) as error:
                    if 400 <= error.status < 500 and error.status not in {408, 429}:
                        self.cancel_account_oauth(state)
                    raise
                self.cancel_account_oauth(state)
                return {"signedIn": True, "account": signed_in["account"]}
            account = self.account_status()
            if not account.get("signedIn"):
                account["status"] = "expired"
            return account
        finally:
            self._account_oauth_poll_lock.release(lock)

    def _redeem_account_oauth(self, state: str, verifier: str) -> dict:
        headers = {
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
            "Content-Type": "application/json",
        }
        body = json_bytes({
            "clientId": "fishing-logbook-desktop",
            "state": state,
            "codeVerifier": verifier,
        })
        status, _response_headers, content = self.transport(
            "POST", f"{self.server_url}/oauth/desktop-token", headers, body
        )
        if status == 404:
            raise SyncError("The account service needs an update to support provider sign-in.", 424)
        try:
            result = json.loads(content or b"{}")
        except (ValueError, UnicodeDecodeError) as error:
            raise SyncRemoteError(502, "The account service sent an unreadable response.") from error
        if not isinstance(result, dict):
            raise SyncRemoteError(502, "The account service sent an unreadable response.")
        if status not in {200, 202}:
            message = str(result.get("error_description") or result.get("error") or f"The account service returned HTTP {status}.")
            raise SyncRemoteError(status, message, result)
        return result

    def _take_account_oauth_flow(self, state: str) -> dict:
        if not isinstance(state, str) or not 32 <= len(state) <= 128:
            raise SyncError("The desktop account sign-in request is invalid or expired.", 400)

        def take(flows: dict) -> dict | None:
            return flows.pop(state, None)

        flow = self._update_account_oauth_flows(take)
        expiry = flow.get("expiresAt") if isinstance(flow, dict) else None
        if not isinstance(expiry, (int, float)) or expiry <= time.time():
            raise SyncError("The desktop account sign-in request is invalid or expired.", 400)
        if not isinstance(flow.get("codeVerifier"), str) or not isinstance(flow.get("redirectUri"), str):
            raise SyncError("The desktop account sign-in request is invalid or expired.", 400)
        return flow

    def cancel_account_oauth(self, state: str) -> None:
        try:
            self._take_account_oauth_flow(state)
        except SyncError:
            return

    def complete_account_oauth(self, state: str, code: str) -> dict:
        flow = self._take_account_oauth_flow(state)
        if not isinstance(code, str) or not code or len(code) > 128:
            raise SyncError("The desktop account sign-in request is invalid or expired.", 400)
        body = urlencode({
            "grant_type": "authorization_code",
            "client_id": "fishing-logbook-desktop",
            "code": code,
            "redirect_uri": flow["redirectUri"],
            "code_verifier": flow["codeVerifier"],
        }).encode("ascii")
        headers = {
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
        }
        try:
            status, _response_headers, content = self.transport(
                "POST", f"{self.server_url}/oauth/token", headers, body
            )
        except SyncRemoteError:
            raise
        except Exception as error:  # noqa: BLE001 - transports may use different network exception types
            raise SyncRemoteError(0, "Could not reach the account service. Check the internet connection and try again.") from error
        try:
            result = json.loads(content or b"{}")
        except (ValueError, UnicodeDecodeError) as error:
            raise SyncRemoteError(502, "The account service sent an unreadable response.") from error
        if not isinstance(result, dict):
            raise SyncRemoteError(502, "The account service sent an unreadable response.")
        if status != 200:
            message = str(result.get("error_description") or result.get("error") or f"The account service returned HTTP {status}.")
            raise SyncRemoteError(status, message, result)
        token = result.get("access_token")
        if result.get("token_type") != "Bearer" or not isinstance(token, str) or not token:
            raise SyncRemoteError(502, "The account service did not issue a sign-in token.")
        return self._finish_account_signin(token)

    def _bind_account_owner(self, token: str) -> None:
        """Prevent a retained local logbook from being uploaded to another account."""
        profile = self._account_request("GET", "/me", token=token)
        account_id = profile.get("accountId")
        if not isinstance(account_id, str) or not account_id:
            raise SyncError("The account service did not identify this account.", 502)
        handle = self._state_lock.acquire(timeout=30)
        if handle is None:
            raise SyncError("Sync settings are busy. Try again.", 503)
        try:
            try:
                owner = json.loads(self._account_owner_path.read_text(encoding="utf-8"))
            except FileNotFoundError:
                owner = None
            except (OSError, ValueError) as error:
                raise SyncError("The local logbook account binding cannot be read.", 409) from error
            else:
                if not isinstance(owner, dict) or not isinstance(owner.get("serverUrl"), str) or not isinstance(owner.get("accountId"), str):
                    raise SyncError("The local logbook account binding cannot be read.", 409)
            if owner is not None and owner != {"serverUrl": self.server_url, "accountId": account_id}:
                raise SyncError("This local logbook is already associated with another account. Use a separate installation for the other account.", 409)
            if owner is None:
                _atomic_write(self._account_owner_path, json.dumps({"serverUrl": self.server_url, "accountId": account_id}).encode("utf-8"))
        finally:
            self._state_lock.release(handle)

    def _account_request(self, method: str, path: str, *, token: str = "", body: dict | None = None) -> dict:
        headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        payload = json_bytes(body) if body is not None else None
        if payload is not None:
            headers["Content-Type"] = "application/json"
        status, _response_headers, content = self.transport(
            method, f"{self.server_url}/api/v1/account{path}", headers, payload
        )
        if path == "/password-token" and status == 404:
            raise SyncError("The account service needs an update to support password sign-in.", 503)
        try:
            result = json.loads(content or b"{}")
        except (ValueError, UnicodeDecodeError) as error:
            raise SyncRemoteError(502, "The account service sent an unreadable response.") from error
        if not isinstance(result, dict):
            raise SyncRemoteError(502, "The account service sent an unreadable response.")
        if status not in {200, 201, 202}:
            raise SyncRemoteError(status, str(result.get("error") or f"The account service returned HTTP {status}."), result)
        return result

    def account_api_request(
        self,
        method: str,
        path: str,
        *,
        body: bytes | None = None,
        content_type: str = "application/json",
        extra_headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str], bytes]:
        """Proxy an account feature request without exposing the account token to the browser."""
        if method not in {"GET", "POST", "DELETE"} or not path.startswith(("/api/v1/friends", "/api/v1/trip-shares")):
            raise SyncError("That account feature request is not supported.", 400)
        token = self._account_token()
        if not token:
            raise SyncError("Sign in to your Great Lakes Trolling account first.", 401)
        profile = self._account_request("GET", "/me", token=token)
        state = self._read_state()
        if state.get("accountOwned") and state.get("token"):
            self._bind_account_owner(token)
        headers = {
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
            "Authorization": f"Bearer {token}",
        }
        if body is not None:
            headers["Content-Type"] = content_type
        for key, value in (extra_headers or {}).items():
            if key.lower() not in {"x-recipient-username"} or not isinstance(value, str) or "\r" in value or "\n" in value:
                raise SyncError("That account feature request is not supported.", 400)
            headers[key] = value
        try:
            status, response_headers, content = self.transport(method, f"{self.server_url}{path}", headers, body)
        except SyncRemoteError:
            raise
        except Exception as error:  # noqa: BLE001 - transport implementations may use different network exceptions
            raise SyncRemoteError(0, "Could not reach the account service. Check the internet connection and try again.") from error
        if status >= 400:
            try:
                payload = json.loads(content or b"{}")
            except (ValueError, UnicodeDecodeError):
                payload = {}
            message = str(payload.get("error") or f"The account service returned HTTP {status}.") if isinstance(payload, dict) else f"The account service returned HTTP {status}."
            raise SyncRemoteError(status, message, payload if isinstance(payload, dict) else {})
        return status, response_headers, content

    def account_status(self) -> dict:
        token = self._account_token()
        if not token:
            return {"signedIn": False}
        try:
            profile = self._account_request("GET", "/me", token=token)
        except SyncRemoteError as error:
            if error.status == 401:
                self._write_account_token(None)
                return {"signedIn": False, "message": "Your account session expired. Sign in again."}
            raise
        state = self._read_state()
        if state.get("accountOwned") and state.get("token"):
            owner = self._client(state).status().get("ownerAccountId")
            if not owner or owner != profile.get("accountId"):
                return {"signedIn": False, "message": "This logbook is connected to a different account. Sign in with that account."}
            self._bind_account_owner(token)
        return {"signedIn": True, "account": profile}

    def sign_in_account(self, username: str, password: str) -> dict:
        result = self._account_request("POST", "/password-token", body={
            "clientId": "fishing-logbook-desktop",
            "username": username,
            "password": password,
        })
        token = result.get("accessToken")
        if not isinstance(token, str) or not token:
            raise SyncRemoteError(502, "The account service did not issue a sign-in token.")
        return self._finish_account_signin(token)

    def _finish_account_signin(self, token: str) -> dict:
        profile = self._account_request("GET", "/me", token=token)
        state = self._read_state()
        if state.get("accountOwned") and state.get("token"):
            owner = self._client(state).status().get("ownerAccountId")
            if not owner or owner != profile.get("accountId"):
                raise SyncError("This logbook is connected to a different account. Sign in with that account.", 409)
            self._bind_account_owner(token)
        self._write_account_token(token)
        return {"status": "authorized", "account": profile}

    def connect_account_device(self, device_name: str, strategy: str) -> dict:
        if strategy not in {"merge", "use-remote"}:
            raise SyncError("Choose whether to merge or replace this computer's logbook.")
        self._require_disconnected()
        token = self._account_token()
        if not token:
            raise SyncError("Sign in to your account before connecting this computer.", 401)
        retained = self._read_state().get("retainedVaultId")
        unbound_retained = bool(retained) and not self._account_owner_path.exists()
        if not unbound_retained:
            self._bind_account_owner(token)
        credentials = SyncClient(self.server_url, token, self.transport).connect_account_device(
            device_name.strip() or default_device_name()
        )
        if unbound_retained:
            if credentials.get("vaultId") != retained:
                SyncClient(self.server_url, credentials["token"], self.transport).revoke_device(credentials["deviceId"])
                raise SyncError("This local logbook is associated with another account. Sign in with that account.", 409)
            self._bind_account_owner(token)
        created_vault = credentials.get("createdVault") is True
        self._save_credentials(credentials, account_owned=True)
        return {"createdVault": created_vault}

    def claim_legacy_vault_to_account(self) -> dict:
        state = self._connected_state()
        token = self._account_token()
        if not token:
            raise SyncError("Sign in to your account before assigning this synced logbook.", 401)
        self._bind_account_owner(token)
        result = SyncClient(self.server_url, token, self.transport).claim_legacy_vault(str(state["token"]))
        self._update_state(lambda current: {**current, "accountOwned": True})
        return result

    def sign_out_account(self) -> dict:
        token = self._account_token()
        warning = None
        if self._read_state().get("token"):
            result = self.disconnect()
            warning = result.get("warning")
        if token:
            try:
                self._account_request("POST", "/logout", token=token, body={})
            except SyncRemoteError as error:
                if error.status not in {401, 404}:
                    warning = warning or "The local session was cleared, but the account service could not be notified."
        self._write_account_token(None)
        return {"signedOut": True, "warning": warning}

    def _clear(self) -> None:
        state = self._read_state()
        retained = state.get("vaultId") if state.get("accountOwned") else None
        if not retained:
            self._base_path.unlink(missing_ok=True)
            self._recovery_path.unlink(missing_ok=True)
        self._update_state(lambda _state: {"retainedVaultId": retained} if retained else {})

    def _connected_state(self) -> dict:
        state = self._read_state()
        if not state.get("token") or not state.get("serverUrl"):
            raise SyncError("This computer is not connected to a synced logbook.", 409)
        return state

    def _client(self, state: dict | None = None) -> SyncClient:
        state = state if state is not None else self._connected_state()
        return SyncClient(str(state["serverUrl"]), str(state["token"]), self.transport)

    def is_running(self) -> bool:
        if self._worker is not None and self._worker.is_alive():
            return True
        handle = self._sync_lock.acquire(blocking=False)
        self._sync_lock.release(handle)
        return handle is None

    def status(self) -> dict:
        state = self._read_state()
        connected = bool(state.get("token"))
        running = connected and self.is_running()
        public = {key: state.get(key) for key in PUBLIC_STATE_KEYS if key in state}
        try:
            base = self._read_base() if connected else None
        except SyncError as error:
            base = None
            public["lastError"] = str(error)
        return {
            **public,
            "connected": connected,
            "running": running,
            "activity": state.get("activity") if running else None,
            "serverUrl": state.get("serverUrl") or self.server_url,
            "defaultDeviceName": default_device_name(),
            "baseRevision": base[0] if base else None,
            "hasRecovery": connected and self._recovery_path.is_file(),
            "conflicts": state.get("conflicts") or [],
            "notes": state.get("notes") or [],
            "warnings": state.get("warnings") or [],
        }

    # Connection -------------------------------------------------------------------

    def _save_credentials(self, credentials: dict, *, account_owned: bool = False) -> None:
        retained = self._read_state().get("retainedVaultId")
        if not account_owned or retained != credentials["vaultId"]:
            self._base_path.unlink(missing_ok=True)
            self._recovery_path.unlink(missing_ok=True)
        self._update_state(lambda _state: {
            "serverUrl": self.server_url,
            "vaultId": credentials["vaultId"],
            "deviceId": credentials["deviceId"],
            "deviceName": credentials["deviceName"],
            "token": credentials["token"],
            "accountOwned": account_owned,
            "connectedAt": _now_iso(),
            "pendingStrategy": "merge",
            "conflicts": [],
            "notes": [],
            "warnings": [],
        })

    def _require_disconnected(self) -> None:
        if self._read_state().get("token"):
            raise SyncError("This computer is already connected to a synced logbook. Disconnect it first.", 409)

    def devices(self) -> dict:
        return self._client().status()

    def revoke_device(self, device_id: str) -> dict:
        state = self._connected_state()
        if device_id == state.get("deviceId"):
            return self.disconnect()
        return self._client(state).revoke_device(device_id)

    def disconnect(self) -> dict:
        """Forget this computer's sync credentials; the local logbook is unchanged."""
        state = self._read_state()
        warning = None
        if state.get("token") and state.get("deviceId"):
            try:
                self._client(state).revoke_device(str(state["deviceId"]))
            except SyncRemoteError as error:
                if error.status not in {401, 404}:
                    warning = (
                        "This computer was disconnected, but the website could not be told. "
                        "Remove it from the device list on another device."
                    )
        self._clear()
        return {**self.status(), "warning": warning}

    def _save_recovery(self, document: dict, retiring: set[tuple[str, str]]) -> None:
        def write(handle: BinaryIO) -> None:
            with ZipFile(handle, "w") as bundle:
                bundle.writestr("logbook.json", json_bytes(document), compress_type=ZIP_DEFLATED)
                # Only queue originals are physically deleted during sync.
                for category, filename in retiring:
                    item = self.storage.media.shared_archive_item(category, filename)
                    if not item:
                        raise SyncError(f"{filename} changed during sync. Try again.", 409)
                    bundle.writestr(f"queue/{filename}", item.content)
                    bundle.writestr(f"metadata/{filename}", json_bytes(item.metadata))
                    if item.preview:
                        bundle.writestr(f"preview/{filename}", item.preview)

        try:
            _atomic_write(self._recovery_path, write)
        except OSError as error:
            raise SyncError(BACKUP_FAILED, 507) from error

    def recover_records(self, source: str) -> dict:
        """Local only. Union by ID, preferring the current device's edits."""
        self._connected_state()
        handle = self._sync_lock.acquire(blocking=False)
        if handle is None:
            raise SyncError("A sync is already running.", 409)
        try:
            media = []
            if source == "previous" and self._recovery_path.is_file():
                try:
                    with ZipFile(self._recovery_path) as bundle:
                        saved = json.loads(bundle.read("logbook.json"))
                        if not isinstance(saved, dict):
                            raise SyncError("The recovery copy cannot be read.", 409)
                        entries = set(bundle.namelist())
                        for category, filename in referenced_uploads(saved.get("mediaInbox")):
                            if category != "queue" or f"queue/{filename}" not in entries:
                                continue
                            if self.storage.media.shared_archive_item(category, filename) is not None:
                                continue
                            media.append(ArchiveMedia(
                                category, filename, bundle.read(f"queue/{filename}"),
                                json.loads(bundle.read(f"metadata/{filename}")),
                                bundle.read(f"preview/{filename}") if f"preview/{filename}" in entries else None,
                            ))
                except (OSError, ValueError, KeyError, EOFError, BadZipFile, zlib.error) as error:
                    raise SyncError("The recovery copy cannot be read.", 409) from error
            elif source == "base" and (base := self._read_base()):
                saved = base[1]
            else:
                raise SyncError("No recovery copy is available.", 404)
            valid, message = self.validate(saved)
            if not valid:
                raise SyncError(f"The recovery copy is not valid ({message}).")
            snapshot = self.storage.logbook.read()
            restored, _, _ = merge_documents(None, snapshot.document, saved, self.validate, prefer="local")
            _protect_records(restored, [snapshot.document])
            references = referenced_uploads(restored)
            media = [item for item in media if (item.category, item.filename) in references]
            if media:
                with self.storage.logbook.serialize_writes():
                    self.storage.media.import_shared_media(media, lambda: self.storage.logbook.write(restored, snapshot.revision))
            elif not json_equal(restored, snapshot.document):
                self.storage.logbook.write(restored, snapshot.revision)
            self._update_state(lambda state: state.update(pendingStrategy="merge", lastError=None, waitingFor=[]))
        finally:
            self._sync_lock.release(handle)
        return self.status()

    def dismiss_conflicts(self, conflict_ids: list[str] | None) -> dict:
        def change(state: dict) -> None:
            if conflict_ids is None:
                state["conflicts"] = []
                state["notes"] = []
                state["warnings"] = []
            else:
                state["conflicts"] = [item for item in state.get("conflicts", []) if item.get("id") not in set(conflict_ids)]

        self._update_state(change)
        return self.status()

    def resolve_conflict(self, conflict_id: str) -> dict:
        """Switch a conflict to the value that was not kept; the next sync shares it."""
        state = self._read_state()
        conflict = next((item for item in state.get("conflicts", []) if item.get("id") == conflict_id), None)
        if conflict is None:
            raise SyncError("That conflict was already resolved.", 404)
        snapshot = self.storage.logbook.read()
        try:
            units = snapshot.document["settings"].get("units", {})
            document = apply_path_value(snapshot.document, conflict.get("path") or [], conflict_alternative(conflict, units))
        except SyncMergeError as error:
            raise SyncError(str(error)) from error
        valid, message = self.validate(document)
        if not valid:
            raise SyncError(f"That change can no longer be applied ({message}).")
        _protect_records(document, [snapshot.document])
        revision = self.storage.logbook.write(document, snapshot.revision or None)
        self._update_state(lambda current: current.update(
            conflicts=[item for item in current.get("conflicts", []) if item.get("id") != conflict_id]
        ))
        return {**self.status(), "localRevision": revision}

    # Sync -------------------------------------------------------------------------

    def preview_first_sync(self) -> dict:
        """Describe a first account merge without writing the local or shared logbook."""
        state = self._connected_state()
        if not state.get("accountOwned") or self._read_base() is not None:
            raise SyncError("A first account sync is not pending.", 409)
        client = self._client(state)
        if client.status().get("durable") is not True:
            raise SyncError("The account sync service must be updated before this device can sync.", 409)
        snapshot = self.storage.logbook.read()
        local = canonical_trip_times(snapshot.document)
        fetched = client.get_logbook()
        remote, _ = _remote_document(fetched, None)
        if remote is None and fetched["revision"]:
            raise SyncError("The account's latest copy is unavailable. Sync the device that has it first.", 409)
        if remote is None:
            self._update_state(lambda current: current.update(firstSyncPreview={"localRevision": snapshot.revision, "accountRevision": fetched["revision"]}))
            return {"kind": "upload", "trips": len(local.get("trips", [])), "sent": summarize_changes(DEFAULT_LOGBOOK, local), "received": [], "conflicts": 0}
        remote = canonical_trip_times(remote)
        valid, message = self.validate(remote)
        if not valid:
            raise SyncError(f"The account logbook is invalid ({message}). Nothing was changed.", 409)
        here, there = local, remote
        if _empty_copy(local, None) and not _empty_copy(remote, None):
            here = remote
        elif _empty_copy(remote, None) and not _empty_copy(local, None):
            there = local
        merged, conflicts, _ = merge_documents(None, here, there, self.validate, prefer="remote")
        _protect_records(merged, [local, remote])
        self._update_state(lambda current: current.update(firstSyncPreview={"localRevision": snapshot.revision, "accountRevision": fetched["revision"]}))
        return {"kind": "merge", "localTrips": len(local.get("trips", [])), "accountTrips": len(remote.get("trips", [])),
                "sent": summarize_changes(remote, merged), "received": summarize_changes(local, merged), "conflicts": len(conflicts)}

    def start(self, strategy: str | None = None, *, app=None) -> dict:
        """Run a sync in a background thread; returns immediately."""
        if strategy is not None and strategy not in STRATEGIES:
            raise SyncError("Unknown sync option.")
        self._connected_state()
        handle = self._sync_lock.acquire(blocking=False)
        if handle is None:
            return self.status()

        def work() -> None:
            try:
                if app is not None:
                    with app.app_context():
                        self._run_passes()
                else:
                    self._run_passes()
            except Exception:  # noqa: BLE001 - recorded in state by _run_locked
                pass
            finally:
                self._sync_lock.release(handle)

        try:
            self._update_state(lambda state: state.update(activity={"phase": "starting", "startedAt": _now_iso()}))
            self._worker = threading.Thread(target=work, name="logbook-sync", daemon=True)
            self._worker.start()
        except BaseException:
            self._sync_lock.release(handle)
            raise
        return self.status()

    def run(self, strategy: str | None = None) -> dict:
        """Run a sync in the calling thread (tests and scripts)."""
        if strategy is not None and strategy not in STRATEGIES:
            raise SyncError("Unknown sync option.")
        self._connected_state()
        handle = self._sync_lock.acquire(blocking=False)
        if handle is None:
            raise SyncError("A sync is already running.", 409)
        try:
            return self._run_passes()
        finally:
            self._sync_lock.release(handle)

    def _run_passes(self) -> dict:
        return self._run_locked()

    def _activity(self, phase: str, **details: Any) -> None:
        self._update_state(lambda state: state.update(activity={"phase": phase, "startedAt": (state.get("activity") or {}).get("startedAt") or _now_iso(), **details}))

    def _run_locked(self) -> dict:
        attempted_at = _now_iso()
        try:
            result, conflicts, notes, warnings = self._sync()
        except Exception as error:
            needs_reconnect = isinstance(error, SyncRemoteError) and error.status == 401
            message = str(error) if isinstance(error, (SyncError, SyncRemoteError, SyncMergeError, LogbookStorageError, ValueError)) else "Sync failed unexpectedly."
            self._update_state(lambda state: state.update(
                lastAttemptAt=attempted_at, lastError=message, needsReconnect=needs_reconnect, activity=None, pendingStrategy="merge"
            ) if state.get("token") else None)
            raise

        missing_media = result.pop("missingMedia", [])
        acked = result.pop("acked", False)

        def finish(state: dict) -> None:
            if not state.get("token"):
                return
            state.update(
                lastAttemptAt=attempted_at,
                lastError=None,
                needsReconnect=False,
                lastResult=result,
                warnings=warnings[-MAX_WARNINGS:],
                activity=None,
            )
            if result.get("waiting"):
                state["waitingFor"] = result["waitingFor"]
                state["pendingStrategy"] = "merge"
                return
            if notes:
                kept_notes = notes[-MAX_WARNINGS:]
            else:
                kept_notes = [] if result["changed"] else state.get("notes", [])
            state.update(
                lastSyncAt=_now_iso(),
                localRevision=result.get("localRevision"),
                conflicts=[*(state.get("conflicts") or []), *conflicts][-MAX_CONFLICTS:],
                notes=kept_notes,
                missingMedia=missing_media,
            )
            # Without an acknowledgement, the next sync checks the media again and repeats it.
            if acked:
                state["ackedRevision"] = result["revision"]
            else:
                state.pop("ackedRevision", None)
            state.pop("pendingStrategy", None)
            state.pop("waitingFor", None)

        self._update_state(finish)
        return result

    def _sync(self) -> tuple[dict, list[dict], list[str], list[str]]:
        state = self._connected_state()
        # Old clients and saved pairing choices may still request a directional replacement.
        strategy = "merge"
        client = self._client(state)
        pending_media = {tuple(key) for key in state.get("missingMedia") or [] if isinstance(key, list) and len(key) == 2}
        warnings: list[str] = []
        self._activity("checking")
        vault = client.status()
        if state.get("accountOwned") and vault.get("durable") is not True:
            raise SyncError("The account sync service must be updated before this device can sync.", 409)
        limits = vault.get("limits") or {}
        # Media sent while no other device is connected would not be kept; devices that join later ask for them.
        others = any(isinstance(item, dict) and not item.get("current") for item in vault.get("devices") or [])
        uploads = _Uploads(int(limits.get("maxMediaBytes") or 0))
        downloaded = 0
        downloaded_files: list[str] = []
        # Set when the changes from the website did not fit this computer's copy: download a full copy instead.
        full_copy = False
        for _attempt in range(MAX_ATTEMPTS):
            base = self._read_base()
            if (not base and state.get("lastSyncAt")) or (base and not self.validate(base[1])[0]):
                raise SyncError(BAD_BASE, 409)
            base_revision = base[0] if base else None
            merge_base = base[1] if base else None
            snapshot = self.storage.logbook.read()
            local = deepcopy(snapshot.document)
            fetched = client.get_logbook(None if full_copy else base_revision)
            if state.get("accountOwned") and base is None:
                preview = state.get("firstSyncPreview") or {}
                if preview.get("localRevision") != snapshot.revision or preview.get("accountRevision") != fetched["revision"]:
                    raise SyncError("The logbook changed since the preview. Review the first sync again.", 409)
            server_media = _ServerMedia(client)
            conflicts: list[dict] = []
            notes: list[str] = []
            forked = False
            download = None
            # Another device is waiting for a full copy of the latest revision.
            share = bool(fetched["notModified"] and fetched.get("share"))
            # Upload this computer's whole copy: it continues the logbook from an older revision.
            force_upload = False
            if fetched["notModified"]:
                assert base is not None
                remote_revision, remote, remote_device = base[0], base[1], None
                remote_holds = base[0]
            else:
                remote_revision, remote_device = fetched["revision"], fetched.get("updatedBy")
                remote_holds = remote_revision
                try:
                    remote, download = _remote_document(fetched, base)
                except PatchError:
                    if full_copy:
                        raise SyncError("The synced logbook could not be read. Try again in a moment.", 502) from None
                    full_copy = True
                    continue
                if remote is None and remote_revision > 0:
                    if not fetched.get("canUpload"):
                        return self._waiting(client, server_media, snapshot.revision, base_revision, strategy, fetched["waitingFor"], uploads, pending_media, warnings)
                    # No connected device has a newer copy than this computer: continue from this computer's.
                    remote, remote_holds, force_upload = merge_base, base_revision or 0, True
                    if merge_base is None:
                        notes.append("No other device had the synced logbook, so this computer's logbook is shared.")
                elif remote is not None and fetched.get("forked"):
                    forked = True
                    notes.append(
                        "The synced logbook continued from an older copy than this computer's, so both were combined. "
                        "Records deleted on another device in the meantime may have come back."
                    )
            if remote is not None and remote is not merge_base:
                valid, message = self.validate(canonical_trip_times(remote))
                if not valid:
                    raise SyncError(f"The synced logbook is not valid ({message}). Nothing was changed.", 409)
            versions = base[2] if base else {}
            local_refs = referenced_uploads(local)
            inventory = self.storage.media.sync_inventory(local_refs | referenced_uploads(remote), versions)
            # Desktop queue uploads start as files, before there is an inbox record.
            unlisted = {name for category, name in inventory.keys() - local_refs if category == "queue"}
            if unlisted:
                for item in self.storage.media.list_queue():
                    if item["filename"] in unlisted:
                        local.setdefault("mediaInbox", []).append(queued_reference(item["filename"], item))
            local = self._version_replacements(local, inventory, versions, uploads)
            # Merge equivalent clock fields, but diff against the exact verified wire revision.
            if remote is None:
                merged = canonical_trip_times(local)
                valid, message = self.validate(merged)
                if not valid:
                    raise SyncError(f"The local logbook is not valid ({message}). Nothing was changed.", 409)
            else:
                here, there = local, remote
                local_empty, remote_empty = _empty_copy(local, merge_base), _empty_copy(remote, merge_base)
                if local_empty and not remote_empty:
                    here = merge_base or remote
                elif remote_empty and not local_empty:
                    there = merge_base or local
                merged, conflicts, merge_notes = merge_documents(
                    None if forked or merge_base is None else canonical_trip_times(merge_base),
                    canonical_trip_times(here),
                    canonical_trip_times(there),
                    self.validate,
                    prefer="local" if base or forked else "remote",
                )
                notes.extend(merge_notes)
                for conflict in conflicts:
                    conflict["remoteDevice"] = remote_device
            previous = _protect_records(merged, [local, remote, merge_base], merge_base)
            if remote_revision > 0 and force_upload and not _record_groups(merged)["records"]:
                raise SyncError(MISSING_COPY, 409)
            references = referenced_uploads(merged)
            retiring = {key for key in referenced_uploads(snapshot.document.get("mediaInbox")) - references
                        if key[0] == "queue" and key in inventory}
            if retiring or previous is local:
                previous = snapshot.document
            if previous is not None:
                self._save_recovery(previous, retiring)
            revision = remote_revision
            self._activity("uploading-media")
            added = references - (referenced_uploads(remote) if remote is not None else set())
            upload_candidates = references if state.get("accountOwned") else added if others else set()
            self._upload_media(client, server_media, sorted(upload_candidates), uploads, warnings)
            self._upload_media(client, server_media, sorted(server_media.wanted()), uploads, warnings)
            upload = None
            if remote is None or force_upload or share or not json_equal(merged, remote):
                self._activity("uploading")
                try:
                    if remote is None or force_upload:
                        revision = client.put_logbook(
                            merged, remote_revision, base_revision=remote_holds
                        )
                        upload = "full"
                    else:
                        # ``remote`` is exactly the website's latest revision, so the other devices
                        # can apply the changes made to it.
                        if share:
                            try:
                                client.put_snapshot(remote, remote_revision)
                                upload = "snapshot"
                            except StaleRevision:
                                pass
                        changes = diff(remote, merged)
                        if changes:
                            revision = client.patch_logbook(changes, digest(merged), remote_revision)
                            upload = "changes"
                except StaleRevision:
                    continue
                except SyncRemoteError as error:
                    if error.status == 409 and isinstance(error.payload.get("waitingFor"), list):
                        names = [str(name) for name in error.payload["waitingFor"]]
                        return self._waiting(client, server_media, snapshot.revision, base_revision, strategy, names, uploads, pending_media, warnings)
                    raise
            local_revision = snapshot.revision
            local_changed = not json_equal(merged, snapshot.document)
            held = server_media.held()
            unchecked = state.get("ackedRevision") != revision
            media: list[ArchiveMedia] = []
            missing: set[tuple[str, str]] = set()
            replacements = [item for key, item in uploads.replacements.items() if key in references]
            needed = references - inventory.keys() - uploads.replacements.keys()
            if needed:
                self._activity("downloading-media")
                media, missing = self._download_media(client, server_media, merged, needed, warnings)
            staged = media + replacements
            if local_changed or staged:
                self._activity("saving")

                def commit() -> str:
                    if local_changed:
                        return self.storage.logbook.write(merged, snapshot.revision or None)
                    return snapshot.revision

                try:
                    if staged:
                        with self.storage.logbook.serialize_writes():
                            current_revision = self.storage.logbook.read().revision
                            if current_revision != snapshot.revision:
                                raise RevisionConflict(current_revision)
                            local_revision = self.storage.media.import_shared_media(staged, commit)
                    else:
                        local_revision = commit()
                except RevisionConflict:
                    # Edited on this computer during the sync; merge again from
                    # the old base so neither change is lost.
                    continue
                downloaded += len(media)
                downloaded_files.extend(f"{item.category}/{item.filename}" for item in media)
            if staged:
                installed = self.storage.media.sync_inventory({(item.category, item.filename) for item in staged}, versions)
                for item in staged:
                    key = item.category, item.filename
                    inventory[key] = installed[key]
            saved_versions = {f"{category}/{name}": inventory[category, name]
                              for category, name in references & inventory.keys()}
            if revision != base_revision or versions != saved_versions or full_copy:
                self._write_base(revision, merged, saved_versions)
            # Do not retire an original until both the document and its new base are durable.
            if retiring:
                with self.storage.logbook.serialize_writes():
                    current_references = referenced_uploads(self.storage.logbook.read().document)
                    for _, filename in retiring - current_references:
                        self.storage.media.delete_queue_item(filename)
            received = sorted((held - uploads.sent) & inventory.keys())
            acked = True
            if revision != base_revision or received or missing != pending_media or unchecked:
                try:
                    client.ack(revision, received, sorted(missing))
                except SyncRemoteError:
                    acked = False
            result = {
                "revision": revision,
                "localRevision": local_revision,
                "pushed": revision != remote_revision,
                "pulled": not json_equal(merged, local),
                "changed": local_changed or revision != remote_revision,
                "uploadedMedia": uploads.count,
                "downloadedMedia": downloaded,
                "conflicts": len(conflicts),
                "strategy": strategy,
                "waiting": False,
                "waitingFor": [],
                # Sync again soon: media are still on their way, or a device is waiting for this computer.
                "pendingTransfers": bool(missing) or uploads.blocked or share,
                "nextDevices": [item["name"] for item in vault.get("devices", [])
                                if not item.get("current") and item.get("name")
                                and (uploads.count or (item.get("syncedRevision") or 0) < revision)],
                "uploadedFiles": [f"{category}/{filename}" for category, filename in sorted(uploads.sent)],
                "downloadedFiles": sorted(downloaded_files),
                "changeSummary": {
                    "sent": summarize_changes(remote if remote is not None else DEFAULT_LOGBOOK, merged),
                    "received": summarize_changes(local, merged),
                },
                "missingMedia": sorted([list(key) for key in missing]),
                "acked": acked,
                "upload": upload,
                "download": download,
            }
            return result, conflicts, notes, warnings
        raise SyncError("The logbook kept changing during the sync. Try again in a moment.", 409)

    def _waiting(
        self,
        client: SyncClient,
        server_media: "_ServerMedia",
        local_revision: str,
        base_revision: int | None,
        strategy: str,
        waiting_for: list[str],
        uploads: "_Uploads",
        pending_media: set[tuple[str, str]],
        warnings: list[str],
    ) -> tuple[dict, list[dict], list[str], list[str]]:
        """The latest changes are only on other devices: keep everything here until one shares them."""
        self._activity("uploading-media")
        self._upload_media(client, server_media, sorted(server_media.wanted()), uploads, warnings)
        result = {
            "revision": base_revision,
            "localRevision": local_revision,
            "pushed": False,
            "pulled": False,
            "changed": False,
            "uploadedMedia": uploads.count,
            "downloadedMedia": 0,
            "conflicts": 0,
            "strategy": strategy,
            "waiting": True,
            "waitingFor": waiting_for,
            "pendingTransfers": True,
            "uploadedFiles": [f"{category}/{filename}" for category, filename in sorted(uploads.sent)],
            "downloadedFiles": [],
            "changeSummary": {"sent": [], "received": []},
            "missingMedia": sorted([list(key) for key in pending_media]),
        }
        return result, [], [], warnings

    def _version_replacements(self, local: dict, inventory: dict, versions: dict, uploads: _Uploads) -> dict:
        # Keys are immutable on receiving devices. Give an in-place replacement a fresh key,
        # keeping its display name and record ID, and commit the copy with the document.
        mapping = {}
        for category, filename in referenced_uploads(local) & inventory.keys():
            key = f"{category}/{filename}"
            checksum = inventory[category, filename]["digest"]
            if key not in versions or versions[key]["digest"] == checksum:
                continue
            target = uuid.uuid5(uuid.NAMESPACE_URL, f"{key}:{checksum}").hex + Path(filename).suffix
            if (category, target) not in uploads.replacements:
                source = self.storage.media.shared_archive_item(category, filename)
                if not source:
                    raise SyncError(f"{filename} changed during sync. Try again.", 409)
                metadata = dict(source.metadata or {})
                metadata.pop("previewFilename", None)
                uploads.replacements[category, target] = ArchiveMedia(category, target, source.content, metadata)
            mapping[category, filename] = uploads.replacements[category, target]
        if not mapping:
            return local
        rewritten = rewrite_media_references(local, mapping)
        assert isinstance(rewritten, dict)
        return rewritten

    def _upload_media(
        self,
        client: SyncClient,
        server_media: "_ServerMedia",
        keys: list[tuple[str, str]],
        uploads: "_Uploads",
        warnings: list[str],
    ) -> None:
        """Upload ``keys`` this computer has and the website does not hold."""
        pending = [key for key in keys if key not in uploads.tried and not server_media.has(key)]
        for index, (category, filename) in enumerate(pending, start=1):
            if uploads.blocked:
                return
            self._activity("uploading-media", done=index - 1, total=len(pending))
            uploads.tried.add((category, filename))
            item = uploads.replacements.get((category, filename)) or self.storage.media.shared_archive_item(category, filename)
            if item is None:
                continue
            if uploads.max_media_bytes and len(item.content) > uploads.max_media_bytes:
                warnings.append(f"{filename} is larger than {uploads.max_media_bytes // (1024 * 1024)} MB and was not synced.")
                continue
            metadata = {key: value for key, value in (item.metadata or {}).items() if not str(key).startswith("_")}
            if len(json.dumps(metadata).encode("utf-8")) > MAX_METADATA_BYTES:
                metadata = {key: metadata[key] for key in ("name", "mimeType", "mediaType", "previewFilename") if key in metadata}
            preview = item.preview if item.preview and len(item.preview) <= MAX_PREVIEW_BYTES else None
            try:
                response = client.put_media(category, filename, item.content, metadata or None, preview)
            except SyncRemoteError as error:
                if error.status == 507:
                    uploads.blocked = True
                    warnings.append(f"{error} Photos and videos still to send: {len(pending) - index + 1}.")
                    return
                if error.status not in {400, 413}:
                    raise
                warnings.append(f"{filename} was not synced: {error}")
                continue
            if response.get("stored") is False:
                continue
            server_media.add((category, filename), metadata, preview is not None)
            uploads.sent.add((category, filename))
            uploads.count += 1

    def _download_media(
        self,
        client: SyncClient,
        server_media: "_ServerMedia",
        merged: dict,
        needed: set[tuple[str, str]],
        warnings: list[str],
    ) -> tuple[list[ArchiveMedia], set[tuple[str, str]]]:
        """Fetch the ``needed`` media the website holds; returns ``(media, still_missing)``."""
        media: list[ArchiveMedia] = []
        missing: set[tuple[str, str]] = set()
        available = sorted(key for key in needed if server_media.has(key))
        missing.update(key for key in needed if not server_media.has(key))
        for index, (category, filename) in enumerate(available, start=1):
            self._activity("downloading-media", done=index - 1, total=len(available))
            entry = server_media.get((category, filename)) or {}
            try:
                content = client.get_media(category, filename)
                preview = client.get_media(category, filename, preview=True) if entry.get("hasPreview") else None
            except SyncRemoteError as error:
                if error.status != 404:
                    raise
                # Delivered to every other device or expired since the list was fetched.
                missing.add((category, filename))
                continue
            metadata = dict(entry.get("metadata") or {})
            if preview is not None:
                preview_name = str(metadata.get("previewFilename") or f"{Path(filename).stem}.jpg")
                if Path(preview_name).name != preview_name or preview_name in {"", ".", "..", PREVIEW_DIRNAME}:
                    preview_name = f"{Path(filename).stem}.jpg"
                metadata["previewFilename"] = preview_name
            else:
                metadata.pop("previewFilename", None)
            metadata.setdefault("name", filename)
            media.append(ArchiveMedia(category, filename, content, scrub_private_photo_metadata(metadata, merged), preview))
        if missing:
            warnings.append(
                f"{len(missing)} photo or video file(s) are not on the website right now. "
                "They will download after a device that has them syncs."
            )
        return media, missing
