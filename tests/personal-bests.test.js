import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

installBrowserEnv(await readFile(new URL("../templates/partials/views/personal-bests.html", import.meta.url), "utf8"));
const { activePersonalBestsFilters, setState } = await import("../static/js/app-state.js");
const { filteredPersonalBestRecords, personalBestImprovementText, personalBestItems, personalBestProgressions, renderPersonalBests } = await import("../static/js/personal-bests.js");

setState({
  trips: [
    {
      id: "trip-1",
      date: "2026-05-01",
      catches: [
        { species: "Lake Trout", weight: "8", length: "26" },
        { species: "Walleye", weight: "4" },
      ],
    },
    {
      id: "trip-2",
      date: "2026-05-10",
      catches: [
        { species: "Lake Trout", weight: "7", length: "28" },
        { species: "Lake Trout", weight: "10.5", length: "29" },
        { species: "Walleye", weight: "4", length: "23" },
      ],
    },
  ],
});
activePersonalBestsFilters.year = "All years";
activePersonalBestsFilters.month = "All months";
activePersonalBestsFilters.rankBy = "weight";

const records = filteredPersonalBestRecords();
const bestItems = personalBestItems();
const progressions = personalBestProgressions(records);
const lakeTrout = progressions.find((item) => item.species === "Lake Trout");
const walleye = progressions.find((item) => item.species === "Walleye");

assert.equal(records.length, 5);
assert.deepEqual(bestItems.map((item) => item.species), ["Lake Trout", "Walleye"]);
assert.equal(lakeTrout.milestones.length, 2);
assert.deepEqual(lakeTrout.milestones.map((item) => item.record.weight), ["8", "10.5"]);
assert.equal(walleye.milestones.length, 2);
assert.deepEqual(walleye.milestones.map((item) => item.record.length || ""), ["", "23"]);
assert.equal(personalBestImprovementText(lakeTrout.milestones[0].record, null), "First personal best");
assert.equal(personalBestImprovementText(lakeTrout.milestones[1].record, lakeTrout.milestones[1].previous), "+2.5 lb");

setState({
  people: [{ id: "a", name: "Pat" }], lures: [],
  trips: [{
    id: "mixed", date: "2026-05-01", people: [{ id: "b", name: "Pat" }],
    gearUsed: [{ id: "line", personId: "a" }],
    catches: [
      { species: "Perch", weight: "2", personId: "a", quantity: 3 },
      { species: "Perch", weight: "9", setupLineId: "line", personId: "b" },
      { species: "Perch", weight: "4", setupLineId: "line" },
      { species: "Perch", weight: "8", personId: "a", quantity: 0 },
    ],
  }],
});
activePersonalBestsFilters.personId = "a";
renderPersonalBests();
assert.deepEqual([...document.querySelector("#bestsPersonFilter").options].map(option => option.textContent), ["All people", "Pat (1)", "Pat (2)"]);
assert.deepEqual(personalBestItems().map(record => record.weight), ["4"]);
assert.deepEqual(personalBestProgressions(filteredPersonalBestRecords())[0].milestones.map(item => item.record.weight), ["2", "4"]);
assert.match(document.querySelector("#personalBestsMetricGrid").textContent, /4 measured catches/);
assert.equal(document.querySelectorAll("#personalBestProgression [data-view-trip]").length, 2);
