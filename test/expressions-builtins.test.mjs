import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_FUNCTIONS,
  BUILTIN_FUNCTION_NAMES,
  evaluateExpression,
  getBuiltinFunction,
  getBuiltinImplementation,
  isBuiltinFunction,
} from '../src/expressions/index.ts';
import { assertExprError, call, lit, op, pathNode } from './helpers/expr.mjs';

const FIXED_NOW = '2026-01-02T03:04:05.006Z';
const host = { now: () => new Date(FIXED_NOW), locale: 'en' };
const callWith = (fn, ...args) => call(fn, ...args);
const evalCall = (fn, ...args) => evaluateExpression(callWith(fn, ...args));
const evalCallScope = (fn, scope, ...args) => evaluateExpression(callWith(fn, ...args), scope);

test('builtin manifest is the canonical 77-name registry and every name has an implementation', () => {
  assert.equal(BUILTIN_FUNCTIONS.length, 77);
  assert.equal(BUILTIN_FUNCTION_NAMES.size, 77);
  const namespaces = new Set([
    'math',
    'string',
    'array',
    'date',
    'format',
    'validate',
    'types',
    'i18n',
    'object',
  ]);
  const seen = new Set();
  for (const spec of BUILTIN_FUNCTIONS) {
    assert.equal(seen.has(spec.name), false, `duplicate ${spec.name}`);
    seen.add(spec.name);
    assert.ok(namespaces.has(spec.namespace), spec.name);
    assert.ok(spec.name.startsWith(`${spec.namespace}.`), spec.name);
    assert.equal(spec.platforms.length, 4, spec.name);
    assert.equal(isBuiltinFunction(spec.name), true);
    assert.equal(getBuiltinFunction(spec.name)?.name, spec.name);
    assert.equal(typeof getBuiltinImplementation(spec.name), 'function', spec.name);
    if (spec.name === 'date.now') {
      assert.equal(spec.deterministic, false);
      assert.equal(spec.timezone, 'utc');
    } else {
      assert.equal(spec.deterministic, true, spec.name);
    }
  }
  assert.equal(getBuiltinFunction('math.nope'), undefined);
  assert.equal(isBuiltinFunction('math.nope'), false);
  assert.equal(getBuiltinImplementation('math.nope'), undefined);
});

test('math builtins compute finite results and reject bad operands', () => {
  assert.equal(evalCall('math.abs', lit(-3)), 3);
  assert.equal(evalCall('math.ceil', lit(1.2)), 2);
  assert.equal(evalCall('math.floor', lit(1.8)), 1);
  assert.equal(evalCall('math.round', lit(2.5)), 3);
  assert.equal(evalCall('math.pow', lit(2), lit(3)), 8);
  assert.equal(evalCall('math.sqrt', lit(9)), 3);
  assert.equal(evalCall('math.mod', lit(7), lit(3)), 1);
  assert.equal(evalCall('math.clamp', lit(5), lit(0), lit(3)), 3);
  assert.equal(evalCall('math.clamp', lit(-1), lit(0), lit(3)), 0);
  assert.equal(evalCall('math.sign', lit(-5)), -1);
  assert.equal(evalCall('math.sign', lit(0)), 0);
  assert.equal(evalCall('math.sign', lit(2)), 1);
  assert.equal(evalCallScope('math.min', { data: { nums: [3, 1, 2] } }, pathNode('data.nums')), 1);
  assert.equal(evalCall('math.max', lit(3), lit(9)), 9);

  assertExprError(() => evalCall('math.mod', lit(7), lit(0)), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('math.clamp', lit(1), lit(5), lit(0)), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('math.sqrt', lit(-1)), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('math.abs', lit('x')), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('math.abs', lit(1), lit(2)), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCallScope('math.min', {}, call('array.from')), 'EXPR_CALL_ARG_TYPE');
});

test('string builtins operate without implicit coercion', () => {
  assert.equal(evalCall('string.concat', lit('a'), lit('b'), lit('c')), 'abc');
  assert.equal(evalCall('string.upper', lit('Abc')), 'ABC');
  assert.equal(evalCall('string.lower', lit('AbC')), 'abc');
  assert.equal(evalCall('string.trim', lit('  hi  ')), 'hi');
  assert.deepEqual(evalCall('string.split', lit('a,b,c'), lit(',')), ['a', 'b', 'c']);
  assert.deepEqual(evalCall('string.split', lit('abc'), lit('')), ['a', 'b', 'c']);
  assert.equal(evalCall('string.contains', lit('hello'), lit('ell')), true);
  assert.equal(evalCall('string.startsWith', lit('hello'), lit('he')), true);
  assert.equal(evalCall('string.endsWith', lit('hello'), lit('lo')), true);
  assert.equal(evalCall('string.substring', lit('hello'), lit(1), lit(3)), 'el');
  assert.equal(evalCall('string.substring', lit('hello'), lit(2)), 'llo');
  assert.equal(evalCall('string.replace', lit('aaa'), lit('a'), lit('b')), 'baa');
  assert.equal(evalCall('string.padLeft', lit('7'), lit(3), lit('0')), '007');
  assert.equal(evalCall('string.padLeft', lit('7'), lit(3)), '  7');
  assert.equal(evalCall('string.padRight', lit('7'), lit(3), lit('0')), '700');
  assert.equal(evalCall('string.slugify', lit('Hello World!')), 'hello-world');
  assert.equal(evalCall('string.slugify', lit('Crème Brûlée')), 'creme-brulee');
  assert.equal(evalCall('string.length', lit('héllo')), 5);

  assertExprError(() => evalCall('string.upper', lit(1)), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('string.split', lit('a'), lit(1)), 'EXPR_CALL_ARG_TYPE');
});

test('array builtins aggregate, slice, compact and check membership', () => {
  const scope = { data: { nums: [1, 2, 3], mixed: [0, 1, false, 2, '', null, 3] } };
  assert.deepEqual(evalCall('array.from', lit(1), lit('a')), [1, 'a']);
  assert.deepEqual(evalCall('array.from'), []);
  assert.equal(evalCallScope('array.sum', scope, pathNode('data.nums')), 6);
  assert.deepEqual(evalCallScope('array.sum', { data: { nums: [] } }, pathNode('data.nums')), 0);
  assert.equal(evalCallScope('array.count', scope, pathNode('data.nums')), 3);
  assert.equal(evalCallScope('array.length', scope, pathNode('data.nums')), 3);
  assert.equal(evalCallScope('array.min', scope, pathNode('data.nums')), 1);
  assert.equal(evalCallScope('array.max', scope, pathNode('data.nums')), 3);
  assert.equal(evalCallScope('array.avg', scope, pathNode('data.nums')), 2);
  assert.equal(evalCallScope('array.includes', scope, pathNode('data.nums'), lit(2)), true);
  assert.equal(evalCallScope('array.includes', scope, pathNode('data.nums'), lit(4)), false);
  assert.deepEqual(evalCallScope('array.slice', scope, pathNode('data.nums'), lit(1), lit(3)), [2, 3]);
  assert.deepEqual(evalCallScope('array.slice', scope, pathNode('data.nums'), lit(1)), [2, 3]);
  assert.deepEqual(evalCallScope('array.compact', scope, pathNode('data.mixed')), [1, 2, 3]);

  assertExprError(() => evalCallScope('array.min', { data: { nums: [] } }, pathNode('data.nums')), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('array.avg', lit('nope')), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('array.sum', lit(1)), 'EXPR_CALL_ARG_TYPE');
});

test('array higher-order builtins accept AST lambdas via values', () => {
  const scope = (overrides = {}) => ({
    data: { nums: [1, 2, 3, 4] },
    args: { fn: pathNode('$self') },
    ...overrides,
  });
  assert.deepEqual(
    evalCallScope('array.map', scope({ args: { fn: op('mul', pathNode('$self'), lit(2)) } }), pathNode('data.nums'), pathNode('args.fn')),
    [2, 4, 6, 8],
  );
  assert.deepEqual(
    evalCallScope(
      'array.filter',
      scope({ args: { fn: op('eq', call('math.mod', pathNode('$self'), lit(2)), lit(0)) } }),
      pathNode('data.nums'),
      pathNode('args.fn'),
    ),
    [2, 4],
  );
  assert.equal(
    evalCallScope('array.find', scope({ args: { fn: op('gt', pathNode('$self'), lit(2)) } }), pathNode('data.nums'), pathNode('args.fn')),
    3,
  );
  assert.equal(
    evalCallScope('array.find', scope({ args: { fn: op('gt', pathNode('$self'), lit(9)) } }), pathNode('data.nums'), pathNode('args.fn')),
    null,
  );
  assert.equal(
    evalCallScope(
      'array.reduce',
      scope({ args: { fn: op('add', pathNode('args.acc'), pathNode('$self')) } }),
      pathNode('data.nums'),
      pathNode('args.fn'),
      lit(10),
    ),
    20,
  );
  assert.deepEqual(evalCallScope('array.sort', scope(), pathNode('data.nums')), [1, 2, 3, 4]);
  assert.deepEqual(
    evalCallScope('array.sort', scope({ args: { fn: op('sub', pathNode('args.other'), pathNode('$self')) } }), pathNode('data.nums'), pathNode('args.fn')),
    [4, 3, 2, 1],
  );
});

test('date builtins are explicit about timezone and injected clock', () => {
  assert.equal(evaluateExpression(call('date.now'), {}, host), FIXED_NOW);
  assert.equal(evalCall('date.parse', lit('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.equal(evalCall('date.parse', lit('2026-01-02T10:04:05+07:00')), '2026-01-02T03:04:05.000Z');
  assert.equal(evalCall('date.parse', lit('2026-01-02 03:04'), lit('UTC')), '2026-01-02T03:04:00.000Z');
  assert.equal(
    evalCall('date.parse', lit('2026-01-02T03:04:05'), lit('Asia/Jakarta')),
    '2026-01-01T20:04:05.000Z',
  );
  assert.equal(
    evaluateExpression(call('date.format', lit('2026-01-02T03:04:05Z'), lit('yyyy-MM-dd HH:mm:ss'), lit('UTC'), lit('en')), {}, host),
    '2026-01-02 03:04:05',
  );
  assert.equal(
    evaluateExpression(call('date.format', lit('2026-01-02T03:04:05Z'), lit('EEE, MMM d yyyy'), lit('UTC')), {}, host),
    'Fri, Jan 2 2026',
  );
  assert.equal(evalCall('date.addDuration', lit('2026-01-31T00:00:00Z'), lit('P1M')), '2026-02-28T00:00:00.000Z');
  assert.equal(evalCall('date.addDuration', lit('2026-01-01T00:00:00Z'), lit('P1DT2H')), '2026-01-02T02:00:00.000Z');
  assert.equal(evalCall('date.diff', lit('2026-01-03T00:00:00Z'), lit('2026-01-01T00:00:00Z'), lit('days')), 2);
  assert.equal(evalCall('date.diff', lit('2026-03-15T00:00:00Z'), lit('2026-01-10T00:00:00Z'), lit('months')), 2);
  assert.equal(evalCall('date.startOfDay', lit('2026-01-02T15:30:00Z'), lit('UTC')), '2026-01-02T00:00:00.000Z');
  assert.equal(evalCall('date.endOfDay', lit('2026-01-02T15:30:00Z'), lit('UTC')), '2026-01-02T23:59:59.999Z');
  assert.equal(evalCall('date.startOfMonth', lit('2026-01-02T15:30:00Z'), lit('UTC')), '2026-01-01T00:00:00.000Z');
  assert.equal(evalCall('date.endOfMonth', lit('2026-01-02T15:30:00Z'), lit('UTC')), '2026-01-31T23:59:59.999Z');
  assert.equal(evalCall('date.isWeekend', lit('2026-01-03T12:00:00Z'), lit('UTC')), true);
  assert.equal(evalCall('date.isWeekend', lit('2026-01-02T12:00:00Z'), lit('UTC')), false);
  assert.equal(evalCall('date.isBefore', lit('2026-01-01T00:00:00Z'), lit('2026-01-02T00:00:00Z')), true);
  assert.equal(evalCall('date.isAfter', lit('2026-01-02T00:00:00Z'), lit('2026-01-01T00:00:00Z')), true);
  assert.equal(evalCall('date.daysInMonth', lit(2024), lit('2')), 29);
  assert.equal(evalCall('date.daysInMonth', lit(2026), lit(2)), 28);
  assert.equal(evalCall('date.isLeapYear', lit(2000)), true);
  assert.equal(evalCall('date.isLeapYear', lit(1900)), false);
  assert.equal(evalCall('date.isLeapYear', lit(2024)), true);
  assert.equal(evalCall('date.toISO', lit('2026-01-02T10:04:05+07:00')), '2026-01-02T03:04:05.000Z');
  assert.equal(evalCall('date.fromISO', lit('2026-01-02')), '2026-01-02T00:00:00.000Z');
  assert.equal(evalCall('date.toUnix', lit('1970-01-01T00:00:01Z')), 1);
  assert.equal(evalCall('date.fromUnix', lit(1)), '1970-01-01T00:00:01.000Z');

  assertExprError(() => evalCall('date.parse', lit('not-a-date')), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('date.parse', lit('2026-02-30')), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('date.parse', lit('2026-01-02'), lit('Mars/Olympus')), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('date.addDuration', lit('2026-01-01T00:00:00Z'), lit('nope')), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('date.diff', lit('2026-01-01T00:00:00Z'), lit('2026-01-02T00:00:00Z'), lit('lightyears')), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('date.daysInMonth', lit(2026), lit(13)), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('date.isLeapYear', lit(2026.5)), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evaluateExpression(call('date.now'), {}), 'EXPR_CALL_ARG_TYPE');
});

test('date/format year tokens are 4-digit zero-padded (pinned drift from the legacy parent formatter)', () => {
  const yearOne = '0001-01-02T00:00:00Z';
  assert.equal(
    evaluateExpression(call('date.format', lit(yearOne), lit('yyyy-MM-dd'), lit('UTC'), lit('en')), {}, host),
    '0001-01-02',
  );
  assert.equal(
    evaluateExpression(call('date.format', lit(yearOne), lit('yy-MM-dd'), lit('UTC'), lit('en')), {}, host),
    '01-01-02',
  );
  assert.equal(
    evaluateExpression(call('date.format', lit(yearOne), lit('y-MM-dd'), lit('UTC'), lit('en')), {}, host),
    'y-01-02',
  );
  assert.equal(
    evaluateExpression(call('format.date', lit(yearOne), lit('yyyy/MM/dd'), lit('UTC'), lit('en')), {}, host),
    '0001/01/02',
  );
  assert.equal(evalCall('date.format', lit('2026-01-02T03:04:05Z'), lit('yy'), lit('UTC')), '26');
});

test('date/format year 0000 is not shifted by the Intl era-less year', () => {
  const yearZero = '0000-01-02T00:00:00Z';
  assert.equal(evalCall('date.parse', lit(yearZero)), '0000-01-02T00:00:00.000Z');
  assert.equal(evalCall('date.toISO', lit(yearZero), lit('UTC')), '0000-01-02T00:00:00.000Z');
  assert.equal(
    evaluateExpression(call('date.format', lit(yearZero), lit('yyyy-MM-dd'), lit('UTC'), lit('en')), {}, host),
    '0000-01-02',
  );
  assert.equal(
    evaluateExpression(call('date.format', lit(yearZero), lit('yy-MM-dd'), lit('UTC'), lit('en')), {}, host),
    '00-01-02',
  );
  assert.equal(
    evaluateExpression(call('format.date', lit(yearZero), lit('yyyy/MM/dd yy'), lit('UTC'), lit('en')), {}, host),
    '0000/01/02 00',
  );
  assert.equal(
    evaluateExpression(call('date.format', lit(yearZero), lit('EEEE, MMMM d yyyy'), lit('UTC'), lit('en')), {}, host),
    'Sunday, January 2 0000',
  );
});

test('date/format year regressions 0001/0099/0999/1000/2026 and offset year boundaries', () => {
  for (const [iso, expected] of [
    ['0001-01-02T00:00:00Z', '0001-01-02 01'],
    ['0099-01-02T00:00:00Z', '0099-01-02 99'],
    ['0999-01-02T00:00:00Z', '0999-01-02 99'],
    ['1000-01-02T00:00:00Z', '1000-01-02 00'],
    ['2026-01-02T03:04:05Z', '2026-01-02 26'],
  ]) {
    assert.equal(
      evaluateExpression(call('date.format', lit(iso), lit('yyyy-MM-dd yy'), lit('UTC'), lit('en')), {}, host),
      expected,
      iso,
    );
  }
  const negative = '0000-01-01T00:30:00+02:00';
  assert.equal(evalCall('date.toISO', lit(negative), lit('UTC')), '-000001-12-31T22:30:00.000Z');
  assert.equal(
    evaluateExpression(call('date.format', lit(negative), lit('yyyy-MM-dd HH:mm yy'), lit('UTC'), lit('en')), {}, host),
    '-000001-12-31 22:30 01',
  );
  const expanded = '9999-12-31T23:30:00-02:00';
  assert.equal(evalCall('date.toISO', lit(expanded), lit('UTC')), '+010000-01-01T01:30:00.000Z');
  assert.equal(
    evaluateExpression(call('date.format', lit(expanded), lit('yyyy-MM-dd HH:mm yy'), lit('UTC'), lit('en')), {}, host),
    '+010000-01-01 01:30 00',
  );
});

test('format builtins are locale-explicit or host-locale defaulted', () => {
  assert.equal(evalCall('format.number', lit(1234.56), lit(2)), '1,234.56');
  assert.equal(evalCall('format.number', lit(1234.56), lit(2), lit('de-DE')), '1.234,56');
  assert.equal(evalCall('format.number', lit(1234.56), lit('de-DE')), '1.234,56');
  assert.equal(evalCall('format.percent', lit(0.875), lit('en-US')), '87.5%');
  assert.equal(evalCall('format.bytes', lit(0)), '0 B');
  assert.equal(evalCall('format.bytes', lit(1024)), '1 KB');
  assert.equal(evalCall('format.bytes', lit(1536)), '1.5 KB');
  assert.equal(evalCall('format.bytes', lit(1048576)), '1 MB');
  assert.equal(evalCall('format.bytes', lit(-2048)), '-2 KB');
  assert.equal(
    evaluateExpression(call('format.date', lit('2026-01-02T03:04:05Z'), lit('yyyy/MM/dd'), lit('UTC'), lit('en')), {}, host),
    '2026/01/02',
  );
  assert.equal(
    evaluateExpression(call('format.date', lit('2026-01-02T03:04:05Z'), lit('yyyy/MM/dd'), lit('UTC')), {}, host),
    '2026/01/02',
  );
  assertExprError(() => evalCall('format.number', lit(1), lit(2), lit('bad_locale!!')), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('format.number', lit(1), lit('nope')), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('format.bytes', lit('x')), 'EXPR_CALL_ARG_TYPE');
});

test('validate builtins accept and reject canonical formats', () => {
  assert.equal(evalCall('validate.isEmail', lit('a@b.co')), true);
  assert.equal(evalCall('validate.isEmail', lit('bad')), false);
  assert.equal(evalCall('validate.isURL', lit('https://example.com/x')), true);
  assert.equal(evalCall('validate.isURL', lit('not a url')), false);
  assert.equal(evalCall('validate.isUUID', lit('123e4567-e89b-12d3-a456-426614174000')), true);
  assert.equal(evalCall('validate.isUUID', lit('nope')), false);
  assert.equal(evalCall('validate.isIP', lit('192.168.0.1')), true);
  assert.equal(evalCall('validate.isIP', lit('::1')), true);
  assert.equal(evalCall('validate.isIP', lit('256.1.1.1')), false);
  assert.equal(evalCall('validate.isNumeric', lit('-12.5')), true);
  assert.equal(evalCall('validate.isNumeric', lit('1e3')), false);
  assert.equal(evalCall('validate.isAlpha', lit('abc')), true);
  assert.equal(evalCall('validate.isAlpha', lit('abc1')), false);
  assert.equal(evalCall('validate.isAlphaNum', lit('abc1')), true);
  assert.equal(evalCall('validate.isHexColor', lit('#fff')), true);
  assert.equal(evalCall('validate.isHexColor', lit('#12345')), false);
  assertExprError(() => evalCall('validate.isEmail', lit(1)), 'EXPR_CALL_ARG_TYPE');
});
