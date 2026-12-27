import { exprError } from '../errors.js';
const PROPERTY_RE = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;
const FORBIDDEN_SEGMENTS = new Set([
    '__proto__',
    'constructor',
    'prototype',
]);
function pathError(message) {
    throw exprError('EXPR_OBJECT_PATH_INVALID', `object.get: ${message}`);
}
function checkProperty(name) {
    if (!PROPERTY_RE.test(name))
        pathError(`invalid property segment '${name}'`);
    checkForbiddenKey(name);
}
function checkForbiddenKey(name) {
    if (FORBIDDEN_SEGMENTS.has(name))
        pathError(`forbidden property segment '${name}'`);
}
function parseQuotedKey(raw, start) {
    const quote = raw[start];
    if (quote !== '"' && quote !== "'")
        pathError('expected quoted key');
    let i = start + 1;
    let key = '';
    while (i < raw.length) {
        const ch = raw[i];
        if (ch === quote)
            return { key, end: i + 1 };
        if (ch === '\\') {
            const next = raw[i + 1];
            if (next === undefined)
                pathError('unterminated quoted key');
            if (next === quote || next === '\\' || next === '/') {
                key += next;
                i += 2;
                continue;
            }
            pathError(`unsupported escape '\\${next}' in quoted key`);
        }
        key += ch;
        i += 1;
    }
    return pathError('unterminated quoted key');
}
export function parseObjectPath(raw) {
    if (raw.length === 0)
        pathError('path must not be empty');
    const segments = [];
    let i = 0;
    if (raw[0] === '$') {
        i = 1;
    }
    else if (raw[0] !== '[') {
        if (raw[0] === undefined || !/^[A-Za-z_$]/.test(raw[0])) {
            pathError('path must start with an optional $, a property name or a bracket segment');
        }
        const start = i;
        while (i < raw.length && raw[i] !== '.' && raw[i] !== '[')
            i += 1;
        const name = raw.slice(start, i);
        checkProperty(name);
        segments.push({ kind: 'property', name });
    }
    while (i < raw.length) {
        const ch = raw[i];
        if (ch === '.') {
            i += 1;
            if (i >= raw.length || raw[i] === '.')
                pathError('empty or recursive descent segment');
            const start = i;
            while (i < raw.length && raw[i] !== '.' && raw[i] !== '[')
                i += 1;
            const name = raw.slice(start, i);
            if (name.length === 0)
                pathError('empty property segment');
            checkProperty(name);
            segments.push({ kind: 'property', name });
            continue;
        }
        if (ch === '[') {
            i += 1;
            if (i >= raw.length)
                pathError('unterminated bracket');
            if (raw[i] === '"' || raw[i] === "'") {
                const parsed = parseQuotedKey(raw, i);
                i = parsed.end;
                if (raw[i] !== ']')
                    pathError('expected ] after quoted key');
                i += 1;
                checkForbiddenKey(parsed.key);
                segments.push({ kind: 'property', name: parsed.key });
                continue;
            }
            const start = i;
            while (i < raw.length && raw[i] !== ']')
                i += 1;
            if (i >= raw.length)
                pathError('unterminated bracket');
            const inner = raw.slice(start, i);
            if (!/^[0-9]+$/.test(inner))
                pathError(`invalid bracket segment '[${inner}]'`);
            const index = Number(inner);
            if (!Number.isSafeInteger(index))
                pathError(`index '${inner}' exceeds the safe integer range`);
            i += 1;
            segments.push({ kind: 'index', index });
            continue;
        }
        pathError(`unexpected character '${ch}'`);
    }
    return segments;
}
function isObjectValue(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function runObjectGet(args) {
    if (args.length < 2 || args.length > 3) {
        throw exprError('EXPR_CALL_ARG_TYPE', `object.get: expected 2..3 argument(s), got ${String(args.length)}.`);
    }
    const path = args[1];
    if (typeof path !== 'string') {
        throw exprError('EXPR_CALL_ARG_TYPE', 'object.get: path must be a string.');
    }
    const segments = parseObjectPath(path);
    const fallback = args.length === 3 ? args[2] : null;
    if (segments.length === 0) {
        const root = args[0];
        return isObjectValue(root) || Array.isArray(root) ? root : fallback;
    }
    let current = args[0];
    for (const segment of segments) {
        if (segment.kind === 'property') {
            if (!isObjectValue(current))
                return fallback;
            if (!Object.hasOwn(current, segment.name))
                return fallback;
            current = current[segment.name];
            continue;
        }
        if (!Array.isArray(current) || segment.index >= current.length)
            return fallback;
        if (!Object.hasOwn(current, String(segment.index)))
            return fallback;
        current = current[segment.index];
    }
    return current === undefined ? fallback : current;
}
