import { html, joinHtml, setHtml } from "./html.js";
import { sortIndicator } from "./sort-indicator.js";
import { renderExperiments } from "./experiments.js";
import { renderHistorical } from "./historical.js";
import { renderPeople } from "./people.js";
import { weatherFrontLabel, weatherFrontOptions, weatherFrontValue } from "./weather-front.js";
import { activeStatsFilters, defaultStatsFilters, state, ui } from "./app-state.js";
import { isRunningTrip, locationNames, optionChoices, optionLabels, tripNeedsReview, tripTitleWithSpecies } from "./app-normalization.js";
import { unitSymbol } from "./app-units.js";
import { els } from "./app-elements.js";
import { isVideoMedia, mediaMarkup, previewImage } from "./app-media.js";
import { populateLocationSelect } from "./locations.js";
import { syncUnitLabels } from "./settings.js";
import { populateTripExpeditionSelect, renderExpeditions } from "./expeditions.js";
import { mergePeople, tripIntent, tripRatingClass, tripRatingLabel, tripRatingValue } from "./trip-editor.js";
import { updateAllRowSummaries } from "./trip-rows.js";
import { flasherName, lureName } from "./gear-core.js";
import { lureNameWithBaitType } from "./bait-lures.js";
import { renderGearLibrary } from "./gear-inventory.js";
import { resolveTripLineRecord } from "./trolling-spread.js";
import { statsMonthNames } from "./stats-calendar.js";
import { catchQuantity, statsDateOptions, usedStatsMethods } from "./stats-workbench-model.js";
import { calculateHours, parseFirstNumber, renderAdvancedStats } from "./stats.js";
import { renderPersonalBests } from "./personal-bests.js";
import { locale, translate } from "./language.js";

const ANYTHING_TARGET_SPECIES = "Anything";

function isAnythingTargetSpecies(value) {
  return String(value || "").trim().toLocaleLowerCase() === ANYTHING_TARGET_SPECIES.toLocaleLowerCase();
}

function sortSpeciesNames(species) {
  return [...species].sort((a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: "base" }));
}

export function targetSpeciesOptions(options = state.species) {
  return [ANYTHING_TARGET_SPECIES, ...catchSpeciesOptions(options)];
}

export function catchSpeciesOptions(options = state.species) {
  const species = (Array.isArray(options) ? options : []).filter((item) => !isAnythingTargetSpecies(item));
  return sortSpeciesNames(species);
}


const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric", year: "numeric" });
const SUMMARY_NUMBER_FORMATTER = new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 });

export function formatDate(value) {
  if (!value) return "";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? "Invalid Date" : SHORT_DATE_FORMATTER.format(date);
}

export function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function totalCaught(trip) {
  return (trip.catches || []).reduce((sum, catchItem) => sum + fishCount(catchItem), 0);
}

export function totalWeight(trip) {
  return (trip.catches || []).reduce((sum, catchItem) => sum + catchWeight(catchItem), 0);
}

export function catchWeight(catchItem) {
  const weight = parseFirstNumber(catchItem?.weight);
  return weight ? weight * fishCount(catchItem) : 0;
}

export function fishCount(catchItem) {
  return catchItem ? catchQuantity(catchItem) : 0;
}

export function catchRate(trip) {
  const hours = tripHours(trip);
  return hours > 0 ? totalCaught(trip) / hours : 0;
}

export function tripHours(trip) {
  const calculated = calculateHours(trip.launchTime || trip.linesSetTime, trip.linesPulledTime);
  if (calculated) return Math.max(0, calculated - number(trip.idleHours));
  return number(trip.hours);
}

export function tripStartMinutes(trip) {
  const match = String(trip?.launchTime || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  return (Number(match[1]) * 60) + Number(match[2]);
}

export function compareTripsByDateTime(a, b, direction = "desc") {
  const dateCompare = String(a.date || "").localeCompare(String(b.date || ""));
  if (dateCompare) return direction === "asc" ? dateCompare : -dateCompare;

  const aStart = tripStartMinutes(a);
  const bStart = tripStartMinutes(b);
  if (aStart === null && bStart === null) return 0;
  if (aStart === null) return 1;
  if (bStart === null) return -1;
  return direction === "asc" ? aStart - bStart : bStart - aStart;
}

export function dateKeyToDayNumber(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey || "")) return null;
  const [year, month, day] = dateKey.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
}

export function todayDayNumber() {
  const today = new Date();
  return Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86400000);
}

export function uniqueSortedTripDays(trips) {
  return [...new Set(trips.map((trip) => trip.date).filter((date) => dateKeyToDayNumber(date) !== null))]
    .map((date) => dateKeyToDayNumber(date))
    .sort((a, b) => a - b);
}

export function longestConsecutiveRun(dayNumbers) {
  let longest = 0;
  let current = 0;
  let previous = null;

  dayNumbers.forEach((dayNumber) => {
    current = previous !== null && dayNumber === previous + 1 ? current + 1 : 1;
    longest = Math.max(longest, current);
    previous = dayNumber;
  });

  return longest;
}

export function fishingDateMetrics(trips, hasCatch = (trip) => totalCaught(trip) > 0) {
  const today = todayDayNumber();
  const tripDays = uniqueSortedTripDays(trips).filter(day => day <= today);
  const catchDays = uniqueSortedTripDays(trips.filter(hasCatch)).filter(day => day <= today);
  const lastTripDay = tripDays.at(-1);
  const lastCatchDay = catchDays.at(-1);

  let longestNoCatchRun = null;
  if (tripDays.length && !catchDays.length) {
    longestNoCatchRun = Math.max(0, today - tripDays[0]);
  } else if (catchDays.length) {
    longestNoCatchRun = Math.max(0, catchDays[0] - tripDays[0]);
    catchDays.forEach((dayNumber, index) => {
      const nextCatchDay = catchDays[index + 1] ?? today;
      longestNoCatchRun = Math.max(longestNoCatchRun, nextCatchDay - dayNumber);
    });
  }

  return {
    daysSinceLastTrip: lastTripDay === undefined ? null : Math.max(0, today - lastTripDay),
    daysSinceLastCatch: lastCatchDay === undefined ? null : Math.max(0, today - lastCatchDay),
    longestFishingStreak: longestConsecutiveRun(tripDays),
    longestNoCatchRun
  };
}

export function countBy(items, getKey, getCount = () => 1) {
  return items.reduce((map, item) => {
    const key = getKey(item);
    if (!key) return map;
    map.set(key, (map.get(key) || 0) + getCount(item));
    return map;
  }, new Map());
}

export function topEntries(map, limit = 4) {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

export function renderBars(container, entries) {
  setHtml(container, html``);
  if (!entries.length) {
    setHtml(container, html`<p class="muted">${translate("No data yet")}</p>`);
    return;
  }

  const max = Math.max(...entries.map(([, count]) => count));
  entries.forEach(([label, count]) => {
    const row = document.createElement("div");
    row.className = "bar-item";
    setHtml(row, html`
      <div class="bar-meta"><span>${label}</span><strong>${count}</strong></div>
      <div class="bar-track"><div class="bar-fill" style="width:${(count / max) * 100}%"></div></div>
    `);
    container.append(row);
  });
}

export function renderStats() {
  const allCatches = state.trips.flatMap((trip) => (trip.catches || []).map((catchItem) => resolveTripLineRecord({ ...catchItem, trip })));
  const fish = state.trips.reduce((sum, trip) => sum + totalCaught(trip), 0);
  const hours = state.trips.reduce((sum, trip) => sum + tripHours(trip), 0);
  const totalFishWeight = state.trips.reduce((sum, trip) => sum + totalWeight(trip), 0);
  const waterbodies = new Set(state.trips.map((trip) => trip.location).filter(Boolean));
  const dateMetrics = fishingDateMetrics(state.trips);

  els.statTrips.textContent = SUMMARY_NUMBER_FORMATTER.format(state.trips.length);
  els.statFish.textContent = SUMMARY_NUMBER_FORMATTER.format(fish);
  els.statHours.textContent = SUMMARY_NUMBER_FORMATTER.format(hours);
  els.statWaterbodies.textContent = SUMMARY_NUMBER_FORMATTER.format(waterbodies.size);
  els.statCatchRate.textContent = SUMMARY_NUMBER_FORMATTER.format(hours ? fish / hours : 0);
  els.statPoundsPerHour.textContent = SUMMARY_NUMBER_FORMATTER.format(hours ? totalFishWeight / hours : 0);
  if (els.statWeightPerHourLabel) els.statWeightPerHourLabel.textContent = `${unitSymbol("fishWeight")} / ${translate("Hour")}`;
  els.statDaysSinceTrip.textContent = dateMetrics.daysSinceLastTrip == null ? "-" : SUMMARY_NUMBER_FORMATTER.format(dateMetrics.daysSinceLastTrip);

  const speciesCounts = countBy(allCatches, (item) => item.species, fishCount);
  const lureCounts = countBy(allCatches, (item) => lureName(item.lureId), fishCount);
  renderBars(els.speciesBars, topEntries(speciesCounts));
  renderBars(els.lureBars, topEntries(lureCounts));
}

export function renderBrandSpotlight() {
  if (ui.brandSpotlightTimer) {
    clearInterval(ui.brandSpotlightTimer);
    ui.brandSpotlightTimer = null;
  }

  const shufflePhotos = (items) => {
    const shuffled = [...items];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }
    return shuffled;
  };

  const photos = shufflePhotos(state.trips
    .flatMap((trip) => {
      const tripTitle = trip.title || trip.location || "Trip photo";
      const notePhotos = (trip.notePhotos || []).map((photo) => ({
        ...photo,
        tripTitle,
        spotlightTitle: photo.caption || "",
        date: trip.date
      }));
      const catchPhotos = (trip.catches || []).flatMap((catchItem) => (catchItem.photos || []).map((photo) => ({
        ...photo,
        tripTitle,
        spotlightTitle: photo.caption || "",
        date: trip.date
      })));
      return [...notePhotos, ...catchPhotos];
    })
    .filter((photo) => previewImage(photo) && !isVideoMedia(photo)));

  if (!photos.length) {
    els.brandSpotlight.parentElement?.classList.add("is-empty");
    setHtml(els.brandSpotlight, "");
    return;
  }

  els.brandSpotlight.parentElement?.classList.remove("is-empty");
  setHtml(els.brandSpotlight, html`
    <div class="spotlight-slides">
      ${joinHtml(photos.map((photo, index) => html`
        <figure class="spotlight-slide ${index === 0 ? "is-active" : ""}">
          ${mediaMarkup(photo)}
          ${photo.spotlightTitle ? html`
            <figcaption>
              <strong>${photo.spotlightTitle}</strong>
            </figcaption>
          ` : ""}
        </figure>
      `), "")}
    </div>
  `);

  if (photos.length < 2) return;

  let activeIndex = 0;
  const slides = [...els.brandSpotlight.querySelectorAll(".spotlight-slide")];
  ui.brandSpotlightTimer = setInterval(() => {
    slides[activeIndex]?.classList.remove("is-active");
    activeIndex = (activeIndex + 1) % slides.length;
    slides[activeIndex]?.classList.add("is-active");
  }, 4200);
}

export function renderFilters() {
  if (els.weatherFrontFilter) {
    const selected = els.weatherFrontFilter.value || "all";
    const options = [{ value: "all", label: "All fronts" }, { value: "unclassified", label: "Unclassified" }, ...weatherFrontOptions];
    setHtml(els.weatherFrontFilter, joinHtml(options.map((option) => html`<option value="${option.value}" ${option.value === selected ? "selected" : ""}>${translate(option.label)}</option>`), ""));
  }
  const targets = ["All targets", ...new Set(state.trips.map((trip) => trip.targetSpecies).filter(Boolean))];
  const selectedTarget = els.targetFilter.value || "All targets";
  setHtml(els.targetFilter, joinHtml(targets.map((target, index) => html`<option value="${target}" ${target === selectedTarget ? "selected" : ""}>${index === 0 ? translate("All targets") : translate(target)}</option>`), ""));

  const uniqueNames = (values) => [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))]
    .sort((first, second) => first.localeCompare(second, undefined, { sensitivity: "base" }));
  const locationOptions = uniqueNames([
    ...state.locations.map((location) => location.name),
    ...state.trips.map((trip) => trip.location)
  ]);
  const selectedLocation = els.locationFilter?.value || "";
  if (els.locationFilter) {
    setHtml(els.locationFilter, html`<option value="">${translate("All locations")}</option>${joinHtml(locationOptions.map((location) => (
      html`<option value="${location}" ${location === selectedLocation ? "selected" : ""}>${location}</option>`
    )), "")}`);
  }

  const launchOptions = uniqueNames([
    ...state.locations.flatMap((location) => (location.launches || []).map((launch) => launch.name)),
    ...state.trips.map((trip) => trip.launch)
  ]);
  const selectedLaunch = els.launchFilter?.value || "";
  if (els.launchFilter) {
    setHtml(els.launchFilter, html`<option value="">${translate("All areas")}</option>${joinHtml(launchOptions.map((launch) => (
      html`<option value="${launch}" ${launch === selectedLaunch ? "selected" : ""}>${launch}</option>`
    )), "")}`);
  }

  const methods = ["All methods", ...new Set([...state.methods, ...state.trips.map((trip) => trip.method)].filter(Boolean))];
  const selectedMethod = methods.includes(els.methodFilter.value) ? els.methodFilter.value : "All methods";
  setHtml(els.methodFilter, joinHtml(methods.map((method, index) => html`<option value="${method}" ${method === selectedMethod ? "selected" : ""}>${index === 0 ? translate("All methods") : translate(method)}</option>`), ""));

  const years = ["All years", ...new Set(state.trips.map((trip) => new Date(`${trip.date}T12:00:00`).getFullYear()).filter(Boolean))].sort((a, b) => {
    if (a === "All years") return -1;
    if (b === "All years") return 1;
    return b - a;
  });
  const selectedYear = els.yearFilter.value || "All years";
  setHtml(els.yearFilter, joinHtml(years.map((year, index) => html`<option value="${year}" ${String(year) === selectedYear ? "selected" : ""}>${index === 0 ? translate("All years") : year}</option>`), ""));

  if (els.monthFilter) {
    const months = ["All months", ...Array.from({ length: 12 }, (_, index) => (
      new Intl.DateTimeFormat(locale(), { month: "long" }).format(new Date(2020, index, 1))
    ))];
    const selectedMonth = els.monthFilter.value || "All months";
    setHtml(els.monthFilter, joinHtml(months.map((month, index) => {
      const value = index === 0 ? "All months" : String(index);
      return html`<option value="${value}" ${value === selectedMonth ? "selected" : ""}>${index === 0 ? translate("All months") : month}</option>`;
    }), ""));
  }
}

export function restoreStatsFilters(methods = ["All methods", ...usedStatsMethods(state.trips)]) {
  if (window.location.pathname.replace(/\/$/, "").toLowerCase() !== "/stats") return;
  const params = new URLSearchParams(window.location.search);
  ui.statsExpeditionId = params.get("expedition") || "";
  const legacyKeys = ["range","from","to","method","sort","minTrips","minHours","nonzero","outcome","compare","subtypeType","split","show",...Object.keys(defaultStatsFilters)];
  const tab = params.get("tab");
  ui.statsAdvancedOpen = params.has("advanced") ? params.get("advanced") === "1"
    : tab === "advanced" || (!tab && legacyKeys.some(key => params.has(key)));
  const range = params.get("range"), method = params.get("method");
  ui.activeStatsDateRange = statsDateOptions(state.trips).some(o => o.id === range) ? range : "all";
  ui.statsDateFrom = ui.activeStatsDateRange === "custom" ? params.get("from") || "" : "";
  ui.statsDateTo = ui.activeStatsDateRange === "custom" ? params.get("to") || "" : "";
  ui.activeStatsMethod = methods.includes(method) ? method : "All methods";
  ui.activeStatsSort = params.get("sort") || "fishPerHour";
  ui.activeStatsMinTrips = Math.max(0, Math.floor(Number(params.get("minTrips")) || 0));
  ui.activeStatsMinHours = Math.max(0, Number(params.get("minHours")) || 0);
  ui.activeStatsHideEmpty = params.get("nonzero") === "1";
  ui.activeStatsIncludeLost = params.get("outcome") === "strikes";
  ui.activeStatsCompareBy = params.get("compare") || "";
  ui.activeStatsLureSubtypeType = params.get("subtypeType") || "";
  ui.activeStatsCompareSplit = params.get("split") || "";
  ui.activeStatsCompareMetric = params.get("show") || (params.get("outcome") === "strikes" ? "strikesPerHour" : params.get("sort") || "");
  Object.keys(activeStatsFilters).forEach((key) => {
    activeStatsFilters[key] = params.get(key) || defaultStatsFilters[key];
  });
  if (els.statsSortFilter) els.statsSortFilter.value = ui.activeStatsSort;
  if (els.statsMinTripsInput) els.statsMinTripsInput.value = ui.activeStatsMinTrips;
  if (els.statsMinHoursInput) els.statsMinHoursInput.value = ui.activeStatsMinHours;
  if (els.statsIncludeLostToggle) els.statsIncludeLostToggle.checked = ui.activeStatsIncludeLost;
}

export function renderStatsMethodFilter() {
  const methods = ["All methods", ...usedStatsMethods(state.trips)];
  restoreStatsFilters(methods);
  if (!methods.includes(ui.activeStatsMethod)) ui.activeStatsMethod = "All methods";
  setHtml(els.statsMethodFilter, joinHtml(methods.map((method) => (
    html`<option value="${method}" ${method === ui.activeStatsMethod ? "selected" : ""}>${method === "All methods" ? translate(method) : method}</option>`
  )), ""));

  const speciesNames = new Set([...catchSpeciesOptions(), ...state.trips.flatMap((trip) => [
    ...(trip.catches || []).map((catchItem) => catchItem.species),
    ...(trip.lostFish || []).map((fish) => fish.possibleSpecies || fish.species)
  ])]);
  const species = ["All species", ...sortSpeciesNames([...speciesNames].filter(Boolean))];
  if (!species.includes(activeStatsFilters.species)) activeStatsFilters.species = "All species";
  setHtml(els.statsSpeciesFilter, joinHtml(species.map((item) => (
    html`<option value="${item}" ${item === activeStatsFilters.species ? "selected" : ""}>${translate(item)}</option>`
  )), ""));

  const people = ["All people", ...mergePeople(
    state.people,
    state.trips.flatMap((trip) => trip.people || [])
  ).map((person) => person.name)];
  if (!people.includes(activeStatsFilters.person)) activeStatsFilters.person = "All people";
  const peopleOptions = joinHtml(people.map((item) => (
    html`<option value="${item}" ${item === activeStatsFilters.person ? "selected" : ""}>${item === "All people" ? translate(item) : item}</option>`
  )), "");
  setHtml(els.statsPersonFilter, peopleOptions);
  setHtml(els.leaderboardPersonFilter, peopleOptions);

  const locations = ["All locations", ...new Set([...locationNames(), ...state.trips.map((trip) => trip.location)].filter(Boolean))];
  if (!locations.includes(activeStatsFilters.location)) activeStatsFilters.location = "All locations";
  setHtml(els.statsLocationFilter, joinHtml(locations.map((item) => (
    html`<option value="${item}" ${item === activeStatsFilters.location ? "selected" : ""}>${item === "All locations" ? translate(item) : item}</option>`
  )), ""));

  const launches = ["All areas", ...new Set(state.trips.map((trip) => trip.launch).filter(Boolean))];
  if (!launches.includes(activeStatsFilters.launch)) activeStatsFilters.launch = "All areas";
  setHtml(els.statsLaunchFilter, joinHtml(launches.map((item) => (
    html`<option value="${item}" ${item === activeStatsFilters.launch ? "selected" : ""}>${item === "All areas" ? translate(item) : item}</option>`
  )), ""));

  const lures = ["All lures", ...state.lures.map(lureNameWithBaitType).filter(Boolean)];
  if (!lures.includes(activeStatsFilters.lure)) activeStatsFilters.lure = "All lures";
  setHtml(els.statsLureFilter, joinHtml(lures.map((item) => (
    html`<option value="${item}" ${item === activeStatsFilters.lure ? "selected" : ""}>${item === "All lures" ? translate(item) : item}</option>`
  )), ""));

  const flashers = ["All flashers", ...state.flashers.map((flasher) => flasher.name).filter(Boolean)];
  if (!flashers.includes(activeStatsFilters.flasher)) activeStatsFilters.flasher = "All flashers";
  setHtml(els.statsFlasherFilter, joinHtml(flashers.map((item) => (
    html`<option value="${item}" ${item === activeStatsFilters.flasher ? "selected" : ""}>${item === "All flashers" ? translate(item) : item}</option>`
  )), ""));

  const clarity = ["All clarity", ...optionLabels("waterClarities")];
  if (!clarity.includes(activeStatsFilters.waterClarity)) activeStatsFilters.waterClarity = "All clarity";
  setHtml(els.statsWaterClarityFilter, joinHtml(clarity.map((item) => (
    html`<option value="${item}" ${item === activeStatsFilters.waterClarity ? "selected" : ""}>${item === "All clarity" ? translate(item) : item}</option>`
  )), ""));

  const weather = ["All weather", ...optionLabels("weatherTypes")];
  if (!weather.includes(activeStatsFilters.weather)) activeStatsFilters.weather = "All weather";
  setHtml(els.statsWeatherFilter, joinHtml(weather.map((item) => (
    html`<option value="${item}" ${item === activeStatsFilters.weather ? "selected" : ""}>${translate(item)}</option>`
  )), ""));

  const months = ["All months", ...statsMonthNames];
  if (!months.includes(activeStatsFilters.month)) activeStatsFilters.month = "All months";
  setHtml(els.statsMonthFilter, joinHtml(months.map((item) => (
    html`<option value="${item}" ${item === activeStatsFilters.month ? "selected" : ""}>${item === "All months" ? translate(item) : item}</option>`
  )), ""));

  const ratings = ["All ratings", "Bad", "Mediocre", "Good", "Outstanding"];
  if (!ratings.includes(activeStatsFilters.rating)) activeStatsFilters.rating = "All ratings";
  setHtml(els.statsRatingFilter, joinHtml(ratings.map((item) => (
    html`<option value="${item}" ${item === activeStatsFilters.rating ? "selected" : ""}>${translate(item)}</option>`
  )), ""));
}

export function filteredTrips() {
  const query = els.searchInput.value.trim().toLowerCase();
  const locationFilter = els.locationFilter?.value || "";
  const launchFilter = els.launchFilter?.value || "";
  const target = els.targetFilter.value;
  const method = els.methodFilter.value;
  const year = els.yearFilter.value;
  const month = els.monthFilter?.value || "All months";
  const front = els.weatherFrontFilter?.value || "all";

  const trips = state.trips.filter((trip) => {
    const haystack = [
      tripTitleWithSpecies(trip, state.trips),
      trip.location,
      trip.launch,
      trip.targetSpecies,
      trip.method,
      trip.intent,
      tripRatingLabel(tripRatingValue(trip)),
      trip.waterClarity,
      ...(trip.people || []).map((person) => person.name),
      trip.notes,
      trip.weather,
      weatherFrontLabel(weatherFrontValue(trip)),
      trip.structure,
      trip.structureType,
      ...(trip.catches || []).flatMap((catchItem) => {
        const record = resolveTripLineRecord({ ...catchItem, trip });
        return [record.species, record.notes, lureName(record.lureId), flasherName(record.flasherId)];
      }),
      ...(trip.lostFish || []).flatMap((fish) => {
        const record = resolveTripLineRecord({ ...fish, trip });
        return [record.possibleSpecies, record.species, record.notes, lureName(record.lureId), flasherName(record.flasherId)];
      })
    ].join(" ").toLowerCase();

    const matchesQuery = !query || haystack.includes(query);
    const locationRecord = state.locations.find((location) => location.id === trip.locationId)
      || state.locations.find((location) => String(location.name || "").toLocaleLowerCase() === String(trip.location || "").trim().toLocaleLowerCase());
    const launchRecord = (locationRecord?.launches || []).find((launch) => launch.id === trip.launchId)
      || (locationRecord?.launches || []).find((launch) => String(launch.name || "").toLocaleLowerCase() === String(trip.launch || "").trim().toLocaleLowerCase());
    const tripLocation = String(trip.location || locationRecord?.name || "").trim();
    const tripLaunch = String(trip.launch || launchRecord?.name || "").trim();
    const matchesLocation = !locationFilter || tripLocation.toLocaleLowerCase() === locationFilter.toLocaleLowerCase();
    const matchesLaunch = !launchFilter || tripLaunch.toLocaleLowerCase() === launchFilter.toLocaleLowerCase();
    const matchesTarget = target === "All targets" || trip.targetSpecies === target;
    const matchesMethod = method === "All methods" || trip.method === method;
    const tripDate = new Date(`${trip.date}T12:00:00`);
    const matchesYear = year === "All years" || String(tripDate.getFullYear()) === year;
    const matchesMonth = month === "All months" || String(tripDate.getMonth() + 1) === month;
    const tripFront = weatherFrontValue(trip);
    const matchesFront = front === "all" || (front === "unclassified" ? !tripFront : tripFront === front);
    return matchesQuery && matchesLocation && matchesLaunch && matchesTarget && matchesMethod && matchesYear && matchesMonth && matchesFront;
  });

  return trips.sort(compareTripsByActiveSort);
}

export function textTripSortValue(trip, key) {
  const values = {
    location: trip.location,
    launch: trip.launch,
    title: tripTitleWithSpecies(trip, state.trips),
    method: trip.method,
    target: trip.targetSpecies
  };
  return String(values[key] || "").toLowerCase();
}

export function compareTripText(a, b, key, direction) {
  const result = textTripSortValue(a, key).localeCompare(textTripSortValue(b, key));
  return (direction === "desc" ? -result : result) || compareTripsByDateTime(a, b, "desc");
}

export function compareTripNumber(a, b, getValue, direction) {
  const result = Number(getValue(a)) - Number(getValue(b));
  return (direction === "desc" ? -result : result) || compareTripsByDateTime(a, b, "desc");
}

export function compareTripsByActiveSort(a, b) {
  const sort = ui.activeTripSort || { key: "date", direction: "desc" };
  switch (sort.key) {
    case "location":
    case "launch":
    case "title":
    case "method":
    case "target":
      return compareTripText(a, b, sort.key, sort.direction);
    case "date":
      return compareTripsByDateTime(a, b, sort.direction);
    case "hours":
      return compareTripNumber(a, b, tripHours, sort.direction);
    case "caught":
      return compareTripNumber(a, b, totalCaught, sort.direction);
    case "catchRate":
      return compareTripNumber(a, b, catchRate, sort.direction);
    default:
      return compareTripsByDateTime(a, b, "desc");
  }
}

export function tripSortFromSelect(value) {
  const sorts = {
    "date-desc": { key: "date", direction: "desc" },
    "date-asc": { key: "date", direction: "asc" },
    "catch-rate-desc": { key: "catchRate", direction: "desc" },
    "caught-desc": { key: "caught", direction: "desc" },
    "hours-desc": { key: "hours", direction: "desc" }
  };
  return sorts[value] || sorts["date-desc"];
}

export function tripSortSelectValue(sort = ui.activeTripSort) {
  const key = `${sort?.key || "date"}-${sort?.direction || "desc"}`;
  const values = {
    "date-desc": "date-desc",
    "date-asc": "date-asc",
    "catchRate-desc": "catch-rate-desc",
    "caught-desc": "caught-desc",
    "hours-desc": "hours-desc"
  };
  return values[key] || "custom";
}

export function tripHeaderSortButton(key, label) {
  const active = ui.activeTripSort?.key === key;
  const direction = ui.activeTripSort?.direction === "asc" ? "asc" : "desc";
  const ariaSort = active ? (direction === "asc" ? "ascending" : "descending") : "none";
  return html`<button class="table-sort-button${active ? " is-active" : ""}" type="button" data-trip-sort="${key}" aria-sort="${ariaSort}"><span>${translate(label)}</span>${active ? sortIndicator : ""}</button>`;
}

export function renderTrips() {
  const trips = filteredTrips();
  const sortValue = tripSortSelectValue();
  els.sortSelect.value = sortValue;
  setHtml(els.tripTable, html`
    <div class="table-row header">
      ${tripHeaderSortButton("date", "Date")}
      ${tripHeaderSortButton("location", "Location")}
      ${tripHeaderSortButton("title", "Title")}
      ${tripHeaderSortButton("target", "Target")}
      ${tripHeaderSortButton("method", "Method")}
      ${tripHeaderSortButton("hours", "Hours")}
      ${tripHeaderSortButton("caught", "Fish")}
      ${tripHeaderSortButton("catchRate", "Rate")}
    </div>
  `);

  trips.forEach((trip) => {
    const row = document.createElement("div");
    row.className = `table-row${trip.isDraft ? " is-draft" : ""}`;
    row.dataset.viewTrip = trip.id;
    setHtml(row, html`
      <span>${formatDate(trip.date)}</span>
      <span class="trip-location-cell">
        <button class="location-link" type="button">${trip.location}</button>
        ${trip.launch ? html`<small>${trip.launch}</small>` : ""}
      </span>
      <span>
        ${tripNeedsReview(trip) ? html`<span class="trip-review-dot" role="img" aria-label="${translate("Needs final review")}" title="${translate("Needs final review")}"></span>` : ""}
        ${tripTitleWithSpecies(trip, state.trips)}
      </span>
      <span class="trip-pill-stack">
        <span class="trip-target-text">${trip.targetSpecies}</span>
        ${tripIntent(trip) === "experimental" ? html`<span class="intent-pill experimental">${translate("Experimental")}</span>` : ""}
        ${!isRunningTrip(trip) ? html`<span class="rating-pill ${tripRatingClass(tripRatingValue(trip))}">${translate(tripRatingLabel(tripRatingValue(trip)))}</span>` : ""}
      </span>
      <span class="method-pill">${translate(trip.method || "Unknown")}</span>
      <span>${SUMMARY_NUMBER_FORMATTER.format(tripHours(trip))}</span>
      <span>${totalCaught(trip)}</span>
      <span>${SUMMARY_NUMBER_FORMATTER.format(catchRate(trip))}</span>
    `);
    els.tripTable.append(row);
  });

  els.emptyState.classList.toggle("hidden", trips.length > 0);
}

export function renderSelectOptions() {
  populateLocationSelect();
  populateTripExpeditionSelect();
  populateDatalist(els.personOptions, state.people.map((person) => person.name).filter(Boolean));
  populateOptionSelect(document.querySelector("#targetSpecies"), targetSpeciesOptions(), "Select target species");
  populateOptionSelect(document.querySelector("#method"), optionLabels("methods"), "Select method");
  populateOptionSelect(document.querySelector("#waterClarity"), optionLabels("waterClarities"), "Select water clarity");
  populateOptionSelect(document.querySelector("#weather"), optionLabels("weatherTypes"), "Select weather");
  populateOptionSelect(document.querySelector("#lureType"), optionLabels("lureTypes"), "Select lure type");
  populateOptionSelect(document.querySelector("#flasherType"), state.flasherTypes, "Select flasher type");
  populateOptionSelect(document.querySelector("#lureBladeType"), optionLabels("lureBladeTypes"), "Select blade type");
  populateOptionSelect(document.querySelector("#lureSpoonSize"), optionLabels("lureSpoonSizes"), "Select spoon size");
  populateOptionSelect(document.querySelector("#lureBeadSize"), optionLabels("lureBeadSizes"), "Select bead size");
  populateOptionSelect(document.querySelector("#lureMeatRigType"), optionLabels("meatRigTypes"), "Select meat rig type");
  document.querySelectorAll(".catch-species").forEach((select) => populateOptionSelect(select, catchSpeciesOptions(), "Select species"));
  document.querySelectorAll(".catch-possible-species").forEach((select) => populateOptionSelect(select, catchSpeciesOptions(), "Select possible species"));
  document.querySelectorAll(".catch-presentation").forEach((select) => populateChoiceSelect(select, optionChoices("trollingPresentations"), "Select method"));
  document.querySelectorAll(".catch-direction").forEach((select) => populateOptionSelect(select, optionLabels("trollingDirections"), "Select direction"));
  document.querySelectorAll(".trip-gear-side").forEach((select) => populateChoiceSelect(select, optionChoices("setupLineSides"), "Select side"));
}

export function populateDatalist(datalist, options) {
  if (!datalist) return;
  setHtml(datalist, joinHtml(options.map((item) => html`<option value="${item}"></option>`), ""));
}

export function populateOptionSelect(select, options, placeholder, selectedValue = select?.value || "") {
  if (!select) return;
  const current = selectedValue;
  const normalizedOptions = options.includes(current) || !current ? options : [...options, current];
  setHtml(select, html`<option value="">${translate(placeholder)}</option>${joinHtml(normalizedOptions.map((item) => (
    html`<option value="${item}" ${item === current ? "selected" : ""}>${translate(item)}</option>`
  )), "")}`);
}

export function populateChoiceSelect(select, options, placeholder, selectedValue = "") {
  if (!select) return;
  const current = selectedValue || select.value;
  const normalizedOptions = options.some((item) => item.value === current) || !current
    ? options
    : [...options, { value: current, label: current }];
  setHtml(select, html`<option value="">${translate(placeholder)}</option>${joinHtml(normalizedOptions.map((item) => (
    html`<option value="${item.value}" ${item.value === current ? "selected" : ""}>${translate(item.label)}</option>`
  )), "")}`);
}

export function renderAll() {
  if (document.body.dataset.activeView === "historical") renderHistorical();
  if (document.body.dataset.activeView === "people") renderPeople();
  if (document.body.dataset.activeView === "experiments") renderExperiments();
  renderSelectOptions();
  renderFilters();
  renderStatsMethodFilter();
  renderBrandSpotlight();
  renderStats();
  renderTrips();
  renderExpeditions();
  renderPersonalBests();
  renderAdvancedStats();
  renderGearLibrary();
  syncUnitLabels();
  updateAllRowSummaries();
}
