import { isPlainObject } from '../validation/common.ts';

/** Structural clone for JSON-shaped values (spec runtime: no ambient global helpers). */
export function cloneJsonValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneJsonValue(item)) as unknown as T;
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) out[key] = cloneJsonValue(child);
    return out as unknown as T;
  }
  return value;
}

export function isJsonValue(value: unknown): boolean {
  if (value === null) return true;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return true;
  if (kind === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item));
  if (isPlainObject(value)) return Object.values(value).every((item) => isJsonValue(item));
  return false;
}
