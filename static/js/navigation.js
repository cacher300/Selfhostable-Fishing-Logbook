import { copy, localizeDirectory } from "./directory-language.js";
import { html, setHtml } from "./html.js";
import { translate } from "./language.js";
import { navigate } from "./router.js";

const navigationKey = "fishing-logbook-navigation";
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
  return selected?.textContent || translate("Trips");
}
