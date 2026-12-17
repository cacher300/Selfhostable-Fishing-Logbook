# HTTP API

Base URL defaults to `http://127.0.0.1:8080`. Routes are grouped into Flask blueprints under `backend/routes/` (`pages`, `logbook`, `media`, `environment`) and reach storage only through the `LogbookStore`/`MediaStore` interfaces in `backend/storage/`. Application, API, and upload routes are unauthenticated. Mutating requests require the CSRF token returned by `GET /api/csrf-token` in the `X-CSRF-Token` header. Every Flask response includes `Cache-Control: no-store`, except `/static/` assets (Flask's default file caching) and successful upload original/preview GET and HEAD responses (`private, max-age=3600`). Upload media can be reused from the browser cache for one hour; shared proxies must not cache it. Local media supports ETag revalidation and range requests. Errors remain `no-store`. Replacing or deleting media at the same URL can leave the previous browser copy available until that hour expires or the user forces a reload. This is a desktop HTTP policy; the canonical archive format and mobile storage are unchanged.

Statistical Angler has no Great Lakes Trolling conditions integration: the browser makes no requests to the public `/api/v1` conditions API (layers, points, stations, rivers, clarity, animations, history, or overlays). `GREAT_LAKES_API_URL` is used only by the server-side [Logbook Sync](#logbook-sync) routes.

## Logbook

### `GET /api/logbook`

Returns the complete v2 logbook reconstructed from SQLite, with an `ETag` header carrying the document revision (for example `"12"`). A missing or empty database returns the canonical v2 defaults. If the local database is corrupt, unreadable, or incompatible, the route returns `503 {"error": "...", "databaseUnavailable": true}`; the web shell remains available in fallback mode so the browser can show cached data or its built-in starter state without changing the original database.

### Revisions and `If-Match`

Every successful write increments a revision stored with the document. Writes accept an optional `If-Match` header with the revision the client last read; when another client saved first, the write is refused with `412 {"error": "...", "revisionConflict": true}` and the current revision in `ETag`, and nothing is changed. Successful writes return the new revision in `ETag`. Without `If-Match` a write is unconditional.

### `PUT /api/logbook`

Replaces the complete logbook document. The browser saves every change this way, sending `If-Match` with the revision it last read. If startup cannot read a valid server document with an ETag, the browser permits viewing its cached copy but refuses changed saves until a successful reload. It never sends an unconditional PUT from fallback state. The direct-file fallback can still save locally.

The request must be a complete v2 document. Documents without `schemaVersion` and unsupported schema versions are rejected. A normal save may remove only one trip and must add exactly that ID to `deletedTripIds` in the same request, otherwise the server rejects the change (`409`). A full archive import is a separate operation and does not carry deletion markers into the receiving logbook.

Experiment definitions require an ID and name. For compatibility, `variants` may be absent on older v2 records and is preserved as stored; when present, it must contain at least two named variants.

When the existing local database cannot be read, ordinary saves return `503` with `databaseUnavailable: true` rather than replacing the unreadable file with a browser fallback. Use an explicit archive import to repair or replace that database.

Required top-level JSON types:

- Body must be an object.
- `schemaVersion` must be `2`.
- Every v2 collection listed in `DATA_MODEL.md` must be present as an array, including option lists, gear libraries, people, locations, spots, drifts, expeditions, and trips.
- `settings` must be an object.
- `spots` must contain uniquely identified/named records with valid anchor coordinates and a radius from 25 through 500 meters. `boundaryType` may be `circle` or `polygon` (missing means legacy circle); polygon spots also require at least three valid, distinct vertices forming a nonzero, non-self-crossing boundary.
- `drifts` must contain uniquely identified/named polygons with at least three vertices, nonzero area, and no self-intersections. A fish record's `driftId` references a saved drift; `driftAssignmentMode` is `automatic` or `manual`.
- `expeditions` must contain uniquely identified records with a name and ordered ISO start/end dates.

Success: `200 {"ok": true}` with the new `ETag`. Shape failure: `400 {"error": "..."}`. Validation uses the shared JSON Schema in `schema/logbook.schema.json` plus the semantic rules in `backend/logbook_store.py` (unique IDs and names, date order); error messages start with the failing path such as `settings.checklists[0].items[0].done`. See `DATA_MODEL.md`.


### `GET /api/archive`

Returns the `.logbook` download: an `archiveVersion` 2 ZIP containing `manifest.json`, the canonical v2 logbook at `logbook.json`, and uploaded media under `media/<category>/`. This format is shared by desktop and mobile and contains no platform-specific database file.

### `POST /api/archive`

Imports a `.logbook` file containing an archiveVersion 2 ZIP and replaces the current logbook and media after validation. Media files are staged and promoted as one transaction; if installing the logbook fails, every promoted file is rolled back and overwritten files are restored. When the existing database cannot accept SQL, the validated archive is installed into a fresh database and the old file is kept in a recovery folder. Existing `.zip` logbook archives remain importable.

### `GET /api/trips/<trip_id>/shared-archive`

Downloads a `.trip` file containing a versioned `fishing-logbook-shared-trip` ZIP for one trip. It includes the trip and its required people, locations, spots, drifts, used gear, and referenced media. Experiment definitions and assignments are private to the full logbook archive.

### `POST /api/shared-trip-archive/preview`

Accepts multipart field `archive` containing a `.trip` file (ZIP) and returns its trip summary, normalized-name person suggestions, and likely local overlap candidates. It does not change the logbook.

### `POST /api/shared-trip-archive/import`

Accepts multipart `archive` containing a `.trip` file (ZIP), JSON `personMappings` (`sourcePersonId` to existing local person ID), `duplicateAction` (`add`, `replace`, or `keep-local`), and `replacementTripId` for `replace`. It merges the one imported trip without replacing unrelated logbook data. Imported media is copied under collision-free filenames. `replace` is allowed only for a candidate returned by preview.

## Logbook Sync

These routes connect this logbook to the Great Lakes Trolling website (`GREAT_LAKES_API_URL`, default `https://greatlakestrolling.com`) so desktop and mobile keep one shared logbook. The website only relays the logbook: it holds the changes of each sync (a whole copy only for the first upload or while a device needs one) and uploaded media until every connected device has them, and never longer than 24 hours. Only the records that changed are sent and received. Flask calls the website's `/api/v1/sync` API server-side with a per-device token stored in `<data_dir>/sync/state.json`; the token is never returned to the browser. Syncs run in a background thread, and routes that start one reply `202` with the current status. Poll `GET /api/sync` until `running` is false. Mutating routes need the usual `X-CSRF-Token` header.

Errors are `{"error": "..."}`. `503` with `offline: true` means the website could not be reached. A `409` with `needsReconnect: true` means this computer's access was removed. Other website refusals, such as an invalid pairing code, are `400`, and unexpected website failures are `502`.

### `GET /api/sync`

Returns `connected`, `running`, `activity` (`phase`, `done`, `total`), `serverUrl`, `defaultDeviceName`, `vaultId`, `deviceId`, `deviceName`, `baseRevision`, `lastSyncAt`, `lastAttemptAt`, `lastError`, `needsReconnect`, `lastResult` (`pushed`, `pulled`, `changed`, `uploadedMedia`, `downloadedMedia`, `uploadedFiles`, `downloadedFiles`, `conflicts`, `strategy`, `waiting`, `waitingFor`, `pendingTransfers`, `changeSummary`), `localRevision`, `conflicts`, `notes`, `warnings`, and `waitingFor`. `changeSummary.sent` lists the records and fields sent to the shared logbook; `changeSummary.received` lists the records and fields applied to this computer. `uploadedFiles` and `downloadedFiles` list the media paths transferred by this sync. `waitingFor` lists the devices that have newer changes the website no longer holds; this computer's edits are kept and merged once one of them syncs. `pendingTransfers` means another sync should follow soon, for example because photos are still being exchanged.

### `POST /api/sync/create`

Body `{deviceName}`. Creates a new shared logbook on the website, then starts the first sync (`202`). Because no other device is connected yet, the website does not keep the copy. Returns `409` when this computer is already connected.

### `POST /api/sync/pair`

Body `{code, deviceName, strategy}`. Joins an existing shared logbook with a pairing code from another device, then starts the first sync. Both logbooks are merged, including when a legacy client requests `use-remote`.

### `POST /api/sync/run`

Body `{}`. Starts a sync (`202`). Sync always merges; legacy `use-local` and `use-remote` requests cannot overwrite either copy. Empty devices receive the populated logbook. The merge uses the last agreed revision, keeps independent changes, and lists conflicting edits for review. A missing trip is restored unless a fresh `deletedTripIds` entry records an explicit deletion of that shared trip. Concurrent edits win over deletion.

### `POST /api/sync/recover`

Body `{source: "base"}` for the last agreed copy or `{source: "previous"}` for the last pre-removal copy (`hasRecovery` in status). Adds missing records locally, preferring current edits. Returns sync status without uploading or advancing the shared revision. Review the result before syncing.

### `POST /api/sync/pairing-code`

Returns `201 {code, expiresAt, expiresInSeconds}`. The single-use code expires after 10 minutes. A sync starts as well, so the website holds a copy of this logbook for the joining device; if this computer first had to receive changes, it syncs a second time to leave that copy. After the device joins, run `POST /api/sync/run` here so its changes arrive and the photos it asks for are uploaded.

### `GET /api/sync/devices` and `DELETE /api/sync/devices/<device_id>`

Lists the connected devices, or removes one. Removing this computer disconnects it.

### `POST /api/sync/disconnect`

Revokes this computer's access when the website is reachable and forgets the local sync state. The logbook and media on this computer are not changed.

### `POST /api/sync/conflicts/dismiss` and `POST /api/sync/conflicts/resolve`

Body `{id}`, or `{all: true}` to dismiss every listed conflict. Dismiss keeps the merged value. Resolve switches the field to the other device's value, saves the logbook (the response includes the new `localRevision`), and starts a sync.

## Environmental Proxies

These routes accept only allowlisted query keys and use a 20-second upstream timeout.

### `GET /api/weather/archive`

Proxies Open-Meteo Historical Weather. Required: numeric `latitude`, numeric `longitude`, `start_date`, `end_date`. Allowed: `timezone`, `cell_selection`, temperature/wind/precipitation units, `hourly`, and `daily`. Defaults `timezone=auto` and `cell_selection=nearest`.

### `GET /api/weather/forecast`

Proxies Open-Meteo Forecast with the same coordinate validation and allowlist. Unlike archive, server code does not require dates; the browser supplies them.

### `GET /api/weather/marine`

Proxies Open-Meteo Marine. Coordinates are required and date fields are optional at the route level. If `hourly` is omitted, wave height, direction, and period are requested. When the nearest-cell response has no numeric wave height, the server retries without `cell_selection`.

### `GET /api/astronomy`

Proxies SunriseSunset.io. Required: numeric `lat`, numeric `lng`, and `date`. Optional: `timezone`, `time_format`; the latter defaults to `24`.

Proxy errors return an upstream status where available or `503` for network/timeout failures. The response body is `{ "error": "..." }` on handled errors.

### `GET /api/bathymetry/depth`

Looks up Great Lakes depth for numeric latitude and longitude coordinates. It searches the bundled NOAA contour data within 500 m first, then uses cached NOAA lake-model bathymetry for offshore points, with Esri Canada contours as the final fallback. Cold model downloads are shared and each point request waits at most three seconds for them; remote contour requests use a two-second timeout. Model failures remain errors rather than being reported as land. Local contour indexes persist in the Great Lakes cache and invalidate when the bundled geometry changes. The response includes depth_m, depth_ft, lake_name, and depth_source; points on land or outside every lake return null depth fields. The request uses the saved per-lake FOW calibration settings.

### `GET /api/bathymetry/contours/{lake}`

Streams the bundled NOAA bathymetry contours for one of Erie, Huron, Michigan, Ontario, or Superior as GeoJSON. Optional `detail=6|9|12|full` selects geometry simplified for the map zoom; the default is `full`, and invalid detail values return 400. Optional `detail=6|9|12|full` selects geometry simplified for the map zoom; the default is `full`, and invalid detail values return 400. The desktop map loads only contours that intersect the current view and caches the parsed layer in memory for later pans.

## Uploads and Media

Allowed categories: `catch-photos`, `trip-photos`, `lures`, `flashers`, `reels`, `rods`, `people`, `queue`. The `people` category stores optional person portrait photos.

Allowed image extensions: AVIF, GIF, HEIC/HEIF, JPEG, PNG, WebP. Allowed video extensions: MOV, MP4/M4V, WebM, AVI, MPEG/MPG, and 3GP. Extension matching is case-normalized. The app does not enforce an application-level upload size limit.

### `POST /api/uploads/<category>`

Multipart fields:

- `file`: required binary upload.
- `metadata`: optional JSON string; malformed JSON becomes an empty object.

The server assigns a UUID filename, stores metadata, and tries to make a JPEG image preview. Returns a media reference with original/stored names, paths, URLs, media type, and preview fields. Invalid category returns 404; missing/unsupported file returns 400.

### `GET /api/photo-queue`

Returns `{ "photos": [...] }`, newest modified first.

### `POST /api/photo-queue/claim`

JSON body: `{ "filename": "...", "targetCategory": "..." }`. Moves a queued file, sidecar, and preview to a non-queue category under a new UUID name. The move is transactional: a failure restores the queued files. Returns the new media reference.

### `POST /api/photo-queue/copy`

Same body as claim. Copies a queued file (and preview) to a non-queue category for autofill while keeping the queue original for review. Returns the new media reference.

### `DELETE /api/photo-queue/<filename>`

Deletes queued media, sidecar, and preview. It is idempotent and returns `{ "ok": true }` even when files are absent. When removing a Mobile `mediaInbox` entry, it checks `If-Match` if supplied, returns the new logbook `ETag`, and keeps any file still referenced elsewhere.

### `GET /api/gallery?category=<value>`

`category` may be `all` or one allowed upload category. Returns `{ "media": [...] }` with metadata, byte size, modified timestamp, category, and download URL. Invalid categories return 400.

### `GET /api/orphaned-media`

Returns non-queue local or cloud uploads not recursively referenced by the saved logbook as `{ "media": [...] }`. The Gallery uses this route for its orphaned media scan. Review results before deletion because uploads in an unsaved editor can appear here.

### `DELETE /api/uploads/<category>/<filename>`

Deletes a non-queue upload only when it exists and is not referenced. Returns 400 for invalid/queue categories, 404 when absent, 409 when referenced, or `200 {"ok": true}`.

### Media delivery

- `GET /uploads/<category>/<filename>`
- `GET /uploads/<category>/_previews/<filename>`

Files are served from their category paths. Category validation occurs through the media path helper.

## SPA and Static Routes

- `/`, `/trips`, `/expeditions`, `/bests`, `/stats`, `/leaderboard`, `/map`, `/gear`, `/gallery`, `/checklists`, `/wiki`, and `/settings` render `templates/index.html` and its feature partials. `/` selects the Trips view.
- `/static/<path:filename>` serves only `.css`, `.js`, `.map`, `.png`, `.jpg`, `.jpeg`, `.svg`, `.webp`, `.woff`, and `.woff2` files beneath `static/`. The page loads the built bundle `static/dist/app.js` and `static/dist/app-styles.css` with content-hash `?v=` query strings from `static/dist/manifest.json`.
- `/favicon.ico` returns 204.


### Bathymetry indexes

The Docker image includes bundled NOAA contour assets and prepares their local indexes during the image build. Local installations can prepare the same indexes with `.venv\Scripts\python.exe scripts/prepare-depth-indexes.py`; generated indexes live under `static/data/depth-indexes/` outside the private logbook data directory.

### Water clarity choices

Green is included in starter clarity choices. Existing logbooks receive the
category in the field without replacing their defaults.

### Optional bead fields in v2 documents

Lures accept optional string `beadMaterial` and `beadFinish`. Setup lines, catches, and lost fish accept optional integer `beadCount` (1–3), string `secondBeadLureId`, `thirdBeadLureId`, and `thirdBeadSpacing`. The existing `lureId` is bead 1. Bead 2–3 spacing includes units as free-form text. These fields round-trip through whole-logbook and Shared Trip archives; the latter includes and remaps all referenced beads and media. No endpoint or archive-version change is required.

Trip setup lines accept optional `leaderStrengthLb`, a positive decimal string such as `"6"` or `"8.5"`. Its unit is always pounds. Older v2 documents may omit the field, and a blank string also means unrecorded. Whole-logbook and Shared Trip archives preserve it with the setup line.

### Trip weather-front field

Trip `weatherFront` is an optional enum: `pre-front`, `during-front`, `post-front`, `no-front`, or an empty string for Unclassified. Omission is also Unclassified. The logbook and full/shared-trip archive endpoints validate it via the shared v2 schema and preserve older values until the one-time historical reclassification is applied. Weather proxies supply the hourly series; clients derive the current classification through shared rules and do not expose manual selection. Optional `weatherFrontSource` retains `automatic` and `manual` as schema-compatible values for older archives, and `weatherData.frontAssessment` stores the method, reason, source, timestamp and passage evidence. Older values without an automatic assessment display as Unclassified. The older `weatherData.frontTag` is independent.
