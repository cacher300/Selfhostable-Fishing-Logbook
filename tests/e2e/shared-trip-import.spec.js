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

async function openImport(page, localTrips) {
  const book = await freshLogbook(page);
  book.settings.timeFormat = "12";
  await resetLogbook(page, { ...book, trips: [incoming] });
  const response = await page.request.get(`/api/trips/${incoming.id}/shared-archive`);
  await expect(response).toBeOK();
  const buffer = await response.body();
  await resetLogbook(page, { ...book, trips: localTrips });

  await page.goto("/settings");
  await page.getByRole("tab", { name: "Shared Trips" }).click();
  await page.getByRole("button", { name: "Import .trip" }).click();
  return { name: "shared.trip", mimeType: "application/zip", buffer };
}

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
    await expect(status).toHaveText("Reading Shared Trip ZIP…");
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
