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
  assert.deepEqual([...suiteNames].sort(), [
    'actions',
    'codec',
    'components',
    'data-sources',
    'document',
    'expressions',
    'logic',
    'profiles',
    'render-plan',
    'router',
    'ssr',
    'styles',
    'text-expressions',
  ]);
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

test('expect is a strict per-kind discriminated object across all fifteen kinds', () => {
  const exprFixture = (expect) => ({
    name: 'expectProbe',
    cases: [{ id: 'x1', expr: { kind: 'literal', value: 1 }, scope: {}, expect }],
  });
  const suiteFixture = (suite, caseValue) => ({
    specVersion: 'v1',
    name: 'expectProbe',
    suite,
    cases: [caseValue],
  });
  const docCase = (expect) => ({
    id: 'd1',
    document: { name: 'mini', root: { type: 'ui/text', props: { textKey: 'x' } } },
    expect,
  });
  const plan = { profile: 'web', root: { kind: 'fragment', key: 'fragment:0', children: [{ kind: 'error', key: 'k', diagnostics: [{ code: 'EXPR_PATH_MISSING', message: 'x', severity: 'error', source: 'expression' }] }] } };
  const renderPlanCase = (expect) => ({
    id: 'p1',
    document: { name: 'mini', root: { type: 'ui/text', props: { textKey: 'x' } } },
    profile: 'web',
    scope: {},
    expect,
  });
  const textCase = (expect) => ({ id: 't1', text: '1', expect });
  const ssrCase = (expect) => ({
    id: 's1',
    document: { name: 'mini', root: { type: 'ui/text', props: { textKey: 'x' } } },
    manifest: { profile: 'web-ssr', capabilities: { rawHtml: false, layerH: false, actions: [] } },
    scope: {},
    expect,
  });
  const validCases = [
    [exprFixture({ kind: 'value', value: 1 }), true],
    [exprFixture({ kind: 'error', code: 'EXPR_OP_ARITY', pathPattern: '^op' }), true],
    [exprFixture({ kind: 'denied', reason: 'unauthorized-field' }), true],
    [exprFixture({ kind: 'denied', reason: 'unauthorized-service' }), true],
    [suiteFixture('document', docCase({ kind: 'valid' })), true],
    [suiteFixture('document', docCase({ kind: 'diagnostic', code: 'PROFILE_RAWHTML_UNSUPPORTED', pathPattern: 'root' })), true],
    [suiteFixture('render-plan', renderPlanCase({ kind: 'plan', plan })), true],
    [suiteFixture('render-plan', renderPlanCase({ kind: 'plan', plan, diagnostics: ['UI_I18N_KEY_MISSING'] })), true],
    [suiteFixture('text-expressions', textCase({ kind: 'canonical', ast: { kind: 'literal', value: 1 } })), true],
    [suiteFixture('ssr', ssrCase({ kind: 'ssr', html: '<div></div>' })), true],
    [suiteFixture('ssr', ssrCase({ kind: 'ssr', html: '<div></div>', plan, head: { title: 'x' }, status: 200, snapshot: { values: {} }, diagnostics: ['SSR_RENDER_ERROR'] })), true],
    [suiteFixture('actions', {
      id: 'a1',
      document: { name: 'mini', root: { type: 'ui/button', props: { textKey: 'x' } } },
      profile: 'web',
      scope: {},
      expect: { kind: 'actions', events: [{ type: 'local', ok: true }] },
    }), true],
    [suiteFixture('router', {
      id: 'r1',
      router: { name: 'r', routes: [{ path: '/', to: 'app/home' }] },
      location: { path: '/' },
      expect: {
        kind: 'route',
        name: 'home',
        path: '/',
        params: {},
        query: {},
        matched: ['home'],
        outlet: null,
        head: { title: 'x' },
        status: 200,
        redirect: { path: '/next', replace: true },
        guards: ['allow'],
        keepAlive: [],
        transition: 'fade',
      },
    }), true],
    [suiteFixture('styles', {
      id: 'y1',
      document: { name: 'mini', root: { type: 'ui/text', props: { textKey: 'x' } } },
      profile: 'web',
      scope: {},
      expect: { kind: 'style', style: { base: { padding: 4 } }, path: 'root' },
    }), true],
    [suiteFixture('data-sources', {
      id: 'ds1',
      document: {
        name: 'mini',
        root: { type: 'ui/text', props: { textKey: 'x' } },
        dataSources: { rows: { source: 'values.rows', kind: 'list' } },
      },
      scope: {},
      steps: [{ type: 'mount' }],
      expect: {
        kind: 'trace',
        trace: [{ key: 'rows', status: 'loading', requestId: 1, stale: false, events: ['onStart'] }],
      },
    }), true],
    [suiteFixture('components', {
      id: 'c1',
      manifest: { name: 'ui/card', version: '1.0.0' },
      expect: { kind: 'resolved', resolved: { type: 'ui/card', version: '1.4.1' }, diagnostics: ['UI_VERSION_DEPRECATED'] },
    }), true],
    [suiteFixture('codec', {
      id: 'k1',
      syntax: 'jsonc',
      input: '{}',
      expect: { kind: 'decoded', value: {} },
    }), true],
    [suiteFixture('codec', {
      id: 'k2',
      syntax: 'xml',
      value: { name: 'a' },
      expect: { kind: 'encoded', text: '<ui-document name="a"/>' },
    }), true],
  ];
  for (const [fixture, expected] of validCases) {
    assert.equal(validate(fixture), expected, `${JSON.stringify(fixture.cases[0].expect)}: ${ajv.errorsText(validate.errors)}`);
  }
  const invalidCases = [
    exprFixture({ kind: 'value', value: 1, code: 'EXPR_OP_ARITY' }),
    exprFixture({ kind: 'error', code: 'EXPR_OP_ARITY', value: 1 }),
    exprFixture({ kind: 'denied', reason: 'unauthorized-field', code: 'X' }),
    exprFixture({ kind: 'denied', reason: 'not-a-reason' }),
    exprFixture({ kind: 'valid' }),
    exprFixture({ kind: 'plan', plan }),
    suiteFixture('document', docCase({ kind: 'valid', extra: true })),
    suiteFixture('document', docCase({ kind: 'valid', value: 1 })),
    suiteFixture('document', docCase({ kind: 'diagnostic', code: 'X', value: 1 })),
    suiteFixture('render-plan', renderPlanCase({ kind: 'plan', plan, code: 'X' })),
    suiteFixture('text-expressions', textCase({ kind: 'canonical', ast: { kind: 'literal' } })),
    suiteFixture('ssr', ssrCase({ kind: 'ssr', html: '<div></div>', status: 99 })),
    suiteFixture('ssr', ssrCase({ kind: 'ssr' })),
    suiteFixture('styles', {
      id: 'y2',
      document: { name: 'mini', root: { type: 'ui/text', props: { textKey: 'x' } } },
      expect: { kind: 'style', style: { base: { padding: 4 } }, extra: true },
    }),
    suiteFixture('data-sources', {
      id: 'ds2',
      document: { name: 'mini', root: { type: 'ui/text', props: { textKey: 'x' } } },
      scope: {},
      steps: [{ type: 'mount' }],
      expect: { kind: 'trace', trace: [{ key: 'rows', status: 'bogus' }] },
    }),
    suiteFixture('codec', {
      id: 'k3',
      syntax: 'yaml',
      input: 'a: 1\n',
      value: { a: 1 },
      expect: { kind: 'decoded', value: { a: 1 } },
    }),
  ];
  for (const fixture of invalidCases) {
    assert.equal(validate(fixture), false, `${JSON.stringify(fixture.cases[0].expect)} should be rejected`);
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
  const emailPlan = structuredClone(planFixture);
  emailPlan.cases[0].profile = 'email';
  assert.equal(validate(emailPlan), true, 'email is a v1 profile id');
  const printPlan = structuredClone(planFixture);
  printPlan.cases[0].profile = 'print';
  assert.equal(validate(printPlan), true, 'print is a v1 profile id');
  const badPlan = structuredClone(planFixture);
  badPlan.cases[0].profile = 'web:react';
  assert.equal(validate(badPlan), false, 'profile must be one of the six profile ids');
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
