import { html, joinHtml, setHtml } from "./html.js";
import { renderFishExperiments, renderSetupExperiments } from "./experiment-trip.js";
import { createId } from "./app-defaults.js";
import { catchGender } from "./catch-gender.js";
import { state, ui } from "./app-state.js";
import { automaticSpotId, choiceLabel, findLocationByIdOrName, isRunningTrip, optionChoices, optionLabels, spotName, trollingSpreadById } from "./app-normalization.js";
import { automaticDriftId, driftName } from "./drifts.js";
import { formatDisplayTime } from "./app-units.js";
import { els } from "./app-elements.js";
import { isUsableCoordinates } from "./app-media.js";
import { flashAutoFilledField, tripLocationCoordinates, updateCatchLocationSummary } from "./locations.js";
import { syncUnitLabels } from "./settings.js";
import { catchSpeciesOptions, formatDate, populateChoiceSelect, populateOptionSelect } from "./dashboard.js";
import { fishCoordinatesFromRow, manualCoordinatesFromRow, renderCatchPhotos, updateMetadataLockButtons } from "./photos.js";
import { getValue, syncFishPersonSelect, syncTripFormChrome } from "./trip-editor.js";
import { comboName, lureName, rodName } from "./gear-core.js";
import { populateComboSelect, populateFlasherSelect, populateLureSelect, renderFlasherPreview, renderLurePreview, tripRodIsAvailable } from "./gear-pickers.js";
import { defaultSetupLineSide, renderLiveTrollingSpread, setupLineAutoLabel, setupLineSideLabel } from "./trolling-spread.js";
import { isTrollingTrip, populateStructureSelect, updateCheaterDepth, updateLeadcoreEstimatedDepth, updatePresentationFields, updateTrollingVisibility } from "./form-utils.js";
import { applyTripDraftBindings, draftRecordForRow, findDraftRecord, insertTripRow, populateRiggingFields, replaceDraftRecord, replaceTripRows, updateTripRow } from "./draft-binding.js";
import { catchCurrentDisplayValues, isGreatLakesFishingTrip, loadSavedFishingConditions } from "./trip-fishing-conditions.js";

import { mountBeadRigEditor, refreshBeadRigEditor } from "./bead-rig-editor.js";
import { BEAD_RIG_FIELDS, beadRigPatch } from "./bead-rig.js";
import { renderFloatRigFields } from "./float-rig.js";
import { leaderStrengthInput, leaderStrengthLabel } from "./leader-strength.js";
import { RIGGING_FIELD_KEYS } from "./rigging-fields.js";
import { recordedCustomRiggingKeys, resolveRigging, riggingSelectionPatch, riggingSnapshot } from "./rigging-detail-fields.js";
import { refreshTimeDisplay } from "./time-picker.js";
import { translate } from "./language.js";
import { sortRiggingOptions } from "./option-ordering.js";
import { riggingLabel, riggingNames, riggingVisible } from "./logbook-customization.js";
import { renderLogbookFieldInputs } from "./logbook-field-inputs.js";

const catchFishingRequestIds = new WeakMap();
const DRIFTING_BEAD_RIGGING = "3 way";

export function populateRiggingSelect(select, selectedValue = select?.value || "") {
  if (!select) return;
  const names = sortRiggingOptions(riggingNames(state)).filter(value => riggingVisible(state.settings, value));
  if (selectedValue && !names.includes(selectedValue)) names.push(selectedValue);
  const choices = names.map(value => ({ value, label: riggingLabel(state.settings, value) }));
  populateChoiceSelect(select, choices, "Select rigging", selectedValue);
  select.value = selectedValue;
}

export function addCatchRow(catchItem = {}) {
  return addFishRow(catchItem, {
    container: els.catchRows,
    lost: false,
    defaultRod: !ui.tripDraftHydrating && !catchItem.id
  });
}

export function addLostFishRow(fishItem = {}) {
  return addFishRow(fishItem, { container: els.lostFishRows, lost: true });
}

export function expandAndRevealTripRow(row) {
  if (!row) return;
  row.classList.remove("collapsed");
  row.querySelector("[data-toggle-row]")?.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => {
    row.scrollIntoView({ behavior: "smooth", block: "center" });
    const fields = row.querySelectorAll("input:not([type=hidden]), select");
    [...fields].find(field => !field.disabled && field.getClientRects().length)?.focus({ preventScroll: true });
  });
}

export function defaultFishTime(catchItem = {}) {
  return catchItem.timeUnknown ? "" : catchItem.time || "";
}

export function applyDriftingBeadRiggingDefault(row) {
  if (String(ui.tripDraft?.method || "").trim().toLowerCase() !== "drifting" || !row) return false;
  if (!riggingVisible(state.settings, DRIFTING_BEAD_RIGGING)) return false;
  const record = draftRecordForRow(row);
  const lureId = record?.lureId || "";
  const lure = state.lures.find((item) => String(item.id) === String(lureId));
  if (!record || String(lure?.type || "").trim().toLowerCase() !== "bead" || String(record.rigging || "").trim()) return false;

  const select = row.querySelector(".catch-rigging, .trip-gear-rigging");
  populateRiggingSelect(select, DRIFTING_BEAD_RIGGING);
  if (select) select.value = DRIFTING_BEAD_RIGGING;
  const collection = row.getAttribute("data-draft-collection")
    || (row.classList.contains("gear-used-row") ? "gearUsed" : row.classList.contains("lost-fish-row") ? "lostFish" : "catches");
  updateTripRow(collection, record.id || row.dataset.gearId || row.dataset.catchId || row.dataset.rowId, { rigging: DRIFTING_BEAD_RIGGING });
  populateRiggingFields(row, { ...record, rigging: DRIFTING_BEAD_RIGGING });
  return true;
}

export function applyDriftingBeadRiggingDefaults(rows = document.querySelectorAll(".catch-row, .gear-used-row")) {
  return [...rows].reduce((count, row) => count + Number(applyDriftingBeadRiggingDefault(row)), 0);
}

export function refreshCatchFishingConditions(row, tripOverride = null) {
  const speedInput = row?.querySelector(".catch-current-speed");
  const directionInput = row?.querySelector(".catch-current-direction");
  if (!speedInput || !directionInput) return;
  const requestId = (catchFishingRequestIds.get(row) || 0) + 1;
  catchFishingRequestIds.set(row, requestId);
  const trip = tripOverride || ui.tripDraft || {};
  if (!isGreatLakesFishingTrip(trip, state.locations)) {
    speedInput.value = "";
    directionInput.value = "";
    speedInput.title = "";
    directionInput.title = "";
    return;
  }
  if (!els.tripDialog?.open || !row.isConnected) return;

  const catchItem = findDraftRecord(row.classList.contains("lost-fish-row") ? "lostFish" : "catches", row.dataset.catchId) || {};
  const coordinates = fishCoordinatesFromRow(row) || tripLocationCoordinates(trip);
  if (!isUsableCoordinates(coordinates)) {
    speedInput.value = translate("No map pin");
    directionInput.value = translate("No map pin");
    speedInput.title = translate("Add a map pin to the catch or trip location to load current conditions.");
    directionInput.title = speedInput.title;
    return;
  }

  speedInput.value = translate("Loading…");
  directionInput.value = translate("Loading…");
  loadSavedFishingConditions(trip, coordinates, catchItem).then((conditions) => {
    if (!row.isConnected || catchFishingRequestIds.get(row) !== requestId) return;
    const values = catchCurrentDisplayValues(conditions || {}, catchItem);
    speedInput.value = values.speed;
    directionInput.value = values.direction;
    const current = conditions?.currentProfile || {};
    const sampleTime = current.historyTime || conditions?.time || translate("Saved NOAA sample");
    const location = current.modelLocation;
    const hasModelLocation = typeof location?.latitude === "number" && Number.isFinite(location.latitude)
      && typeof location?.longitude === "number" && Number.isFinite(location.longitude);
    const hasSampleDistance = typeof current.sampleDistanceKm === "number" && Number.isFinite(current.sampleDistanceKm);
    const modelPoint = hasModelLocation
      ? translate("Model cell {latitude}, {longitude}{distance}")
        .replace("{latitude}", location.latitude.toFixed(3))
        .replace("{longitude}", location.longitude.toFixed(3))
        .replace("{distance}", hasSampleDistance ? ` (${current.sampleDistanceKm.toFixed(1)} ${translate("km away")})` : "")
      : "";
    const title = [translate(values.note), modelPoint, sampleTime].filter(Boolean).join(" · ");
    speedInput.title = title;
    directionInput.title = title;
  }).catch(() => {
    if (!row.isConnected || catchFishingRequestIds.get(row) !== requestId) return;
    speedInput.value = translate("Unavailable");
    directionInput.value = translate("Unavailable");
    speedInput.title = translate("No saved current reading was available for this catch time and location.");
    directionInput.title = speedInput.title;
  });
}

export function refreshAllCatchFishingConditions(tripOverride = null) {
  document.querySelectorAll("#tripDialog .catch-row").forEach((row) => refreshCatchFishingConditions(row, tripOverride));
}

export function populateCatchSpotSelect(row, catchItem = {}) {
  const select = row?.querySelector(".catch-spot");
  if (!select) return;
  const mode = catchItem.spotAssignmentMode === "manual" ? "manual" : "automatic";
  const requestedSpotId = String(catchItem.spotId || "");
  const automaticId = automaticSpotId({
    ...catchItem,
    manualCoordinates: manualCoordinatesFromRow(row),
    coordinates: fishCoordinatesFromRow(row)
  });
  const automaticName = spotName(automaticId);
  const automaticLabel = automaticName || "No spot match";
  setHtml(select, joinHtml([
    html`<option value="__automatic__">${automaticLabel}</option>`,
    html`<option value="__none__">${translate("No spot")}</option>`,
    ...state.spots.map((spot) => html`<option value="${spot.id}">${spot.name}</option>`)
  ]));
  select.value = mode === "automatic" ? "__automatic__" : (state.spots.some((spot) => spot.id === requestedSpotId) ? requestedSpotId : "__none__");
}

export function refreshCatchSpotSelect(row) {
  const select = row?.querySelector(".catch-spot");
  if (!select) return;
  const record = fishRecordForRow(row);
  const value = record.spotSelection || (record.spotAssignmentMode === "manual" ? (record.spotId || "__none__") : "__automatic__");
  populateCatchSpotSelect(row, {
    spotAssignmentMode: value === "__automatic__" ? "automatic" : "manual",
    spotId: value.startsWith("__") ? "" : value
  });
  populateCatchDriftSelect(row, record);
}

export function populateCatchDriftSelect(row, fish = {}) {
  const select = row?.querySelector(".catch-drift");
  if (!select) return;
  const automaticId = automaticDriftId({ ...fish, manualCoordinates: manualCoordinatesFromRow(row), coordinates: fishCoordinatesFromRow(row) });
  const mode = fish.driftAssignmentMode === "manual" ? "manual" : "automatic";
  setHtml(select, joinHtml([
    html`<option value="__automatic__">${driftName(automaticId) || "No drift match"}</option>`,
    html`<option value="__none__">${translate("No drift")}</option>`,
    ...state.drifts.map((drift) => html`<option value="${drift.id}">${drift.name}</option>`)
  ]));
  select.value = mode === "automatic" ? "__automatic__" : (state.drifts.some((drift) => drift.id === fish.driftId) ? fish.driftId : "__none__");
}

export function updateUnknownTimeField(row) {
  const unknown = Boolean(fishRecordForRow(row).timeUnknown);
  const timeInput = row.querySelector(".catch-time");
  if (!timeInput) return;
  if (unknown) {
    timeInput.value = "";
    refreshTimeDisplay(timeInput);
    updateTripRow(row.classList.contains("lost-fish-row") ? "lostFish" : "catches", row.dataset.catchId, { time: "" });
  }
}

export function setControlValue(control, value = "") {
  if (!control) return;
  if (control.type === "checkbox" || control.type === "radio") {
    control.checked = Boolean(value);
    return;
  }
  control.value = value;
  refreshTimeDisplay(control);
}

export function clearUnknownCatchDetails(row) {
  const record = fishRecordForRow(row);
  BEAD_RIG_FIELDS.forEach((key) => { delete record[key]; });
  refreshBeadRigEditor(row, true);
  [
    ".catch-person",
    ".catch-time",
    ".catch-time-unknown",
    ".catch-released",
    ".catch-structure",
    ".catch-water-depth",
    ".catch-depth-down",
    ".catch-latitude",
    ".catch-longitude",
    ".catch-setup-line",
    ".catch-rod",
    ".catch-lure",
    ".catch-rigging",
    ".catch-retrieve",
    ".catch-presentation",
    ".catch-direction",
    ".catch-fow",
    ".catch-gps-speed",
    ".catch-ball-speed",
    ".catch-ball-temp",
    ".catch-shaker",
    ".catch-ball-depth",
    ".catch-deepest-rigger",
    ".catch-flatline-weight-oz",
    ".catch-line-behind-board",
    ".catch-leadcore-colors",
    ".catch-estimated-lure-depth",
    ".catch-dipsey-setting",
    ".catch-line-out",
    ".catch-estimated-depth",
    ".catch-notes"
  ].forEach((selector) => setControlValue(row.querySelector(selector)));
  populateRiggingFields(row, {});
  row.catchPhotos = [];
  row.catchWeatherData = null;
  row.catchMetadataLocks = { time: false, location: false, fow: false };
  row.dataset.metadataLockTime = "false";
  row.dataset.metadataLockLocation = "false";
  row.dataset.metadataLockFow = "false";
  delete row.dataset.lockedLocationLatitude;
  delete row.dataset.lockedLocationLongitude;
  updateTripRow(row.classList.contains("lost-fish-row") ? "lostFish" : "catches", row.dataset.catchId, {
    personId: "",
    time: "",
    timeUnknown: false,
    kept: false,
    structureType: "",
    waterDepth: "",
    depthDown: "",
    manualCoordinates: null,
    setupLineValue: "",
    setupLineId: "",
    setupLineTarget: "",
    rodSelect: "",
    rodId: "",
    lureId: "",
    ...riggingSnapshot(),
    retrieve: "",
    presentation: "",
    direction: "",
    fowCaught: "",
    gpsSpeed: "",
    ballSpeed: "",
    ballTemp: "",
    shaker: false,
    ballDepth: "",
    deepestRigger: false,
    flatlineWeightOz: "",
    lineBehindBoard: "",
    leadcoreColors: "",
    estimatedLureDepth: "",
    dipseySetting: "",
    lineOut: "",
    estimatedDepth: "",
    notes: "",
    photos: [],
    weatherData: null,
    metadataLocks: { time: false, location: false, fow: false },
    lockedLocationCoordinates: null
  });
  renderCatchPhotos(row);
  renderLurePreview(row);
  updateMetadataLockButtons(row);
  updateCatchLocationSummary(row);
}

export function updateCatchDetailsUnknown(row, { clear = false } = {}) {
  if (!row) return;
  const detailsUnknown = Boolean(fishRecordForRow(row).detailsUnknown);
  if (detailsUnknown && clear) clearUnknownCatchDetails(row);
  row.classList.toggle("details-unknown", detailsUnknown);
  row.querySelectorAll(".catch-detail-optional:not(.catch-details-unknown-allowed)").forEach((field) => {
    field.classList.toggle("hidden", detailsUnknown);
  });
  updateUnknownTimeField(row);
  if (detailsUnknown) updatePresentationFields(row);
  else updateTrollingVisibility();
  updateRowSummary(row);
  renderLiveTrollingSpread();
}

export function defaultSetupStartTime(gearItem = {}) {
  if (String(gearItem.durationHours ?? "").trim() && !gearItem.startTime && !gearItem.endTime) return "";
  return gearItem.startTime ?? ui.tripDraft?.launchTime ?? "";
}

export function defaultSetupEndTime(gearItem = {}) {
  if (String(gearItem.durationHours ?? "").trim() && !gearItem.startTime && !gearItem.endTime) return "";
  return gearItem.endTime ?? (ui.tripDraft?.linesPulledTime || "");
}

export function syncTripTimesToBlankRows() {
  const startTime = ui.tripDraft?.launchTime || getValue("launchTime");
  const endTime = ui.tripDraft?.linesPulledTime || getValue("linesPulledTime");
  if (startTime) {
    document.querySelectorAll("#tripGearRows .trip-gear-start-time").forEach((field) => {
      const row = field.closest(".gear-used-row");
      const record = gearRecordForRow(row);
      if (record.startTime || String(record.durationHours ?? "").trim()) return;
      field.value = startTime;
      refreshTimeDisplay(field);
      updateTripRow("gearUsed", row.dataset.gearId, { startTime });
      flashAutoFilledField(field);
    });
  }
  if (endTime) {
    document.querySelectorAll("#tripGearRows .trip-gear-end-time").forEach((field) => {
      const row = field.closest(".gear-used-row");
      const record = gearRecordForRow(row);
      if (!record.endTime && !String(record.durationHours ?? "").trim()) {
        field.value = endTime;
        refreshTimeDisplay(field);
        updateTripRow("gearUsed", row?.dataset.gearId, { endTime });
        flashAutoFilledField(field);
      }
    });
  }
  updateAllRowSummaries();
}

function hydratedFishRecord(catchItem = {}, { id, lost } = {}) {
  const setupLineValue = catchItem.setupLineValue || (catchItem.setupLineTarget === "cheater" ? `${catchItem.setupLineId || ""}::cheater` : catchItem.setupLineId || "");
  const manualCoordinates = isUsableCoordinates(catchItem.manualCoordinates)
    ? catchItem.manualCoordinates
    : (catchItem.coordinates?.manual && isUsableCoordinates(catchItem.coordinates) ? catchItem.coordinates : null);
  return {
    ...catchItem,
    id: id || catchItem.id || createId(),
    detailsUnknown: Boolean(catchItem.detailsUnknown),
    species: lost ? "" : (catchItem.species || ""),
    possibleSpecies: catchItem.possibleSpecies || catchItem.species || "",
    kept: catchItem.released === undefined ? false : !Boolean(catchItem.released),
    length: lost ? "" : (catchItem.length || ""),
    weight: lost ? "" : (catchItem.weight || ""),
    time: defaultFishTime(catchItem),
    timeUnknown: Boolean(catchItem.timeUnknown),
    manualLatitude: manualCoordinates?.latitude ?? "",
    manualLongitude: manualCoordinates?.longitude ?? "",
    manualCoordinates,
    spotSelection: catchItem.spotAssignmentMode === "manual" ? (catchItem.spotId || "__none__") : "__automatic__",
    driftSelection: catchItem.driftAssignmentMode === "manual" ? (catchItem.driftId || "__none__") : "__automatic__",
    setupLineValue,
    setupLineId: setupLineValue.split("::")[0] || catchItem.setupLineId || catchItem.rodId || "",
    setupLineTarget: setupLineValue.endsWith("::cheater") ? "cheater" : (catchItem.setupLineTarget || ""),
    rodSelect: catchItem.setupLineId || catchItem.rodId || "",
    photos: structuredClone(catchItem.photos || [])
  };
}

function hydratedGearRecord(gearItem = {}, { id, rowIndex = 0 } = {}) {
  const matchingCombo = (gearItem.rodId || gearItem.reelId) && state.rodReelCombos.find((combo) => (
    combo.rodId === gearItem.rodId && combo.reelId === gearItem.reelId
  ));
  const comboId = gearItem.comboId || matchingCombo?.id || "";
  const combo = state.rodReelCombos.find((item) => item.id === comboId);
  const side = isTrollingTrip()
    ? (gearItem.side || defaultSetupLineSide(gearItem, rowIndex))
    : "";
  return {
    ...gearItem,
    id: id || gearItem.id || createId(),
    startTime: defaultSetupStartTime(gearItem),
    endTime: defaultSetupEndTime(gearItem),
    changeNote: gearItem.changeNote || gearItem.notes || "",
    side,
    lineLabel: gearItem.lineLabel || "",
    comboId,
    rodId: combo?.rodId || gearItem.rodId || "",
    reelId: combo?.reelId || gearItem.reelId || "",
    lureId: gearItem.lureId || "",
    presentation: gearItem.presentation || "",
    hasCheater: Boolean(gearItem.hasCheater),
    hasLeadcore: Boolean(gearItem.hasLeadcore),
    distanceBehind: gearItem.distanceBehind || "",
    dipseyDiverColor: gearItem.dipseyDiverColor || "",
    attachedWeightOz: gearItem.attachedWeightOz || "",
    rigging: gearItem.rigging || "",
    riggingDetails: gearItem.riggingDetails || "",
    leader: gearItem.leader || "",
    leaderStrengthLb: gearItem.leaderStrengthLb || "",
    tippet: gearItem.tippet || "",
    cheaterLureId: gearItem.cheaterLureId || "",
    flasherId: gearItem.flasherId || ""
  };
}

export function addFishRow(catchItem = {}, { container, lost, defaultRod = false }) {
  const template = document.querySelector("#catchRowTemplate");
  const node = template.content.firstElementChild.cloneNode(true);
  if (lost) node.classList.add("lost-fish-row");
  node.dataset.rowId = createId();
  node.dataset.catchId = catchItem.id || node.dataset.rowId;
  const collection = lost ? "lostFish" : "catches";
  const existingDraft = findDraftRecord(collection, node.dataset.catchId);
  const draftRecord = hydratedFishRecord(existingDraft || catchItem, { id: node.dataset.catchId, lost });
  if (ui.tripDraft && !existingDraft) replaceDraftRecord(collection, draftRecord);
  node.catchPhotos = structuredClone(draftRecord.photos || []);
  node.dataset.photoLocationId = draftRecord.photoLocationId || "";
  node.dataset.heroPhotoId = draftRecord.heroPhotoId || "";
  node.catchMetadataLocks = {
    time: Boolean(draftRecord.metadataLocks?.time),
    location: Boolean(draftRecord.metadataLocks?.location),
    fow: Boolean(draftRecord.metadataLocks?.fow)
  };
  node.dataset.metadataLockTime = String(node.catchMetadataLocks.time);
  node.dataset.metadataLockLocation = String(node.catchMetadataLocks.location);
  node.dataset.metadataLockFow = String(node.catchMetadataLocks.fow);
  const lockedLocationCoordinates = isUsableCoordinates(draftRecord.lockedLocationCoordinates)
    ? draftRecord.lockedLocationCoordinates
    : (node.catchMetadataLocks.location && isUsableCoordinates(draftRecord.coordinates) ? draftRecord.coordinates : null);
  if (lockedLocationCoordinates) {
    node.dataset.lockedLocationLatitude = lockedLocationCoordinates.latitude;
    node.dataset.lockedLocationLongitude = lockedLocationCoordinates.longitude;
  }
  node.catchWeatherData = draftRecord.weatherData || null;
  node.catchDepthData = {
    depth_m: draftRecord.depth_m ?? null,
    depth_ft: draftRecord.depth_ft ?? null,
    lake_name: draftRecord.lake_name ?? null,
    depth_source: draftRecord.depth_source ?? null
  };
  node.querySelector(".remove-catch").setAttribute("aria-label", lost ? "Remove lost fish" : "Remove catch");
  node.querySelector(".catch-released-field").classList.toggle("hidden", lost);
  node.querySelector(".catch-details-unknown-field").classList.remove("hidden");
  node.querySelector(".catch-species-field").classList.toggle("hidden", lost);
  node.querySelector(".possible-species-field").classList.toggle("hidden", !lost);
  node.querySelector(".catch-length-field").classList.toggle("hidden", lost);
  node.querySelector(".catch-weight-field").classList.toggle("hidden", lost);
  node.querySelector(".catch-water-depth-field").classList.remove("hidden");
  node.querySelector(".catch-depth-down-field").classList.remove("hidden");
  node.querySelector(".catch-photo-title").textContent = lost ? "Missed fish photos" : "Catch photos";
  node.querySelector(".catch-photo-title").classList.remove("hidden");
  node.querySelector(".catch-photo-editor").classList.remove("hidden");
  node.querySelector(".catch-spot-field").classList.remove("hidden");

  syncFishPersonSelect(node);
  populateOptionSelect(node.querySelector(".catch-species"), catchSpeciesOptions(), "Select species", lost ? "" : draftRecord.species || "");
  populateOptionSelect(node.querySelector(".catch-possible-species"), catchSpeciesOptions(), "Select possible species", draftRecord.possibleSpecies || "");
  populateStructureSelect(node.querySelector(".catch-structure"), draftRecord.structureType || "");
  populateRiggingSelect(node.querySelector(".catch-rigging"), draftRecord.rigging || "");
  populateChoiceSelect(node.querySelector(".catch-presentation"), optionChoices("trollingPresentations"), "Select method", draftRecord.presentation || "");
  populateOptionSelect(node.querySelector(".catch-direction"), optionLabels("trollingDirections"), "Select direction");
  node.querySelector(".catch-species").value = lost ? "" : (draftRecord.species || "");
  node.querySelector(".catch-possible-species").value = draftRecord.possibleSpecies || "";
  if (lost) node.querySelector(".catch-gender-field").remove();
  else node.querySelector(".catch-gender").value = catchGender(draftRecord.gender);
  node.querySelector(".catch-details-unknown").checked = Boolean(draftRecord.detailsUnknown);
  // Keep the current `released` field used by stats and reports.
  node.querySelector(".catch-released").checked = Boolean(draftRecord.kept);
  node.querySelector(".catch-length").value = draftRecord.length || "";
  node.querySelector(".catch-weight").value = draftRecord.weight || "";
  node.querySelector(".catch-time").value = draftRecord.time || "";
  node.querySelector(".catch-time-unknown").checked = Boolean(draftRecord.timeUnknown);
  updateUnknownTimeField(node);
  node.querySelector(".catch-water-depth").value = draftRecord.waterDepth || "";
  node.querySelector(".catch-depth-down").value = draftRecord.depthDown || "";
  node.querySelector(".catch-latitude").value = draftRecord.manualLatitude ?? "";
  node.querySelector(".catch-longitude").value = draftRecord.manualLongitude ?? "";
  populateCatchSpotSelect(node, draftRecord);
  populateCatchDriftSelect(node, draftRecord);
  updateCatchLocationSummary(node);
  node.querySelector(".catch-presentation").value = draftRecord.presentation || "";
  node.querySelector(".catch-direction").value = draftRecord.direction || "";
  node.querySelector(".catch-fow").value = draftRecord.fowCaught || "";
  node.querySelector(".catch-gps-speed").value = draftRecord.gpsSpeed ?? "";
  node.querySelector(".catch-ball-speed").value = draftRecord.ballSpeed || "";
  node.querySelector(".catch-ball-temp").value = draftRecord.ballTemp || "";
  node.querySelector(".catch-shaker").checked = Boolean(draftRecord.shaker);
  node.querySelector(".catch-retrieve").value = draftRecord.retrieve || "";
  populateRiggingFields(node, draftRecord);
  populateOptionSelect(node.querySelector(".catch-fly-presentation"), optionLabels("flyPresentations"), "Select presentation");
  node.querySelector(".catch-fly-presentation").value = draftRecord.flyPresentation || "";
  node.querySelector(".catch-ball-depth").value = draftRecord.ballDepth || "";
  node.querySelector(".catch-deepest-rigger").checked = Boolean(draftRecord.deepestRigger);
  node.querySelector(".catch-flatline-weight-oz").value = draftRecord.flatlineWeightOz || "";
  node.querySelector(".catch-line-behind-board").value = draftRecord.lineBehindBoard || "";
  node.querySelector(".catch-leadcore-colors").value = draftRecord.leadcoreColors || "";
  node.querySelector(".catch-estimated-lure-depth").value = catchItem.estimatedLureDepth || "";
  node.querySelector(".catch-dipsey-setting").value = draftRecord.dipseySetting || "";
  node.querySelector(".catch-line-out").value = draftRecord.lineOut || "";
  node.querySelector(".catch-estimated-depth").value = draftRecord.estimatedDepth || "";
  node.querySelector(".catch-notes").value = draftRecord.notes || "";
  node.querySelector(".catch-setup-line").dataset.selectedSetupLine = draftRecord.setupLineTarget === "cheater"
    ? `${draftRecord.setupLineId}::cheater`
    : (draftRecord.setupLineId || "");
  node.querySelector(".catch-rod").dataset.selectedRodId = draftRecord.rodId || "";
  populateLureSelect(node.querySelector(".catch-lure"), draftRecord.lureId || "");
  populateCatchRodSelect(
    node.querySelector(".catch-rod"),
    draftRecord.rodId || "",
    draftRecord.setupLineId || ""
  );
  syncCatchRiggingFromSetupLine(node);
  renderLurePreview(node);
  renderCatchPhotos(node);
  updateMetadataLockButtons(node);
  updatePresentationFields(node);

  mountBeadRigEditor(node);
  renderLogbookFieldInputs(node, "fish", draftRecord);
  container.append(node);
  applyTripDraftBindings(node);
  syncUnitLabels(node);
  populateSetupLineSelects();
  updateTrollingVisibility();
  populateCatchRodSelects();
  if (defaultRod) selectOnlyCatchRod(node);
  updateCatchDetailsUnknown(node);
  updateAllRowSummaries();
  renderLiveTrollingSpread();
  if (els.tripDialog?.open) refreshCatchFishingConditions(node);
  return node;
}

export function duplicateCatchRow(sourceRow) {
  if (!sourceRow) return null;

  const lost = sourceRow.classList.contains("lost-fish-row");
  const collection = lost ? "lostFish" : "catches";
  const container = lost ? els.lostFishRows : els.catchRows;
  const sourceId = sourceRow.dataset.catchId || sourceRow.dataset.rowId || "";
  const source = findDraftRecord(collection, sourceId);
  if (!source) return null;
  const sourceCoordinates = fishCoordinatesFromRow(sourceRow);
  const sourceManualCoordinates = manualCoordinatesFromRow(sourceRow);
  const record = structuredClone(source);
  record.id = createId();
  record.time = "";
  record.timeUnknown = false;
  record.photos = [];
  record.heroPhotoId = "";
  record.photoLocationId = "";
  record.metadataLocks = { ...(record.metadataLocks || {}), time: false };
  if (!sourceManualCoordinates && sourceCoordinates) {
    record.manualCoordinates = { latitude: sourceCoordinates.latitude, longitude: sourceCoordinates.longitude, manual: true };
    record.manualLatitude = sourceCoordinates.latitude;
    record.manualLongitude = sourceCoordinates.longitude;
  }
  const sourceIndex = [...container.querySelectorAll(".catch-row")].indexOf(sourceRow);
  insertTripRow(collection, record, sourceIndex + 1);
  const duplicate = addFishRow(record, { container, lost });
  sourceRow.after(duplicate);
  updateAllRowSummaries();
  return duplicate;
}

export function addTripGearRow(gearItem = {}) {
  const template = document.querySelector("#tripGearRowTemplate");
  const node = template.content.firstElementChild.cloneNode(true);
  node.dataset.rowId = createId();
  node.dataset.gearId = gearItem.id || node.dataset.rowId;
  if (isRunningTrip(ui.tripDraft)) {
    const button = node.querySelector(".remove-trip-gear");
    button.classList.remove("icon-button");
    button.classList.add("button", "secondary", "compact-action");
    button.dataset.i18nAria = "Delete line";
    button.setAttribute("aria-label", translate("Delete line"));
    button.textContent = translate("Delete line");
  }
  const existingDraft = findDraftRecord("gearUsed", node.dataset.gearId);
  const draftRecord = hydratedGearRecord(existingDraft || gearItem, {
    id: node.dataset.gearId,
    rowIndex: els.tripGearRows.querySelectorAll(".gear-used-row").length
  });
  if (ui.tripDraft && !existingDraft) replaceDraftRecord("gearUsed", draftRecord);
  renderSetupExperiments(node, draftRecord);
  node.querySelector(".trip-gear-start-time").value = draftRecord.startTime;
  node.querySelector(".trip-gear-end-time").value = draftRecord.endTime;
  node.querySelector(".trip-gear-duration-hours").value = draftRecord.durationHours ?? "";
  node.querySelector(".trip-gear-change-note").value = draftRecord.changeNote || "";
  const side = draftRecord.side || "";
  populateChoiceSelect(node.querySelector(".trip-gear-side"), optionChoices("setupLineSides"), "Select side", side);
  populateChoiceSelect(node.querySelector(".catch-presentation"), optionChoices("trollingPresentations"), "Select method", draftRecord.presentation || "");
  node.querySelector(".trip-gear-side").value = side;
  node.querySelector(".trip-gear-line-label").value = draftRecord.lineLabel || "";
  populateComboSelect(node.querySelector(".trip-gear-combo"), draftRecord.comboId || "", ui.tripDraft?.method);
  node.querySelector(".catch-presentation").value = draftRecord.presentation || "";
  node.querySelector(".trip-gear-cheater").checked = Boolean(draftRecord.hasCheater);
  node.querySelector(".trip-gear-leadcore").checked = Boolean(draftRecord.hasLeadcore);
  node.querySelector(".trip-gear-distance-behind").value = draftRecord.distanceBehind || "";
  node.querySelector(".trip-gear-dipsey-diver-color").value = draftRecord.dipseyDiverColor || "";
  node.querySelector(".trip-gear-attached-weight").value = draftRecord.attachedWeightOz || "";
  populateLureSelect(node.querySelector(".trip-gear-lure"), draftRecord.lureId || "");
  populateRiggingSelect(node.querySelector(".trip-gear-rigging"), draftRecord.rigging || "");
  populateRiggingFields(node, draftRecord);
  node.querySelector(".trip-gear-leader").value = draftRecord.leader || "";
  node.querySelector(".trip-gear-leader-strength").value = draftRecord.leaderStrengthLb || "";
  node.querySelector(".trip-gear-tippet").value = draftRecord.tippet || "";
  renderFloatRigFields(node.querySelector(".float-rig-inputs"), draftRecord.floatRig);
  populateLureSelect(node.querySelector(".trip-gear-cheater-lure"), draftRecord.cheaterLureId || "");
  populateFlasherSelect(node.querySelector(".trip-gear-flasher"), draftRecord.flasherId || "");
  renderLurePreview(node);
  renderFlasherPreview(node);
  updatePresentationFields(node);

  mountBeadRigEditor(node);
  renderLogbookFieldInputs(node, "setup", draftRecord);
  els.tripGearRows.append(node);
  applyTripDraftBindings(node);
  syncUnitLabels(node);
  populateSetupLineSelects();
  updateTrollingVisibility();
  populateCatchRodSelects();
  updateAllRowSummaries();
  renderLiveTrollingSpread();
  return node;
}

export function applyStartupTrollingSpread() {
  if (ui.activeTripId || !isTrollingTrip() || ui.newTripStartupSpreadApplied) return false;
  const rows = [...els.tripGearRows.querySelectorAll(".gear-used-row")];
  ui.newTripStartupSpreadApplied = true;
  if (rows.length) return false;
  const spread = trollingSpreadById(state.settings?.defaultTrollingSpreadId);
  if (!spread.length) return false;
  spread.forEach((item) => addTripGearRow({
    ...(item.customFieldValues ? { customFieldValues: structuredClone(item.customFieldValues) } : {}),
    comboId: item.comboId,
    side: item.side,
    presentation: item.presentation,
    dipseyDiverColor: item.dipseyDiverColor || "",
    lureId: "",
    flasherId: "",
    cheaterLureId: "",
    hasCheater: false
  }));
  return true;
}

export function previousTrollingTripForTargetSpecies() {
  const current = ui.tripDraft || {};
  const targetSpecies = String(current.targetSpecies || getValue("targetSpecies") || "").trim();
  const method = String(current.method || getValue("method") || "").trim().toLocaleLowerCase();
  if (!targetSpecies || method !== "trolling") return null;
  return state.trips
    .filter((trip) => (
      trip.id !== ui.activeTripId
      && !trip.isDraft
      && !isRunningTrip(trip)
      && String(trip.method || "").trim().toLocaleLowerCase() === method
      && setupTargetSpeciesMatches(targetSpecies, trip.targetSpecies)
      && sameTripWaterbody(current, trip)
      && Array.isArray(trip.gearUsed)
      && trip.gearUsed.length
      && previousTripIsEarlier(trip, current)
    ))
    .sort((first, second) => (
      String(second.date || "").localeCompare(String(first.date || ""))
      || String(second.launchTime || "").localeCompare(String(first.launchTime || ""))
    ))[0] || null;
}

export function syncLastTrollingSpreadImportButton() {
  const button = els.importLastTrollingSpreadButton;
  if (!button) return;
  const sourceTrip = isTrollingTrip() ? previousTrollingTripForTargetSpecies() : null;
  button.disabled = !sourceTrip;
  button.title = sourceTrip
    ? `Import the spread from ${formatDate(sourceTrip.date)}`
    : "Choose a waterbody, method, and target species with a matching earlier trip to import its spread.";
}

export function lastTripSpreadGearItem(gearItem) {
  return {
    comboId: gearItem.comboId || "",
    rodId: gearItem.rodId || "",
    reelId: gearItem.reelId || "",
    side: gearItem.side || "",
    lineLabel: gearItem.lineLabel || "",
    presentation: gearItem.presentation || "",
    dipseyDiverColor: gearItem.dipseyDiverColor || "",
    hasLeadcore: Boolean(gearItem.hasLeadcore),
    distanceBehind: gearItem.distanceBehind || "",
    lureId: gearItem.lureId || "",
    ...riggingSnapshot(gearItem),
    flasherId: gearItem.flasherId || "",
    hasCheater: Boolean(gearItem.hasCheater),
    cheaterLureId: gearItem.cheaterLureId || ""
  };
}

export function hasPopulatedTripSetup(trip = ui.tripDraft) {
  const linked = new Set([...(trip?.catches || []), ...(trip?.lostFish || [])].map(fish =>
    String(fish.setupLineId || fish.setupLineValue || fish.rodSelect || "").split("::")[0]));
  const tackleFields = [
    "lureId", "flasherId", "changeNote", "rigging", "riggingDetails", ...RIGGING_FIELD_KEYS, "leader", "tippet", "leaderStrengthLb",
    "distanceBehind", "dipseyDiverColor", "attachedWeightOz", "cheaterLureId", ...BEAD_RIG_FIELDS
  ];
  const populated = (value) => String(value ?? "").trim() !== "";
  return (trip?.gearUsed || []).some(line =>
    linked.has(line.id) ||
    (line.startTime && line.startTime !== trip.launchTime) ||
    (line.endTime && line.endTime !== trip.linesPulledTime) ||
    line.hasLeadcore || line.hasCheater || line.experimentAssignments?.length ||
    Object.values(line.floatRig || {}).some(populated) || Object.keys(line.customFieldValues || {}).length ||
    [...tackleFields, ...recordedCustomRiggingKeys(line)].some(key => populated(line[key])));
}

export function importLastTrollingSpread() {
  const sourceTrip = previousTrollingTripForTargetSpecies();
  if (!sourceTrip) {
    alert(translate("No previous trolling trip with this target species has a spread to import."));
    return;
  }
  const rows = [...els.tripGearRows.querySelectorAll(".gear-used-row")];
  if (hasPopulatedTripSetup() && !window.confirm(translate("Replace the current setup with the spread from your last matching trip?"))) return;

  rows.forEach((row) => row.remove());
  replaceTripRows("gearUsed", []);
  sourceTrip.gearUsed.forEach((gearItem) => addTripGearRow(lastTripSpreadGearItem(gearItem)));
  populateSetupLineSelects();
  populateCatchRodSelects();
  updateAllRowSummaries();
  renderLiveTrollingSpread();
  ui.tripFormUserChanged = true;
  syncTripFormChrome();
}

function setupTargetSpeciesMatches(current, previous) {
  const first = String(current || "").trim().toLocaleLowerCase();
  const second = String(previous || "").trim().toLocaleLowerCase();
  return Boolean(first && second && first === second);
}

function sameTripWaterbody(current, previous) {
  const currentLocationId = String(current?.locationId || "").trim().toLocaleLowerCase();
  const previousLocationId = String(previous?.locationId || "").trim().toLocaleLowerCase();
  if (currentLocationId && previousLocationId) return currentLocationId === previousLocationId;
  const currentLocation = String(findLocationByIdOrName(current?.locationId, current?.location)?.name || current?.location || "").trim().toLocaleLowerCase();
  const previousLocation = String(findLocationByIdOrName(previous?.locationId, previous?.location)?.name || previous?.location || "").trim().toLocaleLowerCase();
  return Boolean(currentLocation && previousLocation && currentLocation === previousLocation);
}

function previousTripIsEarlier(previous, current) {
  const previousDate = String(previous.date || "");
  const currentDate = String(current.date || "");
  if (!previousDate || !currentDate) return true;
  if (previousDate !== currentDate) return previousDate < currentDate;
  const previousStart = String(previous.launchTime || "");
  const currentStart = String(current.launchTime || "");
  return Boolean(previousStart && currentStart && previousStart < currentStart);
}

export function previousTripForRodSetup() {
  const trip = ui.tripDraft || {};
  const method = String(trip.method || "").trim().toLocaleLowerCase();
  const targetSpecies = String(trip.targetSpecies || "").trim();
  if (!method || method === "trolling" || !targetSpecies) return null;

  return (Array.isArray(state.trips) ? state.trips : [])
    .filter((previous) => {
      const previousMethod = String(previous.method || "").trim().toLocaleLowerCase();
      if ((ui.activeTripId && previous.id === ui.activeTripId) || previous.isDraft || isRunningTrip(previous) || previousMethod !== method || previousMethod === "trolling") return false;
      if (!Array.isArray(previous.gearUsed) || !previous.gearUsed.length) return false;
      if (!previousTripIsEarlier(previous, trip)) return false;
      return setupTargetSpeciesMatches(targetSpecies, previous.targetSpecies) && sameTripWaterbody(trip, previous);
    })
    .sort((first, second) => (
      String(second.date || "").localeCompare(String(first.date || ""))
      || String(second.launchTime || "").localeCompare(String(first.launchTime || ""))
    ))[0] || null;
}

export function syncLastTripSetupImportButton() {
  const button = els.importLastTripSetupButton;
  if (!button) return;
  const sourceTrip = previousTripForRodSetup();
  button.disabled = !sourceTrip;
  button.title = sourceTrip
    ? `Import rods from the ${sourceTrip.method} trip for ${sourceTrip.targetSpecies} on ${formatDate(sourceTrip.date)}`
    : "Import rods from the latest earlier trip at this waterbody with the same method and target species.";
}

function lastTripRodSetupItem(gearItem = {}) {
  const imported = { ...gearItem };
  ["id", "startTime", "endTime", "durationHours", "changeNote", "notes", "side", "lineLabel", "presentation", "hasCheater", "hasLeadcore", "distanceBehind", "dipseyDiverColor", "attachedWeightOz", "cheaterLureId", "flasherId"]
    .forEach((key) => { delete imported[key]; });
  return imported;
}

function setupRowRodId(gearItem = {}) {
  const combo = state.rodReelCombos.find((item) => String(item.id) === String(gearItem.comboId || ""));
  return String(combo?.rodId || gearItem.rodId || "");
}

function matchExistingSetupRow(gearItem, existingRows, usedIds) {
  const rodId = setupRowRodId(gearItem);
  const reelId = String(gearItem.reelId || state.rodReelCombos.find((item) => String(item.id) === String(gearItem.comboId || ""))?.reelId || "");
  const isAvailable = (item) => item.id && !usedIds.has(String(item.id));
  return existingRows.find((item) => isAvailable(item) && gearItem.comboId && String(item.comboId || "") === String(gearItem.comboId))
    || existingRows.find((item) => isAvailable(item) && rodId && setupRowRodId(item) === rodId && reelId && String(item.reelId || "") === reelId)
    || existingRows.find((item) => isAvailable(item) && rodId && setupRowRodId(item) === rodId)
    || null;
}

function preserveOrClearSetupReferences(existingRows, importedRows) {
  const importedIds = new Set(importedRows.map((item) => String(item.id || "")).filter(Boolean));
  const removedIds = new Set(existingRows.map((item) => String(item.id || "")).filter((id) => id && !importedIds.has(id)));
  if (!removedIds.size) return;

  ["catches", "lostFish"].forEach((collection) => {
    (ui.tripDraft?.[collection] || []).forEach((fish) => {
      const setupId = String(fish.setupLineValue || fish.setupLineId || fish.rodSelect || "").split("::")[0];
      if (!removedIds.has(setupId)) return;
      const previousRow = existingRows.find((item) => String(item.id || "") === setupId);
      const rodId = String(fish.rodId || setupRowRodId(previousRow) || "");
      const matchingImport = importedRows.find((item) => rodId && setupRowRodId(item) === rodId);
      updateTripRow(collection, fish.id, matchingImport
        ? { setupLineId: matchingImport.id, setupLineValue: matchingImport.id, setupLineTarget: "", rodSelect: matchingImport.id }
        : { setupLineId: "", setupLineValue: "", setupLineTarget: "", rodSelect: "" });
    });
  });
}

export function importLastTripSetup() {
  const sourceTrip = previousTripForRodSetup();
  if (!sourceTrip) {
    const trip = ui.tripDraft || {};
    const method = String(trip.method || "").trim();
    const targetSpecies = String(trip.targetSpecies || "").trim();
    if (!method || !targetSpecies) {
      alert(translate("Choose a method and target species before importing rods from a previous trip."));
    } else {
      alert(`${translate("No earlier")} ${method} ${translate("trip for")} ${targetSpecies} ${translate("has rods to import.")}`);
    }
    return;
  }

  const rows = [...els.tripGearRows.querySelectorAll(".gear-used-row")];
  if (hasPopulatedTripSetup() && !window.confirm(`${translate("Replace the current rod setup with the setup from")} ${formatDate(sourceTrip.date)}?`)) return;

  const existingRows = structuredClone(ui.tripDraft?.gearUsed || []);
  const usedIds = new Set();
  const importedRows = sourceTrip.gearUsed.map((gearItem) => {
    const imported = lastTripRodSetupItem(gearItem);
    const matchingRow = matchExistingSetupRow(imported, existingRows, usedIds);
    if (matchingRow?.id) {
      imported.id = matchingRow.id;
      usedIds.add(String(matchingRow.id));
    }
    return imported;
  });

  rows.forEach((row) => row.remove());
  replaceTripRows("gearUsed", []);
  importedRows.forEach((gearItem) => addTripGearRow(gearItem));
  preserveOrClearSetupReferences(existingRows, importedRows);
  populateSetupLineSelects();
  populateCatchRodSelects();
  updateAllRowSummaries();
  renderLiveTrollingSpread();
  ui.tripFormUserChanged = true;
  syncTripFormChrome();
}

export function gearRecordForRow(row) {
  const id = row?.dataset?.gearId || "";
  return findDraftRecord("gearUsed", id) || {};
}

export function fishRecordForRow(row) {
  const collection = row?.classList?.contains?.("lost-fish-row") ? "lostFish" : "catches";
  return findDraftRecord(collection, row?.dataset?.catchId || row?.dataset?.rowId || "") || {};
}

export function setupLineLabel(record = {}, index = 0) {
  const customLabel = String(record.lineLabel || "").trim();
  if (customLabel && !/^rod\s+\d+$/i.test(customLabel)) return customLabel;
  const name = comboName(record.comboId) || rodName(record.rodId);
  if (name) return name;
  if (customLabel) return customLabel;
  return setupLineAutoLabel({
    side: isTrollingTrip() ? record.side || "" : "",
    presentation: isTrollingTrip() ? record.presentation || "" : "",
    comboId: record.comboId || "",
    lureId: record.lureId || "",
    flasherId: record.flasherId || ""
  }, index);
}

export function catchRodPickerLabel(record = {}, index = 0, { cheater = false } = {}) {
  const customLabel = String(record.lineLabel || "").trim();
  const name = comboName(record.comboId) || rodName(record.rodId);
  const line = /^rod\s+\d+$/i.test(customLabel) ? "" : customLabel;
  const position = line || [
    isTrollingTrip() ? setupLineSideLabel(record.side) : "",
    isTrollingTrip() ? choiceLabel("trollingPresentations", record.presentation) : ""
  ].filter(Boolean).join(" ");
  const identity = [...new Set([name, position].filter(Boolean))].join(" · ") || customLabel || `Rod ${index + 1}`;
  const lureId = cheater
    ? record.cheaterLureId || ""
    : record.lureId || "";
  const lure = lureId.startsWith("__type__:") ? "" : lureName(lureId);
  return [cheater ? `${identity} — Cheater` : identity, lure, leaderStrengthLabel(leaderStrengthInput(record.leaderStrengthLb))].filter(Boolean).join(" / ");
}

export function setupLineOptions(draft = ui.tripDraft) {
  return (Array.isArray(draft?.gearUsed) ? draft.gearUsed : []).flatMap((record, index) => {
    const available = tripRodIsAvailable(selectedComboForRecord(record)?.rodId || record.rodId, draft.method);
    const mainOption = {
      id: record.id || createId(),
      label: catchRodPickerLabel(record, index),
      startTime: record.startTime || "",
      endTime: record.endTime || "",
      available
    };
    if (!record.hasCheater) return [mainOption];
    return [
      mainOption,
      {
        id: `${record.id}::cheater`,
        label: catchRodPickerLabel(record, index, { cheater: true }),
        startTime: record.startTime || "",
        endTime: record.endTime || "",
        available
      }
    ];
  });
}

export function setupLineIsActiveAtTime(option, catchTime) {
  if (!catchTime || !option.startTime || !option.endTime) return true;
  if (option.startTime <= option.endTime) return catchTime >= option.startTime && catchTime <= option.endTime;
  return catchTime >= option.startTime || catchTime <= option.endTime;
}

export function populateSetupLineSelect(select, selectedId = "") {
  const catchRow = select.closest(".catch-row");
  const catchRecord = fishRecordForRow(catchRow);
  const catchTime = catchRecord.timeUnknown
    ? ""
    : (catchRecord.time || "");
  const selected = selectedId || catchRecord.setupLineValue || catchRecord.setupLineId || select.dataset.selectedSetupLine || "";
  const options = setupLineOptions().filter((option) => (option.available || option.id === selected) && setupLineIsActiveAtTime(option, catchTime));
  select.dataset.selectedSetupLine = "";
  setHtml(select, html`<option value="">${translate("Select rod")}</option>${joinHtml(options.map((item) => (
    html`<option value="${item.id}" ${item.id === selected ? "selected" : ""} ${item.available ? "" : "disabled"}>${item.label}</option>`
  )), "")}`);
}

export function populateSetupLineSelects() {
  document.querySelectorAll(".catch-setup-line").forEach((select) => {
    const record = fishRecordForRow(select.closest(".catch-row"));
    populateSetupLineSelect(select, record.setupLineValue || record.setupLineId || "");
  });
  document.querySelectorAll("#catchRows .catch-row").forEach(syncCatchMethodToSetupLine);
}

export const TROLLING_SETUP_ROW_ORDER = [
  "starboard|outside board",
  "starboard|inside board",
  "starboard|high diver",
  "starboard|low diver",
  "starboard|downrigger",
  "center|chute rod",
  "port|downrigger",
  "port|low diver",
  "port|high diver",
  "port|inside board",
  "port|outside board"
];

export function sortTrollingSetupRows() {
  if (!isTrollingTrip() || !els.tripGearRows) return;
  const order = new Map(TROLLING_SETUP_ROW_ORDER.map((value, index) => [value, index]));
  const rows = [...els.tripGearRows.querySelectorAll(".gear-used-row")];
  rows.sort((first, second) => {
    const rowKey = (row) => [
      gearRecordForRow(row).side,
      gearRecordForRow(row).presentation
    ].map((value) => String(value || "").trim().toLowerCase()).join("|");
    const firstOrder = order.get(rowKey(first)) ?? TROLLING_SETUP_ROW_ORDER.length;
    const secondOrder = order.get(rowKey(second)) ?? TROLLING_SETUP_ROW_ORDER.length;
    return firstOrder - secondOrder || rows.indexOf(first) - rows.indexOf(second);
  });
  rows.forEach((row) => els.tripGearRows.append(row));
}

export function rodOptionFromGearRecord(record = {}, index = 0) {
  const combo = selectedComboForRecord(record);
  const rodId = combo?.rodId || record.rodId || "";
  const lureId = String(record.lureId || "").startsWith("__type__:") ? "" : (record.lureId || "");
  const fallbackLabel = setupLineLabel(record, index);
  const label = [
    comboName(record.comboId || "") || rodName(rodId) || fallbackLabel,
    lureName(lureId),
    leaderStrengthLabel(leaderStrengthInput(record.leaderStrengthLb))
  ].filter(Boolean).join(" / ");
  return {
    id: record.id || createId(),
    rodId,
    lureId,
    label: label || fallbackLabel || `Rod ${index + 1}`
  };
}

export function catchRodOptions(draft = ui.tripDraft) {
  return (Array.isArray(draft?.gearUsed) ? draft.gearUsed : [])
    .flatMap((record, index) => {
      const option = rodOptionFromGearRecord(record, index);
      return option.rodId || record.experimentAssignments?.length ? [option] : [];
    });
}

export function populateCatchRodSelect(select, selectedRodId = "", selectedOptionId = "") {
  if (!select) return;
  const rowRecord = fishRecordForRow(select.closest(".catch-row"));
  const selected = selectedRodId || rowRecord.rodId || select.dataset.selectedRodId || "";
  const options = catchRodOptions();
  const selectedOption = options.find((item) => item.id === selectedOptionId)?.id
    || options.find((item) => item.id === rowRecord.setupLineId)?.id
    || options.find((item) => item.rodId === selected)?.id
    || "";
  select.dataset.selectedRodId = "";
  setHtml(select, html`<option value="">${translate("Select rod")}</option>${joinHtml(options.flatMap((item) => {
    const available = !item.rodId || tripRodIsAvailable(item.rodId, ui.tripDraft?.method);
    const selected = item.id === selectedOption;
    if (!available && !selected) return [];
    return [html`<option value="${item.id}" data-rod-id="${item.rodId}" data-lure-id="${item.lureId}" ${selected ? "selected" : ""} ${available ? "" : "disabled"}>${item.label}</option>`];
  }), "")}`);
}

export function populateCatchRodSelects() {
  document.querySelectorAll(".catch-rod").forEach((select) => {
    const record = fishRecordForRow(select.closest(".catch-row"));
    populateCatchRodSelect(select, record.rodId || "", record.setupLineId || record.rodSelect || "");
  });
}

export function refreshTripRodChoices() {
  els.tripGearRows.querySelectorAll(".gear-used-row").forEach((row) => {
    const record = findDraftRecord("gearUsed", row.dataset.gearId);
    populateComboSelect(row.querySelector(".trip-gear-combo"), record?.comboId || "", ui.tripDraft?.method);
  });
  populateCatchRodSelects();
  els.tripDialog.querySelectorAll(".catch-setup-line").forEach((select) => populateSetupLineSelect(select));
}

function selectOnlyCatchRod(row) {
  const record = fishRecordForRow(row);
  if (record.detailsUnknown || record.rodId || record.setupLineId || record.setupLineValue) return;
  const rods = catchRodOptions().filter((rod) => tripRodIsAvailable(rod.rodId, ui.tripDraft?.method));
  if (rods.length !== 1) return;
  const [rod] = rods;
  if (!isTrollingTrip()) {
    row.querySelector(".catch-rod").value = rod.id;
    updateTripRow("catches", record.id, { rodSelect: rod.id, setupLineId: rod.id, setupLineValue: rod.id });
    syncDirectCatchRodToLure(row);
    return;
  }

  const time = record.timeUnknown ? "" : record.time;
  const eligibleLines = setupLineOptions().filter((option) => (
    option.id.split("::")[0] === rod.id && setupLineIsActiveAtTime(option, time)
  ));
  if (eligibleLines.length !== 1) return;
  const [line] = eligibleLines;
  row.querySelector(".catch-setup-line").value = line.id;
  updateTripRow("catches", record.id, { setupLineValue: line.id });
  syncCatchMethodToSetupLine(row, true);
}

export function syncDirectCatchRodToLure(row) {
  if (!row) return;
  const record = fishRecordForRow(row);
  const option = catchRodOptions().find((item) => item.id === (record.setupLineId || record.rodSelect || ""));
  const lureId = option?.lureId || "";
  const patch = {
    setupLineId: option?.id || record.setupLineId || "",
    rodId: option?.rodId || record.rodId || "",
    lureId: lureId || record.lureId || ""
  };
  if (lureId) {
    const lureSelect = row.querySelector(".catch-lure");
    populateLureSelect(lureSelect, lureId);
  }
  updateTripRow(row.classList.contains("lost-fish-row") ? "lostFish" : "catches", row.dataset?.catchId || row.dataset?.rowId, patch);
  syncCatchRiggingFromSetupLine(row, true);
  applyDriftingBeadRiggingDefault(row);
  renderLurePreview(row);
  updateRowSummary(row);
}

export function syncCatchRiggingFromSetupLine(row, copySetup = false, setupEdited = false) {
  if (!row) return;
  const record = fishRecordForRow(row);
  const setup = findDraftRecord("gearUsed", record.setupLineId || record.rodSelect || "");
  if (!setup) return;

  if (copySetup) BEAD_RIG_FIELDS.forEach((key) => { delete record[key]; });
  const rigging = row.querySelector(".catch-rigging");
  const hasRecordedFields = record.riggingDetails || RIGGING_FIELD_KEYS.some(key => record[key] !== undefined) || recordedCustomRiggingKeys(record).length;
  const followSetup = setupEdited && !hasRecordedFields;
  const values = copySetup
    ? { ...riggingSelectionPatch(setup.rigging || "", record, state.settings), ...riggingSnapshot(setup) }
    : resolveRigging(followSetup ? {} : record, setup, state.settings);
  const riggingValue = values.rigging;
  if (rigging && ![...rigging.options].some(option => option.value === riggingValue)) {
    populateRiggingSelect(rigging, riggingValue);
  }
  if (rigging) rigging.value = riggingValue;
  populateRiggingFields(row, values);
  updateTripRow(row.classList.contains("lost-fish-row") ? "lostFish" : "catches", row.dataset?.catchId || row.dataset?.rowId, {
    ...(copySetup ? values : {}),
    rigging: riggingValue,
    ...(copySetup && (setup.beadCount || state.lures.find((item) => item.id === setup.lureId)?.type?.toLowerCase() === "bead") ? beadRigPatch({ beadCount: 1, ...setup }) : {})
  });
  refreshBeadRigEditor(row, true);
}

export function syncCatchMethodToSetupLine(row, copyBeads = false) {
  const record = fishRecordForRow(row);
  const selectedValue = record.setupLineValue || record.setupLineId || "";
  const presentationSelect = row.querySelector(".catch-presentation");
  if (!presentationSelect) return;

  const setupLineId = selectedValue.split("::")[0];
  const setup = findDraftRecord("gearUsed", setupLineId);
  const isCheater = selectedValue.endsWith("::cheater");
  if (isCheater && ![...presentationSelect.options].some((option) => option.value === "Cheater")) {
    presentationSelect.add(new Option("Cheater", "Cheater"));
  }
  const presentation = isCheater ? "Cheater"
    : (setup?.presentation || (!selectedValue && !copyBeads ? record.presentation : "") || "");
  presentationSelect.value = presentation;
  updateTripRow(row.classList.contains("lost-fish-row") ? "lostFish" : "catches", row.dataset?.catchId || row.dataset?.rowId, {
    setupLineValue: selectedValue,
    setupLineId,
    setupLineTarget: isCheater ? "cheater" : "",
    presentation
  });
  if (copyBeads === true) syncCatchRiggingFromSetupLine(row, true);
  updatePresentationFields(row);
  updateCheaterDepth(row);
  updateLeadcoreEstimatedDepth(row);
}

export function rowNumber(row, selector) {
  return [...row.parentElement.querySelectorAll(selector)].indexOf(row) + 1;
}

export function fishRowLabel(row) {
  if (row.classList.contains("lost-fish-row")) return `${translate("Missed fish")} ${rowNumber(row, ".lost-fish-row")}`;
  return `Catch ${rowNumber(row, ".catch-row:not(.lost-fish-row)")}`;
}

export function catchSetupSummary(row) {
  const record = fishRecordForRow(row);
  const selectedValue = record.setupLineValue || record.setupLineId || "";
  if (!selectedValue) return "";
  const setupLineId = selectedValue.split("::")[0];
  const setup = findDraftRecord("gearUsed", setupLineId);
  if (!setup) return "";
  const label = [
    setupLineSideLabel(setup.side),
    choiceLabel("trollingPresentations", setup.presentation)
  ].filter(Boolean).join(" ");
  return selectedValue.endsWith("::cheater") ? `${label} Cheater` : label;
}

export function catchLurePreviewName(row) {
  const lureId = fishRecordForRow(row).lureId || "";
  const lure = state.lures.find((item) => item.id === lureId);
  return lure?.name || "";
}

export function updateRowSummary(row) {
  const summary = row.querySelector(".collapsible-row-summary");
  if (!summary) return;

  if (row.classList.contains("catch-row")) {
    const record = fishRecordForRow(row);
    renderFishExperiments(row, record);
    const released = !record.kept && !row.classList.contains("lost-fish-row");
    const trolling = isTrollingTrip();
    const pieces = [
      fishRowLabel(row),
      row.classList.contains("lost-fish-row")
        ? record.possibleSpecies
        : record.species,
      released ? "Released" : "",
      record.timeUnknown ? "Unknown time" : formatDisplayTime(record.time),
      trolling
        ? catchSetupSummary(row)
        : [
            catchRodOptions().find((item) => item.id === (record.setupLineId || record.rodSelect))?.label || "",
            lureName(record.lureId)
          ].filter(Boolean).join(" / "),
    ].filter(Boolean);
    summary.textContent = pieces.join(" · ");
    return;
  }

  const record = gearRecordForRow(row);
  const pieces = [
    setupLineLabel(record, rowNumber(row, ".gear-used-row") - 1),
    Number(record.durationHours) > 0 ? `${record.durationHours} hr` : "",
    leaderStrengthLabel(leaderStrengthInput(record.leaderStrengthLb)),
    record.beadCount ? `${record.beadCount} beads` : ""
  ].filter(Boolean);
  summary.textContent = pieces.join(" / ");
}

export let baseUpdateRowSummary;

export function updateAllRowSummaries() {
  document.querySelectorAll(".catch-row, .gear-used-row").forEach(updateRowSummary);
}

export function selectedComboForRecord(record = {}) {
  return state.rodReelCombos.find((combo) => combo.id === record.comboId);
}

export function setup() {
  baseUpdateRowSummary = updateRowSummary;

  updateRowSummary = function updateRowSummaryWithDetails(row) {
    baseUpdateRowSummary(row);
    if (!row.classList.contains("catch-row")) return;
  
    const summary = row.querySelector(".collapsible-row-summary");
    const detail = row.querySelector(".collapsible-row-detail");
    if (!summary || !detail) return;
  
    const record = fishRecordForRow(row);
    const species = row.classList.contains("lost-fish-row")
      ? record.possibleSpecies || ""
      : record.species || "";
    const size = row.classList.contains("lost-fish-row")
      ? ""
      : [record.length || "", record.weight || ""].filter(Boolean).join(" / ");
    const time = record.timeUnknown
      ? "Unknown time"
      : formatDisplayTime(record.time || "");
    const lure = isTrollingTrip()
      ? catchSetupSummary(row)
      : catchLurePreviewName(row);
  
    summary.textContent = fishRowLabel(row);
    detail.textContent = [species, size, time, lure].filter(Boolean).join(" \u2022 ");
  };
}
