import { activeStatsFilters, defaultStatsFilters, state, ui } from "./app-state.js";
import { els } from "./app-elements.js";
import { html, joinHtml, setHtml } from "./html.js";
import { StatsActivityHeatmap } from "./stats-heatmap.js";
import { basicOverviewStats, basicPatternStats, basicSizeStats, basicStatsTables, basicTrendCharts, buildBasicStats, buildStats, comparisonCount, comparisonRows, comparisonTable, filterLabels, formatStat, nextTableSort, piePlot, statsDateOptions, statsFilterOptions, statsLureSubtypeTypes, trendPlot } from "./stats-workbench-model.js";
import { activityModes, dateKey, statsDateWindow } from "./stats-calendar.js";
import { syncStatsUrl } from "./app-control-events.js";
import { renderStatsLeaderboard } from "./leaderboard.js";
import { scopedTrips, recordMatchesStatsFilters } from "./stats-scope.js";
import { resolveTripLineRecord } from "./trolling-spread.js";
import { describeStatsAnswer, describeStatsTotals, parseStatsQuery, reportLabel, statsExtremeRow, statsQueryExamples } from "./stats-query.js";

const byId = id => document.getElementById(id);
let a = "", b = "", matched = false, view = "", sourceKey = "", limit = 12, lastScope = "", threshold = 0;
let heatMode = "days", heatContext, ask = null;
let basicContext;
const basicSorts = {};
let currentReport, currentPie, currentTable, tableSort = null;
const menu = (id, entries, selected, first) => {
  const el = byId(id);
  setHtml(el, html`${first ? html`<option value="">${first}</option>` : ""}${entries.map(v => {
    const [value, label] = typeof v === "string" ? [v,v] : [v.id,v.label];
    return html`<option value="${value}" ${value === selected ? "selected" : ""}>${label}</option>`;
  })}`);
  if (!selected && first) el.value = "";
};
const tab = (text, value, selected, key) => html`<button type="button" class="work-tab" data-work-action="${key}" data-value="${value}" aria-pressed="${String(selected)}">${text}</button>`;
const lineMetric = (m, id) => m.columns.find(c => c.id === id)?.label || "";
const title = r => r.secondary ? `${r.name} · ${r.secondary}` : r.name;
function tableBody(t) {
  return joinHtml(t.rows.map(r => html`<tr><th scope="row">${t.matrix ? r.label : html`<button type="button" class="work-link" data-work-source="${r.key}">${r.label}</button>`}</th>
    ${r.cells.map(c => html`<td>${c?.key ? html`<button type="button" class="work-link" data-work-source="${c.key}">${c.text}</button>${c.detail ? html`<small>${c.detail}</small>` : ""}` : c?.text ?? "—"}</td>`)}</tr>`));
}
function table(t) {
  return html`<div class="work-table" tabindex="0" role="region" aria-label="${t.matrix ? "Side-by-side comparison" : "Comparison data, horizontally scrollable"}"><table><thead><tr>
    ${t.columns.map(c => html`<th scope="col" ${t.sort?.key === c.id ? html`aria-sort="${t.sort.direction}"` : ""}><button type="button" class="work-sort" data-work-sort="${c.id}" title="Sort by ${c.label}">${c.label}<span aria-hidden="true"></span></button></th>`)}
    </tr></thead><tbody>${tableBody(t)}</tbody></table></div>`;
}
function bars(m, rows, focus = "") {
  const max = Math.max(0,...m.rows.map(r => r.values[m.metric] ?? 0)), label = lineMetric(m,m.metric);
  return html`<div class="work-bars" aria-label="${label}">${rows.map(r => html`
    <button type="button" class="work-bar${focus && r.name === focus ? " is-focus" : ""}" data-work-source="${r.key}">
      <span class="work-bar-name">${title(r)}<small>${r.values.trips} ${r.values.trips === 1 ? "trip" : "trips"}${r.values.hours !== null ? ` · ${formatStat(r.values.hours)} h` : ""}</small></span>
      <span class="work-track" aria-hidden="true"><i style="width:${max ? (r.values[m.metric] || 0) / max * 100 : 0}%"></i></span><strong>${formatStat(r.values[m.metric],label)}</strong>
    </button>`)}</div>`;
}
function line(m, hideEmpty, emptyText = "No measured points in this scope. Use the table for logged counts.") {
  const plot = trendPlot(m.rows,m.metric,m.active.id,hideEmpty), label = lineMetric(m,m.metric);
  if (!plot) return html`<p>${emptyText}</p>`;
  const x = p => 58 + 492*p.x, y = p => 10 + 120*p.y;
  return html`<figure class="work-line"><figcaption>${label} · ${formatStat(plot.lo,label)} to ${formatStat(plot.hi,label)}</figcaption>
    <div class="work-line-chart">
    <svg viewBox="0 0 560 170" preserveAspectRatio="none" role="img" aria-label="${label} from ${plot.first} to ${plot.last}">
      <line x1="58" x2="58" y1="10" y2="130" class="work-axis"></line>
      <line x1="58" x2="550" y1="130" y2="130" class="work-axis"></line>
      ${plot.yTicks.map(tick => html`<line x1="58" x2="550" y1="${10 + 120*tick.position}" y2="${10 + 120*tick.position}" class="work-gridline"></line>`)}
      ${plot.xTicks.map(tick => html`
        <line x1="${58 + 492*tick.x}" x2="${58 + 492*tick.x}" y1="130" y2="134" class="work-axis"></line>
      `)}
      ${plot.segments.map(s => html`<polyline points="${s.map(p => `${x(p)},${y(p)}`).join(" ")}"></polyline>`)}
      ${plot.points.map(p => html`<circle cx="${x(p)}" cy="${y(p)}" r="2.5"><title>${p.name}: ${formatStat(p.value,label)}</title></circle>`)}
    </svg>
    <div class="work-line-y-labels" aria-hidden="true">${plot.yTicks.map(tick => html`
      <span style="top:${(10 + 120*tick.position) / 170 * 100}%">${formatStat(tick.value,label)}</span>`)}</div>
    <div class="work-line-x-labels" aria-hidden="true">${plot.xTicks.map((tick,index) => html`
      <span class="${plot.xTicks.length === 1 ? "center" : index === 0 ? "start" : index === plot.xTicks.length - 1 ? "end" : "center"}"
        style="left:${(58 + 492*tick.x) / 560 * 100}%">${tick.name}</span>`)}</div>
    </div></figure>`;
}
function pie(plot) {
  if (!plot.slices.length) return html`<div class="work-pie-notice"><p>${plot.message}</p>
    ${plot.suggestion ? html`<button class="button secondary" type="button" data-work-action="pie-measure" data-value="${plot.suggestion.id}">Use ${plot.suggestion.label}</button>` : ""}</div>`;
  return html`<figure class="work-pie"><figcaption>${plot.caption}</figcaption>
    <svg viewBox="0 0 100 100" role="img" aria-label="Pie chart. ${plot.caption}">${plot.slices.map(s => html`
      <path d="${s.path}" fill="${s.color}" data-work-source="${s.key}"><title>${s.name}: ${formatStat(s.value)} (${s.share})</title></path>`)}</svg>
    <div class="work-pie-legend">${plot.slices.map(s => html`<button type="button" data-work-source="${s.key}">
      <i aria-hidden="true" style="background:${s.color}"></i><span>${s.name}</span><strong>${formatStat(s.value)} · ${s.share}</strong></button>`)}</div>
  </figure>`;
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
const understood = q => q.report || q.a || q.metric || q.date || q.method || q.limit || q.total || q.focus || q.splitValue || q.extreme
  || q.threshold || q.minTrips || q.minHours || Object.keys(q.filters).length;
function runQuery(query) {
  const q = parseStatsQuery(query, state, new Date());
  if (!query.trim() || !understood(q)) {
    ask = query.trim() ? { q, failed:true } : null;
    renderAsk();
    return;
  }
  Object.assign(activeStatsFilters, defaultStatsFilters, q.filters);
  ui.activeStatsMethod = q.method || "All methods";
  ui.activeStatsDateRange = q.date || "all"; ui.statsDateFrom = q.from; ui.statsDateTo = q.to;
  ui.activeStatsMinTrips = q.minTrips || 0; ui.activeStatsMinHours = q.minHours || 0;
  threshold = q.threshold || 0; byId("workSize").value = q.threshold || "";
  ui.activeStatsCompareBy = q.total ? "" : q.report; ui.activeStatsCompareSplit = q.total ? "" : q.split; ui.activeStatsCompareMetric = q.total ? "" : q.metric; ui.activeStatsLureSubtypeType = "";
  ask = { q, pending:true, key:"", warnings:[] };
  syncStatsUrl(); renderAdvancedStats();
}
// "best lure in the morning" reads the lure × time-of-day split and keeps only the morning rows.
function askView(m, q) {
  if (!q.splitValue || m.split !== q.split) return m;
  const rows = m.rows.filter(r => r.secondary === q.splitValue);
  return rows.length ? { ...m, split:"", rows:rows.map(r => ({ ...r, secondary:"" })) } : m;
}
// Read back the settings that were actually applied so the answer never claims more than the workbench shows.
function renderAsk(full, hideEmpty) {
  const result = byId("statsAskResult");
  if (!ask) { setHtml(result, ""); return; }
  const { q } = ask;
  if (ask.failed) {
    setHtml(result, html`<p class="work-ask-warning">Couldn’t match “${q.query}” to anything in your logbook. Try a lure, species, waterbody, condition, time of day, or one of the examples.</p>`);
    return;
  }
  if (full.dateWindow.error) { setHtml(result, html`<p class="work-ask-warning">${full.dateWindow.error}</p>`); return; }
  const filters = Object.entries(activeStatsFilters).filter(([, v]) => v && !/^All /.test(v));
  const method = ui.activeStatsMethod && ui.activeStatsMethod !== "All methods" ? ui.activeStatsMethod : "";
  const scopeChips = [`Dates: ${full.dateWindow.label}`, ...(method ? [`Method: ${method}`] : []), ...filters.map(([k, v]) => `${filterLabels[k] || k}: ${v}`),
    ...q.corrections.map(c => `Read “${c.from}” as “${c.to}”`)];
  const notes = [...q.notes, ...(q.unknown.length ? [`Ignored: ${q.unknown.join(", ")}.`] : [])];
  const chipList = chips => html`<ul class="work-ask-chips" aria-label="How your question was read">${chips.map(c => html`<li>${c}</li>`)}</ul>`;
  if (q.total) {
    setHtml(result, html`<div class="work-ask-answer">${chipList(["Totals", ...scopeChips])}
      <p class="work-ask-sentence">${describeStatsTotals(full, q.metric, { tripLength:q.tripLength })}</p>${notes.map(w => html`<p class="work-ask-warning">${w}</p>`)}</div>`);
    return;
  }
  const m = askView(full, q), narrowed = m !== full, own = m.active.id === q.report;
  const rows = comparisonRows(m, hideEmpty);
  const extreme = own && q.extreme && !q.focus ? statsExtremeRow(m, q.extreme, rows) : "";
  const focus = own ? q.focus || extreme : "";
  const chips = [
    `Compare: ${m.active.label}${m.split ? ` by ${reportLabel(m.split)}` : ""}`, ...(a && b ? [`${a} vs ${b}`] : []),
    ...(narrowed ? [`${reportLabel(q.split)}: ${q.splitValue}`] : []), ...(focus ? [`Showing: ${focus}`] : []),
    ...(lineMetric(m, m.metric) ? [`Measure: ${lineMetric(m, m.metric)}`] : []), ...scopeChips,
    ...(ui.activeStatsMinTrips ? [`At least ${ui.activeStatsMinTrips} trips`] : []), ...(ui.activeStatsMinHours ? [`At least ${formatStat(ui.activeStatsMinHours)} hours`] : []),
    ...(threshold ? [`Size ≥ ${formatStat(threshold)} ${m.units.fishLength}`] : []), ...(q.ascending ? ["Lowest first"] : []), ...(q.limit ? [`Top ${q.limit}`] : [])
  ];
  const warnings = [...ask.warnings];
  const scoped = name => name === method || filters.some(([, v]) => v === name);
  if (q.report && m.active.id !== q.report) warnings.push(`${reportLabel(q.report)} isn’t available in this scope, so this shows ${m.active.label}.`);
  else if (!(a && b) && !focus && m.rows.length === 1 && !m.split && !scoped(m.rows[0].name)) warnings.push(`Only ${m.rows[0].name} matches, so there’s nothing to rank it against.`);
  // With no records at all, "No matching records" already explains why nothing was measured.
  const measured = m.rows.length > 0;
  if (measured && q.metricWords && q.metric && m.metric !== q.metric) warnings.push(`“${q.metricWords}” isn’t measured for ${m.active.label}; showing ${lineMetric(m, m.metric) || "the default measure"}.`);
  if (q.missing.length) warnings.push(`Couldn’t find ${q.missing.map(x => `“${x}”`).join(" or ")} to compare in this scope.`);
  if (q.splitValue && !narrowed) warnings.push(`No ${reportLabel(q.split)} records for this comparison, so “${q.splitValue}” wasn’t applied.`);
  if (measured && own && q.extreme && !q.focus && !extreme) warnings.push(`No ${m.active.label.toLowerCase()} group has a value here, so “${q.extremeWords}” can’t be picked.`);
  warnings.push(...notes);
  const ranked = rows.filter(r => Number.isFinite(r.values[m.metric]))
    .sort((x, y) => q.ascending ? x.values[m.metric] - y.values[m.metric] : y.values[m.metric] - x.values[m.metric]);
  const shown = a && b && !m.split ? [a, b].map(name => m.rows.find(r => r.name === name)).filter(Boolean) : ranked.slice(0, Math.min(q.limit || 5, 10));
  const focusRow = focus && ranked.find(r => r.name === focus);
  if (focusRow && !shown.includes(focusRow)) shown.push(focusRow);
  setHtml(result, html`<div class="work-ask-answer">
    ${chipList(chips)}
    <p class="work-ask-sentence">${describeStatsAnswer(m, { a: m.split ? "" : a, b: m.split ? "" : b, ascending:q.ascending, rows, focus, lead:extreme ? q.extremeWords : "" })}</p>
    ${shown.length && m.compareOptions.length ? bars(m, shown, focus) : ""}
    ${warnings.map(w => html`<p class="work-ask-warning">${w}</p>`)}
    <button type="button" class="work-link" data-work-action="ask-details">See the full comparison</button>
  </div>`);
}

function renderLeaderboardFilters() {
  const filters = statsFilterOptions(state);
  const dates = statsDateOptions(state.trips);
  const methods = ["All methods", ...filters.method];
  if (!dates.some((option) => option.id === ui.activeStatsDateRange)) ui.activeStatsDateRange = "all";
  if (!methods.includes(ui.activeStatsMethod)) ui.activeStatsMethod = "All methods";
  menu("leaderboardDateFilter", dates, ui.activeStatsDateRange);
  menu("leaderboardMethodFilter", methods, ui.activeStatsMethod);
  menu("leaderboardLocationFilter", ["All locations", ...filters.location], activeStatsFilters.location);
  menu("leaderboardSpeciesFilter", ["All species", ...filters.species], activeStatsFilters.species);
  menu("leaderboardPersonFilter", ["All people", ...filters.person], activeStatsFilters.person);

  const customDates = ui.activeStatsDateRange === "custom";
  byId("leaderboardCustomDates").hidden = !customDates;
  byId("leaderboardDateFrom").value = ui.statsDateFrom;
  byId("leaderboardDateTo").value = ui.statsDateTo;
  byId("leaderboardDateHint").textContent = statsDateWindow({
    date: ui.activeStatsDateRange,
    from: ui.statsDateFrom,
    to: ui.statsDateTo
  }).error || "Includes both dates.";
}

function bind(root) {
  if (root.dataset.workBound) return;
  root.dataset.workBound = "true";
  const basicDialog = document.createElement("dialog");
  basicDialog.className = "dialog basic-ranking-dialog";
  basicDialog.setAttribute("aria-labelledby", "basicDialogTitle");
  setHtml(basicDialog, html`<div class="dialog-content">
    <div class="dialog-header"><div><h2 id="basicDialogTitle"></h2><p id="basicDialogCount"></p></div>
      <button class="icon-button" type="button" data-work-action="basic-close" aria-label="Close expanded table"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
    </div>
    <div id="basicDialogTable"></div>
  </div>`);
  root.append(basicDialog);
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
      sourceKey = sourceKey === source.dataset.workSource ? "" : source.dataset.workSource;
      renderSources(currentReport);
      if (sourceKey) byId("workSources").scrollIntoView({block:"nearest",inline:"nearest"});
      return;
    }
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.dataset.basicExpand !== undefined) {
      const selected = basicStatsTables(basicContext.model, ui.activeStatsHideEmpty, Infinity, basicSorts)
        .find(table => table.id === btn.dataset.basicExpand);
      if (!selected) return;
      basicDialog.dataset.basicTableId = selected.id;
      byId("basicDialogTitle").textContent = selected.label;
      byId("basicDialogCount").textContent = `${selected.total} ${selected.total === 1 ? "result" : "results"}`;
      setHtml(byId("basicDialogTable"), basicRankingContents(selected, "basicDialogTitle"));
      basicDialog.showModal();
      return;
    }
    if (btn.dataset.basicSort !== undefined) {
      const id = btn.dataset.basicSort;
      basicSorts[id] = nextTableSort(basicSorts[id], btn.dataset.basicColumn);
      const preview = basicStatsTables(basicContext.model, ui.activeStatsHideEmpty, 5, basicSorts).find(table => table.id === id);
      const expanded = basicDialog.open && basicDialog.dataset.basicTableId === id
        ? basicStatsTables(basicContext.model, ui.activeStatsHideEmpty, Infinity, basicSorts).find(table => table.id === id) : null;
      const inDialog = basicDialog.contains(btn);
      const container = byId("basicStatsBreakdowns").querySelector(`[data-basic-table="${id}"]`);
      if (preview && container) {
        setHtml(container, basicRankingContents(preview, `basic-${id}`));
        const count = container.closest(".basic-ranking").querySelector("[data-basic-count]");
        if (count) count.textContent = `${preview.rows.length} of ${preview.total}`;
      }
      if (expanded) setHtml(byId("basicDialogTable"), basicRankingContents(expanded, "basicDialogTitle"));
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
      byId("statsAskInput").focus({ preventScroll:true });
      return;
    }
    if (btn.dataset.workAction === "ask-details") {
      ui.statsAdvancedOpen = true; syncStatsUrl(); renderAdvancedStats();
      advanced.scrollIntoView({ block:"start" });
      return;
    }
    if (btn.id === "workReset") resetScope();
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
  });
  root.addEventListener("change", e => {
    const el = e.target;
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
  if (!modes.childElementCount) setHtml(modes,joinHtml(activityModes.map(o => tab(o.label,o.id,false,"heat-mode"))));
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

const metricCards = metrics => joinHtml(metrics.map(s => html`<article class="metric-card"><span>${s.label}</span><strong>${s.value}</strong>${s.detail ? html`<small>${s.detail}</small>` : ""}</article>`));
const sourceTrip = t => html`<button class="work-link" type="button" data-view-trip="${t.id}">${t.date} · ${t.title || t.location || "View trip"}</button>`;

const basicRankingContents = (table, headingId) => table.rows.length ? html`
  <div class="basic-table-scroll" tabindex="0" role="region" aria-label="${table.label} table, horizontally scrollable">
    <table class="basic-table" aria-labelledby="${headingId}">
      <thead><tr>${table.columns.map((column, index) => {
        const key = index === 0 ? "group" : String(index);
        return html`<th scope="col" ${table.sort?.key === key ? html`aria-sort="${table.sort.direction}"` : ""}><button type="button" class="work-sort" data-basic-sort="${table.id}" data-basic-column="${key}" title="Sort by ${column}">${column}<span aria-hidden="true"></span></button></th>`;
      })}</tr></thead>
      <tbody>${table.rows.map(row => html`
        <tr><th scope="row"><div class="basic-row">
          <span class="basic-rank" aria-hidden="true"></span>
          <div><span class="basic-row-name">${row.name}</span>${row.detail ? html`<small>${row.detail}</small>` : ""}
            <span class="basic-share" aria-hidden="true"><i style="width:${Math.round(row.share * 100)}%"></i></span></div>
        </div></th>${row.values.map(value => html`<td>${value}</td>`)}</tr>`)}</tbody>
    </table>
  </div>
` : html`<p class="basic-ranking-empty">No recorded results.</p>`;

const basicRanking = table => html`
  <section class="basic-ranking" aria-labelledby="basic-${table.id}">
    <header class="basic-ranking-header">
      <h5 id="basic-${table.id}">${table.label}</h5>
      <div class="basic-ranking-actions">
        ${table.total > table.rows.length ? html`<span data-basic-count>${table.sort ? "" : "Top "}${table.rows.length} of ${table.total}</span>` : ""}
        <button type="button" class="basic-expand" data-basic-expand="${table.id}" aria-label="Expand ${table.label}">Expand</button>
      </div>
    </header>
    <div data-basic-table="${table.id}">${basicRankingContents(table, `basic-${table.id}`)}</div>
  </section>`;

function renderBasic(model, hideEmpty) {
  const dialog = document.querySelector(".basic-ranking-dialog");
  if (dialog.open) dialog.close();
  const empty = !model.trips.length;
  for (const [id, metrics] of [["basicStatsHighlights", empty ? [] : basicSizeStats(model, hideEmpty)], ["basicStatsPatterns", empty ? [] : basicPatternStats(model, hideEmpty)]]) {
    const grid = byId(id), shown = metrics.some(stat => stat.value !== "—");
    setHtml(grid, shown ? metricCards(metrics) : "");
    grid.closest(".basic-section").hidden = !shown;
  }
  if (empty) {
    setHtml(byId("basicStatsBreakdowns"), html`<p class="work-empty" role="status">No completed trips match these filters.</p>`);
    return;
  }
  const sections = [];
  for (const table of basicStatsTables(model, hideEmpty, 5, basicSorts)) {
    if (sections.at(-1)?.title === table.section) sections.at(-1).tables.push(table);
    else sections.push({ title:table.section, tables:[table] });
  }
  setHtml(byId("basicStatsBreakdowns"), joinHtml(sections.map((section, index) => html`
    <section class="basic-section" aria-labelledby="basic-section-${index}">
      <h4 class="basic-section-title" id="basic-section-${index}">${section.title}</h4>
      <div class="basic-rankings">${section.tables.map(basicRanking)}</div>
    </section>`)));
}

export function renderAdvancedStats() {
  const root = els.statsPanel;
  const activeView = document.body.dataset.activeView;
  if (activeView === "leaderboard") {
    renderLeaderboardFilters();
    renderStatsLeaderboard(scopedTrips(), (record,trip) => {
      const r = resolveTripLineRecord({ ...record,trip });
      return recordMatchesStatsFilters({ ...r, personId:r.personId || r.setupLine?.personId || "" });
    });
    return;
  }
  if (!root || activeView !== "stats") return;
  bind(root);
  const scope = { ...activeStatsFilters, method:ui.activeStatsMethod, date:ui.activeStatsDateRange, from:ui.statsDateFrom, to:ui.statsDateTo };
  const scopeKey = JSON.stringify(scope);
  const basicPanel = byId("basicStatsPanel"), advancedPanel = byId("advancedStatsPanel");
  advancedPanel.open = ui.statsAdvancedOpen;
  const heatCard = els.statsActivityHeatmap.closest("section");
  const hideEmpty = ui.activeStatsHideEmpty;
  const today = new Date();
  const basicKey = JSON.stringify([scopeKey, hideEmpty, dateKey(today)]);
  const basicChanged = basicContext?.book !== state || basicContext?.key !== basicKey;
  if (basicChanged) basicContext = { book:state, key:basicKey, model:buildBasicStats(state,scope,today) };
  const basic = basicContext.model;
  const filterOptions = statsFilterOptions(state);
  for (const [key, id, empty] of [
    ["method","statsMethodFilter","All methods"],["location","statsLocationFilter","All locations"],["launch","statsLaunchFilter","All launches"],
    ["person","statsPersonFilter","All people"],["species","statsSpeciesFilter","All species"],["lure","statsLureFilter","All lures"],
    ["lureColor","statsLureColorFilter","All lure colors"],["lureType","statsLureTypeFilter","All lure types"],
    ["flasher","statsFlasherFilter","All flashers"],["weather","statsWeatherFilter","All weather"],["waterClarity","statsWaterClarityFilter","All clarity"],
    ["rating","statsRatingFilter","All ratings"],["month","statsMonthFilter","All months"]
  ]) {
    const value = scope[key] || empty, entries = filterOptions[key];
    menu(id,[empty,...entries,...(value === empty || entries.includes(value) ? [] : [value])],value);
  }
  setHtml(byId("statsAskExamples"),joinHtml(statsQueryExamples(state).map(q => html`<button type="button" class="work-ask-example" data-work-ask="${q}">${q}</button>`)));
  menu("workTarget",filterOptions.targetSpecies,scope.targetSpecies,"Any target");
  byId("workHideEmpty").checked = hideEmpty;
  menu("statsDateFilter",statsDateOptions(state.trips),scope.date);
  byId("workCustomDates").hidden = scope.date !== "custom";
  byId("workDateFrom").value = scope.from;
  byId("workDateTo").value = scope.to;
  byId("workDateHint").textContent = basic.dateWindow.error || "Includes both dates.";
  byId("statsActiveScope").textContent = [basic.dateWindow.label,scope.method,...Object.values(activeStatsFilters).filter(v => v && !/^All /.test(v))].join(" · ");
  for (const section of [els.statsMetricGrid, heatCard, byId("statsTimeTrends"), basicPanel, advancedPanel]) section.hidden = !!basic.dateWindow.error;
  if (basic.dateWindow.error) { finishAsk(basic,scopeKey,hideEmpty); return; }
  syncHeatmap(basic,scopeKey,scope.month);
  if (basicChanged) {
    setHtml(els.statsMetricGrid,metricCards(basicOverviewStats(basic,hideEmpty)));
    setHtml(byId("statsTimeTrends"),joinHtml(basicTrendCharts(basic).map(chart => html`
      <section class="stats-time-chart" aria-labelledby="trend-${chart.id}">
        <h3 id="trend-${chart.id}">${chart.label}</h3>
        ${line({rows:chart.rows,metric:chart.id,active:{id:"date"},columns:[{id:chart.id,label:chart.unit}]},hideEmpty,"No recorded values in this scope.")}
      </section>`)));
    renderBasic(basic, hideEmpty);
  }
  // A typed answer reads the comparison, so it is built while an answer is showing even if Advanced Stats is closed.
  if (!advancedPanel.open && (!ask || ask.failed || ask.q.total)) { finishAsk(basic,scopeKey,hideEmpty); return; }
  const signature = JSON.stringify([scopeKey,ui.activeStatsCompareBy,ui.activeStatsCompareSplit,ui.activeStatsLureSubtypeType]);
  if (signature !== lastScope) { clearPair(true); lastScope = signature; }
  if (ask?.pending) {
    a = ask.q.a; b = ask.q.b; limit = ask.q.limit || 12;
    if (ask.q.ascending && !(a && b)) view = "table";
  }
  const options = () => ({ report:ui.activeStatsCompareBy, split:ui.activeStatsCompareSplit, metric:ui.activeStatsCompareMetric, lureSubtypeType:ui.activeStatsCompareBy === "lureType" ? ui.activeStatsLureSubtypeType : "",
    a,b,matched,threshold,minTrips:ui.activeStatsMinTrips,minHours:ui.activeStatsMinHours });
  let comparison = buildStats(state,scope,options(),today);
  if (ask?.pending && [a, b].some(name => name && !comparison.names.includes(name))) {
    ask.warnings.push(`No records for ${[a, b].filter(name => name && !comparison.names.includes(name)).map(n => `“${n}”`).join(" or ")} in ${comparison.active.label} for this scope.`);
    a = ""; b = "";
    comparison = buildStats(state,scope,options(),today);
  }
  renderComparison(comparison, hideEmpty);
  finishAsk(comparison,scopeKey,hideEmpty);
}

// A typed answer stays only while the workbench still shows the settings it chose.
function finishAsk(m, scopeKey, hideEmpty) {
  if (ask?.failed) ask = null;
  else if (ask) {
    const key = JSON.stringify([scopeKey,ui.activeStatsCompareBy,ui.activeStatsCompareSplit,ui.activeStatsCompareMetric,a,b,threshold,ui.activeStatsMinTrips,ui.activeStatsMinHours]);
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
    : html`<span class="work-no-options" role="status">No categories have recorded data.</span>`);
  const compareOptions = m.compareOptions.filter(report => report.group === m.active.group);
  menu("statsCompareBySelect",compareOptions,m.active.id,compareOptions.length ? undefined : "No comparable categories");
  byId("statsCompareBySelect").disabled = !compareOptions.length;
  const subtypeTypes = statsLureSubtypeTypes(state);
  byId("statsCompareSubtypeField").hidden = m.active.id !== "lureType" || !subtypeTypes.length;
  menu("statsCompareSubtypeType",[...subtypeTypes,...(ui.activeStatsLureSubtypeType && !subtypeTypes.includes(ui.activeStatsLureSubtypeType) ? [ui.activeStatsLureSubtypeType] : [])],ui.activeStatsLureSubtypeType,"All lure types");
  menu("statsCompareSplitSelect",m.splits,m.split,m.splits.length ? "No split" : "No useful split");
  byId("workSplitField").hidden = !m.splits.length;
  menu("statsCompareMetricSelect",m.columns,m.metric,m.columns.length ? undefined : "No compatible measures");
  byId("statsCompareMetricSelect").disabled = !m.columns.length;
  menu("workA",m.names.filter(n => n !== b),a,"All groups"); menu("workB",m.names.filter(n => n !== a),b,"All groups");
  byId("workAField").hidden = byId("workBField").hidden = m.names.length < 2;
  byId("workMatched").checked = matched; byId("workMatched").disabled = !(a && b);
  byId("workMatchField").hidden = !m.pairEnabled || m.names.length < 2; byId("workSizeField").hidden = (m.active.id !== "sizes" && !threshold) || !m.compareOptions.length; byId("workSizeUnit").textContent = `(${m.units.fishLength})`;
  byId("workMinHoursField").hidden = !ui.activeStatsMinHours && !m.columns.some(c => c.id === "hours");
  const chart = m.active.chart === "line" && !m.split ? "line" : "bar", pieData = piePlot(m);
  if ((!m.compareOptions.length || !pieData.suitable) && view === "pie") view = "";
  const selectedView = m.rows.length <= 1 ? "table" : view || (a && b ? "table" : m.chart);
  currentPie = selectedView === "pie" && m.compareOptions.length ? pieData : null;
  const formats = {table:"Table",bar:"Bar chart",line:"Trend line",pie:"Pie chart"};
  const views = m.rows.length > 1 ? ["table",chart,...(pieData.suitable ? ["pie"] : [])] : [];
  setHtml(byId("workViews"),joinHtml(views.map(v => tab(formats[v],v,selectedView === v,"view"))));
  byId("workReportTitle").textContent = m.active.id === "lureType" && ui.activeStatsLureSubtypeType ? `${ui.activeStatsLureSubtypeType} subtypes` : m.active.label;
  byId("statsCompareNote").textContent = m.note;
  byId("statsCompareNote").hidden = !m.note;
  const rows = comparisonRows(m,hideEmpty);
  currentTable = selectedView === "table" && m.compareOptions.length ? comparisonTable(m,a,b,tableSort,limit,hideEmpty) : null;
  byId("workReportCount").textContent = m.rows.length ? `${comparisonCount(m,rows,currentTable)} · ${lineMetric(m,m.metric)}` : "";
  const total = currentTable?.total ?? rows.length;
  const output = !m.rows.length ? html`<p class="work-empty"><strong>No recorded results</strong><br>Try another report or widen your filters.</p>`
    : currentPie ? pie(currentPie) : hideEmpty && !total ? html`<p class="work-empty"><strong>All results are hidden</strong><br>No recorded nonzero values in this comparison.</p><button class="button secondary" type="button" data-work-action="show-empty">Show all results</button>`
    : currentTable ? table(currentTable) : selectedView === "line" ? line(m,hideEmpty) : bars(m,rows.slice(0,limit));
  setHtml(byId("comparisonBuilderTable"),html`${output}${m.rows.length > 0 && total > limit && (selectedView === "table" || selectedView === "bar") ? html`<button class="button secondary" type="button" data-work-action="more">Show more (${total - limit} remaining)</button>` : ""}`);
  renderSources(m);
}

function renderSources(m) {
  const row = (currentPie ? currentPie.slices : m.rows).find(r => r.key === sourceKey);
  setHtml(byId("workSources"),row ? html`<aside><h5>Trips behind ${title(row)}</h5>${m.evidence.filter(t => row.tripIds.includes(t.id)).map(sourceTrip)}</aside>` : "");
}
