import { html, joinHtml, setHtml } from "./html.js";
import { sortIndicator } from "./sort-indicator.js";
import { activeStatsFilters, state } from "./app-state.js";
import { previewImage } from "./app-media.js";
import { fishCount } from "./dashboard.js";
import { setupLineMinutes } from "./stats-performance.js";
import { openFlasherInfoDialog, openLureInfoDialog } from "./gear-dialogs.js";
import { openInventoryItemInfo } from "./gear-inventory.js";
import { resolveTripLineRecord } from "./trolling-spread.js";
import { leaderboardTackle, leaderStrengthRows, setupLureIds } from "./stats-workbench-model.js";
import { language, locale, translate } from "./language.js";

const leaderboardSorts = new Map();
const defaultLeaderboardSort = { key: "rank", direction: "asc" };

export function leaderboardRate(landed, lost) {
  const opportunities = landed + lost;
  return opportunities ? (landed / opportunities) * 100 : 0;
}

export function finalizeLeaderboardRows(rows, { shareGroup = () => "all" } = {}) {
  const attributedCatches = new Map();
  rows.forEach((row) => {
    const group = shareGroup(row);
    attributedCatches.set(group, (attributedCatches.get(group) || 0) + row.landed);
  });
  return rows
    .map((row) => {
      const catchesInGroup = attributedCatches.get(shareGroup(row)) || 0;
      return {
        ...row,
        trips: row.tripIds.size,
        landingRate: leaderboardRate(row.landed, row.lost),
        catchShare: catchesInGroup ? (row.landed / catchesInGroup) * 100 : 0,
        catchesPerTrip: row.tripIds.size ? row.landed / row.tripIds.size : 0
      };
    })
    .map(({ tripIds, minutes, ...row }) => ({
      ...row,
      ...(row.gearType ? { fishPerHour: minutes > 0 ? (row.landed * 60) / minutes : null } : {})
    }))
    .sort((first, second) => (
      second.landed - first.landed
      || second.landingRate - first.landingRate
      || second.catchesPerTrip - first.catchesPerTrip
      || second.trips - first.trips
      || first.name.localeCompare(second.name)
    ));
}

export function leaderboardGearName(item, type, collections) {
  const fallbackByType = {
    lure: "Unnamed lure",
    flasher: "Unnamed flasher",
    rod: "Unnamed rod",
    reel: "Unnamed reel",
    combo: "Rod and reel combo"
  };
  if (type === "combo") {
    if (item.shortName) return String(item.shortName);
    const rod = (collections.rods || []).find((candidate) => String(candidate.id) === String(item.rodId));
    const reel = (collections.reels || []).find((candidate) => String(candidate.id) === String(item.reelId));
    const parts = [
      rod ? leaderboardGearName(rod, "rod", collections) : "",
      reel ? leaderboardGearName(reel, "reel", collections) : ""
    ].filter(Boolean);
    if (parts.length) return parts.join(" + ");
  }
  return [item.brand, item.name]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .join(" ")
    || String(item.shortName || fallbackByType[type] || "Fishing gear");
}

export function fishingGearLeaderboardRows(trips = [], collections = {}, { recordFilter = () => true, lineFilter = () => true } = {}) {
  const gearTypes = [
    { collection: "lures", type: "lure", field: "lureId", label: "Lure" },
    { collection: "flashers", type: "flasher", field: "flasherId", label: "Flasher" },
    { collection: "rods", type: "rod", field: "rodId", label: "Rod" },
    { collection: "reels", type: "reel", field: "reelId", label: "Reel" },
    { collection: "rodReelCombos", type: "combo", field: "comboId", label: "Rod + reel combo" }
  ];
  const rowsById = new Map();
  const tackle = leaderboardTackle(collections.rodReelCombos || []);

  gearTypes.forEach(({ collection, type, field, label }) => {
    (collections[collection] || []).forEach((item) => {
      const id = String(item.id || "");
      if (!id) return;
      rowsById.set(`${type}:${id}`, {
        id,
        gearType: type,
        field,
        typeLabel: label,
        name: leaderboardGearName(item, type, collections),
        item,
        landed: 0,
        lost: 0,
        minutes: 0,
        tripIds: new Set()
      });
    });
  });

  trips.forEach((trip, tripIndex) => {
    const tripId = String(trip.id || `trip-${tripIndex}`);
    (trip.gearUsed || []).forEach((line) => {
      if (!lineFilter(line, trip)) return;
      const ids = tackle(line);
      gearTypes.forEach(({ type, field }) => {
        for (const id of type === "lure" ? setupLureIds(line) : [ids[field] ?? line[field]]) {
          const row = rowsById.get(`${type}:${id}`);
          if (!row) continue;
          row.tripIds.add(tripId);
          row.minutes += Math.max(0, setupLineMinutes(line));
        }
      });
    });

    const countRecords = (records, field) => {
      records.forEach((record) => {
        const count = fishCount(record);
        if (!count) return;
        const resolved = typeof resolveTripLineRecord === "function"
          ? resolveTripLineRecord({ ...record, trip })
          : record;
        if (!recordFilter(record, trip, resolved.setupLine)) return;
        const ids = tackle(record, resolved.setupLine);
        gearTypes.forEach(({ type, field: gearField }) => {
          const row = rowsById.get(`${type}:${ids[gearField] ?? resolved[gearField]}`);
          if (!row) return;
          row[field] += count;
          row.tripIds.add(tripId);
        });
      });
    };
    countRecords(trip.catches || [], "landed");
    countRecords(trip.lostFish || [], "lost");
  });

  return finalizeLeaderboardRows(
    [...rowsById.values()],
    { shareGroup: (row) => row.gearType }
  );
}

export function speciesLeaderboardRows(trips = [], { recordFilter = () => true } = {}) {
  const rows = new Map();
  trips.forEach((trip, index) => {
    for (const record of trip.catches || []) {
      const name = String(record.species || "").trim();
      const count = fishCount(record);
      if (!name || !count || !recordFilter(record, trip)) continue;
      const row = rows.get(name) || { name, landed: 0, lost: 0, tripIds: new Set() };
      row.landed += count;
      row.tripIds.add(trip.id || `trip-${index}`);
      rows.set(name, row);
    }
  });
  return finalizeLeaderboardRows([...rows.values()]);
}

export function anglerLeaderboardRows(trips = [], people = [], { recordFilter = () => true } = {}) {
  const rowsById = new Map();
  const ensurePerson = (person) => {
    const id = String(person?.id || "");
    const name = String(person?.name || "").trim();
    if (!id || !name) return null;
    if (!rowsById.has(id)) {
      rowsById.set(id, { id, name, photo: person.photo || null, landed: 0, lost: 0, tripIds: new Set() });
    }
    const row = rowsById.get(id);
    if (!row.photo && person.photo) row.photo = person.photo;
    return row;
  };

  people.forEach(ensurePerson);
  trips.forEach((trip, tripIndex) => {
    const tripId = String(trip.id || `trip-${tripIndex}`);
    const tripPeople = new Map((trip.people || []).map((person) => [String(person.id), person]));
    (trip.people || []).forEach((person) => {
      const row = ensurePerson(person);
      if (row) row.tripIds.add(tripId);
    });

    const countRecords = (records, field) => {
      records.forEach((record) => {
        const count = fishCount(record);
        if (!count) return;
        const resolved = resolveTripLineRecord({ ...record, trip });
        if (!recordFilter(record, trip, resolved.setupLine)) return;
        const personId = String(record.personId || resolved.setupLine?.personId || "");
        const person = people.find((item) => String(item.id) === String(record.personId))
          || tripPeople.get(String(record.personId))
          || people.find((item) => String(item.id) === personId)
          || tripPeople.get(personId);
        const row = ensurePerson(person);
        if (!row) return;
        row[field] += count;
        row.tripIds.add(tripId);
      });
    };
    countRecords(trip.catches || [], "landed");
    countRecords(trip.lostFish || [], "lost");
  });

  return finalizeLeaderboardRows([...rowsById.values()]);
}

export function leaderboardPercent(value) {
  return `${Math.round(value)}%`;
}

export function leaderboardDecimal(value) {
  return Number(value || 0).toLocaleString(locale(), { maximumFractionDigits: 1 });
}

export function leaderboardGearAvatar(row) {
  const source = typeof previewImage === "function"
    ? previewImage(row.item)
    : "";
  if (source) {
    return html`<button class="leaderboard-avatar leaderboard-equipment-avatar leaderboard-preview-button" type="button" data-leaderboard-preview-type="${row.gearType}" data-leaderboard-preview-id="${row.id}" aria-label="${translate("Open details for")} ${row.name}"><img src="${source}" alt=""></button>`;
  }
  return "";
}

export function leaderboardPersonAvatar(row) {
  const source = previewImage(row.photo);
  return source ? html`<span class="leaderboard-avatar"><img src="${source}" alt=""></span>` : "";
}

export function leaderboardEmpty(message, detail) {
  return html`
    <div class="leaderboard-empty">
      <strong>${translate(message)}</strong>
      <span>${translate(detail)}</span>
    </div>
  `;
}

export function bindLeaderboardPreviews() {
  document.addEventListener("click", (event) => {
    const sortButton = event.target.closest("[data-leaderboard-sort]");
    if (sortButton) {
      const listId = sortButton.dataset.leaderboardList;
      const container = document.getElementById(listId);
      if (!container) return;
      const key = sortButton.dataset.leaderboardSort;
      const current = leaderboardSorts.get(listId) || defaultLeaderboardSort;
      const next = key === "rank"
        ? { key, direction: current.key === key && current.direction === "asc" ? "desc" : "asc" }
        : {
          key,
          direction: current.key === key ? (current.direction === "asc" ? "desc" : "asc") : key === "name" ? "asc" : "desc"
        };
      leaderboardSorts.set(listId, next);
      sortLeaderboardList(container, next);
      return;
    }
    const previewButton = event.target.closest("[data-leaderboard-preview-type]");
    if (!previewButton) return;
    const { leaderboardPreviewType: type, leaderboardPreviewId: id } = previewButton.dataset;
    if (!type || !id) return;
    if (type === "lure") {
      const lure = state.lures.find((item) => String(item.id) === id);
      if (lure) openLureInfoDialog(lure, "leaderboard");
      return;
    }
    if (type === "flasher") {
      const flasher = state.flashers.find((item) => String(item.id) === id);
      if (flasher) openFlasherInfoDialog(flasher, "leaderboard");
      return;
    }
    if (typeof openInventoryItemInfo === "function") openInventoryItemInfo(type, id);
  });
}

export function leaderboardRowMarkup(row, rank, kind) {
  const tripsLabel = language() === "fr" ? `${row.trips} ${row.trips === 1 ? "sortie" : "sorties"}` : `${row.trips} trip${row.trips === 1 ? "" : "s"}`;
  const subtitle = tripsLabel;
  const avatar = kind === "gear" ? leaderboardGearAvatar(row) : kind === "angler" ? leaderboardPersonAvatar(row) : "";

  return html`
    <article class="leaderboard-row"
      data-sort-name="${row.name}"
      data-sort-landed="${row.landed}"
      data-sort-lost="${row.lost}"
      data-sort-landing-rate="${row.landingRate}"
      data-sort-fish-per-hour="${row.gearType ? row.fishPerHour ?? "" : ""}"
      data-sort-catch-share="${row.catchShare}"
      data-sort-catches-per-trip="${row.catchesPerTrip}"
      data-sort-trips="${row.trips}"
      style="--leaderboard-delay: ${Math.min(rank, 8) * 35}ms">
      <span class="leaderboard-rank" aria-label="${translate("Rank")} ${rank}">${String(rank).padStart(2, "0")}</span>
      <div class="leaderboard-identity${avatar ? "" : " leaderboard-identity--text-only"}">
        ${avatar}
        <div>
          <strong>${row.name}</strong>
          ${subtitle ? html`<span>${subtitle}</span>` : ""}
        </div>
      </div>
      <div class="leaderboard-performance">
        <div class="leaderboard-metrics${row.gearType ? "" : ` leaderboard-metrics--${kind}`}">
          <div><strong>${row.landed}</strong></div>
          ${kind === "species" ? "" : html`<div><strong>${row.lost}</strong></div>
          <div><strong>${leaderboardPercent(row.landingRate)}</strong></div>`}
          ${row.gearType ? html`<div><strong>${row.fishPerHour === null ? "—" : leaderboardDecimal(row.fishPerHour)}</strong></div>` : ""}
          <div><strong>${leaderboardPercent(row.catchShare)}</strong></div>
          <div><strong>${leaderboardDecimal(row.catchesPerTrip)}</strong></div>
        </div>
      </div>
    </article>
  `;
}

function leaderboardSortButton(listId, key, label, sort) {
  const active = sort.key === key;
  const direction = sort.direction === "asc" ? "ascending" : "descending";
  const translatedLabel = translate(label);
  const ariaLabel = language() === "fr"
    ? active ? `${translatedLabel}, ${translate(direction === "ascending" ? "sorted ascending" : "sorted descending")}` : `${translate("Sort by")} ${translatedLabel}`
    : active ? `${translatedLabel}, sorted ${direction}` : `Sort by ${translatedLabel}`;
  return html`
    <button type="button" class="leaderboard-sort" data-leaderboard-list="${listId}" data-leaderboard-sort="${key}"
      aria-label="${ariaLabel}" aria-pressed="${active}" ${active ? html`data-sort-direction="${direction}"` : ""}>
      <span>${translatedLabel}</span>${sortIndicator}
    </button>
  `;
}

function leaderboardColumnsMarkup(listId, itemLabel, kind, sort) {
  const translatedItemLabel = translate(itemLabel);
  const metrics = [["landed", "Landed"]];
  if (kind !== "species") metrics.push(["lost", "Lost"], ["landingRate", "Landing rate"]);
  if (kind === "gear") metrics.push(["fishPerHour", "Fish / hr"]);
  metrics.push(["catchShare", "Catch share"], ["catchesPerTrip", "Catches / trip"]);

  return html`
    <div class="leaderboard-columns" role="group" aria-label="${language() === "fr" ? `Colonnes triables du classement : ${translatedItemLabel}` : `Sortable ${itemLabel} leaderboard columns`}">
      ${leaderboardSortButton(listId, "rank", "Rank", sort)}
      ${leaderboardSortButton(listId, "name", itemLabel, sort)}
      <div class="leaderboard-column-metrics${kind === "gear" ? "" : ` leaderboard-column-metrics--${kind}`}" role="group" aria-label="${translate("Sort by statistics")}">
        ${joinHtml(metrics.map(([key, label]) => leaderboardSortButton(listId, key, label, sort)))}
      </div>
    </div>
  `;
}

function leaderboardSortNumber(row, key) {
  const value = row.dataset[`sort${key[0].toUpperCase()}${key.slice(1)}`];
  if (value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function compareLeaderboardRows(first, second, sort) {
  const firstName = first.dataset.sortName || "";
  const secondName = second.dataset.sortName || "";
  if (sort.key === "rank") {
    const comparison = leaderboardSortNumber(second, "landed") - leaderboardSortNumber(first, "landed")
      || leaderboardSortNumber(second, "landingRate") - leaderboardSortNumber(first, "landingRate")
      || leaderboardSortNumber(second, "catchesPerTrip") - leaderboardSortNumber(first, "catchesPerTrip")
      || leaderboardSortNumber(second, "trips") - leaderboardSortNumber(first, "trips")
      || firstName.localeCompare(secondName);
    return sort.direction === "asc" ? comparison : -comparison;
  }
  if (sort.key === "name") {
    const comparison = firstName.localeCompare(secondName);
    return (sort.direction === "asc" ? comparison : -comparison) || firstName.localeCompare(secondName);
  }

  const firstValue = leaderboardSortNumber(first, sort.key);
  const secondValue = leaderboardSortNumber(second, sort.key);
  if (firstValue === null && secondValue !== null) return 1;
  if (secondValue === null && firstValue !== null) return -1;
  if (firstValue === null && secondValue === null) return firstName.localeCompare(secondName);
  const comparison = firstValue - secondValue;
  return (sort.direction === "asc" ? comparison : -comparison) || firstName.localeCompare(secondName);
}

function sortLeaderboardList(container, sort) {
  const rows = [...container.querySelectorAll(":scope > .leaderboard-row")];
  rows.sort((first, second) => compareLeaderboardRows(first, second, sort));
  rows.forEach((row, index) => {
    container.append(row);
    const rank = row.querySelector(".leaderboard-rank");
    if (rank) {
      rank.textContent = String(index + 1).padStart(2, "0");
      rank.setAttribute("aria-label", `${translate("Rank")} ${index + 1}`);
    }
  });
  container.querySelectorAll("[data-leaderboard-sort]").forEach((button) => {
    const active = button.dataset.leaderboardSort === sort.key;
    const direction = sort.direction === "asc" ? "ascending" : "descending";
    const label = button.querySelector("span")?.textContent || "leaderboard column";
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-label", language() === "fr"
      ? active ? `${label}, ${translate(direction === "ascending" ? "sorted ascending" : "sorted descending")}` : `${translate("Sort by")} ${label}`
      : active ? `${label}, sorted ${direction}` : `Sort by ${label}`);
    if (active) button.dataset.sortDirection = direction;
    else delete button.dataset.sortDirection;
  });
}

function renderLeaderboardList(container, rows, kind, itemLabel, emptyMessage, emptyDetail) {
  if (!rows.length) {
    setHtml(container, leaderboardEmpty(emptyMessage, emptyDetail));
    return;
  }
  const sort = leaderboardSorts.get(container.id) || defaultLeaderboardSort;
  setHtml(container, html`
    ${leaderboardColumnsMarkup(container.id, itemLabel, kind, sort)}
    ${joinHtml(rows.map((row, index) => leaderboardRowMarkup(row, index + 1, kind)))}
  `);
  sortLeaderboardList(container, sort);
}

export function gearPerformanceStats(type, id, trips = state.trips) {
  const fieldByType = {
    lure: "lureId",
    flasher: "flasherId",
    rod: "rodId",
    reel: "reelId",
    combo: "comboId"
  };
  const field = fieldByType[type] || "";
  let landed = 0;
  let lost = 0;
  let allAttributedLanded = 0;
  let lastUsed = "";
  const usedTrips = new Set();

  const recordValue = (record, trip) => {
    const resolved = resolveTripLineRecord({ ...record, trip });
    const directValue = String(resolved[field] || "");
    if (directValue) return directValue;

    // Older non-trolling catches did not store their setup-line id. Recover
    // combo/reel attribution when the saved rod/lure combination identifies
    // exactly one setup line, while avoiding guesses when lines are ambiguous.
    if (!record.setupLineId && ["combo", "reel"].includes(type)) {
      const candidates = (trip.gearUsed || []).filter((line) => (
        (!record.rodId || String(line.rodId || "") === String(record.rodId))
        && (!record.lureId || String(line.lureId || "") === String(record.lureId))
        && (!record.flasherId || String(line.flasherId || "") === String(record.flasherId))
      ));
      if (candidates.length === 1) return String(candidates[0][field] || "");
    }
    return "";
  };

  trips.forEach((trip, tripIndex) => {
    const tripId = String(trip.id || `trip-${tripIndex}`);
    (trip.gearUsed || []).forEach((line) => {
      const value = String(line[field] || "");
      if (value !== String(id)) return;
      usedTrips.add(tripId);
      if (trip.date && (!lastUsed || trip.date > lastUsed)) lastUsed = trip.date;
    });
    (trip.catches || []).forEach((record) => {
      const value = recordValue(record, trip);
      if (value) allAttributedLanded += fishCount(record);
      if (value !== String(id)) return;
      landed += fishCount(record);
      usedTrips.add(tripId);
      if (trip.date && (!lastUsed || trip.date > lastUsed)) lastUsed = trip.date;
    });
    (trip.lostFish || []).forEach((record) => {
      if (recordValue(record, trip) !== String(id)) return;
      lost += fishCount(record);
      usedTrips.add(tripId);
      if (trip.date && (!lastUsed || trip.date > lastUsed)) lastUsed = trip.date;
    });
  });

  return {
    landed,
    lost,
    trips: usedTrips.size,
    landingRate: leaderboardRate(landed, lost),
    catchShare: allAttributedLanded ? (landed / allAttributedLanded) * 100 : 0,
    catchesPerTrip: usedTrips.size ? landed / usedTrips.size : 0,
    lastUsed
  };
}

export function renderStatsLeaderboard(trips = state.trips, recordFilter = () => true, scope = {}) {
  const speciesContainer = document.querySelector("#statsSpeciesLeaderboard");
  const rodContainer = document.querySelector("#statsRodLeaderboard");
  const reelContainer = document.querySelector("#statsReelLeaderboard");
  const comboContainer = document.querySelector("#statsComboLeaderboard");
  const lureContainer = document.querySelector("#statsLureLeaderboard");
  const flasherContainer = document.querySelector("#statsFlasherLeaderboard");
  const anglerContainer = document.querySelector("#statsAnglerLeaderboard");
  const leaderContainer = document.querySelector("#statsLeaderStrengthLeaderboard");
  if (!rodContainer || !reelContainer || !comboContainer || !lureContainer || !flasherContainer || !anglerContainer) return;
  const selectedPerson = activeStatsFilters.person;
  const filterGearLineByPerson = (line, trip) => (
    selectedPerson === "All people" || leaderboardPersonName(trip, line.personId) === selectedPerson
  );
  const allGearRows = fishingGearLeaderboardRows(trips, state, { recordFilter, lineFilter: filterGearLineByPerson });
  const visibleGearRows = selectedPerson === "All people" ? allGearRows : allGearRows.filter((row) => row.trips > 0);
  const rodRows = visibleGearRows.filter((row) => row.gearType === "rod");
  const reelRows = visibleGearRows.filter((row) => row.gearType === "reel");
  const comboRows = visibleGearRows.filter((row) => row.gearType === "combo");
  const lureRows = visibleGearRows.filter((row) => row.gearType === "lure");
  const flasherRows = visibleGearRows.filter((row) => row.gearType === "flasher");
  const anglerRows = anglerLeaderboardRows(trips, state.people, { recordFilter })
    .filter((row) => selectedPerson === "All people" || row.name === selectedPerson);
  if (speciesContainer) {
    renderLeaderboardList(speciesContainer, speciesLeaderboardRows(trips, { recordFilter }), "species", "Species", "No fish landed in this selection", "Try another report or widen your filters.");
  }
  renderLeaderboardList(rodContainer, rodRows, "gear", "Rod", "No rods in this scope", "Add rods to your setup lines to rank them here.");
  renderLeaderboardList(reelContainer, reelRows, "gear", "Reel", "No reels in this scope", "Add reels to your setup lines to rank them here.");
  renderLeaderboardList(comboContainer, comboRows, "gear", "Rod + reel combo", "No combos in this scope", "Add rod and reel combos to rank them here.");
  renderLeaderboardList(lureContainer, lureRows, "gear", "Lure", "No lures in this scope", "Add lures to your setup lines to rank them here.");
  renderLeaderboardList(flasherContainer, flasherRows, "gear", "Flasher", "No flashers in this scope", "Add flashers to your setup lines to rank them here.");
  renderLeaderboardList(anglerContainer, anglerRows, "angler", "Angler", "No attributed anglers in this scope", "Choose an angler on catches and missed fish.");
  if (leaderContainer) {
    const rows = leaderStrengthRows({ ...state, trips }, scope).map(({ name, values }) => ({
      name, gearType: "leaderStrength", landed: values.fish, lost: values.lost, trips: values.trips,
      landingRate: values.landingPercentage ?? 0, fishPerHour: values.fishPerHour,
      catchShare: values.catchShare ?? 0, catchesPerTrip: values.fishPerTrip ?? 0
    }));
    renderLeaderboardList(leaderContainer, rows, "gear", "Leader strength", "No leader strengths in this scope", "Record leader strength on a trip setup to compare results.");
  }
}

function leaderboardPersonName(trip, personId) {
  const id = String(personId || "");
  if (!id) return "";
  return state.people.find((person) => String(person.id) === id)?.name
    || (trip.people || []).find((person) => String(person.id) === id)?.name
    || "";
}

export function setup() {
  if (typeof document !== "undefined") {
    bindLeaderboardPreviews();
  }
}
