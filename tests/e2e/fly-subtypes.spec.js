const { expect, test } = require("@playwright/test");
const { freshLogbook, openSettingsTab, readLogbook, resetLogbook } = require("./helpers");

test("Fly subtype choices follow Settings edits and save on the lure", async ({ page }) => {
  const base = await freshLogbook(page);
  await resetLogbook(page, { ...base, flyCategories: ["Dry Fly", "Wet Fly", "Custom spey"] });
  try {
    await page.goto("/settings");
    await openSettingsTab(page, page.locator('[data-settings-tab="logbook-fields"]'));
    await page.getByRole("button", { name: "Lists", exact: true }).click();
    const group = page.locator('[data-predefined-key="flyCategories"]');
    await group.locator("summary").click();
    await group.locator(".predefined-option-label").last().fill("Spey Fly");
    await expect.poll(async () => (await readLogbook(page)).flyCategories).toContain("Spey Fly");
    await group.locator(".add-predefined-option").first().click();
    await group.locator(".predefined-option-label").last().fill("Custom Emerger");
    await expect.poll(async () => (await readLogbook(page)).flyCategories).toContain("Custom Emerger");
    await group.locator(".predefined-delete-entries").click();
    await group.getByRole("checkbox", { name: "Select Dry Fly for deletion" }).check();
    page.once("dialog", dialog => dialog.accept());
    await group.locator(".predefined-delete-entries").click();
    await expect.poll(async () => (await readLogbook(page)).flyCategories).not.toContain("Dry Fly");

    await page.goto("/gear");
    await page.getByRole("button", { name: "New Lure", exact: true }).click();
    const subtype = page.getByRole("combobox", { name: "Fly subtype", exact: true });
    await expect(subtype).toBeHidden();
    await page.locator("#lureType").selectOption("Fly");
    await expect(subtype).toBeVisible();
    await expect(subtype.getByRole("option", { name: "Spey Fly", exact: true })).toHaveCount(1);
    await expect(subtype.getByRole("option", { name: "Custom Emerger", exact: true })).toHaveCount(1);
    await expect(subtype.getByRole("option", { name: "Dry Fly", exact: true })).toHaveCount(0);
    await expect(subtype.getByRole("option", { name: "Custom spey", exact: true })).toHaveCount(0);
    await subtype.selectOption("Wet Fly");
    await page.locator("#lureName").fill("Test wet fly");
    await page.locator('#lureForm button[type="submit"]').click();
    await expect(page.locator("#lureDialog")).toBeHidden();
    const saved = (await readLogbook(page)).lures.find(lure => lure.name === "Test wet fly");
    expect(saved).toMatchObject({ type: "Fly", flyCategory: "Wet Fly" });
  } finally {
    await resetLogbook(page, base);
  }
});
