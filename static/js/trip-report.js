import { riggingLabel } from "./logbook-customization.js";
import { recordFieldRows as customFieldRows } from "./field-rules.js";
import { beadRigDetails } from "./bead-rig.js";
import { floatRigDetails, isFloatFishing } from "./float-rig.js";
import { leaderStrengthLabel } from "./leader-strength.js";
import { riggingRows } from "./rigging-detail-fields.js";
import { html, insertHtml, joinHtml } from "./html.js";
import { sortIndicator } from "./sort-indicator.js";
import { tripEventMinute } from "./stats-dimensions.js";
import { storageKey } from "./app-config.js";
import { state, ui } from "./app-state.js";
import { findLocationByIdOrName, hasFishHawk, isRunningTrip, spotName, tripNeedsReview, tripTitleWithSpecies } from "./app-normalization.js";
import { assignedDriftId, driftName } from "./drifts.js";
import { displayStoredMeasurement, formatUnitValue } from "./app-units.js";
import { els } from "./app-elements.js";
import { displayImageUrl, isVideoMedia, mediaMarkup, previewImage } from "./app-media.js";
import { catchWeatherSummary, formatWaveHeightChopLine } from "./location-weather.js";
import { fishCount, formatDate, tripHours } from "./dashboard.js";
import { displayProbeTemperatureMeasurement, probeCatchDepths, probeTemperatureChartLegendMarkup, probeTemperatureReadings, renderProbeTemperatureProfileChartMarkup, tripRatingClass, tripRatingLabel } from "./trip-editor.js";
import { comboName, flasherName, lureName, reelName, rodName } from "./gear-core.js";
import { isTrollingTripRecord, renderTrollingSpread, resolveTripLineRecord, setupLineSideLabel } from "./trolling-spread.js";
import { catchMapRecordsForTrip } from "./maps.js";
import { compactSetupDisplayLabel, displayPhotoTitle, displaySentenceText, displaySpeedValue, displayTitleText, reportAdditionalConditionRows, summaryPhotoGrid, tripSpeciesSummary } from "./trip-summary.js";
import { formatTimelineDisplayTime } from "./trip-timeline.js";
import { renderReportTrack, reportTrackSegments, tripTrackDistance } from "./trip-track.js";
import { presentationLabel } from "./stats.js";
import { trimNumber } from "./form-utils.js";
import { reportPersonLink } from "./person-card.js";
import { translate } from "./language.js";


export const reportColumnDefinitions = [
  ["number", "#"], ["type", "Record"], ["time", "Time"], ["angler", "Angler"], ["result", "Result"], ["species", "Species"], ["spot", "Spot / Drift"], ["structure", "Structure"], ["size", "Size"],
  ["waterDepth", "Water depth"], ["depth", "Depth Down"], ["setup", "Line"], ["leaderStrength", "Leader strength"], ["lure", "Lure"], ["flasher", "Flasher"], ["direction", "Direction"],
  ["gpsSpeed", "GPS Speed"], ["ballSpeed", "Ball Speed"], ["ballTemp", "Ball Temp"], ["flatlineWeight", "Flatline Weight"],
  ["lineBehindBoard", "Line Behind Board"], ["leadcoreColors", "Leadcore Colors"], ["dipseySetting", "Dipsey Setting"],
  ["lineOut", "Line Out"], ["retrieve", "Retrieve"], ["shaker", "Shaker"], ["deepestRigger", "Deepest Rigger"],
  ["notes", "Notes"], ["photo", "Media"]
];
export let reportDefaultColumns;

export let reportColumnPreferenceKey;

export const reportTrollingColumns = new Set([
  "setup", "flasher", "direction", "gpsSpeed", "ballSpeed", "ballTemp", "depth", "flatlineWeight", "lineBehindBoard",
  "leadcoreColors", "dipseySetting", "lineOut", "shaker", "deepestRigger"
]);
export const reportRequiredColumns = new Set(["number", "type", "time", "result", "species"]);

export function reportColumnValueIsMeaningful(column, row) {
  if (column === "photo") return row.photos?.length > 0;
  if (column === "shaker" || column === "deepestRigger") return row[column] === "Yes";
  return row[column] !== null && row[column] !== undefined && row[column] !== "";
}

export function reportRelevantColumnDefinitions(trip, records = reportTimelineRecords(trip)) {
  const definitions = reportColumnDefinitionsForTrip(trip);
  return definitions.filter(([key]) => reportRequiredColumns.has(key)
    || records.some((row) => reportColumnValueIsMeaningful(key, row)));
}

export function reportColumnDefinitionsForTrip(trip) {
  const trolling = isTrollingTripRecord(trip);
  return reportColumnDefinitions.filter(([key]) => (trolling
    ? key !== "retrieve" && key !== "method"
    : !reportTrollingColumns.has(key)));
}

export function reportColumns() {
  if (ui.activeReportTimelineColumns) return ui.activeReportTimelineColumns;
  try {
    const saved = JSON.parse(localStorage.getItem(reportColumnPreferenceKey) || "null");
    ui.activeReportTimelineColumns = Array.isArray(saved) ? new Set(saved) : new Set(reportDefaultColumns);
  } catch {
    ui.activeReportTimelineColumns = new Set(reportDefaultColumns);
  }
  return ui.activeReportTimelineColumns;
}

export function reportResult(item) {
  if (item.type === "Lost") return "Lost";
  if (item.shaker) return "Shaker";
  return item.released ? "Released" : "Kept";
}

export function reportText(value) {
  return value === null || value === undefined || value === "" ? "—" : String(value);
}

export function reportPersonName(trip, personId) {
  const person = state?.people?.find(item => item.id === personId) || trip.people?.find(item => item.id === personId);
  return person?.name || "";
}

export function reportCoordinates(record) {
  const coordinates = record.manualCoordinates || record.coordinates || record.lockedLocationCoordinates;
  if (!coordinates || !Number.isFinite(Number(coordinates.latitude)) || !Number.isFinite(Number(coordinates.longitude))) return "";
  return `${Number(coordinates.latitude).toFixed(5)}, ${Number(coordinates.longitude).toFixed(5)}`;
}

export function reportMetadataLocks(record) {
  const locks = record.metadataLocks || {};
  const values = [["time", "Time"], ["location", "Location"], ["fow", "FOW"]].filter(([key]) => locks[key]).map(([, label]) => translate(label));
  return values.length ? values.join(", ") : translate("None");
}

export function reportDepthDown(record, catchItem) {
  const ballDepth = Number.parseFloat(record.ballDepth);
  const cheater = String(record.presentation || "").toLowerCase() === "cheater"
    || String(catchItem.setupLineId || "").endsWith("::cheater");
  if (cheater && Number.isFinite(ballDepth)) {
    return reportDepthValue(trimNumber(ballDepth / 2));
  }
  if (record.depthDown) return reportDepthValue(record.depthDown);
  if (record.ballDepth) return reportDepthValue(record.ballDepth);
  if (record.estimatedLureDepth) return reportDepthValue(record.estimatedLureDepth);
  if (record.estimatedDepth) return reportDepthValue(record.estimatedDepth);
  return "";
}

export function reportDepthValue(value) {
  const withoutFow = String(value || "").replace(/\bFOW\b/gi, "").trim();
  if (!withoutFow) return "";
  const rounded = withoutFow.replace(/-?\d+(?:\.\d+)?/g, (number) => String(Math.round(Number(number))));
  return displayStoredMeasurement(rounded, "depth");
}

export function reportTimelineRecords(trip) {
  const makeRecord = (item, index, type) => {
    const record = resolveTripLineRecord({ ...item, trip });
    const lure = displayTitleText(lureName(record.lureId));
    const flasher = displayTitleText(flasherName(record.flasherId));
    const status = type === "lost" ? "Lost" : reportResult(item);
    return {
      index, catchIndex: index, catchType: type, time: item.time || "", result: status,
      species: displayTitleText(item.species || item.possibleSpecies || "Unknown"),
      spot: String(trip.method || "").trim().toLowerCase() === "drifting" ? driftName(assignedDriftId(item)) : spotName(item.spotId),
      structure: displayTitleText(item.structureType || item.structure || ""),
      size: [displayStoredMeasurement(record.length, "fishLength"), displayStoredMeasurement(record.weight, "fishWeight")].filter(Boolean).join(" / "),
      method: displayTitleText(presentationLabel(record.presentation) || trip.method || ""),
      type: type === "lost" ? "Lost fish" : "Catch", personId: item.personId || record.setupLine?.personId,
      angler: reportPersonName(trip, item.personId || record.setupLine?.personId), setup: compactSetupDisplayLabel(record),
      waterDepth: reportDepthValue(record.fowCaught || record.waterDepth), depth: reportDepthDown(record, item), lure, flasher,
      leaderStrength: leaderStrengthLabel(record.setupLine?.leaderStrengthLb),
      lureId: record.lureId || "", flasherId: record.flasherId || "",
      direction: displayTitleText(record.direction), gpsSpeed: displaySpeedValue(record.gpsSpeed), ballSpeed: displaySpeedValue(record.ballSpeed), ballTemp: displayStoredMeasurement(record.ballTemp, "waterTemperature"),
      flatlineWeight: record.flatlineWeightOz ? `${record.flatlineWeightOz} oz` : "",
      lineBehindBoard: reportDepthValue(record.lineBehindBoard), leadcoreColors: record.leadcoreColors,
      dipseySetting: record.dipseySetting, lineOut: reportDepthValue(record.lineOut), retrieve: record.retrieve,
      shaker: record.shaker ? "Yes" : "No", deepestRigger: record.deepestRigger ? "Yes" : "No", location: record.photoLocationId || "",
      coordinates: reportCoordinates(record), locks: reportMetadataLocks(record), weather: catchWeatherSummary(item.weatherData || {}),
      notes: displaySentenceText(item.notes || ""), photos: item.photos || []
    };
  };
  return [
    ...(trip.catches || []).map((item, index) => makeRecord(item, index, "catch")),
    ...(trip.lostFish || []).map((item, index) => makeRecord(item, index, "lost"))
  ];
}

function renderReportFacts(rows) {
  const values = rows.filter(([, value]) =>
    String(value ?? "").trim() && value !== "Not logged" && value !== "No marine data");
  if (!values.length) return "";
  return html`<dl class="report-facts">${values.map(([label, value]) => html`<div><dt>${translate(label)}</dt><dd>${translate(value)}</dd></div>`)}</dl>`;
}

function renderReportOverview(trip) {
  const river = findLocationByIdOrName(trip.locationId, trip.location)?.waterbodyType === "river";
  const thermocline = String(trip.thermoclineDepth ?? "").trim();
  const thermoclineValue = river || /^none$/i.test(thermocline) ? "None"
    : displayStoredMeasurement(thermocline, "depth") || (trip.thermoclineStatus === "none" ? "None" : "");
  const overview = renderReportFacts([
    ["Area", displayTitleText(trip.launch)],
    ["Target species", displayTitleText(trip.targetSpecies)],
    ["Method", displayTitleText(trip.method)],
    ["People", joinHtml((trip.people || []).filter(person => person.name).map(person =>
      html`${reportPersonLink(trip, person.id, reportPersonName(trip, person.id))}`), ", ")],
    ["Intent", displayTitleText(trip.intent)],
    ["Rating", trip.tripRating && !isRunningTrip(trip) ? html`<span class="rating-pill ${tripRatingClass(trip.tripRating)}">${tripRatingLabel(trip.tripRating)}</span>` : ""],
    ...customFieldRows(state.settings, trip)
  ]);
  const conditions = renderReportFacts([
    ["Weather", displayTitleText(trip.weather)],
    ["Wind", trip.wind],
    ["Waves / chop", formatWaveHeightChopLine(trip, trip.weatherData)],
    ["Water temperature", displayStoredMeasurement(trip.waterTemp, "waterTemperature")],
    ["Thermocline depth", thermoclineValue],
    ["Water clarity", displayTitleText(trip.waterClarity)],
    ["FOW range", river ? "" : displayStoredMeasurement(trip.structure, "depth")],
    ["Structure", displayTitleText(trip.structureType)]
  ]);
  const weather = renderReportFacts(reportAdditionalConditionRows(trip));
  if (!overview && !conditions && !weather) return "";
  return html`<div class="report-overview-grid">
    ${overview ? html`<section class="report-overview-row"><h3>${translate("Trip details")}</h3>${overview}</section>` : ""}
    ${conditions || weather ? html`<section class="report-overview-row"><h3>${translate("Conditions")}</h3>
      <div class="report-conditions">${conditions}
        ${weather ? html`<details class="report-weather-details"><summary>${translate("Weather details")}</summary>${weather}</details>` : ""}
      </div></section>` : ""}
  </div>`;
}

export function renderReportTimeline(trip) {
  const definitions = reportRelevantColumnDefinitions(trip);
  const columns = reportColumns();
  let records = reportTimelineRecords(trip).filter((row) => ui.activeReportTimelineFilter === "all" || row.result.toLowerCase() === ui.activeReportTimelineFilter);
  const { key, direction } = ui.activeReportTimelineSort;
  records.sort((a, b) => {
    const difference = key === "time" ? tripEventMinute(trip, a.time) - tripEventMinute(trip, b.time)
      : String(a[key] || "").localeCompare(String(b[key] || ""), undefined, { numeric: true });
    return direction === "asc" ? difference : -difference;
  });
  const visible = definitions.filter(([key]) => columns.has(key));
  const filters = [["all", "All results"], ["kept", "Kept"], ["released", "Released"], ["lost", "Lost"]];
  return html`<section class="report-timeline-section">
    <div class="report-timeline-heading"><div><h3>${translate("Catch timeline")}</h3></div>
      <div class="report-timeline-tools"><div class="report-filter-group" role="group" aria-label="${translate("Filter catches")}">${joinHtml(filters.map(([value, label]) => html`<button type="button" class="report-filter ${ui.activeReportTimelineFilter === value ? "is-active" : ""}" data-report-filter="${value}">${translate(label)}</button>`), "")}</div>
        <details class="report-column-picker"><summary>${translate("Columns")}</summary><div class="report-column-picker-menu">${joinHtml(definitions.map(([key, label]) => html`<label><input type="checkbox" data-report-column="${key}" ${columns.has(key) ? "checked" : ""}> ${translate(label)}</label>`), "")}</div></details></div></div>
    <div class="report-table-scroll" tabindex="0" aria-label="${translate("Catch timeline. Scroll horizontally for more columns.")}">
      <table class="report-catch-table"><thead><tr>${joinHtml(visible.map(([column, label]) => html`<th scope="col" ${key === column ? html`aria-sort="${direction === "asc" ? "ascending" : "descending"}"` : ""}><button type="button" data-report-sort="${column}" aria-label="${translate("Sort by {label}").replace("{label}", translate(label))}">${translate(label)}${key === column ? sortIndicator : ""}</button></th>`), "")}</tr></thead>
      <tbody>${records.length ? joinHtml(records.map((row, index) => html`<tr data-summary-catch-index="${row.catchIndex}" data-summary-catch-type="${row.catchType}" tabindex="0" role="button" aria-label="${translate("Open details for {species}").replace("{species}", row.species)}">${joinHtml(visible.map(([column]) => {
        if (column === "number") return html`<td>${index + 1}</td>`;
        if (column === "angler") return html`<td>${reportPersonLink(trip, row.personId, row.angler) || "—"}</td>`;
        if (column === "time") return html`<td>${row.time ? formatTimelineDisplayTime(row.time) : "—"}</td>`;
        if (column === "result") return html`<td><span class="report-result result-${row.result.toLowerCase()}">${translate(row.result)}</span></td>`;
        if (column === "photo") return html`<td>${row.photos[0] ? mediaMarkup(row.photos[0], "report-row-photo", { download: false }) : "—"}</td>`;
        if (column === "lure") return html`<td>${row.lureId ? html`<button class="report-gear-link" type="button" data-report-lure-id="${row.lureId}" aria-label="${translate("View lure details for {name}").replace("{name}", row.lure || translate("lure"))}">${row.lure || "—"}</button>` : row.lure || "—"}</td>`;
        if (column === "flasher") return html`<td>${row.flasherId ? html`<button class="report-gear-link" type="button" data-report-flasher-id="${row.flasherId}" aria-label="${translate("View flasher details for {name}").replace("{name}", row.flasher || translate("flasher"))}">${row.flasher || "—"}</button>` : row.flasher || "—"}</td>`;
        const rawValue = row[column] || "—";
        const value = ["type", "species", "structure", "method", "direction", "retrieve", "shaker", "deepestRigger"].includes(column)
          ? translate(rawValue)
          : rawValue;
        return html`<td title="${value}">${value}</td>`;
      }), "")}</tr>`), "") : html`<tr><td colspan="${visible.length}" class="report-empty-row">${translate("No catches were logged for this trip.")}</td></tr>`}</tbody></table>
    </div></section>`;
}

export function refreshReportTimeline() {
  const trip = state.trips.find((item) => item.id === ui.activeSummaryTripId);
  const section = document.querySelector(".report-timeline-section");
  if (trip && section) section.replaceWith(document.createRange().createContextualFragment(renderReportTimeline(trip)));
}

export function renderProbeTemperatureProfileReport(profile = [], catches = []) {
  const readings = probeTemperatureReadings(profile);
  if (!readings.length) return translate("Not logged");
  const catchDepthEntries = probeCatchDepths(catches);
  return html`<div class="report-probe-chart-wrap"><div class="report-probe-chart">${renderProbeTemperatureProfileChartMarkup(readings, { compact: true, idPrefix: "reportProbeTemperature", catchDepths: catchDepthEntries, catchDetails: true })}</div>${probeTemperatureChartLegendMarkup(catchDepthEntries, catches.length - catchDepthEntries.length)}<div class="report-probe-values" aria-label="${translate("Recorded probe readings")}">${joinHtml(readings.map((entry) => html`<span><b>${formatUnitValue(Number(entry.depthFeet), "depth", "ft", { decimals: 0 })}</b><em>${displayProbeTemperatureMeasurement(entry.temperature)}</em></span>`), "")}</div></div>`;
}

export function biggestCatchMeasurement(catches = []) {
  const records = Array.isArray(catches) ? catches : [];
  const largest = (field) => records
    .map((catchItem) => Number(String(catchItem?.[field] || "").match(/[\d.]+/)?.[0]) || 0)
    .reduce((value, measurement) => Math.max(value, measurement), 0);
  const weight = largest("weight");
  if (weight) return { value: weight, unit: "fishWeight" };
  const length = largest("length");
  return length ? { value: length, unit: "fishLength" } : null;
}

export function biggestCatchRecord(catches = []) {
  const records = Array.isArray(catches) ? catches : [];
  const field = records.some((catchItem) => Number(String(catchItem?.weight || "").match(/[\d.]+/)?.[0]) > 0) ? "weight" : "length";
  return records.reduce((biggest, catchItem) => {
    const currentValue = Number(String(catchItem?.[field] || "").match(/[\d.]+/)?.[0]) || 0;
    const biggestValue = Number(String(biggest?.[field] || "").match(/[\d.]+/)?.[0]) || 0;
    return currentValue > biggestValue ? catchItem : biggest;
  }, null);
}

export function catchPhotosByPriority(trip) {
  const catches = trip.catches || [];
  const biggest = biggestCatchRecord(catches);
  return [
    ...(biggest?.photos || []),
    ...catches.filter((catchItem) => catchItem !== biggest).flatMap((catchItem) => catchItem.photos || []),
    ...(trip.lostFish || []).flatMap((catchItem) => catchItem.photos || []),
  ];
}

export function renderReportSetupTable(trip) {
  const rows = trip.gearUsed || [];
  const trolling = isTrollingTripRecord(trip);
  const floatFishing = isFloatFishing(trip.method);
  const columns = ["#", "Start", "End", "Duration", "Side", "Line", "Combo", "Rod", "Reel", "Leader strength", "Lure", "Rigging", "Rig components", "Bead rig", ...(floatFishing ? ["Float rig"] : []), ...(trolling ? ["Flasher", "Presentation", "Distance Behind", "Dipsey Diver Color", "Leadcore", "Cheater", "Cheater Lure", "Lure Minutes", "Flasher Minutes"] : []), "Change Note", "Custom fields"];
  const values = (gearItem, index) => [
    index + 1, gearItem.startTime ? formatTimelineDisplayTime(gearItem.startTime) : "", gearItem.endTime ? formatTimelineDisplayTime(gearItem.endTime) : "", Number(gearItem.durationHours) > 0 ? `${gearItem.durationHours} hr` : "",
    translate(setupLineSideLabel(gearItem.side)), gearItem.lineLabel, comboName(gearItem.comboId), rodName(gearItem.rodId), reelName(gearItem.reelId),
    leaderStrengthLabel(gearItem.leaderStrengthLb), lureName(gearItem.lureId), translate(riggingLabel(state.settings, gearItem.rigging || "")),
    riggingRows(gearItem, state.settings).map(([label, value]) => `${translate(label)}: ${value}`).join(" · "),
    beadRigDetails(gearItem, lureName).map(([label, value]) => `${translate(label)}: ${value}`).join(" · "),
    ...(floatFishing ? [floatRigDetails(gearItem.floatRig).map(([label, value]) => `${translate(label)}: ${value}`).join(" · ")] : []),
    ...(trolling ? [
      flasherName(gearItem.flasherId), translate(presentationLabel(gearItem.presentation)), reportDepthValue(gearItem.distanceBehind), translate(gearItem.dipseyDiverColor || ""),
      translate(gearItem.hasLeadcore ? "Yes" : "No"), translate(gearItem.hasCheater ? "Yes" : "No"), lureName(gearItem.cheaterLureId),
      gearItem.lureMinutes, gearItem.flasherMinutes
    ] : []), displaySentenceText(gearItem.changeNote || ""),
    customFieldRows(state.settings, gearItem).map(([label, value]) => `${label}: ${value}`).join(" · ")
  ];
  const rowValues = rows.map((gearItem, index) => values(gearItem, index));
  const visibleIndexes = rows.length
    ? columns.map((_, index) => index).filter((index) => rowValues.some((row) => {
      const value = row[index];
      return value !== null && value !== undefined && String(value).trim() !== "";
    }))
    : columns.map((_, index) => index);
  const visibleColumns = visibleIndexes.map((index) => columns[index]);
  return html`<section class="report-setup-section"><div class="report-section-title"><h3>${translate("Setup details")}</h3></div><div class="report-table-scroll" tabindex="0" aria-label="${translate("Setup details. Scroll horizontally for more columns.")}"><table class="report-catch-table report-setup-table"><thead><tr>${joinHtml(visibleColumns.map((label) => html`<th scope="col"><span>${translate(label)}</span></th>`), "")}</tr></thead><tbody>${rows.length ? joinHtml(rowValues.map((row) => html`<tr>${joinHtml(visibleIndexes.map((index) => html`<td>${reportText(row[index])}</td>`), "")}</tr>`), "") : html`<tr><td colspan="${visibleColumns.length}" class="report-empty-row">${translate("No setup lines were logged for this trip.")}</td></tr>`}</tbody></table></div></section>`;
}

const liveEventKindLabels = {
  "trip-started": "Started", "trip-ended": "Ended", catch: "Catch", lost: "Lost", "setup-added": "Setup added",
  "setup-changed": "Setup changed", "location-changed": "Location", "conditions-changed": "Conditions", note: "Note",
  photo: "Photo", "technique-changed": "Technique", paused: "Paused", resumed: "Resumed"
};

export function reportLiveEvents(trip) {
  const minutes = (value) => {
    const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value || ""));
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  };
  const events = (Array.isArray(trip?.liveEvents) ? trip.liveEvents : [])
    .filter((event) => event && typeof event === "object" && (event.title || event.kind));
  const origin = minutes(events.find((event) => event.kind === "trip-started")?.time)
    ?? minutes(trip?.launchTime) ?? 0;
  const elapsed = (value) => {
    const minute = minutes(value);
    return minute === null ? Number.POSITIVE_INFINITY : (minute - origin + 1440) % 1440;
  };
  return events.map((event, index) => ({ event, index }))
    .sort((a, b) => (elapsed(a.event.time) - elapsed(b.event.time)) || (a.index - b.index))
    .map(({ event }) => event);
}

export function renderReportLiveLog(trip) {
  const events = reportLiveEvents(trip);
  if (!events.length) return "";
  const status = translate(({ active: "Recording in progress", paused: "Recording paused" }[trip.liveStatus]) || "");
  return html`<section class="report-live-log-section">
    <div class="report-section-title"><h3>${translate("Live trip log")}</h3>${status ? html`<p class="report-live-log-status">${status}</p>` : ""}</div>
    <ol class="report-live-log" aria-label="${translate("Events recorded during the live trip")}">${joinHtml(events.map((event) => {
      const kind = String(event.kind || "");
      const coordinates = kind === "location-changed" && event.detail ? "" : reportCoordinates(event);
      return html`<li class="report-live-event live-event-${kind}">
        <span class="report-live-event-time">${event.time ? formatTimelineDisplayTime(event.time) : "—"}</span>
        <span class="report-live-event-kind">${translate(liveEventKindLabels[kind] || displayTitleText(kind.replaceAll("-", " ")) || "Event")}</span>
        <span class="report-live-event-copy"><strong>${displaySentenceText(event.title || "")}</strong>${event.detail ? html`<span>${displaySentenceText(event.detail)}</span>` : ""}${coordinates ? html`<span class="report-live-event-coords">${coordinates}</span>` : ""}</span>
      </li>`;
    }), "")}</ol>
  </section>`;
}

function renderTripMapSection(trip, records, segments) {
  if (!records.length && !segments.length) return "";
  const hasTrack = segments.length > 0;
  const trackDistance = hasTrack ? tripTrackDistance(segments) : "";
  const hasRoute = segments.some(segment => segment.length > 1);
  return html`<section class="report-map-section" ${hasTrack ? "data-report-track" : ""}>
    <div class="report-section-title"><h3>${translate("Trip map")}</h3>${hasTrack ? html`<p>${translate("Recorded track")}: ${trackDistance}</p>` : ""}</div>
    <div class="summary-map-tools">
      ${records.length ? html`<label><span>${translate("Species")}</span><select id="tripSummaryMapFilter"></select></label>` : ""}
      ${hasTrack ? html`<button class="button secondary" type="button" data-expand-track>${translate("Expand track")}</button>` : ""}
    </div>
    ${hasTrack && !hasRoute ? html`<p class="track-message">${translate("Not enough GPS data to draw a route yet.")}</p>` : ""}
    <div id="tripSummaryMap" class="fish-map trip-summary-map" aria-label="${translate("Trip map")}"></div>
    ${hasTrack ? renderReportTrack(trip) : ""}
  </section>`;
}

export function renderTripReport(trip) {
  const species = tripSpeciesSummary(trip);
  const landed = (trip.catches || []).reduce((total, item) => total + fishCount(item), 0);
  const lost = (trip.lostFish || []).reduce((total, item) => total + fishCount(item), 0);
  const biggestFish = biggestCatchMeasurement(trip.catches);
  const hours = tripHours(trip);
  const fishPerHour = hours ? trimNumber(landed / hours) : "";
  const statCards = [[translate("Landed"), landed], [translate("Missed / lost"), lost], [translate("Biggest fish"), biggestFish ? displayStoredMeasurement(biggestFish.value, biggestFish.unit) : ""], [translate("Fish / hr"), fishPerHour], [translate("Hours"), trimNumber(hours)], [translate("Species"), species.count]]
    .filter(([, value]) => value !== "" && value !== null && value !== undefined);
  const tripPhotos = trip.notePhotos || [];
  const hasTripNotes = String(trip.notes ?? "").trim().length > 0;
  const catchPhotos = catchPhotosByPriority(trip);
  const hero = [...tripPhotos, ...catchPhotos].find((photo) => !isVideoMedia(photo) && previewImage(photo));
  const start = trip.launchTime ? formatTimelineDisplayTime(trip.launchTime) : "";
  const end = trip.linesPulledTime ? formatTimelineDisplayTime(trip.linesPulledTime) : "";
  const timeRange = start && end ? `${start} – ${end}` : start || (end && translate("Ended {time}").replace("{time}", end));
  const reportMeta = [formatDate(trip.date), timeRange, displayTitleText(trip.location)].filter(Boolean).join(" · ");
  const title = tripTitleWithSpecies(trip, state.trips) || trip.location || translate("Trip report");
  const editLabel = translate(tripNeedsReview(trip) ? "Review trip" : "Edit trip");
  const mapRecords = catchMapRecordsForTrip(trip);
  const trackSegments = reportTrackSegments(trip);
  return html`<article class="trip-report">
    <header class="report-header${hero ? " has-hero" : ""}">${hero ? html`<div class="report-header-media" aria-hidden="true">${mediaMarkup(hero, "report-hero-asset", { download: false })}</div>` : ""}<div class="report-header-copy"><p class="report-date">${reportMeta}</p><h3>${displayTitleText(title)}</h3><p class="report-subtitle">${[trip.targetSpecies, trip.method].filter(Boolean).map(displayTitleText).join(" · ") || translate("Fishing trip report")}</p><div class="report-actions"><button class="button primary" type="button" data-report-action="edit">${editLabel}</button><button class="button secondary" type="button" data-report-action="share">${translate("Share trip")}</button></div></div></header>
    <section class="report-stat-strip">${joinHtml(statCards.map(([label, value]) => html`<div><span>${label}</span><strong>${String(value)}</strong></div>`), "")}</section>
    ${hasTripNotes ? html`<section class="report-notes"><h3>${translate("Trip notes")}</h3><p>${trip.notes}</p></section>` : ""}
    ${renderReportOverview(trip)}
    ${hasFishHawk() && probeTemperatureReadings(trip.probeTemperatureProfile).length > 0 ? html`<section class="report-fact-section report-probe-section"><h3>${translate("Probe temperature profile")}</h3>${renderProbeTemperatureProfileReport(trip.probeTemperatureProfile, trip.catches)}</section>` : ""}
    ${isTrollingTripRecord(trip) ? html`<section class="report-spread"><div class="report-section-title"><h3>${translate("Trolling spread")}</h3></div>${renderTrollingSpread(trip)}</section>` : ""}
    ${renderReportSetupTable(trip)}
    ${renderReportTimeline(trip)}
    ${renderReportLiveLog(trip)}
    ${renderTripMapSection(trip, mapRecords, trackSegments)}
    <section class="report-photos">
      <h3>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m4 18 4-4 3 3 5-6 5 5"/></svg>
        ${translate("Photos")}${tripPhotos.length ? html`<span>${tripPhotos.length}</span>` : ""}
      </h3>
      ${summaryPhotoGrid(tripPhotos)}
    </section>
    <div id="catchDetailHost"></div>
  </article>`;
}

let reportPhotoTrigger;

export function openTripReportPhotoLightbox(photo, trigger) {
  const source = displayImageUrl(photo);
  if (!source) return;
  reportPhotoTrigger = trigger;
  document.querySelector(".report-photo-lightbox")?.remove();
  const lightboxHost = els.tripSummaryDialog?.open ? els.tripSummaryDialog : document.body;
  insertHtml(lightboxHost, "beforeend", html`<div class="report-photo-lightbox" role="dialog" aria-modal="true" aria-label="${translate("Photo")}">
    <button type="button" class="report-photo-lightbox-close" data-close-report-photo aria-label="${translate("Close photo")}">×</button>
    <figure>
      <img src="${source}" alt="${displayPhotoTitle(photo)}">
      ${photo.caption ? html`<figcaption>${displayPhotoTitle(photo)}</figcaption>` : ""}
    </figure>
  </div>`);
  document.body.classList.add("report-photo-lightbox-open");
  document.querySelector("[data-close-report-photo]")?.focus();
}

export function closeTripReportPhotoLightbox() {
  document.querySelector(".report-photo-lightbox")?.remove();
  document.body.classList.remove("report-photo-lightbox-open");
  reportPhotoTrigger?.focus({ preventScroll: true });
  reportPhotoTrigger = null;
}

export function setup() {
  reportDefaultColumns = new Set(reportColumnDefinitions.map(([key]) => key));

  reportColumnPreferenceKey = `${storageKey}-trip-report-columns-v6`;
}
