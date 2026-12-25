import { isExpressionNode, isRecord } from './ast.ts';
import { exprError } from './errors.ts';
import { validateExpression } from './validate.ts';
import type { Expression, ValidateExpressionOptions } from './types.ts';

function canonicalize(value: unknown): unknown {
  if (!isRecord(value)) return value;
  switch (value.kind) {
    case 'literal':
      return { kind: 'literal', value: value.value };
    case 'path': {
      const out: Record<string, unknown> = { kind: 'path', path: value.path };
      if (Object.hasOwn(value, 'optional')) out.optional = value.optional;
      return out;
    }
    case 'op':
      return {
        kind: 'op',
        op: value.op,
        args: Array.isArray(value.args) ? value.args.map((arg) => canonicalize(arg)) : value.args,
      };
    case 'call':
      return {
        kind: 'call',
        fn: value.fn,
        args: Array.isArray(value.args) ? value.args.map((arg) => canonicalize(arg)) : value.args,
      };
    case 'if':
      return {
        kind: 'if',
        test: canonicalize(value.test),
        then: canonicalize(value.then),
        else: canonicalize(value.else),
      };
    default:
      return value;
  }
}

export function serializeExpression(expr: unknown, options?: ValidateExpressionOptions): string {
  const result = validateExpression(expr, options);
  if (!result.valid) {
    const first = result.errors[0];
    if (first !== undefined) throw first;
    throw exprError('EXPR_NODE_INVALID', 'Expression is invalid.');
  }
  return JSON.stringify(canonicalize(expr));
}

export function deserializeExpression(
  value: unknown,
  options?: ValidateExpressionOptions,
): Expression {
  const result = validateExpression(value, options);
  if (!result.valid) {
    const first = result.errors[0];
    if (first !== undefined) throw first;
    throw exprError('EXPR_NODE_INVALID', 'Expression is invalid.');
  }
  if (!isExpressionNode(value)) {
    throw exprError('EXPR_NODE_INVALID', 'Expression is invalid.');
  }
  return value;
}

export function parseExpression(text: string, options?: ValidateExpressionOptions): Expression {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw exprError('EXPR_NODE_INVALID', `Expression JSON is malformed: ${message}`);
  }
  return deserializeExpression(parsed, options);
}
