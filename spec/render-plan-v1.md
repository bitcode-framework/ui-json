# ui-json RenderPlan v1

Normative rules for the two named compiler artifacts (`CompiledDocument` and `RenderPlan`), their
fields, deterministic key derivation, plan node kinds, effective flags, dependency sets,
profile-independent parity and limits. Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §10.1, §10.3, §13 (Amendment 1
A7/A8/A10 and Amendment 2). The machine-readable shape of a **RenderPlan** is
[`../schema/v1/render-plan.schema.json`](../schema/v1/render-plan.schema.json); `CompiledDocument`
is normative in §2 of this document (it is an internal cacheable artifact, not a wire schema).

A renderer consumes a RenderPlan only: it MUST NOT re-evaluate document expressions, branch on
`$if`, expand `$for`, resolve slots, compute effective flags or resolve style expressions. A
compiler that cannot produce a plan node emits an `error` node instead (fail-loud; never a silent
omission).

## 1. Two artifacts (A8)

| Artifact | Nature | Contents |
|---|---|---|
| **`CompiledDocument`** | static, cacheable, precompilable, scope-free | tree with canonical expression ASTs (no text), composites expanded, styles/variants resolved to canonical layers, ordinal keys, static **dependency set** per node, binding metadata resolved to absolute paths, deferred action/event/command descriptors, `requirements.dataSources[]`, slot wiring, manifest/registry resolution results |
| **`RenderPlan`** | per render pass = pure function `CompiledDocument + scope + profile` | element `type` + resolved props, runtime binding metadata, effective flags, repeat items/keys (`$for` + `empty`), slot content, selected `$if` branch (false = not mounted, no placeholder), `error` fail-loud nodes, deferred event/action/command descriptors (marked inert in `web-ssr`), `fragment` groups for multi-node branches/arrays (flattening without a visual wrapper) |

The compiler never evaluates expression text; only canonical ASTs are stored and evaluated at
render time. The renderer never defines semantics; RenderPlan carries resolved props, effective
flags, absolute binding paths and deferred descriptors so the renderer performs no path algebra
and no branching on document structure.

Q66 "precompiled plan" refers to **`CompiledDocument`**, not to a final RenderPlan value.

## 2. `CompiledDocument` (normative shape)

```json
{
  "document": { "name": "order-form" },
  "profileSet": ["web", "web-ssr"],
  "root": <CompiledNode>,
  "requirements": {
    "dataSources": [
      { "key": "order", "source": "sales.order.get", "params": { "id": { "kind": "path", "path": "args.orderId" } } }
    ]
  },
  "components": { "sales/order-card": { "tier": "composite", "version": "1.0.0", "profiles": ["web"] } },
  "diagnostics": []
}
```

`CompiledNode` is one of:

- **component**: `{ kind: "component", key, type, id?, props: { <name>: <CompiledValue> }, events: { <trigger>: <DeferredActionItem> }, children: CompiledNode[], slots: { <name>: CompiledNode[] }, a11y?, style: CanonicalStyleLayers, bindings: [{ prop, path, kind: "bind" | "forward", owner }], flags: { disabled, readOnly, required }, dependencies: string[] }`
- **if**: `{ kind: "if", key, branches: [{ when: ExprAst, then: CompiledNode[] }], else?: CompiledNode[] }`
- **for**: `{ kind: "for", key, items: ExprAst, as, index, itemKey: ExprAst, children: CompiledNode[], empty?: CompiledNode[] }`
- **slot**: `{ kind: "slot", key, name, fallback?: CompiledNode[] }`
- **fragment**: `{ kind: "fragment", key, children: CompiledNode[] }` (multi-node positions, never a visual wrapper)
- **error**: `{ kind: "error", key, diagnostics: [Diagnostic] }`

`CompiledValue` is one of `{ kind: "literal", value }`, `{ kind: "expr", ast }`,
`{ kind: "bind", path }`, or `{ kind: "object" | "array", ... }` recursively.

Normative `CompiledDocument` rules:

- Text expression positions are canonicalized to canonical ASTs (`spec/expression-text-v1.md`);
  no raw expression text remains.
- Composite component nodes are validated against their manifest and **expanded** at compilation:
  caller props/events stay on the instance boundary node (`boundary: true` marker, key prefix
  preserved) while the composite root is compiled with caller values bound to `args.<input>`;
  instance boundary identity is retained for a11y/test/state.
- `style` is normalized into canonical layers (`base`, `states`, `breakpoints`) per
  `spec/style-v1.md`; variant/recipe defaults are folded into the layer model (component default <
  variant/recipe < document base < state < breakpoint).
- `bindings` paths are resolved to absolute form (`args.qty` forwarding inside a composite becomes
  `values.lines[$index].qty` in the caller frame); `owner` identifies the boundary/instance that
  owns the writable path.
- **Dependency set** (`dependencies` per node) is the set of scope path prefixes read by the
  node's props, conditions, repeat expressions, style expressions, event inputs and effects,
  computed transitively through computed calls (cyclic-safe). It is the basis for incremental
  invalidation and performance review. Memoization MUST be semantically transparent (identical to
  a full recompile for the same scope).
- **Deferred descriptors**: events/actions/commands are compiled to descriptors, never executed.
  Command actions keep `type: "command"` with static `target`/`command` and deferred `input`/
  `itemKey`. `web-ssr` marks event/action/command descriptors inert.
- `requirements.dataSources[]`: `[{ key, source, params: <deferred AST map> | literal }]`, one entry
  per declared `dataSources` key, in document key order.
- `root` may be a single compiled node or a `fragment` for a `root` array.
- Keys are derived from document structure only (see §4) and are profile-independent.

## 3. `RenderPlan` root

```json
{ "profile": "web", "root": <RenderNode>, "diagnostics": [<Diagnostic>...] }
```

| Field | Required | Rule |
|---|---|---|
| `profile` | yes | one of `web`, `web-ssr`, `flutter`, `react-native` |
| `root` | yes | one render node (§5) |
| `diagnostics` | no | plan diagnostics in discovery order; omit when empty |

A RenderPlan is an artifact; nodes carry no `$schema`/`schema_version`/`specVersion` markers.

## 4. Key derivation (deterministic, profile-independent)

Keys depend only on document structure, never on evaluated data, locale, time or profile. Keys are
unique within one plan.

### 4.1 Head

- ComponentNode: the component `type` (for example `ui/form`, `sales/order-card`).
- `$for` control node: `repeat`.
- `$if` control node (only when it renders a multi-node `fragment`): `fragment`.
- `$slot` outlet (or slot plan node): `slot:<name>`.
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
| `id` | string | node logical `id` when present |
| `props` | object of JSON value | resolved prop values (canonical literals; expressions evaluated; bindable props exclude their binding value or carry the current value per host contract) |
| `flags` | object | `{ disabled, readOnly, required }` — all booleans REQUIRED, effective values resolved by the compiler (`effective = own OR nearest ancestor declaring the prop in the manifest inherits chain`; `loading` is not a flag and is not inherited) |
| `bindings` | object | map prop name → `{ path, kind: "bind" \| "forward", owner }` — absolute resolved path and boundary owner |
| `a11y` | object | resolved a11y descriptor (`labelKey`, `descriptionKey`, `labelParams`, `descriptionParams`, `role`, `headingLevel`; values JSON) |
| `style` | object | canonical style `{ base?, states?, breakpoints? }` with token refs preserved (no `$expr`; evaluated values are literals/generated literals; see `spec/style-v1.md` §8) |
| `children` | array of nodes | child render nodes in document order (including slot/repeat/fragment nodes) |
| `events` | object | deferred event descriptors keyed by trigger; actions are **never executed** at render; invalid in `web-ssr` execution (descriptor still present, marked inert) |
| `inert` | boolean | `true` in `web-ssr` for deferred listener/action/command descriptors (no listener attached, no event attribute emitted, never executed) |

A node that is not mounted (`$if` false) is **absent** from the plan: there is no `hidden` kind and
no placeholder. `display: none` style is a mounted-hidden element (the element stays in the plan).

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
| `name` | string | slot name (`default` or named) |
| `children` | array of nodes | resolved outlet content: nearest instance boundary caller content (`children` for `default`, `slots.<name>` for named), else document slot `fallback`, else empty (unless `required` → `UI_SLOT_MISSING`) |

`$slot` inside `$for` is forbidden (`UI_SLOT_REPEAT_FORBIDDEN`) and never reaches the plan.

### 5.4 `repeat`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"repeat"` | — |
| `key` | string | deterministic key |
| `items` | array of `{ key, index, node }` | one entry per item in ascending `index`; `key` is the canonical string loop key; `node` is the compiled item node |
| `empty` | array of nodes | present only when `items` is empty; compiled in parent scope |

`$for` items over a non-array value fail loud (`UI_FOR_ITEMS_NOT_ARRAY`); duplicate keys fail loud
(`UI_FOR_KEY_DUPLICATE`); more than 1000 items is `UI_LIMIT_EXCEEDED`.

### 5.5 `error`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"error"` | — |
| `key` | string | deterministic key |
| `diagnostics` | array of diagnostics (min 1) | fatal diagnostics that aborted the node, discovery order |

A node that fails expression evaluation, condition/repeat validation, capability checks or
reference resolution emits an `error` node with its subtree pruned. Renderers render an accessible
diagnostic fallback (never silent null).

## 6. Ordering and diagnostics

- `element.children`: document order; each child exactly once.
- `slot.children`: resolved content source order.
- `repeat.items`: ascending `index`; `repeat.empty` source order.
- Diagnostic discovery order: node itself, then condition/repeat evaluation, flags/props, deferred
  events (trigger names ascending UTF-16 code-unit order), children in order, slots in order.
- `diagnostics` in the root are diagnostics that did not abort a node (warnings such as
  `UI_I18N_KEY_MISSING`); fatal node diagnostics appear in the `error` node.

## 7. Profile rules (summary)

- `web`: full plan; listeners/actions/commands active; `rawHtml` gated by host capability.
- `web-ssr`: same structural plan as `web` for the same document + scope, except the closed list:
  event/listener handling (descriptors marked `inert`), inert Layer H markers and `ui/raw-html`
  nodes (rejected by `PROFILE_RAWHTML_UNSUPPORTED`). `RenderPlan(web-ssr)` on scope S is
  structurally equal to `RenderPlan(web)` on scope S outside that list. Key derivation is
  profile-independent.
- `flutter` / `react-native`: same node kinds; style/effect/action mappings per
  `spec/style-v1.md` / `spec/profiles-v1.md`; no SSR plan.

## 8. Limits

| Limit | Value | Code |
|---|---|---|
| Total RenderPlan nodes per plan | 50,000 | `UI_LIMIT_EXCEEDED` |
| Total expression steps per render pass | 1,000,000 | `UI_LIMIT_EXCEEDED` |

Both limits are identical in `web`, `web-ssr`, `flutter` and `react-native` so a document cannot
pass in one profile and fail in another. `requirements.dataSources[]` preload in `web-ssr` happens
before render (`spec/profiles-v1.md`).

## 9. Conformance

- Suite `render-plan`: fixture `{ document, profile, scope, expect: { kind: "plan", plan } }`
  validates the resolved RenderPlan (per `conformance.schema.json` and `spec/conformance-v1.md`).
- Suite `ssr`: fixture `{ document, manifest, scope, expect: { kind: "ssr", html, plan? } }`
  validates SSR HTML skeleton + client plan parity.
- Suite `render-plan` in v1 covers `RenderPlan`; `CompiledDocument` is normative in §2 and is an
  internal cacheable artifact (not a wire schema), so it does not require a separate conformance
  suite in v1.
