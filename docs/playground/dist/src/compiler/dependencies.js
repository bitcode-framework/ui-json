import { parseExpressionText } from '../expressions/text.js';
import { isPlainObject } from '../validation/common.js';
import { COMPILED_VALUE_KEY, isCompiledValueMarker } from './actions.js';
const PREFIX_RE = /^(\$self|\$parent|\$root|\$index|values|meta|data|services|permissions|args)(?:\.([A-Za-z_$][A-Za-z0-9_$]*)|\[([^\]]+)\])?/;
/** Returns `root.firstSegment` for a scope path, for example `values.customer.name` -> `values.customer`. */
export function scopePathPrefix(path) {
    const match = PREFIX_RE.exec(path);
    if (match === null)
        return path;
    const root = match[1] ?? '';
    if (root === '$index')
        return '$index';
    if (match[2] !== undefined)
        return `${root}.${match[2]}`;
    if (match[3] !== undefined)
        return `${root}[${match[3]}]`;
    return root;
}
function isArgsPath(path) {
    return path === 'args' || path.startsWith('args.') || path.startsWith('args[');
}
function addPath(path, out, ignoreArgs) {
    if (ignoreArgs && isArgsPath(path))
        return;
    out.add(scopePathPrefix(path));
}
const EXPR_STRING_KEYS = new Set([
    '$if',
    '$for',
    'if',
    'when',
    'items',
    'where',
    'key',
    'in',
    'from',
    'to',
    'step',
    'switch',
    'expr',
]);
const AST_KINDS = new Set(['literal', 'path', 'op', 'call', 'if']);
function isAstLike(value) {
    return isPlainObject(value) && typeof value.kind === 'string' && AST_KINDS.has(value.kind);
}
export const EMPTY_COMPUTED_LOOKUP = { computed: {}, aliases: new Map() };
function collectExpressionDeps(raw, out, calls, ignoreArgs) {
    let ast = raw;
    if (typeof raw === 'string') {
        try {
            ast = parseExpressionText(raw);
        }
        catch {
            return;
        }
    }
    collectAstDeps(ast, out, calls, ignoreArgs);
}
export function collectAstDeps(node, out, calls, ignoreArgs = false) {
    if (!isPlainObject(node))
        return;
    const kind = node.kind;
    if (kind === 'literal')
        return;
    if (kind === 'path') {
        if (typeof node.path === 'string')
            addPath(node.path, out, ignoreArgs);
        return;
    }
    if (kind === 'op' || kind === 'call') {
        if (kind === 'call' && typeof node.fn === 'string')
            calls.add(node.fn);
        if (Array.isArray(node.args)) {
            for (const arg of node.args)
                collectAstDeps(arg, out, calls, ignoreArgs);
        }
        return;
    }
    if (kind === 'if') {
        collectAstDeps(node.test, out, calls, ignoreArgs);
        collectAstDeps(node.then, out, calls, ignoreArgs);
        collectAstDeps(node.else, out, calls, ignoreArgs);
    }
}
export function collectValueDeps(value, out, calls) {
    switch (value.kind) {
        case 'literal':
            return;
        case 'expr':
            collectAstDeps(value.ast, out, calls, false);
            return;
        case 'bind':
            addPath(value.path, out, false);
            return;
        case 'array':
            for (const item of value.items)
                collectValueDeps(item, out, calls);
            return;
        case 'object':
            for (const child of Object.values(value.value))
                collectValueDeps(child, out, calls);
            return;
    }
}
/** Scans a compiled deferred descriptor tree (markers contain compiled values, style `$expr` remain raw). */
function collectDescriptorDeps(value, out, calls) {
    if (Array.isArray(value)) {
        for (const item of value)
            collectDescriptorDeps(item, out, calls);
        return;
    }
    if (!isPlainObject(value))
        return;
    if (isCompiledValueMarker(value)) {
        collectValueDeps(value[COMPILED_VALUE_KEY], out, calls);
        return;
    }
    if (Object.hasOwn(value, '$expr')) {
        collectExpressionDeps(value.$expr, out, calls, false);
        return;
    }
    if (Object.hasOwn(value, '$bind') && typeof value.$bind === 'string') {
        addPath(value.$bind, out, false);
        return;
    }
    for (const child of Object.values(value))
        collectDescriptorDeps(child, out, calls);
}
function collectRawWrappers(value, out, calls) {
    if (Array.isArray(value)) {
        for (const item of value)
            collectRawWrappers(item, out, calls);
        return;
    }
    if (!isPlainObject(value))
        return;
    if (Object.hasOwn(value, '$expr')) {
        collectExpressionDeps(value.$expr, out, calls, false);
        return;
    }
    if (Object.hasOwn(value, '$bind') && typeof value.$bind === 'string') {
        addPath(value.$bind, out, false);
        return;
    }
    if (Object.hasOwn(value, '$literal'))
        return;
    for (const child of Object.values(value))
        collectRawWrappers(child, out, calls);
}
function collectCompiledNodeDeps(node, out, calls, lookup) {
    switch (node.kind) {
        case 'component': {
            for (const prop of Object.values(node.props))
                collectValueDeps(prop, out, calls);
            for (const binding of node.bindings)
                addPath(binding.path, out, false);
            collectDescriptorDeps(node.events, out, calls);
            if (node.style !== undefined)
                collectDescriptorDeps(node.style, out, calls);
            if (node.a11y !== undefined) {
                for (const param of Object.values(node.a11y.labelParams ?? {}))
                    collectValueDeps(param, out, calls);
                for (const param of Object.values(node.a11y.descriptionParams ?? {}))
                    collectValueDeps(param, out, calls);
            }
            for (const rule of [...(node.validationRules ?? []), ...(node.fieldRules ?? [])]) {
                if (isPlainObject(rule) && isPlainObject(rule.when) && Object.hasOwn(rule.when, '$expr')) {
                    collectExpressionDeps(rule.when.$expr, out, calls, false);
                }
                if (isPlainObject(rule) && rule.params !== undefined)
                    collectRawWrappers(rule.params, out, calls);
            }
            if (node.callArgs !== undefined) {
                for (const arg of Object.values(node.callArgs))
                    collectValueDeps(arg, out, calls);
            }
            if (node.boundary === true) {
                for (const child of node.callChildren ?? [])
                    collectCompiledNodeDeps(child, out, calls, lookup);
                for (const slot of Object.values(node.slots)) {
                    for (const child of slot.children)
                        collectCompiledNodeDeps(child, out, calls, lookup);
                    for (const arg of Object.values(slot.args ?? {}))
                        collectValueDeps(arg, out, calls);
                }
                return;
            }
            for (const child of node.children)
                collectCompiledNodeDeps(child, out, calls, lookup);
            for (const slot of Object.values(node.slots)) {
                for (const child of slot.children)
                    collectCompiledNodeDeps(child, out, calls, lookup);
                for (const arg of Object.values(slot.args ?? {}))
                    collectValueDeps(arg, out, calls);
            }
            return;
        }
        case 'if': {
            for (const branch of node.branches) {
                collectAstDeps(branch.when, out, calls, false);
                for (const child of branch.then)
                    collectCompiledNodeDeps(child, out, calls, lookup);
            }
            for (const child of node.else ?? [])
                collectCompiledNodeDeps(child, out, calls, lookup);
            return;
        }
        case 'for': {
            collectAstDeps(node.items, out, calls, false);
            if (node.where !== undefined)
                collectAstDeps(node.where, out, calls, false);
            collectAstDeps(node.itemKey, out, calls, false);
            for (const child of node.children)
                collectCompiledNodeDeps(child, out, calls, lookup);
            for (const child of node.empty ?? [])
                collectCompiledNodeDeps(child, out, calls, lookup);
            return;
        }
        case 'slot': {
            for (const arg of Object.values(node.args ?? {}))
                collectValueDeps(arg, out, calls);
            for (const child of node.fallback ?? [])
                collectCompiledNodeDeps(child, out, calls, lookup);
            for (const child of node.callChildren ?? [])
                collectCompiledNodeDeps(child, out, calls, lookup);
            return;
        }
        case 'fragment': {
            for (const child of node.children)
                collectCompiledNodeDeps(child, out, calls, lookup);
            return;
        }
        case 'error':
            return;
    }
}
function scanComputedRaw(value, out, calls) {
    if (Array.isArray(value)) {
        for (const item of value)
            scanComputedRaw(item, out, calls);
        return;
    }
    if (!isPlainObject(value))
        return;
    if (Object.hasOwn(value, '$expr')) {
        collectExpressionDeps(value.$expr, out, calls, true);
        return;
    }
    if (Object.hasOwn(value, '$bind'))
        return;
    if (Object.hasOwn(value, '$literal'))
        return;
    for (const [key, child] of Object.entries(value)) {
        if (EXPR_STRING_KEYS.has(key) && (typeof child === 'string' || isAstLike(child) || typeof child === 'boolean')) {
            if (typeof child === 'boolean')
                continue;
            collectExpressionDeps(child, out, calls, true);
            continue;
        }
        scanComputedRaw(child, out, calls);
    }
}
function resolveComputedBody(fn, lookup) {
    if (Object.hasOwn(lookup.computed, fn))
        return lookup.computed[fn];
    const dot = fn.indexOf('.');
    if (dot <= 0)
        return undefined;
    const alias = fn.slice(0, dot);
    const name = fn.slice(dot + 1);
    const map = lookup.aliases.get(alias);
    if (map === undefined || !Object.hasOwn(map, name))
        return undefined;
    return map[name];
}
function scanComputedBody(body, out, calls) {
    if (!isPlainObject(body))
        return;
    if (Object.hasOwn(body, 'expr')) {
        collectExpressionDeps(body.expr, out, calls, true);
        return;
    }
    if (Object.hasOwn(body, 'steps'))
        scanComputedRaw(body.steps, out, calls);
}
/** Expands computed calls transitively (cycle-safe), adding their scope dependencies. */
export function expandComputedDependencies(out, calls, lookup) {
    const visited = new Set();
    const queue = [...calls].sort();
    while (queue.length > 0) {
        const fn = queue.shift();
        if (fn === undefined)
            break;
        if (visited.has(fn))
            continue;
        visited.add(fn);
        const body = resolveComputedBody(fn, lookup);
        if (body === undefined)
            continue;
        const nested = new Set();
        scanComputedBody(body, out, nested);
        for (const name of [...nested].sort()) {
            if (!visited.has(name))
                queue.push(name);
        }
    }
}
export function finalizeDependencies(out) {
    return [...out].sort();
}
/** Computes the static dependency set for a compiled component node. */
export function collectNodeDependencies(node, lookup = EMPTY_COMPUTED_LOOKUP) {
    const out = new Set();
    const calls = new Set();
    if (node.kind === 'component') {
        collectCompiledNodeDeps(node, out, calls, lookup);
    }
    else {
        collectCompiledNodeDeps(node, out, calls, lookup);
    }
    expandComputedDependencies(out, calls, lookup);
    return finalizeDependencies(out);
}
