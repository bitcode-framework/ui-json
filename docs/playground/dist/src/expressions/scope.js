export const SCOPE_ROOTS = new Set([
    'values',
    'meta',
    'data',
    'services',
    'permissions',
    'args',
]);
export const SIGIL_ROOTS = new Set([
    '$self',
    '$parent',
    '$root',
]);
export function hasOwn(target, key) {
    return Object.hasOwn(target, key);
}
export function isScopeRoot(value) {
    return SCOPE_ROOTS.has(value);
}
export function isSigilRoot(value) {
    return SIGIL_ROOTS.has(value);
}
export function normalizeScope(scope) {
    const source = scope ?? {};
    const permissions = source.permissions;
    const permissionsView = typeof permissions === 'object' && permissions !== null && !Array.isArray(permissions)
        ? permissions
        : {};
    return {
        values: source.values ?? {},
        meta: source.meta ?? {},
        data: source.data ?? {},
        services: source.services ?? {},
        permissions: permissions,
        permissionsView,
        args: source.args ?? {},
    };
}
export function scopeRootValue(root, scope) {
    switch (root) {
        case 'values':
            return scope.values;
        case 'meta':
            return scope.meta;
        case 'data':
            return scope.data;
        case 'services':
            return scope.services;
        case 'permissions':
            return scope.permissionsView;
        case 'args':
            return scope.args;
    }
}
export function lookupSigil(sigil, scope, nested) {
    if (nested && typeof nested === 'object' && hasOwn(nested, sigil)) {
        const value = nested[sigil];
        if (value !== undefined)
            return { found: true, value };
    }
    if (scope && typeof scope === 'object' && hasOwn(scope, sigil)) {
        const value = scope[sigil];
        if (value !== undefined)
            return { found: true, value };
    }
    return { found: false };
}
