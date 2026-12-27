import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ContractParseError,
  canonicalManifestText,
  generateManifest,
  orderManifest,
  selectContractInterface,
} from '../packages/cli/src/manifest-generator.ts';
import {
  classifyManifestChanges,
  runManifestCheck,
  runManifestGenerate,
  runSemverGuard,
} from '../packages/cli/src/manifest.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureDir = path.join(root, 'test', 'fixtures', 'manifest');

const nativeConfig = {
  type: 'acme/sample',
  version: '1.0.0',
  tier: 'native',
  profiles: ['web', 'web-ssr'],
  implementation: { web: './web.ts', 'web-ssr': './ssr.ts' },
};

const sampleContract = `
import type { ImportedThing } from './types.ts';

/**
 * Contract for the acme/sample component.
 */
export interface SampleContract {
  /** Field label. */
  label: string;
  /** Optional count. */
  count?: number;
  /** Nullable note. */
  note?: string | undefined;
  /** String literal union. */
  mode?: 'a' | 'b';
  /** Array of numbers. */
  values?: number[];
  /** Record type. */
  meta?: Record<string, string>;
  /** Mixed union. */
  mixed?: string | number;
  /** Imported unknown type. */
  thing?: ImportedThing;
  /** Explicit null. */
  nothing?: null;
  /** Fired when open state changes. */
  onOpenChange?: (open: boolean) => void;
  /** Fired with a mixed payload. */
  onChange?: (value: string | number, index: number) => void;
  /** Fired with no arguments. */
  onDone?: () => void;
  /** Fired with an unnamed parameter. */
  onError?: (Error) => void;
}
`;

test('selectContractInterface prefers *Contract over *Props and fails loudly without a candidate', () => {
  const selected = selectContractInterface(sampleContract);
  assert.equal(selected.interfaceName, 'SampleContract');
  assert.deepEqual(selected.candidates, ['SampleContract']);

  const propsOnly = selectContractInterface('export interface WidgetProps { a: string }\nexport interface Helper { b: number }');
  assert.equal(propsOnly.interfaceName, 'WidgetProps');

  assert.throws(
    () => selectContractInterface('export interface SomethingElse { a: string }'),
    (error) => error instanceof ContractParseError && /Contract or Props/.test(error.message),
  );
  assert.throws(
    () =>
      selectContractInterface(
        'export interface OneContract { a: string }\nexport interface TwoContract { b: string }',
      ),
    (error) => error instanceof ContractParseError && /Multiple exported interfaces/.test(error.message),
  );
});

test('generateManifest maps contract props, JSDoc, events and config metadata to a canonical native manifest', () => {
  const config = {
    ...nativeConfig,
    bindable: ['label'],
    commands: { focus: {} },
    slots: { default: { required: false } },
    a11y: { labelKey: 'acme.sample.label' },
    i18n: { namespace: 'acme.sample', keys: ['acme.sample.label'] },
  };
  const result = generateManifest({ contractText: sampleContract, config });
  assert.deepEqual(result.diagnostics, []);
  const manifest = result.manifest;
  assert.equal(manifest.type, 'acme/sample');
  assert.equal(manifest.version, '1.0.0');
  assert.equal(manifest.tier, 'native');
  assert.deepEqual(Object.keys(manifest).slice(0, 5), ['type', 'version', 'tier', 'implementation', 'profiles']);

  assert.deepEqual(manifest.props.label, { type: 'string', required: true, bindable: true, description: 'Field label.' });
  assert.deepEqual(manifest.props.count, { type: 'number', description: 'Optional count.' });
  assert.deepEqual(manifest.props.note, { type: 'string', description: 'Nullable note.' });
  assert.equal(manifest.props.mode.type, 'string');
  assert.equal(manifest.props.values.type, 'array');
  assert.equal(manifest.props.meta.type, 'object');
  assert.equal(manifest.props.mixed.type, 'any');
  assert.equal(manifest.props.thing.type, 'any');
  assert.equal(manifest.props.nothing.type, 'null');

  assert.deepEqual(manifest.events.openChange, { payload: { open: 'boolean' } });
  assert.deepEqual(manifest.events.change, { payload: { value: 'any', index: 'number' } });
  assert.deepEqual(manifest.events.done, { payload: {} });
  assert.deepEqual(manifest.events.error, { payload: { value: 'any' } });
  assert.equal(manifest.props.count.required, undefined);

  assert.equal(manifest.commands.focus !== undefined, true);
  assert.equal(manifest.i18n.namespace, 'acme.sample');

  const text = result.text;
  assert.equal(text, canonicalManifestText(manifest));
  assert.ok(text.endsWith('\n'));
  assert.equal(text.endsWith('\n\n'), false);
  assert.equal(text, `${JSON.stringify(manifest, null, 2)}\n`);
  const propKeys = Object.keys(manifest.props);
  assert.deepEqual(propKeys, [...propKeys].sort());

  const again = generateManifest({ contractText: sampleContract, config });
  assert.equal(again.text, text, 'regeneration must be byte-identical');
});

test('generateManifest reports contract and config errors as UI_MANIFEST_INVALID', () => {
  const noCandidate = generateManifest({
    contractText: 'export interface SomethingElse { a: string }',
    config: nativeConfig,
  });
  assert.ok(noCandidate.diagnostics.some((d) => d.code === 'UI_MANIFEST_INVALID'));
  assert.equal(noCandidate.manifest, undefined);

  const missingRequired = generateManifest({
    contractText: sampleContract,
    config: { type: 'acme/sample', version: '1.0.0', tier: 'native', profiles: ['web'] },
  });
  const codes = missingRequired.diagnostics.map((d) => `${d.code}:${d.path}`);
  assert.ok(codes.includes('UI_MANIFEST_INVALID:config.implementation'));
  assert.ok(codes.includes('UI_MANIFEST_INVALID') || codes.some((c) => c.startsWith('UI_MANIFEST_INVALID:')));

  const badBindable = generateManifest({
    contractText: sampleContract,
    config: { ...nativeConfig, bindable: ['missingProp'] },
  });
  assert.ok(
    badBindable.diagnostics.some(
      (d) => d.code === 'UI_MANIFEST_INVALID' && d.path === 'config.bindable',
    ),
  );
});

test('generateManifest composite requires a document and validates against it', () => {
  const contract = `export interface OrderCardContract {\n  orderId: string;\n  onOpen?: (id: string) => void;\n}\n`;
  const config = {
    type: 'sales/order-card',
    version: '1.0.0',
    tier: 'composite',
    source: 'order-card.json',
    profiles: ['web', 'web-ssr'],
    events: { open: { payload: { id: 'string' } } },
    commands: { focusCustomer: { forward: { target: 'customerInput', command: 'focus' } } },
  };
  const document = {
    name: 'order-card',
    root: {
      type: 'ui/card',
      children: [
        {
          type: 'ui/input-text',
          id: 'customerInput',
          props: { name: 'customer', labelKey: 'order.customer' },
        },
        {
          type: 'ui/button',
          props: { textKey: 'order.focus' },
          events: { press: { type: 'command', target: 'customerInput', command: 'focus' } },
        },
      ],
    },
  };

  const missingDoc = generateManifest({ contractText: contract, config });
  assert.ok(missingDoc.diagnostics.some((d) => d.code === 'UI_MANIFEST_INVALID' && /--document/.test(d.message)));

  const ok = generateManifest({ contractText: contract, config, document });
  assert.deepEqual(ok.diagnostics, []);
  assert.equal(ok.manifest.type, 'sales/order-card');
  assert.equal(ok.manifest.source, 'order-card.json');
  assert.deepEqual(ok.manifest.events, { open: { payload: { id: 'string' } } });
});

test('composite mismatch diagnostics report undeclared events, command errors and manifests', () => {
  const contract = `export interface OrderCardContract {\n  orderId: string;\n  onOpen?: (id: string) => void;\n}\n`;
  const config = {
    type: 'sales/order-card',
    version: '1.0.0',
    tier: 'composite',
    source: 'order-card.json',
    profiles: ['web'],
    events: { open: { payload: { id: 'string' } } },
    commands: { focusCustomer: { forward: { target: 'missingTarget', command: 'focus' } } },
    dataSources: { orders: { source: 'crm.orders.list', kind: 'list' } },
  };
  const document = {
    name: 'order-card',
    root: {
      type: 'ui/card',
      children: [
        {
          type: 'ui/button',
          props: { textKey: 'order.ghost' },
          events: { press: { type: 'command', target: 'ghost', command: 'focus' } },
        },
        {
          type: 'ui/input-text',
          id: 'customerInput',
          props: { name: 'customer', labelKey: 'order.customer' },
          events: { press: { type: 'command', target: 'customerInput', command: 'blast' } },
        },
        {
          type: 'ui/box',
          events: { press: { type: 'local', effects: [{ type: 'emit', event: 'undeclared' }] } },
        },
      ],
    },
  };
  const result = generateManifest({ contractText: contract, config, document });
  const pairs = result.diagnostics.map((d) => `${d.code}@${d.path ?? ''}`);
  assert.ok(pairs.includes('UI_COMMAND_FORWARD_INVALID@commands.focusCustomer.forward.target'));
  assert.ok(pairs.includes('UI_EVENT_UNDECLARED@events.undeclared'));
  assert.ok(pairs.includes('UI_COMMAND_TARGET_UNKNOWN@document.root.children[0].events.press.target'));
  assert.ok(pairs.includes('UI_COMMAND_UNKNOWN@document.root.children[1].events.press.command'));
  assert.ok(pairs.includes('UI_MANIFEST_INVALID@dataSources.orders'));
});

test('orderManifest keeps primary keys first and optional keys sorted', () => {
  const ordered = orderManifest({
    props: { z: { type: 'string' }, a: { type: 'string' } },
    events: { b: {}, a: {} },
    dependencies: { 'ui/z': '^1.0.0', 'ui/a': '^1.0.0' },
    profiles: ['web'],
    tier: 'composite',
    source: 'x.json',
    version: '1.0.0',
    type: 'acme/x',
  });
  assert.deepEqual(Object.keys(ordered), [
    'type',
    'version',
    'tier',
    'source',
    'profiles',
    'dependencies',
    'events',
    'props',
  ]);
  assert.deepEqual(Object.keys(ordered.props), ['a', 'z']);
  assert.deepEqual(Object.keys(ordered.events), ['a', 'b']);
  assert.deepEqual(Object.keys(ordered.dependencies), ['ui/a', 'ui/z']);
});

const baseManifest = () => ({
  type: 'acme/sample',
  version: '1.0.0',
  tier: 'native',
  implementation: { web: './web.ts', 'web-ssr': './ssr.ts' },
  profiles: ['web', 'web-ssr'],
  props: {
    label: { type: 'string', required: true, bindable: true, description: 'Field label.' },
    count: { type: 'number', description: 'Optional count.' },
  },
  events: { openChange: { payload: { open: 'boolean' } } },
  commands: { focus: {} },
  slots: { header: { required: false } },
  i18n: { namespace: 'acme.sample', keys: ['acme.sample.label'] },
  dependencies: { 'ui/card': '^1.0.0' },
});

const withVersion = (manifest, version) => ({ ...manifest, version });

test('classifyManifestChanges classifies breaking, additive and patch changes', () => {
  const base = baseManifest();

  const breakingSamples = [
    { ...base, props: { count: base.props.count } },
    { ...base, props: { ...base.props, label: { ...base.props.label, type: 'number' } } },
    { ...base, props: { ...base.props, count: { ...base.props.count, required: true } } },
    {
      ...base,
      props: { ...base.props, extra: { type: 'string', required: true } },
    },
    { ...base, props: { ...base.props, label: { ...base.props.label, bindable: false } } },
    { ...base, profiles: ['web'] },
    { ...base, events: {} },
    { ...base, commands: {} },
    { ...base, slots: {} },
    { ...base, i18n: { namespace: 'acme.other', keys: ['acme.other.label'] } },
    { ...base, dependencies: {} },
    { ...base, dependencies: { 'ui/card': '^2.0.0' } },
    { ...base, type: 'acme/renamed' },
    { ...base, tier: 'composite', source: 'x.json' },
  ];
  for (const next of breakingSamples) {
    const changes = classifyManifestChanges(base, next);
    assert.ok(
      changes.some((change) => change.level === 'major'),
      `expected major for ${JSON.stringify(next).slice(0, 120)}`,
    );
  }

  const additiveSamples = [
    { ...base, props: { ...base.props, extra: { type: 'string' } } },
    { ...base, events: { ...base.events, saved: { payload: {} } } },
    { ...base, commands: { ...base.commands, reset: {} } },
    { ...base, slots: { ...base.slots, footer: { required: false } } },
    { ...base, profiles: ['web', 'web-ssr', 'flutter'] },
    { ...base, i18n: { namespace: 'acme.sample', keys: ['acme.sample.label', 'acme.sample.help'] } },
  ];
  for (const next of additiveSamples) {
    const changes = classifyManifestChanges(base, next);
    assert.ok(changes.some((change) => change.level === 'minor'));
    assert.equal(changes.some((change) => change.level === 'major'), false);
  }

  const patchSamples = [
    {
      ...base,
      props: { ...base.props, label: { ...base.props.label, description: 'Updated label.' } },
    },
    { ...base, implementation: { web: './new-web.ts', 'web-ssr': './ssr.ts' } },
  ];
  for (const next of patchSamples) {
    const changes = classifyManifestChanges(base, next);
    assert.ok(changes.some((change) => change.level === 'patch'));
    assert.equal(changes.some((change) => change.level === 'major'), false);
    assert.equal(changes.some((change) => change.level === 'minor'), false);
  }

  assert.deepEqual(classifyManifestChanges(base, base), []);
});

test('runSemverGuard enforces major/minor/patch bumps and rejects downgrades', () => {
  const base = baseManifest();

  const breakingSame = runSemverGuard({
    baseManifest: base,
    newManifest: withVersion(
      { ...base, props: { count: base.props.count } },
      '1.0.0',
    ),
  });
  assert.equal(breakingSame.level, 'major');
  assert.ok(breakingSame.diagnostics.some((d) => d.code === 'UI_VERSION_BUMP_REQUIRED'));

  const breakingMinor = runSemverGuard({
    baseManifest: base,
    newManifest: withVersion({ ...base, profiles: ['web'] }, '1.1.0'),
  });
  assert.ok(breakingMinor.diagnostics.some((d) => d.code === 'UI_VERSION_BUMP_REQUIRED'));

  const breakingMajor = runSemverGuard({
    baseManifest: base,
    newManifest: withVersion({ ...base, profiles: ['web'] }, '2.0.0'),
  });
  assert.deepEqual(breakingMajor.diagnostics, []);

  const additiveSamePatch = runSemverGuard({
    baseManifest: base,
    newManifest: withVersion(
      { ...base, props: { ...base.props, extra: { type: 'string' } } },
      '1.0.1',
    ),
  });
  assert.equal(additiveSamePatch.level, 'minor');
  assert.ok(additiveSamePatch.diagnostics.some((d) => d.code === 'UI_VERSION_BUMP_REQUIRED'));

  const additiveMinor = runSemverGuard({
    baseManifest: base,
    newManifest: withVersion(
      { ...base, props: { ...base.props, extra: { type: 'string' } } },
      '1.1.0',
    ),
  });
  assert.deepEqual(additiveMinor.diagnostics, []);

  const patchSame = runSemverGuard({
    baseManifest: base,
    newManifest: withVersion(
      {
        ...base,
        props: { ...base.props, label: { ...base.props.label, description: 'Changed.' } },
      },
      '1.0.0',
    ),
  });
  assert.equal(patchSame.level, 'patch');
  assert.ok(patchSame.diagnostics.some((d) => d.code === 'UI_VERSION_BUMP_REQUIRED'));

  const patchBump = runSemverGuard({
    baseManifest: base,
    newManifest: withVersion(
      {
        ...base,
        props: { ...base.props, label: { ...base.props.label, description: 'Changed.' } },
      },
      '1.0.1',
    ),
  });
  assert.deepEqual(patchBump.diagnostics, []);

  const addedProfile = runSemverGuard({
    baseManifest: base,
    newManifest: withVersion({ ...base, profiles: ['web', 'web-ssr', 'flutter'] }, '1.1.0'),
  });
  assert.equal(addedProfile.level, 'minor');
  assert.deepEqual(addedProfile.diagnostics, []);

  const downgrade = runSemverGuard({
    baseManifest: base,
    newManifest: withVersion(base, '0.9.0'),
  });
  assert.ok(downgrade.diagnostics.some((d) => d.code === 'UI_VERSION_INCOMPATIBLE'));
});

test('manifest generate/check CLI functions detect drift and run the base semver guard', () => {
  const workDir = mkdtempSync(path.join(tmpdir(), 'ui-json-manifest-'));
  const source = path.join(fixtureDir, 'input-mask.contract.ts');
  const config = path.join(fixtureDir, 'input-mask.config.json');
  const out = path.join(workDir, 'input-mask.manifest.json');

  const generated = runManifestGenerate({ source, config, out, stdout: true });
  assert.equal(generated.exitCode, 0);
  assert.deepEqual(generated.diagnostics, []);
  assert.equal(readFileSync(out, 'utf8'), generated.text);

  const clean = runManifestCheck({ manifest: out, source, config });
  assert.equal(clean.exitCode, 0);
  assert.equal(clean.drift, false);
  assert.deepEqual(clean.diagnostics, []);

  const validateOnly = runManifestCheck({ manifest: out });
  assert.equal(validateOnly.exitCode, 0);
  assert.deepEqual(validateOnly.diagnostics, []);

  const drifted = `${generated.text.replace('"description": "Disables the input."', '"description": "Hand edited."')}`;
  writeFileSync(out, drifted, 'utf8');
  const driftCheck = runManifestCheck({ manifest: out, source, config });
  assert.equal(driftCheck.exitCode, 1);
  assert.equal(driftCheck.drift, true);
  assert.ok(driftCheck.diagnostics.some((d) => d.code === 'UI_MANIFEST_DRIFT'));

  const patched = JSON.parse(generated.text);
  patched.version = '1.0.1';
  patched.props.mask.description = 'Changed mask description.';
  const baseFile = path.join(workDir, 'base.json');
  writeFileSync(baseFile, generated.text, 'utf8');
  const newContractFile = path.join(workDir, 'input-mask.contract.ts');
  writeFileSync(
    newContractFile,
    readFileSync(source, 'utf8').replace('Mask pattern, for example `000-000`.', 'Mask pattern text.'),
    'utf8',
  );
  const guarded = runManifestCheck({ manifest: out, source: newContractFile, config, base: baseFile });
  assert.equal(guarded.exitCode, 1);
  assert.ok(guarded.diagnostics.some((d) => d.code === 'UI_MANIFEST_DRIFT'));
  assert.ok(guarded.diagnostics.some((d) => d.code === 'UI_VERSION_BUMP_REQUIRED'));
});

test('manifest check --base on CLI with git-style file ref accepts a bumped version', () => {
  const workDir = mkdtempSync(path.join(tmpdir(), 'ui-json-manifest-base-'));
  const baseConfig = {
    type: 'acme/input-mask',
    version: '1.0.0',
    tier: 'native',
    profiles: ['web'],
    implementation: { web: './web.ts' },
  };
  const nextConfig = {
    ...baseConfig,
    version: '1.1.0',
    profiles: ['web', 'web-ssr'],
    implementation: { web: './web.ts', 'web-ssr': './ssr.ts' },
  };
  const baseSource = `${fixtureDir}/input-mask.contract.ts`;
  const baseOut = runManifestGenerate({
    source: baseSource,
    config: writeJson(path.join(workDir, 'base.config.json'), baseConfig),
    out: path.join(workDir, 'base.manifest.json'),
  });
  assert.equal(baseOut.exitCode, 0, JSON.stringify(baseOut.diagnostics));
  const nextOut = runManifestGenerate({
    source: baseSource,
    config: writeJson(path.join(workDir, 'next.config.json'), nextConfig),
    out: path.join(workDir, 'next.manifest.json'),
  });
  assert.equal(nextOut.exitCode, 0, JSON.stringify(nextOut.diagnostics));

  const ok = runManifestCheck({
    manifest: path.join(workDir, 'next.manifest.json'),
    source: baseSource,
    config: path.join(workDir, 'next.config.json'),
    base: path.join(workDir, 'base.manifest.json'),
  });
  assert.equal(ok.exitCode, 0, JSON.stringify(ok.diagnostics));
  assert.deepEqual(ok.diagnostics, []);

  const downgradedConfig = { ...baseConfig, version: '0.9.0' };
  const downgradedOut = runManifestGenerate({
    source: baseSource,
    config: writeJson(path.join(workDir, 'downgrade.config.json'), downgradedConfig),
    out: path.join(workDir, 'downgrade.manifest.json'),
  });
  assert.equal(downgradedOut.exitCode, 0, JSON.stringify(downgradedOut.diagnostics));
  const downgraded = runManifestCheck({
    manifest: path.join(workDir, 'downgrade.manifest.json'),
    source: baseSource,
    config: path.join(workDir, 'downgrade.config.json'),
    base: path.join(workDir, 'base.manifest.json'),
  });
  assert.equal(downgraded.exitCode, 1);
  assert.ok(downgraded.diagnostics.some((d) => d.code === 'UI_VERSION_INCOMPATIBLE'));
});

test('generateManifest resolves leading-pipe, leading-newline and generic multiline aliases', () => {
  const contract = [
    'export interface SampleContract {',
    '  size: Size;',
    '  data: Data;',
    '  items: Items;',
    '}',
    'export type Size =',
    "  | 'sm'",
    "  | 'md';",
    'export type Data =',
    '  | { a: string }',
    '  | { b: number };',
    'export type Items =',
    '  | string[];',
    'const trailing = 1;',
    '',
  ].join('\n');
  const result = generateManifest({
    contractText: contract,
    config: { ...nativeConfig, profiles: ['web'], implementation: { web: './web.ts' } },
  });
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.manifest.props.size, { type: 'string', required: true });
  assert.deepEqual(result.manifest.props.data, { type: 'object', required: true });
  assert.deepEqual(result.manifest.props.items, { type: 'array', required: true });

  const terminated = generateManifest({
    contractText: [
      'export interface SampleContract {',
      '  value: Value;',
      '}',
      'export type Value = string',
      'const trailing = 1;',
      '',
    ].join('\n'),
    config: { ...nativeConfig, profiles: ['web'], implementation: { web: './web.ts' } },
  });
  assert.deepEqual(terminated.diagnostics, []);
  assert.deepEqual(terminated.manifest.props.value, { type: 'string', required: true });
});

test('generateManifest maps single-member leading-pipe aliases on the same line and across newlines', () => {
  const config = { ...nativeConfig, profiles: ['web'], implementation: { web: './web.ts' } };
  const sameLine = [
    'export interface SampleContract {',
    '  count: Count;',
    '  size: Size;',
    '  data: Data;',
    '  items: Items;',
    '}',
    'export type Count = | number;',
    "export type Size = | 'sm';",
    'export type Data = | { a: string };',
    'export type Items = | Array<string>;',
    '',
  ].join('\n');
  const multiline = [
    'export interface SampleContract {',
    '  count: Count;',
    '  size: Size;',
    '  data: Data;',
    '  items: Items;',
    '}',
    'export type Count =',
    '  | number;',
    'export type Size =',
    "  | 'sm';",
    'export type Data =',
    '  | { a: string };',
    'export type Items =',
    '  | Array<string>;',
    '',
  ].join('\n');
  const expected = {
    count: { type: 'number', required: true },
    size: { type: 'string', required: true },
    data: { type: 'object', required: true },
    items: { type: 'array', required: true },
  };

  for (const [label, contractText] of [['same-line', sameLine], ['multiline', multiline]]) {
    const result = generateManifest({ contractText, config });
    assert.deepEqual(result.diagnostics, [], label);
    assert.deepEqual(result.manifest.props, expected, label);

    const trailing = generateManifest({
      contractText: contractText.replace('| number;', '| number |;'),
      config,
    });
    assert.deepEqual(trailing.diagnostics, [], `${label} trailing pipe`);
    assert.deepEqual(trailing.manifest.props, expected, `${label} trailing pipe`);
  }

  const workDir = mkdtempSync(path.join(tmpdir(), 'ui-json-leading-pipe-'));
  const source = path.join(workDir, 'sample.contract.ts');
  writeFileSync(source, multiline, 'utf8');
  const configFile = writeJson(path.join(workDir, 'sample.config.json'), config);
  const out = path.join(workDir, 'sample.manifest.json');
  const generated = runManifestGenerate({ source, config: configFile, out, stdout: true });
  assert.equal(generated.exitCode, 0, JSON.stringify(generated.diagnostics));
  assert.deepEqual(JSON.parse(generated.text).props, expected);
});

test('generateManifest and orderManifest preserve __proto__ keys without prototype pollution', () => {
  const protoDefault = JSON.parse('{"__proto__":{"polluted":true},"safe":1}');
  const result = generateManifest({
    contractText: 'export interface SampleContract {\n  payload?: Payload;\n}\n',
    config: { ...nativeConfig, props: { payload: { default: protoDefault } } },
  });
  assert.deepEqual(result.diagnostics, []);
  const generatedDefault = result.manifest.props.payload.default;
  assert.equal(Object.hasOwn(generatedDefault, '__proto__'), true);
  assert.deepEqual(generatedDefault.__proto__, { polluted: true });
  assert.equal(generatedDefault.safe, 1);
  assert.equal({}.polluted, undefined);
  assert.match(result.text, /"__proto__"/);

  const ordered = orderManifest(
    JSON.parse(
      '{"type":"acme/sample","version":"1.0.0","tier":"native","profiles":["web"],"implementation":{"web":"./web.ts"},"props":{"__proto__":{"type":"string"}},"events":{"__proto__":{"payload":{}}},"commands":{"__proto__":{}},"slots":{"__proto__":{"required":false}},"dataSources":{"__proto__":{"source":"crm.orders.list","kind":"list"}},"dependencies":{"__proto__":"^1.0.0"}}',
    ),
  );
  for (const key of ['props', 'events', 'commands', 'slots', 'dataSources', 'dependencies']) {
    assert.equal(Object.hasOwn(ordered[key], '__proto__'), true, key);
    assert.equal(Object.getPrototypeOf(ordered[key]), Object.prototype, key);
  }
  assert.equal({}.polluted, undefined);
  assert.match(canonicalManifestText(ordered), /"__proto__"/);
});

test('runSemverGuard requires a patch bump for downgraded declarations and other declaration field changes', () => {
  const base = {
    type: 'acme/sample',
    version: '1.0.0',
    tier: 'native',
    implementation: { web: './web.ts' },
    profiles: ['web'],
    props: {
      label: { type: 'string', required: true, bindable: false, description: 'Label.' },
      count: { type: 'number' },
    },
    events: { openChange: { payload: { open: 'boolean' } } },
    commands: { focus: {} },
    slots: {
      header: {
        required: true,
        description: 'Header.',
        accept: { title: { type: 'string', required: true } },
      },
    },
    dataSources: { orders: { source: 'crm.orders.list', kind: 'list', required: true } },
  };

  const transitions = [
    {
      name: 'prop required true->false',
      next: { ...base, props: { ...base.props, label: { ...base.props.label, required: false } } },
      path: 'props.label.required',
    },
    {
      name: 'prop bindable false->true',
      next: { ...base, props: { ...base.props, label: { ...base.props.label, bindable: true } } },
      path: 'props.label.bindable',
    },
    {
      name: 'slot required true->false',
      next: { ...base, slots: { header: { ...base.slots.header, required: false } } },
      path: 'slots.header.required',
    },
    {
      name: 'slot accept required true->false',
      next: {
        ...base,
        slots: {
          header: {
            ...base.slots.header,
            accept: { title: { type: 'string', required: false } },
          },
        },
      },
      path: 'slots.header.accept.title.required',
    },
    {
      name: 'dataSource required true->false',
      next: { ...base, dataSources: { orders: { ...base.dataSources.orders, required: false } } },
      path: 'dataSources.orders.required',
    },
    {
      name: 'prop extra field changed',
      next: { ...base, props: { ...base.props, label: { ...base.props.label, extra: 'x' } } },
      path: 'props.label.extra',
    },
    {
      name: 'event extra field changed',
      next: { ...base, events: { openChange: { ...base.events.openChange, extra: 'x' } } },
      path: 'events.openChange.extra',
    },
    {
      name: 'command extra field changed',
      next: { ...base, commands: { focus: { extra: 'x' } } },
      path: 'commands.focus.extra',
    },
    {
      name: 'slot extra field changed',
      next: { ...base, slots: { header: { ...base.slots.header, extra: 'x' } } },
      path: 'slots.header.extra',
    },
    {
      name: 'slot accept extra field changed',
      next: {
        ...base,
        slots: {
          header: {
            ...base.slots.header,
            accept: { title: { type: 'string', required: true, extra: 'x' } },
          },
        },
      },
      path: 'slots.header.accept.title.extra',
    },
    {
      name: 'dataSource extra field changed',
      next: { ...base, dataSources: { orders: { ...base.dataSources.orders, extra: 'x' } } },
      path: 'dataSources.orders.extra',
    },
  ];

  for (const { name, next, path: expectedPath } of transitions) {
    const changes = classifyManifestChanges(base, next);
    const matching = changes.filter((change) => change.path === expectedPath);
    assert.equal(matching.length, 1, `${name}: ${JSON.stringify(changes)}`);
    assert.equal(matching[0].level, 'patch', name);
    const guard = runSemverGuard({ baseManifest: base, newManifest: next });
    assert.equal(guard.level, 'patch', name);
    assert.ok(
      guard.diagnostics.some((d) => d.code === 'UI_VERSION_BUMP_REQUIRED'),
      `${name}: ${JSON.stringify(guard.diagnostics)}`,
    );
  }
});

test('manifest check reports line and column for an invalid committed manifest', () => {
  const workDir = mkdtempSync(path.join(tmpdir(), 'ui-json-manifest-invalid-'));
  const bad = path.join(workDir, 'manifest.json');
  writeFileSync(bad, '{\n  "type": "acme/sample",\n  "props": {\n', 'utf8');
  const result = runManifestCheck({ manifest: bad });
  assert.equal(result.exitCode, 1);
  const diag = result.diagnostics.find((d) => d.code === 'CODEC_JSON_INVALID');
  assert.ok(diag, JSON.stringify(result.diagnostics));
  assert.equal(diag.line, 3);
  assert.equal(diag.column, 13);
});

function writeJson(file, value) {
  writeFileSync(file, JSON.stringify(value), 'utf8');
  return file;
}
