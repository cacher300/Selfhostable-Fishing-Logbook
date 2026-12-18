import type { StatsDateWindow } from "./stats-calendar.js";
export interface StatsScope { date?: string; from?:string; to?:string; method?: string; targetSpecies?: string; species?: string; location?: string; launch?: string; person?: string; lure?: string; lureColor?: string; lureType?: string; flasher?: string; waterClarity?: string; weather?: string; month?: string; rating?: string; }
export type FilterKey = Exclude<keyof StatsScope, "date" | "from" | "to">;
export interface ReportOptions { report?: string; split?: string; metric?: string; a?: string; b?: string; matched?: boolean; minTrips?: number; minHours?: number; threshold?: number; lureSubtypeType?: string; }
export interface ReportChoice { id: string; label: string; group: string; kind: string; chart: "table" | "bar" | "line" | "histogram"; }
export interface StatsRow { key: string; name: string; secondary: string; values: Record<string, number | null>; tripIds: string[]; }
interface SourceTrip { id: string; date: string; title?: string; }
interface StatsOverview<T extends SourceTrip> {
  dateWindow:StatsDateWindow;
  trips: T[]; fishByTrip: Map<string, number>; hoursByTrip: Map<string, number | null>; totals: Record<string, number | null>; bestTripId: string; bestFish: number | null;
  units: Record<string,string>;
}
interface FishMeasurement { value: number; species: string; date: string; }
interface BasicRateRow { name: string; fish: number; hours: number | null; rate: number | null; }
interface TrackedRow extends BasicRateRow {
  hours:number; rate:number; trips:number; lost:number; strikes:number; strikeRate:number;
  meanLength:number|null; meanWeight:number|null; measured:number; weighed:number;
}
interface AdjustedRow extends BasicRateRow { hours:number; rate:number; trips:number; adjusted:number; }
export type SpreadGoal = "numbers" | "size" | "mix";
export const spreadGoals: {id:SpreadGoal; label:string; hint:string}[];
interface SpreadRow extends AdjustedRow {
  detail:string; average?:number; samples?:number; adjustedSize?:number; mixScore?:number;
}
interface BasicPeriod { name: string; fish: number; trips: number; }
export interface BasicStatsModel<T extends SourceTrip = SourceTrip> extends StatsOverview<T> {
  effort(rodCount?: number | string, goal?: SpreadGoal): {
    spots:TrackedRow[]; drifts:TrackedRow[]; turns:TrackedRow[]; trolling:boolean; lures:AdjustedRow[];
    quality:{name:string; detail:string; missing:number; total:number}[];
    spread:{rows:SpreadRow[]; reference?:string; error?:string; byWeight:boolean; goalHint:string};
  };
  customField(id:string): {
    rows: {value:string; answers:number; landed:number; missed:number}[];
    count:number; library:boolean; standalone:boolean;
    summary:{min:number; max:number; average:string} | null;
  };
  timeline: StatsRow[];
  daysFished: number; speciesCount: number;
  topMonth: BasicPeriod | null; topWeekday: BasicPeriod | null;
  peakHour: { hour: number; bites: number; total: number } | null;
  longest: FishMeasurement | null; shortest: FishMeasurement | null;
  heaviest: FishMeasurement | null; lightest: FishMeasurement | null;
  speciesWeights: { name: string; totalWeight: number; weighed: number; averageWeight: number }[];
  mostProductiveTrips: (BasicRateRow & { date: string; location: string })[];
  lureStats: (BasicRateRow & { timedFish: number })[];
  breakdowns: { id: string; label: string; byFish: boolean; rows: (BasicRateRow & { lost: number; trips: number })[] }[];
}
export interface BasicStatsTable {
  hint?: string; goalHint?: string; empty?: string; reference?: string; error?: string;
  id: string; section: string; label: string; columns: string[]; total: number;
  sort: TableSort | null;
  rows: { name: string; detail?: string; values: string[]; share: number }[];
}
export interface EffortCell {
  id: string; polygon: { latitude:number; longitude:number }[]; minutes:number; fish:number; rate:number; color:string;
}
export const heatScale: [string,string][];
export function effortHeatmap<T extends SourceTrip>(book: {trips:T[]}, filters?: StatsScope & {tripId?:string; year?:string; direction?:string}): EffortCell[];
export interface StatsModel<T extends SourceTrip = SourceTrip> extends StatsOverview<T> {
  evidence: T[]; reports: ReportChoice[]; compareOptions: ReportChoice[]; splits: ReportChoice[]; active: ReportChoice; split: string; chart: ReportChoice["chart"];
  rows: StatsRow[]; columns: { id: string; label: string }[]; metric: string; names: string[]; pairEnabled: boolean; overlappingGroups:boolean; note: string;
}
export const filterLabels: Record<FilterKey, string>;
export function catchQuantity(record:{quantity?:unknown}):number;
export function tripHours(trip: { launchTime?: string; linesSetTime?: string; linesPulledTime?: string; idleHours?: unknown; hours?: unknown }): number;
export function leaderboardTackle(combos: {id:string; rodId?:string; reelId?:string}[]): (record:object, line?:object) => {comboId:string; rodId:string; reelId:string};
export function setupLureIds(line: {lureId?:string; cheaterLureId?:string; secondBeadLureId?:string; thirdBeadLureId?:string}): string[];
export function reportForMethod(method?: string): string;
export function buildStats<T extends SourceTrip>(book: {trips: T[]}, scope?: StatsScope, options?: ReportOptions, today?: Date): StatsModel<T>;
export function buildBasicStats<T extends SourceTrip>(book: {trips: T[]}, scope?: StatsScope, today?: Date): BasicStatsModel<T>;
export function buildCatchList<T extends SourceTrip>(book: {trips: T[]}, scope?: StatsScope, options?: {metric?:string; threshold?:number; under?:number; overWeight?:number; underWeight?:number}, today?: Date): StatsOverview<T> & {
  fish: {tripId:string; date:string; time:string; species:string; length:number | null; weight:number | null; count:number; released:boolean; lure:string; location:string}[];
  unmeasured: number;
};
export function leaderStrengthRows(book: {trips: SourceTrip[]}, scope?: StatsScope, personId?: string): StatsRow[];
export function basicSizeStats(model: BasicStatsModel, hideEmpty?: boolean): { label: string; value: string; detail?: string }[];
export function basicPatternStats(model: BasicStatsModel, hideEmpty?: boolean): { label: string; value: string; detail: string }[];
export const defaultSpreadRods: number;
export function basicStatsTables(model: BasicStatsModel, hideEmpty?: boolean, limit?: number, sorts?: Record<string, TableSort>, rodCount?: number | string, spreadGoal?: SpreadGoal): BasicStatsTable[];
export function basicTrendCharts(model: BasicStatsModel): {id:string; label:string; unit:string; rows:StatsRow[]}[];
export function statsGroupNameLookup(book: {trips: SourceTrip[]}, scope?: StatsScope, today?: Date): (reportId: string) => string[];
export function statsFilterOptions(book: {trips: SourceTrip[]}): Record<FilterKey,string[]>;
export function statsLureSubtypeTypes(book: {lures?: {type?:string; softPlasticType?:string; meatRigType?:string; bladeType?:string; flyCategory?:string}[]}): string[];
export function usedStatsMethods(trips:SourceTrip[]):string[];
export function statsDateOptions(trips:SourceTrip[]):{id:string;label:string}[];
export function formatStat(value: number | null | undefined, label?: string): string;
export interface PieSlice {key:string;name:string;value:number;share:string;color:string;path:string;tripIds:string[]}
export interface PiePlot {slices:PieSlice[];caption:string;message?:string;suggestion?:{id:string;label:string};suitable:boolean}
export function piePlot(model:StatsModel):PiePlot;
export function comparisonRows(model:StatsModel, hideEmpty?:boolean):StatsRow[];
export interface ComparisonGrid {heading:string; columns:string[]; available:number; rows:{label:string; cells:({key:string; value:number|null; text:string; detail:string} | null)[]}[];}
export function comparisonGrid(model: StatsModel, a?:string, b?:string, hideEmpty?:boolean): ComparisonGrid | null;
export interface TableSort {key:string; direction:"ascending"|"descending";}
export interface ComparisonTable {
  matrix:boolean; columns:{id:string; label:string}[]; sort:TableSort|null; available:number; total:number;
  rows:{key:string; label:string; cells:({text:string; key?:string; detail?:string} | null)[]}[];
}
export function nextTableSort(current:TableSort|null, key:string):TableSort;
export function comparisonTable(model:StatsModel, a?:string, b?:string, requested?:TableSort|null, limit?:number, hideEmpty?:boolean):ComparisonTable;
export function comparisonCount(model:StatsModel, visible:StatsRow[], table:ComparisonTable|null):string;
interface Point { name: string; key: string; x: number; y: number; value: number; }
interface TrendTicks { xTicks: {x:number;name:string;key:string}[]; yTicks: {position:number;value:number}[]; }
export function trendPlot(rows: StatsRow[], metric: string, reportId: string, hideEmpty?:boolean): {points: Point[]; segments: Point[][]; lo: number; hi: number; first: string; last: string} & TrendTicks | null;
export function trendIndex(name: string, reportId: string): number;
export interface TrendLine { name: string; color: string; points: Point[]; segments: Point[][]; }
export function trendLines(model: StatsModel, hideEmpty?: boolean, max?: number): {lines: TrendLine[]; lo: number; hi: number; first: string; last: string; hidden: number; partial: boolean; steps: number; axis: string} & TrendTicks | null;
export function overviewStats(model: StatsModel, hideEmpty?:boolean): {label: string; value: string; detail: string}[];
export function basicOverviewStats(model: BasicStatsModel, hideEmpty?:boolean): {label: string; value: string; detail: string}[];
