# ui-json runtime v1

Normative runtime semantics: event dispatch, actions (closed enum 7), effects (closed enum 9),
lifecycle, scope, error mapping and host service boundaries. Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §6, §10, §11 (Amendment 1 + Amendment
2). Schema definitions live in `ui-json.schema.json` (`$defs.actionEffect`,
`$defs.actionDescriptor`, `$defs.conditionalAction`, `$defs.actionItemOrList`).

## 1. Events and dispatch

`events` is a static map on a node: trigger (`^[a-zA-Z_][a-zA-Z0-9_.-]*$`) → `ActionItem |
ActionItem[]` (non-empty array, maximum 64 items, `UI_LIMIT_EXCEEDED` when larger).

```
ActionItem        = ActionDescriptor | ConditionalAction
ConditionalAction = { "if": <expr>, "then": <ActionItem|ActionItem[]>,
                      "elif"?: [{ "when": <expr>, "then": <ActionItem|ActionItem[]> }],
                      "else"?: <ActionItem|ActionItem[]> }   // no `type`
```

- Trigger names are canonical lowercase without an `on` prefix (`press`, `change`, `submit`,
  `open`, `select`, …) and MUST be declared by the target component manifest; an undeclared
  trigger is `UI_EVENT_UNKNOWN` with suggestions.
- An `ActionDescriptor` always has `type`; a `ConditionalAction` never has `type`. An object with
  both `type` and `if` is `UI_DISCRIMINATOR_CONFLICT`.
- Conditions are expression-typed boolean expressions evaluated **at dispatch time** in the node
  scope plus `args.event` and `args.value` (when declared). Evaluation is lazy top-down; an
  unselected branch is never evaluated (including its `input`, `onSuccess` and `onError`). A
  non-boolean condition is `UI_CONDITION_NOT_BOOLEAN` (or `EXPR_OP_TYPE` from the expression
  engine).
- No matching branch and no `else` is a no-op; inside an array the next item continues.
- An action array runs sequentially in document order. Each action completes its full lifecycle
  (including `onSuccess`/`onError`) before the next item starts. Dispatch stops at the first
  action result with `ok === false`. There is no result piping between array items.
- An empty action array is invalid; the maximum is 64 items.
- Events are static. Documents, logic and runtime cannot add, remove or override listeners.
  Behavior selection uses conditional actions over data, or composite `emit` forwarding to the
  caller's `events.<event>`. Root `emit` goes to the host `EventSink`.
- `meta.pending.<nodeId>` is `true` while any action dispatched by a node with that `id` is in
  flight and `false` once settled (success or failure). Nodes without `id` have no pending entry.

Payload and `emit` boundary details are in `spec/data-v1.md` §3.

## 2. Actions (closed enum 7, no `/`)

Every action has `type` plus its variant fields and optional `onSuccess`/`onError` non-empty effect
arrays. `input`/`body`/`payload`/`id`/`value`/`error` values are value-or-expression positions
(`spec/language-v1.md` §3). Action names, handler keys, operation names, URLs, event names and
effect targets are static, never computed.

| `type` | Required | Optional | Semantics |
|---|---|---|---|
| `operation` | `name` (`<module>.<operation>[.<sub>...]`) | `input`, `timeoutMs`, `idempotent`, `onSuccess`, `onError` | invoke a named server operation (host allowlist) |
| `model` | `model`, `operation` (`create\|update\|delete\|upsert\|restore\|custom`) | `id`, `payload`, `adapter`, `customOperation` (required when `custom`), `onSuccess`, `onError` | delegate to a registered model adapter; permission enforced server/adapter side |
| `url` | `method` (`POST\|PUT\|PATCH\|DELETE`), `url` | `headers`, `body`, `idempotencyKey`, `onSuccess`, `onError` | HTTP via URL adapter + host allowlist; headers never carry secrets; GET is a DataSource |
| `local` | `effects` (non-empty effect array) | `onSuccess`, `onError` | declarative effects only, no I/O |
| `handler` | `handlerKey` | `input` (A6), `onSuccess`, `onError` | host capability handler by key (arity 0 → omit `input`, arity 1 → value, arity > 1 → object with exact param keys); missing capability is `ACTION_HANDLER_MISSING` |
| `ref` | `ref` (`<export>` inline or `<alias>.<export>`) | `input`, `onSuccess`, `onError` | call a Layer H handler; pure computed target is `LOGIC_REF_KIND_MISMATCH`; result is `ActionResult { ok: true, data: <return> }` |
| `command` | `target` (static logical node `id`), `command` (static command name) | `input`, `itemKey`, `onSuccess`, `onError` | run a typed component command declared by the target manifest; result `{ ok: true, data: <result\|null> }`; async + cancellable; inert in `web-ssr`; profile without command capability is `PROFILE_COMMAND_UNSUPPORTED` |

### 2.1 `input` rule (A6)

- `ref` / handler with `params`:
  - arity 1 → `input` is the single argument value;
  - arity > 1 → `input` MUST be an object whose keys are exactly the declared `params` names
    (missing/extra key is `LOGIC_ARITY_MISMATCH` / `LOGIC_REF_UNRESOLVED`);
  - arity 0 → `input` is forbidden.
- `operation.input` is the request payload object.
- `command.input` follows the same A6 rule against the command's declared `params`
  (`UI_COMMAND_INPUT_INVALID` on mismatch).
- `callAction.input` follows the convention of its target descriptor.

### 2.2 `command` action details (Amendment 2)

- `command` is valid only in `events`, action lists (`then`/`elif[].then`/`else`) and effect
  callbacks (`onSuccess`/`onError`). It is forbidden in `callAction`
  (`LOGIC_CALLACTION_ACTION_INVALID`) and in every expression/Layer P position.
- `target` must match a ComponentNode `id` in the same document (`UI_COMMAND_TARGET_UNKNOWN`).
- `command` must be declared in the target component manifest `commands` (`UI_COMMAND_UNKNOWN` +
  suggestions).
- `itemKey` (value-or-expression) selects the instance `<id>#<itemKey>` when the target lives in a
  `$for` subtree outside the action's own item scope. Without `itemKey`, a target inside the same
  item scope resolves to the current item; a target inside another `$for` without `itemKey` is fail
  loud (`UI_COMMAND_INPUT_INVALID` / target resolution error).
- The command is never executed during render, never exposed as a handle/ref, and is inert in
  `web-ssr` (compiled into a deferred descriptor).

## 3. Effects (closed enum 9, no `/`)

Paths in effects use one root-qualified grammar (`spec/language-v1.md` §3.3):
`<root>(<segment>|<bracket>)*`, root in `values | meta | data | services | permissions | args`
plus `$self`/`$parent`/`$root` sigils in path positions. `$index`/`$self` brackets are valid in
`$for` scope. Wrong root for the effect is `UI_EFFECT_PATH_ROOT_INVALID`; malformed path is
`EXPR_PATH_MALFORMED`.

| `type` | Required | Optional | Meaning |
|---|---|---|---|
| `setValue` | `path` (`values.<path>`), `value` (value-or-expr) | — | set the `values` path |
| `setMeta` | `path` (`meta.<name>`), `meta` (object JSON/value-or-expr) | — | merge metadata; reserved keys (§`meta` baseline) are `UI_META_RESERVED_WRITE` |
| `setError` | `path` (values-relative path), `error` (`ErrorEntry \| string \| null`) | — | write `meta.errors.<path>`; `null` clears; string is shorthand `{ messageKey: <string> }` |
| `resetForm` | — | `formId` (node `id` targeting a `ui/form`; default current document instance) | reset `values` to the initial state of that instance |
| `refreshDataSource` | `key` (declared `dataSources` key) | — | refetch a DataSource with latest `params`; unknown key is `UI_DATASOURCE_UNKNOWN` |
| `invalidateKey` | `key` | — | drop derived/cached key without fetching; unknown key is `UI_DATASOURCE_UNKNOWN` |
| `toast` | `level` (`info\|success\|warning\|error`), and **exactly one** of: `messageKey` (+ optional `messageParams`, `fallbackMessage`) or `message` (value-or-expr) | — | feedback toast; both/neither message branch is `UI_TOAST_MESSAGE_INVALID` |
| `navigate` | `to` (static route name or path; leading `/` = path, otherwise route name) | `replace` (default `false`), `params` (value-or-expr map), `query` (value-or-expr map) | host router navigation (`spec/router-v1.md`) |
| `emit` | `event` (static name) | `payload` (value-or-expr object, default `{}`) | emit host/domain event or composite boundary event (`spec/data-v1.md` §3.4) |

Rules:

- `resetForm` has no `scope` field; `closeOverlay` and `overlayId` are removed. Overlays are the
  controlled `ui/dialog` baseline (`props.open` bindable + `$if`).
- `toast` with `messageKey` carries `messageKey` literally in RenderPlan (host resolves it);
  `messageParams` without `messageKey` is `UI_I18N_PARAMS_WITHOUT_KEY`; a non-literal `messageKey`
  is `UI_I18N_KEY_NOT_LITERAL`.
- `setError.path` is values-relative and maps to `meta.errors.<path>`. `setError.error` string is
  shorthand `{ messageKey: <string> }`; a full `ErrorEntry` is value-or-expression.
- Effect tier order: (1) state mutation (`setValue`, `setMeta`, `setError`, `resetForm`) → (2) data
  (`refreshDataSource`, `invalidateKey`) → (3) UI feedback (`toast`) → (4) navigation (`navigate`)
  → (5) emit (`emit`).
- Effect failure: remaining effects in the action are cancelled, the action result becomes
  `ok: false` with `errorList[].code = "ACTION_EFFECT_FAILED"`, and any enclosing action list stops.
- Expression values in effects are evaluated in dispatch scope plus `args.result`.

## 4. Lifecycle

1. Trigger fires on a node.
2. Resolve the deferred event/action descriptor for the current scope.
3. Evaluate action expressions and effect values fail-loud (failures do not dispatch).
4. Call the adapter/handler/operation/command (async and cancellable).
5. Normalize `ActionResult`.
6. Run `onSuccess` or `onError` effects after adapter-provided `result.effects` are merged ahead of
   local effects.
7. Apply automatic error mapping (`ActionResult.errors` / `errorList[].field` →
   `meta.errors.<field>`) for `operation`/`model`/`url` before `onError` runs.
8. Settle `meta.pending.<nodeId>`.

- Re-entry de-duplication is per node + trigger by default.
- Every adapter/action call is async and cancellable: TypeScript `AbortSignal`, Dart cancel token,
  Go `context.Context`. Unmounting a node/document cancels pending work and suppresses stale effects.

`ActionResult`:

```json
{
  "ok": true,
  "data": null,
  "errors": {},
  "errorList": [{ "field": "customer", "code": "...", "message": "..." }],
  "effects": []
}
```

## 5. Scope

| Context | `args` contents |
|---|---|
| render | `args.<inputs>` |
| `$for` item | plus `args.<as>`, `args.<index>` (aliases `$self`, `$index`) |
| event dispatch | plus `args.event`, and `args.value` only when the payload declares `value` |
| effect | plus `args.result` |
| handler | plus `args.<params>`, `args.<let>`, `args.<result>` |
| route | plus `args.route` = `{ params, query, path, name }` |

Reserved `args` names `event`, `value`, `result`, `route` may not be used as `inputs`, logic
`params`/`let`/`callAction.result`, or `$for` `as`/`index` names. Inside a composite `$parent` and
`$root` do not cross the boundary. `$bind` forwarding uses `args.<bindableInput>`.

## 6. Path and binding rules

- `$bind` targets are writable paths: `values.<path>` or `args.<bindableInput>[.<path>]`. Other
  roots are `UI_BIND_INVALID`; non-bindable props are `UI_BIND_NOT_BINDABLE`.
- Reading `values.<field>` is gated by `permissions.allowedValueFields` (`EXPR_PATH_UNAUTHORIZED`);
  writing a field not present in `allowedValueFields` fails loud (`UI_BIND_INVALID`).
- `$for` loop instances use `<id>#<itemKey>` as deterministic identity when the node has an `id`.

## 7. Host service interfaces

Core never imports platform/host code. Host services are injected interfaces:

| Service | Responsibility |
|---|---|
| `ActionAdapter` | executes `operation`/`model`/`url` actions with host allowlists and cancellation |
| `DataSource` | loads declared `dataSources` entries with params/when/caching and permission filters |
| `I18nResolver` | resolves `*Key` + params against locale catalogs (11 locales, `en` fallback) |
| `TokenProvider` | resolves `{ "$token": "<namespace>.<name>" }` references; missing token fails loud |
| `PermissionFacts` | read-only permission facts and allowed value/data fields |
| `NavigationAdapter` | executes `navigate` effects, manages history/deep links/redirects |
| `NativeComponentAdapter` | renders native components and executes typed `commands` per profile |
| `FeedbackSink` | presents `toast` effects |
| `EventSink` | receives root-document `emit` events |
| `Clock` | deterministic `date.now` and SSR/hydration clock |
| `DiagnosticSink` | receives runtime warnings (for example `UI_I18N_KEY_MISSING`) |

Host allowlists (URLs, operation names, handler keys, DataSource sources) are enforced by the host
adapter, fail-loud. `services.*` are read-only snapshots. Default standalone behavior: in-memory
state, minimal fetch URL adapter, identity i18n fallback, default tokens, empty permissions
(default-deny); missing capability = fail loud.

## 8. Diagnostics owned by runtime

Runtime-owned codes (see `spec/diagnostics-v1.md`): `ACTION_*` (including `ACTION_HANDLER_MISSING`,
`ACTION_EFFECT_FAILED`), runtime `EXPR_*`, `PROFILE_*` capability checks, `UI_I18N_KEY_MISSING`
(warning), and runtime `UI_LIMIT_EXCEEDED` (total plan nodes / expression steps per render pass).
All errors are fail-loud; the only warnings are `UI_I18N_KEY_MISSING` and optional host heading-order
lint.
