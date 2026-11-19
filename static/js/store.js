// Central logbook store.
//
// `state` (from app-state.js) is the read-only view every renderer uses. All
// changes go through `commit(mutate)`: the mutation runs on a copy, the copy is
// validated against the shared schema, saved to the server as the whole document
// (with If-Match, so a stale save is refused), and only then becomes the new
// state. Failed commits leave `state` untouched. Commits run one at a time, and
// a commit that changes nothing sends no request.
import { protectedFetch, storageKey } from "./app-config.js";
import { logbookRevision, setLogbookRevision, setState, state } from "./app-state.js";
import { validateState } from "./app-normalization.js";

class LogbookConflictError extends Error {
  constructor() {
    super("This logbook was changed in another tab or on another device. Reload the page to get the latest version; your last change was not saved.");
    this.name = "LogbookConflictError";
  }
}

let persistedJson = null;
let queue = Promise.resolve();
const committedListeners = new Set();

// Validate and persist exactly what JSON transport carries (undefined
// properties are dropped, as JSON.stringify always did for saves).
function jsonDocument(document) {
  return JSON.parse(JSON.stringify(document));
}

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== "object" || seen.has(value)) return value;
  seen.add(value);
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) {
    deepFreeze(value[key], seen);
  }
  return value;
}

function installState(document) {
  const next = (typeof __STRICT_STATE__ !== "undefined" && __STRICT_STATE__)
    ? deepFreeze(document)
    : document;
  setState(next);
  return next;
}

function cacheLocally(serializedDocument) {
  try {
    localStorage.setItem(storageKey, serializedDocument);
  } catch (error) {
    console.warn("Could not cache the saved logbook in browser storage.", error);
  }
}

/** Install a document that is already persisted (startup, archive import, refresh). */
export function replaceState(document, { revision } = {}) {
  const validated = validateState(document);
  const serialized = JSON.stringify(validated);
  if (revision !== undefined) setLogbookRevision(revision);
  const installed = installState(validated);
  persistedJson = serialized;
  cacheLocally(serialized);
  return installed;
}

async function responseError(response, fallback) {
  if (response.status === 412) return new LogbookConflictError();
  const payload = await response.json().catch(() => ({}));
  return new Error(payload.error || fallback);
}

async function persist(document) {
  const body = JSON.stringify(document);
  if (location.protocol === "file:") return { body, saved: false };
  if (persistedJson !== null && body === persistedJson) return { body, saved: false };
  if (!logbookRevision) {
    throw new Error("The server logbook could not be loaded. Reload the page before saving changes; the cached copy is available for viewing.");
  }
  const headers = { "Content-Type": "application/json", "If-Match": logbookRevision };
  const response = await protectedFetch("/api/logbook", { method: "PUT", headers, body });
  if (!response.ok) throw await responseError(response, "Could not save logbook database");
  setLogbookRevision(response.headers.get("ETag") || logbookRevision);
  return { body, saved: true };
}

function notifyCommitted() {
  for (const listener of committedListeners) {
    try {
      listener();
    } catch (error) {
      console.error("A logbook commit listener failed.", error);
    }
  }
}

/** Call `listener()` after every commit that saved a change; returns an unsubscribe function. */
export function onCommitted(listener) {
  committedListeners.add(listener);
  return () => committedListeners.delete(listener);
}

/**
 * Run `task` after queued commits finish and before later ones start, so it
 * can replace the state (for example after a sync) without racing a save.
 */
export function exclusive(task) {
  const result = queue.then(task, task);
  queue = result.catch(() => {});
  return result;
}

/**
 * Apply `mutate(draft)` to a copy of the current logbook and persist it.
 * `mutate` may modify the draft in place or return a replacement document.
 * Resolves with the new state; rejects (leaving state unchanged) on failure.
 */
export function commit(mutate) {
  const run = async () => {
    const draft = structuredClone(state);
    const replacement = await mutate(draft);
    const next = validateState(jsonDocument(replacement === undefined ? draft : replacement));
    const { body, saved } = await persist(next);
    const installed = installState(next);
    persistedJson = body;
    cacheLocally(body);
    if (saved) notifyCommitted();
    return installed;
  };
  return exclusive(run);
}
