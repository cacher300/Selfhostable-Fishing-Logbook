# Architecture

## System Context

Statistical Angler (the self-hosted Fishing Logbook app without Great Lakes Trolling conditions) is a small single-process web application for one trusted operator or household. Flask serves a plain-JavaScript single-page interface, proxies environmental APIs, and reads/writes a SQLite logbook. Uploaded media stays on the local filesystem.

```mermaid
flowchart LR
  Browser["Browser SPA"] -->|"GET/PUT logbook"| Flask["Flask server"]
  Browser -->|"upload/list/claim/delete"| Flask
  Browser -->|"weather/marine/astronomy query"| Flask
  Flask -->|"logbook sync `/api/v1/sync`"| SiteAPI["Great Lakes Trolling sync relay"]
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

`maps.js` offers Standard (OpenStreetMap), Dark and Minimal (CARTO), and Satellite (Esri World Imagery) basemaps. Dark is the default for new desktop map instances. The main Fish Map and catch detail map restore the style saved in browser storage. Satellite tiles show Esri and data-provider credits in the Leaflet attribution control. The map also always draws original NOAA NCEI Great Lakes depth shading from the bundled rasters described by `static/data/bathymetry/manifest.json`, so open water is never blank. The public manifest is explicitly allowlisted by `pages.static_files`. The shading has its own pane (z-index 210), just above the basemap and below NOAA charts and every other layer and marker; a failed image is recreated on the next map move. **Show contour lines** loads view-relevant GeoJSON through `/api/bathymetry/contours/{lake}` into its own pane (430) above NOAA charts. Both depict static bottom depth. A map click opens a popup with the `/api/bathymetry/depth` lookup. There are no Great Lakes Trolling conditions, overlays, or remote depth-contour tiles.

### Backend

`server.py` is only the entry point: it builds an `AppConfig` from the environment once (`backend/config.py`) and calls `create_app(config)` in `backend/app_factory.py`. Tests and tools pass their own `AppConfig` instead of patching module globals.

- `backend/routes/`: Flask blueprints for the SPA shell, logbook, logbook sync, media, and weather, astronomy, and bathymetry endpoints.
- `backend/storage/`: the `LogbookStore` and `MediaStore` interfaces (`base.py`), chosen once by `create_storage(config)`. `local.py` is SQLite plus the on-disk uploads tree; `cloud.py` holds the unchanged Cloudflare Worker behaviour and is only selected when `FISH_STORAGE_BACKEND=cloud` and `FISH_CLOUD_API_URL` are set. `media_transaction.py` stages, promotes, and rolls back file operations for archive import, Shared Trip import, and photo-queue claim/copy.
- `logbook_store.py`: v2 validation ? the shared JSON Schema (`schema/logbook.schema.json`) plus semantic rules JSON Schema cannot express.
- `logbook_repository.py`: SQLite I/O and revisions.
- `archive_service.py`: whole-logbook archive export and import validation. `shared_trip_archive.py`: one-trip Shared Trip ZIPs.
- `media_service.py`: `UploadLibrary` (paths, sidecars, previews for one uploads tree) and pure media helpers (references, captions, EXIF, HEIF conversion, private-location scrubbing).
- `weather_service.py` and `bathymetry_service.py`: server-side weather and depth lookups.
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
2. The browser selects forecast for dates on/after today and archive otherwise.
3. Flask forwards allowlisted query keys to Open-Meteo; marine and astronomy use separate proxies.
4. The browser reduces raw series to trip-window summaries, trends, marine snapshot, sun/moon, and nearest-hour catch weather.
5. Trip save remains successful if enrichment fails; an error/missing status is stored.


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

### No Great Lakes conditions

Statistical Angler has no browser client for the public Great Lakes Trolling `/api/v1` conditions API: no model layers, forecasts, animations, history, stations, rivers, waves, wind, air or bottom temperature, upwelling, webcams, satellite photos, water-column or current profiles, and no trip water-temperature, clarity, or current autofill. Water temperature, clarity, thermocline, and probe profiles are entered manually. The Flask bathymetry endpoints remain for local depth lookups, contour lines, and per-lake depth calibration. `GREAT_LAKES_API_URL` is used only by logbook sync.

## Routing

Flask serves the same SPA at `/`, `/trips`, `/expeditions`, `/bests`, `/stats`, `/leaderboard`, `/map`, `/gear`, `/gallery`, `/checklists`, `/wiki`, and `/settings`. The initial view is selected from `window.location.pathname`; `/` selects Trips and is normalized into history state on load. `static/js/router.js` owns the client route table. Primary in-app navigation calls `navigate(view)`, which renders the panel and pushes the matching path when the path changes; `popstate` re-renders the matching panel without pushing. The `/stats` query string stores the shared scope, report selection, and whether Advanced Stats is expanded. Older Advanced Stats links expand the section on the same page. In `file://` standalone fallback mode, navigation renders panels without pushing absolute server paths. Static files are served only through the restricted `/static/<path>` route.

## Security and Trust Boundary

All routes are unauthenticated. Any network client that can reach the process can read/replace the complete logbook, upload files, enumerate media, and delete eligible files. The intended boundary is the host or a trusted network/reverse proxy.

Current protections include session-backed CSRF tokens for mutations, path resolution, `secure_filename`, upload-category and extension allowlists, coordinate/date checks on proxies, and a referenced-media deletion guard. There is no account/authorization model, rate limiting, or application-level content-size cap.

## Deployment and Automation

Local Python defaults to `127.0.0.1:8080`. Docker listens on `0.0.0.0:8080` inside the container and publishes it to `127.0.0.1:8080` on the host by default, mounts `./data`, and restarts unless stopped. Set `APP_PORT` when a different loopback proxy target is required. Backups are host-managed; this repository has no backup scheduler or restore tool. No in-process background worker or scheduler exists.
