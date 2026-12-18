# Architecture

## System Context

Selfhostable Fishing Logbook is a small single-process web application for one trusted operator or household. Flask serves a plain-JavaScript single-page interface, proxies environmental APIs, and reads/writes a SQLite logbook. Uploaded media stays on the local filesystem.

```mermaid
flowchart LR
  Browser["Browser SPA"] -->|"GET/PUT logbook"| Flask["Flask server"]
  Browser -->|"upload/list/claim/delete"| Flask
  Browser -->|"weather/marine/astronomy query"| Flask
  Browser -->|"Great Lakes `/api/v1` conditions"| SiteAPI["Great Lakes Trolling API"]
  Flask -->|"logbook sync `/api/v1/sync`"| SiteAPI
  Flask --> SQLite["data/logbook.sqlite3"]
  Flask --> Media["data/uploads/*"]
  Flask --> OM["Open-Meteo APIs"]
  Flask --> SS["SunriseSunset.io"]
  Browser --> Tiles["Leaflet basemap tiles: OpenStreetMap, CARTO, Esri World Imagery"]
  Backup["Host cron backup"] --> SQLite
  Backup --> Media
  Backup --> NAS["Optional NAS target"]
```

## Runtime Components

### Frontend

`templates/index.html` composes routed screens, dialogs, and row templates from feature partials under `templates/partials/`. Flask renders the composition at request time and links the built bundle through `asset_url()` (content-hashed URLs from `static/dist/manifest.json`). `standalone.html` is generated from the same template for direct-file fallback, reached through the small root `index.html` bootstrap.

The browser code is ES modules under `static/js/`, bundled by esbuild (`npm run build`) with Leaflet, esri-leaflet, html2canvas, and the Roboto font from npm; no CDN is used. `main.js` imports every module and then calls each module's `setup()` (event wiring and other load-time work) in a fixed order.

- `app-state.js`: the read-only `state` document plus `ui` for UI-only state. `store.js`: the only writer ? `commit(mutate)` validates a changed copy against the shared schema, saves the whole document with `PUT /api/logbook` and `If-Match` (skipping the request when nothing changed) and installs it; `replaceState` installs server documents. `actions.js`: named domain changes (trips, gear with reference cleanup, locations, expeditions, checklists, spots, settings). Development/test bundles deep-freeze `state`; ESLint rejects mutations of it.
- `app-normalization.js`, `app-defaults.js`: validation and defaults from the generated shared-schema module `generated/logbook-schema-rules.js`. `app-units.js`: measurement display and unit conversion.
- `html.js`: the auto-escaping `html` tagged template, `joinHtml`, and `setHtml`/`insertHtml` ? the only way markup reaches the DOM (ESLint forbids direct `innerHTML`).
- `router.js`: keeps the URL in sync with the visible view (`pushState`, `popstate`, reload keeps the view).
- `app.js`, `app-control-events.js`, `app-delegated-events.js`: startup plus direct and delegated event wiring.
- Editing forms are draft-driven. The trip editor (`trip-editor.js`, `trip-rows.js`, `trip-save.js`, `form-utils.js`, `trolling-spread.js`) keeps `ui.tripDraft`, gear dialogs keep `ui.gearDraft`, and settings editors keep drafts on `settingsUi`. `draft-binding.js` is the only code that reads control values (from the input/change event) and writes them into the draft; programmatic changes use its helpers (`updateTripField`, `updateTripRow`, `insertTripRow`, `removeTripRow`, `replaceTripRows`, and the gear/settings equivalents) and re-render from the draft. Options, labels, visibility, and estimates are computed from drafts. Saves build records only from drafts through pure, source-aware normalizers (`trip-draft.js`, `gear-draft.js`, `settings-draft.js`) that keep untouched fields, additive properties, and absent optional fields exactly as stored. `tests/trip-draft-guards.test.mjs` and `tests/control-read-guard.test.mjs` enforce this.
- `locations.js`, `location-weather.js`: mapped locations and environmental enrichment.
- `photos.js`, `gallery.js`: metadata extraction, upload assignment, gallery, cleanup.
- `gear-core.js`, `gear-pickers.js`, `gear-dialogs.js`, `gear-draft.js`, `gear-inventory.js`: gear media/naming, custom selectors, draft-driven editor dialogs and their normalizers, inventory rendering.
- `dashboard.js`, `stats-*.js`, `leaderboard.js`, `personal-bests.js`: trip lists and analytics.
- `maps.js`, `trip-summary.js`, `trip-report.js`, `trip-timeline.js`, `trip-sharing.js`: maps, summaries, reports, sharing.
- `settings-core.js`, `settings.js`, `settings-fields.js`, `settings-locations.js`, `settings-draft.js`, `saved-setups.js`, `checklists.js`: preferences, import/export, editable option groups, spots and private locations, all draft-driven with autosave built from their drafts.

HTML IDs/classes and `data-*` attributes remain internal APIs shared by templates, renderers, CSS, and tests.

#### Global Map layers

`maps.js` offers Standard (OpenStreetMap), Dark and Minimal (CARTO), and Satellite (Esri World Imagery) basemaps. Dark is the default for new desktop map instances. The main Fish Map and catch detail map restore the style saved in browser storage. Satellite tiles show Esri and data-provider credits in the Leaflet attribution control. The map also always draws original NOAA NCEI Great Lakes depth shading from the bundled rasters described by `static/data/bathymetry/manifest.json`, so open water is never blank. The public manifest is explicitly allowlisted by `pages.static_files`. The shading has its own pane (z-index 210), just above the basemap and below NOAA charts, Great Lakes model overlays, the satellite photo, and every other layer and marker; a failed image is recreated on the next map move. **Show depth contours** uses the stepped v2 viewport tiles from the configured Great Lakes Trolling API. It loads their versioned URL from `/api/v1/bathymetry/tiles/manifest` and shows a depth scale in the selected map units. The API receives the visible tile coordinates while depth contours are enabled. **Show contour lines** separately loads view-relevant GeoJSON through `/api/bathymetry/contours/{lake}`. The depth-contours pane (420) sits above NOAA charts and Great Lakes model overlays, with contour lines (430) above it. Both depict static bottom depth. Animated current, wave, and wind particles use a WebGL2/WebGL canvas renderer with a 2D canvas fallback; its water-mask clipping stays in the GPU pass and the canvas does not intercept map clicks.

### Backend

`server.py` is only the entry point: it builds an `AppConfig` from the environment once (`backend/config.py`) and calls `create_app(config)` in `backend/app_factory.py`. Tests and tools pass their own `AppConfig` instead of patching module globals.

- `backend/routes/`: Flask blueprints for the SPA shell, logbook, logbook sync, media, and weather, astronomy, and bathymetry endpoints. Great Lakes conditions come from the public API directly.
- `backend/storage/`: the `LogbookStore` and `MediaStore` interfaces (`base.py`), chosen once by `create_storage(config)`. `local.py` is SQLite plus the on-disk uploads tree; `cloud.py` holds the unchanged Cloudflare Worker behaviour and is only selected when `FISH_STORAGE_BACKEND=cloud` and `FISH_CLOUD_API_URL` are set. `media_transaction.py` stages, promotes, and rolls back file operations for archive import, Shared Trip import, and photo-queue claim/copy.
- `logbook_store.py`: v2 validation ? the shared JSON Schema (`schema/logbook.schema.json`) plus semantic rules JSON Schema cannot express.
- `logbook_repository.py`: SQLite I/O and revisions.
- `archive_service.py`: whole-logbook archive export and import validation. `shared_trip_archive.py`: one-trip Shared Trip ZIPs.
- `media_service.py`: `UploadLibrary` (paths, sidecars, previews for one uploads tree) and pure media helpers (references, captions, EXIF, HEIF conversion, private-location scrubbing).
- `weather_service.py` and `bathymetry_service.py`: server-side weather and depth lookups. Great Lakes forecast layers, history, point readings, stations, and animation data are requested by the browser from the configured Great Lakes API host.
- `request_security.py`: session-backed CSRF protection for mutating requests.
- `sync_service.py`, `sync_merge.py`, `sync_patch.py`, `sync_client.py`: logbook sync with the Great Lakes Trolling website (see [Logbook sync](#logbook-sync)).
- `backend_config.py`: static constants, loaded from `schema/constants.json` and `schema/default-logbook.json` where shared with the browser and mobile app. `frontend_assets.py` resolves the built bundle URLs.

The optional [MCP server](MCP.md) runs as a separate stdio process. It uses the
same repository and validation code to read committed SQLite snapshots without
going through Flask or opening a network listener.

Flask runs threaded locally and under gunicorn (2 workers) in Docker. Concurrent saves are safe: every write carries the revision it was based on and a stale write is refused with `412` instead of silently overwriting (last-write-wins no longer applies).

### Persistence

The application stores its logbook in `data/logbook.sqlite3`. Top-level collections such as `lures`, `locations`, and `trips` are individual SQLite rows with ordered JSON payloads, preserving their nested setup, catches, people references, weather snapshots, and media references. `settings`, the schema version, a monotonically increasing `revision`, and unknown top-level properties are stored as metadata rows. The validated document is cached in memory per revision, so reads that only need the current document (page theme, captions, reference guards) do not re-parse or re-validate SQLite.

Media files are stored separately by category. Each file may have `<filename>.json` metadata and `_previews/<stem>.jpg`. Archive export includes the v2 logbook and media binaries in one ZIP.

SQLite document reads use an explicit read transaction so metadata, collection
rows, and the returned revision come from the same snapshot while another worker
saves. The connection context manager alone does not start a SELECT transaction.

Desktop combo deletion resolves missing rod/reel IDs on historical setup and fish
records before clearing the combo reference. It removes matching saved setup and
spread rows, drops empty presets, and clears their defaults in the same commit.
Other fields and surviving rows retain their additive properties.

The desktop report displays imported mobile live events in trip-relative order,
including times after midnight. This changes only desktop rendering and deletion
actions; the canonical v2 document and mobile storage/archive contracts are
unchanged. Mobile keeps its own native gear-deletion workflow.

## Request and State Flows

### Startup and save

1. The browser requests `/api/logbook`.
2. Flask validates the v2 SQLite document and returns it without runtime reshaping.
3. The browser validates the v2 document and renders all views.
4. A mutation updates in-memory state.
5. `store.commit(mutate)` applies the change to a copy, validates it against the shared schema, saves the whole document with `PUT /api/logbook` and `If-Match`, and only then installs the copy as the new state and caches it in localStorage. A `412` means another tab or device saved first; the browser keeps its last persisted state and asks the user to reload.

If the database cannot be opened or contains an unsupported document, Flask still
serves the normal shell with a degraded-mode warning. The browser uses its valid
cached document when available, otherwise the browser's built-in starter state. The
original database is left untouched, and ordinary saves return `503` until an
explicit archive import repairs the storage.

When opened via `file:`, commits skip the server and only update localStorage. This is fallback persistence, not feature-complete offline operation.

### Trip weather

1. A selected launch or waterbody supplies coordinates.
2. The browser selects forecast if the trip ends today or later on the local calendar, and archive otherwise.
3. Flask forwards allowlisted query keys to Open-Meteo; marine and astronomy use separate proxies.
4. The browser compares provider-local hourly timestamps with trip and catch clocks, including overnight trips. Missing readings are excluded, not counted as zero. Wind directions use a circular mean. The three-hour pressure change ends at the last valid pressure in the trip window.
5. A failed catch GPS lookup preserves that catch's saved weather and does not discard successful trip or other catch readings. Trip saves can proceed if providers fail. A superseded preview cannot replace newer weather.

The trip editor also fills an empty water-temperature field from a Great Lakes surface reading at the selected launch or waterbody pin when one is available. Past trip times use saved readings; near-future times use the forecast. Manual values are preserved, and unavailable readings do not affect saving.

### Great Lakes current inspection

1. The operator selects a lake, a Great Lakes layer, a forecast time, and a map depth. `great-lakes-conditions.js` renders the available raster or particle overlay.
2. A map click opens the depth popup in `maps.js`. Bathymetry fills in FOW when available; every wet point offers **Water column**, and the Underwater currents layer also offers **Current by depth**.
3. The Water column button requests the temperature profile from the configured Great Lakes API host. Current by depth requests `/api/v1/point` and reads the `currentProfile` result, which returns available depths, velocity, speed, and flow direction.
4. The dialog orders the readings from shallow to deep and shades the row nearest the selected map depth. The popup and profile are derived views; they do not change the logbook document.

### Media

1. The browser parses supported EXIF/QuickTime metadata.
2. Multipart upload sends the file and JSON metadata.
3. Flask validates category/extension, assigns a UUID filename, creates an image preview when possible, and writes a sidecar.
4. The returned reference is embedded in the logbook document.
5. Queue claim moves the file to a final category. Orphan detection compares disk items with recursive logbook references.

### Logbook sync

Desktop and mobile share one logbook through a *vault* on the Great Lakes Trolling website (`/api/v1/sync`). The website is a relay, not a store: it holds each revision's changes (and a whole v2 document only while a device needs one) and uploaded media only until every connected device has acknowledged them, and never longer than 24 hours. It does not merge or interpret records. Each device holds its own revocable token, and other devices join with a single-use pairing code that lasts 10 minutes. The revision number and device list stay on the website so devices can tell what they have missed.

Only changes travel. `sync_patch.py` turns two documents into a list of `set`, `remove` and `order` changes addressed by the same paths as merge conflicts (record ids within lists), applies such a list strictly, and computes a digest of a document's canonical JSON. `Mobile/src/domain/services/logbook-sync-patch.ts` implements the same rules and must produce byte-identical canonical JSON, so both apps agree on the digest. A whole document is uploaded only for the first upload and for a copy that continues from an older revision, and shared as a snapshot when the website asks for one.

1. `static/js/sync.js` starts a sync only from a Settings > Logbook Sync action: Start syncing, Join, Sync now, Add a device (a sync so the website asks this computer for a copy for the joining device; if that sync first had to catch up, it syncs once more to leave the copy), or a conflict switch. Nothing syncs on a timer, after an edit, or when the page is reopened; the page only reloads the sync status. A result with pending transfers (another device is waiting for a copy, or photos are still to be sent or received) tells the user to choose Sync now again later. Flask runs the sync in a background thread (`sync_service.py`), and a lock file in `<data_dir>/sync/` allows only one at a time across Gunicorn workers.
2. The service asks the website for anything newer than its base revision and applies the changes it receives to the base, or to the full copy the website sends when that is smaller or the base cannot use the stored changes. The result must match the digest of the last change; otherwise the service downloads a full copy instead. `304` means nothing changed; if the website then asks for a share (`X-Sync-Share: 1`, because a device cannot use the stored changes or a pairing code is open), the computer uploads a full copy of the latest revision with `PUT /logbook/snapshot`. When the website no longer holds what this computer needs, the service waits for a device that has the latest revision (`waitingFor`) instead of overwriting it; local edits are kept and are merged once that device shares. If no remaining device has newer changes (`canUpload`), this computer's copy becomes the latest.
3. The service three-way merges the local document and the website copy (`sync_merge.py`) against the last document both agreed on (`<data_dir>/sync/base.json.gz`). Records are matched by `id`. Fields changed on only one side are taken from that side. Same-field edits keep this computer's value and are listed as conflicts the user can switch. Edit-versus-delete keeps the record. Additions keep their position relative to neighbours. If the website copy continued from an older revision than this computer's base (`forked`), the merge runs without a base so nothing newer is deleted. The merge then repairs referenced records that were deleted and duplicate names, and validates the result with the server's v2 rules. An invalid result is never saved.
4. Media added here is uploaded when other devices are connected, along with any media other devices ask for (`wanted`). The changes from the website's latest revision to the merged document are uploaded with `PATCH /logbook`, `If-Match` and the merged document's digest (a whole document goes with `PUT /logbook` and `X-Sync-Base`). If another device uploaded first (`412`), the sync starts again. A full website (`507`) leaves the remaining media for a later sync.
5. Media this computer lacks is downloaded while the website holds it, and the merged document is saved locally through `import_shared_media` with the usual revision check. If the user saved in the meantime, the sync merges again, so the edit is not lost. Only then is the merged document recorded as the new base, and the service acknowledges the revision, the media it received, and the media it still wants, so the website can delete what every device has. Until an acknowledgement succeeds (for example after a failed request, a rejoin or an interrupted sync), each sync checks every referenced file again and repeats it.
6. When the sync finishes, the browser reloads the logbook through `store.exclusive()`, which waits for queued saves first.

Each device keeps local media versions alongside the base, not in the shared document. Desktop reuses a cached checksum when file identity, modification time and size match; cloud storage uses the object ETag. If an original changes under an existing storage key, sync gives the replacement a fresh key without changing the attachment ID or display name. Only the changed file and its reference need sending. Desktop also includes new file-backed Photo Queue items and retires queue files removed by a synced inbox edit.

Settings flags local edits, names the other devices that still need **Sync now** as of the last check, and keeps the detailed change list below the sync controls.

Sync has no overwrite direction. An empty device receives the populated logbook. **Delete trip** saves the removed ID in the optional `deletedTripIds` string array in the same commit. Ordinary saves cannot drop trips without that action. A missing trip without a new marker is filled from the common base before merging; a concurrent edit wins and clears the marker. First sync and recovery never apply old markers to existing trips. An explicit `.logbook` import still replaces the local document and media, but does not import deletion instructions. Replacing a reviewed `.trip` keeps the destination ID.

**Fix a sync problem** can merge missing records from the local base or the single pre-removal snapshot (`sync/before-removal.zip`). Sync stops on suspicious bulk losses or if it cannot save that snapshot. The snapshot also holds queue originals retired by that sync, not a complete media library. The next removal can replace the snapshot; disconnecting clears both copies. Export a separate `.logbook` for a durable backup.

The vault is not end-to-end encrypted: while the website holds a copy, the website operator can read it. In cloud storage mode (`FISH_STORAGE_BACKEND=cloud`) the sync state still lives in the local data directory.

### Great Lakes conditions API

The desktop and mobile apps use the same public Great Lakes Trolling `/api/v1` service. `static/js/noaa-api.js` maps the desktop UI's layer, point, station, river, animation, model-point, and history requests to that API. The manifest supplies update versions; image and frame URLs from responses are resolved against `GREAT_LAKES_API_URL`, which defaults to `https://greatlakestrolling.com`.

Map temperature inspections, including currents with water temperature as the background, use the direct point value when available. At a shoreline point where that value is missing, a valid water-column profile can supply its closest depth; the popup identifies the model point coordinates so the nearby estimate is clear. This fallback stays off during saved-frame animation because the profile endpoint is not pinned to that frame, and missing data is shown explicitly.

For a cleaner raster display, `great-lakes-palette.js` uses the service's grayscale value images and fitted palette. Temperature, air-temperature, wave, wind, and radar maps get a light palette-space blur that restores the original shoreline alpha. Static value rasters for temperature, air temperature, waves, and wind also use alpha-weighted, front-preserving multiscale debanding at half resolution; animations use the palette-space blur without the extra debanding pass. If value-image decoding fails, the original service image remains visible. This is display-only and does not change model readings or trip data.

The Flask app no longer exposes its own Great Lakes forecast/history routes or starts a NOAA refresh worker. Its bathymetry endpoints remain for local contour lookups and per-lake depth calibration. Flow clipping uses the bundled NOAA water masks in `static/data/bathymetry/wave-mask/`.

### Great Lakes upwelling and downwelling

The public API provides the "Upwelling & downwelling" evidence layer and point readings. NOAA does not publish vertical velocity; the layer identifies temperature patterns consistent with coastal water replacement and reports a dimensionless evidence index.

Forecast animation uses up to five days of published model hours at three-hour steps; the wave model stops at 48 hours. The browser requests animation indexes and frames from the public API. The forecast date and time sit below the forecast slider.

### Great Lakes bottom temperatures

The Bottom temperatures layer requests `/api/v1/layers/bottom-temperature` and uses the existing temperature palette, legend, units, and fixed/fitted color preference. The public service chooses the deepest valid reading independently for each wet cell, constrained by model bathymetry when available. It covers all five lakes, including Michigan and Huron through their shared model. Click readings use `/point/bottom-temperature` and report both temperature and selected model depth. Animation clicks forward the displayed saved frame's `frame` and `inputs` identifiers. The depth slider is hidden and ignored; history is disabled because bottom maps are not archived. Bottom temperatures are not surface measurements, so their metadata is not passed to surface buoy coloring or trip-temperature autofill.

### Great Lakes air temperature

The Air temperature layer uses NOAA HRRR 2 m air temperature from the public `/layers/air-temperature` endpoint, not the lake water model. Responses and saved animation frames contain both regional `rasters` and lake-clipped `lakeRasters`; the Coverage selector defaults to Region and selects the corresponding array without another API request. `noaa-api.js` resolves image/value URLs in both arrays. The temperature unit preference controls C/F labels, but the palette kind is independent (`air-temperature`), with a fixed −40–50 °C range or a locally fitted visible range. Neither air metadata nor air palette ranges recolor surface buoys or populate trip surface water temperatures.

Air freshness reads `/api/v1/status` with an independent status cache and `airTemperatureVersion`; GLOFS/wave updates cannot invalidate or conceal HRRR updates. The status summary updates remaining-horizon controls before requesting a layer. When `lakeCoverageAvailable` is false, Lakes only shows an explicit coverage error and no overlay, including animation, instead of treating the empty coverage as success or substituting regional imagery.

Depth and history are disabled. Forecast choices respect `metadata.forecastHours` and the remaining `metadata.maxForecastHour`, never exceeding 48 hours. Animation uses only the available index frames, with no synthetic final-frame padding. Air snapshots step without crossfading/interpolation so `/point/air-temperature` can inspect the exact displayed hour and saved `frame` / `inputs`; failed or unidentifiable pinned readings remain unavailable rather than falling back to the live run. Point cards identify HRRR, 2 m height, and valid time without offering a water-column profile.

### Great Lakes river mouths

The Rivers data-point toggle (`static/js/rivers.js`, wired in `great-lakes-points.js`) requests `/api/v1/rivers` and places one marker at each river's mouth, never at the gauge. The marker colour and arrow follow the 24-hour flow trend, or the water-level trend for rivers without a flow gauge; readings older than 48 hours show a neutral marker. Pop-ups list only the measurements the river's gauges report, with the gauge's distance upstream and reading age, and lazily load `/api/v1/rivers/<id>` for a seven-day chart drawn with the station sparkline. The list refreshes every 10 minutes while the toggle is on, and the toggle state is stored as `logbook.greatLakesRivers`. Units follow the map unit system and re-render on `map-units-changed`. River markers stay visible during forecast animation because they are observations unrelated to the forecast frame.

### Great Lakes past 90 days

Forecast animation matches a water-temperature background to each current frame by forecast hour rather than by list position. Frame events include the corresponding temperature metadata. Buoys are hidden while animation is active, including when paused, and restored on stop without changing the user's stations setting.

Station markers use the temperature palette when a recent surface or depth water-temperature reading is available. Recent wave/current-only readings use fuchsia; stations without recent supported readings remain gray. Depth readings remain labeled as depth temperatures in the marker and station card.

Station history popups plot the standard surface/depth temperature, wave, and current series plus every numeric GLOS measurement returned in `series[]`. The charts suppress isolated extreme outliers and show five value ticks and five dates on the axes.

Great Lakes Trolling warms station readings and archive series in the background. If `seriesStatus.partial` is true, the history response can include cached readings while an archive is warming or unavailable. The optional station-level `activityStatus` describes all measured variables, and `glos.activityStatus` describes water-temperature reporting.

Playing starts the next image's linear fade immediately, lasts for the entire frame interval, and starts the following fade without a hold. Older images are hidden instantly at the handoff so their cleanup cannot fade the map through. Current particles keep their trails and interpolate the eastward/northward velocity between the adjacent forecast grids. Reduced motion keeps discrete frame steps.

The map's "Past 90 days" choice offers only the timestamps the website has saved, currently four samples per day (six hours apart): each layer's surface map, point readings and water-column profiles (with the thermocline), and station readings, plus a 90-day chart in each station popup. The desktop app does not keep this history locally: the browser requests it directly from the Great Lakes Trolling `/api/v1/history` endpoints at `GREAT_LAKES_API_URL` (default `https://greatlakestrolling.com`). Historical data needs a connection to that API host.

### Great Lakes waves

Wave rasters, readings, and animation frames come from the public API. The desktop renders NOAA direction arrows or animated flow and clips flow to the bundled water-mask imagery. Wave colours are refitted to the view in great-lakes-palette.js: blues are reserved for calm water under 2 ft, and red marks 8 ft or the highest wave on screen when bigger. Flow particle speed follows wave height (particle-speed.js): still at flat water, creeping when calm, and full speed at 8 ft.

### Great Lakes wind

Wind payloads carry GFS particle points plus asters[] that shade each lake by wind speed. The same calm-to-rough palette applies: blues under 5 kn, red at 25 kn or the strongest wind on screen. Particle speed follows wind speed on the same curve as waves, reaching full speed at 25 kn. Forecast animation frames show both the shading and the particles.

## Routing

Flask serves the same SPA at `/`, `/trips`, `/expeditions`, `/bests`, `/stats`, `/leaderboard`, `/map`, `/gear`, `/gallery`, `/checklists`, `/wiki`, and `/settings`. The initial view is selected from `window.location.pathname`; `/` selects Trips and is normalized into history state on load. `static/js/router.js` owns the client route table. Primary in-app navigation calls `navigate(view)`, which renders the panel and pushes the matching path when the path changes; `popstate` re-renders the matching panel without pushing. The `/stats` query string stores the shared scope, report selection, and whether Advanced Stats is expanded. Older Advanced Stats links expand the section on the same page. In `file://` standalone fallback mode, navigation renders panels without pushing absolute server paths. Static files are served only through the restricted `/static/<path>` route.

## Security and Trust Boundary

All routes are unauthenticated. Any network client that can reach the process can read/replace the complete logbook, upload files, enumerate media, and delete eligible files. The intended boundary is the host or a trusted network/reverse proxy.

Current protections include session-backed CSRF tokens for mutations, path resolution, `secure_filename`, upload-category and extension allowlists, coordinate/date checks on proxies, and a referenced-media deletion guard. There is no account/authorization model, rate limiting, or application-level content-size cap.

## Deployment and Automation

Local Python defaults to `127.0.0.1:8080`. Docker listens on `0.0.0.0:8080` inside the container and publishes it to `127.0.0.1:8080` on the host by default, mounts `./data`, and restarts unless stopped. Set `APP_PORT` when a different loopback proxy target is required. Backups are host-managed; this repository has no backup scheduler or restore tool. No in-process background worker or scheduler exists.
