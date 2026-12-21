import { customInputs, renderLogbookFieldInputs } from "./logbook-field-inputs.js";
import { html, insertHtml, joinHtml, setHtml } from "./html.js";
import { renderWeatherFrontChoice } from "./weather-front.js";
import { L } from "./vendor.js";
import { createId } from "./app-defaults.js";
import { state, ui } from "./app-state.js";
import { findLaunchByIdOrName, findLocationByIdOrName, isRunningTrip, optionLabels, tripNeedsReview, tripTitleWithSpecies } from "./app-normalization.js";
import { convertUnitValue, explicitMeasurementUnit, unitPreference, unitSymbol } from "./app-units.js";
import { deleteTrip } from "./actions.js";
import { els } from "./app-elements.js";
import { beginMediaEditSession, cleanupDeletedMedia, isUsableCoordinates, mediaReferenceKeys, previewImage } from "./app-media.js";
import { LOCATION_FOCUS_ZOOM, coordinateText, populateLaunchSelect, populateLocationSelect, selectedTripLocationCoordinates } from "./locations.js";
import { refreshTripWaterConditions, renderWeatherSummary, resetTripWaterConditionsAutofill, scheduleTripWeatherPreview, setWeatherStatus, updateMarineWaveHeightPlaceholder, weatherCardConditionsLabel } from "./location-weather.js";
import { syncUnitLabels } from "./settings.js";
import { populateDatalist, populateOptionSelect, renderAll, targetSpeciesOptions } from "./dashboard.js";
import { ExpeditionAnalytics } from "./expedition-analytics.js";
import { displayDateForCalendar, expeditionDateRange, populateTripExpeditionSelect, syncCalendarDate } from "./expeditions.js";
import { renderNotePhotos } from "./photos.js";
import { addCatchRow, addLostFishRow, addTripGearRow, populateSetupLineSelects, refreshAllCatchFishingConditions, setupLineLabel } from "./trip-rows.js";
import { renderTripExperimentPicker } from "./experiment-trip.js";
import { renderLiveTrollingSpread } from "./trolling-spread.js";
import { tripConditionsTime } from "./trip-condition-time.js";
import { addSeamlessTileLayer, catchMapRecordForTrip, seamlessMapOptions } from "./maps.js";
import { coordinateMarkerIcon } from "./map-icons.js";
import { clock } from "./stats-dimensions.js";
import { isTrollingTrip, syncFishHawkVisibility, trimNumber } from "./form-utils.js";
import { updateMethodVisibility } from "./app.js";
import { locale, translate } from "./language.js";
import { createTripDraft } from "./trip-draft.js";
import { applyTripDraftBindings, findDraftRecord, updateTripRow } from "./draft-binding.js";
import { isGreatLakesFishingTrip } from "./trip-fishing-conditions.js";
import { floatRigError, isFloatFishing } from "./float-rig.js";
import { missingProbeDepthNote, probeCatchMarkers, probeMarkerX } from "./probe-catch-depths.js";

let tripSaveInProgress = false;
let tripSaveFailed = false;

export function clearTripFormMessage() {
  els.tripFormMessage.classList.add("hidden");
  els.tripFormMessage.textContent = "";
  els.tripForm.querySelectorAll("[aria-invalid='true']").forEach((field) => {
    field.removeAttribute("aria-invalid");
  });
}

export function showTripFormMessage(message, fields = []) {
  els.tripFormMessage.textContent = translate(message);
  els.tripFormMessage.classList.remove("hidden");
  fields.forEach((field) => field.setAttribute("aria-invalid", "true"));
  fields[0]?.scrollIntoView({ behavior: "smooth", block: "center" });
  fields[0]?.focus({ preventScroll: true });
}

export function showTripValidationDialog({ intro, items, optional = false }) {
  clearTripFormMessage();
  if (!optional) items.forEach((item) => item.field?.setAttribute("aria-invalid", "true"));
  if (!els.tripValidationDialog || !els.tripValidationList) return;

  const dialog = els.tripValidationDialog;
  dialog.returnValue = "";
  dialog.querySelector("#tripValidationDialogTitle").textContent = translate(optional ? "Please review before saving" : "Complete your trip details");
  const description = dialog.querySelector("#tripValidationDialogDescription");
  description.hidden = optional;
  dialog.querySelector("[value=save-anyway]").hidden = !optional;
  els.tripValidationDialogIntro.textContent = translate(intro);
  setHtml(els.tripValidationList, joinHtml(items.map((item) => html`
    <button class="trip-validation-field" type="button" data-validation-field="${item.field.id}">
      <span class="trip-validation-field-copy">
        <strong>${translate(item.label)}</strong>
        <small>${translate(item.detail || "Required")}</small>
      </span>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
    </button>
  `), ""));
  dialog.showModal();
}

export function focusTripValidationField(fieldId) {
  const field = document.getElementById(fieldId);
  els.tripValidationDialog?.close("review");
  if (!field) return;
  const row = field.closest(".catch-row, .gear-used-row");
  row?.classList.remove("collapsed");
  row?.querySelector("[data-toggle-row]")?.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => {
    field.scrollIntoView({ behavior: "smooth", block: "center" });
    const target = field.closest(".time-picker-field")?.querySelector("[data-time-picker-trigger]") || field;
    (target.getClientRects().length ? target : row?.querySelector("[data-toggle-row]"))?.focus({ preventScroll: true });
  });
}

export function setTripSaveLoading(saving, action = "") {
  tripSaveInProgress = Boolean(saving);
  if (saving) tripSaveFailed = false;
  const loadingSelector = action === "draft"
    ? "[data-trip-draft-save]"
    : action === "save"
      ? "[data-trip-save]"
      : "";
  document.querySelectorAll("[data-trip-save], [data-trip-draft-save]").forEach((button) => {
    button.disabled = saving;
    button.classList.toggle("is-loading", Boolean(saving && loadingSelector && button.matches(loadingSelector)));
    button.setAttribute("aria-busy", String(saving));
  });
  document.querySelectorAll("#tripDialog [data-close-dialog], #deleteTripButton").forEach((button) => {
    button.disabled = saving;
  });
}

export function isTripSaveInProgress() {
  return tripSaveInProgress;
}

export function setTripSaveFailed(failed) {
  tripSaveFailed = Boolean(failed);
}

export function tripFormSnapshot() {
  if (!els.tripForm) return "";
  return JSON.stringify(ui.tripDraft || {});
}

export function resetTripFormSnapshot() {
  ui.tripFormInitialSnapshot = tripFormSnapshot();
  ui.tripFormUserChanged = false;
  syncTripFormChrome();
}

export function isTripFormDirty() {
  return els.tripDialog?.open && tripFormSnapshot() !== ui.tripFormInitialSnapshot;
}

export function tripDateLabel(value) {
  if (!value) return "";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.valueOf())
    ? value
    : date.toLocaleDateString(locale(), { month: "short", day: "numeric", year: "numeric" });
}

export function updateTripDialogHeader() {
  const title = tripTitleWithSpecies(ui.tripDraft, state.trips) || translate(ui.activeTripId ? "Untitled Trip" : "New Trip");
  const date = tripDateLabel(ui.tripDraft?.date || "");
  const locationRecord = ui.tripDraft?.locationId || ui.tripDraft?.location
    ? findLocationByIdOrName(ui.tripDraft?.locationId, ui.tripDraft?.location)
    : null;
  const location = isRunningTrip(ui.tripDraft) ? "" : locationRecord?.name || ui.tripDraft?.location || "";
  els.tripDialogTitle.textContent = title;
  if (els.tripDialogMeta) {
    const review = tripNeedsReview(ui.tripDraft) ? translate("Check the trip details before finalizing") : "";
    els.tripDialogMeta.textContent = [date, location, review].filter(Boolean).join(" \u2022 ") || translate("Trip details");
  }
}

export function syncTripFormChrome() {
  els.tripSaveBar?.classList.toggle("is-dirty", ui.tripFormUserChanged && isTripFormDirty());
  updateTripDialogHeader();
}

export function syncTripContinuationGate() {
  const missing = [
    { value: ui.tripDraft?.date, label: "Date" },
    { value: ui.tripDraft?.locationId, label: "Waterbody" },
    { value: ui.tripDraft?.method, label: "Method" }
  ].filter(({ value }) => !String(value || "").trim());
  const complete = missing.length === 0;
  const sections = document.querySelector("#tripContinuationSections");
  const message = document.querySelector("#tripContinuationMessage");
  sections?.classList.toggle("hidden", !complete);
  if (sections) {
    sections.inert = !complete;
    sections.setAttribute("aria-hidden", String(!complete));
  }
  message?.classList.toggle("hidden", complete);
  if (message) {
    const labels = missing.map(({ label }) => translate(label));
    const list = new Intl.ListFormat(locale(), { style: "long", type: "conjunction" }).format(labels);
    message.textContent = complete ? "" : `${translate("Fill out these fields to continue. Still needed:")} ${list}.`;
  }
  document.querySelectorAll("#tripDialog [data-trip-continuation-link]").forEach((link) => {
    link.classList.toggle("hidden", !complete);
  });
  return complete;
}

export function refreshTripEnvironmentalConditions() {
  const trip = ui.tripDraft || {};
  const eligible = isGreatLakesFishingTrip(trip, state.locations);
  els.tripDialog?.classList.toggle("is-great-lakes-fishing", eligible);
  syncFishHawkVisibility();
  document.querySelectorAll("#tripDialog .great-lakes-current-field").forEach((element) => {
    element.classList.toggle("hidden", !eligible);
  });

  refreshAllCatchFishingConditions(trip);
}

export function markTripFormChanged() {
  ui.tripFormUserChanged = true;
  syncTripFormChrome();
}

export function closeTripDialog({ force = false } = {}) {
  if (!els.tripDialog.open) return true;
  if (!force && tripSaveInProgress) return false;
  const closeMessage = tripSaveFailed
    ? "The last save failed. Your changes are still unsaved. Discard them?"
    : "Discard unsaved trip changes?";
  if (!force && isTripFormDirty() && !confirm(translate(closeMessage))) return false;
  if (force && tripSaveInProgress) setTripSaveLoading(false);
  ui.tripFormInitialSnapshot = "";
  ui.tripFormUserChanged = false;
  tripSaveFailed = false;
  ui.tripDraft = null;
  els.tripDialog.close();
  els.tripSaveBar?.classList.remove("is-dirty");
  els.tripSaveBar?.classList.remove("is-existing-trip");
  return true;
}

export function validateTripForm() {
  clearTripFormMessage();
  const tripDateDisplay = document.querySelector("#tripDate");
  if (tripDateDisplay && typeof syncCalendarDate === "function") syncCalendarDate("tripDateValue");
  const requiredFields = [
    { field: tripDateDisplay, label: "Date" },
    { field: document.querySelector("#tripLocation"), label: "Location / waterbody" },
    { field: document.querySelector("#method"), label: "Method" },
    { field: document.querySelector("#targetSpecies"), label: "Target species" }
  ];
  const missing = requiredFields.filter(({ field }) => !field.value.trim());
  const tripDateValue = document.querySelector("#tripDateValue")?.value || "";
  if (tripDateDisplay?.value.trim() && !tripDateValue) {
    showTripValidationDialog({
      intro: "The date format needs a quick correction before this trip can be saved.",
      items: [{ field: tripDateDisplay, label: "Date", detail: "Use mm/dd/yyyy" }]
    });
    return false;
  }
  if (tripNeedsReview(ui.tripDraft)) {
    const validTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value || "");
    if (!validTime(ui.tripDraft.launchTime)) {
      missing.push({ field: document.querySelector("#launchTime"), label: "Start time" });
    }
    if (!validTime(ui.tripDraft.linesPulledTime)) {
      missing.push({ field: document.querySelector("#linesPulledTime"), label: "End time" });
    }
  }
  if (!missing.length) return true;

  showTripValidationDialog({
    intro: "A few essentials are still missing. Choose a field below to jump right to it.",
    items: missing.map(({ field, label }) => ({ field, label, detail: "Required to save" }))
  });
  return false;
}

export function validateFloatRigFields() {
  if (!isFloatFishing(ui.tripDraft?.method)) return true;
  for (const [index, line] of (ui.tripDraft.gearUsed || []).entries()) {
    const error = floatRigError(line.floatRig);
    if (!error) continue;
    const row = els.tripGearRows.querySelector(`[data-gear-id="${CSS.escape(line.id)}"]`);
    row?.classList.remove("collapsed");
    row?.querySelector("[data-toggle-row]")?.setAttribute("aria-expanded", "true");
    const field = row?.querySelector(`[data-bind="floatRig.${error.key}"]`);
    showTripFormMessage(translate("Rod {number}: {message}").replace("{number}", String(index + 1)).replace("{message}", error.message), field ? [field] : []);
    return false;
  }
  return true;
}

// Both endpoints are inclusive. An end clock earlier than the start crosses midnight.
const minutesAfter = (start, end) => (end - start + 1440) % 1440;

export function tripSaveWarnings() {
  const trip = ui.tripDraft || {};
  const warnings = [];
  const add = (label, detail, field) => {
    if (!field) return;
    if (!field.id) {
      const row = field.closest("[data-row-id]");
      field.id = `review-${row.dataset.rowId}-${field.classList[0]}`;
    }
    warnings.push({ label, detail, field });
  };

  const startValue = trip.launchTime;
  const endValue = trip.linesPulledTime;
  const start = clock(startValue);
  const end = clock(endValue);
  if (start === null) add("Start time", startValue ? "Start time is invalid." : "Start time is blank.", document.getElementById("launchTime"));
  if (end === null) add("End time", endValue ? "End time is invalid." : "End time is blank.", document.getElementById("linesPulledTime"));
  const tripMinutes = start === null || end === null ? null : minutesAfter(start, end);

  const expedition = state.expeditions.find(item => item.id === trip.expeditionId);
  if (expedition && ExpeditionAnalytics.tripOutsideRange({ date: trip.date }, expedition)) {
    add("Expedition", `Trip date is outside ${expedition.name} (${expeditionDateRange(expedition)}).`, document.getElementById("tripExpedition"));
  }

  const trolling = isTrollingTrip();
  const setupRows = trip.gearUsed || [];
  const setups = new Map(setupRows.map(record => [record.id, record]));
  if (trolling && !setupRows.length) add("Setup", "No rods have been added to the setup timeline.", els.addTripGearButton);

  setupRows.forEach((record, index) => {
    const label = setupLineLabel(record, index);
    const row = els.tripGearRows.querySelector(`[data-gear-id="${CSS.escape(record.id)}"]`);
    const lineStart = clock(record.startTime);
    const lineEnd = clock(record.endTime);
    const hasTimes = lineStart !== null && lineEnd !== null;
    const durationHours = Number(record.durationHours);
    const durationOnly = !record.startTime && !record.endTime && durationHours > 0 && Number.isFinite(durationHours);
    if (!hasTimes && !durationOnly) {
      add(label, "Enter deployment times or a rod duration.", row?.querySelector(lineStart === null ? ".trip-gear-start-time" : ".trip-gear-end-time"));
      return;
    }
    if (tripMinutes === null) return;
    const duration = hasTimes ? minutesAfter(lineStart, lineEnd) : durationHours * 60;
    if (duration > tripMinutes) {
      add(label, "Deployment lasts longer than the trip.", row?.querySelector(hasTimes ? ".trip-gear-end-time" : ".trip-gear-duration-hours"));
    } else if (hasTimes && minutesAfter(start, lineStart) + duration > tripMinutes) {
      add(label, "Setup deployment falls outside the trip’s recorded time range.", row?.querySelector(".trip-gear-start-time"));
    }
  });

  const checkFish = (records, container, lost) => records.forEach((record, index) => {
    const row = container.querySelector(`[data-catch-id="${CSS.escape(record.id)}"]`);
    const label = `${lost ? "Missed fish" : "Catch"} ${index + 1}`;
    const detailsUnknown = record.detailsUnknown && !lost;
    if (!detailsUnknown && !record.personId) add(label, "has no person selected.", row?.querySelector(".catch-person"));
    if (!String((lost ? record.possibleSpecies : record.species) || "").trim()) {
      add(label, "has no species selected.", row?.querySelector(lost ? ".catch-possible-species" : ".catch-species"));
    }

    const timeField = row?.querySelector(".catch-time");
    const minute = record.timeUnknown ? null : clock(record.time);
    if (!detailsUnknown && !record.timeUnknown && minute === null) add(label, "Enter a valid catch time or mark it unknown.", timeField);
    const outsideTrip = minute !== null && tripMinutes !== null && minutesAfter(start, minute) > tripMinutes;
    if (outsideTrip) add(label, "Time falls outside the trip’s recorded time range.", timeField);

    const lineId = (record.setupLineValue || record.setupLineId || "").split("::")[0];
    const line = setups.get(lineId);
    const lineField = row?.querySelector(trolling ? ".catch-setup-line" : ".catch-rod");
    if (lineId && !line && (trolling || record.setupLineId !== record.rodId)) {
      add(label, "Selected setup no longer exists on this trip.", lineField);
    } else if (!detailsUnknown && trolling && !lineId) {
      add(label, "has no rod selected.", lineField);
    }
    if (line && !outsideTrip && minute !== null) {
      const lineStart = clock(line.startTime);
      const lineEnd = clock(line.endTime);
      if (lineStart !== null && lineEnd !== null && minutesAfter(lineStart, minute) > minutesAfter(lineStart, lineEnd)) {
        add(label, "Time falls outside the selected setup’s deployment time.", timeField);
      }
    }
  });
  checkFish(trip.catches || [], els.catchRows, false);
  checkFish(trip.lostFish || [], els.lostFishRows, true);
  return warnings;
}

export async function confirmTripSaveWarnings() {
  const items = tripSaveWarnings();
  if (!items.length) return true;
  const dialog = els.tripValidationDialog;
  if (dialog.open) return false;
  showTripValidationDialog({ intro: "Choose an item to edit it.", items, optional: true });
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "save-anyway"), { once: true });
  });
}

export function tripDeleteTitle(trip) {
  return tripTitleWithSpecies(trip, state.trips) || trip?.location || "Untitled trip";
}

export function confirmTripDeletion(trip) {
  const title = tripDeleteTitle(trip);
  if (!confirm(`${translate("Delete")} "${title}"?\n\n${translate("This permanently removes the trip, catches, notes, and saved trip media references.")}`)) return false;
  if (!confirm(`${translate("Second check: are you absolutely sure you want to delete")} "${title}"?`)) return false;
  const typed = prompt(`${translate("Final check: type the trip title exactly to delete it.")}\n\n${title}`);
  if (typed !== title) {
    alert(translate("Trip title did not match. The trip was not deleted."));
    return false;
  }
  return true;
}

export async function deleteTripById(tripId, options = {}) {
  const trip = state.trips.find((item) => item.id === tripId);
  if (!trip || !confirmTripDeletion(trip)) return false;
  const deletedTripMedia = [...mediaReferenceKeys(trip)];
  await deleteTrip(tripId);
  await cleanupDeletedMedia(deletedTripMedia);
  if (options.closeEditor) closeTripDialog({ force: true });
  if (options.closeSummary) {
    ui.activeSummaryTripId = null;
    els.tripSummaryDialog.close();
  }
  renderAll();
  return true;
}

export function localDateInputValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function ensureProbeTemperatureProfileDisclosure() {
  const section = document.querySelector(".trip-probe-temperature-section");
  // Fresh templates use the native details/summary disclosure. This fallback
  // keeps the control functional when a running server still has the older
  // section markup cached.
  if (!section) return;
  if (section.tagName === "DETAILS") {
    section.open = false;
    return;
  }
  const heading = section.querySelector(".probe-temperature-heading");
  const layout = section.querySelector(".probe-temperature-layout");
  if (!heading || !layout) return;
  if (section.dataset.disclosureReady) {
    section.classList.add("is-collapsed");
    heading.setAttribute("aria-expanded", "false");
    return;
  }
  section.dataset.disclosureReady = "true";
  const title = heading.querySelector("#probeTemperatureHeading");
  if (title) title.textContent = translate("Water temperature profile");
  [...heading.querySelectorAll("p")]
    .filter((paragraph) => paragraph.textContent.trim() === "Enter water temperature at each depth")
    .forEach((paragraph) => paragraph.remove());
  layout.id ||= "probeTemperatureProfileContent";
  heading.setAttribute("role", "button");
  heading.setAttribute("tabindex", "0");
  heading.setAttribute("aria-controls", layout.id);
  heading.setAttribute("aria-expanded", "false");
  section.classList.add("is-collapsed");
  const toggle = () => {
    const collapsed = section.classList.toggle("is-collapsed");
    heading.setAttribute("aria-expanded", String(!collapsed));
  };
  heading.addEventListener("click", (event) => {
    if (event.target.closest("button, input, select, a, label")) return;
    toggle();
  });
  heading.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    toggle();
  });
}

export function openTripDialog(trip = null) {
  resetTripWaterConditionsAutofill();
  beginMediaEditSession("trip");
  ui.activeTripId = trip?.id || null;
  ui.tripDraft = createTripDraft(trip);
  ui.tripDraftHydrating = Boolean(trip);
  const tripDraft = ui.tripDraft;
  els.tripDialog?.classList.toggle("is-running-trip", isRunningTrip(tripDraft));
  ui.newTripStartupSpreadApplied = false;
  ui.newTripSavedSetupAppliedMethods = new Set();
  els.importSharedTripButton?.classList.toggle("hidden", Boolean(trip));
  els.deleteTripButton.classList.toggle("hidden", !trip);
  els.tripSaveBar?.classList.toggle("is-existing-trip", Boolean(trip));
  els.tripForm.reset();
  const needsReview = tripNeedsReview(trip);
  [...els.tripForm.querySelectorAll("[data-trip-save]")].forEach((button, index) => {
    button.textContent = translate(needsReview ? "Finalize trip" : index === 0 ? "Save" : "Save Changes");
  });
  els.tripForm.querySelectorAll("[data-trip-draft-save]").forEach((button) => {
    button.classList.toggle("hidden", needsReview);
  });
  els.tripRating?.closest(".trip-rating-control")?.classList.toggle("hidden", isRunningTrip(trip));
  setTripSaveLoading(false);
  clearTripFormMessage();
  setHtml(els.catchRows, html``);
  setHtml(els.lostFishRows, html``);
  setHtml(els.tripGearRows, html``);
  setHtml(els.personRows, html``);
  ui.activeNotePhotos = structuredClone(tripDraft.notePhotos || []);

  setValue("tripId", tripDraft.id || "");
  setValue("tripTitle", tripDraft.title || "");
  setValue("tripDateValue", tripDraft.date || "");
  setValue("tripDate", displayDateForCalendar(tripDraft.date || ""));
  document.querySelector("#tripDateTodayButton")?.classList.remove("hidden");
  populateTripExpeditionSelect(tripDraft.expeditionId || "");
  document.querySelector("#tripExperiment")?.removeAttribute("open");
  renderTripExperimentPicker();
  const location = findLocationByIdOrName(tripDraft.locationId, tripDraft.location);
  populateLocationSelect(location?.id || "");
  const launch = findLaunchByIdOrName(location, tripDraft.launchId, tripDraft.launch);
  populateLaunchSelect(launch?.id || "");
  setValue("launchTime", tripDraft.launchTime || "");
  setValue("linesPulledTime", tripDraft.linesPulledTime || "");
  setValue("tripThermoclineDepth", tripDraft.thermoclineDepth ?? "");
  document.querySelector("#tripThermoclineDepth").placeholder = tripDraft.thermoclineStatus === "none" ? "None" : "";
  setValue("tripIdleTime", tripDraft.idleHours || "");
  populateOptionSelect(document.querySelector("#targetSpecies"), targetSpeciesOptions(), "Select target species", tripDraft.targetSpecies || "");
  populateOptionSelect(document.querySelector("#method"), optionLabels("methods"), "Select method", tripDraft.method || "");
  setTripIntent(tripIntent(tripDraft || {}));
  setTripRating(tripRatingValue(tripDraft || {}));
  setValue("waterTemp", tripDraft.waterTemp || "");
  populateOptionSelect(document.querySelector("#waterClarity"), optionLabels("waterClarities"), "Select water clarity", tripDraft.waterClarity || "");
  renderWeatherFrontChoice(tripDraft);
  populateOptionSelect(document.querySelector("#waterLevel"), optionLabels("waterLevels"), "Select level", tripDraft.waterLevel || "");
  setValue("flyHatch", tripDraft.flyHatch || "");
  populateOptionSelect(document.querySelector("#weather"), optionLabels("weatherTypes"), "Select weather", tripDraft.weather || "");
  setValue("waveHeight", tripDraft.waveHeight || "");
  updateMarineWaveHeightPlaceholder(tripDraft.weatherData || ui.activeTripWeatherData);
  setValue("structure", tripDraft.structure || "");
  ui.probeProfileImportCoordinates = null;
  ui.pendingProbeProfileImportCoordinates = null;
  syncProbeProfileImportSourceNote();
  setProbeProfileImportStatus("");
  ensureProbeTemperatureProfileDisclosure();
  const savedProbeProfile = Array.isArray(tripDraft.probeTemperatureProfile) ? tripDraft.probeTemperatureProfile : [];
  // Once a trip has saved readings, show only its populated depths when it is
  // reopened. Empty starter rows are reserved for a brand-new profile.
  if (savedProbeProfile.length) {
    probeProfileDepthsFeet = savedProbeProfile
      .map((entry) => Number(entry?.depthFeet))
      .filter((depthFeet) => Number.isFinite(depthFeet));
  } else {
    probeProfileDepthsFeet = Array.from({ length: 12 }, (_, index) => index * 10);
  }
  renderProbeTemperatureProfile(savedProbeProfile, { exactDepths: savedProbeProfile.length > 0 });
  setValue("tripNotes", tripDraft.notes || "");
  renderLogbookFieldInputs(els.tripDialog, "trip", tripDraft);
  ui.activeTripWeatherData = tripDraft.weatherData || null;
  ui.activeTripWeatherKey = "";
  setWeatherStatus(ui.activeTripWeatherData?.daily ? weatherCardConditionsLabel() : "Choose a mapped location and date");
  renderWeatherSummary(ui.activeTripWeatherData);
  renderNotePhotos();

  const tripPeople = tripDraft.people || [];
  if (tripPeople.length) {
    tripPeople.forEach(addPersonRow);
  } else {
    const defaultPeople = new Set(state.settings?.defaultPeople || []);
    const savedPeople = (state.people || []).filter((person) => person.name?.trim() && defaultPeople.has(person.id));
    if (savedPeople.length) savedPeople.forEach(addPersonRow);
    else addPersonRow({}, { focusSelect: true });
  }
  (tripDraft.gearUsed || []).forEach(addTripGearRow);
  (tripDraft.catches || []).forEach(addCatchRow);
  (tripDraft.lostFish || []).forEach(addLostFishRow);
  populateSetupLineSelects();
  applyTripDraftBindings(els.tripDialog);
  updateMethodVisibility({ applyStartupSpread: !trip });
  syncTripContinuationGate();
  renderLiveTrollingSpread();
  renderProbeTemperatureProfileChart(collectProbeTemperatureProfile());
  syncUnitLabels(els.tripForm);
  els.tripDialog.showModal();
  refreshTripEnvironmentalConditions();
  els.tripForm.scrollTop = 0;
  requestAnimationFrame(() => {
    applyTripDraftBindings(els.tripDialog);
    const continuationReady = syncTripContinuationGate();
    els.tripForm.scrollTop = 0;
    const initialFocus = continuationReady
      ? els.personRows.querySelector("[data-focus-person-select='true'] .person-select")
      : [
        { selector: "#tripDate", value: ui.tripDraft?.date },
        { selector: "#tripLocation", value: ui.tripDraft?.locationId },
        { selector: "#method", value: ui.tripDraft?.method }
      ].find(({ value }) => !String(value || "").trim())?.selector;
    (typeof initialFocus === "string" ? document.querySelector(initialFocus) : initialFocus)?.focus({ preventScroll: true });
    ui.tripDraftHydrating = false;
    refreshTripWaterConditions();
    resetTripFormSnapshot();
    updateTripDialogHeader();
  });
  if (!trip) {
    ui.tripDraftHydrating = false;
    scheduleTripWeatherPreview(true);
  }
}

export function setValue(id, value) {
  const input = document.querySelector(`#${id}`);
  if (input) {
    input.value = value;
    refreshTimeDisplay(input);
  }
}

export function getValue(id) {
  const valueId = id === "tripDate" && document.querySelector("#tripDateValue") ? "tripDateValue" : id;
  return document.querySelector(`#${valueId}`).value.trim();
}

export let probeProfileDepthsFeet = Array.from({ length: 12 }, (_, index) => index * 10);

export function probeTemperatureProfileEntries(profile = []) {
  return Array.isArray(profile) ? profile.filter((entry) => Number.isFinite(Number(entry?.depthFeet))) : [];
}

export function roundedProbeDisplayNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return trimNumber(Math.round(number));
}

export function displayProbeDepthValue(depthFeet) {
  const depth = convertUnitValue(depthFeet, "ft", unitPreference("depth"));
  return roundedProbeDisplayNumber(depth ?? depthFeet);
}

export function displayProbeDepth(depthFeet) {
  return `${displayProbeDepthValue(depthFeet)} ${unitSymbol("depth")}`;
}

export function displayProbeTemperatureNumber(value) {
  return roundedProbeDisplayNumber(value);
}

export function displayProbeTemperatureInput(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const match = text.match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))(?:\s*([a-zA-Z°]+))?$/);
  if (!match) return text;
  const rounded = displayProbeTemperatureNumber(match[1]);
  return `${rounded}${match[2] ? ` ${match[2]}` : ""}`;
}

export function displayProbeTemperatureMeasurement(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const match = text.match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))(?:\s*([a-zA-Z°]+))?$/);
  if (!match) return text;
  const rounded = displayProbeTemperatureNumber(match[1]);
  return `${rounded} ${match[2] || unitSymbol("waterTemperature")}`;
}

export function noaaProbeTemperatureProfileEntries(profile = {}) {
  const temperaturesByDepth = new Map();
  const temperatureUnit = unitPreference("waterTemperature");
  (Array.isArray(profile?.values) ? profile.values : []).forEach((value) => {
    const depthFeet = convertUnitValue(value?.depthMeters, "m", "ft");
    const temperature = convertUnitValue(value?.temperatureC, "C", temperatureUnit);
    if (!Number.isFinite(depthFeet) || !Number.isFinite(temperature)) return;
    // Keep the model's vertical layers distinct in the app's canonical feet
    // storage without exposing floating-point conversion noise in the editor.
    const normalizedDepth = Math.round(depthFeet * 1000) / 1000;
    const normalizedTemperature = Math.round(temperature * 1000) / 1000;
    temperaturesByDepth.set(normalizedDepth, {
      depthFeet: normalizedDepth,
      temperature: String(normalizedTemperature)
    });
  });
  return [...temperaturesByDepth.values()].sort((first, second) => first.depthFeet - second.depthFeet);
}

export function setProbeProfileImportStatus(message = "", isError = false) {
  const status = document.querySelector("#probeProfileImportStatus");
  if (!status) return;
  status.textContent = translate(message);
  status.classList.toggle("is-error", Boolean(message) && isError);
}

export function probeProfileImportSource() {
  if (isUsableCoordinates(ui.probeProfileImportCoordinates)) {
    return { coordinates: ui.probeProfileImportCoordinates, type: "map-point" };
  }
  const coordinates = selectedTripLocationCoordinates();
  return isUsableCoordinates(coordinates) ? { coordinates, type: "launch" } : null;
}

export function syncProbeProfileImportSourceNote() {
  const note = document.querySelector("#probeProfileSourceNote");
  const resetButton = document.querySelector("[data-clear-probe-profile-location]");
  const hasMapPoint = isUsableCoordinates(ui.probeProfileImportCoordinates);
  if (note) {
    note.textContent = hasMapPoint
      ? `NOAA will use your selected map point (${coordinateText(ui.probeProfileImportCoordinates)}) instead of the area pin.`
      : "NOAA uses the selected area pin by default. If it has no pin, it uses the waterbody pin.";
  }
  resetButton?.classList.toggle("hidden", !hasMapPoint);
}

function probeProfileCatchCoordinates(catchItem) {
  if (isUsableCoordinates(catchItem.manualCoordinates)) return catchItem.manualCoordinates;
  const latitudeText = String(catchItem.manualLatitude ?? "").trim();
  const longitudeText = String(catchItem.manualLongitude ?? "").trim();
  if (latitudeText && longitudeText) {
    const manualCoordinates = {
      latitude: Number(latitudeText),
      longitude: Number(longitudeText),
      manual: true
    };
    if (isUsableCoordinates(manualCoordinates)) return manualCoordinates;
  }
  return catchItem.coordinates;
}

function probeProfileCatchMapRecords() {
  const past = state.trips
    .filter((trip) => String(trip.id) !== String(ui.activeTripId))
    .flatMap((trip) => (trip.catches || []).map((catchItem, index) => catchMapRecordForTrip(trip, catchItem, index)))
    .filter(Boolean);
  const currentTrip = ui.tripDraft;
  const current = currentTrip
    ? (currentTrip.catches || []).map((catchItem, index) => {
      const trip = { ...currentTrip, id: ui.activeTripId || currentTrip.id || "draft-trip" };
      return catchMapRecordForTrip(trip, { ...catchItem, coordinates: probeProfileCatchCoordinates(catchItem) }, index);
    }).filter(Boolean)
    : [];
  return { past, current };
}

function renderProbeProfileCatchMarkers() {
  if (!ui.probeProfileLocationCatchMarkers) return [];
  const { past, current } = probeProfileCatchMapRecords();
  ui.probeProfileLocationCatchMarkers.clearLayers();
  const addCatchMarker = (record, currentTripCatch) => {
    const species = record.catchItem?.species || "Unknown species";
    const tripDate = record.trip?.date || "Unknown date";
    const marker = L.circleMarker([record.coordinates.latitude, record.coordinates.longitude], {
      radius: 7,
      color: currentTripCatch ? "#17633e" : "#245785",
      fillColor: currentTripCatch ? "#52d69a" : "#76b9f5",
      fillOpacity: 0.92,
      weight: 2,
      bubblingMouseEvents: false
    }).addTo(ui.probeProfileLocationCatchMarkers);
    marker.bindTooltip(String(html`${currentTripCatch ? "This trip" : "Past catch"}: ${species} · ${tripDate}`), { direction: "top" });
    marker.on("click", () => setPendingProbeProfileImportCoordinates(record.coordinates));
  };
  past.forEach((record) => addCatchMarker(record, false));
  current.forEach((record) => addCatchMarker(record, true));
  const pastCount = document.querySelector("#probeProfilePastCatchCount");
  const currentCount = document.querySelector("#probeProfileCurrentCatchCount");
  if (pastCount) pastCount.textContent = String(past.length);
  if (currentCount) currentCount.textContent = String(current.length);
  return [...past, ...current];
}

export function setPendingProbeProfileImportCoordinates(coordinates, options = {}) {
  ui.pendingProbeProfileImportCoordinates = isUsableCoordinates(coordinates) ? coordinates : null;
  if (els.probeProfileLocationCoordinates) {
    els.probeProfileLocationCoordinates.textContent = ui.pendingProbeProfileImportCoordinates
      ? `Selected point: ${coordinateText(ui.pendingProbeProfileImportCoordinates)}`
      : "Choose a point on the map.";
  }
  if (els.saveProbeProfileLocationButton) {
    els.saveProbeProfileLocationButton.disabled = !ui.pendingProbeProfileImportCoordinates;
  }
  if (!window.L || !ui.probeProfileLocationMap || !ui.pendingProbeProfileImportCoordinates) return;
  const point = [ui.pendingProbeProfileImportCoordinates.latitude, ui.pendingProbeProfileImportCoordinates.longitude];
  if (!ui.probeProfileLocationMarker) {
    ui.probeProfileLocationMarker = L.marker(point, { icon: coordinateMarkerIcon, draggable: true }).addTo(ui.probeProfileLocationMap);
    ui.probeProfileLocationMarker.on("dragend", () => {
      const latLng = ui.probeProfileLocationMarker.getLatLng();
      setPendingProbeProfileImportCoordinates({ latitude: latLng.lat, longitude: latLng.lng }, { preserveMapView: true });
    });
  } else {
    ui.probeProfileLocationMarker.setLatLng(point);
  }
  if (!options.preserveMapView) ui.probeProfileLocationMap.setView(point, Math.max(ui.probeProfileLocationMap.getZoom(), LOCATION_FOCUS_ZOOM));
}

export function ensureProbeProfileLocationMap(coordinates) {
  if (!window.L || !els.probeProfileLocationMap) return;
  if (!ui.probeProfileLocationMap) {
    ui.probeProfileLocationMap = L.map(els.probeProfileLocationMap, seamlessMapOptions());
    addSeamlessTileLayer(ui.probeProfileLocationMap);
    ui.probeProfileLocationCatchMarkers = L.layerGroup().addTo(ui.probeProfileLocationMap);
    ui.probeProfileLocationMap.on("click", (event) => {
      setPendingProbeProfileImportCoordinates({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    });
  }
  const catchRecords = renderProbeProfileCatchMarkers();
  const hasCoordinates = isUsableCoordinates(coordinates);
  if (hasCoordinates) {
    ui.probeProfileLocationMap.setView([coordinates.latitude, coordinates.longitude], LOCATION_FOCUS_ZOOM);
  } else if (catchRecords.length === 1) {
    const point = catchRecords[0].coordinates;
    ui.probeProfileLocationMap.setView([point.latitude, point.longitude], LOCATION_FOCUS_ZOOM);
  } else if (catchRecords.length > 1) {
    const points = catchRecords.map((record) => [record.coordinates.latitude, record.coordinates.longitude]);
    ui.probeProfileLocationMap.fitBounds(L.latLngBounds(points), { padding: [28, 28], maxZoom: LOCATION_FOCUS_ZOOM });
  } else {
    ui.probeProfileLocationMap.setView([43.7, -79.4], 7);
  }
  setTimeout(() => ui.probeProfileLocationMap.invalidateSize(), 50);
  if (hasCoordinates) setPendingProbeProfileImportCoordinates(coordinates);
  else {
    setPendingProbeProfileImportCoordinates(null);
    ui.probeProfileLocationMarker?.remove();
    ui.probeProfileLocationMarker = null;
  }
}

export function openProbeProfileLocationDialog() {
  if (!els.probeProfileLocationDialog) return;
  const source = probeProfileImportSource();
  els.probeProfileLocationDialog.showModal();
  ensureProbeProfileLocationMap(source?.coordinates || null);
}

export function saveProbeProfileLocation() {
  if (!isUsableCoordinates(ui.pendingProbeProfileImportCoordinates)) return;
  ui.probeProfileImportCoordinates = { ...ui.pendingProbeProfileImportCoordinates };
  syncProbeProfileImportSourceNote();
  els.probeProfileLocationDialog?.close();
}

export function clearProbeProfileLocation() {
  ui.probeProfileImportCoordinates = null;
  ui.pendingProbeProfileImportCoordinates = null;
  syncProbeProfileImportSourceNote();
}

export function probeProfileCoordinatesMatch(first, second) {
  return Number(first?.latitude) === Number(second?.latitude)
    && Number(first?.longitude) === Number(second?.longitude);
}

export function probeProfileDisplayDepths(profile = []) {
  return [...new Set([
    ...probeProfileDepthsFeet,
    ...probeTemperatureProfileEntries(profile).map((entry) => Number(entry.depthFeet))
  ])].sort((first, second) => first - second);
}

export async function importNoaaProbeTemperatureProfile(button) {
  const source = probeProfileImportSource();
  if (!source) {
    setProbeProfileImportStatus("Choose a map point, or select an area or waterbody with a saved map pin before importing NOAA data.", true);
    return;
  }
  const { coordinates } = source;

  if (collectProbeTemperatureProfile().length && !confirm(translate("Replace the current probe temperature readings with the NOAA profile?"))) {
    setProbeProfileImportStatus("NOAA import cancelled.");
    return;
  }

  const originalLabel = button.textContent;
  button.disabled = true;
  button.setAttribute?.("aria-busy", "true");
  button.textContent = translate("Loading NOAA…");
  setProbeProfileImportStatus("Loading NOAA water-column profile…");
  try {
    const time = tripConditionsTime(ui.tripDraft || {});
    const conditions = await window.noaaGreatLakesApi?.fishingConditions({
      time,
      latitude: coordinates.latitude,
      longitude: coordinates.longitude
    });
    const profile = conditions?.temperatureProfile;
    if (!profile?.available) throw new Error("No saved NOAA profile for the trip date");
    const importedProfile = noaaProbeTemperatureProfileEntries(profile);
    if (!importedProfile.length) throw new Error("NOAA profile contains no usable readings");
    if (!probeProfileCoordinatesMatch(coordinates, probeProfileImportSource()?.coordinates)) {
      setProbeProfileImportStatus("The NOAA source location changed while data loaded. Import again for the new location.", true);
      return;
    }
    // NOAA provides readings at its own model depths. Replace the editable
    // depth list as well, so old blank manual rows do not remain in the grid.
    probeProfileDepthsFeet = importedProfile.map((entry) => Number(entry.depthFeet));
    if (ui.tripDraft) ui.tripDraft.probeTemperatureProfile = structuredClone(importedProfile);
    renderProbeTemperatureProfile(importedProfile, { exactDepths: true });
    markTripFormChanged();
    clearTripFormMessage();
    setProbeProfileImportStatus(translate("Imported {count} NOAA temperature readings at the model's exact depths.").replace("{count}", String(importedProfile.length)));
  } catch {
    setProbeProfileImportStatus("NOAA water-column data is unavailable for this location. Your current readings were not changed.", true);
  } finally {
    button.disabled = false;
    button.removeAttribute?.("aria-busy");
    button.textContent = originalLabel;
  }
}

export function renderProbeTemperatureProfile(profile = [], options = {}) {
  const grid = document.querySelector("#probeTemperatureGrid");
  if (!grid) return;
  const profileEntries = probeTemperatureProfileEntries(profile);
  const deepestSavedDepth = Math.max(...profileEntries.map((entry) => Number(entry.depthFeet)), 0);
  while (probeProfileDepthsFeet.at(-1) < deepestSavedDepth) {
    probeProfileDepthsFeet.push(probeProfileDepthsFeet.at(-1) + 10);
  }
  const temperaturesByDepth = new Map(profileEntries.map((entry) => [Number(entry.depthFeet), entry.temperature || ""]));
  const displayedDepths = options.exactDepths
    ? profileEntries.map((entry) => Number(entry.depthFeet))
    : probeProfileDisplayDepths(profileEntries);
  setHtml(grid, joinHtml(displayedDepths.map((depthFeet) => {
    const depthLabel = displayProbeDepth(depthFeet);
    const rawTemperature = String(temperaturesByDepth.get(depthFeet) ?? "").trim();
    const displayTemperature = displayProbeTemperatureInput(rawTemperature);
    return html`
      <label class="probe-temperature-cell">
        <span class="probe-temperature-depth">${depthLabel}</span>
        <input type="text" inputmode="decimal" data-probe-depth-feet="${depthFeet}" data-probe-temperature-raw="${rawTemperature}" data-probe-temperature-display="${displayTemperature}" value="${displayTemperature}" placeholder="—" aria-label="${translate("Probe temperature at {depth}").replace("{depth}", depthLabel)}" />
      </label>
    `;
  }), ""));
  renderProbeTemperatureProfileChart(profile);
}

export function collectProbeTemperatureProfile() {
  return [...document.querySelectorAll("#probeTemperatureGrid [data-probe-depth-feet]")]
    .map((input) => {
      const displayValue = input.dataset.probeTemperatureDisplay ?? "";
      const hasUnchangedDisplay = input.dataset.probeTemperatureDirty !== "true"
        && input.value === displayValue;
      return {
        depthFeet: Number(input.dataset.probeDepthFeet),
        temperature: hasUnchangedDisplay
          ? (input.dataset.probeTemperatureRaw ?? input.value.trim())
          : input.value.trim()
      };
    })
    .filter((entry) => entry.temperature);
}

export function addProbeProfileDepth() {
  const profile = collectProbeTemperatureProfile();
  probeProfileDepthsFeet.push(probeProfileDepthsFeet.at(-1) + 10);
  renderProbeTemperatureProfile(profile);
  const addedInput = document.querySelector(`#probeTemperatureGrid [data-probe-depth-feet="${probeProfileDepthsFeet.at(-1)}"]`);
  addedInput?.scrollIntoView({ behavior: "smooth", block: "center" });
  addedInput?.focus({ preventScroll: true });
  markTripFormChanged();
}

export function numericProbeTemperature(value) {
  const match = String(value ?? "").trim().match(/-?(?:\d+(?:\.\d+)?|\.\d+)(?:\s*([a-zA-Z°]+))?/);
  if (!match) return null;
  const number = Number(match[0].match(/-?(?:\d+(?:\.\d+)?|\.\d+)/)?.[0]);
  if (!Number.isFinite(number)) return null;
  const fromUnit = explicitMeasurementUnit(match[1]) || unitPreference("waterTemperature");
  return convertUnitValue(number, fromUnit, unitPreference("waterTemperature"));
}

export function probeCatchDepths(catches = []) {
  return probeCatchMarkers(catches, unitPreference("depth"));
}

export const probeCatchColors = ["#f0b35b", "#e879f9", "#60a5fa", "#f87171", "#a3e635", "#c084fc", "#2dd4bf", "#fb7185"];

export function probeCatchSpecies(entry) {
  return String(entry?.species || "").trim() || "Unknown species";
}

export function probeCatchColor(species, speciesList = []) {
  const value = String(species || "Unknown species");
  const knownIndex = speciesList.indexOf(value);
  if (knownIndex >= 0) return probeCatchColors[knownIndex % probeCatchColors.length];
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) - hash) + value.charCodeAt(index);
  return probeCatchColors[Math.abs(hash) % probeCatchColors.length];
}

export function probeTemperatureChartLegendItemsMarkup(catchDepths = [], missing = 0) {
  const species = [...new Set(catchDepths.map(probeCatchSpecies))];
  const keys = ["catch", "water"].flatMap(kind =>
    [...new Set(catchDepths.filter(entry => entry.kind === kind).map(probeCatchSpecies))].map(name =>
      html`<span><i class="probe-temperature-legend-dot" data-depth-kind="${kind}" style="--probe-catch-color: ${probeCatchColor(name, species)}" aria-hidden="true"></i>${name}${kind === "water" ? ` · ${translate("water depth only (FOW)")}` : ""}</span>`));
  return html`<span><i class="probe-temperature-legend-line" aria-hidden="true"></i>${translate("Temperature profile")}</span>${joinHtml(keys)}${missing ? html`<span>${missingProbeDepthNote(missing)}</span>` : ""}`;
}

export function probeTemperatureChartLegendMarkup(catchDepths = [], missing = 0) {
  return html`<div class="probe-temperature-chart-legend" aria-label="${translate("Chart legend")}">${probeTemperatureChartLegendItemsMarkup(catchDepths, missing)}</div>`;
}

export function probeTemperatureReadings(profile = []) {
  return probeTemperatureProfileEntries(profile)
    .map((entry) => ({
      depthFeet: Number(entry.depthFeet),
      temperature: String(entry.temperature ?? "").trim(),
      numericTemperature: numericProbeTemperature(entry.temperature)
    }))
    .filter((entry) => entry.temperature && Number.isFinite(entry.numericTemperature))
    .sort((a, b) => a.depthFeet - b.depthFeet);
}

export function probeChartScale(readings) {
  const values = readings.map((reading) => reading.numericTemperature);
  if (!values.length) return { min: 0, max: 100, step: 20, ticks: [0, 20, 40, 60, 80, 100] };
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const span = Math.max(10, maximum - minimum);
  const step = span <= 18 ? 5 : span <= 36 ? 10 : 20;
  const min = Math.floor((minimum - step) / step) * step;
  const max = Math.max(Math.ceil((maximum + step) / step) * step, min + step * 2);
  return {
    min,
    max,
    step,
    ticks: Array.from({ length: Math.round((max - min) / step) + 1 }, (_, index) => min + index * step)
  };
}

export function interpolatedProbeTemperature(readings, depthFeet) {
  if (!readings.length) return null;
  if (depthFeet <= readings[0].depthFeet) return readings[0].numericTemperature;
  if (depthFeet >= readings.at(-1).depthFeet) return readings.at(-1).numericTemperature;
  for (let index = 1; index < readings.length; index += 1) {
    const deeper = readings[index];
    if (depthFeet > deeper.depthFeet) continue;
    const shallower = readings[index - 1];
    const depthSpan = deeper.depthFeet - shallower.depthFeet;
    if (!depthSpan) return deeper.numericTemperature;
    const progress = (depthFeet - shallower.depthFeet) / depthSpan;
    return shallower.numericTemperature + ((deeper.numericTemperature - shallower.numericTemperature) * progress);
  }
  return readings.at(-1).numericTemperature;
}

export function probeTemperatureChartTooltipText(temperature, depthFeet) {
  return `Temperature: ${displayProbeTemperatureNumber(temperature)} ${unitSymbol("waterTemperature")} · Depth: ${displayProbeDepth(depthFeet)}`;
}

export function bindProbeTemperatureChartTooltip(chart) {
  if (!chart || chart.dataset.tooltipBound) return;
  chart.dataset.tooltipBound = "true";
  const hideTooltip = () => {
    const tooltip = chart.querySelector(".probe-temperature-chart-tooltip");
    if (tooltip) tooltip.hidden = true;
  };
  const positionTooltip = (tooltip, clientX, clientY) => {
    const chartRect = chart.getBoundingClientRect();
    tooltip.hidden = false;
    const maxLeft = Math.max(8, chartRect.width - tooltip.offsetWidth - 8);
    const maxTop = Math.max(8, chartRect.height - tooltip.offsetHeight - 8);
    tooltip.style.left = `${Math.max(8, Math.min(clientX - chartRect.left + 14, maxLeft))}px`;
    tooltip.style.top = `${Math.max(8, Math.min(clientY - chartRect.top + 14, maxTop))}px`;
  };
  const showPointTooltip = (target, clientX, clientY) => {
    const tooltip = chart.querySelector(".probe-temperature-chart-tooltip");
    if (!tooltip) return;
    tooltip.textContent = target.dataset.chartPoint === "catch"
      ? target.querySelector("title").textContent
      : probeTemperatureChartTooltipText(Number(target.dataset.chartTemperature), Number(target.dataset.chartDepth));
    positionTooltip(tooltip, clientX, clientY);
  };
  const showLineTooltip = (target, clientX, clientY) => {
    const tooltip = chart.querySelector(".probe-temperature-chart-tooltip");
    const svg = target.ownerSVGElement;
    if (!tooltip || !svg) return;
    const rect = svg.getBoundingClientRect();
    const viewBox = svg.viewBox.baseVal;
    const rawX = ((clientX - rect.left) / rect.width) * viewBox.width;
    const rawY = ((clientY - rect.top) / rect.height) * viewBox.height;
    const plotLeft = Number(svg.dataset.chartPlotLeft);
    const plotTop = Number(svg.dataset.chartPlotTop);
    const plotWidth = Number(svg.dataset.chartPlotWidth);
    const plotHeight = Number(svg.dataset.chartPlotHeight);
    const scaleMin = Number(svg.dataset.chartScaleMin);
    const scaleMax = Number(svg.dataset.chartScaleMax);
    const depthMax = Number(svg.dataset.chartDepthMax);
    const temperature = scaleMin + (Math.max(0, Math.min(1, (rawX - plotLeft) / plotWidth)) * (scaleMax - scaleMin));
    const depthFeet = Math.max(0, Math.min(depthMax, ((rawY - plotTop) / plotHeight) * depthMax));
    tooltip.textContent = probeTemperatureChartTooltipText(temperature, depthFeet);
    positionTooltip(tooltip, clientX, clientY);
  };
  chart.addEventListener("pointermove", (event) => {
    const target = event.target.closest?.("[data-chart-point], [data-chart-line]");
    if (!target) return;
    if (target.matches("[data-chart-point]")) showPointTooltip(target, event.clientX, event.clientY);
    else showLineTooltip(target, event.clientX, event.clientY);
  });
  chart.addEventListener("pointerout", (event) => {
    const target = event.target.closest?.("[data-chart-point], [data-chart-line]");
    const nextTarget = event.relatedTarget?.closest?.("[data-chart-point], [data-chart-line]");
    if (target && target !== nextTarget) hideTooltip();
  });
  chart.addEventListener("focusin", (event) => {
    const target = event.target.closest?.("[data-chart-point]");
    if (!target) return;
    const rect = target.getBoundingClientRect();
    showPointTooltip(target, rect.left + (rect.width / 2), rect.top + (rect.height / 2));
  });
  chart.addEventListener("focusout", (event) => {
    if (!event.relatedTarget || !chart.contains(event.relatedTarget)) hideTooltip();
  });
  chart.addEventListener("pointerleave", hideTooltip);
}

export function renderProbeTemperatureProfileChartMarkup(readings, options = {}) {
  const width = 620;
  const plot = { left: 58, right: 20, top: 34, bottom: 38 };
  const catchDepths = (Array.isArray(options.catchDepths) ? options.catchDepths : [])
    .filter((entry) => Number.isFinite(Number(entry?.depthFeet)));
  const deepestDepth = Math.max(readings.at(-1).depthFeet, ...catchDepths.map((entry) => Number(entry.depthFeet)), 10);
  // Keep the depth axis focused on the populated profile. Catch markers still
  // extend the range when a catch is deeper than the last temperature reading.
  const depthMax = Math.max(20, Math.ceil(deepestDepth / 20) * 20);
  // The editor is allowed to grow with a deeper profile so closely spaced
  // depth readings remain legible. The compact trip-report chart keeps its
  // fixed footprint.
  const height = options.compact
    ? 330
    : Math.max(360, plot.top + plot.bottom + ((depthMax / 20) * 36));
  const hasWaterOnly = catchDepths.some(entry => entry.kind === "water");
  const plotRight = width - plot.right - (hasWaterOnly ? 56 : 0);
  const plotWidth = plotRight - plot.left;
  const waterX = (plotRight + width - plot.right) / 2;
  const plotHeight = height - plot.top - plot.bottom;
  const scale = probeChartScale(readings);
  const x = (temperature) => plot.left + ((temperature - scale.min) / (scale.max - scale.min)) * plotWidth;
  const y = (depthFeet) => plot.top + (depthFeet / depthMax) * plotHeight;
  const points = readings.map((reading) => `${x(reading.numericTemperature).toFixed(2)},${y(reading.depthFeet).toFixed(2)}`).join(" ");
  const areaPoints = `${plot.left},${y(readings[0].depthFeet).toFixed(2)} ${points} ${plot.left},${y(readings.at(-1).depthFeet).toFixed(2)}`;
  const horizontalGrid = joinHtml(Array.from({ length: Math.floor(depthMax / 20) + 1 }, (_, index) => index * 20)
    .map((depth) => html`<line x1="${plot.left}" y1="${y(depth).toFixed(2)}" x2="${width - plot.right}" y2="${y(depth).toFixed(2)}" />`), "");
  const verticalGrid = joinHtml(scale.ticks.map((tick) => html`<line x1="${x(tick).toFixed(2)}" y1="${plot.top}" x2="${x(tick).toFixed(2)}" y2="${height - plot.bottom}" />`), "");
  const xLabels = joinHtml(scale.ticks.map((tick) => html`<text x="${x(tick).toFixed(2)}" y="18" text-anchor="middle">${String(tick)}</text>`), "");
  const yLabels = joinHtml(Array.from({ length: Math.floor(depthMax / 20) + 1 }, (_, index) => index * 20)
    .map((depth) => html`<text x="${plot.left - 12}" y="${(y(depth) + 4).toFixed(2)}" text-anchor="end">${displayProbeDepthValue(depth)}</text>`), "");
  const dots = joinHtml(readings.map((reading) => html`
    <circle class="probe-temperature-point" data-chart-point="profile" data-chart-temperature="${reading.numericTemperature}" data-chart-depth="${reading.depthFeet}" cx="${x(reading.numericTemperature).toFixed(2)}" cy="${y(reading.depthFeet).toFixed(2)}" r="5" tabindex="0">
      <title>${`${displayProbeDepth(reading.depthFeet)}: ${displayProbeTemperatureMeasurement(reading.temperature)}`}</title>
    </circle>
  `), "");
  const speciesList = [...new Set(catchDepths.map(probeCatchSpecies))];
  const catchMarkers = joinHtml(catchDepths.map(entry => {
    const { depthFeet, kind } = entry;
    const waterOnly = kind === "water";
    const temperature = waterOnly ? null : interpolatedProbeTemperature(readings, depthFeet);
    const withinProfile = !waterOnly && depthFeet >= readings[0].depthFeet && depthFeet <= readings.at(-1).depthFeet;
    const species = probeCatchSpecies(entry);
    const label = waterOnly ? `${species} · Water depth: ${displayProbeDepth(depthFeet)}; fish depth unknown`
      : `${species} caught at ${displayProbeDepth(depthFeet)}; ${withinProfile ? `profile temperature approximately ${displayProbeTemperatureNumber(temperature)} ${unitSymbol("waterTemperature")}` : "outside temperature readings"}`;
    const markerX = waterOnly ? probeMarkerX(entry, waterX, plotRight + 10, width - plot.right - 6)
      : probeMarkerX(entry, x(temperature), plot.left + 6, plotRight - 6);
    const color = probeCatchColor(species, speciesList);
    const catchDetailsAttributes = options.catchDetails && Number.isInteger(entry.catchIndex)
      ? html`data-summary-catch-index="${entry.catchIndex}" data-summary-catch-type="catch" role="button" aria-label="${translate("Open details: {details}").replace("{details}", label)}"`
      : "";
    return html`${!waterOnly && entry.peers > 1 ? html`<line class="probe-catch-depth-connector" x1="${x(temperature).toFixed(2)}" y1="${y(depthFeet).toFixed(2)}" x2="${markerX.toFixed(2)}" y2="${y(depthFeet).toFixed(2)}" style="--probe-catch-color: ${color}" aria-hidden="true" />` : ""}
      <circle class="probe-catch-depth-marker" data-chart-point="catch" data-depth-kind="${kind}" ${withinProfile ? html`data-chart-temperature="${temperature}"` : ""} data-chart-depth="${depthFeet}" ${catchDetailsAttributes} cx="${markerX.toFixed(2)}" cy="${y(depthFeet).toFixed(2)}" r="6" tabindex="0" style="--probe-catch-color: ${color}"><title>${label}</title></circle>`;
  }), "");
  const axisUnit = unitSymbol("waterTemperature");
  const depthUnit = unitSymbol("depth");
  const titleId = `${options.idPrefix || "probeTemperatureChart"}Title`;
  const descriptionId = `${options.idPrefix || "probeTemperatureChart"}Description`;
  const catchDescription = `${catchDepths.length ? ` ${translate("{count} catch markers.").replace("{count}", String(catchDepths.length))}` : ""}${hasWaterOnly ? ` ${translate("Hollow markers in the FOW column show water depth only, not fish depth or temperature.")}` : ""}`;
  return html`
    <svg class="probe-temperature-chart-svg" viewBox="0 0 ${width} ${height}" data-chart-scale-min="${scale.min}" data-chart-scale-max="${scale.max}" data-chart-depth-max="${depthMax}" data-chart-plot-left="${plot.left}" data-chart-plot-top="${plot.top}" data-chart-plot-width="${plotWidth}" data-chart-plot-height="${plotHeight}" role="${options.catchDetails ? "group" : "img"}" aria-labelledby="${titleId} ${descriptionId}">
      <title id="${titleId}">${translate("Probe temperature profile")}</title>
      <desc id="${descriptionId}">${translate("Water temperature in {temperatureUnit} plotted against depth in {depthUnit}; depth increases downward.{details}").replace("{temperatureUnit}", axisUnit).replace("{depthUnit}", depthUnit).replace("{details}", catchDescription)}</desc>
      <g class="probe-temperature-grid-lines">${horizontalGrid}${verticalGrid}</g>
      <line class="probe-temperature-axis" x1="${plot.left}" y1="${plot.top}" x2="${plotRight}" y2="${plot.top}" />
      <g class="probe-temperature-axis-labels">${xLabels}${yLabels}</g>
      ${hasWaterOnly ? html`<text class="probe-temperature-axis-title" x="${waterX}" y="18" text-anchor="middle">FOW</text>` : ""}
      <text class="probe-temperature-axis-title" x="${plot.left + plotWidth / 2}" y="${height - 7}" text-anchor="middle">${translate("Temperature ({unit})").replace("{unit}", axisUnit)}</text>
      <text class="probe-temperature-axis-title" transform="translate(14 ${height / 2}) rotate(-90)" text-anchor="middle">${translate("Depth ({unit})").replace("{unit}", depthUnit)}</text>
      ${readings.length > 1 ? html`<polygon class="probe-temperature-area" points="${areaPoints}" />` : ""}
      ${readings.length > 1 ? html`<polyline class="probe-temperature-line" data-chart-line="true" points="${points}" />` : ""}
      <g class="probe-temperature-points">${dots}</g>
      <g class="probe-catch-depth-points" aria-label="${translate("Landed catches")}">${catchMarkers}</g>
    </svg>
  `;
}

export function renderProbeTemperatureProfileChart(profile = []) {
  const chart = document.querySelector("#probeTemperatureChart");
  if (!chart) return;
  bindProbeTemperatureChartTooltip(chart);
  const readings = probeTemperatureReadings(profile);
  const catches = ui.tripDraft?.catches || [];
  const catchDepths = probeCatchDepths(catches);
  const legend = document.querySelector("#probeTemperatureChartLegend");
  if (legend) setHtml(legend, readings.length ? probeTemperatureChartLegendItemsMarkup(catchDepths, catches.length - catchDepths.length) : html``);
  const summary = document.querySelector("#probeTemperatureChartSummary");
  if (summary) {
    summary.textContent = readings.length
      ? translate(readings.length === 1
        ? "Profile has one reading, from {start} to {end}. {markers} catch markers."
        : "Profile has {count} readings, from {start} to {end}. {markers} catch markers.")
        .replace("{count}", String(readings.length))
        .replace("{start}", displayProbeDepth(readings[0].depthFeet))
        .replace("{end}", displayProbeDepth(readings.at(-1).depthFeet))
        .replace("{markers}", String(catchDepths.length))
      : translate("Add probe temperatures to see the profile chart.");
  }
  if (!readings.length) {
    setHtml(chart, html`
      <div class="probe-temperature-chart-empty">
        <span>${translate("Add at least two readings to see the temperature line.")}</span>
      </div>
    `);
    return;
  }
  setHtml(chart, html`${renderProbeTemperatureProfileChartMarkup(readings, { catchDepths })}<div class="probe-temperature-chart-tooltip" role="status" aria-live="polite" hidden></div>`);
}

export function setTripIntent(value) {
  const normalized = value === "experimental" ? "experimental" : "serious";
  const input = document.querySelector(`input[name="tripIntent"][value="${normalized}"]`);
  if (input) input.checked = true;
}

export function tripRatingValue(trip) {
  if (trip?.tripRating === null || trip?.tripRating === undefined || trip?.tripRating === "") return 1;
  const value = Number(trip.tripRating);
  if (!Number.isFinite(value)) return 1;
  if (value <= 1) return 1;
  return Math.min(4, Math.max(1, Math.round(value)));
}

export function setTripRating(value) {
  els.tripRating.value = String(tripRatingValue({ tripRating: value }));
  updateTripRatingLabel();
}

export function updateTripRatingLabel() {
  els.tripRatingLabel.textContent = translate(tripRatingLabel(tripRatingValue({ tripRating: els.tripRating.value })));
}

export function tripRatingLabel(value) {
  const rating = tripRatingValue({ tripRating: value });
  return ["Bad", "Mediocre", "Good", "Outstanding"][rating - 1];
}

export function tripRatingClass(value) {
  return tripRatingLabel(value).toLowerCase().replaceAll(" ", "-");
}

export function mergePeople(...personLists) {
  const peopleById = new Map();
  const idsByName = new Map();
  personLists.flat().forEach((person) => {
    const name = person?.name?.trim();
    if (!person?.id || !name) return;
    const normalizedName = name.toLowerCase();
    const existingId = idsByName.get(normalizedName);
    if (existingId) {
      peopleById.set(existingId, { ...(peopleById.get(existingId) || {}), ...person, id: existingId, name });
      return;
    }
    peopleById.set(person.id, { ...(peopleById.get(person.id) || {}), ...person, id: person.id, name });
    idsByName.set(normalizedName, person.id);
  });
  return [...peopleById.values()].filter((person) => person.name);
}

export function tripIntent(trip) {
  return trip?.intent === "experimental" ? "experimental" : "serious";
}

export function intentLabel(value) {
  return value === "experimental" ? "Experimental" : "Serious";
}

export function addPersonRow(person = {}, { focusSelect = false } = {}) {
  const template = document.querySelector("#personRowTemplate");
  const node = template.content.firstElementChild.cloneNode(true);
  node.dataset.personId = person.id || createId();
  node.dataset.rowId = node.dataset.personId;
  if (ui.tripDraft && !ui.tripDraftHydrating && !ui.tripDraft.people.some((item) => item.id === node.dataset.personId)) {
    ui.tripDraft.people.push({ id: node.dataset.personId, name: person.name || "", ...(person.photo ? { photo: person.photo } : {}) });
  }
  node.querySelector(".person-name").value = person.name || "";
  const savedPerson = state.people.find((item) => item.id === node.dataset.personId);
  setPersonPhotoForRow(node, savedPerson?.photo || person.photo || null);
  renderPersonFields(node, savedPerson || person);
  els.personRows.append(node);
  applyTripDraftBindings(node);
  populatePersonSelects();
  if (focusSelect) node.dataset.focusPersonSelect = "true";
}

export function renderPersonFields(row, person) {
  row.querySelector(".record-inputs")?.remove();
  const content = customInputs("people", person || {});
  if (content) insertHtml(row, "beforeend", content);
}

export function setPersonPhotoForRow(row, photo) {
  row.__personPhoto = photo || null;
  const preview = row.querySelector(".person-photo-preview");
  const source = previewImage(photo);
  if (source) {
    preview.src = source;
    preview.classList.remove("hidden");
  } else {
    preview.removeAttribute("src");
    preview.classList.add("hidden");
  }
  const button = row.querySelector(".person-photo-button");
  if (button) button.textContent = source ? "Change photo" : "Add photo";
}

export function collectPeople() {
  return [...els.personRows.querySelectorAll(".person-row")]
    .map((row) => personFromRow(row))
    .filter((person) => person.name);
}

export function personFromRow(row) {
  const select = row.querySelector(".person-select");
  const input = row.querySelector(".person-name");
  const selected = select?.value || "";
  if (selected && selected !== "__new__") {
    const existing = state.people.find((person) => person.id === selected)
      || collectNewPeople({ excludeRow: row }).find((person) => person.id === selected);
    return {
      ...existing,
      id: existing?.id || row.dataset.personId || selected,
      name: existing?.name || select.selectedOptions[0]?.textContent?.trim() || "",
      ...(row.__personPhoto ? { photo: row.__personPhoto } : {})
    };
  }
  return {
    id: row.dataset.personId || createId(),
    name: input?.value.trim() || "",
    ...(row.__personPhoto ? { photo: row.__personPhoto } : {})
  };
}

export function collectNewPeople({ excludeRow = null } = {}) {
  return [...els.personRows.querySelectorAll(".person-row")]
    .filter((row) => row !== excludeRow)
    .map((row) => {
      const select = row.querySelector(".person-select");
      const input = row.querySelector(".person-name");
      if (select?.value !== "__new__") return null;
      const name = input?.value.trim();
      return name ? { id: row.dataset.personId || createId(), name, ...(row.__personPhoto ? { photo: row.__personPhoto } : {}) } : null;
    })
    .filter(Boolean);
}

export function syncPersonRowIds() {
  els.personRows.querySelectorAll(".person-row").forEach((row) => {
    const person = personFromRow(row);
    const name = person.name.trim().toLowerCase();
    const existingPerson = state.people.find((person) => person.name?.trim().toLowerCase() === name);
    if (existingPerson) row.dataset.personId = existingPerson.id;
  });
}

export function currentPeople() {
  syncPersonRowIds();
  return mergePeople(state.people, collectPeople());
}

export function populatePersonSelect(select, selectedId = "", { autoAssign = true } = {}) {
  syncPersonRowIds();
  const people = mergePeople(collectPeople());
  const assignedPersonId = selectedId
    ? (people.some((person) => person.id === selectedId) ? selectedId : "")
    : (autoAssign && people.length === 1 ? people[0].id : "");
  setHtml(select, joinHtml([
    html`<option value="">${translate("Select person")}</option>`,
    ...people.map((person) => html`<option value="${person.id}">${person.name}</option>`)
  ]));
  select.value = assignedPersonId;
  return assignedPersonId;
}

export function syncFishPersonSelect(row) {
  const collection = row.classList.contains("lost-fish-row") ? "lostFish" : "catches";
  const id = row.dataset.catchId;
  const record = findDraftRecord(collection, id);
  const selectedId = record?.personId || "";
  // Only default missing assignments when adding fish or editing the roster.
  const autoAssign = !ui.tripDraftHydrating && !record?.detailsUnknown;
  const personId = populatePersonSelect(row.querySelector(".catch-person"), selectedId, { autoAssign });
  if (record && personId !== selectedId) updateTripRow(collection, id, { personId });
}

export function populatePersonSelects() {
  populateDatalist(els.personOptions, currentPeople().map((person) => person.name).filter(Boolean));
  populatePersonRowSelects();
  els.tripForm.querySelectorAll(".catch-row").forEach(syncFishPersonSelect);
}

export function populatePersonRowSelects() {
  const allPeople = currentPeople();
  els.personRows.querySelectorAll(".person-row").forEach((row) => {
    const select = row.querySelector(".person-select");
    const input = row.querySelector(".person-name");
    const isAddingNew = select.value === "__new__";
    const customName = input.value.trim();
    const selectedId = row.dataset.personId || "";
    const hasExistingSelection = allPeople.some((person) => person.id === selectedId);
    const addingNew = isAddingNew || (!hasExistingSelection && customName);
    setHtml(select, joinHtml([
      html`<option value="">${translate("Select person")}</option>`,
      ...allPeople.map((person) => (
        html`<option value="${person.id}" ${person.id === selectedId ? "selected" : ""}>${person.name}</option>`
      )),
      html`<option value="__new__" ${addingNew ? "selected" : ""}>${translate("Add new person...")}</option>`
    ]));
    input.classList.toggle("hidden", select.value !== "__new__");
  });
}
import { refreshTimeDisplay } from "./time-picker.js";
