const { expect, test } = require("@playwright/test");
const { freshLogbook, readLogbook, resetLogbook, seededLocation, stubExternalApis } = require("./helpers");

test("custom fields, hidden inputs, and rigging labels survive a trip edit", async ({ page }) => {
  test.setTimeout(60_000);
  page.setDefaultTimeout(12_000);
  const originalLogbook = await readLogbook(page);
  const location = { ...seededLocation(), waterbodyType: "lake" };
  const trip = {
    id: "customization-trip", title: "Customization trip", date: "2026-09-15", method: "Casting",
    location: location.name, locationId: location.id, launch: location.launches[0].name, launchId: location.launches[0].id,
    targetSpecies: "Walleye", launchTime: "06:00", linesPulledTime: "10:00", waterTemp: "58",
    people: [{ id: "angler", name: "Test angler" }], gearUsed: [{ id: "line", startTime: "06:00", endTime: "10:00" }],
    catches: [{ id: "fish", species: "Walleye", personId: "angler", time: "08:00", photos: [] }],
    lostFish: [{ id: "lost", possibleSpecies: "Walleye", personId: "angler", time: "09:00", photos: [] }]
  };
  const book = await freshLogbook(page, { locations: [location], trips: [trip] });
  book.riggings.push("Harness");
  await resetLogbook(page, book);
  await stubExternalApis(page);
  try {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Logbook Fields", exact: true }).click();
    const settings = page.locator("#logbookFieldSettings");
    const saved = page.locator("#logbookFieldSettingsStatus");
    async function saveField(label, scope, choices) {
      await settings.getByRole("button", { name: "Add custom field" }).click();
      const form = settings.locator("form");
      await form.getByLabel("Record type").selectOption(scope);
      await form.getByLabel("Field name").fill(label);
      if (choices) {
        await form.getByLabel("Input type").selectOption("choice");
        await form.getByLabel("Choices (one per line)").fill(choices);
      }
      await form.getByRole("button", { name: "Save", exact: true }).click();
      await expect(form).toHaveCount(0);
      await expect(saved).toHaveText("Saved");
    }
    await saveField("Wind drift notes", "trip");
    await saveField("Leader material", "setup");
    await saveField("Strike strength", "fish", "Light\nHard");
    await settings.locator("summary").filter({ hasText: /^Trip$/ }).last().click();
    await settings.getByRole("checkbox", { name: "Water temperature" }).uncheck();
    await expect(saved).toHaveText("Saved");
    await settings.getByText("Manage rigging options", { exact: true }).click();
    await settings.getByRole("button", { name: "Edit Harness", exact: true }).click();
    await settings.getByLabel("Rigging name").fill("Crawler harness");
    await settings.locator("form").getByRole("button", { name: "Save", exact: true }).click();
    await expect(settings.getByRole("button", { name: "Edit Crawler harness", exact: true })).toBeVisible();

    await page.goto("/trips");
    await page.locator('[data-view-trip="customization-trip"]').first().click();
    await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
    const editor = page.locator("#tripDialog");
    await expect(editor.locator("#waterTemp")).toBeHidden();
    await editor.getByLabel("Wind drift notes").fill("Wind pushed west");
    const line = editor.locator(".gear-used-row");
    await line.locator("[data-toggle-row]").click();
    await line.getByLabel("Leader material").fill("Fluorocarbon");
    await line.locator(".trip-gear-rigging").selectOption({ label: "Crawler harness" });
    const landed = editor.locator(".catch-row:not(.lost-fish-row)");
    await landed.locator("[data-toggle-row]").click();
    await landed.getByLabel("Strike strength").selectOption("Hard");
    const lost = editor.locator(".lost-fish-row");
    await lost.locator("[data-toggle-row]").click();
    await lost.getByLabel("Strike strength").selectOption("Light");
    page.on("dialog", dialog => dialog.accept());
    await editor.locator("[data-trip-save]").first().click();
    await expect(editor).toBeHidden();
    await page.locator('[data-view-trip="customization-trip"]').first().click();
    await expect(page.getByText("Wind pushed west", { exact: true })).toBeVisible();
    const current = await readLogbook(page);
    const actual = current.trips.find(item => item.id === trip.id);
    const field = label => Object.keys(current.settings.customFields).find(id => current.settings.customFields[id].label === label);
    expect(actual.waterTemp).toBe("58");
    expect(actual.customFieldValues[field("Wind drift notes")].value).toBe("Wind pushed west");
    expect(actual.gearUsed[0].customFieldValues[field("Leader material")].value).toBe("Fluorocarbon");
    expect(actual.gearUsed[0].rigging).toBe("Harness");
    expect(actual.catches[0].customFieldValues[field("Strike strength")].value).toBe("Hard");
    expect(actual.lostFish[0].customFieldValues[field("Strike strength")].value).toBe("Light");

    await page.goto("/settings");
    await page.getByRole("button", { name: "Logbook Fields", exact: true }).click();
    await settings.getByRole("button", { name: "Hide Wind drift notes", exact: true }).click();
    await expect(settings.getByRole("button", { name: "Show Wind drift notes", exact: true })).toBeVisible();
    await page.goto("/trips");
    await page.locator('[data-view-trip="customization-trip"]').first().click();
    await expect(page.getByText("Wind pushed west", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
    await expect(editor.getByLabel("Wind drift notes")).toHaveCount(0);
  } finally {
    await resetLogbook(page, originalLogbook);
  }
});
