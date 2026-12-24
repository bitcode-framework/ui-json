import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const conformanceDir = path.join(root, 'conformance');

const ajv = new Ajv2020({ strict: false, allErrors: true });
const schema = JSON.parse(
  readFileSync(path.join(root, 'schema', 'v1', 'conformance.schema.json'), 'utf8'),
);
const validate = ajv.compile(schema);

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

test('conformance manifest is schema-valid, v1, and every listed fixture exists and validates', () => {
  const manifest = readJson(path.join(conformanceDir, 'manifest.json'));
  assert.equal(validate(manifest), true, ajv.errorsText(validate.errors));
  assert.equal(manifest.specVersion, 'v1');
  assert.ok(manifest.suites.length >= 1);
  const suiteNames = new Set();
  for (const suite of manifest.suites) {
    assert.equal(suiteNames.has(suite.suite), false, `duplicate suite ${suite.suite}`);
    suiteNames.add(suite.suite);
    for (const rel of suite.fixtures) {
      const file = path.join(conformanceDir, rel);
      assert.ok(existsSync(file), `missing fixture ${rel}`);
      const fixture = readJson(file);
      assert.equal(validate(fixture), true, `${rel}: ${ajv.errorsText(validate.errors)}`);
      if (fixture.suite !== undefined) {
        assert.equal(fixture.suite, suite.suite, `${rel}: suite field must match manifest suite`);
      }
      const ids = new Set();
      for (const c of fixture.cases) {
        assert.match(c.id, /^[A-Za-z0-9][A-Za-z0-9_-]*$/, `case id ${c.id}`);
        assert.equal(ids.has(c.id), false, `duplicate case id ${c.id} in ${rel}`);
        ids.add(c.id);
      }
    }
  }
});

test('sample fixtures cover value, denied, error and diagnostic expectations', () => {
  const expr = readJson(path.join(conformanceDir, 'expressions', 'sample.json'));
  const kinds = new Set(expr.cases.map((c) => c.expect.kind));
  assert.deepEqual([...kinds].sort(), ['denied', 'error', 'value']);
  const profiles = readJson(path.join(conformanceDir, 'profiles', 'sample.json'));
  assert.equal(profiles.cases[0].expect.kind, 'diagnostic');
  assert.equal(profiles.cases[0].expect.code, 'PROFILE_RAWHTML_UNSUPPORTED');
});

test('legacy GoldenFixture/GoldenCase shape is accepted unchanged', () => {
  const legacy = {
    name: 'legacy-shape',
    description: 'Constructed to mirror packages/ui-schema/test/fixtures/expressions shape.',
    category: 'path',
    cases: [
      {
        id: 'legacy-path-01',
        description: 'simple values path',
        expr: { kind: 'path', path: 'values.qty' },
        scope: {
          values: { qty: 5 },
          meta: {},
          data: {},
          services: {},
          permissions: { allowedValueFields: ['qty'] },
        },
        expect: { kind: 'value', value: 5 },
      },
      {
        id: 'legacy-err-01',
        description: 'missing path with pathPattern',
        expr: { kind: 'path', path: 'values..qty' },
        scope: { values: {}, meta: {}, data: {}, services: {}, permissions: {} },
        expect: { kind: 'error', code: 'EXPR_PATH_MALFORMED', pathPattern: 'values' },
      },
      {
        id: 'legacy-denied-01',
        description: 'permission denial with top-level permissions',
        expr: { kind: 'path', path: 'values.secret' },
        scope: { values: { secret: 1 }, meta: {}, data: {}, services: {}, permissions: {} },
        permissions: { allowedValueFields: [] },
        expect: { kind: 'denied', reason: 'unauthorized-field' },
      },
      {
        id: 'legacy-candidate-err-01',
        description: 'candidate AST that is invalid on purpose',
        expr: { kind: 'unknown', junk: true },
        scope: { values: {}, meta: {}, data: {}, services: {}, permissions: {} },
        expect: { kind: 'error', code: 'EXPR_NODE_INVALID' },
      },
      {
        id: 'legacy-args-01',
        description: 'args scope optional key',
        expr: { kind: 'path', path: 'args.q' },
        scope: { values: {}, meta: {}, data: {}, services: {}, permissions: {}, args: { q: 1 } },
        expect: { kind: 'value', value: 1 },
      },
    ],
  };
  assert.equal(validate(legacy), true, ajv.errorsText(validate.errors));
});

test('legacy case ids are accepted by caseId; malformed ids are rejected (M1)', () => {
  const withId = (id) => ({
    name: 'id-probe',
    cases: [{ id, expr: { kind: 'literal', value: 1 }, scope: {}, expect: { kind: 'value', value: 1 } }],
  });
  for (const id of ['AGG-001', 'sl-startsWith', 'sl-endsWith', 'sl-startsWith-list-error', 'path-01']) {
    assert.equal(validate(withId(id)), true, `${id}: ${ajv.errorsText(validate.errors)}`);
  }
  for (const id of ['-bad', 'has space', 'bad.slash', '']) {
    assert.equal(validate(withId(id)), false, `${id} should be rejected`);
  }
});

test('fixture declares suite when specVersion is present (m4)', () => {
  const base = {
    name: 'suite-probe',
    cases: [{ id: 's1', expr: { kind: 'literal', value: 1 }, scope: {}, expect: { kind: 'value', value: 1 } }],
  };
  assert.equal(validate(base), true, 'legacy fixture omitting specVersion/suite stays valid');
  assert.equal(validate({ ...base, specVersion: 'v1' }), false, 'specVersion requires suite');
  assert.equal(validate({ ...base, specVersion: 'v1', suite: 'expressions' }), true);
  assert.equal(validate({ ...base, suite: 'expressions' }), true, 'suite alone is allowed');
});

test('expect is a strict per-kind discriminated object (m5)', () => {
  const withExpect = (expect) => ({
    name: 'expect-probe',
    cases: [{ id: 'x1', expr: { kind: 'literal', value: 1 }, scope: {}, expect }],
  });
  const plan = { profile: 'web', root: { kind: 'hidden', key: 'k', reason: 'literal' } };
  const validExpects = [
    { kind: 'value', value: 1 },
    { kind: 'error', code: 'EXPR_OP_ARITY', pathPattern: '^op' },
    { kind: 'denied', reason: 'unauthorized-field' },
    { kind: 'denied', reason: 'unauthorized-service' },
    { kind: 'valid' },
    { kind: 'diagnostic', code: 'PROFILE_RAWHTML_UNSUPPORTED', pathPattern: 'blocks' },
    { kind: 'plan', plan },
  ];
  for (const expect of validExpects) {
    assert.equal(validate(withExpect(expect)), true, `${JSON.stringify(expect)}: ${ajv.errorsText(validate.errors)}`);
  }
  const invalidExpects = [
    { kind: 'value', value: 1, code: 'EXPR_OP_ARITY' },
    { kind: 'error', code: 'EXPR_OP_ARITY', value: 1 },
    { kind: 'denied', reason: 'unauthorized-field', code: 'X' },
    { kind: 'denied', reason: 'not-a-reason' },
    { kind: 'valid', extra: true },
    { kind: 'valid', value: 1 },
    { kind: 'diagnostic', code: 'X', value: 1 },
    { kind: 'plan', plan, code: 'X' },
  ];
  for (const expect of invalidExpects) {
    assert.equal(validate(withExpect(expect)), false, `${JSON.stringify(expect)} should be rejected`);
  }
});

test('conformance schema keeps wrapper specVersion out of documents', () => {
  const fixture = {
    specVersion: 'v1',
    name: 'doc-case',
    suite: 'document',
    cases: [
      {
        id: 'doc-01',
        document: { name: 'mini', blocks: [{ blockId: 'ui.text' }] },
        expect: { kind: 'valid' },
      },
    ],
  };
  assert.equal(validate(fixture), true, ajv.errorsText(validate.errors));
  const badVersion = { ...fixture, specVersion: 'v2' };
  assert.equal(validate(badVersion), false);
  const docWithSpecVersion = {
    specVersion: 'v1',
    name: 'doc-case-specversion',
    suite: 'document',
    cases: [
      {
        id: 'doc-02',
        document: { name: 'mini', specVersion: 'v1', blocks: [{ blockId: 'ui.text' }] },
        expect: { kind: 'valid' },
      },
    ],
  };
  // The wrapper accepts the case's document as an opaque object; the ui-json
  // schema is what rejects in-document markers (tested in schema.test.mjs).
  assert.equal(validate(docWithSpecVersion), true);
});
