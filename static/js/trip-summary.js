import { riggingLabel } from "./logbook-customization.js";
import { recordFieldRows as customFieldRows } from "./field-rules.js";
import { beadRigDetails } from "./bead-rig.js";
import { catchGender, catchGenderLabels } from "./catch-gender.js";
import { floatRigDetails, isFloatFishing } from "./float-rig.js";
import { leaderStrengthLabel } from "./leader-strength.js";
import { weatherFrontLabel, weatherFrontValue } from "./weather-front.js";
import { astronomyReadings, weatherReadings } from "./weather-snapshot.js";
import { html, joinHtml } from "./html.js";
import { state } from "./app-state.js";
import { spotName } from "./app-normalization.js";
import { assignedDriftId, driftName } from "./drifts.js";
import { displayStoredMeasurement, formatDisplayTime, formatUnitValue } from "./app-units.js";
import { isVideoMedia, mediaMarkup, originalMediaUrl, previewImage } from "./app-media.js";
import { barometricTrendLabel, hourlyWindText, timeText, weatherValue, weatherValueWithTrend, weatherWindText } from "./location-weather.js";
import { fishCount } from "./dashboard.js";
import { flasherName, gearPhotos, lureName, rodName } from "./gear-core.js";
import { isTrollingTripRecord, resolveTripLineRecord, setupLineSideLabel } from "./trolling-spread.js";
import { resolveRigging, riggingRows } from "./rigging-detail-fields.js";
import { reportDepthDown, reportDepthValue, reportPersonName } from "./trip-report.js";
import { reportPersonLink } from "./person-card.js";
import { presentationLabel } from "./stats.js";
import { translate } from "./language.js";

export function tripSpeciesSummary(trip) {
  const speciesCounts = new Map();
  (trip.catches || []).forEach((catchItem) => {
    const species = String(catchItem.species || "").trim();
    if (!species) return;
    speciesCounts.set(species, (speciesCounts.get(species) || 0) + fishCount(catchItem));
  });
  const topSpecies = [...speciesCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return {
    count: speciesCounts.size,
    top: topSpecies ? `${displayTitleText(topSpecies[0])} (${topSpecies[1]})` : "None"
  };
}
export const displayLowercaseTokens = new Set(["mph", "hPa", "kph", "km", "mm", "cm", "lb", "lbs", "ft", "in"]);

export function displayTitleText(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  return text.replace(/\S+/g, (word) => {
    const bare = word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
    if (!bare) return word;
    if (displayLowercaseTokens.has(bare)) return word;
    if (/^[A-Z0-9]{2,}$/.test(bare)) return word;
    const firstLetterIndex = word.search(/[A-Za-z]/);
    if (firstLetterIndex < 0) return word;
    return `${word.slice(0, firstLetterIndex)}${word[firstLetterIndex].toUpperCase()}${word.slice(firstLetterIndex + 1)}`;
  });
}
export function displaySentenceText(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  return text.replace(/(^|[.!?]\s+)([a-z])/g, (match, prefix, letter) => `${prefix}${letter.toUpperCase()}`);
}
export function displayPhotoTitle(photo) {
  return displaySentenceText(photo.caption || translate("Trip photo"));
}

export function summaryPhotoGrid(photos = []) {
  if (!photos.length) return html`<div class="empty-state compact-empty"><p>${translate("No trip photos")}</p></div>`;
  return html`
    <div class="summary-photo-grid">
      ${joinHtml(photos.map((photo, index) => html`
        <figure class="summary-photo-card">
          ${isVideoMedia(photo) ? mediaMarkup(photo, "summary-photo-asset") : html`
            <button class="summary-photo-open" type="button" data-report-photo-index="${index}" aria-label="${translate("Enlarge {name}").replace("{name}", displayPhotoTitle(photo))}">
              ${mediaMarkup(photo, "summary-photo-asset")}
            </button>`}
          ${photo.caption ? html`<figcaption>${displayPhotoTitle(photo)}</figcaption>` : ""}
        </figure>
      `), "")}
    </div>
  `;
}
export function catchMediaAltText(speciesOrTitle = "", index = 0, options = {}) {
  const label = displayTitleText(speciesOrTitle || translate("Catch"));
  const mediaType = options.video ? "video" : "photo";
  if (options.thumbnail) return translate("{name} catch {media} {number}").replace("{name}", label).replace("{media}", translate(mediaType)).replace("{number}", String(index + 1));
  return translate("{name} catch {media}").replace("{name}", label).replace("{media}", translate(mediaType));
}

export function catchMediaPreview(photo, speciesOrTitle, index, options = {}) {
  const source = previewImage(photo);
  if (!source) return "";
  const isVideo = isVideoMedia(photo);
  const alt = options.decorative ? "" : catchMediaAltText(speciesOrTitle, index, { thumbnail: options.thumbnail, video: isVideo });
  if (isVideo && options.thumbnail) {
    const videoSource = originalMediaUrl(photo) || source;
    return html`<video class="${options.className || ""}" src="${videoSource}" muted playsinline preload="metadata" aria-hidden="true"></video>`;
  }
  if (isVideo && !options.thumbnail) {
    const videoSource = originalMediaUrl(photo) || source;
    return html`<video class="${options.className || ""}" src="${videoSource}" controls preload="metadata" playsinline aria-label="${catchMediaAltText(speciesOrTitle, index, { video: true })}"></video>`;
  }
  const imageMarkup = html`<img class="${options.className || ""}" src="${source}" alt="${alt}" ${options.loading ? html`loading="${options.loading}"` : ""}>`;
  return imageMarkup;
}

export function renderCatchMediaGallery(photos = [], speciesOrTitle = "", options = {}) {
  if (!photos.length) return "";
  const photoCount = photos.length;
  const heroIndex = options.heroPhotoId
    ? photos.findIndex((photo) => photo.id === options.heroPhotoId)
    : -1;
  const requestedIndex = Number.isFinite(Number(options.selectedIndex))
    ? Number(options.selectedIndex)
    : heroIndex;
  const selectedIndex = Math.max(0, Math.min(heroIndex >= 0 && options.selectedIndex === undefined ? heroIndex : requestedIndex || 0, photoCount - 1));
  const selectedPhoto = photos[selectedIndex] || photos[0];
  const thumbnailPhotos = photoCount > 1 ? photos.map((photo, index) => ({ photo, index })) : [];
  const showAllThumbnails = Boolean(options.showAllThumbnails);
  const visibleThumbnailPhotos = showAllThumbnails ? thumbnailPhotos : thumbnailPhotos.slice(0, 4);
  const hiddenThumbnailCount = showAllThumbnails ? 0 : Math.max(0, thumbnailPhotos.length - visibleThumbnailPhotos.length);
  const galleryClasses = [
    "catch-media-gallery",
    visibleThumbnailPhotos.length ? "has-thumbnails" : "is-single",
    showAllThumbnails ? "is-scrollable" : ""
  ].filter(Boolean).join(" ");
  const openButton = options.context === "summary"
    ? html`
      <button
        class="featured-image-button"
        type="button"
        data-catch-gallery-open
        data-open-photo-index="${String(selectedIndex)}"
        aria-label="${translate("Open {name} in gallery").replace("{name}", catchMediaAltText(speciesOrTitle, selectedIndex, { video: isVideoMedia(selectedPhoto) }))}"
      ></button>
    `
    : options.context === "detail" && !isVideoMedia(selectedPhoto)
      ? html`
        <button
          class="featured-image-button catch-detail-photo-open"
          type="button"
          data-catch-photo-lightbox
          aria-label="${translate("Enlarge {name}").replace("{name}", catchMediaAltText(speciesOrTitle, selectedIndex))}"
        ></button>
      `
    : "";
  return html`
    <section
      class="${galleryClasses}"
      data-catch-media-gallery
      data-gallery-context="${options.context || "summary"}"
      data-catch-index="${String(options.catchIndex ?? "")}"
      data-catch-type="${options.catchType || "catch"}"
      data-selected-index="${String(selectedIndex)}"
      data-photo-count="${String(photoCount)}"
      data-show-all-thumbnails="${showAllThumbnails ? "true" : "false"}"
      style="--catch-gallery-thumb-count:${Math.max(1, visibleThumbnailPhotos.length)};"
    >
      <div class="featured-image-shell">
        <span class="featured-image-wrap">
          ${catchMediaPreview(selectedPhoto, speciesOrTitle, selectedIndex, {
            className: "featured-image",
            loading: "eager",
            enableDownload: options.context === "detail"
          })}
        </span>
        ${openButton}
      </div>
      ${visibleThumbnailPhotos.length ? html`
        <div class="thumbnail-column" aria-label="${translate("Catch media thumbnails")}">
          ${joinHtml(visibleThumbnailPhotos.map(({ photo, index: actualIndex }, thumbIndex) => {
            const isActive = actualIndex === selectedIndex;
            const isMoreButton = hiddenThumbnailCount > 0 && thumbIndex === visibleThumbnailPhotos.length - 1;
            return html`
              <button
                class="thumbnail-button ${isActive ? "is-active" : ""}"
                type="button"
                ${isMoreButton ? "data-catch-gallery-open" : "data-catch-gallery-thumb"}
                data-photo-index="${String(actualIndex)}"
                ${isMoreButton ? html`data-open-photo-index="${String(actualIndex)}"` : ""}
                aria-label="${isMoreButton ? translate("Open {count} more catch media items").replace("{count}", String(hiddenThumbnailCount)) : translate("Show {name}").replace("{name}", catchMediaAltText(speciesOrTitle, actualIndex, { thumbnail: true, video: isVideoMedia(photo) }))}"
                aria-pressed="${isActive ? "true" : "false"}"
              >
                ${catchMediaPreview(photo, speciesOrTitle, actualIndex, { className: "thumbnail-image", loading: "lazy", thumbnail: true, decorative: true })}
                ${isMoreButton ? html`<span class="more-overlay">+${hiddenThumbnailCount}</span>` : ""}
              </button>
            `;
          }), "")}
        </div>
      ` : ""}
    </section>
  `;
}

export function displaySpeedValue(value) {
  return displayStoredMeasurement(value, "speed");
}

export function displayFowValue(value) {
  const text = displayStoredMeasurement(value, "depth");
  return /\bFOW\b/i.test(text) ? text : `${text} FOW`;
}

export function compactSetupDisplayLabel(record = {}) {
  const lineLabel = displayTitleText(record.lineLabel || "");
  const side = displayTitleText(setupLineSideLabel(record.side));
  const presentation = displayTitleText(presentationLabel(record.presentation));
  const rod = displayTitleText(rodName(record.rodId));
  if (lineLabel) return lineLabel;
  return [side, presentation].filter(Boolean).join(" ") || rod;
}

export function tripWeatherSummaryData(trip) {
  const weatherData = trip.weatherData || {};
  const window = { ...weatherData.tripWindow, ...weatherReadings(weatherData) };
  const daily = weatherData.daily || {};
  const trend = weatherData.trend || {};
  const noApiWeather = !trip.weatherData || weatherData.status === "missing-coordinates" || weatherData.status === "error";
  const barometricTrend = window.pressureTrendRateHpa3h === null || window.pressureTrendRateHpa3h === undefined
    ? ""
    : `${window.pressureTrendRateHpa3h > 0 ? "+" : ""}${formatUnitValue(window.pressureTrendRateHpa3h, "pressure", "hPa", { decimals: 1 })} / 3 hr / ${window.pressureTrendRateLabel || barometricTrendLabel(window.pressureTrendRateHpa3h)}`;
  const primaryWindText = (trip.wind || weatherWindText(weatherData) || translate("Not logged"))
    .split(",")[0]
    .trim();
  const sunMoon = astronomyReadings(weatherData.sunMoon);
  const moonText = [sunMoon?.phase && translate(sunMoon.phase), sunMoon?.illuminationPercent != null ? `(${sunMoon.illuminationPercent}%)` : ""].filter(Boolean).join(" ");
  const sunriseSunset = [timeText(sunMoon?.sunrise || daily.sunrise), timeText(sunMoon?.sunset || daily.sunset)].filter(Boolean).join(" / ");
  return {
    weatherData,
    window,
    daily,
    trend,
    noApiWeather,
    barometricTrend,
    primaryWindText,
    moonText,
    sunriseSunset
  };
}

export const CATCH_DETAIL_GROUPS = Object.freeze([
  { id: "overview", label: "Catch overview" },
  { id: "tackle", label: "Tackle", icon: "M15 7v9a5 5 0 0 1-10 0v-5l3 3M15 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" },
  { id: "location", label: "Location & depth", icon: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z" },
  { id: "presentation", label: "Presentation", icon: "M4 12 21 3l-9 17-2-7Z" },
  { id: "trolling", label: "Trolling details", icon: "M3 8h18M3 16h18M7 5v6m10 2v6" },
  { id: "conditions", label: "Conditions", icon: "M6 19a4 4 0 0 1 0-8 6 6 0 0 1 12 0 4 4 0 0 1 0 8Z" },
  { id: "notes", label: "Notes", icon: "M5 3h14v13l-5 5H5ZM14 21v-5h5M9 8h6M9 12h5" }
]);

export function catchDetailValueMarkup(row) {
  if (row.kind === "lure" && row.lureId) {
    const lure = state.lures.find((item) => item.id === row.lureId);
    const preview = gearPhotos(lure)[0];
    const previewMarkup = preview ? mediaMarkup(preview, "catch-detail-lure-preview") : "";
    return html`<button class="catch-detail-lure-link${previewMarkup ? " has-preview" : ""}" type="button" data-catch-lure-id="${row.lureId}" aria-label="${translate("View lure details for {name}").replace("{name}", row.value)}">${previewMarkup}<span class="catch-detail-lure-label">${row.value}</span></button>`;
  }
  if (row.kind === "flasher" && row.lureId) {
    return html`<button class="catch-detail-lure-link" type="button" data-catch-flasher-id="${row.lureId}" aria-label="${translate("View flasher details for {name}").replace("{name}", row.value)}">${row.value}</button>`;
  }
  return html`${row.value}`;
}

export function catchDetailRows(trip, catchItem, catchIndex, catchType = "catch", record = resolveTripLineRecord({ ...catchItem, trip })) {
  const trollingTrip = isTrollingTripRecord(trip);
  const isLost = catchType === "lost";
  const hourlyWeather = weatherReadings(catchItem.weatherData);
  const tripWeather = tripWeatherSummaryData(trip);
  const front = weatherFrontValue(trip);
  const airTemperature = hourlyWeather.temperatureC ?? tripWeather.window.temperatureC;
  const feelsLike = hourlyWeather.apparentTemperatureC;
  const cloudCover = hourlyWeather.cloudCoverPercent ?? tripWeather.window.cloudCoverPercent;
  const wind = hourlyWindText(hourlyWeather) || trip.wind || tripWeather.primaryWindText;
  const conditionRows = [
    { key: "weather", group: "conditions", label: "Weather", value: translate(displayTitleText(trip.weather)) },
    { key: "weatherFront", group: "conditions", label: "Weather front", value: front ? weatherFrontLabel(front) : "" },
    { key: "surfaceWaterTemperature", group: "conditions", label: "Surface water temp", value: displayStoredMeasurement(trip.waterTemp, "waterTemperature") },
    { key: "airTemperature", group: "conditions", label: "Air temperature", value: airTemperature === null || airTemperature === undefined ? "" : formatUnitValue(airTemperature, "airTemperature", "C") },
    { key: "feelsLike", group: "conditions", label: "Feels like", value: feelsLike === null || feelsLike === undefined ? "" : formatUnitValue(feelsLike, "airTemperature", "C") },
    { key: "wind", group: "conditions", label: "Wind", value: wind },
    { key: "cloudCover", group: "conditions", label: "Cloud cover", value: cloudCover === null || cloudCover === undefined ? "" : `${Math.round(cloudCover)}%` },
    { key: "waterClarity", group: "conditions", label: "Water clarity", value: translate(trip.waterClarity || "") },
    { key: "waveHeight", group: "conditions", label: "Wave height", value: displayStoredMeasurement(trip.waveHeight, "waveHeight") },
    { key: "waterLevel", group: "conditions", label: "Water level", value: translate(trip.waterLevel || "") }
  ].filter(({ value }) => value !== null && value !== undefined && value !== "");
  if (!conditionRows.length) conditionRows.push({ key: "conditionsEmpty", group: "conditions", label: "Recorded conditions", value: translate("No conditions recorded."), hideLabel: true });
  const formatWeightDetail = (value) => {
    return displayStoredMeasurement(value, "fishWeight");
  };
  const rig = resolveRigging(record, record.setupLine, state.settings);
  const rows = [
    { key: "length", group: "overview", label: "Length", value: displayStoredMeasurement(record.length, "fishLength") },
    { key: "weight", group: "overview", label: "Weight", value: formatWeightDetail(record.weight) },
    { key: "spot", group: "location", label: "Spot", value: String(trip.method || "").trim().toLowerCase() === "drifting" ? "" : spotName(catchItem.spotId) },
    { key: "drift", group: "location", label: "Drift", value: String(trip.method || "").trim().toLowerCase() === "drifting" ? driftName(assignedDriftId(catchItem)) : "" },
    { key: "waterDepth", group: "location", label: "Water depth", value: reportDepthValue(record.fowCaught || record.waterDepth) },
    { key: "depthDown", group: "location", label: "Depth down", value: reportDepthDown(record, catchItem) },
    { key: "rod", group: "tackle", label: "Rod", value: displayTitleText(rodName(record.rodId)) },
    { key: "leaderStrength", group: "tackle", label: "Leader strength", value: leaderStrengthLabel(record.setupLine?.leaderStrengthLb) },
    { key: "lure", group: "tackle", label: "Lure", value: displayTitleText(lureName(record.lureId)), kind: "lure", lureId: record.lureId },
    ...beadRigDetails(record, lureName).map(([label, value], index) => ({ key: `bead-${index}`, group: "tackle", label: translate(label), value })),
    ...(isFloatFishing(trip.method) ? floatRigDetails(record.setupLine?.floatRig).map(([label, value], index) => ({ key: `float-${index}`, group: "tackle", label: translate(label), value })) : []),
    { key: "rigging", group: "tackle", label: "Rigging", value: translate(riggingLabel(state.settings, rig.rigging)) },
    ...riggingRows(rig, state.settings).filter(([label]) => !trollingTrip || label !== "Jighead color")
      .map(([label, value]) => ({ key: label, group: "tackle", label: translate(label), value })),
    { key: "flasher", group: "tackle", label: "Flasher", value: displayTitleText(flasherName(record.flasherId)), kind: "flasher", lureId: record.flasherId },
    { key: "presentation", group: "presentation", label: "Presentation", value: translate(displayTitleText(record.presentation ? presentationLabel(record.presentation) : record.flyPresentation)) },
    { key: "side", group: "presentation", label: "Side", value: translate(setupLineSideLabel(record.side)) },
    { key: "direction", group: "presentation", label: "Direction", value: translate(displayTitleText(record.direction)) },
    { key: "gpsSpeed", group: "presentation", label: "GPS speed", value: displaySpeedValue(record.gpsSpeed) },
    { key: "ballSpeed", group: "presentation", label: "Ball speed", value: displaySpeedValue(record.ballSpeed) },
    { key: "ballTemp", group: "presentation", label: "Ball temp", value: displayStoredMeasurement(record.ballTemp, "waterTemperature") },
    { key: "ballDepth", group: "presentation", label: "Ball depth", value: reportDepthValue(record.ballDepth) },
    { key: "estimatedLureDepth", group: "presentation", label: "Estimated lure depth", value: reportDepthValue(record.estimatedLureDepth) },
    { key: "estimatedDepth", group: "presentation", label: "Estimated depth", value: reportDepthValue(record.estimatedDepth) },
    { key: "retrieve", group: "presentation", label: "Retrieve", value: translate(record.retrieve || "") },
    { key: "flatlineWeight", group: "trolling", label: "Flatline weight", value: record.flatlineWeightOz ? `${record.flatlineWeightOz} oz` : "" },
    { key: "lineBehindBoard", group: "trolling", label: "Line behind board", value: reportDepthValue(record.lineBehindBoard) },
    { key: "leadcoreColors", group: "trolling", label: "Leadcore colors", value: record.leadcoreColors },
    { key: "dipseySetting", group: "trolling", label: "Dipsy plate setting", value: record.dipseySetting },
    { key: "lineOut", group: "trolling", label: "Line out", value: reportDepthValue(record.lineOut) },
    { key: "shaker", group: "overview", label: "Shaker", value: trollingTrip ? translate(record.shaker ? "Yes" : "No") : "" },
    { key: "deepestRigger", group: "presentation", label: "Deepest rigger", value: trollingTrip ? translate(record.deepestRigger ? "Yes" : "No") : "" },
    ...conditionRows,
    ...customFieldRows(state.settings, catchItem).map(([label, value]) => ({ group: "overview", label, value })),
    { key: "notes", group: "notes", label: "Notes", value: displaySentenceText(catchItem.notes), hideLabel: true }
  ].filter(({ value }) => value !== null && value !== undefined && value !== "");
  const visibleGroups = CATCH_DETAIL_GROUPS.map((group) => ({
    ...group,
    rows: rows.filter((row) => row.group === group.id)
  })).filter(({ rows: groupRows }) => groupRows.length);
  return html`<section class="catch-detail-fields-wrap" aria-label="${translate("Catch details")}">${joinHtml(visibleGroups.map((group) => html`
    <section class="catch-detail-group catch-detail-group-${group.id}" aria-labelledby="catch-detail-group-${group.id}">
      <div class="catch-detail-group-heading${group.id === "overview" ? " visually-hidden" : ""}">
        <h3 id="catch-detail-group-${group.id}">
          ${group.icon ? html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${group.icon}"/></svg>` : ""}
          ${translate(group.label)}
        </h3>
        ${group.id === "location" && !isLost ? html`<button class="button secondary compact-action" type="button" data-show-catch-map data-catch-index="${catchIndex}" aria-controls="catchDetailLocationPopout" aria-label="${translate("Show {name} location on map").replace("{name}", displayTitleText(catchItem.species || catchItem.possibleSpecies || translate("catch")))}">${translate("Show on map")}</button>` : ""}
      </div>
      <dl class="catch-detail-fields">${joinHtml(group.rows.map((row) => html`
        <div class="catch-detail-field">
          <dt class="${row.hideLabel ? "visually-hidden" : ""}">${translate(row.label)}</dt>
          <dd>${catchDetailValueMarkup(row)}</dd>
        </div>
      `), "")}</dl>
    </section>
  `), "")}</section>`;
}

export function reportAdditionalConditionRows(trip) {
  const {
    weatherData,
    window,
    daily,
    trend,
    noApiWeather,
    barometricTrend,
    moonText
  } = tripWeatherSummaryData(trip);
  const front = weatherFrontValue(trip);
  const frontRows = front || trip.weatherFront ? [["Weather front", weatherFrontLabel(front)]] : [];
  if (noApiWeather) return [...frontRows, ...(weatherData.message ? [["API weather", weatherData.message]] : [])];
  return [
    ...frontRows,
    ["Air temperature", formatUnitValue(window.temperatureC ?? undefined, "airTemperature", "C")],
    ["Pressure", weatherValueWithTrend(formatUnitValue(window.pressureHpa ?? undefined, "pressure", "hPa", { decimals: 1 }), trend.pressureTrend)],
    ["Barometric trend", barometricTrend],
    ["Front tag", weatherData.frontTag],
    ["Humidity", weatherValue(window.humidityPercent, "%")],
    ["Cloud cover", weatherValue(window.cloudCoverPercent, "%")],
    ["Precipitation", formatUnitValue(window.precipitationIn ?? daily.precipitationIn ?? undefined, "precipitation", "in", { decimals: 1 })],
    ["Moon", moonText]
  ];
}

export function renderCatchDetailPopout(trip, catchItem, index, selectedIndex, catchType = "catch") {
  const record = resolveTripLineRecord({ ...catchItem, trip });
  const personId = catchItem.personId || record.setupLine?.personId;
  const angler = reportPersonLink(trip, personId, reportPersonName(trip, personId));
  const species = displayTitleText(catchItem.species || catchItem.possibleSpecies)
    || translate(catchType === "lost" ? "Lost fish {number}" : "Catch {number}").replace("{number}", String(index + 1));
  const status = catchType === "lost" ? "Lost" : catchItem.released ? "Released" : "Kept";
  const genderValue = catchGender(catchItem.gender);
  const gender = catchType === "lost" || genderValue === "unknown" ? "" : catchGenderLabels[genderValue];
  const catchTime = catchItem.timeUnknown ? translate("Time unknown") : catchItem.time ? formatDisplayTime(catchItem.time) || translate("Time not recorded") : translate("Time not recorded");
  return html`
    <div class="catch-detail-popout" id="catchDetailPopout" role="dialog" aria-modal="true" aria-labelledby="catchDetailTitle">
      <div class="catch-detail-panel${(catchItem.photos || []).length ? " has-catch-media" : ""}">
        <header class="catch-detail-header">
          <div class="catch-detail-heading">
            <h2 id="catchDetailTitle">${species}</h2>
            <span class="report-result result-${status.toLowerCase()}">${translate(status)}</span>
          </div>
          <div class="catch-detail-meta">
            ${angler ? html`<span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/></svg><span class="visually-hidden">${translate("Angler")}</span>${angler}</span>` : ""}
            <time><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>${catchTime}</time>
            ${gender ? html`<span>${translate("Gender: {value}").replace("{value}", translate(gender))}</span>` : ""}
          </div>
          <button class="icon-button catch-detail-close" type="button" data-close-catch-detail aria-label="${translate("Close catch details")}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg></button>
        </header>
        <div class="catch-detail-body">
          ${renderCatchMediaGallery(catchItem.photos || [], species, {
            catchIndex: index,
            catchType,
            selectedIndex,
            heroPhotoId: catchItem.heroPhotoId,
            context: "detail",
            showAllThumbnails: true
          })}
          ${catchDetailRows(trip, catchItem, index, catchType, record)}
        </div>
      </div>
      <div id="catchDetailLocationHost"></div>
    </div>
  `;
}

export function renderCatchDetailLocationPopout(trip, catchItem, index) {
  const title = displayTitleText(catchItem.species || translate("Catch location"));
  return html`
    <div class="catch-detail-location-popout" id="catchDetailLocationPopout" data-catch-index="${index}" data-catch-location-scope="trip" role="dialog" aria-modal="true" aria-labelledby="catchDetailLocationTitle">
      <div class="catch-detail-location-panel">
        <div class="catch-detail-location-header">
          <div>
            <p class="eyebrow">${translate("Catch location")}</p>
            <h2 id="catchDetailLocationTitle">${title}</h2>
          </div>
          <button class="icon-button" type="button" data-close-catch-map aria-label="${translate("Close catch location map")}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg></button>
        </div>
        <div class="catch-detail-location-tools" role="group" aria-label="${translate("Catch map scope")}">
          <button class="catch-detail-location-scope is-active" type="button" data-catch-location-scope="trip" aria-pressed="true">${translate("Trip catches")}</button>
          <button class="catch-detail-location-scope" type="button" data-catch-location-scope="all" aria-pressed="false">${translate("All catches")}</button>
        </div>
        <div id="catchDetailLocationLegend" class="catch-detail-location-legend" aria-label="${translate("Map legend")}"></div>
        <div id="catchDetailLocationMap" class="fish-map catch-detail-location-map"></div>
      </div>
    </div>
  `;
}
