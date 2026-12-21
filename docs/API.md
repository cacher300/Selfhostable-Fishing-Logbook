# HTTP API

Base URL defaults to `http://127.0.0.1:8080`. Routes are grouped into Flask blueprints under `backend/routes/` (`pages`, `logbook`, `media`, `environment`) and reach storage only through the `LogbookStore`/`MediaStore` interfaces in `backend/storage/`. Application, API, and upload routes are unauthenticated. Mutating requests require the CSRF token returned by `GET /api/csrf-token` in the `X-CSRF-Token` header. Every Flask response includes `Cache-Control: no-store`, except `/static/` assets (Flask's default file caching) and successful upload original/preview GET and HEAD responses (`private, max-age=3600`). Upload media can be reused from the browser cache for one hour; shared proxies must not cache it. Local media supports ETag revalidation and range requests. Errors remain `no-store`. Replacing or deleting media at the same URL can leave the previous browser copy available until that hour expires or the user forces a reload. This is a desktop HTTP policy; the canonical archive format and mobile storage are unchanged.

The desktop browser uses the same public `/api/v1` API as the mobile app, defaulting to `https://greatlakestrolling.com`. It requests forecast layers, points, stations, river gauges, model points, animations, and history directly from that host. Set `GREAT_LAKES_API_URL` to use another compatible host. When the configured host differs from the desktop app origin, it must allow browser cross-origin requests. Flask does not proxy Great Lakes conditions or history.

For a map click on a water-temperature layer, or a currents layer using water temperature as its background, the desktop uses `/point/temperature` first. If that point has no value but `/point/temperature-profile` returns a valid profile, it displays the closest available profile depth and labels the nearest wet model point coordinates. This keeps shoreline points useful without implying the nearby-cell estimate came from the exact clicked coordinate. During saved-frame animation it does not use an unpinned profile fallback; if neither source is usable, the popup shows an explicit unavailable reading.

Map rasters use the service's grayscale `valueUrl` images so the desktop can fit and recolour values locally. `great-lakes-palette.js` applies a front-preserving, alpha-aware debanding pass to static surface-temperature, air-temperature, wave, and wind images, plus a light palette blur to those layers and radar. Mobile requests matching debanded fitted images from `/api/v1/palette/<layer>?deband=1` for those static layers and `smooth=1` for animation frames; these options change only display images.

### River gauges (public Great Lakes API)

- `GET /api/v1/rivers` returns `{ generatedAt, rivers, stale? }`. Each river is placed at its mouth (`latitude`, `longitude`) with `name`, `lake`, `country`, `region`, `measures` (the subset of `flow`, `level`, `temperature`, `turbidity` its gauges report), `flags` (`proxy`, `outside_basin`), `note`, and `gauges` (`agency` `ECCC` or `USGS`, `id`, `name`, `kmToMouth`, `url`). `readings` holds the latest value per measure in SI units (`m3/s`, `m`, `C`, `FNU`) with `observedAt`, `gaugeId`, and, when available, `change24h` and `trend` (`rising`, `steady`, `falling`). A reading older than 48 hours is marked `stale`.
- `GET /api/v1/rivers/<id>` returns `{ id, generatedAt, series }`, where each measure's `points` are `[ISO time, value]` pairs for the past seven days; it is requested when a river pop-up opens.
- The desktop converts flow to cfs (imperial and nautical) or m³/s (metric), level and temperature with the map's wave-height and water-temperature units, and leaves turbidity in FNU.

### Niagara River trip conditions (public Great Lakes API)

`GET /api/v1/clarity/niagara?time=<ISO-8601 timestamp with offset>` supplies clarity in `reading` and water temperature in `waterTemperatureReading.temperatureC` for the trip's date and start hour. Either reading can be available independently. Both trip editors use these readings to fill empty fields, convert temperature to the logbook units, and preserve manual and saved entries. A Niagara River waterbody can use the lookup without a map pin.

### Bottom temperatures (public Great Lakes API)

- `GET /api/v1/layers/bottom-temperature?forecastHour=6` returns temperature rasters for all five lakes, with `metadata.depthSelection: "bottom"` and `minC` / `maxC` on the fixed 0–30 C value range. Each wet cell uses its deepest valid model reading at or above the model lakebed; model metadata reports `bottomDepthSource: "bathymetry"` or `"deepest-valid-level"` when bathymetry is unavailable. The desktop uses its existing temperature palette and color preference.
- `GET /api/v1/point/bottom-temperature?forecastHour=6&latitude=43.5&longitude=-77.5` returns `available`, `temperatureC`, `depthMeters` (selected model level), `model`, `validTime`, and `bottomDepthSource`. Saved-frame `frame` / `inputs` parameters pin animation readings to the displayed forecast.
- `/api/v1/animation/bottom-temperature` and the public offline manifest include this layer. It ignores `depth`; the desktop hides the depth slider, disables saved history, and retains forecast choices and animation. Bottom temperatures are not used to recolor surface buoy observations or autofill surface trip temperatures.

### Air temperature (public Great Lakes API)

- `GET /api/v1/layers/air-temperature?forecastHour=n` returns `rasters` for the region and `lakeRasters` clipped to the lakes. Both contain the usual `imageUrl`, `valueUrl`, `valueRange`, and `bounds`; relative URLs in both arrays are resolved against the configured API host. The desktop Coverage selector defaults to **Region**, with **Lakes only** selecting `lakeRasters` (never falling back to regional imagery).
- Metadata includes `source: "NOAA HRRR · 2 m air temperature"`, `run`, `runTime`, `validTime`, `forecastHour`, `minC: -40`, `maxC: 50`, `heightMeters: 2`, `available`, `maxForecastHour` (remaining horizon), and `forecastHours` (available UI offsets). Forecast controls are capped at 48 hours and narrowed/snapped to the available offsets. Depth and saved history are unavailable.
- `/api/v1/animation/air-temperature` supplies the authoritative frame list. Frame payloads include both raster arrays. The desktop never pads the list or repeats a terminal frame to fill 48 hours; it loops only the actual frames. Air frames step without interpolating between snapshots, so point inspection identifies the exact displayed frame.
- `GET /api/v1/point/air-temperature?forecastHour=n&latitude=...&longitude=...` returns `available`, `temperatureC`, `heightMeters: 2`, `model: "HRRR"`, and `validTime`. Saved `frame` / `inputs` query parameters pin animation readings. A missing snapshot identifier or failed pinned lookup shows unavailable, never a live fallback.
- The desktop fits its own palette from the selected coverage's value images, using the existing C/F preference and fixed/fitted color switch. The air fixed range is **−40 to 50 °C**, distinct from water's 0–30 °C. It does not call `/palette/air-temperature`; other clients using that endpoint must pass `temperatureMode=fixed|dynamic` and `coverage=region|lakes` (default region).
- Air-temperature metadata and palette events are isolated from surface-buoy coloring and surface trip-temperature autofill. This client depends on compatible upstream endpoints, browser CORS, and readable value images; Flask does not provide an HRRR fallback.
- HRRR freshness uses `/api/v1/status` and its independent `airTemperatureVersion` / `airTemperature` availability and remaining-horizon summary, rather than GLOFS or wave versions. `metadata.lakeCoverageAvailable: false` is an explicit error for Lakes only (including animation), with a prompt to choose Region; it is not shown as a successful empty map.

### NOAA radar, satellite photos, and map overlays (public Great Lakes API)

- `GET /api/v1/radar/forecast?forecastHour=n` reports NOAA HRRR simulated radar availability, run/valid time, and the available forecast horizon. `GET /api/v1/layers/radar?forecastHour=n` returns raster `valueUrl` images and their `valueRange`/bounds; it does not return a ready-colored radar image. Clients color the grayscale value pixels with the fixed 5–70 dBZ radar palette. `/api/v1/animation/radar` supplies the available hourly animation frames; the forecast control follows the endpoint's current maximum.
- `GET /api/v1/satellite` lists recent NOAA VIIRS passes with bounds, timestamps, attribution, zoom limits, and tile URL templates. Pass tiles come from `/api/v1/satellite/tiles/1/{pass}/{z}/{x}/{y}.webp`; the desktop and mobile map allow pass selection and opacity adjustment.
- `GET /api/v1/bathymetry/tiles/manifest` returns the bounds and tile template for updated depth shading; replace `{style}` with `v2` for the current Great Lakes v2 tiles. `GET /api/v1/bathymetry/{lake}-contours?detail=6|9|12|full` returns GeoJSON contours at the requested detail. Both apps load overlays from the configured public API host; they are not part of Flask's API or the local logbook archive.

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

Accepts multipart field `archive` containing a `.trip` file (ZIP) and returns its trip summary, entity match suggestions for referenced people, waterbodies, launches, spots, drifts, and gear, plus likely local trip-overlap candidates. Unique exact matches and valid saved links are preselected. When several combos match the same mapped rod and reel, a unique matching name breaks the tie. Similar candidates remain suggestions and the user can create a separate local item. It does not change the logbook.

### `POST /api/shared-trip-archive/import`

Accepts multipart `archive` containing a `.trip` file (ZIP), JSON `entityMappings` (`<collection>:<sourceId>` to an existing local entity ID, or an empty string to create a new local entity), `duplicateAction` (`add`, `replace`, or `keep-local`), and `replacementTripId` for `replace`. It remaps the trip references without replacing unrelated logbook data. Selected links are remembered in `settings.sharedTripLinks` so later trips from the same source IDs reuse them. Imported media is copied under collision-free filenames only for records created locally. `replace` is allowed only for a candidate returned by preview. The former `personMappings` request field remains accepted for compatibility.


## Logbook Sync

These routes connect the local logbook to the account on the Great Lakes Trolling website (`GREAT_LAKES_API_URL`). Account-owned revisions and media are retained on the website subject to storage limits. Flask calls `/api/v1/sync` with a device token held in `<data_dir>/sync/state.json`; the browser does not receive it. Sync runs in a background thread; poll `GET /api/sync` until `running` is false. Mutating routes require `X-CSRF-Token`.

`POST /api/sync/account/password-signin` accepts JSON `{username, password}` and signs in to a Great Lakes Trolling account. Flask forwards the credentials to the website over HTTPS, stores the resulting account token locally, and returns the account profile without exposing the token to the browser.

After sign-in, the desktop client automatically enrolls the device with `POST /api/sync/account/connect`. Account enrollment does not transfer logbook records. `POST /api/sync/account/preview` previews a first account sync, recording the revisions reviewed. `POST /api/sync/run` requires a current preview for the first account sync and starts a background sync. A local or account revision change invalidates that preview. Data sync is manual: each device runs it when the user chooses Sync now.

For Google or Apple, `POST /api/sync/account/oauth/start/<provider>` returns a browser URL and a state identifier. The app opens the URL and calls `POST /api/sync/account/oauth/poll` with `{state}`. The poll returns `pending`, `denied`, or `expired` until sign-in completes with `{signedIn: true, account}`. The original tab resumes polling on return or reload. The local server exchanges the approval through the Great Lakes Trolling PKCE relay and stores the account token. Pending verifiers are short-lived private files under `<data_dir>/sync`. Password, Google, and Apple sign-in require no verification code from the user.

Errors are `{"error": "..."}`. `503` with `offline: true` means the website could not be reached. A `409` with `needsReconnect: true` means this computer's access was removed. Website validation failures are forwarded; unexpected website failures are `502`.

### Account friends and Shared Trip delivery

These CSRF-protected local routes proxy username-based account sharing to the Great Lakes Trolling account service. The browser never receives the account bearer token. Friend requests use accepted account usernames. Shared Trip ZIPs are private and expire after 48 hours.

| Route | Purpose |
| --- | --- |
| `GET /api/sync/account/friends` | List incoming and outgoing requests and accepted friends. |
| `POST /api/sync/account/friends/requests` | JSON `{username}`: request friendship. A request to the signed-in username is rejected with `400`, ignoring letter case. |
| `POST /api/sync/account/friends/requests/<request_id>/<accept|decline>` | Answer an incoming request. |
| `DELETE /api/sync/account/friends/requests/<request_id>` | Cancel an outgoing request. |
| `DELETE /api/sync/account/friends/<username>` | Remove an accepted friend; deliveries between those accounts are deleted. |
| `GET /api/sync/account/trip-shares/inbox` and `/sent` | List non-expired deliveries with trip date and, when available, `durationMinutes`, `caught`, and `missed`. |
| `POST /api/sync/account/trip-shares/send` | Raw ZIP body, `Content-Type: application/zip`, and `X-Recipient-Username`. Recipient must be an accepted friend; maximum upload is 50 MB. |
| `GET /api/sync/account/trip-shares/<share_id>/download` | Download the `.trip` ZIP for review and import. |
| `DELETE /api/sync/account/trip-shares/<share_id>` | Remove a delivery as either participant. |

### `GET /api/sync`

Returns `connected`, `running`, `activity` (`phase`, `done`, `total`), `serverUrl`, `defaultDeviceName`, `vaultId`, `deviceId`, `deviceName`, `baseRevision`, `lastSyncAt`, `lastAttemptAt`, `lastError`, `needsReconnect`, `lastResult` (`pushed`, `pulled`, `changed`, `uploadedMedia`, `downloadedMedia`, `uploadedFiles`, `downloadedFiles`, `conflicts`, `strategy`, `waiting`, `waitingFor`, `pendingTransfers`, `changeSummary`), `localRevision`, `conflicts`, `notes`, `warnings`, and `waitingFor`. `changeSummary.sent` lists the records and fields sent to the shared logbook; `changeSummary.received` lists the records and fields applied to this computer. `uploadedFiles` and `downloadedFiles` list the media paths transferred by this sync. `waitingFor` lists the devices that have newer changes the website no longer holds; this computer's edits are kept and merged once one of them syncs. `pendingTransfers` means another sync should follow soon, for example because photos are still being exchanged.

### `POST /api/sync/run`

Body `{}`. Starts a sync (`202`). Sync always merges; legacy `use-local` and `use-remote` requests cannot overwrite either copy. Empty devices receive the populated logbook. The merge uses the last agreed revision, keeps independent changes, and lists conflicting edits for review. A missing trip is restored unless a fresh `deletedTripIds` entry records an explicit deletion of that shared trip. Concurrent edits win over deletion.

### `POST /api/sync/recover`

Body `{source: "base"}` for the last agreed copy or `{source: "previous"}` for the last pre-removal copy (`hasRecovery` in status). Adds missing records locally, preferring current edits. Returns sync status without uploading or advancing the shared revision. Review the result before syncing.

### `GET /api/sync/devices` and `DELETE /api/sync/devices/<device_id>`

Lists the connected devices, or removes one. Removing this computer disconnects it.

### `POST /api/sync/disconnect`

Revokes this computer's access when the website is reachable and forgets the local sync state. The logbook and media on this computer are not changed.

### `POST /api/sync/conflicts/dismiss` and `POST /api/sync/conflicts/resolve`

Body `{id}`, or `{all: true}` to dismiss every listed conflict. Dismiss keeps the merged value. Resolve switches the field to the other device's value and saves locally (the response includes the new `localRevision`). Choose Sync now to publish the choice.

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

Deletes queued media, sidecar, preview, and any matching Mobile `mediaInbox` entry. The endpoint checks `If-Match` if supplied and guards the delete against concurrent logbook writes. It responds with `{ "ok": true }` and the logbook `ETag`. The revision advances when the file or inbox entry exists. Files still referenced elsewhere in the logbook are kept and the request returns `409`.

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

## Niagara River clarity

The public Great Lakes API now supplies `GET /api/v1/clarity/niagara` and
`?time=<ISO timestamp with timezone>`. The full response includes current
conditions, hourly clarity/wind/wave history and forecast, upper/lower water
temperatures, and source metadata. The time query returns one hourly reading.
Trip autofill uses the default Lower Niagara forecast. The website API also
accepts `reach=upper` for the provisional Upper Niagara estimate.
Starting in website model v2.21, `modeledWaveHeightMeters` contains NOAA GLWU
wave height at 42.8601° N, 78.9148° W in the timeline and trip readings.
The site uses archived NOAA model history and forecasts of up to 48 hours.
The legacy observation field `waveHeightMeters` is null in v2.21 and later.
Unavailable hours return `available: false`; stale snapshots return 503.
Desktop automatically fills an empty Niagara River trip clarity field using
its date/start time. Manual and saved values are preserved; failed requests
never block saving. Green is included in starter clarity choices. Existing
logbooks receive the category in the field without replacing their defaults.
The API base uses the existing Great Lakes API host setting. The website
endpoint must be deployed on that host before this works in released clients.

### Optional bead fields in v2 documents

Lures accept optional string `beadMaterial` and `beadFinish`. Setup lines, catches, and lost fish accept optional integer `beadCount` (1–3), string `secondBeadLureId`, `thirdBeadLureId`, and `thirdBeadSpacing`. The existing `lureId` is bead 1. Bead 2–3 spacing includes units as free-form text. These fields round-trip through whole-logbook and Shared Trip archives; the latter includes and remaps all referenced beads and media. No endpoint or archive-version change is required.

Trip setup lines accept optional `leaderStrengthLb`, a positive decimal string such as `"6"` or `"8.5"`. Its unit is always pounds. Older v2 documents may omit the field, and a blank string also means unrecorded. Whole-logbook and Shared Trip archives preserve it with the setup line.

### Trip weather-front field

Trip `weatherFront` is an optional enum: `pre-front`, `during-front`, `post-front`, `no-front`, or an empty string for Unclassified. Omission is also Unclassified. The logbook and full/shared-trip archive endpoints validate it via the shared v2 schema and preserve older values until the one-time historical reclassification is applied. Weather proxies supply the hourly series; clients derive the current classification through shared rules and do not expose manual selection. Optional `weatherFrontSource` retains `automatic` and `manual` as schema-compatible values for older archives, and `weatherData.frontAssessment` stores the method, reason, source, timestamp and passage evidence. Older values without an automatic assessment display as Unclassified. The older `weatherData.frontTag` is independent.
