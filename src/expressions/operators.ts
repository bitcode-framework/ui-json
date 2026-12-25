export type OperatorFamily =
  | 'comparison'
  | 'boolean'
  | 'arithmetic'
  | 'aggregation'
  | 'string-list'
  | 'null-empty';

export interface OperatorSpec {
  readonly op: string;
  readonly family: OperatorFamily;
  readonly minArgs: number;
  readonly maxArgs: number | null;
  readonly operands: string;
  readonly result: string;
  readonly description: string;
}

export const OPERATOR_SPECS: readonly OperatorSpec[] = [
  { op: 'eq', family: 'comparison', minArgs: 2, maxArgs: 2, operands: 'value, value', result: 'boolean', description: 'Deep structural equality without coercion.' },
  { op: 'ne', family: 'comparison', minArgs: 2, maxArgs: 2, operands: 'value, value', result: 'boolean', description: 'Negated deep structural equality.' },
  { op: 'gt', family: 'comparison', minArgs: 2, maxArgs: 2, operands: 'number, number', result: 'boolean', description: 'Greater than.' },
  { op: 'gte', family: 'comparison', minArgs: 2, maxArgs: 2, operands: 'number, number', result: 'boolean', description: 'Greater than or equal.' },
  { op: 'lt', family: 'comparison', minArgs: 2, maxArgs: 2, operands: 'number, number', result: 'boolean', description: 'Less than.' },
  { op: 'lte', family: 'comparison', minArgs: 2, maxArgs: 2, operands: 'number, number', result: 'boolean', description: 'Less than or equal.' },
  { op: 'and', family: 'boolean', minArgs: 2, maxArgs: null, operands: 'boolean...', result: 'boolean', description: 'Short-circuit boolean conjunction.' },
  { op: 'or', family: 'boolean', minArgs: 2, maxArgs: null, operands: 'boolean...', result: 'boolean', description: 'Short-circuit boolean disjunction.' },
  { op: 'not', family: 'boolean', minArgs: 1, maxArgs: 1, operands: 'boolean', result: 'boolean', description: 'Boolean negation.' },
  { op: 'add', family: 'arithmetic', minArgs: 2, maxArgs: 2, operands: 'number, number', result: 'number', description: 'Addition.' },
  { op: 'sub', family: 'arithmetic', minArgs: 2, maxArgs: 2, operands: 'number, number', result: 'number', description: 'Subtraction.' },
  { op: 'mul', family: 'arithmetic', minArgs: 2, maxArgs: 2, operands: 'number, number', result: 'number', description: 'Multiplication.' },
  { op: 'div', family: 'arithmetic', minArgs: 2, maxArgs: 2, operands: 'number, number', result: 'number', description: 'Division; divisor zero is EXPR_OP_DIV_ZERO.' },
  { op: 'sum', family: 'aggregation', minArgs: 1, maxArgs: null, operands: 'list...', result: 'number', description: 'Sum of numeric list elements; empty gives 0.' },
  { op: 'count', family: 'aggregation', minArgs: 1, maxArgs: null, operands: 'list...', result: 'number', description: 'Element count across lists.' },
  { op: 'min', family: 'aggregation', minArgs: 1, maxArgs: null, operands: 'list...', result: 'number', description: 'Minimum of numeric list elements; empty is EXPR_OP_TYPE.' },
  { op: 'max', family: 'aggregation', minArgs: 1, maxArgs: null, operands: 'list...', result: 'number', description: 'Maximum of numeric list elements; empty is EXPR_OP_TYPE.' },
  { op: 'avg', family: 'aggregation', minArgs: 1, maxArgs: null, operands: 'list...', result: 'number', description: 'Average of numeric list elements; empty is EXPR_OP_TYPE.' },
  { op: 'concat', family: 'string-list', minArgs: 0, maxArgs: null, operands: 'string... | list...', result: 'string | list', description: 'Concatenate strings or lists; no args gives "".' },
  { op: 'contains', family: 'string-list', minArgs: 2, maxArgs: 2, operands: 'string|list, string|value', result: 'boolean', description: 'Substring or deep-equality element containment.' },
  { op: 'startsWith', family: 'string-list', minArgs: 2, maxArgs: 2, operands: 'string, string', result: 'boolean', description: 'String prefix check.' },
  { op: 'endsWith', family: 'string-list', minArgs: 2, maxArgs: 2, operands: 'string, string', result: 'boolean', description: 'String suffix check.' },
  { op: 'isEmpty', family: 'null-empty', minArgs: 1, maxArgs: 1, operands: 'value', result: 'boolean', description: 'True for null, "", [] and {}.', },
  { op: 'isNotEmpty', family: 'null-empty', minArgs: 1, maxArgs: 1, operands: 'value', result: 'boolean', description: 'Negated isEmpty.' },
  { op: 'coalesce', family: 'null-empty', minArgs: 2, maxArgs: null, operands: 'value...', result: 'value', description: 'First non-null argument; all null gives null.' },
];

const OPERATOR_LOOKUP = new Map<string, OperatorSpec>(
  OPERATOR_SPECS.map((spec) => [spec.op, spec]),
);
OPERATOR_LOOKUP.set('mod', {
  op: 'mod',
  family: 'arithmetic',
  minArgs: 2,
  maxArgs: 2,
  operands: 'number, number',
  result: 'number',
  description: 'Remainder; divisor zero is EXPR_OP_DIV_ZERO.',
});
OPERATOR_LOOKUP.set('neg', {
  op: 'neg',
  family: 'arithmetic',
  minArgs: 1,
  maxArgs: 1,
  operands: 'number',
  result: 'number',
  description: 'Numeric negation.',
});

export const OPERATOR_NAMES: ReadonlySet<string> = new Set(OPERATOR_SPECS.map((spec) => spec.op));

export function getOperatorSpec(op: unknown): OperatorSpec | undefined {
  return typeof op === 'string' ? OPERATOR_LOOKUP.get(op) : undefined;
}

export function isOperatorName(op: unknown): op is string {
  return typeof op === 'string' && OPERATOR_LOOKUP.has(op);
}

export function arityError(op: string, argCount: number): string | null {
  const spec = OPERATOR_LOOKUP.get(op);
  if (!spec) return `Unknown operator '${op}'.`;
  if (argCount < spec.minArgs) {
    return `Operator '${op}' requires at least ${spec.minArgs} argument(s), got ${argCount}.`;
  }
  if (spec.maxArgs !== null && argCount > spec.maxArgs) {
    return `Operator '${op}' accepts at most ${spec.maxArgs} argument(s), got ${argCount}.`;
  }
  return null;
}
