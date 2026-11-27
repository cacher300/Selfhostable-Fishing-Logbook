import assert from "node:assert/strict";
import { build } from "esbuild";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

installBrowserEnv();
document.body.innerHTML = '<input id="mapDepthContoursToggle" type="checkbox"><span id="mapDepthContoursStatus"></span>';
const built = await build({
  stdin: { contents: 'export { L } from "./static/js/vendor.js"; export { setupMapPageDepthContours } from "./static/js/maps.js";', resolveDir: process.cwd() },
  bundle: true, write: false, format: "esm", loader: { ".css": "empty", ".png": "dataurl" }, define: { __STRICT_STATE__: "false" }
});
const { L, setupMapPageDepthContours } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
const active = new Set(), events = {}, panes = {}, requests = [];
let bounds = L.latLngBounds([44.5773, -80.9452], [44.5873, -80.9352]);
const map = {
  getBounds: () => bounds, getZoom: () => 10,
  getPane: name => panes[name], createPane: name => (panes[name] = { style: {} }),
  on: (name, callback) => { events[name] = callback; },
  hasLayer: layer => active.has(layer), removeLayer: layer => active.delete(layer)
};
L.layerGroup = () => ({ clearLayers() {}, addLayer() {}, addTo() { active.add(this); return this; } });
L.canvas = () => ({});
L.geoJSON = () => ({});
globalThis.fetch = async url => { requests.push(url); return { ok: true, json: async () => ({ features: [] }) }; };
const flush = () => new Promise(resolve => setImmediate(resolve));
setupMapPageDepthContours(map);
const toggle = document.querySelector("#mapDepthContoursToggle");
toggle.checked = true;
toggle.dispatchEvent(new Event("change"));
await flush();
assert.ok(requests.some(url => url.includes("/huron?detail=12")), "Georgian Bay requests Huron contours");
bounds = L.latLngBounds([45.89, -84.50], [45.91, -84.48]);
events.moveend();
await flush();
assert.ok(requests.some(url => url.includes("/michigan?detail=12")), "overlapping lake bounds request Michigan too");
bounds = L.latLngBounds([46.09, -84.51], [46.11, -84.49]);
events.moveend();
await flush();
assert.equal(document.querySelector("#mapDepthContoursStatus").textContent, "");
bounds = L.latLngBounds([45.99, -79.70], [46.01, -79.68]);
events.moveend();
await flush();
assert.equal(document.querySelector("#mapDepthContoursStatus").textContent, "", "Huron remains visible outside model bounds");
