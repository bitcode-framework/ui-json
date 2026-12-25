import Ajv2020 from 'ajv/dist/2020.js';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaDir = path.join(root, 'schema', 'v1');

const SCHEMAS = ['ui-json', 'logic', 'component-manifest', 'router', 'profile', 'render-plan', 'conformance'];
const POSITIVE_DIRS = {
  'ui-json': 'ui-json',
  logic: 'logic',
  'component-manifest': 'component-manifest',
  router: 'router',
  profile: 'profile',
  'render-plan': 'render-plan',
  conformance: 'conformance',
};

const ajv = new Ajv2020({ strict: false, allErrors: true });
/** @type {Record<string, import('ajv').ValidateFunction>} */
const validators = {};

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function fail(message) {
  console.error(`FAIL ${message}`);
  process.exitCode = 1;
}

for (const name of SCHEMAS) {
  const file = path.join(schemaDir, `${name}.schema.json`);
  const schema = readJson(file);
  if (schema.$schema !== 'https://json-schema.org/draft/2020-12/schema') {
    fail(`${name}: $schema is not draft 2020-12`);
  }
  if (!String(schema.$id || '').startsWith('https://bitcode-framework.github.io/ui-json/schema/v1/')) {
    fail(`${name}: $id does not use the documented base`);
  }
  validators[name] = ajv.compile(schema);
}

let positiveValid = 0;
let negativeRejected = 0;

for (const [schemaName, dirName] of Object.entries(POSITIVE_DIRS)) {
  const dir = path.join(root, 'examples', 'positive', dirName);
  for (const entry of readdirSync(dir).sort()) {
    const file = path.join(dir, entry);
    if (!entry.endsWith('.json') || !statSync(file).isFile()) continue;
    const doc = readJson(file);
    if (!validators[schemaName](doc)) {
      fail(`${path.relative(root, file)} invalid against ${schemaName}: ${ajv.errorsText(validators[schemaName].errors)}`);
    } else {
      positiveValid += 1;
    }
  }
}

for (const [schemaName, dirName] of Object.entries(POSITIVE_DIRS)) {
  const dir = path.join(root, 'examples', 'negative', dirName);
  let entries = [];
  try {
    entries = readdirSync(dir).sort();
  } catch {
    entries = [];
  }
  for (const entry of entries) {
    const file = path.join(dir, entry);
    if (!entry.endsWith('.json') || !statSync(file).isFile()) continue;
    const doc = readJson(file);
    if (validators[schemaName](doc)) {
      fail(`${path.relative(root, file)} unexpectedly valid against ${schemaName}`);
    } else {
      negativeRejected += 1;
    }
  }
}

if (process.exitCode) {
  console.error('validate-schema: FAILED');
} else {
  console.log(
    `validate-schema: ${SCHEMAS.length} schemas compiled (draft 2020-12); ${positiveValid} positive examples valid; ${negativeRejected} schema-negative examples rejected; OK`,
  );
}
