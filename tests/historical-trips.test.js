import assert from "node:assert/strict";
import { test } from "node:test";
import { historicalSpeciesOptions, historicalTrips, matchHistoricalTrips, readWaterTemperature } from "../static/js/historical-trips.js";

const trip = (id, date, extra) => ({ id, date, catches: [], ...extra });
const filters = { date: "2024-01-01", days: 7, temperature: null, temperatureUnit: "F", temperatureRange: 5 };

test("season windows wrap across years, align leap days and exclude unfinished outings", () => {
  const trips = historicalTrips([
    trip("previous", "2023-12-31"), trip("same", "2020-01-01"), trip("future", "2026-01-01"),
    trip("leap", "2020-02-29"), trip("march", "2023-03-01"), trip("invalid", "2023-02-29"),
    trip("paused", "2020-01-01", { liveStatus: "paused", linesPulledTime: "12:00" }),
    trip("live", "2020-01-01", { liveEvents: [{ kind: "trip-started" }] }),
    trip("draft", "2020-01-01", { isDraft: true })
  ], "2025-01-01");
  assert.deepEqual(trips.map(item => item.trip.id), ["previous", "same", "leap", "march"]);
  assert.deepEqual(matchHistoricalTrips(trips, filters).map(item => item.trip.id), ["same", "previous"]);
  assert.deepEqual(matchHistoricalTrips(trips, { ...filters, date: "2024-02-29" }).map(item => item.dayDifference), [0, 1]);
  assert.deepEqual(matchHistoricalTrips(trips, { ...filters, date: "2023-02-29" }), []);
});

test("water readings support explicit units and decimal commas, and missing values never match a temperature", () => {
  assert.equal(readWaterTemperature(" +10,5 °c ", "F"), 50.9);
  assert.equal(readWaterTemperature("32°F", "C"), 0);
  assert.equal(readWaterTemperature("about 50", "F"), null);
  const trips = historicalTrips([
    trip("edge", "2021-01-01", { waterTemp: "55 F" }), trip("other", "2022-06-20", { waterTemp: "10 °C" }),
    trip("far", "2021-01-03", { waterTemp: "55.01" }), trip("empty", "2022-01-03")
  ], "2024-01-01");
  const matches = opts => matchHistoricalTrips(trips, { ...filters, temperature: 50, ...opts }).map(item => item.trip.id);
  assert.deepEqual(matches({ date: "" }), ["other", "edge"]);
  assert.deepEqual(matches({}), ["edge"]);
});

test("targeted or landed species ignore lost fish and order equal matches by time then id", () => {
  const trips = historicalTrips([
    trip("target", "2021-01-01", { launchTime: "06:00", targetSpecies: "Trout" }),
    trip("lost", "2023-01-01", { targetSpecies: "Anything", lostFish: [{ possibleSpecies: "Salmon" }] }),
    trip("b", "2021-01-01", { linesPulledTime: "07:00", catches: [{ species: " trout ", quantity: 5 }] }),
    trip("a", "2021-01-01", { linesPulledTime: "07:00", catches: [{ species: "Trout" }, { species: "Trout" }] })
  ], "2024-01-01");
  assert.deepEqual(historicalSpeciesOptions(trips).map(item => item.label), ["All species", "Trout"]);
  const matches = matchHistoricalTrips(trips, { ...filters, species: " TROUT " });
  assert.deepEqual(matches.map(item => [item.trip.id, item.landed]), [["a", 2], ["b", 5], ["target", 0]]);
});

test("historical filters include older trips with absent or null catches", () => {
  const trips = historicalTrips([
    { id: "absent", date: "2020-01-01", targetSpecies: "Trout" },
    trip("null", "2021-01-01", { targetSpecies: "Trout", catches: null })
  ], "2024-01-01");
  assert.ok(historicalSpeciesOptions(trips).some(option => option.value === "trout"));
  assert.deepEqual(matchHistoricalTrips(trips, { ...filters, species: "trout" }).map(item => [item.trip.id, item.landed]),
    [["null", 0], ["absent", 0]]);
});
