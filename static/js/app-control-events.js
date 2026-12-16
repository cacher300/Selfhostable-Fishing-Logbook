import { createId } from "./app-defaults.js";
import { activePersonalBestsFilters, activeStatsFilters, returnToTripDialog, saveMapNoaaChartsPreference, state, ui } from "./app-state.js";
import { addListValue, updateLogbook } from "./actions.js";
import { els } from "./app-elements.js";
import { canonicalMediaRef, finishMediaEditSession } from "./app-media.js";
import { autofillWaterbodyTypeFromName, clearActiveCatchLocation, deleteActiveLocationFromDialog, handleLocationManagerDragEnd, handleLocationManagerDragOver, handleLocationManagerDragStart, handleLocationManagerDrop, openLocationDialog, renderLocationManager, saveCatchLocationFromPicker, saveLocationPin } from "./locations.js";
import { markTripWaterClarityManual, markTripWaterTemperatureManual, resyncTripWeather } from "./location-weather.js";
import { exportArchive, importArchive, importArchiveFromUrl, scheduleSettingsAutosave, setSettingsSaveStatus, settingsUi } from "./settings-core.js";
import { bindLogbookFieldSettings } from "./logbook-field-settings.js";
import { addTrollingSpread, addTrollingSpreadRowToCard, cancelTrollingSpreadDraft, changeTrollingDisplay, deleteTrollingSpread, editTrollingSpread, filterSettingsMenu, finishTrollingSpreadEdit, refreshTrollingSpreadCardPreview, saveDefaultHomeLake, saveDefaultPeople, saveDefaultTrollingSpreadId, saveFishHawkPreference, saveSpeciesMapColors, saveThemePreference, saveTimeFormatPreference, saveUnitSettings, scheduleTrollingSpreadAutosave, setSettingsTab, setTrollingSpreadSettingsMessage, syncSpeciesMapColorPreview, syncTrollingSpreadRowFields } from "./settings.js";
import { openSavedSetupPicker, saveDefaultSavedSetupId, scheduleSavedSetupAutosave } from "./saved-setups.js";
import { cancelChopRangeEditing, filterPredefinedFieldSettings, savePredefinedFieldSettings, syncPredefinedDeleteControls, syncPredefinedFieldSummary, toggleChopRangeEditing } from "./settings-fields.js";
import { collectFishingSpotSettings, fishingSpotDefaultCoordinates, fishingSpotRadiusMeters, fishingSpotRadiusText, nextFishingSpotName, saveFishingSpots, updateFishingSpotRadiusControl, updateFishingSpotSummary } from "./settings-locations.js";
import { renderTrips, tripSortFromSelect } from "./dashboard.js";
import { addNotePhotos, addPhotosToQueue, openPhotoQueue, restoreDialogAfterPhotoQueue, uploadImageFile } from "./photos.js";
import { addPersonRow, closeTripDialog, focusTripValidationField, getValue, isTripFormDirty, isTripSaveInProgress, markTripFormChanged, openTripDialog, setPersonPhotoForRow, syncTripContinuationGate, updateTripRatingLabel } from "./trip-editor.js";
import { findDraftRecord, populateRiggingFields, updateTripRow } from "./draft-binding.js";
import { addCatchRow, addLostFishRow, addTripGearRow, expandAndRevealTripRow, importLastTrollingSpread, importLastTripSetup, populateRiggingSelect, syncCatchRiggingFromSetupLine, updateRowSummary } from "./trip-rows.js";
import { editRiggingOption, riggingLabel, riggingNames, riggingVisible } from "./logbook-customization.js";
import { riggingSelectionPatch } from "./rigging-detail-fields.js";
import { deleteActiveTrip, saveTrip, saveTripAsDraft } from "./trip-save.js";
import { autofillCatchesFromPhotoQueue } from "./photo-queue-autofill.js";
import { renderLurePreview, restoreTripDialogAfterInlineGear } from "./gear-pickers.js";
import { deleteCombo, deleteFlasher, deleteLure, deleteReel, deleteRod, openComboDialog, openFlasherDialog, openLureDialog, openReelDialog, openRodDialog, saveCombo, saveFlasher, saveLure, saveReel, saveRod, updateFlyGearVisibility, updateLureFields, updateMonoBackingVisibility } from "./gear-dialogs.js";
import { clearGearFilter, closeGearFilterSuggestions, openGearFilterSuggestions, updateGearFilter, updateGearLureTypeFilter, updateGearLureSubtypeFilter } from "./gear-inventory.js";
import { renderFishMap, renderTripSummaryMap, saveMapBathymetryPreference, syncMapPageBathymetryOverlay, syncMapPageChartOverlay } from "./maps.js";
import { openTripShareStudio } from "./trip-sharing.js";
import { renderAdvancedStats } from "./stats.js";
import { reportForMethod } from "./stats-workbench-model.js";
import { renderPersonalBests } from "./personal-bests.js";
import { populateStructureSelect } from "./form-utils.js";
import { translate } from "./language.js";

import { deleteGalleryItems, downloadGalleryItems, gallerySelectionMode, galleryUi, renderGallery, selectedGalleryPayload, setGalleryPage, setGallerySelectionMode, syncGallerySearchSort, toggleGalleryOrphanScan } from "./gallery.js";
import { bindChecklistEvents } from "./checklists.js";
import { openTrollingSpreadPicker } from "./trolling-spread-picker.js";
import { openPersonPhotoPicker } from "./person-photo-picker.js";
import { navigate, replaceStatsSearch } from "./router.js";
import { handleGearDraftControlEvent, handleSettingsDraftControlEvent, handleTripDraftControlEvent, reindexSetupRows } from "./draft-binding.js";

let activeListOption = null;

function closeDialogOnBackdropClick(dialog) {
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    const clickedOutside = event.clientX < bounds.left
      || event.clientX > bounds.right
      || event.clientY < bounds.top
      || event.clientY > bounds.bottom;
    if (clickedOutside) dialog.close();
  });
}

export function setStructureFormMessage(message = "") {
  if (!els.structureFormMessage) return;
  els.structureFormMessage.textContent = translate(message);
  els.structureFormMessage.classList.toggle("hidden", !message);
}

function setListOptionDialogCopy(key) {
  const isRigging = key === "riggings";
  els.structureDialog.querySelector(".dialog-header h2").textContent = translate(isRigging ? "Add rigging" : "Add structure");
  els.structureDialog.querySelector(".dialog-supporting-text").textContent = isRigging
    ? translate("Create a reusable rigging option for catches and gear setups.")
    : translate("Create a reusable label for this catch.");
  els.structureDialog.querySelector('label[for="structureName"]').textContent = translate(isRigging ? "Rigging name" : "Structure name");
  els.structureNameInput.placeholder = translate(isRigging ? "e.g. Jika" : "e.g. Drop-off");
  els.structureDialog.querySelector("#structureNameHint").textContent = isRigging
    ? translate("This rigging will be available in future catch and gear setup forms.")
    : translate("This option will be available in future catch forms.");
  els.structureDialog.querySelector('button[type="submit"]').textContent = translate(isRigging ? "Add rigging" : "Add structure");
}

function openListOptionDialog(select, key) {
  activeListOption = { select, key };
  els.structureNameInput.value = "";
  setStructureFormMessage();
  setListOptionDialogCopy(key);
  els.structureDialog.showModal();
  requestAnimationFrame(() => els.structureNameInput.focus());
}

export function openStructureDialog(select) {
  openListOptionDialog(select, "structureOptions");
}

export function openRiggingDialog(select) {
  openListOptionDialog(select, "riggings");
}

export function resetListOptionDialog() {
  if (activeListOption?.key === "structureOptions" && activeListOption.select?.value === "__new__") {
    activeListOption.select.value = "";
    populateStructureSelect(activeListOption.select, "");
  }
  activeListOption = null;
  els.structureForm.reset();
  setStructureFormMessage();
  setListOptionDialogCopy("structureOptions");
}

export async function saveListOption(event) {
  event.preventDefault();
  const value = String(els.structureNameInput.value || "").trim();
  if (!value) {
    setStructureFormMessage(activeListOption?.key === "riggings" ? "Enter a rigging name to continue." : "Enter a structure name to continue.");
    els.structureNameInput.focus();
    return;
  }

  if (!activeListOption) return;
  const { select, key } = activeListOption;
  const existing = key === "riggings"
    ? riggingNames(state).find(item => riggingVisible(state.settings, item) && riggingLabel(state.settings, item).toLowerCase() === value.toLowerCase())
    : state[key].find(item => item.trim().toLowerCase() === value.toLowerCase());
  const savedValue = existing || value;
  const label = key === "riggings" ? "rigging" : "structure";
  try {
    if (key === "riggings") {
      if (!existing) await updateLogbook(draft => editRiggingOption(draft, "", value));
    } else await addListValue(key, savedValue);
  } catch (error) {
    console.error(`Could not save ${label} option.`, error);
    setStructureFormMessage(error.message || (key === "riggings" ? "Could not save this rigging option." : "Could not save this structure option."));
    return;
  }

  if (key === "structureOptions") {
    // Refresh every structure selector while preserving selections in other rows.
    document.querySelectorAll(".catch-structure").forEach((structureSelect) => {
      populateStructureSelect(structureSelect, structureSelect === select ? savedValue : structureSelect.value);
    });
  } else if (key === "riggings") {
    document.querySelectorAll(".catch-rigging, .trip-gear-rigging").forEach((riggingSelect) => {
      const selectedValue = riggingSelect === select ? savedValue : riggingSelect.value;
      populateRiggingSelect(riggingSelect, selectedValue);
    });
    const row = select?.closest(".catch-row, .gear-used-row");
    if (row) {
      const collection = row.getAttribute("data-draft-collection");
      const rowId = row.getAttribute("data-catch-id") || row.getAttribute("data-gear-id") || row.getAttribute("data-row-id");
      if (collection && rowId) {
        const record = findDraftRecord(collection, rowId) || {};
        const patch = riggingSelectionPatch(savedValue, record, state.settings);
        updateTripRow(collection, rowId, patch);
        populateRiggingFields(row, { ...record, ...patch });
      }
      renderLurePreview(row);
      updateRowSummary(row);
      if (row.classList.contains("gear-used-row")) {
        const gearId = row.getAttribute("data-gear-id") || rowId;
        document.querySelectorAll(".catch-row").forEach((catchRow) => {
          if (catchRow.querySelector(".catch-rod")?.value !== gearId) return;
          syncCatchRiggingFromSetupLine(catchRow, false, true);
          renderLurePreview(catchRow);
          updateRowSummary(catchRow);
        });
      }
      markTripFormChanged();
    }
  }
  activeListOption = null;
  els.structureDialog.close();
}

export function syncStatsUrl() {
  const params = new URLSearchParams();
  if (ui.statsExpeditionId) params.set("expedition", ui.statsExpeditionId);
  if (ui.activeStatsDateRange !== "all") params.set("range", ui.activeStatsDateRange);
  if (ui.activeStatsDateRange === "custom") {
    if (ui.statsDateFrom) params.set("from", ui.statsDateFrom);
    if (ui.statsDateTo) params.set("to", ui.statsDateTo);
  }
  if (ui.activeStatsMethod !== "All methods") params.set("method", ui.activeStatsMethod);
  if (ui.activeStatsSort !== "fishPerHour") params.set("sort", ui.activeStatsSort);
  if (ui.activeStatsMinTrips) params.set("minTrips", String(ui.activeStatsMinTrips));
  if (ui.activeStatsMinHours) params.set("minHours", String(ui.activeStatsMinHours));
  if (ui.activeStatsHideEmpty) params.set("nonzero", "1");
  if (ui.activeStatsIncludeLost) params.set("outcome", "strikes");
  if (ui.activeStatsCompareBy) params.set("compare", ui.activeStatsCompareBy);
  if (ui.activeStatsCompareBy === "lureType" && ui.activeStatsLureSubtypeType) params.set("subtypeType", ui.activeStatsLureSubtypeType);
  if (ui.activeStatsCompareSplit) params.set("split", ui.activeStatsCompareSplit);
  if (ui.activeStatsCompareMetric) params.set("show", ui.activeStatsCompareMetric);
  Object.entries(activeStatsFilters).forEach(([key, value]) => {
    if (value && !value.startsWith("All ")) params.set(key, value);
  });
  if (ui.statsAdvancedOpen || params.size) params.set("advanced", ui.statsAdvancedOpen ? "1" : "0");
  replaceStatsSearch(params.toString());
}

export function setup() {
  [els.lureInfoDialog, els.flasherInfoDialog, els.inventoryInfoDialog].forEach(closeDialogOnBackdropClick);

  els.newTripButton.addEventListener("click", () => openTripDialog());

  els.personRows.addEventListener("click", (event) => {
    const button = event.target.closest(".person-photo-button");
    if (!button) return;
    const row = button.closest(".person-row");
    if (row) void openPersonPhotoPicker(row);
  });
  els.personRows.addEventListener("change", async (event) => {
    const input = event.target.closest(".person-photo-input");
    const file = input?.files?.[0];
    const row = input?.closest(".person-row");
    if (!file || !row) return;
    const button = row.querySelector(".person-photo-button");
    button.disabled = true;
    try {
      if (!file.type.startsWith("image/")) throw new Error("Choose an image file for a person photo.");
      const photo = canonicalMediaRef(await uploadImageFile(file, "people"));
      if (!photo) throw new Error("The person photo could not be saved.");
      setPersonPhotoForRow(row, photo);
      updateTripRow("people", row.dataset.personId, { photo });
      markTripFormChanged();
    } catch (error) {
      alert(translate(error.message || "The person photo could not be uploaded."));
    } finally {
      input.value = "";
      button.disabled = false;
    }
  });

  els.tripForm.addEventListener("submit", saveTrip);
  els.tripDialog.addEventListener("input", (event) => {
    handleTripDraftControlEvent(event);
    if (event.target.matches("#waterTemp")) markTripWaterTemperatureManual();
    if (event.target.matches("#waterClarity")) markTripWaterClarityManual();
    syncTripContinuationGate();
  });
  els.tripDialog.addEventListener("change", (event) => {
    handleTripDraftControlEvent(event);
    if (event.target.matches("[data-trip-experiment], [data-setup-experiment]")) markTripFormChanged();
    if (event.target.matches("#waterTemp")) markTripWaterTemperatureManual();
    if (event.target.matches("#waterClarity")) markTripWaterClarityManual();
    syncTripContinuationGate();
  });
  [els.lureDialog, els.flasherDialog, els.reelDialog, els.rodDialog, els.comboDialog].forEach((dialog) => {
    dialog.addEventListener("input", handleGearDraftControlEvent);
    dialog.addEventListener("change", handleGearDraftControlEvent);
  });
  [els.settingsPanel, els.checklistsPanel].forEach((panel) => {
    panel?.addEventListener("input", handleSettingsDraftControlEvent);
    panel?.addEventListener("change", handleSettingsDraftControlEvent);
  });

  els.saveTripDraftButtons.forEach((button) => button.addEventListener("click", saveTripAsDraft));

  els.tripForm.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.target.matches(".gear-picker-card-button")) {
      event.preventDefault();
    }
  });

  els.tripValidationList?.addEventListener("click", (event) => {
    const fieldButton = event.target.closest("[data-validation-field]");
    if (fieldButton) focusTripValidationField(fieldButton.dataset.validationField);
  });

  els.locationForm.addEventListener("submit", saveLocationPin);
  els.locationName?.addEventListener("input", () => autofillWaterbodyTypeFromName(els.locationName.value));
  document.querySelector("#locationWaterbodyType")?.addEventListener("change", () => {
    ui.locationWaterbodyTypeTouched = true;
  });
  els.locationGreatLakes?.addEventListener("change", () => {
    if (ui.activeLocationPickerMode !== "launch") ui.locationGreatLakesOverrideTouched = true;
  });

  els.structureForm.addEventListener("submit", saveListOption);

  els.structureDialog.addEventListener("close", resetListOptionDialog);

  els.deleteLocationDialogButton?.addEventListener("click", () => {
    deleteActiveLocationFromDialog().catch((error) => alert(translate(error.message || "The location could not be deleted.")));
  });

  els.tripRating.addEventListener("input", updateTripRatingLabel);

  els.deleteTripButton.addEventListener("click", deleteActiveTrip);

  els.addCatchButton.addEventListener("click", () => expandAndRevealTripRow(addCatchRow()));

  els.autofillQueueCatchesButton?.addEventListener("click", () => autofillCatchesFromPhotoQueue());

  els.addLostFishButton.addEventListener("click", () => expandAndRevealTripRow(addLostFishRow()));

  els.addTripGearButton.addEventListener("click", () => expandAndRevealTripRow(addTripGearRow()));

  els.importLastTrollingSpreadButton?.addEventListener("click", importLastTrollingSpread);

  els.importLastTripSetupButton?.addEventListener("click", importLastTripSetup);

  els.addPersonButton.addEventListener("click", () => addPersonRow());

  els.addLocationButton.addEventListener("click", () => openLocationDialog("location"));

  els.addLaunchButton.addEventListener("click", () => openLocationDialog("launch", els.tripLocation.value));

  els.locationManagerSearch?.addEventListener("input", renderLocationManager);

  els.locationManagerList?.addEventListener("dragstart", handleLocationManagerDragStart);

  els.locationManagerList?.addEventListener("dragover", handleLocationManagerDragOver);

  els.locationManagerList?.addEventListener("drop", handleLocationManagerDrop);

  els.locationManagerList?.addEventListener("dragend", handleLocationManagerDragEnd);

  els.resyncWeatherButton?.addEventListener("click", resyncTripWeather);

  els.notePhotoInput.addEventListener("change", addNotePhotos);

  els.photoQueueButton.addEventListener("click", () => {
    openPhotoQueue();
  });

  els.exportDatabaseButton?.addEventListener("click", exportArchive);

  els.importDatabaseButton?.addEventListener("click", () => els.importDatabaseInput?.click());

  els.importDatabaseInput?.addEventListener("change", importArchive);

  els.importDatabaseUrlButton?.addEventListener("click", () => {
    els.importArchiveUrlDialog?.showModal();
    requestAnimationFrame(() => els.importArchiveUrlInput?.focus());
  });

  els.importArchiveUrlForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    void importArchiveFromUrl(els.importArchiveUrlInput?.value || "");
  });

  els.photoQueueInput.addEventListener("change", addPhotosToQueue);

  els.lureForm.addEventListener("submit", saveLure);

  document.querySelector("#lureType").addEventListener("change", updateLureFields);

  document.querySelector("#rodType").addEventListener("change", updateFlyGearVisibility);

  document.querySelector("#reelStyle").addEventListener("change", updateFlyGearVisibility);

  document.querySelector("#reelLineRows").addEventListener("change", updateFlyGearVisibility);

  els.flasherForm.addEventListener("submit", saveFlasher);

  els.reelForm.addEventListener("submit", saveReel);

  document.querySelector("#reelLineRows")?.addEventListener("change", (event) => {
    if (!event.target.matches(".line-type")) return;
    updateMonoBackingVisibility(event.target.closest(".line-editor-row"));
  });

  els.rodForm.addEventListener("submit", saveRod);

  els.comboForm.addEventListener("submit", saveCombo);

  els.lureDialog.addEventListener("close", () => restoreTripDialogAfterInlineGear("lure"));

  els.lureInfoDialog.addEventListener("close", () => restoreTripDialogAfterInlineGear("lureInfo"));

  els.editLureFromInfoButton.addEventListener("click", () => {
    const lure = state.lures.find((item) => item.id === els.lureInfoDialog.dataset.lureId);
    if (!lure) return;
    const shouldReturnToTrip = returnToTripDialog.lureInfo;
    returnToTripDialog.lureInfo = false;
    els.lureInfoDialog.close();
    openLureDialog(lure);
    returnToTripDialog.lure = shouldReturnToTrip;
  });

  els.flasherDialog.addEventListener("close", () => restoreTripDialogAfterInlineGear("flasher"));

  els.flasherInfoDialog.addEventListener("close", () => restoreTripDialogAfterInlineGear("flasherInfo"));

  els.editFlasherFromInfoButton.addEventListener("click", () => {
    const flasher = state.flashers.find((item) => item.id === els.flasherInfoDialog.dataset.flasherId);
    if (!flasher) return;
    const shouldReturnToTrip = returnToTripDialog.flasherInfo;
    returnToTripDialog.flasherInfo = false;
    els.flasherInfoDialog.close();
    openFlasherDialog(flasher);
    returnToTripDialog.flasher = shouldReturnToTrip;
  });

  els.reelDialog.addEventListener("close", () => restoreTripDialogAfterInlineGear("reel"));

  els.rodDialog.addEventListener("close", () => restoreTripDialogAfterInlineGear("rod"));

  [
    [els.tripDialog, "trip"], [els.lureDialog, "lure"],
    [els.flasherDialog, "flasher"], [els.reelDialog, "reel"], [els.rodDialog, "rod"]
  ].forEach(([dialog, scope]) => dialog.addEventListener("close", () => {
    finishMediaEditSession(scope).catch((error) => console.warn(`Could not clean up ${scope} editor media.`, error));
  }));

  els.photoQueueDialog.addEventListener("close", restoreDialogAfterPhotoQueue);

  els.saveCatchLocationButton?.addEventListener("click", saveCatchLocationFromPicker);

  els.clearCatchLocationButton?.addEventListener("click", clearActiveCatchLocation);

  els.tripDialog.addEventListener("cancel", (event) => {
    if (isTripSaveInProgress()) {
      event.preventDefault();
      return;
    }
    if (!isTripFormDirty()) return;
    event.preventDefault();
    closeTripDialog();
  });

  els.summaryEditTripButton.addEventListener("click", () => {
    const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
    if (!trip) return;
    els.tripSummaryDialog.close();
    openTripDialog(trip);
  });

  els.summaryShareTripButton?.addEventListener("click", () => {
    const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
    if (trip) openTripShareStudio(trip);
  });

  els.deleteLureButton.addEventListener("click", deleteLure);

  els.deleteFlasherButton.addEventListener("click", deleteFlasher);

  els.deleteReelButton.addEventListener("click", deleteReel);

  els.deleteRodButton.addEventListener("click", deleteRod);

  els.deleteComboButton.addEventListener("click", deleteCombo);

  els.tripsViewButton.addEventListener("click", () => navigate("trips"));

  els.expeditionsViewButton.addEventListener("click", () => navigate("expeditions"));

  els.bestsViewButton.addEventListener("click", () => navigate("bests"));

  els.statsViewButton.addEventListener("click", () => navigate("stats"));
  document.querySelector("#experimentsViewButton")?.addEventListener("click", () => navigate("experiments"));

  els.leaderboardViewButton.addEventListener("click", () => navigate("leaderboard"));

  els.mapViewButton.addEventListener("click", () => navigate("map"));

  els.gearViewButton.addEventListener("click", () => navigate("gear"));

  els.galleryViewButton.addEventListener("click", () => navigate("gallery"));

  els.checklistsViewButton.addEventListener("click", () => navigate("checklists"));

  els.settingsWikiButton?.addEventListener("click", () => navigate("wiki"));

  els.settingsViewButton.addEventListener("click", () => navigate("settings"));

  els.newLibraryLureButton.addEventListener("click", () => openLureDialog());

  els.newLibraryFlyButton.addEventListener("click", () => openLureDialog(null, "", "", "Fly"));

  els.newLibraryFlasherButton.addEventListener("click", () => openFlasherDialog());

  els.newLibraryReelButton.addEventListener("click", () => openReelDialog());

  els.newLibraryRodButton.addEventListener("click", () => openRodDialog());

  els.newLibraryComboButton.addEventListener("click", () => openComboDialog());

  document.querySelector("#comboRod").addEventListener("change", () => {
    if (getValue("editingComboId")) return;
    const shortNameInput = document.querySelector("#comboShortName");
    if (shortNameInput.value && shortNameInput.dataset.autoName !== "true") return;
    const rod = state.rods.find((item) => item.id === getValue("comboRod"));
    shortNameInput.value = rod?.shortName || rod?.name || "";
    shortNameInput.dataset.autoName = "true";
  });

  document.querySelector("#comboShortName").addEventListener("input", (event) => {
    event.target.dataset.autoName = "";
  });

  document.querySelectorAll("[data-theme-option]").forEach((input) => input.addEventListener("change", saveThemePreference));

  els.timeFormatSelect?.addEventListener("change", saveTimeFormatPreference);

  els.defaultHomeLakeSelect?.addEventListener("change", () => saveDefaultHomeLake({ autosave: true }));

  els.defaultPeopleOptions?.addEventListener("change", () => saveDefaultPeople({ autosave: true }));

  els.fishHawkToggle?.addEventListener("change", () => saveFishHawkPreference({ autosave: true }));

  els.speciesMapColorRows?.addEventListener("input", (event) => {
    if (event.target.matches("[data-species-map-color]")) {
      if (!settingsUi.speciesMapColorsDirty) settingsUi.speciesMapColorsDirty = new Set();
      settingsUi.speciesMapColorsDirty.add(event.target.dataset.speciesMapColor);
      syncSpeciesMapColorPreview(event.target);
    }
  });

  els.speciesMapColorRows?.addEventListener("change", (event) => {
    if (event.target.matches("[data-species-map-color]")) {
      if (!settingsUi.speciesMapColorsDirty) settingsUi.speciesMapColorsDirty = new Set();
      settingsUi.speciesMapColorsDirty.add(event.target.dataset.speciesMapColor);
      saveSpeciesMapColors({ autosave: true }).catch(() => {});
    }
  });

  els.gearFilterField?.addEventListener("change", updateGearFilter);
  els.gearLureTypeFilter?.addEventListener("change", updateGearLureTypeFilter);
  els.gearLureSubtypeFilter?.addEventListener("change", updateGearLureSubtypeFilter);

  els.gearFilterQuery?.addEventListener("input", updateGearFilter);

  els.gearFilterQuery?.addEventListener("focus", openGearFilterSuggestions);

  els.gearFilterQuery?.addEventListener("blur", () => setTimeout(closeGearFilterSuggestions, 120));

  els.clearGearFilterButton?.addEventListener("click", clearGearFilter);

  els.pickTrollingSpreadButton?.addEventListener("click", openTrollingSpreadPicker);

  els.pickSavedSetupButton?.addEventListener("click", openSavedSetupPicker);

  els.addTrollingSpreadButton?.addEventListener("click", addTrollingSpread);

  els.defaultTrollingSpreadRows?.addEventListener("click", (event) => {
    const card = event.target.closest(".trolling-spread-card");
    if (!card) return;
    if (event.target.closest(".edit-trolling-spread, .finish-trolling-spread-edit")) {
      if (card.dataset.trollingSpreadEditing === "true") finishTrollingSpreadEdit(card);
      else editTrollingSpread(card.dataset.trollingSpreadId);
    }
    if (event.target.closest(".add-trolling-spread-row, .add-another-spread-rod")) addTrollingSpreadRowToCard(card);
    if (event.target.closest(".remove-trolling-spread-row")) {
      const row = event.target.closest(".trolling-spread-row");
      settingsUi.trollingSpreadsDraft?.[Number(card?.dataset.trollingSpreadIndex)]?.spread?.splice(Number(row?.dataset.sourceIndex), 1);
      row?.remove();
      reindexSetupRows(card, "spread");
      setTrollingSpreadSettingsMessage("");
      refreshTrollingSpreadCardPreview(card);
      scheduleTrollingSpreadAutosave(card);
    }
    if (event.target.closest(".cancel-trolling-spread")) cancelTrollingSpreadDraft();
    if (event.target.closest(".delete-trolling-spread")) deleteTrollingSpread(card.dataset.trollingSpreadId);
  });

  // Run after the settings panel's draft bindings, not on the inner rows.
  els.settingsPanel?.addEventListener("change", (event) => {
    if (event.target.matches('[data-settings-draft="trollingDisplayDraft"]')) return changeTrollingDisplay(event.target.dataset.settingsBind);
    if (event.target.matches(".saved-setup-default")) return saveDefaultSavedSetupId(event.target.dataset.savedSetupMethod);
    if (event.target.matches(".saved-setup-combo")) return scheduleSavedSetupAutosave(event.target.closest(".saved-setup-card"), event.target);
    if (event.target === els.defaultTrollingSpreadId) return saveDefaultTrollingSpreadId({ autosave: true });
    if (event.target.matches(".trolling-spread-combo, .trolling-spread-side, .trolling-spread-presentation")) {
      const card = event.target.closest(".trolling-spread-card");
      setTrollingSpreadSettingsMessage("");
      if (event.target.matches(".trolling-spread-presentation")) syncTrollingSpreadRowFields(event.target.closest(".trolling-spread-row"));
      refreshTrollingSpreadCardPreview(card, event.target);
      scheduleTrollingSpreadAutosave(card);
    }
  });

  els.settingsPanel?.addEventListener("input", (event) => {
    const setup = event.target.closest(".saved-setup-card");
    if (setup && event.target.matches(".saved-setup-name, [data-custom-field]")) return scheduleSavedSetupAutosave(setup, event.target);
    if (!event.target.closest(".trolling-spread-card")) return;
    if (event.target.matches(".trolling-spread-name, .trolling-spread-dipsey-color, [data-custom-field]")) {
      setTrollingSpreadSettingsMessage("");
      const card = event.target.closest(".trolling-spread-card");
      if (!event.target.matches("[data-custom-field]")) refreshTrollingSpreadCardPreview(card, event.target);
      scheduleTrollingSpreadAutosave(card);
    }
  });

  bindLogbookFieldSettings();
  document.querySelectorAll("[data-settings-tab], [data-settings-target]").forEach((tab) => {
    tab.addEventListener("click", () => setSettingsTab(tab.dataset.settingsTab, tab.dataset.settingsTarget));
  });
  const settingsSearch = document.querySelector("#settingsSearch");
  const settingsReturn = document.querySelector(".settings-return");
  settingsSearch.addEventListener("input", () => {
    settingsReturn.hidden = true;
    filterSettingsMenu(settingsSearch.value);
  });
  settingsReturn.addEventListener("click", () => {
    settingsReturn.hidden = true;
    settingsSearch.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  });
  matchMedia("(min-width: 761px)").addEventListener("change", () => {
    settingsSearch.value = "";
    settingsReturn.hidden = true;
    filterSettingsMenu("");
  });

  document.querySelector("#categorySearch")?.addEventListener("input", (event) => {
    filterPredefinedFieldSettings(event.target.value);
  });

  document.querySelectorAll("[data-time-format-option]").forEach((input) => {
    input.addEventListener("change", saveTimeFormatPreference);
  });

  els.editChopRangesButton?.addEventListener("click", toggleChopRangeEditing);

  els.cancelChopRangesButton?.addEventListener("click", cancelChopRangeEditing);

  els.unitSettingsFields?.addEventListener("change", () => saveUnitSettings({ autosave: true }));

  els.unitSettingsFields?.addEventListener("input", (event) => {
      if (event.target.matches("[data-bathymetry-lake-calibration]")) {
      scheduleSettingsAutosave((options) => saveUnitSettings({ ...options, rerender: false }));
    }
  });

  els.fowCalibrationFields?.addEventListener("change", () => saveUnitSettings({ autosave: true }));

  els.fowCalibrationFields?.addEventListener("input", (event) => {
    if (event.target.matches("[data-bathymetry-lake-calibration]")) {
      scheduleSettingsAutosave((options) => saveUnitSettings({ ...options, rerender: false }));
    }
  });

  els.predefinedFieldSettings?.addEventListener("input", (event) => {
    if (event.target.matches(".predefined-option-search")) {
      const group = event.target.closest(".predefined-field-group");
      const needle = event.target.value.trim().toLocaleLowerCase();
      const rows = [...group.querySelectorAll(".predefined-option-row")];
      for (const row of rows) row.hidden = !row.querySelector(".predefined-option-label").value.toLocaleLowerCase().includes(needle);
      group.querySelector(".predefined-option-empty").hidden = !needle || rows.some(row => !row.hidden);
      return;
    }
    if (event.target.matches(".predefined-option-label, .profile-option input")) {
      const group = event.target.closest(".predefined-field-group");
      const groupKey = group?.dataset.predefinedKey;
      if (groupKey) {
        if (!settingsUi.predefinedFieldsDirty) settingsUi.predefinedFieldsDirty = new Set();
        settingsUi.predefinedFieldsDirty.add(groupKey);
      }
      syncPredefinedFieldSummary(group);
      filterPredefinedFieldSettings();
      scheduleSettingsAutosave((options) => savePredefinedFieldSettings({ ...options, rerender: false }));
    }
  });

  els.predefinedFieldSettings?.addEventListener("change", (event) => {
    if (event.target.matches(".predefined-option-delete-select")) {
      syncPredefinedDeleteControls(event.target.closest(".predefined-field-group"));
    }
  });

  els.chopRangeRows?.addEventListener("input", (event) => {
    if (event.target.matches(".chop-range-label, .chop-range-max")) {
      setSettingsSaveStatus("Editing chop ranges");
    }
  });

  els.fishingSpotList?.addEventListener("input", (event) => {
    if (!event.target.matches(".fishing-spot-name, .fishing-spot-lake, .fishing-spot-radius")) return;
    const card = event.target.closest("[data-fishing-spot-id]");
    if (card) ui.activeFishingSpotId = card.dataset.fishingSpotId;
    if (event.target.matches(".fishing-spot-radius")) {
      updateFishingSpotRadiusControl(event.target);
      const output = card?.querySelector(".fishing-spot-radius-value");
      if (output) output.textContent = fishingSpotRadiusText(fishingSpotRadiusMeters(event.target.value));
    }
    updateFishingSpotSummary(card);
    scheduleSettingsAutosave((options) => saveFishingSpots(collectFishingSpotSettings(), { ...options, rerender: false }));
  });

  els.settingsAddLocationButton.addEventListener("click", () => openLocationDialog("location"));

  els.addFishingSpotButton?.addEventListener("click", async () => {
    const id = createId();
    ui.activeFishingSpotId = id;
    ui.expandedFishingSpotIds = [...new Set([...(ui.expandedFishingSpotIds || []), id])];
    await saveFishingSpots([
      ...collectFishingSpotSettings(),
      { id, name: nextFishingSpotName(), radiusMeters: 100, coordinates: fishingSpotDefaultCoordinates() }
    ]);
  });

  els.statsMethodFilter.addEventListener("change", () => {
    ui.activeStatsMethod = els.statsMethodFilter.value;
    ui.activeStatsCompareBy = ui.activeStatsMethod === "All methods" ? "" : reportForMethod(ui.activeStatsMethod);
    ui.activeStatsCompareMetric = "";
    ui.activeStatsCompareSplit = "";
    syncStatsUrl();
    renderAdvancedStats();
  });

  els.statsDateFilter?.addEventListener("change", () => {
    ui.activeStatsDateRange = els.statsDateFilter.value;
    syncStatsUrl();
    renderAdvancedStats();
  });

  els.bestsPersonFilter?.addEventListener("change", () => {
    activePersonalBestsFilters.personId = els.bestsPersonFilter.value;
    renderPersonalBests();
  });

  els.bestsYearFilter?.addEventListener("change", () => {
    activePersonalBestsFilters.year = els.bestsYearFilter.value;
    activePersonalBestsFilters.month = "All months";
    renderPersonalBests();
  });

  els.bestsMonthFilter?.addEventListener("change", () => {
    activePersonalBestsFilters.month = els.bestsMonthFilter.value;
    renderPersonalBests();
  });

  els.bestsRankFilter?.addEventListener("change", () => {
    activePersonalBestsFilters.rankBy = els.bestsRankFilter.value;
    renderPersonalBests();
  });

  els.statsSortFilter?.addEventListener("change", () => {
    ui.activeStatsSort = els.statsSortFilter.value;
    syncStatsUrl();
    renderAdvancedStats();
  });

  els.statsMinTripsInput?.addEventListener("input", () => {
    ui.activeStatsMinTrips = Math.max(0, Math.floor(Number(els.statsMinTripsInput.value) || 0));
    syncStatsUrl();
    renderAdvancedStats();
  });

  els.statsMinHoursInput?.addEventListener("input", () => {
    ui.activeStatsMinHours = Math.max(0, Number(els.statsMinHoursInput.value) || 0);
    syncStatsUrl();
    renderAdvancedStats();
  });

  els.statsIncludeLostToggle?.addEventListener("change", () => {
    ui.activeStatsIncludeLost = Boolean(els.statsIncludeLostToggle.checked);
    syncStatsUrl();
    renderAdvancedStats();
  });

  [
    [els.statsCompareBySelect, "activeStatsCompareBy"],
    [els.statsCompareSplitSelect, "activeStatsCompareSplit"],
    [els.statsCompareMetricSelect, "activeStatsCompareMetric"]
  ].forEach(([control, key]) => {
    control?.addEventListener("change", () => {
      ui[key] = control.value;
      if (key === "activeStatsCompareBy") {
        ui.activeStatsCompareSplit = "";
        ui.activeStatsCompareMetric = "";
        ui.activeStatsLureSubtypeType = "";
      }
      syncStatsUrl();
      renderAdvancedStats();
    });
  });

  [
    ["species", els.statsSpeciesFilter],
    ["person", els.statsPersonFilter],
    ["location", els.statsLocationFilter],
    ["launch", els.statsLaunchFilter],
    ["lure", els.statsLureFilter],
    ["lureColor", els.statsLureColorFilter],
    ["lureType", els.statsLureTypeFilter],
    ["flasher", els.statsFlasherFilter],
    ["waterClarity", els.statsWaterClarityFilter],
    ["weather", els.statsWeatherFilter],
    ["month", els.statsMonthFilter],
    ["rating", els.statsRatingFilter]
  ].forEach(([key, control]) => {
    control.addEventListener("change", () => {
      activeStatsFilters[key] = control.value;
      if (key === "person" && els.leaderboardPersonFilter) els.leaderboardPersonFilter.value = control.value;
      syncStatsUrl();
      renderAdvancedStats();
    });
  });

  els.leaderboardPersonFilter?.addEventListener("change", () => {
    activeStatsFilters.person = els.leaderboardPersonFilter.value;
    if (els.statsPersonFilter) els.statsPersonFilter.value = els.leaderboardPersonFilter.value;
    syncStatsUrl();
    renderAdvancedStats();
  });

  els.leaderboardDateFilter?.addEventListener("change", () => {
    ui.activeStatsDateRange = els.leaderboardDateFilter.value;
    syncStatsUrl();
    renderAdvancedStats();
  });

  els.leaderboardMethodFilter?.addEventListener("change", () => {
    ui.activeStatsMethod = els.leaderboardMethodFilter.value;
    if (els.statsMethodFilter) els.statsMethodFilter.value = ui.activeStatsMethod;
    syncStatsUrl();
    renderAdvancedStats();
  });

  [
    ["location", els.leaderboardLocationFilter, els.statsLocationFilter],
    ["species", els.leaderboardSpeciesFilter, els.statsSpeciesFilter]
  ].forEach(([key, control, statsControl]) => {
    control?.addEventListener("change", () => {
      activeStatsFilters[key] = control.value;
      if (statsControl) statsControl.value = control.value;
      syncStatsUrl();
      renderAdvancedStats();
    });
  });

  [els.leaderboardDateFrom, els.leaderboardDateTo].forEach((control) => {
    control?.addEventListener("change", () => {
      ui[control.id === "leaderboardDateFrom" ? "statsDateFrom" : "statsDateTo"] = control.value;
      syncStatsUrl();
      renderAdvancedStats();
    });
  });

  els.mapSpeciesFilter.addEventListener("change", () => {
    ui.activeMapSpecies = els.mapSpeciesFilter.value;
    renderFishMap();
  });

  els.mapLakeFilter?.addEventListener("change", () => {
    ui.activeMapLake = els.mapLakeFilter.value;
    renderFishMap();
  });

  els.mapMethodFilter?.addEventListener("change", () => {
    ui.activeMapMethod = els.mapMethodFilter.value;
    renderFishMap();
  });

  els.mapDirectionFilter?.addEventListener("change", () => {
    ui.activeMapDirection = els.mapDirectionFilter.value;
    renderFishMap();
  });

  els.mapAnglerFilter?.addEventListener("change", () => {
    ui.activeMapAngler = els.mapAnglerFilter.value;
    renderFishMap();
  });

  els.mapClearFilters?.addEventListener("click", () => {
    ui.activeMapSpecies = "All species";
    ui.activeMapLake = "All lakes";
    ui.activeMapMethod = "All methods";
    ui.activeMapDirection = "All directions";
    ui.activeMapAngler = "All anglers";
    ui.activeMapYear = "All years";
    renderFishMap();
  });

  els.mapYearFilter.addEventListener("change", () => {
    ui.activeMapYear = els.mapYearFilter.value;
    renderFishMap();
  });

  els.mapHideYearFilterToggle?.addEventListener("change", () => {
    ui.activeMapYearFilteringHidden = Boolean(els.mapHideYearFilterToggle.checked);
    renderFishMap();
  });

  els.mapTripPhotosToggle?.addEventListener("change", () => {
    ui.activeMapIncludeTripMedia = Boolean(els.mapTripPhotosToggle.checked);
    renderFishMap();
  });

  els.mapSpotsToggle?.addEventListener("change", () => {
    ui.activeMapIncludeSpots = Boolean(els.mapSpotsToggle.checked);
    renderFishMap();
  });
  els.mapDriftsToggle?.addEventListener("change", () => {
    ui.activeMapIncludeDrifts = Boolean(els.mapDriftsToggle.checked);
    renderFishMap();
  });

  els.mapDirectionArrowsToggle?.addEventListener("change", () => {
    ui.activeMapShowDirectionArrows = Boolean(els.mapDirectionArrowsToggle.checked);
    renderFishMap();
  });

  els.mapNoaaChartsToggle?.addEventListener("change", () => {
    ui.activeMapShowNOAACharts = Boolean(els.mapNoaaChartsToggle.checked);
    saveMapNoaaChartsPreference(ui.activeMapShowNOAACharts);
    syncMapPageChartOverlay(ui.fishMap);
  });

  els.mapBathymetryV2Toggle?.addEventListener("change", () => {
    saveMapBathymetryPreference(Boolean(els.mapBathymetryV2Toggle.checked));
    syncMapPageBathymetryOverlay(ui.fishMap);
  });

  els.tripSummaryBody.addEventListener("change", (event) => {
    if (!event.target.matches("#tripSummaryMapFilter")) return;
    ui.activeTripSummaryMapFilter = event.target.value;
    const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
    if (trip) renderTripSummaryMap(trip);
  });

  els.galleryCategoryFilter.addEventListener("change", () => {
    ui.activeGalleryCategory = els.galleryCategoryFilter.value;
    if (ui.activeGalleryCategory !== "all") galleryUi.activeGalleryQuickFilter = ui.activeGalleryCategory;
    galleryUi.activeGalleryPage = 1;
    renderGallery();
  });

  els.gallerySearchInput?.addEventListener("input", syncGallerySearchSort);

  els.gallerySortSelect?.addEventListener("input", syncGallerySearchSort);

  els.galleryPageSizeSelect?.addEventListener("input", syncGallerySearchSort);

  els.galleryPreviousPageButton?.addEventListener("click", () => setGalleryPage(galleryUi.activeGalleryPage - 1));

  els.galleryNextPageButton?.addEventListener("click", () => setGalleryPage(galleryUi.activeGalleryPage + 1));

  els.gallerySelectModeButton?.addEventListener("click", () => setGallerySelectionMode(!gallerySelectionMode));

  els.galleryOrphanScanButton?.addEventListener("click", () => toggleGalleryOrphanScan());

  els.galleryBatchDownloadButton?.addEventListener("click", () => downloadGalleryItems(selectedGalleryPayload()));

  els.galleryBatchDeleteButton?.addEventListener("click", async () => {
    try {
      await deleteGalleryItems(selectedGalleryPayload());
    } catch (error) {
      console.error("Could not delete gallery media.", error);
      alert(translate(error.message || "Selected media could not be deleted."));
    }
  });

  els.galleryClearSelectionButton?.addEventListener("click", () => {
    setGallerySelectionMode(false);
  });

  [els.searchInput, els.locationFilter, els.launchFilter, els.targetFilter, els.methodFilter, els.weatherFrontFilter, els.yearFilter, els.monthFilter].filter(Boolean).forEach((control) => {
    control.addEventListener("input", () => {
      renderTrips();
    });
  });

  els.sortSelect.addEventListener("input", () => {
    ui.activeTripSort = tripSortFromSelect(els.sortSelect.value);
    renderTrips();
  });

  bindChecklistEvents();
}
