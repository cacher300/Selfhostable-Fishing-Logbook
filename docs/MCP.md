# Set up Fishing Logbook MCP with AI

Fishing Logbook Desktop for Windows exposes `http://127.0.0.1:<port>/mcp`
while the app is open. In Settings → Data & backups → MCP & AI, copy the exact URL or setup
prompt and give it to your AI client. The endpoint listens only on this PC; it
does not need the `FishingLogbook.exe` path. The self-hosted website has a
separate endpoint at `http://fishing.logbook/mcp`.

## Setup prompt

```text
Help me connect Fishing Logbook Desktop to an AI client. I am not technical. First ask which client I use, then guide me through only that option in plain language, one action at a time. Wait for me to confirm each action.

This is the installed Windows desktop app on this PC. It exposes this local MCP URL while open: <copy the Local MCP URL shown in Fishing Logbook Settings → Data & backups → MCP & AI>. Do not ask for an executable path or suggest Docker, VS Code, Python, a source-code install, or a public server. Keep the connection on this PC.

For Codex, configure a remote MCP server entry with the local URL and require approval for `create_trip`.

For Claude Desktop, use a local stdio-to-HTTP bridge such as `mcp-remote` if the installed client does not accept an HTTP MCP URL directly. Preserve other server entries already in its config. Do not use Claude's hosted custom connector for a localhost URL.

For ChatGPT, use OpenAI Secure MCP Tunnel with the local URL and `--mcp-server-url`. Keep the tunnel client running on this PC and do not expose the app to the internet. This requires custom MCP access in my ChatGPT workspace. Guide me through the official setup and workspace linking. Never ask me to paste an API key, password, or other secret into this chat; explain how to enter secrets locally if needed.

Once connected, Fishing Logbook can find saved trips, recorded conditions, catches and lost fish, saved places and people, tackle, and trip setups. Example asks: “Show my last three Lake Ontario trips and conditions,” “How many walleye did I land and lose on Lake Erie last July?” and “Which lures and leader strengths were linked to fish on my last trolling trip?”

Looking up records is available by default. Saving a new trip is optional: I must enable “Allow AI clients to create trips” in the app, review the preview, and explicitly approve the save.

Use the official ChatGPT tunnel guide if needed: https://developers.openai.com/api/docs/guides/secure-mcp-tunnels
Use the official Claude local server guide if needed: https://modelcontextprotocol.io/docs/2026-07-28/develop/connect-local-servers
```

## What you can ask with MCP connected

| What it can do | Example prompt |
| --- | --- |
| Find trips by date, waterbody, method, or target species | “Show my trolling trips on Lake Ontario last September.” |
| Look up a trip’s times, saved conditions, and totals | “When did I fish on my last Lake Erie trip, and what conditions did I record?” |
| Look up fish, sizes, and lures or bait | “List the walleye I landed on that trip and show recorded lengths and lures.” |
| Summarize landed and lost fish by species | “How many walleye did I land and lose on Lake Erie last July?” |
| Find saved launches, anglers, gear, spots, and other logbook entries | “Which launches have I saved for Lake Erie?” |
| Review setup revisions, deployment times, and linked catches | “On my last trolling trip, which lures and leader strengths were linked to landed fish?” |
| Preview and save a new trip when you enable trip creation | “Preview a trolling trip from these notes. Ask me for any missing required details. Show me the preview and wait for my approval before saving.” |

The connection starts with permission to look up records. To add new trips,
turn on **Allow AI clients to create trips** in **Settings → Data & backups → MCP & AI**, then
restart your MCP client. Review the proposed trip before asking the AI to save
it. Only share places, names, and trip details you are comfortable sending to
your AI provider.

## Tool reference

| Tool | Use |
| --- | --- |
| `list_trips` | Find saved trips, newest first, with separate landed and lost totals. |
| `get_trip` | Look up a trip by ID for saved times, conditions, and totals. |
| `list_catches` | List fish records by trip ID or species. `outcome` is `landed` (default), `lost`, or `all`. Includes quantities, recorded measurements, and linked lure/bait when known. |
| `summarize_catches` | Count trips, landed fish, and lost fish, with a species breakdown. |
| `list_trip_references` | Find saved waterbodies, launches, anglers, expeditions, gear, spots, drifts, experiments, and method/species choices. Use `query` to match part of a name or ID, and provide `location_id` when listing launches. |
| `list_trip_setups` | List a trip's setup revisions, timing, gear and angler IDs, leader strength, bead and float rig fields, and experiment assignments. Catch and lost-fish rows can be linked to these setups by `setupLineId`. |
| `preview_trip` | Validate a proposed trip and return the record and measurement units for review. Available after enabling trip access in Settings > Data & backups > MCP & AI. |
| `create_trip` | Save the reviewed preview as one new trip and return its saved ID and fish totals. Available after enabling trip access in Settings > Data & backups > MCP & AI. |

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

Open Desktop Settings > Data & backups > MCP & AI and turn on **Allow AI clients to create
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

## Connect to the self-hosted website

The self-hosted web app serves MCP Streamable HTTP at `http://fishing.logbook/mcp` on the same origin as the Trips page. Use this endpoint from MCP clients that can reach the trusted local network. A hosted AI service outside that network cannot reach this private hostname directly; keep remote access behind the documented authenticated HTTPS reverse proxy or use an approved secure tunnel. The endpoint has no separate login and follows the website's existing network boundary. Add alternate hostnames with `FISH_MCP_ALLOWED_HOSTS`.
