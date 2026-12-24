import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExpression } from '../src/expressions/index.ts';
import { assertExprError, call, iff, lit, op, pathNode } from './helpers/expr.mjs';

const deepAdd = (wraps) => {
  let node = lit(0);
  for (let i = 0; i < wraps; i += 1) node = op('add', node, lit(1));
  return node;
};

test('all five node kinds evaluate to their v1 values', () => {
  assert.equal(evaluateExpression(lit('text')), 'text');
  assert.equal(evaluateExpression(lit(2.5)), 2.5);
  assert.equal(evaluateExpression(lit(false)), false);
  assert.equal(evaluateExpression(lit(null)), null);
  assert.equal(evaluateExpression(pathNode('values.name'), { values: { name: 'Ada' } }), 'Ada');
  assert.equal(evaluateExpression(op('add', lit(2), lit(3))), 5);
  assert.equal(evaluateExpression(call('math.abs', lit(-4))), 4);
  assert.equal(evaluateExpression(iff(lit(true), lit('yes'), lit('no'))), 'yes');
  assert.equal(evaluateExpression(iff(lit(false), lit('yes'), lit('no'))), 'no');
  assert.equal(
    evaluateExpression(iff(op('gt', pathNode('values.qty'), lit(0)), lit('in'), lit('out')), {
      values: { qty: 3 },
    }),
    'in',
  );
});

test('if requires a strict boolean test and only evaluates the selected branch', () => {
  assert.equal(evaluateExpression(iff(lit(true), lit(1), pathNode('values.missing'))), 1);
  assert.equal(evaluateExpression(iff(lit(false), pathNode('values.missing'), lit(2))), 2);

  assertExprError(() => evaluateExpression(iff(lit(1), lit('a'), lit('b'))), 'EXPR_OP_TYPE', {
    nodePath: 'if.test',
  });
  assertExprError(() => evaluateExpression(iff(lit('yes'), lit('a'), lit('b'))), 'EXPR_OP_TYPE', {
    nodePath: 'if.test',
  });
  assertExprError(() => evaluateExpression(iff(lit(null), lit('a'), lit('b'))), 'EXPR_OP_TYPE', {
    nodePath: 'if.test',
  });
  assertExprError(() => evaluateExpression(iff(pathNode('values.flag'), lit(1), lit(2)), {}), 'EXPR_PATH_MISSING', {
    path: 'values.flag',
    nodePath: 'if.test.path',
  });
});

test('runtime errors inside if branches carry branch node paths', () => {
  assertExprError(
    () => evaluateExpression(iff(lit(true), op('add', lit(1), pathNode('values.missing')), lit(0)), {}),
    'EXPR_PATH_MISSING',
    { nodePath: 'if.then.op.args[1].path', path: 'values.missing' },
  );
  assertExprError(
    () => evaluateExpression(iff(lit(false), lit(0), op('div', lit(1), lit(0)))),
    'EXPR_OP_DIV_ZERO',
    { nodePath: 'if.else.op.args[1].literal' },
  );
});

test('static validation runs before evaluation so static errors win', () => {
  assertExprError(
    () =>
      evaluateExpression(
        op('add', pathNode('values.missing'), pathNode('values..bad')),
        { values: {} },
      ),
    'EXPR_PATH_MALFORMED',
    { nodePath: 'op.args[1].path' },
  );
  assertExprError(() => evaluateExpression(op('eq', lit(1))), 'EXPR_OP_ARITY', { nodePath: 'op' });
});

test('AST cycles and excessive depth fail evaluation', () => {
  const cyclic = { kind: 'op', op: 'not', args: [] };
  cyclic.args.push(cyclic);
  assertExprError(() => evaluateExpression(cyclic), 'EXPR_CYCLE');

  let deep = lit(true);
  for (let i = 0; i < 65; i += 1) deep = op('not', deep);
  assertExprError(() => evaluateExpression(deep), 'EXPR_DEPTH_EXCEEDED');
});

test('step budget: 10,000 node visits are enforced deterministically', () => {
  const within = op('and', ...Array.from({ length: 9998 }, () => lit(true)));
  assert.equal(evaluateExpression(within), true);

  const over = op('and', ...Array.from({ length: 10000 }, () => lit(true)));
  assertExprError(() => evaluateExpression(over), 'EXPR_STEP_BUDGET_EXCEEDED', {
    nodePath: 'op.args[9999].literal',
  });
});

test('step budget counts lambda node visits across elements and fails early', () => {
  const lambda = deepAdd(20);
  const over = call('array.map', pathNode('data.items'), pathNode('args.fn'));
  const scopeOver = {
    data: { items: new Array(300).fill(1) },
    args: { fn: lambda },
  };
  assertExprError(() => evaluateExpression(over, scopeOver), 'EXPR_STEP_BUDGET_EXCEEDED');

  const small = call('array.map', pathNode('data.items'), pathNode('args.fn'));
  const scopeSmall = {
    data: { items: [1, 2] },
    args: { fn: lambda },
  };
  assert.deepEqual(evaluateExpression(small, scopeSmall), [20, 20]);
});

test('date.now uses the injected host clock and fails closed without it', () => {
  assertExprError(() => evaluateExpression(call('date.now')), 'EXPR_CALL_ARG_TYPE', { nodePath: 'call' });
  assertExprError(() => evaluateExpression(call('date.now')), 'EXPR_CALL_ARG_TYPE');

  assert.equal(
    evaluateExpression(call('date.now'), {}, { now: () => new Date('2026-01-02T03:04:05.006Z') }),
    '2026-01-02T03:04:05.006Z',
  );
  assert.equal(
    evaluateExpression(call('date.now'), {}, { now: () => '2026-01-02T10:04:05+07:00' }),
    '2026-01-02T03:04:05.000Z',
  );
  assert.equal(
    evaluateExpression(call('date.now'), {}, { now: () => '2026-01-02 03:04:05' }),
    '2026-01-02T03:04:05.000Z',
  );

  assertExprError(
    () => evaluateExpression(call('date.now'), {}, { now: () => new Date('not-a-date') }),
    'EXPR_CALL_ARG_TYPE',
  );
  assertExprError(
    () => evaluateExpression(call('date.now'), {}, { now: () => 'yesterday' }),
    'EXPR_CALL_ARG_TYPE',
  );
  assertExprError(
    () => evaluateExpression(call('date.now'), {}, { now: () => 42 }),
    'EXPR_CALL_ARG_TYPE',
  );
  assertExprError(() => evaluateExpression(call('date.now', lit(1)), {}, { now: () => '2026-01-02T03:04:05Z' }), 'EXPR_CALL_ARG_TYPE');
});

test('evaluation is deterministic and does not mutate the scope or host bindings', () => {
  const scope = {
    values: { qty: 2 },
    data: { items: [3, 1, 2] },
    args: { fn: op('mul', pathNode('$self'), pathNode('values.qty')) },
    permissions: { allowedValueFields: ['qty'], allowedDataKeys: ['items'] },
  };
  const snapshot = structuredClone(scope);
  const host = { now: () => new Date('2026-01-02T03:04:05Z'), locale: 'en', nested: { $root: { x: 1 } } };
  const hostSnapshot = { locale: host.locale, nested: structuredClone(host.nested) };

  const expr = call('array.map', pathNode('data.items'), pathNode('args.fn'));
  assert.deepEqual(evaluateExpression(expr, scope, host), [6, 2, 4]);
  assert.deepEqual(evaluateExpression(expr, scope, host), [6, 2, 4]);
  assert.deepEqual(scope, snapshot);
  assert.deepEqual(host.nested, hostSnapshot.nested);
  assert.equal(host.locale, hostSnapshot.locale);
  assert.equal(scope.args.fn.kind, 'op');
});

test('platform functions are rejected from documents in evaluation too', () => {
  assertExprError(
    () => evaluateExpression(call('host.load', lit(1)), {}, { platformFunctions: ['host.load'] }),
    'EXPR_CALL_FN_PLATFORM',
    { nodePath: 'call.fn' },
  );
  assertExprError(() => evaluateExpression(call('host.load', lit(1))), 'EXPR_CALL_UNKNOWN_FN', {
    nodePath: 'call.fn',
  });
});
