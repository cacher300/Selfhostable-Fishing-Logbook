import { updateLogbook, updateSettings } from "./actions.js";
import { createId } from "./app-defaults.js";
import { state } from "./app-state.js";
import { html, joinHtml, setHtml } from "./html.js";
import { translate } from "./language.js";
import {
  defineCustomField, editRiggingOption, logbookFieldScopes, logbookFieldVisible, optionalLogbookFields,
  riggingLabel, riggingNames, riggingVisible, setRiggingHidden
} from "./logbook-customization.js";

const byLabel = (a, b) => a.localeCompare(b);
const scopeEntries = Object.entries(logbookFieldScopes);
let editor = null;
let saving = false;

function row(label, action, id, visible) {
  return html`
    <div class="logbook-field-setting-row">
      <span>${label}</span>
      <button type="button" class="button secondary" data-customization-edit="${action}" data-id="${id}"
        aria-label="${translate("Edit")} ${label}">${translate("Edit")}</button>
      <button type="button" class="button secondary" data-customization-toggle="${action}" data-id="${id}"
        aria-label="${translate(visible ? "Hide" : "Show")} ${label}">${translate(visible ? "Hide" : "Show")}</button>
    </div>`;
}

function editorMarkup(kind, id, settings) {
  const rigging = kind === "rigging";
  const field = !rigging && settings.customFields?.[id];
  return html`
    <form class="logbook-field-settings-form">
      ${rigging ? "" : html`<label><span>${translate("Record type")}</span><select name="scope">
        ${joinHtml(scopeEntries.map(([key, label]) => html`<option value="${key}" ${key === field?.scope ? "selected" : ""}>${translate(label)}</option>`))}
      </select></label>`}
      <label><span>${translate(rigging ? "Rigging name" : "Field name")}</span>
        <input type="text" name="label" value="${rigging ? riggingLabel(settings, id) : field?.label || ""}" required>
      </label>
      ${rigging ? "" : html`
        <label><span>${translate("Input type")}</span><select name="kind">
          <option value="text">${translate("Text")}</option>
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

export function renderLogbookFieldSettings() {
  const target = document.querySelector("#logbookFieldSettings");
  if (!target || saving) return;
  const settings = state.settings;
  const openGroups = new Set([...target.querySelectorAll("details[open][data-field-group]")].map(group => group.dataset.fieldGroup));
  const customFields = Object.entries(settings.customFields || {});
  const editOrAdd = (kind, label) => html`
    <button type="button" class="button secondary" data-customization-edit="${kind}" data-id="">${translate(label)}</button>
    ${editor?.kind === kind ? editorMarkup(kind, editor.id, settings) : ""}`;
  setHtml(target, html`
    <section class="settings-section">
      <h4>${translate("Custom fields")}</h4>
      ${editOrAdd("field", "Add custom field")}
      ${joinHtml(scopeEntries.map(([scope, title]) => {
        const fields = customFields.filter(([, field]) => field.scope === scope);
        return fields.length ? html`<details open><summary>${translate(title)}</summary>
          ${joinHtml(fields.map(([id, field]) => row(field.label, "field", id, !field.archived)))}
        </details>` : "";
      }))}
    </section>
    <section class="settings-section">
      <h4>${translate("Built-in fields")}</h4>
      ${joinHtml(scopeEntries.map(([scope, title]) => html`<details data-field-group="${scope}" ${openGroups.has(scope) ? "open" : ""}><summary>${translate(title)}</summary>
        <div class="logbook-field-toggles">${joinHtml(Object.entries(optionalLogbookFields[scope]).map(([id, label]) => html`
          <label><input type="checkbox" data-logbook-field="${scope}.${id}" ${logbookFieldVisible(settings, scope, id) ? "checked" : ""}>
            <span>${translate(label)}</span>
          </label>`))}</div>
      </details>`))}
    </section>
    <section class="settings-section">
      <h4>${translate("Rigging options")}</h4>
      ${editOrAdd("rigging", "Add rigging")}
      <details data-field-group="rigging" ${openGroups.has("rigging") ? "open" : ""}><summary>${translate("Manage rigging options")}</summary>
        ${joinHtml(riggingNames(state).sort((a, b) => byLabel(riggingLabel(settings, a), riggingLabel(settings, b)))
          .map(name => row(riggingLabel(settings, name), "rigging", name, riggingVisible(settings, name))))}
      </details>
    </section>`);
}

export function bindLogbookFieldSettings() {
  const target = document.querySelector("#logbookFieldSettings");
  const status = document.querySelector("#logbookFieldSettingsStatus");
  if (!target || !status) return;
  const save = async (persist, { redraw = true, onFailure } = {}) => {
    if (saving) return;
    saving = true;
    target.inert = true;
    status.textContent = translate("Saving…");
    try {
      await persist();
      if (redraw) editor = null;
      saving = false;
      if (redraw) renderLogbookFieldSettings();
      status.textContent = translate("Saved");
    } catch (error) {
      onFailure?.();
      status.textContent = translate(error.message || "Could not save logbook settings.");
    } finally {
      saving = false;
      target.inert = false;
    }
  };
  target.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || saving) return;
    const { customizationEdit, customizationToggle, id } = button.dataset;
    if (customizationEdit || button.hasAttribute("data-customization-cancel")) {
      editor = customizationEdit ? { kind: customizationEdit, id } : null;
      renderLogbookFieldSettings();
      target.querySelector('[name="label"]')?.focus();
    }
    if (!customizationToggle) return;
    void save(() => updateSettings(settings => {
      if (customizationToggle === "rigging") {
        setRiggingHidden(settings, id, riggingVisible(settings, id));
      } else if (settings.customFields?.[id]) {
        const field = settings.customFields[id];
        settings.customFields[id] = { ...field, archived: !field.archived };
      }
    }));
  });
  target.addEventListener("change", event => {
    const input = event.target;
    if (input.name === "kind") {
      target.querySelector("[data-logbook-choices]").hidden = input.value !== "choice";
      return;
    }
    const key = input.dataset.logbookField;
    if (!key) return;
    const hidden = !input.checked;
    void save(() => updateSettings(settings => {
      settings.hiddenLogbookFields = { ...settings.hiddenLogbookFields, [key]: hidden };
    }), { redraw: false, onFailure: () => { input.checked = hidden; } });
  });
  target.addEventListener("submit", event => {
    event.preventDefault();
    if (!editor || saving) return;
    const data = new FormData(event.target);
    const { kind, id } = editor;
    if (kind === "rigging") {
      void save(() => updateLogbook(logbook => editRiggingOption(logbook, id, data.get("label"))));
      return;
    }
    const key = id || "field-" + createId();
    void save(() => updateSettings(settings => {
      const field = defineCustomField(settings.customFields?.[key], {
        scope: data.get("scope"), label: data.get("label"), kind: data.get("kind"), choices: data.get("choices")
      });
      if (!field.label) throw new Error("Enter a field name.");
      if (field.kind === "choice" && !field.choices.length) throw new Error("Enter at least one choice.");
      settings.customFields = { ...settings.customFields, [key]: field };
    }));
  });
}
