import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = [
  "trip-editor.js",
  "trip-rows.js",
  "trip-save.js",
  "trip-draft.js",
  "form-utils.js",
  "photos.js",
  "trolling-spread.js",
  "gear-dialogs.js",
  "gear-draft.js",
  "settings.js",
  "settings-core.js",
  "settings-draft.js",
  "settings-fields.js",
  "settings-locations.js",
  "saved-setups.js",
  "checklists.js"
];

const tokenPattern = /\.(value|checked|dataset|selectedOptions)\b|\[['"](?:value|checked|dataset)['"]\]/g;
const writePattern = /\.(value|checked)\s*=|\.dataset(?:\.[\w$]+|\[[^\]]+\])?\s*=|delete\s+\w+\.dataset|setAttribute\("value"/;

const allowedReadPatterns = [
  // Not DOM controls: data objects, Date, Object.values, EXIF entries, SVG points.
  /valueOf\(\)/,
  /Object\.values/,
  /entry\.valueOffset/,
  /option\.value/,
  /row\.value/,
  /target\.dataset\.chart/,
  /svg\.dataset\.chart/,
  /chart\.dataset\.tooltipBound/,

  // Trip validation/focus and backward-compatible value helpers. These do not
  // build persisted records; save still flows through ui.tripDraft.
  /requiredFields\.filter/,
  /tripDateValue/,
  /tripDateDisplay\?\.value/,
  /export function getValue/,
  /document\.querySelector\(`#\$\{valueId\}`\)\.value/,
  /els\.tripRating\.value/,

  // Probe-temperature editor metadata is intentionally stored on generated
  // controls because each editable depth input is its own browser primitive.
  /probeTemperature(Display|Dirty|Raw)/,
  /probeDepthFeet/,
  /input\.value\.trim\(\)/,

  // People selectors still provide labels and temporary IDs for rendered
  // person rows; trip persistence reads the normalized draft.
  /personId/,
  /selectedOptions\[0\]\?\.textContent/,
  /select\?\.selectedOptions/,
  /input\?\.value\.trim\(\)/,
  /select\.value/,
  /select\?\.value/,
  /customName = input\.value/,
  /select\.value !== "__new__"/,

  // Row/card identity and UI state only; domain values come from drafts.
  /dataset\.(catchId|rowId|gearId|lineId|checklistId|checklistItemId|savedSetup|trollingSpread|sourceIndex|settingsPanel|unitSetting|bathymetry|selectedSetupLine|selectedRodId|autoAddedSpread|disclosureReady|optionIndex|predefinedKey|fishingSpotId)/,
  /dataset\?\.lineId/,
  /dataset\?\.gearId/,
  /dataset\?\.catchId/,
  /dataset\?\.rowId/,
  /event\.target\.dataset/,
  /closest\("\[data-saved-setup-new-method\]"\)\?\.dataset/,

  // Control reads that are only used to preserve a user's current selection
  // while repopulating options.
  /populate(Lure|Flasher)Select\(select, select\.value\)/,
  /selectedValue \|\| select\.value/,

  // Settings visual previews. Saves normalize settingsUi drafts, not these controls.
  /syncTrollingSpreadRowFields/,
  /const color = input\.value/,
  /privateLocationRadiusProgress\(input\.value\)/,
  /fishingSpotRadiusProgress\(input\.value\)/,
  /\.fishing-spot-(name|lake)"\)\?\.value/,
  /label\.dataset\.unitLabel/,
  /input\.checked = input\.value ===/,

  // Media metadata UI state and file-input clearing.
  /metadataLock/,
  /lockedLocation/,
  /photoLocationId/,
  /heroPhotoId/,
  /unknownInput\?\.checked/,
  /event\.target\.value = ""/,
  /#(lure|flasher|reel|rod)Image"\)\.value/,
  /catch-photo-(gps|hero)-/,

  // Draft-derived rendering writes can read the draft-side value property.
  /typeof row === "object" \? row\.value/
];

function isAllowedRead(file, line) {
  return allowedReadPatterns.some((pattern) => pattern.test(line))
    || (file === "trip-rows.js" && /node\.dataset|sourceRow\.dataset/.test(line))
    || (file === "form-utils.js" && /updateTripRow/.test(line))
    || (file === "checklists.js" && /dataset\.checklist/.test(line))
    || (file === "saved-setups.js" && /dataset\.savedSetup|dataset\.pickSavedSetup/.test(line))
    || (file === "settings.js" && /dataset\.trollingSpread|dataset\.settingsPanel/.test(line))
    // Settings navigation and filtering are transient, not inputs to a save.
    || (file === "settings.js" && /dataset\.(settingsGroupButton|group)\b/.test(line))
    // MCP settings and copy controls perform permission and clipboard actions;
    // these values do not feed logbook settings drafts.
    || (file === "settings.js" && /mcpAllowTripCreation|mcpAllowLogbookEdits|mcpSetupPrompt|mcpHttpEndpoint/.test(line))
    || (file === "settings.js" && /tab\.dataset\.(settingsTab|group)\b|const query = search\.value\.trim\(\)/.test(line));
}

const unexpected = [];

for (const file of files) {
  const source = readFileSync(new URL(`../static/js/${file}`, import.meta.url), "utf8");
  source.split(/\r?\n/).forEach((line, index) => {
    tokenPattern.lastIndex = 0;
    if (!tokenPattern.test(line)) return;
    if (writePattern.test(line)) return;
    if (isAllowedRead(file, line)) return;
    unexpected.push(`${file}:${index + 1}: ${line.trim()}`);
  });
}

assert.deepEqual(unexpected, [], `Unexpected control reads:\n${unexpected.join("\n")}`);
