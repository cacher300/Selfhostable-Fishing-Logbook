import { html, safeUrl } from "./html.js";
import { protectedFetch } from "./app-config.js";
import { createId } from "./app-defaults.js";
import { logbookRevision, state } from "./app-state.js";
import { exclusive, replaceState } from "./store.js";


export function displayMedia(item) {
  if (!Array.isArray(item?.media)) return item;
  const photos = item.media.filter((media) => media && !isVideoMedia(media));
  return photos.find((media) => media.id && media.id === item.heroMediaId) || photos[0] || null;
}

export function previewImage(item) {
  const media = displayMedia(item);
  if (media?.uri) return media.uri;
  if (media?.category && media?.previewFilename) return `/uploads/${encodeURIComponent(media.category)}/_previews/${encodeURIComponent(media.previewFilename)}`;
  if (media?.category && media?.filename) return `/uploads/${encodeURIComponent(media.category)}/${encodeURIComponent(media.filename)}`;
  return "";
}

export function isVideoMedia(item) {
  return item?.mediaType === "video" || item?.mimeType?.startsWith?.("video/");
}

export function originalMediaUrl(item) {
  const media = displayMedia(item);
  if (media?.uri) return media.uri;
  if (media?.category && media?.filename) return `/uploads/${encodeURIComponent(media.category)}/${encodeURIComponent(media.filename)}`;
  return "";
}

export function displayImageUrl(item) {
  const media = displayMedia(item);
  if (/\.hei[cf]$/i.test(media?.filename || "") || /^image\/hei[cf]$/i.test(media?.mimeType || "")) {
    return previewImage(media);
  }
  return originalMediaUrl(media) || previewImage(media);
}

export const uploadMediaCategories = new Set([
  "catch-photos",
  "trip-photos",
  "lures",
  "people",
  "flashers",
  "reels",
  "rods",
  "queue"
]);

export function mediaReferenceKey(item) {
  if (!item || typeof item !== "object") return "";
  const category = String(item.category || "").trim();
  const filename = String(item.filename || "").trim();
  if (!uploadMediaCategories.has(category) || !filename || filename.includes("/") || filename.includes("\\")) return "";
  return `${category}/${filename}`;
}

export function canonicalMediaRef(item) {
  if (!item || typeof item !== "object") return null;
  const key = mediaReferenceKey(item);
  if (!key) return null;
  return { ...item, id: item.id || createId() };
}

export function mediaReferenceKeys(value, keys = new Set(), seen = new Set()) {
  if (!value || typeof value !== "object") return keys;
  if (seen.has(value)) return keys;
  seen.add(value);

  const key = mediaReferenceKey(value);
  if (key) keys.add(key);
  Object.values(value).forEach((child) => mediaReferenceKeys(child, keys, seen));
  return keys;
}

export async function cleanupDeletedMedia(mediaKeys) {
  if (typeof location === "undefined" || location.protocol === "file:") {
    return { deleted: 0, retained: 0, failed: 0 };
  }

  const keys = [...new Set(mediaKeys || [])]
    .filter((key) => typeof key === "string" && key.split("/")[0] !== "queue");
  const results = await Promise.all(keys.map(async (key) => {
    const [category, filename] = key.split("/");
    try {
      const response = await protectedFetch(
        `/api/uploads/${encodeURIComponent(category)}/${encodeURIComponent(filename)}`,
        { method: "DELETE" }
      );
      if (response.status === 404 || response.status === 409) return response.status;
      if (response.ok) return "deleted";
      console.warn(`Could not clean up deleted trip media ${key} (${response.status}).`);
      return "failed";
    } catch (error) {
      console.warn(`Could not clean up deleted trip media ${key}.`, error);
      return "failed";
    }
  }));

  return {
    deleted: results.filter((result) => result === "deleted").length,
    retained: results.filter((result) => result === 404 || result === 409).length,
    failed: results.filter((result) => result === "failed").length
  };
}

export async function cleanupReplacedMedia(previous, current) {
  const retained = mediaReferenceKeys(current);
  return cleanupDeletedMedia([...mediaReferenceKeys(previous)].filter((key) => !retained.has(key)));
}

export const mediaEditSessions = new Map();

export function beginMediaEditSession(scope) {
  const session = { active: true, saved: false, keys: new Set(), claimedQueue: new Map() };
  mediaEditSessions.set(scope, session);
  return session;
}

export function mediaEditSession(scope) {
  return mediaEditSessions.get(scope) || null;
}

export function trackCreatedMedia(session, item, queueFilename = "") {
  const key = mediaReferenceKey(item);
  if (!session || !key || key.startsWith("queue/")) return true;
  if (!session.active) {
    cleanupDeletedMedia([key]).catch((error) => console.warn("Could not clean up a late media upload.", error));
    return false;
  }
  session.keys.add(key);
  if (queueFilename) session.claimedQueue.set(key, queueFilename);
  return true;
}

export function markMediaEditSessionSaved(scope) {
  const session = mediaEditSession(scope);
  if (session) session.saved = true;
}

export function removeQueuedOriginal(filename) {
  return exclusive(async () => {
    const headers = logbookRevision ? { "If-Match": logbookRevision } : {};
    const response = await protectedFetch(`/api/photo-queue/${encodeURIComponent(filename)}`, { method: "DELETE", headers });
    if (!response.ok) throw new Error(`Could not delete queued photo (${response.status})`);
    // Deleting a queue file advances the logbook revision and may remove an inbox entry.
    const revision = response.headers.get("ETag");
    if (revision && logbookRevision) {
      const mediaInbox = (state.mediaInbox || []).filter(item => mediaReferenceKey(item) !== `queue/${filename}`);
      replaceState({ ...state, mediaInbox }, { revision });
    }
  });
}

export async function finishMediaEditSession(scope) {
  const session = mediaEditSession(scope);
  if (!session) return;
  session.active = false;
  mediaEditSessions.delete(scope);
  const referenced = session.saved ? mediaReferenceKeys(state) : new Set();
  await cleanupDeletedMedia([...session.keys].filter((key) => !referenced.has(key)));
  if (!session.saved || typeof location === "undefined" || location.protocol === "file:") return;
  const claimedSources = new Set([...session.claimedQueue]
    .filter(([key]) => referenced.has(key))
    .map(([, filename]) => filename));
  for (const filename of claimedSources) {
    try {
      await removeQueuedOriginal(filename);
    } catch (error) {
      console.warn(`Could not remove claimed queue media ${filename}.`, error);
    }
  }
}

export function mediaMarkup(item, className = "") {
  const source = previewImage(item);
  if (!source) return "";
  if (isVideoMedia(item)) {
    const videoSource = safeUrl(originalMediaUrl(item) || source);
    return html`<video class="${className}" src="${videoSource}" controls preload="metadata"></video>`;
  }
  return html`<img class="${className}" src="${safeUrl(source)}" alt="">`;
}

export function isUsableCoordinates(coordinates) {
  if (!coordinates) return false;
  for (const part of [coordinates.latitude, coordinates.longitude]) {
    if (typeof part !== "number" && !(typeof part === "string" && part.trim())) return false;
  }
  const latitude = Number(coordinates.latitude);
  const longitude = Number(coordinates.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return false;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return false;
  return !(latitude === 0 && longitude === 0);
}
