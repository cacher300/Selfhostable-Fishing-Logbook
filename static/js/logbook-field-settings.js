import { updateLogbook, updateSettings } from "./actions.js";
import { createId } from "./app-defaults.js";
import { state } from "./app-state.js";
import { html, insertHtml, joinHtml, setHtml } from "./html.js";
import { translate } from "./language.js";
import { customRiggingFieldKey, isCustomRiggingFieldKey, riggingFields } from "./rigging-detail-fields.js";
import { defineCustomField, editRiggingOption, riggingLabel, riggingNames, riggingVisible, setRiggingHidden } from "./logbook-customization.js";

const scopes = [["trip", "Trips"], ["setup", "Fishing lines"], ["fish", "Fish records"]];
let activeTab = "custom";
let editor = null;
let saving = false;

const editableRiggingFields = (id, settings) => id ? riggingFields(id, settings) : riggingFields("other");

function row(label, kind, id, visible) {
  return html`
    <div class="logbook-field-setting-row">
      <span>${label}</span>
      <button type="button" class="button secondary" data-customization-edit="${kind}" data-id="${id}"
        aria-label="${translate("Edit")} ${label}">${translate("Edit")}</button>
      <button type="button" class="button secondary" data-customization-toggle="${kind}" data-id="${id}"
        aria-label="${translate(visible ? "Hide" : "Show")} ${label}">${translate(visible ? "Hide" : "Show")}</button>
    </div>`;
}

function riggingDetailMarkup({ key, label }) {
  return html`<div class="logbook-rigging-detail" data-rigging-detail="${key}">
    <label><span>${translate("Field name")}</span>
      <input type="text" value="${label}" required>
    </label>
    ${isCustomRiggingFieldKey(key) ? html`<button type="button" class="button secondary" data-remove-rigging-detail
      aria-label="${translate("Remove detail field")}">${translate("Remove")}</button>` : ""}
  </div>`;
}

function editorMarkup(settings) {
  const { kind, id, scope } = editor;
  const rigging = kind === "rigging";
  const field = rigging ? undefined : settings.customFields?.[id];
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
        ${id ? html`<label><span>${translate("Where this field appears")}</span><select name="scope">
          ${joinHtml(scopes.map(([key, label]) => html`<option value="${key}" ${key === scope ? "selected" : ""}>${translate(label)}</option>`))}
        </select></label>` : ""}
        <label><span>${translate("Input type")}</span><select name="kind">
          <option value="text">${translate("Text")}</option>
          <option value="number" ${field?.kind === "number" ? "selected" : ""}>${translate("Number")}</option>
          <option value="choice" ${field?.kind === "choice" ? "selected" : ""}>${translate("Choice list")}</option>
        </select></label>
        <label data-logbook-choices ${field?.kind === "choice" ? "" : "hidden"}>
          <span>${translate("Choices (one per line)")}</span>
          <textarea name="choices" rows="4">${(field?.choices || []).join("\n")}</textarea>
        </label>`}
      <div class="logbook-field-setting-actions">
        <button type="submit" class="button primary">${translate("Save")}</button>
        <button type="button" class="button secondary" data-customization-cancel>${translate("Cancel")}</button>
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
  const fields = Object.entries(settings.customFields || {});
  setHtml(target, html`
    <div data-logbook-fields-panel="custom">
      ${joinHtml(scopes.map(([scope, title]) => html`<section class="settings-section">
        <div class="logbook-field-setting-actions">
          <h4>${translate(title)}</h4>
          <button type="button" class="button secondary" data-customization-edit="field" data-scope="${scope}" data-id=""
            aria-label="${translate("Add field to {section}").replace("{section}", translate(title))}">${translate("Add field")}</button>
        </div>
        ${editor?.kind === "field" && editor.scope === scope ? editorMarkup(settings) : ""}
        ${joinHtml(fields.filter(([, field]) => field.scope === scope)
          .map(([id, field]) => row(field.label, "field", id, !field.archived)))}
      </section>`))}
    </div>
    <div data-logbook-fields-panel="rigging">
      <section class="settings-section">
        <button type="button" class="button secondary" data-customization-edit="rigging" data-id="">${translate("Add rigging")}</button>
        ${editor?.kind === "rigging" ? editorMarkup(settings) : ""}
        ${joinHtml(riggingNames(state).sort((a, b) => riggingLabel(settings, a).localeCompare(riggingLabel(settings, b)))
          .map(name => row(riggingLabel(settings, name), "rigging", name, riggingVisible(settings, name))))}
      </section>
    </div>`);
  syncTabs();
}

export function bindLogbookFieldSettings() {
  const target = document.querySelector("#logbookFieldSettings");
  const status = document.querySelector("#logbookFieldSettingsStatus");
  if (!target || !status) return;
  document.querySelectorAll("[data-logbook-fields-tab]").forEach(button => button.addEventListener("click", () => {
    activeTab = button.dataset.logbookFieldsTab;
    syncTabs();
  }));
  const save = async (persist, { closeEditor = false } = {}) => {
    if (saving) return;
    saving = true;
    target.inert = true;
    status.textContent = translate("Saving…");
    try {
      await persist();
      if (closeEditor) editor = null;
      saving = false;
      renderLogbookFieldSettings({ force: !editor });
      status.textContent = translate("Saved");
    } catch (error) {
      status.textContent = translate(error.message || "Could not save logbook settings.");
    } finally {
      saving = false;
      target.inert = false;
    }
  };
  target.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || saving) return;
    const { customizationEdit, customizationToggle, id, scope } = button.dataset;
    if (customizationEdit || button.hasAttribute("data-customization-cancel")) {
      editor = customizationEdit ? { kind: customizationEdit, id, scope: scope || state.settings.customFields?.[id]?.scope } : null;
      renderLogbookFieldSettings({ force: true });
      target.querySelector('[name="label"]')?.focus();
    } else if (button.hasAttribute("data-add-rigging-detail")) {
      const details = target.querySelector("[data-rigging-details]");
      insertHtml(details, "beforeend", riggingDetailMarkup({ key: customRiggingFieldKey(createId()), label: "" }));
      details.lastElementChild.querySelector("input")?.focus();
    } else if (button.hasAttribute("data-remove-rigging-detail")) {
      button.closest("[data-rigging-detail]").remove();
      target.querySelector("[data-add-rigging-detail]")?.focus();
    } else if (customizationToggle) {
      void save(() => updateSettings(settings => {
        if (customizationToggle === "rigging") {
          setRiggingHidden(settings, id, riggingVisible(settings, id));
        } else if (settings.customFields?.[id]) {
          const field = settings.customFields[id];
          settings.customFields[id] = { ...field, archived: !field.archived };
        }
      }));
    }
  });
  target.addEventListener("change", event => {
    if (event.target.name === "kind") target.querySelector("[data-logbook-choices]").hidden = event.target.value !== "choice";
  });
  target.addEventListener("submit", event => {
    event.preventDefault();
    if (!editor || saving) return;
    const form = event.target;
    const data = new FormData(form);
    const { kind, id, scope } = editor;
    if (kind === "rigging") {
      const placeholders = new Map(editableRiggingFields(id, state.settings).map(field => [field.key, field.placeholder]));
      const details = [...form.querySelectorAll("[data-rigging-detail]")].map(row => ({
        key: row.dataset.riggingDetail,
        label: row.querySelector("input").value,
        placeholder: placeholders.get(row.dataset.riggingDetail) || ""
      }));
      void save(() => updateLogbook(logbook => editRiggingOption(logbook, id, data.get("label"), details)), { closeEditor: true });
      return;
    }
    const key = id || "field-" + createId();
    void save(() => updateSettings(settings => {
      const field = defineCustomField(settings.customFields?.[key], {
        scope: data.get("scope") || scope, label: data.get("label"), kind: data.get("kind"), choices: data.get("choices")
      });
      if (!field.label) throw new Error("Enter a field name.");
      if (field.kind === "choice" && !field.choices.length) throw new Error("Enter at least one choice.");
      settings.customFields = { ...settings.customFields, [key]: field };
    }), { closeEditor: true });
  });
}
