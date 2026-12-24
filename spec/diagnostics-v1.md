# ui-json diagnostics v1

Normative diagnostic shape, code ownership, stable paths and redaction rules. Diagnostics are the
only error surface of a conforming implementation: no silent failures, no partial results, no
swallowed errors.

## 1. Diagnostic object

```json
{
  "code": "PROFILE_RAWHTML_UNSUPPORTED",
  "message": "rawHtml requires capabilities.rawHtml: true (profile web-ssr).",
  "severity": "error",
  "source": "profile",
  "path": "blocks[0].blockId",
  "nodePath": "op.args[1]",
  "suggestions": ["ui.text"]
}
```

| Field | Required | Rule |
|---|---|---|
| `code` | yes | Stable identifier matching `^[A-Z][A-Z0-9_]+$`, owned per §2. |
| `message` | yes | Human-readable, English by default (hosts MAY localize by code; the message is never parsed). |
| `severity` | yes | `error` or `warning`. Errors abort the operation; warnings do not. |
| `source` | no | `language`, `expression`, `logic`, `profile`, `runtime`. |
| `path` | no | Dotted artifact path to the offending location, e.g. `blocks[0].children[1].repeat.items`, `actions.submit.onSuccess[0].path`. |
| `nodePath` | no | Dotted path to an expression AST node, e.g. `op.args[1].call` (same convention as `ExpressionError.nodePath`). |
| `suggestions` | no | Top-K similar names for typo diagnostics (e.g. unknown block/function/export names). |

Expression errors lifted into diagnostics keep their canonical `code`, `message`, `nodePath`,
`path` and `suggestions` unchanged ([expressions-v1.md](expressions-v1.md) §9). The diagnostic
object in a RenderPlan (`$defs.diagnostic` in `render-plan.schema.json`) has exactly this shape.

## 2. Code prefix ownership

| Prefix | Owner | Notes |
|---|---|---|
| `EXPR_*` | ui-json expressions | Existing `@bitcode/ui-schema` vocabulary preserved verbatim (14 codes). |
| `UI_*` | ui-json language/document | Structural and document-semantics codes. |
| `LOGIC_*` | ui-json logic layer | Reference, naming, statement and budget codes. |
| `PROFILE_*` | ui-json profiles | Capability manifest and capability-mismatch codes. |
| `BLOCK_*`, `ACTION_*` | Host contract (ADR-017/ADR-018), not owned here | May be propagated verbatim in RenderPlan diagnostics (e.g. `BLOCK_ENTRY_NOT_FOUND`, `ACTION_HANDLER_MISSING`, `ACTION_TIMEOUT`, `ACTION_ADAPTER_THREW`, `ACTION_RESULT_MALFORMED`, `ACTION_EFFECT_FAILED`). |

RenderPlan diagnostics accept `EXPR`, `UI`, `LOGIC`, `PROFILE`, `BLOCK`, `ACTION` prefixes; the
ui-json specification itself only defines the first four families. New ui-json families require a
new edition; codes are never reused for different meanings and never renamed (deprecate only).

## 3. `EXPR_*` (14 codes — canonical)

| Code | Trigger |
|---|---|
| `EXPR_PATH_MISSING` | Valid, authorized path does not exist / traverses null or primitive. |
| `EXPR_PATH_UNAUTHORIZED` | Path reads a permission-denied `values`/`data`/`services` entry. |
| `EXPR_PATH_MALFORMED` | Path violates the grammar. |
| `EXPR_OP_ARITY` | Unknown operator or wrong arity. |
| `EXPR_OP_TYPE` | Operand type mismatch (including non-boolean boolean contexts). |
| `EXPR_OP_DIV_ZERO` | Division by zero. |
| `EXPR_CALL_UNKNOWN_FN` | Function does not resolve (including forbidden/reserved names). |
| `EXPR_CALL_FN_PLATFORM` | Function is host/platform-only and cannot be called from a document. |
| `EXPR_CALL_ARG_TYPE` | Builtin/export call argument type or count mismatch at evaluation. |
| `EXPR_LITERAL_INVALID` | Literal value missing or not a JSON primitive. |
| `EXPR_NODE_INVALID` | Node not an object, missing/unknown `kind`, malformed `fn`. |
| `EXPR_DEPTH_EXCEEDED` | AST depth > 64. |
| `EXPR_STEP_BUDGET_EXCEEDED` | Evaluation steps > 10,000. |
| `EXPR_CYCLE` | Cyclic computed/export reference. |

Legacy fixture compatibility: the existing golden expectations are authoritative. Known drift to
reconcile in WP-UJ-02 (validator, not fixtures): `err-op-unknown` expects `EXPR_OP_ARITY` while the
current validator emits `EXPR_NODE_INVALID`. Full table: [expressions-v1.md](expressions-v1.md)
§9.1.

## 4. `UI_*` codes

| Code | Severity | Trigger |
|---|---|---|
| `UI_SCHEMA_INVALID` | error | Document fails `ui-json.schema.json` structural validation. |
| `UI_UNKNOWN_FIELD` | error | Unknown field at a closed object (validator detail; schema rejects it). |
| `UI_NODE_VARIANT_INVALID` | error | Block node has zero or multiple of `blockId`/`componentRef`/`slot`. |
| `UI_NODE_VERSION_TARGET` | error | `version` present on a non-`blockId` node. |
| `UI_REPEAT_ITEMS_NOT_ARRAY` | error | `repeat.items` evaluated to a non-array. |
| `UI_REPEAT_KEY_INVALID` | error | `repeat.key` evaluated to a non-convertible value (not a string, not a finite safe integer; empty string) — see [language-v1.md](language-v1.md) §4.2. |
| `UI_REPEAT_KEY_DUPLICATE` | error | Duplicate keys within one repeat. |
| `UI_COMPONENT_UNRESOLVED` | error | `componentRef` does not resolve. |
| `UI_COMPONENT_INVALID` | error | Resolved component document fails validation. |
| `UI_SLOT_MISSING` | error | Required slot has no content and no fallback. |
| `UI_SLOT_REPEAT_FORBIDDEN` | error | `repeat` present on a `slot` outlet node (slot outlets cannot repeat; rejected structurally by schema; `visible` remains allowed). |
| `UI_LIMIT_EXCEEDED` | error | Document size, depth, children or repeat item limit exceeded ([language-v1.md](language-v1.md) §10). |
| `UI_RAWHTML_INVALID` | error | `rawHtml` sanitizer rejected content or props/inputs invalid. |
| `UI_A11Y_LABEL_MISSING` | error | Interactive node lacks an accessible name. |
| `UI_I18N_KEY_MISSING` | warning | Translation key missing; renderer used fallback or key text. |

## 5. `LOGIC_*` codes

| Code | Severity | Trigger |
|---|---|---|
| `LOGIC_SCHEMA_INVALID` | error | Logic module/inline logic fails structural validation. |
| `LOGIC_REF_UNRESOLVED` | error | Alias/module/export reference does not exist. |
| `LOGIC_REF_KIND_MISMATCH` | error | Pure/handler layer mismatch at the use site. |
| `LOGIC_NAME_SHADOWED` | error | Name collides with a `uses` alias, scope root, sigil, reserved name or input. |
| `LOGIC_NAME_DUPLICATE` | error | Duplicate export or local name in one namespace/scope. |
| `LOGIC_ARITY_MISMATCH` | error | Static call argument count differs from export `params`. |
| `LOGIC_STATEMENT_NOT_ALLOWED` | error | Statement not permitted in this layer/context. |
| `LOGIC_FORBIDDEN_CONSTRUCT` | error | Explicitly forbidden construct (`while`/`class`/`try`/`eval` etc.). |
| `LOGIC_CALLACTION_ACTION_INVALID` | error | `callAction.action.type` not `operation` or `ref`. |
| `LOGIC_MODULE_PIN_MISMATCH` | error | Resolved module `version`/`sha256` differs from `uses` pin. |
| `LOGIC_DEPTH_EXCEEDED` | error | Statement nesting depth > 64. |
| `LOGIC_STEP_BUDGET_EXCEEDED` | error | Steps > 10,000. |
| `LOGIC_EVAL_FAILED` | error | Host/runtime logic evaluation failure. |

## 6. `PROFILE_*` codes

| Code | Severity | Trigger |
|---|---|---|
| `PROFILE_UNKNOWN` | error | Profile id is not `web`, `web-ssr` or `flutter`. |
| `PROFILE_MANIFEST_INVALID` | error | Capability manifest missing or fails `profile.schema.json`. |
| `PROFILE_BLOCK_UNSUPPORTED` | error | `blockId` not listed in `capabilities.blocks`. |
| `PROFILE_COMPONENT_UNSUPPORTED` | error | `componentRef` not listed in `capabilities.components`. |
| `PROFILE_ACTION_UNSUPPORTED` | error | Action `type` not listed in `capabilities.actions`. |
| `PROFILE_LAYER_H_UNSUPPORTED` | error | Layer H used but `capabilities.layerH !== true`. |
| `PROFILE_RAWHTML_UNSUPPORTED` | error | `rawHtml` block used but `capabilities.rawHtml !== true`. |

## 7. Stable paths

- Artifact paths are dotted with zero-based brackets: `blocks[0].children[2].visible`,
  `logic.computed.total.body[1].value`, `actions.submit.onError[0].path`.
- Expression AST paths use the `ExpressionError.nodePath` convention: `op.args[1].call`,
  `if.then.path` (root node errors omit `nodePath`).
- Data paths in expression errors use dot/bracket notation: `values.customer.address.zip`,
  `data.items[5].price`.
- Paths MUST be stable across versions for the same failure; they never include evaluated values.

## 8. Redaction and safety

- Diagnostics MUST NOT include secret values, tokens, credentials, personal data, evaluated
  expression values, raw scope contents or full document payloads.
- Allowed in messages: code names, identifiers (block/component/function/export/field names),
  paths, limit numbers, profile ids, and short static reasons.
- Suggestions are limited to similar declared names (top-K), never values.
- `rawHtml` content is never echoed in a diagnostic message; only the condition and path are
  reported.
- Host adapters normalizing thrown errors into `ActionResult` errors follow the same rule: stable
  `code`, safe `message`, optional `field`/`path`/`details` without secrets.

## 9. Validation order

Implementations SHOULD report diagnostics in this order so output is deterministic: structural
(Layer 1) → naming/reference/arity/profile capability (Layer 2) → runtime (Layer 3). Structural
schema validation does not enumerate operators, so an unknown operator is reported once by Layer
2 as `EXPR_OP_ARITY` ([expressions-v1.md](expressions-v1.md) §9.2). Multiple diagnostics MAY be
reported; the first `error` aborts compilation/execution of the affected node or document.
Warnings never change the success/failure of a compile/render. RenderPlan emission and
diagnostics ordering are normative in [render-plan-v1.md](render-plan-v1.md) §6.
