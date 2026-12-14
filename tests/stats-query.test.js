import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildCatchList, buildStats, statsFilterOptions, statsGroupNameLookup } from "../static/js/stats-workbench-model.js";
import { describeStatsAnswer, describeStatsCatchList, parseStatsQuery, statsExtremeRow, statsQueryExamples, statsTotalAnswer } from "../static/js/stats-query.js";

const today = new Date(2026, 6, 15);
const lures = [
  { id:"g", name:"Green Spoon", color:"Green Glow", type:"Spoon" }, { id:"r", name:"Red Devil", color:"Red", type:"Spoon" },
  { id:"f", name:"Firetiger Stick", color:"Firetiger", type:"Crankbait" }, { id:"w", name:"White Fly", color:"White", type:"Fly" }
];
const line = (id, lureId) => ({ id, lureId, startTime:"06:00", endTime:"10:00" });
const fish = (setupLineId, species = "Chinook Salmon") => ({ setupLineId, species, time:"07:00" });
const trip = (id, patch = {}) => ({ id, date:"2026-07-01", location:"Lake Ontario", launch:"Port Credit", method:"Trolling", targetSpecies:"Chinook Salmon", hours:4, catches:[], lostFish:[], gearUsed:[], ...patch });
const book = { lures, species:["Chinook Salmon", "Coho Salmon"], trips:[
  trip("1", { gearUsed:[line("g1","g"), line("r1","r")], catches:[fish("g1"), fish("g1","Coho Salmon"), fish("r1","Coho Salmon")] }),
  trip("2", { date:"2025-08-01", location:"Lake Erie", launch:"Port Dover", gearUsed:[line("f2","f"), line("w2","w")], catches:[fish("f2"), fish("w2")] }),
  trip("3", { date:"2026-06-01", gearUsed:[line("g3","g"), line("f3","f")], catches:[fish("g3"), fish("g3")] })
]};
const parse = q => parseStatsQuery(q, book, today);
// The same trips with sizes, surface temperatures and one longer trip.
const sized = { ...book, trips:book.trips.map((t, i) => ({ ...t, waterTemp:["52", "68", "48"][i], hours:i === 1 ? 6 : 4,
  gearUsed:t.gearUsed.map(l => i === 1 ? { ...l, endTime:"12:00" } : l),
  catches:t.catches.map((c, j) => ({ ...c, length:String(20 + i * 5 + j), weight:String(3 + j) })) })) };
const ask = q => parseStatsQuery(q, sized, today);
const pick = (q, keys) => keys.map(k => q[k]);

test("lure color and type filters keep only matching lure lines, including multicolor families", () => {
  assert.deepEqual(statsFilterOptions(book).lureColor, ["Chartreuse", "Glow", "Green", "Orange", "Red", "White"]);
  const green = buildStats(book, { lureColor:"Green" }, { report:"lure", metric:"fish" }, today);
  assert.deepEqual(green.rows.map(r => r.name).sort(), ["Firetiger Stick", "Green Spoon"]);
  const spoons = buildStats(book, { lureType:"Spoon" }, { report:"lure", metric:"fish" }, today);
  assert.deepEqual(spoons.rows.map(r => [r.name, r.values.fish]).sort(), [["Green Spoon", 4], ["Red Devil", 1]]);
  const groups = statsGroupNameLookup(book, { location:"Lake Erie" }, today);
  assert.deepEqual(groups("lure").sort(), ["Firetiger Stick", "White Fly"]);
  assert.deepEqual(groups("season"), []);
});

test("typed questions become filters, reports, head-to-heads, order and limits", () => {
  assert.deepEqual([parse("top green fishing lures").report, parse("top green fishing lures").filters], ["lure", { lureColor:"Green" }]);
  assert.deepEqual(["report","a","b"].map(k => parse("green vs red lures comparison")[k]), ["lureColorFamily", "Green", "Red"]);
  assert.deepEqual(["report","a","b"].map(k => parse("Lake Ontario versus lake erie")[k]), ["location", "Lake Ontario", "Lake Erie"]);
  assert.deepEqual(["report","a","b"].map(k => parse("chinook vs coho")[k]), ["species", "Chinook Salmon", "Coho Salmon"]);
  assert.deepEqual(["report","ascending","limit"].map(k => parse("worst 5 lures")[k]), ["lure", true, 5]);
  const monthly = parse("fish per hour by month this season");
  assert.deepEqual([monthly.report, monthly.metric, monthly.date], ["month", "fishPerHour", "season"]);
  assert.deepEqual(["report","split","filters"].map(k => parse("lure colours by month in July")[k]), ["lureColor", "month", { month:"July" }]);
  assert.deepEqual(["date","from","to"].map(k => parse("top lures 2024 to 2025")[k]), ["custom", "2024-01-01", "2025-12-31"]);
  assert.deepEqual(["report","a","b","date"].map(k => parse("2025 vs 2026")[k]), ["year", "2025", "2026", ""]);
  assert.equal(parse("this season vs last season").report, "season");
});

test("unmatched words are reported instead of silently changing the question", () => {
  const q = parse("blue vs zebra lures");
  assert.deepEqual([q.report, q.a, q.missing, q.filters], ["lure", "", ["blue", "zebra"], {}]);
  assert.deepEqual(parse("xyzzy lures").unknown, ["xyzzy"]);
  assert.equal(parse("kept vs released").report, "outcome");
});

test("answer headers give the group count or verdict without repeating the ranking", () => {
  const ranked = buildStats(book, {}, { report:"lure", metric:"fish" }, today);
  assert.equal(describeStatsAnswer(ranked), "4 results");
  const pair = buildStats(book, {}, { report:"lureColorFamily", metric:"fish", a:"Green", b:"Red" }, today);
  assert.equal(describeStatsAnswer(pair, { a:"Green", b:"Red" }), "Green is higher");
  assert.equal(describeStatsAnswer(ranked, { a:"Red Devil", b:"White Fly" }), "Tied");
});

test("question shortcuts adapt to measured fish, depth and water conditions", () => {
  const examples = statsQueryExamples({ ...book, trips:[{ ...book.trips[0], waterClarity:"Clear" }] });
  assert.ok(examples.includes("lure colors by clarity"));
  assert.ok(!examples.includes("my 5 biggest fish"));
  const deep = { ...sized, trips:[{ ...sized.trips[0], catches:[{...sized.trips[0].catches[0], depthDown:"20"}] }] };
  const prompts = statsQueryExamples(deep).map(q => parseStatsQuery(q,deep,today));
  assert.ok(prompts.some(q => q.report === "depthDown" && q.filters.species === "Chinook Salmon"));
  assert.ok(prompts.some(q => q.list && q.metric === "maxLength"));
  for (const q of prompts) assert.deepEqual([...q.unknown, ...q.notes, ...q.missing], []);
});

test("size, superlative and trip-length words pick the matching measure or band", () => {
  assert.deepEqual(pick(ask("biggest chinook"), ["report", "metric", "filters"]), ["sizes", "maxLength", { species:"Chinook Salmon" }]);
  assert.equal(ask("heaviest fish in pounds").metric, "maxWeight");
  assert.deepEqual(pick(ask("smallest coho"), ["metric", "ascending"]), ["minLength", true]);
  assert.deepEqual(pick(ask("biggst coho"), ["metric", "corrections"]), ["maxLength", [{ from:"biggst", to:"biggest" }]]);
  assert.deepEqual(pick(ask("coldest water"), ["report", "extreme", "metric"]), ["waterTemp", -1, "fish"]);
  assert.deepEqual(pick(ask("deepest fish"), ["report", "extreme"]), ["depthDown", 1]);
  assert.deepEqual(pick(ask("highest pressure"), ["report", "extreme", "ascending"]), ["pressure", 1, false]);
  assert.deepEqual(pick(ask("deepest lure"), ["report", "extreme"]), ["lure", 0]);
  assert.equal(ask("deepest lure").notes.length, 1);
  assert.deepEqual(pick(ask("longest trip"), ["total", "tripLength", "metric"]), [true, 1, "hours"]);

  const temps = buildStats(sized, {}, { report:"waterTemp", metric:"fish" }, today);
  assert.deepEqual([-1, 1].map(dir => statsExtremeRow(temps, dir)), ["45–50 °F", "65–70 °F"]);
  const ranked = [...temps.rows].sort((x,y) => y.values.fish - x.values.fish);
  assert.equal(describeStatsAnswer(temps, { ranked, focus:"45–50 °F", lead:"coldest water" }), "Coldest water: 45–50 °F · Rank 2 of 3");
  assert.equal(statsTotalAnswer(buildStats(sized, {}, {}, today), "hours", { tripLength:1 }).trip.id, "2");
  assert.equal(buildStats(sized, {}, { report:"lure", metric:"maxLength" }, today).rows.find(r => r.name === "Green Spoon").values.maxLength, 31);
});

test("values, totals, dates and numbers reach every category", () => {
  assert.deepEqual(pick(ask("best lure in the morning"), ["report", "split", "splitValue"]), ["lure", "timeOfDay", "Morning"]);
  assert.deepEqual(pick(ask("how many fish this year"), ["total", "metric", "date"]), [true, "fish", "season"]);
  assert.deepEqual(pick(ask("summer 2025"), ["total", "from", "to"]), [true, "2025-06-01", "2025-08-31"]);
  assert.deepEqual(pick(ask("last 2 weeks"), ["date", "from", "to"]), ["custom", "2026-07-02", "2026-07-15"]);
  assert.equal(ask("top ten lures").limit, 10);
  assert.equal(ask("lures with at least 2 trips").minTrips, 2);
  assert.deepEqual(pick(ask("fish over 30 inches"), ["metric", "threshold"]), ["over", 30]);
  assert.deepEqual(pick(ask("is green better than red"), ["report", "a", "b"]), ["lureColorFamily", "Green", "Red"]);
  assert.deepEqual(pick(ask("green vs red lures"), ["report", "a", "b", "split"]), ["lureColorFamily", "Green", "Red", ""]);
  assert.deepEqual(pick(ask("species and lure"), ["report", "split"]), ["species", "lure"]);
  assert.deepEqual(pick(ask("night vs day"), ["report", "a", "b"]), ["sunWindow", "Night", "Daylight"]);
  assert.deepEqual(pick(ask("water temp 50"), ["report", "focus"]), ["waterTemp", "50–55 °F"]);
  assert.equal(ask("what percentage of fish were lost").metric, "landingPercentage");
  const totals = statsTotalAnswer(buildStats(sized, { date:"season" }, {}, today), "fish");
  assert.deepEqual(totals.metrics.map(m => m.value), ["5","0","2","8"]);
  assert.equal(totals.trip.id, "1");
  const follow = question => parseStatsQuery(question, sized, today, ask("how many fish this year"));
  assert.deepEqual(pick(follow("what about average length"), ["total","report","metric","date"]), [false,"sizes","meanLength","season"]);
  assert.deepEqual(pick(follow("now by month"), ["total","report","metric","date"]), [false,"month","fish","season"]);
  assert.deepEqual(pick(follow("what about 9am"), ["report","focus","date"]), ["hour","09:00","season"]);
});

test("exclusions, several values, three-way comparisons and maximums narrow the answer", () => {
  const rows = (q, opts = {}) => buildStats(sized, { where:q.where }, { report:"lure", metric:"fish", ...opts }, today).rows.map(r => [r.name, r.values.fish]).sort();
  const except = ask("lures except red");
  assert.deepEqual(except.where, [{ report:"lureColorFamily", op:"out", values:["Red"], text:"Lure color: not Red" }]);
  assert.deepEqual(rows(except), [["Firetiger Stick", 1], ["Green Spoon", 4], ["White Fly", 1]]);
  assert.deepEqual(pick(ask("best lure not on lake erie").where[0], ["report", "op", "values"]), ["location", "out", ["Lake Erie"]]);
  // A longer name that starts with a negation is still a name, and windows that can't be left out are skipped with a warning.
  assert.deepEqual(pick(ask("best lure not in the morning"), ["split", "where", "notes"]), ["", [], ["“not in the morning” can’t be left out, so it was skipped."]]);
  assert.deepEqual(pick(ask("chinook and coho"), ["total", "filters"]), [true, {}]);
  assert.deepEqual(ask("chinook and coho").where[0].values, ["Chinook Salmon", "Coho Salmon"]);
  assert.deepEqual(pick(ask("red vs green vs white lures"), ["report", "a", "only"]), ["lureColorFamily", "", ["Red", "Green", "White"]]);
  assert.deepEqual(pick(ask("lures with fewer than 2 trips"), ["report", "maxTrips"]), ["lure", 1]);
  assert.deepEqual(pick(ask("lures with 2 to 5 trips"), ["minTrips", "maxTrips"]), [2, 5]);
  assert.deepEqual(rows(ask(""), { maxTrips:1 }), [["Red Devil", 1], ["White Fly", 1]]);
});

test("size cutoffs, reading ranges, exact dates and weekdays become settings", () => {
  assert.deepEqual(pick(ask("fish under 22 inches"), ["metric", "under"]), ["under", 22]);
  assert.deepEqual(pick(ask("fish not over 22 inches"), ["metric", "under"]), ["under", 22]);
  assert.deepEqual(pick(ask("fish over 4 lb"), ["metric", "overWeight"]), ["overWeight", 4]);
  assert.deepEqual(pick(ask("fish over 8 oz"), ["overWeight"]), [0.5]);
  assert.deepEqual(pick(ask("1/2 oz lures"), ["overWeight", "notes"]), [0, ["“1/2 oz” reads like a tackle weight; add “over” or “under” to set a fish weight cutoff."]]);
  const sizes = (metric, opts) => buildStats(sized, {}, { report:"sizes", metric, ...opts }, today).rows.map(r => [r.name, r.values[metric]]);
  assert.deepEqual(sizes("under", { under:22 }), [["Coho Salmon", 50], ["Chinook Salmon", 20]]);
  assert.deepEqual(sizes("overWeight", { overWeight:4 }), [["Coho Salmon", 100], ["Chinook Salmon", 40]]);
  const range = ask("how many fish between 21 and 26 inches");
  assert.deepEqual(range.where.map(w => [w.op, w.value]), [[">=", 21], ["<=", 26]]);
  assert.equal(buildStats(sized, { where:range.where }, {}, today).totals.fish, 4);
  assert.deepEqual(ask("best lure deeper than 40 ft").where.map(w => [w.report, w.op, w.value]), [["depthDown", ">", 40]]);
  assert.deepEqual(ask("best lure in water warmer than 50").where.map(w => [w.report, w.op, w.value]), [["waterTemp", ">", 50]]);
  assert.equal(ask("best lure windier than 10 mph").where[0].report, "windSpeed");
  assert.deepEqual(pick(ask("fish on June 12 2025"), ["date", "from", "to"]), ["custom", "2025-06-12", "2025-06-12"]);
  assert.deepEqual(pick(ask("fish June 1-15"), ["from", "to"]), ["2026-06-01", "2026-06-15"]);
  assert.deepEqual(pick(ask("fish last saturday"), ["from", "to"]), ["2026-07-11", "2026-07-11"]);
  assert.deepEqual(pick(ask("best lure on saturdays"), ["split", "splitValue"]), ["weekday", "Saturday"]);
  assert.deepEqual(pick(ask("best day of the week"), ["report"]), ["weekday"]);
  assert.deepEqual(pick(ask("weekend vs weekday"), ["report", "a", "b"]), ["weekPart", "Weekend", "Weekday"]);
});

test("single-fish lists and follow-up questions", () => {
  assert.deepEqual(pick(ask("my 5 biggest fish"), ["list", "metric", "limit", "report"]), [true, "maxLength", 5, ""]);
  const every = ask("list every fish over 25 inches");
  assert.deepEqual(pick(every, ["list", "threshold"]), [true, 0]);
  const list = buildCatchList(sized, { where:every.where }, { metric:"maxLength" }, today);
  assert.deepEqual(list.fish.map(f => [f.length, f.tripId, f.lure]), [[31, "3", "Green Spoon"], [30, "3", "Green Spoon"], [26, "2", "White Fly"]]);
  assert.equal(describeStatsCatchList(list, { limit:2, metric:"maxLength" }), "3 catches, showing 2 · longest first");

  const prev = ask("best lure for chinook this year");
  const follow = text => parseStatsQuery(text, sized, today, prev);
  assert.deepEqual(pick(follow("what about coho"), ["report", "filters", "date", "followUp"]), ["lure", { species:"Coho Salmon" }, "season", true]);
  assert.deepEqual(pick(follow("now by month"), ["report", "split", "filters"]), ["lure", "month", { species:"Chinook Salmon" }]);
  assert.deepEqual(pick(follow("same for last year"), ["report", "filters", "date"]), ["lure", { species:"Chinook Salmon" }, "2025"]);
  // A question that doesn't lead with a follow-up word starts over.
  assert.deepEqual(pick(follow("best waterbody"), ["report", "filters", "date", "followUp"]), ["location", {}, "", false]);
});

test("chart words choose how the answer is drawn and can redraw the answer that is showing", () => {
  assert.deepEqual(pick(ask("pie chart of species"), ["report", "chart"]), ["species", "pie"]);
  assert.deepEqual(pick(ask("pie chart of chinook"), ["report", "chart", "filters"]), ["lure", "pie", { species:"Chinook Salmon" }]);
  assert.deepEqual(pick(ask("graph fish per hour"), ["report", "metric", "chart", "total"]), ["month", "fishPerHour", "auto", false]);
  assert.deepEqual(pick(ask("line graph of fish by year"), ["report", "chart"]), ["year", "line"]);
  assert.deepEqual(pick(ask("bar chart of top lures"), ["report", "chart"]), ["lure", "bar"]);
  assert.deepEqual(pick(ask("histogram of weight"), ["report", "metric", "chart"]), ["fishWeightBand", "fish", "histogram"]);
  assert.deepEqual(pick(ask("size distribution"), ["report", "chart"]), ["fishLengthBand", "histogram"]);
  assert.match(describeStatsAnswer(buildStats(book, {}, { report:"fishLengthBand", metric:"fish" }, today)), /^No landed fish here have a length logged/);
  assert.deepEqual(pick(ask("size by species chart"), ["report", "chart"]), ["sizes", "auto"]);
  // A logbook name that starts with a chart word is still that name.
  const chartSpoon = { ...book, lures:[...lures, { id:"c", name:"Chart Spoon", color:"Chartreuse", type:"Spoon" }],
    trips:[...book.trips, trip("4", { gearUsed:[line("c4","c")], catches:[fish("c4")] })] };
  assert.deepEqual(pick(parseStatsQuery("chart spoon vs green spoon", chartSpoon, today), ["a", "b", "chart"]), ["Chart Spoon", "Green Spoon", ""]);

  const prev = ask("top lures");
  const follow = text => parseStatsQuery(text, sized, today, prev);
  assert.deepEqual(pick(follow("as a pie chart"), ["report", "chart", "followUp"]), ["lure", "pie", true]);
  assert.deepEqual(pick(follow("graph it by month"), ["report", "split", "chart"]), ["lure", "month", "auto"]);
  assert.deepEqual(pick(parseStatsQuery("now by month", sized, today, follow("as a line chart")), ["report", "split", "chart"]), ["lure", "month", "line"]);
  assert.deepEqual(pick(follow("pie chart of species"), ["report", "followUp"]), ["species", false]);
  // A total or a list can't be drawn, so charting it breaks the same fish down.
  const total = ask("how many fish this year");
  assert.deepEqual(pick(parseStatsQuery("graph that by month", sized, today, total), ["report", "split", "total", "date"]), ["month", "", false, "season"]);
  assert.deepEqual(pick(parseStatsQuery("show it as a pie chart", sized, today, total), ["report", "chart", "total"]), ["species", "pie", false]);
});

test("every sample question in the in-app guide is read without skipped or corrected words", () => {
  const guide = readFileSync(new URL("../templates/partials/views/stats-ask-guide.html", import.meta.url), "utf8");
  const samples = [...guide.matchAll(/data-work-ask="([^"]+)"/g)].map(m => m[1]);
  assert.ok(samples.length >= 30);
  const mixed = { ...sized, trips:sized.trips.map((t, i) => i === 1 ? { ...t, method:"Casting" } : t) };
  for (const sample of samples) {
    const q = parseStatsQuery(sample, mixed, today);
    assert.deepEqual(pick(q, ["unknown", "missing", "notes", "corrections"]), [[], [], [], []], sample);
    assert.ok(q.report || q.total || q.list, sample);
  }
});

test("tackle sizes, rig weights and dipsey settings work by name, superlative and head-to-head", () => {
  const tackle = { lures:[{ id:"j", name:"Grub", type:"Jig", weight:"1/2 oz" }, { id:"s", name:"Small Bead", type:"Bead", beadSize:"8mm" }, { id:"b", name:"Big Bead", type:"Bead", beadSize:"12mm" }, ...lures],
    trips:[trip("drift", { method:"Drifting", gearUsed:[line("s1","s"), line("b1","b"), { ...line("j1","j"), rigging:"Jighead", riggingDetails:"1/8 oz" }, { ...line("j2","j"), rigging:"Texas", riggingDetails:"1/4oz bullet" }],
      catches:[fish("s1"), fish("b1"), fish("b1"), fish("j1"), fish("j2")] }),
    trip("troll", { gearUsed:[line("g1","g")], catches:[{ ...fish("g1"), dipseySetting:"3" }, { ...fish("g1"), dipseySetting:"2.5" }] })] };
  const q = text => parseStatsQuery(text, tackle, today);
  assert.deepEqual(pick(q("jig weight"), ["report", "filters"]), ["lureTypeWeight", { lureType:"Jig" }]);
  assert.deepEqual(pick(q("biggest bead"), ["report", "extreme"]), ["lureBeadSize", 1]);
  assert.deepEqual(pick(q("8mm vs 12mm beads"), ["report", "a", "b", "threshold"]), ["lureBeadSize", "8mm", "12mm", 0]);
  assert.deepEqual(pick(q("1/8 oz vs 1/4 oz"), ["report", "a", "b"]), ["riggingWeight", "1/8 oz Jighead", "1/4 oz Texas"]);
  assert.deepEqual(pick(q("jighead vs texas"), ["report", "a", "b"]), ["rigging", "Jighead", "Texas"]);
  assert.deepEqual(pick(q("3 vs 2.5 dipsey dial"), ["report", "a", "b"]), ["dipseySetting", "3", "2.5"]);
  const rigs = buildStats(tackle, {}, { report:"riggingWeight", metric:"fish" }, today);
  assert.deepEqual([1, -1].map(dir => statsExtremeRow(rigs, dir)), ["1/4 oz Texas", "1/8 oz Jighead"]);
});
