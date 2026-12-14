import { saveRecord } from "./actions.js";
import { createId } from "./app-defaults.js";
import { state } from "./app-state.js";
import { setupExperimentQuickCreate } from "./experiment-trip.js";
import { experimentResults } from "./experiments-model.js";
import { html, setHtml } from "./html.js";
import { customInputs, savedFields } from "./logbook-field-inputs.js";
import { updateRecordField } from "./draft-binding.js";
import { openTripSummary } from "./trip-timeline.js";
import { language, translate } from "./language.js";

let draft = null;
let saving = false;
const expanded = new Set();
const panel = () => document.querySelector("#experimentsPanel");
const editor = () => document.querySelector("#experimentEditor");
const metric = (value, suffix = "") => value == null ? "—" : `${Number(value.toFixed(2))}${suffix}`;
const button = (action, label, id) => html`<button type="button" class="button secondary" data-experiment-action="${action}" data-experiment-id="${id}">${label}</button>`;

function deployment(row) {
  return html`<li class="experiment-deployment">
    ${button("trip", row.tripTitle, row.tripId)}
    <p class="experiment-deployment-meta">${[row.date, row.label, [row.startTime, row.endTime].filter(Boolean).join("–"), row.hours === null ? translate("Timing incomplete") : `${metric(row.hours)} ${translate("rod-hours")}`].filter(Boolean).join(" · ")}</p>
    ${row.events.length ? html`<ul class="experiment-events">${row.events.map(fish => html`<li class="${fish.missed ? "is-missed" : "is-landed"}">${translate(fish.missed ? "Missed" : "Landed")} · ${fish.quantity} × ${fish.species || translate("Unknown species")}${fish.time ? ` · ${fish.time}` : ""}</li>`)}</ul>` : html`<p>${translate("No fish logged")}</p>`}
  </li>`;
}

function variantComparison(experiment, result, maximumRate) {
  const key = `${experiment.id}/${result.variant.id}`;
  const barWidth = maximumRate ? (result.landedRate || 0) / maximumRate * 100 : 0;
  return html`<section class="experiment-variant" aria-label="${result.variant.name}">
    <h4>${result.variant.name}</h4>
    ${savedFields(result.variant)}
    ${result.rows.length ? html`<dl class="experiment-metrics">${[
      ["Rod-hours", metric(result.hours), ""], ["Landed", result.landed, ""], ["Missed", result.missed, ""],
      ["Landed / rod-hour", metric(result.landedRate), "experiment-metric-rate"],
      ["Strikes / rod-hour", metric(result.strikeRate), "experiment-metric-secondary"],
      ["Percent landed", metric(result.percentLanded, "%"), "experiment-metric-secondary"]
    ].map(([label, value, className]) => html`<div class="${className}">
      <dt>${translate(label)}</dt>
      <dd>${value}${className === "experiment-metric-rate" ? html`<span class="experiment-rate-track" aria-hidden="true"><span style="width: ${barWidth}%"></span></span>` : ""}</dd>
    </div>`)}</dl>` : ""}
    ${result.untimed ? html`<p class="experiment-timing-warning"><strong>${language() === "fr" ? `${result.untimed} ${result.untimed === 1 ? "déploiement n’a" : "déploiements n’ont"} pas d’horaires complets.` : `${result.untimed} ${result.untimed === 1 ? "deployment has" : "deployments have"} incomplete timing.`}</strong><span>${translate("Included in fish totals, excluded from hourly rates.")}</span></p>` : ""}
    ${result.rows.length ? html`<details data-experiment-variant="${key}" ${expanded.has(key) ? "open" : ""}>
      <summary>${translate("Deployments")} <small>${result.rows.length}</small></summary>
      <ul class="experiment-deployments">${result.rows.map(deployment)}</ul>
    </details>` : html`<p class="experiment-variant-empty">${translate("No setups assigned to this variant.")}<span>${translate("Choose it on a trip's setup line to start collecting results.")}</span></p>`}
  </section>`;
}

export function renderExperiments() {
  const target = document.querySelector("#experimentResults");
  if (!target) return;
  const experiments = state.experiments || [];
  setHtml(target, experiments.length ? html`${experiments.map(experiment => {
    const results = experimentResults(state, experiment);
    const rows = results.flatMap(result => result.rows);
    const tripCount = new Set(rows.map(row => row.tripId)).size;
    const maximumRate = Math.max(0, ...results.map(result => result.landedRate || 0));
    return html`<article class="experiment-card" aria-label="${experiment.name}">
      <header class="experiment-heading">
        <div class="experiment-title-line">
          <h3>${experiment.name}</h3>
          <span class="experiment-status ${experiment.archived ? "is-archived" : ""}">${translate(experiment.archived ? "Archived" : "Active")}</span>
        </div>
        <div class="experiment-actions">${button("edit", translate("Edit"), experiment.id)} ${button("archive", translate(experiment.archived ? "Restore" : "Archive"), experiment.id)}</div>
      </header>
      ${experiment.notes ? html`<p class="experiment-notes">${experiment.notes}</p>` : ""}
      ${savedFields(experiment)}
      <ul class="experiment-context">
        <li><strong>${results.length}</strong> ${translate("variants")}</li>
        <li><strong>${rows.length}</strong> ${translate(rows.length === 1 ? "deployment" : "deployments")}</li>
        <li><strong>${tripCount}</strong> ${translate(tripCount === 1 ? "source trip" : "source trips")}</li>
      </ul>
      <div class="experiment-comparison">${results.map(result => variantComparison(experiment, result, maximumRate))}</div>
    </article>`;
  })}` : html`<div class="experiment-card experiment-empty">
    <svg class="experiment-empty-mark" viewBox="0 0 72 72" fill="none" aria-hidden="true">
      <rect x="6" y="6" width="60" height="60" rx="16" fill="currentColor" opacity=".08"/>
      <path d="M20 20v32h34" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      <path d="M29 43V33m10 10V24m10 19V29" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>
    </svg>
    <div>
      <h3>${translate("A better setup starts with a simple test.")}</h3>
      <p>${translate("Create an experiment, name your variants, and let your time on the water do the talking.")}</p>
      <button class="button primary" type="button" data-experiment-action="new">${translate("Create your first experiment")}</button>
    </div>
  </div>`);
}

function feedback(message = "", error = false) {
  const node = document.querySelector("#experimentFeedback");
  node.textContent = translate(message);
  node.dataset.tone = error ? "error" : "success";
  node.hidden = !message;
}

function namedInput(label, path, value, required = true) {
  return html`<label>${translate(label)}<input data-experiment-field="${path}" value="${value}" ${required ? "required" : ""}></label>`;
}

function renderEditor() {
  const form = editor();
  form.hidden = !draft;
  if (!draft) return;
  setHtml(form, html`<header class="experiment-editor-heading">
      <h3 id="experimentEditorTitle">${translate((state.experiments || []).some(item => item.id === draft.id) ? "Edit experiment" : "New experiment")}</h3>
      <p>${translate("Change one thing at a time for a more useful comparison.")}</p>
    </header>
    <div class="experiment-editor-grid">
      <div class="experiment-editor-fields">
        ${namedInput("Experiment name", "name", draft.name)}
        ${customInputs("experiments", draft)}
        <div class="experiment-editor-notes">
          <label for="experimentNotes">${translate("Notes")}</label>
          <p id="experimentNotesHint" class="experiment-field-hint">${translate("Optional - what are you testing?")}</p>
          <textarea id="experimentNotes" data-experiment-field="notes" aria-describedby="experimentNotesHint" rows="3">${draft.notes || ""}</textarea>
        </div>
      </div>
      <fieldset><legend>${translate("Variants")}</legend>
        <p class="experiment-field-hint">${translate("Give each option a short, distinct name.")}</p>
        <div class="experiment-variant-fields">
          ${draft.variants.map((variant, i) => html`<div class="experiment-variant-editor">
            ${namedInput(`${translate("Variant")} ${i + 1}`, `variants.${i}.name`, variant.name)}
            ${customInputs("variants", variant, { path: `variants.${i}` })}
            ${draft.variants.length > 2 && !(state.experiments || []).find(item => item.id === draft.id)?.variants?.some(item => item.id === variant.id)
              ? button("remove-variant", translate("Remove variant"), i) : ""}
          </div>`)}
        </div>
        ${button("variant", translate("Add variant"))}
      </fieldset>
    </div>
    <div class="experiment-actions"><button type="submit" class="button primary">${translate("Save experiment")}</button>${button("cancel", translate("Cancel"))}</div>`);
}

async function persistExperiment(record, close = false) {
  if (saving) return;
  saving = true;
  feedback();
  try {
    await saveRecord("experiments", record);
    if (close) {
      draft = null;
      renderEditor();
      panel().querySelector('[data-experiment-action="new"]').focus();
    }
    renderExperiments();
    feedback("Experiment saved.");
  } catch (error) {
    feedback(error.message, true);
  } finally {
    saving = false;
  }
}

export function setupExperiments() {
  const root = panel();
  if (!root) return;
  setupExperimentQuickCreate();
  root.addEventListener("toggle", event => {
    const key = event.target.getAttribute("data-experiment-variant");
    if (key && event.target.isConnected) {
      if (event.target.open) expanded.add(key);
      else expanded.delete(key);
    }
  }, true);
  root.addEventListener("click", event => {
    const control = event.target.closest("[data-experiment-action]");
    if (!control || saving) return;
    const { experimentAction: action, experimentId: id } = control.dataset;
    const existing = (state.experiments || []).find(item => item.id === id);
    if (action === "trip") {
      const trip = state.trips.find(item => item.id === id);
      if (trip) openTripSummary(trip);
      return;
    }
    if (action === "archive" && existing) {
      if (draft?.id === id) return;
      void persistExperiment({ ...existing, archived: !existing.archived });
      return;
    }
    if (action === "new") draft = { id: createId(), name: "", notes: "", variants: Array.from({ length: 2 }, () => ({ id: createId(), name: "" })) };
    if (action === "edit" && existing) {
      draft = structuredClone(existing);
      if (!draft.variants?.length) draft.variants = Array.from({ length: 2 }, () => ({ id: createId(), name: "" }));
    }
    if (action === "cancel") draft = null;
    if (action === "variant") draft.variants.push({ id: createId(), name: "" });
    if (action === "remove-variant") draft.variants.splice(Number(id), 1);
    feedback();
    renderEditor();
    if (action === "new" || action === "edit") editor().querySelector("input")?.focus();
    if (action === "variant") Array.from(editor().querySelectorAll('[data-experiment-field^="variants."]')).at(-1)?.focus();
    if (action === "remove-variant") editor().querySelector('[data-experiment-action="variant"]')?.focus();
    if (action === "cancel") root.querySelector('[data-experiment-action="new"]').focus();
  });
  editor().addEventListener("input", event => {
    if (updateRecordField(event.target, draft)) return;
    const path = event.target.getAttribute("data-experiment-field")?.split(".");
    if (!draft || !path) return;
    const key = path.pop();
    path.reduce((value, step) => value[step], draft)[key] = event.target.value;
  });
  editor().addEventListener("submit", event => {
    event.preventDefault();
    if (!draft) return;
    const cleanName = item => ({ ...item, name: item.name.trim() });
    const record = {
      ...cleanName(draft), notes: draft.notes?.trim(), variants: draft.variants.map(cleanName)
    };
    void persistExperiment(record, true);
  });
}
