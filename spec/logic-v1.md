# ui-json logic v1

Normative rules for the declarative logic layer: Layer P (pure) and Layer H (handlers), inline
`logic` blocks and external logic modules, reference resolution and execution limits. Logic is
part of the ui-json language; it is not JavaScript and has no host globals, I/O or `eval`.

Schema: [`../schema/v1/logic.schema.json`](../schema/v1/logic.schema.json) (external module) and
`$defs.inlineLogic`, `$defs.pureStatement`, `$defs.handlerStatement` in
[`../schema/v1/ui-json.schema.json`](../schema/v1/ui-json.schema.json).

## 1. Layers

| Layer | Export kind | Purpose | Runs on |
|---|---|---|---|
| **Layer P** (pure) | `"pure"` | Derived values: bindings, `visible`/`disabled`/`readOnly`, repeat, input payloads, validation messages. | `web`, `web-ssr`, `flutter` (all runtimes). |
| **Layer H** (handler) | `"handler"` | Event/flow orchestration: sequential `callAction` to declared operations/capabilities, computes values, returns a result. | Interactive runtimes only (`web`, `flutter`). `web-ssr` MUST NOT execute handlers. |

Hard rules (ADR-025 D18–D21):

- Layer P MUST NOT call actions/operations, read ambient state, or perform I/O.
- Layer H MAY perform I/O only through `callAction` with an `operation` or `ref` action descriptor
  (see §5.5). Every called name is static and allowlisted/permission-filtered by the host.
- A binding/computed/visible/repeat/input expression MUST reference Layer P only; node `actions`
  and `callAction.ref` MUST reference Layer H (`ref`) or declared operations (`operation`).
- Kind mismatch is a validation error (`LOGIC_REF_KIND_MISMATCH`), never a runtime fallback.

## 2. External logic module (`logic/**/*.json`)

An external logic module is a JSON object with only (path-identified — there is **no** `id` field;
its identity is its file path under the module's `logic/` folder, e.g.
`logic/order-rules.json` is referenced as `order-rules` and the `logic/` folder is implied by
host convention, with optional `logic@` keyword accepted in `uses.path`):

| Field | Required | Rule |
|---|---|---|
| `version` | yes | Semver `MAJOR.MINOR.PATCH[-pre][+build]`. Artifact metadata, **not** a schema marker. |
| `label` | no | string |
| `description` | no | string |
| `deprecated` | no | boolean. Deprecated modules still resolve; consumers SHOULD migrate. |
| `exports` | yes | Object with at least one entry; keys are export names `^[a-zA-Z_][a-zA-Z0-9_]*$`, excluding reserved names (`eval`, `Function`, `setTimeout`, `setInterval`, `setImmediate`, `require`, `process`, `globalThis`, `window`, `document`, `fetch`, `constructor`, `__proto__`, `prototype`, `reflect`). |

Each export is one of:

```json
{ "kind": "pure", "params": ["line"], "returns": "number", "body": [ ... ] }
{ "kind": "handler", "params": ["draft"], "returns": "object", "body": [ ... ] }
```

- `kind` REQUIRED: `"pure"` or `"handler"`.
- `params` optional: ordered array of unique identifiers; bound as `args.<param>` (§6).
- `returns` optional: one of the type names in language-v1 §1.1. Documentation/static-check hint
  in v1; the runtime does not coerce values to it.
- `body` REQUIRED, non-empty array of statements of the layer's restricted statement set (§4).

No `$schema`/`schema_version`/`specVersion`/`profile` fields are allowed anywhere in the module.
No code strings, URLs or `import` constructs exist in the format.

## 3. Inline logic (`logic` in a ui-json document)

```json
{
  "computed": {
    "lineTotal": { "params": ["line"], "returns": "number", "body": [ ...pure statements... ] }
  },
  "handlers": {
    "submitOrder": { "params": ["form"], "returns": "object", "body": [ ...handler statements... ] }
  }
}
```

- At least one of `computed`/`handlers` MUST be present when `logic` is present; each present map
  MUST have at least one entry.
- Inline `computed` entries are pure exports; inline `handlers` entries are handler exports. The
  inline entries do not carry a `kind` field (the map determines the layer).
- Inline `computed` and `handlers` share one export namespace: the same name in both maps is
  `LOGIC_NAME_DUPLICATE`.
- Inline export names MUST NOT equal any `uses` alias in the same document
  (`LOGIC_NAME_SHADOWED`).

## 4. Statements

No other statement kind exists; unknown kinds are structurally invalid. Layer P permits
`let`, `if`, `return`, `expr` (and `if` nested bodies). Layer H permits the same plus
`callAction`. `callAction` in a pure export/computed body is structurally invalid.

| Statement | Format | Rules |
|---|---|---|
| `let` | `{ "kind": "let", "name": "<id>", "value": <expr> }` | Binds an immutable local `args.<name>`. `value` is evaluated immediately. The same name MUST NOT be bound twice in the same lexical scope (`LOGIC_NAME_DUPLICATE`). There is no assignment statement: mutation is impossible by construction. |
| `if` | `{ "kind": "if", "test": <expr>, "then": [<stmt>...], "else": [<stmt>...] }` | `test` MUST evaluate to boolean. `else` is optional. Each branch is a new lexical block for `let`. |
| `return` | `{ "kind": "return", "value": <expr> }` | Ends the export and returns the evaluated value. Falling off the end of the body returns `null`; `return` is not required on all paths. |
| `expr` | `{ "kind": "expr", "value": <expr> }` | Evaluates a pure expression and discards the value (diagnostics/debug). |
| `callAction` | `{ "kind": "callAction", "action": <action>, "result": "<id>" }` **(Layer H only)** | Invokes an `operation` or `ref` action descriptor sequentially; binds the normalized `ActionResult` to `args.<result>` (`result` optional, identifier). `input` (optional, value-or-expression) is passed to the action as its input/payload. |

`callAction` action restriction: `action.type` MUST be `"operation"` or `"ref"`; any other action
type is `LOGIC_CALLACTION_ACTION_INVALID`. Effects (`onSuccess`/`onError`) on the descriptor run
through the ActionRunner ([runtime-v1.md](runtime-v1.md)) before the statement returns; the
statement then binds the normalized `ActionResult`. `action.type = "ref"` MUST resolve to a
Layer H (`handler`) export (`LOGIC_REF_KIND_MISMATCH` otherwise).

### 4.1 Forbidden constructs (v1)

The following are explicitly NOT part of the language and MUST be rejected (unknown statement
kind → structural schema error; semantic validators report `LOGIC_STATEMENT_NOT_ALLOWED` /
`LOGIC_FORBIDDEN_CONSTRUCT`):

`while`, `for`/bounded `for` (deferred), `class`, `new`/prototype access, `try`/`catch`/`throw`,
`eval`, `new Function`, `import`, `require`, `fetch`/network, filesystem, timers, `switch`,
recursion (cyclic computed/export references → `EXPR_CYCLE`), assignment/mutation statements.
Error handling is result-driven: action failures return an `ActionResult` with `ok: false` and
errors; branch on it with `if`.

Loop policy (v1): there is no loop statement at all. `for` (including bounded `for`) is
explicitly deferred to a later edition after ADR-025 D20 review; it is not part of v1 and is
rejected as an unknown statement kind (`LOGIC_FORBIDDEN_CONSTRUCT`/structural schema error). This
does not reintroduce arbitrary iteration: UI list iteration is the bounded `repeat` directive
(max 1000 items, [language-v1.md](language-v1.md) §4.2) and logic is straight-line/`if`-branching
only. Determinism and step budgets still apply.

## 5. References and resolution

### 5.1 `uses` map

```json
"uses": {
  "rules": { "path": "order-rules" },
  "crmPricing": { "path": "crm::pricing", "version": "1.4.0", "sha256": "<64 lowercase hex>" }
}
```

| Field | Rule |
|---|---|
| key (alias) | `^[a-z][a-zA-Z0-9]*$`; MUST NOT be a scope root (`values`/`meta`/`data`/`services`/`permissions`/`args`), a builtin namespace (`math`/`string`/`array`/`date`/`format`/`validate`), or a reserved name. Enforced by schema. |
| `path` | `[<module>::][logic@]<relative>` where `<relative>` is `[a-z0-9][a-z0-9/_-]*`. Local paths are relative to the module's `logic/` folder with no `.json` extension and no `..`. `logic@` is an optional explicit folder keyword (equivalent to no prefix in v1). `module::` selects another module. |
| `version` | Semver. **REQUIRED** when `path` contains `module::` (cross-module); optional for local paths but validated when present. |
| `sha256` | 64 lowercase hex chars. **REQUIRED** for cross-module references; optional for local paths but validated when present. |

Resolution is compile/validate-time and fail-loud. No URL fetch, no dynamic import, no implicit
search path beyond the host module resolution for `module::`.

### 5.2 Reference forms

| Form | Where | Resolves to |
|---|---|---|
| `<alias>.<export>` in `call.fn` | expressions, pure context | external pure export |
| `<alias>.<export>` in `{ "type": "ref", "ref": "..." }` or `callAction.ref` | handler context | external handler export |
| `<name>` in `call.fn` | expressions | inline `logic.computed.<name>` (Layer P) |
| `<name>` in `{ "type": "ref", "ref": "..." }` or `callAction.ref` | handler context | inline `logic.handlers.<name>` (Layer H) |

Failure codes:

- export/module not found, or reference not declared → `LOGIC_REF_UNRESOLVED`;
- resolved export has the wrong layer kind → `LOGIC_REF_KIND_MISMATCH`;
- static argument count differs from the resolved export's `params` length → `LOGIC_ARITY_MISMATCH`;
- inline export collides with a `uses` alias → `LOGIC_NAME_SHADOWED`;
- duplicate export/local names in one scope → `LOGIC_NAME_DUPLICATE`.

### 5.3 External pin verification

When a `uses` entry carries `version`/`sha256`, the host MUST verify the resolved module's
`version` equals the pin and the SHA-256 of the module file bytes equals `sha256`; mismatch is
`LOGIC_MODULE_PIN_MISMATCH`. Cross-module references without both pins are rejected by JSON
Schema (`usesEntry` conditional). Pin verification is fail-loud; no fallback to "latest".

## 6. Scope and naming inside logic

- Export `params` bind positionally to `args.<param>` in declaration order. A call with the wrong
  argument count is `LOGIC_ARITY_MISMATCH` (checked statically when the callee is resolved).
- `let` and `callAction.result` names bind immutable entries in `args.<name>` in the current
  lexical scope (visible to later statements and nested blocks; not before declaration, not
  outside the defining block after an `if`).
- Local names (params, `let`, `result`) MUST NOT be a scope root or sigil (`values`, `meta`,
  `data`, `services`, `permissions`, `args`, `$self`, `$parent`, `$root`, `$index`) or reserved
  name (`LOGIC_NAME_SHADOWED`), and MUST NOT repeat in the same lexical scope
  (`LOGIC_NAME_DUPLICATE`).
- The expression scope roots are the same as [expressions-v1.md](expressions-v1.md) §2; logic sees
  the scope it is called with plus these `args` bindings. Layer P MUST NOT read permission-denied
  paths; the same permission rules apply.
- Inputs (`args.<inputName>` at the document root) are also in `args`; logic MUST NOT bind locals
  that collide with them (`LOGIC_NAME_DUPLICATE`).

## 7. Determinism, time, locale and I/O

- Layer P is deterministic: given the same scope, injected clock and injected locale, evaluation
  is byte-identical. There is no randomness.
- Clock: the only time source is the host-injected clock used by `date.now`. No host clock reads.
- Locale/timezone: always explicit arguments ([expressions-v1.md](expressions-v1.md) §8).
- Layer P has no I/O.
- Layer H has no direct I/O either: every side effect goes through `callAction` (`operation` or
  `ref` descriptors), whose effects are applied by the ActionRunner
  ([runtime-v1.md](runtime-v1.md)). Hosts enforce operation allowlists and permission checks per
  call; names are static, never computed.
- SSR (`web-ssr`) MUST NOT execute Layer H; documents with handlers or handler actions fail
  capability validation (`PROFILE_LAYER_H_UNSUPPORTED`).

## 8. Errors and limits

| Guard | Value | Code |
|---|---|---|
| Statement nesting depth (nested `if`/blocks) | 64 | `LOGIC_DEPTH_EXCEEDED` |
| Statement/expression steps per export evaluation | 10,000 | `LOGIC_STEP_BUDGET_EXCEEDED` |
| Cyclic export references | — | `EXPR_CYCLE` |

- Any expression error inside logic aborts the export and propagates its canonical `EXPR_*` code
  (lifted as a diagnostic on the calling node). Evaluators MUST NOT swallow errors or return
  partial values.
- An export evaluation failure caused by the host/runtime (not an expression error) is
  `LOGIC_EVAL_FAILED`.
- `callAction` failures do NOT throw; they produce `ActionResult { ok: false, errorList, ... }`
  bound as the result (see [runtime-v1.md](runtime-v1.md)). No try/catch exists.
- Limiting is fail-loud: no partial evaluation results are returned.

## 9. Diagnostics for logic

| Code | Meaning |
|---|---|
| `LOGIC_SCHEMA_INVALID` | Structural validation failure against `logic.schema.json` / inline logic schema. |
| `LOGIC_REF_UNRESOLVED` | Alias/export/reference target does not exist. |
| `LOGIC_REF_KIND_MISMATCH` | Reference layer kind (pure vs handler) does not match the use site. |
| `LOGIC_NAME_SHADOWED` | Name collides with a `uses` alias, scope root, sigil, reserved name or input. |
| `LOGIC_NAME_DUPLICATE` | Duplicate export/local name in one namespace/scope. |
| `LOGIC_ARITY_MISMATCH` | Static call argument count differs from export `params` length. |
| `LOGIC_STATEMENT_NOT_ALLOWED` | Layer-valid statement not permitted in this context (e.g. `callAction` in Layer P). |
| `LOGIC_FORBIDDEN_CONSTRUCT` | Explicitly forbidden construct in §4.1. |
| `LOGIC_CALLACTION_ACTION_INVALID` | `callAction.action.type` is not `operation` or `ref`. |
| `LOGIC_MODULE_PIN_MISMATCH` | Resolved module version/sha256 differs from `uses` pin. |
| `LOGIC_DEPTH_EXCEEDED` | Statement nesting depth > 64. |
| `LOGIC_STEP_BUDGET_EXCEEDED` | Steps > 10,000. |
| `LOGIC_EVAL_FAILED` | Host/runtime evaluation failure. |
