import { canonicalizeExpression } from '../../../src/compiler/value.js';
import { isExpressionNode } from '../../../src/expressions/ast.js';
import { isPlainObject } from './diagnostics.js';
import { defineOwn } from './objects.js';
class AllowedFunctionSet extends Set {
    aliases;
    constructor(names, aliases) {
        super(names);
        this.aliases = aliases;
    }
    has(value) {
        if (super.has(value))
            return true;
        for (const alias of this.aliases) {
            if (value.startsWith(`${alias}.`))
                return true;
        }
        return false;
    }
}
export function cloneJsonValue(value) {
    if (Array.isArray(value))
        return value.map((item) => cloneJsonValue(item));
    if (isPlainObject(value)) {
        const out = {};
        for (const [key, child] of Object.entries(value))
            defineOwn(out, key, cloneJsonValue(child));
        return out;
    }
    return value;
}
/** Recursively sorts object keys by UTF-16 code units (canonical JSON key order). */
export function sortKeysDeep(value) {
    if (Array.isArray(value))
        return value.map((item) => sortKeysDeep(item));
    if (isPlainObject(value)) {
        const out = {};
        for (const key of Object.keys(value).sort())
            defineOwn(out, key, sortKeysDeep(value[key]));
        return out;
    }
    return value;
}
function collectAllowedFunctions(value) {
    const names = new Set();
    const aliases = [];
    const addLogic = (logic) => {
        if (!isPlainObject(logic))
            return;
        for (const section of ['computed', 'handlers']) {
            const map = logic[section];
            if (isPlainObject(map)) {
                for (const name of Object.keys(map))
                    names.add(name);
            }
        }
    };
    if (isPlainObject(value)) {
        addLogic(value);
        if (isPlainObject(value.logic))
            addLogic(value.logic);
        if (isPlainObject(value.uses)) {
            for (const alias of Object.keys(value.uses))
                aliases.push(alias);
        }
    }
    return new AllowedFunctionSet(names, aliases);
}
function childPath(base, key) {
    return base.length > 0 ? `${base}.${key}` : key;
}
function diagnosticToCli(diagnostic) {
    const out = {
        code: diagnostic.code,
        severity: diagnostic.severity,
        message: diagnostic.message,
    };
    if (diagnostic.path !== undefined)
        out.path = diagnostic.path;
    if (diagnostic.nodePath !== undefined)
        out.nodePath = diagnostic.nodePath;
    return out;
}
function canonicalizeExprAt(raw, path, ctx) {
    const result = canonicalizeExpression(raw, path, { allowedFunctions: ctx.allowedFunctions });
    for (const diagnostic of result.diagnostics)
        ctx.diagnostics.push(diagnosticToCli(diagnostic));
    return result.ast !== null ? result.ast : cloneJsonValue(raw);
}
function canonicalizeOrBoolean(raw, path, ctx) {
    if (typeof raw === 'boolean')
        return raw;
    return canonicalizeExprAt(raw, path, ctx);
}
/** Walks literal/value positions: canonicalizes `{ "$expr": ... }` wrappers only. */
function walkValuePositions(value, path, ctx) {
    if (Array.isArray(value)) {
        return value.map((item, index) => walkValuePositions(item, `${path}[${index}]`, ctx));
    }
    if (!isPlainObject(value))
        return value;
    const out = {};
    if (Object.hasOwn(value, '$expr')) {
        for (const [key, child] of Object.entries(value)) {
            if (key === '$expr')
                defineOwn(out, key, canonicalizeExprAt(child, `${path}.$expr`, ctx));
            else
                defineOwn(out, key, cloneJsonValue(child));
        }
        return out;
    }
    for (const [key, child] of Object.entries(value)) {
        if (key === '$literal' || key === '$bind')
            defineOwn(out, key, cloneJsonValue(child));
        else
            defineOwn(out, key, walkValuePositions(child, path.length > 0 ? `${path}.${key}` : key, ctx));
    }
    return out;
}
function walkIfBranches(value, path, ctx, walkBranch) {
    const out = {};
    for (const [key, child] of Object.entries(value)) {
        if (key === 'if') {
            out.if = canonicalizeOrBoolean(child, `${path}.if`, ctx);
        }
        else if (key === '$if') {
            out.$if = canonicalizeOrBoolean(child, `${path}.$if`, ctx);
        }
        else if (key === 'elif' && Array.isArray(child)) {
            out.elif = child.map((branch, index) => {
                if (!isPlainObject(branch))
                    return cloneJsonValue(branch);
                const branchOut = {};
                for (const [branchKey, branchValue] of Object.entries(branch)) {
                    if (branchKey === 'when') {
                        branchOut.when = canonicalizeOrBoolean(branchValue, `${path}.elif[${index}].when`, ctx);
                    }
                    else if (branchKey === 'then') {
                        branchOut.then = walkBranch(branchValue, `${path}.elif[${index}].then`);
                    }
                    else {
                        defineOwn(branchOut, branchKey, cloneJsonValue(branchValue));
                    }
                }
                return branchOut;
            });
        }
        else if (key === 'then') {
            out.then = walkBranch(child, `${path}.then`);
        }
        else if (key === 'else') {
            out.else = walkBranch(child, `${path}.else`);
        }
        else {
            defineOwn(out, key, cloneJsonValue(child));
        }
    }
    return out;
}
function walkNodeOrList(value, path, ctx) {
    if (Array.isArray(value)) {
        return value.map((item, index) => walkNodeOrList(item, `${path}[${index}]`, ctx));
    }
    if (!isPlainObject(value))
        return value;
    return walkNode(value, path, ctx);
}
function walkNode(node, path, ctx) {
    if (Object.hasOwn(node, '$if')) {
        return walkIfBranches(node, path, ctx, (branch, branchPath) => walkNodeOrList(branch, branchPath, ctx));
    }
    if (Object.hasOwn(node, '$for')) {
        const out = {};
        const raw = node.$for;
        if (isExpressionNode(raw)) {
            out.$for = canonicalizeExprAt(raw, `${path}.$for`, ctx);
        }
        else if (isPlainObject(raw)) {
            const spec = {};
            for (const [key, value] of Object.entries(raw)) {
                if (key === 'items' || key === 'key' || key === 'where') {
                    defineOwn(spec, key, canonicalizeExprAt(value, `${path}.$for.${key}`, ctx));
                }
                else {
                    defineOwn(spec, key, cloneJsonValue(value));
                }
            }
            out.$for = spec;
        }
        else {
            out.$for = canonicalizeExprAt(raw, `${path}.$for`, ctx);
        }
        for (const [key, value] of Object.entries(node)) {
            if (key === '$for')
                continue;
            if (key === 'children' || key === 'empty')
                defineOwn(out, key, walkNodeOrList(value, `${path}.${key}`, ctx));
            else
                defineOwn(out, key, cloneJsonValue(value));
        }
        return out;
    }
    if (Object.hasOwn(node, '$slot')) {
        const out = {};
        for (const [key, value] of Object.entries(node)) {
            if (key === 'args')
                out.args = walkValuePositions(value, `${path}.args`, ctx);
            else
                defineOwn(out, key, cloneJsonValue(value));
        }
        return out;
    }
    const out = {};
    for (const [key, value] of Object.entries(node)) {
        if (key === 'props' || key === 'a11y' || key === 'style') {
            defineOwn(out, key, walkValuePositions(value, `${path}.${key}`, ctx));
        }
        else if (key === 'children') {
            out.children = walkNodeOrList(value, `${path}.children`, ctx);
        }
        else if (key === 'slots' && isPlainObject(value)) {
            const slots = {};
            for (const [slotName, slotValue] of Object.entries(value)) {
                defineOwn(slots, slotName, walkNodeOrList(slotValue, `${path}.slots.${slotName}`, ctx));
            }
            out.slots = slots;
        }
        else if (key === 'events' && isPlainObject(value)) {
            const events = {};
            for (const [eventName, handler] of Object.entries(value)) {
                defineOwn(events, eventName, walkActionList(handler, `${path}.events.${eventName}`, ctx));
            }
            out.events = events;
        }
        else {
            defineOwn(out, key, cloneJsonValue(value));
        }
    }
    return out;
}
function walkActionList(value, path, ctx) {
    if (Array.isArray(value)) {
        return value.map((item, index) => walkActionList(item, `${path}[${index}]`, ctx));
    }
    if (!isPlainObject(value))
        return value;
    if (Object.hasOwn(value, 'if')) {
        return walkIfBranches(value, path, ctx, (branch, branchPath) => walkActionList(branch, branchPath, ctx));
    }
    return walkValuePositions(value, path, ctx);
}
function walkLogicSteps(value, path, ctx) {
    if (Array.isArray(value)) {
        return value.map((item, index) => walkLogicSteps(item, `${path}[${index}]`, ctx));
    }
    if (!isPlainObject(value))
        return value;
    if (Object.hasOwn(value, 'if')) {
        return walkIfBranches(value, path, ctx, (branch, branchPath) => walkLogicSteps(branch, branchPath, ctx));
    }
    if (Object.hasOwn(value, 'let')) {
        const out = {};
        for (const [key, child] of Object.entries(value)) {
            if (key === 'expr')
                out.expr = canonicalizeExprAt(child, `${path}.expr`, ctx);
            else
                defineOwn(out, key, cloneJsonValue(child));
        }
        return out;
    }
    if (Object.hasOwn(value, 'return')) {
        return {
            return: walkValuePositions(value.return, `${path}.return`, ctx),
        };
    }
    if (Object.hasOwn(value, 'callAction')) {
        const out = {};
        for (const [key, child] of Object.entries(value)) {
            if (key === 'callAction')
                out.callAction = walkValuePositions(child, `${path}.callAction`, ctx);
            else
                defineOwn(out, key, cloneJsonValue(child));
        }
        return out;
    }
    if (Object.hasOwn(value, 'forEach')) {
        const out = {};
        for (const [key, child] of Object.entries(value)) {
            if (key === 'in')
                out.in = canonicalizeExprAt(child, `${path}.in`, ctx);
            else if (key === 'steps' || key === 'empty')
                defineOwn(out, key, walkLogicSteps(child, `${path}.${key}`, ctx));
            else
                defineOwn(out, key, cloneJsonValue(child));
        }
        return out;
    }
    if (Object.hasOwn(value, 'for')) {
        const out = {};
        for (const [key, child] of Object.entries(value)) {
            if (key === 'from' || key === 'to' || key === 'step') {
                defineOwn(out, key, typeof child === 'string' || isExpressionNode(child)
                    ? canonicalizeExprAt(child, `${path}.${key}`, ctx)
                    : cloneJsonValue(child));
            }
            else if (key === 'steps' || key === 'empty') {
                defineOwn(out, key, walkLogicSteps(child, `${path}.${key}`, ctx));
            }
            else {
                defineOwn(out, key, cloneJsonValue(child));
            }
        }
        return out;
    }
    if (Object.hasOwn(value, 'switch')) {
        const out = {};
        for (const [key, child] of Object.entries(value)) {
            if (key === 'switch')
                out.switch = canonicalizeExprAt(child, `${path}.switch`, ctx);
            else if (key === 'cases' && Array.isArray(child)) {
                out.cases = child.map((entry, index) => {
                    if (!isPlainObject(entry))
                        return cloneJsonValue(entry);
                    const entryOut = {};
                    for (const [entryKey, entryValue] of Object.entries(entry)) {
                        if (entryKey === 'when') {
                            entryOut.when = walkValuePositions(entryValue, `${path}.cases[${index}].when`, ctx);
                        }
                        else if (entryKey === 'then') {
                            entryOut.then = walkLogicSteps(entryValue, `${path}.cases[${index}].then`, ctx);
                        }
                        else {
                            defineOwn(entryOut, entryKey, cloneJsonValue(entryValue));
                        }
                    }
                    return entryOut;
                });
            }
            else if (key === 'default') {
                out.default = walkLogicSteps(child, `${path}.default`, ctx);
            }
            else {
                defineOwn(out, key, cloneJsonValue(child));
            }
        }
        return out;
    }
    if (Object.hasOwn(value, 'match')) {
        const out = {};
        for (const [key, child] of Object.entries(value)) {
            if (key === 'match' && Array.isArray(child)) {
                out.match = child.map((entry, index) => {
                    if (!isPlainObject(entry))
                        return cloneJsonValue(entry);
                    const entryOut = {};
                    for (const [entryKey, entryValue] of Object.entries(entry)) {
                        if (entryKey === 'when') {
                            entryOut.when = canonicalizeOrBoolean(entryValue, `${path}.match[${index}].when`, ctx);
                        }
                        else if (entryKey === 'then') {
                            entryOut.then = walkLogicSteps(entryValue, `${path}.match[${index}].then`, ctx);
                        }
                        else {
                            defineOwn(entryOut, entryKey, cloneJsonValue(entryValue));
                        }
                    }
                    return entryOut;
                });
            }
            else if (key === 'default') {
                out.default = walkLogicSteps(child, `${path}.default`, ctx);
            }
            else {
                defineOwn(out, key, cloneJsonValue(child));
            }
        }
        return out;
    }
    return walkValuePositions(value, path, ctx);
}
function walkLogic(logic, path, ctx) {
    if (!isPlainObject(logic))
        return cloneJsonValue(logic);
    const out = {};
    for (const [key, value] of Object.entries(logic)) {
        if ((key === 'computed' || key === 'handlers') && isPlainObject(value)) {
            const map = {};
            for (const [name, def] of Object.entries(value)) {
                if (!isPlainObject(def)) {
                    defineOwn(map, name, cloneJsonValue(def));
                    continue;
                }
                const defOut = {};
                const exportPath = `${childPath(path, key)}.${name}`;
                for (const [defKey, defValue] of Object.entries(def)) {
                    if (defKey === 'expr') {
                        defOut.expr = canonicalizeExprAt(defValue, `${exportPath}.expr`, ctx);
                    }
                    else if (defKey === 'steps') {
                        defOut.steps = walkLogicSteps(defValue, `${exportPath}.steps`, ctx);
                    }
                    else {
                        defineOwn(defOut, defKey, cloneJsonValue(defValue));
                    }
                }
                defineOwn(map, name, defOut);
            }
            defineOwn(out, key, map);
        }
        else {
            defineOwn(out, key, cloneJsonValue(value));
        }
    }
    return out;
}
function walkGuard(value, path, ctx) {
    if (typeof value === 'boolean')
        return value;
    if (isExpressionNode(value))
        return canonicalizeExprAt(value, path, ctx);
    if (isPlainObject(value) && Object.hasOwn(value, 'expr')) {
        const out = {};
        for (const [key, child] of Object.entries(value)) {
            if (key === 'expr')
                out.expr = canonicalizeOrBoolean(child, `${path}.expr`, ctx);
            else if (key === 'input')
                out.input = walkValuePositions(child, `${path}.input`, ctx);
            else
                defineOwn(out, key, cloneJsonValue(child));
        }
        return out;
    }
    return canonicalizeExprAt(value, path, ctx);
}
function walkRoute(route, path, ctx) {
    if (!isPlainObject(route))
        return cloneJsonValue(route);
    const out = {};
    for (const [key, value] of Object.entries(route)) {
        const at = childPath(path, key);
        if (key === 'routes' && Array.isArray(value)) {
            out.routes = value.map((child, index) => walkRoute(child, `${at}[${index}]`, ctx));
        }
        else if (key === 'guard') {
            out.guard = walkGuard(value, at, ctx);
        }
        else if (key === 'inputs') {
            out.inputs = walkValuePositions(value, at, ctx);
        }
        else if (key === 'redirect' && isPlainObject(value)) {
            const redirect = {};
            for (const [redirectKey, redirectValue] of Object.entries(value)) {
                if (redirectKey === 'params' || redirectKey === 'query') {
                    defineOwn(redirect, redirectKey, walkValuePositions(redirectValue, `${at}.${redirectKey}`, ctx));
                }
                else {
                    defineOwn(redirect, redirectKey, cloneJsonValue(redirectValue));
                }
            }
            out.redirect = redirect;
        }
        else if (key === 'requirements' && isPlainObject(value) && Array.isArray(value.dataSources)) {
            out.requirements = {
                dataSources: value.dataSources.map((entry, index) => {
                    if (!isPlainObject(entry))
                        return cloneJsonValue(entry);
                    const descriptor = {};
                    for (const [entryKey, entryValue] of Object.entries(entry)) {
                        if (entryKey === 'params') {
                            descriptor.params = walkValuePositions(entryValue, `${at}.dataSources[${index}].params`, ctx);
                        }
                        else if (entryKey === 'when') {
                            descriptor.when = canonicalizeOrBoolean(entryValue, `${at}.dataSources[${index}].when`, ctx);
                        }
                        else {
                            defineOwn(descriptor, entryKey, cloneJsonValue(entryValue));
                        }
                    }
                    return descriptor;
                }),
            };
        }
        else if (key === 'layout') {
            out.layout = walkValuePositions(value, at, ctx);
        }
        else {
            defineOwn(out, key, cloneJsonValue(value));
        }
    }
    return out;
}
function walkDocument(doc, ctx) {
    const out = {};
    for (const [key, value] of Object.entries(doc)) {
        if (key === 'root') {
            out.root = walkNodeOrList(value, 'root', ctx);
        }
        else if (key === 'slots' && isPlainObject(value)) {
            const slots = {};
            for (const [slotName, slotDef] of Object.entries(value)) {
                if (isPlainObject(slotDef) && Object.hasOwn(slotDef, 'fallback')) {
                    const slotOut = {};
                    for (const [slotKey, slotValue] of Object.entries(slotDef)) {
                        if (slotKey === 'fallback') {
                            slotOut.fallback = walkNodeOrList(slotValue, `slots.${slotName}.fallback`, ctx);
                        }
                        else {
                            defineOwn(slotOut, slotKey, cloneJsonValue(slotValue));
                        }
                    }
                    defineOwn(slots, slotName, slotOut);
                }
                else {
                    defineOwn(slots, slotName, cloneJsonValue(slotDef));
                }
            }
            out.slots = slots;
        }
        else if (key === 'logic') {
            out.logic = walkLogic(value, 'logic', ctx);
        }
        else if (key === 'dataSources' && isPlainObject(value)) {
            const dataSources = {};
            for (const [dsName, dsDef] of Object.entries(value)) {
                if (!isPlainObject(dsDef)) {
                    defineOwn(dataSources, dsName, cloneJsonValue(dsDef));
                    continue;
                }
                const dsOut = {};
                for (const [dsKey, dsValue] of Object.entries(dsDef)) {
                    if (dsKey === 'when') {
                        dsOut.when = canonicalizeOrBoolean(dsValue, `dataSources.${dsName}.when`, ctx);
                    }
                    else if (dsKey === 'params') {
                        dsOut.params = walkValuePositions(dsValue, `dataSources.${dsName}.params`, ctx);
                    }
                    else if (dsKey === 'onStart' || dsKey === 'onSuccess' || dsKey === 'onError' || dsKey === 'onSettled') {
                        defineOwn(dsOut, dsKey, walkValuePositions(dsValue, `dataSources.${dsName}.${dsKey}`, ctx));
                    }
                    else {
                        defineOwn(dsOut, dsKey, cloneJsonValue(dsValue));
                    }
                }
                defineOwn(dataSources, dsName, dsOut);
            }
            out.dataSources = dataSources;
        }
        else if (key === 'state' || key === 'inputs') {
            defineOwn(out, key, walkValuePositions(value, key, ctx));
        }
        else {
            defineOwn(out, key, cloneJsonValue(value));
        }
    }
    return out;
}
function dispatch(value, ctx) {
    if (!isPlainObject(value))
        return cloneJsonValue(value);
    if (Object.hasOwn(value, 'root'))
        return walkDocument(value, ctx);
    if (Object.hasOwn(value, 'routes'))
        return walkRoute(value, '', ctx);
    if (Object.hasOwn(value, 'computed') || Object.hasOwn(value, 'handlers')) {
        return walkLogic(value, '', ctx);
    }
    return cloneJsonValue(value);
}
/**
 * Canonicalizes expression text to canonical ASTs in every expression-typed
 * position of a ui-json document, logic module or router document. Plain string
 * literals in value positions are never touched. Returns a deep copy.
 */
export function canonicalizeExpressions(value) {
    const ctx = {
        diagnostics: [],
        allowedFunctions: collectAllowedFunctions(value),
    };
    const out = dispatch(value, ctx);
    return { value: out, diagnostics: ctx.diagnostics };
}
