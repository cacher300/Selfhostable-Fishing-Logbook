import type { Logbook, Settings } from "../types";

export type LogbookFieldScope = "trip" | "setup" | "fish";
export type CustomField = { scope: LogbookFieldScope; label: string; kind: "text" | "number" | "choice"; choices?: string[]; archived?: boolean };
export type CustomFieldValues = Record<string, { label: string; value: string }>;
export type CustomFieldRecord = { customFieldValues?: CustomFieldValues };
export type RiggingOption = { label?: string; hidden?: boolean; detailFields?: Record<string, { label?: string; placeholder?: string }> };
export function logbookFieldVisible(settings: Settings, scope: LogbookFieldScope, field: string): boolean;
export function customFieldRows(settings: Settings, record: CustomFieldRecord): [string, string][];
export function editCustomFieldValue(record: CustomFieldRecord, id: string, label: string, value: string): CustomFieldValues;
export function customFieldChoices(field: CustomField, value?: string): string[];
export function defineCustomField(previous: CustomField | undefined, draft: Omit<CustomField, "choices"> & { choices: string }): CustomField;
export function riggingLabel(settings: Settings, value: string): string;
export function riggingVisible(settings: Settings, value: string): boolean;
export function riggingNames(logbook: Logbook): string[];
export function editRiggingOption(logbook: Logbook, original: string, name: string, detailFields?: { key: string; label: string; placeholder: string }[]): void;
export function setRiggingHidden(settings: Settings, name: string, hidden: boolean): void;
