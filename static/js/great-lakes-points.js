import { html, joinHtml } from "./html.js";
import { L } from "./vendor.js";
import { ui } from "./app-state.js";
import { convertUnitValue, formatUnitValue, mapUnitPreference as unitPreference } from "./app-units.js";
import {
  TEMPERATURE_COLOR_STOPS, currentDirectionLabel, currentProfileDepthLabel, currentSpeedLabel,
  greatLakesControlValue, greatLakesHistoryMs, greatLakesModelsForView, greatLakesTimeParams, historyTimeLabel,
  paletteColor, waterTemperatureLabel, waveChopLabel, waveDirectionText, waveHeightLabel
} from "./great-lakes-conditions.js";
import { directionIconHtml, readingHtml } from "./cards.js";
import { locale, translate } from "./language.js";
import { greatLakesAnimationActive } from "./great-lakes-animation.js";
import {
  RIVERS_STORAGE_KEY, riverFlowlinePopupHtml, riverMarkerHtml, riverMarkerTitle, riverPopupHtml, riverSeriesHtml, riversStatusMessage
} from "./rivers.js";
import { setupShipwreckLayer } from "./shipwreck-layer.js";

// Where Great Lakes values come from: live NOAA buoy/shore measurements, and
// the forecast model's own calculation points (FVCOM mesh nodes for
// temperature, triangle centres for currents).
export const STATIONS_STORAGE_KEY = "logbook.greatLakesStations";
export const MODEL_POINTS_STORAGE_KEY = "logbook.greatLakesModelPoints";
export const STATIONS_REFRESH_MS = 10 * 60 * 1000;
export const STATION_TEMPERATURE_MIN_SPAN_C = 3;

let map = null;
let stationsLayer = null;
let stationMarkers = [];
let modelPointsLayer = null;
let modelPointsRenderer = null;
let stationsPayload = null;
let stationsLoadedAt = 0;
let stationsRefreshTimer = null;
let stationsRequest = null;
let modelPointsRequest = null;
let modelPointsTimer = null;
let layerRange = null;
let stationsMessage = "";
let modelPointsMessage = "";
let riversLayer = null;
let riverMarkers = [];
let riversPayload = null;
let riversRequest = null;
let riversRefreshTimer = null;
let riversMessage = "";
let riverLinesLayer = null;
let riverLinesRenderer = null;
let riverLinesData = null;
let riverLinesPromise = null;
let riverLinesMessage = "";

function stored(key) {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}

function store(key, enabled) {
  try { localStorage.setItem(key, enabled ? "1" : "0"); } catch { /* storage unavailable */ }
}

function toggle(name) {
  return document.querySelector(`[data-gl-${name}]`);
}

function setPointsStatus() {
  const node = document.querySelector("[data-gl-points-status]");
  if (node) node.textContent = [stationsMessage, riversMessage, riverLinesMessage, modelPointsMessage].filter(Boolean).map(translate).join("\n");
}

export function relativeTimeLabel(isoTime, now = Date.now()) {
  const time = Date.parse(isoTime);
  if (Number.isNaN(time)) return translate("at an unknown time");
  const minutes = Math.max(0, Math.round((now - time) / 60000));
  if (minutes < 1) return translate("just now");
  if (minutes < 60) return translate("{count} min ago").replace("{count}", String(minutes));
  const hours = Math.floor(minutes / 60), remainder = minutes % 60;
  return remainder
    ? translate("{hours} h {minutes} min ago").replace("{hours}", String(hours)).replace("{minutes}", String(remainder))
    : translate("{count} h ago").replace("{count}", String(hours));
}

export function shortTemperatureLabel(temperatureC) {
  const unit = typeof unitPreference === "function" ? unitPreference("waterTemperature") : "C";
  const value = typeof convertUnitValue === "function" ? Number(convertUnitValue(temperatureC, "C", unit)) : temperatureC;
  return `${Math.round(value)}°`;
}

// Stations share the temperature overlay's colour range while it shows the
// surface, so a buoy and the water around it read the same colour.
export function stationTemperatureRange(stations, overlayRange = null) {
  if (overlayRange && Number.isFinite(overlayRange.minC) && Number.isFinite(overlayRange.maxC)) return overlayRange;
  const values = stations.flatMap((station) => [station.waterTemperature?.temperatureC, station.waterTemperatureAtDepth?.temperatureC]).filter(Number.isFinite);
  if (!values.length) return { minC: 0, maxC: STATION_TEMPERATURE_MIN_SPAN_C };
  let minC = Math.min(...values), maxC = Math.max(...values);
  if (maxC - minC < STATION_TEMPERATURE_MIN_SPAN_C) {
    const middle = (minC + maxC) / 2;
    minC = middle - STATION_TEMPERATURE_MIN_SPAN_C / 2;
    maxC = middle + STATION_TEMPERATURE_MIN_SPAN_C / 2;
  }
  return { minC, maxC };
}

export function stationMarkerHtml(station, range) {
  const surfaceTemperature = station.waterTemperature?.temperatureC;
  const depthTemperature = station.waterTemperatureAtDepth?.temperatureC;
  const isDepth = !Number.isFinite(surfaceTemperature) && Number.isFinite(depthTemperature);
  const temperature = isDepth ? depthTemperature : surfaceTemperature;
  const current = (station.current?.values || [])[0];
  const hasTemperature = Number.isFinite(temperature);
  const hasOtherData = Boolean(station.waves || station.current);
  const color = hasTemperature ? paletteColor((temperature - range.minC) / (range.maxC - range.minC), TEMPERATURE_COLOR_STOPS)
    : hasOtherData ? "rgb(217, 70, 239)" : "rgb(148, 163, 184)";
  return html`<span class="great-lakes-station${current ? " has-current" : ""}" style="--station-color: ${color}">
    <i class="great-lakes-station-dot" aria-hidden="true"></i>${hasTemperature ? html`<b title="${translate(isDepth ? "Water temperature at depth" : "Surface water temperature")}">${shortTemperatureLabel(temperature)}${isDepth ? "↓" : ""}</b>` : ""}${current ? html`<svg class="great-lakes-station-arrow" viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${Math.round(current.directionDegrees)}deg)"><path d="M12 2.5 19 20.5 12 16.2 5 20.5Z"/></svg>` : ""}
  </span>`;
}

export function stationPopupHtml(station, now = Date.now(), historyHtml = null) {
  const temperature = station.waterTemperature;
  const temperatureAtDepth = station.waterTemperatureAtDepth;
  const current = station.current;
  const details = [station.type, station.owner, station.id].filter(Boolean).join(" · ");
  const temperatureBlock = temperature ? readingHtml({
    label: "Water temperature",
    value: waterTemperatureLabel(temperature.temperatureC),
    note: translate("Measured {age}").replace("{age}", relativeTimeLabel(temperature.observedAt, now))
  }) : "";
  const temperatureAtDepthBlock = temperatureAtDepth ? readingHtml({
    label: Number.isFinite(temperatureAtDepth.depthMeters)
      ? `Water temperature at ${currentProfileDepthLabel(temperatureAtDepth.depthMeters)}` : "Water temperature at depth",
    value: waterTemperatureLabel(temperatureAtDepth.temperatureC),
    note: `${Number.isFinite(temperatureAtDepth.qualityFlag) ? `QARTOD ${temperatureAtDepth.qualityFlag} · ` : ""}${translate("Measured {age}").replace("{age}", relativeTimeLabel(temperatureAtDepth.observedAt, now))}`
  }) : "";
  const waves = station.waves;
  const waveDetails = waves ? [
    Number.isFinite(waves.periodSeconds) ? translate("{value} s period").replace("{value}", String(Math.round(waves.periodSeconds))) : "",
    Number.isFinite(waves.directionDegrees) ? waveDirectionText(waves.directionDegrees) : ""
  ].filter(Boolean).join(" · ") : "";
  const chop = waves ? waveChopLabel(waves.heightMeters) : "";
  const wavesBlock = waves ? readingHtml({
    label: chop ? `Waves · ${chop}` : "Waves",
    value: waveHeightLabel(waves.heightMeters),
    note: `${waveDetails ? `${waveDetails} · ` : ""}${translate("Measured {age}").replace("{age}", relativeTimeLabel(waves.observedAt, now))}`
  }) : "";
  const currentRows = current ? joinHtml(current.values.map((value) => {
    const still = value.speedMetersPerSecond < 0.001;
    const direction = still ? translate("Still") : `${translate("Toward")} ${currentDirectionLabel(value.directionDegrees)} · ${Math.round(value.directionDegrees) % 360}°`;
    return html`<div role="listitem"><span>${currentProfileDepthLabel(value.depthMeters)}</span><strong>${currentSpeedLabel(value.speedMetersPerSecond)}</strong><span>${still ? "" : directionIconHtml(value.directionDegrees)}${direction}</span></div>`;
  }), "") : "";
  const currentBlock = current ? html`<section class="gl-reading">
    <span class="gl-reading-label">${translate("Current by depth")}</span>
    <div class="gl-current-table" role="list">${currentRows}</div>
    <span class="gl-reading-note">${translate("Measured {age}").replace("{age}", relativeTimeLabel(current.observedAt, now))}</span>
  </section>` : "";
  return html`<article class="gl-card">
    <header class="gl-card-head"><strong class="gl-card-title">${station.name}</strong><span class="gl-card-sub">${details}</span></header>
    ${temperatureBlock}${temperatureAtDepthBlock}${wavesBlock}${currentBlock}
    <section class="gl-station-history" data-gl-station-history>${historyHtml || html`<span class="gl-reading-label">${translate("Past 90 days")}</span><p class="gl-reading-note">${translate("Loading saved readings…")}</p>`}</section>
    <a class="gl-card-link" href="${station.url}" target="_blank" rel="noopener noreferrer">${translate("NOAA station page")}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12"/></svg></a>
  </article>`;
}

// Join the usual six-hourly station samples, but break when a sample is missing.
export const STATION_HISTORY_GAP_MS = 7 * 3600 * 1000;
const SPARK_WIDTH = 960;
const SPARK_HEIGHT = 150;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function quantile(sorted, fraction) {
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position), upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function withoutExtremeOutliers(points) {
  const ordered = (points || [])
    .filter((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]))
    .sort((a, b) => a[0] - b[0]);
  if (ordered.length < 5) return ordered;
  const sorted = ordered.map((point) => point[1]).sort((a, b) => a - b);
  const centralSpread = quantile(sorted, 0.75) - quantile(sorted, 0.25);
  return ordered.filter((point, index) => {
    const neighbors = ordered.slice(Math.max(0, index - 4), Math.min(ordered.length, index + 5))
      .filter((_, offset) => Math.max(0, index - 4) + offset !== index).map((entry) => entry[1]);
    if (neighbors.length < 4) return true;
    const center = median(neighbors);
    const localMad = median(neighbors.map((value) => Math.abs(value - center)));
    const noiseFloor = Math.max(centralSpread * 0.02, Math.abs(center) * 1e-8, 1e-9);
    return Math.abs(point[1] - center) <= Math.max(localMad * 1.4826 * 6, noiseFloor);
  });
}

function shortDate(milliseconds) {
  return new Date(milliseconds).toLocaleDateString(locale(), { month: "short", day: "numeric" });
}

// A small line chart of one station reading over the saved days; `points` are [milliseconds, value], oldest first.
export function stationSparklineHtml({ label, points, format, selected = null }) {
  const usable = withoutExtremeOutliers(points);
  if (usable.length < 2) return "";
  const first = usable[0][0], last = usable[usable.length - 1][0];
  const values = usable.map(([, value]) => value);
  let low = Math.min(...values), high = Math.max(...values);
  if (high - low < 1e-6) { low -= 0.5; high += 0.5; }
  const span = Math.max(1, last - first), pad = 12;
  const x = (time) => ((time - first) / span * SPARK_WIDTH).toFixed(1);
  const y = (value) => (pad + (1 - (value - low) / (high - low)) * (SPARK_HEIGHT - 2 * pad)).toFixed(1);
  const valueTicks = Array.from({ length: 5 }, (_, index) => high - (high - low) * index / 4);
  const timeTicks = Array.from({ length: 5 }, (_, index) => first + (last - first) * index / 4);
  const grid = html`
    ${valueTicks.map((value) => html`<line class="gl-spark-gridline" x1="0" x2="${SPARK_WIDTH}" y1="${y(value)}" y2="${y(value)}"/>`)}
    ${timeTicks.map((time) => html`<line class="gl-spark-gridline gl-spark-gridline--vertical" x1="${x(time)}" x2="${x(time)}" y1="${pad}" y2="${SPARK_HEIGHT - pad}"/>`)}
  `;
  let path = "";
  usable.forEach(([time, value], index) => {
    const joined = index > 0 && time - usable[index - 1][0] <= STATION_HISTORY_GAP_MS;
    path += `${joined ? "L" : "M"}${x(time)} ${y(value)}`;
  });
  const marker = Number.isFinite(selected) && selected >= first && selected <= last
    ? html`<line class="gl-spark-marker" x1="${x(selected)}" x2="${x(selected)}" y1="${pad}" y2="${SPARK_HEIGHT - pad}"/>` : "";
  const latest = usable[usable.length - 1][1];
  return html`<div class="gl-spark">
    <div class="gl-spark-head"><span>${label}</span><strong>${format(latest)}</strong></div>
    <div class="gl-spark-detailed">
      <div class="gl-spark-y-axis" aria-hidden="true">${valueTicks.map((value) => html`<span>${format(value)}</span>`)}</div>
      <div class="gl-spark-plot">
        <svg viewBox="0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}" preserveAspectRatio="none" role="img" aria-label="${translate("{label} from {start} to {end}: {low} to {high}").replace("{label}", label).replace("{start}", shortDate(first)).replace("{end}", shortDate(last)).replace("{low}", format(low)).replace("{high}", format(high))}">${grid}${marker}<path d="${path}"/></svg>
        <div class="gl-spark-axis gl-spark-axis--detailed">${timeTicks.map((time) => html`<span>${shortDate(time)}</span>`)}</div>
        <p class="gl-spark-range">${translate("Range: {low} – {high}").replace("{low}", format(low)).replace("{high}", format(high))}</p>
      </div>
    </div>
  </div>`;
}

// The station's saved readings (``/history/stations/<id>``) as small charts.
export function stationHistoryHtml(history, selected = null) {
  const series = (entries, pick) => (entries || []).map((entry) => [entry[0] * 1000, pick(entry)]);
  const reportedSeries = Array.isArray(history?.series) ? history.series : [];
  const hasReportedWaterTemperature = reportedSeries.some((item) => item.kind === "waterTemperature");
  const depthReadings = !hasReportedWaterTemperature ? (history?.temperatureAtDepth || []) : [];
  const depthGroups = new Map();
  depthReadings.forEach((entry) => {
    const depth = Number.isFinite(entry[2]) ? entry[2] : null;
    const key = depth === null ? "unknown" : String(depth);
    if (!depthGroups.has(key)) depthGroups.set(key, { depth, points: [] });
    depthGroups.get(key).points.push([entry[0] * 1000, entry[1]]);
  });
  const savedDepthCharts = [...depthGroups.values()].map(({ depth, points }) => stationSparklineHtml({
    label: `${translate("Water temperature at depth")}${depth === null ? "" : ` · ${formatUnitValue(depth, "depth", "m", { decimals: 1 })}`}`,
    points,
    format: (value) => waterTemperatureLabel(value),
    selected
  }));
  const reportedCharts = reportedSeries.map((item) => {
    const points = (item.values || []).map(([epoch, value]) => [epoch * 1000, value]);
    if (!points.length) return "";
    const kind = ["waterTemperature", "airTemperature"].includes(item.kind) ? item.kind : null;
    const format = (value) => kind
      ? formatUnitValue(value, kind, "C", { decimals: 1 })
      : `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 3 })}${item.units ? ` ${item.units}` : ""}`;
    const depth = Number.isFinite(item.depthMeters)
      ? ` · ${formatUnitValue(item.depthMeters, "depth", "m", { decimals: 1 })}` : "";
    return stationSparklineHtml({ label: `${translate(item.label || item.variable || "Measured variable")}${depth}`, points, format, selected });
  }).filter((chart) => String(chart));
  const charts = [
    ...(hasReportedWaterTemperature ? [] : [stationSparklineHtml({ label: translate("Water temperature"), points: series(history?.temperature, (entry) => entry[1]), format: waterTemperatureLabel, selected })]),
    stationSparklineHtml({ label: translate("Wave height"), points: series(history?.waves, (entry) => entry[1]), format: waveHeightLabel, selected }),
    stationSparklineHtml({ label: translate("Current (top reading)"), points: series(history?.current, (entry) => entry[1]?.[1]), format: currentSpeedLabel, selected }),
    ...savedDepthCharts,
    ...reportedCharts
  ].filter((chart) => String(chart));
  const pastDays = translate("Past {days} days").replace("{days}", String(history?.days || 90));
  if (!charts.length) return html`<span class="gl-reading-label">${pastDays}</span><p class="gl-reading-note">${translate("Not enough saved readings yet.")}</p>`;
  return html`<span class="gl-reading-label">${pastDays}</span>${history?.seriesStatus?.partial ? html`<p class="gl-reading-note">${translate("Some source data could not be loaded; available measurements are shown.")}</p>` : ""}${charts}`;
}

// Saved readings per station, kept a few minutes: the popup's content is rebuilt from it when it opens.
const stationHistories = new Map();
const STATION_HISTORY_MAX_AGE_MS = 10 * 60 * 1000;

function savedStationHistoryHtml(station) {
  const saved = stationHistories.get(station.id);
  if (!saved) return null;
  if ("error" in saved) {
    return html`<span class="gl-reading-label">${translate("Past 90 days")}</span><p class="gl-reading-note">${translate(saved.error === 404 ? "No saved readings for this station yet." : "Saved readings are unavailable right now.")}</p>`;
  }
  return stationHistoryHtml(saved.history, greatLakesTimeParams().time ? greatLakesHistoryMs : null);
}

async function loadStationHistory(station, popup) {
  const saved = stationHistories.get(station.id);
  if (saved && (saved.loading || Date.now() - saved.at < STATION_HISTORY_MAX_AGE_MS)) return;
  stationHistories.set(station.id, { loading: true, at: Date.now() });
  try {
    stationHistories.set(station.id, { history: await window.noaaGreatLakesApi.stationHistory({ id: station.id }), at: Date.now() });
  } catch (error) {
    // An error is retried the next time the popup opens.
    stationHistories.set(station.id, { error: /\(404\)/.test(error.message) ? 404 : 503, at: 0 });
  }
  if (popup.isOpen()) popup.update();
}

export function overlapsAny(box, boxes) {
  return boxes.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top);
}

// Greedy label placement: a label that would overlap one already placed
// collapses to its coloured dot, which stays clickable.
function declutterStations() {
  if (!map) return;
  const placed = [];
  stationMarkers.forEach((marker) => {
    const element = marker.getElement()?.querySelector(".great-lakes-station");
    if (!element) return;
    element.classList.remove("is-compact");
    const point = map.latLngToContainerPoint(marker.getLatLng());
    const width = element.offsetWidth || 48, height = element.offsetHeight || 20;
    const box = { left: point.x - 10, right: point.x - 10 + width, top: point.y - height / 2, bottom: point.y + height / 2 };
    if (overlapsAny(box, placed)) {
      element.classList.add("is-compact");
      placed.push({ left: point.x - 8, right: point.x + 8, top: point.y - 8, bottom: point.y + 8 });
    } else {
      placed.push(box);
    }
  });
}

function renderStations() {
  if (!stationsLayer) return;
  stationsLayer.clearLayers();
  stationMarkers = [];
  if (greatLakesAnimationActive() || !toggle("stations")?.checked || !stationsPayload) return;
  const stations = stationsPayload.stations || [];
  const range = stationTemperatureRange(stations, layerRange);
  // Current meters and offshore buoys keep their labels first when crowded.
  const priority = (station) => (station.current ? 0 : station.type === "Buoy" ? 1 : 2);
  [...stations].sort((first, second) => priority(first) - priority(second)).forEach((station) => {
    const icon = L.divIcon({ className: "great-lakes-station-marker", iconSize: [0, 0], iconAnchor: [0, 0], html: String(stationMarkerHtml(station, range)) });
    const marker = L.marker([station.latitude, station.longitude], { icon, pane: "greatLakesStations", title: station.name, alt: station.name, riseOnHover: true })
      .bindPopup(() => String(stationPopupHtml(station, Date.now(), savedStationHistoryHtml(station))), { className: "gl-popup", minWidth: 240, maxWidth: 290 })
      .on("popupopen", (event) => loadStationHistory(station, event.popup))
      .addTo(stationsLayer);
    stationMarkers.push(marker);
  });
  declutterStations();
  const withCurrents = stations.filter((station) => station.current).length;
  const past = stationsPayload.historyTime;
  stationsMessage = past
    ? (stations.length ? translate("{count} buoys with saved readings for {time}{currents}.")
      .replace("{count}", String(stations.length)).replace("{time}", historyTimeLabel(past)).replace("{currents}", withCurrents ? translate(", {count} with current meters").replace("{count}", String(withCurrents)) : "")
      : translate("No saved buoy readings for {time}.").replace("{time}", historyTimeLabel(past)))
    : stations.length
      ? translate("{count} buoys reporting{currents}. Data last received at {time}.")
        .replace("{count}", String(stations.length)).replace("{currents}", withCurrents ? translate(", {count} with current meters").replace("{count}", String(withCurrents)) : "")
        .replace("{time}", new Date(stationsLoadedAt).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" }))
      : translate("No buoys are reporting right now.");
  setPointsStatus();
}

async function loadStations() {
  if (!toggle("stations")?.checked) return;
  stationsRequest?.abort();
  stationsRequest = new AbortController();
  stationsMessage = translate("Loading NOAA buoys…");
  setPointsStatus();
  try {
    stationsPayload = await window.noaaGreatLakesApi.observations({ signal: stationsRequest.signal, ...greatLakesTimeParams() });
    stationsLoadedAt = Date.now();
    renderStations();
  } catch (error) {
    if (error.name === "AbortError") return;
    stationsMessage = translate("NOAA buoys are unavailable. Try again shortly.");
    setPointsStatus();
  }
}

function setStationsEnabled(enabled) {
  store(STATIONS_STORAGE_KEY, enabled);
  clearInterval(stationsRefreshTimer);
  if (!enabled) {
    stationsRequest?.abort();
    stationsLayer?.clearLayers();
    stationsMessage = "";
    setPointsStatus();
    return;
  }
  loadStations();
  stationsRefreshTimer = setInterval(loadStations, STATIONS_REFRESH_MS);
}

// A river's past week of gauge readings, kept a few minutes for its popup.
const riverSeries = new Map();
const RIVER_SERIES_MAX_AGE_MS = 15 * 60 * 1000;

function savedRiverSeriesHtml(river) {
  const saved = riverSeries.get(river.id);
  if (!saved || saved.loading) return null;
  if (saved.error) return html`<span class="gl-reading-label">${translate("Past 7 days")}</span><p class="gl-reading-note">${translate("The past week of readings is unavailable right now.")}</p>`;
  return riverSeriesHtml(saved.payload, stationSparklineHtml);
}

async function loadRiverSeries(river, popup) {
  const saved = riverSeries.get(river.id);
  if (saved && (saved.loading || Date.now() - saved.at < RIVER_SERIES_MAX_AGE_MS)) return;
  riverSeries.set(river.id, { loading: true, at: Date.now() });
  try {
    riverSeries.set(river.id, { payload: await window.noaaGreatLakesApi.river({ id: river.id }), at: Date.now() });
  } catch {
    // Retried the next time the popup opens.
    riverSeries.set(river.id, { error: true, at: 0 });
  }
  if (popup.isOpen()) popup.update();
}

function renderRivers() {
  if (!riversLayer) return;
  const openRiverId = riverMarkers.find((marker) => marker.isPopupOpen())?.riverId ?? null;
  riversLayer.clearLayers();
  riverMarkers = [];
  if (!toggle("rivers")?.checked || !riversPayload) return;
  const now = Date.now();
  for (const river of riversPayload.rivers || []) {
    if (!Number.isFinite(river.latitude) || !Number.isFinite(river.longitude)) continue;
    const icon = L.divIcon({ className: "great-lakes-river-marker", iconSize: [24, 24], iconAnchor: [12, 12], html: String(riverMarkerHtml(river, now)) });
    const title = riverMarkerTitle(river, now);
    const marker = L.marker([river.latitude, river.longitude], { icon, pane: "greatLakesStations", title, alt: title, riseOnHover: true })
      .bindPopup(() => String(riverPopupHtml(river, Date.now(), savedRiverSeriesHtml(river))), { className: "gl-popup", minWidth: 250, maxWidth: 300 })
      .on("popupopen", (event) => loadRiverSeries(river, event.popup))
      .addTo(riversLayer);
    marker.riverId = river.id;
    riverMarkers.push(marker);
  }
  if (openRiverId !== null) riverMarkers.find((marker) => marker.riverId === openRiverId)?.openPopup();
  riversMessage = riversStatusMessage(riversPayload, now);
  setPointsStatus();
}

function riverForFlowline(flowline) {
  if (!flowline?.gaugeId || !riversPayload) return null;
  const match = /^(wsc|usgs):(.+)$/i.exec(flowline.gaugeId);
  if (!match) return null;
  const agency = match[1].toLowerCase() === "wsc" ? "ECCC" : "USGS";
  const gaugeId = match[2];
  return (riversPayload.rivers || []).find((river) =>
    (river.gauges || []).some((gauge) => gauge.agency === agency && gauge.id === gaugeId)
  ) || null;
}

function riverLineStyle(feature) {
  const flowClass = Math.max(0, Math.min(4, Number(feature?.properties?.flowClass) || 0));
  return {
    color: "#4ea9dd",
    opacity: 0.86,
    weight: [0.7, 1.1, 1.6, 2.3, 3.4][flowClass],
    lineCap: "round",
    lineJoin: "round",
    bubblingMouseEvents: false,
  };
}

function createRiverLinesLayer(data) {
  return L.geoJSON(data, {
    pane: "greatLakesRiverLines",
    renderer: riverLinesRenderer,
    style: riverLineStyle,
    smoothFactor: 1.4,
    onEachFeature: (feature, featureLayer) => {
      const flowline = feature.properties || {};
      featureLayer.bindTooltip(flowline.name || translate("Great Lakes river"), { sticky: true, opacity: 0.96 });
      featureLayer.bindPopup(() => {
        const river = riverForFlowline(flowline);
        return String(river
          ? riverPopupHtml(river, Date.now(), savedRiverSeriesHtml(river), flowline)
          : riverFlowlinePopupHtml(flowline));
      }, { className: "gl-popup gl-river-popup", maxWidth: 520 });
      featureLayer.on("popupopen", (event) => {
        const river = riverForFlowline(flowline);
        if (river) loadRiverSeries(river, event.popup);
      });
      featureLayer.on("mouseover", (event) => event.target.setStyle({ color: "#9bdcff", opacity: 1 }));
      featureLayer.on("mouseout", (event) => {
        if (riverLinesLayer) riverLinesLayer.resetStyle(event.target);
      });
    },
  });
}

async function loadRiverLines() {
  if (!toggle("rivers")?.checked) return;
  if (!riverLinesData) {
    riverLinesMessage = translate("Loading river courses…");
    setPointsStatus();
    riverLinesPromise ||= fetch("/static/data/river-lines.geojson?v=1", { cache: "force-cache" })
      .then((response) => {
        if (!response.ok) throw new Error(`River course data returned HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => { riverLinesData = data; return data; })
      .catch((error) => { riverLinesPromise = null; throw error; });
  }
  try {
    const data = riverLinesData || await riverLinesPromise;
    if (!toggle("rivers")?.checked) return;
    riverLinesLayer ||= createRiverLinesLayer(data);
    if (!map.hasLayer(riverLinesLayer)) riverLinesLayer.addTo(map);
    riverLinesMessage = "";
    setPointsStatus();
  } catch {
    if (toggle("rivers")?.checked) {
      riverLinesMessage = translate("River courses are unavailable right now. Toggle Rivers off and on to retry.");
      setPointsStatus();
    }
  }
}

async function loadRivers() {
  if (!toggle("rivers")?.checked) return;
  riversRequest?.abort();
  riversRequest = new AbortController();
  if (!riversPayload) {
    riversMessage = translate("Loading river gauges…");
    setPointsStatus();
  }
  try {
    riversPayload = await window.noaaGreatLakesApi.rivers({ signal: riversRequest.signal });
    renderRivers();
  } catch (error) {
    if (error.name === "AbortError") return;
    riversMessage = riversPayload
      ? translate("River gauge readings could not be refreshed; showing the last ones loaded.")
      : translate("River gauge readings are unavailable right now.");
    setPointsStatus();
  }
}

function setRiversEnabled(enabled) {
  store(RIVERS_STORAGE_KEY, enabled);
  clearInterval(riversRefreshTimer);
  if (!enabled) {
    riversRequest?.abort();
    riversLayer?.clearLayers();
    riverLinesLayer?.remove();
    riverMarkers = [];
    riversMessage = "";
    riverLinesMessage = "";
    setPointsStatus();
    return;
  }
  renderRivers();
  loadRiverLines();
  loadRivers();
  riversRefreshTimer = setInterval(loadRivers, STATIONS_REFRESH_MS);
}

export function modelPointKind() {
  const layer = greatLakesControlValue("layer");
  return layer === "currents" || layer === "waves" || layer === "wind" ? layer : "temperature";
}

const MODEL_POINT_LABELS = {
  wind: "wind calculation points (GFS 0.25° grid)",
  currents: "current calculation points (model triangle centres)",
  waves: "wave calculation points (2.5 km wave model grid)",
  temperature: "temperature calculation points (model mesh nodes)"
};

async function loadModelPoints() {
  modelPointsRequest?.abort();
  modelPointsLayer?.clearLayers();
  if (!map || !toggle("model-points")?.checked) return;
  const models = greatLakesModelsForView(map);
  if (!models.length) {
    modelPointsMessage = translate("Move the map over a Great Lake to see model calculation points.");
    setPointsStatus();
    return;
  }
  const kind = modelPointKind();
  const bounds = map.getBounds().pad(0.05);
  modelPointsRequest = new AbortController();
  modelPointsMessage = translate("Loading model calculation points…");
  setPointsStatus();
  try {
    const payload = await window.noaaGreatLakesApi.modelPoints({
      kind, models: models.join(","), signal: modelPointsRequest.signal,
      south: Math.max(-90, bounds.getSouth()).toFixed(4), west: Math.max(-180, bounds.getWest()).toFixed(4),
      north: Math.min(90, bounds.getNorth()).toFixed(4), east: Math.min(180, bounds.getEast()).toFixed(4)
    });
    const label = translate(MODEL_POINT_LABELS[kind]);
    if (payload.tooMany) {
      modelPointsMessage = translate("Zoom in to see model points: {count} {label} are in this view.")
        .replace("{count}", payload.count.toLocaleString(locale())).replace("{label}", label);
    } else {
      const points = payload.points || [];
      for (let index = 0; index < points.length; index += 2) {
        L.circleMarker([points[index], points[index + 1]], {
          renderer: modelPointsRenderer, interactive: false, radius: 2.4, weight: 1,
          color: "rgba(255, 255, 255, 0.92)", fillColor: "#0b1730", fillOpacity: 0.92
        }).addTo(modelPointsLayer);
      }
      modelPointsMessage = translate("{count} {label} in view.").replace("{count}", payload.count.toLocaleString(locale())).replace("{label}", label);
    }
    setPointsStatus();
  } catch (error) {
    if (error.name === "AbortError") return;
    modelPointsMessage = translate("NOAA model calculation points are unavailable. Try again shortly.");
    setPointsStatus();
  }
}

function scheduleModelPoints(delay = 220) {
  clearTimeout(modelPointsTimer);
  modelPointsTimer = setTimeout(loadModelPoints, delay);
}

function setModelPointsEnabled(enabled) {
  store(MODEL_POINTS_STORAGE_KEY, enabled);
  if (enabled) { scheduleModelPoints(0); return; }
  clearTimeout(modelPointsTimer);
  modelPointsRequest?.abort();
  modelPointsLayer?.clearLayers();
  modelPointsMessage = "";
  setPointsStatus();
}

function attach(fishMap) {
  map = fishMap;
  setupShipwreckLayer(map);
  if (!map.getPane("greatLakesModelPoints")) {
    map.createPane("greatLakesModelPoints").style.zIndex = 450;
    map.getPane("greatLakesModelPoints").style.pointerEvents = "none";
  }
  if (!map.getPane("greatLakesStations")) map.createPane("greatLakesStations").style.zIndex = 590;
  modelPointsRenderer = L.canvas({ pane: "greatLakesModelPoints", padding: 0.1 });
  if (!map.getPane("greatLakesRiverLines")) map.createPane("greatLakesRiverLines").style.zIndex = 530;
  riverLinesRenderer = L.canvas({ pane: "greatLakesRiverLines", padding: 0.1 });
  modelPointsLayer = L.layerGroup().addTo(map);
  stationsLayer = L.layerGroup().addTo(map);
  riversLayer = L.layerGroup().addTo(map);
  map.on("moveend", () => { if (toggle("model-points")?.checked) scheduleModelPoints(); });
  map.on("zoomend", declutterStations);
  const stationsToggle = toggle("stations"), modelPointsToggle = toggle("model-points"), riversToggle = toggle("rivers");
  if (stationsToggle) stationsToggle.checked = stored(STATIONS_STORAGE_KEY);
  if (modelPointsToggle) modelPointsToggle.checked = stored(MODEL_POINTS_STORAGE_KEY);
  if (riversToggle) riversToggle.checked = stored(RIVERS_STORAGE_KEY);
  if (stationsToggle?.checked) setStationsEnabled(true);
  if (modelPointsToggle?.checked) setModelPointsEnabled(true);
  if (riversToggle?.checked) setRiversEnabled(true);
}

export function setup() {
  document.addEventListener("change", (event) => {
    if (!map) return;
    if (event.target.matches("[data-gl-stations]")) setStationsEnabled(event.target.checked);
    else if (event.target.matches("[data-gl-model-points]")) setModelPointsEnabled(event.target.checked);
    else if (event.target.matches("[data-gl-rivers]")) setRiversEnabled(event.target.checked);
    else if (event.target.matches("[data-gl-layer]") && toggle("model-points")?.checked) scheduleModelPoints();
  });

  // River readings and popups follow the map's unit system.
  document.addEventListener("map-units-changed", renderRivers);

  // Station dots use the colours on screen: the surface temperature range the map is fitted to.
  document.addEventListener("great-lakes-palette-range", (event) => {
    const { kind, minimum, maximum, depth } = event.detail || {};
    if (kind !== "temperature" || depth) return;
    layerRange = { minC: minimum, maxC: maximum };
    renderStations();
  });

  // A past hour on the map: stations show what they measured then.
  let shownTime = null;
  document.addEventListener("great-lakes-history-time", (event) => {
    const time = event.detail?.time || null;
    if (time === shownTime) return;
    shownTime = time;
    loadStations();
  });
  document.addEventListener("change", (event) => {
    if (event.target.matches("[data-gl-forecast]") && shownTime && !greatLakesTimeParams().time) {
      shownTime = null;
      loadStations();
    }
  });

  document.addEventListener("great-lakes-layer-loaded", (event) => {
    const { temperatureMetadata, depth } = event.detail || {};
    layerRange = temperatureMetadata && !depth && Number.isFinite(Number(temperatureMetadata.minC))
      ? { minC: Number(temperatureMetadata.minC), maxC: Number(temperatureMetadata.maxC) }
      : null;
    renderStations();
  });

  let animationActive = greatLakesAnimationActive();
  document.addEventListener("great-lakes-animation-state", (event) => {
    if (animationActive === event.detail.active) return;
    animationActive = event.detail.active;
    renderStations();
  });

  let attempts = 0;
  const attachWhenMapReady = setInterval(() => {
    attempts += 1;
    if (ui.fishMap && document.querySelector("[data-gl-stations]")) {
      clearInterval(attachWhenMapReady);
      attach(ui.fishMap);
    } else if (attempts > 600) {
      clearInterval(attachWhenMapReady);
    }
  }, 50);
}
