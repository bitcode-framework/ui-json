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
const positiveManifests = path.join(root, 'examples', 'positive', 'component-manifest');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
const uiJsonSchema = readJson(path.join(root, 'schema', 'v1', 'ui-json.schema.json'));
const validateUiJson = ajv.compile(uiJsonSchema);

function loadAllManifests() {
  const manifests = {};
  for (const file of readdirSync(positiveManifests)) {
    if (!file.endsWith('.json')) continue;
    const manifest = readJson(path.join(positiveManifests, file));
    manifests[manifest.type] = manifest;
  }
  return manifests;
}

function loadAllLogicModules() {
  const modules = {};
  for (const file of readdirSync(positiveLogic)) {
    if (!file.endsWith('.json')) continue;
    modules[`logic/${file.replace(/\.json$/, '')}`] = readJson(path.join(positiveLogic, file));
  }
  return modules;
}

test('semantic negative examples are schema-valid and trigger the expected semantic diagnostics', () => {
  const caseDirs = readdirSync(semanticDir).sort();
  assert.ok(caseDirs.length >= 20, `expected semantic negative cases, got ${caseDirs.length}`);
  for (const dirName of caseDirs) {
    const dir = path.join(semanticDir, dirName);
    const meta = readJson(path.join(dir, 'case.json'));
    const doc = readJson(path.join(dir, meta.document || 'document.json'));
    assert.equal(
      validateUiJson(doc),
      true,
      `${dirName}: semantic-negative document must be schema-valid (${ajv.errorsText(validateUiJson.errors)})`,
    );
    let manifest = null;
    if (meta.manifest) manifest = readJson(path.join(dir, meta.manifest));
    else if (meta.profile) manifest = readJson(path.join(positiveProfiles, `${meta.profile}.json`));
    const modules = {};
    for (const [modulePath, relFile] of Object.entries(meta.modules || {})) {
      modules[modulePath] = readJson(path.join(dir, relFile));
    }
    const manifests = {};
    for (const [type, relFile] of Object.entries(meta.manifests || {})) {
      manifests[type] = readJson(path.join(dir, relFile));
    }
    const findings = analyzeDocument(doc, { manifest, modules, manifests });
    const codes = [...new Set(findings.map((f) => f.code))].sort();
    assert.deepEqual(codes, [...meta.expect].sort(), `${dirName}: findings=${JSON.stringify(findings)}`);
  }
});

test('positive ui-json documents produce no semantic findings against the web profile', () => {
  const manifest = readJson(path.join(positiveProfiles, 'web.json'));
  const modules = loadAllLogicModules();
  const manifests = loadAllManifests();
  const files = readdirSync(positiveUiJson).filter((file) => file.endsWith('.json')).sort();
  assert.ok(files.length >= 18, `expected positive ui-json examples, got ${files.length}`);
  for (const file of files) {
    const doc = readJson(path.join(positiveUiJson, file));
    assert.equal(validateUiJson(doc), true, `${file} schema-valid`);
    const findings = analyzeDocument(doc, { manifest, modules, manifests });
    assert.deepEqual(findings, [], `${file}: ${JSON.stringify(findings)}`);
  }
});

test('semantic checker flags $slot inside $for but allows a declared slot outlet outside loops', () => {
  const bad = {
    name: 'slot-repeat',
    state: { rows: [] },
    slots: { row: {} },
    root: { $for: 'values.rows', children: { $slot: 'row' } },
  };
  assert.equal(
    validateUiJson(bad),
    true,
    `slot-repeat probe must be schema-valid (${ajv.errorsText(validateUiJson.errors)})`,
  );
  const badCodes = [...new Set(analyzeDocument(bad).map((f) => f.code))];
  assert.deepEqual(badCodes, ['UI_SLOT_REPEAT_FORBIDDEN']);

  const ok = {
    name: 'slot-root',
    slots: { main: { fallback: { type: 'ui/text', props: { textKey: 'x' } } } },
    root: { $slot: 'main' },
  };
  assert.equal(
    validateUiJson(ok),
    true,
    `slot-root probe must be schema-valid (${ajv.errorsText(validateUiJson.errors)})`,
  );
  assert.deepEqual(analyzeDocument(ok), []);
});

test('semantic checker locks style token namespaces and profile style capability gating', () => {
  const web = readJson(path.join(positiveProfiles, 'web.json'));
  const reactNative = readJson(path.join(positiveProfiles, 'react-native.json'));

  const mismatch = {
    name: 'style-token-namespace-mismatch',
    root: {
      type: 'ui/text',
      props: { textKey: 'probe.text' },
      style: { padding: { $token: 'color.primary' } },
    },
  };
  assert.equal(validateUiJson(mismatch), true, ajv.errorsText(validateUiJson.errors));
  assert.deepEqual(
    [...new Set(analyzeDocument(mismatch, { manifest: web }).map((f) => f.code))],
    ['STYLE_VALUE_INVALID'],
  );

  const visibility = {
    name: 'profile-style-visibility',
    root: {
      type: 'ui/text',
      props: { textKey: 'probe.text' },
      style: { visibility: 'hidden' },
    },
  };
  assert.equal(validateUiJson(visibility), true, ajv.errorsText(validateUiJson.errors));
  assert.deepEqual(
    [...new Set(analyzeDocument(visibility, { manifest: reactNative }).map((f) => f.code))],
    ['PROFILE_STYLE_UNSUPPORTED'],
  );
  assert.deepEqual(analyzeDocument(visibility, { manifest: web }), []);

  const stateLayer = {
    name: 'profile-style-state',
    root: {
      type: 'ui/text',
      props: { textKey: 'probe.text' },
      style: { states: { focus: { color: { $token: 'color.primary' } } } },
    },
  };
  assert.equal(validateUiJson(stateLayer), true, ajv.errorsText(validateUiJson.errors));
  const limited = {
    profile: 'web',
    capabilities: {
      rawHtml: true,
      layerH: true,
      actions: ['local'],
      styles: { reactive: true, states: ['hover'], breakpoints: ['sm'] },
    },
  };
  assert.deepEqual(
    [...new Set(analyzeDocument(stateLayer, { manifest: limited }).map((f) => f.code))],
    ['PROFILE_STYLE_UNSUPPORTED'],
  );
  assert.deepEqual(analyzeDocument(stateLayer, { manifest: web }), []);
});

test('semantic checker covers profile capability gating against web-ssr', () => {
  const modules = loadAllLogicModules();
  const manifests = loadAllManifests();
  const webSsr = readJson(path.join(positiveProfiles, 'web-ssr.json'));

  const pageForm = readJson(path.join(positiveUiJson, 'page-form.json'));
  const pageCodes = new Set(
    analyzeDocument(pageForm, { manifest: webSsr, modules, manifests }).map((f) => f.code),
  );
  assert.ok(pageCodes.has('PROFILE_ACTION_UNSUPPORTED'));

  const rawHtml = readJson(path.join(positiveUiJson, 'raw-html-web.json'));
  const rawCodes = new Set(
    analyzeDocument(rawHtml, { manifest: webSsr, modules, manifests }).map((f) => f.code),
  );
  assert.ok(rawCodes.has('PROFILE_RAWHTML_UNSUPPORTED'));
});

test('semantic checker flags ui/raw-html non-static asset/src and allows a static source', () => {
  const web = readJson(path.join(positiveProfiles, 'web.json'));
  const wrapped = {
    name: 'rawhtml-non-static',
    state: { asset: 'hero' },
    root: { type: 'ui/raw-html', props: { asset: { $expr: 'values.asset' } } },
  };
  assert.equal(validateUiJson(wrapped), true, ajv.errorsText(validateUiJson.errors));
  assert.deepEqual(
    [...new Set(analyzeDocument(wrapped, { manifest: web }).map((f) => f.code))],
    ['UI_RAWHTML_SOURCE_INVALID'],
  );

  const staticAsset = {
    name: 'rawhtml-static',
    root: { type: 'ui/raw-html', props: { asset: 'hero' } },
  };
  assert.equal(validateUiJson(staticAsset), true, ajv.errorsText(validateUiJson.errors));
  assert.deepEqual(analyzeDocument(staticAsset, { manifest: web }), []);
});
