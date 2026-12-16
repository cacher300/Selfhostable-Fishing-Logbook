// Logbook sync with the Great Lakes Trolling website.
//
// The server runs each sync in the background (backend/sync_service.py). This
// module shows the Settings controls, starts a sync only when one of them is
// used (Start syncing, Join, Sync now, Add a device or a conflict switch),
// polls its progress, and reloads the logbook when a sync brought in
// changes from another device. Nothing syncs on its own.
import { html, joinHtml, setHtml } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { logbookRevision } from "./app-state.js";
import { exclusive, replaceState } from "./store.js";
import { renderAll } from "./dashboard.js";
import { locale, language, translate, translateMetricLabel } from "./language.js";
import QRCode from "qrcode";

const POLL_MS = 1500;

const PHASES = {
  starting: "Starting sync",
  checking: "Checking for changes",
  "uploading-media": "Uploading photos and videos",
  uploading: "Uploading logbook",
  "downloading-media": "Downloading photos and videos",
  saving: "Saving changes",
};

const CONFLICT_KINDS = {
  "edited-both": "Changed on both devices.",
  "deleted-here": "Deleted on this computer but changed on another device, so it was kept.",
  "deleted-elsewhere": "Deleted on another device but changed on this computer, so it was kept.",
};

const syncEls = {};
let syncStatus = null;
let seenRevision = null;
let pollTimer = 0;
let actionInProgress = false;
let pairing = null;
let pairingQr = "";
let pairingTimer = 0;
let accountFlow = null;
let accountPollTimer = 0;
let accountStatus = null;
let accountMessage = "";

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
  syncEls.status.textContent = translate(text);
  syncEls.status.dataset.type = type;
}

function formatWhen(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(locale());
}

function plural(count, noun) {
  const translated = language() === "fr" && noun === "item"
    ? translate(count === 1 ? "item" : "items")
    : language() === "fr" && noun === "file"
      ? translate(count === 1 ? "file" : "files")
      : `${noun}${count === 1 ? "" : "s"}`;
  return `${count} ${translated}`;
}

export function syncPhaseText(activity) {
  const label = translate(PHASES[activity?.phase] || "Syncing");
  const total = Number(activity?.total);
  if (Number.isFinite(total) && total > 0) {
    const completed = Math.min(Number(activity.done || 0) + 1, total);
    return language() === "fr" ? `${label} (${completed} sur ${total})…` : `${label} (${completed} of ${total})…`;
  }
  return `${label}…`;
}

const PENDING_TEXT = "Some photos, videos or changes are still on their way between your devices. Choose Sync now again after your other devices have synced.";

export function syncResultText(result) {
  if (!result) return "";
  const next = result.pendingTransfers ? translate(PENDING_TEXT) : result.nextDevices?.length
    ? translate("Next, choose Sync now on {devices}.").replace("{devices}", () => joinNames(result.nextDevices)) : "";
  const parts = [];
  if (language() === "fr") {
    if (result.pulled) parts.push("modifications reçues");
    if (result.pushed) parts.push("modifications envoyées");
    if (result.uploadedMedia) parts.push(`${result.uploadedMedia} ${result.uploadedMedia === 1 ? "fichier téléversé" : "fichiers téléversés"}`);
    if (result.downloadedMedia) parts.push(`${result.downloadedMedia} ${result.downloadedMedia === 1 ? "fichier téléchargé" : "fichiers téléchargés"}`);
  } else {
    if (result.pulled) parts.push("received changes");
    if (result.pushed) parts.push("sent changes");
    if (result.uploadedMedia) parts.push(`uploaded ${plural(result.uploadedMedia, "file")}`);
    if (result.downloadedMedia) parts.push(`downloaded ${plural(result.downloadedMedia, "file")}`);
  }
  if (!parts.length) return next || translate("Everything is up to date.");
  const text = parts.join(", ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.${next ? ` ${next}` : ""}`;
}

const syncRecordNouns = [
  "Rod/reel combo", "Rod and reel", "Fishing spot", "Lost fish", "Setup line", "Queued item",
  "Trolling spread", "Saved setup", "Line history", "Checklist", "Experiment", "Expedition",
  "Waterbody", "Variant", "Launch", "Person", "Catch", "Drift", "Spot", "Lure", "Flasher", "Reel", "Rod", "Item"
];

function syncRecordText(value) {
  const text = String(value || "");
  const direct = translate(text);
  if (direct !== text) return direct;
  return syncRecordNouns.reduce((result, noun) => {
    const localized = translate(noun);
    if (localized === noun) return result;
    const escaped = noun.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return result.replace(new RegExp(`(^|[›,]\\s*)${escaped}(?=\\s+“)`, "g"), (_match, prefix) => `${prefix}${localized}`);
  }, text);
}

function syncFieldLabel(value) {
  const label = String(value || "").replace(/_/g, " ").trim();
  const sentenceCase = label ? label[0].toUpperCase() + label.slice(1).toLowerCase() : label;
  const titleCase = label.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
  for (const candidate of [label, sentenceCase, titleCase]) {
    const localized = translateMetricLabel(candidate);
    if (localized !== candidate) return localized;
  }
  return sentenceCase;
}

function syncChangeField(value) {
  const separator = value.indexOf(": ");
  if (separator < 0) return syncRecordText(value);
  const rawLabel = value.slice(0, separator);
  const rawValue = value.slice(separator + 2);
  const label = rawLabel.toLowerCase() === "order"
    ? translate("Order")
    : rawLabel.split(" › ").map(syncFieldLabel).join(" › ");
  const details = rawLabel.toLowerCase() === "order"
    ? syncRecordText(rawValue)
    : rawValue.split(" → ").map((item) => {
      const trimmed = item.trim();
      const localized = translate(trimmed);
      return localized !== trimmed ? localized : trimmed;
    }).join(" → ");
  return `${label}: ${details}`;
}

function syncChangeText(change) {
  const record = syncRecordText(change.record);
  const fields = (change.fields || []).map(syncChangeField).join("; ");
  if (change.action === "added") return `${translate("Added")} ${record}`;
  if (change.action === "removed") return `${translate("Removed")} ${record}`;
  if (change.action === "reordered") return `${translate("Reordered")} ${record}: ${fields}`;
  return `${translate("Updated")} ${record}: ${fields}`;
}

function syncNoteText(value) {
  const text = String(value || "");
  const direct = translate(text);
  if (direct !== text) return direct;
  let match = text.match(/^Kept (.+) because other records still use it\.$/);
  if (match) {
    const record = match[1].replace(/^([a-z])/, (letter) => letter.toUpperCase());
    return translate("Kept {record} because other records still use it.").replace("{record}", syncRecordText(record));
  }
  match = text.match(/^Renamed (.+) “([^”]*)” to “([^”]*)” because both devices used that name\.$/);
  if (match) {
    const record = match[1].replace(/^([a-z])/, (letter) => letter.toUpperCase());
    return translate("Renamed {record} “{old}” to “{new}” because both devices used that name.")
      .replace("{record}", translate(record)).replace("{old}", match[2]).replace("{new}", match[3]);
  }
  match = text.match(/^(\d+) more conflicting changes were resolved automatically but not listed\.$/);
  if (match) return translate("{count} more conflicting changes were resolved automatically but not listed.").replace("{count}", match[1]);
  match = text.match(/^(.+) is larger than (\d+) MB and was not synced\.$/);
  if (match) return translate("{filename} is larger than {size} MB and was not synced.").replace("{filename}", match[1]).replace("{size}", match[2]);
  match = text.match(/^(.+) was not synced: (.+)$/);
  if (match) return translate("{filename} was not synced: {error}").replace("{filename}", match[1]).replace("{error}", translate(match[2]));
  match = text.match(/^(.+) Photos and videos still to send: (\d+)\.$/);
  if (match) return `${translate(match[1])} ${translate("Photos and videos still to send: {count}.").replace("{count}", match[2])}`;
  match = text.match(/^(\d+) photo or video file\(s\) are not on the website right now\. They will download after a device that has them syncs\.$/);
  if (match) return translate("{count} photo or video file(s) are not on the website right now. They will download after a device that has them syncs.").replace("{count}", match[1]);
  return text;
}

function syncChangeGroup(title, changes) {
  return html`<div><strong>${translate(title)} (${changes.length} ${translate(changes.length === 1 ? "entry" : "entries")})</strong>${changes.length
    ? html`<ul class="logbook-sync-change-list">${joinHtml(changes.map(change => html`<li>${syncChangeText(change)}</li>`))}</ul>`
    : html`<p>${translate("No logbook changes.")}</p>`}</div>`;
}

function syncMediaGroup(title, count, files) {
  return html`<div><strong>${translate(title)} (${count})</strong>${files?.length
    ? html`<ul class="logbook-sync-change-list">${joinHtml(files.map(file => html`<li>${file}</li>`))}</ul>`
    : html`<p>${translate(count ? "File names are unavailable for this sync." : "No files transferred.")}</p>`}</div>`;
}

function changeSummaryHtml(result) {
  if (!result) return "";
  const { sent = [], received = [] } = result.changeSummary || {};
  return html`<details><summary><strong>${translate("Latest sync change summary")}</strong></summary>
    <div class="logbook-sync-change-summary">
    ${result.waiting ? html`<p>${translate("Waiting for another device to share its latest copy. Any work completed before waiting is listed below.")}</p>` : !result.changeSummary ? html`<p>${translate("Detailed changes will appear after the next sync.")}</p>` : ""}
    ${syncMediaGroup("Photos/videos sent", Number(result.uploadedMedia || 0), result.uploadedFiles)}
    ${syncMediaGroup("Photos/videos received", Number(result.downloadedMedia || 0), result.downloadedFiles)}
    ${!result.changeSummary ? "" : syncChangeGroup("Sent to the shared logbook", sent)}
    ${!result.changeSummary ? "" : syncChangeGroup("Applied to this computer", received)}
  </div></details>`;
}

function joinNames(names) {
  if (names.length <= 1) return names[0] || "";
  return `${names.slice(0, -1).join(", ")} ${language() === "fr" ? "et" : "and"} ${names[names.length - 1]}`;
}

export function syncWaitingText(names) {
  const who = names?.length ? joinNames(names) : translate("your other device");
  if (language() === "fr") return `En attente de la synchronisation de ${who}. Cliquez sur ${translate("Sync now")} sur ${who}, puis ici. Les modifications faites ici restent enregistrées et seront également synchronisées. Les modifications en ligne sont conservées environ un jour.`;
  return `Waiting for ${who} to sync first. Click Sync now on ${who}, then here. Changes here stay saved and will sync too. Online changes are kept for about a day.`;
}

export function conflictValueText(conflict, side) {
  if (conflict[`${side}Deleted`]) return translate("Deleted");
  if (conflict[`${side}TooLarge`]) return translate("Too large to show");
  const value = conflict[`${side}Value`];
  if (value === null || value === undefined || value === "") return translate("Empty");
  if (Array.isArray(value)) return plural(value.length, "item");
  if (typeof value === "object") {
    const name = ["title", "name", "species", "label"].map((key) => value[key]).find((item) => typeof item === "string" && item.trim());
    return name ? `“${name.trim()}”` : translate("Changed record");
  }
  if (typeof value === "boolean") return translate(value ? "On" : "Off");
  const text = String(value);
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

function summaryHtml(current) {
  const rows = [html`<div><strong>${translate("Syncing as")} ${current.deviceName || translate("this computer")}</strong><span>${current.serverUrl || ""}</span></div>`];
  if (current.running) {
    rows.push(html`<p class="logbook-sync-progress">${syncPhaseText(current.activity)}</p>`);
  } else if (current.lastError) {
    const when = formatWhen(current.lastAttemptAt);
    rows.push(html`<p class="logbook-sync-error">${when ? `${translate("Sync failed")} ${when}: ` : `${translate("Sync failed")}: `}${translate(current.lastError)}</p>`);
    if (current.needsReconnect) {
      rows.push(html`<p class="logbook-sync-error">${translate("This computer was removed from the synced logbook. Disconnect, then join again with a new pairing code.")}</p>`);
    }
  } else if (current.waitingFor?.length) {
    rows.push(html`<p class="logbook-sync-waiting">${syncWaitingText(current.waitingFor)}</p>`);
    rows.push(html`<p>${translate("If that device is lost, export a backup before removing it under Devices.")}${current.lastSyncAt ? ` ${translate("Last synced")} ${formatWhen(current.lastSyncAt)}.` : ""}</p>`);
  } else if (current.localRevision && logbookRevision && current.localRevision !== logbookRevision) {
    rows.push(html`<p class="logbook-sync-waiting">${translate("Changes saved here. Choose Sync now to send them.")}</p>`);
  } else if (current.lastSyncAt) {
    rows.push(html`<p>${translate("Last synced")} ${formatWhen(current.lastSyncAt)}. ${syncResultText(current.lastResult)}</p>`);
  } else {
    rows.push(html`<p>${translate("Not synced yet.")}</p>`);
  }
  const messages = [...(current.warnings || []), ...(current.notes || [])];
  if (messages.length) {
    rows.push(html`<ul class="logbook-sync-messages">${joinHtml(messages.map((message) => html`<li>${syncNoteText(message)}</li>`))}</ul>`);
  }
  return joinHtml(rows);
}

function conflictHtml(conflict) {
  const keptLocal = conflict.kept === "local";
  const otherDevice = conflict.remoteDevice || translate("Other device");
  const deletesTrip = conflict.path?.[0] === "trips" && conflict.path.length === 2 && conflict[keptLocal ? "remoteDeleted" : "localDeleted"];
  const canSwitch = !deletesTrip && !conflict[`${keptLocal ? "remote" : "local"}TooLarge`];
  return html`
    <article class="logbook-sync-conflict">
      <div>
        <strong>${syncRecordText(conflict.label || translate("Logbook"))}</strong>
        <span>${translate(CONFLICT_KINDS[conflict.kind] || "Changed on more than one device.")}</span>
      </div>
      <dl>
        <div><dt>${translate("This computer")}${keptLocal ? ` (${translate("kept")})` : ""}</dt><dd>${conflictValueText(conflict, "local")}</dd></div>
        <div><dt>${otherDevice}${keptLocal ? "" : ` (${translate("kept")})`}</dt><dd>${conflictValueText(conflict, "remote")}</dd></div>
      </dl>
      <div class="settings-row database-backup-actions">
        <button class="button secondary" type="button" data-sync-dismiss="${conflict.id}">${translate("OK")}</button>
        ${canSwitch ? html`<button class="button secondary" type="button" data-sync-resolve="${conflict.id}">${language() === "fr"
          ? keptLocal ? `Utiliser la version de ${otherDevice}` : "Utiliser la version de cet ordinateur"
          : keptLocal ? `Use ${otherDevice}'s version` : "Use this computer's version"}</button>` : ""}
      </div>
    </article>
  `;
}

function conflictsHtml(conflicts) {
  if (!conflicts?.length) return "";
  return html`
    <div class="logbook-sync-conflicts-header">
      <strong>${language() === "fr" ? `${conflicts.length} ${translate(conflicts.length === 1 ? "change" : "changes")} à vérifier` : `${plural(conflicts.length, "change")} to review`}</strong>
      <span>${translate("Choose the version you want to keep.")}</span>
      ${conflicts.length > 1 ? html`<button class="button secondary" type="button" data-sync-dismiss-all>${translate("Accept all")}</button>` : ""}
    </div>
    ${joinHtml([...conflicts].reverse().map(conflictHtml))}
  `;
}

function devicesHtml(payload, actionsDisabled = false) {
  const devices = payload?.devices || [];
  if (!devices.length) return html`<p>${translate("No devices.")}</p>`;
  const usage = payload.usage || {};
  const held = Number(usage.bytes || 0);
  const retention = Number(payload.retentionHours || 24);
  const usageText = language() === "fr"
    ? `Le site ne fait que transmettre les modifications entre vos appareils. ${held
      ? `${(held / 1048576).toFixed(1)} Mo attendent les appareils qui ne se sont pas encore synchronisés ; ces données sont supprimées après leur synchronisation ou au bout de ${retention} heures.`
      : "Aucune donnée n’est en attente pour le moment."}`
    : `The website only passes changes between your devices. ${held
      ? `${(held / 1048576).toFixed(1)} MB is waiting there for devices that have not synced yet; it is deleted once they do, or after ${retention} hours.`
      : "Nothing is waiting there right now."}`;
  return html`
    <ul>
      ${joinHtml(devices.map((device) => html`
        <li>
          <div>
            <strong>${device.name}${device.current ? ` (${translate("this computer")})` : ""}</strong>
            <span>${device.platform}${device.lastSeenAt ? ` · ${translate("last seen")} ${formatWhen(device.lastSeenAt)}` : ""}${device.upToDate === false ? ` · ${translate("has not received the latest changes")}` : ""}</span>
          </div>
          ${device.current ? "" : html`<button class="button secondary" type="button" data-sync-remove-device="${device.id}" data-sync-device-name="${device.name}" ${actionsDisabled ? "disabled" : ""}>${translate("Remove")}</button>`}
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
    pairingQr = "";
    syncEls.pairing.dataset.pairingCode = "";
    setHtml(syncEls.pairing, "");
    return;
  }
  const remaining = Math.max(0, Math.round((new Date(pairing.expiresAt).getTime() - Date.now()) / 1000));
  if (!remaining) {
    pairing = null;
    pairingQr = "";
    clearInterval(pairingTimer);
    renderPairing();
    return;
  }
  syncEls.pairing.hidden = false;
  const timeLeft = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
  const expiryText = language() === "fr" ? `Expire dans ${timeLeft}.` : `Expires in ${timeLeft}.`;
  const existingExpiry = syncEls.pairing.querySelector("[data-pairing-expires]");
  if (syncEls.pairing.dataset.pairingCode === pairing.code && existingExpiry) {
    existingExpiry.textContent = expiryText;
    return;
  }
  setHtml(syncEls.pairing, html`
    <p>${translate("On Mobile, tap Scan QR code. On Desktop, enter the code:")}</p>
    <div class="logbook-sync-pairing-methods">
      <div class="logbook-sync-pairing-code">
        <span>${translate("Pairing code")}</span>
        <output class="logbook-sync-code" aria-label="${translate("Pairing code")}">${pairing.code}</output>
      </div>
      ${pairingQr ? html`<img class="logbook-sync-pairing-qr" src="${pairingQr}" alt="${translate("QR code for pairing code")}" />` : ""}
    </div>
    <span><span data-pairing-expires>${expiryText}</span> ${translate("Use it once.")}</span>
    <span>${translate("After it joins, click Sync now here, then on the new device.")}</span>
  `);
  syncEls.pairing.dataset.pairingCode = pairing.code;
}

function render() {
  const current = syncStatus;
  if (!syncEls.setup || !current) return;
  renderAccount();
  const connected = Boolean(current.connected);
  syncEls.setup.hidden = connected;
  syncEls.connected.hidden = !connected;
  if (!connected) {
    if (syncEls.deviceName && !syncEls.deviceName.value) syncEls.deviceName.value = current.defaultDeviceName || "";
    return;
  }
  setHtml(syncEls.summary, summaryHtml(current));
  if (syncEls.changes) setHtml(syncEls.changes, current.running || current.lastError ? "" : changeSummaryHtml(current.lastResult));
  setHtml(syncEls.conflicts, conflictsHtml(current.conflicts));
  const busy = Boolean(current.running);
  const actionsDisabled = busy || actionInProgress;
  syncEls.syncNowButton.disabled = actionsDisabled;
  syncEls.syncNowButton.classList.toggle("is-loading", busy);
  syncEls.syncNowButton.setAttribute("aria-busy", String(busy));
  if (syncEls.recoverBaseButton) syncEls.recoverBaseButton.hidden = !current.baseRevision;
  if (syncEls.recoverPreviousButton) syncEls.recoverPreviousButton.hidden = !current.hasRecovery;
  for (const button of [syncEls.pairButton, syncEls.disconnectButton, syncEls.recoverBaseButton, syncEls.recoverPreviousButton]) {
    if (button) button.disabled = actionsDisabled;
  }
  syncEls.conflicts?.querySelectorAll("button").forEach(button => { button.disabled = actionsDisabled; });
  syncEls.devices?.querySelectorAll("[data-sync-remove-device]").forEach(button => { button.disabled = actionsDisabled; });
}

function renderAccount() {
  const signedIn = Boolean(accountStatus?.signedIn);
  const connected = Boolean(syncStatus?.connected);
  if (syncEls.accountStatus) {
    syncEls.accountStatus.textContent = accountMessage
      ? translate(accountMessage)
      : signedIn
        ? language() === "fr"
          ? `Connecté${accountStatus.account?.username ? ` en tant que ${accountStatus.account.username}` : ""}. ${translate("Local logbook data stays here until you connect it.")}`
          : `Signed in${accountStatus.account?.username ? ` as ${accountStatus.account.username}` : ""}. Local logbook data stays here until you connect it.`
        : translate(accountStatus?.message || "Not signed in. Your local logbook remains available.");
  }
  if (syncEls.accountSignInButton) syncEls.accountSignInButton.hidden = signedIn;
  if (syncEls.accountSignOutButton) syncEls.accountSignOutButton.hidden = !signedIn;
  if (syncEls.accountConnectButton) syncEls.accountConnectButton.hidden = !signedIn || connected;
  if (syncEls.accountClaimButton) syncEls.accountClaimButton.hidden = !signedIn || !connected || Boolean(syncStatus?.accountOwned);
  if (syncEls.accountVerification) {
    syncEls.accountVerification.hidden = !accountFlow;
    if (accountFlow) {
      setHtml(syncEls.accountVerification, html`
        <p>${translate("Open the Great Lakes Trolling sign-in page and approve this computer. The code expires in")} ${Math.max(0, Math.ceil((accountFlow.expiresAt - Date.now()) / 1000))} ${translate("seconds.")}</p>
        <p>${translate("Code:")} <strong>${accountFlow.userCode}</strong></p>
        <a href="${accountFlow.verificationUrl}" target="_blank" rel="noopener noreferrer">${translate("Open sign-in page")}</a>
      `);
    }
  }
}

async function loadAccountStatus() {
  try {
    accountStatus = await syncRequest("/api/sync/account");
    accountMessage = accountStatus.message || "";
  } catch (error) {
    accountStatus = { signedIn: false };
    accountMessage = language() === "fr" ? `État du compte indisponible : ${error.message}` : `Account status is unavailable: ${error.message}`;
  }
  render();
}

async function pollAccountSignin() {
  if (!accountFlow) return;
  if (Date.now() >= accountFlow.expiresAt) {
    accountFlow = null;
    accountMessage = translate("The sign-in request expired. Start again to sign in.");
    render();
    return;
  }
  try {
    const result = await syncRequest("/api/sync/account/device-token", {
      method: "POST",
      body: { deviceCode: accountFlow.deviceCode },
    });
    if (result.status === "authorization_pending") {
      accountPollTimer = setTimeout(pollAccountSignin, accountFlow.interval * 1000);
      return;
    }
    accountFlow = null;
    clearTimeout(accountPollTimer);
    accountStatus = { signedIn: true, account: result.account };
    accountMessage = language() === "fr"
      ? `Connecté${result.account?.username ? ` en tant que ${result.account.username}` : ""}. Aucune donnée du carnet local n’a été téléversée.`
      : `Signed in${result.account?.username ? ` as ${result.account.username}` : ""}. No local logbook data was uploaded.`;
  } catch (error) {
    accountFlow = null;
    clearTimeout(accountPollTimer);
    accountMessage = error.message || "Account sign-in failed.";
  }
  render();
}

async function startAccountSignin() {
  await runAction(async () => {
    const flow = await syncRequest("/api/sync/account/device-authorization", { method: "POST", body: {} });
    const verification = new URL(flow.verificationUri, syncStatus?.serverUrl || location.origin);
    verification.searchParams.set("user_code", flow.userCode);
    accountFlow = {
      deviceCode: flow.deviceCode,
      userCode: flow.userCode,
      verificationUrl: verification.toString(),
      interval: Number(flow.interval) || 5,
      expiresAt: Date.now() + Number(flow.expiresIn || 600) * 1000,
    };
    accountMessage = translate("Waiting for approval in the sign-in page.");
    render();
    accountPollTimer = setTimeout(pollAccountSignin, accountFlow.interval * 1000);
  }, syncEls.accountSignInButton);
}

async function connectAccountLogbook() {
  if (!confirm(translate("Connect this computer's local logbook to the signed-in account? This may upload or merge records and photos. The sync relay is temporary storage, not a backup."))) return;
  await runAction(async () => {
    const result = await syncRequest("/api/sync/account/connect", {
      method: "POST",
      body: { deviceName: deviceName(), strategy: "merge" },
    });
    accountMessage = result.createdVault
      ? translate("Account logbook created; this computer's local data is being uploaded.")
      : translate("Connected to the account logbook. Review the sync result before connecting other devices.");
    await applyStatus(result);
  }, syncEls.accountConnectButton);
}

async function claimLegacyLogbook() {
  if (!confirm(translate("Assign this existing synced logbook to your account? This is permanent. Its revision and local data remain intact."))) return;
  await runAction(async () => {
    await syncRequest("/api/sync/account/claim", { method: "POST", body: {} });
    accountMessage = translate("This synced logbook is now owned by your account.");
    await loadStatus();
  }, syncEls.accountClaimButton);
}

async function signOutAccount() {
  if (!confirm(translate("Sign out and disconnect from sync? Your logbook stays here, but local sync recovery copies will be deleted."))) return;
  await runAction(async () => {
    const result = await syncRequest("/api/sync/account/logout", { method: "POST", body: {} });
    accountStatus = { signedIn: false };
    accountMessage = translate(result.warning || "Signed out. Local logbook data remains saved.");
    await loadStatus();
    render();
  }, syncEls.accountSignOutButton);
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

async function applyStatus(next) {
  syncStatus = next;
  clearTimeout(pollTimer);
  if (next.running) pollTimer = setTimeout(loadStatus, POLL_MS);
  if (!next.running && next.localRevision && next.localRevision !== seenRevision) {
    // Reload only when a sync saved a newer copy than the one on this page;
    // before startup has loaded the logbook there is nothing to replace.
    if (next.lastResult?.changed && logbookRevision && next.localRevision !== logbookRevision) {
      try {
        await refreshLogbook();
        seenRevision = next.localRevision;
      } catch (error) {
        setSyncMessage(error.message, "error");
      }
    } else seenRevision = next.localRevision;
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

async function startSync() {
  if (!syncStatus?.connected) return;
  try {
    const next = await exclusive(() => syncRequest("/api/sync/run", { method: "POST", body: {} }));
    setSyncMessage("");
    await applyStatus(next);
  } catch (error) {
    setSyncMessage(error.message, "error");
  }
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
  if (!confirm(translate("Start syncing this computer's local logbook and photos to the sync relay? The relay is temporary storage, not a backup."))) return;
  await runAction(async () => {
    setSyncMessage("Creating your synced logbook…");
    await applyStatus(await syncRequest("/api/sync/create", { method: "POST", body: { deviceName: deviceName() } }));
    setSyncMessage("Sync is ready. Click Add a device to connect another device.", "success");
  }, syncEls.createButton);
}

async function joinVault() {
  const code = syncEls.codeInput?.value.trim() || "";
  if (!code) {
    setSyncMessage("Enter the code shown on your other device.", "error");
    syncEls.codeInput?.focus();
    return;
  }
  const prompt = translate("Merge this computer's local logbook with the synced logbook? Records and photos may be transferred.");
  if (!confirm(prompt)) return;
  await runAction(async () => {
    setSyncMessage("Joining…");
    await applyStatus(await syncRequest("/api/sync/pair", { method: "POST", body: { code, deviceName: deviceName(), strategy: "merge" } }));
    if (syncEls.codeInput) syncEls.codeInput.value = "";
    setSyncMessage("Connected. Click Sync now on both devices to share changes.", "success");
  }, syncEls.joinButton);
}

async function showPairingCode() {
  await runAction(async () => {
    pairing = await syncRequest("/api/sync/pairing-code", { method: "POST", body: {} });
    pairingQr = "";
    try {
      const svg = await QRCode.toString(pairing.code, { type: "svg", errorCorrectionLevel: "M", margin: 3, width: 192 });
      pairingQr = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } catch (error) {
      pairingQr = "";
      console.error("Pairing QR code could not be generated", error);
    }
    // Creating the code started a sync on the server that shares this
    // computer's copy with the joining device.
    clearInterval(pairingTimer);
    pairingTimer = setInterval(renderPairing, 1000);
    renderPairing();
    setSyncMessage("");
    loadStatus();
  }, syncEls.pairButton);
}

async function loadDevices() {
  if (!syncEls.devices || !syncStatus?.connected) return;
  setHtml(syncEls.devices, html`<p>${translate("Loading devices…")}</p>`);
  try {
    setHtml(syncEls.devices, devicesHtml(await syncRequest("/api/sync/devices"), Boolean(syncStatus?.running) || actionInProgress));
  } catch (error) {
    setHtml(syncEls.devices, html`<p class="logbook-sync-error">${translate(error.message)}</p>`);
  }
}

async function removeDevice(button) {
  const name = button.dataset.syncDeviceName || "this device";
  const prompt = language() === "fr"
    ? `Retirer ${name} du carnet synchronisé ? Sa copie du carnet restera sur cet appareil, mais ne sera plus synchronisée.`
    : `Remove ${name} from the synced logbook? Its own copy of the logbook stays on it but stops syncing.`;
  if (!confirm(prompt)) return;
  await runAction(async () => {
    await syncRequest(`/api/sync/devices/${encodeURIComponent(button.dataset.syncRemoveDevice)}`, { method: "DELETE" });
    await loadDevices();
  }, button);
}

async function disconnect() {
  if (!confirm(translate("Stop syncing? Your logbook stays here, but local sync recovery copies will be deleted."))) return;
  await runAction(async () => {
    const result = await syncRequest("/api/sync/disconnect", { method: "POST", body: {} });
    pairing = null;
    pairingQr = "";
    clearInterval(pairingTimer);
    renderPairing();
    await applyStatus(result);
    setSyncMessage(result.warning || "This computer no longer syncs.", result.warning ? "error" : "success");
  }, syncEls.disconnectButton);
}

async function recoverRecords(source) {
  if (!confirm(translate("Add missing records to this device? This can bring back deleted records. Nothing will be sent."))) return;
  await runAction(async () => {
    const next = await exclusive(() => syncRequest("/api/sync/recover", { method: "POST", body: { source } }));
    await refreshLogbook();
    await applyStatus(next);
    setSyncMessage("Review the logbook and photos before syncing again.", "success");
  });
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
    setSyncMessage("Choice saved and syncing now. Tap Sync now on your other devices to receive it.", "success");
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
    changes: document.querySelector("#logbookSyncChanges"),
    syncNowButton: document.querySelector("#logbookSyncNowButton"),
    pairButton: document.querySelector("#logbookSyncPairButton"),
    disconnectButton: document.querySelector("#logbookSyncDisconnectButton"),
    pairing: document.querySelector("#logbookSyncPairing"),
    conflicts: document.querySelector("#logbookSyncConflicts"),
    devicesDetails: document.querySelector("#logbookSyncDevicesDetails"),
    devices: document.querySelector("#logbookSyncDevices"),
    recoverBaseButton: document.querySelector("#logbookSyncRecoverBaseButton"),
    recoverPreviousButton: document.querySelector("#logbookSyncRecoverPreviousButton"),
    status: document.querySelector("#logbookSyncStatus"),
    accountStatus: document.querySelector("#logbookAccountStatus"),
    accountSignInButton: document.querySelector("#logbookAccountSignInButton"),
    accountSignOutButton: document.querySelector("#logbookAccountSignOutButton"),
    accountConnectButton: document.querySelector("#logbookAccountConnectButton"),
    accountClaimButton: document.querySelector("#logbookAccountClaimButton"),
    accountVerification: document.querySelector("#logbookAccountVerification"),
  });

  syncEls.accountSignInButton?.addEventListener("click", startAccountSignin);
  syncEls.accountSignOutButton?.addEventListener("click", signOutAccount);
  syncEls.accountConnectButton?.addEventListener("click", connectAccountLogbook);
  syncEls.accountClaimButton?.addEventListener("click", claimLegacyLogbook);
  syncEls.createButton?.addEventListener("click", createVault);
  syncEls.joinButton?.addEventListener("click", joinVault);
  syncEls.codeInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") joinVault();
  });
  syncEls.syncNowButton?.addEventListener("click", () => runAction(() => startSync()));
  document.addEventListener("logbook-revision-changed", () => {
    if (syncStatus?.connected) setHtml(syncEls.summary, summaryHtml(syncStatus));
  });
  syncEls.pairButton?.addEventListener("click", showPairingCode);
  syncEls.disconnectButton?.addEventListener("click", disconnect);
  syncEls.recoverBaseButton?.addEventListener("click", () => recoverRecords("base"));
  syncEls.recoverPreviousButton?.addEventListener("click", () => recoverRecords("previous"));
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

  // Status only: shows the last sync and finishes reloading after one that
  // was still running when the page was opened or hidden. It never syncs.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && syncStatus?.connected) loadStatus();
  });
  loadStatus();
  loadAccountStatus();
}
