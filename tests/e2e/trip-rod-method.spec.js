const { expect, test } = require("@playwright/test");
const { fillDate, freshLogbook, openSettingsTab, readLogbook, resetLogbook, stubExternalApis } = require("./helpers");

test("saved setup cards keep method defaults, rod answers and focus through autosave and validation", async ({ page }) => {
  await page.setViewportSize({ width: 980, height: 680 });
  const method = "Fly Fishing";
  const book = await freshLogbook(page, {
    rodReelCombos: [{ id: "dry", shortName: "Dry fly" }, { id: "wet", shortName: "Nymph" }]
  });
  book.settings.defaultSavedSetupIds = {};
  book.settings.savedSetups = Array.from({ length: 14 }, (_, index) => ({
    id: `setup-${index}`, method, name: `River ${index}`, rows: Array(index ? 1 : 14).fill({ comboId: "dry" })
  }));
  book.settings.recordFields = { "field-flow": { scope: "savedSetups", methods: [method], label: "Flow", kind: "text" } };
  book.settings.customFields = { "field-leader": { scope: "setup", methods: [method], label: "Leader", kind: "text" } };
  await resetLogbook(page, book);
  await stubExternalApis(page);
  await page.goto("/settings");
  await openSettingsTab(page, page.locator('[data-settings-tab="saved-setups"]'));
  const group = page.locator('[data-saved-setup-method-section="Fly Fishing"]');
  const toggle = group.locator(".saved-setup-method-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator('[data-saved-setup-method-section="Trolling"]')).toHaveCount(0);
  await group.locator(".add-saved-setup").click();
  const active = group.locator('[data-saved-setup-editing="true"]');
  const name = active.locator(".saved-setup-name");
  await expect(name).toBeFocused();
  await expect(active.locator(".edit-saved-setup")).toBeInViewport({ ratio: 1 });
  await name.fill("river 0");
  await active.locator(".saved-setup-combo").selectOption("wet");
  await active.locator(".finish-saved-setup-edit").click();
  await expect(active.getByRole("alert")).toContainText("unique");
  await name.fill("Evening hatch");
  const flow = active.locator('[data-custom-field="field-flow"]');
  await flow.fill("Low");
  const settings = async () => (await readLogbook(page)).settings;
  await expect.poll(async () => (await settings()).savedSetups.at(-1).customFieldValues?.["field-flow"]?.value).toBe("Low");
  await expect(flow).toBeFocused();
  await expect(active.locator(".saved-setup-row[open]")).toHaveCount(1);
  const id = (await settings()).savedSetups.at(-1).id;
  await group.locator(".saved-setup-default").selectOption(id);
  await expect(toggle).toContainText("Default: Evening hatch");
  await expect(active.locator(".spread-default-badge")).toBeVisible();
  await group.locator('[data-saved-setup-id="setup-0"] .edit-saved-setup').press("Enter");
  await active.locator(".add-saved-setup-row").click();
  const last = active.locator(".saved-setup-row").last();
  await expect(last.locator(".saved-setup-combo")).toBeFocused();
  await expect(last.locator("summary")).toBeInViewport({ ratio: 1 });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(last.locator(".saved-setup-combo")).toBeFocused();
  await last.locator(".saved-setup-combo").selectOption("wet");
  await expect(last.locator("summary")).toContainText("Nymph");
  await active.locator(".add-another-setup-rod").click();
  await expect(last.locator(".saved-setup-combo")).toBeFocused();
  await expect(last.locator("summary")).toBeInViewport({ ratio: 1 });
  await last.locator(".remove-saved-setup-row").click();
  await active.locator(".saved-setup-row summary").first().click();
  await active.locator(".saved-setup-row").first().locator(".remove-saved-setup-row").click();
  await last.locator("summary").click();
  await last.locator('[data-custom-field="field-leader"]').fill("6X");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const result = await settings();
  expect(result.defaultSavedSetupIds[method]).toBe(id);
  expect(result.savedSetups[0].rows).toHaveLength(14);
  expect(result.savedSetups[0].rows.at(-1)).toMatchObject({ comboId: "wet", customFieldValues: { "field-leader": { value: "6X" } } });
  await toggle.click();
  await group.locator(".saved-setup-default").selectOption("");
  await expect.poll(async () => (await settings()).defaultSavedSetupIds[method]).toBeUndefined();
});

test("trolling display shares fixed layouts and boat choices without saving the 11-rod preview", async ({ page }) => {
  const book = await freshLogbook(page, { rodReelCombos: [{ id: "one", shortName: "Wire" }] });
  book.settings.trollingSpreadOrientation = "auto";
  book.settings.trollingBoatStyle = "tinCat";
  book.settings.trollingSpreads = [{ id: "kings", name: "Chinook Salmon Spread", spread: [
    { side: "Port", comboId: "one", presentation: "Low Diver" }
  ] }];
  await resetLogbook(page, book);
  await stubExternalApis(page);
  await page.goto("/settings");
  const panel = page.locator('[data-spread-display="general"]');
  const preview = panel.locator("trolling-spread");
  await expect(preview).toContainText("Chinook Salmon Spread");
  await expect(panel.getByLabel("Tin Can", { exact: true })).toBeChecked();
  await expect(panel.getByLabel("Vertical", { exact: true })).toBeChecked();
  await expect(panel.getByRole("radio")).toHaveCount(8);
  const beforeSample = await readLogbook(page);
  await panel.getByLabel("Show 11-rod sample").check();
  await expect(preview.locator(".spread-main-line")).toHaveCount(11);
  await expect(preview).toHaveAttribute("data-layout", "vertical");
  expect(await readLogbook(page)).toEqual(beforeSample);
  await panel.getByLabel("Show 11-rod sample").uncheck();
  await expect(preview.locator(".spread-main-line")).toHaveCount(1);
  await panel.getByLabel("Show 11-rod sample").check();
  await panel.getByLabel("Sport V", { exact: true }).check();
  await panel.getByLabel("Horizontal", { exact: true }).check();
  await expect.poll(async () => (await readLogbook(page)).settings).toMatchObject({
    trollingBoatStyle: "sport", trollingSpreadOrientation: "horizontal", trollingSpreads: book.settings.trollingSpreads
  });
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(preview).toHaveAttribute("data-layout", "horizontal");
  await expect(preview.locator(".spread-main-line")).toHaveCount(11);
  await page.reload();
  await openSettingsTab(page, page.locator('[data-settings-tab="trolling-spread"]'));
  await page.locator(".spread-display-disclosure summary").click();
  const library = page.locator('[data-spread-display="library"]');
  await expect(library.getByLabel("Sport V", { exact: true })).toBeChecked();
  await expect(library.getByLabel("Horizontal", { exact: true })).toBeChecked();
  await expect(library.locator(".spread-main-line")).toHaveCount(1);
  await expect(library.locator("trolling-spread")).toContainText("Chinook Salmon Spread");
  await page.locator(".edit-trolling-spread").click();
  await page.locator(".trolling-spread-preview-heading").click();
  const savedDiagram = page.locator("[data-trolling-spread-preview] trolling-spread");
  await expect(savedDiagram).toContainText("Wire");
  await library.getByLabel("Classic", { exact: true }).check();
  await expect(savedDiagram.locator("img")).toHaveAttribute("src", /classic\.png$/);
  await expect.poll(async () => (await readLogbook(page)).settings.trollingBoatStyle).toBe("classic");
});

test("spread and rod cards reveal new entries and retain edits through validation and autosave", async ({ page }) => {
  await page.setViewportSize({ width: 980, height: 680 });
  const book = await freshLogbook(page, {
    rodReelCombos: [{ id: "combo", shortName: "Copper 300" }, { id: "diver", shortName: "Blue diver" }]
  });
  const rod = { comboId: "combo", side: "Port", presentation: "Downrigger" };
  book.settings.trollingSpreads = Array.from({ length: 15 }, (_, index) => ({
    id: `spread-${index}`, name: `Spread ${index}`, spread: Array(index ? 1 : 14).fill(rod)
  }));
  book.settings.customFields = { "field-line": { scope: "setup", methods: ["Trolling"], label: "Setback", kind: "text" } };
  book.settings.recordFields = { "field-water": { scope: "trollingSpreads", label: "Depth", kind: "text" } };
  await resetLogbook(page, book);
  await stubExternalApis(page);
  await page.goto("/settings");
  await openSettingsTab(page, page.locator('[data-settings-tab="trolling-spread"]'));
  await page.locator("#addTrollingSpreadButton").click();
  const card = page.locator('[data-trolling-spread-editing="true"]');
  const name = card.locator(".trolling-spread-name");
  await expect(name).toBeFocused();
  await expect(card.locator(".edit-trolling-spread")).toBeInViewport({ ratio: 1 });
  await name.fill("spread 0");
  await card.locator(".finish-trolling-spread-edit").click();
  await expect(card.getByRole("alert")).toContainText("unique");
  await name.fill("Morning kings");
  await card.locator(".finish-trolling-spread-edit").click();
  await expect(card.locator(".trolling-spread-combo")).toBeFocused();
  await card.locator(".trolling-spread-combo").selectOption("combo");
  const depth = card.locator('[data-custom-field="field-water"]');
  await depth.fill("40 ft");
  const saved = async () => (await readLogbook(page)).settings.trollingSpreads;
  await expect.poll(async () => (await saved()).at(-1).customFieldValues?.["field-water"]?.value).toBe("40 ft");
  await expect(depth).toBeFocused();
  await expect(card.locator(".trolling-spread-row[open]")).toHaveCount(1);
  await card.locator(".edit-trolling-spread").click();
  await expect(card).toHaveCount(0);
  await page.locator('[data-trolling-spread-id="spread-0"] button').press("Enter");
  await card.locator(".add-trolling-spread-row").click();
  const added = card.locator(".trolling-spread-row").last();
  await expect(added.locator("select").first()).toBeFocused();
  await expect(added.locator("summary")).toBeInViewport({ ratio: 1 });
  await added.locator(".trolling-spread-combo").selectOption("diver");
  await added.locator(".trolling-spread-side").selectOption("Starboard");
  await added.locator(".trolling-spread-presentation").selectOption("High Diver");
  await added.locator(".trolling-spread-dipsey-color").fill("Purple");
  await expect(added.locator("summary")).toContainText("Starboard · High Diver · Purple");
  await card.locator(".add-another-spread-rod").click();
  await expect(added.locator(".trolling-spread-combo")).toBeFocused();
  await expect(added.locator("summary")).toBeInViewport({ ratio: 1 });
  await added.locator(".remove-trolling-spread-row").click();
  await card.locator(".trolling-spread-row").first().locator("summary").click();
  await card.locator(".trolling-spread-row").first().locator(".remove-trolling-spread-row").click();
  await added.locator("summary").click();
  await added.locator('[data-custom-field="field-line"]').fill("75");
  await card.locator(".trolling-spread-preview-heading").click();
  await expect(card.locator("[data-trolling-spread-preview]")).toBeVisible();
  await card.locator(".finish-trolling-spread-edit").click();
  await expect(card).toHaveCount(0);
  const rows = (await saved())[0].spread;
  expect(rows).toHaveLength(14);
  expect(rows.at(-1)).toMatchObject({
    comboId: "diver", side: "Starboard", presentation: "High Diver", dipseyDiverColor: "Purple",
    customFieldValues: { "field-line": { value: "75" } }
  });
});

test("trip rod choices follow the fishing method and retain the selected combo", async ({ page }) => {
  const rods = [
    { id: "downrigger", name: "Downrigger", type: "Downrigging" },
    { id: "dipsey", name: "Diver", type: "Dipsey" },
    { id: "casting", name: "Baitcaster", type: "Baitcaster" },
    { id: "spinning", name: "Spinning", type: "Spinning" },
    { id: "untyped", name: "Untyped" }
  ];
  await resetLogbook(page, await freshLogbook(page, {
    locations: [{ id: "lake", name: "Test Lake", launches: [] }],
    rods,
    rodReelCombos: rods.map(rod => ({ id: `combo-${rod.id}`, shortName: `${rod.name} combo`, rodId: rod.id }))
  }));
  await stubExternalApis(page);
  await page.goto("/trips");
  await page.getByRole("button", { name: "New Trip", exact: true }).click();
  await fillDate(page, "#tripDate", "11/13/2026");
  await page.locator("#tripLocation").selectOption("lake");
  const method = page.locator("#method");
  await method.selectOption("Casting");
  await page.locator("#addTripGearButton").click();

  const combo = page.locator(".trip-gear-combo");
  const available = combo.locator("option:not(:disabled)");
  await expect(available).toHaveText(["No combo selected", "Baitcaster combo", "Spinning combo", "Untyped combo"]);
  await combo.selectOption("combo-casting");
  await method.selectOption("Trolling");
  await expect(available).toHaveText(["No combo selected", "Downrigger combo", "Diver combo", "Untyped combo"]);
  await expect(combo).toHaveValue("combo-casting");
  await expect(combo.locator('option[value="combo-casting"]')).toHaveJSProperty("disabled", true);

  await method.selectOption("Jigging");
  await expect(available).toHaveText(["No combo selected", "Spinning combo", "Untyped combo"]);
  await method.selectOption("Casting");
  await expect(combo.locator('option[value="combo-casting"]')).toHaveJSProperty("disabled", false);
  await expect(combo).toHaveValue("combo-casting");

  await page.locator("#pickSavedSetupButton").click();
  await page.locator("#createSavedSetupButton").click();
  await expect(page.locator("#newSavedSetupDialog .saved-setup-combo option")).toHaveText([
    "Select rod / reel combo", "Baitcaster combo", "Spinning combo", "Untyped combo"
  ]);
});

test("importing a saved spread only prompts when setup details would be replaced", async ({ page }) => {
  const book = await freshLogbook(page, {
    locations: [{ id: "lake", name: "Test Lake", launches: [] }],
    rods: [{ id: "rod", name: "Trolling rod", type: "Trolling" }],
    rodReelCombos: [{ id: "combo", shortName: "Trolling combo", rodId: "rod" }]
  });
  book.settings.customFields = { "field-line": { scope: "setup", methods: ["Trolling"], label: "Setback", kind: "text" } };
  book.settings.trollingSpreads = [{ id: "spread", name: "One rigger", spread: [{
    comboId: "combo", side: "Port", presentation: "Downrigger", customFieldValues: { "field-line": { label: "Setback", value: "75" } }
  }] }];
  await resetLogbook(page, book);
  await stubExternalApis(page);
  await page.goto("/trips");
  await page.getByRole("button", { name: "New Trip", exact: true }).click();
  await fillDate(page, "#tripDate", "11/13/2026");
  await page.locator("#tripLocation").selectOption("lake");
  await page.locator("#method").selectOption("Trolling");
  await page.locator("#addTripGearButton").click();

  const dialogs = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  const pick = page.locator("#pickTrollingSpreadButton");
  const choice = page.locator('[data-pick-trolling-spread="spread"]');
  await pick.click();
  await choice.click();
  await expect(page.locator("#trollingSpreadPickerDialog")).toBeHidden();
  expect(dialogs).toEqual([]);
  await expect(page.locator(".trip-gear-combo")).toHaveValue("combo");

  const row = page.locator(".gear-used-row");
  if (await row.evaluate(el => el.classList.contains("collapsed"))) await row.locator("[data-toggle-row]").click();
  await expect(row.locator('[data-custom-field="field-line"]')).toHaveValue("75");
  const diagram = page.locator("#tripTrollingSpreadCanvas trolling-spread");
  await expect(diagram).toHaveAttribute("data-layout", "vertical");
  await diagram.getByRole("button", { name: "Rotate spread" }).click();
  await row.locator(".trip-gear-change-note").fill("Recorded setup change");
  await expect(diagram).toHaveAttribute("data-layout", "horizontal");
  expect((await readLogbook(page)).settings.trollingSpreadOrientation).toBeUndefined();
  await pick.click();
  await choice.click();
  expect(dialogs).toEqual(["Replace the current setup with the One rigger spread?"]);
  await expect(row.locator(".trip-gear-change-note")).toHaveValue("Recorded setup change");
});
