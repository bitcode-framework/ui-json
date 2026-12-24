import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authorizePathAccess,
  buildPermissionFilteredScope,
  evaluateExpression,
  parsePath,
} from '../src/expressions/index.ts';
import { assertExprError, lit, op, pathNode } from './helpers/expr.mjs';

const parsedFirst = (text) => {
  const result = parsePath(text);
  assert.equal(result.ok, true, text);
  return { root: result.parsed.root, first: result.parsed.accessors[0] };
};

const authorize = (text, snapshot) => {
  const { root, first } = parsedFirst(text);
  return authorizePathAccess(root, first, snapshot);
};

test('non-gated roots are never denied by an active snapshot', () => {
  const snapshot = { allowedValueFields: [], allowedDataKeys: [], allowedServices: [] };
  for (const text of [
    'meta.title',
    'permissions.facts.x',
    'args.q',
    '$self.name',
    '$parent.factor',
    '$root.marker',
  ]) {
    assert.deepEqual(authorize(text, snapshot), { allowed: true }, text);
  }
});

test('absent or superuser snapshots bypass gating; superuser false is still active', () => {
  for (const snapshot of [undefined, null, { superuser: true, allowedValueFields: [] }]) {
    assert.equal(authorize('values.salary', snapshot).allowed, true);
  }
  assert.equal(authorize('data.secret', { superuser: true }).allowed, true);
  assert.equal(authorize('services.secret', { superuser: true }).allowed, true);

  assert.deepEqual(authorize('values.salary', { superuser: false, allowedValueFields: ['name'] }), {
    allowed: false,
    reason: 'unauthorized-field',
  });
});

test('bare namespace roots and bracket-index first accessors are denied under an active snapshot', () => {
  const snapshot = { allowedValueFields: ['name'], allowedDataKeys: ['items'], allowedServices: ['currency'] };
  for (const text of ['values', 'data', 'services']) {
    const { root, first } = parsedFirst(text);
    assert.equal(first, undefined);
    assert.deepEqual(authorizePathAccess(root, first, snapshot), {
      allowed: false,
      reason: root === 'services' ? 'unauthorized-service' : 'unauthorized-field',
    });
  }
  for (const text of ['values[0].name', 'data[$index].name', 'services[0]']) {
    const { root, first } = parsedFirst(text);
    assert.equal(first.kind, 'index', text);
    assert.deepEqual(authorizePathAccess(root, first, snapshot), {
      allowed: false,
      reason: root === 'services' ? 'unauthorized-service' : 'unauthorized-field',
    });
  }
});

test('facts-only and empty snapshots allow named property fields in all gated namespaces', () => {
  for (const snapshot of [{}, { facts: {} }, { facts: { canRead: true } }]) {
    assert.equal(authorize('values.name', snapshot).allowed, true);
    assert.equal(authorize('data.product', snapshot).allowed, true);
    assert.equal(authorize('services.currency', snapshot).allowed, true);
    assert.equal(authorize('values.customer.address.zip', snapshot).allowed, true);
  }
});

test('mixed snapshots deny namespaces whose allowlist is undefined', () => {
  const snapshot = { allowedValueFields: ['name'] };
  assert.equal(authorize('values.name', snapshot).allowed, true);
  assert.deepEqual(authorize('data.items', snapshot), {
    allowed: false,
    reason: 'unauthorized-field',
  });
  assert.deepEqual(authorize('services.currency', snapshot), {
    allowed: false,
    reason: 'unauthorized-service',
  });
});

test('defined allowlists (array or Set) gate by first segment; empty allowlist denies all', () => {
  assert.equal(authorize('values.name', { allowedValueFields: ['name'] }).allowed, true);
  assert.equal(authorize('values.salary', { allowedValueFields: ['name'] }).allowed, false);
  assert.equal(authorize('values.customer.address.zip', { allowedValueFields: ['customer'] }).allowed, true);
  assert.equal(authorize('values.customer.address.zip', { allowedValueFields: ['address'] }).allowed, false);

  const setSnapshot = {
    allowedValueFields: new Set(['name']),
    allowedDataKeys: new Set(['items']),
    allowedServices: new Set(['currency']),
  };
  assert.equal(authorize('values.name', setSnapshot).allowed, true);
  assert.equal(authorize('values.salary', setSnapshot).allowed, false);
  assert.equal(authorize('data.items[0]', setSnapshot).allowed, true);
  assert.equal(authorize('services.currency', setSnapshot).allowed, true);
  assert.equal(authorize('services.stripeKey', setSnapshot).allowed, false);

  assert.deepEqual(authorize('values.name', { allowedValueFields: [] }), {
    allowed: false,
    reason: 'unauthorized-field',
  });
  assert.deepEqual(authorize('data.items[0]', { allowedDataKeys: [] }), {
    allowed: false,
    reason: 'unauthorized-field',
  });
  assert.deepEqual(authorize('services.currency', { allowedServices: [] }), {
    allowed: false,
    reason: 'unauthorized-service',
  });
});

test('evaluator applies §4.2 authorization before resolution and reports canonical error paths', () => {
  const scope = {
    values: { name: 'Alice', salary: 50000 },
    data: { secret: 'x', product: { price: 9.99 } },
    services: { stripeKey: 'sk', currency: 'USD' },
    permissions: { allowedValueFields: ['name'], allowedDataKeys: ['product'], allowedServices: ['currency'] },
  };
  assert.equal(evaluateExpression(pathNode('values.name'), scope), 'Alice');
  assert.equal(evaluateExpression(pathNode('data.product.price'), scope), 9.99);
  assert.equal(evaluateExpression(pathNode('services.currency'), scope), 'USD');

  assertExprError(() => evaluateExpression(pathNode('values.salary'), scope), 'EXPR_PATH_UNAUTHORIZED', {
    path: 'values.salary',
  });
  assertExprError(
    () => evaluateExpression(op('add', pathNode('values.salary'), lit(1)), scope),
    'EXPR_PATH_UNAUTHORIZED',
    { path: 'values.salary', nodePath: 'op.args[0].path' },
  );
  assertExprError(() => evaluateExpression(pathNode('services.stripeKey'), scope), 'EXPR_PATH_UNAUTHORIZED', {
    path: 'services.stripeKey',
  });
  assertExprError(() => evaluateExpression(pathNode('data.secret'), scope), 'EXPR_PATH_UNAUTHORIZED', {
    path: 'data.secret',
  });
  assertExprError(() => evaluateExpression(pathNode('values'), scope), 'EXPR_PATH_UNAUTHORIZED', {
    path: 'values',
  });
  assertExprError(() => evaluateExpression(pathNode('values[0]'), scope), 'EXPR_PATH_UNAUTHORIZED', {
    path: 'values[0]',
  });
});

test('authorized but unresolved paths yield EXPR_PATH_MISSING; ungated roots stay readable', () => {
  const scope = {
    values: {},
    permissions: { allowedValueFields: ['missing'], facts: { canApprove: true } },
  };
  assertExprError(() => evaluateExpression(pathNode('values.missing'), scope), 'EXPR_PATH_MISSING', {
    path: 'values.missing',
  });
  assert.equal(evaluateExpression(pathNode('permissions.facts.canApprove'), scope), true);
  assertExprError(
    () => evaluateExpression(pathNode('permissions.facts.missing'), scope),
    'EXPR_PATH_MISSING',
    { path: 'permissions.facts.missing' },
  );
  assertExprError(() => evaluateExpression(pathNode('args.q'), scope), 'EXPR_PATH_MISSING', {
    path: 'args.q',
  });
});

test('facts-only snapshot allows named fields but still denies bare namespaces', () => {
  const scope = { values: { name: 'Ada' }, permissions: { facts: { canRead: true } } };
  assert.equal(evaluateExpression(pathNode('values.name'), scope), 'Ada');
  assertExprError(() => evaluateExpression(pathNode('values'), scope), 'EXPR_PATH_UNAUTHORIZED');
});

test('buildPermissionFilteredScope filters gated namespaces without mutating the source', () => {
  const scope = {
    values: { name: 'Ada', salary: 5 },
    data: { items: [1], secret: 'x' },
    services: { currency: 'USD', stripeKey: 'sk' },
    meta: { locale: 'en' },
    args: { q: 1 },
    permissions: {
      allowedValueFields: new Set(['name']),
      allowedDataKeys: ['items'],
      allowedServices: ['currency'],
    },
  };
  const filtered = buildPermissionFilteredScope(scope);
  assert.deepEqual(filtered.values, { name: 'Ada' });
  assert.deepEqual(filtered.data, { items: [1] });
  assert.deepEqual(filtered.services, { currency: 'USD' });
  assert.deepEqual(filtered.meta, { locale: 'en' });
  assert.deepEqual(filtered.args, { q: 1 });
  assert.equal(filtered.permissions, scope.permissions);
  assert.deepEqual(scope.values, { name: 'Ada', salary: 5 });
  assert.deepEqual(scope.data, { items: [1], secret: 'x' });
  assert.deepEqual(scope.services, { currency: 'USD', stripeKey: 'sk' });

  const empty = buildPermissionFilteredScope({
    values: { name: 'Ada' },
    data: { items: [1] },
    services: { currency: 'USD' },
    permissions: { allowedValueFields: [] },
  });
  assert.deepEqual(empty.values, {});
  assert.deepEqual(empty.data, {});
  assert.deepEqual(empty.services, {});

  const missingAllowlist = buildPermissionFilteredScope({
    values: { name: 'Ada' },
    data: { items: [1] },
    services: { currency: 'USD' },
    permissions: {},
  });
  assert.deepEqual(missingAllowlist.values, {});
  assert.deepEqual(missingAllowlist.data, {});
  assert.deepEqual(missingAllowlist.services, {});
});

test('buildPermissionFilteredScope returns a shallow copy for absent, null or superuser snapshots', () => {
  for (const permissions of [undefined, null, { superuser: true, allowedValueFields: [] }]) {
    const scope = { values: { salary: 5 }, permissions };
    const filtered = buildPermissionFilteredScope(scope);
    assert.notEqual(filtered, scope);
    assert.deepEqual(filtered.values, { salary: 5 });
    assert.equal(filtered.permissions, permissions);
  }
});

test('pre-filtered scope evaluation matches direct §4.2 evaluation', () => {
  const cases = [
    { path: 'values.name', scope: { values: { name: 'Ada' } }, snapshot: { allowedValueFields: ['name'] } },
    { path: 'values.salary', scope: { values: { salary: 5 } }, snapshot: { allowedValueFields: ['name'] } },
    { path: 'data.items[0]', scope: { data: { items: [7] } }, snapshot: { allowedDataKeys: ['items'] } },
    { path: 'services.currency', scope: { services: { currency: 'USD' } }, snapshot: { allowedServices: ['currency'] } },
    { path: 'meta.locale', scope: { meta: { locale: 'en' } }, snapshot: { allowedValueFields: ['name'] } },
  ];
  for (const item of cases) {
    const directScope = { ...item.scope, permissions: item.snapshot };
    const filteredScope = buildPermissionFilteredScope(directScope);
    let direct;
    let filtered;
    try {
      direct = { ok: true, value: evaluateExpression(pathNode(item.path), directScope) };
    } catch (error) {
      direct = { ok: false, code: error.code };
    }
    try {
      filtered = { ok: true, value: evaluateExpression(pathNode(item.path), filteredScope) };
    } catch (error) {
      filtered = { ok: false, code: error.code };
    }
    if (direct.ok) {
      assert.equal(filtered.ok, true, item.path);
      assert.equal(filtered.value, direct.value, item.path);
    } else {
      assert.equal(filtered.ok, false, item.path);
      assert.equal(filtered.code, direct.code, item.path);
    }
  }
});
