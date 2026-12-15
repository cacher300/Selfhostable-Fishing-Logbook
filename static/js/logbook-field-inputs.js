import { state, ui } from "./app-state.js";
import { optionLabels } from "./app-normalization.js";
import { html, insertHtml, joinHtml, setHtml } from "./html.js";
import { translate } from "./language.js";
import { customFieldChoices, logbookFieldVisible } from "./logbook-customization.js";
import { fieldsFor, gearFieldContext, isGear, recordFieldRows } from "./field-rules.js";

export function customInputs(scope, record, context = {}) {
  const settings = state?.settings || {};
  const { method, methods, gearType } = isGear(scope) ? gearFieldContext(state, scope, record, optionLabels("methods")) : context;
  const fields = fieldsFor(settings, scope, { method, gearType, outcome: context.outcome });
  if (!fields.length && !methods?.length) return "";
  const controls = fields.map(([id, field]) => {
    const value = record.customFieldValues?.[id]?.value ?? "";
    const control = field.kind === "choice" ? html`
      <select data-custom-field="${id}">
        <option value="">${translate("None")}</option>
        ${joinHtml(customFieldChoices(field, value).map(choice => html`<option value="${choice}" ${choice === value ? "selected" : ""}>${choice}</option>`))}
      </select>` : field.kind === "number" ? html`<input type="number" step="any" data-custom-field="${id}" value="${value}">`
        : html`<input type="text" data-custom-field="${id}" value="${value}">`;
    return html`<label><span>${field.label}</span>${control}</label>`;
  });
  return html`<div class="logbook-custom-inputs record-inputs" data-record-scope="${scope}"
      data-record-path="${context.path ?? ""}" data-record-draft="${context.draft || ""}">
    ${methods?.length ? html`<label><span>${translate("Fishing method")}</span><select data-field-method>
      <option value="">${translate("None")}</option>
      ${joinHtml([...new Set([...methods, method].filter(Boolean))].map(name => html`
        <option value="${name}" ${name === method ? "selected" : ""}>${translate(name)}</option>`))}
    </select></label>` : ""}
    ${joinHtml(controls)}
  </div>`;
}

export function savedFields(record) {
  if (!record?.customFieldValues) return "";
  return joinHtml(recordFieldRows(state.settings, record).map(([label, value]) =>
    html`<div class="saved-field"><strong>${label}:</strong> ${value}</div>`));
}

export function renderLogbookFieldInputs(container, scope, record) {
  for (const field of container.querySelectorAll(`[data-logbook-input^="${scope}."]`)) {
    const name = field.dataset.logbookInput.slice(scope.length + 1);
    if (logbookFieldVisible(state?.settings || {}, scope, name)) delete field.dataset.logbookHidden;
    else field.dataset.logbookHidden = "true";
  }
  const target = container.querySelector(`[data-custom-fields="${scope}"]`);
  if (!target || !record) return;
  const content = customInputs(scope, record, {
    method: ui.tripDraft?.method ?? record.method,
    outcome: container.classList.contains("lost-fish-row") ? "missed" : "catch"
  });
  target.hidden = !content;
  setHtml(target, html`${content}`);
}

export function renderGearFields(dialog, scope, record) {
  dialog.querySelector(`[data-record-scope="${scope}"]`)?.remove();
  const content = customInputs(scope, record);
  if (content) insertHtml(dialog.querySelector(".dialog-actions"), "beforebegin", content);
}
