import test from 'node:test';
import assert from 'node:assert/strict';
import { LogicRuntime, hashContent } from '../src/runtime/index.ts';

const host = { now: () => new Date(0), locale: 'en' };

function runtime(source, options = {}) {
  return new LogicRuntime(source, { host, ...options });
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

test('logic: plain string return is always a literal; expressions require $expr or AST (M3)', () => {
  const rt = runtime({
    computed: {},
    handlers: {},
    modules: {
      main: module({
        word: { params: ['s'], steps: [{ return: 'two' }] },
        pick: { params: ['sum'], steps: [{ return: 'args.sum' }] },
        exprPick: { params: ['sum'], steps: [{ return: { $expr: 'args.sum' } }] },
      }),
    },
  });
  assert.equal(rt.evaluateComputed('main.word', ['x'], {}), 'two');
  assert.equal(rt.evaluateComputed('main.pick', [9], {}), 'args.sum');
  assert.equal(rt.evaluateComputed('main.exprPick', [9], {}), 9);
});

test('logic: repeated evaluations each get a fresh step budget (M1)', () => {
  const rt = runtime(sourceWith({
    total: {
      params: ['rows'],
      steps: [
        { forEach: 'row', in: 'args.rows', steps: [{ if: 'args.row > 0', then: { return: { $expr: 'args.row' } } }] },
        { return: { $expr: '0' } },
      ],
    },
  }));
  assert.equal(rt.evaluateComputed('main.total', [[2]], {}), 2);
  assert.equal(rt.evaluateComputed('main.total', [[3]], {}), 3);
});

test('logic: steps forEach iterates every item and return ends the export (B1/M19)', () => {
  const rt = runtime(sourceWith({
    find: {
      params: ['rows'],
      steps: [
        {
          forEach: 'row',
          in: 'args.rows',
          index: 'i',
          steps: [
            { if: 'args.row.amount == 3', then: { return: { $expr: 'args.i' } } },
          ],
        },
        { return: { $expr: '-1' } },
      ],
    },
  }));
  assert.equal(rt.evaluateComputed('main.find', [[{ amount: 2 }, { amount: 3 }, { amount: 4 }]], {}), 1);
  assert.equal(rt.evaluateComputed('main.find', [[{ amount: 1 }]], {}), -1);
});

test('logic: handler forEach executes all iterations with callAction (B1)', async () => {
  const calls = [];
  const rt = runtime(sourceWith({}, {
    saveAll: {
      params: ['rows'],
      steps: [
        {
          forEach: 'row',
          in: 'args.rows',
          steps: [
            { callAction: { type: 'operation', name: 'records.save' }, result: 'r' },
          ],
        },
        { return: { $expr: 'array.length(args.rows)' } },
      ],
    },
  }), {
    callAction: async () => {
      calls.push(calls.length + 1);
      return { ok: true, data: null, errors: {}, errorList: [], effects: [] };
    },
  });
  const result = await rt.executeHandler('main.saveAll', [[1, 2, 3]], {});
  assert.equal(result.ok, true);
  assert.equal(result.data, 3);
  assert.deepEqual(calls, [1, 2, 3]);
});

test('logic: concurrent async handlers on the same export do not collide (M2)', async () => {
  const releases = [];
  const calls = [];
  const rt = runtime(sourceWith({}, {
    save: {
      params: ['n'],
      steps: [
        { callAction: { type: 'operation', name: 'records.save' }, result: 'r' },
        { return: { $expr: 'args.n' } },
      ],
    },
  }), {
    callAction: (descriptor, scope) => {
      calls.push(scope.args.n);
      return new Promise((resolve) => {
        releases.push(() => resolve({ ok: true, data: null, errors: {}, errorList: [], effects: [] }));
      });
    },
  });
  const first = rt.executeHandler('main.save', [1], {});
  const second = rt.executeHandler('main.save', [2], {});
  await Promise.resolve();
  assert.deepEqual(calls, [1, 2]);
  for (const release of releases) release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.ok, true);
  assert.equal(a.data, 1);
  assert.equal(b.ok, true);
  assert.equal(b.data, 2);
});

test('logic: lexical scopes restore outer bindings and reject same-scope duplicates (M19)', () => {
  const rt = runtime(sourceWith({
    branchRestores: {
      params: ['p'],
      steps: [
        { let: 'x', expr: 'args.p' },
        {
          if: 'true',
          then: [
            { let: 'x', expr: '99' },
          ],
        },
        { return: { $expr: 'args.x' } },
      ],
    },
    loopRestores: {
      params: ['p', 'items'],
      steps: [
        { let: 'x', expr: 'args.p' },
        {
          forEach: 'item',
          in: 'args.items',
          steps: [{ let: 'x', expr: 'args.item' }],
        },
        { return: { $expr: 'args.x' } },
      ],
    },
    duplicate: {
      steps: [
        { let: 'x', expr: '1' },
        { let: 'x', expr: '2' },
        { return: { $expr: 'args.x' } },
      ],
    },
  }));
  assert.equal(rt.evaluateComputed('main.branchRestores', [1], {}), 1);
  assert.equal(rt.evaluateComputed('main.loopRestores', [7, [1, 2]], {}), 7);
  assert.throws(() => rt.evaluateComputed('main.duplicate', [], {}), (error) => error.code === 'LOGIC_NAME_DUPLICATE');
});

test('logic: uses version and sha256 pins are verified against module content (M18)', () => {
  const content = {
    version: '1.0.0',
    computed: { dbl: { params: ['x'], expr: 'args.x * 2' } },
    handlers: {},
  };
  const digest = hashContent(content);
  const build = (uses) => runtime(
    { computed: {}, handlers: {}, modules: { lib: { computed: content.computed, handlers: {} } } },
    { modules: { 'logic/lib': content }, uses },
  );
  assert.doesNotThrow(() => build({ lib: { path: 'logic/lib', version: '1.0.0', sha256: digest } }));
  assert.throws(
    () => build({ lib: { path: 'logic/lib', version: '1.0.0', sha256: '0'.repeat(64) } }),
    (error) => error.code === 'LOGIC_MODULE_PIN_MISMATCH',
  );
  assert.throws(
    () => build({ lib: { path: 'logic/lib', version: '2.0.0', sha256: digest } }),
    (error) => error.code === 'LOGIC_MODULE_PIN_MISMATCH',
  );
});

test('logic: aliases from uses cannot be shadowed by exports, params or let (N5)', () => {
  const content = { version: '1.0.0', computed: { dbl: { params: ['x'], expr: 'args.x * 2' } }, handlers: {} };
  const base = {
    modules: { 'logic/lib': content },
    uses: { lib: { path: 'logic/lib', version: '1.0.0', sha256: hashContent(content) } },
  };
  assert.throws(
    () => runtime({ computed: {}, handlers: {}, modules: { main: module({ lib: { expr: '1' } }) } }, base),
    (error) => error.code === 'LOGIC_NAME_SHADOWED',
  );
  assert.throws(
    () => runtime({ computed: {}, handlers: {}, modules: { main: module({ f: { params: ['lib'], expr: '1' } }) } }, base),
    (error) => error.code === 'LOGIC_NAME_SHADOWED',
  );
  const letRuntime = runtime({ computed: {}, handlers: {}, modules: { main: module({ f: { steps: [{ let: 'lib', expr: '1' }] } }) } }, base);
  assert.throws(
    () => letRuntime.evaluateComputed('main.f', [], {}),
    (error) => error.code === 'LOGIC_NAME_SHADOWED',
  );
});

test('logic: forEach over >LOGIC_MAX_ITERATIONS fails loud', () => {
  const rt = runtime(sourceWith({
    big: {
      params: ['rows'],
      steps: [
        { forEach: 'row', in: 'args.rows', steps: [{ return: { $expr: 'args.row' } }] },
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

test('logic: direct recursion fails loud with EXPR_CYCLE', () => {
  const rt = runtime({ computed: { loop: { params: ['x'], expr: 'loop(args.x)' } }, handlers: {}, modules: {} });
  assert.throws(
    () => rt.evaluateComputed('loop', [1], {}),
    (error) => error.code === 'EXPR_CYCLE',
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

test('logic: callAction in computed and command in callAction fail loud', async () => {
  const computedRt = runtime(sourceWith({
    bad: { steps: [{ callAction: { type: 'operation', name: 'records.save' } }] },
  }));
  assert.throws(
    () => computedRt.evaluateComputed('main.bad', [], {}),
    (error) => error.code === 'LOGIC_CALLACTION_ACTION_INVALID',
  );
  const handlerRt = runtime(sourceWith({}, {
    run: { steps: [{ callAction: { type: 'command', target: 'dialog', command: 'open' } }] },
  }), {
    callAction: async () => ({ ok: true, data: null, errors: {}, errorList: [], effects: [] }),
  });
  await assert.rejects(
    () => handlerRt.executeHandler('main.run', [], {}),
    (error) => error.code === 'LOGIC_CALLACTION_ACTION_INVALID',
  );
});

test('logic: handler fall-off-end resolves to null data', async () => {
  const rt = runtime(sourceWith({}, { noop: { steps: [{ let: 'x', expr: '1' }] } }));
  const result = await rt.executeHandler('main.noop', [], {});
  assert.equal(result.ok, true);
  assert.equal(result.data, null);
});
