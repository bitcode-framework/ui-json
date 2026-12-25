export const SUITE_NAMES = [
  'expressions',
  'logic',
  'document',
  'render-plan',
  'profiles',
  'actions',
  'ssr',
  'text-expressions',
] as const;

export type ConformanceSuiteName = (typeof SUITE_NAMES)[number];

export const CONFORMANCE_SUITES: ReadonlySet<string> = new Set<string>(SUITE_NAMES);

const CATEGORIES: ReadonlySet<string> = new Set([
  'comparison',
  'path',
  'null',
  'aggregation',
  'string-list',
  'date',
  'function',
  'error',
  'permission',
]);

const PROFILE_IDS: ReadonlySet<string> = new Set(['web', 'web-ssr', 'flutter', 'react-native']);

const FIXTURE_PATH_RE = /^[a-z0-9][a-z0-9/_.-]*\.json$/;
const CASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const FIXTURE_NAME_RE = /^[a-z][a-zA-Z0-9_-]*$/;
const CODE_RE = /^[A-Z][A-Z0-9_]+$/;

const FORBIDDEN_EXPORTS: ReadonlySet<string> = new Set([
  'eval',
  'Function',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'require',
  'process',
  'globalThis',
  'window',
  'document',
  'fetch',
  'constructor',
  '__proto__',
  'prototype',
  'reflect',
]);

const EXPECT_KINDS: ReadonlySet<string> = new Set([
  'value',
  'error',
  'denied',
  'valid',
  'diagnostic',
  'plan',
  'canonical',
  'ssr',
]);

const SUITE_EXPECT_KINDS: Readonly<Record<string, ReadonlySet<string>>> = {
  expressions: new Set(['value', 'error', 'denied']),
  logic: new Set(['value', 'error', 'denied']),
  document: new Set(['valid', 'diagnostic']),
  'render-plan': new Set(['plan', 'diagnostic']),
  profiles: new Set(['valid', 'diagnostic']),
  ssr: new Set(['ssr', 'diagnostic']),
  'text-expressions': new Set(['canonical', 'error']),
};

const DENIED_REASONS: ReadonlySet<string> = new Set([
  'unauthorized-field',
  'unauthorized-service',
]);

export const LEGACY_IGNORE_SENTINEL = '__IGNORE__';
export const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const ISO_INSTANT_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/;

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  const lengths = [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return lengths[month - 1] ?? 0;
}

export function isIsoInstant(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = ISO_INSTANT_RE.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  const zone = match[8];
  if (zone !== undefined && zone !== 'Z') {
    const digits = zone.slice(1).replace(':', '');
    const offsetHours = Number(digits.slice(0, 2));
    const offsetMinutes = Number(digits.slice(2, 4));
    if (offsetHours > 23 || offsetMinutes > 59) return false;
  }
  return Number.isFinite(Date.parse(value));
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.hasOwn(record, key);
}

function checkClosed(
  record: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
  errors: string[],
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) errors.push(`${label}: unknown field '${key}'`);
  }
}

function isJsonValue(value: unknown, seen: Set<object> = new Set<object>()): boolean {
  if (value === null) return true;
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    if (seen.has(value)) return false;
    seen.add(value);
    const ok = value.every((item) => isJsonValue(item, seen));
    seen.delete(value);
    return ok;
  }
  if (isPlainRecord(value)) {
    if (seen.has(value)) return false;
    seen.add(value);
    const ok = Object.values(value).every((item) => isJsonValue(item, seen));
    seen.delete(value);
    return ok;
  }
  return false;
}

function validateRegex(pattern: unknown, label: string, errors: string[]): void {
  if (typeof pattern !== 'string' || pattern.length === 0) {
    errors.push(`${label}: pathPattern must be a non-empty string`);
    return;
  }
  try {
    new RegExp(pattern);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`${label}: pathPattern is not a valid regex: ${message}`);
  }
}

export function validateManifest(manifest: unknown): string[] {
  const errors: string[] = [];
  if (!isPlainRecord(manifest)) {
    return ['manifest: must be a JSON object'];
  }
  checkClosed(manifest, ['specVersion', 'name', 'description', 'suites'], 'manifest', errors);
  if (manifest.specVersion !== 'v1') {
    errors.push("manifest: specVersion must be 'v1'");
  }
  if (typeof manifest.name !== 'string' || !IDENTIFIER_RE.test(manifest.name)) {
    errors.push('manifest: name must match ^[a-zA-Z_][a-zA-Z0-9_]*$');
  }
  if (hasOwn(manifest, 'description') && typeof manifest.description !== 'string') {
    errors.push('manifest: description must be a string');
  }
  if (!Array.isArray(manifest.suites) || manifest.suites.length === 0) {
    errors.push('manifest: suites must be a non-empty array');
    return errors;
  }
  const seenSuites = new Set<string>();
  for (let i = 0; i < manifest.suites.length; i += 1) {
    const entry: unknown = manifest.suites[i];
    const label = `manifest.suites[${i}]`;
    if (!isPlainRecord(entry)) {
      errors.push(`${label}: must be an object`);
      continue;
    }
    checkClosed(entry, ['suite', 'fixtures'], label, errors);
    if (typeof entry.suite !== 'string' || !CONFORMANCE_SUITES.has(entry.suite)) {
      errors.push(`${label}: unknown suite '${String(entry.suite)}'`);
    } else if (seenSuites.has(entry.suite)) {
      errors.push(`${label}: duplicate suite '${entry.suite}'`);
    } else {
      seenSuites.add(entry.suite);
    }
    if (!Array.isArray(entry.fixtures) || entry.fixtures.length === 0) {
      errors.push(`${label}: fixtures must be a non-empty array`);
      continue;
    }
    const seenFixtures = new Set<string>();
    for (let j = 0; j < entry.fixtures.length; j += 1) {
      const fixturePath: unknown = entry.fixtures[j];
      const fixtureLabel = `${label}.fixtures[${j}]`;
      if (typeof fixturePath !== 'string' || !FIXTURE_PATH_RE.test(fixturePath)) {
        errors.push(`${fixtureLabel}: fixture path must match ^[a-z0-9][a-z0-9/_.-]*\\.json$`);
      } else if (seenFixtures.has(fixturePath)) {
        errors.push(`${fixtureLabel}: duplicate fixture '${fixturePath}'`);
      } else {
        seenFixtures.add(fixturePath);
      }
    }
  }
  return errors;
}

export function validateFixtureWrapper(
  relPath: string,
  fixture: unknown,
  manifestSuite: string,
  ajvValidator?: (relPath: string, fixture: unknown) => readonly string[] | null | undefined,
): string[] {
  const errors: string[] = [];
  const label = relPath;
  const hookErrors = ajvValidator?.(relPath, fixture);
  if (hookErrors !== undefined && hookErrors !== null) {
    for (const message of hookErrors) errors.push(`${label}: schema: ${message}`);
  }
  if (!isPlainRecord(fixture)) {
    errors.push(`${label}: fixture must be a JSON object`);
    return errors;
  }
  checkClosed(
    fixture,
    ['specVersion', 'name', 'description', 'suite', 'category', 'cases'],
    label,
    errors,
  );
  const hasSpecVersion = hasOwn(fixture, 'specVersion');
  if (hasSpecVersion && fixture.specVersion !== 'v1') {
    errors.push(`${label}: specVersion must be 'v1' when present`);
  }
  if (typeof fixture.name !== 'string' || !FIXTURE_NAME_RE.test(fixture.name)) {
    errors.push(`${label}: name must match ^[a-z][a-zA-Z0-9_-]*$`);
  }
  if (hasOwn(fixture, 'description') && typeof fixture.description !== 'string') {
    errors.push(`${label}: description must be a string`);
  }
  const hasSuite = hasOwn(fixture, 'suite');
  if (hasSpecVersion && !hasSuite) {
    errors.push(`${label}: specVersion requires suite`);
  }
  let effectiveSuite = manifestSuite;
  if (hasSuite) {
    if (typeof fixture.suite !== 'string' || !CONFORMANCE_SUITES.has(fixture.suite)) {
      errors.push(`${label}: unknown suite '${String(fixture.suite)}'`);
      effectiveSuite = manifestSuite;
    } else {
      effectiveSuite = fixture.suite;
      if (fixture.suite !== manifestSuite) {
        errors.push(
          `${label}: fixture suite '${fixture.suite}' does not match manifest suite '${manifestSuite}'`,
        );
      }
    }
  } else if (manifestSuite !== 'expressions') {
    errors.push(
      `${label}: fixture omits suite (implicitly 'expressions') but manifest suite is '${manifestSuite}'`,
    );
  }
  if (hasOwn(fixture, 'category')) {
    if (typeof fixture.category !== 'string' || !CATEGORIES.has(fixture.category)) {
      errors.push(`${label}: unknown category '${String(fixture.category)}'`);
    }
  }
  if (!Array.isArray(fixture.cases) || fixture.cases.length === 0) {
    errors.push(`${label}: cases must be a non-empty array`);
    return errors;
  }
  const legacy = !hasSpecVersion;
  const seenIds = new Set<string>();
  for (let i = 0; i < fixture.cases.length; i += 1) {
    const caseValue: unknown = fixture.cases[i];
    const caseLabel = `${label}: cases[${i}]`;
    if (!isPlainRecord(caseValue)) {
      errors.push(`${caseLabel}: must be an object`);
      continue;
    }
    const id = caseValue.id;
    if (typeof id !== 'string' || !CASE_ID_RE.test(id)) {
      errors.push(`${caseLabel}: id must match ^[A-Za-z0-9][A-Za-z0-9_-]*$`);
    } else if (seenIds.has(id)) {
      errors.push(`${caseLabel}: duplicate case id '${id}'`);
    } else {
      seenIds.add(id);
    }
    const caseName = typeof id === 'string' ? `${label} [${id}]` : caseLabel;
    validateCaseForSuite(caseValue, effectiveSuite, caseName, legacy, errors);
  }
  return errors;
}

function validateCommonCaseFields(
  caseValue: Record<string, unknown>,
  label: string,
  errors: string[],
): void {
  if (hasOwn(caseValue, 'description') && typeof caseValue.description !== 'string') {
    errors.push(`${label}: description must be a string`);
  }
  if (hasOwn(caseValue, 'notes') && typeof caseValue.notes !== 'string') {
    errors.push(`${label}: notes must be a string`);
  }
  if (!hasOwn(caseValue, 'expect')) {
    errors.push(`${label}: missing expect`);
  } else {
    validateExpect(caseValue.expect, `${label}.expect`, errors);
  }
}

function validateCaseForSuite(
  caseValue: Record<string, unknown>,
  suite: string,
  label: string,
  legacy: boolean,
  errors: string[],
): void {
  switch (suite) {
    case 'expressions':
      validateExpressionCase(caseValue, label, legacy, errors);
      break;
    case 'logic':
      validateLogicCase(caseValue, label, errors);
      break;
    case 'document':
      validateDocumentCase(caseValue, label, errors);
      break;
    case 'render-plan':
      validateRenderPlanCase(caseValue, label, errors);
      break;
    case 'profiles':
      validateProfileCase(caseValue, label, errors);
      break;
    case 'ssr':
      validateSsrCase(caseValue, label, errors);
      break;
    case 'text-expressions':
      validateTextExpressionCase(caseValue, label, errors);
      break;
    default:
      validateReservedSuiteCase(caseValue, label, errors);
      break;
  }
  validateSuiteExpectKind(caseValue, suite, label, errors);
}

function validateSuiteExpectKind(
  caseValue: Record<string, unknown>,
  suite: string,
  label: string,
  errors: string[],
): void {
  const allowed = SUITE_EXPECT_KINDS[suite];
  if (allowed === undefined) return;
  const expectValue = caseValue.expect;
  if (!isPlainRecord(expectValue)) return;
  const kind = expectValue.kind;
  if (typeof kind !== 'string' || !EXPECT_KINDS.has(kind)) return;
  if (!allowed.has(kind)) {
    errors.push(
      `${label}.expect: kind '${kind}' is not allowed for suite '${suite}' (allowed: ${[...allowed].join(', ')})`,
    );
  }
}

function validateExpressionCase(
  caseValue: Record<string, unknown>,
  label: string,
  legacy: boolean,
  errors: string[],
): void {
  checkClosed(
    caseValue,
    ['id', 'description', 'notes', 'expr', 'scope', 'permissions', 'expect'],
    label,
    errors,
  );
  if (!isPlainRecord(caseValue.expr) || Object.keys(caseValue.expr).length === 0) {
    errors.push(`${label}: expr must be a non-empty object`);
  }
  if (!hasOwn(caseValue, 'scope')) {
    errors.push(`${label}: missing scope`);
  } else {
    validateScope(caseValue.scope, `${label}.scope`, errors);
  }
  if (hasOwn(caseValue, 'permissions')) {
    validatePermissionSnapshot(caseValue.permissions, `${label}.permissions`, errors);
  }
  validateCommonCaseFields(caseValue, label, errors);
  const expectValue = caseValue.expect;
  if (
    isPlainRecord(expectValue) &&
    expectValue.kind === 'value' &&
    expectValue.value === LEGACY_IGNORE_SENTINEL &&
    !legacy
  ) {
    errors.push(
      `${label}: '${LEGACY_IGNORE_SENTINEL}' is a legacy-only sentinel and is forbidden in v1 fixtures`,
    );
  }
}

function validateLogicCase(
  caseValue: Record<string, unknown>,
  label: string,
  errors: string[],
): void {
  checkClosed(
    caseValue,
    ['id', 'description', 'notes', 'target', 'modules', 'export', 'args', 'scope', 'expect'],
    label,
    errors,
  );
  if (typeof caseValue.target !== 'string' || !FIXTURE_PATH_RE.test(caseValue.target)) {
    errors.push(`${label}: target must be a fixture path`);
  }
  if (!isPlainRecord(caseValue.modules) || Object.keys(caseValue.modules).length === 0) {
    errors.push(`${label}: modules must be a non-empty object`);
  } else {
    for (const [key, value] of Object.entries(caseValue.modules)) {
      if (!isPlainRecord(value)) errors.push(`${label}: modules['${key}'] must be an object`);
    }
  }
  if (
    typeof caseValue.export !== 'string' ||
    !IDENTIFIER_RE.test(caseValue.export) ||
    FORBIDDEN_EXPORTS.has(caseValue.export)
  ) {
    errors.push(`${label}: export must be a safe identifier`);
  }
  if (hasOwn(caseValue, 'args')) {
    if (!Array.isArray(caseValue.args) || !isJsonValue(caseValue.args)) {
      errors.push(`${label}: args must be an array of JSON values`);
    }
  }
  if (hasOwn(caseValue, 'scope')) validateScope(caseValue.scope, `${label}.scope`, errors);
  validateCommonCaseFields(caseValue, label, errors);
}

function validateDocumentCase(
  caseValue: Record<string, unknown>,
  label: string,
  errors: string[],
): void {
  checkClosed(caseValue, ['id', 'description', 'notes', 'document', 'manifest', 'expect'], label, errors);
  if (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0) {
    errors.push(`${label}: document must be a non-empty object`);
  }
  if (hasOwn(caseValue, 'manifest') && (!isPlainRecord(caseValue.manifest) || Object.keys(caseValue.manifest).length === 0)) {
    errors.push(`${label}: manifest must be a non-empty object`);
  }
  validateCommonCaseFields(caseValue, label, errors);
}

function validateRenderPlanCase(
  caseValue: Record<string, unknown>,
  label: string,
  errors: string[],
): void {
  checkClosed(
    caseValue,
    ['id', 'description', 'notes', 'document', 'profile', 'scope', 'expect'],
    label,
    errors,
  );
  if (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0) {
    errors.push(`${label}: document must be a non-empty object`);
  }
  if (typeof caseValue.profile !== 'string' || !PROFILE_IDS.has(caseValue.profile)) {
    errors.push(`${label}: profile must be one of web, web-ssr, flutter, react-native`);
  }
  if (hasOwn(caseValue, 'scope')) validateScope(caseValue.scope, `${label}.scope`, errors);
  validateCommonCaseFields(caseValue, label, errors);
}

function validateProfileCase(
  caseValue: Record<string, unknown>,
  label: string,
  errors: string[],
): void {
  checkClosed(
    caseValue,
    ['id', 'description', 'notes', 'manifest', 'document', 'expect'],
    label,
    errors,
  );
  if (!isPlainRecord(caseValue.manifest) || Object.keys(caseValue.manifest).length === 0) {
    errors.push(`${label}: manifest must be a non-empty object`);
  }
  if (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0) {
    errors.push(`${label}: document must be a non-empty object`);
  }
  validateCommonCaseFields(caseValue, label, errors);
}

function validateSsrCase(
  caseValue: Record<string, unknown>,
  label: string,
  errors: string[],
): void {
  checkClosed(
    caseValue,
    ['id', 'description', 'notes', 'document', 'manifest', 'scope', 'expect'],
    label,
    errors,
  );
  if (!isPlainRecord(caseValue.document) || Object.keys(caseValue.document).length === 0) {
    errors.push(`${label}: document must be a non-empty object`);
  }
  if (!isPlainRecord(caseValue.manifest) || Object.keys(caseValue.manifest).length === 0) {
    errors.push(`${label}: manifest must be a non-empty object`);
  }
  if (!hasOwn(caseValue, 'scope')) {
    errors.push(`${label}: missing scope`);
  } else {
    validateScope(caseValue.scope, `${label}.scope`, errors);
  }
  validateCommonCaseFields(caseValue, label, errors);
}

function validateTextExpressionCase(
  caseValue: Record<string, unknown>,
  label: string,
  errors: string[],
): void {
  checkClosed(caseValue, ['id', 'description', 'notes', 'text', 'expect'], label, errors);
  if (typeof caseValue.text !== 'string' || caseValue.text.length === 0) {
    errors.push(`${label}: text must be a non-empty string`);
  } else if (caseValue.text.length > 4096) {
    errors.push(`${label}: text must be at most 4096 characters`);
  }
  validateCommonCaseFields(caseValue, label, errors);
}

function validateReservedSuiteCase(
  caseValue: Record<string, unknown>,
  label: string,
  errors: string[],
): void {
  const forms: Array<(value: Record<string, unknown>, name: string, list: string[]) => void> = [
    (value, name, list) => validateExpressionCase(value, name, true, list),
    validateLogicCase,
    validateDocumentCase,
    validateRenderPlanCase,
    validateProfileCase,
    validateSsrCase,
    validateTextExpressionCase,
  ];
  for (const form of forms) {
    const probe: string[] = [];
    form(caseValue, label, probe);
    if (probe.length === 0) return;
  }
  errors.push(`${label}: case does not match any defined case form`);
}

function validateScope(scope: unknown, label: string, errors: string[]): void {
  if (!isPlainRecord(scope)) {
    errors.push(`${label}: must be an object`);
    return;
  }
  checkClosed(scope, ['values', 'meta', 'data', 'services', 'args', 'permissions'], label, errors);
  for (const key of ['values', 'meta', 'data', 'services', 'args']) {
    if (hasOwn(scope, key) && !isPlainRecord(scope[key])) {
      errors.push(`${label}.${key}: must be an object`);
    }
  }
  if (hasOwn(scope, 'permissions')) {
    validatePermissionSnapshot(scope.permissions, `${label}.permissions`, errors);
  }
}

const PERMISSION_SNAPSHOT_FIELDS = [
  'allowedValueFields',
  'allowedDataKeys',
  'allowedServices',
  'facts',
  'superuser',
] as const;

function validatePermissionSnapshot(value: unknown, label: string, errors: string[]): void {
  if (!isPlainRecord(value)) {
    errors.push(`${label}: permissions must be a JSON object (permission snapshot)`);
    return;
  }
  checkClosed(value, PERMISSION_SNAPSHOT_FIELDS, label, errors);
  for (const key of ['allowedValueFields', 'allowedDataKeys', 'allowedServices'] as const) {
    if (!hasOwn(value, key)) continue;
    const raw = value[key];
    if (!Array.isArray(raw) || !raw.every((item) => typeof item === 'string')) {
      errors.push(`${label}.${key}: must be an array of strings`);
    }
  }
  if (hasOwn(value, 'facts')) {
    const facts = value.facts;
    if (!isPlainRecord(facts)) {
      errors.push(`${label}.facts: must be an object of booleans`);
    } else {
      for (const [name, fact] of Object.entries(facts)) {
        if (typeof fact !== 'boolean') {
          errors.push(`${label}.facts.${name}: must be a boolean`);
        }
      }
    }
  }
  if (hasOwn(value, 'superuser') && typeof value.superuser !== 'boolean') {
    errors.push(`${label}.superuser: must be a boolean`);
  }
}

function validateExpect(expect: unknown, label: string, errors: string[]): void {
  if (!isPlainRecord(expect)) {
    errors.push(`${label}: must be an object`);
    return;
  }
  if (typeof expect.kind !== 'string' || !EXPECT_KINDS.has(expect.kind)) {
    errors.push(`${label}: unknown expect kind '${String(expect.kind)}'`);
    return;
  }
  switch (expect.kind) {
    case 'value':
      checkClosed(expect, ['kind', 'value'], label, errors);
      if (!hasOwn(expect, 'value')) errors.push(`${label}: missing value`);
      else if (!isJsonValue(expect.value)) errors.push(`${label}: value must be a JSON value`);
      return;
    case 'error':
      checkClosed(expect, ['kind', 'code', 'pathPattern'], label, errors);
      if (typeof expect.code !== 'string' || !CODE_RE.test(expect.code)) {
        errors.push(`${label}: error code must match ^[A-Z][A-Z0-9_]+$`);
      }
      if (hasOwn(expect, 'pathPattern')) validateRegex(expect.pathPattern, label, errors);
      return;
    case 'denied':
      checkClosed(expect, ['kind', 'reason'], label, errors);
      if (typeof expect.reason !== 'string' || !DENIED_REASONS.has(expect.reason)) {
        errors.push(`${label}: denied reason must be unauthorized-field or unauthorized-service`);
      }
      return;
    case 'valid':
      checkClosed(expect, ['kind'], label, errors);
      return;
    case 'diagnostic':
      checkClosed(expect, ['kind', 'code', 'pathPattern'], label, errors);
      if (typeof expect.code !== 'string' || !CODE_RE.test(expect.code)) {
        errors.push(`${label}: diagnostic code must match ^[A-Z][A-Z0-9_]+$`);
      }
      if (hasOwn(expect, 'pathPattern')) validateRegex(expect.pathPattern, label, errors);
      return;
    case 'plan':
      checkClosed(expect, ['kind', 'plan'], label, errors);
      if (!hasOwn(expect, 'plan')) errors.push(`${label}: missing plan`);
      else if (!isJsonValue(expect.plan)) errors.push(`${label}: plan must be a JSON value`);
      return;
    case 'canonical':
      checkClosed(expect, ['kind', 'ast'], label, errors);
      if (!hasOwn(expect, 'ast')) errors.push(`${label}: missing ast`);
      else if (!isPlainRecord(expect.ast) || Object.keys(expect.ast).length === 0) {
        errors.push(`${label}: ast must be a non-empty expression object`);
      }
      return;
    case 'ssr':
      checkClosed(expect, ['kind', 'html', 'plan'], label, errors);
      if (typeof expect.html !== 'string' || expect.html.length === 0) {
        errors.push(`${label}: html must be a non-empty string`);
      }
      if (hasOwn(expect, 'plan') && !isJsonValue(expect.plan)) {
        errors.push(`${label}: plan must be a JSON value`);
      }
      return;
  }
}
