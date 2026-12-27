import test from 'node:test';
import assert from 'node:assert/strict';
import { executeEffects } from '../src/runtime/index.ts';

const host = { now: () => new Date(0), locale: 'en' };

function makeState(overrides = {}) {
  const values = overrides.values ?? {};
  return {
    values,
    meta: overrides.meta ?? {},
    data: overrides.data ?? {},
    services: overrides.services ?? {},
    permissions: overrides.permissions ?? {},
    args: overrides.args ?? {},
    initialValues: overrides.initialValues ?? structuredClone(values),
  };
}

function effectContext(state) {
  return {
    state,
    host,
    evaluateHost: host,
    scope: {
      values: state.values,
      meta: state.meta,
      data: state.data,
      services: state.services,
      permissions: state.permissions,
      args: state.args,
    },
  };
}

test('effects: plain strings are literals in value position; $expr and $literal evaluate (M9)', async () => {
  const state = makeState({
    values: { name: 'Ada', count: 3 },
    initialValues: { name: 'Ada', count: 3 },
  });
  const outcome = await executeEffects([
    { type: 'setValue', path: 'values.pathText', value: 'values.name' },
    { type: 'setValue', path: 'values.callText', value: 'format.number(1)' },
    { type: 'setValue', path: 'values.literalWrapper', value: { $literal: 'values.name' } },
    { type: 'setValue', path: 'values.exprWrapper', value: { $expr: 'values.count * 2' } },
    {
      type: 'setValue',
      path: 'values.nested',
      value: { plain: 'values.name', computed: { $expr: 'values.count * 2' } },
    },
  ], effectContext(state));
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(state.values.pathText, 'values.name');
  assert.equal(state.values.callText, 'format.number(1)');
  assert.equal(state.values.literalWrapper, 'values.name');
  assert.equal(state.values.exprWrapper, 6);
  assert.deepEqual(state.values.nested, { plain: 'values.name', computed: 6 });
});

test('effects: setValue resolves bracket index paths on arrays (M10)', async () => {
  const values = {
    lines: [
      { qty: 1, sku: 'a' },
      { qty: 2, sku: 'b' },
    ],
  };
  const state = makeState({ values, initialValues: structuredClone(values) });
  const outcome = await executeEffects([
    { type: 'setValue', path: 'values.lines[0].qty', value: { $literal: 5 } },
    { type: 'setValue', path: 'values.lines[1].sku', value: { $literal: 'z' } },
    { type: 'setValue', path: 'values.lines[0].extra.note', value: { $literal: 'new' } },
  ], effectContext(state));
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.deepEqual(state.values.lines, [
    { qty: 5, sku: 'a', extra: { note: 'new' } },
    { qty: 2, sku: 'z' },
  ]);
});

test('effects: setValue enforces permissions.allowedValueFields with UI_BIND_INVALID (M8)', async () => {
  const values = { name: 'Ada', secret: 's' };
  const state = makeState({
    values,
    initialValues: structuredClone(values),
    permissions: { allowedValueFields: ['name'] },
  });
  const allowed = await executeEffects([
    { type: 'setValue', path: 'values.name', value: { $literal: 'Grace' } },
  ], effectContext(state));
  assert.equal(allowed.ok, true, JSON.stringify(allowed));
  assert.equal(state.values.name, 'Grace');

  const denied = await executeEffects([
    { type: 'setValue', path: 'values.secret', value: { $literal: 'leaked' } },
  ], effectContext(state));
  assert.equal(denied.ok, false);
  assert.equal(denied.failedCode, 'UI_BIND_INVALID');
  assert.equal(state.values.secret, 's');

  const deniedRoot = await executeEffects([
    { type: 'setValue', path: 'values', value: { $literal: { name: 'x', secret: 'y' } } },
  ], effectContext(state));
  assert.equal(deniedRoot.ok, false);
  assert.equal(deniedRoot.failedCode, 'UI_BIND_INVALID');
  assert.deepEqual(state.values, { name: 'Grace', secret: 's' });
});

test('effects: meta.dirty tracks changes against initialValues (M11)', async () => {
  const values = { name: 'Ada', lines: [{ qty: 1 }] };
  const state = makeState({ values, initialValues: structuredClone(values), meta: { dirty: {} } });
  await executeEffects([
    { type: 'setValue', path: 'values.name', value: { $literal: 'Grace' } },
    { type: 'setValue', path: 'values.lines[0].qty', value: { $literal: 2 } },
  ], effectContext(state));
  assert.equal(state.meta.dirty.name, true);
  assert.equal(state.meta.dirty['lines[0].qty'], true);

  await executeEffects([
    { type: 'setValue', path: 'values.name', value: { $literal: 'Ada' } },
    { type: 'setValue', path: 'values.lines[0].qty', value: { $literal: 1 } },
  ], effectContext(state));
  assert.equal(state.meta.dirty.name, false);
  assert.equal(state.meta.dirty['lines[0].qty'], false);
});

test('effects: setMeta rejects every reserved host-owned key, including mode/locale/dir (M22)', async () => {
  const reserved = [
    'mode', 'locale', 'dir', 'pending', 'errors', 'touched', 'dirty', 'data',
    'loading', 'loaded', 'hasData',
  ];
  for (const key of reserved) {
    const state = makeState({
      values: {},
      meta: { [key]: { original: true } },
    });
    const outcome = await executeEffects([
      { type: 'setMeta', path: `meta.${key}`, meta: { $literal: { hacked: true } } },
    ], effectContext(state));
    assert.equal(outcome.ok, false, key);
    assert.equal(outcome.failedCode, 'UI_META_RESERVED_WRITE', key);
    assert.deepEqual(state.meta[key], { original: true }, key);
  }

  const state = makeState({ values: {}, meta: {} });
  const allowed = await executeEffects([
    { type: 'setMeta', path: 'meta.ui', meta: { $literal: { open: true } } },
  ], effectContext(state));
  assert.equal(allowed.ok, true, JSON.stringify(allowed));
  assert.deepEqual(state.meta, { ui: { open: true } });
});

test('effects: setError rejects forbidden prototype paths and leaves meta.errors untouched (R11-F1)', async () => {
  for (const path of [
    'values.box[__proto__].polluted',
    'box[__proto__].polluted',
    'values.box.__proto__.polluted',
    'values.box[constructor].prototype.x',
    'values.a[prototype][b]',
  ]) {
    const state = makeState({ values: {}, meta: { errors: {} } });
    const outcome = await executeEffects([
      { type: 'setError', path, error: { $literal: { messageKey: 'bad' } } },
    ], effectContext(state));
    assert.equal(outcome.ok, false, path);
    assert.equal(outcome.failedCode, 'FORM_PATH_INVALID', path);
    assert.deepEqual(state.meta.errors, {}, path);
    assert.deepEqual(state.values, {}, path);
  }
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  assert.equal(Object.hasOwn(Object.prototype, 'b'), false);

  const state = makeState({ values: {}, meta: { errors: {} } });
  const ok = await executeEffects([
    { type: 'setError', path: 'values.x', error: { $literal: { messageKey: 'bad' } } },
  ], effectContext(state));
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(state.meta.errors, { x: { messageKey: 'bad' } });
});
