# ui-json language v1

> Status: normative v1 specification (WP-UJ-02d v1 completeness, zero deferral), aligned with the
> locked contract `ADR-026` (firm) (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) plus
> Amendment 1 (B1-B6, A1-A10), Amendment 2 (typed commands) and Amendment 3 (no feature deferred
> outside edition v1). Where this document and the firm contract disagree, the firm contract wins.
> `spec/expressions-v1.md` owns the expression AST; `spec/expression-text-v1.md` owns the authoring
> text grammar; `spec/style-v1.md`, `spec/data-v1.md`, `spec/components-v1.md`,
> `spec/router-v1.md`, `spec/render-plan-v1.md`, `spec/runtime-v1.md`, `spec/profiles-v1.md`,
> `spec/codec-v1.md`, `spec/diagnostics-v1.md` and `spec/conformance-v1.md` own their respective
> contracts.

## 1. Document model

A ui-json document is one schema for every role (page, component, layout, fragment). The role is
decided by the host/registry plus a component manifest, never by a `kind` field in the document.
Document identity is the file path. The edition is package/spec owned; documents never carry
`$schema`, `schema_version`, `specVersion`, `profile`, `blocks` or `kind`.

| Field | Required | Type | Contract |
|---|---|---|---|
| `name` | yes | string | lowercase kebab slug `^[a-z][a-z0-9-]*$`; for a composite component it MUST equal the `name` segment of the manifest `type` (`UI_MANIFEST_INVALID`); identity of the document itself is its file path |
| `description` | no | string | human note, never rendered to end users |
| `inputs` | no | map `name -> InputDeclaration` | input contract; see §1.1 |
| `slots` | no | map `name -> SlotDeclaration` | slot contract with typed `accept` arguments; see §1.2 |
| `state` | no | map `name -> state value` | initial `values` scope; see §1.3 |
| `dataSources` | no | map `key -> DataSourceDeclaration` | host data requirements + lifecycle; see §1.4 and `spec/data-v1.md` |
| `uses` | no | map `alias -> logic module ref` | external logic imports; see `spec/logic-v1.md` |
| `logic` | no | `{ computed?, handlers? }` | inline logic; see `spec/logic-v1.md` |
| `root` | yes | `node \| node[]` | root render tree; an array is a normalized sibling node list (at least one node) |

Rules:

- Unknown fields are rejected (`additionalProperties: false`).
- The root and every nested node reject `$schema`, `schema_version`, `specVersion`, `profile`,
  `blocks` and `kind`.
- Every node-list position (`root`, `then`, `elif[].then`, `else`, `children`, `empty`,
  `slots.<name>`, `slots.<name>.fallback`) accepts **one node or a non-empty array of nodes**.
  An array is a sibling list with no visual wrapper and compiles to a RenderPlan `fragment`/group.
- When present, `inputs`, `slots`, `dataSources`, `state`, `uses`, inline `logic.computed` and
  `logic.handlers` must contain at least one entry.
- Reserved `args` names `event`, `value`, `result`, `route` are forbidden as input names, logic
  param/let/result names and `$for` `as`/`index` names (`LOGIC_NAME_SHADOWED` /
  `UI_FOR_NAME_SHADOWED`).

### 1.1 `inputs`

`InputDeclaration` is an object with optional `type` (`any | string | number | boolean | null |
object | array`, default `any`), `required` (boolean, default `false`), `default` (static JSON
literal), `description` (string), and `bindable` (boolean, default `false`). Names must be valid
identifiers and must not be one of the reserved `args` names.

At render time the input value is available as `args.<inputName>`. A composite input declared
`bindable: true` may be forwarded to a child with `{ "$bind": "args.<inputName>" }`.

Composite inputs are resolved and frozen per instance in the deterministic init order of
`spec/data-v1.md` §7.2: caller props evaluated → inputs resolved with defaults/required/type/
bindable checks → document `state` `$expr` evaluated once in `args` scope → initial values frozen
for `meta.dirty` → mount → enabled `dataSources` start. Missing non-required inputs without a
default resolve to `null`; explicit caller `null` is a supplied value and fails `required` or
non-null `type` checks (`UI_INPUT_REQUIRED_MISSING` / `UI_PROP_TYPE_INVALID` /
`UI_INPUT_TYPE_MISMATCH`). `bindable` forwarding reads/writes the caller path; inner field
errors/touched/dirty map to the outer bound values path (`spec/data-v1.md` §7.1/§7.3). Unbound
composite-local fields use the composite instance path prefix (`<instancePath>.<field>`). All six
profiles follow the same input resolution.

### 1.2 `slots`

`SlotDeclaration` has optional `required` (boolean, default `false`), `description` (string),
`accept` (map argument name → `{ "type"?: <closed type set>, "required"?: boolean }`), and
`fallback` (`node | node[]`). Slot names match `^[a-z][a-zA-Z0-9_-]*$`. Slot `accept` argument
names follow the identifier grammar and forbid reserved names (`event`, `value`, `result`,
`route`) and dangerous names (`__proto__`, `prototype`, `constructor`); typed slot arguments
use the closed type set `any | string | number | boolean | null | object | array`.

- `default` is the default slot; a caller's `children` is the content of slot `default`.
- `default` may only be declared in the document `slots` map; call-site `slots.default` is
  forbidden (`UI_SLOT_CONFLICT`) — use `children`.
- A `$slot` outlet must name a declared slot (`UI_SLOT_UNDECLARED`).
- Outlet resolution: content supplied by the caller at the **nearest instance boundary**
  (`children` for `default`, `slots.<name>` for named slots), then the document's own
  `slots.<name>.fallback`, then empty unless `required` (`UI_SLOT_MISSING`).
- **Scoped slots (v1 final):** an outlet `{ "$slot": "<name>", "args"?: <value-or-expression
  map> }` passes slot arguments; a slot that declares `accept` requires the outlet to pass
  arguments satisfying every required arg and no unknown arg (`UI_SLOT_ARG_MISSING`
  `UI_SLOT_ARG_TYPE`, `UI_SLOT_ARG_UNKNOWN`). Inside slot content and fallback, slot args are
  available as `args.<argName>` and lexically shadow the caller `args` root (outer scope roots
  `values`/`meta`/`data`/`services`/`permissions` remain visible; `$self`/`$index` still refer to
  the enclosing `$for` item when content is inside `$for`). Passing `args` to a slot without
  `accept` is `UI_SLOT_ARG_UNKNOWN`. Full scoping rules and call-site validation:
  `spec/components-v1.md` §5.3.
- `$slot` inside a `$for` subtree is allowed only when the slot declares `accept` arguments and
  every outlet passes arguments satisfying them (safe scoped-slot pattern: the loop item is passed
  explicitly as a slot arg), or the slot takes no arguments and its content does not depend on
  repeat item scope; otherwise `UI_SLOT_REPEAT_FORBIDDEN`. The escape hatch without slots is a
  composite row component with `inputs`, or authoring the children inside `$for`.
- A `$slot` node has only `$slot` and optional `args`; it is not a component node and inherits no
  `style`, `id`, `a11y` or `events` from the caller.

### 1.3 `state`

`state` is a map of field name to either a JSON literal or `{ "$expr": <expression-typed> }`.
A state expression is evaluated **once** when the instance is created, in the `args` scope only
(no `values`/`data`/`meta.errors`/`meta.touched`/`meta.dirty`/services; referencing them is
`EXPR_PATH_MISSING`/`EXPR_PATH_UNAUTHORIZED`), and frozen; it is never re-evaluated on re-render or
refetch. State values populate the root scope `values`. State initializers run after composite
`inputs` resolution and before enabled `dataSources` start (`spec/data-v1.md` §7.2); `$expr`
failure is fail-loud (`EXPR_*`) and the instance does not mount.

`meta.touched`, `meta.errors` and `meta.dirty` start empty in every instance and are never seeded
through `state`.

### 1.4 `dataSources`

`dataSources` declares read requirements. The DataSource itself (adapter, cache, auth, permission
filter) belongs to the host; ui-json declares only the source name, parameters, condition and
lifecycle:

```json
"dataSources": {
  "orders": {
    "source": "sales.order.list",
    "params": { "q": { "$expr": "values.q" }, "page": { "$expr": "values.page" } },
    "when": { "$expr": "values.customerId != null" },
    "onStart": [ { "type": "setMeta", "path": "loading.orders", "value": true } ],
    "onSuccess": [
      { "type": "setValue", "path": "values.total", "value": { "$expr": "args.result.data.total" } }
    ],
    "onError": [
      { "type": "toast", "level": "error", "messageKey": "orders.load.failed", "fallbackMessage": "Failed to load" }
    ],
    "onSettled": [ { "type": "setMeta", "path": "loading.orders", "value": false } ]
  }
}
```

`source` is a static host DataSource name (no `operation`/`model`/`url`/`kind` descriptor here).
`params` values are value-or-expression; a change in their evaluated result triggers a refetch.
`when` is a boolean expression (default `true`); `false` leaves the source idle (cancels in-flight
request, `data.<key>` unchanged, status `idle`). `onStart`, `onSuccess`, `onError` and `onSettled`
are non-empty effect arrays; callbacks see `args.result` (an `ActionResult`) except `onStart`.
Lifecycle/race semantics (request generation + abort, stale discard, in-flight dedup, manual
refresh supersede, status transitions `idle|loading|success|error` at `meta.data.<key>`, SSR
preload parity) are normative in `spec/data-v1.md` §1. Manifest `dataSources` descriptors may
declare a `kind` (`list|record|value`) expectation per key; payload/kind mismatch is
`DATA_SOURCE_KIND_INVALID` (`spec/components-v1.md` §3.6).

## 2. Nodes

```
Node = ComponentNode | ControlNode
```

### 2.1 ComponentNode

A `ComponentNode` describes a real component; `type` is required and must be namespaced
`<namespace>/<name>` matching `^[a-z][a-z0-9-]*(?:/[a-z][a-z0-9-]*)+$`. There is no path, URL or
un-namespaced component type.

| Field | Required | Contract |
|---|---|---|
| `type` | yes | logical `<namespace>/<name>`, resolved through the registry and manifest (`spec/components-v1.md`) |
| `id` | no | `^[a-zA-Z_][a-zA-Z0-9_-]*$`; logical identity across platforms (anchor/target/test), unique within a document (`UI_ID_DUPLICATE`); **not** a DOM id or selector; inside `$for` the runtime instance identity is `<id>#<itemKey>` (deterministic internal identity) |
| `props` | no | map prop name -> value-or-expression (§3); validated against the manifest (`UI_PROP_UNKNOWN`, `UI_INPUT_REQUIRED_MISSING`) |
| `version` | no | exact semver string (`^\d+\.\d+\.\d+$`) pinning the component version for this node; resolved with manifest `dependencies`/peer constraints by highest satisfying version (`UI_VERSION_UNRESOLVED`, `UI_VERSION_INCOMPATIBLE`, `UI_VERSION_DEPRECATED`; `spec/components-v1.md` §4). Omitted = host registry's highest compatible version |
| `events` | no | map trigger -> action item or action list (§6; `spec/runtime-v1.md`); trigger keys must be declared by the target manifest (`UI_EVENT_UNKNOWN`) |
| `children` | no | `node \| node[]`; content for slot `default` |
| `slots` | no | map slot name -> `node \| node[]`; call-site slot content (slot arguments are passed by the slot outlet inside the component document, not at the call site); `default` is forbidden here (`UI_SLOT_CONFLICT`) |
| `a11y` | no | `labelKey?`, `descriptionKey?`, `labelParams?`, `descriptionParams?`, `role?`, `headingLevel?` (1-6) |
| `className` | no | literal string (never an expression) of space-separated closed utility tokens (`spec/style-v1.md` §11); authoring sugar resolved by the compiler into canonical Style AST layers; unknown token = `STYLE_CLASS_UNKNOWN`; never present in `RenderPlan`; forbidden on a ControlNode |
| `style` | no | `StyleNode` (`spec/style-v1.md`); only on a ComponentNode, never inherited, never part of a `$slot` outlet, rejected on ControlNode (`UI_UNKNOWN_NODE_KIND`); `className` is not a key inside `style` (`STYLE_UNKNOWN_PROPERTY`) |

A ComponentNode MUST NOT carry `$if`, `$for`, `$slot`, `inputs`, `visible`, `repeat`, `bindings`,
`if`, `for`, `else` or `actions`. A collision is `UI_DISCRIMINATOR_CONFLICT` or
`UI_UNKNOWN_NODE_KIND`; unknown keys are rejected by schema.

### 2.2 ControlNode

A `ControlNode` has no `type` and is discriminated by exactly one reserved key `$if`, `$for` or
`$slot`. It never carries `style`.

```json
{ "$if": "<condition>", "then": "<node|node[]>", "elif": [ { "when": "<condition>", "then": "<node|node[]>" } ], "else": "<node|node[]>" }
```

```json
{ "$for": "<items expr>" | { "items": "<expr>", "as": "<name>", "index": "<name>", "key": "<expr>", "where": "<predicate>" }, "children": "<node|node[]>", "empty": "<node|node[]>" }
```

```json
{ "$slot": "<slotName>" }
{ "$slot": "<slotName>", "args": { "<argName>": "<value-or-expression>" } }
```

Rules:

- `$if`: `$if` condition is required (expression-typed; a boolean literal is allowed); `then` is
  required; `elif` is an optional non-empty array of `{ when, then }` only with `$if`; `else` is
  optional. Evaluation is lazy top-down; only the first matching branch is rendered; conditions
  after a match are not evaluated; there is no `else` without `$if` (structurally impossible in
  schema). Nested `$if` in `else` is valid; `elif` is the recommended form.
- `$for`: `$for` is either an expression-typed array (shorthand `items`) or an object
  `{ items, as?, index?, key?, where? }`; `children` is required; `empty` is optional and is
  evaluated in the parent scope. Loop scope provides `$self` ≡ `args.<as>`, `$index` ≡
  `args.<index>` (two aliases of one value), and the `key` expression may use both. Defaults when
  omitted are `as: "item"`, `index: "index"` and `key: "$index"`; the default names go through the
  same collision/reserved validation (a collision requires explicit author names). Keys must be
  unique and valid; at most 1000 items; a non-array value is fail-loud (`UI_FOR_ITEMS_NOT_ARRAY`).
  `as`/`index` must be valid identifiers and must not shadow root scope, an input name, a `uses`
  alias, a logic name, or a reserved `args` name (`LOGIC_NAME_SHADOWED` /
  `UI_FOR_NAME_SHADOWED`). Nested `$for` with the same `as`/`index` name is an error (no implicit
  shadowing). `$slot` inside a `$for` subtree follows the scoped-slot `accept` rule in §1.2.
- **`$for where` (v1 final):** optional expression-typed boolean predicate evaluated per source
  item in loop scope (`$self`/`args.<as>`, `$index`/`args.<index>`, `key` scope); non-boolean
  result is `UI_FOR_WHERE_NOT_BOOLEAN` (fail-loud). Filtering happens before items/keys are
  emitted; retained items keep their **source** index (`$index`) and default key, and `key` is
  evaluated only for retained items. `where` does not change uniqueness rules: duplicate keys
  among retained items are still `UI_FOR_KEY_DUPLICATE`. `empty` renders when the filtered item
  list is empty.
- `$slot`: `$slot` key plus optional `args` value-or-expression map; the slot name must be
  declared in the document `slots` map; `default` denotes the default slot; resolution and scoped
  slot argument rules are described in §1.2 and `spec/components-v1.md` §5.3.
- `$if` false means the subtree is **not mounted**: it is not evaluated, has no RenderPlan node,
  is absent from the accessibility tree, and has no state. It is not hide-with-state. Values,
  errors, touched and dirty entries of an unmounted `$if` subtree are retained until reset/clear
  (`spec/data-v1.md` §7.3).
- A single node cannot combine two controls; `$for` plus a condition requires nesting `$if`
  inside `children` (or using `$for where` for filtering).
- `then`, `elif`, `when`, `else`, `children` and `empty` are plain keys (no `$`); only the node
  discriminator keys `$if`, `$for`, `$slot` carry `$`.

### 2.3 Examples

`$if` with `elif`:

```json
{
  "$if": "values.score >= 90",
  "then": { "type": "ui/badge", "props": { "textKey": "grade.a" } },
  "elif": [
    { "when": "values.score >= 80", "then": { "type": "ui/badge", "props": { "textKey": "grade.b" } } },
    { "when": "values.score >= 70", "then": { "type": "ui/badge", "props": { "textKey": "grade.c" } } }
  ],
  "else": { "type": "ui/text", "props": { "textKey": "grade.f" } }
}
```

`$for` with `empty`:

```json
{
  "$for": { "items": "data.lines", "as": "line", "key": "$self.id" },
  "children": [
    { "type": "ui/text", "props": { "text": { "$expr": "args.line.name" } } }
  ],
  "empty": { "type": "ui/text", "props": { "textKey": "common.empty" } }
}
```

## 3. Value model

### 3.1 Two position classes

| Position class | Accepts | Examples |
|---|---|---|
| **expression-typed** | expression text (string) or canonical AST; a boolean literal is allowed for condition positions | `"$if": "values.hasError"`, `"$if": { "kind": "path", "path": "values.hasError" }`, `"items": "data.lines"`, `"expr": "args.a + 1"`, `"when": "args.x > 0"` |
| **value-or-expression** | a JSON literal, or `{ "$expr": "<text|AST>" }`, or `{ "$bind": "<path>" }` (bindable props only), or `{ "$literal": <value> }` | `props.value`, action `input`/`body`/`payload`/`id`, effect values, `return` value, `callAction` descriptor fields |

A bare AST is **not** accepted in a value-or-expression position; wrap it as
`{ "$expr": <AST> }`. AST values remain valid only in expression-typed positions.

### 3.2 Deterministic value-or-expression rules

For a value in a value-or-expression position:

1. Object with the single key `"$expr"`: its value is expression text or a canonical AST and is
   evaluated.
2. Object with the single key `"$bind"`: a writable binding path string (§3.3).
3. Object with the single key `"$literal"`: the payload is unwrapped as a literal JSON value
   (including nested `$`/`kind` keys); it is not evaluated.
4. Object with the single key `"$token"`: a theme token reference string (valid in style value
   positions only; outside style it is `STYLE_UNKNOWN_PROPERTY`/`UI_VALUE_INVALID` when rejected
   by schema).
5. An object containing a reserved key `$expr`/`$bind`/`$literal`/`$token` **and** another key is
   `UI_VALUE_WRAPPER_CONFLICT` (not a literal). To write a literal object with a reserved/`kind`
   key, wrap it with `$literal`.
6. Anything else is a JSON literal. Literal objects and arrays are recursive: their child values
   may still contain `$expr`/`$bind`/`$literal` wrappers.

Plain strings in value positions are literals, never expressions.

Example:

```json
{
  "type": "ui/input-text",
  "props": {
    "name": "customer",
    "labelKey": "sales.order.customer",
    "value": { "$bind": "values.customer" },
    "disabled": { "$expr": "meta.mode == 'view'" },
    "placeholderKey": "sales.order.customer.placeholder",
    "data": { "$literal": { "$expr": "bukan ekspresi", "kind": "path" } }
  }
}
```

### 3.3 `$bind`

- Valid only for a prop declared `bindable: true` in a native manifest, or a composite/document
  input declared `bindable: true`. A non-bindable target is `UI_BIND_NOT_BINDABLE`.
- The target path must be writable: root `values.<path>` (document/component state) or
  `args.<inputName>[.<path>]` for a declared bindable input (explicit boundary forwarding).
  Other roots (`args` non-bindable, `data`, `meta`, `services`, `permissions`, `$self`, …) are
  `UI_BIND_INVALID`.
- The host/form runtime reads and writes the bound path. RenderPlan carries binding metadata; SSR
  is read-only and never writes.
- A `$bind` inside `$for` may use bracket access such as `values.lines[$index].qty`.
- Permission: reading `values.<field>` is gated by `permissions.allowedValueFields`
  (`EXPR_PATH_UNAUTHORIZED`); writing to a field absent from `allowedValueFields` fails loud with
  `UI_BIND_INVALID`.
- One root-qualified path grammar is shared by `$bind`, `setValue`/`setMeta`/`setError`, and route
  paths: `<root>(<segment>|<bracket>)*`, where `<root>` is `values|meta|data|services|permissions|args`
  plus the sigils `$self`/`$parent`/`$root` in path positions; `<segment>` is `.name` or
  `["key"]`; `<bracket>` is `[number]` or `[<expression-typed>]`. `$index`/`$self` brackets are
  valid inside `$for`. A wrong root for the context is `UI_EFFECT_PATH_ROOT_INVALID` or
  `UI_BIND_INVALID`; a malformed path is `EXPR_PATH_MALFORMED`.

### 3.4 State and reactivity

- `values` starts from `state` (evaluated once per instance in `args` scope) and is mutated by
  `$bind`, `setValue` and form resets. There are no per-node `bindings`; former `bindings.values`
  maps to `state`, and static data lives in the host/DataSource `data` scope.
- A composite component is a document; its local state is its own `state` per instance. Inside a
  composite, `values` is that instance's state; `$parent`/`$root` do not cross the composite
  boundary. Cross-boundary access goes through `inputs` (`args.<input>`, `bindable` forwarding).
- Expression scope roots are fixed: `values`, `meta`, `data`, `services`, `permissions`, `args`;
  sigils are `$self`, `$parent`, `$root`, `$index`. There is no dynamic or bare-name root.
- `disabled`, `readOnly`, `required` and `loading` are component props (`enabled` is not a
  canonical prop). Effective `disabled`/`readOnly`/`required` flags are resolved by the compiler
  into RenderPlan: `effective = own OR nearest ancestor that declares the prop in the manifest
  `inherits` chain` (for example `ui/form`); `loading` is not inherited.
- **Reactive model:** reactivity is fully declarative through dependency tracking. Changing
  `values`/`meta`/`data`/`args` invalidates nodes whose static dependency set intersects the
  changed path, and the RenderPlan/renderer updates the result. There is **no** `subscribe`,
  `observer`, `useEffect`, `watch`, element handle or `querySelector` API in documents; platform
  updates enter through `$bind` (bindable props), events, actions or `dataSources`. An `id` is
  logical instance identity (for `formId`, `$for` keys, accessibility/tests), not a selector or a
  way to obtain a node handle.

### 3.5 Canonicalization

- Authoring accepts expression text; the canonicalizer deterministically converts text to the
  canonical AST (`spec/expression-text-v1.md`).
- Canonical JSON output: expression-typed positions contain the canonical AST; value-or-expression
  positions contain `{ "$expr": <canonical AST> }` for expressions, `{ "$bind": "<path>" }`,
  `{ "$literal": <literal> }`, or a literal JSON value. RenderPlan/runtime never evaluate text.
- Validators/compilers accept text and AST; only the canonical form is written by formatters and
  conformance output.

## 4. `meta` baseline

`meta` always exists with the minimum host/runtime-owned fields defined in
[`spec/data-v1.md`](data-v1.md): `mode`, `locale`, `dir`, `errors`, `touched`, `dirty`, `pending`
and `data`. Documents read these keys and must not write reserved keys with `setMeta`
(`UI_META_RESERVED_WRITE`), except through the dedicated runtime effects and form runtime.

## 5. Inline logic

`logic` is `{ computed?, handlers? }`. A computed export is `{ params?: [...], expr }` or
`{ params?: [...], steps }` (mutually exclusive; steps non-empty). A handler export is
`{ params?: [...], steps }` (steps non-empty). `params` is an array of unique positional
identifier names bound to `args.<name>`; parameter count is checked statically. There is no `kind`,
`body`, `exports` or `returns`. Computed exports are pure Layer P; handlers are Layer H and may
use `callAction` with `operation`, `ref` or `local`. Computed calls use positional call syntax
`<name>(...)` inline or `<alias>.<export>(...)` for `uses` modules. Bounded loop steps (`for`,
`forEach`, max 1000 iterations per loop) and `switch`/`match` steps are v1 normative; `while`,
unbounded loops, `eval` and imperative statements are permanent non-goals. Full step grammar,
budgets and diagnostics (`LOGIC_LOOP_*`, `LOGIC_CONDITION_NOT_BOOLEAN`, `LOGIC_FORBIDDEN_CONSTRUCT`)
are in `spec/logic-v1.md`. Nested lambdas in expressions are v1 normative (`spec/expressions-v1.md`
§6, max depth 2, no new AST node kind).

## 6. Events, actions and effects

`events` maps a trigger name (`^[a-zA-Z_][a-zA-Z0-9_.-]*$`) to an action item or non-empty action
list (maximum 64 items). Triggers are lowercase canonical names without an `on` prefix and must be
declared by the target component manifest (`UI_EVENT_UNKNOWN`). `ActionItem` is an
`ActionDescriptor` (with `type`) or a `ConditionalAction` (`if`/`then`/`elif?`/`else?`, no `type`).
Actions form a closed enum of 7: `operation`, `model`, `url`, `local`, `handler`, `ref`,
`command`. `command` is the single sanctioned way to invoke a typed component command declared in
a manifest (`target` logical node `id` + static `command` name + `input`/`itemKey`): it never
exposes a component instance, method bag, ref handle or reflection, is inert in `web-ssr`, and is
only valid in `events`/action lists/effect callbacks (never in `callAction` or expressions). Effects
form a closed enum of 12: `setValue`, `setMeta`, `setError`, `resetForm`, `refreshDataSource`,
`invalidateKey`, `toast`, `navigate`, `emit`, `focus`, `scrollTo`, `measure`. Actions, commands and
`callAction` carry optional non-empty `onStart`/`onSuccess`/`onError`/`onSettled` hook arrays with
deterministic order, cancellation (callbacks suppressed) and SSR inertness; `focus`/`scrollTo`/
`measure` target a logical node `id` (+ `itemKey`) with typed platforms adapters and
`EFFECT_TARGET_UNAVAILABLE`/`EFFECT_MEASURE_FAILED` fail-loud rules; overlays are controlled
`ui/dialog` components backed by the normative host overlay manager (stack, focus trap/restore,
Escape/backdrop, scroll lock, aria-modal); `openOverlay`/`closeOverlay` hidden registry is a
permanent non-goal. `ui/raw-html` supports exactly one of inline `html`, external `asset` or `src`
sanitized by the normative allowlist/sanitizer (`spec/components-v1.md` §6). Full lifecycle,
concurrency/pending keys, payload, `emit` boundary, hydration/SSR error rules and effects are in
`spec/runtime-v1.md` and `spec/data-v1.md`; command contracts are in `spec/components-v1.md`.

Events are static: documents cannot add, remove or override listeners at runtime. Conditional
actions select behavior from data; composite `emit` dispatches `events.<event>` on the caller node;
root `emit` goes to the host `EventSink`.

## 7. i18n and accessibility

- User-facing text props are key-based and locale-neutral: props ending in `Key` (`labelKey`,
  `titleKey`, `placeholderKey`, `messageKey`, `textKey`, …) MUST be string literals. RenderPlan
  carries the key, not a translation; the host resolves the catalog (11 locales, `en` fallback).
- Parameters use `<base>Params` maps of value-or-expression. `*Params` without a matching
  `<base>Key` is `UI_I18N_PARAMS_WITHOUT_KEY`; a non-literal `*Key` is
  `UI_I18N_KEY_NOT_LITERAL`. A missing key is `UI_I18N_KEY_MISSING` (warning) and renders the key.
- Static user-facing literals are forbidden; data-driven text uses `{ "$expr": ... }` (for
  example `props.text`) or an i18n key. Server-provided messages use `toast.message` or
  `ErrorEntry.message`.
- `fallbackMessage` on `toast` is optional and is a non-i18n diagnostic fallback, not a
  translation.
- `i18n.t(key, params?, locale?)` inside expressions is final v1 normative
  (`spec/expressions-v1.md` §6.1): ICU subset (simple/plural/select), fallback chain exact locale
  → base language → `en` → key, missing key warning `UI_I18N_KEY_MISSING`, fail-loud
  `EXPR_I18N_MESSAGE_INVALID`/`EXPR_I18N_ARG_MISSING`/`EXPR_I18N_ARG_TYPE`, SSR/hydration locale
  parity. Manifest `i18n` markers `{ namespace?, keys? }` declare required key prefixes/keys and
  are validated at manifest generate/check time (`spec/components-v1.md` §3.5). Locale and
  direction come from `meta.locale`/`meta.dir`.
- Declarative client validation rules (`ui/form` `props.validation`, field `props.rules`), touched/
  dirty/errors/resetForm for nested `$for` and composite instances, submit pipeline, auto-mapped
  server errors and `$if` unmount retention are normative in `spec/data-v1.md` §7.3/§7.4; error
  `messageKey` resolves through the host catalog (`UI_I18N_KEY_MISSING` on missing key).
- Accessibility fields keep the existing shape (`a11y.labelKey`, `descriptionKey`, `role`,
  `headingLevel`, `labelParams`, `descriptionParams`). Interactive nodes require an accessible
  name (`UI_A11Y_LABEL_MISSING`). Hidden or unmounted nodes are absent from the accessibility
  tree. Baseline field components associate `meta.errors.<name>`. Heading order across
  `$if`/composite is not a MUST; optional host lint only.

## 8. Styling

`style` is a typed Style AST (`spec/style-v1.md`): flat base properties plus reserved `states`,
`containerBreakpoints`, `breakpoints`, `container`, `transition` and `animation` layers, logical
unitless numbers, closed enums, `{ "$token": "<namespace>.<name>" }` and
`{ "$expr": "<text|AST>" }` wrappers only. `className` is a literal string utility-sugar
property on `ComponentNode` with a closed grammar (`spec/style-v1.md` §11), resolved at compile
time into canonical Style AST layers and never kept in RenderPlan; Tailwind runtime/dependency is
absent from core. Transitions/animations (`durationMs`, closed easing/name set, `reducedMotion`),
container queries (`container: { name?, type? }`, `containerBreakpoints`), print breaks
(`breakBefore`/`breakAfter`/`breakInside`, base-only) and the six-profile mapping are normative in
`spec/style-v1.md`; unsupported profile capabilities fail loud `PROFILE_STYLE_UNSUPPORTED`. Raw
CSS strings, SCSS and `<style>` are permanent non-goals. `ui/raw-html` is the only sanitized web
escape hatch (external `asset`/`src` allowlisted or inline sanitized `html`;
`spec/components-v1.md` §6). Style is not inherited, has no hidden platform defaults, and uses a
border-box model.

## 9. Limits

| Limit | Value | Code |
|---|---|---|
| Document JSON size | 1 MiB (1,048,576 bytes) | `UI_LIMIT_EXCEEDED` |
| Node depth | 64 | `UI_LIMIT_EXCEEDED` |
| `children`/node-list entries per node | 1000 | `UI_LIMIT_EXCEEDED` |
| `$for` items per loop | 1000 | `UI_LIMIT_EXCEEDED` |
| Action list items per list | 64 | `UI_LIMIT_EXCEEDED` |
| Expression depth / steps | 64 / 10,000 | `EXPR_DEPTH_EXCEEDED` / `EXPR_STEP_BUDGET_EXCEEDED` |
| Nested lambda depth | 2 | `EXPR_TEXT_LAMBDA_DEPTH` |
| Logic statement depth / steps | 64 / 10,000 | `LOGIC_DEPTH_EXCEEDED` / `LOGIC_STEP_BUDGET_EXCEEDED` |
| Logic loop iterations per loop | 1000 | `LOGIC_LOOP_LIMIT_EXCEEDED` |
| Total RenderPlan nodes per plan | 50,000 | `UI_LIMIT_EXCEEDED` |
| Total expression steps per render pass | 1,000,000 | `UI_LIMIT_EXCEEDED` |
| Hydration snapshot serialized size | 1 MiB default (host-configurable ≤ 8 MiB) | `UI_SNAPSHOT_TOO_LARGE` |

All structural limits apply identically across the six profiles (`web`, `web-ssr`, `flutter`,
`react-native`, `email`, `print`) so a document cannot pass in one profile and fail in another.

## 10. Removed pre-release surface and permanent non-goals

The following old surface is removed and rejected by schema/validation: root `blocks`; node
`blockId`/`componentRef`; node-level `inputs`/`bindings`/`actions`; node-level `visible`/`repeat`;
`$fragment`; `type: "$if"`, `type: "$for"`, `type: "$slot"`; `ui/if`, `ui/for`; `if`/`for`/`else`
on a ComponentNode; conditional action objects carrying `type`; `closeOverlay`/`overlayId`;
`resetForm.scope`; bare AST directly in a value position; manifest `requires.capabilities`;
composite manifest `a11y`. Mentions here are explicit rejections, not valid syntax. Node `version`
pin and `className` are final v1 surface (§2.1), not removed.

Permanent non-goals (not built in v1 or any future edition without a new product contract; each has
a design reason, none is tech debt):

- **Raw method bag / reflection** (`invoke` dynamic names, `methods` in expressions, component
  handle/getter/setter access): replaced by typed `commands` + the `command` action + manifest
  generator covering component methods.
- **Hidden overlay registry** (`openOverlay`/`closeOverlay`): replaced by controlled `ui/dialog`
  (`props.open` bindable + `$if`) + the normative host overlay manager.
- **`$fragment`**: removed; multi-root arrays and control nodes cover the need.
- **Raw CSS string / SCSS / `<style>` in documents**: universal typed Style AST + closed
  `className` utility grammar only.
- **`eq(null)`/`ne(null)` relaxation**: expression fixtures are frozen; `types.isNull` /
  `isNotNull`-style checks use existing operators/builtins.
- **Bare-AST in value-or-expression positions; manifest composite `a11y` duplication;
  `$schema`/`schema_version`/`specVersion` in documents**: single canonical wrapper model and
  schema-owned edition; manifests declare behavior, documents declare semantics.
- **CEL-style static cost model**: replaced by deterministic budget limits (nodes/steps/depth/
  iterations) + conformance.
- **`while` / unbounded loop / `eval` / imperative statement in logic**: bounded `for`/`forEach`,
  `switch`/`match`, nested lambdas only; deterministic execution and auditability.
- **AOT/full document codegen to React/Vue/Flutter as primary model**: RenderPlan is the canonical
  runtime artifact; Q66 thin-wrapper codegen imports runtime + `CompiledDocument` and generates no
  document semantics.
- **Compose / SwiftUI targets**: canonical BitCode stack is web + Flutter + React Native/Tauri;
  out-of-product permanently.
