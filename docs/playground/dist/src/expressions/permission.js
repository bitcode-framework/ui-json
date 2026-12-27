import { hasOwn } from './scope.js';
const GATED_ALLOWLIST_KEY = {
    values: 'allowedValueFields',
    data: 'allowedDataKeys',
    services: 'allowedServices',
};
const GATED_NAMESPACES = new Set(['values', 'data', 'services']);
const ALLOWLIST_KEYS = [
    'allowedValueFields',
    'allowedDataKeys',
    'allowedServices',
];
function isGatedNamespace(root) {
    return GATED_NAMESPACES.has(root);
}
export function denyReasonForRoot(root) {
    return root === 'services' ? 'unauthorized-service' : 'unauthorized-field';
}
function readAllowlist(snapshot, key) {
    return hasOwn(snapshot, key) ? snapshot[key] : undefined;
}
function allowlistMember(allowlist, segment) {
    if (Array.isArray(allowlist)) {
        for (const entry of allowlist) {
            if (entry === segment)
                return true;
        }
        return false;
    }
    if (typeof allowlist === 'object' && allowlist !== null) {
        const maybeSet = allowlist;
        if (typeof maybeSet.has === 'function') {
            return Boolean(maybeSet.has.call(allowlist, segment));
        }
    }
    return false;
}
function isActiveSnapshot(snapshot) {
    if (snapshot === null || snapshot === undefined)
        return false;
    if (typeof snapshot !== 'object' || Array.isArray(snapshot))
        return false;
    return readAllowlist(snapshot, 'superuser') !== true;
}
function snapshotHasAllowlist(snapshot, key) {
    return readAllowlist(snapshot, key) !== undefined;
}
function anyAllowlistDefined(snapshot) {
    for (const key of ALLOWLIST_KEYS) {
        if (snapshotHasAllowlist(snapshot, key))
            return true;
    }
    return false;
}
export function authorizePathAccess(root, firstAccessor, snapshot) {
    if (!isGatedNamespace(root))
        return { allowed: true };
    if (!isActiveSnapshot(snapshot))
        return { allowed: true };
    const reason = denyReasonForRoot(root);
    if (firstAccessor === undefined || firstAccessor.kind !== 'property') {
        return { allowed: false, reason };
    }
    const allowlistKey = GATED_ALLOWLIST_KEY[root];
    const allowlist = readAllowlist(snapshot, allowlistKey);
    if (allowlist === undefined) {
        if (anyAllowlistDefined(snapshot))
            return { allowed: false, reason };
        return { allowed: true };
    }
    return allowlistMember(allowlist, firstAccessor.name)
        ? { allowed: true }
        : { allowed: false, reason };
}
function defineOwn(target, key, value) {
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
    });
}
function filterRecord(record, allowlist) {
    if (allowlist === undefined)
        return {};
    const out = {};
    const source = record ?? {};
    for (const key of Object.keys(source)) {
        if (allowlistMember(allowlist, key))
            defineOwn(out, key, source[key]);
    }
    return out;
}
export function buildPermissionFilteredScope(scope) {
    const snapshot = scope.permissions;
    const copy = { ...scope };
    if (!isActiveSnapshot(snapshot))
        return copy;
    return {
        ...copy,
        values: filterRecord(scope.values, readAllowlist(snapshot, 'allowedValueFields')),
        data: filterRecord(scope.data, readAllowlist(snapshot, 'allowedDataKeys')),
        services: filterRecord(scope.services, readAllowlist(snapshot, 'allowedServices')),
    };
}
