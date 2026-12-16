export type PrintLayout = "daybreak" | "ticket" | "sonar";
export const printLayouts: readonly { id: PrintLayout; name: string; description: string }[];
export function printPalette(layout: string, light: boolean): { background: string; text: string; accent: string; card: string } | undefined;
export type PrintArt = { width: number; height: number; paths: { fill: string; d: string; opacity: number }[] };
export function lakeArt(): PrintArt;
export function troutArt(ink: string, paper: string, spot: string): PrintArt;
export function ticketBars(date: string, ink: string): PrintArt;
export function speciesInk(index: number, accent: string): string;
export function sonarArt(species: [string, number][], accent: string): PrintArt;
