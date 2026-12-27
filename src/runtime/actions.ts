import { exprError } from '../expressions/errors.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import type { EvaluateHost, Expression, ExpressionScope } from '../expressions/types.ts';
import { hasForbiddenSegment, isPlainObject, makeDiagnostic, type JsonRecord } from '../validation/common.ts';
import { cloneJsonValue } from './json.ts';
import { RuntimeError, diagnosticOf } from './errors.ts';
import { executeEffects, evaluatePlanValue, type DocumentRuntimeState, type EffectContext } from './effects.ts';
import type { LogicRuntime } from './logic.ts';
import { createAbortController, type ActionResult, type Clock, type RuntimeAbortSignal, type RuntimeHost } from './types.ts';
import type { Diagnostic } from '../expressions/errors.ts';

export const MAX_ACTION_ITEMS = 64;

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
  /** web-ssr/email/print compile descriptors inert: no action, command, effect or hook executes. */
  profileInert?: boolean;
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

/** Result codes produced by a fail-loud expression/logic error rather than a normal ActionResult. */
const NON_THROWING_LOGIC_CODES: ReadonlySet<string> = new Set([
  'LOGIC_REF_UNRESOLVED',
  'LOGIC_REF_MISSING',
  'LOGIC_REF_KIND_MISMATCH',
  'LOGIC_ARITY_MISMATCH',
  'LOGIC_CALLACTION_ACTION_INVALID',
]);

function isFailLoudCode(code: string): boolean {
  if (code.startsWith('EXPR_')) return true;
  if (code.startsWith('LOGIC_') && !NON_THROWING_LOGIC_CODES.has(code)) return true;
  return false;
}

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
  signal?: RuntimeAbortSignal;
  /**
   * When true the dispatch gets a unique attempt identity and is never merged with an
   * in-flight dispatch of the same node+trigger (used by logic `callAction`, §2.4).
   */
  unique?: boolean;
}

interface ActionAttempt {
  controller: ReturnType<typeof createAbortController>;
  nodeKey: string;
  cleanup: () => void;
}

type HostInvocation<T> =
  | { status: 'ok'; value: T }
  | { status: 'timeout' }
  | { status: 'cancelled' };

const INPUT_FIELDS = ['input', 'payload', 'body', 'value'] as const;

function hasInputField(descriptor: JsonRecord): boolean {
  return INPUT_FIELDS.some((field) => Object.hasOwn(descriptor, field));
}

export class ActionExecutor {
  private readonly options: ActionExecutorOptions;
  private readonly inFlight = new Map<string, Promise<ActionResult>>();
  private readonly pendingCounts = new Map<string, number>();
  private readonly attempts = new Set<ActionAttempt>();
  private uniqueCounter = 0;

  constructor(options: ActionExecutorOptions) {
    this.options = options;
  }

  private host(): RuntimeHost { return this.options.host ?? {}; }
  private evaluateHost(): EvaluateHost { return this.options.evaluateHost ?? {}; }
  private clock(): Clock | undefined { return this.options.clock ?? this.host().clock; }

  private effectContext(scope: ExpressionScope, attempt?: ActionAttempt): EffectContext {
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
      ...(attempt !== undefined
        ? {
            signal: attempt.controller.signal,
            shouldCancel: () => attempt.controller.signal.aborted,
          }
        : {}),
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

  private timeoutResult(): ActionResult {
    return { ok: false, data: null, errors: {}, errorList: [{ code: 'ACTION_TIMEOUT' }], effects: [] };
  }

  private withResult(scope: ExpressionScope, result: ActionResult): ExpressionScope {
    return { ...scope, args: { ...(scope.args ?? {}), result } };
  }

  private async runHooks(
    hooks: JsonRecord,
    hookName: 'onStart' | 'onSuccess' | 'onError' | 'onSettled',
    scope: ExpressionScope,
    result: ActionResult | undefined,
    attempt: ActionAttempt,
  ): Promise<{ ok: boolean; failedCode?: string }> {
    if (attempt.controller.signal.aborted) return { ok: false, failedCode: 'ACTION_CANCELLED' };
    const list = hooks[hookName];
    if (!Array.isArray(list) || list.length === 0) return { ok: true };
    const effectiveScope = result === undefined ? scope : this.withResult(scope, result);
    const outcome = await executeEffects(list, this.effectContext(effectiveScope, attempt));
    return outcome.ok ? { ok: true } : { ok: false, failedCode: outcome.failedCode ?? 'ACTION_EFFECT_FAILED' };
  }

  private checkProfile(type: string): string | null {
    const allowed = this.options.profileActions;
    if (allowed === null || allowed === undefined) return null;
    if (!allowed.includes(type)) {
      return type === 'command' ? 'PROFILE_COMMAND_UNSUPPORTED' : 'PROFILE_ACTION_UNSUPPORTED';
    }
    void PROFILE_ACTION_SET;
    return null;
  }

  /**
   * Runs a host call bounded by `timeoutMs` and cancellable through the attempt controller.
   * The signal handed to the adapter is aborted on timeout, cancellation and unmount.
   */
  private async invokeHost<T>(
    fn: (signal: RuntimeAbortSignal) => Promise<T>,
    attempt: ActionAttempt,
    timeoutMs: number | undefined,
  ): Promise<HostInvocation<T>> {
    const attemptSignal = attempt.controller.signal;
    if (attemptSignal.aborted) return { status: 'cancelled' };
    const derived = createAbortController();
    const forward = (): void => derived.abort();
    attemptSignal.addEventListener?.('abort', forward);
    if (attemptSignal.aborted) derived.abort();

    const cancelPromise = new Promise<{ status: 'cancelled' }>((resolve) => {
      if (attemptSignal.aborted) { resolve({ status: 'cancelled' }); return; }
      attemptSignal.addEventListener?.('abort', () => resolve({ status: 'cancelled' }));
    });

    if (timeoutMs === undefined) {
      try {
        return await Promise.race<HostInvocation<T>>([
          fn(derived.signal).then((value) => ({ status: 'ok' as const, value })),
          cancelPromise,
        ]);
      } finally {
        attemptSignal.removeEventListener?.('abort', forward);
      }
    }

    const clock = this.clock();
    const setTimer = clock?.setTimeout;
    if (clock === undefined || setTimer === undefined) {
      attemptSignal.removeEventListener?.('abort', forward);
      throw new RuntimeError('ACTION_CLOCK_UNAVAILABLE', 'A bounded timeout requires an injected Clock with setTimeout.');
    }
    let timer: unknown;
    const timeoutPromise = new Promise<{ status: 'timeout' }>((resolve) => {
      timer = setTimer.call(clock, () => {
        derived.abort();
        resolve({ status: 'timeout' });
      }, timeoutMs);
    });
    try {
      return await Promise.race<HostInvocation<T>>([
        fn(derived.signal).then((value) => ({ status: 'ok' as const, value })),
        timeoutPromise,
        cancelPromise,
      ]);
    } finally {
      if (clock.clearTimeout !== undefined && timer !== undefined) clock.clearTimeout(timer);
      attemptSignal.removeEventListener?.('abort', forward);
    }
  }

  private evaluateInput(descriptor: JsonRecord, scope: ExpressionScope): unknown {
    for (const field of INPUT_FIELDS) {
      if (Object.hasOwn(descriptor, field)) return evaluatePlanValue(descriptor[field], scope, this.evaluateHost());
    }
    return undefined;
  }

  private async runHostAction(
    type: string,
    descriptor: JsonRecord,
    evaluatedInput: unknown,
    signal: RuntimeAbortSignal,
  ): Promise<unknown> {
    const adapter = this.host().actions;
    const request = {
      type: type as 'operation' | 'model' | 'url' | 'handler' | 'command',
      descriptor: cloneJsonValue(descriptor) as JsonRecord,
      ...(evaluatedInput !== undefined ? { input: evaluatedInput } : {}),
      signal,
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
    evaluatedInput: unknown,
    hasInput: boolean,
    signal: RuntimeAbortSignal,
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
    if (!hasInput) {
      if (params.length !== 0) {
        return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_ARITY_MISMATCH' }], effects: [] };
      }
      values = [];
    } else {
      if (params.length === 1) values = [evaluatedInput];
      else if (params.length === 0) {
        return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_ARITY_MISMATCH' }], effects: [] };
      } else {
        if (!isPlainObject(evaluatedInput)) {
          return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_ARITY_MISMATCH' }], effects: [] };
        }
        const keys = Object.keys(evaluatedInput);
        const exact = keys.length === params.length && params.every((p) => Object.hasOwn(evaluatedInput as JsonRecord, p));
        if (!exact) {
          return { ok: false, data: null, errors: {}, errorList: [{ code: 'LOGIC_ARITY_MISMATCH' }], effects: [] };
        }
        values = params.map((p) => (evaluatedInput as JsonRecord)[p]);
      }
    }
    try {
      return await logic.executeHandler(ref, values, scope, signal);
    } catch (error) {
      const d = diagnosticOf(error, 'ACTION_FAILED');
      // Expression/logic failures are fail-loud and never become a normal ok:false result
      // with the error swallowed (spec/logic-v1.md §4).
      if (isFailLoudCode(d.code)) throw error;
      return { ok: false, data: null, errors: {}, errorList: [{ code: d.code, message: d.message }], effects: [] };
    }
  }

  private mapServerErrors(result: ActionResult): void {
    if (result.ok) return;
    const errorsBucket = this.options.state.meta.errors;
    let bucket: JsonRecord;
    if (isPlainObject(errorsBucket)) bucket = errorsBucket;
    else { bucket = {}; this.options.state.meta.errors = bucket; }
    const writeServerError = (field: string, entry: JsonRecord): void => {
      if (hasForbiddenSegment(field)) {
        this.emitDiagnostic(makeDiagnostic('FORM_PATH_INVALID', field, `Field path '${field}' contains a forbidden segment.`));
        return;
      }
      bucket[field] = entry;
    };
    for (const [field, raw] of Object.entries(result.errors ?? {})) {
      if (typeof raw === 'string') writeServerError(field, { messageKey: raw });
      else if (isPlainObject(raw)) writeServerError(field, cloneJsonValue(raw) as JsonRecord);
      else writeServerError(field, { message: String(raw) });
    }
    for (const entry of result.errorList ?? []) {
      if (entry.field === undefined) continue;
      writeServerError(entry.field, {
        code: entry.code,
        ...(entry.message !== undefined ? { message: entry.message } : {}),
        ...(entry.messageKey !== undefined ? { messageKey: entry.messageKey } : {}),
        ...(entry.params !== undefined ? { params: entry.params } : {}),
      });
    }
  }

  /** Cancels every in-flight action attempt (document unmount / teardown). */
  cancelAll(): void {
    for (const attempt of [...this.attempts]) {
      attempt.controller.abort();
      attempt.cleanup();
    }
  }

  /** Cancels in-flight action attempts dispatched by one node. */
  cancelByNode(nodeKey: string): void {
    for (const attempt of [...this.attempts]) {
      if (attempt.nodeKey !== nodeKey) continue;
      attempt.controller.abort();
      attempt.cleanup();
    }
  }

  /** Number of in-flight action attempts (diagnostics/tests). */
  inFlightCount(): number {
    return this.attempts.size;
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
    if (this.options.profileInert === true) {
      return { ok: true, data: null, errors: {}, errorList: [], effects: [] };
    }
    const dedupKey = ctx.unique === true
      ? `unique::${this.uniqueCounter++}`
      : `${ctx.nodeKey}::${ctx.trigger}`;
    if (this.inFlight.has(dedupKey)) {
      // Node+trigger in-flight dedup: the duplicate shares the in-flight outcome
      // instead of running hooks, host calls or pending increments twice.
      return this.inFlight.get(dedupKey) as Promise<ActionResult>;
    }
    if (ctx.signal?.aborted === true) return this.cancelledResult();

    this.incPending(ctx.nodeKey);
    const controller = createAbortController();
    if (ctx.signal !== undefined) {
      if (ctx.signal.aborted) controller.abort();
      else ctx.signal.addEventListener?.('abort', () => controller.abort());
    }

    let resolveInFlight: (value: ActionResult) => void = () => undefined;
    const inFlightPromise = new Promise<ActionResult>((resolve) => {
      resolveInFlight = resolve;
    });
    this.inFlight.set(dedupKey, inFlightPromise);

    let cleaned = false;
    const attempt: ActionAttempt = {
      controller,
      nodeKey: ctx.nodeKey,
      cleanup: () => {
        if (cleaned) return;
        cleaned = true;
        this.decPending(ctx.nodeKey);
        this.attempts.delete(attempt);
        if (this.inFlight.get(dedupKey) === inFlightPromise) this.inFlight.delete(dedupKey);
      },
    };
    this.attempts.add(attempt);

    try {
      const outcome = await this.executeDispatchOne(descriptor, ctx, attempt);
      resolveInFlight(outcome);
      return outcome;
    } catch (error) {
      resolveInFlight(this.cancelledResult());
      throw error;
    } finally {
      attempt.cleanup();
    }
  }

  private async executeDispatchOne(
    descriptor: JsonRecord,
    ctx: ActionDispatchContext,
    attempt: ActionAttempt,
  ): Promise<ActionResult> {
    const type = descriptor.type as string;
    const isCancelled = (): boolean => attempt.controller.signal.aborted;
    if (isCancelled()) return this.cancelledResult();

    // Step 2: input/parameters are evaluated before any hook (§2.3, §4).
    let evaluatedInput: unknown = undefined;
    const hasInput = type === 'ref' ? Object.hasOwn(descriptor, 'input')
      : (type === 'operation' || type === 'model' || type === 'url' || type === 'handler' || type === 'command') && hasInputField(descriptor);
    if (hasInput) {
      try {
        evaluatedInput = this.evaluateInput(descriptor, ctx.scope);
      } catch (error) {
        if (isCancelled()) return this.cancelledResult();
        const d = diagnosticOf(error, 'ACTION_ADAPTER_FAILED');
        return { ok: false, data: null, errors: {}, errorList: [{ code: d.code, message: d.message }], effects: [] };
      }
    }

    // Step 3: status active + onStart.
    const startOutcome = await this.runHooks(descriptor, 'onStart', ctx.scope, undefined, attempt);
    if (isCancelled()) return this.cancelledResult();
    if (!startOutcome.ok) {
      this.emitDiagnostic(makeDiagnostic('ACTION_EFFECT_FAILED', undefined, 'onStart effects failed.'));
      return { ok: false, data: null, errors: {}, errorList: [{ code: 'ACTION_EFFECT_FAILED' }], effects: [] };
    }

    let result: ActionResult;
    const timeoutMs = typeof descriptor.timeoutMs === 'number' ? descriptor.timeoutMs : undefined;
    try {
      if (type === 'local') {
        const effects = Array.isArray(descriptor.effects) ? descriptor.effects : [];
        const outcome = await executeEffects(effects, this.effectContext(ctx.scope, attempt));
        if (isCancelled()) return this.cancelledResult();
        if (!outcome.ok) {
          result = { ok: false, data: null, errors: {}, errorList: [{ code: outcome.failedCode ?? 'ACTION_EFFECT_FAILED' }], effects: [] };
        } else {
          result = { ok: true, data: null, errors: {}, errorList: [], effects: [] };
        }
      } else if (type === 'ref') {
        const invocation = await this.invokeHost(
          (signal) => this.runRefAction(descriptor, ctx.scope, evaluatedInput, hasInput, signal),
          attempt,
          timeoutMs,
        );
        if (invocation.status === 'cancelled') return this.cancelledResult();
        result = invocation.status === 'timeout' ? this.timeoutResult() : invocation.value;
      } else {
        const invocation = await this.invokeHost(
          (signal) => this.runHostAction(type, descriptor, evaluatedInput, signal),
          attempt,
          timeoutMs,
        );
        if (invocation.status === 'cancelled') return this.cancelledResult();
        if (invocation.status === 'timeout') result = this.timeoutResult();
        else result = normalizeActionResult(invocation.value);
      }
    } catch (error) {
      if (isCancelled()) return this.cancelledResult();
      if (error instanceof TimeoutError || (isPlainObject(error) && (error as { code?: unknown }).code === 'ACTION_TIMEOUT')) {
        result = this.timeoutResult();
      } else {
        const d = diagnosticOf(error, 'ACTION_ADAPTER_FAILED');
        // Expression/logic failures propagate out of the action lifecycle (spec/logic-v1.md §2.2, §4).
        if (isFailLoudCode(d.code)) throw error;
        result = { ok: false, data: null, errors: {}, errorList: [{ code: d.code, message: d.message }], effects: [] };
      }
    }
    if (isCancelled()) return this.cancelledResult();

    // Adapter-provided effects merged ahead of local hook effects (§2.3 step 6).
    if (result.effects !== undefined && result.effects.length > 0) {
      const outcome = await executeEffects(result.effects, this.effectContext(this.withResult(ctx.scope, result), attempt));
      if (isCancelled()) return this.cancelledResult();
      if (!outcome.ok && result.ok) {
        result = { ...result, ok: false, errorList: [...(result.errorList ?? []), { code: 'ACTION_EFFECT_FAILED' }] };
      }
    }

    if (!result.ok && (type === 'operation' || type === 'model' || type === 'url')) {
      this.mapServerErrors(result);
    }

    if (isCancelled()) return this.cancelledResult();
    const hookName = result.ok ? 'onSuccess' : 'onError';
    const hookOutcome = await this.runHooks(descriptor, hookName, ctx.scope, result, attempt);
    if (isCancelled()) return this.cancelledResult();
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

    if (isCancelled()) return this.cancelledResult();
    const settledOutcome = await this.runHooks(descriptor, 'onSettled', ctx.scope, finalResult, attempt);
    if (isCancelled()) return this.cancelledResult();
    if (!settledOutcome.ok) {
      this.emitDiagnostic(makeDiagnostic('ACTION_EFFECT_FAILED', undefined, 'onSettled effects failed.'));
      finalResult = { ...finalResult, errorList: [...(finalResult.errorList ?? []), { code: 'ACTION_EFFECT_FAILED' }] };
    }
    return finalResult;
  }

  /** Executes an action array sequentially; stops at the first `ok === false` (§1). */
  private firstProfileBlock(items: unknown): string | null {
    const visit = (item: unknown): string | null => {
      if (Array.isArray(item)) {
        for (const child of item) {
          const block = visit(child);
          if (block !== null) return block;
        }
        return null;
      }
      if (!isPlainObject(item)) return null;
      if (typeof item.type === 'string') return this.checkProfile(item.type);
      const branches: unknown[] = [];
      if (Object.hasOwn(item, 'then')) branches.push(item.then);
      if (Array.isArray(item.elif)) {
        for (const branch of item.elif) {
          if (isPlainObject(branch)) branches.push(branch.then);
        }
      }
      if (Object.hasOwn(item, 'else')) branches.push(item.else);
      for (const branch of branches) {
        const block = visit(branch);
        if (block !== null) return block;
      }
      return null;
    };
    return visit(items);
  }

  async dispatchList(items: unknown, ctx: ActionDispatchContext): Promise<ActionResult> {
    const list = Array.isArray(items) ? items : [items];
    if (this.options.profileInert === true) {
      const block = this.firstProfileBlock(list);
      if (block !== null) {
        this.emitDiagnostic(makeDiagnostic(block, undefined, 'Profile does not support the requested action type.'));
        return { ok: false, data: null, errors: {}, errorList: [{ code: block }], effects: [] };
      }
      return { ok: true, data: null, errors: {}, errorList: [], effects: [] };
    }
    if (list.length === 0) {
      return { ok: false, data: null, errors: {}, errorList: [{ code: 'UI_SCHEMA_INVALID' }], effects: [] };
    }
    if (list.length > MAX_ACTION_ITEMS) {
      return { ok: false, data: null, errors: {}, errorList: [{ code: 'UI_LIMIT_EXCEEDED' }], effects: [] };
    }
    let last: ActionResult = { ok: true, data: null, errors: {}, errorList: [], effects: [] };
    for (const item of list) {
      if (!isPlainObject(item)) {
        return { ok: false, data: null, errors: {}, errorList: [{ code: 'UI_SCHEMA_INVALID' }], effects: [] };
      }
      const selected = await this.selectConditionalBranch(item, ctx);
      if (selected === null || selected === undefined) continue;
      const result = Array.isArray(selected)
        ? await this.dispatchList(selected, ctx)
        : isPlainObject(selected)
          ? await this.dispatchOne(selected, ctx)
          : { ok: false, data: null, errors: {}, errorList: [{ code: 'UI_SCHEMA_INVALID' }], effects: [] };
      last = result;
      if (!result.ok) return result;
      if (ctx.signal?.aborted === true) return this.cancelledResult();
    }
    return last;
  }

  /**
   * Resolves a conditional descriptor (`{if, then, elif, else}`) to the selected
   * concrete action or action array, or returns the descriptor unchanged.
   * `null` = no branch matched.
   */
  async selectConditionalBranch(item: JsonRecord, ctx: ActionDispatchContext): Promise<unknown> {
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
          return branch.then ?? null;
        }
      }
      if (Object.hasOwn(item, 'else')) {
        return item.else ?? null;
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
  async dispatchCallAction(descriptor: JsonRecord, scope: ExpressionScope, signal?: RuntimeAbortSignal): Promise<ActionResult> {
    const result = await this.dispatchOne(descriptor, { scope, nodeKey: '', trigger: 'callAction', signal, unique: true });
    if (!result.ok) {
      const first = result.errorList?.[0];
      if (first !== undefined && isFailLoudCode(first.code)) {
        throw new RuntimeError(first.code, first.message ?? first.code);
      }
    }
    return result;
  }
}

export { exprError as _exprErrorUnused };
