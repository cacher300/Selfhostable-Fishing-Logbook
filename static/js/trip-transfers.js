import { html, joinHtml, setHtml } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { state } from "./app-state.js";
import { locale, translate } from "./language.js";
import { calendarDate } from "./stats-calendar.js";
import { importTripTransferAutomatically, refreshAfterTripTransferImports } from "./shared-trip-import.js";
import { openTripSummary } from "./trip-timeline.js";

const MAX_INVENTORY_AGE_MS = 24 * 60 * 60 * 1000;
const els = {};
let deviceId = "";
let devices = [];
let trips = [];
let inbox = [];
let busy = false;
let signedIn = false;
let tripsExpanded = true;

async function request(url, { method = "GET", body } = {}) {
  const options = { method, headers: { Accept: "application/json" } };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await protectedFetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error || "Trip sync failed."), { status: response.status });
  return payload;
}

function status(message = "", type = "") {
  if (!els.status) return;
  els.status.textContent = translate(message);
  els.status.dataset.type = type;
}

function showTransferProgress(trip, recipientIds, current, total) {
  if (!els.progress) return;
  els.progress.hidden = false;
  if (els.selectionSummary) els.selectionSummary.hidden = true;
  if (els.actions) els.actions.hidden = true;
  if (els.progressLabel) {
    els.progressLabel.textContent = translate("Sending trip {current}/{total}")
      .replace("{current}", String(current)).replace("{total}", String(total));
  }
  if (els.progressTitle) {
    const names = recipientIds.map(id => devices.find(device => device.id === id)?.name).filter(Boolean);
    const destinations = names.length ? ` · ${translate("To {devices}").replace("{devices}", names.join(", "))}` : "";
    els.progressTitle.textContent = `${trip.title || translate("Untitled trip")}${destinations}`;
  }
  if (els.progressTrack) {
    els.progressTrack.setAttribute("aria-valuemax", String(total));
    els.progressTrack.setAttribute("aria-valuenow", String(current));
  }
  if (els.progressFill) els.progressFill.style.width = `${Math.round(current / total * 100)}%`;
}

function clearTransferProgress() {
  if (els.progress) els.progress.hidden = true;
  if (els.selectionSummary) els.selectionSummary.hidden = false;
  if (els.actions) els.actions.hidden = false;
}

function dateText(value) {
  const date = calendarDate(value);
  const time = timestampMillis(value);
  const parsed = date || (time === null ? null : new Date(time));
  return parsed ? new Intl.DateTimeFormat(locale(), { year: "numeric", month: "short", day: "numeric" }).format(parsed) : translate("Date not logged");
}

function timestampMillis(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value < 100_000_000_000 ? value * 1000 : value;
  if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric < 100_000_000_000 ? numeric * 1000 : numeric;
  }
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function ageLabel(value) {
  const time = timestampMillis(value);
  if (time === null) return translate("Inventory unknown");
  const age = Math.max(0, Date.now() - time);
  const date = new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(time));
  return age <= MAX_INVENTORY_AGE_MS ? translate("Inventory updated {date}").replace("{date}", date) : translate("Inventory unknown · last checked {date}").replace("{date}", date);
}

function inventoryStatus(device, trip) {
  const updated = timestampMillis(device.inventoryUpdatedAt);
  if (updated === null || Date.now() - updated > MAX_INVENTORY_AGE_MS || !Array.isArray(device.inventory)) {
    return { kind: "unknown", label: "Unknown" };
  }
  const existing = device.inventory.find(item => item?.id === trip.id);
  if (!existing) return { kind: "missing", label: "Missing" };
  if (existing.version === trip.version) return { kind: "same", label: "Up to date" };
  return { kind: "conflict", label: "Different version · review" };
}

function receiverDevices() {
  return devices.filter(item => item.id !== deviceId);
}

function selectedDeviceIds() {
  return [...(els.devices?.querySelectorAll("[data-transfer-device]:checked") || [])].map(input => input.dataset.transferDevice);
}

const tripFieldLabels = {
  title: "Trip title", date: "Date", location: "Location", locationId: "Waterbody", launch: "Launch", launchId: "Launch",
  launchTime: "Start time", linesPulledTime: "Lines pulled time", hours: "Duration", targetSpecies: "Target species",
  method: "Method", intent: "Trip intent", tripRating: "Trip rating", waterTemp: "Water temperature",
  thermoclineDepth: "Thermocline depth", thermoclineStatus: "Thermocline status", thermoclineStatusContext: "Thermocline status details",
  waterClarity: "Water clarity", flyHatch: "Fly hatch", waterLevel: "Water level", weather: "Weather", weatherFront: "Weather front",
  weatherFrontSource: "Weather front source", waveHeight: "Wave height", waveHeightSource: "Wave height source", waveChop: "Wave chop",
  wind: "Wind", structure: "Structure", structureType: "Structure type", notes: "Notes", coordinates: "Coordinates", people: "People",
  coverPhotoId: "Cover photo", gearUsed: "Fishing setups", catches: "Catches", lostFish: "Lost fish", notePhotos: "Trip photos",
  weatherData: "Weather record", probeTemperatureProfile: "Temperature profile", probeTemperatureProfileSource: "Temperature profile source",
  probeTemperatureModelLocation: "Profile model location", liveEvents: "Trip events", liveStatus: "Trip status", track: "Trip track",
  expeditionId: "Expedition", experimentIds: "Experiments", idleHours: "Idle time", pausedAt: "Pause time", reviewPending: "Review status",
  customFieldValues: "Custom fields",
};

function tripFieldLabel(field) {
  const label = tripFieldLabels[field] || field.replace(/([A-Z])/g, " $1").replace(/^./, character => character.toUpperCase());
  return translate(label);
}

function changedTripFields(trip, device) {
  const remote = device.inventory?.find(item => item?.id === trip.id)?.fieldVersions;
  const local = trip.fieldVersions;
  if (!local || !remote || !Object.keys(remote).length) return null;
  return [...new Set([...Object.keys(local), ...Object.keys(remote)])]
    .filter(field => local[field] !== remote[field])
    .sort((first, second) => tripFieldLabel(first).localeCompare(tripFieldLabel(second), locale()));
}

function tripFieldDiffMarkup(trip, device) {
  const fields = changedTripFields(trip, device);
  if (fields === null) return html`<p>${translate("This device has not published field fingerprints. Update its Trip sync app and refresh inventory on that device.")}</p>`;
  if (!fields.length) return html`<p>${translate("No field-level differences found.")}</p>`;
  return html`<div><strong>${translate("Fields that differ")}</strong><ul>${joinHtml(fields.map(field => html`<li>${tripFieldLabel(field)}</li>`), "")}</ul></div>`;
}

function tripStatusCells(trip, receivers) {
  return joinHtml(receivers.map(device => {
    const state = inventoryStatus(device, trip);
    const status = html`<span class="trip-transfer-status trip-transfer-status--${state.kind}" title="${ageLabel(device.inventoryUpdatedAt)}"><span class="trip-transfer-status-dot" aria-hidden="true"></span><span>${translate(state.label)}</span></span>`;
    if (state.kind !== "conflict") return html`<td>${status}</td>`;
    return html`<td><details class="trip-transfer-field-diff"><summary>${status}</summary><div class="trip-transfer-field-diff-content">${tripFieldDiffMarkup(trip, device)}</div></details></td>`;
  }), "");
}

function openLocalTrip(localId) {
  const trip = state.trips.find(item => item.id === localId);
  if (trip) openTripSummary(trip);
}

function renderDevices() {
  const receivers = receiverDevices();
  setHtml(els.devices, receivers.length ? joinHtml(receivers.map(device => html`
    <label class="trip-transfer-device">
      <input type="checkbox" data-transfer-device="${device.id}" />
      <span class="trip-transfer-device-details"><strong>${device.name || translate("Unnamed device")}</strong><small>${device.platform || translate("Device")}</small><small class="trip-transfer-device-inventory">${ageLabel(device.inventoryUpdatedAt)}</small></span>
    </label>
  `), "") : html`<p class="account-friend-empty">${translate("No other devices are registered. Sign in on another device, then refresh here.")}</p>`);
}

function renderTrips() {
  const receivers = receiverDevices();
  if (els.tripHeading) els.tripHeading.textContent = translate("Trips on {device}").replace("{device}", deviceName());
  if (els.tripSection) els.tripSection.hidden = !receivers.length;
  updateTripsDisclosure();
  if (!receivers.length) {
    setHtml(els.trips, "");
    return;
  }
  const deviceHeadings = joinHtml(receivers.map(device => html`<th scope="col">${translate("{device} status").replace("{device}", device.name || device.platform || translate("Device"))}</th>`), "");
  setHtml(els.trips, trips.length ? html`
    <div class="trip-transfer-table-scroll" tabindex="0" role="region" aria-label="${translate("Trips on {device}").replace("{device}", deviceName())}">
      <table class="trip-transfer-table" aria-labelledby="tripTransferTripsHeading">
        <thead>
          <tr>
            <th class="trip-transfer-checkbox-column" scope="col"><span class="visually-hidden">${translate("Select trips")}</span></th>
            <th scope="col">${translate("Trip")}</th>
            <th scope="col">${translate("Date")}</th>
            ${deviceHeadings}
          </tr>
        </thead>
        <tbody>${joinHtml(trips.map(trip => html`
          <tr data-transfer-trip-row="${trip.localId}">
            <td class="trip-transfer-checkbox-column"><input type="checkbox" data-transfer-trip="${trip.localId}" aria-label="${translate("Select trip {trip}").replace("{trip}", trip.title || translate("Untitled trip"))}" /></td>
            <th scope="row"><button class="trip-transfer-trip-title" type="button" data-open-transfer-trip="${trip.localId}">${trip.title || translate("Untitled trip")}</button></th>
            <td class="trip-transfer-date">${dateText(trip.date)}</td>
            ${tripStatusCells(trip, receivers)}
          </tr>
        `), "")}</tbody>
      </table>
    </div>
  ` : html`<p class="account-friend-empty">${translate("No trips to sync.")}</p>`);
}

function updateTripsDisclosure() {
  if (els.trips) els.trips.hidden = !tripsExpanded;
  if (els.toggleTrips) {
    const label = tripsExpanded ? "Collapse trips" : "Expand trips";
    els.toggleTrips.textContent = translate(tripsExpanded ? "Collapse" : "Expand");
    els.toggleTrips.setAttribute("aria-label", translate(label));
    els.toggleTrips.setAttribute("aria-expanded", String(tripsExpanded));
    els.toggleTrips.disabled = !trips.length;
  }
}

function renderIncoming() {
  const items = inbox.filter(item => {
    if (!item || typeof item !== "object") return false;
    const status = item.deliveries?.find(delivery => delivery.deviceId === deviceId)?.status || item.status || "pending";
    return status === "pending";
  });
  setHtml(els.inbox, items.length ? joinHtml(items.map(item => {
    const itemStatus = item.deliveries?.find(delivery => delivery.deviceId === deviceId)?.status || item.status || "pending";
    return html`
      <div class="account-shared-trip-row trip-transfer-receipt">
        <span><strong>${item.title || translate("Incoming trip")}</strong><small>${dateText(item.date)} · ${translate(itemStatus)} · ${translate("Expires {date}").replace("{date}", dateText(item.expiresAt))}</small>
          ${itemStatus === "pending" ? html`<small>${translate("Press Refresh on the receiving device to add this trip.")}</small>` : ""}
        </span>
      </div>
    `;
  }), "") : html`<p class="account-friend-empty">${translate("No pending trips.")}</p>`);
}

function render() {
  renderDevices();
  renderTrips();
  renderIncoming();
  updateActionBar();
}

function updateActionBar() {
  const selectedDevices = selectedDeviceIds().map(id => devices.find(device => device.id === id)).filter(Boolean);
  const selectedTrips = selectedTripIds();
  const selectedTripSet = new Set(selectedTrips);
  const sendableTrips = trips.filter(trip => selectedTripSet.has(trip.localId) && selectedDevices.some(device => {
    const kind = inventoryStatus(device, trip).kind;
    return kind === "missing" || kind === "conflict";
  })).length;
  const missingTrips = trips.filter(trip => selectedDevices.some(device => inventoryStatus(device, trip).kind === "missing")).length;
  const deviceNames = selectedDevices.map(device => device.name || device.platform || translate("Device"));

  if (els.actionBar) els.actionBar.hidden = !receiverDevices().length || !trips.length;
  if (els.selectedCount) {
    els.selectedCount.textContent = selectedTrips.length === 1
      ? translate("1 trip selected")
      : translate("{count} trips selected").replace("{count}", String(selectedTrips.length));
  }
  if (els.recipientSummary) {
    els.recipientSummary.textContent = deviceNames.length
      ? translate("To {devices}").replace("{devices}", deviceNames.join(", "))
      : translate("Choose one or more receiving devices.");
  }
  if (els.sendSelected) {
    els.sendSelected.textContent = translate("Send {count} selected").replace("{count}", String(selectedTrips.length));
    els.sendSelected.disabled = busy || selectedDevices.length === 0 || sendableTrips === 0;
  }
  if (els.sendAll) {
    els.sendAll.textContent = translate("Send all {count} missing").replace("{count}", String(missingTrips));
    els.sendAll.disabled = busy || selectedDevices.length === 0 || missingTrips === 0;
  }
  if (els.selectAll) els.selectAll.disabled = busy || selectedDevices.length === 0 || trips.length === 0;
}

function deviceName() {
  return els.name?.value.trim() || "Desktop";
}

async function refresh() {
  if (busy || !els.panel || !signedIn) return;
  const previousSelection = new Set(selectedDeviceIds());
  busy = true;
  updateActionBar();
  if (els.refresh) { els.refresh.disabled = true; els.refresh.setAttribute("aria-busy", "true"); }
  status("Refreshing device inventories and receipts…");
  try {
    const query = new URLSearchParams({ name: deviceName(), platform: "desktop" });
    await request(`/api/trip-transfers/inventory?${query}`, { method: "PUT", body: {} });
    const [devicePayload, local, incoming] = await Promise.all([
      request(`/api/trip-transfers/devices?${query}`),
      request("/api/trip-transfers/local"),
      request("/api/trip-transfers/inbox"),
    ]);
    if (!Array.isArray(devicePayload.devices) || typeof devicePayload.deviceId !== "string"
      || !Array.isArray(local.trips) || !Array.isArray(incoming.transfers)) {
      throw new Error("Trip sync returned an invalid response.");
    }
    devices = devicePayload.devices;
    deviceId = devicePayload.deviceId;
    trips = local.trips || [];
    inbox = incoming.transfers || [];
    const current = devices.find(item => item.id === deviceId);
    if (current && els.name) els.name.value = current.name || deviceName();
    render();
    for (const input of els.devices.querySelectorAll("[data-transfer-device]")) {
      input.checked = previousSelection.has(input.dataset.transferDevice);
    }
    updateActionBar();
    let receivedCount = 0;
    let handledCount = 0;
    const receiveErrors = [];
    for (const transfer of inbox) {
      const delivery = transfer.deliveries?.find(item => item.deviceId === deviceId);
      if ((delivery?.status || transfer.status || "pending") !== "pending") continue;
      const title = transfer.title || translate("Incoming trip");
      status(translate("Adding {trip} automatically…").replace("{trip}", title));
      try {
        const payload = await importTripTransferAutomatically(transfer.id);
        handledCount += 1;
        if (!payload.duplicate) receivedCount += 1;
      } catch (error) {
        receiveErrors.push(error.message || "Could not add the incoming trip.");
      }
    }
    if (handledCount) {
      await refreshAfterTripTransferImports();
      await request(`/api/trip-transfers/inventory?${query}`, { method: "PUT", body: {} });
      const [updatedDevices, updatedLocal, updatedInbox] = await Promise.all([
        request(`/api/trip-transfers/devices?${query}`),
        request("/api/trip-transfers/local"),
        request("/api/trip-transfers/inbox"),
      ]);
      devices = updatedDevices.devices;
      trips = updatedLocal.trips || [];
      inbox = updatedInbox.transfers || [];
      render();
    }
    if (receiveErrors.length) status(receiveErrors[0], "error");
    else if (receivedCount === 1) status(translate("Added 1 incoming trip automatically."), "success");
    else if (receivedCount > 1) status(translate("Added {count} incoming trips automatically.")
      .replace("{count}", String(receivedCount)), "success");
    else if (handledCount) status(translate("Incoming trips are already up to date."), "success");
    else status("Device inventories and receipts refreshed.", "success");
  } catch (error) {
    status(error.message || "Could not refresh trip sync.", "error");
  } finally {
    busy = false;
    if (els.refresh) { els.refresh.disabled = false; els.refresh.removeAttribute("aria-busy"); }
    updateActionBar();
  }
}

function selectedTripIds() {
  return [...(els.trips?.querySelectorAll("[data-transfer-trip]:checked") || [])].map(input => input.dataset.transferTrip);
}

function analysis(trip) {
  const result = { missing: [], conflict: [], unknown: [], same: [] };
  for (const id of selectedDeviceIds()) {
    const device = devices.find(item => item.id === id);
    if (!device) { result.unknown.push(id); continue; }
    const state = inventoryStatus(device, trip);
    result[state.kind].push(id);
  }
  return result;
}

async function sendTrips({ allMissing = false } = {}) {
  if (busy) return;
  const recipients = selectedDeviceIds();
  if (!recipients.length) { status("Choose one or more receiving devices.", "error"); return; }
  const chosen = allMissing ? trips : trips.filter(item => selectedTripIds().includes(item.localId));
  if (!chosen.length) { status("Choose one or more trips.", "error"); return; }
  const jobs = [];
  const conflicts = [];
  const unknownCount = { value: 0 };
  for (const trip of chosen) {
    const info = analysis(trip);
    if (allMissing) {
      if (info.missing.length) jobs.push({ trip, recipientIds: info.missing });
      unknownCount.value += info.unknown.length;
    } else {
      const explicitRecipients = [...info.missing, ...info.conflict];
      if (explicitRecipients.length) jobs.push({ trip, recipientIds: explicitRecipients });
      if (info.conflict.length) conflicts.push(trip.title || translate("Untitled trip"));
      unknownCount.value += info.unknown.length;
    }
  }
  if (!jobs.length) {
    status(allMissing ? "No trips are confirmed missing on the selected devices." : "No trips can be sent. Check unknown inventories and existing versions.", "error");
    return;
  }
  if (conflicts.length && !window.confirm(translate("Some devices have a different trip version: {trips}. Review these versions before sending an updated copy?").replace("{trips}", conflicts.join(", ")))) return;
  busy = true;
  updateActionBar();
  try {
    for (let index = 0; index < jobs.length; index += 1) {
      const { trip, recipientIds } = jobs[index];
      showTransferProgress(trip, recipientIds, index + 1, jobs.length);
      status(translate("Sending {trip} ({current} of {total})…").replace("{trip}", trip.title || translate("Untitled trip")).replace("{current}", String(index + 1)).replace("{total}", String(jobs.length)));
      await request("/api/trip-transfers/send", { method: "POST", body: { tripId: trip.localId, recipientIds } });
    }
    status(translate("Sent {count} trip archive(s). {unknown} device inventory(s) were unknown.").replace("{count}", String(jobs.length)).replace("{unknown}", String(unknownCount.value)), "success");
    await refreshAfterSend();
  } catch (error) {
    status(error.message || "Trip sync failed.", "error");
  } finally {
    clearTransferProgress();
    busy = false;
    updateActionBar();
  }
}

async function refreshAfterSend() {
  // Keep the same explicit refresh flow; there is no background transfer poll.
  busy = false;
  await refresh();
}

function selectAllMissing() {
  const recipients = selectedDeviceIds();
  if (!recipients.length) { status("Choose one or more receiving devices.", "error"); return; }
  for (const input of els.trips.querySelectorAll("[data-transfer-trip]")) {
    const trip = trips.find(item => item.localId === input.dataset.transferTrip);
    input.checked = Boolean(trip && recipients.some(id => devices.some(device => device.id === id && inventoryStatus(device, trip).kind === "missing")));
  }
  updateActionBar();
}

export function setup() {
  els.panel = document.querySelector("#tripTransferPanel");
  if (!els.panel) return;
  els.name = document.querySelector("#tripTransferDeviceName");
  els.refresh = document.querySelector("#tripTransferRefresh");
  els.status = document.querySelector("#tripTransferStatus");
  els.devices = document.querySelector("#tripTransferDevices");
  els.tripSection = document.querySelector("#tripTransferTripSection");
  els.tripHeading = document.querySelector("#tripTransferTripsHeading");
  els.trips = document.querySelector("#tripTransferTrips");
  els.toggleTrips = document.querySelector("#tripTransferToggleTrips");
  els.actionBar = document.querySelector("#tripTransferActionBar");
  els.selectedCount = document.querySelector("#tripTransferSelectedCount");
  els.recipientSummary = document.querySelector("#tripTransferRecipientSummary");
  els.inbox = document.querySelector("#tripTransferInbox");
  els.selectAll = document.querySelector("#tripTransferSelectAllMissing");
  els.sendSelected = document.querySelector("#tripTransferSendSelected");
  els.sendAll = document.querySelector("#tripTransferSendAllMissing");
  els.progress = document.querySelector("#tripTransferProgress");
  els.progressLabel = document.querySelector("#tripTransferProgressLabel");
  els.progressTitle = document.querySelector("#tripTransferProgressTitle");
  els.progressTrack = els.progress?.querySelector("[role='progressbar']");
  els.progressFill = document.querySelector("#tripTransferProgressFill");
  els.selectionSummary = document.querySelector("#tripTransferSelectionSummary");
  els.actions = document.querySelector("#tripTransferActions");
  els.refresh?.addEventListener("click", refresh);
  els.toggleTrips?.addEventListener("click", () => {
    tripsExpanded = !tripsExpanded;
    updateTripsDisclosure();
  });
  els.selectAll?.addEventListener("click", selectAllMissing);
  els.sendSelected?.addEventListener("click", () => sendTrips());
  els.sendAll?.addEventListener("click", () => sendTrips({ allMissing: true }));
  els.devices?.addEventListener("change", updateActionBar);
  els.trips?.addEventListener("change", updateActionBar);
  els.trips?.addEventListener("click", event => {
    const openButton = event.target.closest("[data-open-transfer-trip]");
    if (openButton) {
      openLocalTrip(openButton.dataset.openTransferTrip);
      return;
    }
    const row = event.target.closest("[data-transfer-trip-row]");
    if (!row || event.target.closest("input, button, a, select, textarea, summary, details, label")) return;
    openLocalTrip(row.dataset.transferTripRow);
  });
  window.addEventListener("fishing-account-status-changed", event => {
    signedIn = Boolean(event.detail?.signedIn);
    els.panel.hidden = !event.detail?.signedIn;
    if (signedIn) void refresh();
    else { devices = []; trips = []; inbox = []; }
  });
}

