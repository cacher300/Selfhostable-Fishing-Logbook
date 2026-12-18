import assert from "node:assert/strict";
import test from "node:test";
import { installBrowserEnv, okJson, setFetch } from "./helpers/browser-env.mjs";
import { tripConditionsTime } from "../static/js/trip-condition-time.js";

const trip = { date: "2026-10-05", launchTime: "06:30" };
assert.equal(tripConditionsTime(trip), new Date(2026, 9, 5, 6, 30).toISOString());
assert.equal(tripConditionsTime(trip, { time: "07:15" }), new Date(2026, 9, 5, 7, 15).toISOString());
assert.equal(
  tripConditionsTime({ date: "2026-10-05", launchTime: "22:00" }, { time: "00:30" }),
  new Date(2026, 9, 6, 0, 30).toISOString(),
  "a catch time before launch is treated as after midnight",
);
assert.equal(tripConditionsTime(trip, { timeUnknown: true, time: "" }), new Date(2026, 9, 5, 6, 30).toISOString());
assert.equal(tripConditionsTime({ date: "2026-10-05" }), new Date(2026, 9, 5, 12, 0).toISOString());
assert.throws(() => tripConditionsTime({}), /valid trip date/);

installBrowserEnv(`<dialog id="tripDialog" open></dialog><input id="tripId"><input id="tripLaunch">
  <select id="weather"><option></option><option>Sunny</option></select>
  <div id="weatherSummary"></div><div id="weatherSummaryCloudCover"></div><div id="weatherFetchStatus"></div>`);
const { ui, setState } = await import("../static/js/app-state.js");
setState({ settings: {}, locations: [{ id: "lake", name: "Lake", coordinates: { latitude: 45, longitude: -79 } }] });
const { tripWeatherSummaryData, reportAdditionalConditionRows } = await import("../static/js/trip-summary.js");
const { weatherNumber } = await import("../static/js/stats-performance.js");
const { tripWeatherCoordinates } = await import("../static/js/app-normalization.js");
const {
  barometricTrendLabel, barometricTrendRate, buildWeatherDataForTrip, fetchWeatherBundle, marineWindowSummary,
  catchWeatherSummary, marineSnapshot, nearestHourlyRecord, refreshTripWeatherPreview, renderWeatherSummary, resyncTripWeather, tripEndDate,
  tripWindowHours, tripWindowSummary, weatherCardWindText, weatherTagForCode, weatherWindText, windDirectionLabel,
} = await import("../static/js/location-weather.js");

test("overnight weather dates roll over by one local calendar day, even east of UTC+12", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "Pacific/Kiritimati";
    assert.equal(tripEndDate({ date: "2026-12-31", launchTime: "22:00", linesPulledTime: "02:00" }), "2027-01-01");
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("overnight hourly matches use the location clock, not the computer's daylight saving gap", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    const overnight = { date: "2026-03-07", launchTime: "22:00", linesPulledTime: "3:00" };
    const records = ["02:00", "03:00", "04:00"].map(time => ({ time: `2026-03-08T${time}` }));
    assert.deepEqual(tripWindowHours(overnight, records), records.slice(0, 2));
    assert.equal(nearestHourlyRecord(records, overnight, "3:01"), records[1]);
    assert.equal(nearestHourlyRecord(records, overnight, "02:01"), records[0]);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("missing weather never autofills sunshine, north wind, zero cloud, or a pressure trend", () => {
  const summary = tripWindowSummary([]);
  assert.equal(weatherTagForCode(summary.weatherCode), "");
  assert.equal(weatherTagForCode(0), "Sunny");
  assert.equal(weatherCardWindText(summary), "Not available");
  assert.equal(windDirectionLabel(null), "");
  assert.equal(windDirectionLabel(0), "N");
  assert.equal(weatherWindText({ tripWindow: { windSpeedMph: " " } }), "");
  renderWeatherSummary({ tripWindow: summary });
  assert.equal(document.querySelector("#weatherSummary").classList.contains("has-data"), false);
  renderWeatherSummary({ tripWindow: { ...summary, temperatureC: 0 } });
  assert.equal(document.querySelector("#weather").value, "");
  assert.equal(document.querySelector("#weatherSummaryCloudCover").textContent, "Not available");
  const rate = barometricTrendRate([{ time: "2026-10-05T06:00", pressureHpa: 1010 }, { time: "2026-10-05T09:00", pressureHpa: null }]);
  assert.equal(rate, null);
  assert.equal(barometricTrendLabel(rate), "");
});

test("trip wind averages across north and omits ambiguous opposing directions", () => {
  const direction = (...values) => tripWindowSummary(values.map(windDirectionDegrees => ({ windDirectionDegrees }))).windDirectionDegrees;
  assert.equal(direction(350, 10), 0);
  assert.equal(direction(10, 90), 50);
  assert.equal(direction(90, 270), null);
});

test("marine readings skip missing samples while preserving real zero waves", () => {
  const records = [{ time: "2026-10-05T06:00", waveHeightM: null }, { time: "2026-10-05T07:00", waveHeightM: 0 }];
  assert.equal(marineWindowSummary(records, { ...trip, launchTime: "06:00" }).waveHeightM, 0);
});

test("Mobile observations render in desktop reports and stats without rewriting the saved snapshot", () => {
  const current = { temperature_2m: 0, surface_pressure: 1012, wind_speed_10m: 16.09344, wind_gusts_10m: 32.18688,
    wind_direction_10m: 90, cloud_cover: 0, precipitation: 25.4 };
  const weatherData = { current, hourly: { temperature_2m: [99] }, marine: { current: { wave_height: 0 } } };
  const original = structuredClone(weatherData);
  const summary = tripWeatherSummaryData({ weatherData });
  assert.equal(summary.window.temperatureC, 0);
  assert.equal(summary.window.pressureHpa, 1012);
  assert.equal(summary.window.windSpeedMph, 10);
  assert.equal(summary.window.windGustMph, 20);
  assert.equal(summary.window.precipitationIn, 1);
  assert.equal(marineSnapshot(weatherData).waveHeightM, 0);
  assert.match(summary.primaryWindText, /^E 16 kph/);
  assert.equal(new Map(reportAdditionalConditionRows({ weatherData })).get("Cloud cover"), "0%");
  assert.match(catchWeatherSummary({ environmentalContext: { weather: weatherData } }), /0% cloud/);
  assert.equal(weatherNumber({ weatherData }, "windSpeedMph"), 10);
  assert.equal(weatherNumber({ weatherData: { hourly: { temperatureC: null } } }, "temperatureC"), null);
  assert.equal(weatherNumber({ weatherData: { tripWindow: { currentAtRefresh: current } } }, "windSpeedMph"), 10);
  for (const invalid of [" ", false, [0], Infinity]) {
    assert.equal(weatherNumber({ weatherData: { current: { temperature_2m: invalid } } }, "temperatureC"), null);
  }
  const mixed = { fetchedAt: "2026-04-02T18:00:00Z", hourly: { temperatureC: 11 },
    environmentalContext: { fetchedAt: "2026-04-03T18:00:00Z", weather: weatherData } };
  assert.equal(weatherNumber({ weatherData: mixed }, "temperatureC"), 0);
  assert.equal(weatherNumber({ weatherData: { ...mixed, fetchedAt: "2026-04-04T18:00:00Z" } }, "temperatureC"), 11);
  assert.deepEqual(weatherData, original);
});

test("a GPS-only imported trip enriches missed fish separately, in local time after midnight", async () => {
  const coordinates = { latitude: 42, longitude: -78 };
  const overnight = { ...trip, coordinates, launchTime: "23:00", linesPulledTime: "01:00",
    catches: [], lostFish: [{ id: "missed", possibleSpecies: "Pike", time: "00:05" }] };
  const source = tripWeatherCoordinates(overnight);
  assert.deepEqual(source?.coordinates, coordinates);
  setFetch(async () => okJson({ hourly: { time: ["2026-10-05T00:00", "2026-10-06T00:00"], temperature_2m: [10, 5] } }));
  const result = await buildWeatherDataForTrip(overnight, source);
  assert.deepEqual(result.catches, []);
  assert.equal(result.lostFish[0].possibleSpecies, "Pike");
  assert.equal(result.lostFish[0].weatherData.hourly.temperatureC, 5);
});

test("Mobile raw astronomy uses local 12-hour clocks, and incomplete results do not invent moon data", () => {
  const results = { sunrise: "7:10:00 AM", sunset: "6:45:00 PM", moon_phase: "Full", moon_illumination: 98 };
  const summary = tripWeatherSummaryData({ weatherData: { sunMoon: { results } } });
  assert.equal(summary.sunriseSunset, "07:10 / 18:45");
  assert.equal(summary.moonText, "Full (98%)");
  assert.equal(tripWeatherSummaryData({ weatherData: { sunMoon: { error: "offline" } } }).moonText, "");
});

test("fish-only edits refresh the saved observation even with a cached weather front", async () => {
  const { maybeRefreshTripWeather } = await import("../static/js/trip-save.js");
  const saved = { ...trip, coordinates: { latitude: 41, longitude: -75 }, linesPulledTime: "10:00",
    weatherData: { frontAssessment: {} }, catches: [], lostFish: [{ id: "lost", time: "07:00" }] };
  let requests = 0;
  setFetch(async () => {
    requests++;
    return okJson({ hourly: { time: ["2026-10-05T07:00", "2026-10-05T09:00"], temperature_2m: [10, 15] } });
  });
  await maybeRefreshTripWeather({ ...saved, title: "Changed" }, saved);
  assert.equal(requests, 0);
  const edited = await maybeRefreshTripWeather({ ...saved, lostFish: [{ id: "lost", time: "09:05" }] }, saved);
  assert.equal(edited.lostFish[0].weatherData.hourly.temperatureC, 15);
});

test("a failed catch GPS lookup does not discard trip weather or other catches", async t => {
  const source = { type: "location", coordinates: { latitude: 43, longitude: -79 } };
  const first = { id: "first", time: "07:00", manualCoordinates: { latitude: 44, longitude: -79 }, weatherData: { preserved: true } };
  const unknown = { id: "unknown", time: "07:00", timeUnknown: true };
  const warn = t.mock.method(console, "warn", () => {});
  setFetch(async url => {
    if (url.includes("latitude=44")) return okJson({ error: "Weather unavailable" }, { status: 503 });
    return okJson({ hourly: {
      time: ["04:00", "07:00", "10:00"].map(time => `${trip.date}T${time}`),
      temperature_2m: [9, 12, 18], pressure_msl: [1010, 1008, 1013],
    } });
  });
  const result = await buildWeatherDataForTrip({ ...trip, linesPulledTime: "08:00", catches: [first, { id: "second", time: "07:00" }, unknown] }, source);
  assert.match(warn.mock.calls[0].arguments[1].message, /Weather unavailable/);
  assert.equal(result.tripWeather.tripWindow.temperatureC, 12);
  assert.equal(result.tripWeather.tripWindow.pressureTrendRateHpa3h, -2);
  assert.match(tripWeatherSummaryData({ weatherData: result.tripWeather }).barometricTrend, /^-/);
  assert.deepEqual(result.catches[0], first);
  assert.equal(result.catches[1].weatherData.hourly.temperatureC, 12);
  assert.deepEqual(result.catches[2], unknown);
});

test("a failed preview cannot clear newer readings or evict a resynced request", async () => {
  ui.tripDraft = { ...trip, id: "trip", locationId: "lake", linesPulledTime: "08:00", waveHeight: "1" };
  let rejectRequest;
  setFetch(() => new Promise((_, reject) => { rejectRequest = reject; }));
  const pending = refreshTripWeatherPreview(true);
  let calls = 0;
  setFetch(async () => {
    calls++;
    return okJson({ hourly: { time: [`${trip.date}T07:00`], temperature_2m: [10] } });
  });
  await resyncTripWeather();
  assert.equal(ui.activeTripWeatherData.tripWindow.temperatureC, 10);
  rejectRequest(new Error("Offline"));
  await pending;
  assert.equal(ui.activeTripWeatherData.tripWindow.temperatureC, 10);
  const count = calls;
  await fetchWeatherBundle({ latitude: 45, longitude: -79 }, trip.date, trip.date);
  assert.equal(calls, count);
});
