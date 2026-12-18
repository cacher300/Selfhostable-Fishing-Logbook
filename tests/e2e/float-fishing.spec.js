const { expect, test } = require("@playwright/test");
const { finishTripSave, fillDate, freshLogbook, readLogbook, resetLogbook, stubExternalApis } = require("./helpers");

test("saves and reopens a Float Fishing rig without editing an imported live trip", async ({ page }) => {
  const liveTrip = {
    id: "running", title: "Current trip", date: "2026-11-14", method: "Casting", locationId: "river",
    location: "Test River", targetSpecies: "Rainbow Trout", launchTime: "08:00", liveStatus: "active",
    people: [], gearUsed: [], catches: [], lostFish: [], liveEvents: [{ id: "start", kind: "trip-started", time: "08:00", title: "Trip started" }]
  };
  const rods = [{ id: "pin", type: "Centerpin", name: "Centerpin" }, { id: "cast", type: "Baitcasting", name: "Baitcaster" }, { id: "troll", type: "Trolling", name: "Troller" }];
  const book = await freshLogbook(page, {
    locations: [{ id: "river", name: "Test River", launches: [] }], trips: [liveTrip], rods,
    rodReelCombos: rods.map(rod => ({ id: `combo-${rod.id}`, shortName: rod.name, rodId: rod.id }))
  });
  book.settings.units.depth = "m";
  delete book.floatMethodSeeded;
  book.methods = book.methods.filter(method => method !== "Float Fishing");
  await resetLogbook(page, book);
  await stubExternalApis(page);
  await page.goto("/trips");
  await page.getByRole("button", { name: "New Trip", exact: true }).click();
  await fillDate(page, "#tripDate", "11/13/2026");
  await page.locator("#tripTitle").fill("Test float trip");
  await page.locator("#tripLocation").selectOption("river");
  await page.locator("#targetSpecies").selectOption("Rainbow Trout");
  const method = page.locator("#method");
  await method.selectOption("Float Fishing");
  await expect(page.locator("#launchTime")).toHaveValue("");
  await expect(page.locator("#linesPulledTime")).toHaveValue("");
  await page.locator("#launchTime").fill("07:00");
  await page.locator("#linesPulledTime").fill("09:00");
  await page.locator("#addTripGearButton").click();
  const combo = page.locator(".trip-gear-combo");
  await expect(combo.locator('option[value="combo-cast"]')).toBeEnabled();
  await expect(combo.locator('option[value="combo-troll"]')).toHaveCount(0);
  await combo.selectOption("combo-pin");
  const rig = page.getByRole("group", { name: "Float rig", exact: true });
  await expect(rig).toBeVisible();
  await expect(page.getByText("Drift Control", { exact: false })).toHaveCount(0);
  await rig.getByLabel("Float mounting").selectOption("Fixed");
  await rig.getByLabel("Float rating (g)").fill("6");
  await rig.getByLabel("Shot pattern").selectOption("Tapered");
  await rig.getByLabel("Float to hook (ft)").fill("-5");
  await rig.getByLabel("Leader length (ft)").fill("2");
  await rig.getByLabel("Hook size").fill("#8");
  await rig.getByLabel("River current").selectOption("Moderate");

  const save = page.locator("#tripDialog [data-trip-save]").first();
  await save.click();
  await expect(page.locator("#tripFormMessage")).toContainText("Float to hook (ft) must be a positive number");
  await rig.getByLabel("Float to hook (ft)").fill("5.5");
  await save.click();
  await finishTripSave(page);
  const { trips } = await readLogbook(page);
  expect(trips.find(trip => trip.id === liveTrip.id)).toEqual(liveTrip);
  const saved = trips.find(trip => trip.title === "Test float trip");
  expect(saved.thermoclineDepth).toBeUndefined();
  expect(saved.gearUsed[0]).toMatchObject({ comboId: "combo-pin", startTime: "07:00", endTime: "09:00" });
  expect(saved.gearUsed[0].floatRig).toEqual({ mount: "Fixed", ratingGrams: "6", floatToHook: "5.5", shotPattern: "Tapered", leaderLength: "2", hookSize: "#8", current: "Moderate" });

  await page.reload();
  await page.locator(`[data-view-trip="${saved.id}"]`).first().click();
  await expect(page.getByRole("columnheader", { name: "Float rig" })).toBeVisible();
  await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
  const rod = page.locator(".gear-used-row").first();
  if (await rod.evaluate(el => el.classList.contains("collapsed"))) await rod.locator("[data-toggle-row]").click();
  await expect(rig.getByLabel("Float to hook (ft)")).toHaveValue("5.5");
  await method.selectOption("Casting");
  await expect(rig).toBeHidden();
});
