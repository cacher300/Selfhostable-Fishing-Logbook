import { html, insertHtml, joinHtml, setHtml } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { customInputs } from "./logbook-field-inputs.js";
import { createId, speciesColor, unitOptions } from "./app-defaults.js";
import { state, ui } from "./app-state.js";
import { currentTrollingSpreads, hasFishHawk, optionChoices } from "./app-normalization.js";
import { convertStoredMeasurements, convertUnitValue, normalizeUnits, themePreference, timeFormatPreference, unitPreference, unitSymbol } from "./app-units.js";
import { updateLogbook, updateSettings } from "./actions.js";
import { els } from "./app-elements.js";
import { renderLocationManager } from "./locations.js";
import { marineRequestCache, setWeatherStatus, updateMarineWaveHeightPlaceholder, weatherCardConditionsLabel, weatherRequestCache } from "./location-weather.js";
import { revealSettingsCard, runSettingsSave, scheduleSettingsAutosave, cancelSettingsAutosave, setSettingsSaveStatus, settingsUi } from "./settings-core.js";
import { renderSavedSetupSettings } from "./saved-setups.js";
import { renderChopRangeSettings, renderPredefinedFieldSettings } from "./settings-fields.js";
import { renderFishingAreas } from "./fishing-areas.js";
import { renderAll } from "./dashboard.js";
import { mergePeople } from "./trip-editor.js";
import { comboName } from "./gear-core.js";
import { renderSpreadDiagram, spreadBoatImage, spreadPreview } from "./trolling-spread.js";
import { renderFishMap } from "./maps.js";
import { translate } from "./language.js";
import { renderLogbookFieldSettings } from "./logbook-field-settings.js";
import { renderUnitPresets, setupUnitPresets } from "./unit-presets.js";
import { copy } from "./directory-language.js";
import { refreshTimeDisplays } from "./time-picker.js";
import { openTripSummary } from "./trip-timeline.js";
import { syncFishHawkVisibility, trimNumber } from "./form-utils.js";
import {
  preferencesDraftFromSettings,
  preferencesFromDraft,
  speciesMapColorsDraftFromSettings,
  speciesMapColorsFromDraft,
  trollingBoats,
  trollingDisplayDraftFromSettings,
  trollingSpreadFromDraft,
  unitsDraftFromSettings,
  unitsFromDraft
} from "./settings-draft.js";


export function renderSettings() {
  syncSettingsTabs();
  if (settingsUi.activeSettingsTab === "mcp") void loadMcpSettings();
  renderPreferenceSettings();
  renderSpeciesMapColorSettings();
  renderTrollingSpreadSettings();
  renderSavedSetupSettings();
  renderUnitSettings();
  renderFowCalibrationSettings();
  renderPredefinedFieldSettings();
  renderLogbookFieldSettings();
  syncUnitLabels();
  renderChopRangeSettings();
  renderFishingAreas();
  renderLocationManager();
}

let mcpSettingsRequest = null;
let mcpSettingsSupported = false;

export async function loadMcpSettings() {
  const mcpAllowTripCreation = document.querySelector("#mcpAllowTripCreation");
  const status = document.querySelector("#mcpPermissionStatus");
  const mcpAllowLogbookEdits = document.querySelector("#mcpAllowLogbookEdits");
  const editStatus = document.querySelector("#mcpLogbookEditStatus");
  if (!mcpAllowTripCreation || !status || !mcpAllowLogbookEdits || !editStatus || mcpSettingsRequest) return mcpSettingsRequest;

  mcpAllowTripCreation.disabled = true;
  mcpAllowLogbookEdits.disabled = true;
  status.textContent = translate("Loading MCP settings...");
  editStatus.textContent = translate("Loading MCP settings...");
  mcpSettingsRequest = (async () => {
    const response = await fetch("/api/mcp-settings");
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "MCP settings could not be loaded.");
    mcpSettingsSupported = payload.supported === true;
    mcpAllowTripCreation.checked = mcpSettingsSupported && payload.allowTripCreation === true;
    mcpAllowLogbookEdits.checked = mcpSettingsSupported && payload.allowLogbookEdits === true;
    mcpAllowTripCreation.disabled = !mcpSettingsSupported;
    mcpAllowLogbookEdits.disabled = !mcpSettingsSupported;
    status.textContent = translate(payload.warning || (mcpSettingsSupported
      ? (mcpAllowTripCreation.checked ? "Trip creation is on. Connected AI clients can preview and save trips now." : "Trip creation is off. Connected AI clients cannot preview or save trips.")
      : "MCP requires local Desktop storage."));
    editStatus.textContent = translate(payload.warning || (mcpSettingsSupported
      ? (mcpAllowLogbookEdits.checked ? "Logbook editing is on. Preview changes and ask before applying them." : "Logbook editing is off. Connected AI clients can read records and statistics only.")
      : "MCP requires local Desktop storage."));
  })().catch((error) => {
    mcpAllowTripCreation.checked = false;
    mcpAllowTripCreation.disabled = true;
    status.textContent = translate(error.message || "MCP settings could not be loaded.");
    mcpAllowLogbookEdits.checked = false;
    mcpAllowLogbookEdits.disabled = true;
    editStatus.textContent = translate(error.message || "MCP settings could not be loaded.");
  }).finally(() => {
    mcpSettingsRequest = null;
  });
  return mcpSettingsRequest;
}

async function saveMcpTripCreationPermission(mcpAllowTripCreation) {
  const status = document.querySelector("#mcpPermissionStatus");
  if (!status || !mcpSettingsSupported) return;
  const enabled = mcpAllowTripCreation.checked;
  mcpAllowTripCreation.disabled = true;
  status.textContent = translate("Saving MCP permission...");
  try {
    const response = await protectedFetch("/api/mcp-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allowTripCreation: enabled })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "MCP permission could not be saved.");
    mcpAllowTripCreation.checked = payload.allowTripCreation === true;
    status.textContent = translate(mcpAllowTripCreation.checked
      ? "Trip creation is on. Connected AI clients can preview and save trips now."
      : "Trip creation is off. Connected AI clients cannot preview or save trips.");
  } catch (error) {
    mcpAllowTripCreation.checked = !enabled;
    status.textContent = translate(error.message || "MCP permission could not be saved.");
  } finally {
    mcpAllowTripCreation.disabled = !mcpSettingsSupported;
  }
}

async function saveMcpLogbookEditPermission(mcpAllowLogbookEdits) {
  const status = document.querySelector("#mcpLogbookEditStatus");
  if (!status || !mcpSettingsSupported) return;
  const enabled = mcpAllowLogbookEdits.checked;
  mcpAllowLogbookEdits.disabled = true;
  status.textContent = translate("Saving MCP permission...");
  try {
    const response = await protectedFetch("/api/mcp-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allowLogbookEdits: enabled })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "MCP permission could not be saved.");
    mcpAllowLogbookEdits.checked = payload.allowLogbookEdits === true;
    status.textContent = translate(mcpAllowLogbookEdits.checked
      ? "Logbook editing is on. Preview changes and ask before applying them."
      : "Logbook editing is off. Connected AI clients can read records and statistics only.");
  } catch (error) {
    mcpAllowLogbookEdits.checked = !enabled;
    status.textContent = translate(error.message || "MCP permission could not be saved.");
  } finally {
    mcpAllowLogbookEdits.disabled = !mcpSettingsSupported;
  }
}

async function copyMcpSetupPrompt() {
  const mcpSetupPrompt = document.querySelector("#mcpSetupPrompt");
  const status = document.querySelector("#mcpSetupPromptStatus");
  if (!mcpSetupPrompt || !status) return;
  try {
    await navigator.clipboard.writeText(mcpSetupPrompt.value);
    status.textContent = translate("Setup prompt copied. Paste it into your AI client.");
  } catch {
    mcpSetupPrompt.focus();
    mcpSetupPrompt.select();
    status.textContent = translate("Select and copy the prompt, then paste it into your AI client.");
  }
}

async function copyMcpEndpoint() {
  const mcpHttpEndpoint = document.querySelector("#mcpHttpEndpoint");
  const status = document.querySelector("#mcpEndpointStatus");
  if (!mcpHttpEndpoint || !status || !mcpHttpEndpoint.value) return;
  try {
    await navigator.clipboard.writeText(mcpHttpEndpoint.value);
    status.textContent = translate("Local MCP URL copied.");
  } catch {
    mcpHttpEndpoint.focus();
    mcpHttpEndpoint.select();
    status.textContent = translate("Select and copy the local MCP URL.");
  }
}

function spreadChoice(key, value) {
  return translate(optionChoices(key).find(option => option.value === value)?.label || value || "");
}

function spreadSummary(rows) {
  const counts = new Map();
  for (const row of rows) {
    if (row.side) counts.set(row.side, (counts.get(row.side) || 0) + 1);
  }
  return [
    `${rows.length} ${translate(rows.length === 1 ? "Rod" : "Rods").toLocaleLowerCase()}`,
    ...Array.from(counts, ([side, count]) => `${spreadChoice("setupLineSides", side)} ${count}`)
  ].join(" · ");
}

function rodSummary(row, index) {
  const description = [
    spreadChoice("setupLineSides", row.side),
    spreadChoice("trollingPresentations", row.presentation),
    trollingSpreadUsesDipseyDiverColor(row.presentation) && row.dipseyDiverColor
  ].filter(Boolean).join(" · ");
  return html`<span class="spread-rod-number">${index + 1}</span>
    <span class="spread-summary-copy">
      <strong>${row.comboId && comboName(row.comboId) || translate("Select rod / reel combo")}</strong>
      ${description ? html`<small>${description}</small>` : ""}
    </span>`;
}

export function trollingSpreadRowMarkup(item = {}, { open = false, sourceIndex = 0, spreadIndex = 0 } = {}) {
  const comboId = String(item.comboId || "");
  const side = String(item.side || "");
  const presentation = String(item.presentation || "");
  const dipseyDiverColor = String(item.dipseyDiverColor || "");
  const comboOptions = joinHtml(state.rodReelCombos.map((combo) => (
    html`<option value="${combo.id}" ${combo.id === comboId ? "selected" : ""}>${comboName(combo.id) || "Rod / reel combo"}</option>`
  )), "");
  const choiceOptions = (key, selectedValue, emptyLabel) => (
    html`<option value="">${translate(emptyLabel)}</option>
    ${selectedValue && !optionChoices(key).some(option => option.value === selectedValue) ? html`<option selected value="${selectedValue}">${selectedValue}</option>` : ""}
    ${joinHtml(optionChoices(key).map((option) => (
      html`<option value="${option.value}" ${option.value === selectedValue ? "selected" : ""}>${translate(option.label)}</option>`
    )), "")}`
  );
  return html`
    <details class="trolling-spread-row" data-source-index="${sourceIndex}" name="spread-rods-${spreadIndex}"${open ? " open" : ""}>
      <summary>${rodSummary(item, sourceIndex)}</summary>
      <div class="spread-rod-fields">
      <label>
        <span>${translate("Rod / reel combo")}</span>
        <select class="trolling-spread-combo" data-settings-draft="trollingSpreadsDraft" data-settings-bind="${spreadIndex}.spread.${sourceIndex}.comboId">
          <option value="">${translate("Select rod / reel combo")}</option>
          ${comboOptions}
        </select>
      </label>
      <label>
        <span>${translate("Side")}</span>
        <select class="trolling-spread-side" data-settings-draft="trollingSpreadsDraft" data-settings-bind="${spreadIndex}.spread.${sourceIndex}.side">${choiceOptions("setupLineSides", side, "Select side")}</select>
      </label>
      <label>
        <span>${translate("Presentation")}</span>
        <select class="trolling-spread-presentation" data-settings-draft="trollingSpreadsDraft" data-settings-bind="${spreadIndex}.spread.${sourceIndex}.presentation">${choiceOptions("trollingPresentations", presentation, "Select method")}</select>
      </label>
      <label class="trolling-spread-dipsey-color-field${trollingSpreadUsesDipseyDiverColor(presentation) ? "" : " hidden"}">
        <span>${translate("Dipsey diver color")}</span>
        <input class="trolling-spread-dipsey-color" type="text" value="${dipseyDiverColor}" data-settings-draft="trollingSpreadsDraft" data-settings-bind="${spreadIndex}.spread.${sourceIndex}.dipseyDiverColor" placeholder="${translate("Purple / green")}" />
      </label>
      ${customInputs("setup", item, { method: "Trolling", draft: "trollingSpreadsDraft", path: `${spreadIndex}.spread.${sourceIndex}` })}
      <button class="button danger remove-trolling-spread-row" type="button">${translate("Remove rod")}</button>
      </div>
    </details>
  `;
}

export function trollingSpreadUsesDipseyDiverColor(value) {
  const key = String(value || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  return key === "high-diver" || key === "low-diver";
}

export function syncTrollingSpreadRowFields(row) {
  if (!row) return;
  const card = row.closest(".trolling-spread-card");
  const item = settingsUi.trollingSpreadsDraft[Number(card.dataset.trollingSpreadIndex)].spread[Number(row.dataset.sourceIndex)];
  const supportsColor = trollingSpreadUsesDipseyDiverColor(item.presentation);
  row.querySelector(".trolling-spread-dipsey-color-field")?.classList.toggle("hidden", !supportsColor);
  if (!supportsColor) {
    item.dipseyDiverColor = "";
    const input = row.querySelector(".trolling-spread-dipsey-color");
    if (input) input.value = "";
  }
}

export function trollingSpreadRodsForPreview(spread = []) {
  return (Array.isArray(spread) ? spread : []).map((item, index) => ({
    ...(state.rodReelCombos.find((combo) => combo.id === item.comboId) || {}),
    id: `trolling-spread-${index}`,
    comboId: item.comboId,
    lineSide: item.side,
    trollingMethod: item.presentation,
    lureId: "",
    flasherId: "",
    fishCount: 0,
    lostCount: 0
  }));
}

export function renderTrollingSpreadPreview(card, spread) {
  const canvas = card?.querySelector("[data-trolling-spread-preview]");
  if (!canvas || typeof renderSpreadDiagram !== "function") return;
  setHtml(canvas, renderSpreadDiagram(trollingSpreadRodsForPreview(spread), { labelWithCombo: true, display: settingsUi.trollingDisplayDraft }));
}

const spreadOrientations = { vertical: "Vertical", horizontal: "Horizontal" };

function renderTrollingDisplay() {
  settingsUi.trollingDisplayDraft = { ...trollingDisplayDraftFromSettings(state.settings), showSample: false };
  document.querySelectorAll("[data-spread-display]").forEach(panel => {
    const radio = (field, value) => html`<input type="radio" name="${panel.getAttribute("data-spread-display")}-${field}" value="${value}"
      data-settings-draft="trollingDisplayDraft" data-settings-bind="${field}"/>`;
    setHtml(panel, html`
      <fieldset class="spread-boats">
        <legend>${translate("Boat")}</legend>
        ${Object.entries(trollingBoats).map(([design, name]) => html`
          <label>${spreadBoatImage(design)}<span>${radio("trollingBoatStyle", design)}${translate(name)}</span></label>`)}
      </fieldset>
      <div class="spread-display-options">
        <fieldset class="settings-radio-group">
          <legend>${translate("Spread layout")}</legend>
          ${Object.entries(spreadOrientations).map(([orientation, name]) => html`
            <label>${radio("trollingSpreadOrientation", orientation)} ${translate(name)}</label>`)}
        </fieldset>
        <label class="spread-sample-toggle"><input type="checkbox" data-settings-draft="trollingDisplayDraft"
          data-settings-bind="showSample"/> ${translate("Show 11-rod sample")}</label>
      </div>
      <div class="spread-display-preview"></div>
    `);
  });
  refreshTrollingDisplay();
}

function refreshTrollingDisplay() {
  const display = settingsUi.trollingDisplayDraft;
  if (!display) return;
  const { trollingBoatStyle: boat, trollingSpreadOrientation: layout } = display;
  const preview = spreadPreview(state.settings, display.showSample);
  const summary = document.querySelector("[data-spread-display-summary]");
  if (summary) summary.textContent = `${translate(trollingBoats[boat])} · ${translate(spreadOrientations[layout])}`;
  document.querySelectorAll("[data-spread-display]").forEach(panel => {
    panel.querySelector(`input[value="${boat}"]`).checked = true;
    panel.querySelector(`input[value="${layout}"]`).checked = true;
    panel.querySelector(".spread-sample-toggle").hidden = !preview.hasSaved;
    panel.querySelector(".spread-sample-toggle input").checked = display.showSample;
    setHtml(panel.querySelector(".spread-display-preview"), renderSpreadDiagram(preview.rods, { previewTitle: preview.name, display }));
  });
}

export async function changeTrollingDisplay(field) {
  const draft = settingsUi.trollingDisplayDraft;
  refreshTrollingDisplay();
  if (field !== "trollingBoatStyle" && field !== "trollingSpreadOrientation") return;
  const value = draft[field];
  const card = activeSpreadCard();
  if (card) renderTrollingSpreadPreview(card, collectTrollingSpreadCard(card).spread);
  try {
    await runSettingsSave(
      () => updateSettings(settings => { settings[field] = value; }),
      "The trolling display could not be saved."
    );
  } catch {
    if (draft[field] !== value) return;
    draft[field] = trollingDisplayDraftFromSettings(state.settings)[field];
    refreshTrollingDisplay();
    if (card?.isConnected) renderTrollingSpreadPreview(card, collectTrollingSpreadCard(card).spread);
  }
}

export function renderTrollingSpreadCard(item, { draft = false, index = 0 } = {}) {
  const name = String(item?.name || "");
  const spread = Array.isArray(item?.spread) ? item.spread : [];
  const editing = draft || settingsUi.activeTrollingSpreadEditorId === item.id;
  return html`
    <article class="trolling-spread-card" data-trolling-spread-id="${item.id}" data-trolling-spread-index="${index}" data-trolling-spread-draft="${String(draft)}" data-trolling-spread-editing="${String(editing)}">
      <button type="button" class="edit-trolling-spread" aria-expanded="${String(editing)}">
        <span class="spread-summary-copy"><strong>${name || translate("New Spread")}</strong><small>${spreadSummary(spread)}</small></span>
        <span class="spread-default-badge"${item.id === state.settings.defaultTrollingSpreadId ? "" : " hidden"}>${translate("Default")}</span>
      </button>
      ${editing ? html`<div class="trolling-spread-card-body">
      <div class="trolling-spread-card-header">
        <label class="settings-control trolling-spread-name-control">
          <span>${translate("Spread")}</span>
          <input class="trolling-spread-name" type="text" maxlength="60" value="${name}" data-settings-draft="trollingSpreadsDraft" data-settings-bind="${index}.name" placeholder="${translate("1 Man Spread")}" />
        </label>
        <div class="trolling-spread-card-actions">
          <button class="button secondary finish-trolling-spread-edit" type="button">${translate("Done")}</button>
          <button class="button danger delete-trolling-spread" type="button"${draft ? " hidden" : ""}>${translate("Delete")}</button>
          <button class="button secondary cancel-trolling-spread" type="button"${draft ? "" : " hidden"}>${translate("Cancel")}</button>
        </div>
      </div>
        <div class="form-message hidden" role="alert" data-spread-error></div>
        <div class="trolling-spread-card-section">
          ${customInputs("trollingSpreads", item, { draft: "trollingSpreadsDraft", path: index })}
          <details class="trolling-spread-card-preview">
            <summary class="trolling-spread-preview-heading">${translate("Preview")}</summary>
            <div data-trolling-spread-preview></div>
          </details>
          <div class="trolling-spread-card-section-heading">
            <strong>${translate("Rod positions")}</strong>
            <button class="button secondary add-trolling-spread-row" type="button">+ ${translate("Add Rod")}</button>
          </div>
          <div class="trolling-spread-list">
            ${spread.length ? joinHtml(spread.map((row, rowIndex) => trollingSpreadRowMarkup(row, { open: draft && !rowIndex, sourceIndex: rowIndex, spreadIndex: index }))) : html`<p class="trolling-spread-empty-rows">${translate("Add at least one rod to save this spread.")}</p>`}
          </div>
          <button class="button secondary add-another-spread-rod" type="button">+ ${translate("Add another rod")}</button>
        </div>
      </div>` : ""}
    </article>
  `;
}

function refreshSpreadDefault() {
  refreshTrollingDisplay();
  const spreads = currentTrollingSpreads();
  const defaultId = String(state.settings?.defaultTrollingSpreadId || "");
  if (els.defaultTrollingSpreadId) {
    setHtml(els.defaultTrollingSpreadId, joinHtml([
      html`<option value="">${translate("No Trolling default")}</option>`,
      ...spreads.map((item) => html`<option value="${item.id}">${item.name}</option>`)
    ]));
    els.defaultTrollingSpreadId.value = spreads.some((item) => item.id === defaultId) ? defaultId : "";
    els.defaultTrollingSpreadId.setAttribute("data-settings-draft", "preferencesDraft");
    els.defaultTrollingSpreadId.setAttribute("data-settings-bind", "defaultTrollingSpreadId");
    if (settingsUi.preferencesDraft) settingsUi.preferencesDraft.defaultTrollingSpreadId = defaultId;
  }
  els.defaultTrollingSpreadRows.querySelectorAll(".spread-default-badge").forEach(badge => {
    badge.hidden = badge.closest(".trolling-spread-card").dataset.trollingSpreadId !== defaultId;
  });
}

export function renderTrollingSpreadSettings() {
  if (!els.defaultTrollingSpreadRows) return;
  const spreads = currentTrollingSpreads();
  const visibleSpreads = settingsUi.trollingSpreadDraft ? [...spreads, settingsUi.trollingSpreadDraft] : spreads;
  settingsUi.trollingSpreadsDraft = structuredClone(visibleSpreads);
  refreshSpreadDefault();
  setHtml(els.defaultTrollingSpreadRows, html`
    ${visibleSpreads.length
      ? joinHtml(visibleSpreads.map((item, index) => renderTrollingSpreadCard(item, { draft: item === settingsUi.trollingSpreadDraft, index })))
      : html`<div class="trolling-spread-empty-state">${translate("No saved trolling spreads yet. Add one to make it available from the trip editor.")}</div>`}
  `);
  const active = activeSpreadCard();
  if (active) renderTrollingSpreadPreview(active, visibleSpreads[Number(active.dataset.trollingSpreadIndex)].spread);
}

function activeSpreadCard() {
  return els.defaultTrollingSpreadRows.querySelector('[data-trolling-spread-editing="true"]');
}

function newSpreadRod() {
  const presentations = optionChoices("trollingPresentations");
  const { value: presentation = "" } = presentations.find(item => item.value === "Downrigger") || presentations[0] || {};
  const { value: side = "" } = optionChoices("setupLineSides")[0] || {};
  return { comboId: "", side, presentation, dipseyDiverColor: "" };
}

export async function addTrollingSpread() {
  if (!state.rodReelCombos.length) {
    setTrollingSpreadSettingsMessage("Add a rod/reel combo in Gear before creating a spread.");
    return;
  }
  const active = activeSpreadCard();
  if (settingsUi.trollingSpreadDraft) {
    revealSettingsCard(active, ".trolling-spread-name");
    return;
  }
  if (active && !await finishTrollingSpreadEdit(active)) return;
  settingsUi.trollingSpreadDraft = { id: createId(), name: "", spread: [newSpreadRod()] };
  settingsUi.activeTrollingSpreadEditorId = settingsUi.trollingSpreadDraft.id;
  renderTrollingSpreadSettings();
  revealSettingsCard(activeSpreadCard(), ".trolling-spread-name");
}

export function addTrollingSpreadRowToCard(card) {
  const list = card?.querySelector(".trolling-spread-list");
  if (!list || card.dataset.trollingSpreadEditing !== "true") return;
  const spread = settingsUi.trollingSpreadsDraft?.[Number(card.dataset.trollingSpreadIndex)];
  const rod = newSpreadRod();
  spread.spread.push(rod);
  card.querySelector(".trolling-spread-empty-rows")?.remove();
  const previous = list.querySelector("details[open]");
  if (previous) previous.open = false;
  insertHtml(list, "beforeend", trollingSpreadRowMarkup(rod, { open: true, sourceIndex: spread.spread.length - 1, spreadIndex: Number(card.dataset.trollingSpreadIndex) }));
  refreshTrollingSpreadCardPreview(card);
  scheduleTrollingSpreadAutosave(card);
  revealSettingsCard(list.lastElementChild, ".trolling-spread-combo");
}

export async function editTrollingSpread(spreadId) {
  const active = activeSpreadCard();
  if (active && !await finishTrollingSpreadEdit(active)) return;
  if (!currentTrollingSpreads().some((item) => item.id === spreadId)) return;
  settingsUi.activeTrollingSpreadEditorId = spreadId;
  renderTrollingSpreadSettings();
  revealSettingsCard(activeSpreadCard(), ".edit-trolling-spread");
}

export function collectTrollingSpreadCard(card) {
  const id = card?.dataset.trollingSpreadId || createId();
  const existing = currentTrollingSpreads().find((item) => item.id === id);
  const draft = settingsUi.trollingSpreadsDraft?.[Number(card?.dataset.trollingSpreadIndex)] || { id, spread: [] };
  const next = trollingSpreadFromDraft({ ...draft, id }, existing || {});
  if (existing && JSON.stringify(draft.spread || []) === JSON.stringify(existing.spread || [])) next.spread = existing.spread || [];
  return next;
}

export function setTrollingSpreadSettingsMessage(message = "") {
  const output = activeSpreadCard()?.querySelector("[data-spread-error]") || els.trollingSpreadSettingsMessage;
  output.textContent = translate(message);
  output.classList.toggle("hidden", !message);
}

export async function finishTrollingSpreadEdit(card) {
  if (card.dataset.trollingSpreadDraft === "true" || card.dataset.trollingSpreadRevision) {
    cancelSettingsAutosave();
    if (!await saveTrollingSpreadCard(card, { finishing: true })) return false;
  }
  if (!card.isConnected) return false;
  settingsUi.activeTrollingSpreadEditorId = "";
  setTrollingSpreadSettingsMessage("");
  renderTrollingSpreadSettings();
  els.defaultTrollingSpreadRows.querySelector(`[data-trolling-spread-id="${CSS.escape(card.dataset.trollingSpreadId)}"] button`)?.focus({ preventScroll: true });
  return true;
}

export function scheduleTrollingSpreadAutosave(card) {
  if (!card || card.dataset.trollingSpreadEditing !== "true") return;
  card.dataset.trollingSpreadRevision = String(Number(card.dataset.trollingSpreadRevision || 0) + 1);
  scheduleSettingsAutosave(async (options = {}) => {
    if (card.isConnected) await saveTrollingSpreadCard(card, options);
  });
}

export async function saveTrollingSpreadCard(card, options = {}) {
  const revision = card.dataset.trollingSpreadRevision;
  const next = collectTrollingSpreadCard(card);
  const invalid = (message, control, container = card, showImmediately = false) => {
    setSettingsSaveStatus(translate("Not saved"), "error");
    if (options.finishing || showImmediately) setTrollingSpreadSettingsMessage(message);
    if (options.finishing) {
      if (container.matches("details")) container.open = true;
      revealSettingsCard(container, control);
    }
    return false;
  };
  if (!next.name) return invalid("Enter a name for this spread before saving.", ".trolling-spread-name");
  if (currentTrollingSpreads().some(item => item.id !== next.id && item.name.toLowerCase() === next.name.toLowerCase())) {
    return invalid("Spread names must be unique.", ".trolling-spread-name", card, true);
  }
  if (!next.spread.length) return invalid("Add at least one rod to save this spread.", ".add-trolling-spread-row");
  const blank = next.spread.findIndex(row => !row.comboId);
  if (blank >= 0) return invalid("Choose a combo or remove the empty rod row before saving.", ".trolling-spread-combo", card.querySelectorAll(".trolling-spread-row")[blank]);
  setTrollingSpreadSettingsMessage("");
  const snapshot = structuredClone(next);
  const cancel = card.querySelector(".cancel-trolling-spread");
  cancel.disabled = true;
  try {
    await runSettingsSave(
      () => updateSettings(settings => {
        const spreads = settings.trollingSpreads ||= [];
        const index = spreads.findIndex(item => item.id === snapshot.id);
        if (index >= 0) spreads[index] = snapshot;
        else spreads.push(snapshot);
      }),
      "The trolling spread could not be saved.",
      options
    );
  } catch {
    cancel.disabled = false;
    setTrollingSpreadSettingsMessage("The trolling spread could not be saved.");
    return false;
  }
  if (!card.isConnected) return false;
  // Keep live inputs mounted so autosave never resets the caret or open disclosures.
  if (settingsUi.trollingSpreadDraft?.id === next.id) {
    settingsUi.trollingSpreadDraft = null;
    card.dataset.trollingSpreadDraft = "false";
    cancel.hidden = true;
    card.querySelector(".delete-trolling-spread").hidden = false;
  }
  refreshSpreadDefault();
  return revision === card.dataset.trollingSpreadRevision;
}

export async function deleteTrollingSpread(spreadId) {
  const spread = currentTrollingSpreads().find((item) => item.id === spreadId);
  if (!spread || !confirm(`${translate("Delete the trolling spread")} ${spread.name}?`)) return;
  cancelSettingsAutosave();
  const spreads = currentTrollingSpreads().filter((item) => item.id !== spreadId);
  try {
    await runSettingsSave(
      () => updateSettings((settings) => {
        settings.trollingSpreads = spreads;
        settings.defaultTrollingSpreadId = settings.defaultTrollingSpreadId === spreadId ? "" : settings.defaultTrollingSpreadId || "";
      }),
      "The trolling spread could not be deleted."
    );
    settingsUi.activeTrollingSpreadEditorId = "";
    renderTrollingSpreadSettings();
  } catch {
    setTrollingSpreadSettingsMessage("The trolling spread could not be deleted.");
  }
}

export async function saveDefaultTrollingSpreadId(options = {}) {
  const nextId = (settingsUi.preferencesDraft || preferencesDraftFromSettings(state.settings || {})).defaultTrollingSpreadId || "";
  const validId = !nextId || currentTrollingSpreads().some((item) => item.id === nextId);
  if (!validId) return;
  try {
    await runSettingsSave(
      () => updateSettings((settings) => { settings.defaultTrollingSpreadId = nextId; }),
      "The Trolling default could not be saved.",
      options
    );
  } catch {
    setTrollingSpreadSettingsMessage("The Trolling default could not be saved.");
  }
  refreshSpreadDefault();
}

export function refreshTrollingSpreadCardPreview(card, control) {
  const { name, spread } = collectTrollingSpreadCard(card);
  card.querySelector(".edit-trolling-spread strong").textContent = name || translate("New Spread");
  if (control?.matches(".trolling-spread-name")) return;
  const row = control?.closest(".trolling-spread-row");
  if (row) {
    const index = Number(row.dataset.sourceIndex);
    setHtml(row.querySelector("summary"), rodSummary(spread[index], index));
    if (control.matches(".trolling-spread-dipsey-color")) return;
  } else {
    card.querySelectorAll(".trolling-spread-row summary").forEach((summary, index) => setHtml(summary, rodSummary(spread[index], index)));
  }
  card.querySelector(".edit-trolling-spread small").textContent = spreadSummary(spread);
  renderTrollingSpreadPreview(card, spread);
}

export function cancelTrollingSpreadDraft() {
  cancelSettingsAutosave();
  setSettingsSaveStatus(translate("Autosave on"));
  settingsUi.trollingSpreadDraft = null;
  settingsUi.activeTrollingSpreadEditorId = "";
  setTrollingSpreadSettingsMessage("");
  renderTrollingSpreadSettings();
}

export function renderPreferenceSettings() {
  settingsUi.preferencesDraft = preferencesDraftFromSettings(state.settings || {});
  applyThemePreference();
  renderTrollingDisplay();
  document.querySelectorAll("[data-theme-option]").forEach((input) => {
    input.checked = input.value === themePreference();
    input.setAttribute("data-settings-draft", "preferencesDraft");
    input.setAttribute("data-settings-bind", "theme");
  });
  if (els.timeFormatSelect) {
    els.timeFormatSelect.value = timeFormatPreference();
    els.timeFormatSelect.setAttribute("data-settings-draft", "preferencesDraft");
    els.timeFormatSelect.setAttribute("data-settings-bind", "timeFormat");
  }
  if (els.defaultHomeLakeSelect) {
    const selectedLake = state.settings?.defaultHomeLake || "";
    const availableLakes = ["Superior", "Michigan", "Huron", "Erie", "Ontario"].filter((lake) =>
      lake === selectedLake || (state.locations || []).some((location) =>
        String(location.name || "").trim().toLowerCase() === `lake ${lake.toLowerCase()}`));
    setHtml(els.defaultHomeLakeSelect, html`<option value="">${translate("All lakes")}</option>${joinHtml(availableLakes.map((lake) => html`<option value="${lake}">${translate(`Lake ${lake}`)}</option>`))}`);
    els.defaultHomeLakeSelect.value = selectedLake;
    els.defaultHomeLakeSelect.setAttribute("data-settings-draft", "preferencesDraft");
    els.defaultHomeLakeSelect.setAttribute("data-settings-bind", "defaultHomeLake");
  }
  if (els.fishHawkToggle) {
    els.fishHawkToggle.checked = hasFishHawk();
    els.fishHawkToggle.setAttribute("data-settings-draft", "preferencesDraft");
    els.fishHawkToggle.setAttribute("data-settings-bind", "hasFishHawk");
  }
  renderDefaultPeopleSettings();
  document.querySelectorAll("[data-time-format-option]").forEach((input) => {
    input.checked = input.value === timeFormatPreference();
    input.setAttribute("data-settings-draft", "preferencesDraft");
    input.setAttribute("data-settings-bind", "timeFormat");
  });
}

export function speciesMapSettingNames() {
  const names = [];
  const seen = new Set();
  const add = (value) => {
    const name = String(value || "").trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return;
    seen.add(key);
    names.push(name);
  };
  (state.species || []).forEach(add);
  (state.trips || []).forEach((trip) => {
    (trip.catches || []).forEach((catchItem) => add(catchItem.species));
    (trip.lostFish || []).forEach((fish) => add(fish.possibleSpecies || fish.species));
  });
  Object.keys(state.settings?.speciesMapColors || {}).forEach(add);
  return names;
}

export function renderSpeciesMapColorSettings() {
  if (!els.speciesMapColorRows) return;
  const species = speciesMapSettingNames();
  settingsUi.speciesMapColorsDraft = speciesMapColorsDraftFromSettings(state.settings || {});
  settingsUi.speciesMapColorsDirty = new Set();
  setHtml(els.speciesMapColorRows, species.length
    ? joinHtml(species.map((name) => {
      const color = speciesColor(name);
      return html`
        <div class="map-pin-settings-row">
          <label class="map-pin-settings-color-picker">
            <span class="map-pin-settings-swatch" data-species-map-swatch style="--species-map-color:${color}" aria-hidden="true"></span>
            <input type="color" data-species-map-color="${name}" data-settings-draft="speciesMapColorsDraft" data-settings-bind="${name}" value="${color}" aria-label="${translate("Map pin color for {name}").replace("{name}", name)}" />
          </label>
          <strong class="map-pin-settings-name">${name}</strong>
        </div>
      `;
    }), "")
    : html`<p class="map-pin-settings-empty">${translate("Add species under Categories before assigning map colors.")}</p>`);
}

export function syncSpeciesMapColorPreview(input) {
  if (!input?.matches("[data-species-map-color]")) return;
  const row = input.closest(".map-pin-settings-row");
  const color = input.value;
  row?.querySelector("[data-species-map-swatch]")?.style.setProperty("--species-map-color", color);
}

export function collectSpeciesMapColors() {
  if (settingsUi.speciesMapColorsDirty?.size) {
    const next = { ...(state.settings?.speciesMapColors || {}) };
    settingsUi.speciesMapColorsDirty.forEach((species) => {
      Object.assign(next, speciesMapColorsFromDraft(
        { [species]: settingsUi.speciesMapColorsDraft?.[species] },
        { [species]: next[species] }
      ));
    });
    return next;
  }
  return speciesMapColorsFromDraft(
    settingsUi.speciesMapColorsDraft || speciesMapColorsDraftFromSettings(state.settings || {}),
    state.settings?.speciesMapColors || {}
  );
}

export async function saveSpeciesMapColors(options = {}) {
  const speciesMapColors = collectSpeciesMapColors();
  try {
    await runSettingsSave(
      async () => {
        await updateSettings((settings) => {
          settings.speciesMapColors = speciesMapColors;
        });
        if (options.rerender !== false) renderSpeciesMapColorSettings();
        if (!els.mapPanel?.classList.contains("hidden")) renderFishMap();
      },
      "The species map colors could not be saved.",
      options
    );
  } catch (error) {
    renderSpeciesMapColorSettings();
  }
}

export async function saveFishHawkPreference(options = {}) {
  const nextSetting = (settingsUi.preferencesDraft || preferencesDraftFromSettings(state.settings || {})).hasFishHawk !== false;
  try {
    await runSettingsSave(
      async () => {
        await updateSettings((settings) => {
          settings.hasFishHawk = nextSetting;
        });
        syncFishHawkVisibility();
        const summaryTrip = state.trips.find((trip) => trip.id === ui.activeSummaryTripId);
        if (summaryTrip && els.tripSummaryDialog?.open) openTripSummary(summaryTrip);
      },
      "The Fish Hawk setting could not be saved.",
      options
    );
  } catch (error) {
    renderPreferenceSettings();
    syncFishHawkVisibility();
  }
}

export function renderDefaultPeopleSettings() {
  if (!els.defaultPeopleOptions) return;
  const selectedIds = new Set(Array.isArray(state.settings?.defaultPeople) ? state.settings.defaultPeople : []);
  const people = mergePeople(state.people || []);
  setHtml(els.defaultPeopleOptions, people.length
    ? joinHtml(people.map((person) => html`
        <label>
          <input type="checkbox" value="${person.id}" data-settings-draft="preferencesDraft" data-settings-list="defaultPeople" ${selectedIds.has(person.id) ? "checked" : ""} />
          <span>${person.name}</span>
        </label>
      `), "")
    : html`<span class="default-people-empty">${copy("Add someone in People or on a trip to choose defaults.", "Ajoutez une personne dans Personnes ou dans une sortie pour choisir les participants par défaut.")}</span>`);
}

export async function saveDefaultPeople(options = {}) {
  const availableIds = new Set((state.people || []).map((person) => person.id));
  const preferences = preferencesFromDraft(settingsUi.preferencesDraft || preferencesDraftFromSettings(state.settings || {}), state.settings || {}, availableIds);
  await runSettingsSave(
    () => updateSettings((settings) => { settings.defaultPeople = preferences.defaultPeople; }),
    "The default people could not be saved.",
    options
  );
}

export async function saveDefaultHomeLake(options = {}) {
  const defaultHomeLake = String((settingsUi.preferencesDraft || preferencesDraftFromSettings(state.settings || {})).defaultHomeLake || "");
  await runSettingsSave(
    () => updateSettings((settings) => { settings.defaultHomeLake = defaultHomeLake; }),
    "The default home lake could not be saved.",
    options
  );
}

export function bindSettingsTabs() {
  const list = document.querySelector(".settings-toolbar .settings-tabs");
  const tabs = [...list.querySelectorAll("[data-settings-tab]")];
  const categoryButtons = [...document.querySelectorAll("[data-settings-group-button]")];
  const previous = document.querySelector("#settingsPrevious");
  const next = document.querySelector("#settingsNext");
  const toggle = document.querySelector("#settingsSearchButton");
  const search = document.querySelector("#settingsSearch");
  const empty = document.querySelector("#settingsSearchEmpty");
  let activeGroup = tabs.find(tab => tab.dataset.settingsTab === settingsUi.activeSettingsTab)?.dataset.group
    || categoryButtons[0]?.dataset.settingsGroupButton
    || "";

  function syncCategoryButtons() {
    for (const button of categoryButtons) {
      const active = button.dataset.settingsGroupButton === activeGroup;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  function updateArrows() {
    previous.disabled = list.scrollLeft <= 1;
    next.disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
  }
  previous.addEventListener("click", () => list.scrollBy({ left: -list.clientWidth * .8 }));
  next.addEventListener("click", () => list.scrollBy({ left: list.clientWidth * .8 }));
  list.addEventListener("scroll", updateArrows);
  new ResizeObserver(() => {
    const tab = list.querySelector(".is-active");
    if (tab && list.clientWidth) {
      const left = tab.offsetLeft - list.scrollLeft;
      if (left < 0 || left + tab.offsetWidth > list.clientWidth) list.scrollLeft = tab.offsetLeft;
    }
    updateArrows();
  }).observe(list);

  function select(tab) {
    settingsUi.activeSettingsTab = tab.dataset.settingsTab;
    activeGroup = tab.dataset.group;
    syncCategoryButtons();
    syncSettingsTabs();
    tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (settingsUi.activeSettingsTab === "waterbodies") {
      setTimeout(() => renderFishingAreas({ fitMap: true }), 80);
    }
    if (settingsUi.activeSettingsTab === "mcp") void loadMcpSettings();
  }

  function filterTabs() {
    const query = search.value.trim().toLocaleLowerCase();
    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute("aria-controls"));
      const headings = [...panel.querySelectorAll("h4[data-i18n], h4[data-fr], legend[data-i18n]")].map(node => node.textContent);
      if (["Photos & media", "Data & backups"].includes(tab.dataset.group)) headings.push(panel.textContent);
      const groupVisible = query || tab.dataset.group === activeGroup;
      const queryMatches = !query || [translate(tab.dataset.group), tab.textContent, ...headings]
        .some(text => text.toLocaleLowerCase().includes(query));
      tab.hidden = !groupVisible || !queryMatches;
    }
    const matches = tabs.filter(tab => !tab.hidden);
    empty.hidden = matches.length > 0;
    const active = matches.find(tab => tab.classList.contains("is-active"));
    if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
    else if (matches.length) select(matches[0]);
    updateArrows();
  }

  function closeSearch() {
    search.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    search.value = "";
    filterTabs();
  }

  categoryButtons.forEach(button => button.addEventListener("click", () => {
    activeGroup = button.dataset.settingsGroupButton;
    search.value = "";
    const activeTab = tabs.find(tab => tab.classList.contains("is-active"));
    if (activeTab?.dataset.group !== activeGroup) {
      const firstTab = tabs.find(tab => tab.dataset.group === activeGroup);
      if (firstTab) select(firstTab);
    }
    syncCategoryButtons();
    filterTabs();
  }));

  toggle.addEventListener("click", () => {
    if (!search.hidden) return closeSearch();
    search.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    search.focus();
  });
  search.addEventListener("input", filterTabs);
  search.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      closeSearch();
      toggle.focus();
    } else if (event.key === "Enter" && empty.hidden) {
      closeSearch();
      list.querySelector(".is-active").focus();
    }
  });
  tabs.forEach(tab => tab.addEventListener("click", () => {
    if (!search.hidden) closeSearch();
    select(tab);
  }));
  document.querySelector("#mcpAllowTripCreation")?.addEventListener("change", (event) => {
    void saveMcpTripCreationPermission(event.currentTarget);
  });
  document.querySelector("#mcpAllowLogbookEdits")?.addEventListener("change", (event) => {
    void saveMcpLogbookEditPermission(event.currentTarget);
  });
  document.querySelector("#mcpCopySetupPrompt")?.addEventListener("click", () => {
    void copyMcpSetupPrompt();
  });
  document.querySelector("#mcpCopyEndpoint")?.addEventListener("click", () => {
    void copyMcpEndpoint();
  });
  list.addEventListener("keydown", event => {
    const visible = tabs.filter(tab => !tab.hidden);
    const index = visible.indexOf(event.target);
    if (index < 0) return;
    const target = {
      ArrowLeft: visible.at(index - 1),
      ArrowRight: visible[(index + 1) % visible.length],
      Home: visible[0],
      End: visible.at(-1)
    }[event.key];
    if (!target) return;
    event.preventDefault();
    select(target);
    target.focus();
  });
  syncCategoryButtons();
  filterTabs();
}

export function syncSettingsTabs() {
  const tabs = document.querySelectorAll("[data-settings-tab]");
  const panels = document.querySelectorAll("[data-settings-panel]");
  if (![...tabs].some((tab) => tab.dataset.settingsTab === settingsUi.activeSettingsTab)) settingsUi.activeSettingsTab = "general";
  tabs.forEach((tab) => {
    const active = tab.dataset.settingsTab === settingsUi.activeSettingsTab;
    tab.classList.toggle("is-active", active);
    tab.tabIndex = active ? 0 : -1;
    tab.setAttribute("aria-selected", active ? "true" : "false");
  });
  panels.forEach((panel) => {
    const active = panel.dataset.settingsPanel === settingsUi.activeSettingsTab;
    panel.classList.toggle("is-active", active);
    panel.hidden = !active;
  });
}

export function applyThemePreference(theme = themePreference()) {
  const normalizedTheme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = normalizedTheme;
  document.documentElement.style.colorScheme = normalizedTheme;
}

export async function saveThemePreference(options = {}) {
  const theme = (settingsUi.preferencesDraft || preferencesDraftFromSettings(state.settings || {})).theme === "dark" ? "dark" : "light";
  applyThemePreference(theme);
  try {
    await runSettingsSave(
      () => updateSettings((settings) => { settings.theme = theme; }),
      "The theme could not be saved.",
      options
    );
  } catch (error) {
    applyThemePreference();
    renderPreferenceSettings();
  }
}

export function bindUnitPresets() {
  setupUnitPresets(preset => {
    settingsUi.unitsDraft = { ...settingsUi.unitsDraft, ...preset };
    return saveUnitSettings({ autosave: true });
  });
}

export function renderUnitSettings() {
  if (!els.unitSettingsFields) return;
  settingsUi.unitsDraft = unitsDraftFromSettings(state.settings || {});
  const units = settingsUi.unitsDraft;
  renderUnitPresets(units);
  const rows = [
    ["depth", "Depth"],
    ["distance", "Distance"],
    ["speed", "Speed"],
    ["windSpeed", "Wind"],
    ["pressure", "Pressure"],
    ["airTemperature", "Air Temp"],
    ["waterTemperature", "Water Temp"],
    ["precipitation", "Precipitation"],
    ["waveHeight", "Wave Height"],
    ["fishLength", "Fish Length"],
    ["fishWeight", "Fish Weight"]
  ];
  setHtml(els.unitSettingsFields, joinHtml(rows.map(([key, label]) => html`
    <label class="settings-control">
      <span>${label}</span>
      <select data-unit-setting="${key}" data-settings-draft="unitsDraft" data-settings-bind="${key}">
        ${joinHtml((unitOptions[key] || []).map((option) => html`
          <option value="${option.value}"${units[key] === option.value ? " selected" : ""}>${option.label}</option>
        `), "")}
      </select>
    </label>
  `), ""));
}

export function renderFowCalibrationSettings() {
  if (!els.fowCalibrationFields) return;
  const calibrationUnit = unitPreference("depth") || "ft";
  const lakeCalibrations = state.settings?.bathymetryLakeCalibrationsFeet || {};
  settingsUi.bathymetryLakeCalibrationDisplayDraft = {};
  const ends = [["shallowOffsetFeet", "Shallow"], ["offshoreOffsetFeet", "Offshore"]];
  setHtml(els.fowCalibrationFields, joinHtml(["Erie", "Ontario", "St. Clair", "Huron", "Michigan", "Superior"].flatMap(lake => ends.map(([key, label]) => html`
    <label class="settings-control">
      <span>${lake} - ${translate(label)} (${calibrationUnit})</span>
      <input data-bathymetry-lake-calibration="${lake}" data-bathymetry-calibration-end="${key}" data-settings-draft="bathymetryLakeCalibrationDisplayDraft" data-settings-bind="${lake}.${key}" type="number" step="0.01" value="${bathymetryOffsetDisplayValue(lakeCalibrations[lake]?.[key] ?? 0, calibrationUnit)}" />
    </label>
  `)), ""));
  Object.entries(lakeCalibrations).forEach(([lake, calibration]) => {
    settingsUi.bathymetryLakeCalibrationDisplayDraft[lake] = {
      shallowOffsetFeet: bathymetryOffsetDisplayValue(calibration?.shallowOffsetFeet ?? 0, calibrationUnit),
      offshoreOffsetFeet: bathymetryOffsetDisplayValue(calibration?.offshoreOffsetFeet ?? 0, calibrationUnit)
    };
  });
}

export function bathymetryOffsetDisplayValue(offsetFeet, depthUnit = unitPreference("depth")) {
  const offset = Number(offsetFeet);
  if (!Number.isFinite(offset)) return "0";
  const converted = convertUnitValue(offset, "ft", depthUnit || "ft");
  if (converted === null) return "0";
  return trimNumber(Math.round(converted * 100) / 100);
}

export function bathymetryOffsetFeetFromDisplay(value, depthUnit = unitPreference("depth")) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const converted = convertUnitValue(number, depthUnit || "ft", "ft");
  return converted === null ? 0 : Math.round(converted * 100) / 100;
}

export async function saveUnitSettings(options = {}) {
  const previousUnits = normalizeUnits(state.settings?.units);
  const unitsDraft = settingsUi.unitsDraft || previousUnits;
  const units = unitsFromDraft(unitsDraft, previousUnits);
  const originalCalibrations = state.settings?.bathymetryLakeCalibrationsFeet || {};
  const lakeCalibrations = { ...originalCalibrations };
  const calibrationDisplayDraft = settingsUi.bathymetryLakeCalibrationDisplayDraft || {};
  Object.entries(calibrationDisplayDraft || {}).forEach(([lake, fields]) => {
    Object.entries(fields || {}).forEach(([field, value]) => {
    // The field was rendered in the unit that was active before this save.
    const existing = originalCalibrations[lake] || {};
    const currentDisplayValue = bathymetryOffsetDisplayValue(existing[field] ?? 0, previousUnits.depth);
    if (String(value).trim() === currentDisplayValue) return;
    lakeCalibrations[lake] = {
      ...lakeCalibrations[lake],
      [field]: bathymetryOffsetFeetFromDisplay(value, previousUnits.depth)
    };
    });
  });
  const nextUnits = normalizeUnits(units);
  try {
    await runSettingsSave(
      async () => {
        await updateLogbook((draft) => {
          // A previous edit may have finished while this conversion waited in the save queue.
          convertStoredMeasurements(normalizeUnits(draft.settings?.units), nextUnits, draft);
          draft.settings = {
            ...(draft.settings || {}),
            units: { ...draft.settings?.units, ...nextUnits },
            bathymetryLakeCalibrationsFeet: lakeCalibrations
          };
        });
        weatherRequestCache.clear();
        marineRequestCache.clear();
        renderAll();
        if (options.rerender !== false && !els.settingsPanel?.classList.contains("hidden")) renderSettings();
        syncUnitLabels();
        const summaryTrip = state.trips.find((trip) => trip.id === ui.activeSummaryTripId);
        if (summaryTrip && els.tripSummaryDialog?.open) openTripSummary(summaryTrip);
      },
      "The unit settings could not be saved.",
      options
    );
  } catch (error) {
    renderAll();
    if (options.rerender !== false && !els.settingsPanel?.classList.contains("hidden")) renderSettings();
  }
}

export function unitLabelText(baseText, key) {
  return `${translate(baseText)} (${unitSymbol(key)})`;
}

export function syncUnitLabels(root = document) {
  root.querySelectorAll("[data-unit-label]").forEach((label) => {
    label.textContent = unitLabelText(label.dataset.unitLabelText || label.textContent, label.dataset.unitLabel);
  });
  if (els.waterTemp) els.waterTemp.placeholder = unitPreference("waterTemperature") === "C" ? "8 C" : "47 F";
  if (els.structure) els.structure.placeholder = `40-60 FOW (${unitSymbol("depth")})`;
  if (els.waveHeight) updateMarineWaveHeightPlaceholder(ui.activeTripWeatherData);
  root.querySelectorAll(".catch-length").forEach((input) => {
    input.placeholder = unitPreference("fishLength") === "cm" ? "71 cm" : "28 in";
  });
  root.querySelectorAll(".catch-weight").forEach((input) => {
    input.placeholder = unitPreference("fishWeight") === "kg" ? "4 kg" : "9 lb";
  });
  root.querySelectorAll("#reelMaxDrag").forEach((input) => {
    input.placeholder = unitPreference("fishWeight") === "kg" ? "8 kg" : "18 lb";
  });
  root.querySelectorAll(".catch-water-depth").forEach((input) => {
    input.placeholder = `24 FOW (${unitSymbol("depth")})`;
  });
  root.querySelectorAll(".catch-depth-down").forEach((input) => {
    input.placeholder = `14 ${unitSymbol("depth")}`;
  });
  root.querySelectorAll(".catch-fow").forEach((input) => {
    input.placeholder = `24 FOW (${unitSymbol("depth")})`;
  });
  root.querySelectorAll(".catch-gps-speed, .catch-ball-speed").forEach((input) => {
    input.placeholder = unitPreference("speed") === "mph" ? "2.4 mph" : unitPreference("speed") === "kn" ? "2.1 kn" : "3.9 kph";
  });
  root.querySelectorAll(".catch-ball-temp").forEach((input) => {
    input.placeholder = unitPreference("waterTemperature") === "C" ? "8 C" : "47 F";
  });
  root.querySelectorAll(".catch-ball-depth, .catch-estimated-lure-depth, .catch-estimated-depth").forEach((input) => {
    input.placeholder = `17 ${unitSymbol("depth")}`;
  });
  root.querySelectorAll(".catch-line-behind-board, .catch-line-out").forEach((input) => {
    input.placeholder = `45 ${unitSymbol("depth")}`;
  });
}

export async function saveTimeFormatPreference(options = {}) {
  const nextTimeFormat = (settingsUi.preferencesDraft || preferencesDraftFromSettings(state.settings || {})).timeFormat || "24";
  if (els.timeFormatSelect) els.timeFormatSelect.value = nextTimeFormat === "12" ? "12" : "24";
  const timeFormat = nextTimeFormat === "12" ? "12" : "24";
  try {
    await runSettingsSave(
      async () => {
        await updateSettings((settings) => {
          settings.timeFormat = timeFormat;
        });
        refreshTimeDisplays();
        renderAll();
        syncUnitLabels();
        if (ui.activeTripWeatherData?.daily) setWeatherStatus(weatherCardConditionsLabel());
        const summaryTrip = state.trips.find((trip) => trip.id === ui.activeSummaryTripId);
        if (summaryTrip && els.tripSummaryDialog?.open) openTripSummary(summaryTrip);
      },
      "The time format could not be saved.",
      options
    );
  } catch (error) {
  }
}
