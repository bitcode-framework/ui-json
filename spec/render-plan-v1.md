# ui-json RenderPlan v1

Normative rules for the portable compiler output consumed by renderers. The machine-readable
shape is [`../schema/v1/render-plan.schema.json`](../schema/v1/render-plan.schema.json); this
document defines the semantics JSON Schema cannot express: deterministic key derivation, node
ordering, visibility/repeat results, diagnostics and `inputs` precedence.

A renderer consumes a RenderPlan only: it MUST NOT re-evaluate document expressions, re-run
`repeat`, or re-resolve visibility. A compiler that cannot produce a plan for a node emits an
`error` node instead (fail-loud; never a silent omission).

## 1. Root

```json
{ "profile": "web", "root": <RenderNode>, "diagnostics": [<Diagnostic>...] }
```

| Field | Required | Rule |
|---|---|---|
| `profile` | yes | `web`, `web-ssr` or `flutter`. |
| `root` | yes | One render node (§2). |
| `diagnostics` | no | Compiler diagnostics in discovery order (§6). Omit when empty. |

A RenderPlan is an artifact: no `$schema`/`schema_version`/`specVersion`/`profile` markers are
added to nodes. `profile` is a root field of the plan, not a document field.

## 2. Node kinds

Exactly five node kinds exist (closed set). Every node has a non-empty `key` (§3).

### 2.1 `element`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"element"` | — |
| `key` | string | Deterministic key (§3). |
| `blockId` | string | Exactly one of `blockId` / `componentRef` is present (`oneOf`). |
| `componentRef` | string | See above. |
| `version` | string | Present only when copied from a `blockId` node. |
| `props` | object of JSON | Static props. Never evaluated. Omitted when empty. |
| `inputs` | object of JSON | Evaluated input values (§5). Omitted when empty. |
| `values` | object of JSON | Merged static `bindings.values` snapshot. |
| `data` | object of JSON | Merged static `bindings.data` snapshot. |
| `disabled` | boolean | Resolved effective flag (inherited OR own). |
| `readOnly` | boolean | Resolved effective flag (inherited OR own). |
| `a11y` | object | `labelKey`, `descriptionKey`, `role`, `headingLevel` (1–6). |
| `children` | array of nodes | Child nodes in document order (§4). |
| `actions` | object | Deferred action descriptors keyed by trigger name; **not executed** at render ([runtime-v1.md](runtime-v1.md)). |

### 2.2 `slot`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"slot"` | — |
| `key` | string | `slot:<name>` (§3). |
| `name` | identifier | Slot name from the `slot` outlet. |
| `children` | array of nodes | Resolved slot content: nearest enclosing node's `slots[name]` content (compiled) or the document-declared `fallback` (compiled), in source order. Omitted when empty. |

A `slot` outlet node cannot carry `repeat` (`UI_SLOT_REPEAT_FORBIDDEN`; rejected structurally by
`ui-json.schema.json`). `visible` on a slot outlet remains allowed ([language-v1.md](language-v1.md)
§4.2).

### 2.3 `repeat`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"repeat"` | — |
| `key` | string | Key of the node carrying `repeat` (§3). `repeat` is allowed only on `blockId`/`componentRef` nodes, never on a `slot` outlet ([language-v1.md](language-v1.md) §4.2). |
| `items` | array of repeat items | One entry per element, index order. Each is `{ key, index, node }`. |
| `empty` | array of nodes | Present only when `items` evaluated to an empty array and the document declares `repeat.empty`; compiled in the parent scope in source order. |

`items[k].key` is the canonical string key (§4.2 of [language-v1.md](language-v1.md));
`items[k].index` is the zero-based integer index; `items[k].node` is the compiled node for that
item: `element`, nested `repeat`, `hidden` or `error`. A `slot` node is **never** an item node:
`repeat` is forbidden on a `slot` outlet (`UI_SLOT_REPEAT_FORBIDDEN`; rejected structurally by the
schema, [language-v1.md](language-v1.md) §4.2), so the repeat-carrying node is always a
`blockId`/`componentRef` node and its item compilation can only be `element`, `repeat`, `hidden`
or `error`. An item whose `visible` resolves `false` emits a `hidden` node as `items[k].node` —
the item entry is **never omitted**, so `index` and key stay stable (the subtree of that item is
pruned).

### 2.4 `hidden`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"hidden"` | — |
| `key` | string | Key of the hidden node (§3). |
| `reason` | `"literal"` \| `"evaluated"` | `literal` when `visible` is the boolean literal `false`; `evaluated` when an expression resolved `false`. |

A `hidden` node renders nothing (absent from the accessibility tree), has no children and prunes
its subtree: `bindings`, `inputs`, `props`, `actions`, `children` and `slots` of the subtree are
not evaluated and do not appear in the plan.

### 2.5 `error`

| Field | Type | Rule |
|---|---|---|
| `kind` | `"error"` | — |
| `key` | string | Key of the failed node (§3). |
| `diagnostics` | array of diagnostics | Non-empty; the fatal diagnostics that aborted the node, discovery order. |

A node that fails expression evaluation, repeat evaluation/key validation, capability validation
or reference resolution emits an `error` node with its subtree pruned. Renderers render an
accessible diagnostic fallback (never silent null).

## 3. Key derivation (deterministic)

Keys are derived only from document structure — never from evaluated values, host data, locale or
time. Two compilers given the same document and profile MUST produce identical keys.

### 3.1 Head

`head(node)` is one of:

- `blockId` node: `blockId`, or `<blockId>@<version>` when `version` is present;
- `componentRef` node: `componentRef`;
- `slot` outlet node: `slot:<slotName>` (slot outlets carry no ordinal; they cannot carry
  `repeat`, see [language-v1.md](language-v1.md) §4.2).

### 3.2 Ordinal path

The compiler assigns each non-`slot` node an **ordinal path** and emits
`<head>:<ordinalPath>`. Slot outlets emit `slot:<name>` and carry no ordinal in their key, but
still define where their resolved children are placed.

- **Main frame.** A global integer counter `seq` starts at `0`. Each non-`slot` node compiled in
  the main frame takes the next `seq` (incremented by 1) as its ordinal path. A `slot` outlet
  does not consume `seq`; its resolved children are compiled in the main frame immediately at the
  outlet position (each consumes the next `seq` in order). If the document root is a `slot`
  outlet, the root key is `slot:<name>` and its resolved children consume `seq` starting at `0` —
  the same general rule, not an exception.
- **Repeat frames.** For a repeat node with ordinal path `R`:
  - item `i` (`i` ≥ 0) compiles with ordinal path `R + "." + i`;
  - the item node's descendants use the relative rule below;
  - `empty` node `j` (`j` ≥ 0) compiles with ordinal path `R + ".empty." + j`;
  - expanded repeat items/empty do **not** advance the main-frame `seq`.
- **Relative rule.** For a node inside a repeat frame (item, empty, or any descendant with ordinal
  path `P`), its child at zero-based position `c` gets ordinal path `P + "." + c`. A `slot`
  outlet at position `c` emits `slot:<name>` and its resolved children get ordinal path
  `P + "." + c + "." + j` for content index `j`.
- **Nested repeats.** A repeat inside a relative frame takes its ordinal path from the frame rule
  (e.g. `R.0.2`), then its own items use `R.0.2.<i>` and empty `R.0.2.empty.<j>`. A nested
  repeat in the main frame consumes `seq` like any main-frame node.

An ordinal path segment is a decimal non-negative integer (`0`, `1`, `2`, ...) with no leading
zeros. Ordinal paths are joined with `.` (e.g. `2.0`, `2.empty.0`, `2.0.1`).

### 3.3 Component / nested examples

A component node inside a repeat item at item ordinal `2.0` (child position `0`):

```json
{ "kind": "element", "key": "components@field/number:2.0.0", "componentRef": "components@field/number" }
```

A nested `slot` outlet inside that item at child position `1` (the slot outlet carries no ordinal;
its resolved child at content index `0` uses `P.c.j` = `2.0.1.0`):

```json
{ "kind": "slot", "key": "slot:detail", "name": "detail" }
{ "kind": "element", "key": "components@detail:2.0.1.0", "componentRef": "components@detail" }
```

A root `slot` outlet (no `seq` consumed by the outlet; first resolved child gets `seq = 0`):

```json
{ "kind": "slot", "key": "slot:main", "name": "main" }
{ "kind": "element", "key": "ui.heading:0", "blockId": "ui.heading" }
{ "kind": "element", "key": "components@field/text:1", "componentRef": "components@field/text" }
```

Slot key collision rule: if the same slot `name` is resolved by more than one outlet in one plan,
the first (in plan order) is `slot:<name>` and later ones append `#<occurrence>` starting at `2`
(`slot:header#2`, `slot:header#3`). Keys MUST be unique within one RenderPlan.

## 4. Ordering

- `element.children`: compiled children in document `children` order; each child appears exactly
  once (hidden/error children are kept as `hidden`/`error` nodes in place).
- `slot.children`: resolved content in source order (supplied `slots[name]` array or fallback).
- `repeat.items`: ascending `index` (`0..n-1`), regardless of key values; `repeat.empty` in source
  order.
- Node traversal/compilation order (also diagnostic discovery order): the node itself, then
  repeat (items in ascending index, then `empty` when used), visibility/flags/inputs, deferred
  `actions` (trigger names in ascending UTF-16 code-unit order), children in order, slot outlets
  resolved content in order.
- `element.actions` is a JSON object; its key order is not significant.
- `values`/`data` merged objects contain `parent` merged with `bindings.values`/`bindings.data`
  (node entries overwrite parent entries with the same key); key order is not significant.

## 5. `inputs` and `props` precedence

- `props` are static JSON copied from the document node unchanged; expressions in `props` are
  never evaluated.
- `inputs` are the evaluated values of the node's `inputs` entries (each entry is
  value-or-expression, [language-v1.md](language-v1.md) §2.1), evaluated in the node scope after
  visibility/flags. They form a namespace **separate** from `props`.
- If the same key exists in both `props` and `inputs`, both are preserved in the plan. For a
  component/block that declares an input with that name, `inputs[key]` is authoritative for the
  input binding; `props[key]` remains static configuration and MUST NOT override `inputs[key]`.
  Components that do not declare an input with that name read `props[key]`; extra `inputs` keys
  are ignored by renderers (host catalog validation may report an unknown input).
- `inputs` schema entries are evaluated JSON values (primitives, arrays, objects, null) — never
  unevaluated expression ASTs. `inputs` is omitted when the document node declares no `inputs`
  (or declares an empty object).

## 6. Diagnostics

- A diagnostic has the shape in [diagnostics-v1.md](diagnostics-v1.md) §1: `code`, `message`,
  `severity`, optional `source`, `path`, `nodePath`, `suggestions`.
- Plan-level `diagnostics` (the root object's `diagnostics` array) lists every diagnostic produced
  by validation/compilation in discovery order (§4), deduplicated by `(code, path, nodePath)`
  keeping the first occurrence. It is omitted when empty. Warnings never change the success of a
  compile/render.
- An `error` node's `diagnostics` holds the fatal diagnostic(s) for that node in discovery order
  (the same diagnostic objects that also appear in the plan-level `diagnostics` when present).
- Diagnostics MUST NOT contain secrets, tokens, PII, evaluated values or raw scope contents
  ([diagnostics-v1.md](diagnostics-v1.md) §8).
- Validation order is: structural schema (Layer 1) → semantic validation (Layer 2: naming,
  references, arity, capability, unknown operator) → evaluation/compilation (Layer 3). The first
  fatal diagnostic aborts the affected node; compilation continues for sibling nodes unless the
  whole document is rejected.

## 7. Conformance

The `render-plan` suite ([conformance-v1.md](conformance-v1.md) §3.2) compares an expected
`expect: { kind: "plan", plan: <RenderPlan> }` deeply against the compiler output. Keys, node
order, `hidden`/`error` placement and `diagnostics` order are part of the comparison. Examples:
[`../examples/positive/render-plan/`](../examples/positive/render-plan/).
