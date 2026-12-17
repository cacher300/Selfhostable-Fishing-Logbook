import assert from "node:assert/strict";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

installBrowserEnv(`<!doctype html><html><body>
  <select id="tripLocation"><option value="lake-ontario" selected>Lake Ontario</option></select>
  <select id="tripLaunch"><option value="port" selected>Port</option></select>
  <input id="tripTitle" value="">
  <input id="tripDateValue" value="">
  <dialog id="tripDialog"></dialog>
  <div id="tripDialogTitle"></div>
  <div id="tripDialogMeta"></div>
  <form id="tripForm"></form>
  <div id="tripFormMessage" class="hidden"></div>
  <div id="tripSaveBar"></div>
  <div id="probeTemperatureGrid"></div>
</body></html>`);

const { els } = await import("../static/js/app-elements.js");
const { setState, ui } = await import("../static/js/app-state.js");
const { selectedTripLocationCoordinates } = await import("../static/js/locations.js");
const {
  collectProbeTemperatureProfile,
  displayProbeDepth,
  displayProbeTemperatureInput,
  displayProbeTemperatureMeasurement,
  probeProfileDisplayDepths,
  renderProbeTemperatureProfile,
} = await import("../static/js/trip-editor.js");

setState({
  settings: { units: { depth: "ft", waterTemperature: "F" } },
  locations: [{
    id: "lake-ontario",
    coordinates: { latitude: 43.7, longitude: -77.4 },
    launches: [{ id: "port", coordinates: { latitude: 43.6, longitude: -77.2 } }],
  }],
  people: [],
});
ui.tripDraft = { date: "2026-10-05", launchTime: "06:30" };

const exactProfile = [
  { depthFeet: 0, temperature: "68" },
  { depthFeet: 8.202, temperature: "61.25" },
  { depthFeet: 22.966, temperature: "46.4" },
];
const displayDepths = probeProfileDisplayDepths(exactProfile);
assert(displayDepths.includes(8.202), "manual profile display depths include exact saved depths");
assert(displayDepths.includes(10), "manual profile display depths keep editable depth rows");
assert(displayDepths.includes(22.966), "manual profile display depths include deeper exact saved depths");

assert.deepStrictEqual(
  structuredClone(selectedTripLocationCoordinates()),
  { latitude: 43.6, longitude: -77.2 },
  "the launch pin takes priority over the waterbody pin",
);
setState({
  settings: { units: { depth: "ft", waterTemperature: "F" } },
  locations: [{
    id: "lake-ontario",
    coordinates: { latitude: 43.7, longitude: -77.4 },
    launches: [{ id: "port", coordinates: null }],
  }],
  people: [],
});
assert.deepStrictEqual(
  structuredClone(selectedTripLocationCoordinates()),
  { latitude: 43.7, longitude: -77.4 },
  "the waterbody pin is the fallback",
);

assert.equal(displayProbeDepth(3.28), "3 ft", "probe depth labels use whole-number display values");
assert.equal(displayProbeTemperatureInput("69.895"), "70", "probe temperature inputs use whole-number display values");
assert.equal(displayProbeTemperatureMeasurement("69.895"), "70 °F", "probe temperature measurements use whole-number display values");

els.tripDialogTitle = document.querySelector("#tripDialogTitle");
els.tripDialogMeta = document.querySelector("#tripDialogMeta");
els.tripDialog = document.querySelector("#tripDialog");
els.tripForm = document.querySelector("#tripForm");
els.tripFormMessage = document.querySelector("#tripFormMessage");
els.tripSaveBar = document.querySelector("#tripSaveBar");
els.tripLocation = document.querySelector("#tripLocation");

renderProbeTemperatureProfile([
  { depthFeet: 0, temperature: "69.895" },
  { depthFeet: 10, temperature: "61.095" },
], { exactDepths: true });
const inputs = [...document.querySelectorAll("#probeTemperatureGrid [data-probe-depth-feet]")];
inputs[1].dataset.probeTemperatureDirty = "true";
inputs[1].value = "62";
assert.deepStrictEqual(
  structuredClone(collectProbeTemperatureProfile()),
  [
    { depthFeet: 0, temperature: "69.895" },
    { depthFeet: 10, temperature: "62" },
  ],
  "whole-number display values preserve untouched precision while keeping edited input",
);
