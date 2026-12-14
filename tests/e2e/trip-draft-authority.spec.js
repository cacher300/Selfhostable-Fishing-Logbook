const { expect, test } = require("@playwright/test");
const { finishTripSave,
  fillDate,
  freshLogbook,
  readLogbook,
  resetLogbook,
  seededLocation,
  stubExternalApis
} = require("./helpers");

async function resetWith(page, overrides = {}) {
  const base = await freshLogbook(page, { locations: [seededLocation()] });
  const document = {
    ...base,
    ...overrides,
    settings: {
      ...base.settings,
      ...(overrides.settings || {}),
      units: {
        ...base.settings.units,
        ...(overrides.settings?.units || {})
      }
    }
  };
  await resetLogbook(page, document);
  await stubExternalApis(page);
}

async function fillBasics(page, {
  title = "Draft authority trip",
  date = "09/15/2026",
  target = "Walleye",
  method = "Casting",
  start = "06:00",
  end = "10:00"
} = {}) {
  await page.locator("#tripTitle").fill(title);
  await fillDate(page, "#tripDate", date);
  await page.locator("#tripLocation").selectOption({ label: "Lake Erie" });
  await page.locator("#tripLaunch").selectOption({ label: "Port Clinton Launch" });
  await page.locator("#targetSpecies").selectOption({ label: target });
  await page.locator("#method").selectOption({ label: method });
  await page.locator("#launchTime").fill(start);
  await page.locator("#linesPulledTime").fill(end);
}

async function saveTrip(page) {
  await page.locator("#tripDialog [data-trip-save]").first().click();
  await finishTripSave(page);
}

async function openSeededTrip(page, tripId) {
  await page.locator(`.table-row[data-view-trip="${tripId}"]`).click();
  await expect(page.locator("#tripSummaryDialog")).toBeVisible();
  await page.getByRole("button", { name: "Edit Trip", exact: true }).click();
  await expect(page.locator("#tripDialog")).toBeVisible();
}

test.describe("trip draft is the editor authority", () => {
  test.setTimeout(60_000);
  test.afterEach(async ({ page }) => {
    await resetLogbook(page, await freshLogbook(page));
  });

  test("river waterbodies hide trip depth fields and appear in Basic Stats", async ({ page }) => {
    const lake = { ...seededLocation(), waterbodyType: "lake" };
    const pond = { id: "pond", name: "Test Pond", waterbodyType: "pond", coordinates: { latitude: 42, longitude: -82 } };
    await resetWith(page, { locations: [lake, pond], trips: [lake, pond].map(location => ({
      id: `trip-${location.id}`, date: "2026-09-15", title: `Trip to ${location.name}`,
      location: location.name, locationId: location.id, method: "Casting", hours: 2, gearUsed: [],
      catches: [{ id: `fish-${location.id}`, species: "Walleye", quantity: 3 }], lostFish: []
    })) });
    await page.goto("/trips", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page, { title: "River trip" });
    const editor = page.locator("#tripDialog");
    const depth = editor.getByLabel(/Thermocline depth/);
    const fow = editor.getByLabel(/FOW range/);
    await expect(depth).toBeVisible();
    await expect(fow).toBeVisible();

    await page.getByRole("button", { name: "Add location", exact: true }).click();
    const picker = page.locator("#locationDialog");
    await picker.locator("#locationPickerMap").click({ position: { x: 170, y: 110 } });
    await picker.getByRole("textbox", { name: "Name", exact: true }).fill("Test River");
    const type = picker.getByLabel("Waterbody type");
    await expect(type.locator("option")).toHaveText(["Lake", "Pond", "River"]);
    await type.selectOption("river");
    await picker.getByRole("button", { name: "Save Pin" }).click();
    await expect(picker).toBeHidden();
    await expect(editor.locator("#tripLocation")).toHaveValue("loc-test-river");
    await expect(depth).toBeHidden();
    await expect(fow).toBeHidden();
    await editor.locator("#tripLocation").selectOption("pond");
    await expect(depth).toBeVisible();
    await expect(fow).toBeVisible();
    await editor.locator("#tripLocation").selectOption("loc-test-river");
    await saveTrip(page);

    const saved = await readLogbook(page);
    expect(saved.locations.find(location => location.id === "loc-test-river")?.waterbodyType).toBe("river");
    expect(saved.trips.find(trip => trip.title === "River trip")?.locationId).toBe("loc-test-river");
    await page.goto("/stats", { waitUntil: "domcontentloaded" });
    await page.locator("#basicStatsPanel > summary").click();
    const comparison = page.locator('[data-basic-table="waterbodyType"]');
    await expect(page.getByRole("heading", { name: "Catch by waterbody type" })).toBeVisible();
    for (const name of ["Lake", "Pond", "River"]) await expect(comparison.getByText(name, { exact: true })).toBeVisible();
  });

  test("adding a waterbody and area leaves existing pins intact and saves both selections", async ({ page }) => {
    await resetWith(page);
    await page.goto("/trips", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page);

    const picker = page.locator("#locationDialog");
    const name = picker.getByRole("textbox", { name: "Name", exact: true });
    const map = picker.locator("#locationPickerMap");
    const savePin = picker.getByRole("button", { name: "Save Pin" });
    await page.getByRole("button", { name: "Add location", exact: true }).click();
    await expect(picker.getByRole("heading", { name: "Add Location" })).toBeVisible();
    await expect(name).toHaveValue("");
    await expect(picker.locator("#deleteLocationDialogButton")).toBeHidden();
    await map.click({ position: { x: 170, y: 110 } });
    await name.fill("lake erie");
    const duplicate = page.waitForEvent("dialog", { timeout: 5000 });
    const duplicateSave = savePin.click();
    const warning = await duplicate;
    expect(warning.message()).toContain("waterbody with that name already exists");
    await warning.accept();
    await duplicateSave;
    await expect(picker).toBeVisible();
    await name.fill("Audit Lake");
    await savePin.click();
    await expect(picker).toBeHidden();
    await expect(page.locator("#tripLocation")).toHaveValue("loc-audit-lake");
    await expect(page.locator("#tripLaunch")).toHaveValue("");

    for (const area of ["First area", "Second area"]) {
      await page.getByRole("button", { name: "Add area", exact: true }).click();
      await expect(picker.getByRole("heading", { name: "Add Area" })).toBeVisible();
      await expect(name).toHaveValue("");
      await expect(picker.locator("#deleteLocationDialogButton")).toBeHidden();
      await name.fill(area);
      await map.click({ position: { x: 170, y: 110 } });
      await savePin.click();
      await expect(picker).toBeHidden();
    }

    await page.locator("#tripDialog [data-trip-draft-save]").first().click();
    await expect(page.locator("#tripDialog")).toBeHidden();
    const saved = await readLogbook(page);
    expect(saved.locations.find(location => location.id === seededLocation().id)).toEqual(seededLocation());
    expect(saved.locations.find(location => location.id === "loc-audit-lake").launches.map(area => area.name)).toEqual(["First area", "Second area"]);
    expect(saved.trips[0]).toMatchObject({ locationId: "loc-audit-lake", location: "Audit Lake",
      launchId: "loc-audit-lake-launch-second-area", launch: "Second area" });
  });

  test("silent DOM value writes are ignored but normal edits persist", async ({ page }) => {
    await resetWith(page, {
      trips: [{
        id: "trip-authority",
        title: "Original title",
        date: "2026-09-10",
        location: "Lake Erie",
        locationId: "loc-lake-erie",
        launch: "Port Clinton Launch",
        launchId: "launch-port-clinton",
        launchTime: "06:00",
        linesPulledTime: "09:00",
        hours: 3,
        targetSpecies: "Walleye",
        method: "Casting",
        people: [],
        gearUsed: [],
        catches: [{ id: "catch-1", species: "Walleye", time: "07:00", photos: [] }],
        lostFish: []
      }]
    });
    await page.goto("/trips", { waitUntil: "domcontentloaded" });

    await openSeededTrip(page, "trip-authority");
    await page.locator("#tripTitle").evaluate((element) => { element.value = "Silent title"; });
    await page.locator('#catchRows .catch-row[data-catch-id="catch-1"] .catch-species').evaluate((element) => { element.value = "Perch"; });
    await saveTrip(page);

    let trip = (await readLogbook(page)).trips.find((item) => item.id === "trip-authority");
    expect(trip.title).toBe("Original title");
    expect(trip.catches[0].species).toBe("Walleye");

    await openSeededTrip(page, "trip-authority");
    await page.locator("#tripTitle").fill("Normal title");
    await page.locator('#catchRows .catch-row[data-catch-id="catch-1"] [data-toggle-row]').click();
    await page.locator('#catchRows .catch-row[data-catch-id="catch-1"] .catch-species').selectOption({ label: "Perch" });
    await saveTrip(page);

    trip = (await readLogbook(page)).trips.find((item) => item.id === "trip-authority");
    expect(trip.title).toBe("Normal title");
    expect(trip.catches[0].species).toBe("Perch");
  });

  test("Rig components save on setup, catch and missed-fish rows and appear in Stats", async ({ page }) => {
    const fishTackle = { rodId: "rod", setupLineId: "line", lureId: "tube", rigging: "Texas", photos: [] };
    await resetWith(page, {
      rods: [{ id: "rod", name: "Spinning rod", type: "Spinning" }],
      lures: [{ id: "tube", name: "Tube", type: "Soft Plastic" }],
      trips: [{
        id: "trip-jighead", title: "Jighead trip", date: "2026-09-15", method: "Jigging", targetSpecies: "Walleye",
        location: "Lake Erie", locationId: "loc-lake-erie", launchTime: "06:00", linesPulledTime: "09:00", hours: 3, people: [],
        gearUsed: [{ id: "line", startTime: "06:00", endTime: "09:00", rodId: "rod", lureId: "tube", rigging: "Texas" }],
        catches: [{ id: "catch", species: "Walleye", time: "07:00", quantity: 2, ...fishTackle }],
        lostFish: [{ id: "missed", possibleSpecies: "Walleye", time: "07:30", ...fishTackle }]
      }]
    });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/trips");
    await openSeededTrip(page, "trip-jighead");
    const setup = page.locator("#tripGearRows .gear-used-row");
    const caught = page.locator("#catchRows .catch-row");
    const missed = page.locator("#lostFishRows .catch-row");
    for (const row of [setup, caught, missed]) await row.locator("[data-toggle-row]").click();
    const setupColor = setup.getByLabel("Jighead color");
    const caughtColor = caught.getByLabel("Jighead color");
    const missedColor = missed.getByLabel("Jighead color");
    await expect(setupColor).toBeHidden();
    await setup.getByRole("combobox", { name: "Rigging", exact: true }).selectOption("Jighead", { timeout: 5000 });
    await expect(setupColor).toBeVisible();
    await setup.getByLabel("Jighead weight").fill("1/8 oz");
    await setup.getByRole("textbox", { name: "Hook size", exact: true }).fill("#2");
    await setupColor.fill("Pearl");
    await setupColor.press("Tab");
    await expect(caughtColor).toHaveValue("Pearl");
    await expect(missedColor).toHaveValue("Pearl");
    await caughtColor.fill("Junebug");
    await caught.getByLabel("Jighead weight").fill("7 g");
    await missedColor.fill("White");
    await setupColor.fill("Pearl white");
    await setupColor.press("Tab");
    await expect(caughtColor).toHaveValue("Junebug");
    await expect(missedColor).toHaveValue("White");
    await saveTrip(page);

    const [saved] = (await readLogbook(page)).trips;
    expect(saved.gearUsed[0].jigheadColor).toBe("Pearl white");
    expect(saved.gearUsed[0].riggingWeight).toBe("1/8 oz");
    expect(saved.gearUsed[0].riggingHookSize).toBe("#2");
    expect(saved.catches[0].jigheadColor).toBe("Junebug");
    expect(saved.catches[0].riggingWeight).toBe("7 g");
    expect(saved.lostFish[0].jigheadColor).toBe("White");
    await openSeededTrip(page, "trip-jighead");
    await caught.locator("[data-toggle-row]").click();
    await expect(caughtColor).toHaveValue("Junebug");
    const fishRigging = caught.getByRole("combobox", { name: "Rigging", exact: true });
    await fishRigging.selectOption("Drop-shot");
    await expect(caughtColor).toBeHidden();
    await expect(caught.getByLabel("Hook-to-weight distance")).toBeVisible();
    await expect(caught.getByLabel("Drop-shot weight")).toHaveValue("");
    await fishRigging.selectOption("Weightless");
    await expect(caught.getByLabel("Weight", { exact: true })).toBeHidden();
    await expect(caught.getByLabel("Hook size")).toBeVisible();
    await fishRigging.selectOption("Jighead");
    await expect(caughtColor).toHaveValue("");

    await page.goto("/stats?tab=advanced&compare=jigheadColor&show=fish");
    await expect(page.locator("#workReportTitle")).toHaveText("Jighead color");
    const results = page.locator("#comparisonBuilderTable");
    await expect(results.locator(".work-bar").filter({ hasText: "Junebug" }).locator("strong")).toHaveText("2");
    await page.locator("#statsCompareMetricSelect").selectOption("lost");
    await expect(results.getByRole("button", { name: /^White\b/ }).locator("strong")).toHaveText("1");
    await page.goto("/stats?tab=advanced&compare=riggingWeight&show=fish");
    await expect(page.locator("#workReportTitle")).toHaveText("Jighead & sinker weight");
    await expect(results.getByRole("button", { name: /^7 g Jighead\b/ }).locator("strong")).toHaveText("2");
    expect(errors).toEqual([]);
  });

  test("duplicating a catch then editing the copy persists both rows", async ({ page }) => {
    await resetWith(page);
    await page.goto("/trips", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page);
    await page.locator("#personRows .person-select").selectOption("__new__");
    await page.locator("#personRows .person-name").fill("Avery");
    await page.getByRole("button", { name: "Add Catch", exact: true }).click();
    const first = page.locator("#catchRows .catch-row").first();
    await first.locator(".catch-species").selectOption({ label: "Walleye" });
    await first.locator(".catch-length").fill("20 in");
    await first.locator(".catch-time").fill("07:10");
    await first.locator(".duplicate-catch").click();
    const copy = page.locator("#catchRows .catch-row").nth(1);
    await expect(copy.locator(".catch-time")).toBeVisible();
    await expect(copy.locator(".catch-time")).toHaveValue("");
    await copy.locator(".catch-species").selectOption({ label: "Perch" });
    await copy.locator(".catch-length").fill("12 in");
    await copy.locator(".catch-time").fill("08:20");
    await saveTrip(page);

    const catches = (await readLogbook(page)).trips[0].catches;
    expect(catches).toHaveLength(2);
    expect(catches.map((item) => item.species)).toEqual(["Walleye", "Perch"]);
    expect(catches.map((item) => item.length)).toEqual(["20 in", "12 in"]);
  });

  test("solo person assignments shown on fish rows save without warnings", async ({ page }) => {
    await resetWith(page);
    await page.goto("/trips", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page);

    await page.getByRole("button", { name: "Add Catch", exact: true }).click();
    const first = page.locator("#catchRows .catch-row").first();
    await first.locator(".catch-species").selectOption({ label: "Walleye" });
    await expect(first.locator(".catch-person")).toHaveValue("");

    await page.locator("#personRows .person-select").selectOption("__new__");
    await page.locator("#personRows .person-name").fill("Avery");
    const personId = await page.locator("#personRows .person-row").getAttribute("data-person-id");
    await expect(first.locator(".catch-person")).toHaveValue(personId);
    await page.getByRole("button", { name: "Add Catch", exact: true }).click();
    const second = page.locator("#catchRows .catch-row").nth(1);
    await second.locator(".catch-species").selectOption({ label: "Perch" });
    await expect(second.locator(".catch-person")).toHaveValue(personId);

    await page.getByRole("button", { name: "Add Missed Fish", exact: true }).click();
    const lost = page.locator("#lostFishRows .catch-row");
    await lost.locator(".catch-possible-species").selectOption({ label: "Walleye" });
    await expect(lost.locator(".catch-person")).toHaveValue(personId);

    await first.locator(".catch-time").fill("08:00");
    await second.locator(".catch-time").fill("08:15");
    await lost.locator(".catch-time").fill("08:30");
    await page.locator("#tripDialog [data-trip-save]").first().click();
    await expect(page.locator("#tripDialog")).toBeHidden();

    const [trip] = (await readLogbook(page)).trips;
    expect(trip.people).toMatchObject([{ id: personId, name: "Avery" }]);
    expect(trip.catches.map((item) => item.personId)).toEqual([personId, personId]);
    expect(trip.lostFish.map((item) => item.personId)).toEqual([personId]);
  });

  test("saved setups and trolling spreads persist applied gear rows", async ({ page }) => {
    const gear = {
      rods: [
        { id: "rod-cast", name: "Casting Rod", media: [] },
        { id: "rod-troll", name: "Trolling Rod", media: [] }
      ],
      reels: [
        { id: "reel-cast", name: "Casting Reel", media: [] },
        { id: "reel-troll", name: "Trolling Reel", media: [] }
      ],
      rodReelCombos: [
        { id: "combo-cast", rodId: "rod-cast", reelId: "reel-cast", shortName: "Cast Combo" },
        { id: "combo-troll", rodId: "rod-troll", reelId: "reel-troll", shortName: "Troll Combo" }
      ],
      settings: {
        savedSetups: [{ id: "setup-cast", name: "Casting Setup", method: "Casting", rows: [{ comboId: "combo-cast" }] }],
        defaultSavedSetupIds: { Casting: "setup-cast" },
        trollingSpreads: [{ id: "spread-troll", name: "Port Rigger", spread: [{ comboId: "combo-troll", side: "Port", presentation: "Downrigger" }] }],
        defaultTrollingSpreadId: "spread-troll"
      }
    };
    await resetWith(page, gear);
    await page.goto("/trips", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page, { title: "Saved setup trip", method: "Casting" });
    await page.getByRole("button", { name: "Select setup", exact: true }).click();
    await page.locator('[data-pick-saved-setup="setup-cast"]').click();
    await page.locator("#savedSetupPickerDialog").evaluate((dialog) => dialog.close());
    await saveTrip(page);

    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page, { title: "Spread trip", method: "Trolling" });
    await page.getByRole("button", { name: "Pick Spread", exact: true }).click();
    await page.locator('[data-pick-trolling-spread="spread-troll"]').click();
    await expect(page.locator("#trollingSpreadPickerDialog")).toBeHidden();
    await saveTrip(page);

    const trips = (await readLogbook(page)).trips;
    expect(trips.find((trip) => trip.title === "Saved setup trip").gearUsed[0]).toMatchObject({ comboId: "combo-cast", rodId: "rod-cast", reelId: "reel-cast" });
    expect(trips.find((trip) => trip.title === "Spread trip").gearUsed[0]).toMatchObject({ comboId: "combo-troll", side: "Port", presentation: "Downrigger" });
  });

  test("manual catch coordinates persist", async ({ page }) => {
    await resetWith(page);
    await page.goto("/trips", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page);
    await page.getByRole("button", { name: "Add Catch", exact: true }).click();
    const row = page.locator("#catchRows .catch-row").first();
    await row.locator(".catch-species").selectOption({ label: "Walleye" });
    await row.evaluate((element) => {
      const latitude = element.querySelector(".catch-latitude");
      const longitude = element.querySelector(".catch-longitude");
      latitude.value = "41.6001";
      longitude.value = "-82.9002";
      latitude.dispatchEvent(new Event("input", { bubbles: true }));
      longitude.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await saveTrip(page);

    expect((await readLogbook(page)).trips[0].catches[0].manualCoordinates).toMatchObject({
      latitude: 41.6001,
      longitude: -82.9002,
      manual: true
    });
  });

  test("creates and picks a setup without leaving the trip draft", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await resetWith(page, {
      rods: [{ id: "drift-rod", name: "Drift Rod" }],
      reels: [{ id: "drift-reel", name: "Drift Reel" }],
      rodReelCombos: [{ id: "drift-combo", rodId: "drift-rod", reelId: "drift-reel" }],
      settings: { savedSetups: [], defaultSavedSetupIds: {} }
    });
    await page.goto("/trips", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page, { title: "Morning drift", method: "Drifting" });
    await page.getByRole("button", { name: "Select setup", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Select setup" });
    await expect(picker).toContainText("No saved Drifting setups yet.");
    await picker.getByRole("button", { name: "Create Setup", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Create Setup" });
    await expect(editor).toContainText("Drifting");
    const name = editor.getByRole("textbox", { name: "Setup name" });
    await name.fill("Discarded draft");
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(editor).toBeHidden();
    await picker.getByRole("button", { name: "Create Setup", exact: true }).click();
    await expect(name).toBeEmpty();
    await name.fill("Drift pair");
    await editor.getByRole("combobox", { name: "Rod / reel combo" }).selectOption("drift-combo");
    await editor.getByRole("button", { name: "Add Rod", exact: true }).click();
    await editor.getByRole("button", { name: "Save Setup", exact: true }).click();
    await expect(editor.getByRole("alert")).toContainText("Choose a combo");
    await editor.getByRole("combobox", { name: "Rod / reel combo" }).last().selectOption("drift-combo");
    await editor.getByRole("button", { name: "Save Setup", exact: true }).click();
    await expect(editor).toBeHidden();

    const setup = picker.getByRole("button", { name: /Drift pair/ });
    await expect(setup).toBeFocused();
    await expect(page.locator("#tripGearRows .gear-used-row")).toHaveCount(0);
    await setup.click();
    await expect(picker).toBeHidden();
    await expect(page.locator("#tripTitle")).toHaveValue("Morning drift");
    await expect(page.locator("#tripGearRows .gear-used-row")).toHaveCount(2);
    await saveTrip(page);

    const document = await readLogbook(page);
    expect(document.settings.savedSetups).toMatchObject([
      { name: "Drift pair", method: "Drifting", rows: [{ comboId: "drift-combo" }, { comboId: "drift-combo" }] }
    ]);
    expect(document.trips[0].gearUsed.map((row) => row.comboId)).toEqual(["drift-combo", "drift-combo"]);
  });

  test("defaults a new catch to the only rod and aligns its depth fields", async ({ page }) => {
    await resetWith(page, {
      rods: [{ id: "rod-one", name: "First Rod" }, { id: "rod-two", name: "Second Rod" }],
      reels: [{ id: "reel-one", name: "Reel" }],
      rodReelCombos: [
        { id: "combo-one", rodId: "rod-one", reelId: "reel-one" },
        { id: "combo-two", rodId: "rod-two", reelId: "reel-one" }
      ],
      settings: { savedSetups: [], defaultSavedSetupIds: {} }
    });
    await page.goto("/trips", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page);

    const addRod = page.getByRole("button", { name: "Add Rod", exact: true });
    const addCatch = page.getByRole("button", { name: "Add Catch", exact: true });
    const gearRows = page.locator("#tripGearRows .gear-used-row");
    const catches = page.locator("#catchRows .catch-row");
    await addRod.click();
    await gearRows.first().locator(".trip-gear-combo").selectOption("combo-one");
    const firstLine = await gearRows.first().getAttribute("data-gear-id");
    await addCatch.click();
    const firstCatch = catches.first();
    await expect(firstCatch.locator(".catch-rod")).toHaveValue(firstLine);
    await firstCatch.locator(".catch-species").selectOption({ label: "Walleye" });
    const fields = await firstCatch.locator(".catch-rod-field, .catch-water-depth-field, .catch-depth-down-field")
      .evaluateAll((labels) => labels.map((label) => {
        const title = label.querySelector("span").getBoundingClientRect();
        const control = label.querySelector("input, select").getBoundingClientRect();
        return { top: control.top, height: control.height, gap: control.top - title.bottom };
      }));
    expect(fields).toHaveLength(3);
    for (const field of fields) {
      expect(field.top).toBeCloseTo(fields[0].top);
      expect(field.height).toBeCloseTo(fields[0].height);
      expect(field.gap).toBeLessThanOrEqual(8);
    }

    await addRod.click();
    await gearRows.last().locator(".trip-gear-combo").selectOption("combo-two");
    await addCatch.click();
    await expect(catches.last().locator(".catch-rod")).toHaveValue("");
    await catches.last().locator(".catch-species").selectOption({ label: "Perch" });
    await expect(firstCatch.locator(".catch-rod")).toHaveValue(firstLine);
    await saveTrip(page);

    const [walleye, perch] = (await readLogbook(page)).trips[0].catches;
    expect(walleye).toMatchObject({ setupLineId: firstLine, rodId: "rod-one" });
    expect(perch).toMatchObject({ setupLineId: "", rodId: "" });
  });

  test("defaults a single trolling line but leaves main and cheater choices open", async ({ page }) => {
    await resetWith(page, {
      rods: [{ id: "trolling-rod", name: "Trolling Rod" }],
      reels: [{ id: "trolling-reel", name: "Trolling Reel" }],
      rodReelCombos: [{ id: "trolling-combo", rodId: "trolling-rod", reelId: "trolling-reel" }],
      settings: { trollingSpreads: [], defaultTrollingSpreadId: "" }
    });
    await page.goto("/trips", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page, { method: "Trolling" });
    await page.getByRole("button", { name: "Add Rod", exact: true }).click();
    const gear = page.locator("#tripGearRows .gear-used-row");
    await gear.locator(".trip-gear-combo").selectOption("trolling-combo");
    await gear.locator(".catch-presentation").selectOption({ label: "Downrigger" });
    const lineId = await gear.getAttribute("data-gear-id");

    const addCatch = page.getByRole("button", { name: "Add Catch", exact: true });
    const catches = page.locator("#catchRows .catch-row");
    await addCatch.click();
    await expect(catches.first().locator(".catch-setup-line")).toHaveValue(lineId);
    await catches.first().locator(".catch-species").selectOption({ label: "Walleye" });
    await gear.locator(".trip-gear-cheater").check();
    await addCatch.click();
    await expect(catches.last().locator(".catch-setup-line")).toHaveValue("");
    await catches.last().locator(".catch-species").selectOption({ label: "Perch" });
    await saveTrip(page);

    const [walleye, perch] = (await readLogbook(page)).trips[0].catches;
    expect(walleye).toMatchObject({ setupLineId: lineId, presentation: "Downrigger" });
    expect(perch).toMatchObject({ setupLineId: "" });
  });

  test("photo queue autofill persists photo reference and capture time", async ({ page }) => {
    await resetWith(page);
    await page.route("**/api/photo-queue", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ photos: [{
        filename: "queued.jpg",
        capturedAt: "2026-09-15T07:45:00",
        captureDate: "2026-09-15",
        captureTime: "07:45",
        coordinates: { latitude: 41.61, longitude: -82.91 }
      }] })
    }));
    await page.route("**/api/photo-queue/copy", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        category: "catch-photos",
        filename: "queued-copy.jpg",
        capturedAt: "2026-09-15T07:45:00",
        captureDate: "2026-09-15",
        captureTime: "07:45",
        coordinates: { latitude: 41.61, longitude: -82.91 }
      })
    }));
    await page.route("**/api/bathymetry/**", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ fowCaught: "32 ft", depth_ft: 32, depth_source: "stub" })
    }));
    await page.goto("/trips", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page, { date: "09/15/2026" });
    await page.getByRole("button", { name: "Autofill from Queue", exact: true }).click();
    await expect(page.locator("#catchRows .catch-row")).toHaveCount(1);
    await saveTrip(page);

    const catchItem = (await readLogbook(page)).trips[0].catches[0];
    expect(catchItem.time).toBe("07:45");
    expect(catchItem.photos[0]).toMatchObject({ category: "catch-photos", filename: "queued-copy.jpg" });
  });

  test("unit-aware depth strings persist unchanged", async ({ page }) => {
    await resetWith(page, {
      settings: { units: { depth: "m" } }
    });
    await page.goto("/trips", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillBasics(page);
    await page.getByRole("button", { name: "Add Catch", exact: true }).click();
    const row = page.locator("#catchRows .catch-row").first();
    await row.locator(".catch-species").selectOption({ label: "Walleye" });
    await row.locator(".catch-water-depth").fill("12 m");
    await saveTrip(page);

    expect((await readLogbook(page)).trips[0].catches[0].waterDepth).toBe("12 m");
  });
});
