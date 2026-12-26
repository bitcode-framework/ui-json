import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTION_TYPE_NAMES,
  EFFECT_TYPE_NAMES,
  IMPERATIVE_EFFECTS,
  PRINT_FORBIDDEN_EFFECTS,
  LAYER_H_ACTION_TYPES,
  validateProfile,
  resolveProfileManifest,
  baselineProfiles,
  BASELINE_PROFILE_MANIFESTS,
  profileSupportsRawHtml,
  profileSupportsAction,
  profileSupportsEffect,
  profileSupportsImperativeEffect,
  profileSupportsOverlay,
  profileSupportsRouter,
  profileDescriptorsInert,
  profileSupportsLayerH,
  profileComponentListed,
  HYDRATION_SNAPSHOT_FIELDS,
  HYDRATION_SNAPSHOT_REQUIRED_FIELDS,
  HYDRATION_SNAPSHOT_DEFAULT_MAX_BYTES,
  HYDRATION_SNAPSHOT_HARD_MAX_BYTES,
  buildHydrationSnapshot,
  validateHydrationSnapshot,
  serializeHydrationSnapshot,
  compareHydrationSnapshots,
  utf8ByteLength,
} from '../src/index.ts';

const codePaths = (diagnostics) =>
  diagnostics.map((diagnostic) => `${diagnostic.code}@${diagnostic.path ?? ''}`);
const PROFILE_NAMES = ['web', 'web-ssr', 'flutter', 'react-native', 'email', 'print'];
const capabilitiesFor = (profile) => resolveProfileManifest(profile).capabilities;
const sampleSnapshot = () => buildHydrationSnapshot({
  values: { name: 'A' },
  locale: 'en',
  dir: 'ltr',
  clock: 1000,
});

test('profile manifest constants expose the normative capabilities vocabulary', () => {
  assert.deepEqual(ACTION_TYPE_NAMES, [
    'operation',
    'model',
    'url',
    'local',
    'handler',
    'ref',
    'command',
  ]);
  assert.deepEqual(EFFECT_TYPE_NAMES, [
    'setValue',
    'setMeta',
    'setError',
    'resetForm',
    'refreshDataSource',
    'invalidateKey',
    'toast',
    'navigate',
    'emit',
    'focus',
    'scrollTo',
    'measure',
  ]);
  assert.deepEqual([...IMPERATIVE_EFFECTS], ['focus', 'scrollTo', 'measure']);
  assert.deepEqual([...PRINT_FORBIDDEN_EFFECTS], ['focus', 'scrollTo', 'measure', 'navigate']);
  assert.deepEqual([...LAYER_H_ACTION_TYPES], ['handler', 'ref']);
});

test('baselineProfiles provides all six profiles with the normative capability matrix', () => {
  const profiles = baselineProfiles();
  assert.deepEqual(Object.keys(profiles), PROFILE_NAMES);
  assert.equal(profiles, BASELINE_PROFILE_MANIFESTS);
  assert.deepEqual(profiles.web.capabilities.styles, {
    reactive: true,
    states: ['hover', 'focus', 'focusVisible', 'active', 'disabled', 'selected', 'invalid'],
    breakpoints: ['sm', 'md', 'lg', 'xl'],
    containerQueries: true,
    transitions: true,
    animations: true,
    printBreaks: false,
  });
  assert.equal(profiles.web.capabilities.rawHtml, true);
  assert.equal(profiles.web.capabilities.layerH, true);
  assert.equal(profiles['web-ssr'].capabilities.rawHtml, false);
  assert.equal(profiles['web-ssr'].capabilities.layerH, false);
  assert.ok(!profiles['web-ssr'].capabilities.actions.includes('handler'));
  assert.ok(!profiles['web-ssr'].capabilities.actions.includes('ref'));
  assert.deepEqual(profiles.email.capabilities.actions, []);
  assert.deepEqual(profiles.email.capabilities.effects, []);
  assert.deepEqual(profiles.print.capabilities.actions, ['local']);
  assert.deepEqual(profiles.print.capabilities.effects, []);
  assert.deepEqual(profiles.print.capabilities.styles, {
    reactive: false,
    states: [],
    breakpoints: [],
    containerQueries: false,
    transitions: false,
    animations: false,
    printBreaks: true,
  });
  for (const profile of PROFILE_NAMES) {
    assert.deepEqual(validateProfile(profiles[profile]), [], profile);
  }
});

test('validateProfile accepts all baselines and rejects malformed or contradictory capability manifests', () => {
  const profiles = baselineProfiles();
  assert.deepEqual(codePaths(validateProfile(null)), ['UI_SCHEMA_INVALID@']);
  assert.deepEqual(codePaths(validateProfile({ ...profiles.web, profile: 'desktop' })), [
    'PROFILE_UNKNOWN@profile',
  ]);
  assert.deepEqual(codePaths(validateProfile({ ...profiles.web, extra: 1 })), ['UI_UNKNOWN_FIELD@extra']);
  assert.deepEqual(codePaths(validateProfile({ profile: 'web' })), ['UI_SCHEMA_INVALID@capabilities']);
  assert.deepEqual(
    codePaths(validateProfile({ ...profiles.web, capabilities: { ...profiles.web.capabilities, rawHtml: 'yes' } })),
    ['UI_SCHEMA_INVALID@capabilities.rawHtml'],
  );
  assert.deepEqual(
    codePaths(validateProfile({ ...profiles.web, capabilities: { ...profiles.web.capabilities, layerH: undefined } })),
    ['UI_SCHEMA_INVALID@capabilities.layerH'],
  );
  assert.deepEqual(
    codePaths(
      validateProfile({
        ...profiles['web-ssr'],
        capabilities: { ...profiles['web-ssr'].capabilities, rawHtml: true },
      }),
    ),
    ['UI_SCHEMA_INVALID@capabilities.rawHtml'],
  );
  assert.deepEqual(
    codePaths(
      validateProfile({
        ...profiles.email,
        capabilities: { ...profiles.email.capabilities, actions: [...ACTION_TYPE_NAMES] },
      }),
    ),
    [
      'PROFILE_LAYER_H_UNSUPPORTED@capabilities.actions[4]',
      'PROFILE_LAYER_H_UNSUPPORTED@capabilities.actions[5]',
      'PROFILE_ACTION_UNSUPPORTED@capabilities.actions',
    ],
  );
  assert.deepEqual(
    codePaths(
      validateProfile({
        ...profiles.print,
        capabilities: {
          ...profiles.print.capabilities,
          styles: { ...profiles.print.capabilities.styles, printBreaks: false },
        },
      }),
    ),
    ['PROFILE_STYLE_UNSUPPORTED@capabilities.styles.printBreaks'],
  );
  assert.deepEqual(
    codePaths(
      validateProfile({
        ...profiles['web-ssr'],
        capabilities: { ...profiles['web-ssr'].capabilities, actions: ['handler'] },
      }),
    ),
    ['PROFILE_LAYER_H_UNSUPPORTED@capabilities.actions[0]'],
  );
  assert.deepEqual(
    codePaths(
      validateProfile({
        ...profiles.web,
        capabilities: { ...profiles.web.capabilities, actions: ['nope'] },
      }),
    ),
    ['UI_SCHEMA_INVALID@capabilities.actions[0]'],
  );
  assert.deepEqual(
    codePaths(
      validateProfile({
        ...profiles.web,
        capabilities: { ...profiles.web.capabilities, effects: ['nope'] },
      }),
    ),
    ['UI_SCHEMA_INVALID@capabilities.effects[0]'],
  );
  assert.deepEqual(
    codePaths(
      validateProfile({
        ...profiles.web,
        capabilities: { ...profiles.web.capabilities, styles: { states: ['nope'] } },
      }),
    ),
    ['UI_SCHEMA_INVALID@capabilities.styles.states[0]'],
  );
});

test('resolveProfileManifest resolves baseline ids and custom manifests', () => {
  const web = resolveProfileManifest('web');
  assert.equal(web.profile, 'web');
  assert.equal(web.manifest.profile, 'web');
  assert.deepEqual(web.diagnostics, []);
  assert.deepEqual(Object.keys(web.capabilities), [
    'profile',
    'rawHtml',
    'layerH',
    'actions',
    'effects',
    'components',
    'styles',
  ]);
  assert.equal(web.capabilities.rawHtml, true);
  assert.equal(web.capabilities.styles.printBreaks, false);

  const unknown = resolveProfileManifest('desktop');
  assert.equal(unknown.profile, null);
  assert.equal(unknown.manifest, null);
  assert.equal(unknown.capabilities, null);
  assert.deepEqual(codePaths(unknown.diagnostics), ['PROFILE_UNKNOWN@profile']);

  const custom = resolveProfileManifest(baselineProfiles().web);
  assert.equal(custom.profile, 'web');
  assert.deepEqual(custom.diagnostics, []);
  assert.equal(custom.capabilities.rawHtml, true);

  const invalid = resolveProfileManifest({ profile: 'web' });
  assert.equal(invalid.profile, null);
  assert.equal(invalid.capabilities, null);
  assert.deepEqual(codePaths(invalid.diagnostics), ['UI_SCHEMA_INVALID@capabilities']);

  const nullInput = resolveProfileManifest(null);
  assert.equal(nullInput.profile, null);
  assert.equal(nullInput.manifest, null);
  assert.equal(nullInput.capabilities, null);
  assert.deepEqual(codePaths(nullInput.diagnostics), ['UI_SCHEMA_INVALID@']);
});

test('capability predicates follow the profile matrix and capability lists', () => {
  const caps = Object.fromEntries(PROFILE_NAMES.map((profile) => [profile, capabilitiesFor(profile)]));

  assert.deepEqual(
    PROFILE_NAMES.map((profile) => [profile, profileSupportsRawHtml(caps[profile])]),
    [
      ['web', true],
      ['web-ssr', false],
      ['flutter', false],
      ['react-native', false],
      ['email', false],
      ['print', false],
    ],
  );
  assert.deepEqual(
    PROFILE_NAMES.map((profile) => [profile, profileSupportsRouter(caps[profile])]),
    [
      ['web', true],
      ['web-ssr', true],
      ['flutter', true],
      ['react-native', true],
      ['email', false],
      ['print', false],
    ],
  );
  assert.deepEqual(
    PROFILE_NAMES.map((profile) => [profile, profileDescriptorsInert(caps[profile])]),
    [
      ['web', false],
      ['web-ssr', true],
      ['flutter', false],
      ['react-native', false],
      ['email', true],
      ['print', true],
    ],
  );
  assert.deepEqual(
    PROFILE_NAMES.map((profile) => [profile, profileSupportsLayerH(caps[profile])]),
    [
      ['web', true],
      ['web-ssr', false],
      ['flutter', true],
      ['react-native', true],
      ['email', false],
      ['print', false],
    ],
  );
  assert.deepEqual(
    PROFILE_NAMES.map((profile) => [profile, profileSupportsOverlay(caps[profile])]),
    [
      ['web', true],
      ['web-ssr', true],
      ['flutter', true],
      ['react-native', true],
      ['email', false],
      ['print', false],
    ],
  );

  assert.deepEqual(profileSupportsAction(caps.web, 'handler'), { ok: true });
  assert.deepEqual(profileSupportsAction(caps['web-ssr'], 'handler'), {
    ok: false,
    code: 'PROFILE_ACTION_UNSUPPORTED',
  });
  assert.deepEqual(profileSupportsAction(caps.print, 'model'), {
    ok: false,
    code: 'PROFILE_ACTION_UNSUPPORTED',
  });
  assert.deepEqual(profileSupportsAction(caps.web, 'command'), { ok: true });
  assert.deepEqual(profileSupportsAction(caps.email, 'command'), {
    ok: false,
    code: 'PROFILE_COMMAND_UNSUPPORTED',
  });
  assert.deepEqual(profileSupportsAction(caps.web, 'nope'), {
    ok: false,
    code: 'PROFILE_ACTION_UNSUPPORTED',
  });

  assert.equal(profileSupportsEffect(caps.web, 'focus'), true);
  assert.equal(profileSupportsEffect(caps.print, 'focus'), false);
  assert.equal(profileSupportsEffect(caps.email, 'setValue'), false);
  assert.equal(profileSupportsEffect(caps.web, 'nope'), false);
  assert.equal(profileSupportsImperativeEffect(caps.web, 'focus'), true);
  assert.equal(profileSupportsImperativeEffect(caps.web, 'setValue'), true);
  assert.equal(profileSupportsImperativeEffect(caps.flutter, 'focus'), false);

  assert.equal(profileComponentListed(caps.web, 'acme/chart'), true);
  assert.equal(profileComponentListed(caps['web-ssr'], 'acme/chart'), false);
  assert.equal(profileComponentListed(caps.email, 'ui/text'), true);
  assert.equal(profileComponentListed(caps.web, 'nope/nope'), false);
  assert.equal(profileComponentListed({ ...caps.web, components: null }, 'anything'), null);
});

test('hydration constants and buildHydrationSnapshot produce the closed snapshot shape', () => {
  assert.deepEqual(HYDRATION_SNAPSHOT_FIELDS, [
    'values',
    'data',
    'meta',
    'permissions',
    'locale',
    'dir',
    'clock',
    'route',
    'catalogVersion',
    'diagnostics',
  ]);
  assert.deepEqual(HYDRATION_SNAPSHOT_REQUIRED_FIELDS, [
    'values',
    'data',
    'meta',
    'permissions',
    'locale',
    'dir',
    'clock',
  ]);
  assert.equal(HYDRATION_SNAPSHOT_DEFAULT_MAX_BYTES, 1048576);
  assert.equal(HYDRATION_SNAPSHOT_HARD_MAX_BYTES, 8388608);

  const minimal = sampleSnapshot();
  assert.deepEqual(minimal, {
    values: { name: 'A' },
    data: {},
    meta: {},
    permissions: {},
    locale: 'en',
    dir: 'ltr',
    clock: 1000,
  });
  assert.deepEqual(Object.keys(minimal), [
    'values',
    'data',
    'meta',
    'permissions',
    'locale',
    'dir',
    'clock',
  ]);

  const full = buildHydrationSnapshot({
    values: { name: 'A' },
    data: { x: 1 },
    meta: { title: 'T' },
    permissions: { canView: true },
    locale: 'en',
    dir: 'rtl',
    clock: 1000,
    route: {
      name: 'home',
      path: '/',
      params: { id: '1' },
      query: { q: 'x' },
      meta: { section: 'main' },
    },
    catalogVersion: 'v1',
    diagnostics: [{ code: 'UI_SCHEMA_INVALID', message: 'x', severity: 'error', source: 'document' }],
  });
  assert.deepEqual(Object.keys(full), [
    'values',
    'data',
    'meta',
    'permissions',
    'locale',
    'dir',
    'clock',
    'route',
    'catalogVersion',
    'diagnostics',
  ]);
  // buildHydrationSnapshot clones the route and diagnostics.
  assert.equal(full.route.path, '/');
  assert.equal(full.diagnostics[0].code, 'UI_SCHEMA_INVALID');

  const coerced = buildHydrationSnapshot({
    values: 'x',
    data: [],
    meta: null,
    permissions: 5,
    locale: 'en',
    dir: 'ltr',
    clock: 0,
  });
  assert.deepEqual(coerced, {
    values: {},
    data: {},
    meta: {},
    permissions: {},
    locale: 'en',
    dir: 'ltr',
    clock: 0,
  });
});

test('validateHydrationSnapshot validates required fields, field types and closed shape', () => {
  const snap = sampleSnapshot();
  assert.deepEqual(validateHydrationSnapshot(snap), []);
  assert.deepEqual(codePaths(validateHydrationSnapshot(null)), ['UI_SCHEMA_INVALID@']);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ values: {}, locale: 'en' })), [
    'UI_SCHEMA_INVALID@data',
    'UI_SCHEMA_INVALID@meta',
    'UI_SCHEMA_INVALID@permissions',
    'UI_SCHEMA_INVALID@dir',
    'UI_SCHEMA_INVALID@clock',
  ]);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, extra: 1 })), ['UI_UNKNOWN_FIELD@extra']);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, dir: 'up' })), ['UI_SCHEMA_INVALID@dir']);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, locale: '' })), ['UI_SCHEMA_INVALID@locale']);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, locale: 5 })), ['UI_SCHEMA_INVALID@locale']);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, clock: 'x' })), ['UI_SCHEMA_INVALID@clock']);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, clock: Infinity })), [
    'UI_SCHEMA_INVALID@clock',
  ]);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, values: [] })), ['UI_SCHEMA_INVALID@values']);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, data: [] })), ['UI_SCHEMA_INVALID@data']);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, route: 'x' })), ['UI_SCHEMA_INVALID@route']);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, route: { path: 5, extra: 1 } })), [
    'UI_UNKNOWN_FIELD@route.extra',
    'UI_SCHEMA_INVALID@route.path',
  ]);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, catalogVersion: 5 })), [
    'UI_SCHEMA_INVALID@catalogVersion',
  ]);
  assert.deepEqual(codePaths(validateHydrationSnapshot({ ...snap, diagnostics: 'x' })), [
    'UI_SCHEMA_INVALID@diagnostics',
  ]);
  assert.deepEqual(
    codePaths(
      validateHydrationSnapshot({
        ...snap,
        diagnostics: [{ code: 'bad', message: 'x' }],
      }),
    ),
    ['UI_SCHEMA_INVALID@diagnostics[0].code', 'UI_SCHEMA_INVALID@diagnostics[0].severity'],
  );
});

test('serializeHydrationSnapshot emits deterministic ordered JSON with escaped script islands and byte bounds', () => {
  const snap = sampleSnapshot();
  const serialized = serializeHydrationSnapshot(snap);
  assert.equal(
    serialized.text,
    '{"values":{"name":"A"},"data":{},"meta":{},"permissions":{},"locale":"en","dir":"ltr","clock":1000}',
  );
  assert.equal(serialized.bytes, 99);
  assert.deepEqual(serialized.diagnostics, []);

  const ordered = serializeHydrationSnapshot(
    buildHydrationSnapshot({
      values: {},
      data: {},
      meta: {},
      permissions: {},
      locale: 'en',
      dir: 'ltr',
      clock: 1,
      route: { path: '/x' },
      catalogVersion: 'c',
      diagnostics: [],
    }),
  );
  assert.equal(
    ordered.text,
    '{"values":{},"data":{},"meta":{},"permissions":{},"locale":"en","dir":"ltr","clock":1,"route":{"path":"/x"},"catalogVersion":"c","diagnostics":[]}',
  );
  assert.equal(ordered.bytes, 146);

  const escaped = serializeHydrationSnapshot(
    buildHydrationSnapshot({
      values: { html: '</script>&\u2028\u2029', unicode: 'é中😀' },
      locale: 'en',
      dir: 'ltr',
      clock: 1,
    }),
  );
  assert.equal(
    escaped.text,
    '{"values":{"html":"\\u003c/script\\u003e\\u0026\\u2028\\u2029","unicode":"é中😀"},"data":{},"meta":{},"permissions":{},"locale":"en","dir":"ltr","clock":1}',
  );
  assert.equal(escaped.bytes, 154);
  assert.ok(!escaped.text.includes('</script>'));
  assert.ok(!escaped.text.includes('\u2028'));

  const tooLarge = serializeHydrationSnapshot(snap, { maxBytes: 10 });
  assert.equal(tooLarge.text, '');
  assert.equal(tooLarge.bytes, 99);
  assert.deepEqual(codePaths(tooLarge.diagnostics), ['UI_SNAPSHOT_TOO_LARGE@']);
  assert.equal(tooLarge.diagnostics[0].severity, 'error');
  assert.equal(tooLarge.diagnostics[0].source, 'ssr');
  assert.match(tooLarge.diagnostics[0].message, /99 bytes/);
  assert.match(tooLarge.diagnostics[0].message, /10 byte/);

  // maxBytes above the hard cap is clamped, not rejected.
  assert.deepEqual(serializeHydrationSnapshot(snap, { maxBytes: 99999999 }).diagnostics, []);
  // Checklist B F6: invalid maxBytes (non-positive / non-integer / non-finite) fails loud
  // with a diagnostic instead of silently falling back to the default bound.
  for (const invalidMaxBytes of [-5, 0, 1.5, NaN, Infinity]) {
    const invalidMax = serializeHydrationSnapshot(snap, { maxBytes: invalidMaxBytes });
    assert.equal(invalidMax.text, '');
    assert.deepEqual(codePaths(invalidMax.diagnostics), ['UI_SCHEMA_INVALID@maxBytes']);
  }

  const invalid = serializeHydrationSnapshot({ values: {} });
  assert.equal(invalid.text, '');
  assert.equal(invalid.bytes, 0);
  assert.ok(invalid.diagnostics.length > 0);
  assert.equal(invalid.diagnostics[0].code, 'UI_SCHEMA_INVALID');
});

test('utf8ByteLength counts UTF-8 bytes and compareHydrationSnapshots reports the first divergence', () => {
  assert.equal(utf8ByteLength('abc'), 3);
  assert.equal(utf8ByteLength('é'), 2);
  assert.equal(utf8ByteLength('中'), 3);
  assert.equal(utf8ByteLength('😀'), 4);
  assert.equal(utf8ByteLength('</script>'), 9);

  const snap = sampleSnapshot();
  assert.deepEqual(compareHydrationSnapshots(snap, snap), []);
  const diff = compareHydrationSnapshots(snap, { ...snap, values: { name: 'B' } });
  assert.deepEqual(codePaths(diff), ['HYDRATION_MISMATCH@snapshot.values.name']);
  assert.equal(diff[0].source, 'ssr');
  assert.match(diff[0].message, /snapshot\.values\.name/);
  const missing = compareHydrationSnapshots(snap, { ...snap, values: {} });
  assert.deepEqual(codePaths(missing), ['HYDRATION_MISMATCH@snapshot.values.name']);
  const arrayDiff = compareHydrationSnapshots(
    { ...snap, values: { list: [1, 2] } },
    { ...snap, values: { list: [1, 3] } },
  );
  assert.deepEqual(codePaths(arrayDiff), ['HYDRATION_MISMATCH@snapshot.values.list[1]']);
});
