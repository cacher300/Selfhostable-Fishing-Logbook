import assert from "node:assert/strict";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

installBrowserEnv();
const { defaults } = await import("../static/js/app-defaults.js");
const { setState } = await import("../static/js/app-state.js");
const { renderReportLiveLog, reportLiveEvents } = await import("../static/js/trip-report.js");
const { renderCatchDetailPopout } = await import("../static/js/trip-summary.js");
const { downsampleTrackSegments, renderReportTrack, tripTrackSegments } = await import("../static/js/trip-track.js");
setState(structuredClone(defaults));

for (const gender of [undefined, "", "unknown", " UNKNOWN ", "invalid", "male", "female"]) {
  const fish = { species: "Trout", time: "12:00", released: true, gender, photos: [] };
  const detailTrip = { method: "Casting", gearUsed: [], catches: [fish], lostFish: [] };
  const markup = String(renderCatchDetailPopout(detailTrip, fish, 0, 0));
  if (gender === "male" || gender === "female") {
    assert.match(markup, new RegExp(`Gender: ${gender === "male" ? "Male" : "Female"}`));
  } else {
    assert.doesNotMatch(markup, /Gender:/);
  }
  assert.match(markup, /Released/);
  assert.equal(fish.gender, gender, "displaying a catch does not change its saved gender");
}

const mobileTrip = {
  liveStatus: "completed",
  liveEvents: [
    { id: "e3", kind: "catch", time: "07:15", title: "Lake Trout landed", detail: "Port Rigger", coordinates: { latitude: 43.25, longitude: -79.1 } },
    { id: "e1", kind: "trip-started", time: "06:02", title: "Trip started", detail: "Lake Ontario · Trolling" },
    { id: "e2", kind: "paused", time: "06:40", title: "Trip paused" },
    { id: "e4", kind: "location-changed", time: "07:30", title: "Location updated", detail: "43.25000, -79.10000", coordinates: { latitude: 43.25, longitude: -79.1 } },
    { id: "e5", kind: "trip-ended", time: "11:00", title: "Trip ended", detail: "1 landed · 0 lost" },
  ],
};

assert.deepEqual(reportLiveEvents(mobileTrip).map((event) => event.id), ["e1", "e2", "e3", "e4", "e5"]);

const markup = String(renderReportLiveLog(mobileTrip));
assert.match(markup, /Live trip log/);
assert.doesNotMatch(markup, /Recording completed/);
assert.match(markup, /Lake Trout landed/);
assert.match(markup, />Paused</);
assert.equal(markup.match(/43\.25000, -79\.10000/g).length, 2, "location events do not repeat coordinates already in their detail");
assert.ok(markup.indexOf("Trip started") < markup.indexOf("Trip ended"));

assert.equal(String(renderReportLiveLog({})), "");
assert.equal(String(renderReportLiveLog({ liveEvents: [] })), "");

const point = { latitude: 43, longitude: -79, timestamp: 1, segmentId: "a" };
const route = { liveStatus: "completed", track: { points: [
  point, null, { ...point, latitude: 110 }, { ...point, timestamp: 60_001, latitude: 43.005 },
  { ...point, timestamp: 120_001, latitude: 43.01 }, { ...point, timestamp: 240_002, latitude: 44 },
  { ...point, timestamp: 240_003, latitude: 45, segmentId: "b" }
] } };
const savedRoute = structuredClone(route);
const segments = tripTrackSegments(route);
assert.deepEqual(segments.map(segment => segment.length), [3, 1, 1]);
assert.deepEqual(downsampleTrackSegments(segments, 2)[0], [point, route.track.points[4]]);
assert.match(String(renderReportTrack(route)), /1\.11 km/);
assert.match(String(renderReportTrack({ track: { points: [point] } })), /Not enough GPS data/);
assert.equal(renderReportTrack({ ...route, liveStatus: "paused" }), "");
assert.equal(renderReportTrack({ track: { points: "invalid" } }), "");
setState({ ...structuredClone(defaults), settings: { units: { distance: "mi" } } });
assert.match(String(renderReportTrack(route)), /0\.69 mi/);
assert.deepEqual(route, savedRoute);
setState(structuredClone(defaults));

const trip = { liveStatus: "completed", liveEvents: [
  { id: "end", kind: "trip-ended", time: "01:00", title: "Trip ended" },
  { id: "start", kind: "trip-started", time: "23:00", title: "Trip started" },
  { id: "fish", kind: "catch", time: "00:15", title: "Trout landed" },
  { id: "same", kind: "note", time: "00:15", title: "Same minute" },
  { id: "unknown", kind: "note", title: "No time" }
] };
const before = structuredClone(trip);
assert.deepEqual(reportLiveEvents(trip).map(event => event.id), ["start", "fish", "same", "end", "unknown"]);
assert.deepEqual(trip, before, "sorting never changes the imported document");
const overnightMarkup = String(renderReportLiveLog(trip));
assert.ok(overnightMarkup.indexOf("Trip started") < overnightMarkup.indexOf("Trout landed"));
assert.ok(overnightMarkup.indexOf("Trout landed") < overnightMarkup.indexOf("Trip ended"));
assert.doesNotMatch(overnightMarkup, /Recording completed/);
assert.deepEqual(reportLiveEvents({ launchTime: "22:00", liveEvents: trip.liveEvents.filter(e => e.id !== "start") }).map(e => e.id), ["fish", "same", "end", "unknown"]);
assert.deepEqual(reportLiveEvents({ liveEvents: [{ kind: "catch", time: "09:00" }, { kind: "note", time: "08:00" }] }).map(e => e.time), ["08:00", "09:00"]);
assert.equal(String(renderReportLiveLog({})), "");
