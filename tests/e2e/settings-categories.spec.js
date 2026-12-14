const { expect, test } = require("@playwright/test");

test("filters the desktop directory and navigates to existing editors and archive tools", async ({ page }) => {
  await page.goto("/settings");
  const search = page.getByRole("searchbox", { name: "Search settings" });
  const menu = page.getByRole("navigation", { name: "Settings sections" });
  await search.fill("no such setting");
  await expect(menu.getByRole("status")).toBeVisible();
  await expect(page.locator("#languageSettingsHeading")).toBeHidden();
  await search.fill("theme");
  await expect(menu.getByRole("button")).toHaveText(["General"]);
  await search.clear();
  await expect(page.locator("#languageSettingsHeading")).toBeVisible();
  await search.fill("places");
  await expect(menu.getByRole("button")).toHaveText(["Waterbodies", "Map Pins"]);
  await menu.getByRole("button", { name: "Map Pins" }).click();
  await expect(page.locator("#mapPinSettingsHeading")).toBeVisible();
  await page.getByRole("button", { name: "Back to settings menu" }).click();
  await expect(search).toBeFocused();
  await search.fill("archive");
  await menu.getByRole("button", { name: "Database Archive" }).click();
  await expect(page.locator("#databaseSettingsHeading")).toBeFocused();
  await expect(page.locator("#exportDatabaseButton")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(search).toBeHidden();
  await expect(menu.getByRole("button", { name: "Map Pins" })).toBeVisible();
});

test("searches categories by name and saved option", async ({ page }) => {
  await page.goto("/settings");
  await page.locator('[data-settings-tab="logbook-fields"]').click();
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
