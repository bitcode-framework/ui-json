import { deepEqual } from '../expressions/ast.ts';
import { isExpressionError, type ExpressionError } from '../expressions/errors.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import { parseExpressionText } from '../expressions/text.ts';
import type {
  EvaluateHost,
  Expression,
  ExpressionScope,
  PermissionSnapshot,
} from '../expressions/types.ts';
import { validateExpression } from '../expressions/validate.ts';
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
export const DEFAULT_IMPLEMENTED_SUITES: readonly string[] = ['expressions', 'text-expressions'];

const RUNNER_SUPPORTED_SUITES: ReadonlySet<string> = new Set([
  'expressions',
  'text-expressions',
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
  | { kind: 'exception'; message: string };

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
      const message = error instanceof Error ? error.message : String(error);
      return { kind: 'exception', message };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: 'exception', message };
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
    const message = error instanceof Error ? error.message : String(error);
    return { kind: 'exception', message };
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

export function runConformance(
  input: ConformanceInput,
  options: ConformanceOptions = {},
): ConformanceReport {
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
        const actual =
          suiteName === 'text-expressions'
            ? executeTextExpressionCase(caseValue)
            : executeExpressionCase(caseValue, host);
        const expectRecord = isPlainRecord(caseValue.expect) ? caseValue.expect : {};
        const problem =
          suiteName === 'text-expressions'
            ? compareTextCase(expectRecord, actual)
            : compareCase(expectRecord, actual, legacy);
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
