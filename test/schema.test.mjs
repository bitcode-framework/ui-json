import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaDir = path.join(root, 'schema', 'v1');
const SCHEMA_NAMES = ['ui-json', 'logic', 'render-plan', 'profile', 'conformance'];
const DIR_TO_SCHEMA = {
  'ui-json': 'ui-json',
  logic: 'logic',
  profile: 'profile',
  'render-plan': 'render-plan',
  conformance: 'conformance',
};

const ajv = new Ajv2020({ strict: false, allErrors: true });
const validators = {};

for (const name of SCHEMA_NAMES) {
  const schema = JSON.parse(readFileSync(path.join(schemaDir, `${name}.schema.json`), 'utf8'));
  validators[name] = ajv.compile(schema);
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const validate = (schemaName, value) => validators[schemaName](value);

test('schemas declare draft 2020-12 meta, documented $id base, and compile', () => {
  for (const name of SCHEMA_NAMES) {
    const schema = readJson(path.join(schemaDir, `${name}.schema.json`));
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema', name);
    assert.ok(
      schema.$id.startsWith('https://bitcode-framework.github.io/ui-json/schema/v1/'),
      `${name}: $id base`,
    );
    assert.ok(schema.$defs && Object.keys(schema.$defs).length > 0, `${name}: $defs`);
    assert.equal(typeof validators[name], 'function');
  }
});

test('positive examples validate against their schema', () => {
  for (const [dirName, schemaName] of Object.entries(DIR_TO_SCHEMA)) {
    const dir = path.join(root, 'examples', 'positive', dirName);
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    assert.ok(files.length > 0, `positive/${dirName} has examples`);
    for (const file of files) {
      const doc = readJson(path.join(dir, file));
      assert.equal(
        validate(schemaName, doc),
        true,
        `${dirName}/${file}: ${ajv.errorsText(validators[schemaName].errors)}`,
      );
    }
  }
});

test('schema-negative examples are rejected', () => {
  let count = 0;
  for (const [dirName, schemaName] of Object.entries(DIR_TO_SCHEMA)) {
    const dir = path.join(root, 'examples', 'negative', dirName);
    if (!existsSync(dir)) continue;
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    for (const file of files) {
      const doc = readJson(path.join(dir, file));
      assert.equal(validate(schemaName, doc), false, `${dirName}/${file} should be rejected`);
      count += 1;
    }
  }
  assert.ok(count >= 19, `expected at least 19 schema negatives, got ${count}`);
});

test('ui-json documents reject in-document markers and the legacy profile field', () => {
  const base = { name: 'mini', blocks: [{ blockId: 'ui.text', props: { textKey: 'ui.x' } }] };
  assert.equal(validate('ui-json', base), true);
  assert.equal(validate('ui-json', { ...base, $schema: 'x' }), false);
  assert.equal(validate('ui-json', { ...base, schema_version: 'v1' }), false);
  assert.equal(validate('ui-json', { ...base, profile: 'web' }), false);
  assert.equal(validate('ui-json', { ...base, blocks: [] }), false);
});

test('uses pins are required for cross-module paths and optional for local paths', () => {
  const docWithUses = (entry) => ({
    name: 'uses-check',
    uses: { pricing: entry },
    blocks: [{ blockId: 'ui.text', props: { textKey: 'ui.x' } }],
  });
  assert.equal(validate('ui-json', docWithUses({ path: 'pricing' })), true);
  assert.equal(
    validate('ui-json', docWithUses({ path: 'pricing', version: '1.2.3', sha256: 'a'.repeat(64) })),
    true,
  );
  assert.equal(validate('ui-json', docWithUses({ path: 'crm::pricing' })), false);
  assert.equal(validate('ui-json', docWithUses({ path: 'crm::pricing', version: '1.2.3' })), false);
  assert.equal(
    validate('ui-json', docWithUses({ path: 'crm::pricing', version: '1.2.3', sha256: 'A'.repeat(64) })),
    false,
  );
  assert.equal(validate('ui-json', docWithUses({ path: '../escape' })), false);
  assert.equal(
    validate('ui-json', {
      name: 'shadow',
      uses: { values: { path: 'pricing' } },
      blocks: [{ blockId: 'ui.text' }],
    }),
    false,
  );
});

test('logic Layer P rejects callAction and Layer H accepts it', () => {
  const moduleWith = (kind, body) => ({
    version: '1.0.0',
    exports: { x: { kind, params: [], body } },
  });
  const callAction = {
    kind: 'callAction',
    action: { type: 'operation', name: 'sales.placeOrder' },
    result: 'placed',
  };
  const ret = { kind: 'return', value: { kind: 'literal', value: null } };
  assert.equal(validate('logic', moduleWith('pure', [callAction, ret])), false);
  assert.equal(validate('logic', moduleWith('handler', [callAction, ret])), true);
  assert.equal(validate('logic', moduleWith('pure', [{ kind: 'while', test: { kind: 'literal', value: true }, then: [] }])), false);
  assert.equal(validate('logic', moduleWith('handler', [{ kind: 'try', body: [], catch: [] }])), false);
});

test('profile conditionals enforce rawHtml and Layer H caps', () => {
  const manifest = (profile, overrides = {}) => ({
    profile,
    capabilities: { blocks: ['ui.text'], rawHtml: false, layerH: true, actions: [], ...overrides },
  });
  assert.equal(validate('profile', manifest('web', { rawHtml: true })), true);
  assert.equal(validate('profile', manifest('web-ssr', { layerH: false })), true);
  assert.equal(validate('profile', manifest('web-ssr', { layerH: true })), false);
  assert.equal(validate('profile', manifest('web-ssr', { layerH: false, rawHtml: true })), false);
  assert.equal(validate('profile', manifest('flutter', { rawHtml: false })), true);
  assert.equal(validate('profile', manifest('flutter', { rawHtml: true })), false);
  assert.equal(validate('profile', manifest('email')), false);
});

test('render-plan accepts the positive plan and rejects unknown plan kinds', () => {
  const plan = readJson(path.join(root, 'examples', 'positive', 'render-plan', 'page-plan.json'));
  assert.equal(validate('render-plan', plan), true);
  assert.equal(
    validate('render-plan', { profile: 'web', root: { kind: 'mystery', key: 'k' } }),
    false,
  );
  assert.equal(validate('render-plan', { profile: 'email', root: { kind: 'hidden', key: 'k', reason: 'literal' } }), false);
});

test('conformance wrapper rejects malformed expectations', () => {
  const fixture = readJson(path.join(root, 'examples', 'positive', 'conformance', 'sample-fixture.json'));
  assert.equal(validate('conformance', fixture), true);
  assert.equal(
    validate('conformance', {
      name: 'bad',
      cases: [{ id: 'bad-01', expr: { kind: 'literal', value: 1 }, scope: {}, expect: { kind: 'error' } }],
    }),
    false,
  );
  assert.equal(validate('conformance', { name: 'bad', cases: [] }), false);
  assert.equal(validate('conformance', { name: 'bad', cases: [{ id: 'x', expr: { kind: 'literal', value: 1 }, scope: {}, expect: { kind: 'value' } }] }), false);
});

test('render-plan elementPlan keeps props and inputs separate and requires exactly one variant (B3, m1)', () => {
  const baseNode = {
    kind: 'element',
    key: 'ui.text:0',
    blockId: 'ui.text',
    props: { value: 'static', labelKey: 'ui.label' },
    inputs: { value: 'evaluated' },
  };
  assert.equal(
    validate('render-plan', { profile: 'web', root: baseNode }),
    true,
    ajv.errorsText(validators['render-plan'].errors),
  );
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: { kind: 'element', key: 'k', blockId: 'ui.text', componentRef: 'components@field/text' },
    }),
    false,
  );
  assert.equal(
    validate('render-plan', { profile: 'web', root: { kind: 'element', key: 'k' } }),
    false,
    'neither blockId nor componentRef is rejected',
  );
  assert.equal(
    validate('render-plan', { profile: 'web', root: { ...baseNode, inputs: [] } }),
    false,
    'inputs must be an object',
  );
});

test('render-plan repeatItem.key is a non-empty string (M4)', () => {
  const planWithKey = (key) => ({
    profile: 'web',
    root: {
      kind: 'repeat',
      key: 'r:0',
      items: [{ key, index: 0, node: { kind: 'hidden', key: 'r:0.0', reason: 'literal' } }],
    },
  });
  assert.equal(validate('render-plan', planWithKey('row-1')), true);
  assert.equal(validate('render-plan', planWithKey('0')), true);
  assert.equal(validate('render-plan', planWithKey(1)), false);
  assert.equal(validate('render-plan', planWithKey('')), false);
});

test('value-or-expression rejects malformed expression-like objects while literal positions stay literal (M5, O1)', () => {
  const doc = (node, extra = {}) => ({ name: 'vexpr-probe', blocks: [{ blockId: 'ui.text', ...node }], ...extra });
  assert.equal(validate('ui-json', doc({ inputs: { value: { kind: 'path' } } })), false);
  assert.equal(validate('ui-json', doc({ inputs: { value: { kind: 'op', op: 'add' } } })), false);
  assert.equal(validate('ui-json', doc({ inputs: { value: { kind: 'path', path: 'values.x' } } })), true);
  assert.equal(validate('ui-json', doc({ props: { value: { kind: 'path' } } })), true);
  assert.equal(
    validate('ui-json', doc({ bindings: { values: { a: { kind: 'path' } }, data: { b: { kind: 'op', op: 'add' } } } })),
    true,
  );
  assert.equal(
    validate('ui-json', {
      name: 'vexpr-probe',
      inputs: { value: { type: 'string', default: { kind: 'path' } } },
      blocks: [{ blockId: 'ui.text' }],
    }),
    true,
  );
  assert.equal(
    validate('ui-json', doc({ visible: { kind: 'path' } })),
    false,
    'visible is an expression position, not literal JSON',
  );
  assert.equal(
    validate('ui-json', doc({ visible: { kind: 'op', op: 'xor', args: [] } })),
    true,
    'operator membership is semantic, not schema-enumerated (O1)',
  );
});

test('profile schema rejects rawHtml in blocks and handler/ref actions when layerH is false (m2)', () => {
  const manifest = (overrides = {}) => ({
    profile: 'web',
    capabilities: { blocks: ['ui.text'], rawHtml: false, layerH: true, actions: [], ...overrides },
  });
  assert.equal(validate('profile', manifest({ rawHtml: true })), true);
  assert.equal(validate('profile', manifest({ blocks: ['ui.text', 'rawHtml'], rawHtml: true })), false);
  assert.equal(validate('profile', manifest({ layerH: false, actions: ['local', 'url', 'model', 'operation'] })), true);
  assert.equal(validate('profile', manifest({ layerH: false, actions: ['handler'] })), false);
  assert.equal(validate('profile', manifest({ layerH: false, actions: ['ref'] })), false);
  assert.equal(validate('profile', manifest({ layerH: true, actions: ['handler', 'ref'] })), true);
});

test('path grammar schema probes match the evaluator roots/indices/forbidden segments (O4)', () => {
  const docWithPath = (pathValue) => ({
    name: 'path-probe',
    blocks: [{ blockId: 'ui.text', visible: { kind: 'path', path: pathValue } }],
  });
  for (const okPath of [
    'values.x',
    'data.items[0].name',
    'data.items[007].name',
    '$parent[$index].name',
    '$root.values.a',
    'args.$label',
    'permissions.facts.canApprove',
    'services.currency',
  ]) {
    assert.equal(validate('ui-json', docWithPath(okPath)), true, `${okPath} should be valid`);
  }
  for (const badPath of [
    '$index',
    'values.',
    'values[-1]',
    'values[1.5]',
    'values["x"]',
    'values.__proto__',
    'values.a.constructor',
    'values.a.prototype',
    'values..a',
    ' values.x',
    'window.x',
  ]) {
    assert.equal(validate('ui-json', docWithPath(badPath)), false, `${badPath} should be rejected`);
  }
});

test('legacy PortableExpressionEnvelope is not a v1 expression (m6) and logic modules reject id (O2)', () => {
  const envelopeDoc = {
    name: 'envelope-probe',
    blocks: [{ blockId: 'ui.text', visible: { schemaVersion: 1, expr: { kind: 'literal', value: 1 } } }],
  };
  assert.equal(validate('ui-json', envelopeDoc), false);

  const logicMod = readJson(path.join(root, 'examples', 'positive', 'logic', 'order-rules.json'));
  assert.equal(validate('logic', logicMod), true);
  assert.equal(validate('logic', { ...logicMod, id: 'order-rules' }), false);

  const moduleWith = (kind, body) => ({ version: '1.0.0', exports: { x: { kind, params: [], body } } });
  assert.equal(validate('logic', moduleWith('handler', [{ kind: 'for', body: [] }])), false);
});

test('slot outlets allow visible but forbid repeat (N3)', () => {
  const slotDoc = (node) => ({ name: 'slot-probe', blocks: [{ slot: 'main', ...node }] });
  const repeat = { items: { kind: 'path', path: 'values.items' } };
  assert.equal(validate('ui-json', slotDoc({})), true);
  assert.equal(validate('ui-json', slotDoc({ visible: true })), true);
  assert.equal(validate('ui-json', slotDoc({ visible: false })), true);
  assert.equal(
    validate('ui-json', slotDoc({ visible: { kind: 'literal', value: true } })),
    true,
    'visible expression on a slot outlet remains allowed',
  );
  assert.equal(validate('ui-json', slotDoc({ repeat })), false);
  assert.equal(
    validate('ui-json', { name: 'block-repeat-probe', blocks: [{ blockId: 'ui.text', repeat }] }),
    true,
    'repeat on blockId/componentRef stays valid',
  );
});
