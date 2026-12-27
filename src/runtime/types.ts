import type { Diagnostic } from '../expressions/errors.ts';
import type { EvaluateHost, ExpressionScope } from '../expressions/types.ts';
import type { JsonRecord } from '../validation/common.ts';

export type { JsonRecord };

/**
 * Cancellation signal passed to host adapters. Structural (mirrors the router seam) so the
 * package needs no DOM/Node ambient types; a real `AbortSignal` satisfies it structurally.
 */
export interface RuntimeAbortSignal {
  readonly aborted: boolean;
  addEventListener?(type: 'abort', listener: () => void): void;
  removeEventListener?(type: 'abort', listener: () => void): void;
}

/** Minimal abort controller the runtime creates internally (no ambient DOM/Node globals). */
export interface RuntimeAbortController {
  readonly signal: RuntimeAbortSignal & { aborted: boolean };
  abort(): void;
}

/** Creates a fresh abort controller (signal + abort) without ambient globals. */
export function createAbortController(): RuntimeAbortController & { signal: RuntimeAbortSignal & { aborted: boolean } } {
  const listeners: Array<() => void> = [];
  let aborted = false;
  const signal: RuntimeAbortSignal & { aborted: boolean } = {
    get aborted() { return aborted; },
    addEventListener(_type: 'abort', listener: () => void) { if (!aborted) listeners.push(listener); },
    removeEventListener(_type: 'abort', listener: () => void) {
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
  };
  return {
    signal,
    abort() {
      if (aborted) return;
      aborted = true;
      for (const listener of [...listeners]) listener();
    },
  };
}

/**
 * Injected deterministic clock. `now()` returns epoch milliseconds; `setTimeout`/`clearTimeout`
 * arm bounded waits. The runtime never reads an ambient clock or timer: a bounded wait that
 * cannot be armed throws `ACTION_CLOCK_UNAVAILABLE` fail-loud (WP-UJ-03 F2 discipline).
 */
export interface Clock {
  now(): number;
  setTimeout?(callback: () => void, ms: number): unknown;
  clearTimeout?(handle: unknown): void;
}

export type RuntimeDiagnosticSink = (diagnostic: Diagnostic) => void;

export interface ErrorEntry {
  code?: string;
  messageKey?: string;
  message?: string;
  params?: Record<string, unknown>;
}

export interface ActionErrorEntry {
  field?: string;
  code: string;
  message?: string;
  messageKey?: string;
  params?: Record<string, unknown>;
}

export interface ActionResult {
  ok: boolean;
  data?: unknown;
  errors?: Record<string, unknown>;
  errorList?: ActionErrorEntry[];
  effects?: unknown[];
}

export interface LogicModule {
  version?: string;
  computed?: Record<string, unknown>;
  handlers?: Record<string, unknown>;
}

export interface HostActionRequest {
  type: 'operation' | 'model' | 'url' | 'handler' | 'command';
  /** Normalized descriptor (plan form: `$expr` wrappers already evaluated where applicable). */
  descriptor: JsonRecord;
  /** Evaluated `input`/`payload`/`body` value-or-expression result, when the descriptor declares one. */
  input?: unknown;
  signal: RuntimeAbortSignal;
}

export interface ActionAdapter {
  operation?(request: HostActionRequest): Promise<unknown>;
  model?(request: HostActionRequest): Promise<unknown>;
  url?(request: HostActionRequest): Promise<unknown>;
  handler?(request: HostActionRequest): Promise<unknown>;
  command?(request: HostActionRequest): Promise<unknown>;
}

export interface DataSourceLoadRequest {
  key: string;
  source: string;
  params: Record<string, unknown>;
  signal: RuntimeAbortSignal;
}

export interface DataSourceLoader {
  load(request: DataSourceLoadRequest): Promise<unknown>;
}

export interface I18nResolver {
  resolve(key: string, params?: Record<string, unknown>, locale?: string): string | undefined;
}

export interface FeedbackToast {
  level: 'info' | 'success' | 'warning' | 'error';
  messageKey?: string;
  messageParams?: Record<string, unknown>;
  fallbackMessage?: string;
  message?: string;
}

export interface FeedbackSink {
  toast?(toast: FeedbackToast): void;
}

export interface EmittedEvent {
  event: string;
  payload: Record<string, unknown>;
}

export interface EventSink {
  emit?(event: EmittedEvent): void;
}

export interface NavigationRequest {
  to: string;
  replace: boolean;
  params: Record<string, unknown>;
  query: Record<string, unknown>;
}

export interface NavigationAdapter {
  navigate?(request: NavigationRequest): void | Promise<void>;
}

export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutEffectRequest {
  kind: 'focus' | 'scrollTo' | 'measure';
  /** Static logical node id from the document. */
  target: string;
  /** Evaluated `itemKey` selecting a `$for` instance, when declared. */
  itemKey?: unknown;
  descriptor: JsonRecord;
}

export interface NativeComponentAdapter {
  focus?(request: LayoutEffectRequest): void;
  scrollTo?(request: LayoutEffectRequest): void;
  measure?(request: LayoutEffectRequest): Promise<LayoutBox>;
  prefersReducedMotion?(): boolean;
}

export type ValidatorResolver = (
  name: string,
) => ((input: {
  value: unknown;
  values: Record<string, unknown>;
  name: string;
  scope: ExpressionScope;
}) => boolean | { valid: boolean; messageKey?: string; message?: string }) | null;

export interface RuntimeHost {
  actions?: ActionAdapter;
  dataSources?: DataSourceLoader;
  i18n?: I18nResolver;
  feedback?: FeedbackSink;
  events?: EventSink;
  navigation?: NavigationAdapter;
  native?: NativeComponentAdapter;
  resolveValidator?: ValidatorResolver;
  clock?: Clock;
  diagnosticSink?: RuntimeDiagnosticSink;
}

export interface LogicSource {
  computed: Record<string, unknown>;
  handlers: Record<string, unknown>;
  modules: Record<string, LogicModule>;
}

export interface LogicRuntimeOptions {
  host?: EvaluateHost;
  /** Delegate for `callAction` steps (host actions). Absent = fail-loud on use. */
  callAction?: (descriptor: JsonRecord, scope: ExpressionScope, signal?: RuntimeAbortSignal) => Promise<ActionResult>;
  /** Pin declarations from the document `uses` map, keyed by alias (version/sha256 validation). */
  uses?: Record<string, { path: string; version?: string; sha256?: string }>;
  /** External module contents keyed by local path (`logic@<path>` / `<module>::logic@<relative>`). */
  modules?: Record<string, unknown>;
  /** Content digest used to verify `uses.sha256` pins. Defaults to canonical-JSON SHA-256 hex. */
  hashContent?: (content: unknown) => string;
}

export interface DispatchScope extends ExpressionScope {
  args?: Record<string, unknown>;
}
