import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compileDocument } from '../src/compiler/index.ts';
import {
  HYDRATION_ISLAND_ATTR,
  HYDRATION_STATE_ATTR,
  HYDRATION_STATE_PREFIX,
  DEFAULT_ROUTE_PREFIX,
  buildPreloadPolicy,
  codegenDiagnosticToDiagnostic,
  createUiJsonNitroHandler,
  createUiJsonNuxtModule,
  createUiJsonSsrHandler,
  documentNameFromPath,
  hydrationStateKey,
  loadCompiledDocument,
  readHydrationIsland,
  resolveNuxtCodegenDirs,
  splitRequestPath,
  toUseHeadInput,
  uiJsonNuxtModule,
  useUiJsonDocument,
} from '../packages/nuxt/src/index.ts';
import { generateUiJsonWrappers } from '../packages/web/src/index.ts';
import { UI_JSON_VITE_PLUGIN_NAME } from '../packages/web/src/vite.ts';

function project(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ui-json-nuxt-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'src', 'ui'), { recursive: true });
  return dir;
}

function writeDoc(dir, name, content) {
  const file = path.join(dir, 'src', 'ui', `${name}.json`);
  writeFileSync(file, `${JSON.stringify(content, null, 2)}\n`, 'utf8');
  return file;
}

function writeCompiled(dir, name, document, options = {}) {
  const outDir = path.join(dir, 'src', 'generated', 'ui', name);
  mkdirSync(outDir, { recursive: true });
  const compiled = compileDocument(document, { profile: 'web-ssr', ...options });
  writeFileSync(path.join(outDir, 'compiled.json'), `${JSON.stringify(compiled, null, 2)}\n`, 'utf8');
  return path.join(outDir, 'compiled.json');
}

const PAGE_DOC = {
  name: 'page',
  inputs: { title: { type: 'string', default: 'Hello' } },
  state: { greeting: 'Hi' },
  root: {
    type: 'ui/card',
    children: [
      { type: 'ui/heading', props: { text: { $expr: 'args.title' } } },
      { type: 'ui/text', props: { text: { $expr: 'values.greeting' } } },
    ],
  },
};

const SAFE_DOC = {
  name: 'safe',
  state: { note: 'before </script><script>alert(1)</script> after' },
  root: { type: 'ui/text', props: { text: { $expr: 'values.note' } } },
};

const ORDER_DOC = {
  name: 'order',
  root: { type: 'ui/text', props: { text: { $expr: 'args.orderId' } } },
};

const SIMPLE_DOC = {
  name: 'simple',
  root: { type: 'ui/text', props: { textKey: 'simple.title' } },
};

function setupProject(t, docs = { page: PAGE_DOC, safe: SAFE_DOC, order: ORDER_DOC, simple: SIMPLE_DOC }) {
  const dir = project(t);
  for (const [name, doc] of Object.entries(docs)) writeDoc(dir, name, doc);
  const result = generateUiJsonWrappers({ cwd: dir });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  return dir;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

test('nuxt helpers: hydration state key, request path splitting, document name extraction and route prefixes', () => {
  assert.equal(HYDRATION_STATE_PREFIX, 'ui-json:');
  assert.equal(DEFAULT_ROUTE_PREFIX, '/_ui-json');
  assert.equal(hydrationStateKey('page'), 'ui-json:page');
  assert.equal(hydrationStateKey('sales/order'), 'ui-json:sales/order');

  assert.deepEqual(splitRequestPath('/_ui-json/page?a=1&a=2&b=two'), {
    pathname: '/_ui-json/page',
    query: { a: '2', b: 'two' },
  });
  assert.deepEqual(splitRequestPath(''), { pathname: '/', query: {} });

  assert.equal(documentNameFromPath('/_ui-json/page'), 'page');
  assert.equal(documentNameFromPath('/_ui-json/page/extra'), 'page');
  assert.equal(documentNameFromPath('/_ui-json/my%20page'), 'my page');
  assert.equal(documentNameFromPath('/_ui-json'), null);
  assert.equal(documentNameFromPath('/_ui-json/'), null);
  assert.equal(documentNameFromPath('/other/page'), null);
  assert.equal(documentNameFromPath('/x/page', '/x'), 'page');
  assert.equal(documentNameFromPath('/x/page', '/x/'), 'page');
});

test('nuxt helpers: toUseHeadInput maps the router head descriptor into Nuxt useHead input', () => {
  const head = {
    title: { key: 'page.title' },
    description: 'Page description',
    canonical: 'https://example.test/page',
    robots: 'index,follow',
    openGraph: { title: 'OG title', type: 'article' },
    twitter: { card: 'summary', creator: '@demo' },
    jsonLd: { '@type': 'WebPage', name: 'Page' },
    lang: 'id',
    dir: 'rtl',
  };
  const input = toUseHeadInput(head, (key) => `T:${key}`);
  assert.equal(input.title, 'T:page.title');
  assert.deepEqual(input.meta, [
    { name: 'description', content: 'Page description' },
    { name: 'robots', content: 'index,follow' },
    { property: 'og:title', content: 'OG title' },
    { property: 'og:type', content: 'article' },
    { name: 'twitter:card', content: 'summary' },
    { name: 'twitter:creator', content: '@demo' },
  ]);
  assert.deepEqual(input.link, [{ rel: 'canonical', href: 'https://example.test/page' }]);
  assert.deepEqual(input.script, [
    { type: 'application/ld+json', innerHTML: JSON.stringify({ '@type': 'WebPage', name: 'Page' }) },
  ]);
  assert.deepEqual(input.htmlAttrs, { lang: 'id', dir: 'rtl' });
  assert.deepEqual(toUseHeadInput(null), {});
  assert.deepEqual(toUseHeadInput({}), {});
  assert.deepEqual(toUseHeadInput({ dir: 'auto' }), {});
});

test('nuxt helpers: toUseHeadInput escapes JSON-LD so it cannot close the script element', () => {
  const jsonLd = { '@type': 'WebPage', name: '</script><script>alert(1)</script>' };
  const input = toUseHeadInput({ jsonLd });
  const serialized = JSON.stringify(input);
  assert.equal(serialized.includes('</script'), false);
  assert.equal(serialized.includes('\\u003c'), true);
  assert.equal(input.script[0].type, 'application/ld+json');
  assert.deepEqual(JSON.parse(input.script[0].innerHTML), jsonLd);
});

test('nuxt helpers: codegenDiagnosticToDiagnostic keeps code/severity and appends file positions', () => {
  const plain = codegenDiagnosticToDiagnostic({
    code: 'UI_TOOLING_ENVELOPE_INVALID',
    severity: 'error',
    message: 'bad envelope',
    file: '/tmp/ui-json.workspace.json',
  });
  assert.deepEqual(plain, {
    code: 'UI_TOOLING_ENVELOPE_INVALID',
    severity: 'error',
    message: 'bad envelope',
    path: '/tmp/ui-json.workspace.json',
  });

  const positioned = codegenDiagnosticToDiagnostic({
    code: 'UI_MANIFEST_INVALID',
    severity: 'warning',
    message: 'bad manifest',
    file: '/tmp/config.json',
    line: 3,
    column: 7,
    path: 'inputs.title',
  });
  assert.deepEqual(positioned, {
    code: 'UI_MANIFEST_INVALID',
    severity: 'warning',
    message: 'bad manifest (/tmp/config.json:3:7)',
    path: 'inputs.title',
  });
});

test('nuxt helpers: resolveNuxtCodegenDirs is workspace aware and buildPreloadPolicy reads route requirements', (t) => {
  const dir = project(t);
  writeFileSync(
    path.join(dir, 'ui-json.workspace.json'),
    JSON.stringify({ uiJson: { edition: 'v1', codegen: { outDir: 'custom/out' } } }),
    'utf8',
  );
  const resolved = resolveNuxtCodegenDirs({ cwd: dir });
  assert.equal(resolved.outDir, path.join(dir, 'custom', 'out'));
  assert.deepEqual(resolved.diagnostics, []);

  const explicit = resolveNuxtCodegenDirs({ cwd: dir, codegenOutDir: 'override/out' });
  assert.equal(explicit.outDir, path.join(dir, 'override', 'out'));

  const compiled = compileDocument(SIMPLE_DOC, {
    profile: 'web-ssr',
    routeRequirements: {
      dataSources: [
        { key: 'orders', routeId: 'r1', preload: 'ssr', source: 'orders.list' },
        { key: 'products', routeId: 'r2', preload: 'client', source: 'products.list' },
        { key: 'mixed', routeId: 'r3', preload: 'both', source: 'mixed.list' },
      ],
    },
  });
  assert.deepEqual(buildPreloadPolicy(compiled), { orders: 'ssr', products: 'client', mixed: 'both' });
});

// ---------------------------------------------------------------------------
// Codegen output loading
// ---------------------------------------------------------------------------

test('loadCompiledDocument loads generated compiled documents and fails loud on missing, unsafe or invalid files', (t) => {
  const dir = setupProject(t);

  const loaded = loadCompiledDocument('page', { cwd: dir });
  assert.equal(loaded.ok, true);
  assert.deepEqual(loaded.diagnostics, []);
  assert.equal(loaded.compiled.document.name, 'page');
  assert.equal(loaded.file, path.join(dir, 'src', 'generated', 'ui', 'page', 'compiled.json'));

  const missing = loadCompiledDocument('missing', { cwd: dir });
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.diagnostics.map((d) => d.code), ['UI_NUXT_DOCUMENT_NOT_FOUND']);
  assert.equal(missing.compiled, null);
  assert.equal(missing.file, null);

  for (const unsafe of ['../page', 'a/b', '', '.hidden']) {
    const invalid = loadCompiledDocument(unsafe, { cwd: dir });
    assert.equal(invalid.ok, false, `${unsafe} must be rejected`);
    assert.ok(invalid.diagnostics.some((d) => d.code === 'UI_NUXT_DOCUMENT_NAME_INVALID'));
    assert.equal(invalid.compiled, null);
  }
  // Dots are legal inside a document name; a missing file is a not-found diagnostic.
  const dotted = loadCompiledDocument('page.json', { cwd: dir });
  assert.equal(dotted.ok, false);
  assert.deepEqual(dotted.diagnostics.map((d) => d.code), ['UI_NUXT_DOCUMENT_NOT_FOUND']);

  const badJsonDir = path.join(dir, 'src', 'generated', 'ui', 'bad-json');
  mkdirSync(badJsonDir, { recursive: true });
  writeFileSync(path.join(badJsonDir, 'compiled.json'), '{ not json', 'utf8');
  const badJson = loadCompiledDocument('bad-json', { cwd: dir });
  assert.equal(badJson.ok, false);
  assert.deepEqual(badJson.diagnostics.map((d) => d.code), ['UI_NUXT_DOCUMENT_INVALID']);

  const wrongShapeDir = path.join(dir, 'src', 'generated', 'ui', 'wrong-shape');
  mkdirSync(wrongShapeDir, { recursive: true });
  writeFileSync(path.join(wrongShapeDir, 'compiled.json'), JSON.stringify({ hello: 'world' }), 'utf8');
  const wrongShape = loadCompiledDocument('wrong-shape', { cwd: dir });
  assert.equal(wrongShape.ok, false);
  assert.deepEqual(wrongShape.diagnostics.map((d) => d.code), ['UI_NUXT_DOCUMENT_INVALID']);
});

// ---------------------------------------------------------------------------
// SSR handler
// ---------------------------------------------------------------------------

test('SSR handler renders compiled documents with safe hydration island, useHead and stable response shape', async (t) => {
  const dir = setupProject(t);
  const handle = createUiJsonSsrHandler({ cwd: dir });

  const response = await handle({
    path: '/_ui-json/page?title=Ignored',
    scope: { args: { title: 'Welcome' }, values: { greeting: 'Hi' }, meta: { locale: 'id', dir: 'rtl' } },
    head: {
      title: 'Page title',
      description: 'Page description',
      canonical: 'https://example.test/page',
      robots: 'noindex,follow',
      openGraph: { title: 'OG' },
      twitter: { card: 'summary' },
      jsonLd: { '@type': 'WebPage' },
      lang: 'id',
      dir: 'rtl',
    },
    translate: (key) => `T:${key}`,
  });

  assert.equal(response.ok, true, JSON.stringify(response.diagnostics));
  assert.equal(response.documentName, 'page');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(response.body, response.html);
  assert.ok(response.html.startsWith('<html lang="id" dir="rtl"><head>'));
  assert.ok(response.html.includes('Welcome'));
  assert.ok(response.html.includes('Hi'));
  assert.equal(response.plan.profile, 'web-ssr');
  assert.equal(response.compiledPath, path.join(dir, 'src', 'generated', 'ui', 'page', 'compiled.json'));

  assert.equal(response.hydration.stateKey, 'ui-json:page');
  assert.equal(response.hydration.snapshot.values.greeting, 'Hi');
  assert.equal(response.hydration.payloadText, response.hydration.snapshotText);
  assert.ok(
    response.hydration.islandHtml.startsWith(
      `<script type="application/json" id="ui-json:page" ${HYDRATION_STATE_ATTR}="ui-json:page">`,
    ),
  );
  assert.ok(response.hydration.islandHtml.endsWith('</script>'));
  assert.ok(response.hydration.islandHtml.includes(response.hydration.payloadText));

  assert.deepEqual(response.useHead, {
    title: 'Page title',
    meta: [
      { name: 'description', content: 'Page description' },
      { name: 'robots', content: 'noindex,follow' },
      { property: 'og:title', content: 'OG' },
      { name: 'twitter:card', content: 'summary' },
    ],
    link: [{ rel: 'canonical', href: 'https://example.test/page' }],
    script: [{ type: 'application/ld+json', innerHTML: JSON.stringify({ '@type': 'WebPage' }) }],
    htmlAttrs: { lang: 'id', dir: 'rtl' },
  });

  const safe = await handle({
    path: '/_ui-json/safe',
    scope: { values: { note: 'before </script><script>alert(1)</script> after' } },
  });
  assert.equal(safe.status, 200);
  assert.equal(safe.hydration.islandHtml.includes('</script><script>'), false, 'payload must not close the script early');
  assert.ok(safe.hydration.payloadText.includes('\\u003c/script\\u003e'));
  assert.ok(safe.hydration.islandHtml.includes('\\u003c/script\\u003e'));
  assert.equal(safe.hydration.islandHtml.split('</script>').length, 2, 'exactly one closing script tag');
});

test('SSR handler maps missing, unsafe, invalid documents and missing paths to 404/500 diagnostics', async (t) => {
  const dir = setupProject(t);
  const handle = createUiJsonSsrHandler({ cwd: dir });

  const noName = await handle({ path: '/_ui-json' });
  assert.equal(noName.ok, false);
  assert.equal(noName.status, 404);
  assert.deepEqual(noName.diagnostics.map((d) => d.code), ['UI_NUXT_DOCUMENT_NOT_FOUND']);
  assert.equal(noName.hydration, null);
  assert.equal(noName.html, '');

  const missing = await handle({ path: '/_ui-json/missing' });
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.diagnostics.map((d) => d.code), ['UI_NUXT_DOCUMENT_NOT_FOUND']);

  const unsafe = await handle({ document: '../page' });
  assert.equal(unsafe.status, 404);
  assert.ok(unsafe.diagnostics.some((d) => d.code === 'UI_NUXT_DOCUMENT_NAME_INVALID'));

  const badJsonDir = path.join(dir, 'src', 'generated', 'ui', 'bad-json');
  mkdirSync(badJsonDir, { recursive: true });
  writeFileSync(path.join(badJsonDir, 'compiled.json'), '{ not json', 'utf8');
  const badJson = await handle({ document: 'bad-json' });
  assert.equal(badJson.status, 500);
  assert.deepEqual(badJson.diagnostics.map((d) => d.code), ['UI_NUXT_DOCUMENT_INVALID']);

  const queryDoc = await handle({ path: '/_ui-json/missing?document=page' });
  assert.equal(queryDoc.status, 200);
  assert.equal(queryDoc.documentName, 'page');
});

test('SSR handler maps statuses 302/303/503/500/403/404/200 and precedence through the core renderer', async (t) => {
  const dir = setupProject(t);
  const handle = createUiJsonSsrHandler({ cwd: dir });
  const base = { document: 'simple' };

  const redirect = await handle({ ...base, redirect: { location: '/login' } });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.location, '/login');
  assert.equal(redirect.body, '');
  assert.equal(redirect.html, '');

  const replace = await handle({ ...base, redirect: { location: '/next', replace: true } });
  assert.equal(replace.status, 303);
  assert.equal(replace.headers.location, '/next');

  const guardTimeout = await handle({ ...base, guardTimeout: true });
  assert.equal(guardTimeout.status, 503);

  const forbidden = await handle({ ...base, forbidden: true });
  assert.equal(forbidden.status, 403);

  const notFound = await handle({ ...base, notFound: true });
  assert.equal(notFound.status, 404);

  const error = await handle({ ...base, error: true });
  assert.equal(error.status, 500);

  const explicit = await handle({ ...base, status: 404 });
  assert.equal(explicit.status, 404);

  const fallback = await handle({ ...base, status: 123 });
  assert.equal(fallback.status, 200);

  const precedence = await handle({
    ...base,
    forbidden: true,
    notFound: true,
    error: true,
    guardTimeout: true,
    redirect: { location: '/first' },
  });
  assert.equal(precedence.status, 302);
  assert.equal(precedence.headers.location, '/first');
});

test('SSR handler preloads ssr/both sources through the injected loader, skips client sources and warns without a loader', async (t) => {
  const dir = project(t);
  writeCompiled(
    dir,
    'preload',
    {
      name: 'preload',
      dataSources: {
        orders: { source: 'orders.list', params: { q: { $expr: 'values.query' } } },
        clientOnly: { source: 'client.source' },
      },
      root: {
        type: 'ui/text',
        props: { text: 'preload' },
      },
    },
    {
      routeRequirements: {
        dataSources: [
          { key: 'routeOrders', routeId: 'r1', preload: 'both', source: 'route.orders' },
          { key: 'routeClient', routeId: 'r2', preload: 'client', source: 'route.client' },
        ],
      },
    },
  );

  const calls = [];
  const loader = {
    load: async (request) => {
      calls.push({ key: request.key, source: request.source, params: request.params });
      if (request.key === 'orders') return [{ id: 'o1' }];
      if (request.key === 'routeOrders') return ['route-orders'];
      return ['should-not-load'];
    },
  };
  const handle = createUiJsonSsrHandler({ cwd: dir, loader });
  const response = await handle({
    path: '/_ui-json/preload',
    scope: { values: { query: 'open' } },
    preload: { clientOnly: 'client' },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(calls, [
    { key: 'orders', source: 'orders.list', params: { q: 'open' } },
    { key: 'routeOrders', source: 'route.orders', params: {} },
  ]);
  assert.deepEqual(response.hydration.snapshot.data.orders, [{ id: 'o1' }]);
  assert.equal(response.hydration.snapshot.data.clientOnly, null);
  assert.equal(response.hydration.snapshot.meta.data.clientOnly.status, 'idle');
  assert.deepEqual(response.hydration.snapshot.data.routeOrders, ['route-orders']);
  assert.deepEqual(response.diagnostics, []);

  // Without a loader, preloadable sources emit a warning and rendering still succeeds.
  const noLoader = createUiJsonSsrHandler({ cwd: dir });
  const warned = await noLoader({ path: '/_ui-json/preload', preload: { clientOnly: 'client' } });
  assert.equal(warned.status, 200);
  const warning = warned.diagnostics.find((d) => d.code === 'UI_NUXT_PRELOAD_SKIPPED');
  assert.ok(warning);
  assert.equal(warning.severity, 'warning');
  assert.equal(warned.hydration.snapshot.data.orders, undefined, 'skipped preload does not fabricate data');
});

test('SSR handler router mode resolves routes, passes inputs, renders head, applies preload policy and failure components', async (t) => {
  const dir = setupProject(t, {
    page: PAGE_DOC,
    order: ORDER_DOC,
    forbidden: SIMPLE_DOC,
    'not-found': SIMPLE_DOC,
    'error-boundary': SIMPLE_DOC,
  });
  const router = {
    name: 'app-router',
    routes: [
      {
        path: '/',
        to: 'app/home',
        name: 'home',
        head: {
          title: 'Home',
          description: 'Home desc',
          canonical: 'https://example.test/',
          robots: 'index,follow',
          openGraph: { title: 'Home OG' },
          twitter: { card: 'summary' },
          jsonLd: { '@type': 'WebSite' },
          lang: 'id',
          dir: 'rtl',
        },
      },
      {
        path: '/orders/:id',
        to: 'app/order',
        name: 'order',
        inputs: { orderId: { $expr: 'args.route.params.id' } },
        requirements: {
          dataSources: [{ key: 'order', source: 'sales/order', preload: 'client' }],
        },
      },
      { path: '/old', redirect: '/', name: 'old' },
      { path: '/deny', to: 'app/deny', name: 'deny', guard: 'permissions.facts.denied' },
    ],
    forbidden: 'app/forbidden',
    notFound: 'app/not-found',
    errorBoundary: 'app/error-boundary',
  };
  const calls = [];
  const loader = {
    load: async (request) => {
      calls.push(request.key);
      return ['loaded'];
    },
  };
  const handle = createUiJsonSsrHandler({
    cwd: dir,
    router,
    routeDocuments: { home: 'page' },
    loader,
    scope: { permissions: { facts: { denied: false } } },
  });

  const home = await handle({
    path: '/',
    scope: { args: { title: 'Router Home' }, permissions: { facts: { denied: false } } },
  });
  assert.equal(home.status, 200, JSON.stringify(home.diagnostics));
  assert.equal(home.documentName, 'page');
  assert.ok(home.html.includes('Router Home'));
  assert.equal(home.useHead.title, 'Home');
  assert.deepEqual(home.useHead.htmlAttrs, { lang: 'id', dir: 'rtl' });
  assert.equal(home.route.name, 'home');

  const order = await handle({ path: '/orders/42' });
  assert.equal(order.status, 200, JSON.stringify(order.diagnostics));
  assert.equal(order.documentName, 'order');
  assert.ok(order.html.includes('42'));
  assert.deepEqual(calls, [], 'route preload "client" is never loaded on the server');
  assert.equal(order.hydration.snapshot.data.order, null);
  assert.equal(order.hydration.snapshot.meta.data.order.status, 'idle');

  const redirect = await handle({ path: '/old' });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.location, '/');
  assert.equal(redirect.body, '');

  const denied = await handle({ path: '/deny' });
  assert.equal(denied.status, 403);
  assert.equal(denied.documentName, 'forbidden');

  const notFound = await handle({ path: '/does-not-exist' });
  assert.equal(notFound.status, 404);
  assert.equal(notFound.documentName, 'not-found');

  // Referenced fallback document that was never generated stays a loud 404.
  const noFallback = createUiJsonSsrHandler({ cwd: dir, router: { ...router, notFound: 'app/missing' } });
  const missing = await noFallback({ path: '/does-not-exist' });
  assert.equal(missing.status, 404);
  assert.ok(missing.diagnostics.some((d) => d.code === 'UI_NUXT_DOCUMENT_NOT_FOUND'));
});

test('SSR handler without routeDocuments maps camelCase route names to kebab-case documents and reports missing mappings', async (t) => {
  const dir = setupProject(t, {
    'order-detail': ORDER_DOC,
  });
  const router = {
    name: 'app-router',
    routes: [{ path: '/orders/:id', to: 'app/order', name: 'orderDetail', inputs: { orderId: { $expr: 'args.route.params.id' } } }],
  };
  const handle = createUiJsonSsrHandler({ cwd: dir, router });
  const response = await handle({ path: '/orders/7' });
  assert.equal(response.status, 200, JSON.stringify(response.diagnostics));
  assert.equal(response.documentName, 'order-detail');
  assert.ok(response.html.includes('7'));

  const unusedRouter = { name: 'app-router', routes: [{ path: '/x', to: 'app/x', name: 'x' }] };
  const unmapped = await createUiJsonSsrHandler({ cwd: dir, router: unusedRouter })({ path: '/x' });
  assert.equal(unmapped.status, 404);
  assert.ok(unmapped.diagnostics.some((d) => d.code === 'UI_NUXT_DOCUMENT_NOT_FOUND'));
});

// ---------------------------------------------------------------------------
// Nitro adapter
// ---------------------------------------------------------------------------

test('Nitro handler adapts h3-like events to Response and honors resolveRequest/params', async (t) => {
  const dir = setupProject(t);
  const seen = [];
  const nitro = createUiJsonNitroHandler({
    cwd: dir,
    resolveRequest: (event) => {
      seen.push(event.path ?? event.node?.req?.url);
      return { scope: { args: { title: 'From Nitro' } } };
    },
  });

  const response = await nitro({ path: '/_ui-json/page' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  const body = await response.text();
  assert.ok(body.includes('From Nitro'));
  assert.ok(body.includes('<script type="application/json" data-bc-hydration>'));
  assert.deepEqual(seen, ['/_ui-json/page']);

  // Falls back to event.node.req.url and event.context.params.document.
  const viaNode = await nitro({ node: { req: { url: '/somewhere' } }, context: { params: { document: 'page' } } });
  assert.equal(viaNode.status, 200);

  const missing = await nitro({ path: '/_ui-json/nope' });
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), '');
});

// ---------------------------------------------------------------------------
// Composable
// ---------------------------------------------------------------------------

test('useUiJsonDocument hydrates from an explicit payload, renders the web plan and compares against web-ssr', async (t) => {
  const dir = setupProject(t);
  const ssr = await createUiJsonSsrHandler({ cwd: dir })({
    path: '/_ui-json/page',
    scope: { args: { title: 'Server' }, values: { greeting: 'Hi' } },
  });
  assert.equal(ssr.status, 200);
  assert.equal(ssr.hydration.snapshot.values.greeting, 'Hi');

  const heads = [];
  const result = useUiJsonDocument(
    'page',
    { args: { title: 'Client' } },
    {
      cwd: dir,
      payload: ssr.hydration.snapshot,
      useHead: (input) => heads.push(input),
      head: { title: 'Client title' },
    },
  );
  assert.equal(result.documentName, 'page');
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.hydrationMismatch, false);
  assert.equal(result.compiled.document.name, 'page');
  assert.equal(result.snapshot.values.greeting, 'Hi');
  assert.equal(result.plan.profile, 'web');
  assert.ok(result.previewHtml.includes('Client'));
  assert.ok(result.previewHtml.includes('Hi'));
  assert.deepEqual(result.useHeadInput, { title: 'Client title' });
  assert.deepEqual(heads, [{ title: 'Client title' }]);
});

test('useUiJsonDocument reads the snapshot from useState, falls back to the DOM island and writes it back', async (t) => {
  const dir = setupProject(t);
  const ssr = await createUiJsonSsrHandler({ cwd: dir })({ path: '/_ui-json/page' });

  const stateMap = new Map([[hydrationStateKey('page'), { value: ssr.hydration.snapshot }]]);
  const useState = (key) => {
    if (!stateMap.has(key)) stateMap.set(key, { value: undefined });
    return stateMap.get(key);
  };
  const fromState = useUiJsonDocument('page', {}, { cwd: dir, useState });
  assert.equal(fromState.ok, true, JSON.stringify(fromState.diagnostics));
  assert.equal(fromState.hydrationMismatch, false);

  const emptyState = new Map([[hydrationStateKey('page'), { value: undefined }]]);
  const domState = (key) => {
    if (!emptyState.has(key)) emptyState.set(key, { value: undefined });
    return emptyState.get(key);
  };
  const html = ssr.hydration.islandHtml;
  const inner = html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>'));
  const dom = {
    querySelector(selector) {
      if (selector === `script[${HYDRATION_STATE_ATTR}="ui-json:page"]`) {
        return { textContent: inner };
      }
      return null;
    },
  };
  const fromDom = useUiJsonDocument('page', {}, { cwd: dir, useState: domState, document: dom });
  assert.equal(fromDom.ok, true, JSON.stringify(fromDom.diagnostics));
  assert.deepEqual(emptyState.get(hydrationStateKey('page')).value, ssr.hydration.snapshot);

  // Falling back to the generic core island selector.
  assert.deepEqual(
    readHydrationIsland(
      {
        querySelector(selector) {
          if (selector === `script[${HYDRATION_ISLAND_ATTR}]`) return { textContent: JSON.stringify(ssr.hydration.snapshot) };
          return null;
        },
      },
      'ui-json:page',
    ),
    ssr.hydration.snapshot,
  );
  assert.equal(readHydrationIsland(null, 'ui-json:page'), undefined);
  assert.equal(
    readHydrationIsland({ querySelector: () => ({ textContent: 'not json' }) }, 'ui-json:page'),
    undefined,
  );
});

test('useUiJsonDocument fails loud with HYDRATION_MISMATCH on missing, invalid or divergent snapshots', async (t) => {
  const dir = setupProject(t);
  const ssr = await createUiJsonSsrHandler({ cwd: dir })({ path: '/_ui-json/page' });

  const emptyState = (key) => {
    emptyState.map ??= new Map();
    if (!emptyState.map.has(key)) emptyState.map.set(key, { value: undefined });
    return emptyState.map.get(key);
  };
  const missing = useUiJsonDocument('page', {}, { cwd: dir, useState: emptyState });
  assert.equal(missing.ok, false);
  assert.equal(missing.hydrationMismatch, true);
  assert.ok(missing.diagnostics.some((d) => d.code === 'HYDRATION_MISMATCH'));

  const invalid = useUiJsonDocument('page', {}, { cwd: dir, payload: { values: {} } });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.hydrationMismatch, true);
  assert.ok(invalid.diagnostics.some((d) => d.code === 'UI_SCHEMA_INVALID'));
  assert.ok(invalid.diagnostics.some((d) => d.code === 'HYDRATION_MISMATCH'));

  const divergent = useUiJsonDocument(
    'page',
    { values: { greeting: 'Different' } },
    { cwd: dir, payload: ssr.hydration.snapshot },
  );
  assert.equal(divergent.ok, false);
  assert.equal(divergent.hydrationMismatch, true);
  assert.ok(divergent.diagnostics.some((d) => d.code === 'HYDRATION_MISMATCH'));

  const missingDoc = useUiJsonDocument('page', {}, { cwd: dir, mode: 'render', loadCompiled: () => null });
  assert.equal(missingDoc.ok, false);
  assert.ok(missingDoc.diagnostics.some((d) => d.code === 'UI_NUXT_DOCUMENT_NOT_FOUND'));

  const renderMode = useUiJsonDocument('page', { values: { greeting: 'Fresh' } }, { cwd: dir, mode: 'render' });
  assert.equal(renderMode.ok, true, JSON.stringify(renderMode.diagnostics));
  assert.equal(renderMode.hydrationMismatch, false);
  assert.equal(renderMode.snapshot, null);
  assert.ok(renderMode.previewHtml.includes('Fresh'));
});

// ---------------------------------------------------------------------------
// Nuxt module factory
// ---------------------------------------------------------------------------

test('uiJsonNuxtModule registers the Vite plugin, Nitro route and runtime config through the modern Nuxt hooks', async (t) => {
  const dir = setupProject(t);
  const hooks = [];
  const vitePlugins = [];
  const serverHandlers = [];
  const nuxt = {
    options: { uiJson: { cwd: dir, baseUrl: 'https://example.test' } },
    hook(name, fn) {
      hooks.push({ name, fn });
    },
    addVitePlugin(plugin) {
      vitePlugins.push(plugin);
    },
    addServerHandler(handler) {
      serverHandlers.push(handler);
    },
  };
  const handle = uiJsonNuxtModule(nuxt, { routePrefix: '/custom-ui', debounceMs: 5 });
  assert.equal(handle.routePrefix, '/custom-ui');
  assert.equal(handle.vitePluginRegistered, true);
  assert.equal(handle.nitroHandlerRegistered, true);
  assert.equal(vitePlugins.length, 1);
  assert.equal(vitePlugins[0].name, UI_JSON_VITE_PLUGIN_NAME);
  assert.equal(serverHandlers.length, 1);
  assert.equal(serverHandlers[0].route, '/custom-ui/**');
  assert.equal(typeof serverHandlers[0].handler, 'function');
  assert.deepEqual(nuxt.options.runtimeConfig.public.uiJson, {
    baseUrl: 'https://example.test',
    codegenOutDir: 'src/generated/ui',
    routePrefix: '/custom-ui',
  });

  assert.deepEqual(hooks, [], 'addServerHandler takes precedence over the nitro:config hook');

  const response = await handle.nitroHandler({ path: '/custom-ui/page' });
  assert.equal(response.status, 200);
  assert.ok((await response.text()).includes('Hi'));

  // createUiJsonNuxtModule returns a plugin-compatible factory.
  const factory = createUiJsonNuxtModule({ cwd: dir, codegenOutDir: 'gen' });
  const nuxt2 = { options: {} };
  const handle2 = factory(nuxt2);
  assert.equal(handle2.options.codegenOutDir, 'gen');
  assert.equal(nuxt2.options.vite.plugins.length, 1);
  assert.equal(nuxt2.options.nitro.handlers.length, 1);
  assert.equal(nuxt2.options.runtimeConfig.public.uiJson.codegenOutDir, 'gen');
  assert.equal(nuxt2.options.runtimeConfig.public.uiJson.routePrefix, '/_ui-json');
});

test('uiJsonNuxtModule merges nuxt.options.uiJson with inline options and falls back when modern hooks are absent', (t) => {
  const dir = project(t);
  const nuxt = {
    options: {
      uiJson: {
        cwd: dir,
        routePrefix: '/from-config',
        baseUrl: 'https://config.test',
        codegenOutDir: 'from-config-out',
        debounceMs: 25,
      },
      vite: { plugins: [{ name: 'existing-plugin' }] },
      nitro: { handlers: [{ route: '/existing/**', handler: () => {} }] },
    },
  };
  const handle = uiJsonNuxtModule(nuxt, { routePrefix: '/inline' });
  assert.equal(handle.routePrefix, '/inline');
  assert.equal(handle.vitePluginRegistered, false);
  assert.equal(handle.nitroHandlerRegistered, false);
  assert.equal(handle.options.baseUrl, 'https://config.test');
  assert.equal(handle.options.codegenOutDir, 'from-config-out');
  assert.equal(handle.options.debounceMs, 25);

  assert.equal(nuxt.options.vite.plugins.length, 2);
  assert.equal(nuxt.options.vite.plugins[0].name, 'existing-plugin');
  assert.equal(nuxt.options.vite.plugins[1], handle.vitePlugin);
  assert.equal(nuxt.options.nitro.handlers.length, 2);
  assert.equal(nuxt.options.nitro.handlers[1].route, '/inline/**');
  assert.equal(nuxt.options.nitro.handlers[1].handler, handle.nitroHandler);
  assert.deepEqual(nuxt.options.runtimeConfig.public.uiJson, {
    baseUrl: 'https://config.test',
    codegenOutDir: 'from-config-out',
    routePrefix: '/inline',
  });

  // hook-only Nuxt (no addServerHandler) registers the Nitro route through `nitro:config`.
  const hookHandlers = [];
  let hookName = null;
  const hookNuxt = {
    options: { uiJson: { cwd: dir } },
    hook(name, fn) {
      hookName = name;
      fn({ handlers: hookHandlers });
    },
  };
  const hookHandle = uiJsonNuxtModule(hookNuxt);
  assert.equal(hookName, 'nitro:config');
  assert.equal(hookHandle.nitroHandlerRegistered, true);
  assert.equal(hookHandlers.length, 1);
  assert.equal(hookHandlers[0].route, '/_ui-json/**');
  assert.equal(hookHandlers[0].handler, hookHandle.nitroHandler);
});
