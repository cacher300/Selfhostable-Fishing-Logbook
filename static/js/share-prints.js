import { html } from "./html.js";
import { translate } from "./language.js";

function printTable({ columns, rows }) {
  return html`<table class="${columns.length > 10 ? "is-wide" : ""}">
    <colgroup>${columns.map(column => html`<col style="width:${column.width}%">`)}</colgroup>
    <thead><tr>${columns.map(column => html`<th>${column.label}</th>`)}</tr></thead>
    <tbody>${rows.map(row => html`<tr>${row.map(value => html`<td>${value}</td>`)}</tr>`)}</tbody>
  </table>`;
}

export function sharePrint(layout, data) {
  const { sheet, facts, details, conditions } = data;
  return html`<article class="share-report share-print layout-${layout} theme-${data.theme}" data-dynamic="true"
    style="--report-bg:${data.background};--report-text:${data.text};--report-accent:${data.accent};--report-surface-2:${data.card}">
    <header class="print-heading">
      ${data.heroUrl ? html`<figure class="print-photo"><img src="${data.heroUrl}" data-fallback="${data.heroFallback}" alt="${translate("Selected trip photo")}"></figure>` : ""}
      <div><h3>${data.title}</h3>${data.context ? html`<p>${data.context}</p>` : ""}${data.subtitle ? html`<p>${data.subtitle}</p>` : ""}</div>
      <div class="print-date"><b>${data.date}</b>${data.times}</div>
    </header>
    ${facts.length ? html`<div class="print-totals">${facts.map(({ label, value }) => html`<div><strong>${value}</strong>${label}</div>`)}</div>` : ""}
    ${[details, conditions].filter(row => row.length).map(row => html`<div class="print-details">
      ${row.map(([label, value, image, angle]) => html`<div class="print-detail">
        <span>${label}</span>${image ? html`<img src="${image}" alt="" style="transform:rotate(${angle || 0}deg)">` : ""}<b>${value}</b>
      </div>`)}
    </div>`)}
    ${sheet.summaries.length ? html`<div class="print-summaries">${sheet.summaries.map(printTable)}</div>` : ""}
    ${sheet.sections.filter(section => section.rows.length).map(section => html`<section class="print-log">
      ${section.name ? html`<div class="print-person"><h4>${section.name}</h4><span>${section.mix}</span></div>` : ""}
      ${printTable(section)}
    </section>`)}
    ${sheet.empty ? html`<p>${translate("No events recorded")}</p>` : ""}
    ${data.notes ? html`<p class="print-notes"><b>${translate("Trip notes")}</b>  ${data.notes}</p>` : ""}
    ${data.map ? html`<div class="print-chart">${data.map}</div>` : ""}
  </article>`;
}
