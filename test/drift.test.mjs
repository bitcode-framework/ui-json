import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaDir = path.join(root, 'schema', 'v1');
const FILES = [
  'ui-json',
  'logic',
  'component-manifest',
  'router',
  'profile',
  'render-plan',
  'conformance',
];

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

function collectRefs(node, out) {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, out);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string') out.push(value);
      else collectRefs(value, out);
    }
  }
}

test('shared $defs are byte-identical wherever they appear (no drift across self-contained schemas)', () => {
  const defsByName = new Map();
  for (const name of FILES) {
    const schema = readJson(path.join(schemaDir, `${name}.schema.json`));
    for (const [defName, def] of Object.entries(schema.$defs || {})) {
      if (!defsByName.has(defName)) defsByName.set(defName, []);
      defsByName.get(defName).push({ file: name, def });
    }
  }
  let shared = 0;
  for (const [defName, entries] of defsByName) {
    if (entries.length < 2) continue;
    shared += 1;
    const first = JSON.stringify(entries[0].def);
    for (const entry of entries.slice(1)) {
      assert.equal(
        JSON.stringify(entry.def),
        first,
        `$defs.${defName} differs between ${entries[0].file} and ${entry.file}`,
      );
    }
  }
  assert.ok(shared >= 30, `expected shared defs across schemas, got ${shared}`);
});

test('every $ref is local and resolves inside its own schema (schemas are self-contained)', () => {
  for (const name of FILES) {
    const schema = readJson(path.join(schemaDir, `${name}.schema.json`));
    const refs = [];
    collectRefs(schema, refs);
    assert.ok(refs.length > 0, `${name} has refs`);
    for (const ref of refs) {
      assert.ok(ref.startsWith('#/$defs/'), `${name}: non-local $ref ${ref}`);
      const defName = ref.slice('#/$defs/'.length);
      assert.ok(
        schema.$defs && Object.hasOwn(schema.$defs, defName),
        `${name}: unresolved $ref ${ref}`,
      );
    }
  }
});

test('schema directory contains exactly the seven v1 schema files', () => {
  const files = readdirSync(schemaDir).filter((f) => f.endsWith('.json')).sort();
  assert.deepEqual(files, [
    'component-manifest.schema.json',
    'conformance.schema.json',
    'logic.schema.json',
    'profile.schema.json',
    'render-plan.schema.json',
    'router.schema.json',
    'ui-json.schema.json',
  ]);
  for (const f of files) assert.ok(statSync(path.join(schemaDir, f)).size > 0);
});
