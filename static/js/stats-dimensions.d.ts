interface StatsContext { readonly units: Readonly<Record<string, string>>; }
export function contextFor(book: object): StatsContext;
export function tripEventMinute(trip: {launchTime?:string; linesPulledTime?:string; liveStatus?:string}, time:unknown): number;
export function thermoclinePosition(trip: object, fish: object, context: StatsContext): "Above" | "Within" | "Below" | "None" | "";
