import test from "node:test";
import assert from "node:assert/strict";
import { buildStats, statsFilterOptions, statsGroupNameLookup } from "../static/js/stats-workbench-model.js";
import { describeStatsAnswer, describeStatsTotals, parseStatsQuery, statsExtremeRow } from "../static/js/stats-query.js";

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

test("answers rank only measured groups and name the leader of a head-to-head", () => {
  const ranked = buildStats(book, {}, { report:"lure", metric:"fish" }, today);
  assert.match(describeStatsAnswer(ranked), /^Highest Landed of 4 groups: 1\. Green Spoon 4 \(8 line-hours, 2 trips\)/);
  assert.match(describeStatsAnswer(ranked, { ascending:true, count:1 }), /^Lowest Landed of 4 groups: 1\. Firetiger Stick 1 \(8 line-hours, 2 trips\)\.$/);
  const pair = buildStats(book, {}, { report:"lureColorFamily", metric:"fish", a:"Green", b:"Red" }, today);
  assert.match(describeStatsAnswer(pair, { a:"Green", b:"Red" }), /^Landed: Green 5 .* vs Red 1 .*\. Green is higher\.$/);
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
  assert.equal(describeStatsAnswer(temps, { focus:"45–50 °F", lead:"coldest water" }),
    "Coldest water: 45–50 °F. Landed for 45–50 °F: 2 (4 fishing hours, 1 trip). Ranks 2 of 3; 50–55 °F leads with 3.");
  assert.match(describeStatsTotals(buildStats(sized, {}, {}, today), "hours", { tripLength:1 }), /^Longest trip: 2025-08-01 at Lake Erie, 6 fishing hours with 2 fish\. /);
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
  assert.match(describeStatsTotals(buildStats(sized, { date:"season" }, {}, today), "fish"), /^5 fish landed and 0 lost across 2 trips \(8 fishing hours\)\. Longest fish: 31 in\./);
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
