import { html, joinHtml, setHtml } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { locale, translate } from "./language.js";
import { calendarDate } from "./stats-calendar.js";
import { openSharedTripImportReview, requestSharedTripPreview } from "./shared-trip-import.js";

const MAX_INVENTORY_AGE_MS = 24 * 60 * 60 * 1000;
const els = {};
let deviceId = "";
let devices = [];
let trips = [];
let inbox = [];
let sent = [];
let busy = false;
let signedIn = false;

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

function showTransferProgress(trip, current, total) {
  if (!els.progress) return;
  els.progress.hidden = false;
  if (els.selectionSummary) els.selectionSummary.hidden = true;
  if (els.actions) els.actions.hidden = true;
  if (els.progressLabel) {
    els.progressLabel.textContent = translate("Sending trip {current}/{total}")
      .replace("{current}", String(current)).replace("{total}", String(total));
  }
  if (els.progressTitle) els.progressTitle.textContent = trip.title || translate("Untitled trip");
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

function tripStatusCells(trip, receivers) {
  return joinHtml(receivers.map(device => {
    const state = inventoryStatus(device, trip);
    return html`<td><span class="trip-transfer-status trip-transfer-status--${state.kind}" title="${ageLabel(device.inventoryUpdatedAt)}"><span class="trip-transfer-status-dot" aria-hidden="true"></span><span>${translate(state.label)}</span></span></td>`;
  }), "");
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
          <tr>
            <td class="trip-transfer-checkbox-column"><input type="checkbox" data-transfer-trip="${trip.localId}" aria-label="${translate("Select trip {trip}").replace("{trip}", trip.title || translate("Untitled trip"))}" /></td>
            <th scope="row"><span class="trip-transfer-trip-title">${trip.title || translate("Untitled trip")}</span></th>
            <td class="trip-transfer-date">${dateText(trip.date)}</td>
            ${tripStatusCells(trip, receivers)}
          </tr>
        `), "")}</tbody>
      </table>
    </div>
  ` : html`<p class="account-friend-empty">${translate("No trips to sync.")}</p>`);
}

function renderIncoming() {
  const items = inbox.filter(item => item && typeof item === "object");
  setHtml(els.inbox, items.length ? joinHtml(items.map(item => html`
    <div class="account-shared-trip-row trip-transfer-receipt">
      <span><strong>${item.title || translate("Incoming trip")}</strong><small>${dateText(item.date)} · ${translate(item.status || "pending")} · ${translate("Expires {date}").replace("{date}", dateText(item.expiresAt))}</small></span>
      <span class="account-shared-trip-actions">
        ${item.status === "pending" ? html`<button class="button secondary" type="button" data-transfer-review="${item.id}">${translate("Review trip")}</button>` : ""}
      </span>
    </div>
  `), "") : html`<p class="account-friend-empty">${translate("No incoming trips.")}</p>`);
}

function renderSent() {
  setHtml(els.sent, sent.length ? joinHtml(sent.map(item => html`
    <div class="account-shared-trip-row trip-transfer-receipt">
      <span><strong>${item.title || translate("Sent trip")}</strong><small>${dateText(item.date)} · ${translate("Expires {date}").replace("{date}", dateText(item.expiresAt))}</small>
        <span class="trip-transfer-delivery-list">${joinHtml((item.deliveries || []).map(delivery => {
          const target = devices.find(device => device.id === delivery.deviceId);
          return html`<span>${target?.name || delivery.deviceId}: ${translate(delivery.status || "pending")}</span>`;
        }), "")}</span>
      </span>
    </div>
  `), "") : html`<p class="account-friend-empty">${translate("No trips sent to devices.")}</p>`);
}

function render() {
  renderDevices();
  renderTrips();
  renderIncoming();
  renderSent();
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
    const [devicePayload, local, incoming, outgoing] = await Promise.all([
      request(`/api/trip-transfers/devices?${query}`),
      request("/api/trip-transfers/local"),
      request("/api/trip-transfers/inbox"),
      request("/api/trip-transfers/sent"),
    ]);
    devices = devicePayload.devices;
    deviceId = devicePayload.deviceId;
    trips = local.trips || [];
    inbox = incoming.transfers || [];
    sent = outgoing.transfers || [];
    const current = devices.find(item => item.id === deviceId);
    if (current && els.name) els.name.value = current.name || deviceName();
    render();
    for (const input of els.devices.querySelectorAll("[data-transfer-device]")) {
      input.checked = previousSelection.has(input.dataset.transferDevice);
    }
    updateActionBar();
    status("Device inventories and receipts updated.", "success");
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
      showTransferProgress(trip, index + 1, jobs.length);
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

async function reviewTransfer(button) {
  if (busy) return;
  const transferId = button.dataset.transferReview;
  if (!transferId) return;
  busy = true;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    const response = await protectedFetch(`/api/trip-transfers/${encodeURIComponent(transferId)}/download`);
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "The incoming trip is no longer available.");
    }
    const file = new File([await response.blob()], "trip-transfer.trip", { type: "application/zip" });
    const preview = await requestSharedTripPreview(file);
    openSharedTripImportReview(file, preview, null, transferId);
  } catch (error) {
    status(error.message || "Could not open the incoming trip.", "error");
  } finally {
    busy = false;
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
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
  els.actionBar = document.querySelector("#tripTransferActionBar");
  els.selectedCount = document.querySelector("#tripTransferSelectedCount");
  els.recipientSummary = document.querySelector("#tripTransferRecipientSummary");
  els.inbox = document.querySelector("#tripTransferInbox");
  els.sent = document.querySelector("#tripTransferSent");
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
  els.selectAll?.addEventListener("click", selectAllMissing);
  els.sendSelected?.addEventListener("click", () => sendTrips());
  els.sendAll?.addEventListener("click", () => sendTrips({ allMissing: true }));
  els.devices?.addEventListener("change", updateActionBar);
  els.trips?.addEventListener("change", updateActionBar);
  els.inbox?.addEventListener("click", event => {
    const button = event.target.closest("[data-transfer-review]");
    if (button) void reviewTransfer(button);
  });
  window.addEventListener("fishing-account-status-changed", event => {
    signedIn = Boolean(event.detail?.signedIn);
    els.panel.hidden = !event.detail?.signedIn;
    if (signedIn) void refresh();
    else { devices = []; trips = []; inbox = []; sent = []; }
  });
}

