import { evaluateExpression } from '../expressions/evaluate.ts';
import { parseExpressionText } from '../expressions/text.ts';
import type { EvaluateHost, Expression, ExpressionScope } from '../expressions/types.ts';
import { isPlainObject, makeDiagnostic, type JsonRecord } from '../validation/common.ts';
import { cloneJsonValue } from './json.ts';
import { RuntimeError, diagnosticOf } from './errors.ts';
import { evaluatePlanValue, executeEffects, type DocumentRuntimeState, type EffectContext } from './effects.ts';
import { createAbortController, type ActionResult, type RuntimeAbortController, type RuntimeHost } from './types.ts';

export type DataSourceStatus = 'idle' | 'loading' | 'success' | 'error';

export interface DataSourceMeta {
  status: DataSourceStatus;
  error: Record<string, unknown> | null;
  requestId: number | null;
  stale?: boolean;
}

export interface DataSourceDeclaration {
  key: string;
  source: string;
  params?: unknown;
  when?: unknown;
  kind?: string;
  onStart?: unknown;
  onSuccess?: unknown;
  onError?: unknown;
  onSettled?: unknown;
}

export type DataSourceHookName = 'onStart' | 'onSuccess' | 'onError' | 'onSettled';

export interface DataSourceRuntimeOptions {
  host?: RuntimeHost;
  state: DocumentRuntimeState;
  evaluateHost?: EvaluateHost;
  scope?: () => ExpressionScope;
  effectContextExtras?: Partial<EffectContext>;
  /** Profile permission facts. Denial -> status error with `EXPR_PATH_UNAUTHORIZED` (§1.1). */
  canLoadSource?: (source: string, key: string) => boolean;
  /** Sequentially invoked (with lifecycle order) whenever a non-empty hook array is about to run. */
  hookObserver?: (key: string, hook: DataSourceHookName) => void;
  /** SSR preload: hooks are inert (never executed, observer never called). */
  hooksInert?: boolean;
}

interface Attempt {
  requestId: number;
  controller: RuntimeAbortController;
  promise: Promise<void>;
  paramsKey: string;
}

const KIND_CHECKS: Record<string, (value: unknown) => boolean> = {
  // Document declaration kinds (spec/components-v1.md:285-288).
  list: (v) => Array.isArray(v),
  record: (v) => isPlainObject(v),
  value: (v) => v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean',
  // Direct runtime declaration aliases.
  array: (v) => Array.isArray(v),
  object: (v) => isPlainObject(v),
  string: (v) => typeof v === 'string',
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  boolean: (v) => typeof v === 'boolean',
};

function deepEqualJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqualJson(item, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => deepEqualJson(a[k], b[k]));
  }
  return false;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

/** Deep-equality key: key order in objects is irrelevant (spec/data-v1.md §1.1). */
function paramsKey(params: Record<string, unknown>): string {
  return canonicalJson(params);
}

function evalWhenValue(raw: unknown, scope: ExpressionScope, host: EvaluateHost): boolean {
  if (raw === undefined) return true;
  if (typeof raw === 'boolean') return raw;
  let value: unknown;
  if (typeof raw === 'string') value = evaluateExpression(parseExpressionText(raw), scope, host);
  else if (isPlainObject(raw) && raw.kind === 'expr' && isPlainObject(raw.ast)) {
    value = evaluateExpression(raw.ast as unknown as Expression, scope, host);
  } else if (isPlainObject(raw) && typeof raw.kind === 'string') value = evaluateExpression(raw as unknown as Expression, scope, host);
  else value = evaluatePlanValue(raw, scope, host);
  return value === true;
}

export class DataSourceRuntime {
  private readonly declarations = new Map<string, DataSourceDeclaration>();
  private readonly attempts = new Map<string, Attempt>();
  private readonly requestCounters = new Map<string, number>();
  private readonly inFlightParams = new Map<string, string>();
  private readonly lastSuccessKeys = new Map<string, string>();
  private readonly options: DataSourceRuntimeOptions;

  constructor(options: DataSourceRuntimeOptions) {
    this.options = options;
    this.ensureMeta();
  }

  private ensureMeta(): void {
    const { state } = this.options;
    if (!isPlainObject(state.data)) state.data = {};
    if (!isPlainObject(state.meta.data)) state.meta.data = {};
  }

  register(declaration: DataSourceDeclaration): void {
    this.declarations.set(declaration.key, declaration);
    this.ensureMeta();
    if (!Object.hasOwn(this.options.state.data, declaration.key)) {
      this.options.state.data[declaration.key] = null;
    }
    const metaBucket = this.options.state.meta.data as JsonRecord;
    if (!isPlainObject(metaBucket[declaration.key])) {
      metaBucket[declaration.key] = { status: 'idle', error: null, requestId: null };
    }
  }

  registerAll(declarations: readonly DataSourceDeclaration[]): void {
    for (const declaration of declarations) this.register(declaration);
  }

  keys(): string[] {
    return [...this.declarations.keys()];
  }

  has(key: string): boolean {
    return this.declarations.has(key);
  }

  metaFor(key: string): DataSourceMeta | undefined {
    const bucket = this.options.state.meta.data as JsonRecord | undefined;
    const raw = bucket?.[key];
    return isPlainObject(raw) ? (raw as unknown as DataSourceMeta) : undefined;
  }

  dataFor(key: string): unknown {
    return this.options.state.data[key];
  }

  private setMeta(key: string, meta: DataSourceMeta): void {
    this.ensureMeta();
    (this.options.state.meta.data as JsonRecord)[key] = meta;
  }

  private scope(): ExpressionScope {
    const provided = this.options.scope?.() ?? {};
    return {
      ...provided,
      values: provided.values ?? this.options.state.values,
      meta: provided.meta ?? this.options.state.meta,
      data: provided.data ?? this.options.state.data,
      services: provided.services ?? this.options.state.services,
      permissions: provided.permissions ?? this.options.state.permissions,
      args: provided.args ?? this.options.state.args,
    };
  }

  private effectContext(scope: ExpressionScope): EffectContext {
    return {
      state: this.options.state,
      host: this.options.host ?? {},
      evaluateHost: this.options.evaluateHost ?? {},
      scope,
      ...this.options.effectContextExtras,
      refreshDataSource: (key) => this.refresh(key),
      invalidateDataSource: (key) => this.invalidate(key),
      dataSourceKeys: new Set(this.declarations.keys()),
    };
  }

  private evaluateParams(declaration: DataSourceDeclaration, scope: ExpressionScope): Record<string, unknown> {
    if (declaration.params === undefined) return {};
    const evaluated = evaluatePlanValue(declaration.params, scope, this.options.evaluateHost ?? {});
    if (!isPlainObject(evaluated)) {
      throw new RuntimeError('DATA_SOURCE_PARAMS_INVALID', `Data source '${declaration.key}' params must evaluate to an object.`);
    }
    return evaluated as Record<string, unknown>;
  }

  private async runHook(declaration: DataSourceDeclaration, hook: DataSourceHookName, scope: ExpressionScope): Promise<void> {
    if (this.options.hooksInert === true) return;
    const list = declaration[hook];
    if (!Array.isArray(list) || list.length === 0) return;
    this.options.hookObserver?.(declaration.key, hook);
    const outcome = await executeEffects(list, this.effectContext(scope));
    if (!outcome.ok) {
      throw new RuntimeError(outcome.failedCode ?? 'ACTION_EFFECT_FAILED', `Data source '${declaration.key}' hook ${hook} failed.`);
    }
  }

  /** Re-evaluates `when` for every declaration; starts/cancels loads accordingly. */
  async sync(): Promise<void> {
    for (const declaration of this.declarations.values()) {
      await this.syncKey(declaration.key);
    }
  }

  async syncKey(key: string): Promise<void> {
    const declaration = this.declarations.get(key);
    if (declaration === undefined) {
      this.options.host?.diagnosticSink?.(makeDiagnostic('UI_DATASOURCE_UNKNOWN', key, `Unknown data source '${key}'.`));
      return;
    }
    const scope = this.scope();
    let enabled: boolean;
    try {
      enabled = evalWhenValue(declaration.when, scope, this.options.evaluateHost ?? {});
    } catch (error) {
      const d = diagnosticOf(error, 'DATA_SOURCE_FAILED');
      this.setMeta(key, { status: 'error', error: { code: d.code, message: d.message }, requestId: this.currentRequestId(key) });
      return;
    }
    if (!enabled) {
      this.cancelInFlight(key);
      this.lastSuccessKeys.delete(key);
      this.setMeta(key, { status: 'idle', error: null, requestId: this.currentRequestId(key) });
      return;
    }
    const params = this.evaluateParams(declaration, scope);
    const keyString = paramsKey(params);
    const existing = this.attempts.get(key);
    if (existing !== undefined && this.inFlightParams.get(key) === keyString) {
      // Dedup: same source+params already in flight -> share that request.
      await existing.promise;
      return;
    }
    // Same evaluated params as the last successful load -> nothing changed, keep data (spec/data-v1.md §1.1, §1.2).
    if (existing === undefined && this.lastSuccessKeys.get(key) === keyString && this.metaFor(key)?.status === 'success') {
      return;
    }
    await this.startLoad(key, declaration, params, scope, false);
  }

  async refresh(key: string): Promise<void> {
    const declaration = this.declarations.get(key);
    if (declaration === undefined) {
      throw new RuntimeError('UI_DATASOURCE_UNKNOWN', `Unknown data source '${key}'.`);
    }
    const scope = this.scope();
    const enabled = evalWhenValue(declaration.when, scope, this.options.evaluateHost ?? {});
    if (!enabled) return;
    const params = this.evaluateParams(declaration, scope);
    await this.startLoad(key, declaration, params, scope, true);
  }

  invalidate(key: string): void {
    if (!this.declarations.has(key)) {
      throw new RuntimeError('UI_DATASOURCE_UNKNOWN', `Unknown data source '${key}'.`);
    }
    this.cancelInFlight(key);
    this.lastSuccessKeys.delete(key);
    this.options.state.data[key] = null;
    this.setMeta(key, { status: 'idle', error: null, requestId: this.currentRequestId(key), stale: true });
  }

  /** Seeds a preloaded payload (SSR hydration) without fetching or running hooks. */
  seed(key: string, payload: unknown, status: DataSourceStatus = 'success'): void {
    if (status === 'success') {
      this.options.state.data[key] = cloneJsonValue(payload);
      const declaration = this.declarations.get(key);
      if (declaration !== undefined) {
        try {
          const params = this.evaluateParams(declaration, this.scope());
          this.lastSuccessKeys.set(key, paramsKey(params));
        } catch {
          // Seeded data remains usable; params key is only used to skip a redundant refetch.
        }
      }
    } else {
      this.lastSuccessKeys.delete(key);
    }
    this.setMeta(key, { status, error: null, requestId: this.currentRequestId(key) });
  }

  /**
   * Seeds `data.<key>` + `meta.data.<key>` from hydrated payloads (spec/data-v1.md §1.2).
   * Seeded keys are not refetched while their evaluated params stay unchanged.
   */
  seedInitialData(initialData: Record<string, unknown>): void {
    for (const [key, payload] of Object.entries(initialData)) {
      if (!this.declarations.has(key)) continue;
      if (!Object.hasOwn(this.options.state.data, key)) continue;
      this.seed(key, payload, 'success');
    }
  }

  cancelInFlight(key: string): void {
    const attempt = this.attempts.get(key);
    if (attempt !== undefined) {
      attempt.controller.abort();
      this.attempts.delete(key);
      this.inFlightParams.delete(key);
    }
  }

  cancelAll(): void {
    for (const key of [...this.attempts.keys()]) this.cancelInFlight(key);
  }

  private currentRequestId(key: string): number | null {
    const meta = this.metaFor(key);
    return meta?.requestId ?? null;
  }

  private nextRequestId(key: string): number {
    const next = (this.requestCounters.get(key) ?? 0) + 1;
    this.requestCounters.set(key, next);
    return next;
  }

  private async startLoad(
    key: string,
    declaration: DataSourceDeclaration,
    params: Record<string, unknown>,
    scope: ExpressionScope,
    _manual: boolean,
  ): Promise<void> {
    // Supersede any previous in-flight attempt (params change, manual refresh): the
    // prior request is aborted and its eventual result is discarded (spec/data-v1.md §1.1).
    this.cancelInFlight(key);
    const requestId = this.nextRequestId(key);
    const controller = createAbortController();
    this.setMeta(key, { status: 'loading', error: null, requestId });

    // onStart runs synchronously after status becomes loading, before the host request (§1.1).
    try {
      await this.runHook(declaration, 'onStart', scope);
    } catch (error) {
      const d = diagnosticOf(error, 'ACTION_EFFECT_FAILED');
      this.setMeta(key, { status: 'error', error: { code: d.code, message: d.message }, requestId });
      return;
    }

    if (declaration.kind !== undefined && KIND_CHECKS[declaration.kind] === undefined) {
      const code = 'DATA_SOURCE_KIND_INVALID';
      this.lastSuccessKeys.delete(key);
      this.setMeta(key, { status: 'error', error: { code, message: `Unknown data source kind '${declaration.kind}'.` }, requestId });
      const resultScope = this.withResult(scope, { ok: false, data: null, errors: {}, errorList: [{ code }], effects: [] });
      await this.runHookSafely(declaration, 'onError', resultScope);
      await this.runHookSafely(declaration, 'onSettled', resultScope);
      return;
    }

    if (this.options.canLoadSource !== undefined && !this.options.canLoadSource(declaration.source, key)) {
      this.lastSuccessKeys.delete(key);
      const errorEntry = { code: 'EXPR_PATH_UNAUTHORIZED', message: `Data source '${key}' is not permitted.` };
      this.setMeta(key, { status: 'error', error: errorEntry, requestId });
      const resultScope = this.withResult(scope, { ok: false, data: null, errors: {}, errorList: [{ code: errorEntry.code }], effects: [] });
      await this.runHookSafely(declaration, 'onError', resultScope);
      await this.runHookSafely(declaration, 'onSettled', resultScope);
      return;
    }

    const loader = this.options.host?.dataSources;
    const attempt: Attempt = {
      requestId,
      controller,
      promise: Promise.resolve(),
      paramsKey: paramsKey(params),
    };
    this.attempts.set(key, attempt);
    this.inFlightParams.set(key, attempt.paramsKey);

    const run = async (): Promise<void> => {
      let payload: unknown;
      let failed: { code: string; message: string } | null = null;
      try {
        if (loader === undefined) {
          throw new RuntimeError('UI_DATASOURCE_UNKNOWN', 'No DataSource loader is configured.');
        }
        payload = await loader.load({ key, source: declaration.source, params, signal: controller.signal });
      } catch (error) {
        failed = { code: diagnosticOf(error, 'DATA_SOURCE_FAILED').code, message: diagnosticOf(error, 'DATA_SOURCE_FAILED').message };
      }
      // Supersede/stale discard: a newer attempt owns the key, or this one was aborted.
      const current = this.attempts.get(key);
      if (current === undefined || current.requestId !== requestId || controller.signal.aborted) return;
      this.attempts.delete(key);
      this.inFlightParams.delete(key);

      if (failed !== null) {
        this.lastSuccessKeys.delete(key);
        this.setMeta(key, { status: 'error', error: failed, requestId });
        const resultScope = this.withResult(scope, { ok: false, data: null, errors: {}, errorList: [{ code: failed.code, message: failed.message }], effects: [] });
        await this.runHookSafely(declaration, 'onError', resultScope);
        await this.runHookSafely(declaration, 'onSettled', resultScope);
        return;
      }

      if (declaration.kind !== undefined) {
        const check = KIND_CHECKS[declaration.kind];
        if (check !== undefined && !check(payload)) {
          const code = 'DATA_SOURCE_KIND_INVALID';
          this.lastSuccessKeys.delete(key);
          this.setMeta(key, { status: 'error', error: { code, message: `Payload kind does not match '${declaration.kind}'.` }, requestId });
          const resultScope = this.withResult(scope, { ok: false, data: null, errors: {}, errorList: [{ code }], effects: [] });
          await this.runHookSafely(declaration, 'onError', resultScope);
          await this.runHookSafely(declaration, 'onSettled', resultScope);
          return;
        }
      }

      this.options.state.data[key] = cloneJsonValue(payload);
      this.lastSuccessKeys.set(key, paramsKey(params));
      this.setMeta(key, { status: 'success', error: null, requestId });
      const resultScope = this.withResult(scope, { ok: true, data: cloneJsonValue(payload), errors: {}, errorList: [], effects: [] });
      await this.runHookSafely(declaration, 'onSuccess', resultScope);
      await this.runHookSafely(declaration, 'onSettled', resultScope);
    };
    attempt.promise = run();
    await attempt.promise;
  }

  private withResult(scope: ExpressionScope, result: ActionResult): ExpressionScope {
    return { ...scope, args: { ...(scope.args ?? {}), result } };
  }

  private async runHookSafely(
    declaration: DataSourceDeclaration,
    hook: 'onSuccess' | 'onError' | 'onSettled',
    scope: ExpressionScope,
  ): Promise<void> {
    try {
      await this.runHook(declaration, hook, scope);
    } catch (error) {
      const d = diagnosticOf(error, 'ACTION_EFFECT_FAILED');
      this.options.host?.diagnosticSink?.(makeDiagnostic(d.code, declaration.key, d.message));
    }
  }

  /** Snapshot of current data + meta for hydration seeding. */
  snapshot(): { data: Record<string, unknown>; meta: Record<string, DataSourceMeta> } {
    const meta: Record<string, DataSourceMeta> = {};
    for (const key of this.declarations.keys()) {
      const m = this.metaFor(key);
      if (m !== undefined) meta[key] = cloneJsonValue(m) as DataSourceMeta;
    }
    return { data: cloneJsonValue(this.options.state.data) as Record<string, unknown>, meta };
  }

  paramsEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
    return deepEqualJson(a, b);
  }
}
