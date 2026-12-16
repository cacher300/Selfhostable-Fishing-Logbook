import { html, joinHtml, setHtml } from "./html.js";
import { createId } from "./app-defaults.js";
import { state } from "./app-state.js";
import { deleteExpeditionRecord, saveExpeditionRecord } from "./actions.js";
import { els } from "./app-elements.js";
import { catchRate, formatDate, renderAll, totalCaught, tripHours } from "./dashboard.js";
import { ExpeditionAnalytics } from "./expedition-analytics.js";
import { showExpeditionStats } from "./stats-workbench.js";
import { openTripSummary } from "./trip-timeline.js";
import { trimNumber } from "./form-utils.js";
import { bindDialogFields, updateTripField } from "./draft-binding.js";
import { savedFields } from "./logbook-field-inputs.js";
import { language, locale, translate } from "./language.js";

import { navigate } from "./router.js";

export let activeExpeditionId = "";
export let activeCalendarInputId = "";
export let activeCalendarMonth = null;
export let returnToTripEditorAfterExpeditionSave = false;

export function calendarIsoDateParts(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  return match ? { year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) } : null;
}

export function displayDateForCalendar(value) {
  const parts = calendarIsoDateParts(value);
  return parts ? `${String(parts.month + 1).padStart(2, "0")}/${String(parts.day).padStart(2, "0")}/${parts.year}` : "";
}

export function isoDateFromDisplay(value) {
  const match = /^(\d{1,2})[\\/.-](\d{1,2})[\\/.-](\d{4})$/.exec(String(value || "").trim());
  if (!match) return "";
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day
    ? `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` : "";
}

export function syncCalendarDate(inputId) {
  const valueInput = document.querySelector(`#${inputId}`);
  const displayInput = document.querySelector(`[data-calendar-field="${inputId}"] .styled-date-display`);
  if (!valueInput || !displayInput) return "";
  const parsed = isoDateFromDisplay(displayInput.value);
  valueInput.value = parsed;
  if (inputId === "tripDateValue") updateTripField("date", parsed);
  displayInput.setCustomValidity(displayInput.value.trim() && !parsed ? "Enter a valid date as mm/dd/yyyy." : "");
  return parsed;
}

function localCalendarDateInputValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function setCalendarDate(inputId, value) {
  const valueInput = document.querySelector(`#${inputId}`);
  const displayInput = document.querySelector(`[data-calendar-field="${inputId}"] .styled-date-display`);
  if (!valueInput || !displayInput) return false;
  valueInput.value = value;
  displayInput.value = displayDateForCalendar(value);
  displayInput.setCustomValidity("");
  displayInput.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}

export function renderCalendar(inputId) {
  const valueInput = document.querySelector(`#${inputId}`);
  const popover = document.querySelector(`[data-calendar-popover="${inputId}"]`);
  if (!valueInput || !popover) return;
  const selected = calendarIsoDateParts(valueInput.value);
  const monthDate = activeCalendarMonth || new Date(Date.UTC(selected?.year || new Date().getFullYear(), selected?.month ?? new Date().getMonth(), 1));
  const year = monthDate.getUTCFullYear();
  const month = monthDate.getUTCMonth();
  const firstDay = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const monthLabel = new Intl.DateTimeFormat(locale(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month, 1)));
  const dayNames = Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(locale(), { weekday: "short", timeZone: "UTC" })
    .format(new Date(Date.UTC(2023, 0, 1 + index))));
  const cells = [];
  for (let index = 0; index < 42; index += 1) {
    const dayOffset = index - firstDay + 1;
    const date = new Date(Date.UTC(year, month, dayOffset));
    const iso = date.toISOString().slice(0, 10);
    const outside = date.getUTCMonth() !== month;
    const isSelected = iso === valueInput.value;
    const isToday = iso === new Date().toISOString().slice(0, 10);
    cells.push(html`<button type="button" class="calendar-day ${outside ? "is-outside" : ""} ${isSelected ? "is-selected" : ""} ${isToday ? "is-today" : ""}" data-calendar-date="${iso}">${date.getUTCDate()}</button>`);
  }
  setHtml(popover, html`
    <div class="calendar-header">
      <strong>${monthLabel}</strong>
      <div><button type="button" class="calendar-nav" data-calendar-step="-1" aria-label="${translate("Previous month")}">↑</button><button type="button" class="calendar-nav" data-calendar-step="1" aria-label="${translate("Next month")}">↓</button></div>
    </div>
    <div class="calendar-weekdays">${joinHtml(dayNames.map((day) => html`<span>${day}</span>`), "")}</div>
    <div class="calendar-grid">${joinHtml(cells)}</div>
    <div class="calendar-footer"><button type="button" data-calendar-clear>${translate("Clear")}</button><button type="button" data-calendar-today>${translate("Today")}</button></div>`);
}

export function closeCalendars() {
  document.querySelectorAll(".calendar-popover:not(.hidden)").forEach((popover) => popover.classList.add("hidden"));
  activeCalendarInputId = "";
  activeCalendarMonth = null;
}

export function openCalendar(inputId) {
  closeCalendars();
  activeCalendarInputId = inputId;
  const value = document.querySelector(`#${inputId}`)?.value;
  const selected = calendarIsoDateParts(value);
  activeCalendarMonth = new Date(Date.UTC(selected?.year || new Date().getFullYear(), selected?.month ?? new Date().getMonth(), 1));
  const popover = document.querySelector(`[data-calendar-popover="${inputId}"]`);
  if (!popover) return;
  renderCalendar(inputId);
  popover.classList.remove("hidden");
}

export function expeditionDateRange(expedition) {
  return `${formatDate(expedition.startDate)} – ${formatDate(expedition.endDate)}`;
}

export function expeditionMemberTrips(expeditionId) {
  return state.trips.filter((trip) => trip.expeditionId === expeditionId);
}

export function populateTripExpeditionSelect(selectedValue = els.tripExpedition?.value || "") {
  if (!els.tripExpedition) return;
  const expeditions = ExpeditionAnalytics.sortedExpeditions(state.expeditions, "start-desc");
  setHtml(els.tripExpedition, html`<option value="">${translate("No expedition")}</option>${joinHtml(expeditions.map((expedition) => (
    html`<option value="${expedition.id}" ${expedition.id === selectedValue ? "selected" : ""}>${expedition.name}</option>`
  )), "")}`);
}

export function renderExpeditionList(expeditions) {
  els.expeditionListEmpty.classList.toggle("hidden", state.expeditions.length > 0);
  els.expeditionList.classList.toggle("hidden", state.expeditions.length === 0);
  if (!state.expeditions.length) {
    setHtml(els.expeditionList, html``);
    return;
  }
  if (!expeditions.length) {
    setHtml(els.expeditionList, html`
      <div class="expedition-filter-empty">
        <h3>${translate("No matches")}</h3>
        <p>${translate("Try a different expedition search.")}</p>
      </div>`);
    return;
  }
  setHtml(els.expeditionList, joinHtml(expeditions.map((expedition) => {
    const summary = ExpeditionAnalytics.summarize(expedition, state.trips, tripHours);
    return html`
      <button class="expedition-list-item ${expedition.id === activeExpeditionId ? "is-active" : ""}" type="button" data-select-expedition="${expedition.id}">
        <span>
          <strong>${expedition.name}</strong>
          <small>${expeditionDateRange(expedition)}</small>
        </span>
        <span class="expedition-list-count"><strong>${summary.tripCount}</strong><small>${translate(summary.tripCount === 1 ? "Trip" : "Trips")}</small></span>
      </button>`;
  }), ""));
}

export function expeditionMetric(label, value, detail = "") {
  return html`<div class="expedition-metric"><span>${translate(label)}</span><strong>${value}</strong>${detail ? html`<small>${detail}</small>` : ""}</div>`;
}

export function renderExpeditionTripTable(trips) {
  if (!trips.length) {
    return html`
      <div class="expedition-member-empty">
        <div class="expedition-empty-icon" aria-hidden="true">i</div>
        <div>
          <h4>${translate("No trips in this expedition yet.")}</h4>
          <p>${translate("Trips can be assigned to an expedition from the trip editor.")}</p>
          <button class="button secondary compact-action" type="button" data-go-to-trips>${translate("Go to Trips")}</button>
        </div>
      </div>`;
  }
  return html`
    <div class="expedition-trip-table-wrap">
      <table class="expedition-trip-table">
        <thead><tr><th>${translate("Date")}</th><th>${translate("Location")}</th><th>${translate("Title")}</th><th>${translate("Target")}</th><th>${translate("Method")}</th><th>${translate("Hours")}</th><th>${translate("Fish")}</th><th>${translate("Rate")}</th></tr></thead>
        <tbody>${joinHtml(trips.map((trip) => html`
          <tr data-expedition-open-trip="${trip.id}" tabindex="0">
            <td data-label="${translate("Date")}">${formatDate(trip.date)}</td>
            <td data-label="${translate("Location")}">${trip.location || "—"}</td>
            <td data-label="${translate("Title")}"><strong>${trip.title || translate("Untitled trip")}</strong></td>
            <td data-label="${translate("Target")}">${trip.targetSpecies || "—"}</td>
            <td data-label="${translate("Method")}">${trip.method || "—"}</td>
            <td data-label="${translate("Hours")}">${trimNumber(tripHours(trip))}</td>
            <td data-label="${translate("Fish")}">${totalCaught(trip)}</td>
            <td data-label="${translate("Rate")}">${trimNumber(catchRate(trip))}</td>
          </tr>`), "")}</tbody>
      </table>
    </div>`;
}

export function bindExpeditionTripRows() {
  document.querySelectorAll(".expedition-trip-table tbody tr[data-expedition-open-trip]").forEach((row) => {
    const openTrip = (event) => {
      if (event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const trip = state.trips.find((item) => item.id === row.dataset.expeditionOpenTrip);
      if (trip) openTripSummary(trip);
    };
    row.addEventListener("click", openTrip);
    row.addEventListener("keydown", openTrip);
  });
}

export function renderExpeditionDetail(expedition) {
  if (!expedition) {
    setHtml(els.expeditionDetail, html`
      <div class="expedition-detail-empty">
        <h3>${translate("Select an expedition")}</h3>
        <p>${translate("Choose a fishing vacation to review its trips and totals.")}</p>
      </div>`);
    return;
  }
  const summary = ExpeditionAnalytics.summarize(expedition, state.trips, tripHours);
  setHtml(els.expeditionDetail, html`
    <header class="expedition-detail-header">
      <div>
        <h3>${expedition.name}</h3>
        <p class="expedition-detail-dates">${expeditionDateRange(expedition)} (${summary.days} ${translate(summary.days === 1 ? "day" : "days")})</p>
        ${expedition.destination ? html`<p class="expedition-detail-destination">${expedition.destination}</p>` : ""}
        ${expedition.notes ? html`<p class="expedition-detail-notes">${expedition.notes}</p>` : ""}
        ${savedFields(expedition)}
      </div>
      <button class="button secondary" type="button" data-edit-expedition="${expedition.id}">${translate("Edit")}</button>
    </header>
    <div class="expedition-metrics" aria-label="${translate("Expedition statistics")}">
      ${expeditionMetric("Trips", summary.tripCount)}
      ${expeditionMetric("Days", summary.days)}
      ${expeditionMetric("Hours Fished", trimNumber(summary.hours))}
      ${expeditionMetric("Fish Caught", summary.fish)}
      ${expeditionMetric("Catch Rate", trimNumber(summary.catchRate), translate("Fish / Hour"))}
      ${expeditionMetric("Species", summary.species)}
    </div>
    ${ExpeditionAnalytics.completed(expedition) ? html`
      <button class="button primary" type="button" data-expedition-stats="${expedition.id}">${language() === "fr" ? "Voir les statistiques détaillées" : "View detailed stats"}</button>` : ""}
    <section class="expedition-member-section">
      <h4>${translate("Member Trips")}</h4>
      ${renderExpeditionTripTable(summary.trips)}
    </section>`);
  bindExpeditionTripRows();
}

export function renderExpeditions() {
  if (!els.expeditionsPanel) return;
  const query = String(els.expeditionSearchInput?.value || "").trim().toLowerCase();
  const sort = els.expeditionSortSelect?.value || "start-desc";
  const sorted = ExpeditionAnalytics.sortedExpeditions(state.expeditions, sort);
  const filtered = sorted.filter((expedition) => [expedition.name, expedition.destination, expedition.notes]
    .some((value) => String(value || "").toLowerCase().includes(query)));
  if (!state.expeditions.some((expedition) => expedition.id === activeExpeditionId)) {
    activeExpeditionId = ExpeditionAnalytics.sortedExpeditions(state.expeditions, "start-desc")[0]?.id || "";
  }
  renderExpeditionList(filtered);
  renderExpeditionDetail(state.expeditions.find((expedition) => expedition.id === activeExpeditionId));
}

export function showExpeditionFormMessage(message) {
  els.expeditionFormMessage.textContent = translate(message);
  els.expeditionFormMessage.classList.toggle("hidden", !message);
}

let expeditionDraft;
export function openExpeditionDialog(expedition = null, options = {}) {
  returnToTripEditorAfterExpeditionSave = Boolean(options.fromTripEditor && !expedition);
  els.expeditionForm.reset();
  showExpeditionFormMessage("");
  els.expeditionId.value = expedition?.id || "";
  els.expeditionName.value = expedition?.name || "";
  els.expeditionStartDateValue.value = expedition?.startDate || "";
  els.expeditionEndDateValue.value = expedition?.endDate || "";
  els.expeditionStartDate.value = displayDateForCalendar(els.expeditionStartDateValue.value);
  els.expeditionEndDate.value = displayDateForCalendar(els.expeditionEndDateValue.value);
  els.expeditionDestination.value = expedition?.destination || "";
  els.expeditionNotes.value = expedition?.notes || "";
  expeditionDraft = bindDialogFields(els.expeditionDialog, "expeditions", expedition);
  els.expeditionDialogTitle.textContent = translate(expedition ? "Edit Expedition" : "New Expedition");
  els.deleteExpeditionButton.classList.toggle("hidden", !expedition);
  els.expeditionDialog.showModal();
  els.expeditionName.focus();
}

export async function saveExpedition(event) {
  event.preventDefault();
  syncCalendarDate("expeditionStartDateValue");
  syncCalendarDate("expeditionEndDateValue");
  if (!els.expeditionForm.reportValidity()) return;
  const expedition = {
    ...expeditionDraft,
    id: els.expeditionId.value || createId(),
    name: els.expeditionName.value.trim(),
    startDate: els.expeditionStartDateValue.value,
    endDate: els.expeditionEndDateValue.value,
    destination: els.expeditionDestination.value.trim(),
    notes: els.expeditionNotes.value.trim()
  };
  if (expedition.endDate < expedition.startDate) {
    showExpeditionFormMessage("End date must be on or after the start date.");
    return;
  }
  const outsideTrips = expeditionMemberTrips(expedition.id).filter((trip) => ExpeditionAnalytics.tripOutsideRange(trip, expedition));
  const outsideTripsPrompt = language() === "fr"
    ? `${outsideTrips.length} ${outsideTrips.length === 1 ? "sortie assignée se trouve" : "sorties assignées se trouvent"} hors de cette période. Enregistrer quand même ?`
    : `${outsideTrips.length} assigned ${outsideTrips.length === 1 ? "trip falls" : "trips fall"} outside this date range. Save anyway?`;
  if (outsideTrips.length && !confirm(outsideTripsPrompt)) return;
  try {
    await saveExpeditionRecord(expedition);
    activeExpeditionId = expedition.id;
    if (returnToTripEditorAfterExpeditionSave && els.tripExpedition) {
      els.tripExpedition.value = expedition.id;
    }
    returnToTripEditorAfterExpeditionSave = false;
    els.expeditionDialog.close();
    renderAll();
  } catch (error) {
    showExpeditionFormMessage(error.message || "The expedition could not be saved.");
  }
}

export async function deleteActiveExpedition() {
  const expeditionId = els.expeditionId.value;
  const expedition = state.expeditions.find((item) => item.id === expeditionId);
  if (!expedition) return;
  const memberTrips = expeditionMemberTrips(expeditionId);
  const detail = memberTrips.length
    ? language() === "fr" ? memberTrips.length === 1
      ? " Cette sortie restera enregistrée, mais ne sera plus associée à l’expédition."
      : ` Ces ${memberTrips.length} sorties resteront enregistrées, mais ne seront plus associées à l’expédition.`
      : ` Its ${memberTrips.length} ${memberTrips.length === 1 ? "trip" : "trips"} will be kept and unassigned.`
    : "";
  const deletePrompt = language() === "fr" ? `Supprimer « ${expedition.name} » ?${detail}` : `Delete “${expedition.name}”?${detail}`;
  if (!confirm(deletePrompt)) return;
  try {
    await deleteExpeditionRecord(expeditionId);
    activeExpeditionId = "";
    els.expeditionDialog.close();
    renderAll();
  } catch (error) {
    showExpeditionFormMessage(error.message || "The expedition could not be deleted.");
  }
}

export function setup() {
  els.expeditionSearchInput?.addEventListener("input", renderExpeditions);

  els.expeditionSortSelect?.addEventListener("change", renderExpeditions);

  els.expeditionForm?.addEventListener("submit", saveExpedition);

  els.deleteExpeditionButton?.addEventListener("click", deleteActiveExpedition);

  els.newExpeditionButton?.addEventListener("click", () => openExpeditionDialog());

  els.addExpeditionFromTripButton?.addEventListener("click", () => openExpeditionDialog(null, { fromTripEditor: true }));

  document.addEventListener("click", (event) => {
    const todayButton = event.target.closest("[data-calendar-today-button]");
    if (todayButton) {
      setCalendarDate(todayButton.dataset.calendarTodayButton, localCalendarDateInputValue());
      todayButton.classList.add("hidden");
      closeCalendars();
      return;
    }
    const calendarTrigger = event.target.closest("[data-calendar-trigger]");
    if (calendarTrigger) {
      event.preventDefault();
      openCalendar(calendarTrigger.dataset.calendarTrigger);
      return;
    }
    const calendarPopover = event.target.closest(".calendar-popover");
    if (calendarPopover && activeCalendarInputId) {
      const step = event.target.closest("[data-calendar-step]");
      if (step) {
        activeCalendarMonth.setUTCMonth(activeCalendarMonth.getUTCMonth() + Number(step.dataset.calendarStep));
        renderCalendar(activeCalendarInputId);
        return;
      }
      const day = event.target.closest("[data-calendar-date]");
      if (day) {
        setCalendarDate(activeCalendarInputId, day.dataset.calendarDate);
        closeCalendars();
        return;
      }
      if (event.target.closest("[data-calendar-clear]")) {
        const valueInput = document.querySelector(`#${activeCalendarInputId}`);
        const displayInput = document.querySelector(`[data-calendar-field="${activeCalendarInputId}"] .styled-date-display`);
        valueInput.value = "";
        displayInput.value = "";
        displayInput.dispatchEvent(new Event("input", { bubbles: true }));
        closeCalendars();
        return;
      }
      if (event.target.closest("[data-calendar-today]")) {
        setCalendarDate(activeCalendarInputId, localCalendarDateInputValue());
        closeCalendars();
        return;
      }
      return;
    }
    if (activeCalendarInputId && !event.target.closest(".styled-date-field")) closeCalendars();
    const newButton = event.target.closest("[data-new-expedition]");
    if (newButton) openExpeditionDialog();
    const selectButton = event.target.closest("[data-select-expedition]");
    if (selectButton) {
      activeExpeditionId = selectButton.dataset.selectExpedition;
      renderExpeditions();
    }
    const editButton = event.target.closest("[data-edit-expedition]");
    if (editButton) openExpeditionDialog(state.expeditions.find((item) => item.id === editButton.dataset.editExpedition));
    const statsButton = event.target.closest("[data-expedition-stats]");
    if (statsButton) showExpeditionStats(statsButton.dataset.expeditionStats);
    if (event.target.closest("[data-go-to-trips]")) navigate("trips");
  });

  document.querySelectorAll(".styled-date-display").forEach((input) => {
    const hideTodayButton = () => input.closest(".trip-date-field-row")?.querySelector("[data-calendar-today-button]")?.classList.add("hidden");
    input.addEventListener("pointerdown", hideTodayButton);
    input.addEventListener("input", () => {
      syncCalendarDate(input.closest(".styled-date-field")?.dataset.calendarField);
      hideTodayButton();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        syncCalendarDate(input.closest(".styled-date-field")?.dataset.calendarField);
        closeCalendars();
      }
    });
  });
}
