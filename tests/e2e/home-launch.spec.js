const { expect, test } = require("@playwright/test");
const { openSettingsTab, readLogbook, resetLogbook } = require("./helpers");

test("desktop preserves the mobile Home Port and protects only its referenced launch", async ({ page }) => {
  const document = await readLogbook(page);
  document.locations = [{ id: "lake", name: "Lake Ontario", launches: [
    { id: "home", name: "Offshore home", coordinates: { latitude: 43.7, longitude: -77.6 } },
    { id: "inland", name: "Inland point", coordinates: { latitude: 40, longitude: -75 } },
  ] }];
  document.trips = [];
  document.settings.homePort = { locationId: "lake", launchId: "home" };
  await resetLogbook(page, document);

  await page.goto("/settings");
  await openSettingsTab(page, "waterbodies");
  await page.locator('[data-edit-managed-launch="home"]').click();
  page.once("dialog", async dialog => { expect(dialog.message()).toMatch(/home port/i); await dialog.accept(); });
  await page.locator("#deleteLocationDialogButton").click();
  await expect(page.locator("#locationDialog")).toBeVisible();
  await page.locator('#locationDialog [aria-label="Close"]').click();

  await page.locator('[data-edit-managed-launch="inland"]').click();
  page.once("dialog", async dialog => { expect(dialog.type()).toBe("confirm"); await dialog.accept(); });
  await page.locator("#deleteLocationDialogButton").click();
  await expect(page.locator("#locationDialog")).toBeHidden();
  const saved = await (await page.request.get("/api/logbook")).json();
  expect(saved.settings.homePort).toEqual({ locationId: "lake", launchId: "home" });
  expect(saved.locations[0].launches.map(launch => launch.id)).toEqual(["home"]);
});
