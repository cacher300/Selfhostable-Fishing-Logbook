export const RIGGING_FIELD_KEYS: readonly ["riggingWeight", "jigheadColor", "riggingHookSize", "riggingLeaderLength", "riggingDropLength"];
export type RiggingFieldKey = typeof RIGGING_FIELD_KEYS[number];
export type RiggingRecord = Partial<Record<RiggingFieldKey | "rigging" | "riggingDetails", string>>;
export type RiggingFieldSettings = { riggingOptions?: Record<string, { detailFields?: Record<string, { label?: string; placeholder?: string }> }> };

export function riggingFields(rigging: unknown, settings?: RiggingFieldSettings): { key: RiggingFieldKey; label: string; placeholder: string }[];
export function normalizeRiggingFields(record: RiggingRecord, enabled?: boolean): Partial<Record<RiggingFieldKey, string>>;
export function riggingSelectionPatch(rigging: string, record: RiggingRecord): RiggingRecord;
export function riggingSnapshot(record?: RiggingRecord): RiggingRecord;
export function resolveRigging(record: RiggingRecord, setup?: RiggingRecord): RiggingRecord;
export function riggingRows(record: RiggingRecord, settings?: RiggingFieldSettings): [string, string][];
