import { isPlainObject } from '../validation/common.js';
/** Structural clone for JSON-shaped values (spec runtime: no ambient global helpers). */
export function cloneJsonValue(value) {
    if (Array.isArray(value))
        return value.map((item) => cloneJsonValue(item));
    if (isPlainObject(value)) {
        const out = {};
        for (const [key, child] of Object.entries(value))
            out[key] = cloneJsonValue(child);
        return out;
    }
    return value;
}
export function isJsonValue(value) {
    if (value === null)
        return true;
    const kind = typeof value;
    if (kind === 'string' || kind === 'boolean')
        return true;
    if (kind === 'number')
        return Number.isFinite(value);
    if (Array.isArray(value))
        return value.every((item) => isJsonValue(item));
    if (isPlainObject(value))
        return Object.values(value).every((item) => isJsonValue(item));
    return false;
}
