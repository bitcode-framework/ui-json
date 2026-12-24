import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PORTABLE_EXPRESSION_SCHEMA_VERSION,
  evaluateExpression,
  isLegacyEnvelope,
  unwrapLegacyEnvelope,
  unwrapLegacyExpression,
  validateExpression,
} from '../src/expressions/index.ts';
import { assertExprError, lit } from './helpers/expr.mjs';

test('legacy PortableExpressionEnvelope detection requires schemaVersion and expr', () => {
  assert.equal(PORTABLE_EXPRESSION_SCHEMA_VERSION, 1);
  assert.equal(isLegacyEnvelope({ schemaVersion: 1, expr: lit(1) }), true);
  assert.equal(isLegacyEnvelope({ schemaVersion: 2, expr: lit(1) }), true);
  assert.equal(isLegacyEnvelope({ schemaVersion: 1 }), false);
  assert.equal(isLegacyEnvelope({ expr: lit(1) }), false);
  assert.equal(isLegacyEnvelope(lit(1)), false);
  assert.equal(isLegacyEnvelope(null), false);
  assert.equal(isLegacyEnvelope([]), false);
  assert.equal(isLegacyEnvelope('x'), false);
});

test('unwrapLegacyEnvelope unwraps only schemaVersion 1 and passes non-envelopes through', () => {
  const expr = lit(1);
  assert.equal(unwrapLegacyEnvelope({ schemaVersion: 1, expr }), expr);
  assert.equal(unwrapLegacyEnvelope(expr), expr);
  assert.equal(unwrapLegacyEnvelope(null), null);

  assertExprError(() => unwrapLegacyEnvelope({ schemaVersion: 2, expr }), 'EXPR_NODE_INVALID');
  assertExprError(() => unwrapLegacyEnvelope({ schemaVersion: '1', expr }), 'EXPR_NODE_INVALID');
  assertExprError(() => unwrapLegacyEnvelope({ schemaVersion: null, expr }), 'EXPR_NODE_INVALID');
});

test('unwrapLegacyExpression returns the validated whole expression node only', () => {
  const expr = { kind: 'op', op: 'add', args: [lit(1), lit(2)] };
  assert.deepEqual(unwrapLegacyExpression({ schemaVersion: 1, expr }), expr);
  assert.deepEqual(unwrapLegacyExpression(expr), expr);

  assertExprError(() => unwrapLegacyExpression({ schemaVersion: 1, expr: { kind: 'nope' } }), 'EXPR_NODE_INVALID');
  assertExprError(() => unwrapLegacyExpression({ schemaVersion: 1, expr: 12 }), 'EXPR_NODE_INVALID');
  assertExprError(() => unwrapLegacyExpression(42), 'EXPR_NODE_INVALID');
  assertExprError(() => unwrapLegacyExpression(null), 'EXPR_NODE_INVALID');
  assertExprError(() => unwrapLegacyExpression({ schemaVersion: 2, expr }), 'EXPR_NODE_INVALID');
  assertExprError(() => unwrapLegacyExpression({ schemaVersion: 1 }), 'EXPR_NODE_INVALID');
});

test('v1 validation and evaluation reject legacy envelopes outright', () => {
  const envelope = { schemaVersion: 1, expr: lit(1) };
  const result = validateExpression(envelope);
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, 'EXPR_NODE_INVALID');
  assertExprError(() => evaluateExpression(envelope), 'EXPR_NODE_INVALID');
});
