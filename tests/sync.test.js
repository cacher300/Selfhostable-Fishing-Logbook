import assert from "node:assert/strict";
import { mock } from "node:test";
import { installBrowserEnv, okJson, setFetch } from "./helpers/browser-env.mjs";

installBrowserEnv(`<!doctype html><html><body>
  <div class="logbook-sync">
    <div id="logbookSyncSetup"></div>
    <div id="logbookSyncConnected" hidden>
      <div id="logbookSyncSummary"></div>
      <button id="logbookSyncNowButton" type="button">Sync now</button>
      <button id="logbookSyncPairButton" type="button">Add a device</button>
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
    lastSyncAt: "2026-01-01T00:00:00Z",
    lastAttemptAt: "2026-01-01T00:00:00Z",
    lastResult: { pendingTransfers: true },
  };
  setFetch(async (url, options = {}) => {
    if (url === "/api/csrf-token") return okJson({ csrfToken: "test-token" });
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

  document.querySelector("#logbookSyncNowButton").click();
  await settle();
  assert.deepEqual(posts, ["/api/sync/run"], "Sync now starts one sync");
}

{
  assert.equal(syncResultText({ pushed: true }), "Sent changes.");
  assert.equal(syncResultText({}), "Everything is up to date.");
  assert.match(syncResultText({ uploadedMedia: 1, pendingTransfers: true }), /^Uploaded 1 file\. .*choose Sync now again/i);
  assert.match(syncResultText({ pendingTransfers: true }), /^Some photos.*choose Sync now again/i);
}
