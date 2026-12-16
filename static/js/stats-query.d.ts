import type { BasicStatsModel, FilterKey, StatsModel, StatsRow } from "./stats-workbench-model.js";

interface Trip { id: string; date: string }
interface Book { trips: Trip[] }
export interface StatsCondition {
  report: string; text: string; op: string; values?: string[]; value?: number;
}
declare module "./stats-workbench-model.js" {
  const whereReports: Record<FilterKey, string>;
}
export interface StatsQuery {
  query: string; previous?: string; followUp: boolean;
  filters: Partial<Record<FilterKey, string>>; method: string; where: StatsCondition[];
  date: string; from: string; to: string;
  report: string; split: string; splitValue: string; metric: string; metricWords: string;
  a: string; b: string; only: string[]; focus: string; extreme: number; extremeWords: string;
  ascending: boolean; limit: number; total: boolean; list: boolean; tripLength: number;
  minTrips: number; minHours: number; maxTrips: number; maxHours: number;
  threshold: number; under: number; overWeight: number; underWeight: number;
  chart: "" | "auto" | "line" | "bar" | "pie" | "table" | "histogram";
  unknown: string[]; missing: string[]; notes: string[]; corrections: {from: string; to: string}[];
}
export function parseStatsQuery(input: string, book: Book, today?: Date, previous?: StatsQuery | null): StatsQuery;
export function statsQueryUnderstood(query: StatsQuery): boolean;
export function mergeStatsFollowUp(previous: StatsQuery, next: StatsQuery): StatsQuery;
export function statsQueryExamples(book: Book): string[];
export function queryWords(value: string): string[];
export function reportLabel(id: string): string;
export function statsAnswerSample(model: StatsModel, row: StatsRow): string;
export function statsExtremeRow(model: StatsModel, direction: number, rows?: StatsRow[]): string;
export function describeStatsAnswer(model: StatsModel, options?: {
  a?: string; b?: string; ranked?: StatsRow[]; shown?: number; focus?: string; lead?: string;
}): string;
export function statsTotalAnswer<T extends Trip>(model: BasicStatsModel<T> | StatsModel<T>, metric?: string, options?: {tripLength?: number}): {
  metrics: {label: string; value: string}[]; trip?: T | null | false; tripLabel?: string; message: string;
};
export function describeStatsCatchList(model: {fish: unknown[]; unmeasured: number}, options?: {limit?: number; metric?: string}): string;
