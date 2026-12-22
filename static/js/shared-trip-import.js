import { html, joinHtml, setHtml } from "./html.js";
import { replaceState } from "./store.js";
import { protectedFetch } from "./app-config.js";
import { logbookRevision, state } from "./app-state.js";
import { formatDisplayTime } from "./app-units.js";
import { els } from "./app-elements.js";
import { cleanupDeletedMedia } from "./app-media.js";
import { formatDate, renderAll } from "./dashboard.js";
import { openTripSummary } from "./trip-timeline.js";
import { closeTripDialog } from "./trip-editor.js";

import { navigate } from "./router.js";
import { translate } from "./language.js";

let sharedTripImportSource = null;
export let sharedTripImportPreviewData = null;
let sharedTripEntityMappings = {};

const SHARED_ENTITY_LABELS = {
  people: "People", locations: "Waterbodies", launches: "Launches", spots: "Spots", drifts: "Drifts",
  lures: "Lures", flashers: "Flashers", reels: "Reels", rods: "Rods", rodReelCombos: "Rod and reel combos",
};

export function sharedTripImportStatus(message = "", type = "") {
  if (!els.sharedTripImportStatus) return;
  els.sharedTripImportStatus.textContent = translate(message);
  els.sharedTripImportStatus.dataset.type = type;
}

export function sharedTripImportText(value, fallback = "Not logged") {
  const text = String(value || "").trim();
  return text || translate(fallback);
}

export function sharedTripImportSummaryHtml(trip) {
  const date = trip.date ? formatDate(trip.date) : translate("Date not logged");
  const place = [trip.location, trip.launch].filter(Boolean).join(" · ") || translate("Location not logged");
  const startTime = formatDisplayTime(trip.launchTime || "") || translate("Not logged");
  const endTime = formatDisplayTime(trip.linesPulledTime || "") || translate("Not logged");
  const people = Array.isArray(trip.people) && trip.people.length ? trip.people.join(", ") : translate("No people logged");
  return html`
    <div><dt>${translate("Trip")}</dt><dd>${sharedTripImportText(trip.title, "Untitled trip")}</dd></div>
    <div><dt>${translate("Date")}</dt><dd>${date}</dd></div>
    <div><dt>${translate("Location")}</dt><dd>${place}</dd></div>
    <div><dt>${translate("Method")}</dt><dd>${sharedTripImportText(trip.method)}</dd></div>
    <div><dt>${translate("Start time")}</dt><dd>${startTime}</dd></div>
    <div><dt>${translate("End time")}</dt><dd>${endTime}</dd></div>
    <div><dt>${translate("Log")}</dt><dd>${translate("{landed} landed · {lost} lost").replace("{landed}", String(Number(trip.caught || 0))).replace("{lost}", String(Number(trip.lost || 0)))}</dd></div>
    <div><dt>${translate("People")}</dt><dd>${people}</dd></div>
  `;
}

export function sharedTripImportEntitiesHtml(entities) {
  if (!entities.length) return html`<div class="shared-trip-no-candidate">${translate("This trip has no saved items to match.")}</div>`;
  return joinHtml(entities.map((entity) => {
    const label = translate(SHARED_ENTITY_LABELS[entity.collection] || "Saved items");
    const message = entity.matchKind === "remembered"
      ? translate("Remembered link: {name}").replace("{name}", entity.suggestedLocalName)
      : entity.matchKind === "exact"
        ? translate("Exact match: {name}").replace("{name}", entity.suggestedLocalName)
        : entity.candidates.length
          ? translate("Possible matches found. Choose one or create a new item.")
          : translate("No match found. A new item will be created.");
    const selectedLocation = sharedTripEntityMappings[sharedTripImportPreviewData?.entities?.find((item) => item.collection === "locations")?.key] || "";
    const choices = (entity.candidates || []).filter((candidate) => entity.collection !== "launches" || candidate.parentId === selectedLocation);
    return html`
      <label class="shared-trip-person-map">
        <span><strong>${label}: ${entity.name}</strong><small>${message}</small></span>
        <select data-shared-trip-entity-key="${entity.key}" aria-label="${translate("Match {name}").replace("{name}", entity.name)}">
          <option value="" ${sharedTripEntityMappings[entity.key] ? "" : "selected"}>${translate("Create a new {type}: {name}").replace("{type}", label.toLowerCase()).replace("{name}", entity.name)}</option>
          ${joinHtml(choices.map((candidate) => html`<option value="${candidate.id}" ${candidate.id === sharedTripEntityMappings[entity.key] ? "selected" : ""}>${translate("Use {name}").replace("{name}", candidate.name)} · ${translate(candidate.match)}${candidate.parentName ? ` · ${candidate.parentName}` : ""}</option>`), "")}
        </select>
      </label>
    `;
  }), "");
}

function sharedTripCandidateContext(candidate) {
  const place = [candidate.location, candidate.launch].filter(Boolean).join(" · ") || translate("No location");
  const startTime = formatDisplayTime(candidate.launchTime || "");
  const endTime = formatDisplayTime(candidate.linesPulledTime || "");
  const time = [startTime, endTime].filter(Boolean).join(" – ") || translate("No times logged");
  return [place, time];
}

export function sharedTripCandidateLabel(candidate) {
  return `${sharedTripImportText(candidate.title, "Untitled trip")} — ${sharedTripCandidateContext(candidate).join(" · ")}`;
}

function sharedTripCandidateDetails(candidate) {
  const date = candidate.date ? formatDate(candidate.date) : translate("No date");
  const landed = translate("{count} landed").replace("{count}", String(candidate.caught || 0));
  return html`
    <strong>${sharedTripImportText(candidate.title, "Untitled trip")}</strong>
    <small>${[date, ...sharedTripCandidateContext(candidate), candidate.method, landed].filter(Boolean).join(" · ")}</small>
  `;
}

export function sharedTripImportDuplicateHtml(candidates) {
  if (!candidates.length) {
    return html`<div class="shared-trip-no-candidate">${translate("The shared trip will be added as a separate trip.")}</div>`;
  }
  return html`
    <div class="shared-trip-candidate">
      <div class="shared-trip-candidate-details" aria-live="polite">${sharedTripCandidateDetails(candidates[0])}</div>
      <select class="shared-trip-candidate-select" id="sharedTripImportCandidateSelect" aria-label="${translate("Overlapping local trip")}" ${candidates.length === 1 ? "hidden" : ""}>
        ${joinHtml(candidates.map((candidate) => html`<option value="${candidate.id}">${sharedTripCandidateLabel(candidate)}</option>`), "")}
      </select>
    </div>
    <div class="shared-trip-import-choices" role="radiogroup" aria-label="${translate("How to handle the overlapping trip")}">
      <label class="shared-trip-import-choice"><input type="radio" name="sharedTripImportAction" value="add" checked /><span><strong>${translate("Keep both trips")}</strong><small>${translate("Add the shared trip alongside the local trip.")}</small></span></label>
      <label class="shared-trip-import-choice"><input type="radio" name="sharedTripImportAction" value="replace" /><span><strong>${translate("Keep the imported trip")}</strong><small>${translate("Delete the selected local trip after the imported trip is saved.")}</small></span></label>
      <label class="shared-trip-import-choice"><input type="radio" name="sharedTripImportAction" value="keep-local" /><span><strong>${translate("Keep my local trip")}</strong><small>${translate("Skip importing this .trip file.")}</small></span></label>
    </div>
  `;
}

export function renderSharedTripImportPreview(preview) {
  sharedTripImportPreviewData = preview;
  sharedTripEntityMappings = Object.fromEntries((preview.entities || []).map((entity) => [entity.key, entity.suggestedLocalId || ""]));
  const candidates = preview.candidates || [];
  const heading = candidates.length ? "Possible overlapping trip" : "No likely overlapping trip found";
  if (els.sharedTripImportDuplicateHeading) els.sharedTripImportDuplicateHeading.textContent = translate(heading);
  setHtml(document.querySelector("#sharedTripImportSummary"), sharedTripImportSummaryHtml(preview.trip || {}));
  setHtml(els.sharedTripImportPeople, sharedTripImportEntitiesHtml(preview.entities || (preview.people || []).map((person) => ({ ...person, key: `people:${person.sourceId}`, collection: "people", candidates: person.suggestedPersonId ? [{ id: person.suggestedPersonId, name: person.suggestedName, match: "Exact match" }] : [], suggestedLocalId: person.suggestedPersonId, suggestedLocalName: person.suggestedName, matchKind: person.suggestedPersonId ? "exact" : "none" }))));
  setHtml(els.sharedTripImportDuplicate, sharedTripImportDuplicateHtml(candidates));
  sharedTripImportStatus();
  els.sharedTripImportPreview.hidden = false;
  els.sharedTripImportConfirmButton.disabled = false;
}

export function resetSharedTripImportDialog() {
  sharedTripImportSource?.download?.cancel();
  sharedTripImportSource = null;
  sharedTripImportPreviewData = null;
  sharedTripEntityMappings = {};
  if (els.sharedTripImportInput) els.sharedTripImportInput.value = "";
  if (els.sharedTripImportPreview) els.sharedTripImportPreview.hidden = true;
  if (els.sharedTripImportPeople) setHtml(els.sharedTripImportPeople, html``);
  if (els.sharedTripImportDuplicate) setHtml(els.sharedTripImportDuplicate, html``);
  if (els.sharedTripImportDuplicateHeading) els.sharedTripImportDuplicateHeading.textContent = translate("Possible overlapping trip");
  if (els.sharedTripImportConfirmButton) {
    els.sharedTripImportConfirmButton.disabled = true;
    els.sharedTripImportConfirmButton.classList.remove("is-loading");
    els.sharedTripImportConfirmButton.removeAttribute("aria-busy");
  }
  sharedTripImportStatus("");
}

export function openSharedTripImportDialog() {
  if (!els.sharedTripImportDialog) return;
  if (els.tripDialog?.open && !closeTripDialog()) return;
  resetSharedTripImportDialog();
  els.sharedTripImportDialog.showModal();
  els.sharedTripImportInput?.click();
}

export function openSharedTripImportReview(input, preview, download, transferId = "") {
  if (!els.sharedTripImportDialog) return false;
  resetSharedTripImportDialog();
  sharedTripImportSource = { input, download, transferId };
  els.sharedTripImportDialog.showModal();
  renderSharedTripImportPreview(preview);
  return true;
}

function appendSharedTripSource(formData, source) {
  formData.append(typeof source === "string" ? "shareId" : "archive", source);
}

export async function importTripTransferAutomatically(transferId) {
  if (location.protocol === "file:") throw new Error("Start the app server to sync trip transfers.");
  const formData = new FormData();
  formData.append("entityMappings", "{}");
  formData.append("duplicateAction", "add");
  formData.append("transferId", transferId);
  const response = await protectedFetch("/api/shared-trip-archive/import", { method: "POST", body: formData });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Could not add the incoming trip.");
  if (payload.cancelled) throw new Error("The incoming trip was not added.");
  await cleanupDeletedMedia(payload.discardedMedia || []);
  return payload;
}

export async function refreshAfterTripTransferImports() {
  const refreshed = await fetch("/api/logbook");
  if (!refreshed.ok) throw new Error("The trips were added, but the logbook could not be refreshed.");
  replaceState(await refreshed.json(), { revision: refreshed.headers.get("ETag") || "" });
  renderAll();
}

export async function requestSharedTripPreview(source) {
  const formData = new FormData();
  appendSharedTripSource(formData, source);
  const response = await protectedFetch("/api/shared-trip-archive/preview", { method: "POST", body: formData });
  if (typeof source === "string" && response.status === 501) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.trip) throw new Error(payload?.error || "Could not read the .trip file.");
  return payload;
}

export async function previewSharedTripImport(file) {
  if (!file) return;
  if (location.protocol === "file:") {
    sharedTripImportStatus("Start the app server to import .trip files.", "error");
    return;
  }
  resetSharedTripImportDialog();
  const source = { input: file };
  sharedTripImportSource = source;
  sharedTripImportStatus("Reading .trip file…", "loading");
  try {
    const payload = await requestSharedTripPreview(file);
    if (sharedTripImportSource !== source || !els.sharedTripImportDialog.open) return;
    renderSharedTripImportPreview(payload);
  } catch (error) {
    if (sharedTripImportSource !== source || !els.sharedTripImportDialog.open) return;
    console.error("Shared trip preview failed", error);
    sharedTripImportSource = null;
    sharedTripImportPreviewData = null;
    sharedTripImportStatus(error.message || "Could not read the .trip file.", "error");
  }
}

export function sharedTripImportAction() {
  if (!(sharedTripImportPreviewData?.candidates || []).length) return "add";
  return document.querySelector('input[name="sharedTripImportAction"]:checked')?.value || "add";
}

export function sharedTripEntityMappingsFromDialog() {
  return Object.fromEntries(
    [...els.sharedTripImportPeople.querySelectorAll("[data-shared-trip-entity-key]")]
      .map((select) => [select.dataset.sharedTripEntityKey, select.value])
  );
}

export async function confirmSharedTripImport() {
  const source = sharedTripImportSource;
  if (!source || !sharedTripImportPreviewData) return;
  const action = sharedTripImportAction();
  if (action === "keep-local") {
    sharedTripImportStatus("Kept your local trip. Nothing was imported.", "success");
    return;
  }
  const replacementTripId = document.querySelector("#sharedTripImportCandidateSelect")?.value || "";
  const button = els.sharedTripImportConfirmButton;
  button.disabled = true;
  button.classList.add("is-loading");
  button.setAttribute("aria-busy", "true");
  sharedTripImportStatus("Importing shared trip…");
  try {
    const formData = new FormData();
    formData.append("entityMappings", JSON.stringify(sharedTripEntityMappingsFromDialog()));
    formData.append("duplicateAction", action);
    formData.append("replacementTripId", replacementTripId);
    if (source.transferId) formData.append("transferId", source.transferId);
    const headers = logbookRevision ? { "If-Match": logbookRevision } : {};
    const file = source.download ? await source.download.load() : source.input;
    if (sharedTripImportSource !== source || !els.sharedTripImportDialog.open) return;
    appendSharedTripSource(formData, file);
    const response = await protectedFetch("/api/shared-trip-archive/import", { method: "POST", headers, body: formData });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not import the shared trip.");
    if (payload.cancelled) {
      sharedTripImportStatus("Kept your local trip. Nothing was imported.", "success");
      return;
    }

    const refreshed = await fetch("/api/logbook");
    if (!refreshed.ok) throw new Error("The trip was imported, but the logbook could not be refreshed.");
    replaceState(await refreshed.json(), { revision: refreshed.headers.get("ETag") || "" });
    renderAll();
    await cleanupDeletedMedia(payload.discardedMedia || []);
    const importedTrip = state.trips.find((trip) => trip.id === payload.tripId);
    els.sharedTripImportDialog.close();
    navigate("trips");
    if (importedTrip) openTripSummary(importedTrip);
  } catch (error) {
    if (sharedTripImportSource === source && els.sharedTripImportDialog.open) {
      console.error("Shared trip import failed", error);
      sharedTripImportStatus(error.message || "Could not import the shared trip.", "error");
    }
  } finally {
    if (sharedTripImportSource === source) {
      button.disabled = !sharedTripImportPreviewData;
      button.classList.remove("is-loading");
      button.removeAttribute("aria-busy");
    }
  }
}

export function setup() {
  els.importSharedTripButton?.addEventListener("click", openSharedTripImportDialog);

  els.sharedTripImportChooseButton?.addEventListener("click", () => els.sharedTripImportInput?.click());

  els.sharedTripImportInput?.addEventListener("change", (event) => previewSharedTripImport(event.target.files?.[0]));
  els.sharedTripImportDuplicate?.addEventListener("change", (event) => {
    if (event.target.id !== "sharedTripImportCandidateSelect") return;
    const candidate = sharedTripImportPreviewData?.candidates.find((trip) => trip.id === event.target.value);
    if (candidate) setHtml(els.sharedTripImportDuplicate.querySelector(".shared-trip-candidate-details"), sharedTripCandidateDetails(candidate));
  });
  els.sharedTripImportPeople?.addEventListener("change", (event) => {
    const select = event.target.closest("[data-shared-trip-entity-key]");
    if (!select) return;
    const changed = sharedTripImportPreviewData?.entities?.find((entity) => entity.key === select.dataset.sharedTripEntityKey);
    sharedTripEntityMappings = { ...sharedTripEntityMappings, [select.dataset.sharedTripEntityKey]: select.value };
    if (changed?.collection === "locations") {
      for (const launch of sharedTripImportPreviewData.entities.filter((entity) => entity.collection === "launches")) {
        const selected = launch.candidates.find((candidate) => candidate.id === sharedTripEntityMappings[launch.key]);
        if (!select.value || (selected && selected.parentId !== select.value)) sharedTripEntityMappings[launch.key] = "";
      }
    }
    setHtml(els.sharedTripImportPeople, sharedTripImportEntitiesHtml(sharedTripImportPreviewData?.entities || []));
  });

  els.sharedTripImportConfirmButton?.addEventListener("click", confirmSharedTripImport);

  els.sharedTripImportDialog?.addEventListener("close", resetSharedTripImportDialog);
}
