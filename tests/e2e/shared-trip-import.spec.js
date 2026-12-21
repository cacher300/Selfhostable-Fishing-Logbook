const { expect, test } = require("@playwright/test");
const { freshLogbook, resetLogbook } = require("./helpers.js");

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

test("reviewing an inbox trip shows progress and can retry a failed download", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const archive = await createArchive(page, []);
  await page.route("**/api/sync", route => route.fulfill({ json: { connected: true, accountOwned: true } }));
  await page.route("**/api/sync/account", route => route.fulfill({ json: {
    signedIn: true, account: { accountId: "local|recipient", username: "Recipient" },
  } }));
  await page.route("**/api/sync/account/friends", route => route.fulfill({ json: {} }));
  await page.route("**/api/sync/account/trip-shares/inbox", route => route.fulfill({ json: { shares: [{
    shareId: "test-share", username: "Sender", title: incoming.title, date: incoming.date,
  }] } }));

  let finishDownload;
  const downloading = new Promise(resolve => { finishDownload = resolve; });
  let finishPreview;
  const reading = new Promise(resolve => { finishPreview = resolve; });
  const downloadUrl = "**/api/sync/account/trip-shares/test-share/download";
  await page.route(downloadUrl, route => route.fulfill({ status: 503, json: { error: "Test download interruption" } }), { times: 1 });
  await page.route("**/api/shared-trip-archive/preview", async route => {
    await reading;
    await route.continue();
  });

  await page.goto("/settings");
  await page.locator('[data-settings-group-button="Data & backups"]').click();
  await page.locator('[data-settings-tab="sync"]').click();
  const row = page.locator(".account-shared-trip-row");
  const review = row.getByRole("button");
  const alert = row.getByRole("alert");
  await review.click();
  await expect(alert).toHaveText("Test download interruption");
  await expect(review).toBeEnabled();

  await page.route(downloadUrl, async route => {
    await downloading;
    await route.fulfill({ contentType: archive.mimeType, body: archive.buffer });
  });
  const dialog = page.locator("#sharedTripImportDialog");
  try {
    await review.click();
    await expect(review).toBeDisabled();
    await expect(review).toHaveAttribute("aria-busy", "true");
    expect(await review.evaluate(button => getComputedStyle(button, "::before").animationName)).toBe("buttonSpinner");
    await expect(alert).toBeEmpty();

    finishDownload();
    await expect(dialog).toBeVisible();
    const status = dialog.getByRole("status");
    await expect(status).toHaveAttribute("data-type", "loading");
    await expect(status).toHaveText("Reading .trip file…");
    expect(await status.evaluate(message => getComputedStyle(message, "::before").animationName)).toBe("buttonSpinner");
    await expect(dialog.locator("#sharedTripImportConfirmButton")).toBeDisabled();
  } finally {
    finishDownload();
    finishPreview();
  }

  await expect(dialog.locator("#sharedTripImportSummary")).toContainText(incoming.title);
  await expect(dialog.getByRole("status")).toBeEmpty();
  await expect(dialog.locator("#sharedTripImportConfirmButton")).toBeEnabled();
  await expect(review).not.toHaveAttribute("aria-busy", "true");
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
