import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateExpression,
  parseExpressionText,
  parsePath,
  serializeExpression,
  validateExpression,
} from '../src/expressions/index.ts';
import { assertExprError, call, iff, lit, op, pathNode } from './helpers/expr.mjs';

const parse = (text) => parseExpressionText(text);
const evaluateText = (text, scope = {}, host = {}) =>
  evaluateExpression(parseExpressionText(text), scope, host);

const parseError = (text, code) => {
  assertExprError(() => parseExpressionText(text), code);
};

test('text parser canonicalizes JSON primitives and rejects non-grammar literals', () => {
  assert.deepEqual(parse('null'), lit(null));
  assert.deepEqual(parse('true'), lit(true));
  assert.deepEqual(parse('false'), lit(false));
  assert.deepEqual(parse('0'), lit(0));
  assert.deepEqual(parse('42'), lit(42));
  assert.deepEqual(parse('1.5'), lit(1.5));
  assert.deepEqual(parse('1e3'), lit(1000));
  assert.deepEqual(parse('-5'), lit(-5));
  assert.deepEqual(parse('-1.5e-2'), lit(-0.015));
  assert.deepEqual(parse('-0'), lit(0));
  assert.equal(Object.is(parse('-0').value, 0), true);
  assert.deepEqual(parse('-0.0'), lit(0));
  assert.deepEqual(parse('-0e3'), lit(0));
  assert.equal(serializeExpression(parse('-0')), '{"kind":"literal","value":0}');
  assert.deepEqual(parse('"double"'), lit('double'));
  assert.deepEqual(parse("'single'"), lit('single'));
  assert.deepEqual(parse('"line\\nfeed"'), lit('line\nfeed'));
  assert.deepEqual(parse("'it\\'s\\t'"), lit("it's\t"));
  assert.deepEqual(parse('"\\u0041\\u00e9"'), lit('A\u00e9'));
  assert.deepEqual(parse('"a\\/b\\\\c\\"d\\\'e"'), lit('a/b\\c"d\'e'));

  for (const text of [
    '.5',
    '01',
    '00.5',
    '+1',
    '1.',
    '1e',
    '1e+',
    '0x10',
    '0b10',
    '0o10',
    '1_000',
    'NaN',
    'Infinity',
    '-Infinity',
    '[1, 2]',
    '{"a": 1}',
    '// comment\n1',
    '/* comment */ 1',
    '# comment',
    '"unterminated',
    "'unterminated",
    '"bad\\qescape"',
    '"\\u12"',
    '"\\u12xz"',
    '"control\nchar"',
    'typeof values.a',
    'new Foo()',
    'this',
    'function()',
    'let x',
    'eval("1")',
    'values.a = 1',
    'values.a++',
    '...values.a',
    '`template`',
    '/regex/',
    '1 2',
    '(1 + 2',
    '1 + 2)',
    '',
    '   ',
    'values.a // trailing',
  ]) {
    parseError(text, 'EXPR_TEXT_SYNTAX');
  }
});

test('text parser applies operator precedence and associativity', () => {
  assert.deepEqual(
    parse('values.a + values.b * 2'),
    op('add', pathNode('values.a'), op('mul', pathNode('values.b'), lit(2))),
  );
  assert.deepEqual(parse('(1 + 2) * 3'), op('mul', op('add', lit(1), lit(2)), lit(3)));

  assert.deepEqual(
    parse('values.a == values.b && values.b != values.c || values.d'),
    op(
      'or',
      op('and', op('eq', pathNode('values.a'), pathNode('values.b')), op('ne', pathNode('values.b'), pathNode('values.c'))),
      pathNode('values.d'),
    ),
  );
  assert.deepEqual(
    parse('values.a ?? values.b ?? values.c'),
    op('coalesce', pathNode('values.a'), pathNode('values.b'), pathNode('values.c')),
  );
  assert.deepEqual(
    parse('values.a ?? values.b && values.c'),
    op('coalesce', pathNode('values.a'), op('and', pathNode('values.b'), pathNode('values.c'))),
  );
  assert.deepEqual(
    parse('values.a && values.b && values.c'),
    op('and', pathNode('values.a'), pathNode('values.b'), pathNode('values.c')),
  );
  assert.deepEqual(
    parse('values.a || values.b || values.c'),
    op('or', pathNode('values.a'), pathNode('values.b'), pathNode('values.c')),
  );
  assert.deepEqual(
    parse('values.a < values.b && values.b <= values.c'),
    op(
      'and',
      op('lt', pathNode('values.a'), pathNode('values.b')),
      op('lte', pathNode('values.b'), pathNode('values.c')),
    ),
  );
  assert.deepEqual(
    parse('values.a > values.b == values.c >= values.d'),
    op(
      'eq',
      op('gt', pathNode('values.a'), pathNode('values.b')),
      op('gte', pathNode('values.c'), pathNode('values.d')),
    ),
  );
  assert.deepEqual(
    parse('values.a ? values.b : values.c ? values.d : values.e'),
    iff(
      pathNode('values.a'),
      pathNode('values.b'),
      iff(pathNode('values.c'), pathNode('values.d'), pathNode('values.e')),
    ),
  );
  assert.deepEqual(
    parse('!values.flag && values.ok'),
    op('and', op('not', pathNode('values.flag')), pathNode('values.ok')),
  );
  assert.deepEqual(parse('-(values.a)'), op('neg', pathNode('values.a')));
  assert.deepEqual(parse('values.a % 2'), op('mod', pathNode('values.a'), lit(2)));
  assert.deepEqual(parse('values.a - 2'), op('sub', pathNode('values.a'), lit(2)));
  assert.deepEqual(parse('values.a - -2'), op('sub', pathNode('values.a'), lit(-2)));
  assert.deepEqual(parse('1 + 2 == 3'), op('eq', op('add', lit(1), lit(2)), lit(3)));
  assert.deepEqual(
    parse('values.a ? values.b : values.c ?? values.d'),
    iff(pathNode('values.a'), pathNode('values.b'), op('coalesce', pathNode('values.c'), pathNode('values.d'))),
  );
});

test('text null sugar canonicalizes only literal null equality', () => {
  assert.deepEqual(parse('values.x == null'), call('types.isNull', pathNode('values.x')));
  assert.deepEqual(parse('null == values.x'), call('types.isNull', pathNode('values.x')));
  assert.deepEqual(parse('values.x != null'), op('not', call('types.isNull', pathNode('values.x'))));
  assert.deepEqual(parse('null != values.x'), op('not', call('types.isNull', pathNode('values.x'))));
  assert.deepEqual(parse('values.x == (null)'), call('types.isNull', pathNode('values.x')));
  assert.deepEqual(parse('null == null'), call('types.isNull', lit(null)));
  assert.deepEqual(parse('values.x == values.y'), op('eq', pathNode('values.x'), pathNode('values.y')));
  assert.deepEqual(parse('values.x != values.y'), op('ne', pathNode('values.x'), pathNode('values.y')));
  assert.deepEqual(
    parse('values.x == null == values.y'),
    op('eq', call('types.isNull', pathNode('values.x')), pathNode('values.y')),
  );
  assert.deepEqual(
    parse('values.x == types.toNumber(values.y)'),
    op('eq', pathNode('values.x'), call('types.toNumber', pathNode('values.y'))),
  );

  assert.equal(evaluateText('values.x == null', { values: { x: null } }), true);
  assert.equal(evaluateText('values.x == null', { values: { x: 0 } }), false);
  assert.equal(evaluateText('values.x != null', { values: { x: 1 } }), true);
  assert.equal(evaluateText('null == values.x', { values: { x: null } }), true);
  assert.equal(evaluateText('values.x?.y == null', { values: {} }), true);

  assertExprError(
    () =>
      evaluateExpression({
        kind: 'op',
        op: 'eq',
        args: [lit(null), lit(1)],
      }),
    'EXPR_OP_TYPE',
  );
});

test('text call forms map operators and keep builtin calls as call nodes', () => {
  assert.deepEqual(parse('not(values.flag)'), op('not', pathNode('values.flag')));
  assert.deepEqual(parse('isEmpty(data.items)'), op('isEmpty', pathNode('data.items')));
  assert.deepEqual(parse('isNotEmpty(data.items)'), op('isNotEmpty', pathNode('data.items')));
  assert.deepEqual(
    parse('sum(data.a, data.b)'),
    op('sum', pathNode('data.a'), pathNode('data.b')),
  );
  assert.deepEqual(parse('concat()'), op('concat'));
  assert.deepEqual(parse('coalesce(values.a, values.b)'), op('coalesce', pathNode('values.a'), pathNode('values.b')));

  assert.deepEqual(
    parse('array.length(data.items)'),
    call('array.length', pathNode('data.items')),
  );
  assert.deepEqual(
    parse('math.mod(values.a, 2)'),
    call('math.mod', pathNode('values.a'), lit(2)),
  );
  assert.deepEqual(parse('unknownFn(data.x)'), call('unknownFn', pathNode('data.x')));
  assert.deepEqual(parse('mod(values.a, 2)'), op('mod', pathNode('values.a'), lit(2)));
  assert.deepEqual(parse('neg(1)'), op('neg', lit(1)));
  assert.deepEqual(parse('array.map(data.xs, args.fn)'), call('array.map', pathNode('data.xs'), pathNode('args.fn')));
  assert.deepEqual(parse('$root.values.x'), pathNode('$root.values.x'));
  assert.deepEqual(parse('$self.id'), pathNode('$self.id'));
  assert.deepEqual(parse('$parent.name'), pathNode('$parent.name'));

  parseError('isEmpty(1, 2)', 'EXPR_OP_ARITY');
  parseError('div(1)', 'EXPR_OP_ARITY');
  parseError('eq(1, 2, 3)', 'EXPR_OP_ARITY');
  parseError('min()', 'EXPR_OP_ARITY');
  parseError('not()', 'EXPR_OP_ARITY');
  parseError('mod(1)', 'EXPR_OP_ARITY');
  parseError('neg(1, 2)', 'EXPR_OP_ARITY');

  assert.equal(evaluateText('not(true)'), false);
  assert.equal(evaluateText('mod(5, 2)'), 1);
  assert.equal(evaluateText('neg(3)'), -3);
  assertExprError(() => evaluateText('mod(5, 0)'), 'EXPR_OP_DIV_ZERO');
  assert.equal(evaluateText('isEmpty(data.empty)', { data: { empty: [] } }), true);
  assert.equal(evaluateText('isNotEmpty(data.empty)', { data: { empty: [] } }), false);
  assert.equal(evaluateText('sum(data.nums)', { data: { nums: [1, 2, 3] } }), 6);
  assert.equal(evaluateText('coalesce(null, values.x)', { values: { x: 4 } }), 4);
});

test('text paths canonicalize roots, indices, sigils and optional access', () => {
  assert.deepEqual(parse('values.x'), pathNode('values.x'));
  assert.deepEqual(parse('meta.locale'), pathNode('meta.locale'));
  assert.deepEqual(parse('data.items[007].name'), pathNode('data.items[7].name'));
  assert.deepEqual(parse('services.currency'), pathNode('services.currency'));
  assert.deepEqual(parse('permissions.facts.ok'), pathNode('permissions.facts.ok'));
  assert.deepEqual(parse('args.q'), pathNode('args.q'));
  assert.deepEqual(parse('$root.values.x'), pathNode('$root.values.x'));
  assert.deepEqual(parse('$self.id'), pathNode('$self.id'));
  assert.deepEqual(parse('$parent.name'), pathNode('$parent.name'));
  assert.deepEqual(parse('data.items[$index]'), pathNode('data.items[$index]'));
  assert.deepEqual(parse('$parent[$index].name'), pathNode('$parent[$index].name'));
  assert.deepEqual(parse('data.items[$self]'), pathNode('data.items[$self]'));
  assert.deepEqual(parse('values["first_name"]'), pathNode('values.first_name'));
  assert.deepEqual(parse("values['first_name']"), pathNode('values.first_name'));
  assert.deepEqual(parse('values . x [ 0 ]'), pathNode('values.x[0]'));

  assert.deepEqual(parse('data.customer?.address.zip'), {
    kind: 'path',
    path: 'data.customer.address.zip',
    optional: true,
  });
  assert.deepEqual(parse('data.a?.b?.c'), {
    kind: 'path',
    path: 'data.a.b.c',
    optional: true,
  });
  assert.deepEqual(parse('data.a?.b.c'), {
    kind: 'path',
    path: 'data.a.b.c',
    optional: true,
  });

  for (const text of [
    'foo.bar',
    'values.',
    'values..x',
    'values[',
    'values[]',
    'values[1.5]',
    'values[-1]',
    'values[$unknown]',
    'values.__proto__',
    'values.constructor',
    'values.x.prototype',
    'values["not-canonical"]',
    'values["display-name"]',
    'values["__proto__"]',
    'values["constructor"]',
    'values[values.i]',
    'values[values.k]',
    'values["a" + "b"]',
    '$index',
    '$other',
  ]) {
    parseError(text, 'EXPR_PATH_MALFORMED');
  }
  parseError('$', 'EXPR_TEXT_SYNTAX');
  parseError('values.x?.[0]', 'EXPR_PATH_MALFORMED');
  parseError('values.x?.(1)', 'EXPR_TEXT_SYNTAX');
  assert.deepEqual(parse('values.x.fn(1)'), call('values.x.fn', lit(1)));

  for (const text of [
    'values.x',
    'data.a?.b.c',
    'data.items[7].name',
    '$root.values.x',
    '$parent[$index].name',
    'values["first_name"]',
  ]) {
    const ast = parse(text);
    assert.equal(validateExpression(ast).valid, true, `${text} canonical AST validates`);
    const parsed = parsePath(ast.path);
    assert.equal(parsed.ok, true, `${text} canonical path parses`);
  }

  assert.equal(evaluateText('data.a?.b', { data: {} }), null);
  assert.equal(evaluateText('data.a?.b.c', { data: { a: { b: { c: 1 } } } }), 1);
  assert.equal(evaluateText('data.a?.b', { data: { a: { b: 2 } } }), 2);
  assertExprError(
    () => evaluateText('data.a.b', { data: {} }),
    'EXPR_PATH_MISSING',
  );
  assertExprError(
    () =>
      evaluateText('values.secret?.x', {
        values: { secret: { x: 1 } },
        permissions: { allowedValueFields: ['ok'] },
      }),
    'EXPR_PATH_UNAUTHORIZED',
    { path: 'values.secret.x' },
  );
  assert.equal(
    evaluateText('values.secret?.missing', {
      values: { secret: {} },
      permissions: { allowedValueFields: ['secret'] },
    }),
    null,
  );
});

test('text lambdas canonicalize to inline body ASTs with parameter rewriting', () => {
  assert.deepEqual(
    parse('array.map(data.nums, x => x * 2)'),
    call('array.map', pathNode('data.nums'), op('mul', pathNode('$self'), lit(2))),
  );
  assert.deepEqual(
    parse('array.map(data.nums, (x, i) => x + i)'),
    call('array.map', pathNode('data.nums'), op('add', pathNode('$self'), pathNode('args.index'))),
  );
  assert.deepEqual(
    parse('array.filter(data.nums, x => x > 2)'),
    call('array.filter', pathNode('data.nums'), op('gt', pathNode('$self'), lit(2))),
  );
  assert.deepEqual(
    parse('array.find(data.nums, x => x == values.target)'),
    call('array.find', pathNode('data.nums'), op('eq', pathNode('$self'), pathNode('values.target'))),
  );
  assert.deepEqual(
    parse('array.reduce(data.nums, (acc, x) => acc + x, 10)'),
    call('array.reduce', pathNode('data.nums'), op('add', pathNode('args.acc'), pathNode('$self')), lit(10)),
  );
  assert.deepEqual(
    parse('array.reduce(data.nums, (a, x) => a + x, 10)'),
    call('array.reduce', pathNode('data.nums'), op('add', pathNode('args.acc'), pathNode('$self')), lit(10)),
  );
  assert.deepEqual(
    parse('array.sort(data.items, (other, b) => other - b)'),
    call('array.sort', pathNode('data.items'), op('sub', pathNode('$self'), pathNode('args.other'))),
  );
  assert.deepEqual(
    parse('array.sort(data.items, (a, b) => a - b)'),
    call('array.sort', pathNode('data.items'), op('sub', pathNode('$self'), pathNode('args.other'))),
  );
  assert.deepEqual(
    parse('array.map(data.xs, fn => fn)'),
    call('array.map', pathNode('data.xs'), pathNode('$self')),
  );
  assert.deepEqual(
    parse('array.map(data.nums, x => x.name)'),
    call('array.map', pathNode('data.nums'), pathNode('$self.name')),
  );
  assert.deepEqual(
    parse('array.map(data.nums, x => x[0])'),
    call('array.map', pathNode('data.nums'), pathNode('$self[0]')),
  );
  assert.deepEqual(
    parse('array.map(data.nums, (x => x + 1))'),
    call('array.map', pathNode('data.nums'), op('add', pathNode('$self'), lit(1))),
  );
  assert.deepEqual(
    parse('array.sort(data.items, (a, b) => b.k - a.k)'),
    call('array.sort', pathNode('data.items'), op('sub', pathNode('args.other.k'), pathNode('$self.k'))),
  );
  assert.deepEqual(
    parse('array.map(data.xs, x => values.multiplier)'),
    call('array.map', pathNode('data.xs'), pathNode('values.multiplier')),
  );

  const nestedCanonical = parse('array.map(data.groups, g => array.map(g.vals, v => v * g.factor))');
  assert.deepEqual(
    nestedCanonical,
    call(
      'array.map',
      pathNode('data.groups'),
      call(
        'array.map',
        pathNode('$self.vals'),
        op('mul', pathNode('$self'), pathNode('$parent.factor')),
      ),
    ),
  );
  assert.deepEqual(
    parse('array.map(data.groups, g => array.filter(g.vals, v => v > g.min))'),
    call(
      'array.map',
      pathNode('data.groups'),
      call(
        'array.filter',
        pathNode('$self.vals'),
        op('gt', pathNode('$self'), pathNode('$parent.min')),
      ),
    ),
  );
  assert.deepEqual(
    parse('array.map(data.groups, g => array.map(g.vals, g => g + 1))'),
    call(
      'array.map',
      pathNode('data.groups'),
      call('array.map', pathNode('$self.vals'), op('add', pathNode('$self'), lit(1))),
    ),
  );
  assert.deepEqual(
    parse('array.reduce(data.groups, (a, g) => array.map(g.vals, v => v + g.n), 0)'),
    call(
      'array.reduce',
      pathNode('data.groups'),
      call(
        'array.map',
        pathNode('$self.vals'),
        op('add', pathNode('$self'), pathNode('$parent.n')),
      ),
      lit(0),
    ),
  );
});

test('text lambda errors: depth, arity, reserved names and non-first-class positions', () => {
  parseError(
    'array.map(data.groups, g => array.map(g.vals, v => array.map(v, w => w)))',
    'EXPR_TEXT_LAMBDA_DEPTH',
  );
  parseError(
    'array.map(data.groups, g => array.filter(g.vals, v => array.map(g.xs, w => w)))',
    'EXPR_TEXT_LAMBDA_DEPTH',
  );

  parseError('x => x + 1', 'EXPR_TEXT_SYNTAX');
  parseError('array.map(data.xs, x => y => x + y)', 'EXPR_TEXT_SYNTAX');
  parseError('array.map(x => x, data.xs)', 'EXPR_TEXT_SYNTAX');
  parseError('foo(data.xs, x => x)', 'EXPR_TEXT_SYNTAX');
  parseError('array.length(x => x)', 'EXPR_TEXT_SYNTAX');
  parseError('array.map(data.xs, values.fn, x => x)', 'EXPR_TEXT_SYNTAX');
  parseError('(x => x) + 1', 'EXPR_TEXT_SYNTAX');
  parseError('values.a ? (x => x) : values.b', 'EXPR_TEXT_SYNTAX');
  parseError('values.a ? values.b : x => x', 'EXPR_TEXT_SYNTAX');
  parseError('array.map(data.xs, (x, x) => x)', 'EXPR_TEXT_SYNTAX');
  parseError('array.map(data.xs, (true) => 1)', 'EXPR_TEXT_SYNTAX');
  parseError('array.map(data.xs, (null) => 1)', 'EXPR_TEXT_SYNTAX');
  parseError('array.map(data.xs, (new) => 1)', 'EXPR_TEXT_SYNTAX');
  parseError('array.map(data.xs, (typeof) => 1)', 'EXPR_TEXT_SYNTAX');
  for (const reserved of ['event', 'value', 'result', 'route']) {
    parseError(`array.map(data.xs, (${reserved}) => 1)`, 'EXPR_TEXT_SYNTAX');
  }
  for (const allowed of ['fn', 'acc', 'other']) {
    assert.deepEqual(
      parse(`array.map(data.xs, (${allowed}) => 1)`),
      call('array.map', pathNode('data.xs'), lit(1)),
    );
  }

  parseError('array.map(data.xs, () => 1)', 'EXPR_CALL_ARG_TYPE');
  parseError('array.map(data.xs, (x, i, j) => x)', 'EXPR_CALL_ARG_TYPE');
  parseError('array.reduce(data.xs, x => x, 0)', 'EXPR_CALL_ARG_TYPE');
  parseError('array.reduce(data.xs, (a, x, z) => x, 0)', 'EXPR_CALL_ARG_TYPE');
  parseError('array.sort(data.xs, x => x)', 'EXPR_CALL_ARG_TYPE');
  parseError('array.sort(data.xs, (a, b, c) => a)', 'EXPR_CALL_ARG_TYPE');
  parseError('array.filter(data.xs, (x, i, j) => true)', 'EXPR_CALL_ARG_TYPE');

  parseError('array.map(data.xs, (x, i) => array.map(x.vals, v => v + i))', 'EXPR_PATH_MALFORMED');
  parseError('array.map(data.xs, x => missingVar)', 'EXPR_PATH_MALFORMED');
  parseError('array.map(data.xs, x => $index)', 'EXPR_PATH_MALFORMED');
});

test('text lambdas evaluate with nested $parent, indexes and empty arrays', () => {
  const scope = {
    values: { multiplier: 5 },
    data: {
      nums: [1, 2, 3],
      empty: [],
      groups: [
        { factor: 2, min: 2, vals: [1, 2, 3] },
        { factor: 3, min: 1, vals: [1, 4] },
      ],
      items: [3, 1, 2],
    },
  };
  assert.deepEqual(
    evaluateText('array.map(data.groups, g => array.map(g.vals, v => v * g.factor))', scope),
    [[2, 4, 6], [3, 12]],
  );
  assert.deepEqual(
    evaluateText('array.map(data.groups, g => array.filter(g.vals, v => v >= g.min))', scope),
    [[2, 3], [1, 4]],
  );
  assert.deepEqual(evaluateText('array.map(data.nums, (x, i) => x + i)', scope), [1, 3, 5]);
  assert.deepEqual(evaluateText('array.map(data.nums, x => x)', scope), [1, 2, 3]);
  assert.deepEqual(evaluateText('array.map(data.nums, x => values.multiplier)', scope), [5, 5, 5]);
  assert.deepEqual(
    evaluateText('array.map(data.nums, (x => x * 2))', scope),
    [2, 4, 6],
  );
  assert.equal(evaluateText('array.reduce(data.nums, (acc, x) => acc + x, 10)', scope), 16);
  assert.deepEqual(evaluateText('array.sort(data.items, (other, b) => other - b)', scope), [1, 2, 3]);
  assert.deepEqual(evaluateText('array.sort(data.items, (a, b) => a - b)', scope), [1, 2, 3]);
  assert.deepEqual(evaluateText('array.sort(data.items, (a, b) => b - a)', scope), [3, 2, 1]);
  assert.deepEqual(evaluateText('array.filter(data.nums, (x, i) => i > 0)', scope), [2, 3]);
  assert.equal(evaluateText('array.find(data.nums, (x, i) => i == 2)', scope), 3);
  assert.deepEqual(evaluateText('array.map(data.empty, x => x + 1)', scope), []);
  assert.equal(evaluateText('array.reduce(data.empty, (a, x) => a + x, 7)', scope), 7);
  assert.deepEqual(evaluateText('array.map(data.nums, x => array.length(args.array))', scope), [3, 3, 3]);
  assert.deepEqual(evaluateText('array.map(data.nums, x => args.index)', scope), [0, 1, 2]);
});

test('text inline lambda bodies containing args paths evaluate per element', () => {
  const scope = {
    data: { nums: [1, 2, 3], empty: [], items: [3, 1, 2] },
    args: { k: 10, rec: { a: 1 } },
  };
  assert.deepEqual(evaluateText('array.map(data.nums, x => args.k)', scope), [10, 10, 10]);
  assert.deepEqual(evaluateText('array.map(data.nums, x => args.rec)', scope), [
    { a: 1 },
    { a: 1 },
    { a: 1 },
  ]);
  assert.deepEqual(evaluateText('array.map(data.empty, x => args.nope)', scope), []);
  assertExprError(
    () => evaluateText('array.map(data.nums, x => args.nope)', scope),
    'EXPR_PATH_MISSING',
  );
  assert.deepEqual(evaluateText('array.map(data.nums, x => args.index)', scope), [0, 1, 2]);
  assert.deepEqual(evaluateText('array.map(data.nums, x => args.array)', scope), [
    [1, 2, 3],
    [1, 2, 3],
    [1, 2, 3],
  ]);
  assert.deepEqual(evaluateText('array.map(data.empty, x => args.acc)', scope), []);
  assertExprError(() => evaluateText('array.map(data.nums, x => args.acc)', scope), 'EXPR_PATH_MISSING');
  assert.deepEqual(evaluateText('array.map(data.empty, x => args.other)', scope), []);
  assertExprError(() => evaluateText('array.map(data.nums, x => args.other)', scope), 'EXPR_PATH_MISSING');
  assert.deepEqual(evaluateText('array.sort(data.items, (other, b) => b - other)', scope), [3, 2, 1]);

  assertExprError(
    () =>
      evaluateText('array.map(data.nums, x => args.fn)', {
        data: { nums: [1, 2, 3] },
        args: { fn: 5 },
      }),
    'EXPR_CALL_ARG_TYPE',
  );
  assert.deepEqual(
    evaluateText('array.map(data.nums, x => args.fn)', {
      data: { nums: [1, 2, 3] },
      args: { fn: pathNode('$self') },
    }),
    [1, 2, 3],
  );
});

test('text security surface and lexical constraints', () => {
  assertExprError(() => parseExpressionText(42), 'EXPR_TEXT_SYNTAX');
  assert.deepEqual(parse('process.exit()'), call('process.exit'));
  assert.equal(validateExpression(parse('process.exit()')).valid, false);
  assert.equal(validateExpression(parse('fetch("x")')).valid, false);
  assert.deepEqual(parse('constructor()'), call('constructor'));
  assert.equal(validateExpression(parse('constructor()')).valid, false);
  parseError('window.location', 'EXPR_PATH_MALFORMED');
  parseError('values.a = values.b', 'EXPR_TEXT_SYNTAX');
  parseError('values.fn?.(1)', 'EXPR_TEXT_SYNTAX');
  parseError('values.a[`x`]', 'EXPR_TEXT_SYNTAX');
  parseError('new values.Thing()', 'EXPR_TEXT_SYNTAX');
  parseError('import("x")', 'EXPR_TEXT_SYNTAX');
  parseError('export default 1', 'EXPR_TEXT_SYNTAX');
});

test('expression text limits: length, AST depth and parser nesting', () => {
  const base = 'values.a';
  const padded = ' '.repeat(4096 - base.length) + base;
  assert.equal(padded.length, 4096);
  assert.deepEqual(parse(padded), pathNode(base));

  const tooLong = ' '.repeat(4097 - base.length) + base;
  parseError(tooLong, 'EXPR_TEXT_TOO_LONG');
  parseError('values.a'.repeat(1000), 'EXPR_TEXT_TOO_LONG');
  parseError(' '.repeat(4097), 'EXPR_TEXT_TOO_LONG');

  assert.throws(() => parseExpressionText('values.a', { maxLength: 5 }), (error) => {
    assert.equal(error?.code, 'EXPR_TEXT_TOO_LONG');
    return true;
  });
  assert.deepEqual(parseExpressionText('values.a', { maxLength: 8 }), pathNode('values.a'));

  const depth64 = parse(`${'!'.repeat(64)}values.a`);
  assert.equal(validateExpression(depth64).valid, true);
  parseError(`${'!'.repeat(65)}values.a`, 'EXPR_TEXT_TOO_LONG');

  assert.deepEqual(parse(`${'('.repeat(256)}values.a${')'.repeat(256)}`), pathNode('values.a'));
  parseError(`${'('.repeat(257)}values.a${')'.repeat(257)}`, 'EXPR_TEXT_TOO_LONG');
  parseError(`${'('.repeat(300)}values.a${')'.repeat(300)}`, 'EXPR_TEXT_TOO_LONG');
  parseError(`${'('.repeat(300)}values.a`, 'EXPR_TEXT_TOO_LONG');
  assert.deepEqual(parse(`${'('.repeat(100)}values.a${')'.repeat(100)}`), pathNode('values.a'));

  const emojiBody = '😀'.repeat(2047);
  const emojiExpr = `"${emojiBody}"`;
  assert.equal(emojiExpr.length, 4096);
  assert.equal([...emojiExpr].length, 2049);
  assert.deepEqual(parse(emojiExpr), lit(emojiBody));
  assert.throws(() => parseExpressionText(emojiExpr, { maxLength: 4095 }), (error) => {
    assert.equal(error?.code, 'EXPR_TEXT_TOO_LONG');
    return true;
  });
  const emojiTooLong = `"${emojiBody}a"`;
  assert.equal(emojiTooLong.length, 4097);
  assert.equal([...emojiTooLong].length, 2050);
  parseError(emojiTooLong, 'EXPR_TEXT_TOO_LONG');
});

test('text canonicalization is deterministic with canonical field order', () => {
  const sample = 'data.customer?.address.zip ?? (1 + 2 * 3)';
  const first = parse(sample);
  const second = parse(sample);
  assert.deepEqual(first, second);

  assert.deepEqual(Object.keys(parse('1')), ['kind', 'value']);
  assert.deepEqual(Object.keys(parse('values.x')), ['kind', 'path']);
  assert.deepEqual(Object.keys(parse('data.a?.b')), ['kind', 'path', 'optional']);
  assert.deepEqual(Object.keys(parse('values.a + 1')), ['kind', 'op', 'args']);
  assert.deepEqual(Object.keys(parse('array.length(data.xs)')), ['kind', 'fn', 'args']);
  assert.deepEqual(Object.keys(parse('values.a ? 1 : 2')), ['kind', 'test', 'then', 'else']);
  assert.deepEqual(Object.keys(parse('array.map(data.xs, x => x)').args[1]), ['kind', 'path']);
  assert.equal(validateExpression(parse(sample)).valid, true);
  assert.equal(validateExpression(parse(sample)).errors.length, 0);

  parseError('array.map(data.xs, x => x).length', 'EXPR_TEXT_SYNTAX');
  parseError('array.map(data.xs, x => x)(1)', 'EXPR_TEXT_SYNTAX');
});

test('text neg and mod operators evaluate with operator error codes', () => {
  assert.equal(evaluateText('-(values.a)', { values: { a: 5 } }), -5);
  assert.equal(evaluateText('mod(5, 2)'), 1);
  assert.equal(evaluateText('neg(3)'), -3);
  assert.equal(evaluateText('values.a % 2', { values: { a: 5 } }), 1);
  assert.equal(evaluateText('values.a % -2', { values: { a: 5 } }), 1);
  assert.equal(evaluateText('values.a % 2', { values: { a: -5 } }), -1);
  assertExprError(() => evaluateText('values.a % 0', { values: { a: 5 } }), 'EXPR_OP_DIV_ZERO');
  assertExprError(() => evaluateText('values.a % values.b', { values: { a: 5, b: 0 } }), 'EXPR_OP_DIV_ZERO');
  assertExprError(() => evaluateText('values.a % values.b', { values: { a: 5, b: 'x' } }), 'EXPR_OP_TYPE');
  assertExprError(() => evaluateText('-(values.a)', { values: { a: 'x' } }), 'EXPR_OP_TYPE');
  assert.equal(validateExpression(op('mod', pathNode('values.a'), lit(2))).valid, true);
  assert.equal(validateExpression(op('neg', pathNode('values.a'))).valid, true);
});
