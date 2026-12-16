import assert from "node:assert/strict";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

installBrowserEnv();
const { compareTripsByDateTime, fishingDateMetrics, todayDayNumber, totalCaught } = await import("../static/js/dashboard.js");
const { shareEventRecords } = await import("../static/js/trip-sharing.js");

const date = offset => new Date((todayDayNumber() + offset) * 86400000).toISOString().slice(0, 10);
assert.equal(fishingDateMetrics([{ date: date(-7) }, { date: date(1) }]).daysSinceLastTrip, 7);
assert.equal(fishingDateMetrics([{ date: date(1) }]).daysSinceLastTrip, null);
const overnight = { launchTime: "22:00", linesPulledTime: "01:00", catches: [{ time: "00:15", quantity: "1,000" }, { time: "23:45" }] };
assert.deepEqual(shareEventRecords(overnight, true).map(item => item.time), ["23:45", "00:15"]);
assert.equal(totalCaught(overnight), 1001);

const laterTrip = { id: "later", date: "2026-09-13", launchTime: "14:30" };
const earlierTrip = { id: "earlier", date: "2026-09-13", launchTime: "06:15" };

assert.deepEqual(
  [earlierTrip, laterTrip].sort((a, b) => compareTripsByDateTime(a, b, "desc")).map((trip) => trip.id),
  ["later", "earlier"],
);

assert.deepEqual(
  [laterTrip, earlierTrip].sort((a, b) => compareTripsByDateTime(a, b, "asc")).map((trip) => trip.id),
  ["earlier", "later"],
);

assert.deepEqual(
  [
    { id: "early-start", date: "2026-09-13", launchTime: "05:00" },
    laterTrip,
  ].sort((a, b) => compareTripsByDateTime(a, b, "desc")).map((trip) => trip.id),
  ["later", "early-start"],
);
