import { updateLogbook, updateSettings } from "./actions.js";
import { createId } from "./app-defaults.js";
import { optionLabels } from "./app-normalization.js";
import { state } from "./app-state.js";
import { html, insertHtml, joinHtml, setHtml } from "./html.js";
import { translate } from "./language.js";
import { customRiggingFieldKey, isCustomRiggingFieldKey, riggingFields, saveRiggingOption } from "./rigging-detail-fields.js";
import { riggingLabel, riggingNames, riggingVisible, setRiggingHidden } from "./logbook-customization.js";
import { allFields, deleteField, fieldGroups, fieldSections, gearLists, isGear, saveField, usesMethods } from "./field-rules.js";

let activeTab = "custom";
let editor = null;
let saving = false;
let query = "";
let riggingQuery = "";
let savedStatusTimer = 0;

const editableRiggingFields = (id, settings) => id ? riggingFields(id, settings) : riggingFields("other");

function fieldRow(label, id, visible, subtitle) {
  return html`
    <div class="logbook-field-setting-row">
      <span>${label}${subtitle ? html`<small>${subtitle}</small>` : ""}</span>
      <button type="button" class="button secondary" data-customization-edit="field" data-id="${id}"
        aria-label="${translate("Edit")} ${label}">${translate("Edit")}</button>
      <button type="button" class="button secondary" data-customization-toggle="field" data-id="${id}"
        aria-label="${translate(visible ? "Hide" : "Show")} ${label}">${translate(visible ? "Hide" : "Show")}</button>
    </div>`;
}

function riggingCatalog(settings) {
  const rigs = riggingNames(state).map(id => ({ id, label: riggingLabel(settings, id) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return html`
    <div class="field-toolbar">
      <input type="search" data-rigging-search value="${riggingQuery}" placeholder="${translate("Search by name or field")}" aria-label="${translate("Search rigging")}">
      <button type="button" class="button primary" data-customization-edit="rigging" data-id="">
        <span aria-hidden="true">+</span>${translate("Add rigging")}
      </button>
    </div>
    <div class="rigging-catalog">
      <div class="rigging-head" aria-hidden="true">
        <span>${translate("Rigging")}</span><span>${translate("Rigging details")}</span>
        <span>${translate("Show")}</span><span>${translate("Edit")}</span>
      </div>
      <ul aria-label="${translate("Rigging")}">
        ${joinHtml(rigs.map(({ id, label }) => {
          const visible = riggingVisible(settings, id);
          const details = riggingFields(id, settings).map(field => translate(field.label)).join(" · ");
          const edit = `${translate("Edit")} ${label}`;
          return html`<li>
            <strong>${label}</strong>
            <span class="rigging-summary">${details}</span>
            <button type="button" class="rigging-switch" role="switch" aria-checked="${String(visible)}"
              aria-label="${translate("Show {name}").replace("{name}", label)}" data-customization-toggle="rigging" data-id="${id}"></button>
            <button type="button" class="rigging-edit" data-customization-edit="rigging" data-id="${id}" aria-label="${edit}" title="${edit}">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 16l-1 5 5-1L21 7a2.8 2.8 0 0 0-4-4Z"/></svg>
            </button>
          </li>`;
        }))}
      </ul>
      <p data-rigging-empty role="status" hidden>${translate("No matching rigging")}</p>
    </div>`;
}

function filterRigging(target) {
  const needle = riggingQuery.trim().toLocaleLowerCase();
  const rows = [...target.querySelectorAll(".rigging-catalog li")];
  for (const item of rows) item.hidden = !item.textContent.toLocaleLowerCase().includes(needle);
  target.querySelector("[data-rigging-empty]").hidden = rows.some(item => !item.hidden);
}

function rulesMarkup(scope, field = {}) {
  const filter = (name, label, all, options, selected) => {
    const visible = values => name === "methods" ? values.filter(value => String(value ?? "").trim()) : values;
    const selectedValues = visible(selected || []);
    const choices = [...new Set([...visible(options || []), ...selectedValues])];
    return html`
      <fieldset class="field-filter">
        <legend>${translate(label)}</legend>
        <label class="checkbox-label"><input type="checkbox" data-limit="${name}" ${selectedValues.length ? "checked" : ""}>
          <span>${translate(all)}</span></label>
        <div class="field-options" ${selectedValues.length ? "" : "hidden"}>
          ${joinHtml(choices.map(value => html`
            <label class="checkbox-label"><input type="checkbox" name="${name}" value="${value}" ${selectedValues.includes(value) ? "checked" : ""}>
              <span>${translate(value)}</span></label>`))}
        </div>
      </fieldset>`;
  };
  const methods = optionLabels("methods").filter(method => scope !== "savedSetups" || method.toLowerCase() !== "trolling");
  return html`
    ${scope === "fish" ? html`<label><span>${translate("Fish records")}</span><select name="outcome">
      <option value="">${translate("Catches & missed fish")}</option>
      <option value="catch" ${field.outcome === "catch" ? "selected" : ""}>${translate("Catches")}</option>
      <option value="missed" ${field.outcome === "missed" ? "selected" : ""}>${translate("Missed fish")}</option>
    </select></label>` : ""}
    ${usesMethods(scope) ? filter("methods", "Fishing methods", "Limit to selected methods", methods, field.methods) : ""}
    ${isGear(scope) ? html`<small>${translate("Choose a method on the gear item. Fly gear defaults to Fly Fishing.")}</small>` : ""}
    ${gearLists[scope] ? filter("gearTypes", "Gear types", "Limit to selected types", optionLabels(gearLists[scope]), field.gearTypes) : ""}`;
}

function inputTypeMarkup(field) {
  return html`<label><span>${translate("Input type")}</span><select name="kind">
    <option value="text">${translate("Text")}</option>
    <option value="number" ${field?.kind === "number" ? "selected" : ""}>${translate("Number")}</option>
    <option value="choice" ${field?.kind === "choice" ? "selected" : ""}>${translate("Choice list")}</option>
  </select></label>
  <label data-logbook-choices ${field?.kind === "choice" ? "" : "hidden"}>
    <span>${translate("Choices (one per line)")}</span>
    <textarea name="choices" rows="4">${(field?.choices || []).join("\n")}</textarea>
  </label>`;
}

function riggingDetailMarkup(field) {
  const { key, label } = field;
  return html`<div class="logbook-rigging-detail" data-rigging-detail="${key}">
    <label><span>${translate("Field name")}</span>
      <input type="text" value="${label}" required>
    </label>
    ${inputTypeMarkup(field)}
    ${isCustomRiggingFieldKey(key) ? html`<button type="button" class="button secondary" data-remove-rigging-detail
      aria-label="${translate("Remove detail field")}">${translate("Remove")}</button>` : ""}
  </div>`;
}

function editorMarkup(settings) {
  const { kind, id, scope } = editor;
  const rigging = kind === "rigging";
  const field = rigging ? undefined : allFields(settings)[id];
  return html`
    <form class="logbook-field-settings-form">
      <label><span>${translate(rigging ? "Rigging name" : "Field name")}</span>
        <input type="text" name="label" value="${rigging ? riggingLabel(settings, id) : field?.label || ""}" required>
      </label>
      ${rigging ? html`<section class="logbook-rigging-details">
        <h4>${translate("Rigging details")}</h4>
        <div class="logbook-rigging-details" data-rigging-details>${joinHtml(editableRiggingFields(id, settings).map(riggingDetailMarkup))}</div>
        <button type="button" class="button secondary" data-add-rigging-detail>${translate("Add detail field")}</button>
      </section>` : html`
        <label><span>${translate("Where this field appears")}</span><select name="scope" aria-label="${translate("Record type")}">
          ${joinHtml(Object.entries(fieldGroups).map(([title, scopes]) => html`<optgroup label="${translate(title)}">
            ${joinHtml(Object.entries(scopes).map(([key, label]) => html`<option value="${key}" ${key === scope ? "selected" : ""}>${translate(label)}</option>`))}
          </optgroup>`))}
        </select></label>
        ${inputTypeMarkup(field)}
        <div class="field-rules">${rulesMarkup(scope, field)}</div>`}
      <div class="logbook-field-setting-actions">
        <button type="submit" class="button primary">${translate("Save")}</button>
        <button type="button" class="button secondary" data-customization-cancel>${translate("Cancel")}</button>
        ${field ? html`<button type="button" class="button danger" data-delete-custom-field>${translate("Delete custom field")}</button>` : ""}
      </div>
    </form>`;
}

function syncTabs() {
  document.querySelectorAll("[data-logbook-fields-tab]").forEach(button => {
    const selected = button.dataset.logbookFieldsTab === activeTab;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  document.querySelectorAll("[data-logbook-fields-panel]").forEach(panel => {
    panel.hidden = panel.dataset.logbookFieldsPanel !== activeTab;
  });
}

export function renderLogbookFieldSettings({ force = false } = {}) {
  const target = document.querySelector("#logbookFieldSettings");
  if (!target || saving || (!force && editor && target.querySelector("form"))) return;
  const settings = state.settings;
  const fields = Object.entries(allFields(settings));
  const scopesWithFields = new Set(fields.map(([, field]) => field.scope));
  const add = (scope, text) => html`<button type="button" class="button secondary" data-customization-edit="field" data-scope="${scope}" data-id=""
    aria-label="${translate("Add field to {section}").replace("{section}", translate(text))}">${translate("Add field")}</button>`;
  setHtml(target, html`
    <div data-logbook-fields-panel="custom">
      <div class="field-toolbar">
        <input type="search" data-field-search value="${query}" placeholder="${translate("Search fields")}" aria-label="${translate("Search fields")}">
        <button type="button" class="button primary" data-customization-edit="field" data-scope="trip" data-id="">${translate("Add custom field")}</button>
      </div>
      ${editor?.kind === "field" ? editorMarkup(settings) : ""}
      <div class="field-catalog">
        ${joinHtml(Object.entries(fieldSections).map(([scope, title]) => {
          const entries = fields.filter(([, field]) => field.scope === scope);
          if (!entries.length) return "";
          return html`<section class="settings-section field-section">
            <div class="logbook-field-setting-actions"><h4>${translate(title)}</h4>${add(scope, title)}</div>
            ${joinHtml(entries.map(([id, field]) => {
              const subtitle = [field.archived && "Hidden", { text: "Text", number: "Number", choice: "Choice list" }[field.kind],
                field.outcome && (field.outcome === "catch" ? "Catches" : "Missed fish"),
                ...(field.methods || (usesMethods(scope) ? ["All methods"] : [])), ...(field.gearTypes || [])].filter(Boolean).map(translate).join(" · ");
              return fieldRow(field.label, id, !field.archived, subtitle);
            }))}
          </section>`;
        }))}
        ${joinHtml(Object.entries(fieldGroups).slice(1).map(([name, sections]) => {
          const shortcuts = Object.entries(sections).filter(([scope]) => !scopesWithFields.has(scope));
          if (!shortcuts.length) return "";
          return html`<section class="settings-section field-section"><h4>${translate(name)}</h4>
            <div class="field-shortcuts">${joinHtml(shortcuts.map(([scope, text]) => html`
              <button type="button" class="button secondary" data-customization-edit="field" data-scope="${scope}" data-id="">${translate(text)}</button>`))}</div>
          </section>`;
        }))}
      </div>
      <p data-fields-empty hidden>${translate("No matching fields")}</p>
    </div>
    <div data-logbook-fields-panel="rigging">
      ${editor?.kind === "rigging" ? editorMarkup(settings) : riggingCatalog(settings)}
    </div>`);
  syncTabs();
  filterFields(target);
  if (riggingQuery && editor?.kind !== "rigging") filterRigging(target);
}

function filterFields(target) {
  const needle = query.trim().toLowerCase();
  const sections = [...target.querySelectorAll(".field-section")];
  for (const section of sections) {
    const rows = [...section.querySelectorAll(".logbook-field-setting-row")];
    const title = section.querySelector("h4").textContent.toLowerCase();
    for (const item of rows) item.hidden = !title.includes(needle) && !item.querySelector("span").textContent.toLowerCase().includes(needle);
    section.hidden = rows.length ? rows.every(item => item.hidden) : !section.textContent.toLowerCase().includes(needle);
  }
  target.querySelector("[data-fields-empty]").hidden = sections.some(section => !section.hidden);
}

export function bindLogbookFieldSettings() {
  const target = document.querySelector("#logbookFieldSettings");
  const status = document.querySelector("#logbookFieldSettingsStatus");
  if (!target || !status) return;
  document.querySelectorAll("[data-logbook-fields-tab]").forEach(button => button.addEventListener("click", () => {
    activeTab = button.dataset.logbookFieldsTab;
    syncTabs();
  }));
  const save = async (persist, { closeEditor = false, riggingSwitch, focus } = {}) => {
    if (saving) return;
    window.clearTimeout(savedStatusTimer);
    savedStatusTimer = 0;
    saving = true;
    target.inert = true;
    status.textContent = riggingSwitch ? "" : translate("Saving…");
    try {
      await persist();
      if (closeEditor && editor?.kind === "rigging") riggingQuery = "";
      if (closeEditor) editor = null;
      saving = false;
      if (riggingSwitch) {
        riggingSwitch.setAttribute("aria-checked", String(riggingVisible(state.settings, riggingSwitch.dataset.id)));
      } else {
        renderLogbookFieldSettings({ force: !editor });
        status.textContent = translate("Saved");
        savedStatusTimer = window.setTimeout(() => {
          if (status.textContent === translate("Saved")) status.textContent = "";
          savedStatusTimer = 0;
        }, 2200);
      }
    } catch (error) {
      status.textContent = translate(error.message || "Could not save logbook settings.");
    } finally {
      saving = false;
      target.inert = false;
    }
    if (riggingSwitch) riggingSwitch.focus();
    else if (focus) target.querySelector(focus)?.focus();
  };
  target.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || saving) return;
    const { customizationEdit, customizationToggle, id, scope } = button.dataset;
    if (customizationEdit || button.hasAttribute("data-customization-cancel")) {
      const previous = editor;
      editor = customizationEdit ? { kind: customizationEdit, id, scope: scope || allFields(state.settings)[id]?.scope } : null;
      status.textContent = "";
      renderLogbookFieldSettings({ force: true });
      target.querySelector('[name="label"]')?.focus();
      if (!editor && previous?.kind === "rigging") {
        target.querySelector(`[data-customization-edit="rigging"][data-id="${CSS.escape(previous.id)}"]`)?.focus();
      }
    } else if (button.hasAttribute("data-delete-custom-field") && editor?.kind === "field" && editor.id) {
      const fieldId = editor.id;
      if (!window.confirm(translate("Delete custom field?") + "\n\n" + translate("The field will be removed from forms. Saved answers will remain on existing records; unsaved edits will be discarded."))) return;
      void save(() => updateSettings(settings => deleteField(settings, fieldId)), { closeEditor: true });
    } else if (button.hasAttribute("data-add-rigging-detail")) {
      const details = target.querySelector("[data-rigging-details]");
      insertHtml(details, "beforeend", riggingDetailMarkup({ key: customRiggingFieldKey(createId()), label: "" }));
      details.lastElementChild.querySelector("input")?.focus();
    } else if (button.hasAttribute("data-remove-rigging-detail")) {
      button.closest("[data-rigging-detail]").remove();
      target.querySelector("[data-add-rigging-detail]")?.focus();
    } else if (customizationToggle === "rigging") {
      void save(() => updateSettings(settings => setRiggingHidden(settings, id, riggingVisible(settings, id))),
        { riggingSwitch: button });
    } else if (customizationToggle) {
      void save(() => updateSettings(settings => {
        const field = allFields(settings)[id];
        saveField(settings, id, { ...field, archived: !field.archived, choices: (field.choices || []).join("\n") });
      }));
    }
  });
  target.addEventListener("input", event => {
    if (event.target.matches("[data-rigging-search]")) {
      riggingQuery = event.target.value;
      filterRigging(target);
      return;
    }
    if (!event.target.matches("[data-field-search]")) return;
    query = event.target.value;
    filterFields(target);
  });
  target.addEventListener("change", event => {
    if (event.target.name === "kind") {
      const group = event.target.closest("[data-rigging-detail], form");
      group.querySelector("[data-logbook-choices]").hidden = event.target.value !== "choice";
    }
    if (event.target.dataset.limit) event.target.closest("fieldset").querySelector(".field-options").hidden = !event.target.checked;
    if (event.target.name === "scope") {
      const methods = target.querySelector('[data-limit="methods"]')?.checked ? new FormData(event.target.form).getAll("methods") : undefined;
      setHtml(target.querySelector(".field-rules"), rulesMarkup(event.target.value, { methods }));
    }
  });
  target.addEventListener("submit", event => {
    event.preventDefault();
    if (!editor || saving) return;
    const form = event.target;
    const data = new FormData(form);
    const { kind, id } = editor;
    if (kind === "rigging") {
      const placeholders = new Map(editableRiggingFields(id, state.settings).map(field => [field.key, field.placeholder]));
      const details = [...form.querySelectorAll("[data-rigging-detail]")].map(row => ({
        key: row.dataset.riggingDetail,
        label: row.querySelector("input").value,
        kind: row.querySelector('[name="kind"]').value,
        choices: row.querySelector('[name="choices"]').value,
        placeholder: placeholders.get(row.dataset.riggingDetail) || ""
      }));
      const name = data.get("label");
      void save(() => updateLogbook(logbook => saveRiggingOption(logbook, id, name, details)), {
        closeEditor: true, focus: `[data-customization-edit="rigging"][data-id="${CSS.escape(id || name.trim())}"]`
      });
      return;
    }
    const key = id || "field-" + createId();
    const selected = name => form.querySelector(`[data-limit="${name}"]`)?.checked ? data.getAll(name) : undefined;
    const draft = { scope: data.get("scope"), label: data.get("label"), kind: data.get("kind"), choices: data.get("choices"),
      methods: selected("methods"), gearTypes: selected("gearTypes"), outcome: data.get("outcome") };
    query = "";
    void save(() => updateSettings(settings => saveField(settings, key, draft)), { closeEditor: true });
  });
}
