import { html, setHtml } from "./html.js";
import { previewImage } from "./app-media.js";
import { isCompletedPeopleTrip, peopleStats, personLandingRate } from "./people-stats.js";
import { translate } from "./language.js";

export function reportPersonLink(trip, id, name) {
  if (!id || !name || !isCompletedPeopleTrip(trip)) return name;
  return html`<button class="report-person-link" type="button" data-report-person-id="${id}" aria-label="${translate("View stats for {name}").replace("{name}", name)}">${name}</button>`;
}

function statsSection(label, stats, includeTrips) {
  const rows = [...(includeTrips ? [["Trips fished", stats.trips]] : []),
    ["Landed", stats.landed], ["Lost", stats.lost], ["Landing rate", personLandingRate(stats)]];
  return html`<section><h3>${translate(label)}</h3><dl class="report-facts">${rows.map(([key, value]) => html`<div><dt>${translate(key)}</dt><dd>${value}</dd></div>`)}</dl></section>`;
}

export function openReportPersonCard(book, tripId, personId) {
  const profile = peopleStats(book, tripId).get(personId);
  if (!profile?.thisTrip) return;
  const dialog = document.getElementById("reportPersonDialog");
  const { person, thisTrip, overall } = profile;
  const photo = previewImage(person.photo);
  setHtml(dialog.querySelector(".person-card-content"), html`
    <div class="dialog-header">
      ${photo ? html`<img class="person-card-portrait" src="${photo}" alt="">` : ""}
      <div><p class="eyebrow">${translate("Angler")}</p><h2 id="reportPersonTitle">${person.name}</h2></div>
      <button class="button secondary" type="button" data-close-dialog>${translate("Close")}</button>
    </div>
    ${statsSection("This trip", thisTrip, false)}
    ${statsSection("All completed trips", overall, true)}`);
  dialog.showModal();
}
