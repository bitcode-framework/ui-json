# ui-json RouterDocument v1

Normative contract for the separate `RouterDocument` artifact, the standalone `DocumentHead`
artifact, routes, nested matching, params/query, guards, redirects, layouts/outlets,
keep-alive/transitions, route-level requirements, head metadata, SSR status mapping and
diagnostics. Aligned with `ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`)
§10.2 and Amendment 3. The machine-readable shape is
[`../schema/v1/router.schema.json`](../schema/v1/router.schema.json) (root `oneOf`
`routerDocument` | `documentHead`).

A `RouterDocument` is **not** a ui-json document: it has its own file/artifact and is never passed
to a renderer as a document. It references documents by logical component `type` (or a layout
composite). A `DocumentHead` is also **not** a ui-json document: it is standalone head metadata
for a host/site/page when no `RouterDocument` is present.

## 1. Shape

```json
{
  "name": "erp-router",
  "routes": [
    { "path": "/", "to": "app/home", "name": "home", "titleKey": "nav.home" },
    {
      "path": "/sales/orders/new",
      "to": "sales/order-form",
      "name": "orderNew",
      "layout": "app/shell",
      "inputs": { "mode": "create" },
      "guard": "hasPermission(permissions, \"sales.create\")",
      "titleKey": "orders.new.title"
    },
    {
      "path": "/sales/orders/:id",
      "to": "sales/order-detail",
      "name": "orderEdit",
      "layout": {
        "type": "app/shell",
        "slot": "content",
        "slots": { "sidebar": { "component": "app/sidebar" } }
      },
      "inputs": { "orderId": { "$expr": "args.route.params.id" } },
      "guard": { "$expr": "permissions.canViewOrders" },
      "redirect": { "to": "/sales/orders/new", "query": { "from": "legacy" } },
      "titleKey": "orders.edit.title",
      "keepAlive": { "max": 2, "evict": "lru", "scope": "route" },
      "transition": { "name": "slide-left", "duration": 200, "easing": "ease-out" },
      "requirements": {
        "dataSources": [
          { "key": "order", "source": "records.show", "params": { "id": { "$expr": "args.route.params.id" } }, "preload": "both" }
        ]
      },
      "head": { "description": { "key": "orders.edit.desc" }, "robots": "noindex,follow" }
    },
    { "path": "/legacy", "to": "app/home", "redirect": "/" },
    { "path": "/admin/*", "to": "app/admin", "name": "admin" }
  ],
  "notFound": "app/not-found",
  "forbidden": "app/forbidden",
  "errorBoundary": "app/error",
  "head": { "title": { "key": "app.title" }, "twitter": { "card": "summary_large_image" } }
}
```

### 1.1 RouterDocument root fields

| Root field | Required | Contract |
|---|---|---|
| `name` | yes | lowercase kebab document name (`^[a-z][a-z0-9-]*$`) |
| `routes` | yes | non-empty array of routes |
| `notFound` | no | component `type` rendered for unmatched paths |
| `forbidden` | no | component `type` rendered when a guard returns `false` |
| `errorBoundary` | no | component `type` rendered for route errors (guard error, requirement error, render error) |
| `head` | no | head descriptor (§6.2) applied to all matched routes unless overridden |
| `meta` | no | static route metadata map (§4.3) inherited by child routes |

Route fields:

| Field | Required | Contract |
|---|---|---|
| `path` | yes (root routes) / yes (child routes) | absolute path pattern for root routes; relative path (or `""` index) for child routes (§2) |
| `to` | no* | component `type` of the route document; *required unless the route has `redirect` or `children` (layout/grouping route) |
| `name` | no | unique route name (`^[A-Za-z_][A-Za-z0-9_]*$`) |
| `inputs` | no | map input name → value-or-expression, evaluated in route scope (§4) |
| `guard` | no | boolean expression-typed/literal or async guard object (§4.1) |
| `redirect` | no | string (target path or route name) or `{ to, params?, query?, replace? }` |
| `layout` | no | layout descriptor: component `type` or object `{ type, slot?, slots? }` (§7) |
| `outlet` | no | outlet name where this child route's content renders in its parent (§2.3); default `"default"`; root routes may only omit it or set `"default"` |
| `children` | no | non-empty array of child routes (§2) |
| `titleKey` | no | string literal i18n key for the `<title>` (sugar for `head.title`; both together = `ROUTER_HEAD_CONFLICT`) |
| `head` | no | head descriptor merged over ancestor/router/standalone/host head (§6.2) |
| `keepAlive` | no | boolean or `{ max?, evict?, scope? }` keep-alive policy (§8) |
| `transition` | no | closed transition token or object `{ name, duration, easing?, reducedMotion? }` (§9) |
| `requirements` | no | `{ dataSources: [ ... ] }` route-level data preload/fetch policy (§5) |
| `errorBoundary` | no | component `type` rendered for errors in this route subtree (nearest ancestor wins) |
| `meta` | no | static route metadata map merged shallowly (§4.3) |

There is no `kind`, `id`, or document marker field. Unknown fields are rejected by schema.
`name` uniqueness and normalized-pattern uniqueness are validated statically
(`ROUTER_DUPLICATE_ROUTE`).

## 2. Path grammar, nesting and matching

### 2.1 Path grammar

A root route `path` matches
`^/((?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*)(?:/(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*))*)?(?:/\*)?$`.

A child route `path` is either the empty string `""` (index route) or a **relative** pattern
matching
`^(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*)(?:/(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*))*(?:/\*)?$`
(no leading `/`). A child path starting with `/` is `ROUTER_NESTED_INVALID`.

- Full child pattern = normalized parent full path + `/` + child relative pattern; an index child
  (`path: ""`) resolves to the normalized parent full path (without trailing slash). Nested
  routing may be arbitrarily deep; parameter names must be unique across the whole matched chain
  (`:id` in parent and child is `ROUTER_DUPLICATE_ROUTE`).
- `:param` matches exactly **one non-empty segment** (no `/`); parameter names are valid
  identifiers and unique within a route chain (`ROUTER_DUPLICATE_ROUTE` otherwise).
- `*` is allowed only as the **final** segment (root `/admin/*`, child `files/*`) and matches the
  remainder (zero or more segments); it is exposed as `args.route.params["*"]`.
- Static segments match literally (case-sensitive).
- **Trailing slash is insignificant**: `/orders` and `/orders/` match the same route. The root `/`
  is the only empty path. Normalized full path removes trailing slash except for root `/`.
- Percent-decoding: matched `:param` values and query keys/values are percent-decoded after
  splitting; a malformed percent sequence is a match/navigation error (`ROUTER_UNKNOWN_ROUTE` or
  fail-loud host error). `+` in query strings decodes to a space; `+` in path segments does not.
- Query string values are strings; repeated keys yield the last value (baseline; host adapters MUST
  document any override).

### 2.2 Matching rule (final)

Matching is **first-match in document order**, with nested routes flattened deterministically by
pre-order depth-first traversal: a route is tested before its children, and siblings are tested
in array order. There is no specificity ranking/scoring and no hidden priority: static-vs-param
priority MUST be expressed by route order. Two routes with identical normalized full patterns are
rejected statically (`ROUTER_DUPLICATE_ROUTE`). A route with `children` and its own `path` is
matched like any other route; if neither it nor a child matches, matching continues with the next
sibling of the parent.

### 2.3 Nested rendering and `$outlet`

- The matched route chain is root route → child → grandchild … Each matched route node renders its
  document (when `to` is present and no `redirect` fires) as a frame around the child content.
- `$outlet` is a control node in a route document: `{ "$outlet": "<outletName>" }` where
  `<outletName>` defaults to `"default"`. It renders the matched descendant subtree whose
  effective `outlet` equals `<outletName>`. `$outlet` has no children and no other fields.
- A child route's `outlet` names the outlet in its nearest ancestor document/layout that renders
  it (default `"default"`). A route document without a `$outlet` control node cannot host child
  routes: if a matched child expects an outlet that the parent document does not declare (and the
  parent layout does not receive it as a layout slot), the error is `ROUTER_SLOT_MISSING`.
  Declaring two `$outlet` nodes with the same outlet name in one matched document is
  `ROUTER_LAYOUT_INVALID`.
- A parent route without `to` is a layout/grouping route: it renders its `layout` (if any) with
  child content in the layout's slot named `outlet` (default `"default"`), or transparently
  renders children directly when it has no layout.
- A route with `redirect` never renders its document or children; it redirects as a whole.
- The matched chain ends at a leaf route (or a parent whose remaining children are unmatched,
  which is a match failure → `ROUTER_UNKNOWN_ROUTE`).

## 3. Parameters and query

- Missing required `:param` in a navigation or redirect is `ROUTER_PARAM_MISSING` (fail loud; no
  partial URL built).
- Extra params not present in the target route chain are `ROUTER_UNKNOWN_ROUTE` (fail-loud).
- `args.route` shape: `{ "params": {...}, "query": {...}, "path": "/matched/url", "name": "routeName" | null, "meta": {...} }`
  (`params` includes all params from the matched chain; `meta` is the inherited static map §4.3).
- Route `inputs` evaluate in route scope (below) and are passed to the route document as inputs
  (`args.<input>`); the document receives no implicit route data other than these inputs.
- Nested routes share the same `args.route` (params/query/path/name are those of the matched full
  route); child route `inputs` evaluate in the same route scope.

## 4. Route scope, guards and meta

### 4.1 Route scope and guard forms

Evaluated scope for `guard`, `inputs`, `requirements.dataSources[].params`/`when` and dynamic
redirect values:

| Root | Available |
|---|---|
| `args.route` | `{ params, query, path, name, meta }` |
| `permissions` | read-only `PermissionFacts` |
| `meta` | baseline meta (`mode`, `locale`, `dir`, `errors`, `touched`, `pending`, `data`) |

`values` and `data` are **not** in route scope (no document state/data exists before the route
document is mounted). Referencing them is `EXPR_PATH_MISSING`/`EXPR_PATH_UNAUTHORIZED`.

`guard` has two forms:

1. **Sync guard**: boolean expression-typed/literal evaluated synchronously; a non-boolean result
   is `ROUTER_GUARD_NOT_BOOLEAN`.
2. **Async guard object**: `{ "key": "<guardKey>", "expr"?: <expressionOrBoolean>, "input"?: { <name>: valueOrExpr }, "timeoutMs"?: <integer> }`:
   - `key` matches `^[a-z][a-zA-Z0-9._-]*$` and identifies a host-registered async guard resolver;
     there is no registry lookup by arbitrary expression/name.
   - `expr` (optional) is evaluated synchronously first in route scope; if it evaluates to `false`
     the guard resolves `false` immediately without calling the host resolver. A non-boolean
     `expr` result is `ROUTER_GUARD_NOT_BOOLEAN`.
   - `input` values are value-or-expressions evaluated in route scope and passed to the host
     resolver as `args.guard.input`.
   - `timeoutMs` is an integer in `100..60000`, default `10000`.
   - Host resolver contract: `resolveGuard({ key, input, route }) => Promise<boolean>` (or
     synchronous boolean). The resolved value MUST be a boolean; anything else is
     `ROUTER_GUARD_NOT_BOOLEAN`. Thrown/rejected resolver calls are `ROUTER_GUARD_ERROR`; exceeding
     `timeoutMs` is `ROUTER_GUARD_TIMEOUT`.
   - Expressions themselves remain fully synchronous: no promise/async/await in expressions.
   - Pending state: while an async guard navigates, the router exposes
     `status: "pending"` with `pendingGuardKey`/`targetRoute`; the previous route stays active
     until resolution. A newer navigation cancels the in-flight guard (host passes an
     `AbortSignal`); a cancelled result is discarded and never produces an error or state change.
   - Guard order for a matched chain: **parent → child sequentially**, including async guards;
     a parent guard failure stops evaluation before any child guard runs.
   - Redirect evaluation order: for each matched node root→leaf, its guard runs first; if it
     resolves `true` and the node declares a `redirect`, the redirect fires immediately (without
     evaluating deeper guards) and the target is re-matched; redirect chains are bounded by §5.
   - Guard `false` precedence (deterministic, identical client and SSR): that route node's
     `redirect` (if any) → router `forbidden` (403) → router `notFound` (404) → `ROUTER_ACCESS_DENIED`
     fail-loud with HTTP 403 host error page.

### 4.2 Route errors and error boundaries

Errors during guard resolution (`ROUTER_GUARD_ERROR`/`ROUTER_GUARD_TIMEOUT`), requirement loading,
route transition or route document rendering render the nearest `errorBoundary` declared on the
matched route chain (leaf → root), else the router root `errorBoundary`, else the host fallback
error page. The error boundary component receives inputs `{ "error": { "code": "<DIAG_CODE>",
"message": "<string>", "path"?: "<string>" }, "route": { "params": {...}, "query": {...},
"path": "<string>", "name": "<string|null>", "meta": {...} } }`. SSR status mapping for errors is
§10.

### 4.3 Route meta inheritance

`meta` is a static JSON-literal map (`string | number | boolean | null` values; no expressions,
no nested objects, at most 64 keys, string values at most 1024 characters). Merge order is router
root `meta` → each ancestor route `meta` → leaf route `meta`, shallow per key (child overrides).
The merged map is exposed as `args.route.meta`; reserved keys are absent (any key is allowed, no
magic behavior). `meta.mode` is not set implicitly: route `meta` may set `mode` (`"view"` or
`"edit"`) and the document reads route inputs as declared. Meta merging is deterministic and
locale-neutral.

## 5. Redirects and route requirements

### 5.1 Redirects

- String form: a leading `/` is a target path matched against `routes`; otherwise a target route
  `name`. Object form: `{ "to": <path|name>, "params"?: map, "query"?: map, "replace"?: boolean }`.
- `params`/`query` values are value-or-expression evaluated in the route scope.
- Target resolution uses the same matcher; an unknown target is `ROUTER_UNKNOWN_ROUTE`.
- Loops: a redirect chain longer than **5** redirects is `ROUTER_REDIRECT_LOOP` (fail loud, no
  infinite loop).
- `replace: false` (default) pushes history on the client and emits HTTP **302** on SSR;
  `replace: true` replaces history on the client and emits HTTP **303** on SSR for post-action
  navigations (a GET redirect with `replace: true` also emits 303). The HTTP `Location` header is
  the resolved target URL.
- Redirect target is validated statically when static (`ROUTER_UNKNOWN_ROUTE`), and at runtime when
  dynamic.

### 5.2 Route-level requirements

A route may declare `requirements`:

```json
"requirements": {
  "dataSources": [
    {
      "key": "order",
      "source": "records.show",
      "params": { "id": { "$expr": "args.route.params.id" } },
      "when": true,
      "preload": "both"
    }
  ]
}
```

- `dataSources` is a non-empty array of descriptors; `key` uses the dataSource key grammar
  (`spec/data-v1.md`), unique per route (duplicate key = `ROUTER_REQUIREMENT_INVALID`).
- `source` uses the dataSource source grammar (`spec/data-v1.md`) and `params`/`when` use the same
  value/evaluation rules as document `dataSources` (evaluated in route scope §4.1).
- `preload` is one of `"ssr"`, `"client"`, `"both"` (required, no default):
  - `ssr`: the requirement is loaded during SSR before route rendering; on client hydration the
    snapshot result is reused without refetch; subsequent client navigations to the route load it
    on the client.
  - `client`: SSR does not load it (route document sees the dataSource in `idle`/`loading` state);
    the client loads it on mount/navigation.
  - `both`: SSR loads it for initial HTML and the client refetches it on hydration and on every
    client navigation.
- Requirements accumulate root→leaf across the matched chain; a child descriptor with the same
  `key` replaces the ancestor descriptor deterministically.
- On SSR, `ssr`/`both` requirements run after all guards and redirects resolve and before the route
  document renders. A requirement error renders the route error boundary; there is no partial
  render.
- A document `dataSources` declaration with the same `key` must have the same `source` and
  equivalent `params` semantics as the route requirement; a mismatch is
  `ROUTER_DATA_SOURCE_CONFLICT` (fail-loud). A route requirement seeds `<root>.dataSources.<key>`
  and `data.<key>` under the same status/race rules as document dataSources
  (`spec/data-v1.md` §2), including cancellation/stale discard when params change or navigation
  is superseded.

## 6. Head metadata

### 6.1 Head descriptor fields

`head` (route or router root) and a standalone `DocumentHead` artifact use the same descriptor:

| Field | Contract |
|---|---|
| `title` | head text (§6.3); rendered as escaped `<title>` |
| `description` | head text; rendered as `<meta name="description" content="...">` |
| `canonical` | absolute `https://`/`http://` URL or root-relative path (`/...`), no whitespace, no fragment; rendered `<link rel="canonical">` |
| `robots` | closed enum: `index,follow`, `noindex,follow`, `index,nofollow`, `noindex,nofollow` |
| `openGraph` | object: `title?` head text, `description?` head text, `type?` (`website`, `article`, `product`, `profile`), `image?` absolute URL, `url?` absolute/root-relative URL, `siteName?` head text, `locale?` (`xx` or `xx-YY`) |
| `twitter` | object: `card?` (`summary`, `summary_large_image`), `title?` head text, `description?` head text, `image?` absolute URL, `site?` (`@handle` pattern) |
| `jsonLd` | one object or a non-empty array of objects; each object requires `@context` (string or object) and `@type` (string or non-empty array of strings); serialized UTF-8 size `<= 32768` bytes; escaped safely (§6.3) |
| `lang` | BCP 47 language tag (`^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$`) |
| `dir` | `ltr`, `rtl` |

All head fields are optional in a `head` object, but a head object must declare at least one
field. Unknown fields are schema-rejected. Invalid URLs/robots/types/sizes/JSON-LD shapes are
`ROUTER_HEAD_INVALID` (static validation when literal; runtime when derived from i18n params is
not allowed: head text is static key/literal only).

### 6.2 Standalone `DocumentHead` artifact and merge order

A standalone `DocumentHead` artifact is a JSON file whose root is the head descriptor itself
(`title`/`description`/`canonical`/`robots`/`openGraph`/`twitter`/`jsonLd`/`lang`/`dir`) and MUST
declare at least one of `title`, `description`, `canonical`, `robots`, `openGraph`, `twitter`,
`jsonLd`. Its `$id` is the router schema for machine validation; it is never a ui-json document
and never contains `$schema`, `schema_version` or `specVersion`.

Head merge order for a rendered page (later overrides earlier), per field:

1. host fallback head (host-provided defaults; never compiled into the document);
2. standalone `DocumentHead` artifact (if the host supplies one);
3. router root `head`;
4. route `head`/`titleKey` for each matched chain node root→leaf.

Scalar fields (`title`, `description`, `canonical`, `robots`, `lang`, `dir`, `jsonLd`) are
replaced wholesale by a later source. `openGraph` and `twitter` are merged per subfield (later
source's present subfields override earlier ones; absent subfields remain). `titleKey` is sugar
for `head.title = { "key": "<titleKey>" }`; declaring both `titleKey` and `head.title` on the
same route is `ROUTER_HEAD_CONFLICT`.

### 6.3 Escaping and SSR hydration

- All head text and attribute values are HTML-escaped (`&`, `<`, `>`, `"`, `'`). JSON-LD is
  serialized as JSON with `<` escaped as `\u003c` (and `>`/`&` optionally escaped) inside a
  `<script type="application/ld+json">` element; no raw closing-script sequence can appear.
- Missing i18n keys for head text emit `UI_I18N_KEY_MISSING` (warning) and render the key
  fallback; head text resolution is locale-dependent (uses current `meta.locale` and i18n catalog)
  and MUST produce byte-identical rendered head markup on SSR and client hydration for the same
  locale/meta.
- The client `web` profile reuses the SSR-rendered head when snapshot locale/meta matches; on
  hydration it only updates head nodes whose canonical serialized descriptor differs, never
  duplicating `<title>`/meta/link/JSON-LD nodes. `email` and `print` ignore interactive head
  updates and render the resolved head once statically (no scripts).
- Head metadata is inert for routing semantics: it never triggers navigation or actions.

## 7. Layouts, named slots and titles

- `layout` is either a component `type` string (equivalent to `{ "type": "<type>", "slot": "default" }`)
  or an object `{ "type": "<componentType>", "slot"?: "<slotName>", "slots"?: { "<slotName>": <layoutSlotBinding> } }`.
- The layout component is a composite whose manifest declares slots (`spec/components-v1.md` §4).
  Slot names follow the slot-name grammar; `default` always exists.
- `slot` (default `"default"`) is the slot receiving the route document/descendant subtree. If the
  layout has required slots other than `slot`, they MUST be filled by `slots` bindings or the
  build fails with `ROUTER_SLOT_MISSING`.
- `slots` maps a named layout slot to one of:
  - `{ "$outlet": "<outletName>" }` — renders the matched descendant subtree for that named
    outlet (default `"default"`); this is how named child outlets map onto named layout slots;
  - `{ "component": "<componentType>", "inputs"?: { "<name>": valueOrExpr } }` — renders a static
    component with inputs evaluated in route scope.
- Slot binding rules:
  - A binding target slot MUST be declared by the layout (`default` or a named slot in its
    manifest); an undeclared target is `ROUTER_UNKNOWN_SLOT`.
  - Two bindings targeting the same slot, or `slot` colliding with a `slots` key, is
    `ROUTER_LAYOUT_INVALID`.
  - A required layout slot without a binding (and without content assigned via `slot`) is
    `ROUTER_SLOT_MISSING`. Optional layout slots without a binding render the slot's manifest
    `fallback` when declared, otherwise nothing.
  - The layout wraps every route document matched beneath it; a child route without `layout`
    inherits the nearest ancestor layout unless it declares its own layout (which replaces the
    ancestor layout for that subtree). Inherited layout slot bindings are inherited with the
    layout; a child layout replaces the layout, its `slot`/`slots` and its bindings as a unit.
- `titleKey` is a string literal resolved through the host i18n catalog into `<title>`; a missing
  key emits `UI_I18N_KEY_MISSING` warning and renders the key. `titleKey` maps to `head.title`
  (§6).
- `<html lang="…" dir="…">` comes from merged head `lang`/`dir` then `meta.locale` / `meta.dir`;
  `meta.mode` is set by the route document/host (`view` for detail pages).
- `meta.viewport` does not exist; responsive layout uses style `breakpoints`.

## 8. Keep-alive policy

`keepAlive` is a boolean or object `{ "max"?: integer, "evict"?: "lru" | "fifo", "scope"?: "route" | "outlet" }`:

- `false` (default): the route subtree unmounts when navigating away; state is destroyed.
- `true` is equivalent to `{ "max": 1, "evict": "lru", "scope": "route" }`.
- `max` is an integer in `1..50` (default `1`); `evict` is `"lru"` (default) or `"fifo"`.
- `scope: "route"` keys a cache entry by the matched route chain identity (route `name` when
  present, else normalized full path); `scope: "outlet"` keys by the outlet instance
  (parent route identity + outlet name), preserving nested child content across sibling
  navigation inside the same parent outlet.
- Lifecycle events (host/renderer hooks; no new expression effects): first render **mount**;
  navigating away while retained marks the entry **deactivate** (state/values/errors/data are
  preserved; web detaches DOM with `hidden`, Flutter/RN use offstage wrapped containers); matching
  the cached entry again **activate** (re-attach, no remount, state preserved); explicit eviction
  (capacity pressure, unmount of route tree, or `keepAlive: false` navigation) **unmount**
  (state destroyed).
- Eviction order: when adding an entry would exceed `max`, evict the least-recently-used (or
  oldest-created for `fifo`) inactive entry first; if all entries are active, evict the oldest
  active entry deterministically. Activation updates LRU recency. Tie-breaks are deterministic by
  creation sequence.
- Invalid `keepAlive` shapes/values are schema-rejected or `ROUTER_KEEP_ALIVE_INVALID`. SSR never
  reuses a cache entry across requests (render is always a fresh mount); `email`/`print` have no
  keep-alive (`PROFILE_ROUTER_UNSUPPORTED` when `keepAlive` is not `false`).

## 9. Route transitions

`transition` is a closed token string (`"none"`, `"fade"`, `"slide-left"`, `"slide-right"`,
`"slide-up"`, `"slide-down"`, `"zoom"`) or object
`{ "name": <token except "none">, "duration": <number>, "easing"?: <enum>, "reducedMotion"?: "disable" | "ignore" }`:

- `duration` is logical milliseconds `> 0` (closed range `50..2000`); `easing` is
  `linear`/`ease`/`ease-in`/`ease-out`/`ease-in-out` (default `ease`); `reducedMotion` default
  `"disable"` (when the host reports reduced motion, the transition is skipped and the incoming
  route appears immediately). Token string sugar defaults `duration` to `200`.
- Tokens map to normative enter/exit keyframes: `fade` opacity 0→1 / 1→0; `slide-left` incoming
  from +10% X, outgoing to -10% X; `slide-right` the reverse; `slide-up` incoming from +10% Y;
  `slide-down` incoming from -10% Y; `zoom` scale 0.98→1 / 1→0.98 (entering exits always compose
  with the matched route's `transition`; no custom keyframes).
- Host/renderer owns execution; the transition runs between the deactivated outgoing subtree
  (if kept alive or during exit) and incoming subtree. Router state (matched route, params) switches
  before enter animation; navigation is not blocked after duration completes/fails. SSR emits no
  transition markup/script (initial HTML is the final state); hydration does not replay the
  initial route transition. `email`/`print` do not support transitions
  (`PROFILE_ROUTER_UNSUPPORTED`).
- `transition` inherits from the nearest ancestor route when omitted; the router default is
  `"none"`. Invalid token/object/time/easing is `ROUTER_TRANSITION_INVALID`.

## 10. SSR HTTP mapping

SSR resolves matching, guards, redirects and requirements in this order: match chain → guards
parent→child (async guards awaited up to `timeoutMs`) → redirects (chain ≤ 5) → requirements
(`preload: "ssr" | "both"`) → render. Keep-alive and transitions are inert on SSR; the full
matched nested chain is rendered into one HTML response.

| Situation | Status | Body |
|---|---|---|
| Matched chain, all guards resolved `true`, requirements loaded | 200 | SSR document render |
| Redirect declared / redirect chain resolved | 302 (`replace: false`), 303 (`replace: true`) | empty body + `Location` header |
| Guard resolved `false` with `forbidden` fallback | 403 | `forbidden` component SSR render |
| Guard resolved `false`, no redirect/`forbidden`, `notFound` declared | 404 | `notFound` component SSR render |
| Guard resolved `false`, no redirect/`forbidden`/`notFound` | 403 | host error page + `ROUTER_ACCESS_DENIED` |
| No route matched | 404 | `notFound` render, or host error page + `ROUTER_UNKNOWN_ROUTE` when no `notFound` |
| Async guard timeout | 503 | nearest `errorBoundary`/host error page (`ROUTER_GUARD_TIMEOUT`) |
| Async guard resolver error, requirement error, render error | 500 | nearest `errorBoundary`/host safe error page (`ROUTER_GUARD_ERROR`/`SSR_RENDER_ERROR`) |

SSR and the client router MUST agree on the matched chain, params, query, redirect, guard and
head outcome for the same input (parity tested in the `router` and `ssr` conformance suites).
SSR error pages render only safe escaped error text/error boundary component — never stack traces
or raw thrown values.

## 11. Diagnostics

| Code | Owner | Trigger |
|---|---|---|
| `ROUTER_UNKNOWN_ROUTE` | static/runtime | `to`/`redirect.to`/`navigate.to` unknown route/path or target resolution fails |
| `ROUTER_PARAM_MISSING` | runtime | required `:param` missing from params |
| `ROUTER_REDIRECT_LOOP` | runtime | redirect chain exceeds 5 |
| `ROUTER_GUARD_NOT_BOOLEAN` | runtime | guard (sync/async resolver or guard `expr`) evaluates to non-boolean |
| `ROUTER_GUARD_TIMEOUT` | runtime/SSR | async guard exceeds `timeoutMs` |
| `ROUTER_GUARD_ERROR` | runtime/SSR | async guard resolver throws/rejects or is not registered |
| `ROUTER_ACCESS_DENIED` | runtime/SSR | guard `false` with no redirect/`forbidden`/`notFound` fallback |
| `ROUTER_DUPLICATE_ROUTE` | static | duplicate route `name`, duplicate param name in a chain, or identical normalized full pattern |
| `ROUTER_UNKNOWN_REDIRECT` | static/runtime | redirect target/shape invalid |
| `ROUTER_NESTED_INVALID` | static | child path not relative, root `outlet` invalid, nested chain malformed |
| `ROUTER_UNKNOWN_SLOT` | static/runtime | layout slot/outlet target not declared by the layout or parent document |
| `ROUTER_SLOT_MISSING` | static/runtime | required layout slot or child outlet not provided |
| `ROUTER_LAYOUT_INVALID` | static | duplicate slot binding, duplicate `$outlet` for an outlet in a matched document, invalid layout descriptor |
| `ROUTER_HEAD_INVALID` | static | invalid head URL/robots/JSON-LD/size/shape |
| `ROUTER_HEAD_CONFLICT` | static | route declares both `titleKey` and `head.title` |
| `ROUTER_REQUIREMENT_INVALID` | static/runtime | duplicate requirement key or invalid requirement descriptor |
| `ROUTER_DATA_SOURCE_CONFLICT` | static/runtime | route requirement key conflicts with document `dataSources` declaration (source/params mismatch) |
| `ROUTER_KEEP_ALIVE_INVALID` | static/runtime | invalid keep-alive policy value/shape |
| `ROUTER_TRANSITION_INVALID` | static/runtime | invalid transition token/object/time/easing |
| `PROFILE_ROUTER_UNSUPPORTED` | compiler | keep-alive/transition/requirements/async guard on `email`/`print` when unsupported by the profile |

## 12. Permanent non-goals

- Async/await/promises inside expressions: guards are synchronous expressions or host async guard
  resolvers (§4.1); the expression language stays synchronous by design.
- Route matching specificity scoring, regex paths, optional catch-all placement and priority
  heuristics: matching is deterministic first-match in document order (§2.2); order expresses
  priority.
- Expression-driven component `type` (`to`), dynamic route pattern construction, hash/history
  modes beyond `replace`, and arbitrary custom transition keyframes/functions are not part of v1;
  history adapter mode is host configuration, and transitions are the closed token set (§9).
- Nested/parallel outlets beyond named outlets in the parent document and layout slots (§7);
  route meta is static JSON only (§4.3), never executable expressions.
- Server-only secrets/data in head metadata or requirements snapshots: head text is static
  key/literal and requirements obey the data snapshot no-secret rules
  (`spec/data-v1.md` §6, `spec/runtime-v1.md` §9).
