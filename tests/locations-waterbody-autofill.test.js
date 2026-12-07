import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";

const source = fs.readFileSync("static/js/locations.js", "utf8");
const nameStart = source.indexOf("export function autofillWaterbodyTypeFromName");
const nameEnd = source.indexOf("\nfunction updateLocationManagerCardSpans", nameStart);
const autofillNameFunction = source.slice(nameStart, nameEnd).replace("export function", "function");
const start = source.indexOf("export function setLocationFormCoordinates");
const end = source.indexOf("\nexport function ensureLocationPickerMap", start);
const setLocationFunction = source.slice(start, end).replace("export function", "function");

function runCoordinateUpdate({ coordinates, initialCoordinates, typeTouched = false }) {
  const typeSelect = { value: "river" };
  const context = {
    els: {
      locationLatitude: { value: "" },
      locationLongitude: { value: "" },
      locationName: { value: "Saved River" },
      locationGreatLakes: { checked: false },
    },
    ui: {
      activeLocationPickerMode: "location",
      activeLocationPickerLocationId: "saved-river",
      locationGreatLakesOverrideTouched: false,
      locationGreatLakesSavedOverride: undefined,
      locationGreatLakesInitialCoordinatesKey: initialCoordinates
        ? `${initialCoordinates.latitude},${initialCoordinates.longitude}`
        : "",
      locationWaterbodyTypeTouched: typeTouched,
      locationPickerMap: null,
    },
    document: { querySelector: () => typeSelect },
    window: { L: null },
    greatLakeNameAt: point => point?.latitude === 43.7 && point?.longitude === -77.9 ? "Lake Ontario" : "",
    isGreatLakeNameCandidate: () => true,
    isPointInsideGreatLake: point => Boolean(point?.latitude === 43.7 && point?.longitude === -77.9),
    isUsableCoordinates: point => Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude) && !(point.latitude === 0 && point.longitude === 0),
    locationCoordinatesKey: point => point ? `${point.latitude},${point.longitude}` : "",
  };
  vm.runInNewContext(`${setLocationFunction}\nglobalThis.run = setLocationFormCoordinates;`, context);
  context.run(coordinates);
  return { type: typeSelect.value, greatLakeChecked: context.els.locationGreatLakes.checked };
}

const inland = { latitude: 43.65, longitude: -79.38 };
const lakeOntario = { latitude: 43.7, longitude: -77.9 };

function runNameUpdate({ name, typeTouched = false, mode = "location" }) {
  const typeSelect = { value: "river" };
  const context = {
    ui: { activeLocationPickerMode: mode, locationWaterbodyTypeTouched: typeTouched },
    document: { querySelector: () => typeSelect },
  };
  vm.runInNewContext(`${autofillNameFunction}\nglobalThis.run = autofillWaterbodyTypeFromName;`, context);
  context.run(name);
  return typeSelect.value;
}

test("a detected Great Lake autofills Lake while inland and manually chosen types remain intact", () => {
  assert.equal(runCoordinateUpdate({ coordinates: lakeOntario, initialCoordinates: lakeOntario }).type, "lake");
  assert.equal(runCoordinateUpdate({ coordinates: inland, initialCoordinates: inland }).type, "river");
  assert.equal(runCoordinateUpdate({ coordinates: lakeOntario, initialCoordinates: inland, typeTouched: true }).type, "river");
});

test("whole-word waterbody names autofill their matching type", () => {
  assert.equal(runNameUpdate({ name: "Duck Lake" }), "lake");
  assert.equal(runNameUpdate({ name: "Duck Pond" }), "pond");
  assert.equal(runNameUpdate({ name: "Grand River" }), "river");
  assert.equal(runNameUpdate({ name: "Duck lakehouse" }), "river");
});

test("manual choices and launch names do not trigger waterbody type autofill", () => {
  assert.equal(runNameUpdate({ name: "Duck Pond", typeTouched: true }), "river");
  assert.equal(runNameUpdate({ name: "Duck Pond", mode: "launch" }), "river");
});
