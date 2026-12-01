const { expect, test } = require("@playwright/test");
const { fillDate, freshLogbook, readLogbook, resetLogbook, seededLocation, stubExternalApis } = require("./helpers");

test("Great Lakes trips only use saved conditions for catch current, not thermocline", async ({ page }) => {
  const document = await freshLogbook(page, { locations: [seededLocation()] });
  document.settings.units.speed = "mph";
  await resetLogbook(page, document);
  await stubExternalApis(page);
  const conditionRequests = [];
  await page.route("**/api/v1/history/point/fishing-conditions**", async (route) => {
    conditionRequests.push(new URL(route.request().url()));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        available: true,
        time: "2026-10-05T11:00:00Z",
        temperatureProfile: {
          available: true,
          historyTime: "2026-10-05T11:00:00Z",
          thermocline: { topDepthMeters: 12 }
        },
        currentProfile: {
          available: true,
          historyTime: "2026-10-05T11:00:00Z",
          values: [{ depthMeters: 0, speedMetersPerSecond: 0.4, directionDegrees: 315 }]
        }
      })
    });
  });

  await page.goto("/trips", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "New Trip", exact: true }).click();
  await fillDate(page, "#tripDate", "10/05/2026");
  await page.locator("#tripLocation").selectOption("loc-lake-erie");
  await page.locator("#targetSpecies").selectOption({ label: "Walleye" });
  await page.locator("#method").selectOption({ label: "Trolling" });

  const dialog = page.locator("#tripDialog");
  await expect(dialog.locator("#waveHeight")).toHaveAttribute("placeholder", "Not available");
  const thermocline = dialog.locator("#tripThermoclineDepth");
  await expect(thermocline).toBeVisible();
  await expect(thermocline).toBeEditable();
  await expect(thermocline).toHaveValue("");
  expect(conditionRequests).toHaveLength(0);
  await thermocline.fill("41");
  await page.getByRole("button", { name: "Add Catch", exact: true }).click();

  const catchRow = dialog.locator(".catch-row").first();
  await expect(catchRow.locator(".catch-current-speed")).toBeVisible();
  await expect(catchRow.locator(".catch-current-speed")).toHaveValue("0.9 mph");
  await expect(catchRow.locator(".catch-current-direction")).toHaveValue("Toward NW (315°)");
  await expect(catchRow.locator(".catch-direction")).toBeVisible();
  expect(conditionRequests.length).toBeGreaterThan(0);
  expect(Number(conditionRequests.at(-1).searchParams.get("latitude"))).toBe(41.651);
  expect(Number(conditionRequests.at(-1).searchParams.get("longitude"))).toBe(-82.822);

  await page.locator("#method").selectOption({ label: "Jigging" });
  await expect(catchRow.locator(".catch-current-speed")).toBeVisible();
  await expect(catchRow.locator(".catch-current-direction")).toHaveValue("Toward NW (315°)");
  await expect(catchRow.locator(".catch-direction")).toBeHidden();
  await expect(thermocline).toBeVisible();
  await expect(thermocline).toHaveValue("41");

  await dialog.locator("#launchTime").fill("07:00");
  await dialog.locator("#linesPulledTime").fill("11:00");
  await catchRow.locator(".catch-species").selectOption("Walleye");
  page.once("dialog", dialog => dialog.accept());
  await dialog.locator("[data-trip-save]").first().click();
  await expect(dialog).toBeHidden();
  const { trips } = await readLogbook(page);
  expect(trips[0].thermoclineDepth).toBe("41");
  await page.locator(`.table-row[data-view-trip="${trips[0].id}"]`).click();
  await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
  await expect(thermocline).toHaveValue("41");
});
