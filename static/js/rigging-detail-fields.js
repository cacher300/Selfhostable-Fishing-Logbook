import {
  normalizeRiggingFields as normalizeBuiltInFields,
  resolveRigging as resolveBuiltInFields,
  riggingFields as builtInFields,
  riggingRows as builtInRows,
  riggingSelectionPatch as builtInSelectionPatch,
  riggingSnapshot as builtInSnapshot
} from "./rigging-fields.js";
import { defineCustomField, editRiggingOption } from "./logbook-customization.js";

const CUSTOM_DETAIL_PREFIX = "customRiggingField_";
const clean = value => typeof value === "string" ? value.trim() : "";
const rigKey = value => clean(value).toLowerCase().replace(/[\s-]+/g, " ").replace(/^jig head$/, "jighead");

export const customRiggingFieldKey = id => CUSTOM_DETAIL_PREFIX + id;
export const isCustomRiggingFieldKey = key => key.startsWith(CUSTOM_DETAIL_PREFIX);
export const recordedCustomRiggingKeys = record => Object.keys(record || {}).filter(isCustomRiggingFieldKey);

export function riggingFields(rigging, settings) {
  const result = builtInFields(rigging, settings);
  const key = rigKey(rigging);
  if (!key) return result;
  const options = settings?.riggingOptions || {};
  const option = Object.hasOwn(options, rigging) ? options[rigging] : Object.entries(options).find(([name]) => rigKey(name) === key)?.[1];
  const details = option?.detailFields || {};
  const customFields = Object.entries(details)
    .filter(([fieldKey]) => isCustomRiggingFieldKey(fieldKey))
    .map(([key, field]) => ({ key, label: clean(field.label) || key, placeholder: field.placeholder || "" }));
  return [...result, ...customFields].map(field => {
    const detail = details[field.key];
    return {
      ...field,
      kind: detail?.kind ?? "text",
      choices: Array.isArray(detail?.choices) ? detail.choices : []
    };
  });
}

export function saveRiggingOption(logbook, original, name, drafts) {
  const id = original || name.trim();
  const details = drafts.map(draft => {
    const { kind, choices } = defineCustomField(undefined, draft);
    if (kind === "choice" && !choices.length) throw new Error("Enter at least one choice.");
    return { ...draft, kind, choices };
  });
  const previous = logbook.settings.riggingOptions?.[id]?.detailFields || {};
  editRiggingOption(logbook, original, name, details);
  // Keep future detail definitions the editor doesn't know how to display.
  const retained = Object.fromEntries(Object.entries(previous).filter(([key]) => !isCustomRiggingFieldKey(key)));
  if (!Object.hasOwn(logbook.settings.riggingOptions || {}, id)) return;
  const option = logbook.settings.riggingOptions[id];
  option.detailFields = { ...retained, ...option.detailFields };
  for (const { key, kind, choices } of details) Object.assign(option.detailFields[key], { kind, choices });
}

export function normalizeRiggingFields(record, enabled = true) {
  const custom = recordedCustomRiggingKeys(record).map(key => [key, enabled ? clean(record[key]) : ""]);
  return { ...normalizeBuiltInFields(record, enabled), ...Object.fromEntries(custom) };
}

export function riggingSelectionPatch(rigging, record, settings) {
  const patch = builtInSelectionPatch(rigging, record);
  if (rigKey(rigging) === rigKey(record.rigging)) return patch;
  const keys = new Set([
    ...recordedCustomRiggingKeys(record),
    ...riggingFields(rigging, settings).map(field => field.key).filter(isCustomRiggingFieldKey)
  ]);
  return { ...patch, ...Object.fromEntries([...keys].map(key => [key, ""])) };
}

export function riggingSnapshot(record) {
  const entries = recordedCustomRiggingKeys(record).map(key => [key, record[key]]);
  return { ...builtInSnapshot(record), ...Object.fromEntries(entries) };
}

export function resolveRigging(record, setup, settings) {
  const resolved = resolveBuiltInFields(record, setup);
  const matchingSetup = rigKey(resolved.rigging) === rigKey(setup?.rigging) ? setup : undefined;
  const keys = new Set([
    ...recordedCustomRiggingKeys(record),
    ...recordedCustomRiggingKeys(matchingSetup),
    ...riggingFields(resolved.rigging, settings).map(field => field.key).filter(isCustomRiggingFieldKey)
  ]);
  for (const key of keys) {
    const value = record[key] ?? matchingSetup?.[key];
    if (value !== undefined) resolved[key] = clean(value);
  }
  return resolved;
}

export function riggingRows(record, settings) {
  const custom = riggingFields(record.rigging, settings).flatMap(({ key, label }) => {
    const value = clean(record[key]);
    return isCustomRiggingFieldKey(key) && value ? [[label, value]] : [];
  });
  return [...builtInRows(record, settings), ...custom];
}
