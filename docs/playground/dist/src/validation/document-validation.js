import { OPERATOR_SPECS } from '../expressions/operators.js';
import { isExpressionError } from '../expressions/errors.js';
import { isLiteralPrimitive } from '../expressions/ast.js';
import { parsePath } from '../expressions/path.js';
import { parseExpressionText } from '../expressions/text.js';
import { BUILTIN_MANIFESTS, INTERACTIVE_REQUIRES_LABEL } from '../components/builtin.js';
import { VALUE_TYPE_NAME_SET, matchesDeclaredType } from '../components/manifest.js';
import { sanitizeRawHtml, validateRawHtmlSource } from '../components/raw-html.js';
import { compileFieldRules, compileFormValidation } from '../form/rules.js';
import { resolveProfileManifest } from '../profile/manifest.js';
import { diagnosticSeverity, diagnosticSource, hasForbiddenSegment, isPlainLiteralObject, isPlainObject, isWrapper, parsePathRoot, secondSegment, } from './common.js';
import { DEFAULT_TOKENS, styleGate } from '../style/index.js';
import { parseClassName } from '../style/classname.js';
import { validateStyleNode } from '../style/validate.js';
const SCOPE_ROOTS = ['values', 'meta', 'data', 'services', 'permissions', 'args'];
const RESERVED_NAMES = new Set([
    ...SCOPE_ROOTS,
    '$self',
    '$parent',
    '$root',
    '$index',
    'math',
    'string',
    'array',
    'date',
    'format',
    'validate',
    'types',
    'i18n',
    'object',
]);
const RESERVED_ARGS = new Set(['event', 'value', 'result', 'route']);
const META_RESERVED = new Set(['mode', 'locale', 'dir', 'errors', 'touched', 'pending', 'data']);
const DOCUMENT_FIELDS = new Set([
    'name',
    'description',
    'inputs',
    'slots',
    'state',
    'dataSources',
    'uses',
    'logic',
    'root',
]);
const COMPONENT_NODE_FIELDS = new Set([
    'type',
    'version',
    'id',
    'props',
    'events',
    'children',
    'slots',
    'a11y',
    'style',
    'className',
]);
const COMPONENT_TYPE_RE = /^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)+$/;
const DOCUMENT_NAME_RE = /^[a-z][a-z0-9-]*$/;
const SLOT_ARG_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const DANGEROUS_NAMES = new Set(['__proto__', 'prototype', 'constructor']);
const ACTION_TYPES = new Set([
    'operation',
    'model',
    'url',
    'local',
    'handler',
    'ref',
    'command',
]);
const EFFECT_TYPES = new Set([
    'setValue',
    'setMeta',
    'setError',
    'resetForm',
    'refreshDataSource',
    'invalidateKey',
    'toast',
    'navigate',
    'emit',
    'focus',
    'scrollTo',
    'measure',
]);
const DATA_SOURCE_FIELDS = new Set([
    'source',
    'params',
    'when',
    'onStart',
    'onSuccess',
    'onError',
    'onSettled',
]);
const USES_FIELDS = new Set(['path', 'version', 'sha256']);
const LOGIC_MODULE_FIELDS = new Set([
    'version',
    'label',
    'description',
    'deprecated',
    'computed',
    'handlers',
]);
const FORBIDDEN_STEP_KEYS = [
    'while',
    'try',
    'catch',
    'finally',
    'throw',
    'break',
    'continue',
    'await',
    'yield',
];
const LOGIC_SEMVER_RE = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const ARGS_REF_RE = /\bargs\.([A-Za-z_$][A-Za-z0-9_$]*)/g;
function hasOwnValue(record, key) {
    return Object.hasOwn(record, key) && record[key] !== undefined;
}
export { DEFAULT_TOKENS } from '../style/catalog.js';
const EXPR_KINDS = new Set(['literal', 'path', 'op', 'call', 'if']);
const OPERATOR_ARITY = new Map(OPERATOR_SPECS.map((spec) => [spec.op, [spec.minArgs, spec.maxArgs]]));
const BUILTIN_NAMESPACES = new Set([
    'math',
    'string',
    'array',
    'date',
    'format',
    'validate',
    'types',
    'i18n',
    'object',
]);
const BUILTIN_INFO = {
    'ui/text': { events: [], props: {}, commands: {} },
    'ui/heading': { events: [], props: {}, commands: {} },
    'ui/alert': { events: [], props: {}, commands: {} },
    'ui/badge': { events: [], props: {}, commands: {} },
    'ui/card': { events: [], props: {}, commands: {} },
    'ui/spinner': { events: [], props: {}, commands: {} },
    'ui/raw-html': { events: [], props: { html: { bindable: false } }, commands: {} },
    'ui/form': { events: ['submit'], props: {}, commands: {} },
    'ui/button': {
        events: ['press'],
        props: {},
        commands: { focus: { params: {} }, blur: { params: {} } },
    },
    'ui/input-text': {
        events: ['change'],
        props: {
            name: { bindable: false },
            value: { bindable: true },
            disabled: { bindable: true },
            readOnly: { bindable: true },
            required: { bindable: true },
        },
        commands: { focus: {}, blur: {}, reset: {}, validate: {} },
    },
    'ui/input-number': {
        events: ['change'],
        props: {
            name: { bindable: false },
            value: { bindable: true },
            disabled: { bindable: true },
            readOnly: { bindable: true },
            required: { bindable: true },
        },
        commands: { focus: {}, blur: {}, reset: {}, validate: {} },
    },
    'ui/input-boolean': {
        events: ['change'],
        props: {
            name: { bindable: false },
            value: { bindable: true },
            disabled: { bindable: true },
            readOnly: { bindable: true },
            required: { bindable: true },
        },
        commands: { focus: {}, blur: {}, reset: {}, validate: {} },
    },
    'ui/textarea': {
        events: ['change'],
        props: {
            name: { bindable: false },
            value: { bindable: true },
            disabled: { bindable: true },
            readOnly: { bindable: true },
            required: { bindable: true },
        },
        commands: { focus: {}, blur: {}, reset: {}, validate: {} },
    },
    'ui/select': {
        events: ['change'],
        props: {
            name: { bindable: false },
            value: { bindable: true },
            disabled: { bindable: true },
            readOnly: { bindable: true },
            required: { bindable: true },
        },
        commands: { focus: {}, blur: {}, reset: {}, validate: {} },
    },
    'ui/dialog': {
        events: ['close'],
        props: { open: { bindable: true } },
        commands: { focus: {}, close: {} },
    },
};
function normalizeManifestInfo(manifest) {
    if (!isPlainObject(manifest))
        return null;
    const events = Array.isArray(manifest.events)
        ? manifest.events.filter((item) => typeof item === 'string')
        : isPlainObject(manifest.events)
            ? Object.keys(manifest.events)
            : null;
    const props = isPlainObject(manifest.props) ? manifest.props : {};
    let commands = null;
    if (isPlainObject(manifest.commands)) {
        commands = {};
        for (const [name, decl] of Object.entries(manifest.commands)) {
            const params = isPlainObject(decl) && isPlainObject(decl.params) ? Object.keys(decl.params) : [];
            commands[name] = { params };
        }
    }
    else if (Array.isArray(manifest.commands)) {
        commands = {};
        for (const name of manifest.commands) {
            if (typeof name === 'string')
                commands[name] = { params: [] };
        }
    }
    return {
        events,
        props,
        commands,
        profiles: Array.isArray(manifest.profiles)
            ? manifest.profiles.filter((item) => typeof item === 'string')
            : null,
        raw: manifest,
    };
}
function paramsOf(decl) {
    if (isPlainObject(decl) && Array.isArray(decl.params)) {
        return decl.params.filter((item) => typeof item === 'string');
    }
    return [];
}
function readPropDecl(raw) {
    if (typeof raw === 'string') {
        return VALUE_TYPE_NAME_SET.has(raw)
            ? { type: raw, required: false, bindable: false }
            : null;
    }
    if (!isPlainObject(raw))
        return null;
    const type = typeof raw.type === 'string' && VALUE_TYPE_NAME_SET.has(raw.type) ? raw.type : 'any';
    return {
        type,
        required: raw.required === true,
        bindable: raw.bindable === true,
    };
}
function buildRawManifestInfo(manifest) {
    if (!isPlainObject(manifest))
        return null;
    const props = {};
    if (isPlainObject(manifest.props)) {
        for (const [name, decl] of Object.entries(manifest.props)) {
            const info = readPropDecl(decl);
            if (info !== null)
                props[name] = info;
        }
    }
    const slots = {};
    if (isPlainObject(manifest.slots)) {
        for (const [name, decl] of Object.entries(manifest.slots)) {
            if (!isPlainObject(decl))
                continue;
            slots[name] = {
                required: decl.required === true,
                accept: isPlainObject(decl.accept) ? decl.accept : null,
            };
        }
    }
    const events = {};
    if (isPlainObject(manifest.events)) {
        for (const [name, decl] of Object.entries(manifest.events)) {
            const payload = isPlainObject(decl) && isPlainObject(decl.payload)
                ? Object.fromEntries(Object.entries(decl.payload).filter((entry) => typeof entry[1] === 'string'))
                : null;
            events[name] = { payload };
        }
    }
    return {
        props,
        slots,
        events,
        profiles: Array.isArray(manifest.profiles)
            ? manifest.profiles.filter((item) => typeof item === 'string')
            : null,
    };
}
function findCompositeDocument(manifest, documents) {
    if (!isPlainObject(manifest) || typeof manifest.type !== 'string')
        return null;
    const type = manifest.type;
    const candidates = [];
    if (Object.hasOwn(documents, type))
        candidates.push(documents[type]);
    if (typeof manifest.version === 'string') {
        const key = `${type}@${manifest.version}`;
        if (Object.hasOwn(documents, key))
            candidates.push(documents[key]);
    }
    if (typeof manifest.source === 'string') {
        if (Object.hasOwn(documents, manifest.source))
            candidates.push(documents[manifest.source]);
        const base = manifest.source.replace(/\.json$/, '');
        if (Object.hasOwn(documents, base))
            candidates.push(documents[base]);
    }
    for (const candidate of candidates) {
        if (isPlainObject(candidate) && isPlainObject(candidate.root))
            return candidate;
    }
    const nameSegment = type.split('/').pop();
    for (const candidate of Object.values(documents)) {
        if (!isPlainObject(candidate))
            continue;
        if (candidate.name === nameSegment && isPlainObject(candidate.root))
            return candidate;
    }
    return null;
}
function compositeDocumentRawInfo(base, compDoc, manifest) {
    const props = {};
    if (isPlainObject(compDoc.inputs)) {
        for (const [name, decl] of Object.entries(compDoc.inputs)) {
            if (!isPlainObject(decl))
                continue;
            const type = typeof decl.type === 'string' && VALUE_TYPE_NAME_SET.has(decl.type) ? decl.type : 'any';
            props[name] = { type, required: decl.required === true, bindable: decl.bindable === true };
        }
    }
    const slots = {};
    if (isPlainObject(compDoc.slots)) {
        for (const [name, decl] of Object.entries(compDoc.slots)) {
            if (!isPlainObject(decl))
                continue;
            slots[name] = {
                required: decl.required === true,
                accept: isPlainObject(decl.accept) ? decl.accept : null,
            };
        }
    }
    const events = { ...(base?.events ?? {}) };
    if (isPlainObject(manifest.events)) {
        for (const [name, decl] of Object.entries(manifest.events)) {
            if (Object.hasOwn(events, name))
                continue;
            const payload = isPlainObject(decl) && isPlainObject(decl.payload)
                ? Object.fromEntries(Object.entries(decl.payload).filter((entry) => typeof entry[1] === 'string'))
                : null;
            events[name] = { payload };
        }
    }
    const profiles = base?.profiles ??
        (Array.isArray(manifest.profiles)
            ? manifest.profiles.filter((item) => typeof item === 'string')
            : null);
    return { props, slots, events, profiles };
}
export function validateDocument(doc, options = {}) {
    const findings = [];
    const seen = new Set();
    const add = (code, path, message) => {
        const key = `${code}|${path ?? ''}`;
        if (seen.has(key))
            return;
        seen.add(key);
        const diagnostic = {
            code,
            message: message ?? `ui-json diagnostic ${code}.`,
            severity: diagnosticSeverity(code),
            source: diagnosticSource(code),
        };
        if (path !== undefined)
            diagnostic.path = path;
        findings.push(diagnostic);
    };
    if (!isPlainObject(doc))
        return findings;
    const { manifests = {}, documents = {}, tokens = null } = options;
    const manifestInput = options.profileManifest ?? options.manifest ?? null;
    const manifest = manifestInput === null && options.profile !== undefined
        ? resolveProfileManifest(options.profile).manifest
        : manifestInput;
    const rawHtmlAllowlist = options.rawHtmlAllowlist;
    const modules = options.modules ?? options.logicModules ?? {};
    const tokenSet = tokens === null ? DEFAULT_TOKENS : tokens instanceof Set ? tokens : new Set(tokens);
    const profileCaps = isPlainObject(manifest) && isPlainObject(manifest.capabilities) ? manifest.capabilities : null;
    const styleGateValue = styleGate(isPlainObject(manifest) && typeof manifest.profile === 'string' ? manifest.profile : null, manifest);
    for (const key of Object.keys(doc)) {
        if (!DOCUMENT_FIELDS.has(key))
            add('UI_UNKNOWN_FIELD', key, `Unknown document field '${key}'.`);
    }
    if (typeof doc.name !== 'string' || !DOCUMENT_NAME_RE.test(doc.name)) {
        add('UI_SCHEMA_INVALID', 'name', 'Document name must match ^[a-z][a-z0-9-]*$.');
    }
    if (!Object.hasOwn(doc, 'root')) {
        add('UI_SCHEMA_INVALID', 'root', 'Document requires root.');
    }
    else if (Array.isArray(doc.root) && doc.root.length === 0) {
        add('UI_SCHEMA_INVALID', 'root', 'Root array must not be empty.');
    }
    if (hasOwnValue(doc, 'slots')) {
        if (!isPlainObject(doc.slots)) {
            add('UI_SCHEMA_INVALID', 'slots', 'slots must be an object.');
        }
        else {
            for (const [slotName, decl] of Object.entries(doc.slots)) {
                if (!isPlainObject(decl))
                    continue;
                if (!Object.hasOwn(decl, 'accept'))
                    continue;
                const accept = decl.accept;
                if (!isPlainObject(accept) || Object.keys(accept).length === 0) {
                    add('UI_SCHEMA_INVALID', `slots.${slotName}.accept`, 'accept must be a non-empty object.');
                    continue;
                }
                for (const [argName, argDecl] of Object.entries(accept)) {
                    const argPath = `slots.${slotName}.accept.${argName}`;
                    if (!SLOT_ARG_NAME_RE.test(argName) ||
                        RESERVED_ARGS.has(argName) ||
                        RESERVED_NAMES.has(argName) ||
                        DANGEROUS_NAMES.has(argName)) {
                        add('UI_SCHEMA_INVALID', argPath, `Invalid slot argument name '${argName}'.`);
                    }
                    if (!isPlainObject(argDecl)) {
                        add('UI_SCHEMA_INVALID', argPath, 'Slot argument declaration must be an object.');
                    }
                    else if (typeof argDecl.type !== 'string' || !VALUE_TYPE_NAME_SET.has(argDecl.type)) {
                        add('UI_SCHEMA_INVALID', `${argPath}.type`, 'Slot argument type is invalid.');
                    }
                }
            }
        }
    }
    if (hasOwnValue(doc, 'dataSources')) {
        if (!isPlainObject(doc.dataSources)) {
            add('UI_SCHEMA_INVALID', 'dataSources', 'dataSources must be an object.');
        }
        else {
            for (const [key, decl] of Object.entries(doc.dataSources)) {
                if (!isPlainObject(decl)) {
                    add('UI_SCHEMA_INVALID', `dataSources.${key}`, 'DataSource declaration must be an object.');
                    continue;
                }
                for (const field of Object.keys(decl)) {
                    if (!DATA_SOURCE_FIELDS.has(field)) {
                        add('UI_UNKNOWN_FIELD', `dataSources.${key}.${field}`, `Unknown dataSource field '${field}'.`);
                    }
                }
                if (typeof decl.source !== 'string') {
                    add('UI_SCHEMA_INVALID', `dataSources.${key}.source`, 'DataSource requires a source string.');
                }
            }
        }
    }
    if (hasOwnValue(doc, 'inputs')) {
        if (!isPlainObject(doc.inputs)) {
            add('UI_SCHEMA_INVALID', 'inputs', 'inputs must be an object.');
        }
        else {
            for (const [key, decl] of Object.entries(doc.inputs)) {
                if (RESERVED_ARGS.has(key)) {
                    add('UI_SCHEMA_INVALID', `inputs.${key}`, `Input name '${key}' is reserved.`);
                }
                else if (isPlainObject(decl)) {
                    if (typeof decl.type !== 'string' || !VALUE_TYPE_NAME_SET.has(decl.type)) {
                        add('UI_SCHEMA_INVALID', `inputs.${key}.type`, 'Input type is invalid.');
                    }
                }
            }
        }
    }
    if (hasOwnValue(doc, 'uses')) {
        if (!isPlainObject(doc.uses)) {
            add('UI_SCHEMA_INVALID', 'uses', 'uses must be an object.');
        }
        else {
            for (const [alias, entry] of Object.entries(doc.uses)) {
                if (!isPlainObject(entry))
                    continue;
                for (const field of Object.keys(entry)) {
                    if (!USES_FIELDS.has(field)) {
                        add('UI_UNKNOWN_FIELD', `uses.${alias}.${field}`, `Unknown uses field '${field}'.`);
                    }
                }
                if (typeof entry.path !== 'string') {
                    add('UI_SCHEMA_INVALID', `uses.${alias}.path`, 'uses entry requires path.');
                    continue;
                }
                if (/^[a-z][a-zA-Z0-9_-]*::/.test(entry.path)) {
                    if (typeof entry.version !== 'string' ||
                        !LOGIC_SEMVER_RE.test(entry.version) ||
                        typeof entry.sha256 !== 'string' ||
                        !SHA256_RE.test(entry.sha256)) {
                        add('UI_SCHEMA_INVALID', `uses.${alias}`, 'Cross-module uses entry requires exact version and sha256.');
                    }
                }
                if (!/^(?:[a-z][a-zA-Z0-9_-]*::)?(?:logic@)?[a-z0-9][a-z0-9/_-]*$/.test(entry.path)) {
                    add('UI_SCHEMA_INVALID', `uses.${alias}.path`, 'uses path must be logic@<path> or <module>::<path>.');
                }
            }
        }
    }
    if (hasOwnValue(doc, 'logic') && isPlainObject(doc.logic)) {
        const logicModule = doc.logic;
        if (options.logicModule === true) {
            for (const field of Object.keys(logicModule)) {
                if (!LOGIC_MODULE_FIELDS.has(field)) {
                    add('LOGIC_SCHEMA_INVALID', `logic.${field}`, `Unknown logic module field '${field}'.`);
                }
            }
            if (typeof logicModule.version !== 'string' || !LOGIC_SEMVER_RE.test(logicModule.version)) {
                add('LOGIC_SCHEMA_INVALID', 'logic.version', 'Logic module requires an exact semver version.');
            }
        }
        else {
            for (const field of Object.keys(logicModule)) {
                if (field !== 'computed' && field !== 'handlers') {
                    add('UI_UNKNOWN_FIELD', `logic.${field}`, `Unknown inline logic field '${field}'.`);
                }
            }
        }
    }
    const docInputs = isPlainObject(doc.inputs) ? doc.inputs : {};
    const docSlots = isPlainObject(doc.slots) ? doc.slots : {};
    const docDataSources = isPlainObject(doc.dataSources) ? doc.dataSources : {};
    const uses = isPlainObject(doc.uses) ? doc.uses : {};
    const aliasNames = new Set(Object.keys(uses));
    const aliasModules = new Map();
    for (const [alias, entry] of Object.entries(uses)) {
        const rawPath = isPlainObject(entry) && typeof entry.path === 'string' ? entry.path : '';
        const localPath = rawPath.replace(/^[a-z][a-zA-Z0-9_-]*::/, '').replace(/^logic@/, '');
        const mod = modules[localPath] ?? modules[rawPath];
        const modRecord = isPlainObject(mod) ? mod : null;
        aliasModules.set(alias, {
            module: modRecord,
            computed: modRecord !== null && isPlainObject(modRecord.computed) ? modRecord.computed : {},
            handlers: modRecord !== null && isPlainObject(modRecord.handlers) ? modRecord.handlers : {},
        });
    }
    let compositeDocManifest = null;
    for (const candidate of Object.values(manifests)) {
        if (!isPlainObject(candidate) || candidate.tier !== 'composite')
            continue;
        if (typeof candidate.type !== 'string')
            continue;
        const nameSegment = candidate.type.split('/').pop();
        if (nameSegment === doc.name) {
            compositeDocManifest = candidate;
            break;
        }
    }
    const manifestInfoCache = new Map();
    const infoForType = (type) => {
        if (manifestInfoCache.has(type))
            return manifestInfoCache.get(type) ?? null;
        let info = null;
        if (Object.hasOwn(BUILTIN_INFO, type)) {
            const builtin = BUILTIN_INFO[type];
            info = normalizeManifestInfo({
                events: builtin.events,
                props: builtin.props,
                commands: builtin.commands,
            });
        }
        else if (Object.hasOwn(manifests, type)) {
            const manifestEntry = manifests[type];
            info = normalizeManifestInfo(manifestEntry);
            if (info !== null && isPlainObject(manifestEntry) && manifestEntry.tier === 'composite') {
                const compositeDoc = findCompositeDocument(manifestEntry, documents);
                if (compositeDoc !== null) {
                    const compositeProps = {};
                    if (isPlainObject(compositeDoc.inputs)) {
                        for (const [name, decl] of Object.entries(compositeDoc.inputs)) {
                            if (!isPlainObject(decl))
                                continue;
                            compositeProps[name] = {
                                type: typeof decl.type === 'string' ? decl.type : 'any',
                                bindable: decl.bindable === true,
                            };
                        }
                    }
                    info = { ...info, props: compositeProps };
                }
            }
        }
        manifestInfoCache.set(type, info);
        return info;
    };
    const rawManifestCache = new Map();
    const rawInfoForType = (type) => {
        if (rawManifestCache.has(type))
            return rawManifestCache.get(type) ?? null;
        const manifestEntry = Object.hasOwn(manifests, type) ? manifests[type] : null;
        const source = manifestEntry !== null
            ? manifestEntry
            : Object.hasOwn(BUILTIN_MANIFESTS, type)
                ? BUILTIN_MANIFESTS[type]
                : null;
        let info = buildRawManifestInfo(source);
        if (manifestEntry !== null && isPlainObject(manifestEntry) && manifestEntry.tier === 'composite') {
            const compositeDoc = findCompositeDocument(manifestEntry, documents);
            if (compositeDoc !== null) {
                info = compositeDocumentRawInfo(info, compositeDoc, manifestEntry);
            }
        }
        rawManifestCache.set(type, info);
        return info;
    };
    const inline = isPlainObject(doc.logic) ? doc.logic : {};
    const computed = isPlainObject(inline.computed) && Object.keys(inline.computed).length > 0 ? inline.computed : {};
    const handlers = isPlainObject(inline.handlers) && Object.keys(inline.handlers).length > 0 ? inline.handlers : {};
    const computedNames = new Set(Object.keys(computed));
    const handlerNames = new Set(Object.keys(handlers));
    const logicNames = new Set([...computedNames, ...handlerNames]);
    const addLogicName = (name, kind, p) => {
        const other = kind === 'computed' ? handlerNames : computedNames;
        if (other.has(name) && p.endsWith(`.${name}`))
            add('LOGIC_NAME_DUPLICATE', `logic.${name}`);
        if (RESERVED_NAMES.has(name) || aliasNames.has(name))
            add('LOGIC_NAME_SHADOWED', p);
    };
    for (const name of computedNames)
        addLogicName(name, 'computed', `logic.computed.${name}`);
    for (const name of handlerNames)
        addLogicName(name, 'handler', `logic.handlers.${name}`);
    const checkExprAst = (expr, p) => {
        if (!isPlainObject(expr) || typeof expr.kind !== 'string' || !EXPR_KINDS.has(expr.kind))
            return;
        if (expr.kind === 'literal') {
            if (!Object.hasOwn(expr, 'value') || !isLiteralPrimitive(expr.value)) {
                add('EXPR_LITERAL_INVALID', p, 'Literal value must be a JSON primitive.');
            }
            return;
        }
        if (expr.kind === 'path') {
            const parsedPath = parsePath(expr.path);
            if (!parsedPath.ok)
                add('EXPR_PATH_MALFORMED', p, parsedPath.message);
            return;
        }
        if (expr.kind === 'op') {
            if (typeof expr.op !== 'string' || !OPERATOR_ARITY.has(expr.op)) {
                add('EXPR_OP_ARITY', p);
            }
            else if (Array.isArray(expr.args)) {
                const [min, max] = OPERATOR_ARITY.get(expr.op) ?? [0, null];
                if (expr.args.length < min || (max !== null && expr.args.length > max)) {
                    add('EXPR_OP_ARITY', p);
                }
            }
            if (Array.isArray(expr.args)) {
                expr.args.forEach((arg, index) => checkExprAst(arg, `${p}.args[${index}]`));
            }
            return;
        }
        if (expr.kind === 'if') {
            checkExprAst(expr.test, `${p}.test`);
            checkExprAst(expr.then, `${p}.then`);
            checkExprAst(expr.else, `${p}.else`);
            return;
        }
        if (expr.kind !== 'call')
            return;
        if (Array.isArray(expr.args)) {
            expr.args.forEach((arg, index) => checkExprAst(arg, `${p}.args[${index}]`));
        }
        if (typeof expr.fn !== 'string')
            return;
        const argc = Array.isArray(expr.args) ? expr.args.length : 0;
        const dot = expr.fn.indexOf('.');
        if (dot === -1) {
            if (computedNames.has(expr.fn)) {
                const decl = computed[expr.fn];
                const params = isPlainObject(decl) && Array.isArray(decl.params) ? decl.params.length : 0;
                if (argc !== params)
                    add('LOGIC_ARITY_MISMATCH', p);
            }
            else if (handlerNames.has(expr.fn)) {
                add('LOGIC_REF_KIND_MISMATCH', p);
            }
            return;
        }
        const alias = expr.fn.slice(0, dot);
        const rest = expr.fn.slice(dot + 1);
        if (BUILTIN_NAMESPACES.has(alias) || !aliasNames.has(alias))
            return;
        if (rest.includes('.')) {
            add('LOGIC_REF_UNRESOLVED', p);
            return;
        }
        const aliasInfo = aliasModules.get(alias);
        if (!aliasInfo || !aliasInfo.module) {
            add('LOGIC_REF_UNRESOLVED', p);
            return;
        }
        if (Object.hasOwn(aliasInfo.handlers, rest)) {
            add('LOGIC_REF_KIND_MISMATCH', p);
            return;
        }
        const decl = aliasInfo.computed[rest];
        if (!isPlainObject(decl)) {
            add('LOGIC_REF_UNRESOLVED', p);
            return;
        }
        const params = Array.isArray(decl.params) ? decl.params.length : 0;
        if (argc !== params)
            add('LOGIC_ARITY_MISMATCH', p);
    };
    const checkExprTyped = (value, p) => {
        if (value === undefined)
            return;
        if (typeof value === 'boolean')
            return;
        if (typeof value === 'string') {
            try {
                parseExpressionText(value);
            }
            catch (error) {
                if (isExpressionError(error))
                    add(error.code, p, error.message);
                else
                    add('EXPR_TEXT_SYNTAX', p, 'Expression text is invalid.');
            }
            return;
        }
        if (isPlainObject(value) && typeof value.kind === 'string') {
            if (!EXPR_KINDS.has(value.kind)) {
                add('EXPR_NODE_INVALID', p, `Unknown expression node kind '${value.kind}'.`);
                return;
            }
            checkExprAst(value, p);
            return;
        }
        add('UI_VALUE_INVALID', p, 'Expression position must be an expression or boolean.');
    };
    const resolveHandlerRef = (ref, p) => {
        if (typeof ref !== 'string')
            return null;
        const dot = ref.indexOf('.');
        if (dot === -1) {
            if (handlerNames.has(ref))
                return { params: paramsOf(handlers[ref]) };
            if (computedNames.has(ref)) {
                add('LOGIC_REF_KIND_MISMATCH', p);
                return null;
            }
            add('LOGIC_REF_UNRESOLVED', p);
            return null;
        }
        const alias = ref.slice(0, dot);
        const name = ref.slice(dot + 1);
        if (!aliasNames.has(alias)) {
            add('LOGIC_REF_UNRESOLVED', p);
            return null;
        }
        if (name.includes('.')) {
            add('LOGIC_REF_UNRESOLVED', p);
            return null;
        }
        const aliasInfo = aliasModules.get(alias);
        if (!aliasInfo || !aliasInfo.module) {
            add('LOGIC_REF_UNRESOLVED', p);
            return null;
        }
        if (Object.hasOwn(aliasInfo.computed, name)) {
            add('LOGIC_REF_KIND_MISMATCH', p);
            return null;
        }
        const decl = aliasInfo.handlers[name];
        if (!isPlainObject(decl)) {
            add('LOGIC_REF_UNRESOLVED', p);
            return null;
        }
        return { params: paramsOf(decl) };
    };
    const checkInputArity = (params, input, p, code) => {
        if (input === undefined)
            return;
        if (params.length === 0) {
            add(code, p);
            return;
        }
        if (params.length > 1) {
            if (!isPlainLiteralObject(input)) {
                add(code, p);
                return;
            }
            const keys = Object.keys(input);
            const expected = new Set(params);
            if (keys.length !== expected.size || keys.some((key) => !expected.has(key))) {
                add(code, p);
            }
        }
    };
    const collectValueWrappers = (value, p) => {
        if (Array.isArray(value)) {
            value.forEach((item, index) => collectValueWrappers(item, `${p}[${index}]`));
            return;
        }
        if (!isPlainObject(value))
            return;
        const keys = Object.keys(value);
        const wrapperKeys = keys.filter((key) => key === '$expr' || key === '$bind' || key === '$literal');
        if (wrapperKeys.length > 1) {
            add('UI_VALUE_WRAPPER_CONFLICT', p, 'Value wrapper declares multiple kinds.');
            return;
        }
        if (wrapperKeys.length === 1) {
            if (keys.length > 1) {
                add('UI_VALUE_WRAPPER_CONFLICT', p, 'Value wrapper must not be mixed with other keys.');
                return;
            }
            if (Object.hasOwn(value, '$expr'))
                checkExprTyped(value.$expr, p);
            return;
        }
        if (keys.some((key) => key.startsWith('$'))) {
            add('UI_VALUE_INVALID', p, 'Unknown dollar-prefixed key in value position.');
            return;
        }
        if (typeof value.kind === 'string' && EXPR_KINDS.has(value.kind)) {
            add('UI_VALUE_INVALID', p, 'Bare expression AST in value position; use $expr.');
            return;
        }
        for (const [key, child] of Object.entries(value)) {
            collectValueWrappers(child, `${p}.${key}`);
        }
    };
    const nodeIdMap = new Map();
    const idOccurrences = new Map();
    const effectListPaths = (effects, p) => {
        if (!Array.isArray(effects))
            return;
        effects.forEach((effect, index) => checkEffect(effect, `${p}[${index}]`));
    };
    const checkActionDescriptor = (action, p) => {
        const type = action.type;
        if (typeof type !== 'string' || !ACTION_TYPES.has(type)) {
            add('UI_SCHEMA_INVALID', `${p}.type`, `Unknown action type '${String(type)}'.`);
        }
        if (profileCaps !== null && Array.isArray(profileCaps.actions)) {
            const actions = profileCaps.actions.filter((item) => typeof item === 'string');
            if (type === 'command') {
                if (!actions.includes('command'))
                    add('PROFILE_COMMAND_UNSUPPORTED', `${p}.type`);
            }
            else if (typeof type === 'string' && !actions.includes(type)) {
                add('PROFILE_ACTION_UNSUPPORTED', `${p}.type`);
            }
        }
        switch (type) {
            case 'operation':
                collectValueWrappers(action.input, `${p}.input`);
                break;
            case 'model':
                collectValueWrappers(action.id, `${p}.id`);
                collectValueWrappers(action.payload, `${p}.payload`);
                break;
            case 'url':
                collectValueWrappers(action.headers, `${p}.headers`);
                collectValueWrappers(action.body, `${p}.body`);
                break;
            case 'local':
                effectListPaths(action.effects, `${p}.effects`);
                break;
            case 'handler':
                collectValueWrappers(action.input, `${p}.input`);
                break;
            case 'ref': {
                const resolved = resolveHandlerRef(action.ref, `${p}.ref`);
                collectValueWrappers(action.input, `${p}.input`);
                if (resolved) {
                    checkInputArity(resolved.params, action.input, `${p}.input`, 'LOGIC_ARITY_MISMATCH');
                }
                break;
            }
            case 'command': {
                collectValueWrappers(action.input, `${p}.input`);
                collectValueWrappers(action.itemKey, `${p}.itemKey`);
                const target = action.target;
                const targetInfo = typeof target === 'string' ? nodeIdMap.get(target) : undefined;
                if (targetInfo === undefined) {
                    add('UI_COMMAND_TARGET_UNKNOWN', `${p}.target`);
                    break;
                }
                const info = infoForType(targetInfo.type);
                if (info !== null && info.commands !== null) {
                    const decl = info.commands[typeof action.command === 'string' ? action.command : ''];
                    if (decl === undefined)
                        add('UI_COMMAND_UNKNOWN', `${p}.command`);
                    else
                        checkInputArity(decl.params, action.input, `${p}.input`, 'UI_COMMAND_INPUT_INVALID');
                }
                break;
            }
            default:
                break;
        }
        effectListPaths(action.onSuccess, `${p}.onSuccess`);
        effectListPaths(action.onError, `${p}.onError`);
    };
    const checkActionItem = (item, p) => {
        if (Array.isArray(item)) {
            item.forEach((entry, index) => checkActionItem(entry, `${p}[${index}]`));
            return;
        }
        if (!isPlainObject(item))
            return;
        if (typeof item.type === 'string') {
            if (Object.hasOwn(item, 'if')) {
                add('UI_DISCRIMINATOR_CONFLICT', p, 'Action item must not have both type and if.');
            }
            checkActionDescriptor(item, p);
            return;
        }
        if (Object.hasOwn(item, 'if')) {
            checkExprTyped(item.if, `${p}.if`);
            checkActionItem(item.then, `${p}.then`);
            if (Array.isArray(item.elif)) {
                item.elif.forEach((branch, index) => {
                    if (!isPlainObject(branch))
                        return;
                    checkExprTyped(branch.when, `${p}.elif[${index}].when`);
                    checkActionItem(branch.then, `${p}.elif[${index}].then`);
                });
            }
            if (Object.hasOwn(item, 'else'))
                checkActionItem(item.else, `${p}.else`);
        }
    };
    const checkEffect = (effect, p) => {
        if (!isPlainObject(effect))
            return;
        const type = effect.type;
        if (typeof type !== 'string' || !EFFECT_TYPES.has(type)) {
            add('UI_SCHEMA_INVALID', `${p}.type`, `Unknown effect type '${String(type)}'.`);
        }
        if (profileCaps !== null && Array.isArray(profileCaps.effects) && !profileCaps.effects.includes(type)) {
            add('PROFILE_EFFECT_UNSUPPORTED', `${p}.type`);
        }
        switch (type) {
            case 'setValue': {
                const root = parsePathRoot(effect.path);
                if (root !== 'values')
                    add('UI_EFFECT_PATH_ROOT_INVALID', `${p}.path`);
                if (typeof effect.path === 'string' && hasForbiddenSegment(effect.path)) {
                    add('UI_EFFECT_PATH_ROOT_INVALID', `${p}.path`);
                }
                collectValueWrappers(effect.value, `${p}.value`);
                break;
            }
            case 'setMeta': {
                const root = parsePathRoot(effect.path);
                if (root !== 'meta')
                    add('UI_EFFECT_PATH_ROOT_INVALID', `${p}.path`);
                const segment = secondSegment(effect.path);
                if (root === 'meta' && segment !== null && META_RESERVED.has(segment)) {
                    add('UI_META_RESERVED_WRITE', `${p}.path`);
                }
                collectValueWrappers(effect.meta, `${p}.meta`);
                break;
            }
            case 'setError': {
                if (typeof effect.path === 'string' && hasForbiddenSegment(effect.path)) {
                    add('FORM_PATH_INVALID', `${p}.path`);
                }
                collectValueWrappers(effect.error, `${p}.error`);
                break;
            }
            case 'refreshDataSource':
            case 'invalidateKey':
                if (typeof effect.key === 'string' && !Object.hasOwn(docDataSources, effect.key)) {
                    add('UI_DATASOURCE_UNKNOWN', `${p}.key`);
                }
                break;
            case 'toast':
                if (effect.messageKey !== undefined) {
                    if (typeof effect.messageKey !== 'string')
                        add('UI_I18N_KEY_NOT_LITERAL', `${p}.messageKey`);
                    if (isPlainObject(effect.messageParams)) {
                        for (const [key, value] of Object.entries(effect.messageParams)) {
                            collectValueWrappers(value, `${p}.messageParams.${key}`);
                        }
                    }
                }
                else {
                    collectValueWrappers(effect.message, `${p}.message`);
                }
                if ((effect.messageKey === undefined) === (effect.message === undefined)) {
                    add('UI_TOAST_MESSAGE_INVALID', p, 'toast requires exactly one of messageKey or message.');
                }
                break;
            case 'resetForm': {
                for (const key of Object.keys(effect)) {
                    if (key !== 'type' && key !== 'formId') {
                        add('UI_UNKNOWN_FIELD', `${p}.${key}`, `Unknown resetForm field '${key}'.`);
                    }
                }
                if (typeof effect.formId === 'string') {
                    const targetInfo = nodeIdMap.get(effect.formId);
                    if (targetInfo === undefined || targetInfo.type !== 'ui/form') {
                        add('UI_FORM_TARGET_UNKNOWN', `${p}.formId`, 'resetForm targets an unknown ui/form id.');
                    }
                }
                break;
            }
            case 'focus':
            case 'scrollTo':
            case 'measure': {
                if (typeof effect.target === 'string') {
                    if (!nodeIdMap.has(effect.target)) {
                        add('UI_EFFECT_TARGET_UNKNOWN', `${p}.target`, 'Effect target does not match a node id.');
                    }
                }
                collectValueWrappers(effect.itemKey, `${p}.itemKey`);
                effectListPaths(effect.onResult, `${p}.onResult`);
                effectListPaths(effect.onError, `${p}.onError`);
                break;
            }
            case 'navigate':
                if (isPlainObject(effect.params)) {
                    for (const [key, value] of Object.entries(effect.params)) {
                        collectValueWrappers(value, `${p}.params.${key}`);
                    }
                }
                if (isPlainObject(effect.query)) {
                    for (const [key, value] of Object.entries(effect.query)) {
                        collectValueWrappers(value, `${p}.query.${key}`);
                    }
                }
                break;
            case 'emit':
                if (compositeDocManifest !== null &&
                    isPlainObject(compositeDocManifest.events) &&
                    typeof effect.event === 'string' &&
                    !Object.hasOwn(compositeDocManifest.events, effect.event)) {
                    add('UI_EVENT_UNDECLARED', `${p}.event`);
                }
                collectValueWrappers(effect.payload, `${p}.payload`);
                break;
            default:
                break;
        }
    };
    const containerNames = new Set();
    const checkStyle = (style, p, hasAncestorContainer) => {
        const styleDiagnostics = validateStyleNode(style, p, {
            gate: styleGateValue,
            tokens: tokenSet,
            hasAncestorContainer,
            onExpr: (expr, exprPath) => checkExprTyped(expr, exprPath),
        });
        for (const diagnostic of styleDiagnostics) {
            add(diagnostic.code, diagnostic.path, diagnostic.message);
        }
        if (!isPlainObject(style))
            return;
        const container = style.container;
        if (isPlainObject(container) && typeof container.name === 'string') {
            if (containerNames.has(container.name)) {
                add('STYLE_CONTAINER_INVALID', `${p}.container.name`);
            }
            else {
                containerNames.add(container.name);
            }
        }
    };
    const checkClassName = (className, p) => {
        const parsed = parseClassName(className, p, styleGateValue, tokenSet);
        for (const diagnostic of parsed.diagnostics) {
            add(diagnostic.code, diagnostic.path, diagnostic.message);
        }
    };
    const checkI18nProps = (props, p) => {
        if (!isPlainObject(props))
            return;
        for (const key of Object.keys(props)) {
            if (key.endsWith('Key')) {
                if (typeof props[key] !== 'string')
                    add('UI_I18N_KEY_NOT_LITERAL', `${p}.${key}`);
            }
            if (key.endsWith('Params')) {
                const baseKey = `${key.slice(0, -'Params'.length)}Key`;
                if (!Object.hasOwn(props, baseKey))
                    add('UI_I18N_PARAMS_WITHOUT_KEY', `${p}.${key}`);
            }
        }
    };
    const checkBind = (pathValue, p, type, prop) => {
        if (typeof pathValue !== 'string')
            return;
        const root = parsePathRoot(pathValue);
        if (root !== 'values' && root !== 'args') {
            add('UI_BIND_INVALID', p);
            return;
        }
        if (hasForbiddenSegment(pathValue)) {
            add('UI_BIND_INVALID', p);
            return;
        }
        if (root === 'args') {
            const inputName = secondSegment(pathValue);
            if (inputName === null || !Object.hasOwn(docInputs, inputName)) {
                add('UI_BIND_INVALID', p);
                return;
            }
            const inputDecl = docInputs[inputName];
            if (!isPlainObject(inputDecl) || inputDecl.bindable !== true) {
                add('UI_BIND_NOT_BINDABLE', p);
            }
        }
        const info = infoForType(type);
        if (info !== null && info.props && Object.keys(info.props).length > 0) {
            const decl = info.props[prop];
            if (!isPlainObject(decl) || decl.bindable !== true)
                add('UI_BIND_NOT_BINDABLE', p);
        }
    };
    const checkLogicExport = (_name, decl, kind, p) => {
        if (!isPlainObject(decl))
            return;
        const params = paramsOf(decl);
        const paramNames = new Set();
        const rootScope = new Set();
        const declareInScope = (scope, local, locPath) => {
            if (scope.has(local))
                add('LOGIC_NAME_DUPLICATE', locPath);
            else if (RESERVED_NAMES.has(local) || aliasNames.has(local) || RESERVED_ARGS.has(local)) {
                add('LOGIC_NAME_SHADOWED', locPath);
            }
            scope.add(local);
        };
        const declareName = (local, locPath, scope) => {
            if (paramNames.has(local)) {
                add('LOGIC_NAME_DUPLICATE', locPath);
                return;
            }
            declareInScope(scope, local, locPath);
        };
        for (const param of params) {
            if (paramNames.has(param))
                add('LOGIC_NAME_DUPLICATE', `${p}.params`);
            if (RESERVED_NAMES.has(param) || aliasNames.has(param) || RESERVED_ARGS.has(param)) {
                add('LOGIC_NAME_SHADOWED', `${p}.params`);
            }
            paramNames.add(param);
            rootScope.add(param);
        }
        if (kind === 'computed' && Object.hasOwn(decl, 'expr')) {
            checkExprTyped(decl.expr, `${p}.expr`);
        }
        const allowedExportKeys = kind === 'computed' ? ['params', 'expr', 'steps'] : ['params', 'steps'];
        for (const key of Object.keys(decl)) {
            if (!allowedExportKeys.includes(key)) {
                add('LOGIC_SCHEMA_INVALID', `${p}.${key}`, `Unknown logic export field '${key}'.`);
            }
        }
        const hasExpr = Object.hasOwn(decl, 'expr');
        const hasSteps = Object.hasOwn(decl, 'steps');
        if (kind === 'computed' && hasExpr === hasSteps) {
            add('LOGIC_SCHEMA_INVALID', p, 'Computed export requires exactly one of expr or steps.');
        }
        if (kind === 'handler' && !hasSteps) {
            add('LOGIC_SCHEMA_INVALID', p, 'Handler export requires steps.');
        }
        const walkSteps = (steps, base, scope) => {
            if (Array.isArray(steps))
                steps.forEach((step, index) => walkStep(step, `${base}[${index}]`, scope));
            else if (isPlainObject(steps))
                walkStep(steps, base, scope);
            else
                add('LOGIC_SCHEMA_INVALID', base, 'steps must be a step or a non-empty step list.');
        };
        const walkBranches = (branches, base, requireWhen) => {
            if (!Array.isArray(branches) || branches.length === 0) {
                add('LOGIC_SCHEMA_INVALID', base, 'branches must be a non-empty array.');
                return;
            }
            branches.forEach((branch, index) => {
                const branchPath = `${base}[${index}]`;
                if (!isPlainObject(branch)) {
                    add('LOGIC_SCHEMA_INVALID', branchPath, 'Branch must be an object.');
                    return;
                }
                if (requireWhen && !Object.hasOwn(branch, 'when')) {
                    add('LOGIC_SCHEMA_INVALID', `${branchPath}.when`, 'Branch requires when.');
                }
                else if (Object.hasOwn(branch, 'when')) {
                    if (requireWhen)
                        checkExprTyped(branch.when, `${branchPath}.when`);
                    else
                        collectValueWrappers(branch.when, `${branchPath}.when`);
                }
                if (!Object.hasOwn(branch, 'then')) {
                    add('LOGIC_SCHEMA_INVALID', `${branchPath}.then`, 'Branch requires then.');
                }
                else {
                    walkSteps(branch.then, `${branchPath}.then`, new Set());
                }
            });
        };
        const walkStep = (step, sp, scope) => {
            if (!isPlainObject(step))
                return;
            for (const key of FORBIDDEN_STEP_KEYS) {
                if (Object.hasOwn(step, key)) {
                    add('LOGIC_FORBIDDEN_CONSTRUCT', `${sp}.${key}`, `Forbidden logic construct '${key}'.`);
                    return;
                }
            }
            if (Object.hasOwn(step, 'callAction')) {
                if (kind === 'computed')
                    add('LOGIC_CALLACTION_ACTION_INVALID', `${sp}.callAction`);
                const action = step.callAction;
                if (isPlainObject(action)) {
                    if (action.type === 'ref') {
                        const resolved = resolveHandlerRef(action.ref, `${sp}.callAction.ref`);
                        collectValueWrappers(action.input, `${sp}.callAction.input`);
                        if (resolved !== null) {
                            checkInputArity(resolved.params, action.input, `${sp}.callAction.input`, 'LOGIC_ARITY_MISMATCH');
                        }
                    }
                    else if (action.type === 'operation') {
                        collectValueWrappers(action.input, `${sp}.callAction.input`);
                    }
                    else if (action.type === 'local') {
                        effectListPaths(action.effects, `${sp}.callAction.effects`);
                    }
                    else {
                        add('LOGIC_CALLACTION_ACTION_INVALID', `${sp}.callAction.type`);
                    }
                }
                if (typeof step.result === 'string')
                    declareName(step.result, `${sp}.result`, scope);
                return;
            }
            if (Object.hasOwn(step, 'if')) {
                checkExprTyped(step.if, `${sp}.if`);
                walkSteps(step.then, `${sp}.then`, new Set());
                if (Array.isArray(step.elif)) {
                    step.elif.forEach((branch, index) => {
                        if (!isPlainObject(branch))
                            return;
                        checkExprTyped(branch.when, `${sp}.elif[${index}].when`);
                        walkSteps(branch.then, `${sp}.elif[${index}].then`, new Set());
                    });
                }
                if (Object.hasOwn(step, 'else'))
                    walkSteps(step.else, `${sp}.else`, new Set());
                return;
            }
            if (Object.hasOwn(step, 'let')) {
                if (typeof step.let === 'string')
                    declareName(step.let, `${sp}.let`, scope);
                const hasExprStep = Object.hasOwn(step, 'expr');
                const hasValueStep = Object.hasOwn(step, 'value');
                if (hasExprStep === hasValueStep) {
                    add('LOGIC_SCHEMA_INVALID', sp, 'let requires exactly one of expr or value.');
                }
                if (hasExprStep)
                    checkExprTyped(step.expr, `${sp}.expr`);
                else if (hasValueStep)
                    collectValueWrappers(step.value, `${sp}.value`);
                return;
            }
            if (Object.hasOwn(step, 'return')) {
                collectValueWrappers(step.return, `${sp}.return`);
                return;
            }
            if (Object.hasOwn(step, 'for')) {
                if (!Object.hasOwn(step, 'from') || !Object.hasOwn(step, 'to')) {
                    add('LOGIC_SCHEMA_INVALID', sp, 'for step requires from and to.');
                }
                const bodyScope = new Set();
                if (typeof step.for === 'string')
                    declareInScope(bodyScope, step.for, `${sp}.for`);
                if (!Object.hasOwn(step, 'steps')) {
                    add('LOGIC_SCHEMA_INVALID', `${sp}.steps`, 'for step requires steps.');
                }
                else {
                    walkSteps(step.steps, `${sp}.steps`, bodyScope);
                }
                if (Object.hasOwn(step, 'empty'))
                    walkSteps(step.empty, `${sp}.empty`, new Set());
                return;
            }
            if (Object.hasOwn(step, 'forEach')) {
                if (!Object.hasOwn(step, 'in')) {
                    add('LOGIC_SCHEMA_INVALID', `${sp}.in`, 'forEach step requires in.');
                }
                else {
                    checkExprTyped(step.in, `${sp}.in`);
                }
                const bodyScope = new Set();
                if (typeof step.forEach === 'string')
                    declareInScope(bodyScope, step.forEach, `${sp}.forEach`);
                if (typeof step.index === 'string')
                    declareInScope(bodyScope, step.index, `${sp}.index`);
                if (!Object.hasOwn(step, 'steps')) {
                    add('LOGIC_SCHEMA_INVALID', `${sp}.steps`, 'forEach step requires steps.');
                }
                else {
                    walkSteps(step.steps, `${sp}.steps`, bodyScope);
                }
                if (Object.hasOwn(step, 'empty'))
                    walkSteps(step.empty, `${sp}.empty`, new Set());
                return;
            }
            if (Object.hasOwn(step, 'switch')) {
                checkExprTyped(step.switch, `${sp}.switch`);
                if (!Object.hasOwn(step, 'cases')) {
                    add('LOGIC_SCHEMA_INVALID', `${sp}.cases`, 'switch step requires cases.');
                }
                else {
                    walkBranches(step.cases, `${sp}.cases`, false);
                }
                if (Object.hasOwn(step, 'default'))
                    walkSteps(step.default, `${sp}.default`, new Set());
                return;
            }
            if (Object.hasOwn(step, 'match')) {
                walkBranches(step.match, `${sp}.match`, true);
                if (Object.hasOwn(step, 'default'))
                    walkSteps(step.default, `${sp}.default`, new Set());
                return;
            }
            add('LOGIC_STATEMENT_NOT_ALLOWED', sp, 'Unknown logic step.');
        };
        if (Array.isArray(decl.steps))
            walkSteps(decl.steps, `${p}.steps`, rootScope);
        else if (isPlainObject(decl.steps))
            walkSteps(decl.steps, `${p}.steps`, rootScope);
        else if (hasSteps)
            add('LOGIC_SCHEMA_INVALID', `${p}.steps`, 'steps must be a step or a step list.');
    };
    for (const [name, decl] of Object.entries(computed)) {
        checkLogicExport(name, decl, 'computed', `logic.computed.${name}`);
    }
    for (const [name, decl] of Object.entries(handlers)) {
        checkLogicExport(name, decl, 'handler', `logic.handlers.${name}`);
    }
    const resolveValidatorStatus = (name) => {
        if (computedNames.has(name))
            return 'ok';
        if (handlerNames.has(name))
            return 'kind-mismatch';
        const dot = name.indexOf('.');
        if (dot !== -1) {
            const alias = name.slice(0, dot);
            const rest = name.slice(dot + 1);
            if (aliasNames.has(alias) && !rest.includes('.')) {
                const aliasInfo = aliasModules.get(alias);
                if (aliasInfo && aliasInfo.module) {
                    if (Object.hasOwn(aliasInfo.computed, rest))
                        return 'ok';
                    if (Object.hasOwn(aliasInfo.handlers, rest))
                        return 'kind-mismatch';
                }
            }
        }
        return 'missing';
    };
    const isValueWrapperRecord = (value) => isPlainObject(value) &&
        (Object.hasOwn(value, '$expr') ||
            Object.hasOwn(value, '$bind') ||
            Object.hasOwn(value, '$literal'));
    const checkA11yLabel = (node, type, p) => {
        if (!INTERACTIVE_REQUIRES_LABEL.has(type))
            return;
        const a11y = isPlainObject(node.a11y) ? node.a11y : {};
        const props = isPlainObject(node.props) ? node.props : {};
        let ok = typeof a11y.labelKey === 'string' && a11y.labelKey.length > 0;
        if (!ok) {
            if (type === 'ui/button')
                ok = Object.hasOwn(props, 'textKey') || Object.hasOwn(props, 'text');
            else
                ok = Object.hasOwn(props, 'labelKey');
        }
        if (!ok)
            add('UI_A11Y_LABEL_MISSING', p, `'${type}' requires an accessible label.`);
    };
    const checkProps = (node, p) => {
        const type = typeof node.type === 'string' ? node.type : '';
        const rawInfo = rawInfoForType(type);
        const props = isPlainObject(node.props) ? node.props : null;
        if (props !== null)
            checkI18nProps(props, `${p}.props`);
        if (rawInfo !== null) {
            for (const [name, decl] of Object.entries(rawInfo.props)) {
                if (!decl.required)
                    continue;
                if (props === null || !Object.hasOwn(props, name)) {
                    add('UI_INPUT_REQUIRED_MISSING', `${p}.props.${name}`, `Required prop '${name}' is missing.`);
                }
            }
        }
        if (props === null) {
            checkA11yLabel(node, type, p);
            return;
        }
        for (const [prop, value] of Object.entries(props)) {
            if (rawInfo !== null) {
                const decl = rawInfo.props[prop];
                if (decl === undefined) {
                    if (!prop.endsWith('Key') && !prop.endsWith('Params')) {
                        add('UI_PROP_UNKNOWN', `${p}.props.${prop}`, `Unknown prop '${prop}' for '${type}'.`);
                    }
                }
                else if (!isValueWrapperRecord(value) &&
                    decl.type !== 'any' &&
                    !matchesDeclaredType(decl.type, value)) {
                    add('UI_PROP_TYPE_INVALID', `${p}.props.${prop}`, `Prop '${prop}' value does not match type '${decl.type}'.`);
                }
            }
            if (isPlainObject(value) &&
                Object.hasOwn(value, '$bind') &&
                Object.keys(value).length === 1) {
                checkBind(value.$bind, `${p}.props.${prop}.$bind`, type, prop);
            }
            else {
                collectValueWrappers(value, `${p}.props.${prop}`);
            }
        }
        checkA11yLabel(node, type, p);
        if (type === 'ui/form' && Object.hasOwn(props, 'validation')) {
            const compiled = compileFormValidation(props.validation, `${p}.props.validation`, {
                resolveValidator: resolveValidatorStatus,
            });
            for (const diagnostic of compiled.diagnostics) {
                add(diagnostic.code, diagnostic.path, diagnostic.message);
            }
        }
        if (Object.hasOwn(props, 'rules')) {
            const fieldPath = typeof props.name === 'string' ? props.name : '';
            const compiled = compileFieldRules(props.rules, fieldPath, `${p}.props.rules`, {
                resolveValidator: resolveValidatorStatus,
            });
            for (const diagnostic of compiled.diagnostics) {
                add(diagnostic.code, diagnostic.path, diagnostic.message);
            }
        }
    };
    const EXPR_STRING_KEYS = new Set(['$if', 'when', 'items', 'where', 'key', 'in', 'switch']);
    const collectArgsRefs = (value, out) => {
        if (Array.isArray(value)) {
            for (const item of value)
                collectArgsRefs(item, out);
            return;
        }
        if (!isPlainObject(value))
            return;
        if (value.kind === 'path' && typeof value.path === 'string') {
            const match = /^args\.([A-Za-z_$][A-Za-z0-9_$]*)/.exec(value.path);
            if (match !== null)
                out.add(match[1]);
            return;
        }
        if (typeof value.$expr === 'string') {
            ARGS_REF_RE.lastIndex = 0;
            let match = ARGS_REF_RE.exec(value.$expr);
            while (match !== null) {
                out.add(match[1]);
                match = ARGS_REF_RE.exec(value.$expr);
            }
            return;
        }
        for (const [key, child] of Object.entries(value)) {
            if (typeof child === 'string' && EXPR_STRING_KEYS.has(key)) {
                ARGS_REF_RE.lastIndex = 0;
                let match = ARGS_REF_RE.exec(child);
                while (match !== null) {
                    out.add(match[1]);
                    match = ARGS_REF_RE.exec(child);
                }
            }
            else {
                collectArgsRefs(child, out);
            }
        }
    };
    const walkNode = (node, p, ctx) => {
        if (Array.isArray(node)) {
            node.forEach((child, index) => walkNode(child, `${p}[${index}]`, ctx));
            return;
        }
        if (!isPlainObject(node))
            return;
        if (typeof node.type === 'string') {
            const type = node.type;
            if (Object.hasOwn(node, '$if') || Object.hasOwn(node, '$for') || Object.hasOwn(node, '$slot') || Object.hasOwn(node, '$outlet')) {
                add('UI_DISCRIMINATOR_CONFLICT', `${p}.type`, 'Node must not combine type with a control key.');
            }
            for (const key of Object.keys(node)) {
                if (!COMPONENT_NODE_FIELDS.has(key)) {
                    add('UI_UNKNOWN_FIELD', `${p}.${key}`, `Unknown component node field '${key}'.`);
                }
            }
            if (!COMPONENT_TYPE_RE.test(type)) {
                add('UI_SCHEMA_INVALID', `${p}.type`, `Invalid component type '${type}'.`);
            }
            if (typeof node.id === 'string') {
                const count = (idOccurrences.get(node.id) ?? 0) + 1;
                idOccurrences.set(node.id, count);
                if (count > 1)
                    add('UI_ID_DUPLICATE', `${p}.id`);
                if (!nodeIdMap.has(node.id))
                    nodeIdMap.set(node.id, { type, path: p });
            }
            if (type === 'ui/raw-html') {
                if (profileCaps !== null && profileCaps.rawHtml !== true) {
                    add('PROFILE_RAWHTML_UNSUPPORTED', `${p}.type`);
                }
                const rawProps = isPlainObject(node.props) ? node.props : {};
                const rawSources = ['html', 'asset', 'src'].filter((key) => Object.hasOwn(rawProps, key));
                if (rawSources.length !== 1)
                    add('UI_RAWHTML_SOURCE_INVALID', `${p}.props`);
                for (const key of ['asset', 'src']) {
                    if (!Object.hasOwn(rawProps, key))
                        continue;
                    const value = rawProps[key];
                    if (typeof value !== 'string') {
                        add('UI_RAWHTML_SOURCE_INVALID', `${p}.props.${key}`);
                        continue;
                    }
                    for (const issue of validateRawHtmlSource(key, value, { allowlist: rawHtmlAllowlist })) {
                        add(issue.code, `${p}.props.${key}`, issue.message);
                    }
                }
                if (typeof rawProps.html === 'string') {
                    const sanitized = sanitizeRawHtml(rawProps.html, {
                        allowlist: rawHtmlAllowlist,
                        path: `${p}.props.html`,
                        mode: 'html',
                    });
                    if (!sanitized.ok) {
                        for (const diagnostic of sanitized.diagnostics) {
                            add(diagnostic.code, diagnostic.path ?? `${p}.props.html`, diagnostic.message);
                        }
                    }
                }
            }
            const info = infoForType(type);
            if (info !== null && info.events !== null && isPlainObject(node.events)) {
                for (const trigger of Object.keys(node.events)) {
                    if (!info.events.includes(trigger))
                        add('UI_EVENT_UNKNOWN', `${p}.events.${trigger}`);
                }
            }
            checkProps(node, p);
            if (isPlainObject(node.events)) {
                for (const [trigger, item] of Object.entries(node.events)) {
                    checkActionItem(item, `${p}.events.${trigger}`);
                }
            }
            const declaresContainer = isPlainObject(node.style) && isPlainObject(node.style.container);
            if (node.style !== undefined) {
                // style-v1 §6.1: containerBreakpoints measures the nearest ANCESTOR container; a node's
                // own `container` declaration never satisfies its own containerBreakpoints.
                checkStyle(node.style, `${p}.style`, ctx.hasAncestorContainer);
            }
            if (node.className !== undefined) {
                checkClassName(node.className, `${p}.className`);
            }
            const childCtx = declaresContainer
                ? { ...ctx, hasAncestorContainer: true }
                : ctx;
            if (node.children !== undefined)
                walkNode(node.children, `${p}.children`, childCtx);
            const rawSlotInfo = rawInfoForType(type);
            if (isPlainObject(node.slots)) {
                for (const [slotName, content] of Object.entries(node.slots)) {
                    const slotPath = `${p}.slots.${slotName}`;
                    if (slotName === 'default') {
                        add('UI_SLOT_CONFLICT', slotPath, 'Call-site slots.default is forbidden; use children.');
                    }
                    if (rawSlotInfo !== null && !Object.hasOwn(rawSlotInfo.slots, slotName)) {
                        add('UI_SLOT_UNDECLARED', slotPath, `Slot '${slotName}' is not declared by '${type}'.`);
                    }
                    const declaredSlot = rawSlotInfo !== null ? rawSlotInfo.slots[slotName] : undefined;
                    const docSlot = Object.hasOwn(docSlots, slotName) && isPlainObject(docSlots[slotName])
                        ? docSlots[slotName]
                        : null;
                    const accept = declaredSlot !== undefined && declaredSlot.accept !== null
                        ? declaredSlot.accept
                        : docSlot !== null && isPlainObject(docSlot.accept)
                            ? docSlot.accept
                            : null;
                    const refs = new Set();
                    collectArgsRefs(content, refs);
                    for (const ref of refs) {
                        if (accept !== null && Object.hasOwn(accept, ref))
                            continue;
                        if (ctx.forNames.has(ref))
                            continue;
                        add('UI_SLOT_ARG_UNKNOWN', slotPath, `Slot content reads undeclared args.${ref}.`);
                    }
                    walkNode(content, slotPath, childCtx);
                }
            }
            if (rawSlotInfo !== null) {
                for (const [slotName, decl] of Object.entries(rawSlotInfo.slots)) {
                    if (!decl.required)
                        continue;
                    const supplied = slotName === 'default'
                        ? node.children !== undefined
                        : isPlainObject(node.slots) && Object.hasOwn(node.slots, slotName);
                    const fallback = Object.hasOwn(docSlots, slotName) &&
                        isPlainObject(docSlots[slotName]) &&
                        docSlots[slotName].fallback !== undefined;
                    if (!supplied && !fallback) {
                        add('UI_SLOT_MISSING', `${p}.slots.${slotName}`, `Required slot '${slotName}' has no content or fallback.`);
                    }
                }
            }
            return;
        }
        if (Object.hasOwn(node, '$slot')) {
            for (const key of Object.keys(node)) {
                if (key !== '$slot' && key !== 'args')
                    add('UI_UNKNOWN_FIELD', `${p}.${key}`, `Unknown $slot field '${key}'.`);
            }
            const slotName = typeof node.$slot === 'string' ? node.$slot : '';
            const slotDecl = Object.hasOwn(docSlots, slotName) && isPlainObject(docSlots[slotName])
                ? docSlots[slotName]
                : null;
            const accept = slotDecl !== null && isPlainObject(slotDecl.accept) ? slotDecl.accept : null;
            const hasArgs = Object.hasOwn(node, 'args');
            const argsObject = isPlainObject(node.args) ? node.args : null;
            if (hasArgs && argsObject === null) {
                add('UI_SCHEMA_INVALID', `${p}.args`, '$slot args must be an object.');
            }
            if (ctx.inFor) {
                const accepted = accept !== null &&
                    Object.keys(accept).length > 0 &&
                    argsObject !== null &&
                    Object.entries(accept).every(([name, rule]) => !isPlainObject(rule) || rule.required !== true || Object.hasOwn(argsObject, name));
                if (!accepted)
                    add('UI_SLOT_REPEAT_FORBIDDEN', `${p}.$slot`);
            }
            if (typeof node.$slot === 'string' && !Object.hasOwn(docSlots, node.$slot)) {
                add('UI_SLOT_UNDECLARED', `${p}.$slot`);
            }
            else if (typeof node.$slot === 'string') {
                if (argsObject !== null) {
                    if (accept === null) {
                        if (Object.keys(argsObject).length > 0) {
                            add('UI_SLOT_ARG_UNKNOWN', `${p}.args`, `Slot '${slotName}' does not accept args.`);
                        }
                    }
                    else {
                        for (const [argName, argValue] of Object.entries(argsObject)) {
                            const argDecl = accept[argName];
                            if (!isPlainObject(argDecl)) {
                                add('UI_SLOT_ARG_UNKNOWN', `${p}.args.${argName}`, `Unknown slot arg '${argName}'.`);
                                continue;
                            }
                            if (!isValueWrapperRecord(argValue) &&
                                typeof argDecl.type === 'string' &&
                                VALUE_TYPE_NAME_SET.has(argDecl.type) &&
                                argDecl.type !== 'any' &&
                                !matchesDeclaredType(argDecl.type, argValue)) {
                                add('UI_SLOT_ARG_TYPE', `${p}.args.${argName}`, `Slot arg '${argName}' does not match its declared type.`);
                            }
                            collectValueWrappers(argValue, `${p}.args.${argName}`);
                        }
                        for (const [argName, argDecl] of Object.entries(accept)) {
                            if (isPlainObject(argDecl) &&
                                argDecl.required === true &&
                                argDecl.default === undefined &&
                                !Object.hasOwn(argsObject, argName)) {
                                add('UI_SLOT_ARG_MISSING', `${p}.args.${argName}`, `Required slot arg '${argName}' is missing.`);
                            }
                        }
                    }
                }
                else if (accept !== null) {
                    for (const [argName, argDecl] of Object.entries(accept)) {
                        if (isPlainObject(argDecl) &&
                            argDecl.required === true &&
                            argDecl.default === undefined) {
                            add('UI_SLOT_ARG_MISSING', `${p}.args.${argName}`, `Required slot arg '${argName}' is missing.`);
                        }
                    }
                }
            }
            return;
        }
        if (Object.hasOwn(node, '$outlet')) {
            for (const key of Object.keys(node)) {
                if (key !== '$outlet')
                    add('UI_UNKNOWN_FIELD', `${p}.${key}`, `Unknown $outlet field '${key}'.`);
            }
            if (typeof node.$outlet !== 'string' || node.$outlet.length === 0) {
                add('UI_SCHEMA_INVALID', `${p}.$outlet`, '$outlet must be a non-empty string.');
            }
            return;
        }
        if (Object.hasOwn(node, '$if')) {
            for (const key of Object.keys(node)) {
                if (key === 'style' || key === 'className') {
                    add('UI_UNKNOWN_NODE_KIND', `${p}.${key}`, `Control nodes must not declare '${key}'.`);
                }
                else if (key !== '$if' && key !== 'then' && key !== 'elif' && key !== 'else') {
                    add('UI_UNKNOWN_FIELD', `${p}.${key}`, `Unknown $if field '${key}'.`);
                }
            }
            checkExprTyped(node.$if, `${p}.$if`);
            if (!Object.hasOwn(node, 'then')) {
                add('UI_SCHEMA_INVALID', `${p}.then`, '$if requires then.');
            }
            else {
                walkNode(node.then, `${p}.then`, ctx);
            }
            if (Array.isArray(node.elif)) {
                node.elif.forEach((branch, index) => {
                    if (!isPlainObject(branch))
                        return;
                    checkExprTyped(branch.when, `${p}.elif[${index}].when`);
                    walkNode(branch.then, `${p}.elif[${index}].then`, ctx);
                });
            }
            if (Object.hasOwn(node, 'else'))
                walkNode(node.else, `${p}.else`, ctx);
            return;
        }
        if (Object.hasOwn(node, '$for')) {
            for (const key of Object.keys(node)) {
                if (key === 'style' || key === 'className') {
                    add('UI_UNKNOWN_NODE_KIND', `${p}.${key}`, `Control nodes must not declare '${key}'.`);
                }
                else if (key !== '$for' && key !== 'children' && key !== 'empty') {
                    add('UI_UNKNOWN_FIELD', `${p}.${key}`, `Unknown $for field '${key}'.`);
                }
            }
            const spec = isPlainObject(node.$for) ? node.$for : { items: node.$for };
            if (isPlainObject(node.$for)) {
                for (const key of Object.keys(node.$for)) {
                    if (!['items', 'as', 'index', 'key', 'where'].includes(key)) {
                        add('UI_UNKNOWN_FIELD', `${p}.$for.${key}`, `Unknown $for spec field '${key}'.`);
                    }
                }
            }
            if (!Object.hasOwn(node, 'children')) {
                add('UI_SCHEMA_INVALID', `${p}.children`, '$for requires children.');
            }
            const asName = typeof spec.as === 'string' ? spec.as : 'item';
            const indexName = typeof spec.index === 'string' ? spec.index : 'index';
            checkExprTyped(spec.items, `${p}.$for.items`);
            if (Object.hasOwn(spec, 'key'))
                checkExprTyped(spec.key, `${p}.$for.key`);
            if (Object.hasOwn(spec, 'where'))
                checkExprTyped(spec.where, `${p}.$for.where`);
            const shadows = (name) => RESERVED_NAMES.has(name) ||
                RESERVED_ARGS.has(name) ||
                Object.hasOwn(docInputs, name) ||
                aliasNames.has(name) ||
                logicNames.has(name) ||
                ctx.forNames.has(name);
            if (shadows(asName))
                add('UI_FOR_NAME_SHADOWED', `${p}.$for.as`);
            if (shadows(indexName))
                add('UI_FOR_NAME_SHADOWED', `${p}.$for.index`);
            const nextForNames = new Set(ctx.forNames);
            nextForNames.add(asName);
            nextForNames.add(indexName);
            walkNode(node.children, `${p}.children`, {
                inFor: true,
                forNames: nextForNames,
                hasAncestorContainer: ctx.hasAncestorContainer,
            });
            if (Object.hasOwn(node, 'empty'))
                walkNode(node.empty, `${p}.empty`, ctx);
            return;
        }
        add('UI_UNKNOWN_NODE_KIND', p, 'Node is neither a component node nor a control node.');
    };
    for (const [key, value] of Object.entries(docSlots)) {
        if (isPlainObject(value) && value.fallback !== undefined) {
            walkNode(value.fallback, `slots.${key}.fallback`, {
                inFor: false,
                forNames: new Set(),
                hasAncestorContainer: false,
            });
        }
    }
    if (isPlainObject(doc.state)) {
        const walkState = (value, p) => {
            if (Array.isArray(value)) {
                value.forEach((entry, index) => walkState(entry, `${p}[${index}]`));
                return;
            }
            if (!isPlainObject(value))
                return;
            if (Object.hasOwn(value, '$expr')) {
                checkExprTyped(value.$expr, p);
                return;
            }
            if (Object.hasOwn(value, '$bind')) {
                add('UI_BIND_INVALID', p, 'state values cannot be bound.');
                return;
            }
            if (Object.keys(value).some((key) => key.startsWith('$'))) {
                add('UI_VALUE_INVALID', p, 'Unknown dollar-prefixed key in state value.');
                return;
            }
            for (const [key, child] of Object.entries(value))
                walkState(child, `${p}.${key}`);
        };
        for (const [key, value] of Object.entries(doc.state))
            walkState(value, `state.${key}`);
    }
    for (const [key, source] of Object.entries(docDataSources)) {
        if (!isPlainObject(source))
            continue;
        if (isPlainObject(source.params)) {
            for (const [param, value] of Object.entries(source.params)) {
                collectValueWrappers(value, `dataSources.${key}.params.${param}`);
            }
        }
        checkExprTyped(source.when, `dataSources.${key}.when`);
        effectListPaths(source.onSuccess, `dataSources.${key}.onSuccess`);
        effectListPaths(source.onError, `dataSources.${key}.onError`);
    }
    const collectIds = (value) => {
        if (Array.isArray(value)) {
            value.forEach(collectIds);
            return;
        }
        if (!isPlainObject(value))
            return;
        if (typeof value.type === 'string' && typeof value.id === 'string' && !nodeIdMap.has(value.id)) {
            nodeIdMap.set(value.id, { type: value.type, path: 'pre' });
        }
        for (const child of Object.values(value))
            collectIds(child);
    };
    collectIds(doc.root);
    walkNode(doc.root, 'root', { inFor: false, forNames: new Set(), hasAncestorContainer: false });
    void isWrapper;
    return findings;
}
export function analyzeDocument(doc, options = {}) {
    return validateDocument(doc, options).map((item) => {
        const out = { code: item.code };
        if (item.path !== undefined)
            out.path = item.path;
        return out;
    });
}
export function analyzeModule(module, options = {}) {
    const doc = { name: 'module', logic: module, root: { type: 'ui/text', props: { textKey: 'x' } } };
    return analyzeDocument(doc, { ...options, logicModule: true }).filter((item) => !item.code.startsWith('UI_') || item.code.startsWith('UI_DATASOURCE'));
}
