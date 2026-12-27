# @bitcode/ui-json-nuxt

Nuxt SSR module for ui-json v1: registers the Vite codegen plugin, serves SSR documents
through a Nitro route, emits a hydration payload island, and provides an explicit
`useUiJsonDocument` composable. The Nuxt package is optional (`peerDependencies: nuxt
>=3.0.0`, optional) and contains no duplicated rendering semantics: it uses the core
`renderPlan` / `renderSsrDocument` and `@bitcode/ui-json-web` for previews.

## Usage

```ts
// nuxt.config.ts
import { createUiJsonNuxtModule } from '@bitcode/ui-json-nuxt/module';

export default defineNuxtConfig({
  modules: [createUiJsonNuxtModule({ documentsDir: 'src/ui', outDir: 'src/generated/ui' })],
});
```

or register the module function directly:

```ts
import { uiJsonNuxtModule } from '@bitcode/ui-json-nuxt';
export default defineNuxtConfig({ modules: [uiJsonNuxtModule] });
```

Module options (also read from `nuxt.options.uiJson` and merged with inline options):
`documentsDir` (default `src/ui`), `outDir` (default from workspace or `src/generated/ui`),
`schemaDir`, `routePrefix` (default `/_ui-json`), `router`, `guardResolver`,
`routeDocuments`, `baseUrl`, `resolveRequest`, etc.

### Module behavior

`createUiJsonNuxtModule(options)` / `uiJsonNuxtModule(nuxt, inlineOptions?)`:

- merges `nuxt.options.uiJson` with inline options (base `resolveRequest`, `codegenOutDir`
  and `baseUrl` are preserved);
- registers the `@bitcode/ui-json-web/vite` codegen plugin via `nuxt.addVitePlugin` when
  available, else pushes it into `nuxt.options.vite.plugins`;
- registers the SSR Nitro handler via `nuxt.addServerHandler` when available, else
  `nuxt.hook('nitro:config', ...)`, else `nuxt.options.nitro.handlers`;
- sets `nuxt.options.runtimeConfig.public.uiJson = { baseUrl, codegenOutDir, routePrefix }`;
- returns `{ options, routePrefix, vitePlugin, nitroHandler, vitePluginRegistered,
  nitroHandlerRegistered }`.

## SSR handler (`@bitcode/ui-json-nuxt/ssr`)

`createUiJsonSsrHandler(options)` and `createUiJsonNitroHandler(options)` return handlers
that map a request to a compiled document and render it:

- Route: `<routePrefix>/<documentName>` (default `/_ui-json/<name>`). Document names must
  match `DOCUMENT_ROUTE_NAME_RE`; an invalid name is `UI_NUXT_DOCUMENT_NAME_INVALID` and a
  missing document is `UI_NUXT_DOCUMENT_NOT_FOUND` (both HTTP 404).
- Loads `<codegenOutDir>/<name>/compiled.json` (`loadCompiledDocument`) and renders with
  the core `renderSsrDocument`.
- Router mode (`options.router` + optional `guardResolver`, `routeDocuments`) resolves a
  route with the core router (`resolveRoute`), maps 302/303/403/404/500 to fallback
  component types (`router.forbidden`, `router.notFound`, `router.errorBoundary` by last
  segment; route names kebab-cased), and merges route `requirements` (route-only `ssr`/`both`
  data sources are loaded; route-only `client` sources seed `data=null` with
  `meta.status='idle'`).
- Preload policy is merged from `buildPreloadPolicy(compiled)`, route policy, and request
  overrides.
- Response shape:
  ```ts
  interface UiJsonSsrResponse {
    ok: boolean;
    documentName: string;
    status: number;
    headers: Record<string, string>;
    body: string;
    html: string;
    head: UseHeadInput;
    useHead: UseHeadInput;
    hydration: {
      stateKey: string;
      snapshot: unknown;
      snapshotText: string;
      payloadText: string;
      islandHtml: string;
    };
    plan: RenderPlanResult;
    diagnostics: Diagnostic[];
    compiledPath: string;
    route?: unknown;
  }
  ```
- `payloadText` is produced with the core `escapeJsonIsland` so `</script>` inside the
  hydration snapshot cannot break out of the island.
- Nitro handler: `(event: UiJsonNitroEvent) => Promise<Response>`, reading the path from
  `event.path ?? event.node.req.url`, params from `event.context.params`, and an optional
  `resolveRequest(event)` hook.

Constants: `HYDRATION_STATE_PREFIX = 'ui-json:'`,
`HYDRATION_ISLAND_ATTR = 'data-bc-hydration'`,
`HYDRATION_STATE_ATTR = 'data-bc-hydration-state'`,
`DEFAULT_ROUTE_PREFIX = '/_ui-json'`, `DOCUMENT_ROUTE_NAME_RE`.

## Composable (`@bitcode/ui-json-nuxt/composable`)

```ts
const { ok, hydrationMismatch, compiled, snapshot, plan, previewHtml, useHeadInput, diagnostics } =
  useUiJsonDocument('order-card', scope);
```

- Reads the hydration snapshot from an explicit `deps.payload`, an injected/global
  `useState(hydrationStateKey(name))`, or the DOM island via `readHydrationIsland(doc,
  stateKey)` (`script[data-bc-hydration-state="ui-json:<name>"]`, then
  `script[data-bc-hydration]`). A DOM-read snapshot is written back into the state ref.
- Validates with the core `validateHydrationSnapshot`. Missing, invalid or divergent
  snapshots surface `HYDRATION_MISMATCH`.
- Merges provided scope values/data/meta/permissions over the snapshot and verifies parity
  with `compareHydrationSnapshotParity`.
- Renders the `web` plan through the core `renderPlan` and compares it with `web-ssr` via
  `compareHydrationPlans`. Preview HTML comes from the web preview renderer.
- Head input comes from `toUseHeadInput` and is registered with `useHead`.
- `mode?: 'hydrate' | 'render'` (default `hydrate`).
- Dependencies are injectable (`useState`, `useHead`, `document`, `loadCompiled`, `payload`,
  `translate`, `head`) for testing.

## Tests

```bash
node --test --test-reporter=spec test/nuxt-module.test.mjs
```
