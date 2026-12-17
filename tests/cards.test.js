import assert from "node:assert/strict";
import { installBrowserEnv } from "./helpers/browser-env.mjs";

installBrowserEnv();
const { positionLabel } = await import("../static/js/cards.js");

assert.equal(positionLabel(43.6989, -77.8997), "43.6989° N, 77.8997° W");

