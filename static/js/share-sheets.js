import { personLandingRate } from "./people-stats.js";
import { catchQuantity } from "./stats-workbench-model.js";

export const sheetLayouts = [
  { id: "datasheet", name: "Data sheet", description: "Trip stats, species, tackle, conditions and a compact catch table with angler names." },
  { id: "anglers", name: "By angler", description: "Compare each angler's stats and list their fish by name." }
];

// Resolve the roster separately from fish so a participant with no catches still appears.
function tripAnglers(trip, people, events, t) {
  const names = new Map();
  for (const { id, name } of [...people, ...(trip.people || [])]) {
    if (id && name?.trim() && !names.has(id)) names.set(id, name.trim());
  }
  const groups = new Map();
  const attend = id => {
    if (names.has(id) && !groups.has(id)) groups.set(id, { name: names.get(id), events: [] });
    return groups.get(id);
  };
  for (const person of trip.people || []) attend(person.id);
  const lines = new Map();
  for (const line of trip.gearUsed || []) {
    attend(line.personId);
    if (line.id) lines.set(line.id, line.personId);
  }
  const unassigned = { name: t("Unassigned"), events: [] };
  for (const event of events) {
    const id = event.fish.personId || lines.get(event.fish.setupLineId?.split("::")[0]);
    const group = attend(id) || unassigned;
    group.events.push(event);
    event.angler = group.name;
  }
  if (unassigned.events.length) groups.set("", unassigned);
  return [...groups.values()];
}

function totals(events) {
  let landed = 0, lost = 0, released = 0;
  const species = new Set();
  for (const { fish, count } of events) {
    if (!fish.landed) lost += count;
    else {
      landed += count;
      if (fish.released) released += count;
      if (count && fish.species?.trim()) species.add(fish.species.trim().toLowerCase());
    }
  }
  return { landed, lost, released, species: species.size };
}

function breakdown(events, nameFor) {
  const groups = new Map();
  for (const event of events) {
    const name = nameFor(event)?.trim();
    if (!name || !event.count) continue;
    const key = name.toLowerCase();
    if (!groups.has(key)) groups.set(key, { name, events: [], count: 0 });
    const group = groups.get(key);
    group.events.push(event);
    if (event.fish.landed) group.count += event.count;
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// Drop columns with no recorded values, then distribute the entire width among the rest.
function table(definitions, records, t) {
  const columns = definitions.filter(([key]) => records.some(row => row[key] !== "" && row[key] != null));
  const weight = columns.reduce((sum, [, , width]) => sum + width, 0);
  return {
    columns: columns.map(([, label, width]) => ({ label: t(label), width: 100 * width / weight })),
    rows: records.map(row => columns.map(([key]) => String(row[key] ?? "") || "—"))
  };
}

export function buildShareSheet({ layout, trip, people, events, options, format, biggest, size, t }) {
  const byAngler = layout === "anglers";
  const records = events.map(fish => ({
    fish, count: catchQuantity(fish), species: (fish.landed ? fish.species : fish.possibleSpecies)?.trim() || t("Fish"),
    ...format(fish)
  }));
  const anglers = tripAnglers(trip, people, records, t);
  const overall = totals(records);
  const showRate = options.landed && options.missed;
  const share = count => options.landed && overall.landed ? `${Math.round(100 * count / overall.landed)}%` : "";
  const best = (items, withName) => {
    if (!options.biggest) return "";
    const fish = biggest(items.filter(item => item.fish.landed).map(item => item.fish));
    if (!fish) return "";
    return withName ? `${size(fish)} · ${fish.species || t("Fish")}` : size(fish);
  };
  const species = items => breakdown(items, item => item.fish.landed ? item.species : "");
  const summaries = [];
  if (byAngler && anglers.length) {
    const rows = anglers.map(group => {
      const stat = totals(group.events);
      return {
        name: group.name, landed: options.landed ? stat.landed : "", lost: options.missed ? stat.lost : "",
        released: options.released ? stat.released : "", rate: showRate ? personLandingRate(stat) : "",
        species: options.species ? stat.species : "", share: share(stat.landed), best: best(group.events, true)
      };
    });
    const comparison = table([
      ["name", "Angler", 18], ["landed", "Landed", 9], ["lost", "Lost", 7], ["released", "Released", 10],
      ["rate", "Landing rate", 12], ["species", "Species", 9], ["share", "Catch share", 12], ["best", "Biggest fish", 23]
    ], rows, t);
    if (!options.timeline || comparison.columns.length > 1) summaries.push(comparison);
  } else if (!byAngler && options.highlights) {
    const mix = species(records);
    if (mix.length) summaries.push(table([
      ["name", "Species", 19], ["count", "Landed", 8], ["released", "Released", 10],
      ["share", "Catch share", 12], ["best", "Biggest fish", 16]
    ], mix.map(group => ({
      name: group.name, count: options.landed ? group.count : "", share: share(group.count),
      released: options.released ? totals(group.events).released : "", best: best(group.events, false)
    })), t));
    const tackle = breakdown(records, item => item.lure);
    if (tackle.length && options.bestLure) summaries.push(table([
      ["name", "Lure", 21], ["landed", "Landed", 9], ["lost", "Lost", 7], ["rate", "Landing rate", 13]
    ], tackle.map(group => {
      const stat = totals(group.events);
      return { name: group.name, landed: options.landed ? stat.landed : "", lost: options.missed ? stat.lost : "",
        rate: showRate ? personLandingRate(stat) : "" };
    }), t));
  }
  const sections = [];
  if (options.timeline) {
    const groups = byAngler ? anglers : [{ name: "", events: records }];
    const hasNames = anglers.some(group => group.name !== t("Unassigned"));
    for (const group of groups) {
      const visible = group.events.filter(({ fish }) => fish.landed || options.includeMisses);
      if (!visible.length && summaries.length && byAngler) continue;
      const rows = visible.map(item => ({
        ...item, angler: !byAngler && hasNames ? item.angler : "", result: t(item.fish.eventType),
        species: item.count === 1 ? item.species : `${item.count} × ${item.species}`, size: size(item.fish)
      }));
      const mix = byAngler && options.highlights ? species(group.events).map(item => `${item.count} × ${item.name}`).join("   ·   ") : "";
      sections.push({ name: group.name, mix, ...table([
        ["time", "Time", 9], ["angler", "Angler", 11], ["species", "Species", 15], ["result", "Result", 9],
        ["size", "Size", 12], ["fow", "FOW", 7], ["depth", "Depth", 9], ["speed", "Speed", 8],
        ["presentation", "Presentation", 12], ["lure", "Lure", 14], ["flasher", "Flasher", 12], ["direction", "Direction", 9]
      ], rows, t) });
    }
  }
  return {
    summaries, sections,
    landingRate: showRate && overall.landed + overall.lost ? personLandingRate(overall) : "",
    empty: !summaries.length && !sections.some(section => section.rows.length) && options.timeline
  };
}
