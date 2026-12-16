import type { Catch, FishEvent, Person, Trip } from "../types";

export type SheetLayout = "datasheet" | "anglers";
export const sheetLayouts: readonly { id: SheetLayout; name: string; description: string }[];
export type SheetTable = { columns: { label: string; width: number }[]; rows: string[][] };
export type ShareSheet = {
  summaries: SheetTable[];
  sections: (SheetTable & { name: string; mix: string })[];
  landingRate: string;
  empty: boolean;
};
export function buildShareSheet<T extends FishEvent & { landed: boolean; eventType: string }>(input: {
  layout: SheetLayout;
  trip: Trip;
  people: Person[];
  events: T[];
  options: Record<"landed" | "missed" | "released" | "species" | "biggest" | "highlights" | "bestLure" | "timeline" | "includeMisses", boolean>;
  format: (fish: T) => { time: string; fow: string; depth: string; speed: string; presentation: string; lure: string; flasher: string; direction: string };
  biggest: (catches: Catch[]) => Catch | null;
  size: (fish: Catch) => string;
  t: (key: string) => string;
}): ShareSheet;
