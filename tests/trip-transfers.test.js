import assert from "node:assert/strict";
import test from "node:test";
import { installBrowserEnv, okJson, setFetch } from "./helpers/browser-env.mjs";

function markup() {
  return `<!doctype html><html><body>
    <section id="tripTransferPanel">
      <input id="tripTransferDeviceName" value="Desktop">
      <button id="tripTransferRefresh"></button><span id="tripTransferStatus"></span>
      <div id="tripTransferDevices"></div><section id="tripTransferTripSection"><h2 id="tripTransferTripsHeading"></h2><p id="tripTransferLogbookUpdates" hidden></p><div id="tripTransferTrips"></div></section>
      <div id="tripTransferActionBar"><strong id="tripTransferSelectedCount"></strong><span id="tripTransferRecipientSummary"></span>
        <button id="tripTransferSelectAllMissing"></button><button id="tripTransferSendSelected"></button><button id="tripTransferSendAllMissing"></button>
      </div>
      <div id="tripTransferInbox"></div><div id="tripTransferProgress"><span id="tripTransferProgressLabel"></span><span id="tripTransferProgressTitle"></span><div role="progressbar"></div><span id="tripTransferProgressFill"></span></div>
      <div id="tripTransferSelectionSummary"></div><div id="tripTransferActions"></div>
    </section>
  </body></html>`;
}

const baseDevices = [
  { id: "desktop-1", name: "Desktop", platform: "desktop", inventoryUpdatedAt: "2026-12-20T12:00:00Z", inventory: [] },
  { id: "phone-1", name: "Dock phone", platform: "mobile", inventoryUpdatedAt: "2026-12-20T12:00:00Z", inventory: [] },
];
const baseTrip = { localId: "local-1", id: "origin-1", version: "v1", title: "Evening trip", date: "2026-12-20" };

function jsonResponse(body, status = 200) {
  return okJson(body, { status });
}

async function harness(fetchHandler, label) {
  installBrowserEnv(markup());
  setFetch(fetchHandler);
  const { setup } = await import(`../static/js/trip-transfers.js?unit=${label}`);
  setup();
  window.dispatchEvent(new CustomEvent("fishing-account-status-changed", { detail: { signedIn: true } }));
  return {
    button: document.querySelector("#tripTransferRefresh"),
    status: document.querySelector("#tripTransferStatus"),
  };
}

async function waitFor(predicate, message) {
  const deadline = Date.now() + 1500;
  while (!predicate()) {
    if (Date.now() > deadline) assert.fail(message);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

function respondingFetch({ devices = baseDevices, trips = [baseTrip], transfers = [] } = {}) {
  const calls = [];
  const handler = async (url, options = {}) => {
    const path = String(url);
    const method = String(options.method || "GET").toUpperCase();
    calls.push({ path, method, body: options.body });
    if (path === "/api/csrf-token") return jsonResponse({ csrfToken: "csrf" });
    if (path.startsWith("/api/trip-transfers/inventory")) return jsonResponse({ ok: true });
    if (path.startsWith("/api/trip-transfers/devices")) return jsonResponse({ deviceId: "desktop-1", devices });
    if (path === "/api/trip-transfers/local") return jsonResponse({ trips });
    if (path === "/api/trip-transfers/inbox") return jsonResponse({ transfers });
    if (path === "/api/trip-transfers/send" && method === "POST") return jsonResponse({ id: "sent-transfer" });
    if (path === "/api/shared-trip-archive/import") return jsonResponse({ imported: true });
    if (path === "/api/logbook") return jsonResponse({ schemaVersion: 2 }, 200);
    return jsonResponse({ error: `Unexpected request: ${method} ${path}` }, 404);
  };
  return { calls, handler };
}

test("successful refresh completes the status, clears busy state, and preserves selected devices", async () => {
  const mock = respondingFetch();
  const { button, status } = await harness(mock.handler, "success");
  await waitFor(() => status.textContent === "Device inventories and receipts refreshed.", "refresh never reported success");
  const phone = document.querySelector('[data-transfer-device="phone-1"]');
  phone.checked = true;
  button.click();
  await waitFor(() => status.dataset.type === "success" && button.disabled === false, "manual refresh did not finish");
  assert.equal(status.textContent, "Device inventories and receipts refreshed.");
  assert.equal(button.hasAttribute("aria-busy"), false);
  assert.equal(document.querySelector('[data-transfer-device="phone-1"]').checked, true);
  assert.equal(mock.calls.filter(call => call.path.startsWith("/api/trip-transfers/inventory")).length, 2);
  assert.equal(mock.calls.some(call => call.path === "/api/trip-transfers/local"), true);
});

test("a matching trip ID is shown as on device and selected trips send without a version review", async () => {
  const devices = [
    ...baseDevices.slice(0, 1),
    { ...baseDevices[1], inventoryUpdatedAt: new Date().toISOString(), inventory: [{ id: "origin-1", version: "different-snapshot-version" }] },
  ];
  const mock = respondingFetch({ devices });
  const { status } = await harness(mock.handler, "send-present-trip");
  await waitFor(() => status.dataset.type === "success", "refresh did not finish");

  const device = document.querySelector('[data-transfer-device="phone-1"]');
  device.checked = true;
  device.dispatchEvent(new Event("change", { bubbles: true }));
  const trip = document.querySelector('[data-transfer-trip="local-1"]');
  trip.checked = true;
  trip.dispatchEvent(new Event("change", { bubbles: true }));

  assert.equal(document.querySelector(".trip-transfer-status--present").textContent.trim(), "On device");
  assert.equal(document.querySelector(".trip-transfer-field-diff"), null);
  const sendButton = document.querySelector("#tripTransferSendSelected");
  assert.equal(sendButton.disabled, false);
  sendButton.click();

  await waitFor(() => mock.calls.some(call => call.path === "/api/trip-transfers/send"), "selected trip was not sent");
  const sent = mock.calls.find(call => call.path === "/api/trip-transfers/send");
  assert.equal(sent.method, "POST");
  assert.deepEqual(JSON.parse(sent.body), { tripId: "local-1", recipientIds: ["phone-1"] });
});

test("a device with logbook changes can receive them without any trip selection", async () => {
  const devices = [baseDevices[0], { ...baseDevices[1], inventory: [{ id: "logbook-updates:v1", version: "1" }] }];
  const mock = respondingFetch({ devices, trips: [] });
  const payloads = [];
  const { status } = await harness(async (url, options) => {
    const path = String(url);
    if (path.startsWith("/api/trip-transfers/devices")) return jsonResponse({ deviceId: "desktop-1", devices, logbookUpdates: true });
    if (path === "/api/trip-transfers/logbook-changes") return jsonResponse({ counts: { "phone-1": payloads.length ? 0 : 3 } });
    if (path === "/api/trip-transfers/logbook-changes/send") {
      payloads.push(JSON.parse(options.body));
      return jsonResponse({ count: 3 });
    }
    return mock.handler(url, options);
  }, "updates-only");
  await waitFor(() => status.dataset.type === "success", "refresh did not finish");
  const phone = document.querySelector('[data-transfer-device="phone-1"]');
  phone.checked = true;
  phone.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(document.querySelector("#tripTransferLogbookUpdates").hidden, false);
  assert.equal(document.querySelectorAll("[data-transfer-trip]").length, 0);
  const send = document.querySelector("#tripTransferSendSelected");
  assert.equal(send.disabled, false);
  send.click();
  await waitFor(() => payloads.length === 1 && status.dataset.type === "success", "update send did not finish");
  assert.deepEqual(payloads[0], { recipientIds: ["phone-1"] });
  assert.equal(document.querySelector("#tripTransferLogbookUpdates").hidden, true);
  assert.equal(mock.calls.some(call => call.path === "/api/trip-transfers/send"), false);
});

test("the refresh message stays pending only while a request is pending, then changes when it settles", async () => {
  let releaseInbox;
  const gate = new Promise(resolve => { releaseInbox = resolve; });
  const mock = respondingFetch();
  const { button, status } = await harness(async (url, options) => {
    if (String(url) === "/api/trip-transfers/inbox") await gate;
    return mock.handler(url, options);
  }, "delayed-inbox");

  await waitFor(() => button.disabled && status.textContent === "Refreshing device inventories and receipts…", "refresh did not enter its pending state");
  assert.equal(button.getAttribute("aria-busy"), "true");
  releaseInbox();
  await waitFor(() => status.dataset.type === "success" && !button.disabled, "refresh did not leave its pending state");
  assert.equal(status.textContent, "Device inventories and receipts refreshed.");
  assert.equal(button.hasAttribute("aria-busy"), false);
});

test("each failed refresh request reports its error and restores the refresh control", async t => {
  const failurePoints = [
    ["inventory", "/api/trip-transfers/inventory", "Inventory unavailable"],
    ["devices", "/api/trip-transfers/devices", "Devices unavailable"],
    ["local trips", "/api/trip-transfers/local", "Local trips unavailable"],
    ["inbox", "/api/trip-transfers/inbox", "Inbox unavailable"],
  ];
  for (const [name, failedPath, message] of failurePoints) {
    await t.test(name, async () => {
      const mock = respondingFetch();
      const handler = async (url, options) => {
        if (String(url).startsWith(failedPath)) return jsonResponse({ error: message }, 503);
        return mock.handler(url, options);
      };
      const { button, status } = await harness(handler, `failure-${name.replaceAll(" ", "-")}`);
      await waitFor(() => status.dataset.type === "error" && !button.disabled, `${name} failure did not settle`);
      assert.equal(status.textContent, message);
      assert.equal(button.hasAttribute("aria-busy"), false);
    });
  }
});

test("malformed successful API responses show a clear error and restore the refresh control", async () => {
  const mock = respondingFetch();
  const handler = async (url, options) => {
    if (String(url).startsWith("/api/trip-transfers/devices")) return jsonResponse({ deviceId: "desktop-1", devices: {} });
    return mock.handler(url, options);
  };
  const { button, status } = await harness(handler, "malformed-success");
  await waitFor(() => status.dataset.type === "error" && !button.disabled, "malformed response did not settle");
  assert.equal(status.textContent, "Trip sync returned an invalid response.");
  assert.equal(button.hasAttribute("aria-busy"), false);
});

test("an unexpected non-Error rejection replaces the stale loading message and restores the control", async () => {
  const mock = respondingFetch();
  const handler = async (url, options) => {
    if (String(url).startsWith("/api/trip-transfers/devices")) throw undefined;
    return mock.handler(url, options);
  };
  const { button, status } = await harness(handler, "undefined-rejection");
  await waitFor(() => status.dataset.type === "error" && !button.disabled, "unexpected rejection left refresh pending");
  assert.equal(status.textContent, "Could not refresh trip sync.");
  assert.equal(button.hasAttribute("aria-busy"), false);
});

test("an incoming import error is visible and does not leave refresh busy", async () => {
  const transfer = { id: "failed-delivery", deliveries: [{ deviceId: "desktop-1", status: "pending" }] };
  const mock = respondingFetch({ transfers: [transfer] });
  const { button, status } = await harness(async (url, options) => {
    if (String(url) === "/api/shared-trip-archive/import") return jsonResponse({ error: "Archive could not be imported" }, 500);
    return mock.handler(url, options);
  }, "import-error");
  await waitFor(() => status.dataset.type === "error" && !button.disabled, "incoming import failure did not settle");
  assert.equal(status.textContent, "Archive could not be imported");
  assert.equal(button.hasAttribute("aria-busy"), false);
  assert.match(document.querySelector("#tripTransferInbox").textContent, /pending/i);
});

test("a second refresh while the first is pending does not issue duplicate requests", async () => {
  let releaseInventory;
  const gate = new Promise(resolve => { releaseInventory = resolve; });
  const mock = respondingFetch();
  const handler = async (url, options) => {
    if (String(url).startsWith("/api/trip-transfers/inventory")) await gate;
    return mock.handler(url, options);
  };
  const { button, status } = await harness(handler, "concurrent");
  await waitFor(() => button.disabled, "refresh did not enter busy state");
  button.click();
  assert.equal(mock.calls.filter(call => call.path.startsWith("/api/trip-transfers/inventory")).length, 0);
  releaseInventory();
  await waitFor(() => status.dataset.type === "success" && !button.disabled, "gated refresh did not complete");
  assert.equal(mock.calls.filter(call => call.path.startsWith("/api/trip-transfers/inventory")).length, 1);
});
