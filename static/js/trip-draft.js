import { createId } from "./app-defaults.js";
import { catchGender } from "./catch-gender.js";
import { state } from "./app-state.js";
import { automaticDriftId } from "./drifts.js";
import { automaticSpotId, canonicalTripTime, findLaunchByIdOrName } from "./app-normalization.js";
import { canonicalMediaRef, isUsableCoordinates } from "./app-media.js";
import { chopLabelForWaveHeight } from "./settings-core.js";
import { calculateMinutes } from "./stats.js";
import { tripHours } from "./stats-workbench-model.js";
import { weatherWindText } from "./location-weather.js";

import { beadRigPatch } from "./bead-rig.js";
import { isFloatFishing, normalizeFloatRig } from "./float-rig.js";
import { leaderStrengthInput } from "./leader-strength.js";
import { normalizeRiggingFields } from "./rigging-detail-fields.js";

const draftSources = new WeakMap();
const emptyDefaults = new Map([
  ["idleHours", 0],
  ["expeditionId", ""],
  ["experimentIds", []],
  ["intent", "serious"],
  ["launch", ""],
  ["launchId", ""],
  ["notePhotos", []],
  ["probeTemperatureProfile", []],
  ["structure", ""],
  ["tripRating", 1],
  ["waterClarity", ""],
  ["waterTemp", ""],
  ["waveChop", ""],
  ["waveHeight", ""],
  ["weather", ""],
  ["weatherFront", ""],
  ["weatherData", null],
  ["wind", ""],
  ["flyHatch", ""],
  ["waterLevel", ""],
  ["detailsUnknown", false],
  ["timeUnknown", false],
  ["structureType", ""],
  ["rigging", ""],
  ["riggingDetails", ""],
  ["heroPhotoId", ""],
  ["lockedLocationCoordinates", null],
  ["metadataLocks", { time: false, location: false, fow: false }],
  ["photoLocationId", ""],
  ["shaker", false],
  ["deepestRigger", false],
  ["flyPresentation", ""],
  ["leadcoreColors", ""],
  ["setupLineId", ""],
  ["setupLineTarget", ""],
  ["flatlineWeightOz", ""],
  ["retrieve", ""],
  ["dipseyDiverColor", ""],
  ["attachedWeightOz", ""],
  ["leader", ""],
  ["leaderStrengthLb", ""],
  ["tippet", ""],
  ["distanceBehind", ""],
  ["hasLeadcore", false],
  ["hasCheater", false],
  ["cheaterLureId", ""],
  ["changeNote", ""],
  ["lineLabel", ""],
  ["ballSpeed", ""],
  ["ballTemp", ""],
  ["coordinates", null],
  ["depthDown", ""],
  ["dipseySetting", ""],
  ["direction", ""],
  ["estimatedDepth", ""],
  ["fowCaught", ""],
  ["gpsSpeed", ""],
  ["length", ""],
  ["lineBehindBoard", ""],
  ["lineOut", ""],
  ["lureId", ""],
  ["manualCoordinates", null],
  ["notes", ""],
  ["possibleSpecies", ""],
  ["released", true],
  ["rodId", ""],
  ["spotAssignmentMode", "automatic"],
  ["spotId", ""],
  ["driftAssignmentMode", "automatic"],
  ["driftId", ""],
  ["waterDepth", ""],
  ["weight", ""]
]);

function trimText(value) {
  return String(value ?? "").trim();
}

function tripMethodFlags(method = "") {
  const key = trimText(method).toLowerCase();
  return {
    trolling: key === "trolling",
    casting: key === "casting",
    flyFishing: key === "fly fishing",
    floatFishing: isFloatFishing(key),
    drifting: key === "drifting"
  };
}

function ensureArray(value) {
  return Array.isArray(value) ? value : [];
}

function normalizedTripRating(value) {
  if (value === null || value === undefined || value === "") return 1;
  const number = Number(value);
  if (!Number.isFinite(number)) return 1;
  if (number <= 1) return 1;
  return Math.min(4, Math.max(1, Math.round(number)));
}

function mediaRefs(photos = []) {
  return ensureArray(photos).map(canonicalMediaRef).filter(Boolean);
}

function matchingCombo(comboId, appState = state) {
  return ensureArray(appState.rodReelCombos).find((combo) => String(combo.id) === String(comboId));
}

function lineMinutes(line) {
  const exactMinutes = Math.max(0, calculateMinutes(line.startTime || "", line.endTime || ""));
  if (exactMinutes > 0) return exactMinutes;
  if (!line.startTime && !line.endTime) return Math.max(0, Number(line.durationHours) || 0) * 60;
  return 0;
}

function sameValue(first, second) {
  return JSON.stringify(first) === JSON.stringify(second);
}

function hasOwn(object, key) {
  return Object.hasOwn(object || {}, key);
}

function preserveUnchangedFields(result, draft, source) {
  if (!source) return result;
  const next = { ...result };
  Object.keys(source).forEach((key) => {
    if (sameValue(draft?.[key], source[key])) next[key] = structuredClone(source[key]);
  });
  emptyDefaults.forEach((value, key) => {
    if (!hasOwn(source, key) && !hasOwn(draft, key) && sameValue(next[key], value)) delete next[key];
  });
  Object.keys(next).forEach((key) => {
    if (next[key] === undefined && !hasOwn(source, key) && !hasOwn(draft, key)) delete next[key];
  });
  return next;
}

function sourceRecordById(records = [], id = "") {
  return ensureArray(records).find((item) => String(item?.id || "") === String(id || "")) || null;
}

function normalizeMaybeChangedRecord(record, source, normalize) {
  if (source && sameValue(record, source)) return structuredClone(source);
  const normalized = normalize(record);
  const result = preserveUnchangedFields(normalized, record, source);
  // Derived values can change even if nobody edited the cached field directly.
  if (source && ["startTime", "endTime", "durationHours", "lureId", "flasherId"].some(key => record[key] !== source[key])) {
    if (hasOwn(normalized, "lureMinutes")) result.lureMinutes = normalized.lureMinutes;
    if (hasOwn(normalized, "flasherMinutes")) result.flasherMinutes = normalized.flasherMinutes;
  }
  // A rigging change can invalidate a color even when its text was not edited.
  if (normalized.jigheadColor === "") result.jigheadColor = "";
  return result;
}

export function createTripDraft(trip = null) {
  trip = canonicalTripTime(trip);
  const draft = trip ? structuredClone(trip) : {
    id: "",
    title: "",
    date: "",
    expeditionId: "",
    experimentIds: [],
    location: "",
    locationId: "",
    launch: "",
    launchId: "",
    launchTime: "",
    linesPulledTime: "",
    idleHours: "",
    targetSpecies: "",
    method: "",
    intent: "serious",
    tripRating: 1,
    waterTemp: "",
    probeTemperatureProfile: [],
    waterClarity: "",
    flyHatch: "",
    waterLevel: "",
    weather: "",
    weatherFront: "",
    waveHeight: "",
    waveChop: "",
    wind: "",
    weatherData: null,
    structure: "",
    notes: "",
    notePhotos: [],
    people: [],
    gearUsed: [],
    catches: [],
    lostFish: []
  };
  draft.people = ensureArray(draft.people).map((person) => ({ ...person, id: person.id || createId() }));
  draft.gearUsed = ensureArray(draft.gearUsed).map((line) => ({ ...line, id: line.id || createId() }));
  draft.catches = ensureArray(draft.catches).map((fish) => ({ ...fish, id: fish.id || createId() }));
  draft.lostFish = ensureArray(draft.lostFish).map((fish) => ({ ...fish, id: fish.id || createId() }));
  if (!trip) draft.notePhotos = mediaRefs(draft.notePhotos);
  if (trip) draftSources.set(draft, structuredClone(trip));
  return draft;
}

export function sourceTripForDraft(draft) {
  return draftSources.get(draft) || null;
}

export function tripDraftIsPristine(draft) {
  const source = sourceTripForDraft(draft);
  return Boolean(source) && JSON.stringify(draft) === JSON.stringify(source);
}

function normalizeSetupLine(line = {}, context = {}) {
  const flags = context.methodFlags || tripMethodFlags(context.method);
  const combo = matchingCombo(line.comboId, context.state || state);
  const presentation = trimText(line.presentation);
  const leadcoreCapable = ["Outside Board", "Inside Board", "Chute Rod", "flatline-leadcore", "flatline"].includes(presentation);
  const dipseyColorCapable = ["high-diver", "low-diver"].includes(presentation.toLowerCase().replace(/[\s_]+/g, "-"));
  const attachedWeightCapable = leadcoreCapable;
  const downrigger = ["downrigger", "Downrigger"].includes(presentation);
  const normalized = {
    ...line,
    ...beadRigPatch(line),
    id: line.id || createId(),
    startTime: trimText(line.startTime),
    endTime: trimText(line.endTime),
    changeNote: trimText(line.changeNote),
    side: flags.trolling ? trimText(line.side) : "",
    lineLabel: flags.trolling ? trimText(line.lineLabel) : "",
    hasLeadcore: flags.trolling && leadcoreCapable ? Boolean(line.hasLeadcore) : false,
    comboId: trimText(line.comboId),
    rodId: combo?.rodId || trimText(line.rodId),
    reelId: combo?.reelId || trimText(line.reelId),
    lureId: trimText(line.lureId),
    rigging: trimText(line.rigging),
    riggingDetails: trimText(line.riggingDetails),
    ...normalizeRiggingFields(line),
    ...(flags.trolling && line.jigheadColor !== undefined ? { jigheadColor: "" } : {}),
    leader: flags.flyFishing ? trimText(line.leader) : "",
    leaderStrengthLb: leaderStrengthInput(line.leaderStrengthLb),
    tippet: flags.flyFishing ? trimText(line.tippet) : "",
    flasherId: flags.trolling ? trimText(line.flasherId) : "",
    presentation: flags.trolling ? presentation : "",
    distanceBehind: flags.trolling ? trimText(line.distanceBehind) : "",
    dipseyDiverColor: flags.trolling && dipseyColorCapable ? trimText(line.dipseyDiverColor) : "",
    attachedWeightOz: flags.trolling && attachedWeightCapable ? trimText(line.attachedWeightOz) : "",
    hasCheater: flags.trolling && downrigger ? Boolean(line.hasCheater) : false,
    cheaterLureId: flags.trolling && downrigger && line.hasCheater ? trimText(line.cheaterLureId) : ""
  };
  const floatRig = flags.floatFishing ? normalizeFloatRig(line.floatRig) : undefined;
  if (floatRig) normalized.floatRig = floatRig;
  else delete normalized.floatRig;
  normalized.lureMinutes = normalized.lureId ? lineMinutes(normalized) : 0;
  normalized.flasherMinutes = flags.trolling && normalized.flasherId ? lineMinutes(normalized) : 0;
  return normalized;
}

function setupLineIsNotEmpty(item) {
  return Boolean(
    item.startTime || item.endTime || Number(item.durationHours) > 0 || item.changeNote || item.lineLabel || item.hasLeadcore || item.experimentAssignments?.length || normalizeFloatRig(item.floatRig)
    || Object.keys(item.customFieldValues || {}).length
    || item.comboId || item.rodId || item.reelId || item.lureId || item.rigging || item.riggingDetails
    || item.flasherId || item.lureMinutes || item.flasherMinutes || item.presentation || item.distanceBehind
    || item.dipseyDiverColor || item.attachedWeightOz || item.leaderStrengthLb || item.hasCheater || item.cheaterLureId
  );
}

function fishHasDepthData(depthData) {
  return Boolean(depthData && Object.values(depthData).some((value) => value !== null && value !== undefined && value !== ""));
}

function normalizeFish(fish = {}, context = {}) {
  const flags = context.methodFlags || tripMethodFlags(context.method);
  const lost = Boolean(context.lost);
  const detailsUnknown = !lost && Boolean(fish.detailsUnknown);
  const setupLineValue = trimText(fish.setupLineValue || (fish.setupLineTarget === "cheater" ? `${fish.setupLineId || ""}::cheater` : fish.setupLineId || ""));
  const isCheater = setupLineValue.endsWith("::cheater") || fish.setupLineTarget === "cheater";
  const setupLineId = setupLineValue.split("::")[0] || trimText(fish.setupLineId);
  const presentation = trimText(fish.presentation);
  const mainDownrigger = ["downrigger", "Downrigger"].includes(presentation);
  const base = {
    ...fish,
    ...beadRigPatch(fish),
    id: fish.id || createId(),
    detailsUnknown,
    personId: detailsUnknown ? "" : trimText(fish.personId),
    species: lost ? "" : trimText(fish.species),
    possibleSpecies: lost ? trimText(fish.possibleSpecies || fish.species) : "",
    ...(!lost ? { gender: catchGender(fish.gender) } : {}),
    released: detailsUnknown || lost ? false : (hasOwn(fish, "kept") ? !Boolean(fish.kept) : Boolean(fish.released)),
    length: lost ? "" : trimText(fish.length),
    weight: lost ? "" : trimText(fish.weight),
    spotAssignmentMode: fish.spotAssignmentMode === "manual" ? "manual" : "automatic",
    spotId: trimText(fish.spotId),
    driftAssignmentMode: fish.driftAssignmentMode === "manual" ? "manual" : "automatic",
    driftId: trimText(fish.driftId),
    structureType: detailsUnknown ? "" : trimText(fish.structureType),
    time: detailsUnknown ? "" : trimText(fish.time),
    timeUnknown: detailsUnknown ? false : Boolean(fish.timeUnknown),
    waterDepth: detailsUnknown ? "" : trimText(fish.waterDepth),
    depthDown: detailsUnknown ? "" : trimText(fish.depthDown),
    presentation: !detailsUnknown && flags.trolling ? presentation : "",
    direction: !detailsUnknown && flags.trolling ? trimText(fish.direction) : "",
    fowCaught: !detailsUnknown && (flags.trolling || lost) ? trimText(fish.fowCaught) : "",
    gpsSpeed: !detailsUnknown && flags.trolling ? trimText(fish.gpsSpeed) : "",
    ballSpeed: !detailsUnknown && flags.trolling ? trimText(fish.ballSpeed) : "",
    ballTemp: !detailsUnknown && flags.trolling ? trimText(fish.ballTemp) : "",
    shaker: !detailsUnknown && flags.trolling ? Boolean(fish.shaker) : false,
    retrieve: !detailsUnknown && flags.casting ? trimText(fish.retrieve) : "",
    flyPresentation: !detailsUnknown && flags.flyFishing ? trimText(fish.flyPresentation) : "",
    rigging: !detailsUnknown && !flags.trolling ? trimText(fish.rigging) : "",
    riggingDetails: !detailsUnknown && !flags.trolling ? trimText(fish.riggingDetails) : "",
    ...normalizeRiggingFields(fish, !detailsUnknown && !flags.trolling),
    ballDepth: !detailsUnknown && flags.trolling ? trimText(fish.ballDepth) : "",
    deepestRigger: !detailsUnknown && flags.trolling && mainDownrigger && !isCheater ? Boolean(fish.deepestRigger) : false,
    flatlineWeightOz: !detailsUnknown && flags.trolling ? trimText(fish.flatlineWeightOz) : "",
    lineBehindBoard: !detailsUnknown && flags.trolling ? trimText(fish.lineBehindBoard) : "",
    leadcoreColors: !detailsUnknown && flags.trolling ? trimText(fish.leadcoreColors) : "",
    estimatedLureDepth: !detailsUnknown && flags.trolling ? trimText(fish.estimatedLureDepth) : "",
    dipseySetting: !detailsUnknown && flags.trolling ? trimText(fish.dipseySetting) : "",
    lineOut: !detailsUnknown && flags.trolling ? trimText(fish.lineOut) : "",
    estimatedDepth: !detailsUnknown && flags.trolling ? trimText(fish.estimatedDepth) : "",
    notes: trimText(fish.notes),
    metadataLocks: detailsUnknown ? { time: false, location: false, fow: false } : {
      time: Boolean(fish.metadataLocks?.time),
      location: Boolean(fish.metadataLocks?.location),
      fow: Boolean(fish.metadataLocks?.fow)
    },
    lockedLocationCoordinates: detailsUnknown ? null : (isUsableCoordinates(fish.lockedLocationCoordinates) ? fish.lockedLocationCoordinates : null),
    manualCoordinates: detailsUnknown ? null : (isUsableCoordinates(fish.manualCoordinates) ? fish.manualCoordinates : null),
    coordinates: detailsUnknown ? null : (isUsableCoordinates(fish.coordinates) ? fish.coordinates : null),
    photoLocationId: detailsUnknown ? "" : trimText(fish.photoLocationId),
    heroPhotoId: detailsUnknown ? "" : trimText(fish.heroPhotoId),
    photos: detailsUnknown ? [] : mediaRefs(fish.photos)
  };
  if (detailsUnknown) delete base.weatherData;
  if (!detailsUnknown && fishHasDepthData(fish.depthData)) Object.assign(base, fish.depthData);
  delete base.depthData;
  delete base.setupLineValue;
  delete base.kept;
  delete base.manualLatitude;
  delete base.manualLongitude;
  delete base.rodSelect;
  delete base.spotSelection;
  delete base.driftSelection;
  if (!detailsUnknown && flags.trolling) {
    return {
      ...base,
      setupLineId,
      setupLineTarget: isCheater ? "cheater" : "",
      lureId: trimText(fish.lureId)
    };
  }
  return {
    ...base,
    setupLineId: trimText(fish.setupLineId),
    setupLineTarget: "",
    rodId: trimText(fish.rodId),
    lureId: trimText(fish.lureId),
    presentation: ""
  };
}

function fishFromDraft(fish, sourceRecords, context) {
  const source = sourceRecordById(sourceRecords, fish.id);
  const result = normalizeMaybeChangedRecord(fish, source, item => normalizeFish(item, context));
  const drifting = context.methodFlags.drifting;
  const mode = drifting ? "driftAssignmentMode" : "spotAssignmentMode";
  const changed = !source || ["coordinates", "manualCoordinates", mode].some(key => !sameValue(fish[key], source[key]));
  if (changed && result[mode] !== "manual") {
    if (drifting) result.driftId = automaticDriftId(result, context.state.drifts || []);
    else result.spotId = automaticSpotId(result, context.state.spots || []);
  }
  return result;
}

function fishIsNotEmpty(item) {
  return Boolean(
    item.species || item.possibleSpecies || item.time || item.length || item.weight || item.detailsUnknown
    || item.timeUnknown || item.waterDepth || item.structureType || item.depthDown || item.rodId
    || item.setupLineId || item.lureId || item.presentation || item.direction || item.fowCaught
    || item.gpsSpeed || item.ballSpeed || item.ballTemp || item.shaker || item.retrieve
    || item.rigging || item.riggingDetails || item.ballDepth || item.deepestRigger
    || item.flatlineWeightOz || item.lineBehindBoard || item.leadcoreColors || item.estimatedLureDepth
    || item.dipseySetting || item.lineOut || item.estimatedDepth || isUsableCoordinates(item.manualCoordinates)
    || item.notes || ensureArray(item.photos).length || Object.keys(item.customFieldValues || {}).length
  );
}

export function tripFromDraft(draft = {}, context = {}) {
  if (tripDraftIsPristine(draft)) return structuredClone(sourceTripForDraft(draft));
  const sourceTrip = sourceTripForDraft(draft);
  draft = canonicalTripTime(draft);
  const appState = context.state || state;
  const flags = tripMethodFlags(draft.method);
  const leavingFloatFishing = !flags.floatFishing && isFloatFishing(sourceTrip?.method);
  const location = ensureArray(appState.locations).find((item) => item.id === trimText(draft.locationId));
  const launch = findLaunchByIdOrName(location, trimText(draft.launchId), draft.launch || "");
  const idleHours = Number(draft.idleHours || 0);
  const normalizedIdleHours = Number.isFinite(idleHours) ? Math.max(0, idleHours) : 0;
  const weatherData = draft.weatherData || null;
  const waveHeight = trimText(draft.waveHeight);
  const method = trimText(draft.method);
  const normalized = {
    ...structuredClone(draft),
    id: trimText(draft.id) || createId(),
    title: trimText(draft.title),
    date: trimText(draft.date),
    expeditionId: trimText(draft.expeditionId),
    experimentIds: [...new Set(ensureArray(draft.experimentIds).map(trimText).filter(Boolean))],
    location: location?.name || trimText(draft.location),
    locationId: location?.id || trimText(draft.locationId),
    launch: launch?.name || trimText(draft.launch),
    launchId: launch?.id || trimText(draft.launchId),
    launchTime: trimText(draft.launchTime),
    linesPulledTime: trimText(draft.linesPulledTime),
    idleHours: normalizedIdleHours,
    hours: tripHours(draft),
    targetSpecies: trimText(draft.targetSpecies),
    method,
    intent: draft.intent === "experimental" ? "experimental" : "serious",
    tripRating: normalizedTripRating(draft.tripRating),
    waterTemp: trimText(draft.waterTemp),
    thermoclineDepth: trimText(draft.thermoclineDepth) || undefined,
    probeTemperatureProfile: ensureArray(draft.probeTemperatureProfile).filter((entry) => entry?.temperature),
    waterClarity: trimText(draft.waterClarity),
    flyHatch: flags.flyFishing ? trimText(draft.flyHatch) : "",
    waterLevel: flags.flyFishing || flags.floatFishing ? trimText(draft.waterLevel) : "",
    weather: trimText(draft.weather),
    weatherFront: trimText(draft.weatherFront),
    waveHeight,
    waveChop: chopLabelForWaveHeight(waveHeight),
    wind: weatherWindText(weatherData),
    weatherData,
    structure: trimText(draft.structure),
    notes: trimText(draft.notes),
    notePhotos: mediaRefs(draft.notePhotos),
    people: sourceTrip && sameValue(draft.people, sourceTrip.people)
      ? structuredClone(sourceTrip.people || [])
      : ensureArray(draft.people).map((person) => ({ ...person, name: trimText(person.name) })).filter((person) => person.id && person.name),
    gearUsed: ensureArray(draft.gearUsed)
      .map((line) => normalizeMaybeChangedRecord(
        line,
        sourceRecordById(sourceTrip?.gearUsed, line.id),
        (item) => normalizeSetupLine(item, { state: appState, method, methodFlags: flags })
      ))
      .map(line => {
        if (leavingFloatFishing) delete line.floatRig;
        return line;
      })
      .filter(setupLineIsNotEmpty),
    catches: ensureArray(draft.catches)
      .map(fish => fishFromDraft(fish, sourceTrip?.catches, { state: appState, methodFlags: flags, lost: false }))
      .filter(fishIsNotEmpty),
    lostFish: ensureArray(draft.lostFish)
      .map(fish => fishFromDraft(fish, sourceTrip?.lostFish, { state: appState, methodFlags: flags, lost: true }))
      .filter(fishIsNotEmpty)
  };
  if (!normalized.thermoclineDepth) delete normalized.thermoclineDepth;
  const result = preserveUnchangedFields(normalized, draft, sourceTrip);
  if (sourceTrip && ["launchTime", "linesPulledTime", "idleHours"].some(key => draft[key] !== sourceTrip[key])) {
    result.hours = normalized.hours;
  }
  if (sourceTrip && draft.waveHeight !== sourceTrip.waveHeight) result.waveChop = normalized.waveChop;
  return result;
}
