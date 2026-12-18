import { distanceMeters, spotContainsCoordinates, spotIntervals, usableCoordinates } from "./spot-geometry.js";
import { measurement, numeric, ratio, text, tripEventMinute, waterbody } from "./stats-dimensions.js";
import { translate } from "./language.js";
import { weatherReading, weatherReadings } from "./weather-snapshot.js";

const minuteMs = 60000;
const interpolate = (a, b, part) => ({
  latitude:a.latitude + part * (b.latitude - a.latitude),
  longitude:a.longitude + part * (b.longitude - a.longitude)
});

// Local clock minutes relative to the trip date, including minutes after midnight.
function trackOrigin(t) {
  const track = t.track;
  const seconds = numeric(t.weatherData?.utc_offset_seconds);
  const recorded = track.utcOffsetMinutes ?? (seconds === null ? null : seconds / 60);
  if (Number.isFinite(recorded) && Math.abs(recorded) <= 840) return Date.parse(`${t.date}T00:00:00Z`) - recorded * minuteMs;
  const zone = t.weatherData?.timezone;
  if (zone && Number.isFinite(track.points[0]?.timestamp)) {
    try {
      const first = Math.floor(track.points[0].timestamp / minuteMs) * minuteMs;
      const format = new Intl.DateTimeFormat("en-US",{timeZone:zone,year:"numeric",month:"numeric",day:"numeric",hour:"numeric",minute:"numeric",hourCycle:"h23"});
      const parts = Object.fromEntries(format.formatToParts(first).map(p => [p.type,Number(p.value)]));
      const local = Date.UTC(parts.year,parts.month-1,parts.day,parts.hour,parts.minute);
      return Date.parse(`${t.date}T00:00:00Z`) - (local - first);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return NaN;
    }
  }
  return Date.parse(`${t.date}T00:00:00`);
}

function turnAt(points, i) {
  const pivot = points[i];
  function arm(direction) {
    for (let j = i + direction; points[j]; j += direction) {
      const p = points[j];
      if (Math.abs(p.timestamp - pivot.timestamp) > minuteMs) break;
      if (distanceMeters(pivot,p) >= Math.max(12, 2 * (pivot.accuracyMeters || 0), 2 * (p.accuracyMeters || 0))) {
        return Math.atan2(direction * (p.longitude - pivot.longitude) * Math.cos(pivot.latitude * Math.PI / 180),
          direction * (p.latitude - pivot.latitude));
      }
    }
    return null;
  }
  const before = arm(-1), after = arm(1);
  if (before === null || after === null) return "";
  const delta = ((after - before) * 180 / Math.PI + 540) % 360 - 180;
  return Math.abs(delta) < 25 || Math.abs(delta) > 150 ? "" : delta > 0 ? "Starboard" : "Port";
}

function route(f, windows, turns) {
  const { t } = f, points = t.track?.points || [], slices = [];
  const origin = points.length ? trackOrigin(t) : NaN;
  let bad = 0, gaps = 0, lastTime = -Infinity, run = [];
  function flush() {
    const directions = turns ? run.map((_,i) => turnAt(run,i)) : [];
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1], b = run[i];
      const from = (a.timestamp - origin) / minuteMs, delta = (b.timestamp - a.timestamp) / minuteMs;
      const mid = from + delta / 2;
      for (const [start,end] of windows) {
        const lo = Math.max(from,start), hi = Math.min(from + delta,end);
        if (!(hi > lo)) continue;
        const add = (s,e,turn) => slices.push({ start:s, end:e, turn,
          a:interpolate(a,b,(s - from) / delta), b:interpolate(a,b,(e - from) / delta) });
        if (lo < mid && hi > mid && directions[i-1] !== directions[i]) {
          add(lo,mid,directions[i-1]);
          add(mid,hi,directions[i]);
        } else add(lo,hi,hi <= mid ? directions[i-1] : directions[i]);
      }
    }
    run = [];
  }
  for (const p of points) {
    if (!usableCoordinates(p) || !Number.isFinite(p.timestamp) || p.timestamp <= lastTime || !p.segmentId ||
        (p.accuracyMeters != null && (!Number.isFinite(p.accuracyMeters) || p.accuracyMeters < 0 || p.accuracyMeters > 100))) {
      bad++; flush(); continue;
    }
    lastTime = p.timestamp;
    const last = run.at(-1);
    if (last && last.segmentId !== p.segmentId) flush();
    else if (last) {
      const seconds = (p.timestamp - last.timestamp) / 1000;
      if (seconds > 120) { gaps++; flush(); }
      else {
        const speed = distanceMeters(p,last) / seconds;
        if (speed > 60 || Math.abs(p.longitude - last.longitude) > 180) { bad++; flush(); continue; }
        if (speed > 6.7056) flush(); // Above the logbook's 15 mph fishing-speed ceiling.
      }
    }
    run.push(p);
  }
  flush();
  const minutes = slices.reduce((sum,leg) => sum + leg.end - leg.start,0);
  // Pauses already split the track. Never invent a location for additional idle time.
  const conflict = f.idle > 0 && minutes > f.hours * 60 + 0.5;
  return { origin, slices:conflict ? [] : slices, bad, gaps, conflict };
}

function locate(event, trip, track) {
  if (event.minute === null) return null;
  const minute = tripEventMinute(trip,event.time);
  const exact = (event.strikeTimestamp - track.origin) / minuteMs;
  const hasTime = Math.floor(exact) === minute;
  const coords = event.manualCoordinates || event.coordinates;
  const gps = usableCoordinates(coords) ? coords : null;
  let best = null;
  for (const leg of track.slices) {
    if (leg.end <= minute || leg.start >= minute + 1) continue;
    let time = hasTime ? exact : minute;
    if (!hasTime && gps) {
      const scale = Math.cos(gps.latitude * Math.PI / 180);
      const x = (leg.b.longitude - leg.a.longitude) * scale, y = leg.b.latitude - leg.a.latitude;
      const dot = (gps.longitude - leg.a.longitude) * scale * x + (gps.latitude - leg.a.latitude) * y;
      const projected = leg.start + (leg.end - leg.start) * (dot / (x*x + y*y) || 0);
      time = Math.max(leg.start,minute,Math.min(leg.end,minute + 1,projected));
    } else if (time < leg.start || time >= leg.end) continue;
    const position = interpolate(leg.a,leg.b,(time - leg.start) / (leg.end - leg.start));
    const distance = gps ? distanceMeters(gps,position) : 0;
    if (distance > 100 || (best && best.distance <= distance)) continue;
    best = { time, position, gps, distance, turn:leg.turn };
  }
  return best;
}

function bucket(name) {
  return { name, minutes:0, fish:0, lost:0, ids:new Set(), length:0, weight:0, measured:0, weighed:0 };
}

function finish(groups) {
  return [...groups.values()].filter(g => g.minutes > 0).map(g => ({
    name:g.name, trips:g.ids.size, hours:g.minutes / 60, fish:g.fish, lost:g.lost, rate:g.fish * 60 / g.minutes,
    strikes:g.fish + g.lost, strikeRate:(g.fish + g.lost) * 60 / g.minutes,
    meanLength:ratio(g.length,g.measured), meanWeight:ratio(g.weight,g.weighed), measured:g.measured, weighed:g.weighed
  })).sort((a,b) => b.rate - a.rate || b.hours - a.hours || a.name.localeCompare(b.name));
}

function areaEffort(f, areas, groups, track, events, units) {
  const drifting = f.t.method === "Drifting", key = drifting ? "drift" : "spot";
  for (const area of areas.values()) {
    const shape = drifting ? { ...area, boundaryType:"polygon" } : area;
    let minutes = 0;
    for (const leg of track.slices) {
      for (const [start,end] of spotIntervals(shape,leg.a,leg.b)) minutes += (end - start) * (leg.end - leg.start);
    }
    if (!(minutes > 0)) continue;
    const row = groups.get(area.id) || bucket(area.name);
    groups.set(area.id,row);
    row.minutes += minutes;
    row.ids.add(f.t.id);
    for (const { event, hit } of events) {
      if (!hit || !spotContainsCoordinates(shape,hit.position)) continue;
      if (event[`${key}AssignmentMode`] === "manual" ? event[`${key}Id`] !== area.id
        : hit.gps && !spotContainsCoordinates(shape,hit.gps)) continue;
      if (event.lost) { row.lost += event.count; continue; }
      row.fish += event.count;
      const length = measurement(event.length,"fishLength",units), weight = measurement(event.weight,"fishWeight",units);
      if (length > 0) { row.length += length; row.measured++; }
      if (weight > 0) { row.weight += weight; row.weighed++; }
    }
  }
}

function turnEffort(f, groups, track, events) {
  // A cheater shares its rod's side and must not double the rod-minutes.
  const rods = new Map(f.lines.filter(l => l.id && l.span && ["Port","Starboard"].includes(l.side)).map(l => [l.id,l]));
  const side = (rod,turn) => turn === rod.side ? "Inside" : "Outside";
  for (const leg of track.slices) {
    if (!leg.turn) continue;
    for (const rod of rods.values()) {
      const minutes = Math.min(rod.span[1],leg.end) - Math.max(rod.span[0],leg.start);
      if (minutes <= 0) continue;
      const name = side(rod,leg.turn), row = groups.get(name) || bucket(name);
      groups.set(name,row);
      row.minutes += minutes;
      row.ids.add(f.t.id);
    }
  }
  for (const { event, hit } of events) {
    const rod = rods.get(event.setupLineId);
    if (!rod || !hit?.turn || hit.time < rod.span[0] || hit.time >= rod.span[1]) continue;
    const row = groups.get(side(rod,hit.turn));
    if (row) row[event.lost ? "lost" : "fish"] += event.count;
  }
}

export function effortReports(facts, c) {
  const spots = new Map(), drifts = new Map(), turns = new Map(), checks = new Map();
  function check(name,detail,missing,total = 1) {
    const row = checks.get(name) || { name, detail, missing:0, total:0 };
    row.missing += missing;
    row.total += total;
    checks.set(name,row);
  }
  for (const f of facts) {
    const { t } = f, trolling = t.method === "Trolling";
    const track = route(f,f.windows,trolling);
    const events = f.events.map(event => ({ event, hit:locate(event,t,track) }));
    if (t.method === "Drifting") areaEffort(f,c.maps.drifts,drifts,track,events,c.units);
    else areaEffort(f,c.maps.spots,spots,track,events,c.units);
    if (trolling) turnEffort(f,turns,track,events);
    check("Trips without fishing clocks","Fishing effort",Number(!f.span));
    check("Trips without usable tracking","Area rates, heatmap and turns",Number(!track.slices.length));
    check("Questionable GPS fixes","Area rates, heatmap and turns",track.bad,t.track?.points?.length || 0);
    check("Trips with GPS gaps","Area rates, heatmap and turns",Number(track.gaps > 0));
    check("Trips with conflicting idle time","Area rates, heatmap and turns",Number(track.conflict));
    const weather = text(t.weather) || (t.weatherData && Object.values(weatherReadings(t.weatherData)).some(Number.isFinite));
    check("Trips without weather","Condition comparisons",Number(!weather));
    if (trolling) check("Trips without rods","Lure rates, turns and spread",Number(!f.lines.length));
    const rods = new Map(f.lines.map(l => [l.id,l]));
    for (const l of f.lines) check("Deployments without a lure","Lure rates and spread",Number(!c.maps.lures.has(l.lureId)));
    for (const l of rods.values()) {
      check("Rods without timed exposure","Lure rates and spread",Number(!l.span && !(numeric(l.lureMinutes) > 0 || numeric(l.durationHours) > 0)));
      if (trolling) check("Rods without start/end or side","Trolling turns",Number(!l.span || !["Port","Starboard"].includes(l.side)));
    }
    for (const { event:e, hit } of events) {
      check("Strikes without time","Bite windows and turns",e.minute === null ? e.count : 0,e.count);
      check("Strikes outside GPS coverage","Area rates, heatmap and turns",hit ? 0 : e.count,e.count);
      if (trolling) {
        check("Strikes without a linked rod","Lure rates, turns and spread",e.setupLineId && rods.has(e.setupLineId) ? 0 : e.count,e.count);
        check("Strikes without GPS speed","Speed comparisons",measurement(e.gpsSpeed,"speed",c.units) === null ? e.count : 0,e.count);
      }
      if (e.lost) continue;
      check("Fish without species","Species rankings",text(e.species) ? 0 : e.count,e.count);
      for (const [key,label,unit] of [["length","Fish without length","fishLength"],["weight","Fish without weight","fishWeight"]]) {
        check(label,"Size comparisons",Math.max(0,e.count - Number(measurement(e[key],unit,c.units) > 0)),e.count);
      }
    }
  }
  const quality = [...checks.values()].filter(row => row.total > 0).sort((a,b) => b.missing / b.total - a.missing / a.total);
  return { spots:finish(spots), drifts:finish(drifts), turns:finish(turns).sort((a,b) => b.strikeRate - a.strikeRate), quality };
}

export function bayesianRates(rows) {
  const timed = rows.filter(r => r.values.hours > 0);
  const baseline = ratio(timed.reduce((n,r) => n + r.values.timedFish,0),timed.reduce((n,r) => n + r.values.hours,0));
  // Gamma-Poisson posterior with ten prior rod-hours at half the pooled rate.
  return timed.map(({ name, values:v }) => ({
    name, trips:v.timedTrips, hours:v.hours, fish:v.timedFish, rate:v.fishPerHour, adjusted:(v.timedFish + 5 * baseline) / (v.hours + 10)
  })).sort((a,b) => b.adjusted - a.adjusted || b.hours - a.hours || a.name.localeCompare(b.name));
}

export const spreadGoals = [
  {id:"numbers", label:"Numbers", hint:"Ranks setups by adjusted fish per rod-hour."},
  {id:"size", label:"Size", hint:"Ranks measured setups by average size, adjusting small samples toward the overall average."},
  {id:"mix", label:"Mix", hint:"Mix scores measured setups out of 100. Adjusted catch rate and size each contribute up to 50 points."}
];

function spreadRankings(rows) {
  const numbers = bayesianRates(rows);
  const lengths = rows.filter(r => r.values.measured > 0);
  const weights = rows.filter(r => r.values.weighed > 0);
  // Compare like with like across the whole spread, never pounds against inches.
  const byWeight = weights.length > lengths.length;
  const samples = new Map((byWeight ? weights : lengths).map(({name,values:v}) => [name,
    {average:byWeight ? v.meanWeight : v.meanLength, samples:byWeight ? v.weighed : v.measured}
  ]));
  if (!samples.size) return { numbers, size:[], mix:[], byWeight };
  const measured = numbers.filter(r => samples.has(r.name)).map(r => ({...r,...samples.get(r.name)}));
  const pooled = measured.reduce((sum,r) => sum + r.average * r.samples,0) / measured.reduce((sum,r) => sum + r.samples,0);
  // Three prior measurements temper a single unusually large or small catch.
  const sized = measured.map(r => ({...r, adjustedSize:(r.average * r.samples + 3 * pooled) / (r.samples + 3)}));
  const bestRate = sized[0].adjusted;
  const bestSize = sized.reduce((best,r) => Math.max(best,r.adjustedSize),0);
  const scored = sized.map(r => ({...r, mixScore:50 * (r.adjusted / bestRate + r.adjustedSize / bestSize)}));
  return {
    numbers, byWeight,
    size:[...scored].sort((a,b) => b.adjustedSize - a.adjustedSize),
    mix:scored.sort((a,b) => b.mixScore - a.mixScore)
  };
}

export function spreadHistory(facts, c, reportRows) {
  const trolling = facts.filter(f => f.t.method === "Trolling").sort((a,b) => text(b.t.date).localeCompare(text(a.t.date)) || b.origin - a.origin);
  const ref = trolling[0]?.t;
  if (!ref) return spreadRankings([]);
  const lake = waterbody(ref,c);
  const wind = weatherReading(ref.weatherData,"windSpeedMph");
  const temp = measurement(ref.waterTemp,"waterTemperature",c.units);
  const similar = trolling.filter(({ t }) => {
    if ((lake && waterbody(t,c) !== lake) || (ref.targetSpecies && t.targetSpecies !== ref.targetSpecies)) return false;
    const monthDiff = Math.abs(Number(t.date?.slice(5,7)) - Number(ref.date?.slice(5,7)));
    const matches = [monthDiff <= 1 || monthDiff === 11];
    for (const key of ["weather","waterClarity"]) if (text(ref[key])) matches.push(t[key] === ref[key]);
    if (wind !== null) {
      const speed = weatherReading(t.weatherData,"windSpeedMph");
      matches.push(speed !== null && Math.abs(wind - speed) <= 5);
    }
    if (temp !== null) {
      const value = measurement(t.waterTemp,"waterTemperature",c.units);
      matches.push(value !== null && Math.abs(temp - value) <= (c.units.waterTemperature === "C" ? 2 : 3.6));
    }
    return matches.filter(Boolean).length >= matches.length / 2;
  });
  const combination = { id:"lureFlasherSpread", kind:"line", read:(t,r) => {
    const lure = c.label("lures",r.lureId), flasher = c.label("flashers",r.flasherId);
    if (!lure || (r.flasherId && !flasher) || r.setupLineTarget === "cheater" || !text(r.presentation)) return "";
    return [lure,translate(r.presentation),flasher].filter(Boolean).join(" · ");
  } };
  const {rows} = reportRows(similar,combination,null,c,{timedOnly:true});
  return { ...spreadRankings(rows), reference:[ref.date,lake,ref.targetSpecies,ref.weather,ref.waterClarity].filter(Boolean).join(" · ") };
}

export function startingSpread(history, rodCount, goal = "numbers") {
  const option = spreadGoals.find(item => item.id === goal);
  if (!option) throw new RangeError(`Unknown spread goal: ${goal}`);
  const ranked = history[goal];
  const context = {reference:history.reference, byWeight:history.byWeight, goalHint:option.hint};
  const count = Number(rodCount);
  if (!/^\d+$/.test(String(rodCount)) || !Number.isSafeInteger(count) || count < 1) {
    return { rows:[], ...context, error:"Enter a whole number of rods greater than zero." };
  }
  const established = r => r.fish > 0 && r.trips >= 3 && r.hours >= 5;
  const proven = ranked.filter(established).slice(0,count === 1 ? 1 : count - 1);
  const trials = ranked.filter(r => !established(r));
  if (!trials.length && ranked.length > proven.length && count > 1) {
    trials.push(ranked.slice(proven.length).sort((a,b) => a.trips - b.trips || a.hours - b.hours)[0]);
  }
  const rows = [...proven.map(r => ({ ...r, detail:"Core rod" })), ...trials.slice(0,count - proven.length).map(r => ({ ...r, detail:"Test rod" }))];
  return { rows, ...context };
}

export const heatScale = [
  ["0 fish/hr","#396fb6"],["<1 fish/hr","#12a894"],["1–3 fish/hr","#efad27"],["3+ fish/hr","#da473d"]
];
const grid = 500;
const cellKey = p => `${Math.round(p.latitude * grid)}:${Math.round(p.longitude * grid)}`;

export function effortCells(facts) {
  const cells = new Map();
  for (const f of facts) {
    const track = route(f,f.windows,false);
    for (const leg of track.slices) {
      const cuts = [0,1];
      for (const axis of ["latitude","longitude"]) {
        const a = leg.a[axis] * grid, b = leg.b[axis] * grid;
        for (let edge = Math.round(Math.min(a,b)) + 0.5; edge < Math.max(a,b); edge++) cuts.push((edge - a) / (b - a));
      }
      cuts.sort((a,b) => a - b);
      for (let i = 1; i < cuts.length; i++) {
        if (cuts[i] === cuts[i-1]) continue;
        const id = cellKey(interpolate(leg.a,leg.b,(cuts[i] + cuts[i-1]) / 2));
        const row = cells.get(id) || { id, minutes:0, fish:0 };
        row.minutes += (cuts[i] - cuts[i-1]) * (leg.end - leg.start);
        cells.set(id,row);
      }
    }
    for (const event of f.events) {
      if (event.lost) continue;
      const hit = locate(event,f.t,track);
      const row = hit && cells.get(cellKey(hit.position));
      if (row) row.fish += event.count;
    }
  }
  return [...cells.values()].map(row => {
    const [y,x] = row.id.split(":").map(Number), rate = row.fish * 60 / row.minutes;
    const polygon = [[-1,-1],[-1,1],[1,1],[1,-1]].map(([dy,dx]) => ({ latitude:(y + dy/2)/grid, longitude:(x + dx/2)/grid }));
    return { ...row, rate, polygon, color:heatScale[rate === 0 ? 0 : rate < 1 ? 1 : rate < 3 ? 2 : 3][1] };
  });
}
