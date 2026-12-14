const hook = { key: "riggingHookSize", label: "Hook size", placeholder: "#2 or 1/0" };
const color = { key: "jigheadColor", label: "Jighead color", placeholder: "" };
const leader = { key: "riggingLeaderLength", label: "Leader length", placeholder: "18 in or 45 cm" };
const drop = { key: "riggingDropLength", label: "Hook-to-weight distance", placeholder: "12 in or 30 cm" };
const weight = (label) => ({ key: "riggingWeight", label, placeholder: "1/8 oz or 3.5 g" });
const sinker = weight("Sinker weight");
const head = weight("Jighead weight");
const generic = [weight("Weight"), hook];

const fieldsByRig = new Map([
  ["3 way", [sinker, hook, leader]],
  ["carolina", [sinker, hook, leader]],
  ["drop shot", [weight("Drop-shot weight"), hook, drop]],
  ["jighead", [head, color, hook]],
  ["jika", [sinker, hook]],
  ["ned", [head, color, hook]],
  ["neko", [weight("Nail weight"), hook]],
  ["texas", [weight("Bullet weight"), hook]],
  ["wacky", [weight("Wacky weight"), hook]],
  ["weightless", [hook]],
  ["other", generic]
]);

export const RIGGING_FIELD_KEYS = ["riggingWeight", "jigheadColor", "riggingHookSize", "riggingLeaderLength", "riggingDropLength"];

const clean = (value) => typeof value === "string" ? value.trim() : "";
const rigKey = (value) => clean(value).toLowerCase().replace(/[\s-]+/g, " ").replace(/^jig head$/, "jighead");

export function riggingFields(rigging, settings) {
  const key = rigKey(rigging);
  const fields = key ? fieldsByRig.get(key) || generic : [];
  const option = settings?.riggingOptions?.[rigging] ||
    Object.entries(settings?.riggingOptions || {}).find(([name]) => rigKey(name) === key)?.[1];
  const overrides = option?.detailFields || {};
  return fields.map((field) => ({
    ...field,
    label: overrides[field.key]?.label ?? field.label,
    placeholder: overrides[field.key]?.placeholder ?? field.placeholder
  }));
}

export function normalizeRiggingFields(record, enabled = true) {
  const active = enabled ? riggingFields(record.rigging) : [];
  return Object.fromEntries(RIGGING_FIELD_KEYS
    .filter((key) => record[key] !== undefined)
    .map((key) => [key, active.some((field) => field.key === key) ? clean(record[key]) : ""]));
}

export function riggingSelectionPatch(rigging, record) {
  if (rigKey(rigging) === rigKey(record.rigging)) return { rigging };
  const active = riggingFields(rigging);
  // A different rig needs its own values. Explicit blanks also suppress setup inheritance.
  return {
    rigging,
    riggingDetails: "",
    ...Object.fromEntries(RIGGING_FIELD_KEYS.map((key) => [key,
      record[key] !== undefined || active.some((field) => field.key === key) ? "" : undefined
    ]))
  };
}

export function riggingSnapshot(record) {
  return {
    rigging: record?.rigging || "",
    riggingDetails: record?.riggingDetails || "",
    ...Object.fromEntries(RIGGING_FIELD_KEYS.map((key) => [key, record?.[key]]))
  };
}

export function resolveRigging(record, setup) {
  const rigging = record.rigging || setup?.rigging || "";
  const matchingSetup = rigKey(rigging) === rigKey(setup?.rigging) ? setup : undefined;
  const savedNote = clean(record.riggingDetails);
  const riggingDetails = savedNote ||
    (record.riggingDetails === "" && RIGGING_FIELD_KEYS.some((key) => record[key] !== undefined) ? "" : matchingSetup?.riggingDetails);
  const fields = riggingFields(rigging);
  const values = fields.map(({ key }) => [key, record[key] ??
    // Preserve the observation from an older fish entry with its own weight/hook note.
    ((key === "riggingWeight" || key === "riggingHookSize") && savedNote ? undefined : matchingSetup?.[key])]);
  return { rigging, riggingDetails, ...Object.fromEntries(values) };
}

export function riggingRows(record, settings) {
  const rows = riggingFields(record.rigging, settings).flatMap(({ key, label }) => {
    const value = clean(record[key]);
    return value ? [[label, value]] : [];
  });
  if (clean(record.riggingDetails)) rows.push(["Saved rig notes", clean(record.riggingDetails)]);
  return rows;
}
