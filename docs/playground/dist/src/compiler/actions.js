import { isLiteralPrimitive } from '../expressions/ast.js';
import { isPlainObject } from '../validation/common.js';
import { canonicalizeExpression, cloneJson, compileValue } from './value.js';
export const COMPILED_VALUE_KEY = '$compiledValue';
export function isCompiledValueMarker(value) {
    return isPlainObject(value) && Object.hasOwn(value, COMPILED_VALUE_KEY) && Object.keys(value).length === 1;
}
export function compiledValueMarker(value) {
    return { [COMPILED_VALUE_KEY]: value };
}
function compileValuePosition(raw, path, options) {
    const compiled = compileValue(raw, path, { allowedFunctions: options.allowedFunctions });
    options.diagnostics.push(...compiled.diagnostics);
    return compiledValueMarker(compiled.value);
}
function copyStaticFields(raw, out, fields) {
    for (const field of fields) {
        if (Object.hasOwn(raw, field))
            out[field] = cloneJson(raw[field]);
    }
}
const ACTION_HOOKS = ['onStart', 'onSuccess', 'onError', 'onSettled'];
function compileHooks(raw, path, out, options) {
    for (const hook of ACTION_HOOKS) {
        if (!Object.hasOwn(raw, hook))
            continue;
        const compiled = compileEffectList(raw[hook], `${path}.${hook}`, options);
        if (compiled !== null)
            out[hook] = compiled;
    }
}
function compileCondition(raw, path, options) {
    if (typeof raw === 'boolean')
        return compiledValueMarker({ kind: 'literal', value: raw });
    return compileConditionExpression(raw, path, options);
}
function compileConditionExpression(raw, path, options) {
    const compiled = canonicalizeExpression(raw, path, { allowedFunctions: options.allowedFunctions });
    options.diagnostics.push(...compiled.diagnostics);
    if (compiled.ast === null)
        return compiledValueMarker({ kind: 'literal', value: false });
    return compiledValueMarker({ kind: 'expr', ast: compiled.ast });
}
function compileConditionalAction(raw, path, options) {
    const out = {};
    out.if = compileCondition(raw.if, `${path}.if`, options);
    const then = compileActionItemOrList(raw.then, `${path}.then`, options);
    if (then !== null)
        out.then = then;
    if (Array.isArray(raw.elif)) {
        out.elif = raw.elif.map((branch, index) => {
            const branchPath = `${path}.elif[${index}]`;
            const compiledBranch = {};
            if (isPlainObject(branch)) {
                compiledBranch.when = compileCondition(branch.when, `${branchPath}.when`, options);
                const branchThen = compileActionItemOrList(branch.then, `${branchPath}.then`, options);
                if (branchThen !== null)
                    compiledBranch.then = branchThen;
            }
            return compiledBranch;
        });
    }
    if (Object.hasOwn(raw, 'else')) {
        const compiledElse = compileActionItemOrList(raw.else, `${path}.else`, options);
        if (compiledElse !== null)
            out.else = compiledElse;
    }
    return out;
}
export function compileActionItem(raw, path, options) {
    if (!isPlainObject(raw))
        return null;
    if (Object.hasOwn(raw, 'if'))
        return compileConditionalAction(raw, path, options);
    switch (raw.type) {
        case 'operation': {
            const out = {};
            copyStaticFields(raw, out, ['type', 'name', 'timeoutMs', 'idempotent']);
            if (Object.hasOwn(raw, 'input'))
                out.input = compileValuePosition(raw.input, `${path}.input`, options);
            compileHooks(raw, path, out, options);
            return out;
        }
        case 'model': {
            const out = {};
            copyStaticFields(raw, out, ['type', 'model', 'operation', 'adapter', 'customOperation']);
            if (Object.hasOwn(raw, 'id'))
                out.id = compileValuePosition(raw.id, `${path}.id`, options);
            if (Object.hasOwn(raw, 'payload'))
                out.payload = compileValuePosition(raw.payload, `${path}.payload`, options);
            compileHooks(raw, path, out, options);
            return out;
        }
        case 'url': {
            const out = {};
            copyStaticFields(raw, out, ['type', 'method', 'url', 'headers', 'idempotencyKey']);
            if (Object.hasOwn(raw, 'body'))
                out.body = compileValuePosition(raw.body, `${path}.body`, options);
            compileHooks(raw, path, out, options);
            return out;
        }
        case 'local': {
            const out = {};
            copyStaticFields(raw, out, ['type']);
            const effects = compileEffectList(raw.effects, `${path}.effects`, options);
            if (effects !== null)
                out.effects = effects;
            compileHooks(raw, path, out, options);
            return out;
        }
        case 'handler': {
            const out = {};
            copyStaticFields(raw, out, ['type', 'handlerKey', 'timeoutMs']);
            if (Object.hasOwn(raw, 'input'))
                out.input = compileValuePosition(raw.input, `${path}.input`, options);
            compileHooks(raw, path, out, options);
            return out;
        }
        case 'ref': {
            const out = {};
            copyStaticFields(raw, out, ['type', 'ref']);
            if (Object.hasOwn(raw, 'input'))
                out.input = compileValuePosition(raw.input, `${path}.input`, options);
            compileHooks(raw, path, out, options);
            return out;
        }
        case 'command': {
            const out = {};
            copyStaticFields(raw, out, ['type', 'target', 'command', 'timeoutMs']);
            if (Object.hasOwn(raw, 'input'))
                out.input = compileValuePosition(raw.input, `${path}.input`, options);
            if (Object.hasOwn(raw, 'itemKey'))
                out.itemKey = compileValuePosition(raw.itemKey, `${path}.itemKey`, options);
            compileHooks(raw, path, out, options);
            return out;
        }
        default:
            return cloneJson(raw);
    }
}
export function compileActionItemOrList(raw, path, options) {
    if (Array.isArray(raw)) {
        return raw.map((item, index) => compileActionItem(item, `${path}[${index}]`, options) ?? {});
    }
    return compileActionItem(raw, path, options) ?? {};
}
export function compileEffectList(raw, path, options) {
    if (!Array.isArray(raw))
        return null;
    return raw.map((item, index) => compileEffect(item, `${path}[${index}]`, options));
}
function compileValueMap(raw, path, options) {
    if (!isPlainObject(raw))
        return null;
    const out = {};
    for (const [key, value] of Object.entries(raw)) {
        out[key] = compileValuePosition(value, `${path}.${key}`, options);
    }
    return out;
}
export function compileEffect(raw, path, options) {
    if (!isPlainObject(raw))
        return {};
    const out = {};
    switch (raw.type) {
        case 'setValue': {
            copyStaticFields(raw, out, ['type', 'path']);
            if (Object.hasOwn(raw, 'value'))
                out.value = compileValuePosition(raw.value, `${path}.value`, options);
            return out;
        }
        case 'setMeta': {
            copyStaticFields(raw, out, ['type', 'path']);
            if (Object.hasOwn(raw, 'meta'))
                out.meta = compileValuePosition(raw.meta, `${path}.meta`, options);
            return out;
        }
        case 'setError': {
            copyStaticFields(raw, out, ['type', 'path']);
            if (Object.hasOwn(raw, 'error'))
                out.error = compileValuePosition(raw.error, `${path}.error`, options);
            return out;
        }
        case 'resetForm':
            copyStaticFields(raw, out, ['type', 'formId']);
            return out;
        case 'refreshDataSource':
        case 'invalidateKey':
            copyStaticFields(raw, out, ['type', 'key']);
            return out;
        case 'toast': {
            copyStaticFields(raw, out, ['type', 'level', 'messageKey', 'fallbackMessage']);
            if (Object.hasOwn(raw, 'message'))
                out.message = compileValuePosition(raw.message, `${path}.message`, options);
            if (Object.hasOwn(raw, 'messageParams')) {
                const params = compileValueMap(raw.messageParams, `${path}.messageParams`, options);
                if (params !== null)
                    out.messageParams = params;
            }
            return out;
        }
        case 'navigate': {
            copyStaticFields(raw, out, ['type', 'to', 'replace']);
            if (Object.hasOwn(raw, 'params')) {
                const params = compileValueMap(raw.params, `${path}.params`, options);
                if (params !== null)
                    out.params = params;
            }
            if (Object.hasOwn(raw, 'query')) {
                const query = compileValueMap(raw.query, `${path}.query`, options);
                if (query !== null)
                    out.query = query;
            }
            return out;
        }
        case 'emit': {
            copyStaticFields(raw, out, ['type', 'event']);
            if (Object.hasOwn(raw, 'payload'))
                out.payload = compileValuePosition(raw.payload, `${path}.payload`, options);
            return out;
        }
        case 'focus': {
            copyStaticFields(raw, out, ['type', 'target', 'select', 'preventScroll']);
            if (Object.hasOwn(raw, 'itemKey'))
                out.itemKey = compileValuePosition(raw.itemKey, `${path}.itemKey`, options);
            return out;
        }
        case 'scrollTo': {
            copyStaticFields(raw, out, ['type', 'target', 'block', 'inline', 'behavior']);
            if (Object.hasOwn(raw, 'itemKey'))
                out.itemKey = compileValuePosition(raw.itemKey, `${path}.itemKey`, options);
            return out;
        }
        case 'measure': {
            copyStaticFields(raw, out, ['type', 'target']);
            if (Object.hasOwn(raw, 'itemKey'))
                out.itemKey = compileValuePosition(raw.itemKey, `${path}.itemKey`, options);
            if (Object.hasOwn(raw, 'onResult')) {
                const onResult = compileEffectList(raw.onResult, `${path}.onResult`, options);
                if (onResult !== null)
                    out.onResult = onResult;
            }
            if (Object.hasOwn(raw, 'onError')) {
                const onError = compileEffectList(raw.onError, `${path}.onError`, options);
                if (onError !== null)
                    out.onError = onError;
            }
            return out;
        }
        default:
            return cloneJson(raw);
    }
}
function compiledValueToJson(value) {
    switch (value.kind) {
        case 'literal':
            return cloneJson(value.value);
        case 'bind':
            return null;
        case 'expr':
            return null;
        case 'array':
            return value.items.map(compiledValueToJson);
        case 'object': {
            const out = {};
            for (const [key, child] of Object.entries(value.value))
                out[key] = compiledValueToJson(child);
            return out;
        }
    }
}
function hasUnsafeObjectKey(value) {
    return Object.keys(value).some((key) => key.startsWith('$') || key === 'kind');
}
/** Converts a compiled value into a RenderPlan `valueOrExpr` without evaluating it. */
export function compiledValueToPlanValue(value) {
    switch (value.kind) {
        case 'literal':
            return isLiteralPrimitive(value.value) ? value.value : { $literal: cloneJson(value.value) };
        case 'expr':
            return { $expr: value.ast };
        case 'bind':
            return { $bind: value.path };
        case 'array':
            return value.items.map(compiledValueToPlanValue);
        case 'object': {
            if (hasUnsafeObjectKey(value.value))
                return { $literal: compiledValueToJson(value) };
            const out = {};
            for (const [key, child] of Object.entries(value.value))
                out[key] = compiledValueToPlanValue(child);
            return out;
        }
    }
}
function compiledValueToConditionPlan(value) {
    if (value.kind === 'literal' && typeof value.value === 'boolean')
        return value.value;
    if (value.kind === 'expr')
        return cloneJson(value.ast);
    return compiledValueToPlanValue(value);
}
/** Converts a compiled deferred descriptor tree into its plan form (value markers become `valueOrExpr`). */
export function descriptorToPlan(tree) {
    if (Array.isArray(tree))
        return tree.map((item) => descriptorToPlan(item));
    if (isPlainObject(tree)) {
        if (isCompiledValueMarker(tree))
            return compiledValueToPlanValue(tree[COMPILED_VALUE_KEY]);
        const conditional = Object.hasOwn(tree, 'if') && !Object.hasOwn(tree, 'type');
        const out = {};
        for (const [key, child] of Object.entries(tree)) {
            if (conditional && key === 'if' && isCompiledValueMarker(child)) {
                out.if = compiledValueToConditionPlan(child[COMPILED_VALUE_KEY]);
                continue;
            }
            if (conditional && key === 'elif' && Array.isArray(child)) {
                out.elif = child.map((branch) => {
                    if (!isPlainObject(branch))
                        return descriptorToPlan(branch);
                    const converted = {};
                    for (const [branchKey, branchValue] of Object.entries(branch)) {
                        if (branchKey === 'when' && isCompiledValueMarker(branchValue)) {
                            converted.when = compiledValueToConditionPlan(branchValue[COMPILED_VALUE_KEY]);
                        }
                        else {
                            converted[branchKey] = descriptorToPlan(branchValue);
                        }
                    }
                    return converted;
                });
                continue;
            }
            out[key] = descriptorToPlan(child);
        }
        return out;
    }
    return tree;
}
