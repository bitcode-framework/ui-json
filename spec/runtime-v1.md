# ui-json runtime v1 — actions, effects, data and ownership

This document defines the runtime contracts that the language refers to: `ActionSource`
descriptors, `ActionEffect` execution, `ActionResult`, the `DataSource` boundary, reactive
bindings/validation and the boundary between language, renderer and host/framework. It reuses the
ADR-018 contracts and ADR-025 D13/D14 without introducing a second action model.

## 1. Ownership boundary

| Concern | Owner | Notes |
|---|---|---|
| Document model, directives, expressions, logic, profiles, diagnostics | **ui-json** (this spec) | No host names, no I/O, no globals. |
| RenderPlan -> DOM/widget/HTML, focus, a11y native, escaping, sanitization execution | **Renderer** (web/Flutter/Go SSR) | Consumes RenderPlan only; MUST NOT redefine language semantics. |
| DataSource definitions/adapters, cache, auth, permissions, operation registry, URL allowlist, action adapters | **Host/framework** | ui-json references these declaratively; the host executes and enforces. |
| Business rules, transactions, persistence | **Server operation** (process/`go-json`/engine) | The UI is never a security boundary. |

A renderer MUST NOT evaluate document expressions or visibility itself; it receives resolved
`RenderPlan` values. A host MUST NOT add implicit fallbacks for profile capability failures.

## 2. Actions

An **action** is a declarative descriptor bound to a node trigger (`node.actions.<trigger>`) or
invoked sequentially by Layer H `callAction`. Actions are **never executed during render**; the
plan/binding layer stores them deferred and dispatches on user/system events.

### 2.1 Action variants

Every action has `type` plus variant fields, and optional post-result effects `onSuccess` /
`onError` (arrays of effects, §3).

| `type` | Required | Optional | Semantics |
|---|---|---|---|
| `local` | `effects` | `onSuccess`, `onError` | Applies declarative effects only (no I/O). |
| `handler` | `handlerKey` | `onSuccess`, `onError` | Host-registered capability handler looked up by key. Missing registration is a runtime error (`ACTION_HANDLER_MISSING`), never a silent no-op. |
| `url` | `method` (`POST`/`PUT`/`PATCH`/`DELETE`), `url` | `headers`, `body`, `idempotencyKey`, `onSuccess`, `onError` | HTTP via a registered URL adapter. URL MUST pass the host URL allowlist; headers MUST NOT carry secrets/tokens. `body` is value-or-expression. GET-like reads are DataSources, not actions. |
| `model` | `model`, `operation` (`create`/`update`/`delete`/`upsert`/`restore`/`custom`) | `id`, `payload`, `adapter`, `customOperation` (required when `operation` is `custom`), `onSuccess`, `onError` | Delegates to a registered model adapter. Permission checks are adapter/server-owned. |
| `operation` | `name` (`<module>.<operation>[.<sub>...]`) | `input`, `timeoutMs`, `idempotent`, `onSuccess`, `onError` | Invokes a server operation by static name. Timeout/abort honored by the host. |
| `ref` | `ref` (`<export>` inline handler, or `<alias>.<export>` external logic handler) | `input`, `onSuccess`, `onError` | Invokes a Layer H handler ([logic-v1.md](logic-v1.md)). Bare name resolves to inline `logic.handlers`; `alias.export` to a `uses` module handler. Pure exports are `LOGIC_REF_KIND_MISMATCH`. |

Rules:

- Action names (`handlerKey`, operation `name`, URL) MUST be static. `ref` and `operation.name` are
  never computed from expressions.
- No secrets/tokens/API keys in action descriptors; auth is owned by adapters.
- `handler` and `ref` actions (and inline `logic.handlers`) are Layer H constructs: binding them on a
  node counts as Layer H capability usage for `PROFILE_LAYER_H_UNSUPPORTED` checks
  ([profiles-v1.md](profiles-v1.md)). `local`/`url`/`model`/`operation` actions are governed by
  `capabilities.actions` (`PROFILE_ACTION_UNSUPPORTED`).
- The profile capability manifest `capabilities.actions` MUST list the action `type`; otherwise
  compilation fails with `PROFILE_ACTION_UNSUPPORTED`.
- `callAction` inside logic only permits `operation` and `ref` ([logic-v1.md](logic-v1.md) §4).

### 2.2 Dispatch context

At dispatch time, expressions inside the action (`input`, `body`, `payload`, `id`, `value`,
`error`) evaluate in the dispatching node's scope plus:

- `args.event` — host event payload (e.g. change/submit event data);
- `args.value` — the event's value when the host supplies one.

The dispatching node's `inputs` that were evaluated at render time are NOT re-evaluated as
action context unless referenced through scope (`values`/`data`/`meta`/`args`).

### 2.3 Lifecycle

1. A trigger fires; the runtime resolves the deferred action descriptor.
2. The runtime evaluates the action's expressions (fail-loud on expression error; no dispatch).
3. The adapter/handler/operation runs; the runtime normalizes any return or thrown error into an
   `ActionResult` (§4). Raw throws MUST NOT escape to the caller.
4. If `result.ok === true`, `onSuccess` effects run; otherwise `onError` effects run. Adapter
   `result.effects` (trusted adapters only) are merged before local `onSuccess`/`onError` in
   deterministic order.
5. Effects are applied in tier order (§3.2).

Concurrent re-entry of the same node trigger is deduplicated by the runtime by default (one
in-flight invocation per node+trigger); submitters MAY allow explicit re-entry through host
policy. `result.ok === false` with field `errors` is a `validation-error` lifecycle (not a
generic I/O error). Abort/timeout MUST be supported by all adapters; a timed-out action resolves
to `ok: false` with `errorList` code `ACTION_TIMEOUT`. Idempotent retries use `idempotencyKey`
where present.

## 3. Effects

An **effect** is a declarative, deterministic instruction applied after an action result.
Fan-out only through explicit effects.

| `type` | Required | Optional | Meaning |
|---|---|---|---|
| `setValue` | `path`, `value` (value-or-expression) | — | Set a `values` path. |
| `setMeta` | `path`, `meta` (object of JSON values) | — | Merge metadata at a `meta` path. |
| `setError` | `path`, `error` (string or expression) | — | Set a field error message at `values`/form path. |
| `resetForm` | — | `formId`, `scope` | Reset form values to initial state. |
| `refreshDataSource` | `key` | — | Request a DataSource refresh by key. |
| `invalidateKey` | `key` | — | Invalidate a cache/derived key. |
| `toast` | `level` (`info`/`success`/`warning`/`error`), `fallbackMessage` | `messageKey` | Show a toast; `messageKey` is an i18n key, `fallbackMessage` is REQUIRED. |
| `navigate` | `to` | `replace`, `params` | Navigate to a host route/URL target. |
| `closeOverlay` | — | `overlayId` | Close an overlay/dialog. |
| `emit` | `event` | `payload` | Emit a host/domain event. |

`local` action `effects` and `onSuccess`/`onError` lists accept the same effect schemas.

### 3.1 Evaluation

Effect expressions (`setValue.value`, `setError.error`) are evaluated in the action's dispatch
scope (plus `args.result` = the normalized `ActionResult`) at application time. Literal values are
applied as-is. Unknown effect types are invalid (schema).

### 3.2 Tier order

Effects are applied in this tier order regardless of list interleaving, preserving relative order
within each tier:

1. **State mutation** — `setValue`, `setMeta`, `setError`, `resetForm`
2. **Data** — `refreshDataSource`, `invalidateKey`
3. **UI feedback** — `toast`
4. **Navigation/overlay** — `navigate`, `closeOverlay`
5. **Emit** — `emit`

Applying lower tiers first prevents navigation/emit from racing pending state writes. Effect
application is deterministic; a failing effect aborts the remaining effects and reports
`ACTION_EFFECT_FAILED`.

## 4. `ActionResult` and server result domain

Every action path (local, handler, url, model, operation, ref) normalizes to one shape (ADR-018
S2):

```json
{
  "ok": true,
  "status": "success",
  "data": { "id": "..." },
  "message": "optional human message",
  "errors": { "field": "message" },
  "errorList": [ { "code": "ACTION_X", "message": "...", "path": "items[0].price", "field": "price", "severity": "error", "recoverable": false, "details": {} } ],
  "effects": [],
  "meta": { "changed": ["order"], "version": "7", "requestId": "..." }
}
```

- `ok` is authoritative; `status` is a number (HTTP-style from URL adapters) or one of `idle`,
  `loading`, `success`, `error`, `validation-error`.
- `errors` is a field-path -> message(s) convenience map; `errorList` is the canonical structured
  list. `ok === false` with field errors is the `validation-error` phase.
- `meta` carries server result metadata: `changed` (list of changed resource keys), `version`
  (concurrency/row version), `requestId` (correlation). It NEVER carries executable UI effects
  from the server; the host maps domain results to effects explicitly.
- Adapters that throw are normalized to `ok: false` with `errorList` code
  `ACTION_ADAPTER_THREW` (and `ACTION_RESULT_MALFORMED` for a non-object result). Adapters MUST
  NOT include invalidated data values or secrets in messages/details beyond what the host policy
  permits.
- `handler` capability responses, `operation` responses, and model/url adapter responses MUST all
  produce this shape. Domain `data`/`errors`/`meta.changed`/`meta.version` are the contract for
  what changed; UI feedback is expressed as effects.

## 5. DataSource boundary

- Reads are **DataSource** (ADR-002/ADR-018), never actions. A DataSource definition, its
  adapter, cache and loader are host/framework-owned; ui-json refers to data through scope roots
  (`data`, `services`) and action/effect keys (`refreshDataSource`, `invalidateKey`).
- DataSource rows/snapshots provided to a node enter scope as `data.<key>` or `services.<name>`
  and are permission-filtered before evaluation ([expressions-v1.md](expressions-v1.md) §4).
- Cache identity is the DataSource key + host scope (tenant/subject/params); `invalidateKey`
  and `refreshDataSource` use the same key space. ui-json does not redefine caching semantics.
- Loading/error state is host state; it MAY be exposed through `meta` (e.g. `meta.loading`,
  `meta.error`) and rendered by host components. The document does not encode polling/retries.

## 6. Reactive bindings and validation

- `bindings.values`/`bindings.data` seed the reactive store for a subtree; component
  `inputs` and `visible`/`disabled`/`readOnly`/`repeat` re-evaluate when their dependencies in the
  scope change. Reactions are pure expression evaluations (Layer P only).
- State mutation happens only via effects (`setValue`/`setMeta`/`resetForm`) or host input; there
  is no direct assignment from documents or expressions.
- Validation contract: field validation errors are represented as `errors` on the
  `ActionResult`/form state and applied with `setError`; the host validation engine (or
  `validation` config of the host) produces the error keys. ui-json expressions produce messages
  as data; documents do not embed validation logic as executable code.
- Computed derivations MUST be pure and side-effect free; they re-run deterministically from
  scope. Cyclic derivation chains are rejected (`EXPR_CYCLE`).

## 7. Security responsibilities

- UI is not a security boundary; operations and adapters enforce permissions, tenant scoping,
  record rules and field-level checks server-side.
- Expression scope is permission-filtered before evaluation; `args` is host-authorized only.
- Profile capability mismatches, unresolved references, unknown actions and handler misses fail
  loud; the host MUST NOT silently degrade to a hidden/no-op state.
- Diagnostics MUST NOT contain secrets, tokens, PII or evaluated data values; see
  [diagnostics-v1.md](diagnostics-v1.md).

## 8. Conformance

Actions/effects/runtime semantics are covered by the `actions` conformance suite (reserved in
`conformance.schema.json`; fixtures added with the runtime work packages). Profile action lists
are tested by the `profiles` suite. The builtin action/effect vocabulary above is closed in v1;
extending it is an additive change requiring conformance coverage on every required runtime.
