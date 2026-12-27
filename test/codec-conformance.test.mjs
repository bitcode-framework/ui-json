import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runConformance } from '../src/conformance/index.ts';
import { createConformanceCodecs } from '../packages/cli/src/codecs.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));

function loadRealFixtures() {
  const manifest = readJson('conformance/manifest.json');
  const fixtures = {};
  for (const suite of manifest.suites) {
    for (const rel of suite.fixtures) {
      fixtures[rel] = readJson(path.join('conformance', rel));
    }
  }
  return { manifest, fixtures };
}

function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

test('runner executes the codec suite through injected codecs: 13 suites, 864 passed, 0 failed, 0 skipped', async () => {
  const { manifest, fixtures } = loadRealFixtures();
  const calls = { decode: [], encode: [] };
  const real = createConformanceCodecs();
  const codecs = {
    decode(syntax, text) {
      calls.decode.push(syntax);
      return real.decode(syntax, text);
    },
    encode(syntax, value) {
      calls.encode.push(syntax);
      return real.encode(syntax, value);
    },
  };
  const report = await runConformance({ manifest, fixtures }, { codecs });

  assert.equal(report.ok, true, JSON.stringify({ fatal: report.fatal, failures: report.failures }));
  assert.deepEqual(report.fatal, []);
  assert.deepEqual(report.failures, []);
  assert.equal(report.suites.length, 13);
  assert.equal(report.totalCases, 864);
  assert.equal(report.totalPassed, 864);
  assert.equal(report.totalFailed, 0);
  assert.equal(report.totalSkipped, 0);

  const codec = report.suites.find((suite) => suite.suite === 'codec');
  assert.ok(codec);
  assert.equal(codec.status, 'implemented');
  assert.equal(codec.cases, 7);
  assert.equal(codec.passed, 7);
  assert.equal(codec.failed, 0);
  assert.deepEqual(codec.skippedCases, []);

  assert.equal(calls.decode.length, 6);
  assert.equal(calls.encode.length, 1);
  assert.deepEqual(calls.decode, ['jsonc', 'jsonc', 'yaml', 'yaml', 'xml', 'xml']);
  assert.deepEqual(calls.encode, ['xml']);
});

test('without codecs the codec suite stays explicitly skipped and other suites are unchanged', async () => {
  const { manifest, fixtures } = loadRealFixtures();
  const report = await runConformance({ manifest, fixtures });
  assert.equal(report.ok, true);
  assert.equal(report.totalCases, 864);
  assert.equal(report.totalPassed, 857);
  assert.equal(report.totalFailed, 0);
  assert.equal(report.totalSkipped, 7);
  const codec = report.suites.find((suite) => suite.suite === 'codec');
  assert.equal(codec?.status, 'skipped');
  assert.equal(codec?.skippedCases.length, 7);
  assert.match(codec?.skippedCases[0].reason, /not implemented/);
});

test('implementedSuites codec requires injected codecs; malformed codecs are fatal', async () => {
  const { manifest, fixtures } = loadRealFixtures();

  const withoutCodecs = await runConformance({ manifest, fixtures }, { implementedSuites: ['codec'] });
  assert.equal(withoutCodecs.ok, false);
  assert.ok(withoutCodecs.fatal.some((message) => /no executor for suite 'codec'/.test(message)));

  const withCodecs = await runConformance(
    { manifest, fixtures },
    { implementedSuites: ['codec'], codecs: createConformanceCodecs() },
  );
  assert.equal(withCodecs.ok, true);
  assert.equal(withCodecs.suites.length, 13);
  assert.deepEqual(
    withCodecs.suites.filter((suite) => suite.status === 'implemented').map((suite) => suite.suite),
    ['codec'],
  );
  assert.equal(withCodecs.totalPassed, 7);
  assert.equal(withCodecs.totalSkipped, 857);

  const malformed = await runConformance(
    { manifest, fixtures },
    { codecs: { decode: () => null } },
  );
  assert.equal(malformed.ok, false);
  assert.ok(malformed.fatal.some((message) => /options\.codecs must provide decode/.test(message)));

  const nonObject = await runConformance({ manifest, fixtures }, { codecs: null });
  assert.equal(nonObject.ok, false);
  assert.ok(nonObject.fatal.some((message) => /options\.codecs must provide decode/.test(message)));
});

test('codec failures are compared per expect kind (decoded, encoded, diagnostic, pathPattern)', async () => {
  const manifest = {
    specVersion: 'v1',
    name: 'codecProbe',
    suites: [{ suite: 'codec', fixtures: ['codec/probe.json'] }],
  };
  const fixture = {
    specVersion: 'v1',
    name: 'codecProbe',
    suite: 'codec',
    cases: [
      {
        id: 'decoded-ok',
        syntax: 'jsonc',
        input: '{ "a": 1 }',
        expect: { kind: 'decoded', value: { a: 1 } },
      },
      {
        id: 'decoded-bad',
        syntax: 'jsonc',
        input: '{ "a": 1 }',
        expect: { kind: 'decoded', value: { a: 2 } },
      },
      {
        id: 'encoded-ok',
        syntax: 'jsonc',
        value: { a: 1 },
        expect: { kind: 'encoded', text: '{\n  "a": 1\n}\n' },
      },
      {
        id: 'encoded-bad',
        syntax: 'jsonc',
        value: { a: 1 },
        expect: { kind: 'encoded', text: '{"a":1}' },
      },
      {
        id: 'diagnostic-path-ok',
        syntax: 'jsonc',
        input: '{ "a": 1, "a": 2 }',
        expect: { kind: 'diagnostic', code: 'CODEC_JSON_DUPLICATE_KEY', pathPattern: '^a$' },
      },
      {
        id: 'diagnostic-path-bad',
        syntax: 'jsonc',
        input: '{ "a": 1, "a": 2 }',
        expect: { kind: 'diagnostic', code: 'CODEC_JSON_DUPLICATE_KEY', pathPattern: '^b$' },
      },
      {
        id: 'diagnostic-code-bad',
        syntax: 'jsonc',
        input: '{ "a": 1 }',
        expect: { kind: 'diagnostic', code: 'CODEC_JSON_INVALID' },
      },
    ],
  };
  const report = await runConformance(
    { manifest, fixtures: { 'codec/probe.json': fixture } },
    { codecs: createConformanceCodecs() },
  );
  assert.equal(report.ok, false);
  assert.equal(report.totalCases, 7);
  assert.equal(report.totalPassed, 3);
  assert.equal(report.totalFailed, 4);
  const byId = new Map(report.failures.map((failure) => [failure.caseId, failure.message]));
  assert.match(byId.get('decoded-bad'), /expected decoded value/);
  assert.match(byId.get('encoded-bad'), /expected encoded text/);
  assert.match(byId.get('diagnostic-path-bad'), /path matching \/\^b\$\//);
  assert.match(byId.get('diagnostic-code-bad'), /expected diagnostic CODEC_JSON_INVALID/);
});

test('core stays zero-dependency and never imports codec packages', () => {
  const packageJson = readJson('package.json');
  assert.equal(packageJson.dependencies, undefined);
  assert.equal(packageJson.peerDependencies, undefined);
  for (const file of listFiles(path.join(root, 'src'))) {
    if (!file.endsWith('.ts')) continue;
    const source = readFileSync(file, 'utf8');
    assert.equal(
      /@bitcode\/ui-json-codec|\/codec-(jsonc|yaml|xml)\//.test(source),
      false,
      `core file ${path.relative(root, file)} must not import codec packages`,
    );
  }
});
