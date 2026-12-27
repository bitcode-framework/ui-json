export const SAFE_FN_NAME_RE = /^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)*$/;
export const FORBIDDEN_FUNCTION_NAMES = new Set([
    'eval',
    'Function',
    'setTimeout',
    'setInterval',
    'setImmediate',
    'require',
    'process',
    'globalThis',
    'window',
    'document',
    'fetch',
    'constructor',
    '__proto__',
    'prototype',
    'reflect',
]);
export function isForbiddenFunctionName(name) {
    if (FORBIDDEN_FUNCTION_NAMES.has(name))
        return true;
    const dot = name.indexOf('.');
    const head = dot === -1 ? name : name.slice(0, dot);
    return FORBIDDEN_FUNCTION_NAMES.has(head);
}
export function levenshtein(a, b) {
    const rows = a.length;
    const cols = b.length;
    if (rows === 0)
        return cols;
    if (cols === 0)
        return rows;
    let previous = [];
    for (let j = 0; j <= cols; j += 1)
        previous.push(j);
    for (let i = 1; i <= rows; i += 1) {
        const current = [i];
        for (let j = 1; j <= cols; j += 1) {
            const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
            const left = (current[j - 1] ?? 0) + 1;
            const up = (previous[j] ?? 0) + 1;
            const diagonal = (previous[j - 1] ?? 0) + cost;
            current.push(Math.min(left, up, diagonal));
        }
        previous = current;
    }
    return previous[cols] ?? 0;
}
export function suggestFunctionNames(name, candidates) {
    const threshold = Math.max(2, Math.floor(name.length / 3));
    const scored = [];
    const seen = new Set();
    for (const candidate of candidates) {
        if (candidate === name || seen.has(candidate))
            continue;
        seen.add(candidate);
        const distance = levenshtein(name, candidate);
        if (distance <= threshold)
            scored.push({ name: candidate, distance });
    }
    scored.sort((left, right) => {
        if (left.distance !== right.distance)
            return left.distance - right.distance;
        return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
    });
    return scored.slice(0, 3).map((entry) => entry.name);
}
