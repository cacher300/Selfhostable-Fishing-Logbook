const { expect, test } = require("@playwright/test");
const { freshLogbook, readLogbook, resetLogbook, seededLocation, stubExternalApis } = require("./helpers");

test("leader strength saves per rod and appears in trip details, stats, and rankings", async ({ page }, testInfo) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await stubExternalApis(page);
  await resetLogbook(page, await freshLogbook(page, {
    locations: [seededLocation()],
    people: [{ id: "angler", name: "Alex" }],
    rods: [{ id: "rod", name: "Float rod" }],
    reels: [{ id: "reel", name: "Centerpin" }],
    rodReelCombos: [{ id: "combo", shortName: "Float combo", rodId: "rod", reelId: "reel" }],
    trips: [{
      id: "leader-trip", title: "Leader test", date: "2026-10-01",
      locationId: "loc-lake-erie", location: "Lake Erie", launchId: "launch-port-clinton", launch: "Port Clinton Launch",
      method: "Drifting", targetSpecies: "Rainbow Trout", launchTime: "08:00", linesPulledTime: "10:00",
      people: [{ id: "angler", name: "Alex" }],
      gearUsed: [
        { id: "light", comboId: "combo", startTime: "08:00", endTime: "09:00" },
        { id: "heavy", comboId: "combo", startTime: "09:00", endTime: "10:00", leaderStrengthLb: "8" }
      ],
      catches: [{ id: "fish", species: "Rainbow Trout", personId: "angler", time: "08:35", setupLineId: "light", quantity: 2 }],
      lostFish: [{ id: "miss", possibleSpecies: "Rainbow Trout", personId: "angler", time: "09:35", setupLineId: "heavy" }]
    }]
  }));

  await page.goto("/trips");
  await expect(page).toHaveTitle("Fishing Logbook");
  const openEditor = async () => {
    await page.locator('.table-row[data-view-trip="leader-trip"]').click();
    await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
    const rod = page.locator('.gear-used-row[data-gear-id="light"]');
    if (await rod.evaluate(row => row.classList.contains("collapsed"))) await rod.locator("[data-toggle-row]").click();
    return rod.getByLabel("Leader strength (lb)");
  };
  const input = await openEditor();
  await expect(input).toHaveValue("");
  await input.fill("6 kg");
  const save = page.locator("#tripDialog [data-trip-save]").first();
  await save.click();
  await expect(page.locator("#tripFormMessage")).toContainText("positive leader strength in pounds");
  await input.fill("6");
  page.on("dialog", dialog => dialog.accept());
  await save.click();
  await expect(page.locator("#tripDialog")).toBeHidden();
  expect((await readLogbook(page)).trips[0].gearUsed.map(line => line.leaderStrengthLb)).toEqual(["6", "8"]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator('.table-row[data-view-trip="leader-trip"]').click();
  await expect(page.locator(".report-setup-table")).toContainText("6 lb");
  await page.goto("/trips");
  const reopened = await openEditor();
  await expect(reopened).toHaveValue("6");
  await reopened.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("leader-strength-390px.png") });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/stats?tab=advanced");
  await page.locator("#basicStatsPanel > summary").click();
  await expect(page.locator("#basicStatsBreakdowns").getByRole("heading", { name: "Catch by leader strength" })).toBeVisible();
  await expect(page.locator("#basicStatsBreakdowns").getByRole("row", { name: /^6 lb/ })).toContainText("2");
  await page.getByRole("button", { name: "Gear & rigs", exact: true }).click();
  await page.locator("#statsCompareBySelect").selectOption("leaderStrength");
  const comparison = page.locator("#comparisonBuilderTable");
  await expect(comparison).toContainText("8 lb");
  await comparison.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("leader-strength-stats.png") });
  await page.goto("/leaderboard");
  await expect(page.locator("#statsLeaderStrengthLeaderboard")).toContainText("6 lb");
  expect(errors).toEqual([]);
});
