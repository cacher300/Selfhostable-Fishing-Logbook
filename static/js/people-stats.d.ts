import type { Logbook, Person, Trip } from "../types";

export interface PersonTotals { trips: number; landed: number; lost: number }
export interface PersonProfile { person: Person; overall: PersonTotals; thisTrip: PersonTotals | null }
export function peopleStats(book: Logbook, selectedTripId?: string): Map<string, PersonProfile>;
export function isCompletedPeopleTrip(trip: Trip): boolean;
export function personLandingRate(stats: PersonTotals): string;
