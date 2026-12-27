export const PATH_ROOTS = new Set([
    'values',
    'meta',
    'data',
    'services',
    'permissions',
    'args',
    '$self',
    '$parent',
    '$root',
]);
export const INDEX_SIGILS = new Set([
    '$index',
    '$self',
    '$parent',
    '$root',
]);
export const FORBIDDEN_SEGMENTS = new Set([
    '__proto__',
    'constructor',
    'prototype',
]);
const PROPERTY_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
function fail(message, position) {
    return { ok: false, message, position };
}
export function parsePath(path) {
    if (typeof path !== 'string')
        return fail('Path must be a string.', 0);
    if (path.length === 0)
        return fail('Path must not be empty.', 0);
    let cursor = 0;
    while (cursor < path.length && path[cursor] !== '.' && path[cursor] !== '[') {
        cursor += 1;
    }
    const rootText = path.slice(0, cursor);
    if (rootText === '$index') {
        return fail("'$index' is not a valid path root; use it as an index accessor.", 0);
    }
    if (!PATH_ROOTS.has(rootText)) {
        return fail(`Unknown path root '${rootText}'.`, 0);
    }
    const accessors = [];
    while (cursor < path.length) {
        const ch = path[cursor];
        if (ch === '.') {
            const start = cursor + 1;
            let end = start;
            while (end < path.length && path[end] !== '.' && path[end] !== '[')
                end += 1;
            const name = path.slice(start, end);
            if (name.length === 0)
                return fail('Empty property segment.', start);
            if (!PROPERTY_NAME_RE.test(name)) {
                return fail(`Invalid property segment '${name}'.`, start);
            }
            if (FORBIDDEN_SEGMENTS.has(name)) {
                return fail(`Forbidden property segment '${name}'.`, start);
            }
            accessors.push({ kind: 'property', name });
            cursor = end;
        }
        else if (ch === '[') {
            const close = path.indexOf(']', cursor + 1);
            if (close === -1)
                return fail('Unterminated index accessor.', cursor);
            const inner = path.slice(cursor + 1, close);
            if (inner.length === 0)
                return fail('Empty index accessor.', cursor + 1);
            if (INDEX_SIGILS.has(inner)) {
                accessors.push({ kind: 'index', value: inner });
            }
            else if (/^[0-9]+$/.test(inner)) {
                const value = Number(inner);
                if (!Number.isSafeInteger(value) || value < 0) {
                    return fail(`Invalid index '${inner}'; must be a non-negative safe integer.`, cursor + 1);
                }
                accessors.push({ kind: 'index', value });
            }
            else {
                return fail(`Invalid index '${inner}'.`, cursor + 1);
            }
            cursor = close + 1;
        }
        else {
            return fail(`Unexpected character '${ch}'.`, cursor);
        }
    }
    return { ok: true, parsed: { root: rootText, accessors } };
}
export function isValidPath(path) {
    return parsePath(path).ok;
}
export function canonicalPath(parsed) {
    let out = parsed.root;
    for (const accessor of parsed.accessors) {
        if (accessor.kind === 'property')
            out += `.${accessor.name}`;
        else
            out += `[${String(accessor.value)}]`;
    }
    return out;
}
