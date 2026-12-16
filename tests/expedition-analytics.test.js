import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

const views = await Promise.all(["stats", "leaderboard"].map(name => readFile(new URL(`../templates/partials/views/${name}.html`, import.meta.url), "utf8")));
installBrowserEnv(`<div id="expeditionDetail"></div>${views.join("")}`);
const { ExpeditionAnalytics } = await import("../static/js/expedition-analytics.js");

assert.equal(ExpeditionAnalytics.inclusiveDays("2026-08-01", "2026-08-07"), 7);
assert.equal(ExpeditionAnalytics.inclusiveDays("2026-08-07", "2026-08-01"), 0);

const expeditions = [
  { id: "older", name: "Alpha Week", startDate: "2025-06-01", endDate: "2025-06-07" },
  { id: "newer", name: "Zebra Week", startDate: "2026-07-10", endDate: "2026-07-15" },
];
assert.deepEqual(ExpeditionAnalytics.sortedExpeditions(expeditions).map((item) => item.id), ["newer", "older"]);
assert.deepEqual(ExpeditionAnalytics.sortedExpeditions(expeditions, "name-asc").map((item) => item.id), ["older", "newer"]);

const trips = [
  {
    id: "trip-2",
    expeditionId: "newer",
    date: "2026-07-12",
    title: "Second",
    hours: 3,
    catches: [{ species: "Walleye", quantity: 2 }, { species: "Perch" }],
  },
  {
    id: "trip-1",
    expeditionId: "newer",
    date: "2026-07-11",
    title: "First",
    hours: 2,
    catches: [{ species: "Walleye" }],
  },
  { id: "other", expeditionId: "older", date: "2025-06-02", hours: 4, catches: [] },
];
const summary = ExpeditionAnalytics.summarize(expeditions[1], trips);
assert.equal(summary.tripCount, 2);
assert.equal(summary.days, 6);
assert.equal(summary.hours, 5);
assert.equal(summary.fish, 4);
assert.equal(summary.catchRate, 0.8);
assert.equal(summary.species, 2);
assert.deepEqual(summary.trips.map((trip) => trip.id), ["trip-1", "trip-2"]);

assert.equal(ExpeditionAnalytics.tripOutsideRange({ date: "2026-07-10" }, expeditions[1]), false);
assert.equal(ExpeditionAnalytics.tripOutsideRange({ date: "2026-07-16" }, expeditions[1]), true);
const unassigned = ExpeditionAnalytics.unassignTrips(trips, "newer");
assert.deepEqual(unassigned.slice(0, 2).map((trip) => trip.expeditionId), ["", ""]);
assert.equal(unassigned[2].expeditionId, "older");

assert.equal(ExpeditionAnalytics.completed(expeditions[1], "2026-07-15"), false);
assert.equal(ExpeditionAnalytics.completed(expeditions[1], "2026-07-16"), true);
assert.equal(ExpeditionAnalytics.completed({ startDate: "2026-02-30", endDate: "2026-03-01" }, "2026-07-16"), false);

const { defaults } = await import("../static/js/app-defaults.js");
const { setState, ui, activeStatsFilters } = await import("../static/js/app-state.js");
const { renderAdvancedStats } = await import("../static/js/stats-workbench.js");
const { initRouter } = await import("../static/js/router.js");
const { renderExpeditionDetail, setup } = await import("../static/js/expeditions.js");
const { restoreStatsFilters, tripHours } = await import("../static/js/dashboard.js");
const trip = { id: "member", date: "2024-12-24", method: "Casting", expeditionId: "week", launchTime: "06:00", linesSetTime: "07:00",
  linesPulledTime: "10:00", catches: [{ species: "Perch", quantity: 3, length: 28 }], lostFish: [{ possibleSpecies: "Perch", quantity: 2 }] };
const week = { id: "week", name: "Autumn", startDate: "2024-11-01", endDate: "2024-11-05" };
const book = { ...defaults, expeditions: [week], trips: [
  trip, { ...trip, id: "active", liveStatus: "active" },
  { ...trip, id: "outsider", expeditionId: "", catches: [{ species: "Bass", quantity: 12, length: 32 }] },
] };
assert.equal(tripHours(trip), 4);
assert.equal(tripHours({ ...trip, launchTime: "" }), 3);
assert.equal(ExpeditionAnalytics.statsBook(book, "deleted").trips.length, 0);
setState(book);
document.querySelector("#statsPanel").scrollIntoView = () => {};
initRouter(view => {
  document.body.dataset.activeView = view;
  restoreStatsFilters();
  renderAdvancedStats();
});
setup();
renderExpeditionDetail({ ...week, endDate: "2999-01-01" });
assert.equal(document.querySelector("[data-expedition-stats]"), null);
renderExpeditionDetail(week);
document.querySelector("[data-expedition-stats]").click();
const metric = name => [...document.querySelectorAll("#statsMetricGrid article")].find(card => card.querySelector("span").textContent === name).querySelector("strong").textContent;
assert.equal(new URLSearchParams(window.location.search).get("expedition"), "week");
assert.match(document.querySelector("#statsActiveScope").textContent, /Autumn/);
assert.equal(metric("Fishing hours"), "4");
assert.equal(metric("Landed fish"), "3");
assert.equal(metric("Lost fish"), "2");
document.querySelector("#statsAskInput").value = "list every fish over 25 inches";
document.querySelector("#statsAskForm").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
assert.deepEqual([...document.querySelectorAll("#statsAskResult [data-view-trip]")].map(button => button.dataset.viewTrip), ["member"]);
document.querySelector("#workReset").click();
activeStatsFilters.species = "Bass";
renderAdvancedStats();
assert.equal(metric("Landed fish"), "0");
document.querySelector("#workReset").click();
assert.equal(metric("Landed fish"), "3");
document.body.dataset.activeView = "leaderboard";
renderAdvancedStats();
assert.equal(document.querySelector("#statsSpeciesLeaderboard .leaderboard-row").dataset.sortLanded, "3");
document.body.dataset.activeView = "stats";
document.querySelector("#workAllTrips").click();
assert.equal(ui.statsExpeditionId, "");
assert.equal(metric("Landed fish"), "15");
