// Offline, rule-based reader for typed stats questions. It only chooses existing
// workbench settings; every number still comes from stats-workbench-model.js.
import { catalog, colorFamilies, colorFamilyNames, text } from "./stats-dimensions.js";
import { formatStat, statsDateOptions, statsFilterOptions, statsGroupNameLookup } from "./stats-workbench-model.js";
import { dateKey, statsMonthNames } from "./stats-calendar.js";

const stem = w => w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? (w.endsWith("ies") ? `${w.slice(0,-3)}y` : w.slice(0,-1)) : w;
const rawWords = value => text(value).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/['’]/g,"")
  .replace(/colour/g,"color").split(/[^a-z0-9]+/).filter(Boolean);
export const queryWords = value => rawWords(value).map(stem);
const keyOf = value => queryWords(value).join(" ");
const list = value => value.split("|");

const METRICS = {
  fishPerHour: "fish per hour|fish an hour|fish a hour|fish hour|per hour|fph|catch rate|hourly rate|rate|productive|most productive",
  fish: "most fish|total fish|fish caught|fish landed|landed|catches|catch count|number of fish|how many fish|how many|most catches|count",
  strikes: "strikes|bites|hits|most bites|most strikes|most hits|strike count|bite count",
  strikesPerHour: "strikes per hour|bites per hour|hits per hour|bite rate|strike rate|hit rate|action",
  lost: "lost|lost fish|most lost|losses",
  landingPercentage: "landing|landing rate|landing percentage|landing percent|land rate|hookup rate|hook up rate|hookup|conversion",
  fishPerTrip: "fish per trip|per trip|fish a trip|fish each trip",
  skunk: "skunk|skunk rate|skunked",
  produce: "producing trips|consistency|consistent|most consistent|reliable|most reliable",
  hours: "most hours|total hours|time spent|most used|most time|line hours|fishing hours|effort|hours fished",
  trips: "most trips|number of trips|trip count",
  released: "released|most released|releases",
  kept: "kept|keepers|most kept",
  releaseRate: "release rate|release percentage",
  catchShare: "catch share|share of fish|share of catch|share",
  timeShare: "effort share|time share|share of time",
  efficiencyIndex: "efficiency|efficient|most efficient",
  medianLength: "median length|average length|average size|typical size|avg size|avg length",
  maxLength: "longest|biggest|largest|max length|longest fish|biggest fish|largest fish",
  medianWeight: "median weight|average weight|avg weight",
  maxWeight: "heaviest|heaviest fish|max weight",
  targetRate: "target rate|target success rate"
};
const FEWEST = { fish: "fewest fish|least fish", strikes: "fewest bites|fewest strikes|least bites|least action" };
const REPORTS = {
  lure: "lure|bait|which lure|what lure",
  lureColor: "color|exact color",
  lureColorFamily: "color family|lure color family|family|color group",
  lureType: "type of lure|kind of lure|lure style|type|style",
  lureSize: "size of lure",
  lureGlow: "glow or not",
  lureBrand: "brand|lure brand|maker|manufacturer|company",
  bladeType: "blade",
  rigging: "rig",
  rod: "rod|rod and reel|combo",
  species: "species|what fish|which fish|fish species|kind of fish|type of fish|what species|which species",
  lostSpecies: "lost species|what got away|lost fish species|got away",
  outcome: "outcome|kept vs released|kept or released|kept released lost",
  sizes: "size|length|fish size|sizes",
  catchTarget: "target vs incidental|incidental|bycatch|by catch",
  target: "target success|target species|target",
  location: "lake|waterbody|water body|body of water|location|where|river",
  launch: "launch|ramp|boat launch|marina|harbor|harbour",
  method: "method|fishing method|technique",
  rating: "rating|trip rating",
  spot: "spot|named spot|hotspot|hot spot",
  angler: "angler|who|person|people|fisherman|fishermen|crew|who caught",
  structure: "structure|bottom type",
  hour: "hour|hourly|hour of day|what hour|which hour|clock",
  timeOfDay: "time of day|time|best time|daytime",
  sunWindow: "sunrise|sunset|dawn|dusk|sunrise and sunset|low light",
  moonWindow: "moonrise|moonset|moon rise|moon set",
  month: "month|monthly|month by month|over time|trend",
  season: "season vs last season|this year vs last year|this season vs last season|vs last year|vs last season|compared to last year|compared to last season",
  year: "year|yearly|annual|annually|year by year",
  waterClarity: "clarity|water color|visibility",
  waterTemp: "water temp|water temperature|surface temp|temp|temperature",
  waveChop: "wave|chop|sea state",
  waveHeight: "swell|swell height",
  windGust: "gust|gusty|wind gust",
  precipitation: "rain|rainfall|precipitation|precip",
  daylightDuration: "daylight|day length",
  weather: "weather|sky",
  weatherFront: "front|weather front|cold front",
  frontTag: "weather pattern|pattern",
  pressureTrend: "pressure trend|barometer trend",
  windSpeed: "wind",
  pressure: "pressure|barometric pressure|barometer|baro",
  airTemp: "air temp|air temperature",
  cloudCover: "cloud|cloud cover|cloudiness",
  sunshine: "sunshine|sun",
  moonPhase: "moon|moon phase|lunar|lunar phase",
  biteWeather: "bite weather",
  presentation: "presentation|board|planer|diver|rigger|downrigger|spread|setup",
  lineSide: "side|line side|which side",
  lineTarget: "cheater|main vs cheater|main or cheater",
  flasher: "flasher|dodger|paddle",
  lureFlasher: "lure and flasher|lure flasher|lure flasher combo|lure and flasher combo",
  lureFlasherColor: "lure and flasher color|lure flasher color",
  dipseyColor: "diver color",
  distanceBehind: "setback|lead length|how far back|lead",
  attachedWeight: "snap weight|inline weight|sinker",
  waterColumn: "depth vs water depth|depth over water depth|water column",
  depthDown: "depth|how deep|deep|depth down",
  fow: "water depth|fow|feet of water|total depth|bottom depth",
  exactFow: "exact depth",
  gpsSpeed: "speed|trolling speed|how fast|sog",
  ballSpeed: "ball speed|down speed",
  ballTemp: "ball temp|temp at the ball|down temp",
  direction: "direction|heading",
  speedDelta: "ball vs gps|ball vs gps speed",
  dipseySetting: "diver setting|dipsey",
  shaker: "shaker",
  probe: "probe|temperature profile|temp profile",
  drift: "drift",
  beadRig: "bead",
  flyHatch: "hatch"
};
const DATES = [
  ["ever|of all time|all time", "all"], ["this season|this year|so far this year|year to date|ytd", "season"],
  ["last 30 days|past 30 days|last month|past month|recent|recently|lately", "30"], ["last 90 days|past 90 days|last 3 months|past 3 months|last three months", "90"]
];
const ORDER = { best: false, top: false, highest: false, most: false, greatest: false, leading: false, worst: true, lowest: true, least: true, bottom: true, fewest: true, poorest: true, weakest: true };
const STOP = new Set(list("a|an|the|my|our|your|me|i|we|us|show|give|list|find|tell|what|whats|which|is|are|was|were|be|been|do|does|did|have|has|had|for|in|on|at|of|by|with|to|from|during|when|how|about|stats|stat|statistic|statistics|number|comparison|compare|comparing|between|fishing|fished|fish|catch|caught|catching|work|works|worked|working|good|great|better|performing|perform|performance|result|results|use|used|using|all|any|please|rank|ranking|ranked|overall|data|that|this|those|these|it|its|than|then|there|their|each|per|across|split|broken|down|versus|vs|or|and|while|trips|trip|day|days|lures").map(stem));
const SPLIT_CUES = new Set(["by", "across", "each", "per"]);
const STRONG = new Set(["vs", "v", "versu", "against"]);
const COMPARE_CUES = new Set(["compare", "comparison", "comparing", "between"]);
const PAIR_ORDER = ["lure","lureColorFamily","lureColor","lureType","lureBrand","species","location","launch","angler","method","flasher","flasherColor","flasherType",
  "presentation","lineSide","lineTarget","outcome","lureGlow","timeOfDay","sunWindow","moonWindow","weather","waterClarity","weatherFront","moonPhase","rating","spot","drift"];
const SIZE_METRICS = new Set(["medianLength","maxLength","medianWeight","maxWeight"]);
export const reportLabel = id => catalog.find(d => d.id === id)?.label || id;
const year = word => /^\d{4}$/.test(word) && +word > 1900 && +word < 2200 ? word : "";

function dictionary(book, today) {
  const entries = new Map();
  const put = (phrase, meaning) => {
    const key = keyOf(phrase);
    const current = entries.get(key);
    if (key && (!current || meaning.rank < current.rank)) entries.set(key, meaning);
  };
  const filters = statsFilterOptions(book);
  const ranks = { lure:10, location:11, launch:12, person:13, species:14, method:15, lureType:16, flasher:17, month:18, lureColor:20, weather:24, waterClarity:26 };
  for (const [key, rank] of Object.entries(ranks)) for (const value of key === "lureColor" ? colorFamilyNames : filters[key]) put(value, { type:"filter", key, value, rank });
  for (const value of filters.waterClarity) put(`${value} water`, { type:"filter", key:"waterClarity", value, rank:9 });
  for (const value of filters.rating) for (const form of [`${value} trip`, `${value} day`, `rated ${value}`]) put(form, { type:"filter", key:"rating", value, rank:9 });
  for (const value of filters.targetSpecies) for (const form of [`targeting ${value}`, `target ${value}`]) put(form, { type:"filter", key:"targetSpecies", value, rank:9 });
  statsMonthNames.forEach(value => [value.slice(0,3), ...(value.startsWith("Sep") ? ["sept"] : [])].forEach(short => put(short, { type:"filter", key:"month", value, rank:19 })));
  for (const [id, phrases] of Object.entries(METRICS)) for (const phrase of list(phrases)) put(phrase, { type:"metric", id, rank:25 });
  for (const [id, phrases] of Object.entries(FEWEST)) for (const phrase of list(phrases)) put(phrase, { type:"metric", id, ascending:true, rank:25 });
  for (const d of catalog) put(d.label, { type:"report", id:d.id, rank:25 });
  for (const [id, phrases] of Object.entries(REPORTS)) for (const phrase of list(phrases)) put(phrase, { type:"report", id, rank:25 });
  const years = new Set(statsDateOptions(book.trips || []).map(o => o.id));
  const yearScope = y => years.has(y) ? { date:y } : { date:"custom", from:`${y}-01-01`, to:`${y}-12-31` };
  for (const [phrases, date] of DATES) for (const phrase of list(phrases)) put(phrase, { type:"date", date, rank:25 });
  const previous = String(today.getFullYear() - 1);
  for (const phrase of ["last year", "last season", "previous year", "previous season"]) put(phrase, { type:"date", ...yearScope(previous), rank:25 });
  for (const [word, ascending] of Object.entries(ORDER)) put(word, { type:"order", ascending, rank:45 });
  // Unique words become shortcuts ("chinook" for "Chinook Salmon"), unless they already mean something else.
  for (const [key, rank] of [["species",40], ["location",41], ["launch",42], ["person",43], ["lure",44], ["flasher",44]]) {
    const counts = new Map();
    for (const value of filters[key]) for (const word of new Set(queryWords(value))) counts.set(word, (counts.get(word) || 0) + 1);
    for (const value of filters[key]) for (const word of new Set(queryWords(value))) {
      if (counts.get(word) === 1 && word.length >= 4 && !/^\d+$/.test(word) && !STOP.has(word) && !entries.has(word)) entries.set(word, { type:"filter", key, value, rank });
    }
  }
  for (const word of STOP) if (!entries.has(word)) entries.set(word, { type:"stop", rank:50 });
  return { entries, yearScope, longest: Math.min(8, Math.max(...[...entries.keys()].map(k => k.split(" ").length))) };
}

/** Turns a typed question into the same settings the Stats controls use. */
export function parseStatsQuery(input, book, today = new Date()) {
  const raw = rawWords(input), words = raw.map(stem), used = words.map(() => false);
  const { entries, yearScope, longest } = dictionary(book, today);
  const out = { query: text(input), filters:{}, method:"", date:"", from:"", to:"", report:"", split:"", metric:"", metricWords:"",
    a:"", b:"", ascending:false, limit:0, unknown:[], missing:[], notes:[] };
  const free = (start, end) => start >= 0 && end <= words.length && start < end && used.slice(start, end).every(x => !x);
  const take = (start, end) => { for (let i = start; i < end; i++) used[i] = true; };
  const phrase = (start, end) => words.slice(start, end).join(" ");
  const shown = (start, end) => raw.slice(start, end).join(" ");
  const setDate = scope => Object.assign(out, { date:scope.date, from:scope.from || "", to:scope.to || "" });

  words.forEach((w, i) => {
    if (used[i]) return;
    const y1 = year(w), next = words[i + 1], y2 = year(words[i + 2] || "");
    if (y1 && ["to","through","thru","until","and"].includes(next) && y2) {
      const [from, to] = [y1, y2].sort();
      setDate({ date:"custom", from:`${from}-01-01`, to:`${to}-12-31` });
      take(i, i + 3);
      if (["from","between"].includes(words[i - 1])) used[i - 1] = true;
    } else if (w === "since" && year(next || "")) {
      setDate({ date:"custom", from:`${next}-01-01`, to:dateKey(today) });
      take(i, i + 2);
    }
  });
  words.forEach((w, i) => {
    const n = Number(w);
    if (used[i] || !/^\d{1,2}$/.test(w) || n < 1) return;
    if (ORDER[words[i - 1]] !== undefined || ORDER[words[i + 1]] !== undefined || words[i - 1] === "first") { out.limit = n; used[i] = true; }
  });

  const matchAt = (i, accept = () => true) => {
    for (let len = Math.min(longest, words.length - i); len > 0; len--) {
      const meaning = free(i, i + len) && entries.get(phrase(i, i + len));
      if (meaning && accept(meaning, i, i + len)) return { meaning, start:i, end:i + len };
    }
    return null;
  };
  const found = [];
  // Phrases such as "kept vs released" are names, not head-to-head requests.
  const connector = w => STRONG.has(w) || w === "or" || w === "and" || w === "compared";
  for (let i = 0; i < words.length; i++) {
    const hit = matchAt(i, (m, start, end) => m.type === "report" && words.slice(start, end).some(connector));
    if (hit) { found.push(hit); take(hit.start, hit.end); i = hit.end - 1; }
  }

  const subjects = [];
  for (let i = 0; i < words.length; i++) {
    const hit = matchAt(i, m => m.type === "report");
    if (hit) { subjects.push(hit.meaning.id); i = hit.end - 1; }
  }
  const names = new Map();
  let groupNames = null;
  const namesFor = id => {
    groupNames ||= statsGroupNameLookup(book, {}, today);
    if (!names.has(id)) names.set(id, new Map(groupNames(id).map(name => [keyOf(name), name])));
    return names.get(id);
  };
  const subjectWord = i => entries.get(words[i])?.type === "report";
  const pairCandidates = () => {
    const subject = subjects[0], group = catalog.find(d => d.id === subject)?.group;
    const related = PAIR_ORDER.filter(id => catalog.find(d => d.id === id)?.group === group);
    return [...new Set([subject, ...related, ...PAIR_ORDER, ...catalog.map(d => d.id)].filter(id => id && !["season","probe"].includes(id)))];
  };
  const lookup = (map, key, loose) => {
    if (map.has(key)) return map.get(key);
    if (!loose) return "";
    const hits = [...map].filter(([name]) => ` ${name} `.includes(` ${key} `));
    return hits.length === 1 ? hits[0][1] : "";
  };
  function operand(map, side, loose, ci, gap) {
    if (side === "left") {
      let end = ci;
      while (end > 0 && subjectWord(end - 1) && free(end - 1, end)) end--;
      for (const stop of [...new Set([end, ci])]) for (let len = Math.min(6, stop); len > 0; len--) {
        const name = free(stop - len, stop) && lookup(map, phrase(stop - len, stop), loose);
        if (name) return { name, start:stop - len, end:ci };
      }
      return null;
    }
    const start = ci + gap;
    for (let len = Math.min(6, words.length - start); len > 0; len--) {
      const name = free(start, start + len) && lookup(map, phrase(start, start + len), loose);
      if (name) return { name, start:ci, end:start + len };
    }
    return null;
  }
  function resolvePair(ci, gap, strong) {
    const left = words[ci - 1] || "", right = words.slice(ci + gap, ci + gap + 2);
    if (right[0] === "last" && ["season","year"].includes(right[1])) {
      out.report = "season";
      take(ci, ci + gap + 2);
      const before = phrase(ci - 2, ci);
      if (before === "this season" || before === "thi season" || before === "thi year") { setDate({ date:"season" }); take(ci - 2, ci); }
      else if (year(left)) { setDate(yearScope(left)); take(ci - 1, ci); }
      return true;
    }
    if (year(left) && year(right[0] || "")) {
      take(ci - 1, ci + gap + 1);
      Object.assign(out, { report:"year", a:left, b:right[0] });
      return true;
    }
    for (const loose of [false, true]) for (const id of pairCandidates()) {
      const map = namesFor(id), l = operand(map, "left", loose, ci, gap), r = l && operand(map, "right", loose, ci, gap);
      if (l && r && l.name !== r.name) {
        Object.assign(out, { report:id, a:l.name, b:r.name });
        take(l.start, r.end);
        return true;
      }
    }
    if (!strong) return false;
    take(ci, ci + gap);
    let leftEnd = ci;
    while (leftEnd > 1 && subjectWord(leftEnd - 1)) leftEnd--;
    const [li, ri] = [leftEnd - 1, ci + gap];
    for (const id of pairCandidates()) {
      const map = namesFor(id), l = operand(map, "left", false, ci, gap), r = operand(map, "right", false, ci, gap);
      if (!l && !r) continue;
      out.report = id;
      if (l) { out.missing.push(shown(ri, ri + 1)); take(l.start, ri + 1); }
      else { out.missing.push(shown(li, li + 1)); take(li, li + 1); take(ci, r.end); }
      return true;
    }
    out.missing.push(...[shown(li, li + 1), shown(ri, ri + 1)].filter(Boolean));
    [li, ri].forEach(i => { if (i >= 0 && i < words.length) used[i] = true; });
    return true;
  }
  const comparing = words.some(w => COMPARE_CUES.has(w));
  for (let i = 1; i < words.length && !out.a && out.report !== "season"; i++) {
    if (used[i]) continue;
    const gap = words[i] === "compared" && ["to","with"].includes(words[i + 1]) ? 2 : 1;
    const strong = STRONG.has(words[i]) || gap === 2;
    if ((strong || words[i] === "or" || (words[i] === "and" && comparing)) && resolvePair(i, gap, strong) && strong) break;
  }

  for (let i = 0; i < words.length; i++) {
    if (used[i]) continue;
    const hit = matchAt(i);
    if (hit) { found.push(hit); take(hit.start, hit.end); i = hit.end - 1; continue; }
    const families = colorFamilies(raw[i]);
    if (!/^\d+$/.test(words[i]) && families.length === 1 && families[0] !== "Other") found.push({ meaning:{ type:"filter", key:"lureColor", value:families[0] }, start:i, end:i + 1 });
    else out.unknown.push(raw[i]);
    used[i] = true;
  }

  const reports = [];
  for (const { meaning, start, end } of found.sort((x, y) => x.start - y.start)) {
    if (meaning.type === "filter") {
      if (meaning.key === "method") out.method = meaning.value;
      else out.filters[meaning.key] = meaning.value;
    } else if (meaning.type === "date") setDate(meaning);
    else if (meaning.type === "order") out.ascending = meaning.ascending;
    else if (meaning.type === "metric" && !out.metric) {
      Object.assign(out, { metric:meaning.id, metricWords:shown(start, end) });
      if (meaning.ascending) out.ascending = true;
    } else if (meaning.type === "report") reports.push({ id:meaning.id, split:SPLIT_CUES.has(words[start - 1]) });
  }
  if (!out.report) {
    const lureFilter = ["lure","lureColor","lureType"].some(key => out.filters[key]);
    const primary = reports.filter(r => !r.split), splits = reports.filter(r => r.split);
    let choices = (primary.length ? primary : splits).map(r => r.id);
    if (choices.length > 1 && lureFilter) choices = choices.filter(id => id !== "lure");
    out.report = choices[0] || (out.filters.lureColor || out.filters.lureType ? "lure" : SIZE_METRICS.has(out.metric) ? "sizes" : "");
    out.split = splits.map(r => r.id).find(id => id !== out.report) || "";
  }
  return out;
}

/** Example questions built from the most common names in this logbook. */
export function statsQueryExamples(book) {
  const ranked = values => [...values.reduce((counts, v) => counts.set(v, (counts.get(v) || 0) + 1), new Map())]
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([v]) => v);
  const [first, second] = ranked((book.lures || []).flatMap(l => colorFamilies(l.color, l)).filter(f => f !== "Other")).map(f => f.toLowerCase());
  const [species] = ranked((book.trips || []).flatMap(t => (t.catches || []).map(c => text(c.species)).filter(Boolean)));
  return [
    first ? `top ${first} lures` : "top lures",
    first && second ? `${first} vs ${second} lures` : "best lure colors",
    species ? `best time of day for ${species}` : "best time of day",
    "fish per hour by month this season"
  ];
}

const sample = (m, r) => {
  const hours = m.columns.find(c => c.id === "hours")?.label.toLowerCase();
  return [Number.isFinite(r.values.hours) && hours ? `${formatStat(r.values.hours)} ${hours}` : "", `${r.values.trips} ${r.values.trips === 1 ? "trip" : "trips"}`].filter(Boolean).join(", ");
};

/** One plain-language sentence summarizing the visible comparison. */
export function describeStatsAnswer(m, { a = "", b = "", ascending = false, count = 3, rows = m.rows } = {}) {
  const column = m.columns.find(c => c.id === m.metric);
  if (!m.compareOptions?.length || !m.rows.length || !column) return "No matching records. Try a wider date range or fewer filters.";
  const name = r => r.secondary ? `${r.name} (${r.secondary})` : r.name;
  const value = r => formatStat(r.values[m.metric], column.label);
  if (a && b && !m.split) {
    const [x, y] = [a, b].map(n => m.rows.find(r => r.name === n));
    const part = (n, r) => r ? `${n} ${value(r)} (${sample(m, r)})` : `${n} has no records here`;
    const [vx, vy] = [x, y].map(r => r?.values[m.metric]);
    const verdict = !Number.isFinite(vx) || !Number.isFinite(vy) ? "" : vx === vy ? " They are even." : ` ${vx > vy ? a : b} is higher.`;
    return `${column.label}: ${part(a, x)} vs ${part(b, y)}.${verdict}`;
  }
  const ranked = rows.filter(r => Number.isFinite(r.values[m.metric]))
    .sort((x, y) => (ascending ? x.values[m.metric] - y.values[m.metric] : y.values[m.metric] - x.values[m.metric]) || x.name.localeCompare(y.name));
  if (!ranked.length) return `No group has a recorded ${column.label} value in this scope.`;
  const top = ranked.slice(0, count).map((r, i) => `${i + 1}. ${name(r)} ${value(r)} (${sample(m, r)})`);
  return `${ascending ? "Lowest" : "Highest"} ${column.label} of ${ranked.length} ${ranked.length === 1 ? "group" : "groups"}: ${top.join("; ")}.`;
}
