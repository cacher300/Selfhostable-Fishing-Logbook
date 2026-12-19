import { commit } from "./store.js";
import { applyFieldLists } from "./field-rules.js";
import { ExpeditionAnalytics } from "./expedition-analytics.js";
import { automaticSpotId } from "./app-normalization.js";
import { automaticDriftId } from "./drifts.js";

function ensureArray(document, collection) {
  if (!Array.isArray(document[collection])) document[collection] = [];
  return document[collection];
}

export function upsertListValueInDraft(draft, key, value) {
  if (!value) return;
  const list = ensureArray(draft, key);
  if (!list.includes(value)) list.push(value);
}

export function addListValue(key, value) {
  return commit((draft) => {
    upsertListValueInDraft(draft, key, value);
  });
}

export function saveRecord(collection, record) {
  return commit((draft) => {
    const records = ensureArray(draft, collection);
    const index = records.findIndex((item) => item.id === record.id);
    if (index >= 0) records[index] = record;
    else records.push(record);
  });
}

export function deleteRecord(collection, id) {
  return commit((draft) => {
    draft[collection] = ensureArray(draft, collection).filter((item) => item.id !== id);
  });
}

export function updateSettings(mutator) {
  return commit((draft) => {
    draft.settings = { ...(draft.settings || {}) };
    return mutator(draft.settings, draft);
  });
}

export function updateLogbook(mutator) {
  return commit(mutator);
}

export function replacePredefinedFields(fields, sources = {}, profiles) {
  return commit((draft) => {
    applyFieldLists(draft, fields, sources, profiles);
  });
}

export function replaceChecklists(checklists) {
  return updateSettings((settings) => {
    settings.checklists = checklists;
  });
}

export function saveExpeditionRecord(expedition) {
  return saveRecord("expeditions", expedition);
}

export function deleteExpeditionRecord(expeditionId) {
  return commit((draft) => {
    draft.expeditions = ensureArray(draft, "expeditions").filter((item) => item.id !== expeditionId);
    draft.trips = ExpeditionAnalytics.unassignTrips(ensureArray(draft, "trips"), expeditionId);
  });
}

export function reorderLocations(orderedIds) {
  return commit((draft) => {
    const order = new Map(orderedIds.map((id, index) => [id, index]));
    draft.locations = ensureArray(draft, "locations").slice().sort((a, b) => {
      const aOrder = order.has(a.id) ? order.get(a.id) : Number.MAX_SAFE_INTEGER;
      const bOrder = order.has(b.id) ? order.get(b.id) : Number.MAX_SAFE_INTEGER;
      return aOrder - bOrder;
    });
  });
}

function clearHomePortFor(draft, locationId, launchId = "") {
  const homePort = draft.settings?.homePort;
  if (!homePort || homePort.locationId !== locationId || (launchId && homePort.launchId !== launchId)) return;
  delete draft.settings.homePort;
}

export function saveLocation(location, { launch, mode = "location", clearHomePort = false } = {}) {
  return commit((draft) => {
    const locations = ensureArray(draft, "locations");
    if (mode === "launch") {
      const existingLocation = locations.find((item) => item.id === location.id);
      if (!existingLocation) return;
      const launches = Array.isArray(existingLocation.launches) ? existingLocation.launches : [];
      existingLocation.launches = launch.existingId
        ? launches.map((item) => item.id === launch.existingId ? launch.record : item)
        : [...launches, launch.record];
      draft.trips = ensureArray(draft, "trips").map((trip) => (
        trip.locationId === existingLocation.id && trip.launchId === launch.record.id
          ? { ...trip, launch: launch.record.name }
          : trip
      ));
      if (clearHomePort) clearHomePortFor(draft, existingLocation.id, launch.record.id);
      return;
    }
    const existing = locations.find((item) => item.id === location.id);
    draft.locations = existing
      ? locations.map((item) => item.id === existing.id ? location : item)
      : [...locations, location].sort((a, b) => a.name.localeCompare(b.name));
    draft.trips = ensureArray(draft, "trips").map((trip) => (
      trip.locationId === location.id ? { ...trip, location: location.name } : trip
    ));
    if (clearHomePort) clearHomePortFor(draft, location.id);
  });
}

export function deleteLocation(locationId) {
  return commit((draft) => {
    draft.locations = ensureArray(draft, "locations").filter((item) => item.id !== locationId);
    clearHomePortFor(draft, locationId);
  });
}

export function replaceFishingSpots(spots) {
  return commit((draft) => {
    draft.spots = spots;
    for (const trip of draft.trips || []) {
      for (const fish of [...(trip.catches || []), ...(trip.lostFish || [])]) {
        if (fish.spotAssignmentMode === "manual") {
          if (!fish.spotId || spots.some((spot) => spot.id === fish.spotId)) continue;
          fish.spotAssignmentMode = "automatic";
        }
        fish.spotId = automaticSpotId(fish, spots);
        fish.spotAssignmentMode = "automatic";
      }
    }
  });
}

export function replaceDrifts(drifts) {
  return commit((draft) => {
    draft.drifts = drifts;
    for (const trip of draft.trips || []) {
      const isDriftingTrip = String(trip.method || "").trim().toLowerCase() === "drifting";
      for (const fish of [...(trip.catches || []), ...(trip.lostFish || [])]) {
        if (fish.driftAssignmentMode === "manual") {
          if (!fish.driftId || drifts.some((drift) => drift.id === fish.driftId)) continue;
          fish.driftAssignmentMode = "automatic";
        }
        if (isDriftingTrip) {
          fish.driftId = automaticDriftId(fish, drifts);
          fish.driftAssignmentMode = "automatic";
        } else if (fish.driftId && !drifts.some((drift) => drift.id === fish.driftId)) {
          fish.driftId = "";
        }
      }
    }
  });
}

export function deleteLaunch(locationId, launchId) {
  return commit((draft) => {
    const location = ensureArray(draft, "locations").find((item) => item.id === locationId);
    if (!location) return;
    location.launches = (location.launches || []).filter((item) => item.id !== launchId);
    clearHomePortFor(draft, locationId, launchId);
  });
}

export function saveTripRecord(trip, updateDraft = () => {}) {
  return commit((draft) => {
    updateDraft(draft);
    const trips = ensureArray(draft, "trips");
    const index = trips.findIndex((item) => item.id === trip.id);
    if (index >= 0) trips[index] = trip;
    else trips.push(trip);
  });
}

export function deleteTrip(id) {
  return commit((draft) => {
    if (!draft.trips.some((trip) => trip.id === id)) throw new Error("Trip not found.");
    draft.trips = draft.trips.filter((trip) => trip.id !== id);
    draft.deletedTripIds = [...new Set([...(draft.deletedTripIds || []), id])];
  });
}

export function deleteReel(id, modelGroupId = "", nextGroupQuantity = "") {
  return commit((draft) => {
    draft.reels = ensureArray(draft, "reels").filter((item) => item.id !== id);
    if (modelGroupId) {
      draft.reels.forEach((item) => {
        const groupId = String(item?.modelGroupId || item?.id || "");
        if (item.id === modelGroupId || groupId === modelGroupId) {
          item.modelGroupId = modelGroupId;
          item.quantityAvailable = String(nextGroupQuantity ?? "");
        }
      });
    }
    ensureArray(draft, "rodReelCombos").forEach((combo) => {
      if (combo.reelId === id) combo.reelId = "";
    });
    ensureArray(draft, "trips").forEach((trip) => [...(trip.gearUsed || []), ...(trip.catches || []), ...(trip.lostFish || [])].forEach((gearItem) => {
      if (gearItem.reelId === id) gearItem.reelId = "";
    }));
  });
}

export function deleteRod(id) {
  return commit((draft) => {
    draft.rods = ensureArray(draft, "rods").filter((item) => item.id !== id);
    ensureArray(draft, "rodReelCombos").forEach((combo) => {
      if (combo.rodId === id) combo.rodId = "";
    });
    ensureArray(draft, "trips").forEach((trip) => (trip.gearUsed || []).forEach((gearItem) => {
      if (gearItem.rodId === id) gearItem.rodId = "";
    }));
    ensureArray(draft, "trips").forEach((trip) => {
      (trip.catches || []).forEach((catchItem) => { if (catchItem.rodId === id) catchItem.rodId = ""; });
      (trip.lostFish || []).forEach((fish) => { if (fish.rodId === id) fish.rodId = ""; });
    });
  });
}

export function deleteCombo(id) {
  return commit((draft) => {
    const combo = ensureArray(draft, "rodReelCombos").find((item) => item.id === id);
    draft.rodReelCombos = ensureArray(draft, "rodReelCombos").filter((item) => item.id !== id);
    ensureArray(draft, "trips").forEach((trip) => [...(trip.gearUsed || []), ...(trip.catches || []), ...(trip.lostFish || [])].forEach((record) => {
      if (record.comboId !== id) return;
      for (const field of ["rodId", "reelId"]) {
        if (!record[field] && combo?.[field]) record[field] = combo[field];
      }
      record.comboId = "";
    }));
    const settings = draft.settings;
    for (const [collection, rowsKey] of [["savedSetups", "rows"], ["trollingSpreads", "spread"]]) {
      if (!Array.isArray(settings?.[collection])) continue;
      const removedIds = new Set();
      settings[collection] = settings[collection].filter((setup) => {
        if (!setup[rowsKey].some((row) => row.comboId === id)) return true;
        setup[rowsKey] = setup[rowsKey].filter((row) => row.comboId !== id);
        if (setup[rowsKey].length) return true;
        removedIds.add(setup.id);
        return false;
      });
      if (collection === "savedSetups") {
        for (const [method, setupId] of Object.entries(settings.defaultSavedSetupIds || {})) {
          if (removedIds.has(setupId)) delete settings.defaultSavedSetupIds[method];
        }
      } else if (removedIds.has(settings.defaultTrollingSpreadId)) settings.defaultTrollingSpreadId = "";
    }
  });
}

export function deleteLure(id) {
  return commit((draft) => {
    draft.lures = ensureArray(draft, "lures").filter((item) => item.id !== id);
    ensureArray(draft, "trips").forEach((trip) => {
      [...(trip.gearUsed || []), ...(trip.catches || []), ...(trip.lostFish || [])].forEach((record) => {
        for (const key of ["secondBeadLureId", "thirdBeadLureId"]) if (record[key] === id) record[key] = "";
      });
    });
    ensureArray(draft, "trips").forEach((trip) => {
      (trip.gearUsed || []).forEach((gearItem) => {
        if (gearItem.lureId === id) gearItem.lureId = "";
        if (gearItem.cheaterLureId === id) gearItem.cheaterLureId = "";
      });
      (trip.catches || []).forEach((catchItem) => { if (catchItem.lureId === id) catchItem.lureId = ""; });
      (trip.lostFish || []).forEach((fish) => { if (fish.lureId === id) fish.lureId = ""; });
    });
  });
}

export function deleteFlasher(id) {
  return commit((draft) => {
    draft.flashers = ensureArray(draft, "flashers").filter((item) => item.id !== id);
    ensureArray(draft, "trips").forEach((trip) => {
      (trip.gearUsed || []).forEach((gearItem) => { if (gearItem.flasherId === id) gearItem.flasherId = ""; });
      (trip.catches || []).forEach((catchItem) => { if (catchItem.flasherId === id) catchItem.flasherId = ""; });
      (trip.lostFish || []).forEach((fish) => { if (fish.flasherId === id) fish.flasherId = ""; });
    });
  });
}
