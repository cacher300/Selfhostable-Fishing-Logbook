import { state } from "./app-state.js";
import { unitPreference } from "./app-units.js";
import { html, setHtml } from "./html.js";
import { locale, translate } from "./language.js";
import { copy } from "./directory-language.js";
import { dateKey, shortDate } from "./stats-calendar.js";
import { historicalSpeciesOptions, historicalTrips, matchHistoricalTrips, readWaterTemperature } from "./historical-trips.js";

const field = suffix => document.getElementById(`historical${suffix}`);
let trips = [];
let unit;

function renderResults() {
  const date = field("Date").value;
  const input = field("Temperature");
  const temperature = readWaterTemperature(input.value, unit);
  const invalid = input.value.trim() !== "" && temperature === null;
  input.setAttribute("aria-invalid", String(invalid));
  field("Range").disabled = temperature === null;
  const species = field("Species").value;
  const label = species ? field("Species").selectedOptions[0].textContent : "";
  let message;
  let matches = [];
  if (invalid) message = copy("Enter a temperature as a number.", "Entrez une température numérique.");
  else if (!trips.length) message = copy("No past trips yet.", "Aucune sortie passée.");
  else if (!date && temperature === null) message = copy("Choose a date or water temperature.", "Choisissez une date ou une température de l’eau.");
  else {
    matches = matchHistoricalTrips(trips, {
      date, days: Number(field("Days").value), temperature, temperatureUnit: unit,
      temperatureRange: Number(field("Range").value), species
    });
    message = matches.length
      ? `${matches.length} ${matches.length === 1 ? copy("matching trip", "sortie correspondante") : copy("matching trips", "sorties correspondantes")}`
      : copy("No matching trips. Try a wider window or another species.", "Aucune sortie correspondante. Élargissez la plage ou changez d’espèce.");
  }
  field("Status").textContent = message;
  setHtml(field("Results"), html`${matches.map(({ trip, temperature: water, landed }) => {
    const title = trip.title || trip.location || copy("Untitled trip", "Sortie sans titre");
    const count = copy(`${landed} ${label ? `${label} ` : ""}landed`, `${landed} ${landed === 1 ? "prise" : "prises"}${label ? ` de ${label}` : ""}`);
    const summary = [shortDate(trip.date), trip.location !== title && trip.location, count].filter(Boolean).join(" · ");
    const reading = water === null ? copy("No temp", "Temp. inconnue") : `${water.toLocaleString(locale(), { maximumFractionDigits: 1 })} °${unit}`;
    return html`<button class="historical-match" type="button" data-view-trip="${trip.id}">
      <span><strong>${title}</strong><span>${summary}</span></span><strong>${reading}</strong>
    </button>`;
  })}`);
}

export function renderHistorical() {
  trips = historicalTrips(state.trips, dateKey(new Date()));
  const species = field("Species");
  const selected = species.value;
  const options = historicalSpeciesOptions(trips);
  setHtml(species, html`${options.map(({ value, label }) =>
    html`<option value="${value}" ${selected === value ? "selected" : ""}>${value ? label : translate(label)}</option>`)}`);
  species.disabled = options.length === 1;
  const currentUnit = unitPreference("waterTemperature");
  if (unit !== currentUnit) {
    unit = currentUnit;
    field("Temperature").value = "";
    field("Unit").textContent = `(°${unit})`;
    const windows = unit === "C" ? [1, 3, 6] : [2, 5, 10];
    setHtml(field("Range"), html`${windows.map((value, index) =>
      html`<option value="${value}" ${index === 1 ? "selected" : ""}>±${value} °${unit}</option>`)}`);
  }
  renderResults();
}

export function setupHistorical() {
  field("Filters").addEventListener("input", renderResults);
  field("Clear").addEventListener("click", () => {
    field("Date").value = field("Temperature").value = field("Species").value = "";
    field("Days").selectedIndex = field("Range").selectedIndex = 1;
    renderResults();
    field("Date").focus();
  });
}
