import { L } from "./vendor.js";
import { cardRows, positionLabel } from "./cards.js";
import { html } from "./html.js";

const SHIPWRECKS_STORAGE_KEY = "logbook.greatLakesShipwrecks";
const SHIPWRECKS_URL = "/static/data/shipwrecks.geojson?v=5";
const SHIPWRECKS_PANE = "greatLakesShipwrecks";
const WRECK_STYLE = {
  color: "#182638",
  fillColor: "#f4bd4f",
  fillOpacity: 0.98,
  opacity: 1,
  weight: 1.5,
};

function sourceHref(value) {
  if (!value) return "";
  try {
    const url = new URL(String(value ?? ""), window.location.href);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function displayLostDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) return value || "";
  return new Date(`${value}T12:00:00Z`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function wreckPopup(feature) {
  const properties = feature.properties || {};
  const [longitude, latitude] = feature.geometry?.coordinates || [];
  const coordinates = Number.isFinite(latitude) && Number.isFinite(longitude)
    ? positionLabel(latitude, longitude)
    : "";
  const rows = cardRows([
    ["Lost", displayLostDate(properties.lostDate)],
    ["Vessel", properties.vesselType || ""],
    ["Built", properties.builtYear || ""],
    ["Nearby", properties.nearby || ""],
    ["Coordinates", coordinates],
  ]);
  const href = sourceHref(properties.sourceUrl);
  const sourceName = properties.sourceName || "Published source";
  const source = href
    ? html`<a href="${href}" target="_blank" rel="noopener noreferrer"><span>${sourceName}</span><span aria-hidden="true">↗</span></a>`
    : html`<span>${sourceName}</span>`;

  return html`<article class="gl-shipwreck-card">
    <header class="gl-shipwreck-head">
      <p class="gl-shipwreck-lake">${properties.lake || "Great Lakes"}</p>
      <h2>${properties.name || "Shipwreck"}</h2>
    </header>
    <div class="gl-shipwreck-details">
      ${rows}
    </div>
    <footer class="gl-shipwreck-source">
      <span class="gl-reading-label">Source</span>
      ${source}
      ${properties.sourceNote ? html`<p>${properties.sourceNote}</p>` : ""}
    </footer>
  </article>`;
}

function wreckTooltip(feature) {
  const tip = document.createElement("span");
  tip.textContent = `${feature.properties?.name || "Shipwreck"} · general location`;
  return tip;
}

function loadShipwrecks() {
  return fetch(SHIPWRECKS_URL, { cache: "force-cache" }).then((response) => {
    if (!response.ok) throw new Error(`Shipwreck data returned HTTP ${response.status}`);
    return response.json();
  });
}

export function setupShipwreckLayer(map) {
  const checkbox = document.querySelector("[data-gl-shipwrecks]");
  if (!checkbox) return;

  const status = document.querySelector("[data-gl-shipwrecks-status]");
  let enabled = false;
  let dataPromise = null;
  let layer = null;

  if (!map.getPane(SHIPWRECKS_PANE)) {
    map.createPane(SHIPWRECKS_PANE).style.zIndex = 560;
  }
  const renderer = L.canvas({ pane: SHIPWRECKS_PANE, padding: 0.15 });

  const setStatus = (message, isError = false) => {
    if (!status) return;
    status.textContent = message;
    status.hidden = !enabled || !message;
    status.classList.toggle("is-error", isError);
  };

  const createLayer = (data) => L.geoJSON(data, {
    pane: SHIPWRECKS_PANE,
    renderer,
    pointToLayer: (feature, latlng) => {
      return L.circleMarker(latlng, {
        ...WRECK_STYLE,
        pane: SHIPWRECKS_PANE,
        renderer,
        radius: 4,
        bubblingMouseEvents: false,
        keyboard: true,
      });
    },
    onEachFeature: (feature, marker) => {
      marker.bindTooltip(wreckTooltip(feature), { direction: "top", opacity: 0.96 });
      marker.bindPopup(() => String(wreckPopup(feature)), {
        className: "gl-popup gl-shipwreck-popup",
        maxWidth: 320,
        autoPanPadding: [16, 16],
      });
      marker.on("popupopen", () => marker.closeTooltip());
    },
  });

  const setEnabled = async (nextEnabled) => {
    enabled = nextEnabled;
    checkbox.checked = nextEnabled;
    if (!nextEnabled) {
      layer?.remove();
      setStatus("");
      return;
    }

    setStatus("Loading shipwreck locations…");
    if (!dataPromise) {
      dataPromise = loadShipwrecks().catch((error) => {
        dataPromise = null;
        throw error;
      });
    }
    try {
      const data = await dataPromise;
      if (!enabled) return;
      layer ||= createLayer(data);
      if (!map.hasLayer(layer)) layer.addTo(map);
      setStatus(`${data.features.length.toLocaleString()} locations`);
    } catch {
      if (enabled) setStatus("Shipwreck locations could not load. Toggle the layer off and on to retry.", true);
    }
  };

  try { checkbox.checked = localStorage.getItem(SHIPWRECKS_STORAGE_KEY) === "1"; } catch { checkbox.checked = false; }
  checkbox.addEventListener("change", () => {
    try { localStorage.setItem(SHIPWRECKS_STORAGE_KEY, checkbox.checked ? "1" : "0"); } catch { /* storage unavailable */ }
    void setEnabled(checkbox.checked);
  });

  if (checkbox.checked) void setEnabled(true);
}
