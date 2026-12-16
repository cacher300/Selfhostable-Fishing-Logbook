export function convertUnitValue(value: unknown, fromUnit: string, toUnit: string): number | null;
export function convertStoredMeasurements(previousUnits: Record<string, unknown>, nextUnits: Record<string, unknown>, document: { trips: object[]; reels: object[] }): void;
