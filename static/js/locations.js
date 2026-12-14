import { html, joinHtml, setHtml } from "./html.js";
import { L } from "./vendor.js";
import { createId } from "./app-defaults.js";
import { state, ui } from "./app-state.js";
import { findLaunchByIdOrName, slugId } from "./app-normalization.js";
import { deleteLaunch, deleteLocation, reorderLocations, saveLocation, updateSettings } from "./actions.js";
import { els } from "./app-elements.js";
import { isUsableCoordinates } from "./app-media.js";
import { refreshTripWaterConditions, scheduleTripWeatherPreview } from "./location-weather.js";
import { renderFilters } from "./dashboard.js";
import { firstCatchCoordinates, fishCoordinatesFromRow, isCatchMetadataLocked } from "./photos.js";
import { refreshCatchSpotSelect, syncLastTripSetupImportButton, updateRowSummary } from "./trip-rows.js";
import { renderLiveTrollingSpread } from "./trolling-spread.js";
import { addSeamlessTileLayer, seamlessMapOptions } from "./maps.js";
import { bindDialogFields, draftRecordForRow, updateTripField, updateTripRow } from "./draft-binding.js";
import { markTripFormChanged, refreshTripEnvironmentalConditions } from "./trip-editor.js";
import { checkGreatLakesHomePort, greatLakeNameAt, isPointInsideGreatLake } from "./great-lakes-boundaries.js";
import { waterbodyTypes } from "./waterbody-types.js";
import { translate } from "./language.js";


export const LOCATION_FOCUS_ZOOM = 15;
let homePortSavePending = false;
let locationManagerResizeObserver = null;
let locationManagerLastWidth = -1;
let locationManagerSpanFrame = 0;
let locationManagerResizeListenerBound = false;
const GREAT_LAKE_NAME_CANDIDATES = ["Lake Superior", "Lake Michigan", "Lake Huron", "Lake Erie", "Lake Ontario"];

function isGreatLakeNameCandidate(value) {
  const name = String(value || "").trim().toLowerCase();
  return !name || GREAT_LAKE_NAME_CANDIDATES.some(lake => lake.toLowerCase().startsWith(name));
}

export function autofillWaterbodyTypeFromName(value) {
  if (ui.activeLocationPickerMode === "launch" || ui.locationWaterbodyTypeTouched) return;
  const matches = String(value || "").match(/\b(lake|pond|river)\b/gi);
  const inferredType = matches?.[matches.length - 1]?.toLowerCase();
  const typeSelect = document.querySelector("#locationWaterbodyType");
  if (inferredType && typeSelect) typeSelect.value = inferredType;
}

function updateLocationManagerCardSpans() {
  const list = els.locationManagerList;
  if (!list) return;
  const cards = [...list.querySelectorAll(".location-manager-card")];
  list.classList.toggle("has-location-cards", cards.length > 0);

  const styles = getComputedStyle(list);
  const rowHeight = Number.parseFloat(styles.gridAutoRows);
  const rowGap = Number.parseFloat(styles.rowGap) || 0;
  if (!Number.isFinite(rowHeight) || rowHeight <= 0) {
    cards.forEach((card) => card.style.removeProperty("grid-row-end"));
    return;
  }

  const rowStride = rowHeight + rowGap;
  cards.forEach((card) => {
    const height = card.getBoundingClientRect().height;
    const span = Math.max(1, Math.ceil((height + rowGap) / rowStride));
    card.style.gridRowEnd = `span ${span}`;
  });
}

function scheduleLocationManagerCardSpans() {
  if (locationManagerSpanFrame) return;
  locationManagerSpanFrame = requestAnimationFrame(() => {
    locationManagerSpanFrame = 0;
    updateLocationManagerCardSpans();
  });
}

function observeLocationManagerCardSizes() {
  const list = els.locationManagerList;
  if (!list) return;

  const cards = [...list.querySelectorAll(".location-manager-card")];
  if (typeof ResizeObserver === "function") {
    locationManagerResizeObserver ??= new ResizeObserver((entries) => {
      let shouldMeasure = false;
      entries.forEach((entry) => {
        if (entry.target === list) {
          const width = entry.contentRect.width;
          if (Math.abs(width - locationManagerLastWidth) > 0.5) {
            locationManagerLastWidth = width;
            shouldMeasure = true;
          }
        } else {
          shouldMeasure = true;
        }
      });
      if (shouldMeasure) scheduleLocationManagerCardSpans();
    });
    locationManagerResizeObserver.disconnect();
    locationManagerLastWidth = list.getBoundingClientRect().width;
    locationManagerResizeObserver.observe(list);
    cards.forEach((card) => locationManagerResizeObserver.observe(card));
  } else if (!locationManagerResizeListenerBound) {
    window.addEventListener("resize", scheduleLocationManagerCardSpans);
    locationManagerResizeListenerBound = true;
  }
  updateLocationManagerCardSpans();
}

export function coordinateText(coordinates) {
  if (!isUsableCoordinates(coordinates)) return "";
  return `${Number(coordinates.latitude).toFixed(5)}, ${Number(coordinates.longitude).toFixed(5)}`;
}

export function populateLocationSelect(selectedId = els.tripLocation?.value || "") {
  if (!els.tripLocation) return;
  const selectedLocation = state.locations.find((location) => location.id === selectedId)
    || state.locations.find((location) => location.name === selectedId);
  setHtml(els.tripLocation, html`<option value="">${translate("Select location")}</option>${joinHtml(state.locations.map((location) => (
    html`<option value="${location.id}" ${location.id === selectedLocation?.id ? "selected" : ""}>${location.name}</option>`
  )), "")}`);
  populateLaunchSelect(els.tripLaunch?.value || "");
  updateLocationControls();
}

export function populateLaunchSelect(selectedId = "") {
  if (!els.tripLaunch) return;
  const location = state.locations.find((item) => item.id === els.tripLocation.value);
  const selectedLaunch = findLaunchByIdOrName(location, selectedId, selectedId);
  const launches = location?.launches || [];
  setHtml(els.tripLaunch, html`<option value="">${translate("No area selected")}</option>${joinHtml(launches.map((launch) => (
    html`<option value="${launch.id}" ${launch.id === selectedLaunch?.id ? "selected" : ""}>${launch.name}</option>`
  )), "")}`);
  updateLocationControls();
}

export function updateLocationControls() {
  const location = state.locations.find((item) => item.id === els.tripLocation?.value);
  if (els.addLaunchButton) els.addLaunchButton.disabled = !location;
  els.tripDialog?.classList.toggle("is-river-trip", location?.waterbodyType === "river");
  scheduleTripWeatherPreview();
}

export let draggedLocationManagerId = "";

export async function saveLocationOrderFromManager() {
  const orderedIds = [...els.locationManagerList.querySelectorAll("[data-managed-location-id]")]
    .map((card) => card.dataset.managedLocationId);
  if (!orderedIds.length) return;
  await reorderLocations(orderedIds);
  populateLocationSelect();
}

export function handleLocationManagerDragStart(event) {
  if (!event.target.closest(".location-manager-heading")) {
    event.preventDefault();
    return;
  }
  const card = event.target.closest("[data-managed-location-id]");
  if (!card || els.locationManagerSearch?.value) return;
  draggedLocationManagerId = card.dataset.managedLocationId;
  card.classList.add("is-dragging");
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", draggedLocationManagerId);
}

export function handleLocationManagerDragOver(event) {
  const card = event.target.closest("[data-managed-location-id]");
  if (!card || !draggedLocationManagerId || card.dataset.managedLocationId === draggedLocationManagerId) return;
  event.preventDefault();
  const dragged = els.locationManagerList.querySelector(`[data-managed-location-id="${CSS.escape(draggedLocationManagerId)}"]`);
  if (!dragged) return;
  const rect = card.getBoundingClientRect();
  const after = event.clientY > rect.top + rect.height / 2;
  card[after ? "after" : "before"](dragged);
}

export async function handleLocationManagerDrop(event) {
  if (!draggedLocationManagerId) return;
  event.preventDefault();
  const dragged = els.locationManagerList.querySelector(".is-dragging");
  dragged?.classList.remove("is-dragging");
  draggedLocationManagerId = "";
  await saveLocationOrderFromManager().catch((error) => {
    console.error("Could not reorder waterbodies.", error);
  });
}

export function handleLocationManagerDragEnd() {
  els.locationManagerList?.querySelector(".is-dragging")?.classList.remove("is-dragging");
  draggedLocationManagerId = "";
}

export function renderLocationManager(homePort = state.settings?.homePort) {
  if (!els.locationManagerList) return;
  if (!state.locations.length) {
    setHtml(els.locationManagerList, html`
      <div class="empty-state compact-empty">
        <p><strong>${translate("No waterbodies yet")}</strong></p>
        <p>${translate("Add one to pick it quickly when recording a trip.")}</p>
      </div>
    `);
    observeLocationManagerCardSizes();
    return;
  }
  const query = String(els.locationManagerSearch?.value || "").trim().toLowerCase();
  const locations = query
    ? state.locations.filter((location) => [
      location.name,
      ...(location.launches || []).map((launch) => launch.name)
    ].some((value) => String(value || "").toLowerCase().includes(query)))
    : state.locations;
  if (!locations.length) {
    setHtml(els.locationManagerList, html`<div class="empty-state compact-empty"><p>${translate("No waterbodies match that search.")}</p></div>`);
    observeLocationManagerCardSizes();
    return;
  }
  setHtml(els.locationManagerList, joinHtml(locations.map((location) => {
    const launches = location.launches || [];
    return html`
    <article class="location-manager-card" data-managed-location-id="${location.id}" draggable="true">
      <div class="location-manager-heading">
        <div class="location-manager-title-row">
          <div>
            <strong>${location.name}</strong>
            <span>${[translate(waterbodyTypes[location.waterbodyType]), translate("{count} {areas}").replace("{count}", String(launches.length)).replace("{areas}", translate(launches.length === 1 ? "area" : "areas"))].filter(Boolean).join(" · ")}</span>
          </div>
        </div>
        <div class="location-manager-actions">
          <button class="location-manager-action" type="button" data-edit-managed-location="${location.id}">${translate("Edit")}</button>
        </div>
      </div>
      <div class="location-manager-content">
      ${launches.length ? html`
        <div class="location-manager-launches">
          ${joinHtml(launches.map((launch) => {
            const isHomePort = homePort?.locationId === location.id && homePort?.launchId === launch.id;
            return html`
              <div class="location-manager-launch-row">
                <span>${launch.name}</span>
                <div class="location-manager-row-actions">
                  <button class="location-manager-action" type="button" data-location-id="${location.id}" data-home-launch="${launch.id}" ${homePortSavePending ? "disabled" : ""}>${translate(isHomePort ? "Clear Home Port" : "Set as Home Port")}</button>
                  <button class="location-manager-action" type="button" data-location-id="${location.id}" data-edit-managed-launch="${launch.id}">${translate("Edit")}</button>
                </div>
              </div>
            `;
          }), "")}
        </div>
      ` : html`<p class="location-manager-empty">${translate("No areas yet.")}</p>`}
        <button class="button secondary location-manager-add-launch" type="button" data-add-managed-launch="${location.id}">${translate("Add area")}</button>
      </div>
    </article>
  `;
  }), ""));
  observeLocationManagerCardSizes();
}

export async function toggleHomeLaunch(locationId, launchId) {
  if (homePortSavePending) return;
  const location = state.locations.find(item => item.id === locationId);
  const launch = location?.launches?.find(item => item.id === launchId);
  if (!launch) return;
  const selected = state.settings?.homePort?.locationId === locationId && state.settings?.homePort?.launchId === launchId;
  if (!selected && !checkGreatLakesHomePort(launch.coordinates)) {
    alert(translate("The Home Port must be on a Great Lake at least 1 km offshore."));
    return;
  }
  const nextHomePort = selected ? null : { locationId, launchId };
  homePortSavePending = true;
  renderLocationManager(nextHomePort);
  try {
    await updateSettings(settings => {
      if (nextHomePort) settings.homePort = nextHomePort;
      else delete settings.homePort;
    });
  } catch (error) {
    homePortSavePending = false;
    renderLocationManager();
    throw error;
  }
  homePortSavePending = false;
  renderLocationManager();
}

export function locationFormCoordinates() {
  const coordinates = {
    latitude: Number(els.locationLatitude.value),
    longitude: Number(els.locationLongitude.value)
  };
  return isUsableCoordinates(coordinates) ? coordinates : null;
}

function locationCoordinatesKey(coordinates) {
  return isUsableCoordinates(coordinates)
    ? `${Number(coordinates.latitude).toFixed(6)},${Number(coordinates.longitude).toFixed(6)}`
    : "";
}

export function setLocationFormCoordinates(coordinates, options = {}) {
  els.locationLatitude.value = coordinates?.latitude ?? "";
  els.locationLongitude.value = coordinates?.longitude ?? "";
  if (ui.activeLocationPickerMode !== "launch" && isUsableCoordinates(coordinates)) {
    const detectedLake = greatLakeNameAt(coordinates);
    if (detectedLake) {
      if (!ui.locationWaterbodyTypeTouched) {
        document.querySelector("#locationWaterbodyType").value = "lake";
      }
      if (!ui.activeLocationPickerLocationId && isGreatLakeNameCandidate(els.locationName.value)) {
        els.locationName.value = detectedLake;
      }
    }
  }
  if (ui.activeLocationPickerMode !== "launch" && !ui.locationGreatLakesOverrideTouched) {
    if (locationCoordinatesKey(coordinates) !== ui.locationGreatLakesInitialCoordinatesKey) {
      ui.locationGreatLakesSavedOverride = undefined;
    }
    els.locationGreatLakes.checked = typeof ui.locationGreatLakesSavedOverride === "boolean"
      ? ui.locationGreatLakesSavedOverride
      : isPointInsideGreatLake(coordinates);
  }
  if (!window.L || !ui.locationPickerMap || !isUsableCoordinates(coordinates)) return;
  const point = [coordinates.latitude, coordinates.longitude];
  if (!ui.locationPickerMarker) {
    ui.locationPickerMarker = L.marker(point, { draggable: true }).addTo(ui.locationPickerMap);
    ui.locationPickerMarker.on("dragend", () => {
      const latLng = ui.locationPickerMarker.getLatLng();
      setLocationFormCoordinates({ latitude: latLng.lat, longitude: latLng.lng }, { preserveMapView: true });
    });
  } else {
    ui.locationPickerMarker.setLatLng(point);
  }
  if (!options.preserveMapView) ui.locationPickerMap.setView(point, Math.max(ui.locationPickerMap.getZoom(), LOCATION_FOCUS_ZOOM));
}

export function ensureLocationPickerMap(coordinates) {
  if (!window.L || !els.locationPickerMap) return;
  if (!ui.locationPickerMap) {
    ui.locationPickerMap = L.map(els.locationPickerMap, seamlessMapOptions());
    addSeamlessTileLayer(ui.locationPickerMap);
    ui.locationPickerMap.on("click", (event) => {
      setLocationFormCoordinates({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    });
  }
  const center = isUsableCoordinates(coordinates) ? [coordinates.latitude, coordinates.longitude] : [43.7, -79.4];
  ui.locationPickerMap.setView(center, isUsableCoordinates(coordinates) ? LOCATION_FOCUS_ZOOM : 7);
  setTimeout(() => ui.locationPickerMap.invalidateSize(), 50);
  if (isUsableCoordinates(coordinates)) setLocationFormCoordinates(coordinates);
  else if (ui.locationPickerMarker) {
    ui.locationPickerMarker.remove();
    ui.locationPickerMarker = null;
  }
}

export function selectedTripLocationCoordinates() {
  const location = state.locations.find((item) => item.id === els.tripLocation?.value);
  const launch = findLaunchByIdOrName(location, els.tripLaunch?.value, "");
  if (isUsableCoordinates(launch?.coordinates)) return launch.coordinates;
  if (isUsableCoordinates(location?.coordinates)) return location.coordinates;
  return null;
}

export function tripLocationCoordinates(trip = {}) {
  const location = state.locations.find((item) => item.id === trip.locationId || item.name === trip.location);
  const launch = findLaunchByIdOrName(location, trip.launchId, trip.launch);
  if (isUsableCoordinates(launch?.coordinates)) return launch.coordinates;
  if (isUsableCoordinates(location?.coordinates)) return location.coordinates;
  return null;
}

export function catchLocationFromRow(row) {
  const coordinates = {
    latitude: Number(row.querySelector(".catch-latitude")?.value),
    longitude: Number(row.querySelector(".catch-longitude")?.value),
    manual: true
  };
  return isUsableCoordinates(coordinates) ? coordinates : null;
}

export function setCatchLocationForRow(row, coordinates) {
  if (!row) return;
  const latitudeInput = row.querySelector(".catch-latitude");
  const longitudeInput = row.querySelector(".catch-longitude");
  if (isUsableCoordinates(coordinates)) {
    latitudeInput.value = coordinates.latitude;
    longitudeInput.value = coordinates.longitude;
    const draft = draftRecordForRow(row);
    if (draft) draft.manualCoordinates = { latitude: coordinates.latitude, longitude: coordinates.longitude, manual: true };
  } else {
    latitudeInput.value = "";
    longitudeInput.value = "";
    const draft = draftRecordForRow(row);
    if (draft) draft.manualCoordinates = null;
  }
  updateCatchLocationSummary(row);
  updateRowSummary(row);
  renderLiveTrollingSpread();
  row.dispatchEvent?.(new Event("fishingconditionschange", { bubbles: true }));
}

export function flashAutoFilledField(target) {
  if (!target) return;
  target.classList.remove("auto-fill-flash");
  void target.offsetWidth;
  target.classList.add("auto-fill-flash");
  setTimeout(() => target.classList.remove("auto-fill-flash"), 1400);
}

export function catchDepthFieldsFromPayload(payload = {}) {
  return {
    depth_m: payload.depth_m ?? null,
    depth_ft: payload.depth_ft ?? null,
    lake_name: payload.lake_name ?? null,
    depth_source: payload.depth_source ?? null
  };
}

export async function updateCatchFowFromLocation(row, options = {}) {
  if (!row) return;
  if (isCatchMetadataLocked(row, "fow") && !options.ignoreMetadataLock) return;
  const coordinates = fishCoordinatesFromRow(row);
  return updateCatchFowForCoordinates(row, coordinates, options);
}

export async function updateCatchFowForCoordinates(row, coordinates, options = {}) {
  if (!row) return;
  if (isCatchMetadataLocked(row, "fow") && !options.ignoreMetadataLock) return;
  if (!isUsableCoordinates(coordinates)) {
    row.catchDepthData = null;
    updateTripRow(row.classList.contains("lost-fish-row") ? "lostFish" : "catches", row.dataset.catchId, {
      depth_m: null,
      depth_ft: null,
      lake_name: null,
      depth_source: null
    });
    return;
  }
  const fowInput = row.querySelector(".catch-fow-field:not(.hidden) .catch-fow")
    || row.querySelector(".catch-water-depth-field:not(.hidden) .catch-water-depth");

  const lookupKey = `${Number(coordinates.latitude).toFixed(5)},${Number(coordinates.longitude).toFixed(5)}`;
  row.dataset.depthLookupKey = lookupKey;
  if (fowInput) {
    fowInput.value = "Looking up...";
    fowInput.readOnly = true;
    fowInput.setAttribute("aria-readonly", "true");
    updateRowSummary(row);
    renderLiveTrollingSpread();
  }
  try {
    const params = new URLSearchParams({
      latitude: coordinates.latitude,
      longitude: coordinates.longitude
    });
    const response = await fetch(`/api/bathymetry/depth?${params}`);
    if (!response.ok) {
      if (row.dataset.depthLookupKey === lookupKey && fowInput?.value === "Looking up...") fowInput.value = "";
      return;
    }
    const payload = await response.json();
    if (row.dataset.depthLookupKey !== lookupKey) return;
    row.catchDepthData = catchDepthFieldsFromPayload(payload);
    if (fowInput) {
      const nextFow = payload.fowCaught || "";
      fowInput.value = payload.fowCaught || "";
      updateTripRow(row.classList.contains("lost-fish-row") ? "lostFish" : "catches", row.dataset.catchId, {
        fowCaught: nextFow,
        ...row.catchDepthData
      });
      if (nextFow) flashAutoFilledField(fowInput);
      updateRowSummary(row);
      renderLiveTrollingSpread();
    }
  } catch (error) {
    console.error("Could not auto-fill catch FOW.", error);
    if (row.dataset.depthLookupKey === lookupKey && fowInput?.value === "Looking up...") fowInput.value = "";
  } finally {
    if (row.dataset.depthLookupKey === lookupKey && fowInput) {
      fowInput.readOnly = false;
      fowInput.removeAttribute("aria-readonly");
    }
  }
}

export function updateCatchLocationSummary(row) {
  const summary = row?.querySelector(".catch-location-summary");
  const button = row?.querySelector(".pick-catch-location");
  const coordinates = fishCoordinatesFromRow(row);
  if (button) button.textContent = coordinates ? "Selected Location" : "Select Location";
  if (summary) summary.textContent = "";
  if (typeof refreshCatchSpotSelect === "function") refreshCatchSpotSelect(row);
}

export function setCatchLocationPickerCoordinates(coordinates, options = {}) {
  if (!window.L || !ui.catchLocationPickerMap || !isUsableCoordinates(coordinates)) return;
  const point = [coordinates.latitude, coordinates.longitude];
  if (!ui.catchLocationPickerMarker) {
    ui.catchLocationPickerMarker = L.marker(point, { draggable: true }).addTo(ui.catchLocationPickerMap);
    ui.catchLocationPickerMarker.on("dragend", () => {
      const latLng = ui.catchLocationPickerMarker.getLatLng();
      setCatchLocationPickerCoordinates({ latitude: latLng.lat, longitude: latLng.lng }, { preserveMapView: true });
    });
  } else {
    ui.catchLocationPickerMarker.setLatLng(point);
  }
  if (!options.preserveMapView) ui.catchLocationPickerMap.setView(point, Math.max(ui.catchLocationPickerMap.getZoom(), LOCATION_FOCUS_ZOOM));
}

export function ensureCatchLocationPickerMap(coordinates, options = {}) {
  if (!window.L || !els.catchLocationPickerMap) return;
  const placeMarker = options.placeMarker !== false;
  if (!ui.catchLocationPickerMap) {
    ui.catchLocationPickerMap = L.map(els.catchLocationPickerMap, seamlessMapOptions());
    addSeamlessTileLayer(ui.catchLocationPickerMap);
    ui.catchLocationPickerMap.on("click", (event) => {
      setCatchLocationPickerCoordinates({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    });
  }
  const center = isUsableCoordinates(coordinates) ? [coordinates.latitude, coordinates.longitude] : [43.7, -79.4];
  ui.catchLocationPickerMap.setView(center, isUsableCoordinates(coordinates) ? LOCATION_FOCUS_ZOOM : 7);
  setTimeout(() => ui.catchLocationPickerMap.invalidateSize(), 50);
  if (isUsableCoordinates(coordinates) && placeMarker) setCatchLocationPickerCoordinates(coordinates);
  else if (ui.catchLocationPickerMarker) {
    ui.catchLocationPickerMarker.remove();
    ui.catchLocationPickerMarker = null;
  }
}

export function openCatchLocationDialog(row) {
  ui.activeCatchLocationRow = row;
  const existingCatchCoordinates = catchLocationFromRow(row);
  const center = existingCatchCoordinates || firstCatchCoordinates(row) || selectedTripLocationCoordinates();
  els.catchLocationDialog.showModal();
  ensureCatchLocationPickerMap(center, { placeMarker: isUsableCoordinates(existingCatchCoordinates || firstCatchCoordinates(row)) });
}

export function saveCatchLocationFromPicker() {
  if (!ui.activeCatchLocationRow || !ui.catchLocationPickerMarker) {
    alert(translate("Pick a spot on the map first."));
    return;
  }
  const latLng = ui.catchLocationPickerMarker.getLatLng();
  const coordinates = { latitude: latLng.lat, longitude: latLng.lng, manual: true };
  setCatchLocationForRow(ui.activeCatchLocationRow, coordinates);
  updateCatchFowForCoordinates(ui.activeCatchLocationRow, coordinates, { force: true });
  ui.activeCatchLocationRow = null;
  els.catchLocationDialog.close();
}

export function clearActiveCatchLocation() {
  if (ui.activeCatchLocationRow) setCatchLocationForRow(ui.activeCatchLocationRow, null);
  ui.activeCatchLocationRow = null;
  els.catchLocationDialog.close();
}

export function openLocationDialog(mode = "location", locationId = "", launchId = "") {
  ui.activeLocationPickerMode = mode;
  ui.activeLocationPickerLocationId = locationId;
  ui.activeLocationPickerLaunchId = launchId;
  const location = state.locations.find((item) => item.id === locationId);
  const launch = launchId ? findLaunchByIdOrName(location, launchId, "") : null;
  const editingLaunch = mode === "launch";
  els.locationDialogTitle.textContent = translate(editingLaunch ? (launch ? "Edit Area" : "Add Area") : (location ? "Edit Location" : "Add Location"));
  els.locationParentRow.classList.toggle("hidden", !editingLaunch);
  document.querySelector("#locationWaterbodyTypeField").classList.toggle("hidden", editingLaunch);
  const typeSelect = document.querySelector("#locationWaterbodyType");
  if (!editingLaunch) {
    const type = location ? location.waterbodyType || "" : "lake";
    setHtml(typeSelect, html`${type ? "" : html`<option value="" disabled>${translate("Select type")}</option>`}${joinHtml(Object.entries(waterbodyTypes).map(([value, label]) => html`<option value="${value}">${translate(label)}</option>`))}`);
    typeSelect.value = type;
  }
  ui.locationGreatLakesOverrideTouched = false;
  ui.locationWaterbodyTypeTouched = false;
  ui.locationGreatLakesSavedOverride = typeof location?.greatLakesOverride === "boolean"
    ? location.greatLakesOverride
    : undefined;
  ui.locationGreatLakesInitialCoordinatesKey = locationCoordinatesKey(location?.coordinates);
  els.locationGreatLakesField?.classList.toggle("hidden", editingLaunch);
  if (els.locationGreatLakes) {
    els.locationGreatLakes.checked = ui.locationGreatLakesSavedOverride
      ?? isPointInsideGreatLake(location?.coordinates);
  }
  els.locationParentName.value = location?.name || "";
  document.querySelector("#locationPickerInstruction").textContent = editingLaunch
    ? "Press the area on the map to place the pin."
    : "Press the waterbody location on the map to place the pin.";
  els.locationName.placeholder = editingLaunch ? "North Shore Marina or Offshore Shelf" : "Lake Ontario";
  els.locationName.value = editingLaunch ? (launch?.name || "") : (location?.name || "");
  const isEditingExisting = editingLaunch ? Boolean(launch) : Boolean(location);
  if (els.deleteLocationDialogButton) {
    els.deleteLocationDialogButton.classList.toggle("hidden", !isEditingExisting);
    els.deleteLocationDialogButton.textContent = editingLaunch ? "Delete Area" : "Delete Waterbody";
  }
  const coordinates = editingLaunch ? launch?.coordinates : location?.coordinates;
  els.locationLatitude.value = coordinates?.latitude ?? "";
  els.locationLongitude.value = coordinates?.longitude ?? "";
  ui.locationFieldsDraft = bindDialogFields(els.locationDialog, editingLaunch ? "launches" : "locations", editingLaunch ? launch : location);
  els.locationDialog.showModal();
  ensureLocationPickerMap(coordinates);
}

function selectSavedTripLocation(locationId, launchId = "") {
  if (!els.tripDialog?.open) {
    populateLocationSelect();
    return;
  }
  if (ui.tripDraft?.locationId !== locationId) updateTripField("locationId", locationId);
  updateTripField("launchId", launchId);
  populateLocationSelect(locationId);
  populateLaunchSelect(launchId);
  markTripFormChanged();
  syncLastTripSetupImportButton();
  refreshTripEnvironmentalConditions();
  refreshTripWaterConditions();
  scheduleTripWeatherPreview(true);
}

export async function saveLocationPin(event) {
  event.preventDefault();
  const name = els.locationName.value.trim();
  const coordinates = locationFormCoordinates();
  if (!name || !coordinates) {
    alert(translate("Add a name and drop a valid map pin."));
    return;
  }

  if (ui.activeLocationPickerMode === "launch") {
    const location = state.locations.find((item) => item.id === ui.activeLocationPickerLocationId);
    if (!location) return;
    const launchId = ui.activeLocationPickerLaunchId;
    const existing = launchId ? findLaunchByIdOrName(location, launchId, "") : null;
    const launches = location.launches || [];
    if (!existing && findLaunchByIdOrName(location, "", name)) {
      alert(translate("An area with that name already exists for this waterbody."));
      return;
    }
    const newId = slugId(`${location.id}-launch`, name);
    const launch = {
      ...existing,
      ...ui.locationFieldsDraft,
      id: existing?.id || (launches.some(item => item.id === newId) ? createId() : newId),
      name,
      coordinates
    };
    if (state.settings?.homePort?.locationId === location.id && state.settings?.homePort?.launchId === launch.id && !checkGreatLakesHomePort(coordinates)) {
      alert(translate("The Home Port must be on a Great Lake at least 1 km offshore. Clear its Home Port designation before moving it."));
      return;
    }
    try {
      await saveLocation(location, { mode: "launch", launch: { existingId: existing?.id || "", record: launch } });
      selectSavedTripLocation(location.id, launch.id);
      renderLocationManager();
      els.locationDialog.close();
      renderFilters();
    } catch (error) {
      console.error("Could not save location pin.", error);
    }
  } else {
    const existing = state.locations.find((item) => item.id === ui.activeLocationPickerLocationId);
    if (!existing && state.locations.some(item => item.name.toLowerCase() === name.toLowerCase())) {
      alert(translate("A waterbody with that name already exists."));
      return;
    }
    const greatLakesOverride = ui.locationGreatLakesOverrideTouched
      ? Boolean(els.locationGreatLakes?.checked)
      : ui.locationGreatLakesSavedOverride;
    const newId = slugId("loc", name);
    const waterbodyType = document.querySelector("#locationWaterbodyType").value;
    const location = {
      ...(existing || {}),
      ...ui.locationFieldsDraft,
      id: existing?.id || (state.locations.some(item => item.id === newId) ? createId() : newId),
      name,
      ...(waterbodyType ? { waterbodyType } : {}),
      coordinates,
      launches: existing?.launches || []
    };
    if (typeof greatLakesOverride === "boolean") location.greatLakesOverride = greatLakesOverride;
    else delete location.greatLakesOverride;
    try {
      await saveLocation(location);
      selectSavedTripLocation(location.id);
      renderLocationManager();
      els.locationDialog.close();
      renderFilters();
    } catch (error) {
      console.error("Could not save location pin.", error);
    }
  }
}

export function tripUsesLocation(trip, location) {
  return trip.locationId === location.id
    || String(trip.location || "").trim().toLowerCase() === location.name.toLowerCase();
}

export function tripUsesLaunch(trip, location, launch) {
  if (!tripUsesLocation(trip, location)) return false;
  return trip.launchId === launch.id
    || String(trip.launch || "").trim().toLowerCase() === launch.name.toLowerCase();
}

export async function deleteManagedLocation(locationId) {
  const location = state.locations.find((item) => item.id === locationId);
  if (!location) return false;
  if (state.settings?.homePort?.locationId === locationId) { alert(translate("Clear or change the Home Port before deleting this waterbody.")); return false; }
  const usedTrips = state.trips.filter((trip) => tripUsesLocation(trip, location));
  if (usedTrips.length) {
    const message = usedTrips.length === 1 ? "This waterbody is used by one saved trip. Edit that trip before deleting it." : "This waterbody is used by {count} saved trips. Edit those trips before deleting it.";
    alert(translate(message).replace("{count}", String(usedTrips.length)));
    return false;
  }
  if (!confirm(`${translate("Delete")} ${location.name}?`)) return false;
  await deleteLocation(location.id);
  populateLocationSelect();
  renderLocationManager();
  renderFilters();
  return true;
}

export async function deleteManagedLaunch(locationId, launchId) {
  const location = state.locations.find((item) => item.id === locationId);
  const launch = findLaunchByIdOrName(location, launchId, "");
  if (!location || !launch) return false;
  if (state.settings?.homePort?.locationId === locationId && state.settings?.homePort?.launchId === launchId) { alert(translate("Clear or change the Home Port before deleting this area.")); return false; }
  const usedTrips = state.trips.filter((trip) => tripUsesLaunch(trip, location, launch));
  if (usedTrips.length) {
    const message = usedTrips.length === 1 ? "This area is used by one saved trip. Edit that trip before deleting it." : "This area is used by {count} saved trips. Edit those trips before deleting it.";
    alert(translate(message).replace("{count}", String(usedTrips.length)));
    return false;
  }
  if (!confirm(`${translate("Delete")} ${launch.name}?`)) return false;
  await deleteLaunch(location.id, launch.id);
  populateLocationSelect(location.id);
  populateLaunchSelect();
  renderLocationManager();
  renderFilters();
  return true;
}

export async function deleteActiveLocationFromDialog() {
  const deleted = ui.activeLocationPickerMode === "launch"
    ? await deleteManagedLaunch(ui.activeLocationPickerLocationId, ui.activeLocationPickerLaunchId)
    : await deleteManagedLocation(ui.activeLocationPickerLocationId);
  if (deleted) els.locationDialog.close();
}
