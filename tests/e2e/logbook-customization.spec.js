const { expect, test } = require("@playwright/test");
const { finishTripSave, freshLogbook, openSettingsTab, readLogbook, resetLogbook, seededLocation, stubExternalApis } = require("./helpers");

test("rigging search matches details and keeps visibility controls aligned and focused", async ({ page }) => {
  const original = await readLogbook(page);
  const book = await freshLogbook(page, { riggings: ["Texas", "Weightless"] });
  book.settings.riggingOptions = { Texas: { detailFields: { riggingWeight: { label: "Sliding weight", kind: "text" } } } };
  await resetLogbook(page, book);
  try {
    await page.goto("/settings");
    await openSettingsTab(page, page.getByRole("tab", { name: "Logbook Fields" }));
    await page.getByRole("button", { name: "Rigging", exact: true }).click();
    const panel = page.locator('[data-logbook-fields-panel="rigging"]');
    const search = panel.getByRole("searchbox");
    const visible = panel.getByRole("switch", { name: "Show Texas" });
    const edit = panel.getByRole("button", { name: "Edit Texas" });
    for (const width of [1086, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      for (const role of ["button", "switch"]) {
        const positions = await panel.getByRole("list").getByRole(role).evaluateAll(controls =>
          controls.map(control => control.getBoundingClientRect().left));
        expect(positions.length).toBeGreaterThan(1);
        expect(new Set(positions).size).toBe(1);
      }
      expect(await panel.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    }
    await search.fill("no matching rig");
    await expect(panel.getByRole("status")).toBeVisible();
    await search.fill("sliding");
    await expect(panel.getByRole("listitem")).toHaveCount(1);
    await visible.click();
    await expect(visible).not.toBeChecked();
    await expect(visible).toBeFocused();
    expect((await readLogbook(page)).settings.riggingOptions.Texas.hidden).toBe(true);
    await visible.press("Space");
    await expect(visible).toBeChecked();
    await edit.click();
    await expect(panel.getByRole("list")).toBeHidden();
    await expect(panel.getByLabel("Rigging name")).toBeFocused();
    await panel.getByRole("button", { name: "Cancel" }).click();
    await expect(edit).toBeFocused();
    await expect(search).toHaveValue("sliding");
    await panel.getByRole("button", { name: "Add rigging" }).click();
    await panel.getByLabel("Rigging name").fill("Custom harness");
    await panel.getByRole("button", { name: "Add detail field" }).click();
    await panel.getByLabel("Field name", { exact: true }).last().fill("Blade finish");
    await panel.getByRole("button", { name: "Save", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Edit Custom harness" })).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(panel.getByRole("listitem").filter({ hasText: "Custom harness" })).toContainText("Blade finish");
  } finally {
    await resetLogbook(page, original);
  }
});

test("method and catch rules, hidden answers, and rigging labels survive a trip edit", async ({ page }) => {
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
  book.settings.recordFields = { "field-license": { scope: "people", label: "Permit", kind: "text" } };
  book.riggings.push("Harness");
  await resetLogbook(page, book);
  await stubExternalApis(page);
  try {
    await page.goto("/settings");
    await openSettingsTab(page, page.getByRole("tab", { name: "Logbook Fields", exact: true }));
    const settings = page.locator("#logbookFieldSettings");
    const saved = page.locator("#logbookFieldSettingsStatus");
    async function saveField(label, scope, choices, outcome) {
      await settings.getByRole("button", { name: "Add custom field" }).click();
      const form = settings.locator("form");
      await expect(form.locator("[data-logbook-choices]")).toBeHidden();
      await form.getByLabel("Record type").selectOption(scope);
      await form.getByLabel("Field name").fill(label);
      if (scope === "trip") {
        await form.getByLabel("Limit to selected methods").check();
        await form.getByLabel("Fly Fishing", { exact: true }).check();
      }
      if (outcome) await form.locator('[name="outcome"]').selectOption(outcome);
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
    await saveField("Miss reason", "fish", "", "missed");
    await page.locator('[data-logbook-fields-tab="rigging"]').click();
    await settings.getByRole("button", { name: "Edit Harness", exact: true }).click();
    await settings.getByLabel("Rigging name").fill("Crawler harness");
    await settings.locator("form").getByRole("button", { name: "Save", exact: true }).click();
    await expect(settings.getByRole("button", { name: "Edit Crawler harness", exact: true })).toBeVisible();

    await page.goto("/trips");
    await page.locator('[data-view-trip="customization-trip"]').first().click();
    await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
    const editor = page.locator("#tripDialog");
    await editor.getByLabel("Permit", { exact: true }).fill("Local");
    await expect(editor.getByLabel("Wind drift notes")).toHaveCount(0);
    await editor.locator("#method").selectOption("Fly Fishing");
    await editor.getByLabel("Wind drift notes").fill("Wind pushed west");
    await editor.locator("#method").selectOption("Trolling");
    await expect(editor.getByLabel("Wind drift notes")).toHaveCount(0);
    await editor.locator("#method").selectOption("Fly Fishing");
    await expect(editor.getByLabel("Wind drift notes")).toHaveValue("Wind pushed west");
    const line = editor.locator(".gear-used-row");
    await line.locator("[data-toggle-row]").click();
    await line.getByLabel("Leader material").fill("Fluorocarbon");
    await editor.locator("#method").selectOption("Casting");
    await line.locator(".trip-gear-rigging").selectOption({ label: "Crawler harness" });
    const landed = editor.locator(".catch-row:not(.lost-fish-row)");
    await landed.locator("[data-toggle-row]").click();
    await landed.getByLabel("Strike strength").selectOption("Hard");
    await expect(landed.getByLabel("Miss reason")).toHaveCount(0);
    const lost = editor.locator(".lost-fish-row");
    await lost.locator("[data-toggle-row]").click();
    await lost.getByLabel("Strike strength").selectOption("Light");
    await lost.getByLabel("Miss reason").fill("Short strike");
    page.on("dialog", dialog => dialog.accept());
    await editor.locator("[data-trip-save]").first().click();
    await finishTripSave(page);
    await page.locator('[data-view-trip="customization-trip"]').first().click();
    await expect(page.getByText("Wind pushed west", { exact: true })).toBeVisible();
    const current = await readLogbook(page);
    const actual = current.trips.find(item => item.id === trip.id);
    expect(current.people.find(person => person.id === "angler").customFieldValues["field-license"].value).toBe("Local");
    expect(actual.people[0].customFieldValues).toBeUndefined();
    const field = label => Object.keys(current.settings.customFields).find(id => current.settings.customFields[id].label === label);
    expect(actual.waterTemp).toBe("58");
    expect(actual.customFieldValues[field("Wind drift notes")].value).toBe("Wind pushed west");
    expect(actual.gearUsed[0].customFieldValues[field("Leader material")].value).toBe("Fluorocarbon");
    expect(actual.gearUsed[0].rigging).toBe("Harness");
    expect(actual.catches[0].customFieldValues[field("Strike strength")].value).toBe("Hard");
    expect(actual.lostFish[0].customFieldValues[field("Strike strength")].value).toBe("Light");
    expect(actual.lostFish[0].customFieldValues[field("Miss reason")].value).toBe("Short strike");

    await page.goto("/settings");
    await openSettingsTab(page, page.getByRole("tab", { name: "Logbook Fields", exact: true }));
    await settings.getByRole("button", { name: "Hide Wind drift notes", exact: true }).click();
    await expect(settings.getByRole("button", { name: "Show Wind drift notes", exact: true })).toBeVisible();
    await settings.getByRole("button", { name: "Edit Permit", exact: true }).click();
    await settings.getByRole("button", { name: "Delete custom field", exact: true }).click();
    await expect(settings.getByRole("button", { name: "Edit Permit", exact: true })).toHaveCount(0);
    const afterDelete = await readLogbook(page);
    expect(afterDelete.settings.recordFields?.["field-license"]).toBeUndefined();
    expect(afterDelete.people.find(person => person.id === "angler").customFieldValues["field-license"].value).toBe("Local");
    await page.goto("/trips");
    await page.locator('[data-view-trip="customization-trip"]').first().click();
    await expect(page.getByText("Wind pushed west", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
    await editor.locator("#method").selectOption("Fly Fishing");
    await expect(editor.getByLabel("Wind drift notes")).toHaveCount(0);
  } finally {
    await resetLogbook(page, originalLogbook);
  }
});

test("gear targeting, method renames and missing defaults work with Mobile-shaped settings", async ({ page }) => {
  const original = await readLogbook(page);
  const book = await freshLogbook(page);
  book.methods = ["Fly Fishing", "Euro Nymphing"];
  book.settings.gearOptions = { beadMaterials: ["Stone"] };
  book.settings.recordFields = {
    "field-pattern": { scope: "lures", label: "Dressing", kind: "text", gearTypes: ["Fly"], methods: ["Fly Fishing"] },
    "field-bait": { scope: "lures", label: "Bait source", kind: "text", gearTypes: ["Live Bait"] }
  };
  await resetLogbook(page, book);
  await stubExternalApis(page);
  try {
    await page.goto("/gear");
    const form = page.locator("#lureForm");
    await page.getByRole("button", { name: "New Lure", exact: true }).click();
    await form.locator("#lureType").selectOption("Fly");
    await form.getByLabel("Dressing").fill("Mallard");
    await form.locator("[data-field-method]").selectOption("");
    await expect(form.getByLabel("Dressing")).toHaveCount(0);
    await form.locator("[data-field-method]").selectOption("Fly Fishing");
    await expect(form.getByLabel("Dressing")).toHaveValue("Mallard");
    await form.locator("#lureName").fill("Test fly");
    await form.locator('button[type="submit"]').click();
    await expect(form).toBeHidden();
    await page.getByRole("button", { name: "New Lure", exact: true }).click();
    await form.locator("#lureType").selectOption("Live Bait");
    await form.getByLabel("Bait source").fill("Creek");
    await form.locator("#lureName").fill("Shiner");
    await form.locator('button[type="submit"]').click();
    await expect(form).toBeHidden();
    const saved = await readLogbook(page);
    expect(saved.lures.find(item => item.type === "Fly")).toMatchObject({
      customFieldMethod: "Fly Fishing", customFieldValues: { "field-pattern": { value: "Mallard" } }
    });
    expect(saved.lures.find(item => item.type === "Live Bait").customFieldValues["field-bait"].value).toBe("Creek");
    await page.goto("/settings");
    await openSettingsTab(page, page.locator('[data-settings-tab="logbook-fields"]'));
    await page.locator('[data-logbook-fields-tab="lists"]').click();
    await expect(page.locator("[data-predefined-key]")).toHaveCount(24);
    const methods = page.locator('[data-predefined-key="methods"]');
    await methods.locator("summary").click();
    await methods.locator(".predefined-option-label").first().fill("Fly casting");
    await methods.locator(".profile-option input").first().check();
    await expect.poll(async () => (await readLogbook(page)).settings.recordFields["field-pattern"].methods).toEqual(["Fly casting"]);
    await methods.locator(".restore-predefined").click();
    await expect.poll(async () => (await readLogbook(page)).methods).toEqual(expect.arrayContaining(["Euro Nymphing", "Fly casting", "Fly Fishing", "Trolling"]));
    const materials = page.locator('[data-predefined-key="beadMaterials"]');
    await materials.locator("summary").click();
    await materials.locator(".restore-predefined").click();
    await expect.poll(async () => (await readLogbook(page)).settings.gearOptions.beadMaterials).toEqual(["Stone", "Soft", "Hard plastic", "Glass", "Other"]);
    await materials.getByRole("searchbox").fill("glass");
    await expect(materials.locator(".predefined-option-label:visible")).toHaveValue("Glass");
    const result = await readLogbook(page);
    expect(result.settings.methodTemperatureProfiles["fly casting"]).toBe(true);
    expect(result.lures.find(item => item.type === "Fly").customFieldMethod).toBe("Fly Fishing");
  } finally {
    await resetLogbook(page, original);
  }
});
