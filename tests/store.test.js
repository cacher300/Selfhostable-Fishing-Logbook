import assert from "node:assert/strict";
import { installBrowserEnv, okJson, setFetch } from "./helpers/browser-env.mjs";

installBrowserEnv();
const { defaults } = await import("../static/js/app-defaults.js");
const appState = await import("../static/js/app-state.js");
const { commit, exclusive, replaceState } = await import("../static/js/store.js");
const { deleteLaunch, deleteLocation, saveLocation } = await import("../static/js/actions.js");

function validDocument(overrides = {}) {
  return {
    ...structuredClone(defaults),
    trips: [],
    ...overrides,
  };
}

{
  const coordinates = { latitude: 43, longitude: -79 };
  const ramp = { id: "ramp", name: "Ramp", coordinates };
  const lake = { id: "lake", name: "Lake", coordinates, launches: [ramp, { ...ramp, id: "dock", name: "Dock" }] };
  const other = { id: "other", name: "Other", coordinates, launches: [ramp] };
  replaceState(validDocument({
    locations: [lake, other],
    spots: [{ id: "spot", name: "Spot", lake: "Lake", coordinates, radiusMeters: 100 }],
    drifts: [{ id: "drift", name: "Drift", waterbody: "Lake", polygon: [coordinates, { ...coordinates, latitude: 44 }, { ...coordinates, longitude: -80 }] }],
    trips: [
      { id: "linked", locationId: "lake", location: "Old", launchId: "ramp", launch: "Ramp" },
      { id: "legacy", location: " lake ", launch: " RAMP " },
      { id: "elsewhere", locationId: "other", location: "Lake", launchId: "ramp", launch: "Ramp" },
      { id: "different-launch", locationId: "lake", launchId: "dock", launch: "Ramp" },
    ],
  }), { revision: '"0"' });
  setFetch(async () => okJson({ csrfToken: "test-token" }));
  const editLaunch = name => saveLocation(lake, { mode: "launch", launch: { existingId: ramp.id, record: { ...ramp, name } } });
  await assert.rejects(editLaunch("dock"), /already exists/i);
  await assert.rejects(saveLocation({ ...lake, name: "OTHER" }), /already exists/i);
  await Promise.all([editLaunch("New ramp"), saveLocation({ ...lake, name: "New lake" })]);
  const { locations, spots, drifts, trips } = appState.state;
  assert.equal(locations[0].launches[0].name, "New ramp", "queued waterbody edits keep the latest launches");
  assert.deepEqual(trips.map(trip => [trip.location, trip.launch]), [
    ["New lake", "New ramp"], ["New lake", "New ramp"], ["Lake", "Ramp"], ["New lake", "Ramp"],
  ]);
  assert.equal(spots[0].lake, "New lake");
  assert.equal(drifts[0].waterbody, "New lake");
}

{
  const lake = { id: "lake", name: "Lake", launches: [{ id: "ramp", name: "Ramp" }] };
  replaceState(validDocument({ locations: [lake] }), { revision: '"0"' });
  setFetch(async () => okJson({ csrfToken: "test-token" }));
  const saveTrip = commit(draft => { draft.trips.push({ id: "legacy", location: " Lake ", launch: "ramp" }); });
  const removeLaunch = deleteLaunch("lake", "ramp");
  const removeLake = deleteLocation("lake");
  await Promise.all([saveTrip, assert.rejects(removeLaunch, /trip/i), assert.rejects(removeLake, /trip/i)]);
  assert.deepEqual(appState.state.locations, [lake], "queued deletion rechecks trip references");
}

{
  const coordinates = { latitude: 43.7, longitude: -77.6 };
  const lake = { id: "lake", name: "Lake", launches: [{ id: "home", name: "Home", coordinates }] };
  replaceState(validDocument({ locations: [lake] }), { revision: '"0"' });
  setFetch(async () => okJson({ csrfToken: "test-token" }));
  await Promise.all([
    commit(draft => { draft.settings.homePort = { locationId: "lake", launchId: "home" }; }),
    assert.rejects(deleteLaunch("lake", "home"), /Home Port/),
    assert.rejects(deleteLocation("lake"), /Home Port/),
  ]);
  await commit(draft => { delete draft.settings.homePort; });
  await deleteLocation("lake");
  await assert.rejects(saveLocation(lake, { existingId: "lake" }), /no longer exists/);
  assert.deepEqual(appState.state.locations, []);
}

{
  const calls = [];
  replaceState(validDocument(), { revision: '"1"' });
  setFetch(async (url, options = {}) => {
    calls.push({ url, body: options.body ? JSON.parse(options.body) : null });
    if (url === "/api/csrf-token") return okJson({ csrfToken: "test-token" });
    return okJson({}, { headers: { ETag: `"${calls.length}"` } });
  });

  const first = commit(async (draft) => {
    draft.trips.push({ id: "first", title: "First" });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  const second = commit((draft) => {
    draft.trips.push({ id: "second", title: "Second" });
  });
  await Promise.all([first, second]);

  const saveCalls = calls.filter((call) => call.url === "/api/logbook");
  assert.equal(saveCalls.length, 2, "each commit saves once, in order");
  assert.deepEqual(saveCalls[0].body.trips.map((trip) => trip.id), ["first"]);
  assert.deepEqual(saveCalls[1].body.trips.map((trip) => trip.id), ["first", "second"]);
  assert.deepEqual(appState.state.trips.map((trip) => trip.id), ["first", "second"]);
}

{
  const input = validDocument({ trips: [{ id: "old", linesSetTime: "08:00" }] });
  replaceState(input, { revision: '"2"' });
  assert.deepEqual(appState.state.trips, [{ id: "old", launchTime: "08:00" }]);
  assert.equal(input.trips[0].linesSetTime, "08:00");
  let sent;
  setFetch(async (url, options) => {
    if (url === "/api/csrf-token") return okJson({ csrfToken: "test-token" });
    sent = JSON.parse(options.body);
    return okJson({}, { headers: { ETag: '"3"' } });
  });
  await commit(draft => {
    draft.trips.push({ id: "both", launchTime: "10:00", linesSetTime: "11:00" });
  });
  assert.deepEqual(sent.trips, [{ id: "old", launchTime: "08:00" }, { id: "both", launchTime: "10:00" }]);
}

{
  const original = replaceState(validDocument({ trips: [{ id: "kept", title: "Kept" }] }), { revision: '"3"' });
  await assert.rejects(
    commit(() => ({ invalid: true })),
    /schemaVersion/,
  );
  assert.deepEqual(appState.state, original, "validation failure leaves state unchanged");
  await assert.rejects(commit(draft => { draft.trips = []; }), /Use Delete trip/);
  assert.deepEqual(appState.state, original);
  const { deleteTrip } = await import("../static/js/actions.js");
  await deleteTrip("kept");
  assert.deepEqual(appState.state.deletedTripIds, ["kept"]);
  assert.deepEqual(appState.state.trips, []);
}

{
  replaceState(validDocument(), { revision: '"4"' });
  setFetch(async (url) => {
    if (url === "/api/csrf-token") return okJson({ csrfToken: "test-token" });
    return okJson({}, { status: 412 });
  });
  await assert.rejects(
    commit((draft) => {
      draft.trips.push({ id: "conflict", title: "Conflict" });
    }),
    /changed in another tab/,
  );
  assert.deepEqual(appState.state.trips, [], "conflicts leave state unchanged");
}

{
  const calls = [];
  replaceState(validDocument({ trips: [{ id: "same", title: "Same" }] }), { revision: '"5"' });
  setFetch(async (url) => {
    calls.push(url);
    return okJson({ csrfToken: "test-token" });
  });
  await commit(() => {});
  assert.deepEqual(calls, [], "a commit that changes nothing sends no request");
}

{
  const cached = validDocument({ trips: [{ id: "cached", title: "Cached" }] });
  localStorage.setItem("fishing-logbook-v2", JSON.stringify(cached));
  for (const failedRead of [
    async () => { throw new Error("startup connection failure"); },
    async () => okJson({ error: "unavailable" }, { status: 503 }),
    async () => okJson({ schemaVersion: 1 }, { headers: { ETag: '"99"' } }),
    async () => okJson(cached)
  ]) {
    appState.setLogbookRevision('"stale"');
    setFetch(failedRead);
    replaceState(await appState.loadState());
    assert.equal(appState.logbookRevision, "", "fallbacks and missing ETags never carry a server revision");
    const calls = [];
    setFetch(async (url) => { calls.push(url); return okJson({}); });
    await assert.rejects(commit((draft) => { draft.settings.theme = "dark"; }), /Reload the page before saving/);
    assert.deepEqual(calls, [], "no request can overwrite server data after a failed startup read");
    assert.deepEqual(appState.state, cached);
    assert.deepEqual(JSON.parse(localStorage.getItem("fishing-logbook-v2")), cached);
  }

  setFetch(async () => okJson(cached, { headers: { ETag: '"100"' } }));
  replaceState(await appState.loadState());
  let savedRevision;
  setFetch(async (url, options) => {
    savedRevision = options.headers.get("If-Match");
    return okJson({}, { headers: { ETag: '"101"' } });
  });
  await commit((draft) => { draft.settings.theme = "dark"; });
  assert.equal(savedRevision, '"100"', "a successful reload restores revision-checked saves");
}

{
  replaceState(validDocument(), { revision: '"200"' });
  const order = [];
  setFetch(async (url) => {
    if (url === "/api/csrf-token") return okJson({ csrfToken: "test-token" });
    order.push("save");
    return okJson({}, { headers: { ETag: '"201"' } });
  });

  const saving = commit((draft) => { draft.trips.push({ id: "synced", title: "Synced" }); });
  const reload = exclusive(async () => { order.push("exclusive"); });
  await Promise.all([saving, reload]);
  assert.deepEqual(order, ["save", "exclusive"], "exclusive tasks wait for queued saves");
}
