const { expect, test } = require("@playwright/test");
const { freshLogbook, readLogbook, resetLogbook, seededLocation, stubExternalApis } = require("./helpers");

test("desktop reviews and finalizes a completed mobile trip", async ({ page }) => {
  const base = await freshLogbook(page);
  const location = seededLocation();
  await resetLogbook(page, {
    ...base,
    locations: [location],
    trips: [{
      id: "mobile-review", title: "Fishing Trip #1", date: "2026-10-05",
      location: location.name, locationId: location.id, targetSpecies: "Walleye", method: "Casting",
      launchTime: "06:00", linesPulledTime: "08:00", liveStatus: "completed", reviewPending: true,
      gearUsed: [], catches: [], lostFish: [], people: []
    }]
  });
  try {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await stubExternalApis(page);
    await page.goto("/trips");
    const row = page.locator('[data-view-trip="mobile-review"]');
    await expect(row).toContainText("Walleye Casting Trip #1");
    await expect(row.getByRole("img", { name: "Needs final review" })).toBeVisible();
    await row.click();
    await page.getByRole("button", { name: "Review trip", exact: true }).click();

    const editor = page.locator("#tripDialog");
    const finalize = editor.locator(".dialog-header").getByRole("button", { name: "Finalize trip" });
    for (const width of [1280, 430]) {
      await page.setViewportSize({ width, height: 900 });
      const temperature = await editor.locator("#waterTemp").boundingBox();
      const thermocline = await editor.locator("#tripThermoclineDepth").boundingBox();
      expect(thermocline.x).toBeGreaterThan(temperature.x);
      expect(Math.abs(thermocline.y - temperature.y)).toBeLessThan(2);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await editor.locator("#linesPulledTime").fill("");
    await finalize.click();
    const endIssue = page.locator('[data-validation-field="linesPulledTime"]');
    await expect(endIssue).toBeVisible();
    await endIssue.click();
    await editor.locator("#linesPulledTime").fill("08:00");
    await editor.locator(".weather-fetch-panel #waveHeight").fill("2.5");
    await finalize.click();
    await expect(editor).toBeHidden();
    await expect(row.locator(".trip-review-dot")).toHaveCount(0);
    expect((await readLogbook(page)).trips[0]).toMatchObject({
      title: "Walleye Casting Trip #1", reviewPending: false, waveHeight: "2.5"
    });
    expect(errors).toEqual([]);
  } finally {
    await resetLogbook(page, base);
  }
});
