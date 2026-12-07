# Fishing Logbook Desktop MCP server

The Model Context Protocol (MCP) server lets an MCP client query your saved
Desktop logbook. The client starts the server over standard input/output
(`stdio`); there is no listening port, Flask endpoint, API key, or account sign-in.
Open the Desktop app and save data first. After that, the app does not need to be
open for MCP to read it. Only committed saves are visible.

The server opens the local SQLite database read-only. It cannot edit, delete,
import, export, or sync records. It returns selected trip, catch, and lure
fields, not coordinates, notes, photos, full archives, or sync credentials.
Trip titles, waterbody names, and other returned fields can still be private.
Only enable this server in a trusted client: a client that uses a hosted AI
model may send tool results to its provider. Test with a disposable logbook
before connecting a real one.

## Windows executable

Download `FishingLogbookMCP.exe` from the same GitLab Windows build that
produces `FishingLogbook.exe`, or run the [Windows build](WINDOWS_APP.md#build-from-source).
No Python or WebView2 is needed by the MCP executable. In VS Code, add this to
your user MCP configuration (`MCP: Open User Configuration`), adjusting the
absolute executable path:

```json
{
  "servers": {
    "fishing-logbook": {
      "type": "stdio",
      "command": "C:\\Apps\\FishingLogbookMCP.exe"
    }
  }
}
```

By default it reads `%LOCALAPPDATA%\Fishing Logbook\logbook.sqlite3`. If you use a
different folder, add `"args": ["--data-dir", "C:\\Path\\To\\LogbookData"]` to the
server entry, or set `FISH_DATA_DIR` in the client's server environment. Pass a
folder, not the SQLite filename.

## Self-hosted from source

Use your Desktop checkout's Python 3.13 environment. The local launcher installs
the MCP dependency through `requirements-dev.txt`. If the environment was set
up manually, install it with `python -m pip install -r requirements.txt -r requirements-mcp.txt`.
Example VS Code server entry on Windows:

```json
{
  "servers": {
    "fishing-logbook": {
      "type": "stdio",
      "command": "C:\\fish\\desktop\\.venv\\Scripts\\python.exe",
      "args": ["C:\\fish\\desktop\\mcp_server.py"]
    }
  }
}
```

On Linux/macOS, use the corresponding absolute paths to `.venv/bin/python` and
`mcp_server.py`. The script reads `data/logbook.sqlite3` in the checkout by
default; set `FISH_DATA_DIR` or pass `--data-dir` for a different location.
Cloud-backed storage and browser-only `file:`/localStorage logbooks are not
supported. If an explicit local copy exists, point `--data-dir` to that copy.

## Self-hosted in Docker

Rebuild and start the existing Compose service. Use this `stdio` command from a
client that can access the Docker host, substituting the absolute Compose project directory:

```text
docker compose --project-directory /path/to/desktop exec -T selfhostable-fishing-logbook python /app/mcp_server.py
```

Set `docker` as the client command and pass each remaining token as a separate
argument. `-T` is required so a TTY does not interfere with MCP messages. The
server reads the same `/app/data` bind mount as the running app; no new port is
needed. Use only with a trusted client that already has Docker access.

## Tools

| Tool | Use |
| --- | --- |
| `list_trips` | Find saved trips, newest first, with separate landed and lost totals. |
| `get_trip` | Look up a trip by ID for saved times, conditions, and totals. |
| `list_catches` | List fish records by trip ID or species. `outcome` is `landed` (default), `lost`, or `all`. Includes quantities, recorded measurements, and linked lure/bait when known. |
| `summarize_catches` | Count trips, landed fish, and lost fish, with a species breakdown. |

List and summary tools accept an optional `filters` object, for example
`{"start_date":"2026-07-01","end_date":"2026-07-31","waterbody":"Lake Erie","method":"Trolling"}`.
Dates are inclusive, text matches are case-insensitive and exact, and saved
in-progress trips are included. `list_catches` filters on the actual or possible
fish species, rather than the trip's target species. Missing quantities count as
one and results keep lost fish separate. Measurements are shown as recorded;
use the returned unit preferences when a value has no explicit unit.

Lists default to 20 rows (`limit` accepts 1–100). Pass the returned `next_offset`
as `offset` with the same filters to retrieve the next page. A `null` offset
means there are no more rows. Summary totals cover the full filter selection
regardless of the species page.

Example questions: “How many walleye did I land on Lake Erie last July?” and
“Which lures were recorded for landed fish on my most recent trolling trip?”
