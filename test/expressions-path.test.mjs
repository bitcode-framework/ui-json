import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FORBIDDEN_SEGMENTS,
  INDEX_SIGILS,
  PATH_ROOTS,
  canonicalPath,
  evaluateExpression,
  isValidPath,
  parsePath,
} from '../src/expressions/index.ts';
import { assertExprError, pathNode } from './helpers/expr.mjs';

const parseOk = (text) => {
  const result = parsePath(text);
  assert.equal(result.ok, true, `${text}: ${result.message ?? ''}`);
  return result.parsed;
};

test('path roots and sigils match the v1 grammar', () => {
  assert.deepEqual(
    [...PATH_ROOTS].sort(),
    ['$parent', '$root', '$self', 'args', 'data', 'meta', 'permissions', 'services', 'values'],
  );
  assert.deepEqual([...INDEX_SIGILS].sort(), ['$index', '$parent', '$root', '$self']);
  assert.deepEqual([...FORBIDDEN_SEGMENTS].sort(), ['__proto__', 'constructor', 'prototype']);
});

test('parsePath accepts each root, property, index and sigil form', () => {
  for (const root of PATH_ROOTS) {
    const parsed = parseOk(root);
    assert.equal(parsed.root, root);
    assert.deepEqual(parsed.accessors, []);
  }
  const parsed = parseOk('data.items[0].price');
  assert.equal(parsed.root, 'data');
  assert.deepEqual(parsed.accessors, [
    { kind: 'property', name: 'items' },
    { kind: 'index', value: 0 },
    { kind: 'property', name: 'price' },
  ]);
  assert.equal(canonicalPath(parsed), 'data.items[0].price');

  for (const sigil of INDEX_SIGILS) {
    const withSigil = parseOk(`data.items[${sigil}]`);
    assert.deepEqual(withSigil.accessors[1], { kind: 'index', value: sigil });
  }
});

test('parsePath normalizes numeric indices and accepts leading zeros', () => {
  const parsed = parseOk('data.items[007]');
  assert.deepEqual(parsed.accessors[1], { kind: 'index', value: 7 });
  assert.equal(canonicalPath(parsed), 'data.items[7]');
  assert.equal(isValidPath('data.items[9007199254740991]'), true);
});

test('parsePath rejects malformed paths with EXPR_PATH_MALFORMED semantics', () => {
  const bad = [
    '',
    'values..x',
    'values.',
    'values.1x',
    'values.a b',
    'values]',
    'values[',
    'values[]',
    'values[abc]',
    'values[-1]',
    'values[1.5]',
    'values[0',
    'data.items[9007199254740992]',
    'data.__proto__',
    'data.constructor',
    'data.prototype',
    'data.items[0].__proto__',
    'window.location',
    'document.title',
    'process.env',
    '$index',
    '$unknown',
  ];
  for (const text of bad) {
    const result = parsePath(text);
    assert.equal(result.ok, false, `${text} must be malformed`);
    assert.equal(typeof result.message, 'string');
    assert.equal(isValidPath(text), false);
  }
  assert.equal(parsePath(42).ok, false);
  assert.equal(parsePath(null).ok, false);
});

test('evaluate path resolves scope roots, properties, indices and permissions', () => {
  const scope = {
    values: { customer: { name: 'Ada' } },
    meta: { locale: 'en' },
    data: { items: [{ price: 9.99 }, { price: 19.99 }] },
    services: { currency: 'USD' },
    permissions: { facts: { canApprove: true } },
    args: { q: 1 },
  };
  const evalPath = (p) => evaluateExpression(pathNode(p), scope);
  assert.equal(evalPath('values.customer.name'), 'Ada');
  assert.equal(evalPath('meta.locale'), 'en');
  assert.equal(evalPath('data.items[1].price'), 19.99);
  assert.equal(evalPath('services.currency'), 'USD');
  assert.equal(evalPath('permissions.facts.canApprove'), true);
  assert.equal(evalPath('args.q'), 1);
});

test('evaluate path resolves sigil roots and bracket sigil indices', () => {
  const scope = {
    data: { items: ['a', 'b', 'c'] },
    args: { items: [{ id: 10 }, { id: 20 }] },
    $self: { name: 'outer' },
    $parent: { factor: 2 },
    $root: { marker: true },
    $index: 2,
  };
  assert.equal(evaluateExpression(pathNode('$self.name'), scope), 'outer');
  assert.equal(evaluateExpression(pathNode('$parent.factor'), scope), 2);
  assert.equal(evaluateExpression(pathNode('$root.marker'), scope), true);
  assert.equal(evaluateExpression(pathNode('data.items[$index]'), scope), 'c');
  assert.equal(evaluateExpression(pathNode('data.items[$self]'), { data: { items: [7, 8] }, $self: 0 }), 7);
  assert.equal(
    evaluateExpression(pathNode('args.items[$index].id'), { ...scope, $index: 1 }),
    20,
  );
});

test('host nested bindings take precedence over scope sigils', () => {
  const scope = { data: { items: ['scope-a', 'scope-b'] }, $index: 0 };
  const host = { nested: { $index: 1 } };
  assert.equal(evaluateExpression(pathNode('data.items[$index]'), scope, host), 'scope-b');
  const nestedSelf = { nested: { $self: { v: 'nested' } } };
  assert.equal(evaluateExpression(pathNode('$self.v'), { $self: { v: 'scope' } }, nestedSelf), 'nested');
});

test('missing paths report canonical path and EXPR_PATH_MISSING', () => {
  const scope = {
    values: { nothing: null, obj: { a: 1 } },
    data: { items: [{ price: 1 }] },
  };
  assertExprError(() => evaluateExpression(pathNode('values.missing'), scope), 'EXPR_PATH_MISSING', {
    path: 'values.missing',
  });
  assertExprError(() => evaluateExpression(pathNode('values.nothing.a'), scope), 'EXPR_PATH_MISSING', {
    path: 'values.nothing.a',
  });
  assertExprError(() => evaluateExpression(pathNode('data.items[5].price'), scope), 'EXPR_PATH_MISSING', {
    path: 'data.items[5].price',
  });
  assertExprError(() => evaluateExpression(pathNode('data.items[9007199254740991]'), scope), 'EXPR_PATH_MISSING');
  assertExprError(() => evaluateExpression(pathNode('values.obj[0]'), scope), 'EXPR_PATH_MISSING');
  assertExprError(() => evaluateExpression(pathNode('$self.missing'), {}), 'EXPR_PATH_MISSING', {
    path: '$self.missing',
  });
  assertExprError(() => evaluateExpression(pathNode('data.items[$index]'), { data: { items: [1] } }), 'EXPR_PATH_MISSING');
  assertExprError(
    () => evaluateExpression(pathNode('data.items[$index]'), { data: { items: [1] } }, { nested: { $index: 1.5 } }),
    'EXPR_PATH_MISSING',
  );
  assertExprError(
    () => evaluateExpression(pathNode('data.items[$index]'), { data: { items: [1] } }, { nested: { $index: '0' } }),
    'EXPR_PATH_MISSING',
  );
});

test('malformed paths report EXPR_PATH_MALFORMED with the raw path', () => {
  assertExprError(() => evaluateExpression(pathNode('values..x'), {}), 'EXPR_PATH_MALFORMED', {
    path: 'values..x',
  });
  assertExprError(() => evaluateExpression(pathNode('window.location'), {}), 'EXPR_PATH_MALFORMED', {
    path: 'window.location',
  });
  assertExprError(() => evaluateExpression(pathNode('$index'), {}), 'EXPR_PATH_MALFORMED', {
    path: '$index',
  });
});
