import { catchQuantity } from "./stats-workbench-model.js";

export function isCompletedPeopleTrip(trip) {
  if (trip.isDraft || trip.liveStatus === "active" || trip.liveStatus === "paused") return false;
  return trip.liveStatus === "completed" || Boolean(trip.linesPulledTime)
    || !trip.liveEvents?.some(event => event.kind === "trip-started")
    || trip.liveEvents.some(event => event.kind === "trip-ended");
}

export function peopleStats(book, selectedTripId) {
  const profiles = new Map();
  const include = person => {
    if (person.id && person.name?.trim() && !profiles.has(person.id)) {
      profiles.set(person.id, { person, overall: { trips: 0, landed: 0, lost: 0 }, thisTrip: null });
    }
  };
  // Library portraits and names take precedence over old trip snapshots.
  (book.people || []).forEach(include);
  for (const trip of book.trips) (trip.people || []).forEach(include);
  for (const trip of book.trips) {
    if (!isCompletedPeopleTrip(trip)) continue;
    const participants = new Map();
    const attend = id => {
      if (!profiles.has(id)) return;
      if (!participants.has(id)) participants.set(id, { trips: 1, landed: 0, lost: 0 });
      return participants.get(id);
    };
    for (const person of trip.people || []) attend(person.id);
    const linePeople = new Map();
    for (const line of trip.gearUsed || []) {
      attend(line.personId);
      if (line.id) linePeople.set(line.id, line.personId);
    }
    for (const [result, records] of [["landed", trip.catches], ["lost", trip.lostFish]]) {
      for (const fish of records || []) {
        const stats = attend(fish.personId || linePeople.get(fish.setupLineId));
        if (stats) stats[result] += catchQuantity(fish);
      }
    }
    for (const [id, stats] of participants) {
      const profile = profiles.get(id);
      profile.overall.trips++;
      profile.overall.landed += stats.landed;
      profile.overall.lost += stats.lost;
      if (trip.id === selectedTripId) profile.thisTrip = stats;
    }
  }
  return profiles;
}

export function personLandingRate({ landed, lost }) {
  return landed + lost ? `${Math.round(100 * landed / (landed + lost))}%` : "—";
}
