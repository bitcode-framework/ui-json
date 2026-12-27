# ui-json RenderPlan v1

Normative rules for the two named compiler artifacts (`CompiledDocument` and `RenderPlan`), their
fields, deterministic key derivation, plan node kinds, effective flags, dependency sets,
profile-independent parity and limits. Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §10.1, §10.3, §13 (Amendment 1
A7/A8/A10, Amendment 2, Amendment 3). The machine-readable shape of a **RenderPlan** is
[`../schema/v1/render-plan.schema.json`](../schema/v1/render-plan.schema.json); `CompiledDocument`
is normative in §2 of this document (it is an internal cacheable artifact, not a wire schema).

A renderer consumes a RenderPlan only: it MUST NOT re-evaluate document expressions, branch on
`$if`, expand `$for`, resolve slots, compute effective flags, resolve `className` or style
expressions, sanitize raw HTML or run route guards. A compiler that cannot produce a plan node
emits an `error` node instead (fail-loud; never a silent omission).

## 1. Two artifacts (A8)

| Artifact | Nature | Contents |
|---|---|---|
| **`CompiledDocument`** | static, cacheable, precompilable, scope-free | tree with canonical expression ASTs (no text), `className` resolved into canonical style layers (never kept as a class string), composites expanded, styles/variants/recipes resolved to canonical layers, ordinal keys, static **dependency set** per node, binding metadata resolved to absolute paths, deferred action/event/command descriptors including `onStart`/`onSettled`, `requirements.dataSources[]` with hooks, slot wiring including scoped slot `accept`/args contracts, manifest/registry resolution results including resolved component `version`, route requirements/guards/head descriptors, validation rule maps, sanitized raw-html descriptors |
| **`RenderPlan`** | per render pass = pure function `CompiledDocument + scope + profile` | element `type` + resolved props, runtime binding metadata, effective flags, repeat items/keys (`$for` + `where` + `empty`), slot content and slot args, selected `$if` branch (false = not mounted, no placeholder), `error` fail-loud nodes, deferred event/action/command descriptors including hooks (marked inert in `web-ssr`), `fragment` groups for multi-node branches/arrays (flattening without a visual wrapper), resolved router outlet/layout slot nodes, sanitized raw-html descriptors, transition/animation/container style fields |

The compiler never evaluates expression text; only canonical ASTs are stored and evaluated at
render time. The renderer never defines semantics; RenderPlan carries resolved props, effective
flags, absolute binding paths, sanitized raw-html and deferred descriptors so the renderer performs
no path algebra, no `className` mapping and no branching on document structure.

Q66 "precompiled plan" refers to **`CompiledDocument`**, not to a final RenderPlan value.

## 2. `CompiledDocument` (normative shape)

```json
{
  "document": { "name": "order-form" },
  "profileSet": ["web", "web-ssr"],
  "root": <CompiledNode>,
  "requirements": {
    "dataSources": [
      {
        "key": "order",
        "source": "sales.order.get",
        "kind": "record",
        "params": { "id": { "kind": "path", "path": "args.orderId" } },
        "when": { "kind": "ast", "ast": "<canonical ExprAst>" },
        "onStart": [],
        "onSuccess": [],
        "onError": [],
        "onSettled": []
      }
    ],
    "route": {
      "guards": [],
      "head": {},
      "preload": "both"
    }
  },
  "components": {
    "sales/order-card": { "tier": "composite", "version": "1.0.0", "profiles": ["web"] }
  },
  "validation": {},
  "rawHtmlAllowlist": { "origins": [], "tags": [], "attributes": [] },
  "diagnostics": []
}
```

`CompiledNode` is one of:

- **component**: `{ kind: "component", key, type, version?, id?, props: { <name>: <CompiledValue> }, events: { <trigger>: <DeferredActionItem> }, children: CompiledNode[], slots: { <name>: CompiledSlot }, a11y?, style: CanonicalStyleLayers, bindings: [{ prop, path, kind: "bind" | "forward", owner }], flags: { disabled, readOnly, required }, validationRules?: CompiledRule[], fieldRules?: CompiledRule[], rawHtml?: SanitizedRawHtml, dependencies: string[] }`
  - `version` is the resolved component version satisfying the node pin and manifest dependency constraints (`spec/components-v1.md` §4).
  - `fieldRules` holds field-level `props.rules` whose `name` is dynamic (`$expr`/`$bind`); the path is resolved per rendered element at render time and emitted in `validationRules` with concrete values-relative paths (see Validation compilation below).
  - `slots.<name>` is `{ children: CompiledNode[], args?: <CompiledValue map>, accept?: { <arg>: { type, required? } } }` — scoped slot contracts and call-site args are resolved at compile time (`spec/components-v1.md` §5).
  - `rawHtml` carries the sanitized descriptor `{ mode: "html" | "asset" | "src", html?, asset?, src?, allowedTags?, allowedAttributes? }`; unsafe input never reaches compilation (`UI_RAWHTML_INVALID` / `UI_RAWHTML_SOURCE_INVALID` / `UI_RAWHTML_ALLOWLIST_DENIED`).
  - `className` is never present as a prop: it is fully resolved into `style`.
- **if**: `{ kind: "if", key, branches: [{ when: ExprAst, then: CompiledNode[] }], else?: CompiledNode[] }`
- **for**: `{ kind: "for", key, items: ExprAst, where?: ExprAst, as, index, itemKey: ExprAst, children: CompiledNode[], empty?: CompiledNode[] }`
- **slot**: `{ kind: "slot", key, name, args?: CompiledValue map, fallback?: CompiledNode[] }` — resolves loader/anchor slots, `$slot` outlets, and named layout/`$outlet` bindings.
- **fragment**: `{ kind: "fragment", key, children: CompiledNode[] }` (multi-node positions, never a visual wrapper)
- **error**: `{ kind: "error", key, diagnostics: [Diagnostic] }`

`CompiledValue` is one of `{ kind: "literal", value }`, `{ kind: "expr", ast }`,
`{ kind: "bind", path }`, or `{ kind: "object" | "array", ... }` recursively.

Normative `CompiledDocument` rules:

- Text expression positions are canonicalized to canonical ASTs (`spec/expression-text-v1.md`);
  no raw expression text remains. Nested lambdas compile to canonical AST lambda values (no new
  node kind).
- Composite component nodes are validated against their manifest and **expanded** at compilation:
  caller props/events stay on the instance boundary node (`boundary: true` marker, key prefix
  preserved) while the composite root is compiled with caller values bound to `args.<input>`;
  instance boundary identity is retained for a11y/test/state. Composite `inputs` defaults,
  required/bindable flags and types are resolved and frozen per instance at init
  (`spec/data-v1.md` §7.1/§7.2).
- **Style resolution:** `className` utility sugar is resolved deterministically to Style AST
  layers and merged with component defaults/variants/recipes and document style according to
  `spec/style-v1.md` §5 (precedence: component defaults < variant/recipe < `className` < explicit
  base < state < containerBreakpoints < breakpoints; print breaks are base-only). Canonical layers
  are `{ base?, states?, containerBreakpoints?, breakpoints?, container?, transition?, animation? }`.
  `className` produces canonical utilities (with theme tokens preserved as `$token` references and
  arbitrary values limited to the closed allowlist), never a raw CSS string; unknown classes are
  `STYLE_CLASS_UNKNOWN` at compile time. `className` is authoring sugar only and is not persisted
  in `RenderPlan`.
- `bindings` paths are resolved to absolute form (`args.qty` forwarding inside a composite becomes
  `values.lines[$index].qty` in the caller frame, rebased per caller `$for` item for concrete paths);
  `owner` identifies the boundary/instance that owns the writable path. Caller slot content
  rendered inside a composite keeps the caller frame.
- **Dependency set** (`dependencies` per node) is the set of scope path prefixes read by the
  node's props, conditions, repeat expressions (`$for` `items`/`where`/`key`), style expressions,
  validation rule expressions, event inputs and effects/hooks, computed transitively through
  computed calls (cyclic-safe). It is the basis for incremental invalidation and performance
  review. Memoization MUST be semantically transparent (identical to a full recompile for the
  same scope).
- **Deferred descriptors**: events/actions/commands are compiled to descriptors, never executed.
  Command actions keep `type: "command"` with static `target`/`command` and deferred `input`/
  `itemKey`; action/dataSource descriptors carry their `onStart`/`onSuccess`/`onError`/`onSettled`
  hook arrays. `web-ssr` marks event/action/command/hook descriptors inert.
- **`requirements.dataSources[]`**: `[{ key, source, kind?, params: <deferred AST map> | literal,
  when?, onStart?, onSuccess?, onError?, onSettled? }]`, one entry per declared `dataSources` key,
  in document key order; `kind` is included only when a manifest `dataSources` descriptor declares
  it (document declarations stay source-only, `spec/components-v1.md` §3.6). Route requirements
  (`requirements.route.dataSources[]`) carry `{ key, routeId, preload: "ssr" | "client" | "both" }`
  per `spec/router-v1.md` §5.2.
- **Router compilation:** `RouterDocument` compiles to a router plan carrying the route tree
  (nested children, relative paths, index routes, requirements/meta/head inheritance, guard
  descriptors with async guard keys/input/timeout, keep-alive policy, transitions, error
  boundaries, per-route dataSources preload policy). Layout `$outlet`/named slots compile to
  `slot` nodes resolved from the matched route chain; guard/redirect/SSR HTTP mapping is resolved
  before render (`spec/router-v1.md`).
- **Validation compilation:** `ui/form` `props.validation` and field `props.rules` are validated
  and compiled to `validationRules` descriptors with canonical values-relative paths
  (`spec/data-v1.md` §7.4); unknown/invalid rules fail at compile time. Static field `name`
  descriptors are stored on the compiled node directly; inside `$for` their authored item-relative
  `name` path is kept in `CompiledDocument`/plan and rebased per item at runtime
  (`spec/data-v1.md` §7.3). Dynamic field names (`$expr`/`$bind`) are stored in `fieldRules` and
  resolved to concrete per-element paths (using the evaluated `name` and the enclosing `$for`
  frame) in the plan's `validationRules`. Inside composite expansions, form-level rules and static
  field-name rules are prefixed with the composite instance path (`spec/data-v1.md` §7.3).
- **Raw HTML:** `ui/raw-html` is validated and sanitized at compile time using the normative
  allowlist/sanitizer (`spec/components-v1.md` §6); the compiled descriptor carries only sanitized
  content plus the resolved `mode`. Profiles that disallow raw HTML reject at profile check
  (`PROFILE_RAWHTML_UNSUPPORTED`).
- `root` may be a single compiled node or a `fragment` for a `root` array.
- Keys are derived from document structure only (see §4) and are profile-independent.

## 3. `RenderPlan` root

```json
{ "profile": "web", "root": <RenderNode>, "diagnostics": [<Diagnostic>...], "router"?: <RouterPlanMeta> }
```

| Field | Required | Rule |
|---|---|---|
| `profile` | yes | one of `web`, `web-ssr`, `flutter`, `react-native`, `email`, `print` |
| `root` | yes | one render node (§5) |
| `diagnostics` | no | plan diagnostics in discovery order; omit when empty |
| `router` | no | resolved route meta/head/params/query/transition/keep-alive info for routed documents (`spec/router-v1.md` §6); omitted for standalone documents |

A RenderPlan is an artifact; nodes carry no `$schema`/`schema_version`/`specVersion` markers.

## 4. Key derivation (deterministic, profile-independent)

Keys depend only on document structure, never on evaluated data, locale, time or profile. Keys are
unique within one plan.

### 4.1 Head

- ComponentNode: the component `type` (for example `ui/form`, `sales/order-card`).
- `$for` control node: `repeat`.
- `$if` control node (only when it renders a multi-node `fragment`): `fragment`.
- `$slot` outlet / router `$outlet` / named layout slot (or slot plan node): `slot:<name>`.
- Caller slot content and composites are keyed by their own nodes' heads; a composite boundary
  keeps the caller node's key and its expanded internals get relative paths under it.

### 4.2 Ordinal path

A static numbering pass over the document tree assigns ordinals before any evaluation; pruned
`$if` branches keep their ordinals, so keys stay stable across scope changes.

- **Main frame.** An integer counter `seq` starts at `0`. Every ComponentNode, `$if`, `$for` and
  visible content node in the main frame consumes the next `seq` in document pre-order (document
  order: node, then `then`, each `elif` `then`, `else`, `children`, `slots` in sorted slot-name
  order). A `$slot` outlet consumes no `seq`; its resolved content is numbered in place at the
  outlet position in document order. Root arrays are traversed in order.
- **Repeat frames.** For a `$for` node with path `R`:
  - item `i` (`i >= 0`) at child position `c` compiles with path `R.<i>.<c>`;
  - nested child at zero-based position `c` of a node with path `P` gets `P.<c>`;
  - `empty` child `c` gets `R.empty.<c>`;
  - expanded repeat items/empty do not advance the main-frame `seq`.
  - `where` filters the source array before item indices are assigned: retained items keep their
    **source** index in `$index` and the default key (`spec/language-v1.md` §5.3); no reindexing.
- **Slot outlets.** `$slot` outlets use `slot:<name>`; if the same slot name occurs more than once,
  the first occurrence is `slot:<name>`, later ones append `#2`, `#3`, … (`slot:header#2`).

Component keys are `<type>:<ordinalPath>` (for example `ui/alert:2`); repeat keys are
`repeat:<ordinalPath>`; fragment keys are `fragment:<ordinalPath>`; slot keys are
`slot:<orderId>`. `$for` item entries (`repeat.items[k].key`) use the resolved loop key value as a
canonical string (the value of the `key` expression, or the default `$index`); keys must be unique
(`UI_FOR_KEY_DUPLICATE`).

## 5. Node kinds (closed set of five)

### 5.1 `element`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"element"` | — |
| `key` | string | deterministic key (§4) |
| `type` | string | component `type` (`<namespace>/<name>`) |
| `version` | string | resolved component version (present when a manifest/composite version resolved) |
| `id` | string | node logical `id` when present |
| `props` | object of JSON value | resolved prop values (canonical literals; expressions evaluated; bindable props exclude their binding value or carry the current value per host contract); `className` is never a prop here (§2) |
| `flags` | object | `{ disabled, readOnly, required }` — all booleans REQUIRED, effective values resolved by the compiler (`effective = own OR nearest ancestor declaring the prop in the manifest inherits chain`; `loading` is not a flag and is not inherited) |
| `bindings` | object | map prop name → `{ path, kind: "bind" \| "forward", owner }` — absolute resolved path and boundary owner |
| `a11y` | object | resolved a11y descriptor (`labelKey`, `descriptionKey`, `labelParams`, `descriptionParams`, `role`, `headingLevel`; values JSON) |
| `style` | object | canonical style `{ base?, states?, containerBreakpoints?, breakpoints?, container?, transition?, animation? }` with token refs preserved (no `$expr`, no `className`; evaluated values are literals/generated literals; see `spec/style-v1.md` §8). Print breaks (`breakBefore`/`breakAfter`/`breakInside`) are allowed only inside `base`. |
| `children` | array of nodes | child render nodes in document order (including slot/repeat/fragment nodes) |
| `events` | object | deferred event/action/command descriptors keyed by trigger; descriptors include `onStart`/`onSuccess`/`onError`/`onSettled` hook arrays; actions are **never executed** at render; invalid in `web-ssr` execution (descriptor still present, marked inert) |
| `inert` | boolean | `true` in `web-ssr`/`email`/`print` where deferred listener/action/command/hook descriptors are inert (no listener attached, no event attribute emitted, never executed) |
| `rawHtml` | object | sanitized raw-html descriptor for `ui/raw-html` only (§2); absent otherwise |
| `validationRules` | array | compiled validation rule descriptors for form components and dynamic `$expr`/`$bind` field names with concrete values-relative paths; static field `name` rules inside `$for` keep the authored item-relative path (rebased per item at runtime); inside composite expansions paths are prefixed with the instance path (`spec/data-v1.md` §7.3/§7.4) |
| `dependencies` | array of strings | static dependency set from `CompiledDocument` |

A node that is not mounted (`$if` false) is **absent** from the plan: there is no `hidden` kind and
no placeholder. `display: none` style is a mounted-hidden element (the element stays in the plan).
Deferred `$expr` style values evaluate to literals/generated literals inside `style` at render.

### 5.2 `fragment`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"fragment"` | — |
| `key` | string | deterministic key |
| `children` | array of nodes (min 1) | flattened group with no visual wrapper |

Used for multi-node positions (root array, `$if` branch array, composite multi-root expansion).

### 5.3 `slot`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"slot"` | — |
| `key` | string | `slot:<name>` (§4) |
| `name` | string | slot name (`default` or named, including named layout slots and router `$outlet` slots) |
| `args` | object | present when the outlet passes arguments: resolved slot args map (`spec/components-v1.md` §5.3); content children evaluate with `args.<slotArg>` lexically shadowing the caller `args` |
| `fallback` | array of nodes | fallback content compiled in the slot owner's scope with the same slot args when `accept` is declared; emitted when no caller content is supplied |
| `children` | array of nodes | resolved outlet content: nearest instance boundary caller content (`children` for `default`, `slots.<name>` for named), else document slot `fallback`, else empty (unless `required` → `UI_SLOT_MISSING`) |

- `$slot` inside `$for` is allowed **only** when the slot declares `accept` arguments and every
  outlet passes arguments satisfying them, or the slot takes no `accept` args and is invoked
  without depending on repeat item scope; otherwise `UI_SLOT_REPEAT_FORBIDDEN`
  (`spec/components-v1.md` §5.3) and the node never reaches the plan.
- Named layout/router slots resolve from the matched route/layout chain; `$outlet` (default) and
  `slots.<name>` bindings are resolved before render.

### 5.4 `repeat`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"repeat"` | — |
| `key` | string | deterministic key |
| `items` | array of `{ key, index, node }` | one entry per retained item in ascending source `index`; `key` is the canonical string loop key; `node` is the compiled item node |
| `empty` | array of nodes | present only when `items` is empty; compiled in parent scope |

`$for` items over a non-array value fail loud (`UI_FOR_ITEMS_NOT_ARRAY`); duplicate keys fail loud
(`UI_FOR_KEY_DUPLICATE`); more than 1000 items before/after `where` is `UI_LIMIT_EXCEEDED`; a
non-boolean `where` result is `UI_FOR_WHERE_NOT_BOOLEAN`. `where` is evaluated per source item
before `items` are emitted; retained items preserve their source index in `$index` and default
keys.

### 5.5 `error`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"error"` | — |
| `key` | string | deterministic key |
| `diagnostics` | array of diagnostics (min 1) | fatal diagnostics that aborted the node, discovery order |

A node that fails expression evaluation, condition/repeat/where validation, capability checks,
raw-html sanitization, validation-rule compilation or reference resolution emits an `error` node
with its subtree pruned. Renderers render an accessible diagnostic fallback (never silent null).

## 6. Ordering and diagnostics

- `element.children`: document order; each child exactly once.
- `slot.children`: resolved content source order; `slot.fallback`: owner order.
- `repeat.items`: ascending source `index`; `repeat.empty` source order.
- Diagnostic discovery order: node itself, then condition/repeat/where evaluation,
  flags/props/className/style, raw-html, validation rules, deferred events (trigger names ascending
  UTF-16 code-unit order), children in order, slots in order.
- `diagnostics` in the root are diagnostics that did not abort a node (warnings such as
  `UI_I18N_KEY_MISSING`); fatal node diagnostics appear in the `error` node.
- Router plan diagnostics (head conflicts, guard errors, SSR mapping errors) follow
  `spec/router-v1.md`.

## 7. Profile rules (summary)

Six profile families (`spec/profiles-v1.md`): `web`, `web-ssr`, `flutter`, `react-native`, `email`,
`print`.

- `web`: full plan; listeners/actions/commands active; `rawHtml` gated by host capability and the
  normative allowlist; transitions/animations/container queries emitted as CSS.
- `web-ssr`: same structural plan as `web` for the same document + scope, except the closed list:
  event/listener handling (descriptors marked `inert`), inert Layer H markers, imperative layout
  effects (`focus`/`scrollTo`/`measure`) inert, overlays inert, and `ui/raw-html` nodes rejected
  by `PROFILE_RAWHTML_UNSUPPORTED` unless the host capability enables the raw-HTML allowlist.
  Transitions/animations are emitted as SSR CSS but inert for hydration (`reducedMotion` honored);
  `RenderPlan(web-ssr)` on scope S is structurally equal to `RenderPlan(web)` on scope S outside
  that list. Key derivation is profile-independent.
- `flutter` / `react-native`: same node kinds; style/effect/action mappings per
  `spec/style-v1.md` / `spec/profiles-v1.md`; no SSR plan; transitions/animations/container
  queries map to native layout/animation capabilities or fail `PROFILE_STYLE_UNSUPPORTED`.
- `email`: static rendering subset; no actions/events/commands/effects/interactivity; inline and
  table-safe style subset only (`spec/style-v1.md` §10); raw-html per profile policy; no
  transitions/animations/container queries/states/breakpoints (`PROFILE_STYLE_UNSUPPORTED` /
  `PROFILE_EFFECT_UNSUPPORTED` / `PROFILE_ACTION_UNSUPPORTED`).
- `print`: static paged-media render; breaks (`breakBefore`/`breakAfter`/`breakInside`) mapped to
  paged CSS; actions/commands compiled inert unless a host print capability opts in; no
  transitions/animations/container queries/states/breakpoints (`spec/style-v1.md` §11).

## 8. Limits

| Limit | Value | Code |
|---|---|---|
| Total RenderPlan nodes per plan | 50,000 | `UI_LIMIT_EXCEEDED` |
| Total expression steps per render pass | 1,000,000 | `UI_LIMIT_EXCEEDED` |
| `$for` items per loop | 1,000 | `UI_LIMIT_EXCEEDED` |
| Logic steps per logic invocation | 10,000 | `LOGIC_STEP_BUDGET_EXCEEDED` |
| Serialized hydration snapshot size | 1 MiB default (host-configurable ≤ 8 MiB) | `UI_SNAPSHOT_TOO_LARGE` |

All structural limits are identical across profiles so a document cannot pass in one profile and
fail in another. `requirements.dataSources[]` preload in `web-ssr` happens before render
(`spec/profiles-v1.md`).

## 9. Conformance

- Suite `render-plan`: fixture `{ document, profile, scope, expect: { kind: "plan", plan } }`
  validates the resolved RenderPlan (per `conformance.schema.json` and `spec/conformance-v1.md`).
- Suite `ssr`: fixture `{ document, manifest, scope, expect: { kind: "ssr", html, plan? } }`
  validates SSR HTML skeleton + client plan parity + safe SSR error rendering.
- Suite `styles`: fixtures `{ document, expect }` validate `className` resolution, canonical style
  layers, transitions/animations, container queries and profile rejection.
- Suite `router`: fixtures validate route resolution, nested outlets/layout slots, guards,
  keep-alive, transitions, requirements/preload, head/standalone document head and SSR HTTP
  mapping.
- Suite `render-plan` in v1 covers `RenderPlan`; `CompiledDocument` is normative in §2 and is an
  internal cacheable artifact (not a wire schema), so it does not require a separate conformance
  suite in v1.
