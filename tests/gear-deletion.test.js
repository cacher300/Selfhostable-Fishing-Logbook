import assert from "node:assert/strict";
import { installBrowserEnv, okJson, setFetch } from "./helpers/browser-env.mjs";

installBrowserEnv();
const { defaults } = await import("../static/js/app-defaults.js");
const { replaceState } = await import("../static/js/store.js");
const { deleteCombo, deleteLure, deleteReel } = await import("../static/js/actions.js");
const appState = await import("../static/js/app-state.js");

setFetch(async (url) => url === "/api/csrf-token"
  ? okJson({ csrfToken: "test" }) : okJson({}, { headers: { ETag: '"2"' } }));
const book = structuredClone(defaults);
book.rods = [{ id: "rod", name: "Rod" }];
book.reels = [{ id: "reel", name: "Reel", lineHistory: [{ id: "spool", weight: "20" }] }];
book.rodReelCombos = [{ id: "combo", rodId: "rod", reelId: "reel" }, { id: "keep", rodId: "rod", reelId: "reel" }];
book.trips = [{ id: "trip", gearUsed: [{ id: "line", comboId: "combo", leaderStrengthLb: "20", extra: true }],
  catches: [{ id: "fish", comboId: "combo", rodId: "manual-rod", quantity: 3 }],
  lostFish: [{ id: "lost", comboId: "combo", possibleSpecies: "Trout" }] }];
book.settings.savedSetups = [
  { id: "remove", name: "Remove", method: "Casting", rows: [{ comboId: "combo" }] },
  { id: "keep", name: "Keep", method: "Casting", extra: true, rows: [{ comboId: "combo" }, { comboId: "keep", extra: true }] }
];
book.settings.defaultSavedSetupIds = { Casting: "remove" };
book.settings.trollingSpreads = [{ id: "spread", name: "Spread", spread: [{ comboId: "combo", side: "Port", presentation: "Downrigger" }] }];
book.settings.defaultTrollingSpreadId = "spread";
replaceState(book, { revision: '"1"' });
await deleteCombo("combo");
const saved = appState.state;
assert.deepEqual(saved.trips[0].gearUsed[0], { id: "line", comboId: "", rodId: "rod", reelId: "reel", leaderStrengthLb: "20", extra: true });
assert.equal(saved.trips[0].catches[0].rodId, "manual-rod");
assert.equal(saved.trips[0].catches[0].quantity, 3);
assert.equal(saved.trips[0].lostFish[0].reelId, "reel");
assert.deepEqual(saved.settings.savedSetups, [{ ...book.settings.savedSetups[1], rows: [{ comboId: "keep", extra: true }] }]);
assert.deepEqual(saved.settings.defaultSavedSetupIds, {});
assert.deepEqual(saved.settings.trollingSpreads, []);
assert.equal(saved.settings.defaultTrollingSpreadId, "");
assert.deepEqual(saved.reels[0].lineHistory, book.reels[0].lineHistory);
await deleteReel("reel");
for (const row of [...appState.state.trips[0].gearUsed, ...appState.state.trips[0].catches, ...appState.state.trips[0].lostFish]) {
  assert.equal(row.reelId, "");
}
assert.equal(appState.state.rodReelCombos[0].reelId, "");

const bait = structuredClone(defaults);
bait.lures = [{ id: "old", name: "Old lure" }];
bait.trips = [{ id: "trip", gearUsed: [{ id: "line", cheaterLureId: "old" }],
  catches: [{ id: "fish", cheaterLureId: "old", lureId: "other" }],
  lostFish: [{ id: "lost", cheaterLureId: "old" }] }];
replaceState(bait, { revision: '"3"' });
await deleteLure("old");
const [cleaned] = appState.state.trips;
assert.equal(cleaned.catches[0].lureId, "other");
for (const record of [...cleaned.gearUsed, ...cleaned.catches, ...cleaned.lostFish]) assert.equal(record.cheaterLureId, "");
