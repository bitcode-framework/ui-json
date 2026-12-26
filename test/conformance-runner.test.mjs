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

test('runner passes the real manifest: 8 implemented suites (767 cases) and 5 explicitly skipped suites (16 cases)', async () => {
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
    ['router', ['router/sample.json', 'router/matching.json', 'router/guards-redirects.json', 'router/validation.json'], 87],
    ['styles', ['styles/sample.json', 'styles/catalog.json', 'styles/diagnostics.json'], 65],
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
    ['logic', 'logic/sample.json', 3],
    ['actions', 'actions/sample.json', 2],
    ['ssr', 'ssr/sample.json', 1],
    ['data-sources', 'data-sources/sample.json', 3],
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

  assert.equal(report.totalCases, 783);
  assert.equal(report.totalPassed, 767);
  assert.equal(report.totalFailed, 0);
  assert.equal(report.totalSkipped, 16);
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
  assert.equal(textOnlyImplemented.totalSkipped, 650);
  assert.equal(
    textOnlyImplemented.suites.find((suite) => suite.suite === 'expressions')?.status,
    'skipped',
  );

  const unsupported = await runConformance({ manifest, fixtures }, { implementedSuites: ['logic'] });
  assert.equal(unsupported.ok, false);
  assert.ok(unsupported.fatal.some((message) => /no executor for suite 'logic'/.test(message)));

  const unknownImplemented = await runConformance({ manifest, fixtures }, { implementedSuites: ['bogus'] });
  assert.equal(unknownImplemented.ok, false);
  assert.ok(unknownImplemented.fatal.some((message) => /unknown suite 'bogus'/.test(message)));

  const nothingImplemented = await runConformance({ manifest, fixtures }, { implementedSuites: [] });
  assert.equal(nothingImplemented.ok, true);
  assert.equal(nothingImplemented.totalPassed, 0);
  assert.equal(nothingImplemented.totalSkipped, 783);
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
