"""Local, per-installation permissions for the optional MCP companion."""

from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path
import tempfile
from threading import Lock


_WRITE_LOCK = Lock()


@dataclass(frozen=True)
class McpSettings:
    allow_trip_creation: bool = False
    allow_logbook_edits: bool = False


class McpSettingsStore:
    def __init__(self, data_dir: Path):
        self.path = Path(data_dir) / "mcp-settings.json"

    def read(self) -> McpSettings:
        try:
            payload = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return McpSettings()
        except (OSError, json.JSONDecodeError) as error:
            raise ValueError("Local MCP settings could not be read.") from error

        if not isinstance(payload, dict) or type(payload.get("allowTripCreation")) is not bool or (
            "allowLogbookEdits" in payload and type(payload["allowLogbookEdits"]) is not bool
        ):
            raise ValueError("Local MCP settings are invalid. Save this setting again in Fishing Logbook Settings.")
        return McpSettings(
            allow_trip_creation=payload["allowTripCreation"],
            allow_logbook_edits=payload.get("allowLogbookEdits", False),
        )

    def write(self, settings: McpSettings) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        encoded = json.dumps({
            "allowTripCreation": settings.allow_trip_creation,
            "allowLogbookEdits": settings.allow_logbook_edits,
        }, separators=(",", ":")).encode("utf-8")
        descriptor, temporary_name = tempfile.mkstemp(dir=self.path.parent, prefix=f".{self.path.name}.", suffix=".tmp")
        temporary = Path(temporary_name)
        try:
            with os.fdopen(descriptor, "wb") as stream:
                stream.write(encoded)
                stream.flush()
                os.fsync(stream.fileno())
            with _WRITE_LOCK:
                os.replace(temporary, self.path)
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise
