import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeDocument } from './helpers/semantics.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));

// Canonical closed operator set (spec/expressions-v1.md §5, canonical
// @bitcode/ui-schema PORTABLE_OPERATORS / OPERATOR_SPECS).
const CANONICAL = {
  eq: { family: 'comparison', min: 2, max: 2 },
  ne: { family: 'comparison', min: 2, max: 2 },
  gt: { family: 'comparison', min: 2, max: 2 },
  gte: { family: 'comparison', min: 2, max: 2 },
  lt: { family: 'comparison', min: 2, max: 2 },
  lte: { family: 'comparison', min: 2, max: 2 },
  and: { family: 'boolean', min: 2, max: null },
  or: { family: 'boolean', min: 2, max: null },
  not: { family: 'boolean', min: 1, max: 1 },
  add: { family: 'arithmetic', min: 2, max: 2 },
  sub: { family: 'arithmetic', min: 2, max: 2 },
  mul: { family: 'arithmetic', min: 2, max: 2 },
  div: { family: 'arithmetic', min: 2, max: 2 },
  mod: { family: 'arithmetic', min: 2, max: 2 },
  neg: { family: 'arithmetic', min: 1, max: 1 },
  sum: { family: 'aggregation', min: 1, max: null },
  count: { family: 'aggregation', min: 1, max: null },
  min: { family: 'aggregation', min: 1, max: null },
  max: { family: 'aggregation', min: 1, max: null },
  avg: { family: 'aggregation', min: 1, max: null },
  concat: { family: 'string-list', min: 0, max: null },
  contains: { family: 'string-list', min: 2, max: 2 },
  startsWith: { family: 'string-list', min: 2, max: 2 },
  endsWith: { family: 'string-list', min: 2, max: 2 },
  isEmpty: { family: 'null-empty', min: 1, max: 1 },
  isNotEmpty: { family: 'null-empty', min: 1, max: 1 },
  coalesce: { family: 'null-empty', min: 2, max: null },
};

function parseArity(raw) {
  const text = raw.trim();
  if (text.startsWith('≥')) return { min: Number(text.slice(1)), max: null };
  const exact = Number(text);
  return { min: exact, max: exact };
}

test('canonical operator set is exactly 27 names with pinned arities and families (M3)', () => {
  assert.equal(Object.keys(CANONICAL).length, 27);
  assert.deepEqual(
    Object.entries(CANONICAL)
      .filter(([, spec]) => spec.max === null)
      .map(([op]) => op)
      .sort(),
    ['and', 'avg', 'coalesce', 'concat', 'count', 'max', 'min', 'or', 'sum'],
  );
});

test('spec/expressions-v1.md operator table matches the canonical 27-op table', () => {
  const text = readFileSync(path.join(root, 'spec', 'expressions-v1.md'), 'utf8');
  const start = text.indexOf('## 5. Operators');
  const end = text.indexOf('## 6. Calls and builtins');
  assert.ok(start >= 0 && end > start, 'operator section markers present');
  const section = text.slice(start, end);
  const rows = [...section.matchAll(/^\| `([A-Za-z]+)` \| ([a-z-]+) \| ([^|]+) \|/gm)].map((m) => ({
    op: m[1],
    family: m[2].trim(),
    arity: parseArity(m[3]),
  }));
  assert.equal(rows.length, 27, `spec table rows: ${rows.map((r) => r.op).join(', ')}`);
  assert.deepEqual(
    rows.map((r) => r.op).sort(),
    Object.keys(CANONICAL).sort(),
  );
  for (const row of rows) {
    const expected = CANONICAL[row.op];
    assert.equal(row.family, expected.family, `${row.op}: family`);
    assert.equal(row.arity.min, expected.min, `${row.op}: min arity`);
    assert.equal(row.arity.max, expected.max, `${row.op}: max arity`);
  }
});

test('expression schema does not enumerate operators (unknown op is schema-valid, semantic EXPR_OP_ARITY)', () => {
  const schema = readJson('schema/v1/ui-json.schema.json');
  const opBranch = schema.$defs.expression.oneOf.find(
    (branch) => branch.properties && branch.properties.kind && branch.properties.kind.const === 'op',
  );
  assert.ok(opBranch, 'op expression branch exists');
  assert.equal(opBranch.properties.op.type, 'string');
  assert.equal(opBranch.properties.op.minLength, 1);
  assert.equal(Object.hasOwn(opBranch.properties.op, 'enum'), false);

  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const validate = ajv.compile(schema);
  const docWithOp = (op, args) => ({
    name: 'op-probe',
    root: {
      type: 'ui/text',
      props: {
        text: { $expr: { kind: 'op', op, args } },
      },
    },
  });
  const lit = (value) => ({ kind: 'literal', value });

  assert.equal(validate(docWithOp('xor', [lit(true), lit(false)])), true);
  assert.equal(validate(docWithOp('eq', [lit(1)])), true, 'arity is semantic, not schema-enforced');

  const unknown = analyzeDocument(docWithOp('xor', [lit(true), lit(false)]));
  assert.ok(unknown.some((f) => f.code === 'EXPR_OP_ARITY'), JSON.stringify(unknown));
  const wrongArity = analyzeDocument(docWithOp('eq', [lit(1)]));
  assert.ok(wrongArity.some((f) => f.code === 'EXPR_OP_ARITY'), JSON.stringify(wrongArity));

  for (const [op, spec] of Object.entries(CANONICAL)) {
    const args = Array.from({ length: spec.min }, () => lit(1));
    const findings = analyzeDocument(docWithOp(op, args));
    assert.equal(
      findings.some((f) => f.code === 'EXPR_OP_ARITY'),
      false,
      `${op} with ${spec.min} args should not raise EXPR_OP_ARITY`,
    );
  }
});
