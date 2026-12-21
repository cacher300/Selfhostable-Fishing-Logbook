import { activeStatsChartMetric, activeStatsTableSort, state, ui } from "./app-state.js";
import { isRunningTrip } from "./app-normalization.js";
import { els } from "./app-elements.js";
import { deleteManagedLaunch, deleteManagedLocation, locationFormCoordinates, openCatchLocationDialog, openLocationDialog, populateLaunchSelect, setLocationFormCoordinates, updateCatchFowFromLocation, updateCatchLocationSummary, updateLocationControls } from "./locations.js";
import { refreshTripWaterConditions, scheduleTripWeatherPreview } from "./location-weather.js";
import { scheduleSettingsAutosave } from "./settings-core.js";
import { addPredefinedOption as addPredefinedOptionDraft, cancelPredefinedEntryDeletion, handlePredefinedEntryDeleteClick, restorePredefinedDefaults, savePredefinedFieldSettings } from "./settings-fields.js";
import { collectFishingSpotSettings, renderFishingSpotMap, renderFishingSpotSettings, saveFishingSpots } from "./settings-locations.js";
import { renderTrips } from "./dashboard.js";
import { addCatchPhotos, applyPhotoCaptureTimeToCatch, applyPhotoLocationToCatch, catchPhotoById, claimQueuedPhoto, deleteQueuedPhoto, isCatchMetadataLocked, openPhotoQueue, renderCatchPhotos, renderNotePhotos, setCatchMetadataLock } from "./photos.js";
import { addProbeProfileDepth, clearProbeProfileLocation, clearTripFormMessage, closeTripDialog, collectProbeTemperatureProfile, importNoaaProbeTemperatureProfile, isTripFormDirty, markTripFormChanged, openProbeProfileLocationDialog, openTripDialog, populatePersonSelects, refreshTripEnvironmentalConditions, renderProbeTemperatureProfileChart, saveProbeProfileLocation, setProbeProfileImportStatus, setValue, syncTripFormChrome } from "./trip-editor.js";
import { refreshBeadRigEditor } from "./bead-rig-editor.js";
import { applyDriftingBeadRiggingDefault, duplicateCatchRow, expandAndRevealTripRow, populateCatchRodSelects, populateSetupLineSelects, refreshCatchFishingConditions, sortTrollingSetupRows, syncCatchMethodToSetupLine, syncCatchRiggingFromSetupLine, syncDirectCatchRodToLure, syncLastTripSetupImportButton, syncTripTimesToBlankRows, updateAllRowSummaries, updateCatchDetailsUnknown, updateRowSummary, updateUnknownTimeField } from "./trip-rows.js";
import { openQueuedGearImagePreview, previewSelectedGearUploads, removeExistingGearPhoto, renderQueuedGearImage } from "./gear-core.js";
import { renderFlasherPreview, renderLurePreview, syncComboToRow, updateRiggingVisibility } from "./gear-pickers.js";
import { deleteFlasher, deleteLure, openComboDialog, openFlasherDialog, openFlasherInfoDialog, openLureDialog, openLureInfoDialog, openReelDialog, openRodDialog } from "./gear-dialogs.js";
import { openInventoryItemInfo, selectGearFilterSuggestion, setGearTab, sortInventoryTable } from "./gear-inventory.js";
import { renderLiveTrollingSpread } from "./trolling-spread.js";
import { closeTripReportPhotoLightbox, openTripReportPhotoLightbox, refreshReportTimeline, reportColumnPreferenceKey, reportColumns } from "./trip-report.js";
import { closeSummaryCatchDetail, closeSummaryCatchLocationMap, openSummaryCatchDetail, openTripSummary, refreshCatchMediaGallery, setSummaryCatchLocationScope, toggleSummaryCatchLocationMap } from "./trip-timeline.js";
import { openTripShareStudio } from "./trip-sharing.js";
import { openReportPersonCard } from "./person-card.js";
import { renderAdvancedStats } from "./stats.js";
import { updateCheaterDepth, updateLeadcoreEstimatedDepth, updatePresentationFields } from "./form-utils.js";
import { deleteSetupLineFromDraft, draftRecordForRow, handleGearDraftControlEvent, handleTripDraftControlEvent, removeDraftRecord } from "./draft-binding.js";
import { renderTripExperimentPicker, renderTripSetupExperiments } from "./experiment-trip.js";

import { closeGalleryLightbox, deleteGalleryItems, findGalleryItem, galleryCategoryLabels, gallerySelectionMode, galleryUi, openGalleryLightbox, renderGallery, selectGalleryRange, stepGalleryLightbox, toggleGallerySelection } from "./gallery.js";
import { openRiggingDialog, openStructureDialog } from "./app-control-events.js";
import { translate } from "./language.js";

function selectFishingSpot(spotId) {
  ui.activeFishingSpotId = spotId;
  els.fishingSpotList?.querySelectorAll("[data-fishing-spot-id]").forEach((card) => {
    const isActive = card.dataset.fishingSpotId === spotId;
    card.classList.toggle("is-selected", isActive);
    card.setAttribute("aria-current", String(isActive));
  });
  renderFishingSpotMap();
}

export function setup() {
  document.addEventListener("fishingconditionschange", (event) => {
    refreshCatchFishingConditions(event.target.closest?.(".catch-row"));
  });

  document.addEventListener("click", (event) => {
    const galleryQuickFilterButton = event.target.closest("[data-gallery-quick-filter]");
    if (galleryQuickFilterButton) {
      galleryUi.activeGalleryQuickFilter = galleryQuickFilterButton.dataset.galleryQuickFilter || "all";
      galleryUi.activeGalleryPage = 1;
      if (galleryCategoryLabels[galleryUi.activeGalleryQuickFilter]) {
        ui.activeGalleryCategory = galleryUi.activeGalleryQuickFilter;
        els.galleryCategoryFilter.value = ui.activeGalleryCategory;
        renderGallery();
      } else {
        ui.activeGalleryCategory = "all";
        els.galleryCategoryFilter.value = "all";
        renderGallery();
      }
    }
  
    const galleryOpen = event.target.closest("[data-gallery-open]");
    if (galleryOpen) {
      event.preventDefault();
      openGalleryLightbox(Number(galleryOpen.dataset.galleryOpen));
    }
  
    const galleryDelete = event.target.closest("[data-gallery-delete]");
    if (galleryDelete) {
      event.preventDefault();
      deleteGalleryItems([findGalleryItem(galleryDelete.dataset.galleryDelete)].filter(Boolean)).catch((error) => {
        console.error("Could not delete gallery media.", error);
        alert(error.message ? translate(error.message) : translate("Selected media could not be deleted."));
      });
    }
  
    if (event.target.closest("[data-gallery-lightbox-close]") || event.target.classList.contains("gallery-lightbox")) {
      closeGalleryLightbox();
    }
  
    if (event.target.closest("[data-gallery-lightbox-prev]")) stepGalleryLightbox(-1);
    if (event.target.closest("[data-gallery-lightbox-next]")) stepGalleryLightbox(1);
  
    const closeButton = event.target.closest("[data-close-dialog]");
    if (closeButton) {
      const dialog = closeButton.closest("dialog");
      if (dialog === els.tripDialog) closeTripDialog();
      else dialog.close();
    }
  
    const reportAction = event.target.closest("[data-report-action]");
    if (reportAction) {
      const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
      if (trip && reportAction.dataset.reportAction === "edit") openTripDialog(trip);
      if (trip && reportAction.dataset.reportAction === "share") openTripShareStudio(trip);
    }
  
    const reportFilter = event.target.closest("[data-report-filter]");
    if (reportFilter) {
      ui.activeReportTimelineFilter = reportFilter.dataset.reportFilter || "all";
      refreshReportTimeline();
    }
  
    const reportSort = event.target.closest("[data-report-sort]");
    if (reportSort) {
      const key = reportSort.dataset.reportSort;
      ui.activeReportTimelineSort = {
        key,
        direction: ui.activeReportTimelineSort.key === key && ui.activeReportTimelineSort.direction === "asc" ? "desc" : "asc"
      };
      refreshReportTimeline();
    }
  
    const reportPerson = event.target.closest("[data-report-person-id]");
    if (reportPerson) {
      openReportPersonCard(state, ui.activeSummaryTripId, reportPerson.dataset.reportPersonId);
      return;
    }

    const reportLureLink = event.target.closest("[data-report-lure-id]");
    if (reportLureLink) {
      event.stopPropagation();
      const lure = state.lures.find((item) => item.id === reportLureLink.dataset.reportLureId);
      if (lure) openLureInfoDialog(lure, "catch-table");
      return;
    }
  
    const reportFlasherLink = event.target.closest("[data-report-flasher-id]");
    if (reportFlasherLink) {
      event.stopPropagation();
      const flasher = state.flashers.find((item) => item.id === reportFlasherLink.dataset.reportFlasherId);
      if (flasher) openFlasherInfoDialog(flasher, "catch-table");
      return;
    }
  
    const catchDetailButton = event.target.closest("[data-summary-catch-index]");
    if (catchDetailButton) {
      openSummaryCatchDetail(Number(catchDetailButton.dataset.summaryCatchIndex), undefined, catchDetailButton.dataset.summaryCatchType);
    }
  
    const catchMapButton = event.target.closest("[data-show-catch-map]");
    if (catchMapButton) {
      event.preventDefault();
      event.stopPropagation();
      toggleSummaryCatchLocationMap(Number(catchMapButton.dataset.catchIndex));
      return;
    }
  
    const catchLocationScopeButton = event.target.closest("button[data-catch-location-scope]");
    if (catchLocationScopeButton) {
      event.preventDefault();
      event.stopPropagation();
      setSummaryCatchLocationScope(catchLocationScopeButton.dataset.catchLocationScope);
      return;
    }
  
    if (event.target.closest("[data-close-catch-map]") || event.target.classList.contains("catch-detail-location-popout")) {
      closeSummaryCatchLocationMap();
      return;
    }
  
    const catchLureLink = event.target.closest("[data-catch-lure-id]");
    if (catchLureLink) {
      event.stopPropagation();
      const lure = state.lures.find((item) => item.id === catchLureLink.dataset.catchLureId);
      if (lure) openLureInfoDialog(lure, "catch-detail");
    }
  
    const catchFlasherLink = event.target.closest("[data-catch-flasher-id]");
    if (catchFlasherLink) {
      event.stopPropagation();
      const flasher = state.flashers.find((item) => item.id === catchFlasherLink.dataset.catchFlasherId);
      if (flasher) openFlasherInfoDialog(flasher, "catch-detail");
    }
  
    const catchGalleryThumb = event.target.closest("[data-catch-gallery-thumb]");
    if (catchGalleryThumb) {
      const gallery = catchGalleryThumb.closest("[data-catch-media-gallery]");
      if (gallery) refreshCatchMediaGallery(gallery, Number(catchGalleryThumb.dataset.photoIndex));
    }

    const catchPhotoLightboxButton = event.target.closest("[data-catch-photo-lightbox]");
    if (catchPhotoLightboxButton) {
      const gallery = catchPhotoLightboxButton.closest("[data-catch-media-gallery]");
      const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
      const collection = gallery?.dataset.catchType === "lost" ? "lostFish" : "catches";
      const catchItem = trip?.[collection]?.[Number(gallery?.dataset.catchIndex)];
      const photo = catchItem?.photos?.[Number(gallery?.dataset.selectedIndex)];
      if (photo) openTripReportPhotoLightbox(photo, catchPhotoLightboxButton);
      return;
    }
  
    const catchGalleryOpen = event.target.closest("[data-catch-gallery-open]");
    if (catchGalleryOpen) {
      const gallery = catchGalleryOpen.closest("[data-catch-media-gallery]");
      if (gallery?.dataset.galleryContext === "summary") {
        openSummaryCatchDetail(Number(gallery.dataset.catchIndex), Number(catchGalleryOpen.dataset.openPhotoIndex || gallery.dataset.selectedIndex || 0), gallery.dataset.catchType);
      }
    }
  
    if (event.target.closest("[data-close-catch-detail]") || event.target.classList.contains("catch-detail-popout")) {
      closeSummaryCatchDetail();
    }
  
    const toggleRow = event.target.closest("[data-toggle-row]");
    if (toggleRow) {
      const row = toggleRow.closest(".catch-row, .gear-used-row");
      const collapsed = row.classList.toggle("collapsed");
      toggleRow.setAttribute("aria-expanded", String(!collapsed));
    }
  
    const statsViewButton = event.target.closest("[data-stats-view]");
    if (statsViewButton) {
      const card = statsViewButton.closest(".analytics-card");
      const toggle = statsViewButton.closest(".stats-view-toggle");
      const showChart = statsViewButton.dataset.statsView === "chart";
      card?.classList.toggle("show-chart", showChart);
      toggle?.querySelectorAll("button").forEach((button) => {
        button.classList.toggle("is-active", button === statsViewButton);
      });
    }
  
    const statsSortButton = event.target.closest("[data-stats-sort]");
    if (statsSortButton) {
      const table = statsSortButton.closest(".analytics-table");
      if (!table?.id) return;
      const index = Number(statsSortButton.dataset.statsSort);
      const current = activeStatsTableSort[table.id];
      activeStatsTableSort[table.id] = {
        index,
        direction: current?.index === index && current.direction === "desc" ? "asc" : "desc"
      };
      renderAdvancedStats();
    }
  
    const tripSortButton = event.target.closest("[data-trip-sort]");
    if (tripSortButton) {
      const key = tripSortButton.dataset.tripSort;
      ui.activeTripSort = {
        key,
        direction: ui.activeTripSort?.key === key && ui.activeTripSort.direction === "desc" ? "asc" : "desc"
      };
      renderTrips();
    }
  
    const viewButton = event.target.closest("[data-view-trip]");
    if (viewButton) {
      const trip = state.trips.find((item) => item.id === viewButton.dataset.viewTrip);
      if (trip) openTripSummary(trip);
    }
  
    const mapTripTarget = event.target.closest("[data-map-view-trip]");
    if (mapTripTarget && !event.target.closest("a, button")) {
      const trip = state.trips.find((item) => item.id === mapTripTarget.dataset.mapViewTrip);
      if (trip) openTripSummary(trip);
    }
  
    const duplicateCatch = event.target.closest(".duplicate-catch");
    if (duplicateCatch) {
      expandAndRevealTripRow(duplicateCatchRow(duplicateCatch.closest(".catch-row")));
      renderProbeTemperatureProfileChart(collectProbeTemperatureProfile());
      return;
    }
  
    const reportPhotoButton = event.target.closest("[data-report-photo-index]");
    if (reportPhotoButton) {
      const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
      const photo = trip?.notePhotos?.[Number(reportPhotoButton.dataset.reportPhotoIndex)];
      if (photo) openTripReportPhotoLightbox(photo, reportPhotoButton);
    }
  
    const catchPhotoButton = event.target.closest("[data-catch-photo-open]");
    if (catchPhotoButton) {
      const row = catchPhotoButton.closest(".catch-row");
      const photo = (row?.catchPhotos || []).find((item) => item.id === catchPhotoButton.dataset.catchPhotoOpen);
      if (photo) openTripReportPhotoLightbox(photo, catchPhotoButton);
      return;
    }
  
    if (event.target.closest("[data-close-report-photo]") || event.target.classList.contains("report-photo-lightbox")) {
      closeTripReportPhotoLightbox();
    }
  
    const removeCatch = event.target.closest(".remove-catch");
    if (removeCatch) {
      const catchRow = removeCatch.closest(".catch-row");
      const label = translate(catchRow?.classList.contains("lost-fish-row") ? "missed fish" : "catch");
      if (!window.confirm(`${translate("Remove this")} ${label}?`)) return;
      if (catchRow?.dataset.catchId) removeDraftRecord(catchRow.classList.contains("lost-fish-row") ? "lostFish" : "catches", catchRow.dataset.catchId);
      catchRow?.remove();
      updateAllRowSummaries();
      renderLiveTrollingSpread();
      renderProbeTemperatureProfileChart(collectProbeTemperatureProfile());
      markTripFormChanged();
    }
  
    const removeTripGear = event.target.closest(".remove-trip-gear");
    if (removeTripGear) {
      const row = removeTripGear.closest(".gear-used-row");
      if (!row?.dataset.gearId) return;
      if (isRunningTrip(ui.tripDraft)) {
        if (!window.confirm(translate("Delete this line from trip history? Existing fish records will be kept."))) return;
        deleteSetupLineFromDraft(row.dataset.gearId);
      } else {
        removeDraftRecord("gearUsed", row.dataset.gearId);
      }
      row?.remove();
      renderTripExperimentPicker();
      renderTripSetupExperiments();
      populateSetupLineSelects();
      updateAllRowSummaries();
      renderLiveTrollingSpread();
      markTripFormChanged();
    }
  
    const removePerson = event.target.closest(".remove-person");
    if (removePerson) {
      const personId = removePerson.closest(".person-row").dataset.personId;
      removeDraftRecord("people", personId);
      removePerson.closest(".person-row").remove();
      populatePersonSelects();
      updateAllRowSummaries();
      markTripFormChanged();
    }
  
    if (event.target.closest(".restore-predefined")) {
      restorePredefinedDefaults(event.target.closest(".predefined-field-group").dataset.predefinedKey);
      scheduleSettingsAutosave(options => savePredefinedFieldSettings({ ...options, rerender: false }), 0);
    }
    const addPredefinedOption = event.target.closest(".add-predefined-option");
    if (addPredefinedOption) {
      const group = addPredefinedOption.closest(".predefined-field-group");
      const groupKey = group?.dataset.predefinedKey || "";
      addPredefinedOptionDraft(groupKey);
      [...(els.predefinedFieldSettings?.querySelectorAll(".predefined-field-group") || [])]
        .find((item) => item.dataset.predefinedKey === groupKey)
        ?.querySelector(".predefined-option-row:last-child .predefined-option-label")?.focus();
    }
  
    const deletePredefinedEntries = event.target.closest(".predefined-delete-entries");
    if (deletePredefinedEntries) {
      const group = deletePredefinedEntries.closest(".predefined-field-group");
      if (handlePredefinedEntryDeleteClick(group)) {
        scheduleSettingsAutosave((options) => savePredefinedFieldSettings({ ...options, rerender: false }), 150);
      }
    }

    const cancelPredefinedDeletion = event.target.closest(".predefined-delete-cancel");
    if (cancelPredefinedDeletion) {
      cancelPredefinedEntryDeletion(cancelPredefinedDeletion.closest(".predefined-field-group"));
    }
  
    const metadataLockButton = event.target.closest("[data-metadata-lock]");
    if (metadataLockButton) {
      const row = metadataLockButton.closest(".catch-row");
      const field = metadataLockButton.dataset.metadataLock;
      if (row) {
        const locked = !isCatchMetadataLocked(row, field);
        setCatchMetadataLock(row, field, locked);
      }
      return;
    }
  
    const removeNotePhoto = event.target.closest(".remove-note-photo");
    if (removeNotePhoto) {
      const card = removeNotePhoto.closest("[data-note-photo]");
      ui.activeNotePhotos = ui.activeNotePhotos.filter((photo) => photo.id !== card.dataset.notePhoto);
      if (ui.tripDraft) ui.tripDraft.notePhotos = ui.activeNotePhotos.map((photo) => ({ ...photo }));
      renderNotePhotos();
      markTripFormChanged();
    }
  
    const removeCatchPhoto = event.target.closest(".remove-catch-photo");
    if (removeCatchPhoto) {
      const row = removeCatchPhoto.closest(".catch-row");
      const card = removeCatchPhoto.closest("[data-catch-photo]");
      const removedSelectedLocation = row.dataset.photoLocationId === card.dataset.catchPhoto;
      const removedHeroPhoto = row.dataset.heroPhotoId === card.dataset.catchPhoto;
      row.catchPhotos = (row.catchPhotos || []).filter((photo) => photo.id !== card.dataset.catchPhoto);
      if (removedSelectedLocation) row.dataset.photoLocationId = "";
      if (removedHeroPhoto) row.dataset.heroPhotoId = "";
      const draft = draftRecordForRow(row);
      if (draft) {
        draft.photos = (row.catchPhotos || []).map((photo) => ({ ...photo }));
        if (removedSelectedLocation) draft.photoLocationId = "";
        if (removedHeroPhoto) draft.heroPhotoId = "";
      }
      renderCatchPhotos(row);
      updateCatchLocationSummary(row);
      updateCatchFowFromLocation(row, { force: removedSelectedLocation });
      updateRowSummary(row);
      markTripFormChanged();
    }
  
    const removeGearPhoto = event.target.closest("[data-remove-gear-photo]");
    if (removeGearPhoto) {
      removeExistingGearPhoto(removeGearPhoto.dataset.gearPhotoType, removeGearPhoto.dataset.removeGearPhoto);
      return;
    }
  
    const tripQueueButton = event.target.closest("[data-use-photo-queue='trip-photos']");
    if (tripQueueButton) {
      openPhotoQueue({ type: "trip", category: "trip-photos" });
    }
  
    const lureQueueButton = event.target.closest("[data-use-photo-queue='lures']");
    if (lureQueueButton) {
      openPhotoQueue({ type: "lure", category: "lures" });
    }
  
    const flasherQueueButton = event.target.closest("[data-use-photo-queue='flashers']");
    if (flasherQueueButton) {
      openPhotoQueue({ type: "flasher", category: "flashers" });
    }
  
    const reelQueueButton = event.target.closest("[data-use-photo-queue='reels']");
    if (reelQueueButton) {
      openPhotoQueue({ type: "reel", category: "reels" });
    }
  
    const rodQueueButton = event.target.closest("[data-use-photo-queue='rods']");
    if (rodQueueButton) {
      openPhotoQueue({ type: "rod", category: "rods" });
    }
  
    const queuedGearImagePreview = event.target.closest("[data-open-queued-gear-preview]");
    if (queuedGearImagePreview) {
      openQueuedGearImagePreview(queuedGearImagePreview.dataset.openQueuedGearPreview);
    }
  
    const catchQueueButton = event.target.closest(".use-catch-photo-queue");
    if (catchQueueButton) {
      openPhotoQueue({
        type: "catch",
        category: "catch-photos",
        row: catchQueueButton.closest(".catch-row")
      });
    }
  
    const pickCatchLocationButton = event.target.closest(".pick-catch-location");
    if (pickCatchLocationButton) {
      openCatchLocationDialog(pickCatchLocationButton.closest(".catch-row"));
    }
  
    const deleteQueuedPhotoButton = event.target.closest("[data-delete-queued-photo]");
    if (deleteQueuedPhotoButton) {
      event.preventDefault();
      event.stopPropagation();
      deleteQueuedPhoto(deleteQueuedPhotoButton.dataset.deleteQueuedPhoto);
      return;
    }
  
    const selectQueuedPhoto = event.target.closest("[data-select-queued-photo]");
    if (selectQueuedPhoto) {
      claimQueuedPhoto(selectQueuedPhoto.dataset.selectQueuedPhoto);
    }
  
    const editTripButton = event.target.closest("[data-edit-trip]");
    if (editTripButton) {
      const trip = state.trips.find((item) => item.id === editTripButton.dataset.editTrip);
      if (trip) {
        openTripDialog(trip);
        const sectionId = editTripButton.dataset.tripSection;
        if (sectionId) {
          requestAnimationFrame(() => {
            const target = editTripButton.dataset.setupId
              ? document.querySelector(`.gear-used-row[data-gear-id="${CSS.escape(editTripButton.dataset.setupId)}"]`)
              : document.querySelector(`#${sectionId}`);
            target?.scrollIntoView({ block: "start" });
            if (target?.classList.contains("gear-used-row")) {
              target.classList.add("diagnostic-highlight");
              setTimeout(() => target.classList.remove("diagnostic-highlight"), 2600);
            }
          });
        }
      }
    }
  
    const editManagedLocation = event.target.closest("[data-edit-managed-location]");
    if (editManagedLocation) {
      event.preventDefault();
      event.stopPropagation();
      openLocationDialog("location", editManagedLocation.dataset.editManagedLocation);
    }
  
    const addManagedLaunch = event.target.closest("[data-add-managed-launch]");
    if (addManagedLaunch) {
      event.preventDefault();
      openLocationDialog("launch", addManagedLaunch.dataset.addManagedLaunch);
    }
  
    const deleteManagedLocationButton = event.target.closest("[data-delete-managed-location]");
    if (deleteManagedLocationButton) {
      event.preventDefault();
      event.stopPropagation();
      deleteManagedLocation(deleteManagedLocationButton.dataset.deleteManagedLocation)
        .catch((error) => alert(error.message ? translate(error.message) : translate("The waterbody could not be deleted.")));
    }
  
    const editManagedLaunch = event.target.closest("[data-edit-managed-launch]");
    if (editManagedLaunch) {
      event.preventDefault();
      event.stopPropagation();
      openLocationDialog("launch", editManagedLaunch.dataset.locationId, editManagedLaunch.dataset.editManagedLaunch);
    }
  
    const toggleFishingSpot = event.target.closest("[data-toggle-fishing-spot]");
    if (toggleFishingSpot) {
      event.preventDefault();
      const spotId = toggleFishingSpot.dataset.toggleFishingSpot;
      const card = toggleFishingSpot.closest("[data-fishing-spot-id]");
      const expanded = toggleFishingSpot.getAttribute("aria-expanded") === "true";
      const shouldExpand = !expanded;
      const expandedIds = Array.isArray(ui.expandedFishingSpotIds) ? ui.expandedFishingSpotIds : [];
      ui.expandedFishingSpotIds = shouldExpand
        ? [...new Set([...expandedIds, spotId])]
        : expandedIds.filter((id) => id !== spotId);
      card?.querySelector(".fishing-spot-editor")?.classList.toggle("hidden", !shouldExpand);
      toggleFishingSpot.setAttribute("aria-expanded", String(shouldExpand));
      selectFishingSpot(spotId);
      if (ui.editingFishingSpotId && ui.editingFishingSpotId !== spotId) {
        ui.editingFishingSpotId = "";
        els.fishingSpotList?.querySelectorAll("[data-delete-fishing-spot]").forEach((button) => button.classList.add("hidden"));
      }
      return;
    }

    const editFishingSpotPin = event.target.closest("[data-edit-fishing-spot-pin]");
    if (editFishingSpotPin) {
      event.preventDefault();
      event.stopPropagation();
      const spotId = editFishingSpotPin.dataset.editFishingSpotPin;
      selectFishingSpot(spotId);
      ui.editingFishingSpotId = ui.activeFishingSpotId;
      ui.expandedFishingSpotIds = [...new Set([...(ui.expandedFishingSpotIds || []), ui.activeFishingSpotId])];
      const card = editFishingSpotPin.closest("[data-fishing-spot-id]");
      card?.querySelector(".fishing-spot-editor")?.classList.remove("hidden");
      card?.querySelector("[data-toggle-fishing-spot]")?.setAttribute("aria-expanded", "true");
      card?.querySelector("[data-delete-fishing-spot]")?.classList.remove("hidden");
    }
  
    const deleteManagedLaunchButton = event.target.closest("[data-delete-managed-launch]");
    if (deleteManagedLaunchButton) {
      event.preventDefault();
      event.stopPropagation();
      deleteManagedLaunch(deleteManagedLaunchButton.dataset.locationId, deleteManagedLaunchButton.dataset.deleteManagedLaunch)
        .catch((error) => alert(error.message ? translate(error.message) : translate("The area could not be deleted.")));
    }
  
    const deleteFishingSpotButton = event.target.closest("[data-delete-fishing-spot]");
    if (deleteFishingSpotButton) {
      const spotId = deleteFishingSpotButton.dataset.deleteFishingSpot;
      const spot = state.spots.find((item) => item.id === spotId);
      const assignedFish = state.trips.flatMap((trip) => [...(trip.catches || []), ...(trip.lostFish || [])])
        .filter((fish) => fish.spotId === spotId);
      const automaticCount = assignedFish.filter((fish) => fish.spotAssignmentMode !== "manual").length;
      const manualCount = assignedFish.filter((fish) => fish.spotAssignmentMode === "manual").length;
      const impact = [
        translate("Catch and lost-fish records will be kept"),
        automaticCount ? `${automaticCount} ${translate(automaticCount === 1 ? "automatic assignment will be recalculated" : "automatic assignments will be recalculated")}` : "",
        manualCount ? `${manualCount} ${translate(manualCount === 1 ? "manual assignment will be cleared" : "manual assignments will be cleared")}` : ""
      ].filter(Boolean).join(". ");
      if (confirm(`${translate("Delete")} “${spot?.name || translate("this spot")}”? ${impact}.`)) {
        const next = collectFishingSpotSettings().filter((item) => item.id !== spotId);
        ui.activeFishingSpotId = "";
        ui.editingFishingSpotId = "";
        ui.expandedFishingSpotIds = (ui.expandedFishingSpotIds || []).filter((id) => id !== spotId);
        if (ui.fishingSpotNameEditId === spotId) ui.fishingSpotNameEditId = "";
        saveFishingSpots(next);
      }
    }
  
    const editFishingSpotName = event.target.closest("[data-edit-fishing-spot-name]");
    if (editFishingSpotName) {
      ui.activeFishingSpotId = editFishingSpotName.dataset.editFishingSpotName;
      ui.editingFishingSpotId = ui.activeFishingSpotId;
      ui.fishingSpotNameEditId = ui.activeFishingSpotId;
      renderFishingSpotSettings();
      const input = els.fishingSpotList?.querySelector(`[data-fishing-spot-id="${CSS.escape(ui.fishingSpotNameEditId)}"] .fishing-spot-name`);
      input?.focus();
      input?.select();
    }
  
    const fishingSpotCard = event.target.closest("[data-fishing-spot-id]");
    if (fishingSpotCard && !event.target.closest("[data-edit-fishing-spot-name], .fishing-spot-editor, button, input, select, textarea")) {
      const spotId = fishingSpotCard.dataset.fishingSpotId;
      selectFishingSpot(spotId);
      if (ui.editingFishingSpotId !== spotId) {
        ui.editingFishingSpotId = "";
        els.fishingSpotList?.querySelectorAll("[data-delete-fishing-spot]").forEach((button) => button.classList.add("hidden"));
      }
    }
  
    const addRiggingButton = event.target.closest(".add-rigging-inline");
    if (addRiggingButton) {
      const row = addRiggingButton.closest(".catch-row, .gear-used-row");
      const select = row?.querySelector(".catch-rigging, .trip-gear-rigging");
      if (select) openRiggingDialog(select);
      return;
    }

    const newLureButton = event.target.closest(".add-lure-inline");
    if (newLureButton) {
      const row = newLureButton.closest(".catch-row, .gear-used-row");
      openLureDialog(null, row.dataset.rowId, newLureButton.dataset.lureTarget || "");
    }
  
    const newFlasherButton = event.target.closest(".add-flasher-inline");
    if (newFlasherButton) {
      const row = newFlasherButton.closest(".catch-row, .gear-used-row");
      openFlasherDialog(null, row.dataset.rowId);
    }
  
    const gearTabButton = event.target.closest("[data-gear-tab]");
    if (gearTabButton) {
      setGearTab(gearTabButton.dataset.gearTab);
    }
  
    const inventorySortButton = event.target.closest("[data-inventory-sort-table]");
    if (inventorySortButton) {
      sortInventoryTable(inventorySortButton.dataset.inventorySortTable, inventorySortButton.dataset.inventorySortIndex);
    }
  
    const gearFilterSuggestion = event.target.closest("[data-gear-filter-suggestion]");
    if (gearFilterSuggestion) {
      selectGearFilterSuggestion(gearFilterSuggestion.dataset.gearFilterSuggestion);
    }
  
    const editReelButton = event.target.closest("[data-edit-reel]");
    if (editReelButton) {
      const reel = state.reels.find((item) => item.id === editReelButton.dataset.editReel);
      if (reel) openReelDialog(reel);
    }
  
    const duplicateReelButton = event.target.closest("[data-duplicate-reel]");
    if (duplicateReelButton) {
      const reel = state.reels.find((item) => item.id === duplicateReelButton.dataset.duplicateReel);
      if (reel) openReelDialog(reel, { duplicate: true });
    }
  
    const editRodButton = event.target.closest("[data-edit-rod]");
    if (editRodButton) {
      const rod = state.rods.find((item) => item.id === editRodButton.dataset.editRod);
      if (rod) openRodDialog(rod);
    }
  
    const duplicateRodButton = event.target.closest("[data-duplicate-rod]");
    if (duplicateRodButton) {
      const rod = state.rods.find((item) => item.id === duplicateRodButton.dataset.duplicateRod);
      if (rod) openRodDialog(rod, { duplicate: true });
    }
  
    const editComboButton = event.target.closest("[data-edit-combo]");
    if (editComboButton) {
      const combo = state.rodReelCombos.find((item) => item.id === editComboButton.dataset.editCombo);
      if (combo) openComboDialog(combo);
    }
  
    const editLureButton = event.target.closest("[data-edit-lure]");
    if (editLureButton) {
      const lure = state.lures.find((item) => item.id === editLureButton.dataset.editLure);
      if (lure) openLureDialog(lure);
    }
  
    const inventoryLurePreviewButton = event.target.closest("[data-inventory-lure-id]");
    if (inventoryLurePreviewButton) {
      const lure = state.lures.find((item) => item.id === inventoryLurePreviewButton.dataset.inventoryLureId);
      if (lure) openLureInfoDialog(lure, "inventory");
    }
  
    const inventoryRow = event.target.closest("tr[data-inventory-type]");
    if (inventoryRow && !event.target.closest("button, a, input, select, textarea, label")) {
      openInventoryItemInfo(inventoryRow.dataset.inventoryType, inventoryRow.dataset.inventoryId);
    }
  
    const spreadLureButton = event.target.closest("[data-spread-lure-id]");
    if (spreadLureButton) {
      const lure = state.lures.find((item) => item.id === spreadLureButton.dataset.spreadLureId);
      if (lure) openLureInfoDialog(lure, "spread-preview");
    }
  
    const spreadFlasherButton = event.target.closest("[data-spread-flasher-id]");
    if (spreadFlasherButton) {
      const flasher = state.flashers.find((item) => item.id === spreadFlasherButton.dataset.spreadFlasherId);
      if (flasher) openFlasherInfoDialog(flasher, "spread-preview");
    }
  
    const previewLureButton = event.target.closest("[data-preview-lure-id]");
    if (previewLureButton) {
      const lure = state.lures.find((item) => item.id === previewLureButton.dataset.previewLureId);
      if (lure) openLureInfoDialog(lure, previewLureButton.closest("[data-row-id]")?.dataset.rowId || "");
    }
  
    const previewFlasherButton = event.target.closest("[data-preview-flasher-id]");
    if (previewFlasherButton) {
      const flasher = state.flashers.find((item) => item.id === previewFlasherButton.dataset.previewFlasherId);
      if (flasher) openFlasherInfoDialog(flasher, previewFlasherButton.closest("[data-row-id]")?.dataset.rowId || "");
    }
  
    const editFlasherButton = event.target.closest("[data-edit-flasher]");
    if (editFlasherButton) {
      const flasher = state.flashers.find((item) => item.id === editFlasherButton.dataset.editFlasher);
      if (flasher) openFlasherDialog(flasher);
    }
  
    const deleteLureButton = event.target.closest("[data-delete-lure]");
    if (deleteLureButton) {
      setValue("editingLureId", deleteLureButton.dataset.deleteLure);
      deleteLure();
    }
  
    const deleteFlasherButton = event.target.closest("[data-delete-flasher]");
    if (deleteFlasherButton) {
      setValue("editingFlasherId", deleteFlasherButton.dataset.deleteFlasher);
      deleteFlasher();
    }
  });

  document.addEventListener("change", (event) => {
    handleTripDraftControlEvent(event);
    handleGearDraftControlEvent(event);
    if (event.target.matches("#tripDate, #tripDateValue, #tripLocation, #tripLaunch, #targetSpecies, #method")) {
      syncLastTripSetupImportButton();
    }
    const columnToggle = event.target.closest?.("[data-report-column]");
    if (!columnToggle) return;
    const columns = reportColumns();
    if (columnToggle.checked) columns.add(columnToggle.dataset.reportColumn);
    else columns.delete(columnToggle.dataset.reportColumn);
    try {
      localStorage.setItem(reportColumnPreferenceKey, JSON.stringify([...columns]));
    } catch {
      // Column preferences remain available for this session when storage is unavailable.
    }
    refreshReportTimeline();
  });

  document.addEventListener("change", (event) => {
    const chartMetricSelect = event.target.closest("[data-stats-chart-metric]");
    if (chartMetricSelect) {
      const tableId = chartMetricSelect.dataset.statsChartMetric;
      const metricIndex = Number(chartMetricSelect.value);
      if (tableId && Number.isInteger(metricIndex)) {
        activeStatsChartMetric[tableId] = metricIndex;
        renderAdvancedStats();
      }
      return;
    }
    const gallerySelect = event.target.closest("[data-gallery-select]");
    if (gallerySelect) {
      toggleGallerySelection(gallerySelect.dataset.gallerySelect, gallerySelect.checked);
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.shiftKey || !gallerySelectionMode) return;
    const selectControl = event.target.closest?.(".gallery-select-control");
    const gallerySelect = selectControl?.querySelector("[data-gallery-select]");
    if (!gallerySelect) return;
    event.preventDefault();
    event.stopPropagation();
    gallerySelect.checked = true;
    selectGalleryRange(gallerySelect.dataset.gallerySelect);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && document.querySelector(".report-photo-lightbox")) {
      event.preventDefault();
      closeTripReportPhotoLightbox();
      return;
    }
    if (!document.querySelector(".gallery-lightbox")) return;
    if (event.key === "Escape") closeGalleryLightbox();
    if (event.key === "ArrowLeft") stepGalleryLightbox(-1);
    if (event.key === "ArrowRight") stepGalleryLightbox(1);
  });

  document.addEventListener("change", (event) => {
    handleTripDraftControlEvent(event);
    handleGearDraftControlEvent(event);
    if (event.target.matches(".catch-structure") && event.target.value === "__new__") {
      openStructureDialog(event.target);
      return;
    }
  
    if (event.target.matches(".catch-photo-hero-choice input")) {
      const row = event.target.closest(".catch-row");
      if (row) {
        row.dataset.heroPhotoId = event.target.value;
        const draft = draftRecordForRow(row);
        if (draft) draft.heroPhotoId = event.target.value;
        renderCatchPhotos(row);
        updateRowSummary(row);
      }
      return;
    }
  
    if (event.target.matches(".catch-photo-gps-choice input")) {
      const row = event.target.closest(".catch-row");
      if (row) {
        row.dataset.photoLocationId = event.target.value;
        const draft = draftRecordForRow(row);
        if (draft) draft.photoLocationId = event.target.value;
        const selectedPhoto = catchPhotoById(row, event.target.value);
        if (selectedPhoto) {
          applyPhotoCaptureTimeToCatch(row, [selectedPhoto]);
          applyPhotoLocationToCatch(row, selectedPhoto);
        }
        updateCatchLocationSummary(row);
        updateCatchFowFromLocation(row, { force: true });
        updateRowSummary(row);
        renderCatchPhotos(row);
      }
      return;
    }
    if (event.target.matches(".catch-photo-input")) {
      addCatchPhotos(event).finally(() => refreshCatchFishingConditions(event.target.closest(".catch-row")));
      return;
    }
    if (event.target.matches("#lureImage")) {
      ui.pendingLureImage = null;
      renderQueuedGearImage("lure");
      previewSelectedGearUploads("lure", event.target);
    }
    if (event.target.matches("#flasherImage")) {
      ui.pendingFlasherImage = null;
      renderQueuedGearImage("flasher");
      previewSelectedGearUploads("flasher", event.target);
    }
    if (event.target.matches("#reelImage")) {
      ui.pendingReelImage = null;
      renderQueuedGearImage("reel");
      previewSelectedGearUploads("reel", event.target);
    }
    if (event.target.matches("#rodImage")) {
      ui.pendingRodImage = null;
      renderQueuedGearImage("rod");
      previewSelectedGearUploads("rod", event.target);
    }
    if (event.target.matches("#launchTime, #linesPulledTime")) {
      syncTripTimesToBlankRows();
      scheduleTripWeatherPreview(true);
      if (event.target.matches("#launchTime")) refreshTripEnvironmentalConditions();
    }
    if (event.target.matches("#tripDate, #tripDateValue, #tripLocation, #tripLaunch")) {
      if (event.target.matches("#tripLocation")) populateLaunchSelect("");
      updateLocationControls();
      refreshTripEnvironmentalConditions();
      refreshTripWaterConditions();
      scheduleTripWeatherPreview(true);
    }
    if (event.target.matches("#method")) refreshTripEnvironmentalConditions();
    if (event.target.matches("#waveHeight")) {
      scheduleTripWeatherPreview(true);
    }
    if (event.target.closest("#tripForm")) {
      clearTripFormMessage();
      markTripFormChanged();
    }
    if (event.target.matches(".catch-lure, .trip-gear-lure, .trip-gear-cheater-lure")) {
      const row = event.target.closest(".catch-row, .gear-used-row");
      if (!event.target.matches(".trip-gear-cheater-lure")) applyDriftingBeadRiggingDefault(row);
      updateRiggingVisibility(row);
      renderLurePreview(row);
    }
    if (event.target.matches(".catch-rod")) {
      syncDirectCatchRodToLure(event.target.closest(".catch-row"));
    }
    if (event.target.matches(".catch-flasher, .trip-gear-flasher")) {
      renderFlasherPreview(event.target.closest(".catch-row, .gear-used-row"));
    }
    if (event.target.matches(".trip-gear-combo")) {
      syncComboToRow(event.target.closest(".gear-used-row"));
      populateSetupLineSelects();
      populateCatchRodSelects();
    }
    if (event.target.matches(".catch-rigging, .trip-gear-rigging")) {
      updateRiggingVisibility(event.target.closest(".catch-row, .gear-used-row"));
    }
    if (event.target.matches(".catch-setup-line")) {
      syncCatchMethodToSetupLine(event.target.closest(".catch-row"), true);
    }
    if (event.target.matches(".catch-time-unknown")) {
      updateUnknownTimeField(event.target.closest(".catch-row"));
    }
    if (event.target.matches(".catch-time") && event.target.value) {
      const row = event.target.closest(".catch-row");
      const unknown = row.querySelector(".catch-time-unknown");
      if (unknown.checked) {
        unknown.checked = false;
        unknown.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    if (event.target.matches(".catch-time, .catch-time-unknown")) {
      populateSetupLineSelects();
      refreshCatchFishingConditions(event.target.closest(".catch-row"));
    }
    if (event.target.matches(".catch-details-unknown")) {
      updateCatchDetailsUnknown(event.target.closest(".catch-row"), { clear: event.target.checked });
      refreshCatchFishingConditions(event.target.closest(".catch-row"));
    }
    if (event.target.matches(".catch-presentation, .trip-gear-cheater, .trip-gear-leadcore")) {
      updatePresentationFields(event.target.closest(".catch-row, .gear-used-row"));
      document.querySelectorAll(".catch-row").forEach(updatePresentationFields);
      document.querySelectorAll(".catch-row.details-unknown").forEach(updateCatchDetailsUnknown);
    }
    if (event.target.matches(".trip-gear-side, .catch-presentation")) {
      sortTrollingSetupRows();
      document.querySelectorAll(".catch-row, .gear-used-row").forEach(updateRowSummary);
    }
    if (event.target.matches(".trip-gear-lure, .trip-gear-flasher, .trip-gear-combo, .trip-gear-rod, .trip-gear-reel, .trip-gear-side, .trip-gear-start-time, .trip-gear-end-time, .trip-gear-duration-hours, .catch-presentation, .trip-gear-line-label, .trip-gear-distance-behind, .trip-gear-dipsey-diver-color, .trip-gear-cheater, .trip-gear-cheater-lure, .trip-gear-leadcore")) {
      populateSetupLineSelects();
      populateCatchRodSelects();
    }
    if (event.target.matches(".trip-gear-rigging, .gear-used-row [data-rigging-field]")) {
      const setupRow = event.target.closest(".gear-used-row");
      document.querySelectorAll(".catch-row").forEach((row) => {
        if (row.querySelector(".catch-rod")?.value !== setupRow?.dataset.gearId) return;
        syncCatchRiggingFromSetupLine(row, false, event.target.matches(".trip-gear-rigging"));
        renderLurePreview(row);
        updateRowSummary(row);
      });
    }
    if (event.target.matches(".trip-gear-leader-strength")) {
      populateSetupLineSelects();
      populateCatchRodSelects();
    }
    const row = event.target.closest(".catch-row, .gear-used-row");
    if (row) { refreshBeadRigEditor(row); updateRowSummary(row); }
    if (event.target.closest("#tripForm")) {
      renderLiveTrollingSpread();
      renderProbeTemperatureProfileChart(collectProbeTemperatureProfile());
    }
  });

  document.addEventListener("input", (event) => {
    handleTripDraftControlEvent(event);
    handleGearDraftControlEvent(event);
    if (event.target.matches("#tripDate, #tripDateValue, #tripLocation, #tripLaunch, #targetSpecies, #method")) {
      syncLastTripSetupImportButton();
    }
    if (event.target.matches(".note-photo-caption")) {
      const card = event.target.closest("[data-note-photo]");
      const photo = ui.tripDraft?.notePhotos?.find((item) => item.id === card?.dataset.notePhoto);
      if (photo) photo.caption = event.target.value.trim();
    }
    if (event.target.matches("#probeTemperatureGrid [data-probe-depth-feet]")) {
      event.target.dataset.probeTemperatureDirty = "true";
    }
    if (event.target.matches("#launchTime, #linesPulledTime")) {
      syncTripTimesToBlankRows();
      scheduleTripWeatherPreview(true);
    }
    if (event.target.matches("#tripDate, #tripLocation, #tripLaunch")) {
      updateLocationControls();
      refreshTripWaterConditions();
      scheduleTripWeatherPreview(true);
    }
    if (event.target.matches("#locationLatitude, #locationLongitude")) {
      const coordinates = locationFormCoordinates();
      if (coordinates) setLocationFormCoordinates(coordinates);
    }
    if (event.target.closest("#tripForm")) {
      clearTripFormMessage();
      markTripFormChanged();
    }
    if (event.target.matches(".trip-gear-line-label, .trip-gear-start-time, .trip-gear-end-time, .trip-gear-duration-hours")) {
      populateSetupLineSelects();
    }
    if (event.target.matches(".catch-ball-depth")) {
      updateCheaterDepth(event.target.closest(".catch-row"));
    }
    if (event.target.matches(".catch-leadcore-colors")) {
      updateLeadcoreEstimatedDepth(event.target.closest(".catch-row"));
    }
    const row = event.target.closest(".catch-row, .gear-used-row");
    if (row) { refreshBeadRigEditor(row); updateRowSummary(row); }
    if (event.target.closest("#tripForm")) {
      renderLiveTrollingSpread();
      renderProbeTemperatureProfileChart(collectProbeTemperatureProfile());
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.target.closest?.("#reportPersonDialog")) return;
    if (event.key === "Escape" && event.target.closest?.("#tripSummaryDialog") && document.querySelector("#catchDetailPopout")) {
      event.preventDefault();
      if (document.querySelector("#catchDetailLocationPopout")) closeSummaryCatchLocationMap();
      else closeSummaryCatchDetail();
      return;
    }
    const queuedPhotoCard = event.target.closest?.(".photo-queue-card[data-select-queued-photo]");
    if (queuedPhotoCard && ["Enter", " "].includes(event.key)) {
      event.preventDefault();
      claimQueuedPhoto(queuedPhotoCard.dataset.selectQueuedPhoto);
      return;
    }
    const mapTripTarget = event.target.closest?.("[data-map-view-trip]");
    if (mapTripTarget && !event.target.closest("a, button") && ["Enter", " "].includes(event.key)) {
      event.preventDefault();
      const trip = state.trips.find((item) => item.id === mapTripTarget.dataset.mapViewTrip);
      if (trip) openTripSummary(trip);
      return;
    }
    const probeCatchMarker = event.target.closest?.(".probe-catch-depth-marker[data-summary-catch-index]");
    if (probeCatchMarker && ["Enter", " "].includes(event.key)) {
      event.preventDefault();
      openSummaryCatchDetail(Number(probeCatchMarker.dataset.summaryCatchIndex), undefined, probeCatchMarker.dataset.summaryCatchType);
      return;
    }
    const catchDetailCard = event.target.closest?.(".timeline-catch-card[data-summary-catch-index]");
    if (!catchDetailCard || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    openSummaryCatchDetail(Number(catchDetailCard.dataset.summaryCatchIndex), undefined, catchDetailCard.dataset.summaryCatchType);
  });

  document.addEventListener("click", (event) => {
    const chooseProbeProfileLocationButton = event.target.closest("[data-choose-probe-profile-location]");
    if (chooseProbeProfileLocationButton) {
      openProbeProfileLocationDialog();
      return;
    }
    const clearProbeProfileLocationButton = event.target.closest("[data-clear-probe-profile-location]");
    if (clearProbeProfileLocationButton) {
      clearProbeProfileLocation();
      return;
    }
    if (event.target.closest("#saveProbeProfileLocationButton")) {
      saveProbeProfileLocation();
      return;
    }
    const importNoaaProbeProfileButton = event.target.closest("[data-import-noaa-probe-profile]");
    if (importNoaaProbeProfileButton) {
      importNoaaProbeTemperatureProfile(importNoaaProbeProfileButton);
      return;
    }
    const addProbeDepthButton = event.target.closest("[data-add-probe-depth]");
    if (addProbeDepthButton) {
      addProbeProfileDepth();
      return;
    }
    const clearProbeProfileButton = event.target.closest("[data-clear-probe-profile]");
    if (clearProbeProfileButton) {
      const inputs = [...document.querySelectorAll("#probeTemperatureGrid [data-probe-depth-feet]")];
      if (inputs.some((input) => input.value.trim()) && confirm(translate("Clear all probe temperature readings?"))) {
        inputs.forEach((input) => { input.value = ""; });
        if (ui.tripDraft) ui.tripDraft.probeTemperatureProfile = [];
        renderProbeTemperatureProfileChart([]);
        markTripFormChanged();
        clearTripFormMessage();
        setProbeProfileImportStatus("");
      }
      return;
    }
    const tab = event.target.closest("#tripDialog .trip-section-nav a");
    if (tab) {
      document.querySelectorAll("#tripDialog .trip-section-nav a").forEach((item) => {
        item.classList.toggle("is-active", item === tab);
      });
    }
    if (event.target.closest("#tripForm") && !event.target.closest("[data-close-dialog]")) {
      queueMicrotask(() => {
        if (isTripFormDirty()) ui.tripFormUserChanged = true;
        syncTripFormChrome();
      });
    }
  });
}
