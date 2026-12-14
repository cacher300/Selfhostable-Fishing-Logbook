import { replaceState } from "./store.js";
import { protectedFetch } from "./app-config.js";
import { convertUnitValue, currentChopRanges, explicitMeasurementUnit, unitPreference } from "./app-units.js";
import { els } from "./app-elements.js";
import { renderAll } from "./dashboard.js";
import { translate } from "./language.js";

export const settingsUi = {};

export function revealSettingsCard(item, control) {
  item.querySelector(control).focus({ preventScroll: true });
  item.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}

export function parseWaveHeightFeet(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? convertUnitValue(value, unitPreference("waveHeight"), "ft") : null;
  const text = String(value).trim().toLowerCase();
  const match = text.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const number = Number(match[0]);
  if (!Number.isFinite(number) || number < 0) return null;
  const explicitUnit = explicitMeasurementUnit(text.match(/[a-zA-Z°]+/)?.[0]);
  const sourceUnit = explicitUnit || unitPreference("waveHeight");
  return convertUnitValue(number, sourceUnit, "ft") ?? null;
}

export function chopLabelForWaveHeight(value) {
  const feet = parseWaveHeightFeet(value);
  if (feet === null) return "";
  const ranges = currentChopRanges();
  const bounded = ranges.find((range) => range.maxFeet !== null && feet <= Number(range.maxFeet));
  return (bounded || ranges.find((range) => range.maxFeet === null) || ranges.at(-1))?.label || "";
}

let settingsAutosaveTimer = null;
export let settingsStatusTimer = null;
settingsUi.activeSettingsTab = "general";
settingsUi.chopRangesEditing = false;
settingsUi.chopRangesEditSnapshot = null;
settingsUi.activeTrollingSpreadEditorId = "";
settingsUi.trollingSpreadDraft = null;
export let databaseExportInProgress = false;
export let databaseImportInProgress = false;

export function setSettingsSaveStatus(text = "Autosave on", status = "") {
  if (!els.settingsSaveStatus) return;
  els.settingsSaveStatus.textContent = text;
  els.settingsSaveStatus.classList.toggle("is-saving", status === "saving");
  els.settingsSaveStatus.classList.toggle("is-error", status === "error");
}

// "Saved" is shown only when no autosave is waiting or still running, so a
// newer edit can never be reported as saved before it is stored.
let settingsAutosavePending = false;
let settingsSavesInFlight = 0;

export function markSettingsSaved() {
  if (settingsAutosavePending || settingsSavesInFlight > 0) return;
  setSettingsSaveStatus("Saved");
  clearTimeout(settingsStatusTimer);
  settingsStatusTimer = setTimeout(() => setSettingsSaveStatus("Autosave on"), 1800);
}

export async function runSettingsSave(work, errorMessage, options = {}) {
  const isAutosave = options.autosave === true;
  setSettingsSaveStatus(isAutosave ? "Autosaving..." : "Saving...", "saving");
  settingsSavesInFlight += 1;
  try {
    await work();
    settingsSavesInFlight -= 1;
    markSettingsSaved();
  } catch (error) {
    settingsSavesInFlight -= 1;
    console.error(errorMessage, error);
    setSettingsSaveStatus("Save failed", "error");
    if (!isAutosave) alert(translate(error.message || errorMessage));
    throw error;
  }
}

export function cancelSettingsAutosave() {
  clearTimeout(settingsAutosaveTimer);
  settingsAutosavePending = false;
}

export function scheduleSettingsAutosave(saveAction, delay = 650) {
  clearTimeout(settingsAutosaveTimer);
  settingsAutosavePending = true;
  setSettingsSaveStatus("Autosaving...", "saving");
  settingsAutosaveTimer = setTimeout(() => {
    settingsAutosavePending = false;
    saveAction({ autosave: true }).catch(() => {});
  }, delay);
}

export function setDatabaseBackupStatus(message = "") {
  if (els.databaseBackupStatus) els.databaseBackupStatus.textContent = translate(message);
}

export async function exportArchive() {
  const button = els.exportDatabaseButton;
  if (!button || databaseExportInProgress) return;
  databaseExportInProgress = true;
  button.disabled = true;
  button.setAttribute("aria-disabled", "true");
  button.classList.add("is-loading");
  button.setAttribute("aria-busy", "true");
  setDatabaseBackupStatus(`${translate("Preparing .logbook export...")} 0%`);
  try {
    if (location.protocol === "file:") throw new Error("Archive export requires the app server to be running.");
    const response = await protectedFetch("/api/archive");
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "Could not prepare the archive.");
    }
    const totalBytes = Number(response.headers.get("content-length"));
    const reader = Number.isFinite(totalBytes) && totalBytes > 0 ? response.body?.getReader() : null;
    let archive;
    if (!reader) {
      archive = await response.blob();
    } else {
      const chunks = [];
      let receivedBytes = 0;
      let lastPercentage = -1;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        receivedBytes += value.byteLength;
        const percentage = Math.min(100, Math.floor((receivedBytes / totalBytes) * 100));
        if (percentage !== lastPercentage) {
          setDatabaseBackupStatus(`${translate("Downloading .logbook export...")} ${percentage}%`);
          lastPercentage = percentage;
        }
      }
      archive = new Blob(chunks, { type: response.headers.get("content-type") || "application/zip" });
      setDatabaseBackupStatus(`${translate("Downloading .logbook export...")} 100%`);
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(archive);
    link.download = "fishing-logbook-archive.logbook";
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setDatabaseBackupStatus("Archive download started.");
  } catch (error) {
    console.error("Database export failed", error);
    setDatabaseBackupStatus(error.message || "Database export failed.");
    alert(translate(error.message || "Database export failed."));
  } finally {
    databaseExportInProgress = false;
    button.disabled = false;
    button.classList.remove("is-loading");
    button.setAttribute("aria-busy", "false");
    button.removeAttribute("aria-disabled");
  }
}

async function runArchiveImport(loadArchive) {
  if (databaseImportInProgress) return;
  const buttons = [els.importDatabaseButton, els.importDatabaseUrlButton].filter(Boolean);
  let importedSuccessfully = false;
  databaseImportInProgress = true;
  for (const button of buttons) {
    button.disabled = true;
    button.classList.add("is-loading");
    button.setAttribute("aria-busy", "true");
  }
  try {
    if (location.protocol === "file:") throw new Error(translate("Archive import requires the app server to be running."));
    const archive = await loadArchive();
    if (!archive) return;
    setDatabaseBackupStatus("Importing database and media archive...");
    const formData = new FormData();
    formData.append("archive", archive);
    const response = await protectedFetch("/api/archive", { method: "POST", body: formData });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not import the database.");
    const refreshed = await fetch("/api/logbook");
    if (!refreshed.ok) throw new Error("The backup was imported, but the logbook could not be refreshed.");
    replaceState(await refreshed.json(), { revision: refreshed.headers.get("ETag") || "" });
    renderAll();
    setDatabaseBackupStatus("Database and media archive imported.");
    importedSuccessfully = true;
  } catch (error) {
    console.error("Database import failed", error);
    setDatabaseBackupStatus(error.message || "Database import failed.");
    alert(translate(error.message || "Database import failed."));
  } finally {
    databaseImportInProgress = false;
    for (const button of buttons) {
      button.disabled = false;
      button.classList.remove("is-loading");
      button.setAttribute("aria-busy", "false");
    }
  }
  return importedSuccessfully;
}

export async function importArchive(event) {
  const input = event.target;
  const archive = input.files?.[0];
  input.value = "";
  if (!archive || databaseImportInProgress) return;
  if (!confirm(translate("Importing an archive replaces the current logbook data and uploaded media. Continue?"))) return;
  return runArchiveImport(async () => archive);
}

export async function importArchiveFromUrl(value) {
  if (databaseImportInProgress) return;
  let url;
  try {
    url = new URL(value.trim());
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
      throw new Error("Use a direct HTTP or HTTPS link to a logbook backup.");
    }
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith("Use a direct")
      ? error.message
      : "Enter a valid direct link to a logbook backup.";
    alert(translate(message));
    return;
  }

  if (!confirm(translate("Importing an archive replaces the current logbook data and uploaded media. Continue?"))) return;
  els.importArchiveUrlDialog?.close();
  const imported = await runArchiveImport(async () => {
    setDatabaseBackupStatus("Downloading logbook archive...");
    let response;
    try { response = await fetch(url.href, { credentials: url.origin === location.origin ? "same-origin" : "omit" }); }
    catch { throw new Error("Could not access this link. Use a direct URL whose host allows browser access."); }
    if (!response.ok) throw new Error(translate("Could not download the archive (HTTP {status}).").replace("{status}", String(response.status)));
    const archive = await response.blob();
    if (!archive.size) throw new Error("The URL returned an empty file.");
    return new File([archive], "fishing-logbook-import.logbook", { type: archive.type || "application/zip" });
  });
  if (imported && els.importArchiveUrlInput) els.importArchiveUrlInput.value = "";
  return imported;
}
