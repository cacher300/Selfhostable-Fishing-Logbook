"""Logbook sync between this desktop app and the Great Lakes Trolling website.

The website stores one shared copy of the logbook (a *vault*) plus its media.
This module keeps the device credentials and the last agreed document (the
merge *base*) under ``<data_dir>/sync`` and runs a sync:

1. Read the local document and the vault's current revision.
2. Three-way merge them with :mod:`backend.sync_merge`, then validate.
3. Upload media the vault lacks, then upload the merged document with
   ``If-Match`` (a newer upload from another device restarts the loop).
4. Download media this computer lacks and write the merged document locally
   with the usual revision check (a local edit in between restarts the loop).
5. Only then record the merged document as the new base.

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

from .backend_config import PREVIEW_DIRNAME, UPLOAD_CATEGORIES
from .logbook_store import LogbookStorageError, validate_logbook
from .media_service import referenced_uploads, scrub_private_photo_metadata
from .shared_trip_archive import ArchiveMedia
from .storage import RevisionConflict, Storage
from .sync_client import StaleRevision, SyncClient, SyncRemoteError, Transport, urllib_transport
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
)


class SyncError(RuntimeError):
    """A sync request failed; ``status`` is the HTTP status to report."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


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
    """The website's media list, fetched at most once per sync attempt."""

    def __init__(self, client: SyncClient):
        self._client = client
        self._items: dict[tuple[str, str], dict] | None = None

    def _load(self) -> dict[tuple[str, str], dict]:
        if self._items is None:
            self._items = {
                (str(item.get("category")), str(item.get("filename"))): item for item in self._client.list_media()
            }
        return self._items

    def has(self, key: tuple[str, str]) -> bool:
        return key in self._load()

    def get(self, key: tuple[str, str]) -> dict | None:
        return self._load().get(key)

    def add(self, key: tuple[str, str], metadata: dict, has_preview: bool) -> None:
        self._load()[key] = {"category": key[0], "filename": key[1], "metadata": metadata, "hasPreview": has_preview}


def _atomic_write(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}-")
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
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
        self._sync_lock = _FileLock(self.directory / "sync.lock")
        self._state_lock = _FileLock(self.directory / "state.lock")
        self._state_thread_lock = threading.Lock()
        self._worker: threading.Thread | None = None

    # State ------------------------------------------------------------------------

    def _read_state(self) -> dict:
        try:
            state = json.loads(self._state_path.read_text(encoding="utf-8"))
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
            payload = json.loads(gzip.decompress(self._base_path.read_bytes()))
            return int(payload["revision"]), payload["document"]
        except FileNotFoundError:
            return None
        except (OSError, ValueError, KeyError, TypeError, EOFError):
            return None

    def _write_base(self, revision: int, document: dict) -> None:
        content = json.dumps({"revision": revision, "document": document}, ensure_ascii=False, separators=(",", ":"))
        _atomic_write(self._base_path, gzip.compress(content.encode("utf-8"), 6))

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

    def _save_credentials(self, credentials: dict, strategy: str) -> None:
        self._base_path.unlink(missing_ok=True)
        self._update_state(lambda _state: {
            "serverUrl": self.server_url,
            "vaultId": credentials["vaultId"],
            "deviceId": credentials["deviceId"],
            "deviceName": credentials["deviceName"],
            "token": credentials["token"],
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
        credentials = SyncClient(self.server_url, transport=self.transport).create_vault(device_name.strip() or default_device_name())
        self._save_credentials(credentials, "use-local")
        return self.status()

    def join_vault(self, code: str, device_name: str, strategy: str) -> dict:
        """Connect with a pairing code shown on another device."""
        if strategy not in {"merge", "use-remote"}:
            raise SyncError("Choose whether to merge or replace this computer's logbook.")
        self._require_disconnected()
        credentials = SyncClient(self.server_url, transport=self.transport).claim_pairing(
            code, device_name.strip() or default_device_name()
        )
        self._save_credentials(credentials, strategy)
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
                        self._run_locked(strategy)
                else:
                    self._run_locked(strategy)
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
            return self._run_locked(strategy)
        finally:
            self._sync_lock.release(handle)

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

        def finish(state: dict) -> None:
            if not state.get("token"):
                return
            if notes:
                kept_notes = notes[-MAX_WARNINGS:]
            else:
                kept_notes = [] if result["changed"] else state.get("notes", [])
            state.update(
                lastAttemptAt=attempted_at,
                lastSyncAt=_now_iso(),
                lastError=None,
                needsReconnect=False,
                lastResult=result,
                localRevision=result.get("localRevision"),
                conflicts=[*(state.get("conflicts") or []), *conflicts][-MAX_CONFLICTS:],
                notes=kept_notes,
                warnings=warnings[-MAX_WARNINGS:],
                missingMedia=missing_media,
                activity=None,
            )
            state.pop("pendingStrategy", None)

        missing_media = result.pop("missingMedia", [])
        self._update_state(finish)
        return result

    def _sync(self, requested: str | None) -> tuple[dict, list[dict], list[str], list[str]]:
        state = self._connected_state()
        strategy = requested or state.get("pendingStrategy") or "merge"
        client = self._client(state)
        pending_media = {tuple(key) for key in state.get("missingMedia") or [] if isinstance(key, list) and len(key) == 2}
        warnings: list[str] = []
        self._activity("checking")
        limits = (client.status().get("limits") or {})
        max_media_bytes = int(limits.get("maxMediaBytes") or 0)
        uploaded = downloaded = 0
        for _attempt in range(MAX_ATTEMPTS):
            base = self._read_base()
            snapshot = self.storage.logbook.read()
            local = deepcopy(snapshot.document)
            fetched = client.get_logbook(base[0] if base else None)
            if fetched is None:
                assert base is not None
                remote_revision, remote, remote_device = base[0], base[1], None
            else:
                remote_revision, remote, remote_device = fetched["revision"], fetched.get("document"), fetched.get("updatedBy")
            conflicts: list[dict] = []
            notes: list[str] = []
            if remote is None or strategy == "use-local":
                merged = local
            elif strategy == "use-remote":
                merged = deepcopy(remote)
                valid, message = self.validate(merged)
                if not valid:
                    raise SyncMergeError(f"The synced logbook is not valid on this computer ({message}). Nothing was changed.")
            else:
                merged, conflicts, notes = merge_documents(
                    base[1] if base else None,
                    local,
                    remote,
                    self.validate,
                    prefer="local" if base else "remote",
                )
                for conflict in conflicts:
                    conflict["remoteDevice"] = remote_device
            revision = remote_revision
            server_media = _ServerMedia(client)
            self._activity("uploading-media")
            uploaded += self._upload_media(client, server_media, merged, max_media_bytes, warnings)
            if remote is None or not json_equal(merged, remote):
                self._activity("uploading")
                try:
                    revision = client.put_logbook(merged, remote_revision)
                except StaleRevision:
                    continue
            local_revision = snapshot.revision
            local_changed = not json_equal(merged, local)
            referenced = referenced_uploads(merged)
            wanted = (referenced - referenced_uploads(local)) | (pending_media & referenced)
            missing: set[tuple[str, str]] = set()
            if local_changed or wanted:
                self._activity("downloading-media")
                media, missing = self._download_media(client, server_media, merged, wanted, warnings)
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
            self._write_base(revision, merged)
            result = {
                "revision": revision,
                "localRevision": local_revision,
                "pushed": revision != remote_revision,
                "pulled": local_changed,
                "changed": local_changed or revision != remote_revision,
                "uploadedMedia": uploaded,
                "downloadedMedia": downloaded,
                "conflicts": len(conflicts),
                "strategy": strategy,
                "missingMedia": sorted([list(key) for key in missing]),
            }
            return result, conflicts, notes, warnings
        raise SyncError("The logbook kept changing during the sync. Try again in a moment.", 409)

    def _upload_media(
        self, client: SyncClient, server_media: "_ServerMedia", document: dict, max_media_bytes: int, warnings: list[str]
    ) -> int:
        """Upload referenced media the website lacks (including files skipped by earlier syncs)."""
        wanted = referenced_uploads(document)
        if not wanted:
            return 0
        missing = sorted(key for key in wanted if not server_media.has(key))
        uploaded = 0
        for index, (category, filename) in enumerate(missing, start=1):
            self._activity("uploading-media", done=index - 1, total=len(missing))
            item = self.storage.media.shared_archive_item(category, filename)
            if item is None:
                continue
            if max_media_bytes and len(item.content) > max_media_bytes:
                warnings.append(f"{filename} is larger than {max_media_bytes // (1024 * 1024)} MB and was not synced.")
                continue
            metadata = {key: value for key, value in (item.metadata or {}).items() if not str(key).startswith("_")}
            if len(json.dumps(metadata).encode("utf-8")) > MAX_METADATA_BYTES:
                metadata = {key: metadata[key] for key in ("name", "mimeType", "mediaType", "previewFilename") if key in metadata}
            preview = item.preview if item.preview and len(item.preview) <= MAX_PREVIEW_BYTES else None
            try:
                client.put_media(category, filename, item.content, metadata or None, preview)
            except SyncRemoteError as error:
                if error.status not in {400, 413}:
                    raise
                warnings.append(f"{filename} was not synced: {error}")
                continue
            server_media.add((category, filename), metadata, preview is not None)
            uploaded += 1
        return uploaded

    def _download_media(
        self,
        client: SyncClient,
        server_media: "_ServerMedia",
        merged: dict,
        wanted: set[tuple[str, str]],
        warnings: list[str],
    ) -> tuple[list[ArchiveMedia], set[tuple[str, str]]]:
        """Fetch ``wanted`` media this computer lacks; returns ``(media, still_missing)``."""
        if not wanted:
            return [], set()
        present = {
            (item.get("category"), item.get("filename"))
            for item in self.storage.media.list_gallery(sorted(UPLOAD_CATEGORIES), None)
        }
        needed = sorted(key for key in wanted if key not in present)
        if not needed:
            return [], set()
        media: list[ArchiveMedia] = []
        missing: set[tuple[str, str]] = set()
        for index, (category, filename) in enumerate(needed, start=1):
            self._activity("downloading-media", done=index - 1, total=len(needed))
            entry = server_media.get((category, filename))
            if entry is None:
                missing.add((category, filename))
                continue
            content = client.get_media(category, filename)
            metadata = dict(entry.get("metadata") or {})
            preview = None
            if entry.get("hasPreview"):
                preview = client.get_media(category, filename, preview=True)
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
                f"{len(missing)} photo or video file(s) are not on the website yet. "
                "They will download after the device that added them syncs."
            )
        return media, missing
