import type { Expression } from '../expressions/types.ts';
import { isExpressionKind } from '../expressions/ast.ts';
import { canonicalizeExpression, cloneJson, compileValue, type CompiledValue } from '../compiler/value.ts';
import { isPlainObject, type JsonRecord } from '../validation/common.ts';
import {
  GUARD_DEFAULT_TIMEOUT_MS,
  HEAD_FIELDS,
  KEEP_ALIVE_DEFAULT_MAX,
  PRELOAD_VALUES,
  TRANSITION_DEFAULT_DURATION,
  TRANSITION_DEFAULT_EASING,
  TRANSITION_EASINGS,
  TRANSITION_NAMES,
  TRANSITION_TOKENS,
} from './constants.ts';
import type {
  CompiledAsyncGuard,
  CompiledGuard,
  CompiledKeepAlive,
  CompiledLayout,
  CompiledLayoutBinding,
  CompiledRedirect,
  CompiledRequirement,
  CompiledRoute,
  CompiledRouter,
  CompiledSyncGuard,
  CompiledTransition,
  HeadDescriptor,
  MetaScalar,
  PathSegment,
  TransitionEasing,
  TransitionName,
  ValidateRouterOptions,
} from './types.ts';
import { validateRouter } from './validate.ts';

const TRANSITION_NAME_SET: ReadonlySet<string> = new Set(TRANSITION_NAMES);
const TRANSITION_TOKEN_SET: ReadonlySet<string> = new Set(TRANSITION_TOKENS);
const TRANSITION_EASING_SET: ReadonlySet<string> = new Set(TRANSITION_EASINGS);
const PRELOAD_SET: ReadonlySet<string> = new Set(PRELOAD_VALUES);

interface ParsedPath {
  segments: PathSegment[];
  params: string[];
  wildcard: boolean;
  index: boolean;
}

function parseRouteSegments(path: string, isRoot: boolean): ParsedPath {
  let body = isRoot ? (path.startsWith('/') ? path.slice(1) : path) : path;
  while (body.endsWith('/')) body = body.slice(0, -1);
  const index = body === '';
  const segments: PathSegment[] = [];
  const params: string[] = [];
  let wildcard = false;
  if (!index) {
    for (const raw of body.split('/')) {
      if (raw === '*') {
        segments.push({ kind: 'wildcard' });
        wildcard = true;
      } else if (raw.startsWith(':')) {
        const name = raw.slice(1);
        segments.push({ kind: 'param', name });
        params.push(name);
      } else {
        segments.push({ kind: 'static', value: raw });
      }
    }
  }
  return { segments, params, wildcard, index };
}

function normalizePath(path: string): string {
  let out = path;
  while (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

function childFullPath(parent: string, childPath: string): string {
  if (childPath === '') return parent;
  if (parent === '/') return normalizePath(`/${childPath}`);
  return normalizePath(`${parent}/${childPath}`);
}

export function cloneHeadDescriptor(raw: unknown): HeadDescriptor | null {
  if (!isPlainObject(raw)) return null;
  const out: JsonRecord = {};
  for (const field of HEAD_FIELDS) {
    if (!Object.hasOwn(raw, field)) continue;
    out[field] = cloneJson(raw[field]);
  }
  if (Object.keys(out).length === 0) return null;
  return out as unknown as HeadDescriptor;
}

function compileValueMap(raw: unknown): Record<string, CompiledValue> {
  const out: Record<string, CompiledValue> = {};
  if (!isPlainObject(raw)) return out;
  for (const [key, child] of Object.entries(raw)) {
    out[key] = compileValue(child, key).value;
  }
  return out;
}

function compileRouteMeta(raw: unknown): Record<string, MetaScalar> {
  const out: Record<string, MetaScalar> = {};
  if (!isPlainObject(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    if (
      value === null ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      typeof value === 'string'
    ) {
      out[key] = value;
    }
  }
  return out;
}

function compileTransition(raw: unknown): CompiledTransition | null {
  if (typeof raw === 'string') {
    if (raw === 'none') return { name: 'none' };
    if (!TRANSITION_TOKEN_SET.has(raw) || !TRANSITION_NAME_SET.has(raw)) return null;
    return {
      name: raw as TransitionName,
      duration: TRANSITION_DEFAULT_DURATION,
      easing: TRANSITION_DEFAULT_EASING,
      reducedMotion: 'disable',
    };
  }
  if (!isPlainObject(raw)) return null;
  if (typeof raw.name !== 'string' || !TRANSITION_NAME_SET.has(raw.name)) return null;
  const duration =
    typeof raw.duration === 'number' && Number.isFinite(raw.duration)
      ? raw.duration
      : TRANSITION_DEFAULT_DURATION;
  const easing: TransitionEasing =
    typeof raw.easing === 'string' && TRANSITION_EASING_SET.has(raw.easing)
      ? (raw.easing as TransitionEasing)
      : TRANSITION_DEFAULT_EASING;
  return {
    name: raw.name as TransitionName,
    duration,
    easing,
    reducedMotion: raw.reducedMotion === 'ignore' ? 'ignore' : 'disable',
  };
}

function compileKeepAlive(raw: unknown): CompiledKeepAlive | null {
  if (raw === true) return { max: KEEP_ALIVE_DEFAULT_MAX, evict: 'lru', scope: 'route' };
  if (!isPlainObject(raw)) return null;
  const max =
    typeof raw.max === 'number' && Number.isInteger(raw.max) && raw.max >= 1 ? raw.max : KEEP_ALIVE_DEFAULT_MAX;
  return {
    max,
    evict: raw.evict === 'fifo' ? 'fifo' : 'lru',
    scope: raw.scope === 'outlet' ? 'outlet' : 'route',
  };
}

function compileRedirect(raw: unknown): CompiledRedirect | null {
  if (typeof raw === 'string' && raw.length > 0) {
    return { to: raw, isPath: raw.startsWith('/'), params: {}, query: {}, replace: false };
  }
  if (!isPlainObject(raw) || typeof raw.to !== 'string' || raw.to.length === 0) return null;
  return {
    to: raw.to,
    isPath: raw.to.startsWith('/'),
    params: compileValueMap(raw.params),
    query: compileValueMap(raw.query),
    replace: raw.replace === true,
  };
}

function compileLayout(raw: unknown): CompiledLayout | null {
  if (typeof raw === 'string' && raw.length > 0) return { type: raw, slot: 'default', slots: {} };
  if (!isPlainObject(raw) || typeof raw.type !== 'string' || raw.type.length === 0) return null;
  const slot = typeof raw.slot === 'string' && raw.slot.length > 0 ? raw.slot : 'default';
  const slots: Record<string, CompiledLayoutBinding> = {};
  if (isPlainObject(raw.slots)) {
    for (const [name, binding] of Object.entries(raw.slots)) {
      if (!isPlainObject(binding)) continue;
      if (typeof binding.$outlet === 'string') {
        slots[name] = { kind: 'outlet', outlet: binding.$outlet };
      } else if (typeof binding.component === 'string') {
        slots[name] = {
          kind: 'component',
          component: binding.component,
          inputs: compileValueMap(binding.inputs),
        };
      }
    }
  }
  return { type: raw.type, slot, slots };
}

function compileRequirements(raw: unknown): CompiledRequirement[] {
  if (!isPlainObject(raw) || !Array.isArray(raw.dataSources)) return [];
  const out: CompiledRequirement[] = [];
  for (const entry of raw.dataSources) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.key !== 'string' || typeof entry.source !== 'string') continue;
    if (typeof entry.preload !== 'string' || !PRELOAD_SET.has(entry.preload)) continue;
    const requirement: CompiledRequirement = {
      key: entry.key,
      source: entry.source,
      preload: entry.preload as CompiledRequirement['preload'],
      params: isPlainObject(entry.params) ? compileValueMap(entry.params) : null,
      when: null,
    };
    if (Object.hasOwn(entry, 'when')) {
      if (typeof entry.when === 'boolean') requirement.when = { kind: 'literal', value: entry.when };
      else {
        const compiled = canonicalizeExpression(entry.when, `${entry.key}.when`);
        requirement.when =
          compiled.ast === null ? { kind: 'literal', value: null } : { kind: 'expr', ast: compiled.ast };
      }
    }
    out.push(requirement);
  }
  return out;
}

function compileGuard(raw: unknown): CompiledGuard | null {
  if (typeof raw === 'boolean') {
    const guard: CompiledSyncGuard = { kind: 'sync', value: raw };
    return guard;
  }
  if (typeof raw === 'string') {
    const ast = canonicalizeExpression(raw, 'guard').ast;
    if (ast === null) return null;
    const guard: CompiledSyncGuard = { kind: 'sync', value: ast };
    return guard;
  }
  if (!isPlainObject(raw)) return null;
  if (isExpressionKind(raw.kind)) {
    const ast = canonicalizeExpression(raw, 'guard').ast;
    if (ast === null) return null;
    const guard: CompiledSyncGuard = { kind: 'sync', value: ast };
    return guard;
  }
  if (typeof raw.key !== 'string' || raw.key.length === 0) return null;
  let expr: boolean | Expression | null = null;
  if (typeof raw.expr === 'boolean') {
    expr = raw.expr;
  } else if (raw.expr !== undefined) {
    expr = canonicalizeExpression(raw.expr, 'guard.expr').ast;
  }
  const timeoutMs =
    typeof raw.timeoutMs === 'number' && Number.isInteger(raw.timeoutMs)
      ? raw.timeoutMs
      : GUARD_DEFAULT_TIMEOUT_MS;
  const guard: CompiledAsyncGuard = {
    kind: 'async',
    key: raw.key,
    expr,
    input: compileValueMap(raw.input),
    timeoutMs,
  };
  return guard;
}

function compileRoute(
  raw: unknown,
  pathPrefix: string,
  parentFullPath: string | null,
): CompiledRoute | null {
  if (!isPlainObject(raw)) return null;
  const isRoot = parentFullPath === null;
  const routePath = typeof raw.path === 'string' ? raw.path : '';
  const parsed = parseRouteSegments(routePath, isRoot);
  const fullPath = isRoot ? normalizePath(routePath) : childFullPath(parentFullPath, routePath);
  const name = typeof raw.name === 'string' ? raw.name : null;
  const children: CompiledRoute[] = [];
  if (Array.isArray(raw.children)) {
    raw.children.forEach((child, index) => {
      const compiled = compileRoute(child, `${pathPrefix}.children[${index}]`, fullPath);
      if (compiled !== null) children.push(compiled);
    });
  }
  return {
    path: routePath,
    fullPath,
    routeId: name ?? fullPath,
    name,
    to: typeof raw.to === 'string' ? raw.to : null,
    inputs: compileValueMap(raw.inputs),
    guard: compileGuard(raw.guard),
    redirect: compileRedirect(raw.redirect),
    layout: compileLayout(raw.layout),
    outlet: typeof raw.outlet === 'string' ? raw.outlet : 'default',
    children,
    titleKey: typeof raw.titleKey === 'string' ? raw.titleKey : null,
    head: cloneHeadDescriptor(raw.head),
    keepAlive: compileKeepAlive(raw.keepAlive),
    transition: compileTransition(raw.transition),
    requirements: compileRequirements(raw.requirements),
    errorBoundary: typeof raw.errorBoundary === 'string' ? raw.errorBoundary : null,
    meta: compileRouteMeta(raw.meta),
    segments: parsed.segments,
    params: parsed.params,
    wildcard: parsed.wildcard,
    index: parsed.index,
  };
}

/** Compiles a RouterDocument into a normalized route tree (diagnostics reported in `diagnostics`). */
export function compileRouter(input: unknown, options: ValidateRouterOptions = {}): CompiledRouter {
  const diagnostics = validateRouter(input, options);
  if (!isPlainObject(input)) {
    return {
      compiled: true,
      name: '',
      routes: [],
      notFound: null,
      forbidden: null,
      errorBoundary: null,
      head: null,
      meta: {},
      diagnostics,
    };
  }
  const routes: CompiledRoute[] = [];
  if (Array.isArray(input.routes)) {
    input.routes.forEach((route, index) => {
      const compiled = compileRoute(route, `routes[${index}]`, null);
      if (compiled !== null) routes.push(compiled);
    });
  }
  return {
    compiled: true,
    name: typeof input.name === 'string' ? input.name : '',
    routes,
    notFound: typeof input.notFound === 'string' ? input.notFound : null,
    forbidden: typeof input.forbidden === 'string' ? input.forbidden : null,
    errorBoundary: typeof input.errorBoundary === 'string' ? input.errorBoundary : null,
    head: cloneHeadDescriptor(input.head),
    meta: compileRouteMeta(input.meta),
    diagnostics,
  };
}

export function isCompiledRouter(value: unknown): value is CompiledRouter {
  return isPlainObject(value) && value.compiled === true && Array.isArray(value.routes);
}
