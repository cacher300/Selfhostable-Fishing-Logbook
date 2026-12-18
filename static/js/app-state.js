import { storageKey } from "./app-config.js";
import { defaults } from "./app-defaults.js";
import { validateState } from "./app-normalization.js";

export const ui = {};

export let state;

export let logbookRevision = "";
ui.activeTripId = null;
ui.newTripStartupSpreadApplied = false;
ui.newTripSavedSetupAppliedMethods = new Set();
ui.activeSummaryTripId = null;
ui.activeReportTimelineFilter = "all";
ui.activeReportTimelineSort = { key: "time", direction: "asc" };
ui.activeReportTimelineColumns = null;
ui.activeNotePhotos = [];
ui.activeTripSort = { key: "date", direction: "desc" };
ui.activeStatsMethod = "All methods";
ui.statsExpeditionId = "";
ui.statsAdvancedOpen = false;
ui.activeStatsDateRange = "all";
ui.statsDateFrom = "";
ui.statsDateTo = "";
ui.activeStatsSort = "fishPerHour";
ui.activeStatsMinTrips = 0;
ui.activeStatsMinHours = 0;
ui.activeStatsHideEmpty = false;
ui.activeStatsIncludeLost = false;
ui.activeStatsCompareBy = "";
ui.activeStatsLureSubtypeType = "";
ui.activeStatsCompareSplit = "";
ui.activeStatsCompareMetric = "";
export const activeStatsTableSort = {};
export const activeStatsChartMetric = {};
export const defaultStatsFilters = {
  targetSpecies: "",
  species: "All species",
  person: "All people",
  location: "All locations",
  launch: "All areas",
  lure: "All lures",
  lureColor: "All lure colors",
  lureType: "All lure types",
  flasher: "All flashers",
  waterClarity: "All clarity",
  weather: "All weather",
  month: "All months",
  rating: "All ratings"
};
export const activeStatsFilters = { ...defaultStatsFilters };
export const activePersonalBestsFilters = {
  personId: "",
  year: "All years",
  month: "All months",
  rankBy: "weight"
};
ui.activeMapSpecies = "All species";
ui.activeMapLake = "All lakes";
ui.activeMapMethod = "All methods";
ui.activeMapDirection = "All directions";
ui.activeMapAngler = "All anglers";
ui.activeMapYear = "All years";
ui.activeMapYearFilteringHidden = true;
ui.activeMapIncludeTripMedia = false;
ui.activeMapIncludeSpots = true;
ui.activeMapIncludeDrifts = false;
ui.activeMapEffort = false;
ui.activeMapShowDirectionArrows = true;
export let mapNoaaChartsPreferenceKey;

ui.activeTripSummaryMapFilter = "All map items";
ui.activeGalleryCategory = "all";
ui.brandSpotlightTimer = null;
ui.fishMap = null;
ui.fishMapMarkers = null;
ui.fishMapSpotMarkers = null;
ui.fishMapDriftAreas = null;
ui.fishMapEffort = null;
ui.tripSummaryMap = null;
ui.tripSummaryMapMarkers = null;
ui.catchDetailMap = null;
ui.catchDetailMapMarkers = null;
ui.locationPickerMap = null;
ui.locationPickerMarker = null;
ui.probeProfileLocationMap = null;
ui.probeProfileLocationMarker = null;
ui.probeProfileLocationCatchMarkers = null;
ui.probeProfileImportCoordinates = null;
ui.pendingProbeProfileImportCoordinates = null;
ui.fishingSpotMap = null;
ui.fishingSpotLayer = null;
ui.activeFishingSpotId = "";
ui.editingFishingSpotId = "";
ui.expandedFishingSpotIds = [];
ui.fishingSpotNameEditId = "";
ui.catchLocationPickerMap = null;
ui.catchLocationPickerMarker = null;
ui.activeCatchLocationRow = null;
ui.activeLocationPickerMode = "location";
ui.activeLocationPickerLocationId = "";
ui.activeLocationPickerLaunchId = "";
ui.locationGreatLakesOverrideTouched = false;
ui.locationGreatLakesSavedOverride = undefined;
ui.locationGreatLakesInitialCoordinatesKey = "";
ui.locationWaterbodyTypeTouched = false;
ui.activeTripWeatherData = null;
ui.activeTripWeatherKey = "";
ui.weatherPreviewTimer = null;
ui.tripFormInitialSnapshot = "";
ui.tripFormUserChanged = false;
ui.activePhotoQueueTarget = null;
ui.pendingLureImage = null;
ui.pendingFlasherImage = null;
ui.pendingReelImage = null;
ui.pendingRodImage = null;
ui.activeGearTab = "baits";
export const returnToTripDialog = {
  lure: false,
  lureInfo: false,
  flasher: false,
  flasherInfo: false,
  reel: false,
  rod: false,
  queue: false,
  lureImage: false,
  flasherImage: false,
  reelImage: false,
  rodImage: false
};

export function loadMapNoaaChartsPreference() {
  try {
    const saved = localStorage.getItem(mapNoaaChartsPreferenceKey);
    return saved === null ? false : saved === "true";
  } catch {
    return false;
  }
}

export function saveMapNoaaChartsPreference(showCharts) {
  try {
    localStorage.setItem(mapNoaaChartsPreferenceKey, String(Boolean(showCharts)));
  } catch {
    // The map can still work when browser storage is unavailable.
  }
}

export async function loadState() {
  // A cached document has no server revision and must never enable a save.
  logbookRevision = "";
  if (location.protocol !== "file:") {
    try {
      const response = await fetch("/api/logbook");
      if (response.ok) {
        const document = validateState(await response.json());
        setLogbookRevision(response.headers.get("ETag") || "");
        return document;
      }
    } catch {
      // Fall through to browser storage when the server is unavailable.
    }
  }

  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return validateState(structuredClone(defaults));
    return validateState(JSON.parse(saved));
  } catch (error) {
    console.warn("Could not load the cached v2 logbook; showing an empty logbook instead.", error);
    return validateState(structuredClone(defaults));
  }
}

export function setup() {
  state = structuredClone(defaults);

  mapNoaaChartsPreferenceKey = `${storageKey}-map-noaa-charts`;

  ui.activeMapShowNOAACharts = loadMapNoaaChartsPreference();
}

export function setState(value) {
  state = value;
  return value;
}

export function setLogbookRevision(value) {
  const changed = value !== logbookRevision;
  logbookRevision = value;
  if (changed) document.dispatchEvent(new Event("logbook-revision-changed"));
  return value;
}
