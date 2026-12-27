import { EXPRESSION_NODE_KINDS } from './types.js';
export const NODE_FIELDS = {
    literal: new Set(['kind', 'value']),
    path: new Set(['kind', 'path', 'optional']),
    op: new Set(['kind', 'op', 'args']),
    call: new Set(['kind', 'fn', 'args']),
    if: new Set(['kind', 'test', 'then', 'else']),
};
export function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function isExpressionKind(value) {
    return typeof value === 'string' && EXPRESSION_NODE_KINDS.has(value);
}
export function isExpressionNode(value) {
    return isRecord(value) && isExpressionKind(value.kind);
}
export function getUnknownNodeFields(node, kind) {
    const allowed = NODE_FIELDS[kind];
    const unknown = [];
    for (const key of Object.keys(node)) {
        if (!allowed.has(key))
            unknown.push(key);
    }
    return unknown;
}
export function isLiteralPrimitive(value) {
    if (value === null)
        return true;
    if (typeof value === 'string' || typeof value === 'boolean')
        return true;
    return typeof value === 'number' && Number.isFinite(value);
}
export function deepEqual(a, b) {
    if (a === b)
        return true;
    if (typeof a !== typeof b)
        return false;
    if (a === null || b === null)
        return false;
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b))
            return false;
        if (a.length !== b.length)
            return false;
        for (let i = 0; i < a.length; i += 1) {
            if (!deepEqual(a[i], b[i]))
                return false;
        }
        return true;
    }
    if (typeof a === 'object' && typeof b === 'object') {
        const left = a;
        const right = b;
        const leftKeys = Object.keys(left);
        const rightKeys = Object.keys(right);
        if (leftKeys.length !== rightKeys.length)
            return false;
        for (const key of leftKeys) {
            if (!Object.hasOwn(right, key))
                return false;
            if (!deepEqual(left[key], right[key]))
                return false;
        }
        return true;
    }
    return false;
}
