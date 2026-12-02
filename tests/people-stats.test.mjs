import assert from "node:assert/strict";
import test from "node:test";
import { peopleStats, personLandingRate } from "../static/js/people-stats.js";

test("person cards separate attendance, weighted outcomes and trip scope by ID", () => {
  const first = { id: "p1", name: "Sam", photo: { filename: "new.jpg" } };
  const second = { id: "p2", name: "Sam" };
  const history = { id: "one", people: [{ ...first, photo: { filename: "old.jpg" } }, second],
    gearUsed: [{ id: "line", personId: first.id }], catches: [
      { setupLineId: "line", quantity: 3 }, { setupLineId: "line", personId: second.id },
      { quantity: 12 }, { personId: first.id, quantity: 0 },
    ], lostFish: [{ setupLineId: "line", quantity: 2 }] };
  const profiles = peopleStats({ people: [first, { id: "never", name: "Pat" }], trips: [
    history, { id: "two", people: [first] }, { ...history, id: "draft", isDraft: true },
    { ...history, liveStatus: "active" }, { ...history, liveStatus: "paused", linesPulledTime: "04:00" },
    { ...history, liveEvents: [{ kind: "trip-started" }] },
  ] }, "one");
  assert.equal(profiles.get("p1").person, first);
  assert.deepEqual(profiles.get("p1").thisTrip, { trips: 1, landed: 3, lost: 2 });
  assert.deepEqual(profiles.get("p1").overall, { trips: 2, landed: 3, lost: 2 });
  assert.deepEqual(profiles.get("p2").overall, { trips: 1, landed: 1, lost: 0 });
  assert.equal(personLandingRate(profiles.get("p1").thisTrip), "60%");
  assert.equal(personLandingRate(profiles.get("never").overall), "—");
  assert.equal(profiles.get("never").thisTrip, null);
});
