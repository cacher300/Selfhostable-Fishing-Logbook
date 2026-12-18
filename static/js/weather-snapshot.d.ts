export function readingNumber(value: unknown): number | null;
export function weatherTimeMs(value: unknown): number;
export function astronomyReadings(sunMoon: unknown): {
  sunrise: string;
  sunset: string;
  moonrise: string;
  moonset: string;
  phase: string;
  illuminationPercent: number | null;
} | null;
export function weatherReading(snapshot: unknown, key: string): number | null;
export function weatherReadings(snapshot: unknown): Record<string, number | null>;
export function marineReadings(marine: unknown): {
  waveHeightM?: number | null;
  waveDirectionDegrees?: number | null;
  wavePeriodSeconds?: number | null;
};
