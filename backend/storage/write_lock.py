"""Serialize logbook writes and queue deletion across server workers."""

from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path
import sqlite3
import threading


class LogbookWriteLock:
    def __init__(self, path: Path):
        self.path = path
        self._thread = threading.local()

    @contextmanager
    def hold(self) -> Iterator[None]:
        # A queue deletion already holds this lock when it saves the changed inbox.
        if getattr(self._thread, "holding", False):
            yield
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # Use a separate database so the logbook write can run its own transaction.
        with closing(sqlite3.connect(self.path, timeout=30)) as connection:
            connection.execute("BEGIN IMMEDIATE")
            self._thread.holding = True
            try:
                yield
            finally:
                self._thread.holding = False
