import { customFieldRows, defineCustomField } from "./logbook-customization.js";

export const fieldGroups = {
  "Trip log": { trip: "Trip Info", setup: "Fishing lines", fish: "Catches & missed fish" },
  Gear: { lures: "Lures", flashers: "Flashers", rods: "Rods", reels: "Reels", rodReelCombos: "Combos", lineHistory: "Line tracker" },
  Places: { locations: "Waterbodies", launches: "Launches", spots: "Fishing spots", drifts: "Drifts", homeLocations: "Home locations" },
  "Other sections": { people: "Anglers", expeditions: "Expeditions", experiments: "Experiments", variants: "Experiment variants",
    savedSetups: "Saved setups", trollingSpreads: "Trolling spreads" }
};
export const fieldSections = Object.assign({}, ...Object.values(fieldGroups));
export const gearLists = { lures: "lureTypes", flashers: "flasherTypes", rods: "rodTypes", reels: "reelStyles", lineHistory: "lineTypes" };
export const gearOptions = {
  beadMaterials: ["Soft", "Hard plastic", "Glass", "Other"],
  beadFinishes: ["Clear", "Translucent", "Opaque", "Mottled", "Other"],
  reelArbors: ["Standard", "Mid", "Large"]
};
export const isGear = scope => Object.hasOwn(fieldGroups.Gear, scope);
const isTrip = scope => Object.hasOwn(fieldGroups["Trip log"], scope);
export const usesMethods = scope => isTrip(scope) || isGear(scope) || scope === "savedSetups";
const key = value => String(value ?? "").trim().toLowerCase();
const matches = (values, value) => !values?.length || values.some(item => key(item) === key(value));
const overlaps = (a, b) => !a?.length || a.some(value => matches(b, value));

export function allFields(settings) {
  return { ...settings.customFields, ...settings.recordFields };
}

export function deleteField(settings, id) {
  if (!Object.hasOwn(allFields(settings), id)) throw new Error("This value has already changed.");
  delete settings.customFields?.[id];
  delete settings.recordFields?.[id];
}

export function fieldsFor(settings, scope, { method, outcome, gearType } = {}) {
  return Object.entries(allFields(settings)).filter(([, field]) => field.scope === scope && !field.archived
    && matches(field.methods, method) && matches(field.gearTypes, gearType) && (!field.outcome || field.outcome === outcome));
}

export function recordFieldRows(settings, record) {
  return customFieldRows({ customFields: allFields(settings) }, record);
}

export function gearFieldContext(book, scope, item, availableMethods = book.methods) {
  const gearType = scope === "reels" ? item.style : item.type;
  const fly = scope === "rodReelCombos"
    ? [book.rods.find(row => row.id === item.rodId)?.type, book.reels.find(row => row.id === item.reelId)?.style].some(value => key(value) === "fly")
    : ["fly", "fly line"].includes(key(gearType));
  const method = item.customFieldMethod ?? (fly ? "Fly Fishing" : "");
  const fields = Object.values(book.settings.recordFields || {}).filter(field =>
    field.scope === scope && !field.archived && matches(field.gearTypes, gearType) && field.methods?.length);
  const methods = availableMethods.filter(name => fields.some(field => matches(field.methods, name)));
  return { gearType, method, methods };
}

// Keep the v2 trip-only map intact. Mobile stores additional record definitions separately.
export function saveField(settings, id, draft) {
  const fields = allFields(settings);
  const field = defineCustomField(fields[id], draft);
  const selectedMethods = draft.methods?.map(value => String(value ?? "").trim()).filter(Boolean);
  if (!Object.hasOwn(fieldSections, field.scope)) throw new Error("Choose a record type.");
  if (!field.label) throw new Error("Enter a field name.");
  if (field.kind === "choice" && !field.choices.length) throw new Error("Enter at least one choice.");
  for (const filter of ["methods", "gearTypes", "outcome"]) delete field[filter];
  if (usesMethods(field.scope) && draft.methods) {
    if (!selectedMethods?.length) throw new Error("Select at least one fishing method.");
    field.methods = selectedMethods;
  }
  if (gearLists[field.scope] && draft.gearTypes) {
    if (!draft.gearTypes.length) throw new Error("Select at least one gear type.");
    field.gearTypes = draft.gearTypes;
  }
  if (field.scope === "fish" && draft.outcome) field.outcome = draft.outcome;
  if (draft.archived !== undefined) field.archived = draft.archived;
  if (!field.archived && Object.entries(fields).some(([otherId, other]) =>
    id !== otherId && !other.archived && other.scope === field.scope && key(field.label) === key(other.label)
    && (!field.outcome || !other.outcome || field.outcome === other.outcome)
    && overlaps(field.methods, other.methods) && overlaps(field.gearTypes, other.gearTypes))) {
    throw new Error("A field with this name already appears here.");
  }
  const map = isTrip(field.scope) ? "customFields" : "recordFields";
  const previous = isTrip(field.scope) ? "recordFields" : "customFields";
  if (settings[previous]?.[id]) delete settings[previous][id];
  settings[map] = { ...settings[map], [id]: field };
}

export function renameFieldFilters(settings, list, replacements) {
  if (!replacements.size) return;
  const filter = list === "methods" ? "methods" : "gearTypes";
  for (const field of Object.values(allFields(settings))) {
    if (filter === "gearTypes" && gearLists[field.scope] !== list) continue;
    if (field[filter]) field[filter] = [...new Set(field[filter].map(value => replacements.get(key(value)) || value))];
  }
}

export function missingDefaults(defaults, rows) {
  const values = item => typeof item === "string" ? [item] : [item?.label, item?.value];
  const names = new Set(rows.flatMap(values).filter(Boolean).map(key));
  return defaults.filter(option => !values(option).some(value => value && names.has(key(value))));
}

export function profileEnabled(settings, name) {
  const method = key(name);
  const profiles = settings.methodTemperatureProfiles || {};
  return Object.hasOwn(profiles, method) ? profiles[method] : ["trolling", "jigging"].includes(method);
}

export function applyFieldLists(book, fields, sources = {}, profiles) {
  for (const [list, entries] of Object.entries(fields)) {
    const seen = new Set();
    const replacements = new Map();
    entries.forEach((entry, index) => {
      const label = entry.label ?? entry;
      if (!key(label)) throw new Error("Enter a value.");
      const names = new Set([key(label), key(entry.value ?? label)]);
      if ([...names].some(name => seen.has(name))) throw new Error("A value with this name already exists.");
      names.forEach(name => seen.add(name));
      const previous = sources[list]?.[index];
      if (previous && previous !== label) replacements.set(key(previous), label);
    });
    renameFieldFilters(book.settings, list, replacements);
    if (list === "lureTypes") book.beadLureTypeSeeded = true;
    if (list === "methods") book.floatMethodSeeded = true;
    if (list === "methods" && profiles) {
      const preferences = Object.assign(Object.create(null), book.settings.methodTemperatureProfiles);
      for (const name of book.methods) delete preferences[key(name)];
      entries.forEach((name, index) => {
        const enabled = profiles[index];
        if (enabled !== profileEnabled({}, name)) preferences[key(name)] = enabled;
      });
      book.settings.methodTemperatureProfiles = preferences;
    }
    if (Object.hasOwn(gearOptions, list)) book.settings.gearOptions = { ...book.settings.gearOptions, [list]: entries };
    else book[list] = entries;
  }
}
