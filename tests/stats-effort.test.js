import test from "node:test";
import assert from "node:assert/strict";
import { basicStatsTables, buildBasicStats, effortHeatmap } from "../static/js/stats-workbench-model.js";

const start = Date.parse("2026-07-02T03:59:00Z");
const fix = (seconds,latitude = 43,longitude = -79,segmentId = "one") => ({
  latitude,longitude,timestamp:start + seconds * 1000,segmentId,accuracyMeters:4
});
const trip = (id, points, patch = {}) => ({
  id, date:"2026-07-01",launchTime:"23:59",linesPulledTime:"00:10",location:"Lake",method:"Trolling",targetSpecies:"Trout",
  gearUsed:[],catches:[],lostFish:[],track:{ points,utcOffsetMinutes:-240 },...patch
});
const book = (...trips) => ({
  trips, spots:[{id:"reef",name:"Reef",coordinates:{latitude:43,longitude:-79},radiusMeters:50}],
  drifts:[{id:"channel",name:"Channel",polygon:[
    {latitude:42.999,longitude:-79.001},{latitude:42.999,longitude:-78.999},
    {latitude:43.001,longitude:-78.999},{latitude:43.001,longitude:-79.001}
  ]}],
  lures:[{id:"blue",name:"Blue"},{id:"gold",name:"Gold"},{id:"red",name:"Red"}]
});
const rod = (id,side,lureId = "blue") => ({id,side,lureId,startTime:"23:59",endTime:"00:10",presentation:"Downrigger"});

test("only measured effort counts, including stationary and fishless intervals across midnight", () => {
  const points = [fix(0),fix(60),fix(180,43,-79,"two"),fix(240,43,-79,"two"),fix(420,43,-79,"two"),fix(480,43,-79,"two")];
  const b = book(trip("one",points,{
    gearUsed:[rod("left","Port"),rod("right","Starboard")],
    catches:[{time:"23:59",species:"Trout",quantity:3,length:"20 in",weight:"2 lb"},
      {time:"00:00",quantity:15},{time:"00:02",species:"Perch"},{time:"00:04",quantity:10}],
    lostFish:[{time:"00:06",quantity:2}]
  }),trip("active",points,{liveStatus:"active"}),trip("draft",points,{isDraft:true}));
  const model = buildBasicStats(b);
  const row = model.effort().spots[0];
  assert.deepEqual([row.hours,row.fish,row.lost,row.rate,row.trips],[0.05,4,2,80,1]);
  assert.deepEqual([row.measured,row.meanLength,row.weighed,row.meanWeight],[1,20,1,2]);
  assert.equal(model.effort().quality.find(r => r.name === "Trips with GPS gaps").missing,1);
  assert.equal(buildBasicStats(b,{species:"Pike"}).effort().spots[0].rate,0);
  assert.deepEqual(effortHeatmap(b,{year:"2025"}),[]);
  const [cell] = effortHeatmap(b,{species:"Trout"});
  assert.deepEqual([cell.minutes,cell.fish,cell.rate],[3,3,60]);
  assert.deepEqual(effortHeatmap(b,{tripId:"active"}),[]);
});

test("boundary crossings split time between cells, measured drifts and circular spots", () => {
  const points = [fix(0,43,-79.002),fix(120,43,-78.998)];
  const b = book(trip("drift",points,{method:"Drifting",catches:[{time:"00:00",species:"Trout"}]}),trip("circle",points));
  const result = buildBasicStats(b).effort();
  assert.ok(Math.abs(result.drifts[0].hours * 60 - 1) < 1e-7);
  assert.equal(result.drifts[0].fish,1);
  assert.ok(Math.abs(result.spots[0].hours * 3600 - 36.89) < 0.1);
  assert.equal(result.spots[0].fish,0);
  const cells = effortHeatmap(b,{method:"Drifting"});
  assert.deepEqual(cells.map(r => [Math.round(r.minutes * 60),r.fish]),[[30,0],[60,1],[30,0]]);
  assert.notEqual(cells[0].color,cells[1].color);
  b.spots[0] = {...b.spots[0],boundaryType:"polygon",polygon:b.drifts[0].polygon};
  assert.ok(Math.abs(buildBasicStats(b).effort().spots[0].hours * 60 - 1) < 1e-7);
});

test("legacy routes use the recorded weather zone, clip to rods and reject unallocated idle time", () => {
  const t = trip("legacy",[fix(0),fix(60),fix(120)],{
    weatherData:{timezone:"America/Toronto"}, linesPulledTime:"00:01",
    gearUsed:[{...rod("a","Port"),startTime:"00:00"}],
    catches:[{time:"23:59",quantity:7},{time:"00:00",manualCoordinates:fix(60,43.2)}]
  });
  delete t.track.utcOffsetMinutes;
  const [cell] = effortHeatmap(book(t));
  assert.equal(cell.minutes,1);
  assert.equal(cell.fish,0);
  t.idleHours = 1.75 / 60;
  assert.deepEqual(effortHeatmap(book(t)),[]);
  assert.equal(buildBasicStats(book(t)).effort().quality.find(r => r.name === "Trips with conflicting idle time").missing,1);
});

test("turn direction reverses rod positions; cheaters, missing rods, straight north and gaps do not inflate exposure", () => {
  const rods = [{...rod("left","Port"),hasCheater:true,cheaterLureId:"red"},rod("right","Starboard"),rod("middle","Center")];
  const turn = (id,x) => trip(id,[fix(0,42.9998),fix(60),fix(120,43,x)],{ gearUsed:rods,
    catches:[{setupLineId:"left",time:"00:00",quantity:2,setupLineTarget:"cheater"},{time:"00:00",quantity:8},
      {time:"00:00",setupLineId:"middle"},{time:"00:00",setupLineId:"right",strikeTimestamp:start+115000}],
    lostFish:[{setupLineId:"right",time:"00:00"}] });
  const left = turn("left",-79.0003), right = turn("right",-78.9997);
  const straight = trip("north",[fix(0,42.9998,-78.99999),fix(60),fix(120,43.0002,-78.99999)],{gearUsed:rods});
  const gap = trip("pause",[fix(0,42.9998),fix(60),fix(120,43,-79.0003,"other")],{gearUsed:rods});
  const inside = trips => buildBasicStats(book(...trips)).effort().turns.find(r => r.name === "Inside");
  assert.equal(inside([left]).fish,2);
  assert.equal(inside([right]).lost,1);
  assert.equal(inside([straight,gap]),undefined);
  const rows = buildBasicStats(book(left,right,straight,gap)).effort().turns;
  assert.deepEqual(rows.map(r => [r.hours*60,r.fish,r.lost,r.strikes,r.strikeRate]),[[2,2,1,3,90],[2,2,1,3,90]]);
});

test("quality flags invalid fixes, partial rods, unmatched strikes and grouped fish with only one measurement", () => {
  const points = [fix(0),{...fix(10),accuracyMeters:200},fix(30),fix(29),fix(60),fix(61,44)];
  const b = book(trip("gaps",points,{gearUsed:[{id:"old"}],catches:[{quantity:3,weight:2}]}));
  const model = buildBasicStats(b), effort = model.effort();
  const flags = Object.fromEntries(effort.quality.map(r => [r.name,r.missing]));
  assert.equal(flags["Questionable GPS fixes"],3);
  assert.equal(flags["Rods without timed exposure"],1);
  assert.equal(flags["Strikes without a linked rod"],3);
  assert.equal(flags["Fish without weight"],2);
  assert.equal(flags["Fish without length"],3);
  assert.deepEqual(effort.spots,[]);
  assert.deepEqual(effortHeatmap(b),[]);
  assert.deepEqual(effort.spread.rows,[]);
  assert.match(basicStatsTables(model).find(t => t.id === "spotEffort").empty,/Settings/);
});

test("Bayesian rankings preserve raw leaders while the spread holds out a trial and excludes unlike trips", () => {
  const history = Array.from({length:50},(_,i) => trip(String(i),[],{
    launchTime:"08:00",linesPulledTime:"09:00",gearUsed:[{...rod("a","Port"),startTime:"08:00",endTime:"09:00"}],
    catches:[{setupLineId:"a",time:"08:15"}]
  }));
  const trial = trip("test",[],{gearUsed:[{...rod("b","Starboard","gold"),startTime:"08:00",endTime:"08:20"}],
    catches:[{setupLineId:"b",time:"08:05",quantity:3},{setupLineId:"b",time:"09:00",quantity:6}]});
  const b = book(...history,trial,trip("elsewhere",[],{location:"River",gearUsed:[rod("c","Port","red")]}));
  const tables = basicStatsTables(buildBasicStats(b));
  const rows = id => tables.find(t => t.id === id).rows;
  assert.equal(rows("lureRates")[0].name,"Gold");
  assert.equal(rows("bayesianLures")[0].name,"Blue");
  assert.deepEqual(rows("bayesianLures")[1].values.slice(1,3),["9","3"]);
  assert.deepEqual(rows("spread").map(r => [r.name,r.detail]),[["Blue · Downrigger","Core rod"],["Gold · Downrigger","Test rod"]]);
  assert.deepEqual(buildBasicStats(b,{method:"Casting"}).effort().lures,[]);
});

test("the requested rod count changes the core while preserving a trial and distinct setups", () => {
  const b = book();
  const options = ["A","B","C","D","E","F"];
  b.lures = options.map(name => ({id:name,name}));
  for (let n = 0; n < 3; n++) {
    const names = options.slice(0,n === 0 ? 5 : 4);
    b.trips.push(trip(String(n),[],{
      weather:"Rain",waterTemp:50,waterClarity:"Clear",
      gearUsed:names.map(id => ({...rod(id,"Port",id),durationHours:2,startTime:"",endTime:""})),
      catches:names.map((id,i) => ({setupLineId:id,quantity:6-i}))
    }));
  }
  b.trips.push(trip("unlike",[],{weather:"Sunny",waterTemp:75,waterClarity:"Muddy",gearUsed:[rod("F","Port","F")],
    catches:[{setupLineId:"F",quantity:100}]}));
  const model = buildBasicStats(b);
  const rows = model.effort().spread.rows;
  assert.deepEqual(rows.map(r => r.name[0]),["A","B","C","E"]);
  assert.deepEqual(rows.map(r => r.detail),["Core rod","Core rod","Core rod","Test rod"]);
  const spread = count => basicStatsTables(model,true,Infinity,{},count).find(t => t.id === "spread");
  assert.deepEqual(spread("1").rows.map(r => [r.name[0],r.detail]),[["A","Core rod"]]);
  assert.deepEqual(spread(2).rows.map(r => [r.name[0],r.detail]),[["A","Core rod"],["E","Test rod"]]);
  assert.deepEqual(spread("5").rows.map(r => r.name[0]),["A","B","C","D","E"]);
  assert.equal(spread(12).total,5);
  for (const input of ["","0","-1","1.5","1e2","9007199254740992"]) {
    assert.match(spread(input).error,/whole number/);
    assert.equal(spread(input).total,0);
  }
  assert.equal(spread(3).total,3);
});

test("one rod uses a trial only until a proven setup is available", () => {
  const trips = Array.from({length:3},(_,i) => trip(String(i),[],{
    gearUsed:[rod("a","Port"),rod("b","Starboard","gold")].map(r => ({...r,durationHours:2,startTime:"",endTime:""})),
    catches:[{setupLineId:"a",quantity:2},{setupLineId:"b"}]
  }));
  const first = buildBasicStats(book(trips[0])).effort(1).spread;
  assert.deepEqual(first.rows.map(r => [r.name,r.detail]),[["Blue · Downrigger","Test rod"]]);
  const model = buildBasicStats(book(...trips));
  assert.deepEqual(model.effort(2).spread.rows.map(r => r.detail),["Core rod","Test rod"]);
  assert.deepEqual(model.effort(1).spread.rows.map(r => [r.name,r.detail]),[["Blue · Downrigger","Core rod"]]);
});

test("spread goals select different rods before slicing, using only attributable landed measurements", () => {
  const trips = Array.from({length:3},(_,i) => trip(String(i),[],{
    launchTime:"08:00",linesPulledTime:"10:00",
    gearUsed:["blue","gold","red"].map(id => ({...rod(id,"Port",id),startTime:"08:00",endTime:"10:00"})),
    catches:[
      {setupLineId:"blue",quantity:10,length:"10 in"},
      {setupLineId:"gold",length:"76.2 cm"},
      {setupLineId:"red",quantity:8,length:"26 in"},
      {setupLineId:"blue",time:"10:30",length:"100 in"}
    ],
    lostFish:[{setupLineId:"blue",length:"99 in"}]
  }));
  const b = book(...trips);
  const model = buildBasicStats(b);
  const pick = goal => model.effort(1,goal).spread.rows[0];
  assert.equal(pick("numbers").name,"Blue · Downrigger");
  assert.equal(pick("size").name,"Gold · Downrigger");
  assert.equal(pick("mix").name,"Red · Downrigger");
  assert.equal(pick().name,"Blue · Downrigger");
  assert.equal(pick("size").samples,3);
  assert.ok(Math.abs(pick("size").adjustedSize - 26) < 1e-8);
  const [big,medium,small] = model.effort(3,"size").spread.rows;
  assert.deepEqual([small.fish,small.samples,small.average],[30,3,10]);
  assert.deepEqual([big.detail,medium.detail,small.detail],["Core rod","Core rod","Test rod"]);
  assert.equal(pick("mix").mixScore,50 * (medium.adjusted / small.adjusted + medium.adjustedSize / big.adjustedSize));
  b.settings = {units:{fishLength:"cm"}};
  const metric = buildBasicStats(b).effort(1,"mix").spread.rows[0];
  assert.equal(metric.name,pick("mix").name);
  assert.ok(Math.abs(metric.mixScore - pick("mix").mixScore) < 1e-8);
});

test("size and mix use the best-covered measurement and keep the goal switch available without measurements", () => {
  const b = book(trip("one",[],{
    gearUsed:["blue","gold","red"].map(id => rod(id,"Port",id)),
    catches:[{setupLineId:"blue",weight:"2 kg"},{setupLineId:"gold",weight:"5 lb",length:23},{setupLineId:"red",quantity:12}]
  }));
  const model = buildBasicStats(b);
  const size = basicStatsTables(model,true,5,{},4,"size").find(t => t.id === "spread");
  assert.equal(size.columns[1],"Adjusted weight (lb)");
  assert.deepEqual(size.rows.map(r => r.name),["Gold · Downrigger","Blue · Downrigger"]);
  assert.equal(size.rows[1].values[1],"4.41");
  b.trips[0].catches = [{setupLineId:"red",length:0,weight:"unknown"}];
  const missing = buildBasicStats(b);
  for (const goal of ["size","mix"]) {
    const spread = basicStatsTables(missing,true,5,{},4,goal).find(t => t.id === "spread");
    assert.equal(spread.total,0);
    assert.match(spread.empty,/length or weight/);
  }
  assert.equal(missing.effort(1,"numbers").spread.rows[0].name,"Red · Downrigger");
});
