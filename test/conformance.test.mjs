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
  assert.ok(manifest.suites.length >= 5);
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
  assert.deepEqual(
    [...suiteNames].sort(),
    ['expressions', 'profiles', 'render-plan', 'ssr', 'text-expressions'],
  );
});

test('fixtures cover expression, profile, render-plan, SSR and text-expression expectations', () => {
  const expr = readJson(path.join(conformanceDir, 'expressions', 'sample.json'));
  const kinds = new Set(expr.cases.map((c) => c.expect.kind));
  assert.deepEqual([...kinds].sort(), ['denied', 'error', 'value']);

  const profiles = readJson(path.join(conformanceDir, 'profiles', 'sample.json'));
  assert.deepEqual(
    profiles.cases.map((c) => c.expect.kind).sort(),
    ['diagnostic', 'valid'],
  );
  assert.equal(profiles.cases[0].expect.code, 'PROFILE_RAWHTML_UNSUPPORTED');
  assert.ok(profiles.cases[0].manifest.capabilities.rawHtml === false);
  assert.equal(profiles.cases[0].manifest.profile, 'web-ssr');

  const renderPlan = readJson(path.join(conformanceDir, 'render-plan', 'sample.json'));
  assert.deepEqual(renderPlan.cases.map((c) => c.expect.kind).sort(), ['diagnostic', 'plan']);
  assert.equal(renderPlan.cases[0].expect.plan.root.kind, 'element');
  assert.equal(renderPlan.cases[0].profile, 'web');

  const ssr = readJson(path.join(conformanceDir, 'ssr', 'sample.json'));
  assert.equal(ssr.cases[0].expect.kind, 'ssr');
  assert.equal(typeof ssr.cases[0].expect.html, 'string');
  assert.equal(ssr.cases[0].expect.plan.root.inert, true);
  assert.equal(ssr.cases[0].manifest.profile, 'web-ssr');

  const text = readJson(path.join(conformanceDir, 'text-expressions', 'sample.json'));
  assert.deepEqual(
    text.cases.map((c) => c.expect.kind).sort(),
    ['canonical', 'canonical', 'error'],
  );
  assert.equal(text.cases[2].expect.code, 'EXPR_TEXT_SYNTAX');
});

test('legacy GoldenFixture/GoldenCase shape is accepted unchanged', () => {
  const legacy = {
    name: 'legacyShape',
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

test('legacy case ids are accepted by caseId; malformed ids are rejected', () => {
  const withId = (id) => ({
    name: 'idProbe',
    cases: [{ id, expr: { kind: 'literal', value: 1 }, scope: {}, expect: { kind: 'value', value: 1 } }],
  });
  for (const id of ['AGG-001', 'sl-startsWith', 'sl-endsWith', 'sl-startsWith-list-error', 'path-01']) {
    assert.equal(validate(withId(id)), true, `${id}: ${ajv.errorsText(validate.errors)}`);
  }
  for (const id of ['-bad', 'has space', 'bad.slash', '']) {
    assert.equal(validate(withId(id)), false, `${id} should be rejected`);
  }
});

test('fixture declares suite when specVersion is present', () => {
  const base = {
    name: 'suiteProbe',
    cases: [{ id: 's1', expr: { kind: 'literal', value: 1 }, scope: {}, expect: { kind: 'value', value: 1 } }],
  };
  assert.equal(validate(base), true, 'legacy fixture omitting specVersion/suite stays valid');
  assert.equal(validate({ ...base, specVersion: 'v1' }), false, 'specVersion requires suite');
  assert.equal(validate({ ...base, specVersion: 'v1', suite: 'expressions' }), true);
  assert.equal(validate({ ...base, suite: 'expressions' }), true, 'suite alone is allowed');
  assert.equal(validate({ ...base, name: 'Bad Name' }), false, 'fixture names are lowercase slugs');
});

test('expect is a strict per-kind discriminated object across all eight kinds', () => {
  const withExpect = (expect) => ({
    name: 'expectProbe',
    cases: [{ id: 'x1', expr: { kind: 'literal', value: 1 }, scope: {}, expect }],
  });
  const plan = { profile: 'web', root: { kind: 'fragment', key: 'fragment:0', children: [{ kind: 'error', key: 'k', diagnostics: [{ code: 'EXPR_PATH_MISSING', message: 'x', severity: 'error', source: 'expression' }] }] } };
  const validExpects = [
    { kind: 'value', value: 1 },
    { kind: 'error', code: 'EXPR_OP_ARITY', pathPattern: '^op' },
    { kind: 'denied', reason: 'unauthorized-field' },
    { kind: 'denied', reason: 'unauthorized-service' },
    { kind: 'valid' },
    { kind: 'diagnostic', code: 'PROFILE_RAWHTML_UNSUPPORTED', pathPattern: 'root' },
    { kind: 'plan', plan },
    { kind: 'canonical', ast: { kind: 'literal', value: 1 } },
    { kind: 'ssr', html: '<div></div>' },
    { kind: 'ssr', html: '<div></div>', plan },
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
    { kind: 'canonical', ast: { kind: 'literal' } },
    { kind: 'ssr', html: '' },
    { kind: 'ssr' },
  ];
  for (const expect of invalidExpects) {
    assert.equal(validate(withExpect(expect)), false, `${JSON.stringify(expect)} should be rejected`);
  }
});

test('document, render-plan and ssr case shapes carry optional manifest and profileId', () => {
  const documentFixture = {
    specVersion: 'v1',
    name: 'docCase',
    suite: 'document',
    cases: [
      {
        id: 'doc-01',
        document: { name: 'mini', root: { type: 'ui/text', props: { textKey: 'x' } } },
        manifest: {
          profile: 'web',
          capabilities: { rawHtml: true, layerH: true, actions: ['local'] },
        },
        expect: { kind: 'valid' },
      },
    ],
  };
  assert.equal(validate(documentFixture), true, ajv.errorsText(validate.errors));
  const planFixture = {
    specVersion: 'v1',
    name: 'planCase',
    suite: 'render-plan',
    cases: [
      {
        id: 'plan-01',
        document: { name: 'mini', root: { type: 'ui/text', props: { textKey: 'x' } } },
        profile: 'web-ssr',
        scope: {},
        expect: { kind: 'diagnostic', code: 'PROFILE_ACTION_UNSUPPORTED' },
      },
    ],
  };
  assert.equal(validate(planFixture), true, ajv.errorsText(validate.errors));
  const badPlan = structuredClone(planFixture);
  badPlan.cases[0].profile = 'web:react';
  assert.equal(validate(badPlan), false, 'profile must be one of the four profile ids');
  const ssrFixture = {
    specVersion: 'v1',
    name: 'ssrCase',
    suite: 'ssr',
    cases: [
      {
        id: 'ssr-01',
        document: { name: 'mini', root: { type: 'ui/text', props: { textKey: 'x' } } },
        manifest: {
          profile: 'web-ssr',
          capabilities: { rawHtml: false, layerH: false, actions: ['local'] },
        },
        scope: {},
        expect: { kind: 'ssr', html: '<div>x</div>' },
      },
    ],
  };
  assert.equal(validate(ssrFixture), true, ajv.errorsText(validate.errors));
  const missingManifest = structuredClone(ssrFixture);
  delete missingManifest.cases[0].manifest;
  assert.equal(validate(missingManifest), false);
});

test('logic and text-expression cases validate their dedicated shapes', () => {
  const logicFixture = {
    specVersion: 'v1',
    name: 'logicCase',
    suite: 'logic',
    cases: [
      {
        id: 'logic-01',
        target: 'logic/order-rules.json',
        modules: { rules: { version: '1.0.0', computed: { total: { expr: '1' } } } },
        export: 'total',
        expect: { kind: 'value', value: 1 },
      },
    ],
  };
  assert.equal(validate(logicFixture), true, ajv.errorsText(validate.errors));
  const missingModules = structuredClone(logicFixture);
  delete missingModules.cases[0].modules;
  assert.equal(validate(missingModules), false);

  const textFixture = {
    specVersion: 'v1',
    name: 'textCase',
    suite: 'text-expressions',
    cases: [
      {
        id: 'text-01',
        text: '1 + 2',
        expect: { kind: 'canonical', ast: { kind: 'op', op: 'add', args: [{ kind: 'literal', value: 1 }, { kind: 'literal', value: 2 }] } },
      },
    ],
  };
  assert.equal(validate(textFixture), true, ajv.errorsText(validate.errors));
  const tooLong = structuredClone(textFixture);
  tooLong.cases[0].text = 'x'.repeat(4097);
  assert.equal(validate(tooLong), false, 'expression text is capped at 4096 characters');
  const empty = structuredClone(textFixture);
  empty.cases[0].text = '';
  assert.equal(validate(empty), false);
});

test('conformance schema keeps wrapper specVersion out of documents', () => {
  const fixture = {
    specVersion: 'v1',
    name: 'docCase',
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
  assert.equal(validate({ ...fixture, specVersion: 'v2' }), false);
  const docWithSpecVersion = {
    specVersion: 'v1',
    name: 'docCase',
    suite: 'document',
    cases: [
      {
        id: 'doc-02',
        document: { name: 'mini', specVersion: 'v1', root: { type: 'ui/text' } },
        expect: { kind: 'valid' },
      },
    ],
  };
  assert.equal(
    validate(docWithSpecVersion),
    true,
    'the wrapper treats the case document as opaque; ui-json schema rejects in-document markers',
  );
});
