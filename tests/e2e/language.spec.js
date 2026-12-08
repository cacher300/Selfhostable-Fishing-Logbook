const { expect, test } = require("@playwright/test");
const { freshLogbook, resetLogbook, stubExternalApis } = require("./helpers");

async function snapshot(page) {
  const response = await page.request.get("/api/logbook");
  expect(response.ok()).toBeTruthy();
  return { document: await response.json(), etag: response.headers().etag };
}

test("language is local, survives reload, and leaves the logbook unchanged", async ({ page, browser }) => {
  await stubExternalApis(page);
  const document = await freshLogbook(page, {
    trips: [{
      id: "language-trip", title: "Private name", date: "2026-09-01",
      hours: 1.5, catches: [], lostFish: [], gearUsed: [], people: []
    }]
  });
  await resetLogbook(page, document);
  const before = await snapshot(page);
  await page.goto("/settings");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.locator("#languageSelect").selectOption("fr");
  await page.locator("#applyLanguageButton").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(page.locator(".topbar h2")).toHaveText("Paramètres");
  await expect(page.locator("#languageSelect")).toHaveValue("fr");
  await expect(page.locator("#statHours")).toHaveText("1,5");
  await page.locator("#tripsViewButton").click();
  await expect(page.locator(".topbar h2")).toHaveText("Sorties");
  await expect(page.locator("#tripTable")).toContainText("Private name");
  await expect(page.locator("#tripTable")).toContainText("sept.");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  expect(await snapshot(page)).toEqual(before);

  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await otherPage.goto("/settings");
  await expect(otherPage.locator("html")).toHaveAttribute("lang", "en");
  await other.close();

  await page.locator("#settingsViewButton").click();
  await page.locator("#languageSelect").selectOption("en");
  await page.locator("#applyLanguageButton").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator(".topbar h2")).toHaveText("Settings");
  expect(await snapshot(page)).toEqual(before);
});

test("French primary views translate controls without translating saved names or changing values", async ({ page }) => {
  await stubExternalApis(page);
  const document = await freshLogbook(page, {
    lures: [{ id: "lure-language", name: "Trips", type: "Spoon", color: "Blue", media: [] }],
    trips: [{
      id: "trip-language-views", title: "Trips", date: "2026-09-01",
      hours: 1.5, catches: [], lostFish: [], gearUsed: [], people: []
    }]
  });
  await resetLogbook(page, document);
  const before = await snapshot(page);
  await page.addInitScript(() => localStorage.setItem("fishing-logbook-language", "fr"));
  await page.goto("/trips");
  await expect(page.locator("#tripTable")).toContainText("Trips");
  await expect(page.locator('[data-trip-sort="title"]')).toContainText("Titre");
  await expect(page.locator("#targetFilter")).toHaveValue("All targets");
  await expect(page.locator("#targetFilter option").first()).toHaveText("Toutes les espèces ciblées");
  expect(await page.locator("#catchRowTemplate").evaluate(el => ({
    label: el.content.querySelector(".catch-basic-panel h4").textContent,
    gender: el.content.querySelector(".catch-gender option[value=male]").textContent,
    value: el.content.querySelector(".catch-gender option[value=male]").value
  }))).toEqual({ label: "Informations de base", gender: "Mâle", value: "male" });
  await page.locator("#newTripButton").click();
  await expect(page.locator("#tripBasicsSection h3")).toHaveText("Informations sur la sortie");
  await expect(page.locator("#tripDialog [data-trip-save]").first()).toHaveText("Enregistrer");
  await expect(page.locator("#tripTitle").locator("..").locator("span")).toHaveText("Titre de la sortie");
  await page.locator("#tripDialog [data-close-dialog]").first().click();

  await page.locator("#statsViewButton").click();
  await expect(page.locator("#statsPanel .work-heading h2")).toHaveText("Performance de pêche");
  await expect(page.locator("#statsDateFilter option").first()).toHaveText("Toute la période");
  await expect(page.locator("#statsDateFilter")).toHaveValue("all");
  await expect(page.locator("#statsMetricGrid")).toContainText("Sorties");
  await expect(page.locator("#statsAskForm")).toContainText("Les questions fonctionnent actuellement en anglais seulement.");

  await page.locator("#gearViewButton").click();
  await expect(page.locator('[data-gear-tab="baits"]')).toHaveText("Leurres");
  await expect(page.locator("#baitInventoryTable")).toContainText("Trips");
  await expect(page.locator("#baitInventoryTable thead")).toContainText("Leurre");
  await page.locator("#gearFilterField").selectOption({ label: "Leurre" });
  await page.locator("#gearFilterQuery").fill("Trips");
  await expect(page.locator("#baitInventoryTable tbody tr")).toBeVisible();
  await page.locator("#gearFilterQuery").fill("not present");
  await expect(page.locator("#baitInventoryTable tbody tr")).toBeHidden();
  await page.locator("#clearGearFilterButton").click();
  await page.locator('[data-gear-tab="reels"]').click();
  await expect(page.locator("#reelInventoryTable")).toContainText("Aucun moulinet enregistré.");
  await page.locator("#newLibraryReelButton").click();
  await expect(page.locator("#reelDialog h2")).toHaveText("Ajouter un moulinet");
  await expect(page.locator("#reelShortName").locator("..").locator("span")).toHaveText("Nom court du moulinet");
  await page.locator("#reelDialog [data-close-dialog]").first().click();

  await page.locator("#mapViewButton").click();
  await expect(page.locator("#mapPanel summary").first()).toHaveText("Filtres");
  await page.locator("#mapPanel .map-layers-menu summary").click();
  await expect(page.locator("#mapUnits")).toHaveAttribute("aria-label", "Unités");
  await expect(page.locator("#mapUnits option[value=metric]")).toHaveText("Métrique");

  await page.locator("#galleryViewButton").click();
  await expect(page.locator("#gallerySearchInput")).toHaveAttribute("placeholder", /Rechercher/);
  await expect(page.locator("#galleryGrid")).toContainText("Aucun média téléversé");
  await expect(page.locator("#gallerySelectModeButton")).toHaveText("Sélectionner des photos");
  await page.locator("#gallerySelectModeButton").click();
  await expect(page.locator("#gallerySelectModeButton")).toHaveText("Annuler la sélection");
  expect(await snapshot(page)).toEqual(before);
});
