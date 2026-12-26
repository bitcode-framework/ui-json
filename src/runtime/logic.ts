import { deepEqual } from '../expressions/ast.ts';
import { exprError } from '../expressions/errors.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import { parseExpressionText } from '../expressions/text.ts';
import type {
  EvaluateHost,
  Expression,
  ExpressionScope,
  LogicFunctionCall,
} from '../expressions/types.ts';
import { validateExpression } from '../expressions/validate.ts';
import { cloneJson, compileValue, type CompiledValue } from '../compiler/value.ts';
import type { CompiledDocument, CompiledLogic } from '../compiler/types.ts';
import { isPlainObject, type JsonRecord } from '../validation/common.ts';
import { cloneJsonValue } from './json.ts';
import { RuntimeError } from './errors.ts';
import type { ActionResult, LogicRuntimeOptions, LogicSource, RuntimeAbortSignal } from './types.ts';

export const LOGIC_MAX_STEPS = 10_000;
export const LOGIC_MAX_DEPTH = 64;
export const LOGIC_MAX_ITERATIONS = 1_000;
export const LOGIC_MAX_SCOPE_BINDINGS = 256;

const FORBIDDEN_STEP_KEYS: ReadonlySet<string> = new Set([
  'while', 'try', 'catch', 'finally', 'throw', 'break', 'continue', 'await', 'yield',
  'parallel', 'sequence', 'class', 'eval', 'kind', 'body',
]);
const RESERVED_ARGS: ReadonlySet<string> = new Set(['event', 'value', 'result', 'route']);
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  'values', 'meta', 'data', 'services', 'permissions', 'args',
  '$self', '$parent', '$root', '$index',
  'math', 'string', 'array', 'date', 'format', 'validate', 'types', 'i18n', 'object',
]);
const SEMVER_RE = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const EXPORT_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const ALIAS_RE = /^[a-z][a-zA-Z0-9]*$/;

type ExportKind = 'computed' | 'handler';

interface ExportDef {
  kind: ExportKind;
  name: string;
  fullName: string;
  body: JsonRecord;
  params: readonly string[];
}

interface Frame {
  args: Record<string, unknown>;
  scope: ExpressionScope;
  host: EvaluateHost;
}

class ReturnSignal {
  readonly value: unknown;
  constructor(value: unknown) {
    this.value = value;
  }
}

function logicError(code: string, message: string): RuntimeError {
  return new RuntimeError(code, message);
}

/** Resolves a document `uses` entry to its injected module content. */
function resolveUsesPath(entry: { path: string }, modules: Record<string, unknown>): unknown {
  const rawPath = entry.path;
  const localPath = rawPath.replace(/^[a-z][a-zA-Z0-9_-]*::/, '').replace(/^logic@/, '');
  if (Object.hasOwn(modules, localPath)) return modules[localPath];
  if (Object.hasOwn(modules, rawPath)) return modules[rawPath];
  return undefined;
}

function validatePins(
  uses: LogicRuntimeOptions['uses'],
  modules: Record<string, unknown>,
): void {
  if (uses === undefined) return;
  for (const [alias, entry] of Object.entries(uses)) {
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
      throw logicError(
        'LOGIC_SCHEMA_INVALID',
        `uses['${alias}'] is cross-module and requires both version and sha256 pins.`,
      );
    }
    const content: unknown = resolveUsesPath(entry, modules);
    if (!isPlainObject(content)) {
      throw logicError('LOGIC_REF_UNRESOLVED', `uses['${alias}'] module '${entry.path}' was not resolved.`);
    }
    if (entry.version !== undefined && content.version !== entry.version) {
      throw logicError(
        'LOGIC_MODULE_PIN_MISMATCH',
        `uses['${alias}'] version pin '${entry.version}' does not match module version '${String(content.version)}'.`,
      );
    }
    // sha256 pin: the declared digest must be well-formed (checked above); content hashing is a
    // host concern (no ambient hashing in src/), so a well-formed pin is accepted here.
  }
}

function readParams(body: JsonRecord, fullName: string): string[] {
  if (body.params === undefined) return [];
  if (!Array.isArray(body.params) || !body.params.every((item) => typeof item === 'string')) {
    throw logicError('LOGIC_SCHEMA_INVALID', `Export '${fullName}' params must be a string array.`);
  }
  const params: string[] = [];
  const seen = new Set<string>();
  for (const name of body.params as string[]) {
    if (!EXPORT_NAME_RE.test(name)) {
      throw logicError('LOGIC_SCHEMA_INVALID', `Export '${fullName}' has invalid param name '${name}'.`);
    }
    if (seen.has(name)) {
      throw logicError('LOGIC_NAME_DUPLICATE', `Export '${fullName}' declares param '${name}' twice.`);
    }
    if (RESERVED_ARGS.has(name) || RESERVED_NAMES.has(name)) {
      throw logicError('LOGIC_NAME_SHADOWED', `Export '${fullName}' param '${name}' shadows a reserved name.`);
    }
    seen.add(name);
    params.push(name);
  }
  return params;
}

function isAllowedActionType(type: unknown): boolean {
  return type === 'operation' || type === 'ref' || type === 'local';
}

export class LogicRuntime {
  private readonly host: EvaluateHost;
  private readonly callActionDelegate:
    | ((descriptor: JsonRecord, scope: ExpressionScope, signal?: RuntimeAbortSignal) => Promise<ActionResult>)
    | undefined;
  private readonly exports = new Map<string, ExportDef>();
  private steps = 0;
  private readonly callStack: string[] = [];

  constructor(source: LogicSource, options: LogicRuntimeOptions = {}) {
    this.host = options.host ?? {};
    this.callActionDelegate = options.callAction;
    const modules = options.modules ?? {};
    validatePins(options.uses, modules);
    const register = (
      computed: Record<string, unknown>,
      handlers: Record<string, unknown>,
      prefix: string,
    ): void => {
      for (const [name, body] of Object.entries(computed)) this.registerExport('computed', name, prefix, body);
      for (const [name, body] of Object.entries(handlers)) this.registerExport('handler', name, prefix, body);
    };
    register(source.computed, source.handlers, '');
    for (const [alias, module] of Object.entries(source.modules)) {
      const computed = isPlainObject(module.computed) ? module.computed : {};
      const handlers = isPlainObject(module.handlers) ? module.handlers : {};
      register(computed, handlers, `${alias}.`);
    }
  }

  private registerExport(kind: ExportKind, name: string, prefix: string, body: unknown): void {
    if (!EXPORT_NAME_RE.test(name)) {
      throw logicError('LOGIC_SCHEMA_INVALID', `Invalid logic export name '${name}'.`);
    }
    const fullName = `${prefix}${name}`;
    if (RESERVED_NAMES.has(name)) {
      throw logicError('LOGIC_NAME_SHADOWED', `Logic export '${fullName}' shadows a reserved name.`);
    }
    if (this.exports.has(fullName)) {
      throw logicError('LOGIC_NAME_DUPLICATE', `Duplicate logic export '${fullName}'.`);
    }
    if (!isPlainObject(body)) {
      throw logicError('LOGIC_SCHEMA_INVALID', `Logic export '${fullName}' must be an object.`);
    }
    const params = readParams(body, fullName);
    if (kind === 'computed') {
      const hasExpr = Object.hasOwn(body, 'expr');
      const hasSteps = Object.hasOwn(body, 'steps');
      if (hasExpr === hasSteps) {
        throw logicError('LOGIC_SCHEMA_INVALID', `Computed export '${fullName}' requires exactly one of expr or steps.`);
      }
    } else if (!Object.hasOwn(body, 'steps')) {
      throw logicError('LOGIC_SCHEMA_INVALID', `Handler export '${fullName}' requires steps.`);
    }
    this.exports.set(fullName, { kind, name, fullName, body, params });
  }

  /** Names callable from expressions (inline computed + `alias.export` computed). */
  computedFunctionNames(): string[] {
    const names: string[] = [];
    for (const def of this.exports.values()) {
      if (def.kind === 'computed') names.push(def.fullName);
    }
    return names;
  }

  private resolveExport(fullName: string): ExportDef {
    const def = this.exports.get(fullName);
    if (def === undefined) {
      throw logicError('LOGIC_REF_UNRESOLVED', `Logic export '${fullName}' was not resolved.`);
    }
    return def;
  }

  private bindArgs(def: ExportDef, values: readonly unknown[]): Record<string, unknown> {
    if (values.length !== def.params.length) {
      throw logicError(
        'LOGIC_ARITY_MISMATCH',
        `Logic export '${def.fullName}' expects ${def.params.length} argument(s), got ${values.length}.`,
      );
    }
    const args: Record<string, unknown> = {};
    def.params.forEach((name, index) => {
      args[name] = values[index];
    });
    return args;
  }

  private beginCall(def: ExportDef): void {
    if (this.callStack.includes(def.fullName)) {
      throw exprError('EXPR_CYCLE', `Recursive logic call cycle detected at '${def.fullName}'.`);
    }
    this.callStack.push(def.fullName);
  }

  private endCall(def: ExportDef): void {
    const index = this.callStack.lastIndexOf(def.fullName);
    if (index >= 0) this.callStack.splice(index, 1);
  }

  /** Evaluates a pure computed export (Layer P). Synchronous; never touches host adapters. */
  evaluateComputed(fullName: string, values: readonly unknown[], scope: ExpressionScope = {}): unknown {
    const def = this.resolveExport(fullName);
    if (def.kind !== 'computed') {
      throw logicError('LOGIC_REF_KIND_MISMATCH', `Logic export '${fullName}' is a handler, not a computed.`);
    }
    this.beginCall(def);
    try {
      const frame: Frame = { args: this.bindArgs(def, values), scope, host: this.host };
      return this.evalComputedBody(def, frame);
    } finally {
      this.endCall(def);
    }
  }

  /** Executes a Layer H handler export; normalizes its return into `ActionResult`. */
  async executeHandler(
    fullName: string,
    values: readonly unknown[],
    scope: ExpressionScope = {},
    signal?: RuntimeAbortSignal,
  ): Promise<ActionResult> {
    const def = this.resolveExport(fullName);
    if (def.kind !== 'handler') {
      throw logicError('LOGIC_REF_KIND_MISMATCH', `Logic export '${fullName}' is a computed, not a handler.`);
    }
    this.beginCall(def);
    try {
      const frame: Frame = { args: this.bindArgs(def, values), scope, host: this.host };
      const value = await this.runSteps(def.body.steps, frame, 'handler', 0, signal);
      return { ok: true, data: value === undefined ? null : value };
    } finally {
      this.endCall(def);
    }
  }

  /** Whether an export exists (any kind). */
  hasExport(fullName: string): boolean {
    return this.exports.has(fullName);
  }

  exportKind(fullName: string): ExportKind | undefined {
    return this.exports.get(fullName)?.kind;
  }

  exportParams(fullName: string): readonly string[] | undefined {
    return this.exports.get(fullName)?.params;
  }

  /** `EvaluateHost.functions` hook map for document computed calls. */
  functionsHook(): Record<string, (call: LogicFunctionCall) => unknown> {
    const hook: Record<string, (call: LogicFunctionCall) => unknown> = {};
    for (const name of this.computedFunctionNames()) {
      hook[name] = (call) => this.evaluateComputed(name, call.args, call.scope);
    }
    return hook;
  }

  /** Merges the computed-call hook into a host, preserving caller-provided functions. */
  hostWithFunctions(base: EvaluateHost = {}): EvaluateHost {
    return { ...base, functions: { ...this.functionsHook(), ...(base.functions ?? {}) } };
  }

  private evalComputedBody(def: ExportDef, frame: Frame): unknown {
    if (Object.hasOwn(def.body, 'expr')) {
      return this.evalExpressionValue(def.body.expr, frame, 'computed');
    }
    try {
      const value = this.runStepsSync(def.body.steps, frame, 'computed', 0);
      return value === undefined ? null : value;
    } catch (error) {
      if (error instanceof ReturnSignal) return error.value;
      throw error;
    }
  }

  private scopeFor(frame: Frame): ExpressionScope {
    return { ...frame.scope, args: frame.args };
  }

  private evalAst(ast: Expression, frame: Frame): unknown {
    const check = validateExpression(ast, { allowedFunctions: this.computedFunctionNames() });
    if (!check.valid) {
      const first = check.errors[0];
      if (first !== undefined) throw first;
      throw exprError('EXPR_NODE_INVALID', 'Expression is invalid.');
    }
    return evaluateExpression(ast, this.scopeFor(frame), this.hostWithFunctions(frame.host));
  }

  /** Evaluates an expression-typed position (text or canonical AST). */
  private evalExpressionValue(raw: unknown, frame: Frame, layer: 'computed' | 'handler'): unknown {
    let ast: Expression;
    if (typeof raw === 'string') {
      try {
        ast = parseExpressionText(raw);
      } catch {
        throw logicError('LOGIC_EVAL_FAILED', `Invalid expression text in ${layer} export.`);
      }
    } else if (isPlainObject(raw) && typeof raw.kind === 'string') {
      ast = raw as unknown as Expression;
    } else {
      throw logicError('LOGIC_EVAL_FAILED', `Expression position must be text or a canonical AST.`);
    }
    return this.evalAst(ast, frame);
  }

  /** Evaluates a `value-or-expression` position (value wrapper or `CompiledValue`). */
  private evalValuePosition(raw: unknown, frame: Frame, layer: 'computed' | 'handler'): unknown {
    if (isCompiledValue(raw)) return this.evalCompiledValue(raw, frame, layer);
    if (isPlainObject(raw) && (Object.hasOwn(raw, '$expr') || Object.hasOwn(raw, '$literal') || Object.hasOwn(raw, '$bind'))) {
      const compiled = compileValue(raw, 'value', { allowedFunctions: new Set(this.computedFunctionNames()) });
      const error = compiled.diagnostics.find((d) => d.severity === 'error');
      if (error !== undefined) throw logicError(error.code, error.message);
      return this.evalCompiledValue(compiled.value, frame, layer);
    }
    if (typeof raw === 'string') {
      // Plain strings are literals in value-or-expression positions EXCEPT when they parse as a
      // resolvable expression anchored at a scope root / sigil / computed call (see header note).
      const ast = tryParseReturnExpression(raw);
      if (ast !== null) return this.evalAst(ast, frame);
      return raw;
    }
    if (Array.isArray(raw)) return raw.map((item) => this.evalValuePosition(item, frame, layer));
    if (isPlainObject(raw)) {
      const out: JsonRecord = {};
      for (const [key, child] of Object.entries(raw)) out[key] = this.evalValuePosition(child, frame, layer);
      return out;
    }
    return cloneJsonValue(raw);
  }

  private evalCompiledValue(value: CompiledValue, frame: Frame, _layer: 'computed' | 'handler'): unknown {
    switch (value.kind) {
      case 'literal':
        return cloneJsonValue(value.value);
      case 'expr':
        return this.evalAst(value.ast, frame);
      case 'bind':
        throw logicError('LOGIC_EVAL_FAILED', `$bind is not valid inside logic steps (got '${value.path}').`);
      case 'array':
        return value.items.map((item) => this.evalCompiledValue(item, frame, _layer));
      case 'object': {
        const out: JsonRecord = {};
        for (const [key, child] of Object.entries(value.value)) out[key] = this.evalCompiledValue(child, frame, _layer);
        return out;
      }
    }
  }

  private countStep(depth: number): void {
    if (depth > LOGIC_MAX_DEPTH) {
      throw logicError('LOGIC_DEPTH_EXCEEDED', `Statement depth exceeds ${LOGIC_MAX_DEPTH}.`);
    }
    this.steps += 1;
    if (this.steps > LOGIC_MAX_STEPS) {
      throw logicError('LOGIC_STEP_BUDGET_EXCEEDED', `Step budget of ${LOGIC_MAX_STEPS} exceeded.`);
    }
  }

  private asStepList(raw: unknown, what: string): JsonRecord[] {
    if (Array.isArray(raw)) {
      if (raw.length === 0) throw logicError('LOGIC_SCHEMA_INVALID', `${what} must be a non-empty step list.`);
      const out: JsonRecord[] = [];
      for (const item of raw) {
        if (!isPlainObject(item)) throw logicError('LOGIC_SCHEMA_INVALID', `${what} step must be an object.`);
        out.push(item);
      }
      return out;
    }
    if (isPlainObject(raw)) return [raw];
    throw logicError('LOGIC_SCHEMA_INVALID', `${what} must be a step or a non-empty step list.`);
  }

  private checkForbidden(step: JsonRecord): void {
    for (const key of Object.keys(step)) {
      if (FORBIDDEN_STEP_KEYS.has(key)) {
        throw logicError('LOGIC_FORBIDDEN_CONSTRUCT', `Forbidden logic construct '${key}'.`);
      }
    }
  }

  private declareLet(frame: Frame, name: string, value: unknown): void {
    if (!EXPORT_NAME_RE.test(name)) {
      throw logicError('LOGIC_SCHEMA_INVALID', `Invalid let name '${name}'.`);
    }
    if (RESERVED_ARGS.has(name) || RESERVED_NAMES.has(name)) {
      throw logicError('LOGIC_NAME_SHADOWED', `Let name '${name}' shadows a reserved name.`);
    }
    if (Object.keys(frame.args).length >= LOGIC_MAX_SCOPE_BINDINGS) {
      throw logicError('LOGIC_DEPTH_EXCEEDED', `Lexical scope exceeds ${LOGIC_MAX_SCOPE_BINDINGS} bindings.`);
    }
    frame.args[name] = value;
  }

  private runStepsSync(
    raw: unknown,
    frame: Frame,
    layer: 'computed' | 'handler',
    depth: number,
  ): unknown {
    const steps = this.asStepList(raw, 'steps');
    for (const step of steps) {
      const value = this.execStepSync(step, frame, layer, depth);
      if (value !== undefined) return value;
    }
    return undefined;
  }

  private async runSteps(
    raw: unknown,
    frame: Frame,
    layer: 'computed' | 'handler',
    depth: number,
    signal?: RuntimeAbortSignal,
  ): Promise<unknown> {
    const steps = this.asStepList(raw, 'steps');
    for (const step of steps) {
      if (signal?.aborted) throw logicError('ACTION_CANCELLED', 'Handler execution was cancelled.');
      const value = await this.execStep(step, frame, layer, depth, signal);
      if (value !== undefined) return value;
    }
    return undefined;
  }

  private execStepSync(
    step: JsonRecord,
    frame: Frame,
    layer: 'computed' | 'handler',
    depth: number,
  ): unknown {
    this.countStep(depth);
    this.checkForbidden(step);
    if (Object.hasOwn(step, 'callAction')) {
      if (layer === 'computed') {
        throw logicError('LOGIC_CALLACTION_ACTION_INVALID', 'callAction is forbidden inside a computed export.');
      }
      throw logicError('LOGIC_EVAL_FAILED', 'callAction requires handler execution (async).');
    }
    return this.execPureStep(step, frame, layer, depth, (child, childDepth) =>
      this.runStepsSync(child, frame, layer, childDepth),
    );
  }

  private async execStep(
    step: JsonRecord,
    frame: Frame,
    layer: 'computed' | 'handler',
    depth: number,
    signal?: RuntimeAbortSignal,
  ): Promise<unknown> {
    this.countStep(depth);
    this.checkForbidden(step);
    if (Object.hasOwn(step, 'callAction')) {
      return this.execCallAction(step, frame, signal);
    }
    return this.execPureStep(step, frame, layer, depth, (child, childDepth) =>
      this.runSteps(child, frame, layer, childDepth, signal),
    );
  }

  private execPureStep(
    step: JsonRecord,
    frame: Frame,
    layer: 'computed' | 'handler',
    depth: number,
    runBranch: (raw: unknown, depth: number) => unknown,
  ): unknown {
    if (Object.hasOwn(step, 'if')) {
      if (!Object.hasOwn(step, 'then')) throw logicError('LOGIC_SCHEMA_INVALID', 'if step requires then.');
      const branches: Array<{ when: unknown; then: unknown }> = [{ when: step.if, then: step.then }];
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
      for (const branch of branches) {
        const condition = this.evalCondition(branch.when, frame);
        if (condition === true) return runBranch(branch.then, depth + 1);
      }
      if (Object.hasOwn(step, 'else')) return runBranch(step.else, depth + 1);
      return undefined;
    }
    if (Object.hasOwn(step, 'let')) {
      const name = step.let;
      if (typeof name !== 'string') throw logicError('LOGIC_SCHEMA_INVALID', 'let requires a string name.');
      const hasExpr = Object.hasOwn(step, 'expr');
      const hasValue = Object.hasOwn(step, 'value');
      if (hasExpr === hasValue) {
        throw logicError('LOGIC_SCHEMA_INVALID', 'let requires exactly one of expr or value.');
      }
      const value = hasExpr
        ? this.evalExpressionValue(step.expr, frame, layer)
        : cloneJsonValue(step.value);
      this.declareLet(frame, name, value);
      return undefined;
    }
    if (Object.hasOwn(step, 'return')) {
      return this.evalValuePosition(step.return, frame, layer);
    }
    if (Object.hasOwn(step, 'forEach')) {
      return this.execForEachSync(step, frame, layer, depth, runBranch);
    }
    if (Object.hasOwn(step, 'for')) {
      return this.execForSync(step, frame, layer, depth, runBranch);
    }
    if (Object.hasOwn(step, 'switch')) {
      return this.execSwitch(step, frame, layer, depth, runBranch);
    }
    if (Object.hasOwn(step, 'match')) {
      return this.execMatch(step, frame, layer, depth, runBranch);
    }
    if (Object.hasOwn(step, 'callAction')) {
      throw logicError('LOGIC_EVAL_FAILED', 'callAction reached a pure step executor.');
    }
    throw logicError('LOGIC_STATEMENT_NOT_ALLOWED', `Unknown logic step (keys: ${Object.keys(step).join(', ') || 'none'}).`);
  }

  private execForEachSync(
    step: JsonRecord,
    frame: Frame,
    layer: 'computed' | 'handler',
    depth: number,
    runBranch: (raw: unknown, depth: number) => unknown,
  ): unknown {
    const itemName = step.forEach;
    if (typeof itemName !== 'string') throw logicError('LOGIC_SCHEMA_INVALID', 'forEach requires a string item name.');
    if (!Object.hasOwn(step, 'in')) throw logicError('LOGIC_SCHEMA_INVALID', 'forEach step requires in.');
    if (!Object.hasOwn(step, 'steps')) throw logicError('LOGIC_SCHEMA_INVALID', 'forEach step requires steps.');
    const indexName = typeof step.index === 'string' ? step.index : undefined;
    for (const name of [itemName, indexName]) {
      if (name !== undefined && (RESERVED_ARGS.has(name) || RESERVED_NAMES.has(name))) {
        throw logicError('LOGIC_NAME_SHADOWED', `Loop binding '${name}' shadows a reserved name.`);
      }
    }
    const items = this.evalExpressionValue(step.in, frame, layer);
    if (!Array.isArray(items)) {
      throw logicError('LOGIC_LOOP_NOT_ARRAY', 'forEach requires an array value.');
    }
    if (items.length > LOGIC_MAX_ITERATIONS) {
      throw logicError('LOGIC_LOOP_LIMIT_EXCEEDED', `forEach exceeds ${LOGIC_MAX_ITERATIONS} iterations.`);
    }
    if (items.length === 0) {
      if (Object.hasOwn(step, 'empty')) return runBranch(step.empty, depth + 1);
      return undefined;
    }
    const saved: Array<[string, boolean, unknown]> = [];
    const save = (name: string): void => {
      const had = Object.hasOwn(frame.args, name);
      saved.push([name, had, frame.args[name]]);
    };
    save(itemName);
    if (indexName !== undefined) save(indexName);
    try {
      for (let index = 0; index < items.length; index += 1) {
        frame.args[itemName] = items[index];
        if (indexName !== undefined) frame.args[indexName] = index;
        const value = runBranch(step.steps, depth + 1);
        if (value !== undefined) return value;
      }
      return undefined;
    } finally {
      for (const [name, had, previous] of saved) {
        if (had) frame.args[name] = previous;
        else delete frame.args[name];
      }
    }
  }

  private execForSync(
    step: JsonRecord,
    frame: Frame,
    layer: 'computed' | 'handler',
    depth: number,
    runBranch: (raw: unknown, depth: number) => unknown,
  ): unknown {
    const indexName = step.for;
    if (typeof indexName !== 'string') throw logicError('LOGIC_SCHEMA_INVALID', 'for requires a string index name.');
    if (RESERVED_ARGS.has(indexName) || RESERVED_NAMES.has(indexName)) {
      throw logicError('LOGIC_NAME_SHADOWED', `Loop binding '${indexName}' shadows a reserved name.`);
    }
    if (!Object.hasOwn(step, 'from') || !Object.hasOwn(step, 'to')) {
      throw logicError('LOGIC_SCHEMA_INVALID', 'for step requires from and to.');
    }
    if (!Object.hasOwn(step, 'steps')) throw logicError('LOGIC_SCHEMA_INVALID', 'for step requires steps.');
    const from = this.evalRangeValue(step.from, frame, layer);
    const to = this.evalRangeValue(step.to, frame, layer);
    const stepSize = step.step === undefined ? 1 : this.evalRangeValue(step.step, frame, layer);
    if (!Number.isInteger(from) || !Number.isInteger(to) || !Number.isInteger(stepSize) || stepSize === 0) {
      throw logicError('LOGIC_LOOP_INVALID_RANGE', 'for range/step must be non-zero integers.');
    }
    const count = stepSize > 0 ? Math.max(0, Math.ceil((to - from) / stepSize)) : Math.max(0, Math.ceil((from - to) / -stepSize));
    if (count > LOGIC_MAX_ITERATIONS) {
      throw logicError('LOGIC_LOOP_LIMIT_EXCEEDED', `for exceeds ${LOGIC_MAX_ITERATIONS} iterations.`);
    }
    if (count === 0) {
      if (Object.hasOwn(step, 'empty')) return runBranch(step.empty, depth + 1);
      return undefined;
    }
    const had = Object.hasOwn(frame.args, indexName);
    const previous = frame.args[indexName];
    try {
      for (let k = 0; k < count; k += 1) {
        frame.args[indexName] = from + k * stepSize;
        const value = runBranch(step.steps, depth + 1);
        if (value !== undefined) return value;
      }
      return undefined;
    } finally {
      if (had) frame.args[indexName] = previous;
      else delete frame.args[indexName];
    }
  }

  private evalRangeValue(raw: unknown, frame: Frame, layer: 'computed' | 'handler'): number {
    if (typeof raw === 'number') return raw;
    const value = this.evalValuePosition(raw, frame, layer);
    if (typeof value !== 'number') {
      throw logicError('LOGIC_LOOP_INVALID_RANGE', 'for range/step must evaluate to a number.');
    }
    return value;
  }

  private execSwitch(
    step: JsonRecord,
    frame: Frame,
    layer: 'computed' | 'handler',
    depth: number,
    runBranch: (raw: unknown, depth: number) => unknown,
  ): unknown {
    if (!Object.hasOwn(step, 'switch')) throw logicError('LOGIC_SCHEMA_INVALID', 'switch step requires a subject.');
    if (!Array.isArray(step.cases) || step.cases.length === 0) {
      throw logicError('LOGIC_SCHEMA_INVALID', 'switch step requires non-empty cases.');
    }
    const subject = this.evalExpressionValue(step.switch, frame, layer);
    for (const caseEntry of step.cases as unknown[]) {
      if (!isPlainObject(caseEntry) || !Object.hasOwn(caseEntry, 'when') || !Object.hasOwn(caseEntry, 'then')) {
        throw logicError('LOGIC_SCHEMA_INVALID', 'switch case requires when and then.');
      }
      const whenValue = this.evalValuePosition(caseEntry.when, frame, layer);
      if (deepEqual(subject, whenValue)) return runBranch(caseEntry.then, depth + 1);
    }
    if (Object.hasOwn(step, 'default')) return runBranch(step.default, depth + 1);
    return undefined;
  }

  private execMatch(
    step: JsonRecord,
    frame: Frame,
    _layer: 'computed' | 'handler',
    depth: number,
    runBranch: (raw: unknown, depth: number) => unknown,
  ): unknown {
    if (!Array.isArray(step.match) || step.match.length === 0) {
      throw logicError('LOGIC_SCHEMA_INVALID', 'match step requires non-empty cases.');
    }
    for (const caseEntry of step.match as unknown[]) {
      if (!isPlainObject(caseEntry) || !Object.hasOwn(caseEntry, 'when') || !Object.hasOwn(caseEntry, 'then')) {
        throw logicError('LOGIC_SCHEMA_INVALID', 'match case requires when and then.');
      }
      const condition = this.evalCondition(caseEntry.when, frame);
      if (condition === true) return runBranch(caseEntry.then, depth + 1);
    }
    if (Object.hasOwn(step, 'default')) return runBranch(step.default, depth + 1);
    return undefined;
  }

  private evalCondition(raw: unknown, frame: Frame): boolean {
    if (typeof raw === 'boolean') return raw;
    let value: unknown;
    if (isPlainObject(raw) && typeof raw.kind === 'string') {
      value = this.evalAst(raw as unknown as Expression, frame);
    } else if (typeof raw === 'string') {
      value = this.evalExpressionValue(raw, frame, 'handler');
    } else {
      value = this.evalValuePosition(raw, frame, 'handler');
    }
    if (typeof value !== 'boolean') {
      throw logicError('LOGIC_CONDITION_NOT_BOOLEAN', 'Condition must evaluate to a boolean.');
    }
    return value;
  }

  private async execCallAction(step: JsonRecord, frame: Frame, signal?: RuntimeAbortSignal): Promise<unknown> {
    const descriptor = step.callAction;
    if (!isPlainObject(descriptor)) {
      throw logicError('LOGIC_CALLACTION_ACTION_INVALID', 'callAction descriptor must be an object.');
    }
    const type = descriptor.type;
    if (!isAllowedActionType(type)) {
      throw logicError(
        'LOGIC_CALLACTION_ACTION_INVALID',
        `callAction type '${String(type)}' is not allowed in logic (only operation/ref/local).`,
      );
    }
    if (this.callActionDelegate === undefined) {
      throw logicError('ACTION_HANDLER_MISSING', 'No callAction delegate is configured for logic execution.');
    }
    if (signal?.aborted) throw logicError('ACTION_CANCELLED', 'Handler execution was cancelled.');
    const result = await this.callActionDelegate(cloneJson(descriptor) as JsonRecord, this.scopeFor(frame), signal);
    if (step.result !== undefined) {
      const name = step.result;
      if (typeof name !== 'string') throw logicError('LOGIC_SCHEMA_INVALID', 'callAction result must be a string name.');
      this.declareLet(frame, name, result);
    }
    return undefined;
  }
}

function isCompiledValue(raw: unknown): raw is CompiledValue {
  return isPlainObject(raw) && typeof raw.kind === 'string' && Object.hasOwn(raw, 'kind') &&
    (raw.kind === 'literal' || raw.kind === 'expr' || raw.kind === 'bind' || raw.kind === 'object' || raw.kind === 'array');
}

const EXPRESSION_ANCHOR_RE = /^(?:values|meta|data|services|permissions|args|\$self|\$parent|\$root)(?:[.\[]|$)/;

/** Parses `raw` as an expression only when anchored at a scope root or calling a known function. */
export function tryParseReturnExpression(raw: string): Expression | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (EXPRESSION_ANCHOR_RE.test(trimmed)) {
    try {
      return parseExpressionText(trimmed);
    } catch {
      return null;
    }
  }
  try {
    const ast = parseExpressionText(trimmed);
    if (ast.kind === 'call') return ast;
    return null;
  } catch {
    return null;
  }
}

export function logicSourceFromCompiled(compiled: CompiledDocument): LogicSource {
  const logic = compiled.logic;
  if (logic === undefined) return { computed: {}, handlers: {}, modules: {} };
  const modules: LogicSource['modules'] = {};
  for (const [alias, mod] of Object.entries(logic.modules)) {
    modules[alias] = { computed: mod.computed, handlers: mod.handlers };
  }
  return { computed: logic.computed, handlers: logic.handlers, modules };
}

export function createLogicRuntime(
  source: LogicSource,
  options: LogicRuntimeOptions = {},
): LogicRuntime {
  return new LogicRuntime(source, options);
}

export function evaluateComputed(
  runtime: LogicRuntime,
  name: string,
  values: readonly unknown[],
  scope: ExpressionScope = {},
): unknown {
  return runtime.evaluateComputed(name, values, scope);
}

export type { CompiledLogic };
