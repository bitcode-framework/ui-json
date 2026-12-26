import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDocument } from '../src/compiler/index.ts';
import { DocumentRuntime } from '../src/runtime/index.ts';

async function flush(rounds = 200) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function deferredLoader() {
  const calls = [];
  return {
    calls,
    load(request) {
      return new Promise((resolve, reject) => {
        calls.push({ request, resolve, reject, settled: false });
      });
    },
    settleNext(value, isError = false) {
      const call = calls.find((item) => !item.settled);
      assert.ok(call, 'expected a pending host load');
      call.settled = true;
      if (isError) call.reject(value);
      else call.resolve(value);
    },
  };
}

function ordersDocument(extra) {
  return compileDocument({
    name: 'orders-page',
    root: { type: 'ui/list', props: { textKey: 'orders.title' } },
    dataSources: { orders: { source: 'values.query', ...(extra ?? {}) } },
  }, { profile: 'web' });
}

test('data-sources: mount loads, success stores data, hooks run in lifecycle order', async () => {
  const labels = [];
  const loader = deferredLoader();
  const rt = new DocumentRuntime(ordersDocument({
    onStart: [{ type: 'setMeta', path: 'meta.ui', meta: { $literal: { loading: true } } }],
    onSuccess: [{ type: 'setMeta', path: 'meta.ui', meta: { $literal: { loaded: true } } }],
    onSettled: [{ type: 'setMeta', path: 'meta.ui', meta: { $literal: { loading: false } } }],
  }), {
    host: { dataSources: loader },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
    initialValues: { query: 'open' },
    dataSourceHookObserver: (key, hook) => labels.push(`${key}:${hook}`),
  });
  void rt.mount().catch(() => undefined);
  await flush();
  assert.equal(loader.calls.length, 1);
  assert.equal(rt.dataSources.metaFor('orders').status, 'loading');
  loader.settleNext([{ id: '1' }]);
  await flush();
  const meta = rt.dataSources.metaFor('orders');
  assert.equal(meta.status, 'success');
  assert.equal(meta.requestId, 1);
  assert.deepEqual(rt.dataSources.dataFor('orders'), [{ id: '1' }]);
  assert.deepEqual(labels, ['orders:onStart', 'orders:onSuccess', 'orders:onSettled']);
});

test('data-sources: superseded attempt resolves are discarded (stale race)', async () => {
  const loader = deferredLoader();
  const rt = new DocumentRuntime(ordersDocument(), {
    host: { dataSources: loader },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
    initialValues: { query: 'open' },
  });
  void rt.mount().catch(() => undefined);
  await flush();
  rt.state.values.query = 'closed';
  void rt.dataSources.refresh('orders').catch(() => undefined);
  await flush();
  assert.equal(loader.calls.length, 2);
  loader.settleNext([{ id: 'stale' }]);
  await flush();
  assert.equal(rt.dataSources.metaFor('orders').status, 'loading');
  loader.settleNext([{ id: 'fresh' }]);
  await flush();
  assert.deepEqual(rt.dataSources.dataFor('orders'), [{ id: 'fresh' }]);
  assert.equal(rt.dataSources.metaFor('orders').requestId, 2);
});

test('data-sources: kind mismatch settles to DATA_SOURCE_KIND_INVALID error status', async () => {
  const loader = deferredLoader();
  const rt = new DocumentRuntime(ordersDocument(), {
    host: { dataSources: loader },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
    initialValues: { query: 'open' },
  });
  rt.dataSources.register({ key: 'orders', source: 'values.query', kind: 'list' });
  void rt.mount().catch(() => undefined);
  await flush();
  loader.settleNext({ not: 'array' });
  await flush();
  const meta = rt.dataSources.metaFor('orders');
  assert.equal(meta.status, 'error');
  assert.equal(meta.error.code, 'DATA_SOURCE_KIND_INVALID');
});

test('data-sources: rejection settles to error status with the host code', async () => {
  const loader = deferredLoader();
  const rt = new DocumentRuntime(ordersDocument(), {
    host: { dataSources: loader },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
    initialValues: { query: 'open' },
  });
  void rt.mount().catch(() => undefined);
  await flush();
  loader.settleNext(Object.assign(new Error('boom'), { code: 'HOST_DOWN' }), true);
  await flush();
  const meta = rt.dataSources.metaFor('orders');
  assert.equal(meta.status, 'error');
  assert.equal(meta.error.code, 'HOST_DOWN');
});

test('data-sources: when=false never reaches the host loader', async () => {
  const loader = deferredLoader();
  const rt = new DocumentRuntime(ordersDocument({ when: 'false' }), {
    host: { dataSources: loader },
    evaluateHost: { now: () => new Date(0), locale: 'en' },
    initialValues: { query: 'open' },
  });
  await rt.mount();
  await flush();
  assert.equal(loader.calls.length, 0);
  assert.equal(rt.dataSources.metaFor('orders').status, 'idle');
});

test('ssr: escaping, heading level, bound input value and error fallback', async () => {
  const { renderSsrDocument } = await import('../src/runtime/index.ts');
  const ok = compileDocument({
    name: 'esc',
    root: {
      type: 'ui/card',
      children: [
        { type: 'ui/heading', props: { textKey: 'h.t', headingLevel: 2 } },
        { type: 'ui/text', props: { text: 'Hello <World> & "all"' } },
        { type: 'ui/input-text', id: 'inp', props: { name: 'customer', value: { $bind: 'values.customer' }, labelKey: 'f.c' } },
      ],
    },
  }, { profile: 'web-ssr' });
  const rendered = renderSsrDocument(ok, {
    scope: { values: { customer: 'A"B<C>' }, meta: { locale: 'en', dir: 'ltr' } },
    clock: 0,
  });
  assert.equal(rendered.status, 200);
  assert.ok(rendered.html.includes('<h2 data-bc="ui/heading" data-heading-level="2">h.t</h2>'));
  assert.ok(rendered.html.includes('Hello &lt;World&gt; &amp; &quot;all&quot;'));
  assert.ok(rendered.html.includes('value="A&quot;B&lt;C&gt;"'));
  assert.ok(rendered.html.includes('data-bc-hydration'));

  const bad = compileDocument({
    name: 'bad',
    root: { type: 'ui/text', props: { text: { $expr: 'nosuchFn(values.x)' } } },
  }, { profile: 'web-ssr' });
  const failed = renderSsrDocument(bad, { scope: { values: { x: 1 }, meta: {} }, clock: 0 });
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.diagnostics.map((d) => d.code).sort(), ['EXPR_CALL_UNKNOWN_FN', 'SSR_RENDER_ERROR']);
});
