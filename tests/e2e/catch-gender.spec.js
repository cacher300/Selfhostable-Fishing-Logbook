const { expect, test } = require("@playwright/test");
const { freshLogbook, readLogbook, resetLogbook, seededLocation, stubExternalApis } = require("./helpers");

test("desktop saves catch gender and compares known landed fish in Basic and Advanced Stats", async ({ page }) => {
  const base = await freshLogbook(page);
  const location = seededLocation();
  await resetLogbook(page, {
    ...base,
    locations: [location],
    trips: [{
      id: "gender-trip", title: "Gender regression", date: "2026-10-05", method: "Casting",
      location: location.name, locationId: location.id, launch: location.launches[0].name,
      launchId: location.launches[0].id, launchTime: "06:00", linesPulledTime: "08:00",
      targetSpecies: "Walleye", hours: 2, people: [], gearUsed: [],
      catches: [
        { id: "legacy", species: "Walleye", quantity: 3, detailsUnknown: true },
        { id: "recorded", species: "Perch", gender: "male" },
        { id: "unknown", species: "Northern Pike", gender: "unknown", quantity: 20 }
      ],
      lostFish: [{ id: "missed", possibleSpecies: "Walleye" }]
    }]
  });
  try {
    await stubExternalApis(page);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/trips");
    const tripRow = page.locator('.table-row[data-view-trip="gender-trip"]');
    await tripRow.click();
    await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
    const editor = page.locator("#tripDialog");
    const legacy = editor.locator('[data-catch-id="legacy"]');
    await legacy.locator("[data-toggle-row]").click();
    const gender = legacy.getByRole("combobox", { name: "Gender", exact: true });
    await expect(gender).toHaveValue("unknown");
    await gender.selectOption("female");
    await expect(editor.locator('[data-catch-id="missed"]').locator(".catch-gender")).toHaveCount(0);
    await editor.getByRole("button", { name: "Add Catch", exact: true }).click();
    const newCatch = editor.locator('[data-draft-collection="catches"]').last();
    await expect(newCatch.getByRole("combobox", { name: "Gender", exact: true })).toHaveValue("unknown");
    await newCatch.getByRole("combobox", { name: "Species", exact: true }).selectOption({ label: "Walleye" });
    page.on("dialog", dialog => dialog.accept());
    await editor.locator("[data-trip-save]").first().click();
    await expect(editor).toBeHidden();

    const saved = (await readLogbook(page)).trips[0];
    expect(saved.catches.map(({ gender }) => gender)).toEqual(["female", "male", "unknown", "unknown"]);
    expect(saved.lostFish[0]).not.toHaveProperty("gender");

    await page.goto("/trips");
    await tripRow.click();
    const report = page.locator("#tripSummaryDialog");
    await report.locator('tr[data-summary-catch-index="0"][data-summary-catch-type="catch"]').locator("td").first().click();
    await expect(page.locator("#catchDetailPopout").locator("dt", { hasText: "Gender" }).locator("+ dd")).toHaveText("Female");

    await page.goto("/stats");
    await expect(page).toHaveTitle("Fishing Logbook");
    const basic = page.locator("#basicStatsPanel");
    if (!await basic.evaluate(panel => panel.open)) await basic.locator("summary").first().click();
    const comparison = basic.getByRole("region", { name: "Gender comparison" });
    const male = comparison.locator(".metric-card").filter({ has: page.getByText("Male", { exact: true }) });
    const female = comparison.locator(".metric-card").filter({ has: page.getByText("Female", { exact: true }) });
    await expect(male.locator("strong")).toHaveText("1");
    await expect(male.locator("small")).toHaveText("25%");
    await expect(female.locator("strong")).toHaveText("3");
    await expect(female.locator("small")).toHaveText("75%");
    await expect(comparison).not.toContainText("Unknown");
    await page.getByText("More filters", { exact: true }).click();
    await page.locator("#statsSpeciesFilter").selectOption({ label: "Walleye" });
    await expect(female.locator("small")).toHaveText("100%");
    await page.locator("#statsSpeciesFilter").selectOption({ label: "Perch" });
    await expect(male.locator("small")).toHaveText("100%");
    await page.locator("#statsSpeciesFilter").selectOption({ label: "Northern Pike" });
    await expect(comparison).toContainText("No landed fish with a recorded gender");
    await expect(comparison.locator(".metric-card")).toHaveCount(0);
    await page.locator("#statsSpeciesFilter").selectOption({ label: "All species" });
    const advanced = page.locator("#advancedStatsPanel");
    if (!await advanced.evaluate(panel => panel.open)) await advanced.locator("summary").first().click();
    await advanced.getByRole("button", { name: "Fish & size", exact: true }).click();
    await advanced.locator("#statsCompareBySelect").selectOption({ label: "Gender" });
    await advanced.locator("#statsCompareMetricSelect").selectOption("catchShare");
    const results = advanced.locator("#comparisonBuilderTable");
    await expect(results.getByRole("button", { name: /Female.*75%/ })).toBeVisible();
    await expect(results.getByRole("button", { name: /Male.*25%/ })).toBeVisible();
    await expect(results).not.toContainText("Unknown");
    await advanced.locator("#statsCompareSplitSelect").selectOption({ label: "Species" });
    await expect(results.getByRole("columnheader", { name: /Walleye/ })).toBeVisible();
    await expect(results.getByRole("columnheader", { name: /Perch/ })).toBeVisible();
    await expect(results.getByRole("row", { name: /Female/ })).toContainText("100%");
    await expect(results.getByRole("row", { name: /Male/ })).toContainText("100%");
    await page.locator("#statsSpeciesFilter").selectOption({ label: "Northern Pike" });
    await expect(results).toContainText("No recorded results");
    expect(errors).toEqual([]);
  } finally {
    await resetLogbook(page, base);
  }
});
