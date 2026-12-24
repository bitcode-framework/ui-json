import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExpression, validateExpression } from '../src/expressions/index.ts';
import { assertExprError, call, lit, op, pathNode } from './helpers/expr.mjs';

const evalExpr = (expr, scope = {}, host) => evaluateExpression(expr, scope, host);

test('comparison operators: deep equality, strictness and numeric ordering', () => {
  assert.equal(evalExpr(op('eq', lit(1), lit(1))), true);
  assert.equal(evalExpr(op('eq', lit(1), lit('1'))), false);
  assert.equal(evalExpr(op('eq', lit(true), lit('true'))), false);
  assert.equal(evalExpr(op('eq', pathNode('data.a'), pathNode('data.b')), { data: { a: [1, { x: 2 }], b: [1, { x: 2 }] } }), true);
  assert.equal(evalExpr(op('eq', pathNode('data.a'), pathNode('data.b')), { data: { a: [1, 2], b: [1, 3] } }), false);
  assert.equal(evalExpr(op('ne', lit(1), lit(2))), true);
  assert.equal(evalExpr(op('ne', lit('a'), lit('a'))), false);

  assert.equal(evalExpr(op('gt', lit(2), lit(1))), true);
  assert.equal(evalExpr(op('gt', lit(1), lit(1))), false);
  assert.equal(evalExpr(op('gte', lit(1), lit(1))), true);
  assert.equal(evalExpr(op('lt', lit(1), lit(2))), true);
  assert.equal(evalExpr(op('lte', lit(1), lit(1))), true);
});

test('eq/ne reject null operands (legacy-authoritative) and report the operand node path', () => {
  assertExprError(() => evalExpr(op('eq', lit(null), lit(null))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[0].literal',
  });
  assertExprError(() => evalExpr(op('ne', lit(1), lit(null))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[1].literal',
  });
});

test('numeric comparison and arithmetic reject non-number operands with operand node paths', () => {
  assertExprError(() => evalExpr(op('gt', lit('1'), lit(2))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[0].literal',
  });
  assertExprError(() => evalExpr(op('lte', lit(1), lit(true))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[1].literal',
  });
  assertExprError(() => evalExpr(op('add', lit(1), lit('2'))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[1].literal',
  });
  assertExprError(() => evalExpr(op('sub', lit('1'), lit(2))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[0].literal',
  });
});

test('boolean operators validate strict booleans and short-circuit', () => {
  assert.equal(evalExpr(op('and', lit(true), lit(true))), true);
  assert.equal(evalExpr(op('and', lit(true), lit(false))), false);
  assert.equal(evalExpr(op('and', lit(false), pathNode('values.missing'))), false);
  assert.equal(evalExpr(op('and', lit(true), lit(true), lit(false), pathNode('values.missing'))), false);
  assert.equal(evalExpr(op('or', lit(false), lit(true))), true);
  assert.equal(evalExpr(op('or', lit(true), pathNode('values.missing'))), true);
  assert.equal(evalExpr(op('or', lit(false), lit(false))), false);
  assert.equal(evalExpr(op('not', lit(true))), false);
  assert.equal(evalExpr(op('not', lit(false))), true);

  assertExprError(() => evalExpr(op('and', lit(1), lit(true))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[0].literal',
  });
  assertExprError(() => evalExpr(op('or', lit(false), lit('yes'))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[1].literal',
  });
  assertExprError(() => evalExpr(op('not', lit(0))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[0].literal',
  });
});

test('arithmetic operators check finite numbers and zero division', () => {
  assert.equal(evalExpr(op('add', lit(1.5), lit(2.25))), 3.75);
  assert.equal(evalExpr(op('sub', lit(5), lit(2))), 3);
  assert.equal(evalExpr(op('mul', lit(3), lit(4))), 12);
  assert.equal(evalExpr(op('div', lit(7), lit(2))), 3.5);
  assertExprError(() => evalExpr(op('div', lit(1), lit(0))), 'EXPR_OP_DIV_ZERO', {
    nodePath: 'op.args[1].literal',
  });
  assertExprError(() => evalExpr(op('mul', pathNode('data.big'), lit(10)), { data: { big: 1e308 } }), 'EXPR_OP_TYPE', {
    nodePath: 'op',
  });
});

test('aggregation operators flatten lists, accept empty sum/count and reject empty min/max/avg', () => {
  const scope = { data: { a: [1, 2], b: [3] } };
  assert.equal(evalExpr(op('sum', pathNode('data.a'), pathNode('data.b')), scope), 6);
  assert.equal(evalExpr(op('sum', call('array.from')), {}), 0);
  assert.equal(evalExpr(op('count', pathNode('data.a'), pathNode('data.b')), scope), 3);
  assert.equal(evalExpr(op('count', call('array.from')), {}), 0);
  assert.equal(evalExpr(op('min', pathNode('data.a'), pathNode('data.b')), scope), 1);
  assert.equal(evalExpr(op('max', pathNode('data.a'), pathNode('data.b')), scope), 3);
  assert.equal(evalExpr(op('avg', pathNode('data.a'), pathNode('data.b')), scope), 2);

  assertExprError(() => evalExpr(op('min', call('array.from'))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[0].call',
  });
  assertExprError(() => evalExpr(op('max', call('array.from'))), 'EXPR_OP_TYPE');
  assertExprError(() => evalExpr(op('avg', call('array.from'))), 'EXPR_OP_TYPE');
  assertExprError(() => evalExpr(op('sum', lit(1))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[0].literal',
  });
  assertExprError(() => evalExpr(op('sum', pathNode('data.bad')), { data: { bad: [1, 'x'] } }), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[0].path',
  });
});

test('string/list operators are strict and never coerce', () => {
  assert.equal(evalExpr(op('concat', lit('a'), lit('b'), lit('c'))), 'abc');
  assert.equal(evalExpr(op('concat')), '');
  assert.deepEqual(evalExpr(op('concat', pathNode('data.a'), pathNode('data.b')), { data: { a: [1], b: [2, 3] } }), [1, 2, 3]);
  assertExprError(() => evalExpr(op('concat', lit('a'), lit(1))), 'EXPR_OP_TYPE', { nodePath: 'op' });

  assert.equal(evalExpr(op('contains', lit('hello'), lit('ell'))), true);
  assert.equal(evalExpr(op('contains', lit('hello'), lit('xyz'))), false);
  assert.equal(evalExpr(op('contains', pathNode('data.list'), lit(2)), { data: { list: [1, 2, 3] } }), true);
  assert.equal(evalExpr(op('contains', pathNode('data.list'), pathNode('data.needle')), { data: { list: [{ a: 1 }], needle: { a: 1 } } }), true);
  assertExprError(() => evalExpr(op('contains', lit('hello'), lit(1))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[1].literal',
  });
  assertExprError(() => evalExpr(op('contains', lit(5), lit('5'))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[0].literal',
  });

  assert.equal(evalExpr(op('startsWith', lit('hello'), lit('he'))), true);
  assert.equal(evalExpr(op('startsWith', lit('hello'), lit('lo'))), false);
  assert.equal(evalExpr(op('endsWith', lit('hello'), lit('lo'))), true);
  assert.equal(evalExpr(op('endsWith', lit('hello'), lit('he'))), false);
  assertExprError(() => evalExpr(op('startsWith', lit(1), lit('1'))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[0].literal',
  });
  assertExprError(() => evalExpr(op('endsWith', lit('a'), lit(1))), 'EXPR_OP_TYPE', {
    nodePath: 'op.args[1].literal',
  });
});

test('null/empty operators and coalesce follow the v1 contract', () => {
  const scope = {
    data: {
      values: [null, '', [], {}, 0, false, 'x'],
    },
  };
  const isEmptyOf = (index) => evalExpr(op('isEmpty', pathNode(`data.values[${index}]`)), scope);
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map(isEmptyOf),
    [true, true, true, true, false, false, false],
  );
  for (let i = 0; i < 7; i += 1) {
    const value = evalExpr(op('isEmpty', pathNode(`data.values[${i}]`)), scope);
    assert.equal(evalExpr(op('isNotEmpty', pathNode(`data.values[${i}]`)), scope), !value);
  }
  assert.equal(evalExpr(op('coalesce', lit(null), lit('a'), lit('b'))), 'a');
  assert.equal(evalExpr(op('coalesce', lit(null), lit(null))), null);
  assert.equal(evalExpr(op('coalesce', lit('x'), pathNode('values.missing'))), 'x');
});

test('unknown operators and wrong arity are static EXPR_OP_ARITY errors at node path op', () => {
  assertExprError(() => evalExpr(op('xor', lit(true), lit(false))), 'EXPR_OP_ARITY', { nodePath: 'op' });
  assertExprError(() => evalExpr(op('eq', lit(1))), 'EXPR_OP_ARITY', { nodePath: 'op' });
  assertExprError(() => evalExpr(op('eq', lit(1), lit(1), lit(1))), 'EXPR_OP_ARITY', { nodePath: 'op' });
  assertExprError(() => evalExpr(op('not', lit(true), lit(false))), 'EXPR_OP_ARITY', { nodePath: 'op' });
  assertExprError(() => evalExpr(op('coalesce', lit(1))), 'EXPR_OP_ARITY', { nodePath: 'op' });
  const result = validateExpression(op('xor', lit(true), lit(false)));
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, 'EXPR_OP_ARITY');
  assert.equal(result.errors[0].nodePath, 'op');
});
