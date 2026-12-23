import { isRunningTrip } from "./app-normalization.js";
import { convertUnitValue, unitPreference } from "./app-units.js";
import { ui } from "./app-state.js";
import { html } from "./html.js";
import { locale, translate } from "./language.js";
import { distanceMeters } from "./photos.js";
import { L } from "./vendor.js";

// Mobile starts a new segment after a pause or a gap of more than two minutes.
export function tripTrackSegments(trip) {
  const segments = [];
  const points = trip?.track?.points;
  if (!Array.isArray(points)) return segments;
  for (const point of points) {
    if (!Number.isFinite(point?.latitude) || Math.abs(point.latitude) > 90
      || !Number.isFinite(point.longitude) || Math.abs(point.longitude) > 180
      || !Number.isFinite(point.timestamp) || typeof point.segmentId !== "string") continue;
    const segment = segments.at(-1);
    const last = segment?.at(-1);
    if (!last || last.segmentId !== point.segmentId || point.timestamp - last.timestamp > 120_000) segments.push([point]);
    else segment.push(point);
  }
  return segments;
}

export function downsampleTrackSegments(segments, limit) {
  if (!Number.isInteger(limit) || limit < 2) return segments;
  return segments.map(points => points.length <= limit ? points : Array.from({ length: limit }, (_, i) =>
    points[Math.round(i * (points.length - 1) / (limit - 1))]));
}

export function tripTrackDistance(segments) {
  let meters = 0;
  for (const points of segments) {
    for (let i = 1; i < points.length; i++) meters += distanceMeters(points[i - 1], points[i]);
  }
  const unit = unitPreference("distance") || "km";
  const value = convertUnitValue(meters, "m", unit);
  const decimals = value < 0.1 ? 3 : value < 10 ? 2 : 1;
  return `${value.toLocaleString(locale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} ${unit}`;
}

export function reportTrackSegments(trip) {
  return trip?.isDraft || isRunningTrip(trip) ? [] : tripTrackSegments(trip);
}

export function renderReportTrack(trip) {
  const segments = reportTrackSegments(trip);
  if (!segments.length) return "";
  return html`
    <dialog class="dialog recorded-track-dialog" aria-label="${translate("Recorded track")}">
      <div class="report-section-title"><h3>${translate("Recorded track")}</h3><p>${tripTrackDistance(segments)}</p></div>
      <button class="button secondary" type="button" data-close-track>${translate("Close track")}</button>
    </dialog>
  `;
}

let removeTrack;

export function mountReportTrack(summary, trip) {
  removeTrack?.();
  const section = summary.querySelector("[data-report-track]");
  if (!section) return;
  const container = section.querySelector("#tripSummaryMap");
  const dialog = section.querySelector("dialog");
  const map = ui.tripSummaryMap;
  if (!container || !dialog || !map) return;
  const segments = downsampleTrackSegments(reportTrackSegments(trip), 2000);
  const trackLayer = L.layerGroup().addTo(map);
  const marker = (point, color) => L.circleMarker(point, {
    radius: 6, color: "#fff", weight: 2, fillColor: color, fillOpacity: 1, interactive: false
  }).addTo(trackLayer);
  for (const segment of segments) {
    const points = segment.map(({ latitude, longitude }) => [latitude, longitude]);
    if (points.length > 1) {
      L.polyline(points, { color: "#082235", weight: 7, interactive: false }).addTo(trackLayer);
      L.polyline(points, { color: "#53d7fa", weight: 4, interactive: false }).addTo(trackLayer);
    }
    marker(points[0], "#2abd87");
    if (points.length > 1) marker(points.at(-1), "#ed9957");
  }
  const expandButton = section.querySelector("[data-expand-track]");
  let returnBounds;
  const refreshMapSize = bounds => requestAnimationFrame(() => {
    if (!map.getContainer()) return;
    map.invalidateSize();
    if (bounds?.isValid()) map.fitBounds(bounds, { padding: [24, 24], animate: false });
  });
  const openTrack = () => {
    returnBounds = map.getBounds();
    dialog.append(container);
    dialog.showModal();
    refreshMapSize(returnBounds);
  };
  const closeTrack = () => dialog.close();
  const restoreMap = () => {
    section.insertBefore(container, dialog);
    if (section.isConnected && summary.open) refreshMapSize(returnBounds);
    returnBounds = null;
  };
  const closeSummary = () => removeTrack?.();
  expandButton?.addEventListener("click", openTrack);
  dialog.querySelector("[data-close-track]")?.addEventListener("click", closeTrack);
  dialog.addEventListener("close", restoreMap);
  summary.addEventListener("close", closeSummary, { once: true });
  removeTrack = () => {
    summary.removeEventListener("close", closeSummary);
    expandButton?.removeEventListener("click", openTrack);
    dialog.querySelector("[data-close-track]")?.removeEventListener("click", closeTrack);
    dialog.removeEventListener("close", restoreMap);
    if (dialog.open) dialog.close();
    if (map.hasLayer(trackLayer)) map.removeLayer(trackLayer);
    removeTrack = null;
  };
}
