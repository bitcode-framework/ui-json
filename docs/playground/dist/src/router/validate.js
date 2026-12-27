import { deepEqual } from '../expressions/ast.js';
import { isExpressionKind } from '../expressions/ast.js';
import { PROFILE_ID_SET } from '../components/manifest.js';
import { canonicalizeExpression, isJsonValue, isValueWrapper, wrapperKeys } from '../compiler/value.js';
import { utf8ByteLength } from '../profile/hydration.js';
import { isPlainObject, makeDiagnostic, parsePathRoot } from '../validation/common.js';
import { ABS_URL_RE, ASYNC_GUARD_KEY_RE, CANONICAL_URL_RE, CHILD_PATH_RE, COMPONENT_TYPE_RE, DATASOURCE_KEY_RE, DOCUMENT_HEAD_ANCHOR_FIELDS, DOCUMENT_NAME_RE, GUARD_DEFAULT_TIMEOUT_MS, GUARD_MAX_TIMEOUT_MS, GUARD_MIN_TIMEOUT_MS, HEAD_FIELDS, HEAD_KEY_RE, HEAD_ROBOTS, JSON_LD_MAX_BYTES, KEEP_ALIVE_EVICT, KEEP_ALIVE_MAX_MAX, KEEP_ALIVE_MIN_MAX, KEEP_ALIVE_SCOPE, LANG_RE, OPEN_GRAPH_FIELDS, OPEN_GRAPH_LOCALE_RE, OPEN_GRAPH_TYPES, PRELOAD_VALUES, REDUCED_MOTION_VALUES, ROOT_PATH_RE, ROUTE_META_MAX_KEYS, ROUTE_META_MAX_STRING, ROUTE_NAME_RE, ROUTER_ROOT_FIELDS, ROUTER_ROUTE_FIELDS, SLOT_NAME_RE, TRANSITION_EASINGS, TRANSITION_MAX_DURATION, TRANSITION_MIN_DURATION, TRANSITION_NAMES, TRANSITION_TOKENS, TWITTER_CARDS, TWITTER_FIELDS, TWITTER_SITE_RE, } from './constants.js';
export const ROUTER_ROOT_FIELD_SET = new Set(ROUTER_ROOT_FIELDS);
export const ROUTER_ROUTE_FIELD_SET = new Set(ROUTER_ROUTE_FIELDS);
export const HEAD_FIELD_SET = new Set(HEAD_FIELDS);
const OPEN_GRAPH_FIELD_SET = new Set(OPEN_GRAPH_FIELDS);
const TWITTER_FIELD_SET = new Set(TWITTER_FIELDS);
const TRANSITION_TOKEN_SET = new Set(TRANSITION_TOKENS);
const TRANSITION_NAME_SET = new Set(TRANSITION_NAMES);
const TRANSITION_EASING_SET = new Set(TRANSITION_EASINGS);
const REDUCED_MOTION_SET = new Set(REDUCED_MOTION_VALUES);
const PRELOAD_SET = new Set(PRELOAD_VALUES);
const KEEP_ALIVE_EVICT_SET = new Set(KEEP_ALIVE_EVICT);
const KEEP_ALIVE_SCOPE_SET = new Set(KEEP_ALIVE_SCOPE);
const HEAD_ROBOTS_SET = new Set(HEAD_ROBOTS);
const OPEN_GRAPH_TYPE_SET = new Set(OPEN_GRAPH_TYPES);
const TWITTER_CARD_SET = new Set(TWITTER_CARDS);
const BIND_PATH_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[[^\]]+\])*$/;
const GUARD_FIELDS = ['key', 'expr', 'input', 'timeoutMs'];
const GUARD_FIELD_SET = new Set(GUARD_FIELDS);
const REDIRECT_FIELDS = ['to', 'params', 'query', 'replace'];
const REDIRECT_FIELD_SET = new Set(REDIRECT_FIELDS);
const LAYOUT_FIELDS = ['type', 'slot', 'slots'];
const LAYOUT_FIELD_SET = new Set(LAYOUT_FIELDS);
const KEEP_ALIVE_FIELDS = ['max', 'evict', 'scope'];
const KEEP_ALIVE_FIELD_SET = new Set(KEEP_ALIVE_FIELDS);
const TRANSITION_FIELDS = ['name', 'duration', 'easing', 'reducedMotion'];
const TRANSITION_FIELD_SET = new Set(TRANSITION_FIELDS);
const REQUIREMENT_FIELDS = ['key', 'source', 'params', 'when', 'preload'];
const REQUIREMENT_FIELD_SET = new Set(REQUIREMENT_FIELDS);
const REQUIREMENTS_FIELDS = ['dataSources'];
const REQUIREMENTS_FIELD_SET = new Set(REQUIREMENTS_FIELDS);
function createCollector() {
    const items = [];
    const seen = new Set();
    const push = (diagnostic) => {
        const key = `${diagnostic.code}|${diagnostic.path ?? ''}`;
        if (seen.has(key))
            return;
        seen.add(key);
        items.push(diagnostic);
    };
    const add = (code, path, message) => {
        push(makeDiagnostic(code, path, message));
    };
    return { items, add, push };
}
function normalizeFullPattern(pattern) {
    let out = pattern;
    while (out.length > 1 && out.endsWith('/'))
        out = out.slice(0, -1);
    return out;
}
function joinChildPattern(parentPattern, childPath) {
    if (childPath === '')
        return parentPattern;
    if (parentPattern === '/')
        return normalizeFullPattern(`/${childPath}`);
    return normalizeFullPattern(`${parentPattern}/${childPath}`);
}
export function resolveProfileId(profile) {
    if (typeof profile === 'string')
        return PROFILE_ID_SET.has(profile) ? profile : null;
    if (isPlainObject(profile) && typeof profile.profile === 'string' && PROFILE_ID_SET.has(profile.profile)) {
        return profile.profile;
    }
    return null;
}
function manifestSlotNames(manifests) {
    const out = new Map();
    if (manifests === undefined || manifests === null)
        return out;
    const visit = (value) => {
        if (Array.isArray(value)) {
            for (const item of value)
                visit(item);
            return;
        }
        if (!isPlainObject(value))
            return;
        if (typeof value.type === 'string' && typeof value.version === 'string') {
            if (!out.has(value.type))
                out.set(value.type, value);
            return;
        }
        for (const child of Object.values(value))
            visit(child);
    };
    visit(manifests);
    return out;
}
function checkHeadText(value, path, ctx) {
    if (typeof value === 'string') {
        if (value.length === 0)
            ctx.add('ROUTER_HEAD_INVALID', path, 'Head text must be non-empty.');
        return;
    }
    if (!isPlainObject(value)) {
        ctx.add('ROUTER_HEAD_INVALID', path, 'Head text must be a string or { key }.');
        return;
    }
    for (const key of Object.keys(value)) {
        if (key !== 'key')
            ctx.add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown head text field '${key}'.`);
    }
    if (typeof value.key !== 'string' || !HEAD_KEY_RE.test(value.key)) {
        ctx.add('ROUTER_HEAD_INVALID', `${path}.key`, 'Head text key must match the i18n key grammar.');
    }
}
function checkJsonLd(value, path, ctx) {
    const entries = Array.isArray(value) ? value : [value];
    if (Array.isArray(value) && value.length === 0) {
        ctx.add('ROUTER_HEAD_INVALID', path, 'jsonLd array must be non-empty.');
        return;
    }
    entries.forEach((entry, index) => {
        const entryPath = Array.isArray(value) ? `${path}[${index}]` : path;
        if (!isPlainObject(entry)) {
            ctx.add('ROUTER_HEAD_INVALID', entryPath, 'jsonLd entries must be objects.');
            return;
        }
        const context = entry['@context'];
        if (typeof context !== 'string' || context.length === 0) {
            if (!isPlainObject(context)) {
                ctx.add('ROUTER_HEAD_INVALID', `${entryPath}.@context`, 'jsonLd @context must be a string or object.');
            }
        }
        const type = entry['@type'];
        const typeOk = (typeof type === 'string' && type.length > 0) ||
            (Array.isArray(type) && type.length > 0 && type.every((item) => typeof item === 'string' && item.length > 0));
        if (!typeOk) {
            ctx.add('ROUTER_HEAD_INVALID', `${entryPath}.@type`, 'jsonLd @type must be a string or non-empty string array.');
        }
    });
    try {
        const text = JSON.stringify(value);
        if (typeof text === 'string' && utf8ByteLength(text) > JSON_LD_MAX_BYTES) {
            ctx.add('ROUTER_HEAD_INVALID', path, `jsonLd exceeds ${JSON_LD_MAX_BYTES} UTF-8 bytes.`);
        }
    }
    catch {
        ctx.add('ROUTER_HEAD_INVALID', path, 'jsonLd must be JSON-serializable.');
    }
}
function checkHeadDescriptor(raw, path, standalone, add) {
    const ctx = { add };
    if (!isPlainObject(raw)) {
        add('ROUTER_HEAD_INVALID', path, 'Head descriptor must be an object.');
        return;
    }
    const keys = Object.keys(raw);
    for (const key of keys) {
        if (!HEAD_FIELD_SET.has(key))
            add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown head field '${key}'.`);
    }
    if (standalone) {
        const hasAnchor = DOCUMENT_HEAD_ANCHOR_FIELDS.some((field) => Object.hasOwn(raw, field));
        if (!hasAnchor) {
            add('ROUTER_HEAD_INVALID', path, 'DocumentHead must declare at least one of title, description, canonical, robots, openGraph, twitter, jsonLd.');
        }
    }
    else if (keys.length === 0) {
        add('ROUTER_HEAD_INVALID', path, 'Head descriptor must declare at least one field.');
    }
    if (Object.hasOwn(raw, 'title'))
        checkHeadText(raw.title, `${path}.title`, ctx);
    if (Object.hasOwn(raw, 'description'))
        checkHeadText(raw.description, `${path}.description`, ctx);
    if (Object.hasOwn(raw, 'canonical')) {
        if (typeof raw.canonical !== 'string' || !CANONICAL_URL_RE.test(raw.canonical)) {
            add('ROUTER_HEAD_INVALID', `${path}.canonical`, 'canonical must be an absolute http(s) URL or root-relative path.');
        }
    }
    if (Object.hasOwn(raw, 'robots')) {
        if (typeof raw.robots !== 'string' || !HEAD_ROBOTS_SET.has(raw.robots)) {
            add('ROUTER_HEAD_INVALID', `${path}.robots`, 'robots must be a closed enum value.');
        }
    }
    if (Object.hasOwn(raw, 'openGraph')) {
        const og = raw.openGraph;
        if (!isPlainObject(og) || Object.keys(og).length === 0) {
            add('ROUTER_HEAD_INVALID', `${path}.openGraph`, 'openGraph must be a non-empty object.');
        }
        else {
            for (const key of Object.keys(og)) {
                if (!OPEN_GRAPH_FIELD_SET.has(key))
                    add('UI_UNKNOWN_FIELD', `${path}.openGraph.${key}`, `Unknown openGraph field '${key}'.`);
            }
            if (Object.hasOwn(og, 'title'))
                checkHeadText(og.title, `${path}.openGraph.title`, ctx);
            if (Object.hasOwn(og, 'description'))
                checkHeadText(og.description, `${path}.openGraph.description`, ctx);
            if (Object.hasOwn(og, 'type')) {
                if (typeof og.type !== 'string' || !OPEN_GRAPH_TYPE_SET.has(og.type)) {
                    add('ROUTER_HEAD_INVALID', `${path}.openGraph.type`, 'openGraph.type must be a closed enum value.');
                }
            }
            if (Object.hasOwn(og, 'image')) {
                if (typeof og.image !== 'string' || !ABS_URL_RE.test(og.image)) {
                    add('ROUTER_HEAD_INVALID', `${path}.openGraph.image`, 'openGraph.image must be an absolute http(s) URL.');
                }
            }
            if (Object.hasOwn(og, 'url')) {
                if (typeof og.url !== 'string' || !CANONICAL_URL_RE.test(og.url)) {
                    add('ROUTER_HEAD_INVALID', `${path}.openGraph.url`, 'openGraph.url must be an absolute http(s) URL or root-relative path.');
                }
            }
            if (Object.hasOwn(og, 'siteName'))
                checkHeadText(og.siteName, `${path}.openGraph.siteName`, ctx);
            if (Object.hasOwn(og, 'locale')) {
                if (typeof og.locale !== 'string' || !OPEN_GRAPH_LOCALE_RE.test(og.locale)) {
                    add('ROUTER_HEAD_INVALID', `${path}.openGraph.locale`, 'openGraph.locale must be xx or xx-YY.');
                }
            }
        }
    }
    if (Object.hasOwn(raw, 'twitter')) {
        const tw = raw.twitter;
        if (!isPlainObject(tw) || Object.keys(tw).length === 0) {
            add('ROUTER_HEAD_INVALID', `${path}.twitter`, 'twitter must be a non-empty object.');
        }
        else {
            for (const key of Object.keys(tw)) {
                if (!TWITTER_FIELD_SET.has(key))
                    add('UI_UNKNOWN_FIELD', `${path}.twitter.${key}`, `Unknown twitter field '${key}'.`);
            }
            if (Object.hasOwn(tw, 'card')) {
                if (typeof tw.card !== 'string' || !TWITTER_CARD_SET.has(tw.card)) {
                    add('ROUTER_HEAD_INVALID', `${path}.twitter.card`, 'twitter.card must be a closed enum value.');
                }
            }
            if (Object.hasOwn(tw, 'title'))
                checkHeadText(tw.title, `${path}.twitter.title`, ctx);
            if (Object.hasOwn(tw, 'description'))
                checkHeadText(tw.description, `${path}.twitter.description`, ctx);
            if (Object.hasOwn(tw, 'image')) {
                if (typeof tw.image !== 'string' || !ABS_URL_RE.test(tw.image)) {
                    add('ROUTER_HEAD_INVALID', `${path}.twitter.image`, 'twitter.image must be an absolute http(s) URL.');
                }
            }
            if (Object.hasOwn(tw, 'site')) {
                if (typeof tw.site !== 'string' || !TWITTER_SITE_RE.test(tw.site)) {
                    add('ROUTER_HEAD_INVALID', `${path}.twitter.site`, 'twitter.site must match @handle.');
                }
            }
        }
    }
    if (Object.hasOwn(raw, 'jsonLd'))
        checkJsonLd(raw.jsonLd, `${path}.jsonLd`, ctx);
    if (Object.hasOwn(raw, 'lang')) {
        if (typeof raw.lang !== 'string' || !LANG_RE.test(raw.lang)) {
            add('ROUTER_HEAD_INVALID', `${path}.lang`, 'lang must be a BCP-47 language tag.');
        }
    }
    if (Object.hasOwn(raw, 'dir')) {
        if (raw.dir !== 'ltr' && raw.dir !== 'rtl') {
            add('ROUTER_HEAD_INVALID', `${path}.dir`, 'dir must be ltr or rtl.');
        }
    }
}
export function validateHead(head, options = {}) {
    const collector = createCollector();
    checkHeadDescriptor(head, 'head', options.standalone === true, collector.add);
    return collector.items;
}
function checkRouteMeta(value, path, add) {
    if (!isPlainObject(value)) {
        add('UI_SCHEMA_INVALID', path, 'Route meta must be a static JSON scalar map.');
        return;
    }
    const keys = Object.keys(value);
    if (keys.length > ROUTE_META_MAX_KEYS) {
        add('UI_SCHEMA_INVALID', path, `Route meta allows at most ${ROUTE_META_MAX_KEYS} keys.`);
    }
    for (const key of keys) {
        const entry = value[key];
        const scalar = entry === null ||
            typeof entry === 'boolean' ||
            (typeof entry === 'number' && Number.isFinite(entry)) ||
            (typeof entry === 'string' && entry.length <= ROUTE_META_MAX_STRING);
        if (!scalar)
            add('UI_SCHEMA_INVALID', `${path}.${key}`, 'Route meta values must be scalars (string <= 1024 chars).');
    }
}
// Route scope (spec/router-v1.md §4.1) exposes only `args.route`, `permissions` and `meta`.
// `values`/`data` are explicitly not in route scope (no document state/data exists before the
// route document is mounted); `services` is likewise unavailable before mount. Referencing
// them statically is `EXPR_PATH_UNAUTHORIZED` — the path root exists in the expression
// language but is not authorized in this scope.
const ROUTE_SCOPE_FORBIDDEN_ROOTS = new Set(['values', 'data', 'services']);
function collectForbiddenRouteScopePaths(node, found) {
    switch (node.kind) {
        case 'literal':
            return;
        case 'path': {
            const root = parsePathRoot(node.path);
            if (root !== null && ROUTE_SCOPE_FORBIDDEN_ROOTS.has(root))
                found.push(node.path);
            return;
        }
        case 'op':
        case 'call':
            for (const arg of node.args)
                collectForbiddenRouteScopePaths(arg, found);
            return;
        case 'if':
            collectForbiddenRouteScopePaths(node.test, found);
            collectForbiddenRouteScopePaths(node.then, found);
            collectForbiddenRouteScopePaths(node.else, found);
            return;
    }
}
function checkRouteScopeExpression(value, path, collector) {
    const result = canonicalizeExpression(value, path);
    for (const diagnostic of result.diagnostics)
        collector.push(diagnostic);
    if (result.ast === null)
        return;
    const found = [];
    collectForbiddenRouteScopePaths(result.ast, found);
    for (const forbiddenPath of found) {
        collector.add('EXPR_PATH_UNAUTHORIZED', path, `Path '${forbiddenPath}' is not available in route scope (only args.route, permissions and meta are).`);
    }
}
function checkExpressionTyped(value, path, collector) {
    if (typeof value === 'string') {
        checkRouteScopeExpression(value, path, collector);
        return;
    }
    if (isPlainObject(value) && isExpressionKind(value.kind)) {
        checkRouteScopeExpression(value, path, collector);
        return;
    }
    collector.add('UI_SCHEMA_INVALID', path, 'Expected an expression (text or canonical AST).');
}
function checkValueOrExpr(value, path, collector, depth = 0) {
    if (depth > 64) {
        collector.add('UI_SCHEMA_INVALID', path, 'Value nesting exceeds 64 levels.');
        return;
    }
    if (isPlainObject(value) && isValueWrapper(value)) {
        const keys = wrapperKeys(value);
        if (keys.length > 1) {
            collector.add('UI_VALUE_WRAPPER_CONFLICT', path, `Value wrapper declares multiple kinds (${keys.join(', ')}).`);
        }
        for (const key of Object.keys(value)) {
            if (!['$expr', '$bind', '$literal'].includes(key)) {
                collector.add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown value wrapper field '${key}'.`);
            }
        }
        if (Object.hasOwn(value, '$expr'))
            checkExpressionTyped(value.$expr, `${path}.$expr`, collector);
        if (Object.hasOwn(value, '$bind')) {
            if (typeof value.$bind !== 'string' || !BIND_PATH_RE.test(value.$bind)) {
                collector.add('UI_BIND_INVALID', `${path}.$bind`, 'Binding must be a writable path string.');
            }
        }
        if (Object.hasOwn(value, '$literal') && !isJsonValue(value.$literal)) {
            collector.add('UI_SCHEMA_INVALID', `${path}.$literal`, '$literal must be a JSON value.');
        }
        return;
    }
    if (Array.isArray(value)) {
        value.forEach((item, index) => checkValueOrExpr(item, `${path}[${index}]`, collector, depth + 1));
        return;
    }
    if (isPlainObject(value)) {
        for (const [key, child] of Object.entries(value)) {
            if (key.startsWith('$') || key === 'kind') {
                collector.add('UI_SCHEMA_INVALID', `${path}.${key}`, `Reserved value key '${key}'.`);
                continue;
            }
            checkValueOrExpr(child, `${path}.${key}`, collector, depth + 1);
        }
        return;
    }
    if (!isJsonValue(value))
        collector.add('UI_SCHEMA_INVALID', path, 'Expected a JSON value or value wrapper.');
}
function checkValueOrExprMap(value, path, collector) {
    if (!isPlainObject(value)) {
        collector.add('UI_SCHEMA_INVALID', path, 'Expected an object map of values or expressions.');
        return;
    }
    for (const [key, child] of Object.entries(value))
        checkValueOrExpr(child, `${path}.${key}`, collector);
}
function checkGuardObject(guard, path, collector) {
    for (const key of Object.keys(guard)) {
        if (!GUARD_FIELD_SET.has(key))
            collector.add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown async guard field '${key}'.`);
    }
    if (typeof guard.key !== 'string' || !ASYNC_GUARD_KEY_RE.test(guard.key)) {
        collector.add('UI_SCHEMA_INVALID', `${path}.key`, 'Async guard key must match ^[a-z][a-zA-Z0-9._-]*$.');
    }
    if (Object.hasOwn(guard, 'expr')) {
        const expr = guard.expr;
        if (typeof expr !== 'boolean')
            checkExpressionTyped(expr, `${path}.expr`, collector);
    }
    if (Object.hasOwn(guard, 'input'))
        checkValueOrExprMap(guard.input, `${path}.input`, collector);
    if (Object.hasOwn(guard, 'timeoutMs')) {
        const timeout = guard.timeoutMs;
        if (typeof timeout !== 'number' ||
            !Number.isInteger(timeout) ||
            timeout < GUARD_MIN_TIMEOUT_MS ||
            timeout > GUARD_MAX_TIMEOUT_MS) {
            collector.add('UI_SCHEMA_INVALID', `${path}.timeoutMs`, `Async guard timeoutMs must be an integer in ${GUARD_MIN_TIMEOUT_MS}..${GUARD_MAX_TIMEOUT_MS} (default ${GUARD_DEFAULT_TIMEOUT_MS}).`);
        }
    }
}
function checkGuard(guard, path, collector) {
    if (typeof guard === 'boolean')
        return;
    if (typeof guard === 'string') {
        checkExpressionTyped(guard, path, collector);
        return;
    }
    if (isPlainObject(guard)) {
        if (isExpressionKind(guard.kind)) {
            checkExpressionTyped(guard, path, collector);
            return;
        }
        if (Object.hasOwn(guard, 'key') || Object.hasOwn(guard, 'timeoutMs') || Object.hasOwn(guard, 'input')) {
            checkGuardObject(guard, path, collector);
            return;
        }
    }
    collector.add('UI_SCHEMA_INVALID', path, 'Guard must be a boolean, a boolean expression, or an async guard object ({ key, expr?, input?, timeoutMs? }).');
}
function checkRedirect(redirect, path, collector) {
    if (typeof redirect === 'string') {
        if (redirect.length === 0)
            collector.add('ROUTER_UNKNOWN_REDIRECT', path, 'Redirect target must be non-empty.');
        return;
    }
    if (!isPlainObject(redirect)) {
        collector.add('ROUTER_UNKNOWN_REDIRECT', path, 'Redirect must be a string or { to, params?, query?, replace? }.');
        return;
    }
    for (const key of Object.keys(redirect)) {
        if (!REDIRECT_FIELD_SET.has(key))
            collector.add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown redirect field '${key}'.`);
    }
    if (typeof redirect.to !== 'string' || redirect.to.length === 0) {
        collector.add('ROUTER_UNKNOWN_REDIRECT', `${path}.to`, 'Redirect object requires a non-empty string to.');
    }
    if (Object.hasOwn(redirect, 'params'))
        checkValueOrExprMap(redirect.params, `${path}.params`, collector);
    if (Object.hasOwn(redirect, 'query'))
        checkValueOrExprMap(redirect.query, `${path}.query`, collector);
    if (Object.hasOwn(redirect, 'replace') && typeof redirect.replace !== 'boolean') {
        collector.add('ROUTER_UNKNOWN_REDIRECT', `${path}.replace`, 'Redirect replace must be a boolean.');
    }
}
function checkLayout(layout, path, ctx) {
    const { collector } = ctx;
    if (typeof layout === 'string') {
        if (!COMPONENT_TYPE_RE.test(layout)) {
            collector.add('ROUTER_LAYOUT_INVALID', path, 'Layout component type is invalid.');
            return;
        }
        checkLayoutManifestSlots(layout, 'default', null, path, ctx);
        return;
    }
    if (!isPlainObject(layout)) {
        collector.add('ROUTER_LAYOUT_INVALID', path, 'Layout must be a component type or { type, slot?, slots? }.');
        return;
    }
    for (const key of Object.keys(layout)) {
        if (!LAYOUT_FIELD_SET.has(key))
            collector.add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown layout field '${key}'.`);
    }
    if (typeof layout.type !== 'string' || !COMPONENT_TYPE_RE.test(layout.type)) {
        collector.add('ROUTER_LAYOUT_INVALID', `${path}.type`, 'Layout type must be a component type.');
    }
    const slot = Object.hasOwn(layout, 'slot') ? layout.slot : 'default';
    const slotExplicit = Object.hasOwn(layout, 'slot');
    if (typeof slot !== 'string' || !SLOT_NAME_RE.test(slot)) {
        collector.add('ROUTER_LAYOUT_INVALID', `${path}.slot`, 'Layout slot must match the slot-name grammar.');
    }
    const bindings = new Map();
    if (Object.hasOwn(layout, 'slots')) {
        if (!isPlainObject(layout.slots) || Object.keys(layout.slots).length === 0) {
            collector.add('ROUTER_LAYOUT_INVALID', `${path}.slots`, 'Layout slots must be a non-empty object.');
        }
        else {
            for (const [slotName, binding] of Object.entries(layout.slots)) {
                const bindingPath = `${path}.slots.${slotName}`;
                if (!SLOT_NAME_RE.test(slotName)) {
                    collector.add('ROUTER_LAYOUT_INVALID', bindingPath, 'Layout slot name is invalid.');
                }
                if (slotExplicit && typeof slot === 'string' && slotName === slot) {
                    collector.add('ROUTER_LAYOUT_INVALID', bindingPath, `Layout slot '${slotName}' collides with the content slot.`);
                }
                if (!isPlainObject(binding)) {
                    collector.add('ROUTER_LAYOUT_INVALID', bindingPath, 'Layout slot binding must be { $outlet } or { component, inputs? }.');
                    continue;
                }
                const hasOutlet = Object.hasOwn(binding, '$outlet');
                const hasComponent = Object.hasOwn(binding, 'component');
                if (hasOutlet && hasComponent) {
                    collector.add('ROUTER_LAYOUT_INVALID', bindingPath, 'Layout slot binding cannot combine $outlet and component.');
                    continue;
                }
                if (hasOutlet) {
                    for (const key of Object.keys(binding)) {
                        if (key !== '$outlet')
                            collector.add('UI_UNKNOWN_FIELD', `${bindingPath}.${key}`, `Unknown outlet binding field '${key}'.`);
                    }
                    if (typeof binding.$outlet !== 'string' || !SLOT_NAME_RE.test(binding.$outlet)) {
                        collector.add('ROUTER_LAYOUT_INVALID', `${bindingPath}.$outlet`, 'Outlet binding name is invalid.');
                    }
                    else {
                        const previous = bindings.get(slotName);
                        if (previous !== undefined && previous === binding.$outlet) {
                            collector.add('ROUTER_LAYOUT_INVALID', bindingPath, 'Duplicate layout slot binding target.');
                        }
                        bindings.set(slotName, binding.$outlet);
                    }
                    continue;
                }
                if (hasComponent) {
                    for (const key of Object.keys(binding)) {
                        if (key !== 'component' && key !== 'inputs') {
                            collector.add('UI_UNKNOWN_FIELD', `${bindingPath}.${key}`, `Unknown component binding field '${key}'.`);
                        }
                    }
                    if (typeof binding.component !== 'string' || !COMPONENT_TYPE_RE.test(binding.component)) {
                        collector.add('ROUTER_LAYOUT_INVALID', `${bindingPath}.component`, 'Layout binding component must be a component type.');
                    }
                    if (Object.hasOwn(binding, 'inputs')) {
                        checkValueOrExprMap(binding.inputs, `${bindingPath}.inputs`, collector);
                    }
                    continue;
                }
                collector.add('ROUTER_LAYOUT_INVALID', bindingPath, 'Layout slot binding must declare $outlet or component.');
            }
        }
    }
    if (typeof layout.type === 'string' && COMPONENT_TYPE_RE.test(layout.type) && typeof slot === 'string') {
        checkLayoutManifestSlots(layout.type, slot, isPlainObject(layout.slots) ? layout.slots : null, path, ctx);
    }
}
function checkLayoutManifestSlots(type, contentSlot, bindings, path, ctx) {
    const manifest = ctx.manifests.get(type);
    if (manifest === undefined || !isPlainObject(manifest.slots))
        return;
    const declared = new Set(['default']);
    const required = [];
    for (const [name, decl] of Object.entries(manifest.slots)) {
        declared.add(name);
        if (isPlainObject(decl) && decl.required === true)
            required.push(name);
    }
    if (!declared.has(contentSlot)) {
        ctx.collector.add('ROUTER_UNKNOWN_SLOT', `${path}.slot`, `Layout ${type} does not declare slot '${contentSlot}'.`);
    }
    const bound = new Set();
    if (bindings !== null) {
        for (const slotName of Object.keys(bindings)) {
            bound.add(slotName);
            if (!declared.has(slotName)) {
                ctx.collector.add('ROUTER_UNKNOWN_SLOT', `${path}.slots.${slotName}`, `Layout ${type} does not declare slot '${slotName}'.`);
            }
        }
    }
    for (const requiredSlot of required) {
        if (requiredSlot === contentSlot || bound.has(requiredSlot))
            continue;
        ctx.collector.add('ROUTER_SLOT_MISSING', `${path}.slots`, `Layout ${type} requires slot '${requiredSlot}'.`);
    }
}
function checkKeepAlive(value, path, collector) {
    if (typeof value === 'boolean')
        return;
    if (!isPlainObject(value)) {
        collector.add('ROUTER_KEEP_ALIVE_INVALID', path, 'keepAlive must be a boolean or { max?, evict?, scope? }.');
        return;
    }
    for (const key of Object.keys(value)) {
        if (!KEEP_ALIVE_FIELD_SET.has(key))
            collector.add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown keepAlive field '${key}'.`);
    }
    if (Object.hasOwn(value, 'max')) {
        const max = value.max;
        if (typeof max !== 'number' ||
            !Number.isInteger(max) ||
            max < KEEP_ALIVE_MIN_MAX ||
            max > KEEP_ALIVE_MAX_MAX) {
            collector.add('ROUTER_KEEP_ALIVE_INVALID', `${path}.max`, `keepAlive.max must be an integer in ${KEEP_ALIVE_MIN_MAX}..${KEEP_ALIVE_MAX_MAX}.`);
        }
    }
    if (Object.hasOwn(value, 'evict')) {
        if (typeof value.evict !== 'string' || !KEEP_ALIVE_EVICT_SET.has(value.evict)) {
            collector.add('ROUTER_KEEP_ALIVE_INVALID', `${path}.evict`, 'keepAlive.evict must be lru or fifo.');
        }
    }
    if (Object.hasOwn(value, 'scope')) {
        if (typeof value.scope !== 'string' || !KEEP_ALIVE_SCOPE_SET.has(value.scope)) {
            collector.add('ROUTER_KEEP_ALIVE_INVALID', `${path}.scope`, 'keepAlive.scope must be route or outlet.');
        }
    }
}
function checkTransition(value, path, collector) {
    if (typeof value === 'string') {
        if (!TRANSITION_TOKEN_SET.has(value)) {
            collector.add('ROUTER_TRANSITION_INVALID', path, 'Transition token is not in the closed token set.');
        }
        return;
    }
    if (!isPlainObject(value)) {
        collector.add('ROUTER_TRANSITION_INVALID', path, 'Transition must be a token or { name, duration, easing?, reducedMotion? }.');
        return;
    }
    for (const key of Object.keys(value)) {
        if (!TRANSITION_FIELD_SET.has(key))
            collector.add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown transition field '${key}'.`);
    }
    if (typeof value.name !== 'string' || !TRANSITION_NAME_SET.has(value.name)) {
        collector.add('ROUTER_TRANSITION_INVALID', `${path}.name`, 'Transition object name must be a non-none closed token.');
    }
    const duration = value.duration;
    if (typeof duration !== 'number' ||
        !Number.isFinite(duration) ||
        duration < TRANSITION_MIN_DURATION ||
        duration > TRANSITION_MAX_DURATION) {
        collector.add('ROUTER_TRANSITION_INVALID', `${path}.duration`, `Transition duration must be in ${TRANSITION_MIN_DURATION}..${TRANSITION_MAX_DURATION} ms.`);
    }
    if (Object.hasOwn(value, 'easing')) {
        if (typeof value.easing !== 'string' || !TRANSITION_EASING_SET.has(value.easing)) {
            collector.add('ROUTER_TRANSITION_INVALID', `${path}.easing`, 'Transition easing is not a closed enum value.');
        }
    }
    if (Object.hasOwn(value, 'reducedMotion')) {
        if (typeof value.reducedMotion !== 'string' || !REDUCED_MOTION_SET.has(value.reducedMotion)) {
            collector.add('ROUTER_TRANSITION_INVALID', `${path}.reducedMotion`, 'Transition reducedMotion is not a closed enum value.');
        }
    }
}
function checkRequirements(value, path, collector) {
    if (!isPlainObject(value)) {
        collector.add('ROUTER_REQUIREMENT_INVALID', path, 'requirements must be { dataSources: [...] }.');
        return;
    }
    for (const key of Object.keys(value)) {
        if (!REQUIREMENTS_FIELD_SET.has(key))
            collector.add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown requirements field '${key}'.`);
    }
    const list = value.dataSources;
    if (!Array.isArray(list) || list.length === 0) {
        collector.add('ROUTER_REQUIREMENT_INVALID', `${path}.dataSources`, 'requirements.dataSources must be a non-empty array.');
        return;
    }
    const seenKeys = new Set();
    list.forEach((entry, index) => {
        const entryPath = `${path}.dataSources[${index}]`;
        if (!isPlainObject(entry)) {
            collector.add('ROUTER_REQUIREMENT_INVALID', entryPath, 'Requirement descriptor must be an object.');
            return;
        }
        for (const key of Object.keys(entry)) {
            if (!REQUIREMENT_FIELD_SET.has(key)) {
                collector.add('UI_UNKNOWN_FIELD', `${entryPath}.${key}`, `Unknown requirement field '${key}'.`);
            }
        }
        if (typeof entry.key !== 'string' || !DATASOURCE_KEY_RE.test(entry.key)) {
            collector.add('ROUTER_REQUIREMENT_INVALID', `${entryPath}.key`, 'Requirement key must match the dataSource key grammar.');
        }
        else if (seenKeys.has(entry.key)) {
            collector.add('ROUTER_REQUIREMENT_INVALID', `${entryPath}.key`, `Duplicate requirement key '${entry.key}'.`);
        }
        else {
            seenKeys.add(entry.key);
        }
        if (typeof entry.source !== 'string' || entry.source.length === 0) {
            collector.add('ROUTER_REQUIREMENT_INVALID', `${entryPath}.source`, 'Requirement source must be a non-empty string.');
        }
        if (typeof entry.preload !== 'string' || !PRELOAD_SET.has(entry.preload)) {
            collector.add('ROUTER_REQUIREMENT_INVALID', `${entryPath}.preload`, 'Requirement preload must be ssr, client or both.');
        }
        if (Object.hasOwn(entry, 'params'))
            checkValueOrExprMap(entry.params, `${entryPath}.params`, collector);
        if (Object.hasOwn(entry, 'when')) {
            const when = entry.when;
            if (typeof when !== 'boolean')
                checkExpressionTyped(when, `${entryPath}.when`, collector);
        }
    });
}
function collectDocumentDataSources(documents, type) {
    if (documents === undefined)
        return null;
    const doc = documents[type];
    if (!isPlainObject(doc))
        return null;
    return isPlainObject(doc.dataSources) ? doc.dataSources : null;
}
function checkRequirementsAgainstDocuments(route, path, documents, add) {
    if (typeof route.to !== 'string')
        return;
    if (!isPlainObject(route.requirements) || !Array.isArray(route.requirements.dataSources))
        return;
    const declared = collectDocumentDataSources(documents, route.to);
    if (declared === null)
        return;
    route.requirements.dataSources.forEach((entry, index) => {
        if (!isPlainObject(entry) || typeof entry.key !== 'string')
            return;
        const docDeclaration = declared[entry.key];
        if (!isPlainObject(docDeclaration))
            return;
        const entryPath = `${path}.requirements.dataSources[${index}]`;
        if (typeof docDeclaration.source !== 'string' || docDeclaration.source !== entry.source) {
            add('ROUTER_DATA_SOURCE_CONFLICT', entryPath, `Requirement '${entry.key}' source conflicts with the document dataSource declaration.`);
            return;
        }
        const docParams = isPlainObject(docDeclaration.params) ? docDeclaration.params : {};
        const routeParams = isPlainObject(entry.params) ? entry.params : {};
        if (!deepEqual(docParams, routeParams)) {
            add('ROUTER_DATA_SOURCE_CONFLICT', `${entryPath}.params`, `Requirement '${entry.key}' params conflict with the document dataSource declaration.`);
        }
    });
}
/** Validates a RouterDocument or a standalone DocumentHead (schema + static semantic rules). */
export function validateRouter(input, options = {}) {
    const collector = createCollector();
    const add = collector.add;
    if (!isPlainObject(input)) {
        add('UI_SCHEMA_INVALID', '', 'RouterDocument/DocumentHead must be an object.');
        return collector.items;
    }
    const hasRouterKey = Array.isArray(input.routes) ||
        Object.hasOwn(input, 'name') ||
        Object.hasOwn(input, 'notFound') ||
        Object.hasOwn(input, 'forbidden') ||
        Object.hasOwn(input, 'errorBoundary') ||
        Object.hasOwn(input, 'meta');
    if (!hasRouterKey) {
        checkHeadDescriptor(input, '', true, add);
        return collector.items;
    }
    for (const key of Object.keys(input)) {
        if (!ROUTER_ROOT_FIELD_SET.has(key)) {
            add('UI_UNKNOWN_FIELD', key, `Unknown RouterDocument field '${key}'.`);
        }
    }
    if (typeof input.name !== 'string' || !DOCUMENT_NAME_RE.test(input.name)) {
        add('UI_SCHEMA_INVALID', 'name', 'RouterDocument name must match ^[a-z][a-z0-9-]*$.');
    }
    if (!Array.isArray(input.routes) || input.routes.length === 0) {
        add('UI_SCHEMA_INVALID', 'routes', 'RouterDocument routes must be a non-empty array.');
    }
    for (const field of ['notFound', 'forbidden', 'errorBoundary']) {
        if (Object.hasOwn(input, field)) {
            const value = input[field];
            if (typeof value !== 'string' || !COMPONENT_TYPE_RE.test(value)) {
                add('UI_SCHEMA_INVALID', field, `${field} must be a component type.`);
            }
        }
    }
    if (Object.hasOwn(input, 'head'))
        checkHeadDescriptor(input.head, 'head', false, add);
    if (Object.hasOwn(input, 'meta'))
        checkRouteMeta(input.meta, 'meta', add);
    const manifests = manifestSlotNames(options.manifests);
    const layoutCtx = { collector, manifests };
    const names = new Map();
    const patterns = new Set();
    const collected = [];
    const walkRoute = (route, path, parentPattern, chainParams) => {
        if (!isPlainObject(route)) {
            add('UI_SCHEMA_INVALID', path, 'Route must be an object.');
            return;
        }
        const isRoot = parentPattern === null;
        for (const key of Object.keys(route)) {
            if (!ROUTER_ROUTE_FIELD_SET.has(key)) {
                add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown route field '${key}'.`);
            }
        }
        let ownPath = null;
        if (typeof route.path !== 'string') {
            add('UI_SCHEMA_INVALID', `${path}.path`, 'Route path must be a string.');
        }
        else if (isRoot) {
            if (!ROOT_PATH_RE.test(route.path)) {
                add('UI_SCHEMA_INVALID', `${path}.path`, 'Root route path must match the absolute path grammar.');
            }
            else {
                ownPath = route.path;
            }
        }
        else if (route.path.startsWith('/')) {
            add('ROUTER_NESTED_INVALID', `${path}.path`, 'Child route path must be relative (no leading slash).');
        }
        else if (!CHILD_PATH_RE.test(route.path)) {
            add('ROUTER_NESTED_INVALID', `${path}.path`, 'Child route path is not a valid relative pattern.');
        }
        else {
            ownPath = route.path;
        }
        const nextParams = new Set(chainParams);
        let fullPath = null;
        if (ownPath !== null) {
            fullPath = isRoot
                ? normalizeFullPattern(ownPath)
                : joinChildPattern(parentPattern ?? '/', ownPath);
            if (ownPath !== '') {
                for (const segment of ownPath.split('/')) {
                    if (!segment.startsWith(':'))
                        continue;
                    const paramName = segment.slice(1);
                    if (nextParams.has(paramName)) {
                        add('ROUTER_DUPLICATE_ROUTE', `${path}.path`, `Parameter ':${paramName}' is repeated in the route chain.`);
                    }
                    nextParams.add(paramName);
                }
            }
            const patternKey = !isRoot && ownPath === '' ? `${fullPath}\u0000index:${parentPattern ?? ''}` : fullPath;
            if (patterns.has(patternKey)) {
                add('ROUTER_DUPLICATE_ROUTE', `${path}.path`, `Duplicate normalized route pattern '${fullPath}'.`);
            }
            else {
                patterns.add(patternKey);
            }
            collected.push({ route, path, fullPath, isRoot });
        }
        const hasTo = Object.hasOwn(route, 'to');
        const hasRedirect = Object.hasOwn(route, 'redirect');
        const hasChildren = Object.hasOwn(route, 'children');
        if (!hasTo && !hasRedirect && !hasChildren) {
            add('UI_SCHEMA_INVALID', path, 'Route requires at least one of to, redirect or children.');
        }
        if (hasTo) {
            if (typeof route.to !== 'string' || !COMPONENT_TYPE_RE.test(route.to)) {
                add('UI_SCHEMA_INVALID', `${path}.to`, 'Route to must be a component type.');
            }
        }
        if (Object.hasOwn(route, 'name')) {
            if (typeof route.name !== 'string' || !ROUTE_NAME_RE.test(route.name)) {
                add('UI_SCHEMA_INVALID', `${path}.name`, 'Route name must match ^[A-Za-z_][A-Za-z0-9_]*$.');
            }
            else {
                const existing = names.get(route.name);
                if (existing !== undefined) {
                    add('ROUTER_DUPLICATE_ROUTE', `${path}.name`, `Duplicate route name '${route.name}' (first at ${existing}).`);
                }
                else {
                    names.set(route.name, path);
                }
            }
        }
        if (Object.hasOwn(route, 'inputs'))
            checkValueOrExprMap(route.inputs, `${path}.inputs`, collector);
        if (Object.hasOwn(route, 'guard'))
            checkGuard(route.guard, `${path}.guard`, collector);
        if (hasRedirect)
            checkRedirect(route.redirect, `${path}.redirect`, collector);
        if (Object.hasOwn(route, 'layout'))
            checkLayout(route.layout, `${path}.layout`, layoutCtx);
        if (Object.hasOwn(route, 'outlet')) {
            const outlet = route.outlet;
            if (typeof outlet !== 'string' || !SLOT_NAME_RE.test(outlet)) {
                add('ROUTER_NESTED_INVALID', `${path}.outlet`, 'Route outlet must match the slot-name grammar.');
            }
            else if (isRoot && outlet !== 'default') {
                add('ROUTER_NESTED_INVALID', `${path}.outlet`, 'Root route outlet may only be omitted or "default".');
            }
        }
        if (Object.hasOwn(route, 'titleKey')) {
            if (typeof route.titleKey !== 'string' || route.titleKey.length === 0) {
                add('UI_SCHEMA_INVALID', `${path}.titleKey`, 'titleKey must be a non-empty string.');
            }
            if (isPlainObject(route.head) && Object.hasOwn(route.head, 'title')) {
                add('ROUTER_HEAD_CONFLICT', `${path}.head.title`, 'Route declares both titleKey and head.title.');
            }
        }
        if (Object.hasOwn(route, 'head'))
            checkHeadDescriptor(route.head, `${path}.head`, false, add);
        if (Object.hasOwn(route, 'keepAlive'))
            checkKeepAlive(route.keepAlive, `${path}.keepAlive`, collector);
        if (Object.hasOwn(route, 'transition'))
            checkTransition(route.transition, `${path}.transition`, collector);
        if (Object.hasOwn(route, 'requirements'))
            checkRequirements(route.requirements, `${path}.requirements`, collector);
        if (Object.hasOwn(route, 'errorBoundary')) {
            if (typeof route.errorBoundary !== 'string' || !COMPONENT_TYPE_RE.test(route.errorBoundary)) {
                add('UI_SCHEMA_INVALID', `${path}.errorBoundary`, 'errorBoundary must be a component type.');
            }
        }
        if (Object.hasOwn(route, 'meta'))
            checkRouteMeta(route.meta, `${path}.meta`, add);
        if (hasChildren) {
            if (!Array.isArray(route.children) || route.children.length === 0) {
                add('UI_SCHEMA_INVALID', `${path}.children`, 'Route children must be a non-empty array.');
            }
            else if (fullPath !== null) {
                route.children.forEach((child, index) => {
                    walkRoute(child, `${path}.children[${index}]`, fullPath, nextParams);
                });
            }
        }
    };
    if (Array.isArray(input.routes)) {
        input.routes.forEach((route, index) => walkRoute(route, `routes[${index}]`, null, new Set()));
    }
    for (const item of collected) {
        const redirect = item.route.redirect;
        const redirectPath = `${item.path}.redirect`;
        const targetName = (value) => {
            if (value.startsWith('/'))
                return;
            if (!names.has(value)) {
                add('ROUTER_UNKNOWN_ROUTE', redirectPath, `Redirect target '${value}' is not a declared route name.`);
            }
        };
        if (typeof redirect === 'string') {
            targetName(redirect);
        }
        else if (isPlainObject(redirect) && typeof redirect.to === 'string' && redirect.to.length > 0) {
            targetName(redirect.to);
        }
        checkRequirementsAgainstDocuments(item.route, item.path, options.documents, add);
    }
    const profileId = resolveProfileId(options.profile);
    if (profileId === 'email' || profileId === 'print') {
        add('PROFILE_ROUTER_UNSUPPORTED', undefined, `RouterDocument is not supported on the ${profileId} profile.`);
    }
    return collector.items;
}
