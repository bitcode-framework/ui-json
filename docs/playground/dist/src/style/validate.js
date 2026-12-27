import { makeDiagnostic } from '../validation/common.js';
import { CONTAINER_NAME_RE, DEFAULT_TOKENS, PERCENT_VALUE_RE, STYLE_ANIMATION_DIRECTION_SET, STYLE_ANIMATION_SET, STYLE_BREAKPOINT_SET, STYLE_BREAK_PROPERTY_SET, STYLE_EASING_SET, STYLE_INFINITE_ANIMATIONS, STYLE_LAYER_PROPERTY_SET, STYLE_PROPERTIES, STYLE_REDUCED_MOTION_SET, STYLE_RESERVED_SET, STYLE_STATE_SET, TOKEN_REF_RE, isStylePropertyName, } from './catalog.js';
import { breakPropertiesSupported, breakpointsSupported, featureSupported, flexLayoutSupported, overflowSupported, reactiveSupported, statesSupported, visibilitySupported, } from './capabilities.js';
const TRANSITION_KEYS = new Set([
    'properties',
    'duration',
    'easing',
    'delay',
    'reducedMotion',
]);
const ANIMATION_KEYS = new Set([
    'name',
    'duration',
    'easing',
    'delay',
    'iterations',
    'direction',
    'reducedMotion',
]);
const CONTAINER_KEYS = new Set(['name', 'type']);
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}
function tokenNamespace(token) {
    const dot = token.indexOf('.');
    return dot === -1 ? '' : token.slice(0, dot);
}
class StyleCollector {
    diagnostics = [];
    seen = new Set();
    add(code, path, message) {
        const key = `${code}|${path}`;
        if (this.seen.has(key))
            return;
        this.seen.add(key);
        this.diagnostics.push(makeDiagnostic(code, path, message));
    }
}
function checkRange(spec, value) {
    if (!Number.isFinite(value))
        return false;
    if (spec.min !== undefined) {
        if (spec.exclusiveMin === true ? !(value > spec.min) : !(value >= spec.min))
            return false;
    }
    if (spec.max !== undefined && value > spec.max)
        return false;
    return true;
}
function validatePropertyValue(prop, spec, value, path, context, collector) {
    const tokens = context.tokens ?? DEFAULT_TOKENS;
    if (isRecord(value)) {
        const keys = Object.keys(value);
        if (Object.hasOwn(value, '$token')) {
            if (keys.length !== 1) {
                collector.add('STYLE_VALUE_INVALID', path, `Style property '${prop}' token wrapper has extra keys.`);
                return;
            }
            const token = value.$token;
            if (typeof token !== 'string' || !TOKEN_REF_RE.test(token) || !tokens.has(token)) {
                collector.add('STYLE_TOKEN_UNKNOWN', path, `Unknown style token '${String(token)}'.`);
                return;
            }
            if (spec.tokenNamespace === undefined || tokenNamespace(token) !== spec.tokenNamespace) {
                collector.add('STYLE_VALUE_INVALID', path, `Token '${token}' is not valid for style property '${prop}'.`);
            }
            return;
        }
        if (Object.hasOwn(value, '$expr')) {
            if (keys.length !== 1) {
                collector.add('STYLE_VALUE_INVALID', path, `Style property '${prop}' expression wrapper has extra keys.`);
                return;
            }
            if (!reactiveSupported(context.gate)) {
                collector.add('PROFILE_STYLE_UNSUPPORTED', `${path}.$expr`, `Reactive style expressions are unsupported.`);
            }
            context.onExpr?.(value.$expr, `${path}.$expr`);
            return;
        }
        collector.add('STYLE_VALUE_INVALID', path, `Style property '${prop}' has an unsupported value object.`);
        return;
    }
    if (typeof value === 'number') {
        if (spec.kind === 'enum' || spec.kind === 'token') {
            collector.add('STYLE_VALUE_INVALID', path, `Style property '${prop}' expects an enum/token value.`);
            return;
        }
        if (!checkRange(spec, value)) {
            collector.add('STYLE_VALUE_INVALID', path, `Style property '${prop}' is out of range.`);
        }
        return;
    }
    if (typeof value === 'string') {
        if (spec.kind === 'enum') {
            if (spec.values === undefined || !spec.values.includes(value)) {
                collector.add('STYLE_VALUE_INVALID', path, `Style property '${prop}' has an invalid enum value.`);
            }
            return;
        }
        if (spec.kind === 'sizing') {
            if (!PERCENT_VALUE_RE.test(value)) {
                collector.add('STYLE_VALUE_INVALID', path, `Style property '${prop}' has an invalid percentage value.`);
            }
            return;
        }
        collector.add('STYLE_VALUE_INVALID', path, `Style property '${prop}' does not accept strings.`);
        return;
    }
    collector.add('STYLE_VALUE_INVALID', path, `Style property '${prop}' has an invalid value type.`);
}
function validateLayerProperty(prop, value, path, context, collector) {
    const spec = STYLE_PROPERTIES[prop];
    if (spec === undefined)
        return;
    const profile = context.gate.profile;
    if (spec.group === 'layout' && !flexLayoutSupported(profile, prop)) {
        collector.add('PROFILE_STYLE_UNSUPPORTED', path, `Layout property '${prop}' is unsupported on ${String(profile)}.`);
    }
    if (spec.visibilityProperty === true && !visibilitySupported(profile)) {
        collector.add('PROFILE_STYLE_UNSUPPORTED', path, `Property '${prop}' is unsupported on ${String(profile)}.`);
    }
    if (spec.overflowProperty === true && !overflowSupported(profile)) {
        collector.add('PROFILE_STYLE_UNSUPPORTED', path, `Property '${prop}' is unsupported on ${String(profile)}.`);
    }
    if (STYLE_BREAK_PROPERTY_SET.has(prop) && !breakPropertiesSupported(context.gate)) {
        collector.add('PROFILE_STYLE_UNSUPPORTED', path, `Print break property '${prop}' is unsupported on ${String(profile)}.`);
    }
    validatePropertyValue(prop, spec, value, path, context, collector);
}
export function validateStylePropertyValue(prop, value, path, gate, tokens) {
    const collector = new StyleCollector();
    if (!isStylePropertyName(prop)) {
        collector.add('STYLE_UNKNOWN_PROPERTY', path, `Unknown style property '${prop}'.`);
        return collector.diagnostics;
    }
    validateLayerProperty(prop, value, path, { gate, tokens }, collector);
    return collector.diagnostics;
}
export function validateLayer(layer, path, context, collector) {
    if (!isRecord(layer)) {
        collector.add('STYLE_VALUE_INVALID', path, 'Style layer must be an object.');
        return;
    }
    const entries = Object.entries(layer);
    if (entries.length === 0) {
        collector.add('STYLE_VALUE_INVALID', path, 'Style layer must not be empty.');
        return;
    }
    for (const [prop, value] of entries) {
        const propPath = `${path}.${prop}`;
        if (STYLE_RESERVED_SET.has(prop)) {
            collector.add('STYLE_UNKNOWN_PROPERTY', propPath, `Reserved style key '${prop}' is not allowed inside a layer.`);
            continue;
        }
        if (!isStylePropertyName(prop)) {
            collector.add('STYLE_UNKNOWN_PROPERTY', propPath, `Unknown style property '${prop}'.`);
            continue;
        }
        if (!STYLE_LAYER_PROPERTY_SET.has(prop)) {
            collector.add('STYLE_VALUE_INVALID', propPath, `Property '${prop}' is only valid in the base style layer.`);
            continue;
        }
        validateLayerProperty(prop, value, propPath, context, collector);
    }
}
function validateStateOrBreakpointMap(kind, value, path, context, collector) {
    if (!isRecord(value)) {
        collector.add('STYLE_VALUE_INVALID', path, `Style '${kind}' must be an object.`);
        return;
    }
    const entries = Object.entries(value);
    if (entries.length === 0) {
        collector.add('STYLE_VALUE_INVALID', path, `Style '${kind}' must not be empty.`);
        return;
    }
    if (kind === 'containerBreakpoints') {
        if (context.hasAncestorContainer === false) {
            collector.add('STYLE_CONTAINER_INVALID', path, 'containerBreakpoints requires an ancestor node with a container style.');
        }
        if (!featureSupported(context.gate, 'containerQueries')) {
            collector.add('PROFILE_STYLE_UNSUPPORTED', path, 'Container queries are unsupported on this profile.');
        }
    }
    else if (kind === 'states' && !statesSupported(context.gate)) {
        collector.add('PROFILE_STYLE_UNSUPPORTED', path, 'Style states are unsupported on this profile.');
    }
    else if (kind === 'breakpoints' && !breakpointsSupported(context.gate)) {
        collector.add('PROFILE_STYLE_UNSUPPORTED', path, 'Style breakpoints are unsupported on this profile.');
    }
    for (const [name, layer] of entries) {
        const entryPath = `${path}.${name}`;
        if (kind === 'states') {
            if (!STYLE_STATE_SET.has(name)) {
                collector.add('STYLE_STATE_UNKNOWN', entryPath, `Unknown style state '${name}'.`);
            }
            else if (!featureSupported(context.gate, 'states', name)) {
                collector.add('PROFILE_STYLE_UNSUPPORTED', entryPath, `Style state '${name}' is unsupported on this profile.`);
            }
        }
        else {
            if (!STYLE_BREAKPOINT_SET.has(name)) {
                collector.add('STYLE_BREAKPOINT_UNKNOWN', entryPath, `Unknown style breakpoint '${name}'.`);
            }
            else if (kind === 'breakpoints' &&
                !featureSupported(context.gate, 'breakpoints', name)) {
                collector.add('PROFILE_STYLE_UNSUPPORTED', entryPath, `Style breakpoint '${name}' is unsupported on this profile.`);
            }
            else if (kind === 'containerBreakpoints' &&
                !featureSupported(context.gate, 'containerQueries')) {
                collector.add('PROFILE_STYLE_UNSUPPORTED', entryPath, `Container queries are unsupported on this profile.`);
            }
        }
        validateLayer(layer, entryPath, context, collector);
    }
}
export function validateContainer(value, path, gate) {
    const collector = new StyleCollector();
    if (!isRecord(value)) {
        collector.add('STYLE_CONTAINER_INVALID', path, 'Style container must be an object.');
        return collector.diagnostics;
    }
    for (const key of Object.keys(value)) {
        if (!CONTAINER_KEYS.has(key)) {
            collector.add('STYLE_CONTAINER_INVALID', `${path}.${key}`, `Unknown container key '${key}'.`);
        }
    }
    if (Object.hasOwn(value, 'name')) {
        const name = value.name;
        if (typeof name !== 'string' || !CONTAINER_NAME_RE.test(name)) {
            collector.add('STYLE_CONTAINER_INVALID', `${path}.name`, 'Invalid container name.');
        }
    }
    if (Object.hasOwn(value, 'type') && value.type !== 'inline-size') {
        collector.add('STYLE_CONTAINER_INVALID', `${path}.type`, 'Invalid container type.');
    }
    if (!featureSupported(gate, 'containerQueries')) {
        collector.add('PROFILE_STYLE_UNSUPPORTED', path, 'Container queries are unsupported on this profile.');
    }
    return collector.diagnostics;
}
export function validateTransition(value, path, gate) {
    const collector = new StyleCollector();
    if (!isRecord(value)) {
        collector.add('STYLE_TRANSITION_INVALID', path, 'Style transition must be an object.');
    }
    else {
        for (const key of Object.keys(value)) {
            if (!TRANSITION_KEYS.has(key)) {
                collector.add('STYLE_TRANSITION_INVALID', `${path}.${key}`, `Unknown transition key '${key}'.`);
            }
        }
        const properties = value.properties;
        if (properties !== 'all') {
            if (!Array.isArray(properties) || properties.length === 0) {
                collector.add('STYLE_TRANSITION_INVALID', `${path}.properties`, 'Transition properties must be "all" or a non-empty array.');
            }
            else {
                const seen = new Set();
                for (const prop of properties) {
                    if (typeof prop !== 'string' || !isStylePropertyName(prop)) {
                        collector.add('STYLE_TRANSITION_INVALID', `${path}.properties`, 'Transition property is not in the style catalog.');
                        break;
                    }
                    if (seen.has(prop)) {
                        collector.add('STYLE_TRANSITION_INVALID', `${path}.properties`, 'Transition properties must be unique.');
                        break;
                    }
                    seen.add(prop);
                }
            }
        }
        if (!isFiniteNumber(value.duration) || value.duration < 0) {
            collector.add('STYLE_TRANSITION_INVALID', `${path}.duration`, 'Transition duration must be a number >= 0.');
        }
        if (Object.hasOwn(value, 'easing') && (typeof value.easing !== 'string' || !STYLE_EASING_SET.has(value.easing))) {
            collector.add('STYLE_TRANSITION_INVALID', `${path}.easing`, 'Invalid transition easing.');
        }
        if (Object.hasOwn(value, 'delay') && (!isFiniteNumber(value.delay) || value.delay < 0)) {
            collector.add('STYLE_TRANSITION_INVALID', `${path}.delay`, 'Transition delay must be a number >= 0.');
        }
        if (Object.hasOwn(value, 'reducedMotion') &&
            (typeof value.reducedMotion !== 'string' || !STYLE_REDUCED_MOTION_SET.has(value.reducedMotion))) {
            collector.add('STYLE_TRANSITION_INVALID', `${path}.reducedMotion`, 'Invalid transition reducedMotion mode.');
        }
    }
    if (!featureSupported(gate, 'transitions')) {
        collector.add('PROFILE_STYLE_UNSUPPORTED', path, 'Style transitions are unsupported on this profile.');
    }
    return collector.diagnostics;
}
export function validateAnimation(value, path, gate) {
    const collector = new StyleCollector();
    if (!isRecord(value)) {
        collector.add('STYLE_ANIMATION_INVALID', path, 'Style animation must be an object.');
    }
    else {
        for (const key of Object.keys(value)) {
            if (!ANIMATION_KEYS.has(key)) {
                collector.add('STYLE_ANIMATION_INVALID', `${path}.${key}`, `Unknown animation key '${key}'.`);
            }
        }
        const name = value.name;
        const validName = typeof name === 'string' && STYLE_ANIMATION_SET.has(name);
        if (!validName) {
            collector.add('STYLE_ANIMATION_INVALID', `${path}.name`, 'Unknown animation name.');
        }
        if (!isFiniteNumber(value.duration) || value.duration <= 0) {
            collector.add('STYLE_ANIMATION_INVALID', `${path}.duration`, 'Animation duration must be a number > 0.');
        }
        if (Object.hasOwn(value, 'easing') && (typeof value.easing !== 'string' || !STYLE_EASING_SET.has(value.easing))) {
            collector.add('STYLE_ANIMATION_INVALID', `${path}.easing`, 'Invalid animation easing.');
        }
        if (Object.hasOwn(value, 'delay') && (!isFiniteNumber(value.delay) || value.delay < 0)) {
            collector.add('STYLE_ANIMATION_INVALID', `${path}.delay`, 'Animation delay must be a number >= 0.');
        }
        if (Object.hasOwn(value, 'iterations')) {
            const iterations = value.iterations;
            if (iterations === 'infinite') {
                if (!validName || !STYLE_INFINITE_ANIMATIONS.has(String(name))) {
                    collector.add('STYLE_ANIMATION_INVALID', `${path}.iterations`, 'Infinite iterations are only valid for pulse and spin.');
                }
            }
            else if (typeof iterations !== 'number' || !Number.isInteger(iterations) || iterations < 1) {
                collector.add('STYLE_ANIMATION_INVALID', `${path}.iterations`, 'Animation iterations must be a positive integer or "infinite".');
            }
        }
        if (Object.hasOwn(value, 'direction') &&
            (typeof value.direction !== 'string' || !STYLE_ANIMATION_DIRECTION_SET.has(value.direction))) {
            collector.add('STYLE_ANIMATION_INVALID', `${path}.direction`, 'Invalid animation direction.');
        }
        if (Object.hasOwn(value, 'reducedMotion') &&
            (typeof value.reducedMotion !== 'string' || !STYLE_REDUCED_MOTION_SET.has(value.reducedMotion))) {
            collector.add('STYLE_ANIMATION_INVALID', `${path}.reducedMotion`, 'Invalid animation reducedMotion mode.');
        }
    }
    if (!featureSupported(gate, 'animations')) {
        collector.add('PROFILE_STYLE_UNSUPPORTED', path, 'Style animations are unsupported on this profile.');
    }
    return collector.diagnostics;
}
export function validateStyleNode(style, path, context) {
    const collector = new StyleCollector();
    if (!isRecord(style)) {
        collector.add('STYLE_VALUE_INVALID', path, 'Style must be an object.');
        return collector.diagnostics;
    }
    const entries = Object.entries(style);
    if (entries.length === 0) {
        collector.add('STYLE_VALUE_INVALID', path, 'Style must not be empty.');
        return collector.diagnostics;
    }
    for (const [key, value] of entries) {
        const keyPath = `${path}.${key}`;
        if (key === 'states' || key === 'breakpoints' || key === 'containerBreakpoints') {
            validateStateOrBreakpointMap(key, value, keyPath, context, collector);
            continue;
        }
        if (key === 'container') {
            for (const diagnostic of validateContainer(value, keyPath, context.gate)) {
                if (!collector.diagnostics.some((d) => d.code === diagnostic.code && d.path === diagnostic.path)) {
                    collector.diagnostics.push(diagnostic);
                }
            }
            continue;
        }
        if (key === 'transition') {
            for (const diagnostic of validateTransition(value, keyPath, context.gate)) {
                if (!collector.diagnostics.some((d) => d.code === diagnostic.code && d.path === diagnostic.path)) {
                    collector.diagnostics.push(diagnostic);
                }
            }
            continue;
        }
        if (key === 'animation') {
            for (const diagnostic of validateAnimation(value, keyPath, context.gate)) {
                if (!collector.diagnostics.some((d) => d.code === diagnostic.code && d.path === diagnostic.path)) {
                    collector.diagnostics.push(diagnostic);
                }
            }
            continue;
        }
        if (!isStylePropertyName(key)) {
            collector.add('STYLE_UNKNOWN_PROPERTY', keyPath, `Unknown style property '${key}'.`);
            continue;
        }
        validateLayerProperty(key, value, keyPath, context, collector);
    }
    return collector.diagnostics;
}
