# ui-json diagnostics v1

Normative diagnostic shape, final code registry, ownership, severity, stable paths and redaction
rules. Diagnostics are the only error surface of a conforming implementation: no silent failures,
no partial results, no swallowed errors. Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §13 (Amendment 1 A10 + Amendment 2).

## 1. Diagnostic object

```json
{
  "code": "PROFILE_RAWHTML_UNSUPPORTED",
  "message": "ui/raw-html requires capabilities.rawHtml: true (profile web-ssr).",
  "severity": "error",
  "source": "profile",
  "path": "root.children[2]",
  "nodePath": "op.args[1]",
  "suggestions": ["ui/text"]
}
```

| Field | Required | Rule |
|---|---|---|
| `code` | yes | stable identifier matching `^[A-Z][A-Z0-9_]+$`, owned per §3 |
| `message` | yes | human-readable English by default (hosts MAY localize by code; the message is never parsed) |
| `severity` | yes | `error` or `warning`. Errors abort the operation; warnings do not |
| `source` | no | `language`, `expression`, `logic`, `profile`, `runtime`, `style`, `router` |
| `path` | no | dotted/bracketed artifact path to the offending location (for example `root.children[1].props.value`, `routes[2].guard`, `logic.handlers.submitOrder.steps[0]`) |
| `nodePath` | no | expression/logic AST path (for example `op.args[1].literal`, `logic.handlers.order.steps[2].return`) |
| `suggestions` | no | top-K candidate spellings for typos (`UI_PROP_UNKNOWN`, `UI_EVENT_UNKNOWN`, `UI_COMMAND_UNKNOWN`, `EXPR_PATH_MISSING`, …) |

Rules:

- Errors never carry partial results; a failed compile/render yields diagnostics only.
- Diagnostics never include secrets, tokens or full payloads; values are redacted to paths and
  type/name descriptions. `message` never echoes credential-like values.
- Paths are stable across versions and profiles; `path` locates the source artifact, `nodePath`
  locates the expression/logic node.
- Ordering is discovery order (see `spec/render-plan-v1.md` §6).

## 2. Severity and ownership (A10)

| Owner | Phase | Codes |
|---|---|---|
| **Validator/compiler** | static compile/validation | all static `UI_*`, static `STYLE_*`, static `LOGIC_*`, static `ROUTER_*`, static `EXPR_*` |
| **Compiler using host capability manifest** | compile with selected profile | `PROFILE_*`, `PROFILE_STYLE_*`, `UI_TYPE_UNSUPPORTED_PROFILE` |
| **Expression engine** | validate/evaluate | `EXPR_*` (including runtime `EXPR_PATH_*`, `EXPR_OP_*`, `EXPR_CYCLE`, `EXPR_DEPTH_*`, `EXPR_STEP_BUDGET_*`, text `EXPR_TEXT_*`) |
| **Runtime** | render/dispatch/effects | `ACTION_*`, runtime `PROFILE_*` capability checks, `UI_I18N_KEY_MISSING`, runtime `UI_LIMIT_EXCEEDED` (plan nodes, render-pass steps), runtime `EXPR_*` |
| **Router adapter** | route match/guard | `ROUTER_*` evaluated at runtime (matching/guard/redirect) and `ROUTER_DUPLICATE_ROUTE` statically |

Severity:

- `error` for every code in §4 except the two warning cases below.
- `warning`: `UI_I18N_KEY_MISSING` only. Optional host lint for `headingLevel` order across
  `$if`/composites is a host warning, never a MUST and never an error.
- All capability/style/profile/limit violations are fail-loud errors, never silent drops.

## 3. Path examples by area

| Area | Example path |
|---|---|
| Document root | `inputs.orderId`, `state.lines`, `dataSources.order.params.id` |
| Node | `root.children[1].type`, `root.children[0].style.className` |
| Control node | `root.children[2].$for.key`, `root.children[2].children[0].$slot` |
| Value wrappers | `root.props.value`, `root.events.submit.input` |
| Event/action/effect | `root.events.submit[1].then.name`, `root.events.submit[0].effects[2].path` |
| Logic inline | `logic.computed.lineSubtotal.expr`, `logic.handlers.submitOrder.steps[2].return` |
| Logic external | `handlers.order.steps[0].callAction.name` |
| Manifest | `events.open.payload.id`, `commands.focusCustomer.forward.target` |
| Router | `routes[1].guard`, `routes[2].redirect.to`, `notFound` |
| Style | `root.style.padding`, `root.style.states.hover.opacity`, `root.style.breakpoints.xxl` |
| Expression AST | `op.args[1].literal` |
| RenderPlan | `root.children[0].props.value` |

## 4. Final code registry

### 4.1 Node, document and value surface (`UI_*`, static unless noted)

| Code | Trigger |
|---|---|
| `UI_UNKNOWN_NODE_KIND` | node is neither a ComponentNode nor a valid ControlNode; also `style` on a ControlNode, or control node with contradictory/unknown structure |
| `UI_DISCRIMINATOR_CONFLICT` | object has both `type` and a reserved control key (`$if`/`$for`/`$slot`), or `type` plus `if` (conditional action/descriptor conflict) |
| `UI_SLOT_UNDECLARED` | `$slot` outlet names a slot not declared in the document `slots` map |
| `UI_SLOT_CONFLICT` | call-site `slots.default` (use `children`), or slot declaration collision |
| `UI_SLOT_REPEAT_FORBIDDEN` | `$slot` outlet inside a `$for` subtree |
| `UI_SLOT_MISSING` | required slot has no caller content and no fallback |
| `UI_VALUE_INVALID` | value-or-expression / expression-typed value is malformed for its position (for example non-expression in an expression position, invalid state value) |
| `UI_VALUE_WRAPPER_CONFLICT` | object mixes a reserved wrapper key (`$expr`/`$bind`/`$literal`) with another key; use `$literal` for literal data with reserved keys |
| `UI_ID_DUPLICATE` | duplicate node `id` within one document |
| `UI_PROP_UNKNOWN` | prop not declared by the target component manifest/document `inputs` (+ suggestions) |
| `UI_INPUT_REQUIRED_MISSING` | required native prop or required composite input not supplied |
| `UI_EVENT_UNKNOWN` | event trigger not declared by the target component manifest (+ suggestions), or legacy `on` trigger name |
| `UI_EVENT_UNDECLARED` | composite `emit.event` not declared in the composite manifest `events` |
| `UI_EVENT_PAYLOAD_INVALID` | static/literal `emit` payload does not match manifest `events.<event>.payload` |
| `UI_BIND_INVALID` | `$bind` target not writable / wrong root / malformed / field not in `allowedValueFields` |
| `UI_BIND_NOT_BINDABLE` | `$bind` on a prop/input not declared `bindable: true` |
| `UI_META_RESERVED_WRITE` | `setMeta` writes a reserved host-owned `meta` key (`mode`, `locale`, `dir`, `errors`, `touched`, `pending`, `data`) |
| `UI_EFFECT_PATH_ROOT_INVALID` | effect `path` root wrong for the effect (`setValue` → `values`, `setMeta` → `meta`) |
| `UI_DATASOURCE_UNKNOWN` | undeclared DataSource source/key in `data.<key>`, `refreshDataSource.key`, `invalidateKey.key`, `when`/`params` wiring |
| `UI_I18N_KEY_NOT_LITERAL` | a `*Key` text prop/`messageKey`/`titleKey`/`labelKey` is not a string literal |
| `UI_I18N_PARAMS_WITHOUT_KEY` | a `*Params` map is present without its matching `<base>Key` |
| `UI_I18N_KEY_MISSING` | **warning** (runtime): i18n key absent from catalog; renders the key |
| `UI_A11Y_LABEL_MISSING` | interactive node has no accessible name (`a11y.labelKey` or declared label prop) |
| `UI_RAWHTML_INVALID` | `ui/raw-html` html content invalid/unsafe or attempts templating/external asset (v1 inline only) |
| `UI_TOAST_MESSAGE_INVALID` | `toast` effect has neither or both `messageKey` and `message` branches |
| `UI_CONDITION_NOT_BOOLEAN` | `$if`/`elif`/conditional action/logic `if` condition does not evaluate to boolean (expression engine may report `EXPR_OP_TYPE` instead) |
| `UI_FOR_ITEMS_NOT_ARRAY` | `$for` items expression evaluates to a non-array |
| `UI_FOR_KEY_INVALID` | `$for` key evaluates to an invalid/empty key value |
| `UI_FOR_KEY_DUPLICATE` | duplicate loop keys within one `$for` |
| `UI_FOR_NAME_SHADOWED` | `$for` `as`/`index` name shadows reserved/root/input/alias/logic name, or duplicates a nested `$for` name |
| `UI_LIMIT_EXCEEDED` | any document/plan/expression limit in `spec/language-v1.md` §9 and `spec/render-plan-v1.md` §8 exceeded (static or runtime) |
| `UI_COMMAND_UNKNOWN` | `command` action names a command not declared by the target manifest (+ suggestions) |
| `UI_COMMAND_TARGET_UNKNOWN` | `command.target` does not match a ComponentNode `id` in the same document |
| `UI_COMMAND_INPUT_INVALID` | `command.input` violates A6 arity/key rule or `itemKey` missing/ambiguous for a foreign `$for` target |
| `UI_COMMAND_FORWARD_INVALID` | composite command `forward.target` not a child node `id` in the composite document, or `forward.command` not declared/forwardable on that child |

### 4.2 Style (`STYLE_*`, `PROFILE_STYLE_*`)

| Code | Owner | Trigger / example |
|---|---|---|
| `STYLE_UNKNOWN_PROPERTY` | compiler | property outside the closed catalog (`root.style.className`, `root.style.colr`) |
| `STYLE_VALUE_INVALID` | compiler | wrong type/range/enum/unit, raw CSS string, wrapper other than `$token`/`$expr`, nested object, invalid `$expr` result type, RN `lineHeight` without resolved `fontSize` (`root.style.padding = "16px"`, `opacity: 2`) |
| `STYLE_TOKEN_UNKNOWN` | compiler/host TokenProvider | token reference missing (single final code, no `STYLE_TOKEN_MISSING`): `{ "$token": "space.99" }` |
| `STYLE_STATE_UNKNOWN` | compiler | state outside the closed set: `root.style.states.pressed` |
| `STYLE_BREAKPOINT_UNKNOWN` | compiler | breakpoint outside `sm`/`md`/`lg`/`xl`: `root.style.breakpoints.xxl` |
| `PROFILE_STYLE_UNSUPPORTED` | compiler (host capability manifest) | property/state/breakpoint unsupported by the selected profile (for example `visibility` on react-native, dynamic `lineHeight` unresolvable for RN) |

### 4.3 Events, actions, effects, components, profiles

| Code | Owner | Trigger |
|---|---|---|
| `UI_TYPE_UNRESOLVED` | compiler | component `type` not found in registry/manifest |
| `UI_TYPE_DUPLICATE` | compiler/registry | duplicate component type registration |
| `UI_NAMESPACE_RESERVED` | compiler/registry | user component declares reserved namespace `ui` |
| `UI_TYPE_UNSUPPORTED_PROFILE` | compiler | resolved component does not support the selected profile (`manifest.profiles`) |
| `UI_COMPONENT_CYCLE` | compiler | composite component dependency cycle |
| `UI_MANIFEST_INVALID` | compiler/registry | invalid manifest: composite `document.name` ≠ manifest `type` name segment, bad payload type, invalid `commands`/`forward`, native `profiles`/`implementation` set mismatch, missing required manifest field |
| `PROFILE_UNKNOWN` | compiler | unknown/invalid profile id (for example `web:react`, `flutter-web`) |
| `PROFILE_RAWHTML_UNSUPPORTED` | compiler (host capability) | `ui/raw-html` used where `capabilities.rawHtml` is `false` (always in `web-ssr`/`flutter`/`react-native`) |
| `PROFILE_LAYER_H_UNSUPPORTED` | runtime/compiler | Layer H would have to execute during render (never at document level in `web-ssr` v1) |
| `PROFILE_ACTION_UNSUPPORTED` | compiler (host capability) | action type not in `capabilities.actions` |
| `PROFILE_COMMAND_UNSUPPORTED` | compiler (host capability) | `command` action where `capabilities.actions` omits `command` |
| `PROFILE_EFFECT_UNSUPPORTED` | compiler (host capability) | effect type not in `capabilities.effects` when declared |
| `ACTION_ACTION_MISSING` | runtime | action descriptor missing its `type`/variant field at dispatch |
| `ACTION_HANDLER_MISSING` | runtime | host `handlerKey` capability absent |
| `ACTION_ADAPTER_FAILED` | runtime | adapter/operation/URL/model/command execution failure without a more specific code |
| `ACTION_RESULT_INVALID` | runtime | adapter returned a malformed `ActionResult` |
| `ACTION_EFFECT_FAILED` | runtime | an effect failed; remaining effects/actions cancelled, result `ok: false` |
| `ACTION_TIMEOUT` | runtime | action exceeded `timeoutMs` |
| `ACTION_CANCELLED` | runtime | action cancelled (unmount/document close) |
| `ACTION_UNKNOWN_TYPE` | runtime | action `type` outside closed enum 7 |

### 4.4 Logic (`LOGIC_*`)

| Code | Trigger |
|---|---|
| `LOGIC_SCHEMA_INVALID` | module/export/step shape does not match schema |
| `LOGIC_STATEMENT_NOT_ALLOWED` | unknown/forbidden step key |
| `LOGIC_FORBIDDEN_CONSTRUCT` | forbidden construct (loop/switch/match/try/catch/break/continue/await/parallel/sequence/eval/class) |
| `LOGIC_NAME_DUPLICATE` | duplicate export/param/let name |
| `LOGIC_NAME_SHADOWED` | name shadows builtin/namespace/root/alias or reserved `args` name (`event`, `value`, `result`, `route`) |
| `LOGIC_ARITY_MISMATCH` | computed/handler call or `input` object key arity mismatch |
| `LOGIC_REF_UNRESOLVED` | `ref`/`uses` export cannot be resolved |
| `LOGIC_REF_MISSING` | missing external module/export |
| `LOGIC_REF_KIND_MISMATCH` | calling a pure computed as handler or a handler in Layer P |
| `LOGIC_CALLACTION_ACTION_INVALID` | `callAction` with `model`/`url`/`handler`/`command` or inside a computed export |
| `LOGIC_MODULE_PIN_MISMATCH` | `uses` cross-module version/sha256 mismatch |
| `LOGIC_DEPTH_EXCEEDED` | statement depth > 64 |
| `LOGIC_STEP_BUDGET_EXCEEDED` | step budget > 10,000 |
| `LOGIC_EVAL_FAILED` | runtime logic failure not covered by `EXPR_*` |

### 4.5 Expressions (`EXPR_*`, existing semantics + additive)

| Code | Trigger |
|---|---|
| `EXPR_NODE_INVALID` | expression node is not one of the five canonical kinds / has extra fields |
| `EXPR_LITERAL_INVALID` | `literal` value is not a JSON primitive |
| `EXPR_PATH_MALFORMED` | invalid path syntax |
| `EXPR_PATH_MISSING` | path segment missing (strict path, or `args.value` when payload has no `value`) |
| `EXPR_PATH_UNAUTHORIZED` | path read not permitted (checked before optional access) |
| `EXPR_OP_ARITY` | unknown operator or wrong arity |
| `EXPR_OP_TYPE` | operand type mismatch (including `eq`/`ne` with `null` in canonical AST) |
| `EXPR_OP_DIV_ZERO` | division/modulo by zero |
| `EXPR_CALL_UNKNOWN` | unknown builtin |
| `EXPR_CALL_ARITY` | wrong builtin argument count |
| `EXPR_CALL_ARG_TYPE` | wrong builtin argument type |
| `EXPR_CALL_FAILED` | builtin evaluation failure |
| `EXPR_CYCLE` | direct/indirect computed recursion |
| `EXPR_DEPTH_EXCEEDED` | expression depth > 64 |
| `EXPR_STEP_BUDGET_EXCEEDED` | expression step budget > 10,000 |
| `EXPR_TEXT_SYNTAX` | expression text grammar violation (`spec/expression-text-v1.md`) |
| `EXPR_TEXT_TOO_LONG` | expression text > 4096 characters or text AST depth > 64 |

### 4.6 Router (`ROUTER_*`)

| Code | Owner | Trigger |
|---|---|---|
| `ROUTER_UNKNOWN_ROUTE` | static/runtime | `to`/`redirect.to`/`navigate.to` names an unknown route or path pattern cannot resolve |
| `ROUTER_PARAM_MISSING` | runtime | required `:param` missing from navigation/redirect params |
| `ROUTER_REDIRECT_LOOP` | runtime | redirect chain exceeds the limit (5 redirects) |
| `ROUTER_GUARD_NOT_BOOLEAN` | runtime | route guard expression evaluates to a non-boolean |
| `ROUTER_DUPLICATE_ROUTE` | static | duplicate route `name` or duplicate route pattern/order ambiguity |
| `ROUTER_UNKNOWN_REDIRECT` | static/runtime | redirect target invalid shape |

## 5. Removed pre-release codes

The following old codes are removed and replaced:

| Removed | Replacement |
|---|---|
| `UI_NODE_VARIANT_INVALID` | `UI_UNKNOWN_NODE_KIND` / `UI_DISCRIMINATOR_CONFLICT` |
| `UI_NODE_VERSION_TARGET` | pre-release code name removed; node `version` pin + semver resolution are v1 scope defined by WP-UJ-02d (Amendment 3) with their own final codes; the WP-UJ-02b node envelope has no `version` field yet (schema rejection) |
| `UI_COMPONENT_UNRESOLVED` | `UI_TYPE_UNRESOLVED` |
| `UI_COMPONENT_INVALID` | `UI_MANIFEST_INVALID` / `UI_TYPE_UNSUPPORTED_PROFILE` |
| `UI_ELSE_WITHOUT_IF` | structurally impossible (`else`/`elif` exist only on `$if`); schema rejection |
| `UI_REPEAT_ITEMS_NOT_ARRAY` | `UI_FOR_ITEMS_NOT_ARRAY` |
| `UI_REPEAT_KEY_INVALID` | `UI_FOR_KEY_INVALID` |
| `UI_REPEAT_KEY_DUPLICATE` | `UI_FOR_KEY_DUPLICATE` |
| `UI_REPEAT_NAME_SHADOWED` | `UI_FOR_NAME_SHADOWED` |

Mentions here are explicit removals, not valid codes.
