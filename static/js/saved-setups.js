import { html, insertHtml, joinHtml, setHtml } from "./html.js";
import { customInputs } from "./logbook-field-inputs.js";
import { createId } from "./app-defaults.js";
import { state, ui } from "./app-state.js";
import { currentSavedSetups } from "./app-normalization.js";
import { updateSettings } from "./actions.js";
import { els } from "./app-elements.js";
import { revealSettingsCard, runSettingsSave, scheduleSettingsAutosave, cancelSettingsAutosave, setSettingsSaveStatus, settingsUi } from "./settings-core.js";
import { getValue, syncTripFormChrome } from "./trip-editor.js";
import { addTripGearRow, hasPopulatedTripSetup, populateCatchRodSelects, populateSetupLineSelects, updateAllRowSummaries } from "./trip-rows.js";
import { handleSettingsDraftControlEvent, reindexSetupRows, replaceTripRows } from "./draft-binding.js";
import { comboName } from "./gear-core.js";
import { gearSelectOptions, tripRodIsAvailable } from "./gear-pickers.js";
import { renderLiveTrollingSpread } from "./trolling-spread.js";
import { isTrollingTrip } from "./form-utils.js";
import { preferencesDraftFromSettings, savedSetupFromDraft } from "./settings-draft.js";
import { translate } from "./language.js";


export let activeSavedSetupEditorId = "";
export let savedSetupDraft = null;
let openMethodKey = "";

function savedSetupMethodKey(method) {
  return String(method || "").trim().toLowerCase();
}

export function savedSetupMethods() {
  const methods = [];
  const seen = new Set();
  const addMethod = (method) => {
    const text = String(method || "").trim();
    const key = text.toLowerCase();
    if (!text || key === "trolling" || seen.has(key)) return;
    seen.add(key);
    methods.push(text);
  };
  (state.methods || []).forEach(addMethod);
  currentSavedSetups().forEach((setup) => addMethod(setup.method));
  return methods;
}

export function savedSetupsForMethod(method, setups = state.settings?.savedSetups) {
  const methodKey = String(method || "").trim().toLowerCase();
  return currentSavedSetups(setups).filter((setup) => savedSetupMethodKey(setup.method) === methodKey);
}

export function savedSetupDefaultId(method, defaults = state.settings?.defaultSavedSetupIds) {
  const methodKey = String(method || "").trim().toLowerCase();
  const entry = Object.entries(defaults && typeof defaults === "object" ? defaults : {})
    .find(([key]) => String(key || "").trim().toLowerCase() === methodKey);
  return String(entry?.[1] || "");
}

function rodLabel(comboId) {
  return comboName(comboId) || translate(comboId ? "Rod / reel combo" : "Select rod / reel combo");
}

function setupSummary(rows, editingMethod) {
  const count = `${rows.length} ${translate(rows.length === 1 ? "Rod" : "Rods").toLocaleLowerCase()}`;
  if (editingMethod) return `${translate(editingMethod)} · ${count}`;
  return [count, ...rows.map(row => rodLabel(row.comboId))].join(" · ");
}

function rodSummary(row, index) {
  return html`<span class="spread-rod-number">${index + 1}</span>
    <span class="spread-summary-copy"><strong>${rodLabel(row.comboId)}</strong></span>`;
}

export function savedSetupRowMarkup(item = {}, { open = false, sourceIndex = 0, setupIndex = 0, method = "" } = {}) {
  const comboId = String(item.comboId || "");
  const rowPath = `rows.${sourceIndex}.comboId`;
  const bindPath = setupIndex === null ? rowPath : `${setupIndex}.${rowPath}`;
  const comboOptions = gearSelectOptions(state.rodReelCombos, comboId, (combo) => comboName(combo.id) || "Rod / reel combo",
    (combo) => tripRodIsAvailable(combo.rodId, method));
  const fields = html`
      <label>
        <span>${translate("Rod / reel combo")}</span>
        <select class="saved-setup-combo" ${setupIndex === null ? "" : html`data-settings-draft="savedSetupsDraft"`} data-settings-bind="${bindPath}">
          <option value="">${translate("Select rod / reel combo")}</option>
          ${comboOptions}
        </select>
      </label>
      <button class="button danger remove-saved-setup-row" type="button">${translate("Remove rod")}</button>
      ${customInputs("setup", item, { method, draft: setupIndex === null ? "newSavedSetupDraft" : "savedSetupsDraft", path: bindPath.replace(/\.comboId$/, "") })}`;
  if (setupIndex === null) return html`<div class="saved-setup-row" data-source-index="${sourceIndex}">${fields}</div>`;
  return html`<details class="saved-setup-row" data-source-index="${sourceIndex}" name="setup-rods-${setupIndex}"${open ? " open" : ""}>
    <summary>${rodSummary(item, sourceIndex)}</summary>
    <div class="saved-setup-rod-fields">${fields}</div>
  </details>`;
}

export function renderSavedSetupCard(item, { draft = false, index = 0 } = {}) {
  const editing = draft || activeSavedSetupEditorId === item.id;
  const rows = Array.isArray(item.rows) ? item.rows : [];
  return html`
    <article class="saved-setup-card"
      data-saved-setup-id="${item.id}"
      data-saved-setup-index="${index}"
      data-saved-setup-method="${item.method}"
      data-saved-setup-draft="${draft ? "true" : "false"}"
      data-saved-setup-editing="${editing ? "true" : "false"}">
      <button type="button" class="edit-saved-setup" aria-expanded="${String(editing)}">
        <span class="spread-summary-copy">
          <strong>${item.name || translate("New Setup")}</strong>
          <small>${setupSummary(rows, editing && item.method)}</small>
        </span>
        <span class="spread-default-badge"${savedSetupDefaultId(item.method) === item.id ? "" : " hidden"}>${translate("Default")}</span>
      </button>
      ${editing ? html`<div class="saved-setup-card-body">
      <div class="saved-setup-card-header">
        <label class="settings-control saved-setup-name-control">
          <span>${translate("Setup name")}</span>
          <input class="saved-setup-name" type="text" maxlength="60" value="${item.name || ""}" data-settings-draft="savedSetupsDraft" data-settings-bind="${index}.name" />
        </label>
        <div class="saved-setup-card-actions">
          <button class="button secondary finish-saved-setup-edit" type="button">${translate("Done")}</button>
          <button class="button secondary cancel-saved-setup" type="button"${draft ? "" : " hidden"}>${translate("Cancel")}</button>
          <button class="button danger delete-saved-setup" type="button"${draft ? " hidden" : ""}>${translate("Delete")}</button>
        </div>
      </div>
        <div class="form-message hidden" role="alert" data-setup-error></div>
        ${customInputs("savedSetups", item, { method: item.method, draft: "savedSetupsDraft", path: index })}
        <div class="saved-setup-card-section-heading">
          <strong>${translate("Rods")}</strong>
          <button class="button secondary add-saved-setup-row" type="button">+ ${translate("Add Rod")}</button>
        </div>
        <div class="saved-setup-list">
          ${rows.length ? joinHtml(rows.map((row, rowIndex) => savedSetupRowMarkup(row, { open: draft && !rowIndex, sourceIndex: rowIndex, setupIndex: index, method: item.method }))) : html`<p class="saved-setup-empty-rows">${translate("Add at least one rod to save this setup.")}</p>`}
        </div>
        <button class="button secondary add-another-setup-rod" type="button">+ ${translate("Add another rod")}</button>
      </div>` : ""}
    </article>
  `;
}

function methodSummary(setups, defaultId) {
  const count = `${setups.length} ${translate(setups.length === 1 ? "Setup" : "Setups").toLocaleLowerCase()}`;
  const preferred = setups.find(item => item.id === defaultId);
  return preferred ? `${count} · ${translate("Default")}: ${preferred.name}` : count;
}

function defaultOptions(setups, defaultId) {
  return html`<option value="">${translate("No default")}</option>${joinHtml(setups.map(item =>
    html`<option value="${item.id}"${item.id === defaultId ? " selected" : ""}>${item.name}</option>`))}`;
}

export function renderSavedSetupMethodSection(method, setups, methodIndex = 0) {
  const methodSetups = savedSetupsForMethod(method, setups);
  const saved = methodSetups.filter(item => item.id !== savedSetupDraft?.id);
  const defaultId = savedSetupDefaultId(method);
  const expanded = openMethodKey === savedSetupMethodKey(method);
  const contentId = `savedSetupMethodContent${methodIndex}`;
  return html`
    <section class="saved-setup-method-section" data-saved-setup-method-section="${method}">
      <div class="saved-setup-method-header">
        <h4 class="saved-setup-method-heading">
          <button class="saved-setup-method-toggle" type="button" data-saved-setup-method-toggle="${method}" aria-expanded="${String(expanded)}" aria-controls="${contentId}">
            <span class="spread-summary-copy"><strong>${translate(method)}</strong><small>${methodSummary(saved, defaultId)}</small></span>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 6 4.5 4 4.5-4" /></svg>
          </button>
        </h4>
        <button class="button secondary add-saved-setup" type="button" data-saved-setup-new-method="${method}" aria-label="${translate("New Setup")}: ${translate(method)}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg><span>${translate("New Setup")}</span></button>
      </div>
      <div class="saved-setup-list" id="${contentId}" data-saved-setup-list="${method}"${expanded ? "" : " hidden"}>
        ${expanded ? html`<label class="settings-control saved-setup-method-controls"${saved.length ? "" : " hidden"}>
          <span>${translate("Default setup")}</span>
          <select class="saved-setup-default" data-saved-setup-method="${method}">
            ${defaultOptions(saved, defaultId)}
          </select>
        </label>
        ${methodSetups.length
          ? joinHtml(methodSetups.map((setup) => renderSavedSetupCard(setup, { draft: setup === savedSetupDraft, index: setups.findIndex((item) => item.id === setup.id) })))
          : html`<p class="saved-setup-empty-state">${translate("No saved setups for this method yet.")}</p>`}` : ""}
      </div>
    </section>
  `;
}

export function renderSavedSetupSettings() {
  if (!els.savedSetupMethodSections) return;
  const setups = currentSavedSetups();
  const visibleSetups = savedSetupDraft ? [...setups, savedSetupDraft] : setups;
  settingsUi.savedSetupsDraft = structuredClone(visibleSetups);
  if (!settingsUi.preferencesDraft) settingsUi.preferencesDraft = preferencesDraftFromSettings(state.settings || {});
  const methods = savedSetupMethods();
  setHtml(els.savedSetupMethodSections, methods.length
    ? joinHtml(methods.map((method, index) => renderSavedSetupMethodSection(method, visibleSetups, index)))
    : html`<p class="saved-setup-empty-state">${translate("Add a method in the Lists tab under Logbook Fields before creating a saved setup.")}</p>`);
}

function activeCard() {
  return els.savedSetupMethodSections.querySelector('[data-saved-setup-editing="true"]');
}

function hasCombosForMethod(method) {
  return state.rodReelCombos.some(combo => tripRodIsAvailable(combo.rodId, method));
}

export async function addSavedSetup(method) {
  const setupMethod = String(method || "").trim();
  const active = activeCard();
  if (savedSetupDraft && openMethodKey === savedSetupMethodKey(setupMethod)) {
    revealSettingsCard(active, ".saved-setup-name");
    return;
  }
  if (active && !await finishSavedSetupEdit(active)) return;
  if (!hasCombosForMethod(setupMethod)) {
    setSavedSetupSettingsMessage("Create a rod / reel combo for this method in Gear before saving a setup.");
    els.savedSetupSettingsMessage.scrollIntoView({ block: "nearest" });
    return;
  }
  setSavedSetupSettingsMessage("");
  openMethodKey = savedSetupMethodKey(setupMethod);
  savedSetupDraft = { id: createId(), name: "", method: setupMethod, rows: [{ comboId: "" }] };
  activeSavedSetupEditorId = savedSetupDraft.id;
  renderSavedSetupSettings();
  revealSettingsCard(activeCard(), ".saved-setup-name");
}

export function addSavedSetupRowToCard(card) {
  const list = card?.querySelector(".saved-setup-list");
  if (!list || card.dataset.savedSetupEditing !== "true") return;
  const setupIndex = Number(card.dataset.savedSetupIndex);
  const setup = settingsUi.savedSetupsDraft[setupIndex];
  if (!hasCombosForMethod(setup.method)) {
    setSavedSetupSettingsMessage("Create a rod / reel combo for this method in Gear before saving a setup.");
    return;
  }
  const sourceIndex = setup.rows.length;
  setup.rows.push({ comboId: "" });
  card.querySelector(".saved-setup-empty-rows")?.remove();
  const previous = list.querySelector("details[open]");
  if (previous) previous.open = false;
  insertHtml(list, "beforeend", savedSetupRowMarkup({}, { open: true, sourceIndex, setupIndex, method: setup.method }));
  scheduleSavedSetupAutosave(card);
  revealSettingsCard(list.lastElementChild, ".saved-setup-combo");
}

export async function editSavedSetup(setupId) {
  const active = activeCard();
  if (active && !await finishSavedSetupEdit(active)) return;
  if (!currentSavedSetups().some((setup) => setup.id === setupId)) return;
  activeSavedSetupEditorId = setupId;
  renderSavedSetupSettings();
  revealSettingsCard(activeCard(), ".edit-saved-setup");
}

export function collectSavedSetupCard(card) {
  const id = card?.dataset.savedSetupId || createId();
  const existing = currentSavedSetups().find((setup) => setup.id === id);
  const draft = settingsUi.savedSetupsDraft?.[Number(card?.dataset.savedSetupIndex)] || { id, method: card?.dataset.savedSetupMethod || "", rows: [] };
  const next = savedSetupFromDraft({ ...draft, id, method: draft.method || card?.dataset.savedSetupMethod || "" }, existing || {});
  if (existing && JSON.stringify(draft.rows || []) === JSON.stringify(existing.rows || [])) next.rows = existing.rows || [];
  return next;
}

export function setSavedSetupSettingsMessage(message = "") {
  const output = activeCard()?.querySelector("[data-setup-error]") || els.savedSetupSettingsMessage;
  output.textContent = translate(message);
  output.classList.toggle("hidden", !message);
}

function refreshMethod(method) {
  const section = els.savedSetupMethodSections.querySelector(`[data-saved-setup-method-section="${CSS.escape(method)}" i]`);
  const saved = savedSetupsForMethod(method);
  const defaultId = savedSetupDefaultId(method);
  settingsUi.preferencesDraft.defaultSavedSetupIds = { ...state.settings.defaultSavedSetupIds };
  if (!section) return;
  section.querySelector(".saved-setup-method-toggle small").textContent = methodSummary(saved, defaultId);
  const select = section.querySelector(".saved-setup-default");
  if (!select) return;
  select.closest("label").hidden = !saved.length;
  setHtml(select, defaultOptions(saved, defaultId));
  section.querySelectorAll(".saved-setup-card").forEach(card => {
    card.querySelector(".spread-default-badge").hidden = card.dataset.savedSetupId !== defaultId;
  });
}

async function toggleSavedSetupMethodSection(toggle) {
  const method = toggle.dataset.savedSetupMethodToggle;
  const active = activeCard();
  if (active && !await finishSavedSetupEdit(active)) return;
  setSavedSetupSettingsMessage("");
  openMethodKey = openMethodKey === savedSetupMethodKey(method) ? "" : savedSetupMethodKey(method);
  renderSavedSetupSettings();
  const header = els.savedSetupMethodSections.querySelector(`[data-saved-setup-method-toggle="${CSS.escape(method)}"]`);
  header.focus({ preventScroll: true });
  header.scrollIntoView({ block: openMethodKey ? "start" : "nearest" });
}

export async function finishSavedSetupEdit(card) {
  if (savedSetupDraft || card.dataset.savedSetupRevision) {
    cancelSettingsAutosave();
    if (!await saveSavedSetupCard(card, { finishing: true })) return false;
  }
  if (!card.isConnected) return false;
  activeSavedSetupEditorId = "";
  setSavedSetupSettingsMessage("");
  renderSavedSetupSettings();
  els.savedSetupMethodSections.querySelector(`[data-saved-setup-id="${CSS.escape(card.dataset.savedSetupId)}"] .edit-saved-setup`)?.focus({ preventScroll: true });
  return true;
}

export function scheduleSavedSetupAutosave(card, control) {
  if (!card || card.dataset.savedSetupEditing !== "true") return;
  setSavedSetupSettingsMessage("");
  card.dataset.savedSetupRevision = String(Number(card.dataset.savedSetupRevision || 0) + 1);
  const draft = settingsUi.savedSetupsDraft[Number(card.dataset.savedSetupIndex)];
  if (!control || control.matches(".saved-setup-combo")) {
    card.querySelector(".edit-saved-setup small").textContent = setupSummary(draft.rows, draft.method);
    card.querySelectorAll(".saved-setup-row summary").forEach((summary, index) => {
      setHtml(summary, rodSummary(draft.rows[index], index));
    });
  } else if (control.matches(".saved-setup-name")) {
    card.querySelector(".edit-saved-setup strong").textContent = draft.name.trim() || translate("New Setup");
  }
  scheduleSettingsAutosave(async (options = {}) => {
    if (card.isConnected) await saveSavedSetupCard(card, options);
  });
}

function savedSetupValidationError(next, setups, { autosave = false } = {}) {
  if (!next.name) return { message: "Enter a name for this setup before saving.", focusName: true };
  if (!next.rows.length) return { message: "Add at least one rod with a rod / reel combo before saving." };
  if (next.rows.some((row) => !row.comboId)) {
    return {
      message: autosave
        ? "Autosave paused. Choose a combo or remove the empty rod row to continue."
        : "Choose a combo or remove the empty rod row before saving."
    };
  }
  const duplicate = setups.some((setup) => (
    setup.id !== next.id
    && setup.method.toLowerCase() === next.method.toLowerCase()
    && setup.name.toLowerCase() === next.name.toLowerCase()
  ));
  return duplicate ? { message: "Setup names must be unique within each method.", focusName: true } : null;
}

function persistSavedSetup(next, options = {}) {
  return updateSettings((settings) => {
    const setups = settings.savedSetups ?? [];
    const validation = savedSetupValidationError(next, setups, options);
    if (validation) throw new Error(validation.message);
    const index = setups.findIndex((setup) => setup.id === next.id);
    if (index >= 0) setups[index] = next;
    else setups.push(next);
    settings.savedSetups = setups;
  });
}

export async function saveSavedSetupCard(card, options = {}) {
  const revision = card.dataset.savedSetupRevision;
  const next = structuredClone(collectSavedSetupCard(card));
  const validation = savedSetupValidationError(next, currentSavedSetups(), options);
  if (validation) {
    setSettingsSaveStatus(translate("Not saved"), "error");
    setSavedSetupSettingsMessage(validation.message);
    if (options.finishing) {
      const missing = next.rows.findIndex(row => !row.comboId);
      if (validation.focusName) revealSettingsCard(card, ".saved-setup-name");
      else if (missing >= 0) {
        const row = card.querySelectorAll(".saved-setup-row")[missing];
        row.open = true;
        revealSettingsCard(row, ".saved-setup-combo");
      } else revealSettingsCard(card, ".add-saved-setup-row");
    }
    return false;
  }
  setSavedSetupSettingsMessage("");
  const cancel = card.querySelector(".cancel-saved-setup");
  cancel.disabled = true;
  try {
    await runSettingsSave(
      () => persistSavedSetup(next, options),
      "The saved setup could not be saved.",
      options
    );
  } catch (error) {
    cancel.disabled = false;
    setSavedSetupSettingsMessage(error.message || "The saved setup could not be saved.");
    return false;
  }
  if (!card.isConnected) return false;
  if (savedSetupDraft?.id === next.id) {
    savedSetupDraft = null;
    card.dataset.savedSetupDraft = "false";
    cancel.hidden = true;
    card.querySelector(".delete-saved-setup").hidden = false;
  }
  refreshMethod(next.method);
  return revision === card.dataset.savedSetupRevision;
}

export async function deleteSavedSetup(setupId) {
  const setup = currentSavedSetups().find((item) => item.id === setupId);
  if (!setup || !confirm(`${translate("Delete the saved setup")} ${setup.name}?`)) return;
  cancelSettingsAutosave();
  try {
    await runSettingsSave(
      () => updateSettings((settings) => {
        settings.savedSetups = settings.savedSetups.filter(item => item.id !== setupId);
        for (const [method, id] of Object.entries(settings.defaultSavedSetupIds || {})) {
          if (id === setupId) delete settings.defaultSavedSetupIds[method];
        }
      }),
      "The saved setup could not be deleted."
    );
    activeSavedSetupEditorId = "";
    settingsUi.preferencesDraft.defaultSavedSetupIds = { ...state.settings.defaultSavedSetupIds };
    renderSavedSetupSettings();
  } catch {
    setSavedSetupSettingsMessage("The saved setup could not be deleted.");
  }
}

export async function saveDefaultSavedSetupId(method, options = {}) {
  const nextId = settingsUi.preferencesDraft?.defaultSavedSetupIds?.[method] || "";
  const setup = currentSavedSetups().find((item) => (
    item.id === nextId && item.method.toLowerCase() === String(method || "").trim().toLowerCase()
  ));
  if (nextId && !setup) return;
  try {
    await runSettingsSave(
      () => updateSettings(settings => {
        const defaults = settings.defaultSavedSetupIds ||= {};
        for (const key of Object.keys(defaults)) {
          if (savedSetupMethodKey(key) === savedSetupMethodKey(method)) delete defaults[key];
        }
        if (setup) defaults[setup.method] = setup.id;
      }),
      "The default setup could not be saved.",
      options
    );
  } catch {
    setSavedSetupSettingsMessage("The default setup could not be saved.");
  }
  refreshMethod(method);
}

export function savedSetupForCurrentMethod(setupId) {
  const method = getValue("method").trim();
  return currentSavedSetups().find((setup) => (
    setup.id === setupId && setup.method.toLowerCase() === method.toLowerCase()
  )) || null;
}

export function renderSavedSetupPicker() {
  if (!els.savedSetupPickerList) return;
  const method = getValue("method").trim();
  const setups = savedSetupsForMethod(method);
  const renderOption = (setup) => {
    const summary = setupSummary(setup.rows);
    return html`
        <button class="saved-setup-picker-option" type="button" data-pick-saved-setup="${setup.id}">
          <span class="saved-setup-picker-option-copy">
            <strong>${setup.name}</strong>
            <small>${summary}</small>
          </span>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
        </button>
      `;
  };
  setHtml(els.savedSetupPickerList, setups.length
    ? joinHtml(setups.map(renderOption))
    : html`<p class="saved-setup-picker-empty">${method ? `No saved ${method} setups yet.` : "Choose a fishing method on the trip to pick or create a setup."}</p>`);
  const createButton = document.querySelector("#createSavedSetupButton");
  if (createButton) createButton.disabled = !method;
}

export function openSavedSetupPicker() {
  if (isTrollingTrip() || !els.savedSetupPickerDialog) return;
  renderSavedSetupPicker();
  els.savedSetupPickerDialog.showModal();
}

export function applySavedSetup(setupId) {
  const setup = savedSetupForCurrentMethod(setupId);
  if (!setup) return;
  const rows = [...els.tripGearRows.querySelectorAll(".gear-used-row")];
  if (hasPopulatedTripSetup() && !window.confirm(`${translate("Replace the current setup with")} ${setup.name}?`)) return;
  rows.forEach((row) => row.remove());
  replaceTripRows("gearUsed", []);
  setup.rows.forEach((row) => addTripGearRow({
    ...(row.customFieldValues ? { customFieldValues: structuredClone(row.customFieldValues) } : {}),
    comboId: row.comboId,
    lureId: "",
    flasherId: "",
    cheaterLureId: "",
    hasCheater: false,
    hasLeadcore: false,
    distanceBehind: ""
  }));
  populateSetupLineSelects();
  populateCatchRodSelects();
  updateAllRowSummaries();
  renderLiveTrollingSpread();
  els.savedSetupPickerDialog?.close();
  ui.tripFormUserChanged = true;
  syncTripFormChrome();
}

export function applyStartupSavedSetup() {
  const method = getValue("method").trim();
  const methodKey = method.toLowerCase();
  if (ui.activeTripId || !method || methodKey === "trolling" || ui.newTripSavedSetupAppliedMethods.has(methodKey)) return false;
  ui.newTripSavedSetupAppliedMethods.add(methodKey);
  const rows = [...els.tripGearRows.querySelectorAll(".gear-used-row")];
  if (rows.length) return false;
  const setupId = savedSetupDefaultId(method);
  const setup = savedSetupForCurrentMethod(setupId);
  if (!setup) return false;
  setup.rows.forEach((row) => addTripGearRow({
    ...(row.customFieldValues ? { customFieldValues: structuredClone(row.customFieldValues) } : {}),
    comboId: row.comboId,
    lureId: "",
    flasherId: "",
    cheaterLureId: "",
    hasCheater: false,
    hasLeadcore: false,
    distanceBehind: ""
  }));
  return true;
}

function setupCreateSavedSetupDialog() {
  const dialog = document.querySelector("#newSavedSetupDialog");
  if (!dialog) return;
  const form = dialog.querySelector("form");
  const rows = form.querySelector(".saved-setup-list");
  const message = form.querySelector(".form-message");
  const addRod = form.querySelector(".add-saved-setup-row");
  const save = form.querySelector('button[type="submit"]');
  let saving = false;

  function showMessage(text = "") {
    message.textContent = text;
    message.classList.toggle("hidden", !text);
  }

  function renderRows() {
    setHtml(rows, joinHtml(settingsUi.newSavedSetupDraft.rows.map((row, index) => savedSetupRowMarkup(row, {
      sourceIndex: index, setupIndex: null, method: settingsUi.newSavedSetupDraft.method
    }))));
  }

  document.querySelector("#createSavedSetupButton")?.addEventListener("click", () => {
    const method = getValue("method");
    if (!method || isTrollingTrip()) return;
    const hasCombos = hasCombosForMethod(method);
    settingsUi.newSavedSetupDraft = { id: createId(), method, name: "", rows: hasCombos ? [{ comboId: "" }] : [] };
    form.reset();
    form.querySelector("#newSavedSetupMethod").textContent = method;
    form.querySelector('[data-record-scope="savedSetups"]')?.remove();
    const fields = customInputs("savedSetups", settingsUi.newSavedSetupDraft, { method, draft: "newSavedSetupDraft" });
    if (fields) insertHtml(rows, "beforebegin", fields);
    showMessage(hasCombos ? "" : "Create a rod / reel combo for this method in Gear before saving a setup.");
    addRod.disabled = save.disabled = !hasCombos;
    renderRows();
    dialog.showModal();
  });

  form.addEventListener("input", handleSettingsDraftControlEvent);
  form.addEventListener("change", handleSettingsDraftControlEvent);
  form.addEventListener("click", (event) => {
    const draft = settingsUi.newSavedSetupDraft;
    if (event.target.closest(".add-saved-setup-row")) {
      draft.rows.push({ comboId: "" });
      renderRows();
      rows.querySelector(".saved-setup-row:last-child select")?.focus();
    }
    const remove = event.target.closest(".remove-saved-setup-row");
    if (remove) {
      const row = remove.closest(".saved-setup-row");
      draft.rows.splice(Number(row.dataset.sourceIndex), 1);
      renderRows();
      addRod.focus();
    }
  });
  dialog.addEventListener("cancel", (event) => {
    if (saving) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (!dialog.open) settingsUi.newSavedSetupDraft = null;
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving || save.disabled) return;
    const next = savedSetupFromDraft(settingsUi.newSavedSetupDraft);
    const controls = [...form.querySelectorAll("input, select, button")];
    saving = true;
    showMessage();
    controls.forEach((control) => { control.disabled = true; });
    try {
      await persistSavedSetup(next);
      dialog.close();
      renderSavedSetupPicker();
      els.savedSetupPickerList?.querySelector(`[data-pick-saved-setup="${CSS.escape(next.id)}"]`)?.focus();
    } catch (error) {
      showMessage(error.message || "The setup could not be saved.");
    } finally {
      saving = false;
      controls.forEach((control) => { control.disabled = false; });
      if (dialog.open) save.focus();
    }
  });
}

export function setup() {
  setupCreateSavedSetupDialog();
  els.savedSetupMethodSections?.addEventListener("click", (event) => {
    const methodToggle = event.target.closest("[data-saved-setup-method-toggle]");
    if (methodToggle) {
      toggleSavedSetupMethodSection(methodToggle);
      return;
    }
    const card = event.target.closest(".saved-setup-card");
    if (event.target.closest(".edit-saved-setup, .finish-saved-setup-edit")) {
      if (card.dataset.savedSetupEditing === "true") finishSavedSetupEdit(card);
      else editSavedSetup(card.dataset.savedSetupId);
      return;
    }
    if (event.target.closest(".add-saved-setup-row, .add-another-setup-rod")) {
      addSavedSetupRowToCard(card);
      return;
    }
    if (event.target.closest(".remove-saved-setup-row")) {
      const row = event.target.closest(".saved-setup-row");
      settingsUi.savedSetupsDraft?.[Number(card?.dataset.savedSetupIndex)]?.rows?.splice(Number(row?.dataset.sourceIndex), 1);
      row?.remove();
      reindexSetupRows(card, "rows");
      scheduleSavedSetupAutosave(card);
      return;
    }
    if (event.target.closest(".cancel-saved-setup")) {
      cancelSettingsAutosave();
      setSettingsSaveStatus(translate("Autosave on"));
      savedSetupDraft = null;
      activeSavedSetupEditorId = "";
      setSavedSetupSettingsMessage("");
      renderSavedSetupSettings();
      return;
    }
    if (event.target.closest(".delete-saved-setup")) {
      deleteSavedSetup(card.dataset.savedSetupId);
      return;
    }
    if (event.target.closest(".add-saved-setup")) {
      addSavedSetup(event.target.closest("[data-saved-setup-new-method]")?.dataset.savedSetupNewMethod);
      return;
    }
  });

  els.savedSetupPickerList?.addEventListener("click", (event) => {
    const option = event.target.closest("[data-pick-saved-setup]");
    if (option) applySavedSetup(option.dataset.pickSavedSetup);
  });
}
