import assert from "node:assert/strict";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

installBrowserEnv();
const { setMapUnitSystem } = await import("../static/js/app-units.js");
const { stationSparklineHtml } = await import("../static/js/great-lakes-points.js");
const {
  riverChangeLabel, riverMarkerHtml, riverMarkerTitle, riverMarkerTrend, riverNotes, riverPopupHtml,
  riverSeriesHtml, riverValueLabel, riversStatusMessage
} = await import("../static/js/rivers.js");

const now = Date.parse("2026-11-20T15:00:00Z");
const credit = {
  id: "credit-river", name: "Credit River", lake: "Ontario", country: "CA", region: "Mississauga",
  latitude: 43.553, longitude: -79.586, measures: ["flow", "level", "temperature"], flags: [], note: "",
  gauges: [{ agency: "ECCC", id: "02HB029", name: "Credit River at Mississauga", latitude: 43.58, longitude: -79.62, kmToMouth: 6.2, url: "https://wateroffice.ec.gc.ca/report/real_time_e.html?stn=02HB029" }],
  readings: {
    flow: { value: 11.5, unit: "m3/s", observedAt: "2026-11-20T14:40:00Z", gaugeId: "02HB029", change24h: 2.3, trend: "rising" },
    level: { value: 0.842, unit: "m", observedAt: "2026-11-20T14:40:00Z", gaugeId: "02HB029", change24h: -0.01, trend: "steady" }
  }
};

setMapUnitSystem("metric");
assert.equal(riverValueLabel("flow", 11.5), "11.5 m³/s");
assert.equal(riverValueLabel("flow", 0.234), "0.23 m³/s");
assert.equal(riverValueLabel("level", 0.842), "0.84 m");
assert.equal(riverValueLabel("temperature", 6.24), "6.2 °C");
assert.equal(riverValueLabel("turbidity", 4.26), "4.3 FNU");
assert.equal(riverChangeLabel("flow", credit.readings.flow), "+25%");
assert.equal(riverChangeLabel("level", credit.readings.level), "−0.01 m");
localStorage.setItem("fishing-logbook-language", "fr");
assert.equal(riverChangeLabel("level", credit.readings.level), "−0,01 m");
assert.equal(riverChangeLabel("level", { value: 1, change24h: 0.002 }), "±0 m");
localStorage.removeItem("fishing-logbook-language");
assert.equal(riverChangeLabel("temperature", { value: 5, change24h: 0 }), "±0 °C");
assert.match(String(riverPopupHtml(credit, now)), /~6 km upstream/);

setMapUnitSystem("nautical");
assert.equal(riverValueLabel("flow", 11.5), "406 cfs");
assert.match(String(riverPopupHtml(credit, now)), /~3 nmi upstream/);

setMapUnitSystem("imperial");
assert.equal(riverValueLabel("flow", 11.5), "406 cfs");
assert.equal(riverValueLabel("level", 0.842), "2.76 ft");
assert.equal(riverValueLabel("temperature", 6.24), "43.2 °F");
assert.equal(riverChangeLabel("temperature", { value: 6, change24h: -1 }), "−1.8 °F");
// A flow rising from nothing has no percentage, so the amount is shown.
assert.equal(riverChangeLabel("flow", { value: 0.5, change24h: 0.5 }), "+17.7 cfs");

assert.deepEqual(riverMarkerTrend(credit, now), { kind: "flow", trend: "rising" });
const marker = String(riverMarkerHtml(credit, now));
assert.match(marker, /great-lakes-river is-rising/);
assert.match(marker, /rotate\(0deg\)/);
assert.doesNotMatch(marker, /is-level-only|is-proxy/);
assert.equal(riverMarkerTitle(credit, now), "Credit River: flow 406 cfs, rising");

// Level stands in for flow when a river has no flow gauge; old readings grey the marker.
const levelOnly = { ...credit, measures: ["level"], flags: ["proxy"], note: "proxy: Mindemoya Lake level (no river gauge)",
  readings: { level: { ...credit.readings.level, trend: "falling" } } };
assert.match(String(riverMarkerHtml(levelOnly, now)), /is-falling is-level-only is-proxy/);
assert.match(String(riverMarkerHtml(credit, now + 49 * 3600000)), /is-none[\s\S]+great-lakes-river-wave/);
assert.match(riverMarkerTitle(credit, now + 49 * 3600000), /no recent gauge readings/);
assert.deepEqual(riverNotes(levelOnly), [
  "Approximate: Mindemoya Lake level (no river gauge).",
  "Water level only: no flow gauge reports on this river."
]);

const popup = String(riverPopupHtml(credit, now));
assert.equal((popup.match(/role="listitem"/g) || []).length, 2, "missing measurements are left out");
assert.doesNotMatch(popup, /Turbidity|Water temp/);
assert.match(popup, /Credit River at Mississauga<\/a>, ~4 mi upstream · measured 20 min ago/);
assert.match(popup, /Data: Water Survey of Canada/);
assert.match(popup, /↑ \+25%/);

// Two gauges: each line names the measurements it supplied.
const split = { ...credit, gauges: [...credit.gauges, { agency: "USGS", id: "04165500", name: "Clinton River at Moravian Drive", kmToMouth: 0.4, url: "https://waterdata.usgs.gov/monitoring-location/USGS-04165500/" }],
  readings: { ...credit.readings, turbidity: { value: 12, unit: "FNU", observedAt: "2026-11-20T13:00:00Z", gaugeId: "04165500" } } };
const splitPopup = String(riverPopupHtml(split, now));
assert.match(splitPopup, /Turbidity: <a[^>]+>Clinton River at Moravian Drive<\/a>, at the mouth · measured 2 h ago/);
assert.match(splitPopup, /Data: Water Survey of Canada and USGS/);

const quiet = String(riverPopupHtml({ ...credit, readings: {}, name: "<img src=x onerror=alert(1)>" }, now));
assert.match(quiet, /No recent gauge readings/);
assert.doesNotMatch(quiet, /<img|data-gl-river-history/);

const week = String(riverSeriesHtml({ series: { flow: { unit: "m3/s", points: [["2026-11-19T00:00:00Z", 9], ["2026-11-20T00:00:00Z", 11.5]] } } }, stationSparklineHtml));
assert.match(week, /Past 7 days[\s\S]+Flow[\s\S]+406 cfs/);
assert.match(String(riverSeriesHtml({ series: {} }, stationSparklineHtml)), /No readings from the past week/);

assert.equal(riversStatusMessage({ rivers: [credit, { ...credit, readings: {} }] }, now), "2 river mouths; 1 with gauge readings from the past 48 hours.");
assert.match(riversStatusMessage({ rivers: [credit], stale: true }, now), /delayed/);
