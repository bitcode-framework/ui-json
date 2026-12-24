import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deserializeExpression,
  parseExpression,
  serializeExpression,
} from '../src/expressions/index.ts';
import { assertExprError, call, iff, lit, op, pathNode } from './helpers/expr.mjs';

test('serializeExpression emits canonical JSON with fixed field order', () => {
  assert.equal(serializeExpression(lit(1)), '{"kind":"literal","value":1}');
  assert.equal(serializeExpression(pathNode('values.name')), '{"kind":"path","path":"values.name"}');
  assert.equal(
    serializeExpression(op('add', lit(1), lit(2))),
    '{"kind":"op","op":"add","args":[{"kind":"literal","value":1},{"kind":"literal","value":2}]}',
  );
  assert.equal(
    serializeExpression(call('math.abs', lit(-1))),
    '{"kind":"call","fn":"math.abs","args":[{"kind":"literal","value":-1}]}',
  );
  assert.equal(
    serializeExpression(iff(lit(true), lit(1), lit(2))),
    '{"kind":"if","test":{"kind":"literal","value":true},"then":{"kind":"literal","value":1},"else":{"kind":"literal","value":2}}',
  );
});

test('serializeExpression rejects invalid expressions by throwing the first error', () => {
  assertExprError(() => serializeExpression(op('xor', lit(true), lit(false))), 'EXPR_OP_ARITY', {
    nodePath: 'op',
  });
  assertExprError(() => serializeExpression(pathNode('values..x')), 'EXPR_PATH_MALFORMED', {
    path: 'values..x',
  });
  assertExprError(() => serializeExpression({ kind: 'literal', value: { a: 1 } }), 'EXPR_LITERAL_INVALID');
  assertExprError(() => serializeExpression({ schemaVersion: 1, expr: lit(1) }), 'EXPR_NODE_INVALID');
});

test('parseExpression round-trips serialized expressions and validates them', () => {
  const expr = iff(
    op('and', lit(true), pathNode('values.flag')),
    call('string.upper', pathNode('values.name')),
    op('concat', lit('a'), lit('b')),
  );
  const text = serializeExpression(expr);
  assert.deepEqual(parseExpression(text), expr);
  assert.equal(serializeExpression(parseExpression(text)), text);

  assertExprError(() => parseExpression('{not json'), 'EXPR_NODE_INVALID');
  assertExprError(() => parseExpression('42'), 'EXPR_NODE_INVALID');
  assertExprError(() => parseExpression('{"kind":"literal"}'), 'EXPR_LITERAL_INVALID', {
    nodePath: 'literal.value',
  });
  assertExprError(
    () => parseExpression(JSON.stringify({ schemaVersion: 1, expr: lit(1) })),
    'EXPR_NODE_INVALID',
  );
  assertExprError(
    () =>
      parseExpression(JSON.stringify(call('host.special', lit(1))), {
        platformFunctions: ['host.special'],
      }),
    'EXPR_CALL_FN_PLATFORM',
    { nodePath: 'call.fn' },
  );
});

test('deserializeExpression validates objects and rejects unknown fields', () => {
  const expr = op('add', lit(1), lit(2));
  assert.deepEqual(deserializeExpression(expr), expr);
  assertExprError(
    () => deserializeExpression({ kind: 'literal', value: 1, extra: true }),
    'EXPR_NODE_INVALID',
    { nodePath: 'literal.extra' },
  );
  assertExprError(() => deserializeExpression('not-an-object'), 'EXPR_NODE_INVALID');
  assertExprError(
    () => deserializeExpression(call('host.special', lit(1)), { platformFunctions: ['host.special'] }),
    'EXPR_CALL_FN_PLATFORM',
    { nodePath: 'call.fn' },
  );
});
