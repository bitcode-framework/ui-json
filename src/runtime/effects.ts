import { evaluateExpression } from '../expressions/evaluate.ts';
import { parseExpressionText } from '../expressions/text.ts';
import { parsePath, type PathAccessor } from '../expressions/path.ts';
import { authorizePathAccess } from '../expressions/permission.ts';
import type { EvaluateHost, Expression, ExpressionScope, LogicFunctionCall, PermissionSnapshot } from '../expressions/types.ts';
import { compileValue, type CompiledValue } from '../compiler/value.ts';
import { isCompiledValueMarker } from '../compiler/actions.ts';
import { hasForbiddenSegment, isPlainObject, type JsonRecord } from '../validation/common.ts';
import { cloneJsonValue } from './json.ts';
import { RuntimeError, diagnosticOf } from './errors.ts';
import { getPathValue } from './form.ts';
import type { ActionResult, RuntimeAbortSignal, RuntimeHost } from './types.ts';

export interface DocumentRuntimeState {
  values: Record<string, unknown>;
  meta: Record<string, unknown>;
  data: Record<string, unknown>;
  services: Record<string, unknown>;
  permissions: Record<string, unknown>;
  args: Record<string, unknown>;
  initialValues: Record<string, unknown>;
}

export interface EffectContext {
  state: DocumentRuntimeState;
  host: RuntimeHost;
  evaluateHost: EvaluateHost;
  scope: ExpressionScope;
  refreshDataSource?: (key: string) => void | Promise<void>;
  invalidateDataSource?: (key: string) => void;
  dataSourceKeys?: ReadonlySet<string>;
  nodeIds?: ReadonlySet<string>;
  signal?: RuntimeAbortSignal;
  /** When it returns true the effect array stops without running further effects. */
  shouldCancel?: () => boolean;
  /** Form runtime accessors (wired by the document runtime). */
  resetForm?: (formId?: string) => void;
  knownFormIds?: ReadonlySet<string>;
  submitForm?: (formId: string) => void;
}

export interface EffectOutcome {
  ok: boolean;
  diagnostics: Array<{ code: string; message: string; path?: string }>;
  /** Failure code surfaced as `ACTION_EFFECT_FAILED` detail. */
  failedCode?: string;
}

const META_RESERVED_WRITE_KEYS: ReadonlySet<string> = new Set([
  'pending', 'errors', 'touched', 'dirty', 'data', 'loading', 'loaded', 'hasData',
  'mode', 'locale', 'dir',
]);

const VALUE_ROOTS: ReadonlySet<string> = new Set(['values', 'meta', 'data', 'services', 'permissions', 'args']);

function isCompiledValue(raw: unknown): raw is CompiledValue {
  return isPlainObject(raw) && typeof raw.kind === 'string' &&
    (raw.kind === 'literal' || raw.kind === 'expr' || raw.kind === 'bind' || raw.kind === 'object' || raw.kind === 'array');
}

function evalAstIn(ast: Expression, scope: ExpressionScope, host: EvaluateHost): unknown {
  return evaluateExpression(ast, scope, host);
}

function evalPlanValue(raw: unknown, scope: ExpressionScope, host: EvaluateHost): unknown {
  if (raw === undefined) return undefined;
  if (isCompiledValueMarker(raw)) return evalCompiledValue(raw.$compiledValue, scope, host);
  if (isCompiledValue(raw)) return evalCompiledValue(raw, scope, host);
  if (isPlainObject(raw) && Object.hasOwn(raw, '$expr')) {
    const inner = raw['$expr'];
    if (typeof inner === 'string') return evalAstIn(parseExpressionText(inner), scope, host);
    if (isPlainObject(inner) && typeof inner.kind === 'string') return evalAstIn(inner as unknown as Expression, scope, host);
    if (isCompiledValue(inner)) return evalCompiledValue(inner, scope, host);
    throw new RuntimeError('EXPR_NODE_INVALID', 'Invalid $expr plan value.');
  }
  if (isPlainObject(raw) && Object.hasOwn(raw, '$literal')) {
    return cloneJsonValue(raw['$literal']);
  }
  if (isPlainObject(raw) && Object.hasOwn(raw, '$bind')) {
    throw new RuntimeError('LOGIC_EVAL_FAILED', '$bind is not valid in an effect value position.');
  }
  if (isPlainObject(raw) && typeof raw.kind === 'string') {
    return evalAstIn(raw as unknown as Expression, scope, host);
  }
  if (Array.isArray(raw)) return raw.map((item) => evalPlanValue(item, scope, host));
  if (isPlainObject(raw)) {
    const out: JsonRecord = {};
    for (const [key, child] of Object.entries(raw)) out[key] = evalPlanValue(child, scope, host);
    return out;
  }
  if (typeof raw === 'string') return raw;
  return cloneJsonValue(raw);
}

function evalCompiledValue(value: CompiledValue, scope: ExpressionScope, host: EvaluateHost): unknown {
  switch (value.kind) {
    case 'literal':
      return cloneJsonValue(value.value);
    case 'expr':
      return evalAstIn(value.ast, scope, host);
    case 'bind':
      throw new RuntimeError('LOGIC_EVAL_FAILED', `$bind is not valid in an effect value position (got '${value.path}').`);
    case 'array':
      return value.items.map((item) => evalCompiledValue(item, scope, host));
    case 'object': {
      const out: JsonRecord = {};
      for (const [key, child] of Object.entries(value.value)) out[key] = evalCompiledValue(child, scope, host);
      return out;
    }
  }
}

function evalEffectValuePosition(raw: unknown, scope: ExpressionScope, host: EvaluateHost): unknown {
  if (isCompiledValueMarker(raw)) return evalCompiledValue(raw.$compiledValue, scope, host);
  if (isPlainObject(raw) && (Object.hasOwn(raw, '$expr') || Object.hasOwn(raw, '$literal') || Object.hasOwn(raw, '$bind'))) {
    const compiled = compileValue(raw, 'value', { allowedFunctions: new Set(Object.keys(host.functions ?? {})) });
    const error = compiled.diagnostics.find((d) => d.severity === 'error');
    if (error !== undefined) throw new RuntimeError(error.code, error.message);
    return evalCompiledValue(compiled.value, scope, host);
  }
  return evalPlanValue(raw, scope, host);
}

function rootOfPath(path: string): string {
  const match = /^([^.[\]]*)/.exec(path);
  return match === null ? '' : (match[1] as string);
}

type EffectPathParse =
  | { ok: true; root: string; accessors: PathAccessor[] }
  | { ok: false; code: string; message: string };

function parseEffectPath(path: unknown): EffectPathParse {
  if (typeof path !== 'string' || path === '') {
    return { ok: false, code: 'EXPR_PATH_MALFORMED', message: 'Effect path must be a non-empty string.' };
  }
  const root = rootOfPath(path);
  if (!VALUE_ROOTS.has(root)) {
    return { ok: false, code: 'UI_EFFECT_PATH_ROOT_INVALID', message: `Effect path root '${root}' is not valid.` };
  }
  const parsed = parsePath(path);
  if (!parsed.ok) {
    return { ok: false, code: 'EXPR_PATH_MALFORMED', message: parsed.message };
  }
  return { ok: true, root: parsed.parsed.root, accessors: parsed.parsed.accessors };
}

type ResolvedAccessor = { kind: 'property'; name: string } | { kind: 'index'; value: number };

function resolveAccessors(accessors: readonly PathAccessor[], scope: ExpressionScope): ResolvedAccessor[] {
  return accessors.map((accessor) => {
    if (accessor.kind === 'property') return accessor;
    if (typeof accessor.value === 'number') return { kind: 'index', value: accessor.value };
    const sigilValue =
      accessor.value === '$index' ? scope.$index
        : accessor.value === '$self' ? scope.$self
          : accessor.value === '$parent' ? scope.$parent
            : scope.$root;
    if (typeof sigilValue === 'number' && Number.isSafeInteger(sigilValue) && sigilValue >= 0) {
      return { kind: 'index', value: sigilValue };
    }
    throw new RuntimeError('EXPR_PATH_MALFORMED', `Index sigil '${accessor.value}' did not resolve to a non-negative integer.`);
  });
}

function relativePathOf(accessors: readonly ResolvedAccessor[]): string {
  let out = '';
  for (const accessor of accessors) {
    if (accessor.kind === 'property') out += out === '' ? accessor.name : `.${accessor.name}`;
    else out += `[${accessor.value}]`;
  }
  return out;
}

function stateBucket(state: DocumentRuntimeState, root: string): Record<string, unknown> {
  switch (root) {
    case 'values': return state.values;
    case 'meta': return state.meta;
    case 'data': return state.data;
    case 'services': return state.services;
    case 'permissions': return state.permissions;
    case 'args': return state.args;
    default:
      throw new RuntimeError('UI_EFFECT_PATH_ROOT_INVALID', `Effect path root '${root}' is not writable.`);
  }
}

function getAccessorValue(container: unknown, accessors: readonly ResolvedAccessor[]): unknown {
  let current: unknown = container;
  for (const accessor of accessors) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      current = current[accessor.kind === 'index' ? accessor.value : Number(accessor.name)];
    } else if (isPlainObject(current)) {
      current = current[accessor.kind === 'property' ? accessor.name : String(accessor.value)];
    } else {
      return undefined;
    }
  }
  return current;
}

function setAccessorValue(container: Record<string, unknown> | unknown[], accessors: readonly ResolvedAccessor[], value: unknown): void {
  let current: Record<string, unknown> | unknown[] = container;
  for (let i = 0; i < accessors.length - 1; i += 1) {
    const accessor = accessors[i] as ResolvedAccessor;
    const next = accessors[i + 1] as ResolvedAccessor;
    const wantArray = next.kind === 'index';
    const key = accessor.kind === 'property' ? accessor.name : accessor.value;
    let child: unknown;
    if (Array.isArray(current)) {
      const index = typeof key === 'number' ? key : Number(key);
      child = current[index];
      if (child === undefined || child === null || typeof child !== 'object') {
        child = wantArray ? [] : {};
        current[index] = child;
      }
    } else {
      const property = String(key);
      child = current[property];
      if (child === undefined || child === null || typeof child !== 'object') {
        child = wantArray ? [] : {};
        current[property] = child;
      }
    }
    current = child as Record<string, unknown> | unknown[];
  }
  const last = accessors[accessors.length - 1] as ResolvedAccessor;
  if (Array.isArray(current)) {
    current[last.kind === 'index' ? last.value : Number(last.name)] = value;
  } else {
    current[last.kind === 'property' ? last.name : String(last.value)] = value;
  }
}

function replaceObjectContents(target: Record<string, unknown>, source: unknown): void {
  for (const key of Object.keys(target)) delete target[key];
  if (isPlainObject(source)) {
    for (const [key, value] of Object.entries(source)) target[key] = cloneJsonValue(value);
  }
}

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
    return ka.every((key) => deepEqualJson(a[key], b[key]));
  }
  return false;
}

function updateDirtyForPath(state: DocumentRuntimeState, relativePath: string, accessors: readonly ResolvedAccessor[]): void {
  if (!isPlainObject(state.meta.dirty)) state.meta.dirty = {};
  const dirty = state.meta.dirty as JsonRecord;
  if (accessors.length === 0) {
    const keys = new Set<string>([
      ...Object.keys(isPlainObject(state.values) ? state.values : {}),
      ...Object.keys(isPlainObject(state.initialValues) ? state.initialValues : {}),
    ]);
    for (const key of keys) {
      dirty[key] = !deepEqualJson(state.values[key], state.initialValues[key]);
    }
    return;
  }
  const current = getPathValue(state.values, relativePath);
  const initial = getPathValue(state.initialValues, relativePath);
  dirty[relativePath] = !deepEqualJson(current, initial);
}

function isValueWriteAllowed(permissions: Record<string, unknown>, accessors: readonly ResolvedAccessor[], value: unknown): boolean {
  const snapshot = permissions as PermissionSnapshot;
  if (accessors.length === 0) {
    // Whole-root replacement: every written top-level field must be allowed.
    if (!isPlainObject(value)) return false;
    return Object.keys(value).every((key) =>
      authorizePathAccess('values', { kind: 'property', name: key }, snapshot).allowed);
  }
  const first = accessors[0] as ResolvedAccessor;
  if (first.kind !== 'property') return false;
  return authorizePathAccess('values', first, snapshot).allowed;
}

interface EffectResult {
  ok: boolean;
  code?: string;
  message?: string;
  path?: string;
}

function failure(code: string, message: string, path?: string): EffectResult {
  return path === undefined ? { ok: false, code, message } : { ok: false, code, message, path };
}

function applySetValue(effect: JsonRecord, ctx: EffectContext): EffectResult {
  const path = effect.path;
  if (typeof path !== 'string') return failure('UI_EFFECT_PATH_ROOT_INVALID', 'setValue requires a string path.');
  if (rootOfPath(path) !== 'values') {
    return failure('UI_EFFECT_PATH_ROOT_INVALID', `setValue path must start with 'values.' (got '${path}').`, path);
  }
  const parsed = parseEffectPath(path);
  if (!parsed.ok) return failure(parsed.code, parsed.message, path);
  if (!Object.hasOwn(effect, 'value')) return failure('UI_SCHEMA_INVALID', 'setValue requires value.', path);
  try {
    const accessors = resolveAccessors(parsed.accessors, ctx.scope);
    const value = evalEffectValuePosition(effect.value, ctx.scope, ctx.evaluateHost);
    if (!isValueWriteAllowed(ctx.state.permissions, accessors, value)) {
      return failure('UI_BIND_INVALID', `Writing '${path}' is not permitted by permissions.allowedValueFields.`, path);
    }
    if (accessors.length === 0) {
      if (!isPlainObject(value)) {
        return failure('EXPR_PATH_MALFORMED', `setValue on the values root requires an object value.`, path);
      }
      replaceObjectContents(ctx.state.values, value);
    } else {
      setAccessorValue(ctx.state.values, accessors, cloneJsonValue(value));
    }
    updateDirtyForPath(ctx.state, relativePathOf(accessors), accessors);
    return { ok: true };
  } catch (error) {
    const d = diagnosticOf(error, 'ACTION_EFFECT_FAILED');
    return failure(d.code, d.message, path);
  }
}

function applySetMeta(effect: JsonRecord, ctx: EffectContext): EffectResult {
  const path = effect.path;
  if (typeof path !== 'string') return failure('UI_EFFECT_PATH_ROOT_INVALID', 'setMeta requires a string path.');
  if (rootOfPath(path) !== 'meta') {
    return failure('UI_EFFECT_PATH_ROOT_INVALID', `setMeta path must start with 'meta.' (got '${path}').`, path);
  }
  const parsed = parseEffectPath(path);
  if (!parsed.ok) return failure(parsed.code, parsed.message, path);
  if (parsed.accessors.length === 0) {
    return failure('EXPR_PATH_MALFORMED', 'setMeta requires a path below meta.', path);
  }
  const firstAccessor = parsed.accessors[0];
  const first = firstAccessor?.kind === 'property' ? firstAccessor.name : undefined;
  if (first !== undefined && META_RESERVED_WRITE_KEYS.has(first)) {
    return failure('UI_META_RESERVED_WRITE', `meta.${first} is reserved and cannot be written by setMeta.`, path);
  }
  if (!Object.hasOwn(effect, 'meta') && !Object.hasOwn(effect, 'value')) return failure('UI_SCHEMA_INVALID', 'setMeta requires meta.', path);
  try {
    const accessors = resolveAccessors(parsed.accessors, ctx.scope);
    const value = evalEffectValuePosition(Object.hasOwn(effect, 'meta') ? effect.meta : effect.value, ctx.scope, ctx.evaluateHost);
    if (!isPlainObject(value)) return failure('UI_EFFECT_PATH_ROOT_INVALID', 'setMeta value must be an object.', path);
    const existing = getAccessorValue(ctx.state.meta, accessors);
    const merged: JsonRecord = isPlainObject(existing) ? { ...existing } : {};
    for (const [key, child] of Object.entries(value)) merged[key] = cloneJsonValue(child);
    setAccessorValue(ctx.state.meta, accessors, merged);
    return { ok: true };
  } catch (error) {
    const d = diagnosticOf(error, 'ACTION_EFFECT_FAILED');
    return failure(d.code, d.message, path);
  }
}

function applySetError(effect: JsonRecord, ctx: EffectContext): EffectResult {
  const path = effect.path;
  if (typeof path !== 'string' || path === '') return failure('UI_EFFECT_PATH_ROOT_INVALID', 'setError requires a string path.');
  const root = rootOfPath(path);
  if (VALUE_ROOTS.has(root) && root !== 'values') {
    return failure('UI_EFFECT_PATH_ROOT_INVALID', `setError path must be values-relative (got '${path}').`, path);
  }
  const relative = root === 'values' ? path.slice('values'.length).replace(/^\./, '') : path;
  if (relative === '') return failure('EXPR_PATH_MALFORMED', 'setError requires a path below values.', path);
  if (hasForbiddenSegment(relative)) {
    return failure('FORM_PATH_INVALID', `Field path '${relative}' contains a forbidden segment.`, path);
  }
  if (!Object.hasOwn(effect, 'error') && !Object.hasOwn(effect, 'value')) {
    return failure('UI_SCHEMA_INVALID', 'setError requires error.', path);
  }
  try {
    const rawError = Object.hasOwn(effect, 'error') ? effect.error : effect.value;
    const value = evalEffectValuePosition(rawError, ctx.scope, ctx.evaluateHost);
    let errorsBucket = ctx.state.meta.errors;
    if (!isPlainObject(errorsBucket)) {
      errorsBucket = {};
      ctx.state.meta.errors = errorsBucket;
    }
    if (value === null) {
      delete (errorsBucket as JsonRecord)[relative];
      return { ok: true };
    }
    let entry: JsonRecord;
    if (typeof value === 'string') entry = { messageKey: value };
    else if (isPlainObject(value)) entry = cloneJsonValue(value) as JsonRecord;
    else return failure('UI_SCHEMA_INVALID', 'setError error must be string, object, or null.', path);
    (errorsBucket as JsonRecord)[relative] = entry;
    return { ok: true };
  } catch (error) {
    const d = diagnosticOf(error, 'ACTION_EFFECT_FAILED');
    return failure(d.code, d.message, path);
  }
}

function applyResetForm(effect: JsonRecord, ctx: EffectContext): EffectResult {
  const formId = typeof effect.formId === 'string' ? effect.formId : undefined;
  if (formId !== undefined && ctx.knownFormIds !== undefined && !ctx.knownFormIds.has(formId)) {
    return failure('UI_FORM_TARGET_UNKNOWN', `resetForm targets unknown form '${formId}'.`);
  }
  if (ctx.resetForm === undefined) {
    return failure('UI_FORM_TARGET_UNKNOWN', 'resetForm requires a form runtime.');
  }
  try {
    ctx.resetForm(formId);
    return { ok: true };
  } catch (error) {
    const d = diagnosticOf(error, 'ACTION_EFFECT_FAILED');
    return failure(d.code, d.message);
  }
}

async function applyDataEffect(effect: JsonRecord, ctx: EffectContext, kind: 'refresh' | 'invalidate'): Promise<EffectResult> {
  const key = effect.key;
  if (typeof key !== 'string') return failure('UI_SCHEMA_INVALID', `${kind}DataSource requires a string key.`);
  if (ctx.dataSourceKeys !== undefined && !ctx.dataSourceKeys.has(key)) {
    return failure('UI_DATASOURCE_UNKNOWN', `Unknown data source '${key}'.`);
  }
  try {
    if (kind === 'refresh') {
      if (ctx.refreshDataSource === undefined) return failure('UI_DATASOURCE_UNKNOWN', 'No data source runtime is configured for refreshDataSource.');
      await ctx.refreshDataSource(key);
    } else {
      if (ctx.invalidateDataSource === undefined) return failure('UI_DATASOURCE_UNKNOWN', 'No data source runtime is configured for invalidateKey.');
      ctx.invalidateDataSource(key);
    }
    return { ok: true };
  } catch (error) {
    const d = diagnosticOf(error, 'ACTION_EFFECT_FAILED');
    return failure(d.code, d.message);
  }
}

function applyToast(effect: JsonRecord, ctx: EffectContext): EffectResult {
  const level = effect.level;
  if (level !== 'info' && level !== 'success' && level !== 'warning' && level !== 'error') {
    return failure('UI_SCHEMA_INVALID', 'toast level must be info|success|warning|error.');
  }
  const hasKey = Object.hasOwn(effect, 'messageKey');
  const hasMessage = Object.hasOwn(effect, 'message');
  if (hasKey === hasMessage) {
    return failure('UI_TOAST_MESSAGE_INVALID', 'toast requires exactly one of messageKey or message.');
  }
  let messageParams: Record<string, unknown> | undefined;
  if (Object.hasOwn(effect, 'messageParams')) {
    const evaluated = evalEffectValuePosition(effect.messageParams, ctx.scope, ctx.evaluateHost);
    if (!isPlainObject(evaluated)) return failure('UI_TOAST_MESSAGE_INVALID', 'toast messageParams must be an object.');
    messageParams = evaluated as Record<string, unknown>;
  }
  if (ctx.host.feedback?.toast === undefined) {
    return failure('ACTION_ADAPTER_MISSING', 'A FeedbackSink toast adapter is required for toast effects.');
  }
  try {
    const toast: { level: 'info' | 'success' | 'warning' | 'error'; messageKey?: string; messageParams?: Record<string, unknown>; fallbackMessage?: string; message?: string } = { level };
    if (hasKey) {
      if (typeof effect.messageKey !== 'string') return failure('UI_TOAST_MESSAGE_INVALID', 'toast messageKey must be a literal string.');
      toast.messageKey = effect.messageKey;
      if (messageParams !== undefined) toast.messageParams = messageParams;
      if (typeof effect.fallbackMessage === 'string') toast.fallbackMessage = effect.fallbackMessage;
    } else {
      const message = evalEffectValuePosition(effect.message, ctx.scope, ctx.evaluateHost);
      if (typeof message !== 'string') return failure('UI_TOAST_MESSAGE_INVALID', 'toast message must evaluate to a string.');
      toast.message = message;
    }
    ctx.host.feedback.toast(toast);
    return { ok: true };
  } catch (error) {
    const d = diagnosticOf(error, 'ACTION_EFFECT_FAILED');
    return failure(d.code, d.message);
  }
}

async function applyNavigate(effect: JsonRecord, ctx: EffectContext): Promise<EffectResult> {
  const to = effect.to;
  if (typeof to !== 'string' || to === '') return failure('UI_SCHEMA_INVALID', 'navigate requires a static string to.');
  if (ctx.host.navigation?.navigate === undefined) {
    return failure('ACTION_ADAPTER_MISSING', 'A NavigationAdapter is required for navigate effects.');
  }
  try {
    const replace = typeof effect.replace === 'boolean' ? effect.replace : false;
    let params: Record<string, unknown> = {};
    let query: Record<string, unknown> = {};
    if (Object.hasOwn(effect, 'params')) {
      const evaluated = evalEffectValuePosition(effect.params, ctx.scope, ctx.evaluateHost);
      if (!isPlainObject(evaluated)) return failure('UI_SCHEMA_INVALID', 'navigate params must be an object.');
      params = evaluated as Record<string, unknown>;
    }
    if (Object.hasOwn(effect, 'query')) {
      const evaluated = evalEffectValuePosition(effect.query, ctx.scope, ctx.evaluateHost);
      if (!isPlainObject(evaluated)) return failure('UI_SCHEMA_INVALID', 'navigate query must be an object.');
      query = evaluated as Record<string, unknown>;
    }
    await ctx.host.navigation.navigate({ to, replace, params, query });
    return { ok: true };
  } catch (error) {
    const d = diagnosticOf(error, 'ACTION_EFFECT_FAILED');
    return failure(d.code, d.message);
  }
}

function applyEmit(effect: JsonRecord, ctx: EffectContext): EffectResult {
  const event = effect.event;
  if (typeof event !== 'string' || event === '') return failure('UI_SCHEMA_INVALID', 'emit requires a static event name.');
  if (ctx.host.events?.emit === undefined) {
    return failure('ACTION_ADAPTER_MISSING', 'An EventSink is required for emit effects.');
  }
  try {
    let payload: Record<string, unknown> = {};
    if (Object.hasOwn(effect, 'payload')) {
      const evaluated = evalEffectValuePosition(effect.payload, ctx.scope, ctx.evaluateHost);
      if (!isPlainObject(evaluated)) return failure('UI_SCHEMA_INVALID', 'emit payload must be an object.');
      payload = evaluated as Record<string, unknown>;
    }
    ctx.host.events.emit({ event, payload });
    return { ok: true };
  } catch (error) {
    const d = diagnosticOf(error, 'ACTION_EFFECT_FAILED');
    return failure(d.code, d.message);
  }
}

function checkTarget(effect: JsonRecord, ctx: EffectContext): EffectResult | null {
  const target = effect.target;
  if (typeof target !== 'string' || target === '') return failure('UI_SCHEMA_INVALID', 'Effect requires a static string target.');
  if (ctx.nodeIds !== undefined && !ctx.nodeIds.has(target)) {
    return failure('UI_EFFECT_TARGET_UNKNOWN', `Effect target '${target}' does not match a node id in this document.`);
  }
  return null;
}

function applyFocus(effect: JsonRecord, ctx: EffectContext): EffectResult {
  const targetCheck = checkTarget(effect, ctx);
  if (targetCheck !== null) return targetCheck;
  if (ctx.host.native?.focus === undefined) {
    return failure('PROFILE_EFFECT_UNSUPPORTED', 'The host native adapter does not support focus.');
  }
  try {
    let itemKey: unknown;
    if (Object.hasOwn(effect, 'itemKey')) itemKey = evalEffectValuePosition(effect.itemKey, ctx.scope, ctx.evaluateHost);
    ctx.host.native.focus({ kind: 'focus', target: effect.target as string, ...(itemKey !== undefined ? { itemKey } : {}), descriptor: effect });
    return { ok: true };
  } catch (error) {
    const d = diagnosticOf(error, 'EFFECT_TARGET_UNAVAILABLE');
    return failure(d.code, d.message);
  }
}

function applyScrollTo(effect: JsonRecord, ctx: EffectContext): EffectResult {
  const targetCheck = checkTarget(effect, ctx);
  if (targetCheck !== null) return targetCheck;
  if (ctx.host.native?.scrollTo === undefined) {
    return failure('PROFILE_EFFECT_UNSUPPORTED', 'The host native adapter does not support scrollTo.');
  }
  try {
    let itemKey: unknown;
    if (Object.hasOwn(effect, 'itemKey')) itemKey = evalEffectValuePosition(effect.itemKey, ctx.scope, ctx.evaluateHost);
    ctx.host.native.scrollTo({ kind: 'scrollTo', target: effect.target as string, ...(itemKey !== undefined ? { itemKey } : {}), descriptor: effect });
    return { ok: true };
  } catch (error) {
    const d = diagnosticOf(error, 'EFFECT_TARGET_UNAVAILABLE');
    return failure(d.code, d.message);
  }
}

async function applyMeasure(effect: JsonRecord, ctx: EffectContext): Promise<EffectResult> {
  const runOnError = async (code: string, message: string): Promise<EffectResult> => {
    const onError = effect.onError;
    if (Array.isArray(onError) && onError.length > 0) {
      const result: ActionResult = { ok: false, data: null, errors: {}, errorList: [{ code }], effects: [] };
      const outcome = await executeEffects(onError, { ...ctx, scope: resultScope(ctx.scope, result) });
      if (!outcome.ok) return failure('EFFECT_MEASURE_FAILED', message);
      return { ok: true };
    }
    return failure(code, message);
  };
  const targetCheck = checkTarget(effect, ctx);
  if (targetCheck !== null) {
    const code = targetCheck.code ?? 'EFFECT_MEASURE_FAILED';
    if (code === 'UI_EFFECT_TARGET_UNKNOWN') return targetCheck;
    return runOnError('EFFECT_MEASURE_FAILED', targetCheck.message ?? 'measure target unavailable.');
  }
  if (ctx.host.native?.measure === undefined) {
    return runOnError('EFFECT_MEASURE_FAILED', 'The host native adapter does not support measure.');
  }
  let box: { x: number; y: number; width: number; height: number };
  try {
    let itemKey: unknown;
    if (Object.hasOwn(effect, 'itemKey')) itemKey = evalEffectValuePosition(effect.itemKey, ctx.scope, ctx.evaluateHost);
    const measured = await ctx.host.native.measure({ kind: 'measure', target: effect.target as string, ...(itemKey !== undefined ? { itemKey } : {}), descriptor: effect });
    if (!isPlainObject(measured) || !['x', 'y', 'width', 'height'].every((k) => typeof measured[k] === 'number' && Number.isFinite(measured[k]) && (measured[k] as number) >= 0)) {
      return runOnError('EFFECT_MEASURE_FAILED', 'measure result must be finite non-negative x/y/width/height.');
    }
    box = { x: measured.x as number, y: measured.y as number, width: measured.width as number, height: measured.height as number };
  } catch {
    return runOnError('EFFECT_MEASURE_FAILED', 'measure failed.');
  }
  const onResult = effect.onResult;
  if (Array.isArray(onResult) && onResult.length > 0) {
    const result: ActionResult = { ok: true, data: box, errors: {}, errorList: [], effects: [] };
    const outcome = await executeEffects(onResult, { ...ctx, scope: resultScope(ctx.scope, result) });
    if (!outcome.ok) return failure(outcome.failedCode ?? 'ACTION_EFFECT_FAILED', 'measure onResult failed.');
  }
  return { ok: true };
}

function resultScope(scope: ExpressionScope, result: ActionResult): ExpressionScope {
  const args: Record<string, unknown> = { ...(scope.args ?? {}), result };
  return { ...scope, args };
}

async function applyEffect(effect: JsonRecord, ctx: EffectContext): Promise<EffectResult> {
  const type = effect.type;
  switch (type) {
    case 'setValue': return applySetValue(effect, ctx);
    case 'setMeta': return applySetMeta(effect, ctx);
    case 'setError': return applySetError(effect, ctx);
    case 'resetForm': return applyResetForm(effect, ctx);
    case 'refreshDataSource': return applyDataEffect(effect, ctx, 'refresh');
    case 'invalidateKey': return applyDataEffect(effect, ctx, 'invalidate');
    case 'toast': return applyToast(effect, ctx);
    case 'navigate': return applyNavigate(effect, ctx);
    case 'emit': return applyEmit(effect, ctx);
    case 'focus': return applyFocus(effect, ctx);
    case 'scrollTo': return applyScrollTo(effect, ctx);
    case 'measure': return applyMeasure(effect, ctx);
    default:
      return failure('ACTION_EFFECT_FAILED', `Unknown effect type '${String(type)}'.`);
  }
}

/**
 * Executes an effect array in declared order (spec §2.3). Stops at the first failure;
 * the failing diagnostic is emitted to the host diagnostic sink fail-loud.
 */
export async function executeEffects(effects: unknown, ctx: EffectContext): Promise<EffectOutcome> {
  const list = Array.isArray(effects) ? effects : [];
  const diagnostics: EffectOutcome['diagnostics'] = [];
  for (const item of list) {
    if (ctx.shouldCancel?.() === true) {
      return { ok: false, diagnostics, failedCode: 'ACTION_CANCELLED' };
    }
    if (!isPlainObject(item)) {
      diagnostics.push({ code: 'ACTION_EFFECT_FAILED', message: 'Effect entries must be objects.' });
      ctx.host.diagnosticSink?.(makeEffectDiagnostic('ACTION_EFFECT_FAILED', 'Effect entries must be objects.'));
      return { ok: false, diagnostics, failedCode: 'ACTION_EFFECT_FAILED' };
    }
    const outcome = await applyEffect(item, ctx);
    if (!outcome.ok) {
      const code = outcome.code ?? 'ACTION_EFFECT_FAILED';
      diagnostics.push({ code, message: outcome.message ?? code, ...(outcome.path !== undefined ? { path: outcome.path } : {}) });
      ctx.host.diagnosticSink?.(makeEffectDiagnostic(code, outcome.message ?? code, outcome.path));
      return { ok: false, diagnostics, failedCode: code };
    }
  }
  if (ctx.shouldCancel?.() === true) {
    return { ok: false, diagnostics, failedCode: 'ACTION_CANCELLED' };
  }
  return { ok: true, diagnostics };
}

function makeEffectDiagnostic(code: string, message: string, path?: string): ReturnType<typeof diagnosticOf> {
  return diagnosticOf(new RuntimeError(code, message, path), code);
}

function getStatePath(state: DocumentRuntimeState, path: string): unknown {
  if (typeof path !== 'string' || path === '') return undefined;
  const root = rootOfPath(path);
  if (!VALUE_ROOTS.has(root)) return undefined;
  let bucket: Record<string, unknown>;
  try {
    bucket = stateBucket(state, root);
  } catch {
    return undefined;
  }
  const parsed = parsePath(path);
  if (!parsed.ok) return undefined;
  const resolved: ResolvedAccessor[] = [];
  for (const accessor of parsed.parsed.accessors) {
    if (accessor.kind === 'property') resolved.push(accessor);
    else if (typeof accessor.value === 'number') resolved.push({ kind: 'index', value: accessor.value });
    else return undefined;
  }
  if (resolved.length === 0) return bucket;
  return getAccessorValue(bucket, resolved);
}

export { evalPlanValue as evaluatePlanValue, getStatePath };
export type { LogicFunctionCall };
