import { convertUnitValue } from "./measurement-conversion.js";

// Mobile stores the selected Open-Meteo observation in metric units. Desktop
// stores a trip window or a single fish hour with units in the field names.
const fields = {
  temperatureC: ["temperature_2m"],
  apparentTemperatureC: ["apparent_temperature"],
  humidityPercent: ["relative_humidity_2m"],
  cloudCoverPercent: ["cloud_cover"],
  weatherCode: ["weather_code"],
  pressureHpa: ["surface_pressure"],
  windDirectionDegrees: ["wind_direction_10m"],
  windSpeedMph: ["wind_speed_10m", "kph", "mph"],
  windGustMph: ["wind_gusts_10m", "kph", "mph"],
  precipitationIn: ["precipitation", "mm", "in"]
};

export function readingNumber(value) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function weatherReading(snapshot, key) {
  if (!snapshot) return null;
  const [name, from, to] = Object.hasOwn(fields, key) ? fields[key] : [];
  const context = snapshot.environmentalContext;
  const enriched = readingNumber(context?.weather?.current?.[name]);
  const convert = value => from ? convertUnitValue(value, from, to) : value;
  if (enriched !== null && context.fetchedAt && (!snapshot.fetchedAt || Date.parse(context.fetchedAt) > Date.parse(snapshot.fetchedAt))) {
    return convert(enriched);
  }
  const metric = readingNumber(snapshot.current?.[name]) ?? readingNumber(snapshot.tripWindow?.currentAtRefresh?.[name]);
  if (metric !== null) return convert(metric);
  const saved = readingNumber(snapshot?.hourly?.[key]) ?? readingNumber(snapshot?.tripWindow?.[key]);
  return saved ?? (enriched === null ? null : convert(enriched));
}

export function weatherReadings(snapshot) {
  return Object.fromEntries(Object.keys(fields).map(key => [key, weatherReading(snapshot, key)]));
}

export function marineReadings(marine) {
  if (!marine || marine.status === "unavailable" || marine.marineDataAvailable === false) return {};
  const current = marine.current;
  const window = marine.tripWindow;
  return {
    waveHeightM: readingNumber(current?.wave_height ?? current?.waveHeight) ?? readingNumber(window?.wave_height ?? window?.waveHeight)
      ?? readingNumber(marine.waveHeightM ?? marine.wave_height ?? marine.waveHeight),
    waveDirectionDegrees: readingNumber(current?.wave_direction) ?? readingNumber(marine.waveDirectionDegrees),
    wavePeriodSeconds: readingNumber(current?.wave_period) ?? readingNumber(marine.wavePeriodSeconds)
  };
}

// Compare provider-local clocks without applying the device's daylight saving rules.
export function weatherTimeMs(value) {
  if (typeof value !== "string" || !value) return NaN;
  const time = value.replace(/T(\d):/, "T0$1:");
  return Date.parse(/Z$|[+-]\d\d:\d\d$/.test(time) ? time : `${time}Z`);
}

function localClock(value) {
  if (typeof value !== "string") return "";
  const match = value.trim().match(/^(\d{1,2}):([0-5]\d)(?::\d\d)?\s*([ap])m$/i);
  if (!match) return value;
  const hour = Number(match[1]) % 12 + (match[3].toLowerCase() === "p" ? 12 : 0);
  return `${String(hour).padStart(2, "0")}:${match[2]}`;
}

export function astronomyReadings(sunMoon) {
  const result = sunMoon?.results ?? sunMoon;
  if (!result || result.error) return null;
  return {
    sunrise: localClock(result.sunrise),
    sunset: localClock(result.sunset),
    moonrise: localClock(result.moonrise),
    moonset: localClock(result.moonset),
    phase: result.phase || result.moon_phase || "",
    illuminationPercent: readingNumber(result.illuminationPercent ?? result.moon_illumination)
  };
}
