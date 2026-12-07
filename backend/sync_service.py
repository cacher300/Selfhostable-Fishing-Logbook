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

import gzip
import json
import os
import socket
import tempfile
import threading
import time
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from .backend_config import DEFAULT_LOGBOOK, PREVIEW_DIRNAME, UPLOAD_CATEGORIES
from .logbook_store import LogbookStorageError, validate_logbook
from .media_service import referenced_uploads, scrub_private_photo_metadata
from .shared_trip_archive import ArchiveMedia
from .storage import RevisionConflict, Storage
from .sync_client import StaleRevision, SyncClient, SyncRemoteError, Transport, json_bytes, urllib_transport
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


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _remote_document(fetched: dict, base: tuple[int, dict] | None) -> tuple[dict | None, str | None]:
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


def _combine_change_entries(*groups: list[dict]) -> list[dict]:
    combined: dict[tuple[str, str], dict] = {}
    for entry in (item for group in groups for item in group):
        key = (str(entry.get("action")), str(entry.get("record")))
        if key in combined:
            fields = combined[key]["fields"]
            fields.extend(field for field in entry.get("fields", []) if field not in fields)
        else:
            combined[key] = {**entry, "fields": list(entry.get("fields") or [])}
    return list(combined.values())


def _combine_sync_passes(first: dict, second: dict) -> dict:
    uploaded_files = sorted(set(first.get("uploadedFiles") or []) | set(second.get("uploadedFiles") or []))
    downloaded_files = sorted(set(first.get("downloadedFiles") or []) | set(second.get("downloadedFiles") or []))
    first_summary = first.get("changeSummary") or {}
    second_summary = second.get("changeSummary") or {}
    return {
        **second,
        "pushed": bool(first.get("pushed") or second.get("pushed")),
        "pulled": bool(first.get("pulled") or second.get("pulled")),
        "changed": bool(first.get("changed") or second.get("changed")),
        "uploadedMedia": len(uploaded_files) or int(first.get("uploadedMedia") or 0) + int(second.get("uploadedMedia") or 0),
        "downloadedMedia": len(downloaded_files) or int(first.get("downloadedMedia") or 0) + int(second.get("downloadedMedia") or 0),
        "conflicts": int(first.get("conflicts") or 0) + int(second.get("conflicts") or 0),
        "upload": second.get("upload") or first.get("upload"),
        "download": second.get("download") or first.get("download"),
        "uploadedFiles": uploaded_files,
        "downloadedFiles": downloaded_files,
        "changeSummary": {
            "sent": _combine_change_entries(first_summary.get("sent", []), second_summary.get("sent", [])),
            "received": _combine_change_entries(first_summary.get("received", []), second_summary.get("received", [])),
        },
    }


def default_device_name() -> str:
    host = socket.gethostname().split(".")[0].strip()
    return f"Desktop ({host})"[:64] if host else "Desktop"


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


def _atomic_write(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}-")
    try:
        with os.fdopen(descriptor, "wb") as handle:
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
        self._account_token_path = self.directory / "account-token"
        self._sync_lock = _FileLock(self.directory / "sync.lock")
        self._state_lock = _FileLock(self.directory / "state.lock")
        self._state_thread_lock = threading.Lock()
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

    def _read_base(self) -> tuple[int, dict] | None:
        try:
            payload = json.loads(gzip.decompress(_retry_while_locked(self._base_path.read_bytes)))
            return int(payload["revision"]), payload["document"]
        except FileNotFoundError:
            return None
        except (OSError, ValueError, KeyError, TypeError, EOFError):
            return None

    def _write_base(self, revision: int, document: dict) -> None:
        _atomic_write(self._base_path, gzip.compress(json_bytes({"revision": revision, "document": document}), 6))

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

    def _account_request(self, method: str, path: str, *, token: str = "", body: dict | None = None) -> dict:
        headers = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        payload = json_bytes(body) if body is not None else None
        if payload is not None:
            headers["Content-Type"] = "application/json"
        status, _response_headers, content = self.transport(
            method, f"{self.server_url}/api/v1/account{path}", headers, payload
        )
        try:
            result = json.loads(content or b"{}")
        except (ValueError, UnicodeDecodeError) as error:
            raise SyncRemoteError(502, "The account service sent an unreadable response.") from error
        if not isinstance(result, dict):
            raise SyncRemoteError(502, "The account service sent an unreadable response.")
        if status not in {200, 201, 202}:
            raise SyncRemoteError(status, str(result.get("error") or f"The account service returned HTTP {status}."), result)
        return result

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
        return {"signedIn": True, "account": profile}

    def begin_account_signin(self) -> dict:
        return self._account_request("POST", "/device-authorization", body={})

    def poll_account_signin(self, device_code: str) -> dict:
        result = self._account_request("POST", "/device-token", body={"deviceCode": device_code})
        if result.get("status") != "authorized":
            if result.get("status") == "access_denied":
                raise SyncRemoteError(403, "Account sign-in was denied.")
            return result
        token = result.get("accessToken")
        if not isinstance(token, str) or not token:
            raise SyncRemoteError(502, "The account service did not issue a sign-in token.")
        profile = self._account_request("GET", "/me", token=token)
        self._write_account_token(token)
        return {"status": "authorized", "account": profile}

    def connect_account_device(self, device_name: str, strategy: str) -> dict:
        if strategy not in {"merge", "use-remote"}:
            raise SyncError("Choose whether to merge or replace this computer's logbook.")
        self._require_disconnected()
        token = self._account_token()
        if not token:
            raise SyncError("Sign in to your account before connecting this computer.", 401)
        credentials = SyncClient(self.server_url, token, self.transport).connect_account_device(
            device_name.strip() or default_device_name()
        )
        created_vault = credentials.get("createdVault") is True
        self._save_credentials(credentials, "use-local" if created_vault else strategy, account_owned=True)
        return {"createdVault": created_vault}

    def claim_legacy_vault_to_account(self) -> dict:
        state = self._connected_state()
        token = self._account_token()
        if not token:
            raise SyncError("Sign in to your account before assigning this synced logbook.", 401)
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
        self._base_path.unlink(missing_ok=True)
        self._update_state(lambda _state: {})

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
        base = self._read_base() if connected else None
        return {
            **public,
            "connected": connected,
            "running": running,
            "activity": state.get("activity") if running else None,
            "serverUrl": state.get("serverUrl") or self.server_url,
            "defaultDeviceName": default_device_name(),
            "baseRevision": base[0] if base else None,
            "conflicts": state.get("conflicts") or [],
            "notes": state.get("notes") or [],
            "warnings": state.get("warnings") or [],
        }

    # Connection -------------------------------------------------------------------

    def _save_credentials(self, credentials: dict, strategy: str, *, account_owned: bool = False) -> None:
        self._base_path.unlink(missing_ok=True)
        self._update_state(lambda _state: {
            "serverUrl": self.server_url,
            "vaultId": credentials["vaultId"],
            "deviceId": credentials["deviceId"],
            "deviceName": credentials["deviceName"],
            "token": credentials["token"],
            "accountOwned": account_owned,
            "connectedAt": _now_iso(),
            "pendingStrategy": strategy,
            "conflicts": [],
            "notes": [],
            "warnings": [],
        })

    def _require_disconnected(self) -> None:
        if self._read_state().get("token"):
            raise SyncError("This computer is already connected to a synced logbook. Disconnect it first.", 409)

    def create_vault(self, device_name: str) -> dict:
        """Start a new synced logbook from this computer's logbook."""
        self._require_disconnected()
        account_token = self._account_token()
        client = SyncClient(self.server_url, account_token, self.transport)
        name = device_name.strip() or default_device_name()
        credentials = client.create_account_vault(name) if account_token else client.create_vault(name)
        self._save_credentials(credentials, "use-local", account_owned=bool(account_token))
        return self.status()

    def join_vault(self, code: str, device_name: str, strategy: str) -> dict:
        """Connect with a pairing code shown on another device."""
        if strategy not in {"merge", "use-remote"}:
            raise SyncError("Choose whether to merge or replace this computer's logbook.")
        self._require_disconnected()
        account_token = self._account_token()
        client = SyncClient(self.server_url, account_token, self.transport)
        name = device_name.strip() or default_device_name()
        credentials = client.claim_account_pairing(code, name) if account_token else client.claim_pairing(code, name)
        self._save_credentials(credentials, strategy, account_owned=bool(account_token))
        return self.status()

    def create_pairing_code(self) -> dict:
        return self._client().create_pairing()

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

    # Conflicts --------------------------------------------------------------------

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
            document = apply_path_value(snapshot.document, conflict.get("path") or [], conflict_alternative(conflict))
        except SyncMergeError as error:
            raise SyncError(str(error)) from error
        valid, message = self.validate(document)
        if not valid:
            raise SyncError(f"That change can no longer be applied ({message}).")
        revision = self.storage.logbook.write(document, snapshot.revision or None)
        self._update_state(lambda current: current.update(
            conflicts=[item for item in current.get("conflicts", []) if item.get("id") != conflict_id]
        ))
        return {**self.status(), "localRevision": revision}

    # Sync -------------------------------------------------------------------------

    def start(self, strategy: str | None = None, *, app=None, for_pairing: bool = False) -> dict:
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
                        self._run_passes(strategy, for_pairing)
                else:
                    self._run_passes(strategy, for_pairing)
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

    def run(self, strategy: str | None = None, *, for_pairing: bool = False) -> dict:
        """Run a sync in the calling thread (tests and scripts)."""
        if strategy is not None and strategy not in STRATEGIES:
            raise SyncError("Unknown sync option.")
        self._connected_state()
        handle = self._sync_lock.acquire(blocking=False)
        if handle is None:
            raise SyncError("A sync is already running.", 409)
        try:
            return self._run_passes(strategy, for_pairing)
        finally:
            self._sync_lock.release(handle)

    def _run_passes(self, strategy: str | None, for_pairing: bool) -> dict:
        result = self._run_locked(strategy)
        if for_pairing and result.get("download"):
            # The website only asks a computer that already had the latest revision to share
            # its copy, so after catching up, sync once more to leave one for the joining device.
            result = _combine_sync_passes(result, self._run_locked(strategy))
            self._update_state(lambda state: state.update(lastResult=result) if state.get("token") else None)
        return result

    def _activity(self, phase: str, **details: Any) -> None:
        self._update_state(lambda state: state.update(activity={"phase": phase, "startedAt": (state.get("activity") or {}).get("startedAt") or _now_iso(), **details}))

    def _run_locked(self, strategy: str | None) -> dict:
        attempted_at = _now_iso()
        try:
            result, conflicts, notes, warnings = self._sync(strategy)
        except Exception as error:
            needs_reconnect = isinstance(error, SyncRemoteError) and error.status == 401
            message = str(error) if isinstance(error, (SyncError, SyncRemoteError, SyncMergeError, LogbookStorageError, ValueError)) else "Sync failed unexpectedly."
            self._update_state(lambda state: state.update(
                lastAttemptAt=attempted_at, lastError=message, needsReconnect=needs_reconnect, activity=None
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
                # Nothing was saved: keep the chosen option for when the latest copy arrives.
                state["waitingFor"] = result["waitingFor"]
                if result.get("strategy") in {"use-remote", "use-local"}:
                    state["pendingStrategy"] = result["strategy"]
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

    def _sync(self, requested: str | None) -> tuple[dict, list[dict], list[str], list[str]]:
        state = self._connected_state()
        strategy = requested or state.get("pendingStrategy") or "merge"
        client = self._client(state)
        pending_media = {tuple(key) for key in state.get("missingMedia") or [] if isinstance(key, list) and len(key) == 2}
        warnings: list[str] = []
        self._activity("checking")
        vault = client.status()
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
            base_revision = base[0] if base else None
            merge_base = base[1] if base else None
            snapshot = self.storage.logbook.read()
            local = deepcopy(snapshot.document)
            fetched = client.get_logbook(None if full_copy else base_revision)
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
                if remote is None and remote_revision > 0 and strategy != "use-local":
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
            if remote is None or strategy == "use-local":
                merged = local
            elif strategy == "use-remote":
                merged = deepcopy(remote)
                valid, message = self.validate(merged)
                if not valid:
                    raise SyncMergeError(f"The synced logbook is not valid on this computer ({message}). Nothing was changed.")
            else:
                merged, conflicts, merge_notes = merge_documents(
                    None if forked else merge_base,
                    local,
                    remote,
                    self.validate,
                    prefer="local" if base or forked else "remote",
                )
                notes.extend(merge_notes)
                for conflict in conflicts:
                    conflict["remoteDevice"] = remote_device
            revision = remote_revision
            self._activity("uploading-media")
            added = referenced_uploads(merged) - (referenced_uploads(remote) if remote is not None else set())
            self._upload_media(client, server_media, sorted(added) if others else [], uploads, warnings)
            self._upload_media(client, server_media, sorted(server_media.wanted()), uploads, warnings)
            upload = None
            if remote is None or force_upload or share or not json_equal(merged, remote):
                self._activity("uploading")
                try:
                    if remote is None or force_upload:
                        revision = client.put_logbook(
                            merged, remote_revision, base_revision=remote_holds, replace=strategy == "use-local"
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
            local_changed = not json_equal(merged, local)
            held = server_media.held()
            # A new revision, or one whose check was never acknowledged (a failed ack, a rejoin or an
            # interrupted sync), checks every referenced file so the website learns which ones to request.
            unchecked = state.get("ackedRevision") != revision
            media: list[ArchiveMedia] = []
            present: set[tuple[str, str]] = set()
            missing: set[tuple[str, str]] = set()
            if local_changed or pending_media or held or unchecked:
                present = self._present_media()
                needed = referenced_uploads(merged) - present
                if needed:
                    self._activity("downloading-media")
                    media, missing = self._download_media(client, server_media, merged, needed, warnings)
            if local_changed or media:
                self._activity("saving")

                def commit() -> str:
                    if local_changed:
                        return self.storage.logbook.write(merged, snapshot.revision or None)
                    return snapshot.revision

                try:
                    local_revision = self.storage.media.import_shared_media(media, commit) if media else commit()
                except RevisionConflict:
                    # Edited on this computer during the sync; merge again from
                    # the old base so neither change is lost.
                    continue
                downloaded += len(media)
                downloaded_files.extend(f"{item.category}/{item.filename}" for item in media)
            self._write_base(revision, merged)
            saved = present | {(item.category, item.filename) for item in media}
            received = sorted((held - uploads.sent) & saved)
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
                "pulled": local_changed,
                "changed": local_changed or revision != remote_revision,
                "uploadedMedia": uploads.count,
                "downloadedMedia": downloaded,
                "conflicts": len(conflicts),
                "strategy": strategy,
                "waiting": False,
                "waitingFor": [],
                # Sync again soon: media are still on their way, or a device is waiting for this computer.
                "pendingTransfers": bool(missing) or uploads.blocked or share,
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

    def _present_media(self) -> set[tuple[str, str]]:
        return {
            (str(item.get("category")), str(item.get("filename")))
            for item in self.storage.media.list_gallery(sorted(UPLOAD_CATEGORIES), None)
        }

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
            item = self.storage.media.shared_archive_item(category, filename)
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
