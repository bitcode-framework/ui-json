import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaDir = path.join(root, 'schema', 'v1');
const SCHEMA_NAMES = [
  'ui-json',
  'logic',
  'component-manifest',
  'router',
  'profile',
  'render-plan',
  'conformance',
];
const DIR_TO_SCHEMA = {
  'ui-json': 'ui-json',
  logic: 'logic',
  'component-manifest': 'component-manifest',
  router: 'router',
  profile: 'profile',
  'render-plan': 'render-plan',
  conformance: 'conformance',
};

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
const validators = {};

for (const name of SCHEMA_NAMES) {
  const schema = readJson(path.join(schemaDir, `${name}.schema.json`));
  validators[name] = ajv.compile(schema);
}

const validate = (schemaName, value) => validators[schemaName](value);
const errors = (schemaName) => ajv.errorsText(validators[schemaName].errors);

const miniDoc = (overrides = {}) => ({
  name: 'mini',
  root: { type: 'ui/text', props: { textKey: 'ui.x' } },
  ...overrides,
});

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
  let count = 0;
  for (const [dirName, schemaName] of Object.entries(DIR_TO_SCHEMA)) {
    const dir = path.join(root, 'examples', 'positive', dirName);
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    assert.ok(files.length > 0, `positive/${dirName} has examples`);
    for (const file of files) {
      const doc = readJson(path.join(dir, file));
      assert.equal(validate(schemaName, doc), true, `${dirName}/${file}: ${errors(schemaName)}`);
      count += 1;
    }
  }
  assert.equal(count, 86, 'expected 86 positive examples across the 7 schemas');
});

test('schema-negative examples are rejected', () => {
  let count = 0;
  for (const [dirName, schemaName] of Object.entries(DIR_TO_SCHEMA)) {
    const dir = path.join(root, 'examples', 'negative', dirName);
    if (!existsSync(dir)) continue;
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    assert.ok(files.length > 0, `negative/${dirName} has examples`);
    for (const file of files) {
      const doc = readJson(path.join(dir, file));
      assert.equal(
        validate(schemaName, doc),
        false,
        `${dirName}/${file} should be rejected (${errors(schemaName)})`,
      );
      count += 1;
    }
  }
  assert.equal(count, 230, 'expected 230 schema-negative examples rejected');
});

test('semantic-negative documents are schema-valid (they require semantic rules)', () => {
  const semanticDir = path.join(root, 'examples', 'negative', 'semantic');
  const caseDirs = readdirSync(semanticDir).sort();
  assert.ok(caseDirs.length >= 20);
  for (const dirName of caseDirs) {
    const doc = readJson(path.join(semanticDir, dirName, 'document.json'));
    assert.equal(validate('ui-json', doc), true, `${dirName}: ${errors('ui-json')}`);
  }
});

test('ui-json documents reject in-document markers and legacy surfaces', () => {
  const base = miniDoc();
  assert.equal(validate('ui-json', base), true);
  for (const forbidden of [
    { $schema: 'x' },
    { schema_version: 'v1' },
    { specVersion: 'v1' },
    { profile: 'web' },
    { blocks: [] },
    { kind: 'page' },
  ]) {
    assert.equal(validate('ui-json', { ...base, ...forbidden }), false, JSON.stringify(forbidden));
  }
  for (const forbidden of [
    { blockId: 'ui.text' },
    { componentRef: 'components@field/text' },
    { inputs: { value: { $expr: 'values.x' } } },
    { bindings: { values: { a: 1 } } },
    { visible: true },
    { repeat: { items: 'values.items' } },
    { actions: { press: { type: 'local', effects: [] } } },
    { $if: true, then: base.root },
  ]) {
    assert.equal(
      validate('ui-json', { name: 'mini', root: { ...base.root, ...forbidden } }),
      false,
      `legacy node surface ${JSON.stringify(forbidden)} must be rejected`,
    );
  }
});

test('control nodes are discriminated by $if/$for/$slot and never mix type or style', () => {
  assert.equal(
    validate(
      'ui-json',
      miniDoc({
        root: {
          $if: 'values.ok',
          then: { type: 'ui/text', props: { textKey: 'a' } },
          elif: [{ when: 'values.alt', then: { type: 'ui/text', props: { textKey: 'b' } } }],
          else: { type: 'ui/text', props: { textKey: 'c' } },
        },
      }),
    ),
    true,
  );
  assert.equal(
    validate(
      'ui-json',
      miniDoc({
        root: {
          $for: { items: 'values.rows', as: 'row', index: 'idx', key: '$self.id' },
          children: { type: 'ui/text', props: { textExpr: { $expr: 'args.row.name' } } },
          empty: { type: 'ui/text', props: { textKey: 'empty' } },
        },
      }),
    ),
    true,
    errors('ui-json'),
  );
  assert.equal(
    validate('ui-json', miniDoc({ slots: { main: {} }, root: { $slot: 'main' } })),
    true,
  );
  assert.equal(
    validate('ui-json', miniDoc({ root: { $if: true, then: [], else: null } })),
    false,
    'empty node list in then is rejected',
  );
  assert.equal(
    validate('ui-json', miniDoc({ root: { $if: true, then: baseTextNode(), type: 'ui/text' } })),
    false,
    'control node with type is rejected',
  );
  assert.equal(
    validate(
      'ui-json',
      miniDoc({ root: { $if: true, then: baseTextNode(), style: { display: 'flex' } } }),
    ),
    false,
    'style on control node is rejected',
  );
  assert.equal(
    validate(
      'ui-json',
      miniDoc({
        slots: { default: {} },
        root: { type: 'ui/card', slots: { default: baseTextNode() } },
      }),
    ),
    false,
    'call-site slots.default is forbidden (children is the default slot)',
  );
});

function baseTextNode() {
  return { type: 'ui/text', props: { textKey: 'x' } };
}

test('value-or-expression wrappers, $literal escapes and bare-AST rejection behave deterministically', () => {
  const withProps = (props) =>
    miniDoc({ root: { type: 'ui/input-text', props: { name: 'q', labelKey: 'q', ...props } } });
  assert.equal(
    validate('ui-json', withProps({ value: { $expr: 'values.x' } })),
    true,
    errors('ui-json'),
  );
  assert.equal(validate('ui-json', withProps({ value: { $expr: { kind: 'path', path: 'values.x' } } })), true);
  assert.equal(validate('ui-json', withProps({ disabled: { $expr: 'values.locked' } })), true);
  assert.equal(validate('ui-json', withProps({ value: { $bind: 'values.q' } })), true);
  assert.equal(
    validate('ui-json', withProps({ data: { $literal: { $expr: 'literal', kind: 'path' } } })),
    true,
  );
  assert.equal(
    validate('ui-json', withProps({ value: { $expr: 'values.x', extra: 1 } })),
    false,
    'wrapper mixed with another key is a conflict',
  );
  assert.equal(
    validate('ui-json', withProps({ value: { kind: 'path', path: 'values.x' } })),
    false,
    'bare AST is not a value-or-expression',
  );
  assert.equal(
    validate('ui-json', withProps({ value: { $expr: { kind: 'literal', value: { nested: 1 } } } })),
    false,
    'expression literal accepts primitives only',
  );
  assert.equal(
    validate('ui-json', withProps({ value: { $expr: { kind: 'op', op: 'xor', args: [] } } })),
    true,
    'operator membership is semantic, not schema-enumerated',
  );
  assert.equal(
    validate('ui-json', withProps({ value: { $expr: 'x'.repeat(4097) } })),
    false,
    'expression text is capped at 4096 characters',
  );
  assert.equal(
    validate('ui-json', withProps({ value: { $expr: 'x'.repeat(4096) } })),
    true,
  );
});

test('state initial values reject $bind and accept $expr/literals', () => {
  assert.equal(validate('ui-json', miniDoc({ state: { count: 0 } })), true);
  assert.equal(validate('ui-json', miniDoc({ state: { total: { $expr: 'args.base' } } })), true);
  assert.equal(validate('ui-json', miniDoc({ state: { total: { $bind: 'values.total' } } })), false);
});

test('uses pins are required for cross-module paths and optional for local paths', () => {
  const docWithUses = (entry) => miniDoc({ uses: { pricing: entry } });
  assert.equal(validate('ui-json', docWithUses({ path: 'pricing' })), true);
  assert.equal(validate('ui-json', docWithUses({ path: 'logic/helpers' })), true);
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
  assert.equal(
    validate('ui-json', docWithUses({ path: 'crm::pricing', version: '1.2.3', sha256: 'a'.repeat(64) })),
    true,
  );
  assert.equal(validate('ui-json', docWithUses({ path: '../escape' })), false);
  assert.equal(validate('ui-json', miniDoc({ uses: { values: { path: 'pricing' } } })), false);
});

test('command actions are typed and static (Amendment 2)', () => {
  const commandDoc = (action) =>
    miniDoc({
      root: {
        type: 'ui/form',
        children: [
          { type: 'ui/input-text', id: 'nameInput', props: { name: 'name', labelKey: 'x' } },
          { type: 'ui/button', props: { textKey: 'b' }, events: { press: action } },
        ],
      },
    });
  assert.equal(
    validate(
      'ui-json',
      commandDoc({ type: 'command', target: 'nameInput', command: 'focus' }),
    ),
    true,
    errors('ui-json'),
  );
  assert.equal(
    validate(
      'ui-json',
      commandDoc({
        type: 'command',
        target: 'nameInput',
        command: 'reset',
        input: { $expr: 'values.selected' },
        itemKey: { $expr: 'values.id' },
        onSuccess: [{ type: 'toast', level: 'info', messageKey: 'done' }],
      }),
    ),
    true,
    errors('ui-json'),
  );
  assert.equal(validate('ui-json', commandDoc({ type: 'command', command: 'focus' })), false);
  assert.equal(validate('ui-json', commandDoc({ type: 'command', target: 'nameInput' })), false);
  assert.equal(
    validate('ui-json', commandDoc({ type: 'command', target: { $expr: 'values.id' }, command: 'focus' })),
    false,
    'command target must be static',
  );
  assert.equal(
    validate('ui-json', commandDoc({ type: 'command', target: 'nameInput', command: 'focus/all' })),
    false,
    'command names have no slash',
  );
  assert.equal(
    validate('ui-json', commandDoc({ type: 'command', target: 'nameInput', command: 'focus', if: true })),
    false,
  );
  assert.equal(
    validate(
      'ui-json',
      commandDoc({
        type: 'local',
        effects: [{ type: 'setValue', path: 'values.x', value: 1 }],
        if: true,
      }),
    ),
    false,
    'conditional action objects never carry type',
  );
  assert.equal(
    validate(
      'ui-json',
      commandDoc({
        if: 'values.ok',
        then: { type: 'command', target: 'nameInput', command: 'focus' },
        else: [{ type: 'command', target: 'nameInput', command: 'validate' }],
      }),
    ),
    true,
    errors('ui-json'),
  );
});

test('events, actions and effects stay inside their closed enums', () => {
  const withEvent = (trigger, action) =>
    miniDoc({
      root: {
        type: 'ui/button',
        props: { textKey: 'b' },
        events: { [trigger]: action },
      },
    });
  assert.equal(
    validate('ui-json', withEvent('press', { type: 'local', effects: [{ type: 'toast', level: 'info', messageKey: 'x' }] })),
    true,
  );
  assert.equal(
    validate('ui-json', withEvent('onPress', { type: 'local', effects: [{ type: 'toast', level: 'info', messageKey: 'x' }] })),
    true,
    'legacy on-prefixed trigger syntax is schema-accepted and rejected semantically as UI_EVENT_UNKNOWN',
  );
  assert.equal(
    validate('ui-json', withEvent('bad trigger', { type: 'local', effects: [{ type: 'toast', level: 'info', messageKey: 'x' }] })),
    false,
    'trigger names must match the trigger identifier pattern',
  );
  assert.equal(validate('ui-json', withEvent('press', { type: 'invoke', name: 'focus' })), false);
  assert.equal(
    validate('ui-json', withEvent('press', { type: 'local', effects: [{ type: 'closeOverlay', overlayId: 'x' }] })),
    false,
  );
  assert.equal(
    validate('ui-json', withEvent('press', { type: 'local', effects: [{ type: 'resetForm', scope: 'all' }] })),
    false,
  );
  assert.equal(
    validate(
      'ui-json',
      withEvent('press', {
        type: 'local',
        effects: [{ type: 'toast', level: 'info', messageKey: 'x', message: 'both' }],
      }),
    ),
    false,
    'toast accepts exactly one message branch',
  );
});

test('style schema is closed: tokens/expressions only, no className/raw CSS/unknown keys', () => {
  const styled = (style) => miniDoc({ root: { ...baseTextNode(), style } });
  assert.equal(validate('ui-json', styled({ padding: { $token: 'space.4' }, gap: 8 })), true);
  assert.equal(
    validate('ui-json', styled({ states: { hover: { opacity: 0.8 } }, breakpoints: { md: { gap: { $token: 'space.4' } } } })),
    true,
  );
  assert.equal(validate('ui-json', styled({ className: 'p-4' })), false);
  assert.equal(validate('ui-json', styled({ padding: '16px' })), false);
  assert.equal(validate('ui-json', styled({ padding: { $literal: 4 } })), false);
  assert.equal(validate('ui-json', styled({ states: { pressed: { opacity: 0.5 } } })), false);
  assert.equal(validate('ui-json', styled({ breakpoints: { xxl: { gap: 4 } } })), false);
  assert.equal(validate('ui-json', styled({})), false);
  assert.equal(validate('ui-json', styled({ padding: { $token: 'not-a-token' } })), false);
});

test('logic schema: compact exports, op-keyed steps, Layer P constraints, forbidden constructs', () => {
  assert.equal(validate('logic', { version: '1.0.0', computed: { x: { expr: '1' } } }), true);
  assert.equal(
    validate('logic', { version: '1.0.0', handlers: { run: { steps: [{ return: null }] } } }),
    true,
  );
  assert.equal(validate('logic', { version: '1.0.0' }), false, 'computed or handlers required');
  assert.equal(validate('logic', { computed: { x: { expr: '1' } } }), false, 'version required');
  assert.equal(
    validate('logic', {
      version: '1.0.0',
      exports: { x: { kind: 'pure', params: [], body: [] } },
    }),
    false,
    'legacy exports/kind/body rejected',
  );
  assert.equal(
    validate('logic', {
      version: '1.0.0',
      computed: { x: { params: ['a'], expr: 'args.a' } },
      handlers: { run: { params: ['a', 'a'], steps: [{ return: null }] } },
    }),
    false,
    'duplicate params rejected',
  );
  assert.equal(
    validate('logic', {
      version: '1.0.0',
      computed: { x: { params: ['value'], expr: 'args.value' } },
    }),
    false,
    'reserved args names rejected',
  );
  assert.equal(
    validate('logic', {
      version: '1.0.0',
      handlers: {
        run: {
          steps: [
            { callAction: { type: 'operation', name: 'a.b' }, result: 'result' },
            { return: null },
          ],
        },
      },
    }),
    false,
    'callAction.result cannot use reserved name',
  );
  assert.equal(
    validate('logic', {
      version: '1.0.0',
      handlers: {
        run: {
          steps: [
            {
              callAction: {
                type: 'command',
                target: 'form',
                command: 'submit',
              },
            },
          ],
        },
      },
    }),
    false,
    'command is not allowed in callAction',
  );
  assert.equal(
    validate('logic', {
      version: '1.0.0',
      handlers: {
        run: {
          steps: [
            { callAction: { type: 'model', model: 'x', operation: 'create' } },
          ],
        },
      },
    }),
    false,
    'model is not allowed in callAction',
  );
  assert.equal(
    validate('logic', {
      version: '1.0.0',
      handlers: { run: { steps: [{ while: 'values.x', do: [] }] } },
    }),
    false,
    'while is forbidden',
  );
  assert.equal(
    validate('logic', {
      version: '1.0.0',
      computed: { x: { expr: '1', steps: [{ return: null }] } },
    }),
    false,
    'computed expr and steps are mutually exclusive',
  );
  assert.equal(
    validate('logic', {
      version: '1.0.0',
      computed: { x: { steps: [] } },
    }),
    false,
    'steps must be non-empty',
  );
});

test('component manifest schema: composite and native tiers plus strict commands', () => {
  const composite = {
    type: 'acme/divider',
    version: '1.0.0',
    tier: 'composite',
    source: 'divider.json',
    profiles: ['web'],
  };
  const native = {
    type: 'acme/chart',
    version: '2.1.0',
    tier: 'native',
    profiles: ['web', 'flutter'],
    props: { series: { type: 'array', required: true } },
    implementation: { web: './chart.ts', flutter: './chart.dart' },
  };
  assert.equal(validate('component-manifest', composite), true, errors('component-manifest'));
  assert.equal(validate('component-manifest', native), true, errors('component-manifest'));
  assert.equal(
    validate('component-manifest', {
      ...composite,
      events: { open: { payload: { id: 'string', meta: { count: 'number' } } } },
      commands: {
        focus: {
          params: { selectAll: 'boolean' },
          forward: { target: 'input', command: 'focus' },
        },
      },
      dependencies: { 'ui/card': '^1.0.0' },
    }),
    true,
    errors('component-manifest'),
  );
  assert.equal(
    validate('component-manifest', {
      ...native,
      events: { select: { payload: { point: 'object' } } },
      commands: {
        focusPoint: { params: { index: 'number' } },
        scrollToPoint: { params: { index: 'number' }, result: 'null' },
      },
    }),
    true,
    errors('component-manifest'),
  );
  assert.equal(
    validate('component-manifest', { ...composite, source: undefined }),
    false,
    'composite source required',
  );
  assert.equal(validate('component-manifest', { ...composite, a11y: { role: 'img' } }), false);
  assert.equal(
    validate('component-manifest', { ...native, requires: { capabilities: [] } }),
    false,
  );
  assert.equal(
    validate('component-manifest', { ...native, profiles: ['web', 'web'] }),
    false,
    'profiles must be unique',
  );
  assert.equal(validate('component-manifest', { ...native, profiles: ['email'] }), false);
  assert.equal(
    validate('component-manifest', {
      ...native,
      profiles: ['web', 'flutter', 'react-native'],
      implementation: {
        web: './chart.ts',
        flutter: './chart.dart',
        'react-native': './chart.tsx',
      },
    }),
    true,
    errors('component-manifest'),
  );
  assert.equal(
    validate('component-manifest', { ...native, implementation: { web: './chart.ts' } }),
    false,
    'every declared native profile requires an implementation adapter',
  );
  assert.equal(
    validate('component-manifest', {
      ...native,
      profiles: ['web'],
      implementation: { web: './chart.ts', flutter: './chart.dart' },
    }),
    false,
    'implementation keys must be declared in profiles',
  );
  assert.equal(
    validate('component-manifest', {
      ...native,
      profiles: ['web', 'web-ssr', 'flutter', 'react-native'],
      implementation: {
        web: './chart.ts',
        'react-native': './chart.tsx',
      },
    }),
    false,
    'profiles and implementation keys must be the exact same set',
  );
  assert.equal(
    validate('component-manifest', {
      ...native,
      events: { select: { payload: { point: 'blob' } } },
    }),
    false,
    'payload types are from the closed set',
  );
  assert.equal(
    validate('component-manifest', {
      ...native,
      commands: { focusPoint: { params: { index: 'blob' } } },
    }),
    false,
    'command params use the closed type set',
  );
  assert.equal(
    validate('component-manifest', {
      ...composite,
      commands: { focus: { forward: { target: 'input' } } },
    }),
    false,
  );
  assert.equal(
    validate('component-manifest', {
      ...composite,
      commands: { focus: { forward: { target: 'input', command: 'focus' } } },
      a11y: { role: 'img' },
    }),
    false,
  );
  assert.equal(validate('component-manifest', { ...native, methods: ['focus'] }), false);
  assert.equal(validate('component-manifest', { ...native, props: {} }), false);
  assert.equal(validate('component-manifest', { ...native, implementation: {} }), false);
});

test('router schema: routes, redirect objects and guard expression types', () => {
  const router = (overrides = {}) => ({
    name: 'erp-router',
    routes: [
      { path: '/', to: 'app/home', name: 'home', titleKey: 'nav.home' },
    ],
    ...overrides,
  });
  assert.equal(validate('router', router()), true, errors('router'));
  assert.equal(
    validate(
      'router',
      router({
        routes: [
          {
            path: '/orders/:id',
            to: 'sales/order-form',
            name: 'orderEdit',
            guard: 'permissions.canViewOrders',
            redirect: { to: '/orders/new', params: { id: 1 }, query: { from: 'legacy' }, replace: true },
            inputs: { orderId: { $expr: 'args.route.params.id' } },
            layout: 'app/shell',
          },
          { path: '/admin/*', to: 'app/admin', redirect: '/' },
        ],
        notFound: 'app/not-found',
        forbidden: 'app/forbidden',
      }),
    ),
    true,
    errors('router'),
  );
  assert.equal(validate('router', router({ name: 'Bad Name' })), false);
  assert.equal(validate('router', router({ routes: [] })), false);
  assert.equal(
    validate('router', router({ routes: [{ path: '/x', to: 'app/x', guard: true }] })),
    true,
    'literal boolean guard is valid',
  );
  assert.equal(
    validate('router', router({ routes: [{ path: '/x', to: 'app/x', guard: { $expr: 'true' } }] })),
    false,
    'guard is an expression-typed value, not a $expr value wrapper',
  );
  assert.equal(
    validate('router', router({ routes: [{ path: 'relative', to: 'app/x' }] })),
    false,
    'route paths start with /',
  );
  assert.equal(
    validate('router', router({ routes: [{ path: '/x/:id/:id', to: 'app/x' }] })),
    true,
    'duplicate param names are semantically ROUTER_DUPLICATE_ROUTE, not schema-enforced',
  );
  assert.equal(
    validate('router', router({ routes: [{ path: '/x/:1bad', to: 'app/x' }] })),
    false,
    'param names must be identifiers per path pattern',
  );
  assert.equal(validate('router', router({ routes: [{ path: '/x' }] })), false);
  assert.equal(
    validate('router', router({ routes: [{ path: '/x', to: 'app/x', redirect: { query: {} } }] })),
    false,
    'redirect object requires to',
  );
  assert.equal(
    validate('router', router({ routes: [{ path: '/x', to: 'app/x', kind: 'page' }] })),
    false,
  );
  assert.equal(validate('router', router({ notFound: 'app/not-found', extra: true })), false);
});

test('profile schema enforces per-profile capability invariants', () => {
  const manifest = (profile, overrides = {}) => ({
    profile,
    capabilities: { rawHtml: false, layerH: true, actions: [], ...overrides },
  });
  assert.equal(validate('profile', manifest('web', { rawHtml: true })), true);
  assert.equal(validate('profile', manifest('web-ssr', { layerH: false })), true);
  assert.equal(validate('profile', manifest('web-ssr', { layerH: true })), false);
  assert.equal(validate('profile', manifest('web-ssr', { layerH: false, rawHtml: true })), false);
  assert.equal(validate('profile', manifest('flutter', { rawHtml: false })), true);
  assert.equal(validate('profile', manifest('flutter', { rawHtml: true })), false);
  assert.equal(validate('profile', manifest('react-native', { rawHtml: true })), false);
  assert.equal(validate('profile', manifest('web-ssr', { layerH: false, actions: ['handler'] })), false);
  assert.equal(validate('profile', manifest('web-ssr', { layerH: false, actions: ['ref'] })), false);
  assert.equal(
    validate('profile', manifest('web-ssr', { layerH: false, actions: ['operation', 'local', 'command'] })),
    true,
  );
  assert.equal(validate('profile', manifest('email')), false);
  assert.equal(validate('profile', manifest('web:react')), false);
  assert.equal(validate('profile', manifest('web', { actions: ['command', 'command'] })), false);
  assert.equal(validate('profile', manifest('web', { actions: ['invoke'] })), false);
  assert.equal(
    validate('profile', manifest('web', { effects: ['toast', 'closeOverlay'] })),
    false,
  );
  assert.equal(
    validate(
      'profile',
      manifest('web', {
        styles: { reactive: true, states: ['hover'], breakpoints: ['sm', 'md', 'lg', 'xl'] },
      }),
    ),
    true,
  );
  assert.equal(validate('profile', manifest('web', { styles: { states: ['pressed'] } })), false);
  assert.equal(
    validate('profile', manifest('web', { components: ['not-namespaced'] })),
    false,
  );
  assert.equal(validate('profile', { profile: 'web' }), false);
});

test('render-plan schema: node kinds, props/bindings, flags, repeat/slot/error plans', () => {
  const plan = readJson(path.join(root, 'examples', 'positive', 'render-plan', 'page-plan.json'));
  assert.equal(validate('render-plan', plan), true, errors('render-plan'));
  assert.equal(
    validate('render-plan', { profile: 'web', root: { kind: 'mystery', key: 'k' } }),
    false,
  );
  assert.equal(
    validate('render-plan', { profile: 'email', root: { kind: 'repeat', key: 'k', items: [] } }),
    true,
    'repeat is static content and allowed in email plans',
  );
  assert.equal(
    validate('render-plan', { profile: 'web:react', root: { kind: 'repeat', key: 'k', items: [] } }),
    false,
    'unknown profile ids are rejected',
  );
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: { kind: 'hidden', key: 'k', reason: 'literal' },
    }),
    false,
    'hidden kind is removed',
  );
  const element = (overrides = {}) => ({
    kind: 'element',
    key: 'ui/text:0',
    type: 'ui/text',
    props: { textKey: 'ui.x' },
    flags: { disabled: false, readOnly: false, required: false },
    ...overrides,
  });
  assert.equal(validate('render-plan', { profile: 'web', root: element() }), true, errors('render-plan'));
  assert.equal(
    validate('render-plan', { profile: 'web', root: element({ inputs: { value: 1 } }) }),
    false,
    'old inputs field is removed',
  );
  assert.equal(
    validate('render-plan', { profile: 'web', root: element({ blockId: 'ui.text' }) }),
    false,
  );
  assert.equal(
    validate('render-plan', { profile: 'web', root: element({ componentRef: 'components@field/text' }) }),
    false,
  );
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: element({ flags: { disabled: false, readOnly: false } }),
    }),
    false,
    'flags requires disabled/readOnly/required',
  );
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: element({ bindings: { value: { path: 'values.x', kind: 'bind', owner: 'root' } } }),
    }),
    true,
    errors('render-plan'),
  );
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: element({ bindings: { value: { path: 'values.x', kind: 'link', owner: 'root' } } }),
    }),
    false,
  );
  const repeat = (key, itemOverrides = {}) => ({
    profile: 'web',
    root: {
      kind: 'repeat',
      key: 'repeat:0',
      items: [{ key, index: 0, node: element(), ...itemOverrides }],
    },
  });
  assert.equal(validate('render-plan', repeat('row-1')), true, errors('render-plan'));
  assert.equal(validate('render-plan', repeat('0')), true);
  assert.equal(validate('render-plan', repeat(1)), false);
  assert.equal(validate('render-plan', repeat('')), false);
  assert.equal(validate('render-plan', repeat('row-1', { index: -1 })), false);
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: { kind: 'slot', key: 'slot:header', name: 'header', children: [] },
    }),
    true,
  );
  assert.equal(
    validate('render-plan', { profile: 'web', root: { kind: 'slot', key: 'slot:header' } }),
    false,
  );
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: { kind: 'fragment', key: 'fragment:0', children: [] },
    }),
    false,
    'fragment requires at least one child',
  );
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: { kind: 'error', key: 'ui/text:0', diagnostics: [] },
    }),
    false,
    'error plan requires at least one diagnostic',
  );
  assert.equal(
    validate('render-plan', { profile: 'web', root: { kind: 'element', key: 'k' } }),
    false,
    'element requires type',
  );
  assert.equal(
    validate('render-plan', { profile: 'web', root: element({ style: { base: { padding: '16px' } } }) }),
    false,
    'raw CSS strings are rejected in plan style',
  );
});

test('conformance schema: suites, fixtures, case shapes and strict expect kinds', () => {
  const fixture = (cases, overrides = {}) => ({ name: 'probe', cases, ...overrides });
  const exprCase = (overrides = {}) => ({
    id: 'p1',
    expr: { kind: 'literal', value: 1 },
    scope: {},
    expect: { kind: 'value', value: 1 },
    ...overrides,
  });
  assert.equal(validate('conformance', fixture([exprCase()])), true, errors('conformance'));
  assert.equal(
    validate('conformance', fixture([exprCase()], { specVersion: 'v1' })),
    false,
    'specVersion requires suite',
  );
  assert.equal(
    validate('conformance', fixture([exprCase()], { specVersion: 'v1', suite: 'expressions' })),
    true,
  );
  assert.equal(
    validate(
      'conformance',
      fixture(
        [
          {
            id: 'd1',
            document: miniDoc(),
            manifest: { profile: 'web', capabilities: { rawHtml: true, layerH: true, actions: [] } },
            expect: { kind: 'valid' },
          },
        ],
        { specVersion: 'v1', suite: 'document' },
      ),
    ),
    true,
    errors('conformance'),
  );
  assert.equal(
    validate(
      'conformance',
      fixture(
        [
          {
            id: 'r1',
            document: miniDoc(),
            profile: 'web',
            scope: {},
            expect: {
              kind: 'plan',
              plan: {
                profile: 'web',
                root: {
                  kind: 'element',
                  key: 'ui/text:0',
                  type: 'ui/text',
                  flags: { disabled: false, readOnly: false, required: false },
                },
              },
            },
          },
        ],
        { specVersion: 'v1', suite: 'render-plan' },
      ),
    ),
    true,
    errors('conformance'),
  );
  assert.equal(
    validate(
      'conformance',
      fixture(
        [
          {
            id: 's1',
            document: miniDoc(),
            manifest: { profile: 'web-ssr', capabilities: { rawHtml: false, layerH: false, actions: [] } },
            scope: {},
            expect: { kind: 'ssr', html: '<div>x</div>' },
          },
        ],
        { specVersion: 'v1', suite: 'ssr' },
      ),
    ),
    true,
    errors('conformance'),
  );
  assert.equal(
    validate(
      'conformance',
      fixture(
        [
          {
            id: 't1',
            text: 'values.a + 1',
            expect: { kind: 'canonical', ast: { kind: 'op', op: 'add', args: [] } },
          },
        ],
        { specVersion: 'v1', suite: 'text-expressions' },
      ),
    ),
    true,
    errors('conformance'),
  );
  assert.equal(
    validate(
      'conformance',
      fixture(
        [
          {
            id: 't2',
            text: '',
            expect: { kind: 'error', code: 'EXPR_TEXT_SYNTAX' },
          },
        ],
        { specVersion: 'v1', suite: 'text-expressions' },
      ),
    ),
    false,
  );
  assert.equal(
    validate('conformance', fixture([exprCase({ expect: { kind: 'value' } })])),
    false,
  );
  assert.equal(
    validate(
      'conformance',
      fixture([exprCase({ expect: { kind: 'value', value: 1, code: 'X' } })]),
    ),
    false,
  );
  assert.equal(
    validate('conformance', fixture([exprCase({ expect: { kind: 'bogus' } })])),
    false,
  );
  assert.equal(
    validate('conformance', fixture([exprCase({ expect: { kind: 'plan' } })])),
    false,
    'plan expectation requires plan',
  );
  const manifest = {
    specVersion: 'v1',
    name: 'suiteManifest',
    suites: [{ suite: 'expressions', fixtures: ['expressions/probe.json'] }],
  };
  assert.equal(validate('conformance', manifest), true, errors('conformance'));
  assert.equal(validate('conformance', { ...manifest, suites: [] }), false);
  assert.equal(
    validate('conformance', { ...manifest, suites: [{ suite: 'bogus', fixtures: ['x/y.json'] }] }),
    false,
  );
  assert.equal(
    validate('conformance', { ...manifest, suites: [{ suite: 'expressions', fixtures: [] }] }),
    false,
  );
  assert.equal(validate('conformance', { ...manifest, specVersion: 'v2' }), false);
  assert.equal(validate('conformance', { ...manifest, extra: true }), false);
});

test('path grammar schema probes match the evaluator roots/indices/forbidden segments', () => {
  const docWithPath = (pathValue) =>
    miniDoc({
      root: { type: 'ui/text', props: { text: { $expr: { kind: 'path', path: pathValue } } } },
    });
  for (const okPath of [
    'values.x',
    'data.items[0].name',
    'data.items[007].name',
    '$parent[$index].name',
    '$root.values.a',
    'args.$label',
    'permissions.facts.canApprove',
    'services.currency',
  ]) {
    assert.equal(validate('ui-json', docWithPath(okPath)), true, `${okPath} should be valid`);
  }
  for (const badPath of [
    '$index',
    'values.',
    'values[-1]',
    'values[1.5]',
    'values["x"]',
    'values.__proto__',
    'values.a.constructor',
    'values.a.prototype',
    'values..a',
    ' values.x',
    'window.x',
  ]) {
    assert.equal(validate('ui-json', docWithPath(badPath)), false, `${badPath} should be rejected`);
  }
});

test('a $for name colliding with a reserved arg is schema-rejected; other shadowing is semantic', () => {
  const forDoc = (spec) =>
    miniDoc({
      state: { rows: [] },
      root: { $for: spec, children: baseTextNode() },
    });
  assert.equal(validate('ui-json', forDoc('values.rows')), true, errors('ui-json'));
  assert.equal(validate('ui-json', forDoc({ items: 'values.rows', as: 'row', index: 'i', key: '$index' })), true);
  assert.equal(
    validate('ui-json', forDoc({ items: 'values.rows', as: 'value' })),
    false,
    'reserved args name is schema-rejected',
  );
  assert.equal(
    validate('ui-json', forDoc({ items: 'values.rows', index: 'route' })),
    false,
    'reserved args index name is schema-rejected',
  );
});

test('v1 style completeness: className sugar, transitions, animations, container queries and print breaks', () => {
  const styled = (style) => miniDoc({ root: { ...baseTextNode(), style } });
  assert.equal(
    validate('ui-json', miniDoc({ root: { ...baseTextNode(), className: 'p-4 bg-primary hover:bg-accent md:gap-4' } })),
    true,
    errors('ui-json'),
  );
  assert.equal(validate('ui-json', miniDoc({ root: { ...baseTextNode(), className: 123 } })), false);
  assert.equal(
    validate('ui-json', miniDoc({ root: { $if: true, then: baseTextNode(), className: 'p-4' } })),
    false,
    'className is a ComponentNode-only surface',
  );
  assert.equal(
    validate(
      'ui-json',
      styled({
        transition: {
          properties: ['padding', 'opacity'],
          duration: 150,
          easing: 'ease-out',
          delay: 0,
          reducedMotion: 'disable',
        },
      }),
    ),
    true,
    errors('ui-json'),
  );
  assert.equal(
    validate('ui-json', styled({ transition: { properties: 'all', duration: 100, easing: 'bounce' } })),
    false,
    'transition easing is a closed enum',
  );
  assert.equal(
    validate('ui-json', styled({ animation: { name: 'pulse', duration: 200, iterations: 'infinite' } })),
    true,
  );
  assert.equal(
    validate('ui-json', styled({ animation: { name: 'fadeIn', duration: 200, iterations: 'infinite' } })),
    false,
    'only pulse/spin allow infinite iterations',
  );
  assert.equal(validate('ui-json', styled({ animation: { name: 'wobble', duration: 200 } })), false);
  assert.equal(
    validate(
      'ui-json',
      styled({
        container: { name: 'card', type: 'inline-size' },
        containerBreakpoints: { sm: { gap: { $token: 'space.2' } } },
        breakBefore: 'page',
        breakAfter: 'avoid',
        breakInside: 'column',
      }),
    ),
    true,
    errors('ui-json'),
  );
  assert.equal(validate('ui-json', styled({ container: { type: 'size' } })), false);
  assert.equal(validate('ui-json', styled({ breakInside: 'always' })), false);
});

test('v1 runtime surfaces: focus/scrollTo/measure effects, hooks/timeouts, data source lifecycle, bounded logic and validation rules', () => {
  const actionDoc = (action) =>
    miniDoc({
      root: { type: 'ui/button', id: 'save', props: { textKey: 'save' }, events: { press: action } },
    });
  assert.equal(
    validate(
      'ui-json',
      actionDoc({
        type: 'local',
        effects: [
          { type: 'focus', target: 'save', select: true, preventScroll: false },
          { type: 'scrollTo', target: 'save', block: 'center', inline: 'nearest', behavior: 'smooth' },
          {
            type: 'measure',
            target: 'save',
            onResult: [{ type: 'setMeta', path: 'meta.ui.box', meta: { $expr: 'args.result' } }],
            onError: [{ type: 'setError', path: 'measure', error: 'measure.failed' }],
          },
        ],
      }),
    ),
    true,
    errors('ui-json'),
  );
  assert.equal(
    validate('ui-json', actionDoc({ type: 'local', effects: [{ type: 'focus' }] })),
    false,
    'focus requires a target node id',
  );
  assert.equal(
    validate(
      'ui-json',
      actionDoc({
        type: 'operation',
        name: 'sales.recalculate',
        timeoutMs: 5000,
        onStart: [{ type: 'setMeta', path: 'meta.ui.working', meta: { $literal: true } }],
        onSuccess: [{ type: 'emit', event: 'orders.saved' }],
        onError: [{ type: 'setError', path: 'save', error: 'save.failed' }],
        onSettled: [{ type: 'setMeta', path: 'meta.ui.working', meta: { $literal: false } }],
      }),
    ),
    true,
    errors('ui-json'),
  );
  assert.equal(
    validate('ui-json', actionDoc({ type: 'operation', name: 'sales.recalculate', timeoutMs: 0 })),
    false,
  );
  assert.equal(
    validate('ui-json', actionDoc({ type: 'operation', name: 'sales.recalculate', timeoutMs: 600001 })),
    false,
  );
  assert.equal(
    validate(
      'ui-json',
      miniDoc({
        state: { selectedRowId: 'r1' },
        dataSources: {
          orders: {
            source: 'sales.order.list',
            params: { customer: { $expr: 'values.selectedRowId' } },
            when: true,
            onStart: [{ type: 'setMeta', path: 'meta.ui.loadingOrders', meta: { $literal: true } }],
            onSuccess: [{ type: 'setMeta', path: 'meta.ui.loadingOrders', meta: { $literal: false } }],
            onError: [{ type: 'setError', path: 'orders', error: 'orders.failed' }],
            onSettled: [{ type: 'emit', event: 'orders.settled' }],
          },
        },
      }),
    ),
    true,
    errors('ui-json'),
  );
  assert.equal(
    validate(
      'ui-json',
      miniDoc({ dataSources: { rows: { source: 'sales.order.list', kind: 'list' } } }),
    ),
    false,
    'document dataSources stay source-only; kind lives in manifest descriptors',
  );
  const logicModule = (step) => ({ version: '1.0.0', computed: { run: { steps: [step] } } });
  assert.equal(
    validate(
      'logic',
      logicModule({
        forEach: 'row',
        in: 'args.rows',
        index: 'i',
        steps: { let: 'sum', expr: 'args.sum + args.row.amount' },
        empty: { return: 0 },
      }),
    ),
    true,
    errors('logic'),
  );
  assert.equal(
    validate('logic', logicModule({ for: 'i', from: 0, to: 'args.n', step: 1, steps: { return: 'args.i' } })),
    true,
    errors('logic'),
  );
  assert.equal(
    validate('logic', logicModule({ switch: 'args.code', cases: [{ when: 1, then: { return: 'one' } }], default: { return: 'other' } })),
    true,
    errors('logic'),
  );
  assert.equal(
    validate('logic', logicModule({ match: [{ when: 'args.score >= 90', then: { return: 'A' } }], default: { return: 'C' } })),
    true,
    errors('logic'),
  );
  assert.equal(validate('logic', logicModule({ forEach: 'row', steps: { return: 1 } })), false);
  assert.equal(validate('logic', logicModule({ for: 'i', from: 0, to: 3 })), false);
  assert.equal(validate('logic', logicModule({ switch: 'args.code', cases: [] })), false);
  assert.equal(validate('logic', logicModule({ match: [{ then: { return: 'x' } }] })), false);
  assert.equal(
    validate('logic', logicModule({ while: 'values.x', do: [] })),
    false,
    'while remains permanently forbidden',
  );
  const formDoc = (validation, children = []) =>
    miniDoc({ root: { type: 'ui/form', id: 'orderForm', props: { validation }, children } });
  assert.equal(
    validate(
      'ui-json',
      formDoc(
        {
          mode: 'onChange',
          rules: {
            customer: [
              { type: 'required', messageKey: 'validation.customer.required' },
              { type: 'matches', pattern: '[A-Za-z]+' },
            ],
            'lines[*].qty': [
              { type: 'min', value: 1 },
              { type: 'sameAs', field: 'customer' },
            ],
            note: [{ type: 'custom', validator: 'positiveQty', when: 'values.note.length > 0' }],
          },
        },
        [
          {
            type: 'ui/input-text',
            props: { name: 'customer', labelKey: 'lines.customer', rules: [{ type: 'required' }] },
          },
        ],
      ),
    ),
    true,
    errors('ui-json'),
  );
  assert.equal(validate('ui-json', formDoc({ mode: 'onLoad' })), false);
  assert.equal(validate('ui-json', formDoc({ rules: { qty: [{ type: 'bogus' }] } })), false);
  assert.equal(validate('ui-json', formDoc({ rules: { qty: [{ type: 'minLength' }] } })), false);
  assert.equal(
    validate(
      'ui-json',
      formDoc({ rules: { qty: [{ type: 'required', messageKey: 'a.b', message: 'Required' }] } }),
    ),
    false,
  );
  assert.equal(
    validate(
      'ui-json',
      miniDoc({
        root: {
          type: 'ui/input-text',
          props: { name: 'q', labelKey: 'q', rules: [{ type: 'required' }] },
        },
      }),
    ),
    true,
  );
  assert.equal(
    validate(
      'ui-json',
      miniDoc({
        root: { type: 'ui/input-text', props: { name: 'q', labelKey: 'q', rules: [{ type: 'bogus' }] } },
      }),
    ),
    false,
  );
});

test('v1 scoped slots, $slot args and $for where predicates', () => {
  const slotDoc = (slots, children) =>
    miniDoc({
      slots,
      root: { type: 'ui/card', children },
    });
  const accept = {
    row: {
      accept: {
        item: { type: 'object', required: true, description: 'Row item' },
        index: { type: 'number', default: 0 },
      },
      fallback: baseTextNode(),
    },
  };
  assert.equal(
    validate('ui-json', slotDoc(accept, [{ $slot: 'row', args: { item: { $expr: 'values.x' } } }])),
    true,
    errors('ui-json'),
  );
  assert.equal(validate('ui-json', slotDoc(accept, [{ $slot: 'row', args: 'nope' }])), false);
  assert.equal(
    validate('ui-json', slotDoc({ row: { accept: { item: { type: 'blob' } } } }, [])),
    false,
  );
  assert.equal(
    validate('ui-json', slotDoc({ row: { accept: { args: { type: 'string' } } } }, [])),
    false,
    'reserved arg names cannot be slot arg declarations',
  );
  assert.equal(
    validate(
      'ui-json',
      miniDoc({ root: { $for: { items: 'values.rows', as: 'row', where: 'args.row.active' }, children: baseTextNode() } }),
    ),
    true,
    errors('ui-json'),
  );
  assert.equal(
    validate(
      'ui-json',
      miniDoc({ root: { $for: { items: 'values.rows', where: [] }, children: baseTextNode() } }),
    ),
    false,
  );
});

test('v1 router completeness: nesting, layout slots, async guards, keep-alive, transitions, requirements, head and meta', () => {
  const nested = {
    name: 'nested-erp-router',
    routes: [
      {
        path: '/sales',
        name: 'sales',
        layout: {
          type: 'app/shell',
          slots: {
            sidebar: { component: 'app/sidebar', inputs: { section: 'sales' } },
            default: { $outlet: 'default' },
          },
        },
        children: [
          { path: '', name: 'salesIndex', to: 'sales/list' },
          {
            path: 'orders/:id',
            name: 'orderDetail',
            to: 'sales/order-detail',
            outlet: 'detail',
            guard: {
              key: 'canViewOrder',
              expr: 'permissions.facts.canViewOrder',
              input: { id: { $expr: 'args.route.params.id' } },
              timeoutMs: 3000,
            },
            keepAlive: { max: 5, evict: 'lru', scope: 'route' },
            transition: { name: 'slide-left', duration: 200, easing: 'ease-out', reducedMotion: 'disable' },
            requirements: {
              dataSources: [
                {
                  key: 'order',
                  source: 'sales.order.get',
                  params: { id: { $expr: 'args.route.params.id' } },
                  preload: 'both',
                },
              ],
            },
            head: {
              title: { key: 'orders.detail.title' },
              description: { key: 'orders.detail.description' },
              canonical: 'https://example.test/sales/orders',
              robots: 'noindex,follow',
              openGraph: {
                title: { key: 'orders.detail.title' },
                type: 'article',
                image: 'https://example.test/og.png',
                url: 'https://example.test/sales/orders',
                siteName: 'BitCode',
                locale: 'en-US',
              },
              twitter: {
                card: 'summary',
                title: { key: 'orders.detail.title' },
                image: 'https://example.test/og.png',
                site: '@bitcode',
              },
              jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'Order' },
              lang: 'en',
              dir: 'ltr',
            },
            meta: { section: 'sales', requiresAuth: true, cacheTtl: 60 },
            errorBoundary: 'app/error',
          },
        ],
      },
    ],
    notFound: 'app/not-found',
    forbidden: 'app/forbidden',
    errorBoundary: 'app/error',
    head: { title: { key: 'app.title' }, description: { key: 'app.description' } },
  };
  assert.equal(validate('router', nested), true, errors('router'));
  assert.equal(
    validate('router', { title: { key: 'site.home.title' }, description: 'Home', canonical: 'https://example.test/' }),
    true,
    errors('router'),
  );
  assert.equal(validate('router', {}), false, 'standalone DocumentHead requires at least one field');
  const route = (overrides = {}) => ({
    name: 'probe',
    routes: [{ path: '/x', to: 'app/x', ...overrides }],
  });
  assert.equal(validate('router', route({ errorBoundary: 'error' })), false);
  assert.equal(
    validate('router', { name: 'probe', routes: [{ path: '/sales', children: [{ path: '/orders', to: 'app/x' }] }] }),
    false,
    'child paths are relative',
  );
  assert.equal(validate('router', route({ guard: { expr: true } })), false);
  assert.equal(validate('router', route({ guard: { key: 'check', timeoutMs: 99 } })), false);
  assert.equal(validate('router', route({ transition: { name: 'none', duration: 200 } })), false);
  assert.equal(validate('router', route({ keepAlive: { max: 0 } })), false);
  assert.equal(
    validate(
      'router',
      route({ requirements: { dataSources: [{ key: 'orders', source: 's', preload: 'hydration' }] } }),
    ),
    false,
  );
  assert.equal(validate('router', route({ head: { canonical: 'ftp://example.test/x' } })), false);
  assert.equal(validate('router', route({ meta: { nested: { a: 1 } } })), false);
});

test('v1 manifest completeness: semver dependencies, i18n, dataSources descriptors, scoped slots and deprecated markers', () => {
  const composite = {
    type: 'sales/order-card',
    version: '2.1.0',
    tier: 'composite',
    source: 'order-card.json',
    profiles: ['web', 'web-ssr', 'flutter', 'react-native', 'email', 'print'],
  };
  const native = {
    type: 'acme/input-mask',
    version: '1.3.0',
    tier: 'native',
    profiles: ['web', 'web-ssr', 'flutter', 'react-native'],
    props: { value: { type: 'string' } },
    implementation: {
      web: './adapters/web.ts',
      'web-ssr': './adapters/ssr.ts',
      flutter: './adapters/flutter.dart',
      'react-native': './adapters/native.tsx',
    },
  };
  assert.equal(
    validate('component-manifest', {
      ...composite,
      dependencies: { 'ui/card': '^1.2.0', 'ui/input-text': '~1.0.0 || >=2.0.0' },
      i18n: { namespace: 'sales.orderCard', keys: ['sales.orderCard.title', 'sales.orderCard.empty'] },
      dataSources: {
        orders: { source: 'sales.order.list', kind: 'list', required: true, description: 'Rows' },
        selected: { source: 'sales.order.get', kind: 'record' },
      },
      deprecated: { messageKey: 'sales.orderCard.deprecated', since: '2.1.0', replacement: 'sales/order-panel' },
    }),
    true,
    errors('component-manifest'),
  );
  assert.equal(
    validate('component-manifest', {
      ...native,
      slots: {
        prefix: {
          required: false,
          description: 'Leading adornment',
          accept: { mask: { type: 'string', required: true }, length: { type: 'number', default: 0 } },
        },
      },
      i18n: { keys: ['acme.input.mask.prefix'] },
      deprecated: true,
    }),
    true,
    errors('component-manifest'),
  );
  assert.equal(validate('component-manifest', { ...native, version: '1.2' }), false);
  assert.equal(validate('component-manifest', { ...native, deprecated: {} }), false);
  assert.equal(validate('component-manifest', { ...native, i18n: {} }), false);
  assert.equal(validate('component-manifest', { ...native, i18n: { namespace: 'Sales' } }), false);
  assert.equal(
    validate('component-manifest', { ...native, slots: { prefix: { accept: { mask: { type: 'blob' } } } } }),
    false,
  );
  assert.equal(
    validate('component-manifest', { ...composite, dataSources: { rows: { source: 's', kind: 'table' } } }),
    false,
  );
  assert.equal(
    validate('component-manifest', { ...composite, dependencies: { 'ui/card': 'latest' } }),
    false,
  );
});

test('v1 render-plan completeness: version pin, rawHtml, validationRules, dependencies, slot args/fallback and style extensions', () => {
  const element = (overrides = {}) => ({
    kind: 'element',
    key: 'ui/form:0',
    type: 'ui/form',
    props: { titleKey: 'lines.edit.title' },
    flags: { disabled: false, readOnly: false, required: false },
    ...overrides,
  });
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: element({
        version: '1.0.0',
        dependencies: ['ui/card@1.2.0'],
        validationRules: [
          { path: 'qty', type: 'required' },
          { path: 'qty', type: 'min', value: 1, messageKey: 'validation.qty.min', mode: 'onSubmit' },
        ],
        rawHtml: { mode: 'html', html: '<p>Trusted</p>', allowedTags: ['p'], allowedAttributes: [] },
        style: {
          base: { padding: { $token: 'space.4' }, breakBefore: 'page' },
          container: { name: 'card', type: 'inline-size' },
          containerBreakpoints: { sm: { padding: 4 } },
          transition: { properties: ['padding'], duration: 150, easing: 'ease' },
          animation: { name: 'fadeIn', duration: 200 },
        },
      }),
    }),
    true,
    errors('render-plan'),
  );
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: {
        kind: 'slot',
        key: 'slot:header',
        name: 'header',
        args: { title: 'Order' },
        children: [element({ type: 'ui/heading', props: { text: 'Order' } })],
        fallback: [element({ type: 'ui/text', props: { textKey: 'lines.edit.title' } })],
      },
    }),
    true,
    errors('render-plan'),
  );
  assert.equal(validate('render-plan', { profile: 'web', root: element({ version: '1.0' }) }), false);
  assert.equal(validate('render-plan', { profile: 'web', root: element({ rawHtml: { mode: 'template' } }) }), false);
  assert.equal(
    validate('render-plan', { profile: 'web', root: element({ validationRules: [{ path: 'qty', type: 'bogus' }] }) }),
    false,
  );
  assert.equal(validate('render-plan', { profile: 'web', root: element({ dependencies: 'ui/card' }) }), false);
  assert.equal(
    validate('render-plan', { profile: 'web', root: { kind: 'slot', key: 'slot:0', name: 'header', args: 'nope' } }),
    false,
  );
  assert.equal(
    validate('render-plan', {
      profile: 'web',
      root: element({ style: { base: { display: 'flex' }, transition: { properties: ['display'], duration: 100, easing: 'bounce' } } }),
    }),
    false,
  );
});

test('v1 conformance schema: 13 suites, 15 expect kinds and new case shapes', () => {
  const fixture = (suite, cases) => ({ specVersion: 'v1', name: 'probeSuite', suite, cases });
  const routerCase = {
    id: 'r1',
    router: { name: 'r', routes: [{ path: '/a', to: 'app/a' }] },
    location: { path: '/a' },
    expect: { kind: 'route', name: null, path: '/a', params: {}, query: {}, matched: [], status: 200 },
  };
  assert.equal(validate('conformance', fixture('router', [routerCase])), true, errors('conformance'));
  assert.equal(
    validate('conformance', fixture('router', [{ ...routerCase, location: undefined }])),
    false,
  );
  assert.equal(
    validate('conformance', fixture('router', [{ ...routerCase, expect: { kind: 'value', value: 1 } }])),
    false,
  );
  assert.equal(
    validate(
      'conformance',
      fixture('styles', [
        {
          id: 's1',
          document: miniDoc({ root: { ...baseTextNode(), className: 'p-4' } }),
          expect: { kind: 'style', style: { base: { padding: { $token: 'space.4' } } } },
        },
      ]),
    ),
    true,
    errors('conformance'),
  );
  assert.equal(
    validate(
      'conformance',
      fixture('data-sources', [
        {
          id: 'd1',
          document: miniDoc(),
          scope: {},
          steps: [{ type: 'mount' }],
          expect: { kind: 'trace', trace: [{ key: 'orders', status: 'idle', requestId: null }] },
        },
      ]),
    ),
    true,
    errors('conformance'),
  );
  const manifest = {
    type: 'acme/card',
    version: '1.0.0',
    tier: 'composite',
    source: 'card.json',
    profiles: ['web'],
  };
  assert.equal(
    validate(
      'conformance',
      fixture('components', [
        { id: 'c1', manifest, expect: { kind: 'resolved', resolved: { type: 'acme/card', version: '1.0.0' } } },
      ]),
    ),
    true,
    errors('conformance'),
  );
  assert.equal(
    validate(
      'conformance',
      fixture('codec', [
        { id: 'x1', syntax: 'jsonc', input: '{}', expect: { kind: 'decoded', value: {} } },
        { id: 'x2', syntax: 'yaml', value: {}, expect: { kind: 'encoded', text: '{}\n' } },
      ]),
    ),
    true,
    errors('conformance'),
  );
  assert.equal(
    validate(
      'conformance',
      fixture('codec', [{ id: 'x1', syntax: 'jsonc', input: '{}', value: {}, expect: { kind: 'decoded', value: {} } }]),
    ),
    false,
  );
  const manifestWrapper = {
    specVersion: 'v1',
    name: 'allSuites',
    suites: [
      'expressions', 'logic', 'document', 'render-plan', 'profiles', 'actions', 'ssr',
      'text-expressions', 'router', 'styles', 'data-sources', 'components', 'codec',
    ].map((suite) => ({ suite, fixtures: [`${suite}/sample.json`] })),
  };
  assert.equal(validate('conformance', manifestWrapper), true, errors('conformance'));
  assert.equal(validate('conformance', fixture('router', [{ ...routerCase, expect: { kind: 'value', value: 1 } }])), false);
  assert.equal(validate('conformance', fixture('bogus', [routerCase])), false);
});

test('profileCase accepts router-only and document-only, rejects both or neither', () => {
  const fixture = (item) => ({ specVersion: 'v1', name: 'probeSuite', suite: 'profiles', cases: [item] });
  const base = {
    id: 'p1',
    manifest: { profile: 'email', capabilities: { rawHtml: false, layerH: false, actions: [] } },
    expect: { kind: 'valid' },
  };
  const document = { name: 'page', root: { type: 'ui/text', props: { textKey: 'page.text' } } };
  const router = { name: 'r', routes: [{ path: '/a', to: 'app/a' }] };
  assert.equal(validate('conformance', fixture({ ...base, document })), true, errors('conformance'));
  assert.equal(validate('conformance', fixture({ ...base, router })), true, errors('conformance'));
  assert.equal(validate('conformance', fixture({ ...base, document, router })), false);
  assert.equal(validate('conformance', fixture(base)), false);
});

test('profile schema enforces email/print reactive false and keeps web-ssr interactive baseline valid', () => {
  const manifest = (profile, styles) => ({
    profile,
    capabilities: { rawHtml: false, layerH: false, actions: [], styles },
  });
  const webSsrStyles = {
    reactive: true,
    states: ['hover', 'focus', 'focusVisible', 'active', 'disabled', 'selected', 'invalid'],
    breakpoints: ['sm', 'md', 'lg', 'xl'],
    containerQueries: true,
    transitions: true,
    animations: true,
    printBreaks: false,
  };
  assert.equal(validate('profile', manifest('web-ssr', webSsrStyles)), true, errors('profile'));
  for (const profile of ['email', 'print']) {
    const base = {
      reactive: false,
      states: [],
      breakpoints: [],
      containerQueries: false,
      transitions: false,
      animations: false,
      printBreaks: profile === 'print',
    };
    assert.equal(validate('profile', manifest(profile, base)), true, errors('profile'));
    assert.equal(validate('profile', manifest(profile, { ...base, reactive: true })), false);
  }
});

test('ui/raw-html schema requires exactly one source prop and leaves static check to semantics', () => {
  const raw = (props) => miniDoc({ root: { type: 'ui/raw-html', props } });
  assert.equal(validate('ui-json', raw({ html: '<p>x</p>' })), true, errors('ui-json'));
  assert.equal(validate('ui-json', raw({ html: { $expr: 'values.html' } })), true, errors('ui-json'));
  assert.equal(validate('ui-json', raw({ asset: 'hero' })), true, errors('ui-json'));
  assert.equal(validate('ui-json', raw({ src: 'https://example.test/a.html' })), true, errors('ui-json'));
  assert.equal(validate('ui-json', raw({ asset: { $expr: 'values.asset' } })), true, 'static asset check is semantic');
  assert.equal(validate('ui-json', raw({})), false);
  assert.equal(validate('ui-json', raw({ html: '<p>x</p>', asset: 'hero' })), false);
  assert.equal(validate('ui-json', miniDoc({ root: { type: 'ui/raw-html' } })), false);
});

test('diagnostics expression registry matches canonical EXPRESSION_ERROR_CODES and has no stale call codes', () => {
  const diag = readFileSync(path.join(root, 'spec', 'diagnostics-v1.md'), 'utf8');
  const errorsTs = readFileSync(path.join(root, 'src', 'expressions', 'errors.ts'), 'utf8');
  const arrayMatch = errorsTs.match(/export const EXPRESSION_ERROR_CODES = \[([\s\S]*?)\] as const;/);
  assert.ok(arrayMatch, 'EXPRESSION_ERROR_CODES export found');
  const canonical = [...arrayMatch[1].matchAll(/'([A-Z0-9_]+)'/g)].map((m) => m[1]);
  assert.ok(canonical.length >= 14, `expected canonical expression codes, got ${canonical.length}`);

  const section45 = diag.split('### 4.5')[1].split('### 4.6')[0];
  const tableCodes = [...section45.matchAll(/^\|\s*`(EXPR_[A-Z0-9_]+)`\s*\|/gm)].map((m) => m[1]);
  const additive = new Set([
    'EXPR_TEXT_SYNTAX',
    'EXPR_TEXT_TOO_LONG',
    'EXPR_TEXT_LAMBDA_DEPTH',
    'EXPR_I18N_MESSAGE_INVALID',
    'EXPR_I18N_ARG_MISSING',
    'EXPR_I18N_ARG_TYPE',
    'EXPR_OBJECT_PATH_INVALID',
  ]);
  const core = tableCodes.filter((code) => !additive.has(code));
  const canonicalCore = canonical.filter((code) => !additive.has(code));
  assert.deepEqual([...new Set(core)].sort(), [...new Set(canonicalCore)].sort());
  for (const code of additive) {
    assert.ok(canonical.includes(code), `${code} is in EXPRESSION_ERROR_CODES`);
  }
  for (const code of ['EXPR_CALL_UNKNOWN_FN', 'EXPR_CALL_FN_PLATFORM', 'EXPR_CALL_ARG_TYPE']) {
    assert.ok(tableCodes.includes(code), `${code} is in §4.5`);
  }
  for (const stale of ['EXPR_CALL_UNKNOWN', 'EXPR_CALL_ARITY', 'EXPR_CALL_FAILED']) {
    assert.equal(tableCodes.includes(stale), false, `${stale} must not be in §4.5`);
    assert.equal(section45.includes(`\`${stale}\``), false, `${stale} must not appear in §4.5`);
  }

  const removed = diag.split('## 5. Removed pre-release codes')[1];
  assert.match(removed, /\|\s*`EXPR_CALL_UNKNOWN`\s*\|\s*`EXPR_CALL_UNKNOWN_FN`\s*\|/);
  assert.match(removed, /\|\s*`EXPR_CALL_ARITY`\s*\|\s*`EXPR_CALL_ARG_TYPE`/);
  assert.match(removed, /\|\s*`EXPR_CALL_FAILED`\s*\|/);

  const expressionText = readFileSync(path.join(root, 'spec', 'expression-text-v1.md'), 'utf8');
  assert.equal(/EXPR_CALL_UNKNOWN\b/.test(expressionText), false);
  assert.equal(/EXPR_CALL_ARITY\b/.test(expressionText), false);
  assert.equal(/EXPR_CALL_FAILED\b/.test(expressionText), false);

  const section46 = diag.split('### 4.6')[1].split('### 4.7')[0];
  assert.ok(
    section46.includes('VALIDATION_<TYPE_UPPERCASE>'),
    '§4.6 notes generated validation entry codes are not registry codes',
  );
});

test('setError effect paths reject reserved prototype segments in schema', () => {
  const actionDoc = (pathValue) =>
    miniDoc({
      state: { x: '' },
      root: {
        type: 'ui/button',
        props: { textKey: 'b.t' },
        events: {
          press: [{ type: 'local', effects: [{ type: 'setError', path: pathValue, error: null }] }],
        },
      },
    });
  for (const badPath of [
    '__proto__',
    '__proto__.x',
    '__proto__[0]',
    'constructor.x',
    'constructor[0]',
    'prototype.x',
    'prototype[0].x',
    'box[__proto__].polluted',
    'box[constructor].x',
    'box[prototype][x]',
    'values.box[__proto__].polluted',
    'box.__proto__.polluted',
  ]) {
    assert.equal(validate('ui-json', actionDoc(badPath)), false, `${badPath} should be rejected`);
  }
  for (const okPath of ['x', 'box.qty', 'box[0].qty']) {
    assert.equal(validate('ui-json', actionDoc(okPath)), true, `${okPath} should be valid: ${errors('ui-json')}`);
  }
});
