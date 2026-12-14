import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { language, locale, localize, setup, translate } from "../static/js/language.js";

test("language falls back safely and translates only annotated UI", () => {
  const dom = new JSDOM('<main><button data-i18n="Trips">Trips</button><input data-i18n-placeholder="Location, species, lure, notes"><nav data-i18n-aria="Primary views"></nav><p>Trips</p><template><label data-i18n="Person">Person</label><select><option value="male" data-i18n="Male">Male</option></select></template></main>', { url: "http://localhost" });
  globalThis.localStorage = dom.window.localStorage;
  assert.equal(language(), "en");
  assert.equal(locale(), "en-US");
  localStorage.setItem("fishing-logbook-language", "fr");
  localize(dom.window.document);
  assert.equal(language(), "fr");
  assert.equal(locale(), "fr-CA");
  assert.equal(dom.window.document.querySelector("button").textContent, "Sorties");
  assert.equal(dom.window.document.querySelector("input").placeholder, "Lieu, espèce, leurre, notes");
  assert.equal(dom.window.document.querySelector("nav").getAttribute("aria-label"), "Navigation principale");
  assert.equal(dom.window.document.querySelector("p").textContent, "Trips");
  const row = dom.window.document.querySelector("template").content.cloneNode(true);
  assert.equal(row.querySelector("label").textContent, "Personne");
  assert.equal(row.querySelector("option").textContent, "Mâle");
  assert.equal(row.querySelector("option").value, "male");
  assert.equal(translate("Untranslated example"), "Untranslated example");
  localStorage.setItem("fishing-logbook-language", "invalid");
  assert.equal(language(), "en");
  globalThis.localStorage = { getItem() { throw new Error("blocked"); } };
  assert.equal(language(), "en");
  delete globalThis.localStorage;
  dom.window.close();
});

test("blocked storage reports the failure without changing the language", () => {
  const dom = new JSDOM('<select id="languageSelect"><option value="en">English</option><option value="fr">Français</option></select><button id="applyLanguageButton"></button><span id="languageStatus"></span>', { url: "http://localhost" });
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  globalThis.localStorage = {
    getItem() { return null; },
    setItem() { throw new Error("blocked"); }
  };
  setup();
  document.querySelector("#languageSelect").value = "fr";
  document.querySelector("#applyLanguageButton").click();
  assert.equal(document.documentElement.lang, "en");
  assert.match(document.querySelector("#languageStatus").textContent, /could not be saved/);
  delete globalThis.localStorage;
  delete globalThis.document;
  delete globalThis.window;
  dom.window.close();
});

test("French wiki sections render trusted markup while unknown keys keep their content", () => {
  const dom = new JSDOM('<div data-i18n-html="wiki-start">Original</div><div data-i18n-html="unknown">Keep me</div>', { url: "http://localhost" });
  globalThis.localStorage = dom.window.localStorage;
  localStorage.setItem("fishing-logbook-language", "fr");
  localize(dom.window.document);
  assert.ok(dom.window.document.querySelector('[data-i18n-html="wiki-start"] ol li strong'));
  assert.equal(dom.window.document.querySelector('[data-i18n-html="unknown"]').textContent, "Keep me");
  delete globalThis.localStorage;
  dom.window.close();
});
