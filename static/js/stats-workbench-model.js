import { catalog, clock, colorFamilies, contextFor, launch, lureSubtypeValue, measurement, numeric, person, ratingName, ratio, rounded, text, waterbody, waterbodyTypeLabel, windowEdges } from "./stats-dimensions.js";
import { resolveRigging } from "./rigging-fields.js";
import { convertUnitValue } from "./measurement-conversion.js";
import { calendarDate, dateKey, datePresets, hourLabel, inDateRange, monthName, shortDate, statsDateWindow, statsMonthNames, weekdayName } from "./stats-calendar.js";
import { isBaitLureType, isRoeBag, lureNameWithBaitType } from "./bait-lures.js";
import { translate } from "./language.js";
import { bayesianRates, effortCells, effortReports, spreadHistory, startingSpread } from "./stats-effort.js";
export { heatScale, spreadGoals } from "./stats-effort.js";
export const defaultSpreadRods = 4;

const options = values => [...new Set(values.map(text).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
export const statsLureSubtypeTypes = book => options((book.lures || []).filter(lure => lureSubtypeValue(lure)).map(lure => lure.type));
const valueOf = v => !v || /^All /.test(v) ? "" : v;
const matches = (filter, value) => !valueOf(filter) || filter === value;
const choice = v => typeof v === "string" ? v : v?.label || v?.value;
const gearFilters = ["lure", "lureColor", "lureType", "flasher"];
export function catchQuantity({ quantity }) {
  if (quantity === undefined || quantity === "") return 1;
  if (typeof quantity === "string" && /^\d{1,3}(,\d{3})+$/.test(quantity.trim())) quantity = quantity.replaceAll(",", "");
  return Math.max(0, numeric(quantity) ?? 0);
}

export function leaderboardTackle(combos) {
  const byId = new Map(combos.map(combo => [combo.id, combo]));
  const byPair = new Map();
  for (const combo of combos) {
    if (!combo.rodId || !combo.reelId) continue;
    const pair = `${combo.rodId}\0${combo.reelId}`;
    byPair.set(pair, byPair.has(pair) ? null : combo);
  }
  return (record, line = {}) => {
    const comboId = line.comboId || record.comboId;
    const pair = line.rodId || line.reelId ? line : record;
    const combo = byId.get(comboId) || byPair.get(`${pair.rodId}\0${pair.reelId}`);
    return {
      comboId: combo?.id || comboId || "",
      rodId: combo?.rodId || line.rodId || record.rodId || "",
      reelId: combo?.reelId || line.reelId || record.reelId || ""
    };
  };
}

export function setupLureIds(line) {
  return [...new Set([line.lureId, line.cheaterLureId, line.secondBeadLureId, line.thirdBeadLureId].filter(Boolean))];
}
const completed = t => !t.isDraft && t.liveStatus !== "active" && t.liveStatus !== "paused" &&
  (t.liveStatus === "completed" || t.linesPulledTime || !t.liveEvents?.some(e => e.kind === "trip-started") || t.liveEvents.some(e => e.kind === "trip-ended"));
const labels = (dim, t, r, c) => {
  const v = dim.read(t, r, c);
  const names = (Array.isArray(v) ? v : [v]).filter(x => x !== false && text(x)).map(text);
  if (!["lureColor","flasherColor","lureFlasherColor","dipseyColor","jigheadColor"].includes(dim.id)) return names;
  return names.map(name => {
    const clean = name.replace(/\s+/g," ").replace(/\s*\/\s*/g,"/"), key = pairKey(dim.id,clean.toLowerCase());
    if (!c.colorLabels.has(key)) c.colorLabels.set(key,clean);
    return c.colorLabels.get(key);
  });
};
const supports = (dim, method) => !dim.modes || dim.modes.includes(method);
const shift = (minute, origin) => minute === null ? null : minute < origin ? minute + 1440 : minute;
const interval = (start, end, origin) => {
  const s = shift(clock(start), origin), rawEnd = clock(end);
  if (s === null || rawEnd === null) return null;
  const e = shift(rawEnd, s % 1440) + (s >= 1440 ? 1440 : 0);
  return e > s ? [s, e] : null;
};
function tripTime(t) {
  const start = t.launchTime || t.linesSetTime, origin = clock(start) ?? 0;
  const span = interval(start, t.linesPulledTime, origin);
  const idle = Math.max(0, numeric(t.idleHours) ?? 0);
  const timed = clock(start) !== null && clock(t.linesPulledTime) !== null;
  const hours = span ? Math.max(0, (span[1] - span[0]) / 60 - idle) : timed ? 0 : Math.max(0, numeric(t.hours) ?? 0);
  return { origin, span, hours: timed || hours > 0 ? hours : null, idle };
}
export function tripHours(trip) {
  return tripTime(trip).hours ?? 0;
}
export const usedStatsMethods = trips => options(trips.filter(completed).map(t => t.method));
export function statsDateOptions(trips) {
  const years = options(trips.filter(t => completed(t) && calendarDate(t.date)).map(t => t.date.slice(0,4))).reverse();
  return [...datePresets,...years.map(id => ({id,label:id}))];
}
function lastYear(key) {
  const [y, m, d] = key.split("-").map(Number);
  return dateKey(new Date(y - 1, m - 1, Math.min(d, new Date(y - 1, m, 0).getDate())));
}
export const filterLabels = { method: "Fishing method", targetSpecies: "Trip target", species: "Catch species", location: "Waterbody", launch: "Area", person: "Angler", lure: "Lure", lureColor: "Lure color", lureType: "Lure type", flasher: "Flasher", waterClarity: "Water clarity", weather: "Weather", month: "Month", rating: "Trip rating" };
export function reportForMethod(method) {
  return ({ Trolling:"presentation", Casting:"retrieve", Drifting:"drift", Jigging:"waterColumn", "Fly Fishing":"flyPresentation", "Ice Fishing":"depthDown", "Bait Fishing":"rigging", "Shore Fishing":"structure" })[method] || "lureColor";
}
export function statsFilterOptions(book) {
  const ts = book.trips || [], c = contextFor(book);
  const lures = book.lures || [];
  return {
    method: usedStatsMethods(ts),
    targetSpecies: options([...(book.species || []), ...ts.map(t => t.targetSpecies)]),
    species: options([...(book.species || []), ...ts.flatMap(t => [...(t.catches || []).map(r => r.species), ...(t.lostFish || []).map(r => r.possibleSpecies || r.species)])]).filter(x => x !== "Anything"),
    location: options([...(book.locations || []).map(l => l.name), ...ts.map(t => waterbody(t, c))]),
    launch: options(ts.map(t => launch(t, c))), person: options([...(book.people || []), ...ts.flatMap(t => t.people || [])].map(p => p.name)),
    lure: options(lures.map(lureNameWithBaitType)), flasher: options((book.flashers || []).map(l => l.name)),
    lureColor: options(lures.filter(l => !isBaitLureType(l.type) || isRoeBag(l.type)).flatMap(l => colorFamilies(l.color, l))).filter(x => x !== "Other"),
    lureType: options(lures.map(l => l.type)),
    waterClarity: options([...(book.waterClarities || []).map(choice), ...ts.map(t => t.waterClarity)]),
    weather: options([...(book.weatherTypes || []).map(choice), ...ts.map(t => t.weather)]),
    month: [...statsMonthNames], rating: ["Bad", "Mediocre", "Good", "Outstanding"]
  };
}

function tripFacts(t, scope, c) {
  const time = tripTime(t), rawLines = t.gearUsed || [], byId = new Map(rawLines.map(l => [l.id, l]));
  const trolling = t.method === "Trolling";
  const lureMatch = r => {
    const lure = c.maps.lures.get(r.lureId);
    return matches(scope.lure, c.label("lures", r.lureId)) && matches(scope.lureType, text(lure?.type))
      && (!valueOf(scope.lureColor) || (!!lure && colorFamilies(lure.color, lure).includes(scope.lureColor)));
  };
  const recordMatch = r => lureMatch(r) && matches(scope.flasher, c.label("flashers", r.flasherId)) && matches(scope.person, person(t, r.personId, c))
    && (!scope.personId || r.personId === scope.personId);
  const lines = [];
  for (const l of rawLines) {
    const span = interval(l.startTime, l.endTime, time.origin);
    lines.push({ ...l, span, setupLineTarget: "main" });
    if (trolling && l.hasCheater) lines.push({ ...l, span, setupLineTarget: "cheater", presentation: "Cheater", lureId: l.cheaterLureId, flasherId: "", flasherMinutes: 0 });
  }
  const events = [];
  for (const [list, lost] of [[t.catches, false], [t.lostFish, true]]) for (const r of list || []) {
    const l = byId.get(r.setupLineId);
    const cheater = trolling && r.setupLineTarget === "cheater";
    const e = { ...r, lost, count: catchQuantity(r), minute: r.timeUnknown ? null : clock(r.time),
      possibleSpecies: lost ? r.possibleSpecies || r.species : undefined,
      personId: r.personId || l?.personId, setupLineTarget: cheater ? "cheater" : l || r.setupLineTarget === "main" ? "main" : "",
      leaderStrengthLb: l?.leaderStrengthLb,
      lureId: trolling && l ? (cheater ? l.cheaterLureId : l.lureId) || r.lureId : r.lureId || l?.lureId,
      flasherId: cheater ? "" : (trolling ? l?.flasherId || r.flasherId : r.flasherId || l?.flasherId),
      presentation: cheater ? "Cheater" : trolling ? l?.presentation || r.presentation : r.presentation || l?.presentation };
    // Only setup configuration is inherited. Old setup rows can contain retired
    // speed/depth fields; those are not observations of a fish at the bite.
    for (const key of ["comboId","rodId","reelId","side","dipseyDiverColor","distanceBehind","attachedWeightOz"]) {
      if (text(l?.[key])) e[key] = l[key];
    }
    if (l && typeof l.hasLeadcore === "boolean") e.hasLeadcore = l.hasLeadcore;
    Object.assign(e, resolveRigging(r, l));
    if (!numeric(r.beadCount) && l) {
      for (const key of ["beadCount","secondBeadLureId","thirdBeadLureId","thirdBeadSpacing"]) {
        if (!text(e[key]) && text(l[key])) e[key] = l[key];
      }
    }
    if (e.count > 0) events.push(e);
  }
  const participants = new Set([...(t.people || []).map(p => p.name), ...events.map(r => person(t, r.personId, c)), ...lines.map(l => person(t, l.personId, c))].filter(Boolean));
  if (valueOf(scope.person) && !participants.has(scope.person)) return null;
  if (gearFilters.some(key => valueOf(scope[key])) && ![...lines, ...events].some(recordMatch)) return null;
  return { t, ...time, participants, lines: lines.filter(recordMatch), events: events.filter(e => recordMatch(e) && matches(scope.species, e.lost ? e.possibleSpecies : e.species)) };
}

/** The report each typed filter narrows by when it carries several values or an exclusion. */
export const whereReports = { method: "method", targetSpecies: "target", species: "catchSpecies", location: "location", launch: "launch", person: "person",
  lure: "lure", lureColor: "lureColorFamily", lureType: "lureType", flasher: "flasher", waterClarity: "waterClarity", weather: "weather", month: "monthName", rating: "rating" };
const whereDims = {
  catchSpecies: { id: "catchSpecies", kind: "fish", read: (t, r) => r.lost ? r.possibleSpecies : r.species },
  person: { id: "person", kind: "line", read: (t, r, c) => person(t, r.personId, c) },
  monthName: { id: "monthName", kind: "trip", read: t => monthName(t.date) },
  fishLength: { id: "fishLength", kind: "fish", amount: (t, r, c) => r.lost ? null : measurement(r.length, "fishLength", c.units) },
  fishWeight: { id: "fishWeight", kind: "fish", amount: (t, r, c) => r.lost ? null : measurement(r.weight, "fishWeight", c.units) }
};
export const whereDimension = id => whereDims[id] || catalog.find(d => d.id === id);
const comparators = { ">=": (a, b) => a >= b, ">": (a, b) => a > b, "<=": (a, b) => a <= b, "<": (a, b) => a < b };
function passes(item, dim, t, r, c) {
  if (comparators[item.op]) {
    const v = dim.amount?.(t, r, c);
    return v !== null && v !== undefined && comparators[item.op](v, item.value);
  }
  const wanted = new Set(item.values.map(v => text(v).toLowerCase()));
  const hit = labels(dim, t, r, c).some(name => wanted.has(name.toLowerCase()));
  return item.op === "out" ? !hit : hit;
}
/** Applies typed "where" filters: trip filters drop trips, gear and angler filters drop setups and their fish, catch filters drop fish only. */
function narrow(f, where = [], c) {
  if (!f) return null;
  for (const item of where) {
    const dim = whereDimension(item.report);
    if (!dim || dim.kind === "window" || dim.kind === "profile") continue;
    if (dim.kind === "trip") { if (!passes(item, dim, f.t, {}, c)) return null; continue; }
    const keep = r => passes(item, dim, f.t, r, c);
    const before = f.lines.length + f.events.length;
    f = { ...f, events: f.events.filter(keep), lines: dim.kind === "line" ? f.lines.filter(keep) : f.lines };
    if (dim.kind === "line" && !f.lines.length && !f.events.length && (item.op === "in" || before)) return null;
  }
  return f;
}

function initial() {
  return { ids: new Set(), timedIds: new Set(), producing: new Set(), targetHit: new Set(), sole: new Set(), otherHit: new Set(),
    hours: 0, hasHours: false, fish: 0, lost: 0, timedFish: 0, timedLost: 0, released: 0, lengths: [], weights: [], temperatures: [] };
}
function effort(g, id, hours) {
  g.ids.add(id);
  if (hours != null) g.hasHours = true;
  if (hours > 0) { g.hours += hours; g.timedIds.add(id); }
}
function addEvent(g, e, t, c, timed) {
  g.ids.add(t.id);
  if (e.lost) { g.lost += e.count; if (timed) g.timedLost += e.count; return; }
  g.fish += e.count;
  if (timed) g.timedFish += e.count;
  g.producing.add(t.id);
  if (t.targetSpecies === e.species) g.targetHit.add(t.id);
  if (e.released) g.released += e.count;
  for (const [field, key, list] of [["length","fishLength",g.lengths], ["weight","fishWeight",g.weights]]) {
    const v = measurement(e[field], key, c.units);
    // A grouped catch supplies one measurement, not N independently measured fish.
    if (v !== null && v > 0) list.push(v);
  }
}
const median = values => {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2;
};
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const pct = (a, b) => b > 0 ? a / b * 100 : null;
const share = (values, cut, test) => cut > 0 ? pct(values.filter(v => test(v, cut)).length, values.length) : null;
function finish(g, cuts = {}) {
  const trips = g.ids.size, strikes = g.fish + g.lost;
  return { fish: g.fish, lost: g.lost, strikes, trips, hours: g.hasHours ? g.hours : null, timedTrips: g.timedIds.size,
    fishPerHour: ratio(g.timedFish, g.hours), strikesPerHour: ratio(g.timedFish + g.timedLost, g.hours),
    timedFish: g.timedFish, timedStrikes: g.timedFish + g.timedLost, landingPercentage: pct(g.fish, strikes),
    fishPerTrip: ratio(g.fish, trips), strikesPerTrip: ratio(strikes, trips), skunk: pct(trips - g.producing.size, trips), produce: pct(g.producing.size, trips),
    released: g.released, kept: g.fish - g.released, releaseRate: pct(g.released, g.fish), targetRate: pct(g.targetHit.size, trips),
    sole: g.sole.size, quiet: g.otherHit.size, measured: g.lengths.length, weighed: g.weights.length,
    meanLength: mean(g.lengths), medianLength: median(g.lengths), minLength: g.lengths[0] ?? null, maxLength: g.lengths.at(-1) ?? null,
    meanWeight: mean(g.weights), medianWeight: median(g.weights), minWeight: g.weights[0] ?? null, maxWeight: g.weights.at(-1) ?? null,
    over: share(g.lengths, cuts.threshold, (v, cut) => v >= cut), under: share(g.lengths, cuts.under, (v, cut) => v < cut),
    overWeight: share(g.weights, cuts.overWeight, (v, cut) => v >= cut), underWeight: share(g.weights, cuts.underWeight, (v, cut) => v < cut),
    readings: g.temperatures.length, temperature: ratio(g.temperatures.reduce((a, b) => a + b, 0), g.temperatures.length),
    minTemp: g.temperatures.length ? Math.min(...g.temperatures) : null, maxTemp: g.temperatures.length ? Math.max(...g.temperatures) : null };
}
function legMinutes(l, ids) {
  const duration = l.span ? l.span[1] - l.span[0] : Math.max(0, numeric(l.durationHours) || 0) * 60;
  if (ids.includes("leaderStrength")) return duration;
  const lure = Math.max(0, numeric(l.lureMinutes) || duration), flasher = Math.max(0, numeric(l.flasherMinutes) || duration);
  if (ids.includes("lureFlasherSpread") && !l.flasherId) return lure;
  if (ids.some(id => id.startsWith("lureFlasher")) || (ids.some(id => id.startsWith("flasher")) && ids.some(id => id.startsWith("lure")))) return Math.min(lure, flasher);
  if (ids.some(id => id.startsWith("flasher"))) return flasher;
  if (ids.some(id => id.startsWith("lure") || id.startsWith("bead") || ["bladeType", "flyCategory"].includes(id))) return lure;
  return duration || Math.max(lure, flasher);
}
function intersections(span, others) {
  if (!span) return [];
  const clips = others.map(s => [Math.max(span[0], s[0]), Math.min(span[1], s[1])]).filter(([a,b]) => b > a).sort((a,b) => a[0] - b[0]);
  const merged = [];
  for (const [a,b] of clips) {
    if (merged.length && a <= merged.at(-1)[1]) merged.at(-1)[1] = Math.max(b, merged.at(-1)[1]);
    else merged.push([a,b]);
  }
  return merged;
}
const pairKey = (a, b) => JSON.stringify([a, b]);
const sizeMeasures = ["medianLength","meanLength","minLength","maxLength","medianWeight","meanWeight","minWeight","maxWeight","over","under","overWeight","underWeight"];
const metricLabels = { fish: "Landed", lost: "Lost", strikes: "Logged strikes", trips: "Trips", hours: "Hours", timedTrips: "Timed trips",
  fishPerHour: "Fish / hour", strikesPerHour: "Strikes / hour", timedFish: "Landed on timed effort", timedStrikes: "Strikes on timed effort",
  landingPercentage: "Landing %", fishPerTrip: "Fish / trip", strikesPerTrip: "Strikes / trip", skunk: "Skunk %", produce: "Trips producing %", released: "Released", kept: "Kept",
  releaseRate: "Released %", targetRate: "Target species success %", catchShare: "Catch share %", timedCatchShare: "Timed catch share %", timeShare: "Effort share %", efficiencyIndex: "Timed catch / effort share",
  sole: "Sole producer trips", quiet: "Quiet while others hit", measured: "Lengths logged", weighed: "Weights logged", over: "At / above size %", under: "Under size %",
  overWeight: "At / above weight %", underWeight: "Under weight %",
  readings: "Readings", temperature: "Mean", minTemp: "Minimum", maxTemp: "Maximum" };
function reportRows(facts, d, split, c, opts) {
  const dims = [d, split].filter(Boolean), ids = dims.map(x => x.id);
  const isFish = dims.some(x => x.kind === "fish"), isLine = !isFish && dims.some(x => x.kind === "line"), win = dims.find(x => x.kind === "window");
  const groupMap = new Map(), names = new Set();
  let overlappingGroups = false;
  const pairEnabled = d.kind === "line" && !isFish && d.id !== "lureColorFamily";
  const matched = opts.matched && pairEnabled;
  const comparesLeaderStrength = ids.includes("leaderStrength");
  const shareSide = ids.some(id => /^(rod|reel)/.test(id) || ["lineSide","distanceBehind","attachedWeight","dipseyColor","leadcoreUse","leaderStrength"].includes(id))
    && !ids.some(id => /^(lure|flasher|lineTarget|presentation|bead)/.test(id) || ["bladeType","flyCategory"].includes(id));
  function group(name, secondary) {
    const key = pairKey(name, secondary);
    if (!groupMap.has(key)) groupMap.set(key, { name, secondary, key, ...initial() });
    return groupMap.get(key);
  }
  for (const f of facts) {
    const {t} = f;
    if (!dims.every(dim => supports(dim, t.method))) continue;
    if (d.id === "angler" && (f.participants.size < 2 || (opts.a && !f.participants.has(opts.a)) || (opts.b && !f.participants.has(opts.b)))) {
      if (f.participants.size >= 2) for (const p of f.participants) names.add(p);
      continue;
    }
    function keys(r) {
      const first = labels(d,t,r,c), second = split ? labels(split,t,r,c) : [""];
      if (first.length * second.length > 1) overlappingGroups = true;
      return first.flatMap(a => second.map(b => [a,b]));
    }
    const inPair = a => (!opts.a && !opts.b) || a === opts.a || a === opts.b;
    const get = r => keys(r).flatMap(([a,b]) => { names.add(a); return inPair(a) ? [group(a,b)] : []; });
    if (d.kind === "profile") {
      for (const p of t.probeTemperatureProfile || []) {
        const feet = numeric(p.depthFeet), v = measurement(p.temperature, "waterTemperature", c.units);
        if (feet === null || v === null) continue;
        const label = `${rounded(convertUnitValue(feet, "ft", c.units.depth))} ${c.units.depth}`;
        for (const g of get({ label })) { g.ids.add(t.id); g.temperatures.push(v); }
      }
      continue;
    }
    if (d.id === "angler") for (const p of f.participants) {
      names.add(p);
      if (inPair(p)) group(p, "").ids.add(t.id);
    }
    if (!isFish && !isLine && !win) for (const g of get({})) effort(g, t.id, f.hours);
    // Each item is one fishing interval. Counterpart intervals are unioned before
    // intersections so two simultaneously deployed comparison rods don't double our hours.
    // A scoped cheater can be the only representative of its rod after filtering by lure.
    const mainLines = isLine && comparesLeaderStrength && shareSide ? new Set(f.lines.filter(l => l.setupLineTarget === "main").map(l => l.id)) : null;
    const legs = isLine ? f.lines.map(l => ({ l, span: l.span, minutes: legMinutes(l, ids), sides: labels(d, t, l, c) })) : [];
    const timedLines = new Map();
    const edges = win && !isFish ? windowEdges(win.id,t) : [];
    const exposure = (r, span, minutes) => {
      if (!win) { for (const g of get(r)) effort(g,t.id, minutes > 0 ? minutes / 60 : null); return; }
      if (!span || f.idle || Math.abs(minutes - (span[1] - span[0])) > 0.001) return;
      // Clock effort can only be allocated when the entire interval is accounted for.
      for (let m = span[0]; m < span[1];) {
        const minute = m % 1440, count = Math.min(span[1] - m, edges.find(edge => edge > minute) - minute);
        for (const g of get({ ...r, minute })) effort(g,t.id,count / 60);
        m += count;
      }
    };
    if (isLine) {
      for (const {l, span, minutes, sides} of legs) {
        sides.forEach(a => names.add(a));
        if (shareSide && l.setupLineTarget === "cheater" && (!mainLines || mainLines.has(l.id))) continue;
        let clips = span ? [span] : [];
        if (matched) {
          if (!opts.a || !opts.b || opts.a === opts.b || f.idle || !span || minutes !== span[1] - span[0]) continue;
          const other = sides.includes(opts.a) ? opts.b : sides.includes(opts.b) ? opts.a : "";
          if (!other) continue;
          clips = intersections(span, legs.filter(x => x.l !== l && x.span && x.minutes === x.span[1] - x.span[0] && x.sides.includes(other)).map(x => x.span));
          if (!clips.length) continue;
          for (const clip of clips) exposure(l, clip, clip[1] - clip[0]);
        } else exposure(l, span, minutes);
        if (minutes > 0 && (!win || (span && !f.idle && minutes === span[1] - span[0]))) timedLines.set(l, clips);
      }
    } else if (!isFish && win && f.span) exposure({}, f.span, f.hours * 60);
    for (const e of f.events) {
      const point = shift(e.minute, f.origin);
      let timed = Boolean(f.hours);
      if (isLine) {
        const available = f.lines.filter(l => {
          if (e.setupLineId ? e.setupLineId !== l.id : (!e.lureId || e.lureId !== l.lureId)) return false;
          if (!shareSide && e.setupLineTarget && e.setupLineTarget !== l.setupLineTarget) return false;
          if (!timedLines.has(l)) return false;
          const spans = timedLines.get(l);
          if (point === null) return !matched && !win && !!e.setupLineId;
          if (!spans.length) return !matched && !win;
          return spans.some(([a,b]) => point >= a && point < b);
        });
        if (matched && !available.length) continue;
        for (const g of get(e)) {
          const attributed = available.some(l => keys({ ...l, minute: e.minute }).some(([a,b]) => a === g.name && b === g.secondary));
          if (attributed || (!matched && !opts.timedOnly)) addEvent(g,e,t,c,attributed);
        }
        continue;
      }
      if (win) timed = !!f.span && !f.idle && point !== null && point >= f.span[0] && point < f.span[1];
      for (const g of get(e)) addEvent(g,e,t,c,!isFish && timed);
    }
  }
  const groups = [...groupMap.values()];
  if (isLine && !split && !matched) {
    const producers = new Map();
    for (const g of groups) for (const id of g.producing) producers.set(id,(producers.get(id) || 0) + 1);
    for (const g of groups) for (const id of g.ids) {
      if (g.producing.has(id) && producers.get(id) === 1) g.sole.add(id);
      if (!g.producing.has(id) && producers.has(id)) g.otherHit.add(id);
    }
  }
  const totals = new Map();
  for (const g of groups) {
    const total = totals.get(g.secondary) || { fish: 0, strikes: 0, timedFish: 0, hours: 0 };
    total.fish += g.fish; total.strikes += g.fish + g.lost; total.timedFish += g.timedFish; total.hours += g.hours; totals.set(g.secondary, total);
  }
  const rows = groups.map(g => {
    const values = finish(g, opts), total = totals.get(g.secondary);
    values.catchShare = pct(g.fish,total.fish); values.strikeShare = pct(values.strikes,total.strikes);
    values.timeShare = g.timedIds.size ? pct(g.hours,total.hours) : null;
    values.timedCatchShare = g.timedIds.size ? pct(g.timedFish,total.timedFish) : null;
    values.efficiencyIndex = values.timedCatchShare === null ? null : ratio(values.timedCatchShare, values.timeShare);
    return { key: g.key, name: g.name, secondary: g.secondary, values, tripIds: [...g.ids] };
  }).filter(r => r.values.trips >= (opts.minTrips || 0) && (!opts.maxTrips || r.values.trips <= opts.maxTrips)
    && (isFish || d.kind === "profile" || ((r.values.hours || 0) >= (opts.minHours || 0) && (!opts.maxHours || (r.values.hours !== null && r.values.hours <= opts.maxHours)))));
  const columns = d.kind === "profile" ? ["temperature","minTemp","maxTemp","readings","trips"]
    : d.id === "sizes" ? ["medianLength","meanLength","minLength","maxLength","measured","over","under","medianWeight","meanWeight","minWeight","maxWeight","weighed","overWeight","underWeight","fish","trips"]
    : ids.includes("gender") ? ["fish","catchShare","fishPerTrip","trips","kept","released","releaseRate","medianLength","medianWeight"]
    : isFish ? ["fish","fishPerTrip","lost","strikes","strikesPerTrip","landingPercentage","catchShare","strikeShare","trips", ...(d.id === "species" ? ["kept","released","releaseRate"] : []), "medianLength","medianWeight"]
    : ["fishPerHour","fish","lost","strikes","hours","trips","strikesPerHour","landingPercentage","fishPerTrip",
      ...(isLine ? ["timeShare","catchShare","timedCatchShare","efficiencyIndex","produce", ...(!split && !matched && !opts.a && !opts.b ? ["sole","quiet"] : [])]
        : win ? [] : ["skunk", ...(d.id === "target" ? ["targetRate"] : [])]), "timedFish","timedStrikes","timedTrips"];
  if (d.id === "target" && !isFish && !isLine && !win) columns.unshift(columns.splice(columns.indexOf("targetRate"),1)[0]);
  // Every group collects measurements, so a size measure asked for by name is available without widening every table.
  if (sizeMeasures.includes(opts.metric) && d.kind !== "profile" && !columns.includes(opts.metric)) columns.push(opts.metric);
  const columnLabel = id => ({
    hours: isLine ? "hr" : "Fishing hours", fishPerHour: isLine ? "Fish / hr" : "Fish / hour", strikesPerHour: isLine ? "Strikes / hr" : "Strikes / hour",
    medianLength: `Median length (${c.units.fishLength})`, meanLength: `Average length (${c.units.fishLength})`, minLength: `Shortest (${c.units.fishLength})`, maxLength: `Longest (${c.units.fishLength})`,
    medianWeight: `Median weight (${c.units.fishWeight})`, meanWeight: `Average weight (${c.units.fishWeight})`, minWeight: `Lightest (${c.units.fishWeight})`, maxWeight: `Heaviest (${c.units.fishWeight})`,
    strikeShare: "Strike share %", temperature: `Mean (°${c.units.waterTemperature})`, minTemp: `Min (°${c.units.waterTemperature})`, maxTemp: `Max (°${c.units.waterTemperature})`
  }[id] || metricLabels[id]);
  const preferred = { lostSpecies:"lost", outcome:"strikes", shaker:"catchShare", gpsSpeed:"fishPerTrip", ballSpeed:"fishPerTrip", deepestRigger:"fishPerTrip", directionSpeed:"fishPerTrip", speedDelta:"fishPerTrip", hour:"strikesPerHour", timeOfDay:"strikesPerHour", sunWindow:"strikesPerHour", moonWindow:"strikesPerHour" }[d.id];
  const availableColumns = columns.filter(id => rows.some(r => Number.isFinite(r.values[id])));
  const requestedMetric = columns.includes(opts.metric) ? opts.metric : columns.includes(preferred) ? preferred : columns[0] || "";
  const countMetric = {fishPerHour:"fish", strikesPerHour:"strikes"}[requestedMetric];
  const missingEffort = Boolean(countMetric && rows.length && rows.every(r => r.values[requestedMetric] === null));
  const metric = missingEffort && availableColumns.includes(countMetric) ? countMetric
    : availableColumns.includes(requestedMetric) ? requestedMetric
      : availableColumns.includes(preferred) ? preferred : availableColumns[0] || "";
  rows.sort((a,b) => d.chart === "line" ? a.name.localeCompare(b.name, undefined, { numeric: true })
    : d.chart === "histogram" ? parseFloat(a.name) - parseFloat(b.name) || a.secondary.localeCompare(b.secondary)
    : (b.values[metric] ?? -Infinity) - (a.values[metric] ?? -Infinity) || a.name.localeCompare(b.name, undefined, { numeric: true }) || a.secondary.localeCompare(b.secondary));
  const productionNotes = [];
  if (ids.includes("gender")) productionNotes.push(translate("Catch share is calculated from landed fish with a recorded gender."));
  if (ids.some(id => ["gpsSpeed","ballSpeed","directionSpeed","speedDelta"].includes(id))) productionNotes.push(translate("Speed is recorded on individual fish; GPS and ball reports use 0.5-unit bands. Per-trip rates use only trips with a logged event in that band because time at each speed is not recorded."));
  if (ids.includes("deepestRigger")) productionNotes.push(translate("Compares catches marked as the deepest main downrigger with other main downriggers; cheater catches are excluded."));
  const note = d.kind === "profile" ? translate("Saved probe readings, grouped by depth. Model-imported and manual profiles are included.")
    : d.id === "sizes" ? translate("Each recorded measurement counts once. Missing lengths and weights are excluded, not treated as zero.")
    : d.id === "angler" ? translate("Attributed fish on trips with at least two known anglers. Select two people to use only their shared trips.")
    : matched ? translate("Only overlapping, explicitly timed deployments and timed bites count. Trips with unallocated idle time are excluded.")
    : productionNotes.length ? productionNotes.join(" ")
    : isFish ? ""
    : isLine ? translate("Each hour of timed setup effort counts separately. Rates use attributable fish on timed setups, including setups that caught nothing.")
    : win ? translate("Rates use only clock windows with fully accounted fishing time. Unknown catch times and unallocated idle time cannot be assigned to a window.")
    : translate("Rates use landed fish on timed trips divided by their net fishing hours. Trips with no landed fish still count.");
  return { rows, columns: availableColumns.map(id => ({ id, label: columnLabel(id) })), metric, names: options([...names]), pairEnabled, overlappingGroups,
    note: isLine ? "" : missingEffort ? `${note} ${translate("No attributable hours in this selection; showing counts instead.")}` : note };
}

function scopedStats(book, scope, today, includeSeason = false) {
  const c = { ...contextFor(book),colorLabels:new Map() }, all = book.trips || [];
  const dateWindow = statsDateWindow(scope,today), range = dateWindow.bounds;
  const seasonRange = range || [`${today.getFullYear()}-01-01`, dateKey(today)];
  const periods = includeSeason ? [seasonRange,seasonRange.map(lastYear)] : [];
  const seasonLabels = new Map();
  const facts = [], seasonFacts = [], summary = initial(), fishByTrip = new Map(), hoursByTrip = new Map();
  for (const t of all) {
    if (dateWindow.error) break;
    const current = inDateRange(t.date,range);
    const labels = periods.filter(p => inDateRange(t.date,p)).map(p => p.join(" to "));
    const compare = labels.length > 0;
    if ((!current && !compare) || !completed(t) || !matches(scope.method,t.method) || !matches(scope.targetSpecies,t.targetSpecies)
      || !matches(scope.location,waterbody(t,c)) || !matches(scope.launch,launch(t,c)) || !matches(scope.waterClarity,t.waterClarity)
      || !matches(scope.weather,t.weather) || !matches(scope.month,monthName(t.date)) || !matches(scope.rating,ratingName(t.tripRating))) continue;
    const f = narrow(tripFacts(t,scope,c),scope.where,c);
    if (!f) continue;
    if (compare) { seasonFacts.push(f); seasonLabels.set(t,labels); }
    if (!current) continue;
    facts.push(f);
    effort(summary,t.id,f.hours);
    const before = summary.fish;
    for (const e of f.events) addEvent(summary,e,t,c,!!f.hours);
    fishByTrip.set(t.id,summary.fish - before);
    hoursByTrip.set(t.id,f.hours);
  }
  const totals = finish(summary);
  const best = facts.reduce((leader, { t }) => {
    const fish = fishByTrip.get(t.id);
    return !leader || fish > leader.fish ? { id: t.id, fish } : leader;
  }, null);
  const overview = { dateWindow, trips: facts.map(f => f.t), fishByTrip, hoursByTrip, totals, units: c.units,
    bestTripId: best?.id || "", bestFish: best?.fish ?? null };
  return { c, facts, seasonFacts, seasonLabels, overview };
}

const leaderStrengthDimension = catalog.find(report => report.id === "leaderStrength");
const leaderStrengthReport = (facts, context) => reportRows(facts, leaderStrengthDimension, null, context, { metric:"fish" });

export function leaderStrengthRows(book, scope = {}, personId = "") {
  const { c, facts } = scopedStats(book, { ...scope, personId }, new Date());
  return leaderStrengthReport(facts, c).rows;
}

/** Lookup of the group names each report would list for this scope; scoped trip facts are computed once and shared. */
export function statsGroupNameLookup(book, scope = {}, today = new Date()) {
  let scoped = null;
  return reportId => {
    const d = catalog.find(x => x.id === reportId);
    if (!d || d.id === "season") return [];
    scoped ||= scopedStats(book, scope, today);
    return reportRows(scoped.facts, d, null, scoped.c, {}).names;
  };
}

function customFieldStats(book, facts, id) {
  const settings = book.settings || {};
  const field = settings.customFields?.[id] || settings.recordFields?.[id];
  const scope = field?.scope;
  const groups = new Map();
  let count = 0, sum = 0, minimum = Infinity, maximum = -Infinity;
  function answer(record) {
    const raw = text(record?.customFieldValues?.[id]?.value);
    if (!raw) return;
    const value = field.kind === "number" ? numeric(raw) : raw;
    if (value === null) return;
    if (typeof value === "number") {
      sum += value;
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
    }
    count++;
    const key = String(value).toLowerCase();
    if (!groups.has(key)) groups.set(key, { value:String(value), answers:0, landed:0, missed:0 });
    const group = groups.get(key);
    group.answers++;
    return group;
  }
  const standalone = ["homeLocations","lineHistory","savedSetups","trollingSpreads","checklists","checklistItems"].includes(scope);
  const library = !["trip","setup","fish"].includes(scope);
  const links = new Map();
  if (library) {
    const records = {
      homeLocations: () => settings.privatePhotoLocations,
      launches: () => book.locations?.flatMap(location => location.launches || []),
      lineHistory: () => book.reels?.flatMap(reel => reel.lineHistory || []),
      variants: () => book.experiments?.flatMap(experiment => experiment.variants || []),
      checklistItems: () => settings.checklists?.flatMap(list => list.items || []),
    };
    const rows = records[scope]?.() || settings[scope] || book[scope] || [];
    for (const record of rows) links.set(record.id, answer(record));
  }
  const combos = new Map((book.rodReelCombos || []).map(combo => [combo.id,combo]));
  const linkedIds = {
    lures:e => [e.lureId,e.secondBeadLureId,e.thirdBeadLureId], flashers:e => [e.flasherId],
    rods:e => [e.rodId || combos.get(e.comboId)?.rodId], reels:e => [e.reelId || combos.get(e.comboId)?.reelId],
    rodReelCombos:e => [e.comboId], people:e => [e.personId], locations:(_,t) => [t.locationId], launches:(_,t) => [t.launchId],
    spots:e => [e.spotId], drifts:e => [e.driftId], expeditions:(_,t) => [t.expeditionId],
    experiments:(_,t,assignments) => [...(t.experimentIds || []), ...assignments.map(a => a.experimentId)],
    variants:(_,t,assignments) => assignments.map(a => a.variantId),
  };
  if (!standalone) for (const { t, events, lines } of facts) {
    const tripGroup = scope === "trip" ? answer(t) : undefined;
    const setups = new Map();
    if (scope === "setup") {
      for (const line of lines) if (!setups.has(line.id)) setups.set(line.id, answer(line));
    }
    const assignments = new Map((t.gearUsed || []).map(line => [line.id, line.experimentAssignments]));
    for (const e of events) {
      const matched = scope === "trip" ? [tripGroup] : scope === "fish" ? [answer(e)] : scope === "setup" ? [setups.get(e.setupLineId)]
        : linkedIds[scope](e,t,assignments.get(e.setupLineId) || []).filter(Boolean).map(key => links.get(key));
      // Two beads or experiments with the same answer still describe just one catch.
      for (const group of new Set(matched)) if (group) group[e.lost ? "missed" : "landed"] += e.count;
    }
  }
  const rows = [...groups.values()].sort((a,b) => field.kind === "number" ? Number(a.value) - Number(b.value)
    : b.answers - a.answers || a.value.localeCompare(b.value));
  const summary = count && field.kind === "number" ? { min:minimum, max:maximum, average:rounded(sum / count) } : null;
  return { rows, count, summary, library, standalone };
}

function trackFacts(facts,scope) {
  const restricted = [...gearFilters,"person","personId"].some(key => valueOf(scope[key])) ||
    scope.where?.some(item => whereDimension(item.report)?.kind === "line");
  return facts.map(f => {
    const rods = f.lines.map(l => l.span).filter(Boolean);
    const windows = !f.span || !f.hours ? [] : rods.length || restricted ? intersections(f.span,rods) : [f.span];
    return { ...f, windows };
  });
}

export function effortHeatmap(book, { tripId, year, direction, ...scope } = {}) {
  const trips = book.trips.filter(t => t.track?.points?.length && (!tripId || t.id === tripId));
  const { facts } = scopedStats({ ...book,trips },{ ...scope,date:/^\d{4}$/.test(year) ? year : "all" },new Date());
  if (valueOf(direction)) {
    const normalize = v => text(v).toUpperCase().replace(/°$/, "");
    for (const f of facts) f.events = f.events.filter(e => normalize(e.direction) === normalize(direction));
  }
  return effortCells(trackFacts(facts,scope));
}

export function buildBasicStats(book, scope = {}, today = new Date()) {
  const { c, facts, overview } = scopedStats(book, scope, today);
  const days = new Map();
  for (const { t, hours } of facts) {
    if (!calendarDate(t.date)) continue;
    const day = days.get(t.date) || { date:t.date, fish:0, timedFish:0, hours:null, totalWeight:0, weighed:0, tripIds:[] };
    const fish = overview.fishByTrip.get(t.id);
    day.fish += fish;
    if (hours !== null) day.hours = (day.hours ?? 0) + hours;
    if (hours > 0) day.timedFish += fish;
    day.tripIds.push(t.id);
    days.set(t.date,day);
  }
  const trollingDimensions = facts.some(({ t }) => t.method === "Trolling") ? [
    { id:"trollingPresentation", dimension:"presentation", label:"Catch by presentation" },
    { id:"trollingSide", dimension:"lineSide", label:"Catch by line side" },
    { id:"trollingDirection", dimension:"direction", label:"Catch by direction" },
    { id:"trollingGpsSpeed", dimension:"gpsSpeed", label:"Production by GPS speed" },
    { id:"trollingBallSpeed", dimension:"ballSpeed", label:"Production by ball speed" },
    { id:"trollingDeepestRigger", dimension:"deepestRigger", label:"Deepest vs. other downriggers" }
  ].map(({ id, dimension, label }) => ({
    id, label, events:"bites", sort:"bites",
    read:(t, event, context) => t.method === "Trolling"
      ? catalog.find(item => item.id === dimension).read(t, event, context)
      : ""
  })) : [];
  const groups = [
    { id: "species", label: "Top species", events: "landed", read: (t, e) => e.species || "Unidentified" },
    { id: "lostSpecies", label: "Lost fish by possible species", events: "lost", read: (t, e) => e.possibleSpecies || "Unidentified" },
    { id: "speciesBites", label: "Bites by species", events: "bites", read: (t, e) => (e.lost ? e.possibleSpecies : e.species) || "Unidentified" },
    { id: "timeOfDay", label: "Bites by time of day", events: "bites", read: catalog.find(report => report.id === "timeOfDay").read },
    { id: "method", label: "Fishing methods", read: t => t.method },
    { id: "location", label: "Waterbodies", read: t => waterbody(t, c) },
    { id: "waterbodyType", label: "Catch by waterbody type", read: t => waterbodyTypeLabel(t, c) },
    { id: "launch", label: "Areas", read: t => launch(t, c) },
    { id: "spot", label: "Spots", events: "bites", sort: "landed", read: catalog.find(report => report.id === "spot").read },
    { id: "drift", label: "Drifts", events: "bites", sort: "landed", read: catalog.find(report => report.id === "drift").read },
    ...trollingDimensions,
    { id: "clarity", label: "Water clarity", read: t => t.waterClarity },
    { id: "weather", label: "Weather", read: t => t.weather },
    { id: "weatherFront", label: "Weather fronts", read: catalog.find(report => report.id === "weatherFront").read },
    { id: "chop", label: "Wave chop", read: catalog.find(report => report.id === "waveChop").read }
  ];
  const lostByTrip = new Map(facts.map(({ t, events }) => [t.id, events.reduce((sum, e) => sum + (e.lost ? e.count : 0), 0)]));
  const breakdowns = groups.map(({ id, label, events: kind, sort, read }) => {
    const rows = new Map();
    function credit(name, tripId, fish, lost, hours = null) {
      const key = text(name);
      if (!key) return;
      const row = rows.get(key) || { name: key, fish: 0, lost: 0, hours: null, timedFish: 0, tripIds: new Set() };
      row.fish += fish;
      row.lost += lost;
      if (hours !== null) row.hours = (row.hours ?? 0) + hours;
      if (hours > 0) row.timedFish += fish;
      row.tripIds.add(tripId);
      rows.set(key, row);
    }
    for (const { t, events, hours } of facts) {
      if (kind) {
        for (const e of events) if (kind === "bites" || e.lost === (kind === "lost")) credit(read(t, e, c), t.id, e.lost ? 0 : e.count, e.lost ? e.count : 0);
      } else credit(read(t), t.id, overview.fishByTrip.get(t.id), lostByTrip.get(t.id), hours);
    }
    const primary = basicPrimary[sort || kind] || basicPrimary.landed;
    return { id, label, byFish: !!kind, rows: [...rows.values()]
      .map(row => ({ name:row.name, fish:row.fish, lost:row.lost, hours:row.hours, trips:row.tripIds.size, rate:ratio(row.timedFish, row.hours) }))
      .sort((a, b) => primary(b) - primary(a) || b.trips - a.trips || a.name.localeCompare(b.name)) };
  });
  const sizes = { longest:null, shortest:null, heaviest:null, lightest:null };
  breakdowns.push({ id:"leaderStrength", label:"Catch by leader strength", byFish:false,
    rows:leaderStrengthReport(facts, c).rows.map(({ name, values }) => ({
      name, fish:values.fish, lost:values.lost, trips:values.trips, hours:values.hours, rate:values.fishPerHour
    })) });
  const bitesByHour = Array(24).fill(0);
  const speciesWeights = new Map();
  for (const { t, events } of facts) for (const e of events) {
    if (Number.isFinite(e.minute)) bitesByHour[Math.floor(e.minute / 60) % 24] += e.count;
    if (e.lost) continue;
    for (const [field, unit, smallest, largest] of [
      ["length","fishLength","shortest","longest"], ["weight","fishWeight","lightest","heaviest"]
    ]) {
      const value = measurement(e[field], unit, c.units);
      if (!(value > 0)) continue;
      if (field === "weight") {
        const day = days.get(t.date);
        if (day) { day.totalWeight += value; day.weighed += 1; }
        const species = text(e.species) || "Unidentified";
        const row = speciesWeights.get(species) || { name:species, totalWeight:0, weighed:0 };
        row.totalWeight += value;
        row.weighed += 1;
        speciesWeights.set(species, row);
      }
      const fish = { value, species:text(e.species), date:t.date };
      if (!sizes[smallest] || value < sizes[smallest].value) sizes[smallest] = fish;
      if (!sizes[largest] || value > sizes[largest].value) sizes[largest] = fish;
    }
  }
  const timedBites = bitesByHour.reduce((sum, bites) => sum + bites, 0);
  const peak = bitesByHour.reduce((best, bites, hour) => bites > bitesByHour[best] ? hour : best, 0);
  const peakHour = timedBites ? { hour:peak, bites:bitesByHour[peak], total:timedBites } : null;
  const busiest = (nameOf, orderOf) => {
    const periods = new Map();
    for (const { t } of facts) {
      const day = calendarDate(t.date);
      if (!day) continue;
      const order = orderOf(day), period = periods.get(order) || { name:nameOf(t.date), fish:0, trips:0, order };
      period.fish += overview.fishByTrip.get(t.id);
      period.trips += 1;
      periods.set(order, period);
    }
    const top = [...periods.values()].sort((a, b) => b.fish - a.fish || b.trips - a.trips || a.order - b.order)[0];
    return top?.fish > 0 ? { name:top.name, fish:top.fish, trips:top.trips } : null;
  };
  const mostProductiveTrips = facts.map(({ t, hours }) => {
    const fish = overview.fishByTrip.get(t.id);
    return { name:t.title || waterbody(t,c) || "Fishing trip", date:t.date, location:waterbody(t,c), fish, hours, rate:ratio(fish,hours) };
  }).filter(row => row.fish > 0).sort((a,b) => b.fish - a.fish || text(b.date).localeCompare(text(a.date)));
  const lureReport = catalog.find(report => report.id === "lure");
  const lureRows = reportRows(facts,lureReport,null,c,{ threshold:0 }).rows;
  const lureStats = lureRows.map(({ name, values }) => ({
    name, fish:values.fish, timedFish:values.timedFish, hours:values.hours, rate:values.fishPerHour
  }));
  let cachedEffort;
  const effort = (rodCount = defaultSpreadRods, goal = "numbers") => {
    cachedEffort ??= {
      ...effortReports(trackFacts(facts,scope),c), lures:bayesianRates(lureRows),
      spread:spreadHistory(facts,c,reportRows), trolling:facts.some(f => f.t.method === "Trolling")
    };
    return { ...cachedEffort, spread:startingSpread(cachedEffort.spread,rodCount,goal) };
  };
  const daysFished = new Set(facts.map(({ t }) => t.date).filter(calendarDate)).size;
  const speciesCount = breakdowns[0].rows.filter(row => row.name !== "Unidentified").length;
  const timeline = [...days.values()].sort((a,b) => a.date.localeCompare(b.date)).map(day => ({
    key:day.date, name:day.date, secondary:"", tripIds:day.tripIds,
    values:{fish:day.fish, hours:day.hours, fishPerHour:ratio(day.timedFish,day.hours), meanWeight:ratio(day.totalWeight,day.weighed), weighed:day.weighed}
  }));
  return { ...overview, effort, customField:id => customFieldStats(book, facts, id), breakdowns, daysFished, ...sizes, mostProductiveTrips, lureStats, speciesCount, timeline,
    speciesWeights:[...speciesWeights.values()].map(row => ({ ...row, averageWeight:row.totalWeight / row.weighed })),
    topMonth:busiest(monthName, day => day.getMonth()), topWeekday:busiest(weekdayName, day => (day.getDay() + 6) % 7), peakHour };
}
export const basicTrendCharts = model => {
  let fish = 0, hours = null, timedFish = 0, totalWeight = 0, weighed = 0;
  const cumulativeRows = model.timeline.map(row => {
    fish += row.values.fish;
    if (row.values.hours != null) {
      hours = (hours ?? 0) + row.values.hours;
      if (row.values.fishPerHour != null) timedFish += row.values.fishPerHour * row.values.hours;
    }
    if (row.values.weighed > 0) {
      totalWeight += row.values.meanWeight * row.values.weighed;
      weighed += row.values.weighed;
    }
    return {...row,values:{
      ...row.values,
      fish,
      hours,
      fishPerHour:ratio(timedFish,hours),
      meanWeight:weighed ? ratio(totalWeight,weighed) : null
    }};
  });
  return [
  {id:"fishPerHour",label:"Fish / hr to date",unit:"Fish / hr"},
  {id:"meanWeight",label:"Average weight to date",unit:model.units.fishWeight},
  {id:"hours",label:"Cumulative fishing hours over time",unit:"Hours"},
  {id:"fish",label:"Cumulative landed fish over time",unit:"Fish"}
  ].map(chart => ({...chart,rows:cumulativeRows}));
};
const basicPrimary = { landed: row => row.fish, lost: row => row.lost, bites: row => row.fish + row.lost };
const plural = (count, word) => `${formatStat(count)} ${word}${count === 1 ? "" : "s"}`;

export function basicSizeStats(model, hideEmpty = false) {
  const v = model.totals;
  const stat = (label, value, key, detail) => value == null
    ? { label, value:"None", detail:"" }
    : { label, value:`${formatStat(value)} ${model.units[key]}`, detail };
  const record = (label, fish, key) => stat(label, fish?.value, key, [fish?.species, shortDate(fish?.date)].filter(Boolean).join(" · "));
  return [
    record("Longest fish", model.longest, "fishLength"),
    record("Heaviest fish", model.heaviest, "fishWeight"),
    stat("Average length", v.meanLength, "fishLength", `${v.measured} measured`),
    stat("Average weight", v.meanWeight, "fishWeight", `${v.weighed} weighed`),
    record("Shortest fish", model.shortest, "fishLength"),
    record("Lightest fish", model.lightest, "fishWeight"),
    stat("Median length", v.medianLength, "fishLength", ""),
    stat("Median weight", v.medianWeight, "fishWeight", "")
  ].filter(item => !hideEmpty || item.value !== "None");
}

export function basicPatternStats(model, hideEmpty = false) {
  const v = model.totals, peak = model.peakHour;
  const topSpecies = model.breakdowns.find(group => group.id === "species")?.rows.find(row => row.name !== "Unidentified");
  const busiest = period => period ? `${formatStat(period.fish)} landed · ${plural(period.trips,"trip")}` : "";
  const averageTrip = ratio(v.hours ?? 0, v.timedTrips);
  return [
    ["Species landed", model.speciesCount, formatStat(model.speciesCount), topSpecies?.name || ""],
    ["Top month", model.topMonth?.fish, model.topMonth?.name, busiest(model.topMonth)],
    ["Top weekday", model.topWeekday?.fish, model.topWeekday?.name, busiest(model.topWeekday)],
    ["Peak bite hour", peak?.bites, peak ? hourLabel(peak.hour) : "", peak ? `${formatStat(peak.bites)} of ${formatStat(peak.total)} ${peak.total === 1 ? "catch" : "catches"}` : ""],
    ["Average trip", averageTrip, averageTrip == null ? "" : `${formatStat(averageTrip)} h`, `Across ${plural(v.timedTrips,"timed trip")}`],
    ["Target species success", v.targetRate, formatStat(v.targetRate,"%"), "Trips that landed their target"],
    ["Release rate", v.releaseRate, formatStat(v.releaseRate,"%"), `${formatStat(v.released)} of ${formatStat(v.fish)} landed fish`],
    ["Strikes / hour", v.strikesPerHour, formatStat(v.strikesPerHour), "Landed + lost on timed effort"]
  ].filter(([, raw]) => !hideEmpty || nonzero(raw))
    .map(([label, , value, detail]) => !value || value === "None" ? { label, value:"None", detail:"" } : { label, value, detail });
}

export function basicStatsTables(model, hideEmpty = false, limit = 5, sorts = {}, rodCount = defaultSpreadRods, spreadGoal = "numbers") {
  const { landed, lost, bites } = basicPrimary;
  const table = (id, section, label, columns, rows, primary, summary) => {
    const top = rows.reduce((max, row) => {
      const value = primary(row);
      return Number.isFinite(value) ? Math.max(max, value) : max;
    }, 0);
    const requested = sorts[id];
    const index = requested?.key === "group" ? 0 : Number(requested?.key);
    const sort = requested && Number.isInteger(index) && index >= 0 && index < columns.length &&
      (requested.direction === "ascending" || requested.direction === "descending") ? requested : null;
    const prepared = rows.map(row => ({
      name:row.name, detail:row.detail, raw:summary(row), share:top > 0 && primary(row) > 0 ? primary(row) / top : 0
    }));
    const ordered = orderedTableRows(prepared,sort,row => index === 0 ? row.name : row.raw[index - 1]);
    return { id, section, label, columns, sort, total:rows.length, rows:ordered.slice(0,limit).map(row => ({
      name:row.name, detail:row.detail,
      values:row.raw.map((value,i) => formatStat(value, ["Share","Landing rate","Flagged %"].includes(columns[i + 1]) ? "%" : "")),
      share:row.share
    })) };
  };
  const group = (id, primary) => {
    const found = model.breakdowns.find(item => item.id === id);
    return { label:found.label, rows:found.rows.filter(row => !hideEmpty || primary(row) > 0) };
  };
  const ranked = (id, section, columns, primary, summary) => {
    const { label, rows } = group(id, primary);
    return table(id, section, label, columns, rows, primary, summary);
  };
  const tripGroup = (id, section, column) => ranked(id, section, [column,"Landed","Trips","Fish / hr"], landed,
    row => [row.fish,row.trips,row.rate]);
  const fishingArea = (id, column) => {
    const { label, rows } = group(id, bites);
    return table(id, "Trips & places", label, [column,"Landed","Lost","Trips"], rows, landed,
      row => [row.fish,row.lost,row.trips]);
  };
  const byCatch = model.lureStats.filter(row => row.fish > 0)
    .sort((a,b) => b.fish - a.fish || a.name.localeCompare(b.name));
  const byRate = model.lureStats.filter(row => row.rate !== null && (!hideEmpty || row.rate > 0))
    .sort((a,b) => b.rate - a.rate || b.timedFish - a.timedFish || a.name.localeCompare(b.name));
  const tripRows = model.mostProductiveTrips.map(row => ({
    ...row, detail:[shortDate(row.date), row.location === row.name ? "" : row.location].filter(Boolean).join(" · ")
  }));
  const weightsBy = key => [...model.speciesWeights]
    .sort((a,b) => b[key] - a[key] || b.weighed - a.weighed || a.name.localeCompare(b.name));
  const weightUnit = model.units.fishWeight;
  const effort = model.effort(rodCount,spreadGoal);
  const areaTable = (id,label,kind,rows) => ({
    ...table(id,"Tracked fishing effort",label,[kind,"Fish / hr","Hours","Landed","Lost","Trips",`Average length (${model.units.fishLength})`,"Measured",`Average weight (${weightUnit})`,"Weighed"],
      rows,row => row.rate,row => [row.rate,row.hours,row.fish,row.lost,row.trips,row.meanLength,row.measured,row.meanWeight,row.weighed]),
    hint:kind === "Spot" ? "GPS time inside Settings spots on non-drifting trips. Includes fishless passes."
      : "GPS time inside Settings drifts on drifting trips. Includes fishless passes.",
    empty:"Define areas in Settings and record a live GPS track with fishing times."
  });
  const adjustedColumns = ["Adjusted / hr","Fish / hr","Timed catch","Rod hours","Trips"];
  const adjustedValues = r => [r.adjusted,r.rate,r.fish,r.hours,r.trips];
  const spread = effort.spread;
  const useSize = spreadGoal !== "numbers", mix = spreadGoal === "mix";
  const sizeColumns = spread.byWeight
    ? [`Adjusted weight (${weightUnit})`,`Average weight (${weightUnit})`,"Weighed"]
    : [`Adjusted length (${model.units.fishLength})`,`Average length (${model.units.fishLength})`,"Measured"];
  const spreadColumns = ["Setup",...(mix ? ["Mix score"] : []),...(useSize ? sizeColumns : []),...adjustedColumns];
  const spreadValues = r => [...(mix ? [r.mixScore] : []),...(useSize ? [r.adjustedSize,r.average,r.samples] : []),...adjustedValues(r)];
  const waterbodyRows = model.breakdowns.find(item => item.id === "waterbodyType")?.rows || [];
  const tables = [
    ranked("species","Fish & bites",["Species","Landed","Trips","Share"],landed,
      row => [row.fish,row.trips,pct(row.fish,model.totals.fish)]),
    ranked("lostSpecies","Fish & bites",["Possible species","Lost","Trips","Share"],lost,
      row => [row.lost,row.trips,pct(row.lost,model.totals.lost)]),
    ranked("speciesBites","Fish & bites",["Species","Bites","Landed","Landing rate"],bites,
      row => [bites(row),row.fish,pct(row.fish,bites(row))]),
    ranked("timeOfDay","Fish & bites",["Time of day","Bites","Landed","Share"],bites,
      row => [bites(row),row.fish,pct(bites(row),model.peakHour?.total ?? 0)]),
    table("totalWeight","Fish & bites","Total weight by species",["Species",`Total (${weightUnit})`,"Weighed",`Avg (${weightUnit})`],
      weightsBy("totalWeight"),row => row.totalWeight,
      row => [row.totalWeight,row.weighed,row.averageWeight]),
    table("averageWeight","Fish & bites","Average weight by species",["Species",`Avg (${weightUnit})`,"Weighed",`Total (${weightUnit})`],
      weightsBy("averageWeight"),row => row.averageWeight,
      row => [row.averageWeight,row.weighed,row.totalWeight]),
    table("trips","Trips & places","Most productive trips",["Trip","Landed","Hours","Fish / hr"],tripRows,landed,
      row => [row.fish,row.hours,row.rate]),
    tripGroup("location","Trips & places","Waterbody"),
    ...(waterbodyRows.length ? [
      table("waterbodyType","Trips & places","Catch by waterbody type",["Type","Landed","Trips","Fish / hr"],waterbodyRows,landed,
        row => [row.fish,row.trips,row.rate])
    ] : []),
    tripGroup("launch","Trips & places","Area"),
    fishingArea("spot","Spot"),
    fishingArea("drift","Drift"),
    tripGroup("method","Trips & places","Method"),
    areaTable("spotEffort","Spot productivity","Spot",effort.spots),
    areaTable("driftEffort","Drift productivity","Drift",effort.drifts),
    table("lures","Lures","Top lures by catch",["Lure","Landed","hr","Fish / hr"],byCatch,landed,
      row => [row.fish,row.hours,row.rate]),
    table("lureRates","Lures","Top lures by rate",["Lure","Fish / hr","Timed catch","hr"],byRate,row => row.rate,
      row => [row.rate,row.timedFish,row.hours]),
    { ...table("bayesianLures","Lures","Bayesian lure rankings",["Lure",...adjustedColumns],
      effort.lures,r => r.adjusted,adjustedValues),
      hint:"Raw and adjusted fish per rod-hour. Short trials start with 10 prior hours at half the pooled rate.",
      empty:"Record timed lure deployments, including those with no catch." },
    ...(effort.trolling ? [
      { ...table("turns","Trolling insights","Trolling turns",["Position","Strikes / rod hr","Rod min","Strikes","Landed","Lost","Trips"],
        effort.turns,r => r.strikeRate,r => [r.strikeRate,r.hours * 60,r.strikes,r.fish,r.lost,r.trips]),
        hint:"Inside rods tend to slow down; outside rods tend to speed up. GPS turns do not measure lure speed.",
        empty:"Record GPS turns, timed port and starboard rods, and link strikes to rods." },
      { ...table("spread","Trolling insights","Spread optimizer",spreadColumns,
        spread.rows,r => mix ? r.mixScore : useSize ? r.adjustedSize : r.adjusted,spreadValues),
        hint:"Based on the latest filtered trip. Core: 3+ trips and 5+ rod-hours. With multiple rods, one slot is reserved for testing. Limited history may yield fewer setups.",
        reference:spread.reference, goalHint:spread.goalHint, error:spread.error,
        empty:useSize ? "Log a length or weight for a landed fish on a timed trolling setup, or choose Numbers."
          : "Log timed trolling rods with lures and presentations under similar conditions." }
    ] : []),
    { ...table("quality","Data quality","Data-quality dashboard",["Check","Flagged","Total","Flagged %"],
      effort.quality,r => r.missing / r.total,r => [r.missing,r.total,pct(r.missing,r.total)]),
      hint:"Each check names the affected reports. Expand to see all checks, including fields with no gaps." },
    ...(model.breakdowns.find(item => item.id === "leaderStrength").rows.length ? [
      ranked("leaderStrength","Gear & rigs",["Leader","Landed","Lost","Trips","Rod hours","Fish / hr","Landing rate"],bites,
        row => [row.fish,row.lost,row.trips,row.hours,row.rate,pct(row.fish,bites(row))])
    ] : []),
    ...[
      ["trollingPresentation","Catch by presentation","Presentation"],
      ["trollingSide","Catch by line side","Line side"],
      ["trollingDirection","Catch by direction","Direction"],
      ["trollingGpsSpeed","Production by GPS speed","GPS speed"],
      ["trollingBallSpeed","Production by ball speed","Ball speed"],
      ["trollingDeepestRigger","Deepest vs. other downriggers","Downrigger"]
    ].flatMap(([id,label,column]) => {
      const rows = model.breakdowns.find(item => item.id === id)?.rows
        .filter(row => !hideEmpty || bites(row) > 0) || [];
      return rows.length ? [table(id,"Trolling",label,[column,"Landed","Lost","Trips"],rows,bites,
        row => [row.fish,row.lost,row.trips])] : [];
    }),
    tripGroup("clarity","Conditions","Clarity"),
    tripGroup("weather","Conditions","Weather"),
    tripGroup("weatherFront","Conditions","Front"),
    tripGroup("chop","Conditions","Chop")
  ];
  return hideEmpty ? tables.filter(item => item.rows.length || item.error || (item.id === "spread" && useSize)) : tables;
}
export function buildStats(book, scope = {}, opts = {}, today = new Date()) {
  const { c, facts, seasonFacts, seasonLabels, overview } = scopedStats(book, scope, today, true);
  const methods = valueOf(scope.method) ? [scope.method] : usedStatsMethods(book.trips || []);
  const reports = catalog.filter(d => !d.modes || methods.some(m => supports(d,m)));
  const compareOptions = reports.filter(report => report.id !== "lureSubtype");
  const requestedReport = reports.find(x => x.id === opts.report);
  const defaultReport = reportForMethod(scope.method);
  const reportFactsFor = report => report.id === "season" ? seasonFacts : facts;
  const reportDimension = report => {
    if (report.id === "season") return { ...report, read: t => seasonLabels.get(t) };
    if (report.id === "lureType" && opts.lureSubtypeType) return {
      ...report, read: (t, r, context) => {
        const lure = context.maps.lures.get(r.lureId);
        return text(lure?.type) === opts.lureSubtypeType ? lureSubtypeValue(lure) : "";
      }
    };
    return report;
  };
  const evaluate = (report, split = null, reportOptions = opts) => reportRows(reportFactsFor(report),reportDimension(report),split,c,reportOptions);
  const independentOptions = { ...opts, a:"", b:"", matched:false, minTrips:0, minHours:0, maxTrips:0, maxHours:0 };
  const groupCounts = new Map(reports.map(report => [report, evaluate(report,null,independentOptions).rows.length]));
  const withData = compareOptions.filter(report => groupCounts.get(report) > 0);
  const comparable = withData.filter(report => groupCounts.get(report) > 1);
  const d = requestedReport
    || comparable.find(report => report.id === defaultReport)
    || comparable[0]
    || withData.find(report => report.id === defaultReport)
    || withData[0]
    || compareOptions[0];
  const special = ["target","season","sizes","angler","probe"];
  const splitCandidates = special.includes(d.id) ? [] : reports.filter(report => report !== d && !(d.id === "lureType" && opts.lureSubtypeType && report.id === "lureSubtype") && !special.includes(report.id)
    && !(d.kind === "window" && report.kind === "window")
    && (!d.modes || !report.modes || d.modes.some(method => report.modes.includes(method))));
  const splits = groupCounts.get(d) > 0 ? splitCandidates : [];
  const split = splits.find(report => report.id === opts.split) || null;
  // A multi-year custom range can overlap its own comparison period.
  const reportFacts = reportFactsFor(d);
  const report = evaluate(d,split,opts);
  if (d.id === "season") report.note = `${translate("Same calendar dates, one year apart.")} ${report.note}`;
  if (d.id === "lureColorFamily" || split?.id === "lureColorFamily") report.note += ` ${translate("Multicolor lures contribute to each family; shares are of category credits, not distinct fish.")}`;
  if (valueOf(scope.species)) report.note += ` ${translate("Catch species filters outcomes, not trips or fishing hours; use Trip target to restrict effort.")}`;
  const narrowed = kind => (scope.where || []).some(item => whereDimension(item.report)?.kind === kind);
  if (narrowed("fish") && !valueOf(scope.species)) report.note += ` ${translate("Catch filters narrow the fish counted, not trips or fishing hours.")}`;
  const personal = valueOf(scope.person) || gearFilters.some(key => valueOf(scope[key])) || narrowed("line");
  if (personal) report.note += ` ${translate("Summary hours are whole-trip hours, not individual angler or gear time.")}`;
  return { ...overview, evidence: reportFacts.map(f => f.t), reports, compareOptions, splits, active: d,
    split: split?.id || "", chart: split || report.rows.length <= 1 ? "table" : d.chart === "histogram" ? "bar" : d.chart, ...report };
}
const listOrder = { maxLength: ["length", -1], minLength: ["length", 1], maxWeight: ["weight", -1], minWeight: ["weight", 1] };
/** Individual landed fish in scope, newest first or ranked by a size; size cuts keep only fish with that measurement. */
export function buildCatchList(book, scope = {}, opts = {}, today = new Date()) {
  const { c, facts, overview } = scopedStats(book, scope, today);
  const order = listOrder[opts.metric];
  const fish = [];
  let unmeasured = 0;
  for (const { t, events } of facts) for (const e of events) {
    if (e.lost) continue;
    const size = (field, key) => { const v = measurement(e[field], key, c.units); return v > 0 ? v : null; };
    const length = size("length", "fishLength"), weight = size("weight", "fishWeight");
    if ((opts.threshold > 0 && !(length >= opts.threshold)) || (opts.under > 0 && !(length !== null && length < opts.under))
      || (opts.overWeight > 0 && !(weight >= opts.overWeight)) || (opts.underWeight > 0 && !(weight !== null && weight < opts.underWeight))) continue;
    if (order && (order[0] === "length" ? length : weight) === null) { unmeasured += e.count; continue; }
    fish.push({ tripId: t.id, date: text(t.date), time: e.timeUnknown ? "" : text(e.time), species: text(e.species) || "Unidentified", length, weight,
      count: e.count, released: !!e.released, lure: c.label("lures", e.lureId), location: waterbody(t, c) });
  }
  const newest = (a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time);
  fish.sort((a, b) => order ? order[1] * (a[order[0]] - b[order[0]]) || newest(a, b) : newest(a, b));
  return { ...overview, fish, unmeasured };
}
export function formatStat(value, label = "") {
  if (!Number.isFinite(value)) return "None";
  const display = rounded(value);
  return `${display === "0" && value !== 0 ? (value > 0 ? "<0.01" : ">-0.01") : display}${label.includes("%") ? "%" : ""}`;
}

const pieMeasures = new Set(["fish","lost","strikes","hours","trips","timedTrips","timedFish","timedStrikes","kept","released","measured","weighed","readings"]);
const shareBase = {catchShare:"fish",strikeShare:"strikes",timeShare:"hours",timedCatchShare:"timedFish"};
const pieColors = ["#36a985","#5595da","#e4a84f","#b08cce","#db7772","#60bfc9","#8995a6"];
const pieColor = (index, count) => count <= pieColors.length ? pieColors[index] : `hsl(${Math.round(index * 360 / count)} 62% 58%)`;

function piePath(start,end) {
  if (start === 0 && end === 1) return "M50 2a48 48 0 1 1 0 96a48 48 0 1 1 0 -96Z";
  const point = turn => `${50+48*Math.sin(turn*2*Math.PI)} ${50-48*Math.cos(turn*2*Math.PI)}`;
  return `M50 50L${point(start)}A48 48 0 ${end-start > .5 ? 1 : 0} 1 ${point(end)}Z`;
}

export function piePlot(m) {
  const column = id => m.columns.find(c => c.id === id);
  const unavailable = (message,suggestion,suitable = false) => ({slices:[],caption:"",message,suggestion,suitable});
  if (m.active.id === "year") return unavailable("Year-over-year results are a trend over time.");
  if (m.overlappingGroups) return unavailable("The same record can appear in more than one group here. Use a bar chart or table to compare them.");
  if (!column(m.metric)) return unavailable("There are no compatible values for a pie chart in this comparison.");
  const id = shareBase[m.metric] || m.metric;
  const tripCount = id === "trips" || id === "timedTrips";
  const tripGroups = m.active.kind === "trip" && (!m.split || m.splits.find(d => d.id === m.split)?.kind === "trip");
  if (!pieMeasures.has(id) || (tripCount && !tripGroups) || (m.split && shareBase[m.metric])) {
    const suggested = shareBase[m.metric] || ({strikesPerHour:"strikes",landingPercentage:"strikes",medianWeight:"weighed",maxWeight:"weighed",medianLength:"measured",maxLength:"measured"})[m.metric];
    const suggestion = column(suggested) || column(m.active.kind === "profile" ? "readings" : m.active.id === "lostSpecies" ? "lost" : "fish");
    return unavailable(tripCount ? "One trip can count in several groups here. Trip counts are not slices of a single total."
      : m.split && shareBase[m.metric] ? "Each split has its own percentage total. Choose a count to see shares across all groups."
      : `${column(m.metric).label} does not add up across groups. Choose a count or fishing effort for a pie chart.`,suggestion);
  }
  const label = column(id).label;
  const groups = m.rows.filter(r => Number.isFinite(r.values[id]) && r.values[id] > 0).map(r => ({
    key:r.key,name:r.secondary ? `${r.name} · ${r.secondary}` : r.name,value:r.values[id],tripIds:r.tripIds
  })).sort((a,b) => b.value-a.value || a.name.localeCompare(b.name));
  if (!groups.length) return unavailable(`No positive values for ${label} in this comparison.`,undefined,true);
  const total = groups.reduce((n,r) => n+r.value,0);
  let cumulative = 0;
  const slices = groups.map((r,i) => {
    const start = cumulative / total, percent = r.value / total * 100;
    cumulative += r.value;
    return {...r,share:percent < .01 ? "<0.01%" : formatStat(percent,"%"),color:pieColor(i,groups.length),path:piePath(start,i === groups.length-1 ? 1 : cumulative/total)};
  });
  return {slices,caption:`${label}: ${formatStat(total)} total in these groups`,suitable:true};
}

const nonzero = value => Number.isFinite(value) && value !== 0;
export function comparisonRows(m, hideEmpty = false) {
  return hideEmpty ? m.rows.filter(r => nonzero(r.values[m.metric])) : m.rows;
}

/** A missing split cell is not a zero. Both layouts render these same evidence cells. */
export function comparisonGrid(m, a, b, hideEmpty = false) {
  const cell = (r, col, detail = "") => r ? { key: r.key, value: r.values[col.id], text: formatStat(r.values[col.id],col.label), detail } : null;
  const metric = m.columns.find(c => c.id === m.metric);
  if (!m.split) {
    if (!a || !b || a === b) return null;
    const byName = new Map(m.rows.map(r => [r.name,r]));
    const rows = [metric,...m.columns.filter(c => c !== metric)].map(col => ({label:col.label, cells:[a,b].map(k => cell(byName.get(k),col))}));
    return {heading:"Measure", columns:[a,b], available:rows.length, rows:hideEmpty ? rows.filter(r => r.cells.some(c => nonzero(c?.value))) : rows};
  }
  const visible = comparisonRows(m,hideEmpty), columns = options(visible.map(r => r.secondary)), names = [...new Set(visible.map(r => r.name))];
  // Hide empty axes, not individual cells: a recorded zero still has supporting trips.
  const byKey = new Map(m.rows.map(r => [r.key,r]));
  return { heading:m.active.label, columns, available:hideEmpty ? new Set(m.rows.map(r => r.name)).size : names.length, rows:names.map(label => ({ label, cells:columns.map(col => {
    const r = byKey.get(pairKey(label,col));
    return r ? cell(r, metric, `${r.values.trips} ${r.values.trips === 1 ? "trip" : "trips"}${r.values.hours === null ? "" : ` · ${rounded(r.values.hours)} h`}`) : null;
  }) })) };
}

export function nextTableSort(current, key) {
  const ascending = current?.key === key ? current.direction === "descending" : key === "group";
  return { key, direction: ascending ? "ascending" : "descending" };
}

const tableNames = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
function orderedTableRows(rows, sort, read) {
  if (!sort) return rows;
  const missing = v => v == null || (typeof v === "number" && !Number.isFinite(v));
  return [...rows].sort((a,b) => {
    const x = read(a), y = read(b);
    if (missing(x) || missing(y)) return Number(missing(x)) - Number(missing(y));
    const delta = typeof x === "number" ? x - y : tableNames.compare(x,y);
    return sort.direction === "ascending" ? delta : -delta;
  });
}

/** Sort all filtered rows by their raw values before formatting the visible page. */
export function comparisonTable(m, a, b, requested, limit = Infinity, hideEmpty = false) {
  const grid = comparisonGrid(m,a,b,hideEmpty);
  const groups = grid ? [] : comparisonRows(m,hideEmpty);
  const fields = grid ? grid.columns.map(label => ({id:`group:${label}`,label}))
    : [m.columns.find(c => c.id === m.metric), ...m.columns.filter(c => c.id !== m.metric && (!hideEmpty || groups.some(r => nonzero(r.values[c.id])))), {id:"sample",label:"Sample"}];
  const columns = [{id:"group",label:grid?.heading ?? "Group"}, ...fields];
  const order = requested && columns.some(c => c.id === requested.key) ? requested : null;
  if (grid) {
    const index = fields.findIndex(c => c.id === order?.key);
    const rows = orderedTableRows(grid.rows,order,r => index < 0 ? r.label : r.cells[index]?.value);
    return {matrix:true,columns,sort:order,available:grid.available,total:rows.length,rows:rows.slice(0,limit).map(r => ({...r,key:r.label}))};
  }
  const sort = order ?? (m.active.chart === "line" || m.active.chart === "histogram" ? {key:"group",direction:"ascending"} : {key:m.metric,direction:"descending"});
  const rows = orderedTableRows(groups,order,r => sort.key === "group" ? r.name : r.values[sort.key === "sample" ? "trips" : sort.key]);
  return {matrix:false,columns,sort,available:m.rows.length,total:rows.length,rows:rows.slice(0,limit).map(r => ({
    key:r.key,label:r.name,cells:fields.map(c => ({text:c.id === "sample"
      ? `${r.values.trips} ${r.values.trips === 1 ? "trip" : "trips"}` : formatStat(r.values[c.id],c.label)}))
  }))};
}

export function comparisonCount(m, visible, table) {
  if (!m.rows.length) return "0 groups";
  const count = table?.total ?? visible.length, available = table?.available ?? m.rows.length;
  const unit = table?.matrix && !m.split ? "measure" : "group";
  return `${count === available ? count : `${count} of ${available}`} ${unit}${available === 1 ? "" : "s"}`;
}

const WEEKDAY_ORDER = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
// Groups one step apart on these axes are neighbours, so a missing step breaks the line.
const TIMELINE = new Set(["month","year","hour","weekday"]);
/** Where a group sits on a trend line's x axis: months, years, hours, weekdays and measured ranges have an order; other names are NaN. */
export function trendIndex(name, reportId) {
  const s = String(name ?? "");
  if (reportId === "date") return calendarDate(s) ? Date.parse(`${s}T00:00:00Z`) / 86400000 : NaN;
  if (reportId === "month") { const m = s.match(/^(\d{4})-(\d{2})$/); return m ? +m[1] * 12 + +m[2] - 1 : NaN; }
  if (reportId === "weekday") { const i = WEEKDAY_ORDER.indexOf(s); return i < 0 ? NaN : i; }
  if (reportId === "hour" || reportId === "year" || reportId === "probe") return parseFloat(s);
  return /^-?\d+(?:\.\d+)?(?:[–\s]|$)/.test(s) ? parseFloat(s) : NaN;
}
const sampleValue = (value, hideEmpty) => !Number.isFinite(value) || (hideEmpty && value === 0) ? null : value;
function trendSeries(samples, gaps, left, right, lo, hi) {
  const points = [], segments = [];
  let segment = [], prior = null;
  for (const s of samples) {
    if (s.value === null || (gaps && prior !== null && s.x - prior > 1)) {
      if (segment.length) segments.push(segment);
      segment = [];
    }
    prior = s.x;
    if (s.value === null) continue;
    const p = { ...s, x: right === left ? 0.5 : (s.x-left)/(right-left), y: hi === lo ? 0.5 : (hi-s.value)/(hi-lo) };
    points.push(p); segment.push(p);
  }
  if (segment.length) segments.push(segment);
  return { points, segments };
}
// Axis labels: up to five evenly spaced points, or three evenly spaced days on a date axis.
function trendTicks(points, left, right, lo, hi, reportId) {
  const tickCount = reportId === "date" ? Math.min(3,right - left + 1) : Math.min(5,points.length);
  const xTicks = Array.from({length:tickCount}, (_, index) => {
    if (reportId === "date") {
      const day = Math.round(left + index * (right - left) / Math.max(1,tickCount - 1));
      const key = new Date(day * 86400000).toISOString().slice(0,10);
      return {x:right === left ? 0.5 : (day-left)/(right-left),name:shortDate(key),key};
    }
    const point = points[Math.round(index * (points.length - 1) / Math.max(1, tickCount - 1))];
    return { x:point.x, name:point.name, key:point.key };
  });
  const yTicks = lo === hi ? [{ position:0.5, value:hi }]
    : Array.from({length:5}, (_, index) => ({
      position:index / 4, value:hi - (hi - lo) * index / 4
    }));
  return { xTicks, yTicks };
}
export function trendPlot(rows, metric, reportId, hideEmpty = false) {
  const samples = rows.map(r => ({name:r.name, key:r.key, x:trendIndex(r.name,reportId), value:sampleValue(r.values[metric],hideEmpty)}))
    .filter(p => Number.isFinite(p.x)).sort((p,q) => p.x-q.x);
  const valid = samples.filter(p => p.value !== null);
  if (!valid.length) return null;
  const left = samples[0].x, right = samples.at(-1).x;
  const lo = Math.min(0,...valid.map(p => p.value)), hi = Math.max(0,...valid.map(p => p.value));
  const series = trendSeries(samples,TIMELINE.has(reportId),left,right,lo,hi);
  return { ...series, lo, hi, first: samples[0].name, last: samples.at(-1).name, ...trendTicks(series.points,left,right,lo,hi,reportId) };
}
/** One line per group, or per split value when the split is the ordered axis ("lures by month"); the biggest `max` series are drawn. */
export function trendLines(m, hideEmpty = false, max = 6) {
  const reportId = m.active.id, rows = m.rows;
  if (!m.split) {
    const plot = trendPlot(rows,m.metric,reportId,hideEmpty);
    if (!plot) return null;
    const xs = rows.map(r => trendIndex(r.name,reportId));
    return { lines:[{ name:"", color:"", points:plot.points, segments:plot.segments }], lo:plot.lo, hi:plot.hi, first:plot.first, last:plot.last, xTicks:plot.xTicks, yTicks:plot.yTicks,
      hidden:0, partial:xs.some(x => !Number.isFinite(x)), steps:new Set(xs.filter(Number.isFinite)).size, axis:reportId };
  }
  const byName = rows.every(r => Number.isFinite(trendIndex(r.name,reportId)));
  if (!rows.length || (!byName && !rows.every(r => Number.isFinite(trendIndex(r.secondary,m.split))))) return null;
  const axis = byName ? reportId : m.split, series = new Map();
  for (const r of rows) {
    const name = byName ? r.name : r.secondary, line = byName ? r.secondary : r.name;
    if (!series.has(line)) series.set(line, []);
    series.get(line).push({ name, key:r.key, x:trendIndex(name,axis), value:sampleValue(r.values[m.metric],hideEmpty) });
  }
  const total = list => list.reduce((n,s) => n + (s.value ?? 0),0);
  const ranked = [...series].filter(([,list]) => list.some(s => s.value !== null)).sort((x,y) => total(y[1])-total(x[1]) || x[0].localeCompare(y[0]));
  if (!ranked.length) return null;
  const kept = ranked.slice(0,max), shown = kept.flatMap(([,list]) => list).sort((p,q) => p.x-q.x), values = shown.filter(s => s.value !== null).map(s => s.value);
  const left = shown[0].x, right = shown.at(-1).x, lo = Math.min(0,...values), hi = Math.max(0,...values);
  const lines = kept.map(([name,list],i) => ({ name, color:pieColor(i,kept.length), ...trendSeries([...list].sort((p,q) => p.x-q.x),TIMELINE.has(axis),left,right,lo,hi) }));
  const columns = [...new Map(lines.flatMap(l => l.points).sort((p,q) => p.x-q.x).map(p => [p.x,p])).values()];
  return { lines, lo, hi, first:shown[0].name, last:shown.at(-1).name, ...trendTicks(columns,left,right,lo,hi,axis), hidden:ranked.length-kept.length, partial:false, steps:new Set(shown.map(s => s.x)).size, axis };
}
export function overviewStats(model, hideEmpty = false) {
  const v = model.totals, best = model.trips.find(t => t.id === model.bestTripId);
  const stats = [
    ["Trips", v.trips, "Completed trips"], ["Fishing hours", v.hours, `${v.timedTrips} timed ${v.timedTrips === 1 ? "trip" : "trips"}`],
    ["Landed fish", v.fish, `${v.released} released · ${v.kept} kept`], ["Lost fish", v.lost, `${v.strikes} logged ${v.strikes === 1 ? "strike" : "strikes"}`],
    ["Fish / hour", v.fishPerHour, `${formatStat(v.fishPerTrip)} fish / trip`],
    ["Landing rate", v.landingPercentage, "Landed / logged strikes", "%"], ["Skunk rate", v.skunk, "Trips with no landed fish", "%"],
    ["Best trip", model.bestFish, best?.date || "No trips in scope"]
  ].filter(([,value]) => !hideEmpty || nonzero(value)).map(([label,value,detail,unit]) => ({ label, value: formatStat(value,unit), detail }));
  const sizeValue = (value, unit) => value == null ? "None" : `${formatStat(value)} ${unit}`;
  const sizeRange = (min, max, unit) => min == null || max == null ? "None" : `${formatStat(min)}–${formatStat(max)} ${unit}`;
  if (v.measured > 0) stats.push(
    { label: "Length measurements", value: formatStat(v.measured), detail: "Landed catch rows with a recorded length" },
    { label: "Average length", value: sizeValue(v.meanLength, model.units.fishLength), detail: "Mean of recorded lengths" },
    { label: "Median length", value: sizeValue(v.medianLength, model.units.fishLength), detail: "" },
    { label: "Length range", value: sizeRange(v.minLength, v.maxLength, model.units.fishLength), detail: "Shortest to longest recorded" }
  );
  if (v.weighed > 0) stats.push(
    { label: "Weight measurements", value: formatStat(v.weighed), detail: "Landed catch rows with a recorded weight" },
    { label: "Average weight", value: sizeValue(v.meanWeight, model.units.fishWeight), detail: "Mean of recorded weights" },
    { label: "Median weight", value: sizeValue(v.medianWeight, model.units.fishWeight), detail: "" },
    { label: "Weight range", value: sizeRange(v.minWeight, v.maxWeight, model.units.fishWeight), detail: "Lightest to heaviest recorded" }
  );
  return stats;
}

export function basicOverviewStats(model, hideEmpty = false) {
  const v = model.totals;
  return [
    ["Trips", v.trips, ""], ["Days fished", model.daysFished, ""],
    ["Fishing hours", v.hours, ""],
    ["Landed fish", v.fish, ""], ["Lost fish", v.lost, ""], ["Released", v.released, ""], ["Kept", v.kept, ""],
    ["Fish / trip", v.fishPerTrip, ""], ["Fish / hour", v.fishPerHour, ""],
    ["Landing rate", v.landingPercentage, "", "%"],
    ["Species", model.speciesCount, ""],
    ["Skunk rate", v.skunk, "", "%"]
  ].filter(([, value]) => !hideEmpty || nonzero(value))
    .map(([label, value, detail, unit]) => ({ label, value: formatStat(value, unit), detail }));
}
