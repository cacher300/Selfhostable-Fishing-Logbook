import { html, joinHtml, setHtml } from "./html.js";
import { state } from "./app-state.js";
import { defaults } from "./app-defaults.js";
import { gearOptions, missingDefaults, profileEnabled } from "./field-rules.js";
import { renderLogbookFieldSettings } from "./logbook-field-settings.js";
import { optionChoices, optionLabels } from "./app-normalization.js";
import { currentChopRanges } from "./app-units.js";
import { replacePredefinedFields, updateSettings } from "./actions.js";
import { els } from "./app-elements.js";
import { runSettingsSave, cancelSettingsAutosave, settingsUi } from "./settings-core.js";
import { renderSettings } from "./settings.js";
import { renderAll, renderTrips } from "./dashboard.js";
import { trimNumber } from "./form-utils.js";
import { chopRangesDraftFromState, chopRangesFromDraft, predefinedFieldsDraftFromState, predefinedFieldsFromDraft } from "./settings-draft.js";
import { translate } from "./language.js";


export const predefinedFieldGroups = [
  { key: "species", label: "Species", section: "Trip & catch" },
  { key: "methods", label: "Methods" },
  { key: "structureOptions", label: "Structure" },
  { key: "lureTypes", label: "Lure types", section: "Lures & subtypes" },
  { key: "flyCategories", label: "Fly subtypes" },
  { key: "lureBladeTypes", label: "Lure blade types" },
  { key: "lureSpoonSizes", label: "Lure spoon sizes" },
  { key: "lureBeadSizes", label: "Lure bead sizes" },
  { key: "meatRigTypes", label: "Meat rig types" },
  { key: "softPlasticTypes", label: "Soft plastic styles" },
  { key: "beadMaterials", label: "Bead materials" },
  { key: "beadFinishes", label: "Bead finishes" },
  { key: "rodTypes", label: "Rod categories", section: "Gear" },
  { key: "reelStyles", label: "Reel categories" },
  { key: "reelArbors", label: "Reel arbors" },
  { key: "flasherTypes", label: "Flasher types" },
  { key: "lineTypes", label: "Line types" },
  { key: "flyPresentations", label: "Fly presentations", section: "Presentations" },
  { key: "trollingPresentations", label: "Trolling presentations", choice: true },
  { key: "trollingDirections", label: "Trolling directions" },
  { key: "setupLineSides", label: "Setup line sides", choice: true },
  { key: "waterClarities", label: "Water clarity", section: "Conditions" },
  { key: "waterLevels", label: "Water levels" },
  { key: "weatherTypes", label: "Weather" }
];

let activeCategoryQuery = "";
const sourceLabels = new WeakMap();

export function predefinedFieldItems(group) {
  if (gearOptions[group.key]) return state.settings.gearOptions?.[group.key] ?? gearOptions[group.key];
  return group.choice ? optionChoices(group.key) : optionLabels(group.key, { includeEmpty: group.key === "methods" });
}

function missingOptions(key, items) {
  const originals = (gearOptions[key] ?? defaults[key]).map(item => typeof item === "string" ? { label: item } : { ...item });
  return missingDefaults(originals, items);
}

export function restorePredefinedDefaults(key) {
  const rows = settingsUi.predefinedFieldsDraft[key];
  for (const item of missingOptions(key, rows)) {
    if (key === "methods") item.profile = profileEnabled({}, item.label);
    rows.push(item);
  }
  settingsUi.predefinedFieldsDirty.add(key);
  renderPredefinedFieldSettingsFromDraft();
}

export function predefinedFieldValue(item) {
  return typeof item === "object" ? item.label : item;
}

function predefinedFieldGroupMarkup(group, items, { open = false } = {}) {
  const groupLabel = translate(group.label);
  const summary = [groupLabel, ...items.map((item) => predefinedFieldValue(item))].join(" ").toLocaleLowerCase();
  return html`
    ${group.section ? html`<h4 class="list-section">${translate(group.section)}</h4>` : ""}
    <details class="predefined-field-group" name="predefined-field-groups" data-predefined-key="${group.key}" data-settings-draft-root="predefinedFieldsDraft" data-category-search="${summary}" ${open ? "open" : ""}>
      <summary class="predefined-field-summary">
        <span>
          <strong>${groupLabel}</strong>
          <small>${items.slice(0, 3).map((item) => predefinedFieldValue(item)).join(", ")}${items.length > 3 ? "..." : ""}</small>
        </span>
        <span class="predefined-field-count">${items.length} ${translate(items.length === 1 ? "item" : "items")}</span>
      </summary>
      <div class="predefined-field-body">
        <input type="search" class="predefined-option-search" aria-label="${translate("Search options")}" placeholder="${translate("Search options")}">
        <div class="predefined-option-actions predefined-option-actions--top">
          <button class="button secondary add-predefined-option" type="button">${translate("Add")}</button>
          <button class="button secondary restore-predefined" type="button" ${missingOptions(group.key, items).length ? "" : "disabled"}>${translate("Restore missing defaults")}</button>
        </div>
        <p class="predefined-option-empty" hidden>${translate("No matching options")}</p>
        <div class="predefined-option-list">
          ${joinHtml(items.map((item, index) => html`
            <div class="predefined-option-row" data-option-index="${index}">
              <input class="predefined-option-delete-select" type="checkbox" aria-label="${translate("Select {name} for deletion").replace("{name}", predefinedFieldValue(item))}" />
              <input class="predefined-option-label" type="text" value="${predefinedFieldValue(item)}" data-settings-bind="${group.key}.${index}.label" aria-label="${translate("{category} option").replace("{category}", groupLabel)}" />
              ${group.key === "methods" ? html`<label class="checkbox-label profile-option"><input type="checkbox" data-settings-bind="methods.${index}.profile" ${item.profile ? "checked" : ""}><span>${translate("Temperature by depth")}</span></label>` : ""}
            </div>
          `), "")}
        </div>
        <div class="predefined-option-actions predefined-option-actions--bottom">
          <button class="button secondary add-predefined-option" type="button">${translate("Add")}</button>
          <div class="predefined-delete-actions">
            <p class="predefined-delete-hint hidden" aria-live="polite"></p>
            <button class="button danger predefined-delete-entries" type="button" aria-label="${translate("Delete entries from {category}").replace("{category}", groupLabel)}" ${items.length ? "" : "disabled"}>${translate("Delete Entries")}</button>
            <button class="button secondary predefined-delete-cancel hidden" type="button">${translate("Cancel")}</button>
          </div>
        </div>
      </div>
    </details>
  `;
}

export function renderPredefinedFieldSettings() {
  if (!els.predefinedFieldSettings) return;
  settingsUi.predefinedFieldsDraft = predefinedFieldsDraftFromState(predefinedFieldGroups, stateLikePredefinedFields());
  settingsUi.predefinedFieldsDirty = new Set();
  const draft = settingsUi.predefinedFieldsDraft;
  for (const items of Object.values(draft)) for (const item of items) sourceLabels.set(item, item.label);
  for (const item of draft.methods) item.profile = profileEnabled(state.settings, item.label);
  setHtml(els.predefinedFieldSettings, joinHtml(predefinedFieldGroups.map((group) => (
    predefinedFieldGroupMarkup(group, draft[group.key] || [])
  )), ""));
  filterPredefinedFieldSettings();
}

function stateLikePredefinedFields() {
  return Object.fromEntries(predefinedFieldGroups.map((group) => [group.key, predefinedFieldItems(group)]));
}

export function updatePredefinedFieldCount(group) {
  if (!group) return;
  const count = group.querySelectorAll(".predefined-option-row").length;
  const label = group.querySelector(".predefined-field-count");
  if (label) label.textContent = `${count} ${translate(count === 1 ? "item" : "items")}`;
}

export function syncPredefinedFieldSummary(group) {
  if (!group) return;
  const label = group.querySelector(".predefined-field-summary strong")?.textContent || "";
  const key = group.dataset.predefinedKey;
  const items = [...group.querySelectorAll(".predefined-option-label")].map((input, index) => ({
    label: input.value.trim(), value: settingsUi.predefinedFieldsDraft[key][index]?.value
  }));
  const values = items.map(item => item.label).filter(Boolean);
  const preview = group.querySelector(".predefined-field-summary small");
  if (preview) preview.textContent = `${values.slice(0, 3).map(translate).join(", ")}${values.length > 3 ? "..." : ""}`;
  group.setAttribute("data-category-search", [label, ...values].join(" ").toLocaleLowerCase());
  group.querySelector(".restore-predefined").disabled = !missingOptions(key, items).length;
}

export function filterPredefinedFieldSettings(query = activeCategoryQuery) {
  activeCategoryQuery = String(query).trim().toLocaleLowerCase();
  const groups = [...(els.predefinedFieldSettings?.querySelectorAll(".predefined-field-group") || [])];
  let visibleCount = 0;
  groups.forEach((group) => {
    const matches = !activeCategoryQuery || (group.getAttribute("data-category-search") || "").includes(activeCategoryQuery);
    group.hidden = !matches;
    if (matches) visibleCount += 1;
  });
  for (const title of els.predefinedFieldSettings.querySelectorAll(".list-section")) {
    title.hidden = true;
    for (let item = title.nextElementSibling; item?.matches("details"); item = item.nextElementSibling) {
      if (!item.hidden) title.hidden = false;
    }
  }
  const emptyState = document.querySelector("#categorySearchEmpty");
  if (emptyState) emptyState.hidden = !activeCategoryQuery || visibleCount > 0;
}

export async function savePredefinedFieldSettings(options = {}) {
  const dirty = settingsUi.predefinedFieldsDirty;
  const groups = predefinedFieldGroups.filter(group => dirty?.has(group.key));
  if (!groups.length) return;
  const rows = { ...settingsUi.predefinedFieldsDraft };
  // An unfinished Add row is not a saved option. Still validate cleared existing rows.
  for (const { key } of groups) {
    rows[key] = rows[key].filter(row => sourceLabels.has(row) || row.label.trim());
  }
  const fields = predefinedFieldsFromDraft(groups, rows);
  const sources = Object.fromEntries(Object.keys(fields).map(key => [key, rows[key].map(row => sourceLabels.get(row))]));
  const profiles = rows.methods.map(row => Boolean(row.profile));
  const status = document.querySelector("#logbookFieldSettingsStatus");
  dirty.clear();
  try {
    await runSettingsSave(
      async () => {
        await replacePredefinedFields(fields, sources, profiles);
        for (const [key, values] of Object.entries(fields)) {
          values.forEach((value, index) => {
            const row = rows[key][index];
            if (!row) return;
            sourceLabels.set(row, value.label ?? value);
            if (value.value) row.value = value.value;
          });
        }
        renderAll();
        if (options.rerender !== false) renderSettings();
        else renderLogbookFieldSettings();
        status.textContent = translate("Saved");
      },
      "The predefined fields could not be saved.",
      options
    );
  } catch (error) {
    for (const group of groups) dirty.add(group.key);
    status.textContent = translate(error.message || "The predefined fields could not be saved.");
  }
}

export function addPredefinedOption(groupKey) {
  const group = predefinedFieldGroups.find((item) => item.key === groupKey);
  if (!group) return;
  if (!settingsUi.predefinedFieldsDraft) settingsUi.predefinedFieldsDraft = predefinedFieldsDraftFromState(predefinedFieldGroups, stateLikePredefinedFields());
  if (!settingsUi.predefinedFieldsDirty) settingsUi.predefinedFieldsDirty = new Set();
  settingsUi.predefinedFieldsDirty.add(group.key);
  if (!Array.isArray(settingsUi.predefinedFieldsDraft[group.key])) settingsUi.predefinedFieldsDraft[group.key] = [];
  settingsUi.predefinedFieldsDraft[group.key].push(group.choice ? { value: "", label: "" } : { label: "" });
  renderPredefinedFieldSettingsFromDraft();
}

export function removePredefinedOption(groupKey, index) {
  removePredefinedOptions(groupKey, [index]);
}

export function removePredefinedOptions(groupKey, indices) {
  if (!settingsUi.predefinedFieldsDraft) settingsUi.predefinedFieldsDraft = predefinedFieldsDraftFromState(predefinedFieldGroups, stateLikePredefinedFields());
  if (!settingsUi.predefinedFieldsDirty) settingsUi.predefinedFieldsDirty = new Set();
  const rows = settingsUi.predefinedFieldsDraft[groupKey];
  if (!Array.isArray(rows)) return;
  const selected = new Set(indices.map(Number).filter((index) => Number.isInteger(index) && index >= 0 && index < rows.length));
  if (!selected.size) return;
  settingsUi.predefinedFieldsDirty.add(groupKey);
  settingsUi.predefinedFieldsDraft[groupKey] = rows.filter((_, index) => !selected.has(index));
  renderPredefinedFieldSettingsFromDraft();
}

export function syncPredefinedDeleteControls(group) {
  if (!group) return;
  const deleteMode = group.classList.contains("is-delete-mode");
  const selectedCount = group.querySelectorAll(".predefined-option-delete-select:checked").length;
  const rowCount = group.querySelectorAll(".predefined-option-row").length;
  group.querySelectorAll(".predefined-option-label").forEach((input) => { input.disabled = deleteMode; });
  group.querySelectorAll(".add-predefined-option").forEach((button) => { button.disabled = deleteMode; });
  group.querySelector(".restore-predefined").hidden = deleteMode;
  const deleteButton = group.querySelector(".predefined-delete-entries");
  if (deleteButton) {
    deleteButton.disabled = deleteMode ? selectedCount === 0 : rowCount === 0;
    const category = group.querySelector(".predefined-field-summary strong")?.textContent || translate("category");
    deleteButton.setAttribute("aria-label", deleteMode
      ? translate("Delete selected entries from {category}").replace("{category}", category)
      : translate("Select entries to delete from {category}").replace("{category}", category));
  }
  group.querySelector(".predefined-delete-cancel")?.classList.toggle("hidden", !deleteMode);
  const hint = group.querySelector(".predefined-delete-hint");
  if (hint) {
    hint.textContent = deleteMode
      ? (selectedCount ? translate("{count} selected").replace("{count}", String(selectedCount)) : translate("Select entries to delete"))
      : "";
    hint.classList.toggle("hidden", !deleteMode);
  }
}

export function handlePredefinedEntryDeleteClick(group) {
  if (!group) return false;
  if (!group.classList.contains("is-delete-mode")) {
    group.classList.add("is-delete-mode");
    syncPredefinedDeleteControls(group);
    group.querySelector(".predefined-option-delete-select")?.focus();
    return false;
  }

  const selectedRows = [...group.querySelectorAll(".predefined-option-delete-select:checked")];
  if (!selectedRows.length) return false;
  const groupLabel = group.querySelector(".predefined-field-summary strong")?.textContent?.trim() || "category";
  const count = selectedRows.length;
  const entryLabel = count === 1 ? "entry" : "entries";
  const confirmMessage = translate("Delete {count} selected {category} {entries}?")
    .replace("{count}", String(count))
    .replace("{category}", translate(groupLabel).toLocaleLowerCase())
    .replace("{entries}", translate(entryLabel));
  if (!window.confirm(confirmMessage)) return false;

  const indices = selectedRows.map((input) => Number(input.closest(".predefined-option-row")?.dataset.optionIndex));
  removePredefinedOptions(group.dataset.predefinedKey || "", indices);
  return true;
}

export function cancelPredefinedEntryDeletion(group) {
  if (!group) return;
  group.classList.remove("is-delete-mode");
  group.querySelectorAll(".predefined-option-delete-select").forEach((input) => { input.checked = false; });
  syncPredefinedDeleteControls(group);
}

function renderPredefinedFieldSettingsFromDraft() {
  const draft = settingsUi.predefinedFieldsDraft;
  settingsUi.predefinedFieldsDraft = draft;
  if (!els.predefinedFieldSettings || !draft) return;
  const openGroups = new Set([...els.predefinedFieldSettings.querySelectorAll(".predefined-field-group[open]")]
    .map((group) => group.dataset.predefinedKey));
  setHtml(els.predefinedFieldSettings, joinHtml(predefinedFieldGroups.map((group) => (
    predefinedFieldGroupMarkup(group, draft[group.key] || [], { open: openGroups.has(group.key) })
  )), ""));
  filterPredefinedFieldSettings();
}

export function renderChopRangeSettings() {
  if (!els.chopRangeRows) return;
  if (!settingsUi.chopRangesDraft) settingsUi.chopRangesDraft = chopRangesDraftFromState(currentChopRanges());
  const ranges = settingsUi.chopRangesEditing ? settingsUi.chopRangesDraft : currentChopRanges();
  if (els.editChopRangesButton) {
    els.editChopRangesButton.textContent = translate(settingsUi.chopRangesEditing ? "Done Editing" : "Edit Chop Ranges");
  }
  els.cancelChopRangesButton?.classList.toggle("hidden", !settingsUi.chopRangesEditing);
  if (!settingsUi.chopRangesEditing) {
    const lastBoundedRange = [...ranges].reverse().find((range) => range.maxFeet !== null);
    const overflowText = lastBoundedRange
      ? translate("Over {height} ft").replace("{height}", trimNumber(lastBoundedRange.maxFeet))
      : translate("Above previous range");
    setHtml(els.chopRangeRows, html`
      <div class="chop-range-list" role="list" aria-label="${translate("Chop Ranges")}">
        ${joinHtml(ranges.map((range, index) => html`
          <div class="chop-range-display-row${range.maxFeet === null ? " chop-range-display-row--open" : ""}" role="listitem">
            <span class="chop-range-display-index" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span>
            <strong>${range.label}</strong>
            <span class="chop-range-display-limit">${range.maxFeet === null ? overflowText : translate("Up to {height} ft").replace("{height}", trimNumber(range.maxFeet))}</span>
          </div>
        `), "")}
      </div>
    `);
    return;
  }
  setHtml(els.chopRangeRows, html`
    <table class="chop-range-editor" data-settings-draft-root="chopRangesDraft">
      <thead>
        <tr>
          <th>${translate("Condition")}</th>
          <th>${translate("Max wave height")}</th>
        </tr>
      </thead>
      <tbody>
        ${joinHtml(ranges.map((range, index) => html`
          <tr class="chop-range-row" data-range-index="${index}">
            <td>
              <input class="chop-range-label" type="text" value="${range.label}" data-settings-bind="${index}.label" aria-label="${translate("Chop condition label")}" />
            </td>
            <td>
              ${range.maxFeet === null
                ? html`<span class="range-overflow-label">${translate("Above previous range")}</span>`
                : html`<div class="unit-input"><input class="chop-range-max" type="number" min="0" step="0.1" value="${range.maxFeet}" data-settings-bind="${index}.maxFeet" aria-label="${translate("Maximum wave height in feet")}" /><span>ft</span></div>`}
            </td>
          </tr>
        `), "")}
      </tbody>
    </table>
  `);
}

export async function toggleChopRangeEditing() {
  if (settingsUi.chopRangesEditing) {
    await saveChopRanges();
    settingsUi.chopRangesEditing = false;
    settingsUi.chopRangesEditSnapshot = null;
    renderChopRangeSettings();
    return;
  }
  settingsUi.chopRangesEditSnapshot = currentChopRanges();
  settingsUi.chopRangesDraft = chopRangesDraftFromState(settingsUi.chopRangesEditSnapshot);
  settingsUi.chopRangesEditing = true;
  renderChopRangeSettings();
}

export async function cancelChopRangeEditing() {
  cancelSettingsAutosave();
  settingsUi.chopRangesEditing = false;
  settingsUi.chopRangesDraft = chopRangesDraftFromState(settingsUi.chopRangesEditSnapshot || currentChopRanges());
  settingsUi.chopRangesEditSnapshot = null;
  renderChopRangeSettings();
}

export async function saveChopRanges(options = {}) {
  const current = currentChopRanges();
  let ranges;
  try {
    ranges = chopRangesFromDraft(settingsUi.chopRangesDraft || chopRangesDraftFromState(current), current);
  } catch (error) {
    alert(translate(error.message || "Check the chop ranges before saving."));
    return;
  }
  try {
    await runSettingsSave(
      async () => {
        await updateSettings((settings) => {
          settings.chopRanges = ranges;
        });
        if (options.rerender !== false) {
          settingsUi.chopRangesEditing = false;
          settingsUi.chopRangesDraft = chopRangesDraftFromState(ranges);
          settingsUi.chopRangesEditSnapshot = null;
          renderSettings();
        }
        renderTrips();
      },
      "The chop ranges could not be saved.",
      options
    );
  } catch (error) {
  }
}
