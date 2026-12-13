import { state } from "./app-state.js";
import { html, joinHtml, setHtml } from "./html.js";
import { translate } from "./language.js";
import { customFieldChoices, customFieldsFor, logbookFieldVisible } from "./logbook-customization.js";

export function renderLogbookFieldInputs(container, scope, record) {
  for (const element of container.querySelectorAll(`[data-logbook-input^="${scope}."]`)) {
    const field = element.dataset.logbookInput.slice(scope.length + 1);
    element.toggleAttribute("data-logbook-hidden", !logbookFieldVisible(state.settings, scope, field));
  }
  const target = container.querySelector(`[data-custom-fields="${scope}"]`);
  if (!target) return;
  const fields = customFieldsFor(state.settings, scope);
  target.hidden = !fields.length;
  setHtml(target, joinHtml(fields.map(([id, field]) => {
    const value = record.customFieldValues?.[id]?.value || "";
    const control = field.kind === "choice" ? html`
      <select data-custom-field="${id}">
        <option value="">${translate("None")}</option>
        ${joinHtml(customFieldChoices(field, value).map(choice => html`<option value="${choice}" ${choice === value ? "selected" : ""}>${choice}</option>`))}
      </select>` : html`<input type="text" data-custom-field="${id}" value="${value}">`;
    return html`<label><span>${field.label}</span>${control}</label>`;
  })));
}
