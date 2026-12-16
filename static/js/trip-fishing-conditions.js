import { convertUnitValue, explicitMeasurementUnit, formatUnitValue, unitPreference } from "./app-units.js";
import { currentDirectionLabel, currentSpeedLabel } from "./great-lakes-conditions.js";
import { isPointInsideGreatLake } from "./great-lakes-boundaries.js";
import { tripConditionsTime } from "./trip-condition-time.js";

function locationForTrip(trip = {}, locations = []) {
  const locationName = String(trip.location || "").trim().toLowerCase();
  return locations.find((item) => trip.locationId && item.id === trip.locationId)
    || locations.find((item) => locationName && String(item.name || "").trim().toLowerCase() === locationName);
}

export function isGreatLakesFishingTrip(trip = {}, locations = []) {
  const method = String(trip.method || "").trim().toLowerCase();
  if (!["trolling", "jigging"].includes(method)) return false;
  const location = locationForTrip(trip, locations);
  if (!location) return false;
  if (typeof location.greatLakesOverride === "boolean") return location.greatLakesOverride;
  const name = String(trip.launch || "").trim().toLowerCase();
  const area = location.launches?.find(item => trip.launchId && item.id === trip.launchId)
    || location.launches?.find(item => name && item.name.trim().toLowerCase() === name);
  return isPointInsideGreatLake(location.coordinates) || isPointInsideGreatLake(area?.coordinates);
}

function catchDepthMeters(catchItem = {}) {
  for (const raw of [catchItem.estimatedLureDepth, catchItem.depthDown, catchItem.estimatedDepth, catchItem.ballDepth]) {
    const match = String(raw ?? "").trim().match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))(?:\s*([a-zA-Z]+))?$/);
    if (!match) continue;
    const unit = explicitMeasurementUnit(match[2]) || unitPreference("depth");
    const meters = convertUnitValue(match[1], unit, "m");
    if (Number.isFinite(meters) && meters >= 0) return meters;
  }
  return 0;
}

export function catchCurrentDisplayValues(conditions = {}, catchItem = {}) {
  const current = conditions.currentProfile || {};
  const readings = (current.values || []).filter((reading) => [
    reading.depthMeters, reading.speedMetersPerSecond, reading.directionDegrees
  ].every((value) => typeof value === "number" && Number.isFinite(value)));
  const targetDepth = catchDepthMeters(catchItem);
  const reading = readings.reduce((nearest, item) => (
    !nearest || Math.abs(Number(item.depthMeters) - targetDepth) < Math.abs(Number(nearest.depthMeters) - targetDepth) ? item : nearest
  ), null);
  if (!reading) return { speed: "Unavailable", direction: "Unavailable", note: "" };

  const speed = Number(reading.speedMetersPerSecond);
  const degrees = Math.round(Number(reading.directionDegrees)) % 360;
  const direction = speed < 0.001 ? "Still" : `Toward ${currentDirectionLabel(degrees)} (${degrees}°)`;
  const depth = current.surfaceOnly
    ? "Surface current only"
    : `Current near ${formatUnitValue(Number(reading.depthMeters), "depth", "m", { decimals: 1 })}`;
  return { speed: currentSpeedLabel(speed), direction, note: depth };
}

export async function loadSavedFishingConditions(trip, coordinates, catchItem = null) {
  const api = window.noaaGreatLakesApi;
  if (typeof api?.fishingConditions !== "function") throw new Error("Saved Great Lakes conditions are unavailable.");
  return api.fishingConditions({
    time: tripConditionsTime(trip, catchItem),
    latitude: Number(coordinates.latitude),
    longitude: Number(coordinates.longitude)
  });
}

export function signalCatchFishingConditionsChanged(row) {
  row?.dispatchEvent?.(new Event("fishingconditionschange", { bubbles: true }));
}
