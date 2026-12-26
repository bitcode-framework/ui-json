import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROFILE_IDS,
  VALUE_TYPE_NAMES,
  isValidComponentType,
  validateComponentManifest,
  normalizeManifest,
  checkCompositeContract,
  isManifestDeprecated,
  BUILTIN_MANIFESTS,
  BUILTIN_UI_TYPES,
  BUILTIN_NORMALIZED,
  OVERLAY_TYPES,
  INTERACTIVE_REQUIRES_LABEL,
  buildRegistry,
  resolveComponentVersion,
  resolveManifestDependencies,
  registerBuiltins,
  normalizeManifestCollection,
  isValidRegistryType,
  parseVersion,
  formatVersion,
  compareVersions,
  parseRange,
  satisfies,
  satisfiesRangeString,
  isExactVersion,
  selectHighest,
  ALLOWED_RAW_HTML_ELEMENTS,
  ALLOWED_RAW_HTML_ATTRIBUTES,
  validateRawHtmlAsset,
  validateRawHtmlSrc,
  validateRawHtmlSource,
  sanitizeRawHtml,
  isRawHtmlAllowlist,
  rawHtmlDiagnostic,
} from '../src/index.ts';

const codes = (diagnostics) => diagnostics.map((diagnostic) => diagnostic.code);
const codePaths = (diagnostics) =>
  diagnostics.map((diagnostic) => `${diagnostic.code}@${diagnostic.path ?? ''}`);

const nativeBase = () => ({
  type: 'acme/chart',
  version: '1.0.0',
  tier: 'native',
  profiles: ['web'],
  props: { title: { type: 'string' } },
  implementation: { web: './chart.ts' },
});

const compositeBase = () => ({
  type: 'acme/report',
  version: '1.0.0',
  tier: 'composite',
  profiles: ['web'],
  source: './report.json',
  dataSources: { records: { source: 'props.records', kind: 'list' } },
  events: { saved: { payload: { id: 'string' } } },
  commands: {
    export: { params: { format: 'string' }, forward: { target: 'chart', command: 'export' } },
  },
  dependencies: { 'acme/chart': '^1.0.0' },
});

const chartManifest = () => ({
  type: 'acme/chart',
  version: '1.2.0',
  tier: 'native',
  profiles: ['web'],
  props: { title: { type: 'string' } },
  commands: { export: { params: { format: 'string' } } },
  implementation: { web: './chart.ts' },
});

const panelManifest = () => ({
  type: 'acme/panel',
  version: '1.0.0',
  tier: 'native',
  profiles: ['web'],
  props: { title: { type: 'string' } },
  dependencies: { 'acme/chart': '^1.0.0' },
  implementation: { web: './panel.ts' },
});

const contractDoc = () => ({
  name: 'report',
  dataSources: { records: { source: 'props.records' } },
  root: {
    id: 'chart',
    type: 'acme/chart',
    events: {
      press: { type: 'local', effects: [{ type: 'emit', event: 'saved' }] },
    },
  },
});

test('component manifest constants expose profile ids and value type names', () => {
  assert.deepEqual(PROFILE_IDS, ['web', 'web-ssr', 'flutter', 'react-native', 'email', 'print']);
  assert.deepEqual(VALUE_TYPE_NAMES, ['any', 'string', 'number', 'boolean', 'null', 'object', 'array']);
  assert.equal(isValidComponentType('acme/chart'), true);
  assert.equal(isValidComponentType('ui/button'), true);
  assert.equal(isValidComponentType('chart'), false);
  assert.equal(isValidComponentType('Acme/Chart'), false);
});

test('semver helpers parse, compare, satisfy ranges and select the highest matching version', () => {
  assert.deepEqual(parseVersion('1.2.3'), { major: 1, minor: 2, patch: 3, raw: '1.2.3' });
  assert.equal(parseVersion('1.2'), null);
  assert.equal(parseVersion('v1.2.3'), null);
  assert.equal(parseVersion(1), null);
  assert.equal(formatVersion({ major: 1, minor: 2, patch: 3 }), '1.2.3');
  assert.equal(compareVersions(parseVersion('1.2.3'), parseVersion('1.2.4')), -1);
  assert.equal(compareVersions(parseVersion('2.0.0'), parseVersion('1.9.9')), 1);
  assert.equal(compareVersions(parseVersion('1.2.3'), parseVersion('1.2.3')), 0);

  const sat = (version, range) => satisfiesRangeString(parseVersion(version), range);
  assert.equal(sat('1.9.3', '^1.0.0'), true);
  assert.equal(sat('2.0.0', '^1.0.0'), false);
  assert.equal(sat('0.2.9', '^0.2.0'), true);
  assert.equal(sat('0.3.0', '^0.2.0'), false);
  assert.equal(sat('1.2.5', '~1.2.0'), true);
  assert.equal(sat('1.3.0', '~1.2.0'), false);
  assert.equal(sat('1.2.3', '1.2.3'), true);
  assert.equal(sat('1.2.4', '1.2.3'), false);
  assert.equal(sat('1.5.0', '>=1.2.0 <2.0.0'), true);
  assert.equal(sat('2.0.0', '>=1.2.0 <2.0.0'), false);
  // Checklist B F4: comparators may be separated by one or more ASCII spaces.
  assert.equal(sat('1.5.0', '>=1.2.0  <2.0.0'), true);
  assert.equal(sat('1.5.0', '>=1.2.0   <2.0.0'), true);
  assert.equal(sat('2.0.0', '>=1.2.0  <2.0.0'), false);
  assert.equal(sat('3.0.0', '>=1.2.0  <2.0.0 || >=3.0.0'), true);
  assert.notEqual(parseRange('>=1.0.0  <2.0.0'), null);
  // Tabs stay invalid (spec separates comparators with spaces); x-ranges stay unsupported.
  assert.equal(parseRange('>=1.0.0\t<2.0.0'), null);
  assert.equal(parseRange('1.2.x'), null);
  assert.equal(sat('9.9.9', '*'), true);
  assert.equal(sat('2.0.0', '0.1.0 || 2.0.0'), true);
  assert.equal(sat('1.5.0', '1.x'), false);

  const caret = parseRange('^1.0.0');
  assert.equal(caret.raw, '^1.0.0');
  assert.equal(caret.sets.length, 1);
  assert.deepEqual(caret.sets[0].map((comparator) => comparator.op), ['>=', '<']);
  assert.deepEqual(parseRange('*'), { raw: '*', sets: [[]] });
  assert.equal(parseRange('nope'), null);
  assert.equal(parseRange(''), null);
  assert.equal(isExactVersion('1.2.3'), true);
  assert.equal(isExactVersion('^1.2.3'), false);

  const versions = ['1.0.0', '1.9.3', '2.0.0'].map((value) => parseVersion(value));
  assert.equal(selectHighest(versions, parseRange('^1.0.0')).raw, '1.9.3');
  const range = parseRange('^1.0.0');
  assert.equal(satisfies(parseVersion('1.4.0'), range), true);
});

test('validateManifest accepts valid native and composite manifests', () => {
  assert.deepEqual(validateComponentManifest(nativeBase()), []);
  assert.deepEqual(validateComponentManifest(nativeBase(), { builtin: true }), []);
  assert.deepEqual(validateComponentManifest(compositeBase()), []);
  assert.deepEqual(
    validateComponentManifest(compositeBase(), {
      document: {
        name: 'report',
        dataSources: { records: { source: 'props.records' } },
        root: { id: 'chart', type: 'acme/chart' },
      },
    }),
    [],
  );
  assert.deepEqual(codePaths(validateComponentManifest(nativeBase())), []);
  assert.deepEqual(codePaths(validateComponentManifest(null)), ['UI_MANIFEST_INVALID@manifest']);
});

test('validateManifest rejects invalid structure, metadata, props, events, slots and a11y', () => {
  const inv = (override) => codePaths(validateComponentManifest({ ...nativeBase(), ...override }));
  assert.deepEqual(inv({ type: 'chart' }), ['UI_MANIFEST_INVALID@type']);
  assert.deepEqual(inv({ version: '1.0' }), ['UI_MANIFEST_INVALID@version']);
  assert.deepEqual(inv({ tier: 'magic' }), ['UI_MANIFEST_INVALID@tier']);
  assert.deepEqual(inv({ profiles: [] }), ['UI_MANIFEST_INVALID@profiles', 'UI_MANIFEST_INVALID@implementation.web']);
  assert.deepEqual(inv({ profiles: ['desktop'] }), [
    'UI_MANIFEST_INVALID@profiles[0]',
    'UI_MANIFEST_INVALID@implementation.web',
    'UI_MANIFEST_INVALID@implementation.desktop',
  ]);
  assert.deepEqual(inv({ profiles: ['web', 'web'] }), ['UI_MANIFEST_INVALID@profiles[1]']);
  assert.deepEqual(inv({ props: {} }), ['UI_MANIFEST_INVALID@props']);
  assert.deepEqual(inv({ props: { title: { type: 'date' } } }), ['UI_MANIFEST_INVALID@props.title.type']);
  assert.deepEqual(inv({ source: './x.json' }), ['UI_MANIFEST_INVALID@source']);
  assert.deepEqual(inv({ commands: { x: { forward: { target: 'a', command: 'b' } } } }), [
    'UI_MANIFEST_INVALID@commands.x.forward',
  ]);
  assert.deepEqual(inv({ events: { 'bad name': {} } }), ['UI_MANIFEST_INVALID@events.bad name']);
  assert.deepEqual(
    inv({ slots: { header: { accept: { value: { type: 'string' } } } } }),
    ['UI_MANIFEST_INVALID@slots.header.accept.value'],
  );
  assert.deepEqual(inv({ slots: { header: { accept: { title: { type: 'string' } } } } }), []);
  assert.deepEqual(inv({ a11y: { headingLevel: 7 } }), ['UI_MANIFEST_INVALID@a11y.headingLevel']);
  assert.deepEqual(inv({ i18n: { namespace: 'Bad Namespace', keys: ['ok'] } }), [
    'UI_MANIFEST_INVALID@i18n.namespace',
    'UI_MANIFEST_INVALID@i18n.keys[0]',
  ]);
  assert.deepEqual(inv({ deprecated: {} }), ['UI_MANIFEST_INVALID@deprecated']);
  assert.deepEqual(inv({ inherits: ['title', 'title'] }), ['UI_MANIFEST_INVALID@inherits']);
  assert.deepEqual(inv({ extra: 1 }), ['UI_MANIFEST_INVALID@extra']);
  assert.deepEqual(inv({ commands: { reset: {} } }), []);
  assert.deepEqual(
    inv({
      slots: {
        s: {
          accept: Object.fromEntries(
            Array.from({ length: 17 }, (_, index) => [`a${index}`, { type: 'string' }]),
          ),
        },
      },
    }),
    ['UI_MANIFEST_INVALID@slots.s.accept'],
  );
});

test('validateManifest enforces tier-specific composite and native rules', () => {
  const composite = compositeBase();
  const missingSource = { ...composite };
  delete missingSource.source;
  assert.deepEqual(codePaths(validateComponentManifest(missingSource)), ['UI_MANIFEST_INVALID@source']);
  assert.deepEqual(
    codePaths(validateComponentManifest({ ...composite, props: { title: { type: 'string' } } })),
    ['UI_MANIFEST_INVALID@props'],
  );
  assert.deepEqual(
    codePaths(validateComponentManifest({ ...composite, slots: { header: {} } })),
    ['UI_MANIFEST_INVALID@slots'],
  );
  assert.deepEqual(
    codePaths(validateComponentManifest({ ...composite, a11y: {} })),
    ['UI_MANIFEST_INVALID@a11y'],
  );
  assert.deepEqual(
    codePaths(validateComponentManifest({ ...composite, implementation: { web: './x.ts' } })),
    ['UI_MANIFEST_INVALID@implementation'],
  );
  assert.deepEqual(
    codePaths(validateComponentManifest({ ...composite, commands: { export: {} } })),
    ['UI_MANIFEST_INVALID@commands.export.forward'],
  );
  assert.deepEqual(
    codePaths(
      validateComponentManifest({
        ...composite,
        dataSources: { records: { source: 'props.records', kind: 'nope' } },
      }),
    ),
    ['UI_MANIFEST_INVALID@dataSources.records.kind'],
  );
  assert.deepEqual(
    codePaths(validateComponentManifest({ ...composite, dependencies: { 'Acme/x': '^1.0.0' } })),
    ['UI_MANIFEST_INVALID@dependencies.Acme/x'],
  );
});

test('normalizeManifest fills defaults and preserves raw source', () => {
  const normalized = normalizeManifest(nativeBase());
  assert.equal(normalized.type, 'acme/chart');
  assert.equal(normalized.version, '1.0.0');
  assert.equal(normalized.tier, 'native');
  assert.deepEqual(normalized.profiles, ['web']);
  assert.deepEqual(normalized.props, { title: { type: 'string' } });
  assert.deepEqual(normalized.events, {});
  assert.deepEqual(normalized.commands, {});
  assert.deepEqual(normalized.slots, {});
  assert.deepEqual(normalized.dependencies, {});
  assert.equal(normalized.deprecated, false);
  assert.deepEqual(normalized.inherits, []);
  assert.deepEqual(normalized.implementation, { web: './chart.ts' });
  assert.deepEqual(normalized.raw, nativeBase());

  const empty = normalizeManifest(null);
  assert.equal(empty.type, '');
  assert.equal(empty.version, '0.0.0');
  assert.equal(empty.tier, 'composite');
  assert.deepEqual(empty.profiles, []);
  assert.deepEqual(empty.raw, {});

  assert.equal(isManifestDeprecated(normalizeManifest({ ...nativeBase(), deprecated: true })), true);
  assert.equal(isManifestDeprecated(normalized), false);
});

test('builtin manifests cover the 15 ui components', () => {
  assert.deepEqual(BUILTIN_UI_TYPES, [
    'ui/text',
    'ui/heading',
    'ui/button',
    'ui/form',
    'ui/input-text',
    'ui/input-number',
    'ui/input-boolean',
    'ui/textarea',
    'ui/select',
    'ui/alert',
    'ui/badge',
    'ui/card',
    'ui/spinner',
    'ui/dialog',
    'ui/raw-html',
  ]);
  assert.equal(BUILTIN_UI_TYPES.length, 15);
  assert.equal(Object.keys(BUILTIN_MANIFESTS).length, 15);
  assert.equal(Object.keys(BUILTIN_NORMALIZED).length, 15);
  assert.equal(BUILTIN_MANIFESTS['ui/text'].tier, 'native');
  assert.equal(BUILTIN_MANIFESTS['ui/card'].tier, 'native');
  assert.ok(BUILTIN_MANIFESTS['ui/button'].props.textKey);
  assert.equal(BUILTIN_MANIFESTS['ui/dialog'].profiles.includes('email'), false);
  assert.equal(BUILTIN_MANIFESTS['ui/text'].profiles.includes('email'), true);
  assert.deepEqual([...OVERLAY_TYPES], ['ui/dialog']);
  assert.deepEqual([...INTERACTIVE_REQUIRES_LABEL], [
    'ui/button',
    'ui/input-text',
    'ui/input-number',
    'ui/input-boolean',
    'ui/textarea',
    'ui/select',
  ]);
});

test('normalizeManifestCollection accepts arrays, nested type/version maps and rejects flat objects', () => {
  const arrayItems = normalizeManifestCollection([chartManifest()]);
  assert.equal(arrayItems.length, 1);
  assert.equal(arrayItems[0].path, 'manifests[0]');
  assert.equal(arrayItems[0].manifest.type, 'acme/chart');

  const nestedItems = normalizeManifestCollection({ 'acme/chart': { '1.2.0': chartManifest() } });
  assert.equal(nestedItems.length, 1);
  assert.equal(nestedItems[0].path, 'acme/chart@1.2.0');
  assert.equal(nestedItems[0].manifest.version, '1.2.0');

  const flat = normalizeManifestCollection(chartManifest());
  assert.equal(flat.length, Object.keys(chartManifest()).length);
  assert.equal(flat[0].path, 'type');

  assert.deepEqual(normalizeManifestCollection(null), []);
});

test('buildRegistry validates manifests and reports duplicates, reserved namespace, i18n conflicts and cycles', () => {
  const registry = buildRegistry([chartManifest(), panelManifest()]);
  assert.deepEqual(
    registry.entries.map((entry) => `${entry.type}@${entry.version}`),
    ['acme/chart@1.2.0', 'acme/panel@1.0.0'],
  );
  assert.deepEqual([...registry.byType.keys()], ['acme/chart', 'acme/panel']);
  assert.deepEqual(registry.diagnostics, []);

  assert.deepEqual(codePaths(buildRegistry([chartManifest(), chartManifest()]).diagnostics), [
    'UI_TYPE_DUPLICATE@manifests[1]',
  ]);
  assert.deepEqual(codePaths(buildRegistry([{ ...chartManifest(), type: 'ui/custom' }]).diagnostics), [
    'UI_NAMESPACE_RESERVED@manifests[0]',
  ]);
  assert.deepEqual(
    codePaths(buildRegistry([{ ...chartManifest(), type: 'ui/custom' }], { allowReservedUiNamespace: true }).diagnostics),
    [],
  );
  assert.deepEqual(
    codePaths(
      buildRegistry([
        { ...chartManifest(), i18n: { namespace: 'acme.ui' } },
        { ...panelManifest(), i18n: { namespace: 'acme.ui' } },
      ]).diagnostics,
    ),
    ['UI_MANIFEST_INVALID@manifests[1].i18n.namespace'],
  );
  assert.deepEqual(codePaths(buildRegistry([{ ...chartManifest(), version: 'bad' }]).diagnostics), [
    'UI_MANIFEST_INVALID@manifests[0].version',
  ]);

  const cycleA = { ...chartManifest(), type: 'acme/a', dependencies: { 'acme/b': '^1.0.0' } };
  const cycleB = { ...chartManifest(), type: 'acme/b', dependencies: { 'acme/a': '^1.0.0' } };
  const cycleRegistry = buildRegistry([cycleA, cycleB]);
  assert.deepEqual(codePaths(cycleRegistry.diagnostics), ['UI_COMPONENT_CYCLE@dependencies.acme/a']);
  assert.deepEqual(resolveManifestDependencies(cycleA, cycleRegistry).diagnostics, []);

  assert.deepEqual(
    codePaths(
      buildRegistry([compositeBase()], {
        documents: { 'acme/report': { ...contractDoc(), name: 'wrong' } },
      }).diagnostics,
    ),
    ['UI_MANIFEST_INVALID@manifests[0].doc.name'],
  );
  assert.deepEqual(
    codePaths(
      buildRegistry([chartManifest(), compositeBase()], {
        documents: { 'acme/report': { ...contractDoc(), name: 'wrong' } },
        manifests: { 'acme/chart': chartManifest() },
      }).diagnostics,
    ),
    ['UI_MANIFEST_INVALID@manifests[1].doc.name'],
  );

  assert.equal(isValidRegistryType('acme/chart'), true);
  assert.equal(isValidRegistryType('nope'), false);

  const builtins = buildRegistry([]);
  registerBuiltins(builtins);
  assert.equal(builtins.entries.length, 15);
  assert.equal(builtins.byType.has('ui/card'), true);
});

test('resolveComponentVersion resolves ranges, exact pins and reports unresolved/incompatible versions', () => {
  const registry = buildRegistry([chartManifest(), panelManifest()]);

  const found = resolveComponentVersion(registry, 'acme/chart');
  assert.equal(found.type, 'acme/chart');
  assert.equal(found.version, '1.2.0');
  assert.deepEqual(found.diagnostics, []);

  const missing = resolveComponentVersion(registry, 'acme/nope');
  assert.equal(missing.version, null);
  assert.equal(missing.manifest, null);
  assert.deepEqual(codePaths(missing.diagnostics), ['UI_VERSION_UNRESOLVED@']);

  const incompatible = resolveComponentVersion(registry, 'acme/chart', [{ kind: 'range', value: '^2.0.0' }]);
  assert.equal(incompatible.version, null);
  assert.deepEqual(codePaths(incompatible.diagnostics), ['UI_VERSION_INCOMPATIBLE@']);

  const exact = resolveComponentVersion(registry, 'acme/chart', [
    { kind: 'exact', value: '1.2.0', path: 'root' },
  ]);
  assert.equal(exact.version, '1.2.0');
  assert.deepEqual(exact.diagnostics, []);

  const exactMissing = resolveComponentVersion(registry, 'acme/chart', [
    { kind: 'exact', value: '1.0.0', path: 'root' },
  ]);
  assert.equal(exactMissing.version, null);
  assert.deepEqual(codePaths(exactMissing.diagnostics), ['UI_VERSION_INCOMPATIBLE@root']);
});

test('resolveManifestDependencies resolves transitive dependencies and reports unresolved types', () => {
  const registry = buildRegistry([chartManifest(), panelManifest()]);
  assert.deepEqual(resolveManifestDependencies(panelManifest(), registry), {
    resolved: [{ type: 'acme/chart', version: '1.2.0' }],
    diagnostics: [],
  });

  const emptyRegistry = buildRegistry([]);
  const unresolved = resolveManifestDependencies(
    { ...panelManifest(), dependencies: { 'ui/card': '^1.0.0' } },
    emptyRegistry,
  );
  assert.deepEqual(unresolved.resolved, []);
  assert.deepEqual(codePaths(unresolved.diagnostics), ['UI_VERSION_UNRESOLVED@']);
});

test('checkCompositeContract validates document name, dataSources, forward commands and emitted events', () => {
  const manifest = normalizeManifest(compositeBase());
  const doc = contractDoc();
  assert.deepEqual(checkCompositeContract(manifest, doc), []);
  assert.deepEqual(checkCompositeContract(manifest, doc, { manifests: { 'acme/chart': chartManifest() } }), []);
  assert.deepEqual(codePaths(checkCompositeContract(manifest, null)), ['UI_MANIFEST_INVALID@doc']);
  assert.deepEqual(codePaths(checkCompositeContract(manifest, { ...doc, name: 'other' })), [
    'UI_MANIFEST_INVALID@doc.name',
  ]);
  assert.deepEqual(codePaths(checkCompositeContract(manifest, { ...doc, dataSources: {} })), [
    'UI_MANIFEST_INVALID@dataSources.records',
  ]);
  assert.deepEqual(
    codePaths(checkCompositeContract(manifest, { ...doc, dataSources: { records: { source: 'props.other' } } })),
    ['UI_MANIFEST_INVALID@dataSources.records.source'],
  );
  assert.deepEqual(
    codePaths(checkCompositeContract(manifest, { ...doc, root: { id: 'other', type: 'acme/chart' } })),
    ['UI_COMMAND_FORWARD_INVALID@commands.export.forward.target'],
  );
  assert.deepEqual(
    codePaths(
      checkCompositeContract(manifest, doc, {
        manifests: { 'acme/chart': { ...chartManifest(), commands: {} } },
      }),
    ),
    ['UI_COMMAND_FORWARD_INVALID@commands.export.forward.command'],
  );
  assert.deepEqual(
    codePaths(
      checkCompositeContract(manifest, doc, {
        manifests: {
          'acme/chart': { ...chartManifest(), commands: { export: { params: { mode: 'string' } } } },
        },
      }),
    ),
    ['UI_MANIFEST_DRIFT@commands.export.params'],
  );
  assert.deepEqual(
    codePaths(
      checkCompositeContract(manifest, {
        ...doc,
        root: {
          ...doc.root,
          events: { press: { type: 'local', effects: [{ type: 'emit', event: 'unknownEvent' }] } },
        },
      }),
    ),
    ['UI_EVENT_UNDECLARED@events.unknownEvent'],
  );
});

test('sanitizeRawHtml enforces the element/attribute catalog and rejects unsafe markup', () => {
  assert.ok(ALLOWED_RAW_HTML_ELEMENTS.includes('p'));
  assert.ok(ALLOWED_RAW_HTML_ELEMENTS.includes('article'));
  assert.ok(ALLOWED_RAW_HTML_ELEMENTS.includes('img'));
  assert.ok(!ALLOWED_RAW_HTML_ELEMENTS.includes('script'));
  assert.ok(ALLOWED_RAW_HTML_ATTRIBUTES.includes('aria-label'));
  assert.ok(ALLOWED_RAW_HTML_ATTRIBUTES.includes('role'));

  const simple = sanitizeRawHtml('<p title="Hi">Hello</p>');
  assert.equal(simple.ok, true);
  assert.equal(simple.html, '<p title="Hi">Hello</p>');
  assert.deepEqual(simple.diagnostics, []);
  assert.equal(simple.descriptor.mode, 'html');
  assert.equal(simple.descriptor.html, '<p title="Hi">Hello</p>');
  assert.deepEqual(simple.descriptor.allowedTags, ALLOWED_RAW_HTML_ELEMENTS);
  assert.deepEqual(simple.descriptor.allowedAttributes, ALLOWED_RAW_HTML_ATTRIBUTES);

  const forbiddenAttr = sanitizeRawHtml('<p data-x="1">Hello</p>');
  assert.equal(forbiddenAttr.ok, false);
  assert.equal(forbiddenAttr.html, '');
  assert.deepEqual(codes(forbiddenAttr.diagnostics), ['UI_RAWHTML_INVALID']);
  assert.match(forbiddenAttr.diagnostics[0].message, /data-x/);

  const eventAttr = sanitizeRawHtml('<p onclick="x()">Hello</p>');
  assert.equal(eventAttr.ok, false);
  assert.match(eventAttr.diagnostics[0].message, /onclick/);

  const script = sanitizeRawHtml('<p>ok</p><script>bad()</script>');
  assert.equal(script.ok, false);
  assert.equal(script.diagnostics.length, 2);
  assert.match(script.diagnostics[0].message, /script/);

  const templating = sanitizeRawHtml('<p>{{name}}</p>');
  assert.equal(templating.ok, false);
  assert.equal(codes(templating.diagnostics)[0], 'UI_RAWHTML_INVALID');

  const unclosed = sanitizeRawHtml('<p>Hello');
  assert.equal(unclosed.ok, false);
  assert.match(unclosed.diagnostics[0].message, /Unclosed element/);

  const badSrcScheme = sanitizeRawHtml('<img src="javascript:alert(1)" alt="A">');
  assert.equal(badSrcScheme.ok, false);
  assert.match(badSrcScheme.diagnostics[0].message, /Image src scheme/);

  const badHref = sanitizeRawHtml('<a href="javascript:alert(1)">x</a>');
  assert.equal(badHref.ok, false);
  assert.match(badHref.diagnostics[0].message, /Href URL scheme/);

  const duplicateId = sanitizeRawHtml('<p id="x">a</p><p id="x">b</p>');
  assert.equal(duplicateId.ok, false);

  const withPath = sanitizeRawHtml('<p data-x="1">x</p>', { path: 'root.props.html' });
  assert.equal(withPath.diagnostics[0].path, 'root.props.html');
});

test('sanitizeRawHtml applies allowlist and asset/src modes', () => {
  const allowedOrigin = { allowlist: { origins: ['https://cdn.example.com'] } };

  const imgAllowed = sanitizeRawHtml('<img src="https://cdn.example.com/a.png" alt="A">', allowedOrigin);
  assert.equal(imgAllowed.ok, true);
  assert.equal(imgAllowed.html, '<img alt="A" src="https://cdn.example.com/a.png">');

  const imgDenied = sanitizeRawHtml('<img src="https://cdn.example.com/a.png" alt="A">', {
    allowlist: { origins: ['https://other.example.com'] },
  });
  assert.equal(imgDenied.ok, true);
  assert.equal(imgDenied.html, '');

  const imgDefault = sanitizeRawHtml('<img src="https://cdn.example.com/a.png" alt="A">');
  assert.equal(imgDefault.ok, true);
  assert.equal(imgDefault.html, '');

  const imgAssetDenied = sanitizeRawHtml('<img src="https://cdn.example.com/a.png" alt="A">', {
    allowlist: { assets: ['https://cdn.example.com/a.png'] },
  });
  assert.equal(imgAssetDenied.ok, true);
  assert.equal(imgAssetDenied.html, '');

  const linkWithoutAllowlist = sanitizeRawHtml('<a href="https://cdn.example.com/x" target="_blank">x</a>');
  assert.equal(linkWithoutAllowlist.ok, true);
  assert.equal(linkWithoutAllowlist.html, '<a target="_blank" rel="noopener noreferrer">x</a>');

  const linkAllowed = sanitizeRawHtml(
    '<a href="https://cdn.example.com/x" target="_blank">x</a>',
    allowedOrigin,
  );
  assert.equal(linkAllowed.ok, true);
  assert.equal(
    linkAllowed.html,
    '<a target="_blank" href="https://cdn.example.com/x" rel="noopener noreferrer">x</a>',
  );

  const localLink = sanitizeRawHtml('<a href="/local">x</a>');
  assert.equal(localLink.ok, true);
  assert.equal(localLink.html, '<a href="/local">x</a>');

  const explicitRel = sanitizeRawHtml('<a href="/x" rel="noopener">x</a>');
  assert.equal(explicitRel.html, '<a href="/x" rel="noopener">x</a>');
  const mergedRel = sanitizeRawHtml('<a href="/x" target="_blank" rel="external">x</a>');
  assert.equal(mergedRel.html, '<a target="_blank" href="/x" rel="external noopener noreferrer">x</a>');

  const assetMode = sanitizeRawHtml('assets/logo.png', { mode: 'asset' });
  assert.equal(assetMode.ok, true);
  assert.equal(assetMode.html, 'assets/logo.png');
  assert.equal(assetMode.descriptor.mode, 'asset');

  const srcMode = sanitizeRawHtml('https://cdn.example.com/a.png', { mode: 'src' });
  assert.equal(srcMode.ok, true);
  assert.equal(srcMode.html, 'https://cdn.example.com/a.png');
  assert.equal(srcMode.descriptor.mode, 'src');

  const customTags = sanitizeRawHtml('<p>Hi</p>', { allowlist: { tags: ['p'] } });
  assert.equal(customTags.ok, true);
  assert.equal(customTags.html, '<p>Hi</p>');
});

test('validateRawHtmlAsset, validateRawHtmlSrc and validateRawHtmlSource enforce URL policies', () => {
  assert.deepEqual(validateRawHtmlAsset('assets/logo.png'), []);
  assert.deepEqual(codes(validateRawHtmlAsset('../secret.png')), ['UI_RAWHTML_SOURCE_INVALID']);
  assert.deepEqual(codes(validateRawHtmlAsset('https://cdn.example.com/a.png')), [
    'UI_RAWHTML_SOURCE_INVALID',
  ]);
  assert.deepEqual(
    codes(validateRawHtmlAsset('assets/logo.png', { assets: ['assets/other.png'] })),
    ['UI_RAWHTML_ALLOWLIST_DENIED'],
  );

  assert.deepEqual(validateRawHtmlSrc('https://cdn.example.com/a.png'), []);
  assert.deepEqual(codes(validateRawHtmlSrc('http://cdn.example.com/a.png')), [
    'UI_RAWHTML_SOURCE_INVALID',
  ]);
  assert.deepEqual(codes(validateRawHtmlSrc('https://user:pass@cdn.example.com/a.png')), [
    'UI_RAWHTML_SOURCE_INVALID',
  ]);
  assert.deepEqual(codes(validateRawHtmlSrc('https://cdn.example.com/a.png#frag')), [
    'UI_RAWHTML_SOURCE_INVALID',
  ]);
  assert.deepEqual(
    codes(validateRawHtmlSrc('https://cdn.example.com/a.png', { origins: ['https://other.example.com'] })),
    ['UI_RAWHTML_ALLOWLIST_DENIED'],
  );

  assert.deepEqual(validateRawHtmlSource('asset', 'assets/a.png'), []);
  assert.deepEqual(
    codes(
      validateRawHtmlSource('src', 'https://cdn.example.com/a.png', {
        allowlist: { origins: ['https://other.example.com'] },
      }),
    ),
    ['UI_RAWHTML_ALLOWLIST_DENIED'],
  );

  assert.equal(isRawHtmlAllowlist({}), true);
  assert.equal(isRawHtmlAllowlist(null), false);
  const diagnostic = rawHtmlDiagnostic('UI_RAWHTML_INVALID', 'bad');
  assert.equal(diagnostic.code, 'UI_RAWHTML_INVALID');
  assert.equal(diagnostic.severity, 'error');
  assert.equal(diagnostic.source, 'language');
});
