import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

installBrowserEnv();
const { anglerLeaderboardRows, fishingGearLeaderboardRows, speciesLeaderboardRows } = await import("../static/js/leaderboard.js");

const gear = {
  lures: [
    { id: "silver-lure", name: "Silver Streak" },
    { id: "green-lure", name: "Green Machine" },
  ],
  flashers: [{ id: "chrome-flasher", name: "Chrome Spin Doctor" }],
  rods: [{ id: "trolling-rod", brand: "Okuma", name: "Classic Pro" }],
  reels: [{ id: "line-counter", brand: "Daiwa", name: "SealLine" }],
  rodReelCombos: [{
    id: "main-combo",
    shortName: "Main trolling combo",
    rodId: "trolling-rod",
    reelId: "line-counter",
  }],
};

const people = [
  { id: "alex", name: "Alex" },
  { id: "sam", name: "Sam" },
  { id: "no-trips", name: "New Angler" },
];

const trips = [
  {
    id: "trip-1",
    people: [people[0], people[1]],
    gearUsed: [
      {
        id: "line-1",
        lureId: "silver-lure",
        flasherId: "chrome-flasher",
        rodId: "trolling-rod",
        reelId: "line-counter",
        comboId: "main-combo",
      },
      {
        id: "line-2",
        lureId: "green-lure",
        flasherId: "chrome-flasher",
        rodId: "trolling-rod",
        reelId: "line-counter",
        comboId: "main-combo",
      },
    ],
    catches: [
      { id: "catch-1", setupLineId: "line-1", personId: "alex" },
      { id: "catch-2", setupLineId: "line-1", personId: "alex" },
      { id: "catch-3", setupLineId: "line-2", personId: "sam" },
      { id: "unattributed", setupLineId: "", personId: "" },
    ],
    lostFish: [
      { id: "lost-1", setupLineId: "line-1", personId: "alex" },
      { id: "lost-2", setupLineId: "line-2", personId: "sam" },
    ],
  },
  {
    id: "trip-2",
    people: [people[1]],
    gearUsed: [{
      id: "line-3",
      lureId: "green-lure",
      flasherId: "chrome-flasher",
      rodId: "trolling-rod",
      reelId: "line-counter",
      comboId: "main-combo",
    }],
    catches: [{ id: "catch-4", setupLineId: "line-3", personId: "sam" }],
    lostFish: [],
  },
];

const gearResult = structuredClone(fishingGearLeaderboardRows(trips, gear));
const timed = fishingGearLeaderboardRows([{
  id: "trip", method: "Trolling",
  gearUsed: [{ id: "line", startTime: "06:00", endTime: "08:00", comboId: "main-combo",
    lureId: "silver-lure", hasCheater: true, cheaterLureId: "green-lure" }],
  catches: [{ id: "fish", setupLineId: "line", setupLineTarget: "cheater" }]
}], gear);
for (const id of ["main-combo", "trolling-rod", "line-counter", "green-lure"]) {
  const row = timed.find(item => item.id === id);
  assert.deepEqual([row.trips, row.landed, row.fishPerHour], [1, 1, 0.5]);
}
assert.equal(timed.find(item => item.id === "silver-lure").fishPerHour, 0);
assert.equal(gearResult.length, 6);
assert.deepEqual(
  [...new Set(gearResult.map((row) => row.gearType))].sort(),
  ["combo", "flasher", "lure", "reel", "rod"],
);
assert.equal(gearResult.some((row) => row.id === "port-rigger"), false);
assert.equal(gearResult.some((row) => row.name === "Cisco Holder"), false);

const silverLure = gearResult.find((row) => row.id === "silver-lure");
assert.equal(silverLure.landed, 2);
assert.equal(silverLure.lost, 1);
assert.equal(silverLure.trips, 1);
assert.equal(Math.round(silverLure.landingRate), 67);
assert.equal(Math.round(silverLure.catchShare), 50);
assert.equal(silverLure.catchesPerTrip, 2);

const greenLure = gearResult.find((row) => row.id === "green-lure");
assert.equal(greenLure.landed, 2);
assert.equal(greenLure.lost, 1);
assert.equal(greenLure.trips, 2);
assert.equal(Math.round(greenLure.catchShare), 50);

const combo = gearResult.find((row) => row.id === "main-combo");
assert.equal(combo.name, "Main trolling combo");
assert.equal(combo.landed, 4);
assert.equal(combo.lost, 2);
assert.equal(combo.trips, 2);
assert.equal(Math.round(combo.catchShare), 100);

const anglerResult = structuredClone(anglerLeaderboardRows(trips, people));
assert.equal(anglerResult.length, 3);
assert.equal(anglerResult[0].id, "alex");
assert.equal(anglerResult[0].landed, 2);
assert.equal(anglerResult[0].lost, 1);
assert.equal(anglerResult[0].trips, 1);
assert.equal(anglerResult[0].catchesPerTrip, 2);
assert.equal(Math.round(anglerResult[0].catchShare), 50);

const sam = anglerResult.find((row) => row.id === "sam");
assert.equal(sam.landed, 2);
assert.equal(sam.lost, 1);
assert.equal(sam.trips, 2);
assert.equal(sam.catchesPerTrip, 1);

const filteredResult = structuredClone(fishingGearLeaderboardRows(trips, gear, {
  recordFilter: (record) => record.personId === "alex",
}));
assert.equal(filteredResult.find((row) => row.id === "silver-lure").landed, 2);
assert.equal(filteredResult.find((row) => row.id === "green-lure").landed, 0);

const leaderboardMarkup = await readFile(
  new URL("../templates/partials/views/leaderboard.html", import.meta.url),
  "utf8",
);
assert.doesNotMatch(leaderboardMarkup, /Boat leaderboard|Deck performance|statsEquipmentLeaderboard/);
assert.match(leaderboardMarkup, /id="leaderboardPanel"/);
assert.match(leaderboardMarkup, /id="statsLureLeaderboard"/);
assert.match(leaderboardMarkup, /People Leaderboard/);

const grouped = [
  { id: "one", catches: [
    { species: " Perch ", personId: "alex", quantity: "3" },
    { species: "Perch", personId: "alex" },
    { species: "Bass", personId: "sam", quantity: 12 },
    { species: "Pike", personId: "alex", quantity: 0 },
  ], lostFish: [{ possibleSpecies: "Perch", personId: "alex", quantity: 5 }] },
  { id: "two", catches: [{ species: "Bass", personId: "alex", quantity: 2 }] },
];
const ranked = speciesLeaderboardRows(grouped, { recordFilter: record => record.personId === "alex" });
assert.deepEqual(ranked.map(row => [row.name, row.landed, row.trips, row.catchesPerTrip]), [["Perch", 4, 1, 4], ["Bass", 2, 1, 2]]);
assert.equal(Math.round(ranked[0].catchShare), 67);
assert.equal(anglerLeaderboardRows(grouped, people).find(row => row.id === "alex").lost, 5);
