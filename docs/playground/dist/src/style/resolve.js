import { evaluateExpression } from '../expressions/evaluate.js';
import { parseExpressionText } from '../expressions/text.js';
import { makeDiagnostic } from '../validation/common.js';
import { DEFAULT_TOKENS, PERCENT_VALUE_RE, SHORTHAND_EXPANSIONS, STYLE_PROPERTIES, STYLE_RESERVED_SET, isStylePropertyName, } from './catalog.js';
import { breakPropertiesSupported, breakpointsSupported, featureSupported, flexLayoutSupported, reactiveSupported, statesSupported, visibilitySupported, overflowSupported, styleGate, } from './capabilities.js';
import { parseClassName } from './classname.js';
import { validateStyleNode } from './validate.js';
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function resolveTokenSet(tokens) {
    if (tokens === undefined || tokens === null)
        return DEFAULT_TOKENS;
    if (tokens instanceof Set)
        return tokens;
    if (Array.isArray(tokens))
        return new Set(tokens);
    return new Set(Object.keys(tokens));
}
function matchesLiteral(spec, value) {
    if (spec.kind === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value))
            return false;
        if (spec.min !== undefined) {
            if (spec.exclusiveMin === true ? !(value > spec.min) : !(value >= spec.min))
                return false;
        }
        if (spec.max !== undefined && value > spec.max)
            return false;
        return true;
    }
    if (spec.kind === 'enum') {
        return typeof value === 'string' && spec.values !== undefined && spec.values.includes(value);
    }
    if (spec.kind === 'sizing') {
        if (typeof value === 'number')
            return Number.isFinite(value) && value >= 0;
        if (typeof value === 'string')
            return PERCENT_VALUE_RE.test(value);
        return false;
    }
    return false;
}
function evaluateExpressionValue(exprValue, scope) {
    try {
        const ast = typeof exprValue === 'string' ? parseExpressionText(exprValue) : exprValue;
        return { ok: true, value: evaluateExpression(ast, scope) };
    }
    catch {
        return { ok: false };
    }
}
function expandShorthands(layer) {
    const out = {};
    for (const [prop, value] of Object.entries(layer)) {
        if (Object.hasOwn(SHORTHAND_EXPANSIONS, prop))
            continue;
        out[prop] = value;
    }
    for (const [shorthand, sides] of Object.entries(SHORTHAND_EXPANSIONS)) {
        if (!Object.hasOwn(layer, shorthand))
            continue;
        const value = layer[shorthand];
        for (const side of sides) {
            if (!Object.hasOwn(out, side) && !Object.hasOwn(layer, side))
                out[side] = value;
        }
        for (const side of sides) {
            if (Object.hasOwn(layer, side))
                out[side] = layer[side];
        }
    }
    return out;
}
function makeCollector() {
    const diagnostics = [];
    const seen = new Set();
    const add = (code, path, message) => {
        const key = `${code}|${path}`;
        if (seen.has(key))
            return;
        seen.add(key);
        diagnostics.push(makeDiagnostic(code, path, message));
    };
    return { diagnostics, add };
}
function mergeLayerMaps(classNameLayers, explicitLayers) {
    const out = {};
    const names = new Set([...Object.keys(classNameLayers), ...Object.keys(explicitLayers)]);
    for (const name of names) {
        out[name] = { ...(classNameLayers[name] ?? {}), ...(explicitLayers[name] ?? {}) };
    }
    return out;
}
function readExplicitLayers(source, propertyFilter) {
    const out = {};
    if (!isRecord(source))
        return out;
    for (const [name, layer] of Object.entries(source)) {
        if (!isRecord(layer))
            continue;
        const bucket = {};
        for (const [prop, value] of Object.entries(layer)) {
            if (!isStylePropertyName(prop))
                continue;
            if (propertyFilter !== undefined && !propertyFilter(prop))
                continue;
            bucket[prop] = value;
        }
        out[name] = bucket;
    }
    return out;
}
function readExplicitBase(style) {
    const base = {};
    for (const [prop, value] of Object.entries(style)) {
        if (STYLE_RESERVED_SET.has(prop))
            continue;
        if (!isStylePropertyName(prop))
            continue;
        base[prop] = value;
    }
    return base;
}
function copyRecord(value) {
    if (!isRecord(value))
        return null;
    return { ...value };
}
export function resolveStyle(input) {
    const nodePath = input.path ?? 'root';
    const stylePath = `${nodePath}.style`;
    const classNamePath = `${nodePath}.className`;
    const gate = styleGate(input.profile ?? null, input.manifest ?? null);
    const tokens = resolveTokenSet(input.tokens);
    const scope = input.scope ?? {};
    const collector = makeCollector();
    const hasStyle = input.style !== undefined;
    const hasClassName = input.className !== undefined;
    if (!hasStyle && !hasClassName)
        return { style: null, diagnostics: [] };
    let classNameLayers = {
        base: {},
        states: {},
        breakpoints: {},
        containerBreakpoints: {},
    };
    if (hasClassName) {
        const parsed = parseClassName(input.className, classNamePath, gate, tokens);
        classNameLayers = parsed.layers;
        for (const diagnostic of parsed.diagnostics) {
            collector.add(diagnostic.code, diagnostic.path ?? classNamePath, diagnostic.message);
        }
    }
    let explicit = null;
    if (hasStyle) {
        if (isRecord(input.style)) {
            explicit = input.style;
            const styleDiagnostics = validateStyleNode(input.style, stylePath, {
                gate,
                tokens,
                hasAncestorContainer: input.hasAncestorContainer,
            });
            for (const diagnostic of styleDiagnostics) {
                collector.add(diagnostic.code, diagnostic.path ?? stylePath, diagnostic.message);
            }
        }
        else {
            collector.add('STYLE_VALUE_INVALID', stylePath, 'Style must be an object.');
        }
    }
    const explicitBase = explicit !== null ? readExplicitBase(explicit) : {};
    const explicitStates = explicit !== null ? readExplicitLayers(explicit.states) : {};
    const explicitBreakpoints = explicit !== null ? readExplicitLayers(explicit.breakpoints) : {};
    const explicitContainerBreakpoints = explicit !== null ? readExplicitLayers(explicit.containerBreakpoints) : {};
    const evaluateLayer = (layer, layerPath) => {
        const expanded = expandShorthands(layer);
        const result = {};
        for (const [prop, value] of Object.entries(expanded)) {
            const spec = STYLE_PROPERTIES[prop];
            const propPath = `${layerPath}.${prop}`;
            if (spec === undefined)
                continue;
            if (isRecord(value) && Object.hasOwn(value, '$expr') && input.deferExpr !== true) {
                if (!reactiveSupported(gate)) {
                    collector.add('PROFILE_STYLE_UNSUPPORTED', `${propPath}.$expr`, 'Reactive style expressions are unsupported.');
                    continue;
                }
                const evaluated = evaluateExpressionValue(value.$expr, scope);
                if (!evaluated.ok || !matchesLiteral(spec, evaluated.value)) {
                    collector.add('STYLE_VALUE_INVALID', propPath, `Style expression for '${prop}' did not resolve to a valid value.`);
                    continue;
                }
                result[prop] = evaluated.value;
                continue;
            }
            result[prop] = value;
        }
        return result;
    };
    const baseExpanded = expandShorthands({ ...classNameLayers.base, ...explicitBase });
    const baseEvaluated = evaluateLayer(baseExpanded, `${stylePath}.base`);
    const statesMerged = mergeLayerMaps(classNameLayers.states, explicitStates);
    const breakpointsMerged = mergeLayerMaps(classNameLayers.breakpoints, explicitBreakpoints);
    const containerBreakpointsMerged = mergeLayerMaps(classNameLayers.containerBreakpoints, explicitContainerBreakpoints);
    const evaluateNamedLayers = (layers, prefix) => {
        const out = {};
        for (const [name, layer] of Object.entries(layers)) {
            const evaluated = evaluateLayer(layer, `${stylePath}.${prefix}.${name}`);
            if (Object.keys(evaluated).length > 0)
                out[name] = evaluated;
        }
        return Object.keys(out).length > 0 ? out : undefined;
    };
    const resolved = {};
    if (Object.keys(baseEvaluated).length > 0)
        resolved.base = baseEvaluated;
    const states = evaluateNamedLayers(statesMerged, 'states');
    if (states !== undefined)
        resolved.states = states;
    const breakpoints = evaluateNamedLayers(breakpointsMerged, 'breakpoints');
    if (breakpoints !== undefined)
        resolved.breakpoints = breakpoints;
    const containerBreakpoints = evaluateNamedLayers(containerBreakpointsMerged, 'containerBreakpoints');
    if (containerBreakpoints !== undefined)
        resolved.containerBreakpoints = containerBreakpoints;
    if (explicit !== null && isRecord(explicit.container)) {
        const container = {};
        if (typeof explicit.container.name === 'string')
            container.name = explicit.container.name;
        if (typeof explicit.container.type === 'string')
            container.type = explicit.container.type;
        resolved.container = container;
    }
    if (explicit !== null) {
        const transition = copyRecord(explicit.transition);
        if (transition !== null)
            resolved.transition = transition;
        const animation = copyRecord(explicit.animation);
        if (animation !== null)
            resolved.animation = animation;
    }
    if (Object.keys(resolved).length === 0) {
        return { style: null, diagnostics: collector.diagnostics };
    }
    return { style: resolved, diagnostics: collector.diagnostics };
}
/** Exposes capability helpers for document-level checks without duplicating matrix logic. */
export const styleCapabilityChecks = {
    statesSupported,
    breakpointsSupported,
    breakPropertiesSupported,
    flexLayoutSupported,
    visibilitySupported,
    overflowSupported,
    featureSupported,
    reactiveSupported,
};
