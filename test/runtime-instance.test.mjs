import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDocument } from '../src/compiler/index.ts';
import { DocumentRuntime } from '../src/runtime/index.ts';

const host = { now: () => new Date(0), locale: 'en' };

test('instance: state initializers evaluate $expr with args-only scope and keep JSON literals intact (B4)', () => {
  const compiled = compileDocument({
    name: 'state-init',
    inputs: { base: { type: 'number' } },
    state: {
      total: { $expr: 'args.base * 2' },
      obj: { a: 1, nested: { b: [1, 2] } },
      arr: [1, { c: true }],
      n: 3,
      s: 'text',
      nil: null,
    },
    root: { type: 'ui/text', props: { textKey: 'x.t' } },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host, args: { base: 21 } });
  assert.deepEqual(rt.state.values, {
    total: 42,
    obj: { a: 1, nested: { b: [1, 2] } },
    arr: [1, { c: true }],
    n: 3,
    s: 'text',
    nil: null,
  });
  assert.deepEqual(rt.state.initialValues, rt.state.values);
});

test('instance: state $expr failures are fail-loud instead of yielding null (B4)', () => {
  const compiled = compileDocument({
    name: 'state-fail',
    state: { total: { $expr: 'args.base * 2' } },
    root: { type: 'ui/text', props: { textKey: 'x.t' } },
  }, { profile: 'web' });
  assert.throws(
    () => new DocumentRuntime(compiled, { host, evaluateHost: host }),
    (error) => error.code === 'EXPR_PATH_MISSING',
  );
});

test('instance: state $expr scope exposes only args, never values/data/host state (B4)', () => {
  const compiled = compileDocument({
    name: 'state-scope',
    state: { peek: { $expr: 'values.secret' } },
    root: { type: 'ui/text', props: { textKey: 'x.t' } },
  }, { profile: 'web' });
  assert.throws(
    () => new DocumentRuntime(compiled, { host, evaluateHost: host }),
    (error) => error.code === 'EXPR_PATH_MISSING' || error.code === 'EXPR_PATH_UNAUTHORIZED',
  );
});
