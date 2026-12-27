import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileDocument, renderPlan } from '../src/compiler/index.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));

function collectKeys(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((child) => collectKeys(child, out));
    return out;
  }
  if (node.key !== undefined) out.push(node.key);
  if (Array.isArray(node.children)) node.children.forEach((child) => collectKeys(child, out));
  if (Array.isArray(node.items)) node.items.forEach((item) => collectKeys(item.node, out));
  if (Array.isArray(node.empty)) node.empty.forEach((child) => collectKeys(child, out));
  return out;
}

const plan = (file) => readJson(path.join('examples', 'positive', 'render-plan', file));

test('RenderPlan keys follow the deterministic ordinal algorithm and are unique', () => {
  const cases = {
    'page-plan.json': [
      'ui/form:0',
      'slot:header',
      'ui/heading:1',
      'repeat:2',
      'ui/text:2.0.0',
      'fragment:2.0.0.0',
      'ui/badge:2.0.0.0.0',
      'ui/text:2.1.0',
      'ui/button:3',
    ],
    'repeat-plan.json': ['ui/form:0', 'repeat:0.0', 'ui/text:0.0.0.0'],
    'repeat-empty-plan.json': ['repeat:0', 'ui/text:0.empty.0'],
    'slot-nested-plan.json': [
      'ui/card:0',
      'slot:header',
      'ui/badge:1',
      'slot:detail',
      'slot:detail#2',
      'ui/text:2.0',
    ],
    'slot-root-plan.json': ['slot:main', 'ui/heading:0', 'ui/text:1'],
    'fragment-plan.json': ['fragment:0', 'ui/heading:0', 'ui/form:1'],
    'error-plan.json': ['ui/text:0'],
  };
  for (const [file, expected] of Object.entries(cases)) {
    const artifact = plan(file);
    const keys = collectKeys(artifact.root);
    assert.deepEqual(keys, expected, file);
    assert.equal(new Set(keys).size, keys.length, `${file}: keys must be unique`);
  }
});

test('repeat plan entries carry canonical loop keys and ascending indices; empty plan uses R.empty.c', () => {
  const artifact = plan('page-plan.json');
  const repeat = artifact.root.children[1];
  assert.equal(repeat.kind, 'repeat');
  assert.equal(repeat.key, 'repeat:2');
  assert.equal(repeat.items.length, 2);
  assert.deepEqual(repeat.items.map((item) => [item.key, item.index]), [
    ['line-1', 0],
    ['line-2', 1],
  ]);
  assert.equal(repeat.items[0].node.kind, 'element');
  assert.equal(repeat.items[0].node.key, 'ui/text:2.0.0');
  assert.equal(repeat.items[0].node.children[0].kind, 'fragment');
  assert.equal(repeat.items[0].node.children[0].key, 'fragment:2.0.0.0');
  assert.equal(repeat.items[0].node.children[0].children[0].key, 'ui/badge:2.0.0.0.0');
  assert.equal(Object.hasOwn(repeat, 'empty'), false, 'empty is omitted when items are present');

  const empty = plan('repeat-empty-plan.json').root;
  assert.equal(empty.kind, 'repeat');
  assert.deepEqual(empty.items, []);
  assert.equal(empty.empty.length, 1);
  assert.equal(empty.empty[0].key, 'ui/text:0.empty.0');
});

test('elementPlan carries resolved props, effective flags, binding metadata, a11y and canonical style layers', () => {
  const artifact = plan('page-plan.json');
  const form = artifact.root;
  assert.equal(form.kind, 'element');
  assert.equal(form.type, 'ui/form');
  assert.deepEqual(form.props, { titleKey: 'sales.order.title' });
  assert.deepEqual(form.flags, { disabled: false, readOnly: false, required: false });
  assert.deepEqual(form.bindings, {
    value: { path: 'values.customer', kind: 'bind', owner: 'root' },
  });
  assert.deepEqual(form.a11y, { labelKey: 'sales.order.title' });
  assert.deepEqual(form.style.base.padding, { $token: 'space.4' });
  assert.deepEqual(form.style.states.disabled, { opacity: 0.5 });
  assert.deepEqual(form.style.breakpoints.md.padding, { $token: 'space.6' });
  assert.equal(Object.hasOwn(form, 'inputs'), false, 'old inputs field is gone');
  assert.equal(Object.hasOwn(form, 'blockId'), false, 'old blockId field is gone');

  const disabledRepeat = plan('repeat-plan.json').root;
  assert.deepEqual(disabledRepeat.flags, { disabled: true, readOnly: true, required: false });
  assert.equal(
    disabledRepeat.children[0].items[0].node.flags.disabled,
    true,
    'inherited flags are resolved in the plan',
  );
});

test('slot plans resolve default/named outlets and duplicate slot names get #2 keys', () => {
  const nested = plan('slot-nested-plan.json').root;
  const first = nested.children[0];
  assert.equal(first.kind, 'slot');
  assert.equal(first.key, 'slot:header');
  assert.equal(first.name, 'header');
  const second = nested.children[1];
  assert.equal(second.kind, 'slot');
  assert.equal(second.key, 'slot:detail');
  const inner = second.children[0];
  assert.equal(inner.kind, 'slot');
  assert.equal(inner.key, 'slot:detail#2');
  assert.equal(inner.name, 'detail');

  const rootSlot = plan('slot-root-plan.json').root;
  assert.equal(rootSlot.kind, 'slot');
  assert.equal(rootSlot.key, 'slot:main');
  assert.equal(rootSlot.name, 'main');
});

test('fragment, error and inert SSR descriptors are represented explicitly', () => {
  const fragment = plan('fragment-plan.json');
  assert.equal(fragment.profile, 'web-ssr');
  assert.equal(fragment.root.kind, 'fragment');
  assert.equal(fragment.root.key, 'fragment:0');
  assert.equal(fragment.root.children.length, 2);
  assert.equal(fragment.root.children[0].inert, true);
  assert.equal(fragment.root.children[0].events.press.type, 'command');
  assert.equal(fragment.root.children[1].inert, true);

  const error = plan('error-plan.json').root;
  assert.equal(error.kind, 'error');
  assert.equal(error.key, 'ui/text:0');
  assert.equal(error.diagnostics.length, 1);
  assert.equal(error.diagnostics[0].code, 'EXPR_PATH_MISSING');

  const page = plan('page-plan.json');
  assert.equal(page.diagnostics.length, 1);
  assert.equal(page.diagnostics[0].code, 'UI_I18N_KEY_MISSING');
  assert.equal(page.diagnostics[0].severity, 'warning');
  assert.equal(page.root.children[1].items[0].key, 'line-1');
});

test('render-plan schema prunes removed plan kinds and keeps the five node kinds', () => {
  const schema = readJson('schema/v1/render-plan.schema.json');
  const defs = schema.$defs;
  for (const expected of [
    'elementPlan',
    'fragmentPlan',
    'slotPlan',
    'repeatPlan',
    'errorPlan',
    'planBinding',
    'planFlags',
    'planStyle',
  ]) {
    assert.ok(Object.hasOwn(defs, expected), `${expected} must exist`);
  }
  for (const removed of ['hiddenPlan', 'blockId', 'componentRef']) {
    assert.equal(Object.hasOwn(defs, removed), false, `${removed} must stay pruned`);
  }
  assert.equal(Object.hasOwn(defs.elementPlan.properties, 'inputs'), false);
  assert.equal(Object.hasOwn(defs.elementPlan.properties, 'slots'), false);
  assert.equal(Object.hasOwn(defs.elementPlan.properties, 'blockId'), false);
  assert.equal(Object.hasOwn(defs.elementPlan.properties, 'componentRef'), false);
  assert.deepEqual(
    defs.renderNode.oneOf.map((branch) => branch.$ref?.split('/').pop()).sort(),
    ['elementPlan', 'errorPlan', 'fragmentPlan', 'repeatPlan', 'slotPlan'],
  );
  assert.deepEqual(Object.keys(defs.elementPlan.properties).sort(), [
    'a11y',
    'bindings',
    'children',
    'dependencies',
    'events',
    'flags',
    'id',
    'inert',
    'key',
    'kind',
    'props',
    'rawHtml',
    'style',
    'type',
    'validationRules',
    'version',
  ]);
});

test('render-plan spec states the five plan kinds, CompiledDocument rules, inert SSR and limits', () => {
  const spec = readFileSync(path.join(root, 'spec', 'render-plan-v1.md'), 'utf8');
  assert.ok(spec.includes('`CompiledDocument`'));
  assert.ok(spec.includes('error` fail-loud nodes'));
  assert.ok(spec.includes('### 5.1 `element`'));
  assert.ok(spec.includes('### 5.2 `fragment`'));
  assert.ok(spec.includes('### 5.3 `slot`'));
  assert.ok(spec.includes('### 5.4 `repeat`'));
  assert.ok(spec.includes('### 5.5 `error`'));
  assert.ok(spec.includes('`inert`'));
  assert.ok(spec.includes('UI_SLOT_REPEAT_FORBIDDEN'));
  assert.ok(spec.includes('UI_LIMIT_EXCEEDED'));
  assert.ok(spec.includes('50,000'));
  assert.ok(spec.includes('mounted'));
  assert.ok(spec.includes('`fragment`'));
  assert.equal(spec.includes('there is no `hidden` kind'), true);
  assert.ok(spec.includes('no placeholder'));
});

test('render-plan resolves field-level validation rules for $expr names to the concrete per-item path', () => {
  const compiled = compileDocument({
    name: 'plan-dynamic-field-rules',
    state: { lines: [{ field: 'qty', qty: '' }, { field: 'price', qty: '' }], price: '' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: {
            type: 'ui/input-text',
            props: {
              name: { $expr: 'args.line.field' },
              value: { $bind: 'values.lines[0].qty' },
              labelKey: 'q',
              rules: [{ type: 'required' }],
            },
          },
        },
        {
          type: 'ui/input-text',
          props: {
            name: { $expr: "'price'" },
            value: { $bind: 'values.price' },
            labelKey: 'p',
            rules: [{ type: 'required' }],
          },
        },
      ],
    },
  }, { profile: 'web' });
  const result = renderPlan(compiled, { profile: 'web', scope: {} });
  assert.equal(result.root.kind, 'element');
  const repeat = result.root.children[0];
  assert.equal(repeat.kind, 'repeat');
  assert.deepEqual(
    repeat.items.map((item) => item.node.validationRules),
    [
      [{ path: 'lines[0].qty', type: 'required' }],
      [{ path: 'lines[1].price', type: 'required' }],
    ],
  );
  assert.deepEqual(result.root.children[1].validationRules, [{ path: 'price', type: 'required' }]);
});

test('render-plan rewrites composite-local bindings and validation rules to the instance path (R8-F2)', () => {
  const wrapperManifest = {
    type: 'acme/chart',
    version: '1.0.0',
    tier: 'composite',
    profiles: ['web'],
    source: './chart.json',
  };
  const wrapperDoc = {
    name: 'chart',
    inputs: { fieldName: { type: 'string', bindable: true } },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [
        {
          type: 'ui/input-text',
          props: {
            name: { $bind: 'args.fieldName' },
            value: { $bind: 'values.qty' },
            labelKey: 'q',
            rules: [{ type: 'required' }],
          },
        },
      ],
    },
  };

  const literal = renderPlan(compileDocument({
    name: 'composite-literal',
    state: {},
    root: { type: 'acme/chart', props: { fieldName: 'qty' } },
  }, {
    manifests: [wrapperManifest],
    documents: { chart: wrapperDoc },
    profile: 'web',
  }), { profile: 'web', scope: {} });
  assert.equal(literal.root.kind, 'element');
  assert.equal(literal.root.key, 'acme/chart:0');
  const literalChild = literal.root.children[0].children[0];
  assert.equal(literalChild.bindings.name.path, 'values.acme-chart-0.qty');
  assert.equal(literalChild.bindings.name.kind, 'forward');
  assert.equal(literalChild.bindings.value.path, 'values.acme-chart-0.qty');
  assert.equal(literalChild.bindings.value.kind, 'bind');
  assert.deepEqual(literalChild.validationRules, [{ path: 'acme-chart-0.qty', type: 'required' }]);

  const bound = renderPlan(compileDocument({
    name: 'composite-bound',
    state: { qty: '' },
    root: { type: 'acme/chart', props: { fieldName: { $bind: 'values.qty' } } },
  }, {
    manifests: [wrapperManifest],
    documents: { chart: wrapperDoc },
    profile: 'web',
  }), { profile: 'web', scope: {} });
  assert.equal(bound.root.kind, 'element');
  assert.equal(bound.root.bindings.fieldName.path, 'values.qty');
  const boundChild = bound.root.children[0].children[0];
  assert.equal(boundChild.bindings.name.path, 'values.qty');
  assert.equal(boundChild.bindings.name.kind, 'forward');
  assert.equal(boundChild.bindings.value.path, 'values.acme-chart-0.qty');
  assert.deepEqual(boundChild.validationRules, [{ path: 'qty', type: 'required' }]);
});

test('render-plan prefixes composite instance rules with the $for item key (R8-F2)', () => {
  const wrapperManifest = {
    type: 'acme/chart',
    version: '1.0.0',
    tier: 'composite',
    profiles: ['web'],
    source: './chart.json',
  };
  const wrapperDoc = {
    name: 'chart',
    inputs: {},
    root: {
      type: 'ui/form',
      id: 'inner',
      props: {
        validation: { mode: 'onBlur', rules: { qty: [{ type: 'required' }] } },
      },
      children: [
        {
          type: 'ui/input-text',
          props: { name: 'qty', value: { $bind: 'values.qty' }, labelKey: 'q' },
        },
      ],
    },
  };
  const compiled = compileDocument({
    name: 'composite-loop',
    state: { rows: [{ k: 'a' }, { k: 'b' }] },
    root: {
      $for: { items: 'values.rows', as: 'row', index: 'i', key: 'args.row.k' },
      children: { type: 'acme/chart', props: {} },
    },
  }, {
    manifests: [wrapperManifest],
    documents: { chart: wrapperDoc },
    profile: 'web',
  });
  const result = renderPlan(compiled, { profile: 'web', scope: {} });
  assert.equal(result.root.kind, 'repeat');
  assert.deepEqual(result.root.items.map((item) => item.key), ['a', 'b']);
  assert.deepEqual(
    result.root.items.map((item) => item.node.children[0].validationRules),
    [
      [{ path: 'acme-chart--0--0#a.qty', type: 'required', mode: 'onBlur' }],
      [{ path: 'acme-chart--0--0#b.qty', type: 'required', mode: 'onBlur' }],
    ],
  );
});

test('render-plan keeps static field-name rules item-relative and resolves dynamic names per item (R8-F3)', () => {
  const compiled = compileDocument({
    name: 'plan-static-dynamic',
    state: { lines: [{ qty: '' }, { qty: '' }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: [
            {
              type: 'ui/input-text',
              props: {
                name: 'qty',
                value: { $bind: 'values.lines[0].qty' },
                labelKey: 'q',
                rules: [{ type: 'required' }],
              },
            },
            {
              type: 'ui/input-text',
              props: {
                name: { $expr: "'qty'" },
                value: { $bind: 'values.lines[0].qty' },
                labelKey: 'q2',
                rules: [{ type: 'required' }],
              },
            },
          ],
        },
      ],
    },
  }, { profile: 'web' });
  const result = renderPlan(compiled, { profile: 'web', scope: {} });
  const repeat = result.root.children[0];
  assert.equal(repeat.kind, 'repeat');
  assert.deepEqual(
    repeat.items.map((item) => item.node.children.map((child) => child.validationRules)),
    [
      [
        [{ path: 'qty', type: 'required' }],
        [{ path: 'lines[0].qty', type: 'required' }],
      ],
      [
        [{ path: 'qty', type: 'required' }],
        [{ path: 'lines[1].qty', type: 'required' }],
      ],
    ],
  );
});

test('render-plan rewrites bound composite input names per caller $for item (R9-F5)', () => {
  const wrapperManifest = {
    type: 'acme/chart',
    version: '1.0.0',
    tier: 'composite',
    profiles: ['web'],
    source: './chart.json',
  };
  const wrapperDoc = {
    name: 'chart',
    inputs: { fieldName: { type: 'string', bindable: true } },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [
        {
          type: 'ui/input-text',
          props: {
            name: { $bind: 'args.fieldName' },
            value: { $bind: 'values.qty' },
            labelKey: 'q',
            rules: [{ type: 'required' }],
          },
        },
      ],
    },
  };
  const compiled = compileDocument({
    name: 'composite-bound-loop',
    state: { lines: [{ qty: '' }, { qty: '' }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: { type: 'acme/chart', id: 'box', props: { fieldName: { $bind: 'values.lines[0].qty' } } },
        },
      ],
    },
  }, {
    manifests: [wrapperManifest],
    documents: { chart: wrapperDoc },
    profile: 'web',
  });
  const result = renderPlan(compiled, { profile: 'web', scope: {} });
  const fields = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node.kind === 'element' && node.type === 'ui/input-text') fields.push(node);
    if (node.children) walk(node.children);
    if (node.items) node.items.forEach((item) => walk(item.node));
  };
  walk(result.root);
  assert.equal(fields.length, 2);
  assert.deepEqual(
    fields.map((field) => field.bindings.name.path),
    ['values.lines[0].qty', 'values.lines[1].qty'],
  );
  assert.deepEqual(
    fields.map((field) => field.validationRules),
    [
      [{ path: 'lines[0].qty', type: 'required' }],
      [{ path: 'lines[1].qty', type: 'required' }],
    ],
  );
  assert.deepEqual(
    fields.map((field) => field.bindings.value.path),
    ['values.box#0.qty', 'values.box#1.qty'],
  );
});

test('renderPlan drops forbidden validationRules for top-level and composite fields (R11-F4)', () => {
  const collectFields = (node, acc = []) => {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) {
      node.forEach((child) => collectFields(child, acc));
      return acc;
    }
    if (node.kind === 'element' && node.type === 'ui/input-text') acc.push(node);
    if (node.children) collectFields(node.children, acc);
    if (node.fallback) collectFields(node.fallback, acc);
    return acc;
  };
  const plain = compileDocument({
    name: 'forbidden-plan-rules',
    state: { x: '' },
    root: {
      type: 'ui/form',
      id: 'f',
      children: [
        {
          type: 'ui/input-text',
          props: { name: 'box[__proto__].polluted', value: { $bind: 'values.x' }, labelKey: 'a', rules: [{ type: 'required' }] },
        },
        {
          type: 'ui/input-text',
          props: { name: 'x', value: { $bind: 'values.x' }, labelKey: 'x', rules: [{ type: 'required' }] },
        },
      ],
    },
  }, { profile: 'web' });
  assert.deepEqual(plain.diagnostics, []);
  const plainPlan = renderPlan(plain, { profile: 'web', scope: {} });
  assert.deepEqual(
    collectFields(plainPlan.root).map((field) => field.validationRules),
    [[], [{ path: 'x', type: 'required' }]],
  );

  const manifest = {
    type: 'acme/chart',
    version: '1.0.0',
    tier: 'composite',
    profiles: ['web'],
    source: './chart.json',
  };
  const chartDoc = {
    name: 'chart',
    inputs: {},
    slots: {},
    root: {
      type: 'ui/form',
      id: 'inner',
      children: [
        {
          type: 'ui/input-text',
          props: { name: 'box[__proto__].polluted', value: { $bind: 'values.x' }, labelKey: 'a', rules: [{ type: 'required' }] },
        },
      ],
    },
  };
  const composite = compileDocument({
    name: 'forbidden-plan-rules-composite',
    state: { x: '' },
    root: { type: 'acme/chart', id: 'card1' },
  }, { manifests: [manifest], documents: { chart: chartDoc }, profile: 'web' });
  assert.deepEqual(composite.diagnostics, []);
  const compositePlan = renderPlan(composite, { profile: 'web', scope: {} });
  assert.deepEqual(
    collectFields(compositePlan.root).map((field) => field.validationRules),
    [[]],
  );
});
