import assert from "node:assert/strict";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

installBrowserEnv();
const appState = await import("../static/js/app-state.js");
const { convertStoredMeasurements, convertUnitValue, displayStoredMeasurement } = await import("../static/js/app-units.js");

const previousUnits = {
  depth: "ft", speed: "mph", windSpeed: "mph", waterTemperature: "F",
  waveHeight: "ft", fishLength: "in", fishWeight: "lb",
};
const nextUnits = {
  ...previousUnits,
  depth: "m", speed: "kph", windSpeed: "kph", waterTemperature: "C",
  waveHeight: "m", fishLength: "cm", fishWeight: "kg",
};

const localized = { trips: [{ waterTemp: "+50,5", structure: "10,5-20,5 FOW", wind: "NW 10,5 mph" }] };
convertStoredMeasurements(previousUnits, nextUnits, localized);
assert.deepEqual(localized.trips[0], { waterTemp: "10.278", structure: "3.2-6.248 FOW", wind: "NW 16.898 kph" });

appState.setState({
  settings: { units: nextUnits },
  reels: [{ maxDrag: "20", lineHistory: [{ weight: "30" }] }],
  trips: [{
    waterTemp: "50",
    waveHeight: "6 ft",
    structure: "40-60 FOW",
    wind: "W 10 mph, gust 15 mph",
    catches: [{
      length: "24", weight: "5 lb", waterDepth: "50", depthDown: "20",
      fowCaught: "40 FOW", gpsSpeed: "2", ballSpeed: "1.8", ballTemp: "50 F", ballDepth: "15", lineBehindBoard: "60",
      estimatedLureDepth: "18", lineOut: "75", estimatedDepth: "22",
    }],
    lostFish: [],
    gearUsed: [],
  }],
});

convertStoredMeasurements(previousUnits, nextUnits);
const trip = appState.state.trips[0];
const catchItem = trip.catches[0];

assert.equal(trip.waterTemp, "10");
assert.equal(trip.waveHeight, "1.829 m");
assert.equal(trip.structure, "12.192-18.288 FOW");
assert.equal(trip.wind, "W 16.093 kph, gust 24.14 kph");
assert.equal(catchItem.length, "60.96");
assert.equal(catchItem.weight, "2.268 kg");
assert.equal(catchItem.waterDepth, "15.24");
assert.equal(catchItem.fowCaught, "12.192 FOW");
assert.equal(catchItem.gpsSpeed, "3.219");
assert.equal(catchItem.ballSpeed, "2.897");
assert.equal(catchItem.ballTemp, "10 °C");
assert.equal(catchItem.lineOut, "22.86");
assert.equal(appState.state.reels[0].maxDrag, "9.072");
assert.equal(appState.state.reels[0].lineHistory[0].weight, "13.608");
assert.equal(displayStoredMeasurement(catchItem.waterDepth, "depth"), "15.24 m");
assert.equal(displayStoredMeasurement(catchItem.fowCaught, "depth"), "12.192 FOW (m)");
assert.equal(convertUnitValue(1, "kg", "lb").toFixed(5), "2.20462");
assert.equal(convertUnitValue(1, "kn", "mph").toFixed(5), "1.15078");
