import { deepEqual } from '../expressions/ast.ts';
import { isExpressionError, type Diagnostic, type ExpressionError } from '../expressions/errors.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import { parseExpressionText } from '../expressions/text.ts';
import type {
  EvaluateHost,
  Expression,
  ExpressionScope,
  PermissionSnapshot,
} from '../expressions/types.ts';
import { validateExpression } from '../expressions/validate.ts';
import { compileDocument, renderPlan } from '../compiler/index.ts';
import { makeDiagnostic } from '../validation/common.ts';
import type {
  CompileDocumentOptions,
  CompiledDocument,
  CompiledNode,
  RenderNode,
  RenderPlanResult,
} from '../compiler/index.ts';
import { resolveStyle } from '../style/index.ts';
import type { ResolveStyleInput } from '../style/index.ts';
import { resolveProfileManifest, validateProfile } from '../profile/index.ts';
import { compileRouter, resolveRoute, validateRouter } from '../router/index.ts';
import type { RouteResolution, RouteScope, RouterLocation } from '../router/index.ts';
import {
  buildRegistry,
  checkCompositeContract,
  normalizeManifest,
  resolveManifestDependencies,
  validateManifest as validateComponentManifest,
} from '../components/index.ts';
import {
  CONFORMANCE_SUITES,
  ISO_UTC_RE,
  LEGACY_IGNORE_SENTINEL,
  isIsoInstant,
  isPlainRecord,
  validateFixtureWrapper,
  validateManifest,
} from './validate.ts';
import { LogicRuntime } from '../runtime/logic.ts';
import { DocumentRuntime } from '../runtime/instance.ts';
import { renderSsrDocument, compareHydrationPlans } from '../runtime/ssr.ts';
import { isRuntimeError } from '../runtime/errors.ts';
import { cloneJsonValue } from '../runtime/json.ts';
import type { ActionResult, LogicSource, RuntimeHost } from '../runtime/types.ts';

export const DEFAULT_CONFORMANCE_CLOCK = '2026-01-01T00:00:00.000Z';
export const DEFAULT_CONFORMANCE_LOCALE = 'en';
export const DEFAULT_IMPLEMENTED_SUITES: readonly string[] = [
  'expressions',
  'logic',
  'document',
  'render-plan',
  'profiles',
  'actions',
  'ssr',
  'text-expressions',
  'styles',
  'router',
  'data-sources',
  'components',
];

const RUNNER_SUPPORTED_SUITES: ReadonlySet<string> = new Set([
  'expressions',
  'logic',
  'document',
  'render-plan',
  'profiles',
  'actions',
  'ssr',
  'text-expressions',
  'styles',
  'router',
  'data-sources',
  'components',
]);

export type ConformanceDeniedReason = 'unauthorized-field' | 'unauthorized-service';

export type ConformanceActual =
  | { kind: 'value'; value: unknown }
  | { kind: 'canonical'; ast: Expression }
  | {
      kind: 'denied';
      reason: ConformanceDeniedReason;
      code: 'EXPR_PATH_UNAUTHORIZED';
      path?: string;
      nodePath?: string;
    }
  | { kind: 'error'; code: string; message: string; path?: string; nodePath?: string }
  | { kind: 'exception'; message: string }
  | { kind: 'valid'; diagnostics: Diagnostic[] }
  | { kind: 'diagnostics'; diagnostics: Diagnostic[] }
  | { kind: 'plan'; plan: unknown; diagnostics: Diagnostic[]; rootDiagnostics: Diagnostic[] }
  | { kind: 'style'; style: unknown; diagnostics: Diagnostic[] }
  | { kind: 'route'; route: RouteResolution | null; diagnostics: Diagnostic[] }
  | { kind: 'resolved'; resolved: Array<{ type: string; version: string }>; diagnostics: Diagnostic[] }
  | { kind: 'actions'; events: unknown[]; diagnostics: Diagnostic[] }
  | { kind: 'ssr'; html: string; plan: unknown; head: unknown; status: number; snapshot: unknown; diagnostics: Diagnostic[] }
  | { kind: 'trace'; trace: unknown[]; diagnostics: Diagnostic[] };

export interface ConformanceCaseFailure {
  fixture: string;
  suite: string;
  caseId: string;
  message: string;
  expected: unknown;
  actual: ConformanceActual;
}

export interface ConformanceSkippedCase {
  fixture: string;
  caseId: string;
  reason: string;
}

export interface ConformanceSuiteReport {
  suite: string;
  status: 'implemented' | 'skipped';
  fixtures: string[];
  cases: number;
  passed: number;
  failed: number;
  skippedCases: ConformanceSkippedCase[];
}

export interface ConformanceReport {
  ok: boolean;
  clock: string;
  locale: string;
  suites: ConformanceSuiteReport[];
  failures: ConformanceCaseFailure[];
  fatal: string[];
  totalCases: number;
  totalPassed: number;
  totalFailed: number;
  totalSkipped: number;
}

export interface ConformanceInput {
  manifest: unknown;
  fixtures: Record<string, unknown>;
}

export interface ConformanceOptions {
  suites?: readonly string[];
  implementedSuites?: readonly string[];
  clock?: string;
  locale?: string;
  validateManifest?: (manifest: unknown) => readonly string[] | null | undefined;
  validateFixture?: (relPath: string, fixture: unknown) => readonly string[] | null | undefined;
}

interface ManifestSuiteEntry {
  suite: string;
  fixtures: string[];
}

function readManifestSuites(manifest: Record<string, unknown>): ManifestSuiteEntry[] {
  const entries = Array.isArray(manifest.suites) ? manifest.suites : [];
  const out: ManifestSuiteEntry[] = [];
  for (const entry of entries) {
    if (!isPlainRecord(entry)) continue;
    if (typeof entry.suite !== 'string') continue;
    const fixtures: string[] = [];
    if (Array.isArray(entry.fixtures)) {
      for (const item of entry.fixtures) {
        if (typeof item === 'string') fixtures.push(item);
      }
    }
    out.push({ suite: entry.suite, fixtures });
  }
  return out;
}

function toAllowlist(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') out.push(item);
  }
  return out;
}

function toPermissionSnapshot(record: Record<string, unknown>): PermissionSnapshot {
  const snapshot: PermissionSnapshot = {};
  if (Object.hasOwn(record, 'allowedValueFields')) {
    snapshot.allowedValueFields = toAllowlist(record.allowedValueFields);
  }
  if (Object.hasOwn(record, 'allowedDataKeys')) {
    snapshot.allowedDataKeys = toAllowlist(record.allowedDataKeys);
  }
  if (Object.hasOwn(record, 'allowedServices')) {
    snapshot.allowedServices = toAllowlist(record.allowedServices);
  }
  if (Object.hasOwn(record, 'facts') && isPlainRecord(record.facts)) {
    const facts: Record<string, boolean> = {};
    for (const [name, value] of Object.entries(record.facts)) {
      if (typeof value === 'boolean') facts[name] = value;
    }
    snapshot.facts = facts;
  }
  if (typeof record.superuser === 'boolean') snapshot.superuser = record.superuser;
  return snapshot;
}

function buildScope(scopeRecord: Record<string, unknown>, permissions: unknown): ExpressionScope {
  const scope: ExpressionScope = {};
  if (isPlainRecord(scopeRecord.values)) scope.values = scopeRecord.values;
  if (isPlainRecord(scopeRecord.meta)) scope.meta = scopeRecord.meta;
  if (isPlainRecord(scopeRecord.data)) scope.data = scopeRecord.data;
  if (isPlainRecord(scopeRecord.services)) scope.services = scopeRecord.services;
  if (isPlainRecord(scopeRecord.args)) scope.args = scopeRecord.args;
  if (permissions === null) scope.permissions = null;
  else if (isPlainRecord(permissions)) scope.permissions = toPermissionSnapshot(permissions);
  return scope;
}

function denyReasonForPath(path: string | undefined): ConformanceDeniedReason {
  if (path !== undefined) {
    if (path === 'services' || path.startsWith('services.') || path.startsWith('services[')) {
      return 'unauthorized-service';
    }
  }
  return 'unauthorized-field';
}

function errorToActual(error: ExpressionError): ConformanceActual {
  if (error.code === 'EXPR_PATH_UNAUTHORIZED') {
    const actual: ConformanceActual = {
      kind: 'denied',
      reason: denyReasonForPath(error.path),
      code: 'EXPR_PATH_UNAUTHORIZED',
    };
    if (error.path !== undefined) actual.path = error.path;
    if (error.nodePath !== undefined) actual.nodePath = error.nodePath;
    return actual;
  }
  const actual: ConformanceActual = {
    kind: 'error',
    code: error.code,
    message: error.message,
  };
  if (error.path !== undefined) actual.path = error.path;
  if (error.nodePath !== undefined) actual.nodePath = error.nodePath;
  return actual;
}

function exceptionActual(error: unknown): ConformanceActual {
  const message = error instanceof Error ? error.message : String(error);
  return { kind: 'exception', message };
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => stripUndefined(item));
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (child === undefined) continue;
      out[key] = stripUndefined(child);
    }
    return out;
  }
  return value;
}

function dedupeDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  for (const diagnostic of diagnostics) {
    const key = `${diagnostic.code}|${diagnostic.path ?? ''}|${diagnostic.nodePath ?? ''}|${diagnostic.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(diagnostic);
  }
  return out;
}

function collectCompiledDiagnostics(compiled: CompiledDocument): Diagnostic[] {
  const out: Diagnostic[] = [...compiled.diagnostics];
  const visit = (node: CompiledNode): void => {
    switch (node.kind) {
      case 'error':
        out.push(...node.diagnostics);
        break;
      case 'component':
        for (const child of node.children) visit(child);
        for (const slot of Object.values(node.slots)) {
          for (const child of slot.children) visit(child);
        }
        if (node.callChildren !== undefined) {
          for (const child of node.callChildren) visit(child);
        }
        break;
      case 'if':
        for (const branch of node.branches) {
          for (const child of branch.then) visit(child);
        }
        if (node.else !== undefined) {
          for (const child of node.else) visit(child);
        }
        break;
      case 'for':
        for (const child of node.children) visit(child);
        if (node.empty !== undefined) {
          for (const child of node.empty) visit(child);
        }
        break;
      case 'slot':
        for (const child of node.fallback ?? []) visit(child);
        for (const child of node.callChildren ?? []) visit(child);
        break;
      case 'fragment':
        for (const child of node.children) visit(child);
        break;
    }
  };
  visit(compiled.root);
  return dedupeDiagnostics(out);
}

function collectRenderDiagnostics(result: RenderPlanResult): Diagnostic[] {
  const out: Diagnostic[] = [...(result.diagnostics ?? [])];
  const visit = (node: RenderNode): void => {
    switch (node.kind) {
      case 'error':
        out.push(...node.diagnostics);
        break;
      case 'element':
        for (const child of node.children ?? []) visit(child);
        break;
      case 'fragment':
        for (const child of node.children) visit(child);
        break;
      case 'slot':
        for (const child of node.children ?? []) visit(child);
        for (const child of node.fallback ?? []) visit(child);
        break;
      case 'repeat':
        for (const item of node.items) visit(item.node);
        for (const child of node.empty ?? []) visit(child);
        break;
    }
  };
  visit(result.root);
  return dedupeDiagnostics(out);
}

function withDiagnosticKind(diagnostics: Diagnostic[]): ConformanceActual {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error')
    ? { kind: 'diagnostics', diagnostics }
    : { kind: 'valid', diagnostics };
}

function resolveDocumentNode(doc: unknown, path: string): unknown {
  let current: unknown = doc;
  for (const part of path.split('.')) {
    const match = /^([A-Za-z_$][A-Za-z0-9_$]*)(?:\[(\d+)\])?$/.exec(part);
    if (match === null) return undefined;
    if (!isPlainRecord(current)) return undefined;
    current = current[match[1] as string];
    const indexText = match[2];
    if (indexText !== undefined) {
      if (!Array.isArray(current)) return undefined;
      current = current[Number(indexText)];
    }
  }
  return current;
}

function executeExpressionCase(caseRecord: Record<string, unknown>, host: EvaluateHost): ConformanceActual {
  const expr: unknown = caseRecord.expr;
  const scopeRecord = isPlainRecord(caseRecord.scope) ? caseRecord.scope : {};
  const effectivePermissions = Object.hasOwn(caseRecord, 'permissions')
    ? caseRecord.permissions
    : scopeRecord.permissions;
  const scope = buildScope(scopeRecord, effectivePermissions);
  try {
    const validation = validateExpression(expr);
    if (!validation.valid) {
      const first = validation.errors[0];
      if (first !== undefined) return errorToActual(first);
      return { kind: 'error', code: 'EXPR_NODE_INVALID', message: 'Expression is invalid.' };
    }
    try {
      const value = evaluateExpression(expr, scope, host);
      return { kind: 'value', value };
    } catch (error) {
      if (isExpressionError(error)) return errorToActual(error);
      return exceptionActual(error);
    }
  } catch (error) {
    return exceptionActual(error);
  }
}

function executeTextExpressionCase(caseRecord: Record<string, unknown>): ConformanceActual {
  const text = caseRecord.text;
  if (typeof text !== 'string') {
    return { kind: 'error', code: 'EXPR_TEXT_SYNTAX', message: 'text must be a string.' };
  }
  try {
    const ast = parseExpressionText(text);
    return { kind: 'canonical', ast };
  } catch (error) {
    if (isExpressionError(error)) return errorToActual(error);
    return exceptionActual(error);
  }
}

function executeDocumentCase(caseRecord: Record<string, unknown>): ConformanceActual {
  const options: CompileDocumentOptions = {};
  if (isPlainRecord(caseRecord.manifests)) options.manifests = caseRecord.manifests;
  if (Object.hasOwn(caseRecord, 'manifest')) options.profileManifest = caseRecord.manifest;
  else if (Object.hasOwn(caseRecord, 'profile')) options.profile = caseRecord.profile;
  try {
    const compiled = compileDocument(caseRecord.document, options);
    return withDiagnosticKind(collectCompiledDiagnostics(compiled));
  } catch (error) {
    return exceptionActual(error);
  }
}

function executeRenderPlanCase(caseRecord: Record<string, unknown>, host: EvaluateHost): ConformanceActual {
  const profile = typeof caseRecord.profile === 'string' ? caseRecord.profile : 'web';
  try {
    const compiled = compileDocument(caseRecord.document, { profile });
    const scopeRecord = isPlainRecord(caseRecord.scope) ? caseRecord.scope : {};
    const scope = buildScope(scopeRecord, scopeRecord.permissions);
    const rendered = renderPlan(compiled, { profile, scope, host, i18nCatalog: {} });
    const planSource: Record<string, unknown> = { profile: rendered.profile, root: rendered.root };
    if (rendered.router !== undefined) planSource.router = rendered.router;
    return {
      kind: 'plan',
      plan: stripUndefined(planSource),
      diagnostics: collectRenderDiagnostics(rendered),
      rootDiagnostics: rendered.diagnostics ?? [],
    };
  } catch (error) {
    return exceptionActual(error);
  }
}

async function executeProfileCase(caseRecord: Record<string, unknown>): Promise<ConformanceActual> {
  const manifest = caseRecord.manifest;
  try {
    const collected: Diagnostic[] = [...validateProfile(manifest)];
    const resolved = resolveProfileManifest(manifest);
    if (isPlainRecord(caseRecord.document)) {
      const compiled = compileDocument(caseRecord.document, { profileManifest: manifest });
      collected.push(...collectCompiledDiagnostics(compiled));
      const rendered = renderPlan(compiled, {
        profile: resolved.profile ?? 'web',
        profileManifest: manifest,
        scope: {},
      });
      collected.push(...collectRenderDiagnostics(rendered));
    } else if (isPlainRecord(caseRecord.router)) {
      collected.push(...validateRouter(caseRecord.router, { profile: manifest }));
      const resolution = await resolveRoute(caseRecord.router, '/', {
        profile: manifest,
        scope: {},
      });
      if (resolution !== null) collected.push(...resolution.diagnostics);
    }
    return withDiagnosticKind(dedupeDiagnostics(collected));
  } catch (error) {
    return exceptionActual(error);
  }
}

function executeStyleCase(caseRecord: Record<string, unknown>): ConformanceActual {
  try {
    const expectRecord = isPlainRecord(caseRecord.expect) ? caseRecord.expect : {};
    const path = typeof expectRecord.path === 'string' ? expectRecord.path : 'root';
    const node = resolveDocumentNode(caseRecord.document, path);
    if (!isPlainRecord(node)) {
      return { kind: 'exception', message: `style target path '${path}' does not resolve to a node` };
    }
    const scopeRecord = isPlainRecord(caseRecord.scope) ? caseRecord.scope : {};
    const profileInput = caseRecord.profile;
    const input: ResolveStyleInput = {
      style: node.style,
      className: node.className,
      profile: typeof profileInput === 'string' ? profileInput : null,
      manifest: isPlainRecord(profileInput) ? profileInput : undefined,
      scope: buildScope(scopeRecord, scopeRecord.permissions),
      path,
    };
    const result = resolveStyle(input);
    return {
      kind: 'style',
      style: stripUndefined(result.style),
      diagnostics: result.diagnostics,
    };
  } catch (error) {
    return exceptionActual(error);
  }
}

async function executeRouterCase(caseRecord: Record<string, unknown>): Promise<ConformanceActual> {
  const profile = Object.hasOwn(caseRecord, 'manifest') ? caseRecord.manifest : caseRecord.profile;
  try {
    const compiled = compileRouter(caseRecord.router, { profile });
    const collected: Diagnostic[] = [...compiled.diagnostics];
    const locationRecord = isPlainRecord(caseRecord.location) ? caseRecord.location : {};
    const location: RouterLocation = {
      path: typeof locationRecord.path === 'string' ? locationRecord.path : '/',
    };
    if (isPlainRecord(locationRecord.query)) {
      const query: Record<string, string> = {};
      for (const [key, value] of Object.entries(locationRecord.query)) {
        if (typeof value === 'string') query[key] = value;
        else if (typeof value === 'number' || typeof value === 'boolean') query[key] = String(value);
      }
      location.query = query;
    }
    const scopeRecord = isPlainRecord(caseRecord.scope) ? caseRecord.scope : {};
    const scope: RouteScope = {};
    if (isPlainRecord(scopeRecord.permissions)) {
      scope.permissions = toPermissionSnapshot(scopeRecord.permissions);
    }
    if (isPlainRecord(scopeRecord.meta)) scope.meta = scopeRecord.meta;
    const resolution = await resolveRoute(compiled, location, { profile, scope });
    if (resolution !== null) collected.push(...resolution.diagnostics);
    return { kind: 'route', route: resolution, diagnostics: dedupeDiagnostics(collected) };
  } catch (error) {
    return exceptionActual(error);
  }
}

function executeComponentCase(caseRecord: Record<string, unknown>): ConformanceActual {
  try {
    const manifest = caseRecord.manifest;
    const manifestDiagnostics = validateComponentManifest(manifest);
    const collected: Diagnostic[] = [...manifestDiagnostics];
    const componentManifests: Record<string, unknown> = {};
    const manifestList: unknown[] = [manifest];
    if (isPlainRecord(manifest) && typeof manifest.type === 'string') {
      componentManifests[manifest.type] = manifest;
    }
    let resolved: Array<{ type: string; version: string }> = [];
    if (isPlainRecord(caseRecord.registry)) {
      const registry = buildRegistry(caseRecord.registry);
      collected.push(...registry.diagnostics);
      for (const [type, versions] of Object.entries(caseRecord.registry)) {
        if (!isPlainRecord(versions)) continue;
        for (const versionManifest of Object.values(versions)) {
          if (isPlainRecord(versionManifest)) {
            componentManifests[type] = versionManifest;
            manifestList.push(versionManifest);
          }
        }
      }
      const dependencyResolution = resolveManifestDependencies(manifest, registry);
      resolved = dependencyResolution.resolved.map((entry) => ({
        type: entry.type,
        version: entry.version,
      }));
      collected.push(...dependencyResolution.diagnostics);
    }
    if (
      manifestDiagnostics.length === 0 &&
      isPlainRecord(manifest) &&
      manifest.tier === 'composite' &&
      isPlainRecord(caseRecord.document)
    ) {
      collected.push(
        ...checkCompositeContract(normalizeManifest(manifest), caseRecord.document, {
          manifests: componentManifests,
        }),
      );
    }
    if (isPlainRecord(caseRecord.document)) {
      const compiled = compileDocument(caseRecord.document, {
        manifests: manifestList,
        profile: 'web',
      });
      collected.push(...collectCompiledDiagnostics(compiled));
    }
    const diagnostics = dedupeDiagnostics(collected);
    if (resolved.length > 0) return { kind: 'resolved', resolved, diagnostics };
    return withDiagnosticKind(diagnostics);
  } catch (error) {
    return exceptionActual(error);
  }
}

interface RunnerContext {
  clockMs: number;
  locale: string;
}

const FALLBACK_CLOCK_MS = Date.parse(DEFAULT_CONFORMANCE_CLOCK);

function runnerContextFromHost(host: EvaluateHost): RunnerContext {
  let clockMs = FALLBACK_CLOCK_MS;
  if (host.now !== undefined) {
    const raw = host.now();
    const parsed = typeof raw === 'string' ? Date.parse(raw) : raw.getTime();
    if (Number.isFinite(parsed)) clockMs = parsed;
  }
  return { clockMs, locale: typeof host.locale === 'string' && host.locale.length > 0 ? host.locale : 'en' };
}

async function flushRuntime(rounds = 200): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function runtimeErrorToActual(error: unknown): ConformanceActual | null {
  if (!isRuntimeError(error) && !isExpressionError(error)) return null;
  const typed = error as { code: string; message: string; path?: string; nodePath?: string };
  if (typed.code === 'EXPR_PATH_UNAUTHORIZED') {
    const actual: ConformanceActual = {
      kind: 'denied',
      reason: denyReasonForPath(typed.path),
      code: 'EXPR_PATH_UNAUTHORIZED',
    };
    if (typed.path !== undefined) actual.path = typed.path;
    if (typed.nodePath !== undefined) actual.nodePath = typed.nodePath;
    return actual;
  }
  const actual: ConformanceActual = { kind: 'error', code: typed.code, message: typed.message };
  if (typed.path !== undefined) actual.path = typed.path;
  if (typed.nodePath !== undefined) actual.nodePath = typed.nodePath;
  return actual;
}

function cloneScopeRecord(scope: ExpressionScope): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (isPlainRecord(scope.values)) out.values = cloneJsonValue(scope.values);
  if (isPlainRecord(scope.meta)) out.meta = cloneJsonValue(scope.meta);
  if (isPlainRecord(scope.data)) out.data = cloneJsonValue(scope.data);
  if (isPlainRecord(scope.services)) out.services = cloneJsonValue(scope.services);
  if (isPlainRecord(scope.args)) out.args = cloneJsonValue(scope.args);
  if (scope.permissions !== undefined) out.permissions = cloneJsonValue(scope.permissions);
  return out;
}

interface ManualClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  advance(ms: number): void;
}

function createManualClock(startMs: number): ManualClock {
  let nowMs = startMs;
  let seq = 0;
  const timers = new Map<number, { at: number; cb: () => void }>();
  return {
    now: () => nowMs,
    setTimeout(callback: () => void, ms: number) {
      seq += 1;
      timers.set(seq, { at: nowMs + ms, cb: callback });
      return seq;
    },
    clearTimeout(handle: unknown) {
      if (typeof handle === 'number') timers.delete(handle);
    },
    advance(ms: number) {
      nowMs += ms;
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= nowMs)
        .sort((a, b) => a[1].at - b[1].at);
      for (const [id, timer] of due) {
        timers.delete(id);
        timer.cb();
      }
    },
  };
}

interface DeferredCall {
  key: string;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  settled: boolean;
}

class DeferredRegistry {
  readonly calls: DeferredCall[] = [];

  enqueue(key: string): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      this.calls.push({ key, resolve, reject, settled: false });
    });
  }

  settleNext(key: string, value: unknown, isError: boolean): boolean {
    const call = this.calls.find((item) => item.key === key && !item.settled);
    if (call === undefined) return false;
    call.settled = true;
    if (isError) call.reject(value);
    else call.resolve(value);
    return true;
  }

  resolveAll(value: unknown): number {
    let count = 0;
    for (const call of this.calls) {
      if (!call.settled) {
        call.settled = true;
        call.resolve(value);
        count += 1;
      }
    }
    return count;
  }

  pendingCount(key?: string): number {
    return this.calls.filter((call) => !call.settled && (key === undefined || call.key === key)).length;
  }
}

function profileCompileOptions(profileValue: unknown): CompileDocumentOptions {
  if (isPlainRecord(profileValue)) {
    // A case manifest is a profile manifest only when it carries profile fields;
    // a component manifest (data-sources kind descriptors) must not be fed to
    // the profile validator — compile against the default web profile instead.
    if (Object.hasOwn(profileValue, 'profile') || Object.hasOwn(profileValue, 'capabilities')) {
      return { profileManifest: profileValue };
    }
    return { profile: 'web' };
  }
  if (typeof profileValue === 'string') return { profile: profileValue };
  return { profile: 'web' };
}

function logicAliasForPath(modulePath: string, taken: ReadonlySet<string>): string {
  const segments = modulePath.split('/').filter((segment) => segment.length > 0);
  const last = segments.length > 0 ? (segments[segments.length - 1] as string) : modulePath;
  const camel = last
    .replace(/[^a-zA-Z0-9]+([a-zA-Z0-9])/g, (_match, ch: string) => ch.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, '');
  let base = camel.length > 0 && /[a-zA-Z]/.test(camel.charAt(0)) ? camel : `m${camel}`;
  if (/[A-Z]/.test(base.charAt(0))) base = base.charAt(0).toLowerCase() + base.slice(1);
  let alias = base;
  let suffix = 2;
  while (taken.has(alias)) {
    alias = `${base}${suffix}`;
    suffix += 1;
  }
  return alias;
}

function executeLogicCase(
  caseRecord: Record<string, unknown>,
  host: EvaluateHost,
): ConformanceActual {
  try {
    const modulesRecord = isPlainRecord(caseRecord.modules) ? caseRecord.modules : {};
    const modules: LogicSource['modules'] = {};
    const taken = new Set<string>();
    for (const [modulePath, moduleValue] of Object.entries(modulesRecord)) {
      if (!isPlainRecord(moduleValue)) continue;
      const alias = logicAliasForPath(modulePath, taken);
      taken.add(alias);
      modules[alias] = {
        computed: isPlainRecord(moduleValue.computed) ? moduleValue.computed : {},
        handlers: isPlainRecord(moduleValue.handlers) ? moduleValue.handlers : {},
      };
    }
    const source: LogicSource = { computed: {}, handlers: {}, modules };
    if (Object.keys(modules).length === 0) {
      return { kind: 'error', code: 'LOGIC_SCHEMA_INVALID', message: 'logic case declares no usable modules.' };
    }
    const preliminary = new LogicRuntime(source, { host });
    const runtime = new LogicRuntime(source, { host: preliminary.hostWithFunctions(host) });
    const exportName = typeof caseRecord.export === 'string' ? caseRecord.export : '';
    const args = Array.isArray(caseRecord.args) ? (caseRecord.args as unknown[]) : [];
    const scopeRecord = isPlainRecord(caseRecord.scope) ? caseRecord.scope : {};
    const scope = buildScope(scopeRecord, scopeRecord.permissions);
    let resolvedExport = exportName;
    if (!runtime.hasExport(resolvedExport)) {
      for (const alias of Object.keys(modules)) {
        const candidate = `${alias}.${exportName}`;
        if (runtime.hasExport(candidate)) {
          resolvedExport = candidate;
          break;
        }
      }
    }
    const value = runtime.evaluateComputed(resolvedExport, args, scope);
    return { kind: 'value', value: cloneJsonValue(value) };
  } catch (error) {
    const mapped = runtimeErrorToActual(error);
    if (mapped !== null) return mapped;
    return exceptionActual(error);
  }
}

function findTriggerDescriptor(
  rootValue: unknown,
  trigger: string,
): { nodeKey: string; descriptor: unknown } | null {
  let found: { nodeKey: string; descriptor: unknown } | null = null;
  const visit = (value: unknown): void => {
    if (found !== null || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const record = value as Record<string, unknown>;
    const events = record.events;
    if (isPlainRecord(events) && Object.hasOwn(events, trigger) && events[trigger] !== undefined) {
      const nodeKey = typeof record.id === 'string' ? record.id : 'node';
      found = { nodeKey, descriptor: events[trigger] };
      return;
    }
    for (const child of Object.values(record)) visit(child);
  };
  visit(rootValue);
  return found;
}

function actionTraceEntry(
  type: string,
  result: ActionResult,
  pendingKeys: readonly string[],
): Record<string, unknown> {
  const errorList = (result.errorList ?? []).map((entry) => {
    const projected: Record<string, unknown> = { code: entry.code };
    if (entry.field !== undefined) projected.field = entry.field;
    return projected;
  });
  const entry: Record<string, unknown> = {
    type,
    ok: result.ok,
    data: cloneJsonValue(result.data ?? null),
    errors: cloneJsonValue(result.errors ?? {}),
    errorList,
  };
  if (pendingKeys.length > 0) entry.pending = [...pendingKeys].sort();
  return entry;
}

function descriptorTypeOf(item: unknown): string {
  if (isPlainRecord(item) && typeof item.type === 'string') return item.type;
  return 'unknown';
}

function descriptorTimeoutOf(item: unknown): number | undefined {
  if (isPlainRecord(item) && typeof item.timeoutMs === 'number' && Number.isFinite(item.timeoutMs)) {
    return item.timeoutMs;
  }
  return undefined;
}

function isConditionalDescriptor(item: unknown): boolean {
  return isPlainRecord(item) && Object.hasOwn(item, 'if') && !Object.hasOwn(item, 'type');
}

async function executeActionsCase(
  caseRecord: Record<string, unknown>,
  host: EvaluateHost,
  ctx: RunnerContext,
): Promise<ConformanceActual> {
  const diagnostics: Diagnostic[] = [];
  const clock = createManualClock(ctx.clockMs);
  const deferred = new DeferredRegistry();
  const pendingSeen = new Set<string>();
  let instance: DocumentRuntime | null = null;
  const observePending = (): void => {
    if (instance === null) return;
    const pending = instance.state.meta.pending;
    if (isPlainRecord(pending)) {
      for (const [key, value] of Object.entries(pending)) {
        if (value) pendingSeen.add(key);
      }
    }
  };
  const runtimeHost: RuntimeHost = {
    clock,
    actions: {
      operation: (request) => {
        observePending();
        return deferred.enqueue(typeof request.descriptor.name === 'string' ? request.descriptor.name : 'operation');
      },
      model: (request) => {
        observePending();
        return deferred.enqueue(typeof request.descriptor.model === 'string' ? request.descriptor.model : 'model');
      },
      url: (request) => {
        observePending();
        return deferred.enqueue(typeof request.descriptor.url === 'string' ? request.descriptor.url : 'url');
      },
      handler: (request) => {
        observePending();
        return deferred.enqueue(typeof request.descriptor.handlerKey === 'string' ? request.descriptor.handlerKey : 'handler');
      },
      command: (request) => {
        observePending();
        return deferred.enqueue(typeof request.descriptor.command === 'string' ? request.descriptor.command : 'command');
      },
    },
    feedback: {
      toast: () => {
        observePending();
      },
    },
    events: {
      emit: () => {
        observePending();
      },
    },
    diagnosticSink: (diagnostic) => {
      diagnostics.push(diagnostic);
    },
  };

  const compiled = compileDocument(caseRecord.document, profileCompileOptions(caseRecord.profile));
  diagnostics.push(...collectCompiledDiagnostics(compiled));
  const scopeRecord = isPlainRecord(caseRecord.scope) ? caseRecord.scope : {};
  const scope = buildScope(scopeRecord, scopeRecord.permissions);
  const cloned = cloneScopeRecord(scope);
  const runtime = new DocumentRuntime(compiled, {
    host: runtimeHost,
    evaluateHost: { now: () => new Date(clock.now()), locale: ctx.locale },
    initialValues: isPlainRecord(cloned.values) ? (cloned.values as Record<string, unknown>) : {},
    initialMeta: isPlainRecord(cloned.meta) ? (cloned.meta as Record<string, unknown>) : {},
    initialData: isPlainRecord(cloned.data) ? (cloned.data as Record<string, unknown>) : {},
    services: isPlainRecord(cloned.services) ? (cloned.services as Record<string, unknown>) : {},
    permissions: isPlainRecord(cloned.permissions) ? (cloned.permissions as Record<string, unknown>) : {},
    args: isPlainRecord(cloned.args) ? (cloned.args as Record<string, unknown>) : {},
  });
  instance = runtime;
  void host;

  let items: unknown[] = [];
  let nodeKey = '';
  let triggerLabel = 'standalone';
  if (isPlainRecord(caseRecord.action)) {
    items = [caseRecord.action];
  } else if (typeof caseRecord.trigger === 'string') {
    triggerLabel = caseRecord.trigger;
    const found = findTriggerDescriptor(compiled.root, caseRecord.trigger);
    if (found !== null) {
      nodeKey = found.nodeKey;
      items = Array.isArray(found.descriptor) ? found.descriptor : [found.descriptor];
    } else {
      diagnostics.push(
        makeDiagnostic('UI_SCHEMA_INVALID', 'root', `No node declares trigger '${caseRecord.trigger}'.`),
      );
    }
  }

  const events: unknown[] = [];
  for (const rawItem of items) {
    // Conditional wrappers are resolved by the executor; the trace records the
    // concrete action type that actually ran ('unknown' for unmatched branches).
    let item: unknown = rawItem;
    let type = descriptorTypeOf(item);
    if (isConditionalDescriptor(item) && isPlainRecord(item)) {
      const selected = await runtime.actions.selectConditionalBranch(item, {
        scope: runtime.currentScope(),
        nodeKey,
        trigger: triggerLabel,
      });
      item = selected ?? null;
      type = selected === null ? 'unknown' : descriptorTypeOf(selected);
    }
    pendingSeen.clear();
    const promise = runtime.actions.dispatchList(item, {
      scope: runtime.currentScope(),
      nodeKey,
      trigger: triggerLabel,
    });
    let settled = false;
    void promise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    // Pump microtasks in bounded slices so harness adapters can observe
    // meta.pending while dispatch is in flight (pending is cleared on settle).
    for (let slice = 0; slice < 500 && !settled; slice += 1) {
      await Promise.resolve();
      observePending();
    }
    if (!settled) {
      const timeoutMs = descriptorTimeoutOf(item);
      if (timeoutMs !== undefined) clock.advance(timeoutMs);
      deferred.resolveAll({ ok: true, data: null, errors: {}, errorList: [], effects: [] });
      for (let slice = 0; slice < 500 && !settled; slice += 1) {
        await Promise.resolve();
        observePending();
      }
    }
    const result = await promise;
    observePending();
    events.push(actionTraceEntry(type, result, [...pendingSeen]));
    for (const entry of result.errorList ?? []) {
      diagnostics.push(
        makeDiagnostic(entry.code, entry.field, entry.message ?? entry.code),
      );
    }
    if (!result.ok) break;
  }

  return { kind: 'actions', events, diagnostics: dedupeDiagnostics(diagnostics) };
}

function ssrBodySkeleton(html: string): string {
  let body = html;
  const islandIndex = body.indexOf('<script type="application/json" data-bc-hydration>');
  if (islandIndex >= 0) body = body.slice(0, islandIndex);
  const headCommentIndex = body.indexOf('<!--head:');
  if (headCommentIndex >= 0) body = body.slice(0, headCommentIndex);
  const bodyOpen = body.indexOf('<body>');
  if (bodyOpen >= 0) body = body.slice(bodyOpen + '<body>'.length);
  const bodyClose = body.lastIndexOf('</body>');
  if (bodyClose >= 0) body = body.slice(0, bodyClose);
  return body;
}

function executeSsrCase(
  caseRecord: Record<string, unknown>,
  ctx: RunnerContext,
): ConformanceActual {
  try {
    const manifest = caseRecord.manifest;
    const compiled = compileDocument(caseRecord.document, profileCompileOptions(manifest));
    const scopeRecord = isPlainRecord(caseRecord.scope) ? caseRecord.scope : {};
    const scope = buildScope(scopeRecord, scopeRecord.permissions);
    const metaRecord = isPlainRecord(scopeRecord.meta) ? scopeRecord.meta : {};
    const locale = typeof metaRecord.locale === 'string' ? metaRecord.locale : ctx.locale;
    const dir = metaRecord.dir === 'rtl' ? 'rtl' : 'ltr';
    const result = renderSsrDocument(compiled, { scope, locale, dir, clock: ctx.clockMs });
    const diagnostics: Diagnostic[] = [
      ...collectCompiledDiagnostics(compiled),
      ...dedupeDiagnostics(result.diagnostics),
    ];
    const planSource: Record<string, unknown> = { profile: result.plan.profile, root: result.plan.root };
    if (result.plan.router !== undefined) planSource.router = result.plan.router;
    const clientPlan = renderPlan(compiled, { profile: 'web', scope });
    const parity = compareHydrationPlans(compiled, result.plan, clientPlan);
    diagnostics.push(...parity.diagnostics);
    const snapshot = stripUndefined(result.snapshot) as Record<string, unknown>;
    const head: Record<string, unknown> | null = null;
    return {
      kind: 'ssr',
      html: ssrBodySkeleton(result.html),
      plan: stripUndefined(planSource),
      head: head === null ? null : stripUndefined(head),
      status: result.status,
      snapshot,
      diagnostics: dedupeDiagnostics(diagnostics),
    };
  } catch (error) {
    const mapped = runtimeErrorToActual(error);
    if (mapped !== null && mapped.kind === 'error') {
      return {
        kind: 'ssr',
        html: '',
        plan: null,
        head: null,
        status: 500,
        snapshot: null,
        diagnostics: [makeDiagnostic(mapped.code, mapped.path, mapped.message)],
      };
    }
    return exceptionActual(error);
  }
}

function snapshotSubsetMatches(expected: unknown, actual: unknown): boolean {
  if (!isPlainRecord(expected)) return deepEqual(actual, expected);
  if (!isPlainRecord(actual)) return false;
  for (const [key, value] of Object.entries(expected)) {
    if (!deepEqual(stripUndefined(actual[key]), value)) return false;
  }
  return true;
}

function compareLogicExpect(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
): string | null {
  const kind = expectRecord.kind;
  const actualText = describeActual(actual);
  if (kind === 'value') {
    if (actual.kind !== 'value') return `expected value, got ${actualText}`;
    if (!deepEqual(actual.value, expectRecord.value)) {
      return `expected value ${describeValue(expectRecord.value)}, got ${actualText}`;
    }
    return null;
  }
  if (kind === 'error') {
    if (actual.kind !== 'error' && actual.kind !== 'denied') {
      return `expected error ${String(expectRecord.code)}, got ${actualText}`;
    }
    if (actual.code !== expectRecord.code) {
      return `expected error ${String(expectRecord.code)}, got ${actualText}`;
    }
    const pattern = expectRecord.pathPattern;
    if (typeof pattern === 'string' && !matchesPathPattern(pattern, actual)) {
      return `expected error path matching /${pattern}/, got ${actualText}`;
    }
    return null;
  }
  if (kind === 'denied') {
    if (actual.kind !== 'denied') {
      return `expected denied(${String(expectRecord.reason)}), got ${actualText}`;
    }
    if (actual.reason !== expectRecord.reason) {
      return `expected denied(${String(expectRecord.reason)}), got ${actualText}`;
    }
    return null;
  }
  return `expect kind '${String(kind)}' is not supported for logic cases`;
}

function compareActionsExpect(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
): string | null {
  if (actual.kind !== 'actions') return `expected actions, got ${describeActual(actual)}`;
  if (!deepEqual(stripUndefined(actual.events), expectRecord.events)) {
    return `expected events ${describeValue(expectRecord.events)}, got ${describeValue(actual.events)}`;
  }
  return null;
}

function compareSsrExpect(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
): string | null {
  if (actual.kind !== 'ssr') return `expected ssr, got ${describeActual(actual)}`;
  if (typeof expectRecord.html === 'string' && expectRecord.html !== actual.html) {
    return `expected html ${describeValue(expectRecord.html)}, got ${describeValue(actual.html)}`;
  }
  if (Object.hasOwn(expectRecord, 'plan') && !deepEqual(actual.plan, expectRecord.plan)) {
    return `expected plan ${describeValue(expectRecord.plan)}, got ${describeValue(actual.plan)}`;
  }
  if (Object.hasOwn(expectRecord, 'plan') && actual.diagnostics.some((d) => d.code === 'HYDRATION_MISMATCH')) {
    return 'expected client plan parity, got HYDRATION_MISMATCH';
  }
  if (Object.hasOwn(expectRecord, 'head') && !deepEqual(actual.head, expectRecord.head)) {
    return `expected head ${describeValue(expectRecord.head)}, got ${describeValue(actual.head)}`;
  }
  if (Object.hasOwn(expectRecord, 'status') && actual.status !== expectRecord.status) {
    return `expected status ${String(expectRecord.status)}, got ${String(actual.status)}`;
  }
  if (Object.hasOwn(expectRecord, 'snapshot') && !snapshotSubsetMatches(expectRecord.snapshot, actual.snapshot)) {
    return `expected snapshot ${describeValue(expectRecord.snapshot)}, got ${describeValue(actual.snapshot)}`;
  }
  if (Object.hasOwn(expectRecord, 'diagnostics')) {
    const expectedCodes = sortedUniqueCodes(codeList(expectRecord.diagnostics));
    const actualCodes = sortedUniqueCodes(actual.diagnostics.map((d) => d.code));
    if (!deepEqual(actualCodes, expectedCodes)) {
      return `expected diagnostics [${expectedCodes.join(', ')}], got [${actualCodes.join(', ')}]`;
    }
  }
  return null;
}

function compareTraceExpect(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
): string | null {
  if (actual.kind !== 'trace') return `expected trace, got ${describeActual(actual)}`;
  if (!deepEqual(stripUndefined(actual.trace), expectRecord.trace)) {
    return `expected trace ${describeValue(expectRecord.trace)}, got ${describeValue(actual.trace)}`;
  }
  return null;
}

async function executeDataSourceCase(
  caseRecord: Record<string, unknown>,
  host: EvaluateHost,
  ctx: RunnerContext,
): Promise<ConformanceActual> {
  try {
    const diagnostics: Diagnostic[] = [];
    const compiled = compileDocument(caseRecord.document, profileCompileOptions(caseRecord.manifest));
    diagnostics.push(...collectCompiledDiagnostics(compiled));
    const scopeRecord = isPlainRecord(caseRecord.scope) ? caseRecord.scope : {};
    const scope = buildScope(scopeRecord, scopeRecord.permissions);
    const cloned = cloneScopeRecord(scope);
    const deferred = new DeferredRegistry();
    const labelsByKey = new Map<string, string[]>();
    const labelRequestByKey = new Map<string, number | null>();
    let runtimeRef: DocumentRuntime | null = null;
    const trackLabel = (key: string, hook: string): void => {
      const requestId = runtimeRef?.dataSources.metaFor(key)?.requestId ?? null;
      if (labelRequestByKey.get(key) !== requestId) {
        labelRequestByKey.set(key, requestId);
        labelsByKey.set(key, []);
      }
      const labels = labelsByKey.get(key);
      if (labels !== undefined) labels.push(hook);
    };
    const runtimeHost: RuntimeHost = {
      dataSources: {
        load: (request) => deferred.enqueue(request.key),
      },
      diagnosticSink: (diagnostic) => {
        diagnostics.push(diagnostic);
      },
    };
    const runtime = new DocumentRuntime(compiled, {
      host: runtimeHost,
      evaluateHost: { now: () => new Date(ctx.clockMs), locale: ctx.locale },
      initialValues: isPlainRecord(cloned.values) ? (cloned.values as Record<string, unknown>) : {},
      initialMeta: isPlainRecord(cloned.meta) ? (cloned.meta as Record<string, unknown>) : {},
      initialData: isPlainRecord(cloned.data) ? (cloned.data as Record<string, unknown>) : {},
      services: isPlainRecord(cloned.services) ? (cloned.services as Record<string, unknown>) : {},
      permissions: isPlainRecord(cloned.permissions) ? (cloned.permissions as Record<string, unknown>) : {},
      args: isPlainRecord(cloned.args) ? (cloned.args as Record<string, unknown>) : {},
      dataSourceHookObserver: trackLabel,
    });
    void host;
    runtimeRef = runtime;

    const manifestRecord = isPlainRecord(caseRecord.manifest) ? caseRecord.manifest : {};
    const manifestKinds = isPlainRecord(manifestRecord.dataSources) ? manifestRecord.dataSources : {};
    for (const requirement of compiled.requirements.dataSources) {
      const descriptor = manifestKinds[requirement.key];
      const kind = isPlainRecord(descriptor) && typeof descriptor.kind === 'string' ? descriptor.kind : undefined;
      if (kind !== undefined) {
        runtime.dataSources.register({
          key: requirement.key,
          source: requirement.source,
          kind,
          ...(requirement.params !== undefined ? { params: requirement.params } : {}),
          ...(requirement.when !== undefined ? { when: requirement.when } : {}),
          ...(requirement.onStart !== undefined ? { onStart: requirement.onStart } : {}),
          ...(requirement.onSuccess !== undefined ? { onSuccess: requirement.onSuccess } : {}),
          ...(requirement.onError !== undefined ? { onError: requirement.onError } : {}),
          ...(requirement.onSettled !== undefined ? { onSettled: requirement.onSettled } : {}),
        });
      }
    }

    const declaredKeys = compiled.requirements.dataSources.map((requirement) => requirement.key);
    for (const key of declaredKeys) {
      labelsByKey.set(key, []);
      labelRequestByKey.set(key, null);
    }

    const settlementByKey = new Map<string, Record<string, unknown>>();
    const recordSettlement = (key: string): void => {
      const meta = runtime.dataSources.metaFor(key);
      if (meta === undefined) return;
      const entry: Record<string, unknown> = {
        key,
        status: meta.status,
        requestId: meta.requestId,
      };
      if (meta.status === 'success') entry.data = cloneJsonValue(runtime.dataSources.dataFor(key));
      entry.stale = meta.stale === true;
      settlementByKey.set(key, entry);
    };

    const steps = Array.isArray(caseRecord.steps) ? caseRecord.steps : [];
    let unmounted = false;
    for (const stepValue of steps) {
      if (!isPlainRecord(stepValue)) continue;
      const stepType = stepValue.type;
      if (stepType === 'mount') {
        void runtime.mount().catch(() => undefined);
        await flushRuntime();
      } else if (stepType === 'resolve') {
        const key = typeof stepValue.key === 'string' ? stepValue.key : '';
        deferred.settleNext(key, cloneJsonValue(stepValue.payload), false);
        await flushRuntime();
        recordSettlement(key);
      } else if (stepType === 'reject') {
        const key = typeof stepValue.key === 'string' ? stepValue.key : '';
        const rawError = stepValue.error;
        const rejection: unknown = isPlainRecord(rawError)
          ? {
              code: typeof rawError.code === 'string' ? rawError.code : 'DATA_SOURCE_FAILED',
              message: typeof rawError.message === 'string' ? rawError.message : 'Data source request failed.',
            }
          : new Error(typeof rawError === 'string' ? rawError : 'Data source request failed.');
        deferred.settleNext(key, rejection, true);
        await flushRuntime();
        recordSettlement(key);
      } else if (stepType === 'refresh') {
        const key = typeof stepValue.key === 'string' ? stepValue.key : '';
        void runtime.dataSources.refresh(key).catch(() => undefined);
        await flushRuntime();
      } else if (stepType === 'setScope') {
        const nextScope = isPlainRecord(stepValue.scope) ? stepValue.scope : {};
        if (isPlainRecord(nextScope.values)) runtime.state.values = cloneJsonValue(nextScope.values) as Record<string, unknown>;
        if (isPlainRecord(nextScope.meta)) runtime.state.meta = cloneJsonValue(nextScope.meta) as Record<string, unknown>;
        if (isPlainRecord(nextScope.data)) runtime.state.data = cloneJsonValue(nextScope.data) as Record<string, unknown>;
        if (isPlainRecord(nextScope.services)) runtime.state.services = cloneJsonValue(nextScope.services) as Record<string, unknown>;
        if (isPlainRecord(nextScope.args)) runtime.state.args = cloneJsonValue(nextScope.args) as Record<string, unknown>;
        if (isPlainRecord(nextScope.permissions)) {
          runtime.state.permissions = cloneJsonValue(nextScope.permissions) as Record<string, unknown>;
        }
        void runtime.syncDataSources().catch(() => undefined);
        await flushRuntime();
      } else if (stepType === 'unmount') {
        runtime.unmount();
        unmounted = true;
        await flushRuntime();
      }
    }

    for (const key of declaredKeys) {
      const meta = runtime.dataSources.metaFor(key);
      if (meta !== undefined && meta.status === 'error' && isPlainRecord(meta.error)) {
        const code = typeof meta.error.code === 'string' ? meta.error.code : 'DATA_SOURCE_FAILED';
        const message = typeof meta.error.message === 'string' ? meta.error.message : code;
        diagnostics.push(makeDiagnostic(code, key, message));
      }
    }

    const trace: unknown[] = [];
    for (const key of declaredKeys) {
      const settlement = settlementByKey.get(key);
      if (settlement !== undefined) trace.push(settlement);
    }
    if (unmounted) {
      for (const key of declaredKeys) {
        const entry: Record<string, unknown> = { key, status: 'idle', requestId: null };
        const labels = labelsByKey.get(key) ?? [];
        if (labels.length > 0) entry.events = [...labels];
        trace.push(entry);
      }
    } else {
      for (const key of declaredKeys) {
        const meta = runtime.dataSources.metaFor(key);
        if (meta !== undefined && meta.status === 'loading') {
          trace.push({ key, status: 'loading', requestId: meta.requestId, stale: meta.stale === true });
        }
      }
    }

    return { kind: 'trace', trace: stripUndefined(trace) as unknown[], diagnostics: dedupeDiagnostics(diagnostics) };
  } catch (error) {
    const mapped = runtimeErrorToActual(error);
    if (mapped !== null && mapped.kind === 'error') {
      return {
        kind: 'trace',
        trace: [],
        diagnostics: [makeDiagnostic(mapped.code, mapped.path, mapped.message)],
      };
    }
    return exceptionActual(error);
  }
}

async function executeCase(
  suiteName: string,
  caseRecord: Record<string, unknown>,
  host: EvaluateHost,
): Promise<ConformanceActual> {
  switch (suiteName) {
    case 'expressions':
      return executeExpressionCase(caseRecord, host);
    case 'text-expressions':
      return executeTextExpressionCase(caseRecord);
    case 'document':
      return executeDocumentCase(caseRecord);
    case 'render-plan':
      return executeRenderPlanCase(caseRecord, host);
    case 'profiles':
      return executeProfileCase(caseRecord);
    case 'styles':
      return executeStyleCase(caseRecord);
    case 'router':
      return executeRouterCase(caseRecord);
    case 'components':
      return executeComponentCase(caseRecord);
    case 'logic':
      return executeLogicCase(caseRecord, host);
    case 'actions':
      return executeActionsCase(caseRecord, host, runnerContextFromHost(host));
    case 'ssr':
      return executeSsrCase(caseRecord, runnerContextFromHost(host));
    case 'data-sources':
      return executeDataSourceCase(caseRecord, host, runnerContextFromHost(host));
    default:
      return { kind: 'exception', message: `suite '${suiteName}' is not implemented by this runner` };
  }
}

function describeValue(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    if (typeof text === 'string') {
      return text.length > 160 ? `${text.slice(0, 157)}...` : text;
    }
  } catch {
    // fall through to String(value)
  }
  return String(value);
}

function diagnosticCodes(diagnostics: readonly Diagnostic[]): string {
  const codes = [...new Set(diagnostics.map((diagnostic) => diagnostic.code))];
  return codes.length === 0 ? 'none' : codes.join(', ');
}

function describeActual(actual: ConformanceActual): string {
  switch (actual.kind) {
    case 'value':
      return `value ${describeValue(actual.value)}`;
    case 'canonical':
      return `canonical ${describeValue(actual.ast)}`;
    case 'denied':
      return `denied(${actual.reason}) path=${actual.path ?? '-'} nodePath=${actual.nodePath ?? '-'}`;
    case 'error':
      return `error(${actual.code}) path=${actual.path ?? '-'} nodePath=${actual.nodePath ?? '-'}`;
    case 'exception':
      return `exception(${actual.message})`;
    case 'valid':
      return `valid (diagnostics: ${diagnosticCodes(actual.diagnostics)})`;
    case 'diagnostics':
      return `diagnostics [${diagnosticCodes(actual.diagnostics)}]`;
    case 'plan':
      return `plan ${describeValue(actual.plan)}`;
    case 'style':
      return `style ${describeValue(actual.style)}`;
    case 'route':
      return `route ${describeValue(actual.route)}`;
    case 'resolved':
      return `resolved [${actual.resolved.map((entry) => `${entry.type}@${entry.version}`).join(', ')}] (diagnostics: ${diagnosticCodes(actual.diagnostics)})`;
    case 'actions':
      return `actions ${describeValue(actual.events)}`;
    case 'ssr':
      return `ssr status=${actual.status} html=${describeValue(actual.html)}`;
    case 'trace':
      return `trace ${describeValue(actual.trace)}`;
  }
}

function matchesPathPattern(pattern: string, actual: ConformanceActual): boolean {
  const regex = new RegExp(pattern);
  const candidates: string[] = [];
  if ('path' in actual && typeof actual.path === 'string') candidates.push(actual.path);
  if ('nodePath' in actual && typeof actual.nodePath === 'string') {
    candidates.push(actual.nodePath);
  }
  if (candidates.length === 0) return false;
  return candidates.some((candidate) => regex.test(candidate));
}

function compareCase(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
  legacy: boolean,
): string | null {
  const kind = expectRecord.kind;
  const actualText = describeActual(actual);
  if (kind === 'value') {
    if (actual.kind !== 'value') return `expected value, got ${actualText}`;
    const expectedValue = expectRecord.value;
    if (legacy && expectedValue === LEGACY_IGNORE_SENTINEL) {
      if (typeof actual.value !== 'string' || !ISO_UTC_RE.test(actual.value)) {
        return `expected an ISO-8601 UTC string for '${LEGACY_IGNORE_SENTINEL}', got ${actualText}`;
      }
      return null;
    }
    if (!deepEqual(actual.value, expectedValue)) {
      return `expected value ${describeValue(expectedValue)}, got ${actualText}`;
    }
    return null;
  }
  if (kind === 'error') {
    if (actual.kind !== 'error' && actual.kind !== 'denied') {
      return `expected error ${String(expectRecord.code)}, got ${actualText}`;
    }
    if (actual.code !== expectRecord.code) {
      return `expected error ${String(expectRecord.code)}, got ${actualText}`;
    }
    const pattern = expectRecord.pathPattern;
    if (typeof pattern === 'string' && !matchesPathPattern(pattern, actual)) {
      return `expected error path matching /${pattern}/, got ${actualText}`;
    }
    return null;
  }
  if (kind === 'denied') {
    if (actual.kind !== 'denied') {
      return `expected denied(${String(expectRecord.reason)}), got ${actualText}`;
    }
    if (actual.reason !== expectRecord.reason) {
      return `expected denied(${String(expectRecord.reason)}), got ${actualText}`;
    }
    return null;
  }
  return `expect kind '${String(kind)}' is not supported for expressions cases`;
}

function compareTextCase(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
): string | null {
  const kind = expectRecord.kind;
  const actualText = describeActual(actual);
  if (kind === 'canonical') {
    if (actual.kind !== 'canonical') return `expected canonical AST, got ${actualText}`;
    if (!deepEqual(actual.ast, expectRecord.ast)) {
      return `expected canonical AST ${describeValue(expectRecord.ast)}, got ${actualText}`;
    }
    return null;
  }
  if (kind === 'error') {
    if (actual.kind !== 'error' && actual.kind !== 'denied') {
      return `expected error ${String(expectRecord.code)}, got ${actualText}`;
    }
    if (actual.code !== expectRecord.code) {
      return `expected error ${String(expectRecord.code)}, got ${actualText}`;
    }
    return null;
  }
  return `expect kind '${String(kind)}' is not supported for text-expressions cases`;
}

function actualDiagnostics(actual: ConformanceActual): Diagnostic[] | null {
  switch (actual.kind) {
    case 'valid':
    case 'diagnostics':
    case 'plan':
    case 'style':
    case 'route':
    case 'resolved':
    case 'actions':
    case 'ssr':
    case 'trace':
      return actual.diagnostics;
    default:
      return null;
  }
}

function compareDiagnosticExpect(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
): string | null {
  const actualText = describeActual(actual);
  const diagnostics = actualDiagnostics(actual);
  if (diagnostics === null) {
    return `expected diagnostic ${String(expectRecord.code)}, got ${actualText}`;
  }
  const code = expectRecord.code;
  const matching = diagnostics.filter((diagnostic) => diagnostic.code === code);
  if (matching.length === 0) {
    return `expected diagnostic ${String(code)}, got [${diagnosticCodes(diagnostics)}]`;
  }
  const pattern = expectRecord.pathPattern;
  if (typeof pattern === 'string') {
    const regex = new RegExp(pattern);
    const matchedPath = matching.some(
      (diagnostic) =>
        (diagnostic.path !== undefined && regex.test(diagnostic.path)) ||
        (diagnostic.nodePath !== undefined && regex.test(diagnostic.nodePath)),
    );
    if (!matchedPath) {
      const paths = matching.map((diagnostic) => diagnostic.path ?? diagnostic.nodePath ?? '-');
      return `expected diagnostic ${String(code)} path matching /${pattern}/, got [${paths.join(', ')}]`;
    }
  }
  return null;
}

function compareValidExpect(actual: ConformanceActual): string | null {
  const diagnostics = actualDiagnostics(actual);
  if (diagnostics === null) return `expected valid, got ${describeActual(actual)}`;
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  if (errors.length > 0) {
    return `expected valid, got errors [${diagnosticCodes(errors)}]`;
  }
  return null;
}

function codeList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function sortedUniqueCodes(codes: readonly string[]): string[] {
  return [...new Set(codes)].sort();
}

function comparePlanExpect(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
): string | null {
  if (actual.kind !== 'plan') return `expected plan, got ${describeActual(actual)}`;
  if (!deepEqual(actual.plan, expectRecord.plan)) {
    return `expected plan ${describeValue(expectRecord.plan)}, got ${describeValue(actual.plan)}`;
  }
  const expectedCodes = codeList(expectRecord.diagnostics);
  const actualCodes = actual.rootDiagnostics.map((diagnostic) => diagnostic.code);
  if (!deepEqual(actualCodes, expectedCodes)) {
    return `expected plan diagnostics [${expectedCodes.join(', ')}], got [${actualCodes.join(', ')}]`;
  }
  return null;
}

function compareStyleExpect(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
): string | null {
  if (actual.kind !== 'style') return `expected style, got ${describeActual(actual)}`;
  if (!deepEqual(actual.style, expectRecord.style)) {
    return `expected style ${describeValue(expectRecord.style)}, got ${describeValue(actual.style)}`;
  }
  return null;
}

function compareRouteExpect(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
): string | null {
  if (actual.kind !== 'route') return `expected route, got ${describeActual(actual)}`;
  const route = actual.route;
  if (route === null) {
    return `expected route ${String(expectRecord.name)}, got cancelled (null)`;
  }
  const routeRecord: Record<string, unknown> = { ...route };
  for (const field of ['name', 'path', 'params', 'query', 'matched'] as const) {
    if (!deepEqual(stripUndefined(routeRecord[field]), expectRecord[field])) {
      return `expected route.${field} ${describeValue(expectRecord[field])}, got ${describeValue(routeRecord[field])}`;
    }
  }
  for (const field of [
    'meta',
    'outlet',
    'head',
    'status',
    'guards',
    'keepAlive',
    'transition',
  ] as const) {
    if (!Object.hasOwn(expectRecord, field)) continue;
    if (!deepEqual(stripUndefined(routeRecord[field]), expectRecord[field])) {
      return `expected route.${field} ${describeValue(expectRecord[field])}, got ${describeValue(routeRecord[field])}`;
    }
  }
  if (Object.hasOwn(expectRecord, 'redirect')) {
    const expectedRedirect = isPlainRecord(expectRecord.redirect) ? expectRecord.redirect : {};
    const redirect = routeRecord.redirect;
    if (!isPlainRecord(redirect)) {
      return `expected redirect ${describeValue(expectedRedirect)}, got ${describeValue(redirect)}`;
    }
    if (!deepEqual(redirect.path, expectedRedirect.path)) {
      return `expected redirect.path ${describeValue(expectedRedirect.path)}, got ${describeValue(redirect.path)}`;
    }
    for (const key of ['name', 'replace'] as const) {
      if (!Object.hasOwn(expectedRedirect, key)) continue;
      if (!deepEqual(redirect[key], expectedRedirect[key])) {
        return `expected redirect.${key} ${describeValue(expectedRedirect[key])}, got ${describeValue(redirect[key])}`;
      }
    }
  }
  return null;
}

function compareResolvedExpect(
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
): string | null {
  if (actual.kind !== 'resolved' && actual.kind !== 'valid' && actual.kind !== 'diagnostics') {
    return `expected resolved, got ${describeActual(actual)}`;
  }
  const resolved = actual.kind === 'resolved' ? actual.resolved : [];
  const expectedEntry = isPlainRecord(expectRecord.resolved) ? expectRecord.resolved : {};
  const type = typeof expectedEntry.type === 'string' ? expectedEntry.type : '';
  const version = typeof expectedEntry.version === 'string' ? expectedEntry.version : '';
  const found = resolved.some(
    (entry) => entry.type === type && entry.version === version,
  );
  if (!found) {
    const listing = resolved.map((entry) => `${entry.type}@${entry.version}`).join(', ');
    return `expected resolved ${type}@${version}, got [${listing}]`;
  }
  if (Object.hasOwn(expectRecord, 'diagnostics')) {
    const expectedCodes = sortedUniqueCodes(codeList(expectRecord.diagnostics));
    const actualCodes = sortedUniqueCodes(actual.diagnostics.map((diagnostic) => diagnostic.code));
    if (!deepEqual(actualCodes, expectedCodes)) {
      return `expected diagnostics [${expectedCodes.join(', ')}], got [${actualCodes.join(', ')}]`;
    }
  }
  return null;
}

function compareSuiteCase(
  suiteName: string,
  expectRecord: Record<string, unknown>,
  actual: ConformanceActual,
  legacy: boolean,
): string | null {
  if (suiteName === 'expressions') return compareCase(expectRecord, actual, legacy);
  if (suiteName === 'logic') return compareLogicExpect(expectRecord, actual);
  if (suiteName === 'text-expressions') return compareTextCase(expectRecord, actual);
  const kind = expectRecord.kind;
  if (kind === 'diagnostic') return compareDiagnosticExpect(expectRecord, actual);
  if (kind === 'valid') return compareValidExpect(actual);
  if (kind === 'plan') return comparePlanExpect(expectRecord, actual);
  if (kind === 'style') return compareStyleExpect(expectRecord, actual);
  if (kind === 'route') return compareRouteExpect(expectRecord, actual);
  if (kind === 'resolved') return compareResolvedExpect(expectRecord, actual);
  if (kind === 'actions') return compareActionsExpect(expectRecord, actual);
  if (kind === 'ssr') return compareSsrExpect(expectRecord, actual);
  if (kind === 'trace') return compareTraceExpect(expectRecord, actual);
  return `expect kind '${String(kind)}' is not supported for ${suiteName} cases`;
}

function fatalReport(fatal: string[], clock: string, locale: string): ConformanceReport {
  return {
    ok: false,
    clock,
    locale,
    suites: [],
    failures: [],
    fatal,
    totalCases: 0,
    totalPassed: 0,
    totalFailed: 0,
    totalSkipped: 0,
  };
}

export async function runConformance(
  input: ConformanceInput,
  options: ConformanceOptions = {},
): Promise<ConformanceReport> {
  const clock = options.clock ?? DEFAULT_CONFORMANCE_CLOCK;
  const locale = options.locale ?? DEFAULT_CONFORMANCE_LOCALE;
  const fatal: string[] = [];

  if (!isIsoInstant(clock)) {
    fatal.push('options.clock must be an ISO-8601 instant string with a time and Z/offset');
  }
  if (typeof locale !== 'string' || locale.length === 0) {
    fatal.push('options.locale must be a non-empty string');
  }

  const implemented = new Set<string>();
  const implementedList = options.implementedSuites ?? DEFAULT_IMPLEMENTED_SUITES;
  if (!Array.isArray(implementedList)) {
    fatal.push('options.implementedSuites must be an array of suite names');
  } else {
    for (const suite of implementedList) {
      if (!CONFORMANCE_SUITES.has(suite)) {
        fatal.push(`implementedSuites: unknown suite '${suite}'`);
      } else if (!RUNNER_SUPPORTED_SUITES.has(suite)) {
        fatal.push(`implementedSuites: runner has no executor for suite '${suite}'`);
      } else {
        implemented.add(suite);
      }
    }
  }

  const manifestErrors = validateManifest(input.manifest);
  if (manifestErrors.length > 0) {
    fatal.push(...manifestErrors);
  }
  if (options.validateManifest !== undefined) {
    const schemaErrors = options.validateManifest(input.manifest);
    if (Array.isArray(schemaErrors)) {
      for (const message of schemaErrors) {
        if (typeof message === 'string') fatal.push(`manifest schema: ${message}`);
      }
    }
  }
  if (fatal.length > 0 || !isPlainRecord(input.manifest)) {
    return fatalReport(fatal.length > 0 ? fatal : ['manifest: must be a JSON object'], clock, locale);
  }

  const manifestSuites = readManifestSuites(input.manifest);
  const manifestSuiteNames = new Set<string>(manifestSuites.map((entry) => entry.suite));

  let selectedSuites: string[];
  if (options.suites === undefined) {
    selectedSuites = manifestSuites.map((entry) => entry.suite);
  } else {
    selectedSuites = [];
    const seen = new Set<string>();
    if (options.suites.length === 0) fatal.push('options.suites must not be empty when provided');
    for (const suite of options.suites) {
      if (!CONFORMANCE_SUITES.has(suite)) fatal.push(`suites filter: unknown suite '${suite}'`);
      else if (!manifestSuiteNames.has(suite)) {
        fatal.push(`suites filter: suite '${suite}' is not listed in the manifest`);
      } else if (seen.has(suite)) fatal.push(`suites filter: duplicate suite '${suite}'`);
      else {
        seen.add(suite);
        selectedSuites.push(suite);
      }
    }
  }

  const fixtureObjects = new Map<string, Record<string, unknown>>();
  for (const entry of manifestSuites) {
    for (const rel of entry.fixtures) {
      if (!Object.hasOwn(input.fixtures, rel)) {
        fatal.push(`${rel}: fixture not loaded`);
        continue;
      }
      const fixture = input.fixtures[rel];
      const errors = validateFixtureWrapper(rel, fixture, entry.suite, options.validateFixture);
      if (errors.length > 0) {
        fatal.push(...errors);
        continue;
      }
      if (isPlainRecord(fixture)) fixtureObjects.set(rel, fixture);
    }
  }
  if (fatal.length > 0) return fatalReport(fatal, clock, locale);

  const host: EvaluateHost = {
    now: () => new Date(clock),
    locale,
  };
  const suitesReport: ConformanceSuiteReport[] = [];
  const failures: ConformanceCaseFailure[] = [];
  let totalCases = 0;
  let totalPassed = 0;
  let totalFailed = 0;
  let totalSkipped = 0;

  for (const suiteName of selectedSuites) {
    const entry = manifestSuites.find((item) => item.suite === suiteName);
    if (entry === undefined) continue;
    const status: 'implemented' | 'skipped' = implemented.has(suiteName)
      ? 'implemented'
      : 'skipped';
    const suiteReport: ConformanceSuiteReport = {
      suite: suiteName,
      status,
      fixtures: [...entry.fixtures],
      cases: 0,
      passed: 0,
      failed: 0,
      skippedCases: [],
    };
    for (const rel of entry.fixtures) {
      const fixture = fixtureObjects.get(rel);
      if (fixture === undefined) continue;
      const cases = Array.isArray(fixture.cases) ? fixture.cases : [];
      const legacy = !Object.hasOwn(fixture, 'specVersion');
      for (const caseValue of cases) {
        if (!isPlainRecord(caseValue)) continue;
        const caseId = typeof caseValue.id === 'string' ? caseValue.id : '(unknown)';
        suiteReport.cases += 1;
        totalCases += 1;
        if (status === 'skipped') {
          suiteReport.skippedCases.push({
            fixture: rel,
            caseId,
            reason: `suite '${suiteName}' is not implemented by this runner`,
          });
          totalSkipped += 1;
          continue;
        }
        const actual = await executeCase(suiteName, caseValue, host);
        const expectRecord = isPlainRecord(caseValue.expect) ? caseValue.expect : {};
        const problem = compareSuiteCase(suiteName, expectRecord, actual, legacy);
        if (problem === null) {
          suiteReport.passed += 1;
          totalPassed += 1;
        } else {
          suiteReport.failed += 1;
          totalFailed += 1;
          failures.push({
            fixture: rel,
            suite: suiteName,
            caseId,
            message: problem,
            expected: expectRecord,
            actual,
          });
        }
      }
    }
    suitesReport.push(suiteReport);
  }

  return {
    ok: totalFailed === 0 && fatal.length === 0,
    clock,
    locale,
    suites: suitesReport,
    failures,
    fatal,
    totalCases,
    totalPassed,
    totalFailed,
    totalSkipped,
  };
}
