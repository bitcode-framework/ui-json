# ui-json runtime v1

Normative runtime semantics: event dispatch, actions (closed enum 7), effects (closed enum 12),
lifecycle and hooks, concurrency/cancellation, scope, error mapping, host overlay manager,
hydration/SSR error handling and host service boundaries. Aligned with `ADR-026` (monorepo
`docs/adr/026-ui-json-v1-locked-contract.md`) §6, §10, §11 (Amendment 1 + Amendment 2 +
Amendment 3). Schema definitions live in `ui-json.schema.json` (`$defs.actionEffect`,
`$defs.actionDescriptor`, `$defs.conditionalAction`, `$defs.actionItemOrList`). Form/validation and
DataSource lifecycle details live in [`data-v1.md`](data-v1.md); primitive style constraints live in
[`style-v1.md`](style-v1.md).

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
  unselected branch is never evaluated (including its `input`, `onStart`, `onSuccess`, `onSettled`
  and `onError`). A non-boolean condition is `UI_CONDITION_NOT_BOOLEAN` (or `EXPR_OP_TYPE` from
  the expression engine).
- No matching branch and no `else` is a no-op; inside an array the next item continues.
- An action array runs sequentially in document order. Each action completes its full lifecycle
  (including `onSuccess`/`onError`/`onSettled`) before the next item starts. Dispatch stops at the
  first action result with `ok === false`. There is no result piping between array items.
- An empty action array is invalid; the maximum is 64 items.
- Events are static. Documents, logic and runtime cannot add, remove or override listeners.
  Behavior selection uses conditional actions over data, or composite `emit` forwarding to the
  caller's `events.<event>`. Root `emit` goes to the host `EventSink`.
- **Nested dispatch:** an action/effect may trigger another event dispatch through the host
  adapter (for example a component command that internally emits a trigger, or a host event that
  maps to a document event). Nested dispatches obey the same action list/stop-on-error/lifecycle
  rules and share the render-pass step budget; there is no implicit re-entrancy guard across
  different nodes. Re-entrancy of the **same** node+trigger while in flight is de-duplicated per
  §2.4 unless the action is dispatched by an inner event distinct from the outer trigger.
- **Pending entry** on a node with non-empty `id` is `meta.pending.<id>`; a node without `id` uses
  its deterministic stable structural key (`spec/data-v1.md` §2) — `meta.pending.<key>`. It is
  `true` while any action/command dispatched by that node is in flight and `false` once all of its
  in-flight operations settle. While the entry is `true` the node's own trigger dispatch for the
  same trigger is de-duplicated (§2.4).

Payload and `emit` boundary details are in `spec/data-v1.md` §3.

## 2. Actions (closed enum 7, no `/`)

Every action has `type` plus its variant fields and optional `onStart`/`onSuccess`/`onError`/
`onSettled` non-empty effect arrays. `input`/`body`/`payload`/`id`/`value`/`error` values are
value-or-expression positions (`spec/language-v1.md` §3). Action names, handler keys, operation
names, URLs, event names and effect targets are static, never computed.

| `type` | Required | Optional | Semantics |
|---|---|---|---|
| `operation` | `name` (`<module>.<operation>[.<sub>...]`) | `input`, `timeoutMs`, `idempotent`, `onStart`, `onSuccess`, `onError`, `onSettled` | invoke a named server operation (host allowlist) |
| `model` | `model`, `operation` (`create\|update\|delete\|upsert\|restore\|custom`) | `id`, `payload`, `adapter`, `customOperation` (required when `custom`), `onStart`, `onSuccess`, `onError`, `onSettled` | delegate to a registered model adapter; permission enforced server/adapter side |
| `url` | `method` (`POST\|PUT\|PATCH\|DELETE`), `url` | `headers`, `body`, `idempotencyKey`, `onStart`, `onSuccess`, `onError`, `onSettled` | HTTP via URL adapter + host allowlist; headers never carry secrets; GET is a DataSource |
| `local` | `effects` (non-empty effect array) | `onStart`, `onSuccess`, `onError`, `onSettled` | declarative effects only, no I/O |
| `handler` | `handlerKey` | `input` (A6), `timeoutMs`, `onStart`, `onSuccess`, `onError`, `onSettled` | host capability handler by key (arity 0 → omit `input`, arity 1 → value, arity > 1 → object with exact param keys); missing capability is `ACTION_HANDLER_MISSING` |
| `ref` | `ref` (`<export>` inline or `<alias>.<export>`) | `input`, `onStart`, `onSuccess`, `onError`, `onSettled` | call a Layer H handler; pure computed target is `LOGIC_REF_KIND_MISMATCH`; result is `ActionResult { ok: true, data: <return> }` |
| `command` | `target` (static logical node `id`), `command` (static command name) | `input`, `itemKey`, `timeoutMs`, `onStart`, `onSuccess`, `onError`, `onSettled` | run a typed component command declared by the target manifest; result `{ ok: true, data: <result\|null> }`; async + cancellable; inert in `web-ssr`; profile without command capability is `PROFILE_COMMAND_UNSUPPORTED` |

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

- `command` is valid only in `events`, action lists (`then`/`elif[].then`/`else`), effect
  callbacks (`onSuccess`/`onError`/`onStart`/`onSettled`) and `rules`-independent event handlers. It
  is forbidden in `callAction` (`LOGIC_CALLACTION_ACTION_INVALID`) and in every expression/Layer P
  position.
- `target` must match a ComponentNode `id` in the same document (`UI_COMMAND_TARGET_UNKNOWN`).
- `command` must be declared in the target component manifest `commands` (`UI_COMMAND_UNKNOWN` +
  suggestions).
- `itemKey` (value-or-expression) selects the instance `<id>#<itemKey>` when the target lives in a
  `$for` subtree outside the action's own item scope. Without `itemKey`, a target inside the same
  item scope resolves to the current item; a target inside another `$for` without `itemKey` is fail
  loud (`UI_COMMAND_INPUT_INVALID` / target resolution error).
- The command is never executed during render, never exposed as a handle/ref, and is inert in
  `web-ssr` (compiled into a deferred descriptor). It is rejected in `email`
  (`PROFILE_COMMAND_UNSUPPORTED`) and compiled inert in `print`.

### 2.3 Lifecycle hooks (`onStart`/`onSuccess`/`onError`/`onSettled`)

Every action (including `command`, `callAction` in logic and `DataSources` per `data-v1.md` §1)
supports these optional non-empty effect arrays. Deterministic order for one attempt:

1. Trigger fires; scope resolved; `meta.pending.<key>` set `true` (before any hook).
2. Action input/parameters evaluated and validated fail-loud.
3. Status becomes active (`loading` for DataSources; pending for actions); `onStart` runs
   synchronously in declared order. `onStart` sees the dispatch scope without `args.result`; an
   error in `onStart` aborts the action before the host call (`ACTION_EFFECT_FAILED`).
4. Host adapters/handlers/operations/commands run (async, cancellable, bounded by `timeoutMs` /
   host default).
5. `ActionResult` normalized.
6. Adapter-provided `result.effects` are merged ahead of local effects.
7. On `ok: true`: run `onSuccess`; on `ok: false`: auto-map server errors (§4) then run `onError`.
   Both see `args.result`.
8. Run `onSettled` (both success and failure) after `onSuccess`/`onError`; sees the same
   `args.result`; its own failure is reported as `ACTION_EFFECT_FAILED` without changing the
   already-computed `ActionResult` outcome code except appending an error entry.
9. `meta.pending.<key>` cleared after `onSettled` (or after cancellation cleanup).

- **Cancellation:** when an action is cancelled (unmount of the dispatching or target node,
  navigation cancel, superseded DataSource request, host cancel, timeout), no callbacks run:
  `onSuccess`/`onError`/`onSettled` are NOT invoked, `meta.pending`/pending state is cleared, and
  the attempt's result is discarded. A cancelled `command`/`callAction` inside logic receives
  `ACTION_CANCELLED`.
- **Timeout:** `timeoutMs` (positive integer, max 600000) or the host default bounds the host call;
  expiry aborts it and produces `ActionResult { ok: false, errorList: [{ code: "ACTION_TIMEOUT" }] }`
  which DOES run `onError` then `onSettled` (a timeout is a failure result, not a cancellation).
- **Error in a hook:** an effect error stops the remaining effects in that hook array and is
  reported fail-loud (`EFFECT_*` / `ACTION_EFFECT_FAILED`), never swallowed. An `onError` error
  still allows `onSettled` to run (the action has settled as failed).
- **SSR inert:** in `web-ssr` no action, command, event, effect or hook executes; descriptors are
  emitted inert and `onStart`/`onSettled` never run during preload or render.
- **Ordering:** hooks run in the declared effect order; `onSuccess`/`onError` always precede
  `onSettled`; effects never execute twice per attempt.

### 2.4 Concurrency, pending keys and cancellation

- Each action/command dispatch has an internal attempt identity; actions dispatched by the same
  node+trigger are de-duplicated while one is in flight (default re-entry de-duplication). Two
  different triggers or two distinct nodes dispatch independently.
- A node may have multiple concurrent actions/commands (for example from different triggers or
  different child nodes targeting it); `meta.pending.<key>` is `true` while at least one is in
  flight (reference-counted) and clears when the last settles.
- Settlement callbacks across concurrent actions run in settlement order, each action's own
  `onSuccess`/`onError` → `onSettled` chain contiguous.
- **Cancellation sources:** component/node unmount, route navigation (unless the route instance is
  keep-alive and remains mounted), document teardown, explicit supersede for DataSources, host
  cancellation, and timeout. Unmount/navigation cancellation suppresses all callbacks and clears
  pending entries. Profiles with `capabilities.actions` lacking an action kind fail loud before
  dispatch (`PROFILE_*`, `spec/profiles-v1.md`).

## 3. Effects (closed enum 12, no `/`)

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
| `resetForm` | — | `formId` (node `id` targeting a `ui/form`; default current document instance) | reset `values`, `meta.errors`, `meta.touched`, `meta.dirty` to the initial state of that instance; unknown id is `UI_FORM_TARGET_UNKNOWN` |
| `refreshDataSource` | `key` (declared `dataSources` key) | — | refetch a DataSource with latest `params` (supersedes in-flight); unknown key is `UI_DATASOURCE_UNKNOWN` |
| `invalidateKey` | `key` | — | drop derived/cached key without fetching; unknown key is `UI_DATASOURCE_UNKNOWN` |
| `toast` | `level` (`info\|success\|warning\|error`), and **exactly one** of: `messageKey` (+ optional `messageParams`, `fallbackMessage`) or `message` (value-or-expr) | — | feedback toast; both/neither message branch is `UI_TOAST_MESSAGE_INVALID` |
| `navigate` | `to` (static route name or path; leading `/` = path, otherwise route name) | `replace` (default `false`), `params` (value-or-expr map), `query` (value-or-expr map) | host router navigation (`spec/router-v1.md`) |
| `emit` | `event` (static name) | `payload` (value-or-expr object, default `{}`) | emit host/domain event or composite boundary event (`spec/data-v1.md` §3.4) |
| `focus` | `target` (static logical node `id` in the same document) | `itemKey` (value-or-expr; selects `<id>#<itemKey>` instance), `select` (boolean, default `false`: select input text when focusable), `preventScroll` (boolean, default `false`) | move focus to the target node's rendered host element/control; unknown target is `UI_EFFECT_TARGET_UNKNOWN`; target not focusable or not mounted is `EFFECT_TARGET_UNAVAILABLE`; profile without focus capability is `PROFILE_EFFECT_UNSUPPORTED` |
| `scrollTo` | `target` (static logical node `id` in the same document) | `itemKey` (value-or-expr), `block` (`start\|center\|end\|nearest`, default `start`), `inline` (`start\|center\|end\|nearest`, default `nearest`), `behavior` (`auto\|smooth`, default `auto`) | scroll the target node into view; unknown target is `UI_EFFECT_TARGET_UNKNOWN`; unmounted target is `EFFECT_TARGET_UNAVAILABLE`; profile without scrollTo capability is `PROFILE_EFFECT_UNSUPPORTED` |
| `measure` | `target` (static logical node `id` in the same document) | `itemKey` (value-or-expr), `onResult` (effect array run after measurement; `args.result` is `ActionResult { ok: true, data: { x, y, width, height } }`), `onError` (effect array on measurement failure) | measure the target's layout box relative to the viewport in CSS pixels (`{x,y,width,height}` finite numbers); the box is delivered exclusively through `onResult` (`args.result.data`) / `onError`; `measure` never changes the enclosing action's `ActionResult`; missing layout capability or unmeasurable target fails `EFFECT_MEASURE_FAILED` (runs `onError`, or fail-loud if no `onError`); profile without measure capability is `PROFILE_EFFECT_UNSUPPORTED` |

Rules and semantics for the imperative effects:

- **Typed target:** `focus`/`scrollTo`/`measure` target a **logical node `id`** (static string, never
  an expression) plus optional `itemKey` for instances inside `$for` (`<id>#<itemKey>`); a target
  inside the same `$for` item scope resolves to the current item. Missing node id in the document
  is `UI_EFFECT_TARGET_UNKNOWN` at compile time. No DOM selector, element handle or method bag
  exists. Platform adapters own refs/`GlobalKey` internally.
- **`measure` result:** `{ "x", "y", "width", "height" }` finite non-negative numbers in CSS
  pixels for web/web-ssr-independent client runtimes and logical pixels for Flutter/RN; it is
  delivered asynchronously through `onResult` with `args.result = { ok: true, data: { x, y, width,
  height } }`. Failure runs `onError` with `ActionResult { ok: false, errorList: [{ code:
  "EFFECT_MEASURE_FAILED" }] }`; an unhandled failure (no `onError`) is fail-loud
  `EFFECT_MEASURE_FAILED` in the diagnostic sink. `measure` scheduling is coalesced to the next
  layout frame; callbacks are skipped if the target unmounts first.
- **`focus`/`scrollTo` lifecycle:** both execute synchronously against the mounted target; an
  unmounted/absent target is `EFFECT_TARGET_UNAVAILABLE` (fail-loud, effect array stops). They are
  **inert in `web-ssr`** (never executed during SSR/preload; compiled to inert descriptors).
  `scrollTo` with `behavior: "smooth"` falls back to instant scroll when the host prefers reduced
  motion (`prefers-reduced-motion`/host reduced-motion fact).
- **`measure` is inert in `web-ssr`** (no layout exists); no measurement runs during SSR.
- **SSR inert list:** every effect is inert in `web-ssr`; only render + preload run.
- **Profile capability:** `focus`, `scrollTo` and `measure` require the corresponding capability
  flag in the profile manifest (`spec/profiles-v1.md`); `email` rejects all three
  (`PROFILE_EFFECT_UNSUPPORTED`); `print` compiles them inert and reports
  `PROFILE_EFFECT_UNSUPPORTED` for interactive-only focus/scrollTo/measure semantics (see
  `spec/profiles-v1.md` §4/§5).
- `resetForm` has no `scope` field; `closeOverlay` and `overlayId` are removed. Overlays are the
  controlled `ui/dialog` baseline (`props.open` bindable + `$if`) backed by the host overlay
  manager (§7.1). `openOverlay`/`closeOverlay` are a permanent non-goal.
- `toast` with `messageKey` carries `messageKey` literally in RenderPlan (host resolves it);
  `messageParams` without `messageKey` is `UI_I18N_PARAMS_WITHOUT_KEY`; a non-literal `messageKey`
  is `UI_I18N_KEY_NOT_LITERAL`.
- `setError.path` is values-relative and maps to `meta.errors.<path>`. `setError.error` string is
  shorthand `{ messageKey: <string> }`; a full `ErrorEntry` is value-or-expression.
- Effect tier order: (1) state mutation (`setValue`, `setMeta`, `setError`, `resetForm`) → (2)
  data (`refreshDataSource`, `invalidateKey`) → (3) UI feedback (`toast`) → (4) UI imperative
  (`focus`, `scrollTo`, `measure`) → (5) navigation (`navigate`) → (6) emit (`emit`).
- Effect failure: remaining effects in the action are cancelled, the action result becomes
  `ok: false` with `errorList[].code = "ACTION_EFFECT_FAILED"`, and any enclosing action list stops.
- Expression values in effects are evaluated in dispatch scope plus `args.result`.
- `ui/raw-html` rendering/sanitization is defined in `spec/components-v1.md` §6 (compile-time
  `UI_RAWHTML_INVALID` / `UI_RAWHTML_SOURCE_INVALID` / `UI_RAWHTML_ALLOWLIST_DENIED`;
  `PROFILE_RAWHTML_UNSUPPORTED` per profile).

## 4. Lifecycle

1. Trigger fires on a node (or a DataSource/hook lifecycle starts).
2. Resolve the deferred event/action descriptor for the current scope.
3. Evaluate action expressions and effect values fail-loud (failures do not dispatch).
4. Set pending entry; run `onStart`.
5. Call the adapter/handler/operation/command (async and cancellable, timeout-bounded).
6. Normalize `ActionResult`.
7. Run `onSuccess` or `onError` effects after adapter-provided `result.effects` are merged ahead of
   local effects.
8. Apply automatic error mapping (`ActionResult.errors` / `errorList[].field` →
   `meta.errors.<field>`) for `operation`/`model`/`url` before `onError` runs.
9. Run `onSettled`; clear pending entry.

- Re-entry de-duplication is per node + trigger by default (§2.4).
- Every adapter/action call is async and cancellable: TypeScript `AbortSignal`, Dart cancel token,
  Go `context.Context`. Unmounting a node/document or navigating away cancels pending work and
  suppresses stale callbacks/effects unless the route instance is keep-alive
  (`spec/router-v1.md` §4).
- Failures are fail-loud with typed codes (`ACTION_*`, `EXPR_*`, `PROFILE_*`, `EFFECT_*`,
  `DATA_SOURCE_*`); no silent fallback except documented `null`/default values.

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

Cancellation produces no `onSuccess`/`onError`/`onSettled`; timeout produces
`{ ok: false, errorList: [{ code: "ACTION_TIMEOUT" }] }` which does run `onError`/`onSettled`; a
logic `callAction` that is cancelled throws/returns `ACTION_CANCELLED` (fail-loud) to the logic
engine.

## 5. Scope

| Context | `args` contents |
|---|---|
| render | `args.<inputs>` |
| `$for` item | plus `args.<as>`, `args.<index>` (aliases `$self`, `$index`); `$for where` adds nothing new |
| event dispatch | plus `args.event`, and `args.value` only when the payload declares `value` |
| effect / hook | plus `args.result` (not in `onStart`); `args.<params>`/`args.<let>` in handlers/logic |
| handler | plus `args.<params>`, `args.<let>`, `args.<result>` |
| route | plus `args.route` = `{ params, query, path, name, meta }` |
| guard | `args.route`; async guard resolver input = `args.guard.input` |
| slot content | plus `args.<slotArg>` via lexical shadowing of the caller `args` root (`spec/components-v1.md` §5.3) |
| validation rule | plus `args.value`, `args.values`, `args.name` (`spec/data-v1.md` §7.4) |

Reserved `args` names `event`, `value`, `result`, `route` may not be used as `inputs`, logic
`params`/`let`/`callAction.result`, or `$for` `as`/`index` names. Inside a composite `$parent` and
`$root` do not cross the boundary. `$bind` forwarding uses `args.<bindableInput>`.

## 6. Path and binding rules

- `$bind` targets are writable paths: `values.<path>` or `args.<bindableInput>[.<path>]`. Other
  roots are `UI_BIND_INVALID`; non-bindable props are `UI_BIND_NOT_BINDABLE`.
- Reading `values.<field>` is gated by `permissions.allowedValueFields` (`EXPR_PATH_UNAUTHORIZED`);
  writing a field not present in `allowedValueFields` fails loud (`UI_BIND_INVALID`).
- `$for` loop instances use `<id>#<itemKey>` as deterministic identity when the node has an `id`.
- `$if` unmount retains values/errors/touched/dirty entries of the unmounted subtree per
  `spec/data-v1.md` §7.3.

## 7. Host service interfaces

Core never imports platform/host code. Host services are injected interfaces:

| Service | Responsibility |
|---|---|
| `ActionAdapter` | executes `operation`/`model`/`url`/`handler`/`command` actions with host allowlists, timeouts and cancellation |
| `DataSource` | loads declared `dataSources` entries with params/when/request-generation/abort/dedup/caching and permission filters (`spec/data-v1.md` §1) |
| `I18nResolver` | resolves `*Key` + params against locale catalogs (11 locales, `en` fallback); provides read-only message catalog + plural rules to `i18n.t` (`spec/expressions-v1.md` §6.1) |
| `TokenProvider` | resolves `{ "$token": "<namespace>.<name>" }` references; missing token fails loud |
| `PermissionFacts` | read-only permission facts and allowed value/data fields |
| `NavigationAdapter` | executes `navigate` effects, manages history/deep links/redirects, route guards/keep-alive/transitions (`spec/router-v1.md`) |
| `NativeComponentAdapter` | renders native components and executes typed `commands` per profile; implements `focus`/`scrollTo`/`measure` layout capabilities |
| `OverlayManager` | host overlay stack/focus/scroll-lock service for controlled `ui/dialog` overlays (§7.1) |
| `FeedbackSink` | presents `toast` effects |
| `EventSink` | receives root-document `emit` events |
| `Clock` | deterministic `date.now` and SSR/hydration clock |
| `DiagnosticSink` | receives runtime warnings (including `UI_I18N_KEY_MISSING`) and fail-loud runtime diagnostics |

### 7.1 Host overlay manager (normative contract)

Overlays are **controlled**: a document renders `ui/dialog` (or another manifest-declared
overlay-capable component) with bindable `props.open` and conditioned content. Opening/closing is
declarative (state/`$if`); there is no `openOverlay`/`closeOverlay` action, no overlay registry and
no overlay id in documents (permanent non-goal). The host `OverlayManager` owns the platform stack
and accessibility behavior:

- **Stack:** overlays form a LIFO stack in mount order. The topmost open overlay is the **topmost
  modal**: it receives keyboard focus and its backdrop is interactive. Multiple overlays may be
  open deterministically; closing one removes only that layer and restores the prior top layer.
- **Focus trap/restore:** while any overlay is open, Tab/Shift+Tab cycle within the topmost
  overlay's focusable descendants (platform equivalent); on opening, focus moves to the overlay's
  initial focus target (first focusable or `aria-labelledby` target); on close, focus is restored
  to the element that held focus before the overlay opened (or nearest mounted fallback).
- **Dismiss:** pressing Escape dispatches the topmost overlay's dismiss request (mapped to the
  component's `open` binding/close event; controlled—document decides whether to close); clicking
  the backdrop does the same for the topmost overlay when backdrop dismiss is enabled. Non-top
  overlays never receive dismiss input.
- **ARIA:** the topmost overlay element exposes `role="dialog"` (or declared role) and
  `aria-modal="true"` with an accessible name from `labelKey`/`titleKey`; background content is
  marked inert/`aria-hidden` per platform capability.
- **Scroll lock:** while at least one overlay is open, body/background scrolling is locked
  (reference-counted per open overlay so closing one of several nested overlays does not unlock
  prematurely; all overlays closed restores the prior scroll state and scroll offset).
- **SSR:** overlays are inert in `web-ssr` (no stack, no focus trap); SSR renders the declared
  open state of the overlay in the markup without interactivity.
- **Determinism:** behavior is identical for the same open/close sequence and component tree
  across web and native adapters; profile without overlay capability rejects overlay components
  with `PROFILE_OVERLAY_UNSUPPORTED`.

Host allowlists (URLs, operation names, handler keys, DataSource sources, raw-html origins) are
enforced by the host adapter, fail-loud. `services.*` are read-only snapshots. Default standalone
behavior: in-memory state, minimal fetch URL adapter, identity i18n fallback, default tokens, empty
permissions (default-deny); missing capability = fail loud.

## 8. Route instance lifecycle and keep-alive

Runtime route mounting follows `spec/router-v1.md` §4:

- Navigation resolves guards/requirements, then transitions keep-alive route instances
  (`mount` → `activate` → `deactivate`) and non-keep-alive instances (`mount` → `unmount`). State,
  dataSources, pending entries and validation state are preserved across `deactivate`/`activate`
  for keep-alive routes; `unmount` cancels in-flight work and tears down instance state.
- Deactivated keep-alive routes are detached from rendering but remain subscribed to nothing
  outside explicit host events; actions dispatched to detached nodes are ignored
  (`ACTION_CANCELLED`)—they resume after `activate`.
- Eviction follows route `keepAlive` policy (`maxEntries`, LRU or FIFO) and unmounts evicted
  instances per the rules above.

## 9. Hydration and SSR error handling

- **Hydration snapshot:** `web-ssr` emits a bounded, JSON-serializable snapshot containing only
  render inputs: locale/direction, initial `values`, `meta` (non-secret; excludes pending/touched
  runtime-only entries except documented), preloaded `dataSources` payloads + `meta.data`
  statuses, route params/query/meta, and the resolved profile/locale catalog version. Snapshot
  MUST NOT contain host secrets, tokens, permission credentials or non-serializable handles; a
  snapshot exceeding `UI_SNAPSHOT_TOO_LARGE` bounds (default 1 MiB serialized, host-configurable
  below 8 MiB) is rejected fail-loud (`UI_SNAPSHOT_TOO_LARGE`).
- **Structural parity:** hydration mounts from the same `CompiledDocument` + snapshot; the
  client's render pass must produce the same structure/keys/text as the SSR snapshot for the same
  inputs. Any mismatch (different node/key/text/prop value, locale mismatch, missing snapshot
  entry, tampered snapshot type) is a fail-loud `HYDRATION_MISMATCH` with the offending key path;
  the runtime does not silently discard or re-render divergently (no silent hydration fallback).
- **SSR render error:** if a node fails during SSR evaluation/rendering, the SSR output emits an
  accessible diagnostic fallback for that node and the response status maps per route SSR rules
  (`spec/router-v1.md` §6); the error is recorded as `SSR_RENDER_ERROR` in SSR diagnostics/snapshot
  diagnostics. On hydration a snapshot marked with `SSR_RENDER_ERROR` renders the same fallback
  (no mismatch for the already-failed node) and surfaces the diagnostic.
- **SSR inert:** all event/action/command descriptors, effects, hooks, overlays interactivity and
  `measure` are inert during SSR. Validation does not run during SSR; initial `meta.errors` is
  empty unless a host pre-seeded a snapshot entry (never for local validation).
- SSR/client parity for `web-ssr` vs `web` follows `spec/render-plan-v1.md` §7.

## 10. Diagnostics owned by runtime

Runtime-owned codes (see `spec/diagnostics-v1.md`): `ACTION_*` (including `ACTION_HANDLER_MISSING`,
`ACTION_EFFECT_FAILED`, `ACTION_TIMEOUT`, `ACTION_CANCELLED`), `EFFECT_*` (including
`EFFECT_TARGET_UNAVAILABLE`, `EFFECT_MEASURE_FAILED`), `DATA_SOURCE_*` (including
`DATA_SOURCE_KIND_INVALID` for payload/kind mismatch), runtime `EXPR_*`
(including `EXPR_I18N_*`, `EXPR_OBJECT_PATH_INVALID`), `PROFILE_*` capability checks, `UI_I18N_*`
(`UI_I18N_KEY_MISSING` warning), `HYDRATION_MISMATCH`, `SSR_RENDER_ERROR`, `UI_SNAPSHOT_TOO_LARGE`,
`VALIDATION_*`/`FORM_*` (form runtime), and runtime `UI_LIMIT_EXCEEDED` (total plan nodes /
expression steps per render pass / loop budgets). All errors are fail-loud; the only warnings are
`UI_I18N_KEY_MISSING` and optional host heading-order lint.
