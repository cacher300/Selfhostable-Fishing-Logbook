import assert from "node:assert/strict";
import { test } from "node:test";
import { applyFieldLists, deleteField, fieldsFor, gearFieldContext, missingDefaults, recordFieldRows, saveField } from "../static/js/field-rules.js";
import { riggingFields, saveRiggingOption } from "../static/js/rigging-detail-fields.js";
import { editRiggingOption } from "../static/js/logbook-customization.js";

test("a new rigging can be saved without custom details", () => {
  const book = { riggings: ["Jighead"], settings: {} };
  saveRiggingOption(book, "", "New rigging", []);
  assert.deepEqual(book.riggings, ["Jighead", "New rigging"]);
});

test("editing rigging labels preserves Mobile field type metadata", () => {
  const book = { riggings: ["Jighead"], settings: { riggingOptions: { Jighead: { detailFields: {
    riggingWeight: { label: "Weight", placeholder: "1/8 oz", kind: "choice", choices: ["Light", "Heavy"], extra: true },
    customRiggingField_removed: { label: "Remove", kind: "number" }
  } } } } };
  editRiggingOption(book, "Jighead", "Renamed", [{ key: "riggingWeight", label: "Sinker", placeholder: "7 g" }]);
  assert.deepEqual(book.settings.riggingOptions.Jighead.detailFields, {
    riggingWeight: { label: "Sinker", placeholder: "7 g", kind: "choice", choices: ["Light", "Heavy"], extra: true }
  });
});

test("built-in and custom rig details round-trip types, normalized choices and extra properties", () => {
  const book = { riggings: ["Jighead"], settings: { riggingOptions: { Jighead: { extra: 1, detailFields: {
    riggingWeight: { extra: true }, futureField: { label: "Future" }, customRiggingField_deleted: { label: "Old" }
  } } } } };
  const weight = { key: "riggingWeight", label: "Weight", kind: "number", placeholder: "g" };
  const color = { key: "customRiggingField_color", label: "Color", kind: "choice", choices: "Blue\n Red\nBlue\n " };
  assert.throws(() => saveRiggingOption(book, "Jighead", "Jig", [{ ...color, choices: "\n " }]), /at least one choice/);
  saveRiggingOption(book, "Jighead", "Jig", [weight, color]);
  const option = book.settings.riggingOptions.Jighead;
  assert.equal(option.extra, 1);
  assert.equal(option.detailFields.riggingWeight.extra, true);
  assert.equal(option.detailFields.futureField.label, "Future");
  assert.equal(option.detailFields.customRiggingField_deleted, undefined);
  const fields = riggingFields("Jig head", book.settings);
  assert.deepEqual(fields[0], { ...weight, choices: [] });
  assert.equal(fields[1].kind, "text");
  assert.deepEqual(fields.at(-1), { ...color, placeholder: "", choices: ["Blue", "Red"] });
});

test("deleting either custom field definition keeps the stored label and answer", () => {
  const settings = { customFields: { trip: { scope: "trip", label: "Trip field" } },
    recordFields: { gear: { scope: "rods", label: "Rod field" }, other: { scope: "reels" } } };
  const record = { customFieldValues: { trip: { label: "Before", value: "0" }, gear: { label: "Gear", value: "Fast" } } };
  deleteField(settings, "trip");
  deleteField(settings, "gear");
  assert.deepEqual(settings, { customFields: {}, recordFields: { other: { scope: "reels" } } });
  assert.deepEqual(recordFieldRows(settings, record), [["Before", "0"], ["Gear", "Fast"]]);
  assert.throws(() => deleteField(settings, "gear"), /already changed/);
});

test("rules reject overlapping names, allow different outcomes, and keep answers when fields move", () => {
  const settings = {};
  const field = { scope: "fish", label: "Strike", kind: "choice", choices: "Rise\nSink", methods: ["Fly Fishing"], outcome: "catch" };
  saveField(settings, "field-a", field);
  saveField(settings, "field-b", { ...field, outcome: "missed" });
  assert.throws(() => saveField(settings, "field-c", { ...field, methods: [" fly fishing "], label: "strike" }), /already appears/);
  assert.throws(() => saveField(settings, "field-c", { ...field, methods: [] }), /Select at least/);
  assert.throws(() => saveField(settings, "field-c", { ...field, choices: " \n " }), /choice/);
  assert.deepEqual(fieldsFor(settings, "fish", { method: "FLY FISHING", outcome: "missed" }).map(([id]) => id), ["field-b"]);
  const record = { customFieldValues: { "field-a": { label: "Strike", value: "Rise" } } };
  settings.customFields["field-a"].extra = 2;
  saveField(settings, "field-a", { ...field, scope: "rods", label: "Action", gearTypes: ["Fly"], archived: true });
  assert.equal(settings.customFields["field-a"], undefined);
  assert.equal(settings.recordFields["field-a"].extra, 2);
  assert.equal(settings.recordFields["field-a"].outcome, undefined);
  assert.deepEqual(recordFieldRows(settings, record), [["Action", "Rise"]]);
  assert.deepEqual(fieldsFor(settings, "rods", { gearType: "Fly", method: "Fly Fishing" }), []);
});

test("gear type and method filters follow renames without broadening removed methods", () => {
  const field = { kind: "text", label: "Rating", methods: ["Fly Fishing"] };
  const book = { settings: {}, methods: ["Fly Fishing", "Casting"], rods: [{ type: "Fly" }] };
  saveField(book.settings, "field-a", { ...field, scope: "trip" });
  saveField(book.settings, "field-b", { ...field, scope: "rods", gearTypes: ["Fly"] });
  const context = gearFieldContext(book, "rods", book.rods[0]);
  assert.equal(fieldsFor(book.settings, "rods", context).length, 1);
  assert.equal(gearFieldContext(book, "rods", { type: "Fly", customFieldMethod: "" }).method, "");
  applyFieldLists(book, { methods: ["Spey"], rodTypes: ["Fly rod"] }, { methods: ["Fly Fishing"], rodTypes: ["Fly"] }, [true]);
  assert.equal(fieldsFor(book.settings, "trip", { method: "Spey" }).length, 1);
  assert.equal(fieldsFor(book.settings, "rods", { method: "Spey", gearType: "Fly rod" }).length, 1);
  assert.equal(book.rods[0].type, "Fly");
  applyFieldLists(book, { methods: ["Casting"] }, {}, [false]);
  assert.deepEqual(fieldsFor(book.settings, "trip", { method: "Casting" }), []);
  assert.equal(book.settings.methodTemperatureProfiles.spey, undefined);
});

test("restoring list entries matches stable choice IDs and labels; empty gear lists stay empty", () => {
  const defaults = [{ value: "Port", label: "Port" }, { value: "Center", label: "Center" }, { value: "Starboard", label: "Starboard" }];
  assert.deepEqual(missingDefaults(defaults, [{ value: "Port", label: "Left" }, { label: " center " }]), defaults.slice(2));
  const book = { settings: {} };
  applyFieldLists(book, { reelArbors: [] });
  assert.deepEqual(book.settings.gearOptions.reelArbors, []);
  assert.throws(() => applyFieldLists(book, { reelArbors: ["Big", " big "] }), /already exists/);
});
