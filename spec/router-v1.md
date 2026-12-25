# ui-json RouterDocument v1

Normative contract for the separate `RouterDocument` artifact: routes, matching, params/query,
guards, redirects, layouts, navigation effects, SSR status mapping and diagnostics. Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §10.2. The machine-readable shape is
[`../schema/v1/router.schema.json`](../schema/v1/router.schema.json).

A `RouterDocument` is **not** a ui-json document: it has its own file/artifact and is never passed
to a renderer as a document. It references documents by logical component `type`.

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
      "layout": "app/shell",
      "inputs": { "orderId": { "$expr": "args.route.params.id" } },
      "guard": { "$expr": "permissions.canViewOrders" },
      "redirect": { "to": "/sales/orders/new", "query": { "from": "legacy" } },
      "titleKey": "orders.edit.title"
    },
    { "path": "/legacy", "to": "app/home", "redirect": "/" },
    { "path": "/admin/*", "to": "app/admin", "name": "admin" }
  ],
  "notFound": "app/not-found",
  "forbidden": "app/forbidden"
}
```

| Root field | Required | Contract |
|---|---|---|
| `name` | yes | lowercase kebab document name (`^[a-z][a-z0-9-]*$`) |
| `routes` | yes | non-empty array of routes |
| `notFound` | no | component `type` rendered for unmatched paths |
| `forbidden` | no | component `type` rendered when a guard returns `false` |

Route fields:

| Field | Required | Contract |
|---|---|---|
| `path` | yes | path pattern (§2) |
| `to` | yes | component `type` of the route document |
| `name` | no | unique route name (`^[A-Za-z_][A-Za-z0-9_]*$`) |
| `inputs` | no | map input name → value-or-expression, evaluated in the route scope (§4) |
| `guard` | no | boolean expression-typed (or literal boolean) evaluated in route scope (§4) |
| `redirect` | no | string (target path or route name) or `{ to, params?, query?, replace? }` |
| `layout` | no | component `type` of a layout composite wrapping the route document |
| `titleKey` | no | string literal i18n key for the `<title>` |

There is no `kind`, `id`, or document marker field. Unknown fields are rejected by schema.
`name` uniqueness is validated statically (`ROUTER_DUPLICATE_ROUTE`).

## 2. Path grammar and matching

A route `path` matches `^/((?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*)(?:/(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*))*)?(?:/\*)?$`:

- `:param` matches exactly **one non-empty segment** (no `/`); parameter names are unique within a
  route (`ROUTER_DUPLICATE_ROUTE` otherwise) and must be valid identifiers.
- `*` is allowed only as the **final** segment (`/admin/*`) and matches the remainder (zero or more
  segments); it is exposed as `args.route.params["*"]` (or the captured remainder string).
- Static segments match literally (case-sensitive).
- **Trailing slash is insignificant**: `/orders` and `/orders/` match the same route. The root `/`
  is the only empty path.
- Percent-decoding: matched `:param` values and query keys/values are percent-decoded after
  splitting; a malformed percent sequence is a match/navigation error (`ROUTER_UNKNOWN_ROUTE` or
  fail-loud host error). `+` in query strings decodes to a space; `+` in path segments does not.
- Query string values are strings (first or repeated value handling is host-defined; repeated keys
  yield the last value or an array — host adapters MUST document; baseline uses last value).
- **First-match in document order** (this revision has no specificity ranking / scoring; v1 scope
  WP-UJ-02d). Static-vs-param
  priority must be expressed by route order; ambiguity is a host/test concern and is reported
  statically as `ROUTER_DUPLICATE_ROUTE` when two routes have identical normalized patterns.

## 3. Parameters and query

- Missing required `:param` in a navigation or redirect is `ROUTER_PARAM_MISSING` (fail loud;
  no partial URL built).
- Extra params not present in the target route are `ROUTER_UNKNOWN_ROUTE` (or `ROUTER_PARAM_MISSING`
  family error, fail loud).
- `args.route` shape: `{ "params": {...}, "query": {...}, "path": "/matched/url", "name": "routeName" | null }`.
- Route `inputs` evaluate in route scope (below) and are passed to the route document as inputs
  (`args.<input>`); the document receives no implicit route data other than these inputs.

## 4. Route scope and guards

Evaluated scope for `guard` and `inputs`:

| Root | Available |
|---|---|
| `args.route` | `{ params, query, path, name }` |
| `permissions` | read-only `PermissionFacts` |
| `meta` | baseline meta (`mode`, `locale`, `dir`, `errors`, `touched`, `pending`, `data`) |

`values` and `data` are **not** in route scope (no document state/data exists before the route
document is mounted). Referencing them is `EXPR_PATH_MISSING`/`EXPR_PATH_UNAUTHORIZED`.

- `guard` MUST evaluate to a boolean synchronously (route guards are synchronous in this revision; async guards are v1 scope, WP-UJ-02d). A non-boolean is `ROUTER_GUARD_NOT_BOOLEAN`.
- Guard semantics on `false`: redirect (if declared) → `forbidden` route (403) → `notFound` route
  (404) → fail-loud host error. Precedence is deterministic and identical on client and SSR.
- `redirect` is evaluated before the route document mounts; guards on the source route are not
  bypassed by its redirect.

## 5. Redirects

- String form: a leading `/` is a target path matched against `routes`; otherwise a target route
  `name`. Object form: `{ "to": <path|name>, "params"?: map, "query"?: map, "replace"?: boolean }`.
- `params`/`query` values are value-or-expression evaluated in the route scope.
- Target resolution uses the same matcher; an unknown target is `ROUTER_UNKNOWN_ROUTE`.
- Loops: a redirect chain longer than **5** redirects is `ROUTER_REDIRECT_LOOP` (fail loud, no
  infinite loop).
- `replace: true` replaces history instead of pushing (client); SSR emits 302 by default, 303 for
  post-action redirects where the host indicates it.
- Redirect target is validated statically when static (`ROUTER_UNKNOWN_ROUTE`), and at runtime when
  dynamic.

## 6. Layout and title

- `layout` references a composite component whose slots include `default`; the route document is
  rendered into the layout's `default` slot. Named layout slots are v1 scope (WP-UJ-02d); this
  revision populates `default` only.
- `titleKey` is a string literal resolved through the host i18n catalog into `<title>`; a missing
  key emits `UI_I18N_KEY_MISSING` warning and renders the key.
- `<html lang="…" dir="…">` comes from `meta.locale` / `meta.dir`; `meta.mode` is set by the route
  document/host (detail pages `view`).
- `meta.viewport` does not exist; responsive layout uses style `breakpoints`.

## 7. Navigation effect

`navigate` (`spec/runtime-v1.md` §3) uses the same matching rules: `to` with leading `/` is a path,
otherwise a route `name`; `params`/`query` are value-or-expr maps; `replace` defaults to `false`.
Unknown route/params are `ROUTER_UNKNOWN_ROUTE` / `ROUTER_PARAM_MISSING`.

## 8. SSR HTTP mapping

| Situation | Status |
|---|---|
| Matched route, guard true | 200 (document SSR) |
| Redirect declared / redirect target | 302 (303 where host denotes post-action) |
| Guard false (and no redirect) | 403 `forbidden` (or 404 `notFound` when no forbidden) |
| No route matched | 404 `notFound` (or fail-loud host error when no `notFound`) |

SSR and the client router MUST agree on the matched route, params, query, redirect and guard
outcome for the same input (parity tested in the `ssr` conformance suite when extended).

## 9. Diagnostics

| Code | Owner | Trigger |
|---|---|---|
| `ROUTER_UNKNOWN_ROUTE` | static/runtime | `to`/`redirect.to`/`navigate.to` unknown route/path or target resolution fails |
| `ROUTER_PARAM_MISSING` | runtime | required `:param` missing from params |
| `ROUTER_REDIRECT_LOOP` | runtime | redirect chain exceeds 5 |
| `ROUTER_GUARD_NOT_BOOLEAN` | runtime | guard evaluates to non-boolean |
| `ROUTER_DUPLICATE_ROUTE` | static | duplicate route `name`, duplicate param name, or identical normalized pattern |
| `ROUTER_UNKNOWN_REDIRECT` | static/runtime | redirect target/shape invalid |

## 10. v1 scope finalized in WP-UJ-02d

Nested routes / `$outlet`, async guards, route-level data loaders, keep-alive/transitions, named
layout slots, specificity ranking, route meta inheritance, per-route error boundaries (this revision uses host
fail-loud diagnostics), hash/history config beyond `replace`. These are v1 features (Amendment 3),
not deferred to a later major version.
