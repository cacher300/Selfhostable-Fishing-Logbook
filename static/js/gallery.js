import { html, insertHtml, joinHtml, setHtml } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { state, ui } from "./app-state.js";
import { displayStoredMeasurement, formatDisplayTime } from "./app-units.js";
import { tripLocationRecord } from "./app-normalization.js";
import { els } from "./app-elements.js";
import { displayImageUrl, isVideoMedia, originalMediaUrl, previewImage } from "./app-media.js";
import { formatDate } from "./dashboard.js";
import { gearDisplayName, gearPhotos } from "./gear-core.js";
import { reportPersonName } from "./trip-report.js";
import { displayTitleText } from "./trip-summary.js";
import { setupLineForRecord } from "./trolling-spread.js";
import { language, translate } from "./language.js";


export const galleryUi = {};

export const galleryCategoryLabels = {
  all: "All uploads",
  "catch-photos": "Catch photos",
  "trip-photos": "Trip photos",
  lures: "Lures",
  people: "People",
  flashers: "Flashers",
  reels: "Reels",
  rods: "Rods",
  queue: "Photo queue"
};

export const galleryQuickFilters = [
  { value: "all", label: "All" },
  { value: "photos", label: "Photos" },
  { value: "videos", label: "Videos" },
  { value: "trip-photos", label: "Trip Photos" },
  { value: "catch-photos", label: "Catch Photos" },
  { value: "lures", label: "Lures" },
  { value: "people", label: "People" },
  { value: "flashers", label: "Flashers" },
  { value: "reels", label: "Reels" },
  { value: "rods", label: "Rods" }
];

const gallerySearchableFields = new Set([
  "name", "title", "species", "possiblespecies", "customspecies", "date", "catchdate", "time", "catchtime", "localtime",
  "capturedate", "capturetime", "caption", "captions", "description", "notes", "comment", "tags", "keywords", "category",
  "mediatype", "mimetype", "location", "locationname", "waterbody", "lake", "launch", "launchname", "spot", "spotname",
  "drift", "driftname", "destination", "method", "people", "angler", "person", "personname", "gearused", "gear",
  "lure", "lurecolor", "flasher", "rod", "reel", "rigging", "presentation", "depth", "depthdown", "depthfow", "waterdepth",
  "length", "weight", "quantity", "color", "brand", "type", "model", "manufacturer", "camera", "lens", "alt", "alttext",
  "coordinates", "latitude", "longitude", "exif", "metadata", "weather", "wind", "temperature", "clarity", "visibility",
  "conditions", "speed", "takenat", "recordedat"
]);

const galleryReferenceSources = {
  personid: "people",
  locationid: "locations",
  launchid: "locations",
  spotid: "spots",
  driftid: "drifts",
  lureid: "lures",
  flasherid: "flashers",
  rodid: "rods",
  reelid: "reels"
};

const gallerySearchIgnoredFields = new Set(["id", "previewfilename", "preview", "previewurl", "downloadurl", "originalurl", "url", "path", "modified"]);

function gallerySearchFieldName(field) {
  return String(field || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function gallerySearchTextValues(value) {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (typeof value === "number" && Number.isFinite(value)) return [String(value)];
  if (Array.isArray(value)) return value.flatMap(gallerySearchTextValues);
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([field, child]) => {
    const name = gallerySearchFieldName(field);
    return field.startsWith("_") || gallerySearchIgnoredFields.has(name) || name.endsWith("id")
      ? []
      : gallerySearchTextValues(child);
  });
}

function galleryReferencedSearchText(field, value) {
  const name = gallerySearchFieldName(field);
  const referenceField = Object.keys(galleryReferenceSources).find((idField) => name === idField || name.endsWith(idField));
  const source = referenceField ? state[galleryReferenceSources[referenceField]] : null;
  if (!Array.isArray(source)) return [];
  const ids = Array.isArray(value) ? value : [value];
  return ids.flatMap((id) => {
    if (id === null || id === undefined) return [];
    const entity = source.find((candidate) => String(candidate?.id || "") === String(id));
    return entity ? gallerySearchTextValues(entity) : [];
  });
}

function galleryStateSearchIndex(items) {
  const wantedKeys = new Set(items.map(galleryMediaKey).filter(Boolean));
  const index = new Map();
  const addOwnerText = (terms, owner) => {
    if (owner === state) return;
    for (const [field, value] of Object.entries(owner)) {
      if (gallerySearchableFields.has(gallerySearchFieldName(field))) {
        gallerySearchTextValues(value).forEach((text) => terms.add(text));
      }
      galleryReferencedSearchText(field, value).forEach((text) => terms.add(text));
    }
  };
  const visit = (value, ancestors = []) => {
    if (Array.isArray(value)) {
      value.forEach((child) => visit(child, ancestors));
      return;
    }
    if (!value || typeof value !== "object") return;
    const key = galleryMediaKey(value);
    if (wantedKeys.has(key)) {
      const terms = new Set(index.get(key) || []);
      ancestors.forEach((owner) => addOwnerText(terms, owner));
      addOwnerText(terms, value);
      index.set(key, [...terms]);
    }
    const nestedAncestors = [...ancestors, value];
    Object.values(value).forEach((child) => visit(child, nestedAncestors));
  };
  visit(state);
  return index;
}

export let galleryItems = [];
export let galleryVisibleItems = [];
galleryUi.activeGalleryQuickFilter = "all";
export let activeGallerySearch = "";
export let activeGallerySort = "newest";
export let activeGalleryPageSize = "50";
galleryUi.activeGalleryPage = 1;
export let gallerySelectionMode = false;
export let galleryOrphanScanActive = false;
export let selectedGalleryItems = new Set();
export let gallerySelectionAnchorKey = "";
export let activeGalleryLightboxIndex = -1;

export async function loadGalleryItems() {
  const url = galleryOrphanScanActive
    ? "/api/orphaned-media"
    : `/api/gallery?category=${encodeURIComponent(ui.activeGalleryCategory)}`;
  const response = await fetch(url);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "Could not load gallery");
  }
  const payload = await response.json();
  return payload.media || [];
}

export function galleryItemKey(item) {
  return `${item.category}/${item.filename}`;
}

export function findGalleryItem(key) {
  return galleryItems.find((item) => galleryItemKey(item) === key) || null;
}

export function galleryCaptureText(item, fallback = "No capture time") {
  const date = item.captureDate ? formatDate(item.captureDate) : "";
  const time = item.captureTime ? formatDisplayTime(item.captureTime) : "";
  return [date, time].filter(Boolean).join(" ") || fallback;
}

export function galleryMediaTypeLabel(item) {
  return isVideoMedia(item) ? "Video" : "Photo";
}

export function gallerySourceLabel(item) {
  return galleryCategoryLabels[item.category] || item.category || "Uploads";
}

export function gallerySortValue(item) {
  const capture = `${item.captureDate || ""}T${item.captureTime || ""}`;
  const captureTime = Date.parse(capture);
  if (Number.isFinite(captureTime)) return captureTime;
  return Number(item.modified || 0) * 1000;
}

export function galleryMediaKey(item) {
  const category = String(item?.category || "");
  const filename = String(item?.filename || "");
  if (category && filename) return `${category}/${filename}`;
  return "";
}

export function galleryStateCaptions(item) {
  const key = galleryMediaKey(item);
  if (!key) return [];
  const captions = [];
  const addCaption = (caption) => {
    const text = String(caption || "").trim();
    if (text && !captions.includes(text)) captions.push(text);
  };
  const visit = (value) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    if (galleryMediaKey(value) === key) addCaption(value.caption);
    Object.values(value).forEach(visit);
  };
  visit(state);
  return captions;
}

export function galleryCaptionText(item) {
  const saved = captions => captions.map(value => String(value || "").trim())
    .find(text => text && text !== item.filename && text !== item.name);
  return saved([item.caption, ...(Array.isArray(item.captions) ? item.captions : [])])
    || saved(galleryStateCaptions(item)) || "";
}

function galleryViewerCaption(item) {
  const caption = galleryCaptionText(item);
  if (caption) return caption;

  const key = galleryMediaKey(item);
  const matches = media => key && galleryMediaKey(media) === key;
  const describe = (...parts) => [...new Set(parts.filter(Boolean))].join(" · ");
  for (const trip of state.trips) {
    const fish = trip.catches?.find(record => record.photos?.some(matches))
      || trip.lostFish?.find(record => record.photos?.some(matches));
    if (!fish && !trip.notePhotos?.some(matches)) continue;
    const lake = tripLocationRecord(trip)?.name || trip.location;
    const date = formatDate(trip.date || item.captureDate);
    if (!fish) return describe(trip.title || trip.method, lake, date) || translate("Trip");
    const angler = fish.personId || setupLineForRecord({ ...fish, trip })?.personId;
    return describe(
      displayTitleText(fish.species || fish.possibleSpecies) || translate("Catch"),
      displayStoredMeasurement(fish.weight, "fishWeight") || displayStoredMeasurement(fish.length, "fishLength"),
      angler && reportPersonName(trip, angler), lake, date
    );
  }

  const person = state.people.find(entry => matches(entry.photo));
  if (person?.name) return person.name;
  for (const collection of [state.lures, state.flashers, state.rods, state.reels]) {
    const gear = collection.find(entry => gearPhotos(entry).some(matches));
    if (gear) return gearDisplayName(gear, translate("Gear"));
  }
  const subject = { "catch-photos": "Catch", "trip-photos": "Trip", people: "Angler", lures: "Lure", flashers: "Flasher", rods: "Rod", reels: "Reel" };
  return describe(translate(subject[item.category] || "Statistical Angler"), galleryCaptureText(item, ""));
}

export function renderGalleryFilters() {
  const options = Object.entries(galleryCategoryLabels);
  setHtml(els.galleryCategoryFilter, joinHtml(options.map(([value, label]) => (
    html`<option value="${value}" ${value === ui.activeGalleryCategory ? "selected" : ""}>${translate(label)}</option>`
  )), ""));

  setHtml(els.galleryQuickFilters, joinHtml(galleryQuickFilters.map((filter) => html`
    <button class="gallery-filter-chip${filter.value === galleryUi.activeGalleryQuickFilter ? " is-active" : ""}" type="button" data-gallery-quick-filter="${filter.value}" aria-pressed="${filter.value === galleryUi.activeGalleryQuickFilter}">
      ${translate(filter.label)}
    </button>
  `), ""));
}

export function galleryFilteredItems(items) {
  const query = activeGallerySearch.trim().toLowerCase();
  const stateSearchIndex = query ? galleryStateSearchIndex(items) : new Map();
  return items.filter((item) => {
    const quickMatch = galleryUi.activeGalleryQuickFilter === "all"
      || (galleryUi.activeGalleryQuickFilter === "photos" && !isVideoMedia(item))
      || (galleryUi.activeGalleryQuickFilter === "videos" && isVideoMedia(item))
      || item.category === galleryUi.activeGalleryQuickFilter;
    if (!quickMatch) return false;
    if (!query) return true;
    return [
      ...gallerySearchTextValues(item),
      ...gallerySearchTextValues(gallerySourceLabel(item)),
      ...gallerySearchTextValues(galleryCaptureText(item, "")),
      ...(stateSearchIndex.get(galleryMediaKey(item)) || [])
    ].join(" ").toLowerCase().includes(query);
  }).sort((a, b) => {
    if (activeGallerySort === "oldest") return gallerySortValue(a) - gallerySortValue(b);
    if (activeGallerySort === "mediaType") return galleryMediaTypeLabel(a).localeCompare(galleryMediaTypeLabel(b)) || gallerySortValue(b) - gallerySortValue(a);
    if (activeGallerySort === "fileSize") return Number(b.size || 0) - Number(a.size || 0);
    return gallerySortValue(b) - gallerySortValue(a);
  });
}

export function galleryPageLimit() {
  if (activeGalleryPageSize === "all") return Infinity;
  const limit = Number(activeGalleryPageSize);
  return Number.isFinite(limit) && limit > 0 ? limit : 50;
}

export function galleryPageCount(totalItems) {
  const limit = galleryPageLimit();
  if (!Number.isFinite(limit)) return 1;
  return Math.max(1, Math.ceil(totalItems / limit));
}

export function setGalleryPage(page) {
  galleryUi.activeGalleryPage = Math.max(1, Number(page) || 1);
  renderGalleryItems();
}

export function galleryPreviewMarkup(item) {
  if (isVideoMedia(item)) {
    const videoSource = originalMediaUrl(item);
    return html`<video src="${videoSource}" muted playsinline preload="metadata" aria-hidden="true"></video>`;
  }
  const source = previewImage(item);
  return html`<img src="${source}" alt="">`;
}

export function galleryCard(item, index) {
  const key = galleryItemKey(item);
  const selected = selectedGalleryItems.has(key);
  const downloadName = item.name || item.filename || "download";
  const mediaLabel = item.name || item.filename;
  const caption = galleryCaptionText(item);
  return html`
    <article class="gallery-card${selected ? " is-selected" : ""}${gallerySelectionMode ? " is-selecting" : ""}" data-gallery-key="${key}">
      <label class="gallery-select-control" aria-label="${mediaLabel ? translate("Select {name}").replace("{name}", mediaLabel) : translate("Select this media item")}">
        <input type="checkbox" data-gallery-select="${key}" ${selected ? "checked" : ""}>
        <span></span>
      </label>
      <button class="gallery-thumb-button" type="button" data-gallery-open="${String(index)}" aria-label="${mediaLabel ? translate("Open {name}").replace("{name}", mediaLabel) : translate("Open this media item")}">
        <span class="gallery-media">
          ${galleryPreviewMarkup(item)}
          ${caption ? html`<span class="gallery-caption">${caption}</span>` : ""}
          ${isVideoMedia(item) ? html`
            <span class="gallery-play-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 7.5v9l7-4.5z" /></svg></span>
          ` : ""}
        </span>
      </button>
      <div class="gallery-hover-overlay" aria-hidden="true">
        <button type="button" data-gallery-open="${String(index)}" title="${translate("View")}" aria-label="${translate("View")}"><svg viewBox="0 0 16 16"><path d="M1.5 8s2.25-4 6.5-4 6.5 4 6.5 4-2.25 4-6.5 4-6.5-4-6.5-4z" /><circle cx="8" cy="8" r="2" /></svg></button>
        <a href="${item.downloadUrl || originalMediaUrl(item)}" download="${downloadName}" title="${translate("Download Original")}" aria-label="${translate("Download Original")}"><svg viewBox="0 0 16 16"><path d="M8 2v7m0 0 3-3m-3 3L5 6M3 12.5h10" /></svg></a>
        <button type="button" data-gallery-delete="${key}" title="${translate("Delete")}" aria-label="${translate("Delete")}"><svg viewBox="0 0 16 16"><path d="M3 4h10M6 4V2.75h4V4m-5 2v6m3-6v6m3-6v6M4.5 4l.5 9h6l.5-9" /></svg></button>
      </div>
      <details class="gallery-more-actions">
        <summary aria-label="${translate("More actions")}"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1" /><circle cx="8" cy="8" r="1" /><circle cx="12.5" cy="8" r="1" /></svg></summary>
        <div>
          <button type="button" data-gallery-open="${String(index)}">${translate("View")}</button>
          <a href="${item.downloadUrl || originalMediaUrl(item)}" download="${downloadName}">${translate("Download Original")}</a>
          <button type="button" data-gallery-delete="${key}">${translate("Delete")}</button>
        </div>
      </details>
      <div class="gallery-card-body">
        <span>${galleryCaptureText(item)}</span>
      </div>
    </article>
  `;
}

export function updateGallerySelectionBar() {
  const count = selectedGalleryItems.size;
  els.gallerySelectionBar?.classList.toggle("hidden", !gallerySelectionMode);
  els.galleryBatchDownloadButton?.toggleAttribute("disabled", count === 0);
  els.galleryBatchDeleteButton?.toggleAttribute("disabled", count === 0);
  if (els.gallerySelectModeButton) {
    els.gallerySelectModeButton.textContent = translate(gallerySelectionMode ? "Cancel Select" : "Select Photos");
    els.gallerySelectModeButton.classList.toggle("is-active", gallerySelectionMode);
  }
  if (els.gallerySelectionCount) {
    els.gallerySelectionCount.textContent = language() === "fr" ? `${count} sélectionné${count > 1 ? "s" : ""}` : `${count} selected`;
  }
}

export function setGallerySelectionMode(active) {
  gallerySelectionMode = Boolean(active);
  if (!gallerySelectionMode) {
    selectedGalleryItems.clear();
    gallerySelectionAnchorKey = "";
  }
  renderGalleryItems();
}

export function renderGalleryItems() {
  const matchedItems = galleryFilteredItems(galleryItems);
  const limit = galleryPageLimit();
  const pageCount = galleryPageCount(matchedItems.length);
  galleryUi.activeGalleryPage = Math.min(Math.max(1, galleryUi.activeGalleryPage), pageCount);
  const startIndex = Number.isFinite(limit) ? (galleryUi.activeGalleryPage - 1) * limit : 0;
  const endIndex = Number.isFinite(limit) ? startIndex + limit : matchedItems.length;
  galleryVisibleItems = matchedItems.slice(startIndex, endIndex);
  if (!galleryVisibleItems.some((item) => galleryItemKey(item) === gallerySelectionAnchorKey)) {
    gallerySelectionAnchorKey = "";
  }
  selectedGalleryItems = new Set([...selectedGalleryItems].filter((key) => galleryItems.some((item) => galleryItemKey(item) === key)));
  els.galleryStatus.textContent = galleryOrphanScanActive
    ? `${matchedItems.length} orphaned ${matchedItems.length === 1 ? "item" : "items"} found${galleryVisibleItems.length < matchedItems.length ? `; showing ${galleryVisibleItems.length}` : ""}`
    : "";
  els.galleryStatus.classList.toggle("hidden", !galleryOrphanScanActive);
  els.galleryPagination?.classList.toggle("hidden", pageCount <= 1);
  els.galleryPreviousPageButton?.toggleAttribute("disabled", galleryUi.activeGalleryPage <= 1);
  els.galleryNextPageButton?.toggleAttribute("disabled", galleryUi.activeGalleryPage >= pageCount);
  if (els.galleryPageStatus) els.galleryPageStatus.textContent = language() === "fr"
    ? `Page ${galleryUi.activeGalleryPage} sur ${pageCount}`
    : `Page ${galleryUi.activeGalleryPage} of ${pageCount}`;
  updateGallerySelectionBar();
  if (!galleryVisibleItems.length) {
    setHtml(els.galleryGrid, html`<div class="empty-state"><p>${translate(galleryOrphanScanActive ? "No orphaned media matches these filters." : "No uploaded media matches these filters.")}</p></div>`);
    return;
  }
  setHtml(els.galleryGrid, joinHtml(galleryVisibleItems.map(galleryCard)));
}

export async function renderGallery() {
  renderGalleryFilters();
  if (els.galleryOrphanScanButton) {
    els.galleryOrphanScanButton.textContent = translate(galleryOrphanScanActive ? "Show all media" : "Scan orphaned media");
    els.galleryOrphanScanButton.setAttribute("aria-pressed", String(galleryOrphanScanActive));
  }
  els.galleryOrphanHelp?.classList.toggle("hidden", !galleryOrphanScanActive);
  els.galleryStatus.textContent = translate("Loading gallery...");
  els.galleryStatus.classList.remove("hidden");
  els.galleryPagination?.classList.add("hidden");
  setHtml(els.galleryGrid, html``);
  try {
    galleryItems = await loadGalleryItems();
    renderGalleryItems();
  } catch (error) {
    console.error("Could not render gallery.", error);
    els.galleryStatus.textContent = error.message || "Could not load gallery.";
    els.galleryStatus.classList.remove("hidden");
    els.galleryPagination?.classList.add("hidden");
    setHtml(els.galleryGrid, html`<div class="empty-state"><p>${translate("The gallery could not be loaded.")}</p></div>`);
  }
}

export async function toggleGalleryOrphanScan() {
  galleryOrphanScanActive = !galleryOrphanScanActive;
  ui.activeGalleryCategory = "all";
  galleryUi.activeGalleryQuickFilter = "all";
  galleryUi.activeGalleryPage = 1;
  setGallerySelectionMode(false);
  await renderGallery();
}

export function galleryLightboxMarkup(item, index) {
  const caption = galleryViewerCaption(item);
  return html`
    <div class="gallery-lightbox" role="dialog" aria-modal="true" aria-label="${translate("Media viewer")}">
      <button class="gallery-lightbox-close" type="button" data-gallery-lightbox-close aria-label="${translate("Close")}"><svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" /></svg></button>
      <button class="gallery-lightbox-nav previous" type="button" data-gallery-lightbox-prev aria-label="${translate("Previous media")}" ${index <= 0 ? "disabled" : ""}><svg viewBox="0 0 16 16"><path d="M10 3 5 8l5 5" /></svg></button>
      <figure class="gallery-lightbox-stage" aria-labelledby="galleryViewerCaption">
        ${isVideoMedia(item)
          ? html`<video src="${originalMediaUrl(item)}" controls autoplay playsinline></video>`
          : html`<img src="${displayImageUrl(item)}" alt="">`}
      </figure>
      <button class="gallery-lightbox-nav next" type="button" data-gallery-lightbox-next aria-label="${translate("Next media")}" ${index >= galleryVisibleItems.length - 1 ? "disabled" : ""}><svg viewBox="0 0 16 16"><path d="m6 3 5 5-5 5" /></svg></button>
      <aside class="gallery-lightbox-details">
        <div>
          <p>${`${index + 1} ${translate("of")} ${galleryVisibleItems.length}`}</p>
          <h4 id="galleryViewerCaption">${caption}</h4>
        </div>
        <button class="button danger" type="button" data-gallery-delete="${galleryItemKey(item)}">${translate("Delete")}</button>
      </aside>
    </div>
  `;
}

export function openGalleryLightbox(index) {
  const item = galleryVisibleItems[index];
  if (!item) return;
  closeGalleryLightbox();
  activeGalleryLightboxIndex = index;
  insertHtml(document.body, "beforeend", galleryLightboxMarkup(item, index));
  document.body.classList.add("gallery-lightbox-open");
  document.querySelector("[data-gallery-lightbox-close]")?.focus();
}

export function closeGalleryLightbox() {
  document.querySelector(".gallery-lightbox")?.remove();
  document.body.classList.remove("gallery-lightbox-open");
  activeGalleryLightboxIndex = -1;
}

export function stepGalleryLightbox(direction) {
  const nextIndex = activeGalleryLightboxIndex + direction;
  if (nextIndex < 0 || nextIndex >= galleryVisibleItems.length) return;
  openGalleryLightbox(nextIndex);
}

export function selectedGalleryPayload() {
  return [...selectedGalleryItems].map(findGalleryItem).filter(Boolean);
}

export function downloadGalleryItems(items) {
  items.forEach((item, index) => {
    setTimeout(() => {
      const link = document.createElement("a");
      link.href = item.downloadUrl || originalMediaUrl(item);
      link.download = item.name || item.filename || "download";
      document.body.append(link);
      link.click();
      link.remove();
    }, index * 120);
  });
}

export async function deleteGalleryItems(items) {
  const deletable = items.filter((item) => item.category !== "queue");
  if (!deletable.length) {
    alert(translate("Queue media can be removed from the Photo Queue."));
    return;
  }
  const label = deletable.length === 1 ? galleryViewerCaption(deletable[0]) : `${deletable.length} items`;
  if (!confirm(`${translate("Delete")} ${label}? ${translate("Media attached to the logbook will be protected.")}`)) return;
  for (const item of deletable) {
    const response = await protectedFetch(`/api/uploads/${encodeURIComponent(item.category)}/${encodeURIComponent(item.filename)}`, { method: "DELETE" });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || `Could not delete ${item.filename}`);
    }
    selectedGalleryItems.delete(galleryItemKey(item));
  }
  closeGalleryLightbox();
  await renderGallery();
}

export function toggleGallerySelection(key, selected) {
  if (!gallerySelectionMode) return;
  gallerySelectionAnchorKey = key;
  if (selected) selectedGalleryItems.add(key);
  else selectedGalleryItems.delete(key);
  const card = els.galleryGrid.querySelector(`[data-gallery-key="${CSS.escape(key)}"]`);
  card?.classList.toggle("is-selected", selected);
  updateGallerySelectionBar();
}

export function selectGalleryRange(key) {
  if (!gallerySelectionMode) return;
  const targetIndex = galleryVisibleItems.findIndex((item) => galleryItemKey(item) === key);
  if (targetIndex < 0) return;
  const anchorIndex = galleryVisibleItems.findIndex((item) => galleryItemKey(item) === gallerySelectionAnchorKey);
  const startIndex = anchorIndex < 0 ? targetIndex : Math.min(anchorIndex, targetIndex);
  const endIndex = anchorIndex < 0 ? targetIndex : Math.max(anchorIndex, targetIndex);
  galleryVisibleItems.slice(startIndex, endIndex + 1).forEach((item) => {
    selectedGalleryItems.add(galleryItemKey(item));
  });
  els.galleryGrid.querySelectorAll("[data-gallery-select]").forEach((input) => {
    const selected = selectedGalleryItems.has(input.dataset.gallerySelect);
    input.checked = selected;
    input.closest(".gallery-card")?.classList.toggle("is-selected", selected);
  });
  updateGallerySelectionBar();
}

export function syncGallerySearchSort() {
  activeGallerySearch = els.gallerySearchInput?.value || "";
  activeGallerySort = els.gallerySortSelect?.value || "newest";
  activeGalleryPageSize = els.galleryPageSizeSelect?.value || "50";
  galleryUi.activeGalleryPage = 1;
  renderGalleryItems();
}
