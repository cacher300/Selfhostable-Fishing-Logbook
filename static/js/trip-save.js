import { state, ui } from "./app-state.js";
import { normalizeCoordinates, tripNeedsReview, tripTitleWithSpecies } from "./app-normalization.js";
import { automaticWeatherFrontPatch, resetAutomaticWeatherFront } from "./weather-front.js";
import { saveTripRecord, upsertListValueInDraft } from "./actions.js";
import { cleanupDeletedMedia, markMediaEditSessionSaved, mediaReferenceKeys } from "./app-media.js";
import { enrichTripWithWeather, resolveTripWaveSnapshot, weatherWindText } from "./location-weather.js";
import { renderAll } from "./dashboard.js";
import { refreshOpenTripSummary } from "./trip-timeline.js";
import { closeTripDialog, confirmTripSaveWarnings, deleteTripById, mergePeople, setTripSaveFailed, setTripSaveLoading, setValue, showTripFormMessage, validateFloatRigFields, validateTripForm } from "./trip-editor.js";
import { sourceTripForDraft, tripDraftIsPristine, tripFromDraft } from "./trip-draft.js";
import { leaderStrengthInput, validLeaderStrength } from "./leader-strength.js";

function weatherContextChanged(source, trip) {
  if (!source) return true;
  return ["date", "locationId", "launchId", "launchTime", "linesPulledTime"]
    .some(field => String(source[field] ?? "") !== String(trip[field] ?? ""))
    || !samePoint(normalizeCoordinates(source.coordinates), normalizeCoordinates(trip.coordinates));
}

function samePoint(first, second) {
  return first?.latitude === second?.latitude && first?.longitude === second?.longitude;
}

function fishWeatherChanged(source, trip) {
  const point = fish => normalizeCoordinates(fish.manualCoordinates) || normalizeCoordinates(fish.coordinates);
  return ["catches", "lostFish"].some(collection => {
    const previous = new Map((source[collection] || []).map(fish => [fish.id, fish]));
    return (trip[collection] || []).some(fish => {
      if (!fish.time || fish.timeUnknown || fish.detailsUnknown) return false;
      const old = previous.get(fish.id);
      return !old || old.timeUnknown || old.detailsUnknown || old.time !== fish.time || !samePoint(point(old), point(fish));
    });
  });
}

export async function maybeRefreshTripWeather(trip, source) {
  const contextChanged = source && weatherContextChanged(source, trip);
  if (source && !contextChanged && (trip.weatherData?.frontAssessment || trip.weatherData?.current) &&
    String(source.waveHeight ?? "") === String(trip.waveHeight ?? "") && !fishWeatherChanged(source, trip)) return trip;
  if (contextChanged) trip = resetAutomaticWeatherFront(trip);
  const refreshed = await enrichTripWithWeather(trip);
  const status = refreshed.weatherData?.status || "";
  if (status === "error" || status === "missing-date" || status === "missing-coordinates") {
    const fallback = { ...trip };
    for (const field of ["weatherData", "wind", "weather"]) {
      if (Object.hasOwn(source || {}, field) || Object.hasOwn(trip, field)) {
        fallback[field] = source?.[field] ?? trip[field];
      }
    }
    return contextChanged ? resetAutomaticWeatherFront(fallback) : fallback;
  }
  const withWave = resolveTripWaveSnapshot(refreshed);
  return {
    ...withWave,
    wind: weatherWindText(withWave.weatherData) || trip.wind
  };
}

export async function saveTrip(event) {
  return persistTrip(event, { draft: false });
}

export async function saveTripAsDraft(event) {
  return persistTrip(event, { draft: true });
}

export async function persistTrip(event, { draft = false } = {}) {
  event.preventDefault();
  if (!draft && !validateTripForm()) return;
  if (!validateFloatRigFields()) return;
  const invalidLeader = (ui.tripDraft?.gearUsed || []).findIndex(line => !validLeaderStrength(leaderStrengthInput(line.leaderStrengthLb)));
  if (invalidLeader >= 0) {
    showTripFormMessage(`Enter a positive leader strength in pounds for Rod ${invalidLeader + 1}, or leave it blank.`);
    return;
  }
  if (!draft && !await confirmTripSaveWarnings()) return;
  setTripSaveLoading(true, draft ? "draft" : "save");

  try {
    const sourceTrip = sourceTripForDraft(ui.tripDraft);
    const pristineDraft = tripDraftIsPristine(ui.tripDraft);
    const unchangedEditor = Boolean(sourceTrip && ui.tripFormInitialSnapshot === JSON.stringify(ui.tripDraft || {}));
    let trip = unchangedEditor ? structuredClone(sourceTrip) : tripFromDraft(ui.tripDraft, { state });
    // Keep a stable id in the form so a retry after a failed request updates
    // the same in-memory trip instead of creating a duplicate.
    setValue("tripId", trip.id);
    if (ui.tripDraft) ui.tripDraft.id = trip.id;
    if (draft || (!unchangedEditor && Object.hasOwn(sourceTrip || {}, "isDraft"))) trip.isDraft = draft;
    if (!pristineDraft || !draft) {
      const title = tripTitleWithSpecies(trip, state.trips);
      if (title) trip.title = title;
    }
    if (!draft && tripNeedsReview(sourceTrip)) {
      trip.reviewPending = false;
      trip.isDraft = false;
    }
    // Drafts must persist independently of weather providers. A draft may be
    // incomplete, and waiting on enrichment here can leave the user's work
    // unsaved if the external request is slow or unavailable.
    if (!draft && !pristineDraft && (!unchangedEditor || !sourceTrip?.weatherData?.frontAssessment)) trip = await maybeRefreshTripWeather(trip, sourceTrip);
    if (weatherContextChanged(sourceTrip, trip) || trip.weatherData?.frontAssessment) {
      trip = { ...trip, ...automaticWeatherFrontPatch(trip) };
    }
    ui.activeTripWeatherData = trip.weatherData || null;
    if (ui.tripDraft) ui.tripDraft.weatherData = trip.weatherData || null;

    const peopleForLibrary = trip.people || [];
    trip = {
      ...trip,
      people: peopleForLibrary.map((person) => {
        const reference = { ...person };
        delete reference.photo;
        const original = sourceTrip?.people?.find(item => item.id === person.id);
        if (original?.customFieldValues) reference.customFieldValues = original.customFieldValues;
        else delete reference.customFieldValues;
        return reference;
      })
    };

    const index = state.trips.findIndex((item) => item.id === trip.id);
    const tripPersonIds = new Set((trip.people || []).map((person) => String(person.id || "")));
    const previousPeopleMedia = mediaReferenceKeys(state.people.filter((person) => tripPersonIds.has(String(person.id || ""))));
    const previousMedia = [
      ...(index >= 0 ? mediaReferenceKeys(state.trips[index]) : []),
      ...previousPeopleMedia
    ];

    await saveTripRecord(trip, (draftState) => {
      draftState.people = mergePeople(draftState.people, peopleForLibrary);
      const remember = (list, value, previous) => {
        if (value !== previous) upsertListValueInDraft(draftState, list, value);
      };
      remember("species", trip.targetSpecies, sourceTrip?.targetSpecies);
      remember("methods", trip.method, sourceTrip?.method);
      remember("waterClarities", trip.waterClarity, sourceTrip?.waterClarity);
      remember("waterLevels", trip.waterLevel, sourceTrip?.waterLevel);
      remember("weatherTypes", trip.weather, sourceTrip?.weather);
      for (const collection of ["catches", "lostFish"]) {
        const previous = new Map(sourceTrip?.[collection]?.map(item => [item.id, item]));
        const species = collection === "catches" ? "species" : "possibleSpecies";
        for (const fish of trip[collection]) {
          const original = previous.get(fish.id);
          remember("species", fish[species], original?.[species]);
          if (collection === "catches") remember("flyPresentations", fish.flyPresentation, original?.flyPresentation);
        }
      }
    });
    markMediaEditSessionSaved("trip");
    const currentMedia = mediaReferenceKeys(state);
    const removedMedia = previousMedia.filter((key) => !currentMedia.has(key));
    if (draft) {
      closeTripDialog({ force: true });
      void cleanupDeletedMedia(removedMedia).catch((error) => {
        console.warn("Could not clean up deleted media after saving the trip draft.", error);
      });
    } else {
      await cleanupDeletedMedia(removedMedia);
      closeTripDialog({ force: true });
    }
    renderAll();
    refreshOpenTripSummary(trip.id);
  } catch (error) {
    console.error("Could not save trip.", error);
    setTripSaveLoading(false);
    setTripSaveFailed(true);
    showTripFormMessage(error.message || "The trip could not be saved. Check that required fields are filled and try again.");
  }
}

export async function deleteActiveTrip() {
  if (!ui.activeTripId) return;
  try {
    await deleteTripById(ui.activeTripId, { closeEditor: true });
  } catch (error) {
    console.error("Could not delete trip.", error);
    showTripFormMessage(error.message || "The trip could not be deleted.");
  }
}
