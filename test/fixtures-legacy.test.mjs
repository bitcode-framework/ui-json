import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const conformanceDir = path.join(root, 'conformance');
const expressionsDir = path.join(conformanceDir, 'expressions');

const LEGACY_FIXTURES = {
  'aggregation.json': {
    sha256: '690afa9b71069d2c7021c6b0cb80e3bada79a87b51493ebd868bcb7aa4d6e754',
    cases: 12,
  },
  'comparisons.json': {
    sha256: '7556ea55353c3b62d4893e71af6589af6ec6f184a6d5fe37162f8b8e06d19a00',
    cases: 14,
  },
  'dates.json': {
    sha256: 'f69b2a54bdc3b06d926098e194775689c208a5346207c418fd3545ed013a95fe',
    cases: 14,
  },
  'errors.json': {
    sha256: 'df587aeb92b4c79039167ef4552a3c29014c5c2d79b809e49768cefa618a088d',
    cases: 18,
  },
  'functions.json': {
    sha256: '4a67e143d45f0b90e2ea32333499d0d51a505c87809a200326b6e2be56aa3951',
    cases: 21,
  },
  'null-propagation.json': {
    sha256: 'fa2b02ae9777f2fe5d3a90e2c64a2b0acd0f9f53fd7eb13ef622a7ffe3ef1538',
    cases: 11,
  },
  'paths.json': {
    sha256: '5af30cc3b393904ee57d00640cabb1b60b8b288217811ac305f809d2678bdd27',
    cases: 12,
  },
  'permission-denial.json': {
    sha256: '7ea8c64efab97dadcddba3da3c784404c4466373bce1a67236ca74de7f439159',
    cases: 10,
  },
  'strings-lists.json': {
    sha256: 'c170a809f9070bb11d1859cf9f06f22b90e69d7c3a0b7ac454a6d202218657af',
    cases: 10,
  },
};

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const CASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

test('the 9 legacy expression fixtures are present byte-identically (9/9 sha256 parity)', () => {
  let totalCases = 0;
  for (const [name, expected] of Object.entries(LEGACY_FIXTURES)) {
    const file = path.join(expressionsDir, name);
    assert.ok(existsSync(file), `missing legacy fixture ${name}`);
    assert.equal(sha256(file), expected.sha256, `${name} drifted from the legacy source bytes`);
    const fixture = readJson(file);
    assert.equal(Object.hasOwn(fixture, 'specVersion'), false, `${name} must remain a legacy fixture`);
    assert.equal(fixture.cases.length, expected.cases, `${name} case count`);
    totalCases += fixture.cases.length;
  }
  assert.equal(Object.keys(LEGACY_FIXTURES).length, 9);
  assert.equal(totalCases, 122);
});

test('legacy fixture case ids are valid and unique per file', () => {
  const seenGlobal = new Map();
  for (const name of Object.keys(LEGACY_FIXTURES)) {
    const fixture = readJson(path.join(expressionsDir, name));
    const seen = new Set();
    for (const item of fixture.cases) {
      assert.match(item.id, CASE_ID_RE, `${name}: ${item.id}`);
      assert.equal(seen.has(item.id), false, `${name}: duplicate case id ${item.id}`);
      seen.add(item.id);
      if (seenGlobal.has(item.id)) {
        assert.fail(`${item.id} is defined in both ${seenGlobal.get(item.id)} and ${name}`);
      }
      seenGlobal.set(item.id, name);
    }
  }
  assert.equal(seenGlobal.size, 122);
});

test('manifest registers all 9 legacy fixtures, sample, and the new v1 fixtures', () => {
  const manifest = readJson(path.join(conformanceDir, 'manifest.json'));
  const expressionsSuite = manifest.suites.find((suite) => suite.suite === 'expressions');
  assert.ok(expressionsSuite, 'expressions suite listed');
  const listed = expressionsSuite.fixtures;
  for (const name of Object.keys(LEGACY_FIXTURES)) {
    assert.ok(listed.includes(`expressions/${name}`), `manifest missing expressions/${name}`);
  }
  assert.ok(listed.includes('expressions/sample.json'));
  assert.ok(listed.includes('expressions/core-edge.json'));
  assert.ok(listed.includes('expressions/core-lambda.json'));
  assert.ok(listed.includes('expressions/core-format.json'));
  assert.equal(listed.length, 13);

  const onDisk = readdirSync(expressionsDir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => `expressions/${name}`)
    .sort();
  assert.deepEqual([...listed].sort(), onDisk, 'manifest and expressions fixture directory must agree');
});

test('new core fixtures are v1, schema-valid, and contain no legacy-only sentinel', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const schema = readJson(path.join(root, 'schema', 'v1', 'conformance.schema.json'));
  const validate = ajv.compile(schema);

  const expectedCounts = { 'core-edge.json': 45, 'core-lambda.json': 31, 'core-format.json': 13 };
  for (const [name, count] of Object.entries(expectedCounts)) {
    const file = path.join(expressionsDir, name);
    const fixture = readJson(file);
    assert.equal(validate(fixture), true, `${name}: ${ajv.errorsText(validate.errors)}`);
    assert.equal(fixture.specVersion, 'v1', name);
    assert.equal(fixture.suite, 'expressions', name);
    assert.equal(fixture.cases.length, count, name);
    const text = readFileSync(file, 'utf8');
    assert.equal(text.includes('__IGNORE__'), false, `${name} must not use the legacy sentinel`);
    for (const item of fixture.cases) {
      assert.match(item.id, CASE_ID_RE, `${name}: ${item.id}`);
      assert.ok(item.id.startsWith('core-'), `${name}: ${item.id} must carry the core- prefix`);
    }
  }
});

test('core-edge keeps the negative host-global path case (window.location -> EXPR_PATH_MALFORMED)', () => {
  const fixture = readJson(path.join(expressionsDir, 'core-edge.json'));
  const caseItem = fixture.cases.find((item) => item.id === 'core-path-global-access');
  assert.ok(caseItem, 'core-path-global-access exists');
  assert.equal(caseItem.expr.kind, 'path');
  assert.equal(caseItem.expr.path, 'window.location');
  assert.equal(caseItem.expect.kind, 'error');
  assert.equal(caseItem.expect.code, 'EXPR_PATH_MALFORMED');
});

test('total expression conformance case count is 122 legacy + 3 sample + 45 core-edge + 31 core-lambda + 13 core-format', () => {
  let total = 0;
  for (const name of [
    ...Object.keys(LEGACY_FIXTURES),
    'sample.json',
    'core-edge.json',
    'core-lambda.json',
    'core-format.json',
  ]) {
    total += readJson(path.join(expressionsDir, name)).cases.length;
  }
  assert.equal(total, 214);
});

test('.gitattributes accepts CRLF line endings in legacy expression fixtures for whitespace checks', () => {
  const attrs = readFileSync(path.join(root, '.gitattributes'), 'utf8');
  assert.match(
    attrs,
    /^conformance\/expressions\/\*\.json\s+whitespace=cr-at-eol\s*$/m,
    '.gitattributes must keep legacy CRLF fixtures out of trailing-whitespace failures',
  );
});
