import test from 'node:test';
import assert from 'node:assert/strict';
import { LogicRuntime, tryParseReturnExpression } from '../src/runtime/index.ts';

const host = { now: () => new Date(0), locale: 'en' };

function runtime(source) {
  return new LogicRuntime(source, { host });
}

function module(computed, handlers = {}) {
  return { computed: { ...(computed ?? {}) }, handlers: { ...(handlers ?? {}) } };
}

function sourceWith(computed, handlers = {}) {
  return { computed: {}, handlers: {}, modules: { main: module(computed, handlers) } };
}

test('logic: expression computed evaluates with args bound by params', () => {
  const rt = runtime(sourceWith({ dbl: { params: ['x'], expr: 'args.x * 2' } }));
  assert.equal(rt.evaluateComputed('main.dbl', [21], {}), 42);
});

test('logic: plain string return is a literal unless it parses as a path/call', () => {
  const rt = runtime({
    computed: {},
    handlers: {},
    modules: {
      main: module({
        word: { params: ['s'], steps: [{ return: 'two' }] },
        pick: { params: ['sum'], steps: [{ return: 'args.sum' }] },
      }),
    },
  });
  assert.equal(rt.evaluateComputed('main.word', ['x'], {}), 'two');
  assert.equal(rt.evaluateComputed('main.pick', [9], {}), 9);
  assert.equal(tryParseReturnExpression('two'), null);
  assert.ok(tryParseReturnExpression('args.sum') !== null);
});

test('logic: steps forEach accumulates through let', () => {
  const rt = runtime(sourceWith({
    total: {
      params: ['rows'],
      steps: [
        { let: 'sum', expr: '0' },
        { forEach: 'row', in: 'args.rows', steps: [{ let: 'sum', expr: 'args.sum + args.row.amount' }] },
        { return: 'args.sum' },
      ],
    },
  }));
  assert.equal(rt.evaluateComputed('main.total', [[{ amount: 2 }, { amount: 3 }]], {}), 5);
});

test('logic: forEach over >LOGIC_MAX_ITERATIONS fails loud', () => {
  const rt = runtime(sourceWith({
    big: {
      params: ['rows'],
      steps: [
        { forEach: 'row', in: 'args.rows', steps: [{ return: 'args.row' }] },
      ],
    },
  }));
  assert.throws(
    () => rt.evaluateComputed('main.big', [Array.from({ length: 1001 }, () => 1)], {}),
    (error) => error.code === 'LOGIC_LOOP_LIMIT_EXCEEDED',
  );
});

test('logic: forbidden constructs fail loud at evaluation', () => {
  const rt = runtime(sourceWith({ bad: { steps: [{ while: 'true', steps: [{ return: null }] }] } }));
  assert.throws(
    () => rt.evaluateComputed('main.bad', [], {}),
    (error) => error.code === 'LOGIC_FORBIDDEN_CONSTRUCT',
  );
});

test('logic: arity mismatch and unresolved export fail loud', () => {
  const rt = runtime(sourceWith({ plus: { params: ['a', 'b'], expr: 'args.a + args.b' } }));
  assert.throws(
    () => rt.evaluateComputed('main.plus', [1], {}),
    (error) => error.code === 'LOGIC_ARITY_MISMATCH',
  );
  assert.throws(
    () => rt.evaluateComputed('main.missing', [], {}),
    (error) => error.code === 'LOGIC_REF_UNRESOLVED',
  );
});

test('logic: computed calling another computed through the host hook', () => {
  const topLevel = {
    computed: {
      base: { params: ['x'], expr: 'args.x + 1' },
      usesBase: { params: ['x'], expr: 'base(args.x)' },
    },
    handlers: {},
    modules: {},
  };
  const preliminary = runtime(topLevel);
  const withFunctions = new LogicRuntime(topLevel, { host: preliminary.hostWithFunctions(host) });
  assert.equal(withFunctions.evaluateComputed('usesBase', [41], {}), 42);
});

test('logic: switch and match select deterministic branches', () => {
  const rt = runtime({
    computed: {},
    handlers: {},
    modules: {
      main: module({
        label: {
          params: ['code'],
          steps: [{
            switch: 'args.code',
            cases: [{ when: 1, then: { return: 'one' } }, { when: 2, then: { return: 'two' } }],
            default: { return: 'other' },
          }],
        },
        classify: {
          params: ['n'],
          steps: [{
            match: [
              { when: 'args.n < 0', then: { return: 'negative' } },
              { when: 'args.n == 0', then: { return: 'zero' } },
            ],
            default: { return: 'positive' },
          }],
        },
      }),
    },
  });
  assert.equal(rt.evaluateComputed('main.label', [2], {}), 'two');
  assert.equal(rt.evaluateComputed('main.classify', [-1], {}), 'negative');
  assert.equal(rt.evaluateComputed('main.classify', [7], {}), 'positive');
});

test('logic: handler callAction runs only operation/ref/local kinds', async () => {
  const calls = [];
  const rt = new LogicRuntime(
    sourceWith({}, {
      save: { steps: [{ callAction: { type: 'operation', name: 'records.save' } }] },
    }),
    {
      host,
      callAction: async (descriptor) => {
        calls.push(descriptor);
        return { ok: true, data: null, errors: {}, errorList: [], effects: [] };
      },
    },
  );
  const result = await rt.executeHandler('main.save', [], {});
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'records.save');
});
