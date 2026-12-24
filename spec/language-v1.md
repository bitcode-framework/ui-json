# ui-json language v1

Normative language rules for a ui-json document. Expressions are specified in
[expressions-v1.md](expressions-v1.md), logic in [logic-v1.md](logic-v1.md), runtime contracts in
[runtime-v1.md](runtime-v1.md), profiles in [profiles-v1.md](profiles-v1.md) and diagnostics in
[diagnostics-v1.md](diagnostics-v1.md).

Machine-readable schema: [`../schema/v1/ui-json.schema.json`](../schema/v1/ui-json.schema.json).

## 1. Document

A ui-json document is a JSON object with **only** these fields (unknown fields are rejected by
the schema):

| Field | Required | Type | Rule |
|---|---|---|---|
| `name` | yes | string | Local identifier `^[a-z][a-zA-Z0-9_-]*$`. Not a module identity and not globally unique. |
| `description` | no | string | Human description, never shown to end users directly. |
| `inputs` | no | object | Typed input declarations. Keys are identifiers (`^[a-zA-Z_][a-zA-Z0-9_]*$`), at least one entry when present. |
| `slots` | no | object | Slot declarations. Keys are identifiers, at least one entry when present. |
| `uses` | no | object | Logic module imports ([logic-v1.md](logic-v1.md)). Keys are aliases, at least one entry when present. |
| `logic` | no | object | Inline logic: `{ computed?, handlers? }` with at least one entry when present. |
| `blocks` | yes | array | Non-empty array of block nodes. Order is render order. |

Forbidden at the document root and at every nested object unless listed: `$schema`,
`schema_version`, `specVersion`, `profile`. The target profile is supplied by the compiler/runner,
never embedded in the document.

Document identity is its file path. The same `name` MAY appear in many documents.

### 1.1 Input declarations

`inputs` maps an input name to:

| Field | Required | Rule |
|---|---|---|
| `type` | no | One of `any`, `string`, `number`, `boolean`, `null`, `object`, `array`. Default `any`. |
| `required` | no | boolean, default `false`. |
| `default` | no | Static JSON value; MUST NOT be an expression object. |
| `description` | no | string. |

Inputs are supplied by the host and exposed in the expression scope as `args.<inputName>` for the
document root. Input declarations are documentation + host validation contract; v1 does not
enforce static types beyond JSON values.

### 1.2 Slot declarations

`slots` maps a slot name to:

| Field | Required | Rule |
|---|---|---|
| `required` | no | boolean, default `false`. If true and the caller supplies no content, emit `UI_SLOT_MISSING`. |
| `description` | no | string. |
| `fallback` | no | Array of block nodes rendered when the caller supplies no slot content and `required` is not true. |

### 1.3 Inline logic

See [logic-v1.md](logic-v1.md) §4. Inline `logic` MAY contain `computed` and/or `handlers` maps;
both use the same export-name namespace (no shared names, no shadowing of `uses` aliases).

## 2. Block node

A block node is a JSON object. It MUST match **exactly one** of the three node variants:

| Variant | Required field | Meaning |
|---|---|---|
| Block | `blockId` | Reference to a catalog block (host/catalog-owned id, e.g. `page.form`). |
| Component | `componentRef` | Reference to a component document (path-like ref, e.g. `components@field/text`, `crm::components/customer-card`). |
| Slot outlet | `slot` | Identifier of a declared slot; renders the slot content supplied for this node, or the document's `fallback`. |

A node containing zero or more than one of `blockId`/`componentRef`/`slot` is invalid
(`UI_NODE_VARIANT_INVALID`).

Common node fields (schema rejects any other field):

| Field | Type | Rule |
|---|---|---|
| `version` | semver string | Allowed only on a `blockId` node (pin for catalog resolution). On `componentRef`/`slot` nodes it is invalid (`UI_NODE_VERSION_TARGET`). |
| `props` | object of JSON values | Static configuration/attributes. Never evaluated as expressions; values containing the expression AST shape are **not** expressions here. Text-bearing props are i18n keys (§7). |
| `inputs` | object of `valueOrExpr` | Values passed to the block/component. Each entry is either an expression AST (evaluated at render time in the current scope) or a static JSON literal. |
| `bindings` | object | Only `values`, `data`, `disabled`, `readOnly` (§3). |
| `visible` | boolean or expression | Visibility directive (§4.1), default `true`. |
| `repeat` | object | Repeat directive (§4.2). |
| `children` | array of block nodes | Default slot content / child nodes in render order. |
| `slots` | map slot name → array of block nodes | Slot content supplied to descendant `slot` outlets. Keys are identifiers. |
| `actions` | map trigger name → action | Event handlers, deferred until dispatch ([runtime-v1.md](runtime-v1.md)). Trigger names match `^[a-zA-Z_][a-zA-Z0-9_.-]*$`. |

### 2.1 Value-or-expression rule

Wherever the specification says **value-or-expression** (`inputs.*`, action `input`/`body`/
`payload`/`value`, effect values), a JSON value is interpreted as:

1. an **expression** if it is an object that matches the canonical expression AST shape
   (`kind` ∈ `literal`, `path`, `op`, `call`, `if` and the required fields of that kind);
2. otherwise a **JSON literal**.

This precedence is deterministic. Authors MUST NOT rely on an object that happens to match an
expression shape as a literal value.

### 2.2 Bindings

`bindings` accepts only:

| Key | Type | Rule |
|---|---|---|
| `values` | object of JSON values | Static initial/merged form values for the subtree; exposed as the `values` scope root. Never evaluated. |
| `data` | object of JSON values | Static data snapshot for the subtree; exposed as the `data` scope root. Never evaluated. |
| `disabled` | boolean or expression | Resolved flag; inherits downward (§4.1). |
| `readOnly` | boolean or expression | Resolved flag; inherits downward (§4.1). |

`bindings.visible` is **not** part of v1. A compatibility mapper translating legacy `UiSchema`
(`block-renderer` `BlockBindings.visible`) to a `BlockNode` maps it to the node-level `visible`
directive (WP-UJ-03). Documents containing `bindings.visible` are invalid.

## 3. Node evaluation order

For each node reached during compilation, in this exact order:

1. **Visibility.** Resolve `visible`. If resolved `false`, emit a `hidden` RenderPlan node
   (`reason: "literal"` for literal `false`, `"evaluated"` for an expression result `false`) and
   stop: `repeat`, `bindings.disabled`/`readOnly`, `inputs`, `props`, `actions`, `children` and
   `slots` of the subtree are **not** evaluated. Descendants never appear in the plan.
2. **Repeat.** If `repeat` is present, resolve it (§4.2) and compile each item with the item
   scope. Otherwise continue once.
3. **Inherited flags.** Evaluate `bindings.disabled` and `bindings.readOnly`. Effective value is
   `parentEffective OR ownResolved` (flags are sticky: once disabled/read-only, descendants stay
   disabled/read-only). Literal booleans bypass expression evaluation. A non-boolean expression
   result fails loudly (`EXPR_OP_TYPE`).
4. **Inputs and props.** Evaluate every `inputs` expression in the current scope; keep `props`
   static. Props and inputs are passed to the resolved block/component.
5. **Actions.** Bind descriptors as deferred handlers. Action expressions (`input`, `body`,
   `payload`, `id`, `value`, `error`) are **not** evaluated during render; they are evaluated at
   dispatch time in the dispatching node's scope plus `args.event` and `args.value`.
6. **Children and slots.** Compile `children` and each `slots` entry recursively with the same
   inherited flags. A `slot` outlet renders the matching entry of the nearest enclosing node's
   `slots` map, or the document's slot `fallback`, or nothing (empty) when optional.

Any expression error aborts compilation of the node and yields an `error` RenderPlan node carrying
the diagnostic (fail-loud; never silent empty output).

## 4. Directives

### 4.1 `visible`

- Boolean literal or expression. Default `true`.
- Visibility is **not** inherited as a value: a child is visible only when all ancestors are
  visible and its own `visible` resolves `true`. Hidden ancestors prune the subtree.
- Non-boolean expression result → `EXPR_OP_TYPE`.

### 4.2 `repeat`

```json
{ "items": <expression>, "as": "line", "index": "lineIndex", "key": <expression>, "empty": [ ...nodes ] }
```

| Field | Required | Rule |
|---|---|---|
| `items` | yes | Expression. MUST evaluate to an array. A non-array result is `UI_REPEAT_ITEMS_NOT_ARRAY`. |
| `as` | no | Identifier; binds the current item value to `args.<as>` in the item scope. |
| `index` | no | Identifier; binds the zero-based item index to `args.<index>` in the item scope. |
| `key` | no | Expression evaluated per item; result MUST be a string or number (else `UI_REPEAT_KEY_INVALID`). Keys MUST be unique within one repeat; duplicates are `UI_REPEAT_KEY_DUPLICATE`. When omitted, the index is the key. |
| `empty` | no | Array of block nodes compiled when `items` resolves to an empty array. `empty` is compiled in the **parent** scope (no item bindings). |

Item scope rules:

- The current item is always available as the `$self` sigil and the numerical index as `$index`
  (usable only as a bracket index, e.g. `$parent[$index].name` — see
  [expressions-v1.md](expressions-v1.md) §4).
- `as` and `index` add the same values under `args.<name>`; they MUST NOT collide with an
  existing `args` key, an input name, a scope root, or a reserved name (`LOGIC_NAME_SHADOWED` /
  `LOGIC_NAME_DUPLICATE`).
- Nested repeats: `$self` = innermost item, `$parent` = enclosing item, `$root` = document root
  scope.
- A repeat node compiles to RenderPlan `repeat` with one item entry per element
  (`{ key, index, node }`). Empty result compiles to `repeat` with `items: []` plus the compiled
  `empty` nodes.
- Maximum items produced by one repeat: **1000**; violation is `UI_LIMIT_EXCEEDED` (fail-loud,
  no truncation).

## 5. Components, fragments, layouts and slots

- A **component**, **fragment**, **partial** or **layout** is just a ui-json document (ADR-025
  D23). Folder conventions (`ui/components/...`, `logic/...`) are host module conventions, not
  language rules.
- A layout is a component that declares named slots (e.g. `sidebar`, `topbar`, `main`, `footer`).
- A caller supplies slot content via a node's `slots` map; a `slot` outlet with the same name
  renders it. A slot outlet without matching content renders the document-declared `fallback`
  when present, otherwise nothing (unless the declared slot is `required`, which is
  `UI_SLOT_MISSING` at validation time).
- Component references are path-like: `[<module>::][components@]<path>`. `components@` is an
  optional explicit keyword (folder implied); `module::` selects another module. No URLs, no
  `..`, no dynamic imports.
- Reference resolution is host/compile-time and fail-loud:
  - unresolved reference → `UI_COMPONENT_UNRESOLVED`;
  - reference to a document that fails structural validation → `UI_COMPONENT_INVALID`;
  - component not supported by the profile → `PROFILE_COMPONENT_UNSUPPORTED`.

## 6. `rawHtml` capability block

Raw HTML is a **capability block**, not a way to author UI (ADR-025 D10/D12):

- Reserved block id: `blockId: "rawHtml"`, with `props.html` (static string) or `inputs.html`
  (evaluated string) carrying the HTML fragment.
- The HTML MUST be sanitized by the renderer using a deny/allowlist: no `<script>`, no inline
  event handler attributes (`on*`), no `<style>` or `style` attributes unless the host explicitly
  allows a vetted subset, no `javascript:`/`data:` URLs except `data:image/*` when allowed by the
  host policy. Sanitization failure is `UI_RAWHTML_INVALID` and the node is not rendered.
- Profile capability `rawHtml` MUST be `true`. Otherwise compilation fails with
  `PROFILE_RAWHTML_UNSUPPORTED` — never silent omission.
- v1 profile matrix: `web` may opt in (`rawHtml: true`); `web-ssr` and `flutter` MUST set
  `rawHtml: false` (enforced by `profile.schema.json` and at runtime).
- Dynamic HTML (via `inputs.html`) MUST pass through the same sanitizer on every render.
- `rawHtml` is the only block id gated by the `rawHtml` capability; it MUST NOT also be listed in
  `capabilities.blocks`.

## 7. i18n minimum

- User-facing text MUST NOT be hardcoded in documents. Text-bearing props MUST be translation
  keys named with suffix `Key` (e.g. `labelKey`, `titleKey`, `placeholderKey`, `messageKey`,
  `textKey`), resolved by the host against its locale catalog (11 locales: `en`, `id`, `ar`,
  `de`, `es`, `fr`, `ja`, `ko`, `pt-BR`, `ru`, `zh-CN`; `en` fallback).
- Where a key is optional (e.g. `toast.messageKey`), a `fallbackMessage` MUST be provided.
- Missing translation: renderer uses the fallback text when present, else emits
  `UI_I18N_KEY_MISSING` (warning) and renders the key itself; never injects untranslated markup.
- The document carries keys only, never translations. Locale is host state; RTL/direction is
  derived by the host from locale and exposed to layout components, not encoded in the document.
- Interpolation parameters are host-defined; documents pass them as `inputs`/`props` JSON values.

## 8. Accessibility minimum

Every conforming renderer MUST:

1. Give every interactive node (any node with `actions` or a component/block declared interactive
   by the host catalog) an accessible name: `props.labelKey` or `a11y.labelKey` (from RenderPlan
   `a11y`), or an accessible child text. Missing accessible name is a profile/catalog validation
   error in the host (`UI_A11Y_LABEL_MISSING`), not silently rendered.
2. Preserve heading hierarchy: `props.headingLevel` (1–6) maps to the RenderPlan `a11y.headingLevel`
   and MUST NOT skip levels inside one document.
3. Expose error text via the component's error binding and associate it with the input; form
   errors use the host form engine contract.
4. Keep focus stable across repeat reconciliation using the stable `key`; focus MUST NOT be lost
   when a repeat item is added/removed unless its key disappeared.
5. Mark hidden nodes as absent from the accessibility tree (a `hidden` plan node renders nothing,
   not `aria-hidden` dummy content).
6. Provide `aria`-equivalent semantics through props (`a11y.role`, `labelKey`, `descriptionKey`);
   documents never contain raw ARIA HTML.

## 9. Theme, tokens and styling

Themes, design tokens, CSS variables and platform styling are renderer-owned. Documents MUST NOT
contain inline styles, `<style>`, `<script>`, or CSS text. `rawHtml` (§6) is the only sanitized
escape hatch and is web-only.

## 10. Limits (structural / runtime guards)

| Limit | Value | Violation code |
|---|---|---|
| Document JSON size | ≤ 1 MiB (1,048,576 bytes) | `UI_LIMIT_EXCEEDED` |
| Nesting depth of block nodes | ≤ 64 | `UI_LIMIT_EXCEEDED` |
| `children` entries per node | ≤ 1000 | `UI_LIMIT_EXCEEDED` |
| `repeat` items produced per repeat | ≤ 1000 | `UI_LIMIT_EXCEEDED` |
| Expression depth / steps | 64 / 10,000 | `EXPR_DEPTH_EXCEEDED` / `EXPR_STEP_BUDGET_EXCEEDED` |
| Logic statement depth / steps | 64 / 10,000 | `LOGIC_DEPTH_EXCEEDED` / `LOGIC_STEP_BUDGET_EXCEEDED` |

Exceeding a limit is always an error; implementations MUST NOT truncate silently.

## 11. Semantic validation rules (Layer 2, owned by this spec)

These rules cannot all be expressed in JSON Schema; implementations MUST enforce them and report
the listed code ([diagnostics-v1.md](diagnostics-v1.md)):

| Rule | Code |
|---|---|
| Node has zero or multiple of `blockId`/`componentRef`/`slot` | `UI_NODE_VARIANT_INVALID` |
| `version` on a non-`blockId` node | `UI_NODE_VERSION_TARGET` |
| `repeat.items` evaluates to non-array / key non-string-or-number / duplicate keys | `UI_REPEAT_ITEMS_NOT_ARRAY` / `UI_REPEAT_KEY_INVALID` / `UI_REPEAT_KEY_DUPLICATE` |
| Component reference unresolved or invalid | `UI_COMPONENT_UNRESOLVED` / `UI_COMPONENT_INVALID` |
| Slot required but missing | `UI_SLOT_MISSING` |
| Structural/runtime limit exceeded | `UI_LIMIT_EXCEEDED` |
| Invalid raw HTML or sanitizer rejection | `UI_RAWHTML_INVALID` |
| Missing accessible label | `UI_A11Y_LABEL_MISSING` |
| Missing translation key | `UI_I18N_KEY_MISSING` (warning) |
| Inline logic alias shadowing/collisions, reference/kind/arity errors | `LOGIC_*` ([logic-v1.md](logic-v1.md)) |
| Profile capability mismatches | `PROFILE_*` ([profiles-v1.md](profiles-v1.md)) |
