const { expect } = require("@playwright/test");

async function readLogbookWithRevision(page) {
  const response = await page.request.get("/api/logbook");
  await expect(response, "GET /api/logbook").toBeOK();
  return {
    document: await response.json(),
    etag: response.headers()["etag"] || ""
  };
}

async function readLogbook(page) {
  return (await readLogbookWithRevision(page)).document;
}

async function openSettingsTab(page, tabId) {
  const tab = page.locator(`[data-settings-tab="${tabId}"]`);
  const group = await tab.getAttribute("data-group");
  if (group && !(await tab.isVisible())) {
    await page.locator(`[data-settings-group-button="${group}"]`).click();
  }
  await expect(tab).toBeVisible();
  await tab.click();
}

async function resetLogbook(page, document) {
  let { document: current, etag } = await readLogbookWithRevision(page);
  const csrfResponse = await page.request.get("/api/csrf-token");
  await expect(csrfResponse, "GET /api/csrf-token").toBeOK();
  const csrf = await csrfResponse.json();
  async function save(data) {
    const response = await page.request.put("/api/logbook", {
      headers: {
        "Content-Type": "application/json",
        "If-Match": etag,
        "X-CSRF-Token": csrf.csrfToken || csrf.csrf_token || csrf.token || ""
      },
      data
    });
    const responseDetail = response.ok() ? "" : `: ${await response.text()}`;
    await expect(response, `PUT /api/logbook${responseDetail}`).toBeOK();
    etag = response.headers().etag;
  }
  // Clear trips from the preceding fixture through the same guarded save as the editor.
  const kept = new Set(document.trips.map(trip => trip.id));
  for (const { id } of current.trips.filter(trip => !kept.has(trip.id))) {
    current.trips = current.trips.filter(trip => trip.id !== id);
    current.deletedTripIds = [...(current.deletedTripIds || []), id];
    await save(current);
  }
  await save({ ...document, deletedTripIds: undefined });
}

async function freshLogbook(page, overrides = {}) {
  const base = structuredClone(await readLogbook(page));
  return {
    ...base,
    lures: [],
    flashers: [],
    reels: [],
    rods: [],
    rodReelCombos: [],
    people: [],
    locations: [],
    spots: [],
    expeditions: [],
    trips: [],
    settings: {
      ...base.settings,
      theme: "light",
      defaultPeople: [],
      homePort: undefined,
      checklists: [],
      trollingSpreads: [],
      defaultTrollingSpreadId: "",
      trollingBoatStyle: undefined,
      trollingSpreadOrientation: undefined,
      units: { ...base.settings.units, depth: "ft" }
    },
    ...overrides
  };
}

async function stubExternalApis(page) {
  await page.route("**/api/weather/**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ available: false, message: "Weather unavailable in e2e" })
  }));
  await page.route("**/api/astronomy**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ available: false, message: "Astronomy unavailable in e2e" })
  }));
  await page.route("**/api/marine**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ available: false, message: "Marine unavailable in e2e" })
  }));
  await page.route("**/api/v1/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.includes("/images/")) {
      return route.fulfill({ contentType: "image/svg+xml", body: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\"/>" });
    }
    let payload = { available: false, values: [], rasters: [], fields: [], data: [], arrows: [], metadata: { models: [] } };
    if (pathname.endsWith("/manifest")) payload = { version: "e2e", generatedAt: "2026-10-01T00:00:00Z", layers: [] };
    else if (pathname.endsWith("/stations") || pathname.includes("/history/stations")) payload = { stations: [] };
    else if (pathname.includes("/model-points")) payload = { points: [], count: 0, limit: 6000, tooMany: false };
    else if (pathname.endsWith("/history")) payload = { hours: [] };
    else if (pathname.includes("/animation/")) payload = { ready: true, frames: [] };
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) });
  });
}

function seededLocation() {
  return {
    id: "loc-lake-erie",
    name: "Lake Erie",
    coordinates: { latitude: 41.651, longitude: -82.822 },
    launches: [
      {
        id: "launch-port-clinton",
        name: "Port Clinton Launch",
        coordinates: { latitude: 41.512, longitude: -82.938 }
      }
    ]
  };
}

async function fillDate(page, selector, displayValue) {
  await page.locator(selector).fill(displayValue);
  await page.locator(selector).blur();
}

async function finishTripSave(page) {
  const editor = page.locator("#tripDialog");
  const saveAnyway = page.locator("#tripValidationDialog").getByRole("button", { name: "Save anyway" });
  await expect.poll(async () => await editor.isHidden() || await saveAnyway.isVisible()).toBe(true);
  if (await saveAnyway.isVisible()) await saveAnyway.click();
  await expect(editor).toBeHidden();
}

function failOnHtmlEscapedMarkup(page) {
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("html: markup-like string was escaped")) {
      throw new Error(message.text());
    }
  });
}

module.exports = {
  failOnHtmlEscapedMarkup,
  freshLogbook,
  openSettingsTab,
  readLogbook,
  resetLogbook,
  seededLocation,
  stubExternalApis,
  finishTripSave,
  fillDate
};
