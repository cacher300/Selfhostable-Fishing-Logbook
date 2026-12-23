import test from "node:test";
import assert from "node:assert/strict";
import { basicOverviewStats, basicPatternStats, basicSizeStats, basicStatsTables, basicTrendCharts, buildBasicStats, buildStats, comparisonCount, comparisonRows, comparisonTable, filterLabels, formatStat, nextTableSort, overviewStats, piePlot, reportForMethod, statsDateOptions, statsFilterOptions, statsLureSubtypeTypes, trendLines, trendPlot, tripHours } from "../static/js/stats-workbench-model.js";
import { hourLabel, monthName, shortDate, weekdayName } from "../static/js/stats-calendar.js";
import { catalog } from "../static/js/stats-dimensions.js";

const today = new Date(2026, 6, 15);
const trip = (id, patch = {}) => ({id, date:"2026-07-01", location:"Lake", method:"Trolling", targetSpecies:"Walleye", catches:[], lostFish:[], gearUsed:[], ...patch});
const book = (...trips) => ({trips, lures:[{id:"a",name:"Spoon A",color:"Blue"},{id:"b",name:"Spoon B",color:"Gold"}]});
const line = (id,lureId,startTime,endTime,extra = {}) => ({id,lureId,startTime,endTime,...extra});
const run = (b, report, opts = {}, scope = {}) => buildStats(b,scope,{report,...opts},today);
const group = (m,name) => m.rows.find(r => r.name === name).values;

test("valid equal clocks override saved hours, invalid clocks retain historical net hours", () => {
  const saved = { launchTime: "08:00", linesPulledTime: "08:00", hours: 5, idleHours: 1 };
  assert.equal(tripHours(saved), 0);
  assert.equal(tripHours({ ...saved, launchTime: "25:00" }), 5);
  assert.equal(tripHours({ ...saved, launchTime: "07:00", idleHours: -2 }), 1);
  assert.equal(tripHours({ hours: -2 }), 0);
});

test("timed precipitation compares full windows, not the selected Mobile launch reading", () => {
  const window = { launchTime: "22:30", linesPulledTime: "00:30", catches: [{}] };
  const time = ["2026-07-01T22:00", "2026-07-01T23:00", "2026-07-02T00:00"];
  const data = book(
    trip("desktop", { ...window, weatherData: { tripWindow: { precipitationIn: 1 } } }),
    trip("mobile", { ...window, weatherData: { current: { precipitation: 0 }, hourly: { time, precipitation: [80, 10, 15.4] } } }),
    trip("partial", { ...window, weatherData: { current: { precipitation: 0 }, hourly: { time, precipitation: [0, 0, null] } } })
  );
  assert.deepEqual(run(data, "precipitation").rows.map(row => row.values.fish), [2]);
});

test("both snapshot formats group together in trip and bite condition reports", () => {
  const current = { wind_speed_10m: 16.09344, wind_direction_10m: 90, cloud_cover: 0, surface_pressure: 1012, precipitation: 0 };
  const window = { windSpeedMph: 10, windDirectionDegrees: 90, cloudCoverPercent: 0, pressureHpa: 1012, precipitationIn: 0 };
  const data = book(
    trip("desktop", { weatherData: { tripWindow: window, marine: { waveHeightM: 1 }, sunMoon: { phase: "Full", illuminationPercent: 98 } }, catches: [{ weatherData: { hourly: window } }] }),
    trip("mobile", { weatherData: { current, marine: { current: { wave_height: 1 } }, sunMoon: { results: { moon_phase: "Full", moon_illumination: 98 } } }, catches: [{ quantity: 2, weatherData: { current } }] }),
    trip("empty", { weatherData: { current: { wind_speed_10m: null, precipitation: null } }, catches: [{}] })
  );
  for (const report of ["windSpeed", "windDirection", "cloudCover", "pressure", "precipitation", "waveHeight", "biteWeather", "moonPhase", "moonIllumination"]) {
    assert.deepEqual(run(data, report).rows.map(row => row.values.fish), [3], report);
  }
});

test("custom stats cover every field placement, count each answer once and preserve filtered fish quantities", () => {
  const record = (id, extra = {}) => ({id, customFieldValues:{[id]:{label:"Same name",value:"Yes"}}, ...extra});
  const fish = record("fish",{setupLineId:"setup",species:"Walleye",quantity:3,personId:"people",spotId:"spots",driftId:"drifts"});
  const setup = record("setup",{comboId:"rodReelCombos",lureId:"lures",flasherId:"flashers",hasCheater:true,
    experimentAssignments:[{experimentId:"experiments",variantId:"variants"}]});
  const data = book(trip("trip",record("trip",{gearUsed:[setup],catches:[fish],lostFish:[{...fish,possibleSpecies:"Perch",quantity:2}],
    locationId:"locations",launchId:"launches",expeditionId:"expeditions"})),trip("open",{liveStatus:"active",catches:[fish]}));
  for (const scope of ["people","rods","lures","flashers","spots","drifts","expeditions"]) data[scope] = [record(scope)];
  data.rodReelCombos = [record("rodReelCombos",{rodId:"rods",reelId:"reels"})];
  data.locations = [record("locations",{launches:[record("launches")]})];
  data.reels = [record("reels",{lineHistory:[record("lineHistory")]})];
  data.experiments = [record("experiments",{variants:[record("variants")]})];
  data.settings = {customFields:{},recordFields:{},privatePhotoLocations:[record("homeLocations")],savedSetups:[record("savedSetups")],
    trollingSpreads:[record("trollingSpreads")],checklists:[record("checklists",{items:[record("checklistItems")]})]};
  const standalone = ["lineHistory","homeLocations","savedSetups","trollingSpreads","checklists","checklistItems"];
  const scopes = ["trip","setup","fish","lures","flashers","rods","reels","rodReelCombos","locations","launches","spots","drifts","people","expeditions","experiments","variants",...standalone];
  for (const scope of scopes) data.settings[["trip","fish","setup"].includes(scope) ? "customFields" : "recordFields"][scope] = {scope,kind:"choice",label:"Same name"};
  const model = buildBasicStats(data,{species:"Walleye"},today);
  for (const scope of scopes) {
    const stats = model.customField(scope);
    assert.deepEqual(stats.rows,[{value:"Yes", answers:1, landed:standalone.includes(scope) ? 0 : 3, missed:0}],scope);
    assert.equal(stats.standalone,standalone.includes(scope),scope);
  }
  assert.deepEqual(buildBasicStats(data,{},today).customField("fish").rows,[{value:"Yes",answers:2,landed:3,missed:2}]);
});

test("numeric custom stats retain zero, merge equivalent values and omit blanks and invalid data", () => {
  const data = book(trip("trip",{catches:["0","3","3.0"," ","bad"].map(value => ({customFieldValues:{depth:{value}}}))}));
  data.settings = {customFields:{depth:{scope:"fish",kind:"number"}}};
  const stats = buildBasicStats(data,{},today).customField("depth");
  assert.deepEqual(stats.summary,{min:0,max:3,average:"2"});
  assert.deepEqual(stats.rows.map(row => [row.value,row.answers]),[["0",1],["3",2]]);
});

test("Stats distinguishes zero counts from missing measurements without dash placeholders", () => {
  const model = buildBasicStats(book(trip("untimed",{catches:[{species:"Walleye"}]})),{},today);
  const overview = basicOverviewStats(model);
  assert.equal(overview.find(stat => stat.label === "Lost fish").value,"0");
  assert.equal(overview.find(stat => stat.label === "Fish / hour").value,"None");
  assert.ok(basicSizeStats(model).every(stat => stat.value === "None"));
  assert.deepEqual(basicSizeStats(model,true),[]);
  assert.equal(basicPatternStats(model).find(stat => stat.label === "Peak bite hour").value,"None");
  assert.ok(!basicPatternStats(model,true).some(stat => stat.label === "Peak bite hour"));
  assert.equal(model.timeline[0].values.fishPerHour,null);
});

test("Basic Stats compares classified waterbody trips within scope without changing overall totals", () => {
  const logbook = book(
    trip("river", { locationId: "river", location: "Lake", hours: 2, catches: [{ quantity: 6 }] }),
    trip("lake", { location: " lake ", hours: 2, catches: [{ quantity: 4 }], lostFish: [{ quantity: 9 }] }),
    trip("pond", { locationId: "pond", hours: 1 }),
    trip("unspecified", { locationId: "legacy", location: "Old waterbody", catches: [{ quantity: 5 }] }),
    trip("active", { locationId: "river", liveStatus: "active", catches: [{ quantity: 99 }] })
  );
  logbook.locations = [
    { id: "lake", name: "Lake", waterbodyType: "lake" },
    { id: "river", name: "River", waterbodyType: "river" },
    { id: "pond", name: "Pond", waterbodyType: "pond" },
    { id: "legacy", name: "Old waterbody" }
  ];
  const model = buildBasicStats(logbook, {}, today);
  assert.equal(model.totals.fish, 15);
  const table = basicStatsTables(model, true).find(item => item.id === "waterbodyType");
  assert.deepEqual(table.rows.map(row => [row.name, ...row.values]), [
    ["River", "6", "1", "3"], ["Lake", "4", "1", "2"], ["Pond", "0", "1", "0"]
  ]);
  const filtered = basicStatsTables(buildBasicStats(logbook, { location: "Old waterbody" }, today));
  assert.equal(filtered.some(item => item.id === "waterbodyType"), false);
});

test("Stats treats river and explicit absence as None, and separates manual depth from unavailable data", () => {
  const profile = [{ depthFeet: 40, temperature: "70" }, { depthFeet: 60, temperature: "45" }];
  const logbook = book(
    trip("river", { locationId: "river", structure: "20–40", thermoclineDepth: "9", probeTemperatureProfile: profile, catches: [{ depthDown: "1" }] }),
    trip("absent", { thermoclineStatus: "none", probeTemperatureProfile: profile, catches: [{}] }),
    trip("unknown", { catches: [{ depthDown: "1" }] }),
    trip("manual", { thermoclineDepth: "20", thermoclineStatus: "none", probeTemperatureProfile: profile, catches: [{ depthDown: "24" }] }),
    trip("estimated", { probeTemperatureProfile: profile, catches: [{ depthDown: "20" }] })
  );
  logbook.locations = [{ id: "river", name: "River", waterbodyType: "river" }];
  logbook.settings = { units: { depth: "m" } };
  const record = run(logbook, "thermoclineDepth");
  assert.deepEqual(record.rows.find(row => row.name === "None").tripIds.sort(), ["absent", "river"]);
  assert.deepEqual(record.rows.find(row => row.name === "18–21 m").tripIds, ["manual"]);
  const position = run(logbook, "thermocline");
  assert.deepEqual(position.rows.find(row => row.name === "None").tripIds.sort(), ["absent", "river"]);
  assert.deepEqual(position.rows.find(row => row.name === "Below").tripIds.sort(), ["estimated", "manual"]);
  assert.equal(run(logbook, "tripFow").rows.length, 0);
});

test("leader strength compares linked landed and lost fish over timed rod deployments", () => {
  const logbook = book(trip("night", {
    launchTime: "22:00", linesPulledTime: "02:00",
    gearUsed: [
      line("first", "a", "22:00", "00:00", { rodId: "rod", leaderStrengthLb: "06.0", hasCheater: true, cheaterLureId: "b" }),
      line("second", "a", "00:00", "02:00", { rodId: "rod", leaderStrengthLb: "8.5" }),
      line("quiet", "b", "00:00", "01:00", { leaderStrengthLb: "6" }),
      line("untimed", "a", "", "", { lureMinutes: 60, leaderStrengthLb: "12" }),
      line("old", "a", "00:00", "02:00")
    ],
    catches: [
      { setupLineId: "first", setupLineTarget: "cheater", time: "23:30", quantity: 3 },
      { setupLineId: "untimed", quantity: 2 },
      { rodId: "rod", time: "00:30", quantity: 10 },
      { setupLineId: "old", quantity: 5 }
    ],
    lostFish: [{ setupLineId: "second", time: "00:30", quantity: 2 }]
  }));
  logbook.settings = { units: { fishWeight: "kg" } };
  const report = run(logbook, "leaderStrength");
  const rows = Object.fromEntries(report.rows.map(({ name, values }) => [name, [values.fish, values.lost, values.hours, values.fishPerHour]]));
  assert.deepEqual(rows, { "6 lb": [3, 0, 3, 1], "8.5 lb": [0, 2, 2, 0], "12 lb": [2, 0, null, null] });
  assert.deepEqual(report.rows.find(row => row.name === "6 lb").tripIds, ["night"]);
  const byCheaterLure = group(run(logbook, "leaderStrength", {}, { lure: "Spoon B" }), "6 lb");
  assert.deepEqual([byCheaterLure.fish, byCheaterLure.hours, byCheaterLure.fishPerHour], [3, 3, 1]);
  const table = basicStatsTables(buildBasicStats(logbook)).find(item => item.id === "leaderStrength");
  assert.deepEqual(table.rows.find(row => row.name === "8.5 lb").values, ["0", "2", "1", "2", "0", "0%"]);
});

test("daily trends aggregate timed effort and recorded landed weights within the Stats scope", () => {
  const b = book(
    trip("later",{date:"2026-01-03",hours:2,catches:[]}),
    trip("short",{date:"2025-12-31",hours:1,catches:[{species:"Perch",quantity:10,weight:"2 kg"}]}),
    trip("long",{date:"2025-12-31",hours:3,catches:[{species:"Perch",quantity:2,weight:"4 kg"}],lostFish:[{weight:"99 kg"}]}),
    trip("untimed",{date:"2025-12-31",catches:[{species:"Walleye",quantity:100}]}),
    trip("missing",{date:"2026-01-01",catches:[{species:"Perch",weight:"unknown"}]}),
    trip("active",{liveStatus:"active",date:"2026-01-03",hours:100,catches:[{quantity:999}]}),
    trip("invalid",{date:"not a date",hours:5,catches:[{quantity:999}]})
  );
  b.settings = {units:{fishWeight:"kg"}};
  const model = buildBasicStats(b,{},today);
  assert.deepEqual(model.timeline.map(row => [row.name,row.values]),[
    ["2025-12-31",{fish:112,hours:4,fishPerHour:3,meanWeight:3,weighed:2}],
    ["2026-01-01",{fish:1,hours:null,fishPerHour:null,meanWeight:null,weighed:0}],
    ["2026-01-03",{fish:0,hours:2,fishPerHour:0,meanWeight:null,weighed:0}]
  ]);
  const plot = trendPlot(model.timeline,"fishPerHour","date");
  assert.deepEqual(plot.segments.map(segment => segment.map(point => point.value)),[[3],[0]]);
  const fish = trendPlot(model.timeline,"fish","date");
  assert.equal(fish.segments.length,1);
  assert.equal(fish.points[1].x,1 / 3);
  assert.deepEqual(fish.xTicks.map(tick => tick.key),["2025-12-31","2026-01-02","2026-01-03"]);
  const scoped = buildBasicStats(b,{date:"custom",from:"2025-12-31",to:"2026-01-01",species:"Perch"},today);
  assert.equal(scoped.timeline[0].values.fish,12);
  assert.equal(scoped.timeline.length,2);
  assert.equal(basicTrendCharts(model).find(chart => chart.id === "meanWeight").unit,"kg");
  assert.deepEqual(basicTrendCharts(model).find(chart => chart.id === "fish").rows.map(row => row.values.fish),[112,113,113]);
  assert.deepEqual(basicTrendCharts(model).find(chart => chart.id === "hours").rows.map(row => row.values.hours),[4,4,6]);
  assert.deepEqual(basicTrendCharts(model).find(chart => chart.id === "fishPerHour").rows.map(row => row.values.fishPerHour),[3,3,2]);
  assert.deepEqual(basicTrendCharts(model).find(chart => chart.id === "meanWeight").rows.map(row => row.values.meanWeight),[3,3,3]);
  const laterScope = buildBasicStats(b,{date:"custom",from:"2026-01-01",to:"2026-01-03"},today);
  assert.deepEqual(basicTrendCharts(laterScope).find(chart => chart.id === "hours").rows.map(row => row.values.hours),[null,2]);
  assert.deepEqual(model.timeline.map(row => row.values.hours),[4,null,2]);
  b.settings.units.fishWeight = "lb";
  assert.ok(Math.abs(buildBasicStats(b,{},today).timeline[0].values.meanWeight - 6.6138678655) < 0.00001);
});

test("lure type comparisons optionally drill into a selected type's recorded subtypes", () => {
  const b = book(trip("one",{
    gearUsed:[line("a","a","07:00","09:00"),line("b","b","07:00","09:00"),line("c","c","07:00","09:00")],
    catches:[{setupLineId:"a",quantity:2},{setupLineId:"b"},{setupLineId:"c",quantity:4}]
  }));
  b.lures = [
    {id:"a",name:"Tail",type:"Soft Plastic",softPlasticType:"Paddle Tail"},
    {id:"b",name:"Tube",type:"Soft Plastic",softPlasticType:"Tube"},
    {id:"c",name:"Rig",type:"Meat Rig",meatRigType:"Herring",softPlasticType:"Stale"}
  ];
  assert.deepEqual(statsLureSubtypeTypes(b),["Meat Rig","Soft Plastic"]);
  const all = run(b,"lureType");
  assert.ok(all.compareOptions.some(report => report.id === "lureType"));
  assert.ok(!all.compareOptions.some(report => report.id === "lureSubtype"));
  assert.ok(all.splits.some(report => report.id === "lureSubtype"));
  assert.equal(run(b,"lureSubtype").rows.length,3);
  assert.deepEqual(all.rows.map(r => r.name).sort(),["Meat Rig","Soft Plastic"]);
  const drill = run(b,"lureType",{lureSubtypeType:"Soft Plastic"});
  assert.equal(drill.active.id,"lureType");
  assert.deepEqual(drill.rows.map(r => [r.name,r.values.fish]).sort(),[["Paddle Tail",2],["Tube",1]]);
  assert.deepEqual(run(b,"lureType",{lureSubtypeType:"Meat Rig"}).rows.map(r => [r.name,r.values.fish]),[["Herring",4]]);
  assert.deepEqual(run(b,"lureType",{lureSubtypeType:"Soft Plastic"},{lureType:"Meat Rig"}).rows,[]);
  assert.ok(!drill.splits.some(split => split.id === "lureSubtype"));
});

test("roe bags compare species, colors, styles and sizes without reporting unrelated tackle fields", () => {
  const b = book(trip("roe-trip", {
    gearUsed: [line("a", "a", "07:00", "09:00"), line("b", "b", "07:00", "09:00")],
    catches: [{ setupLineId: "a", quantity: 3 }, { setupLineId: "b" }],
  }));
  b.lures = [
    { id: "a", name: "Trout", type: "Roe Bag", color: "Pink", roeBagStyle: "Floating", roeBagSize: "Small", brand: "Stale", glow: true },
    { id: "b", name: "Salmon", type: "Roe Bag", color: "Orange", roeBagStyle: "Standard", roeBagSize: "Large" },
  ];
  const rows = (report, opts, scope) => run(b, report, opts, scope).rows.map(r => [r.name, r.values.fish]).sort();
  assert.deepEqual(rows("lureType", { lureSubtypeType: "Roe Bag" }), [["Salmon", 1], ["Trout", 3]]);
  assert.deepEqual(rows("lureColor"), [["Orange", 1], ["Pink", 3]]);
  assert.deepEqual(rows("roeBagStyle"), [["Floating", 3], ["Standard", 1]]);
  assert.deepEqual(rows("lureSize"), [["Large Roe Bag", 1], ["Small Roe Bag", 3]]);
  assert.deepEqual(rows("lureBrand"), []);
  assert.deepEqual(rows("lureGlow"), []);
  assert.deepEqual(rows("lureType", {}, { lureColor: "Pink" }), [["Roe Bag", 3]]);
});

test("bait uses species breakdowns within each type without merging matching names or reporting tackle specs", () => {
  const b = book(trip("bait-trip", {
    gearUsed: [line("live", "live", "07:00", "09:00"), line("dead", "dead", "07:00", "09:00"), line("worm", "worm", "07:00", "09:00")],
    catches: [{ setupLineId: "live", quantity: 3 }, { setupLineId: "dead", quantity: 2 }, { setupLineId: "worm" }],
  }));
  b.lures = [
    { id: "live", name: "Minnow", type: "Live Bait", weight: "1 oz", color: "Gold", glow: true },
    { id: "dead", name: "Minnow", type: "Dead Bait" },
    { id: "worm", name: "Nightcrawler", type: "Live Bait" },
  ];
  assert.deepEqual(statsLureSubtypeTypes(b), ["Dead Bait", "Live Bait"]);
  const rows = (report, opts, scope) => run(b, report, opts, scope).rows.map(r => [r.name, r.values.fish]).sort();
  assert.deepEqual(rows("lureType"), [["Dead Bait", 2], ["Live Bait", 4]]);
  assert.deepEqual(rows("lureType", { lureSubtypeType: "Live Bait" }), [["Minnow", 3], ["Nightcrawler", 1]]);
  assert.deepEqual(rows("lureType", { lureSubtypeType: "Dead Bait" }), [["Minnow", 2]]);
  assert.deepEqual(statsFilterOptions(b).lure, ["Minnow (Dead Bait)", "Minnow (Live Bait)", "Nightcrawler (Live Bait)"]);
  assert.deepEqual(rows("lure", {}, { lure: "Minnow (Dead Bait)" }), [["Minnow (Dead Bait)", 2]]);
  assert.deepEqual(rows("lureWeight"), []);
  assert.deepEqual(rows("lureGlow"), []);
});

test("Weather labels are consistent across filters and reports", () => {
  const basic = buildBasicStats(book(trip("weather",{weather:"Rain"})),{},today);
  assert.equal(filterLabels.weather,"Weather");
  assert.equal(catalog.find(d => d.id === "weather").label,"Weather");
  assert.equal(catalog.find(d => d.id === "frontTag").label,"Weather pattern");
  assert.equal(basicStatsTables(basic).find(table => table.id === "weather").label,"Weather");
});

test("Wave chop values are capitalized consistently in Basic and Advanced Stats", () => {
  const b = book(
    trip("lower",{waveChop:"light chop",catches:[{species:"Walleye"}]}),
    trip("mixed",{waveChop:"Light chop",catches:[{species:"Perch"}]}),
    trip("empty")
  );
  const rows = basicStatsTables(buildBasicStats(b,{},today)).find(table => table.id === "chop").rows;
  assert.deepEqual(rows.map(row => [row.name,row.values[0],row.values[1]]),[["Light Chop","2","2"]]);
  assert.deepEqual(run(b,"waveChop").rows.map(row => row.name),["Light Chop"]);
  assert.equal(b.trips[0].waveChop,"light chop");
});

test("Basic tables sort all results by raw column values before limiting, with missing values last", () => {
  const trips = Array.from({length:7},(_,i) => trip(`trip-${i}`,{
    title:`Trip ${i + 1}`,hours:i === 0 ? undefined : i === 1 ? 10.001 : i === 2 ? 10.002 : i,
    catches:[{species:`Fish ${i + 1}`}]
  }));
  const model = buildBasicStats(book(...trips),{},today);
  const sorted = (id,key,direction,limit = Infinity) => basicStatsTables(model,false,limit,{[id]:{key,direction}}).find(table => table.id === id);
  assert.deepEqual(sorted("species","group","descending",5).rows.map(row => row.name),
    ["Fish 7","Fish 6","Fish 5","Fish 4","Fish 3"]);
  const rate = sorted("trips","3","ascending");
  assert.deepEqual(rate.rows.slice(0,2).map(row => row.name),["Trip 3","Trip 2"]);
  assert.equal(rate.rows.at(-1).name,"Trip 1");
  assert.equal(sorted("trips","3","descending").rows.at(-1).name,"Trip 1");
  for (const table of basicStatsTables(model)) {
    for (let index = 0; index < table.columns.length; index++) {
      const key = index ? String(index) : "group";
      const result = sorted(table.id,key,"ascending");
      assert.equal(result.sort.key,key);
      assert.equal(result.rows.length,result.total);
    }
  }
});

test("Stats use concise species and timed line-effort labels", () => {
  assert.equal(catalog.find(d => d.id === "species").label,"Species");
  const columns = run(book(trip("timed",{gearUsed:[line("line","a","08:00","10:00")]})),"lure").columns;
  assert.ok(columns.some(column => column.label === "hr"));
  assert.ok(columns.some(column => column.label === "Fish / hr"));
  assert.ok(columns.some(column => column.label === "Strikes / hr"));
});

test("Basic uses the same scope and effort for trip rankings and measured fish records", () => {
  const setup = line("rod","a","23:30","02:30",{hasCheater:true,cheaterLureId:"b"});
  const b = book(trip("night",{launchTime:"23:00",linesPulledTime:"03:00",idleHours:1,gearUsed:[setup],
    waterClarity:"Clear",weather:"Rain",waveChop:"Light",
    catches:[{species:"Walleye",setupLineId:"rod",setupLineTarget:"cheater",quantity:3,released:true,length:"50 cm",weight:"3 lb"},
      {species:"Perch",setupLineId:"rod",length:"unknown",weight:"1 kg"}],
    lostFish:[{possibleSpecies:"Trout",quantity:2}]}),
  trip("skunk",{hours:1,waterClarity:"Clear"}),trip("untimed",{date:"2026-07-02",catches:[{species:"Perch",quantity:2,length:"26 in"}]}),
  trip("active",{liveStatus:"active",catches:[{quantity:12}]}),trip("paused",{liveStatus:"paused"}),trip("draft",{isDraft:true}));
  const basic = buildBasicStats(b,{},today);
  assert.equal(basic.daysFished,2);
  assert.deepEqual(basic.totals,run(b,"location").totals);
  const { trips,hours,fish,lost,released,fishPerHour,measured } = basic.totals;
  assert.deepEqual([trips,hours,fish,lost,released,fishPerHour,measured],[3,4,6,2,3,1,2]);
  assert.deepEqual(basic.longest,{species:"Perch",value:26,date:"2026-07-02"});
  assert.deepEqual(basic.heaviest,{species:"Walleye",value:3,date:"2026-07-01"});
  const sizeStats = basicSizeStats(basic);
  assert.equal(sizeStats.find(r => r.label === "Shortest fish").value,"19.69 in");
  assert.equal(sizeStats.find(r => r.label === "Lightest fish").value,"2.2 lb");
  assert.deepEqual(basic.mostProductiveTrips.map(r => [r.fish,r.hours,r.rate]),[[4,3,4/3],[2,null,null]]);
  assert.deepEqual(basic.breakdowns.find(g => g.id === "species").rows.map(r => [r.name,r.fish,r.trips]),
    [["Perch",3,2],["Walleye",3,1]]);
  assert.deepEqual(basic.lureStats.find(r => r.name === "Spoon B"),{name:"Spoon B",fish:3,timedFish:3,hours:3,rate:1});
  assert.deepEqual(basic.breakdowns.find(g => g.id === "clarity").rows,[{name:"Clear",fish:4,lost:2,trips:2,hours:4,rate:1}]);
  const scoped = buildBasicStats(b,{date:"custom",from:"2026-07-01",to:"2026-07-01",waterClarity:"Clear",species:"Walleye",lure:"Spoon B"},today);
  assert.deepEqual([scoped.totals.trips,scoped.totals.fish,scoped.totals.lost,scoped.totals.hours],[1,3,0,3]);
});

test("Basic caps rankings at five and separates total lure catches from timed effort", () => {
  const lures = Array.from({length:7}, (_, i) => ({id:`lure-${i}`,name:`Lure ${i}`}));
  const trips = lures.map((lure, i) => trip(`trip-${i}`,{
    title:`Trip ${i}`, launchTime:"07:00", linesPulledTime:"10:00",
    gearUsed:i ? [line(`line-${i}`,lure.id,"07:00",i === 1 ? "07:30" : "09:00")] : [],
    catches:[{species:"Walleye",lureId:lure.id,setupLineId:i ? `line-${i}` : undefined,time:"07:15",quantity:8-i}]
  }));
  trips.push(trip("unused",{gearUsed:[line("unused","lure-1","09:00","11:00")]}));
  const model = buildBasicStats({ lures, trips },{},today);
  const tables = basicStatsTables(model);
  const rows = id => tables.find(table => table.id === id).rows;
  assert.deepEqual(rows("trips").map(row => row.name),["Trip 0","Trip 1","Trip 2","Trip 3","Trip 4"]);
  assert.equal(rows("lures").length,5);
  assert.deepEqual(rows("lures")[0],{name:"Lure 0",detail:undefined,values:["8","None","None"],share:1});
  assert.equal(rows("lureRates").length,5);
  assert.equal(rows("lureRates")[0].name,"Lure 2");
  assert.ok(tables.every(table => !("note" in table)));
  assert.deepEqual(rows("lureRates").find(row => row.name === "Lure 1").values,["2.8","7","2.5"]);
  const full = basicStatsTables(model,false,Infinity);
  assert.deepEqual(full.find(table => table.id === "lures").rows.map(row => row.name),
    ["Lure 0","Lure 1","Lure 2","Lure 3","Lure 4","Lure 5","Lure 6"]);
  assert.equal(full.find(table => table.id === "trips").rows.length,7);
  assert.deepEqual(full.find(table => table.id === "lures").rows.slice(0,5),rows("lures"));
  assert.equal(full.find(table => table.id === "lures").total,rows("lures").length + 2);
});

test("Basic stats show trolling context only for scoped trolling trips", () => {
  const trolling = trip("trolling",{
    gearUsed:[line("main","a","08:00","10:00",{presentation:"Downrigger",side:"Port"})],
    catches:[{setupLineId:"main",direction:"North",gpsSpeed:"2.4 mph",ballSpeed:"2 mph",deepestRigger:true,quantity:2}],
    lostFish:[{setupLineId:"main",direction:"North",gpsSpeed:"2.4 mph",ballSpeed:"2 mph"}]
  });
  const casting = trip("casting",{method:"Casting",catches:[{direction:"South",gpsSpeed:"3 mph",ballSpeed:"3 mph"}]});
  const tables = basicStatsTables(buildBasicStats(book(trolling,casting)));
  const trollingTables = tables.filter(table => table.section === "Trolling");
  assert.deepEqual(trollingTables.map(table => table.id),[
    "trollingPresentation","trollingSide","trollingDirection","trollingGpsSpeed","trollingBallSpeed","trollingDeepestRigger"
  ]);
  assert.deepEqual(trollingTables.find(table => table.id === "trollingGpsSpeed").rows[0].values,["2","1","1"]);
  assert.deepEqual(trollingTables.find(table => table.id === "trollingDeepestRigger").rows.map(row => row.name),["Marked deepest","Other main rigger"]);
  assert.equal(basicStatsTables(buildBasicStats(book(trolling,casting),{method:"Casting"}))
    .some(table => table.section === "Trolling"),false);
});

test("Basic species weight rankings use measured landed catches and selected units", () => {
  const b = book(trip("one",{
    catches:[{species:"Walleye",weight:"2 kg",quantity:3},{species:"Walleye",weight:"4 lb"},
      {species:"Perch",weight:"3 kg"},{species:"Perch",weight:"unknown"},{species:"Trout",weight:"0"},
      {weight:"1 kg"}],
    lostFish:[{possibleSpecies:"Walleye",weight:"100 kg"}]
  }),trip("two",{catches:[{species:"Walleye",weight:"1 kg"}]}));
  b.settings = {units:{fishWeight:"kg"}};
  const basic = buildBasicStats(b,{},today);
  const tables = basicStatsTables(basic);
  const total = tables.find(table => table.id === "totalWeight");
  const average = tables.find(table => table.id === "averageWeight");
  assert.equal(total.section,"Fish & bites");
  assert.deepEqual(total.columns,["Species","Total (kg)","Weighed","Avg (kg)"]);
  assert.deepEqual(total.rows.map(row => [row.name,row.values]),
    [["Walleye",["4.81","3","1.6"]],["Perch",["3","1","3"]],["Unidentified",["1","1","1"]]]);
  assert.deepEqual(average.rows.map(row => [row.name,row.values]),
    [["Perch",["3","1","3"]],["Walleye",["1.6","3","4.81"]],["Unidentified",["1","1","1"]]]);
  assert.equal(total.rows[0].share,1);
  assert.ok(tables.every(table => !("note" in table)));
  const scoped = basicStatsTables(buildBasicStats(b,{species:"Perch"},today));
  assert.deepEqual(scoped.find(table => table.id === "totalWeight").rows.map(row => row.name),["Perch"]);
  const unweighed = buildBasicStats(book(trip("unweighed",{catches:[{species:"Perch"}]})),{},today);
  assert.deepEqual(basicStatsTables(unweighed).find(table => table.id === "totalWeight").rows,[]);
  assert.equal(basicStatsTables(unweighed,true).some(table => table.id === "averageWeight"),false);
});

test("Basic ranks spots and drifts by assigned landed and lost fish without inventing effort", () => {
  const b = book(
    trip("first",{method:"Drifting",hours:4,catches:[
      {species:"Perch",spotId:"reef",driftId:"channel",quantity:3},
      {species:"Walleye",spotId:"reef",driftId:"channel"},
      {species:"Perch",spotId:"other",driftId:"other-drift"},
      {species:"Perch",spotId:"missing",driftId:"missing"}
    ],lostFish:[{possibleSpecies:"Perch",spotId:"reef",driftId:"channel",quantity:2},
      {possibleSpecies:"Walleye",spotId:"lost-only",driftId:"lost-drift"}]}),
    trip("second",{method:"Drifting",hours:3,catches:[{species:"Walleye",spotId:"reef",driftId:"channel"}]}),
    trip("active",{liveStatus:"active",catches:[{species:"Perch",spotId:"reef",driftId:"channel",quantity:50}]})
  );
  b.spots = [{id:"reef",name:"Reef"},{id:"other",name:"Other"},{id:"lost-only",name:"Lost only"}];
  b.drifts = [{id:"channel",name:"Channel",waterbody:"Lake Erie"},{id:"other-drift",name:"Other drift",waterbody:"Lake Erie"},{id:"lost-drift",name:"Lost drift",waterbody:"Niagara River"}];
  const tables = basicStatsTables(buildBasicStats(b,{},today),true);
  const spot = tables.find(table => table.id === "spot");
  const drift = tables.find(table => table.id === "drift");
  assert.equal(spot.section,"Trips & places");
  assert.deepEqual(spot.columns,["Spot","Landed","Lost","Trips"]);
  assert.deepEqual(spot.rows.map(row => [row.name,row.values,row.share]),
    [["Reef",["5","2","2"],1],["Other",["1","0","1"],0.2],["Lost only",["0","1","1"],0]]);
  assert.deepEqual(drift.rows.map(row => [row.name,row.values]),
    [["Channel · Lake Erie",["5","2","2"]],["Other drift · Lake Erie",["1","0","1"]],["Lost drift · Niagara River",["0","1","1"]]]);
  const scoped = basicStatsTables(buildBasicStats(b,{species:"Perch"},today));
  assert.deepEqual(scoped.find(table => table.id === "spot").rows.map(row => [row.name,row.values]),
    [["Reef",["3","2","1"]],["Other",["1","0","1"]]]);
  assert.deepEqual(scoped.find(table => table.id === "drift").rows.map(row => [row.name,row.values]),
    [["Channel · Lake Erie",["3","2","1"]],["Other drift · Lake Erie",["1","0","1"]]]);
  assert.ok(tables.every(table => !("note" in table)));
});

test("Basic adds catch patterns, bite timing, launches, and sectioned rankings with shares", () => {
  const b = book(trip("sat",{date:"2026-07-04",launch:"North ramp",launchTime:"06:00",linesPulledTime:"10:00",
    catches:[{species:"Walleye",time:"07:10",quantity:2,released:true},{species:"Perch",time:"07:40",length:"12 in"},{time:"15:00"}],
    lostFish:[{possibleSpecies:"Walleye",time:"07:55"}]}),
  trip("wed",{date:"2026-06-10",launch:"South ramp",hours:2,targetSpecies:"Perch",catches:[{species:"Walleye",time:"19:00"}]}));
  const basic = buildBasicStats(b,{},today);
  assert.equal(basic.speciesCount,2);
  const overview = basicOverviewStats(basic);
  assert.deepEqual(overview.slice(-2).map(stat => [stat.label,stat.value]),[["Species","2"],["Skunk rate","0%"]]);
  assert.ok(overview.every(stat => stat.detail === ""));
  assert.deepEqual(basic.topMonth,{name:monthName("2026-07-04"),fish:4,trips:1});
  assert.deepEqual(basic.topWeekday,{name:weekdayName("2026-07-04"),fish:4,trips:1});
  assert.deepEqual(basic.peakHour,{hour:7,bites:4,total:6});
  const patterns = Object.fromEntries(basicPatternStats(basic).map(stat => [stat.label,[stat.value,stat.detail]]));
  assert.deepEqual(patterns["Species landed"],["2","Walleye"]);
  assert.deepEqual(patterns["Peak bite hour"],[hourLabel(7),"4 of 6 catches"]);
  assert.deepEqual(patterns["Average trip"],["3 h","Across 2 timed trips"]);
  assert.deepEqual([patterns["Target species success"][0],patterns["Release rate"][0],patterns["Strikes / hour"][0]],["50%","40%","1"]);
  assert.equal(basicSizeStats(basic).find(stat => stat.label === "Longest fish").detail,`Perch · ${shortDate("2026-07-04")}`);
  const tables = basicStatsTables(basic);
  assert.deepEqual([...new Set(tables.map(table => table.section))],["Fish & bites","Trips & places","Tracked fishing effort","Lures","Trolling insights","Data quality","Conditions"]);
  const byId = id => tables.find(table => table.id === id);
  assert.deepEqual(byId("timeOfDay").rows.map(row => [row.name,row.values,row.share]),
    [["Morning",["4","3","66.67%"],1],["Afternoon",["1","1","16.67%"],0.25],["Evening",["1","1","16.67%"],0.25]]);
  assert.deepEqual(byId("launch").rows.map(row => [row.name,row.values[0],row.share]),[["North ramp","4",1],["South ramp","1",0.25]]);
  assert.deepEqual([byId("species").total,byId("lostSpecies").rows[0].values],[3,["1","1","100%"]]);
  assert.deepEqual(byId("speciesBites").rows.map(row => [row.name,row.values]),
    [["Walleye",["4","3","75%"]],["Perch",["1","1","100%"]],["Unidentified",["1","1","100%"]]]);
  const quiet = buildBasicStats(book(trip("quiet",{hours:2})),{},today);
  assert.equal(basicPatternStats(quiet).length,8);
  assert.deepEqual(basicPatternStats(quiet,true).map(stat => stat.label),["Average trip"]);
});
test("new reports retain sparse observations and keep bite facts apart from timed gear", () => {
  const b = book(trip("rod-trip",{ waveHeight:"2 ft",weatherData:{marine:{waveHeightM:3},tripWindow:{precipitationIn:0}},
    gearUsed:[line("rod","a","07:00","09:00",{comboId:"combo",hasCheater:true,cheaterLureId:"b",lineOut:"90 ft"})],
    catches:[{setupLineId:"rod",setupLineTarget:"cheater",time:"08:00",quantity:2,lineOut:"12 m"}]}),
  trip("without-observations"));
  b.settings = {units:{waveHeight:"m",depth:"m"}};
  b.rods = [{id:"r",power:"Medium"}];
  b.reels = [{id:"e",style:"Line counter"}];
  b.rodReelCombos = [{id:"combo",rodId:"r",reelId:"e"}];
  const gear = run(b,"reelStyle");
  assert.equal(gear.chart,"table");
  assert.equal(gear.active.id,"reelStyle");
  assert.ok(gear.compareOptions.some(report => report.id === "reelStyle"));
  assert.deepEqual([group(gear,"Line counter").hours,group(gear,"Line counter").fish],[2,2]);
  const bite = run(b,"lineOut");
  assert.deepEqual(bite.rows.map(r => [r.name,r.values.fish,r.tripIds]),[["12–15 m",2,["rod-trip"]]]);
  assert.ok(!bite.columns.some(c => c.id === "hours"));
  assert.deepEqual(run(b,"waveHeight").rows.map(r => r.name),["0.5–1 m"]);
  assert.deepEqual(run(b,"precipitation").rows.map(r => r.name),["Dry"]);
  const empty = run(b,"waveDirection");
  assert.equal(empty.active.id,"waveDirection");
  assert.deepEqual(empty.rows,[]);
});

test("lure details, rig weights, tackle and per-fish trolling settings each get a comparison", () => {
  const b = book(trip("cast",{method:"Casting",gearUsed:[
      line("jig","jig","06:00","10:00",{rodId:"rod",reelId:"reel",rigging:"Jighead",riggingDetails:"1/0 hook, 1/8 oz weight"}),line("bead","bead","06:00","10:00")],
    catches:[{setupLineId:"jig",time:"07:00"},{setupLineId:"jig",time:"08:00",riggingDetails:"3/0 hook 14g"},{setupLineId:"bead",time:"09:00"}]}),
  trip("troll",{gearUsed:[line("diver","a","06:00","10:00",{presentation:"High Diver"})],
    catches:[{setupLineId:"diver",time:"07:00",dipseySetting:"3.0"},{setupLineId:"diver",time:"08:00",dipseySetting:"2.5"}]}));
  b.lures.push({id:"jig",name:"Grub",type:"Jig",weight:"1/2oz"},{id:"bead",name:"Pink Bead",type:"Bead",beadSize:"8mm"});
  b.rods = [{id:"rod",length:"8 ft 6 in"}];
  b.reels = [{id:"reel",gearRatio:"6.2",lineHistory:[{spooledDate:"2026-01-01",type:"Braid",weight:"30 lb"},{spooledDate:"2026-08-01",type:"Mono",weight:"10 lb"}]}];
  const rows = report => run(b,report,{metric:"fish"}).rows.map(r => [r.name,r.values.fish]).sort();
  assert.deepEqual(rows("riggingWeight"),[["1/8 oz Jighead",1],["14 g Jighead",1]]);
  assert.deepEqual(rows("riggingHook"),[["1/0 hook",1],["3/0 hook",1]]);
  assert.deepEqual(rows("lureTypeWeight"),[["1/2 oz Jig",2]]);
  assert.deepEqual(rows("lureBeadSize"),[["8mm",1]]);
  assert.deepEqual(rows("rodLength"),[["8'6\"",2]]);
  assert.deepEqual(rows("reelGearRatio"),[["6.2:1",2]]);
  assert.deepEqual(rows("reelLineTest"),[["30 lb Braid",2]]);
  const dipsey = run(b,"dipseySetting",{metric:"fish"});
  assert.deepEqual(dipsey.rows.map(r => r.name).sort(),["2.5","3"]);
  assert.equal(dipsey.compareOptions.find(d => d.id === "dipseySetting").group,"Trolling spread");
  assert.ok(!run(b,"riggingWeight",{},{method:"Casting"}).compareOptions.some(d => d.id === "dipseySetting"));
});

test("hiding zero results filters groups and statistics before pagination without removing catchless effort from rates", () => {
  const m = run(book(trip("active",{location:"A",hours:2,catches:[{quantity:4}]}),trip("active2",{location:"B",hours:2,catches:[{}],lostFish:[{}]}),
    trip("quiet",{location:"C",hours:4}),trip("untimed",{location:"D",catches:[{quantity:3}]})),"location",{metric:"fishPerHour"});
  const table = comparisonTable(m,"","",{key:"group",direction:"ascending"},1,true);
  assert.deepEqual(table.rows.map(r => r.label),["A"]);
  assert.equal(comparisonCount(m,comparisonRows(m,true),table),"2 of 4 groups");
  assert.ok(table.columns.some(c => c.id === "lost")); // The only loss is on the next page.
  assert.ok(!table.columns.some(c => c.id === "skunk"));
  assert.deepEqual(comparisonRows(m,true).map(r => r.name),["A","B"]);
  assert.equal(group(m,"C").fishPerHour,0); assert.equal(group(m,"D").fishPerHour,null);
  assert.equal(m.totals.fishPerHour,5/8); assert.equal(m.totals.fish,8);
  assert.equal(comparisonTable(m).total,4);
  const quiet = run(book(trip("quiet",{hours:3})),"location");
  assert.deepEqual(overviewStats(quiet,true).map(s => s.label),["Trips","Fishing hours","Skunk rate"]);
  assert.equal(overviewStats(quiet).find(s => s.label === "Fish / hour").value,"0");
});

test("empty matrix axes disappear but comparable zeros, missing cells and paired measures remain distinct", () => {
  const outing = (location,waterClarity,n) => trip(location+waterClarity,{location,waterClarity,hours:1,catches:n ? [{quantity:n}] : []});
  const b = book(outing("A","Clear",3),outing("A","Stained",0),outing("B","Stained",2),outing("C","Clear",0),outing("B","Muddy",0));
  const m = run(b,"location",{metric:"fish",split:"waterClarity"});
  const table = comparisonTable(m,"","",null,12,true);
  assert.deepEqual(table.columns.slice(1).map(c => c.label),["Clear","Stained"]);
  assert.deepEqual(table.rows.map(r => r.label),["A","B"]);
  assert.equal(table.rows[0].cells[1].text,"0"); assert.ok(table.rows[0].cells[1].key);
  assert.equal(table.rows[1].cells[0],null);
  const pair = run(b,"location",{a:"A",b:"C",metric:"lost"});
  const head = comparisonTable(pair,"A","C",null,12,true);
  assert.ok(!head.rows.some(r => r.label === "Lost"));
  assert.deepEqual(head.rows.find(r => r.label === "Landed").cells.map(c=>c.text),["3","0"]);
});

test("hiding zero trend points leaves gaps and keeps negative and tiny measurements", () => {
  const rows = [-1,0,0.001,null,-2].map((v,i) => ({name:`${i*10} ft`,key:String(i),values:{temperature:v}}));
  const plot = trendPlot(rows,"temperature","probe",true);
  assert.deepEqual(plot.segments.map(points => points.map(p=>p.value)),[[-1],[0.001],[-2]]);
  assert.deepEqual([plot.first,plot.last],["0 ft","40 ft"]);
  assert.deepEqual(plot.xTicks.map(tick => tick.name),["0 ft","20 ft","40 ft"]);
  assert.deepEqual(plot.yTicks.map(tick => formatStat(tick.value)),["<0.01","-0.5","-1","-1.5","-2"]);
  assert.deepEqual([formatStat(.001),formatStat(-.001,"%"),formatStat(0),formatStat(null)],["<0.01",">-0.01%","0","None"]);
  assert.equal(trendPlot(rows,"temperature","probe").points.length,4);
});

test("trend lines draw one ordered line per group, and length ranges stay in size order", () => {
  const measured = (setupLineId, lengths) => lengths.map(length => ({species:"Walleye",setupLineId,length:`${length} in`}));
  const rod = (id,lure) => line(id,lure,"06:00","10:00");
  const b = book(trip("may",{date:"2026-05-04",hours:4,gearUsed:[rod("a1","a"),rod("b1","b")],catches:[...measured("a1",[17,25]),...measured("b1",[21])]}),
    trip("jun",{date:"2026-06-04",hours:4,gearUsed:[rod("a2","a")],catches:measured("a2",[19,20,26])}),
    trip("jul",{date:"2026-07-04",hours:4,gearUsed:[rod("b3","b")],catches:measured("b3",[22])}));
  const plot = trendLines(run(b,"lure",{split:"month",metric:"fish"}));
  assert.deepEqual(plot.lines.map(l => [l.name,l.points.map(p => `${p.name}:${p.value}`)]),[["Spoon A",["2026-05:2","2026-06:3"]],["Spoon B",["2026-05:1","2026-07:1"]]]);
  // A month with no Spoon B record breaks its line rather than bridging it.
  assert.deepEqual(plot.lines.map(l => l.segments.length),[1,2]);
  assert.deepEqual([plot.first,plot.last,plot.hidden,plot.steps],["2026-05","2026-07",0,3]);
  assert.equal(trendLines(run(b,"lure",{split:"month",metric:"fish"}),false,1).hidden,1);
  assert.equal(trendLines(run(b,"lure",{metric:"fish"})),null);
  const sizes = run(b,"fishLengthBand",{metric:"fish"});
  assert.deepEqual(sizes.rows.map(r => [r.name,r.values.fish]),[["16–18 in",1],["18–20 in",1],["20–22 in",2],["22–24 in",1],["24–26 in",1],["26–28 in",1]]);
  assert.equal(sizes.chart,"bar");
  assert.equal(trendLines(sizes).steps,6);
});

test("table headers sort the whole comparison numerically in both directions, keeping missing rates last", () => {
  const m = run(book(trip("ten",{location:"Lake 10",hours:2,catches:[{quantity:20}]}),trip("two",{location:"Lake 2",hours:2,catches:[{quantity:4}]}),
    trip("zero",{location:"Lake 1",hours:1}),trip("unknown",{location:"Lake 3",catches:[{quantity:40}]})),"location",{metric:"fish"});
  const table = (order,limit) => comparisonTable(m,undefined,undefined,order,limit);
  const labels = t => t.rows.map(r => r.label);
  const high = nextTableSort(table().sort,"fishPerHour"), low = nextTableSort(high,"fishPerHour");
  assert.deepEqual(labels(table(high)),["Lake 10","Lake 2","Lake 1","Lake 3"]);
  assert.deepEqual(labels(table(low)),["Lake 1","Lake 2","Lake 10","Lake 3"]);
  assert.deepEqual(labels(table(low,2)),["Lake 1","Lake 2"]);
  const az = nextTableSort(low,"group");
  assert.deepEqual(labels(table(az)),["Lake 1","Lake 2","Lake 3","Lake 10"]);
  assert.deepEqual(labels(table(nextTableSort(az,"group"))),["Lake 10","Lake 3","Lake 2","Lake 1"]);
  assert.deepEqual(m.rows.map(r => r.name),["Lake 3","Lake 10","Lake 2","Lake 1"]);
});

test("split and head-to-head column headers use underlying measurements, not formatted text or source trip counts", () => {
  const b = book(trip("high",{location:"West",waterClarity:"Clear",hours:3,catches:[{quantity:31}]}),
    trip("low",{location:"East",waterClarity:"Clear",hours:2,catches:[{quantity:5}]}),
    trip("other",{location:"North",waterClarity:"Stained",hours:2}));
  const split = run(b,"location",{split:"waterClarity"}), clear = {key:"group:Clear",direction:"descending"};
  const visible = comparisonTable(split,undefined,undefined,nextTableSort(clear,clear.key),2);
  assert.deepEqual(visible.rows.map(r => [r.label,r.cells[0].text]),[["East","2.5"],["West","10.33"]]);
  const high = comparisonTable(split,undefined,undefined,clear);
  assert.deepEqual(high.rows.map(r => r.label),["West","East","North"]);
  assert.equal(high.rows.at(-1).cells[0],null);
  const paired = run(b,"location",{a:"East",b:"West"});
  const pairTable = comparisonTable(paired,"East","West",{key:"group:West",direction:"ascending"});
  const west = pairTable.rows.map(r => parseFloat(r.cells[1].text)).filter(Number.isFinite);
  assert.ok(west.includes(10.33) && west.includes(3));
  assert.deepEqual(west,[...west].sort((a,b) => a-b));
});

test("pie shares keep every filtered group and its supporting trips separate", () => {
  const catches = Array.from({length:14},(_,i) => ({species:`Species ${i+1}`,quantity:i+1}));
  const b = book(trip("first",{catches:catches.slice(0,4)}),trip("second",{catches:catches.slice(4)}),
    trip("august",{date:"2026-08-01",catches:[{species:"Salmon",quantity:40}]}));
  const m = run(b,"species",{metric:"catchShare"},{month:"July"});
  const {slices} = piePlot(m);
  assert.equal(m.rows.length,14);
  assert.equal(slices.length,14);
  assert.ok(slices.every(slice => !slice.name.startsWith("Other")));
  assert.equal(slices.reduce((n,s)=>n+s.value,0),105);
  assert.deepEqual([slices[0].name,slices[0].value,slices[0].share],["Species 14",14,"13.33%"]);
  assert.deepEqual([slices.at(-1).name,slices.at(-1).value], ["Species 1",1]);
  assert.deepEqual(slices.at(-1).tripIds,["first"]);
  assert.equal(piePlot(run(b,"species",{metric:"lost"})).slices.length,0);
});

test("pie charts do not normalize rates, overlapping categories or repeat trip counts", () => {
  const b = book(trip("timed",{hours:2,gearUsed:[line("rod","a","07:00","09:00")],catches:[
    {setupLineId:"rod",species:"Perch"},{setupLineId:"rod",species:"Walleye"}]}),trip("untimed",{location:"Another lake"}));
  b.lures[0].color = "Blue/Silver";
  const rate = piePlot(run(b,"lure",{metric:"fishPerHour"}));
  assert.equal(rate.slices.length,0); assert.equal(rate.suggestion.id,"fish");
  assert.equal(piePlot(run(b,"species",{metric:"trips"})).slices.length,0);
  assert.equal(piePlot(run(b,"species",{metric:"fish",split:"lureColorFamily"})).slices.length,0);
  const hours = piePlot(run(b,"location",{metric:"hours"})).slices;
  assert.deepEqual(hours.map(s=>[s.name,s.value,s.share]),[["Lake",2,"100%"]]);
});

test("overview and trip rates count quantities, skunks and only measured effort; lost species stay unconfirmed", () => {
  const b = book(trip("yes",{linesSetTime:"23:00",launchTime:"22:00",linesPulledTime:"03:00",idleHours:1,catches:[{species:"Walleye",quantity:3,released:true}],lostFish:[{possibleSpecies:"Perch",quantity:2}]}),
    trip("zero",{hours:1}),trip("untimed",{catches:[{species:"Walleye",quantity:2}]}),trip("live",{liveStatus:"active",hours:9}));
  const m = run(b,"target"), v = m.totals;
  assert.deepEqual([v.trips,v.hours,v.fish,v.lost,v.timedFish,v.fishPerHour,v.kept,v.released],[3,5,5,2,3,.6,2,3]);
  assert.equal(v.landingPercentage, 5/7*100);
  assert.ok(Math.abs(v.skunk - 100/3) < 1e-10);
  assert.equal(group(m,"Walleye").targetRate,2/3*100);
  assert.deepEqual(run(b,"species").rows.map(r => r.name),["Walleye"]);
  assert.equal(group(run(b,"lostSpecies"),"Perch").lost,2);
  const perch = run(b,"location",{}, {species:"Perch"});
  assert.equal(perch.totals.trips,3); assert.equal(perch.totals.fishPerHour,0);
  assert.equal(run(book(trip("untimed",{catches:[{quantity:4}]})),"location").totals.fishPerHour,null);
});

test("paired line-hours use only overlapping times across midnight, not double-counted counterpart rods", () => {
  const b = book(trip("night",{launchTime:"22:00",linesPulledTime:"03:00",gearUsed:[
    line("one","a","22:30","02:00"),line("two","b","23:30","00:30"),line("three","b","00:00","01:30")],
    catches:[{setupLineId:"one",time:"23:00",quantity:8},{setupLineId:"one",time:"00:10",quantity:2},{setupLineId:"one",timeUnknown:true,quantity:4},{setupLineId:"one",time:"01:30"}],
    lostFish:[{setupLineId:"two",time:"00:05"}]}),trip("other",{gearUsed:[line("four","a","10:00","13:00")]}));
  const m = run(b,"lure",{a:"Spoon A",b:"Spoon B",matched:true});
  assert.deepEqual([group(m,"Spoon A").fish,group(m,"Spoon A").hours,group(m,"Spoon A").fishPerHour],[2,2,1]);
  assert.deepEqual([group(m,"Spoon B").fish,group(m,"Spoon B").lost,group(m,"Spoon B").hours],[0,1,2.5]);
  assert.deepEqual(m.rows[0].tripIds,["night"]);
  assert.equal(group(run(b,"lure"),"Spoon A").hours,6.5);
});

test("a main line and its cheater credit the right lure without doubling physical side effort", () => {
  const b = book(trip("rigger",{waterClarity:"Clear",gearUsed:[line("main","a","08:00","10:00",{side:"Port",hasCheater:true,cheaterLureId:"b",presentation:"Downrigger"})],
    catches:[{setupLineId:"main",setupLineTarget:"cheater",quantity:4,time:"09:00",species:"Walleye",dipseySetting:"3"}]}));
  assert.equal(group(run(b,"lureColor",{split:"waterClarity"}),"Gold").fishPerHour,2);
  assert.deepEqual([group(run(b,"lineSide"),"Port").fishPerHour,group(run(b,"lineSide"),"Port").hours],[2,2]);
  const timeless = run(b,"lureColor",{split:"dipseySetting",metric:"fishPerHour"});
  assert.equal(timeless.metric,"fish"); assert.ok(!timeless.columns.some(c => c.id === "hours"));
});

test("windows include zero-catch clock hours; daily idle is not invented as clock effort", () => {
  const b = book(trip("overnight",{launchTime:"23:30",linesPulledTime:"01:30",catches:[{time:"00:20",quantity:2}]}),
    trip("idle",{launchTime:"00:00",linesPulledTime:"02:00",idleHours:.5,catches:[{time:"00:05",quantity:3}]}));
  const m = run(b,"hour"), v = group(m,"00:00");
  assert.deepEqual([v.fish,v.timedFish,v.hours,v.fishPerHour],[5,2,1,2]);
  assert.equal(group(m,"23:00").fishPerHour,0); assert.equal(group(m,"01:00").hours,.5);
  assert.equal(trendPlot(m.rows,m.metric,"hour").segments.length,2);
});

test("method-specific choices, measured samples and same-date season comparisons", () => {
  const b = book(trip("past",{date:"2025-07-14",method:"Casting",hours:1,catches:[{length:"1 m",species:"Perch",quantity:3}]}),
    trip("later",{date:"2025-07-16",method:"Casting",hours:2}),trip("now",{method:"Casting",hours:2,catches:[{length:"20 in",species:"Perch"},{species:"Perch"}]}));
  const season = run(b,"season",{}, {method:"Casting",date:"season"});
  assert.deepEqual(season.evidence.map(t => t.id),["past","now"]);
  assert.ok(!season.reports.some(x => x.id === "gpsSpeed")); assert.ok(season.reports.some(x => x.id === reportForMethod("Casting")));
  const size = group(run(b,"sizes",{threshold:30}),"Perch");
  assert.equal(size.fish,5); assert.equal(size.measured,2); assert.equal(size.over,50); assert.ok(Math.abs(size.maxLength - 39.37) < .01);
});

test("Surface temperature is available in Trolling comparisons and reads each trip's water temperature", () => {
  const b = book(trip("warm",{waterTemp:"70"}),trip("cool",{waterTemp:"62"}));
  const model = run(b,"waterTemp",{}, {method:"Trolling"});
  assert.ok(model.compareOptions.some(report => report.id === "waterTemp" && report.label === "Surface temperature"));
  assert.deepEqual(model.rows.map(row => row.name),["60–65 °F","70–75 °F"]);

  const blank = run(book(trip("unrecorded")),"gpsSpeed",{}, {method:"Trolling"});
  assert.ok(blank.compareOptions.some(report => report.id === "waterTemp"));
  assert.ok(blank.compareOptions.some(report => report.id === "airTemp"));

  const split = run(book(
    trip("first",{catches:[{direction:"North"}],waterTemp:"70"}),
    trip("second",{catches:[{direction:"North"}]})
  ),"direction",{}, {method:"Trolling"});
  assert.ok(split.splits.some(report => report.id === "waterTemp" && report.label === "Surface temperature"));
});

test("efficiency uses only timed catch share and retired setup fields never become bite observations", () => {
  const b = book(trip("timed",{gearUsed:[line("left","a","07:00","09:00",{gpsSpeed:6,distanceBehind:90}),line("right","b","07:00","09:00")],
    catches:[{setupLineId:"left",time:"08:00",distanceBehind:""}, {setupLineId:"right",time:"08:15"}]}),
    trip("unknown",{catches:[{lureId:"a",quantity:8}],lostFish:[{species:"Perch",quantity:2}]}));
  const v = group(run(b,"lure"),"Spoon A");
  assert.deepEqual([v.fish,v.timedFish,v.timedCatchShare,v.timeShare,v.efficiencyIndex],[9,1,50,50,1]);
  assert.equal(run(b,"gpsSpeed").rows.length,0);
  assert.equal(run(b,"distanceBehind").rows[0].values.fishPerHour,.5);
  assert.equal(group(run(b,"lostSpecies",{}, {species:"Perch"}),"Perch").lost,2);
  assert.equal(group(run(b,"lineTarget"),"Main").fish,2);
  const untimedGear = book(trip("known-lure",{catches:[{lureId:"a",quantity:3}]}));
  assert.equal(run(untimedGear,"lure").metric,"fish");
  assert.equal(group(run(untimedGear,"lure",{metric:"fishPerHour"}),"Spoon A").fishPerHour,null);
  const idle = run(book(trip("idle",{launchTime:"07:00",linesPulledTime:"09:00",idleHours:2})),"location");
  assert.equal(idle.totals.hours,0); assert.equal(idle.totals.fishPerHour,null);
  assert.equal(run(book(trip("unknown")),"location").totals.hours,null);
});

test("moon-window effort crosses midnight and includes the final minute of the rise window", () => {
  const b = book(trip("night",{launchTime:"23:30",linesPulledTime:"02:00",weatherData:{sunMoon:{moonrise:"00:15",moonset:"09:00"}},
    catches:[{time:"01:45",quantity:2},{time:"01:46"}]}));
  const m = run(b,"moonWindow"), near = group(m,"Moonrise"), outside = group(m,"Outside moon windows");
  assert.deepEqual([near.timedFish,outside.timedFish],[2,1]);
  assert.ok(Math.abs(near.hours * 60 - 136) < 1e-8);
  assert.ok(Math.abs(outside.hours * 60 - 14) < 1e-8);
});

test("date and method choices come from completed history; custom dates include both ends and skunks", () => {
  const b = book(trip("first",{date:"2024-02-29",method:"Handlining"}),
    trip("last",{date:"2024-03-01",hours:2,catches:[{quantity:3}]}),trip("outside",{date:"2025-01-01"}),
    trip("draft",{date:"2023-01-01",method:"Casting",isDraft:true}),trip("active",{date:"2026-01-01",method:"Jigging",liveStatus:"active"}));
  b.methods = ["Trolling","Casting","Fly Fishing"];
  assert.deepEqual(statsFilterOptions(b).method,["Handlining","Trolling"]);
  assert.deepEqual(statsDateOptions(b.trips).map(o=>o.id).filter(id=>/^\d{4}$/.test(id)),["2025","2024"]);
  const scope = {date:"custom",from:"2024-02-29",to:"2024-03-01"};
  const m = run(b,"location",{},scope);
  assert.deepEqual(m.trips.map(t=>t.id),["first","last"]);
  assert.equal(m.totals.fish,3);
  assert.equal(run(b,"location",{},{...scope,to:scope.from}).totals.trips,1);
  for (const bad of ["","2024-02-28","2024-02-30"]) {
    const invalid = run(b,"season",{},{...scope,to:bad});
    assert.ok(invalid.dateWindow.error); assert.equal(invalid.evidence.length,0);
  }
  assert.equal(run(b,"location",{},{date:"2025"}).totals.trips,1);
  const overlap = run(b,"season",{},{date:"custom",from:"2024-01-01",to:"2025-12-31"});
  assert.equal(group(overlap,"2024-01-01 to 2025-12-31").trips,3);
  assert.equal(group(overlap,"2023-01-01 to 2024-12-31").trips,2);
});
