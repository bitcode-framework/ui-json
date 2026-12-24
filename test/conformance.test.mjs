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
        assert.match(c.id, /^[a-z0-9][a-z0-9-]*$/, `case id ${c.id}`);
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
