import { isUsableCoordinates } from "./app-media.js";
import { html, joinHtml } from "./html.js";
import { translate } from "./language.js";
import { MAP_BASEMAPS } from "./maps.js";
import { shouldIgnorePhotoCoordinates } from "./photos.js";
import { downsampleTrackSegments, tripTrackSegments } from "./trip-track.js";
import { L } from "./vendor.js";

function fishLocation(fish) {
  const photos = Array.isArray(fish.photos) ? fish.photos : [];
  const selected = photos.find(photo => photo?.id && photo.id === fish.photoLocationId);
  const hero = photos.find(photo => photo?.id && photo.id === fish.heroPhotoId);
  const privatePhoto = shouldIgnorePhotoCoordinates(selected?.coordinates);
  const point = [fish.coordinates, fish.manualCoordinates, fish.lockedLocationCoordinates]
    .find(point => isUsableCoordinates(point) && !(privatePhoto && shouldIgnorePhotoCoordinates(point)));
  if (point || !fish.landed) return point;
  return [selected, hero, ...photos].find(photo =>
    isUsableCoordinates(photo?.coordinates) && !shouldIgnorePhotoCoordinates(photo.coordinates))?.coordinates;
}

// Leaflet's interactive panes don't clone reliably for image export.
const width = 1024;
const height = 384;
let bathymetryLakes = null;
let bathymetryRequest = null;

export function loadShareBathymetry() {
  if (bathymetryLakes) return Promise.resolve(bathymetryLakes);
  if (!bathymetryRequest) {
    bathymetryRequest = fetch("/static/data/bathymetry/manifest.json")
      .then(response => {
        if (!response.ok) throw new Error("Great Lakes map shading could not be loaded.");
        return response.json();
      })
      .then(manifest => {
        if (!manifest.lakes || typeof manifest.lakes !== "object") throw new Error("Great Lakes map shading is invalid.");
        bathymetryLakes = Object.values(manifest.lakes).filter(lake => lake.image && Array.isArray(lake.bounds));
        return bathymetryLakes;
      })
      .catch(error => {
        bathymetryRequest = null;
        if (error.message === "Great Lakes map shading is invalid.") throw error;
        throw new Error("Great Lakes map shading could not be loaded.");
      });
  }
  return bathymetryRequest;
}

function basemapTiles(origin, zoom, basemap) {
  const terrain = { url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png" };
  const base = basemap === "terrain" ? terrain : MAP_BASEMAPS?.[basemap];
  if (!base) return "";
  const tiles = [];
  const count = 2 ** zoom;
  for (let y = Math.max(0, Math.floor(origin.y / 256)); y < Math.min(count, (origin.y + height) / 256); y++) {
    for (let x = Math.floor(origin.x / 256); x < (origin.x + width) / 256; x++) {
      const url = L.Util.template(base.url, { s: "a", r: "", x: (x % count + count) % count, y, z: zoom });
      tiles.push(html`<img class="share-basemap-tile" alt="" crossorigin="anonymous" src="${url}" style="left:${(x * 256 - origin.x) * 100 / width}%;top:${(y * 256 - origin.y) * 100 / height}%">`);
    }
  }
  const attribution = basemap === "satellite" ? "Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community"
    : basemap === "terrain" ? "© OpenStreetMap contributors, SRTM | © OpenTopoMap" : "© OpenStreetMap contributors";
  return html`${joinHtml(tiles)}<small>${attribution}</small>`;
}

export function shareTrackMap(trip, events, accent, background, basemap = "standard", print = false) {
  const segments = downsampleTrackSegments(tripTrackSegments(trip), 320);
  const markers = events.flatMap(fish => {
    const point = fishLocation(fish);
    return point ? [{ point, landed: fish.landed }] : [];
  });
  const title = html`<h4>${translate("Track & catch map")}</h4>`;
  if (!segments.length && !markers.length) {
    const message = html`<p>${translate("No trip track or catch locations saved.")}</p>`;
    return print ? message : html`<section class="share-track-map">${title}${message}</section>`;
  }

  const project = point => L.CRS.EPSG3857.latLngToPoint(L.latLng(point.latitude, point.longitude), 0);
  const bounds = L.bounds([...segments.flat(), ...markers.map(marker => marker.point)].map(project));
  const span = bounds.getSize();
  const zoom = Math.max(0, Math.min(16, Math.floor(Math.log2(Math.min((width - 80) / span.x, (height - 80) / span.y)))));
  const origin = bounds.getCenter().multiplyBy(2 ** zoom).subtract([width / 2, height / 2]).round();
  const pixel = point => project(point).multiplyBy(2 ** zoom).subtract(origin).round();
  const lakeImages = (bathymetryLakes || []).flatMap(lake => {
    const [[south, west], [north, east]] = lake.bounds;
    const topLeft = pixel({ latitude: north, longitude: west });
    const bottomRight = pixel({ latitude: south, longitude: east });
    if (bottomRight.x < 0 || topLeft.x > width || bottomRight.y < 0 || topLeft.y > height) return [];
    return [html`<img class="share-bathymetry" alt="" src="${lake.image}" style="left:${topLeft.x * 100 / width}%;top:${topLeft.y * 100 / height}%;width:${(bottomRight.x - topLeft.x) * 100 / width}%;height:${(bottomRight.y - topLeft.y) * 100 / height}%">`];
  });
  const dot = (point, color, radius) => {
    const { x, y } = pixel(point);
    return html`<circle cx="${x}" cy="${y}" r="${radius}" fill="${color}" stroke="${background}" stroke-width="3"/>`;
  };
  const track = joinHtml(segments.map(segment => {
    const points = segment.map(pixel).map(({ x, y }) => `${x},${y}`).join(" ");
    return html`<polyline points="${points}" fill="none" stroke="${background}" stroke-width="9"/>
      <polyline points="${points}" fill="none" stroke="${accent}" stroke-width="5"/>
      ${dot(segment[0], accent, 7)}${segment.length > 1 ? dot(segment.at(-1), accent, 7) : ""}`;
  }));
  const lost = "#eda45d";
  const frame = html`<div class="share-track-frame">
      ${basemapTiles(origin, zoom, basemap)}
      ${joinHtml(lakeImages)}
      <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${translate("Track & catch map")}" stroke-linejoin="round">
        ${track}
        ${joinHtml(markers.map(marker => dot(marker.point, marker.landed ? accent : lost, 11)))}
      </svg>
    </div>`;
  if (print) {
    const keys = [
      segments.length && translate("Track"),
      markers.some(marker => marker.landed) && translate("Landed"),
      markers.some(marker => !marker.landed) && html`<span style="color:${lost}">${translate("Lost")}</span>`
    ].filter(Boolean);
    return html`${frame}<div class="print-coordinates">${joinHtml(keys, " / ")}</div>`;
  }
  return html`<section class="share-track-map">${title}${frame}
    <div class="share-track-legend">
      ${segments.length ? html`<span class="track-key">${translate("Track")}</span>` : ""}
      ${markers.some(marker => marker.landed) ? html`<span>${translate("Landed")}</span>` : ""}
      ${markers.some(marker => !marker.landed) ? html`<span style="--report-accent:${lost}">${translate("Lost")}</span>` : ""}
    </div>
  </section>`;
}
