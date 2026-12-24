import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));

function collectKeys(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push(node.key);
  if (Array.isArray(node.children)) node.children.forEach((child) => collectKeys(child, out));
  if (Array.isArray(node.items)) node.items.forEach((item) => collectKeys(item.node, out));
  if (Array.isArray(node.empty)) node.empty.forEach((child) => collectKeys(child, out));
  return out;
}

const plan = (file) => readJson(path.join('examples', 'positive', 'render-plan', file));

test('RenderPlan keys follow the deterministic ordinal algorithm and are unique (B1)', () => {
  const cases = {
    'page-plan.json': [
      'page.form:0',
      'slot:header',
      'ui.heading:1',
      'components@field/text:2',
      'order.lines:3',
      'order.lines:3.0',
      'components@field/number:3.0.0',
      'components@field/currency:3.0.1',
      'components@button/submit:4',
      'components@button/quote:5',
      'components@button/save:6',
      'components@button/print:7',
    ],
    'repeat-visible-plan.json': [
      'components@row/item:0',
      'components@row/item:0.0',
      'components@field/text:0.0.0',
      'components@row/item:0.1',
      'components@row/item:0.2',
    ],
    'repeat-empty-plan.json': [
      'page.empty:0',
      'order.lines:1',
      'ui.emptyState:1.empty.0',
      'slot:emptyHint',
      'ui.text:1.empty.1.0',
    ],
    'slot-nested-plan.json': [
      'page.card:0',
      'slot:header',
      'components@badge:1',
      'components@list/rows:2',
      'components@list/rows:2.0',
      'components@field/text:2.0.0',
      'slot:detail',
      'components@detail:2.0.1.0',
    ],
    'root-slot-plan.json': ['slot:main', 'ui.heading:0', 'components@field/text:1'],
  };
  for (const [file, expected] of Object.entries(cases)) {
    const artifact = plan(file);
    const keys = collectKeys(artifact.root);
    assert.deepEqual(keys, expected, file);
    assert.equal(new Set(keys).size, keys.length, `${file}: keys must be unique`);
  }
});

test('repeat per-item visibility keeps the item entry and emits a hidden item node (M2)', () => {
  const artifact = plan('repeat-visible-plan.json');
  const repeat = artifact.root;
  assert.equal(repeat.kind, 'repeat');
  assert.equal(repeat.items.length, 3);
  assert.deepEqual(repeat.items.map((item) => [item.key, item.index]), [
    ['row-a', 0],
    ['row-b', 1],
    ['row-c', 2],
  ]);
  const hidden = repeat.items[1].node;
  assert.equal(hidden.kind, 'hidden');
  assert.equal(hidden.key, 'components@row/item:0.1');
  assert.equal(hidden.reason, 'evaluated');
  assert.equal(Object.hasOwn(hidden, 'children'), false);
});

test('elementPlan preserves props and inputs separately with inputs authoritative (B3)', () => {
  const artifact = plan('page-plan.json');
  const currency = artifact.root.children[2].items[0].node.children[1];
  assert.equal(currency.key, 'components@field/currency:3.0.1');
  assert.deepEqual(currency.props, { name: 'subtotal', labelKey: 'sales.order.subtotal' });
  assert.deepEqual(currency.inputs, { value: 20 });
  assert.equal(currency.props.value, undefined, 'props must not be populated from inputs');
});

test('render-plan schema prunes unreachable definition and slot-on-element content (O3)', () => {
  const schema = readJson('schema/v1/render-plan.schema.json');
  assert.deepEqual(Object.keys(schema.$defs).sort(), [
    'a11y',
    'action',
    'actionEffect',
    'diagnostic',
    'elementPlan',
    'errorPlan',
    'expression',
    'handlerAction',
    'hiddenPlan',
    'identifier',
    'localAction',
    'modelAction',
    'operationAction',
    'profileId',
    'refAction',
    'repeatItem',
    'repeatPlan',
    'renderNode',
    'slotPlan',
    'triggerName',
    'urlAction',
    'valueOrExpr',
    'jsonValue',
  ].sort());
  for (const removed of [
    'letStmt',
    'returnStmt',
    'exprStmt',
    'pureIfStmt',
    'handlerIfStmt',
    'callActionStmt',
    'pureStatement',
    'handlerStatement',
    'pureBody',
    'handlerBody',
  ]) {
    assert.equal(Object.hasOwn(schema.$defs, removed), false, `${removed} must stay pruned`);
  }
  assert.equal(Object.hasOwn(schema.$defs.elementPlan.properties, 'slots'), false);
});

test('render-plan spec examples match the ordinal rule and use plan-level diagnostics (N1, N2, N4, N6)', () => {
  const spec = readFileSync(path.join(root, 'spec', 'render-plan-v1.md'), 'utf8');
  assert.ok(spec.includes('"kind": "slot", "key": "slot:detail", "name": "detail"'));
  assert.ok(spec.includes('"key": "components@detail:2.0.1.0"'));
  assert.equal(spec.includes('"key": "components@field/currency:2.0.1"'), false);
  assert.equal(spec.includes('starting at `1`'), false);
  assert.ok(spec.includes('"key": "slot:main"'));
  assert.ok(spec.includes('"key": "ui.heading:0"'));
  assert.ok(spec.includes('"key": "components@field/text:1"'));
  assert.equal(spec.includes('root.diagnostics'), false);
  assert.ok(spec.includes('plan-level `diagnostics`'));
  assert.ok(spec.includes('A `slot` node is **never** an item node'));
  assert.ok(spec.includes('UI_SLOT_REPEAT_FORBIDDEN'));
});
