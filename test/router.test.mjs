import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateRouter,
  validateHead,
  resolveProfileId,
  ROUTER_ROOT_FIELD_SET,
  ROUTER_ROUTE_FIELD_SET,
  HEAD_FIELD_SET,
  ROUTER_ROOT_FIELDS,
  ROUTER_ROUTE_FIELDS,
  HEAD_FIELDS,
  HEAD_ROBOTS,
  TRANSITION_TOKENS,
  TRANSITION_NAMES,
  TRANSITION_EASINGS,
  REDUCED_MOTION_VALUES,
  PRELOAD_VALUES,
  ROUTER_MAX_REDIRECTS,
  GUARD_DEFAULT_TIMEOUT_MS,
  GUARD_MIN_TIMEOUT_MS,
  GUARD_MAX_TIMEOUT_MS,
  JSON_LD_MAX_BYTES,
  compileRouter,
  isCompiledRouter,
  cloneHeadDescriptor,
  resolveRoute,
  createManualRouterClock,
} from '../src/index.ts';

const codePaths = (diagnostics) =>
  diagnostics.map((diagnostic) => `${diagnostic.code}@${diagnostic.path ?? ''}`);

const minimal = () => ({
  name: 'demo-router',
  routes: [{ path: '/', to: 'app/home', name: 'home' }],
});

const scope = () => ({ permissions: { facts: { canView: true, denied: false } } });

const fullRouter = () => ({
  name: 'full-router',
  meta: { site: 'demo' },
  head: { title: 'Site', lang: 'en' },
  routes: [
    {
      path: '/',
      to: 'app/home',
      name: 'home',
      layout: { type: 'app/shell', slot: 'default', slots: { header: { component: 'app/header' } } },
      head: { title: 'Home', description: 'Home desc' },
      meta: { section: 'main' },
      children: [
        {
          path: 'detail',
          to: 'app/detail',
          name: 'detail',
          titleKey: 'detail.title',
          head: { description: 'Detail' },
          meta: { section: 'detail' },
          transition: { name: 'fade', duration: 300 },
          keepAlive: { max: 3 },
          inputs: { id: { type: 'string', required: true, default: 'x' } },
          requirements: {
            dataSources: [
              {
                key: 'orders',
                source: 'sales/order',
                when: 'permissions.facts.canView',
                params: { limit: 10 },
                preload: 'client',
              },
            ],
          },
        },
        {
          path: 'param/:id',
          to: 'app/param',
          name: 'param',
          guard: 'permissions.facts.canView',
        },
      ],
    },
    { path: '/deny', to: 'app/deny', name: 'deny', guard: 'permissions.facts.denied' },
    { path: '/deny-redirect', to: 'app/x', name: 'denyRedirect', guard: 'permissions.facts.denied', redirect: '/forbidden' },
    {
      path: '/async',
      to: 'app/async',
      name: 'asyncRoute',
      guard: { key: 'checkAccess', input: { id: 'args.route.params.id' } },
    },
    { path: '/forbidden', to: 'app/forbidden', name: 'forbidden' },
    {
      path: '/old/:id',
      redirect: {
        to: '/orders/:id',
        params: { id: { $expr: 'args.route.params.id' } },
        query: { from: 'old' },
        replace: true,
      },
      name: 'old',
    },
    { path: '/legacy', redirect: '/new', name: 'legacy' },
    { path: '/orders/:id', to: 'app/order', name: 'order' },
    { path: '/new', to: 'app/new', name: 'new' },
  ],
});

test('router constants expose the v1 router vocabulary and limits', () => {
  assert.deepEqual(ROUTER_ROOT_FIELDS, [
    'name',
    'routes',
    'notFound',
    'forbidden',
    'errorBoundary',
    'head',
    'meta',
  ]);
  assert.deepEqual(ROUTER_ROUTE_FIELDS, [
    'path',
    'to',
    'name',
    'inputs',
    'guard',
    'redirect',
    'layout',
    'outlet',
    'children',
    'titleKey',
    'head',
    'keepAlive',
    'transition',
    'requirements',
    'errorBoundary',
    'meta',
  ]);
  assert.deepEqual(HEAD_FIELDS, [
    'title',
    'description',
    'canonical',
    'robots',
    'openGraph',
    'twitter',
    'jsonLd',
    'lang',
    'dir',
  ]);
  assert.deepEqual(HEAD_ROBOTS, [
    'index,follow',
    'noindex,follow',
    'index,nofollow',
    'noindex,nofollow',
  ]);
  assert.deepEqual(TRANSITION_TOKENS, [
    'none',
    'fade',
    'slide-left',
    'slide-right',
    'slide-up',
    'slide-down',
    'zoom',
  ]);
  assert.deepEqual(TRANSITION_NAMES, [
    'fade',
    'slide-left',
    'slide-right',
    'slide-up',
    'slide-down',
    'zoom',
  ]);
  assert.deepEqual(TRANSITION_EASINGS, ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']);
  assert.deepEqual(REDUCED_MOTION_VALUES, ['disable', 'ignore']);
  assert.deepEqual(PRELOAD_VALUES, ['ssr', 'client', 'both']);
  assert.equal(ROUTER_MAX_REDIRECTS, 5);
  assert.equal(GUARD_DEFAULT_TIMEOUT_MS, 10000);
  assert.equal(GUARD_MIN_TIMEOUT_MS, 100);
  assert.equal(GUARD_MAX_TIMEOUT_MS, 60000);
  assert.equal(JSON_LD_MAX_BYTES, 32768);
  assert.deepEqual([...ROUTER_ROOT_FIELD_SET], ROUTER_ROOT_FIELDS);
  assert.deepEqual([...ROUTER_ROUTE_FIELD_SET], ROUTER_ROUTE_FIELDS);
  assert.deepEqual([...HEAD_FIELD_SET], HEAD_FIELDS);
  assert.equal(resolveProfileId('web'), 'web');
  assert.equal(resolveProfileId('desktop'), null);
});

test('validateRouter accepts a minimal and a full router', () => {
  assert.deepEqual(validateRouter(minimal()), []);
  assert.deepEqual(validateRouter(fullRouter()), []);
  assert.deepEqual(validateRouter(fullRouter(), { profile: 'web' }), []);
});

test('validateRouter reports schema, duplicate, nesting, head, layout, guard, redirect, requirement and meta errors', () => {
  const withRoute = (route) => ({ name: 'x', routes: [{ to: 'app/home', name: 'home', ...route }] });
  assert.deepEqual(codePaths(validateRouter(null)), ['UI_SCHEMA_INVALID@']);
  assert.deepEqual(codePaths(validateRouter({ ...minimal(), name: 'Bad Name' })), ['UI_SCHEMA_INVALID@name']);
  assert.deepEqual(codePaths(validateRouter({ ...minimal(), extra: 1 })), ['UI_UNKNOWN_FIELD@extra']);
  assert.deepEqual(codePaths(validateRouter({ name: 'x' })), ['UI_SCHEMA_INVALID@routes']);

  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', extra: 1 }))), [
    'UI_UNKNOWN_FIELD@routes[0].extra',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: 'no-slash' }))), [
    'UI_SCHEMA_INVALID@routes[0].path',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', to: 'home' }))), [
    'UI_SCHEMA_INVALID@routes[0].to',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', name: 'bad name' }))), [
    'UI_SCHEMA_INVALID@routes[0].name',
  ]);
  assert.deepEqual(
    codePaths(
      validateRouter({
        name: 'x',
        routes: [
          { path: '/', to: 'app/home', name: 'home' },
          { path: '/a', to: 'app/a', name: 'home' },
        ],
      }),
    ),
    ['ROUTER_DUPLICATE_ROUTE@routes[1].name'],
  );
  assert.deepEqual(
    codePaths(
      validateRouter({
        name: 'x',
        routes: [
          { path: '/', to: 'app/home', name: 'a' },
          { path: '/', to: 'app/b', name: 'b' },
        ],
      }),
    ),
    ['ROUTER_DUPLICATE_ROUTE@routes[1].path'],
  );
  assert.deepEqual(codePaths(validateRouter({ name: 'x', routes: [{ path: '/', name: 'home' }] })), [
    'UI_SCHEMA_INVALID@routes[0]',
  ]);
  assert.deepEqual(
    codePaths(
      validateRouter({
        name: 'x',
        routes: [{ path: '/', to: 'app/home', name: 'home', children: [{ path: '/child', to: 'app/c', name: 'c' }] }],
      }),
    ),
    ['ROUTER_NESTED_INVALID@routes[0].children[0].path'],
  );
  assert.deepEqual(
    codePaths(
      validateRouter({
        name: 'x',
        routes: [{ path: '/', to: 'app/home', name: 'home', children: [{ to: 'app/c', name: 'c' }] }],
      }),
    ),
    ['UI_SCHEMA_INVALID@routes[0].children[0].path'],
  );
  assert.deepEqual(
    codePaths(validateRouter(withRoute({ path: '/', titleKey: 'home.title', head: { title: 'Home' } }))),
    ['ROUTER_HEAD_CONFLICT@routes[0].head.title'],
  );
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', head: { robots: 'bad' } }))), [
    'ROUTER_HEAD_INVALID@routes[0].head.robots',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', head: { lang: '123' } }))), [
    'ROUTER_HEAD_INVALID@routes[0].head.lang',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', head: { canonical: 'ftp://x' } }))), [
    'ROUTER_HEAD_INVALID@routes[0].head.canonical',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', layout: { type: 'bad' } }))), [
    'ROUTER_LAYOUT_INVALID@routes[0].layout.type',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', layout: { type: 'app/shell' } }))), []);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', keepAlive: { max: 0 } }))), [
    'ROUTER_KEEP_ALIVE_INVALID@routes[0].keepAlive.max',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', transition: { name: 'wipe' } }))), [
    'ROUTER_TRANSITION_INVALID@routes[0].transition.name',
    'ROUTER_TRANSITION_INVALID@routes[0].transition.duration',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', transition: { name: 'fade', duration: 300, easing: 'ease-in' } }))), []);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', guard: 5 }))), [
    'UI_SCHEMA_INVALID@routes[0].guard',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', guard: 'bad guard' }))), [
    'EXPR_TEXT_SYNTAX@routes[0].guard',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', guard: { key: 'check', timeoutMs: 5 } }))), [
    'UI_SCHEMA_INVALID@routes[0].guard.timeoutMs',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', guard: { key: 'check' } }))), []);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', redirect: { path: '/x' } }))), [
    'UI_UNKNOWN_FIELD@routes[0].redirect.path',
    'ROUTER_UNKNOWN_REDIRECT@routes[0].redirect.to',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', redirect: 5 }))), [
    'ROUTER_UNKNOWN_REDIRECT@routes[0].redirect',
  ]);
  assert.deepEqual(
    codePaths(
      validateRouter(
        withRoute({
          path: '/',
          requirements: { dataSources: [{ key: 'orders', source: 'sales/order', when: 'bad expr !' }] },
        }),
      ),
    ),
    [
      'ROUTER_REQUIREMENT_INVALID@routes[0].requirements.dataSources[0].preload',
      'EXPR_TEXT_SYNTAX@routes[0].requirements.dataSources[0].when',
    ],
  );
  assert.deepEqual(
    codePaths(
      validateRouter(
        withRoute({
          path: '/',
          requirements: {
            dataSources: [
              {
                key: 'orders',
                source: 'sales/order',
                when: 'permissions.facts.canView',
                params: { limit: 10 },
                preload: 'client',
              },
            ],
          },
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    codePaths(
      validateRouter(
        withRoute({
          path: '/',
          meta: Object.fromEntries(Array.from({ length: 65 }, (_, index) => [`k${index}`, index])),
        }),
      ),
    ),
    ['UI_SCHEMA_INVALID@routes[0].meta'],
  );
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', meta: { a: { b: 1 } } }))), [
    'UI_SCHEMA_INVALID@routes[0].meta.a',
  ]);
  assert.deepEqual(codePaths(validateRouter(withRoute({ path: '/', errorBoundary: { to: 'app/error' } }))), [
    'UI_SCHEMA_INVALID@routes[0].errorBoundary',
  ]);
  assert.deepEqual(
    codePaths(
      validateRouter({
        ...minimal(),
        notFound: { to: 'app/not-found' },
        forbidden: { to: 'app/forbidden' },
        errorBoundary: { to: 'app/error' },
      }),
    ),
    ['UI_SCHEMA_INVALID@notFound', 'UI_SCHEMA_INVALID@forbidden', 'UI_SCHEMA_INVALID@errorBoundary'],
  );
  assert.deepEqual(codePaths(validateRouter(fullRouter(), { profile: 'email' })), [
    'PROFILE_ROUTER_UNSUPPORTED@',
  ]);
});

test('validateHead validates standalone head descriptors', () => {
  assert.deepEqual(validateHead({ title: 'T' }), []);
  assert.deepEqual(codePaths(validateHead({ title: 5 })), ['ROUTER_HEAD_INVALID@head.title']);
});

test('compileRouter produces a compiled plan with full paths, defaults, segments and diagnostics', () => {
  const compiled = compileRouter(minimal());
  assert.equal(compiled.compiled, true);
  assert.equal(compiled.name, 'demo-router');
  assert.equal(compiled.diagnostics.length, 0);
  assert.equal(isCompiledRouter(compiled), true);
  assert.equal(isCompiledRouter({}), false);
  assert.deepEqual(compiled.routes[0], {
    path: '/',
    fullPath: '/',
    routeId: 'home',
    name: 'home',
    to: 'app/home',
    inputs: {},
    guard: null,
    redirect: null,
    layout: null,
    outlet: 'default',
    children: [],
    titleKey: null,
    head: null,
    keepAlive: null,
    transition: null,
    requirements: [],
    errorBoundary: null,
    meta: {},
    segments: [],
    params: [],
    wildcard: false,
    index: true,
  });

  const full = compileRouter(fullRouter());
  assert.equal(full.compiled, true);
  assert.deepEqual(full.diagnostics, []);
  assert.deepEqual(full.head, { title: 'Site', lang: 'en' });
  assert.deepEqual(full.meta, { site: 'demo' });
  const home = full.routes[0];
  const detail = home.children[0];
  assert.equal(detail.fullPath, '/detail');
  assert.deepEqual(detail.keepAlive, { max: 3, evict: 'lru', scope: 'route' });
  assert.deepEqual(detail.transition, {
    name: 'fade',
    duration: 300,
    easing: 'ease',
    reducedMotion: 'disable',
  });
  assert.deepEqual(detail.params, []);
  assert.deepEqual(detail.segments, [{ kind: 'static', value: 'detail' }]);
  assert.equal(detail.index, false);
  const param = home.children[1];
  assert.deepEqual(param.params, ['id']);
  assert.deepEqual(param.segments, [
    { kind: 'static', value: 'param' },
    { kind: 'param', name: 'id' },
  ]);
  assert.equal(param.guard.kind, 'sync');
  assert.equal(param.guard.value.path, 'permissions.facts.canView');

  const defaults = compileRouter({
    name: 'tr',
    routes: [
      { path: '/', to: 'app/a', name: 'a', transition: 'fade', keepAlive: true, layout: 'app/shell' },
    ],
  }).routes[0];
  assert.deepEqual(defaults.layout, { type: 'app/shell', slot: 'default', slots: {} });
  assert.deepEqual(defaults.keepAlive, { max: 1, evict: 'lru', scope: 'route' });
  assert.deepEqual(defaults.transition, {
    name: 'fade',
    duration: 200,
    easing: 'ease',
    reducedMotion: 'disable',
  });

  const notObject = compileRouter(null);
  assert.equal(notObject.compiled, true);
  assert.deepEqual(notObject.routes, []);
  assert.deepEqual(codePaths(notObject.diagnostics), ['UI_SCHEMA_INVALID@']);

  const email = compileRouter(minimal(), { profile: 'email' });
  assert.deepEqual(codePaths(email.diagnostics), ['PROFILE_ROUTER_UNSUPPORTED@']);

  assert.deepEqual(cloneHeadDescriptor({ title: 'T', unknown: 1 }), { title: 'T' });
  assert.equal(cloneHeadDescriptor({}), null);
  assert.equal(cloneHeadDescriptor(null), null);
});

test('resolveRoute matches routes, params, query, meta, head, outlets, keepAlive, transition, requirements and inputs', async () => {
  const compiled = compileRouter(fullRouter());

  const home = await resolveRoute(compiled, '/', { scope: scope() });
  assert.equal(home.status, 200);
  assert.equal(home.name, 'home');
  assert.deepEqual(home.params, {});
  assert.deepEqual(home.query, {});
  assert.deepEqual(home.meta, { site: 'demo', section: 'main' });
  assert.deepEqual(home.matched, ['home']);
  assert.deepEqual(home.outlet, { default: 'default' });
  assert.deepEqual(home.head, { title: 'Home', description: 'Home desc', lang: 'en' });
  assert.deepEqual(home.diagnostics, []);

  const detail = await resolveRoute(compiled, '/detail?from=mail', { scope: scope() });
  assert.equal(detail.status, 200);
  assert.equal(detail.name, 'detail');
  assert.deepEqual(detail.query, { from: 'mail' });
  assert.deepEqual(detail.meta, { site: 'demo', section: 'detail' });
  assert.deepEqual(detail.matched, ['home', 'detail']);
  assert.deepEqual(detail.outlet, { default: 'default' });
  assert.deepEqual(detail.head, {
    title: { key: 'detail.title' },
    description: 'Detail',
    lang: 'en',
  });
  assert.deepEqual(detail.keepAlive, ['detail']);
  assert.deepEqual(detail.transition, {
    name: 'fade',
    duration: 300,
    easing: 'ease',
    reducedMotion: 'disable',
  });
  assert.deepEqual(detail.requirements, [
    {
      key: 'orders',
      source: 'sales/order',
      preload: 'client',
      params: { limit: 10 },
      when: true,
    },
  ]);
  assert.deepEqual(detail.inputs, { id: { type: 'string', required: true, default: 'x' } });

  const detailNoPerm = await resolveRoute(compiled, '/detail', {
    scope: { permissions: { facts: { canView: false } } },
  });
  assert.equal(detailNoPerm.status, 200);
  assert.equal(detailNoPerm.requirements[0].when, false);

  const param = await resolveRoute(compiled, '/param/42?x=1', { scope: scope() });
  assert.equal(param.status, 200);
  assert.equal(param.name, 'param');
  assert.deepEqual(param.params, { id: '42' });
  assert.deepEqual(param.query, { x: '1' });
  assert.deepEqual(param.guards, ['allow']);

  const wildcard = await resolveRoute(
    compileRouter({ name: 'w', routes: [{ path: '/docs/*', to: 'app/docs', name: 'docs' }] }),
    '/docs/a/b/c',
    {},
  );
  assert.equal(wildcard.status, 200);
  assert.deepEqual(wildcard.params, { '*': 'a/b/c' });
});

test('resolveRoute enforces guards, deny fallbacks, redirects and redirect loops', async () => {
  const compiled = compileRouter(fullRouter());

  const denied = await resolveRoute(compiled, '/param/42', {
    scope: { permissions: { facts: { canView: false } } },
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.name, null);
  assert.deepEqual(denied.guards, ['deny']);
  assert.deepEqual(codePaths(denied.diagnostics), ['ROUTER_ACCESS_DENIED@guard']);

  const denyRoute = await resolveRoute(compiled, '/deny', { scope: scope() });
  assert.equal(denyRoute.status, 403);
  assert.deepEqual(codePaths(denyRoute.diagnostics), ['ROUTER_ACCESS_DENIED@guard']);

  const denyRedirect = await resolveRoute(compiled, '/deny-redirect', { scope: scope() });
  assert.equal(denyRedirect.status, 302);
  assert.deepEqual(denyRedirect.redirect, { path: '/forbidden', replace: false });
  assert.deepEqual(denyRedirect.guards, ['deny']);
  assert.deepEqual(denyRedirect.diagnostics, []);

  const guardRedirect = await resolveRoute(
    {
      name: 'g',
      routes: [
        {
          path: '/private',
          to: 'app/private',
          name: 'private',
          guard: false,
          redirect: { to: '/login', query: { next: '/private' } },
        },
        { path: '/login', to: 'app/login', name: 'login' },
      ],
    },
    '/private',
    { scope: scope() },
  );
  assert.equal(guardRedirect.status, 302);
  assert.deepEqual(guardRedirect.redirect, { path: '/login?next=%2Fprivate', replace: false });

  const legacy = await resolveRoute(compiled, '/legacy', { scope: scope() });
  assert.equal(legacy.status, 302);
  assert.deepEqual(legacy.redirect, { path: '/new', replace: false });

  const withParams = await resolveRoute(compiled, '/old/7', { scope: scope() });
  assert.equal(withParams.status, 303);
  assert.deepEqual(withParams.redirect, { path: '/orders/7?from=old', replace: true });

  const loop = {
    name: 'loop',
    routes: [
      { path: '/a', to: 'app/a', name: 'a', redirect: '/b' },
      { path: '/b', to: 'app/b', name: 'b', redirect: '/a' },
    ],
  };
  assert.deepEqual(validateRouter(loop), []);
  const loopResult = await resolveRoute(compileRouter(loop), '/a', {});
  assert.equal(loopResult.status, 500);
  assert.deepEqual(codePaths(loopResult.diagnostics), ['ROUTER_REDIRECT_LOOP@redirect']);
  assert.match(loopResult.diagnostics[0].message, /exceeds 5 redirects/);

  const missing = await resolveRoute(compiled, '/nope', { scope: scope() });
  assert.equal(missing.status, 404);
  assert.deepEqual(codePaths(missing.diagnostics), ['ROUTER_UNKNOWN_ROUTE@routes']);

  const fallback = {
    name: 'fb',
    notFound: 'app/not-found',
    forbidden: 'app/forbidden',
    routes: [{ path: '/deny', to: 'app/x', name: 'deny', guard: false }],
  };
  assert.deepEqual(validateRouter(fallback), []);
  const forbiddenFallback = await resolveRoute(fallback, '/deny', { scope: scope() });
  assert.equal(forbiddenFallback.status, 403);
  assert.deepEqual(forbiddenFallback.diagnostics, []);
  const notFoundFallback = await resolveRoute(fallback, '/missing', { scope: scope() });
  assert.equal(notFoundFallback.status, 404);
  assert.deepEqual(notFoundFallback.diagnostics, []);
});

test('resolveRoute runs sync and async guards with input, timeout, error and abort handling', async () => {
  const compiled = compileRouter(fullRouter());

  const missingResolver = await resolveRoute(compiled, '/async', { scope: scope() });
  assert.equal(missingResolver.status, 500);
  assert.deepEqual(missingResolver.guards, ['error']);
  assert.deepEqual(codePaths(missingResolver.diagnostics), ['ROUTER_GUARD_ERROR@guard']);
  assert.match(missingResolver.diagnostics[0].message, /No guard resolver is registered for 'checkAccess'/);

  const allow = await resolveRoute(compiled, '/async', {
    scope: scope(),
    clock: createManualRouterClock(0),
    guardResolver: async () => true,
  });
  assert.equal(allow.status, 200);
  assert.deepEqual(allow.guards, ['allow']);

  const deny = await resolveRoute(compiled, '/async', {
    scope: scope(),
    clock: createManualRouterClock(0),
    guardResolver: async () => false,
  });
  assert.equal(deny.status, 403);
  assert.deepEqual(deny.guards, ['deny']);

  const rejected = await resolveRoute(compiled, '/async', {
    scope: scope(),
    clock: createManualRouterClock(0),
    guardResolver: async () => {
      throw new Error('boom');
    },
  });
  assert.equal(rejected.status, 500);
  assert.deepEqual(codePaths(rejected.diagnostics), ['ROUTER_GUARD_ERROR@guard']);
  assert.match(rejected.diagnostics[0].message, /rejected: boom/);

  const nonBoolean = await resolveRoute(compiled, '/async', {
    scope: scope(),
    clock: createManualRouterClock(0),
    guardResolver: async () => 'yes',
  });
  assert.equal(nonBoolean.status, 500);
  assert.deepEqual(codePaths(nonBoolean.diagnostics), ['ROUTER_GUARD_NOT_BOOLEAN@guard']);

  const syncNonBoolean = await resolveRoute(
    { name: 'nb', routes: [{ path: '/', to: 'app/a', name: 'a', guard: '1 + 1' }] },
    '/',
    { scope: scope() },
  );
  assert.equal(syncNonBoolean.status, 500);
  assert.deepEqual(codePaths(syncNonBoolean.diagnostics), ['ROUTER_GUARD_NOT_BOOLEAN@guard']);

  const missingPathGuard = await resolveRoute(
    {
      name: 'mg',
      routes: [{ path: '/', to: 'app/a', name: 'a', guard: 'permissions.facts.missing' }],
    },
    '/',
    { scope: scope() },
  );
  assert.equal(missingPathGuard.status, 403);
  assert.deepEqual(missingPathGuard.guards, ['deny']);

  const asyncRouter = {
    name: 'a',
    routes: [
      {
        path: '/items/:id',
        to: 'app/item',
        name: 'item',
        guard: { key: 'checkAccess', input: { id: { $expr: 'args.route.params.id' } } },
      },
    ],
  };
  let seen = null;
  const withInput = await resolveRoute(asyncRouter, '/items/42', {
    scope: scope(),
    clock: createManualRouterClock(0),
    guardResolver: async (request) => {
      seen = request;
      return true;
    },
  });
  assert.equal(withInput.status, 200);
  assert.deepEqual(seen, {
    key: 'checkAccess',
    input: { id: '42' },
    route: {
      params: { id: '42' },
      query: {},
      path: '/items/42',
      name: 'item',
      meta: {},
    },
  });

  const clock = createManualRouterClock(0);
  const pending = resolveRoute(compiled, '/async', {
    scope: scope(),
    clock,
    guardResolver: () => new Promise(() => {}),
  });
  assert.equal(clock.pendingCount(), 1);
  clock.advance(10000);
  const timedOut = await pending;
  assert.equal(timedOut.status, 503);
  assert.deepEqual(timedOut.guards, ['timeout']);
  assert.deepEqual(codePaths(timedOut.diagnostics), ['ROUTER_GUARD_TIMEOUT@guard']);
  assert.match(timedOut.diagnostics[0].message, /exceeded 10000 ms/);
  assert.equal(clock.pendingCount(), 0);

  const customClock = createManualRouterClock(0);
  const customPending = resolveRoute(
    compileRouter({
      name: 't',
      routes: [{ path: '/', to: 'app/a', name: 'a', guard: { key: 'check', timeoutMs: 100 } }],
    }),
    '/',
    { scope: scope(), clock: customClock, guardResolver: () => new Promise(() => {}) },
  );
  customClock.advance(100);
  const customTimeout = await customPending;
  assert.equal(customTimeout.status, 503);
  assert.match(customTimeout.diagnostics[0].message, /exceeded 100 ms/);

  const controller = new AbortController();
  const abortPending = resolveRoute(compiled, '/async', {
    scope: scope(),
    signal: controller.signal,
    clock: createManualRouterClock(0),
    guardResolver: () => new Promise(() => {}),
  });
  controller.abort();
  assert.equal(await abortPending, null);

  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  assert.equal(await resolveRoute(compiled, '/', { scope: scope(), signal: alreadyAborted.signal }), null);
});

test('resolveRoute validates requirements, inputs, malformed locations, error boundaries and profiles', async () => {
  const requirementRouter = compileRouter({
    name: 'rb',
    routes: [
      {
        path: '/',
        to: 'app/a',
        name: 'a',
        requirements: {
          dataSources: [{ key: 'orders', source: 'sales/order', when: '1', preload: 'both' }],
        },
      },
    ],
  });
  const requirement = await resolveRoute(requirementRouter, '/', { scope: scope() });
  assert.equal(requirement.status, 500);
  assert.deepEqual(codePaths(requirement.diagnostics), ['ROUTER_REQUIREMENT_INVALID@requirements.orders.when']);

  const inputError = await resolveRoute(
    compileRouter({
      name: 'ie',
      routes: [
        {
          path: '/',
          to: 'app/a',
          name: 'a',
          inputs: { id: { $expr: 'values.missing' } },
        },
      ],
    }),
    '/',
    { scope: { values: {} } },
  );
  assert.equal(inputError.status, 500);

  const compiled = compileRouter(fullRouter());
  const malformedQuery = await resolveRoute(compiled, '/?a=%E0%A4%A', { scope: scope() });
  assert.equal(malformedQuery.status, 404);
  assert.deepEqual(codePaths(malformedQuery.diagnostics), ['ROUTER_UNKNOWN_ROUTE@location']);
  assert.match(malformedQuery.diagnostics[0].message, /Malformed percent-encoding/);

  const withBoundaries = {
    name: 'eb',
    errorBoundary: 'app/error',
    routes: [{ path: '/', to: 'app/home', name: 'home', errorBoundary: 'app/local-error' }],
  };
  assert.deepEqual(validateRouter(withBoundaries), []);
  const resolved = await resolveRoute(withBoundaries, '/', { scope: scope() });
  assert.equal(resolved.status, 200);
  assert.equal(resolved.errorBoundary, 'app/local-error');
  const missing = await resolveRoute(withBoundaries, '/x', { scope: scope() });
  assert.equal(missing.status, 404);
  assert.equal(missing.errorBoundary, 'app/error');

  const email = await resolveRoute(compiled, '/', { scope: scope(), profile: 'email' });
  assert.equal(email.status, 500);
  assert.deepEqual(codePaths(email.diagnostics), ['PROFILE_ROUTER_UNSUPPORTED@']);
  assert.match(email.diagnostics[0].message, /email profile/);
  assert.equal(email.diagnostics[0].path, undefined);

  const print = await resolveRoute(compiled, '/', { scope: scope(), profile: 'print' });
  assert.equal(print.status, 500);
  assert.deepEqual(codePaths(print.diagnostics), ['PROFILE_ROUTER_UNSUPPORTED@']);
  assert.match(print.diagnostics[0].message, /print profile/);

  // Layout outlet check: layout slot content does not satisfy a default child outlet.
  const layoutRouter = {
    name: 'lr',
    routes: [
      {
        path: '/',
        to: 'app/home',
        name: 'home',
        layout: { type: 'app/shell', slot: 'content' },
        children: [{ path: 'detail', to: 'app/detail', name: 'detail' }],
      },
    ],
  };
  const layout = await resolveRoute(layoutRouter, '/detail', { scope: scope() });
  assert.equal(layout.status, 500);
  assert.deepEqual(codePaths(layout.diagnostics), ['ROUTER_SLOT_MISSING@outlet']);
  assert.match(layout.diagnostics[0].message, /Child outlet 'default' is not provided by layout app\/shell/);
});

test('Checklist B F1: async guard expr outside route scope fails closed without calling the resolver', async () => {
  let calls = 0;
  const router = {
    name: 'f1',
    routes: [
      {
        path: '/',
        to: 'app/a',
        name: 'a',
        guard: { key: 'g', expr: 'values.admin == true' },
      },
    ],
  };
  // Static validation rejects the forbidden root before any resolution happens.
  assert.deepEqual(codePaths(validateRouter(router)), ['EXPR_PATH_UNAUTHORIZED@routes[0].guard.expr']);

  const forbidden = await resolveRoute(router, '/', {
    scope: { permissions: { facts: {} } },
    clock: createManualRouterClock(0),
    guardResolver: async () => {
      calls += 1;
      return true;
    },
  });
  assert.equal(forbidden.status, 500);
  assert.equal(calls, 0);
  assert.deepEqual(codePaths(forbidden.diagnostics), ['EXPR_PATH_UNAUTHORIZED@routes[0].guard.expr']);

  // Defense in depth: even when a caller hand-builds a compiled plan that bypasses
  // validation, an async guard expr evaluation error is ROUTER_GUARD_ERROR and the
  // resolver is never invoked (spec/router-v1.md §4.1 expr-first rule).
  const bypassed = compileRouter({
    name: 'f1b',
    routes: [{ path: '/', to: 'app/a', name: 'a', guard: { key: 'g', expr: 'permissions.facts.missingFlag' } }],
  });
  bypassed.diagnostics = [];
  const evalError = await resolveRoute(bypassed, '/', {
    scope: { permissions: { facts: {} } },
    clock: createManualRouterClock(0),
    guardResolver: async () => {
      calls += 1;
      return true;
    },
  });
  assert.equal(evalError.status, 500);
  assert.equal(calls, 0);
  assert.deepEqual(evalError.guards, ['error']);
  assert.deepEqual(codePaths(evalError.diagnostics), ['ROUTER_GUARD_ERROR@guard']);
});

test('Checklist B F1: malformed guard fails loud instead of resolving unguarded', async () => {
  const router = {
    name: 'f1m',
    routes: [{ path: '/', to: 'app/a', name: 'a', guard: { $expr: 'values.admin == true' } }],
  };
  assert.deepEqual(codePaths(validateRouter(router)), ['UI_SCHEMA_INVALID@routes[0].guard']);
  const compiled = compileRouter(router);
  assert.equal(compiled.routes[0].guard, null);

  for (const input of [router, compiled]) {
    const resolution = await resolveRoute(input, '/', { scope: scope() });
    assert.equal(resolution.status, 500);
    assert.deepEqual(resolution.guards, []);
    assert.deepEqual(codePaths(resolution.diagnostics), ['UI_SCHEMA_INVALID@routes[0].guard']);
  }

  // Non-guard compile errors do not trip the guard gate: resolution proceeds as before.
  const otherError = compileRouter({
    name: 'f1o',
    routes: [{ path: 'no-slash', to: 'app/a', name: 'a' }],
  });
  assert.ok(otherError.diagnostics.some((diagnostic) => diagnostic.severity === 'error'));
  const proceeded = await resolveRoute(otherError, '/no-slash', { scope: scope() });
  assert.notEqual(proceeded.status, 500);
});

test('Checklist B F1: validateRouter rejects values/data/services roots in route-scope expressions', () => {
  const mk = (extra) => ({ name: 'r', routes: [{ path: '/', to: 'app/a', name: 'a', ...extra }] });
  const unauthorized = (router) =>
    validateRouter(router).filter((diagnostic) => diagnostic.code === 'EXPR_PATH_UNAUTHORIZED');

  assert.equal(unauthorized(mk({ guard: 'values.ok' })).length, 1);
  assert.equal(unauthorized(mk({ guard: { kind: 'path', path: 'data.ok' } })).length, 1);
  assert.equal(unauthorized(mk({ guard: { key: 'g', expr: 'services.ok == true' } })).length, 1);
  assert.equal(unauthorized(mk({ guard: { key: 'g', input: { x: { $expr: 'values.x' } } } })).length, 1);
  assert.equal(unauthorized(mk({ inputs: { x: { $expr: 'data.x' } } })).length, 1);
  assert.equal(
    unauthorized(mk({ redirect: { to: '/x', params: { id: { $expr: 'services.id' } } } })).length,
    1,
  );
  assert.equal(
    unauthorized(
      mk({
        requirements: {
          dataSources: [{ key: 'k', source: 's/x', when: 'values.ok', preload: 'both' }],
        },
      }),
    ).length,
    1,
  );
  // Nested occurrences inside ops/calls are found too, and clean scopes stay clean.
  assert.equal(unauthorized(mk({ guard: 'not(values.ok)' })).length, 1);
  assert.deepEqual(validateRouter(mk({ guard: 'permissions.facts.canView' })), []);
  assert.deepEqual(
    validateRouter(mk({ inputs: { x: { $expr: 'args.route.params.id' } } })),
    [],
  );
  assert.deepEqual(validateRouter(mk({ guard: { key: 'g', expr: 'args.route.name == "a"' } })), []);
});

test('Checklist B F2: async guard without an injected clock fails loud instead of hanging', async () => {
  const router = {
    name: 'f2',
    routes: [{ path: '/', to: 'app/a', name: 'a', guard: { key: 'g' } }],
  };
  let calls = 0;
  const noClock = await resolveRoute(router, '/', {
    scope: scope(),
    guardResolver: async () => {
      calls += 1;
      return true;
    },
  });
  assert.equal(noClock.status, 500);
  assert.deepEqual(noClock.guards, ['error']);
  assert.deepEqual(codePaths(noClock.diagnostics), ['ROUTER_GUARD_ERROR@guard']);
  assert.match(noClock.diagnostics[0].message, /requires an injected clock with setTimeout/);
  assert.equal(calls, 0);

  // A clock without setTimeout is equally insufficient (now() alone cannot arm the timeout).
  const nowOnly = await resolveRoute(router, '/', {
    scope: scope(),
    clock: { now: () => 0 },
    guardResolver: async () => true,
  });
  assert.equal(nowOnly.status, 500);
  assert.match(nowOnly.diagnostics[0].message, /requires an injected clock with setTimeout/);

  // With a manual clock the timeout still fires deterministically (no hang, no real timers).
  const clock = createManualRouterClock(0);
  const pending = resolveRoute(router, '/', {
    scope: scope(),
    clock,
    guardResolver: () => new Promise(() => {}),
  });
  assert.equal(clock.pendingCount(), 1);
  clock.advance(10000);
  const timedOut = await pending;
  assert.equal(timedOut.status, 503);
  assert.deepEqual(codePaths(timedOut.diagnostics), ['ROUTER_GUARD_TIMEOUT@guard']);

  // Sync-only routes keep working without any clock.
  const syncOnly = await resolveRoute(
    { name: 's', routes: [{ path: '/', to: 'app/a', name: 'a', guard: true }] },
    '/',
    { scope: scope() },
  );
  assert.equal(syncOnly.status, 200);
  assert.deepEqual(syncOnly.guards, ['allow']);
});
