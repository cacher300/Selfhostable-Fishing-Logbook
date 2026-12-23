# Data Model

## Storage Model

`data/logbook.sqlite3` stores the canonical version-2 logbook. `logbook_metadata` holds the schema version, settings, and unknown top-level properties. `logbook_entries` stores every top-level collection row with its collection name, stable record ID when present, display position, and JSON payload. Reads, writes, and portable imports validate the canonical schema and preserve stored records without runtime reshaping.

```mermaid
erDiagram
  LOGBOOK ||--o{ TRIP : contains
  LOGBOOK ||--o{ EXPEDITION : contains
  EXPEDITION ||--o{ TRIP : groups
  LOGBOOK ||--o{ LOCATION : contains
  LOCATION ||--o{ LAUNCH : contains
  LOGBOOK ||--o{ SPOT : contains
  LOGBOOK ||--o{ PERSON : contains
  LOGBOOK ||--o{ LURE : contains
  LOGBOOK ||--o{ FLASHER : contains
  LOGBOOK ||--o{ ROD : contains
  LOGBOOK ||--o{ REEL : contains
  LOGBOOK ||--o{ COMBO : contains
  REEL ||--o{ LINE_HISTORY : owns
  TRIP ||--o{ SETUP_LINE : owns
  TRIP ||--o{ CATCH : owns
  SPOT ||--o{ CATCH : assigned_to
  TRIP ||--o{ LOST_FISH : owns
  SETUP_LINE ||--o{ CATCH : referenced_by
  SETUP_LINE ||--o{ LOST_FISH : referenced_by
```

Relationships are string IDs enforced primarily by UI behavior, not backend referential validation.

## Desktop/Mobile Interchange

The desktop SQLite file and the mobile native SQLite file are different implementation stores. Mobile also has an IndexedDB projection for web export. The canonical cross-client boundary is the validated JSON document inside a versioned archive:

| Boundary | Contract |
|---|---|
| Full archive | Downloaded as `.logbook`; the file remains a ZIP containing `archiveVersion: 2`, `format: "fishing-logbook-archive"`, `schemaVersion: 2`, `manifest.json`, `logbook.json`, and `media/<category>/<filename>` entries. |
| Full document | Every top-level collection in this document is required, including option lists, gear, people, locations, spots, drifts, expeditions, and trips. Unknown/additive properties must round-trip. |
| Mobile local storage | Native SQLite and web IndexedDB are projections of the canonical document; do not copy the desktop SQLite file or depend on mobile table names. |
| Shared Trip | Downloaded as `.trip`; the file remains a ZIP with `format: "fishing-logbook-shared-trip"`, version 2, containing one trip and only the required people, location/launch, spots, drifts, gear, and media. It is not a backup or whole-logbook replacement. |

Mobile archive import validates the version and referenced media, then replaces local data only after an explicit user-confirmed operation. Desktop and mobile do not continuously synchronize whole logbooks. Manual device transfers carry one reviewed `.trip` archive at a time; `.logbook` remains the complete backup and client handoff boundary.

Compatibility-sensitive fields include `settings.defaultPeople`, `units`, `timeFormat`, `chopRanges`, `savedSetups`, `defaultSavedSetupIds`, `privatePhotoLocations`, and bathymetry calibrations; trip live state and events; setup-line person/timing and gear references; catch/lost setup resolution, quantity, spot/location/photo/depth/weather context; and complete reel `lineHistory`. When changing any of these fields or an overlapping mobile workflow, update the adjacent mobile types, validator, archive/shared-trip code, tests, and parity documentation as part of the same change.

## Top-Level Logbook

| Field | Type | Purpose |
|---|---|---|
| `species`, `methods` | string arrays | User-managed form choices. The starter species choices include `Anything` at the end, preserving the existing first-choice behavior. Existing logbooks can add it under Settings → Logbook Fields → Lists. |
| `lureTypes`, `flasherTypes` | string arrays | Gear classification choices. |
| `waterClarities`, `weatherTypes` | string arrays | Manual condition choices. |
| `reelStyles`, `rodTypes`, `lineTypes`, `riggings`, `structureOptions` | string arrays | Inventory and structure choices. Default riggings include `3 way`. |
| `flyCategories`, `flyPresentations`, `waterLevels`, `lureBladeTypes`, `lureSpoonSizes` | string arrays | Other current form choices. |
| `meatRigTypes` | string array | Current editable meat-rig bait/presentation choices. |
| `softPlasticTypes` | string array | Current editable soft-plastic shape/style choices. |
| `lureBeadSizes` | string array | Optional editable bead-size choices; clients fall back to the defaults when absent. |
| `trollingPresentations` | `{value,label}[]` | Presentation choices. |
| `trollingDirections` | string array | Direction choices. |
| `setupLineSides` | `{value,label}[]` | Port/center/starboard choices. |
| `lures`, `flashers`, `reels`, `rods`, `rodReelCombos` | arrays | Reusable gear libraries. |
| `settings` | object | Time, unit, and chop preferences. |
| `people`, `locations`, `spots`, `drifts`, `expeditions`, `trips` | arrays | Core records. |

## Settings

- `timeFormat`: `"12"` or `"24"`.
- `theme`: `"light"` or `"dark"` (desktop display preference, defaulting to dark; preserved by mobile).
- `speciesMapColors`: object mapping species names to six-digit `#RRGGBB` Fish Map pin colors (editable in both desktop and mobile; unspecified species use curated defaults or the fallback palette).
- `hasFishHawk`: boolean for Fish Hawk-specific fields and preferences.
- `defaultHomeLake`: `""`, `Superior`, `Michigan`, `Huron`, `Erie`, or `Ontario`.
- `defaultPeople[]`: person IDs preselected for new trips.
- `units`: `depth`, `distance`, `speed`, `windSpeed`, `pressure`, `airTemperature`, `waterTemperature`, `precipitation`, `waveHeight`, `fishLength`, `fishWeight`.
- `chopRanges[]`: `{ id, label, maxFeet }`; IDs are unique, labels are required, and `maxFeet` is a nonnegative number or `null` for an open end.
- `checklists[]`: independent named preparation lists whose item completion remains saved until reset.
- `privatePhotoLocations[]`: `{ id, name, coordinates, radiusMeters }`; IDs are unique, coordinates are required, and the privacy radius is 25–10,000 m. Names need not be unique because multiple private pins may share a label.
- `homePort`: optional `{ locationId, launchId }` identifying a saved launch under a waterbody. Mobile lets users designate the home launch; its pin must be on a Great Lake at least 1 km from shore. Desktop preserves the shared value and protects its reference but has no controls to set or clear it. Mobile uses that launch's name and coordinates for Home conditions.
- `bathymetryLakeCalibrationsFeet`: per-Great-Lake `{ shallowOffsetFeet, offshoreOffsetFeet }` calibration values.
- `trollingSpreads[]`: named reusable trolling setup templates. Each item is `{ id, name, spread[] }`, where each spread row contains `comboId`, `side`, `presentation`, and the optional `dipseyDiverColor` for High Diver or Low Diver rows.
- `defaultTrollingSpreadId`: optional ID of the saved trolling spread used to seed new trolling trips. The Settings label is `Trolling default`; it is not tied to target species.
- `trollingBoatStyle`: optional shared diagram artwork (`hardtop`, `sport`, `tinCan`, `tiller`, `pontoon`, or `classic`). Missing means Hardtop; legacy `tinCat` displays as Tin Can.
- `trollingSpreadOrientation`: optional fixed `vertical` or `horizontal` layout. Missing and legacy `auto` display as Vertical. Neither viewing a legacy setting, rotating a trip diagram, nor previewing the 11-rod sample changes the logbook.
- `savedSetups[]`: named reusable non-trolling setup templates. Each item is `{ id, name, method, rows[] }`, where each row contains only `comboId`. Multiple setups may belong to the same method.
- `defaultSavedSetupIds`: object mapping a non-trolling method name to the optional saved setup ID used to seed new trips for that method.
- `shareAppearancePresets[]`: saved trip-report appearance presets (desktop-managed; preserved by mobile).
- `sharedTripLinks`: optional map from `<collection>:<sourceId>` to a local person, waterbody, launch, spot, drift, lure, flasher, reel, rod, or combo ID. Shared Trip imports use it to remember item matches from the same sender across later trips and friend shares.
- `tripTransfer`: optional additive metadata on a locally imported trip. It records its stable origin trip ID, normalized snapshot version, delivery receipt ID, and local snapshot fingerprint. Exported `.trip` files omit this private local receipt metadata.

These are the canonical settings used by both clients.

Logbook Fields adds optional v2 settings shared with Mobile. `settings.customFields` stores trip, fishing line and fish definitions. `settings.recordFields` stores gear (including combos and line history), waterbodies, launches, spots, drifts, home locations, anglers, expeditions, experiments and variants, saved setups, and trolling spreads. Checklist and checklist item custom fields are no longer supported; existing definitions and answers remain stored for compatibility. Moving a definition between these maps preserves its `field-…` ID. The owning record stores `customFieldValues[id] = {label, value}`. Text, number and choice inputs all store strings. Editors preserve old choices. A rename uses the current definition for display, and a Shared Trip ZIP can display the stored label without importing the sender’s settings.

Optional `methods`, `gearTypes` and fish `outcome` (`catch` or `missed`) narrow where inputs appear without removing answers. Gear can specify `customFieldMethod`; an absent method allows Fly Fishing inference, while `""` overrides it. Angler answers belong to the reusable person, not a trip reference. Individual saved setup and trolling spread rows use fishing line fields and copy answers when applied to a trip.

Lists edits the existing top-level arrays and three optional arrays in `settings.gearOptions`: `beadMaterials`, `beadFinishes` and `reelArbors`. Missing gear option arrays use starter choices; empty arrays stay empty. Restore appends missing defaults, comparing both labels and stable IDs. Method and equipment type renames update matching field rules, not historical records. `settings.methodTemperatureProfiles` stores per-method temperature profile overrides using trimmed lowercase keys. Customized methods and lure lists use `floatMethodSeeded` and `beadLureTypeSeeded` markers to distinguish intentional removals from older books. Desktop and mobile seed Bead into older lure lists unless `beadLureTypeSeeded` is already true; editing the list sets the marker so an intentional removal persists.

Settings → Logbook Fields contains custom fields, predefined lists, and rigging. Hiding or deleting a custom field definition preserves its saved answers. Both clients configure and render rigging details as `text`, `number`, or `choice`. Definitions live in `settings.riggingOptions`; setup and fish records store answers under stable `customRiggingField_` keys.

Desktop list autosave skips blank new options without discarding other edits.
Clearing an existing option still requires an explicit deletion.

Typed fishing measurements such as `waterTemp`, `weight`, and `fowCaught` are strings. When a unit preference changes, the client converts persisted numeric fishing values in the same save transaction, then updates the preference. This keeps existing trips, catches, lost fish, analytics, and edit forms physically consistent in the newly selected display unit. Free-form nonnumeric text is left unchanged.

Desktop landed, released, kept, and shaker totals sum catch quantities rather
than catch records. Speed reports honor the selected unit and explicit unit
suffixes; plausibility limits and slower/matched/faster comparisons use the
same physical speeds across mph, kph, and knots. These rendering fixes do not
reshape imported records or change the v2 archive/schema boundary.

## Location and Person

```json
{
  "id": "loc-lake-ontario",
  "name": "Lake Ontario",
  "waterbodyType": "lake",
  "coordinates": { "latitude": 43.2, "longitude": -79.5 },
  "launches": [
    { "id": "...", "name": "Launch name", "coordinates": { "latitude": 43.2, "longitude": -79.5 } }
  ]
}
```

Saved waterbodies may have a `waterbodyType` of `lake`, `pond`, or `river`.
Existing records can omit it. Basic Stats compares classified trips by looking up
their saved waterbody by ID, then by name for older records. River trips show
`None` for thermocline and exclude trip-level FOW range from calculations.

Waterbody names are unique across the logbook; area names are unique within
their waterbody. Edits compare trimmed names without regard to case. Renames
update trip labels by ID, falling back to names for older references without
IDs. Waterbody renames also update matching whole spot `lake` and drift
`waterbody` labels. Saving a waterbody keeps the latest saved areas. Deletion
rechecks trip and Home Port references when the change is committed.

Coordinates require both latitude and longitude within bounds. Either can be
zero, but `(0,0)` is not a usable pin. Blank or missing components are not zero.

A person is `{ id, name, photo? }`; `photo` is an optional image media reference in the `people` upload category. Trips reference the top-level people library by ID.

The optional `greatLakesOverride` field takes precedence over automatic detection for trolling and jigging. When unset, either the waterbody or selected area pin can qualify. Per-lake depth corrections use the shallow offset through 30 ft and the offshore offset from 80 ft, interpolating between them. Corrections affect future lookups only.

When coordinate detection identifies a Great Lake waterbody, both clients
default its editable `waterbodyType` to `lake`. Typing a whole-word `lake`,
`pond`, or `river` in the waterbody name also selects that type. A type chosen
by the user during the current editing session takes precedence.

## Fishing Spot

A spot is `{ id, name, lake?, coordinates, radiusMeters, boundaryType?, polygon? }`. The optional `lake` is a descriptive lake or waterbody label; names and IDs are unique, coordinates are required, and radius is stored in meters from 25 through 500. A missing `boundaryType` or `circle` uses the radius circle. `boundaryType: "polygon"` uses at least three valid, distinct, non-crossing vertices in `polygon`; `coordinates` remains the boundary's saved anchor and `radiusMeters` remains required for v2 compatibility. Spots remain global geographic areas rather than children of waterbodies.

Landed catches and lost fish use `spotId` plus `spotAssignmentMode` (`automatic` or `manual`). Automatic assignment uses manual catch coordinates before resolved/photo coordinates, matches the nearest spot whose active circle or polygon contains the catch, and uses spot ID to break equal-distance ties. Manual assignment can select any existing spot regardless of distance or explicitly store no spot. Both record types can use the normal location picker, metadata locks, and media-derived coordinates.

Saving spot changes recalculates automatic matches for landed catches and lost fish. The area editor shows saved trip, catch, and missed-fish locations and prevents saving a circle or polygon boundary that overlaps or touches another spot. Manual assignments to existing spots and explicit no-spot choices remain sticky. Deleting a spot keeps all trips and fish records; assignments to the deleted spot return to automatic matching and are recalculated against remaining spots. A later spot addition, resize, or boundary edit recalculates automatic matches again.

## Drift

A drift is `{ id, name, waterbody?, polygon }`. When created or edited in either client or MCP, `waterbody` must match a saved waterbody name; the editor exposes one Waterbody picker. Older records may omit it. `polygon` contains at least three latitude/longitude vertices and must enclose a nonzero, non-self-intersecting area. The area editor shows saved trip, catch, and missed-fish locations, and prevents saving a polygon that crosses itself or overlaps another drift. IDs and case-insensitive names are unique. New logbooks start with empty `locations` and `drifts` arrays. Changing the defaults does not replace saved polygons. Stats and MCP drift groups show both the drift name and its waterbody.

On Drifting trips, landed catches and lost fish use `driftId` and `driftAssignmentMode` (`automatic` or `manual`). Automatic assignment checks manual catch coordinates first, then recorded coordinates, and selects the smallest containing polygon; an ID tie-breaker keeps imported or older overlapping areas deterministic. Manual assignment can select any existing drift or explicitly clear the assignment. These fields remain optional on records from other methods.

Drifts are saved in the top-level logbook `drifts` collection; trips and fish entries store only their drift references. Saving drift changes recalculates automatic matches on Drifting trips. Manual assignments to existing drifts and explicit no-drift choices remain sticky. Deleting a drift never deletes a trip, catch, or lost-fish entry; assignments to the deleted drift return to automatic matching and are recalculated against the remaining drifts.

## Expedition

An expedition represents one multi-day fishing vacation and contains `id`, required `name`, required ISO `startDate` and `endDate`, plus optional `destination` and `notes`. The end date must be on or after the start date. Trips join an expedition through optional `trip.expeditionId`. Deleting an expedition in the UI keeps its trips and clears their references.

## Trip

| Group | Verified fields |
|---|---|
| Identity/location | `id`, `title`, `date`, `expeditionId`, `experimentIds[]`, `location`, `locationId`, `launch`, `launchId` |
| Time | `launchTime`, `linesPulledTime`, `idleHours`, `hours`, `pausedAt` |
| Optional Mobile GPS track | `track.recording`, `segmentId`, `segmentStartedAt`, `utcOffsetMinutes` (east positive), `points[]` (latitude, longitude, Unix millisecond timestamp, segment ID, optional accuracy in metres) |
| Classification | `targetSpecies`, `method`, `intent`, `tripRating` |
| Conditions | `waterTemp`, `waterClarity`, `weather`, `waveHeight`, `waveChop`, `wind`, `structure`, `flyHatch`, `waterLevel`, `probeTemperatureProfile[]` |
| Narrative/media | `notes`, `notePhotos[]`, optional live `coordinates` |
| Nested records | `people[]`, `gearUsed[]`, `catches[]`, `lostFish[]` |
| Enrichment/live state | `weatherData`, `liveStatus`, `liveEvents[]` |

The desktop editor preserves v2 trip fields it does not directly edit, including mobile live-event/state fields and live coordinates. `isDraft` is a transient desktop write state; it is not used as a cross-client trip field.

`launchTime` is the trip start time. A lines pulled time earlier than the start time is treated as overnight for hours and weather date selection. Fishing duration, rates, weather windows, and time-based analytics use the trip start through lines pulled.

Equal valid clocks mean zero hours. Edits to the clocks or idle time update `hours` after subtracting nonnegative idle hours, with a minimum of zero. Incomplete historical clocks use stored net hours. Changing a setup's timing updates its lure and flasher minutes.

The trip start time is stored in `launchTime`; the end of fishing is stored in `linesPulledTime`.

## Setup Line (`trip.gearUsed[]`)

Float Fishing setup lines may include `floatRig` with float mounting, rating in
grams, float-to-hook and leader lengths in feet, shot pattern, hook size, and
river current. Both clients use the same seven optional fields; trip depth-unit
preferences do not change the float rig's lengths.

`id`, optional `personId`, `startTime`, `endTime`, `changeNote`, `side`, `lineLabel`, `comboId`, `rodId`, `reelId`, `lureId`, `flasherId`, `presentation`, `dipseyDiverColor`, `hasLeadcore`, `hasCheater`, `cheaterLureId`, `distanceBehind`, `attachedWeightOz`, `lureMinutes`, `flasherMinutes`, `rigging`, and `riggingDetails`. `dipseyDiverColor` is a free-form string used by High Diver and Low Diver setup lines. `attachedWeightOz` is used for Outside Board, Inside Board, and Chute Rod setup lines.

Selecting a bead lure on a Drifting trip defaults an empty rigging to `3 way`.

Setup rows intentionally do not collect fish-specific speed/depth parameters.

`gearUsed[].leaderStrengthLb` is optional positive decimal text in pounds. Blank or missing means unrecorded. This is the strength of the leader on that rod deployment, and changing fish-weight units does not convert it. Fish follow the setup revision identified by `setupLineId`, including cheater catches on that rod. Basic Stats, Advanced Stats, and Leaderboard compare the logged strengths. Rates use closed rod deployments, including deployments without bites, and fish that can be attributed to that timed effort. Untimed deployments still contribute linked landed and lost fish counts.

## Experiments

Optional `experiments[]` records hold a stable ID, name, notes, archive status, and variants. New or edited experiments use at least two named variants. Older records may omit `variants`; clients preserve them and allow variants to be added explicitly.

Optional `trip.experimentIds[]` lists the experiments selected for the trip. Each setup can carry one `experimentAssignments[]` entry per experiment, with an `experimentId` and a `variantId`. A setup can contribute to several experiments, with its results counted separately in each. Linked landed and missed fish follow `setupLineId`. Rod-hours sum closed setup intervals, including overnight deployments and setups with zero recorded fish. Incomplete intervals contribute fish counts and are excluded from hourly rates.

Full logbook backups carry the definitions and assignments. Shared Trip ZIPs omit them on export and import.

## Catch and Lost Fish

Live quick catches and losses may include `strikeTimestamp` (Unix milliseconds).
It refines GPS attribution only if its trip-local minute agrees with `time`.
Neither this field nor the track offset is required for v2 imports. See
[tracked effort and statistical reports](STATISTICAL_ANGLER_FEATURES.md#how-to-read-the-reports).

Common fields include `id`, `personId`, `time`, `waterDepth`, `depthDown`, `presentation`, `direction`, `fowCaught`, `gpsSpeed`, `ballSpeed`, `ballTemp`, `retrieve`, `ballDepth`, `deepestRigger`, `cheaterDepth`, `lineBehindBoard`, `estimatedLureDepth`, `dipseySetting`, `lineOut`, `estimatedDepth`, `notes`, `setupLineId`, `setupLineTarget`, `rodId`, `lureId`, `flasherId`, `rigging`, and `riggingDetails`. `deepestRigger` is a per-fish marker available only for a main downrigger catch, never a cheater catch.

Setup lines, landed catches, and lost fish share the optional string fields `riggingWeight`, `riggingHookSize`, `riggingLeaderLength`, `riggingDropLength` (hook to weight), and `jigheadColor`. Each editor shows the applicable fields for the selected rig. Jighead and Ned both support jighead color. Weight accepts entries such as `1/8 oz` or `3.5 g`. The editor preserves the entered unit. Stats can inherit applicable values from a linked setup of the same rigging. An explicitly blank fish field suppresses inheritance for that field. Legacy `riggingDetails` text remains readable as saved rig notes and available to Stats.

Catch depth uses named fields. A generic `depth` field is not part of v2 because it cannot distinguish `waterDepth` from `depthDown`.

Each newly logged fish has its own record. Legacy `quantity` values count toward fish totals and rates, not the number of attachments or editable records. A missing or empty quantity means one fish. Single-trip shares include the source units; a merge converts the incoming trip and reel measurements only. A full logbook restore replaces the document and media, including the previous queue, using the units recorded in the archive.

Landed catches additionally use `species`, `released`, `length`, and `weight`; both landed catches and lost fish can use `manualCoordinates`, `coordinates`, `lockedLocationCoordinates`, `spotId`, `spotAssignmentMode`, `driftId`, `driftAssignmentMode`, `photoLocationId`, `heroPhotoId`, `photos[]`, and optional `weatherData`. Lost fish use `possibleSpecies` and force `released: false` while retaining the shared location and media fields.

Landed catches can store `gender` as `male`, `female`, or `unknown`. Both clients display missing values as Unknown. Basic Stats compares the landed quantities and percentages for Male and Female under the current filters, excluding Unknown from the comparison totals. Advanced Stats offers Gender as a comparison and a split, using the same known-gender catches.

Analytics, trip summary totals, and shared reports honor the optional numeric `quantity`. The desktop form has no quantity input, so it preserves an existing value when editing that fish. Newly created UI records default to one fish.

## Gear Entities

- Lure: `id`, `name`, `type`, optional `meatRigType` when `type` is `Meat Rig`, optional `softPlasticType` when `type` is `Soft Plastic`, optional `flyCategory` when `type` is `Fly`, optional `beadSize` when `type` is `Bead`, optional `bladeType` when `type` is `Worm Harness` or `Spinnerbait`, `brand`, `color`, `notes`, media fields. The Fly subtype selector uses `flyCategory` so existing flies participate in the same Stats subtype breakdown as soft plastics. Settings → Logbook Fields → Lists supports custom subtype values. These classify the lure itself; setup/catch rigging remains separate.
- Flasher: same core shape as lure.
- Rod: `id`, `shortName`, `type`, `brand`, `name`, `length`, `power`, `action`, `lureRating`, `purchaseAmount`, `dateBought`, `notes`, media fields.
- Reel: `id`, `shortName`, `style`, `brand`, `name`, `size`, `weight`, `gearRatio`, `retrieveRate`, `maxDrag`, `monoCapacity`, `braidCapacity`, `purchaseAmount`, `dateBought`, `notes`, media fields, `lineHistory[]`.
- Combo: `id`, `shortName`, `rodId`, `reelId`, `notes`.
- Line history: `id`, `spooledDate`, `discardedDate`, `type`, `brand`, `name`, `weight`, `diameterIn`, `diameterMm`, `color`, `monoBacking`, `notes`.

Reels may contain multiple line-history records. The desktop reel editor edits the most recently spooled entry and retains all other entries when saving.

Gear media is stored in `media[]`; `heroMediaId` selects a featured item.

Live Bait and Dead Bait use the same `lures[]` records and `lureId` references as other lures. The Species field is stored in `name` so existing archives and pickers can read it. The bait editor needs only type and species. Stats separates live and dead bait even when they share a species; in Advanced Stats, choose **Lure type** and select either bait type under **Show subtypes for** to compare species within that type.

Roe Bag also stores species in `name`, with `color`, optional `roeBagStyle` (Floating or Standard), and optional `roeBagSize` (Small, Medium, or Large). Both clients expose only these details. Stats supports its species breakdown, color, lure size, and Roe bag style comparisons. Blank style/size means unrecorded; existing v2 archives remain valid.

## Media Reference and Sidecar

Embedded media references use `id`, `category`, and `filename`, with optional `name`, `caption`, `mediaType`, `mimeType`, `previewFilename`, `coordinates`, and `captureTime`. The sidecar stores upload metadata. Runtime URLs are derived from the category and filename and are not saved in the logbook.

Upload categories are `catch-photos`, `trip-photos`, `lures`, `flashers`, `reels`, `rods`, `people`, and `queue`.

Full backups build `mediaInbox` from queued originals included in the ZIP, retaining matching Mobile IDs and annotations. Sidecars and previews are not queue items. During cloud restore, overwritten originals and previews are backed up until the new document is installed.

Import converts typed measurements into the receiving logbook's selected units. Numeric input supports a leading sign and decimal comma; a legacy fish `quantity` such as `1,000` uses thousands grouping.

## Weather Data

Trip `weatherData` may contain:

- `source`, `fetchedAt`, `timezone`, `units`.
- `daily`: normalized daily conditions.
- `hourly`: trip-window normalized records.
- `tripWindow`: averages/sums/min/max plus barometric trend rate.
- `trend`: deltas and labels.
- `frontTag`.
- `marine`: source/timezone/units/hourly and wave snapshot or unavailable status.
- `sunMoon`: API-backed sunrise/sunset/moon fields.

Landed and lost fish can each store one nearest normalized `hourly` record. Manual fish coordinates take priority. A failed fish lookup preserves that fish's saved data. Trip weather uses a launch pin, a waterbody pin, then standalone trip GPS.

Mobile observations can use `current`, `tripWindow.currentAtRefresh` or `environmentalContext.weather.current`, with metric wind and precipitation, `marine.current`, and `sunMoon.results`. The shared weather reader converts these for display and Stats without rewriting the v2 snapshot. A newer dated fish enrichment takes precedence over an older observation. Hourly arrays are not scalar readings. Timed precipitation reports use the saved window total or complete hourly samples, not a single launch observation.

## Validation

Backend validation recursively checks JSON value types, requires schema version 2 and the complete collection set, and validates record IDs, expedition dates, settings, units, locations, coordinates, people, and trip child collections. Errors include the failing JSON path. Normal reads and writes return or store the validated document unchanged. Canonical defaults are used only when storage is empty.

## Shared Trip ZIP

Shared copies stop recording and cannot become a second live trip. Setup references include the owner, cheater lure, and both components of a rod/reel combo. Matching a spot requires the same boundary type and polygon as well as the same name, lake, centre and radius.

When multiple exact combo candidates use the same mapped rod and reel, a unique matching name breaks the tie. A valid remembered combo link takes priority.

A Shared Trip ZIP is a portable, single-trip snapshot rather than a database backup. Its manifest format is `fishing-logbook-shared-trip` version 2 and its `logbook.json` contains exactly one trip with only the people, location/launch, spots, drifts, used gear, and media references required to display it. Import creates a new local trip ID and reviews referenced people, waterbodies, launches, spots, drifts, lures, flashers, reels, rods, and rod/reel combos. A unique exact match can be preselected; a close match is shown for confirmation. A combo is exact only when its incoming rod and reel resolve to the same local components; a name match with a different pairing remains a possible match for confirmation. The recipient can link an incoming item to an existing local one or create a separate item. `settings.sharedTripLinks` remembers each source collection/ID to local ID choice, so later trips from that source reuse it. The link never overwrites details on the recipient's item. Unrelated settings, expedition history, and records are not imported.

## Bead lures and rigs

Bead lures optionally store `beadMaterial` (such as Soft, Hard plastic, or Glass) and `beadFinish` (such as Translucent or Opaque), alongside existing `beadSize`, color, brand/model, glow, and media. Lures do not have a quantity-owned field.

Setup rows, catches, and lost fish optionally store `beadCount` as an integer from 1 through 3. The existing `lureId` is bead 1; `secondBeadLureId` and `thirdBeadLureId` reference the other bead variants. Repeating the same lure ID is allowed. `thirdBeadSpacing` describes the spacing between beads 2–3 as explicit text with units (e.g. `12 in`), unchanged by unit preference changes and not a numeric depth value. Bead numbering follows the primary lure and subsequent selections, without imposing a direction along the leader.

Selecting a setup copies its bead rig onto the fish as an editable snapshot. Opening or editing a setup does not replace existing catch snapshots. Reducing the bead count clears unused extra bead references and spacing. Shared Trip export includes all selected beads and their media; import remaps all three references, and gear deletion clears the extra references. Fish quantities and landed/lost separation are unchanged. Existing lure analytics attribute fish to the primary `lureId`; extra beads describe the rig and do not multiply catches or lure fishing time. The fields are supported by both clients.

## Automatic weather-front classification

Trip `weatherFront` is automatically estimated as `pre-front`, `during-front`, `post-front`, or `no-front`. Empty or absent means Unclassified, never No front. Neither client offers manual selection. The displayed value comes from `weatherData.frontAssessment`, or from the saved `weatherFront` when its source is automatic. Older saved classifications without an automatic assessment appear as Unclassified until weather data is refreshed. The one-time historical reclassification replaces all saved values with an estimate, or Unclassified when weather is unavailable. `weatherData.frontTag` remains independent. Optional `weatherFrontSource` retains `automatic` and `manual` as schema-compatible values for older archives; no schema-version bump is required.

Desktop trip filters and search use the automatic classification. In both clients, Basic Stats summarizes landed quantities, trips, and fish per hour by weather front. Advanced Stats includes the same groups under Conditions, with additional measures such as fishing hours and skunk rate. Skunk trips count in both sections, and Unclassified is separate from No front. Map popups retain the source-trip action and show an automatic classification when available.

### Automatic weather-front estimates

`schema/weather-front-rules.js` is the editable classifier shared through generated desktop/mobile copies. Clients fetch Open-Meteo hourly context for the day before through the day after fishing (including overnight end dates). Passage candidates require a 6-hour temperature change of at least 3 C, wind shift of at least 45 degrees with winds at least 5 km/h on both sides, and either a pressure trough (at least 1 hPa on each side) or a supporting 2 hPa pressure change. Neighboring candidates collapse to their strongest signal. During front covers the fishing window plus 2 hours of timing uncertainty; pre/post covers 24 hours on either side. No front means no detected pattern with at least 90% valid hourly coverage and both window edges present. Incomplete data remains unclassified. Thresholds are application heuristics, not provider-issued front analyses. Weak, stationary or occluded fronts may be missed, and local wind/temperature changes may resemble a passage.

Sources: [Open-Meteo historical hourly API](https://open-meteo.com/en/docs/historical-weather-api), [NOAA surface fronts](https://www.noaa.gov/jetstream/wxmaps). Point weather is evidence for an estimate, not a verified synoptic front position. Requests can fail without blocking trip saves.
