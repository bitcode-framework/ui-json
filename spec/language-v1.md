# ui-json language v1

> Status: normative pre-release revision (WP-UJ-02b), aligned with the locked contract
> `ADR-026` (firm) (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) plus Amendment 1
> (B1-B6, A1-A10). Where this document and the firm contract disagree, the firm contract wins.
> `spec/expressions-v1.md` owns the expression AST; `spec/expression-text-v1.md` owns the authoring
> text grammar; `spec/style-v1.md`, `spec/data-v1.md`, `spec/components-v1.md`,
> `spec/router-v1.md`, `spec/render-plan-v1.md`, `spec/runtime-v1.md`, `spec/profiles-v1.md`,
> `spec/diagnostics-v1.md` and `spec/conformance-v1.md` own their respective contracts.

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
| `slots` | no | map `name -> SlotDeclaration` | slot contract; see §1.2 |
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

### 1.2 `slots`

`SlotDeclaration` has optional `required` (boolean, default `false`), `description` (string) and
`fallback` (`node | node[]`). Slot names match `^[a-z][a-zA-Z0-9_-]*$`.

- `default` is the default slot; a caller's `children` is the content of slot `default`.
- `default` may only be declared in the document `slots` map; call-site `slots.default` is
  forbidden (`UI_SLOT_CONFLICT`) — use `children`.
- A `$slot` outlet must name a declared slot (`UI_SLOT_UNDECLARED`).
- Outlet resolution: content supplied by the caller at the **nearest instance boundary**
  (`children` for `default`, `slots.<name>` for named slots), then the document's own
  `slots.<name>.fallback`, then empty unless `required` (`UI_SLOT_MISSING`).
- `$slot` is forbidden inside a `$for` subtree (`UI_SLOT_REPEAT_FORBIDDEN`): projected content is
  authored and compiled in the caller scope and cannot see the loop item. Use a composite row
  component with `inputs`, or author the children inside `$for`.
- A `$slot` node has only `$slot`; it is not a component node and inherits no `style`, `id`,
  `a11y` or `events` from the caller.

### 1.3 `state`

`state` is a map of field name to either a JSON literal or `{ "$expr": <expression-typed> }`.
A state expression is evaluated **once** when the instance is created, in the `args` scope only
(no `values`/`data`), and frozen; it is never re-evaluated on re-render or refetch. State values
populate the root scope `values`.

`meta.touched` and `meta.errors` start empty in every instance and are never seeded through
`state`.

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
    "onSuccess": [
      { "type": "setValue", "path": "values.total", "value": { "$expr": "args.result.data.total" } }
    ],
    "onError": [
      { "type": "toast", "level": "error", "messageKey": "orders.load.failed", "fallbackMessage": "Failed to load" }
    ]
  }
}
```

`source` is a static host DataSource name (no `operation`/`model`/`url`/`kind` descriptor here).
`params` values are value-or-expression; a change in their evaluated result triggers a refetch.
`when` is a boolean expression (default `true`); `false` leaves the source idle. `onSuccess` and
`onError` are effect arrays evaluated with `args.result` (an `ActionResult`). Full semantics,
`meta.data.<key>` status, SSR requirements and preload are in `spec/data-v1.md`.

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
| `events` | no | map trigger -> action item or action list (§6; `spec/runtime-v1.md`); trigger keys must be declared by the target manifest (`UI_EVENT_UNKNOWN`) |
| `children` | no | `node \| node[]`; content for slot `default` |
| `slots` | no | map slot name -> `node \| node[]`; `default` is forbidden here (`UI_SLOT_CONFLICT`) |
| `a11y` | no | `labelKey?`, `descriptionKey?`, `labelParams?`, `descriptionParams?`, `role?`, `headingLevel?` (1-6) |
| `style` | no | `StyleNode` (`spec/style-v1.md`); only on a ComponentNode, never inherited, never part of a `$slot` outlet, rejected on ControlNode (`UI_UNKNOWN_NODE_KIND`) |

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
{ "$for": "<items expr>" | { "items": "<expr>", "as": "<name>", "index": "<name>", "key": "<expr>" }, "children": "<node|node[]>", "empty": "<node|node[]>" }
```

```json
{ "$slot": "<slotName>" }
```

Rules:

- `$if`: `$if` condition is required (expression-typed; a boolean literal is allowed); `then` is
  required; `elif` is an optional non-empty array of `{ when, then }` only with `$if`; `else` is
  optional. Evaluation is lazy top-down; only the first matching branch is rendered; conditions
  after a match are not evaluated; there is no `else` without `$if` (structurally impossible in
  schema). Nested `$if` in `else` is valid; `elif` is the recommended form.
- `$for`: `$for` is either an expression-typed array (shorthand `items`) or an object
  `{ items, as?, index?, key? }`; `children` is required; `empty` is optional and is evaluated in
  the parent scope. Loop scope provides `$self` ≡ `args.<as>`, `$index` ≡ `args.<index>` (two
  aliases of one value), and the `key` expression may use both. Defaults when omitted are
  `as: "item"`, `index: "index"` and `key: "$index"`; the default names go through the same
  collision/reserved validation (a collision requires explicit author names). Keys must be unique
  and valid; at most 1000 items; a non-array value is fail-loud (`UI_FOR_ITEMS_NOT_ARRAY`).
  `as`/`index` must be valid identifiers and must not shadow root scope, an input name, a `uses`
  alias, a logic name, or a reserved `args` name (`LOGIC_NAME_SHADOWED` /
  `UI_FOR_NAME_SHADOWED`). Nested `$for` with the same `as`/`index` name is an error (no implicit
  shadowing). `$slot` inside a `$for` subtree is `UI_SLOT_REPEAT_FORBIDDEN`.
- `$slot`: only the `$slot` key; the slot name must be declared in the document `slots` map;
  `default` denotes the default slot; resolution is described in §1.2.
- `$if` false means the subtree is **not mounted**: it is not evaluated, has no RenderPlan node,
  is absent from the accessibility tree, and has no state. It is not hide-with-state.
- A single node cannot combine two controls; `$for` plus a condition requires nesting `$if`
  inside `children`.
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
4. An object containing a reserved key `$expr`/`$bind`/`$literal` **and** another key is
   `UI_VALUE_WRAPPER_CONFLICT` (not a literal). To write a literal object with a reserved/`kind`
   key, wrap it with `$literal`.
5. Anything else is a JSON literal. Literal objects and arrays are recursive: their child values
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
[`spec/data-v1.md`](data-v1.md): `mode`, `locale`, `dir`, `errors`, `touched`, `pending` and
`data`. Documents read these keys and must not write reserved keys with `setMeta`
(`UI_META_RESERVED_WRITE`), except through the dedicated runtime effects and form runtime.

## 5. Inline logic

`logic` is `{ computed?, handlers? }`. A computed export is `{ params?: [...], expr }` or
`{ params?: [...], steps }` (mutually exclusive; steps non-empty). A handler export is
`{ params?: [...], steps }` (steps non-empty). `params` is an array of unique positional
identifier names bound to `args.<name>`; parameter count is checked statically. There is no `kind`,
`body`, `exports` or `returns`. Computed exports are pure Layer P; handlers are Layer H and may
use `callAction` with `operation`, `ref` or `local`. Computed calls use positional call syntax
`<name>(...)` inline or `<alias>.<export>(...)` for `uses` modules. See `spec/logic-v1.md`.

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
form a closed enum of 9: `setValue`, `setMeta`, `setError`, `resetForm`, `refreshDataSource`,
`invalidateKey`, `toast`, `navigate`, `emit`. Full lifecycle, payload, `emit` boundary and error
rules are in `spec/runtime-v1.md` and `spec/data-v1.md`; command contracts are in
`spec/components-v1.md`.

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
- `i18n.t()` inside expressions is v1 scope (WP-UJ-02d). Locale and direction come from
  `meta.locale`/`meta.dir`.
- Accessibility fields keep the existing shape (`a11y.labelKey`, `descriptionKey`, `role`,
  `headingLevel`, `labelParams`, `descriptionParams`). Interactive nodes require an accessible
  name (`UI_A11Y_LABEL_MISSING`). Hidden or unmounted nodes are absent from the accessibility
  tree. Baseline field components associate `meta.errors.<name>`. Heading order across
  `$if`/composite is not a MUST; optional host lint only.

## 8. Styling

`style` is a typed Style AST (`spec/style-v1.md`): flat base properties plus reserved `states` and
`breakpoints` layers, logical unitless numbers, closed enums, `{ "$token": "<namespace>.<name>" }`
and `{ "$expr": "<text|AST>" }` wrappers only. `className` utility sugar is v1 scope (WP-UJ-02d);
raw CSS, SCSS and `<style>` are permanent non-goals. `ui/raw-html` is the only sanitized web-only
escape hatch. Style is not inherited, has
no hidden platform defaults, and uses a border-box model.

## 9. Limits

| Limit | Value | Code |
|---|---|---|
| Document JSON size | 1 MiB (1,048,576 bytes) | `UI_LIMIT_EXCEEDED` |
| Node depth | 64 | `UI_LIMIT_EXCEEDED` |
| `children`/node-list entries per node | 1000 | `UI_LIMIT_EXCEEDED` |
| `$for` items per loop | 1000 | `UI_LIMIT_EXCEEDED` |
| Action list items per list | 64 | `UI_LIMIT_EXCEEDED` |
| Expression depth / steps | 64 / 10,000 | `EXPR_DEPTH_EXCEEDED` / `EXPR_STEP_BUDGET_EXCEEDED` |
| Logic statement depth / steps | 64 / 10,000 | `LOGIC_DEPTH_EXCEEDED` / `LOGIC_STEP_BUDGET_EXCEEDED` |
| Total RenderPlan nodes per plan | 50,000 | `UI_LIMIT_EXCEEDED` |
| Total expression steps per render pass | 1,000,000 | `UI_LIMIT_EXCEEDED` |

The last two limits apply identically in `web`, `web-ssr`, `flutter` and `react-native` so a
document cannot pass in one profile and fail in another.

## 10. Removed pre-release surface

The following old surface is removed and rejected by schema/validation: root `blocks`; node
`blockId`/`componentRef`; node-level `inputs`/`bindings`/`actions`; node-level `visible`/`repeat`;
`$fragment`; `type: "$if"`, `type: "$for"`, `type: "$slot"`; `ui/if`, `ui/for`; `if`/`for`/`else`
on a ComponentNode; conditional action objects carrying `type`; `closeOverlay`/`overlayId`;
`resetForm.scope`; bare AST directly in a value position; manifest `requires.capabilities`;
composite manifest `a11y`. A node `version` pin is out of the WP-UJ-02b surface and is v1 scope
(reintroduced with semver resolution in WP-UJ-02d). Mentions here are explicit rejections, not
valid syntax.
