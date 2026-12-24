import { ui } from "./app-state.js";
import { convertUnitValue, explicitMeasurementUnit, formatUnitValue, unitPreference, unitSymbol } from "./app-units.js";
import { fishCount, number, tripHours } from "./dashboard.js";
import { StatsAnalytics } from "./stats-analytics.js";
import { scopedTripFish } from "./stats-scope.js";
import { calculateMinutes, formatPercent, parseFirstNumber } from "./stats.js";
import { trimNumber } from "./form-utils.js";
import { readingNumber, weatherReading } from "./weather-snapshot.js";


export function weatherNumber(record, key, source = "tripWindow") {
  const read = data => source === "tripWindow" ? weatherReading(data, key) : readingNumber(data?.[source]?.[key]);
  return read(record.weatherData) ?? read(record.trip?.weatherData);
}

export function weatherBucket(value, buckets) {
  if (value === null || value === undefined) return "";
  const bucket = buckets.find((item) => value < item.max);
  return bucket?.label || buckets.at(-1)?.label || "";
}

// Bucket labels only change with the unit preference, so build them once per unit instead of per record.
function unitBuckets(preferenceKey, build) {
  let cachedUnit = null;
  let cached = null;
  return () => {
    const unit = unitPreference(preferenceKey);
    if (cached === null || unit !== cachedUnit) {
      cached = build();
      cachedUnit = unit;
    }
    return cached;
  };
}

const windSpeedBuckets = unitBuckets("windSpeed", () => {
  const unit = unitSymbol("windSpeed");
  const labelValue = (mph) => trimNumber(Math.round(convertUnitValue(mph, "mph", unitPreference("windSpeed")) * 10) / 10);
  return [
    { max: 5, label: `Calm <${labelValue(5)} ${unit}` },
    { max: 10, label: `Light ${labelValue(5)}-${labelValue(10)} ${unit}` },
    { max: 15, label: `Moderate ${labelValue(10)}-${labelValue(15)} ${unit}` },
    { max: 25, label: `Windy ${labelValue(15)}-${labelValue(25)} ${unit}` },
    { max: Infinity, label: `Heavy ${labelValue(25)}+ ${unit}` }
  ];
});

export function windSpeedBucket(value) {
  return weatherBucket(value, windSpeedBuckets());
}

export function cloudCoverBucket(value) {
  return weatherBucket(value, [
    { max: 25, label: "Clear <25%" },
    { max: 60, label: "Broken 25-60%" },
    { max: 90, label: "Cloudy 60-90%" },
    { max: Infinity, label: "Overcast 90%+" }
  ]);
}






export function sortPerformanceItems(items) {
  const sortKey = ui.activeStatsSort || "fishPerHour";
  const keyMap = {
    fish: "fish",
    hours: "hours",
    fishPerHour: "fishPerHour",
    fishPerTrip: "fishPerTrip",
    efficiencyIndex: "efficiencyIndex"
  };
  const key = keyMap[sortKey] || "fishPerHour";
  return [...items].sort((a, b) => (
    (statsComparablePerformanceValue(b, key) - statsComparablePerformanceValue(a, key))
    || (b.fishPerHour || 0) - (a.fishPerHour || 0)
    || (b.fish || 0) - (a.fish || 0)
    || String(a.name).localeCompare(String(b.name))
  ));
}

export function statsComparablePerformanceValue(item, key) {
  if (["fishPerHour", "efficiencyIndex", "overperformance", "usageShare"].includes(key) && !item.hasUsableTime) return -1;
  if (ui.activeStatsIncludeLost && key === "fish") return item.strikes || 0;
  if (ui.activeStatsIncludeLost && key === "fishPerHour") return item.strikesPerHour || 0;
  return item[key] || 0;
}

export function filterPerformanceItems(items) {
  return items.filter((item) => {
    if (ui.activeStatsMinTrips && item.trips < ui.activeStatsMinTrips) return false;
    if (ui.activeStatsMinHours && (!item.hasUsableTime || item.hours < ui.activeStatsMinHours)) return false;
    return true;
  });
}


export function performanceRow(item, labelHeader = "Name") {
  return [
    item.name || labelHeader,
    item.fish,
    item.lost || 0,
    item.strikes || item.fish + (item.lost || 0),
    item.hasUsableTime ? trimNumber(item.hours) : "Missing time data",
    item.hasUsableTime ? trimNumber(item.fishPerHour) : "n/a",
    item.hasUsableTime ? trimNumber(item.strikesPerHour) : "n/a",
    item.landingPercentage === null ? "n/a" : `${trimNumber(item.landingPercentage * 100)}%`,
    item.trips,
    trimNumber(item.fishPerTrip),
    item.hasUsableTime ? `${trimNumber(item.usageShare)}%` : "n/a",
    `${trimNumber(item.catchShare)}%`,
    item.hasUsableTime ? trimNumber(item.efficiencyIndex) : "n/a",
    item.hasUsableTime ? (item.overperformance > 0 ? `+${trimNumber(item.overperformance)}%` : `${trimNumber(item.overperformance)}%`) : "n/a"
  ];
}

export function makePerformanceItems(items, totalHours, totalFish) {
  return items.map((item) => {
    const hasTimeSample = item.hasTimeSample ?? (item.hours !== undefined || item.minutes !== undefined);
    const hours = item.hours ?? (item.minutes ? item.minutes / 60 : 0);
    const hasUsableTime = hasTimeSample && hours > 0;
    const trips = item.trips instanceof Set ? item.trips.size : number(item.trips);
    const fish = number(item.fish);
    const metrics = StatsAnalytics.performanceMetrics({ landed: fish, lost: number(item.lost), hours: hasUsableTime ? hours : null, trips, totalHours, totalLanded: totalFish });
    const usageShare = metrics.timeShare === null ? 0 : metrics.timeShare * 100;
    const catchShare = metrics.fishShare === null ? 0 : metrics.fishShare * 100;
    const efficiencyIndex = metrics.efficiencyIndex ?? 0;
    const overperformance = metrics.performanceDelta === null ? 0 : metrics.performanceDelta * 100;
    const next = {
      ...item,
      hours,
      trips,
      fish,
      hasTimeSample,
      hasUsableTime,
      missingTime: fish > 0 && !hasUsableTime,
      fishPerHour: hasUsableTime ? fish / hours : 0,
      strikes: fish + number(item.lost) + number(item.missed),
      strikesPerHour: hasUsableTime ? (fish + number(item.lost) + number(item.missed)) / hours : 0,
      landingPercentage: StatsAnalytics.safeDivide(fish, fish + number(item.lost)),
      fishPerTrip: trips ? fish / trips : 0,
      usageShare,
      catchShare,
      efficiencyIndex,
      overperformance
    };
    return next;
  });
}



export function setupLineMinutes(record) {
  const durationOnlyMinutes = !record.startTime && !record.endTime ? number(record.durationHours) * 60 : 0;
  return Math.max(number(record.lureMinutes), number(record.flasherMinutes), calculateMinutes(record.startTime, record.endTime), durationOnlyMinutes);
}

export function deepestRiggerLabel(record) {
  if (!["downrigger", "Downrigger"].includes(record.presentation)) return "";
  return record.deepestRigger ? "Deepest rigger" : "Higher rigger";
}

export function riggerMethodComparisonLabel(record) {
  return deepestRiggerLabel(record);
}

export function summarizeDownriggerCatchPositions(catchRecords = [], lostRecords = [], totalFish = 0) {
  const map = new Map();
  const ensure = (key) => {
    const current = map.get(key) || { name: key, fish: 0, lost: 0, minutes: 0, hasTimeSample: false, trips: new Set(), uses: 0 };
    map.set(key, current);
    return current;
  };
  catchRecords.forEach((record) => {
    const key = riggerMethodComparisonLabel(record);
    if (!key) return;
    const current = ensure(key);
    current.fish += fishCount(record);
    current.uses += 1;
    current.trips.add(record.trip.id);
  });
  lostRecords.forEach((record) => {
    const key = riggerMethodComparisonLabel(record);
    if (!key) return;
    const current = ensure(key);
    current.lost += 1;
    current.uses += 1;
    current.trips.add(record.trip.id);
  });
  return makePerformanceItems([...map.values()], 0, totalFish);
}






export function summarizeTripPerformance(trips, keyFn, totalHours, totalFish) {
  const map = new Map();
  trips.forEach((trip) => {
    const key = keyFn(trip);
    if (!key) return;
    const current = map.get(key) || { name: key, fish: 0, hours: 0, trips: new Set(), skunks: 0 };
    const tripFish = trip.fish ?? scopedTripFish(trip);
    current.fish += tripFish;
    current.hours += tripHours(trip);
    current.trips.add(trip.id);
    if (tripFish === 0) current.skunks += 1;
    map.set(key, current);
  });
  return makePerformanceItems([...map.values()], totalHours, totalFish).map((item) => ({
    ...item,
    skunkRate: item.trips ? item.skunks / item.trips : 0
  }));
}




export function saneStatsNumber(value, { min = -Infinity, max = Infinity } = {}) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const parsed = parseFirstNumber(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

export function numericRangeLabel(value, step, suffix = "") {
  const start = Math.floor(value / step) * step;
  const end = start + step;
  return `${trimNumber(start)}–${trimNumber(end)}${suffix}`;
}

export function summarizeCatchMeasurement(records, valueFn, { step, suffix = "", min = -Infinity, max = Infinity } = {}) {
  const map = new Map();
  records.forEach((record) => {
    const value = saneStatsNumber(valueFn(record), { min, max });
    if (value === null) return;
    const label = numericRangeLabel(value, step, suffix);
    const current = map.get(label) || { label, fish: 0, trips: new Set(), values: [], lengths: [] };
    current.fish += fishCount(record);
    current.trips.add(record.trip.id);
    current.values.push(value);
    const length = saneStatsNumber(record.length, { min: 0, max: 200 });
    if (length !== null) current.lengths.push(length);
    map.set(label, current);
  });
  return [...map.values()]
    .sort((a, b) => (a.values[0] || 0) - (b.values[0] || 0))
    .map((item) => [
      item.label,
      item.fish,
      item.trips.size,
      trimNumber(item.values.reduce((sum, value) => sum + value, 0) / item.values.length),
      item.lengths.length ? trimNumber(item.lengths.reduce((sum, value) => sum + value, 0) / item.lengths.length) : "n/a"
    ]);
}

export function summarizeSpeedDelta(records) {
  const groups = new Map([
    ["Ball slower", { fish: 0, trips: new Set(), deltas: [] }],
    ["Matched", { fish: 0, trips: new Set(), deltas: [] }],
    ["Ball faster", { fish: 0, trips: new Set(), deltas: [] }]
  ]);
  records.forEach((record) => {
    const gps = fishingSpeedMph(record.gpsSpeed);
    const ball = fishingSpeedMph(record.ballSpeed);
    if (gps === null || ball === null) return;
    const delta = ball - gps;
    const label = delta < -0.2 ? "Ball slower" : delta > 0.2 ? "Ball faster" : "Matched";
    const group = groups.get(label);
    group.fish += fishCount(record);
    group.trips.add(record.trip.id);
    group.deltas.push(convertUnitValue(delta, "mph", unitPreference("speed")));
  });
  return [...groups.entries()].filter(([, item]) => item.deltas.length).map(([label, item]) => [
    label,
    item.fish,
    item.trips.size,
    `${item.deltas.reduce((sum, value) => sum + value, 0) / item.deltas.length >= 0 ? "+" : ""}${trimNumber(item.deltas.reduce((sum, value) => sum + value, 0) / item.deltas.length)}`,
    `${trimNumber(Math.min(...item.deltas))} to ${trimNumber(Math.max(...item.deltas))}`
  ]);
}

function fishingSpeedMph(value) {
  const match = String(value ?? "").trim().match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))(?:\s*([a-zA-Z]+))?$/);
  if (!match) return null;
  const unit = match[2] ? explicitMeasurementUnit(match[2]) : unitPreference("speed");
  if (!["mph", "kph", "kn"].includes(unit)) return null;
  const speed = convertUnitValue(match[1], unit, "mph");
  return Number.isFinite(speed) && speed >= 0.1 && speed <= 15 ? speed : null;
}

export function summarizeFishingSpeed(records, field) {
  return summarizeCatchMeasurement(records, (record) => {
    const speed = fishingSpeedMph(record[field]);
    return speed === null ? "" : convertUnitValue(speed, "mph", unitPreference("speed"));
  }, { step: 0.5, suffix: ` ${unitSymbol("speed")}` });
}

export function summarizeBestSpeedByDirection(records) {
  const directions = new Map();
  records.forEach((record) => {
    const direction = String(record.direction || "").trim();
    const speed = fishingSpeedMph(record.gpsSpeed);
    if (!direction || speed === null) return;
    const roundedSpeed = Math.round(speed * 10) / 10;
    const speeds = directions.get(direction) || new Map();
    const entry = speeds.get(roundedSpeed) || { speed: roundedSpeed, fish: 0, trips: new Set() };
    entry.fish += fishCount(record);
    entry.trips.add(record.trip.id);
    speeds.set(roundedSpeed, entry);
    directions.set(direction, speeds);
  });
  return [...directions.entries()]
    .map(([direction, speeds]) => {
      const best = [...speeds.values()].sort((a, b) => b.fish - a.fish || b.trips.size - a.trips.size || a.speed - b.speed)[0];
      return [direction, formatUnitValue(best.speed, "speed", "mph", { decimals: 1 }), best.fish, best.trips.size];
    })
    .sort((a, b) => b[2] - a[2] || String(a[0]).localeCompare(String(b[0])));
}

export function summarizeShakers(records) {
  const fish = records.reduce((sum, record) => sum + fishCount(record), 0);
  const shakers = records.filter((record) => Boolean(record.shaker)).reduce((sum, record) => sum + fishCount(record), 0);
  const standard = fish - shakers;
  return [
    ["Shaker", shakers, formatPercent(shakers, fish)],
    ["Standard size", standard, formatPercent(standard, fish)]
  ];
}


export function probeProfileEntries(trip) {
  return (trip.probeTemperatureProfile || []).map((entry) => ({
    depth: saneStatsNumber(entry.depthFeet, { min: 0, max: 1000 }),
    temperature: saneStatsNumber(entry.temperature, { min: -5, max: 100 })
  })).filter((entry) => entry.depth !== null && entry.temperature !== null)
    .sort((a, b) => a.depth - b.depth);
}

export function tripThermoclineDepth(trip) {
  const profile = probeProfileEntries(trip);
  let best = null;
  for (let index = 1; index < profile.length; index += 1) {
    const depthChange = profile[index].depth - profile[index - 1].depth;
    if (depthChange <= 0) continue;
    const coolingRate = (profile[index - 1].temperature - profile[index].temperature) / depthChange;
    if (!best || coolingRate > best.coolingRate) {
      best = { depth: (profile[index - 1].depth + profile[index].depth) / 2, coolingRate };
    }
  }
  return best && best.coolingRate > 0 ? best.depth : null;
}
