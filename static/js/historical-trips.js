import { isRunningTrip } from "./app-normalization.js";
import { convertUnitValue } from "./measurement-conversion.js";
import { calendarDate } from "./stats-calendar.js";
import { catchQuantity } from "./stats-workbench-model.js";

function seasonDay(value) {
  const date = calendarDate(value);
  // Align month/day on a leap-year calendar, independent of DST and the trip year.
  return date ? (Date.UTC(2000, date.getMonth(), date.getDate()) - Date.UTC(2000, 0, 1)) / 86400000 : null;
}

export function readWaterTemperature(value, unit) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const match = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*°?\s*([CF])?$/i.exec(String(value ?? "").trim());
  if (!match) return null;
  const converted = convertUnitValue(match[1].replace(",", "."), match[2]?.toUpperCase() || unit, unit);
  return Number.isFinite(converted) ? converted : null;
}

export function historicalTrips(trips, today) {
  return trips.flatMap(trip => {
    if (trip.isDraft || trip.date > today || isRunningTrip(trip)) return [];
    const day = seasonDay(trip.date);
    return day === null ? [] : [{ trip, seasonDay: day }];
  });
}

function speciesKey(species) {
  return species?.trim().toLocaleLowerCase() || "";
}

export function historicalSpeciesOptions(trips) {
  const labels = new Map();
  for (const { trip } of trips) {
    for (const name of [trip.targetSpecies, ...(trip.catches ?? []).map(record => record.species)]) {
      const key = speciesKey(name);
      if (key && key !== "anything" && !labels.has(key)) labels.set(key, name.trim());
    }
  }
  const options = [...labels].map(([value, label]) => ({ value, label }));
  return [{ value: "", label: "All species" }, ...options.sort((a, b) => a.label.localeCompare(b.label))];
}

function recency(trip) {
  return `${trip.date}T${(trip.launchTime || trip.linesPulledTime || "00:00").padStart(5, "0")}`;
}

export function matchHistoricalTrips(trips, filters) {
  const referenceDay = filters.date ? seasonDay(filters.date) : null;
  if (filters.date && referenceDay === null) return [];
  const species = speciesKey(filters.species);
  const matches = [];
  for (const { trip, seasonDay: day } of trips) {
    const gap = referenceDay === null ? 0 : Math.abs(day - referenceDay);
    const dayDifference = Math.min(gap, 366 - gap);
    if (dayDifference > filters.days) continue;
    const temperature = readWaterTemperature(trip.waterTemp, filters.temperatureUnit);
    const temperatureDifference = filters.temperature === null || temperature === null
      ? 0 : Math.abs(temperature - filters.temperature);
    if (filters.temperature !== null && (temperature === null || temperatureDifference > filters.temperatureRange + 1e-9)) continue;

    const landed = (trip.catches ?? []).reduce((sum, record) =>
      !species || speciesKey(record.species) === species ? sum + catchQuantity(record) : sum, 0);
    if (species && !landed && speciesKey(trip.targetSpecies) !== species) continue;
    matches.push({ trip, temperature, landed, dayDifference, temperatureDifference });
  }
  return matches.sort((a, b) => a.dayDifference - b.dayDifference
    || a.temperatureDifference - b.temperatureDifference
    || recency(b.trip).localeCompare(recency(a.trip))
    || a.trip.id.localeCompare(b.trip.id));
}
