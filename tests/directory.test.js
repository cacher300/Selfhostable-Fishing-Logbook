import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { installBrowserEnv, okJson, setFetch } from "./helpers/browser-env.mjs";

function template(path) {
  return readFileSync(new URL(`../templates/${path}`, import.meta.url), "utf8")
    .replace(/{% include '([^']+)' %}/g, (_, file) => template(file));
}
installBrowserEnv(template("index.html"));
window.scrollTo = () => {};
const { defaults } = await import("../static/js/app-defaults.js");
const app = await import("../static/js/app-state.js");
const { exclusive, replaceState } = await import("../static/js/store.js");
const { bindUnitPresets, renderUnitSettings } = await import("../static/js/settings.js");
const { renderHistorical, setupHistorical } = await import("../static/js/historical.js");
const { addDirectoryPerson, renderPeople, savePortrait, setDefaultTripPerson } = await import("../static/js/people.js");
const { setupNavigation, updateNavigation } = await import("../static/js/navigation.js");
const { navigate, initRouter, replaceStatsSearch } = await import("../static/js/router.js");
const get = selector => document.querySelector(selector);

test("regional presets convert persisted values once per save, without rewriting free text", async () => {
  const book = structuredClone(defaults);
  book.settings.units = { ...book.settings.units, waterTemperature: "C", depth: "m" };
  book.trips = [{
    id: "trip", title: "Test", date: "2020-06-02", waterTemp: "10", structure: "rock ledge",
    catches: [{ id: "fish", waterDepth: "3" }], lostFish: [], people: [], gearUsed: []
  }];
  replaceState(book, { revision: '"1"' });
  const saves = [];
  setFetch(async (url, options) => {
    if (url === "/api/csrf-token") return okJson({ csrfToken: "test" });
    if (url === "/api/logbook") saves.push(JSON.parse(options.body));
    return okJson({});
  });
  bindUnitPresets();
  renderUnitSettings();
  get('[data-unit-preset="us"]').click();
  await exclusive(() => {});
  assert.equal(saves.length, 1);
  assert.equal(saves[0].settings.units.distance, "mi");
  assert.equal(saves[0].trips[0].waterTemp, "50");
  assert.equal(saves[0].trips[0].catches[0].waterDepth, "9.843");
  assert.equal(saves[0].trips[0].structure, "rock ledge");
  renderUnitSettings();
  assert.equal(get('[data-unit-preset="us"]').getAttribute("aria-pressed"), "true");
  get('[data-unit-preset="canadian"]').click();
  await exclusive(() => {});
  assert.equal(saves.length, 2);
  assert.equal(saves[1].settings.units.distance, "km");
  assert.equal(saves[1].settings.units.windSpeed, "kph");
  assert.equal(saves[1].trips[0].waterTemp, "50");
});

test("Historical prompts for criteria, links matched trips and rejects malformed temperatures", () => {
  app.setState({ settings: { units: { waterTemperature: "C" } }, trips: [
    { id: "catch", date: "2023-01-01", title: "Salt & Bay", catches: [], waterTemp: "50°F" }
  ] });
  setupHistorical();
  renderHistorical();
  const input = get("#historicalTemperature");
  const results = get("#historicalResults");
  assert.equal(results.childElementCount, 0);
  input.value = "10";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(results.firstElementChild.dataset.viewTrip, "catch");
  assert.match(results.textContent, /Salt & Bay.*10 °C/s);
  input.value = "10 degrees";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(results.childElementCount, 0);
  assert.equal(input.getAttribute("aria-invalid"), "true");
  get("#historicalClear").click();
  assert.equal(input.value, "");
});

test("a default person from a trip is promoted without changing the snapshot; names are unique", async () => {
  const person = { id: "sam", name: "Sam", extra: "keep" };
  replaceState({ ...structuredClone(defaults), people: [], trips: [
    { id: "trip", people: [person], catches: [{ id: "fish", personId: "sam", quantity: 3 }] }
  ] }, { revision: '"1"' });
  setFetch(async () => okJson({ csrfToken: "test" }));
  await assert.rejects(addDirectoryPerson("  SAM "), /already/);
  await setDefaultTripPerson("sam", true);
  await addDirectoryPerson("  Kim  ");
  assert.deepEqual(app.state.people[0], person);
  assert.equal(app.state.people[1].name, "Kim");
  assert.deepEqual(app.state.settings.defaultPeople, ["sam"]);
  renderPeople();
  assert.equal(get('[data-directory-default="sam"]').checked, true);
  assert.match(get("#peopleDirectory").textContent, /Landed3/);
  await setDefaultTripPerson("sam", false);
  assert.deepEqual(app.state.settings.defaultPeople, []);
  assert.deepEqual(app.state.trips[0].people, [person]);
});

test("portraits use their own upload session and clean up failed writes", async () => {
  replaceState({ ...structuredClone(defaults), people: [{ id: "sam", name: "Sam" }] }, { revision: '"1"' });
  const calls = [];
  let fail = true;
  setFetch(async (url, options) => {
    if (url === "/api/csrf-token") return okJson({ csrfToken: "test" });
    calls.push(`${options.method} ${url}`);
    if (url === "/api/uploads/people") return okJson({ category: "people", filename: "portrait.jpg" });
    if (url === "/api/logbook" && fail) return okJson({}, { status: 412 });
    return okJson({});
  });
  const file = new File(["test"], "portrait.jpg", { type: "image/jpeg" });
  await assert.rejects(savePortrait("sam", file), /changed in another tab/);
  assert.equal(app.state.people[0].photo, undefined);
  assert.equal(calls.at(-1), "DELETE /api/uploads/people/portrait.jpg");
  fail = false;
  await savePortrait("sam", file);
  assert.equal(calls.at(-1), "PUT /api/logbook");
  renderPeople();
  assert.equal(get("#peopleDirectory img").getAttribute("src"), "/uploads/people/portrait.jpg");
});

test("Leaderboard filter edits affect the next Stats navigation without changing the current URL", () => {
  navigate("stats");
  replaceStatsSearch("method=Trolling");
  navigate("leaderboard");
  replaceStatsSearch("method=Casting");
  assert.equal(location.pathname + location.search, "/leaderboard");
  navigate("stats");
  assert.equal(location.search, "?method=Casting");
  navigate("leaderboard");
  replaceStatsSearch("");
  navigate("stats");
  assert.equal(location.search, "");
});

test("hidden views remain routable, Trips and Settings stay available and the tour can replay", () => {
  setupNavigation();
  initRouter(view => {
    document.body.dataset.activeView = view;
    get(".topbar h2").textContent = updateNavigation(view);
  });
  navigate("settings");
  assert.equal(get('[data-nav-choice="settings"]'), null);
  assert.equal(get('[data-nav-choice="trips"]'), null);
  get('[data-nav-choice="people"]').click();
  assert.ok(get("#peopleViewButton").classList.contains("hidden"));
  assert.ok(!JSON.parse(localStorage.getItem("fishing-logbook-navigation")).includes("people"));
  get('[data-open-view="people"]').click();
  assert.equal(location.pathname, "/people");
  assert.equal(get(".topbar h2").textContent, "People");
  get("#resetNavigation").click();
  assert.ok(!get("#peopleViewButton").classList.contains("hidden"));
  get("#historicalViewButton").click();
  assert.equal(location.pathname, "/historical");
  navigate("trips");
  get('[data-tour="start"]').click();
  get('[data-tour="next"]').click();
  assert.equal(location.pathname, "/people");
  get('[data-tour="skip"]').click();
  navigate("trips");
  assert.ok(get("#guideTour").classList.contains("hidden"));
  navigate("settings");
  get("#replayTour").click();
  assert.equal(location.pathname, "/trips");
  assert.ok(!get("#guideTour").classList.contains("hidden"));
});
