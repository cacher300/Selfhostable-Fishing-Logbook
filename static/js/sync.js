// Logbook sync with the Great Lakes Trolling website.
//
// The server runs each sync in the background (backend/sync_service.py). This
// module shows the Settings controls, starts syncs (on load, shortly after
// each saved change, periodically while the page is visible, and every 30
// seconds while photos are on their way, another device is waiting or a
// pairing code is shown), polls their progress, and reloads the logbook when
// a sync brought in changes from another device.
import { html, joinHtml, setHtml } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { logbookRevision } from "./app-state.js";
import { exclusive, onCommitted, replaceState } from "./store.js";
import { renderAll } from "./dashboard.js";

const AFTER_EDIT_DELAY_MS = 5000;
const STARTUP_DELAY_MS = 1500;
const PERIODIC_SYNC_MS = 5 * 60 * 1000;
const RESUME_SYNC_AFTER_MS = 60 * 1000;
const POLL_MS = 1500;
// While photos are on their way or another device is waiting, sync again soon,
// but stop after this many follow-ups in a row without a transfer.
const FOLLOW_UP_MS = 30 * 1000;
const MAX_FOLLOW_UPS = 20;
const PAIRING_SYNC_MS = 30 * 1000;

const PHASES = {
  starting: "Starting sync",
  checking: "Checking for changes",
  "uploading-media": "Uploading photos and videos",
  uploading: "Uploading logbook",
  "downloading-media": "Downloading photos and videos",
  saving: "Saving changes",
};

const CONFLICT_KINDS = {
  "edited-both": "Changed on this computer and on another device.",
  "deleted-here": "Deleted on this computer but changed on another device, so it was kept.",
  "deleted-elsewhere": "Deleted on another device but changed on this computer, so it was kept.",
};

const syncEls = {};
let syncStatus = null;
let seenSyncAt = null;
let seenAttemptAt;
let pollTimer = 0;
let autoTimer = 0;
let followUpTimer = 0;
let followUps = 0;
let actionInProgress = false;
let pairing = null;
let pairingTimer = 0;
let pairingSyncAt = 0;

async function syncRequest(url, { method = "GET", body } = {}) {
  const options = { method, headers: { Accept: "application/json" } };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await protectedFetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Logbook sync failed.");
  return payload;
}

function setSyncMessage(text = "", type = "") {
  if (!syncEls.status) return;
  syncEls.status.textContent = text;
  syncEls.status.dataset.type = type;
}

function formatWhen(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function syncPhaseText(activity) {
  const label = PHASES[activity?.phase] || "Syncing";
  const total = Number(activity?.total);
  if (Number.isFinite(total) && total > 0) {
    return `${label} (${Math.min(Number(activity.done || 0) + 1, total)} of ${total})…`;
  }
  return `${label}…`;
}

export function syncResultText(result) {
  if (!result) return "";
  const parts = [];
  if (result.pulled) parts.push("received changes");
  if (result.pushed) parts.push("sent changes");
  if (result.uploadedMedia) parts.push(`uploaded ${plural(result.uploadedMedia, "file")}`);
  if (result.downloadedMedia) parts.push(`downloaded ${plural(result.downloadedMedia, "file")}`);
  if (!parts.length) return "Everything is up to date.";
  const text = parts.join(", ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

function joinNames(names) {
  if (names.length <= 1) return names[0] || "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function syncWaitingText(names) {
  const who = names?.length ? joinNames(names) : "your other device";
  return `Waiting for ${who} to share the latest changes. The website keeps changes for about a day, so open the Fishing Logbook on ${who} to send them again. Changes made here are kept and will sync then.`;
}

export function conflictValueText(conflict, side) {
  if (conflict[`${side}Deleted`]) return "Deleted";
  if (conflict[`${side}TooLarge`]) return "Too large to show";
  const value = conflict[`${side}Value`];
  if (value === null || value === undefined || value === "") return "Empty";
  if (Array.isArray(value)) return plural(value.length, "item");
  if (typeof value === "object") {
    const name = ["title", "name", "species", "label"].map((key) => value[key]).find((item) => typeof item === "string" && item.trim());
    return name ? `“${name.trim()}”` : "Changed record";
  }
  if (typeof value === "boolean") return value ? "On" : "Off";
  const text = String(value);
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

function summaryHtml(current) {
  const rows = [html`<div><strong>Syncing as ${current.deviceName || "this computer"}</strong><span>${current.serverUrl || ""}</span></div>`];
  if (current.running) {
    rows.push(html`<p class="logbook-sync-progress">${syncPhaseText(current.activity)}</p>`);
  } else if (current.lastError) {
    const when = formatWhen(current.lastAttemptAt);
    rows.push(html`<p class="logbook-sync-error">${when ? `Sync failed ${when}: ` : "Sync failed: "}${current.lastError}</p>`);
    if (current.needsReconnect) {
      rows.push(html`<p class="logbook-sync-error">This computer was removed from the synced logbook. Disconnect, then join again with a new pairing code.</p>`);
    }
  } else if (current.waitingFor?.length) {
    rows.push(html`<p class="logbook-sync-waiting">${syncWaitingText(current.waitingFor)}</p>`);
    rows.push(html`<p>If that device is lost, remove it under Devices, or choose Replace the synced logbook under Fix a sync problem to share this computer's copy instead.${current.lastSyncAt ? ` Last synced ${formatWhen(current.lastSyncAt)}.` : ""}</p>`);
  } else if (current.lastSyncAt) {
    rows.push(html`<p>Last synced ${formatWhen(current.lastSyncAt)}. ${syncResultText(current.lastResult)}</p>`);
  } else {
    rows.push(html`<p>Not synced yet.</p>`);
  }
  const messages = [...(current.warnings || []), ...(current.notes || [])];
  if (messages.length) {
    rows.push(html`<ul class="logbook-sync-messages">${joinHtml(messages.map((message) => html`<li>${message}</li>`))}</ul>`);
  }
  return joinHtml(rows);
}

function conflictHtml(conflict) {
  const keptLocal = conflict.kept === "local";
  const otherDevice = conflict.remoteDevice || "Other device";
  const canSwitch = !conflict[`${keptLocal ? "remote" : "local"}TooLarge`];
  return html`
    <article class="logbook-sync-conflict">
      <div>
        <strong>${conflict.label || "Logbook"}</strong>
        <span>${CONFLICT_KINDS[conflict.kind] || "Changed on more than one device."}</span>
      </div>
      <dl>
        <div><dt>This computer${keptLocal ? " (kept)" : ""}</dt><dd>${conflictValueText(conflict, "local")}</dd></div>
        <div><dt>${otherDevice}${keptLocal ? "" : " (kept)"}</dt><dd>${conflictValueText(conflict, "remote")}</dd></div>
      </dl>
      <div class="settings-row database-backup-actions">
        <button class="button secondary" type="button" data-sync-dismiss="${conflict.id}">OK</button>
        ${canSwitch ? html`<button class="button secondary" type="button" data-sync-resolve="${conflict.id}">${keptLocal ? `Use ${otherDevice}'s version` : "Use this computer's version"}</button>` : ""}
      </div>
    </article>
  `;
}

function conflictsHtml(conflicts) {
  if (!conflicts?.length) return "";
  return html`
    <div class="logbook-sync-conflicts-header">
      <strong>${plural(conflicts.length, "change")} to review</strong>
      <span>Both versions were changed. Sync kept one; you can switch to the other.</span>
      ${conflicts.length > 1 ? html`<button class="button secondary" type="button" data-sync-dismiss-all>Accept all</button>` : ""}
    </div>
    ${joinHtml([...conflicts].reverse().map(conflictHtml))}
  `;
}

function devicesHtml(payload) {
  const devices = payload?.devices || [];
  if (!devices.length) return html`<p>No devices.</p>`;
  const usage = payload.usage || {};
  const held = Number(usage.bytes || 0);
  const retention = Number(payload.retentionHours || 24);
  const usageText = `The website only passes changes between your devices. ${held
    ? `${(held / 1048576).toFixed(1)} MB is waiting there for devices that have not synced yet; it is deleted once they do, or after ${retention} hours.`
    : "Nothing is waiting there right now."}`;
  return html`
    <ul>
      ${joinHtml(devices.map((device) => html`
        <li>
          <div>
            <strong>${device.name}${device.current ? " (this computer)" : ""}</strong>
            <span>${device.platform}${device.lastSeenAt ? ` · last seen ${formatWhen(device.lastSeenAt)}` : ""}${device.upToDate === false ? " · has not received the latest changes" : ""}</span>
          </div>
          ${device.current ? "" : html`<button class="button secondary" type="button" data-sync-remove-device="${device.id}" data-sync-device-name="${device.name}">Remove</button>`}
        </li>
      `))}
    </ul>
    <p>${usageText}</p>
  `;
}

function renderPairing() {
  if (!syncEls.pairing) return;
  if (!pairing) {
    syncEls.pairing.hidden = true;
    setHtml(syncEls.pairing, "");
    return;
  }
  const remaining = Math.max(0, Math.round((new Date(pairing.expiresAt).getTime() - Date.now()) / 1000));
  if (!remaining) {
    pairing = null;
    clearInterval(pairingTimer);
    renderPairing();
    return;
  }
  // Sync while the code is open so the joining device gets this computer's
  // copy and the photos it asks for without waiting for the periodic sync.
  if (Date.now() - pairingSyncAt >= PAIRING_SYNC_MS) {
    pairingSyncAt = Date.now();
    startSync(undefined, { automatic: true });
  }
  syncEls.pairing.hidden = false;
  setHtml(syncEls.pairing, html`
    <p>On your phone or other computer, open Logbook Sync, choose Join, and enter this code:</p>
    <output class="logbook-sync-code" aria-label="Pairing code">${pairing.code}</output>
    <span>Expires in ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}. It can be used once.</span>
  `);
}

function render() {
  const current = syncStatus;
  if (!syncEls.setup || !current) return;
  const connected = Boolean(current.connected);
  syncEls.setup.hidden = connected;
  syncEls.connected.hidden = !connected;
  if (!connected) {
    if (syncEls.deviceName && !syncEls.deviceName.value) syncEls.deviceName.value = current.defaultDeviceName || "";
    return;
  }
  setHtml(syncEls.summary, summaryHtml(current));
  setHtml(syncEls.conflicts, conflictsHtml(current.conflicts));
  const busy = Boolean(current.running);
  syncEls.syncNowButton.disabled = busy || actionInProgress;
  syncEls.syncNowButton.classList.toggle("is-loading", busy);
  syncEls.syncNowButton.setAttribute("aria-busy", String(busy));
  for (const button of [syncEls.useRemoteButton, syncEls.useLocalButton]) {
    if (button) button.disabled = busy || actionInProgress;
  }
}

async function refreshLogbook() {
  await exclusive(async () => {
    const response = await fetch("/api/logbook");
    if (!response.ok) throw new Error("Sync finished, but the logbook could not be reloaded. Reload the page.");
    const revision = response.headers.get("ETag") || "";
    if (revision && revision === logbookRevision) return;
    replaceState(await response.json(), { revision });
    renderAll();
  });
}

function scheduleFollowUp(current) {
  clearTimeout(followUpTimer);
  const result = current.lastResult || {};
  if (current.lastError || !result.pendingTransfers) {
    followUps = 0;
    return;
  }
  if (result.changed || result.uploadedMedia || result.downloadedMedia) followUps = 0;
  if (followUps >= MAX_FOLLOW_UPS) return;
  followUps += 1;
  followUpTimer = setTimeout(() => startSync(undefined, { automatic: true }), FOLLOW_UP_MS);
}

async function applyStatus(next) {
  syncStatus = next;
  clearTimeout(pollTimer);
  if (next.running) pollTimer = setTimeout(loadStatus, POLL_MS);
  const attemptAt = next.lastAttemptAt || null;
  if (!next.running && attemptAt !== seenAttemptAt) {
    // The first status after page load is an old sync; the startup sync covers it.
    if (seenAttemptAt !== undefined) scheduleFollowUp(next);
    seenAttemptAt = attemptAt;
  }
  const lastSyncAt = next.lastSyncAt || null;
  if (!next.running && lastSyncAt !== seenSyncAt) {
    seenSyncAt = lastSyncAt;
    // Reload only when a sync saved a newer copy than the one on this page;
    // before startup has loaded the logbook there is nothing to replace.
    if (next.lastResult?.pulled && logbookRevision && next.localRevision && next.localRevision !== logbookRevision) {
      try {
        await refreshLogbook();
      } catch (error) {
        setSyncMessage(error.message, "error");
      }
    }
  }
  render();
}

async function loadStatus() {
  try {
    await applyStatus(await syncRequest("/api/sync"));
  } catch (error) {
    console.warn("Logbook sync status is unavailable.", error);
  }
}

async function startSync(strategy, { automatic = false } = {}) {
  if (!syncStatus?.connected) return;
  if (automatic && (syncStatus.running || syncStatus.needsReconnect)) return;
  try {
    await applyStatus(await syncRequest("/api/sync/run", { method: "POST", body: strategy ? { strategy } : {} }));
    if (!automatic) setSyncMessage("");
  } catch (error) {
    if (automatic) {
      console.warn("Automatic logbook sync could not start.", error);
      return;
    }
    setSyncMessage(error.message, "error");
  }
}

function scheduleAutomaticSync(delay) {
  if (!syncStatus?.connected) return;
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => startSync(undefined, { automatic: true }), delay);
}

async function runAction(work, button) {
  if (actionInProgress) return;
  actionInProgress = true;
  if (button) button.disabled = true;
  render();
  try {
    await work();
  } catch (error) {
    setSyncMessage(error.message || "Logbook sync failed.", "error");
  } finally {
    actionInProgress = false;
    if (button) button.disabled = false;
    render();
  }
}

function deviceName() {
  return syncEls.deviceName?.value.trim() || syncStatus?.defaultDeviceName || "";
}

async function createVault() {
  await runAction(async () => {
    setSyncMessage("Creating your synced logbook…");
    await applyStatus(await syncRequest("/api/sync/create", { method: "POST", body: { deviceName: deviceName() } }));
    setSyncMessage("Your synced logbook is ready. Choose Add a device and keep this page open while your phone joins.", "success");
  }, syncEls.createButton);
}

async function joinVault() {
  const code = syncEls.codeInput?.value.trim() || "";
  if (!code) {
    setSyncMessage("Enter the pairing code shown on your other device.", "error");
    syncEls.codeInput?.focus();
    return;
  }
  const strategy = document.querySelector("input[name='logbookSyncJoinStrategy']:checked")?.value || "merge";
  if (strategy === "use-remote" && !confirm("Replace this computer's logbook with the synced logbook? Records only on this computer will be removed.")) return;
  await runAction(async () => {
    setSyncMessage("Joining…");
    await applyStatus(await syncRequest("/api/sync/pair", { method: "POST", body: { code, deviceName: deviceName(), strategy } }));
    if (syncEls.codeInput) syncEls.codeInput.value = "";
    setSyncMessage("Connected. Your logbooks are syncing.", "success");
  }, syncEls.joinButton);
}

async function showPairingCode() {
  await runAction(async () => {
    pairing = await syncRequest("/api/sync/pairing-code", { method: "POST", body: {} });
    // Creating the code started a sync on the server.
    pairingSyncAt = Date.now();
    clearInterval(pairingTimer);
    pairingTimer = setInterval(renderPairing, 1000);
    renderPairing();
    setSyncMessage("");
    loadStatus();
  }, syncEls.pairButton);
}

async function loadDevices() {
  if (!syncEls.devices || !syncStatus?.connected) return;
  setHtml(syncEls.devices, html`<p>Loading devices…</p>`);
  try {
    setHtml(syncEls.devices, devicesHtml(await syncRequest("/api/sync/devices")));
  } catch (error) {
    setHtml(syncEls.devices, html`<p class="logbook-sync-error">${error.message}</p>`);
  }
}

async function removeDevice(button) {
  const name = button.dataset.syncDeviceName || "this device";
  if (!confirm(`Remove ${name} from the synced logbook? Its own copy of the logbook stays on it but stops syncing.`)) return;
  await runAction(async () => {
    await syncRequest(`/api/sync/devices/${encodeURIComponent(button.dataset.syncRemoveDevice)}`, { method: "DELETE" });
    await loadDevices();
  }, button);
}

async function disconnect() {
  if (!confirm("Stop syncing this computer? Its logbook stays here, but changes will no longer sync.")) return;
  await runAction(async () => {
    const result = await syncRequest("/api/sync/disconnect", { method: "POST", body: {} });
    pairing = null;
    clearInterval(pairingTimer);
    renderPairing();
    await applyStatus(result);
    setSyncMessage(result.warning || "This computer no longer syncs.", result.warning ? "error" : "success");
  }, syncEls.disconnectButton);
}

async function replaceSide(strategy) {
  const message = strategy === "use-remote"
    ? "Replace this computer's logbook with the synced logbook? Changes that exist only on this computer will be lost."
    : "Replace the synced logbook with this computer's logbook? Changes that exist only on your other devices will be lost when they sync.";
  if (!confirm(message)) return;
  await runAction(() => startSync(strategy));
}

async function dismissConflict(conflictId) {
  await runAction(async () => {
    const body = conflictId ? { id: conflictId } : { all: true };
    await applyStatus(await syncRequest("/api/sync/conflicts/dismiss", { method: "POST", body }));
  });
}

async function resolveConflict(conflictId) {
  await runAction(async () => {
    await applyStatus(await syncRequest("/api/sync/conflicts/resolve", { method: "POST", body: { id: conflictId } }));
    await refreshLogbook();
    setSyncMessage("Switched to the other version.", "success");
  });
}

export function setup() {
  const panel = document.querySelector(".logbook-sync");
  if (!panel || location.protocol === "file:") return;
  Object.assign(syncEls, {
    setup: document.querySelector("#logbookSyncSetup"),
    connected: document.querySelector("#logbookSyncConnected"),
    deviceName: document.querySelector("#logbookSyncDeviceName"),
    createButton: document.querySelector("#logbookSyncCreateButton"),
    codeInput: document.querySelector("#logbookSyncCodeInput"),
    joinButton: document.querySelector("#logbookSyncJoinButton"),
    summary: document.querySelector("#logbookSyncSummary"),
    syncNowButton: document.querySelector("#logbookSyncNowButton"),
    pairButton: document.querySelector("#logbookSyncPairButton"),
    disconnectButton: document.querySelector("#logbookSyncDisconnectButton"),
    pairing: document.querySelector("#logbookSyncPairing"),
    conflicts: document.querySelector("#logbookSyncConflicts"),
    devicesDetails: document.querySelector("#logbookSyncDevicesDetails"),
    devices: document.querySelector("#logbookSyncDevices"),
    useRemoteButton: document.querySelector("#logbookSyncUseRemoteButton"),
    useLocalButton: document.querySelector("#logbookSyncUseLocalButton"),
    status: document.querySelector("#logbookSyncStatus"),
  });

  syncEls.createButton?.addEventListener("click", createVault);
  syncEls.joinButton?.addEventListener("click", joinVault);
  syncEls.codeInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") joinVault();
  });
  syncEls.syncNowButton?.addEventListener("click", () => runAction(() => startSync()));
  syncEls.pairButton?.addEventListener("click", showPairingCode);
  syncEls.disconnectButton?.addEventListener("click", disconnect);
  syncEls.useRemoteButton?.addEventListener("click", () => replaceSide("use-remote"));
  syncEls.useLocalButton?.addEventListener("click", () => replaceSide("use-local"));
  syncEls.devicesDetails?.addEventListener("toggle", () => {
    if (syncEls.devicesDetails.open) loadDevices();
  });
  panel.addEventListener("click", (event) => {
    const dismiss = event.target.closest("[data-sync-dismiss]");
    if (dismiss) return dismissConflict(dismiss.dataset.syncDismiss);
    if (event.target.closest("[data-sync-dismiss-all]")) return dismissConflict(null);
    const resolve = event.target.closest("[data-sync-resolve]");
    if (resolve) return resolveConflict(resolve.dataset.syncResolve);
    const remove = event.target.closest("[data-sync-remove-device]");
    if (remove) return removeDevice(remove);
    return undefined;
  });

  onCommitted(() => scheduleAutomaticSync(AFTER_EDIT_DELAY_MS));
  setInterval(() => {
    if (document.visibilityState === "visible") startSync(undefined, { automatic: true });
  }, PERIODIC_SYNC_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !syncStatus?.connected) return;
    const last = Date.parse(syncStatus.lastAttemptAt || syncStatus.lastSyncAt || "") || 0;
    if (Date.now() - last > RESUME_SYNC_AFTER_MS) scheduleAutomaticSync(0);
    else loadStatus();
  });

  setTimeout(() => {
    loadStatus().then(() => scheduleAutomaticSync(0));
  }, STARTUP_DELAY_MS);
}
