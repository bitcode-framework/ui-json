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

export const DEFAULT_CONFORMANCE_CLOCK = '2026-01-01T00:00:00.000Z';
export const DEFAULT_CONFORMANCE_LOCALE = 'en';
export const DEFAULT_IMPLEMENTED_SUITES: readonly string[] = [
  'expressions',
  'text-expressions',
  'document',
  'render-plan',
  'profiles',
  'styles',
  'router',
  'components',
];

const RUNNER_SUPPORTED_SUITES: ReadonlySet<string> = new Set([
  'expressions',
  'text-expressions',
  'document',
  'render-plan',
  'profiles',
  'styles',
  'router',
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
  | { kind: 'resolved'; resolved: Array<{ type: string; version: string }>; diagnostics: Diagnostic[] };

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
  if (suiteName === 'text-expressions') return compareTextCase(expectRecord, actual);
  const kind = expectRecord.kind;
  if (kind === 'diagnostic') return compareDiagnosticExpect(expectRecord, actual);
  if (kind === 'valid') return compareValidExpect(actual);
  if (kind === 'plan') return comparePlanExpect(expectRecord, actual);
  if (kind === 'style') return compareStyleExpect(expectRecord, actual);
  if (kind === 'route') return compareRouteExpect(expectRecord, actual);
  if (kind === 'resolved') return compareResolvedExpect(expectRecord, actual);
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
