import { html, joinHtml, setHtml } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { state } from "./app-state.js";
import { locale, translate } from "./language.js";
import { calendarDate } from "./stats-calendar.js";
import { importTripTransferAutomatically, refreshAfterTripTransferImports } from "./shared-trip-import.js";
import { openTripSummary } from "./trip-timeline.js";

const MAX_INVENTORY_AGE_MS = 24 * 60 * 60 * 1000;
const LOGBOOK_UPDATE_ID = "logbook-updates:v1";
const els = {};
let deviceId = "";
let devices = [];
let trips = [];
let inbox = [];
let logbookChanges = {};
let logbookChangeDetails = {};
let logbookChangeDetailsKey = "";
let logbookChangeDetailsLoadingKey = "";
let logbookChangeDetailsErrorKey = "";
let logbookChangeDetailsRequestId = 0;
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

function errorMessage(error, fallback) {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return fallback;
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
  return { kind: "present", label: "On device" };
}

function receiverDevices() {
  return devices.filter(item => item.id !== deviceId);
}

function selectedDeviceIds() {
  return [...(els.devices?.querySelectorAll("[data-transfer-device]:checked") || [])].map(input => input.dataset.transferDevice);
}

function logbookChangeCount(ids = selectedDeviceIds()) {
  return ids.reduce((total, id) => total + (Number(logbookChanges[id]) || 0), 0);
}

const LOGBOOK_UPDATE_SCOPES = {
  locations: "Waterbodies", launches: "Launches", spots: "Fishing spots", drifts: "Drifts", people: "People",
  lures: "Lures", flashers: "Flashers", rods: "Rods", reels: "Reels", rodReelCombos: "Rod/reel combos",
  settings: "Settings", species: "Species", methods: "Methods", riggings: "Rigging", lureTypes: "Lure types",
  flasherTypes: "Flasher types", waterClarities: "Water clarity", weatherTypes: "Weather types", reelStyles: "Reel styles",
  rodTypes: "Rod types", lineTypes: "Line types", structureOptions: "Structure options", flyCategories: "Fly categories",
  flyPresentations: "Fly presentations", waterLevels: "Water levels", lureBladeTypes: "Lure blade types",
  lureSpoonSizes: "Lure spoon sizes", lureBeadSizes: "Lure bead sizes", meatRigTypes: "Meat rig types",
  softPlasticTypes: "Soft plastic types", trollingPresentations: "Trolling presentations",
  trollingDirections: "Trolling directions", setupLineSides: "Setup line sides", riggingOptions: "Rigging options",
  customFields: "Custom fields", recordFields: "Record fields", savedSetups: "Saved setups", trollingSpreads: "Trolling spreads",
};

function logbookUpdateName(entry) {
  const value = entry.value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const key of ["name", "title", "label", "value"]) {
      if (typeof value[key] === "string" && value[key].trim()) return value[key];
    }
  }
  if (typeof value === "string" && value.trim()) return value;
  return String(entry.key || "").replace(/([a-z0-9])([A-Z])/g, "$1 $2");
}

function logbookUpdateValue(value) {
  if (typeof value === "string") return value;
  if (value === null) return translate("Empty");
  if (typeof value !== "object") return String(value);
  return JSON.stringify(value, null, 2);
}

function renderLogbookUpdateGroup(device, entries) {
  if (!entries.length) return "";
  return html`<section class="trip-transfer-update-group">
    <h6>${device.name || device.platform || translate("Device")}</h6>
    <ul>${joinHtml(entries.map(entry => html`<li class="trip-transfer-update-item">
      <strong>${translate(entry.base === null ? "Added" : "Updated")} · ${translate(LOGBOOK_UPDATE_SCOPES[entry.scope] || entry.scope)} · ${logbookUpdateName(entry)}</strong>
      <pre class="trip-transfer-update-value">${logbookUpdateValue(entry.value)}</pre>
    </li>`), "")}</ul>
  </section>`;
}

async function loadLogbookChanges(devicePayload) {
  logbookChangeDetailsRequestId += 1;
  logbookChangeDetails = {};
  logbookChangeDetailsKey = "";
  logbookChangeDetailsLoadingKey = "";
  logbookChangeDetailsErrorKey = "";
  const supported = devicePayload.logbookUpdates && receiverDevices().some(device =>
    device.inventory?.some(entry => entry.id === LOGBOOK_UPDATE_ID && entry.version === "1"));
  if (!supported) return { counts: {} };
  const payload = await request("/api/trip-transfers/logbook-changes");
  return { counts: payload.counts || {} };
}

async function loadLogbookChangeDetails(selectedDevices) {
  const recipientIds = selectedDevices.map(device => device.id).sort();
  const key = recipientIds.join("\u0000");
  if (!key || logbookChangeDetailsKey === key || logbookChangeDetailsLoadingKey === key || logbookChangeDetailsErrorKey === key) return;
  const requestId = ++logbookChangeDetailsRequestId;
  logbookChangeDetailsLoadingKey = key;
  const query = new URLSearchParams();
  recipientIds.forEach(id => query.append("recipientId", id));
  try {
    const payload = await request(`/api/trip-transfers/logbook-changes?${query}`);
    if (logbookChangeDetailsRequestId !== requestId || logbookChangeDetailsLoadingKey !== key) return;
    logbookChangeDetails = payload.changes || {};
    logbookChangeDetailsKey = key;
  } catch {
    if (logbookChangeDetailsRequestId === requestId && logbookChangeDetailsLoadingKey === key) logbookChangeDetailsErrorKey = key;
  } finally {
    if (logbookChangeDetailsRequestId === requestId && logbookChangeDetailsLoadingKey === key) {
      logbookChangeDetailsLoadingKey = "";
      updateActionBar();
    }
  }
}

function restoreDeviceSelection(selected) {
  for (const input of els.devices.querySelectorAll("[data-transfer-device]")) {
    input.checked = selected.has(input.dataset.transferDevice);
  }
  updateActionBar();
}

function tripStatusCells(trip, receivers) {
  return joinHtml(receivers.map(device => {
    const state = inventoryStatus(device, trip);
    const status = html`<span class="trip-transfer-status trip-transfer-status--${state.kind}" title="${ageLabel(device.inventoryUpdatedAt)}"><span class="trip-transfer-status-dot" aria-hidden="true"></span><span>${translate(state.label)}</span></span>`;
    return html`<td>${status}</td>`;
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
        <span><strong>${item.tripId === LOGBOOK_UPDATE_ID ? translate("Logbook updates") : item.title || translate("Incoming trip")}</strong><small>${item.tripId === LOGBOOK_UPDATE_ID ? "" : `${dateText(item.date)} · `}${translate(itemStatus)} · ${translate("Expires {date}").replace("{date}", dateText(item.expiresAt))}</small>
          ${itemStatus === "pending" && item.tripId !== LOGBOOK_UPDATE_ID ? html`<small>${translate("Press Refresh on the receiving device to add this trip.")}</small>` : ""}
        </span>
      </div>
    `;
  }), "") : html`<p class="account-friend-empty">${translate("No pending transfers.")}</p>`);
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
  const sendableTrips = selectedDevices.length ? trips.filter(trip => selectedTripSet.has(trip.localId)).length : 0;
  const missingTrips = trips.filter(trip => selectedDevices.some(device => inventoryStatus(device, trip).kind === "missing")).length;
  const deviceNames = selectedDevices.map(device => device.name || device.platform || translate("Device"));
  const updateCount = logbookChangeCount(selectedDevices.map(device => device.id));

  if (els.logbookUpdates) {
    els.logbookUpdates.hidden = !updateCount;
    if (els.logbookUpdatesSummary) els.logbookUpdatesSummary.textContent = translate("{count} logbook changes included with Send").replace("{count}", String(updateCount));
    const key = selectedDevices.map(device => device.id).sort().join("\u0000");
    if (!els.logbookUpdates.open || !key) setHtml(els.logbookUpdateDetails, "");
    else if (logbookChangeDetailsKey === key) {
      setHtml(els.logbookUpdateDetails, joinHtml(selectedDevices.map(device => renderLogbookUpdateGroup(device, logbookChangeDetails[device.id] || [])), ""));
    } else if (logbookChangeDetailsErrorKey === key) {
      setHtml(els.logbookUpdateDetails, html`<p class="account-friend-empty" role="status">${translate("Could not load logbook updates.")}</p>`);
    } else {
      setHtml(els.logbookUpdateDetails, html`<p class="account-friend-empty" role="status">${translate("Loading logbook updates...")}</p>`);
      void loadLogbookChangeDetails(selectedDevices);
    }
  }
  if (els.actionBar) els.actionBar.hidden = !receiverDevices().length || (!trips.length && !updateCount);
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
    els.sendSelected.textContent = !selectedTrips.length && updateCount ? translate("Send updates")
      : translate("Send {count} selected").replace("{count}", String(selectedTrips.length));
    els.sendSelected.disabled = busy || selectedDevices.length === 0 || (!sendableTrips && !updateCount);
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
    const updates = await loadLogbookChanges(devicePayload);
    logbookChanges = updates.counts;
    const current = devices.find(item => item.id === deviceId);
    if (current && els.name) els.name.value = current.name || deviceName();
    render();
    restoreDeviceSelection(previousSelection);
    let receivedCount = 0;
    let handledCount = 0;
    let appliedChanges = 0;
    let conflicts = 0;
    const receiveErrors = [];
    // A trip can supply media for new gear before the metadata-only merge.
    const ordered = [...inbox.filter(item => item.tripId !== LOGBOOK_UPDATE_ID), ...inbox.filter(item => item.tripId === LOGBOOK_UPDATE_ID)];
    for (const transfer of ordered) {
      const delivery = transfer.deliveries?.find(item => item.deviceId === deviceId);
      if ((delivery?.status || transfer.status || "pending") !== "pending") continue;
      const title = transfer.title || translate("Incoming trip");
      status(transfer.tripId === LOGBOOK_UPDATE_ID ? "Applying logbook changes"
        : translate("Adding {trip} automatically…").replace("{trip}", title));
      try {
        if (transfer.tripId === LOGBOOK_UPDATE_ID) {
          const result = await request(`/api/trip-transfers/logbook-changes/${encodeURIComponent(transfer.id)}/import`, { method: "POST" });
          handledCount += 1;
          appliedChanges += result.applied || 0;
          conflicts += result.conflicts || 0;
          continue;
        }
        const payload = await importTripTransferAutomatically(transfer.id);
        handledCount += 1;
        if (!payload.duplicate) receivedCount += 1;
      } catch (error) {
        receiveErrors.push(errorMessage(error, "Could not add the incoming trip."));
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
      const updates = await loadLogbookChanges(updatedDevices);
      logbookChanges = updates.counts;
      render();
      restoreDeviceSelection(previousSelection);
    }
    if (receiveErrors.length) status(receiveErrors[0], "error");
    else if (appliedChanges || conflicts) status([
      receivedCount ? translate("Added {count} incoming trips automatically.").replace("{count}", String(receivedCount)) : "",
      appliedChanges ? translate("Applied {count} logbook changes.").replace("{count}", String(appliedChanges)) : "",
      conflicts ? translate("Kept {count} newer local values.").replace("{count}", String(conflicts)) : "",
    ].filter(Boolean).join(" · "), "success");
    else if (receivedCount === 1) status(translate("Added 1 incoming trip automatically."), "success");
    else if (receivedCount > 1) status(translate("Added {count} incoming trips automatically.")
      .replace("{count}", String(receivedCount)), "success");
    else if (handledCount) status(translate("Incoming trips are already up to date."), "success");
    else status("Device inventories and receipts refreshed.", "success");
  } catch (error) {
    status(errorMessage(error, "Could not refresh trip sync."), "error");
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
  const result = { missing: [], unknown: [] };
  for (const id of selectedDeviceIds()) {
    const device = devices.find(item => item.id === id);
    if (!device) { result.unknown.push(id); continue; }
    const state = inventoryStatus(device, trip);
    if (state.kind === "missing") result.missing.push(id);
    else if (state.kind === "unknown") result.unknown.push(id);
  }
  return result;
}

async function sendTrips({ allMissing = false } = {}) {
  if (busy) return;
  const recipients = selectedDeviceIds();
  if (!recipients.length) { status("Choose one or more receiving devices.", "error"); return; }
  const chosen = allMissing ? trips : trips.filter(item => selectedTripIds().includes(item.localId));
  const updateCount = logbookChangeCount(recipients);
  const jobs = [];
  const unknownCount = { value: 0 };
  for (const trip of chosen) {
    const info = analysis(trip);
    if (allMissing) {
      if (info.missing.length) jobs.push({ trip, recipientIds: info.missing });
      unknownCount.value += info.unknown.length;
    } else {
      jobs.push({ trip, recipientIds: recipients });
      unknownCount.value += info.unknown.length;
    }
  }
  if (!jobs.length && !updateCount) {
    status("No selected trips are missing from the selected devices.", "error");
    return;
  }
  busy = true;
  updateActionBar();
  try {
    for (let index = 0; index < jobs.length; index += 1) {
      const { trip, recipientIds } = jobs[index];
      showTransferProgress(trip, recipientIds, index + 1, jobs.length);
      status(translate("Sending {trip} ({current} of {total})…").replace("{trip}", trip.title || translate("Untitled trip")).replace("{current}", String(index + 1)).replace("{total}", String(jobs.length)));
      await request("/api/trip-transfers/send", { method: "POST", body: { tripId: trip.localId, recipientIds } });
    }
    let sentChanges = 0;
    if (updateCount) {
      clearTransferProgress();
      status(translate("Sending {count} logbook changes").replace("{count}", String(updateCount)));
      const result = await request("/api/trip-transfers/logbook-changes/send", { method: "POST", body: { recipientIds: recipients } });
      sentChanges = result.count || 0;
    }
    await refreshAfterSend();
    status([
      jobs.length ? translate("Sent {count} trip archive(s). {unknown} device inventory(s) were unknown.").replace("{count}", String(jobs.length)).replace("{unknown}", String(unknownCount.value)) : "",
      sentChanges ? translate("Sent {count} logbook changes.").replace("{count}", String(sentChanges)) : "",
    ].filter(Boolean).join(" · "), "success");
  } catch (error) {
    status(errorMessage(error, "Trip sync failed."), "error");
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
  els.logbookUpdates = document.querySelector("#tripTransferLogbookUpdates");
  els.logbookUpdatesSummary = document.querySelector("#tripTransferLogbookUpdatesSummary");
  els.logbookUpdateDetails = document.querySelector("#tripTransferLogbookUpdateDetails");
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
  els.logbookUpdates?.addEventListener("toggle", updateActionBar);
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
    else {
      devices = []; trips = []; inbox = []; logbookChanges = {}; logbookChangeDetails = {};
      logbookChangeDetailsKey = ""; logbookChangeDetailsLoadingKey = ""; logbookChangeDetailsErrorKey = ""; logbookChangeDetailsRequestId += 1;
    }
  });
}

