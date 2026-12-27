# ui-json data, meta, events, args, forms and validation contract v1

> Normative companion to `spec/language-v1.md` and `spec/runtime-v1.md`, covering Amendment 1
> A1 (`dataSources`), A2 (`meta` baseline), A3 (event payload and `emit` boundary), A4 (`args`
> reserved names and scope boundaries), A6 (`ref`/handler/`callAction` input + return
> normalization), plus v1 completeness contracts for race-safe dataSources, `meta.pending`/`dirty`,
> composite input initialization, form lifecycle and declarative client validation. Conflicts with
> `ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) are resolved by the firm
> contract.

## 1. `dataSources`

`dataSources` is a document-level map from key (`^[a-z][a-zA-Z0-9]*$`) to a declaration:

| Field | Required | Contract |
|---|---|---|
| `source` | yes | static string naming a host DataSource (host allowlist; unresolved = `UI_DATASOURCE_UNKNOWN`). No `operation`/`model`/`url`/`kind` descriptor is allowed here; the host maps `source` to adapter/cache/permission logic |
| `params` | no | map name -> value-or-expression, evaluated in the document/route scope; a change in the evaluated result triggers a refetch (reactive) |
| `when` | no | boolean expression-typed (default `true`); `false` leaves the source idle (no fetch, `data.<key>` remains `null`) |
| `onStart` | no | non-empty effect array run synchronously when a load attempt starts (after status becomes `loading`), before the host request; `args.result` is not bound, `args.<params>` scope is not added; SSR inert (effects never run during SSR) |
| `onSuccess` | no | non-empty effect array run after a successful load; `args.result` is the `ActionResult` with `data` holding the payload. This is the official way to seed an edit form |
| `onError` | no | non-empty effect array run after a failed load; `args.result` is `ActionResult { ok: false, errors?, errorList? }` |
| `onSettled` | no | non-empty effect array run after the load settles (success or failure), after `onSuccess`/`onError`; `args.result` is the same `ActionResult`; not run when the attempt is cancelled/superseded or skipped by unmount (SSR inert) |

An unknown `source` name is a host capability failure (`UI_DATASOURCE_UNKNOWN`). A key referenced
by `data.<key>`, `refreshDataSource.key` or `invalidateKey.key` must be declared; otherwise
`UI_DATASOURCE_UNKNOWN` (host runtime keys declared by a capability manifest are the only
exception). Manifest `dataSources` descriptors (`spec/components-v1.md` §3.6) may attach a `kind`
expectation to a key; the document declaration itself remains source-only (no `kind` field).

### 1.1 Scope, status and lifecycle

- **`data.<key>` always exists for every declared key.** It is `null` until a load succeeds, then
  holds the raw payload. The legacy shape `data.<key>.<field>` continues to work and remains
  compatible with the frozen expression fixtures. A `$for` over `data.<key>` does not fail before
  data exists; the status field controls loading/empty UI.
- Reading an **undeclared** key in `data.<key>` is `EXPR_PATH_MISSING` (fail-loud for typos).
  A host may provide additional pre-filtered runtime keys, still subject to
  `permissions.allowedDataKeys`.
- Status lives at `meta.data.<key>` and has the shape
  `{ "status": "idle" | "loading" | "success" | "error", "error": <ErrorEntry | null | any>, "requestId": <number | null>, "stale"?: boolean }`.
  The four status transitions are deterministic:
  - `idle` -> `loading` when a load attempt starts (initial enabled source, params change,
    refresh, or `when` becoming `true` from false);
  - `loading` -> `success` when the latest request resolves with a valid payload;
  - `loading` -> `error` when the latest request fails (host error, permission error, kind
    mismatch, abort other than supersede);
  - any -> `idle` when `when` is `false` (in-flight request cancelled, `data.<key>` stays as-is,
    status error cleared to `null`); `load` outcome from a cancelled request is discarded.
- **Request generation, abort, stale discard and dedup (normative):**
  - Every key has a monotonically increasing `requestId` per document/route instance. Starting a
    new attempt for a key increments `requestId`; the host request receives an `AbortSignal`;
    when `params`/`when` change, refresh is called, or an earlier in-flight request exists, the
    prior request is aborted/superseded and its eventual result (success or error) is discarded
    without status change or `onSuccess`/`onError`/`onSettled` execution.
  - Concurrent triggers producing the same evaluated `params` (deep equality) while a request with
    the same source+params is in flight are **deduplicated** to one host request; each trigger
    shares the same outcome; if a trigger supersedes with different params, a new request starts.
  - Manual `refreshDataSource { key }` always starts a new request (supersedes any in-flight
    request even with identical params) and never reads stale data as success.
  - `params` are evaluated before each attempt; rapid changes produce at most one active request
    per key (latest params win), each new attempt increments generation.
  - `when: false` cancels the in-flight request and transitions to `idle` (`data.<key>` unchanged,
    `error: null`); re-enabling evaluates params fresh and loads.
  - Unmount of the document/route instance (including `$if` false of the containing branch or
    navigation without keep-alive) aborts in-flight requests and suppresses callbacks/effects;
    keep-alive deactivation follows `spec/runtime-v1.md` §8.
  - Errors do not auto-retry; retry is explicit via `refreshDataSource { key }` or a params/when
    change. No exponential backoff or hidden retry loop exists.
  - Result validation: declared manifest `kind` (when present) is checked against the resolved
    payload; mismatch is `DATA_SOURCE_KIND_INVALID`, sets status `error` with error code
    `DATA_SOURCE_KIND_INVALID`, and runs `onError` (payload discarded).
- An enabled source auto-loads when the document or route instance starts, after default `state`
  and `args` are available (§7 initialization order). `when` is re-evaluated reactively;
  transitioning to `true` starts a load, `false` cancels/stops and leaves data as-is (initial
  `null`).
- `refreshDataSource { key }` manually refetches a declared key with its latest `params`.
  `invalidateKey { key }` drops a derived/cached key without fetching. Both keys are validated at
  compile time (`UI_DATASOURCE_UNKNOWN`).
- Permission: reading `data.<key>` is gated by `permissions.allowedDataKeys`. Every fetch also
  requires the host permission check for its `source` (profile permission facts; denial yields
  status `error` with `EXPR_PATH_UNAUTHORIZED`-class host error, no payload). `source` and
  parameters never contain secrets.
- Requests are async and cancellable; unmounting the node/document cancels in-flight loads and
  suppresses stale `onSuccess`/`onError`/`onSettled` effects.
- `onStart`/`onSettled` hook ordering for each non-cancelled attempt: status `loading` ->
  `onStart` -> host request -> (success: data/status update then `onSuccess`; failure: error/status
  update then `onError`) -> `onSettled`. Effects in each array run in order; an error thrown by an
  effect is a fail-loud runtime error (`EFFECT_ERROR` family, `spec/runtime-v1.md` §7) and stops
  that callback array. Hooks are inert during SSR (`web-ssr` preload never runs effects).

### 1.2 SSR and preload parity

`CompiledDocument` carries `requirements.dataSources[]` entries of the shape
`{ key, source, params: <deferred AST> | <literal>, when?, onStart?, onSuccess?, onError?, onSettled? }`.
`web-ssr` preloads enabled requirements before rendering (after state/inputs are ready) and writes
the resulting values and `meta.data.<key>` statuses into the hydration snapshot. The client runtime
uses the same requirement list. On hydration:
- initial preloaded values/statuses are seeded from the snapshot (no refetch for route
  `preload: "ssr"`, refetch for `"both"` per `spec/router-v1.md` §5.2; document dataSources with
  snapshot entries are not refetched on hydration unless a route requirement mandates refetch);
- `onSuccess`/`onError`/`onSettled` effects do **not** re-run for snapshot-seeded data at hydration
  (SSR already rendered the seeded UI; effects are client-only unless the snapshot marks a
  refetch); `meta.data` statuses must match SSR/client for identical params/snapshot;
- `$expr`/props that depend on `data.<key>` render identically from snapshot; a mismatch is a
  hydration error (`spec/runtime-v1.md` §9).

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
      "onStart": [ { "type": "setMeta", "path": "loading.order", "value": true } ],
      "onSuccess": [
        { "type": "setValue", "path": "values.customer", "value": { "$expr": "args.result.data.customer" } },
        { "type": "setValue", "path": "values.total", "value": { "$expr": "args.result.data.total" } }
      ],
      "onSettled": [ { "type": "setMeta", "path": "loading.order", "value": false } ],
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

## 2. `meta` baseline (A2, extended for forms/pending)

`meta` is host/runtime-owned state that always exists with this minimum shape on every host and
profile:

| Key | Type | Default / meaning |
|---|---|---|
| `meta.mode` | `"create" \| "edit" \| "view"` | default `"edit"`; host/form/route may set it (detail pages use `"view"`) |
| `meta.locale` | BCP-47 string | always present (for example `"id"`), aligned with the i18n catalog |
| `meta.dir` | `"ltr" \| "rtl"` | always present |
| `meta.errors` | map `<values-path> -> ErrorEntry` | starts `{}`; `ErrorEntry = { messageKey? \| message? (exactly one), params?, code? }` |
| `meta.touched` | map `<values-path> -> boolean` | starts `{}` |
| `meta.dirty` | map `<values-path> -> boolean` | starts `{}`; `true` when the current value at that values path differs from its initial/frozen value (deep equality) |
| `meta.pending` | map `<pendingKey> -> boolean` | starts `{}`; `true` while an action/command dispatched by the node with that `id` (or its stable structural key when it has no `id`) is in flight |
| `meta.data` | map `<dataSources key> -> { status, error, requestId, stale? }` | §1.1 |

`ErrorEntry` allowed shapes are `{ messageKey, params?, code? }` or `{ message, params?, code? }`
(exactly one of `messageKey`/`message`). `messageKey` is resolved through the host i18n catalog
(missing key -> `UI_I18N_KEY_MISSING` warning); `message` is data-driven text.

Rules:

- These keys are reserved and host-owned. Documents read them; documents MUST NOT write them with
  `setMeta` (`UI_META_RESERVED_WRITE`). `meta.errors` is written only through `setError`,
  validation and auto-mapping; `meta.touched`/`meta.dirty` by the form runtime; `meta.pending` by
  the action/command/dataSource runtime; `meta.data` by the DataSource runtime.
- Other keys under `meta` (free namespace `meta.<name>`) may be written by documents through
  `setMeta`. Hosts may add their own keys; documents must not assume non-reserved keys exist.
- `meta.errors`, `meta.touched` and `meta.dirty` keys are **values-relative paths**: dot/bracket
  paths rooted at the form/values scope (`customer`, `lines[0].qty`, `billing.address.zip`). A
  path is a sequence of identifiers and non-negative integer bracket indices; composite instance
  segments may include `-` and a `#<itemKey>` suffix (`acme-wrapper-0#a.qty`, §7.3). Malformed
  paths are `FORM_PATH_INVALID`. Baseline `ui/*` field components read `meta.errors.<name>`
  implicitly or through an `error`/`errorKey` prop; nested `$for`/composite instances use their
  full values path.
- Auto-mapping: for `operation`, `model` and `url` actions, the runtime maps
  `ActionResult.errors` (path -> message) and `errorList[].field` into `meta.errors.<field>`
  (values-relative) before `onError` runs. Documents do not need `onError` for ordinary server
  field errors. Server-mapped errors use `code: "SERVER"` when the action result provides no code
  and overwrite any local error at the same path; they are cleared by `setError { path, error:
  null }`, `resetForm`, or a subsequent successful validation of that path.
- `meta.errors`, `meta.touched` and `meta.dirty` mirror the current form runtime state: entries
  contributed by a form are updated and removed when that form's state changes (a successful
  validation removes the path from `meta.errors`), while entries owned by other forms or written
  directly by the host/`setError` are preserved.
- `setError { path, error }`: `path` is values-relative and writes `meta.errors.<path>`. `error`
  is an `ErrorEntry`, a string, or `null`:
  - a string is shorthand for `{ "messageKey": "<string>" }` (resolved by the host catalog;
    a missing key yields `UI_I18N_KEY_MISSING`);
  - `null` (or `{ "value": null }`) removes the entry;
  - a full `ErrorEntry` is supplied as a value-or-expression.
- An unmounted `$if` branch is not validated and produces no error. Errors for fields no longer
  rendered remain in `meta.errors` until cleared or reset; values/touched/dirty of an unmounted
  `$if` subtree are retained until `resetForm` or explicit clearing (§7.4).
- `meta.touched` and `meta.errors` start empty for every instance and are never seeded via
  `state` (this prevents SSR/hydration drift). `meta.dirty` starts empty (all values equal their
  frozen initial values) and is never seeded via `state`.
- **`meta.pending` key:** for a node with a non-empty `id`, the pending key is the node `id`; for a
  node without `id`, the runtime derives a deterministic stable structural key from the compiled
  node identity (document order path + node type + nearest enclosing `id`/itemKey), never a random
  or runtime-generated value. A node with multiple concurrent actions/commands has one boolean
  entry `true` until all of its in-flight operations settle. `meta.pending` is set before the
  action starts and cleared after `onSuccess`/`onError`/`onSettled` hooks finish; cancellation on
  unmount/navigation clears the entry without running callbacks. DataSource pending is represented
  by `meta.data.<key>.status === "loading"` (not `meta.pending`).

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
to the caller's `events.<event>`. The `ui/form` baseline additionally declares the `invalid`
event (`{ errors: { <path>: { messageKey? | message?, params?, code? } } }`) emitted when submit
validation fails (§7.3).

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
(`LOGIC_NAME_SHADOWED` for logic/input declarations, `UI_FOR_NAME_SHADOWED` for `$for`). Slot
argument names follow the same identifier grammar and forbid the same reserved names plus
dangerous names (`__proto__`, `prototype`, `constructor`).

Scope additions by context:

| Context | `args` contents |
|---|---|
| render | `args.<inputs>` |
| `$for` | `args.<as>`, `args.<index>` (plus outer args); `$for where` adds nothing new |
| event dispatch | `args.event`, `args.value` when declared |
| slot content | slot `accept` args via `args.<argName>` (lexical shadowing of the caller `args` root, `spec/components-v1.md` §5.3) |
| effect / handler | `args.result`, `args.<params>`, `args.<let>`, logic loop item/index bindings |
| hook (`onStart`/`onSettled`) | `onStart`: same as caller scope (no result); `onSettled`: `args.result` + caller scope |
| guard (`sync`/async guard object) | `args.route`; async guard resolver gets `args.guard.input` |
| validation rule | `args.value`, `args.values`, `args.name` (field values path) |
| route evaluation | `args.route` (`{ params, query, path, name, meta }`) |
| dataSource params/effects | `args.<params>`, `args.result` in callbacks |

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
  `refreshDataSource`, `invalidateKey`, `toast`, `navigate`, `emit`, `focus`, `scrollTo`,
  `measure`) or expression results.
- `onStart`/`onSettled` hooks declared on a `callAction` descriptor follow the same ordering and
  cancellation rules as document actions (`spec/runtime-v1.md` §2.3); `callAction` inside logic
  executes synchronously with respect to handler steps (it awaits the target result before the
  next step runs, bounded by the host timeout rules). SSR never executes `callAction` (handlers
  are inert).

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
| `onStart` / `onSuccess` / `onError` / `onSettled` | no | non-empty effect arrays run around the command lifecycle (`spec/runtime-v1.md` §2.3) |

Rules:

- `command` is valid only in `events`, action lists (`then`/`elif[].then`/`else`) and effect
  callbacks (`onSuccess`/`onError`/`onStart`/`onSettled`). It is forbidden in logic `callAction`
  (`LOGIC_CALLACTION_ACTION_INVALID`) and in every expression / Layer P position.
- Result normalization: `ActionResult { ok: true, data: <result | null> }`.
- Concurrency/cancellation: multiple commands can be in flight; each dispatches independently and
  their callbacks run in settlement order (`onSuccess`/`onError` then `onSettled`). The runtime
  sets `meta.pending.<key>` (target node `id`, else stable structural key) `true` while in flight;
  unmount of the target node or navigation cancels pending commands, suppresses callbacks, and
  clears pending entries. A command timeout is `ACTION_TIMEOUT`; cancellation is `ACTION_CANCELLED`
  (no callbacks). For action list semantics see `spec/runtime-v1.md` §2.
- Execution is async and cancellable. A component adapter maps commands to internal platform
  methods (`ref`, controller, `GlobalKey`); no handle or method object is ever exposed to documents
  or logic.
- Static validation codes: `UI_COMMAND_UNKNOWN`, `UI_COMMAND_TARGET_UNKNOWN`,
  `UI_COMMAND_INPUT_INVALID`, `UI_COMMAND_FORWARD_INVALID`.
- `web-ssr`: command actions compile to inert deferred descriptors and are never executed.
  Profiles whose capability manifest omits `command` from `capabilities.actions` fail loud with
  `PROFILE_COMMAND_UNSUPPORTED` (`email` rejects commands; `print` compiles commands inert,
  `spec/profiles-v1.md`).

## 7. Composite inputs, initialization and form lifecycle

### 7.1 Composite inputs

- `inputs.<name>` declaration: `{ "type"?: <closed type set>, "required"?: boolean, "bindable"?: boolean, "default"?: <JSON value>, "description"?: string }`.
  A `default` must match the declared `type` (`UI_MANIFEST_INVALID` for invalid declaration);
  `type` omitted means `any` (no type check).
- Call-site props are evaluated in the caller scope. Missing prop:
  - if `default` exists -> the default JSON value is used (deep-copied per instance);
  - else if `required: true` -> `UI_INPUT_REQUIRED_MISSING` (compile time for statically missing
    literal, runtime for dynamic/conditional callers);
  - else -> resolved value is `null` (the input still exists in `args.<name>`).
- Explicit caller `null` is a supplied value: if `type` is not `any` and not `null`, it is
  `UI_PROP_TYPE_INVALID` (compile time literal) / `UI_INPUT_TYPE_MISMATCH` (runtime dynamic).
  `required` with explicit `null` fails `UI_INPUT_REQUIRED_MISSING`.
- Literal caller values are validated against the declared `type` at compile time
  (`UI_PROP_TYPE_INVALID`); dynamic expression results are validated at runtime on each evaluation
  (`UI_INPUT_TYPE_MISMATCH`). `bindable: true` inputs accept `{ "$bind": "<caller writable path>" }`;
  non-bindable inputs reject it (`UI_BIND_NOT_BINDABLE`). Forwarding inside the composite uses
  `{ "$bind": "args.<inputName>" }` and writes back to the caller path.
- Inputs are frozen per instance at init and are not reactive to caller values unless bound
  (bindable) or the caller remounts the instance; caller scope changes do not implicitly flow into
  composite inputs. All profiles follow the same input resolution.

### 7.2 Initialization order (composite and document instances)

Deterministic order per instance, on every profile:

1. Evaluate caller props in the caller scope (caller values snapshot at mount).
2. Resolve and freeze declared inputs: apply defaults, required/type checks, bindable bindings;
   `args.<input>` is available to the component document.
3. Evaluate document `state` initializers: each `{ "$expr": ... }` runs **once** with a scope
   containing only `args.<inputs>` (plus the fixed scope roots with empty/default host values where
   applicable; referencing `values`, `data`, `meta.errors`, `meta.touched`, `meta.dirty`, services
   or host state is `EXPR_PATH_MISSING`/`EXPR_PATH_UNAUTHORIZED`). `state` JSON literals are
   frozen as-is. `state` `$expr` failures fail loud (`EXPR_*`) and the instance does not mount.
4. Freeze the initial values snapshot for `meta.dirty` baseline (deep copy of
   `state` values merged per field bindings).
5. Mount the root tree/control nodes in document order (mount never synthesizes events/actions).
6. Start enabled `dataSources` in document declaration order after values/args are ready;
   `when`/params evaluate in the mounted scope. DataSource `onSuccess`/`onError` effects run after
   loads settle.
7. Emit `ui/form` initial state: `meta.touched`/`meta.errors`/`meta.dirty` empty; no validation
   runs before first interaction/submit unless `mode: "onChange"` with non-empty initial values
   (validation runs once after mount in that mode).

SSR runs steps 1–6 and writes state/values/data snapshot; hydration uses the snapshot and does not
re-run steps 1–3/state initializers or seed fields; preloaded dataSources follow §1.2.

### 7.3 Form state, nested `$for` and composite instances

- A form instance is rooted at a `ui/form` node (or the document values scope when no form node
  is present). `values` is the form's values tree; `meta.touched`, `meta.errors`, `meta.dirty`
  are keyed by **values-relative paths**.
- Nested `$for` fields: each repeated item uses its key-derived path (`lines[0].qty`,
  `lines[1].qty`; when item keys are dynamic, the stable itemKey/index segment is used
  deterministically). `meta.errors`/`touched`/`dirty` entries are per instance path; resetting one
  item does not clear siblings. Duplicate item keys are `UI_FOR_KEY_DUPLICATE` (existing).
- `$for` field name resolution: a field `name` inside a `$for` resolves per item against the loop
  array path and the item's source index (`$index` semantics; `where` filters items without
  reindexing). A name that starts with the loop array path plus an index/wildcard segment
  (`lines[0].qty`, `lines[*].qty`, `lines[$index].qty`) is rebased to the current item's source
  index; any other concrete values-relative path (`qty`) is relative to the item
  (`lines[0].qty`, `lines[1].qty`), including a name equal to the loop array path itself
  (`lines` -> `lines[0].lines`) or an array-prefixed property path (`lines.qty` ->
  `lines[0].lines.qty`). `$expr` names are evaluated per item; the loop `items`
  expression must resolve to a values path (`values.…`, `args.<loopVar>.<path>`, `$self.<path>`)
  for per-item resolution - unknown/non-values expressions stay conservative (treated as mounted,
  path unrebased). Field-level `props.rules` inside `$for` follow the same per-item mapping
  (rebased to wildcard patterns such as `lines[*].qty`), including nested loops whose `items`
  come from `args.<outer>.<path>` or `$self.<path>`. The `$for` `empty` branch is evaluated in
  the parent scope (`spec/language-v1.md` §2.2 ControlNode, `$for`): field names there are not item-relative
  and are never rebased onto the loop array path. The same per-item rebasing applies to bindable
  composite inputs passed with caller `$bind` (`props.<input>: { "$bind": "values.lines[0].qty" }`
  resolves to `lines[<current index>].qty` per item) and to caller slot content rendered inside a
  composite. `$for where`-excluded items and untaken `$if`
  branches are unmounted for that item path: their rules are not validated and their
  `touched`/`errors` entries are not created, while previously stored entries are retained.
- Composite instances: field components inside a composite receive values via bindable inputs
  bound to caller values paths; errors/touched/dirty are keyed by the **outer** bound values path
  (`billing.address.zip`), not by internal `args` names. A composite with no caller binding keeps
  its fields in the composite's own values scope; paths are prefixed with the instance path
  (`<nodeId>.<field>` or `<nodeId>#<itemKey>.<field>`, using stable structural id when no `id`).
  `$bind` write-through updates the outer values path and triggers the same touched/dirty/validation
  behavior as a direct field.
  - Instance path: the node `id` when present, matching `^[A-Za-z_][A-Za-z0-9_-]*$`, and not a
    reserved prototype name (`__proto__`, `constructor`, `prototype`); otherwise the stable
    structural id derived from the compiled node key by replacing every character outside
    `[A-Za-z0-9_-]` with `-`, prefixing `_` when the result does not start with `[A-Za-z_]` and
    when the result is a reserved prototype name (for example `acme/wrapper:0` ->
    `acme-wrapper-0`). Every enclosing `$for` appends `#<encodedItemKey>` using the canonical loop
    key (the source index when the `$for` key defaults to `$index`), in outer-to-inner order
    (`box#a`, `acme-wrapper-0#a`). The item key encoding is injective: UTF-16 code units in
    `[A-Za-z0-9-]` are kept as-is, every other code unit (including `_`) becomes `_` followed by
    four lowercase hexadecimal digits of its code unit, and the empty key becomes `_` (for example
    `a/b` -> `a_002fb`, `a-b` -> `a-b`, `_` -> `_005f`, `a_002fb` -> `a_005f002fb`); distinct
    canonical keys therefore never alias the same instance path. A nested composite appends its
    local instance path to the caller composite instance path with `.` (`outer.inner#a`).
  - The composite instance's local values live in the document values tree at `<instancePath>`.
    Expressions inside the expansion evaluate `values.*` against that local values object; unbound
    inputs (literal/`$expr`) and static or local `$bind` field names resolve in that local scope
    and are keyed as `<instancePath>.<localFieldPath>` (inner `$for` indices included, e.g.
    `box.lines[0].qty`). Bindable inputs passed with caller `$bind` keep the outer values path;
    if the caller is itself inside a composite, that path is prefixed with the caller composite
    instance path.
  - Composite `state` defaults are materialized into the document values tree at `<instancePath>`
    for every mounted instance (deep copy per instance, merging missing keys only; unmounted
    `$if`/`$for where` instances are not materialized). Materialized defaults are part of the
    form's initial values baseline, `meta.dirty` starts `false` for them, and `resetForm` restores
    them; composite-local `$for` state defaults materialize likewise (`box.lines[0].qty`).
  - Caller content rendered through a `$slot` outlet stays in the caller frame: its fields, rules,
    bindings and expressions resolve against the caller form and caller values scope (including the
    caller's `$for` item), not the composite's local scope.
  - Reserved prototype segments (`__proto__`, `constructor`, `prototype`) are forbidden in any
    values path; a runtime field or rule path containing one is `FORM_PATH_INVALID` and is never
    written to the values tree or `meta.errors`/`meta.touched`/`meta.dirty`.
  - Form-level rules and field-level static `props.rules` inside a composite are registered at the
    prefixed paths; RenderPlan element `bindings` for composite-local `values.*` paths are
    rewritten to absolute `values.<instancePath>.<localPath>` paths and plan `validationRules`
    carry the prefixed concrete paths.
- `meta.dirty.<path>` is maintained by the form runtime: after any value change (binding event,
  `setValue`, composite write-through) it is `true` iff the current JSON value differs by deep
  equality from the frozen initial value at that path; clearing/restoring to initial makes it
  `false`; `resetForm` clears the map entirely.
- `meta.errors.<path>` is written by validation, server auto-mapping and `setError`; errors for
  unmounted fields remain until cleared or reset. `meta.touched.<path>` becomes `true` on field
  blur/change and for every validated field on submit.
- `$if` unmount: values, `meta.errors`, `meta.touched` and `meta.dirty` entries of an unmounted
  subtree are **retained** (not cleared, not validated while unmounted); remounting the same
  branch/path restores the same entries. Only `resetForm` (or explicit `setError null`/value reset)
  clears them. A mapped server error on an unmounted field (with or without a local rule for that
  path) stays in `meta.errors` but is non-blocking: submit skips it and the form can be valid.
  The same applies to a stored error whose path is no longer mounted because a dynamic field
  name changed, a `$for` item was removed, or the loop array shrank: submit treats it as retained
  and non-blocking (only errors for currently mounted fields block).
- **Submit pipeline** (`ui/form` submit event, `submit` command or form submit action):
  1. Determine the form's mounted fields in deterministic document order (nested `$for` per item,
     composite per instance path).
  2. Run validation rules (§8) for those fields; mark them touched; clear stale local validation
     errors for validated fields and apply current results.
  3. If any error exists (local or previously mapped server error for a mounted field): emit the
     form `invalid` event with `{ errors: { <path>: ErrorEntry } }`; do **not** emit `submit`, do
     not run the form's submit action/command (if any), and leave `meta.errors` populated. No
     `meta.pending` submit entry is set.
  4. If valid: emit `submit` with `{ values }` and run the form's submit action/command if bound
     (single dispatch). On an action/command result with server errors, auto-map them into
     `meta.errors` before `onError`; valid submit does not clear unrelated server errors unless
     revalidated.
- `reset` command / `resetForm { formId }`:
  - resets values to the frozen initial values (deep copy), clears `meta.errors`,
    `meta.touched`, `meta.dirty` for the form (or the form identified by `formId`); aborts
    in-flight validation/submit? Submit actions already dispatched are not cancelled by reset (no
    implicit cancellation); pending entries follow normal settlement. Unknown `formId`/target form
    is `UI_FORM_TARGET_UNKNOWN` (fail-loud).
  - `validate` command runs §8 validation without emitting `submit`/`invalid`; returns
    `ActionResult { ok: true, data: { valid: boolean, errors: { <path>: ErrorEntry } } }`.
  - `resetForm` effect `{ type: "resetForm", formId? }` targets the nearest enclosing form when
    `formId` omitted, or the form node with `id: formId`; unknown id -> `UI_FORM_TARGET_UNKNOWN`.
- `meta.pending` submit/command entries follow §2 pending key rules; submit double-dispatch is
  prevented while a form submit action/command for the same form instance is pending (second
  submit is ignored with no state change).

### 7.4 Declarative validation rules (final v1 model)

Validation is fully declarative: `ui/form` `props.validation` and field component `props.rules`
(also allowed on `ui/input-*`, `ui/textarea`, `ui/select`, and form-level rules keyed by any
values path). There is no implicit server validation dependency: client validation is local, rules
below are closed, and server errors are auto-mapped (§2).

`props.validation` shape:

```json
{
  "mode": "onSubmit",
  "rules": {
    "customer": [
      { "type": "required", "messageKey": "validation.customer.required" },
      { "type": "minLength", "value": 2 }
    ],
    "lines[*].qty": [
      { "type": "required" },
      { "type": "min", "value": 1 }
    ]
  }
}
```

- `mode` (optional, default `"onSubmit"`): closed enum `"onSubmit"` (validate only on submit/validate
  command), `"onBlur"` (submit plus validate field on blur), `"onChange"` (submit plus validate
  field on change/blur). Mode affects when field-level validation runs; submit always validates all
  mounted fields regardless of mode, and fields inside unmounted `$if` branches are skipped
  (existing errors/touched/dirty entries are retained but do not block submit).
- `rules` (optional map): values path -> non-empty array of rules. Path grammar supports concrete
  paths (`customer`, `lines[0].qty`, `billing.address.zip`) and the `[*]` wildcard segment
  meaning "every item at this array level" (`lines[*].qty` applies to each `lines[i].qty`
  instance); wildcard keys never appear in `meta.errors` (concrete paths do). Wildcard expansion
  produces the canonical concrete bracket paths (`lines[0].qty`, never `lines.0.qty`; nested
  wildcards expand every array level, e.g. `groups[*].items[*].qty` -> `groups[0].items[0].qty`)
  matching the concrete values-path grammar, and every entry stored in `meta.errors`/`touched`/
  `dirty`, `validateField`/`onFieldChange` field names and validation results uses that bracket
  form. Invalid path syntax is `FORM_PATH_INVALID`; a rule key that is not a syntactically valid
  path is schema/semantic rejected.
- Field `props.rules`: non-empty array of rules evaluated for that field's values path; effective
  rules for a path = form-level `rules[path]`/`rules[wildcardPath]` first, then field rules in
  declared order, then enclosing form-level `rules` for wildcard matches; duplicates are allowed
  and all run; first failing rule in order produces the field's validation error(s) — all failing
  rules produce errors in order, and `meta.errors[path]` stores the first error (deterministic);
  `invalid` event `errors[path]` stores the first error per path. When the field `name` is a
  dynamic `$expr` (or `$bind` where the manifest declares `name` bindable), field-level rules
  follow the evaluated values path per concrete field instance (`lines[0].qty`, `lines[1].qty`);
  they never compile to a literal placeholder path, and `meta.errors`/`touched`/`dirty`,
  `validateField`, `onFieldChange` and `resetForm` use those concrete paths.

Rule shape (closed discriminated set; unknown type or field is `VALIDATION_RULE_UNKNOWN` /
`VALIDATION_RULE_INVALID`):

| `type` | Extra required fields | Semantics (value from current values path) |
|---|---|---|
| `required` | — | fails when value is `null`, missing, `""`, `[]` or `{}` (expression `isEmpty` semantics); `false` and `0` are valid |
| `minLength`, `maxLength` | `value`: number `>= 0` (integer for these rules) | string/array length bound; non-string/array value fails the rule (`VALIDATION_RULE_TYPE`) |
| `min`, `max` | `value`: finite number | numeric bound; non-number value fails the rule |
| `minItems`, `maxItems` | `value`: integer `>= 0` | array length bound; non-array fails the rule |
| `email`, `url`, `uuid`, `ip`, `numeric`, `integer`, `alpha`, `alphaNum`, `hexColor` | — | use the matching `validate.*` semantics plus integer check for `integer` (safe integer number or canonical integer string); non-string fails (except `numeric`/`integer` numeric values accepted) |
| `matches` | `pattern`: string (1..256 chars) | full-string match (`^...$`) against a safe regular-expression subset (no backreferences/lookaround/backtracking constructs; invalid/unsafe pattern = `VALIDATION_PATTERN_INVALID`); non-string fails |
| `sameAs` | `field`: values-relative path string | value deep-equals the value at another path in the same form; malformed/`[*]` field path = `FORM_PATH_INVALID`; missing other value fails |
| `custom` | `validator`: inline pure computed export name or `<alias>.<export>` | resolves a Layer P pure computed export (`LOGIC_REF_KIND_MISMATCH`/`VALIDATION_VALIDATOR_UNRESOLVED` for handlers/missing); called with `args.value`, `args.values`, `args.name`; returns boolean (true = valid) or `{ valid: boolean, messageKey? | message? }`; non-boolean/invalid result or thrown expression error = fail-loud `VALIDATION_RULE_TYPE` |

Common optional fields on every rule: `when` (expression-typed/boolean, default true; false skips
the rule; non-boolean `VALIDATION_RULE_TYPE`), `messageKey` **or** `message` (at most one; when
neither is set the runtime uses default key `"validation.<type>"`, resolved with
`UI_I18N_KEY_MISSING` fallback), and `params` (value-or-expression map passed to `messageKey`
interpolation via `i18n.t`); `message` is literal/data-driven text. `messageKey` must match the
i18n key grammar (`VALIDATION_RULE_INVALID`).

Evaluation scope for rule `when`/`params`/`custom` and field rules: the enclosing form/document
scope plus `args.value` (value at the concrete path), `args.values` (form values tree),
`args.name` (concrete values path). Rules on an empty/null value: all rules except `required`
and `when`-guarded rules are skipped (no error); when `required` fails, later rules for the same
path are not evaluated. Error entries produced by local validation have
`code: "VALIDATION_<TYPE_UPPERCASE>"` (for example `VALIDATION_REQUIRED`), `messageKey`/`message`
per rule, and `params`.

New diagnostics (fail-loud errors): `VALIDATION_RULE_INVALID`, `VALIDATION_RULE_UNKNOWN`,
`VALIDATION_RULE_TYPE`, `VALIDATION_PATTERN_INVALID`, `VALIDATION_VALIDATOR_UNRESOLVED`,
`FORM_PATH_INVALID`, `UI_FORM_TARGET_UNKNOWN`, `UI_INPUT_TYPE_MISMATCH`. Existing
`UI_I18N_KEY_MISSING` remains the only warning code.

### 7.5 Example: validated composite form

```json
{
  "name": "line-form",
  "state": { "qty": 1, "note": "" },
  "root": {
    "type": "ui/form",
    "props": {
      "titleKey": "lines.edit.title",
      "validation": {
        "mode": "onSubmit",
        "rules": {
          "qty": [
            { "type": "required" },
            { "type": "integer" },
            { "type": "min", "value": 1, "messageKey": "validation.qty.min" }
          ]
        }
      }
    },
    "children": [
      { "type": "ui/input-number", "props": { "name": "qty", "value": { "$bind": "values.qty" }, "labelKey": "lines.qty" } },
      { "type": "ui/textarea", "props": { "name": "note", "value": { "$bind": "values.note" }, "labelKey": "lines.note", "rules": [ { "type": "maxLength", "value": 200 } ] } }
    ]
  }
}
```

## 8. Effects reference (data/form related)

`setValue` writes a values path (`values.*` only; root replaced whole when path is `values`),
marks the path touched/dirty as needed; `setMeta` writes only non-reserved `meta.<name>`;
`setError` writes `meta.errors.<path>`; `resetForm` (§7.3); `refreshDataSource`/`invalidateKey`
(§1); `toast`, `navigate`, `emit`, `focus`, `scrollTo`, `measure` and hooks are specified in
`spec/runtime-v1.md` §3–§7. Effects run in declared order; an effect error stops the effect array
and is reported fail-loud (`EFFECT_*` codes in `spec/runtime-v1.md`). SSR never executes actions,
events or effects; only rendering and preload.
