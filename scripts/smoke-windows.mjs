// Exercise the actual packaged WebView2 app with an isolated, disposable logbook.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";

if (process.platform !== "win32") throw new Error("Run the executable smoke test on Windows.");
const root = path.resolve(import.meta.dirname, "..");
const executable = path.resolve(process.argv[2] || path.join(root, "dist", "windows", "FishingLogbook.exe"));
await fs.access(executable);
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "fishing-logbook-windows-"));
let child;
let browser;
const pageErrors = [];

async function unusedPort() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function launch() {
  const debugPort = await unusedPort();
  child = spawn(executable, [], {
    cwd: os.tmpdir(),
    env: {
      ...process.env,
      FISH_DATA_DIR: dataDir,
      FISH_DESKTOP_PORT: "0",
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort}`,
    },
    stdio: "inherit",
  });
  let endpoint;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Executable exited with code ${child.exitCode}.`);
    try {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (response.ok) {
        endpoint = (await response.json()).webSocketDebuggerUrl;
        if (endpoint) break;
      }
    } catch (error) {
      if (error.cause?.code !== "ECONNREFUSED") throw error;
    }
    await delay(500);
  }
  assert.ok(endpoint, "Packaged WebView2 did not start within 60 seconds.");
  browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  const page = context.pages()[0] || await context.waitForEvent("page");
  page.on("pageerror", error => pageErrors.push(error.message));
  await expect(page).toHaveTitle("Statistical Angler", { timeout: 30_000 });
  await expect(page.locator("body")).toHaveAttribute("data-active-view", "trips");
  await expect(page.locator(".topbar h2")).toHaveText("Trips");
  return page;
}

async function stop() {
  if (browser) {
    // Disconnect CDP without closing the browser owned by the native window.
    await browser.close();
    browser = undefined;
  }
  if (child) {
    // PyInstaller has a parent/child pair. Stop only this test's process tree.
    const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", `
      function Stop-TestProcess([int]$processId) {
        Get-CimInstance Win32_Process -Filter "ParentProcessId = $processId" |
          ForEach-Object { Stop-TestProcess $_.ProcessId }
        $owned = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if ($owned) { Stop-Process -Id $processId -Force -ErrorAction Stop }
      }
      ${child.exitCode === null ? `Stop-TestProcess ${child.pid}` : ""}
    `], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    child = undefined;
    await delay(1000);
  }
}

try {
  let page = await launch();
  for (const [view, heading] of [["Stats", "Stats"], ["Settings", "Settings"], ["Checklists", "Checklists"]]) {
    await page.getByRole("button", { name: view, exact: true }).click();
    await expect(page.locator(".topbar h2")).toHaveText(heading);
  }
  await page.getByRole("button", { name: "New Checklist", exact: true }).click();
  await page.locator(".checklist-name").fill("Packaged executable smoke test");
  await expect(page.locator(".checklist-save-status")).toHaveText("Saved");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Photo Queue", exact: true }).click();
  const queue = page.getByRole("dialog", { name: "Photo Queue" });
  await queue.locator("#photoQueueInput").setInputFiles({
    name: "smoke.png",
    mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=", "base64"),
  });
  await expect(queue.locator("[data-queue-photo] img")).toHaveJSProperty("naturalWidth", 1);
  const archive = await page.evaluate(async () => {
    const response = await fetch("/api/archive");
    if (!response.ok) throw new Error(`Export failed: ${response.status}`);
    const blob = await response.blob();
    const signature = Array.from(new Uint8Array(await blob.slice(0, 4).arrayBuffer()));
    const { csrfToken } = await (await fetch("/api/csrf-token")).json();
    const form = new FormData();
    form.append("archive", blob, "smoke.logbook");
    const imported = await fetch("/api/archive", {
      method: "POST", headers: { "X-CSRF-Token": csrfToken }, body: form,
    });
    if (!imported.ok) throw new Error(`Import failed: ${await imported.text()}`);
    return signature;
  });
  assert.deepEqual(archive, [0x50, 0x4b, 0x03, 0x04]);
  // Deliberately terminate the app to verify saved data survives even a crash.
  await stop();
  page = await launch();
  await page.getByRole("button", { name: "Checklists", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Packaged executable smoke test", exact: true })).toBeVisible();
  assert.deepEqual(pageErrors, []);
  await fs.access(path.join(dataDir, "logbook.sqlite3"));
  console.log("Packaged Windows app passed: native rendering, navigation, save/restart, photo upload, archive export/import.");
} catch (error) {
  console.error("Windows smoke test failed:", error);
  const log = path.join(dataDir, "desktop.log");
  try { console.error(await fs.readFile(log, "utf8")); }
  catch (readError) { if (readError.code !== "ENOENT") throw readError; }
  throw error;
} finally {
  await stop();
  await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
