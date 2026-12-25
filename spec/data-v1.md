# ui-json data, meta, events and args contract v1

> Normative companion to `spec/language-v1.md` and `spec/runtime-v1.md`, covering Amendment 1
> A1 (`dataSources`), A2 (`meta` baseline), A3 (event payload and `emit` boundary), A4 (`args`
> reserved names and scope boundaries) and A6 (`ref`/handler/`callAction` input + return
> normalization). Conflicts with `ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) are
> resolved by the firm contract.

## 1. `dataSources`

`dataSources` is a document-level map from key (`^[a-z][a-zA-Z0-9]*$`) to a declaration:

| Field | Required | Contract |
|---|---|---|
| `source` | yes | static string naming a host DataSource (host allowlist; unresolved = `UI_DATASOURCE_UNKNOWN`). No `operation`/`model`/`url`/`kind` descriptor is allowed here; the host maps `source` to adapter/cache/permission logic |
| `params` | no | map name -> value-or-expression, evaluated in the document/route scope; a change in the evaluated result triggers a refetch (reactive) |
| `when` | no | boolean expression-typed (default `true`); `false` leaves the source idle (no fetch, `data.<key>` remains `null`) |
| `onSuccess` | no | non-empty effect array run after a successful load; `args.result` is the `ActionResult` with `data` holding the payload. This is the official way to seed an edit form |
| `onError` | no | non-empty effect array run after a failed load; `args.result` is `ActionResult { ok: false, errors?, errorList? }` |

An unknown `source` name is a host capability failure (`UI_DATASOURCE_UNKNOWN`). A key referenced
by `data.<key>`, `refreshDataSource.key` or `invalidateKey.key` must be declared; otherwise
`UI_DATASOURCE_UNKNOWN` (host runtime keys declared by a capability manifest are the only
exception).

### 1.1 Scope and status

- **`data.<key>` always exists for every declared key.** It is `null` until a load succeeds, then
  holds the raw payload. The legacy shape `data.<key>.<field>` continues to work and remains
  compatible with the frozen expression fixtures. A `$for` over `data.<key>` does not fail before
  data exists; the status field controls loading/empty UI.
- Reading an **undeclared** key in `data.<key>` is `EXPR_PATH_MISSING` (fail-loud for typos).
  A host may provide additional pre-filtered runtime keys, still subject to
  `permissions.allowedDataKeys`.
- Status lives at `meta.data.<key>` and has the shape
  `{ "status": "idle" | "loading" | "success" | "error", "error": <ErrorEntry | null | any> }`.
- An enabled source auto-loads when the document or route instance starts, after default `state`
  and `args` are available. `when` is re-evaluated reactively; transitioning to `true` starts a
  load, `false` cancels/stops and leaves data as-is (initial `null`).
- `refreshDataSource { key }` manually refetches a declared key with its latest `params`.
  `invalidateKey { key }` drops a derived/cached key without fetching. Both keys are validated at
  compile time (`UI_DATASOURCE_UNKNOWN`).
- Permission: reading `data.<key>` is gated by `permissions.allowedDataKeys`. `source` and
  parameters never contain secrets.
- Requests are async and cancellable; unmounting the node/document cancels in-flight loads and
  suppresses stale `onSuccess`/`onError` effects.

### 1.2 SSR and preload

`CompiledDocument` carries `requirements.dataSources[]` entries of the shape
`{ key, source, params: <deferred AST> | <literal> }`. `web-ssr` preloads these requirements before
rendering and writes the resulting values and `meta.data.<key>` statuses into the hydration
snapshot. The client runtime uses the same requirement list.

### 1.3 Example: edit form seeding

```json
{
  "name": "order-edit",
  "inputs": { "orderId": { "type": "string", "required": true, "bindable": true } },
  "state": { "customer": "", "total": 0 },
  "dataSources": {
    "order": {
      "source": "sales.order.get",
      "params": { "id": { "$expr": "args.orderId" } },
      "when": "args.orderId != null",
      "onSuccess": [
        { "type": "setValue", "path": "values.customer", "value": { "$expr": "args.result.data.customer" } },
        { "type": "setValue", "path": "values.total", "value": { "$expr": "args.result.data.total" } }
      ],
      "onError": [
        { "type": "toast", "level": "error", "messageKey": "orders.load.failed", "fallbackMessage": "Failed to load" }
      ]
    }
  },
  "root": {
    "type": "ui/form",
    "props": { "titleKey": "orders.edit.title" },
    "children": [
      { "type": "ui/input-text", "props": { "name": "customer", "value": { "$bind": "values.customer" }, "labelKey": "orders.customer" } },
      { "type": "ui/button", "props": { "textKey": "common.refresh" }, "events": { "press": { "type": "local", "effects": [ { "type": "refreshDataSource", "key": "order" } ] } } }
    ]
  }
}
```

## 2. `meta` baseline (A2)

`meta` is host/runtime-owned state that always exists with this minimum shape on every host and
profile:

| Key | Type | Default / meaning |
|---|---|---|
| `meta.mode` | `"create" \| "edit" \| "view"` | default `"edit"`; host/form/route may set it (detail pages use `"view"`) |
| `meta.locale` | BCP-47 string | always present (for example `"id"`), aligned with the i18n catalog |
| `meta.dir` | `"ltr" \| "rtl"` | always present |
| `meta.errors` | map `<values-path> -> ErrorEntry` | starts `{}`; `ErrorEntry = { messageKey? \| message? (exactly one), params?, code? }` |
| `meta.touched` | map `<values-path> -> boolean` | starts `{}` |
| `meta.pending` | map `<nodeId> -> boolean` | starts `{}`; `true` while an action dispatched by the node with that `id` is in flight |
| `meta.data` | map `<dataSources key> -> { status, error }` | §1.1 |

`ErrorEntry` allowed shapes are `{ messageKey, params?, code? }` or `{ message, params?, code? }`
(exactly one of `messageKey`/`message`). `messageKey` is resolved through the host i18n catalog
(missing key -> `UI_I18N_KEY_MISSING` warning); `message` is data-driven text.

Rules:

- These keys are reserved and host-owned. Documents read them; documents MUST NOT write them with
  `setMeta` (`UI_META_RESERVED_WRITE`). `meta.errors` is written only through `setError` and
  auto-mapping; `meta.touched` by the form runtime; `meta.pending` by the action runtime;
  `meta.data` by the DataSource runtime.
- Other keys under `meta` (free namespace `meta.<name>`) may be written by documents through
  `setMeta`. Hosts may add their own keys; documents must not assume non-reserved keys exist.
- `meta.errors` keys are values-relative paths (`customer`, `lines[0].qty`). Baseline `ui/*` field
  components read `meta.errors.<name>` implicitly or through an `error`/`errorKey` prop.
- Auto-mapping: for `operation`, `model` and `url` actions, the runtime maps
  `ActionResult.errors` (path -> message) and `errorList[].field` into `meta.errors.<field>`
  (values-relative) before `onError` runs. Documents do not need `onError` for ordinary server
  field errors.
- `setError { path, error }`: `path` is values-relative and writes `meta.errors.<path>`. `error`
  is an `ErrorEntry`, a string, or `null`:
  - a string is shorthand for `{ "messageKey": "<string>" }` (resolved by the host catalog;
    a missing key yields `UI_I18N_KEY_MISSING`);
  - `null` (or `{ "value": null }`) removes the entry;
  - a full `ErrorEntry` is supplied as a value-or-expression.
- An unmounted `$if` branch is not validated and produces no error. Errors for fields no longer
  rendered remain in `meta.errors` until cleared or reset.
- `meta.touched` and `meta.errors` start empty for every instance and are never seeded via
  `state` (this prevents SSR/hydration drift).
- `meta.pending.<nodeId>` is set to `true` while any action dispatched by that node is in flight
  and reset to `false` when it settles (success or failure). Nodes without an `id` have no
  pending entry.

## 3. Events and payload (A3)

### 3.1 Trigger and declaration

`events` is a static map on a node: trigger -> `ActionItem | ActionItem[]` (non-empty array,
maximum 64 items). Trigger keys match `^[a-zA-Z_][a-zA-Z0-9_.-]*$` and are canonical lowercase
names without an `on` prefix (`press`, `change`, `submit`, `open`, `select`, …). Renderers map
them to platform events (`click`, `onPressed`, `onPress`).

Every trigger in a node's `events` MUST be declared by the target component manifest (`events`
for native, `events` for composite; baseline declarations in `spec/components-v1.md`). An
undeclared trigger is `UI_EVENT_UNKNOWN` with suggestions. Events cannot be added, removed or
overridden at runtime; dynamic behavior uses conditional actions over data, or composite `emit`
to the caller's `events.<event>`.

### 3.2 Manifest payload contract

In a manifest:

```json
"events": {
  "change": { "payload": { "value": "string", "name": "string" } },
  "open": { "payload": { "id": "string" } },
  "press": {}
}
```

Each `events.<trigger>` optionally declares `payload`, a map field -> payload type. Payload types
come from the same closed set as input types: `any | string | number | boolean | null | object |
array`; a nested object may be a map of field -> payload type. Any other type string is
`UI_MANIFEST_INVALID`. An omitted payload means `{}`.

### 3.3 Runtime arguments

- `args.event` is always an object matching the declared payload of the triggering component's
  manifest. Baseline input components emit at least `value` plus `name?`; button `press` emits `{}`
  (or a declared payload); form `submit` emits the form values payload per
  `spec/components-v1.md`.
- `args.value` is an alias of `args.event.value` **only when the payload declares a `value`
  field**. Otherwise `args.value` is absent from the scope and reading it is `EXPR_PATH_MISSING`
  (fail-loud).
- Payload fields are read explicitly (`args.event.name`, `args.event.value`); there is no implicit
  `args.val` or `args.error`.
- A literal/static `emit` payload is validated against the manifest payload when it can be
  statically compared (`UI_EVENT_PAYLOAD_INVALID` for shape/type mismatch). Dynamic payloads are
  validated at runtime by the host adapter as needed.

### 3.4 `emit` boundary

- **Root/page document:** `emit` goes to the host `EventSink`; `event` may be a host/domain name
  such as `sales.refresh`. The host may listen outside the document.
- **Inside a composite:** `emit.event` MUST be a key declared in the composite manifest `events`
  (`UI_EVENT_UNDECLARED`). At compile time it is rewritten into a dispatch of `events.<event>` on
  the **caller node** of that instance, with `args.event = payload` (and `args.value` when the
  payload declares a `value` field). If the caller does not bind `events.<event>`, the dispatch is
  a no-op, not an error. A composite `emit` never leaks directly to the host.
- `emit` payload is a value-or-expression object; `payload` omitted means `{}`.

Example composite boundary:

```json
{
  "name": "order-card",
  "inputs": { "order": { "type": "object", "required": true } },
  "root": {
    "type": "ui/card",
    "children": [
      { "type": "ui/text", "props": { "text": { "$expr": "args.order.customer" } } },
      {
        "type": "ui/button",
        "props": { "textKey": "common.open" },
        "events": {
          "press": {
            "type": "local",
            "effects": [ { "type": "emit", "event": "open", "payload": { "id": { "$expr": "args.order.id" } } } ]
          }
        }
      }
    ]
  }
}
```

Caller side:

```json
{
  "type": "sales/order-card",
  "props": { "order": { "$expr": "$self" } },
  "events": { "open": { "type": "operation", "name": "sales.openOrder" } }
}
```

## 4. `args` reserved names and scope (A4)

`event`, `value`, `result` and `route` are reserved names. They are forbidden as names of
`inputs`, logic `params`, `let` bindings, `callAction.result`, and `$for` `as`/`index`
(`LOGIC_NAME_SHADOWED` for logic/input declarations, `UI_FOR_NAME_SHADOWED` for `$for`).

Scope additions by context:

| Context | `args` contents |
|---|---|
| render | `args.<inputs>` |
| `$for` | `args.<as>`, `args.<index>` (plus outer args) |
| event dispatch | `args.event`, `args.value` when declared |
| effect / handler | `args.result`, `args.<params>`, `args.<let>` |
| route evaluation | `args.route` (`{ params, query, path, name }`) |

`$self` is identical to `args.<as>` and `$index` identical to `args.<index>` inside `$for`;
they are two aliases of one value. Inside a composite, `$parent`/`$root` do not cross the
composite boundary. Loop instance identity is `<id>#<itemKey>` where the node has an `id`.

`services.*` is a read-only value snapshot, never a host method object. There are no component
instances, raw method bags, element handles or DOM selectors in documents. Typed component
commands are invoked exclusively through the `command` action (`target` logical node `id` +
static `command` name declared in the target manifest, `input` per A6, optional `itemKey` inside
`$for`). Imperative host capabilities use the `handler` action; platform adapters own refs /
`GlobalKey`s internally. `command` is never available in `callAction` or expressions.

## 5. `ref`, handler and `callAction` input and return (A6)

- `ref` action calls a Layer H handler: inline export name or `<alias>.<export>`. Calling a pure
  computed export is `LOGIC_REF_KIND_MISMATCH`; an unresolved ref is `LOGIC_REF_UNRESOLVED`.
- Input convention for `ref` actions and handlers with `params`:
  - arity 1: `input` is the single argument value;
  - arity greater than 1: `input` MUST be an object whose keys are **exactly** the declared
    `params` names (missing/extra key = `LOGIC_ARITY_MISMATCH` or `LOGIC_REF_UNRESOLVED`);
  - arity 0: `input` is forbidden.
- `operation.input` is the request payload object. `callAction.input` follows the convention of
  its target descriptor.
- `callAction` inside logic is allowed only for `operation`, `ref` and `local`
  (`LOGIC_CALLACTION_ACTION_INVALID` otherwise; no `model`/`url`/`handler`/`command`).
- An inline/ref handler returning a value produces
  `ActionResult { ok: true, data: <return> }`; falling off the end returns `null` (`data: null`).
  Expression errors propagate as `EXPR_*` errors, never as `ok: false`. `callAction.result` binds
  that `ActionResult` to `args.<result>` before subsequent steps run.
- Inputs to handlers are data-only. Logic cannot invoke component methods or mutate host objects;
  changes flow back through effects (`setValue`, `setMeta`, `setError`, `resetForm`,
  `refreshDataSource`, `invalidateKey`, `toast`, `navigate`, `emit`) or expression results.

## 6. Typed component commands (Amendment 2)

A component manifest (native or composite) may declare `commands`: a static map from command name
(`^[a-zA-Z_][a-zA-Z0-9_]*$`) to a typed signature. Native commands declare `params?` (map name ->
payload type from the closed type set) and `result?` (payload type), implemented by the profile
adapter referenced by `implementation`. Composite commands declare `params?`, `result?` and a
required `forward: { target, command }` pointing at a child node `id` and a child command; the
composite forwards the input using the A6 convention and returns the child result.

The `command` action is the only way a document invokes a command:

| Field | Required | Contract |
|---|---|---|
| `type` | yes | `"command"` |
| `target` | yes | static string literal equal to a ComponentNode `id` in the same document (`UI_COMMAND_TARGET_UNKNOWN`); never an expression |
| `command` | yes | static string literal naming a command declared by the target component's manifest (`UI_COMMAND_UNKNOWN` + suggestions) |
| `input` | no | follows A6 by declared `params` arity: arity 0 forbidden; arity 1 = single value; arity > 1 = object with keys exactly the param names (`UI_COMMAND_INPUT_INVALID` for arity/key mismatch) |
| `itemKey` | no | value-or-expression; required when the target node lives inside a `$for` subtree outside the action's own item scope; selects instance `<id>#<itemKey>`; unnecessary when the action itself is inside the same `$for` item scope (resolves to the current item) |
| `onSuccess` / `onError` | no | non-empty effect arrays run after the command settles |

Rules:

- `command` is valid only in `events`, action lists (`then`/`elif[].then`/`else`) and effect
  callbacks (`onSuccess`/`onError`). It is forbidden in logic `callAction`
  (`LOGIC_CALLACTION_ACTION_INVALID`) and in every expression / Layer P position.
- Result normalization: `ActionResult { ok: true, data: <result | null> }`.
- Execution is async and cancellable; the runtime sets `meta.pending.<target>` while in flight.
  A component adapter maps commands to internal platform methods (`ref`, controller,
  `GlobalKey`); no handle or method object is ever exposed to documents or logic.
- Static validation codes: `UI_COMMAND_UNKNOWN`, `UI_COMMAND_TARGET_UNKNOWN`,
  `UI_COMMAND_INPUT_INVALID`, `UI_COMMAND_FORWARD_INVALID`.
- `web-ssr`: command actions compile to inert deferred descriptors and are never executed.
  Profiles whose capability manifest omits `command` from `capabilities.actions` fail loud with
  `PROFILE_COMMAND_UNSUPPORTED`.
