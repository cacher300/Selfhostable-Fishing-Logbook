import { copy, localizeDirectory } from "./directory-language.js";
import { html, setHtml } from "./html.js";
import { translate } from "./language.js";
import { navigate } from "./router.js";

const navigationKey = "fishing-logbook-navigation";
const fixedViews = new Set(["trips", "settings"]);
const navigationGroups = [
  { id: "main", title: "Main screens", views: ["stats", "map", "gear"] },
  { id: "analysis", title: "Catch records & analysis", views: ["experiments", "people", "bests", "leaderboard"] },
  { id: "planning", title: "Trip planning & setup", views: ["expeditions", "historical", "checklists"] },
  { id: "media", title: "Photos & media", views: ["gallery"] },
  { id: "help", title: "Guides & help", views: ["wiki"] }
];
const buttons = new Map();
let expandedGroup = "main";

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
  function updateGroup(groupId) {
    const group = navigationGroups.find(item => item.id === groupId);
    const section = choices.querySelector(`[data-navigation-group="${groupId}"]`);
    const count = section?.querySelector("[data-navigation-count]");
    if (!group || !section || !count) return;
    const views = group.views.filter(view => buttons.has(view));
    const selectedCount = views.filter(view => visible.has(view)).length;
    count.textContent = `${selectedCount} / ${views.length}`;
    count.setAttribute("aria-label", `${selectedCount} ${copy("of", "sur")} ${views.length} ${copy("selected", "sélectionnés")}`);
    count.classList.toggle("is-complete", selectedCount === views.length);
    for (const view of views) {
      const row = section.querySelector(`[data-navigation-choice="${view}"]`);
      row?.classList.toggle("is-visible", visible.has(view));
      const openButton = row?.querySelector("[data-open-view]");
      if (openButton) openButton.hidden = visible.has(view);
    }
  }
  function render() {
    apply();
    setHtml(choices, html`${navigationGroups.map(group => {
      const views = group.views.filter(view => buttons.has(view));
      const selectedCount = views.filter(view => visible.has(view)).length;
      const expanded = expandedGroup === group.id;
      return html`
        <section class="navigation-group${expanded ? " is-expanded" : ""}" data-navigation-group="${group.id}">
          <button class="navigation-group__heading" type="button" data-nav-group="${group.id}" aria-expanded="${expanded}" aria-controls="navigation-group-${group.id}">
            <span class="navigation-group__title">${translate(group.title)}</span>
            <span class="navigation-group__count${selectedCount === views.length ? " is-complete" : ""}" data-navigation-count="${group.id}" aria-label="${selectedCount} ${copy("of", "sur")} ${views.length} ${copy("selected", "sélectionnés")}">${selectedCount}<span aria-hidden="true"> / </span>${views.length}</span>
            <svg class="navigation-group__chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
          </button>
          <div class="navigation-group__options" id="navigation-group-${group.id}" role="region" aria-label="${translate(group.title)}" ${expanded ? "" : "hidden"}>
            ${views.map(view => {
              const button = buttons.get(view);
              const label = button.textContent.trim();
              const checked = visible.has(view);
              return html`
                <div class="navigation-choice${checked ? " is-visible" : ""}" data-navigation-choice="${view}">
                  <label class="navigation-choice__label">
                    <span>${label}</span>
                    <input type="checkbox" data-nav-choice="${view}" aria-label="${copy("Show", "Afficher")} ${label} ${copy("in navigation", "dans la navigation")}" ${checked ? "checked" : ""} />
                    <span class="navigation-choice__switch" aria-hidden="true"></span>
                  </label>
                  <button type="button" class="navigation-open" data-open-view="${view}" aria-label="${copy("Open", "Ouvrir")} ${label}" title="${copy("Open", "Ouvrir")} ${label}" ${checked ? "hidden" : ""}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 16 16 8M8 8h8v8"/></svg>
                  </button>
                </div>`;
            })}
          </div>
        </section>`;
    })}`);
  }
  choices.addEventListener("change", event => {
    const view = event.target.closest("[data-nav-choice]")?.dataset.navChoice;
    if (!buttons.has(view)) return;
    if (event.target.checked) visible.add(view);
    else visible.delete(view);
    apply();
    remember(navigationKey, [...visible]);
    const group = navigationGroups.find(item => item.views.includes(view));
    if (group) updateGroup(group.id);
  });
  choices.addEventListener("click", event => {
    const groupButton = event.target.closest("[data-nav-group]");
    if (groupButton) {
      expandedGroup = expandedGroup === groupButton.dataset.navGroup ? null : groupButton.dataset.navGroup;
      for (const section of choices.querySelectorAll("[data-navigation-group]")) {
        const expanded = section.dataset.navigationGroup === expandedGroup;
        section.classList.toggle("is-expanded", expanded);
        const heading = section.querySelector("[data-nav-group]");
        heading.setAttribute("aria-expanded", String(expanded));
        section.querySelector(".navigation-group__options").hidden = !expanded;
      }
      return;
    }
    const view = event.target.closest("[data-open-view]")?.dataset.openView;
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
