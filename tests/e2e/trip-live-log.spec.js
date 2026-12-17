const { expect, test } = require("@playwright/test");
const os = require("node:os");
const path = require("node:path");
const { freshLogbook, resetLogbook, stubExternalApis } = require("./helpers");

test("overnight imported live log stays chronological at desktop and narrow widths", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const book = await freshLogbook(page, { trips: [{
    id: "overnight", title: "Overnight trip", date: "2026-11-30", method: "Casting", launchTime: "23:00", linesPulledTime: "01:00",
    liveStatus: "completed", catches: [], lostFish: [], gearUsed: [], people: [], notePhotos: [],
    liveEvents: [
      { id: "start", kind: "trip-started", time: "23:00", title: "Trip started" },
      { id: "fish", kind: "catch", time: "00:15", title: "Trout landed" },
      { id: "end", kind: "trip-ended", time: "01:00", title: "Trip ended" }
    ]
  }] });
  await resetLogbook(page, book);
  await stubExternalApis(page);
  await page.goto("/trips");
  await expect(page).toHaveTitle(/Statistical Angler/i);
  await page.locator('.table-row[data-view-trip="overnight"]').click();
  const log = page.getByRole("list", { name: "Events recorded during the live trip" });
  await expect(log).toBeVisible();
  await expect(log.locator("strong")).toHaveText(["Trip started", "Trout landed", "Trip ended"]);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await log.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await log.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(os.tmpdir(), "fish-review-live-log-390.png") });
  expect(errors).toEqual([]);
});
