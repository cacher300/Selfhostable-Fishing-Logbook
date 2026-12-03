import { html, joinHtml, setHtml } from "./html.js";
import { activePersonalBestsFilters, state } from "./app-state.js";
import { unitSymbol } from "./app-units.js";
import { els } from "./app-elements.js";
import { isVideoMedia, mediaMarkup, previewImage } from "./app-media.js";
import { formatDate } from "./dashboard.js";
import { lureName } from "./gear-core.js";
import { leaderStrengthLabel } from "./leader-strength.js";
import { resolveTripLineRecord } from "./trolling-spread.js";
import { parseFirstNumber } from "./stats.js";
import { trimNumber } from "./form-utils.js";


export const personalBestMonths = [
  { value: "1", label: "January" },
  { value: "2", label: "February" },
  { value: "3", label: "March" },
  { value: "4", label: "April" },
  { value: "5", label: "May" },
  { value: "6", label: "June" },
  { value: "7", label: "July" },
  { value: "8", label: "August" },
  { value: "9", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" }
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
    return hasSpecies && (score.weight || score.length);
  });
}

export function filteredPersonalBestRecords() {
  return measuredCatchRecords().filter((record) => {
    const parts = record.dateParts;
    const matchesYear = activePersonalBestsFilters.year === "All years"
      || (parts && String(parts.year) === activePersonalBestsFilters.year);
    const matchesMonth = activePersonalBestsFilters.month === "All months"
      || (parts && String(parts.month) === activePersonalBestsFilters.month);
    return matchesYear && matchesMonth;
  });
}

export function renderPersonalBestFilters() {
  const yearOptions = ["All years", ...new Set(measuredCatchRecords()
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
    html`<option value="${year}" ${year === activePersonalBestsFilters.year ? "selected" : ""}>${year}</option>`
  )), ""));

  const availableMonths = new Set(measuredCatchRecords()
    .filter((record) => activePersonalBestsFilters.year === "All years" || String(record.dateParts?.year) === activePersonalBestsFilters.year)
    .map((record) => record.dateParts?.month)
    .filter(Boolean)
    .map(String));
  const monthOptions = [
    { value: "All months", label: "All months" },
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
}

export function personalBestItems() {
  const bySpecies = new Map();
  filteredPersonalBestRecords().forEach((record) => {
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
    ].filter(Boolean).join(" / ") || "Measured catch";
  }
  return [
    catchMeasurementText(record, "weight"),
    catchMeasurementText(record, "length")
  ].filter(Boolean).join(" / ") || "Measured catch";
}

export function personalBestImprovementText(record, previous) {
  if (!previous) return "First personal best";
  const current = personalBestScore(record);
  const last = personalBestScore(previous);
  const weightDelta = current.weight !== null && last.weight !== null ? current.weight - last.weight : null;
  const lengthDelta = current.length !== null && last.length !== null ? current.length - last.length : null;

  if (activePersonalBestsFilters.rankBy === "length") {
    if (lengthDelta > 0) {
      return `+${trimNumber(lengthDelta)} ${unitSymbol("fishLength")}`;
    }
    if (current.length && !last.length) return `Added ${catchMeasurementText(record, "length")}`;
    if (weightDelta > 0) {
      return `+${trimNumber(weightDelta)} ${unitSymbol("fishWeight")}`;
    }
    if (current.weight && !last.weight) return `Added ${catchMeasurementText(record, "weight")}`;
    return "New best";
  }

  if (weightDelta > 0) {
    return `+${trimNumber(weightDelta)} ${unitSymbol("fishWeight")}`;
  }
  if (current.weight && !last.weight) return `Added ${catchMeasurementText(record, "weight")}`;
  if (lengthDelta > 0) {
    return `+${trimNumber(lengthDelta)} ${unitSymbol("fishLength")}`;
  }
  if (current.length && !last.length) return `Added ${catchMeasurementText(record, "length")}`;
  return "New best";
}

export function renderPersonalBestMetrics(items, records) {
  const heaviest = items.reduce((best, item) => (!best || comparePersonalBestCatches(item, best, "weight") > 0 ? item : best), null);
  const longest = items.reduce((best, item) => (!best || comparePersonalBestCatches(item, best, "length") > 0 ? item : best), null);
  const newest = items.reduce((best, item) => (!best || personalBestDateValue(item) > personalBestDateValue(best) ? item : best), null);
  const measuredCatches = records.length;
  setHtml(els.personalBestsMetricGrid, joinHtml([
    {
      label: "Species With PBs",
      value: items.length,
      detail: measuredCatches ? `${measuredCatches} measured ${measuredCatches === 1 ? "catch" : "catches"}` : "No measured catches"
    },
    {
      label: "Heaviest PB",
      value: heaviest ? catchMeasurementText(heaviest, "weight") || catchMeasurementText(heaviest, "length") : "-",
      detail: heaviest?.species || ""
    },
    {
      label: "Longest PB",
      value: longest ? catchMeasurementText(longest, "length") || catchMeasurementText(longest, "weight") : "-",
      detail: longest?.species || ""
    },
    {
      label: "Newest PB",
      value: newest ? formatDate(newest.trip?.date) || "Date not logged" : "-",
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
  const lengthText = catchMeasurementText(record, "length") || "Not logged";
  const weightText = catchMeasurementText(record, "weight") || "Not logged";
  const tripTitle = record.trip?.title || record.trip?.location || "Saved trip";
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
            <span class="pattern-rank">${featured ? "Top personal best" : "Personal best"}</span>
            <h4>${record.species}</h4>
          </div>
        </div>
        <dl class="personal-best-details">
          <div class="personal-best-stat is-hero"><dt>Weight</dt><dd>${weightText}</dd></div>
          <div class="personal-best-stat is-hero"><dt>Length</dt><dd>${lengthText}</dd></div>
          <div class="personal-best-stat"><dt>Date</dt><dd>${formatDate(record.trip?.date)}</dd></div>
          <div><dt>Trip</dt><dd>${tripTitle}</dd></div>
          <div><dt>Location</dt><dd>${record.trip?.location || "Not logged"}</dd></div>
          <div><dt>Lure</dt><dd>${lureName(record.lureId) || "Not logged"}</dd></div>
          ${record.setupLine?.leaderStrengthLb ? html`<div><dt>Leader strength</dt><dd>${leaderStrengthLabel(record.setupLine.leaderStrengthLb)}</dd></div>` : ""}
        </dl>
        <div class="personal-best-actions">
          <button class="button secondary compact-action" type="button" data-view-trip="${record.trip?.id || ""}">View Trip</button>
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
        <h4>Progression of Personal Bests</h4>
      </div>
      <span>${progressions.length} species / ${stepCount} ${stepCount === 1 ? "step" : "steps"}</span>
    </div>
    <div class="personal-best-progression-grid">
      ${joinHtml(progressions.map(({ species, milestones }) => html`
        <article class="personal-best-progression-card">
          <div class="personal-best-progression-card-head">
            <h5>${species}</h5>
            <span>${milestones.length} ${milestones.length === 1 ? "step" : "steps"}</span>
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
                      ${formatDate(record.trip?.date) || "Date not logged"} / ${tripTitle}
                    </div>
                    <button class="button secondary compact-action" type="button" data-view-trip="${record.trip?.id || ""}">View Trip</button>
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
  renderPersonalBestFilters();
  const records = filteredPersonalBestRecords();
  const items = personalBestItems();
  renderPersonalBestMetrics(items, records);
  renderPersonalBestProgression(records);
  if (!items.length) {
    setHtml(els.personalBestsGrid, html`
      <div class="empty-state table-card">
        <h3>No measured catches for this period</h3>
        <p>Add length or weight to catches, or adjust the year and month filters.</p>
      </div>
    `);
    return;
  }
  setHtml(els.personalBestsGrid, joinHtml(items.map((record, index) => renderPersonalBestCard(record, { featured: index === 0 }))));
}
