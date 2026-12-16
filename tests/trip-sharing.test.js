import assert from "node:assert/strict";
import test from "node:test";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

const controlIds = [
  "shareTripTheme", "shareTripHeadline", "shareTripSubtitle", "shareTripAccent",
  "shareTripBackground", "shareTripTextColor", "shareTripCardBackground", "shareTripPhoto",
  "shareStatLanded", "shareStatMissed", "shareStatBiggest", "shareStatRate", "shareStatHours",
  "shareStatFow", "shareShowTimeline", "shareIncludeMisses", "shareShowConditions",
  "shareShowHighlights", "shareShowNotes", "shareShowBestLure", "shareShowBestFlasher", "shareShowTrackMap",
];
installBrowserEnv(`<!doctype html><html><body>
  ${controlIds.map((id) => `<input id="${id}">`).join("")}
</body></html>`);
for (const id of controlIds) {
  const control = document.querySelector(`#${id}`);
  control.checked = id.startsWith("shareStat");
  control.value = id === "shareTripTheme" ? "deep-water" : id === "shareTripHeadline" ? "Trip report" : "";
}

const { setState } = await import("../static/js/app-state.js");
setState({ settings: {}, lures: [], flashers: [] });
const { shareBestFlashers, shareBestLures, shareBestMethods, shareMetricData, shareReportHtml, shareTextReport } = await import("../static/js/trip-sharing.js");

const unmeasuredTrip = { date: "2026-09-22", launch: "Harbour", catches: [], lostFish: [] };
test("water depth shows a range only when the displayed depths differ", () => {
  const report = (...depths) => String(shareReportHtml({ ...unmeasuredTrip, catches: depths.map(fowCaught => ({ fowCaught })) }));
  assert.match(report(30), /<strong>30<\/strong><span>Water depth/);
  assert.match(report(29.9, 30.2), /<strong>30<\/strong><span>Water depth/);
  assert.match(report(45, 30), /<strong>30–45<\/strong><span>Water depth/);
});

test("share headings use the lake when no launch is recorded and omit missing places", (t) => {
  const headline = document.querySelector("#shareTripHeadline");
  const original = headline.value;
  t.after(() => { headline.value = original; });
  headline.value = "";
  const trip = { ...unmeasuredTrip, launch: "  ", location: "Upper Buckhorn", launchTime: "09:30" };
  const image = String(shareReportHtml(trip));
  assert.match(image, /<h3>Fishing report from Upper Buckhorn<\/h3>/);
  assert.match(image, /class="report-meta">[^<]*0?9:30[^<]* · Upper Buckhorn<\/p>/);
  assert.doesNotMatch(image, /Area Not Logged|Upper Buckhorn · Upper Buckhorn/i);
  assert.match(shareTextReport(trip), /^Fishing report from Upper Buckhorn .*?\n\nFrom Upper Buckhorn, departing at /);

  const noPlace = { ...trip, location: "" };
  assert.match(String(shareReportHtml(noPlace)), /<h3>Fishing report<\/h3>/);
  assert.match(shareTextReport(noPlace), /^Fishing report — .*?\n\nDeparting at /);
  assert.match(String(shareReportHtml({ ...trip, launch: "Harbour" })), /Harbour · Upper Buckhorn<\/p><h3>Fishing report from Harbour<\/h3>/);
});

test("image maps are opt-in, exclude private photos and separate landed and lost locations", () => {
  const toggle = document.querySelector("#shareShowTrackMap");
  const misses = document.querySelector("#shareIncludeMisses");
  const coordinates = { latitude: 43, longitude: -79 };
  const point = { ...coordinates, timestamp: 0, segmentId: "one" };
  const trip = { ...unmeasuredTrip,
    catches: [{ species: "Trout", manualCoordinates: coordinates }],
    lostFish: [{ possibleSpecies: "Pike", coordinates: { ...coordinates, latitude: 43.005 } }],
    track: { points: [point, { ...point, timestamp: 5000, longitude: -79.001 }] }
  };
  assert.doesNotMatch(String(shareReportHtml(trip)), /share-track-map/);
  toggle.checked = true;
  const preview = String(shareReportHtml(trip));
  assert.match(preview, /Track &amp; catch map/);
  assert.match(preview, /<polyline/);
  assert.match(preview, /share-track-legend[\s\S]*>Landed</);
  assert.doesNotMatch(preview, /share-track-legend[\s\S]*>Lost</);
  misses.checked = true;
  assert.match(String(shareReportHtml(trip)), /share-track-legend[\s\S]*>Lost</);
  assert.doesNotMatch(shareTextReport(trip), /track|coordinates/i);
  setState({ settings: { privatePhotoLocations: [{ coordinates, radiusMeters: 200 }] }, lures: [], flashers: [] });
  const photo = { id: "home", coordinates };
  const photoTrip = { ...unmeasuredTrip, coordinates, catches: [{ coordinates, photoLocationId: "home", photos: [photo] }] };
  assert.match(String(shareReportHtml(photoTrip)), /No trip track or catch locations saved/);
  toggle.checked = false;
  misses.checked = false;
  setState({ settings: {}, lures: [], flashers: [] });
});
const unmeasuredReport = shareReportHtml(unmeasuredTrip);
const unmeasuredMetrics = unmeasuredReport.match(/<section class="report-metrics"[^>]*>([\s\S]*?)<\/section>/)?.[1] || "";
assert.strictEqual((unmeasuredMetrics.match(/<div/g) || []).length, 5);
assert.strictEqual(unmeasuredMetrics.includes("Biggest fish"), false);

const measuredTrip = { ...unmeasuredTrip, catches: [{ weight: 2.5, species: "Trout" }] };
const measuredReport = shareReportHtml(measuredTrip);
const measuredMetrics = measuredReport.match(/<section class="report-metrics"[^>]*>([\s\S]*?)<\/section>/)?.[1] || "";
assert.strictEqual((measuredMetrics.match(/<div/g) || []).length, 6);
assert.strictEqual(measuredMetrics.includes("Biggest fish"), true);

test("image highlights only repeat the biggest fish when its metric is disabled", () => {
  const highlights = document.querySelector("#shareShowHighlights");
  const biggest = document.querySelector("#shareStatBiggest");
  highlights.checked = true;
  assert.match(String(shareReportHtml(measuredTrip)), /<strong>[^<]*Trout<\/strong><span>Biggest fish/);
  assert.doesNotMatch(String(shareReportHtml(measuredTrip)), /<dt>Biggest fish<\/dt>/);
  biggest.checked = false;
  assert.match(String(shareReportHtml(measuredTrip)), /<dt>Biggest fish<\/dt><dd>[^<]*Trout<\/dd>/);
  biggest.checked = true;
  assert.match(String(shareReportHtml({ ...unmeasuredTrip, catches: [{ species: "Trout" }] })), /Size not logged/);
  assert.match(String(shareReportHtml({ ...unmeasuredTrip, catches: [{ weight: 5 }] })), /<strong>[^<]*Fish<\/strong><span>Biggest fish/);
  highlights.checked = false;
});

const timingReport = shareTextReport({
  ...unmeasuredTrip,
  launchTime: "08:00",
  linesPulledTime: "12:00",
});
assert.match(timingReport, /8:00|08:00/);
assert.strictEqual(timingReport.includes("12:00"), true);

test("share image and text totals honor grouped fish, including zero and missing quantities", () => {
  document.querySelector("#shareShowHighlights").checked = true;
  document.querySelector("#shareShowTimeline").checked = true;
  const trip = {
    ...unmeasuredTrip,
    catches: [{ species: "Trout", quantity: 4 }, { species: "Perch" }, { species: "Salmon", quantity: 0 }],
    lostFish: [{ possibleSpecies: "Trout", quantity: 2 }],
    launchTime: "06:00",
    linesPulledTime: "08:00"
  };
  const image = String(shareReportHtml(trip));
  assert.match(image, /<strong>5<\/strong><span>Landed/);
  assert.match(image, /<strong>2<\/strong><span>Lost/);
  assert.match(image, /<strong>2\.5<\/strong><span>Fish \/ hr/);
  assert.match(image, /<td>Trout<\/td><td>4<\/td>/);
  assert.doesNotMatch(image, /<td>Salmon<\/td><td>\d+<\/td><\/tr>/);
  assert.match(shareTextReport(trip), /Finished 5 out of 7 over 2 hours\./);
});

test("shared reports rank linked trolling gear by quantity and resolve cheater catches", () => {
  setState({ settings: {},
    lures: [{ id: "main", name: "Main spoon" }, { id: "cheater", name: "Cheater spoon" }],
    flashers: [{ id: "flasher", name: "Silver flasher" }, { id: "unused", name: "Other flasher" }]
  });

  const trip = {
    ...unmeasuredTrip,
    method: "Trolling",
    gearUsed: [{ id: "line", lureId: "main", flasherId: "flasher", cheaterLureId: "cheater", presentation: "Downrigger" }],
    catches: [
      { setupLineId: "line", setupLineTarget: "cheater", quantity: 5, species: "Trout", flasherId: "unused" },
      { setupLineId: "line", species: "Trout" },
      { setupLineId: "line", species: "Trout" }
    ]
  };
  assert.deepEqual(shareBestLures(trip), ["Cheater spoon"]);
  assert.deepEqual(shareBestFlashers(trip), ["Silver flasher"]);
  assert.deepEqual(shareBestMethods(trip), ["Cheater"]);
  assert.match(String(shareReportHtml(trip)), /<td>Cheater<\/td>[\s\S]*?<td>Cheater spoon<\/td>\s*<td>—<\/td>/);
});

test("image reports count named species and released quantities and retain long timelines", () => {
  document.querySelector("#shareShowTimeline").checked = true;
  document.querySelector("#shareShowHighlights").checked = true;
  const trip = {
    ...unmeasuredTrip,
    catches: [
      { species: "Trout", quantity: 3, released: true },
      { species: " trout " },
      { species: "", released: true },
      { species: "Salmon", quantity: 0, released: true },
      ...Array.from({ length: 60 }, (_, i) => ({ species: `Perch ${i}` })),
    ],
    lostFish: [{ possibleSpecies: "Pike" }],
  };
  const metrics = shareMetricData(trip);
  assert.equal(metrics.released, 4);
  assert.equal(metrics.species, 61);
  const image = String(shareReportHtml(trip));
  assert.match(image, /Perch 59/);
  assert.doesNotMatch(image, /report-masthead/);
  assert.doesNotMatch(image, /No landed fish/);
  assert.match(image, /Size not logged/);
});
