# Fishing Logbook Desktop MCP server

The Model Context Protocol (MCP) server lets an MCP client query your saved
Desktop logbook and, when enabled, preview and save new trips. The client starts
a local process over standard input/output (`stdio`). Open the Desktop app
and save data first. After that, MCP can use the committed logbook while the app
is closed.

The default session opens SQLite read-only. Read tools return selected trip,
fish, setup, and reference fields. Trip titles, angler names, and waterbody
names can be private, and a client using a hosted AI model may send tool results
to its provider. Configure the server in a trusted client and try it on a
disposable logbook first.

## Windows app

The MCP stdio server is bundled inside `FishingLogbook.exe`. Users do not need
a second download, Python, or a separate MCP install. In VS Code, add this to
your user MCP configuration (`MCP: Open User Configuration`), adjusting the
absolute app path:

```json
{
  "servers": {
    "fishing-logbook": {
      "type": "stdio",
      "command": "C:\\Apps\\FishingLogbook.exe",
      "args": ["--mcp-stdio"]
    }
  }
}
```

The bundled server reads the same `%LOCALAPPDATA%\Fishing Logbook` folder as the
app. If you use a different folder, add `"--data-dir", "C:\\Path\\To\\LogbookData"`
after `"--mcp-stdio"` in the `args` array. Pass a folder, not the SQLite filename.
Then enable trip access in Desktop Settings > MCP & AI and restart the client
session. The packaged Windows app includes the MCP server by default.

## Self-hosted from source

The self-hosted Python setup includes MCP in the standard runtime dependencies.
The Desktop launcher installs it automatically; no separate MCP installation is
needed. If setting up the Python environment manually, install the app's normal
requirements with `python -m pip install -r requirements.txt`. Example VS Code
server entry on Windows:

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
`mcp_server.py`. The script uses the same `FISH_DATA_DIR` as the self-hosted app,
or `data/logbook.sqlite3` in the checkout by default; pass `--data-dir` to point
it to a different local data folder. MCP uses local SQLite storage. For a
cloud-backed deployment, use an explicit local Desktop copy if you want MCP
access; browser-only `file:`/localStorage logbooks are not supported.

## Self-hosted in Docker

The standard Docker image already contains the MCP dependency and server script.
Rebuild and start the existing Compose service, then use this `stdio` command
from a client that can access the Docker host. Substitute the absolute Compose
project directory:

```text
docker compose --project-directory /path/to/desktop exec -T selfhostable-fishing-logbook python /app/mcp_server.py
```

Set `docker` as the client command and pass each remaining token as a separate
argument. `-T` is required so a TTY does not interfere with MCP messages. The
server reads the same `/app/data` bind mount as the running app; no new port is
needed. The Docker MCP process and the self-hosted web app therefore share the
Settings permission file and SQLite logbook. Use only with a trusted client that
already has Docker access.

## Tools

| Tool | Use |
| --- | --- |
| `list_trips` | Find saved trips, newest first, with separate landed and lost totals. |
| `get_trip` | Look up a trip by ID for saved times, conditions, and totals. |
| `list_catches` | List fish records by trip ID or species. `outcome` is `landed` (default), `lost`, or `all`. Includes quantities, recorded measurements, and linked lure/bait when known. |
| `summarize_catches` | Count trips, landed fish, and lost fish, with a species breakdown. |
| `list_trip_references` | Find saved waterbodies, launches, anglers, expeditions, gear, spots, drifts, experiments, and method/species choices. Use `query` to match part of a name or ID, and provide `location_id` when listing launches. |
| `list_trip_setups` | List a trip's setup revisions, timing, gear and angler IDs, leader strength, bead and float rig fields, and experiment assignments. Catch and lost-fish rows can be linked to these setups by `setupLineId`. |
| `preview_trip` | Validate a proposed trip and return the record and measurement units for review. Available after enabling trip access in Settings > MCP & AI. |
| `create_trip` | Save the reviewed preview as one new trip and return its saved ID and fish totals. Available after enabling trip access in Settings > MCP & AI. |

List and summary tools accept an optional `filters` object, for example
`{"start_date":"2026-07-01","end_date":"2026-07-31","waterbody":"Lake Erie","method":"Trolling"}`.
Dates are inclusive and trip text filters match case-insensitively and exactly.
Use `location_id`, `launch_id`, `expedition_id`, `target_species`, and
`weather_front` for narrower searches. Weather-front values are `pre-front`,
`during-front`, `post-front`, `no-front`, and `unclassified`, following the app's
automatic classification. Saved in-progress trips and drafts are included.
`list_catches` matches its `species` filter against landed or possible species.
Missing quantities count as one and results keep lost fish separate. Interpret
measurements without explicit units using the returned unit preferences.

Lists default to 20 rows (`limit` accepts 1–100). Pass the returned `next_offset`
as `offset` with the same filters to retrieve the next page. A `null` offset
means there are no more rows. Summary totals cover the full filter selection
regardless of the species page.

Example questions: “How many walleye did I land on Lake Erie last July?” and
“Which lures were recorded for landed fish on my most recent trolling trip?”

## Enable trip creation

Open Desktop Settings > MCP & AI and turn on **Allow AI clients to create
trips**. Restart the MCP client session so it discovers `preview_trip` and
`create_trip`. Turning access off blocks pending previews and future writes in
an already connected session. This permission is stored locally in
`data/mcp-settings.json`, beside the local database, and is not part of a
logbook archive or the mobile sync.

1. Use `list_trip_references` to find the waterbody ID and the saved method and
   species names. Look up launches under the selected waterbody. Use the app to
   add a waterbody, angler, gear item, or choice needed for the entry.
2. Call `preview_trip` with a `trip` object. Required fields are `date` in
   `YYYY-MM-DD` format, `locationId`, `method`, and `targetSpecies`. A trip can
   also include launch and expedition IDs, angler IDs, local clocks in `HH:MM`
   format, notes supplied by the user, recorded water temperature and
   thermocline depth, setup rows, and fish. A trip with both clocks uses their
   overnight-aware interval minus any supplied idle hours. Leave unknown
   details blank. Each landed catch or lost fish is a separate record. Use
   `species` on landed catches and `possibleSpecies` on losses when known. Use
   each setup's request-local `key` as the fish's `setupKey` for a stable link.
3. Review the preview with the user and call `create_trip` with the returned
   `preview_id` after approval. Use the MCP client's tool approval controls if
   it provides them. The same preview ID returns the existing trip on a retry
   within the session. If another save changes the logbook before creation,
   preview again so the user can review against the latest saved data. Previews
   are kept in the current MCP process, up to 32 at a time. If the connection
   drops during a save, look up the trip by its preview ID before trying again.

The saved trip appears in the Desktop logbook on reload. Creation uses the
canonical v2 document, so the trip can be transferred to mobile using the
existing trip transfer or archive flows. MCP writes are limited to appending
one trip per call. Live trip control, weather fetching, media handling, gear
library changes, account and sharing actions, and the full Stats reports use
their existing app workflows.
