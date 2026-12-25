import type { Expression, ExpressionKind } from './types.ts';
import { EXPRESSION_NODE_KINDS } from './types.ts';

export const NODE_FIELDS: Readonly<Record<ExpressionKind, ReadonlySet<string>>> = {
  literal: new Set(['kind', 'value']),
  path: new Set(['kind', 'path', 'optional']),
  op: new Set(['kind', 'op', 'args']),
  call: new Set(['kind', 'fn', 'args']),
  if: new Set(['kind', 'test', 'then', 'else']),
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isExpressionKind(value: unknown): value is ExpressionKind {
  return typeof value === 'string' && EXPRESSION_NODE_KINDS.has(value as ExpressionKind);
}

export function isExpressionNode(value: unknown): value is Expression {
  return isRecord(value) && isExpressionKind(value.kind);
}

export function getUnknownNodeFields(node: Record<string, unknown>, kind: ExpressionKind): string[] {
  const allowed = NODE_FIELDS[kind];
  const unknown: string[] = [];
  for (const key of Object.keys(node)) {
    if (!allowed.has(key)) unknown.push(key);
  }
  return unknown;
}

export function isLiteralPrimitive(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  return typeof value === 'number' && Number.isFinite(value);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) return false;
    for (const key of leftKeys) {
      if (!Object.hasOwn(right, key)) return false;
      if (!deepEqual(left[key], right[key])) return false;
    }
    return true;
  }
  return false;
}
