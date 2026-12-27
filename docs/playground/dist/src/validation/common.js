export function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function hasOwn(record, key) {
    return Object.hasOwn(record, key);
}
export function diagnosticSource(code) {
    if (code.startsWith('PROFILE_'))
        return 'profile';
    if (code.startsWith('EXPR_'))
        return 'expression';
    if (code.startsWith('LOGIC_'))
        return 'logic';
    if (code.startsWith('STYLE_'))
        return 'style';
    if (code.startsWith('ROUTER_'))
        return 'router';
    if (code.startsWith('VALIDATION_') || code.startsWith('FORM_'))
        return 'form';
    if (code.startsWith('SSR_') ||
        code.startsWith('HYDRATION_') ||
        code === 'UI_SNAPSHOT_TOO_LARGE') {
        return 'ssr';
    }
    if (code.startsWith('CODEC_'))
        return 'codec';
    if (code.startsWith('UI_VERSION_') ||
        code.startsWith('UI_MANIFEST_') ||
        code.startsWith('UI_TYPE_') ||
        code.startsWith('UI_NAMESPACE_') ||
        code.startsWith('UI_COMPONENT_')) {
        return 'manifest';
    }
    if (code === 'UI_I18N_KEY_MISSING')
        return 'runtime';
    return 'language';
}
export function diagnosticSeverity(code) {
    return code === 'UI_I18N_KEY_MISSING' ? 'warning' : 'error';
}
const DEFAULT_MESSAGES = {
    UI_I18N_KEY_MISSING: 'Key is missing from the locale catalog.',
    UI_SCHEMA_INVALID: 'Document structure does not match the schema.',
};
export function makeDiagnostic(code, path, message) {
    const diagnostic = {
        code,
        message: message ?? DEFAULT_MESSAGES[code] ?? `ui-json diagnostic ${code}.`,
        severity: diagnosticSeverity(code),
        source: diagnosticSource(code),
    };
    if (path !== undefined)
        diagnostic.path = path;
    return diagnostic;
}
export function parsePathRoot(path) {
    if (typeof path !== 'string')
        return null;
    const match = /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(path);
    return match ? match[1] : null;
}
export function secondSegment(path) {
    if (typeof path !== 'string')
        return null;
    const match = /^[A-Za-z_$][A-Za-z0-9_$]*\.([A-Za-z_$][A-Za-z0-9_$]*)/.exec(path);
    return match ? match[1] : null;
}
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
export function isForbiddenSegmentName(name) {
    return FORBIDDEN_SEGMENTS.has(name);
}
export function hasForbiddenSegment(path) {
    return path.split(/[.[\]]+/).some((segment) => FORBIDDEN_SEGMENTS.has(segment));
}
export function isWrapper(value) {
    return (isPlainObject(value) &&
        (Object.hasOwn(value, '$expr') || Object.hasOwn(value, '$bind') || Object.hasOwn(value, '$literal')));
}
export function isPlainLiteralObject(value) {
    return isPlainObject(value) && !isWrapper(value);
}
export function sortedUnique(items) {
    return [...new Set(items)].sort();
}
