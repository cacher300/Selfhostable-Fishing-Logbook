import { defaultChopRanges, defaultUnits, unitOptions } from "./app-defaults.js";
import { state } from "./app-state.js";
import { trimNumber } from "./form-utils.js";
import { convertUnitValue, explicitMeasurementUnit, unitSymbolForValue, convertStoredMeasurements as convertDocumentMeasurements } from "./measurement-conversion.js";
export { convertUnitValue, explicitMeasurementUnit, unitSymbolForValue };
export { measurementUnitAliases, convertedMeasurementText, trimConvertedMeasurement } from "./measurement-conversion.js";


export function themePreference() {
  return state.settings?.theme === "light" ? "light" : "dark";
}

export function timeFormatPreference() {
  return state.settings?.timeFormat === "12" ? "12" : "24";
}

export function normalizeUnits(units = {}) {
  const normalized = { ...defaultUnits };
  Object.keys(defaultUnits).forEach((key) => {
    const allowed = unitOptions[key]?.map((item) => item.value) || [];
    const value = units && typeof units === "object" ? units[key] : "";
    if (allowed.includes(value)) normalized[key] = value;
  });
  return normalized;
}

export function unitPreference(key) {
  if (!Object.hasOwn(defaultUnits, key)) return "";
  const units = state.settings?.units;
  const value = units && typeof units === "object" ? units[key] : "";
  const allowed = unitOptions[key]?.some((item) => item.value === value);
  return (allowed ? value : defaultUnits[key]) || "";
}

export const MAP_UNIT_SYSTEM_STORAGE_KEY = "logbook.mapUnits";
const MAP_UNIT_SYSTEMS = Object.freeze({
  imperial: Object.freeze({ depth: "ft", waveHeight: "ft", waterTemperature: "F", speed: "mph" }),
  metric: Object.freeze({ depth: "m", waveHeight: "m", waterTemperature: "C", speed: "kph" }),
  nautical: Object.freeze({ depth: "fm", waveHeight: "ft", waterTemperature: "F", speed: "kn" })
});

export function savedMapUnitSystem() {
  try {
    const saved = localStorage.getItem(MAP_UNIT_SYSTEM_STORAGE_KEY);
    if (MAP_UNIT_SYSTEMS[saved]) return saved;
  } catch { // storage unavailable
  }
  const current = normalizeUnits(state.settings?.units);
  if (current.speed === "kn") return "nautical";
  if (current.depth === "m" && current.waterTemperature === "C") return "metric";
  return "imperial";
}

export function mapUnitPreference(key) {
  return MAP_UNIT_SYSTEMS[savedMapUnitSystem()][key] || unitPreference(key);
}

export function setMapUnitSystem(system) {
  const selected = MAP_UNIT_SYSTEMS[system] ? system : "imperial";
  try { localStorage.setItem(MAP_UNIT_SYSTEM_STORAGE_KEY, selected); } catch { // storage unavailable
  }
  document.dispatchEvent(new CustomEvent("map-units-changed", { detail: { system: selected } }));
}

export function formatMapUnitValue(value, key, fromUnit, options = {}) {
  const converted = convertUnitValue(value, fromUnit, mapUnitPreference(key));
  if (converted === null) return "Not logged";
  const decimals = options.decimals ?? (Math.abs(converted) < 10 && !Number.isInteger(converted) ? 1 : 0);
  return `${trimNumber(Math.round(converted * (10 ** decimals)) / (10 ** decimals))} ${unitSymbolForValue(mapUnitPreference(key))}`;
}

export function unitSymbol(key) {
  const unit = unitPreference(key);
  if (unit === "C" || unit === "F") return `\u00b0${unit}`;
  return unit;
}

export function displayStoredMeasurement(value, key) {
  const text = String(value || "").trim();
  if (!text) return "";
  const range = text.match(/^-?(?:\d+(?:\.\d+)?|\.\d+)\s*-\s*-?(?:\d+(?:\.\d+)?|\.\d+)(?:\s*([a-zA-Z°]+))?$/);
  if (range) {
    if (explicitMeasurementUnit(range[1])) return text;
    return String(range[1] || "").toUpperCase() === "FOW" ? `${text} (${unitSymbol(key)})` : `${text} ${unitSymbol(key)}`;
  }
  const match = text.match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))(?:\s*([a-zA-Z°]+))?$/);
  if (!match) return text;
  if (explicitMeasurementUnit(match[2])) return text;
  if (String(match[2] || "").toUpperCase() === "FOW") return `${text} (${unitSymbol(key)})`;
  return `${text} ${unitSymbol(key)}`;
}

export function convertStoredMeasurements(previousUnits, nextUnits, document = state) {
  convertDocumentMeasurements(previousUnits, nextUnits, document);
}

export function formatUnitValue(value, key, fromUnit, options = {}) {
  const toUnit = unitPreference(key);
  const converted = convertUnitValue(value, fromUnit, toUnit);
  if (converted === null) return "Not logged";
  const decimals = options.decimals ?? (Math.abs(converted) < 10 && !Number.isInteger(converted) ? 1 : 0);
  return `${trimNumber(Math.round(converted * (10 ** decimals)) / (10 ** decimals))} ${unitSymbol(key)}`;
}

export function formatDisplayTime(value, format = timeFormatPreference()) {
  const match = String(value || "").match(/(\d{1,2}):(\d{2})/);
  if (!match) return "";
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return "";
  if (format === "24") return `${hour}:${String(minute).padStart(2, "0")}`;

  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;
  return `${displayHour}:${String(minute).padStart(2, "0")} ${suffix}`;
}

const defaultChopLabels = new Map(defaultChopRanges.map(({ label }) => [label.toLowerCase(), label]));

export function currentChopRanges(ranges = state.settings?.chopRanges) {
  if (!Array.isArray(ranges)) return defaultChopRanges;
  return ranges.map(range => {
    const label = defaultChopLabels.get(range.label.toLowerCase());
    return label && label !== range.label ? { ...range, label } : range;
  });
}

export function validateChopRanges(ranges) {
  if (!Array.isArray(ranges)) throw new Error("Chop ranges must be a list.");
  const ids = new Set();
  for (const range of ranges) {
    if (!range || typeof range !== "object" || typeof range.id !== "string" || !range.id.trim()
      || typeof range.label !== "string" || !range.label.trim()) {
      throw new Error("Every chop range needs a name and ID.");
    }
    if (ids.has(range.id)) throw new Error("Chop ranges must have unique IDs.");
    ids.add(range.id);
    if (range.maxFeet !== null && (typeof range.maxFeet !== "number" || !Number.isFinite(range.maxFeet) || range.maxFeet < 0)) {
      throw new Error(`Chop range ${range.id} needs a nonnegative maximum or an open end.`);
    }
  }
}
