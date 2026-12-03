import { html, joinHtml, setHtml } from "./html.js";
import { weatherFrontLabel, weatherFrontValue } from "./weather-front.js";
import { html2canvas } from "./vendor.js";
import { state } from "./app-state.js";
import { convertedMeasurementText, displayStoredMeasurement, timeFormatPreference, unitPreference } from "./app-units.js";
import { updateSettings } from "./actions.js";
import { els } from "./app-elements.js";
import { originalMediaUrl, previewImage } from "./app-media.js";
import { formatDate, tripHours } from "./dashboard.js";
import { flasherName, lureName } from "./gear-core.js";
import { displaySentenceText, displayTitleText } from "./trip-summary.js";
import { formatTimelineDisplayTime } from "./trip-timeline.js";
import { trimNumber } from "./form-utils.js";
import { catchQuantity } from "./stats-workbench-model.js";
import { resolveTripLineRecord } from "./trolling-spread.js";

export let activeShareTrip = null;
export let activeShareMode = "image";
export let shareTextDirty = false;
export let shareBestLurePhotoFlipped = false;

export const SHARE_REPORT_WIDTH = 1200;
const compactHidden = ["shareShowTimeline", "shareShowConditions", "shareShowBestLure", "shareShowBestFlasher"];
const layouts = {
  journal: { name: "Field journal", description: "The complete record, from conditions to catch timeline.", hidden: [] },
  postcard: { name: "Postcard", description: "A photo-led keepsake with a short note and catch totals.", hidden: [...compactHidden, "shareShowHighlights", "shareStatRate", "shareStatHours", "shareStatFow"] },
  scorecard: { name: "Scorecard", description: "Big numbers and highlights from the day on the water.", hidden: [...compactHidden, "shareShowNotes"] },
};
let activeLayout = "journal";
let layoutOptions = {};

function selectLayout(id) {
  activeLayout = id;
  document.querySelectorAll(".share-image-settings input[type=checkbox]").forEach(box => {
    box.checked = layoutOptions[id]?.[box.id] ?? !layouts[id].hidden.includes(box.id);
  });
  shareControl("shareLayoutDescription").textContent = layouts[id].description;
}

export function shareLaunch(trip) {
  return displayTitleText(trip.launch || "Area not logged");
}

export function sharePhotoUrl(media) {
  return originalMediaUrl(media) || previewImage(media);
}

export function shareFow(value) {
  const numeric = Number.parseFloat(value);
  return Number.isFinite(numeric) ? String(Math.round(numeric)) : (value || "—");
}

export function shareNumber(value) {
  const numeric = Number.parseFloat(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function shareControl(id) {
  return document.querySelector(`#${id}`);
}

export function shareColor(value, fallback) {
  return /^#[\da-f]{6}$/i.test(String(value || "")) ? value : fallback;
}

export function shareAppearancePresets() {
  return (Array.isArray(state.settings?.shareAppearancePresets) ? state.settings.shareAppearancePresets : [])
    .map((preset) => ({
      id: String(preset?.id || "").trim(),
      name: String(preset?.name || "").trim(),
      theme: preset?.theme === "clean-light" ? "clean-light" : "deep-water",
      accent: shareColor(preset?.accent, "#42c98a"),
      background: shareColor(preset?.background, "#131b24"),
      textColor: shareColor(preset?.textColor, "#edf3f8"),
      cardBackground: shareColor(preset?.cardBackground, "#141f29")
    }))
    .filter((preset) => preset.id && preset.name);
}

export function shareSelectedAppearancePreset() {
  const value = shareControl("shareTripTheme")?.value || "";
  if (!value.startsWith("preset:")) return null;
  return shareAppearancePresets().find((preset) => preset.id === value.slice(7)) || null;
}

export function shareAppearanceTheme() {
  return shareSelectedAppearancePreset()?.theme || shareControl("shareTripTheme")?.value || "deep-water";
}

export function shareRenderAppearanceOptions(selected = "deep-water") {
  const select = shareControl("shareTripTheme");
  if (!select) return;
  const presets = shareAppearancePresets();
  setHtml(select, html`<option value="deep-water">Dark mode</option><option value="clean-light">Light mode</option>${presets.length ? html`<optgroup label="Saved appearances">${joinHtml(presets.map((preset) => html`<option value="preset:${preset.id}">${preset.name}</option>`), "")}</optgroup>` : ""}`);
  select.value = [...select.options].some((option) => option.value === selected) ? selected : "deep-water";
}

export function shareApplyAppearance(value = shareControl("shareTripTheme")?.value || "deep-water") {
  const preset = value.startsWith("preset:") ? shareAppearancePresets().find((item) => item.id === value.slice(7)) : null;
  const lightTheme = (preset?.theme || value) === "clean-light";
  shareControl("shareTripAccent").value = preset?.accent || "#42c98a";
  shareControl("shareTripBackground").value = preset?.background || (lightTheme ? "#f8fafb" : "#131b24");
  shareControl("shareTripTextColor").value = preset?.textColor || (lightTheme ? "#17212b" : "#edf3f8");
  shareControl("shareTripCardBackground").value = preset?.cardBackground || (lightTheme ? "#ffffff" : "#141f29");
}

export function shareChecked(id) {
  return Boolean(shareControl(id)?.checked);
}

export function shareFishPhotoOptions(trip) {
  const tripPhotos = (trip.notePhotos || []).map((photo, index) => ({
    label: photo.caption?.trim() || `Trip photo ${index + 1}`,
    media: photo,
    kind: "trip"
  }));
  const catchPhotos = (trip.catches || []).flatMap((fish, fishIndex) => (fish.photos || []).map((photo, index) => ({
    label: photo.caption?.trim() || `${fish.species || "Catch"} ${fishIndex + 1} photo ${index + 1}`,
    media: photo,
    kind: "catch",
    fishIndex,
    weight: shareNumber(fish.weight) || 0,
    length: shareNumber(fish.length) || 0
  })));
  return [...catchPhotos, ...tripPhotos];
}

export function defaultSharePhotoIndex(trip) {
  const options = shareFishPhotoOptions(trip);
  const biggest = options
    .filter((item) => item.kind === "catch")
    .sort((a, b) => b.weight - a.weight || b.length - a.length || a.fishIndex - b.fishIndex)[0];
  if (biggest) return options.indexOf(biggest);
  const firstCatch = options.find((item) => item.kind === "catch");
  if (firstCatch) return options.indexOf(firstCatch);
  const firstTrip = options.find((item) => item.kind === "trip");
  return firstTrip ? options.indexOf(firstTrip) : "";
}

export function shareSelectedPhoto() {
  const selected = shareControl("shareTripPhoto")?.value ?? "";
  if (selected === "" || !activeShareTrip) return null;
  return shareFishPhotoOptions(activeShareTrip)[Number(selected)]?.media || null;
}

export function shareEventRecords(trip, includeMisses = shareChecked("shareIncludeMisses")) {
  const landed = (trip.catches || []).map((item, index) => ({
    ...item,
    eventType: item.released ? "Released" : "Landed",
    landed: true,
    number: index + 1
  }));
  const misses = includeMisses
    ? (trip.lostFish || []).map((item, index) => ({
        ...item,
        eventType: /\blost\b/i.test(item.notes || "") ? "Lost" : "Missed",
        landed: false,
        number: landed.length + index + 1
      }))
    : [];
  return [...landed, ...misses].sort((a, b) => String(a.time || "").localeCompare(String(b.time || "")) || a.number - b.number);
}

export function shareSpecies(trip) {
  const counts = new Map();
  for (const fish of trip.catches || []) {
    const count = catchQuantity(fish);
    if (!count) continue;
    const name = displayTitleText(fish.species || "Unspecified");
    counts.set(name, (counts.get(name) || 0) + count);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function shareBiggestFish(trip) {
  const catches = (Array.isArray(trip.catches) ? trip.catches : []).filter(fish => catchQuantity(fish) > 0);
  const weighted = catches.filter((fish) => shareNumber(fish.weight) > 0);
  const candidates = weighted.length ? weighted : catches.filter((fish) => shareNumber(fish.length) > 0);
  return [...candidates].sort((a, b) => (
    (weighted.length ? shareNumber(b.weight) : shareNumber(b.length)) - (weighted.length ? shareNumber(a.weight) : shareNumber(a.length))
  ))[0] || null;
}

export function shareRankedValues(trip, getter) {
  const scores = new Map();
  const add = (fish, landed) => {
    const count = catchQuantity(fish);
    if (!count) return;
    const value = getter(fish);
    if (!value) return;
    const key = String(value).trim();
    if (!key) return;
    const current = scores.get(key) || { value: key, landed: 0, encounters: 0, score: 0 };
    current.landed += landed ? count : 0;
    current.encounters += count;
    current.score += landed ? 2 * count : count;
    scores.set(key, current);
  };
  (trip.catches || []).forEach((fish) => add(fish, true));
  (trip.lostFish || []).forEach((fish) => add(fish, false));
  const ranked = [...scores.values()].sort((a, b) => (
    b.landed - a.landed || b.encounters - a.encounters || b.score - a.score || a.value.localeCompare(b.value)
  ));
  if (!ranked.length) return [];
  const best = ranked[0];
  return ranked.filter((item) => item.landed === best.landed && item.encounters === best.encounters && item.score === best.score);
}

function shareLineRecord(trip, fish) {
  const [setupLineId, legacyTarget] = String(fish.setupLineId || "").split("::");
  return resolveTripLineRecord({
    ...fish, trip, setupLineId, setupLineTarget: fish.setupLineTarget || legacyTarget
  });
}

export function shareCatchLureName(trip, fish) {
  return lureName(shareLineRecord(trip, fish).lureId);
}

export function shareCatchFlasherName(trip, fish) {
  return flasherName(shareLineRecord(trip, fish).flasherId);
}

function shareBestGear(trip, nameForCatch) {
  const counts = new Map();
  for (const fish of trip.catches || []) {
    const count = catchQuantity(fish);
    if (!count) continue;
    const name = nameForCatch(trip, fish);
    if (name) counts.set(name, (counts.get(name) || 0) + count);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const bestCount = ranked[0]?.[1];
  return ranked.filter(([, count]) => count === bestCount).map(([name]) => name);
}

export function shareBestLures(trip) {
  return shareBestGear(trip, shareCatchLureName);
}

export function shareBestFlashers(trip) {
  return shareBestGear(trip, shareCatchFlasherName);
}

export function shareBestMethods(trip) {
  return shareRankedValues(trip, fish => shareLineRecord(trip, fish).presentation).map(item => item.value);
}

export function shareLocationText(trip) {
  const pieces = [shareLaunch(trip)];
  if (trip.location) pieces.push(displayTitleText(trip.location));
  return pieces.filter(Boolean).join(" · ");
}

export function shareWeatherParts(trip) {
  const weather = trip.weatherData?.tripWindow || {};
  return [
    trip.weather,
    weatherFrontValue(trip) ? weatherFrontLabel(weatherFrontValue(trip)) : "",
    weather.temperatureC != null ? `${Math.round(weather.temperatureC)}°C air` : "",
    trip.wind || (weather.windSpeedMph != null ? `${Math.round(weather.windSpeedMph)} mph wind` : ""),
    trip.waveHeight ? `Waves ${displayStoredMeasurement(trip.waveHeight, "waveHeight")}` : "",
    trip.waterTemp ? `Water ${displayStoredMeasurement(trip.waterTemp, "waterTemperature")}` : "",
    trip.structureType ? `Structure ${trip.structureType}` : "",
    trip.waterClarity ? `Clarity ${trip.waterClarity}` : ""
  ].filter(Boolean);
}

export function shareFormatSize(fish) {
  const weight = fish?.weight ? displayStoredMeasurement(fish.weight, "fishWeight") : "";
  const length = fish?.length ? displayStoredMeasurement(fish.length, "fishLength") : "";
  return [weight, length].filter(Boolean).join(" · ");
}

export function shareDepthText(fish) {
  const depth = fish.depthDown || fish.estimatedDepth;
  if (depth) return `${depth} down`;
  if (fish.lineOut) return `${fish.lineOut} back`;
  if (fish.leadcoreColors) return `${fish.leadcoreColors} colors`;
  return "";
}

export function shareTextMeasurement(value, key) {
  if (value === null || value === undefined || value === "") return "";
  const fromUnit = unitPreference(key);
  const toUnit = unitPreference(key);
  const converted = convertedMeasurementText(value, fromUnit, toUnit);
  return `${converted} ${toUnit}`.replace(new RegExp(`\\s+${toUnit}\\s+${toUnit}$`, "i"), ` ${toUnit}`);
}

export function shareTextFishSize(fish) {
  return [
    fish.weight ? shareTextMeasurement(fish.weight, "fishWeight") : "",
    fish.length ? shareTextMeasurement(fish.length, "fishLength") : ""
  ].filter(Boolean).join(" · ");
}

export function shareTextDepth(fish) {
  const depth = fish.depthDown || fish.estimatedDepth;
  if (depth) return `${shareTextMeasurement(depth, "depth")} down`;
  if (fish.lineOut) return `${shareTextMeasurement(fish.lineOut, "depth")} back`;
  if (fish.leadcoreColors) return `${fish.leadcoreColors} colors`;
  return "";
}

export function shareStartTime(trip) {
  return trip.launchTime || "";
}

export function shareEndTime(trip) {
  return trip.linesPulledTime || "";
}

export function shareOverviewItems(trip) {
  const directions = [...new Set((trip.catches || []).map((fish) => fish.direction).filter(Boolean))].join(", ");
  const fows = (trip.catches || []).map((fish) => shareNumber(fish.fowCaught || fish.waterDepth)).filter((value) => value != null);
  const items = [
    ["Direction", directions],
    ["Water depth", fows.length ? `${Math.round(Math.min(...fows))}–${Math.round(Math.max(...fows))}` : ""]
  ];
  return items.filter(([, value]) => value);
}

export function shareStatTime(value) {
  const formatted = formatTimelineDisplayTime(value);
  return timeFormatPreference() === "12" ? formatted.replace(/\s(?:AM|PM)$/, "") : formatted;
}

export function shareMetricData(trip) {
  const landed = (trip.catches || []).reduce((sum, fish) => sum + catchQuantity(fish), 0);
  const misses = (trip.lostFish || []).reduce((sum, fish) => sum + catchQuantity(fish), 0);
  const encounters = landed + misses;
  const hours = Number(tripHours(trip)) || 0;
  return {
    landed,
    misses,
    encounters,
    hours
  };
}

export function shareConditionItems(trip) {
  const weather = trip.weatherData?.tripWindow || {};
  const items = [
    ["Weather", trip.weather],
    ["Weather front", weatherFrontValue(trip) ? weatherFrontLabel(weatherFrontValue(trip)) : ""],
    ["Wind", trip.wind || (weather.windSpeedMph != null ? `${Math.round(weather.windSpeedMph)} mph` : "")],
    ["Water temp", trip.waterTemp ? displayStoredMeasurement(trip.waterTemp, "waterTemperature") : ""],
    ["Structure", trip.structureType],
    ["Waves", trip.waveHeight ? displayStoredMeasurement(trip.waveHeight, "waveHeight") : ""],
    ["Air temp", weather.temperatureC != null ? `${Math.round(weather.temperatureC)}°C` : ""],
    ["Clarity", trip.waterClarity]
  ];
  return items.filter(([, value]) => value);
}

export function shareTimelineHtml(trip) {
  if (!shareChecked("shareShowTimeline")) return "";
  const events = shareEventRecords(trip);
  const rows = joinHtml(events.map((fish, index) => {
    const { lureId, flasherId, presentation } = shareLineRecord(trip, fish);
    const count = catchQuantity(fish);
    return html`<tr class="status-${fish.eventType.toLowerCase()}">
      <td>${index + 1}</td>
      <td>${fish.time ? formatTimelineDisplayTime(fish.time) : "—"}</td>
      <td class="report-timeline-result">${fish.eventType}${count !== 1 ? ` ×${count}` : ""}</td>
      <td>${fish.species || fish.possibleSpecies || "Fish"}</td>
      <td>${shareFormatSize(fish) || "—"}</td>
      <td>${shareFow(fish.fowCaught || fish.waterDepth) || "—"}</td>
      <td>${presentation || "—"}</td>
      <td>${shareDepthText(fish) || "—"}</td>
      <td>${fish.gpsSpeed ? displayStoredMeasurement(fish.gpsSpeed, "speed") : "—"}</td>
      <td>${lureName(lureId) || "—"}</td>
      <td>${flasherName(flasherId) || "—"}</td>
    </tr>`;
  }), "");
  return html`<section class="report-timeline report-timeline-grid"><div class="report-section-heading"><h4>Trip Timeline</h4></div><table><colgroup><col class="timeline-number" /><col class="timeline-time" /><col class="timeline-result" /><col class="timeline-species" /><col class="timeline-size" /><col class="timeline-fow" /><col class="timeline-method" /><col class="timeline-depth" /><col class="timeline-speed" /><col class="timeline-lure" /><col class="timeline-flasher" /></colgroup><thead><tr><th>#</th><th>Time</th><th>Result</th><th>Species</th><th>Size</th><th>Water depth</th><th>Method</th><th>Depth</th><th>Speed</th><th>Lure</th><th>Flasher</th></tr></thead><tbody>${rows || html`<tr><td colspan="11" class="report-timeline-empty">No events recorded</td></tr>`}</tbody></table></section>`;
}

export function shareReportHtml(trip) {
  const theme = shareAppearanceTheme();
  const headline = shareControl("shareTripHeadline")?.value.trim() || `${shareLaunch(trip)} fishing report`;
  const subtitle = shareControl("shareTripSubtitle")?.value.trim() || "";
  const metrics = shareMetricData(trip);
  const biggest = shareBiggestFish(trip);
  const bestLures = shareBestLures(trip);
  const bestFlashers = shareBestFlashers(trip);
  const bestMethods = shareBestMethods(trip);
  const bestLurePhoto = (state.lures || []).find((lure) => bestLures.includes(lure.name) && sharePhotoUrl(lure));
  const bestFlasherPhoto = (state.flashers || []).find((flasher) => bestFlashers.includes(flasher.name) && sharePhotoUrl(flasher));
  const showBestLure = shareChecked("shareShowBestLure") && bestLures.length;
  const showBestFlasher = shareChecked("shareShowBestFlasher") && bestFlashers.length;
  const selectedPhoto = shareSelectedPhoto();
  const heroUrl = sharePhotoUrl(selectedPhoto);
  const heroFallback = selectedPhoto ? previewImage(selectedPhoto) : "";
  const hero = heroUrl
    ? html`<figure class="report-hero"><img src="${heroUrl}" data-fallback="${heroFallback}" alt="Selected trip photo" /></figure>`
    : "";
  const overview = shareOverviewItems(trip);
  const conditionItems = shareChecked("shareShowConditions") ? shareConditionItems(trip) : [];
  const showHighlights = shareChecked("shareShowHighlights");
  const species = shareSpecies(trip);
  const biggestSize = biggest ? shareFormatSize(biggest) || (biggest.shaker ? "Shaker" : "Size not logged") : "";
  const biggestLabel = biggest ? [biggestSize, biggest.species || "Fish"].filter(Boolean).join(" ") : "No landed fish";
  const fishPerHour = metrics.hours ? trimNumber(metrics.landed / metrics.hours) : "Not logged";
  const startTime = shareStartTime(trip);
  const startHeaderTime = startTime ? shareStatTime(startTime) : "";
  const biggestWeight = biggest ? shareFormatSize(biggest) : "Not logged";
  const fowRange = overview.find(([label]) => label === "Water depth")?.[1] || "Not logged";
  const headerMeta = [
    formatDate(trip.date),
    startHeaderTime,
    shareLocationText(trip)
  ].filter(Boolean).join(" · ");
  const topMetrics = [
    ["shareStatLanded", "Landed", metrics.landed],
    ["shareStatMissed", "Lost", metrics.misses],
    biggest ? ["shareStatBiggest", "Biggest fish", biggestWeight] : null,
    ["shareStatRate", "Fish / hr", fishPerHour],
    ["shareStatHours", "Hours", trimNumber(metrics.hours)],
    ["shareStatFow", "Water depth", fowRange]
  ].filter(Boolean).filter(([controlId]) => shareChecked(controlId));
  const highlightItems = [
    ["Biggest fish", biggestLabel],
    ["Best presentation", bestMethods.join(" / ")]
  ].filter(([, value]) => value);
  const notesText = shareChecked("shareShowNotes") ? displaySentenceText(trip.notes || "") : "";
  const notes = notesText ? html`<section class="report-notes"><h4>Trip Notes</h4><p>${notesText}</p></section>` : "";
  const branding = html`<footer>Fishing Logbook</footer>`;
  return html`<article class="share-report layout-${activeLayout} theme-${theme}" data-dynamic="true" style="--report-accent:${shareControl("shareTripAccent")?.value || "#42c98a"};--report-bg:${shareControl("shareTripBackground")?.value || "#131b24"};--report-text:${shareControl("shareTripTextColor")?.value || "#edf3f8"};--report-surface-2:${shareControl("shareTripCardBackground")?.value || "#141f29"}">
    <p class="report-masthead">${layouts[activeLayout].name} / Fishing Logbook</p>
    <header class="report-header">
      <div class="report-title"><p class="report-meta">${headerMeta}</p><h3>${headline}</h3>${subtitle ? html`<p class="report-subtitle">${subtitle}</p>` : ""}</div>
      ${hero}
    </header>
    ${topMetrics.length ? html`<section class="report-metrics" style="--report-metric-count:${topMetrics.length}">${joinHtml(topMetrics.map(([, label, value]) => html`<div${label === "Start / end" ? html` class="report-metric-time"` : ""}><strong>${String(value)}</strong><span>${label}</span></div>`), "")}</section>` : ""}
    <div class="report-body">${notes}</div>
    ${shareTimelineHtml(trip)}
    ${(conditionItems.length || showHighlights) ? html`<section class="report-highlights${conditionItems.length && showHighlights ? "" : " is-single"}">
      ${conditionItems.length ? html`<section class="report-highlight-group report-conditions"><h4>Conditions</h4><dl>${joinHtml(conditionItems.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value || "Not logged"}</dd></div>`), "")}</dl></section>` : ""}
      ${showHighlights ? html`<section class="report-highlight-group"><h4>Trip Highlights</h4><dl>${highlightItems.length ? joinHtml(highlightItems.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value || "Not logged"}</dd></div>`), "") : html`<div><dd>No highlights logged</dd></div>`}</dl>${species.length ? html`<table class="report-species-table"><thead><tr><th>Species</th><th>Count</th></tr></thead><tbody>${joinHtml(species.map(([name, count]) => html`<tr><td>${name}</td><td>${String(count)}</td></tr>`), "")}</tbody></table>` : ""}</section>` : ""}
    </section>` : ""}
    ${(showBestLure || showBestFlasher) ? html`<section class="report-best-gear-row">
      ${showBestLure ? html`<section class="report-best-gear-section"><div class="report-best-gear-copy"><h4>Best lure</h4><p>${bestLures.join(" / ")}</p></div>${bestLurePhoto ? html`<figure class="report-best-lure-photo" style="--best-lure-rotation:${shareBestLurePhotoFlipped ? "-90deg" : "90deg"}"><img src="${sharePhotoUrl(bestLurePhoto)}" alt="${bestLurePhoto.name}" /></figure>` : ""}</section>` : ""}
      ${showBestFlasher ? html`<section class="report-best-gear-section"><div class="report-best-gear-copy"><h4>Best flasher</h4><p>${bestFlashers.join(" / ")}</p></div>${bestFlasherPhoto ? html`<figure class="report-best-lure-photo"><img src="${sharePhotoUrl(bestFlasherPhoto)}" alt="${bestFlasherPhoto.name}" /></figure>` : ""}</section>` : ""}
    </section>` : ""}
    ${branding}
  </article>`;
}

export function shareFormatEventSentence(trip, fish, index) {
  const details = [];
  const { lureId, flasherId, presentation } = shareLineRecord(trip, fish);
  if (shareChecked("shareTextTimelineTime") && fish.time) details.push(formatTimelineDisplayTime(fish.time));
  if (shareChecked("shareTextTimelineWaterDepth") && (fish.fowCaught || fish.waterDepth)) {
    details.push(`${shareTextMeasurement(shareFow(fish.fowCaught || fish.waterDepth), "depth")} water depth`);
  }
  if (shareChecked("shareTextTimelineMethod") && presentation) details.push(displayTitleText(presentation));
  const depth = shareTextDepth(fish);
  if (shareChecked("shareTextTimelineDepth") && depth) details.push(depth);
  if (shareChecked("shareTextTimelineSpeed") && fish.gpsSpeed) details.push(displayStoredMeasurement(fish.gpsSpeed, "speed"));
  const lure = lureName(lureId);
  if (shareChecked("shareTextTimelineLure") && lure) details.push(lure);
  const flasher = flasherName(flasherId);
  if (shareChecked("shareTextTimelineFlasher") && flasher) details.push(flasher);

  const result = [];
  if (fish.landed) {
    if (shareChecked("shareTextTimelineSpecies")) result.push(fish.shaker ? "Shaker" : displayTitleText(fish.species || "Fish"));
    if (shareChecked("shareTextTimelineSize") && shareTextFishSize(fish)) result.push(shareTextFishSize(fish));
    if (shareChecked("shareTextTimelineResult")) result.push(fish.released ? "released" : "landed");
  } else {
    if (shareChecked("shareTextTimelineResult")) result.push(fish.eventType);
    if (shareChecked("shareTextTimelineSpecies") && fish.possibleSpecies) result.push(`possible ${displayTitleText(fish.possibleSpecies)}`);
  }

  const number = shareChecked("shareTextTimelineNumber") ? `Fish ${index + 1}` : "";
  const lead = number
    ? `${number}${details.length ? ` - ${details.join(", ")}.` : " -"}`
    : (details.length ? `${details.join(", ")}.` : "");
  const count = catchQuantity(fish);
  const outcome = result.length ? `${count !== 1 ? `×${count} ` : ""}${result.join(", ")}.` : "";
  const notes = shareChecked("shareTextTimelineNotes") && fish.notes ? displaySentenceText(fish.notes) : "";
  return [lead, outcome, notes].filter(Boolean).join(" ").replace(/\.\./g, ".");
}

export function shareGroupedEventParagraphs(trip) {
  return shareEventRecords(trip, shareChecked("shareTextIncludeMisses"))
    .map((event, index) => shareFormatEventSentence(trip, event, index))
    .filter(Boolean);
}

export function shareTextReport(trip) {
  const headline = shareControl("shareTripHeadline")?.value.trim() || `${shareLaunch(trip)} fishing report`;
  const subtitle = shareControl("shareTripSubtitle")?.value.trim();
  const metrics = shareMetricData(trip);
  const startTime = shareStartTime(trip);
  const location = shareLocationText(trip);
  const intro = [`${headline} - ${formatDate(trip.date)}.`, subtitle].filter(Boolean).join("\n");
  const timing = [
    `Out of ${location}${startTime ? ` at ${formatTimelineDisplayTime(startTime)}` : ""}`,
    shareEndTime(trip) ? `back at ${formatTimelineDisplayTime(shareEndTime(trip))}` : ""
  ].filter(Boolean).join(", ");
  const timingSentence = timing ? `${timing.charAt(0).toUpperCase()}${timing.slice(1)}.` : "";
  const score = `Finished ${metrics.landed} for ${metrics.encounters}${metrics.hours ? ` over ${trimNumber(metrics.hours)} hours` : ""}.`;
  const conditions = shareChecked("shareTextShowConditions") ? shareWeatherParts(trip).join(" · ") : "";
  const notes = shareChecked("shareTextShowNotes") ? displaySentenceText(trip.notes || "") : "";
  const highlights = shareChecked("shareTextShowHighlights") ? [
    shareBestLures(trip).length ? `Best lure: ${shareBestLures(trip).join(" / ")}.` : "",
    shareBestMethods(trip).length ? `Best method: ${shareBestMethods(trip).join(" / ")}.` : ""
  ].filter(Boolean).join(" ") : "";
  const eventParagraphs = shareChecked("shareTextShowTimeline") ? shareGroupedEventParagraphs(trip) : [];

  return [
    intro,
    timingSentence,
    score,
    notes,
    conditions ? `Conditions: ${conditions}.` : "",
    highlights,
    eventParagraphs.join("\n\n")
  ].filter(Boolean).join("\n\n");
}

export function sharePreview() {
  if (!activeShareTrip) return;
  if (activeShareMode === "text") {
    if (!shareTextDirty) shareControl("shareTripTextEditor").value = shareTextReport(activeShareTrip);
    updateDraftTools();
    return;
  }
  const frame = shareControl("shareTripPreviewFrame");
  if (frame) {
    frame.classList.add("is-dynamic");
  }
  setHtml(shareControl("shareTripPreview"), shareReportHtml(activeShareTrip));
  shareFitReport();
  shareValidatePreviewImages();
  document.fonts?.ready.then(shareFitReport);
}

function updateDraftTools() {
  const text = shareControl("shareTripTextEditor").value.trim();
  const count = text ? text.split(/\s+/).length : 0;
  shareControl("sharePreviewMeta").textContent = `${count} ${count === 1 ? "word" : "words"}`;
  shareControl("shareRebuildDraft").hidden = !shareTextDirty;
  shareControl("shareDraftHint").textContent = shareTextDirty ? "Your edits are kept when settings change." : "Edit the generated report before copying or sharing it.";
}

export function shareFitReport() {
  const report = shareControl("shareTripPreview")?.querySelector(".share-report");
  if (!report) return;
  const frame = shareControl("shareTripPreviewFrame");
  const dynamic = report.dataset.dynamic === "true";
  frame?.classList.toggle("is-dynamic", dynamic);
}

export function shareValidatePreviewImages() {
  const hero = shareControl("shareTripPreview")?.querySelector(".report-hero img");
  if (hero) {
    const applyNaturalAspectRatio = () => {
      if (!hero.naturalWidth || !hero.naturalHeight) return;
      const figure = hero.closest(".report-hero");
      figure?.style.setProperty("--hero-ratio", `${hero.naturalWidth} / ${hero.naturalHeight}`);
      figure?.style.setProperty("--hero-aspect", String(hero.naturalWidth / hero.naturalHeight));
      figure?.classList.toggle("is-portrait", hero.naturalHeight > hero.naturalWidth);
      figure?.classList.toggle("is-landscape", hero.naturalWidth > hero.naturalHeight);
      requestAnimationFrame(shareFitReport);
    };
    const handleFailure = () => {
      if (hero.dataset.fallback && hero.dataset.fallbackTried !== "true") {
        hero.dataset.fallbackTried = "true";
        hero.src = hero.dataset.fallback;
        return;
      }
      hero.closest(".report-hero")?.remove();
      requestAnimationFrame(shareFitReport);
    };
    hero.addEventListener("load", applyNaturalAspectRatio);
    hero.addEventListener("error", handleFailure);
    if (hero.complete && hero.naturalWidth) applyNaturalAspectRatio();
    else if (hero.complete) handleFailure();
  }
}

export function setShareMode(mode) {
  activeShareMode = mode;
  document.querySelectorAll("[data-share-mode]").forEach((button) => {
    const selected = button.dataset.shareMode === mode;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-selected", String(selected));
  });
  document.querySelectorAll(".share-image-settings, .share-image-action").forEach((element) => {
    element.hidden = mode !== "image";
  });
  document.querySelectorAll(".share-text-settings, .share-text-action").forEach((element) => {
    element.hidden = mode !== "text";
  });
  shareControl("shareTripPreviewFrame").hidden = mode !== "image";
  shareControl("shareTripTextEditor").hidden = mode !== "text";
  shareControl("shareTripCopyImage").hidden = mode !== "image" || !(window.ClipboardItem && navigator.clipboard?.write);
  shareControl("shareTripCopyText").hidden = mode !== "text" || !navigator.clipboard?.writeText;
  shareControl("sharePreviewTitle").textContent = mode === "text" ? "Your draft" : "Image preview";
  shareControl("sharePreviewMeta").textContent = "1200 px wide";
  shareControl("shareSettingsLabel").textContent = mode === "text" ? "Text report settings" : "Customize image";
  shareControl("shareSettings").open = window.matchMedia("(min-width: 861px)").matches;
  els.shareTripDialog.querySelector(".share-trip-layout").scrollTop = 0;
  shareSetStatus("");
  sharePreview();
}

export function openTripShareStudio(trip) {
  activeShareTrip = trip;
  shareTextDirty = false;
  const options = shareFishPhotoOptions(trip);
  setHtml(shareControl("shareTripPhoto"), html`<option value="">No photo</option>${joinHtml(options.map((item, index) => html`<option value="${index}">${item.label}</option>`), "")}`);
  shareControl("shareTripPhoto").value = String(defaultSharePhotoIndex(trip));
  shareRenderAppearanceOptions();
  shareControl("shareTripTheme").value = "deep-water";
  shareControl("shareTripHeadline").value = `${shareLaunch(trip)} fishing report`;
  shareControl("shareTripSubtitle").value = "";
  shareApplyAppearance("deep-water");
  shareControl("shareTripAppearanceName").value = "";
  shareBestLurePhotoFlipped = false;
  layoutOptions = {};
  setHtml(shareControl("shareLayoutChoices"), joinHtml(Object.entries(layouts).map(([id, layout]) => html`<label class="share-layout-card">
    <input type="radio" name="shareLayout" value="${id}" ${id === "journal" ? html`checked` : ""} />
    <i class="layout-mark mark-${id}" aria-hidden="true"><i></i><i></i>${id === "scorecard" ? html`<i></i>` : ""}</i>
    <strong>${layout.name}</strong></label>`), ""));
  selectLayout("journal");
  shareControl("shareSettings").querySelectorAll("details").forEach(details => { details.open = false; });
  [
    ["shareTextShowNotes", true],
    ["shareTextShowConditions", true],
    ["shareTextShowHighlights", true],
    ["shareTextShowTimeline", true],
    ["shareTextIncludeMisses", true],
    ["shareTextTimelineNumber", true],
    ["shareTextTimelineTime", true],
    ["shareTextTimelineResult", true],
    ["shareTextTimelineSpecies", true],
    ["shareTextTimelineSize", true],
    ["shareTextTimelineWaterDepth", true],
    ["shareTextTimelineMethod", true],
    ["shareTextTimelineDepth", true],
    ["shareTextTimelineSpeed", true],
    ["shareTextTimelineLure", true],
    ["shareTextTimelineFlasher", true],
    ["shareTextTimelineNotes", true]
  ].forEach(([id, checked]) => {
    shareControl(id).checked = checked;
  });
  setShareMode("image");
  els.shareTripDialog.showModal();
}

export function shareSetStatus(message, type = "") {
  const status = shareControl("shareTripStatus");
  if (!status) return;
  status.textContent = message;
  status.dataset.type = type;
}

export async function shareWithStatus(button, action, successMessage) {
  const original = button.textContent;
  button.disabled = true;
  button.classList.add("is-loading");
  shareSetStatus("Preparing report…");
  try {
    await action();
    shareSetStatus(successMessage, "success");
  } catch (error) {
    console.error("Share Trip export failed", error);
    shareSetStatus(error?.message || "Export failed. Please try again.", "error");
  } finally {
    button.disabled = false;
    button.classList.remove("is-loading");
    button.textContent = original;
  }
}

export async function shareReportCanvas() {
  const report = shareControl("shareTripPreview")?.querySelector(".share-report");
  if (!report) throw new Error("The report preview is unavailable.");
  await document.fonts?.ready;
  await Promise.all([...report.querySelectorAll("img")].map((image) => {
    if (image.complete) return Promise.resolve();
    return new Promise((resolve) => {
      image.addEventListener("load", resolve, { once: true });
      image.addEventListener("error", resolve, { once: true });
    });
  }));
  shareFitReport();
  const scale = SHARE_REPORT_WIDTH / report.getBoundingClientRect().width;
  const targetHeight = Math.ceil(report.getBoundingClientRect().height * scale);
  const canvas = await html2canvas(report, {
    backgroundColor: null,
    scale,
    useCORS: true,
    allowTaint: false,
    logging: false,
    width: report.getBoundingClientRect().width,
    height: report.getBoundingClientRect().height
  });
  if (canvas.width === SHARE_REPORT_WIDTH && canvas.height === targetHeight) return canvas;
  const exact = document.createElement("canvas");
  exact.width = SHARE_REPORT_WIDTH;
  exact.height = targetHeight;
  exact.getContext("2d").drawImage(canvas, 0, 0, SHARE_REPORT_WIDTH, targetHeight);
  return exact;
}

export function shareDownloadBlob(blob, extension) {
  const link = document.createElement("a");
  link.download = `trip-report-${activeShareTrip?.date || "share"}.${extension}`;
  link.href = URL.createObjectURL(blob);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export async function shareDownloadImage(format) {
  const canvas = await shareReportCanvas();
  const mime = format === "jpg" ? "image/jpeg" : "image/png";
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, format === "jpg" ? 0.93 : 1));
  if (!blob) throw new Error("The report image could not be created.");
  shareDownloadBlob(blob, format);
}

export async function shareCopyImage() {
  if (!(window.ClipboardItem && navigator.clipboard?.write)) throw new Error("Copy Image is not supported in this browser.");
  const canvas = await shareReportCanvas();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

export async function shareCopyText() {
  if (!navigator.clipboard?.writeText) throw new Error("Copy Text is not supported in this browser.");
  const editor = shareControl("shareTripTextEditor");
  await navigator.clipboard.writeText(editor.value);
}

export function shareDownloadText() {
  const blob = new Blob([shareControl("shareTripTextEditor").value], { type: "text/plain;charset=utf-8" });
  shareDownloadBlob(blob, "txt");
}

export async function shareDownloadTripArchive() {
  if (!activeShareTrip?.id) throw new Error("This trip is no longer available to share.");
  if (location.protocol === "file:") throw new Error("Shared Trip ZIP export needs the app server to be running.");
  const response = await fetch(`/api/trips/${encodeURIComponent(activeShareTrip.id)}/shared-archive`);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "Could not prepare the Shared Trip ZIP.");
  }
  const blob = await response.blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `shared-trip-${activeShareTrip.date || "share"}.trip`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export async function saveShareAppearancePreset() {
  const name = shareControl("shareTripAppearanceName")?.value.trim();
  if (!name) {
    shareSetStatus("Name the appearance before saving.", "error");
    return;
  }
  const existing = shareAppearancePresets();
  const match = existing.find((preset) => preset.name.toLowerCase() === name.toLowerCase());
  const id = match?.id || `appearance-${Date.now()}`;
  const preset = {
    id,
    name,
    theme: shareAppearanceTheme() === "clean-light" ? "clean-light" : "deep-water",
    accent: shareColor(shareControl("shareTripAccent")?.value, "#42c98a"),
    background: shareColor(shareControl("shareTripBackground")?.value, "#131b24"),
    textColor: shareColor(shareControl("shareTripTextColor")?.value, "#edf3f8"),
    cardBackground: shareColor(shareControl("shareTripCardBackground")?.value, "#141f29")
  };
  try {
    await updateSettings((settings) => {
      settings.shareAppearancePresets = [...existing.filter((item) => item.id !== id), preset];
    });
    shareRenderAppearanceOptions(`preset:${id}`);
    shareControl("shareTripAppearanceName").value = "";
    shareSetStatus("Appearance saved.", "success");
    sharePreview();
  } catch (error) {
    shareSetStatus("Appearance could not be saved.", "error");
  }
}

export function setup() {
  const form = shareControl("shareTripForm");
  form?.addEventListener("submit", event => event.preventDefault());
  form?.addEventListener("input", ({ target }) => {
    if (target.name === "shareLayout") selectLayout(target.value);
    if (target.type === "checkbox" && target.closest(".share-image-settings")) {
      (layoutOptions[activeLayout] ??= {})[target.id] = target.checked;
    }
    if (target.id === "shareTripTheme") shareApplyAppearance(target.value);
    if (target.id !== "shareTripAppearanceName") sharePreview();
  });
  shareControl("shareRebuildDraft")?.addEventListener("click", () => {
    shareTextDirty = false;
    sharePreview();
    shareControl("shareTripTextEditor").focus();
  });

  shareControl("shareTripTextEditor")?.addEventListener("input", () => {
    shareTextDirty = true;
    updateDraftTools();
  });

  document.querySelectorAll("[data-share-mode]").forEach((button) => button.addEventListener("click", () => setShareMode(button.dataset.shareMode)));

  shareControl("shareTripDownloadPng")?.addEventListener("click", (event) => shareWithStatus(event.currentTarget, () => shareDownloadImage("png"), "PNG downloaded"));

  shareControl("shareTripDownloadJpg")?.addEventListener("click", (event) => shareWithStatus(event.currentTarget, () => shareDownloadImage("jpg"), "JPG downloaded"));

  shareControl("shareTripCopyImage")?.addEventListener("click", (event) => shareWithStatus(event.currentTarget, shareCopyImage, "Image copied"));

  shareControl("shareTripCopyText")?.addEventListener("click", (event) => shareWithStatus(event.currentTarget, shareCopyText, "Text copied"));

  shareControl("shareTripDownloadText")?.addEventListener("click", (event) => shareWithStatus(event.currentTarget, async () => shareDownloadText(), "Text downloaded"));

  shareControl("shareTripDownloadArchive")?.addEventListener("click", (event) => shareWithStatus(event.currentTarget, shareDownloadTripArchive, "Shared Trip ZIP downloaded"));

  shareControl("shareSaveAppearance")?.addEventListener("click", saveShareAppearancePreset);

  shareControl("shareFlipBestLurePhoto")?.addEventListener("click", () => {
    shareBestLurePhotoFlipped = !shareBestLurePhotoFlipped;
    sharePreview();
  });

}
