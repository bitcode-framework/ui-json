import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDocument } from '../src/compiler/index.ts';
import {
  preloadSsrDataSources,
  renderSsrDocument,
  renderSsrDocumentAsync,
} from '../src/runtime/index.ts';

function pageDocument(extra = {}) {
  return {
    name: 'page',
    root: { type: 'ui/card', children: [{ type: 'ui/text', props: { textKey: 'page.title' } }] },
    ...extra,
  };
}

function simpleSsrDocument(extra = {}) {
  return compileDocument(pageDocument(extra), { profile: 'web-ssr' });
}

test('ssr: success emits the full html/head/body skeleton with real head markup and escaping (B5)', () => {
  const compiled = simpleSsrDocument();
  const result = renderSsrDocument(compiled, {
    scope: { values: {}, meta: { locale: 'id', dir: 'rtl' } },
    head: {
      title: { text: 'Hello <World>' },
      meta: {
        description: 'A & B',
        canonical: 'https://example.test/p?a=1&b=2',
        robots: 'noindex',
      },
      openGraph: { title: 'OG <title>' },
      twitter: { card: 'summary' },
      jsonLd: { name: '</script><x>' },
    },
    clock: 0,
  });
  assert.equal(result.status, 200);
  assert.ok(result.html.startsWith('<html lang="id" dir="rtl"><head>'));
  assert.ok(result.html.includes('</head><body>'));
  assert.ok(result.html.endsWith('</body></html>'));
  assert.ok(result.html.includes('<title>Hello &lt;World&gt;</title>'));
  assert.ok(result.html.includes('<meta name="description" content="A &amp; B">'));
  assert.ok(result.html.includes('<link rel="canonical" href="https://example.test/p?a=1&amp;b=2">'));
  assert.ok(result.html.includes('<meta name="robots" content="noindex">'));
  assert.ok(result.html.includes('<meta property="og:title" content="OG &lt;title&gt;">'));
  assert.ok(result.html.includes('<meta name="twitter:card" content="summary">'));
  assert.ok(result.html.includes('<script type="application/ld+json">{"name":"\\u003c/script>\\u003cx>"}</script>'));
  assert.equal(result.html.includes('<!--head:'), false);
  assert.ok(result.html.includes('<script type="application/json" data-bc-hydration>'));
});

test('ssr: render errors still emit the full skeleton with the diagnostic fallback (B5)', () => {
  const compiled = compileDocument({
    name: 'bad',
    root: { type: 'ui/text', props: { text: { $expr: 'nosuchFn(values.x)' } } },
  }, { profile: 'web-ssr' });
  const result = renderSsrDocument(compiled, { scope: { values: { x: 1 } }, clock: 0 });
  assert.equal(result.status, 500);
  assert.ok(result.html.startsWith('<html lang="en" dir="ltr"><head></head><body>'));
  assert.ok(result.html.includes('role="alert"'));
  assert.ok(result.html.includes('data-bc-error="EXPR_CALL_UNKNOWN_FN"'));
  assert.ok(result.html.includes('data-bc-hydration'));
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code).sort(),
    ['EXPR_CALL_UNKNOWN_FN', 'SSR_RENDER_ERROR'],
  );
});

test('ssr: status mapping covers 302/303/403/404/500/503 and precedence (B6)', () => {
  const compiled = simpleSsrDocument();
  const scope = { values: {}, meta: {} };
  const render = (options) => renderSsrDocument(compiled, { scope, clock: 0, ...options });

  const redirect = render({ redirect: { location: '/login' } });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.location, '/login');
  assert.equal(redirect.html, '');

  const redirectReplace = render({ redirect: { location: '/next', replace: true } });
  assert.equal(redirectReplace.status, 303);
  assert.equal(redirectReplace.location, '/next');
  assert.equal(redirectReplace.html, '');

  const routeRedirect = render({ route: { path: '/x', redirect: { location: '/route-login' } } });
  assert.equal(routeRedirect.status, 302);
  assert.equal(routeRedirect.location, '/route-login');

  assert.equal(render({ guardTimeout: true }).status, 503);
  assert.equal(render({ route: { path: '/x', guardTimeout: true } }).status, 503);
  assert.equal(render({ error: true }).status, 500);
  assert.equal(render({ forbidden: true }).status, 403);
  assert.equal(render({ route: { path: '/x', forbidden: true } }).status, 403);
  assert.equal(render({ notFound: true }).status, 404);
  assert.equal(render({ route: { path: '/x', notFound: true } }).status, 404);
  assert.equal(render({ status: 404 }).status, 404);
  assert.equal(render({ route: { path: '/x', status: 403 } }).status, 403);

  const redirectWins = render({
    redirect: { location: '/first' },
    guardTimeout: true,
    error: true,
    forbidden: true,
    notFound: true,
    status: 404,
  });
  assert.equal(redirectWins.status, 302);
  assert.equal(render({ guardTimeout: true, error: true, forbidden: true, notFound: true }).status, 503);
  assert.equal(render({ error: true, forbidden: true, notFound: true }).status, 500);
  assert.equal(render({ forbidden: true, notFound: true }).status, 403);
  assert.equal(render({ notFound: true, status: 500 }).status, 404);

  const notFoundHtml = render({ notFound: true }).html;
  assert.ok(notFoundHtml.startsWith('<html lang="en" dir="ltr"><head></head><body>'));
});

test('ssr: async preload loads ssr/both sources, skips client, keeps hooks inert and seeds snapshot (B7)', async () => {
  const compiled = compileDocument(pageDocument({
    dataSources: {
      orders: {
        source: 'orders.list',
        params: { q: { $expr: 'values.query' } },
        onStart: [{ type: 'setValue', path: 'values.hookRan', value: 'onStart' }],
        onSuccess: [{ type: 'setValue', path: 'values.hookRan', value: 'onSuccess' }],
      },
      preloaded: {
        source: 'values.pre',
        params: { id: { $expr: 'values.id' } },
      },
      clientOnly: { source: 'values.client' },
    },
  }), {
    profile: 'web-ssr',
    routeRequirements: {
      dataSources: [{ key: 'routeData', routeId: 'r1', preload: 'both', source: 'route.source' }],
    },
  });

  const calls = [];
  const loader = {
    load: async (request) => {
      calls.push({ key: request.key, source: request.source, params: request.params });
      if (request.key === 'orders') return [{ id: 'o1' }];
      if (request.key === 'preloaded') return { id: request.params.id };
      if (request.key === 'routeData') return ['route'];
      return ['client'];
    },
  };

  const result = await renderSsrDocumentAsync(compiled, {
    scope: {
      values: { query: 'open', id: 'p1' },
      permissions: {
        allowedValueFields: ['query', 'id', 'hookRan'],
        allowedDataKeys: ['orders', 'preloaded', 'clientOnly', 'routeData'],
      },
    },
    preload: {
      loader,
      preload: { clientOnly: 'client' },
    },
    clock: 0,
  });

  assert.deepEqual(calls.map((call) => call.key), ['orders', 'preloaded', 'routeData']);
  assert.deepEqual(calls[0].params, { q: 'open' });
  assert.deepEqual(calls[1].params, { id: 'p1' });
  assert.equal(result.snapshot.data.orders[0].id, 'o1');
  assert.deepEqual(result.snapshot.data.preloaded, { id: 'p1' });
  assert.deepEqual(result.snapshot.data.routeData, ['route']);
  assert.equal(result.snapshot.data.clientOnly, null);
  assert.equal(result.snapshot.meta.data.orders.status, 'success');
  assert.equal(result.snapshot.meta.data.clientOnly.status, 'idle');
  assert.equal(result.snapshot.values.hookRan, undefined, 'hooks are inert during SSR preload');
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.status, 200);
  assert.ok(result.html.includes('<script type="application/json" data-bc-hydration>'));
});

test('ssr: preload maps loader rejection and permission denial into diagnostics and error meta (B7)', async () => {
  const compiled = simpleSsrDocument({
    dataSources: {
      orders: { source: 'orders.list' },
      secret: { source: 'secret.list' },
    },
  });

  const calls = [];
  const preloaded = await preloadSsrDataSources(compiled, {
    loader: {
      load: async (request) => {
        calls.push(request.key);
        if (request.key === 'orders') throw Object.assign(new Error('down'), { code: 'HOST_DOWN' });
        return ['ok'];
      },
    },
    canLoadSource: (_source, key) => key !== 'secret',
  });
  assert.deepEqual(calls, ['orders']);
  assert.equal(preloaded.preloadedData.orders, null);
  assert.equal(preloaded.preloadedMetaData.orders.status, 'error');
  assert.equal(preloaded.preloadedMetaData.orders.error.code, 'HOST_DOWN');
  assert.equal(preloaded.preloadedData.secret, null);
  assert.equal(preloaded.preloadedMetaData.secret.status, 'error');
  assert.equal(preloaded.preloadedMetaData.secret.error.code, 'EXPR_PATH_UNAUTHORIZED');
  assert.deepEqual(
    preloaded.diagnostics.map((diagnostic) => diagnostic.code).sort(),
    ['EXPR_PATH_UNAUTHORIZED', 'HOST_DOWN'],
  );

  const rendered = await renderSsrDocumentAsync(compiled, {
    preload: {
      loader: {
        load: async () => {
          throw Object.assign(new Error('down'), { code: 'HOST_DOWN' });
        },
      },
      canLoadSource: (_source, key) => key !== 'secret',
    },
    clock: 0,
  });
  assert.equal(rendered.snapshot.data.orders, null);
  assert.equal(rendered.snapshot.meta.data.orders.status, 'error');
  assert.ok(rendered.diagnostics.some((diagnostic) => diagnostic.code === 'HOST_DOWN'));
  assert.ok(rendered.diagnostics.some((diagnostic) => diagnostic.code === 'EXPR_PATH_UNAUTHORIZED'));
});

test('ssr: base layer stays inline, state layers emit a deterministic data-ui-key stylesheet (F1)', () => {
  const compiled = compileDocument({
    name: 'styled',
    root: {
      type: 'ui/card',
      children: [{
        type: 'ui/text',
        props: { textKey: 'x.t' },
        style: { padding: 16, gap: 8, states: { hover: { padding: 32 } } },
      }],
    },
  }, { profile: 'web-ssr' });
  const result = renderSsrDocument(compiled, { scope: { values: {} }, clock: 0 });
  assert.ok(result.html.includes('<div data-bc="ui/text" data-ui-key="ui/text:1" style="padding:16;gap:8">x.t</div>'));
  assert.equal(result.html.includes('states'), false, 'layer keys never leak into inline CSS');
  assert.ok(result.html.includes('<style data-bc-styles>'));
  assert.ok(result.html.includes('[data-ui-key="ui/text:1"]:hover{padding:32}'));
  assert.ok(result.html.includes('</style></head><body>'));
  const again = renderSsrDocument(compiled, { scope: { values: {} }, clock: 0 });
  assert.equal(again.html, result.html, 'SSR stylesheet is deterministic');
});

test('ssr: layer-only style emits no invalid inline CSS and only a stylesheet rule (F1)', () => {
  const compiled = compileDocument({
    name: 'layer-only',
    root: {
      type: 'ui/card',
      children: [{ type: 'ui/text', props: { text: 'x' }, style: { states: { hover: { gap: 4 } } } }],
    },
  }, { profile: 'web-ssr' });
  const result = renderSsrDocument(compiled, { scope: { values: {} }, clock: 0 });
  assert.ok(result.html.includes('<div data-bc="ui/text" data-ui-key="ui/text:1">x</div>'));
  assert.equal(result.html.includes('states-hover'), false);
  assert.equal(result.html.includes('style="states'), false);
  assert.ok(result.html.includes('[data-ui-key="ui/text:1"]:hover{gap:4}'));
});

test('ssr: emits states, breakpoints, container queries, transition, keyframes and prefers-reduced-motion CSS (F1)', () => {
  const compiled = compileDocument({
    name: 'all-layers',
    root: {
      type: 'ui/card',
      id: 'c',
      style: {
        padding: 16,
        container: { name: 'card', type: 'inline-size' },
        states: { hover: { padding: 24 }, focus: { gap: 4 } },
        breakpoints: { md: { padding: 32 }, sm: { padding: 20 } },
        containerBreakpoints: { sm: { padding: 20 } },
        transition: { properties: ['padding'], duration: 200, easing: 'ease', reducedMotion: 'disable' },
        animation: { name: 'fadeIn', duration: 300, reducedMotion: 'disable' },
      },
      children: [{ type: 'ui/text', props: { text: 'x' }, style: { animation: { name: 'spin', duration: 100, iterations: 'infinite', reducedMotion: 'ignore' } } }],
    },
  }, { profile: 'web-ssr' });
  const result = renderSsrDocument(compiled, { scope: { values: {} }, clock: 0 });
  const html = result.html;
  // Base layer + container declaration inline; document id is never a selector.
  assert.ok(html.includes('style="padding:16;container-type:inline-size;container-name:card"'));
  assert.ok(html.includes('data-ui-key="ui/card:0"'));
  // States keyed by data-ui-key in closed state order.
  assert.ok(html.includes('[data-ui-key="ui/card:0"]:hover{padding:24}'));
  assert.ok(html.includes('[data-ui-key="ui/card:0"]:focus{gap:4}'));
  assert.equal(html.includes('#c'), false, 'state selectors never use the DOM id');
  // Breakpoints ascending sm -> md.
  const smIndex = html.indexOf('@media (min-width: 640px){[data-ui-key="ui/card:0"]{padding:20}}');
  const mdIndex = html.indexOf('@media (min-width: 768px){[data-ui-key="ui/card:0"]{padding:32}}');
  assert.ok(smIndex >= 0 && mdIndex > smIndex, 'breakpoints emit ascending @media rules');
  // Container query + keyframes + reduced-motion wrappers.
  assert.ok(html.includes('@container card (min-width: 640px){[data-ui-key="ui/card:0"]{padding:20}}'));
  assert.ok(html.includes('@keyframes ui-fadeIn{from{opacity:0}to{opacity:1}}'));
  assert.ok(html.includes('@keyframes ui-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}'));
  assert.ok(html.includes('@media (prefers-reduced-motion: no-preference){[data-ui-key="ui/card:0"]{transition-property:padding;transition-duration:200ms;transition-timing-function:ease;transition-delay:0ms}}'));
  assert.ok(html.includes('@media (prefers-reduced-motion: no-preference){[data-ui-key="ui/card:0"]{animation:ui-fadeIn 300ms ease 0ms 1 normal}}'));
  // reducedMotion: "ignore" emits the animation without the media wrapper.
  assert.ok(html.includes('[data-ui-key="ui/text:1"]{animation:ui-spin 100ms ease 0ms infinite normal}'));
  assert.equal(html.includes('prefers-reduced-motion: no-preference){[data-ui-key="ui/text:1"]'), false);
  // Style block sits in <head> before the body; multiple state rules were emitted.
  assert.ok(html.startsWith('<html lang="en" dir="ltr"><head><style data-bc-styles>'));
});

test('ssr: token style values map to deterministic CSS custom properties (F1)', () => {
  const compiled = compileDocument({
    name: 'tokens',
    root: { type: 'ui/card', style: { padding: { $token: 'space.4' }, color: { $token: 'color.foreground' } } },
  }, { profile: 'web-ssr', tokens: ['space.4', 'color.foreground'] });
  const result = renderSsrDocument(compiled, { scope: { values: {} }, clock: 0 });
  assert.ok(result.html.includes('style="padding:var(--ui-space-4);color:var(--ui-color-foreground)"'));
});

test('ssr: preload enforces permissions.allowedDataKeys and composes with canLoadSource (F4)', async () => {
  const compiled = simpleSsrDocument({
    dataSources: {
      orders: { source: 'orders.list' },
      secret: { source: 'secret.list' },
    },
  });
  let calls = 0;
  const denied = await preloadSsrDataSources(compiled, {
    scope: { values: {}, meta: {}, data: {}, permissions: { allowedDataKeys: [] } },
    loader: { load: async () => { calls += 1; return []; } },
  });
  assert.equal(calls, 0, 'loader is never called when allowedDataKeys denies the key');
  assert.equal(denied.preloadedData.orders, null);
  assert.equal(denied.preloadedMetaData.orders.status, 'error');
  assert.equal(denied.preloadedMetaData.orders.error.code, 'EXPR_PATH_UNAUTHORIZED');
  assert.ok(denied.diagnostics.some((diagnostic) => diagnostic.code === 'EXPR_PATH_UNAUTHORIZED'));

  // allowedDataKeys allows a subset; canLoadSource is AND-composed (either denial wins).
  calls = 0;
  const subset = await preloadSsrDataSources(compiled, {
    scope: { values: {}, meta: {}, data: {}, permissions: { allowedDataKeys: ['orders', 'secret'] } },
    loader: { load: async (request) => { calls += 1; return [request.key]; } },
    canLoadSource: (_source, key) => key !== 'secret',
  });
  assert.equal(calls, 1);
  assert.deepEqual(subset.preloadedData.orders, ['orders']);
  assert.equal(subset.preloadedMetaData.secret.status, 'error');
  assert.equal(subset.preloadedMetaData.secret.error.code, 'EXPR_PATH_UNAUTHORIZED');

  calls = 0;
  const mixed = await preloadSsrDataSources(compiled, {
    scope: { values: {}, meta: {}, data: {}, permissions: { allowedDataKeys: ['orders'] } },
    loader: { load: async () => { calls += 1; return []; } },
    canLoadSource: () => true,
  });
  assert.equal(calls, 1);
  assert.equal(mixed.preloadedMetaData.orders.status, 'success');
  assert.equal(mixed.preloadedMetaData.secret.status, 'error');
  assert.equal(mixed.preloadedMetaData.secret.error.code, 'EXPR_PATH_UNAUTHORIZED');

  // Async SSR entry point leaks no denied payload into the hydration snapshot.
  const rendered = await renderSsrDocumentAsync(compiled, {
    scope: { values: {}, meta: { locale: 'en', dir: 'ltr' }, permissions: { allowedDataKeys: [] } },
    preload: { loader: { load: async () => [1] } },
    clock: 0,
  });
  assert.equal(rendered.snapshot.data.orders, null);
  assert.equal(rendered.snapshot.data.secret, null);
  assert.ok(rendered.diagnostics.some((diagnostic) => diagnostic.code === 'EXPR_PATH_UNAUTHORIZED'));
});
