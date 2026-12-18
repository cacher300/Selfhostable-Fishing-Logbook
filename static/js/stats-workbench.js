import { activeStatsFilters, defaultStatsFilters, state, ui } from "./app-state.js";
import { els } from "./app-elements.js";
import { html, joinHtml, setHtml } from "./html.js";
import { sortIndicator } from "./sort-indicator.js";
import { StatsActivityHeatmap } from "./stats-heatmap.js";
import { isBaitLureType } from "./bait-lures.js";
import { allFields, fieldSections } from "./field-rules.js";
import { genderComparison } from "./gender-comparison.js";
import { ExpeditionAnalytics } from "./expedition-analytics.js";
import { basicOverviewStats, basicPatternStats, basicSizeStats, basicStatsTables, basicTrendCharts, buildBasicStats, buildCatchList, buildStats, comparisonCount, comparisonRows, comparisonTable, defaultSpreadRods, filterLabels, formatStat, nextTableSort, piePlot, spreadGoals, statsDateOptions, statsFilterOptions, statsLureSubtypeTypes, trendIndex, trendLines, whereReports } from "./stats-workbench-model.js";
import { activityModes, dateKey, statsDateWindow } from "./stats-calendar.js";
import { formatDisplayTime } from "./app-units.js";
import { syncStatsUrl } from "./app-control-events.js";
import { navigate } from "./router.js";
import { renderStatsLeaderboard } from "./leaderboard.js";
import { scopedTrips, recordMatchesStatsFilters } from "./stats-scope.js";
import { resolveTripLineRecord } from "./trolling-spread.js";
import { describeStatsAnswer, describeStatsCatchList, parseStatsQuery, reportLabel, statsAnswerSample, statsExtremeRow, statsQueryExamples, statsQueryUnderstood, statsTotalAnswer } from "./stats-query.js";
import { language, translate, translateMetricLabel } from "./language.js";

const byId = id => document.getElementById(id);
let a = "", b = "", matched = false, view = "", sourceKey = "", limit = 12, lastScope = "", threshold = 0;
let heatMode = "days", heatContext, ask = null, askScope = {};
let basicContext;
const basicSorts = {};
let spreadRods = String(defaultSpreadRods);
let spreadGoal = "numbers";
let currentReport, currentPie, currentTable, tableSort = null;
const menuOptions = (entries, selected, first) => html`${first ? html`<option value="">${translate(first)}</option>` : ""}${entries.map(v => {
  const [value, label] = typeof v === "string" ? [v,v] : [v.id,v.label];
  return html`<option value="${value}" ${value === selected ? "selected" : ""}>${label}</option>`;
})}`;
const menu = (id, entries, selected, first) => {
  const el = byId(id);
  setHtml(el, menuOptions(entries, selected, first));
  if (!selected && first) el.value = "";
};
const tab = (text, value, selected, key) => html`<button type="button" class="work-tab" data-work-action="${key}" data-value="${value}" aria-pressed="${String(selected)}">${translate(text)}</button>`;
const lineMetric = (m, id) => translateMetricLabel(m.columns.find(c => c.id === id)?.label || "");
const title = r => r.secondary ? `${r.name} · ${r.secondary}` : r.name;
function translateQueryNote(note) {
  if (language() !== "fr") return note;
  const patterns = [
    [/^“(.+)” leaves no groups, so it wasn’t applied\.$/, value => `« ${value} » ne laisse aucun groupe; l’option n’a pas été appliquée.`],
    [/^“(.+)” reads like a tackle weight; add “over” or “under” to set a fish weight cutoff\.$/, value => `« ${value} » ressemble à un poids de matériel. Ajoutez « over » ou « under » pour définir un seuil de poids du poisson.`],
    [/^“(.+)” can’t be used as a range; showing every (.+) band\.$/, (value, label) => `« ${value} » ne peut pas servir de plage; toutes les tranches de ${translate(label)} sont affichées.`],
    [/^No (.+) records cover “(.+)”\.$/, (label, value) => `Aucune donnée de ${translate(label)} ne couvre « ${value} ».`],
    [/^“(.+)” can’t be left out, so it was skipped\.$/, value => `Impossible d’exclure « ${value} »; cette demande a été ignorée.`],
    [/^“(.+)” only applies to measured reports such as depth, speed or temperature, so it wasn’t applied\.$/, value => `« ${value} » ne s’applique qu’aux rapports avec des mesures, comme la profondeur, la vitesse ou la température; l’option n’a pas été appliquée.`],
    [/^Only one value can narrow each comparison, so “(.+)” wasn’t applied\.$/, value => `Une seule valeur peut préciser chaque comparaison; « ${value} » n’a pas été appliqué.`],
    [/^Only one breakdown fits, so “(.+)” wasn’t applied\.$/, value => `Un seul découpage est possible; « ${translate(value.charAt(0).toUpperCase() + value.slice(1))} » n’a pas été appliqué.`]
  ];
  for (const [pattern, render] of patterns) {
    const match = note.match(pattern);
    if (match) return render(...match.slice(1));
  }
  return translate(note);
}
function translateQueryFilter(text) {
  if (language() !== "fr") return text;
  const named = text.match(/^(.+?): (not )?(.+)$/);
  if (named) return `${translate(named[1])} : ${named[2] ? "pas " : ""}${named[3].split(" or ").join(" ou ")}`;
  const measured = text.match(/^(.+?)\s*([<>≤≥=])\s*(.+)$/);
  if (measured) return `${translate(measured[1])} ${measured[2]} ${measured[3]}`;
  return text;
}
function tableBody(t) {
  return joinHtml(t.rows.map(r => html`<tr><th scope="row">${t.matrix ? t.heading === "Measure" ? translateMetricLabel(r.label) : r.label : html`<button type="button" class="work-link" data-work-source="${r.key}">${r.label}</button>`}</th>
    ${r.cells.map(c => html`<td>${c?.key ? html`<button type="button" class="work-link" data-work-source="${c.key}">${c.text}</button>${c.detail ? html`<small>${c.detail}</small>` : ""}` : c?.text ?? translate("None")}</td>`)}</tr>`));
}
// A typed answer shows a read-only header; sorting belongs to the full comparison table.
function table(t, sortable = true) {
  return html`<div class="work-table" tabindex="0" role="region" aria-label="${translate(t.matrix ? "Side-by-side comparison" : "Comparison data, horizontally scrollable")}"><table><thead><tr>
    ${t.columns.map(c => sortable ? html`<th scope="col" ${t.sort?.key === c.id ? html`aria-sort="${t.sort.direction}"` : ""}><button type="button" class="work-sort" data-work-sort="${c.id}" title="${translate("Sort by")} ${translateMetricLabel(c.label)}"><span>${translateMetricLabel(c.label)}</span>${sortIndicator}</button></th>`
      : html`<th scope="col" class="work-plain-head">${translateMetricLabel(c.label)}</th>`)}
    </tr></thead><tbody>${tableBody(t)}</tbody></table></div>`;
}
function bars(m, rows, focus = "", answer = false) {
  const max = Math.max(0,...m.rows.map(r => r.values[m.metric] ?? 0)), label = lineMetric(m,m.metric);
  return html`<div class="work-bars" aria-label="${label}">
    ${rows.map(r => html`
    <button type="button" class="work-bar${focus && r.name === focus ? " is-focus" : ""}" data-work-source="${r.key}" ${answer ? html`aria-expanded="false" aria-controls="statsAskSources"` : ""}>
      <span class="work-bar-name">${title(r)}<small>${answer ? statsAnswerSample(m,r) : `${r.values.trips} ${translate(r.values.trips === 1 ? "trip" : "trips")}${r.values.hours !== null ? ` · ${formatStat(r.values.hours)} h` : ""}`}</small></span>
      <span class="work-track" aria-hidden="true"><i style="width:${max ? (r.values[m.metric] || 0) / max * 100 : 0}%"></i></span><strong>${formatStat(r.values[m.metric],label)}${answer ? html`<span class="visually-hidden"> ${label}</span>` : ""}</strong>
    </button>`)}</div>`;
}
// A trend line needs every group on an ordered axis and at least two steps along it.
const trendOk = plot => !!plot && !plot.partial && plot.steps > 1;
function line(m, hideEmpty, plot = trendLines(m,hideEmpty), { emptyText = "No measured points in this scope. Use the table for logged counts.", axisLabel = "" } = {}) {
  const label = lineMetric(m,m.metric);
  if (!plot) return html`<p>${translate(emptyText)}</p>`;
  const x = p => 58 + 492*p.x, y = p => 10 + 120*p.y, named = plot.lines.some(l => l.name);
  const viewLeft = axisLabel ? 58 : 0, viewWidth = 560 - viewLeft;
  return html`<figure class="work-line${axisLabel ? " work-line-labeled" : ""}">
    ${axisLabel ? "" : html`<figcaption>${label} · ${formatStat(plot.lo,label)} ${translate("to")} ${formatStat(plot.hi,label)}</figcaption>`}
    <div class="work-line-chart">
    <svg viewBox="${viewLeft} 0 ${viewWidth} 170" preserveAspectRatio="none" role="img" aria-label="${axisLabel || label} ${translate("from")} ${plot.first} ${translate("to")} ${plot.last}${named ? `: ${plot.lines.map(l => l.name).join(", ")}` : ""}">
      <line x1="58" x2="58" y1="10" y2="130" class="work-axis"></line>
      <line x1="58" x2="550" y1="130" y2="130" class="work-axis"></line>
      ${plot.yTicks.map(tick => html`<line x1="58" x2="550" y1="${10 + 120*tick.position}" y2="${10 + 120*tick.position}" class="work-gridline"></line>`)}
      ${plot.xTicks.map(tick => html`
        <line x1="${58 + 492*tick.x}" x2="${58 + 492*tick.x}" y1="130" y2="134" class="work-axis"></line>
      `)}
      ${plot.lines.map(l => html`<g style="${l.color ? `--series:${l.color}` : ""}">
        ${l.segments.map(s => html`<polyline points="${s.map(p => `${x(p)},${y(p)}`).join(" ")}"></polyline>`)}
        ${l.points.map(p => html`<circle cx="${x(p)}" cy="${y(p)}" r="2.5"><title>${l.name ? `${l.name} · ` : ""}${p.name}: ${formatStat(p.value,label)}</title></circle>`)}
      </g>`)}
    </svg>
    <div class="work-line-y-labels" aria-hidden="true">${plot.yTicks.map(tick => html`
      <span style="top:${(10 + 120*tick.position) / 170 * 100}%">${formatStat(tick.value,label)}</span>`)}</div>
    <div class="work-line-x-labels" aria-hidden="true">${plot.xTicks.map((tick,index) => html`
      <span class="${plot.xTicks.length === 1 ? "center" : index === 0 ? "start" : index === plot.xTicks.length - 1 ? "end" : "center"}"
        style="left:${(x(tick) - viewLeft) / viewWidth * 100}%">${tick.name}</span>`)}</div>
    ${axisLabel ? html`<span class="work-line-y-title" aria-hidden="true">${axisLabel}</span>` : ""}
    </div>
    ${axisLabel ? html`<div class="work-line-x-title" aria-hidden="true">${translate("Date")}</div>` : ""}
    ${named ? html`<ul class="work-line-legend">${plot.lines.map(l => html`<li><i aria-hidden="true" style="background:${l.color}"></i>${l.name}</li>`)}</ul>` : ""}
    ${plot.hidden ? html`<p class="work-note">${plot.hidden} ${translate(plot.hidden === 1 ? "more line is in the table." : "more lines are in the table.")}</p>` : ""}</figure>`;
}
function pieMessage(message) {
  const measure = message.match(/^(.+) does not add up across groups\. Choose a count or fishing effort for a pie chart\.$/);
  if (measure) return `${translateMetricLabel(measure[1])} ${translate("does not add up across groups. Choose a count or fishing effort for a pie chart.")}`;
  const empty = message.match(/^No positive values for (.+) in this comparison\.$/);
  if (empty) return `${translate("No positive values for")} ${translateMetricLabel(empty[1])} ${translate("in this comparison.")}`;
  return translate(message);
}
function pieCaption(caption) {
  const parts = caption.match(/^(.+): (.+) total in these groups$/);
  return parts ? `${translateMetricLabel(parts[1])}${language() === "fr" ? " : " : ": "}${parts[2]} ${translate("total in these groups")}` : translate(caption);
}
function pie(plot) {
  if (!plot.slices.length) return html`<div class="work-pie-notice"><p>${pieMessage(plot.message)}</p>
    ${plot.suggestion ? html`<button class="button secondary" type="button" data-work-action="pie-measure" data-value="${plot.suggestion.id}">${translate("Use")} ${translate(plot.suggestion.label)}</button>` : ""}</div>`;
  return html`<figure class="work-pie"><figcaption>${pieCaption(plot.caption)}</figcaption>
    <svg viewBox="0 0 100 100" role="img" aria-label="${translate("Pie chart")}. ${pieCaption(plot.caption)}">${plot.slices.map(s => html`
      <path d="${s.path}" fill="${s.color}" data-work-source="${s.key}"><title>${s.name}: ${formatStat(s.value)} (${s.share})</title></path>`)}</svg>
    <div class="work-pie-legend">${plot.slices.map(s => html`<button type="button" data-work-source="${s.key}">
      <i aria-hidden="true" style="background:${s.color}"></i><span>${s.name}</span><strong>${formatStat(s.value)} · ${s.share}</strong></button>`)}</div>
  </figure>`;
}
const chartNames = { table:translate("Table"), bar:translate("Bar chart"), line:translate("Trend line"), pie:translate("Pie chart") };
// The chart a typed question asked for, or the closest one these groups can show, with the reason when it differs.
function askedChart(m, chart, hideEmpty) {
  const trend = trendLines(m,hideEmpty), trendable = trendOk(trend);
  const ordered = trendable && (m.active.chart === "line" || ["month","year","hour","weekday"].includes(m.split));
  if (chart === "table") return { view:"table" };
  if (chart === "pie") {
    const plot = piePlot(m);
    if (plot.slices.length) return { view:"pie", plot };
    const view = ordered ? "line" : "bar";
    return { view, plot:view === "line" ? trend : null, warning:`${pieMessage(plot.message)} ${translate("This shows a")} ${chartNames[view]} ${translate("instead.")}` };
  }
  if (chart === "line") return trendable ? { view:"line", plot:trend }
    : { view:"bar", warning:translate("A line chart needs groups in order, such as months, years, hours or measured ranges, so this shows a bar chart.") };
  if (chart === "auto" && ordered) return { view:"line", plot:trend };
  return { view:"bar" };
}
function clearPair(keepPie = false) { a = ""; b = ""; matched = false; sourceKey = ""; view = keepPie && view === "pie" ? "pie" : ""; limit = 12; tableSort = null; }
function setHideEmpty(value) {
  ui.activeStatsHideEmpty = value; sourceKey = ""; syncStatsUrl(); renderAdvancedStats();
}
function resetScope() {
  Object.assign(activeStatsFilters, defaultStatsFilters);
  ui.activeStatsDateRange = "all"; ui.activeStatsMethod = "All methods"; ui.activeStatsMinTrips = 0; ui.activeStatsMinHours = 0;
  ui.statsDateFrom = ""; ui.statsDateTo = ""; heatContext = undefined;
  ui.activeStatsSort = "fishPerHour"; ui.activeStatsIncludeLost = false; ui.activeStatsHideEmpty = false; threshold = 0; byId("workSize").value = "";
  ui.activeStatsCompareBy = ""; ui.activeStatsCompareSplit = ""; ui.activeStatsCompareMetric = ""; ui.activeStatsLureSubtypeType = "";
  byId("statsAskInput").value = ""; ask = null;
  clearPair(); syncStatsUrl();
}

export function showExpeditionStats(id) {
  ui.statsExpeditionId = id;
  ui.statsAdvancedOpen = false;
  byId("basicStatsPanel").open = true;
  resetScope();
  navigate("stats");
  byId("statsPanel").scrollIntoView({ block:"start" });
}
// The question's own settings (exclusions, maximums, extra size cuts) apply only while its answer is showing.
const asked = () => ask && !ask.failed ? ask.q : null;
const askKey = scopeKey => JSON.stringify([scopeKey,ui.activeStatsCompareBy,ui.activeStatsCompareSplit,ui.activeStatsCompareMetric,a,b,threshold,ui.activeStatsMinTrips,ui.activeStatsMinHours]);
function runQuery(query) {
  // "What about coho" or "now by month" builds on the answer that is showing.
  const q = parseStatsQuery(query, basicContext.logbook, new Date(), asked());
  if (!query.trim() || !statsQueryUnderstood(q)) {
    ask = query.trim() ? { q, failed:true } : null;
    renderAsk();
    return;
  }
  applyQuestion(q);
}
function applyQuestion(q, refining = false) {
  clearPair();
  Object.assign(activeStatsFilters, defaultStatsFilters, q.filters);
  ui.activeStatsMethod = q.method || "All methods";
  ui.activeStatsDateRange = q.date || "all"; ui.statsDateFrom = q.from; ui.statsDateTo = q.to;
  ui.activeStatsMinTrips = q.minTrips || 0; ui.activeStatsMinHours = q.minHours || 0;
  threshold = q.threshold || 0; byId("workSize").value = q.threshold || "";
  const whole = q.total || q.list;
  ui.activeStatsCompareBy = whole ? "" : q.report; ui.activeStatsCompareSplit = whole ? "" : q.split; ui.activeStatsCompareMetric = whole ? "" : q.metric; ui.activeStatsLureSubtypeType = "";
  ask = { q, pending:true, key:"", warnings:[], refining, more:0 };
  syncStatsUrl(); renderAdvancedStats();
}
// "best lure in the morning" reads the lure × time-of-day split and keeps only the morning rows.
function askView(m, q) {
  if (!q.splitValue || m.split !== q.split) return m;
  const rows = m.rows.filter(r => r.secondary === q.splitValue);
  return { ...m, split:"", rows:rows.map(r => ({ ...r, secondary:"" })) };
}

function askHour(selected) {
  const hours = Array.from({ length:24 }, (_, i) => {
    const id = `${String(i).padStart(2,"0")}:00`;
    return { id, label:formatDisplayTime(id) };
  });
  return html`<select data-ask-field="hour" aria-label="${translate("Hour")}">${menuOptions(hours,selected,"All hours")}</select>`;
}

function askRefinements(m, q) {
  const field = (key, label, entries, selected, first) => html`<label>${translate(label)}
    <select data-ask-field="${key}">${menuOptions(entries,selected,first)}</select></label>`;
  const dates = statsDateOptions(basicContext.logbook.trips).filter(d => d.id !== "custom" || q.date === "custom")
    .map(d => ({ id:d.id, label:d.id === "custom" ? m.dateWindow.label : translate(d.label) }));
  const filter = key => {
    const selected = key === "method" ? q.method : q.filters[key];
    const entries = basicContext.filters[key].map(id => ({ id, label:key === "method" ? translate(id) : id }));
    const conditions = q.where.filter(w => w.report === whereReports[key]);
    if (selected && !entries.some(v => v.id === selected)) entries.push({ id:selected, label:selected });
    const empty = key === "method" ? "All methods" : defaultStatsFilters[key];
    return html`<label>${translate(filterLabels[key])}<select data-ask-field="${key}">
      ${conditions.length ? html`<option disabled selected>${conditions.map(w => translateQueryFilter(w.text)).join(" · ")}</option>` : ""}
      ${menuOptions(entries,selected,empty)}
    </select></label>`;
  };
  const comparison = !q.total && !q.list;
  const hour = comparison && !q.split && m.splits.some(s => s.id === "hour");
  const minTrips = [...new Set([2,3,5,10,q.minTrips])].filter(n => n > 0 && (!q.maxTrips || n <= q.maxTrips)).sort((x,y) => x-y);
  return html`<div class="work-ask-fields" id="statsAskFields" ${ask.refining ? "" : "hidden"}>
    ${field("date","Date range",dates,q.date || "all")}
    ${filter("species")}${filter("location")}${filter("waterClarity")}
    ${filter("method")}
    ${comparison ? field("minTrips","Min trips",minTrips.map(String),String(q.minTrips),"No minimum") : ""}
    ${hour ? html`<label>${translate("Hour")}${askHour("")}</label>` : ""}
  </div>`;
}

function refineQuestion(key, value) {
  const q = asked();
  if (key === "date") Object.assign(q, { date:value, from:"", to:"" });
  else if (key === "hour") Object.assign(q, { split:value ? "hour" : "", splitValue:value });
  else if (key === "minTrips") q.minTrips = Number(value);
  else {
    q.where = q.where.filter(w => w.report !== whereReports[key]);
    if (key === "method") q.method = value;
    else if (value) q.filters[key] = value;
    else delete q.filters[key];
  }
  applyQuestion(q,ask.refining);
  const result = byId("statsAskResult");
  const field = result.querySelector(`[data-ask-field="${key}"]`);
  (field?.offsetWidth ? field : result.querySelector('[data-work-action="ask-refine"]')).focus({ preventScroll:true });
}

function askHeader(m, heading, summary, chips, comparison = false) {
  return html`<div class="work-ask-toolbar">
    <div class="work-ask-title"><h3>${heading}</h3>
      ${comparison && ask.q.split === "hour" && ask.q.splitValue ? askHour(ask.q.splitValue) : ""}
      <span>${summary}</span>
    </div>
    <div class="work-ask-controls">
      ${comparison && m.columns.length ? html`<select id="statsAskMeasure" aria-label="${translate("Measure")}">
        ${menuOptions(m.columns.map(c => ({ id:c.id, label:translateMetricLabel(c.label) })),m.metric)}
      </select>` : ""}
      <button type="button" class="button secondary" data-work-action="ask-refine" aria-expanded="${String(ask.refining)}" aria-controls="statsAskFields">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 6h4m4 0h8M2 14h8m4 0h4"/><circle cx="8" cy="6" r="2"/><circle cx="12" cy="14" r="2"/></svg>
        ${translate("Refine")}
      </button>
    </div>
  </div>
  ${askRefinements(m,ask.q)}
  ${chips.length ? html`<ul class="work-ask-chips" aria-label="${translate("How your question was read")}">${chips.map(c => html`<li>${c}</li>`)}</ul>` : ""}`;
}

const askMore = remaining => remaining > 0 ? html`<button type="button" class="work-link" data-work-action="ask-more">${translate("Show more")} (${remaining} ${translate("remaining")})</button>` : "";

// Read back the settings that were actually applied so the answer never claims more than the workbench shows.
function renderAsk(full, hideEmpty) {
  const result = byId("statsAskResult");
  byId("statsAskExamples").hidden = !!asked();
  byId("statsAskNew").hidden = !ask;
  if (!ask) { setHtml(result, ""); return; }
  const { q } = ask;
  if (ask.failed) {
    const message = language() === "fr"
      ? `Impossible de trouver « ${q.query} » dans le carnet. Essayez un leurre, une espèce, un plan d’eau, une condition, un moment de la journée ou l’un des exemples.`
      : `Couldn’t match “${q.query}” to anything in your logbook. Try a lure, species, waterbody, condition, time of day, or one of the examples.`;
    setHtml(result, html`<p class="work-ask-warning">${message}</p>`);
    return;
  }
  if (full.dateWindow.error) { setHtml(result, html`<p class="work-ask-warning">${full.dateWindow.error}</p>`); return; }
  const filters = Object.entries(activeStatsFilters).filter(([, v]) => v && !/^All /.test(v));
  const method = ui.activeStatsMethod && ui.activeStatsMethod !== "All methods" ? translate(ui.activeStatsMethod) : "";
  const units = full.units;
  const scopeChips = [...(q.followUp && q.previous ? [`${translate("Building on")}: “${q.previous}”`] : []),
    ...(q.date && q.date !== "all" ? [translate(full.dateWindow.label)] : []), ...(method ? [`${translate("Method")}: ${method}`] : []),
    ...filters.map(([k, v]) => `${translate(filterLabels[k] || k)}: ${v}`), ...q.where.map(w => translateQueryFilter(w.text)),
    ...(q.under ? [`${translate("Size")} < ${formatStat(q.under)} ${units.fishLength}`] : []), ...(q.overWeight ? [`${translate("Weight")} ≥ ${formatStat(q.overWeight)} ${units.fishWeight}`] : []),
    ...(q.underWeight ? [`${translate("Weight")} < ${formatStat(q.underWeight)} ${units.fishWeight}`] : []), ...q.corrections.map(c => `${translate("Read")} “${c.from}” ${translate("as")} “${c.to}”`)];
  const notes = [...q.notes.map(note => translateQueryNote(note)), ...(q.unknown.length ? [`${translate("Ignored")}: ${q.unknown.join(", ")}.`] : [])];
  const warningsHtml = warnings => warnings.map(w => html`<p class="work-ask-warning">${w}</p>`);
  if (q.total) {
    const { metrics, trip, tripLabel, message } = statsTotalAnswer(full,q.metric,q);
    const t = full.totals;
    const tripLink = trip ? html`<button type="button" class="work-link work-ask-trip" data-view-trip="${trip.id}">
      <span>${translate(tripLabel)} · ${trip.date}${trip.location ? ` · ${trip.location}` : ""}</span>
      <strong>${full.fishByTrip.get(trip.id)} ${translate("fish landed")}${full.hoursByTrip.get(trip.id) ? ` · ${formatStat(full.hoursByTrip.get(trip.id))} h` : ""}</strong>
    </button>` : "";
    setHtml(result, html`<div class="work-ask-answer">${askHeader(full, translate("Totals"), message, scopeChips)}
      ${warningsHtml(notes)}
      ${q.tripLength ? tripLink : ""}
      ${metrics.length ? html`<div class="work-ask-totals">${metricCards(metrics)}</div>` : ""}
      ${q.tripLength ? "" : tripLink}
      ${t.measured || t.weighed ? html`<p class="work-ask-size">${[
        t.measured ? `${translate("Longest")}: ${formatStat(t.maxLength)} ${units.fishLength}` : "",
        t.weighed ? `${translate("Heaviest")}: ${formatStat(t.maxWeight)} ${units.fishWeight}` : ""
      ].filter(Boolean).join(" · ")}</p>` : ""}
    </div>`);
    return;
  }
  if (q.list) {
    const list = buildCatchList(basicContext.logbook, askScope, { metric:q.metric, threshold, under:q.under, overWeight:q.overWeight, underWeight:q.underWeight }, new Date());
    const count = q.limit || 10 + ask.more, size = f => [f.length !== null ? `${formatStat(f.length)} ${units.fishLength}` : "", f.weight !== null ? `${formatStat(f.weight)} ${units.fishWeight}` : ""].filter(Boolean).join(" · ");
    if (threshold) scopeChips.unshift(`${translate("Size")} ≥ ${formatStat(threshold)} ${units.fishLength}`);
    setHtml(result, html`<div class="work-ask-answer">
      ${askHeader(full, translate("Fish list"), describeStatsCatchList(list, { limit:count, metric:q.metric }), scopeChips)}
      ${warningsHtml(notes)}
      ${list.fish.length ? html`<ol class="work-ask-list">${list.fish.slice(0, count).map(f => html`<li><button type="button" class="work-link work-ask-trip" data-view-trip="${f.tripId}">
        <span>${f.count > 1 ? `${f.count} × ` : ""}${f.species}<small>${[f.date, formatDisplayTime(f.time), f.lure, f.location, f.released ? translate("Released") : ""].filter(Boolean).join(" · ")}</small></span>
        <strong>${size(f)}</strong></button></li>`)}</ol>` : ""}
      ${!q.limit ? askMore(list.fish.length - count) : ""}</div>`);
    return;
  }
  const m = askView(full, q), narrowed = m !== full, own = m.active.id === q.report;
  const only = own && q.only.length ? q.only : [];
  const rows = comparisonRows(m, hideEmpty).filter(r => !only.length || only.includes(r.name));
  const extreme = own && q.extreme && !q.focus ? statsExtremeRow(m, q.extreme, rows) : "";
  const focus = own ? q.focus || extreme : "";
  const heading = `${translate(m.active.id === "lure" ? "Lures" : m.active.label)}${m.split ? ` ${translate("by")} ${translate(reportLabel(m.split))}` : ""}`;
  const chips = [
    ...(narrowed && q.split !== "hour" ? [`${translate(reportLabel(q.split))}: ${q.splitValue}`] : []), ...scopeChips,
    ...(ui.activeStatsMinTrips ? [`${translate("At least")} ${ui.activeStatsMinTrips} ${translate(ui.activeStatsMinTrips === 1 ? "trip" : "trips")}`] : []), ...(q.maxTrips ? [`${translate("At most")} ${q.maxTrips} ${translate(q.maxTrips === 1 ? "trip" : "trips")}`] : []),
    ...(ui.activeStatsMinHours ? [`${translate("At least")} ${formatStat(ui.activeStatsMinHours)} ${translate("Hours").toLowerCase()}`] : []), ...(q.maxHours ? [`${translate("At most")} ${formatStat(q.maxHours)} ${translate("Hours").toLowerCase()}`] : []),
    ...(threshold ? [`${translate("Size")} ≥ ${formatStat(threshold)} ${m.units.fishLength}`] : []), ...(q.ascending ? [translate("Lowest first")] : []), ...(q.limit ? [`${translate("Maximum")}: ${q.limit}`] : [])
  ];
  const warnings = [...ask.warnings];
  if (q.report && m.active.id !== q.report) warnings.push(language() === "fr"
    ? `${translate(reportLabel(q.report))} n’est pas disponible dans ce périmètre; voici ${translate(m.active.label)}.`
    : `${reportLabel(q.report)} isn’t available in this scope, so this shows ${m.active.label}.`);
  const absent = only.filter(name => !m.rows.some(r => r.name === name));
  if (absent.length) warnings.push(language() === "fr"
    ? `Aucune donnée pour ${absent.map(n => `« ${n} »`).join(" ou ")} dans ${translate(m.active.label)} pour cette période.`
    : `No records for ${absent.map(n => `“${n}”`).join(" or ")} in ${m.active.label} for this scope.`);
  // With no records at all, "No matching records" already explains why nothing was measured.
  const measured = m.rows.length > 0;
  if (measured && q.metricWords && q.metric && m.metric !== q.metric) warnings.push(language() === "fr"
    ? `« ${q.metricWords} » n’est pas mesuré pour ${translate(m.active.label)}; la mesure ${lineMetric(m, m.metric) || "par défaut"} est affichée.`
    : `“${q.metricWords}” isn’t measured for ${m.active.label}; showing ${lineMetric(m, m.metric) || "the default measure"}.`);
  if (q.missing.length) warnings.push(language() === "fr"
    ? `Impossible de trouver ${q.missing.map(x => `« ${x} »`).join(" ou ")} à comparer dans ce périmètre.`
    : `Couldn’t find ${q.missing.map(x => `“${x}”`).join(" or ")} to compare in this scope.`);
  if (q.splitValue && !narrowed) warnings.push(language() === "fr"
    ? `Aucune donnée de ${translate(reportLabel(q.split))} pour cette comparaison; « ${q.splitValue} » n’a pas été appliqué.`
    : `No ${reportLabel(q.split)} records for this comparison, so “${q.splitValue}” wasn’t applied.`);
  if (measured && own && q.extreme && !q.focus && !extreme) warnings.push(language() === "fr"
    ? `Aucun groupe de ${translate(m.active.label)} n’a de valeur ici; impossible de sélectionner l’extrême demandé.`
    : `No ${m.active.label.toLowerCase()} group has a value here, so “${q.extremeWords}” can’t be picked.`);
  warnings.push(...notes);
  const ranked = rows.filter(r => Number.isFinite(r.values[m.metric]))
    .sort((x, y) => q.ascending ? x.values[m.metric] - y.values[m.metric] : y.values[m.metric] - x.values[m.metric]);
  const pair = a && b && !m.split;
  const shown = pair ? [a, b].map(name => m.rows.find(r => r.name === name)).filter(Boolean) : ranked.slice(0, q.limit || Math.max(5, only.length) + ask.more);
  const focusRow = focus && ranked.find(r => r.name === focus);
  if (focusRow && !shown.includes(focusRow)) shown.push(focusRow);
  let visual = shown.length && m.compareOptions.length ? bars(m, shown, focus, true) : "";
  // "Pie chart of species" or "plot it by month" draws the answer; a size distribution is a histogram even when no chart was named.
  const chart = q.chart || (m.active.chart === "histogram" ? "histogram" : "");
  if (chart && m.compareOptions.length && rows.length) {
    const mm = only.length ? { ...m, rows:m.rows.filter(r => only.includes(r.name)) } : m;
    const picked = askedChart(mm, chart, hideEmpty);
    chips.push(`${translate("Chart")}: ${chart === "histogram" && picked.view === "bar" ? translate("Histogram") : chartNames[picked.view]}`);
    if (picked.warning) warnings.push(picked.warning);
    if (picked.view === "pie") visual = pie(picked.plot);
    else if (picked.view === "line") visual = line(mm, hideEmpty, picked.plot);
    else if (picked.view === "table") visual = table(comparisonTable(mm, a, b, q.ascending ? { key:m.metric, direction:"ascending" } : null, q.limit || 12, hideEmpty), false);
    else if (!(a && b && !m.split) && ranked.length) {
      // Months, hours and size ranges keep their order; other groups are ranked.
      const at = r => trendIndex(r.name, m.active.id), steps = !q.limit && !q.ascending && ranked.every(r => Number.isFinite(at(r)));
      const cap = q.limit || (steps ? 24 : 12), latest = steps && ["month","year"].includes(m.active.id);
      const ordered = steps ? [...ranked].sort((x, y) => at(x) - at(y) || x.secondary.localeCompare(y.secondary)) : ranked;
      const list = latest ? ordered.slice(-cap) : ordered.slice(0, cap);
      if (focusRow && !list.includes(focusRow)) list.push(focusRow);
      visual = html`${bars(m, list, focus, true)}${!q.limit && ordered.length > cap ? html`<p class="work-note">Showing the ${latest ? "latest" : steps ? "first" : q.ascending ? "lowest" : "top"} ${cap} of ${ordered.length}. The full comparison has the rest.</p>` : ""}`;
    }
  }
  const summary = describeStatsAnswer(m, { a, b, ranked, shown:chart ? ranked.length : shown.length, focus, lead:extreme ? q.extremeWords : "" });
  setHtml(result, html`<div class="work-ask-answer">
    ${askHeader(m, heading, summary, chips, true)}
    ${warningsHtml(warnings)}
    ${visual}
    <div id="statsAskSources"></div>
    <div class="work-ask-footer">
      ${!pair && !chart && !q.limit ? askMore(ranked.length - shown.length) : ""}
      <button type="button" class="work-link" data-work-action="ask-details">${translate("See the full comparison")}</button>
    </div>
  </div>`);
}

function renderLeaderboardFilters(book) {
  const filters = statsFilterOptions(book);
  const dates = statsDateOptions(book.trips);
  const methods = ["All methods", ...filters.method];
  if (!dates.some((option) => option.id === ui.activeStatsDateRange)) ui.activeStatsDateRange = "all";
  if (!methods.includes(ui.activeStatsMethod)) ui.activeStatsMethod = "All methods";
  menu("leaderboardDateFilter", dates.map(option => ({ ...option, label:translate(option.label) })), ui.activeStatsDateRange);
  menu("leaderboardMethodFilter", methods.map(method => ({ id:method, label:translate(method) })), ui.activeStatsMethod);
  menu("leaderboardLocationFilter", ["All locations", ...filters.location].map((value, index) => ({ id:value, label:index === 0 ? translate(value) : value })), activeStatsFilters.location);
  menu("leaderboardSpeciesFilter", ["All species", ...filters.species].map((value, index) => ({ id:value, label:index === 0 ? translate(value) : value })), activeStatsFilters.species);
  menu("leaderboardPersonFilter", ["All people", ...filters.person].map((value, index) => ({ id:value, label:index === 0 ? translate(value) : value })), activeStatsFilters.person);

  const customDates = ui.activeStatsDateRange === "custom";
  byId("leaderboardCustomDates").hidden = !customDates;
  byId("leaderboardDateFrom").value = ui.statsDateFrom;
  byId("leaderboardDateTo").value = ui.statsDateTo;
  byId("leaderboardDateHint").textContent = statsDateWindow({
    date: ui.activeStatsDateRange,
    from: ui.statsDateFrom,
    to: ui.statsDateTo
  }).error || translate("Includes both dates.");
}

function renderCustomStats() {
  const panel = byId("customStatsPanel");
  const options = Object.entries(allFields(state.settings)).map(([id,field]) => ({
    id, label:[translate(fieldSections[field.scope]),field.label,...(field.methods || []),...(field.gearTypes || []),
      field.outcome && translate(field.outcome === "catch" ? "Landed" : "Missed"),field.archived && translate("Archived")].filter(Boolean).join(" · ")
  }));
  panel.hidden = !options.length;
  if (!panel.open || panel.hidden) return;
  const select = byId("customStatsField");
  menu(select.id, options, select.value);
  const { rows, count, summary, library, standalone } = basicContext.model.customField(select.value);
  const headings = standalone ? ["Answer","Answers"] : ["Answer","Answers","Landed","Missed"];
  setHtml(byId("customStatsResults"), html`
    ${library ? html`<p>${translate(standalone ? "All saved records, independent of trip filters." : "Answers count all saved records. Fish totals use filtered trips.")}</p>` : ""}
    ${count ? html`<p>${translate("Answers")}: ${count}
      ${summary ? html` · ${translate("Average")}: ${summary.average} · ${translate("Min")}: ${summary.min} · ${translate("Max")}: ${summary.max}` : ""}</p>
      <div class="basic-table-scroll"><table class="basic-table">
        <thead><tr>${headings.map(label => html`<th scope="col">${translate(label)}</th>`)}</tr></thead>
        <tbody>${rows.map(row => html`<tr><th scope="row">${row.value}</th><td>${row.answers}</td>
          ${standalone ? "" : html`<td>${row.landed}</td><td>${row.missed}</td>`}</tr>`)}</tbody>
      </table></div>` : html`<p>${translate("No recorded results.")}</p>`}`);
}

function bind(root) {
  if (root.dataset.workBound) return;
  root.dataset.workBound = "true";
  byId("customStatsPanel").addEventListener("toggle", renderCustomStats);
  byId("customStatsField").addEventListener("change", renderCustomStats);
  const basicDialog = document.createElement("dialog");
  basicDialog.className = "dialog basic-ranking-dialog";
  basicDialog.setAttribute("aria-labelledby", "basicDialogTitle");
  setHtml(basicDialog, html`<div class="dialog-content">
    <div class="dialog-header"><div><h2 id="basicDialogTitle"></h2><p id="basicDialogCount"></p></div>
      <button class="icon-button" type="button" data-work-action="basic-close" aria-label="${translate("Close expanded table")}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
    </div>
    <div id="basicDialogControls"></div>
    <div id="basicDialogTable"></div>
  </div>`);
  root.append(basicDialog);
  // Keep an open rod-count editor usable even when correcting an input leaves no matching setups.
  const ranking = (id, size) => basicStatsTables(basicContext.model, id !== "spread" && ui.activeStatsHideEmpty, size, basicSorts, spreadRods, spreadGoal)
    .find(table => table.id === id);
  function drawExpanded(table) {
    byId("basicDialogCount").textContent = `${table.total} ${translate(table.total === 1 ? "result" : "results")}`;
    setHtml(byId("basicDialogTable"), basicRankingContents(table, "basicDialogTitle"));
  }
  function refreshRanking(id) {
    const preview = ranking(id,5);
    const container = byId("basicStatsBreakdowns").querySelector(`[data-basic-table="${id}"]`);
    if (preview && container) {
      setHtml(container, basicRankingContents(preview, `basic-${id}`));
      const count = container.closest(".basic-ranking").querySelector("[data-basic-count]");
      count.textContent = previewCount(preview);
    }
    if (basicDialog.open && basicDialog.dataset.basicTableId === id) drawExpanded(ranking(id,Infinity));
    return container;
  }
  root.addEventListener("input", e => {
    if (!e.target.matches("[data-spread-rods]")) return;
    spreadRods = e.target.value;
    for (const input of root.querySelectorAll("[data-spread-rods]")) {
      if (input !== e.target) input.value = spreadRods;
    }
    refreshRanking("spread");
  });
  const advanced = byId("advancedStatsPanel");
  advanced.addEventListener("toggle", () => {
    if (advanced.open === ui.statsAdvancedOpen || document.body.dataset.activeView !== "stats") return;
    ui.statsAdvancedOpen = advanced.open;
    syncStatsUrl();
    if (advanced.open) renderAdvancedStats();
  });
  root.addEventListener("click", e => {
    const source = e.target.closest("[data-work-source]");
    if (source) {
      const answer = source.closest("#statsAskResult");
      if (answer) {
        const panel = byId("statsAskSources");
        const key = source.dataset.workSource;
        const row = panel.dataset.source === key ? null : currentReport.rows.find(r => r.key === key);
        panel.dataset.source = row ? key : "";
        for (const item of answer.querySelectorAll("button[data-work-source]")) {
          item.setAttribute("aria-expanded", String(!!row && item.dataset.workSource === key));
        }
        if (source.classList.contains("work-bar")) source.after(panel);
        setHtml(panel, sourceTrips(currentReport,row));
        if (row) panel.scrollIntoView({block:"nearest",inline:"nearest"});
        return;
      }
      sourceKey = sourceKey === source.dataset.workSource ? "" : source.dataset.workSource;
      renderSources(currentReport);
      if (sourceKey) byId("workSources").scrollIntoView({block:"nearest",inline:"nearest"});
      return;
    }
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.dataset.basicExpand !== undefined) {
      const selected = ranking(btn.dataset.basicExpand,Infinity);
      if (!selected) return;
      basicDialog.dataset.basicTableId = selected.id;
      byId("basicDialogTitle").textContent = translate(selected.label);
      setHtml(byId("basicDialogControls"), rankingControls(selected));
      drawExpanded(selected);
      basicDialog.showModal();
      return;
    }
    if (btn.dataset.basicSort !== undefined) {
      const id = btn.dataset.basicSort;
      basicSorts[id] = nextTableSort(basicSorts[id], btn.dataset.basicColumn);
      const inDialog = basicDialog.contains(btn);
      const container = refreshRanking(id);
      const updated = inDialog ? byId("basicDialogTable") : container;
      updated?.querySelector(`[data-basic-column="${btn.dataset.basicColumn}"]`)?.focus({preventScroll:true});
      return;
    }
    if (btn.dataset.workAction === "basic-close") { basicDialog.close(); return; }
    if (btn.dataset.workSort !== undefined) {
      tableSort = nextTableSort(currentTable.sort,btn.dataset.workSort);
      currentTable = comparisonTable(currentReport,a,b,tableSort,limit,ui.activeStatsHideEmpty);
      const el = btn.closest("table");
      el.querySelector("th[aria-sort]")?.removeAttribute("aria-sort");
      btn.closest("th").setAttribute("aria-sort",tableSort.direction);
      setHtml(el.tBodies[0],tableBody(currentTable));
      return;
    }
    if (btn.dataset.workAsk !== undefined) {
      byId("statsAskInput").value = btn.dataset.workAsk;
      runQuery(btn.dataset.workAsk);
      // Guide samples sit below the answer, so bring the answer into view.
      if (btn.closest("#statsAskGuide")) {
        byId("statsAskGuide").open = false;
        byId("statsAskForm").scrollIntoView({ block:"start" });
      }
      if (e.detail === 0) byId("statsAskInput").focus({ preventScroll:true });
      return;
    }
    if (btn.id === "statsAskNew") {
      resetScope();
      renderAdvancedStats();
      byId("statsAskInput").focus({ preventScroll:true });
      return;
    }
    if (btn.dataset.workAction === "ask-refine") {
      ask.refining = !ask.refining;
      btn.setAttribute("aria-expanded",String(ask.refining));
      byId("statsAskFields").hidden = !ask.refining;
      return;
    }
    if (btn.dataset.workAction === "ask-more") {
      const result = byId("statsAskResult"), selector = ".work-bar, .work-ask-trip";
      const before = result.querySelectorAll(selector).length;
      ask.more += 10;
      renderAsk(ask.q.list ? basicContext.model : currentReport,ui.activeStatsHideEmpty);
      result.querySelectorAll(selector)[before]?.focus({preventScroll:true});
      return;
    }
    if (btn.dataset.workAction === "ask-details") {
      ui.statsAdvancedOpen = true; syncStatsUrl(); renderAdvancedStats();
      advanced.scrollIntoView({ block:"start" });
      return;
    }
    if (btn.id === "workAllTrips") {
      ui.statsExpeditionId = "";
      resetScope();
    }
    else if (btn.id === "workReset") resetScope();
    else if (btn.dataset.workAction === "show-empty") {
      setHideEmpty(false);
      (byId("workViews").querySelector('[aria-pressed="true"]') || byId("statsCompareBySelect")).focus({preventScroll:true});
      return;
    }
    else if (btn.dataset.workAction === "heat-mode") {
      if (btn.dataset.value !== heatMode) { heatMode = btn.dataset.value; drawHeatmap(true); }
      return;
    }
    else if (btn.dataset.workDay !== undefined) {
      byId("workDayDetail").textContent = btn.getAttribute("aria-label");
      return;
    }
    else if (btn.dataset.workAction === "topic") {
      ui.activeStatsCompareBy = btn.dataset.value; ui.activeStatsCompareSplit = ""; ui.activeStatsCompareMetric = ""; ui.activeStatsLureSubtypeType = ""; clearPair(true); syncStatsUrl();
    } else if (btn.dataset.workAction === "view") { view = btn.dataset.value; sourceKey = ""; }
    else if (btn.dataset.workAction === "more") limit += 30;
    else if (btn.dataset.workAction === "pie-measure") {
      ui.activeStatsCompareMetric = btn.dataset.value; sourceKey = ""; syncStatsUrl(); renderAdvancedStats();
      byId("workViews").querySelector('[data-value="pie"]').focus({preventScroll:true});
      return;
    }
    else return;
    renderAdvancedStats();
    const replacement = [...root.querySelectorAll("button")].find(node => node.id ? node.id === btn.id : node.dataset.workAction === btn.dataset.workAction && node.dataset.value === btn.dataset.value && node.dataset.workSource === btn.dataset.workSource);
    if (replacement && !btn.isConnected) replacement.focus({ preventScroll:true });
  });
  root.addEventListener("submit", e => {
    if (e.target.id !== "statsAskForm") return;
    e.preventDefault();
    runQuery(byId("statsAskInput").value);
    if (asked() && matchMedia("(pointer: coarse)").matches) byId("statsAskInput").blur();
  });
  root.addEventListener("change", e => {
    const el = e.target;
    if (el.matches("[data-spread-goal]")) {
      spreadGoal = el.value;
      delete basicSorts.spread;
      for (const select of root.querySelectorAll("[data-spread-goal]")) select.value = spreadGoal;
      refreshRanking("spread");
      return;
    }
    if (el.dataset.askField && asked()) {
      refineQuestion(el.dataset.askField,el.value);
      return;
    }
    if (el.id === "statsAskMeasure" && ask && !ask.failed) {
      ask.q.metric = el.value;
      ask.q.metricWords = "";
      applyQuestion(ask.q,ask.refining);
      byId("statsAskMeasure")?.focus({ preventScroll:true });
      return;
    }
    if (el.id === "workHideEmpty") { setHideEmpty(el.checked); return; }
    if (el.id === "statsCompareSubtypeType") {
      ui.activeStatsCompareBy = "lureType";
      ui.activeStatsLureSubtypeType = el.value;
      clearPair(true); syncStatsUrl(); renderAdvancedStats(); return;
    }
    if (el.id === "workA") { a = el.value; view = ""; limit = 12; tableSort = null; }
    else if (el.id === "workB") { b = el.value; view = ""; limit = 12; tableSort = null; }
    else if (el.id === "workMatched") matched = el.checked;
    else if (el.id === "workSize") threshold = Math.max(0,Number(el.value) || 0);
    else if (el.id === "workDateFrom" || el.id === "workDateTo") {
      ui[el.id === "workDateFrom" ? "statsDateFrom" : "statsDateTo"] = el.value;
      syncStatsUrl();
    }
    else if (el.id === "workTarget") { activeStatsFilters.targetSpecies = el.value; syncStatsUrl(); }
    else return;
    if (!a || !b) matched = false;
    sourceKey = ""; renderAdvancedStats();
  });
}

function drawHeatmap(keepPosition = false) {
  const {trips,fishByTrip,bounds,month,today} = heatContext;
  const heat = StatsActivityHeatmap.build(trips,{fishForTrip:t => fishByTrip.get(t.id) || 0, bounds, month, mode:heatMode, today});
  const modes = byId("workHeatModes");
  if (!modes.childElementCount) setHtml(modes,joinHtml(activityModes.map(o => tab(translate(o.label),o.id,false,"heat-mode"))));
  for (const btn of modes.children) btn.setAttribute("aria-pressed", String(btn.dataset.value === heatMode));
  const previous = els.statsActivityHeatmap.querySelector(".activity-heatmap-scroll");
  const fraction = keepPosition && previous && previous.scrollWidth > previous.clientWidth
    ? previous.scrollLeft / (previous.scrollWidth - previous.clientWidth) : 0;
  setHtml(els.statsActivityHeatmap,StatsActivityHeatmap.render(heat));
  if (fraction) {
    const rail = els.statsActivityHeatmap.querySelector(".activity-heatmap-scroll");
    rail.scrollLeft = fraction * (rail.scrollWidth - rail.clientWidth);
  }
  els.statsActivitySummary.textContent = heat.summary;
}

function syncHeatmap(m, scopeKey, month) {
  const today = new Date(), day = dateKey(today);
  if (heatContext?.book === state && heatContext.scopeKey === scopeKey && heatContext.day === day) return;
  heatContext = {book:state, scopeKey, day, today, trips:m.trips, fishByTrip:m.fishByTrip, bounds:m.dateWindow.bounds, month};
  drawHeatmap();
}

const metricCards = metrics => joinHtml(metrics.map(s => html`<article class="metric-card"><span>${translate(s.label)}</span><strong>${s.value}</strong>${s.detail ? html`<small>${translate(s.detail)}</small>` : ""}</article>`));
const sourceTrip = t => html`<button class="work-link" type="button" data-view-trip="${t.id}">${t.date} · ${t.title || t.location || translate("View trip")}</button>`;

const basicRankingContents = (table, headingId) => table.rows.length ? html`
  ${table.goalHint ? html`<p class="basic-ranking-empty">${translate(table.goalHint)}</p>` : ""}
  <div class="basic-table-scroll" tabindex="0" role="region" aria-label="${translate(table.label)} ${translate("table, horizontally scrollable")}">
    <table class="basic-table" aria-labelledby="${headingId}">
      <thead><tr>${table.columns.map((column, index) => {
        const key = index === 0 ? "group" : String(index);
        return html`<th scope="col" ${table.sort?.key === key ? html`aria-sort="${table.sort.direction}"` : ""}><button type="button" class="work-sort" data-basic-sort="${table.id}" data-basic-column="${key}" title="${translate("Sort by")} ${translateMetricLabel(column)}"><span>${translateMetricLabel(column)}</span>${sortIndicator}</button></th>`;
      })}</tr></thead>
      <tbody>${table.rows.map(row => html`
        <tr><th scope="row"><div class="basic-row">
          <span class="basic-rank" aria-hidden="true"></span>
          <div><span class="basic-row-name">${["quality","turns"].includes(table.id) ? translate(row.name) : row.name}</span>${row.detail ? html`<small>${["quality","spread"].includes(table.id) ? translate(row.detail) : row.detail}</small>` : ""}
            <span class="basic-share" aria-hidden="true"><i style="width:${Math.round(row.share * 100)}%"></i></span></div>
        </div></th>${row.values.map(value => html`<td>${value}</td>`)}</tr>`)}</tbody>
    </table>
  </div>
` : table.error ? html`<p class="basic-ranking-empty" role="alert">${translate(table.error)}</p>`
  : html`<p class="basic-ranking-empty">${translate(table.empty || "No recorded results.")}</p>`;

const rankingControls = table => table.id === "spread" ? html`
  <div class="spread-controls">
    <label>${translate("Number of rods")}
      <input type="number" min="1" step="1" required inputmode="numeric" data-spread-rods value="${spreadRods}">
    </label>
    <label>${translate("Optimize for")}
      <select data-spread-goal>${menuOptions(spreadGoals,spreadGoal)}</select>
    </label>
  </div>` : "";
const previewCount = table => table.total > table.rows.length ? `${table.rows.length} ${translate("of")} ${table.total}` : "";

const basicRanking = table => html`
  <section class="basic-ranking" aria-labelledby="basic-${table.id}">
    <header class="basic-ranking-header">
      <h5 id="basic-${table.id}">${translate(table.label)}</h5>
      <div class="basic-ranking-actions">
        <span data-basic-count>${previewCount(table)}</span>
        <button type="button" class="basic-expand" data-basic-expand="${table.id}" aria-label="${translate("Expand")} ${translate(table.label)}">${translate("Expand")}</button>
      </div>
    </header>
    ${rankingControls(table)}
    ${table.hint ? html`<p class="basic-ranking-empty">${translate(table.hint)}${table.reference ? html`<br>${table.reference}` : ""}</p>` : ""}
    <div data-basic-table="${table.id}">${basicRankingContents(table, `basic-${table.id}`)}</div>
  </section>`;

function renderBasic(model, scope, hideEmpty, today) {
  const dialog = document.querySelector(".basic-ranking-dialog");
  if (dialog.open) dialog.close();
  const empty = !model.trips.length;
  for (const [id, metrics] of [["basicStatsHighlights", empty ? [] : basicSizeStats(model, hideEmpty)], ["basicStatsPatterns", empty ? [] : basicPatternStats(model, hideEmpty)]]) {
    const grid = byId(id), shown = metrics.some(stat => stat.value !== "None");
    setHtml(grid, shown ? metricCards(metrics) : "");
    grid.closest(".basic-section").hidden = !shown;
  }
  const genderGrid = byId("basicStatsGender");
  const genderMetrics = genderComparison(basicContext.logbook, scope, model, hideEmpty, today);
  setHtml(genderGrid, metricCards(genderMetrics));
  genderGrid.closest(".basic-section").hidden = empty;
  byId("basicStatsGenderEmpty").hidden = genderMetrics.length > 0;
  if (empty) {
    setHtml(byId("basicStatsBreakdowns"), html`<p class="work-empty" role="status">${translate("No completed trips match these filters.")}</p>`);
    return;
  }
  const sections = [];
  for (const table of basicStatsTables(model, hideEmpty, 5, basicSorts, spreadRods, spreadGoal)) {
    if (sections.at(-1)?.title === table.section) sections.at(-1).tables.push(table);
    else sections.push({ title:table.section, tables:[table] });
  }
  setHtml(byId("basicStatsBreakdowns"), joinHtml(sections.map((section, index) => html`
    <section class="basic-section" aria-labelledby="basic-section-${index}">
      <h4 class="basic-section-title" id="basic-section-${index}">${translate(section.title)}</h4>
      <div class="basic-rankings">${section.tables.map(basicRanking)}</div>
    </section>`)));
}

export function renderAdvancedStats() {
  const root = els.statsPanel;
  const activeView = document.body.dataset.activeView;
  if (activeView !== "leaderboard" && (!root || activeView !== "stats")) return;
  const book = basicContext?.source === state && basicContext.expeditionId === ui.statsExpeditionId
    ? basicContext.logbook : ExpeditionAnalytics.statsBook(state, ui.statsExpeditionId);
  const expedition = ui.statsExpeditionId ? book.expeditions[0]?.name || translate("No expedition") : "";
  if (activeView === "leaderboard") renderLeaderboardFilters(book);
  const base = { ...activeStatsFilters, expeditionId:ui.statsExpeditionId, method:ui.activeStatsMethod, date:ui.activeStatsDateRange, from:ui.statsDateFrom, to:ui.statsDateTo };
  if (activeView === "leaderboard") {
    byId("leaderboardExpedition").hidden = !expedition;
    byId("leaderboardExpedition").textContent = expedition;
    renderStatsLeaderboard(scopedTrips(book), (record,trip) => {
      const r = resolveTripLineRecord({ ...record,trip });
      return recordMatchesStatsFilters({ ...r, personId:r.personId || r.setupLine?.personId || "" });
    }, base);
    return;
  }
  bind(root);
  byId("workAllTrips").hidden = !expedition;
  byId("workAllTrips").textContent = language() === "fr" ? "Toutes les sorties" : "All trips";
  if (expedition && basicContext?.expeditionId !== ui.statsExpeditionId) byId("basicStatsPanel").open = true;
  const scopeKey = JSON.stringify(base);
  // Changing a control replaces the typed question, along with the settings only the question could set.
  if (ask && !ask.pending && !ask.failed && ask.key !== askKey(scopeKey)) ask = null;
  const extra = asked();
  const scope = askScope = extra?.where.length ? { ...base, where:extra.where } : base;
  const fullKey = JSON.stringify(scope);
  const basicPanel = byId("basicStatsPanel"), advancedPanel = byId("advancedStatsPanel");
  advancedPanel.open = ui.statsAdvancedOpen;
  const heatCard = els.statsActivityHeatmap.closest("section");
  const hideEmpty = ui.activeStatsHideEmpty;
  const today = new Date();
  const basicKey = JSON.stringify([fullKey, hideEmpty, dateKey(today)]);
  const basicChanged = basicContext?.logbook !== book || basicContext?.key !== basicKey;
  if (basicChanged) basicContext = { source:state, logbook:book, expeditionId:ui.statsExpeditionId, key:basicKey, model:buildBasicStats(book,scope,today), filters:statsFilterOptions(book) };
  const basic = basicContext.model;
  renderCustomStats();
  const filterOptions = basicContext.filters;
  for (const [key, id, empty] of [
    ["method","statsMethodFilter","All methods"],["location","statsLocationFilter","All locations"],["launch","statsLaunchFilter","All areas"],
    ["person","statsPersonFilter","All people"],["species","statsSpeciesFilter","All species"],["lure","statsLureFilter","All lures"],
    ["lureColor","statsLureColorFilter","All lure colors"],["lureType","statsLureTypeFilter","All lure types"],
    ["flasher","statsFlasherFilter","All flashers"],["weather","statsWeatherFilter","All weather"],["waterClarity","statsWaterClarityFilter","All clarity"],
    ["rating","statsRatingFilter","All ratings"],["month","statsMonthFilter","All months"]
  ]) {
    const value = scope[key] || empty, entries = filterOptions[key];
    const values = [empty,...entries,...(value === empty || entries.includes(value) ? [] : [value])];
    menu(id,values.map(item => ({ id:item, label:item === empty || key === "method" ? translate(item) : item })),value);
  }
  if (basicChanged) setHtml(byId("statsAskExamples"),joinHtml(statsQueryExamples(book).map(q => html`<button type="button" class="work-ask-example" data-work-ask="${q}">${q}</button>`)));
  menu("workTarget",filterOptions.targetSpecies,scope.targetSpecies,"Any target");
  byId("workHideEmpty").checked = hideEmpty;
  menu("statsDateFilter",statsDateOptions(book.trips).map(option => ({...option,label:translate(option.label)})),scope.date);
  byId("workCustomDates").hidden = scope.date !== "custom";
  byId("workDateFrom").value = scope.from;
  byId("workDateTo").value = scope.to;
  byId("workDateHint").textContent = basic.dateWindow.error || translate("Includes both dates.");
  byId("statsActiveScope").textContent = [expedition,translate(basic.dateWindow.label),scope.method === "All methods" ? translate("All methods") : scope.method,...Object.values(activeStatsFilters).filter(v => v && !/^All /.test(v)),...(scope.where || []).map(w => w.text)].filter(Boolean).join(" · ");
  for (const section of [els.statsMetricGrid, heatCard, byId("statsTimeTrends"), basicPanel, advancedPanel]) section.hidden = !!basic.dateWindow.error;
  if (basic.dateWindow.error) { finishAsk(basic,scopeKey,hideEmpty); return; }
  syncHeatmap(basic,fullKey,scope.month);
  if (basicChanged) {
    setHtml(els.statsMetricGrid,metricCards(basicOverviewStats(basic,hideEmpty)));
    setHtml(byId("statsTimeTrends"),joinHtml(basicTrendCharts(basic).map(chart => html`
      <section class="stats-time-chart" aria-labelledby="trend-${chart.id}">
        <h3 id="trend-${chart.id}">${translate(chart.label)}</h3>
        ${line({rows:chart.rows,metric:chart.id,active:{id:"date"},columns:[{id:chart.id,label:chart.unit}]},hideEmpty,undefined,{
          emptyText:"No recorded values in this scope.", axisLabel:chart.id === "meanWeight" ? `${translate("Weight")} (${chart.unit})` : translateMetricLabel(chart.unit)
        })}
      </section>`)));
    renderBasic(basic, scope, hideEmpty, today);
  }
  // A typed answer reads the comparison, so it is built while an answer is showing even if Advanced Stats is closed.
  if (!advancedPanel.open && (!extra || extra.total || extra.list)) { finishAsk(basic,scopeKey,hideEmpty); return; }
  const signature = JSON.stringify([fullKey,ui.activeStatsCompareBy,ui.activeStatsCompareSplit,ui.activeStatsLureSubtypeType]);
  if (signature !== lastScope) { clearPair(true); lastScope = signature; }
  if (ask?.pending) {
    a = ask.q.a; b = ask.q.b; limit = ask.q.limit || 12;
    if (ask.q.ascending && !(a && b)) view = "table";
  }
  const options = () => ({ report:ui.activeStatsCompareBy, split:ui.activeStatsCompareSplit, metric:ui.activeStatsCompareMetric, lureSubtypeType:ui.activeStatsCompareBy === "lureType" ? ui.activeStatsLureSubtypeType : "",
    a,b,matched,threshold,minTrips:ui.activeStatsMinTrips,minHours:ui.activeStatsMinHours,
    maxTrips:extra?.maxTrips || 0, maxHours:extra?.maxHours || 0, under:extra?.under || 0, overWeight:extra?.overWeight || 0, underWeight:extra?.underWeight || 0 });
  let comparison = buildStats(book,scope,options(),today);
  if (ask?.pending && [a, b].some(name => name && !comparison.names.includes(name))) {
    const absent = [a, b].filter(name => name && !comparison.names.includes(name));
    ask.warnings.push(language() === "fr"
      ? `Aucune donnée pour ${absent.map(n => `« ${n} »`).join(" ou ")} dans ${translate(comparison.active.label)} pour cette période.`
      : `No records for ${absent.map(n => `“${n}”`).join(" or ")} in ${comparison.active.label} for this scope.`);
    a = ""; b = "";
    comparison = buildStats(book,scope,options(),today);
  }
  if (ask?.pending && ask.q.chart) {
    // A pie needs counts that add up, so "pie chart of lures" shows landed fish rather than fish per hour.
    const plot = ask.q.chart === "pie" && !ask.q.metric ? piePlot(comparison) : null;
    if (plot && !plot.slices.length && plot.suggestion && plot.suggestion.id !== comparison.metric) {
      ui.activeStatsCompareMetric = plot.suggestion.id; syncStatsUrl();
      comparison = buildStats(book,scope,options(),today);
    }
    view = askedChart(comparison,ask.q.chart,hideEmpty).view;
  }
  renderComparison(comparison, hideEmpty);
  finishAsk(comparison,scopeKey,hideEmpty);
}

// A typed answer stays only while the workbench still shows the settings it chose.
function finishAsk(m, scopeKey, hideEmpty) {
  if (ask?.failed) ask = null;
  else if (ask) {
    const key = askKey(scopeKey);
    if (ask.pending) Object.assign(ask,{ pending:false, key });
    else if (ask.key !== key) ask = null;
  }
  renderAsk(m,hideEmpty);
}

function renderComparison(m, hideEmpty) {
  for (const [id,value] of [["statsMinHoursInput",ui.activeStatsMinHours],["statsMinTripsInput",ui.activeStatsMinTrips]]) {
    if (document.activeElement !== byId(id)) byId(id).value = value;
  }
  if (currentReport?.metric !== m.metric) tableSort = null;
  if (ask?.pending && ask.q.ascending) tableSort = { key:m.metric, direction:"ascending" };
  currentReport = m;
  const groups = [...new Set(m.compareOptions.map(d => d.group))];
  setHtml(byId("workTopics"),groups.length ? joinHtml(groups.map(g => tab(g,m.compareOptions.find(d => d.group === g).id,g === m.active.group,"topic")))
    : html`<span class="work-no-options" role="status">${translate("No categories have recorded data.")}</span>`);
  const compareOptions = m.compareOptions.filter(report => report.group === m.active.group).map(report => ({ ...report, label:translate(report.label) }));
  const compareValue = compareOptions.some(report => report.id === m.active.id) ? m.active.id : "";
  menu("statsCompareBySelect",compareOptions,compareValue,!compareOptions.length ? "No comparable categories" : compareValue ? undefined : "Choose a comparison");
  byId("statsCompareBySelect").disabled = !compareOptions.length;
  const subtypeTypes = statsLureSubtypeTypes(state);
  byId("statsCompareSubtypeField").hidden = m.active.id !== "lureType" || !subtypeTypes.length;
  menu("statsCompareSubtypeType",[...subtypeTypes,...(ui.activeStatsLureSubtypeType && !subtypeTypes.includes(ui.activeStatsLureSubtypeType) ? [ui.activeStatsLureSubtypeType] : [])],ui.activeStatsLureSubtypeType,"All lure types");
  menu("statsCompareSplitSelect",m.splits.map(split => ({ ...split, label:translate(split.label) })),m.split,m.splits.length ? "No split" : "No useful split");
  byId("workSplitField").hidden = !m.splits.length;
  menu("statsCompareMetricSelect",m.columns.map(column => ({ ...column, label:translateMetricLabel(column.label) })),m.metric,m.columns.length ? undefined : "No compatible measures");
  byId("statsCompareMetricSelect").disabled = !m.columns.length;
  menu("workA",m.names.filter(n => n !== b),a,"All groups"); menu("workB",m.names.filter(n => n !== a),b,"All groups");
  byId("workAField").hidden = byId("workBField").hidden = m.names.length < 2;
  byId("workMatched").checked = matched; byId("workMatched").disabled = !(a && b);
  byId("workMatchField").hidden = !m.pairEnabled || m.names.length < 2; byId("workSizeField").hidden = (m.active.id !== "sizes" && !threshold) || !m.compareOptions.length; byId("workSizeUnit").textContent = `(${m.units.fishLength})`;
  byId("workMinHoursField").hidden = !ui.activeStatsMinHours && !m.columns.some(c => c.id === "hours");
  const pieData = piePlot(m), trend = trendLines(m,hideEmpty);
  const charts = m.active.chart === "line" && !m.split ? ["line"] : ["bar",...(trendOk(trend) ? ["line"] : [])];
  const views = m.rows.length > 1 ? ["table",...charts,...(pieData.suitable ? ["pie"] : [])] : [];
  if (view && (!views.includes(view) || (view === "pie" && !m.compareOptions.length))) view = "";
  const selectedView = m.rows.length <= 1 ? "table" : view || (a && b ? "table" : m.chart);
  currentPie = selectedView === "pie" && m.compareOptions.length ? pieData : null;
  const formats = chartNames;
  setHtml(byId("workViews"),joinHtml(views.map(v => tab(formats[v],v,selectedView === v,"view"))));
  const subtypeType = ui.activeStatsLureSubtypeType;
  byId("workReportTitle").textContent = m.active.id === "lureType" && subtypeType
    ? `${translate(subtypeType)} ${translate(isBaitLureType(subtypeType) ? "species" : "subtypes")}` : translate(m.active.label);
  byId("statsCompareNote").textContent = m.note;
  byId("statsCompareNote").hidden = !m.note;
  const rows = comparisonRows(m,hideEmpty);
  currentTable = selectedView === "table" && m.compareOptions.length ? comparisonTable(m,a,b,tableSort,limit,hideEmpty) : null;
  byId("workReportCount").textContent = m.rows.length ? `${comparisonCount(m,rows,currentTable).replace(/\bgroup(s)?\b/g, (_, plural) => translate(plural ? "groups" : "group")).replace(/\bmeasures?\b/g, value => translate(value))} · ${lineMetric(m,m.metric)}` : "";
  const total = currentTable?.total ?? rows.length;
  const output = !m.rows.length ? html`<p class="work-empty"><strong>${translate("No recorded results")}</strong><br>${translate("Try another report or widen your filters.")}</p>`
    : currentPie ? pie(currentPie) : hideEmpty && !total ? html`<p class="work-empty"><strong>${translate("All results are hidden")}</strong><br>${translate("No recorded nonzero values in this comparison.")}</p><button class="button secondary" type="button" data-work-action="show-empty">${translate("Show all results")}</button>`
    : currentTable ? table(currentTable) : selectedView === "line" ? line(m,hideEmpty,trend) : bars(m,rows.slice(0,limit));
  setHtml(byId("comparisonBuilderTable"),html`${output}${m.rows.length > 0 && total > limit && (selectedView === "table" || selectedView === "bar") ? html`<button class="button secondary" type="button" data-work-action="more">${translate("Show more")} (${total - limit} ${translate("remaining")})</button>` : ""}`);
  renderSources(m);
}

function renderSources(m) {
  const row = (currentPie ? currentPie.slices : m.rows).find(r => r.key === sourceKey);
  setHtml(byId("workSources"),sourceTrips(m,row));
}

function sourceTrips(m, row) {
  return row ? html`<aside><h5>${translate("Trips behind")} ${title(row)}</h5>${m.evidence.filter(t => row.tripIds.includes(t.id)).map(sourceTrip)}</aside>` : "";
}
