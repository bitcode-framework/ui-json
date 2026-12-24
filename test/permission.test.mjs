import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const NAMESPACE_ALLOWLIST = {
  values: 'allowedValueFields',
  data: 'allowedDataKeys',
  services: 'allowedServices',
};

const pathError = (code) => Object.assign(new Error(code), { code });

function parsePath(pathStr) {
  if (typeof pathStr !== 'string' || pathStr.length === 0) throw pathError('EXPR_PATH_MALFORMED');
  const rootMatch = /^(values|meta|data|services|permissions|args|\$self|\$parent|\$root)(?=$|[.[])/.exec(
    pathStr,
  );
  if (!rootMatch) throw pathError('EXPR_PATH_MALFORMED');
  const root = rootMatch[1];
  let i = root.length;
  const tokens = [];
  while (i < pathStr.length) {
    const ch = pathStr[i];
    if (ch === '.') {
      const m = /^\.([A-Za-z_$][A-Za-z0-9_$]*)/.exec(pathStr.slice(i));
      if (!m || FORBIDDEN_SEGMENTS.has(m[1])) throw pathError('EXPR_PATH_MALFORMED');
      tokens.push({ type: 'prop', name: m[1] });
      i += m[0].length;
    } else if (ch === '[') {
      const m = /^\[([0-9]+|\$index|\$self|\$parent|\$root)\]/.exec(pathStr.slice(i));
      if (!m) throw pathError('EXPR_PATH_MALFORMED');
      tokens.push({ type: 'index', raw: m[1] });
      i += m[0].length;
    } else {
      throw pathError('EXPR_PATH_MALFORMED');
    }
  }
  return { root, tokens };
}

const denyReason = (root) => (root === 'services' ? 'unauthorized-service' : 'unauthorized-field');

// Evaluator authorization rules from spec/expressions-v1.md §4.2.
function authorizePath(parsed, snapshot) {
  if (!Object.hasOwn(NAMESPACE_ALLOWLIST, parsed.root)) return { allowed: true };
  if (snapshot === undefined || snapshot === null || snapshot.superuser === true) {
    return { allowed: true };
  }
  const first = parsed.tokens[0];
  if (!first || first.type !== 'prop') {
    return { allowed: false, reason: denyReason(parsed.root) };
  }
  const allowlistKey = NAMESPACE_ALLOWLIST[parsed.root];
  const anyAllowlistDefined = Object.values(NAMESPACE_ALLOWLIST).some(
    (key) => snapshot[key] !== undefined,
  );
  const allowlist = snapshot[allowlistKey];
  if (allowlist === undefined) {
    return anyAllowlistDefined
      ? { allowed: false, reason: denyReason(parsed.root) }
      : { allowed: true };
  }
  const member = Array.isArray(allowlist)
    ? allowlist.includes(first.name)
    : allowlist instanceof Set
      ? allowlist.has(first.name)
      : false;
  return member ? { allowed: true } : { allowed: false, reason: denyReason(parsed.root) };
}

function resolvePath(parsed, scope, snapshot) {
  let current;
  if (parsed.root === 'permissions') {
    current = scope.permissions !== undefined ? scope.permissions : snapshot;
  } else if (parsed.root === '$root') {
    current = scope;
  } else {
    current = scope[parsed.root];
  }
  for (const token of parsed.tokens) {
    if (current === null || typeof current !== 'object') {
      return { missing: true };
    }
    if (token.type === 'prop') {
      if (!Object.hasOwn(current, token.name)) return { missing: true };
      current = current[token.name];
    } else {
      if (!/^[0-9]+$/.test(token.raw)) return { missing: true };
      const index = Number(token.raw);
      if (!Number.isSafeInteger(index)) return { missing: true };
      if (Array.isArray(current)) {
        if (index >= current.length) return { missing: true };
        current = current[index];
      } else if (Object.hasOwn(current, String(index))) {
        current = current[String(index)];
      } else {
        return { missing: true };
      }
    }
  }
  return { value: current };
}

function evalExpr(expr, scope, snapshot) {
  if (expr.kind === 'literal') return { kind: 'value', value: expr.value };
  if (expr.kind === 'path') {
    const parsed = parsePath(expr.path);
    const auth = authorizePath(parsed, snapshot);
    if (!auth.allowed) {
      return { kind: 'error', code: 'EXPR_PATH_UNAUTHORIZED', reason: auth.reason };
    }
    const resolved = resolvePath(parsed, scope, snapshot);
    if (resolved.missing) return { kind: 'error', code: 'EXPR_PATH_MISSING' };
    return { kind: 'value', value: resolved.value };
  }
  if (expr.kind === 'op') {
    const values = [];
    for (const arg of expr.args) {
      const outcome = evalExpr(arg, scope, snapshot);
      if (outcome.kind === 'error') return outcome;
      values.push(outcome.value);
    }
    if (expr.op === 'add') return { kind: 'value', value: values[0] + values[1] };
    throw new Error(`test helper does not evaluate op ${expr.op}`);
  }
  throw new Error(`test helper does not evaluate kind ${expr.kind}`);
}

function assertOutcome(actual, expected, label) {
  if (expected.kind === 'value') {
    assert.equal(actual.kind, 'value', `${label}: got ${JSON.stringify(actual)}`);
    assert.deepEqual(actual.value, expected.value, label);
    return;
  }
  if (expected.kind === 'error') {
    assert.equal(actual.kind, 'error', `${label}: got ${JSON.stringify(actual)}`);
    assert.equal(actual.code, expected.code, label);
    return;
  }
  if (expected.kind === 'denied') {
    assert.equal(actual.kind, 'error', `${label}: got ${JSON.stringify(actual)}`);
    assert.equal(actual.code, 'EXPR_PATH_UNAUTHORIZED', label);
    assert.equal(actual.reason, expected.reason, label);
    return;
  }
  throw new Error(`${label}: unsupported expected kind ${expected.kind}`);
}

// The 15 permission-focused legacy golden cases (10 perm-* + path-01/02/03/05/07),
// inlined from the documented legacy fixture semantics (no parent-path dependency).
const scope = (overrides = {}) => ({ values: {}, meta: {}, data: {}, services: {}, ...overrides });
const pathExpr = (p) => ({ kind: 'path', path: p });

const LEGACY_PERMISSION_CASES = [
  {
    id: 'perm-allowed-field',
    expr: pathExpr('values.name'),
    scope: scope({ values: { name: 'Alice', salary: 50000 } }),
    permissions: { allowedValueFields: ['name'], facts: { canRead: true } },
    expect: { kind: 'value', value: 'Alice' },
  },
  {
    id: 'perm-denied-field',
    expr: pathExpr('values.salary'),
    scope: scope({ values: { name: 'Alice', salary: 50000 } }),
    permissions: { allowedValueFields: ['name'], facts: { canRead: true } },
    expect: { kind: 'error', code: 'EXPR_PATH_UNAUTHORIZED' },
  },
  {
    id: 'perm-denied-field-in-op',
    expr: { kind: 'op', op: 'add', args: [pathExpr('values.salary'), { kind: 'literal', value: 100 }] },
    scope: scope({ values: { salary: 50000 } }),
    permissions: { allowedValueFields: ['name'] },
    expect: { kind: 'error', code: 'EXPR_PATH_UNAUTHORIZED' },
  },
  {
    id: 'perm-allowed-service',
    expr: pathExpr('services.currency'),
    scope: scope({ services: { currency: 'USD' } }),
    permissions: { allowedServices: ['currency'], facts: {} },
    expect: { kind: 'value', value: 'USD' },
  },
  {
    id: 'perm-denied-service',
    expr: pathExpr('services.stripeKey'),
    scope: scope({ services: { stripeKey: 'sk_live_x' } }),
    permissions: { allowedServices: ['currency'], facts: {} },
    expect: { kind: 'error', code: 'EXPR_PATH_UNAUTHORIZED' },
  },
  {
    id: 'perm-allowed-data-key',
    expr: pathExpr('data.product.price'),
    scope: scope({ data: { product: { price: 9.99 } } }),
    permissions: { allowedDataKeys: ['product'], facts: {} },
    expect: { kind: 'value', value: 9.99 },
  },
  {
    id: 'perm-denied-data-key',
    expr: pathExpr('data.secret'),
    scope: scope({ data: { secret: 'x' } }),
    permissions: { allowedDataKeys: ['product'], facts: {} },
    expect: { kind: 'error', code: 'EXPR_PATH_UNAUTHORIZED' },
  },
  {
    id: 'perm-facts-always-readable',
    expr: pathExpr('permissions.facts.canApprove'),
    scope: scope(),
    permissions: { facts: { canApprove: true } },
    expect: { kind: 'value', value: true },
  },
  {
    id: 'perm-args-always-readable',
    expr: pathExpr('args.q'),
    scope: scope(),
    permissions: { facts: {} },
    expect: { kind: 'error', code: 'EXPR_PATH_MISSING' },
  },
  {
    id: 'perm-superuser-bypass',
    expr: pathExpr('values.salary'),
    scope: scope({ values: { salary: 50000 } }),
    permissions: { allowedValueFields: ['name'], superuser: true, facts: {} },
    expect: { kind: 'value', value: 50000 },
  },
  {
    id: 'path-01',
    expr: pathExpr('values.qty'),
    scope: scope({ values: { qty: 5 }, permissions: { allowedValueFields: ['qty'] } }),
    expect: { kind: 'value', value: 5 },
  },
  {
    id: 'path-02',
    expr: pathExpr('values.customer.address.zip'),
    scope: scope({
      values: { customer: { address: { zip: '12345' } } },
      permissions: { allowedValueFields: ['customer'] },
    }),
    expect: { kind: 'value', value: '12345' },
  },
  {
    id: 'path-03',
    expr: pathExpr('data.items[0].price'),
    scope: scope({
      data: { items: [{ price: 9.99 }, { price: 19.99 }] },
      permissions: { allowedDataKeys: ['items'] },
    }),
    expect: { kind: 'value', value: 9.99 },
  },
  {
    id: 'path-05',
    expr: pathExpr('permissions.facts.canApprove'),
    scope: scope({ permissions: { facts: { canApprove: true } } }),
    expect: { kind: 'value', value: true },
  },
  {
    id: 'path-07',
    expr: pathExpr('values.missing'),
    scope: scope({ permissions: { allowedValueFields: ['missing'] } }),
    expect: { kind: 'error', code: 'EXPR_PATH_MISSING' },
  },
];

test('15 legacy permission-focused cases match the §4.2 authorization rules (B2)', () => {
  assert.equal(LEGACY_PERMISSION_CASES.length, 15);
  for (const c of LEGACY_PERMISSION_CASES) {
    const snapshot = c.permissions !== undefined ? c.permissions : c.scope.permissions;
    const actual = evalExpr(c.expr, c.scope, snapshot);
    assertOutcome(actual, c.expect, c.id);
  }
});

test('permissions fixture exercises facts-only/empty/mixed/bare-root/dynamic-index/superuser/empty allowlist', () => {
  const fixture = readJson('examples/positive/conformance/permissions-fixture.json');
  assert.equal(fixture.cases.length, 9);
  for (const c of fixture.cases) {
    const actual = evalExpr(c.expr, c.scope, c.scope.permissions);
    assertOutcome(actual, c.expect, c.id);
  }
});

test('permission authorization helper handles boundaries: bare root/index, mixed snapshot, Set allowlist', () => {
  const snapshot = { allowedValueFields: new Set(['name']) };
  assert.equal(authorizePath(parsePath('values.name'), snapshot).allowed, true);
  assert.equal(authorizePath(parsePath('values.salary'), snapshot).allowed, false);
  assert.deepEqual(authorizePath(parsePath('values'), snapshot), {
    allowed: false,
    reason: 'unauthorized-field',
  });
  assert.deepEqual(authorizePath(parsePath('values[0]'), snapshot), {
    allowed: false,
    reason: 'unauthorized-field',
  });
  assert.deepEqual(authorizePath(parsePath('data.secret'), snapshot), {
    allowed: false,
    reason: 'unauthorized-field',
  });
  assert.equal(authorizePath(parsePath('values[0]'), null).allowed, true);
  assert.equal(authorizePath(parsePath('data.secret'), { allowedValueFields: ['name'] }).allowed, false);
  assert.equal(authorizePath(parsePath('data.secret'), { facts: {} }).allowed, true);
  assert.equal(authorizePath(parsePath('meta.title'), { allowedValueFields: [] }).allowed, true);
});
