import assert from "node:assert/strict";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

installBrowserEnv();
const { getSpreadSlot, resolveTripLineRecord, spreadPreview, SPREAD_SLOT_CONFIG } = await import("../static/js/trolling-spread.js");
const { trollingDisplayDraftFromSettings } = await import("../static/js/settings-draft.js");
const { spreadLayout } = await import("../static/js/trolling-spread-layout.js");

const inherited = resolveTripLineRecord({
  setupLineId: "line-1",
  deepestRigger: true,
  ballDepth: "65",
  trip: {
    method: "Trolling",
    gearUsed: [{ id: "line-1", presentation: "Downrigger", ballDepth: "12" }],
  },
});
assert.equal(inherited.deepestRigger, true);
assert.equal(inherited.ballDepth, "65");

const noSetupDepthInheritance = resolveTripLineRecord({
  setupLineId: "line-1",
  deepestRigger: false,
  trip: {
    method: "Trolling",
    gearUsed: [{ id: "line-1", presentation: "Downrigger", deepestRigger: true, ballDepth: "12", speed: "2.1" }],
  },
});
assert.equal(noSetupDepthInheritance.deepestRigger, false);
assert.equal(noSetupDepthInheritance.ballDepth, "");
assert.equal(noSetupDepthInheritance.gpsSpeed, "");

const cheater = resolveTripLineRecord({
  setupLineId: "line-1",
  setupLineTarget: "cheater",
  deepestRigger: true,
  trip: {
    method: "Trolling",
    gearUsed: [{ id: "line-1", presentation: "Downrigger", deepestRigger: true }],
  },
});
assert.equal(cheater.presentation, "Cheater");
assert.equal(cheater.deepestRigger, false);

assert.equal(getSpreadSlot({ lineSide: "Port", trollingMethod: "Downrigger" }), "portDownRigger");
assert.equal(getSpreadSlot({ lineSide: "port", trollingMethod: "downrigger" }), null);

const sample = spreadPreview({});
assert.deepEqual(sample.rods.map(getSpreadSlot), Object.keys(SPREAD_SLOT_CONFIG));
const rod = { comboId: "rod", side: "Port", presentation: "Downrigger" };
const saved = {
  trollingBoatStyle: "tinCat", trollingSpreadOrientation: "auto", defaultTrollingSpreadId: "default",
  trollingSpreads: [
    { id: "other", name: "Others", spread: [rod] },
    { id: "default", name: "Default", spread: [rod] },
    { id: "chinook", name: "Chinook on wire", spread: [rod] },
    { id: "salmon", name: "Chinook Salmon Spread", spread: [rod] }
  ]
};
const original = structuredClone(saved);
assert.deepEqual(trollingDisplayDraftFromSettings(saved), { trollingBoatStyle: "tinCan", trollingSpreadOrientation: "vertical" });
assert.equal(spreadPreview(saved).name, "Chinook Salmon Spread");
assert.deepEqual(spreadPreview(saved, true).rods, sample.rods);
assert.deepEqual(saved, original);
saved.trollingSpreads.at(-1).spread = [{ ...rod, presentation: "Unknown" }];
assert.equal(spreadPreview(saved).name, "Chinook on wire");
saved.trollingSpreads[2].spread = [];
assert.equal(spreadPreview(saved).name, "Default");
saved.defaultTrollingSpreadId = "";
assert.equal(spreadPreview(saved).name, "Others");

const groups = Object.entries(SPREAD_SLOT_CONFIG).map(([slot, config]) => ({
  slot, ...config, hasCheater: config.markerType === "downRigger"
}));
for (const width of [240, 390, 640, 960]) {
  for (const horizontal of [false, true]) {
    for (const design of ["tiller", "classic"]) {
      const { rows, height } = spreadLayout(groups, width, design, horizontal,
        (slot, labelWidth, extra) => ({ width: labelWidth, height: extra ? 54 : 78 }));
      const labels = rows.flatMap(row => [row.label, row.cheater].filter(Boolean));
      assert.equal(labels.length, 13);
      for (const [index, a] of labels.entries()) {
        assert.ok(a.left >= 0 && a.top >= 0 && a.left + a.width <= width && a.top + a.height <= height);
        for (const b of labels.slice(index + 1)) {
          assert.ok(a.left + a.width <= b.left || b.left + b.width <= a.left || a.top + a.height <= b.top || b.top + b.height <= a.top);
        }
      }
    }
  }
}

const chinook = ["portLowDiver", "portDownRigger", "starboardDownRigger", "starboardHighDiver"]
  .map(slot => ({ slot, ...SPREAD_SLOT_CONFIG[slot] }));
for (const design of ["hardtop", "classic"]) {
  for (const width of [240, 390, 758, 960]) {
    const { boat, rows } = spreadLayout(chinook, width, design, true, (_, width) => ({ width, height: 27 }));
    const armX = boat.x - boat.length / 2 + boat.length * (design === "classic" ? 68 : 74) / 300;
    for (const { marker, points, side } of rows.filter(row => row.marker)) {
      const start = points[0];
      const y = marker.y + (start.y - marker.y) * Math.max(0, armX - marker.x) / (start.x - marker.x);
      const rigger = rows.find(row => row.side === side && row.markerType === "downRigger");
      assert.ok((y - rigger.points[0].y) * (side === "port" ? -1 : 1) >= 8, `${side} diver clears the arm`);
    }
  }
}
