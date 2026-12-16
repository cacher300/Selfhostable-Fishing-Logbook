const { expect, test } = require("@playwright/test");
const { freshLogbook, resetLogbook, seededLocation, stubExternalApis } = require("./helpers");

test("completed tracks expand and sharing locations requires opting in per layout", async ({ page }) => {
  const point = { latitude: 43, longitude: -79, timestamp: 1000, segmentId: "first" };
  const book = await freshLogbook(page, {
    locations: [seededLocation()],
    trips: [{
      id: "track-trip", title: "Recorded outing", date: "2026-09-15", method: "Casting", targetSpecies: "Walleye",
      location: "Lake Erie", locationId: "loc-lake-erie", launchTime: "13:00", linesPulledTime: "15:00",
      liveStatus: "completed", people: [], gearUsed: [],
      catches: [{ id: "landed", species: "Walleye", time: "13:02", coordinates: { latitude: 43.005, longitude: -79 } }],
      lostFish: [{ id: "lost", possibleSpecies: "Pike", time: "13:03", coordinates: { latitude: 43.002, longitude: -79 } }],
      track: { points: [point, { ...point, latitude: 43.01, timestamp: 65_000 }] }
    }]
  });

  book.settings.units.distance = "km";
  await resetLogbook(page, book);
  await stubExternalApis(page);
  await page.route("**/*.basemaps.cartocdn.com/**", route => route.abort());
  await page.goto("/trips");
  await page.locator('.table-row[data-view-trip="track-trip"]').click();
  const track = page.locator("[data-report-track]");
  await expect(track.locator(":scope > .report-section-title")).toContainText("1.11 km");
  await track.getByRole("button", { name: "Expand track" }).click();
  await expect(track.locator("dialog .leaflet-container")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(track.locator(":scope > .leaflet-container")).toBeVisible();
  await page.locator("#summaryShareTripButton").click();
  const dialog = page.locator("#shareTripDialog");
  await dialog.getByText("Included in image").click();
  const checkbox = dialog.getByRole("checkbox", { name: "Track & catch map" });
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await expect(dialog.locator(".share-track-frame svg")).toBeVisible();
  await expect(dialog.locator(".share-track-legend")).toContainText("Lost");
  await dialog.getByText("Postcard", { exact: true }).click();
  await expect(dialog.locator(".share-track-frame")).toHaveCount(0);
  await dialog.getByText("Field journal", { exact: true }).click();
  await expect(checkbox).toBeChecked();
  await checkbox.uncheck();
  await expect(dialog.locator(".share-track-frame")).toHaveCount(0);
});

test("share layouts retain a long catch log and let each layout keep its own choices", async ({ page }) => {
  const catches = Array.from({ length: 50 }, (_, index) => ({
    id: `fish-${index}`, species: "Walleye", time: "13:02", released: index < 3,
    notes: index === 49 ? "Last catch" : ""
  }));
  const book = await freshLogbook(page, {
    locations: [seededLocation()],
    trips: [{
      id: "share-trip", title: "Long day", date: "2026-09-15", method: "Casting", targetSpecies: "Walleye",
      location: "Lake Erie", locationId: "loc-lake-erie", launchTime: "13:00", linesPulledTime: "15:00",
      people: [], gearUsed: [], catches, lostFish: []
    }]
  });

  const checkMapExports = async () => {
    const tile = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      const context = canvas.getContext("2d");
      context.fillStyle = "#00ff00";
      context.fillRect(0, 0, 32, 32);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    await page.route(/https:\/\/(?:[abc]\.tile\.openstreetmap\.org|[abc]\.tile\.opentopomap\.org|server\.arcgisonline\.com)\//, route =>
      route.fulfill({ contentType: "image/png", headers: { "Access-Control-Allow-Origin": "*" }, body: Buffer.from(tile, "base64") }));
    const book = await freshLogbook(page, {
      lures: [{ id: "spoon", name: "Silver spoon" }],
      flashers: [{ id: "flasher", name: "Green flasher" }],
      trips: [{
        id: "map-share", title: "Great Lakes day", date: "2026-09-15", method: "Trolling",
        location: "Lake Ontario", launchTime: "13:00", linesPulledTime: "15:00", people: [],
        gearUsed: [{ id: "line", lureId: "spoon", flasherId: "flasher", presentation: "Downrigger" }],
        catches: [{ id: "fish", species: "Trout", weight: 8, setupLineId: "line", coordinates: { latitude: 43.7, longitude: -79.3 } }],
        lostFish: [], track: { points: [
          { latitude: 43.7, longitude: -79.3, timestamp: 1000, segmentId: "one" },
          { latitude: 43.71, longitude: -79.28, timestamp: 2000, segmentId: "one" }
        ] }
      }]
    });
    await resetLogbook(page, book);
    await stubExternalApis(page);
    await page.goto("/trips");
    await page.locator('.table-row[data-view-trip="map-share"]').click();
    await page.locator("#summaryShareTripButton").click();
    const dialog = page.locator("#shareTripDialog");
    const report = dialog.locator(".share-report");
    await dialog.getByText("Included in image").click();
    const fonts = [];
    for (const name of ["Field journal", "Postcard", "Scorecard", "Trip brief", "Catch log"]) {
      await dialog.getByText(name, { exact: true }).click();
      fonts.push(await report.locator(".report-header h3").evaluate(element => getComputedStyle(element).fontFamily));
      await dialog.locator("#shareStatBiggest").check();
      await dialog.locator("#shareShowHighlights").check();
      await expect(report.locator(".report-metrics")).toContainText("Trout");
      await expect(report.locator(".report-trip-highlights dt", { hasText: "Biggest fish" })).toHaveCount(0);
      await dialog.locator("#shareStatBiggest").uncheck();
      await expect(report.locator(".report-trip-highlights dt", { hasText: "Biggest fish" })).toHaveCount(1);
      await dialog.locator("#shareShowHighlights").uncheck();
      await expect(report.locator(".report-trip-highlights")).toHaveCount(0);
    }
    expect(new Set(fonts).size).toBe(1);
    await dialog.getByText("Field journal", { exact: true }).click();
    await dialog.locator("#shareShowBestLure").check();
    await dialog.locator("#shareShowBestFlasher").uncheck();
    const gear = report.locator(".report-best-gear-section");
    await expect(gear).toHaveCount(1);
    const centered = await gear.evaluate(element => {
      const item = element.getBoundingClientRect(), parent = element.parentElement.getBoundingClientRect();
      return Math.abs((item.left + item.right) / 2 - (parent.left + parent.right) / 2);
    });
    expect(centered).toBeLessThan(2);
    await dialog.locator("#shareShowBestFlasher").check();
    await expect(gear).toHaveCount(2);
    await dialog.locator("#shareShowTrackMap").check();
    for (const [value, host] of [["standard", "openstreetmap.org"], ["terrain", "opentopomap.org"], ["satellite", "arcgisonline.com"]]) {
      await dialog.locator("#shareMapBasemap").selectOption(value);
      await expect(report.locator(".share-basemap-tile").first()).toHaveAttribute("src", new RegExp(host.replace(".", "\\.")));
      await expect(report.locator(".share-bathymetry").first()).toBeAttached();
      await expect.poll(() => report.locator(".share-track-frame img").evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0))).toBe(true);
    }
    for (const [format, button] of [["png", "Download PNG"], ["jpeg", "Download JPG"]]) {
      const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: button }).click()]);
      const data = (await require("node:fs/promises").readFile(await download.path())).toString("base64");
      const greenPixels = await page.evaluate(async ({ data, format }) => {
        const image = new Image();
        image.src = `data:image/${format};base64,${data}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let green = 0;
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 40 && pixels[i + 1] > 200 && pixels[i + 2] < 40) green++;
        return green;
      }, { data, format });
      expect(greenPixels).toBeGreaterThan(100);
    }
    await dialog.getByText("Sonar", { exact: true }).click();
    await expect(report.locator(".share-track-frame")).toHaveCount(0);
    await dialog.locator("#shareShowTrackMap").check();
    await dialog.locator("#shareShowBestLure").check();
    await expect(report.locator(".print-chart .share-bathymetry").first()).toBeAttached();
    await expect(report.locator(".print-coordinates")).toContainText("Track / Landed");
    await expect(report.locator(".print-detail", { hasText: "Best lure" })).toContainText("Silver spoon");
    await dialog.getByText("Field journal", { exact: true }).click();
    await page.route("**/*.tile.opentopomap.org/**", route => route.abort());
    await dialog.locator("#shareMapBasemap").selectOption("terrain");
    await expect(dialog.locator("#shareTripStatus")).toContainText("Map background could not be loaded");
    await dialog.getByRole("button", { name: "Download PNG" }).click();
    await expect(dialog.locator("#shareTripStatus")).toContainText("Map background could not be loaded");
  };
  await resetLogbook(page, book);
  await stubExternalApis(page);
  await page.goto("/trips");
  await page.locator('.table-row[data-view-trip="share-trip"]').click();
  await page.locator("#summaryShareTripButton").click();
  const dialog = page.locator("#shareTripDialog");
  const report = dialog.locator(".share-report");
  await expect(dialog.locator("#shareTripHeadline")).toHaveValue("Fishing report from Lake Erie");
  await expect(report.locator(".report-meta")).not.toContainText("Area Not Logged");
  for (const name of ["Field journal", "Postcard", "Scorecard", "Trip brief", "Catch log"]) {
    await dialog.getByText(name, { exact: true }).click();
    await expect(report.locator(".report-masthead")).toHaveCount(0);
    await expect(report.locator(".report-header")).toBeVisible();
  }
  await expect(report.locator(".report-timeline tbody tr")).toHaveCount(50);
  await expect(report.locator(".report-timeline tbody tr").last()).toContainText("50");
  await dialog.getByText("Dock ticket", { exact: true }).click();
  await expect(report.locator(".print-run > div")).toHaveCount(50);
  await expect(report.locator(".print-run > div").last()).toContainText("50");
  await dialog.getByText("Catch log", { exact: true }).click();
  await expect(report.locator(".report-metrics")).toContainText("Released");
  await expect(report.locator(".report-metrics")).toContainText("Species");
  await dialog.getByText("Included in image").click();
  const released = dialog.getByRole("checkbox", { name: "Released" });
  await released.uncheck();
  await dialog.getByText("Postcard", { exact: true }).click();
  await expect(released).toBeChecked();
  await dialog.getByText("Catch log", { exact: true }).click();
  await expect(released).not.toBeChecked();
  await expect(report.locator(".report-timeline tbody tr")).toHaveCount(50);
  const expectedHeight = await report.evaluate(element => {
    const reportBounds = element.getBoundingClientRect();
    const rowBounds = element.querySelector(".report-timeline tbody tr:last-child").getBoundingClientRect();
    if (rowBounds.bottom > reportBounds.bottom) throw new Error("The last catch extends beyond the report");
    return Math.ceil(reportBounds.height * 1200 / reportBounds.width);
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Download PNG" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  const bytes = await require("node:fs/promises").readFile(await download.path());
  expect(bytes.readUInt32BE(16)).toBe(1200);
  expect(bytes.readUInt32BE(20)).toBe(expectedHeight);
  await checkMapExports();
});

test("illustrated prints export independently and keep their own options", async ({ page }, testInfo) => {
  const book = await freshLogbook(page, { trips: [{
    id: "print", title: "Early bite", date: "2026-08-26", location: "Cedar Lake", method: "Casting",
    launchTime: "06:15", linesPulledTime: "10:45", notes: "The morning bite was along the edge of the reeds.",
    people: [], gearUsed: [], catches: [
      { id: "a", time: "06:42", species: "Walleye", weight: "6.2", quantity: 3, fowCaught: "30", released: true },
      { id: "b", time: "07:53", species: "Yellow perch", quantity: 5, fowCaught: "30" },
      { id: "c", time: "10:04", species: "Smallmouth bass", quantity: 2, released: true }
    ], lostFish: [{ id: "lost", time: "08:30", possibleSpecies: "Pike", notes: "Lost" }]
  }] });
  book.settings.units.fishWeight = "lb";
  await resetLogbook(page, book);
  await stubExternalApis(page);
  await page.goto("/trips");
  await page.locator('[data-view-trip="print"]').first().click();
  await page.locator("#summaryShareTripButton").click();
  const dialog = page.locator("#shareTripDialog");
  const print = dialog.locator(".share-print");
  for (const name of ["Daybreak", "Dock ticket", "Sonar"]) {
    await dialog.getByText(name, { exact: true }).click();
    await expect(print.locator("h3")).toHaveText("Cedar Lake");
    await expect(dialog.locator("#shareTripHeadline")).toHaveValue("Cedar Lake");
    await expect(print.locator(".report-header, .report-metrics, .report-highlight-group, .report-timeline, footer, .share-track-frame")).toHaveCount(0);
    await expect(print.locator(".print-detail", { hasText: "Biggest fish" })).toHaveCount(1);
    await expect(print).toContainText("Walleye");
    if (name === "Dock ticket") await expect(print.locator(".print-run > div")).toHaveCount(4);
    if (name === "Sonar") await expect(print.locator(".sonar-key > div").first()).toHaveText("Yellow Perch5");
    const [download] = await Promise.all([page.waitForEvent("download"), dialog.locator("#shareTripDownloadPng").click()]);
    const file = testInfo.outputPath(`${name}.png`);
    await download.saveAs(file);
    const bytes = await require("node:fs/promises").readFile(file);
    expect(bytes.readUInt32BE(16)).toBe(1200);
    expect(bytes.readUInt32BE(20)).toBeGreaterThan(600);
  }
  await dialog.getByText("Included in image").click();
  await dialog.locator("#shareStatLanded").uncheck();
  await dialog.locator("#shareShowHighlights").uncheck();
  await expect(print.locator(".sonar-scope b, .sonar-key > div")).toHaveCount(0);
  await dialog.getByText("Dock ticket", { exact: true }).click();
  await dialog.locator("#shareIncludeMisses").uncheck();
  await expect(print.locator(".print-run > div")).toHaveCount(3);
  await expect(print.locator(".ticket-stub b")).toHaveText("10");
  await dialog.getByText("Sonar", { exact: true }).click();
  await expect(dialog.locator("#shareStatLanded")).not.toBeChecked();
  await dialog.getByText("Field journal", { exact: true }).click();
  await expect(dialog.locator(".report-header h3")).toHaveText("Fishing report from Cedar Lake");
});
