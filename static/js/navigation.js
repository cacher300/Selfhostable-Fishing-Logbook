import { copy, localizeDirectory } from "./directory-language.js";
import { html, setHtml } from "./html.js";
import { translate } from "./language.js";
import { navigate } from "./router.js";

const navigationKey = "fishing-logbook-navigation";
const tourKey = "fishing-logbook-tour";
const fixedViews = new Set(["trips", "settings"]);
const buttons = new Map();

function stored(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function remember(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    document.querySelector("#navigationStatus").textContent = copy("Browser storage unavailable. Changes last until reload.", "Stockage indisponible. Changements temporaires.");
  }
}

export function setupNavigation() {
  localizeDirectory();
  const defaults = [];
  for (const button of document.querySelectorAll(".view-nav button")) {
    const view = button.dataset.pin || button.id.replace(/ViewButton$/, "");
    buttons.set(view, button);
    if (!button.dataset.pin) defaults.push(view);
    if (button.dataset.pin || view === "historical" || view === "people") {
      button.addEventListener("click", () => navigate(view));
    }
  }
  const choices = document.querySelector("#navigationChoices");
  const saved = stored(navigationKey);
  const visible = new Set(Array.isArray(saved) ? saved.filter(view => buttons.has(view)) : defaults);
  function apply() {
    for (const [view, button] of buttons) button.classList.toggle("hidden", !fixedViews.has(view) && !visible.has(view));
  }
  function render() {
    apply();
    setHtml(choices, html`${[...buttons].filter(([view]) => !fixedViews.has(view)).map(([view, button]) => html`
      <div>
        <label><input type="checkbox" data-nav-choice="${view}" ${visible.has(view) ? "checked" : ""} /> ${button.textContent}</label>
        <button type="button" class="button secondary" data-open-view="${view}" aria-label="${copy("Open", "Ouvrir")} ${button.textContent}">${copy("Open", "Ouvrir")}</button>
      </div>`)}`);
  }
  choices.addEventListener("change", event => {
    const view = event.target.dataset.navChoice;
    if (!buttons.has(view)) return;
    if (event.target.checked) visible.add(view);
    else visible.delete(view);
    apply();
    remember(navigationKey, [...visible]);
  });
  choices.addEventListener("click", event => {
    const view = event.target.dataset.openView;
    if (buttons.has(view)) navigate(view);
  });
  document.querySelector("#resetNavigation").addEventListener("click", () => {
    visible.clear();
    defaults.forEach(view => visible.add(view));
    render();
    remember(navigationKey, defaults);
  });
  render();
  setupTour();
}

export function updateNavigation(view) {
  const selected = buttons.get(view);
  const parentView = { wiki: "settings", bests: "stats", leaderboard: "stats" }[view];
  const active = selected?.classList.contains("hidden") && parentView ? buttons.get(parentView) : selected;
  for (const button of buttons.values()) {
    button.classList.toggle("is-active", button === active);
    button.setAttribute("aria-current", button === active ? "page" : "false");
  }
  if (active && !active.classList.contains("hidden") && window.matchMedia("(max-width: 640px)").matches) {
    const nav = active.closest(".view-nav");
    nav.scrollTo({
      left: Math.max(0, active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2),
      behavior: "smooth"
    });
  }
  updateTour(view);
  return selected?.textContent || translate("Trips");
}

// Walk the real panels without opening editors or changing the logbook.
const steps = [
  ["trips", "Choose New Trip to log an outing. Open a saved trip to review its report or share a copy.", "Créez une sortie, puis ouvrez une sortie enregistrée pour consulter son rapport ou partager une copie."],
  ["people", "Add anglers and portraits. Check a name to include that person on new trips.", "Ajoutez des personnes et des portraits. Cochez un nom pour l’inclure dans les nouvelles sorties."],
  ["gear", "Keep rods, reels and lures here, then link them to setups and catches.", "Rangez ici vos cannes, moulinets et leurres, puis associez-les aux montages et aux prises."],
  ["historical", "Find trips from the same season across all years. Try a date, a water temperature, or both.", "Trouvez des sorties de la même saison, toutes années confondues, par date ou température de l’eau."],
  ["stats", "Filter your results by species or waterbody. Explore personal bests and leaderboards.", "Filtrez vos résultats par espèce ou plan d’eau. Consultez vos records et classements."],
  ["map", "Explore saved catches and places. Turn on layers to inspect Great Lakes conditions.", "Explorez vos prises et lieux enregistrés. Activez des couches pour consulter les conditions des Grands Lacs."],
  ["settings", "Choose units in Measurements and back up your logbook in Database Archive. Open Navigation to customize the bar or replay this tour.", "Choisissez vos unités dans Mesures et sauvegardez votre journal dans Archives. Ouvrez Navigation pour personnaliser la barre ou revoir cette visite."]
];
let step = -1;
let dismissed = false;

function updateTour(view) {
  const strip = document.querySelector("#guideTour");
  if (step !== -1 && steps[step][0] !== view) step = -1;
  const invite = step === -1 && !dismissed && view === "trips";
  strip.classList.toggle("hidden", step === -1 && !invite);
  if (step === -1 && !invite) return;
  const last = step === steps.length - 1;
  setHtml(strip, invite ? html`
    <strong>${copy("New to Fishing Logbook?", "Vous découvrez le journal de pêche?")}</strong>
    <button type="button" class="button secondary" data-tour="start">${copy("Take a guided tour", "Faire une visite guidée")}</button>
    <button type="button" class="button secondary" data-tour="skip">${copy("Not now", "Pas maintenant")}</button>` : html`
    <div><strong>${step + 1} / ${steps.length} · ${buttons.get(view).textContent}</strong>
      <p>${copy(steps[step][1], steps[step][2])}</p></div>
    <button class="button secondary" type="button" data-tour="skip">${copy("Skip tour", "Quitter la visite")}</button>
    <button class="button secondary" type="button" data-tour="back" ${step === 0 ? "disabled" : ""}>${copy("Back", "Retour")}</button>
    <button class="button primary" type="button" data-tour="next">${last ? copy("Finish", "Terminer") : translate("Next")}</button>`);
}

function setupTour() {
  dismissed = Boolean(stored(tourKey));
  const strip = document.querySelector("#guideTour");
  let tourHasHistoryEntry = false;
  function show(index) {
    if (step === -1) tourHasHistoryEntry = false;
    dismissed = true;
    step = index;
    if (step < 0 || step >= steps.length) {
      remember(tourKey, step < 0 ? "skipped" : "completed");
      step = -1;
      strip.classList.add("hidden");
      const button = buttons.get(document.body.dataset.activeView);
      (button?.classList.contains("hidden") ? buttons.get("settings") : button)?.focus();
      return;
    }
    const view = steps[step][0];
    const changed = document.body.dataset.activeView !== view;
    navigate(view, { replace: tourHasHistoryEntry });
    if (changed) tourHasHistoryEntry = true;
    strip.focus();
    window.scrollTo(0, 0);
  }
  strip.addEventListener("click", event => {
    const action = event.target.dataset.tour;
    if (action === "skip") show(-1);
    if (action === "start") show(0);
    if (action === "next") show(step + 1);
    if (action === "back" && step > 0) show(step - 1);
  });
  document.querySelector("#replayTour").addEventListener("click", () => show(0));
}
