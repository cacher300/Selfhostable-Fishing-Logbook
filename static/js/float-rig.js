import { html, joinHtml, setHtml } from "./html.js";
import { translate } from "./language.js";

export const FLOAT_METHOD = "Float Fishing";

const fields = [
  { key: "mount", label: "Float mounting", choices: ["Fixed", "Slip"] },
  { key: "ratingGrams", label: "Float rating (g)", decimal: true },
  { key: "floatToHook", label: "Float to hook (ft)", decimal: true },
  { key: "shotPattern", label: "Shot pattern", choices: ["Evenly spaced", "Tapered", "Bulk", "Bulk with droppers", "Unweighted", "Other"] },
  { key: "leaderLength", label: "Leader length (ft)", decimal: true },
  { key: "hookSize", label: "Hook size" },
  { key: "current", label: "River current", choices: ["Slow", "Moderate", "Fast"] }
];

export function isFloatFishing(method) {
  return /^(float fishing|cent(?:er|re)pin(?:ning)?(?: fishing)?)$/i.test(String(method ?? "").trim());
}

export function normalizeFloatRig(rig) {
  const entries = fields.flatMap(({ key }) => {
    const value = String(rig?.[key] ?? "").trim();
    return value ? [[key, value]] : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export function floatRigError(rig) {
  for (const { key, label, decimal } of fields) {
    const value = String(rig?.[key] ?? "").trim();
    if (decimal && value && (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value)) || Number(value) <= 0)) {
      return { key, message: translate("{label} must be a positive number or blank.").replace("{label}", translate(label)) };
    }
  }
}

export function floatRigDetails(rig) {
  return fields.flatMap(({ key, label }) => {
    const value = String(rig?.[key] ?? "").trim();
    return value ? [[label, value]] : [];
  });
}

export function renderFloatRigFields(container, rig) {
  setHtml(container, joinHtml(fields.map(({ key, label, choices, decimal }) => {
    const value = rig?.[key] ?? "";
    return html`<label><span>${translate(label)}</span>${choices
      ? html`<select data-bind="floatRig.${key}">
          <option value="">${translate("Select")}</option>
          ${joinHtml(choices.map(choice => html`<option value="${choice}"${choice === value ? html` selected` : ""}>${translate(choice)}</option>`))}
        </select>`
      : html`<input type="text" inputmode="${decimal ? "decimal" : "text"}" data-bind="floatRig.${key}" value="${value}" />`}</label>`;
  })));
}
