import { isRunningTrip } from "./app-normalization.js";
import { convertUnitValue, unitPreference } from "./app-units.js";
import { html } from "./html.js";
import { locale, translate } from "./language.js";
import { addSeamlessTileLayer } from "./maps.js";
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

function trackDistance(segments) {
  let meters = 0;
  for (const points of segments) {
    for (let i = 1; i < points.length; i++) meters += distanceMeters(points[i - 1], points[i]);
  }
  const unit = unitPreference("distance") || "km";
  const value = convertUnitValue(meters, "m", unit);
  const decimals = value < 0.1 ? 3 : value < 10 ? 2 : 1;
  return `${value.toLocaleString(locale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} ${unit}`;
}

export function renderReportTrack(trip) {
  if (trip.isDraft || isRunningTrip(trip)) return "";
  const segments = tripTrackSegments(trip);
  if (!segments.length) return "";
  const title = html`<div class="report-section-title"><h3>${translate("Recorded track")}</h3><p>${trackDistance(segments)}</p></div>`;
  return html`<section class="report-map-section" data-report-track>
    ${title}
    <button class="button secondary" type="button" data-expand-track>${translate("Expand track")}</button>
    ${segments.some(segment => segment.length > 1) ? "" : html`<p class="track-message">${translate("Not enough GPS data to draw a route yet.")}</p>`}
    <div class="recorded-track-map" aria-label="${translate("Recorded trip track map")}"></div>
    <dialog class="dialog recorded-track-dialog" aria-label="${translate("Recorded track")}">
      ${title}
      <button class="button secondary" type="button" data-close-track>${translate("Close track")}</button>
    </dialog>
  </section>`;
}

let removeTrack;

export function mountReportTrack(summary, trip) {
  removeTrack?.();
  const section = summary.querySelector("[data-report-track]");
  if (!section) return;
  const container = section.querySelector(".recorded-track-map");
  const dialog = section.querySelector("dialog");
  const map = L.map(container, { scrollWheelZoom: false });
  addSeamlessTileLayer(map);
  const segments = downsampleTrackSegments(tripTrackSegments(trip), 2000);
  const bounds = L.latLngBounds([]);
  const marker = (point, color) => L.circleMarker(point, {
    radius: 6, color: "#fff", weight: 2, fillColor: color, fillOpacity: 1
  }).addTo(map);
  for (const segment of segments) {
    const points = segment.map(({ latitude, longitude }) => [latitude, longitude]);
    points.forEach(point => bounds.extend(point));
    if (points.length > 1) {
      L.polyline(points, { color: "#082235", weight: 7 }).addTo(map);
      L.polyline(points, { color: "#53d7fa", weight: 4 }).addTo(map);
    }
    marker(points[0], "#2abd87");
    if (points.length > 1) marker(points.at(-1), "#ed9957");
  }
  const fit = () => map.invalidateSize().fitBounds(bounds, { padding: [24, 24], maxZoom: 16, animate: false });
  fit();
  section.querySelector("[data-expand-track]").addEventListener("click", () => {
    dialog.append(container);
    dialog.showModal();
    fit();
  });
  dialog.querySelector("[data-close-track]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    section.insertBefore(container, dialog);
    if (section.isConnected && summary.open) fit();
  });
  removeTrack = () => {
    summary.removeEventListener("close", removeTrack);
    map.remove();
    removeTrack = null;
  };
  summary.addEventListener("close", removeTrack);
}
