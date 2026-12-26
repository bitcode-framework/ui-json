import test from 'node:test';
import assert from 'node:assert/strict';
import { runConformance } from '../src/conformance/index.ts';

const textManifest = (fixtures = ['text-expressions/probe.json']) => ({
  specVersion: 'v1',
  name: 'textProbe',
  suites: [{ suite: 'text-expressions', fixtures }],
});

const textFixture = (cases) => ({
  specVersion: 'v1',
  name: 'textProbe',
  suite: 'text-expressions',
  cases,
});

function runTextProbe(cases, options = {}) {
  return runConformance(
    {
      manifest: textManifest(),
      fixtures: { 'text-expressions/probe.json': textFixture(cases) },
    },
    options,
  );
}

test('text-expressions runner passes canonical and error expectations', async () => {
  const report = await runTextProbe([
    {
      id: 'canonical-1',
      text: '1 + 2',
      expect: {
        kind: 'canonical',
        ast: {
          kind: 'op',
          op: 'add',
          args: [
            { kind: 'literal', value: 1 },
            { kind: 'literal', value: 2 },
          ],
        },
      },
    },
    {
      id: 'canonical-2',
      text: 'data.a?.b',
      expect: {
        kind: 'canonical',
        ast: { kind: 'path', path: 'data.a.b', optional: true },
      },
    },
    {
      id: 'canonical-lambda',
      text: 'array.map(data.xs, x => x * 2)',
      expect: {
        kind: 'canonical',
        ast: {
          kind: 'call',
          fn: 'array.map',
          args: [
            { kind: 'path', path: 'data.xs' },
            {
              kind: 'op',
              op: 'mul',
              args: [
                { kind: 'path', path: '$self' },
                { kind: 'literal', value: 2 },
              ],
            },
          ],
        },
      },
    },
    {
      id: 'error-syntax',
      text: '1 +',
      expect: { kind: 'error', code: 'EXPR_TEXT_SYNTAX' },
    },
    {
      id: 'error-lambda-depth',
      text: 'array.map(data.xs, x => array.map(x, y => array.map(y, z => z)))',
      expect: { kind: 'error', code: 'EXPR_TEXT_LAMBDA_DEPTH' },
    },
  ]);
  assert.equal(report.ok, true, JSON.stringify(report.failures));
  assert.equal(report.totalPassed, 5);
  assert.equal(report.totalFailed, 0);
  assert.equal(report.suites[0].status, 'implemented');
  assert.equal(report.suites[0].cases, 5);
});

test('text-expressions runner reports canonical and error mismatches', async () => {
  const report = await runTextProbe([
    {
      id: 'canonical-mismatch',
      text: '1 + 2',
      expect: { kind: 'canonical', ast: { kind: 'literal', value: 3 } },
    },
    {
      id: 'canonical-but-error',
      text: '1 +',
      expect: { kind: 'canonical', ast: { kind: 'literal', value: 1 } },
    },
    {
      id: 'error-mismatch',
      text: '1 +',
      expect: { kind: 'error', code: 'EXPR_TEXT_LAMBDA_DEPTH' },
    },
    {
      id: 'error-but-canonical',
      text: '1',
      expect: { kind: 'error', code: 'EXPR_TEXT_SYNTAX' },
    },
    {
      id: 'passing-sibling',
      text: 'null',
      expect: { kind: 'canonical', ast: { kind: 'literal', value: null } },
    },
  ]);
  assert.equal(report.ok, false);
  assert.equal(report.totalPassed, 1);
  assert.equal(report.totalFailed, 4);
  const byId = new Map(report.failures.map((failure) => [failure.caseId, failure]));
  assert.equal(byId.get('canonical-mismatch').actual.kind, 'canonical');
  assert.match(byId.get('canonical-mismatch').message, /expected canonical AST/);
  assert.equal(byId.get('canonical-but-error').actual.kind, 'error');
  assert.equal(byId.get('canonical-but-error').actual.code, 'EXPR_TEXT_SYNTAX');
  assert.match(byId.get('canonical-but-error').message, /expected canonical AST/);
  assert.equal(byId.get('error-mismatch').actual.kind, 'error');
  assert.equal(byId.get('error-mismatch').actual.code, 'EXPR_TEXT_SYNTAX');
  assert.match(byId.get('error-mismatch').message, /expected error EXPR_TEXT_LAMBDA_DEPTH/);
  assert.equal(byId.get('error-but-canonical').actual.kind, 'canonical');
  assert.match(byId.get('error-but-canonical').message, /expected error EXPR_TEXT_SYNTAX/);
  assert.equal(report.failures[0].suite, 'text-expressions');
  assert.equal(report.failures[0].fixture, 'text-expressions/probe.json');
});

test('text-expressions cases are explicitly skipped unless the suite is implemented', async () => {
  const skipped = await runTextProbe(
    [
      {
        id: 'skip-1',
        text: '1 + 2',
        expect: { kind: 'canonical', ast: { kind: 'literal', value: 3 } },
      },
      {
        id: 'skip-2',
        text: '1 +',
        expect: { kind: 'error', code: 'EXPR_TEXT_SYNTAX' },
      },
    ],
    { implementedSuites: [] },
  );
  assert.equal(skipped.ok, true);
  assert.equal(skipped.totalPassed, 0);
  assert.equal(skipped.totalFailed, 0);
  assert.equal(skipped.totalSkipped, 2);
  assert.equal(skipped.suites[0].status, 'skipped');
  assert.equal(skipped.suites[0].skippedCases.length, 2);
  assert.equal(skipped.suites[0].skippedCases[0].caseId, 'skip-1');
  assert.match(skipped.suites[0].skippedCases[0].reason, /not implemented/);

  const implemented = await runTextProbe(
    [
      {
        id: 'impl-1',
        text: '1 + 2',
        expect: { kind: 'canonical', ast: { kind: 'literal', value: 3 } },
      },
    ],
    { implementedSuites: ['text-expressions'] },
  );
  assert.equal(implemented.ok, false);
  assert.equal(implemented.suites[0].status, 'implemented');
  assert.equal(implemented.totalFailed, 1);
  assert.equal(implemented.suites[0].skippedCases.length, 0);
});

test('text-expressions runner rejects malformed fixtures before running cases', async () => {
  const missingText = await runConformance({
    manifest: textManifest(),
    fixtures: {
      'text-expressions/probe.json': textFixture([
        { id: 'bad-1', expect: { kind: 'error', code: 'EXPR_TEXT_SYNTAX' } },
      ]),
    },
  });
  assert.equal(missingText.ok, false);
  assert.ok(missingText.fatal.some((message) => /text must be a non-empty string/.test(message)));

  const unsupportedExpect = await runConformance({
    manifest: textManifest(),
    fixtures: {
      'text-expressions/probe.json': textFixture([
        { id: 'bad-2', text: '1', expect: { kind: 'value', value: 1 } },
      ]),
    },
  });
  assert.equal(unsupportedExpect.ok, false);
  assert.ok(unsupportedExpect.fatal.length > 0);

  const wrongSuite = await runConformance({
    manifest: textManifest(),
    fixtures: {
      'text-expressions/probe.json': {
        specVersion: 'v1',
        name: 'textProbe',
        suite: 'expressions',
        cases: [
          {
            id: 'bad-3',
            text: '1',
            expect: { kind: 'canonical', ast: { kind: 'literal', value: 1 } },
          },
        ],
      },
    },
  });
  assert.equal(wrongSuite.ok, false);
  assert.ok(wrongSuite.fatal.some((message) => /does not match manifest suite/.test(message)));
});
