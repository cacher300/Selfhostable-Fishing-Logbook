export function isBaitLureType(type: unknown): boolean;
export function isRoeBag(type: unknown): boolean;
export function lureTypeChoices(types: readonly string[], savedType?: string): string[];
export function lureNameWithBaitType(lure?: { name?: string; type?: string; color?: unknown; roeBagStyle?: unknown; roeBagSize?: unknown } | null): string;
export function baitLureRecord<T extends object>(draft: { id: string; name?: string; type?: string; color?: unknown; roeBagStyle?: unknown; roeBagSize?: unknown }, existing?: T | null): Partial<T> & { id: string; type?: string; name: string; color?: string; roeBagStyle?: string; roeBagSize?: string };
