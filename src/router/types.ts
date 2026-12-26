import type { Diagnostic } from '../expressions/errors.ts';
import type { EvaluateHost, Expression, PermissionSnapshot } from '../expressions/types.ts';
import type { CompiledValue } from '../compiler/value.ts';

export type MetaScalar = string | number | boolean | null;
export type HeadText = string | { key: string };

export interface HeadDescriptor {
  title?: HeadText;
  description?: HeadText;
  canonical?: string;
  robots?: string;
  openGraph?: Record<string, unknown>;
  twitter?: Record<string, unknown>;
  jsonLd?: unknown;
  lang?: string;
  dir?: 'ltr' | 'rtl';
}

export type PathSegment =
  | { kind: 'static'; value: string }
  | { kind: 'param'; name: string }
  | { kind: 'wildcard' };

export interface CompiledSyncGuard {
  kind: 'sync';
  value: boolean | Expression;
}

export interface CompiledAsyncGuard {
  kind: 'async';
  key: string;
  expr: boolean | Expression | null;
  input: Record<string, CompiledValue>;
  timeoutMs: number;
}

export type CompiledGuard = CompiledSyncGuard | CompiledAsyncGuard;

export interface CompiledRedirect {
  to: string;
  isPath: boolean;
  params: Record<string, CompiledValue>;
  query: Record<string, CompiledValue>;
  replace: boolean;
}

export type CompiledLayoutBinding =
  | { kind: 'outlet'; outlet: string }
  | { kind: 'component'; component: string; inputs: Record<string, CompiledValue> };

export interface CompiledLayout {
  type: string;
  slot: string;
  slots: Record<string, CompiledLayoutBinding>;
}

export type TransitionName = 'fade' | 'slide-left' | 'slide-right' | 'slide-up' | 'slide-down' | 'zoom';
export type TransitionEasing = 'linear' | 'ease' | 'ease-in' | 'ease-out' | 'ease-in-out';

export interface NormalizedTransition {
  name: TransitionName;
  duration: number;
  easing: TransitionEasing;
  reducedMotion: 'disable' | 'ignore';
}

export type CompiledTransition = { name: 'none' } | NormalizedTransition;

export interface CompiledKeepAlive {
  max: number;
  evict: 'lru' | 'fifo';
  scope: 'route' | 'outlet';
}

export interface CompiledRequirement {
  key: string;
  source: string;
  preload: 'ssr' | 'client' | 'both';
  params: Record<string, CompiledValue> | null;
  when: CompiledValue | null;
}

export interface CompiledRoute {
  path: string;
  fullPath: string;
  routeId: string;
  name: string | null;
  to: string | null;
  inputs: Record<string, CompiledValue>;
  guard: CompiledGuard | null;
  redirect: CompiledRedirect | null;
  layout: CompiledLayout | null;
  outlet: string;
  children: CompiledRoute[];
  titleKey: string | null;
  head: HeadDescriptor | null;
  keepAlive: CompiledKeepAlive | null;
  transition: CompiledTransition | null;
  requirements: CompiledRequirement[];
  errorBoundary: string | null;
  meta: Record<string, MetaScalar>;
  segments: PathSegment[];
  params: string[];
  wildcard: boolean;
  index: boolean;
}

export interface CompiledRouter {
  compiled: true;
  name: string;
  routes: CompiledRoute[];
  notFound: string | null;
  forbidden: string | null;
  errorBoundary: string | null;
  head: HeadDescriptor | null;
  meta: Record<string, MetaScalar>;
  diagnostics: Diagnostic[];
}

export type GuardOutcome = 'allow' | 'deny' | 'error' | 'timeout' | 'cancel';

export interface RouterClock {
  now?(): number;
  setTimeout?(callback: () => void, ms: number): unknown;
  clearTimeout?(handle: unknown): void;
}

export interface RouterAbortSignal {
  readonly aborted: boolean;
  addEventListener?(type: 'abort', listener: () => void): void;
  removeEventListener?(type: 'abort', listener: () => void): void;
}

export interface RouteSnapshot {
  params: Record<string, string>;
  query: Record<string, string>;
  path: string;
  name: string | null;
  meta: Record<string, MetaScalar>;
}

export interface GuardResolverRequest {
  key: string;
  input: Record<string, unknown>;
  route: RouteSnapshot;
}

export type GuardResolver = (request: GuardResolverRequest) => Promise<boolean> | boolean;

export interface RouteScope {
  permissions?: PermissionSnapshot | null;
  meta?: Record<string, unknown>;
}

export interface RouterLocation {
  path: string;
  query?: Record<string, string>;
}

export type RouterLocationInput = string | RouterLocation;

export interface ResolveRouteOptions {
  scope?: RouteScope | null;
  profile?: unknown;
  guardResolver?: GuardResolver;
  signal?: RouterAbortSignal;
  clock?: RouterClock;
  host?: EvaluateHost;
}

export interface ResolvedRedirect {
  name?: string;
  path: string;
  replace?: boolean;
}

export interface ResolvedRequirement {
  key: string;
  source: string;
  preload: 'ssr' | 'client' | 'both';
  params: Record<string, unknown>;
  when: boolean;
}

export interface RouteResolution {
  name: string | null;
  path: string;
  params: Record<string, string>;
  query: Record<string, string>;
  meta: Record<string, MetaScalar>;
  matched: string[];
  outlet: Record<string, string>;
  head: HeadDescriptor | null;
  status: number;
  redirect: ResolvedRedirect | null;
  guards: GuardOutcome[];
  keepAlive: string[];
  transition: NormalizedTransition | null;
  errorBoundary: string | null;
  requirements: ResolvedRequirement[];
  inputs: Record<string, unknown>;
  diagnostics: Diagnostic[];
}

export interface ValidateRouterOptions {
  manifests?: unknown;
  profile?: unknown;
  documents?: Record<string, unknown>;
}

export interface ValidateHeadOptions {
  standalone?: boolean;
}
