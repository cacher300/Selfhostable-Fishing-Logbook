import { language } from "./language.js";

export function copy(english, french) {
  return language() === "fr" ? french : english;
}

export function localizeDirectory() {
  if (language() !== "fr") return;
  document.querySelectorAll("[data-fr]").forEach(element => {
    element.textContent = element.dataset.fr;
  });
}
