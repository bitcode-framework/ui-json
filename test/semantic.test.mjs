import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeDocument } from './helpers/semantics.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const semanticDir = path.join(root, 'examples', 'negative', 'semantic');
const positiveUiJson = path.join(root, 'examples', 'positive', 'ui-json');
const positiveProfiles = path.join(root, 'examples', 'positive', 'profile');
const positiveLogic = path.join(root, 'examples', 'positive', 'logic');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
const uiJsonSchema = readJson(path.join(root, 'schema', 'v1', 'ui-json.schema.json'));
const validateUiJson = ajv.compile(uiJsonSchema);

test('semantic negative examples are schema-valid and trigger the expected semantic diagnostics', () => {
  const caseDirs = readdirSync(semanticDir).sort();
  assert.ok(caseDirs.length >= 8, `expected semantic negative cases, got ${caseDirs.length}`);
  for (const dirName of caseDirs) {
    const dir = path.join(semanticDir, dirName);
    const meta = readJson(path.join(dir, 'case.json'));
    const doc = readJson(path.join(dir, meta.document || 'document.json'));
    assert.equal(
      validateUiJson(doc),
      true,
      `${dirName}: semantic-negative document must be schema-valid (${ajv.errorsText(validateUiJson.errors)})`,
    );
    const manifest = meta.profile ? readJson(path.join(positiveProfiles, `${meta.profile}.json`)) : null;
    const modules = {};
    for (const [modulePath, relFile] of Object.entries(meta.modules || {})) {
      modules[modulePath] = readJson(path.join(dir, relFile));
    }
    const findings = analyzeDocument(doc, { manifest, modules });
    const codes = [...new Set(findings.map((f) => f.code))].sort();
    assert.deepEqual(codes, [...meta.expect].sort(), `${dirName}: findings=${JSON.stringify(findings)}`);
  }
});

test('positive ui-json documents produce no semantic findings against the web profile', () => {
  const manifest = readJson(path.join(positiveProfiles, 'web.json'));
  const modules = { 'logic/order-rules': readJson(path.join(positiveLogic, 'order-rules.json')) };
  for (const file of ['page-form.json', 'component-fragment.json']) {
    const doc = readJson(path.join(positiveUiJson, file));
    assert.equal(validateUiJson(doc), true, `${file} schema-valid`);
    const findings = analyzeDocument(doc, { manifest, modules });
    assert.deepEqual(findings, [], `${file}: ${JSON.stringify(findings)}`);
  }
});

test('semantic checker flags repeat on a slot outlet and allows visible on a slot (N3)', () => {
  const bad = {
    name: 'slot-repeat',
    blocks: [{ slot: 'main', repeat: { items: { kind: 'path', path: 'values.items' } } }],
  };
  const badCodes = [...new Set(analyzeDocument(bad).map((f) => f.code))];
  assert.deepEqual(badCodes, ['UI_SLOT_REPEAT_FORBIDDEN']);
  const ok = { name: 'slot-visible', blocks: [{ slot: 'main', visible: { kind: 'literal', value: true } }] };
  assert.deepEqual(analyzeDocument(ok), []);
});

test('semantic checker covers the Layer H profile capability contract', () => {
  const doc = readJson(path.join(positiveUiJson, 'page-form.json'));
  const webSsr = readJson(path.join(positiveProfiles, 'web-ssr.json'));
  const modules = { 'logic/order-rules': readJson(path.join(positiveLogic, 'order-rules.json')) };
  const codes = new Set(
    analyzeDocument(doc, { manifest: webSsr, modules }).map((f) => f.code),
  );
  assert.ok(codes.has('PROFILE_LAYER_H_UNSUPPORTED'));
  assert.ok(codes.has('PROFILE_ACTION_UNSUPPORTED'));
  assert.ok(codes.has('PROFILE_COMPONENT_UNSUPPORTED'));
});
