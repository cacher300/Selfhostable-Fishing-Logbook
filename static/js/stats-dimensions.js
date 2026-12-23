import { convertUnitValue } from "./measurement-conversion.js";
import { astronomyReadings, marineReadings, readingNumber, weatherReading, weatherReadings, weatherTimeMs } from "./weather-snapshot.js";
import { leaderStrengthLabel } from "./leader-strength.js";
import { catchGender, catchGenderLabels } from "./catch-gender.js";
import { waterbodyTypes } from "./waterbody-types.js";
import { isBaitLureType, isRoeBag, lureNameWithBaitType } from "./bait-lures.js";
import { riggingFields } from "./rigging-fields.js";

export const text = value => String(value ?? "").trim();
const waveChop = value => text(value).replace(/(^|\s)(\S)/gu, (_, space, letter) => space + letter.toLocaleUpperCase());
export const numeric = readingNumber;
export const rounded = value => String(Math.round(value * 100) / 100);
export const clock = value => {
  const m = text(value).match(/(?:^|T)(\d{1,2}):(\d{2})(?:$|:|\s|Z|[+-])/);
  return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null;
};
export function tripEventMinute(trip, time) {
  const minute = clock(time);
  if (minute === null) return Infinity;
  const start = clock(trip.launchTime || trip.linesSetTime);
  const end = clock(trip.linesPulledTime);
  const overnight = end === null ? ["active", "paused"].includes(trip.liveStatus) : end < start;
  return start !== null && overnight && minute < start ? minute + 1440 : minute;
}
export const ratio = (a, b) => b > 0 ? a / b : null;
const defaultUnits = { depth: "ft", fishLength: "in", fishWeight: "lb", waterTemperature: "F", airTemperature: "C", speed: "mph", windSpeed: "kph", pressure: "hPa", waveHeight: "ft", precipitation: "mm" };
const allowed = { depth: ["ft", "m", "fm"], fishLength: ["in", "mm", "cm", "m", "ft"], fishWeight: ["lb", "kg"], waterTemperature: ["F", "C"], speed: ["mph", "kph", "kn"], waveHeight: ["ft", "m"] };
const aliases = { feet: "ft", foot: "ft", inches: "in", inch: "in", lbs: "lb", pounds: "lb", knots: "kn", knot: "kn", kts: "kn", "km/h": "kph", kmh: "kph", c: "C", f: "F" };
export function measurement(raw, key, units, from) {
  const m = text(raw).match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))\s*°?([a-z/]*)$/i);
  if (!m) return null;
  const target = units[key], suffix = m[2].toLowerCase(), source = suffix ? aliases[suffix] || suffix : from || target;
  if (!allowed[key]?.includes(source) || (!key.includes("Temperature") && +m[1] < 0)) return null;
  if (key === "speed") {
    const mph = convertUnitValue(m[1], source, "mph");
    if (mph < 0.1 || mph > 15) return null;
  }
  return convertUnitValue(m[1], source, target);
}
function band(value, step, unit) {
  if (value === null) return "";
  const start = Math.floor(value / step) * step;
  return `${rounded(start)}–${rounded(start + step)} ${unit}`;
}
const both = (a, b, join = " + ") => a && b ? `${a}${join}${b}` : "";
export function lureSubtypeField(type) {
  if (isBaitLureType(type)) return "name";
  switch (text(type).toLowerCase()) {
    case "soft plastic": return "softPlasticType";
    case "fly": return "flyCategory";
    case "meat rig": return "meatRigType";
    case "worm harness":
    case "spinnerbait": return "bladeType";
    default: return "";
  }
}
export const lureSubtypeValue = lure => text(lure?.[lureSubtypeField(lure?.type)]);
const lureSubtype = lure => {
  const subtype = lureSubtypeValue(lure);
  return subtype ? both(text(lure.type), subtype, " · ") || subtype : "";
};
export const ratingName = value => ["", "Bad", "Mediocre", "Good", "Outstanding"][Number(value)] || "";
export const contextFor = book => {
  const byId = items => new Map((items || []).map(item => [item.id, item]));
  const maps = Object.fromEntries(["lures", "flashers", "expeditions", "spots", "drifts", "people", "rods", "reels", "rodReelCombos", "locations"].map(key => [key, byId(book[key])]));
  // A lure converted to bait may retain tackle metadata for a later edit.
  for (const [id, lure] of maps.lures) if (isBaitLureType(lure.type)) maps.lures.set(id, {
    id, type: lure.type, name: lure.name,
    ...(isRoeBag(lure.type) ? { color: lure.color, roeBagStyle: lure.roeBagStyle, roeBagSize: lure.roeBagSize } : {})
  });
  const locationsByName = new Map();
  for (const location of book.locations || []) {
    const name = text(location.name).toLowerCase();
    if (name && !locationsByName.has(name)) locationsByName.set(name, location);
  }
  const equipment = item => [item?.brand,item?.name].filter(Boolean).join(" ") || item?.shortName || "";
  const label = (key,id) => {
    const item = maps[key]?.get(id);
    if (!item) return "";
    if (key === "lures") return lureNameWithBaitType(item);
    if (key === "rods" || key === "reels") return equipment(item);
    if (key === "rodReelCombos") {
      const reel = maps.reels.get(item.reelId);
      return item.shortName || [equipment(maps.rods.get(item.rodId)), reel?.shortName || equipment(reel)].filter(Boolean).join(" + ");
    }
    if (key === "drifts") return [item.name, text(item.waterbody)].filter(Boolean).join(" · ");
    return item.name || "";
  };
  return { maps, locationsByName, units: { ...defaultUnits, ...book.settings?.units }, label };
};
export const waterbody = (t, c) => text(t.location) || c.label("locations", t.locationId);
export const waterbodyType = (t, c) => (c.maps.locations.get(t.locationId) || c.locationsByName.get(text(t.location).toLowerCase()))?.waterbodyType;
export const waterbodyTypeLabel = (t, c) => waterbodyTypes[waterbodyType(t, c)] || "";
export const launch = (t, c) => text(t.launch) || c.maps.locations.get(t.locationId)?.launches?.find(l => l.id === t.launchId)?.name || "";
export const person = (t, id, c) => (t.people || []).find(p => p.id === id)?.name || c.label("people", id);
const gear = (r, c) => c.maps.lures.get(r.lureId) || {};
const paddle = (r, c) => c.maps.flashers.get(r.flasherId) || {};
const tackleId = (r, c, key) => r[key] || c.maps.rodReelCombos.get(r.comboId)?.[key];
const rod = (r, c) => c.maps.rods.get(tackleId(r, c, "rodId"));
const reel = (r, c) => c.maps.reels.get(tackleId(r, c, "reelId"));
// The line on the reel that day: the latest spool on or before the trip, else an undated spool.
const spooled = (t, r, c) => {
  const date = text(t.date);
  return (reel(r, c)?.lineHistory || []).filter(l => !date || !text(l.spooledDate) || text(l.spooledDate) <= date)
    .sort((a, b) => text(b.spooledDate).localeCompare(text(a.spooledDate)))[0] || {};
};
const lineTest = (line, c) => {
  const pounds = measurement(line.weight, "fishWeight", c.units), fly = numeric(line.flyWeight);
  return pounds > 0 ? `${rounded(pounds)} ${c.units.fishWeight}` : fly > 0 ? `${rounded(fly)} wt` : text(line.weight);
};
const wc = (t, k) => weatherReading(t.weatherData, k);
function fishingPrecipitation(trip) {
  const data = trip.weatherData;
  const total = nonnegative(data?.tripWindow?.precipitationIn);
  if (total !== null) return total;
  const start = clock(trip.launchTime || trip.linesSetTime), end = clock(trip.linesPulledTime);
  if (start === null || end === null) return nonnegative(wc(trip, "precipitationIn"));
  // A single dry launch observation does not mean a whole timed trip was dry.
  const series = data?.hourly ?? data?.tripWindow?.hourly;
  if (!Array.isArray(series?.time) || !Array.isArray(series.precipitation)) return null;
  const midnight = weatherTimeMs(`${trip.date}T00:00`);
  const first = Math.ceil(start / 60), last = Math.floor((end < start ? end + 1440 : end) / 60);
  if (first > last || !Number.isFinite(midnight)) return null;
  const readings = new Map(series.time.map((stamp, i) => [weatherTimeMs(stamp), nonnegative(series.precipitation[i])]));
  let mm = 0;
  for (let hour = first; hour <= last; hour++) {
    const amount = readings.get(midnight + hour * 3600000);
    if (amount == null) return null;
    mm += amount;
  }
  return convertUnitValue(mm, "mm", "in");
}
const weatherBand = (t, c, key, pref, from, step) => {
  const v = wc(t, key);
  return v === null ? "" : band(convertUnitValue(v, from, c.units[pref]), step, c.units[pref]);
};
const tempBand = (v, c) => band(measurement(v, "waterTemperature", c.units), c.units.waterTemperature === "C" ? 2 : 5, `°${c.units.waterTemperature}`);
const depth = (r, c) => {
  const values = r.setupLineTarget === "cheater" ? [r.cheaterDepth, r.depthDown, r.estimatedLureDepth, r.estimatedDepth] : [r.depthDown, r.estimatedLureDepth, r.estimatedDepth, r.ballDepth];
  return values.map(v => measurement(v, "depth", c.units)).find(v => v !== null) ?? null;
};
const fow = (r, c) => measurement(r.fowCaught, "depth", c.units) ?? measurement(r.waterDepth, "depth", c.units);
// Landed fish grouped into even length or weight ranges, for a histogram.
const sizeBand = (r, c, field, key, steps) => {
  const v = r.lost ? null : measurement(r[field], key, c.units);
  return v > 0 ? band(v, steps[c.units[key]] || Object.values(steps)[0], c.units[key]) : "";
};
const depthBand = (v, c) => band(v, {m:3,fm:2}[c.units.depth] || 10, c.units.depth);
const fieldDepth = (raw, c) => depthBand(measurement(raw, "depth", c.units), c);
const directionLabel = value => value === null ? "" : ["N","NE","E","SE","S","SW","W","NW"][Math.round(((value % 360 + 360) % 360) / 45) % 8];
const nonnegative = raw => { const value = numeric(raw); return value !== null && value >= 0 ? value : null; };
const percentBand = (raw, step) => {
  const value = nonnegative(raw);
  return value === null || value > 100 ? "" : band(Math.min(value, 99.99), step, "%");
};
const ounces = value => nonnegative(value) === null ? "" : `${rounded(numeric(value))} oz`;
const AMOUNT = String.raw`(\d+\s+\d+\/\d+|\d+\/\d+|\d*[.,]\d+|\d+)`;
// Tackle is sold by the ounce, so a bare amount such as "1/8" is read as ounces.
const tackleWeight = raw => {
  const value = text(raw).replace(/\s+/g, " "), m = value.match(new RegExp(`^${AMOUNT}\\s*(oz|ounces?|g|grams?)?\\.?$`, "i"));
  return m ? `${m[1].replace(",", ".")} ${/^g/i.test(m[2] || "") ? "g" : "oz"}` : value;
};
// Rigging details are free text ("1/0 hook, 1/8 oz weight"), so only an amount with a weight unit, or a lone amount that isn't a hook size, is a weight.
const rigWeight = raw => {
  const value = text(raw), m = value.match(new RegExp(`${AMOUNT}\\s*(oz|ounces?|g|grams?)\\b`, "i"));
  if (m) return tackleWeight(`${m[1]} ${m[2]}`);
  return new RegExp(`^${AMOUNT}$`).test(value) && !/\/0$/.test(value) ? tackleWeight(value) : "";
};
const rigHook = raw => {
  const m = text(raw).match(/(?:#\s*(\d+)|\b(\d+\/0)|\b(\d+))\s*(?:[a-z-]+\s+){0,2}hook|hook(?:\s+size)?\s*[:#]?\s*(\d+\/0|\d+)/i);
  const size = m && (m[1] || m[2] || m[3] || m[4]);
  return size ? `${size.includes("/") ? size : `#${size}`} hook` : "";
};
const depthRange = raw => text(raw).replace(/(\d)\s*(?:-|–|—|to)\s*(?=\d)/gi, "$1–").replace(/(\d)\s*(?:ft|feet|foot|')\.?$/i, "$1 ft").replace(/\s+/g, " ");
const rodLength = raw => {
  const value = text(raw), m = value.match(/^(\d+(?:\.\d+)?)\s*(?:ft|feet|foot|'|’)\s*(?:(\d+(?:\.\d+)?)\s*(?:in|inch|inches|"|”|'')?)?\.?$/i);
  if (!m) return value;
  const inches = Math.round((+m[1] * 12 + +(m[2] || 0)) * 2) / 2, feet = Math.floor(inches / 12), rest = rounded(inches - feet * 12);
  return rest === "0" ? `${feet}'` : `${feet}'${rest}"`;
};
const gearRatio = raw => { const value = text(raw), m = value.match(/^(\d+(?:\.\d+)?)\s*(?::\s*1)?$/); return m ? `${rounded(+m[1])}:1` : value; };
const setting = raw => { const value = numeric(raw); return value === null ? text(raw) : rounded(value); };
const beads = (r, c) => Number(r.beadCount) || (gear(r, c).type === "Bead" ? 1 : 0);
const beadDistance = (value, c) => {
  if (!/[a-z]/i.test(text(value))) return "";
  const length = measurement(value, "fishLength", c.units);
  return length === null ? "" : `${rounded(length)} ${c.units.fishLength}`;
};
const waveValue = (t, c) => {
  const saved = measurement(t.waveHeight, "waveHeight", c.units);
  const marine = nonnegative(marineReadings(t.weatherData?.marine).waveHeightM);
  return saved ?? (marine === null ? null : convertUnitValue(marine, "m", c.units.waveHeight));
};
const waveHeight = (t, c) => band(waveValue(t, c), c.units.waveHeight === "m" ? 0.5 : 1, c.units.waveHeight);
const weatherValue = (t, c, key, pref, from) => { const v = wc(t, key); return v === null ? null : convertUnitValue(v, from, c.units[pref]); };
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekday = t => { const m = text(t.date).match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(+m[1], m[2] - 1, +m[3]).getDay() : null; };
const speedBand = (r, c, k) => band(measurement(r[k], "speed", c.units), 0.5, c.units.speed);
export function sunWindow(t, minutes, lunar = false) {
  if (minutes === null) return "";
  const sun = astronomyReadings(t.weatherData?.sunMoon);
  const keys = lunar ? ["moonrise", "moonset"] : ["sunrise", "sunset"];
  const [rise, set] = keys.map(key => clock(sun?.[key]));
  if (rise === null && set === null) return "";
  const near = v => v !== null && Math.abs(((minutes - v + 2160) % 1440) - 720) <= (lunar ? 90 : 60);
  if (near(rise)) return lunar ? "Moonrise" : "Around sunrise";
  if (near(set)) return lunar ? "Moonset" : "Around sunset";
  if (rise === null || set === null) return "";
  return lunar ? "Outside moon windows" : minutes >= rise && minutes < set ? "Daylight" : "Night";
}
// Split clock effort at actual minute boundaries, not once per minute per rod.
export function windowEdges(id, trip) {
  if (id === "hour") return Array.from({length:24}, (_, i) => (i + 1) * 60);
  if (id === "timeOfDay") return [5*60,10*60,14*60,18*60,21*60,1440];
  const lunar = id === "moonWindow", radius = lunar ? 90 : 60, edges = new Set([1440]);
  const sun = astronomyReadings(trip.weatherData?.sunMoon);
  for (const key of lunar ? ["moonrise","moonset"] : ["sunrise","sunset"]) {
    const minute = clock(sun?.[key]);
    if (minute === null) continue;
    for (const edge of [minute-radius,minute,minute+radius+1]) edges.add((edge + 1440) % 1440);
  }
  return [...edges].sort((a,b) => a-b);
}
const recordedThermoclineDepth = (t, c) => waterbodyType(t, c) === "river" ? null : measurement(t.thermoclineDepth, "depth", c.units);
const noThermocline = (t, c) => waterbodyType(t, c) === "river" || t.thermoclineStatus === "none" || /^none$/i.test(text(t.thermoclineDepth));

function estimatedThermoclineFeet(t, c) {
  const readings = (t.probeTemperatureProfile || []).map(p => [numeric(p.depthFeet), measurement(p.temperature, "waterTemperature", c.units)]).filter(([d, v]) => d !== null && v !== null).sort((a, b) => a[0] - b[0]);
  let gradient = 0, middle = null;
  for (let i = 1; i < readings.length; ++i) {
    const [d, v] = readings[i], [prev, p] = readings[i - 1];
    if (d > prev && (p - v) / (d - prev) > gradient) { gradient = (p - v) / (d - prev); middle = (prev + d) / 2; }
  }
  return middle;
}

export function thermoclinePosition(t, r, c) {
  const recorded = recordedThermoclineDepth(t, c);
  if (recorded === null && noThermocline(t, c)) return "None";
  const middle = recorded === null ? estimatedThermoclineFeet(t, c) : convertUnitValue(recorded, c.units.depth, "ft");
  const down = depth(r, c);
  if (middle === null || down === null) return "";
  const feet = convertUnitValue(down, c.units.depth, "ft");
  return feet < middle - 10 ? "Above" : feet > middle + 10 ? "Below" : "Within";
}

function thermocline(t, r, c) {
  const position = thermoclinePosition(t, r, c);
  return position === "Within" ? `Within ${rounded(convertUnitValue(10,"ft",c.units.depth))} ${c.units.depth}` : position;
}
const FRONT = { "pre-front": "Pre-front", "during-front": "During front", "post-front": "Post-front", "no-front": "No front" };
const COLORS = [
  ["Chartreuse", /chartreuse|\bchart\b|fire ?tiger/i], ["Green", /green|lime|olive|\bmoss|fire ?tiger/i],
  ["Blue", /blue|navy|cobalt/i], ["Purple", /purple|violet|grape|plum|\bkiwi\b/i], ["Pink", /pink|magenta|bubble ?gum|salmon/i],
  ["Orange", /orange|fire ?tiger|tangerine/i], ["Red", /\bred\b|crimson|blood/i], ["Yellow", /yellow|lemon/i], ["White", /white|pearl|\bbone\b/i],
  ["Black", /black/i], ["Silver", /silver|chrome|nickel|mirror/i], ["Gold", /gold|brass/i], ["Copper", /copper/i],
  ["Brown", /brown|\btan\b|bronze|pumpkin|rootbeer|root beer/i], ["Gray", /gr[ae]y|smoke/i], ["Glow", /glow|lumi/i], ["UV", /\buv\b/i]
];
export const colorFamilyNames = COLORS.map(([name]) => name);
export function colorFamilies(color, { glow = false } = {}) {
  const names = COLORS.filter(([, re]) => re.test(color || "")).map(([name]) => name);
  if (glow && !names.includes("Glow")) names.push("Glow");
  return names.length ? names : text(color) ? ["Other"] : [];
}
const catalog = [];
function add(group, kind, specs, modes) {
  for (const [id, label, read, chart = "bar"] of specs) catalog.push({ id, label, group, kind, read, chart, modes });
}
const trolling = ["Trolling"], depthMethods = ["Trolling", "Jigging", "Drifting", "Ice Fishing", "Casting", "Bait Fishing", "Shore Fishing", "Fly Fishing"];
const leadcorePresentations = new Set(["outside board", "inside board", "chute rod", "flatline-leadcore", "flatline"]);
export const jigheadColor = record => riggingFields(record?.rigging).some(({ key }) => key === "jigheadColor") ? record.jigheadColor : undefined;
add("Gear & rigs", "line", [
  ["leaderStrength", "Leader strength", (t, r) => leaderStrengthLabel(r.leaderStrengthLb)],
  ["lure", "Lure head-to-head", (t, r, c) => c.label("lures", r.lureId)],
  ["lureColor", "Lure color", (t, r, c) => gear(r, c).color],
  ["lureColorFamily", "Color family", (t, r, c) => colorFamilies(gear(r, c).color, gear(r, c))],
  ["lureType", "Lure type", (t, r, c) => gear(r, c).type],
  ["lureSubtype", "Lure subtype", (t, r, c) => lureSubtype(gear(r, c))],
  ["lureSize", "Lure size", (t, r, c) => { const l = gear(r, c); return both(l.roeBagSize || l.spoonSize || l.beadSize || l.weight, l.type || "lure", " "); }],
  ["roeBagStyle", "Roe bag style", (t, r, c) => { const l = gear(r, c); return isRoeBag(l.type) ? l.roeBagStyle : ""; }],
  ["lureWeight", "Lure weight", (t, r, c) => tackleWeight(gear(r, c).weight)],
  ["lureGlow", "Glow vs. non-glow", (t, r, c) => { const l = gear(r, c); return !l.id || isBaitLureType(l.type) ? "" : l.glow || /glow|lumi/i.test(l.color) ? "Glow" : "Non-glow"; }],
  ["lureBrand", "Brand", (t, r, c) => gear(r, c).brand], ["bladeType", "Blade type", (t, r, c) => gear(r, c).bladeType],
  ["rigging", "Rigging", (t, r) => r.rigging], ["rod", "Rod / combo", (t, r, c) => c.label("rodReelCombos", r.comboId) || c.label("rods", r.rodId)],
  ["rodType", "Rod type", (t, r, c) => rod(r, c)?.type], ["rodPower", "Rod power", (t, r, c) => rod(r, c)?.power],
  ["rodAction", "Rod action", (t, r, c) => rod(r, c)?.action], ["rodLength", "Rod length", (t, r, c) => rodLength(rod(r, c)?.length)],
  ["rodFlyWeight", "Fly rod weight", (t, r, c) => { const v = numeric(rod(r, c)?.flyWeight); return v > 0 ? `${rounded(v)} wt` : ""; }],
  ["reel", "Reel", (t, r, c) => c.label("reels", tackleId(r, c, "reelId"))],
  ["reelStyle", "Reel style", (t, r, c) => reel(r, c)?.style], ["reelSize", "Reel size", (t, r, c) => reel(r, c)?.size],
  ["reelGearRatio", "Reel gear ratio", (t, r, c) => gearRatio(reel(r, c)?.gearRatio)],
  ["reelLineType", "Main line type", (t, r, c) => spooled(t, r, c).type],
  ["reelLineTest", "Main line test", (t, r, c) => { const l = spooled(t, r, c), test = lineTest(l, c); return both(test, text(l.type), " ") || test; }]
]);
add("Lure details", "line", [
  ["lureTypeWeight", "Weight by lure type", (t, r, c) => { const l = gear(r, c); return both(tackleWeight(l.weight), l.type || "lure", " "); }],
  ["lureBeadSize", "Bead size", (t, r, c) => gear(r, c).beadSize],
  ["lureSpoonSize", "Spoon size", (t, r, c) => gear(r, c).spoonSize],
  ["lureDivingDepth", "Rated diving depth", (t, r, c) => depthRange(gear(r, c).divingDepth)],
  ["riggingWeight", "Jighead & sinker weight", (t, r) => {
    const w = rigWeight(r.riggingWeight ?? r.riggingDetails);
    return both(w, text(r.rigging), " ") || w;
  }],
  ["jigheadColor", "Jighead color", (t, r) => jigheadColor(r)],
  ["riggingHook", "Rig hook size", (t, r) => r.riggingHookSize === undefined
    ? rigHook(r.riggingDetails)
    : rigHook(`${r.riggingHookSize} hook`) || text(r.riggingHookSize)],
  ["lureFlyPattern", "Fly pattern", (t, r, c) => gear(r, c).flyPattern],
  ["lureHookSize", "Fly hook size", (t, r, c) => { const v = text(gear(r, c).flyHookSize); return /^\d+$/.test(v) ? `#${v}` : v; }]
]);
add("Fish & size", "fish", [
  ["species", "Species", (t, r) => r.lost ? "" : r.species || "Unidentified"],
  ["gender", "Gender", (t, r) => {
    const gender = catchGender(r.gender);
    return r.lost || gender === "unknown" ? "" : catchGenderLabels[gender];
  }],
  ["lostSpecies", "Possible species of lost fish", (t, r) => r.lost ? r.possibleSpecies || "Unidentified" : ""],
  ["outcome", "Kept, released and lost", (t, r) => r.lost ? "Lost" : r.released ? "Released" : "Kept"],
  ["sizes", "Size by species", (t, r) => !r.lost && r.species, "table"],
  ["fishLengthBand", "Length distribution", (t, r, c) => sizeBand(r, c, "length", "fishLength", { in:2, cm:5, mm:50, m:0.05, ft:0.25 }), "histogram"],
  ["fishWeightBand", "Weight distribution", (t, r, c) => sizeBand(r, c, "weight", "fishWeight", { lb:1, kg:0.5 }), "histogram"],
  ["catchTarget", "Target vs. incidental catch", (t, r) => !r.lost && t.targetSpecies && t.targetSpecies !== "Anything" && r.species ? r.species === t.targetSpecies ? "Target" : "Incidental" : ""]
]);
add("Fish & size", "trip", [["target", "Target species success", t => t.targetSpecies && t.targetSpecies !== "Anything" ? t.targetSpecies : "", "table"]]);
add("Water & people", "trip", [
  ["location", "Waterbody", (t, r, c) => waterbody(t, c)], ["launch", "Area", (t, r, c) => launch(t, c)],
  ["method", "Fishing method", t => t.method], ["expedition", "Expedition", (t, r, c) => c.label("expeditions", t.expeditionId)],
  ["intent", "Trip intent", t => t.intent], ["rating", "Trip rating", t => ratingName(t.tripRating)], ["tripStructure", "Trip structure", t => t.structureType],
  ["tripFow", "Water depth range fished", (t, r, c) => waterbodyType(t, c) === "river" ? "" : t.structure]
]);
add("Water & people", "fish", [["spot", "Named spot", (t, r, c) => c.label("spots", r.spotId)], ["angler", "Angler on shared trips", (t, r, c) => person(t, r.personId, c), "table"], ["structure", "Structure at the bite", (t, r) => r.structureType]]);
add("Timing", "window", [
  ["hour", "Bites by hour", (t, r) => r.minute === null ? "" : `${String(Math.floor(r.minute / 60)).padStart(2, "0")}:00`, "line"],
  ["timeOfDay", "Time of day", (t, r) => { const h = r.minute === null ? null : r.minute / 60; return h === null ? "" : h < 5 || h >= 21 ? "Night" : h < 10 ? "Morning" : h < 14 ? "Midday" : h < 18 ? "Afternoon" : "Evening"; }],
  ["sunWindow", "Sunrise & sunset", (t, r) => sunWindow(t, r.minute)],
  ["moonWindow", "Moonrise & moonset", (t, r) => sunWindow(t, r.minute, true)]
]);
add("Timing", "trip", [
  ["month", "Month by month", t => /^\d{4}-\d{2}/.test(t.date) ? t.date.slice(0, 7) : "", "line"],
  ["season", "Season vs. last season", t => text(t.date).slice(0, 4), "table"],
  ["weekday", "Day of week", t => WEEKDAYS[weekday(t)] || ""],
  ["weekPart", "Weekend vs. weekday", t => { const d = weekday(t); return d === null ? "" : d === 0 || d === 6 ? "Weekend" : "Weekday"; }]
]);
add("Year over year", "trip", [["year", "Year over year", t => /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date.slice(0, 4) : "", "line"]]);
add("Conditions", "trip", [
  ["waterClarity", "Water clarity", t => t.waterClarity], ["waterTemp", "Surface temperature", (t, r, c) => tempBand(t.waterTemp, c)],
  ["waveChop", "Wave / chop", t => waveChop(t.waveChop)], ["weather", "Weather", t => t.weather],
  ["weatherFront", "Weather front", t => FRONT[t.weatherData?.frontAssessment?.value ?? (t.weatherFrontSource === "automatic" && t.weatherFront)] || "Unclassified"],
  ["frontTag", "Weather pattern", t => t.weatherData?.frontTag], ["pressureTrend", "Pressure trend", t => t.weatherData?.trend?.pressureTrend || t.weatherData?.tripWindow?.pressureTrendRateLabel],
  ["windDirection", "Wind direction", t => directionLabel(wc(t, "windDirectionDegrees")) || t.wind],
  ["windSpeed", "Wind speed", (t, r, c) => weatherBand(t, c, "windSpeedMph", "windSpeed", "mph", 5)],
  ["pressure", "Barometric pressure", (t, r, c) => weatherBand(t, c, "pressureHpa", "pressure", "hPa", c.units.pressure === "inHg" ? 0.1 : c.units.pressure === "kPa" ? 1 : 10)],
  ["airTemp", "Air temperature", (t, r, c) => weatherBand(t, c, "temperatureC", "airTemperature", "C", 5)],
  ["cloudCover", "Cloud cover", t => { const n = wc(t, "cloudCoverPercent"); return n === null ? "" : n < 25 ? "Clear" : n < 60 ? "Broken cloud" : n < 90 ? "Cloudy" : "Overcast"; }],
  ["sunshine", "Sunshine", t => { const s = numeric(t.weatherData?.daily?.sunshineDurationSeconds); return s === null ? "" : s < 7200 ? "Under 2 h" : s < 21600 ? "2–6 h" : "6 h or more"; }],
  ["moonPhase", "Moon phase", t => astronomyReadings(t.weatherData?.sunMoon)?.phase],
  ["waveHeight", "Wave height", (t, r, c) => waveHeight(t, c)],
  ["wavePeriod", "Wave period", t => band(nonnegative(marineReadings(t.weatherData?.marine).wavePeriodSeconds), 2, "s")],
  ["waveDirection", "Wave direction", t => directionLabel(marineReadings(t.weatherData?.marine).waveDirectionDegrees ?? null)],
  ["windGust", "Wind gusts", (t, r, c) => weatherBand(t, c, "windGustMph", "windSpeed", "mph", 5)],
  ["precipitation", "Precipitation during fishing", (t, r, c) => {
    const inches = fishingPrecipitation(t);
    if (inches === null) return "";
    if (inches === 0) return "Dry";
    return band(convertUnitValue(inches, "in", c.units.precipitation), c.units.precipitation === "in" ? 0.1 : 2.5, c.units.precipitation);
  }],
  ["humidity", "Humidity", t => percentBand(wc(t, "humidityPercent"), 20)],
  ["moonIllumination", "Moon illumination", t => percentBand(astronomyReadings(t.weatherData?.sunMoon)?.illuminationPercent, 25)],
  ["daylightDuration", "Daylight duration", t => {
    const seconds = nonnegative(t.weatherData?.daily?.daylightDurationSeconds);
    return seconds === null ? "" : band(seconds / 3600, 2, "h");
  }],
  ["thermoclineDepth", "Thermocline depth/status", (t, r, c) => depthBand(recordedThermoclineDepth(t, c), c) || (noThermocline(t, c) ? "None" : "")]
]);
add("Conditions", "fish", [
  ["biteWeather", "Weather at the bite", (t,r,c) => {
    if (!r.weatherData) return "";
    const { windDirectionDegrees: wind, pressureHpa: pressure, cloudCoverPercent: clouds } = weatherReadings(r.weatherData);
    return [wind === null ? "" : `${directionLabel(wind)} wind`,
      pressure === null ? "" : `${rounded(convertUnitValue(pressure,"hPa",c.units.pressure))} ${c.units.pressure}`,
      clouds === null ? "" : `${rounded(clouds)}% cloud`].filter(Boolean).join(" · ");
  },"table"]
]);
add("Trolling spread", "line", [
  ["presentation", "Boards, divers & riggers", (t, r) => r.presentation],
  ["lineSide", "Port, center & starboard", (t, r) => r.side], ["lineTarget", "Main vs. cheater", (t, r) => ({main:"Main",cheater:"Cheater"})[r.setupLineTarget]],
  ["flasher", "Flasher", (t, r, c) => paddle(r, c).name], ["flasherColor", "Flasher color", (t, r, c) => paddle(r, c).color],
  ["flasherType", "Flasher type", (t, r, c) => paddle(r, c).type],
  ["flasherBrand", "Flasher brand", (t, r, c) => paddle(r, c).brand],
  ["flasherGlow", "Flasher glow vs. non-glow", (t, r, c) => { const f = paddle(r, c); return !f.id ? "" : f.glow || /glow|lumi/i.test(f.color) ? "Glow" : "Non-glow"; }],
  ["lureFlasher", "Lure + flasher", (t, r, c) => both(gear(r, c).name, paddle(r, c).name)],
  ["lureFlasherColor", "Lure + flasher color", (t, r, c) => both(gear(r, c).color, paddle(r, c).color)],
  ["dipseyColor", "Dipsey diver color", (t, r) => r.dipseyDiverColor],
  ["distanceBehind", "Distance behind", (t, r, c) => depthBand(measurement(r.distanceBehind, "depth", c.units), c)],
  ["attachedWeight", "Attached weight", (t, r) => ounces(r.attachedWeightOz)],
  ["leadcoreUse", "Leadcore use", (t, r) => typeof r.hasLeadcore === "boolean" && leadcorePresentations.has(text(r.presentation).toLowerCase()) ? r.hasLeadcore ? "Leadcore" : "No leadcore" : ""]
], trolling);
// Rig settings are logged per fish, so they compare catches rather than line-hours.
add("Trolling spread", "fish", [
  ["dipseySetting", "Dipsey setting", (t, r) => setting(r.dipseySetting)],
  ["lineBehindBoard", "Line behind the board", (t, r, c) => fieldDepth(r.lineBehindBoard, c)],
  ["lineOut", "Line out", (t, r, c) => fieldDepth(r.lineOut, c)],
  ["leadcoreColors", "Leadcore colors", (t, r) => r.leadcoreColors],
  ["flatlineWeight", "Flatline weight", (t, r) => ounces(r.flatlineWeightOz)]
], trolling);
add("Trolling production", "fish", [
  ["gpsSpeed", "Production by GPS speed", (t, r, c) => speedBand(r, c, "gpsSpeed")],
  ["ballSpeed", "Production by ball speed", (t, r, c) => speedBand(r, c, "ballSpeed")],
  ["deepestRigger", "Deepest rigger vs. other downriggers", (t, r) => /^downrigger$/i.test(r.presentation) && r.setupLineTarget !== "cheater" ? r.deepestRigger ? "Marked deepest" : "Other main rigger" : ""],
  ["directionSpeed", "Production by GPS speed and direction", (t, r, c) => { const v = measurement(r.gpsSpeed, "speed", c.units); return both(r.direction, v === null ? "" : `${rounded(v)} ${c.units.speed}`, " · "); }],
  ["speedDelta", "Production by ball vs. GPS speed", (t, r, c) => { const a = measurement(r.ballSpeed, "speed", c.units), b = measurement(r.gpsSpeed, "speed", c.units); if (a === null || b === null) return ""; const d = convertUnitValue(a - b, c.units.speed, "mph"); return Math.abs(d) <= 0.2 ? "Matched" : d < 0 ? "Ball slower" : "Ball faster"; }]
], trolling);
add("At the bite", "fish", [
  ["waterColumn", "Depth down over water depth", (t, r, c) => both(depthBand(depth(r, c), c), depthBand(fow(r, c), c), " down over "), "table"],
  ["depthDown", "Fishing depth", (t, r, c) => depthBand(depth(r, c), c)],
  ["fow", "Total water depth", (t, r, c) => depthBand(fow(r, c), c)],
  ["exactFow", "Exact water depth", (t, r, c) => { const v = fow(r, c); return v === null ? "" : `${rounded(v)} ${c.units.depth}`; }]
], depthMethods);
add("At the bite", "fish", [
  ["ballTemp", "Temperature at the ball", (t, r, c) => tempBand(r.ballTemp, c)],
  ["direction", "Trolling direction", (t, r) => r.direction],
  ["ballDepth", "Ball depth", (t, r, c) => fieldDepth(r.ballDepth, c)],
  ["cheaterDepth", "Cheater depth", (t, r, c) => fieldDepth(r.cheaterDepth, c)],
  ["estimatedLureDepth", "Estimated lure depth", (t, r, c) => fieldDepth(r.estimatedLureDepth || r.estimatedDepth, c)],
  ["shaker", "Shaker share", (t, r) => !r.lost ? r.shaker ? "Shaker" : "Not marked shaker" : ""]
], trolling);
add("At the bite", "fish", [["thermocline", "Position vs. thermocline", thermocline]], ["Trolling", "Jigging"]);
add("At the bite", "profile", [["probe", "Probe temperature profile", (t, r) => r.label, "line"]], ["Trolling", "Jigging"]);
add("Technique", "fish", [["drift", "Named drift", (t, r, c) => c.label("drifts", r.driftId)]], ["Drifting"]);
add("Technique", "line", [
  ["beadRig", "Bead rig", (t, r, c) => { const n = beads(r, c); return n ? [c.label("lures", r.lureId), c.label("lures", r.secondBeadLureId), c.label("lures", r.thirdBeadLureId)].slice(0, n).map(x => x || "?").join(" + ") : ""; }],
  ["beadMaterial", "Primary bead material", (t, r, c) => gear(r, c).beadMaterial],
  ["beadFinish", "Primary bead finish", (t, r, c) => gear(r, c).beadFinish],
  ["beadCount", "Bead count", (t, r, c) => beads(r, c) || ""],
  ["thirdBeadSpacing", "Spacing between beads 2 and 3", (t, r, c) => beads(r, c) >= 3 ? beadDistance(r.thirdBeadSpacing, c) : ""]
], ["Drifting","Casting","Fly Fishing","Bait Fishing","Shore Fishing","Ice Fishing","Jigging"]);
add("Technique", "line", [["flyCategory", "Fly subtype", (t, r, c) => text(gear(r, c).type).toLowerCase() === "fly" ? lureSubtypeValue(gear(r, c)) : ""]], ["Fly Fishing"]);
add("Technique", "fish", [["retrieve", "Retrieve at the bite", (t, r) => r.retrieve]], ["Casting"]);
add("Technique", "fish", [["flyPresentation", "Fly presentation", (t, r) => r.flyPresentation]], ["Fly Fishing"]);
add("Technique", "trip", [["flyHatch", "Hatch / food activity", t => t.flyHatch], ["waterLevel", "Water level", t => t.waterLevel]], ["Fly Fishing"]);
// Raw readings behind banded reports, in the logbook unit named by `unit`, so typed ranges ("deeper than 40 ft") can filter exact values.
const field = (key, unit) => [unit, (t, r, c) => measurement(r[key], unit, c.units)];
const AMOUNTS = {
  depthDown: ["depth", (t, r, c) => depth(r, c)], fow: ["depth", (t, r, c) => fow(r, c)],
  ballDepth: field("ballDepth", "depth"), cheaterDepth: field("cheaterDepth", "depth"), lineOut: field("lineOut", "depth"),
  lineBehindBoard: field("lineBehindBoard", "depth"), distanceBehind: field("distanceBehind", "depth"),
  estimatedLureDepth: ["depth", (t, r, c) => measurement(r.estimatedLureDepth || r.estimatedDepth, "depth", c.units)],
  thermoclineDepth: ["depth", (t, r, c) => recordedThermoclineDepth(t, c)], waveHeight: ["waveHeight", (t, r, c) => waveValue(t, c)],
  gpsSpeed: field("gpsSpeed", "speed"), ballSpeed: field("ballSpeed", "speed"),
  windSpeed: ["windSpeed", (t, r, c) => weatherValue(t, c, "windSpeedMph", "windSpeed", "mph")], windGust: ["windSpeed", (t, r, c) => weatherValue(t, c, "windGustMph", "windSpeed", "mph")],
  waterTemp: ["waterTemperature", (t, r, c) => measurement(t.waterTemp, "waterTemperature", c.units)], ballTemp: field("ballTemp", "waterTemperature"),
  airTemp: ["airTemperature", (t, r, c) => weatherValue(t, c, "temperatureC", "airTemperature", "C")],
  pressure: ["pressure", (t, r, c) => weatherValue(t, c, "pressureHpa", "pressure", "hPa")]
};
for (const d of catalog) if (AMOUNTS[d.id]) [d.unit, d.amount] = AMOUNTS[d.id];

export { catalog };
