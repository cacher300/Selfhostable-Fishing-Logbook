const { expect, test } = require("@playwright/test");
const defaultLogbook = require("../../schema/default-logbook.json");
const { openSettingsTab } = require("./helpers");

test("chop ranges use default capitalization and readable limits without changing custom names", async ({ page }) => {
  const book = structuredClone(defaultLogbook);
  book.settings.chopRanges = [
    { id: "calm", label: "calm", maxFeet: 0.5 },
    { id: "light", label: "light chop", maxFeet: 1.5 },
    { id: "moderate", label: "Moderate chop", maxFeet: 2 },
    { id: "custom", label: "my NE swell", maxFeet: 2.5 },
    { id: "very-choppy", label: "very choppy", maxFeet: 3 },
    { id: "rough", label: "rough", maxFeet: null }
  ];
  await page.route("**/api/logbook", route => route.fulfill({ json: book }));
  await page.goto("/settings");
  await openSettingsTab(page, page.getByRole("tab", { name: "Measurements" }));
  const labels = ["Calm", "Light Chop", "Moderate Chop", "my NE swell", "Very Choppy", "Rough"];
  await expect(page.locator(".chop-range-display-row strong")).toHaveText(labels);
  await expect(page.locator(".chop-range-display-row span")).toHaveText([
    "Up to 0.5 ft", "Up to 1.5 ft", "Up to 2 ft", "Up to 2.5 ft", "Up to 3 ft", "Over 3 ft"
  ]);
  await page.getByRole("button", { name: "Edit Chop Ranges" }).click();
  expect(await page.locator(".chop-range-label").evaluateAll(inputs => inputs.map(input => input.value))).toEqual(labels);
});

test("opens directly to General and filters settings tabs on demand", async ({ page }) => {
  await page.goto("/settings");
  const tabs = page.getByRole("tablist", { name: "Settings sections" });
  const toggle = page.getByRole("button", { name: "Search settings" });
  const search = page.getByRole("searchbox", { name: "Search settings" });
  await expect(page.getByRole("tabpanel", { name: "General" })).toBeVisible();
  await expect(page.locator("#languageSettingsHeading")).toBeInViewport();
  await expect(search).toBeHidden();
  await toggle.click();
  await expect(search).toBeFocused();
  await search.fill("no such setting");
  await expect(page.locator("#settingsSearchEmpty")).toBeVisible();
  await expect(page.locator("#languageSettingsHeading")).toBeHidden();
  await search.fill("theme");
  await expect(tabs.getByRole("tab")).toHaveText(["General"]);
  await expect(page.locator("#languageSettingsHeading")).toBeVisible();
  await search.fill("places");
  await expect(tabs.getByRole("tab")).toHaveText(["Waterbodies", "Map Pins"]);
  await tabs.getByRole("tab", { name: "Map Pins" }).click();
  await expect(page.locator("#mapPinSettingsHeading")).toBeVisible();
  await expect(search).toBeHidden();
  await toggle.click();
  await search.fill("archive");
  await search.press("Enter");
  await expect(tabs.getByRole("tab", { name: "Database Archive", selected: true })).toBeFocused();
  await expect(page.locator("#exportDatabaseButton")).toBeVisible();
  await expect(page.locator("#languageSettingsHeading")).toBeHidden();
});

test("the tab strip stays on one line and exposes just the selected settings panel", async ({ page }) => {
  await page.goto("/settings");
  const tabs = page.getByRole("tablist", { name: "Settings sections" });
  const active = tabs.getByRole("tab", { selected: true });
  const next = page.getByRole("button", { name: "Next tabs" });
  const previous = page.getByRole("button", { name: "Previous tabs" });
  for (const width of [1280, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(previous).toBeDisabled();
    await next.click();
    await expect(previous).toBeEnabled();
    await previous.click();
    await expect(previous).toBeDisabled();
    await active.press("End");
    await expect(page.getByRole("tabpanel", { name: "Shared Trips" })).toBeVisible();
    await expect(active).toBeInViewport({ ratio: .99 });
    await active.press("ArrowLeft");
    await expect(page.getByRole("tabpanel", { name: "Account & transfers" })).toBeVisible();
    await expect(page.locator("#accountSettingsHeading")).toBeVisible();
    await active.press("Home");
    await expect(active).toHaveText("General");
    await expect(page.locator(".settings-tab-panel:visible")).toHaveCount(1);
    expect(await tabs.evaluate(list => new Set([...list.children].map(tab => tab.offsetTop)).size)).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test("searches categories by name and saved option", async ({ page }) => {
  await page.goto("/settings");
  await openSettingsTab(page, page.locator('[data-settings-tab="logbook-fields"]'));
  await page.getByRole("button", { name: "Lists", exact: true }).click();

  const search = page.getByRole("searchbox", { name: "Search categories" });
  const species = page.locator('[data-predefined-key="species"]');
  const meatRigTypes = page.locator('[data-predefined-key="meatRigTypes"]');

  await expect(species).toBeVisible();
  await search.fill("Sucker Belly Strip");
  await expect(meatRigTypes).toBeVisible();
  await expect(species).toBeHidden();
  await expect(page.locator("#categorySearchEmpty")).toBeHidden();

  await search.fill("no matching category");
  await expect(page.locator("#categorySearchEmpty")).toBeVisible();
  await search.clear();
  await expect(species).toBeVisible();
  await expect(page.locator("#categorySearchEmpty")).toBeHidden();
});
