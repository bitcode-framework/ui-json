import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExpression, validateExpression } from '../src/expressions/index.ts';
import { assertExprError, call, iff, lit, op, pathNode } from './helpers/expr.mjs';

const firstError = (expr, options) => {
  const result = validateExpression(expr, options);
  assert.equal(result.valid, false, 'expected expression to be invalid');
  assert.ok(result.errors.length >= 1);
  return result.errors[0];
};

test('valid expressions produce no errors or warnings for all five kinds', () => {
  const exprs = [
    lit('text'),
    lit(1),
    lit(true),
    lit(null),
    pathNode('values.name'),
    op('add', lit(1), pathNode('data.qty')),
    call('math.abs', lit(-1)),
    iff(lit(true), lit(1), lit(2)),
  ];
  for (const expr of exprs) {
    const result = validateExpression(expr);
    assert.equal(result.valid, true, JSON.stringify(result.errors));
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, []);
  }
});

test('literal validation rejects non-primitive and non-finite values at literal.value', () => {
  for (const expr of [
    { kind: 'literal' },
    { kind: 'literal', value: { a: 1 } },
    { kind: 'literal', value: [1] },
    { kind: 'literal', value: Number.NaN },
    { kind: 'literal', value: Number.POSITIVE_INFINITY },
    { kind: 'literal', value: undefined },
  ]) {
    const error = firstError(expr);
    assert.equal(error.code, 'EXPR_LITERAL_INVALID');
    assert.equal(error.nodePath, 'literal.value');
  }
});

test('literal validation only accepts an own value property, not an inherited one', () => {
  const inherited = Object.create({ value: 1 });
  inherited.kind = 'literal';
  const error = firstError(inherited);
  assert.equal(error.code, 'EXPR_LITERAL_INVALID');
  assert.equal(error.nodePath, 'literal.value');
  assertExprError(() => evaluateExpression(inherited), 'EXPR_LITERAL_INVALID', {
    nodePath: 'literal.value',
  });
});

test('path validation reports EXPR_PATH_MALFORMED with the raw path', () => {
  const error = firstError({ kind: 'path', path: 'values..x' });
  assert.equal(error.code, 'EXPR_PATH_MALFORMED');
  assert.equal('nodePath' in error, false);
  assert.equal(error.path, 'values..x');

  const badRoot = firstError({ kind: 'path', path: 'window.location' });
  assert.equal(badRoot.code, 'EXPR_PATH_MALFORMED');
  assert.equal(badRoot.path, 'window.location');

  const nonString = firstError({ kind: 'path', path: 12 });
  assert.equal(nonString.code, 'EXPR_PATH_MALFORMED');
  assert.equal('nodePath' in nonString, false);
  assert.equal(nonString.path, '12');
});

test('op validation reports unknown op and arity at op, args field errors at op.args', () => {
  const unknown = firstError(op('xor', lit(true), lit(false)));
  assert.equal(unknown.code, 'EXPR_OP_ARITY');
  assert.equal(unknown.nodePath, 'op');

  const wrongArity = firstError(op('eq', lit(1)));
  assert.equal(wrongArity.code, 'EXPR_OP_ARITY');
  assert.equal(wrongArity.nodePath, 'op');

  const badArgs = firstError({ kind: 'op', op: 'eq', args: 'nope' });
  assert.equal(badArgs.code, 'EXPR_NODE_INVALID');
  assert.equal(badArgs.nodePath, 'op.args');
});

test('call validation covers fn syntax, denylist, unknown builtins, platform functions and args', () => {
  const cases = [
    [{ kind: 'call', args: [] }, 'EXPR_NODE_INVALID', 'call.fn'],
    [{ kind: 'call', fn: '', args: [] }, 'EXPR_NODE_INVALID', 'call.fn'],
    [{ kind: 'call', fn: 12, args: [] }, 'EXPR_NODE_INVALID', 'call.fn'],
    [{ kind: 'call', fn: '1bad', args: [] }, 'EXPR_NODE_INVALID', 'call.fn'],
    [{ kind: 'call', fn: 'math.abs()', args: [] }, 'EXPR_NODE_INVALID', 'call.fn'],
  ];
  for (const [expr, code, nodePath] of cases) {
    const error = firstError(expr);
    assert.equal(error.code, code, JSON.stringify(expr));
    assert.equal(error.nodePath, nodePath, JSON.stringify(expr));
  }

  for (const name of [
    'eval',
    'Function',
    'setTimeout',
    'setInterval',
    'setImmediate',
    'require',
    'process',
    'globalThis',
    'window',
    'document',
    'fetch',
    'constructor',
    'prototype',
    'reflect',
    'window.alert',
    'process.exit',
  ]) {
    const error = firstError(call(name, lit(1)));
    assert.equal(error.code, 'EXPR_CALL_UNKNOWN_FN', name);
    assert.equal(error.nodePath, 'call.fn', name);
  }
  const malformedProto = firstError(call('__proto__', lit(1)));
  assert.equal(malformedProto.code, 'EXPR_NODE_INVALID');
  assert.equal(malformedProto.nodePath, 'call.fn');

  const unknown = firstError(call('math.abz', lit(1)));
  assert.equal(unknown.code, 'EXPR_CALL_UNKNOWN_FN');
  assert.equal(unknown.nodePath, 'call.fn');
  assert.ok(Array.isArray(unknown.suggestions));
  assert.ok(unknown.suggestions.includes('math.abs'), JSON.stringify(unknown.suggestions));
  assert.ok(unknown.suggestions.length <= 3);

  const platform = firstError(call('host.special', lit(1)), {
    platformFunctions: ['host.special'],
  });
  assert.equal(platform.code, 'EXPR_CALL_FN_PLATFORM');
  assert.equal(platform.nodePath, 'call.fn');

  const badArgs = firstError({ kind: 'call', fn: 'math.abs', args: 4 });
  assert.equal(badArgs.code, 'EXPR_NODE_INVALID');
  assert.equal(badArgs.nodePath, 'call.args');

  assertExprError(
    () => evaluateExpression(call('host.special', lit(1)), {}, { platformFunctions: ['host.special'] }),
    'EXPR_CALL_FN_PLATFORM',
    { nodePath: 'call.fn' },
  );
  assertExprError(() => evaluateExpression(call('host.special', lit(1))), 'EXPR_CALL_UNKNOWN_FN', {
    nodePath: 'call.fn',
  });
});

test('if validation validates every branch and reports branch node paths', () => {
  const badTest = firstError(iff(pathNode('values..x'), lit(1), lit(2)));
  assert.equal(badTest.code, 'EXPR_PATH_MALFORMED');
  assert.equal(badTest.nodePath, 'if.test.path');

  const badThen = firstError(iff(lit(true), pathNode('values..x'), lit(2)));
  assert.equal(badThen.code, 'EXPR_PATH_MALFORMED');
  assert.equal(badThen.nodePath, 'if.then.path');

  const badElse = firstError(iff(lit(true), lit(1), pathNode('values..x')));
  assert.equal(badElse.code, 'EXPR_PATH_MALFORMED');
  assert.equal(badElse.nodePath, 'if.else.path');

  const missingElse = firstError({ kind: 'if', test: lit(true), then: lit(1) });
  assert.equal(missingElse.code, 'EXPR_NODE_INVALID');
  assert.equal(missingElse.nodePath, 'if.else');

  const nonObjectTest = firstError({ kind: 'if', test: 'yes', then: lit(1), else: lit(2) });
  assert.equal(nonObjectTest.code, 'EXPR_NODE_INVALID');
  assert.equal(nonObjectTest.nodePath, 'if.test');
});

test('unknown fields are rejected with field-level node paths on every node kind', () => {
  const samples = [
    [{ kind: 'literal', value: 1, extra: true }, 'literal.extra'],
    [{ kind: 'path', path: 'values.a', extra: true }, 'path.extra'],
    [{ kind: 'op', op: 'not', args: [lit(true)], extra: true }, 'op.extra'],
    [{ kind: 'call', fn: 'math.abs', args: [lit(1)], extra: true }, 'call.extra'],
    [{ kind: 'if', test: lit(true), then: lit(1), else: lit(2), extra: true }, 'if.extra'],
  ];
  for (const [expr, nodePath] of samples) {
    const error = firstError(expr);
    assert.equal(error.code, 'EXPR_NODE_INVALID');
    assert.equal(error.nodePath, nodePath);
  }
});

test('nested node errors carry canonical kind-suffixed node paths', () => {
  const nestedPath = firstError(op('add', lit(1), pathNode('values..x')));
  assert.equal(nestedPath.code, 'EXPR_PATH_MALFORMED');
  assert.equal(nestedPath.nodePath, 'op.args[1].path');

  const nestedLiteral = firstError(op('add', lit(1), { kind: 'literal', value: { x: 1 } }));
  assert.equal(nestedLiteral.code, 'EXPR_LITERAL_INVALID');
  assert.equal(nestedLiteral.nodePath, 'op.args[1].literal.value');

  const nestedCall = firstError(call('math.abs', pathNode('values..x')));
  assert.equal(nestedCall.code, 'EXPR_PATH_MALFORMED');
  assert.equal(nestedCall.nodePath, 'call.args[0].path');

  const nonObjectArg = firstError(op('not', 5));
  assert.equal(nonObjectArg.code, 'EXPR_NODE_INVALID');
  assert.equal(nonObjectArg.nodePath, 'op.args[0]');

  const runtimeCall = assertExprError(
    () => evaluateExpression(op('add', lit(1), call('math.abs', lit('x')))),
    'EXPR_CALL_ARG_TYPE',
    {},
  );
  assert.equal(runtimeCall.nodePath, 'op.args[1].call');
});

test('root node errors omit nodePath; multiple errors are all reported deterministically', () => {
  const notObject = firstError(42);
  assert.equal(notObject.code, 'EXPR_NODE_INVALID');
  assert.equal('nodePath' in notObject, false);

  const missingKind = firstError({ value: 1 });
  assert.equal(missingKind.code, 'EXPR_NODE_INVALID');
  assert.equal('nodePath' in missingKind, false);

  const unknownKind = firstError({ kind: 'unknown', junk: true });
  assert.equal(unknownKind.code, 'EXPR_NODE_INVALID');
  assert.equal('nodePath' in unknownKind, false);

  const multi = validateExpression(op('add', pathNode('values..bad'), { kind: 'literal', value: { x: 1 } }));
  assert.equal(multi.valid, false);
  assert.deepEqual(
    multi.errors.map((error) => [error.code, error.nodePath]),
    [
      ['EXPR_PATH_MALFORMED', 'op.args[0].path'],
      ['EXPR_LITERAL_INVALID', 'op.args[1].literal.value'],
    ],
  );
  assert.deepEqual(multi.warnings, []);
});

test('nesting depth boundary is 64 and deeper ASTs fail with EXPR_DEPTH_EXCEEDED', () => {
  let depth64 = lit(true);
  for (let i = 0; i < 64; i += 1) depth64 = op('not', depth64);
  assert.equal(validateExpression(depth64).valid, true);
  assert.equal(evaluateExpression(depth64), true);

  let depth65 = lit(true);
  for (let i = 0; i < 65; i += 1) depth65 = op('not', depth65);
  const result = validateExpression(depth65);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.code === 'EXPR_DEPTH_EXCEEDED'));
  assertExprError(() => evaluateExpression(depth65), 'EXPR_DEPTH_EXCEEDED');
});

test('cyclic ASTs fail validation and evaluation with EXPR_CYCLE', () => {
  const cyclic = { kind: 'op', op: 'not', args: [] };
  cyclic.args.push(cyclic);
  const result = validateExpression(cyclic);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.code === 'EXPR_CYCLE'));
  assertExprError(() => evaluateExpression(cyclic), 'EXPR_CYCLE');

  const indirect = { kind: 'op', op: 'and', args: [] };
  const child = { kind: 'op', op: 'or', args: [indirect] };
  indirect.args.push(lit(true), child);
  assert.ok(validateExpression(indirect).errors.some((error) => error.code === 'EXPR_CYCLE'));
});

test('legacy PortableExpressionEnvelope is not a v1 expression node', () => {
  const envelope = { schemaVersion: 1, expr: lit(1) };
  const result = validateExpression(envelope);
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, 'EXPR_NODE_INVALID');
  assertExprError(() => evaluateExpression(envelope), 'EXPR_NODE_INVALID');
});

test('validation never mutates the input AST and reports no warnings', () => {
  const expr = iff(
    op('and', lit(true), pathNode('values.flag')),
    call('string.upper', pathNode('values.name')),
    op('concat', lit('a'), lit('b')),
  );
  const before = JSON.stringify(expr);
  const result = validateExpression(expr);
  assert.equal(result.valid, true);
  assert.deepEqual(result.warnings, []);
  assert.equal(JSON.stringify(expr), before);
});
