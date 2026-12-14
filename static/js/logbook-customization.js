export const logbookFieldScopes = { trip: "Trip", setup: "Fishing setup", fish: "Catch / lost fish" };

export const optionalLogbookFields = {
  trip: {
    waterTemp: "Water temperature",
    waterClarity: "Water clarity",
    thermoclineDepth: "Thermocline depth",
    structure: "Structure",
    waveHeight: "Wave height",
    notes: "Trip notes"
  },
  setup: {
    rigging: "Rigging",
    leaderStrengthLb: "Leader strength",
    changeNote: "Setup notes"
  },
  fish: {
    length: "Length",
    weight: "Weight",
    structureType: "Structure type",
    rigging: "Rigging",
    retrieve: "Retrieve",
    notes: "Fish notes"
  }
};

export function logbookFieldVisible(settings, scope, field) {
  return !settings.hiddenLogbookFields?.[scope + "." + field];
}

export function customFieldsFor(settings, scope) {
  return Object.entries(settings.customFields || {}).filter(([, field]) => field.scope === scope && !field.archived);
}

export function customFieldRows(settings, record) {
  return Object.entries(record.customFieldValues || {}).flatMap(([id, entry]) => (
    entry.value.trim() ? [[settings.customFields?.[id]?.label || entry.label, entry.value]] : []
  ));
}

export function editCustomFieldValue(record, id, label, value) {
  const customFieldValues = { ...record.customFieldValues };
  if (value) customFieldValues[id] = { ...customFieldValues[id], label, value };
  else delete customFieldValues[id];
  return customFieldValues;
}

export function customFieldChoices(field, value = "") {
  const choices = field.choices || [];
  return value && !choices.includes(value) ? [...choices, value] : choices;
}

export function defineCustomField(previous, { scope, label, kind, choices }) {
  return {
    ...previous,
    scope,
    label: label.trim(),
    kind,
    choices: kind === "choice" ? [...new Set(choices.split("\n").map(choice => choice.trim()).filter(Boolean))] : []
  };
}

export function riggingLabel(settings, value) {
  return Object.hasOwn(settings.riggingOptions || {}, value) ? settings.riggingOptions[value].label || value : value;
}

export function riggingVisible(settings, value) {
  return !(Object.hasOwn(settings.riggingOptions || {}, value) && settings.riggingOptions[value].hidden);
}

export function riggingNames(logbook) {
  return [...new Set([...logbook.riggings, "3 way"])];
}

// Keep the stored name stable so built-in rigging behavior and historical records retain their meaning.
export function editRiggingOption(logbook, original, rawName, detailDrafts) {
  const label = rawName.trim();
  if (!label) throw new Error("Enter a rigging name.");
  const names = riggingNames(logbook);
  if (names.some(value => value !== original && [value, riggingLabel(logbook.settings, value)].some(name => name.toLowerCase() === label.toLowerCase()))) {
    throw new Error("A rigging with this name already exists.");
  }
  const riggingId = original || label;
  const options = logbook.settings.riggingOptions || {};
  const previous = options[riggingId] || {};
  let detailFields = previous.detailFields;
  if (Array.isArray(detailDrafts)) {
    detailFields = Object.fromEntries(detailDrafts.map(field => {
      const detailLabel = typeof field.label === "string" ? field.label.trim() : "";
      if (!detailLabel) throw new Error("Enter a detail label.");
      const placeholder = typeof field.placeholder === "string" ? field.placeholder : "";
      return [field.key, { ...previous.detailFields?.[field.key], label: detailLabel, placeholder }];
    }));
    if (!Object.keys(detailFields).length) detailFields = undefined;
  }
  if (original) {
    const nextOption = { ...previous, label };
    if (detailFields) nextOption.detailFields = detailFields;
    else delete nextOption.detailFields;
    logbook.settings.riggingOptions = { ...options, [original]: nextOption };
  } else {
    logbook.riggings = [...logbook.riggings, label];
    if (detailFields) logbook.settings.riggingOptions = { ...options, [label]: { ...previous, detailFields } };
  }
}

export function setRiggingHidden(settings, name, hidden) {
  const options = settings.riggingOptions || {};
  const previous = Object.hasOwn(options, name) ? options[name] : {};
  settings.riggingOptions = { ...options, [name]: { ...previous, hidden } };
}
