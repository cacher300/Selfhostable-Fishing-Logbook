const { expect, test } = require("@playwright/test");
const { freshLogbook, openSettingsTab, resetLogbook } = require("./helpers.js");

const incoming = {
  id: "shared-trip-source",
  title: "Incoming trout trip",
  date: "2026-03-15",
  location: "Lake Ontario",
  launch: "Main ramp",
  launchTime: "08:30",
  linesPulledTime: "12:30",
  method: "Drifting",
  catches: [],
  lostFish: []
};

async function createArchive(page, localTrips) {
  const book = await freshLogbook(page);
  book.settings.timeFormat = "12";
  await resetLogbook(page, { ...book, trips: [incoming] });
  const response = await page.request.get(`/api/trips/${incoming.id}/shared-archive`);
  await expect(response).toBeOK();
  const buffer = await response.body();
  await resetLogbook(page, { ...book, trips: localTrips });
  return { name: "shared.trip", mimeType: "application/zip", buffer };
}

async function openImport(page, localTrips) {
  const archive = await createArchive(page, localTrips);
  await page.goto("/trips");
  await page.locator("#newTripButton").click();
  await page.locator("#importSharedTripButton").click();
  return archive;
}

test("reviewing an inbox trip predownloads the file and reuses it for import", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const archive = await createArchive(page, []);
  await page.route("**/api/account", route => route.fulfill({ json: {
    signedIn: true, account: { accountId: "local|recipient", username: "Recipient" },
  } }));
  await page.route("**/api/account/friends", route => route.fulfill({ json: {} }));
  await page.route("**/api/account/trip-shares/inbox", route => route.fulfill({ json: { supportsPreview: true, shares: [{
    shareId: "test-share", username: "Sender", title: incoming.title, date: incoming.date,
  }] } }));

  let finishPreview;
  const reading = new Promise(resolve => { finishPreview = resolve; });
  const previewUrl = "**/api/shared-trip-archive/preview";
  await page.route(previewUrl, route => route.fulfill({ status: 503, json: { error: "Test preview interruption" } }), { times: 1 });
  const downloadUrl = "**/api/account/trip-shares/test-share/download";
  await page.route(downloadUrl, route => route.abort());

  await page.goto("/settings");
  await page.locator('[data-settings-group-button="Data & backups"]').click();
  await openSettingsTab(page, page.locator('[data-settings-tab="account"]'));
  const row = page.locator(".account-shared-trip-row");
  const review = row.locator("[data-trip-share-id]");
  const alert = row.getByRole("alert");
  await review.click();
  await expect(alert).toHaveText("Test preview interruption");
  await expect(review).toBeEnabled();

  let finishDownload;
  const downloading = new Promise(resolve => { finishDownload = resolve; });
  let downloadRequests = 0;
  await page.route(downloadUrl, async route => {
    downloadRequests++;
    await downloading;
    await route.fulfill({ contentType: archive.mimeType, body: archive.buffer });
  });
  await page.route(previewUrl, async route => {
    expect(route.request().postData()).toMatch(/name="shareId"\r\n\r\ntest-share/);
    expect(route.request().postData()).not.toContain('name="archive"');
    await reading;
    await route.fulfill({ json: { trip: incoming, entities: [], candidates: [] } });
  });
  const dialog = page.locator("#sharedTripImportDialog");
  const confirm = dialog.locator("#sharedTripImportConfirmButton");
  const importUrl = "**/api/shared-trip-archive/import";
  let importRequests = 0;
  await page.route(importUrl, route => {
    importRequests++;
    return route.fulfill({ json: { ok: true, cancelled: true } });
  });
  try {
    const startedDownload = page.waitForRequest(downloadUrl);
    await review.click();
    await startedDownload;
    await expect(review).toBeDisabled();
    await expect(review).toHaveAttribute("aria-busy", "true");
    expect(await review.evaluate(button => getComputedStyle(button, "::before").animationName)).toBe("buttonSpinner");
    await expect(alert).toBeEmpty();

    await expect(dialog).not.toBeVisible();
    finishPreview();
    await expect(dialog.locator("#sharedTripImportSummary")).toContainText(incoming.title);
    await expect(confirm).toBeEnabled();
    await expect(review).not.toHaveAttribute("aria-busy", "true");

    await confirm.click();
    await expect(confirm).toHaveAttribute("aria-busy", "true");
    expect(importRequests).toBe(0);
    const confirmRequest = page.waitForRequest(importUrl);
    finishDownload();
    const importBody = (await confirmRequest).postData();
    expect(importBody).toContain('name="archive"; filename="shared-trip.trip"');
    expect(importBody).not.toContain('name="shareId"');
    await expect(confirm).toBeEnabled();
    expect(downloadRequests).toBe(1);
  } finally {
    finishPreview();
    finishDownload();
  }
});

test("the Shared Trip preview identifies the selected local overlap and clears the reading status", async ({ page }) => {
  await page.setViewportSize({ width: 1150, height: 760 });
  const archive = await openImport(page, [
    { ...incoming, id: "morning-trip", title: "Morning drift", linesPulledTime: "10:30" },
    { ...incoming, id: "midday-trip", title: "Midday drift", launchTime: "10:30" }
  ]);
  const dialog = page.getByRole("dialog", { name: "Import Shared Trip" });
  const status = dialog.getByRole("status");
  const confirm = dialog.getByRole("button", { name: "Import Shared Trip" });
  const previewUrl = "**/api/shared-trip-archive/preview";
  let finishReading;
  const finishReadingSignal = new Promise((resolve) => { finishReading = resolve; });
  await page.route(previewUrl, async (route) => {
    await finishReadingSignal;
    await route.continue();
  });
  await dialog.locator("#sharedTripImportInput").setInputFiles(archive);
  try {
    await expect(status).toHaveText("Reading .trip file…");
    await expect(confirm).toBeDisabled();
  } finally {
    finishReading();
  }

  const overlap = dialog.getByRole("region", { name: "Possible overlapping trip" });
  const details = overlap.locator(".shared-trip-candidate-details");
  await expect(details).toBeInViewport({ ratio: 1 });
  await expect(details.locator("strong")).toHaveText("Midday drift");
  await expect(details).toContainText("Mar 15, 2026 · Lake Ontario · Main ramp · 10:30 AM – 12:30 PM · Drifting · 0 landed");
  await expect(status).toBeEmpty();
  await expect(confirm).toBeEnabled();

  await overlap.getByRole("combobox", { name: "Overlapping local trip" }).selectOption("morning-trip");
  await expect(details.locator("strong")).toHaveText("Morning drift");
  await expect(details).toContainText("8:30 AM – 10:30 AM");
  await expect(overlap.getByRole("radio", { name: /Keep both trips/ })).toBeChecked();
});

test("a failed ZIP shows an error and a valid ZIP can show no overlap on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const archive = await openImport(page, []);
  const dialog = page.getByRole("dialog", { name: "Import Shared Trip" });
  const input = dialog.locator("#sharedTripImportInput");
  const status = dialog.getByRole("status");
  await input.setInputFiles({ ...archive, name: "broken.trip", buffer: Buffer.from("invalid ZIP") });
  await expect(status).toHaveText(/Could not read the shared trip archive/i);
  await expect(dialog.getByRole("button", { name: "Import Shared Trip" })).toBeDisabled();

  await input.setInputFiles(archive);
  const noOverlap = dialog.getByRole("region", { name: "No likely overlapping trip found" });
  const message = noOverlap.getByText("The shared trip will be added as a separate trip.");
  await message.scrollIntoViewIfNeeded();
  await expect(message).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("heading", { name: "Import Shared Trip" })).toBeInViewport({ ratio: 1 });
  await expect(status).toBeEmpty();
  await expect(dialog.getByRole("button", { name: "Import Shared Trip" })).toBeEnabled();
});
