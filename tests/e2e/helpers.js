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
  readLogbook,
  resetLogbook,
  seededLocation,
  stubExternalApis,
  finishTripSave,
  fillDate
};
