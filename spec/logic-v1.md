# ui-json logic v1

Normative rules for the ui-json logic layer: inline document `logic`, external logic modules
(`uses`), export shapes, positional parameters, op-keyed steps (including bounded loops and
`switch`/`match`), computed calls, returns, limits and diagnostics. Aligned with the locked contract
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §5 (including Amendment 1
A4/A5/A6, Amendment 2 and Amendment 3). Machine-readable wrapper: `logic.schema.json`; the export
shapes are shared with inline logic in `ui-json.schema.json`.

## 1. Layer model

| Layer | Contents | Allowed | Forbidden |
|---|---|---|---|
| **Layer P** | `computed` exports, UI conditions, prop/value expressions, `$for` items/keys/`where` | pure expressions, builtins, computed calls, pure control steps (`if`/`let`/`return`/bounded `forEach`/`for`/`switch`/`match` in `steps` exports) | `callAction`, host I/O, component handles, side effects |
| **Layer H** | `handlers` exports | `if`/`let`/`return`/`callAction` (`operation`, `ref`, `local`), bounded `forEach`/`for`, `switch`/`match`, expressions | direct I/O without `callAction`, component methods/handles, unbounded loops (`while`), `try`/`catch`, `break`/`continue`, `await`, `parallel`/`sequence` |

Logic is data-only. It never holds a component instance, method bag, ref handle or DOM selector and
never calls component methods. Interaction with the UI happens through:

1. **UI → logic:** node events (`args.event`, `args.value`) and scope (`values`, `meta`, `data`,
   `services`, `permissions`, `args`).
2. **logic → UI:** scope/state mutation through effects (`setValue`, `setMeta`, `setError`,
   `resetForm`, `refreshDataSource`, `invalidateKey`, `toast`, `navigate`, `emit`, `focus`,
   `scrollTo`, `measure`) or expression results, after which RenderPlan re-evaluates bound/`$expr`
   props.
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
- `{ "params"?: ["<identifier>", ...], "steps": [<Step>, ...] }` (`steps` non-empty; only pure
  steps: `if`, `let`, `return`, `forEach`, `for`, `switch`, `match`; `callAction` is forbidden)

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
  `validate`, `types`, `object`, `i18n`), scope root (`values`, `meta`, `data`, `services`,
  `permissions`, `args`), or `uses` alias = `LOGIC_NAME_SHADOWED`;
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
- The `sha256` pin is the lowercase hex SHA-256 digest of the UTF-8 bytes of the canonical JSON
  encoding of the resolved module content object: object keys sorted lexicographically at every
  level, array order preserved, `undefined` object members omitted, non-finite numbers serialized
  as `null`, no extra whitespace (for example `{"computed":{},"handlers":{},"version":"1.0.0"}`).
  The TypeScript reference implementation is `hashContent` (`src/runtime/hash.ts`, i.e.
  `canonicalJson` followed by pure-JS SHA-256); `LogicRuntimeOptions.hashContent` allows a host
  to inject an equivalent digest function. A digest that does not match the pin is
  `LOGIC_MODULE_PIN_MISMATCH`.

## 3. Steps (op-keyed, no `kind`)

Each step is an object carrying exactly one op key plus its op-specific fields:

| Step | Shape | Contract |
|---|---|---|
| `if` | `{ "if": <expr>, "then": <Step\|Step[]>, "elif"?: [{ "when": <expr>, "then": <Step\|Step[]> }], "else"?: <Step\|Step[]> }` | boolean condition; lazy top-down; only one branch executes; `elif` non-empty and only with `if`; `else` optional |
| `let` | `{ "let": "<id>", "expr": <expression-typed> }` **or** `{ "let": "<id>", "value": <JSON literal> }` | immutable; exactly one of `expr`/`value`; name unique per lexical scope; reserved names forbidden |
| `return` | `{ "return": <value-or-expression> }` | ends the export with a value; plain strings are literals; use `{ "$expr": ... }` or an AST for expressions |
| `callAction` | `{ "callAction": <ActionDescriptor>, "result"?: "<id>" }` | Layer H only; descriptor `type` MUST be `operation`, `ref` or `local`; `result` binds the `ActionResult` to `args.<result>`; effects run before the binding |
| `forEach` | `{ "forEach": "<itemName>", "in": <expression-typed>, "index"?: "<indexName>", "steps": <Step\|Step[]>, "empty"?: <Step\|Step[]> }` | iterates an array in order; item/index immutable bindings for the loop body; `null` or missing value is `LOGIC_LOOP_NOT_ARRAY`, non-array is `LOGIC_LOOP_NOT_ARRAY`; max 1000 iterations per entry |
| `for` | `{ "for": "<indexName>", "from": <integer or expression-typed>, "to": <integer or expression-typed>, "step"?: <integer or expression-typed>, "steps": <Step\|Step[]>, "empty"?: <Step\|Step[]> }` | half-open integer range `[from, to)` with step (default `1`, non-zero, may be negative); non-integer/zero step is `LOGIC_LOOP_INVALID_RANGE`; iteration count > 1000 checked before running is `LOGIC_LOOP_LIMIT_EXCEEDED`; `empty` runs once when count is 0 |
| `switch` | `{ "switch": <expression-typed>, "cases": [{ "when": <value-or-expression>, "then": <Step\|Step[]> }, ...], "default"?: <Step\|Step[]> }` | evaluates the subject once; non-empty `cases`; compares each `when` with expression equality (`==`); first match executes its `then` only (no fallthrough); `default` runs when none match |
| `match` | `{ "match": [{ "when": <expressionOrBoolean>, "then": <Step\|Step[]> }, ...], "default"?: <Step\|Step[]> }` | non-empty predicate case array evaluated top-down; first `when` evaluating `true` executes its `then` only; non-boolean `when` is `LOGIC_CONDITION_NOT_BOOLEAN`; `default` runs when none match |

Step rules:

- `then`, `elif[].then`, `else`, loop `steps`/`empty`, `cases[].then`, `match[].then` and `default`
  accept one step or a non-empty step array.
- `let` names are immutable per lexical scope; duplicate declaration in one scope or shadowing a
  reserved/parameter/builtin name is `LOGIC_NAME_SHADOWED`/`LOGIC_NAME_DUPLICATE`. Loop bindings
  (`forEach` item/index, `for` index) are immutable per iteration; they shadow outer bindings
  inside the loop body scope and are restored after the loop exits. `return` inside a loop ends
  the export immediately.
- `if`/`elif`/`match.when` conditions MUST evaluate to booleans; a non-boolean is
  `LOGIC_CONDITION_NOT_BOOLEAN`. `switch.cases[].when` uses expression equality and may be any
  value/expression.
- `return` is `value-or-expression`: a JSON literal (string, number, boolean, null, object, array)
  or a `$expr`/`$literal` wrapper (bare AST is not valid in a value position).
- `callAction.input` follows the target contract (`spec/data-v1.md` §5): `operation`/`local` use a
  payload object; `ref` follows the A6 arity rule. `effect`-only `local` actions are valid in
  reusable handlers. `callAction` descriptor may declare `onStart`/`onSettled` effect arrays per
  `spec/runtime-v1.md` §2.3; they execute around the action with `args.result` for `onSettled`.
- **Bounded loops:** `forEach`/`for` are the only loop constructs. Each entry is bounded to at
  most **1000 iterations** (`LOGIC_LOOP_LIMIT_EXCEEDED`); range iteration count is validated before
  the first iteration; loop iteration bodies consume the shared 10,000-step budget
  (`LOGIC_STEP_BUDGET_EXCEEDED`); nested loops count nesting depth against the 64-step depth limit
  (`LOGIC_DEPTH_EXCEEDED`). There is no early loop escape: `break`/`continue` are permanent
  non-goals, and `return` ends the export.
- **Permanent non-goals / forbidden step keys/constructs:** `while`, `try`, `catch`, `break`,
  `continue`, `await`, `parallel`, `sequence`, `class`, `eval`, discard `expr`, `kind`, `body`.
  Error/result handling is expressed with `if` over `ActionResult.ok`; there is no unbounded loop
  or exception control-flow escape hatch. Use of a forbidden construct is
  `LOGIC_FORBIDDEN_CONSTRUCT` / `LOGIC_STATEMENT_NOT_ALLOWED`; unknown step keys are schema-rejected
  (`LOGIC_SCHEMA_INVALID`).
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

Example bounded loops and switch/match:

```json
{
  "params": ["lines", "total"],
  "steps": [
    {
      "forEach": "line",
      "index": "i",
      "in": "args.lines",
      "steps": [
        { "let": "lineTotal", "expr": "args.line.price * args.line.qty" },
        { "if": "args.lineTotal < 0", "then": { "return": null } }
      ]
    },
    {
      "for": "n",
      "from": 0,
      "to": { "$expr": "args.lines.length" },
      "steps": [
        { "if": "args.lines[args.n].qty < 0", "then": { "return": null } }
      ]
    },
    {
      "switch": "args.total",
      "cases": [
        { "when": 0, "then": { "return": "empty" } },
        { "when": { "$expr": "args.total < 0" }, "then": { "return": "credit" } }
      ],
      "default": { "return": "normal" }
    },
    {
      "match": [
        { "when": "isGreater(args.total, 1000)", "then": { "return": "large" } }
      ],
      "default": { "return": "small" }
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
| `LOGIC_FORBIDDEN_CONSTRUCT` | forbidden construct (`while`/`try`/`await`/`break`/`continue`/`eval`/etc.) |
| `LOGIC_NAME_DUPLICATE` | duplicate export, param or let/loop binding name |
| `LOGIC_NAME_SHADOWED` | name shadows builtin/namespace/root/alias/reserved `args` name |
| `LOGIC_ARITY_MISMATCH` | computed/handler call or `input` key count mismatch |
| `LOGIC_REF_UNRESOLVED` | `ref`/`uses` export cannot be resolved |
| `LOGIC_REF_MISSING` | missing module export or module |
| `LOGIC_REF_KIND_MISMATCH` | calling a pure computed as handler or a handler in Layer P |
| `LOGIC_CALLACTION_ACTION_INVALID` | `callAction` with `model`/`url`/`handler`/`command` or inside a computed |
| `LOGIC_MODULE_PIN_MISMATCH` | `uses` version/sha256 mismatch for a cross-module import |
| `LOGIC_CONDITION_NOT_BOOLEAN` | `if`/`elif`/`match.when` condition evaluates to non-boolean |
| `LOGIC_LOOP_NOT_ARRAY` | `forEach.in` evaluates to a non-array value (runtime) |
| `LOGIC_LOOP_INVALID_RANGE` | `for` from/to/step non-integer, zero step, or invalid range (runtime) |
| `LOGIC_LOOP_LIMIT_EXCEEDED` | `forEach`/`for` would exceed 1000 iterations (runtime) |
| `LOGIC_DEPTH_EXCEEDED` | statement depth > 64 |
| `LOGIC_STEP_BUDGET_EXCEEDED` | step budget > 10,000 |
| `LOGIC_EVAL_FAILED` | runtime logic evaluation failure not covered by an `EXPR_*` code |
| `EXPR_CYCLE` | direct/indirect computed recursion |

## 5. Limits

| Limit | Value | Code |
|---|---|---|
| Statement depth (including nested loops/branches/switch/match) | 64 | `LOGIC_DEPTH_EXCEEDED` |
| Steps per evaluation (every executed step, including loop iteration bodies) | 10,000 | `LOGIC_STEP_BUDGET_EXCEEDED` |
| Iterations per single `forEach`/`for` entry | 1,000 | `LOGIC_LOOP_LIMIT_EXCEEDED` |
| Expression depth/steps inside logic | 64 / 10,000 | `EXPR_DEPTH_EXCEEDED` / `EXPR_STEP_BUDGET_EXCEEDED` |
| `let`/loop bindings per lexical scope | 256 | `LOGIC_DEPTH_EXCEEDED` (scope size bound) |

Limits are checked deterministically before or at execution; an exceeded limit is a fail-loud
error and never a silent truncation. Nested loop executions share the 10,000-step budget: outer
and inner iterations each execute body steps that count against the budget.

## 6. Removed surface and permanent non-goals

The legacy logic surface is removed and rejected: export `kind`, `body`, `exports`, `returns`,
top-level `kind`/`body` on steps, computed descriptor wrappers, and the old handler-only shape.
Mentions here are explicit rejections, not valid syntax.

Permanent non-goals (with design reason): `while`/unbounded loops and recursion are rejected to keep
evaluation terminating under the deterministic step budget; imperative statements, exceptions
(`try`/`catch`/throw), `await`/promises, `parallel`/`sequence`, `class`, and `eval` are rejected
because logic is data-only pure/action-dispatch code; the expression language remains synchronous
(host async work is modeled through actions/commands and async route guards). No extension point
may reintroduce these constructs.
