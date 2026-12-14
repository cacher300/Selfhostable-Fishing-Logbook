import assert from "node:assert/strict";
import test from "node:test";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

const controlIds = [
  "shareTripTheme", "shareTripHeadline", "shareTripSubtitle", "shareTripAccent",
  "shareTripBackground", "shareTripTextColor", "shareTripCardBackground", "shareTripPhoto",
  "shareStatLanded", "shareStatMissed", "shareStatBiggest", "shareStatRate", "shareStatHours",
  "shareStatFow", "shareShowTimeline", "shareIncludeMisses", "shareShowConditions",
  "shareShowHighlights", "shareShowNotes", "shareShowBestLure", "shareShowBestFlasher",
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
const { shareBestFlashers, shareBestLures, shareBestMethods, shareReportHtml, shareTextReport } = await import("../static/js/trip-sharing.js");

const unmeasuredTrip = { date: "2026-09-22", launch: "Harbour", catches: [], lostFish: [] };
const unmeasuredReport = shareReportHtml(unmeasuredTrip);
const unmeasuredMetrics = unmeasuredReport.match(/<section class="report-metrics"[^>]*>([\s\S]*?)<\/section>/)?.[1] || "";
assert.strictEqual((unmeasuredMetrics.match(/<div/g) || []).length, 5);
assert.strictEqual(unmeasuredMetrics.includes("Biggest fish"), false);

const measuredTrip = { ...unmeasuredTrip, catches: [{ weight: 2.5, species: "Trout" }] };
const measuredReport = shareReportHtml(measuredTrip);
const measuredMetrics = measuredReport.match(/<section class="report-metrics"[^>]*>([\s\S]*?)<\/section>/)?.[1] || "";
assert.strictEqual((measuredMetrics.match(/<div/g) || []).length, 6);
assert.strictEqual(measuredMetrics.includes("Biggest fish"), true);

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
