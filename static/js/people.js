import { updateLogbook, updateSettings } from "./actions.js";
import { createId } from "./app-defaults.js";
import { beginMediaEditSession, canonicalMediaRef, cleanupReplacedMedia, finishMediaEditSession, markMediaEditSessionSaved, previewImage } from "./app-media.js";
import { state } from "./app-state.js";
import { copy } from "./directory-language.js";
import { html, safeUrl, setHtml } from "./html.js";
import { translate } from "./language.js";
import { peopleStats, personLandingRate } from "./people-stats.js";
import { uploadImageFile } from "./photos.js";

function libraryPerson(draft, id) {
  const saved = draft.people.find(person => person.id === id);
  if (saved) return saved;
  // Older trips can hold the only record of a participant. Keep the snapshot intact.
  const snapshot = draft.trips.flatMap(trip => trip.people || []).find(person => person.id === id);
  if (!snapshot) throw new Error(copy("Person not found.", "Personne introuvable."));
  const person = { ...snapshot };
  draft.people.push(person);
  return person;
}

export function setDefaultTripPerson(id, enabled) {
  return updateSettings((settings, draft) => {
    if (enabled) libraryPerson(draft, id);
    const ids = new Set(settings.defaultPeople || []);
    if (enabled) ids.add(id);
    else ids.delete(id);
    settings.defaultPeople = [...ids];
  });
}

export function addDirectoryPerson(value) {
  return updateLogbook(draft => {
    const name = value.trim();
    if (!name) throw new Error(copy("Enter a name.", "Entrez un nom."));
    const existing = [...peopleStats(draft).values()].some(({ person }) => person.name.trim().toLowerCase() === name.toLowerCase());
    if (existing) throw new Error(copy("That name is already in People.", "Ce nom existe déjà dans Personnes."));
    draft.people.push({ name, id: createId() });
  });
}

export async function savePortrait(id, file) {
  const scope = "directory";
  beginMediaEditSession(scope);
  let previous;
  try {
    const photo = canonicalMediaRef(await uploadImageFile(file, "people", {}, scope));
    if (!photo) throw new Error(copy("Could not save the photo.", "Impossible d’enregistrer la photo."));
    await updateLogbook(draft => {
      const person = libraryPerson(draft, id);
      previous = person.photo;
      person.photo = photo;
    });
    markMediaEditSessionSaved(scope);
  } finally {
    await finishMediaEditSession(scope);
  }
  if (previous) await cleanupReplacedMedia(previous, state);
}

export function renderPeople() {
  const profiles = [...peopleStats(state).values()].sort((a, b) => a.person.name.localeCompare(b.person.name));
  const selected = new Set(state.settings.defaultPeople || []);
  setHtml(document.querySelector("#peopleDirectory"), profiles.length ? html`${profiles.map(({ person, overall }) => {
    const photo = safeUrl(previewImage(person.photo));
    const photoLabel = photo ? copy("Change photo", "Changer la photo") : copy("Add photo", "Ajouter une photo");
    const stats = [["Trips fished", overall.trips], ["Landed", overall.landed], ["Lost", overall.lost], ["Landing rate", personLandingRate(overall)]];
    return html`<article class="directory-person">
      <header>
        ${photo ? html`<img src="${photo}" alt="" loading="lazy" />` : html`<span aria-hidden="true">${Array.from(person.name.trim())[0]}</span>`}
        <h3>${person.name}</h3>
      </header>
      <dl>${stats.map(([label, value]) => html`<div><dt>${translate(label)}</dt><dd>${value}</dd></div>`)}</dl>
      <label><input type="checkbox" data-directory-default="${person.id}" ${selected.has(person.id) ? "checked" : ""} />
        ${copy(`Add ${person.name} to new trips by default`, `Ajouter ${person.name} aux nouvelles sorties par défaut`)}</label>
      <button class="button secondary" type="button" data-directory-photo="${person.id}" aria-label="${photoLabel} · ${person.name}">${photoLabel}</button>
      <input hidden type="file" accept="image/*,.heic,.heif" data-directory-upload="${person.id}" />
    </article>`;
  })}` : html`<p>${copy("Add your first person above.", "Ajoutez une première personne ci-dessus.")}</p>`);
}

export function setupPeople(refresh) {
  const form = document.querySelector("#addPersonForm");
  const directory = document.querySelector("#peopleDirectory");
  const status = document.querySelector("#peopleStatus");
  const input = document.querySelector("#directoryPersonName");
  let name = "";
  input.addEventListener("input", event => { name = event.target.value; });

  async function save(action, control) {
    if (directory.inert) return;
    const focus = document.activeElement;
    form.inert = directory.inert = true;
    status.textContent = copy("Saving…", "Enregistrement…");
    try {
      await action();
      status.textContent = copy("Saved", "Enregistré");
      refresh();
    } catch (error) {
      renderPeople();
      status.textContent = `${copy("Could not save", "Échec de l’enregistrement")} : ${error.message}`;
    } finally {
      form.inert = directory.inert = false;
      if (document.body.dataset.activeView === "people" && (directory.contains(focus) || !focus.isConnected || form.contains(focus))) {
        control()?.focus();
      }
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    void save(async () => {
      await addDirectoryPerson(name);
      name = input.value = "";
    }, () => input);
  });
  directory.addEventListener("click", event => {
    event.target.closest("[data-directory-photo]")?.nextElementSibling.click();
  });
  directory.addEventListener("change", event => {
    const { directoryDefault, directoryUpload } = event.target.dataset;
    if (directoryDefault) {
      void save(() => setDefaultTripPerson(directoryDefault, event.target.checked),
        () => directory.querySelector(`[data-directory-default="${CSS.escape(directoryDefault)}"]`));
    } else if (directoryUpload && event.target.files[0]) {
      void save(() => savePortrait(directoryUpload, event.target.files[0]),
        () => directory.querySelector(`[data-directory-photo="${CSS.escape(directoryUpload)}"]`));
    }
  });
}
