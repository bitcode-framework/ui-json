import type { Diagnostic } from '../expressions/errors.ts';
import { isExpressionError, type ExpressionError } from '../expressions/errors.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import type { EvaluateHost, Expression, ExpressionScope } from '../expressions/types.ts';
import { cloneJson, type CompiledValue } from '../compiler/value.ts';
import { isPlainObject, makeDiagnostic, type JsonRecord } from '../validation/common.ts';
import { HEAD_FIELDS, ROUTER_MAX_REDIRECTS } from './constants.ts';
import { compileRouter, isCompiledRouter } from './compile.ts';
import type {
  CompiledAsyncGuard,
  CompiledGuard,
  CompiledLayout,
  CompiledRoute,
  CompiledRouter,
  CompiledSyncGuard,
  GuardOutcome,
  GuardResolver,
  GuardResolverRequest,
  HeadDescriptor,
  MetaScalar,
  NormalizedTransition,
  PathSegment,
  ResolvedRedirect,
  ResolvedRequirement,
  ResolveRouteOptions,
  RouteResolution,
  RouteSnapshot,
  RouterAbortSignal,
  RouterClock,
  RouterLocationInput,
} from './types.ts';
import { resolveProfileId } from './validate.ts';

export interface ManualRouterClock extends RouterClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: unknown): void;
  advance(ms: number): void;
  pendingCount(): number;
}

/** Deterministic host-free clock for router timeout tests (`advance` fires due timers in order). */
export function createManualRouterClock(start = 0): ManualRouterClock {
  let current = start;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  return {
    now: () => current,
    setTimeout(callback: () => void, ms: number): number {
      const id = nextId;
      nextId += 1;
      timers.set(id, { at: current + ms, callback });
      return id;
    },
    clearTimeout(handle: unknown): void {
      if (typeof handle === 'number') timers.delete(handle);
    },
    advance(ms: number): void {
      current += ms;
      for (;;) {
        let nextIdDue: number | null = null;
        let nextAt = 0;
        for (const [id, timer] of timers) {
          if (timer.at > current) continue;
          if (nextIdDue === null || timer.at < nextAt || (timer.at === nextAt && id < nextIdDue)) {
            nextIdDue = id;
            nextAt = timer.at;
          }
        }
        if (nextIdDue === null) break;
        const due = timers.get(nextIdDue);
        timers.delete(nextIdDue);
        if (due !== undefined) due.callback();
      }
    },
    pendingCount: () => timers.size,
  };
}

interface ParsedLocation {
  path: string;
  segments: string[];
  query: Record<string, string>;
  malformed: boolean;
}

function decodeComponent(text: string, plusAsSpace: boolean): string | null {
  const source = plusAsSpace ? text.replace(/\+/g, ' ') : text;
  try {
    return decodeURIComponent(source);
  } catch {
    return null;
  }
}

function parseQueryString(text: string, query: Record<string, string>): boolean {
  if (text.length === 0) return true;
  for (const pair of text.split('&')) {
    if (pair.length === 0) continue;
    const eq = pair.indexOf('=');
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const rawValue = eq === -1 ? '' : pair.slice(eq + 1);
    const key = decodeComponent(rawKey, true);
    const value = decodeComponent(rawValue, true);
    if (key === null || value === null) return false;
    query[key] = value;
  }
  return true;
}

function parseLocation(location: RouterLocationInput): ParsedLocation {
  let rawPath = '/';
  let explicitQuery: JsonRecord = {};
  if (typeof location === 'string') {
    rawPath = location;
  } else if (isPlainObject(location)) {
    rawPath = typeof location.path === 'string' ? location.path : '/';
    if (isPlainObject(location.query)) explicitQuery = location.query;
  }
  const query: Record<string, string> = {};
  let malformed = false;
  const questionIndex = rawPath.indexOf('?');
  if (questionIndex !== -1) {
    const queryText = rawPath.slice(questionIndex + 1);
    rawPath = rawPath.slice(0, questionIndex);
    if (!parseQueryString(queryText, query)) malformed = true;
  }
  for (const [key, value] of Object.entries(explicitQuery)) {
    if (typeof value === 'string') query[key] = value;
    else if (typeof value === 'number' || typeof value === 'boolean') query[key] = String(value);
  }
  const segments = rawPath.split('/').filter((segment) => segment.length > 0);
  const path = segments.length === 0 ? '/' : `/${segments.join('/')}`;
  return { path, segments, query, malformed };
}

interface RouteMatch {
  chain: CompiledRoute[];
  params: Record<string, string>;
}

function isTerminalRoute(route: CompiledRoute): boolean {
  return route.to !== null || route.redirect !== null;
}

function matchNode(
  route: CompiledRoute,
  urlSegments: string[],
  start: number,
  inherited: Record<string, string>,
): RouteMatch | null {
  const params: Record<string, string> = { ...inherited };
  let position = start;
  for (const segment of route.segments) {
    if (segment.kind === 'wildcard') {
      const rest: string[] = [];
      for (const raw of urlSegments.slice(position)) {
        const decoded = decodeComponent(raw, false);
        if (decoded === null) return null;
        rest.push(decoded);
      }
      params['*'] = rest.join('/');
      return finishNode(route, urlSegments, urlSegments.length, params);
    }
    const raw = urlSegments[position];
    if (raw === undefined) return null;
    if (segment.kind === 'static') {
      if (raw !== segment.value) return null;
    } else {
      const decoded = decodeComponent(raw, false);
      if (decoded === null) return null;
      params[segment.name] = decoded;
    }
    position += 1;
  }
  return finishNode(route, urlSegments, position, params);
}

function finishNode(
  route: CompiledRoute,
  urlSegments: string[],
  position: number,
  params: Record<string, string>,
): RouteMatch | null {
  const consumedAll = position === urlSegments.length;
  if (consumedAll && isTerminalRoute(route)) return { chain: [route], params };
  if (route.children.length > 0) {
    for (const child of route.children) {
      const matched = matchNode(child, urlSegments, position, params);
      if (matched !== null) return { chain: [route, ...matched.chain], params: matched.params };
    }
  }
  return null;
}

function findMatch(routes: readonly CompiledRoute[], segments: string[]): RouteMatch | null {
  for (const route of routes) {
    const matched = matchNode(route, segments, 0, {});
    if (matched !== null) return matched;
  }
  return null;
}

function findByName(routes: CompiledRoute[], name: string): { chain: CompiledRoute[] } | null {
  for (const route of routes) {
    if (route.name === name) return { chain: [route] };
    if (route.children.length > 0) {
      const found = findByName(route.children, name);
      if (found !== null) return { chain: [route, ...found.chain] };
    }
  }
  return null;
}

interface AttemptContext {
  compiled: CompiledRouter;
  options: ResolveRouteOptions;
  host: EvaluateHost;
  clock: RouterClock | undefined;
}

type EvalResult = { ok: true; value: unknown } | { ok: false; error: ExpressionError };

function evalAst(ast: Expression, scope: ExpressionScope, host: EvaluateHost): EvalResult {
  try {
    return { ok: true, value: evaluateExpression(ast, scope, host) };
  } catch (error) {
    if (isExpressionError(error)) return { ok: false, error };
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: { code: 'EXPR_NODE_INVALID', message } };
  }
}

type ValueEval = { ok: true; value: unknown } | { ok: false; diagnostic: Diagnostic };

function evalCompiledValue(
  value: CompiledValue,
  scope: ExpressionScope,
  host: EvaluateHost,
  path: string,
): ValueEval {
  switch (value.kind) {
    case 'literal':
      return { ok: true, value: cloneJson(value.value) };
    case 'expr': {
      const result = evalAst(value.ast, scope, host);
      if (!result.ok) return { ok: false, diagnostic: makeDiagnostic(result.error.code, path, result.error.message) };
      return { ok: true, value: result.value };
    }
    case 'bind':
      return {
        ok: false,
        diagnostic: makeDiagnostic('UI_BIND_INVALID', path, `Binding '${value.path}' is not evaluable before mount.`),
      };
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(value.value)) {
        const evaluated = evalCompiledValue(child, scope, host, `${path}.${key}`);
        if (!evaluated.ok) return evaluated;
        out[key] = evaluated.value;
      }
      return { ok: true, value: out };
    }
    case 'array': {
      const out: unknown[] = [];
      for (let index = 0; index < value.items.length; index += 1) {
        const item = value.items[index];
        if (item === undefined) continue;
        const evaluated = evalCompiledValue(item, scope, host, `${path}[${index}]`);
        if (!evaluated.ok) return evaluated;
        out.push(evaluated.value);
      }
      return { ok: true, value: out };
    }
    default:
      return {
        ok: false,
        diagnostic: makeDiagnostic('UI_SCHEMA_INVALID', path, 'Unknown compiled value kind.'),
      };
  }
}

function mergeMeta(routerMeta: Record<string, MetaScalar>, chain: CompiledRoute[]): Record<string, MetaScalar> {
  const out: Record<string, MetaScalar> = { ...routerMeta };
  for (const route of chain) Object.assign(out, route.meta);
  return out;
}

function orderHead(record: JsonRecord): HeadDescriptor | null {
  const out: JsonRecord = {};
  for (const field of HEAD_FIELDS) {
    if (!Object.hasOwn(record, field)) continue;
    out[field] = record[field];
  }
  return Object.keys(out).length > 0 ? (out as unknown as HeadDescriptor) : null;
}

function mergeHeadInto(current: JsonRecord, source: HeadDescriptor): JsonRecord {
  const out: JsonRecord = { ...current };
  for (const field of HEAD_FIELDS) {
    if (!Object.hasOwn(source, field)) continue;
    const value = (source as unknown as JsonRecord)[field];
    if (field === 'openGraph' || field === 'twitter') {
      const existing = isPlainObject(out[field]) ? out[field] : {};
      const incoming = isPlainObject(value) ? value : {};
      out[field] = { ...existing, ...incoming };
    } else {
      out[field] = cloneJson(value);
    }
  }
  return out;
}

function routeHeadSource(route: CompiledRoute, diagnostics: Diagnostic[]): HeadDescriptor | null {
  if (route.titleKey === null) return route.head;
  if (route.head !== null && route.head.title !== undefined) {
    diagnostics.push(
      makeDiagnostic('ROUTER_HEAD_CONFLICT', 'head.title', 'Route declares both titleKey and head.title.'),
    );
    return route.head;
  }
  if (route.head === null) return { title: { key: route.titleKey } };
  return { ...route.head, title: { key: route.titleKey } };
}

function resolveHead(compiled: CompiledRouter, chain: CompiledRoute[], diagnostics: Diagnostic[]): HeadDescriptor | null {
  let merged: JsonRecord = {};
  if (compiled.head !== null) merged = mergeHeadInto(merged, compiled.head);
  for (const route of chain) {
    const source = routeHeadSource(route, diagnostics);
    if (source !== null) merged = mergeHeadInto(merged, source);
  }
  return orderHead(merged);
}

function effectiveLayout(chain: CompiledRoute[]): CompiledLayout | null {
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const route = chain[index];
    if (route !== undefined && route.layout !== null) return route.layout;
  }
  return null;
}

function resolveOutlets(chain: CompiledRoute[]): Record<string, string> {
  const out: Record<string, string> = {};
  const layout = effectiveLayout(chain);
  if (layout === null) return out;
  for (const [slotName, binding] of Object.entries(layout.slots)) {
    if (binding.kind === 'outlet') out[slotName] = binding.outlet;
  }
  if (!Object.hasOwn(out, layout.slot)) {
    const leaf = chain[chain.length - 1];
    out[layout.slot] = leaf?.outlet ?? 'default';
  }
  return out;
}

function chainSlotProblem(chain: CompiledRoute[]): Diagnostic | null {
  for (let index = 1; index < chain.length; index += 1) {
    const child = chain[index];
    if (child === undefined) continue;
    let ancestorLayout: CompiledLayout | null = null;
    let hasDocumentAncestor = false;
    for (let ancestorIndex = index - 1; ancestorIndex >= 0; ancestorIndex -= 1) {
      const ancestor = chain[ancestorIndex];
      if (ancestor === undefined) continue;
      if (ancestor.layout !== null) {
        ancestorLayout = ancestor.layout;
        break;
      }
      if (ancestor.to !== null) hasDocumentAncestor = true;
    }
    if (ancestorLayout !== null) {
      const providedBySlot = child.outlet === ancestorLayout.slot;
      const providedByBinding = Object.values(ancestorLayout.slots).some(
        (binding) => binding.kind === 'outlet' && binding.outlet === child.outlet,
      );
      if (!providedBySlot && !providedByBinding) {
        return makeDiagnostic(
          'ROUTER_SLOT_MISSING',
          'outlet',
          `Child outlet '${child.outlet}' is not provided by layout ${ancestorLayout.type}.`,
        );
      }
    } else if (hasDocumentAncestor && child.outlet !== 'default') {
      return makeDiagnostic(
        'ROUTER_SLOT_MISSING',
        'outlet',
        `Child outlet '${child.outlet}' is not provided by the parent route document.`,
      );
    }
  }
  return null;
}

function resolveTransition(chain: CompiledRoute[]): NormalizedTransition | null {
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const transition = chain[index]?.transition ?? null;
    if (transition === null) continue;
    if (transition.name === 'none') return null;
    return transition;
  }
  return null;
}

function nearestErrorBoundary(chain: CompiledRoute[], compiled: CompiledRouter): string | null {
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const boundary = chain[index]?.errorBoundary ?? null;
    if (boundary !== null) return boundary;
  }
  return compiled.errorBoundary;
}

function buildRouteScope(options: ResolveRouteOptions, snapshot: RouteSnapshot): ExpressionScope {
  const scope: ExpressionScope = { args: { route: snapshot } };
  const routeScope = options.scope;
  if (routeScope !== undefined && routeScope !== null) {
    if (routeScope.permissions !== undefined) scope.permissions = routeScope.permissions;
    if (routeScope.meta !== undefined) scope.meta = routeScope.meta;
  }
  return scope;
}

function isMissingPathError(error: ExpressionError): boolean {
  return error.code === 'EXPR_PATH_MISSING' || error.code === 'EXPR_PATH_UNAUTHORIZED';
}

interface GuardExecution {
  outcome: GuardOutcome;
  diagnostic: Diagnostic | null;
}

function runSyncGuard(guard: CompiledSyncGuard, scope: ExpressionScope, ctx: AttemptContext): GuardExecution {
  if (typeof guard.value === 'boolean') {
    return { outcome: guard.value ? 'allow' : 'deny', diagnostic: null };
  }
  const result = evalAst(guard.value, scope, ctx.host);
  if (!result.ok) {
    if (isMissingPathError(result.error)) return { outcome: 'deny', diagnostic: null };
    return {
      outcome: 'error',
      diagnostic: makeDiagnostic('ROUTER_GUARD_ERROR', 'guard', result.error.message),
    };
  }
  if (typeof result.value !== 'boolean') {
    return {
      outcome: 'error',
      diagnostic: makeDiagnostic('ROUTER_GUARD_NOT_BOOLEAN', 'guard', 'Route guard must evaluate to a boolean.'),
    };
  }
  return { outcome: result.value ? 'allow' : 'deny', diagnostic: null };
}

function invokeResolver(
  resolver: GuardResolver,
  request: GuardResolverRequest,
  timeoutMs: number,
  ctx: AttemptContext,
): Promise<GuardExecution> {
  const signal: RouterAbortSignal | undefined = ctx.options.signal;
  const clock = ctx.clock;
  return new Promise<GuardExecution>((resolve) => {
    let settled = false;
    let timer: unknown;
    let onAbort: () => void = () => {};
    const cleanup = (): void => {
      if (timer !== undefined) clock?.clearTimeout?.(timer);
      signal?.removeEventListener?.('abort', onAbort);
    };
    const finish = (execution: GuardExecution): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(execution);
    };
    onAbort = (): void => finish({ outcome: 'cancel', diagnostic: null });
    if (signal?.aborted === true) {
      finish({ outcome: 'cancel', diagnostic: null });
      return;
    }
    signal?.addEventListener?.('abort', onAbort);
    if (clock?.setTimeout !== undefined) {
      timer = clock.setTimeout(() => {
        finish({
          outcome: 'timeout',
          diagnostic: makeDiagnostic(
            'ROUTER_GUARD_TIMEOUT',
            'guard',
            `Async guard '${request.key}' exceeded ${timeoutMs} ms.`,
          ),
        });
      }, timeoutMs);
    }
    let result: Promise<boolean> | boolean;
    try {
      result = resolver(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      finish({
        outcome: 'error',
        diagnostic: makeDiagnostic('ROUTER_GUARD_ERROR', 'guard', `Async guard '${request.key}' threw: ${message}`),
      });
      return;
    }
    Promise.resolve(result).then(
      (value) => {
        if (typeof value !== 'boolean') {
          finish({
            outcome: 'error',
            diagnostic: makeDiagnostic(
              'ROUTER_GUARD_NOT_BOOLEAN',
              'guard',
              `Async guard '${request.key}' must resolve to a boolean.`,
            ),
          });
          return;
        }
        finish({ outcome: value ? 'allow' : 'deny', diagnostic: null });
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        finish({
          outcome: 'error',
          diagnostic: makeDiagnostic('ROUTER_GUARD_ERROR', 'guard', `Async guard '${request.key}' rejected: ${message}`),
        });
      },
    );
  });
}

async function runAsyncGuard(
  guard: CompiledAsyncGuard,
  scope: ExpressionScope,
  ctx: AttemptContext,
  snapshot: RouteSnapshot,
): Promise<GuardExecution> {
  if (guard.expr !== null) {
    if (typeof guard.expr === 'boolean') {
      if (!guard.expr) return { outcome: 'deny', diagnostic: null };
    } else {
      const result = evalAst(guard.expr, scope, ctx.host);
      if (result.ok) {
        if (typeof result.value !== 'boolean') {
          return {
            outcome: 'error',
            diagnostic: makeDiagnostic(
              'ROUTER_GUARD_NOT_BOOLEAN',
              'guard',
              'Async guard expr must evaluate to a boolean.',
            ),
          };
        }
        if (!result.value) return { outcome: 'deny', diagnostic: null };
      } else {
        // spec/router-v1.md §4.1: the async guard `expr` is evaluated synchronously first in
        // route scope. Any evaluation error (including missing/unauthorized paths such as
        // `values.*`) is a guard error — the host resolver must NOT be called (fail closed).
        return {
          outcome: 'error',
          diagnostic: makeDiagnostic('ROUTER_GUARD_ERROR', 'guard', result.error.message),
        };
      }
    }
  }
  const input: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(guard.input)) {
    const evaluated = evalCompiledValue(value, scope, ctx.host, `guard.input.${name}`);
    if (!evaluated.ok) {
      return { outcome: 'error', diagnostic: evaluated.diagnostic };
    }
    input[name] = evaluated.value;
  }
  const resolver = ctx.options.guardResolver;
  if (resolver === undefined) {
    return {
      outcome: 'error',
      diagnostic: makeDiagnostic('ROUTER_GUARD_ERROR', 'guard', `No guard resolver is registered for '${guard.key}'.`),
    };
  }
  // spec/router-v1.md §4.1/§10: an async guard must settle within `timeoutMs`. Without an
  // injected clock providing `setTimeout` the timeout can never fire and a never-settling
  // resolver would hang navigation forever — fail loud instead of hanging.
  if (ctx.clock?.setTimeout === undefined) {
    return {
      outcome: 'error',
      diagnostic: makeDiagnostic(
        'ROUTER_GUARD_ERROR',
        'guard',
        `Async guard '${guard.key}' requires an injected clock with setTimeout to enforce its ${guard.timeoutMs} ms timeout.`,
      ),
    };
  }
  return invokeResolver(resolver, { key: guard.key, input, route: snapshot }, guard.timeoutMs, ctx);
}

async function runGuard(
  guard: CompiledGuard,
  scope: ExpressionScope,
  ctx: AttemptContext,
  snapshot: RouteSnapshot,
): Promise<GuardExecution> {
  if (guard.kind === 'sync') return runSyncGuard(guard, scope, ctx);
  return runAsyncGuard(guard, scope, ctx, snapshot);
}

function emptyResolution(path: string, query: Record<string, string>): RouteResolution {
  return {
    name: null,
    path,
    params: {},
    query,
    meta: {},
    matched: [],
    outlet: {},
    head: null,
    status: 200,
    redirect: null,
    guards: [],
    keepAlive: [],
    transition: null,
    errorBoundary: null,
    requirements: [],
    inputs: {},
    diagnostics: [],
  };
}

function notFoundResolution(ctx: AttemptContext, location: ParsedLocation): RouteResolution {
  const resolution = emptyResolution(location.path, location.query);
  resolution.status = 404;
  resolution.errorBoundary = ctx.compiled.errorBoundary;
  if (ctx.compiled.notFound === null) {
    resolution.diagnostics.push(
      makeDiagnostic('ROUTER_UNKNOWN_ROUTE', 'routes', `No route matches path '${location.path}'.`),
    );
  }
  return resolution;
}

function deniedResolution(
  ctx: AttemptContext,
  location: ParsedLocation,
  chain: CompiledRoute[],
  guards: readonly GuardOutcome[],
): RouteResolution {
  const resolution = emptyResolution(location.path, location.query);
  resolution.guards = [...guards];
  resolution.errorBoundary = nearestErrorBoundary(chain, ctx.compiled);
  if (ctx.compiled.forbidden !== null) {
    resolution.status = 403;
  } else if (ctx.compiled.notFound !== null) {
    resolution.status = 404;
  } else {
    resolution.status = 403;
    resolution.diagnostics.push(
      makeDiagnostic('ROUTER_ACCESS_DENIED', 'guard', 'Route guard denied navigation with no redirect/forbidden/notFound fallback.'),
    );
  }
  return resolution;
}

function failureResolution(
  ctx: AttemptContext,
  location: ParsedLocation,
  chain: CompiledRoute[],
  guards: readonly GuardOutcome[],
  status: number,
  diagnostic: Diagnostic | null,
): RouteResolution {
  const resolution = emptyResolution(location.path, location.query);
  resolution.guards = [...guards];
  resolution.status = status;
  resolution.errorBoundary = nearestErrorBoundary(chain, ctx.compiled);
  if (diagnostic !== null) resolution.diagnostics.push(diagnostic);
  return resolution;
}

function makeRedirectResolution(
  ctx: AttemptContext,
  origin: ParsedLocation,
  target: ResolvedRedirect,
  guards: readonly GuardOutcome[],
): RouteResolution {
  const resolution = emptyResolution(origin.path, origin.query);
  resolution.status = target.replace === true ? 303 : 302;
  resolution.redirect = target;
  resolution.guards = [...guards];
  resolution.errorBoundary = ctx.compiled.errorBoundary;
  return resolution;
}

function appendQuery(path: string, query: Record<string, string>): string {
  const keys = Object.keys(query);
  if (keys.length === 0) return path;
  const text = keys
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(query[key] ?? '')}`)
    .join('&');
  return `${path}?${text}`;
}

type BuildPathResult = { ok: true; path: string } | { ok: false; code: string; message: string };

function buildPathFromChain(chain: CompiledRoute[], params: Record<string, string>): BuildPathResult {
  const pattern: PathSegment[] = [];
  for (const route of chain) pattern.push(...route.segments);
  const parts: string[] = [];
  const used = new Set<string>();
  for (const segment of pattern) {
    if (segment.kind === 'static') parts.push(segment.value);
    else if (segment.kind === 'param') {
      const value = params[segment.name];
      if (value === undefined || value.length === 0) {
        return { ok: false, code: 'ROUTER_PARAM_MISSING', message: `Redirect target requires param '${segment.name}'.` };
      }
      used.add(segment.name);
      parts.push(encodeURIComponent(value));
    } else {
      const value = params['*'];
      if (value === undefined) continue;
      used.add('*');
      for (const piece of value.split('/')) if (piece.length > 0) parts.push(encodeURIComponent(piece));
    }
  }
  for (const name of Object.keys(params)) {
    if (!used.has(name)) {
      return { ok: false, code: 'ROUTER_UNKNOWN_ROUTE', message: `Redirect param '${name}' is not part of the target route.` };
    }
  }
  return { ok: true, path: parts.length === 0 ? '/' : `/${parts.join('/')}` };
}

function buildPathTarget(target: string, params: Record<string, string>): BuildPathResult {
  const parts: string[] = [];
  const used = new Set<string>();
  for (const raw of target.split('/')) {
    if (raw.length === 0) continue;
    if (raw.startsWith(':')) {
      const name = raw.slice(1);
      const value = params[name];
      if (value === undefined || value.length === 0) {
        return { ok: false, code: 'ROUTER_PARAM_MISSING', message: `Redirect target requires param '${name}'.` };
      }
      used.add(name);
      parts.push(encodeURIComponent(value));
      continue;
    }
    parts.push(raw);
  }
  for (const name of Object.keys(params)) {
    if (!used.has(name)) {
      return { ok: false, code: 'ROUTER_UNKNOWN_ROUTE', message: `Redirect param '${name}' is not part of the target path.` };
    }
  }
  return { ok: true, path: `/${parts.join('/')}` };
}

function evaluatedParamMap(
  raw: Record<string, CompiledValue>,
  scope: ExpressionScope,
  ctx: AttemptContext,
  basePath: string,
): { ok: true; value: Record<string, string> } | { ok: false; diagnostic: Diagnostic } {
  const out: Record<string, string> = {};
  for (const [name, compiled] of Object.entries(raw)) {
    const evaluated = evalCompiledValue(compiled, scope, ctx.host, `${basePath}.${name}`);
    if (!evaluated.ok) return evaluated;
    const value = evaluated.value;
    if (typeof value === 'string') out[name] = value;
    else if (typeof value === 'number' || typeof value === 'boolean') out[name] = String(value);
    else {
      return {
        ok: false,
        diagnostic: makeDiagnostic('ROUTER_UNKNOWN_REDIRECT', `${basePath}.${name}`, 'Redirect params must be scalar values.'),
      };
    }
  }
  return { ok: true, value: out };
}

async function fireRedirect(
  ctx: AttemptContext,
  node: CompiledRoute,
  scope: ExpressionScope,
  origin: ParsedLocation,
  guards: readonly GuardOutcome[],
  redirectDepth: number,
): Promise<RouteResolution | null> {
  const redirect = node.redirect;
  if (redirect === null) return null;
  if (redirectDepth >= ROUTER_MAX_REDIRECTS) {
    return failureResolution(
      ctx,
      origin,
      [],
      guards,
      500,
      makeDiagnostic('ROUTER_REDIRECT_LOOP', 'redirect', `Redirect chain exceeds ${ROUTER_MAX_REDIRECTS} redirects.`),
    );
  }
  const paramsResult = evaluatedParamMap(redirect.params, scope, ctx, 'redirect.params');
  if (!paramsResult.ok) return failureResolution(ctx, origin, [], guards, 500, paramsResult.diagnostic);
  const queryResult = evaluatedParamMap(redirect.query, scope, ctx, 'redirect.query');
  if (!queryResult.ok) return failureResolution(ctx, origin, [], guards, 500, queryResult.diagnostic);
  let target: ResolvedRedirect;
  if (redirect.isPath) {
    const built = buildPathTarget(redirect.to, paramsResult.value);
    if (!built.ok) {
      return failureResolution(
        ctx,
        origin,
        [],
        guards,
        404,
        makeDiagnostic(built.code, 'redirect.to', built.message),
      );
    }
    target = { path: appendQuery(built.path, queryResult.value), replace: redirect.replace };
  } else {
    const found = findByName(ctx.compiled.routes, redirect.to);
    if (found === null) {
      return failureResolution(
        ctx,
        origin,
        [],
        guards,
        404,
        makeDiagnostic('ROUTER_UNKNOWN_ROUTE', 'redirect.to', `Redirect target route '${redirect.to}' is not declared.`),
      );
    }
    const built = buildPathFromChain(found.chain, paramsResult.value);
    if (!built.ok) {
      return failureResolution(
        ctx,
        origin,
        [],
        guards,
        404,
        makeDiagnostic(built.code, 'redirect.to', built.message),
      );
    }
    target = {
      name: redirect.to,
      path: appendQuery(built.path, queryResult.value),
      replace: redirect.replace,
    };
  }
  return followRedirectTarget(ctx, target, origin, guards, redirectDepth);
}

async function followRedirectTarget(
  ctx: AttemptContext,
  target: ResolvedRedirect,
  origin: ParsedLocation,
  guards: readonly GuardOutcome[],
  depth: number,
): Promise<RouteResolution | null> {
  const parsedTarget = parseLocation(target.path);
  if (parsedTarget.malformed) return makeRedirectResolution(ctx, origin, target, guards);
  const match = findMatch(ctx.compiled.routes, parsedTarget.segments);
  if (match === null) return makeRedirectResolution(ctx, origin, target, guards);
  const deeper = await resolveAttempt(ctx, target.path, depth + 1);
  if (deeper === null) return null;
  if (deeper.redirect !== null && (deeper.status === 302 || deeper.status === 303)) {
    const chained: ResolvedRedirect = { ...deeper.redirect, replace: target.replace };
    return makeRedirectResolution(ctx, origin, chained, [...guards, ...deeper.guards]);
  }
  if (deeper.status >= 400) {
    const resolution = failureResolution(ctx, origin, [], [...guards, ...deeper.guards], deeper.status, null);
    resolution.diagnostics = [...deeper.diagnostics];
    resolution.errorBoundary = deeper.errorBoundary;
    return resolution;
  }
  return makeRedirectResolution(ctx, origin, target, guards);
}

type RequirementsResult =
  | { ok: true; requirements: ResolvedRequirement[] }
  | { ok: false; diagnostic: Diagnostic };

function resolveRequirements(chain: CompiledRoute[], scope: ExpressionScope, ctx: AttemptContext): RequirementsResult {
  const merged: Array<{ routeId: string; requirement: CompiledRoute['requirements'][number] }> = [];
  for (const route of chain) {
    for (const requirement of route.requirements) {
      const existingIndex = merged.findIndex(
        (item) => item.requirement.key === requirement.key,
      );
      if (existingIndex === -1) {
        merged.push({ routeId: route.routeId, requirement });
      } else {
        merged[existingIndex] = { routeId: route.routeId, requirement };
      }
    }
  }
  const out: ResolvedRequirement[] = [];
  for (const item of merged) {
    const requirement = item.requirement;
    const params: Record<string, unknown> = {};
    if (requirement.params !== null) {
      for (const [name, compiled] of Object.entries(requirement.params)) {
        const evaluated = evalCompiledValue(compiled, scope, ctx.host, `requirements.${requirement.key}.params.${name}`);
        if (!evaluated.ok) return { ok: false, diagnostic: evaluated.diagnostic };
        params[name] = evaluated.value;
      }
    }
    let when = true;
    if (requirement.when !== null) {
      const evaluated = evalCompiledValue(requirement.when, scope, ctx.host, `requirements.${requirement.key}.when`);
      if (!evaluated.ok) return { ok: false, diagnostic: evaluated.diagnostic };
      if (typeof evaluated.value !== 'boolean') {
        return {
          ok: false,
          diagnostic: makeDiagnostic(
            'ROUTER_REQUIREMENT_INVALID',
            `requirements.${requirement.key}.when`,
            'Requirement when must evaluate to a boolean.',
          ),
        };
      }
      when = evaluated.value;
    }
    out.push({ key: requirement.key, source: requirement.source, preload: requirement.preload, params, when });
  }
  return { ok: true, requirements: out };
}

async function resolveAttempt(
  ctx: AttemptContext,
  location: RouterLocationInput,
  redirectDepth: number,
): Promise<RouteResolution | null> {
  const parsed = parseLocation(location);
  if (parsed.malformed) {
    return failureResolution(
      ctx,
      parsed,
      [],
      [],
      404,
      makeDiagnostic('ROUTER_UNKNOWN_ROUTE', 'location', 'Malformed percent-encoding in the location.'),
    );
  }
  const match = findMatch(ctx.compiled.routes, parsed.segments);
  if (match === null) return notFoundResolution(ctx, parsed);
  const { chain, params } = match;
  const leaf = chain[chain.length - 1];
  const meta = mergeMeta(ctx.compiled.meta, chain);
  const snapshot: RouteSnapshot = {
    params,
    query: parsed.query,
    path: parsed.path,
    name: leaf?.name ?? null,
    meta,
  };
  const scope = buildRouteScope(ctx.options, snapshot);
  const guards: GuardOutcome[] = [];
  for (const node of chain) {
    if (node.guard !== null) {
      if (ctx.options.signal?.aborted === true) return null;
      const execution = await runGuard(node.guard, scope, ctx, snapshot);
      if (execution.outcome === 'cancel') return null;
      guards.push(execution.outcome);
      if (execution.outcome === 'deny') {
        if (node.redirect !== null) {
          return fireRedirect(ctx, node, scope, parsed, guards, redirectDepth);
        }
        return deniedResolution(ctx, parsed, chain, guards);
      }
      if (execution.outcome === 'error' || execution.outcome === 'timeout') {
        return failureResolution(
          ctx,
          parsed,
          chain,
          guards,
          execution.outcome === 'timeout' ? 503 : 500,
          execution.diagnostic,
        );
      }
    }
    if (node.redirect !== null) {
      return fireRedirect(ctx, node, scope, parsed, guards, redirectDepth);
    }
  }

  const requirements = resolveRequirements(chain, scope, ctx);
  if (!requirements.ok) {
    return failureResolution(ctx, parsed, chain, guards, 500, requirements.diagnostic);
  }
  const slotProblem = chainSlotProblem(chain);
  if (slotProblem !== null) {
    return failureResolution(ctx, parsed, chain, guards, 500, slotProblem);
  }
  let inputs: Record<string, unknown> = {};
  if (leaf !== undefined) {
    for (const [name, compiled] of Object.entries(leaf.inputs)) {
      const evaluated = evalCompiledValue(compiled, scope, ctx.host, `inputs.${name}`);
      if (!evaluated.ok) return failureResolution(ctx, parsed, chain, guards, 500, evaluated.diagnostic);
      inputs[name] = evaluated.value;
    }
  }
  const diagnostics: Diagnostic[] = [];
  const head = resolveHead(ctx.compiled, chain, diagnostics);
  const matched = chain.map((route) => route.name).filter((name): name is string => name !== null);
  const keepAlive = chain
    .filter((route) => route.keepAlive !== null && route.name !== null)
    .map((route) => route.name as string);
  const resolution = emptyResolution(parsed.path, parsed.query);
  resolution.name = leaf?.name ?? null;
  resolution.params = { ...params };
  resolution.meta = meta;
  resolution.matched = matched;
  resolution.outlet = resolveOutlets(chain);
  resolution.head = head;
  resolution.status = 200;
  resolution.guards = guards;
  resolution.keepAlive = keepAlive;
  resolution.transition = resolveTransition(chain);
  resolution.errorBoundary = nearestErrorBoundary(chain, ctx.compiled);
  resolution.requirements = requirements.requirements;
  resolution.inputs = inputs;
  resolution.diagnostics = diagnostics;
  return resolution;
}

const GUARD_COMPILE_PATH_RE = /^routes\[\d+\](\.children\[\d+\])*.guard(?:\.|$)/;

/**
 * Fail-loud guard gate: a guard that failed to compile (its compiled form is `null`, i.e.
 * "no guard" only because compilation dropped it) must never be silently treated as absent.
 * Returns the error-severity guard diagnostics carried by the compiled router, if any.
 */
function guardCompileErrors(compiled: CompiledRouter): Diagnostic[] {
  return compiled.diagnostics.filter(
    (diagnostic) =>
      diagnostic.severity === 'error' &&
      diagnostic.path !== undefined &&
      GUARD_COMPILE_PATH_RE.test(diagnostic.path),
  );
}

/**
 * Resolves a location through a RouterDocument (or compiled router plan): first-match pre-order
 * routing, guard order/evaluation, redirects, head/meta merge, outlets, keepAlive/transition and
 * SSR status mapping. Returns `null` when navigation is cancelled via the abort signal.
 */
export async function resolveRoute(
  input: unknown,
  location: RouterLocationInput,
  options: ResolveRouteOptions = {},
): Promise<RouteResolution | null> {
  const compiled = isCompiledRouter(input) ? input : compileRouter(input, { profile: options.profile });
  const clock = options.clock;
  const host: EvaluateHost = options.host ?? { now: () => new Date(clock?.now?.() ?? 0) };
  const ctx: AttemptContext = { compiled, options, host, clock };
  const profileId = resolveProfileId(options.profile);
  if (profileId === 'email' || profileId === 'print') {
    const parsed = parseLocation(location);
    return failureResolution(
      ctx,
      parsed,
      [],
      [],
      500,
      makeDiagnostic('PROFILE_ROUTER_UNSUPPORTED', undefined, `Router runtime is not supported on the ${profileId} profile.`),
    );
  }
  if (options.signal?.aborted === true) return null;
  const guardErrors = guardCompileErrors(compiled);
  if (guardErrors.length > 0) {
    // A malformed guard must fail loud: never fall through to an unguarded 200. Surface the
    // compile diagnostics on a 500 outcome (nearest errorBoundary applies, §4.2/§10).
    const parsed = parseLocation(location);
    const resolution = failureResolution(ctx, parsed, [], [], 500, null);
    resolution.diagnostics = guardErrors;
    return resolution;
  }
  return resolveAttempt(ctx, location, 0);
}
