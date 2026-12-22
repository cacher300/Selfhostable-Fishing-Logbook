const { expect, test } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { failOnHtmlEscapedMarkup, fillDate, freshLogbook, openSettingsTab, resetLogbook, seededLocation, stubExternalApis } = require("./helpers");

async function routerSeed(page, tripOverrides = {}) {
  const document = await freshLogbook(page, {
    locations: [seededLocation()],
    lures: [{ id: "lure-blue", name: "Tom's \"Blue\" & Silver", type: "Spoon", color: "Blue & Silver", media: [] }],
    people: [{ id: "person-tom", name: "Tom & Avery" }],
    trips: [{
      id: "trip-amp",
      title: "Tom's & Avery's \"Morning\"",
      date: "2026-09-01",
      location: "Lake Erie & Bay",
      locationId: "loc-lake-erie",
      launch: "Port Clinton Launch",
      launchId: "launch-port-clinton",
      launchTime: "06:00",
      linesPulledTime: "09:00",
      hours: 3,
      targetSpecies: "Walleye",
      method: "Trolling",
      people: [{ id: "person-tom", name: "Tom & Avery" }],
      gearUsed: [{
        id: "gear-blue",
        startTime: "06:00",
        endTime: "09:00",
        side: "Port",
        presentation: "Downrigger",
        lureId: "lure-blue"
      }],
      catches: [{
        id: "catch-blue",
        personId: "person-tom",
        species: "Walleye & Perch",
        time: "07:30",
        setupLineId: "gear-blue",
        lureId: "lure-blue",
        coordinates: { latitude: 41.651, longitude: -82.822 },
        photos: []
      }],
      lostFish: [],
      ...tripOverrides
    }]
  });
  await resetLogbook(page, document);
  await stubExternalApis(page);
}

test.describe("pushState router", () => {
  test.describe.configure({ timeout: 90_000 });

  test.afterEach(async ({ page }) => {
    await resetLogbook(page, await freshLogbook(page));
  });

  test("share studio exports the chosen layout and keeps an edited text draft", async ({ page }) => {
    // A tall test photo with green in the middle distinguishes cropping from stretching.
    const photo = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 100;
      canvas.height = 300;
      const ctx = canvas.getContext("2d");
      ["red", "lime", "blue"].forEach((color, i) => { ctx.fillStyle = color; ctx.fillRect(0, i * 100, 100, 100); });
      return canvas.toDataURL().split(",")[1];
    });
    await page.route("**/uploads/trip-photos/postcard.png", route => route.fulfill({ contentType: "image/png", body: Buffer.from(photo, "base64") }));
    await routerSeed(page, {
      notePhotos: [{ id: "postcard-photo", category: "trip-photos", filename: "postcard.png", mediaType: "image" }],
      catches: [{ id: "grouped-catch", species: "Walleye", quantity: 4, time: "07:30", setupLineId: "gear-blue" }],
      lostFish: [{ id: "grouped-loss", possibleSpecies: "Walleye", quantity: 2 }]
    });
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="trip-amp"]').click();
    const summaryStats = page.locator("#tripSummaryDialog .report-stat-strip");
    await expect(summaryStats.locator("div").filter({ hasText: "Missed / lost" }).locator("strong")).toHaveText("2");
    await page.getByRole("button", { name: "Share Trip", exact: true }).click();
    const dialog = page.locator("#shareTripDialog");
    const report = dialog.locator(".share-report");
    await expect(dialog.locator("#sharePreviewMeta")).toBeHidden();
    await expect(report.locator(".report-timeline")).toBeVisible();
    await expect(report.locator(".report-metrics div").filter({ hasText: "Landed" })).toHaveText("4Landed");
    await expect(report.locator(".report-metrics div").filter({ hasText: "Lost" })).toHaveText("2Lost");
    await dialog.getByText("Postcard", { exact: true }).click();
    await expect(report.locator(".report-timeline")).toHaveCount(0);
    const checkPhotoExport = async () => {
      const sample = await report.evaluate(el => {
        const box = el.getBoundingClientRect(), hero = el.querySelector("figure").getBoundingClientRect();
        return { x: (hero.x - box.x + hero.width / 2) / box.width, y: (hero.y - box.y + hero.height * 0.1) / box.height };
      });
      const jpgEvent = page.waitForEvent("download");
      await dialog.getByRole("button", { name: "Download JPG" }).click();
      const jpg = await readFile(await (await jpgEvent).path());
      const pixel = await page.evaluate(async ({ base64, x, y }) => {
        const img = new Image();
        img.src = `data:image/jpeg;base64,${base64}`;
        await img.decode();
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.drawImage(img, Math.round(x * img.width), Math.round(y * img.height), 1, 1, 0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data);
      }, { base64: jpg.toString("base64"), ...sample });
      expect(pixel[1]).toBeGreaterThan(240);
      expect(pixel[0]).toBeLessThan(10);
    };
    await checkPhotoExport();
    await dialog.getByText("Included in image").click();
    await dialog.getByRole("checkbox", { name: "Catch timeline", exact: true }).check();
    await dialog.getByText("Scorecard", { exact: true }).click();
    await expect(report.locator(".report-highlights")).toBeVisible();
    await expect(report.locator(".report-timeline")).toHaveCount(0);
    const pngEvent = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download PNG" }).click();
    const png = await pngEvent;
    const bytes = await readFile(await png.path());
    expect(bytes.readUInt32BE(16)).toBe(1200);
    expect(bytes.readUInt32BE(20)).toBeGreaterThan(200);
    expect(bytes.length).toBeGreaterThan(15000);
    await dialog.getByText("Postcard", { exact: true }).click();
    await expect(report.locator(".report-timeline")).toBeVisible();

    await dialog.locator("#shareTripTheme").selectOption("clean-light");
    await dialog.locator("#shareTripHeadline").fill("A morning on the water");
    for (const name of ["Data sheet", "By angler"]) {
      await dialog.getByText(name, { exact: true }).click();
      await expect(report.locator("h3")).toHaveText("A morning on the water");
      await expect(report.locator(".print-photo")).toHaveClass(/is-portrait/);
      await checkPhotoExport();
    }
    await expect(report.locator(".print-totals")).toContainText("4Landed");
    await dialog.getByText("Postcard", { exact: true }).click();
    await page.setViewportSize({ width: 375, height: 812 });
    await dialog.getByRole("tab", { name: "Text Report" }).click();
    const editor = dialog.getByRole("textbox", { name: "Editable text report" });
    await expect(dialog.locator("#sharePreviewMeta")).toContainText("words");
    await expect(editor).toBeInViewport();
    await expect(editor).toHaveValue(/Finished 4 out of 6/);
    await editor.fill("A personal trip recap.");
    await dialog.getByRole("tab", { name: "Image Report" }).click();
    await expect(dialog.locator("#sharePreviewMeta")).toBeHidden();
    await expect(dialog.getByRole("radio", { name: "Postcard" })).toBeChecked();
    await dialog.getByText("Customize image", { exact: true }).click();
    await dialog.getByLabel("Headline", { exact: true }).fill("Sunrise at the launch");
    await expect(report.getByRole("heading", { name: "Sunrise at the launch" })).toBeVisible();
    await dialog.getByRole("tab", { name: "Text Report" }).click();
    await expect(editor).toHaveValue("A personal trip recap.");
    const txtEvent = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download TXT" }).click();
    expect(await readFile(await (await txtEvent).path(), "utf8")).toBe("A personal trip recap.");
    await dialog.getByRole("button", { name: "Replace draft with generated text" }).click();
    await expect(editor).toHaveValue(/Sunrise at the launch/);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test("primary navigation updates URL and browser history restores panels", async ({ page }) => {
    await routerSeed(page);
    await page.goto("/", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "Gear", exact: true }).click();
    await expect(page).toHaveURL(/\/gear$/);
    await expect(page.locator("body")).toHaveAttribute("data-active-view", "gear");
    await expect(page.locator(".topbar h2")).toHaveText("Gear");

    await page.getByRole("button", { name: "Stats", exact: true }).click();
    await expect(page).toHaveURL(/\/stats$/);
    await expect(page.locator("body")).toHaveAttribute("data-active-view", "stats");
    await expect(page.locator(".topbar h2")).toHaveText("Stats");

    await page.goBack();
    await expect(page).toHaveURL(/\/gear$/);
    await expect(page.locator("body")).toHaveAttribute("data-active-view", "gear");
    await expect(page.locator(".topbar h2")).toHaveText("Gear");

    await page.goForward();
    await expect(page).toHaveURL(/\/stats$/);
    await expect(page.locator("body")).toHaveAttribute("data-active-view", "stats");
    await expect(page.locator(".topbar h2")).toHaveText("Stats");
  });

  test("reload on a pushed route keeps the same view", async ({ page }) => {
    await routerSeed(page);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Gallery", exact: true }).click();
    await expect(page).toHaveURL(/\/gallery$/);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toHaveAttribute("data-active-view", "gallery");
    await expect(page.locator(".topbar h2")).toHaveText("Gallery");
  });

  test("stats query string survives same-view navigation", async ({ page }) => {
    await routerSeed(page);
    await page.goto("/stats?method=Trolling&range=season", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#statsMethodFilter")).toHaveValue("Trolling");
    await page.getByRole("button", { name: "Stats", exact: true }).click();
    await expect(page).toHaveURL(/\/stats\?method=Trolling&range=season$/);
    await expect(page.locator("body")).toHaveAttribute("data-active-view", "stats");
  });

  test("rendered ampersands and apostrophes are not double escaped", async ({ page }) => {
    failOnHtmlEscapedMarkup(page);
    await routerSeed(page);
    const lureName = "Tom's \"Blue\" & Silver";
    const tripTitle = "Tom's & Avery's \"Morning\"";

    await page.goto("/gear", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#baitInventoryTable")).toContainText(lureName);
    await expect(page.locator("#baitInventoryTable")).not.toContainText("&amp;");

    await page.getByRole("button", { name: "Trips", exact: true }).click();
    await expect(page.locator("#tripTable")).toContainText(tripTitle);
    await expect(page.locator("#tripTable")).not.toContainText("&amp;");

    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillDate(page, "#tripDate", "10/05/2026");
    await page.locator("#tripLocation").selectOption("loc-lake-erie");
    await page.locator("#method").selectOption({ label: "Trolling" });
    await page.getByRole("button", { name: "Add Rod", exact: true }).click();
    await expect(page.locator("#tripGearRows .gear-used-row").last().locator(".trip-gear-lure")).toContainText(lureName);
    await page.locator("#tripDialog").evaluate((dialog) => dialog.close());

    await page.locator('.table-row[data-view-trip="trip-amp"]').click();
    await expect(page.locator("#tripSummaryDialog")).toContainText(tripTitle);
    await expect(page.locator("#tripSummaryDialog")).toContainText(lureName);
    await expect(page.locator("#tripSummaryDialog")).not.toContainText("&amp;");
    await page.locator("#tripSummaryDialog").evaluate((dialog) => dialog.close());

    await page.getByRole("button", { name: "Map", exact: true }).click();
    const marker = page.locator(".leaflet-marker-icon, .leaflet-interactive").first();
    await expect(marker).toBeVisible();
    await marker.click({ force: true });
    await expect(page.locator(".leaflet-popup-content")).toContainText("Walleye & Perch at Lake Erie & Bay");
    await expect(page.locator(".leaflet-popup-content")).not.toContainText("&amp;");
  });

  test("main surfaces do not render escaped markup strings", async ({ page }) => {
    failOnHtmlEscapedMarkup(page);
    await routerSeed(page);
    const assertCleanBodyText = async () => {
      const text = await page.locator("body").evaluate((body) => body.innerText);
      expect(text).not.toMatch(/&lt;|&amp;amp;|&#039;|<div/);
    };

    await page.goto("/trips", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "New Trip", exact: true }).click();
    await fillDate(page, "#tripDate", "10/05/2026");
    await page.locator("#tripLocation").selectOption("loc-lake-erie");
    await page.locator("#method").selectOption({ label: "Trolling" });
    await page.getByRole("button", { name: "Add Rod", exact: true }).click();
    await page.getByRole("button", { name: "Add Catch", exact: true }).click();
    await assertCleanBodyText();
    await page.locator("#tripDialog").evaluate((dialog) => dialog.close());

    await page.locator('.table-row[data-view-trip="trip-amp"]').click();
    await expect(page.locator("#tripSummaryDialog")).toBeVisible();
    await assertCleanBodyText();
    await page.getByRole("button", { name: "Share Trip", exact: true }).click();
    await expect(page.locator("#shareTripDialog")).toBeVisible();
    await assertCleanBodyText();
    await page.locator("#shareTripDialog").evaluate((dialog) => dialog.close());
    await page.locator("#tripSummaryDialog").evaluate((dialog) => dialog.close());

    for (const [route, panel] of [
      ["/stats", "#basicStatsPanel"],
      ["/leaderboard", "#leaderboardPanel"],
      ["/bests", "#personalBestsPanel"],
      ["/expeditions", "#expeditionsPanel"],
      ["/checklists", "#checklistsPanel"],
      ["/gallery", "#galleryPanel"],
      ["/map", "#mapPanel"],
      ["/gear", "#gearPanel"],
      ["/settings", "#settingsPanel"]
    ]) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(page.locator(panel)).toBeVisible();
      await assertCleanBodyText();
    }

    await page.goto("/gear", { waitUntil: "domcontentloaded" });
    await page.locator("#lureDialog").evaluate((dialog) => dialog.showModal());
    await expect(page.locator("#lureDialog")).toBeVisible();
    await assertCleanBodyText();
    await page.locator("#lureDialog").evaluate((dialog) => dialog.close());
    await page.locator("#flasherDialog").evaluate((dialog) => dialog.showModal());
    await expect(page.locator("#flasherDialog")).toBeVisible();
    await assertCleanBodyText();
    await page.locator("#flasherDialog").evaluate((dialog) => dialog.close());

    await page.goto("/settings", { waitUntil: "domcontentloaded" });
    for (const tab of await page.locator("[data-settings-tab]").evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("data-settings-tab")))) {
      await openSettingsTab(page, page.locator(`[data-settings-tab="${tab}"]`));
      await assertCleanBodyText();
    }

    await page.getByRole("button", { name: "Wiki", exact: true }).click();
    await expect(page.locator("#wikiPanel")).toBeVisible();
    await assertCleanBodyText();

    await page.getByRole("button", { name: "Map", exact: true }).click();
    const marker = page.locator(".leaflet-marker-icon, .leaflet-interactive").first();
    await expect(marker).toBeVisible();
    await marker.click({ force: true });
    await expect(page.locator(".leaflet-popup-content")).toBeVisible();
    await assertCleanBodyText();
  });
});
