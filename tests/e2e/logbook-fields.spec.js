const { expect, test } = require("@playwright/test");
const { finishTripSave, freshLogbook, openSettingsTab, readLogbook, resetLogbook, seededLocation, stubExternalApis } = require("./helpers");

test("manages lists and scoped fields in one place and uses custom rig fields in setup rows", async ({ page }) => {
  const base = await freshLogbook(page, { locations: [seededLocation()] });
  await resetLogbook(page, {
    ...base,
    settings: {
      ...base.settings, timeFormat: "12", hiddenLogbookFields: { "setup.leaderStrengthLb": true },
      riggingOptions: { Texas: { detailFields: {
        riggingWeight: { label: "Bullet weight", kind: "number" },
        riggingHookSize: { label: "Hook size", kind: "choice", choices: ["#3"] }
      } } }
    },
    trips: [{
      id: "rig-field-trip", title: "Rig field trip", date: "2026-09-15", method: "Casting", targetSpecies: "Walleye",
      location: "Lake Erie", locationId: "loc-lake-erie", launchTime: "13:05", linesPulledTime: "15:00", people: [],
      gearUsed: [{ id: "line", startTime: "13:05", endTime: "15:00", rigging: "Texas", riggingWeight: "1/8 oz", riggingHookSize: "#1" }],
      catches: [], lostFish: []
    }]
  });
  await stubExternalApis(page);
  await page.goto("/settings");
  await openSettingsTab(page, "logbook-fields");
  const fields = page.locator("#logbookFieldSettings");
  await expect(fields.getByRole("heading", { name: "Gear", exact: true })).toBeVisible();
  await expect(fields.getByRole("heading", { name: "Places", exact: true })).toBeVisible();
  await expect(fields.getByRole("heading", { name: "Other sections", exact: true })).toBeVisible();
  await expect(fields.getByRole("button", { name: "Waterbodies", exact: true })).toBeVisible();
  await expect(fields.getByRole("button", { name: "Trolling spreads", exact: true })).toBeVisible();
  await expect(fields.locator("[data-logbook-field]")).toHaveCount(0);

  await page.getByRole("button", { name: "Categories", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Search categories" })).toBeVisible();
  await page.locator('[data-logbook-fields-tab="rigging"]').click();
  await fields.getByRole("button", { name: "Add rigging", exact: true }).click();
  await fields.getByLabel("Rigging name").fill("Custom rig E2E");
  await fields.locator('[data-rigging-detail="riggingWeight"]').getByLabel("Input type").selectOption("number");
  await fields.getByRole("button", { name: "Add detail field" }).click();
  await fields.getByLabel("Field name", { exact: true }).last().fill("Swivel style");
  await fields.getByLabel("Input type").last().selectOption("choice");
  await fields.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#logbookFieldSettingsStatus")).toHaveText("Enter at least one choice.");
  await fields.getByLabel("Choices (one per line)").last().fill("Ball bearing\nBarrel");
  await expect(fields.getByText("Example placeholder")).toHaveCount(0);
  await fields.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => {
    const settings = (await readLogbook(page)).settings;
    return Object.entries(settings.riggingOptions?.["Custom rig E2E"]?.detailFields || {})
      .find(([key]) => key.startsWith("customRiggingField_"))?.[1].label;
  }).toBe("Swivel style");

  await page.goto("/trips");
  await page.locator('.table-row[data-view-trip="rig-field-trip"]').click();
  await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
  await expect(page.locator("#launchTime").locator("xpath=..").locator(".time-picker-value")).toHaveText("1:05 PM");
  const setup = page.locator("#tripGearRows .gear-used-row").first();
  await setup.locator("[data-toggle-row]").click();
  await expect(setup.locator(".trip-gear-leader-strength")).toBeHidden();
  await expect(setup.getByRole("textbox", { name: "Bullet weight" })).toHaveValue("1/8 oz");
  await expect(setup.getByRole("combobox", { name: "Hook size" })).toHaveValue("#1");
  await setup.locator(".trip-gear-rigging").selectOption("Custom rig E2E");
  await setup.getByRole("spinbutton", { name: "Weight", exact: true }).fill("1.25");
  await setup.getByRole("textbox", { name: "Hook size" }).fill("1/0");
  await setup.getByRole("combobox", { name: "Swivel style" }).selectOption("Ball bearing");
  await page.locator("#tripDialog [data-trip-save]").first().click();
  await finishTripSave(page);
  const saved = await readLogbook(page);
  const detailKey = Object.keys(saved.settings.riggingOptions["Custom rig E2E"].detailFields)
    .find(key => key.startsWith("customRiggingField_"));
  expect(saved.trips[0].gearUsed[0][detailKey]).toBe("Ball bearing");
  expect(saved.trips[0].gearUsed[0].riggingWeight).toBe("1.25");
  expect(saved.trips[0].gearUsed[0].riggingHookSize).toBe("1/0");
  expect(saved.trips[0].launchTime).toBe("13:05");
});

test("deletes a live line and its setup events while retaining the fish record", async ({ page }) => {
  const base = await freshLogbook(page, { locations: [seededLocation()] });
  await resetLogbook(page, {
    ...base,
    trips: [{
      id: "live-line-trip", title: "Live line trip", date: "2026-09-15", method: "Trolling", targetSpecies: "Walleye",
      location: "Lake Erie", locationId: "loc-lake-erie", launchTime: "13:05", linesPulledTime: "15:00",
      liveStatus: "active", people: [],
      gearUsed: [
        { id: "delete-line", startTime: "13:05", endTime: "14:00", presentation: "Downrigger" },
        { id: "keep-line", startTime: "14:00", presentation: "High Diver" }
      ],
      catches: [{ id: "catch", species: "Walleye", setupLineId: "delete-line", time: "13:30", ballDepth: "25", photos: [] }],
      lostFish: [],
      liveEvents: [
        { id: "setup", kind: "setup-added", time: "13:05", relatedId: "delete-line" },
        { id: "fish", kind: "catch", time: "13:30", relatedId: "catch" }
      ]
    }]
  });
  await stubExternalApis(page);
  await page.goto("/trips");
  await page.locator('.table-row[data-view-trip="live-line-trip"]').click();
  await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
  page.once("dialog", dialog => dialog.accept());
  await page.locator('[data-gear-id="delete-line"]').getByRole("button", { name: "Delete line" }).click();
  await page.locator("#tripDialog [data-trip-save]").first().click();
  await finishTripSave(page);

  const [saved] = (await readLogbook(page)).trips;
  expect(saved.gearUsed.map(line => line.id)).toEqual(["keep-line"]);
  expect(saved.liveEvents.map(event => event.id)).toEqual(["fish"]);
  expect(saved.catches[0]).toMatchObject({ id: "catch", species: "Walleye", setupLineId: "", ballDepth: "25" });
});
