import { html, joinHtml, setHtml } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { translate } from "./language.js";
import { openSharedTripImportFile } from "./shared-trip-import.js";

const els = {};
let busy = false;

async function request(url, options = {}) {
  const response = await protectedFetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Account sharing failed.");
  return payload;
}

async function binaryRequest(url) {
  const response = await protectedFetch(url);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "The shared trip is no longer available.");
  }
  return response.blob();
}

function status(message = "", type = "") {
  if (!els.status) return;
  els.status.textContent = translate(message);
  els.status.dataset.type = type;
}

function renderList(payload) {
  const incoming = payload.incoming || [];
  const outgoing = payload.outgoing || [];
  const friends = payload.friends || [];
  setHtml(els.requests, html`
    ${incoming.length ? html`<h6>${translate("Incoming friend requests")}</h6>${joinHtml(incoming.map(item => html`
      <div class="account-friend-row"><strong>${item.username}</strong><span>
        <button type="button" class="button secondary" data-friend-action="accept" data-request-id="${item.requestId}">${translate("Accept")}</button>
        <button type="button" class="button secondary" data-friend-action="decline" data-request-id="${item.requestId}">${translate("Decline")}</button>
      </span></div>
    `), "")}` : ""}
    ${outgoing.length ? html`<h6>${translate("Outgoing friend requests")}</h6>${joinHtml(outgoing.map(item => html`
      <div class="account-friend-row"><strong>${item.username}</strong><button type="button" class="button secondary" data-friend-action="cancel" data-request-id="${item.requestId}">${translate("Cancel request")}</button></div>
    `), "")}` : ""}
    ${!incoming.length && !outgoing.length ? html`<p class="account-friend-empty">${translate("No pending friend requests.")}</p>` : ""}
  `);
  setHtml(els.friends, html`
    <h6>${translate("Accepted friends")}</h6>
    ${friends.length ? joinHtml(friends.map(item => html`
      <div class="account-friend-row"><strong>${item.username}</strong><button type="button" class="button secondary" data-friend-action="remove" data-username="${item.username}">${translate("Remove friend")}</button></div>
    `), "") : html`<p class="account-friend-empty">${translate("No accepted friends yet.")}</p>`}
  `);
}

function renderTripShares(payload) {
  const shares = payload.shares || [];
  setHtml(els.inbox, shares.length ? joinHtml(shares.map(item => {
    const hours = Math.max(0, Math.ceil((Number(item.expiresAt) * 1000 - Date.now()) / 3600000));
    const detail = [translate("From @{username}").replace("{username}", item.username), item.date || translate("Date not logged"), translate("Expires in {hours} hours").replace("{hours}", String(hours))].join(" · ");
    return html`<div class="account-shared-trip-row">
      <span><strong>${item.title || translate("Shared trip")}</strong><small>${detail}</small></span>
      <button type="button" class="button secondary" data-trip-share-id="${item.shareId}">${translate("Review trip")}</button>
    </div>`;
  }), "") : html`<p class="account-friend-empty">${translate("No trips from friends yet.")}</p>`);
}

async function refresh() {
  if (busy || !els.root) return;
  try {
    const [payload, shared] = await Promise.all([
      request("/api/sync/account/friends"),
      request("/api/sync/account/trip-shares/inbox"),
    ]);
    els.root.hidden = false;
    renderList(payload);
    els.shared.hidden = false;
    renderTripShares(shared);
  } catch (error) {
    els.root.hidden = true;
    els.shared.hidden = true;
    if (error.message && !/sign in|session|token/i.test(error.message)) status(error.message, "error");
  }
}

async function perform(button, operation, message) {
  if (busy) return;
  busy = true;
  const buttons = [...els.root.querySelectorAll("button")];
  buttons.forEach(item => { item.disabled = true; });
  let succeeded = false;
  try {
    await operation();
    status(message, "success");
    succeeded = true;
  } catch (error) {
    status(error.message || "Account sharing failed.", "error");
  } finally {
    busy = false;
    buttons.forEach(item => { item.disabled = false; });
    if (button) button.disabled = false;
  }
  if (succeeded) await refresh();
}

export function setup() {
  els.root = document.querySelector("#accountFriends");
  els.status = document.querySelector("#accountFriendsStatus");
  els.requests = document.querySelector("#accountFriendRequests");
  els.friends = document.querySelector("#accountFriendList");
  els.shared = document.querySelector("#accountSharedTrips");
  els.inbox = document.querySelector("#accountSharedTripInbox");
  els.refreshShares = document.querySelector("#accountSharedTripsRefresh");
  if (!els.root) return;
  const form = document.querySelector("#accountFriendRequestForm");
  const input = document.querySelector("#accountFriendUsername");
  form?.addEventListener("submit", event => {
    event.preventDefault();
    const username = input.value.trim();
    if (!username) { status("Enter a username.", "error"); return; }
    perform(form.querySelector("button"), async () => {
      await request("/api/sync/account/friends/requests", { method: "POST", body: { username } });
      input.value = "";
    }, "Friend request sent.");
  });
  els.refreshShares?.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    els.refreshShares.disabled = true;
    try { renderTripShares(await request("/api/sync/account/trip-shares/inbox")); }
    catch (error) { status(error.message || "Account sharing failed.", "error"); }
    finally { busy = false; els.refreshShares.disabled = false; }
  });
  els.root.addEventListener("click", event => {
    const button = event.target.closest("[data-friend-action]");
    if (!button) {
      const shareButton = event.target.closest("[data-trip-share-id]");
      if (!shareButton || busy) return;
      busy = true;
      shareButton.disabled = true;
      void binaryRequest(`/api/sync/account/trip-shares/${encodeURIComponent(shareButton.dataset.tripShareId)}/download`)
        .then(blob => openSharedTripImportFile(new File([blob], "shared-trip.trip", { type: "application/zip" })))
        .catch(error => status(error.message || "Could not open the shared trip.", "error"))
        .finally(() => { busy = false; shareButton.disabled = false; });
      return;
    }
    const action = button.dataset.friendAction;
    if (action === "remove" && !window.confirm(translate("Remove this friend? Shared trips between you will be deleted."))) return;
    if (action === "accept" || action === "decline") {
      perform(button, () => request(`/api/sync/account/friends/requests/${encodeURIComponent(button.dataset.requestId)}/${action}`, { method: "POST", body: {} }), action === "accept" ? "Friend request accepted." : "Friend request declined.");
    } else if (action === "cancel") {
      perform(button, () => request(`/api/sync/account/friends/requests/${encodeURIComponent(button.dataset.requestId)}`, { method: "DELETE" }), "Friend request cancelled.");
    } else if (action === "remove") {
      perform(button, () => request(`/api/sync/account/friends/${encodeURIComponent(button.dataset.username)}`, { method: "DELETE" }), "Friend removed.");
    }
  });
  document.querySelectorAll('[data-settings-tab="sync"]').forEach(tab => tab.addEventListener("click", refresh));
  window.addEventListener("fishing-account-status-changed", event => {
    if (event.detail?.signedIn) void refresh();
    else { els.root.hidden = true; els.shared.hidden = true; }
  });
}
