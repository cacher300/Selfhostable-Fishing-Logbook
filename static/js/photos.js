import { html, insertHtml, joinHtml, setHtml } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { createId } from "./app-defaults.js";
import { returnToTripDialog, state, ui } from "./app-state.js";
import { formatDisplayTime } from "./app-units.js";
import { els } from "./app-elements.js";
import { canonicalMediaRef, isUsableCoordinates, isVideoMedia, mediaEditSession, mediaMarkup, trackCreatedMedia } from "./app-media.js";
import { catchLocationFromRow, flashAutoFilledField, setCatchLocationForRow, updateCatchFowFromLocation, updateCatchLocationSummary } from "./locations.js";
import { formatDate } from "./dashboard.js";
import { markTripFormChanged, showTripFormMessage } from "./trip-editor.js";
import { updateRowSummary, updateUnknownTimeField } from "./trip-rows.js";
import { draftRecordForRow } from "./draft-binding.js";
import { renderQueuedGearImage } from "./gear-core.js";
import { displayPhotoTitle } from "./trip-summary.js";
import { translate } from "./language.js";


export function getExifAscii(view, offset, count) {
  let value = "";
  for (let index = 0; index < count; index += 1) {
    const charCode = view.getUint8(offset + index);
    if (charCode) value += String.fromCharCode(charCode);
  }
  return value;
}

export async function uploadImageFile(file, category, metadata = {}) {
  const scope = {
    "trip-photos": "trip", "catch-photos": "trip",
    people: "trip", lures: "lure", flashers: "flasher", reels: "reel", rods: "rod"
  }[category];
  const session = scope ? mediaEditSession(scope) : null;
  if (scope && !session) throw new Error("Open an editor before uploading media.");
  const formData = new FormData();
  formData.append("file", file);
  formData.append("metadata", JSON.stringify(metadata));
  const response = await protectedFetch(`/api/uploads/${category}`, {
    method: "POST",
    body: formData
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "Media upload failed");
  }
  const payload = await response.json();
  if (!trackCreatedMedia(session, payload)) throw new Error("The editor closed before the upload finished.");
  return payload;
}

export function getExifRational(view, offset, littleEndian) {
  const numerator = view.getUint32(offset, littleEndian);
  const denominator = view.getUint32(offset + 4, littleEndian);
  return denominator ? numerator / denominator : 0;
}

export function getExifValueOffset(view, tiffStart, entryOffset, type, count, littleEndian) {
  const valueOffset = entryOffset + 8;
  const byteCounts = {
    1: 1,
    2: 1,
    3: 2,
    4: 4,
    5: 8
  };
  const totalBytes = (byteCounts[type] || 0) * count;
  return totalBytes <= 4 ? valueOffset : tiffStart + view.getUint32(valueOffset, littleEndian);
}

export function readExifIfd(view, tiffStart, ifdOffset, littleEndian) {
  if (!ifdOffset || tiffStart + ifdOffset + 2 > view.byteLength) return new Map();
  const entries = new Map();
  const entryCount = view.getUint16(tiffStart + ifdOffset, littleEndian);
  for (let index = 0; index < entryCount; index += 1) {
    const entryOffset = tiffStart + ifdOffset + 2 + index * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const count = view.getUint32(entryOffset + 4, littleEndian);
    const valueOffset = getExifValueOffset(view, tiffStart, entryOffset, type, count, littleEndian);
    entries.set(tag, { type, count, valueOffset });
  }
  return entries;
}

export function exifCoordinate(view, entry, reference, littleEndian) {
  if (!entry || entry.type !== 5 || entry.count < 3) return null;
  const degrees = getExifRational(view, entry.valueOffset, littleEndian);
  const minutes = getExifRational(view, entry.valueOffset + 8, littleEndian);
  const seconds = getExifRational(view, entry.valueOffset + 16, littleEndian);
  const sign = reference === "S" || reference === "W" ? -1 : 1;
  return sign * (degrees + minutes / 60 + seconds / 3600);
}

export function exifText(view, entry) {
  if (!entry || entry.type !== 2 || !entry.count) return "";
  return getExifAscii(view, entry.valueOffset, entry.count).trim();
}

export function parseExifDateTime(value) {
  const match = String(value || "").match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const [, year, month, day, hour, minute, second = "00"] = match;
  return {
    captureDate: `${year}-${month}-${day}`,
    captureTime: `${hour}:${minute}`,
    capturedAt: `${year}-${month}-${day}T${hour}:${minute}:${second}`
  };
}

export function parseMetadataDateTime(value) {
  const match = String(value || "").match(/^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const [, year, month, day, hour, minute, second = "00"] = match;
  return {
    captureDate: `${year}-${month}-${day}`,
    captureTime: `${hour}:${minute}`,
    capturedAt: `${year}-${month}-${day}T${hour}:${minute}:${second}`
  };
}

export function parseExifMetadata(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return {};

  let offset = 2;
  while (offset + 4 < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) return {};
    const marker = view.getUint8(offset + 1);
    const segmentLength = view.getUint16(offset + 2);
    if (marker === 0xe1 && getExifAscii(view, offset + 4, 6) === "Exif") {
      const tiffStart = offset + 10;
      const byteOrder = getExifAscii(view, tiffStart, 2);
      const littleEndian = byteOrder === "II";
      if (!littleEndian && byteOrder !== "MM") return {};
      if (view.getUint16(tiffStart + 2, littleEndian) !== 42) return {};

      const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
      const firstIfd = readExifIfd(view, tiffStart, firstIfdOffset, littleEndian);
      const exifPointer = firstIfd.get(0x8769);
      const exifIfd = exifPointer ? readExifIfd(view, tiffStart, view.getUint32(exifPointer.valueOffset, littleEndian), littleEndian) : new Map();

      const capturedAt = parseExifDateTime(
        exifText(view, exifIfd.get(0x9003))
        || exifText(view, exifIfd.get(0x9004))
        || exifText(view, firstIfd.get(0x9003))
        || exifText(view, firstIfd.get(0x9004))
        || exifText(view, firstIfd.get(0x0132))
      );

      const gpsPointer = firstIfd.get(0x8825);
      if (!gpsPointer) return { ...(capturedAt || {}) };

      const gpsIfd = readExifIfd(view, tiffStart, view.getUint32(gpsPointer.valueOffset, littleEndian), littleEndian);
      const latRefEntry = gpsIfd.get(0x0001);
      const lonRefEntry = gpsIfd.get(0x0003);
      const latitude = exifCoordinate(view, gpsIfd.get(0x0002), latRefEntry ? getExifAscii(view, latRefEntry.valueOffset, latRefEntry.count) : "N", littleEndian);
      const longitude = exifCoordinate(view, gpsIfd.get(0x0004), lonRefEntry ? getExifAscii(view, lonRefEntry.valueOffset, lonRefEntry.count) : "E", littleEndian);
      const coordinates = latitude === null || longitude === null ? null : { latitude, longitude };
      return scrubIgnoredPhotoMetadata({
        ...(capturedAt || {}),
        coordinates
      });
    }
    offset += 2 + segmentLength;
  }

  return {};
}

export function videoText(view, offset, length) {
  if (length <= 0 || offset < 0 || offset + length > view.byteLength) return "";
  return new TextDecoder("utf-8").decode(new Uint8Array(view.buffer, view.byteOffset + offset, length)).replace(/\0/g, "").trim();
}

export function videoBoxType(view, offset) {
  if (offset < 0 || offset + 4 > view.byteLength) return "";
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

export function videoBoxSize(view, offset) {
  const size = view.getUint32(offset);
  if (size === 1 && offset + 16 <= view.byteLength) {
    const high = view.getUint32(offset + 8);
    const low = view.getUint32(offset + 12);
    return high * 4294967296 + low;
  }
  return size;
}

export function videoBoxHeaderSize(view, offset) {
  return view.getUint32(offset) === 1 ? 16 : 8;
}

export function quickTimeDateTime(secondsSince1904) {
  if (!secondsSince1904) return null;
  const secondsBetweenEpochs = 2082844800;
  const timestamp = (secondsSince1904 - secondsBetweenEpochs) * 1000;
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (value) => String(value).padStart(2, "0");
  return {
    captureDate: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    captureTime: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
    capturedAt: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  };
}

export function parseIso6709Coordinates(value) {
  const match = String(value || "").trim().match(/^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)(?:[+-]\d+(?:\.\d+)?)?\//);
  if (!match) return null;
  const coordinates = {
    latitude: Number(match[1]),
    longitude: Number(match[2])
  };
  return isUsableCoordinates(coordinates) ? coordinates : null;
}

export function readVideoDataBoxes(view, start, end) {
  const values = [];
  let offset = start;
  while (offset + 8 <= end) {
    const size = videoBoxSize(view, offset);
    const headerSize = videoBoxHeaderSize(view, offset);
    if (size < headerSize || offset + size > end) break;
    if (videoBoxType(view, offset + 4) === "data" && size > headerSize + 8) {
      values.push(videoText(view, offset + headerSize + 8, size - headerSize - 8));
    }
    offset += size;
  }
  return values;
}

export function parseVideoKeys(view, start, end) {
  const keys = new Map();
  if (start + 8 > end) return keys;
  let offset = start + 8;
  const count = view.getUint32(start + 4);
  for (let index = 1; index <= count && offset + 8 <= end; index += 1) {
    const size = view.getUint32(offset);
    if (size < 8 || offset + size > end) break;
    keys.set(index, videoText(view, offset + 8, size - 8));
    offset += size;
  }
  return keys;
}

export function parseVideoMetadata(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const metadata = {};
  let ignoreCaptureTime = false;
  let ignoredMetadataCoordinates = null;
  let metadataKeys = new Map();

  function applyTextMetadata(key, value) {
    if (!key || !value) return;
    const normalizedKey = key.toLowerCase();
    if (!metadata.coordinates && (key === "\u00a9xyz" || normalizedKey.includes("location.iso6709"))) {
      const coordinates = parseIso6709Coordinates(value);
      if (coordinates && shouldIgnorePhotoCoordinates(coordinates)) {
        ignoreCaptureTime = true;
        ignoredMetadataCoordinates = coordinates;
        metadata.coordinates = null;
        delete metadata.captureDate;
        delete metadata.captureTime;
        delete metadata.capturedAt;
      } else if (coordinates) {
        metadata.coordinates = coordinates;
      }
    }
    if (!ignoreCaptureTime && !metadata.captureTime && (key === "\u00a9day" || normalizedKey.includes("creationdate") || normalizedKey.includes("date"))) {
      Object.assign(metadata, parseMetadataDateTime(value) || {});
    }
  }

  function walkBoxes(start, end) {
    let offset = start;
    while (offset + 8 <= end) {
      const size = videoBoxSize(view, offset);
      const headerSize = videoBoxHeaderSize(view, offset);
      if (size < headerSize || offset + size > end) break;
      const type = videoBoxType(view, offset + 4);
      const contentStart = offset + headerSize;
      const contentEnd = offset + size;

      if (type === "mvhd" && !ignoreCaptureTime && !metadata.captureTime && contentStart + 8 <= contentEnd) {
        const version = view.getUint8(contentStart);
        const creationTime = version === 1 && contentStart + 16 <= contentEnd
          ? (view.getUint32(contentStart + 4) * 4294967296) + view.getUint32(contentStart + 8)
          : view.getUint32(contentStart + 4);
        Object.assign(metadata, quickTimeDateTime(creationTime) || {});
      } else if (type === "keys") {
        metadataKeys = parseVideoKeys(view, contentStart, contentEnd);
      } else if (type === "ilst") {
        let itemOffset = contentStart;
        while (itemOffset + 8 <= contentEnd) {
          const itemSize = videoBoxSize(view, itemOffset);
          const itemHeaderSize = videoBoxHeaderSize(view, itemOffset);
          if (itemSize < itemHeaderSize || itemOffset + itemSize > contentEnd) break;
          const itemType = videoBoxType(view, itemOffset + 4);
          const numericKey = view.getUint32(itemOffset + 4);
          const key = metadataKeys.get(numericKey) || itemType;
          readVideoDataBoxes(view, itemOffset + itemHeaderSize, itemOffset + itemSize).forEach((value) => applyTextMetadata(key, value));
          itemOffset += itemSize;
        }
      } else if (["moov", "udta", "trak", "mdia", "minf", "stbl"].includes(type)) {
        walkBoxes(contentStart, contentEnd);
      } else if (type === "meta") {
        walkBoxes(contentStart + 4, contentEnd);
      }

      offset += size;
    }
  }

  walkBoxes(0, view.byteLength);
  return ignoreCaptureTime ? scrubIgnoredPhotoMetadata(metadata, ignoredMetadataCoordinates) : scrubIgnoredPhotoMetadata(metadata);
}

export const maxFullVideoMetadataBytes = 64 * 1024 * 1024;
export const videoMetadataSliceBytes = 16 * 1024 * 1024;

export function findContainedVideoBox(arrayBuffer, type) {
  const view = new DataView(arrayBuffer);
  for (let offset = 4; offset + 4 <= view.byteLength; offset += 1) {
    if (videoBoxType(view, offset) !== type) continue;
    const boxStart = offset - 4;
    const boxSize = videoBoxSize(view, boxStart);
    const headerSize = videoBoxHeaderSize(view, boxStart);
    if (boxSize >= headerSize && boxStart + boxSize <= view.byteLength) {
      return arrayBuffer.slice(boxStart, boxStart + boxSize);
    }
  }
  return null;
}

export function hasUsefulMediaMetadata(metadata) {
  return Boolean(metadata?.coordinates || metadata?.captureTime);
}

export function distanceMeters(a, b) {
  const radius = 6371000;
  const toRadians = (value) => (Number(value) * Math.PI) / 180;
  const deltaLat = toRadians(b.latitude - a.latitude);
  const deltaLon = toRadians(b.longitude - a.longitude);
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const value = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  return radius * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

export function shouldIgnorePhotoCoordinates(coordinates) {
  if (!coordinates) return false;
  const configured = Array.isArray(state.settings?.privatePhotoLocations) ? state.settings.privatePhotoLocations : [];
  return configured.some((location) => (
    isUsableCoordinates(location.coordinates)
    && distanceMeters(coordinates, location.coordinates) <= (Number(location.radiusMeters) || 400)
  ));
}

export function scrubIgnoredPhotoMetadata(metadata = {}, coordinates = metadata.coordinates) {
  if (!shouldIgnorePhotoCoordinates(coordinates)) return metadata;
  const { captureDate, captureTime, capturedAt, ...scrubbed } = metadata;
  return {
    ...scrubbed,
    coordinates: null,
    gpsIgnoredReason: "home"
  };
}

export async function extractPhotoMetadata(file) {
  const isJpeg = file.type?.includes("jpeg") || /\.(jpe?g)$/i.test(file.name || "");
  if (!isJpeg) return {};
  try {
    return parseExifMetadata(await file.arrayBuffer());
  } catch (error) {
    console.warn("Could not read photo metadata.", error);
    return {};
  }
}

export async function extractVideoMetadata(file) {
  const isVideo = file.type?.startsWith("video/") || /\.(mov|mp4|m4v)$/i.test(file.name || "");
  if (!isVideo) return {};
  try {
    if (file.size <= maxFullVideoMetadataBytes) {
      return parseVideoMetadata(await file.arrayBuffer());
    }

    const firstSlice = await file.slice(0, videoMetadataSliceBytes).arrayBuffer();
    const firstMetadata = parseVideoMetadata(firstSlice);
    if (hasUsefulMediaMetadata(firstMetadata)) return firstMetadata;

    const tailStart = Math.max(0, file.size - videoMetadataSliceBytes);
    const tailSlice = await file.slice(tailStart).arrayBuffer();
    const moovBox = findContainedVideoBox(tailSlice, "moov");
    return moovBox ? parseVideoMetadata(moovBox) : firstMetadata;
  } catch (error) {
    console.warn("Could not read video metadata.", error);
    return {};
  }
}

export async function extractMediaMetadata(file) {
  return {
    ...await extractPhotoMetadata(file),
    ...await extractVideoMetadata(file)
  };
}

export async function addNotePhotos(event) {
  const files = [...event.target.files];
  if (!files.length) return;

  try {
    const photos = await Promise.all(files.map(async (file) => {
      const metadata = await extractMediaMetadata(file);
      return {
        id: createId(),
        name: file.name,
        caption: "",
        ...await uploadImageFile(file, "trip-photos", metadata),
        ...metadata
      };
    }));

    ui.activeNotePhotos = [...ui.activeNotePhotos, ...photos];
    if (ui.tripDraft) ui.tripDraft.notePhotos = ui.activeNotePhotos.map((photo) => ({ ...photo }));
    event.target.value = "";
    renderNotePhotos();
  } catch (error) {
    console.error("Could not add note photos.", error);
    showTripFormMessage(translate(error.message || "Those trip photos could not be uploaded."));
  }
}

export function renderNotePhotos() {
  if (!ui.activeNotePhotos.length) {
    setHtml(els.notePhotoGrid, html`<div class="empty-state"><p>${translate("No note photos attached.")}</p></div>`);
    return;
  }

  setHtml(els.notePhotoGrid, joinHtml(ui.activeNotePhotos.map((photo) => html`
    <article class="note-photo-card" data-note-photo="${photo.id}">
      ${mediaMarkup(photo, "", { download: false })}
      <button class="icon-button remove-note-photo" type="button" aria-label="${translate("Remove trip photo")}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg></button>
      <div class="note-photo-body">
        <input class="note-photo-caption" type="text" value="${photo.caption || ""}" placeholder="${translate("Caption, like fishfinder, area, rig")}" />
      </div>
    </article>
  `), ""));
}

export function catchMetadataLocks(row) {
  if (!row) return {};
  const fromDataset = (field) => row.dataset[`metadataLock${field[0].toUpperCase()}${field.slice(1)}`];
  row.catchMetadataLocks = {
    time: fromDataset("time") === undefined ? Boolean(row.catchMetadataLocks?.time) : fromDataset("time") === "true",
    location: fromDataset("location") === undefined ? Boolean(row.catchMetadataLocks?.location) : fromDataset("location") === "true",
    fow: fromDataset("fow") === undefined ? Boolean(row.catchMetadataLocks?.fow) : fromDataset("fow") === "true"
  };
  return row.catchMetadataLocks;
}

export function isCatchMetadataLocked(row, field) {
  return Boolean(catchMetadataLocks(row)[field]);
}

export function lockedPhotoCoordinatesFromRow(row) {
  if (!isCatchMetadataLocked(row, "location")) return null;
  const coordinates = {
    latitude: Number(row?.dataset.lockedLocationLatitude),
    longitude: Number(row?.dataset.lockedLocationLongitude)
  };
  return isUsableCoordinates(coordinates) ? coordinates : null;
}

export function metadataLockIconMarkup(locked) {
  return locked
    ? html`<path d="M4.5 7V5.2a3.5 3.5 0 0 1 7 0V7" /><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />`
    : html`<path d="M4.5 7V5.2a3.5 3.5 0 0 1 6.5-1.8" /><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />`;
}

export function metadataLockFieldLabel(field) {
  return field === "fow" ? "FOW" : field;
}

export function metadataLockDatasetKey(field) {
  return `metadataLock${field[0].toUpperCase()}${field.slice(1)}`;
}

export function freezeCatchLocationLock(row) {
  const coordinates = fishCoordinatesFromRow(row);
  if (isUsableCoordinates(coordinates)) {
    row.dataset.lockedLocationLatitude = coordinates.latitude;
    row.dataset.lockedLocationLongitude = coordinates.longitude;
  } else {
    delete row.dataset.lockedLocationLatitude;
    delete row.dataset.lockedLocationLongitude;
  }
}

export function updateMetadataLockButtons(row) {
  if (!row) return;
  row.querySelectorAll("[data-metadata-lock]").forEach((button) => {
    const field = button.dataset.metadataLock;
    const locked = isCatchMetadataLocked(row, field);
    const label = metadataLockFieldLabel(field);
    button.classList.toggle("is-locked", locked);
    button.setAttribute("aria-pressed", String(locked));
    button.setAttribute("aria-label", `${locked ? "Unlock" : "Lock"} ${label} photo metadata updates`);
    button.title = locked
      ? `Locked: photo metadata will not change this catch ${label}. Click to unlock future photo metadata updates.`
      : `Unlocked: future photo metadata can update this catch ${label} when photos are added or selected. Click to lock the current value.`;
    button.dataset.tooltip = button.title;
    const icon = button.querySelector("svg");
    if (icon) setHtml(icon, metadataLockIconMarkup(locked));
  });
}

export function setCatchMetadataLock(row, field, locked) {
  const locks = catchMetadataLocks(row);
  if (!(field in locks)) return;
  if (field === "location") {
    if (locked) freezeCatchLocationLock(row);
    else {
      delete row.dataset.lockedLocationLatitude;
      delete row.dataset.lockedLocationLongitude;
    }
  }
  locks[field] = Boolean(locked);
  row.dataset[metadataLockDatasetKey(field)] = String(Boolean(locked));
  row.catchMetadataLocks = locks;
  const draft = draftRecordForRow(row);
  if (draft) {
    draft.metadataLocks = { ...locks };
    draft.lockedLocationCoordinates = lockedPhotoCoordinatesFromRow(row);
  }
  updateMetadataLockButtons(row);
  updateCatchLocationSummary(row);
  updateRowSummary(row);
}

export function normalizePhotoTimeString(value) {
  const match = String(value || "").trim().match(/(?:^|[^\d])(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?\b/i);
  if (!match) return "";
  let hour = Number(match[1]);
  const minute = match[2];
  const meridiem = (match[3] || "").toUpperCase();
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return "";
  if (meridiem === "PM" && hour < 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;
  return `${String(hour).padStart(2, "0")}:${minute}`;
}

export function photoCaptureTimeValue(photo) {
  return normalizePhotoTimeString(photo?.captureTime)
    || normalizePhotoTimeString(photo?.capturedAt)
    || normalizePhotoTimeString(`${photo?.captureDate || ""} ${photo?.captureTime || ""}`);
}

export function catchPhotoCaptureTimeMarkup(photo) {
  const captureTime = photoCaptureTimeValue(photo);
  if (!captureTime) return "";
  return html`<time class="catch-photo-capture-time" datetime="${captureTime}">${formatDisplayTime(captureTime)}</time>`;
}

export function applyPhotoCaptureTimeToCatch(row, photos) {
  if (isCatchMetadataLocked(row, "time")) return false;
  const captureTime = photos.map(photoCaptureTimeValue).find(Boolean);
  const timeInput = row.querySelector(".catch-time");
  if (captureTime && timeInput) {
    const unknownInput = row.querySelector(".catch-time-unknown");
    if (unknownInput?.checked) {
      unknownInput.checked = false;
      updateUnknownTimeField(row);
    }
    timeInput.value = captureTime;
    refreshTimeDisplay(timeInput);
    const draft = draftRecordForRow(row);
    if (draft) {
      draft.time = captureTime;
      draft.timeUnknown = false;
    }
    flashAutoFilledField(timeInput);
    row.dispatchEvent?.(new Event("fishingconditionschange", { bubbles: true }));
    return true;
  }
  return false;
}

export function applyPhotoLocationToCatch(row, photo) {
  if (isCatchMetadataLocked(row, "location") || !isUsableCoordinates(photo?.coordinates) || shouldIgnorePhotoCoordinates(photo.coordinates)) return false;
  const previousCoordinates = fishCoordinatesFromRow(row);
  setCatchLocationForRow(row, null);
  row.dataset.photoLocationId = photo.id || "";
  const draft = draftRecordForRow(row);
  if (draft) {
    draft.manualCoordinates = null;
    draft.photoLocationId = photo.id || "";
    draft.coordinates = photo.coordinates;
  }
  const changed = catchCoordinateFlashKey(previousCoordinates) !== catchCoordinateFlashKey(photo.coordinates);
  if (changed) flashAutoFilledField(row.querySelector(".pick-catch-location"));
  row.dispatchEvent?.(new Event("fishingconditionschange", { bubbles: true }));
  return changed;
}

export function gpsTaggedCatchPhotos(row) {
  return (row?.catchPhotos || []).filter((photo) => isUsableCoordinates(photo.coordinates) && !shouldIgnorePhotoCoordinates(photo.coordinates));
}

export function catchPhotoLocationById(row, photoId = row?.dataset.photoLocationId || "") {
  if (!photoId) return null;
  return gpsTaggedCatchPhotos(row).find((photo) => photo.id === photoId) || null;
}

export function catchPhotoById(row, photoId = row?.dataset.photoLocationId || "") {
  if (!photoId) return null;
  return (row?.catchPhotos || []).find((photo) => photo.id === photoId) || null;
}

export function selectedCatchHeroPhoto(row) {
  const photos = row?.catchPhotos || [];
  if (!photos.length) {
    if (row) row.dataset.heroPhotoId = "";
    return null;
  }
  return photos.find((photo) => photo.id === row?.dataset.heroPhotoId) || photos[0];
}

export function catchPhotoTimestampValue(photo) {
  const timestamp = photo?.capturedAt
    || (photo?.captureDate && photo?.captureTime ? `${photo.captureDate}T${photo.captureTime}` : "")
    || (photo?.captureDate ? `${photo.captureDate}T00:00:00` : "");
  const value = timestamp ? Date.parse(timestamp) : NaN;
  return Number.isFinite(value) ? value : null;
}

export function defaultCatchPhotoLocation(row) {
  const taggedPhotos = gpsTaggedCatchPhotos(row);
  const timestampedPhotos = taggedPhotos
    .map((photo, index) => ({ photo, index, timestamp: catchPhotoTimestampValue(photo) }))
    .filter((item) => item.timestamp !== null)
    .sort((a, b) => a.timestamp - b.timestamp || a.index - b.index);
  return timestampedPhotos[timestampedPhotos.length - 1]?.photo || taggedPhotos[taggedPhotos.length - 1] || null;
}

export function selectedCatchPhotoLocation(row) {
  const taggedPhotos = gpsTaggedCatchPhotos(row);
  if (!taggedPhotos.length) {
    if (row) row.dataset.photoLocationId = "";
    return null;
  }
  const selected = catchPhotoLocationById(row);
  if (selected) return selected;
  return defaultCatchPhotoLocation(row);
}

export function catchCoordinateFlashKey(coordinates) {
  if (!isUsableCoordinates(coordinates)) return "";
  return `${Number(coordinates.latitude).toFixed(6)},${Number(coordinates.longitude).toFixed(6)}`;
}

export async function addCatchPhotos(event) {
  const row = event.target.closest(".catch-row");
  const files = [...event.target.files];
  if (!row || !files.length) return;

  try {
    const photos = await Promise.all(files.map(async (file) => {
      const metadata = await extractMediaMetadata(file);
      return {
        id: createId(),
        name: file.name,
        ...await uploadImageFile(file, "catch-photos", metadata),
        ...metadata
      };
    }));

    row.catchPhotos = [...(row.catchPhotos || []), ...photos];
    const draft = draftRecordForRow(row);
    if (draft) draft.photos = collectCatchPhotos(row);
    const selectedPhoto = defaultCatchPhotoLocation({ catchPhotos: photos });
    if (selectedPhoto) applyPhotoLocationToCatch(row, selectedPhoto);
    applyPhotoCaptureTimeToCatch(row, selectedPhoto ? [selectedPhoto] : photos);
    event.target.value = "";
    renderCatchPhotos(row);
    updateCatchLocationSummary(row);
    updateCatchFowFromLocation(row);
    updateRowSummary(row);
    markTripFormChanged();
  } catch (error) {
    console.error("Could not add catch media.", error);
    showTripFormMessage(error.message || "That catch media could not be uploaded.");
  }
}

export function renderCatchPhotos(row) {
  const grid = row.querySelector(".catch-photo-grid");
  if (!grid) return;

  const photos = row.catchPhotos || [];
  const taggedPhotos = gpsTaggedCatchPhotos(row);
  const selectedPhoto = selectedCatchPhotoLocation(row);
  const heroPhoto = selectedCatchHeroPhoto(row);
  setHtml(grid, joinHtml(photos.map((photo) => html`
    <article class="catch-photo-card" data-catch-photo="${photo.id}">
      ${isVideoMedia(photo)
        ? mediaMarkup(photo, "", { download: false })
        : html`<button class="catch-photo-open" type="button" data-catch-photo-open="${photo.id}" aria-label="${translate("Enlarge")} ${displayPhotoTitle(photo)}">${mediaMarkup(photo, "", { download: false })}</button>`}
      <button class="icon-button remove-catch-photo" type="button" aria-label="${translate("Remove catch media")}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg></button>
      ${taggedPhotos.includes(photo) ? html`
        ${taggedPhotos.length > 1 ? html`
          <label class="catch-photo-gps-choice">
            <input
              type="radio"
              name="catch-photo-gps-${row.dataset.rowId || "row"}"
              value="${photo.id}"
              ${selectedPhoto?.id === photo.id ? "checked" : ""}
            />
            <span class="catch-photo-gps-copy">${translate("Use time and location")}${catchPhotoCaptureTimeMarkup(photo)}</span>
          </label>
        ` : html`<span class="catch-photo-gps-label"><span>${translate("GPS tagged")}</span>${catchPhotoCaptureTimeMarkup(photo)}</span>`}
      ` : html`<small>${translate(photo.gpsIgnoredReason === "home" || isUsableCoordinates(photo.coordinates) ? "Home location: GPS ignored" : "No GPS metadata")}</small>`}
      <label class="catch-photo-hero-choice">
        <input
          type="radio"
          name="catch-photo-hero-${row.dataset.rowId || "row"}"
          value="${photo.id}"
          ${heroPhoto?.id === photo.id ? "checked" : ""}
        />
        <span>${translate("Cover photo")}</span>
      </label>
    </article>
  `), ""));
}

export function collectCatchPhotos(row) {
  return (row.catchPhotos || []).map(canonicalMediaRef).filter(Boolean);
}

export function firstCatchCoordinates(row) {
  if (isCatchMetadataLocked(row, "location")) return null;
  return selectedCatchPhotoLocation(row)?.coordinates || null;
}

export function manualCoordinatesFromRow(row) {
  return catchLocationFromRow(row);
}

export function fishCoordinatesFromRow(row) {
  return manualCoordinatesFromRow(row) || lockedPhotoCoordinatesFromRow(row) || firstCatchCoordinates(row);
}

export async function loadPhotoQueue() {
  const response = await fetch("/api/photo-queue");
  if (!response.ok) throw new Error("Could not load photo queue");
  const payload = await response.json();
  return [...(payload.photos || [])].sort(compareQueuedPhotos);
}

function compareQueuedPhotos(a, b) {
  const aTime = photoQueueTimestampValue(a) ?? Infinity;
  const bTime = photoQueueTimestampValue(b) ?? Infinity;
  return aTime === Infinity && bTime === Infinity
    ? String(a.filename || "").localeCompare(String(b.filename || ""))
    : aTime - bTime;
}

export function photoQueueTimestampValue(photo) {
  const timestamp = photo?.capturedAt
    || (photo?.captureDate && photo?.captureTime ? `${photo.captureDate}T${photo.captureTime}` : "")
    || (photo?.captureDate ? `${photo.captureDate}T00:00:00` : "");
  const value = timestamp ? Date.parse(timestamp) : NaN;
  return Number.isFinite(value) ? value : null;
}

export function photoQueueTimeText(photo) {
  const date = photo.captureDate ? formatDate(photo.captureDate) : "";
  const time = photo.captureTime ? formatDisplayTime(photo.captureTime) : "";
  if (date && time) return `${date} ${time}`;
  if (date) return date;
  if (time) return time;
  return "No capture time";
}

export function photoQueueMetadataMarkup(photo) {
  const metadata = [];
  const time = photoQueueTimeText(photo);
  if (time !== "No capture time") metadata.push(time);
  if (!metadata.length) {
    metadata.push(translate(photo.gpsIgnoredReason === "home" ? "Location hidden for privacy" : "No capture metadata"));
  }
  return joinHtml(metadata.map((value) => html`<span>${value}</span>`), "");
}

const queuedPhotos = [];
let queueLoad = null;
let queueListed = false;

function updatePhotoQueueCount() {
  const count = queuedPhotos.length;
  els.photoQueueStatus.textContent = translate("{count} queued {photos}")
    .replace("{count}", String(count))
    .replace("{photos}", translate(count === 1 ? "photo" : "photos"));
  if (!count) {
    setHtml(els.photoQueueGrid, html`<div class="empty-state"><p>${translate("No queued photos. Upload from your phone, then pick them here while logging.")}</p></div>`);
  }
}

function queuedPhotoCard(photo) {
  return html`
    <article class="photo-queue-card" data-queue-photo="${photo.filename}" ${ui.activePhotoQueueTarget ? html`data-select-queued-photo="${photo.filename}" tabindex="0" role="button"` : ""}>
      <div class="photo-queue-image-wrap">
        ${mediaMarkup(photo, "", { download: false })}
        <button class="icon-button photo-queue-remove" type="button" data-delete-queued-photo="${photo.filename}" aria-label="${translate("Remove queued photo")}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg></button>
      </div>
      <div class="photo-queue-metadata">
        ${photoQueueMetadataMarkup(photo)}
      </div>
      <div class="photo-queue-card-actions">
        ${ui.activePhotoQueueTarget ? html`<button class="button primary" type="button" data-select-queued-photo="${photo.filename}">${translate("Use Photo")}</button>` : ""}
      </div>
    </article>
  `;
}

function insertQueuedPhoto(photo) {
  if (queuedPhotos.some((item) => item.filename === photo.filename)) return;
  if (!queuedPhotos.length) els.photoQueueGrid.replaceChildren();

  const nextIndex = queuedPhotos.findIndex((item) => compareQueuedPhotos(photo, item) < 0);
  if (nextIndex === -1) {
    queuedPhotos.push(photo);
    insertHtml(els.photoQueueGrid, "beforeend", queuedPhotoCard(photo));
  } else {
    queuedPhotos.splice(nextIndex, 0, photo);
    insertHtml(els.photoQueueGrid.children[nextIndex], "beforebegin", queuedPhotoCard(photo));
  }
}

export async function openPhotoQueue(target = null) {
  ui.activePhotoQueueTarget = target;
  returnToTripDialog.queue = Boolean(target) && els.tripDialog.open;
  returnToTripDialog.lureImage = target?.type === "lure" && els.lureDialog.open;
  returnToTripDialog.flasherImage = target?.type === "flasher" && els.flasherDialog.open;
  returnToTripDialog.reelImage = target?.type === "reel" && els.reelDialog.open;
  returnToTripDialog.rodImage = target?.type === "rod" && els.rodDialog.open;
  els.photoQueueDialog.showModal();
  queuedPhotos.length = 0;
  queueListed = false;
  els.photoQueueGrid.replaceChildren();
  const load = { removed: new Set() };
  queueLoad = load;
  els.photoQueueStatus.textContent = translate("Loading queue…");
  if (!els.photoQueueInput.disabled) els.photoQueueUploadStatus.textContent = "";
  try {
    const photos = await loadPhotoQueue();
    if (queueLoad !== load) return;
    const remaining = photos.filter((photo) => !load.removed.has(photo.filename));
    if (queuedPhotos.length) {
      remaining.forEach(insertQueuedPhoto);
    } else {
      queuedPhotos.push(...remaining);
      setHtml(els.photoQueueGrid, joinHtml(remaining.map(queuedPhotoCard)));
    }
    queueListed = true;
    updatePhotoQueueCount();
  } catch (error) {
    if (queueLoad !== load) return;
    console.error("Could not load photo queue.", error);
    els.photoQueueStatus.textContent = translate("Could not load the queue. Close and reopen it to try again.");
  } finally {
    if (queueLoad === load) queueLoad = null;
  }
}

export function restoreDialogAfterPhotoQueue() {
  if (returnToTripDialog.queue) {
    returnToTripDialog.queue = false;
  }
  if (returnToTripDialog.lureImage) {
    returnToTripDialog.lureImage = false;
  }
  if (returnToTripDialog.flasherImage) {
    returnToTripDialog.flasherImage = false;
  }
  if (returnToTripDialog.reelImage) {
    returnToTripDialog.reelImage = false;
  }
  if (returnToTripDialog.rodImage) {
    returnToTripDialog.rodImage = false;
  }
}

export async function addPhotosToQueue(event) {
  const input = event.target;
  const files = [...input.files];
  if (!files.length) return;
  input.disabled = true;
  let finished = 0;
  const failures = [];
  const showProgress = () => {
    els.photoQueueUploadStatus.textContent = translate("Uploading to queue… {done} of {total} processed")
      .replace("{done}", String(finished))
      .replace("{total}", String(files.length));
  };
  showProgress();
  els.photoQueueUploadButton?.classList.add("is-loading");
  // Limit concurrent reads and uploads so large selections don't overload the connection.
  const pendingFiles = files.values();
  const uploadFiles = async () => {
    for (const file of pendingFiles) {
      try {
        const metadata = await extractMediaMetadata(file);
        const photo = await uploadImageFile(file, "queue", metadata);
        insertQueuedPhoto(photo);
        if (queueListed) updatePhotoQueueCount();
      } catch (error) {
        console.error("Could not add file to photo queue.", error);
        failures.push(error);
      }
      finished += 1;
      showProgress();
    }
  };

  try {
    await Promise.all([uploadFiles(), uploadFiles()]);
    if (failures.length) {
      const error = failures[0];
      const message = error instanceof TypeError || error instanceof SyntaxError
        ? translate("Close and reopen the queue to check for these files before retrying.")
        : translate(error.message || "Please try again.");
      els.photoQueueUploadStatus.textContent = translate("{failed} of {total} uploads could not be confirmed. {message}")
        .replace("{failed}", String(failures.length))
        .replace("{total}", String(files.length))
        .replace("{message}", message);
    } else {
      els.photoQueueUploadStatus.textContent = "";
    }
  } finally {
    els.photoQueueUploadButton?.classList.remove("is-loading");
    input.value = "";
    input.disabled = false;
  }
}

export async function claimQueuedPhoto(filename) {
  if (!ui.activePhotoQueueTarget) return;
  const target = ui.activePhotoQueueTarget;
  const scope = ["catch", "trip"].includes(target.type) ? "trip" : target.type;
  const session = mediaEditSession(scope);
  try {
    if (!session) throw new Error("Open an editor before using queued media.");
    const response = await protectedFetch("/api/photo-queue/copy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename,
        targetCategory: target.category
      })
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "Could not use queued photo");
    }
    const photo = await response.json();
    if (!trackCreatedMedia(session, photo, filename)) return;
    const photoItem = { id: createId(), ...photo };

    if (target.type === "catch") {
      const row = target.row;
      row.catchPhotos = [...(row.catchPhotos || []), photoItem];
      const draft = draftRecordForRow(row);
      if (draft) draft.photos = collectCatchPhotos(row);
      applyPhotoLocationToCatch(row, photoItem);
      applyPhotoCaptureTimeToCatch(row, [photoItem]);
      renderCatchPhotos(row);
      updateCatchLocationSummary(row);
      updateCatchFowFromLocation(row);
      updateRowSummary(row);
      markTripFormChanged();
    }
    if (target.type === "trip") {
      ui.activeNotePhotos = [...ui.activeNotePhotos, { ...photoItem, caption: "" }];
      if (ui.tripDraft) ui.tripDraft.notePhotos = ui.activeNotePhotos.map((photo) => ({ ...photo }));
      renderNotePhotos();
    }
    if (target.type === "lure") {
      ui.pendingLureImage = photoItem;
      if (ui.gearDraft) ui.gearDraft.media = [...(ui.gearDraft.media || []), canonicalMediaRef(photoItem)].filter(Boolean);
      document.querySelector("#lureImage").value = "";
      renderQueuedGearImage("lure");
    }
    if (target.type === "flasher") {
      ui.pendingFlasherImage = photoItem;
      if (ui.gearDraft) ui.gearDraft.media = [...(ui.gearDraft.media || []), canonicalMediaRef(photoItem)].filter(Boolean);
      document.querySelector("#flasherImage").value = "";
      renderQueuedGearImage("flasher");
    }
    if (target.type === "reel") {
      ui.pendingReelImage = photoItem;
      if (ui.gearDraft) ui.gearDraft.media = [...(ui.gearDraft.media || []), canonicalMediaRef(photoItem)].filter(Boolean);
      document.querySelector("#reelImage").value = "";
      renderQueuedGearImage("reel");
    }
    if (target.type === "rod") {
      ui.pendingRodImage = photoItem;
      if (ui.gearDraft) ui.gearDraft.media = [...(ui.gearDraft.media || []), canonicalMediaRef(photoItem)].filter(Boolean);
      document.querySelector("#rodImage").value = "";
      renderQueuedGearImage("rod");
    }

    if (["lure", "flasher", "reel", "rod"].includes(target.type)) {
      els.photoQueueDialog.close();
    }
  } catch (error) {
    console.error("Could not claim queued photo.", error);
    els.photoQueueStatus.textContent = error.message || "Queued photo could not be used.";
  }
}

export async function deleteQueuedPhoto(filename) {
  try {
    const response = await protectedFetch(`/api/photo-queue/${encodeURIComponent(filename)}`, { method: "DELETE" });
    if (!response.ok) throw new Error("Could not delete queued photo");
    queueLoad?.removed.add(filename);
    const index = queuedPhotos.findIndex((photo) => photo.filename === filename);
    if (index >= 0) {
      queuedPhotos.splice(index, 1);
      els.photoQueueGrid.children[index].remove();
    }
    if (queueListed) updatePhotoQueueCount();
  } catch (error) {
    console.error("Could not delete queued photo.", error);
    els.photoQueueStatus.textContent = error.message || "Queued photo could not be deleted.";
  }
}
import { refreshTimeDisplay } from "./time-picker.js";
