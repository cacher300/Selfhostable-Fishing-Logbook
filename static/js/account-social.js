import { html, joinHtml, setHtml } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { locale, translate } from "./language.js";
import { openSharedTripImportReview, requestSharedTripPreview } from "./shared-trip-import.js";
import { calendarDate } from "./stats-calendar.js";

const els = {};
let busy = false;

async function request(url, options = {}) {
  const requestOptions = { ...options };
  if (requestOptions.body !== undefined) {
    requestOptions.headers = new Headers(requestOptions.headers || {});
    requestOptions.headers.set("Content-Type", "application/json");
    requestOptions.body = JSON.stringify(requestOptions.body);
  }
  const response = await protectedFetch(url, requestOptions);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Account sharing failed.");
  return payload;
}

function status(message = "", type = "") {
  if (!els.status) return;
  els.status.textContent = translate(message);
  els.status.dataset.type = type;
}

function usernameInitial(username) {
  return Array.from(String(username || "").trim())[0]?.toLocaleUpperCase() || "?";
}

function renderList(payload) {
  const incoming = payload.incoming || [];
  const outgoing = payload.outgoing || [];
  const friends = payload.friends || [];
  const pendingCount = incoming.length + outgoing.length;
  setHtml(els.requests, html`
    <section class="account-friend-group" aria-labelledby="accountPendingRequestsHeading">
      <h6 id="accountPendingRequestsHeading">${translate("Pending requests")} <span class="account-friend-count" aria-hidden="true">${pendingCount}</span></h6>
      ${incoming.length ? html`<section class="account-friend-group" aria-labelledby="accountIncomingRequestsHeading">
      <h6 id="accountIncomingRequestsHeading">${translate("Incoming friend requests")} <span class="account-friend-count" aria-hidden="true">${incoming.length}</span></h6>
      <ul class="account-friend-list-items">${joinHtml(incoming.map(item => html`
        <li class="account-friend-row">
          <span class="account-friend-avatar" aria-hidden="true">${usernameInitial(item.username)}</span>
          <strong>${item.username}</strong>
          <span class="account-friend-actions">
            <button type="button" class="button primary" data-friend-action="accept" data-request-id="${item.requestId}">${translate("Accept")}</button>
            <button type="button" class="button secondary" data-friend-action="decline" data-request-id="${item.requestId}">${translate("Decline")}</button>
          </span>
        </li>
      `), "")}</ul>
    </section>` : ""}
      ${outgoing.length ? html`<section class="account-friend-group" aria-labelledby="accountOutgoingRequestsHeading">
      <h6 id="accountOutgoingRequestsHeading">${translate("Outgoing friend requests")} <span class="account-friend-count" aria-hidden="true">${outgoing.length}</span></h6>
      <ul class="account-friend-list-items">${joinHtml(outgoing.map(item => html`
        <li class="account-friend-row">
          <span class="account-friend-avatar account-friend-avatar--pending" aria-hidden="true">${usernameInitial(item.username)}</span>
          <strong>${item.username}</strong>
          <span class="account-friend-actions"><button type="button" class="button secondary" data-friend-action="cancel" data-request-id="${item.requestId}">${translate("Cancel request")}</button></span>
        </li>
      `), "")}</ul>
    </section>` : ""}
      ${!pendingCount ? html`<p class="account-friend-empty">${translate("No pending friend requests.")}</p>` : ""}
    </section>
  `);
  setHtml(els.friends, html`
    <section class="account-friend-group" aria-labelledby="accountAcceptedFriendsHeading">
      <h6 id="accountAcceptedFriendsHeading">${translate("Accepted friends")} <span class="account-friend-count" aria-hidden="true">${friends.length}</span></h6>
      ${friends.length ? html`<ul class="account-friend-list-items">${joinHtml(friends.map(item => html`
        <li class="account-friend-row">
          <span class="account-friend-avatar" aria-hidden="true">${usernameInitial(item.username)}</span>
          <strong>${item.username}</strong>
          <span class="account-friend-actions"><button type="button" class="button secondary account-friend-remove" data-friend-action="remove" data-username="${item.username}" aria-label="${translate("Remove friend")}: ${item.username}">${translate("Remove friend")}</button></span>
        </li>
      `), "")}</ul>` : html`<p class="account-friend-empty">${translate("No accepted friends yet.")}</p>`}
    </section>
  `);
}

function renderTripShares(payload) {
  const shares = payload.shares || [];
  const dateFormat = new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric" });
  const numberFormat = new Intl.NumberFormat(locale());
  setHtml(els.inbox, shares.length ? joinHtml(shares.map(item => {
    const date = calendarDate(item.date);
    const detail = [
      translate("From @{username}").replace("{username}", item.username),
      date ? dateFormat.format(date) : translate("Date not logged"),
    ];
    if (Number.isFinite(item.durationMinutes)) {
      const hours = Math.floor(item.durationMinutes / 60);
      const minutes = item.durationMinutes % 60;
      const duration = [];
      if (hours) duration.push(`${numberFormat.format(hours)} h`);
      if (minutes || !hours) duration.push(`${numberFormat.format(minutes)} min`);
      detail.push(duration.join(" "));
    }
    if (Number.isFinite(item.caught)) detail.push(translate("{count} caught").replace("{count}", numberFormat.format(item.caught)));
    if (Number.isFinite(item.missed)) detail.push(translate("{count} missed").replace("{count}", numberFormat.format(item.missed)));
    return html`<div class="account-shared-trip-row">
      <span>
        <strong>${item.title || translate("Shared trip")}</strong><small>${detail.join(" · ")}</small>
        <span class="account-shared-trip-error" data-trip-share-error role="alert"></span>
      </span>
      <span class="account-shared-trip-actions">
        <button type="button" class="button secondary" data-trip-share-id="${item.shareId}" data-trip-share-preview="${payload.supportsPreview === true}">${translate("Review trip")}</button>
        <button type="button" class="button secondary" data-trip-share-decline="${item.shareId}">${translate("Decline trip")}</button>
      </span>
    </div>`;
  }), "") : html`<p class="account-friend-empty">${translate("No trips from friends yet.")}</p>`);
}

function predownloadTripShare(shareId) {
  const controller = new AbortController();
  const url = `/api/account/trip-shares/${encodeURIComponent(shareId)}/download`;
  let pending;
  const load = () => {
    pending ||= protectedFetch(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "The shared trip is no longer available.");
      }
      return new File([await response.blob()], "shared-trip.trip", { type: "application/zip" });
    }).catch(error => {
      pending = undefined;
      throw error;
    });
    return pending;
  };
  // Review can open before the file arrives. Import surfaces any download error.
  void load().catch(() => {});
  return { load, cancel: () => controller.abort() };
}

async function reviewTrip(button) {
  if (busy) return;
  const errorMessage = button.closest(".account-shared-trip-row").querySelector("[data-trip-share-error]");
  const label = button.textContent;
  busy = true;
  errorMessage.textContent = "";
  button.disabled = true;
  button.classList.add("is-loading");
  button.setAttribute("aria-busy", "true");
  button.textContent = translate("Loading…");
  const { tripShareId, tripSharePreview } = button.dataset;
  const previewRequest = tripSharePreview === "true" ? requestSharedTripPreview(tripShareId) : null;
  const download = predownloadTripShare(tripShareId);
  let opened = false;
  try {
    let source = tripShareId;
    let preview = await previewRequest;
    if (!preview) {
      source = await download.load();
      preview = await requestSharedTripPreview(source);
    }
    if (!els.root.hidden) opened = openSharedTripImportReview(source, preview, download);
  } catch (error) {
    errorMessage.textContent = translate(error.message || "Could not open the shared trip.");
  } finally {
    if (!opened) download.cancel();
    busy = false;
    button.disabled = false;
    button.classList.remove("is-loading");
    button.removeAttribute("aria-busy");
    button.textContent = label;
  }
}

async function refresh() {
  if (busy || !els.root) return;
  try {
    const [payload, shared] = await Promise.all([
      request("/api/account/friends"),
      request("/api/account/trip-shares/inbox"),
    ]);
    if (busy) return;
    els.root.hidden = false;
    renderList(payload);
    els.shared.hidden = false;
    renderTripShares(shared);
  } catch (error) {
    if (busy) return;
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
    const currentUsername = document.querySelector("#accountProfileHeading")?.textContent.trim();
    if (currentUsername && username.toLowerCase() === currentUsername.toLowerCase()) {
      status("You cannot send a friend request to yourself.", "error");
      return;
    }
    perform(form.querySelector("button"), async () => {
      await request("/api/account/friends/requests", { method: "POST", body: { username } });
      input.value = "";
    }, "Friend request sent.");
  });
  els.refreshShares?.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    els.refreshShares.disabled = true;
    try { renderTripShares(await request("/api/account/trip-shares/inbox")); }
    catch (error) { status(error.message || "Account sharing failed.", "error"); }
    finally { busy = false; els.refreshShares.disabled = false; }
  });
  els.root.addEventListener("click", event => {
    const declineButton = event.target.closest("[data-trip-share-decline]");
    if (declineButton) {
      if (busy || !window.confirm(translate("Decline this shared trip? It will also be removed from the sender's sent trips."))) return;
      perform(declineButton, () => request(`/api/account/trip-shares/${encodeURIComponent(declineButton.dataset.tripShareDecline)}`, { method: "DELETE" }), "Shared trip declined.");
      return;
    }
    const button = event.target.closest("[data-friend-action]");
    if (!button) {
      const shareButton = event.target.closest("[data-trip-share-id]");
      if (shareButton) void reviewTrip(shareButton);
      return;
    }
    const action = button.dataset.friendAction;
    if (action === "remove" && !window.confirm(translate("Remove this friend? Previously shared trips will remain available until they expire."))) return;
    if (action === "accept" || action === "decline") {
      perform(button, () => request(`/api/account/friends/requests/${encodeURIComponent(button.dataset.requestId)}/${action}`, { method: "POST", body: {} }), action === "accept" ? "Friend request accepted." : "Friend request declined.");
    } else if (action === "cancel") {
      perform(button, () => request(`/api/account/friends/requests/${encodeURIComponent(button.dataset.requestId)}`, { method: "DELETE" }), "Friend request cancelled.");
    } else if (action === "remove") {
      perform(button, () => request(`/api/account/friends/${encodeURIComponent(button.dataset.username)}`, { method: "DELETE" }), "Friend removed.");
    }
  });
  document.querySelectorAll('[data-settings-tab="account"]').forEach(tab => tab.addEventListener("click", refresh));
  window.addEventListener("fishing-account-status-changed", event => {
    if (event.detail?.signedIn) void refresh();
    else { els.root.hidden = true; els.shared.hidden = true; }
  });
}
