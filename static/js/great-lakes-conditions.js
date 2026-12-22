import { setupWind, refreshWind, windReading, windSpeedLabel } from "./wind.js";
import { html, insertHtml, joinHtml, setHtml } from "./html.js";
import { L } from "./vendor.js";
import { createWebGLParticleRenderer } from "./webgl-particle-renderer.js";
import { state, ui } from "./app-state.js";
import { convertUnitValue, currentChopRanges, formatMapUnitValue as formatUnitValue, mapUnitPreference as unitPreference } from "./app-units.js";
import { depthRangeLabel, showWaterColumnDialog, thermoclineBand, thicknessLabel } from "./water-column.js";
import { WAVE_DEFAULT_MAX_METERS, WIND_DEFAULT_MAX_METERS_PER_SECOND, SMOOTH_PALETTE_LAYERS, createPaletteFilter, fitPaletteToView, paletteGradient, paletteOverlays, savedTemperatureColorMode, setTemperatureColorMode, waveStops, windStops } from "./great-lakes-palette.js";
import { currentPixelsPerFrame, dramaticParticleSpeed } from "./particle-speed.js";
import { currentProfileActionHtml, directionIconHtml, profileActionHtml, readingHtml } from "./cards.js";
import { locale, translate } from "./language.js";
import {
  clearGreatLakesAnimationVisuals,
  greatLakesAnimationActive,
  greatLakesAnimationForecastHour,
  greatLakesAnimationPointParams,
  greatLakesTimelineHtml,
  loadGreatLakesAnimation,
  setupGreatLakesTimeline,
  syncTimelineControls,
  stopGreatLakesAnimation
} from "./great-lakes-animation.js";

// NOAA Great Lakes OFS map layers. Temperature, thermocline depth, current
// speed, and wave height are server-rendered rasters clipped to NOAA's water
// mask; currents add an animated particle flow (or static arrows) on top of
// the speed shading, and waves show animated travel or static direction arrows.
export let greatLakesConditionsControl = null;
export let greatLakesConditionsLayer = null;
export let greatLakesConditionsRequest = null;
export let greatLakesActiveLayer = "";
export let greatLakesRasterReloadTimer = null;
export let greatLakesParticleLayer = null;
export let greatLakesLoadedModelsKey = "";
export let greatLakesLoadRevision = 0;
export const GREAT_LAKES_CLIENT_CACHE_MS = 10 * 60 * 1000;
export const GREAT_LAKES_MAX_FORECAST_HOUR = 120;
export const GREAT_LAKES_MAX_DEPTH_METERS = 1040 * 0.3048;
export const GREAT_LAKES_DEPTH_SLIDER_MAX = 1000;
export const GREAT_LAKES_FORECAST_PRESETS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 12, 24, 48]);
export const GREAT_LAKES_LAYER_STORAGE_KEY = "logbook.greatLakesLayer";
export const GREAT_LAKES_LAYER_OPTIONS = Object.freeze([
  ["temperature", "Water temperature"],
  ["bottom-temperature", "Bottom temperatures"],
  ["air-temperature", "Air temperature"],
  ["radar", "Weather radar"],
  ["target-temperature", "Target-temperature depth"],
  ["thermocline", "Thermocline depth"],
  ["currents", "Underwater currents"],
  ["waves", "Waves"],
  ["wind", "Wind forecast"],
  ["upwelling", "Upwelling & downwelling"],
  ["", "None"]
]);
export const DEFAULT_GREAT_LAKES_LAYER = "temperature";
export const GREAT_LAKES_CLIENT_CACHE_LIMIT = 12;
export const greatLakesPayloadCache = new Map();
let airTemperatureForecastMetadata = null;
let radarForecastMetadata = null;

export function airTemperatureRasters(payload) {
  if (greatLakesControlValue("air-coverage") === "lakes" && payload?.metadata?.lakeCoverageAvailable === false) {
    throw new Error("NOAA HRRR lake coverage is unavailable. Choose Region coverage or try again later.");
  }
  return (greatLakesControlValue("air-coverage") === "lakes" ? payload?.lakeRasters : payload?.rasters) || [];
}

export function syncAirTemperatureForecast(metadata) {
  airTemperatureForecastMetadata = metadata;
  if (greatLakesControlValue("layer") === "air-temperature") syncGreatLakesLayerControls();
}

export function syncRadarForecast(metadata) {
  radarForecastMetadata = metadata;
  if (greatLakesControlValue("layer") === "radar") syncGreatLakesLayerControls();
}

function airTemperatureHours() {
  const horizon = Number(airTemperatureForecastMetadata?.maxForecastHour);
  const maximum = Number.isFinite(horizon) ? Math.max(0, Math.min(48, horizon)) : 48;
  const hours = airTemperatureForecastMetadata?.forecastHours;
  return Array.isArray(hours)
    ? [...new Set(hours.filter((hour) => Number.isInteger(hour) && hour >= 0 && hour <= maximum))].sort((a, b) => a - b)
    : Array.from({ length: Math.floor(maximum) + 1 }, (_, hour) => hour);
}

function nearestAirTemperatureHour(hour) {
  return airTemperatureHours().reduce((best, value) => Math.abs(value - hour) < Math.abs(best - hour) ? value : best, airTemperatureHours()[0] ?? 0);
}

export function cachedGreatLakesPayload(key) {
  const now = Date.now();
  for (const [storedKey, entry] of greatLakesPayloadCache) {
    if (now - entry.createdAt >= GREAT_LAKES_CLIENT_CACHE_MS) greatLakesPayloadCache.delete(storedKey);
  }
  const entry = greatLakesPayloadCache.get(key);
  if (!entry) return null;
  greatLakesPayloadCache.delete(key);
  greatLakesPayloadCache.set(key, entry);
  return entry.payload;
}

export function cacheGreatLakesPayload(key, payload) {
  cachedGreatLakesPayload(key);
  greatLakesPayloadCache.set(key, { payload, createdAt: Date.now() });
  while (greatLakesPayloadCache.size > GREAT_LAKES_CLIENT_CACHE_LIMIT) {
    greatLakesPayloadCache.delete(greatLakesPayloadCache.keys().next().value);
  }
}

export const WIND_PARTICLE_COLOR_STORAGE_KEY = "glc.WindParticleColor";
export const CURRENT_BACKGROUND_STORAGE_KEY = "logbook.greatLakesCurrentBackground";
export const FLOW_COLOR_STORAGE_KEY = "logbook.greatLakesFlowColor";
// "speed" colours each flow line by its current speed (the speed legend's palette).
export const FLOW_COLOR_BY_SPEED = "speed";
export const FLOW_COLOR_OPTIONS = Object.freeze([
  [FLOW_COLOR_BY_SPEED, "By current speed"], ["#ffffff", "White"], ["#111827", "Black"], ["#9ca3af", "Grey"],
  ["#ef4444", "Red"], ["#2563eb", "Blue"], ["#facc15", "Yellow"], ["#22c55e", "Green"]
]);
export const DEFAULT_WIND_PARTICLE_COLOR = "#67e8f9";
export const WIND_PARTICLE_COLOR_OPTIONS = Object.freeze([
  [DEFAULT_WIND_PARTICLE_COLOR, "Cyan"], ...FLOW_COLOR_OPTIONS.filter(([value]) => value !== FLOW_COLOR_BY_SPEED),
  ["#ffd700", "Gold"], ["#a855f7", "Purple"], ["#ec4899", "Pink"]
]);
export const CURRENT_BACKGROUND_OPTIONS = Object.freeze([["speed", "Current speed"], ["temperature", "Water temperature"], ["none", "None (map only)"]]);
export const DEFAULT_FLOW_COLOR = "#ffffff";
export let greatLakesFlowColor = DEFAULT_FLOW_COLOR;
export const WAVE_DISPLAY_STORAGE_KEY = "logbook.greatLakesWaveDisplay";
export let greatLakesWaveArrowLayer = null;
// Currents use one fixed raster resolution, so a temperature background
// matches it and does not need reloading (and restarting the flow) on zoom.
export const CURRENT_BACKGROUND_RESOLUTION = 512;
// One drawing per layer, forecast time, and depth: every lake at full detail.
// The server draws exactly this ahead of time, and the map never has to ask
// again when the view changes.
export const GREAT_LAKES_ALL_MODELS = Object.freeze(["LSOFS", "LMHOFS", "LEOFS", "LOOFS"]);
export const GREAT_LAKES_LAYER_RESOLUTION = 512;

export let targetTemperatureC = 80 / 9;
let targetDepthBounds = null;
let targetSurfaceTemperatureBounds = null;
let targetSurfaceTemperatureRangeState = "loading";

function targetTemperatureInputBounds() {
  if (!targetSurfaceTemperatureBounds) return null;
  const minC = Math.max(0, targetSurfaceTemperatureBounds.minC);
  const maxC = Math.min(30, targetSurfaceTemperatureBounds.maxC);
  return minC <= maxC ? { minC, maxC } : null;
}

export function setTargetTemperature(value) {
  if (Number.isFinite(value) && value >= 0 && value <= 30) {
    const bounds = targetTemperatureInputBounds();
    targetTemperatureC = bounds ? Math.max(bounds.minC, Math.min(bounds.maxC, value)) : value;
  }
  syncTargetTemperatureUnits();
}

export function syncTargetTemperatureUnits() {
  const input = document.querySelector("[data-gl-target-temperature]");
  if (!input) return;
  const fahrenheit = !state || unitPreference("waterTemperature") === "F";
  const bounds = targetTemperatureInputBounds();
  const minC = bounds?.minC ?? 0;
  const maxC = bounds?.maxC ?? 30;
  input.min = String(Number((fahrenheit ? minC * 1.8 + 32 : minC).toFixed(6)));
  input.max = String(Number((fahrenheit ? maxC * 1.8 + 32 : maxC).toFixed(6)));
  input.step = "any";
  input.disabled = !bounds;
  if (bounds) targetTemperatureC = Math.max(minC, Math.min(maxC, targetTemperatureC));
  input.value = String(Number((fahrenheit ? targetTemperatureC * 1.8 + 32 : targetTemperatureC).toFixed(2)));
  document.querySelector("[data-gl-target-unit]").textContent = fahrenheit ? "°F" : "°C";
  setTargetTemperatureLegendRange(targetDepthBounds);
  renderTargetTemperatureSurfaceRange();
}

export const GREAT_LAKES_MODEL_BOUNDS = {
  LSOFS: [[46.0, -93.5], [49.4, -83.5]],
  LMHOFS: [[41.2, -88.5], [46.8, -80.0]],
  LEOFS: [[41.0, -84.8], [43.5, -78.3]],
  LOOFS: [[42.4, -80.4], [44.7, -75.3]]
};
export const GREAT_LAKE_VIEWS = {
  Superior: { center: [47.7, -87.5], zoom: 7, models: ["LSOFS"] },
  Michigan: { center: [43.8, -87.1], zoom: 7, models: ["LMHOFS"] },
  Huron: { center: [44.8, -82.8], zoom: 7, models: ["LMHOFS"] },
  Erie: { center: [42.2, -81.7], zoom: 8, models: ["LEOFS"] },
  Ontario: { center: [43.7, -77.9], zoom: 8, models: ["LOOFS"] }
};

// "Past 90 days": the website keeps four samples a day of "Now" (never
// forecasts). The map shows only timestamps returned by its history index.
// Past maps, point readings, and stations are fetched from the website.
export const HISTORY_FORECAST_VALUE = "history";
const HOUR_MS = 3600 * 1000;
export let greatLakesHistoryIndex = null;
export let greatLakesHistoryMs = null;
let greatLakesHistoryIndexAt = 0;
// The website's index is fetched when entering "Past 90 days" and refreshed while viewing it.
const HISTORY_INDEX_MAX_AGE_MS = 2 * 60 * 1000;

const CALENDAR_ICON = html`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4m8-4v4"/></svg>`;

function savedHistoryDays(index = greatLakesHistoryIndex) {
  const days = Number(index?.days);
  return Number.isFinite(days) && days > 0 ? days : 90;
}

function savedHistorySampleHours(index = greatLakesHistoryIndex) {
  const hours = Number(index?.sampleEveryHours);
  return Number.isFinite(hours) && hours > 0 ? hours : 6;
}

function savedHistoryStepLabel(hours, direction) {
  const amount = hours === 1 ? translate("One hour") : `${hours} ${translate("hours")}`;
  return `${amount} ${translate(direction < 0 ? "earlier" : "later")}`;
}

export function greatLakesHistoryHtml() {
  const step = (hours, label, symbol) => html`<button type="button" data-gl-history-step="${hours}" aria-label="${label}" title="${label}">${symbol}</button>`;
  const sampleStep = (direction, symbol) => {
    const hours = direction * savedHistorySampleHours();
    const label = savedHistoryStepLabel(Math.abs(hours), direction);
    return html`<button type="button" data-gl-history-step="${hours}" data-gl-history-sample="${direction}" aria-label="${label}" title="${label}">${symbol}</button>`;
  };
  return html`<div class="great-lakes-history" data-gl-history-controls>
    <div class="great-lakes-history-picker">
      ${step(-24, translate("One day earlier"), "«")}${sampleStep(-1, "‹")}
      <button type="button" class="great-lakes-history-when" data-gl-history-open aria-expanded="false" aria-controls="greatLakesHistoryCalendar" aria-label="${translate("Choose a saved date and time")}"><span data-gl-history-label>${translate("Choose a time")}</span>${CALENDAR_ICON}</button>
      ${sampleStep(1, "›")}${step(24, translate("One day later"), "»")}
    </div>
    <div class="great-lakes-history-calendar" id="greatLakesHistoryCalendar" data-gl-history-calendar hidden></div>
  </div>`;
}

export function greatLakesHistoryMode() {
  return greatLakesControlValue("forecast") === HISTORY_FORECAST_VALUE;
}

export function historyIso(milliseconds) {
  return new Date(milliseconds).toISOString().replace(/\.\d{3}Z$/, "Z");
}

// The selected past sample (ISO 8601), or null when showing "Now" or a forecast.
export function greatLakesHistoryTime() {
  return greatLakesHistoryMode() && Number.isFinite(greatLakesHistoryMs) ? historyIso(greatLakesHistoryMs) : null;
}

// Spread into API calls: `{ time }` for a past hour, nothing otherwise.
export function greatLakesTimeParams() {
  const time = greatLakesHistoryTime();
  return time ? { time } : {};
}

// Saved hours (milliseconds, oldest first) that have a map of `layer`.
export function historyHours(index, layer = "") {
  return (index?.hours || [])
    .filter((hour) => !layer || (hour.layers || []).includes(layer))
    .map((hour) => Date.parse(hour.time))
    .filter(Number.isFinite)
    .sort((first, second) => first - second);
}

export function nearestHistoryHour(hours, target) {
  if (!hours.length) return null;
  return hours.reduce((best, hour) => Math.abs(hour - target) < Math.abs(best - target) ? hour : best, hours[0]);
}

// Move by `stepHours`, landing on the saved hour nearest that time (always moving, if there is anywhere to go).
export function stepHistoryHour(hours, current, stepHours) {
  const ahead = hours.filter((hour) => (stepHours > 0 ? hour > current : hour < current));
  if (!ahead.length) return current;
  return nearestHistoryHour(ahead, current + stepHours * HOUR_MS);
}

const pad = (value) => String(value).padStart(2, "0");

// A local calendar day, "2026-10-05".
export function localDayKey(milliseconds) {
  const date = new Date(milliseconds);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Saved hours grouped by local day: Map of day key to that day's hours, oldest first.
export function historyDays(hours) {
  const days = new Map();
  hours.forEach((hour) => {
    const key = localDayKey(hour);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(hour);
  });
  return days;
}

const monthStart = (milliseconds) => {
  const date = new Date(milliseconds);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
};
const shiftMonth = (start, months) => {
  const date = new Date(start);
  return new Date(date.getFullYear(), date.getMonth() + months, 1).getTime();
};

// The calendar of saved days: only days with a saved hour can be picked; the chosen day lists its hours.
export function historyCalendarHtml(hours, { month, day, selected } = {}) {
  if (!hours.length) return html`<p class="gl-cal-empty">${translate("No saved hours yet.")}</p>`;
  const days = historyDays(hours);
  const shownMonth = Number.isFinite(month) ? month : monthStart(selected ?? hours[hours.length - 1]);
  const firstMonth = monthStart(hours[0]), lastMonth = monthStart(hours[hours.length - 1]);
  const first = new Date(shownMonth);
  const blanks = first.getDay();
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const selectedDay = Number.isFinite(selected) ? localDayKey(selected) : "";
  const today = localDayKey(Date.now());
  const weekdays = joinHtml(Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(locale(), { weekday: "short" }).format(new Date(2026, 0, 4 + index))).map((name) => html`<span class="gl-cal-dow" aria-hidden="true">${name}</span>`), "");
  const cells = [];
  for (let blank = 0; blank < blanks; blank += 1) cells.push(html`<span aria-hidden="true"></span>`);
  for (let date = 1; date <= daysInMonth; date += 1) {
    const time = new Date(first.getFullYear(), first.getMonth(), date).getTime();
    const key = localDayKey(time);
    const saved = days.get(key);
    const classes = ["gl-cal-day", saved ? "has-data" : "", key === day ? "is-open" : "", key === selectedDay ? "is-selected" : "", key === today ? "is-today" : ""].filter(Boolean).join(" ");
    const label = new Date(time).toLocaleDateString(locale(), { weekday: "long", month: "long", day: "numeric" });
    cells.push(saved
      ? html`<button type="button" class="${classes}" data-gl-cal-day="${key}" aria-label="${label}, ${translate("{count} saved {hours}").replace("{count}", String(saved.length)).replace("{hours}", translate(saved.length === 1 ? "hour" : "hours"))}"${key === day ? html` aria-pressed="true"` : ""}>${date}</button>`
      : html`<button type="button" class="${classes}" disabled aria-label="${label}, ${translate("nothing saved")}">${date}</button>`);
  }
  const monthLabel = first.toLocaleDateString(locale(), { month: "long", year: "numeric" });
  const dayHours = day ? days.get(day) || [] : [];
  const hourList = dayHours.length ? html`<div class="gl-cal-hours">
      <span class="gl-cal-hours-title">${new Date(dayHours[0]).toLocaleDateString(locale(), { weekday: "long", month: "short", day: "numeric" })}</span>
      <div class="gl-cal-hour-grid">${joinHtml(dayHours.map((hour) => html`<button type="button" class="gl-cal-hour${hour === selected ? " is-selected" : ""}" data-gl-cal-hour="${hour}"${hour === selected ? html` aria-pressed="true"` : ""}>${new Date(hour).toLocaleTimeString(locale(), { hour: "numeric" })}</button>`), "")}</div>
    </div>` : html`<p class="gl-cal-hint">${translate("Pick a highlighted day.")}</p>`;
  return html`<div class="gl-cal-head">
      <button type="button" data-gl-cal-month="-1" aria-label="${translate("Previous month")}"${shownMonth <= firstMonth ? " disabled" : ""}>‹</button>
      <strong aria-live="polite">${monthLabel}</strong>
      <button type="button" data-gl-cal-month="1" aria-label="${translate("Next month")}"${shownMonth >= lastMonth ? " disabled" : ""}>›</button>
    </div>
    <div class="gl-cal-grid">${weekdays}${joinHtml(cells, "")}</div>
    ${hourList}`;
}

export function setGreatLakesHistoryTime(value) {
  const milliseconds = typeof value === "number" ? value : Date.parse(value);
  greatLakesHistoryMs = Number.isFinite(milliseconds) ? Math.round(milliseconds / HOUR_MS) * HOUR_MS : null;
  syncHistoryInput();
}

// The calendar's month and opened day while it is showing.
const historyCalendar = { open: false, month: null, day: null };

function historyLayerHours() {
  return historyHours(greatLakesHistoryIndex, greatLakesControlValue("layer"));
}

function renderHistoryCalendar() {
  const node = document.querySelector("[data-gl-history-calendar]");
  if (!node) return;
  node.hidden = !historyCalendar.open;
  document.querySelector("[data-gl-history-open]")?.setAttribute("aria-expanded", String(historyCalendar.open));
  if (historyCalendar.open) setHtml(node, historyCalendarHtml(historyLayerHours(), { month: historyCalendar.month, day: historyCalendar.day, selected: greatLakesHistoryMs }));
}

export function setHistoryCalendarOpen(open) {
  historyCalendar.open = open;
  if (open) {
    const hours = historyLayerHours();
    const anchor = Number.isFinite(greatLakesHistoryMs) ? greatLakesHistoryMs : hours[hours.length - 1];
    historyCalendar.month = Number.isFinite(anchor) ? monthStart(anchor) : null;
    historyCalendar.day = Number.isFinite(anchor) ? localDayKey(anchor) : null;
  }
  renderHistoryCalendar();
}

// The selected time, step buttons, and calendar follow timestamps saved for the selected layer.
function syncHistoryStepControls(host = document.querySelector("#greatLakesConditions")) {
  if (!host) return;
  const interval = savedHistorySampleHours();
  host.querySelectorAll("[data-gl-history-sample]").forEach((button) => {
    const direction = Number(button.dataset.glHistorySample);
    const hours = direction * interval;
    const label = savedHistoryStepLabel(interval, direction);
    button.dataset.glHistoryStep = String(hours);
    button.setAttribute("aria-label", label);
    button.title = label;
  });
  const historyOption = host.querySelector(`[data-gl-forecast] option[value="${HISTORY_FORECAST_VALUE}"]`);
  if (historyOption) historyOption.textContent = translate("Past {days} days").replace("{days}", String(savedHistoryDays()));
  syncHistoryInput();
}

export function syncHistoryInput() {
  const hours = historyLayerHours();
  const label = document.querySelector("[data-gl-history-label]");
  const shown = Number.isFinite(greatLakesHistoryMs) ? historyButtonLabel(greatLakesHistoryMs) : "";
  if (label) label.textContent = shown || translate("Choose a time");
  document.querySelectorAll("[data-gl-history-step]").forEach((button) => {
    const step = Number(button.dataset.glHistoryStep);
    button.disabled = !Number.isFinite(greatLakesHistoryMs) || stepHistoryHour(hours, greatLakesHistoryMs, step) === greatLakesHistoryMs;
  });
  const open = document.querySelector("[data-gl-history-open]");
  if (open) {
    open.disabled = !hours.length;
    open.setAttribute("aria-label", shown ? `Showing ${shown}. Choose another saved date and time` : "Choose a saved date and time");
  }
  renderHistoryCalendar();
}

// "Mon, Oct 5 · 3 PM" on the calendar button.
export function historyButtonLabel(milliseconds) {
  const date = new Date(milliseconds);
  return `${date.toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric" })} · ${date.toLocaleTimeString(locale(), { hour: "numeric" })}`;
}

export async function loadGreatLakesHistoryIndex({ fresh = false } = {}) {
  if (!fresh && greatLakesHistoryIndex && Date.now() - greatLakesHistoryIndexAt < HISTORY_INDEX_MAX_AGE_MS) return greatLakesHistoryIndex;
  try {
    greatLakesHistoryIndex = await window.noaaGreatLakesApi.history();
    greatLakesHistoryIndexAt = Date.now();
    syncHistoryStepControls();
  } catch {
    greatLakesHistoryIndex ||= null;
  }
  return greatLakesHistoryIndex;
}

// Pick the newest saved timestamp on entering "Past 90 days", and snap to a saved timestamp.
async function ensureGreatLakesHistoryTime(layer) {
  const index = await loadGreatLakesHistoryIndex();
  const hours = historyHours(index, layer);
  if (!hours.length) return false;
  const target = Number.isFinite(greatLakesHistoryMs) ? greatLakesHistoryMs : hours[hours.length - 1];
  greatLakesHistoryMs = nearestHistoryHour(hours, target);
  syncHistoryInput();
  return true;
}

function announceHistoryTime() {
  document.dispatchEvent(new CustomEvent("great-lakes-history-time", { detail: { time: greatLakesHistoryTime() } }));
}

// "Thursday, Oct 2 at 3 PM": a past hour, always with its date.
export function historyTimeLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const day = date.toLocaleDateString(locale(), { weekday: "long", month: "short", day: "numeric" });
  const time = date.toLocaleTimeString(locale(), date.getMinutes() ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" });
  return `${day} ${translate("at")} ${time}`;
}

export function savedGreatLakesLayer() {
  try {
    const saved = localStorage.getItem(GREAT_LAKES_LAYER_STORAGE_KEY);
    return GREAT_LAKES_LAYER_OPTIONS.some(([value]) => value === saved) ? saved : DEFAULT_GREAT_LAKES_LAYER;
  } catch { return DEFAULT_GREAT_LAKES_LAYER; }
}

export function greatLakesLayerLabel() {
  const control = document.querySelector("[data-gl-layer]");
  const layer = control ? control.value : savedGreatLakesLayer();
  return layer ? translate(GREAT_LAKES_LAYER_OPTIONS.find(([value]) => value === layer)?.[1] || "") : "";
}

function layerOptionsHtml() {
  const selected = savedGreatLakesLayer();
  return joinHtml(GREAT_LAKES_LAYER_OPTIONS.map(([value, label]) => html`<option value="${value}"${value === selected ? " selected" : ""}>${translate(label)}</option>`), "");
}

function forecastChoiceLabel(hours) {
  if (hours === 0) return translate("Now");
  const isDays = hours % 24 === 0;
  const amount = isDays ? hours / 24 : hours;
  const unit = isDays ? (locale() === "fr" ? "j" : "d") : "h";
  return `+${amount} ${unit}`;
}

function forecastOptionsHtml() {
  return joinHtml([
    ...Array.from({ length: GREAT_LAKES_MAX_FORECAST_HOUR + 1 }, (_, hour) => html`<option value="${hour}">${hour === 0 ? translate("Now") : `${hour} ${translate(hour === 1 ? "hour" : "hours")}`}</option>`),
    html`<option value="${HISTORY_FORECAST_VALUE}">${translate("Past 90 days")}</option>`
  ]);
}

function forecastChoiceHtml(value, label, checked) {
  return html`<label class="gl-forecast-choice"><input type="radio" name="gl-forecast-choice" value="${value}"${checked ? " checked" : ""} /><span>${label}</span></label>`;
}

function forecastChoicesHtml() {
  return joinHtml([
    ...GREAT_LAKES_FORECAST_PRESETS.map((hours) => forecastChoiceHtml(String(hours), forecastChoiceLabel(hours), hours === 0)),
    forecastChoiceHtml(HISTORY_FORECAST_VALUE, translate("Past 90 days"), false)
  ]);
}

export function greatLakesConditionsHtml() {
  return html`<section class="great-lakes-control" aria-label="${translate("Great Lakes Conditions")}">
    <label class="gl-layer-choice">${translate("Layer")}<select data-gl-layer>${layerOptionsHtml()}</select></label>
    <label data-gl-air-coverage-control hidden>${translate("Coverage")}<select data-gl-air-coverage><option value="region">${translate("Region")}</option><option value="lakes">${translate("Lakes only")}</option></select></label>
    <div class="great-lakes-forecast-control">
      <div class="gl-forecast-heading">
        <span class="gl-forecast-title" id="glForecastTitle">${translate("Forecast")}</span>
        <output class="gl-forecast-time" data-gl-forecast-label aria-live="polite">${translate("Now")}</output>
      </div>
      <select data-gl-forecast hidden aria-hidden="true" tabindex="-1">${forecastOptionsHtml()}</select>
      <div class="gl-forecast-slider">
        <input type="range" data-gl-forecast-slider min="0" max="${GREAT_LAKES_MAX_FORECAST_HOUR}" step="1" value="0" aria-labelledby="glForecastTitle" aria-valuetext="${translate("Now")}" />
      </div>
      <div class="gl-forecast-choices" data-gl-forecast-choices role="radiogroup" aria-labelledby="glForecastTitle">${forecastChoicesHtml()}</div>
    </div>
    ${greatLakesHistoryHtml()}
    ${greatLakesTimelineHtml()}
    <div class="gl-target-controls" hidden>
      <label>${translate("Target temperature")} <span data-gl-target-unit>°F</span><input type="number" data-gl-target-temperature min="32" max="86" step="0.5" value="48" aria-label="${translate("Target temperature")}" /></label>
      <small class="gl-target-temperature-range" data-gl-target-surface-range role="status" aria-live="polite">${translate("Loading Great Lakes surface temperatures…")}</small>
      <label>${translate("Matching depth")}<select data-gl-target-selection><option value="shallowest">${translate("Shallowest")}</option><option value="deepest">${translate("Deepest")}</option></select></label>
      <div class="gl-target-legend"><span data-gl-target-min>—</span><i></i><span data-gl-target-max>—</span></div>
      <small>${translate("Automatic depth range for matching water across available lakes. Clear water has no match; click water for all matching depths.")}</small>
    </div>
    <small class="gl-wind-status" data-gl-wind-status role="status" aria-live="polite"></small>
    <div class="great-lakes-wind-options">
      <label>${translate("Particle colour")}<select data-gl-wind-color aria-label="${translate("Wind particle colour")}">${windParticleColorOptionsHtml(savedWindParticleColor())}</select></label>
    </div>
    <label class="great-lakes-depth-control">${translate("Depth")} <output data-gl-depth-label>${translate("Surface")}</output><input data-gl-depth type="range" min="0" max="${GREAT_LAKES_DEPTH_SLIDER_MAX}" step="1" value="0" aria-label="${translate("Model depth, logarithmic scale")}" aria-valuetext="${translate("Surface")}" /></label>
    <div class="great-lakes-wave-options">
      <label>${translate("Wave display")}<select data-gl-wave-display><option value="flow"${savedWaveDisplay() === "flow" ? " selected" : ""}>${translate("Animated flow")}</option><option value="arrows"${savedWaveDisplay() === "arrows" ? " selected" : ""}>${translate("Static arrows")}</option><option value="off"${savedWaveDisplay() === "off" ? " selected" : ""}>${translate("Off")}</option></select></label>
    </div>
    <div class="great-lakes-current-options">
      <label>${translate("Background")}<select data-gl-current-background>${currentBackgroundOptionsHtml(savedCurrentBackground())}</select></label>
      <label>${translate("Current display")}<select data-gl-current-display><option value="flow">${translate("Animated flow")}</option><option value="arrows">${translate("Static arrows")}</option></select></label>
      <label class="great-lakes-flow-color">${translate("Flow colour")}<select data-gl-flow-color aria-label="${translate("Current flow colour")}">${flowColorOptionsHtml(savedFlowColor())}</select></label>
      <label>${translate("Particle density")}<select data-gl-density><option value="low">${translate("Low")}</option><option value="medium" selected>${translate("Medium")}</option><option value="high">${translate("High")}</option><option value="very-high">${translate("Very High")}</option></select></label>
      <label>${translate("Animation speed")}<select data-gl-animation-speed><option value="slow">${translate("Slow")}</option><option value="normal" selected>${translate("Normal")}</option><option value="fast">${translate("Fast")}</option></select></label>
    </div>
    <div class="great-lakes-current-legend"><span data-gl-current-min>—</span><i></i><span data-gl-current-max>—</span></div>
    <p data-gl-status>${translate("Loading NOAA forecast…")}</p>
    <div class="great-lakes-legend"><span data-gl-temperature-min>—</span><i></i><span data-gl-temperature-max>—</span></div>
    <label class="great-lakes-color-mode" title="${translate("Fit colour scale to visible temperatures")}"><input type="checkbox" data-temperature-colors aria-label="${translate("Fit colour scale to visible temperatures")}"${savedTemperatureColorMode() === "dynamic" ? " checked" : ""}> ${translate("Fit colour scale to visible temperatures")}</label>
    <div class="great-lakes-thermocline-legend"><span data-gl-thermocline-min>—</span><i></i><span data-gl-thermocline-max>—</span></div>
    <div class="great-lakes-thermocline-mixed"><b aria-hidden="true"></b>${translate("Clear: no thermocline")}</div>
    <div class="great-lakes-wave-legend"><span data-gl-wave-min>—</span><i></i><span data-gl-wave-max>—</span></div>
    <div class="great-lakes-wind-legend"><span data-gl-wind-min>—</span><i></i><span data-gl-wind-max>—</span></div>
    <div class="great-lakes-radar-legend"><span data-gl-radar-min>—</span><i></i><span data-gl-radar-max>—</span></div>
    <div class="great-lakes-upwelling-legend"><span>${translate("Upwelling")}</span><i></i><span>${translate("Downwelling")}</span></div>
    <p class="great-lakes-upwelling-note">${translate("Blue: cold water rising against a shore. Red: warm water piled up. Darker is stronger; clear water is neither.")}</p>
  </section>`;
}

export function ensureGreatLakesLoadingIndicator() {
  const mapNode = document.querySelector("#fishMap");
  if (!mapNode || mapNode.querySelector("[data-gl-map-loading]")) return;
  insertHtml(mapNode, "beforeend", html`<div class="great-lakes-map-loading" data-gl-map-loading role="status" aria-live="polite" aria-hidden="true"><div class="great-lakes-map-loading-card"><span class="great-lakes-map-spinner" aria-hidden="true"></span><span data-gl-map-loading-text>${translate("Loading NOAA forecast…")}</span></div></div>`);
}

// A card in the middle of the map while data loads; it shows the same progress
// as the panel's status line ("Preparing the forecast animation… 40%").
export function setGreatLakesMapLoading(isLoading, message = "Loading NOAA forecast…") {
  setMapLoadingReason("layer", isLoading, translate(message));
}

// Everything the map is waiting for (lake data, the first map tiles), with the
// message for each; the card stays up until all of them are done.
const mapLoadingReasons = new Map();

export function setMapLoadingReason(reason, isLoading, message) {
  message = translate(message);
  ensureGreatLakesLoadingIndicator();
  const mapNode = document.querySelector("#fishMap");
  const indicator = mapNode?.querySelector("[data-gl-map-loading]");
  const text = indicator?.querySelector("[data-gl-map-loading-text]");
  const started = isLoading && !mapLoadingReasons.has(reason);
  if (isLoading) { if (started) mapLoadingReasons.set(reason, message); }
  else mapLoadingReasons.delete(reason);
  const busy = mapLoadingReasons.size > 0;
  if (text && started) text.textContent = message;
  else if (text && !isLoading && busy) text.textContent = [...mapLoadingReasons.values()].at(-1);
  mapNode?.classList.toggle("is-great-lakes-loading", busy);
  mapNode?.setAttribute("aria-busy", String(busy));
  indicator?.setAttribute("aria-hidden", String(!busy));
}

export function greatLakesHomeLake() {
  return typeof state !== "undefined" && GREAT_LAKE_VIEWS[state.settings?.defaultHomeLake] ? state.settings.defaultHomeLake : "";
}

export function greatLakesDepthLabel(meters) {
  if (!Number.isFinite(Number(meters)) || Number(meters) <= 0.25) return translate("Surface");
  return typeof formatUnitValue === "function" ? formatUnitValue(meters, "depth", "m", { decimals: 0 }) : `${meters} m`;
}

export function greatLakesDepthValueLabel(meters) {
  if (!Number.isFinite(Number(meters))) return "—";
  return typeof formatUnitValue === "function" ? formatUnitValue(meters, "depth", "m", { decimals: 0 }) : `${Math.round(meters)} m`;
}

// The slider is logarithmic, flattened near the surface by this many metres so
// shallow water does not take up most of the bar: a quarter of the way along is
// about 12 m (40 ft), halfway about 40 m, and the end 1,040 ft (317 m).
export const GREAT_LAKES_DEPTH_SLIDER_CURVE_METERS = 6;

export function greatLakesDepthFromSlider(value) {
  const position = Math.max(0, Math.min(GREAT_LAKES_DEPTH_SLIDER_MAX, Number(value) || 0));
  if (position <= 0) return 0;
  const curve = GREAT_LAKES_DEPTH_SLIDER_CURVE_METERS;
  const meters = curve * Math.expm1(Math.log1p(GREAT_LAKES_MAX_DEPTH_METERS / curve) * position / GREAT_LAKES_DEPTH_SLIDER_MAX);
  return Math.round(meters * 10) / 10;
}

export function waterTemperatureLabel(temperatureC) {
  return typeof formatUnitValue === "function" ? formatUnitValue(temperatureC, "waterTemperature", "C", { decimals: 1 }) : `${temperatureC.toFixed(1)} °C`;
}

export function thermoclineGradientLabel(gradientCPerMeter) {
  const temperatureUnit = typeof unitPreference === "function" ? unitPreference("waterTemperature") : "C";
  const depthUnit = typeof unitPreference === "function" ? unitPreference("depth") : "m";
  const temperatureFactor = temperatureUnit === "F" ? 1.8 : 1;
  const depthFactor = depthUnit === "ft" ? 3.28084 : depthUnit === "fm" ? 1 / 1.8288 : 1;
  return `${(gradientCPerMeter * temperatureFactor / depthFactor).toFixed(2)} °${temperatureUnit}/${depthUnit}`;
}

export function currentSpeedLabel(metersPerSecond) {
  if (!Number.isFinite(Number(metersPerSecond))) return "—";
  const unit = typeof unitPreference === "function" ? unitPreference("speed") : "m/s";
  const factors = { kph: 3.6, mph: 2.236936, kn: 1.943844 };
  const value = Number(metersPerSecond) * (factors[unit] || 1);
  // Rounded values just under 0.1 would otherwise show as "0.10" next to "0.1".
  const decimals = value === 0 ? 0 : value < 0.095 ? 2 : value < 9.95 ? 1 : 0;
  return `${value.toFixed(decimals)} ${unit}`;
}

export function greatLakesDepthAxisUnit() {
  return greatLakesDepthLabel(1).match(/(fm|ft|m)$/i)?.[1] || "m";
}

export function greatLakesDepthAxisTick(depth) {
  if (depth <= 0.25) return "Surface";
  return greatLakesDepthLabel(depth).replace(/\s*(?:fm|ft|m)$/i, "");
}

export function ensureGreatLakesConditions(map) {
  if (greatLakesConditionsControl) return;
  greatLakesConditionsLayer = L.layerGroup().addTo(map);
  ensureGreatLakesLoadingIndicator();
  const host = document.querySelector("#greatLakesConditions");
  if (!host) return;
  setHtml(host, greatLakesConditionsHtml());
  applyFlowColor(savedFlowColor());
  const syncLayerSpecificControls = () => syncGreatLakesLayerControls(host);
  syncLayerSpecificControls();
  syncTimelineControls();
  host.querySelectorAll("select").forEach((select) => select.addEventListener("change", () => {
    if (select.matches("[data-gl-flow-color]")) {
      onFlowColorChange(map, host, select.value);
      return;
    }
    if (select.matches("[data-gl-wind-color]")) { setWindParticleColor(select.value); return; }
    if (select.matches("[data-gl-layer], [data-gl-current-background], [data-gl-forecast]")) syncLayerSpecificControls();
    if (select.matches("[data-gl-layer]")) {
      syncTimelineControls();
      try { localStorage.setItem(GREAT_LAKES_LAYER_STORAGE_KEY, select.value); } catch {}
    }
    if (select.matches("[data-gl-current-background]")) storeCurrentBackground(select.value);
    if (select.matches("[data-gl-wave-display]")) {
      try { localStorage.setItem(WAVE_DISPLAY_STORAGE_KEY, select.value); } catch { /* storage unavailable */ }
    }
    // Picking a forecast time ends the animation; other choices change what it animates.
    if (select.matches("[data-gl-forecast]")) stopGreatLakesAnimation();
    loadGreatLakesConditions(map);
  }));
  const forecastSlider = host.querySelector("[data-gl-forecast-slider]");
  forecastSlider.addEventListener("input", () => {
    if (greatLakesControlValue("layer") === "air-temperature") forecastSlider.value = String(nearestAirTemperatureHour(Number(forecastSlider.value)));
    syncGreatLakesForecastLabel(host, Number(forecastSlider.value));
  });
  forecastSlider.addEventListener("change", () => {
    const forecast = host.querySelector("[data-gl-forecast]");
    const value = greatLakesControlValue("layer") === "air-temperature" ? String(nearestAirTemperatureHour(Number(forecastSlider.value))) : forecastSlider.value;
    forecast.querySelector("[data-gl-custom-forecast]")?.remove();
    let option = [...forecast.options].find((item) => item.value === value);
    if (!option) {
      option = document.createElement("option");
      option.value = value;
      option.textContent = translate("{hours} hours").replace("{hours}", String(value));
      option.dataset.glCustomForecast = "";
      forecast.add(option, forecast.querySelector(`option[value="${HISTORY_FORECAST_VALUE}"]`));
    }
    forecast.value = value;
    forecast.dispatchEvent(new Event("change", { bubbles: true }));
  });
  host.querySelectorAll("[data-gl-forecast-choices] input").forEach((choice) => {
    choice.addEventListener("change", () => {
      if (!choice.checked) return;
      const forecast = host.querySelector("[data-gl-forecast]");
      forecast.value = choice.value;
      forecast.dispatchEvent(new Event("change", { bubbles: true }));
    });
  });
  const depthSlider = host.querySelector("[data-gl-depth]");
  const syncDepthLabel = () => {
    const depth = greatLakesDepthFromSlider(depthSlider.value);
    const label = depth ? greatLakesDepthLabel(depth) : "Surface";
    host.querySelector("[data-gl-depth-label]").textContent = label;
    depthSlider.setAttribute("aria-valuetext", label);
  };
  depthSlider.addEventListener("input", syncDepthLabel);
  depthSlider.addEventListener("change", () => loadGreatLakesConditions(map));
  setupWind(map, () => ({ hour: Number(greatLakesControlValue("forecast")) || 0, history: greatLakesHistoryMode(), animation: greatLakesAnimationActive() }));
  syncTargetTemperatureUnits();
  host.querySelector("[data-gl-target-temperature]").addEventListener("change", (event) => {
    const input = event.target;
    if (!input.checkValidity() || input.value === "") { input.reportValidity(); return; }
    setTargetTemperature(unitPreference("waterTemperature") === "F" ? (Number(input.value) - 32) / 1.8 : Number(input.value));
    loadGreatLakesConditions(map);
  });
  setupGreatLakesTimeline(host, () => loadGreatLakesConditions(map));
  setupGreatLakesHistoryControls(host, map);
  document.addEventListener("map-units-changed", () => {
    syncTargetTemperatureUnits();
    syncGreatLakesLayerControls(host);
    loadGreatLakesConditions(map);
  });
  greatLakesConditionsControl = host;
  // Layers always cover every lake at full detail, so panning and zooming
  // never request (or wait for) a different drawing.
  if (map._loaded) loadGreatLakesConditions(map);
  else map.once("load", () => loadGreatLakesConditions(map));
  setInterval(() => refreshGreatLakesIfStale(map), GREAT_LAKES_STATUS_POLL_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshGreatLakesIfStale(map); });
}

// The saved-sample buttons and calendar of "Past 90 days".
export function setupGreatLakesHistoryControls(host, map) {
  syncHistoryStepControls(host);
  const show = (milliseconds) => {
    if (!Number.isFinite(milliseconds) || milliseconds === greatLakesHistoryMs) {
      syncHistoryInput();
      return;
    }
    greatLakesHistoryMs = milliseconds;
    syncHistoryInput();
    loadGreatLakesConditions(map);
  };
  host.querySelectorAll("[data-gl-history-step]").forEach((button) => button.addEventListener("click", () => {
    show(stepHistoryHour(historyLayerHours(), greatLakesHistoryMs, Number(button.dataset.glHistoryStep)));
  }));
  host.querySelector("[data-gl-history-open]")?.addEventListener("click", () => setHistoryCalendarOpen(!historyCalendar.open));
  const calendar = host.querySelector("[data-gl-history-calendar]");
  calendar?.addEventListener("click", (event) => {
    const month = event.target.closest("[data-gl-cal-month]");
    const day = event.target.closest("[data-gl-cal-day]");
    const hour = event.target.closest("[data-gl-cal-hour]");
    if (month && !month.disabled) {
      historyCalendar.month = shiftMonth(historyCalendar.month, Number(month.dataset.glCalMonth));
      historyCalendar.day = null;
      renderHistoryCalendar();
    } else if (day) {
      historyCalendar.day = day.dataset.glCalDay;
      renderHistoryCalendar();
      calendar.querySelector(".gl-cal-hour.is-selected, .gl-cal-hour")?.focus();
    } else if (hour) {
      setHistoryCalendarOpen(false);
      host.querySelector("[data-gl-history-open]")?.focus();
      show(Number(hour.dataset.glCalHour));
    }
  });
  host.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && historyCalendar.open) {
      setHistoryCalendarOpen(false);
      host.querySelector("[data-gl-history-open]")?.focus();
    }
  });
  document.addEventListener("click", (event) => {
    // The path is taken when the click happens: a day button re-renders the calendar under it.
    const inside = event.composedPath().some((node) => node instanceof Element && node.matches("[data-gl-history-controls]"));
    if (historyCalendar.open && !inside) setHistoryCalendarOpen(false);
  });
}

export function syncGreatLakesLayerControls(host = document.querySelector("#greatLakesConditions")) {
  if (!host) return;
  const layer = host.querySelector("[data-gl-layer]")?.value;
  const forecastOnly = ["target-temperature", "wind", "radar"].includes(layer);
  const air = layer === "air-temperature";
  const noHistory = forecastOnly || layer === "bottom-temperature" || air;
  const forecast = host.querySelector("[data-gl-forecast]");
  if (noHistory && forecast?.value === HISTORY_FORECAST_VALUE) forecast.value = "0";
  const historyOption = forecast?.querySelector(`option[value="${HISTORY_FORECAST_VALUE}"]`);
  if (historyOption) historyOption.disabled = noHistory;
  const airHours = air ? airTemperatureHours() : null;
  const radarMaxHour = Number(radarForecastMetadata?.maxForecastHour);
  const maxHour = air ? airHours.at(-1) ?? 0 : layer === "radar" && Number.isFinite(radarMaxHour) ? Math.max(0, Math.floor(radarMaxHour)) : layer === "waves" ? 48 : GREAT_LAKES_MAX_FORECAST_HOUR;
  if (air && forecast) forecast.value = String(nearestAirTemperatureHour(Number(forecast.value)));
  if (forecast && forecast.value !== HISTORY_FORECAST_VALUE && Number(forecast.value) > maxHour) forecast.value = String(maxHour);
  const forecastSlider = host.querySelector("[data-gl-forecast-slider]");
  if (forecastSlider) {
    forecastSlider.max = String(maxHour);
    forecastSlider.min = String(air ? airHours[0] ?? 0 : 0);
    forecastSlider.disabled = forecast?.value === HISTORY_FORECAST_VALUE || (air && !airHours.length);
    if (!forecastSlider.disabled) forecastSlider.value = forecast?.value || "0";
  }
  forecast?.querySelectorAll("option").forEach((option) => {
    if (option.value !== HISTORY_FORECAST_VALUE) option.disabled = Number(option.value) > maxHour || (air && !airHours.includes(Number(option.value)));
  });
  host.querySelectorAll("[data-gl-forecast-choices] input").forEach((choice) => {
    choice.disabled = choice.value === HISTORY_FORECAST_VALUE ? noHistory : Number(choice.value) > maxHour || (air && !airHours.includes(Number(choice.value)));
    choice.checked = choice.value === forecast?.value;
  });
  syncGreatLakesForecastLabel(host);
  const targetControls = host.querySelector(".gl-target-controls");
  if (targetControls) targetControls.hidden = layer !== "target-temperature";
  if (layer === "target-temperature") syncTargetTemperatureUnits();
  host.classList.toggle("has-forecast-only-layer", forecastOnly);
  host.classList.toggle("has-wind-layer", layer === "wind");
  host.classList.toggle("has-history", host.querySelector("[data-gl-forecast]")?.value === HISTORY_FORECAST_VALUE);
  host.classList.toggle("has-current-layer", layer === "currents");
  host.classList.toggle("has-temperature-layer", ["temperature", "bottom-temperature", "air-temperature"].includes(layer));
  host.classList.toggle("has-bottom-temperature-layer", layer === "bottom-temperature");
  host.classList.toggle("has-air-temperature-layer", air);
  host.classList.toggle("has-radar-layer", layer === "radar");
  const coverage = host.querySelector("[data-gl-air-coverage-control]");
  if (coverage) coverage.hidden = !air;
  host.classList.toggle("has-gl-layer", Boolean(layer));
  host.classList.toggle("has-thermocline-layer", layer === "thermocline");
  host.classList.toggle("has-wave-layer", layer === "waves");
  host.classList.toggle("has-upwelling-layer", layer === "upwelling");
  const background = host.querySelector("[data-gl-current-background]")?.value;
  host.classList.toggle("has-temperature-background", layer === "currents" && background === "temperature");
  host.classList.toggle("has-no-background", layer === "currents" && background === "none");
  host.classList.toggle("has-speed-flow", layer === "currents" && host.querySelector("[data-gl-flow-color]")?.value === FLOW_COLOR_BY_SPEED);
}

function syncGreatLakesForecastLabel(host, hour = Number(host.querySelector("[data-gl-forecast-slider]")?.value) || 0) {
  const forecast = host.querySelector("[data-gl-forecast]");
  const slider = host.querySelector("[data-gl-forecast-slider]");
  const label = host.querySelector("[data-gl-forecast-label]");
  if (!slider || !label) return;
  const history = forecast?.value === HISTORY_FORECAST_VALUE;
  const now = new Date();
  const date = new Date(now.getTime() + hour * 3600_000);
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const sameDay = date.toLocaleDateString() === now.toLocaleDateString();
  const day = date.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
  const text = history ? "Past 90 days" : hour === 0 ? `Now · ${time}` : sameDay ? time : `${day} at ${time}`;
  label.textContent = text;
  slider.setAttribute("aria-valuetext", text);
}

export function savedWaveDisplay() {
  try {
    const saved = localStorage.getItem(WAVE_DISPLAY_STORAGE_KEY);
    return ["flow", "arrows", "off"].includes(saved) ? saved : "arrows";
  } catch { return "arrows"; }
}

export function waveHeightLabel(meters) {
  if (!Number.isFinite(Number(meters))) return "—";
  return typeof formatUnitValue === "function" ? formatUnitValue(Number(meters), "waveHeight", "m", { decimals: 1 }) : `${Number(meters).toFixed(1)} m`;
}

// The same chop categories the trip editor uses (Settings → chop ranges).
export function waveChopLabel(meters) {
  const feet = convertUnitValue(Number(meters), "m", "ft");
  if (!Number.isFinite(feet)) return "";
  const ranges = currentChopRanges();
  const bounded = ranges.find((range) => range.maxFeet !== null && feet <= Number(range.maxFeet));
  return (bounded || ranges.find((range) => range.maxFeet === null) || ranges.at(-1))?.label || "";
}

// NOAA reports where waves come *from*; arrows point the way they travel.
export function waveTravelDegrees(fromDegrees) {
  return ((Number(fromDegrees) + 180) % 360 + 360) % 360;
}

export function waveDirectionText(fromDegrees) {
  if (!Number.isFinite(Number(fromDegrees))) return "";
  const degrees = Math.round(Number(fromDegrees)) % 360;
  return `${translate("From")} ${currentDirectionLabel(degrees)} (${degrees}°)`;
}

export function savedCurrentBackground() {
  try {
    const saved = localStorage.getItem(CURRENT_BACKGROUND_STORAGE_KEY);
    return CURRENT_BACKGROUND_OPTIONS.some(([value]) => value === saved) ? saved : "speed";
  } catch { return "speed"; }
}

export function storeCurrentBackground(value) {
  try { localStorage.setItem(CURRENT_BACKGROUND_STORAGE_KEY, value); } catch { /* storage unavailable */ }
}

export function currentBackgroundOptionsHtml(selected) {
  return joinHtml(CURRENT_BACKGROUND_OPTIONS.map(([value, label]) => html`<option value="${value}"${value === selected ? " selected" : ""}>${translate(label)}</option>`), "");
}

export function flowColorOptionsHtml(selected) {
  return joinHtml(FLOW_COLOR_OPTIONS.map(([value, label]) => html`<option value="${value}"${value === selected ? " selected" : ""}>${translate(label)}</option>`), "");
}

// Only the listed colours are offered; anything else (including colours saved
// by the earlier free colour picker) falls back to white.
export function windParticleColorOptionsHtml(selected) {
  return joinHtml(WIND_PARTICLE_COLOR_OPTIONS.map(([value, label]) => html`<option value="${value}"${value === selected ? " selected" : ""}>${translate(label)}</option>`), "");
}

export function normalizedWindParticleColor(value) {
  const text = String(value || "").toLowerCase();
  return WIND_PARTICLE_COLOR_OPTIONS.some(([option]) => option === text) ? text : DEFAULT_WIND_PARTICLE_COLOR;
}

export function savedWindParticleColor() {
  try { return normalizedWindParticleColor(localStorage.getItem(WIND_PARTICLE_COLOR_STORAGE_KEY)); } catch { return DEFAULT_WIND_PARTICLE_COLOR; }
}

export function windParticleColorParts(color = savedWindParticleColor()) {
  const value = normalizedWindParticleColor(color);
  const [red, green, blue] = [1, 3, 5].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16));
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  return { rgb: `${red}, ${green}, ${blue}`, halo: luminance > 0.5 ? "6, 16, 34" : "255, 255, 255" };
}

export function setWindParticleColor(color) {
  const value = normalizedWindParticleColor(color);
  try { localStorage.setItem(WIND_PARTICLE_COLOR_STORAGE_KEY, value); } catch { /* storage unavailable */ }
  document.dispatchEvent(new CustomEvent("great-lakes-wind-color-changed", { detail: { color: value } }));
  return value;
}

export function normalizedFlowColor(value) {
  const text = String(value || "").toLowerCase();
  return FLOW_COLOR_OPTIONS.some(([option]) => option === text) ? text : DEFAULT_FLOW_COLOR;
}

export function savedFlowColor() {
  try { return normalizedFlowColor(localStorage.getItem(FLOW_COLOR_STORAGE_KEY)); } catch { return DEFAULT_FLOW_COLOR; }
}

// The trail keeps a contrasting outline so every colour stays readable over
// both the light basemap and the bright temperature colours. Speed colours
// get a dark outline.
export function flowColorParts(color) {
  const value = normalizedFlowColor(color);
  if (value === FLOW_COLOR_BY_SPEED) return { rgb: "255, 255, 255", halo: "6, 16, 34", bySpeed: true };
  const [red, green, blue] = [1, 3, 5].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16));
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  return { rgb: `${red}, ${green}, ${blue}`, halo: luminance > 0.5 ? "6, 16, 34" : "255, 255, 255", bySpeed: false };
}

export function applyFlowColor(color) {
  greatLakesFlowColor = normalizedFlowColor(color);
  const { rgb, halo } = flowColorParts(greatLakesFlowColor);
  const mapNode = document.querySelector("#fishMap");
  mapNode?.style.setProperty("--gl-flow-color", `rgb(${rgb})`);
  mapNode?.style.setProperty("--gl-flow-halo", `rgba(${halo}, 0.72)`);
}

// Animated flow reads the colour every frame, so a solid colour applies
// without reloading. Speed colours on top of speed shading would vanish into
// the same palette, so choosing them switches the background to the map.
export function onFlowColorChange(map, host, value) {
  const previous = greatLakesFlowColor;
  applyFlowColor(value);
  try { localStorage.setItem(FLOW_COLOR_STORAGE_KEY, greatLakesFlowColor); } catch { /* storage unavailable */ }
  const background = host.querySelector("[data-gl-current-background]");
  let reload = greatLakesControlValue("current-display") === "arrows" && (previous === FLOW_COLOR_BY_SPEED) !== (greatLakesFlowColor === FLOW_COLOR_BY_SPEED);
  if (greatLakesFlowColor === FLOW_COLOR_BY_SPEED && background?.value === "speed") {
    background.value = "none";
    storeCurrentBackground("none");
    reload = true;
  }
  syncGreatLakesLayerControls(host);
  if (reload) loadGreatLakesConditions(map);
}

export function renderGreatLakesConditionsHost() {
  const host = document.querySelector("#greatLakesConditions");
  if (host && !host.querySelector("[data-gl-layer]")) {
    setHtml(host, greatLakesConditionsHtml());
    syncGreatLakesLayerControls(host);
  }
  return host;
}

export function greatLakesModelsForView(map) {
  const view = map.getBounds();
  return Object.entries(GREAT_LAKES_MODEL_BOUNDS)
    .filter(([, [[south, west], [north, east]]]) => view.getNorth() >= south && view.getSouth() <= north && view.getEast() >= west && view.getWest() <= east)
    .map(([model]) => model);
}

export function greatLakesControlValue(name) {
  const control = document.querySelector(`[data-gl-${name}]`);
  if (name === "depth" && control) return String(greatLakesDepthFromSlider(control.value));
  return control ? control.value : (name === "layer" ? "" : "0");
}

// The time the map shows: the animation frame on screen, otherwise the forecast choice ("Now" for a past hour; see greatLakesTimeParams).
export function greatLakesForecastHour() {
  if (greatLakesHistoryMode()) return "0";
  return greatLakesAnimationForecastHour() ?? greatLakesControlValue("forecast");
}

// Saved past maps are surface only.
export function greatLakesShownDepth() {
  if (["bottom-temperature", "air-temperature"].includes(greatLakesControlValue("layer"))) return "0";
  return greatLakesHistoryMode() ? "0" : greatLakesControlValue("depth");
}

export function setGreatLakesStatus(message, error = false) {
  message = translate(message);
  const loadingText = document.querySelector("[data-gl-map-loading-text]");
  if (loadingText && !error) loadingText.textContent = message;
  const node = document.querySelector("[data-gl-status]");
  if (node) {
    node.textContent = message;
    node.classList.toggle("is-error", error);
  }
}

export function setThermoclineLegendRange(metadata = {}) {
  const minimum = document.querySelector("[data-gl-thermocline-min]");
  const maximum = document.querySelector("[data-gl-thermocline-max]");
  if (minimum) minimum.textContent = greatLakesDepthValueLabel(Number(metadata.minDepthMeters));
  if (maximum) maximum.textContent = greatLakesDepthValueLabel(Number(metadata.maxDepthMeters));
}

export function setTargetTemperatureLegendRange(metadata = null) {
  const minimum = document.querySelector("[data-gl-target-min]");
  const maximum = document.querySelector("[data-gl-target-max]");
  const low = Number(metadata?.minDepthMeters);
  const high = Number(metadata?.maxDepthMeters);
  targetDepthBounds = metadata?.minDepthMeters != null && metadata?.maxDepthMeters != null && Number.isFinite(low) && Number.isFinite(high)
    ? { minDepthMeters: low, maxDepthMeters: high }
    : null;
  if (minimum) minimum.textContent = targetDepthBounds ? greatLakesDepthValueLabel(low) : "—";
  if (maximum) maximum.textContent = targetDepthBounds ? greatLakesDepthValueLabel(high) : "—";
}

function renderTargetTemperatureSurfaceRange() {
  const range = document.querySelector("[data-gl-target-surface-range]");
  if (!range) return;
  if (targetSurfaceTemperatureBounds) {
    range.textContent = translate("Great Lakes surface: min {min} · max {max}")
      .replace("{min}", waterTemperatureLabel(targetSurfaceTemperatureBounds.minC))
      .replace("{max}", waterTemperatureLabel(targetSurfaceTemperatureBounds.maxC));
  } else if (targetSurfaceTemperatureRangeState === "loading") {
    range.textContent = translate("Loading Great Lakes surface temperatures…");
  } else {
    range.textContent = translate("Great Lakes surface temperatures unavailable.");
  }
}

export function setTargetTemperatureSurfaceRange(metadata = null, state = "ready") {
  const previousTargetC = targetTemperatureC;
  const low = Number(metadata?.minSurfaceTemperatureC);
  const high = Number(metadata?.maxSurfaceTemperatureC);
  targetSurfaceTemperatureBounds = metadata?.minSurfaceTemperatureC != null
    && metadata?.maxSurfaceTemperatureC != null
    && Number.isFinite(low) && Number.isFinite(high)
    ? { minC: low, maxC: high }
    : null;
  targetSurfaceTemperatureRangeState = targetSurfaceTemperatureBounds ? "ready" : state;
  syncTargetTemperatureUnits();
  return targetTemperatureC !== previousTargetC;
}

export function setTemperatureLegendRange(metadata = {}) {
  const minimum = document.querySelector("[data-gl-temperature-min]");
  const maximum = document.querySelector("[data-gl-temperature-max]");
  if (minimum) minimum.textContent = Number.isFinite(Number(metadata.minC)) ? waterTemperatureLabel(Number(metadata.minC)) : "—";
  if (maximum) maximum.textContent = Number.isFinite(Number(metadata.maxC)) ? waterTemperatureLabel(Number(metadata.maxC)) : "—";
}

export function setCurrentLegendRange(metadata = {}) {
  const minimum = document.querySelector("[data-gl-current-min]");
  const maximum = document.querySelector("[data-gl-current-max]");
  if (minimum) minimum.textContent = currentSpeedLabel(Number(metadata.minSpeedMetersPerSecond));
  if (maximum) maximum.textContent = currentSpeedLabel(Number(metadata.maxSpeedMetersPerSecond));
}

export function setWaveLegendRange(metadata = {}) {
  const minimum = document.querySelector("[data-gl-wave-min]");
  const maximum = document.querySelector("[data-gl-wave-max]");
  const bar = document.querySelector(".great-lakes-wave-legend i");
  const high = Number(metadata.maxHeightMeters) > 0 ? Number(metadata.maxHeightMeters) : WAVE_DEFAULT_MAX_METERS;
  if (minimum) minimum.textContent = Number(metadata.minHeightMeters) > 0 ? waveHeightLabel(metadata.minHeightMeters) : translate("Calm");
  if (maximum) maximum.textContent = waveHeightLabel(high);
  if (bar) bar.style.background = paletteGradient(waveStops(high));
}

export function setWindLegendRange(metadata = {}) {
  const minimum = document.querySelector("[data-gl-wind-min]");
  const maximum = document.querySelector("[data-gl-wind-max]");
  const bar = document.querySelector(".great-lakes-wind-legend i");
  const high = Number(metadata.maxSpeedMetersPerSecond) > 0 ? Number(metadata.maxSpeedMetersPerSecond) : WIND_DEFAULT_MAX_METERS_PER_SECOND;
  if (minimum) minimum.textContent = Number(metadata.minSpeedMetersPerSecond) > 0 ? windSpeedLabel(metadata.minSpeedMetersPerSecond) : translate("Calm");
  if (maximum) maximum.textContent = windSpeedLabel(high);
  if (bar) bar.style.background = paletteGradient(windStops(high));
}

export function setRadarLegendRange(metadata = {}) {
  const minimum = document.querySelector("[data-gl-radar-min]");
  const maximum = document.querySelector("[data-gl-radar-max]");
  const bar = document.querySelector(".great-lakes-radar-legend i");
  if (minimum) minimum.textContent = `${Math.round(Number(metadata.minValue ?? 5))} dBZ`;
  if (maximum) maximum.textContent = `${Math.round(Number(metadata.maxValue ?? 70))} dBZ`;
  if (bar) bar.style.background = paletteGradient([[0, [24, 48, 128]], [0.18, [36, 132, 224]], [0.36, [34, 190, 124]], [0.54, [238, 226, 52]], [0.7, [244, 132, 32]], [0.84, [224, 48, 42]], [1, [190, 48, 190]]]);
}

// The layer's colours follow what is on screen (great-lakes-palette.js); null without a layer.
export let greatLakesPaletteFit = null;

// Legends, flow colours, and station dots follow the colour range on screen.
export function showPaletteRange(kind, low, high) {
  if (kind === "temperature" || kind === "air-temperature") setTemperatureLegendRange({ minC: low, maxC: high });
  else if (kind === "thermocline") setThermoclineLegendRange({ minDepthMeters: low, maxDepthMeters: high });
  else if (kind === "waves") setWaveLegendRange({ minHeightMeters: low, maxHeightMeters: high });
  else if (kind === "wind") setWindLegendRange({ minSpeedMetersPerSecond: low, maxSpeedMetersPerSecond: high });
  else if (kind === "radar") setRadarLegendRange({ minValue: low, maxValue: high });
  else if (kind === "upwelling") { /* fixed colours: the legend never changes */ }
  else {
    setCurrentLegendRange({ minSpeedMetersPerSecond: low, maxSpeedMetersPerSecond: high });
    setCurrentSpeedMax({ maxSpeedMetersPerSecond: high });
  }
  const readingKind = kind === "temperature" && greatLakesControlValue("layer") === "bottom-temperature" ? "bottom-temperature" : kind;
  document.dispatchEvent(new CustomEvent("great-lakes-palette-range", { detail: { kind: readingKind, minimum: low, maximum: high, depth: Number(greatLakesShownDepth()) || 0 } }));
}

export function stopPaletteFit() {
  greatLakesPaletteFit?.stop();
  greatLakesPaletteFit = null;
}

// A layer's lake images, coloured to fit what is on screen.
function drawPaletteRasters(rasters, kind, options) {
  stopPaletteFit();
  const smooth = SMOOTH_PALETTE_LAYERS.includes(kind);
  const filter = createPaletteFilter({ smooth, deband: smooth });
  paletteOverlays(rasters, filter, { ...options, interactive: false }).forEach((overlay) => overlay.addTo(greatLakesConditionsLayer));
  greatLakesPaletteFit = fitPaletteToView(greatLakesConditionsLayer._map, [rasters], kind, filter, (low, high) => showPaletteRange(kind, low, high));
}

export function renderGreatLakesWaveRasters(rasters, loadRevision) {
  if (loadRevision !== greatLakesLoadRevision || greatLakesControlValue("layer") !== "waves") return;
  drawPaletteRasters(rasters, "waves", { opacity: 0.86, className: "great-lakes-wave-raster" });
}

// About one arrow per this many screen pixels, whatever the zoom.
export const WAVE_ARROW_SPACING_PX = 54;

// Keep the arrow nearest each screen cell's centre so spacing stays even.
export function thinWaveArrows(arrows, project, bounds, spacing = WAVE_ARROW_SPACING_PX) {
  const chosen = new Map();
  arrows.forEach((arrow) => {
    if (bounds && !bounds.contains([arrow.latitude, arrow.longitude])) return;
    const point = project(arrow);
    const column = Math.floor(point.x / spacing), row = Math.floor(point.y / spacing);
    const key = `${column}:${row}`;
    const offset = Math.hypot(point.x - (column + 0.5) * spacing, point.y - (row + 0.5) * spacing);
    const existing = chosen.get(key);
    if (!existing || offset < existing.offset) chosen.set(key, { arrow, offset });
  });
  return [...chosen.values()].map((item) => item.arrow);
}

export function createWaveArrowLayer(map, arrows) {
  const group = L.layerGroup();
  let opacity = 1;
  const draw = () => {
    group.clearLayers();
    const bounds = map.getBounds().pad(0.1);
    const zoom = map.getZoom();
    thinWaveArrows(arrows, (arrow) => map.project([arrow.latitude, arrow.longitude], zoom), bounds).forEach((arrow) => {
      const size = Math.round(Math.max(16, Math.min(34, 16 + arrow.heightMeters * 7)));
      const icon = L.divIcon({
        className: "great-lakes-wave-arrow",
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
        html: html`<svg viewBox="0 0 24 24" width="${size}" height="${size}" style="transform:rotate(${Math.round(waveTravelDegrees(arrow.directionDegrees))}deg)" aria-hidden="true"><path d="M12 2.5 18.5 11h-4.2v10.5H9.7V11H5.5Z"/></svg>`
      });
      L.marker([arrow.latitude, arrow.longitude], { icon, interactive: false, keyboard: false, opacity }).addTo(group);
    });
  };
  const originalOnAdd = group.onAdd.bind(group);
  const originalOnRemove = group.onRemove.bind(group);
  group.onAdd = (target) => {
    originalOnAdd(target);
    draw();
    map.on("zoomend moveend", draw);
  };
  group.onRemove = (target) => {
    map.off("zoomend moveend", draw);
    originalOnRemove(target);
  };
  group.setOpacity = (value) => {
    opacity = Math.max(0, Math.min(1, Number(value) || 0));
    group.eachLayer((marker) => marker.setOpacity(opacity));
    return group;
  };
  return group;
}

export function renderGreatLakesTemperatureRasters(rasters, loadRevision, expectedLayer = "temperature") {
  if (loadRevision !== greatLakesLoadRevision || greatLakesControlValue("layer") !== expectedLayer) return;
  drawPaletteRasters(rasters, "temperature", { opacity: 0.9, className: "great-lakes-temperature-raster" });
}

export function renderGreatLakesUpwellingRasters(rasters, loadRevision) {
  if (loadRevision !== greatLakesLoadRevision || greatLakesControlValue("layer") !== "upwelling") return;
  drawPaletteRasters(rasters, "upwelling", { opacity: 0.88, className: "great-lakes-upwelling-raster" });
}

// "3.2 °F colder", "1.1 °F warmer": a temperature difference in the chosen unit.
export function temperatureDifferenceLabel(differenceC, colder = "colder", warmer = "warmer") {
  const difference = Number(differenceC);
  if (!Number.isFinite(difference)) return "";
  const unit = typeof unitPreference === "function" && unitPreference("waterTemperature") === "C" ? "C" : "F";
  const shown = Math.abs(unit === "F" ? difference * 1.8 : difference);
  if (shown < 0.05) return translate("No change");
  return translate("{value} °{unit} {trend}")
    .replace("{value}", shown.toFixed(1)).replace("{unit}", unit).replace("{trend}", translate(difference < 0 ? colder : warmer));
}

export function upwellingReading(value) {
  const kind = value.kind;
  const rows = [
    Number.isFinite(value.surfaceC) ? ["Surface temperature", waterTemperatureLabel(value.surfaceC)] : null,
    Number.isFinite(value.surfaceC) && Number.isFinite(value.surroundingC) ? ["Than water nearby", temperatureDifferenceLabel(value.surfaceC - value.surroundingC)] : null,
    Number.isFinite(value.change24hC) ? ["24h model change", temperatureDifferenceLabel(value.change24hC, "cooler", "warmer")] : null,
    Number.isFinite(value.thermoclineShiftMeters) && Math.abs(value.thermoclineShiftMeters) >= 1.5
      ? ["Thermocline", translate("{depth} {direction} than nearby").replace("{depth}", greatLakesDepthLabel(Math.abs(value.thermoclineShiftMeters))).replace("{direction}", translate(value.thermoclineShiftMeters > 0 ? "deeper" : "shallower"))] : null,
    Number.isFinite(value.relativeChange24hC) ? ["Change relative to nearby", temperatureDifferenceLabel(value.relativeChange24hC, "more cooling", "more warming")] : null
  ];
  return {
    label: kind === "upwelling" ? "Upwelling" : kind === "downwelling" ? "Downwelling" : "Upwelling & downwelling",
    value: kind ? (value.confidence === "supported" ? "Likely" : "Possible") : value.assessment && value.assessment !== "assessed" ? "Unable to assess" : "No clear signal",
    note: kind ? (value.confidence === "supported" ? "Surface and subsurface temperature evidence agree" : "Temperature pattern suggests this; water movement is not confirmed")
      : value.openWater === false ? translate("Too shallow or missing data (under {depth})").replace("{depth}", greatLakesDepthLabel(10))
        : value.assessment === "insufficient-reference-data" ? "Not enough nearby model water to compare"
          : value.assessment === "insufficient-stratification" ? "Not enough evidence of nearby warm water over colder water" : "",
    rows
  };
}

export function renderGreatLakesThermoclineRasters(rasters, loadRevision) {
  if (loadRevision !== greatLakesLoadRevision || greatLakesControlValue("layer") !== "thermocline") return;
  drawPaletteRasters(rasters, "thermocline", { opacity: 0.88, className: "great-lakes-thermocline-raster" });
}

export function renderGreatLakesCurrentRasters(rasters, loadRevision) {
  if (loadRevision !== greatLakesLoadRevision || greatLakesControlValue("layer") !== "currents") return;
  drawPaletteRasters(rasters, "currents", { opacity: 0.8, className: "great-lakes-current-raster" });
}

export function clearGreatLakesVisuals() {
  stopPaletteFit();
  clearGreatLakesAnimationVisuals();
  greatLakesParticleLayer?.remove();
  greatLakesParticleLayer = null;
  greatLakesWaveArrowLayer?.remove();
  greatLakesWaveArrowLayer = null;
  greatLakesConditionsLayer.clearLayers();
  document.querySelectorAll(".great-lakes-temperature-raster, .great-lakes-thermocline-raster, .great-lakes-current-raster, .great-lakes-wave-raster").forEach((image) => image.remove());
}

export function renderGreatLakesCurrents(points, zoom, target = greatLakesConditionsLayer, opacity = 1) {
  const stride = zoom <= 5 ? 12 : zoom <= 7 ? 8 : zoom <= 9 ? 5 : 3;
  const bySpeed = greatLakesFlowColor === FLOW_COLOR_BY_SPEED;
  points.filter((_, index) => index % stride === 0).forEach((point) => {
    const size = Math.round(Math.max(14, Math.min(30, 14 + point.speed * 50)));
    const fill = bySpeed ? `;fill:${paletteColor(point.speed / greatLakesCurrentSpeedMax, CURRENT_FLOW_SPEED_COLOR_STOPS)}` : "";
    const icon = L.divIcon({ className: "great-lakes-current-arrow", iconSize: [size, size], iconAnchor: [size / 2, size / 2], html: html`<svg viewBox="0 0 24 24" width="${size}" height="${size}" style="transform:rotate(${Math.round(point.direction)}deg)${fill}" aria-hidden="true"><path d="M12 2.5 19 20.5 12 16.2 5 20.5Z"/></svg>` });
    L.marker([point.latitude, point.longitude], { icon, interactive: false, keyboard: false, opacity }).addTo(target);
  });
}

// Keep the desktop palettes aligned with the public Great Lakes API layers.
export const TEMPERATURE_COLOR_STOPS = [
  [0, [58, 40, 168]], [0.13, [36, 92, 226]], [0.27, [14, 152, 242]], [0.4, [12, 204, 222]],
  [0.53, [34, 208, 136]], [0.66, [150, 222, 48]], [0.78, [252, 218, 36]], [0.89, [252, 140, 28]], [1, [228, 40, 52]]
];
export const CURRENT_SPEED_COLOR_STOPS = [
  [0, [22, 58, 128]], [0.22, [40, 92, 178]], [0.45, [98, 70, 186]],
  [0.68, [172, 60, 170]], [0.86, [232, 86, 118]], [1, [252, 158, 72]]
];
export const CURRENT_COLOR_MAX_METERS_PER_SECOND = 0.5;
// Speed-coloured flow lines: brighter than the speed shading so slow (most)
// water is still visible over the map and over temperature colours.
export const CURRENT_FLOW_SPEED_COLOR_STOPS = [
  [0, [125, 225, 255]], [0.25, [70, 232, 160]], [0.5, [250, 232, 60]], [0.75, [255, 146, 40]], [1, [255, 56, 96]]
];
// Speed-coloured flow uses the loaded layer's legend range so lines match it.
export let greatLakesCurrentSpeedMax = CURRENT_COLOR_MAX_METERS_PER_SECOND;
export const SPEED_FLOW_COLOR_BINS = 10;

export function paletteRgb(position, stops) {
  const clamped = Math.max(0, Math.min(1, Number(position) || 0));
  const upper = stops.findIndex(([stop]) => clamped <= stop);
  const [highStop, highColor] = stops[Math.max(0, upper)];
  const [lowStop, lowColor] = stops[Math.max(0, upper - 1)];
  const fraction = highStop === lowStop ? 0 : (clamped - lowStop) / (highStop - lowStop);
  return lowColor.map((channel, index) => Math.round(channel + (highColor[index] - channel) * fraction)).join(", ");
}

export function paletteColor(position, stops) {
  return `rgb(${paletteRgb(position, stops)})`;
}

export function setCurrentSpeedMax(metadata = {}) {
  const maximum = Number(metadata.maxSpeedMetersPerSecond);
  greatLakesCurrentSpeedMax = Number.isFinite(maximum) && maximum > 0 ? maximum : CURRENT_COLOR_MAX_METERS_PER_SECOND;
}

// Palette bin for a speed: lines are drawn in a few batches, one per bin.
export function speedColorBin(speed, maximum = greatLakesCurrentSpeedMax, bins = SPEED_FLOW_COLOR_BINS) {
  return Math.max(0, Math.min(bins - 1, Math.floor((Number(speed) || 0) / maximum * bins)));
}

export function speedBinColors(bins = SPEED_FLOW_COLOR_BINS) {
  return Array.from({ length: bins }, (_, bin) => paletteRgb((bin + 0.5) / bins, CURRENT_FLOW_SPEED_COLOR_STOPS));
}

export function currentColor(speed) {
  return paletteColor((Number(speed) || 0) / CURRENT_COLOR_MAX_METERS_PER_SECOND, CURRENT_SPEED_COLOR_STOPS);
}

export function currentDirectionLabel(degrees) {
  const points = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return points[Math.round(degrees / 22.5) % points.length];
}

export function currentProfileDepthLabel(meters) {
  if (meters <= 0.25) return translate("Surface");
  return typeof formatUnitValue === "function"
    ? formatUnitValue(meters, "depth", "m", { decimals: meters < 10 ? 1 : 0 })
    : `${meters.toFixed(meters < 10 ? 1 : 0)} m`;
}

export function currentProfileHtml(profile, selectedDepthMeters) {
  const values = (profile.values || []).filter((value) => [value.depthMeters, value.speedMetersPerSecond, value.directionDegrees].every(Number.isFinite));
  if (!values.length) return html`<p class="great-lakes-current-empty">${translate("No current profile is available at this point. Try another point on the lake.")}</p>`;
  const selectedDepth = Number(selectedDepthMeters) || 0;
  const closest = values.reduce((best, value, index) => Math.abs(value.depthMeters - selectedDepth) < Math.abs(values[best].depthMeters - selectedDepth) ? index : best, 0);
  const maximumSpeed = Math.max(...values.map((value) => value.speedMetersPerSecond), 0.01);
  const time = profile.historyTime ? historyTimeLabel(profile.validTime || profile.historyTime) : friendlyTime(profile.validTime);
  const distance = Number.isFinite(profile.sampleDistanceKm) ? ` · ${translate("Model point {distance} km away").replace("{distance}", profile.sampleDistanceKm.toFixed(1))}` : "";
  const rows = joinHtml(values.map((value, index) => {
    const speed = value.speedMetersPerSecond;
    const bearing = Math.round(value.directionDegrees) % 360;
    const direction = speed < 0.001 ? translate("Still") : `${translate("Toward")} ${currentDirectionLabel(value.directionDegrees)} · ${bearing}°`;
    const width = speed ? Math.max(3, speed / maximumSpeed * 100) : 0;
    const arrow = speed < 0.001 ? "" : html`<svg viewBox="0 0 20 20" aria-hidden="true" style="transform:rotate(${bearing}deg)"><path d="M10 17V3m0 0L5 8m5-5 5 5" /></svg>`;
    return html`<div class="great-lakes-current-row${index === closest ? " is-closest" : ""}" role="listitem" aria-label="${currentProfileDepthLabel(value.depthMeters)}: ${currentSpeedLabel(speed)}, ${direction}">
      <span class="great-lakes-current-depth">${currentProfileDepthLabel(value.depthMeters)}</span>
      <span class="great-lakes-current-track" aria-hidden="true"><i style="width:${width}%;background:${currentColor(speed)}"></i></span>
      <strong>${currentSpeedLabel(speed)}</strong>
      <span class="great-lakes-current-direction">${arrow}${speed < 0.001 ? translate("Still") : html`<span><span class="great-lakes-current-toward">${translate("Toward")} </span>${currentDirectionLabel(value.directionDegrees)} <small>${bearing}°</small></span>`}</span>
    </div>`;
  }), "");
  const source = profile.historyTime ? translate("Saved NOAA conditions") : translate("NOAA forecast");
  const surfaceOnly = profile.surfaceOnly ? ` · ${translate("Surface only for past hours")}` : "";
  return html`<p class="great-lakes-current-meta">${time ? `${source} ${translate("for")} ${time}` : source}${distance}${surfaceOnly}</p>
    <div class="great-lakes-current-chart" role="list" aria-label="${translate("Current speed and direction by depth")}">${rows}</div>`;
}

export async function showGreatLakesCurrentProfile({ latitude, longitude }) {
  document.querySelector(".great-lakes-current-dialog")?.remove();
  const dialog = document.createElement("dialog");
  dialog.className = "great-lakes-current-dialog";
  setHtml(dialog, html`<form method="dialog"><button class="icon-button" aria-label="${translate("Close current profile")}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10m0-10L7 17"/></svg></button></form><h3>${translate("Underwater current by depth")}</h3><div data-gl-current-profile-content role="status">${translate("Loading NOAA current profile…")}</div>`);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
  const selectedDepth = greatLakesShownDepth();
  try {
    const profile = await window.noaaGreatLakesApi.currentProfile({ forecastHour: greatLakesForecastHour(), latitude, longitude, models: greatLakesLoadedModelsKey, ...greatLakesTimeParams() });
    if (dialog.isConnected) {
      const content = dialog.querySelector("[data-gl-current-profile-content]");
      content.removeAttribute("role");
      setHtml(content, profile.available ? currentProfileHtml(profile, selectedDepth) : html`<p class="great-lakes-current-empty">${translate("No current profile is available at this point. Try another point on the lake.")}</p>`);
    }
  } catch {
    if (dialog.isConnected) dialog.querySelector("[data-gl-current-profile-content]").textContent = translate("NOAA current data is unavailable. Close this view and try again shortly.");
  }
}

export async function greatLakesMapInspection({ latitude, longitude }) {
  if (!greatLakesActiveLayer) return "";
  const depth = greatLakesShownDepth(), forecastHour = greatLakesForecastHour();
  const models = greatLakesLoadedModelsKey, timeParams = greatLakesTimeParams();
  const temperatureLabel = (value) => {
    const depthMeters = Number(value?.depthMeters ?? depth);
    return depthMeters > 0.25 ? translate("Temperature at {depth}").replace("{depth}", greatLakesDepthLabel(depthMeters)) : "Surface temperature";
  };
  const hasWaterTemperature = (value) => Boolean(
    value?.available && value.temperatureC !== null && value.temperatureC !== undefined && Number.isFinite(Number(value.temperatureC))
  );
  const profileTemperature = (profile) => {
    const values = (profile?.values || []).filter((value) => value
      && value.depthMeters !== null && value.depthMeters !== undefined
      && value.temperatureC !== null && value.temperatureC !== undefined
      && Number.isFinite(Number(value.depthMeters)) && Number.isFinite(Number(value.temperatureC)));
    return values.length
      ? values.reduce((best, value) => Math.abs(Number(value.depthMeters) - Number(depth)) < Math.abs(Number(best.depthMeters) - Number(depth)) ? value : best, values[0])
      : null;
  };
  const temperatureUnavailableNote = "No model water-temperature reading is available at this point. Try a point farther out over the lake.";
  const unavailableTemperatureReading = (value) => readingHtml({
    label: temperatureLabel(value || { depthMeters: depth }),
    value: "Unavailable",
    note: value?.errors?.[0] || (value ? temperatureUnavailableNote : "NOAA water-temperature data is temporarily unavailable. Try again shortly.")
  });
  const profileModelPointLabel = (profile) => {
    const modelPoint = profile?.modelLocation;
    return Number.isFinite(Number(modelPoint?.latitude)) && Number.isFinite(Number(modelPoint?.longitude))
      ? `${Number(modelPoint.latitude).toFixed(3)}, ${Number(modelPoint.longitude).toFixed(3)}`
      : "nearby wet model cell";
  };
  const nearbyProfileTemperatureReading = (profile, value) => {
    const pointLabel = profileModelPointLabel(profile);
    const time = profile?.stale ? friendlyTime(profile.lastAvailableAt || profile.validTime) : "";
    const note = profile?.stale
      ? `Saved NOAA profile${time ? ` · last available ${time}` : ""}. Model point ${pointLabel}.`
      : `Nearest wet ${profile?.model || "NOAA"} model point · ${pointLabel}.`;
    return readingHtml({
      label: temperatureLabel(value),
      value: waterTemperatureLabel(Number(value.temperatureC)),
      note,
      action: profileActionHtml(latitude, longitude)
    });
  };
  if (greatLakesActiveLayer === "air-temperature") {
    try {
      const pinned = greatLakesAnimationPointParams();
      if (greatLakesAnimationActive() && !pinned.frame) throw new Error("Displayed frame has no snapshot identifier");
      const value = await window.noaaGreatLakesApi.airTemperatureValue({ forecastHour, latitude, longitude, ...pinned });
      return readingHtml({
        label: "Air temperature",
        value: value.available && Number.isFinite(value.temperatureC) ? waterTemperatureLabel(value.temperatureC) : "Unavailable",
        note: value.available ? "NOAA HRRR · 2 m air temperature" : "NOAA HRRR air-temperature data is unavailable here.",
        rows: value.available ? [["Height above ground", "2 m"], ["Model", value.model || "HRRR"], ...(value.validTime ? [["Valid time", historyTimeLabel(value.validTime)]] : [])] : []
      });
    } catch {
      return readingHtml({ label: "Air temperature", value: "Unavailable", note: "The displayed NOAA HRRR air-temperature frame is unavailable. Try another forecast." });
    }
  }
  if (greatLakesActiveLayer === "bottom-temperature") {
    try {
      const value = await window.noaaGreatLakesApi.bottomTemperatureValue({
        forecastHour, latitude, longitude, ...greatLakesAnimationPointParams()
      });
      return readingHtml({
        label: "Bottom temperature",
        value: value.available ? waterTemperatureLabel(value.temperatureC) : "Unavailable",
        note: value.available ? "Deepest valid model reading near the lakebed." : "NOAA bottom-temperature data is unavailable here.",
        rows: value.available ? [["Model depth", greatLakesDepthLabel(value.depthMeters)]] : [],
        action: profileActionHtml(latitude, longitude)
      });
    } catch {
      return readingHtml({ label: "Bottom temperature", value: "Unavailable", note: "NOAA bottom-temperature data is temporarily unavailable." });
    }
  }
  if (greatLakesActiveLayer === "wind") {
    return windReading(await window.noaaGreatLakesApi.windValue({ forecastHour, latitude, longitude }).catch(() => null));
  }
  if (greatLakesActiveLayer === "target-temperature") {
    const value = await window.noaaGreatLakesApi.targetTemperatureValue({ forecastHour, targetC: targetTemperatureC, latitude, longitude }).catch(() => null);
    return readingHtml({ label: translate("Depth of {temperature}").replace("{temperature}", waterTemperatureLabel(targetTemperatureC)), value: !value?.available ? "Unavailable" : value.crossings?.length ? value.crossings.map(match => {
      const top = greatLakesDepthValueLabel(match.topMeters), bottom = greatLakesDepthValueLabel(match.bottomMeters);
      return top === bottom ? top : top + " – " + bottom;
    }).join(", ") : "No match", action: profileActionHtml(latitude, longitude) });
  }
  if (greatLakesActiveLayer === "upwelling") {
    const value = await window.noaaGreatLakesApi.upwellingValue({ forecastHour, latitude, longitude, ...timeParams }).catch(() => null);
    if (!value?.available) return value?.savedMapOnly ? readingHtml({ label: "Upwelling & downwelling", value: "Map only", note: "Past hours keep the map, not the readings behind it" }) : "";
    return readingHtml({ ...upwellingReading(value), action: profileActionHtml(latitude, longitude) });
  }
  if (greatLakesActiveLayer === "waves") {
    const value = await window.noaaGreatLakesApi.waveValue({ forecastHour, latitude, longitude, ...timeParams }).catch(() => null);
    if (!value?.available) return "";
    return readingHtml({
      label: "Wave height",
      value: waveHeightLabel(value.heightMeters),
      note: waveChopLabel(value.heightMeters),
      rows: [
        ["Period", Number.isFinite(Number(value.periodSeconds)) ? `${Number(value.periodSeconds).toFixed(0)} s` : ""],
        ["Coming from", Number.isFinite(Number(value.directionDegrees)) ? waveDirectionText(value.directionDegrees).replace(/^From /, "") : ""]
      ]
    });
  }
  if (greatLakesActiveLayer === "currents") {
    const wantsTemperature = greatLakesControlValue("current-background") === "temperature";
    const [current, temperatureValue, temperatureProfile] = await Promise.all([
      window.noaaGreatLakesApi.currentProfile({ forecastHour, latitude, longitude, models, ...timeParams }).catch(() => null),
      wantsTemperature ? window.noaaGreatLakesApi.temperatureValue({ forecastHour, depth, resolution: CURRENT_BACKGROUND_RESOLUTION, latitude, longitude, models, ...timeParams }).catch(() => null) : null,
      wantsTemperature ? window.noaaGreatLakesApi.profile({ forecastHour, latitude, longitude, models, ...timeParams }).catch(() => null) : null
    ]);
    const values = current?.available ? (current.values || []).filter((value) => Number.isFinite(value.speedMetersPerSecond)) : [];
    const nearbyTemperature = wantsTemperature && !hasWaterTemperature(temperatureValue) && !greatLakesAnimationActive() && temperatureProfile?.available
      ? profileTemperature(temperatureProfile)
      : null;
    if (!values.length) {
      if (!wantsTemperature) return "";
      if (hasWaterTemperature(temperatureValue)) return readingHtml({ label: temperatureLabel(temperatureValue), value: waterTemperatureLabel(Number(temperatureValue.temperatureC)) });
      if (nearbyTemperature) return nearbyProfileTemperatureReading(temperatureProfile, nearbyTemperature);
      return unavailableTemperatureReading(temperatureValue);
    }
    const selected = values.reduce((best, value) => Math.abs(value.depthMeters - Number(depth)) < Math.abs(best.depthMeters - Number(depth)) ? value : best, values[0]);
    const speed = selected.speedMetersPerSecond;
    const still = speed < 0.001;
    return readingHtml({
      label: Number(selected.depthMeters) > 0.25 ? translate("Current at {depth}").replace("{depth}", currentProfileDepthLabel(selected.depthMeters)) : translate("Surface current"),
      value: currentSpeedLabel(speed),
      icon: still ? "" : directionIconHtml(selected.directionDegrees),
      note: still ? "Still" : translate("Toward {direction} · {degrees}°").replace("{direction}", currentDirectionLabel(selected.directionDegrees)).replace("{degrees}", String(Math.round(selected.directionDegrees) % 360)),
      rows: wantsTemperature ? [
        [
          hasWaterTemperature(temperatureValue) ? temperatureLabel(temperatureValue) : nearbyTemperature ? temperatureLabel(nearbyTemperature) : temperatureLabel({ depthMeters: depth }),
          hasWaterTemperature(temperatureValue) ? waterTemperatureLabel(Number(temperatureValue.temperatureC)) : nearbyTemperature ? waterTemperatureLabel(Number(nearbyTemperature.temperatureC)) : "Unavailable"
        ],
        nearbyTemperature ? [temperatureProfile?.stale ? "Saved model point" : "Model point", profileModelPointLabel(temperatureProfile)] : null
      ] : [],
      action: currentProfileActionHtml(latitude, longitude)
    });
  }
  const resolution = GREAT_LAKES_LAYER_RESOLUTION;
  try {
    if (greatLakesActiveLayer === "thermocline") {
      const profile = await window.noaaGreatLakesApi.profile({ forecastHour, latitude, longitude, models, ...timeParams });
      if (!profile?.available) return "";
      const surface = (profile.values || [])[0];
      const band = thermoclineBand(profile.thermocline);
      return readingHtml({
        label: "Thermocline",
        value: band ? greatLakesDepthLabel(band.top) : "None",
        note: band ? `Down to ${greatLakesDepthLabel(band.bottom)} · ${thicknessLabel(band)}` : profile.noThermocline === "gradual" ? "" : "Mixed top to bottom",
        rows: [surface ? ["Surface temperature", waterTemperatureLabel(surface.temperatureC)] : null],
        action: profileActionHtml(latitude, longitude)
      });
    }
    const [value, profile] = await Promise.all([
      window.noaaGreatLakesApi.temperatureValue({ forecastHour, depth, resolution, latitude, longitude, models, ...timeParams }).catch(() => null),
      window.noaaGreatLakesApi.profile({ forecastHour, latitude, longitude, models, ...timeParams }).catch(() => null)
    ]);
    if (!hasWaterTemperature(value)) {
      const nearbyValue = !greatLakesAnimationActive() ? profileTemperature(profile) : null;
      if (profile?.available && nearbyValue) return nearbyProfileTemperatureReading(profile, nearbyValue);
      return unavailableTemperatureReading(value);
    }
    return readingHtml({
      label: temperatureLabel(value),
      value: waterTemperatureLabel(value.temperatureC),
      rows: [profile?.available ? ["Thermocline", thermoclineRangeLabel(profile.thermocline, profile.noThermocline)] : null],
      action: profileActionHtml(latitude, longitude)
    });
  } catch { return ""; }
}

// "55–66 ft" for a card row; "None (mixed)" or "None" without a thermocline.
export function thermoclineRangeLabel(thermocline, noThermocline) {
  return depthRangeLabel(thermoclineBand(thermocline)) || (noThermocline === "gradual" ? "None" : "None (mixed)");
}

export const CURRENT_PARTICLE_DENSITY = { low: 2500, medium: 4500, high: 9500, "very-high": 14000 };
const CURRENT_FRAME_MS = 1000 / 60;
const CURRENT_TRAIL_RETENTION = 0.972;

// Index native shoreline edges by latitude so each particle check touches only
// nearby mesh edges, while retaining every NOAA shoreline vertex.
export function decodeModelShoreline(rings) {
  if (!rings?.length) return null;
  const edges = rings.flatMap((ring) => ring.map((point, index) => [point, ring[(index + 1) % ring.length]]));
  let south = Infinity, north = -Infinity;
  for (const [[, firstLatitude], [, secondLatitude]] of edges) {
    south = Math.min(south, firstLatitude, secondLatitude);
    north = Math.max(north, firstLatitude, secondLatitude);
  }
  if (!(north > south)) return null;
  const buckets = Array.from({ length: 256 }, () => []);
  const bucket = (latitude) => Math.max(0, Math.min(255, Math.floor((latitude - south) / (north - south) * 256)));
  for (const edge of edges) {
    const low = bucket(Math.min(edge[0][1], edge[1][1]));
    const high = bucket(Math.max(edge[0][1], edge[1][1]));
    for (let index = low; index <= high; index += 1) buckets[index].push(edge);
  }
  return (latitude, longitude) => {
    if (latitude < south || latitude > north) return false;
    let inside = false;
    for (const [[firstLongitude, firstLatitude], [secondLongitude, secondLatitude]] of buckets[bucket(latitude)]) {
      if ((firstLatitude > latitude) !== (secondLatitude > latitude)
        && longitude < firstLongitude + (latitude - firstLatitude) * (secondLongitude - firstLongitude) / (secondLatitude - firstLatitude)) {
        inside = !inside;
      }
    }
    return inside;
  };
}

const PARTICLE_WATER_MASKS = [
  { url: "/static/data/bathymetry/wave-mask/lake-erie.webp", bounds: [[41.0, -84.0008333333333], [43.0008333332533, -78.00000000024001]] },
  { url: "/static/data/bathymetry/wave-mask/lake-huron.webp", bounds: [[43.0, -84.5008333333333], [46.5008333331933, -79.6800000001928]] },
  { url: "/static/data/bathymetry/wave-mask/lake-michigan.webp", bounds: [[41.62, -88.0008333333333], [46.0908333331545, -84.50000000014]] },
  { url: "/static/data/bathymetry/wave-mask/lake-ontario.webp", bounds: [[43.15, -79.90083333333331], [44.2508333332893, -76.05000000015401]] },
  { url: "/static/data/bathymetry/wave-mask/lake-superior.webp", bounds: [[46.0, -92.2008333333333], [49.5008333331933, -84.000000000328]] }
];
let particleWaterMasksRequest = null;

function loadParticleWaterMasks() {
  if (!particleWaterMasksRequest) particleWaterMasksRequest = Promise.all(PARTICLE_WATER_MASKS.map(({ url, bounds }) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ image, bounds });
    image.onerror = () => reject(new Error("NOAA water mask unavailable"));
    image.src = url;
  }))).catch((error) => {
    particleWaterMasksRequest = null;
    throw error;
  });
  return particleWaterMasksRequest;
}

export function decodeGreatLakesWaterMask(mask) {
  if (!mask?.bits || !(mask.rows > 1) || !(mask.columns > 1)) return null;
  const binary = atob(mask.bits);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const rowStep = (mask.latitudeEnd - mask.latitudeStart) / (mask.rows - 1);
  const columnStep = (mask.longitudeEnd - mask.longitudeStart) / (mask.columns - 1);
  const shoreline = decodeModelShoreline(mask.rings);
  return (latitude, longitude) => {
    if (shoreline && !shoreline(latitude, longitude)) return false;
    if (shoreline && !mask.depthLimited) return true;
    const row = Math.round((latitude - mask.latitudeStart) / rowStep);
    const column = Math.round((longitude - mask.longitudeStart) / columnStep);
    if (row < 0 || row >= mask.rows || column < 0 || column >= mask.columns) return false;
    const index = row * mask.columns + column;
    return Boolean((bytes[index >> 3] >> (index & 7)) & 1);
  };
}

export function createCurrentFieldSampler(fields, isAllowedPoint = null) {
  if (fields[0]?.points) {
    const points = fields.flatMap((field) => field.points);
    const buckets = new Map();
    for (const point of points) {
      const key = `${Math.floor(point.latitude / 0.1)}:${Math.floor(point.longitude / 0.15)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(point);
    }
    return (latitude, longitude) => {
      if (isAllowedPoint && !isAllowedPoint(latitude, longitude)) return null;
      let best = null, bestDistance = Infinity;
      const row = Math.floor(latitude / 0.1), column = Math.floor(longitude / 0.15);
      for (let y = row - 1; y <= row + 1; y += 1) for (let x = column - 2; x <= column + 2; x += 1) {
        for (const point of buckets.get(`${y}:${x}`) || []) {
          const dy = (point.latitude - latitude) * 111.2;
          const dx = (point.longitude - longitude) * 111.2 * Math.cos(latitude * Math.PI / 180);
          const distance = dx * dx + dy * dy;
          if (distance < bestDistance) { best = point; bestDistance = distance; }
        }
      }
      // Wave direction samples are about 10 km apart. Stop the field at its
      // edge instead of letting particles cross large unsampled gaps.
      return bestDistance <= 18 * 18 ? { u: best.u, v: best.v } : null;
    };
  }
  const prepared = fields.map((field) => {
    const ys = field.latitudeAxis, xs = field.longitudeAxis;
    return {
      field, ys, xs, isWater: decodeGreatLakesWaterMask(field.waterMask),
      yMin: Math.min(ys[0], ys[ys.length - 1]), yMax: Math.max(ys[0], ys[ys.length - 1]),
      xMin: Math.min(xs[0], xs[xs.length - 1]), xMax: Math.max(xs[0], xs[xs.length - 1])
    };
  });
  const find = (axis, value) => {
    let low = 0, high = axis.length - 1;
    const ascending = axis[high] > axis[0];
    while (high - low > 1) { const middle = (low + high) >> 1; if (ascending ? axis[middle] < value : axis[middle] > value) low = middle; else high = middle; }
    return low;
  };
  return (latitude, longitude) => {
    if (isAllowedPoint && !isAllowedPoint(latitude, longitude)) return null;
    for (const { field, ys, xs, isWater, yMin, yMax, xMin, xMax } of prepared) {
      if (latitude < yMin || latitude > yMax || longitude < xMin || longitude > xMax) continue;
      if (isWater && !isWater(latitude, longitude)) continue;
      const row = find(ys, latitude), column = find(xs, longitude), index = row * field.columns + column;
      const ids = [index, index + 1, index + field.columns, index + field.columns + 1];
      const fy = (latitude - ys[row]) / (ys[row + 1] - ys[row]), fx = (longitude - xs[column]) / (xs[column + 1] - xs[column]);
      const weights = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
      // With a fine water mask the server has already extended velocities to
      // the shoreline; without one, only the coarse wet corners are usable.
      const corners = isWater ? [0, 1, 2, 3] : [0, 1, 2, 3].filter((position) => field.mask[ids[position]]);
      if (!corners.length) continue;
      const total = corners.reduce((sum, position) => sum + weights[position], 0);
      const blend = (values) => total ? corners.reduce((sum, position) => sum + values[ids[position]] * weights[position], 0) / total : values[ids[corners[0]]];
      return { u: blend(field.u), v: blend(field.v) };
    }
    return null;
  };
}

// NOAA directions describe where waves come from. Convert to the travel
// bearing. Particle speed follows wave height (particle-speed.js): still at
// flat water, creeping through calm and chop, racing at 8 ft and above.
export function waveParticleSpeed(heightMeters) {
  return dramaticParticleSpeed(heightMeters, WAVE_DEFAULT_MAX_METERS);
}

export function waveParticleFields(arrows) {
  const points = arrows.flatMap((arrow) => {
    if (!Number.isFinite(arrow.directionDegrees)) return [];
    const bearing = (arrow.directionDegrees + 180) * Math.PI / 180;
    const speed = waveParticleSpeed(arrow.heightMeters);
    return [{ latitude: arrow.latitude, longitude: arrow.longitude, u: Math.sin(bearing) * speed, v: Math.cos(bearing) * speed }];
  });
  return points.length ? [{ points }] : [];
}

export { currentPixelsPerFrame };

export function blendCurrentVectors(from, to, fraction) {
  if (!from || !to) return fraction < 0.5 ? from : to;
  const mix = Math.max(0, Math.min(1, fraction));
  return { u: from.u + (to.u - from.u) * mix, v: from.v + (to.v - from.v) * mix };
}

export function createParticleLayer(map, fields, { clipToGreatLakesWater = false, particleColor = null } = {}) {
  const createCanvas = () => {
    const layerCanvas = L.DomUtil.create("canvas", "great-lakes-current-flow leaflet-layer");
    layerCanvas.style.pointerEvents = "none";
    return layerCanvas;
  };
  let canvas = createCanvas();
  let webglRenderer = createWebGLParticleRenderer(canvas);
  let ctx = null;
  if (!webglRenderer) {
    canvas = createCanvas();
    ctx = canvas.getContext("2d");
  }
  const waterMaskCanvas = clipToGreatLakesWater ? document.createElement("canvas") : null;
  const waterMaskCtx = waterMaskCanvas?.getContext("2d", { willReadFrequently: true });
  let waterMaskPixels = null, waterMaskAlpha = null, waterMaskWidth = 0, waterMaskHeight = 0, waterMaskFailed = false;
  // Replaced when an animation moves to the next frame; particles keep flowing.
  let sample;
  const speedColors = speedBinColors();
  let explicitParticleColor = particleColor;
  const particles = [];
  let seeds = [];
  const baseDensity = CURRENT_PARTICLE_DENSITY[greatLakesControlValue("density")] || CURRENT_PARTICLE_DENSITY.medium;
  const speedScale = { slow: 0.5, normal: 1, fast: 1.9 }[greatLakesControlValue("animation-speed")] || 1;
  let frame = null, last = 0, active = true, origin = L.point(0, 0), size = L.point(0, 0), zoom = null;
  let particleWaterMasks = null;
  if (clipToGreatLakesWater) {
    loadParticleWaterMasks().then((masks) => {
      particleWaterMasks = masks;
      if (active) refresh();
    }).catch(() => { waterMaskFailed = true; waterMaskPixels = null; waterMaskAlpha = null; webglRenderer?.setWaterMask(null); });
  }
  // Warm-up frames are excluded: image decoding makes the first second slow.
  let frameTime = 16.67, framesSinceTrim = -120, minimumCount = 0;
  let fieldTransition = null;

  const toLatLng = (x, y) => map.layerPointToLatLng([x, y]);
  const inView = (x, y) => x >= origin.x && y >= origin.y && x <= origin.x + size.x && y <= origin.y + size.y;

  function rebuildWaterMask() {
    if (!waterMaskCanvas || !waterMaskCtx) return;
    waterMaskCanvas.width = Math.max(1, Math.ceil(size.x));
    waterMaskCanvas.height = Math.max(1, Math.ceil(size.y));
    waterMaskWidth = waterMaskCanvas.width;
    waterMaskHeight = waterMaskCanvas.height;
    waterMaskPixels = null;
    waterMaskAlpha = null;
    webglRenderer?.setWaterMask(null);
    if (waterMaskFailed || !particleWaterMasks?.length) return;
    waterMaskCtx.clearRect(0, 0, waterMaskWidth, waterMaskHeight);
    waterMaskCtx.imageSmoothingEnabled = true;
    try {
      for (const { image, bounds: [[south, west], [north, east]] } of particleWaterMasks) {
        const topLeft = map.latLngToContainerPoint([north, west]);
        const bottomRight = map.latLngToContainerPoint([south, east]);
        waterMaskCtx.drawImage(image, topLeft.x, topLeft.y, bottomRight.x - topLeft.x, bottomRight.y - topLeft.y);
      }
      const rgba = waterMaskCtx.getImageData(0, 0, waterMaskWidth, waterMaskHeight).data;
      const waterPixels = waterMaskWidth * waterMaskHeight;
      const packed = new Uint8Array(Math.ceil(waterPixels / 8));
      const coverage = new Uint8Array(waterPixels);
      for (let index = 0; index < waterPixels; index += 1) {
        const alpha = rgba[index * 4 + 3];
        coverage[index] = alpha;
        if (alpha > 48) packed[index >> 3] |= 1 << (index & 7);
      }
      waterMaskPixels = packed;
      waterMaskAlpha = coverage;
      webglRenderer?.setWaterMask(coverage, waterMaskWidth, waterMaskHeight);
    } catch {
      // A failed native mask should hide flow instead of drawing it over land.
      waterMaskFailed = true;
      waterMaskPixels = null;
      waterMaskAlpha = null;
      webglRenderer?.setWaterMask(null);
    }
  }

  function isLakeWater(latitude, longitude) {
    if (!waterMaskPixels) return false;
    const point = map.latLngToContainerPoint([latitude, longitude]);
    const x = Math.floor(point.x), y = Math.floor(point.y);
    if (x < 0 || y < 0 || x >= waterMaskWidth || y >= waterMaskHeight) return false;
    const index = y * waterMaskWidth + x;
    return Boolean((waterMaskPixels[index >> 3] >> (index & 7)) & 1);
  }

  const allowedPoint = clipToGreatLakesWater ? isLakeWater : null;
  sample = createCurrentFieldSampler(fields, allowedPoint);

  function spawn(particle) {
    particle.vector = null;
    if (!seeds.length) return particle;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const seed = seeds[Math.floor(Math.random() * seeds.length)];
      const x = seed.x + (Math.random() - 0.5) * seed.width;
      const y = seed.y + (Math.random() - 0.5) * seed.height;
      const latlng = toLatLng(x, y);
      const vector = sample(latlng.lat, latlng.lng);
      // Fast water paints more pixels, so give slower eddies more seeds.
      if (vector && currentPixelsPerFrame(Math.hypot(vector.u, vector.v)) && Math.random() * (1 + 2.2 * Math.hypot(vector.u, vector.v)) < 1) {
        particle.x = x;
        particle.y = y;
        particle.vector = vector;
        particle.age = 0;
        particle.maxAge = 120 + Math.random() * 200;
        particle.wait = 0;
        return particle;
      }
    }
    // Mostly-land views would otherwise retry every particle every frame.
    particle.wait = 8 + Math.floor(Math.random() * 24);
    return particle;
  }

  function reset() {
    // Stratify the spawn area. Land-heavy views get fewer particles rather
    // than concentrating a whole screen's budget in a narrow strip of water.
    seeds = [];
    let waterArea = 0;
    for (let y = 0; y < size.y; y += 24) for (let x = 0; x < size.x; x += 24) {
      const width = Math.min(24, size.x - x), height = Math.min(24, size.y - y);
      const point = { x: origin.x + x + width / 2, y: origin.y + y + height / 2, width, height };
      const latlng = toLatLng(point.x, point.y);
      const vector = sample(latlng.lat, latlng.lng);
      if (!vector || !currentPixelsPerFrame(Math.hypot(vector.u, vector.v))) continue;
      seeds.push(point);
      waterArea += width * height;
    }
    const count = Math.round(baseDensity * Math.min(1.8, waterArea / (1280 * 800)));
    minimumCount = Math.round(count * 0.45);
    // Preserve moving heads through a pan/resize; only new slots are seeded.
    if (map.getZoom() !== zoom) particles.length = 0;
    particles.length = Math.min(particles.length, count);
    for (let index = particles.length; index < count; index += 1) {
      const particle = spawn({});
      particle.age = Math.random() * (particle.maxAge || 0);
      particles.push(particle);
    }
  }

  function position() {
    size = map.getSize();
    origin = map.containerPointToLayerPoint([0, 0]);
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    L.DomUtil.setPosition(canvas, origin);
    canvas.width = Math.round(size.x * ratio);
    canvas.height = Math.round(size.y * ratio);
    canvas.style.width = `${size.x}px`;
    canvas.style.height = `${size.y}px`;
    if (webglRenderer) webglRenderer.resize(size.x, size.y);
    else ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
    rebuildWaterMask();
  }

  function draw(steps) {
    // Fade the existing image by elapsed time, then paint only each head's new
    // movement. No discrete tail commits, shifting arrays or full trail redraws.
    const fadeAlpha = 1 - CURRENT_TRAIL_RETENTION ** steps;
    if (webglRenderer) {
      webglRenderer.fade(fadeAlpha, size.x, size.y);
      if (waterMaskAlpha) webglRenderer.applyWaterMask(size.x, size.y);
    } else if (ctx) {
      ctx.globalCompositeOperation = "destination-in";
      ctx.fillStyle = `rgba(0, 0, 0, ${CURRENT_TRAIL_RETENTION ** steps})`;
      ctx.fillRect(0, 0, size.x, size.y);
      ctx.globalCompositeOperation = "source-over";
    }
    if (clipToGreatLakesWater && !waterMaskPixels) return;

    const { rgb, halo, bySpeed } = explicitParticleColor ? { ...explicitParticleColor, bySpeed: false } : flowColorParts(greatLakesFlowColor);
    if (!webglRenderer && !ctx) return;
    const paths = new Array(bySpeed ? SPEED_FLOW_COLOR_BINS : 3).fill(null);
    for (const particle of particles) {
      if (particle.wait > 0) { particle.wait = Math.max(0, particle.wait - steps); continue; }
      if (!particle.vector || particle.age >= particle.maxAge || !inView(particle.x, particle.y)) {
        spawn(particle);
        if (!particle.vector) continue;
      }
      const speed = Math.hypot(particle.vector.u, particle.vector.v);
      const distance = currentPixelsPerFrame(speed) * speedScale * steps;
      if (!distance) { particle.vector = null; continue; }
      const x = particle.x, y = particle.y;
      const nextX = x + particle.vector.u / speed * distance;
      const nextY = y - particle.vector.v / speed * distance;
      if (!inView(nextX, nextY)) { particle.vector = null; continue; }
      const next = toLatLng(nextX, nextY);
      const vector = sample(next.lat, next.lng);
      if (!vector) { particle.vector = null; continue; }
      particle.x = nextX;
      particle.y = nextY;
      particle.vector = vector;
      particle.age += steps;
      const bin = bySpeed ? speedColorBin(speed, greatLakesCurrentSpeedMax) : speed > 0.4 ? 2 : speed > 0.1 ? 1 : 0;
      if (webglRenderer) {
        (paths[bin] || (paths[bin] = [])).push([x - origin.x, y - origin.y, nextX - origin.x, nextY - origin.y]);
      } else {
        const path = paths[bin] || (paths[bin] = new Path2D());
        path.moveTo(x - origin.x, y - origin.y);
        path.lineTo(nextX - origin.x, nextY - origin.y);
      }
    }
    if (webglRenderer) {
      const haloGroups = [], flowGroups = [];
      paths.forEach((segments, bin) => {
        if (!segments?.length) return;
        haloGroups.push({ segments, width: bySpeed ? 2.2 : 1.8, color: halo, alpha: 1 - 0.88 ** steps });
        const opacity = bySpeed ? 0.55 : [0.3, 0.46, 0.5][bin];
        flowGroups.push({ segments, width: bySpeed ? 1.3 : 1.05, color: bySpeed ? speedColors[bin] : rgb, alpha: 1 - (1 - opacity) ** steps });
      });
      webglRenderer.drawGroups([...haloGroups, ...flowGroups], size.x, size.y);
    } else if (ctx) {
      ctx.lineCap = "round";
      paths.forEach((path, bin) => {
        if (!path) return;
        // A restrained outline keeps coloured/black flow readable on any basemap.
        ctx.lineWidth = bySpeed ? 2.2 : 1.8;
        ctx.strokeStyle = `rgba(${halo}, ${1 - 0.88 ** steps})`;
        ctx.stroke(path);
        ctx.lineWidth = bySpeed ? 1.3 : 1.05;
        const opacity = bySpeed ? 0.55 : [0.3, 0.46, 0.5][bin];
        ctx.strokeStyle = `rgba(${bySpeed ? speedColors[bin] : rgb}, ${1 - (1 - opacity) ** steps})`;
        ctx.stroke(path);
      });
      if (waterMaskCanvas) {
        ctx.save();
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(waterMaskCanvas, 0, 0, size.x, size.y);
        ctx.restore();
      }
    }
  }

  function tick(now) {
    if (!active) return;
    frame = requestAnimationFrame(tick);
    if (document.hidden || canvas.style.visibility === "hidden") { last = 0; return; }
    const elapsed = last ? now - last : CURRENT_FRAME_MS;
    const steps = Math.min(2.5, elapsed / CURRENT_FRAME_MS);
    last = now;
    // Retire completed blends rather than retaining a chain of old fields.
    if (fieldTransition && now >= fieldTransition.ends) {
      sample = fieldTransition.target;
      fieldTransition = null;
    }
    frameTime = frameTime * 0.95 + Math.min(elapsed, 100) * 0.05;
    if (++framesSinceTrim > 60 && frameTime > 22 && particles.length > minimumCount) {
      particles.length = Math.max(minimumCount, Math.round(particles.length * 0.85));
      framesSinceTrim = 0;
    }
    draw(steps);
  }

  function hide() { canvas.style.visibility = "hidden"; }
  function refresh() {
    position();
    reset();
    zoom = map.getZoom();
    last = 0;
    canvas.style.visibility = "";
  }

  return {
    addTo() {
      map.getPane("overlayPane").appendChild(canvas);
      refresh();
      map.on("zoomstart", hide);
      map.on("resize viewreset moveend", refresh);
      frame = requestAnimationFrame(tick);
      return this;
    },
    setFields(next, { durationMs = 0 } = {}) {
      const target = createCurrentFieldSampler(next, allowedPoint);
      if (!durationMs) { sample = target; fieldTransition = null; return; }
      const previous = sample, started = performance.now();
      fieldTransition = { target, ends: started + durationMs };
      sample = (latitude, longitude) => {
        const fraction = Math.min(1, (performance.now() - started) / durationMs);
        if (fraction >= 1) return target(latitude, longitude);
        return blendCurrentVectors(previous(latitude, longitude), target(latitude, longitude), fraction);
      };
    },
    setParticleColor(next) {
      explicitParticleColor = next;
      if (webglRenderer) webglRenderer.clear();
      else ctx?.clearRect(0, 0, size.x, size.y);
    },
    remove() {
      active = false;
      cancelAnimationFrame(frame);
      map.off("zoomstart", hide);
      map.off("resize viewreset moveend", refresh);
      webglRenderer?.dispose();
      canvas.remove();
    }
  };
}

// The server keeps NOAA data current; an open page checks this often whether
// a new run or the next hourly frame is being served and reloads only then.
export const GREAT_LAKES_STATUS_POLL_MS = 5 * 60 * 1000;
const greatLakesStatusCache = new Map();
export let greatLakesLoadedDataVersion = "";
let greatLakesAvailability = null;

export async function greatLakesDataStatus(modelsKey, { fresh = false } = {}) {
  const layer = greatLakesControlValue("layer");
  const cacheKey = ["air-temperature", "radar"].includes(layer) ? layer : modelsKey;
  const cached = greatLakesStatusCache.get(cacheKey);
  if (!fresh && cached && Date.now() - cached.at < 60 * 1000) return cached.status;
  try {
    const status = await window.noaaGreatLakesApi.status({ models: modelsKey, layer, signal: AbortSignal.timeout(5000) });
    greatLakesStatusCache.set(cacheKey, { status, at: Date.now() });
    return status;
  } catch {
    return cached?.status || null;
  }
}

// "tonight at 10 PM", "tomorrow at 4 AM", "Sunday at 10:30 PM" instead of a numeric date.
export function friendlyTime(value, now = Date.now()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const startOfDay = (time) => { const day = new Date(time); day.setHours(0, 0, 0, 0); return day.getTime(); };
  const days = Math.round((startOfDay(date) - startOfDay(now)) / 86400000);
  const time = date.toLocaleTimeString(locale(), date.getMinutes() ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" });
  const day = days === 0 ? translate(date.getHours() >= 18 ? "tonight" : "today")
    : days === 1 ? translate("tomorrow")
    : days === -1 ? translate("yesterday")
    : days < -1 || days > 6 ? date.toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric" })
    : date.toLocaleDateString(locale(), { weekday: "long" });
  return `${day} ${translate("at")} ${time}`;
}

export function friendlyWait(milliseconds) {
  const minutes = Math.round(milliseconds / 60000);
  if (minutes < 2) return translate("in a minute or so");
  if (minutes < 55) return translate("in about {minutes} minutes").replace("{minutes}", String(minutes));
  const hours = Math.round(minutes / 60);
  return hours === 1 ? translate("in about an hour") : translate("in about {hours} hours").replace("{hours}", String(hours));
}

function runTimestamp(model) {
  const explicit = Date.parse(model?.runTime || "");
  if (Number.isFinite(explicit)) return explicit;
  const match = String(model?.run || "").match(/^(\d{8})t(\d{2})z$/i);
  if (!match) return NaN;
  const day = match[1];
  return Date.parse(day.slice(0, 4) + "-" + day.slice(4, 6) + "-" + day.slice(6, 8) + "T" + match[2] + ":00:00Z");
}

function generatedNote(times, now) {
  const valid = times.filter(Number.isFinite);
  if (!valid.length) return "";
  return " " + translate("Data generated by NOAA {time}.").replace("{time}", friendlyTime(new Date(Math.max(...valid)), now));
}

export function dataGeneratedNote(status, metadata, now = Date.now()) {
  const layerTimes = [...(metadata?.models || []).map(runTimestamp), runTimestamp(metadata || {})].filter(Number.isFinite);
  if (layerTimes.length) return generatedNote(layerTimes, now);
  return generatedNote(Object.values(status?.models || {}).map(model => Date.parse(model.runTime || "")), now);
}

export function waveDataGeneratedNote(status, metadata, now = Date.now()) {
  const layerTimes = [...(metadata?.models || []).map(runTimestamp), runTimestamp(metadata || {})].filter(Number.isFinite);
  if (layerTimes.length) return generatedNote(layerTimes, now);
  const runTime = Date.parse(status?.waves?.runTime || "");
  return generatedNote([runTime], now);
}

export async function refreshGreatLakesIfStale(map) {
  if (!map || !greatLakesActiveLayer || !greatLakesLoadedModelsKey || document.hidden) return false;
  if (greatLakesHistoryMode()) {
    // A selected past sample never changes; new site samples become choices.
    await loadGreatLakesHistoryIndex({ fresh: true });
    syncHistoryInput();
    return false;
  }
  const status = await greatLakesDataStatus(greatLakesLoadedModelsKey, { fresh: true });
  const version = greatLakesDataVersion(status, greatLakesActiveLayer);
  const retryingFallback = ["fallback", "waiting", "error"].includes(greatLakesAvailability);
  if (!version || (version === greatLakesLoadedDataVersion && !retryingFallback)) return false;
  if (retryingFallback && version === greatLakesLoadedDataVersion) {
    for (const key of greatLakesPayloadCache.keys()) {
      try {
        if (JSON.parse(key).layer === greatLakesActiveLayer) greatLakesPayloadCache.delete(key);
      } catch { /* Ignore cache keys from older app versions. */ }
    }
  }
  await loadGreatLakesConditions(map);
  return true;
}

// Waves come from a separate hourly NOAA model with its own version, so the
// other layers are not reloaded every time a wave cycle arrives.
export function greatLakesDataVersion(status, layer) {
  if (layer === "air-temperature") return status?.airTemperatureVersion || "";
  if (layer === "radar") return status?.radarVersion || "";
  return (layer === "waves" ? status?.wavesVersion : status?.version) || "";
}

// Lets companion overlays (measurement points) match the visible temperature colours.
export function announceGreatLakesLayer(layer, metadata, temperatureMetadata = null) {
  document.dispatchEvent(new CustomEvent("great-lakes-layer-loaded", { detail: { layer, metadata, temperatureMetadata, depth: Number(greatLakesShownDepth()) || 0 } }));
}

// NOAA stores fixed depth levels (0, 1, 2, 4, 6 m …); the server shows the
// level nearest the slider, which can differ from the requested depth.
export function modelDepthShown(metadata = {}) {
  const depths = (metadata.models || []).map((model) => Number(model.selectedDepthMeters)).filter(Number.isFinite);
  return depths.length ? depths[0] : null;
}

export function modelDepthNote(requestedMeters, shownMeters) {
  if (!Number.isFinite(shownMeters) || Math.abs(shownMeters - requestedMeters) < 0.3) return "";
  return ` ${translate("Showing the model's {shown} level, the closest to {requested}.")
    .replace("{shown}", greatLakesDepthLabel(shownMeters))
    .replace("{requested}", greatLakesDepthLabel(requestedMeters))}`;
}

const MODEL_LAKE_NAMES = { LSOFS: "Lake Superior", LMHOFS: "Lakes Michigan and Huron", LEOFS: "Lake Erie", LOOFS: "Lake Ontario" };

// Lakes left blank because the chosen depth is deeper than they go.
export function tooShallowNote(models = []) {
  const shallow = models.filter((model) => model.tooShallow);
  const names = [...new Set(shallow.map((model) => MODEL_LAKE_NAMES[model.model] || model.model))];
  if (!names.length) return "";
  const list = new Intl.ListFormat(locale(), { style: "long", type: "conjunction" }).format(names.map(translate));
  return ` ${translate("The selected depth is below the model range for {lakes}; no values are shown.").replace("{lakes}", list)}`;
}

export async function loadGreatLakesConditions(map) {
  if (!greatLakesConditionsLayer) return;
  const loadRevision = ++greatLakesLoadRevision;
  const layer = greatLakesControlValue("layer");
  greatLakesConditionsRequest?.abort();
  const windAnimation = layer === "wind" && greatLakesAnimationActive();
  if (!["target-temperature", "wind"].includes(layer) || windAnimation) refreshWind();
  if (layer === "target-temperature" || (layer === "wind" && !windAnimation)) {
    stopGreatLakesAnimation();
    document.body.classList.remove("great-lakes-layer-none");
    clearGreatLakesVisuals();
    greatLakesActiveLayer = layer;
    greatLakesLoadedModelsKey = GREAT_LAKES_ALL_MODELS.join(",");
    greatLakesConditionsRequest = new AbortController();
    setGreatLakesMapLoading(true);
    if (layer === "target-temperature") {
      setTargetTemperatureLegendRange(null);
      setTargetTemperatureSurfaceRange(null, "loading");
    }
    setGreatLakesStatus(layer === "wind" ? "Loading NOAA wind forecast…" : "Finding target-temperature depths…");
    try {
      const payload = layer === "wind" ? await refreshWind() : await window.noaaGreatLakesApi.conditions({ layer, forecastHour: greatLakesControlValue("forecast"), targetC: targetTemperatureC, selection: greatLakesControlValue("target-selection"), signal: greatLakesConditionsRequest.signal });
      if (loadRevision !== greatLakesLoadRevision) return;
      if (!payload) throw new Error("Forecast unavailable");
      if (layer === "target-temperature") {
        setTargetTemperatureLegendRange(payload.metadata);
        if (setTargetTemperatureSurfaceRange(payload.metadata)) {
          document.querySelector("[data-gl-target-temperature]")?.dispatchEvent(new Event("change", { bubbles: true }));
          return;
        }
        for (const raster of payload.rasters || []) L.imageOverlay(raster.imageUrl, raster.bounds, { opacity: 0.8, interactive: false }).addTo(greatLakesConditionsLayer);
        refreshWind();
      }
      if (layer === "wind") drawPaletteRasters(payload.rasters || [], "wind", { opacity: 0.8, className: "great-lakes-wind-raster" });
      const missing = payload.metadata.models?.filter((model) => !model.available).length || 0;
      const matching = payload.metadata.models?.reduce((total, model) => total + (model.matchingCells || 0), 0) || 0;
      const targetStatus = `${missing ? `${translate("Temperature data unavailable for one or more lakes.")} ` : ""}${matching
        ? `${translate("Showing")} ${translate(greatLakesControlValue("target-selection"))} ${translate("matching depths. Click water for all matches.")}`
        : translate("No matching temperature in the available water columns.")}`;
      setGreatLakesStatus(layer === "wind" ? "NOAA wind at 10 m. Click the map for wind speed and gusts." : targetStatus, missing > 0);
      announceGreatLakesLayer(layer, payload.metadata);
    } catch (error) {
      if (loadRevision === greatLakesLoadRevision && layer === "target-temperature" && error.name !== "AbortError") setTargetTemperatureSurfaceRange(null, "error");
      if (loadRevision === greatLakesLoadRevision && error.name !== "AbortError") setGreatLakesStatus("NOAA forecast unavailable. Try again shortly.", true);
    } finally {
      if (loadRevision === greatLakesLoadRevision) setGreatLakesMapLoading(false);
    }
    return;
  }
  if (!layer) {
    stopGreatLakesAnimation();
    setGreatLakesMapLoading(false);
    document.body.classList.add("great-lakes-layer-none");
    clearGreatLakesVisuals();
    greatLakesActiveLayer = "";
    greatLakesLoadedModelsKey = "";
    greatLakesAvailability = null;
    setGreatLakesStatus("Choose a layer to show NOAA Great Lakes conditions.");
    announceGreatLakesLayer("", {});
    return;
  }
  document.body.classList.remove("great-lakes-layer-none");
  const historyMode = greatLakesHistoryMode();
  const resolution = GREAT_LAKES_LAYER_RESOLUTION;
  const models = GREAT_LAKES_ALL_MODELS;
  const modelsKey = models.join(",");
  setGreatLakesMapLoading(true);
  if (historyMode) {
    stopGreatLakesAnimation();
    setGreatLakesStatus("Loading saved conditions…");
    const ready = await ensureGreatLakesHistoryTime(layer);
    if (loadRevision !== greatLakesLoadRevision) return;
    announceHistoryTime();
    if (!ready) {
      clearGreatLakesVisuals();
      greatLakesActiveLayer = "";
      setGreatLakesMapLoading(false);
      setGreatLakesStatus(greatLakesHistoryIndex
        ? translate("No saved conditions yet. The server keeps the past {days} days as they come in, starting now.").replace("{days}", String(savedHistoryDays()))
        : "Saved conditions are unavailable. Try again shortly.", !greatLakesHistoryIndex);
      announceGreatLakesLayer("", {});
      return;
    }
  }
  const depth = greatLakesShownDepth();
  const timeParams = greatLakesTimeParams();
  const dataStatus = historyMode || layer === "wind" ? null : await greatLakesDataStatus(modelsKey);
  if (loadRevision !== greatLakesLoadRevision) return;
  if (layer === "air-temperature" && dataStatus?.airTemperature) syncAirTemperatureForecast(dataStatus.airTemperature);
  if (layer === "radar" && dataStatus?.radar) syncRadarForecast(dataStatus.radar);
  const forecastHour = historyMode ? "0" : greatLakesControlValue("forecast");
  const dataVersion = historyMode ? `history:${timeParams.time}` : greatLakesDataVersion(dataStatus, layer);
  if (!historyMode && greatLakesAnimationActive()) {
    greatLakesConditionsRequest = new AbortController();
    setGreatLakesMapLoading(true);
    const isCurrent = () => loadRevision === greatLakesLoadRevision;
    const loaded = await loadGreatLakesAnimation(map, { layer, depth, signal: greatLakesConditionsRequest.signal, isCurrent });
    if (!isCurrent()) return;
    setGreatLakesMapLoading(false);
    if (loaded) {
      greatLakesActiveLayer = layer;
      greatLakesLoadedModelsKey = modelsKey;
      greatLakesLoadedDataVersion = dataVersion;
    }
    return;
  }
  const cacheKey = JSON.stringify({ layer, forecastHour, depth, resolution, models: modelsKey, dataVersion });
  const temperatureBackground = layer === "currents" && greatLakesControlValue("current-background") === "temperature";
  const temperatureCacheKey = JSON.stringify({ layer: "temperature", forecastHour, depth, resolution: CURRENT_BACKGROUND_RESOLUTION, models: modelsKey, dataVersion });
  const freshCache = cachedGreatLakesPayload;
  const cacheHit = freshCache(cacheKey) && (!temperatureBackground || freshCache(temperatureCacheKey));
  greatLakesConditionsRequest = cacheHit ? null : new AbortController();
  setGreatLakesStatus(historyMode ? "Loading saved conditions…" : "Loading NOAA forecast…");
  setGreatLakesMapLoading(true, historyMode ? "Loading saved conditions…" : undefined);
  clearGreatLakesVisuals();
  const fetchLayer = async (key, request) => {
    const cachedPayload = freshCache(key);
    if (cachedPayload) return cachedPayload;
    const fetched = await window.noaaGreatLakesApi.conditions({ ...request, forecastHour, depth, models: modelsKey, dataVersion, ...timeParams, signal: greatLakesConditionsRequest.signal });
    cacheGreatLakesPayload(key, fetched);
    return fetched;
  };
  try {
    const [payload, temperaturePayload] = await Promise.all([
      fetchLayer(cacheKey, { layer, resolution }),
      temperatureBackground ? fetchLayer(temperatureCacheKey, { layer: "temperature", resolution: CURRENT_BACKGROUND_RESOLUTION }) : null
    ]);
    if (loadRevision !== greatLakesLoadRevision) return;
    if (layer === "air-temperature") {
      syncAirTemperatureForecast(payload.metadata);
      if (airTemperatureHours().length && greatLakesControlValue("forecast") !== forecastHour) {
        await loadGreatLakesConditions(map);
        return;
      }
    }
    greatLakesActiveLayer = layer;
    greatLakesLoadedModelsKey = modelsKey;
    greatLakesAvailability = payload.metadata.availability?.state || null;
    if (layer === "air-temperature") {
      setTemperatureLegendRange({ minC: -40, maxC: 50 });
      drawPaletteRasters(airTemperatureRasters(payload), "air-temperature", { opacity: 0.9, className: "great-lakes-temperature-raster" });
    }
    else if (layer === "temperature" || layer === "bottom-temperature") {
      renderGreatLakesTemperatureRasters(payload.rasters || [], loadRevision, layer);
      setTemperatureLegendRange(payload.metadata);
    }
    else if (layer === "thermocline") {
      renderGreatLakesThermoclineRasters(payload.rasters || [], loadRevision);
      setThermoclineLegendRange(payload.metadata);
    }
    else if (layer === "upwelling") {
      renderGreatLakesUpwellingRasters(payload.rasters || [], loadRevision);
    }
    else if (layer === "radar") {
      setRadarLegendRange(payload.metadata);
      drawPaletteRasters(payload.rasters || [], "radar", { opacity: 0.84, className: "great-lakes-radar-raster" });
    }
    else if (layer === "waves") {
      setWaveLegendRange(payload.metadata);
      renderGreatLakesWaveRasters(payload.rasters || [], loadRevision);
      const display = greatLakesControlValue("wave-display");
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (display === "flow" && !reduced && (payload.arrows || []).length) greatLakesParticleLayer = createParticleLayer(map, waveParticleFields(payload.arrows), { clipToGreatLakesWater: true }).addTo(map);
      else if (display === "arrows" && (payload.arrows || []).length) greatLakesWaveArrowLayer = createWaveArrowLayer(map, payload.arrows).addTo(map);
    }
    else {
      setCurrentLegendRange(payload.metadata);
      setCurrentSpeedMax(payload.metadata);
      if (temperaturePayload) {
        renderGreatLakesTemperatureRasters(temperaturePayload.rasters || [], loadRevision, "currents");
        setTemperatureLegendRange(temperaturePayload.metadata);
      } else if (greatLakesControlValue("current-background") !== "none") {
        renderGreatLakesCurrentRasters(payload.rasters || [], loadRevision);
      }
      const display = greatLakesControlValue("current-display");
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (display === "flow" && !reduced && (payload.fields || []).length) greatLakesParticleLayer = createParticleLayer(map, payload.fields).addTo(map);
      else if (display !== "off") renderGreatLakesCurrents(payload.data || [], map.getZoom());
    }
    const metadataModels = [...(payload.metadata.models || []), ...(temperaturePayload?.metadata.models || [])];
    const thermoclineAvailability = layer === "thermocline" ? payload.metadata.availability?.state : null;
    const thermoclineFallbackAvailable = thermoclineAvailability === "error"
      && (payload.rasters || []).length > 0
      && metadataModels.every((model) => model.available);
    const unavailable = thermoclineAvailability
      ? thermoclineAvailability === "error" && !thermoclineFallbackAvailable
      : payload.metadata.available === false || metadataModels.some((model) => !model.available);
    const validTime = payload.metadata.validTime || metadataModels.find((model) => model.validTime)?.validTime;
    const label = translate(layer === "radar" ? "Weather radar" : layer === "air-temperature" ? "Air temperature" : layer === "temperature" ? "Water temperature" : layer === "bottom-temperature" ? "Bottom temperatures" : layer === "thermocline" ? "Thermocline depth" : layer === "upwelling" ? "Upwelling data" : layer === "waves" ? "Wave data" : temperaturePayload ? "Current or temperature data" : "Underwater current data");
    const sampledOnly = layer === "currents" && !(payload.fields || []).length && (payload.data || []).length;
    const shownDepth = ["air-temperature", "bottom-temperature", "thermocline", "waves", "upwelling"].includes(layer) ? null : modelDepthShown(temperaturePayload?.metadata || payload.metadata);
    const source = layer === "radar" ? translate("NOAA HRRR simulated radar") : layer === "air-temperature" ? translate("NOAA HRRR · 2 m air temperature") : historyMode ? translate("saved NOAA conditions") : layer === "waves" ? translate("NOAA wave forecast") : translate("NOAA forecast");
    const updateNote = historyMode ? ` ${translate("Past hours show the surface.")}` : layer === "waves" ? waveDataGeneratedNote(dataStatus, payload.metadata) : dataGeneratedNote(dataStatus, payload.metadata);
    const when = validTime ? (historyMode ? historyTimeLabel(validTime) : friendlyTime(validTime)) : "";
    const currentsFallback = layer === "currents" && payload.metadata.availability?.state === "fallback";
    const wavesFallback = layer === "waves" && payload.metadata.availability?.state === "fallback";
    const availabilityNote = thermoclineAvailability === "fallback"
      ? translate("The NOAA update is delayed; showing the last available thermocline data. ")
      : thermoclineAvailability === "waiting"
        ? translate("The NOAA update is delayed; waiting for a complete thermocline update. ")
        : thermoclineAvailability === "error"
          ? translate("Thermocline data has been unavailable for several hours; showing the last available data if present. ")
          : currentsFallback
            ? translate("NOAA currents are temporarily unavailable. Showing the last available current data. ")
            : wavesFallback
              ? translate("NOAA wave data is temporarily unavailable. Showing the last available wave forecast. ")
            : unavailable ? translate("{layer} unavailable for one or more lakes. ").replace("{layer}", label) : "";
    const displayStatus = when
      ? translate("Showing {source} for {when}.").replace("{source}", source).replace("{when}", when)
      : translate("Showing {source}.").replace("{source}", source);
    const sampledStatus = sampledOnly ? ` ${translate("Flow grid unavailable; showing sampled current arrows.")}` : "";
    setGreatLakesStatus(`${availabilityNote}${displayStatus}${modelDepthNote(Number(depth), shownDepth)}${tooShallowNote(metadataModels)}${sampledStatus}${wavesFallback ? "" : updateNote}`, unavailable);
    greatLakesLoadedDataVersion = dataVersion;
    announceGreatLakesLayer(layer, payload.metadata || {}, temperaturePayload?.metadata || (layer === "temperature" ? payload.metadata : null));
  } catch (error) {
    if (loadRevision !== greatLakesLoadRevision || error.name === "AbortError") return;
    if (historyMode) setGreatLakesStatus(/\(404\)/.test(error.message) ? "This layer was not saved for that hour. Pick another time." : "Saved conditions are unavailable. Try again shortly.", true);
    else {
      if (layer === "air-temperature") greatLakesAvailability = "error";
      setGreatLakesStatus(layer === "air-temperature" && error.message.includes("lake coverage") ? error.message : "NOAA Great Lakes model data is unavailable. Try again shortly.", true);
    }
  } finally {
    if (loadRevision === greatLakesLoadRevision) setGreatLakesMapLoading(false);
  }
}

export function setup() {
  renderGreatLakesConditionsHost();

  document.addEventListener("change", (event) => {
    if (event.target.matches("[data-temperature-colors]")) {
      setTemperatureColorMode(event.target.checked ? "dynamic" : "fixed");
      return;
    }
    const control = event.target.closest("[data-gl-layer], [data-gl-depth]");
    if (!control) return;
    const host = renderGreatLakesConditionsHost();
    if (!host) return;
    syncGreatLakesLayerControls(host);
    if (!ui.fishMap) return;
    // Once the map control is attached its own listeners load the layer; a
    // second load here made the server build every change twice.
    if (!greatLakesConditionsControl) loadGreatLakesConditions(ui.fishMap);
    if (greatLakesControlValue("layer") === "currents") {
      greatLakesActiveLayer = "currents";
      greatLakesLoadedModelsKey = GREAT_LAKES_ALL_MODELS.join(",");
    }
  });

  document.addEventListener("input", (event) => {
    const depthSlider = event.target.closest("[data-gl-depth]");
    if (!depthSlider) return;
    const depth = greatLakesDepthFromSlider(depthSlider.value);
    const label = depth ? greatLakesDepthLabel(depth) : "Surface";
    document.querySelector("[data-gl-depth-label]").textContent = label;
    depthSlider.setAttribute("aria-valuetext", label);
  });

  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-gl-profile-lat]");
    if (!button) return;
    // The card's button keeps its icon; only its text changes while loading.
    const label = button.querySelector("span") || button;
    const original = label.textContent;
    button.disabled = true;
    label.textContent = translate("Loading…");
    try {
      const profile = await window.noaaGreatLakesApi.profile({ forecastHour: greatLakesForecastHour(), latitude: button.dataset.glProfileLat, longitude: button.dataset.glProfileLon, models: greatLakesLoadedModelsKey, ...greatLakesTimeParams() });
      if (!profile.available) throw new Error("Profile unavailable");
      showWaterColumnDialog(profile);
      label.textContent = original;
    } catch { label.textContent = translate("Profile unavailable"); }
    finally { button.disabled = false; }
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-gl-current-profile-lat]");
    if (!button) return;
    showGreatLakesCurrentProfile({
      latitude: Number(button.dataset.glCurrentProfileLat),
      longitude: Number(button.dataset.glCurrentProfileLon)
    });
  });

  window.ensureGreatLakesConditions = ensureGreatLakesConditions;

  let attempts = 0;
  const attachWhenMapReady = setInterval(() => {
    attempts += 1;
    if (ui.fishMap) {
      ensureGreatLakesConditions(ui.fishMap);
      clearInterval(attachWhenMapReady);
    } else if (attempts > 600) {
      clearInterval(attachWhenMapReady);
    }
  }, 50);

  window.getGreatLakesMapInspection = greatLakesMapInspection;

  window.getGreatLakesHomeView = () => GREAT_LAKE_VIEWS[greatLakesHomeLake()] || null;
}
