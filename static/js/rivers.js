// River mouths on the map, each with the latest readings from its stream gauges:
// flow, water level, water temperature and turbidity where a gauge measures them.
// Kept in step with the Great Lakes Trolling site's rivers layer.
import { html, joinHtml, safeUrl } from "./html.js";
import { cardRows } from "./cards.js";
import { convertUnitValue, mapUnitPreference, savedMapUnitSystem } from "./app-units.js";
import { locale, translate } from "./language.js";

export const RIVERS_STORAGE_KEY = "logbook.greatLakesRivers";
export const RIVER_MEASURES = Object.freeze(["flow", "level", "temperature", "turbidity"]);
export const RIVER_STALE_MS = 48 * 3600 * 1000;
const LABELS = { flow: "Flow", level: "Water level", temperature: "Water temp", turbidity: "Turbidity" };
const TREND_WORDS = { rising: "Rising", steady: "Steady", falling: "Falling" };
const TREND_ARROWS = { rising: "↑", steady: "→", falling: "↓" };
const AGENCIES = { ECCC: "Water Survey of Canada", USGS: "USGS" };
const CUBIC_FEET_PER_CUBIC_METRE = 35.314666721;

function trimmed(value, decimals) {
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: decimals }).format(value);
}

function flowDecimals(value) {
  const size = Math.abs(value);
  return size < 1 ? 2 : size < 100 ? 1 : 0;
}

function metricMap() {
  return savedMapUnitSystem() === "metric";
}

function levelUnit() {
  return mapUnitPreference("waveHeight") === "m" ? "m" : "ft";
}

function temperatureUnit() {
  return mapUnitPreference("waterTemperature") === "C" ? "C" : "F";
}

function distanceText(km) {
  const system = savedMapUnitSystem();
  if (system === "metric") return `${Math.round(km)} km`;
  if (system === "nautical") return `${Math.round(km / 1.852)} nmi`;
  return `${Math.round(convertUnitValue(km, "km", "mi"))} mi`;
}

// Values arrive in SI units (m³/s, m, °C, FNU) and are shown in the map's unit system.
export function riverValueLabel(kind, value) {
  if (!Number.isFinite(value)) return "—";
  if (kind === "flow") {
    const converted = metricMap() ? value : value * CUBIC_FEET_PER_CUBIC_METRE;
    return `${trimmed(converted, flowDecimals(converted))} ${metricMap() ? "m³/s" : "cfs"}`;
  }
  if (kind === "level") return `${trimmed(convertUnitValue(value, "m", levelUnit()), 2)} ${levelUnit()}`;
  if (kind === "temperature") return `${trimmed(convertUnitValue(value, "C", temperatureUnit()), 1)} °${temperatureUnit()}`;
  return `${trimmed(value, Math.abs(value) < 10 ? 1 : 0)} FNU`;
}

function signed(text, change) {
  return `${change > 0 ? "+" : change < 0 ? "−" : "±"}${text}`;
}

// The 24-hour change: a percentage for flow and turbidity, a difference for level and temperature.
export function riverChangeLabel(kind, reading) {
  const change = reading?.change24h;
  if (!Number.isFinite(change) || !Number.isFinite(reading.value)) return "";
  const before = reading.value - change;
  if ((kind === "flow" || kind === "turbidity") && before > 0) {
    const percent = Math.round(Math.abs(change) / before * 100);
    return signed(`${percent}%`, percent ? change : 0);
  }
  if (kind === "temperature") {
    const amount = Math.abs(change) * (temperatureUnit() === "F" ? 9 / 5 : 1);
    return signed(`${trimmed(amount, 1)} °${temperatureUnit()}`, Number(amount.toFixed(1)) ? change : 0);
  }
  const label = riverValueLabel(kind, Math.abs(change));
  return signed(label, label === riverValueLabel(kind, 0) ? 0 : change);
}

function fresh(reading, now) {
  const age = now - Date.parse(reading?.observedAt);
  return Boolean(reading) && !reading.stale && age >= -15 * 60000 && age <= RIVER_STALE_MS;
}

// Flow sets the marker's trend; level stands in where no flow is measured.
export function riverMarkerTrend(river, now = Date.now()) {
  for (const kind of ["flow", "level"]) {
    const reading = river.readings?.[kind];
    if (fresh(reading, now)) return { kind, trend: reading.trend || "unknown" };
  }
  return { kind: null, trend: "none" };
}

export function riverMarkerTitle(river, now = Date.now()) {
  const { kind, trend } = riverMarkerTrend(river, now);
  if (!kind) return `${river.name}: ${translate("no recent gauge readings")}`;
  const value = riverValueLabel(kind, river.readings[kind].value);
  return `${river.name}: ${translate(kind === "flow" ? "Flow" : "Water level").toLocaleLowerCase(locale())} ${value}${TREND_WORDS[trend] ? `, ${translate(TREND_WORDS[trend]).toLocaleLowerCase(locale())}` : ""}`;
}

export function riverMarkerHtml(river, now = Date.now()) {
  const { kind, trend } = riverMarkerTrend(river, now);
  const classes = [
    "great-lakes-river", `is-${trend}`,
    !(river.measures || []).includes("flow") ? "is-level-only" : "",
    (river.flags || []).includes("proxy") ? "is-proxy" : ""
  ].filter(Boolean).join(" ");
  const glyph = kind && trend in TREND_ARROWS
    ? html`<path class="great-lakes-river-arrow" style="transform:rotate(${trend === "rising" ? 0 : trend === "steady" ? 90 : 180}deg)" d="M12 4.5 18 11h-4v8.5h-4V11H6Z"/>`
    : html`<path class="great-lakes-river-wave" d="M4 10c2.7-2.4 5.3-2.4 8 0s5.3 2.4 8 0M4 15.5c2.7-2.4 5.3-2.4 8 0s5.3 2.4 8 0"/>`;
  return html`<span class="${classes}"><svg viewBox="0 0 24 24" aria-hidden="true">${glyph}</svg></span>`;
}

function distanceLabel(gauge) {
  const km = gauge?.kmToMouth;
  if (!Number.isFinite(km)) return "";
  return km < 1 ? translate("at the mouth") : translate("~{distance} upstream").replace("{distance}", distanceText(km));
}

export function relativeAgeLabel(isoTime, now = Date.now()) {
  const time = Date.parse(isoTime);
  if (Number.isNaN(time)) return translate("at an unknown time");
  const minutes = Math.max(0, Math.round((now - time) / 60000));
  if (minutes < 1) return translate("just now");
  if (minutes < 60) return translate("{count} min ago").replace("{count}", String(minutes));
  const hours = Math.round(minutes / 60);
  if (hours < 48) return translate("{count} h ago").replace("{count}", String(hours));
  return translate("{count} days ago").replace("{count}", String(Math.round(hours / 24)));
}

function sentence(text) {
  const value = String(text || "").trim();
  if (!value) return "";
  return `${value[0].toUpperCase()}${value.slice(1)}${/[.!?]$/.test(value) ? "" : "."}`;
}

export function riverNotes(river) {
  const flags = river.flags || [];
  const note = String(river.note || "").trim();
  const notes = [];
  if (flags.includes("proxy")) {
    notes.push(`${translate("Approximate:")} ${sentence(translate(note.replace(/^proxy:\s*/i, "") || "the nearest gauge is on a neighbouring stream or lake"))}`);
  } else if (note) {
    notes.push(sentence(note));
  }
  if (flags.includes("outside_basin") && !/outside the great lakes basin/i.test(note)) notes.push(translate("Outside the Great Lakes basin."));
  if (!(river.measures || []).includes("flow")) notes.push(translate("Water level only: no flow gauge reports on this river."));
  return notes;
}

function gaugeLink(gauge) {
  const url = safeUrl(gauge.url);
  return url ? html`<a href="${url}" target="_blank" rel="noopener noreferrer">${gauge.name}</a>` : html`${gauge.name}`;
}

// One line per gauge in use, naming what it measured, where, and how long ago.
function gaugeNotes(river, now) {
  const gauges = new Map((river.gauges || []).map((gauge) => [gauge.id, gauge]));
  const used = new Map();
  for (const kind of RIVER_MEASURES) {
    const reading = river.readings?.[kind];
    if (!reading) continue;
    const entry = used.get(reading.gaugeId) || { kinds: [], latest: null };
    entry.kinds.push(translate(LABELS[kind]).toLowerCase());
    if (!entry.latest || Date.parse(reading.observedAt) > Date.parse(entry.latest)) entry.latest = reading.observedAt;
    used.set(reading.gaugeId, entry);
  }
  return [...used].map(([id, { kinds, latest }]) => {
    const gauge = gauges.get(id) || { id, name: id };
    const distance = distanceLabel(gauge);
    const what = used.size > 1 ? `${new Intl.ListFormat(locale(), { style: "long", type: "conjunction" }).format(kinds).replace(/^./, (letter) => letter.toLocaleUpperCase(locale()))}: ` : "";
    return html`<span class="gl-reading-note">${what}${gaugeLink(gauge)}${distance ? `, ${distance}` : ""} · ${translate("measured {age}").replace("{age}", relativeAgeLabel(latest, now))}</span>`;
  });
}

function credit(river) {
  const agencies = [...new Set((river.gauges || []).map((gauge) => AGENCIES[gauge.agency]).filter(Boolean))];
  return agencies.length ? translate("Data: {agencies}").replace("{agencies}", new Intl.ListFormat(locale(), { style: "long", type: "conjunction" }).format(agencies)) : "";
}

// `sparkline` draws one small chart: ({ label, points: [[milliseconds, value]], format }) => html.
export function riverSeriesHtml(payload, sparkline) {
  const series = payload?.series || {};
  const charts = RIVER_MEASURES.filter((kind) => series[kind]?.points?.length).map((kind) => sparkline({
    label: translate(LABELS[kind]),
    points: series[kind].points.map(([time, value]) => [Date.parse(time), value]).filter(([time]) => Number.isFinite(time)),
    format: (value) => riverValueLabel(kind, value)
  })).filter((chart) => String(chart));
  return html`<span class="gl-reading-label">${translate("Past 7 days")}</span>${charts.length ? charts : html`<p class="gl-reading-note">${translate("No readings from the past week.")}</p>`}`;
}

const HYDRO_RIVER_BANDS = Object.freeze(["<5 m³/s", "5–20 m³/s", "20–80 m³/s", "80–300 m³/s", "300+ m³/s"]);

function modelledRiverFactsHtml(flowline) {
  if (!flowline) return "";
  const flowClass = Math.max(0, Math.min(HYDRO_RIVER_BANDS.length - 1, Number(flowline.flowClass) || 0));
  const area = Number(flowline.drainageAreaKm2);
  const length = Number(flowline.longestBranchKm);
  const rows = cardRows([
    ["Average river flow", riverValueLabel("flow", Number(flowline.averageFlowM3s))],
    ["This reach", HYDRO_RIVER_BANDS[flowClass]],
    ["Drainage area", Number.isFinite(area) ? `${new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }).format(area)} km²` : ""],
    ["Longest branch", Number.isFinite(length) ? distanceText(length) : ""],
  ]);
  const hydroRivers = safeUrl("https://www.hydrosheds.org/products/hydrorivers");
  const wikidata = /^Q\d+$/.test(String(flowline.wikidataId || ""))
    ? safeUrl(`https://www.wikidata.org/wiki/${flowline.wikidataId}`)
    : "";
  return html`<section class="gl-reading gl-river-model-facts">
    <span class="gl-reading-label">${translate("Long-term model estimates")}</span>
    ${rows}
    <span class="gl-reading-note">${translate("Line width shows average flow by river reach.")}</span>
    <span class="gl-reading-note"><a href="${hydroRivers}" target="_blank" rel="noopener noreferrer">HydroRIVERS v1.0 · Lehner &amp; Grill (2013)</a>${wikidata ? html` · ${translate("Name:")} <a href="${wikidata}" target="_blank" rel="noopener noreferrer">Wikidata</a>` : ""}</span>
  </section>`;
}

export function riverFlowlinePopupHtml(flowline) {
  return html`<article class="gl-card gl-station-card gl-river-card">
    <header class="gl-card-head">
      <h2 class="gl-card-title">${flowline.name || translate("Great Lakes river")}</h2>
      <span class="gl-card-sub">${translate("River course · flows into")} ${flowline.lake || translate("the Great Lakes")}</span>
    </header>
    ${modelledRiverFactsHtml(flowline)}
    <p class="gl-station-message"><span class="gl-reading-note">${flowline.gaugeName ? `${translate("Gauge reference ·")} ${flowline.gaugeName}` : translate("No gauge reference is attached to this river course.")}</span></p>
  </article>`;
}

export function riverPopupHtml(river, now = Date.now(), seriesHtml = null, flowline = null) {
  const rows = RIVER_MEASURES.filter((kind) => river.readings?.[kind]).map((kind) => {
    const reading = river.readings[kind];
    const change = riverChangeLabel(kind, reading);
    const trend = reading.trend in TREND_ARROWS ? reading.trend : "";
    const old = !fresh(reading, now);
    return html`<div role="listitem"${old ? html` class="is-stale"` : ""}><span>${translate(LABELS[kind])}</span><strong>${riverValueLabel(kind, reading.value)}</strong><span class="gl-river-trend${trend ? ` is-${trend}` : ""}" title="${trend ? translate("{trend} over 24 hours").replace("{trend}", translate(TREND_WORDS[trend])) : old ? translate("Older than 48 hours") : translate("No 24-hour change available")}">${old ? translate("old reading") : change ? `${TREND_ARROWS[trend] || ""} ${change}` : "—"}</span></div>`;
  });
  const notes = riverNotes(river);
  const freshCount = RIVER_MEASURES.filter((kind) => fresh(river.readings?.[kind], now)).length;
  if (!rows.length) notes.push(translate("No recent gauge readings."));
  else if (!freshCount) notes.push(translate("These readings are more than 48 hours old."));
  const sub = [river.lake ? (/basin$/i.test(river.lake) ? river.lake.replace(/\s*basin$/i, " River basin") : /^lake\s/i.test(river.lake) ? translate(river.lake) : translate(`Lake ${river.lake}`)) : "", river.region].filter(Boolean).join(" · ");
  const unread = rows.length ? "" : html`<section class="gl-reading"><span class="gl-reading-label">${translate("Gauges")}</span>${joinHtml((river.gauges || []).map((gauge) => html`<span class="gl-reading-note">${gaugeLink(gauge)}${distanceLabel(gauge) ? `, ${distanceLabel(gauge)}` : ""}</span>`), "")}</section>`;
  const source = credit(river);
  return html`<article class="gl-card gl-river-card">
    <header class="gl-card-head"><strong class="gl-card-title">${river.name}</strong><span class="gl-card-sub">${flowline ? `${translate("River course · flows into")} ${flowline.lake || sub}` : `${translate("River mouth")}${sub ? ` · ${sub}` : ""}`}</span></header>
    ${notes.length ? html`<div class="gl-river-message" role="status">${joinHtml(notes.map((note) => html`<p class="gl-reading-note">${note}</p>`), "")}</div>` : ""}
    ${modelledRiverFactsHtml(flowline)}
    ${rows.length ? html`<section class="gl-reading">
      <span class="gl-reading-label">${translate("Latest · 24 h change")}</span>
      <div class="gl-river-table" role="list">${joinHtml(rows, "")}</div>
      ${gaugeNotes(river, now)}
    </section>` : unread}
    ${rows.length ? html`<section class="gl-station-history" data-gl-river-history>${seriesHtml || html`<span class="gl-reading-label">${translate("Past 7 days")}</span><p class="gl-reading-note">${translate("Loading the past week…")}</p>`}</section>` : ""}
    ${source ? html`<p class="gl-river-credit">${source}</p>` : ""}
  </article>`;
}

export function riversStatusMessage(payload, now = Date.now()) {
  const rivers = payload?.rivers || [];
  if (!rivers.length) return translate("No river gauges available right now.");
  const reporting = rivers.filter((river) => RIVER_MEASURES.some((kind) => fresh(river.readings?.[kind], now))).length;
  const message = translate("{count} river mouths; {reporting} with gauge readings from the past 48 hours.")
    .replace("{count}", String(rivers.length)).replace("{reporting}", String(reporting));
  return payload.stale ? `${message} ${translate("River gauge sources are delayed.")}` : message;
}
