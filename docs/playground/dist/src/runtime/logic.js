import { deepEqual } from '../expressions/ast.js';
import { exprError } from '../expressions/errors.js';
import { evaluateExpression } from '../expressions/evaluate.js';
import { parseExpressionText } from '../expressions/text.js';
import { validateExpression } from '../expressions/validate.js';
import { cloneJson, compileValue } from '../compiler/value.js';
import { isPlainObject } from '../validation/common.js';
import { cloneJsonValue } from './json.js';
import { RuntimeError } from './errors.js';
import { hashContent } from './hash.js';
export const LOGIC_MAX_STEPS = 10_000;
export const LOGIC_MAX_DEPTH = 64;
export const LOGIC_MAX_ITERATIONS = 1_000;
export const LOGIC_MAX_SCOPE_BINDINGS = 256;
const FORBIDDEN_STEP_KEYS = new Set([
    'while', 'try', 'catch', 'finally', 'throw', 'break', 'continue', 'await', 'yield',
    'parallel', 'sequence', 'class', 'eval', 'kind', 'body',
]);
const RESERVED_ARGS = new Set(['event', 'value', 'result', 'route']);
const RESERVED_NAMES = new Set([
    'values', 'meta', 'data', 'services', 'permissions', 'args',
    '$self', '$parent', '$root', '$index',
    'math', 'string', 'array', 'date', 'format', 'validate', 'types', 'i18n', 'object',
]);
const SEMVER_RE = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const EXPORT_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const ALIAS_RE = /^[a-z][a-zA-Z0-9]*$/;
function logicError(code, message) {
    return new RuntimeError(code, message);
}
/** Resolves a document `uses` entry to its injected module content. */
function resolveUsesPath(entry, modules) {
    const rawPath = entry.path;
    const localPath = rawPath.replace(/^[a-z][a-zA-Z0-9_-]*::/, '').replace(/^logic@/, '');
    if (Object.hasOwn(modules, localPath))
        return modules[localPath];
    if (Object.hasOwn(modules, rawPath))
        return modules[rawPath];
    return undefined;
}
function validatePins(uses, modules, digest) {
    const aliases = new Set();
    if (uses === undefined)
        return aliases;
    for (const [alias, entry] of Object.entries(uses)) {
        aliases.add(alias);
        if (!ALIAS_RE.test(alias)) {
            throw logicError('LOGIC_SCHEMA_INVALID', `Invalid uses alias '${alias}'.`);
        }
        const isCrossModule = /^[a-z][a-zA-Z0-9_-]*::/.test(entry.path);
        if (entry.version !== undefined && !SEMVER_RE.test(entry.version)) {
            throw logicError('LOGIC_SCHEMA_INVALID', `uses['${alias}'].version must be semver.`);
        }
        if (entry.sha256 !== undefined && !SHA256_RE.test(entry.sha256)) {
            throw logicError('LOGIC_SCHEMA_INVALID', `uses['${alias}'].sha256 must be 64 lowercase hex characters.`);
        }
        if (isCrossModule && (entry.version === undefined || entry.sha256 === undefined)) {
            throw logicError('LOGIC_SCHEMA_INVALID', `uses['${alias}'] is cross-module and requires both version and sha256 pins.`);
        }
        const content = resolveUsesPath(entry, modules);
        if (!isPlainObject(content)) {
            throw logicError('LOGIC_REF_UNRESOLVED', `uses['${alias}'] module '${entry.path}' was not resolved.`);
        }
        if (entry.version !== undefined && content.version !== entry.version) {
            throw logicError('LOGIC_MODULE_PIN_MISMATCH', `uses['${alias}'] version pin '${entry.version}' does not match module version '${String(content.version)}'.`);
        }
        if (entry.sha256 !== undefined) {
            const actual = digest(content);
            if (typeof actual !== 'string' || actual.toLowerCase() !== entry.sha256) {
                throw logicError('LOGIC_MODULE_PIN_MISMATCH', `uses['${alias}'] sha256 pin does not match module content (expected '${entry.sha256}').`);
            }
        }
    }
    return aliases;
}
function isAllowedActionType(type) {
    return type === 'operation' || type === 'ref' || type === 'local';
}
export class LogicRuntime {
    host;
    callActionDelegate;
    exports = new Map();
    aliasNames;
    digest;
    constructor(source, options = {}) {
        this.host = options.host ?? {};
        this.callActionDelegate = options.callAction;
        this.digest = options.hashContent ?? hashContent;
        const modules = options.modules ?? {};
        const usesAliases = validatePins(options.uses, modules, this.digest);
        this.aliasNames = new Set([...usesAliases, ...Object.keys(source.modules)]);
        const register = (computed, handlers, prefix) => {
            for (const [name, body] of Object.entries(computed))
                this.registerExport('computed', name, prefix, body);
            for (const [name, body] of Object.entries(handlers))
                this.registerExport('handler', name, prefix, body);
        };
        register(source.computed, source.handlers, '');
        for (const [alias, module] of Object.entries(source.modules)) {
            const computed = isPlainObject(module.computed) ? module.computed : {};
            const handlers = isPlainObject(module.handlers) ? module.handlers : {};
            register(computed, handlers, `${alias}.`);
        }
    }
    readParams(body, fullName) {
        if (body.params === undefined)
            return [];
        if (!Array.isArray(body.params) || !body.params.every((item) => typeof item === 'string')) {
            throw logicError('LOGIC_SCHEMA_INVALID', `Export '${fullName}' params must be a string array.`);
        }
        const params = [];
        const seen = new Set();
        for (const name of body.params) {
            if (!EXPORT_NAME_RE.test(name)) {
                throw logicError('LOGIC_SCHEMA_INVALID', `Export '${fullName}' has invalid param name '${name}'.`);
            }
            if (seen.has(name)) {
                throw logicError('LOGIC_NAME_DUPLICATE', `Export '${fullName}' declares param '${name}' twice.`);
            }
            if (RESERVED_ARGS.has(name) || RESERVED_NAMES.has(name) || this.aliasNames.has(name)) {
                throw logicError('LOGIC_NAME_SHADOWED', `Export '${fullName}' param '${name}' shadows a reserved name or alias.`);
            }
            seen.add(name);
            params.push(name);
        }
        return params;
    }
    registerExport(kind, name, prefix, body) {
        if (!EXPORT_NAME_RE.test(name)) {
            throw logicError('LOGIC_SCHEMA_INVALID', `Invalid logic export name '${name}'.`);
        }
        const fullName = `${prefix}${name}`;
        if (RESERVED_NAMES.has(name) || this.aliasNames.has(name)) {
            throw logicError('LOGIC_NAME_SHADOWED', `Logic export '${fullName}' shadows a reserved name or alias.`);
        }
        if (this.exports.has(fullName)) {
            throw logicError('LOGIC_NAME_DUPLICATE', `Duplicate logic export '${fullName}'.`);
        }
        if (!isPlainObject(body)) {
            throw logicError('LOGIC_SCHEMA_INVALID', `Logic export '${fullName}' must be an object.`);
        }
        const params = this.readParams(body, fullName);
        if (kind === 'computed') {
            const hasExpr = Object.hasOwn(body, 'expr');
            const hasSteps = Object.hasOwn(body, 'steps');
            if (hasExpr === hasSteps) {
                throw logicError('LOGIC_SCHEMA_INVALID', `Computed export '${fullName}' requires exactly one of expr or steps.`);
            }
        }
        else if (!Object.hasOwn(body, 'steps')) {
            throw logicError('LOGIC_SCHEMA_INVALID', `Handler export '${fullName}' requires steps.`);
        }
        this.exports.set(fullName, { kind, name, fullName, body, params });
    }
    /** Names callable from expressions (inline computed + `alias.export` computed). */
    computedFunctionNames() {
        const names = [];
        for (const def of this.exports.values()) {
            if (def.kind === 'computed')
                names.push(def.fullName);
        }
        return names;
    }
    resolveExport(fullName) {
        const def = this.exports.get(fullName);
        if (def === undefined) {
            throw logicError('LOGIC_REF_UNRESOLVED', `Logic export '${fullName}' was not resolved.`);
        }
        return def;
    }
    bindArgs(def, values) {
        if (values.length !== def.params.length) {
            throw logicError('LOGIC_ARITY_MISMATCH', `Logic export '${def.fullName}' expects ${def.params.length} argument(s), got ${values.length}.`);
        }
        const args = {};
        def.params.forEach((name, index) => {
            args[name] = values[index];
        });
        return args;
    }
    createFrame(def, values, scope, invocation) {
        const args = this.bindArgs(def, values);
        return {
            args,
            scope,
            host: this.host,
            invocation,
            scopes: [{ names: new Set(def.params), saved: [] }],
            paramNames: new Set(def.params),
            aliasNames: this.aliasNames,
        };
    }
    beginCall(def, invocation) {
        if (invocation.callStack.includes(def.fullName)) {
            throw exprError('EXPR_CYCLE', `Recursive logic call cycle detected at '${def.fullName}'.`);
        }
        invocation.callStack.push(def.fullName);
    }
    endCall(def, invocation) {
        const index = invocation.callStack.lastIndexOf(def.fullName);
        if (index >= 0)
            invocation.callStack.splice(index, 1);
    }
    /** Evaluates a pure computed export (Layer P). Synchronous; never touches host adapters. */
    evaluateComputed(fullName, values, scope = {}) {
        const def = this.resolveExport(fullName);
        if (def.kind !== 'computed') {
            throw logicError('LOGIC_REF_KIND_MISMATCH', `Logic export '${fullName}' is a handler, not a computed.`);
        }
        const invocation = { steps: 0, callStack: [] };
        return this.runComputed(def, values, scope, invocation);
    }
    runComputed(def, values, scope, invocation) {
        this.beginCall(def, invocation);
        try {
            const frame = this.createFrame(def, values, scope, invocation);
            return this.evalComputedBody(def, frame);
        }
        finally {
            this.endCall(def, invocation);
        }
    }
    /** Executes a Layer H handler export; normalizes its return into `ActionResult`. */
    async executeHandler(fullName, values, scope = {}, signal) {
        const def = this.resolveExport(fullName);
        if (def.kind !== 'handler') {
            throw logicError('LOGIC_REF_KIND_MISMATCH', `Logic export '${fullName}' is a computed, not a handler.`);
        }
        const invocation = { steps: 0, callStack: [] };
        this.beginCall(def, invocation);
        try {
            const frame = this.createFrame(def, values, scope, invocation);
            const value = await this.runSteps(def.body.steps, frame, 'handler', 0, signal);
            return { ok: true, data: value === undefined ? null : value };
        }
        finally {
            this.endCall(def, invocation);
        }
    }
    /** Whether an export exists (any kind). */
    hasExport(fullName) {
        return this.exports.has(fullName);
    }
    exportKind(fullName) {
        return this.exports.get(fullName)?.kind;
    }
    exportParams(fullName) {
        return this.exports.get(fullName)?.params;
    }
    /** `EvaluateHost.functions` hook map for document computed calls (fresh invocation per call). */
    functionsHook(invocation) {
        const hook = {};
        for (const name of this.computedFunctionNames()) {
            hook[name] = (call) => {
                if (invocation !== undefined) {
                    const def = this.resolveExport(name);
                    if (def.kind !== 'computed') {
                        throw logicError('LOGIC_REF_KIND_MISMATCH', `Logic export '${name}' is a handler, not a computed.`);
                    }
                    return this.runComputed(def, call.args, call.scope, invocation);
                }
                return this.evaluateComputed(name, call.args, call.scope);
            };
        }
        return hook;
    }
    /** Merges the computed-call hook into a host, preserving caller-provided functions. */
    hostWithFunctions(base = {}, invocation) {
        return { ...base, functions: { ...this.functionsHook(invocation), ...(base.functions ?? {}) } };
    }
    evalComputedBody(def, frame) {
        if (Object.hasOwn(def.body, 'expr')) {
            return this.evalExpressionValue(def.body.expr, frame, 'computed');
        }
        try {
            const value = this.runStepsSync(def.body.steps, frame, 'computed', 0);
            return value === undefined ? null : value;
        }
        catch (error) {
            if (error instanceof ReturnSignal)
                return error.value;
            throw error;
        }
    }
    scopeFor(frame) {
        return { ...frame.scope, args: frame.args };
    }
    evalAst(ast, frame) {
        const check = validateExpression(ast, { allowedFunctions: this.computedFunctionNames() });
        if (!check.valid) {
            const first = check.errors[0];
            if (first !== undefined)
                throw first;
            throw exprError('EXPR_NODE_INVALID', 'Expression is invalid.');
        }
        return evaluateExpression(ast, this.scopeFor(frame), this.hostWithFunctions(frame.host, frame.invocation));
    }
    /** Evaluates an expression-typed position (text or canonical AST). */
    evalExpressionValue(raw, frame, layer) {
        let ast;
        if (typeof raw === 'string') {
            try {
                ast = parseExpressionText(raw);
            }
            catch {
                throw logicError('LOGIC_EVAL_FAILED', `Invalid expression text in ${layer} export.`);
            }
        }
        else if (isPlainObject(raw) && typeof raw.kind === 'string') {
            ast = raw;
        }
        else {
            throw logicError('LOGIC_EVAL_FAILED', `Expression position must be text or a canonical AST.`);
        }
        return this.evalAst(ast, frame);
    }
    /**
     * Evaluates a `value-or-expression` position. Plain strings are literals; expressions
     * require an explicit `{ "$expr": ... }` wrapper (or a compiled value).
     */
    evalValuePosition(raw, frame) {
        if (isCompiledValue(raw))
            return this.evalCompiledValue(raw, frame);
        if (isPlainObject(raw) && (Object.hasOwn(raw, '$expr') || Object.hasOwn(raw, '$literal') || Object.hasOwn(raw, '$bind'))) {
            const compiled = compileValue(raw, 'value', { allowedFunctions: new Set(this.computedFunctionNames()) });
            const error = compiled.diagnostics.find((d) => d.severity === 'error');
            if (error !== undefined)
                throw logicError(error.code, error.message);
            return this.evalCompiledValue(compiled.value, frame);
        }
        if (Array.isArray(raw))
            return raw.map((item) => this.evalValuePosition(item, frame));
        if (isPlainObject(raw)) {
            const out = {};
            for (const [key, child] of Object.entries(raw))
                out[key] = this.evalValuePosition(child, frame);
            return out;
        }
        return cloneJsonValue(raw);
    }
    evalCompiledValue(value, frame) {
        switch (value.kind) {
            case 'literal':
                return cloneJsonValue(value.value);
            case 'expr':
                return this.evalAst(value.ast, frame);
            case 'bind':
                throw logicError('LOGIC_EVAL_FAILED', `$bind is not valid inside logic steps (got '${value.path}').`);
            case 'array':
                return value.items.map((item) => this.evalCompiledValue(item, frame));
            case 'object': {
                const out = {};
                for (const [key, child] of Object.entries(value.value))
                    out[key] = this.evalCompiledValue(child, frame);
                return out;
            }
        }
    }
    countStep(invocation, depth) {
        if (depth > LOGIC_MAX_DEPTH) {
            throw logicError('LOGIC_DEPTH_EXCEEDED', `Statement depth exceeds ${LOGIC_MAX_DEPTH}.`);
        }
        invocation.steps += 1;
        if (invocation.steps > LOGIC_MAX_STEPS) {
            throw logicError('LOGIC_STEP_BUDGET_EXCEEDED', `Step budget of ${LOGIC_MAX_STEPS} exceeded.`);
        }
    }
    asStepList(raw, what) {
        if (Array.isArray(raw)) {
            if (raw.length === 0)
                throw logicError('LOGIC_SCHEMA_INVALID', `${what} must be a non-empty step list.`);
            const out = [];
            for (const item of raw) {
                if (!isPlainObject(item))
                    throw logicError('LOGIC_SCHEMA_INVALID', `${what} step must be an object.`);
                out.push(item);
            }
            return out;
        }
        if (isPlainObject(raw))
            return [raw];
        throw logicError('LOGIC_SCHEMA_INVALID', `${what} must be a step or a non-empty step list.`);
    }
    checkForbidden(step) {
        for (const key of Object.keys(step)) {
            if (FORBIDDEN_STEP_KEYS.has(key)) {
                throw logicError('LOGIC_FORBIDDEN_CONSTRUCT', `Forbidden logic construct '${key}'.`);
            }
        }
    }
    checkBindingName(name) {
        if (!EXPORT_NAME_RE.test(name)) {
            throw logicError('LOGIC_SCHEMA_INVALID', `Invalid binding name '${name}'.`);
        }
        if (RESERVED_ARGS.has(name) || RESERVED_NAMES.has(name)) {
            throw logicError('LOGIC_NAME_SHADOWED', `Binding name '${name}' shadows a reserved name.`);
        }
    }
    enterScope(frame, bindings, allowParamShadow = false) {
        const scope = { names: new Set(), saved: [] };
        frame.scopes.push(scope);
        try {
            for (const [name, value] of bindings) {
                this.bindInScope(frame, scope, name, value, allowParamShadow);
            }
        }
        catch (error) {
            this.exitScope(frame, scope);
            throw error;
        }
        return scope;
    }
    exitScope(frame, scope) {
        for (let i = scope.saved.length - 1; i >= 0; i -= 1) {
            const entry = scope.saved[i];
            if (entry.had)
                frame.args[entry.name] = entry.previous;
            else
                delete frame.args[entry.name];
        }
        const index = frame.scopes.lastIndexOf(scope);
        if (index >= 0)
            frame.scopes.splice(index, 1);
    }
    bindInScope(frame, scope, name, value, allowParamShadow) {
        this.checkBindingName(name);
        if (scope.names.has(name)) {
            throw logicError('LOGIC_NAME_DUPLICATE', `Binding '${name}' is declared twice in the same scope.`);
        }
        if (!allowParamShadow && frame.paramNames.has(name)) {
            throw logicError('LOGIC_NAME_DUPLICATE', `Binding '${name}' duplicates a parameter.`);
        }
        if (frame.aliasNames.has(name)) {
            throw logicError('LOGIC_NAME_SHADOWED', `Binding '${name}' shadows a module alias.`);
        }
        if (scope.names.size >= LOGIC_MAX_SCOPE_BINDINGS) {
            throw logicError('LOGIC_DEPTH_EXCEEDED', `Lexical scope exceeds ${LOGIC_MAX_SCOPE_BINDINGS} bindings.`);
        }
        scope.names.add(name);
        scope.saved.push({ name, had: Object.hasOwn(frame.args, name), previous: frame.args[name] });
        frame.args[name] = value;
    }
    withScope(frame, bindings, body, allowParamShadow = false) {
        const scope = this.enterScope(frame, bindings, allowParamShadow);
        try {
            return body();
        }
        finally {
            this.exitScope(frame, scope);
        }
    }
    async withScopeAsync(frame, bindings, body, allowParamShadow = false) {
        const scope = this.enterScope(frame, bindings, allowParamShadow);
        try {
            return await body();
        }
        finally {
            this.exitScope(frame, scope);
        }
    }
    declareLet(frame, name, value) {
        if (!EXPORT_NAME_RE.test(name)) {
            throw logicError('LOGIC_SCHEMA_INVALID', `Invalid let name '${name}'.`);
        }
        if (RESERVED_ARGS.has(name) || RESERVED_NAMES.has(name) || frame.aliasNames.has(name)) {
            throw logicError('LOGIC_NAME_SHADOWED', `Let name '${name}' shadows a reserved name or alias.`);
        }
        const scope = frame.scopes[frame.scopes.length - 1];
        if (scope === undefined) {
            throw logicError('LOGIC_EVAL_FAILED', 'No active lexical scope for let.');
        }
        if (scope.names.has(name)) {
            throw logicError('LOGIC_NAME_DUPLICATE', `Binding '${name}' is declared twice in the same scope.`);
        }
        if (frame.paramNames.has(name)) {
            throw logicError('LOGIC_NAME_DUPLICATE', `Binding '${name}' duplicates a parameter.`);
        }
        if (scope.names.size >= LOGIC_MAX_SCOPE_BINDINGS) {
            throw logicError('LOGIC_DEPTH_EXCEEDED', `Lexical scope exceeds ${LOGIC_MAX_SCOPE_BINDINGS} bindings.`);
        }
        scope.names.add(name);
        scope.saved.push({ name, had: Object.hasOwn(frame.args, name), previous: frame.args[name] });
        frame.args[name] = value;
    }
    runStepsSync(raw, frame, layer, depth) {
        const steps = this.asStepList(raw, 'steps');
        for (const step of steps) {
            const value = this.execStepSync(step, frame, layer, depth);
            if (value !== undefined)
                return value;
        }
        return undefined;
    }
    async runSteps(raw, frame, layer, depth, signal) {
        const steps = this.asStepList(raw, 'steps');
        for (const step of steps) {
            if (signal?.aborted)
                throw logicError('ACTION_CANCELLED', 'Handler execution was cancelled.');
            const value = await this.execStep(step, frame, layer, depth, signal);
            if (value !== undefined)
                return value;
        }
        return undefined;
    }
    branchesOf(step) {
        if (!Object.hasOwn(step, 'then'))
            throw logicError('LOGIC_SCHEMA_INVALID', 'if step requires then.');
        const branches = [{ when: step.if, then: step.then }];
        if (step.elif !== undefined) {
            if (!Array.isArray(step.elif) || step.elif.length === 0) {
                throw logicError('LOGIC_SCHEMA_INVALID', 'elif must be a non-empty array.');
            }
            for (const branch of step.elif) {
                if (!isPlainObject(branch) || !Object.hasOwn(branch, 'when') || !Object.hasOwn(branch, 'then')) {
                    throw logicError('LOGIC_SCHEMA_INVALID', 'elif branch requires when and then.');
                }
                branches.push({ when: branch.when, then: branch.then });
            }
        }
        return branches;
    }
    evalLetStep(step, frame, layer) {
        const name = step.let;
        if (typeof name !== 'string')
            throw logicError('LOGIC_SCHEMA_INVALID', 'let requires a string name.');
        const hasExpr = Object.hasOwn(step, 'expr');
        const hasValue = Object.hasOwn(step, 'value');
        if (hasExpr === hasValue) {
            throw logicError('LOGIC_SCHEMA_INVALID', 'let requires exactly one of expr or value.');
        }
        const value = hasExpr
            ? this.evalExpressionValue(step.expr, frame, layer)
            : cloneJsonValue(step.value);
        this.declareLet(frame, name, value);
    }
    forEachItems(step, frame, layer) {
        const itemName = step.forEach;
        if (typeof itemName !== 'string')
            throw logicError('LOGIC_SCHEMA_INVALID', 'forEach requires a string item name.');
        if (!Object.hasOwn(step, 'in'))
            throw logicError('LOGIC_SCHEMA_INVALID', 'forEach step requires in.');
        if (!Object.hasOwn(step, 'steps'))
            throw logicError('LOGIC_SCHEMA_INVALID', 'forEach step requires steps.');
        const indexName = typeof step.index === 'string' ? step.index : undefined;
        this.checkBindingName(itemName);
        if (indexName !== undefined)
            this.checkBindingName(indexName);
        if (indexName !== undefined && indexName === itemName) {
            throw logicError('LOGIC_NAME_DUPLICATE', `forEach item and index both use '${itemName}'.`);
        }
        const items = this.evalExpressionValue(step.in, frame, layer);
        if (!Array.isArray(items)) {
            throw logicError('LOGIC_LOOP_NOT_ARRAY', 'forEach requires an array value.');
        }
        if (items.length > LOGIC_MAX_ITERATIONS) {
            throw logicError('LOGIC_LOOP_LIMIT_EXCEEDED', `forEach exceeds ${LOGIC_MAX_ITERATIONS} iterations.`);
        }
        return { itemName, indexName, items };
    }
    forRange(step, frame, layer) {
        const indexName = step.for;
        if (typeof indexName !== 'string')
            throw logicError('LOGIC_SCHEMA_INVALID', 'for requires a string index name.');
        this.checkBindingName(indexName);
        if (!Object.hasOwn(step, 'from') || !Object.hasOwn(step, 'to')) {
            throw logicError('LOGIC_SCHEMA_INVALID', 'for step requires from and to.');
        }
        if (!Object.hasOwn(step, 'steps'))
            throw logicError('LOGIC_SCHEMA_INVALID', 'for step requires steps.');
        const from = this.evalRangeValue(step.from, frame, layer);
        const to = this.evalRangeValue(step.to, frame, layer);
        const stepSize = step.step === undefined ? 1 : this.evalRangeValue(step.step, frame, layer);
        if (!Number.isInteger(from) || !Number.isInteger(to) || !Number.isInteger(stepSize) || stepSize === 0) {
            throw logicError('LOGIC_LOOP_INVALID_RANGE', 'for range/step must be non-zero integers.');
        }
        const count = stepSize > 0
            ? Math.max(0, Math.ceil((to - from) / stepSize))
            : Math.max(0, Math.ceil((from - to) / -stepSize));
        if (count > LOGIC_MAX_ITERATIONS) {
            throw logicError('LOGIC_LOOP_LIMIT_EXCEEDED', `for exceeds ${LOGIC_MAX_ITERATIONS} iterations.`);
        }
        return { indexName, from, stepSize, count };
    }
    execStepSync(step, frame, layer, depth) {
        this.countStep(frame.invocation, depth);
        this.checkForbidden(step);
        if (Object.hasOwn(step, 'callAction')) {
            if (layer === 'computed') {
                throw logicError('LOGIC_CALLACTION_ACTION_INVALID', 'callAction is forbidden inside a computed export.');
            }
            throw logicError('LOGIC_EVAL_FAILED', 'callAction requires handler execution (async).');
        }
        if (Object.hasOwn(step, 'if')) {
            for (const branch of this.branchesOf(step)) {
                if (this.evalCondition(branch.when, frame) === true) {
                    return this.withScope(frame, [], () => this.runStepsSync(branch.then, frame, layer, depth + 1));
                }
            }
            if (Object.hasOwn(step, 'else')) {
                return this.withScope(frame, [], () => this.runStepsSync(step.else, frame, layer, depth + 1));
            }
            return undefined;
        }
        if (Object.hasOwn(step, 'let')) {
            this.evalLetStep(step, frame, layer);
            return undefined;
        }
        if (Object.hasOwn(step, 'return')) {
            return this.evalValuePosition(step.return, frame);
        }
        if (Object.hasOwn(step, 'forEach')) {
            const { itemName, indexName, items } = this.forEachItems(step, frame, layer);
            if (items.length === 0) {
                if (Object.hasOwn(step, 'empty')) {
                    return this.withScope(frame, [], () => this.runStepsSync(step.empty, frame, layer, depth + 1));
                }
                return undefined;
            }
            for (let index = 0; index < items.length; index += 1) {
                const bindings = [[itemName, items[index]]];
                if (indexName !== undefined)
                    bindings.push([indexName, index]);
                const value = this.withScope(frame, bindings, () => this.runStepsSync(step.steps, frame, layer, depth + 1), true);
                if (value !== undefined)
                    return value;
            }
            return undefined;
        }
        if (Object.hasOwn(step, 'for')) {
            const { indexName, from, stepSize, count } = this.forRange(step, frame, layer);
            if (count === 0) {
                if (Object.hasOwn(step, 'empty')) {
                    return this.withScope(frame, [], () => this.runStepsSync(step.empty, frame, layer, depth + 1));
                }
                return undefined;
            }
            for (let k = 0; k < count; k += 1) {
                const value = this.withScope(frame, [[indexName, from + k * stepSize]], () => this.runStepsSync(step.steps, frame, layer, depth + 1), true);
                if (value !== undefined)
                    return value;
            }
            return undefined;
        }
        if (Object.hasOwn(step, 'switch')) {
            const selected = this.selectSwitchCase(step, frame, layer);
            if (selected === undefined)
                return undefined;
            return this.withScope(frame, [], () => this.runStepsSync(selected, frame, layer, depth + 1));
        }
        if (Object.hasOwn(step, 'match')) {
            const selected = this.selectMatchCase(step, frame);
            if (selected === undefined)
                return undefined;
            return this.withScope(frame, [], () => this.runStepsSync(selected, frame, layer, depth + 1));
        }
        throw logicError('LOGIC_STATEMENT_NOT_ALLOWED', `Unknown logic step (keys: ${Object.keys(step).join(', ') || 'none'}).`);
    }
    async execStep(step, frame, layer, depth, signal) {
        this.countStep(frame.invocation, depth);
        this.checkForbidden(step);
        if (Object.hasOwn(step, 'callAction')) {
            return this.execCallAction(step, frame, signal);
        }
        if (Object.hasOwn(step, 'if')) {
            for (const branch of this.branchesOf(step)) {
                if (this.evalCondition(branch.when, frame) === true) {
                    return this.withScopeAsync(frame, [], () => this.runSteps(branch.then, frame, layer, depth + 1, signal));
                }
            }
            if (Object.hasOwn(step, 'else')) {
                return this.withScopeAsync(frame, [], () => this.runSteps(step.else, frame, layer, depth + 1, signal));
            }
            return undefined;
        }
        if (Object.hasOwn(step, 'let')) {
            this.evalLetStep(step, frame, layer);
            return undefined;
        }
        if (Object.hasOwn(step, 'return')) {
            return this.evalValuePosition(step.return, frame);
        }
        if (Object.hasOwn(step, 'forEach')) {
            const { itemName, indexName, items } = this.forEachItems(step, frame, layer);
            if (items.length === 0) {
                if (Object.hasOwn(step, 'empty')) {
                    return this.withScopeAsync(frame, [], () => this.runSteps(step.empty, frame, layer, depth + 1, signal));
                }
                return undefined;
            }
            for (let index = 0; index < items.length; index += 1) {
                if (signal?.aborted)
                    throw logicError('ACTION_CANCELLED', 'Handler execution was cancelled.');
                const bindings = [[itemName, items[index]]];
                if (indexName !== undefined)
                    bindings.push([indexName, index]);
                const value = await this.withScopeAsync(frame, bindings, () => this.runSteps(step.steps, frame, layer, depth + 1, signal), true);
                if (value !== undefined)
                    return value;
            }
            return undefined;
        }
        if (Object.hasOwn(step, 'for')) {
            const { indexName, from, stepSize, count } = this.forRange(step, frame, layer);
            if (count === 0) {
                if (Object.hasOwn(step, 'empty')) {
                    return this.withScopeAsync(frame, [], () => this.runSteps(step.empty, frame, layer, depth + 1, signal));
                }
                return undefined;
            }
            for (let k = 0; k < count; k += 1) {
                if (signal?.aborted)
                    throw logicError('ACTION_CANCELLED', 'Handler execution was cancelled.');
                const value = await this.withScopeAsync(frame, [[indexName, from + k * stepSize]], () => this.runSteps(step.steps, frame, layer, depth + 1, signal), true);
                if (value !== undefined)
                    return value;
            }
            return undefined;
        }
        if (Object.hasOwn(step, 'switch')) {
            const selected = this.selectSwitchCase(step, frame, layer);
            if (selected === undefined)
                return undefined;
            return this.withScopeAsync(frame, [], () => this.runSteps(selected, frame, layer, depth + 1, signal));
        }
        if (Object.hasOwn(step, 'match')) {
            const selected = this.selectMatchCase(step, frame);
            if (selected === undefined)
                return undefined;
            return this.withScopeAsync(frame, [], () => this.runSteps(selected, frame, layer, depth + 1, signal));
        }
        throw logicError('LOGIC_STATEMENT_NOT_ALLOWED', `Unknown logic step (keys: ${Object.keys(step).join(', ') || 'none'}).`);
    }
    selectSwitchCase(step, frame, layer) {
        if (!Object.hasOwn(step, 'switch'))
            throw logicError('LOGIC_SCHEMA_INVALID', 'switch step requires a subject.');
        if (!Array.isArray(step.cases) || step.cases.length === 0) {
            throw logicError('LOGIC_SCHEMA_INVALID', 'switch step requires non-empty cases.');
        }
        const subject = this.evalExpressionValue(step.switch, frame, layer);
        for (const caseEntry of step.cases) {
            if (!isPlainObject(caseEntry) || !Object.hasOwn(caseEntry, 'when') || !Object.hasOwn(caseEntry, 'then')) {
                throw logicError('LOGIC_SCHEMA_INVALID', 'switch case requires when and then.');
            }
            const whenValue = this.evalValuePosition(caseEntry.when, frame);
            if (deepEqual(subject, whenValue))
                return caseEntry.then;
        }
        if (Object.hasOwn(step, 'default'))
            return step.default;
        return undefined;
    }
    selectMatchCase(step, frame) {
        if (!Array.isArray(step.match) || step.match.length === 0) {
            throw logicError('LOGIC_SCHEMA_INVALID', 'match step requires non-empty cases.');
        }
        for (const caseEntry of step.match) {
            if (!isPlainObject(caseEntry) || !Object.hasOwn(caseEntry, 'when') || !Object.hasOwn(caseEntry, 'then')) {
                throw logicError('LOGIC_SCHEMA_INVALID', 'match case requires when and then.');
            }
            const condition = this.evalCondition(caseEntry.when, frame);
            if (condition === true)
                return caseEntry.then;
        }
        if (Object.hasOwn(step, 'default'))
            return step.default;
        return undefined;
    }
    evalRangeValue(raw, frame, layer) {
        if (typeof raw === 'number')
            return raw;
        const value = typeof raw === 'string' || (isPlainObject(raw) && typeof raw.kind === 'string')
            ? this.evalExpressionValue(raw, frame, layer)
            : this.evalValuePosition(raw, frame);
        if (typeof value !== 'number') {
            throw logicError('LOGIC_LOOP_INVALID_RANGE', 'for range/step must evaluate to a number.');
        }
        return value;
    }
    evalCondition(raw, frame) {
        if (typeof raw === 'boolean')
            return raw;
        let value;
        if (isPlainObject(raw) && typeof raw.kind === 'string') {
            value = this.evalAst(raw, frame);
        }
        else if (typeof raw === 'string') {
            value = this.evalExpressionValue(raw, frame, 'handler');
        }
        else {
            value = this.evalValuePosition(raw, frame);
        }
        if (typeof value !== 'boolean') {
            throw logicError('LOGIC_CONDITION_NOT_BOOLEAN', 'Condition must evaluate to a boolean.');
        }
        return value;
    }
    async execCallAction(step, frame, signal) {
        const descriptor = step.callAction;
        if (!isPlainObject(descriptor)) {
            throw logicError('LOGIC_CALLACTION_ACTION_INVALID', 'callAction descriptor must be an object.');
        }
        const type = descriptor.type;
        if (!isAllowedActionType(type)) {
            throw logicError('LOGIC_CALLACTION_ACTION_INVALID', `callAction type '${String(type)}' is not allowed in logic (only operation/ref/local).`);
        }
        if (this.callActionDelegate === undefined) {
            throw logicError('ACTION_HANDLER_MISSING', 'No callAction delegate is configured for logic execution.');
        }
        if (signal?.aborted)
            throw logicError('ACTION_CANCELLED', 'Handler execution was cancelled.');
        const result = await this.callActionDelegate(cloneJson(descriptor), this.scopeFor(frame), signal);
        if (step.result !== undefined) {
            const name = step.result;
            if (typeof name !== 'string')
                throw logicError('LOGIC_SCHEMA_INVALID', 'callAction result must be a string name.');
            this.declareLet(frame, name, result);
        }
        return undefined;
    }
}
class ReturnSignal {
    value;
    constructor(value) {
        this.value = value;
    }
}
function isCompiledValue(raw) {
    return isPlainObject(raw) && typeof raw.kind === 'string' && Object.hasOwn(raw, 'kind') &&
        (raw.kind === 'literal' || raw.kind === 'expr' || raw.kind === 'bind' || raw.kind === 'object' || raw.kind === 'array');
}
export function logicSourceFromCompiled(compiled) {
    const logic = compiled.logic;
    if (logic === undefined)
        return { computed: {}, handlers: {}, modules: {} };
    const modules = {};
    for (const [alias, mod] of Object.entries(logic.modules)) {
        modules[alias] = { computed: mod.computed, handlers: mod.handlers };
    }
    return { computed: logic.computed, handlers: logic.handlers, modules };
}
export function createLogicRuntime(source, options = {}) {
    return new LogicRuntime(source, options);
}
export function evaluateComputed(runtime, name, values, scope = {}) {
    return runtime.evaluateComputed(name, values, scope);
}
