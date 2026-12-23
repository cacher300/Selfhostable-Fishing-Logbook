# Ask AI about your Fishing Logbook Desktop trips

Fishing Logbook Desktop for Windows includes a connection called MCP. Connect
it to Claude Desktop on the same PC to ask about your saved trips, catches,
places, and tackle in plain language. You can also let Claude prepare a new
trip for you to review and save.

## Connect Claude Desktop on Windows

1. Open Fishing Logbook and save a trip. Open Claude Desktop on the same PC.
2. In Claude Desktop, go to **Settings → Developer → Edit Config**. If File
   Explorer opens, open the selected configuration file in Notepad. On Windows,
   the file is also available at
   %APPDATA%/Claude/claude_desktop_config.json.
3. Paste the example below if the file is blank or only contains {}. If you
   already have connections, add the fishing-logbook entry inside the existing
   mcpServers section and keep the other entries.
4. Replace C:/Apps/FishingLogbook.exe with the actual location of your app.
   To find it, right-click FishingLogbook.exe in File Explorer and choose
   **Copy as path**. Use forward slashes as in the example and keep one pair of
   quotation marks around the path.

```json
{
  "mcpServers": {
    "fishing-logbook": {
      "command": "C:/Apps/FishingLogbook.exe",
      "args": ["--mcp-stdio"]
    }
  }
}
```

5. Save the file, quit Claude completely, and reopen it. Start a conversation and
   ask, “Use Fishing Logbook to show my last three trips.”

The Windows app includes the connection. Claude can read your saved trips even
when Fishing Logbook is closed. If you keep your logbook in a custom folder,
add "--data-dir", "C:/Path/To/LogbookData" after "--mcp-stdio" in the args
list, using the folder where Fishing Logbook saves your records. See the
[Claude Desktop setup guide](https://modelcontextprotocol.io/docs/2026-07-28/develop/connect-local-servers).

## Connect ChatGPT to Fishing Logbook Desktop

Claude Desktop can start Fishing Logbook on your PC. ChatGPT runs online, so
it needs a way to reach the app. OpenAI’s Secure MCP Tunnel can connect
ChatGPT to the same installed Windows app while keeping the logbook off the
public internet. Tool results are sent to ChatGPT when you ask a question.

1. Check that your ChatGPT workspace allows custom MCP plugins. Open
   [OpenAI Platform’s Tunnels page](https://platform.openai.com/settings/organization/tunnels),
   create a tunnel, associate it with your ChatGPT workspace, and copy its ID.
2. Download the [Windows tunnel client](https://github.com/openai/tunnel-client/releases/latest)
   and extract the ZIP on the PC where Fishing Logbook is installed. Create a
   restricted [runtime API key](https://platform.openai.com/settings/organization/api-keys)
   with permission to read and use the tunnel. Keep the key private.
3. Open PowerShell in the extracted folder. Paste the following commands,
   replacing the example ID and path with your own. The first line asks for
   the key and hides it as you type. Use the same Windows account you use for
   Fishing Logbook.

```powershell
$env:CONTROL_PLANE_API_KEY = Read-Host "Paste your tunnel runtime API key" -MaskInput
.\tunnel-client.exe init --sample sample_mcp_stdio_local --profile fishing-logbook --tunnel-id YOUR_TUNNEL_ID --mcp-command '"C:/Apps/FishingLogbook.exe" --mcp-stdio'
.\tunnel-client.exe doctor --profile fishing-logbook --explain
.\tunnel-client.exe run --profile fishing-logbook
```

4. Leave the PowerShell window open. In [ChatGPT Plugins](https://chatgpt.com/plugins),
   select **+ → Add custom MCP server** and name it **Fishing Logbook**. Under
   **Connection**, choose **Tunnel** and select your tunnel or paste its ID.
   Choose **No authentication** for the bundled logbook tools, which use the
   tunnel and workspace access controls. Review who can use the connection
   before granting anyone else access to your logbook.
5. Create and install the plugin. Start a new conversation, type
   **@Fishing Logbook**, select it, and ask “Show my last three trips and
   how many fish I landed on each.”

If the tunnel is missing from ChatGPT, check that it is associated with the
same workspace and that your account has permission to use it. See
[OpenAI’s Secure MCP Tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
and [ChatGPT connection instructions](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).

### Use ChatGPT with a trip report

If your workspace lacks custom MCP access, open a saved trip in Fishing Logbook, choose **Share
Trip**, and copy or download the text report. Paste the text or attach the TXT
file in ChatGPT. Include only the records and details you want to share.

> Use the trip report I’ve shared. Summarize the outing, keep landed and lost
> fish separate, and list the lures and depths that were recorded. Leave
> missing details blank.

You can share more than one report to compare the outings you provide.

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
turn on **Allow AI clients to create trips** in **Settings → MCP & AI**, then
quit and reopen Claude Desktop. Review the proposed trip before asking Claude
to save it. Only share places, names, and trip details you are comfortable
sending to your AI provider.

## Tool reference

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
