import { activeStatsFilters, state, ui } from "./app-state.js";
import { fishCount, tripHours } from "./dashboard.js";
import { tripRatingLabel, tripRatingValue } from "./trip-editor.js";
import { flasherName } from "./gear-core.js";
import { resolveTripLineRecord } from "./trolling-spread.js";
import { personName } from "./stats.js";
import { inDateRange, statsDateWindow } from "./stats-calendar.js";
import { colorFamilies, contextFor, waterbody } from "./stats-dimensions.js";
import { isCompletedPeopleTrip } from "./people-stats.js";
import { isBaitLureType, isRoeBag, lureNameWithBaitType } from "./bait-lures.js";
import { locale } from "./language.js";

const MONTH_NAME_FORMATTER = new Intl.DateTimeFormat(locale(), { month: "long" });

export function tripMonthName(trip) {
  if (!trip.date) return "";
  const date = new Date(`${trip.date}T12:00:00`);
  return Number.isNaN(date.getTime()) ? "Invalid Date" : MONTH_NAME_FORMATTER.format(date);
}

export function tripHasSpecies(trip, species) {
  if (species === "All species") return true;
  return (trip.catches || []).some(record => record.species === species && fishCount(record) > 0)
    || (trip.lostFish || []).some(record => (record.possibleSpecies || record.species) === species && fishCount(record) > 0);
}

export function tripHasPerson(trip, person) {
  if (person === "All people") return true;
  const personIds = new Set((trip.people || []).filter((item) => item.name === person).map((item) => item.id));
  if ((trip.people || []).some((item) => item.name === person)) return true;
  return [
    ...(trip.catches || []),
    ...(trip.lostFish || []),
    ...(trip.gearUsed || [])
  ].some((record) => personName(trip, record.personId) === person || personIds.has(record.personId));
}

function lureMatchesStatsFilters(lureId) {
  const lure = lureId ? state.lures.find((item) => item.id === lureId) : null;
  return (activeStatsFilters.lure === "All lures" || lureNameWithBaitType(lure) === activeStatsFilters.lure)
    && (!activeStatsFilters.lureColor || activeStatsFilters.lureColor.startsWith("All ") || (!!lure && (!isBaitLureType(lure.type) || isRoeBag(lure.type)) && colorFamilies(lure.color, lure).includes(activeStatsFilters.lureColor)))
    && (!activeStatsFilters.lureType || activeStatsFilters.lureType.startsWith("All ") || lure?.type === activeStatsFilters.lureType);
}

function lureFiltersActive() {
  return ["lure", "lureColor", "lureType"].some((key) => activeStatsFilters[key] && !activeStatsFilters[key].startsWith("All "));
}

export function tripHasLure(trip) {
  if (!lureFiltersActive()) return true;
  return [
    ...(trip.catches || []).map((record) => resolveTripLineRecord({ ...record, trip })),
    ...(trip.lostFish || []).map((record) => resolveTripLineRecord({ ...record, trip })),
    ...(trip.gearUsed || [])
  ].some((record) => lureMatchesStatsFilters(record.lureId));
}

export function tripHasFlasher(trip, flasher) {
  if (flasher === "All flashers") return true;
  return [
    ...(trip.catches || []).map((record) => resolveTripLineRecord({ ...record, trip })),
    ...(trip.lostFish || []).map((record) => resolveTripLineRecord({ ...record, trip })),
    ...(trip.gearUsed || [])
  ].some((record) => flasherName(record.flasherId) === flasher);
}

export function scopedTrips(book = state) {
  const window = statsDateWindow({date:ui.activeStatsDateRange,from:ui.statsDateFrom,to:ui.statsDateTo});
  const context = contextFor(book);
  return book.trips.filter((trip) => (
    !window.error && isCompletedPeopleTrip(trip) && inDateRange(trip.date,window.bounds)
    && (ui.activeStatsMethod === "All methods" || trip.method === ui.activeStatsMethod)
    && (!activeStatsFilters.targetSpecies || trip.targetSpecies === activeStatsFilters.targetSpecies)
    && (activeStatsFilters.location === "All locations" || waterbody(trip, context) === activeStatsFilters.location)
    && (activeStatsFilters.launch === "All areas" || trip.launch === activeStatsFilters.launch)
    && (activeStatsFilters.waterClarity === "All clarity" || trip.waterClarity === activeStatsFilters.waterClarity)
    && (activeStatsFilters.weather === "All weather" || trip.weather === activeStatsFilters.weather)
    && (activeStatsFilters.month === "All months" || tripMonthName(trip) === activeStatsFilters.month)
    && (activeStatsFilters.rating === "All ratings" || tripRatingLabel(tripRatingValue(trip)) === activeStatsFilters.rating)
    && tripHasSpecies(trip, activeStatsFilters.species)
    && tripHasPerson(trip, activeStatsFilters.person)
    && tripHasLure(trip)
    && tripHasFlasher(trip, activeStatsFilters.flasher)
  ));
}

export function catchRecords(trips = state.trips) {
  return trips.flatMap((trip) => (trip.catches || []).map((catchItem) => resolveTripLineRecord({ ...catchItem, trip })));
}

export function lostFishRecords(trips = state.trips) {
  return trips.flatMap((trip) => (trip.lostFish || []).map((fish) => resolveTripLineRecord({ ...fish, trip })));
}

export function gearUseRecords(trips = state.trips) {
  return trips.flatMap((trip) => {
    const tripGear = (trip.gearUsed || []).map((gearItem) => ({ ...gearItem, trip, source: "trip", quantity: 0 }));
    const catchGear = (trip.catches || [])
      .map((catchItem) => resolveTripLineRecord({ ...catchItem, trip }))
      .filter((catchItem) => catchItem.lureId || catchItem.flasherId)
      .map((catchItem) => ({ ...catchItem, source: "catch" }));
    return [...tripGear, ...catchGear];
  });
}

export function recordMatchesStatsFilters(record) {
  return (
    (activeStatsFilters.species === "All species" || (record.possibleSpecies || record.species) === activeStatsFilters.species)
    && (activeStatsFilters.person === "All people" || personName(record.trip, record.personId) === activeStatsFilters.person)
    && (!lureFiltersActive() || lureMatchesStatsFilters(record.lureId))
    && (activeStatsFilters.flasher === "All flashers" || flasherName(record.flasherId) === activeStatsFilters.flasher)
  );
}

export function filterRecordsByStats(records) {
  return records.filter(recordMatchesStatsFilters);
}

export function filteredCatchRecordsForTrip(trip) {
  return filterRecordsByStats(catchRecords([trip]));
}

export function scopedTripFish(trip) {
  return filteredCatchRecordsForTrip(trip).reduce((sum, catchItem) => sum + fishCount(catchItem), 0);
}

export function scopedCatchRate(trip) {
  const hours = tripHours(trip);
  return hours > 0 ? scopedTripFish(trip) / hours : 0;
}

export function filterGearRecordsByStats(records) {
  return records.filter((record) => {
    if (activeStatsFilters.species !== "All species" && record.source !== "catch") return false;
    return recordMatchesStatsFilters(record);
  });
}
