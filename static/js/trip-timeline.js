import { html, setHtml } from "./html.js";
import { state, ui } from "./app-state.js";
import { tripTitleWithSpecies } from "./app-normalization.js";
import { els } from "./app-elements.js";
import { fishCount } from "./dashboard.js";
import { catchMapRecordsForTrip, destroyCatchDetailLocationMap, renderCatchDetailLocationMap, renderTripSummaryMap } from "./maps.js";
import { displayTitleText, renderCatchDetailLocationPopout, renderCatchDetailPopout, renderCatchMediaGallery } from "./trip-summary.js";
import { renderTripReport } from "./trip-report.js";
import { mountReportTrack, reportTrackSegments } from "./trip-track.js";

export function setupLineCounts(trip, gearItem) {
  const fish = (trip.catches || [])
    .filter((catchItem) => catchItem.setupLineId === gearItem.id && catchItem.setupLineTarget !== "cheater")
    .reduce((sum, catchItem) => sum + fishCount(catchItem), 0);
  const lost = (trip.lostFish || [])
    .filter((fishItem) => fishItem.setupLineId === gearItem.id && fishItem.setupLineTarget !== "cheater")
    .reduce((sum, fishItem) => sum + fishCount(fishItem), 0);
  return { fish, lost };
}

export function setupLineCheaterFishCount(trip, gearItem) {
  return (trip.catches || [])
    .filter((catchItem) => catchItem.setupLineId === gearItem.id && catchItem.setupLineTarget === "cheater")
    .reduce((sum, catchItem) => sum + fishCount(catchItem), 0);
}

export function formatTimelineDisplayTime(value) {
  const match = String(value || "").match(/(\d{1,2}):(\d{2})/);
  if (!match) return "";
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return "";
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;
  return `${displayHour}:${String(minute).padStart(2, "0")} ${suffix}`;
}

export function refreshCatchMediaGallery(gallery, selectedIndex = 0) {
  const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
  const catchIndex = Number(gallery?.dataset?.catchIndex);
  const catchType = gallery?.dataset?.catchType === "lost" ? "lostFish" : "catches";
  const catchItem = trip?.[catchType]?.[catchIndex];
  if (!trip || !catchItem || Number.isNaN(catchIndex)) return;
  const wrapper = document.createElement("div");
  setHtml(wrapper, renderCatchMediaGallery(catchItem.photos || [], catchItem.species || `Catch ${catchIndex + 1}`, {
    catchIndex,
    catchType: catchType === "lostFish" ? "lost" : "catch",
    selectedIndex,
    heroPhotoId: catchItem.heroPhotoId,
    context: gallery.dataset.galleryContext || "summary",
    showAllThumbnails: gallery.dataset.showAllThumbnails === "true"
  }));
  const nextGallery = wrapper.firstElementChild;
  if (!nextGallery) return;
  // Keep the thumbnail strip in place so selection preserves scroll and keyboard focus.
  gallery.querySelector(".featured-image-shell").replaceWith(nextGallery.querySelector(".featured-image-shell"));
  gallery.dataset.selectedIndex = nextGallery.dataset.selectedIndex;
  gallery.querySelectorAll(".thumbnail-button").forEach(button => {
    const active = button.dataset.photoIndex === gallery.dataset.selectedIndex;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

export function openSummaryCatchDetail(catchIndex, selectedIndex, catchType = "catch") {
  const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
  const isLost = catchType === "lost";
  const catchItem = trip?.[isLost ? "lostFish" : "catches"]?.[catchIndex];
  const host = document.querySelector("#catchDetailHost");
  if (!trip || !catchItem || !host) return;
  setHtml(host, renderCatchDetailPopout(trip, catchItem, catchIndex, selectedIndex, isLost ? "lost" : "catch"));
  document.querySelector("#tripSummaryDialog")?.classList.add("catch-detail-open");
  host.querySelector(".catch-detail-close")?.focus();
}

export function openSummaryCatchLocationMap(catchIndex) {
  const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
  const catchItem = trip?.catches?.[catchIndex];
  const host = document.querySelector("#catchDetailLocationHost");
  if (!trip || !catchItem || !host) return;
  setHtml(host, renderCatchDetailLocationPopout(trip, catchItem, catchIndex));
  renderCatchDetailLocationMap(trip, catchItem, catchIndex, "trip");
  host.querySelector("[data-close-catch-map]")?.focus();
}

export function setSummaryCatchLocationScope(scope) {
  const popout = document.querySelector("#catchDetailLocationPopout");
  const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
  const catchIndex = Number(popout?.dataset.catchIndex);
  const catchItem = trip?.catches?.[catchIndex];
  if (!popout || !trip || !catchItem || Number.isNaN(catchIndex)) return;
  const nextScope = scope === "all" ? "all" : "trip";
  popout.dataset.catchLocationScope = nextScope;
  popout.querySelectorAll("[data-catch-location-scope]").forEach((button) => {
    const isActive = button.dataset.catchLocationScope === nextScope;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  renderCatchDetailLocationMap(trip, catchItem, catchIndex, nextScope);
}

export function closeSummaryCatchLocationMap() {
  destroyCatchDetailLocationMap();
  const host = document.querySelector("#catchDetailLocationHost");
  if (host?.firstElementChild) {
    setHtml(host, html``);
    document.querySelector("#catchDetailPopout [data-show-catch-map]")?.focus();
  }
}

export function toggleSummaryCatchLocationMap(catchIndex) {
  if (document.querySelector("#catchDetailLocationPopout")) closeSummaryCatchLocationMap();
  else openSummaryCatchLocationMap(catchIndex);
}

function mountTripSummaryMap(trip) {
  const trackPoints = reportTrackSegments(trip).flat();
  if (!catchMapRecordsForTrip(trip).length && !trackPoints.length) return;
  renderTripSummaryMap(trip, trackPoints);
  mountReportTrack(els.tripSummaryDialog, trip);
}

export function closeSummaryCatchDetail() {
  closeSummaryCatchLocationMap();
  const host = document.querySelector("#catchDetailHost");
  if (host) setHtml(host, html``);
  document.querySelector("#tripSummaryDialog")?.classList.remove("catch-detail-open");
}

export function openTripSummary(trip) {
  ui.activeSummaryTripId = trip.id;
  ui.activeReportTimelineFilter = "all";
  ui.activeReportTimelineSort = { key: "time", direction: "asc" };
  els.tripSummaryTitle.textContent = displayTitleText(tripTitleWithSpecies(trip, state.trips) || trip.location || "Trip Summary");
  setHtml(els.tripSummaryBody, renderTripReport(trip));
  els.tripSummaryDialog.showModal();
  mountTripSummaryMap(trip);
}

export function refreshOpenTripSummary(tripId) {
  if (!els.tripSummaryDialog?.open || ui.activeSummaryTripId !== tripId) return false;
  const trip = state.trips.find((item) => item.id === tripId);
  if (!trip) return false;

  closeSummaryCatchDetail();
  ui.tripSummaryMap?.remove();
  ui.tripSummaryMap = null;
  ui.tripSummaryMapMarkers = null;
  els.tripSummaryTitle.textContent = displayTitleText(tripTitleWithSpecies(trip, state.trips) || trip.location || "Trip Summary");
  setHtml(els.tripSummaryBody, renderTripReport(trip));
  mountTripSummaryMap(trip);
  return true;
}
