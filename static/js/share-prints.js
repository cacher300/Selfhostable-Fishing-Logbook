import { html, joinHtml } from "./html.js";
import { translate } from "./language.js";
import { lakeArt, sonarArt, speciesInk, ticketBars, troutArt } from "./share-print-art.js";

const sunrise = lakeArt();

function drawing({ width, height, paths }) {
  return html`<svg aria-hidden="true" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
    ${paths.map(({ fill, d, opacity }) => html`<path fill="${fill}" opacity="${opacity}" d="${d}"/>`)}
  </svg>`;
}

export function printMark(layout) {
  const art = layout === "daybreak" ? sunrise : layout === "ticket"
    ? troutArt("#ff6947", "#fff3d9", "#172339") : sonarArt([["", 3], ["", 2], ["", 1]], "#218c80");
  return html`<i class="print-mark">${drawing(art)}</i>`;
}

function reading(value, maxDigits) {
  return String(value).length > maxDigits ? html`<b class="long-reading">${value}</b>` : html`<b>${value}</b>`;
}

function daybreak(data, photo, dateline) {
  return html`<div class="dawn-sky">
    <div class="dawn-date">${dateline}</div>
    <h3>${data.title}</h3>
    ${data.subtitle ? html`<p>${data.subtitle}</p>` : ""}
  </div>
  <div class="dawn-water">${drawing(sunrise)}${photo}</div>
  ${data.facts.length ? html`<div class="dawn-tally">${joinHtml(data.facts.map(fact =>
    html`<div>${reading(fact.value, 4)} ${fact.label}</div>`), "<i></i>")}</div>` : ""}
  ${data.notes ? html`<p class="dawn-note">${data.notes}</p>` : ""}`;
}

function ticket(data, photo, dateline) {
  const landed = data.facts.find(fact => fact.landed);
  const rest = data.facts.filter(fact => !fact.landed);
  return html`<div class="ticket-main">
    <div class="ticket-admission">
      <div class="ticket-date">${dateline}</div>
      <h3>${data.title}</h3>
      ${data.subtitle ? html`<p>${data.subtitle}</p>` : ""}
      ${rest.map(fact => html`<div class="ticket-total">${fact.label}<i></i><b>${fact.value}</b></div>`)}
    </div>
    <div class="ticket-stub">
      ${photo || drawing(troutArt(data.background, data.text, "#fff3d9"))}
      ${landed ? html`<div>${reading(landed.value, 3)}${landed.label}</div>` : ""}
      <div class="ticket-code">${drawing(ticketBars(data.stamp, data.background))}${data.stamp}</div>
    </div>
  </div>
  ${data.notes ? html`<p class="ticket-note">${data.notes}</p>` : ""}`;
}

function sonar(data, photo, dateline) {
  const center = !photo && data.facts.find(fact => fact.landed);
  const rest = data.facts.filter(fact => fact !== center);
  return html`<div class="sonar-frequency"><i></i>${dateline}<i></i></div>
    <div class="sonar-instrument">
      <div class="sonar-scope">
        ${drawing(sonarArt(data.species, data.accent))}
        ${photo || (center ? html`<div>${reading(center.value, 3)}${center.label}</div>` : "")}
      </div>
      <div class="sonar-key">
        <h3>${data.title}</h3>
        ${data.subtitle ? html`<p>${data.subtitle}</p>` : ""}
        ${data.species.map(([name, count], index) => html`<div><i style="background:${speciesInk(index, data.accent)}"></i>${name}<b>${count}</b></div>`)}
      </div>
    </div>
    ${rest.length ? html`<div class="sonar-readings">${rest.map(fact => html`<div><b>${fact.value}</b>${fact.label}</div>`)}</div>` : ""}
    ${data.notes ? html`<p class="sonar-note">${data.notes}</p>` : ""}`;
}

export function sharePrint(layout, data) {
  const photo = data.heroUrl ? html`<figure class="print-photo"><img src="${data.heroUrl}" data-fallback="${data.heroFallback}" alt="${translate("Selected trip photo")}"/></figure>` : "";
  const dateline = [data.date, data.time, data.place].filter(Boolean).join("  /  ");
  const cover = { daybreak, ticket, sonar }[layout](data, photo, dateline);
  return html`<article class="share-report share-print layout-${layout}" data-dynamic="true" style="--report-bg:${data.background};--report-text:${data.text};--report-accent:${data.accent};--report-surface-2:${data.card}">
    <div class="print-sheet">
      ${cover}
      ${layout !== "sonar" && data.species.length ? html`<div class="print-catch-mix">${data.species.map(([name, count]) => html`<span>${count} × ${name}</span>`)}</div>` : ""}
      ${data.details.map(([label, value, image, angle]) => html`<div class="print-detail">
        <span>${label}</span>${image ? html`<img src="${image}" alt="" style="transform:rotate(${angle || 0}deg)"/>` : ""}<b>${value}</b>
      </div>`)}
      ${data.map ? html`<div class="print-chart">${data.map}</div>` : ""}
      ${data.events.length ? html`<div class="print-run">${data.events.map((event, index) => html`<div>
        <b>${String(index + 1).padStart(2, "0")}</b>
        <div>${event.name}${event.details ? html`<small>${event.details}</small>` : ""}</div>
        <span>${event.result}${event.time ? html`<small>${event.time}</small>` : ""}</span>
      </div>`)}</div>` : ""}
    </div>
  </article>`;
}
