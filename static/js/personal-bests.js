import { html, joinHtml, setHtml } from "./html.js";
import { activePersonalBestsFilters, state } from "./app-state.js";
import { unitSymbol } from "./app-units.js";
import { els } from "./app-elements.js";
import { isVideoMedia, mediaMarkup, previewImage } from "./app-media.js";
import { fishCount, formatDate } from "./dashboard.js";
import { lureName } from "./gear-core.js";
import { leaderStrengthLabel } from "./leader-strength.js";
import { resolveTripLineRecord } from "./trolling-spread.js";
import { parseFirstNumber } from "./stats.js";
import { trimNumber } from "./form-utils.js";
import { language, locale, translate } from "./language.js";


export const personalBestMonths = [
  { value: "1", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 0, 1))) },
  { value: "2", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 1, 1))) },
  { value: "3", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 2, 1))) },
  { value: "4", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 3, 1))) },
  { value: "5", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 4, 1))) },
  { value: "6", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 5, 1))) },
  { value: "7", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 6, 1))) },
  { value: "8", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 7, 1))) },
  { value: "9", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 8, 1))) },
  { value: "10", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 9, 1))) },
  { value: "11", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 10, 1))) },
  { value: "12", label: new Intl.DateTimeFormat(locale(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 11, 1))) }
];

export function tripDateParts(trip) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trip?.date || "")) return null;
  const [year, month, day] = trip.date.split("-").map(Number);
  return { year, month, day };
}

export function catchMeasurementValue(catchItem, key) {
  const value = parseFirstNumber(catchItem?.[key]);
  return value > 0 ? value : null;
}

export function catchMeasurementText(catchItem, key) {
  const value = String(catchItem?.[key] || "").trim();
  const unit = unitSymbol(key === "weight" ? "fishWeight" : "fishLength");
  if (value) return /[a-zA-Z]/.test(value) ? value : `${value} ${unit}`;
  const numberValue = catchMeasurementValue(catchItem, key);
  if (!numberValue) return "";
  return `${trimNumber(numberValue)} ${unit}`;
}

export function personalBestScore(catchItem) {
  return {
    weight: catchMeasurementValue(catchItem, "weight"),
    length: catchMeasurementValue(catchItem, "length")
  };
}

export function personalBestDateValue(record) {
  const parts = record?.dateParts;
  if (!parts) return Number.MAX_SAFE_INTEGER;
  return (parts.year * 10000) + (parts.month * 100) + parts.day;
}

export function comparePersonalBestCatches(a, b, rankBy = activePersonalBestsFilters.rankBy) {
  const aScore = personalBestScore(a);
  const bScore = personalBestScore(b);
  if (rankBy === "length") {
    const aLength = aScore.length ?? -1;
    const bLength = bScore.length ?? -1;
    if (aLength !== bLength) return aLength - bLength;
    return (aScore.weight ?? -1) - (bScore.weight ?? -1);
  }
  const aWeight = aScore.weight ?? -1;
  const bWeight = bScore.weight ?? -1;
  if (aWeight !== bWeight) return aWeight - bWeight;
  return (aScore.length ?? -1) - (bScore.length ?? -1);
}

export function measuredCatchRecords() {
  return state.trips.flatMap((trip) => {
    const dateParts = tripDateParts(trip);
    return (trip.catches || []).map((catchItem, catchIndex) => ({
      ...resolveTripLineRecord({ ...catchItem, trip }),
      trip,
      dateParts,
      catchIndex
    }));
  }).filter((record) => {
    const hasSpecies = String(record.species || "").trim();
    const score = personalBestScore(record);
    return hasSpecies && fishCount(record) > 0 && (score.weight || score.length);
  });
}

function personRecords(records = measuredCatchRecords()) {
  const { personId } = activePersonalBestsFilters;
  return records.filter(record => !personId || (record.personId || record.setupLine?.personId) === personId);
}

export function filteredPersonalBestRecords(records = personRecords()) {
  return records.filter((record) => {
    const parts = record.dateParts;
    const matchesYear = activePersonalBestsFilters.year === "All years"
      || (parts && String(parts.year) === activePersonalBestsFilters.year);
    const matchesMonth = activePersonalBestsFilters.month === "All months"
      || (parts && String(parts.month) === activePersonalBestsFilters.month);
    return matchesYear && matchesMonth;
  });
}

export function renderPersonalBestFilters() {
  const people = new Map();
  for (const person of [...(state.people || []), ...state.trips.flatMap(trip => trip.people || [])]) {
    if (person.id && person.name?.trim() && !people.has(person.id)) people.set(person.id, person.name.trim());
  }
  if (!people.has(activePersonalBestsFilters.personId)) activePersonalBestsFilters.personId = "";
  const names = new Map();
  const personOptions = [...people].sort(([a, first], [b, second]) => first.localeCompare(second) || a.localeCompare(b))
    .map(([id, name]) => {
      const index = (names.get(name) || 0) + 1;
      names.set(name, index);
      return { id, name, index };
    });
  setHtml(els.bestsPersonFilter, html`<option value="">${translate("All people")}</option>
    ${joinHtml(personOptions.map(({ id, name, index }) => html`<option value="${id}">${names.get(name) > 1 ? `${name} (${index})` : name}</option>`))}`);
  els.bestsPersonFilter.value = activePersonalBestsFilters.personId;
  const records = measuredCatchRecords();
  const yearOptions = ["All years", ...new Set(records
    .map((record) => record.dateParts?.year)
    .filter(Boolean))]
    .sort((a, b) => {
      if (a === "All years") return -1;
      if (b === "All years") return 1;
      return b - a;
    })
    .map(String);
  if (!yearOptions.includes(activePersonalBestsFilters.year)) activePersonalBestsFilters.year = "All years";
  setHtml(els.bestsYearFilter, joinHtml(yearOptions.map((year) => (
    html`<option value="${year}" ${year === activePersonalBestsFilters.year ? "selected" : ""}>${year === "All years" ? translate(year) : year}</option>`
  )), ""));

  const availableMonths = new Set(records
    .filter((record) => activePersonalBestsFilters.year === "All years" || String(record.dateParts?.year) === activePersonalBestsFilters.year)
    .map((record) => record.dateParts?.month)
    .filter(Boolean)
    .map(String));
  const monthOptions = [
    { value: "All months", label: translate("All months") },
    ...personalBestMonths.filter((month) => availableMonths.has(month.value))
  ];
  if (!monthOptions.some((month) => month.value === activePersonalBestsFilters.month)) {
    activePersonalBestsFilters.month = "All months";
  }
  setHtml(els.bestsMonthFilter, joinHtml(monthOptions.map((month) => (
    html`<option value="${month.value}" ${month.value === activePersonalBestsFilters.month ? "selected" : ""}>${month.label}</option>`
  )), ""));

  if (els.bestsRankFilter) {
    els.bestsRankFilter.value = activePersonalBestsFilters.rankBy;
  }
  return personRecords(records);
}

export function personalBestItems(records = filteredPersonalBestRecords()) {
  const bySpecies = new Map();
  records.forEach((record) => {
    const species = String(record.species || "").trim();
    const current = bySpecies.get(species);
    if (!current || comparePersonalBestCatches(record, current) > 0) bySpecies.set(species, record);
  });
  return [...bySpecies.values()].sort((a, b) => (
    comparePersonalBestCatches(b, a) || String(a.species).localeCompare(String(b.species))
  ));
}

export function comparePersonalBestTimeline(a, b) {
  const dateDelta = personalBestDateValue(a) - personalBestDateValue(b);
  if (dateDelta) return dateDelta;
  return (a.catchIndex || 0) - (b.catchIndex || 0);
}

export function personalBestProgressions(records) {
  const bySpecies = new Map();
  records.forEach((record) => {
    const species = String(record.species || "").trim();
    if (!bySpecies.has(species)) bySpecies.set(species, []);
    bySpecies.get(species).push(record);
  });

  return [...bySpecies.entries()].map(([species, speciesRecords]) => {
    let best = null;
    const milestones = speciesRecords
      .sort(comparePersonalBestTimeline)
      .reduce((items, record) => {
        if (!best || comparePersonalBestCatches(record, best) > 0) {
          items.push({ record, previous: best });
          best = record;
        }
        return items;
      }, []);
    return { species, milestones };
  }).filter((item) => item.milestones.length)
    .sort((a, b) => a.species.localeCompare(b.species));
}

export function personalBestMeasurementSummary(record) {
  if (activePersonalBestsFilters.rankBy === "length") {
    return [
      catchMeasurementText(record, "length"),
      catchMeasurementText(record, "weight")
    ].filter(Boolean).join(" / ") || translate("Measured catch");
  }
  return [
    catchMeasurementText(record, "weight"),
    catchMeasurementText(record, "length")
  ].filter(Boolean).join(" / ") || translate("Measured catch");
}

export function personalBestImprovementText(record, previous) {
  if (!previous) return translate("First personal best");
  const current = personalBestScore(record);
  const last = personalBestScore(previous);
  const weightDelta = current.weight !== null && last.weight !== null ? current.weight - last.weight : null;
  const lengthDelta = current.length !== null && last.length !== null ? current.length - last.length : null;

  if (activePersonalBestsFilters.rankBy === "length") {
    if (lengthDelta > 0) {
      return `+${trimNumber(lengthDelta)} ${unitSymbol("fishLength")}`;
    }
    if (current.length && !last.length) return language() === "fr" ? `Mesure ajoutée : ${catchMeasurementText(record, "length")}` : `Added ${catchMeasurementText(record, "length")}`;
    if (weightDelta > 0) {
      return `+${trimNumber(weightDelta)} ${unitSymbol("fishWeight")}`;
    }
    if (current.weight && !last.weight) return language() === "fr" ? `Mesure ajoutée : ${catchMeasurementText(record, "weight")}` : `Added ${catchMeasurementText(record, "weight")}`;
    return translate("New best");
  }

  if (weightDelta > 0) {
    return `+${trimNumber(weightDelta)} ${unitSymbol("fishWeight")}`;
  }
  if (current.weight && !last.weight) return language() === "fr" ? `Mesure ajoutée : ${catchMeasurementText(record, "weight")}` : `Added ${catchMeasurementText(record, "weight")}`;
  if (lengthDelta > 0) {
    return `+${trimNumber(lengthDelta)} ${unitSymbol("fishLength")}`;
  }
  if (current.length && !last.length) return language() === "fr" ? `Mesure ajoutée : ${catchMeasurementText(record, "length")}` : `Added ${catchMeasurementText(record, "length")}`;
  return translate("New best");
}

export function renderPersonalBestMetrics(items, records) {
  const heaviest = items.reduce((best, item) => (!best || comparePersonalBestCatches(item, best, "weight") > 0 ? item : best), null);
  const longest = items.reduce((best, item) => (!best || comparePersonalBestCatches(item, best, "length") > 0 ? item : best), null);
  const newest = items.reduce((best, item) => (!best || personalBestDateValue(item) > personalBestDateValue(best) ? item : best), null);
  const measuredCatches = records.reduce((sum, record) => sum + fishCount(record), 0);
  setHtml(els.personalBestsMetricGrid, joinHtml([
    {
      label: translate("Species With PBs"),
      value: items.length,
      detail: measuredCatches ? language() === "fr" ? `${measuredCatches} ${translate(measuredCatches === 1 ? "measured catch" : "measured catches")}` : `${measuredCatches} measured ${measuredCatches === 1 ? "catch" : "catches"}` : translate("No measured catches")
    },
    {
      label: translate("Heaviest PB"),
      value: heaviest ? catchMeasurementText(heaviest, "weight") || catchMeasurementText(heaviest, "length") : "-",
      detail: heaviest?.species || ""
    },
    {
      label: translate("Longest PB"),
      value: longest ? catchMeasurementText(longest, "length") || catchMeasurementText(longest, "weight") : "-",
      detail: longest?.species || ""
    },
    {
      label: translate("Newest PB"),
      value: newest ? formatDate(newest.trip?.date) || translate("Date not logged") : "-",
      detail: newest?.species || ""
    }
  ].map(({ label, value, detail }) => html`
    <article class="metric-card">
      <span>${label}</span>
      <strong>${value}</strong>
      <small>${detail}</small>
    </article>
  `), ""));
}

export function renderPersonalBestCard(record, { featured = false } = {}) {
  const photo = (record.photos || []).find((item) => previewImage(item) && !isVideoMedia(item));
  const lengthText = catchMeasurementText(record, "length") || translate("Not logged");
  const weightText = catchMeasurementText(record, "weight") || translate("Not logged");
  const tripTitle = record.trip?.title || record.trip?.location || translate("Saved trip");
  const media = photo
    ? html`<div class="personal-best-media">${mediaMarkup(photo, "personal-best-photo")}</div>`
    : "";
  const cardClass = `personal-best-card ${featured ? "is-featured" : "is-compact"}${photo ? " has-photo" : ""}`;
  return html`
    <article class="${cardClass}">
      ${media}
      <div class="personal-best-body">
        <div class="personal-best-title-row">
          <div>
            <span class="pattern-rank">${translate(featured ? "Top personal best" : "Personal best")}</span>
            <h4>${record.species}</h4>
          </div>
        </div>
        <dl class="personal-best-details">
          <div class="personal-best-stat is-hero"><dt>${translate("Weight")}</dt><dd>${weightText}</dd></div>
          <div class="personal-best-stat is-hero"><dt>${translate("Length")}</dt><dd>${lengthText}</dd></div>
          <div class="personal-best-stat"><dt>${translate("Date")}</dt><dd>${formatDate(record.trip?.date)}</dd></div>
          <div><dt>${translate("Trip")}</dt><dd>${tripTitle}</dd></div>
          <div><dt>${translate("Location")}</dt><dd>${record.trip?.location || translate("Not logged")}</dd></div>
          <div><dt>${translate("Lure")}</dt><dd>${lureName(record.lureId) || translate("Not logged")}</dd></div>
          ${record.setupLine?.leaderStrengthLb ? html`<div><dt>${translate("Leader strength")}</dt><dd>${leaderStrengthLabel(record.setupLine.leaderStrengthLb)}</dd></div>` : ""}
        </dl>
        <div class="personal-best-actions">
          <button class="button secondary compact-action" type="button" data-view-trip="${record.trip?.id || ""}">${translate("View Trip")}</button>
        </div>
      </div>
    </article>
  `;
}

export function renderPersonalBestProgression(records) {
  if (!els.personalBestProgression) return;
  const progressions = personalBestProgressions(records);
  if (!progressions.length) {
    setHtml(els.personalBestProgression, html``);
    return;
  }

  const stepCount = progressions.reduce((total, { milestones }) => total + milestones.length, 0);
  setHtml(els.personalBestProgression, html`
    <div class="personal-best-progression-header">
      <div>
        <h4>${translate("Progression of Personal Bests")}</h4>
      </div>
      <span>${language() === "fr" ? `${progressions.length} ${translate("Species")} / ${stepCount} ${translate(stepCount === 1 ? "step" : "steps")}` : `${progressions.length} species / ${stepCount} ${stepCount === 1 ? "step" : "steps"}`}</span>
    </div>
    <div class="personal-best-progression-grid">
      ${joinHtml(progressions.map(({ species, milestones }) => html`
        <article class="personal-best-progression-card">
          <div class="personal-best-progression-card-head">
            <h5>${species}</h5>
            <span>${milestones.length} ${translate(milestones.length === 1 ? "step" : "steps")}</span>
          </div>
          <ol class="personal-best-timeline">
            ${joinHtml(milestones.map(({ record, previous }, index) => {
              const tripTitle = record.trip?.title || record.trip?.location || "Saved trip";
              return html`
                <li class="${index === milestones.length - 1 ? "is-current" : ""}">
                  <div class="personal-best-timeline-point" aria-hidden="true"></div>
                  <div class="personal-best-timeline-body">
                    <div class="personal-best-timeline-topline">
                      <strong>${personalBestMeasurementSummary(record)}</strong>
                      <span>${personalBestImprovementText(record, previous)}</span>
                    </div>
                    <div class="personal-best-timeline-meta">
                      ${formatDate(record.trip?.date) || translate("Date not logged")} / ${tripTitle}
                    </div>
                    <button class="button secondary compact-action" type="button" data-view-trip="${record.trip?.id || ""}">${translate("View Trip")}</button>
                  </div>
                </li>
              `;
            }), "")}
          </ol>
        </article>
      `), "")}
    </div>
  `);
}

export function renderPersonalBests() {
  if (!els.personalBestsPanel) return;
  const records = filteredPersonalBestRecords(renderPersonalBestFilters());
  const items = personalBestItems(records);
  renderPersonalBestMetrics(items, records);
  renderPersonalBestProgression(records);
  if (!items.length) {
    setHtml(els.personalBestsGrid, html`
      <div class="empty-state table-card">
        <h3>${translate("No measured catches for this period")}</h3>
        <p>${translate("Add length or weight to catches, or adjust the year and month filters.")}</p>
      </div>
    `);
    return;
  }
  setHtml(els.personalBestsGrid, joinHtml(items.map((record, index) => renderPersonalBestCard(record, { featured: index === 0 }))));
}
