import { isRecord, isExpressionNode } from './ast.ts';
import { exprError } from './errors.ts';
import type { Expression } from './types.ts';

export const PORTABLE_EXPRESSION_SCHEMA_VERSION = 1;

export function isLegacyEnvelope(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.hasOwn(value, 'schemaVersion') &&
    Object.hasOwn(value, 'expr')
  );
}

export function unwrapLegacyEnvelope(value: unknown): unknown {
  if (!isLegacyEnvelope(value) || !isRecord(value)) return value;
  if (value.schemaVersion !== PORTABLE_EXPRESSION_SCHEMA_VERSION) {
    throw exprError(
      'EXPR_NODE_INVALID',
      `Unsupported expression schemaVersion ${String(value.schemaVersion)} (expected ${String(PORTABLE_EXPRESSION_SCHEMA_VERSION)}).`,
    );
  }
  return value.expr;
}

export function unwrapLegacyExpression(value: unknown): Expression {
  const unwrapped = unwrapLegacyEnvelope(value);
  if (!isExpressionNode(unwrapped)) {
    throw exprError('EXPR_NODE_INVALID', 'Legacy expression payload is not an expression node.');
  }
  return unwrapped;
}
