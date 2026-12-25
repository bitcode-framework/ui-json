# ui-json logic v1

Normative rules for the ui-json logic layer: inline document `logic`, external logic modules
(`uses`), export shapes, positional parameters, op-keyed steps, computed calls, returns, limits and
diagnostics. Aligned with the locked contract
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §5 (including Amendment 1 A4/A5/A6
and Amendment 2). Machine-readable wrapper: `logic.schema.json`; the export shapes are shared with
inline logic in `ui-json.schema.json`.

## 1. Layer model

| Layer | Contents | Allowed | Forbidden |
|---|---|---|---|
| **Layer P** | `computed` exports, UI conditions, prop/value expressions, `$for` items/keys | pure expressions, builtins, computed calls | `callAction`, host I/O, component handles, side effects |
| **Layer H** | `handlers` exports | `if`/`let`/`return`/`callAction` (`operation`, `ref`, `local`), expressions | direct I/O without `callAction`, component methods/handles |

Logic is data-only. It never holds a component instance, method bag, ref handle or DOM selector and
never calls component methods. Interaction with the UI happens through:

1. **UI → logic:** node events (`args.event`, `args.value`) and scope (`values`, `meta`, `data`,
   `services`, `permissions`, `args`).
2. **logic → UI:** scope/state mutation through effects (`setValue`, `setMeta`, `setError`,
   `resetForm`, `refreshDataSource`, `invalidateKey`, `toast`, `navigate`, `emit`) or expression
   results, after which RenderPlan re-evaluates bound/`$expr` props.
3. **Handler data boundary:** explicit `params` and return values (`ActionResult { ok: true, data }`).

`services.*` is a read-only value snapshot. Typed component commands are invoked only by the
`command` action declared in documents (see `spec/components-v1.md` / `spec/runtime-v1.md`); they
are never callable from expressions or `callAction`.

## 2. Shapes (inline and external share one export shape)

Inline document `logic`:

```json
{
  "computed": {
    "lineSubtotal": { "params": ["line"], "expr": "args.line.price * args.line.qty" }
  },
  "handlers": {
    "submitOrder": {
      "params": ["draft"],
      "steps": [
        { "if": "isEmpty(args.draft)", "then": { "return": null } },
        {
          "callAction": { "type": "operation", "name": "sales.placeOrder", "input": { "$expr": "args.draft" } },
          "result": "placed"
        },
        { "return": { "$expr": "args.placed" } }
      ]
    }
  }
}
```

External logic module (`logic/**/*.json`):

```json
{
  "version": "1.0.0",
  "label": "Sales order logic",
  "description": "Computed helpers and order handlers.",
  "computed": {},
  "handlers": {}
}
```

### 2.1 `computed` (Layer P)

A computed export is exactly one of:

- `{ "params"?: ["<identifier>", ...], "expr": <expression-typed> }`
- `{ "params"?: ["<identifier>", ...], "steps": [<Step>, ...] }` (`steps` non-empty)

`expr` and `steps` are mutually exclusive (schema `oneOf`). Computed exports are pure and may call
other computed exports but never `callAction`.

### 2.2 `handlers` (Layer H)

A handler export is `{ "params"?: ["<identifier>", ...], "steps": [<Step>, ...] }` (`steps`
non-empty). Falling off the end without `return` resolves to `null`. A handler `return` value is
normalized into `ActionResult { ok: true, data: <return> }`; expression errors propagate as
`EXPR_*` errors, never as `ok: false`.

### 2.3 `params`

- `params` is an array of unique positional identifier names bound to `args.<name>`.
- There are no type descriptors on params; arity and argument types are checked statically at call
  sites and at runtime where dynamic.
- Names `event`, `value`, `result`, `route` are reserved in `args` and forbidden
  (`LOGIC_NAME_SHADOWED`). Names must not shadow a builtin, builtin namespace, scope root or
  `uses` alias.
- There is no `returns`, `kind`, `body` or `exports` field. The old export descriptor shape is
  removed.

### 2.4 Namespaces

Inline `computed` and `handlers` names share one namespace (`^[a-zA-Z_][a-zA-Z0-9_]*$`):

- duplicate names (within or across the two maps) = `LOGIC_NAME_DUPLICATE`;
- a name shadowing a builtin, builtin namespace (`math`, `string`, `array`, `date`, `format`,
  `validate`, `types`), scope root (`values`, `meta`, `data`, `services`, `permissions`, `args`),
  or `uses` alias = `LOGIC_NAME_SHADOWED`;
- computed calls use `<name>(...)` for inline exports and `<alias>.<export>(...)` for `uses`
  modules. Arguments map positionally to `params`. Wrong arity is `LOGIC_ARITY_MISMATCH`; direct or
  indirect recursion is `EXPR_CYCLE`.

### 2.5 External module root

| Field | Required | Contract |
|---|---|---|
| `version` | yes | semver string (module metadata, not a schema marker) |
| `label` | no | human label |
| `description` | no | human note |
| `deprecated` | no | boolean |
| `computed` | conditional | computed map (at least one of `computed`/`handlers` required) |
| `handlers` | conditional | handler map |

Forbidden root fields: `exported`, `exports`, `kind`, `body`, `$schema`, `schema_version`,
`specVersion`, `profile`.

### 2.6 `uses`

`uses` is a document map from alias (`^[a-z][a-zA-Z0-9]*$`) to
`{ "path": "[<module>::][logic@]<relative>", "version"?: "<semver>", "sha256"?: "<64 hex>" }`.

- For cross-module paths (`<module>::...`), `version` and `sha256` are REQUIRED.
- For local paths they are optional but validated when present (`sha256` must be 64 lowercase hex).
- Resolution is compile-time and fail-loud; unresolved modules/exports are `LOGIC_REF_UNRESOLVED`
  or `LOGIC_REF_MISSING`.
- Aliases are part of the shadowing namespace: a logic export or value name may not shadow an
  alias.
- A module pin mismatch (`LOGIC_MODULE_PIN_MISMATCH`) is a hard compile error.

## 3. Steps (op-keyed, no `kind`)

Each step is an object carrying exactly one op key plus its op-specific fields:

| Step | Shape | Contract |
|---|---|---|
| `if` | `{ "if": <expr>, "then": <Step\|Step[]>, "elif"?: [{ "when": <expr>, "then": <Step\|Step[]> }], "else"?: <Step\|Step[]> }` | boolean condition; lazy top-down; only one branch executes; `elif` non-empty and only with `if`; `else` optional |
| `let` | `{ "let": "<id>", "expr": <expression-typed> }` **or** `{ "let": "<id>", "value": <JSON literal> }` | immutable; exactly one of `expr`/`value`; name unique per lexical scope; reserved names forbidden |
| `return` | `{ "return": <value-or-expression> }` | ends the export with a value; plain strings are literals; use `{ "$expr": ... }` or an AST for expressions |
| `callAction` | `{ "callAction": <ActionDescriptor>, "result"?: "<id>" }` | Layer H only; descriptor `type` MUST be `operation`, `ref` or `local`; `result` binds the `ActionResult` to `args.<result>`; effects run before the binding |

Step rules:

- `then`, `elif[].then` and `else` accept one step or a non-empty step array.
- `let` names are immutable per lexical scope; duplicate declaration in one scope or shadowing a
  reserved/parameter/builtin name is `LOGIC_NAME_SHADOWED`/`LOGIC_NAME_DUPLICATE`.
- `return` is `value-or-expression`: a JSON literal (string, number, boolean, null, object, array)
  or a `$expr`/`$literal` wrapper (bare AST is not valid in a value position).
- `callAction.input` follows the target contract (`spec/data-v1.md` §5): `operation`/`local` use a
  payload object; `ref` follows the A6 arity rule. `effect`-only `local` actions are valid in
  reusable handlers.
- **Forbidden step keys/constructs:** `expr` (discard), `kind`, `body`, `for`, `while`, `switch`,
  `match`, `try`, `catch`, `break`, `continue`, `await`, `parallel`, `sequence`, `class`, `eval`.
  Error/result handling is expressed with `if` over `ActionResult.ok`; there is no control-flow
  escape hatch. Use of a forbidden construct or unknown step key is `LOGIC_FORBIDDEN_CONSTRUCT` /
  `LOGIC_STATEMENT_NOT_ALLOWED` (schema rejects unknown keys as `LOGIC_SCHEMA_INVALID`).
- `callAction` inside a `computed` export is `LOGIC_CALLACTION_ACTION_INVALID` / Layer violation.

Example `if`/`elif`/`else`:

```json
{
  "params": ["score"],
  "steps": [
    {
      "if": "args.score >= 90",
      "then": { "return": "A" },
      "elif": [
        { "when": "args.score >= 80", "then": { "return": "B" } },
        { "when": "args.score >= 70", "then": { "return": "C" } }
      ],
      "else": { "return": "F" }
    }
  ]
}
```

## 4. Result normalization and errors

- Handler return → `ActionResult { ok: true, data: <return> }`; falling off the end → `ok: true,
  data: null`.
- `callAction` binds the target's normalized `ActionResult` to `args.<result>` before the next step
  runs; `onSuccess`/`onError` effects of the descriptor run before the binding.
- Expression failures are fail-loud `EXPR_*` errors, never `ok: false`.
- Action dispatch stops at the first `ok === false` result.

Diagnostics owned by logic (static unless noted):

| Code | Trigger |
|---|---|
| `LOGIC_SCHEMA_INVALID` | module/export/step shape does not match the schema |
| `LOGIC_STATEMENT_NOT_ALLOWED` | unrecognized or forbidden step |
| `LOGIC_FORBIDDEN_CONSTRUCT` | forbidden construct (loop/switch/try/await/eval/etc.) |
| `LOGIC_NAME_DUPLICATE` | duplicate export, param or let name |
| `LOGIC_NAME_SHADOWED` | name shadows builtin/namespace/root/alias/reserved `args` name |
| `LOGIC_ARITY_MISMATCH` | computed/handler call or `input` key count mismatch |
| `LOGIC_REF_UNRESOLVED` | `ref`/`uses` export cannot be resolved |
| `LOGIC_REF_MISSING` | missing module export or module |
| `LOGIC_REF_KIND_MISMATCH` | calling a pure computed as handler or a handler in Layer P |
| `LOGIC_CALLACTION_ACTION_INVALID` | `callAction` with `model`/`url`/`handler`/`command` or inside a computed |
| `LOGIC_MODULE_PIN_MISMATCH` | `uses` version/sha256 mismatch for a cross-module import |
| `LOGIC_DEPTH_EXCEEDED` | statement depth > 64 |
| `LOGIC_STEP_BUDGET_EXCEEDED` | step budget > 10,000 |
| `LOGIC_EVAL_FAILED` | runtime logic evaluation failure not covered by an `EXPR_*` code |
| `EXPR_CYCLE` | direct/indirect computed recursion |

## 5. Limits

| Limit | Value | Code |
|---|---|---|
| Statement depth | 64 | `LOGIC_DEPTH_EXCEEDED` |
| Steps per evaluation | 10,000 | `LOGIC_STEP_BUDGET_EXCEEDED` |
| Expression depth/steps inside logic | 64 / 10,000 | `EXPR_DEPTH_EXCEEDED` / `EXPR_STEP_BUDGET_EXCEEDED` |

## 6. Removed surface

The legacy logic surface is removed and rejected: export `kind`, `body`, `exports`, `returns`,
top-level `kind`/`body` on steps, computed descriptor wrappers, and the old handler-only shape.
Mentions here are explicit rejections, not valid syntax.
