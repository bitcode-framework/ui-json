import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runConformance } from '../src/conformance/index.ts';
import { call, lit, op, pathNode } from './helpers/expr.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));

function loadRealFixtures() {
  const manifest = readJson('conformance/manifest.json');
  const fixtures = {};
  for (const suite of manifest.suites) {
    for (const rel of suite.fixtures) {
      fixtures[rel] = readJson(path.join('conformance', rel));
    }
  }
  return { manifest, fixtures };
}

const probeManifest = (fixtures = ['expressions/probe.json']) => ({
  specVersion: 'v1',
  name: 'probe',
  suites: [{ suite: 'expressions', fixtures }],
});

const probeCase = (overrides = {}) => ({
  id: 'probe-1',
  expr: lit(1),
  scope: {},
  expect: { kind: 'value', value: 1 },
  ...overrides,
});

const probeFixture = (cases, overrides = {}) => ({
  name: 'probe',
  cases,
  ...overrides,
});

const runProbe = (cases, options = {}, fixtureOverrides = {}) =>
  runConformance(
    {
      manifest: probeManifest(),
      fixtures: { 'expressions/probe.json': probeFixture(cases, fixtureOverrides) },
    },
    options,
  );

test('runner passes the real manifest: 12 implemented suites (857 cases) and 1 explicitly skipped suite (7 cases)', async () => {
  const { manifest, fixtures } = loadRealFixtures();
  const report = await runConformance({ manifest, fixtures });

  assert.equal(report.ok, true, JSON.stringify({ fatal: report.fatal, failures: report.failures }));
  assert.deepEqual(report.fatal, []);
  assert.deepEqual(report.failures, []);
  assert.equal(report.clock, '2026-01-01T00:00:00.000Z');
  assert.equal(report.locale, 'en');
  assert.equal(report.suites.length, 13);
  assert.deepEqual(
    report.suites.map((suite) => suite.suite),
    [
      'expressions',
      'logic',
      'document',
      'render-plan',
      'profiles',
      'actions',
      'ssr',
      'text-expressions',
      'router',
      'styles',
      'data-sources',
      'components',
      'codec',
    ],
  );

  const expressions = report.suites[0];
  assert.equal(expressions.status, 'implemented');
  assert.equal(expressions.fixtures.length, 13);
  assert.equal(expressions.cases, 214);
  assert.equal(expressions.passed, 214);
  assert.equal(expressions.failed, 0);
  assert.deepEqual(expressions.skippedCases, []);

  const textExpressions = report.suites.find((suite) => suite.suite === 'text-expressions');
  assert.ok(textExpressions, 'text-expressions suite report');
  assert.equal(textExpressions.status, 'implemented');
  assert.deepEqual(textExpressions.fixtures, [
    'text-expressions/sample.json',
    'text-expressions/grammar.json',
    'text-expressions/sugar.json',
    'text-expressions/lambdas.json',
    'text-expressions/errors.json',
    'text-expressions/operators.json',
    'text-expressions/limits.json',
  ]);
  assert.equal(textExpressions.cases, 133);
  assert.equal(textExpressions.passed, 133);
  assert.equal(textExpressions.failed, 0);
  assert.deepEqual(textExpressions.skippedCases, []);

  const implemented = [
    [
      'document',
      ['document/sample.json', 'document/valid.json', 'document/diagnostics.json', 'document/raw-html.json'],
      46,
    ],
    [
      'render-plan',
      ['render-plan/sample.json', 'render-plan/control-flow.json', 'render-plan/elements.json'],
      43,
    ],
    ['profiles', ['profiles/sample.json', 'profiles/valid.json', 'profiles/rejections.json'], 36],
    ['router', ['router/sample.json', 'router/matching.json', 'router/guards-redirects.json', 'router/validation.json'], 90],
    ['styles', ['styles/sample.json', 'styles/catalog.json', 'styles/diagnostics.json'], 65],
    ['logic', ['logic/sample.json'], 37],
    ['actions', ['actions/sample.json'], 18],
    ['ssr', ['ssr/sample.json'], 21],
    ['data-sources', ['data-sources/sample.json'], 11],
    [
      'components',
      [
        'components/sample.json',
        'components/manifests.json',
        'components/registry.json',
        'components/composite-contract.json',
      ],
      143,
    ],
  ];
  for (const [suiteName, fixtures, cases] of implemented) {
    const suite = report.suites.find((item) => item.suite === suiteName);
    assert.ok(suite, `${suiteName} suite report`);
    assert.equal(suite.status, 'implemented');
    assert.deepEqual(suite.fixtures, fixtures);
    assert.equal(suite.cases, cases);
    assert.equal(suite.passed, cases);
    assert.equal(suite.failed, 0);
    assert.deepEqual(suite.skippedCases, []);
  }

  const skipped = [
    ['codec', 'codec/sample.json', 7],
  ];
  for (const [suiteName, fixture, cases] of skipped) {
    const suite = report.suites.find((item) => item.suite === suiteName);
    assert.ok(suite, `${suiteName} suite report`);
    assert.equal(suite.status, 'skipped');
    assert.deepEqual(suite.fixtures, [fixture]);
    assert.equal(suite.cases, cases);
    assert.equal(suite.passed, 0);
    assert.equal(suite.failed, 0);
    assert.equal(suite.skippedCases.length, cases);
    assert.equal(suite.skippedCases[0].fixture, fixture);
    assert.equal(typeof suite.skippedCases[0].reason, 'string');
    assert.match(suite.skippedCases[0].reason, /not implemented/);
  }

  assert.equal(report.totalCases, 864);
  assert.equal(report.totalPassed, 857);
  assert.equal(report.totalFailed, 0);
  assert.equal(report.totalSkipped, 7);
});

test('suite filter and implemented suite selection behave explicitly', async () => {
  const { manifest, fixtures } = loadRealFixtures();

  const onlyProfiles = await runConformance({ manifest, fixtures }, { suites: ['profiles'] });
  assert.equal(onlyProfiles.ok, true);
  assert.deepEqual(onlyProfiles.suites.map((suite) => suite.suite), ['profiles']);
  assert.equal(onlyProfiles.totalPassed, 36);
  assert.equal(onlyProfiles.totalSkipped, 0);

  const onlyExpressions = await runConformance({ manifest, fixtures }, { suites: ['expressions'] });
  assert.equal(onlyExpressions.ok, true);
  assert.deepEqual(onlyExpressions.suites.map((suite) => suite.suite), ['expressions']);
  assert.equal(onlyExpressions.totalPassed, 214);

  const onlyText = await runConformance({ manifest, fixtures }, { suites: ['text-expressions'] });
  assert.equal(onlyText.ok, true);
  assert.deepEqual(onlyText.suites.map((suite) => suite.suite), ['text-expressions']);
  assert.equal(onlyText.totalPassed, 133);
  assert.equal(onlyText.totalSkipped, 0);

  const textOnlyImplemented = await runConformance(
    { manifest, fixtures },
    { implementedSuites: ['text-expressions'] },
  );
  assert.equal(textOnlyImplemented.ok, true);
  assert.equal(textOnlyImplemented.totalPassed, 133);
  assert.equal(textOnlyImplemented.totalSkipped, 731);
  assert.equal(
    textOnlyImplemented.suites.find((suite) => suite.suite === 'expressions')?.status,
    'skipped',
  );

  const unsupported = await runConformance({ manifest, fixtures }, { implementedSuites: ['codec'] });
  assert.equal(unsupported.ok, false);
  assert.ok(unsupported.fatal.some((message) => /no executor for suite 'codec'/.test(message)));

  const unknownImplemented = await runConformance({ manifest, fixtures }, { implementedSuites: ['bogus'] });
  assert.equal(unknownImplemented.ok, false);
  assert.ok(unknownImplemented.fatal.some((message) => /unknown suite 'bogus'/.test(message)));

  const nothingImplemented = await runConformance({ manifest, fixtures }, { implementedSuites: [] });
  assert.equal(nothingImplemented.ok, true);
  assert.equal(nothingImplemented.totalPassed, 0);
  assert.equal(nothingImplemented.totalSkipped, 864);
  assert.ok(nothingImplemented.suites.every((suite) => suite.status === 'skipped'));

  const unknownFilter = await runConformance({ manifest, fixtures }, { suites: ['bogus'] });
  assert.equal(unknownFilter.ok, false);
  assert.ok(unknownFilter.fatal.some((message) => /suites filter: unknown suite 'bogus'/.test(message)));

  const duplicateFilter = await runConformance({ manifest, fixtures }, { suites: ['expressions', 'expressions'] });
  assert.equal(duplicateFilter.ok, false);
  assert.ok(duplicateFilter.fatal.some((message) => /duplicate suite 'expressions'/.test(message)));

  const emptyFilter = await runConformance({ manifest, fixtures }, { suites: [] });
  assert.equal(emptyFilter.ok, false);
  assert.ok(emptyFilter.fatal.some((message) => /must not be empty/.test(message)));
});

test('manifest fatal validation stops execution before any case runs', async () => {
  const badManifests = [
    [null, /manifest: must be a JSON object/],
    [{}, /specVersion must be 'v1'/],
    [{ specVersion: 'v2', name: 'x', suites: [{ suite: 'expressions', fixtures: ['expressions/a.json'] }] }, /specVersion must be 'v1'/],
    [{ specVersion: 'v1', name: 'x', suites: [] }, /suites must be a non-empty array/],
    [
      {
        specVersion: 'v1',
        name: 'x',
        suites: [
          { suite: 'expressions', fixtures: ['expressions/a.json'] },
          { suite: 'expressions', fixtures: ['expressions/b.json'] },
        ],
      },
      /duplicate suite 'expressions'/,
    ],
    [
      { specVersion: 'v1', name: 'x', suites: [{ suite: 'bogus', fixtures: ['expressions/a.json'] }] },
      /unknown suite 'bogus'/,
    ],
    [
      { specVersion: 'v1', name: 'x', suites: [{ suite: 'expressions', fixtures: [] }] },
      /fixtures must be a non-empty array/,
    ],
    [
      {
        specVersion: 'v1',
        name: 'x',
        suites: [{ suite: 'expressions', fixtures: ['expressions/a.json', 'expressions/a.json'] }],
      },
      /duplicate fixture 'expressions\/a.json'/,
    ],
    [
      { specVersion: 'v1', name: 'x', suites: [{ suite: 'expressions', fixtures: ['Bad Path.json'] }] },
      /fixture path must match/,
    ],
    [
      { specVersion: 'v1', name: 'x', description: 5, suites: [{ suite: 'expressions', fixtures: ['expressions/a.json'] }] },
      /description must be a string/,
    ],
    [
      { specVersion: 'v1', name: '9bad', suites: [{ suite: 'expressions', fixtures: ['expressions/a.json'] }] },
      /name must match/,
    ],
    [
      { specVersion: 'v1', name: 'x', extra: true, suites: [{ suite: 'expressions', fixtures: ['expressions/a.json'] }] },
      /unknown field 'extra'/,
    ],
  ];
  for (const [manifest, pattern] of badManifests) {
    const report = await runConformance({ manifest, fixtures: {} });
    assert.equal(report.ok, false, JSON.stringify(manifest));
    assert.ok(
      report.fatal.some((message) => pattern.test(message)),
      `${JSON.stringify(report.fatal)} should match ${pattern}`,
    );
    assert.deepEqual(report.suites, []);
    assert.deepEqual(report.failures, []);
    assert.equal(report.totalCases, 0);
  }
});

test('manifest validation hook errors become fatal entries', async () => {
  const report = await runConformance(
    {
      manifest: probeManifest(),
      fixtures: { 'expressions/probe.json': probeFixture([probeCase()]) },
    },
    { validateManifest: () => ['custom manifest problem'] },
  );
  assert.equal(report.ok, false);
  assert.ok(report.fatal.includes('manifest schema: custom manifest problem'));
});

test('fixture loading and wrapper validation failures are fatal before case execution', async () => {
  const manifest = probeManifest();
  const missing = await runConformance({ manifest, fixtures: {} });
  assert.equal(missing.ok, false);
  assert.ok(missing.fatal.includes('expressions/probe.json: fixture not loaded'));

  const badFixtures = [
    [null, /fixture must be a JSON object/],
    [probeFixture([]), /cases must be a non-empty array/],
    [probeFixture([probeCase()], { specVersion: 'v2' }), /specVersion must be 'v1' when present/],
    [probeFixture([probeCase()], { specVersion: 'v1' }), /specVersion requires suite/],
    [probeFixture([probeCase()], { specVersion: 'v1', suite: 'logic' }), /does not match manifest suite/],
    [probeFixture([probeCase()], { suite: 'bogus' }), /unknown suite 'bogus'/],
    [probeFixture([probeCase()], { category: 'bogus' }), /unknown category 'bogus'/],
    [probeFixture([probeCase()], { name: 'Probe' }), /name must match/],
    [probeFixture([probeCase()], { extra: true }), /unknown field 'extra'/],
    [probeFixture([5]), /must be an object/],
    [probeFixture([probeCase({ id: '-bad' })]), /id must match/],
    [probeFixture([probeCase(), probeCase()]), /duplicate case id 'probe-1'/],
    [probeFixture([probeCase({ extra: true })]), /unknown field 'extra'/],
    [probeFixture([probeCase({ expr: {} })]), /expr must be a non-empty object/],
    [probeFixture([{ id: 'probe-1', expr: lit(1), expect: { kind: 'value', value: 1 } }]), /missing scope/],
    [probeFixture([probeCase({ scope: { bogus: {} } })]), /unknown field 'bogus'/],
    [probeFixture([probeCase({ scope: { values: 5 } })]), /values: must be an object/],
    [probeFixture([{ id: 'probe-1', expr: lit(1), scope: {} }]), /missing expect/],
    [probeFixture([probeCase({ expect: { kind: 'bogus' } })]), /unknown expect kind 'bogus'/],
    [probeFixture([probeCase({ expect: { kind: 'error', code: 'bad' } })]), /error code must match/],
    [probeFixture([probeCase({ expect: { kind: 'error', code: 'EXPR_OP_ARITY', pathPattern: '(' } })]), /not a valid regex/],
    [probeFixture([probeCase({ expect: { kind: 'denied', reason: 'nope' } })]), /denied reason must be/],
    [probeFixture([probeCase({ expect: { kind: 'value' } })]), /missing value/],
    [probeFixture([probeCase({ expect: { kind: 'value', value: 1, code: 'X' } })]), /unknown field 'code'/],
  ];
  for (const [fixture, pattern] of badFixtures) {
    const report = await runConformance({
      manifest,
      fixtures: { 'expressions/probe.json': fixture },
    });
    assert.equal(report.ok, false, JSON.stringify(fixture));
    assert.ok(
      report.fatal.some((message) => pattern.test(message)),
      `${JSON.stringify(report.fatal)} should match ${pattern}`,
    );
    assert.deepEqual(report.suites, []);
  }
});

test('fixture schema hook errors are additive fatal entries', async () => {
  const report = await runConformance(
    {
      manifest: probeManifest(),
      fixtures: { 'expressions/probe.json': probeFixture([probeCase()]) },
    },
    { validateFixture: () => ['ajv says no'] },
  );
  assert.equal(report.ok, false);
  assert.ok(report.fatal.includes('expressions/probe.json: schema: ajv says no'));
});

test('case failures report fixture, suite, caseId, expected, actual and a message', async () => {
  const report = await runProbe([probeCase({ expect: { kind: 'value', value: 2 } })]);
  assert.equal(report.ok, false);
  assert.equal(report.totalCases, 1);
  assert.equal(report.totalPassed, 0);
  assert.equal(report.totalFailed, 1);
  assert.equal(report.suites[0].failed, 1);
  assert.deepEqual(report.suites[0].skippedCases, []);
  assert.equal(report.failures.length, 1);
  const failure = report.failures[0];
  assert.equal(failure.fixture, 'expressions/probe.json');
  assert.equal(failure.suite, 'expressions');
  assert.equal(failure.caseId, 'probe-1');
  assert.deepEqual(failure.expected, { kind: 'value', value: 2 });
  assert.deepEqual(failure.actual, { kind: 'value', value: 1 });
  assert.equal(typeof failure.message, 'string');
  assert.match(failure.message, /expected value 2/);
});

test('error expectations compare code and pathPattern against path or nodePath', async () => {
  const wrongOp = op('xor', lit(true), lit(false));
  const passing = await runProbe([
    probeCase({
      expr: wrongOp,
      expect: { kind: 'error', code: 'EXPR_OP_ARITY', pathPattern: '^op$' },
    }),
  ]);
  assert.equal(passing.ok, true, JSON.stringify(passing.failures));

  const pathPassing = await runProbe([
    probeCase({
      expr: pathNode('values.missing'),
      scope: { values: {} },
      expect: { kind: 'error', code: 'EXPR_PATH_MISSING', pathPattern: '^values\\.missing$' },
    }),
  ]);
  assert.equal(pathPassing.ok, true, JSON.stringify(pathPassing.failures));

  const wrongCode = await runProbe([
    probeCase({
      expr: wrongOp,
      expect: { kind: 'error', code: 'EXPR_OP_TYPE' },
    }),
  ]);
  assert.equal(wrongCode.ok, false);
  assert.equal(wrongCode.failures[0].actual.kind, 'error');
  assert.equal(wrongCode.failures[0].actual.code, 'EXPR_OP_ARITY');

  const wrongPattern = await runProbe([
    probeCase({
      expr: wrongOp,
      expect: { kind: 'error', code: 'EXPR_OP_ARITY', pathPattern: '^call$' },
    }),
  ]);
  assert.equal(wrongPattern.ok, false);
  assert.match(wrongPattern.failures[0].message, /path matching/);
});

test('denied expectations and unauthorized errors both match EXPR_PATH_UNAUTHORIZED', async () => {
  const base = {
    expr: pathNode('values.secret'),
    scope: { values: { secret: 5 } },
    permissions: { allowedValueFields: ['name'] },
  };
  const denied = await runProbe([
    probeCase({
      ...base,
      expect: { kind: 'denied', reason: 'unauthorized-field' },
    }),
  ]);
  assert.equal(denied.ok, true, JSON.stringify(denied.failures));

  const asError = await runProbe([
    probeCase({
      ...base,
      expect: { kind: 'error', code: 'EXPR_PATH_UNAUTHORIZED' },
    }),
  ]);
  assert.equal(asError.ok, true, JSON.stringify(asError.failures));

  const service = await runProbe([
    probeCase({
      expr: pathNode('services.secret'),
      scope: { services: { secret: 'x' } },
      permissions: { allowedServices: ['currency'] },
      expect: { kind: 'denied', reason: 'unauthorized-service' },
    }),
  ]);
  assert.equal(service.ok, true, JSON.stringify(service.failures));

  const wrongReason = await runProbe([
    probeCase({
      ...base,
      expect: { kind: 'denied', reason: 'unauthorized-service' },
    }),
  ]);
  assert.equal(wrongReason.ok, false);
  assert.equal(wrongReason.failures[0].actual.kind, 'denied');
  assert.equal(wrongReason.failures[0].actual.reason, 'unauthorized-field');
});

test('case permissions override scope permissions', async () => {
  const scopeAllowed = await runProbe([
    probeCase({
      expr: pathNode('values.secret'),
      scope: { values: { secret: 5 }, permissions: { allowedValueFields: ['secret'] } },
      permissions: { allowedValueFields: [] },
      expect: { kind: 'denied', reason: 'unauthorized-field' },
    }),
  ]);
  assert.equal(scopeAllowed.ok, true, JSON.stringify(scopeAllowed.failures));

  const caseAllowed = await runProbe([
    probeCase({
      expr: pathNode('values.secret'),
      scope: { values: { secret: 5 }, permissions: { allowedValueFields: [] } },
      permissions: { allowedValueFields: ['secret'] },
      expect: { kind: 'value', value: 5 },
    }),
  ]);
  assert.equal(caseAllowed.ok, true, JSON.stringify(caseAllowed.failures));
});

test('legacy __IGNORE__ sentinel asserts ISO-8601 UTC and is forbidden in v1 fixtures', async () => {
  const legacyNow = probeFixture([
    probeCase({
      expr: call('date.now'),
      expect: { kind: 'value', value: '__IGNORE__' },
    }),
  ]);
  const passing = await runConformance(
    {
      manifest: probeManifest(),
      fixtures: { 'expressions/probe.json': legacyNow },
    },
    { clock: '2020-05-06T07:08:09.123Z' },
  );
  assert.equal(passing.ok, true, JSON.stringify(passing.failures));

  const notIso = probeFixture([
    probeCase({ expr: lit('yesterday'), expect: { kind: 'value', value: '__IGNORE__' } }),
  ]);
  const failing = await runConformance({
    manifest: probeManifest(),
    fixtures: { 'expressions/probe.json': notIso },
  });
  assert.equal(failing.ok, false);
  assert.match(failing.failures[0].message, /ISO-8601 UTC/);

  const v1Forbidden = probeFixture(
    [probeCase({ expr: lit('2020-01-01T00:00:00.000Z'), expect: { kind: 'value', value: '__IGNORE__' } })],
    { specVersion: 'v1', suite: 'expressions' },
  );
  const forbidden = await runConformance({
    manifest: probeManifest(),
    fixtures: { 'expressions/probe.json': v1Forbidden },
  });
  assert.equal(forbidden.ok, false);
  assert.ok(forbidden.fatal.some((message) => /legacy-only sentinel/.test(message)));
});

test('clock and locale options are validated and forwarded to date.now', async () => {
  const fixture = probeFixture(
    [
      probeCase({
        expr: call('date.now'),
        expect: { kind: 'value', value: '2020-05-06T07:08:09.123Z' },
      }),
    ],
    { specVersion: 'v1', suite: 'expressions' },
  );
  const manifest = probeManifest();
  const fixtures = { 'expressions/probe.json': fixture };

  const pass = await runConformance({ manifest, fixtures }, { clock: '2020-05-06T07:08:09.123Z' });
  assert.equal(pass.ok, true, JSON.stringify(pass.failures));
  assert.equal(pass.clock, '2020-05-06T07:08:09.123Z');

  const fail = await runConformance({ manifest, fixtures });
  assert.equal(fail.ok, false);
  assert.equal(fail.clock, '2026-01-01T00:00:00.000Z');

  const badClock = await runConformance({ manifest, fixtures }, { clock: 'not-a-date' });
  assert.equal(badClock.ok, false);
  assert.ok(badClock.fatal.some((message) => /options\.clock/.test(message)));

  const badLocale = await runConformance({ manifest, fixtures }, { locale: '' });
  assert.equal(badLocale.ok, false);
  assert.ok(badLocale.fatal.some((message) => /options\.locale/.test(message)));
});

test('clock must be a full ISO-8601 instant with time and Z/offset', async () => {
  const manifest = probeManifest();
  const fixtures = { 'expressions/probe.json': probeFixture([probeCase()]) };
  for (const clock of [
    '2026-01-01',
    '2026-01-01T00:00:00',
    '2026-01-01 00:00:00Z',
    '2026-02-30T00:00:00Z',
    '2025-02-29T00:00:00Z',
    '2026-13-01T00:00:00Z',
    '2026-01-01T25:00:00Z',
    '2026-01-01T00:00:61Z',
    '2026-01-01T00:00:60Z',
    '2026-01-01T00:00:00+25:00',
    '2026-01-01T00:00:00+24:00',
    '2026-01-01T00:00:00+07:60',
    '2026-01-01T00:00:00.1234567890Z',
    '2026-01-01T00:00:00z',
    'not-a-date',
    '',
  ]) {
    const report = await runConformance({ manifest, fixtures }, { clock });
    assert.equal(report.ok, false, clock);
    assert.ok(
      report.fatal.some((message) => /options\.clock/.test(message)),
      `${clock}: ${JSON.stringify(report.fatal)}`,
    );
    assert.deepEqual(report.suites, []);
  }
  for (const clock of [
    '2026-01-01T00:00:00Z',
    '2026-01-01T00:00:00.123Z',
    '2026-01-01T00:00:00.123456Z',
    '2026-01-01T00:00:00.123456789Z',
    '2024-02-29T00:00:00Z',
    '2026-01-01T00:00:00+07:00',
    '2026-01-01T00:00:00-0530',
    '2026-01-01T00:00:00+23:59',
  ]) {
    const report = await runConformance({ manifest, fixtures }, { clock });
    assert.equal(report.ok, true, `${clock}: ${JSON.stringify({ fatal: report.fatal, failures: report.failures })}`);
  }
});

test('permissions snapshots in fixtures must be objects with the supported snapshot fields', async () => {
  const badCasePermissions = [
    null,
    [],
    'denied',
    42,
    { allowedValueFields: 'name' },
    { allowedValueFields: ['name', 1] },
    { allowedDataKeys: {} },
    { allowedServices: [true] },
    { facts: [] },
    { facts: { canRead: 'yes' } },
    { superuser: 'yes' },
    { unknownField: [] },
  ];
  for (const permissions of badCasePermissions) {
    const report = await runProbe([probeCase({ permissions })]);
    assert.equal(report.ok, false, JSON.stringify(permissions));
    assert.ok(
      report.fatal.some((message) => /permissions/.test(message)),
      `${JSON.stringify(permissions)}: ${JSON.stringify(report.fatal)}`,
    );
    assert.deepEqual(report.suites, []);
  }
  const badScopePermissions = await runProbe([
    probeCase({ scope: { values: {}, permissions: 'denied' } }),
  ]);
  assert.equal(badScopePermissions.ok, false);
  assert.ok(
    badScopePermissions.fatal.some((message) => /scope\.permissions: permissions must be a JSON object/.test(message)),
    JSON.stringify(badScopePermissions.fatal),
  );

  const valid = await runProbe([
    probeCase({
      scope: {
        values: { name: 'Ada' },
        permissions: {
          allowedValueFields: ['name'],
          allowedDataKeys: [],
          allowedServices: [],
          facts: { canRead: true },
          superuser: false,
        },
      },
      expect: { kind: 'value', value: 1 },
    }),
  ]);
  assert.equal(valid.ok, true, JSON.stringify({ fatal: valid.fatal, failures: valid.failures }));
});

test('expect.kind is enforced structurally per suite', async () => {
  const expressionsValid = await runProbe([probeCase({ expect: { kind: 'valid' } })]);
  assert.equal(expressionsValid.ok, false);
  assert.ok(
    expressionsValid.fatal.some((message) =>
      /kind 'valid' is not allowed for suite 'expressions'/.test(message),
    ),
    JSON.stringify(expressionsValid.fatal),
  );
  const expressionsPlan = await runProbe([
    probeCase({ expect: { kind: 'plan', plan: { root: null } } }),
  ]);
  assert.equal(expressionsPlan.ok, false);
  assert.ok(
    expressionsPlan.fatal.some((message) =>
      /kind 'plan' is not allowed for suite 'expressions'/.test(message),
    ),
  );

  const profilesManifest = {
    specVersion: 'v1',
    name: 'probeProfiles',
    suites: [{ suite: 'profiles', fixtures: ['profiles/probe.json'] }],
  };
  const profileFixture = (expect) => ({
    specVersion: 'v1',
    name: 'probe-profile',
    suite: 'profiles',
    cases: [
      {
        id: 'profile-1',
        manifest: { profile: 'web-ssr', capabilities: { rawHtml: false, layerH: false, actions: [] } },
        document: { name: 'x', root: { type: 'ui/raw-html', props: { html: '<p>x</p>' } } },
        expect,
      },
    ],
  });
  const wrongProfile = await runConformance({
    manifest: profilesManifest,
    fixtures: { 'profiles/probe.json': profileFixture({ kind: 'value', value: 1 }) },
  });
  assert.equal(wrongProfile.ok, false);
  assert.ok(
    wrongProfile.fatal.some((message) =>
      /kind 'value' is not allowed for suite 'profiles'/.test(message),
    ),
    JSON.stringify(wrongProfile.fatal),
  );
  const diagnosticProfile = await runConformance({
    manifest: profilesManifest,
    fixtures: {
      'profiles/probe.json': profileFixture({ kind: 'diagnostic', code: 'PROFILE_RAWHTML_UNSUPPORTED' }),
    },
  });
  assert.equal(diagnosticProfile.ok, true, JSON.stringify(diagnosticProfile.fatal));
  assert.equal(diagnosticProfile.totalPassed, 1);
  assert.equal(diagnosticProfile.totalSkipped, 0);
});

const runSuiteProbe = (suite, cases, options = {}) => {
  const fixturePath = `${suite}/probe.json`;
  return runConformance(
    {
      manifest: { specVersion: 'v1', name: 'probeSuite', suites: [{ suite, fixtures: [fixturePath] }] },
      fixtures: { [fixturePath]: { specVersion: 'v1', name: 'probe', suite, cases } },
    },
    options,
  );
};

const documentValidCase = {
  id: 'doc-1',
  document: { name: 'home', root: { type: 'ui/text', props: { textKey: 'a.b' } } },
  expect: { kind: 'valid' },
};

const documentInvalidCase = {
  id: 'doc-2',
  document: { name: 'bad', root: { type: 'ui/text', props: { bogus: 'x' } } },
  expect: { kind: 'diagnostic', code: 'UI_PROP_UNKNOWN', pathPattern: '^root\\.props\\.bogus$' },
};

test('document suite reports valid, diagnostic and manifest-driven passes and mismatches', async () => {
  const passing = await runSuiteProbe('document', [documentValidCase, documentInvalidCase]);
  assert.equal(passing.ok, true, JSON.stringify(passing));
  assert.equal(passing.totalPassed, 2);
  assert.equal(passing.totalFailed, 0);
  assert.equal(passing.suites[0].status, 'implemented');
  assert.deepEqual(passing.suites[0].fixtures, ['document/probe.json']);
  assert.deepEqual(passing.suites[0].skippedCases, []);

  const validMismatch = await runSuiteProbe('document', [
    { ...documentInvalidCase, id: 'doc-3', expect: { kind: 'valid' } },
  ]);
  assert.equal(validMismatch.ok, false);
  const validFailure = validMismatch.failures[0];
  assert.equal(validFailure.fixture, 'document/probe.json');
  assert.equal(validFailure.suite, 'document');
  assert.equal(validFailure.caseId, 'doc-3');
  assert.equal(validFailure.message, 'expected valid, got errors [UI_PROP_UNKNOWN]');
  assert.deepEqual(validFailure.expected, { kind: 'valid' });
  assert.equal(validFailure.actual.kind, 'diagnostics');
  assert.equal(validFailure.actual.diagnostics[0].code, 'UI_PROP_UNKNOWN');
  assert.equal(validFailure.actual.diagnostics[0].path, 'root.props.bogus');

  const wrongCode = await runSuiteProbe('document', [
    { ...documentInvalidCase, id: 'doc-4', expect: { kind: 'diagnostic', code: 'UI_EVENT_UNKNOWN' } },
  ]);
  assert.equal(wrongCode.ok, false);
  assert.equal(wrongCode.failures[0].message, 'expected diagnostic UI_EVENT_UNKNOWN, got [UI_PROP_UNKNOWN]');

  const wrongPath = await runSuiteProbe('document', [
    {
      ...documentInvalidCase,
      id: 'doc-5',
      expect: { kind: 'diagnostic', code: 'UI_PROP_UNKNOWN', pathPattern: '^root\\.props\\.other$' },
    },
  ]);
  assert.equal(wrongPath.ok, false);
  assert.equal(
    wrongPath.failures[0].message,
    'expected diagnostic UI_PROP_UNKNOWN path matching /^root\\.props\\.other$/, got [root.props.bogus]',
  );

  const customManifests = await runSuiteProbe('document', [
    {
      id: 'doc-6',
      document: { name: 'chart-page', root: { type: 'acme/chart', props: { title: 'Sales' } } },
      manifests: {
        'acme/chart': {
          type: 'acme/chart',
          version: '1.0.0',
          tier: 'native',
          profiles: ['web'],
          props: { title: { type: 'string' } },
          implementation: { web: './chart.ts' },
        },
      },
      expect: { kind: 'valid' },
    },
  ]);
  assert.equal(customManifests.ok, true, JSON.stringify(customManifests));
  assert.equal(customManifests.totalPassed, 1);

  const profileRejected = await runSuiteProbe('document', [
    {
      id: 'doc-7',
      document: { name: 'raw', root: { type: 'ui/raw-html', props: { html: '<p>Hi</p>' } } },
      profile: 'web-ssr',
      expect: { kind: 'diagnostic', code: 'PROFILE_RAWHTML_UNSUPPORTED' },
    },
    {
      id: 'doc-8',
      document: { name: 'raw', root: { type: 'ui/raw-html', props: { html: '<p>Hi</p>' } } },
      manifest: {
        profile: 'web',
        capabilities: { rawHtml: false, layerH: true, actions: ['local'], components: ['ui/raw-html'] },
      },
      expect: { kind: 'diagnostic', code: 'PROFILE_RAWHTML_UNSUPPORTED' },
    },
  ]);
  assert.equal(profileRejected.ok, true, JSON.stringify(profileRejected));
  assert.equal(profileRejected.totalPassed, 2);
});

const basePlanCase = {
  id: 'plan-1',
  document: { name: 'mini', root: { type: 'ui/text', props: { textKey: 'mini.text' } } },
  profile: 'web',
  scope: {},
  expect: {
    kind: 'plan',
    diagnostics: ['UI_I18N_KEY_MISSING'],
    plan: {
      profile: 'web',
      root: {
        kind: 'element',
        key: 'ui/text:0',
        type: 'ui/text',
        props: { textKey: 'mini.text' },
        flags: { disabled: false, readOnly: false, required: false },
      },
    },
  },
};

test('render-plan suite compares the resolved plan and root diagnostics exactly', async () => {
  const passing = await runSuiteProbe('render-plan', [basePlanCase]);
  assert.equal(passing.ok, true, JSON.stringify(passing.failures));
  assert.equal(passing.totalPassed, 1);

  const planMismatch = await runSuiteProbe('render-plan', [
    { ...basePlanCase, id: 'plan-2', expect: { ...basePlanCase.expect, plan: { profile: 'web', root: null } } },
  ]);
  assert.equal(planMismatch.ok, false);
  assert.match(planMismatch.failures[0].message, /^expected plan .*got /);
  assert.equal(planMismatch.failures[0].actual.kind, 'plan');

  const diagnosticsMismatch = await runSuiteProbe('render-plan', [
    { ...basePlanCase, id: 'plan-3', expect: { ...basePlanCase.expect, diagnostics: [] } },
  ]);
  assert.equal(diagnosticsMismatch.ok, false);
  assert.equal(
    diagnosticsMismatch.failures[0].message,
    'expected plan diagnostics [], got [UI_I18N_KEY_MISSING]',
  );

  const diagnosticPass = await runSuiteProbe('render-plan', [
    {
      id: 'plan-4',
      document: { name: 'bad', root: { type: 'ui/text', props: { bogus: 'x' } } },
      profile: 'web',
      scope: {},
      expect: { kind: 'diagnostic', code: 'UI_PROP_UNKNOWN' },
    },
  ]);
  assert.equal(diagnosticPass.ok, true, JSON.stringify(diagnosticPass.failures));

  const diagnosticMismatch = await runSuiteProbe('render-plan', [
    {
      id: 'plan-5',
      document: basePlanCase.document,
      profile: 'web',
      scope: {},
      expect: { kind: 'diagnostic', code: 'UI_PROP_UNKNOWN' },
    },
  ]);
  assert.equal(diagnosticMismatch.ok, false);
  assert.equal(
    diagnosticMismatch.failures[0].message,
    'expected diagnostic UI_PROP_UNKNOWN, got [UI_I18N_KEY_MISSING]',
  );
});

const styleDocument = {
  name: 'styled',
  root: {
    type: 'ui/card',
    props: {},
    className: 'p-4 bg-primary',
    style: {
      transition: { properties: ['padding'], duration: 150, easing: 'ease', reducedMotion: 'disable' },
    },
  },
};

const styleExpectation = {
  base: { padding: { $token: 'space.4' }, backgroundColor: { $token: 'color.primary' } },
  transition: { properties: ['padding'], duration: 150, easing: 'ease', reducedMotion: 'disable' },
};

test('styles suite resolves className/style layers, supports nested paths, and reports style bindings', async () => {
  const passing = await runSuiteProbe('styles', [
    {
      id: 'style-1',
      document: styleDocument,
      profile: 'web',
      scope: {},
      expect: { kind: 'style', style: styleExpectation, path: 'root' },
    },
  ]);
  assert.equal(passing.ok, true, JSON.stringify(passing.failures));
  assert.equal(passing.totalPassed, 1);

  const mismatch = await runSuiteProbe('styles', [
    {
      id: 'style-2',
      document: styleDocument,
      profile: 'web',
      scope: {},
      expect: { kind: 'style', style: { base: {} }, path: 'root' },
    },
  ]);
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.failures[0].message, /^expected style .*got /);
  assert.equal(mismatch.failures[0].actual.kind, 'style');
  assert.deepEqual(mismatch.failures[0].actual.style, styleExpectation);

  const nestedPath = await runSuiteProbe('styles', [
    {
      id: 'style-3',
      document: {
        name: 'nested',
        root: {
          type: 'ui/card',
          props: {},
          children: [{ type: 'ui/text', props: { textKey: 'x.y' }, className: 'p-4' }],
        },
      },
      profile: 'web',
      scope: {},
      expect: { kind: 'style', path: 'root.children[0]', style: { base: { padding: { $token: 'space.4' } } } },
    },
  ]);
  assert.equal(nestedPath.ok, true, JSON.stringify(nestedPath.failures));

  const diagnostic = await runSuiteProbe('styles', [
    {
      id: 'style-4',
      document: { name: 'bad-style', root: { type: 'ui/card', props: {}, className: 'hover:md:p-4' } },
      profile: 'web',
      scope: {},
      expect: { kind: 'diagnostic', code: 'STYLE_CLASS_UNKNOWN' },
    },
  ]);
  assert.equal(diagnostic.ok, true, JSON.stringify(diagnostic.failures));

  const missingPath = await runSuiteProbe('styles', [
    {
      id: 'style-5',
      document: { name: 'nested', root: { type: 'ui/card', props: {} } },
      profile: 'web',
      scope: {},
      expect: { kind: 'style', path: 'root.children[0]', style: {} },
    },
  ]);
  assert.equal(missingPath.ok, false);
  assert.equal(missingPath.failures[0].actual.kind, 'exception');
  assert.match(missingPath.failures[0].message, /style target path 'root\.children\[0\]' does not resolve to a node/);
});

test('profiles suite runs document and router cases against inline capability manifests', async () => {
  const passing = await runSuiteProbe('profiles', [
    {
      id: 'prof-1',
      manifest: { profile: 'web', capabilities: { rawHtml: true, layerH: true, actions: ['local'], components: ['ui/text'] } },
      document: { name: 'p', root: { type: 'ui/text', props: { textKey: 'x.y' } } },
      expect: { kind: 'valid' },
    },
    {
      id: 'prof-2',
      manifest: { profile: 'web-ssr', capabilities: { rawHtml: false, layerH: false, actions: ['local'], components: ['ui/raw-html'] } },
      document: { name: 'p', root: { type: 'ui/raw-html', props: { html: '<p>x</p>' } } },
      expect: { kind: 'diagnostic', code: 'PROFILE_RAWHTML_UNSUPPORTED' },
    },
    {
      id: 'prof-3',
      manifest: { profile: 'email', capabilities: { rawHtml: false, layerH: false, actions: [], components: [] } },
      router: { name: 'r', routes: [{ path: '/', name: 'home', to: 'app/home' }] },
      expect: { kind: 'diagnostic', code: 'PROFILE_ROUTER_UNSUPPORTED' },
    },
    {
      id: 'prof-4',
      manifest: { profile: 'web', capabilities: { rawHtml: true, layerH: true, actions: [], components: [] } },
      router: { name: 'r', routes: [{ path: '/', name: 'home', to: 'app/home' }] },
      expect: { kind: 'valid' },
    },
  ]);
  assert.equal(passing.ok, true, JSON.stringify(passing.failures));
  assert.equal(passing.totalPassed, 4);

  const validMismatch = await runSuiteProbe('profiles', [
    {
      id: 'prof-5',
      manifest: { profile: 'web-ssr', capabilities: { rawHtml: false, layerH: false, actions: ['local'], components: ['ui/raw-html'] } },
      document: { name: 'p', root: { type: 'ui/raw-html', props: { html: '<p>x</p>' } } },
      expect: { kind: 'valid' },
    },
  ]);
  assert.equal(validMismatch.ok, false);
  assert.equal(validMismatch.failures[0].message, 'expected valid, got errors [PROFILE_RAWHTML_UNSUPPORTED]');
  assert.equal(validMismatch.failures[0].actual.kind, 'diagnostics');
});

const routerProbe = {
  name: 'app-router',
  routes: [
    {
      path: '/sales',
      name: 'sales',
      layout: { type: 'app/shell', slots: { default: { $outlet: 'default' } } },
      children: [
        { path: '', name: 'salesIndex', to: 'sales/list' },
        { path: 'orders/:id', name: 'orderDetail', to: 'sales/order-detail', guard: 'permissions.facts.canViewOrder' },
      ],
    },
  ],
  notFound: 'app/not-found',
};

const routerPassCase = {
  id: 'route-1',
  router: routerProbe,
  scope: { permissions: { facts: { canViewOrder: true } } },
  location: { path: '/sales/orders/42', query: { tab: 'lines' } },
  expect: {
    kind: 'route',
    name: 'orderDetail',
    path: '/sales/orders/42',
    params: { id: '42' },
    query: { tab: 'lines' },
    matched: ['sales', 'orderDetail'],
    outlet: { default: 'default' },
    status: 200,
    guards: ['allow'],
  },
};

test('router suite compares resolved route fields and reports mismatched fields', async () => {
  const passing = await runSuiteProbe('router', [routerPassCase]);
  assert.equal(passing.ok, true, JSON.stringify(passing.failures));
  assert.equal(passing.totalPassed, 1);

  const nameMismatch = await runSuiteProbe('router', [
    { ...routerPassCase, id: 'route-2', expect: { ...routerPassCase.expect, name: 'other' } },
  ]);
  assert.equal(nameMismatch.ok, false);
  assert.equal(nameMismatch.failures[0].message, 'expected route.name "other", got "orderDetail"');
  assert.equal(nameMismatch.failures[0].actual.kind, 'route');
  assert.equal(nameMismatch.failures[0].actual.route.name, 'orderDetail');

  const paramsMismatch = await runSuiteProbe('router', [
    { ...routerPassCase, id: 'route-3', expect: { ...routerPassCase.expect, params: { id: '43' } } },
  ]);
  assert.equal(paramsMismatch.ok, false);
  assert.equal(paramsMismatch.failures[0].message, 'expected route.params {"id":"43"}, got {"id":"42"}');

  const statusMismatch = await runSuiteProbe('router', [
    { ...routerPassCase, id: 'route-4', expect: { ...routerPassCase.expect, status: 404 } },
  ]);
  assert.equal(statusMismatch.ok, false);
  assert.equal(statusMismatch.failures[0].message, 'expected route.status 404, got 200');

  const redirect = await runSuiteProbe('router', [
    {
      id: 'route-5',
      router: {
        name: 'r',
        routes: [
          { path: '/', name: 'home', redirect: '/dashboard' },
          { path: '/dashboard', name: 'dashboard', to: 'app/dashboard' },
        ],
      },
      location: { path: '/' },
      expect: {
        kind: 'route',
        name: null,
        path: '/',
        params: {},
        query: {},
        matched: [],
        status: 302,
        guards: [],
        redirect: { path: '/dashboard' },
      },
    },
  ]);
  assert.equal(redirect.ok, true, JSON.stringify(redirect.failures));

  const redirectMismatch = await runSuiteProbe('router', [
    {
      id: 'route-6',
      router: {
        name: 'r',
        routes: [
          { path: '/', name: 'home', redirect: '/dashboard' },
          { path: '/dashboard', name: 'dashboard', to: 'app/dashboard' },
        ],
      },
      location: { path: '/' },
      expect: {
        kind: 'route',
        name: null,
        path: '/',
        params: {},
        query: {},
        matched: [],
        redirect: { path: '/other' },
      },
    },
  ]);
  assert.equal(redirectMismatch.ok, false);
  assert.equal(
    redirectMismatch.failures[0].message,
    'expected redirect.path "/other", got "/dashboard"',
  );

  const profileRejected = await runSuiteProbe('router', [
    {
      id: 'route-7',
      router: routerProbe,
      manifest: { profile: 'email', capabilities: { rawHtml: false, layerH: false, actions: [], components: [] } },
      location: { path: '/sales/orders/42' },
      expect: { kind: 'diagnostic', code: 'PROFILE_ROUTER_UNSUPPORTED' },
    },
  ]);
  assert.equal(profileRejected.ok, true, JSON.stringify(profileRejected.failures));
});

const nativeChartManifest = {
  type: 'acme/chart',
  version: '1.0.0',
  tier: 'native',
  profiles: ['web'],
  props: { title: { type: 'string' } },
  implementation: { web: './chart.ts' },
};

test('components suite validates manifests, resolves dependencies and checks composite contracts', async () => {
  const validManifest = await runSuiteProbe('components', [
    { id: 'comp-1', manifest: nativeChartManifest, expect: { kind: 'valid' } },
  ]);
  assert.equal(validManifest.ok, true, JSON.stringify(validManifest.failures));

  const invalidDiagnostic = await runSuiteProbe('components', [
    {
      id: 'comp-2',
      manifest: { ...nativeChartManifest, version: 'bad' },
      expect: { kind: 'diagnostic', code: 'UI_MANIFEST_INVALID' },
    },
  ]);
  assert.equal(invalidDiagnostic.ok, true, JSON.stringify(invalidDiagnostic.failures));

  const validMismatch = await runSuiteProbe('components', [
    { id: 'comp-3', manifest: { ...nativeChartManifest, version: 'bad' }, expect: { kind: 'valid' } },
  ]);
  assert.equal(validMismatch.ok, false);
  assert.equal(validMismatch.failures[0].message, 'expected valid, got errors [UI_MANIFEST_INVALID]');
  assert.equal(validMismatch.failures[0].actual.diagnostics[0].path, 'version');

  const compositeManifest = {
    type: 'acme/report',
    version: '1.0.0',
    tier: 'composite',
    source: 'report.json',
    profiles: ['web'],
    dataSources: { records: { source: 'props.records', kind: 'list' } },
    dependencies: { 'acme/chart': '^1.0.0' },
  };
  const registryWithInvalid = {
    'acme/chart': { '1.0.0': nativeChartManifest },
    'acme/bad': { '1.0.0': { type: 'acme/bad', version: 'nope', tier: 'native' } },
  };

  const resolved = await runSuiteProbe('components', [
    {
      id: 'comp-4',
      manifest: compositeManifest,
      registry: { 'acme/chart': { '1.0.0': nativeChartManifest } },
      expect: { kind: 'resolved', resolved: { type: 'acme/chart', version: '1.0.0' }, diagnostics: [] },
    },
    {
      id: 'comp-5',
      manifest: compositeManifest,
      registry: registryWithInvalid,
      expect: {
        kind: 'resolved',
        resolved: { type: 'acme/chart', version: '1.0.0' },
        diagnostics: ['UI_MANIFEST_INVALID'],
      },
    },
  ]);
  assert.equal(resolved.ok, true, JSON.stringify(resolved.failures));
  assert.equal(resolved.totalPassed, 2);

  const resolvedMismatch = await runSuiteProbe('components', [
    {
      id: 'comp-6',
      manifest: compositeManifest,
      registry: { 'acme/chart': { '1.0.0': nativeChartManifest } },
      expect: { kind: 'resolved', resolved: { type: 'acme/chart', version: '2.0.0' } },
    },
  ]);
  assert.equal(resolvedMismatch.ok, false);
  assert.equal(
    resolvedMismatch.failures[0].message,
    'expected resolved acme/chart@2.0.0, got [acme/chart@1.0.0]',
  );
  assert.equal(resolvedMismatch.failures[0].actual.kind, 'resolved');

  const resolvedDiagnosticsMismatch = await runSuiteProbe('components', [
    {
      id: 'comp-7',
      manifest: compositeManifest,
      registry: registryWithInvalid,
      expect: { kind: 'resolved', resolved: { type: 'acme/chart', version: '1.0.0' }, diagnostics: [] },
    },
  ]);
  assert.equal(resolvedDiagnosticsMismatch.ok, false);
  assert.equal(
    resolvedDiagnosticsMismatch.failures[0].message,
    'expected diagnostics [], got [UI_MANIFEST_INVALID]',
  );

  const resolvedAcceptsValidExpect = await runSuiteProbe('components', [
    {
      id: 'comp-8',
      manifest: compositeManifest,
      registry: { 'acme/chart': { '1.0.0': nativeChartManifest } },
      expect: { kind: 'valid' },
    },
  ]);
  assert.equal(resolvedAcceptsValidExpect.ok, true, JSON.stringify(resolvedAcceptsValidExpect.failures));

  const compositeDocument = {
    name: 'report',
    dataSources: { records: { source: 'props.records' } },
    root: { type: 'acme/chart', id: 'chart', props: { title: 'x' } },
  };
  const compositeValid = await runSuiteProbe('components', [
    {
      id: 'comp-9',
      manifest: compositeManifest,
      registry: { 'acme/chart': { '1.0.0': nativeChartManifest } },
      document: compositeDocument,
      expect: { kind: 'valid' },
    },
  ]);
  assert.equal(compositeValid.ok, true, JSON.stringify(compositeValid.failures));

  const contractCases = [
    {
      id: 'comp-10',
      manifest: compositeManifest,
      registry: { 'acme/chart': { '1.0.0': nativeChartManifest } },
      document: { ...compositeDocument, name: 'wrong-name' },
      expect: { kind: 'diagnostic', code: 'UI_MANIFEST_INVALID', pathPattern: '^doc\\.name$' },
    },
    {
      id: 'comp-11',
      manifest: {
        ...compositeManifest,
        commands: { export: { forward: { target: 'nope', command: 'export' } } },
      },
      registry: { 'acme/chart': { '1.0.0': nativeChartManifest } },
      document: compositeDocument,
      expect: {
        kind: 'diagnostic',
        code: 'UI_COMMAND_FORWARD_INVALID',
        pathPattern: '^commands\\.export\\.forward\\.target$',
      },
    },
    {
      id: 'comp-12',
      manifest: {
        ...compositeManifest,
        commands: {
          export: { params: { format: 'string' }, forward: { target: 'chart', command: 'export' } },
        },
      },
      registry: {
        'acme/chart': {
          '1.0.0': {
            ...nativeChartManifest,
            commands: { export: { params: { csvOnly: 'string' } } },
          },
        },
      },
      document: compositeDocument,
      expect: {
        kind: 'diagnostic',
        code: 'UI_MANIFEST_DRIFT',
        pathPattern: '^commands\\.export\\.params$',
      },
    },
    {
      id: 'comp-13',
      manifest: compositeManifest,
      registry: { 'acme/chart': { '1.0.0': nativeChartManifest } },
      document: {
        ...compositeDocument,
        root: {
          ...compositeDocument.root,
          events: { press: { type: 'local', effects: [{ type: 'emit', event: 'saved' }] } },
        },
      },
      expect: { kind: 'diagnostic', code: 'UI_EVENT_UNDECLARED', pathPattern: '^events\\.saved$' },
    },
    {
      id: 'comp-14',
      manifest: {
        ...compositeManifest,
        events: { saved: { payload: { id: 'string' } } },
      },
      registry: { 'acme/chart': { '1.0.0': nativeChartManifest } },
      document: {
        ...compositeDocument,
        root: {
          ...compositeDocument.root,
          events: { press: { type: 'local', effects: [{ type: 'emit', event: 'saved' }] } },
        },
      },
      expect: { kind: 'valid' },
    },
  ];
  const contract = await runSuiteProbe('components', contractCases);
  assert.equal(contract.ok, true, JSON.stringify(contract.failures));
  assert.equal(contract.totalPassed, contractCases.length);
});

test('suite-specific fixture validation rejects malformed new-suite cases before execution', async () => {
  const baseDocument = { name: 'x', root: { type: 'ui/text', props: { textKey: 'x.y' } } };
  const invalidFixtures = [
    ['document', { id: 'bad-1', document: { name: 'x' }, profile: 'bogus', expect: { kind: 'valid' } }, /profile must be one of/],
    ['document', { id: 'bad-2', document: baseDocument, expect: { kind: 'style', style: {} } }, /kind 'style' is not allowed for suite 'document'/],
    ['render-plan', { id: 'bad-3', document: baseDocument, scope: {}, expect: { kind: 'valid' } }, /profile must be one of/],
    ['render-plan', { id: 'bad-4', document: baseDocument, profile: 'web', scope: {}, expect: { kind: 'valid' } }, /kind 'valid' is not allowed for suite 'render-plan'/],
    ['profiles', { id: 'bad-5', manifest: { profile: 'web' }, document: baseDocument, router: { name: 'r' }, expect: { kind: 'valid' } }, /exactly one of document or router is required/],
    ['styles', { id: 'bad-6', document: baseDocument, expect: { kind: 'style' } }, /style must be an object/],
    ['router', { id: 'bad-7', router: { name: 'r', routes: [{ path: '/', name: 'home', to: 'app/home' }] }, expect: { kind: 'diagnostic', code: 'PROFILE_ROUTER_UNSUPPORTED' } }, /location must be an object/],
    ['components', { id: 'bad-8', manifest: 'nope', expect: { kind: 'valid' } }, /manifest must be a non-empty object/],
  ];
  for (const [suite, caseValue, pattern] of invalidFixtures) {
    const report = await runSuiteProbe(suite, [caseValue]);
    assert.equal(report.ok, false, `${suite} ${caseValue.id}`);
    assert.deepEqual(report.suites, []);
    assert.ok(
      report.fatal.some((message) => pattern.test(message)),
      `${suite} ${caseValue.id}: ${JSON.stringify(report.fatal)} should match ${pattern}`,
    );
  }
});

test('logic suite executes handler exports through executeHandler (M21)', async () => {
  const handlerCase = {
    id: 'probe-logic-handler',
    target: 'logic/actions.json',
    modules: {
      'logic/actions': {
        version: '1.0.0',
        handlers: {
          save: {
            params: ['payload'],
            steps: [
              { callAction: { type: 'operation', name: 'records.save', input: { $expr: 'args.payload' } }, result: 'saved' },
              { return: { $expr: 'args.saved.data.id' } },
            ],
          },
        },
      },
    },
    export: 'save',
    args: [{ name: 'A' }],
    callActions: { 'records.save': { ok: true, data: { id: 7 }, errors: {}, errorList: [] } },
    expect: { kind: 'value', value: { ok: true, data: 7 } },
  };
  const report = await runSuiteProbe('logic', [handlerCase]);
  assert.equal(report.ok, true, JSON.stringify({ fatal: report.fatal, failures: report.failures }));
  assert.equal(report.totalPassed, 1);
  assert.equal(report.totalFailed, 0);

  const mismatch = await runSuiteProbe('logic', [
    { ...handlerCase, id: 'probe-logic-handler-mismatch', expect: { kind: 'value', value: { ok: true, data: 999 } } },
  ]);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.totalFailed, 1);
  assert.match(mismatch.failures[0].message, /expected value/);
});

test('ssr suite exposes the full skeleton, head, status and redirect without stripping (M21)', async () => {
  const document = { name: 'probe', root: { type: 'ui/text', props: { textKey: 'probe.text' } } };
  const scope = {
    values: {},
    meta: { mode: 'view', locale: 'en', dir: 'ltr', errors: {}, touched: {}, pending: {}, data: {} },
    data: {},
    permissions: {},
  };
  const head = { title: { text: 'Probe Title' } };
  const expectedHtml = '<html lang="en" dir="ltr"><head><title>Probe Title</title></head><body><div data-bc="ui/text" data-ui-key="ui/text:0">probe.text</div><script type="application/json" data-bc-hydration>{"values":{},"data":{},"meta":{"mode":"view","locale":"en","dir":"ltr","errors":{},"touched":{},"pending":{},"data":{},"dirty":{}},"permissions":{},"locale":"en","dir":"ltr","clock":1767225600000,"diagnostics":[]}</script></body></html>';
  const ssrManifest = readJson('conformance/ssr/sample.json').cases[0].manifest;
  const report = await runSuiteProbe('ssr', [
    {
      id: 'probe-ssr-head',
      document,
      manifest: ssrManifest,
      scope,
      head,
      expect: { kind: 'ssr', status: 200, head, html: expectedHtml },
    },
    {
      id: 'probe-ssr-redirect',
      document,
      manifest: ssrManifest,
      scope,
      redirect: { location: '/login' },
      expect: { kind: 'ssr', status: 302, location: '/login', html: '' },
    },
  ]);
  assert.equal(report.ok, true, JSON.stringify({ fatal: report.fatal, failures: report.failures }));
  assert.equal(report.totalPassed, 2);

  const mismatch = await runSuiteProbe('ssr', [
    {
      id: 'probe-ssr-head-mismatch',
      document,
      manifest: ssrManifest,
      scope,
      head,
      expect: { kind: 'ssr', status: 404, html: expectedHtml },
    },
  ]);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.totalFailed, 1);
  assert.match(mismatch.failures[0].message, /expected status 404, got 200/);
});

test('data-sources suite records every ordered settlement transition, not only the last one (M21)', async () => {
  const document = {
    name: 'ds-probe',
    root: { type: 'ui/card', props: {} },
    dataSources: {
      orders: {
        source: 'values.query',
        onStart: [{ type: 'setMeta', path: 'meta.ui', meta: { $literal: { loading: true } } }],
        onSuccess: [{ type: 'setMeta', path: 'meta.ui', meta: { $literal: { loaded: true } } }],
        onError: [{ type: 'setMeta', path: 'meta.ui', meta: { $literal: { failed: true } } }],
        onSettled: [{ type: 'setMeta', path: 'meta.ui', meta: { $literal: { loading: false } } }],
      },
    },
  };
  const scope = {
    values: { query: 'open' },
    meta: {},
    data: {},
    permissions: { allowedValueFields: ['query'], allowedDataKeys: ['orders'] },
  };
  const report = await runSuiteProbe('data-sources', [
    {
      id: 'probe-ds-trace',
      document,
      scope,
      steps: [
        { type: 'mount' },
        { type: 'resolve', key: 'orders', payload: [{ id: '1' }] },
        { type: 'refresh', key: 'orders' },
        { type: 'resolve', key: 'orders', payload: [{ id: '2' }] },
      ],
      expect: {
        kind: 'trace',
        trace: [
          { key: 'orders', status: 'loading', requestId: 1, stale: false, events: ['onStart'] },
          { key: 'orders', status: 'success', requestId: 1, data: [{ id: '1' }], stale: false, events: ['onSuccess', 'onSettled'] },
          { key: 'orders', status: 'loading', requestId: 2, stale: false, events: ['onStart'] },
          { key: 'orders', status: 'success', requestId: 2, data: [{ id: '2' }], stale: false, events: ['onSuccess', 'onSettled'] },
        ],
      },
    },
  ]);
  assert.equal(report.ok, true, JSON.stringify({ fatal: report.fatal, failures: report.failures }));
  assert.equal(report.totalPassed, 1);
});
