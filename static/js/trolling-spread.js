import { beadRigPatch } from "./bead-rig.js";
import { html, joinHtml, setHtml } from "./html.js";
import { createId } from "./app-defaults.js";
import { choiceLabel } from "./app-normalization.js";
import { state, ui } from "./app-state.js";
import { trollingDisplayDraftFromSettings } from "./settings-draft.js";
import { spreadLayout } from "./trolling-spread-layout.js";
import { comboName, flasherName, lureName, reelName, rodName } from "./gear-core.js";
import { setupLineCheaterFishCount, setupLineCounts } from "./trip-timeline.js";
import { presentationLabel } from "./stats.js";
import { isTrollingTrip } from "./form-utils.js";
import { translate } from "./language.js";

export function isTrollingTripRecord(trip) {
  return String(trip?.method || "").toLowerCase() === "trolling";
}

export function setupLineSideLabel(value) {
  return translate(choiceLabel("setupLineSides", value) || "");
}

export function setupLineForRecord(record) {
  if (!record?.setupLineId || !record.trip) return null;
  return (record.trip.gearUsed || []).find((gearItem) => gearItem.id === record.setupLineId) || null;
}

export function gearComboName(lureId, flasherId) {
  return [lureName(lureId), flasherName(flasherId)].filter(Boolean).join(" + ");
}

export function setupLineAutoLabel(gearItem, index = 0) {
  const pieces = [
    setupLineSideLabel(gearItem.side),
    translate(presentationLabel(gearItem.presentation) || "Rod {number}").replace("{number}", String(index + 1))
  ].filter(Boolean);
  const rodReel = comboName(gearItem.comboId) || [rodName(gearItem.rodId), reelName(gearItem.reelId)].filter(Boolean).join(" + ");
  const gear = gearComboName(gearItem.lureId, gearItem.flasherId);
  return [pieces.join(" "), rodReel || gear].filter(Boolean).join(": ") || translate("Rod {number}").replace("{number}", String(index + 1));
}

export function resolveTripLineRecord(record) {
  const line = setupLineForRecord(record);
  if (!line) return record;
  const onCheater = record.setupLineTarget === "cheater";
  const trolling = isTrollingTripRecord(record.trip);
  return {
    ...beadRigPatch(line),
    ...record,
    comboId: line.comboId || record.comboId || "",
    rodId: line.rodId || record.rodId || "",
    reelId: line.reelId || record.reelId || "",
    side: line.side || record.side || "",
    lineLabel: line.lineLabel || record.lineLabel || "",
    direction: record.direction || "",
    lureId: trolling
      ? (onCheater ? (line.cheaterLureId || record.lureId || "") : (line.lureId || record.lureId || ""))
      : (record.lureId || line.lureId || ""),
    flasherId: trolling ? (onCheater ? "" : (line.flasherId || record.flasherId || "")) : (record.flasherId || line.flasherId || ""),
    presentation: trolling ? (onCheater ? "Cheater" : (line.presentation || record.presentation || "")) : (record.presentation || line.presentation || ""),
    gpsSpeed: record.gpsSpeed || "",
    ballSpeed: record.ballSpeed || "",
    ballDepth: record.ballDepth || "",
    lineBehindBoard: record.lineBehindBoard || "",
    estimatedLureDepth: record.estimatedLureDepth || "",
    dipseySetting: record.dipseySetting || "",
    lineOut: record.lineOut || "",
    estimatedDepth: record.estimatedDepth || "",
    deepestRigger: !onCheater && (line.presentation || record.presentation) === "Downrigger"
      ? Boolean(record.deepestRigger)
      : false,
    setupLine: line
  };
}

export function defaultSetupLineSide(gearItem, index) {
  if (gearItem.side) return gearItem.side;
  if (gearItem.presentation === "Chute Rod") return "Center";
  return index % 2 === 0 ? "Port" : "Starboard";
}

export const SPREAD_SLOT_CONFIG = {
  portOutsideBoard: { side: "port", order: 0, markerType: "board", label: "Outside Board" },
  portInsideBoard: { side: "port", order: 1, markerType: "board", label: "Inside Board" },
  portHighDiver: { side: "port", order: 2, markerType: "diver", label: "High Diver" },
  portLowDiver: { side: "port", order: 3, markerType: "diver", label: "Low Diver" },
  portDownRigger: { side: "port", order: 4, markerType: "downRigger", label: "Downrigger" },
  chuteRod: { side: "center", order: 5, markerType: "chute", label: "Chute Rod" },
  starboardDownRigger: { side: "starboard", order: 6, markerType: "downRigger", label: "Downrigger" },
  starboardLowDiver: { side: "starboard", order: 7, markerType: "diver", label: "Low Diver" },
  starboardHighDiver: { side: "starboard", order: 8, markerType: "diver", label: "High Diver" },
  starboardInsideBoard: { side: "starboard", order: 9, markerType: "board", label: "Inside Board" },
  starboardOutsideBoard: { side: "starboard", order: 10, markerType: "board", label: "Outside Board" }
};

const sides = { port: "Port", center: "Center", starboard: "Starboard" };

export function getSpreadSlot(rod) {
  const method = rod?.trollingMethod ?? rod?.presentation;
  const side = rod?.lineSide ?? rod?.side;
  if (method === "Chute Rod") return "chuteRod";

  const slots = {
    "Port|Outside Board": "portOutsideBoard",
    "Port|Inside Board": "portInsideBoard",
    "Port|High Diver": "portHighDiver",
    "Port|Low Diver": "portLowDiver",
    "Port|Downrigger": "portDownRigger",
    "Starboard|Downrigger": "starboardDownRigger",
    "Starboard|Low Diver": "starboardLowDiver",
    "Starboard|High Diver": "starboardHighDiver",
    "Starboard|Inside Board": "starboardInsideBoard",
    "Starboard|Outside Board": "starboardOutsideBoard"
  };
  return slots[`${side}|${method}`] || null;
}

export function uniqueText(values) {
  return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))].join(", ");
}

export function buildSpreadGroups(rods = []) {
  const grouped = new Map();
  rods.forEach((rod) => {
    const slot = getSpreadSlot(rod);
    if (!slot) return;
    if (!grouped.has(slot)) grouped.set(slot, []);
    grouped.get(slot).push(rod);
  });

  return [...grouped.entries()]
    .map(([slot, slotRods]) => {
      const config = SPREAD_SLOT_CONFIG[slot];
      return {
        slot,
        label: config.label,
        rods: slotRods,
        side: config.side,
        markerType: config.markerType,
        fishCount: slotRods.reduce((sum, rod) => sum + (Number(rod.fishCount) || 0), 0),
        lostCount: slotRods.reduce((sum, rod) => sum + (Number(rod.lostCount) || 0), 0),
        lureSummary: uniqueText(slotRods.map((rod) => rod.lureName)),
        flasherSummary: uniqueText(slotRods.map((rod) => rod.flasherName)),
        lureIds: [...new Set(slotRods.map((rod) => rod.lureId).filter(Boolean))],
        flasherIds: [...new Set(slotRods.map((rod) => rod.flasherId).filter(Boolean))],
        hasCheater: config.markerType === "downRigger" && slotRods.some((rod) => Boolean(rod.hasCheater)),
        cheaterSummary: uniqueText(slotRods.filter((rod) => rod.hasCheater).map((rod) => rod.cheaterLureName)),
        cheaterLureIds: [...new Set(slotRods.filter((rod) => rod.hasCheater).map((rod) => rod.cheaterLureId).filter(Boolean))],
        cheaterFishCount: slotRods
          .filter((rod) => rod.hasCheater)
          .reduce((sum, rod) => sum + (Number(rod.cheaterFishCount) || 0), 0)
      };
    })
    .sort((a, b) => SPREAD_SLOT_CONFIG[a.slot].order - SPREAD_SLOT_CONFIG[b.slot].order);
}

export function spreadPreview(settings, showSample = false) {
  const saved = (settings.trollingSpreads || []).filter(item => item.spread.some(getSpreadSlot));
  const preferred = saved.find(item => item.name.trim().toLowerCase().replace(/[\s_-]+/g, " ") === "chinook salmon spread")
    ?? saved.find(item => /\bchinook\b/i.test(item.name))
    ?? saved.find(item => item.id === settings.defaultTrollingSpreadId)
    ?? saved[0];
  if (preferred && !showSample) return { name: preferred.name, rods: preferred.spread, hasSaved: true };
  const rods = Object.values(SPREAD_SLOT_CONFIG).map(({ side, label }) => ({ side: sides[side], presentation: label }));
  return { name: translate("Sample spread"), rods, hasSaved: Boolean(preferred) };
}

export function spreadGroupStats(group) {
  const stats = [
    group.fishCount > 0 ? translate("{count} fish").replace("{count}", String(group.fishCount)) : "",
    group.lostCount > 0 ? translate("{count} lost").replace("{count}", String(group.lostCount)) : ""
  ].filter(Boolean).join(" \u00b7 ");
  return stats;
}

export function spreadGearMarkup(group) {
  const tokens = [];
  const seen = new Set();
  group.rods.forEach((rod) => {
    [
      { type: "lure", id: rod.lureId, name: rod.lureName },
      { type: "flasher", id: rod.flasherId, name: rod.flasherName }
    ].forEach((gear) => {
      if (!gear.name) return;
      const key = `${gear.type}:${gear.id || gear.name}`;
      if (seen.has(key)) return;
      seen.add(key);
      tokens.push(gear);
    });
  });
  return joinHtml(tokens.map((gear, index) => {
    const separator = index ? html`<span class="spread-gear-separator"> + </span>` : "";
    if (!gear.id) return html`${separator}<span>${gear.name}</span>`;
    const attribute = gear.type === "flasher" ? "data-spread-flasher-id" : "data-spread-lure-id";
    return html`${separator}<button class="spread-lure-link" type="button" ${attribute}="${gear.id}">${gear.name}</button>`;
  }), "");
}

function renderCheater(group) {
  if (!group.hasCheater) return "";
  const cheaterText = [
    group.cheaterSummary ? translate("Cheater: {name}").replace("{name}", group.cheaterSummary) : translate("Cheater"),
    group.cheaterFishCount > 0 ? translate("{count} fish").replace("{count}", String(group.cheaterFishCount)) : ""
  ].filter(Boolean).join(" \u00b7 ");
  const cheaterContent = group.cheaterLureIds.length === 1
    ? html`<button class="spread-lure-link" type="button" data-spread-lure-id="${group.cheaterLureIds[0]}">${cheaterText}</button>`
    : html`${cheaterText}`;
  return html`<div class="spread-html-label spread-cheater-label">${cheaterContent}</div>`;
}

export function spreadBoatImage(design) {
  const file = design === "classic" ? "classic.png" : `${design}.svg`;
  return html`<img class="spread-boat-image" src="static/img/trolling-boats/${file}" alt="" width="300" height="160" />`;
}

function spreadLine(points, cheater = false) {
  const end = points.at(-1);
  return html`<polyline class="${cheater ? "spread-cheater-line" : "spread-main-line"}"
      points="${points.map(({ x, y }) => `${x},${y}`).join(" ")}" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="none"/>
    <circle cx="${end.x}" cy="${end.y}" r="2.7" fill="currentColor"/>`;
}

function spreadLineMarkup(row, horizontal) {
  const { marker, points, cheater } = row;
  const start = points[0];
  return html`<g class="spread-${row.side}">
    ${spreadLine(points)}
    ${marker ? html`<g transform="translate(${marker.x} ${marker.y}) rotate(${horizontal ? 90 : 0})">
      ${row.markerType === "board" ? html`
        <rect x="-8" y="-4" width="16" height="8" rx="2" fill="#ffb74e" stroke="#623514"/>
        <path d="M-2 -3L-4 3M3 -3L1 3" stroke="#844216" stroke-width="1.6"/>` : html`
        <circle r="5.5" fill="#1b3549" stroke="#f1fafb" stroke-width="1.4"/>
        <path d="M-2 2L2 -2" stroke="#a3c8d9" stroke-width="1.6"/>`}
    </g>` : html`<circle cx="${start.x}" cy="${start.y}" r="3.2" fill="currentColor" stroke="#142d3e"/>`}
    ${cheater ? spreadLine(cheater.points, true) : ""}
  </g>`;
}

export function renderSpreadDiagram(rods = [], { labelWithCombo, previewTitle, display = state.settings } = {}) {
  const { trollingBoatStyle, trollingSpreadOrientation } = trollingDisplayDraftFromSettings(display);
  const groups = buildSpreadGroups(rods);
  const labels = groups.map((group) => {
    const stats = spreadGroupStats(group);
    const combos = labelWithCombo ? uniqueText(group.rods.map(rod => comboName(rod.comboId))) : "";
    return html`
      <div class="spread-group spread-${group.side} spread-${group.markerType}" data-spread-slot="${group.slot}">
        <div class="spread-html-label">
          <strong class="spread-inline-name">${translate(sides[group.side])} ${translate(group.label)}</strong>
          ${group.rods.length > 1 ? html` · ${translate("{count} rods").replace("{count}", String(group.rods.length))}` : ""}
          ${combos ? html`<span>${combos}</span>` : ""}
          <span class="spread-gear-list">${spreadGearMarkup(group)}</span>
          ${stats ? html`<span class="spread-stat-text">${stats}</span>` : ""}
        </div>
        ${renderCheater(group)}
      </div>
    `;
  });

  return html`
    <trolling-spread class="spread-diagram-wrap" data-boat="${trollingBoatStyle}" data-layout="${trollingSpreadOrientation}"
        role="group" aria-label="${translate("Trolling spread diagram")}">
      <div class="spread-toolbar">
        ${previewTitle ? html`<strong>${translate("Preview")}: ${previewTitle}</strong>` : ""}
        <span class="spread-port">${translate("Port")}</span>
        <span class="spread-starboard">${translate("Starboard")}</span>
        ${!labelWithCombo && !previewTitle && groups.length ? html`
          <button type="button" class="button secondary spread-rotate" aria-label="${translate("Rotate spread")}">${translate("Rotate")}</button>` : ""}
      </div>
      <div class="spread-diagram">
        ${spreadBoatImage(trollingBoatStyle)}
        <svg class="spread-overlay" aria-hidden="true"></svg>
        ${labels.length ? labels : html`<span class="spread-empty">${translate("Add trolling setup lines to preview the spread.")}</span>`}
      </div>
    </trolling-spread>
  `;
}

function placeLabel(label, points) {
  const { node, left, top, width } = label;
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
  const fraction = (points.at(-1).x - left) / width;
  node.style.textAlign = fraction < 0.33 ? "left" : fraction > 0.67 ? "right" : "center";
}

function layoutDiagram(root) {
  const canvas = root.querySelector(".spread-diagram");
  const width = canvas.clientWidth;
  if (!width) return;
  const horizontal = root.getAttribute("data-layout") === "horizontal";
  const groups = Array.from(canvas.querySelectorAll(".spread-group"), element => {
    const slot = element.getAttribute("data-spread-slot");
    return { slot, ...SPREAD_SLOT_CONFIG[slot], hasCheater: Boolean(element.querySelector(".spread-cheater-label")) };
  });
  if (!groups.length) return;
  const measure = (slot, labelWidth, cheater) => {
    const node = canvas.querySelector(`[data-spread-slot="${slot}"] ${cheater ? ".spread-cheater-label" : ".spread-html-label"}`);
    node.style.width = `${labelWidth}px`;
    return { node, width: labelWidth, height: node.offsetHeight };
  };
  const { rows, boat, height } = spreadLayout(groups, width, root.getAttribute("data-boat"), horizontal, measure);
  canvas.style.height = `${Math.ceil(height)}px`;
  Object.assign(canvas.querySelector(".spread-boat-image").style, {
    width: `${boat.length}px`, left: `${boat.x}px`, top: `${boat.y}px`
  });
  for (const row of rows) {
    placeLabel(row.label, row.points);
    if (row.cheater) placeLabel(row.cheater, row.cheater.points);
  }
  setHtml(canvas.querySelector(".spread-overlay"), joinHtml(rows.map(row => spreadLineMarkup(row, horizontal))));
}

export function tripRodsForSpread(trip) {
  return (trip?.gearUsed || []).map((gearItem) => {
    const counts = typeof setupLineCounts === "function"
      ? setupLineCounts(trip, gearItem)
      : { fish: 0, lost: 0 };
    return {
      ...gearItem,
      lineSide: gearItem.side,
      trollingMethod: gearItem.presentation,
      lureName: lureName(gearItem.lureId),
      flasherName: flasherName(gearItem.flasherId),
      fishCount: counts.fish,
      lostCount: counts.lost,
      hasCheater: Boolean(gearItem.hasCheater),
      lureId: gearItem.lureId || "",
      cheaterLureName: lureName(gearItem.cheaterLureId) || "",
      cheaterLureId: gearItem.cheaterLureId || "",
      cheaterFishCount: typeof setupLineCheaterFishCount === "function"
        ? setupLineCheaterFishCount(trip, gearItem)
        : (Number(gearItem.cheaterFishCount) || 0)
    };
  });
}

export function renderTrollingSpread(trip) {
  if (!isTrollingTripRecord(trip)) return "";
  return renderSpreadDiagram(tripRodsForSpread(trip));
}

export function liveSetupLineCounts(setupLineId) {
  if (!setupLineId) return { fish: 0, lost: 0 };
  const fish = (ui.tripDraft?.catches || [])
    .filter((record) => (record.setupLineValue || record.setupLineId) === setupLineId)
    .length;
  const lost = (ui.tripDraft?.lostFish || [])
    .filter((record) => (record.setupLineValue || record.setupLineId) === setupLineId)
    .length;
  return { fish, lost };
}

export function liveCheaterFishCount(setupLineId) {
  if (!setupLineId) return 0;
  return (ui.tripDraft?.catches || [])
    .filter((record) => (record.setupLineValue || record.setupLineId) === `${setupLineId}::cheater`)
    .length;
}

export function liveTripRodsForSpread() {
  return (ui.tripDraft?.gearUsed || []).map((record) => {
    const id = record.id || createId();
    const counts = liveSetupLineCounts(id);
    return {
      id,
      lineSide: record.side || "",
      trollingMethod: record.presentation || "",
      lureId: record.lureId || "",
      lureName: lureName(record.lureId),
      flasherId: record.flasherId || "",
      flasherName: flasherName(record.flasherId),
      fishCount: counts.fish,
      lostCount: counts.lost,
      hasCheater: Boolean(record.hasCheater),
      cheaterLureId: record.cheaterLureId || "",
      cheaterLureName: lureName(record.cheaterLureId),
      cheaterFishCount: liveCheaterFishCount(id)
    };
  });
}

export function renderLiveTrollingSpread() {
  const section = document.querySelector("#tripTrollingSpreadPreview");
  const canvas = document.querySelector("#tripTrollingSpreadCanvas");
  if (!section || !canvas) return;
  const trolling = isTrollingTrip();
  section.classList.toggle("hidden", !trolling);
  if (trolling) setHtml(canvas, renderSpreadDiagram(liveTripRodsForSpread()));
}

// The editor replaces its diagram on every input. Keep rotation only for that draft.
const editorLayouts = new WeakMap();

export function setup() {
  // Previews also mount inside closed settings panels and trip dialogs.
  customElements.define("trolling-spread", class extends HTMLElement {
    connectedCallback() {
      const draft = this.parentElement.id === "tripTrollingSpreadCanvas" ? ui.tripDraft : null;
      if (editorLayouts.has(draft)) this.setAttribute("data-layout", editorLayouts.get(draft));
      this.observer = new ResizeObserver(() => {
        cancelAnimationFrame(this.frame);
        this.frame = requestAnimationFrame(() => layoutDiagram(this));
      });
      this.observer.observe(this);
      this.querySelectorAll(".spread-html-label").forEach(label => this.observer.observe(label));
      const rotate = this.querySelector(".spread-rotate");
      if (rotate) rotate.onclick = () => {
        const layout = this.getAttribute("data-layout") === "vertical" ? "horizontal" : "vertical";
        this.setAttribute("data-layout", layout);
        if (draft) editorLayouts.set(draft, layout);
        layoutDiagram(this);
      };
      layoutDiagram(this);
    }

    disconnectedCallback() {
      cancelAnimationFrame(this.frame);
      this.observer.disconnect();
    }
  });
}
