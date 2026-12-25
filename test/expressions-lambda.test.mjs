import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExpression } from '../src/expressions/index.ts';
import { assertExprError, call, lit, op, pathNode } from './helpers/expr.mjs';

const mapExpr = () => call('array.map', pathNode('data.items'), pathNode('args.fn'));

test('lambda frames bind $self, $index and args.array for map/filter/find/reduce', () => {
  const scope = (overrides = {}) => ({
    data: { nums: [1, 2, 3, 4], labels: ['x', 'y', 'z', 'w'] },
    args: { fn: pathNode('$self') },
    ...overrides,
  });
  const mapFn = (fn, dataKey = 'nums') =>
    evaluateExpression(
      call('array.map', pathNode(`data.${dataKey}`), pathNode('args.fn')),
      scope({ args: { fn } }),
    );

  assert.deepEqual(mapFn(op('mul', pathNode('$self'), lit(2))), [2, 4, 6, 8]);
  assert.deepEqual(mapFn(pathNode('data.labels[$index]'), 'nums'), ['x', 'y', 'z', 'w']);
  assert.deepEqual(mapFn(call('array.length', pathNode('args.array'))), [4, 4, 4, 4]);

  assert.deepEqual(
    evaluateExpression(
      call('array.filter', pathNode('data.nums'), pathNode('args.fn')),
      scope({ args: { fn: op('eq', call('math.mod', pathNode('$self'), lit(2)), lit(0)) } }),
    ),
    [2, 4],
  );
  assert.equal(
    evaluateExpression(
      call('array.find', pathNode('data.nums'), pathNode('args.fn')),
      scope({ args: { fn: op('gt', pathNode('$self'), lit(2)) } }),
    ),
    3,
  );
  assert.equal(
    evaluateExpression(
      call('array.find', pathNode('data.nums'), pathNode('args.fn')),
      scope({ args: { fn: op('gt', pathNode('$self'), lit(9)) } }),
    ),
    null,
  );
  assert.equal(
    evaluateExpression(
      call('array.reduce', pathNode('data.nums'), pathNode('args.fn'), lit(10)),
      scope({ args: { fn: op('add', pathNode('args.acc'), pathNode('$self')) } }),
    ),
    20,
  );
  assert.equal(
    evaluateExpression(
      call('array.reduce', pathNode('data.labels'), pathNode('args.fn'), lit('>')),
      scope({ args: { fn: op('concat', pathNode('args.acc'), pathNode('$self')) } }),
    ),
    '>xyzw',
  );
  assert.equal(
    evaluateExpression(
      call('array.reduce', pathNode('data.empty'), pathNode('args.fn'), lit(7)),
      { data: { empty: [] }, args: { fn: op('add', pathNode('args.acc'), pathNode('$self')) } },
    ),
    7,
  );
});

test('nested lambdas bind $parent to the outer $self and inherit outer args', () => {
  const scope = {
    data: { groups: [{ factor: 2, vals: [1, 2] }, { factor: 3, vals: [3] }] },
    args: {
      outer: call('array.map', pathNode('$self.vals'), pathNode('args.inner')),
      inner: op('mul', pathNode('$parent.factor'), pathNode('$self')),
    },
  };
  const result = evaluateExpression(
    call('array.map', pathNode('data.groups'), pathNode('args.outer')),
    scope,
  );
  assert.deepEqual(result, [[2, 4], [9]]);
});

test('legacy lambda reference paths resolve deterministically at the call boundary', () => {
  const base = { data: { items: [1, 2, 3] } };
  for (const slot of ['fn', 'outer', 'inner']) {
    const expr = call('array.map', pathNode('data.items'), pathNode(`args.${slot}`));
    assert.deepEqual(
      evaluateExpression(expr, { ...base, args: { [slot]: pathNode('$self') } }),
      [1, 2, 3],
    );
    assertExprError(() => evaluateExpression(expr, base), 'EXPR_PATH_MISSING', {
      nodePath: `call.args[1].path`,
      path: `args.${slot}`,
    });
    assertExprError(
      () => evaluateExpression(expr, { ...base, args: { [slot]: 5 } }),
      'EXPR_CALL_ARG_TYPE',
      { nodePath: 'call' },
    );
  }
});

test('lambda frames inherit scope roots and $root, and permission gating still applies', () => {
  const scope = {
    values: { multiplier: 2, secret: 99 },
    meta: { tag: 'm' },
    data: { items: [1, 2] },
    services: { label: 'S' },
    args: { fn: op('add', pathNode('values.multiplier'), pathNode('meta.tag')) },
    $root: { tenant: 'acme' },
  };
  assert.deepEqual(
    evaluateExpression(mapExpr(), {
      ...scope,
      args: { fn: op('mul', pathNode('values.multiplier'), pathNode('$self')) },
    }),
    [2, 4],
  );
  assert.deepEqual(
    evaluateExpression(mapExpr(), {
      ...scope,
      args: { fn: pathNode('$root.tenant') },
    }),
    ['acme', 'acme'],
  );
  assert.deepEqual(
    evaluateExpression(
      mapExpr(),
      { ...scope, args: { fn: pathNode('services.label') } },
    ),
    ['S', 'S'],
  );

  const deniedScope = {
    values: { secret: 99 },
    data: { items: [1] },
    permissions: { allowedValueFields: ['name'], allowedDataKeys: ['items'] },
    args: { fn: pathNode('values.secret') },
  };
  assertExprError(
    () => evaluateExpression(mapExpr(), deniedScope),
    'EXPR_PATH_UNAUTHORIZED',
    { path: 'values.secret' },
  );
});

test('lambda frames use a shallow args copy and do not leak overrides', () => {
  const scope = {
    data: { items: [1, 2] },
    args: { tag: 'x', fn: pathNode('args.tag') },
  };
  assert.deepEqual(evaluateExpression(mapExpr(), scope), ['x', 'x']);
  assert.deepEqual(Object.keys(scope.args).sort(), ['fn', 'tag']);
  assert.equal(Object.hasOwn(scope.args, 'array'), false);

  const arrayScope = {
    data: { items: [1, 2, 3] },
    args: { fn: call('array.length', pathNode('args.array')) },
  };
  assert.deepEqual(evaluateExpression(mapExpr(), arrayScope), [3, 3, 3]);
  assert.equal(Object.hasOwn(arrayScope.args, 'array'), false);
});

test('sort defaults: numeric ascending, UTF-16 strings, stable, non-mutating', () => {
  const sort = (items) =>
    evaluateExpression(call('array.sort', pathNode('data.items')), { data: { items } });

  assert.deepEqual(sort([3, 1, 2]), [1, 2, 3]);
  assert.deepEqual(sort(['b', 'a', 'B', 'c']), ['B', 'a', 'b', 'c']);
  assert.deepEqual(sort([10, '2', 1]), [1, 10, '2']);
  assert.deepEqual(sort([]), []);
  assert.deepEqual(sort([5]), [5]);

  const input = [3, 1, 2];
  assert.deepEqual(sort(input), [1, 2, 3]);
  assert.deepEqual(input, [3, 1, 2]);
});

test('sort comparator receives $self=a, args.other=b and is stable', () => {
  const comparatorScope = (items, fn) => ({
    data: { items },
    args: { fn },
  });
  assert.deepEqual(
    evaluateExpression(
      call('array.sort', pathNode('data.items'), pathNode('args.fn')),
      comparatorScope([1, 3, 2], op('sub', pathNode('args.other'), pathNode('$self'))),
    ),
    [3, 2, 1],
  );
  assert.deepEqual(
    evaluateExpression(
      call('array.sort', pathNode('data.items'), pathNode('args.fn')),
      comparatorScope(
        [{ k: 1, tag: 'a' }, { k: 2, tag: 'b' }, { k: 1, tag: 'c' }],
        op('sub', pathNode('$self.k'), pathNode('args.other.k')),
      ),
    ),
    [{ k: 1, tag: 'a' }, { k: 1, tag: 'c' }, { k: 2, tag: 'b' }],
  );
  assert.deepEqual(
    evaluateExpression(
      call('array.sort', pathNode('data.items'), pathNode('args.fn')),
      comparatorScope(
        [{ k: 2, tag: 'a' }, { k: 1, tag: 'b' }, { k: 2, tag: 'c' }],
        op('sub', pathNode('$self.k'), pathNode('args.other.k')),
      ),
    ),
    [{ k: 1, tag: 'b' }, { k: 2, tag: 'a' }, { k: 2, tag: 'c' }],
  );
});

test('lambdas are validated eagerly at the call boundary before iteration', () => {
  const invalidLambdas = [
    42,
    { kind: 'path', path: 'values..bad' },
    { kind: 'call', fn: 'math.nope', args: [] },
    { kind: 'unknown' },
  ];
  const empty = { data: { items: [] } };
  for (const fn of invalidLambdas) {
    for (const name of ['array.map', 'array.filter', 'array.find']) {
      assertExprError(
        () =>
          evaluateExpression(call(name, pathNode('data.items'), pathNode('args.fn')), {
            ...empty,
            args: { fn },
          }),
        'EXPR_CALL_ARG_TYPE',
        { nodePath: 'call' },
      );
    }
    assertExprError(
      () =>
        evaluateExpression(
          call('array.reduce', pathNode('data.items'), pathNode('args.fn'), lit(7)),
          { ...empty, args: { fn } },
        ),
      'EXPR_CALL_ARG_TYPE',
      { nodePath: 'call' },
    );
    assertExprError(
      () =>
        evaluateExpression(
          call('array.sort', pathNode('data.items'), pathNode('args.fn')),
          { data: { items: [5] }, args: { fn } },
        ),
      'EXPR_CALL_ARG_TYPE',
      { nodePath: 'call' },
    );
  }
  assertExprError(
    () =>
      evaluateExpression(
        call('array.sort', pathNode('data.items'), pathNode('args.fn')),
        { ...empty, args: { fn: 42 } },
      ),
    'EXPR_CALL_ARG_TYPE',
    { nodePath: 'call' },
  );

  const predicate = op('gt', pathNode('$self'), lit(0));
  const validScope = { ...empty, args: { fn: predicate } };
  assert.deepEqual(
    evaluateExpression(call('array.map', pathNode('data.items'), pathNode('args.fn')), validScope),
    [],
  );
  assert.deepEqual(
    evaluateExpression(call('array.filter', pathNode('data.items'), pathNode('args.fn')), validScope),
    [],
  );
  assert.equal(
    evaluateExpression(call('array.find', pathNode('data.items'), pathNode('args.fn')), validScope),
    null,
  );
  assert.equal(
    evaluateExpression(
      call('array.reduce', pathNode('data.items'), pathNode('args.fn'), lit(7)),
      { ...empty, args: { fn: op('add', pathNode('args.acc'), pathNode('$self')) } },
    ),
    7,
  );
  assert.deepEqual(
    evaluateExpression(call('array.sort', pathNode('data.items'), pathNode('args.fn')), {
      data: { items: [5] },
      args: { fn: op('sub', pathNode('$self'), pathNode('args.other')) },
    }),
    [5],
  );
});

test('predicate and comparator strictness produce EXPR_CALL_ARG_TYPE at call', () => {
  assertExprError(
    () =>
      evaluateExpression(
        call('array.filter', pathNode('data.items'), pathNode('args.fn')),
        { data: { items: [1, 2] }, args: { fn: lit(1) } },
      ),
    'EXPR_CALL_ARG_TYPE',
    { nodePath: 'call' },
  );
  assertExprError(
    () =>
      evaluateExpression(
        call('array.find', pathNode('data.items'), pathNode('args.fn')),
        { data: { items: [1, 2] }, args: { fn: lit('yes') } },
      ),
    'EXPR_CALL_ARG_TYPE',
    { nodePath: 'call' },
  );
  assertExprError(
    () =>
      evaluateExpression(
        call('array.sort', pathNode('data.items'), pathNode('args.fn')),
        { data: { items: [2, 1] }, args: { fn: lit('x') } },
      ),
    'EXPR_CALL_ARG_TYPE',
    { nodePath: 'call' },
  );
  assertExprError(
    () =>
      evaluateExpression(
        call('array.sort', pathNode('data.items'), pathNode('args.fn')),
        { data: { items: [2, 1], inf: Infinity }, args: { fn: pathNode('data.inf') } },
      ),
    'EXPR_CALL_ARG_TYPE',
    { nodePath: 'call' },
  );
});

test('lambda argument must be a valid AST; runtime errors propagate unchanged', () => {
  const base = { data: { items: [1, 2] } };
  assertExprError(
    () =>
      evaluateExpression(mapExpr(), {
        ...base,
        args: { fn: pathNode('values..bad') },
      }),
    'EXPR_CALL_ARG_TYPE',
    { nodePath: 'call' },
  );
  assertExprError(
    () =>
      evaluateExpression(mapExpr(), {
        ...base,
        args: { fn: 42 },
      }),
    'EXPR_CALL_ARG_TYPE',
    { nodePath: 'call' },
  );
  assertExprError(
    () =>
      evaluateExpression(mapExpr(), {
        ...base,
        args: { fn: { kind: 'call', fn: 'math.nope', args: [] } },
      }),
    'EXPR_CALL_ARG_TYPE',
    { nodePath: 'call' },
  );

  assertExprError(
    () =>
      evaluateExpression(mapExpr(), {
        ...base,
        args: { fn: pathNode('$self.missing') },
      }),
    'EXPR_PATH_MISSING',
    { path: '$self.missing' },
  );
  assertExprError(
    () =>
      evaluateExpression(mapExpr(), {
        ...base,
        args: { fn: op('add', pathNode('$self.missing'), lit(1)) },
      }),
    'EXPR_PATH_MISSING',
    { path: '$self.missing', nodePath: 'op.args[0].path' },
  );
  assertExprError(
    () =>
      evaluateExpression(mapExpr(), {
        ...base,
        args: { fn: op('div', lit(1), lit(0)) },
      }),
    'EXPR_OP_DIV_ZERO',
    { nodePath: 'op.args[1].literal' },
  );
});

test('lambda evaluation shares the 10,000-step budget with the outer expression', () => {
  const build = (count) => ({
    data: { items: new Array(count).fill(1) },
    args: { fn: op('gt', pathNode('$self'), lit(0)) },
  });
  const filterExpr = call('array.filter', pathNode('data.items'), pathNode('args.fn'));

  const under = evaluateExpression(filterExpr, build(100));
  assert.equal(under.length, 100);

  assertExprError(
    () => evaluateExpression(filterExpr, build(3500)),
    'EXPR_STEP_BUDGET_EXCEEDED',
  );
});
