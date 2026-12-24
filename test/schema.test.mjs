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
