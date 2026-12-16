import assert from "node:assert/strict";
import { mock } from "node:test";
import { installBrowserEnv, okJson, setFetch } from "./helpers/browser-env.mjs";

installBrowserEnv(`<!doctype html><html><body>
  <div class="logbook-sync">
    <div id="logbookSyncSetup"></div>
    <div id="logbookSyncConnected" hidden>
      <div id="logbookSyncSummary"></div>
      <button id="logbookSyncNowButton" type="button">Sync now</button>
      <div id="logbookSyncChanges"></div>
      <button id="logbookSyncPairButton" type="button">Add a device</button>
      <button id="logbookSyncRecoverBaseButton" type="button" hidden>Recover from last sync</button>
      <button id="logbookSyncRecoverPreviousButton" type="button" hidden>Recover from before removal</button>
      <div id="logbookSyncPairing" hidden></div>
      <div id="logbookSyncConflicts"></div>
    </div>
    <span id="logbookSyncStatus"></span>
  </div>
</body></html>`);
const { setup, syncResultText } = await import("../static/js/sync.js");

async function settle() {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

{
  const posts = [];
  const status = {
    connected: true,
    running: false,
    deviceName: "Desk",
    baseRevision: 1,
    localRevision: '"1"',
    lastSyncAt: "2026-01-01T00:00:00Z",
    lastAttemptAt: "2026-01-01T00:00:00Z",
    lastResult: { pendingTransfers: true },
  };
  setFetch(async (url, options = {}) => {
    if (url === "/api/csrf-token") return okJson({ csrfToken: "test-token" });
    if (url === "/api/logbook") return okJson({}, { headers: { ETag: '"2"' } });
    if (url === "/api/sync/recover") assert.deepEqual(JSON.parse(options.body), { source: "base" });
    if (options.method === "POST") posts.push(url);
    return okJson(status);
  });

  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    setup();
    await settle();
    for (let minute = 0; minute < 60; minute += 1) {
      mock.timers.tick(60 * 1000);
      await settle();
    }
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
  } finally {
    mock.timers.reset();
  }
  assert.deepEqual(posts, [], "nothing syncs on load, on a timer, or when the page is shown again");
  assert.equal(document.querySelector("#logbookSyncConnected").hidden, false);
  assert.equal(document.querySelector("#logbookSyncChanges details").open, false);
  const { setLogbookRevision } = await import("../static/js/app-state.js");
  setLogbookRevision('"2"');
  assert.match(document.querySelector("#logbookSyncSummary").textContent, /Changes saved here/);

  document.querySelector("#logbookSyncNowButton").click();
  await settle();
  assert.deepEqual(posts, ["/api/sync/run"], "Sync now starts one sync");
  const recovery = document.querySelector("#logbookSyncRecoverBaseButton");
  assert.equal(recovery.hidden, false);
  assert.equal(document.querySelector("#logbookSyncRecoverPreviousButton").hidden, true);
  globalThis.confirm = () => true;
  recovery.click();
  await settle();
  assert.deepEqual(posts, ["/api/sync/run", "/api/sync/recover"], "recovery does not publish changes");
  assert.match(document.querySelector("#logbookSyncStatus").textContent, /Review the logbook/);
}

{
  assert.equal(syncResultText({ pushed: true }), "Sent changes.");
  assert.equal(syncResultText({ pushed: true, nextDevices: ["Phone"] }), "Sent changes. Next, choose Sync now on Phone.");
  assert.equal(syncResultText({}), "Everything is up to date.");
  assert.match(syncResultText({ uploadedMedia: 1, pendingTransfers: true }), /^Uploaded 1 file\. .*choose Sync now again/i);
  assert.match(syncResultText({ pendingTransfers: true }), /^Some photos.*choose Sync now again/i);
}
