import { diagnosticSeverity, diagnosticSource, isPlainObject } from '../validation/common.js';
import { parseRange, parseVersion } from './semver.js';
export const PROFILE_IDS = ['web', 'web-ssr', 'flutter', 'react-native', 'email', 'print'];
export const PROFILE_ID_SET = new Set(PROFILE_IDS);
export const VALUE_TYPE_NAMES = ['any', 'string', 'number', 'boolean', 'null', 'object', 'array'];
export const VALUE_TYPE_NAME_SET = new Set(VALUE_TYPE_NAMES);
const COMPONENT_TYPE_RE = /^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)+$/;
const PROP_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const TRIGGER_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_.-]*$/;
const SLOT_NAME_RE = /^[a-z][a-zA-Z0-9_-]*$/;
const COMMAND_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const NODE_ID_RE = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
const DS_KEY_RE = /^[a-z][a-zA-Z0-9]*$/;
const SLOT_ARG_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const I18N_KEY_RE = /^[a-z][a-zA-Z0-9_]*(?:\.[a-z][a-zA-Z0-9_]*)+$/;
const I18N_NAMESPACE_RE = /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$/;
const RESERVED_SLOT_ARG_NAMES = new Set([
    'event',
    'value',
    'result',
    'route',
    'values',
    'meta',
    'data',
    'services',
    'permissions',
    'args',
    'math',
    'string',
    'array',
    'date',
    'format',
    'validate',
    'types',
    'object',
    'i18n',
    '__proto__',
    'prototype',
    'constructor',
]);
const COMPOSITE_FIELDS = new Set([
    'type',
    'version',
    'tier',
    'source',
    'profiles',
    'events',
    'commands',
    'dependencies',
    'i18n',
    'dataSources',
    'deprecated',
    'description',
    'inherits',
]);
const NATIVE_FIELDS = new Set([
    'type',
    'version',
    'tier',
    'profiles',
    'props',
    'events',
    'commands',
    'slots',
    'a11y',
    'implementation',
    'dependencies',
    'i18n',
    'dataSources',
    'deprecated',
    'description',
    'inherits',
]);
class DiagnosticsCollector {
    items = [];
    seen = new Set();
    add(code, path, message) {
        const key = `${code}|${path ?? ''}`;
        if (this.seen.has(key))
            return;
        this.seen.add(key);
        const diagnostic = {
            code,
            message: message ?? `ui-json diagnostic ${code}.`,
            severity: diagnosticSeverity(code),
            source: diagnosticSource(code),
        };
        if (path !== undefined)
            diagnostic.path = path;
        this.items.push(diagnostic);
    }
}
export function isValidComponentType(value) {
    return typeof value === 'string' && COMPONENT_TYPE_RE.test(value);
}
function validatePayloadType(value, path, out) {
    if (typeof value === 'string') {
        if (!VALUE_TYPE_NAME_SET.has(value))
            out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    if (isPlainObject(value)) {
        const keys = Object.keys(value);
        if (keys.length === 0) {
            out.add('UI_MANIFEST_INVALID', path);
            return;
        }
        for (const key of keys)
            validatePayloadType(value[key], `${path}.${key}`, out);
        return;
    }
    out.add('UI_MANIFEST_INVALID', path);
}
function validateJsonValue(value) {
    if (value === null)
        return true;
    if (typeof value === 'string' || typeof value === 'boolean')
        return true;
    if (typeof value === 'number')
        return Number.isFinite(value);
    if (Array.isArray(value))
        return value.every(validateJsonValue);
    if (isPlainObject(value))
        return Object.values(value).every(validateJsonValue);
    return false;
}
function matchesValueType(type, value) {
    switch (type) {
        case 'any':
            return true;
        case 'null':
            return value === null;
        case 'string':
            return typeof value === 'string';
        case 'number':
            return typeof value === 'number' && Number.isFinite(value);
        case 'boolean':
            return typeof value === 'boolean';
        case 'object':
            return isPlainObject(value);
        case 'array':
            return Array.isArray(value);
        default:
            return false;
    }
}
export function matchesDeclaredType(type, value) {
    return matchesValueType(type, value);
}
function validateProfiles(value, path, out) {
    if (!Array.isArray(value) || value.length === 0) {
        out.add('UI_MANIFEST_INVALID', path);
        return [];
    }
    const seen = new Set();
    const profiles = [];
    value.forEach((item, index) => {
        if (typeof item !== 'string' || !PROFILE_ID_SET.has(item)) {
            out.add('UI_MANIFEST_INVALID', `${path}[${index}]`);
            return;
        }
        if (seen.has(item)) {
            out.add('UI_MANIFEST_INVALID', `${path}[${index}]`);
            return;
        }
        seen.add(item);
        profiles.push(item);
    });
    return profiles;
}
function validateSlotAccept(value, path, out) {
    if (!isPlainObject(value)) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    const keys = Object.keys(value);
    if (keys.length === 0 || keys.length > 16)
        out.add('UI_MANIFEST_INVALID', path);
    for (const key of keys) {
        const argPath = `${path}.${key}`;
        if (!SLOT_ARG_NAME_RE.test(key) || RESERVED_SLOT_ARG_NAMES.has(key)) {
            out.add('UI_MANIFEST_INVALID', argPath);
            continue;
        }
        const decl = value[key];
        if (!isPlainObject(decl)) {
            out.add('UI_MANIFEST_INVALID', argPath);
            continue;
        }
        for (const field of Object.keys(decl)) {
            if (!['type', 'required', 'default', 'description'].includes(field)) {
                out.add('UI_MANIFEST_INVALID', `${argPath}.${field}`);
            }
        }
        if (typeof decl.type !== 'string' || !VALUE_TYPE_NAME_SET.has(decl.type)) {
            out.add('UI_MANIFEST_INVALID', `${argPath}.type`);
        }
        if (decl.required !== undefined && typeof decl.required !== 'boolean') {
            out.add('UI_MANIFEST_INVALID', `${argPath}.required`);
        }
        if (decl.description !== undefined && typeof decl.description !== 'string') {
            out.add('UI_MANIFEST_INVALID', `${argPath}.description`);
        }
        if (decl.default !== undefined) {
            if (!validateJsonValue(decl.default))
                out.add('UI_MANIFEST_INVALID', `${argPath}.default`);
            else if (typeof decl.type === 'string' &&
                VALUE_TYPE_NAME_SET.has(decl.type) &&
                !matchesValueType(decl.type, decl.default)) {
                out.add('UI_MANIFEST_INVALID', `${argPath}.default`);
            }
        }
    }
}
function validateSlotDeclarations(value, path, out) {
    if (!isPlainObject(value)) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    if (Object.keys(value).length === 0)
        out.add('UI_MANIFEST_INVALID', path);
    for (const [name, decl] of Object.entries(value)) {
        const slotPath = `${path}.${name}`;
        if (!SLOT_NAME_RE.test(name))
            out.add('UI_MANIFEST_INVALID', slotPath);
        if (!isPlainObject(decl)) {
            out.add('UI_MANIFEST_INVALID', slotPath);
            continue;
        }
        for (const field of Object.keys(decl)) {
            if (!['required', 'description', 'accept'].includes(field)) {
                out.add('UI_MANIFEST_INVALID', `${slotPath}.${field}`);
            }
        }
        if (decl.required !== undefined && typeof decl.required !== 'boolean') {
            out.add('UI_MANIFEST_INVALID', `${slotPath}.required`);
        }
        if (decl.description !== undefined && typeof decl.description !== 'string') {
            out.add('UI_MANIFEST_INVALID', `${slotPath}.description`);
        }
        if (decl.accept !== undefined)
            validateSlotAccept(decl.accept, `${slotPath}.accept`, out);
    }
}
function validateParamsMap(value, path, out) {
    if (!isPlainObject(value)) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    const keys = Object.keys(value);
    if (keys.length === 0)
        out.add('UI_MANIFEST_INVALID', path);
    for (const key of keys) {
        if (!PROP_NAME_RE.test(key))
            out.add('UI_MANIFEST_INVALID', `${path}.${key}`);
        else
            validatePayloadType(value[key], `${path}.${key}`, out);
    }
}
function validateCommands(value, path, tier, out) {
    if (!isPlainObject(value)) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    if (Object.keys(value).length === 0)
        out.add('UI_MANIFEST_INVALID', path);
    for (const [name, decl] of Object.entries(value)) {
        const cmdPath = `${path}.${name}`;
        if (!COMMAND_NAME_RE.test(name))
            out.add('UI_MANIFEST_INVALID', cmdPath);
        if (!isPlainObject(decl)) {
            out.add('UI_MANIFEST_INVALID', cmdPath);
            continue;
        }
        const allowed = tier === 'composite' ? ['params', 'result', 'forward'] : ['params', 'result'];
        for (const field of Object.keys(decl)) {
            if (!allowed.includes(field))
                out.add('UI_MANIFEST_INVALID', `${cmdPath}.${field}`);
        }
        if (decl.params !== undefined)
            validateParamsMap(decl.params, `${cmdPath}.params`, out);
        if (decl.result !== undefined)
            validatePayloadType(decl.result, `${cmdPath}.result`, out);
        if (tier === 'composite') {
            if (decl.forward === undefined) {
                out.add('UI_MANIFEST_INVALID', `${cmdPath}.forward`);
            }
            else if (!isPlainObject(decl.forward)) {
                out.add('UI_MANIFEST_INVALID', `${cmdPath}.forward`);
            }
            else {
                for (const field of Object.keys(decl.forward)) {
                    if (field !== 'target' && field !== 'command') {
                        out.add('UI_MANIFEST_INVALID', `${cmdPath}.forward.${field}`);
                    }
                }
                if (typeof decl.forward.target !== 'string' || !NODE_ID_RE.test(decl.forward.target)) {
                    out.add('UI_MANIFEST_INVALID', `${cmdPath}.forward.target`);
                }
                if (typeof decl.forward.command !== 'string' || !COMMAND_NAME_RE.test(decl.forward.command)) {
                    out.add('UI_MANIFEST_INVALID', `${cmdPath}.forward.command`);
                }
            }
        }
        else if (decl.forward !== undefined) {
            out.add('UI_MANIFEST_INVALID', `${cmdPath}.forward`);
        }
    }
}
function validateEvents(value, path, out) {
    if (!isPlainObject(value)) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    if (Object.keys(value).length === 0)
        out.add('UI_MANIFEST_INVALID', path);
    for (const [name, decl] of Object.entries(value)) {
        const eventPath = `${path}.${name}`;
        if (!TRIGGER_NAME_RE.test(name))
            out.add('UI_MANIFEST_INVALID', eventPath);
        if (!isPlainObject(decl)) {
            out.add('UI_MANIFEST_INVALID', eventPath);
            continue;
        }
        for (const field of Object.keys(decl)) {
            if (field !== 'payload')
                out.add('UI_MANIFEST_INVALID', `${eventPath}.${field}`);
        }
        if (decl.payload !== undefined) {
            if (!isPlainObject(decl.payload))
                out.add('UI_MANIFEST_INVALID', `${eventPath}.payload`);
            else {
                for (const [field, type] of Object.entries(decl.payload)) {
                    validatePayloadType(type, `${eventPath}.payload.${field}`, out);
                }
            }
        }
    }
}
function validateI18n(value, path, out) {
    if (!isPlainObject(value)) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    for (const field of Object.keys(value)) {
        if (field !== 'namespace' && field !== 'keys') {
            out.add('UI_MANIFEST_INVALID', `${path}.${field}`);
        }
    }
    const hasNamespace = Object.hasOwn(value, 'namespace');
    const hasKeys = Object.hasOwn(value, 'keys');
    if (!hasNamespace && !hasKeys) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    let namespace = null;
    if (hasNamespace) {
        if (typeof value.namespace !== 'string' || !I18N_NAMESPACE_RE.test(value.namespace)) {
            out.add('UI_MANIFEST_INVALID', `${path}.namespace`);
        }
        else {
            namespace = value.namespace;
        }
    }
    if (hasKeys) {
        if (!Array.isArray(value.keys) || value.keys.length === 0 || value.keys.length > 256) {
            out.add('UI_MANIFEST_INVALID', `${path}.keys`);
            return;
        }
        const seen = new Set();
        value.keys.forEach((key, index) => {
            const keyPath = `${path}.keys[${index}]`;
            if (typeof key !== 'string' || !I18N_KEY_RE.test(key)) {
                out.add('UI_MANIFEST_INVALID', keyPath);
                return;
            }
            if (seen.has(key)) {
                out.add('UI_MANIFEST_INVALID', keyPath);
                return;
            }
            seen.add(key);
            if (namespace !== null) {
                const prefix = `${namespace}.`;
                if (!key.startsWith(prefix) || key.length <= prefix.length) {
                    out.add('UI_MANIFEST_INVALID', keyPath);
                }
            }
        });
    }
}
function validateDataSources(value, path, out) {
    if (!isPlainObject(value)) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    if (Object.keys(value).length === 0)
        out.add('UI_MANIFEST_INVALID', path);
    for (const [key, decl] of Object.entries(value)) {
        const dsPath = `${path}.${key}`;
        if (!DS_KEY_RE.test(key))
            out.add('UI_MANIFEST_INVALID', dsPath);
        if (!isPlainObject(decl)) {
            out.add('UI_MANIFEST_INVALID', dsPath);
            continue;
        }
        for (const field of Object.keys(decl)) {
            if (!['source', 'kind', 'required', 'description'].includes(field)) {
                out.add('UI_MANIFEST_INVALID', `${dsPath}.${field}`);
            }
        }
        if (typeof decl.source !== 'string' || decl.source.length === 0) {
            out.add('UI_MANIFEST_INVALID', `${dsPath}.source`);
        }
        if (decl.kind !== 'list' && decl.kind !== 'record' && decl.kind !== 'value') {
            out.add('UI_MANIFEST_INVALID', `${dsPath}.kind`);
        }
        if (decl.required !== undefined && typeof decl.required !== 'boolean') {
            out.add('UI_MANIFEST_INVALID', `${dsPath}.required`);
        }
        if (decl.description !== undefined && typeof decl.description !== 'string') {
            out.add('UI_MANIFEST_INVALID', `${dsPath}.description`);
        }
    }
}
function validateDependencies(value, path, out) {
    if (!isPlainObject(value)) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    for (const [type, range] of Object.entries(value)) {
        const depPath = `${path}.${type}`;
        if (!isValidComponentType(type)) {
            out.add('UI_MANIFEST_INVALID', depPath);
            continue;
        }
        if (parseRange(range) === null)
            out.add('UI_MANIFEST_INVALID', depPath);
    }
}
function validateDeprecated(value, path, out) {
    if (typeof value === 'boolean')
        return;
    if (!isPlainObject(value) || Object.keys(value).length === 0) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    for (const [field, fieldValue] of Object.entries(value)) {
        const fieldPath = `${path}.${field}`;
        if (field === 'messageKey' || field === 'message' || field === 'replacement') {
            if (typeof fieldValue !== 'string' || fieldValue.length === 0) {
                out.add('UI_MANIFEST_INVALID', fieldPath);
            }
        }
        else if (field === 'since') {
            if (parseVersion(fieldValue) === null)
                out.add('UI_MANIFEST_INVALID', fieldPath);
        }
        else {
            out.add('UI_MANIFEST_INVALID', fieldPath);
        }
    }
}
function validateA11y(value, path, out) {
    if (!isPlainObject(value)) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    for (const [field, fieldValue] of Object.entries(value)) {
        const fieldPath = `${path}.${field}`;
        if (field === 'labelKey' ||
            field === 'descriptionKey' ||
            field === 'role') {
            if (typeof fieldValue !== 'string' || fieldValue.length === 0) {
                out.add('UI_MANIFEST_INVALID', fieldPath);
            }
        }
        else if (field === 'labelParams' || field === 'descriptionParams') {
            if (!isPlainObject(fieldValue))
                out.add('UI_MANIFEST_INVALID', fieldPath);
        }
        else if (field === 'headingLevel') {
            if (typeof fieldValue !== 'number' ||
                !Number.isInteger(fieldValue) ||
                fieldValue < 1 ||
                fieldValue > 6) {
                out.add('UI_MANIFEST_INVALID', fieldPath);
            }
        }
        else {
            out.add('UI_MANIFEST_INVALID', fieldPath);
        }
    }
}
function validateProps(value, path, out) {
    if (!isPlainObject(value)) {
        out.add('UI_MANIFEST_INVALID', path);
        return;
    }
    if (Object.keys(value).length === 0)
        out.add('UI_MANIFEST_INVALID', path);
    for (const [name, decl] of Object.entries(value)) {
        const propPath = `${path}.${name}`;
        if (!PROP_NAME_RE.test(name))
            out.add('UI_MANIFEST_INVALID', propPath);
        if (!isPlainObject(decl)) {
            out.add('UI_MANIFEST_INVALID', propPath);
            continue;
        }
        for (const field of Object.keys(decl)) {
            if (!['type', 'required', 'bindable', 'default', 'description'].includes(field)) {
                out.add('UI_MANIFEST_INVALID', `${propPath}.${field}`);
            }
        }
        if (typeof decl.type !== 'string' || !VALUE_TYPE_NAME_SET.has(decl.type)) {
            out.add('UI_MANIFEST_INVALID', `${propPath}.type`);
        }
        if (decl.required !== undefined && typeof decl.required !== 'boolean') {
            out.add('UI_MANIFEST_INVALID', `${propPath}.required`);
        }
        if (decl.bindable !== undefined && typeof decl.bindable !== 'boolean') {
            out.add('UI_MANIFEST_INVALID', `${propPath}.bindable`);
        }
        if (decl.description !== undefined && typeof decl.description !== 'string') {
            out.add('UI_MANIFEST_INVALID', `${propPath}.description`);
        }
        if (decl.default !== undefined && !validateJsonValue(decl.default)) {
            out.add('UI_MANIFEST_INVALID', `${propPath}.default`);
        }
    }
}
export function validateManifest(manifest, options = {}) {
    const out = new DiagnosticsCollector();
    if (!isPlainObject(manifest)) {
        out.add('UI_MANIFEST_INVALID', 'manifest');
        return out.items;
    }
    if (!isValidComponentType(manifest.type))
        out.add('UI_MANIFEST_INVALID', 'type');
    if (parseVersion(manifest.version) === null)
        out.add('UI_MANIFEST_INVALID', 'version');
    const tier = manifest.tier;
    if (tier !== 'composite' && tier !== 'native') {
        out.add('UI_MANIFEST_INVALID', 'tier');
        return out.items;
    }
    validateProfiles(manifest.profiles, 'profiles', out);
    if (manifest.description !== undefined && typeof manifest.description !== 'string') {
        out.add('UI_MANIFEST_INVALID', 'description');
    }
    const allowed = tier === 'composite' ? COMPOSITE_FIELDS : NATIVE_FIELDS;
    for (const field of Object.keys(manifest)) {
        if (!allowed.has(field))
            out.add('UI_MANIFEST_INVALID', field);
    }
    if (tier === 'composite') {
        if (typeof manifest.source !== 'string' || manifest.source.length === 0) {
            out.add('UI_MANIFEST_INVALID', 'source');
        }
        else {
            const source = manifest.source;
            if (!source.endsWith('.json') ||
                source.startsWith('/') ||
                /^[A-Za-z]:/.test(source) ||
                source.split('/').includes('..') ||
                source.split('\\').includes('..')) {
                out.add('UI_MANIFEST_INVALID', 'source');
            }
        }
        if (manifest.a11y !== undefined)
            out.add('UI_MANIFEST_INVALID', 'a11y');
        if (manifest.props !== undefined)
            out.add('UI_MANIFEST_INVALID', 'props');
        if (manifest.slots !== undefined)
            out.add('UI_MANIFEST_INVALID', 'slots');
        if (manifest.implementation !== undefined)
            out.add('UI_MANIFEST_INVALID', 'implementation');
    }
    else {
        if (manifest.source !== undefined)
            out.add('UI_MANIFEST_INVALID', 'source');
        if (manifest.props === undefined)
            out.add('UI_MANIFEST_INVALID', 'props');
        else
            validateProps(manifest.props, 'props', out);
        if (manifest.slots !== undefined)
            validateSlotDeclarations(manifest.slots, 'slots', out);
        if (manifest.a11y !== undefined)
            validateA11y(manifest.a11y, 'a11y', out);
        if (!isPlainObject(manifest.implementation) || Object.keys(manifest.implementation).length === 0) {
            out.add('UI_MANIFEST_INVALID', 'implementation');
        }
        else {
            const profiles = Array.isArray(manifest.profiles)
                ? manifest.profiles.filter((item) => typeof item === 'string')
                : [];
            const profileSet = new Set(profiles);
            const implSet = new Set();
            for (const [profile, adapter] of Object.entries(manifest.implementation)) {
                const adapterPath = `implementation.${profile}`;
                if (!PROFILE_ID_SET.has(profile)) {
                    out.add('UI_MANIFEST_INVALID', adapterPath);
                    continue;
                }
                if (!profileSet.has(profile))
                    out.add('UI_MANIFEST_INVALID', adapterPath);
                if (typeof adapter !== 'string' || adapter.length === 0) {
                    out.add('UI_MANIFEST_INVALID', adapterPath);
                }
                implSet.add(profile);
            }
            for (const profile of profileSet) {
                if (!implSet.has(profile))
                    out.add('UI_MANIFEST_INVALID', `implementation.${profile}`);
            }
        }
    }
    if (manifest.events !== undefined)
        validateEvents(manifest.events, 'events', out);
    if (manifest.commands !== undefined)
        validateCommands(manifest.commands, 'commands', tier, out);
    if (manifest.i18n !== undefined)
        validateI18n(manifest.i18n, 'i18n', out);
    if (manifest.dataSources !== undefined) {
        validateDataSources(manifest.dataSources, 'dataSources', out);
    }
    if (manifest.dependencies !== undefined) {
        validateDependencies(manifest.dependencies, 'dependencies', out);
    }
    if (manifest.deprecated !== undefined)
        validateDeprecated(manifest.deprecated, 'deprecated', out);
    if (manifest.inherits !== undefined) {
        if (!Array.isArray(manifest.inherits) ||
            manifest.inherits.some((item) => typeof item !== 'string' || !PROP_NAME_RE.test(item)) ||
            new Set(manifest.inherits).size !== manifest.inherits.length) {
            out.add('UI_MANIFEST_INVALID', 'inherits');
        }
    }
    if (options.document !== undefined && tier === 'composite' && !out.items.some((d) => d.code !== 'UI_MANIFEST_INVALID')) {
        validateCompositeDocumentContract(normalizeManifest(manifest), options.document, out, '');
    }
    return out.items;
}
export function normalizeManifest(manifest) {
    const raw = isPlainObject(manifest) ? manifest : {};
    const type = typeof raw.type === 'string' ? raw.type : '';
    const version = typeof raw.version === 'string' ? raw.version : '0.0.0';
    const tier = raw.tier === 'native' ? 'native' : 'composite';
    const profiles = Array.isArray(raw.profiles)
        ? raw.profiles.filter((item) => typeof item === 'string' && PROFILE_ID_SET.has(item))
        : [];
    const props = {};
    if (isPlainObject(raw.props)) {
        for (const [name, decl] of Object.entries(raw.props)) {
            if (isPlainObject(decl) && typeof decl.type === 'string' && VALUE_TYPE_NAME_SET.has(decl.type)) {
                const out = { type: decl.type };
                if (typeof decl.required === 'boolean')
                    out.required = decl.required;
                if (typeof decl.bindable === 'boolean')
                    out.bindable = decl.bindable;
                if (Object.hasOwn(decl, 'default'))
                    out.default = decl.default;
                if (typeof decl.description === 'string')
                    out.description = decl.description;
                props[name] = out;
            }
        }
    }
    const events = {};
    if (isPlainObject(raw.events)) {
        for (const [name, decl] of Object.entries(raw.events)) {
            if (isPlainObject(decl)) {
                const out = {};
                if (isPlainObject(decl.payload))
                    out.payload = decl.payload;
                events[name] = out;
            }
            else {
                events[name] = {};
            }
        }
    }
    const commands = {};
    if (isPlainObject(raw.commands)) {
        for (const [name, decl] of Object.entries(raw.commands)) {
            if (!isPlainObject(decl))
                continue;
            const out = {};
            if (isPlainObject(decl.params))
                out.params = decl.params;
            if (Object.hasOwn(decl, 'result'))
                out.result = decl.result;
            if (isPlainObject(decl.forward) &&
                typeof decl.forward.target === 'string' &&
                typeof decl.forward.command === 'string') {
                out.forward = { target: decl.forward.target, command: decl.forward.command };
            }
            commands[name] = out;
        }
    }
    const slots = {};
    if (isPlainObject(raw.slots)) {
        for (const [name, decl] of Object.entries(raw.slots)) {
            if (!isPlainObject(decl))
                continue;
            const out = {};
            if (typeof decl.required === 'boolean')
                out.required = decl.required;
            if (typeof decl.description === 'string')
                out.description = decl.description;
            if (isPlainObject(decl.accept)) {
                const accept = {};
                for (const [argName, argDecl] of Object.entries(decl.accept)) {
                    if (isPlainObject(argDecl) && typeof argDecl.type === 'string' && VALUE_TYPE_NAME_SET.has(argDecl.type)) {
                        const argOut = { type: argDecl.type };
                        if (typeof argDecl.required === 'boolean')
                            argOut.required = argDecl.required;
                        if (Object.hasOwn(argDecl, 'default'))
                            argOut.default = argDecl.default;
                        if (typeof argDecl.description === 'string')
                            argOut.description = argDecl.description;
                        accept[argName] = argOut;
                    }
                }
                out.accept = accept;
            }
            slots[name] = out;
        }
    }
    const dataSources = {};
    if (isPlainObject(raw.dataSources)) {
        for (const [key, decl] of Object.entries(raw.dataSources)) {
            if (isPlainObject(decl) &&
                typeof decl.source === 'string' &&
                (decl.kind === 'list' || decl.kind === 'record' || decl.kind === 'value')) {
                const out = { source: decl.source, kind: decl.kind };
                if (typeof decl.required === 'boolean')
                    out.required = decl.required;
                if (typeof decl.description === 'string')
                    out.description = decl.description;
                dataSources[key] = out;
            }
        }
    }
    const dependencies = {};
    if (isPlainObject(raw.dependencies)) {
        for (const [typeName, range] of Object.entries(raw.dependencies)) {
            if (typeof range === 'string')
                dependencies[typeName] = range;
        }
    }
    const inherits = Array.isArray(raw.inherits)
        ? raw.inherits.filter((item) => typeof item === 'string')
        : [];
    const normalized = {
        type,
        version,
        tier,
        profiles,
        props,
        events,
        commands,
        slots,
        dependencies,
        deprecated: typeof raw.deprecated === 'boolean' || isPlainObject(raw.deprecated) ? raw.deprecated : false,
        inherits,
        raw,
    };
    if (typeof raw.source === 'string')
        normalized.source = raw.source;
    if (isPlainObject(raw.a11y)) {
        const a11y = {};
        if (typeof raw.a11y.labelKey === 'string')
            a11y.labelKey = raw.a11y.labelKey;
        if (typeof raw.a11y.descriptionKey === 'string')
            a11y.descriptionKey = raw.a11y.descriptionKey;
        if (isPlainObject(raw.a11y.labelParams))
            a11y.labelParams = raw.a11y.labelParams;
        if (isPlainObject(raw.a11y.descriptionParams))
            a11y.descriptionParams = raw.a11y.descriptionParams;
        if (typeof raw.a11y.role === 'string')
            a11y.role = raw.a11y.role;
        if (typeof raw.a11y.headingLevel === 'number')
            a11y.headingLevel = raw.a11y.headingLevel;
        normalized.a11y = a11y;
    }
    if (isPlainObject(raw.implementation)) {
        const implementation = {};
        for (const [profile, adapter] of Object.entries(raw.implementation)) {
            if (typeof adapter === 'string')
                implementation[profile] = adapter;
        }
        normalized.implementation = implementation;
    }
    if (isPlainObject(raw.i18n)) {
        const marker = {};
        if (typeof raw.i18n.namespace === 'string')
            marker.namespace = raw.i18n.namespace;
        if (Array.isArray(raw.i18n.keys)) {
            marker.keys = raw.i18n.keys.filter((item) => typeof item === 'string');
        }
        normalized.i18n = marker;
    }
    if (Object.keys(dataSources).length > 0)
        normalized.dataSources = dataSources;
    return normalized;
}
function collectNodeIds(node, out) {
    if (Array.isArray(node)) {
        for (const child of node)
            collectNodeIds(child, out);
        return;
    }
    if (!isPlainObject(node))
        return;
    if (typeof node.type === 'string' && typeof node.id === 'string')
        out.add(node.id);
    for (const key of ['children', 'slots', 'then', 'else', 'empty']) {
        if (node[key] !== undefined)
            collectNodeIds(node[key], out);
    }
    if (Array.isArray(node.elif)) {
        for (const branch of node.elif) {
            if (isPlainObject(branch))
                collectNodeIds(branch.then, out);
        }
    }
}
export function checkCompositeContract(manifest, doc, options = {}) {
    const out = new DiagnosticsCollector();
    validateCompositeDocumentContract(manifest, doc, out, '', options);
    return out.items;
}
function validateCompositeDocumentContract(manifest, doc, out, prefix, options = {}) {
    if (!isPlainObject(doc)) {
        out.add('UI_MANIFEST_INVALID', `${prefix}doc`);
        return;
    }
    const nameSegment = manifest.type.split('/').pop() ?? '';
    if (doc.name !== nameSegment)
        out.add('UI_MANIFEST_INVALID', `${prefix}doc.name`);
    const docDataSources = isPlainObject(doc.dataSources) ? doc.dataSources : {};
    if (manifest.dataSources !== undefined) {
        for (const [key, descriptor] of Object.entries(manifest.dataSources)) {
            const entry = docDataSources[key];
            if (!isPlainObject(entry)) {
                out.add('UI_MANIFEST_INVALID', `${prefix}dataSources.${key}`);
                continue;
            }
            if (entry.source !== descriptor.source) {
                out.add('UI_MANIFEST_INVALID', `${prefix}dataSources.${key}.source`);
            }
        }
    }
    const nodeIds = new Set();
    collectNodeIds(doc.root, nodeIds);
    const childInfo = new Map();
    const collectChildTypes = (node) => {
        if (Array.isArray(node)) {
            for (const child of node)
                collectChildTypes(child);
            return;
        }
        if (!isPlainObject(node))
            return;
        if (typeof node.type === 'string' && typeof node.id === 'string') {
            childInfo.set(node.id, node.type);
        }
        for (const key of ['children', 'slots', 'then', 'else', 'empty']) {
            if (node[key] !== undefined)
                collectChildTypes(node[key]);
        }
        if (Array.isArray(node.elif)) {
            for (const branch of node.elif) {
                if (isPlainObject(branch))
                    collectChildTypes(branch.then);
            }
        }
    };
    collectChildTypes(doc.root);
    for (const [commandName, decl] of Object.entries(manifest.commands)) {
        if (decl.forward === undefined)
            continue;
        if (!nodeIds.has(decl.forward.target)) {
            out.add('UI_COMMAND_FORWARD_INVALID', `${prefix}commands.${commandName}.forward.target`);
            continue;
        }
        const childType = childInfo.get(decl.forward.target);
        if (options.manifests !== undefined && childType !== undefined && Object.hasOwn(options.manifests, childType)) {
            const childManifest = normalizeManifest(options.manifests[childType]);
            const childCommand = childManifest.commands[decl.forward.command];
            if (childCommand === undefined) {
                out.add('UI_COMMAND_FORWARD_INVALID', `${prefix}commands.${commandName}.forward.command`);
                continue;
            }
            const expectedParams = Object.keys(decl.params ?? {}).sort();
            const actualParams = Object.keys(childCommand.params ?? {}).sort();
            if (expectedParams.join(',') !== actualParams.join(',')) {
                out.add('UI_MANIFEST_DRIFT', `${prefix}commands.${commandName}.params`);
            }
        }
    }
    const emittedEvents = new Set();
    const collectEmits = (value) => {
        if (Array.isArray(value)) {
            for (const item of value)
                collectEmits(item);
            return;
        }
        if (!isPlainObject(value))
            return;
        if (value.type === 'emit' && typeof value.event === 'string')
            emittedEvents.add(value.event);
        for (const child of Object.values(value))
            collectEmits(child);
    };
    collectEmits(doc.root);
    const manifestEvents = new Set(Object.keys(manifest.events));
    for (const event of emittedEvents) {
        if (!manifestEvents.has(event))
            out.add('UI_EVENT_UNDECLARED', `${prefix}events.${event}`);
    }
}
export function isManifestDeprecated(manifest) {
    return manifest.deprecated === true || isPlainObject(manifest.deprecated);
}
