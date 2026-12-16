import { calendarDate, dateKey } from "./stats-calendar.js";
import { catchQuantity } from "./stats-workbench-model.js";

export const ExpeditionAnalytics = (() => {
  function number(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function completed(expedition, today = dateKey(new Date())) {
    return Boolean(calendarDate(expedition?.startDate) && calendarDate(expedition.endDate)
      && expedition.startDate <= expedition.endDate && expedition.endDate < today);
  }

  function statsBook(book, expeditionId) {
    if (!expeditionId) return book;
    const expeditions = book.expeditions.filter(item => item.id === expeditionId);
    const trips = expeditions.length ? book.trips.filter(trip => trip.expeditionId === expeditionId) : [];
    return { ...book, expeditions, trips };
  }

  function inclusiveDays(startDate, endDate) {
    if (!startDate || !endDate) return 0;
    const start = Date.parse(`${startDate}T00:00:00Z`);
    const end = Date.parse(`${endDate}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
    return Math.floor((end - start) / 86400000) + 1;
  }

  function tripOutsideRange(trip, expedition) {
    if (!trip?.date || !expedition?.startDate || !expedition?.endDate) return false;
    return trip.date < expedition.startDate || trip.date > expedition.endDate;
  }

  function sortedExpeditions(expeditions = [], sort = "start-desc") {
    return [...expeditions].sort((a, b) => {
      if (sort === "name-asc") return String(a.name || "").localeCompare(String(b.name || ""));
      const direction = sort === "start-asc" ? 1 : -1;
      return String(a.startDate || "").localeCompare(String(b.startDate || "")) * direction
        || String(a.name || "").localeCompare(String(b.name || ""));
    });
  }

  function summarize(expedition, trips = [], tripHours = (trip) => number(trip.hours)) {
    const memberTrips = trips
      .filter((trip) => trip.expeditionId === expedition?.id)
      .sort((a, b) => String(a.date || "").localeCompare(String(b.date || ""))
        || String(a.title || "").localeCompare(String(b.title || "")));
    let hours = 0;
    let fish = 0;
    const species = new Set();
    memberTrips.forEach((trip) => {
      hours += number(tripHours(trip));
      (trip.catches || []).forEach((catchItem) => {
        const count = catchQuantity(catchItem);
        if (!count) return;
        fish += count;
        if (catchItem.species) species.add(catchItem.species);
      });
    });
    return {
      trips: memberTrips,
      tripCount: memberTrips.length,
      days: inclusiveDays(expedition?.startDate, expedition?.endDate),
      hours,
      fish,
      catchRate: hours > 0 ? fish / hours : 0,
      species: species.size
    };
  }

  function unassignTrips(trips = [], expeditionId = "") {
    return trips.map((trip) => trip.expeditionId === expeditionId ? { ...trip, expeditionId: "" } : trip);
  }

  return {
    completed,
    statsBook,
    inclusiveDays,
    sortedExpeditions,
    summarize,
    tripOutsideRange,
    unassignTrips
  };
})();
