export const SUITE_NAMES = [
    'expressions',
    'logic',
    'document',
    'render-plan',
    'profiles',
    'actions',
    'ssr',
    'text-expressions',
    'router',
    'styles',
    'data-sources',
    'components',
    'codec',
];
export const CONFORMANCE_SUITES = new Set(SUITE_NAMES);
const CATEGORIES = new Set([
    'comparison',
    'path',
    'null',
    'aggregation',
    'string-list',
    'date',
    'function',
    'error',
    'permission',
]);
const PROFILE_IDS = new Set([
    'web',
    'web-ssr',
    'flutter',
    'react-native',
    'email',
    'print',
]);
const FIXTURE_PATH_RE = /^[a-z0-9][a-z0-9/_.-]*\.json$/;
const CASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const FIXTURE_NAME_RE = /^[a-z][a-zA-Z0-9_-]*$/;
const CODE_RE = /^[A-Z][A-Z0-9_]+$/;
const FORBIDDEN_EXPORTS = new Set([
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
const EXPECT_KINDS = new Set([
    'value',
    'error',
    'denied',
    'valid',
    'diagnostic',
    'plan',
    'canonical',
    'ssr',
    'actions',
    'route',
    'style',
    'trace',
    'resolved',
    'decoded',
    'encoded',
]);
const SUITE_EXPECT_KINDS = {
    expressions: new Set(['value', 'error', 'denied']),
    logic: new Set(['value', 'error', 'denied']),
    document: new Set(['valid', 'diagnostic']),
    'render-plan': new Set(['plan', 'diagnostic']),
    profiles: new Set(['valid', 'diagnostic']),
    actions: new Set(['actions', 'diagnostic']),
    ssr: new Set(['ssr', 'diagnostic']),
    'text-expressions': new Set(['canonical', 'error']),
    router: new Set(['route', 'ssr', 'diagnostic']),
    styles: new Set(['style', 'diagnostic']),
    'data-sources': new Set(['trace', 'diagnostic']),
    components: new Set(['valid', 'diagnostic', 'resolved']),
    codec: new Set(['decoded', 'encoded', 'diagnostic']),
};
const DENIED_REASONS = new Set([
    'unauthorized-field',
    'unauthorized-service',
]);
export const LEGACY_IGNORE_SENTINEL = '__IGNORE__';
export const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ISO_INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/;
function daysInMonth(year, month) {
    if (month === 2) {
        const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
        return leap ? 29 : 28;
    }
    const lengths = [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return lengths[month - 1] ?? 0;
}
export function isIsoInstant(value) {
    if (typeof value !== 'string')
        return false;
    const match = ISO_INSTANT_RE.exec(value);
    if (match === null)
        return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    if (month < 1 || month > 12)
        return false;
    if (day < 1 || day > daysInMonth(year, month))
        return false;
    if (hour > 23 || minute > 59 || second > 59)
        return false;
    const zone = match[8];
    if (zone !== undefined && zone !== 'Z') {
        const digits = zone.slice(1).replace(':', '');
        const offsetHours = Number(digits.slice(0, 2));
        const offsetMinutes = Number(digits.slice(2, 4));
        if (offsetHours > 23 || offsetMinutes > 59)
            return false;
    }
    return Number.isFinite(Date.parse(value));
}
export function isPlainRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function hasOwn(record, key) {
    return Object.hasOwn(record, key);
}
function checkClosed(record, allowed, label, errors) {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key))
            errors.push(`${label}: unknown field '${key}'`);
    }
}
function isJsonValue(value, seen = new Set()) {
    if (value === null)
        return true;
    if (typeof value === 'string' || typeof value === 'boolean')
        return true;
    if (typeof value === 'number')
        return Number.isFinite(value);
    if (Array.isArray(value)) {
        if (seen.has(value))
            return false;
        seen.add(value);
        const ok = value.every((item) => isJsonValue(item, seen));
        seen.delete(value);
        return ok;
    }
    if (isPlainRecord(value)) {
        if (seen.has(value))
            return false;
        seen.add(value);
        const ok = Object.values(value).every((item) => isJsonValue(item, seen));
        seen.delete(value);
        return ok;
    }
    return false;
}
function validateRegex(pattern, label, errors) {
    if (typeof pattern !== 'string' || pattern.length === 0) {
        errors.push(`${label}: pathPattern must be a non-empty string`);
        return;
    }
    try {
        new RegExp(pattern);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${label}: pathPattern is not a valid regex: ${message}`);
    }
}
export function validateManifest(manifest) {
    const errors = [];
    if (!isPlainRecord(manifest)) {
        return ['manifest: must be a JSON object'];
    }
    checkClosed(manifest, ['specVersion', 'name', 'description', 'suites'], 'manifest', errors);
    if (manifest.specVersion !== 'v1') {
        errors.push("manifest: specVersion must be 'v1'");
    }
    if (typeof manifest.name !== 'string' || !IDENTIFIER_RE.test(manifest.name)) {
        errors.push('manifest: name must match ^[a-zA-Z_][a-zA-Z0-9_]*$');
    }
    if (hasOwn(manifest, 'description') && typeof manifest.description !== 'string') {
        errors.push('manifest: description must be a string');
    }
    if (!Array.isArray(manifest.suites) || manifest.suites.length === 0) {
        errors.push('manifest: suites must be a non-empty array');
        return errors;
    }
    const seenSuites = new Set();
    for (let i = 0; i < manifest.suites.length; i += 1) {
        const entry = manifest.suites[i];
        const label = `manifest.suites[${i}]`;
        if (!isPlainRecord(entry)) {
            errors.push(`${label}: must be an object`);
            continue;
        }
        checkClosed(entry, ['suite', 'fixtures'], label, errors);
        if (typeof entry.suite !== 'string' || !CONFORMANCE_SUITES.has(entry.suite)) {
            errors.push(`${label}: unknown suite '${String(entry.suite)}'`);
        }
        else if (seenSuites.has(entry.suite)) {
            errors.push(`${label}: duplicate suite '${entry.suite}'`);
        }
        else {
            seenSuites.add(entry.suite);
        }
        if (!Array.isArray(entry.fixtures) || entry.fixtures.length === 0) {
            errors.push(`${label}: fixtures must be a non-empty array`);
            continue;
        }
        const seenFixtures = new Set();
        for (let j = 0; j < entry.fixtures.length; j += 1) {
            const fixturePath = entry.fixtures[j];
            const fixtureLabel = `${label}.fixtures[${j}]`;
            if (typeof fixturePath !== 'string' || !FIXTURE_PATH_RE.test(fixturePath)) {
                errors.push(`${fixtureLabel}: fixture path must match ^[a-z0-9][a-z0-9/_.-]*\\.json$`);
            }
            else if (seenFixtures.has(fixturePath)) {
                errors.push(`${fixtureLabel}: duplicate fixture '${fixturePath}'`);
            }
            else {
                seenFixtures.add(fixturePath);
            }
        }
    }
    return errors;
}
export function validateFixtureWrapper(relPath, fixture, manifestSuite, ajvValidator) {
    const errors = [];
    const label = relPath;
    const hookErrors = ajvValidator?.(relPath, fixture);
    if (hookErrors !== undefined && hookErrors !== null) {
        for (const message of hookErrors)
            errors.push(`${label}: schema: ${message}`);
    }
    if (!isPlainRecord(fixture)) {
        errors.push(`${label}: fixture must be a JSON object`);
        return errors;
    }
    checkClosed(fixture, ['specVersion', 'name', 'description', 'suite', 'category', 'cases'], label, errors);
    const hasSpecVersion = hasOwn(fixture, 'specVersion');
    if (hasSpecVersion && fixture.specVersion !== 'v1') {
        errors.push(`${label}: specVersion must be 'v1' when present`);
    }
    if (typeof fixture.name !== 'string' || !FIXTURE_NAME_RE.test(fixture.name)) {
        errors.push(`${label}: name must match ^[a-z][a-zA-Z0-9_-]*$`);
    }
    if (hasOwn(fixture, 'description') && typeof fixture.description !== 'string') {
        errors.push(`${label}: description must be a string`);
    }
    const hasSuite = hasOwn(fixture, 'suite');
    if (hasSpecVersion && !hasSuite) {
        errors.push(`${label}: specVersion requires suite`);
    }
    let effectiveSuite = manifestSuite;
    if (hasSuite) {
        if (typeof fixture.suite !== 'string' || !CONFORMANCE_SUITES.has(fixture.suite)) {
            errors.push(`${label}: unknown suite '${String(fixture.suite)}'`);
            effectiveSuite = manifestSuite;
        }
        else {
            effectiveSuite = fixture.suite;
            if (fixture.suite !== manifestSuite) {
                errors.push(`${label}: fixture suite '${fixture.suite}' does not match manifest suite '${manifestSuite}'`);
            }
        }
    }
    else if (manifestSuite !== 'expressions') {
        errors.push(`${label}: fixture omits suite (implicitly 'expressions') but manifest suite is '${manifestSuite}'`);
    }
    if (hasOwn(fixture, 'category')) {
        if (typeof fixture.category !== 'string' || !CATEGORIES.has(fixture.category)) {
            errors.push(`${label}: unknown category '${String(fixture.category)}'`);
        }
    }
    if (!Array.isArray(fixture.cases) || fixture.cases.length === 0) {
        errors.push(`${label}: cases must be a non-empty array`);
        return errors;
    }
    const legacy = !hasSpecVersion;
    const seenIds = new Set();
    for (let i = 0; i < fixture.cases.length; i += 1) {
        const caseValue = fixture.cases[i];
        const caseLabel = `${label}: cases[${i}]`;
        if (!isPlainRecord(caseValue)) {
            errors.push(`${caseLabel}: must be an object`);
            continue;
        }
        const id = caseValue.id;
        if (typeof id !== 'string' || !CASE_ID_RE.test(id)) {
            errors.push(`${caseLabel}: id must match ^[A-Za-z0-9][A-Za-z0-9_-]*$`);
        }
        else if (seenIds.has(id)) {
            errors.push(`${caseLabel}: duplicate case id '${id}'`);
        }
        else {
            seenIds.add(id);
        }
        const caseName = typeof id === 'string' ? `${label} [${id}]` : caseLabel;
        validateCaseForSuite(caseValue, effectiveSuite, caseName, legacy, errors);
    }
    return errors;
}
function validateCommonCaseFields(caseValue, label, errors) {
    if (hasOwn(caseValue, 'description') && typeof caseValue.description !== 'string') {
        errors.push(`${label}: description must be a string`);
    }
    if (hasOwn(caseValue, 'notes') && typeof caseValue.notes !== 'string') {
        errors.push(`${label}: notes must be a string`);
    }
    if (!hasOwn(caseValue, 'expect')) {
        errors.push(`${label}: missing expect`);
    }
    else {
        validateExpect(caseValue.expect, `${label}.expect`, errors);
    }
}
function validateCaseForSuite(caseValue, suite, label, legacy, errors) {
    switch (suite) {
        case 'expressions':
            validateExpressionCase(caseValue, label, legacy, errors);
            break;
        case 'logic':
            validateLogicCase(caseValue, label, errors);
            break;
        case 'document':
            validateDocumentCase(caseValue, label, errors);
            break;
        case 'render-plan':
            validateRenderPlanCase(caseValue, label, errors);
            break;
        case 'profiles':
            validateProfileCase(caseValue, label, errors);
            break;
        case 'actions':
            validateActionCase(caseValue, label, errors);
            break;
        case 'ssr':
            validateSsrCase(caseValue, label, errors);
            break;
        case 'text-expressions':
            validateTextExpressionCase(caseValue, label, errors);
            break;
        case 'router':
            validateRouterCase(caseValue, label, errors);
            break;
        case 'styles':
            validateStyleCase(caseValue, label, errors);
            break;
        case 'data-sources':
            validateDataSourceCase(caseValue, label, errors);
            break;
        case 'components':
            validateComponentCase(caseValue, label, errors);
            break;
        case 'codec':
            validateCodecCase(caseValue, label, errors);
            break;
        default:
            validateReservedSuiteCase(caseValue, label, errors);
            break;
    }
    validateSuiteExpectKind(caseValue, suite, label, errors);
}
function validateSuiteExpectKind(caseValue, suite, label, errors) {
    const allowed = SUITE_EXPECT_KINDS[suite];
    if (allowed === undefined)
        return;
    const expectValue = caseValue.expect;
    if (!isPlainRecord(expectValue))
        return;
    const kind = expectValue.kind;
    if (typeof kind !== 'string' || !EXPECT_KINDS.has(kind))
        return;
    if (!allowed.has(kind)) {
        errors.push(`${label}.expect: kind '${kind}' is not allowed for suite '${suite}' (allowed: ${[...allowed].join(', ')})`);
    }
}
function validateExpressionCase(caseValue, label, legacy, errors) {
    checkClosed(caseValue, ['id', 'description', 'notes', 'expr', 'scope', 'permissions', 'expect'], label, errors);
    if (!isPlainRecord(caseValue.expr) || Object.keys(caseValue.expr).length === 0) {
        errors.push(`${label}: expr must be a non-empty object`);
    }
    if (!hasOwn(caseValue, 'scope')) {
        errors.push(`${label}: missing scope`);
    }
    else {
        validateScope(caseValue.scope, `${label}.scope`, errors);
    }
    if (hasOwn(caseValue, 'permissions')) {
        validatePermissionSnapshot(caseValue.permissions, `${label}.permissions`, errors);
    }
    validateCommonCaseFields(caseValue, label, errors);
    const expectValue = caseValue.expect;
    if (isPlainRecord(expectValue) &&
        expectValue.kind === 'value' &&
        expectValue.value === LEGACY_IGNORE_SENTINEL &&
        !legacy) {
        errors.push(`${label}: '${LEGACY_IGNORE_SENTINEL}' is a legacy-only sentinel and is forbidden in v1 fixtures`);
    }
}
function validateLogicCase(caseValue, label, errors) {
    checkClosed(caseValue, [
        'id',
        'description',
        'notes',
        'target',
        'modules',
        'export',
        'args',
        'scope',
        'uses',
        'callActions',
        'expect',
    ], label, errors);
    if (typeof caseValue.target !== 'string' || !FIXTURE_PATH_RE.test(caseValue.target)) {
        errors.push(`${label}: target must be a fixture path`);
    }
    if (!isPlainRecord(caseValue.modules) || Object.keys(caseValue.modules).length === 0) {
        errors.push(`${label}: modules must be a non-empty object`);
    }
    else {
        for (const [key, value] of Object.entries(caseValue.modules)) {
            if (!isPlainRecord(value))
                errors.push(`${label}: modules['${key}'] must be an object`);
        }
    }
    if (typeof caseValue.export !== 'string' ||
        !IDENTIFIER_RE.test(caseValue.export) ||
        FORBIDDEN_EXPORTS.has(caseValue.export)) {
        errors.push(`${label}: export must be a safe identifier`);
    }
    if (hasOwn(caseValue, 'args')) {
        if (!Array.isArray(caseValue.args) || !isJsonValue(caseValue.args)) {
            errors.push(`${label}: args must be an array of JSON values`);
        }
    }
    if (hasOwn(caseValue, 'scope'))
        validateScope(caseValue.scope, `${label}.scope`, errors);
    if (hasOwn(caseValue, 'uses')) {
        if (!isPlainRecord(caseValue.uses) || Object.keys(caseValue.uses).length === 0) {
            errors.push(`${label}.uses: must be a non-empty object`);
        }
        else {
            for (const [alias, pin] of Object.entries(caseValue.uses)) {
                const pinLabel = `${label}.uses['${alias}']`;
                if (!isPlainRecord(pin)) {
                    errors.push(`${pinLabel}: must be an object`);
                    continue;
                }
                checkClosed(pin, ['path', 'version', 'sha256'], pinLabel, errors);
                if (typeof pin.path !== 'string' || pin.path.length === 0) {
                    errors.push(`${pinLabel}.path: must be a non-empty string`);
                }
                if (hasOwn(pin, 'version') && (typeof pin.version !== 'string' || pin.version.length === 0)) {
                    errors.push(`${pinLabel}.version: must be a non-empty string`);
                }
                if (hasOwn(pin, 'sha256') &&
                    (typeof pin.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(pin.sha256))) {
                    errors.push(`${pinLabel}.sha256: must be 64 lowercase hex characters`);
                }
            }
        }
    }
    if (hasOwn(caseValue, 'callActions')) {
        if (!isPlainRecord(caseValue.callActions) || Object.keys(caseValue.callActions).length === 0) {
            errors.push(`${label}.callActions: must be a non-empty object`);
        }
        else {
            for (const [key, result] of Object.entries(caseValue.callActions)) {
                if (!isPlainRecord(result)) {
                    errors.push(`${label}.callActions['${key}']: must be an object`);
                }
            }
        }
    }
    validateCommonCaseFields(caseValue, label, errors);
}
function validateDocumentCase(caseValue, label, errors) {
    checkClosed(caseValue, ['id', 'description', 'notes', 'document', 'manifest', 'manifests', 'profile', 'expect'], label, errors);
    if (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0) {
        errors.push(`${label}: document must be a non-empty object`);
    }
    if (hasOwn(caseValue, 'manifest') && (!isPlainRecord(caseValue.manifest) || Object.keys(caseValue.manifest).length === 0)) {
        errors.push(`${label}: manifest must be a non-empty object`);
    }
    if (hasOwn(caseValue, 'manifests')) {
        if (!isPlainRecord(caseValue.manifests) || Object.keys(caseValue.manifests).length === 0) {
            errors.push(`${label}: manifests must be a non-empty object`);
        }
    }
    if (hasOwn(caseValue, 'profile'))
        validateProfileRef(caseValue.profile, `${label}.profile`, errors);
    validateCommonCaseFields(caseValue, label, errors);
}
function validateProfileRef(value, label, errors) {
    if (typeof value === 'string') {
        if (!PROFILE_IDS.has(value)) {
            errors.push(`${label}: profile must be one of web, web-ssr, flutter, react-native, email, print`);
        }
        return;
    }
    if (!isPlainRecord(value) || Object.keys(value).length === 0) {
        errors.push(`${label}: must be a profile id or non-empty capability manifest object`);
    }
}
function validateRenderPlanCase(caseValue, label, errors) {
    checkClosed(caseValue, ['id', 'description', 'notes', 'document', 'profile', 'scope', 'expect'], label, errors);
    if (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0) {
        errors.push(`${label}: document must be a non-empty object`);
    }
    if (typeof caseValue.profile !== 'string' || !PROFILE_IDS.has(caseValue.profile)) {
        errors.push(`${label}: profile must be one of web, web-ssr, flutter, react-native, email, print`);
    }
    if (hasOwn(caseValue, 'scope'))
        validateScope(caseValue.scope, `${label}.scope`, errors);
    validateCommonCaseFields(caseValue, label, errors);
}
function validateProfileCase(caseValue, label, errors) {
    checkClosed(caseValue, ['id', 'description', 'notes', 'manifest', 'document', 'router', 'expect'], label, errors);
    if (!isPlainRecord(caseValue.manifest) || Object.keys(caseValue.manifest).length === 0) {
        errors.push(`${label}: manifest must be a non-empty object`);
    }
    const hasDocument = hasOwn(caseValue, 'document');
    const hasRouter = hasOwn(caseValue, 'router');
    if (hasDocument === hasRouter) {
        errors.push(`${label}: exactly one of document or router is required`);
    }
    if (hasDocument && (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0)) {
        errors.push(`${label}: document must be a non-empty object`);
    }
    if (hasRouter && (!isPlainRecord(caseValue.router) || Object.keys(caseValue.router).length === 0)) {
        errors.push(`${label}: router must be a non-empty object`);
    }
    validateCommonCaseFields(caseValue, label, errors);
}
function validateActionCase(caseValue, label, errors) {
    checkClosed(caseValue, [
        'id',
        'description',
        'notes',
        'document',
        'profile',
        'scope',
        'trigger',
        'action',
        'steps',
        'expect',
    ], label, errors);
    if (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0) {
        errors.push(`${label}: document must be a non-empty object`);
    }
    if (hasOwn(caseValue, 'profile'))
        validateProfileRef(caseValue.profile, `${label}.profile`, errors);
    if (!hasOwn(caseValue, 'scope')) {
        errors.push(`${label}: missing scope`);
    }
    else {
        validateScope(caseValue.scope, `${label}.scope`, errors);
    }
    if (hasOwn(caseValue, 'trigger') && (typeof caseValue.trigger !== 'string' || caseValue.trigger.length === 0)) {
        errors.push(`${label}: trigger must be a non-empty string`);
    }
    if (hasOwn(caseValue, 'action') && (!isPlainRecord(caseValue.action) || Object.keys(caseValue.action).length === 0)) {
        errors.push(`${label}: action must be a non-empty object`);
    }
    if (hasOwn(caseValue, 'steps')) {
        if (!Array.isArray(caseValue.steps) || caseValue.steps.length === 0) {
            errors.push(`${label}: steps must be a non-empty array`);
        }
        else {
            caseValue.steps.forEach((step, index) => {
                validateActionStep(step, `${label}.steps[${index}]`, errors);
            });
        }
    }
    validateCommonCaseFields(caseValue, label, errors);
}
function validateActionStep(step, label, errors) {
    if (!isPlainRecord(step)) {
        errors.push(`${label}: must be an object`);
        return;
    }
    const type = step.type;
    if (type === 'dispatch') {
        checkClosed(step, ['type', 'times', 'await'], label, errors);
        if (hasOwn(step, 'times') && (typeof step.times !== 'number' || !Number.isInteger(step.times) || step.times < 1)) {
            errors.push(`${label}.times: must be an integer >= 1`);
        }
        if (hasOwn(step, 'await') && typeof step.await !== 'boolean') {
            errors.push(`${label}.await: must be a boolean`);
        }
        return;
    }
    if (type === 'resolve' || type === 'reject') {
        const valueKey = type === 'resolve' ? 'payload' : 'error';
        checkClosed(step, ['type', 'key', valueKey], label, errors);
        if (typeof step.key !== 'string' || step.key.length === 0) {
            errors.push(`${label}.key: must be a non-empty string`);
        }
        if (!hasOwn(step, valueKey))
            errors.push(`${label}: missing ${valueKey}`);
        return;
    }
    if (type === 'advanceClock') {
        checkClosed(step, ['type', 'ms'], label, errors);
        if (typeof step.ms !== 'number' || !Number.isInteger(step.ms) || step.ms < 0) {
            errors.push(`${label}.ms: must be an integer >= 0`);
        }
        return;
    }
    if (type === 'unmount' || type === 'flush') {
        checkClosed(step, ['type'], label, errors);
        return;
    }
    errors.push(`${label}: type must be one of dispatch, resolve, reject, advanceClock, unmount, flush`);
}
function validateRouterCase(caseValue, label, errors) {
    checkClosed(caseValue, ['id', 'description', 'notes', 'router', 'profile', 'manifest', 'scope', 'location', 'expect'], label, errors);
    if (!isPlainRecord(caseValue.router) || Object.keys(caseValue.router).length === 0) {
        errors.push(`${label}: router must be a non-empty object`);
    }
    if (hasOwn(caseValue, 'profile'))
        validateProfileRef(caseValue.profile, `${label}.profile`, errors);
    if (hasOwn(caseValue, 'manifest') && (!isPlainRecord(caseValue.manifest) || Object.keys(caseValue.manifest).length === 0)) {
        errors.push(`${label}: manifest must be a non-empty object`);
    }
    if (hasOwn(caseValue, 'scope'))
        validateScope(caseValue.scope, `${label}.scope`, errors);
    const location = caseValue.location;
    if (!isPlainRecord(location)) {
        errors.push(`${label}: location must be an object`);
    }
    else {
        checkClosed(location, ['path', 'query'], `${label}.location`, errors);
        if (typeof location.path !== 'string' || location.path.length === 0) {
            errors.push(`${label}.location: path must be a non-empty string`);
        }
        if (hasOwn(location, 'query') && !isPlainRecord(location.query)) {
            errors.push(`${label}.location: query must be an object`);
        }
    }
    validateCommonCaseFields(caseValue, label, errors);
}
function validateStyleCase(caseValue, label, errors) {
    checkClosed(caseValue, ['id', 'description', 'notes', 'document', 'profile', 'scope', 'expect'], label, errors);
    if (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0) {
        errors.push(`${label}: document must be a non-empty object`);
    }
    if (hasOwn(caseValue, 'profile'))
        validateProfileRef(caseValue.profile, `${label}.profile`, errors);
    if (hasOwn(caseValue, 'scope'))
        validateScope(caseValue.scope, `${label}.scope`, errors);
    validateCommonCaseFields(caseValue, label, errors);
}
const DATA_SOURCE_STEPS = new Set(['mount', 'resolve', 'reject', 'refresh', 'setScope', 'unmount', 'capture']);
function validateDataSourceCase(caseValue, label, errors) {
    checkClosed(caseValue, ['id', 'description', 'notes', 'document', 'manifest', 'scope', 'steps', 'expect'], label, errors);
    if (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0) {
        errors.push(`${label}: document must be a non-empty object`);
    }
    if (hasOwn(caseValue, 'manifest'))
        validateProfileRef(caseValue.manifest, `${label}.manifest`, errors);
    if (!hasOwn(caseValue, 'scope')) {
        errors.push(`${label}: missing scope`);
    }
    else {
        validateScope(caseValue.scope, `${label}.scope`, errors);
    }
    if (!Array.isArray(caseValue.steps) || caseValue.steps.length === 0) {
        errors.push(`${label}: steps must be a non-empty array`);
    }
    else {
        caseValue.steps.forEach((step, index) => {
            const stepLabel = `${label}.steps[${index}]`;
            if (!isPlainRecord(step)) {
                errors.push(`${stepLabel}: must be an object`);
                return;
            }
            const type = step.type;
            if (typeof type !== 'string' || !DATA_SOURCE_STEPS.has(type)) {
                errors.push(`${stepLabel}: type must be one of mount, resolve, reject, refresh, setScope, unmount, capture`);
                return;
            }
            if (type === 'mount' || type === 'unmount' || type === 'capture') {
                checkClosed(step, ['type'], stepLabel, errors);
                return;
            }
            if (type === 'setScope') {
                checkClosed(step, ['type', 'scope'], stepLabel, errors);
                if (!hasOwn(step, 'scope'))
                    errors.push(`${stepLabel}: missing scope`);
                else
                    validateScope(step.scope, `${stepLabel}.scope`, errors);
                return;
            }
            if (type === 'resolve') {
                checkClosed(step, ['type', 'key', 'payload'], stepLabel, errors);
                if (typeof step.key !== 'string' || step.key.length === 0) {
                    errors.push(`${stepLabel}: key must be a non-empty string`);
                }
                if (!hasOwn(step, 'payload'))
                    errors.push(`${stepLabel}: missing payload`);
                else if (!isJsonValue(step.payload))
                    errors.push(`${stepLabel}: payload must be a JSON value`);
                return;
            }
            if (type === 'reject') {
                checkClosed(step, ['type', 'key', 'error'], stepLabel, errors);
                if (typeof step.key !== 'string' || step.key.length === 0) {
                    errors.push(`${stepLabel}: key must be a non-empty string`);
                }
                if (!hasOwn(step, 'error'))
                    errors.push(`${stepLabel}: missing error`);
                else if (!isJsonValue(step.error))
                    errors.push(`${stepLabel}: error must be a JSON value`);
                return;
            }
            checkClosed(step, ['type', 'key'], stepLabel, errors);
            if (typeof step.key !== 'string' || step.key.length === 0) {
                errors.push(`${stepLabel}: key must be a non-empty string`);
            }
        });
    }
    validateCommonCaseFields(caseValue, label, errors);
}
function validateComponentCase(caseValue, label, errors) {
    checkClosed(caseValue, ['id', 'description', 'notes', 'manifest', 'document', 'registry', 'expect'], label, errors);
    if (!isPlainRecord(caseValue.manifest) || Object.keys(caseValue.manifest).length === 0) {
        errors.push(`${label}: manifest must be a non-empty object`);
    }
    if (hasOwn(caseValue, 'document') && (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0)) {
        errors.push(`${label}: document must be a non-empty object`);
    }
    if (hasOwn(caseValue, 'registry')) {
        if (!isPlainRecord(caseValue.registry) || Object.keys(caseValue.registry).length === 0) {
            errors.push(`${label}: registry must be a non-empty object`);
        }
        else {
            for (const [type, versions] of Object.entries(caseValue.registry)) {
                if (!isPlainRecord(versions) || Object.keys(versions).length === 0) {
                    errors.push(`${label}: registry['${type}'] must be a non-empty object`);
                }
            }
        }
    }
    validateCommonCaseFields(caseValue, label, errors);
}
function validateCodecCase(caseValue, label, errors) {
    checkClosed(caseValue, ['id', 'description', 'notes', 'syntax', 'input', 'value', 'expect'], label, errors);
    if (caseValue.syntax !== 'jsonc' && caseValue.syntax !== 'yaml' && caseValue.syntax !== 'xml') {
        errors.push(`${label}: syntax must be jsonc, yaml or xml`);
    }
    const hasInput = hasOwn(caseValue, 'input');
    const hasValue = hasOwn(caseValue, 'value');
    if (hasInput === hasValue) {
        errors.push(`${label}: exactly one of input or value is required`);
    }
    if (hasInput && typeof caseValue.input !== 'string') {
        errors.push(`${label}: input must be a string`);
    }
    if (hasValue && !isJsonValue(caseValue.value)) {
        errors.push(`${label}: value must be a JSON value`);
    }
    validateCommonCaseFields(caseValue, label, errors);
}
function validateSsrCase(caseValue, label, errors) {
    checkClosed(caseValue, [
        'id',
        'description',
        'notes',
        'document',
        'manifest',
        'scope',
        'head',
        'status',
        'redirect',
        'guardTimeout',
        'forbidden',
        'notFound',
        'error',
        'preloadedData',
        'preloadedMetaData',
        'preload',
        'routeRequirements',
        'maxSnapshotBytes',
        'expect',
    ], label, errors);
    if (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0) {
        errors.push(`${label}: document must be a non-empty object`);
    }
    if (!isPlainRecord(caseValue.manifest) || Object.keys(caseValue.manifest).length === 0) {
        errors.push(`${label}: manifest must be a non-empty object`);
    }
    if (!hasOwn(caseValue, 'scope')) {
        errors.push(`${label}: missing scope`);
    }
    else {
        validateScope(caseValue.scope, `${label}.scope`, errors);
    }
    for (const key of ['head', 'preloadedData', 'preloadedMetaData', 'routeRequirements']) {
        if (hasOwn(caseValue, key) && !isPlainRecord(caseValue[key])) {
            errors.push(`${label}.${key}: must be an object`);
        }
    }
    if (hasOwn(caseValue, 'status'))
        validateStatusCode(caseValue.status, label, errors);
    if (hasOwn(caseValue, 'redirect')) {
        const redirect = caseValue.redirect;
        if (!isPlainRecord(redirect)) {
            errors.push(`${label}.redirect: must be an object`);
        }
        else {
            checkClosed(redirect, ['location', 'replace'], `${label}.redirect`, errors);
            validateNonEmptyStringField(redirect, 'location', `${label}.redirect`, errors);
            if (hasOwn(redirect, 'replace') && typeof redirect.replace !== 'boolean') {
                errors.push(`${label}.redirect.replace: must be a boolean`);
            }
        }
    }
    for (const key of ['guardTimeout', 'forbidden', 'notFound', 'error']) {
        if (hasOwn(caseValue, key) && typeof caseValue[key] !== 'boolean') {
            errors.push(`${label}.${key}: must be a boolean`);
        }
    }
    if (hasOwn(caseValue, 'preload')) {
        const preload = caseValue.preload;
        if (!isPlainRecord(preload)) {
            errors.push(`${label}.preload: must be an object`);
        }
        else {
            checkClosed(preload, ['responses', 'policy'], `${label}.preload`, errors);
            if (hasOwn(preload, 'responses') && !isPlainRecord(preload.responses)) {
                errors.push(`${label}.preload.responses: must be an object`);
            }
            if (hasOwn(preload, 'policy')) {
                const policy = preload.policy;
                if (!isPlainRecord(policy)) {
                    errors.push(`${label}.preload.policy: must be an object`);
                }
                else {
                    for (const [key, value] of Object.entries(policy)) {
                        if (value !== 'ssr' && value !== 'both' && value !== 'client') {
                            errors.push(`${label}.preload.policy['${key}']: must be ssr, both or client`);
                        }
                    }
                }
            }
        }
    }
    if (hasOwn(caseValue, 'maxSnapshotBytes') &&
        (typeof caseValue.maxSnapshotBytes !== 'number' ||
            !Number.isInteger(caseValue.maxSnapshotBytes) ||
            caseValue.maxSnapshotBytes < 1 ||
            caseValue.maxSnapshotBytes > 8388608)) {
        errors.push(`${label}.maxSnapshotBytes: must be an integer between 1 and 8388608`);
    }
    validateCommonCaseFields(caseValue, label, errors);
}
function validateTextExpressionCase(caseValue, label, errors) {
    checkClosed(caseValue, ['id', 'description', 'notes', 'text', 'expect'], label, errors);
    if (typeof caseValue.text !== 'string' || caseValue.text.length === 0) {
        errors.push(`${label}: text must be a non-empty string`);
    }
    else if (Array.from(caseValue.text).length > 4096) {
        errors.push(`${label}: text must be at most 4096 characters`);
    }
    validateCommonCaseFields(caseValue, label, errors);
}
function validateReservedSuiteCase(caseValue, label, errors) {
    const forms = [
        (value, name, list) => validateExpressionCase(value, name, true, list),
        validateLogicCase,
        validateDocumentCase,
        validateRenderPlanCase,
        validateProfileCase,
        validateActionCase,
        validateSsrCase,
        validateTextExpressionCase,
        validateRouterCase,
        validateStyleCase,
        validateDataSourceCase,
        validateComponentCase,
        validateCodecCase,
    ];
    for (const form of forms) {
        const probe = [];
        form(caseValue, label, probe);
        if (probe.length === 0)
            return;
    }
    errors.push(`${label}: case does not match any defined case form`);
}
function validateScope(scope, label, errors) {
    if (!isPlainRecord(scope)) {
        errors.push(`${label}: must be an object`);
        return;
    }
    checkClosed(scope, ['values', 'meta', 'data', 'services', 'args', 'permissions'], label, errors);
    for (const key of ['values', 'meta', 'data', 'services', 'args']) {
        if (hasOwn(scope, key) && !isPlainRecord(scope[key])) {
            errors.push(`${label}.${key}: must be an object`);
        }
    }
    if (hasOwn(scope, 'permissions')) {
        validatePermissionSnapshot(scope.permissions, `${label}.permissions`, errors);
    }
}
const PERMISSION_SNAPSHOT_FIELDS = [
    'allowedValueFields',
    'allowedDataKeys',
    'allowedServices',
    'facts',
    'superuser',
];
function validatePermissionSnapshot(value, label, errors) {
    if (!isPlainRecord(value)) {
        errors.push(`${label}: permissions must be a JSON object (permission snapshot)`);
        return;
    }
    checkClosed(value, PERMISSION_SNAPSHOT_FIELDS, label, errors);
    for (const key of ['allowedValueFields', 'allowedDataKeys', 'allowedServices']) {
        if (!hasOwn(value, key))
            continue;
        const raw = value[key];
        if (!Array.isArray(raw) || !raw.every((item) => typeof item === 'string')) {
            errors.push(`${label}.${key}: must be an array of strings`);
        }
    }
    if (hasOwn(value, 'facts')) {
        const facts = value.facts;
        if (!isPlainRecord(facts)) {
            errors.push(`${label}.facts: must be an object of booleans`);
        }
        else {
            for (const [name, fact] of Object.entries(facts)) {
                if (typeof fact !== 'boolean') {
                    errors.push(`${label}.facts.${name}: must be a boolean`);
                }
            }
        }
    }
    if (hasOwn(value, 'superuser') && typeof value.superuser !== 'boolean') {
        errors.push(`${label}.superuser: must be a boolean`);
    }
}
function validateCodeList(value, label, errors) {
    if (!Array.isArray(value)) {
        errors.push(`${label}: diagnostics must be an array`);
        return;
    }
    for (const code of value) {
        if (typeof code !== 'string' || !CODE_RE.test(code)) {
            errors.push(`${label}: diagnostic codes must match ^[A-Z][A-Z0-9_]+$`);
        }
    }
}
function validateStatusCode(value, label, errors) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 200 || value > 599) {
        errors.push(`${label}: status must be an integer between 200 and 599`);
    }
}
function validateNonEmptyStringField(record, key, label, errors) {
    if (typeof record[key] !== 'string' || record[key].length === 0) {
        errors.push(`${label}.${key}: must be a non-empty string`);
    }
}
function validateStringArrayField(record, key, label, errors) {
    const value = record[key];
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item.length > 0)) {
        errors.push(`${label}.${key}: must be an array of non-empty strings`);
    }
}
function validateExpect(expect, label, errors) {
    if (!isPlainRecord(expect)) {
        errors.push(`${label}: must be an object`);
        return;
    }
    if (typeof expect.kind !== 'string' || !EXPECT_KINDS.has(expect.kind)) {
        errors.push(`${label}: unknown expect kind '${String(expect.kind)}'`);
        return;
    }
    switch (expect.kind) {
        case 'value':
            checkClosed(expect, ['kind', 'value'], label, errors);
            if (!hasOwn(expect, 'value'))
                errors.push(`${label}: missing value`);
            else if (!isJsonValue(expect.value))
                errors.push(`${label}: value must be a JSON value`);
            return;
        case 'error':
            checkClosed(expect, ['kind', 'code', 'pathPattern'], label, errors);
            if (typeof expect.code !== 'string' || !CODE_RE.test(expect.code)) {
                errors.push(`${label}: error code must match ^[A-Z][A-Z0-9_]+$`);
            }
            if (hasOwn(expect, 'pathPattern'))
                validateRegex(expect.pathPattern, label, errors);
            return;
        case 'denied':
            checkClosed(expect, ['kind', 'reason'], label, errors);
            if (typeof expect.reason !== 'string' || !DENIED_REASONS.has(expect.reason)) {
                errors.push(`${label}: denied reason must be unauthorized-field or unauthorized-service`);
            }
            return;
        case 'valid':
            checkClosed(expect, ['kind'], label, errors);
            return;
        case 'diagnostic':
            checkClosed(expect, ['kind', 'code', 'pathPattern'], label, errors);
            if (typeof expect.code !== 'string' || !CODE_RE.test(expect.code)) {
                errors.push(`${label}: diagnostic code must match ^[A-Z][A-Z0-9_]+$`);
            }
            if (hasOwn(expect, 'pathPattern'))
                validateRegex(expect.pathPattern, label, errors);
            return;
        case 'plan':
            checkClosed(expect, ['kind', 'plan', 'diagnostics'], label, errors);
            if (!hasOwn(expect, 'plan'))
                errors.push(`${label}: missing plan`);
            else if (!isJsonValue(expect.plan))
                errors.push(`${label}: plan must be a JSON value`);
            if (hasOwn(expect, 'diagnostics')) {
                validateCodeList(expect.diagnostics, `${label}.diagnostics`, errors);
            }
            return;
        case 'canonical':
            checkClosed(expect, ['kind', 'ast'], label, errors);
            if (!hasOwn(expect, 'ast'))
                errors.push(`${label}: missing ast`);
            else if (!isPlainRecord(expect.ast) || Object.keys(expect.ast).length === 0) {
                errors.push(`${label}: ast must be a non-empty expression object`);
            }
            return;
        case 'ssr':
            checkClosed(expect, ['kind', 'html', 'plan', 'head', 'status', 'location', 'snapshot', 'diagnostics'], label, errors);
            if (typeof expect.html !== 'string') {
                errors.push(`${label}: html must be a string`);
            }
            if (hasOwn(expect, 'plan') && !isJsonValue(expect.plan)) {
                errors.push(`${label}: plan must be a JSON value`);
            }
            if (hasOwn(expect, 'head') && !isPlainRecord(expect.head)) {
                errors.push(`${label}: head must be an object`);
            }
            if (hasOwn(expect, 'status'))
                validateStatusCode(expect.status, label, errors);
            if (hasOwn(expect, 'location') && (typeof expect.location !== 'string' || expect.location.length === 0)) {
                errors.push(`${label}.location: must be a non-empty string`);
            }
            if (hasOwn(expect, 'snapshot') && !isJsonValue(expect.snapshot)) {
                errors.push(`${label}: snapshot must be a JSON value`);
            }
            if (hasOwn(expect, 'diagnostics')) {
                validateCodeList(expect.diagnostics, `${label}.diagnostics`, errors);
            }
            return;
        case 'actions':
            checkClosed(expect, ['kind', 'events', 'calls', 'state', 'diagnostics'], label, errors);
            if (!Array.isArray(expect.events) || expect.events.length === 0) {
                errors.push(`${label}: events must be a non-empty array`);
            }
            else if (!expect.events.every((entry) => isPlainRecord(entry))) {
                errors.push(`${label}: events entries must be objects`);
            }
            if (hasOwn(expect, 'calls'))
                validateStringArrayField(expect, 'calls', label, errors);
            if (hasOwn(expect, 'state') && !isPlainRecord(expect.state)) {
                errors.push(`${label}: state must be an object`);
            }
            if (hasOwn(expect, 'diagnostics')) {
                validateCodeList(expect.diagnostics, `${label}.diagnostics`, errors);
            }
            return;
        case 'route': {
            checkClosed(expect, [
                'kind',
                'name',
                'path',
                'params',
                'query',
                'meta',
                'matched',
                'outlet',
                'head',
                'status',
                'redirect',
                'guards',
                'keepAlive',
                'transition',
            ], label, errors);
            if (typeof expect.name !== 'string' && expect.name !== null) {
                errors.push(`${label}.name: must be a string or null`);
            }
            validateNonEmptyStringField(expect, 'path', label, errors);
            if (!isPlainRecord(expect.params))
                errors.push(`${label}.params: must be an object`);
            if (!isPlainRecord(expect.query))
                errors.push(`${label}.query: must be an object`);
            validateStringArrayField(expect, 'matched', label, errors);
            if (hasOwn(expect, 'meta') && !isPlainRecord(expect.meta)) {
                errors.push(`${label}.meta: must be an object`);
            }
            if (hasOwn(expect, 'outlet') &&
                expect.outlet !== null &&
                typeof expect.outlet !== 'string' &&
                !isPlainRecord(expect.outlet)) {
                errors.push(`${label}.outlet: must be a string, object or null`);
            }
            if (hasOwn(expect, 'head') && !isPlainRecord(expect.head)) {
                errors.push(`${label}.head: must be an object`);
            }
            if (hasOwn(expect, 'status'))
                validateStatusCode(expect.status, label, errors);
            if (hasOwn(expect, 'redirect')) {
                const redirect = expect.redirect;
                if (!isPlainRecord(redirect)) {
                    errors.push(`${label}.redirect: must be an object`);
                }
                else {
                    checkClosed(redirect, ['name', 'path', 'replace'], `${label}.redirect`, errors);
                    if (typeof redirect.path !== 'string' || redirect.path.length === 0) {
                        errors.push(`${label}.redirect.path: must be a non-empty string`);
                    }
                    if (hasOwn(redirect, 'name') && typeof redirect.name !== 'string') {
                        errors.push(`${label}.redirect.name: must be a string`);
                    }
                    if (hasOwn(redirect, 'replace') && typeof redirect.replace !== 'boolean') {
                        errors.push(`${label}.redirect.replace: must be a boolean`);
                    }
                }
            }
            if (hasOwn(expect, 'guards')) {
                const guards = expect.guards;
                if (!Array.isArray(guards) ||
                    !guards.every((item) => item === 'allow' ||
                        item === 'deny' ||
                        item === 'error' ||
                        item === 'timeout' ||
                        item === 'cancel')) {
                    errors.push(`${label}.guards: entries must be allow, deny, error, timeout or cancel`);
                }
            }
            if (hasOwn(expect, 'keepAlive'))
                validateStringArrayField(expect, 'keepAlive', label, errors);
            if (hasOwn(expect, 'transition') &&
                expect.transition !== null &&
                typeof expect.transition !== 'string' &&
                !isPlainRecord(expect.transition)) {
                errors.push(`${label}.transition: must be null, a string or an object`);
            }
            return;
        }
        case 'style':
            checkClosed(expect, ['kind', 'style', 'path'], label, errors);
            if (!isPlainRecord(expect.style))
                errors.push(`${label}: style must be an object`);
            if (hasOwn(expect, 'path') && (typeof expect.path !== 'string' || expect.path.length === 0)) {
                errors.push(`${label}.path: must be a non-empty string`);
            }
            return;
        case 'trace':
            checkClosed(expect, ['kind', 'trace', 'diagnostics'], label, errors);
            if (hasOwn(expect, 'diagnostics')) {
                validateCodeList(expect.diagnostics, `${label}.diagnostics`, errors);
            }
            if (!Array.isArray(expect.trace) || expect.trace.length === 0) {
                errors.push(`${label}: trace must be a non-empty array`);
                return;
            }
            expect.trace.forEach((entry, index) => {
                const entryLabel = `${label}.trace[${index}]`;
                if (!isPlainRecord(entry)) {
                    errors.push(`${entryLabel}: must be an object`);
                    return;
                }
                checkClosed(entry, ['key', 'status', 'requestId', 'data', 'stale', 'events'], entryLabel, errors);
                if (typeof entry.key !== 'string' || entry.key.length === 0) {
                    errors.push(`${entryLabel}.key: must be a non-empty string`);
                }
                if (entry.status !== 'idle' &&
                    entry.status !== 'loading' &&
                    entry.status !== 'success' &&
                    entry.status !== 'error') {
                    errors.push(`${entryLabel}.status: must be idle, loading, success or error`);
                }
                if (hasOwn(entry, 'requestId') &&
                    !(entry.requestId === null || (typeof entry.requestId === 'number' && Number.isInteger(entry.requestId)))) {
                    errors.push(`${entryLabel}.requestId: must be an integer or null`);
                }
                if (hasOwn(entry, 'data') && !isJsonValue(entry.data)) {
                    errors.push(`${entryLabel}.data: must be a JSON value`);
                }
                if (hasOwn(entry, 'stale') && typeof entry.stale !== 'boolean') {
                    errors.push(`${entryLabel}.stale: must be a boolean`);
                }
                if (hasOwn(entry, 'events'))
                    validateStringArrayField(entry, 'events', entryLabel, errors);
            });
            return;
        case 'resolved': {
            checkClosed(expect, ['kind', 'resolved', 'diagnostics'], label, errors);
            const resolved = expect.resolved;
            if (!isPlainRecord(resolved)) {
                errors.push(`${label}.resolved: must be an object`);
            }
            else {
                checkClosed(resolved, ['type', 'version'], `${label}.resolved`, errors);
                validateNonEmptyStringField(resolved, 'type', `${label}.resolved`, errors);
                validateNonEmptyStringField(resolved, 'version', `${label}.resolved`, errors);
            }
            if (hasOwn(expect, 'diagnostics')) {
                validateCodeList(expect.diagnostics, `${label}.diagnostics`, errors);
            }
            return;
        }
        case 'decoded':
            checkClosed(expect, ['kind', 'value'], label, errors);
            if (!hasOwn(expect, 'value'))
                errors.push(`${label}: missing value`);
            else if (!isJsonValue(expect.value))
                errors.push(`${label}: value must be a JSON value`);
            return;
        case 'encoded':
            checkClosed(expect, ['kind', 'text'], label, errors);
            if (typeof expect.text !== 'string')
                errors.push(`${label}: text must be a string`);
            return;
    }
}
