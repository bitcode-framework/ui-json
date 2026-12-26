import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDocument } from '../src/compiler/index.ts';
import { DocumentRuntime } from '../src/runtime/index.ts';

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
