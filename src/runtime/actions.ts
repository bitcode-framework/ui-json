import { exprError } from '../expressions/errors.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import type { EvaluateHost, Expression, ExpressionScope } from '../expressions/types.ts';
import { isPlainObject, makeDiagnostic, type JsonRecord } from '../validation/common.ts';
import { cloneJsonValue } from './json.ts';
import { RuntimeError, diagnosticOf } from './errors.ts';
import { executeEffects, evaluatePlanValue, type DocumentRuntimeState, type EffectContext } from './effects.ts';
import type { LogicRuntime } from './logic.ts';
import type { ActionResult, Clock, RuntimeHost } from './types.ts';
import type { Diagnostic } from '../expressions/errors.ts';

export interface ActionExecutorOptions {
  host?: RuntimeHost;
  evaluateHost?: EvaluateHost;
  state: DocumentRuntimeState;
  logic?: LogicRuntime;
  clock?: Clock;
  nodeIds?: ReadonlySet<string>;
  dataSourceKeys?: ReadonlySet<string>;
  refreshDataSource?: (key: string) => void | Promise<void>;
  invalidateDataSource?: (key: string) => void;
  resetForm?: (formId?: string) => void;
  knownFormIds?: ReadonlySet<string>;
  /** Pending key for the dispatching node (defaults to '') */
  pendingKey?: string;
  profileActions?: readonly string[] | null;
  signals?: Map<string, { controller: AbortControllerLike }>;
}
export interface AbortControllerLike {
  signal: { aborted: boolean };
  abort(): void;
}

class TimeoutError extends Error {
  readonly code = 'ACTION_TIMEOUT';
  constructor() { super('Action timed out.'); }
}

const PROFILE_ACTION_SET = new Set(['operation', 'model', 'url', 'local', 'handler', 'ref', 'command']);

export function normalizeActionResult(raw: unknown): ActionResult {
  if (isPlainObject(raw) && typeof raw.ok === 'boolean') {
    const result: ActionResult = {
      ok: raw.ok,
      data: cloneJsonValue(raw.data ?? null),
      errors: isPlainObject(raw.errors) ? (cloneJsonValue(raw.errors) as Record<string, unknown>) : {},
      errorList: normalizeErrorList(raw.errorList),
      effects: Array.isArray(raw.effects) ? cloneJsonValue(raw.effects) as unknown[] : [],
    };
    if (raw.ok === false && (result.errorList?.length ?? 0) === 0) {
      result.errorList = [{ code: 'ACTION_FAILED' }];
    }
    return result;
  }
  if (raw === undefined) return { ok: true, data: null, errors: {}, errorList: [], effects: [] };
  if (isPlainObject(raw)) {
    return { ok: true, data: cloneJsonValue(raw), errors: {}, errorList: [], effects: [] };
  }
  return { ok: true, data: cloneJsonValue(raw), errors: {}, errorList: [], effects: [] };
}

function normalizeErrorList(raw: unknown): ActionResult['errorList'] {
  if (!Array.isArray(raw)) return [];
  const out: NonNullable<ActionResult['errorList']> = [];
  for (const item of raw) {
    if (typeof item === 'string') { out.push({ code: item }); continue; }
    if (isPlainObject(item) && typeof item.code === 'string') {
      out.push({
        code: item.code,
        ...(typeof item.field === 'string' ? { field: item.field } : {}),
        ...(typeof item.message === 'string' ? { message: item.message } : {}),
        ...(typeof item.messageKey === 'string' ? { messageKey: item.messageKey } : {}),
        ...(isPlainObject(item.params) ? { params: item.params as Record<string, unknown> } : {}),
      });
    }
  }
  return out;
}

export interface ActionDispatchContext {
  scope: ExpressionScope;
  /** Node stable key/id used for pending + dedup. */
  nodeKey: string;
  trigger: string;
  signal?: { aborted: boolean; addEventListener?(type: 'abort', listener: () => void): void; removeEventListener?(type: 'abort', listener: () => void): void };
}

export class ActionExecutor {
  private readonly options: ActionExecutorOptions;
  private readonly inFlight = new Map<string, Promise<ActionResult>>();
  private readonly pendingCounts = new Map<string, number>();

  constructor(options: ActionExecutorOptions) {
    this.options = options;
  }

  private host(): RuntimeHost { return this.options.host ?? {}; }
  private evaluateHost(): EvaluateHost { return this.options.evaluateHost ?? {}; }
  private clock(): Clock | undefined { return this.options.clock ?? this.host().clock; }

  private effectContext(scope: ExpressionScope): EffectContext {
    return {
      state: this.options.state,
      host: this.host(),
      evaluateHost: this.evaluateHost(),
      scope,
      refreshDataSource: this.options.refreshDataSource,
      invalidateDataSource: this.options.invalidateDataSource,
      dataSourceKeys: this.options.dataSourceKeys,
      nodeIds: this.options.nodeIds,
      resetForm: this.options.resetForm,
      knownFormIds: this.options.knownFormIds,
    };
  }

  private setPending(key: string, value: boolean): void {
    if (key === '') return;
    const pending = this.options.state.meta.pending;
    if (!isPlainObject(pending)) { this.options.state.meta.pending = {}; }
    const bucket = this.options.state.meta.pending as JsonRecord;
    if (value) bucket[key] = true; else delete bucket[key];
  }

  private incPending(key: string): void {
    if (key === '') return;
    this.pendingCounts.set(key, (this.pendingCounts.get(key) ?? 0) + 1);
    this.setPending(key, true);
  }

  private decPending(key: string): void {
    if (key === '') return;
    const next = (this.pendingCounts.get(key) ?? 1) - 1;
    if (next <= 0) { this.pendingCounts.delete(key); this.setPending(key, false); }
    else this.pendingCounts.set(key, next);
  }

  private emitDiagnostic(diagnostic: Diagnostic): void {
    this.host().diagnosticSink?.(diagnostic);
  }

  private cancelledResult(): ActionResult {
    return { ok: false, data: null, errors: {}, errorList: [{ code: 'ACTION_CANCELLED' }], effects: [] };
  }

  private withResult(scope: ExpressionScope, result: ActionResult): ExpressionScope {
    return { ...scope, args: { ...(scope.args ?? {}), result } };
  }

  private async runHooks(
    hooks: JsonRecord,
    hookName: 'onStart' | 'onSuccess' | 'onError' | 'onSettled',
    scope: ExpressionScope,
    result?: ActionResult,
  ): Promise<{ ok: boolean; failedCode?: string }> {
    const list = hooks[hookName];
    if (!Array.isArray(list) || list.length === 0) return { ok: true };
    const effectiveScope = result === undefined ? scope : this.withResult(scope, result);
    const outcome = await executeEffects(list, this.effectContext(effectiveScope));
    return outcome.ok ? { ok: true } : { ok: false, failedCode: outcome.failedCode ?? 'ACTION_EFFECT_FAILED' };
  }

  private checkProfile(type: string): string | null {
    const allowed = this.options.profileActions;
    if (allowed === null || allowed === undefined) return null;
    if (!allowed.includes(type)) return `PROFILE_ACTION_UNSUPPORTED`;
    void PROFILE_ACTION_SET;
    return null;
  }

  private async callWithTimeout<T>(
    timeoutMs: number | undefined,
    signal: { aborted: boolean } | undefined,
    fn: (effectiveSignal: { aborted: boolean }) => Promise<T>,
  ): Promise<T> {
    if (timeoutMs === undefined) return fn(signal ?? { aborted: false });
    const clock = this.clock();
    if (clock?.setTimeout === undefined) {
      throw new RuntimeError('ACTION_CLOCK_UNAVAILABLE', 'A bounded timeout requires an injected Clock with setTimeout.');
    }
    let timer: unknown;
    let timedOut = false;
    const setTimer = clock.setTimeout;
    if (setTimer === undefined) {
      throw new RuntimeError('ACTION_CLOCK_UNAVAILABLE', 'A bounded timeout requires an injected Clock with setTimeout.');
    }
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimer.call(clock, () => { timedOut = true; reject(new TimeoutError()); }, timeoutMs);
    });
    try {
      return await Promise.race([fn(signal ?? { aborted: false }), timeoutPromise]);
    } finally {
      if (clock.clearTimeout !== undefined && timer !== undefined) clock.clearTimeout(timer);
      void timedOut;
    }
  }

  private evaluateInput(descriptor: JsonRecord, scope: ExpressionScope): unknown {
    for (const field of ['input', 'payload', 'body', 'value'] as const) {
      if (Object.hasOwn(descriptor, field)) return evaluatePlanValue(descriptor[field], scope, this.evaluateHost());
    }
    return undefined;
  }

  private async runHostAction(
    type: string,
    descriptor: JsonRecord,
    scope: ExpressionScope,
    signal: { aborted: boolean } | undefined,
  ): Promise<unknown> {
    const adapter = this.host().actions;
    const input = this.evaluateInput(descriptor, scope);
    const request = {
      type: type as 'operation' | 'model' | 'url' | 'handler' | 'command',
      descriptor: cloneJsonValue(descriptor) as JsonRecord,
      ...(input !== undefined ? { input } : {}),
      signal: signal ?? { aborted: false },
    };
    switch (type) {
      case 'operation':
        if (adapter?.operation === undefined) throw new RuntimeError('ACTION_ADAPTER_MISSING', 'An ActionAdapter.operation implementation is required.');
        return adapter.operation(request);
      case 'model':
        if (adapter?.model === undefined) throw new RuntimeError('ACTION_ADAPTER_MISSING', 'An ActionAdapter.model implementation is required.');
        return adapter.model(request);
      case 'url':
        if (adapter?.url === undefined) throw new RuntimeError('ACTION_ADAPTER_MISSING', 'An ActionAdapter.url implementation is required.');
        return adapter.url(request);
      case 'handler': {
        if (adapter?.handler === undefined) throw new RuntimeError('ACTION_HANDLER_MISSING', 'A handler capability is required for handler actions.');
        return adapter.handler(request);
      }
      case 'command':
        if (adapter?.command === undefined) throw new RuntimeError('ACTION_ADAPTER_MISSING', 'An ActionAdapter.command implementation is required.');
        return adapter.command(request);
      default:
        throw new RuntimeError('ACTION_ADAPTER_MISSING', `Unsupported host action type '${type}'.`);
    }
  }

  private async runRefAction(
    descriptor: JsonRecord,
    scope: ExpressionScope,
    signal: { aborted: boolean } | undefined,
  ): Promise<ActionResult> {
    const ref = descriptor.ref;
    if (typeof ref !== 'string' || ref === '') {
      return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_REF_UNRESOLVED' }], effects: [] };
    }
    const logic = this.options.logic;
    if (logic === undefined) {
      return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_REF_UNRESOLVED' }], effects: [] };
    }
    if (!logic.hasExport(ref)) {
      return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_REF_UNRESOLVED' }], effects: [] };
    }
    if (logic.exportKind(ref) !== 'handler') {
      return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_REF_KIND_MISMATCH' }], effects: [] };
    }
    const params = logic.exportParams(ref) ?? [];
    let values: unknown[];
    if (!Object.hasOwn(descriptor, 'input')) {
      if (params.length !== 0) {
        return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_ARITY_MISMATCH' }], effects: [] };
      }
      values = [];
    } else {
      const input = evaluatePlanValue(descriptor.input, scope, this.evaluateHost());
      if (params.length === 1) values = [input];
      else if (params.length === 0) {
        return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_ARITY_MISMATCH' }], effects: [] };
      } else {
        if (!isPlainObject(input)) {
          return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_ARITY_MISMATCH' }], effects: [] };
        }
        const keys = Object.keys(input);
        const exact = keys.length === params.length && params.every((p) => Object.hasOwn(input, p));
        if (!exact) {
          return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_ARITY_MISMATCH' }], effects: [] };
        }
        values = params.map((p) => input[p]);
      }
    }
    try {
      return await logic.executeHandler(ref, values, scope, signal as never);
    } catch (error) {
      const d = diagnosticOf(error, 'ACTION_FAILED');
      return { ok: false, data: null, errors: {}, errorList: [{ code: d.code, message: d.message }], effects: [] };
    }
  }

  private mapServerErrors(result: ActionResult): void {
    if (result.ok) return;
    const errorsBucket = this.options.state.meta.errors;
    let bucket: JsonRecord;
    if (isPlainObject(errorsBucket)) bucket = errorsBucket;
    else { bucket = {}; this.options.state.meta.errors = bucket; }
    for (const [field, raw] of Object.entries(result.errors ?? {})) {
      if (typeof raw === 'string') bucket[field] = { messageKey: raw };
      else if (isPlainObject(raw)) bucket[field] = cloneJsonValue(raw);
      else bucket[field] = { message: String(raw) };
    }
    for (const entry of result.errorList ?? []) {
      if (entry.field === undefined) continue;
      bucket[entry.field] = {
        code: entry.code,
        ...(entry.message !== undefined ? { message: entry.message } : {}),
        ...(entry.messageKey !== undefined ? { messageKey: entry.messageKey } : {}),
        ...(entry.params !== undefined ? { params: entry.params } : {}),
      };
    }
  }

  /**
   * Executes one action descriptor (plan form) through its full lifecycle (§2.3).
   * Cancellation (signal aborted before/during the host call) suppresses all hooks.
   */
  async dispatchOne(descriptor: JsonRecord, ctx: ActionDispatchContext): Promise<ActionResult> {
    const type = descriptor.type;
    if (typeof type !== 'string') {
      return { ok: false, data: null, errors: {}, errorList: [{ code: 'UI_SCHEMA_INVALID' }], effects: [] };
    }
    const profileBlock = this.checkProfile(type);
    if (profileBlock !== null) {
      this.emitDiagnostic(makeDiagnostic(profileBlock, undefined, `Profile does not support action type '${type}'.`));
      return { ok: false, data: null, errors: {}, errorList: [{ code: profileBlock }], effects: [] };
    }
    const dedupKey = `${ctx.nodeKey}::${ctx.trigger}`;
    if (this.inFlight.has(dedupKey)) {
      // Node+trigger in-flight dedup: the duplicate shares the in-flight outcome
      // instead of running hooks, host calls or pending increments twice.
      return this.inFlight.get(dedupKey) as Promise<ActionResult>;
    }
    this.incPending(ctx.nodeKey);
    let resolveInFlight: (value: ActionResult) => void = () => undefined;
    const inFlightPromise = new Promise<ActionResult>((resolve) => {
      resolveInFlight = resolve;
    });
    this.inFlight.set(dedupKey, inFlightPromise);
    try {
      const outcome = await this.executeDispatchOne(descriptor, ctx);
      resolveInFlight(outcome);
      return outcome;
    } catch (error) {
      resolveInFlight(this.cancelledResult());
      throw error;
    } finally {
      this.decPending(ctx.nodeKey);
      this.inFlight.delete(dedupKey);
    }
  }

  private async executeDispatchOne(descriptor: JsonRecord, ctx: ActionDispatchContext): Promise<ActionResult> {
    const type = descriptor.type as string;
    if (ctx.signal?.aborted) return this.cancelledResult();
      const startOutcome = await this.runHooks(descriptor, 'onStart', ctx.scope);
      if (!startOutcome.ok) {
        this.emitDiagnostic(makeDiagnostic('ACTION_EFFECT_FAILED', undefined, 'onStart effects failed.'));
        return { ok: false, data: null, errors: {}, errorList: [{ code: 'ACTION_EFFECT_FAILED' }], effects: [] };
      }
      if (ctx.signal?.aborted) return this.cancelledResult();

      let result: ActionResult;
      const timeoutMs = typeof descriptor.timeoutMs === 'number' ? descriptor.timeoutMs : undefined;
      try {
        if (type === 'local') {
          const effects = Array.isArray(descriptor.effects) ? descriptor.effects : [];
          const outcome = await executeEffects(effects, this.effectContext(ctx.scope));
          if (!outcome.ok) {
            result = { ok: false, data: null, errors: {}, errorList: [{ code: outcome.failedCode ?? 'ACTION_EFFECT_FAILED' }], effects: [] };
          } else {
            result = { ok: true, data: null, errors: {}, errorList: [], effects: [] };
          }
        } else if (type === 'ref') {
          result = await this.callWithTimeout(timeoutMs, ctx.signal, async () => this.runRefAction(descriptor, ctx.scope, ctx.signal));
        } else {
          const raw = await this.callWithTimeout(timeoutMs, ctx.signal, async (sig) => this.runHostAction(type, descriptor, ctx.scope, sig));
          result = normalizeActionResult(raw);
        }
      } catch (error) {
        if (error instanceof TimeoutError || (isPlainObject(error) && (error as { code?: unknown }).code === 'ACTION_TIMEOUT')) {
          result = { ok: false, data: null, errors: {}, errorList: [{ code: 'ACTION_TIMEOUT' }], effects: [] };
        } else if (ctx.signal?.aborted) {
          return this.cancelledResult();
        } else {
          const d = diagnosticOf(error, 'ACTION_ADAPTER_FAILED');
          result = { ok: false, data: null, errors: {}, errorList: [{ code: d.code, message: d.message }], effects: [] };
        }
      }
      if (ctx.signal?.aborted) return this.cancelledResult();

      // Adapter-provided effects merged ahead of local hook effects (§2.3 step 6).
      if (result.effects !== undefined && result.effects.length > 0) {
        const outcome = await executeEffects(result.effects, this.effectContext(this.withResult(ctx.scope, result)));
        if (!outcome.ok && result.ok) {
          result = { ...result, ok: false, errorList: [...(result.errorList ?? []), { code: 'ACTION_EFFECT_FAILED' }] };
        }
      }

      if (!result.ok && (type === 'operation' || type === 'model' || type === 'url')) {
        this.mapServerErrors(result);
      }

      const hookName = result.ok ? 'onSuccess' : 'onError';
      const hookOutcome = await this.runHooks(descriptor, hookName, ctx.scope, result);
      let finalResult = result;
      if (!hookOutcome.ok) {
        this.emitDiagnostic(makeDiagnostic('ACTION_EFFECT_FAILED', undefined, `${hookName} effects failed.`));
        if (!finalResult.ok) {
          // onError failure: action stays failed; onSettled still runs below.
          finalResult = { ...finalResult, errorList: [...(finalResult.errorList ?? []), { code: 'ACTION_EFFECT_FAILED' }] };
        } else {
          finalResult = { ...finalResult, ok: false, errorList: [...(finalResult.errorList ?? []), { code: 'ACTION_EFFECT_FAILED' }] };
        }
      }

      const settledOutcome = await this.runHooks(descriptor, 'onSettled', ctx.scope, finalResult);
      if (!settledOutcome.ok) {
        this.emitDiagnostic(makeDiagnostic('ACTION_EFFECT_FAILED', undefined, 'onSettled effects failed.'));
        finalResult = { ...finalResult, errorList: [...(finalResult.errorList ?? []), { code: 'ACTION_EFFECT_FAILED' }] };
      }
      return finalResult;
  }

  /** Executes an action array sequentially; stops at the first `ok === false` (§1). */
  async dispatchList(items: unknown, ctx: ActionDispatchContext): Promise<ActionResult> {
    const list = Array.isArray(items) ? items : [items];
    let last: ActionResult = { ok: true, data: null, errors: {}, errorList: [], effects: [] };
    for (const item of list) {
      if (!isPlainObject(item)) {
        return { ok: false, data: null, errors: {}, errorList: [{ code: 'UI_SCHEMA_INVALID' }], effects: [] };
      }
      const selected = await this.selectConditionalBranch(item, ctx);
      if (selected === null) continue;
      const result = await this.dispatchOne(selected, ctx);
      last = result;
      if (!result.ok) return result;
      if (ctx.signal?.aborted) return this.cancelledResult();
    }
    return last;
  }

  /**
   * Resolves a conditional descriptor (`{if, then, elif, else}`) to the selected
   * concrete action, or returns the descriptor unchanged. `null` = no branch matched.
   */
  async selectConditionalBranch(item: JsonRecord, ctx: ActionDispatchContext): Promise<JsonRecord | null> {
    if (Object.hasOwn(item, 'if') && !Object.hasOwn(item, 'type')) {
      const branches: Array<{ when: unknown; then: unknown }> = [{ when: item.if, then: item.then }];
      if (Array.isArray(item.elif)) {
        for (const branch of item.elif) {
          if (isPlainObject(branch)) branches.push({ when: branch.when, then: branch.then });
        }
      }
      for (const branch of branches) {
        const condition = this.evalCondition(branch.when, ctx.scope);
        if (condition === true) {
          return isPlainObject(branch.then) ? branch.then : null;
        }
      }
      if (Object.hasOwn(item, 'else')) {
        return isPlainObject(item.else) ? item.else : null;
      }
      return null;
    }
    return item;
  }

  private evalCondition(raw: unknown, scope: ExpressionScope): boolean {
    if (typeof raw === 'boolean') return raw;
    let value: unknown;
    if (isPlainObject(raw) && typeof raw.kind === 'string') {
      value = evaluateExpression(raw as unknown as Expression, scope, this.evaluateHost());
    } else if (typeof raw === 'string') {
      value = evaluateExpression({ kind: 'path', path: raw }, scope, this.evaluateHost());
    } else {
      value = evaluatePlanValue(raw, scope, this.evaluateHost());
    }
    if (typeof value !== 'boolean') {
      throw new RuntimeError('UI_CONDITION_NOT_BOOLEAN', 'Action condition must evaluate to a boolean.');
    }
    return value;
  }

  /** Entry point used by logic `callAction` steps (operation/ref/local only). */
  async dispatchCallAction(descriptor: JsonRecord, scope: ExpressionScope, signal?: { aborted: boolean }): Promise<ActionResult> {
    return this.dispatchOne(descriptor, { scope, nodeKey: '', trigger: 'callAction', signal });
  }
}

export { exprError as _exprErrorUnused };
