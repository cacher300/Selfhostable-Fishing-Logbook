import test from "node:test";
import assert from "node:assert/strict";
import { buildStats, statsFilterOptions, statsGroupNameLookup } from "../static/js/stats-workbench-model.js";
import { describeStatsAnswer, parseStatsQuery } from "../static/js/stats-query.js";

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
