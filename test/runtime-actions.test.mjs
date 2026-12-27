import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDocument } from '../src/compiler/index.ts';
import { ActionExecutor, DocumentRuntime } from '../src/runtime/index.ts';

function manualClock(start) {
  let now = start;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout: (cb, ms) => {
      seq += 1;
      timers.set(seq, { at: now + ms, cb });
      return seq;
    },
    clearTimeout: (handle) => {
      if (typeof handle === 'number') timers.delete(handle);
    },
    advance: (ms) => {
      now += ms;
      const due = [...timers.entries()].filter(([, t]) => t.at <= now).sort((a, b) => a[1].at - b[1].at);
      for (const [id, t] of due) {
        timers.delete(id);
        t.cb();
      }
    },
  };
}

async function flush(rounds = 200) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function buttonDoc(events) {
  return {
    name: 't',
    root: { type: 'ui/button', id: 'save', props: { textKey: 't.save' }, events },
  };
}

function onlyDescriptor(compiled, trigger) {
  let descriptor = null;
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node && typeof node === 'object') {
      if (node.events && Array.isArray(node.events[trigger])) descriptor = node.events[trigger];
      Object.values(node).forEach(walk);
    }
  };
  walk(compiled.root);
  return descriptor;
}

test('actions: local effects run in declared order and mutate state', async () => {
  const compiled = compileDocument(buttonDoc({
    press: [{
      type: 'local',
      effects: [
        { type: 'setValue', path: 'values.count', value: { $expr: 'values.count + 1' } },
        { type: 'setMeta', path: 'meta.ui', meta: { $literal: { saved: true } } },
        { type: 'emit', event: 'saved', payload: { $literal: { n: 1 } } },
      ],
    }],
  }), { profile: 'web' });
  const emitted = [];
  const rt = new DocumentRuntime(compiled, {
    host: { events: { emit: (event) => emitted.push(event) } },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
    initialValues: { count: 1 },
  });
  const result = await rt.dispatchEvent('save', 'press', onlyDescriptor(compiled, 'press'));
  assert.equal(result.ok, true);
  assert.equal(rt.state.values.count, 2);
  assert.equal(rt.state.meta.ui.saved, true);
  assert.deepEqual(emitted, [{ event: 'saved', payload: { n: 1 } }]);
  assert.deepEqual(rt.state.meta.pending, {});
});

test('actions: setMeta merges object values at the path (spec runtime-v1.md:166)', async () => {
  const compiled = compileDocument(buttonDoc({
    press: [{
      type: 'local',
      effects: [
        { type: 'setMeta', path: 'meta.ui.a', meta: { $literal: { x: 1 } } },
        { type: 'setMeta', path: 'meta.ui.b', meta: { $literal: { y: 2 } } },
      ],
    }],
  }), { profile: 'web' });
  const rt = new DocumentRuntime(compiled, {
    host: {},
    evaluateHost: { now: () => new Date(0), locale: 'en' },
  });
  const result = await rt.dispatchEvent('save', 'press', onlyDescriptor(compiled, 'press'));
  assert.equal(result.ok, true);
  assert.deepEqual(rt.state.meta.ui, { a: { x: 1 }, b: { y: 2 } });
});

test('actions: a failing first effect stops the action list', async () => {
  const compiled = compileDocument(buttonDoc({
    press: [
      { type: 'local', effects: [{ type: 'setMeta', path: 'meta.ui.result', meta: { $expr: 'values.bad' } }] },
      { type: 'local', effects: [{ type: 'emit', event: 'second', payload: { $literal: {} } }] },
    ],
  }), { profile: 'web' });
  const emitted = [];
  const rt = new DocumentRuntime(compiled, {
    host: { events: { emit: (event) => emitted.push(event.event) } },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
    initialValues: { bad: 'text' },
  });
  const result = await rt.dispatchEvent('save', 'press', onlyDescriptor(compiled, 'press'));
  assert.equal(result.ok, false);
  assert.equal(result.errorList[0].code, 'UI_EFFECT_PATH_ROOT_INVALID');
  assert.deepEqual(emitted, []);
});

test('actions: toast without a feedback adapter fails loud (never silent)', async () => {
  const compiled = compileDocument(buttonDoc({
    press: [{ type: 'local', effects: [{ type: 'toast', level: 'info', messageKey: 't.msg' }] }],
  }), { profile: 'web' });
  const rt = new DocumentRuntime(compiled, {
    host: {},
    evaluateHost: { now: () => new Date(0), locale: 'en' },
  });
  const result = await rt.dispatchEvent('save', 'press', onlyDescriptor(compiled, 'press'));
  assert.equal(result.ok, false);
  assert.equal(result.errorList[0].code, 'ACTION_ADAPTER_MISSING');
});

test('actions: operation timeout requires the injected clock and fires on advance', async () => {
  const clock = manualClock(Date.parse('2026-01-01T00:00:00.000Z'));
  const compiled = compileDocument(buttonDoc(), { profile: 'web' });
  const rt = new DocumentRuntime(compiled, {
    host: {
      clock,
      actions: { operation: () => new Promise(() => {}) },
    },
    evaluateHost: { now: () => new Date(clock.now()), locale: 'en' },
  });
  const promise = rt.actions.dispatchList(
    [{ type: 'operation', name: 'records.save', timeoutMs: 1000 }],
    { scope: rt.currentScope(), nodeKey: '', trigger: 'standalone' },
  );
  await flush(10);
  clock.advance(1000);
  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.errorList[0].code, 'ACTION_TIMEOUT');
});

test('actions: timeout without an injected clock fails loud before the host call', async () => {
  const compiled = compileDocument(buttonDoc(), { profile: 'web' });
  let hostCalls = 0;
  const rt = new DocumentRuntime(compiled, {
    host: {
      actions: {
        operation: () => {
          hostCalls += 1;
          return Promise.resolve({ ok: true });
        },
      },
    },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
  });
  const result = await rt.actions.dispatchList(
    [{ type: 'operation', name: 'records.save', timeoutMs: 1000 }],
    { scope: rt.currentScope(), nodeKey: '', trigger: 'standalone' },
  );
  assert.equal(result.ok, false);
  assert.equal(result.errorList[0].code, 'ACTION_CLOCK_UNAVAILABLE');
  assert.equal(hostCalls, 0);
});

test('actions: same node+trigger dispatched while in flight is deduplicated', async () => {
  const compiled = compileDocument(buttonDoc(), { profile: 'web' });
  let hostCalls = 0;
  let release = () => {};
  const rt = new DocumentRuntime(compiled, {
    host: {
      actions: {
        operation: () => {
          hostCalls += 1;
          return new Promise((resolve) => {
            release = () => resolve({ ok: true, data: null, errors: {}, errorList: [], effects: [] });
          });
        },
      },
    },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
  });
  const ctx = { scope: rt.currentScope(), nodeKey: 'save', trigger: 'press' };
  const first = rt.actions.dispatchList([{ type: 'operation', name: 'records.save' }], ctx);
  const second = rt.actions.dispatchList([{ type: 'operation', name: 'records.save' }], ctx);
  await flush(10);
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(hostCalls, 1);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
});

test('actions: conditional descriptors dispatch then/elif/else arrays sequentially (B2)', async () => {
  const compiled = compileDocument(buttonDoc({
    press: [{
      if: 'values.mode == "a"',
      then: [
        { type: 'local', effects: [{ type: 'emit', event: 'a1', payload: { $literal: {} } }] },
        { type: 'local', effects: [{ type: 'emit', event: 'a2', payload: { $literal: {} } }] },
      ],
      elif: [
        {
          when: 'values.mode == "b"',
          then: [
            { type: 'local', effects: [{ type: 'emit', event: 'b1', payload: { $literal: {} } }] },
            { type: 'local', effects: [{ type: 'emit', event: 'b2', payload: { $literal: {} } }] },
          ],
        },
      ],
      else: [
        { type: 'local', effects: [{ type: 'emit', event: 'other', payload: { $literal: {} } }] },
      ],
    }],
  }), { profile: 'web' });
  const emitted = [];
  const run = async (mode) => {
    emitted.length = 0;
    const rt = new DocumentRuntime(compiled, {
      host: { events: { emit: (event) => emitted.push(event.event) } },
      evaluateHost: { now: () => new Date(0), locale: 'en' },
      initialValues: { mode },
    });
    const result = await rt.dispatchEvent('save', 'press', onlyDescriptor(compiled, 'press'));
    assert.equal(result.ok, true, JSON.stringify(result));
    return [...emitted];
  };
  assert.deepEqual(await run('a'), ['a1', 'a2']);
  assert.deepEqual(await run('b'), ['b1', 'b2']);
  assert.deepEqual(await run('z'), ['other']);

  const failing = compileDocument(buttonDoc({
    press: [{
      if: true,
      then: [
        { type: 'local', effects: [{ type: 'setMeta', path: 'meta.ui', meta: { $expr: 'values.missing' } }] },
        { type: 'local', effects: [{ type: 'emit', event: 'after-fail', payload: { $literal: {} } }] },
      ],
    }],
  }), { profile: 'web' });
  const after = [];
  const failRt = new DocumentRuntime(failing, {
    host: { events: { emit: (event) => after.push(event.event) } },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
  });
  const failed = await failRt.dispatchEvent('save', 'press', onlyDescriptor(failing, 'press'));
  assert.equal(failed.ok, false);
  assert.equal(failed.errorList[0].code, 'EXPR_PATH_MISSING');
  assert.deepEqual(after, []);
});

test('actions: input is evaluated before onStart and failures skip hooks and host (M4)', async () => {
  const compiled = compileDocument(buttonDoc(), { profile: 'web' });
  let hostCalls = 0;
  const rt = new DocumentRuntime(compiled, {
    host: { actions: { operation: async () => { hostCalls += 1; return { ok: true }; } } },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
    initialValues: { x: 1, marker: 0 },
  });
  const result = await rt.actions.dispatchList([{
    type: 'operation',
    name: 'records.save',
    input: { $expr: 'nosuchFn(values.x)' },
    onStart: [{ type: 'setValue', path: 'values.marker', value: { $literal: 99 } }],
  }], { scope: rt.currentScope(), nodeKey: 'save', trigger: 'press' });
  assert.equal(result.ok, false);
  assert.equal(result.errorList[0].code, 'EXPR_CALL_UNKNOWN_FN');
  assert.equal(rt.state.values.marker, 0);
  assert.equal(hostCalls, 0);
  assert.deepEqual(rt.state.meta.pending, {});
});

test('actions: timeout aborts the host signal passed to the adapter (M5)', async () => {
  const clock = manualClock(0);
  const compiled = compileDocument(buttonDoc(), { profile: 'web' });
  let capturedSignal;
  const rt = new DocumentRuntime(compiled, {
    host: {
      clock,
      actions: {
        operation: (request) => {
          capturedSignal = request.signal;
          return new Promise(() => {});
        },
      },
    },
    evaluateHost: { now: () => new Date(clock.now()), locale: 'en' },
  });
  const promise = rt.actions.dispatchList(
    [{ type: 'operation', name: 'records.save', timeoutMs: 100 }],
    { scope: rt.currentScope(), nodeKey: 'save', trigger: 'press' },
  );
  await flush(20);
  assert.equal(capturedSignal.aborted, false);
  clock.advance(100);
  const result = await promise;
  assert.equal(result.ok, false);
  assert.equal(result.errorList[0].code, 'ACTION_TIMEOUT');
  assert.equal(capturedSignal.aborted, true);
});

test('actions: concurrent callAction invocations get distinct identities and are not deduplicated (M6)', async () => {
  const seen = [];
  const releases = [];
  const executor = new ActionExecutor({
    host: {
      actions: {
        operation: (request) => {
          seen.push(request.descriptor.name);
          return new Promise((resolve) => {
            releases.push(() => resolve({ ok: true, data: request.descriptor.name, errors: {}, errorList: [], effects: [] }));
          });
        },
      },
    },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
    state: { values: {}, meta: { pending: {} }, data: {}, services: {}, permissions: {}, args: {}, initialValues: {} },
  });
  const scope = { values: {}, meta: {}, data: {}, services: {}, permissions: {}, args: {} };
  const first = executor.dispatchCallAction({ type: 'operation', name: 'opA' }, scope);
  await flush(10);
  const second = executor.dispatchCallAction({ type: 'operation', name: 'opB' }, scope);
  await flush(10);
  assert.deepEqual(seen, ['opA', 'opB']);
  for (const release of releases) release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.data, 'opA');
  assert.equal(b.data, 'opB');
});

test('actions: ref handler expression errors are fail-loud and never become ok:false (M7)', async () => {
  const compiled = compileDocument({
    name: 'ref-fail',
    logic: {
      handlers: {
        missingPath: { steps: [{ return: { $expr: 'args.missing' } }] },
        unknownFn: { steps: [{ return: { $expr: 'nosuchFn(values.x)' } }] },
        nested: { steps: [{ callAction: { type: 'ref', ref: 'unknownFn' }, result: 'r' }, { return: { $expr: 'args.r.ok' } }] },
        ok: { steps: [{ return: 1 }] },
      },
      computed: { pure: { steps: [{ return: 1 }] } },
    },
    root: { type: 'ui/button', id: 'b', props: { textKey: 'b.t' } },
  }, { profile: 'web' });
  const emitted = [];
  const rt = new DocumentRuntime(compiled, {
    host: { events: { emit: (event) => emitted.push(event.event) } },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
    initialValues: { x: 1 },
  });
  const ctx = { scope: rt.currentScope(), nodeKey: 'b', trigger: 'press' };

  await assert.rejects(
    rt.actions.dispatchList([{
      type: 'ref',
      ref: 'missingPath',
      onSuccess: [{ type: 'emit', event: 'succ', payload: { $literal: {} } }],
      onError: [{ type: 'emit', event: 'err', payload: { $literal: {} } }],
      onSettled: [{ type: 'emit', event: 'settled', payload: { $literal: {} } }],
    }], ctx),
    (error) => error.code === 'EXPR_PATH_MISSING',
  );
  assert.deepEqual(emitted, []);
  assert.deepEqual(rt.state.meta.pending, {});
  assert.equal(rt.actions.inFlightCount(), 0);

  await assert.rejects(
    rt.actions.dispatchList([{ type: 'ref', ref: 'unknownFn' }], ctx),
    (error) => error.code === 'EXPR_CALL_UNKNOWN_FN',
  );
  await assert.rejects(
    rt.actions.dispatchList([{ type: 'ref', ref: 'nested' }], ctx),
    (error) => error.code === 'EXPR_CALL_UNKNOWN_FN',
  );
  assert.deepEqual(emitted, []);

  const unresolved = await rt.actions.dispatchList([{ type: 'ref', ref: 'nope' }], ctx);
  assert.equal(unresolved.ok, false);
  assert.equal(unresolved.errorList[0].code, 'LOGIC_REF_UNRESOLVED');
  const mismatch = await rt.actions.dispatchList([{ type: 'ref', ref: 'pure' }], ctx);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.errorList[0].code, 'LOGIC_REF_KIND_MISMATCH');
  const ok = await rt.actions.dispatchList([{ type: 'ref', ref: 'ok' }], ctx);
  assert.equal(ok.ok, true);
  assert.equal(ok.data, 1);
});

test('actions: unmount cancels in-flight actions, clears pending and suppresses hooks (B8)', async () => {
  let release = () => {};
  let capturedSignal;
  const emitted = [];
  const compiled = compileDocument(buttonDoc({
    press: [{
      type: 'operation',
      name: 'op',
      onSuccess: [{ type: 'emit', event: 'succ', payload: { $literal: {} } }],
      onError: [{ type: 'emit', event: 'err', payload: { $literal: {} } }],
      onSettled: [{ type: 'emit', event: 'settled', payload: { $literal: {} } }],
    }],
  }), { profile: 'web' });
  const rt = new DocumentRuntime(compiled, {
    host: {
      actions: {
        operation: (request) => {
          capturedSignal = request.signal;
          return new Promise((resolve) => {
            release = () => resolve({ ok: true, data: 1, errors: {}, errorList: [], effects: [] });
          });
        },
      },
      events: { emit: (event) => emitted.push(event.event) },
    },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
  });
  const dispatch = rt.dispatchEvent('save', 'press', onlyDescriptor(compiled, 'press'));
  await flush(20);
  assert.deepEqual(rt.state.meta.pending, { save: true });
  assert.equal(capturedSignal.aborted, false);
  rt.unmount();
  assert.equal(capturedSignal.aborted, true);
  release();
  const result = await dispatch;
  assert.equal(result.ok, false);
  assert.equal(result.errorList[0].code, 'ACTION_CANCELLED');
  await flush(20);
  assert.deepEqual(rt.state.meta.pending, {});
  assert.deepEqual(emitted, []);
  assert.equal(rt.actions.inFlightCount(), 0);
});

test('actions: dispatchEvent binds args.event and args.value per manifest payload (M20)', async () => {
  const compiled = compileDocument({
    name: 'payload-doc',
    root: {
      type: 'ui/card',
      children: [
        {
          type: 'ui/input-text',
          id: 'name',
          props: { name: 'name', labelKey: 'name.label' },
          events: {
            change: [
              { type: 'local', effects: [{ type: 'emit', event: 'changed', payload: { $expr: 'args.event' } }] },
              { type: 'local', effects: [{ type: 'emit', event: 'value', payload: { value: { $expr: 'args.value' } } }] },
            ],
          },
        },
        {
          type: 'ui/button',
          id: 'go',
          props: { textKey: 'go.label' },
          events: {
            press: [
              { type: 'local', effects: [{ type: 'emit', event: 'pressed', payload: { $expr: 'args.event' } }] },
            ],
          },
        },
      ],
    },
  }, { profile: 'web' });
  const emitted = [];
  const rt = new DocumentRuntime(compiled, {
    host: { events: { emit: (event) => emitted.push(event) } },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
  });
  const input = compiled.root.children[0];
  const changeResult = await rt.dispatchEvent('name', 'change', input.events.change, { value: 'Ada', name: 'name' });
  assert.equal(changeResult.ok, true, JSON.stringify(changeResult));
  assert.deepEqual(emitted, [
    { event: 'changed', payload: { value: 'Ada', name: 'name' } },
    { event: 'value', payload: { value: 'Ada' } },
  ]);

  emitted.length = 0;
  const button = compiled.root.children[1];
  const pressResult = await rt.dispatchEvent('go', 'press', button.events.press, { extra: true });
  assert.equal(pressResult.ok, true, JSON.stringify(pressResult));
  assert.deepEqual(emitted, [{ event: 'pressed', payload: { extra: true } }]);

  // `args.value` is absent (EXPR_PATH_MISSING) when the manifest payload does not declare `value`.
  emitted.length = 0;
  const absent = await rt.actions.dispatchList([
    { type: 'local', effects: [{ type: 'emit', event: 'never', payload: { $expr: 'args.value' } }] },
  ], { scope: rt.currentScope({ args: { event: {} } }), nodeKey: 'go', trigger: 'press' });
  assert.equal(absent.ok, false);
  assert.equal(absent.errorList[0].code, 'EXPR_PATH_MISSING');
  assert.deepEqual(emitted, []);
});

test('actions: pending key for an id-less node uses the deterministic structural key (N6)', async () => {
  const compiled = compileDocument({
    name: 't',
    root: {
      type: 'ui/button',
      props: { textKey: 't.save' },
      events: { press: [{ type: 'operation', name: 'op' }] },
    },
  }, { profile: 'web' });
  assert.equal(compiled.root.key, 'ui/button:0');
  let release = () => {};
  const rt = new DocumentRuntime(compiled, {
    host: {
      actions: {
        operation: () => new Promise((resolve) => {
          release = () => resolve({ ok: true, data: null, errors: {}, errorList: [], effects: [] });
        }),
      },
    },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
  });
  const dispatch = rt.dispatchEvent('', 'press', onlyDescriptor(compiled, 'press'));
  await flush(10);
  assert.deepEqual(rt.state.meta.pending, { 'ui/button:0': true });
  release();
  const result = await dispatch;
  assert.equal(result.ok, true);
  assert.deepEqual(rt.state.meta.pending, {});
});

test('actions: dispatchList accepts 64 action items and rejects 65 with UI_LIMIT_EXCEEDED (N7)', async () => {
  const compiled = compileDocument(buttonDoc(), { profile: 'web' });
  const rt = new DocumentRuntime(compiled, {
    host: { events: { emit: () => {} } },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
  });
  const ctx = { scope: rt.currentScope(), nodeKey: 'save', trigger: 'press' };
  const item = () => ({ type: 'local', effects: [{ type: 'emit', event: 'x', payload: { $literal: {} } }] });
  const allowed = await rt.actions.dispatchList(Array.from({ length: 64 }, item), ctx);
  assert.equal(allowed.ok, true, JSON.stringify(allowed));
  const rejected = await rt.actions.dispatchList(Array.from({ length: 65 }, item), ctx);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.errorList[0].code, 'UI_LIMIT_EXCEEDED');
});

test('actions: root barrel re-exports the runtime surface (N3)', async () => {
  const root = await import('../src/index.ts');
  for (const name of [
    'DocumentRuntime',
    'createDocumentRuntime',
    'ActionExecutor',
    'LogicRuntime',
    'executeEffects',
    'evaluatePlanValue',
    'FormRuntime',
    'DataSourceRuntime',
    'OverlayManager',
    'renderSsrDocument',
    'renderSsrDocumentAsync',
    'preloadSsrDataSources',
    'hashContent',
    'sha256Hex',
  ]) {
    assert.equal(typeof root[name], 'function', name);
  }
  assert.equal(typeof root.isJsonValue, 'function');
  assert.equal(typeof root.validateManifest, 'function');
  assert.equal(typeof root.validateComponentManifest, 'function');
});

test('actions: host server errors with forbidden field names never reach meta.errors (R11-F2)', async () => {
  const diagnostics = [];
  const compiled = compileDocument(buttonDoc({
    press: [{ type: 'operation', name: 'records.save' }],
  }), { profile: 'web' });
  const rt = new DocumentRuntime(compiled, {
    host: {
      diagnosticSink: (diagnostic) => diagnostics.push(diagnostic),
      actions: {
        operation: async () => ({
          ok: false,
          data: null,
          errors: {
            'box[__proto__].polluted': 'server.bad',
            'box[constructor].prototype.x': { message: 'm', code: 'C1' },
            x: 'server.x',
          },
          errorList: [
            { code: 'C2', field: 'a[prototype].y', message: 'm2' },
            { code: 'C3', field: 'x', message: 'dup' },
          ],
          effects: [],
        }),
      },
    },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
  });
  const result = await rt.dispatchEvent('save', 'press', onlyDescriptor(compiled, 'press'));
  assert.equal(result.ok, false);
  assert.deepEqual(Object.keys(rt.state.meta.errors), ['x']);
  assert.deepEqual(rt.state.meta.errors.x, { code: 'C3', message: 'dup' });
  assert.equal(diagnostics.filter((diagnostic) => diagnostic.code === 'FORM_PATH_INVALID').length, 3);
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  assert.equal(Object.hasOwn(Object.prototype, 'y'), false);
});
