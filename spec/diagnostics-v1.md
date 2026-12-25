# ui-json diagnostics v1

Normative diagnostic shape, final code registry, ownership, severity, stable paths and redaction
rules. Diagnostics are the only error surface of a conforming implementation: no silent failures,
no partial results, no swallowed errors. Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §13 (Amendment 1 A10 +
Amendment 2 + Amendment 3).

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
| `source` | no | `language`, `expression`, `logic`, `profile`, `runtime`, `style`, `router`, `form`, `ssr`, `codec`, `manifest` |
| `path` | no | dotted/bracketed artifact path to the offending location (for example `root.children[1].props.value`, `routes[2].guard`, `logic.handlers.submitOrder.steps[0]`) |
| `nodePath` | no | expression/logic AST path (for example `op.args[1].literal`, `logic.handlers.order.steps[2].return`) |
| `suggestions` | no | top-K candidate spellings for typos (`UI_PROP_UNKNOWN`, `UI_EVENT_UNKNOWN`, `UI_COMMAND_UNKNOWN`, `STYLE_CLASS_UNKNOWN`, `UI_TYPE_UNRESOLVED`, `EXPR_CALL_UNKNOWN_FN`, …) |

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
| **Validator/compiler** | static compile/validation | all static `UI_*`, `STYLE_*`, static `LOGIC_*`, static `ROUTER_*`, static `EXPR_*`, static `VALIDATION_*`/`FORM_*` |
| **Compiler using host capability manifest** | compile with selected profile | `PROFILE_*` (including `PROFILE_STYLE_UNSUPPORTED`, `PROFILE_RAWHTML_UNSUPPORTED`, `PROFILE_OVERLAY_UNSUPPORTED`, `PROFILE_ROUTER_UNSUPPORTED`), `UI_TYPE_UNSUPPORTED_PROFILE` |
| **Expression engine** | validate/evaluate | `EXPR_*` (including runtime `EXPR_PATH_*`, `EXPR_OP_*`, `EXPR_CYCLE`, `EXPR_DEPTH_*`, `EXPR_STEP_BUDGET_*`, `EXPR_I18N_*`, `EXPR_OBJECT_PATH_INVALID`, text `EXPR_TEXT_*`) |
| **Logic engine** | validate/evaluate | `LOGIC_*` (including loop/budget/condition runtime codes) |
| **Runtime** | render/dispatch/effects/hydration | `ACTION_*`, `EFFECT_*`, `DATA_SOURCE_*`, runtime `PROFILE_*` capability checks, `UI_I18N_KEY_MISSING` (warning), runtime `UI_LIMIT_EXCEEDED` (plan nodes, render-pass steps, `$for` items/where), runtime `EXPR_*`, `HYDRATION_MISMATCH`, `SSR_RENDER_ERROR`, `UI_SNAPSHOT_TOO_LARGE`, runtime `VALIDATION_*`/`FORM_*` |
| **Router adapter** | route match/guard/head/SSR | `ROUTER_*` evaluated at runtime (matching/guard/redirect/head/SSR mapping) and static `ROUTER_*` |
| **Manifest registry/generator** | manifest resolve/generate/check | `UI_VERSION_UNRESOLVED`, `UI_VERSION_INCOMPATIBLE`, `UI_VERSION_DEPRECATED`, `UI_VERSION_BUMP_REQUIRED`, `UI_MANIFEST_DRIFT`, `UI_MANIFEST_INVALID`, `UI_TYPE_*` |
| **Codec/tooling** | decode/format/migrate | `CODEC_*`, `UI_EDITION_UNSUPPORTED`, `UI_TOOLING_ENVELOPE_INVALID` |

Severity:

- `error` for every code in §4 except the single warning case below.
- `warning`: `UI_I18N_KEY_MISSING` **only**. Optional host lint for `headingLevel` order across
  `$if`/composites is a host warning, never a MUST and never an error.
- All capability/style/profile/router/version/deprecation/validation/loop/limit violations are
  fail-loud errors, never silent drops and never warnings.

## 3. Path examples by area

| Area | Example path |
|---|---|
| Document root | `inputs.orderId`, `state.lines`, `dataSources.order.params.id` |
| Node | `root.children[1].type`, `root.children[0].className` |
| Control node | `root.children[2].$for.key`, `root.children[2].$for.where`, `root.children[2].children[0].$slot` |
| Value wrappers | `root.props.value`, `root.events.submit.input` |
| Event/action/effect | `root.events.submit[1].then.name`, `root.events.submit[0].effects[2].path` |
| Slots | `root.children[0].slots.header`, `slots.header.accept.arg` |
| Validation | `root.props.validation.rules.customer[1]`, `root.props.rules[0].pattern` |
| Logic inline | `logic.computed.lineSubtotal.expr`, `logic.handlers.submitOrder.steps[2].return` |
| Logic external | `handlers.order.steps[0].callAction.name` |
| Manifest | `events.open.payload.id`, `commands.focusCustomer.forward.target`, `dataSources.orders.kind`, `i18n.keys` |
| Router | `routes[1].guard`, `routes[2].redirect.to`, `routes[1].children[0]`, `head.title`, `notFound` |
| Style | `root.style.padding`, `root.className`, `root.style.states.hover.opacity`, `root.style.breakpoints.xxl`, `root.style.transition.durationMs`, `root.style.animation.name`, `root.style.containerBreakpoints.card` |
| Expression AST | `op.args[1].literal` |
| RenderPlan | `root.children[0].props.value` |

## 4. Final code registry

### 4.1 Node, document and value surface (`UI_*`, static unless noted)

| Code | Trigger |
|---|---|
| `UI_SCHEMA_INVALID` | runtime validator schema rejection (layer-1 wrapper; static tools report specific codes) |
| `UI_UNKNOWN_FIELD` | unknown field/key rejected at document/node/manifest level (`additionalProperties: false`) |
| `UI_UNKNOWN_NODE_KIND` | node is neither a ComponentNode nor a valid ControlNode; also `style` on a ControlNode, or control node with contradictory/unknown structure |
| `UI_DISCRIMINATOR_CONFLICT` | object has both `type` and a reserved control key (`$if`/`$for`/`$slot`), or `type` plus `if` (conditional action/descriptor conflict) |
| `UI_SLOT_UNDECLARED` | `$slot` outlet names a slot not declared in the document `slots` map |
| `UI_SLOT_CONFLICT` | call-site `slots.default` (use `children`), or slot declaration collision |
| `UI_SLOT_REPEAT_FORBIDDEN` | `$slot` outlet inside a `$for` subtree without satisfying the scoped-slot `accept`/args contract (`spec/components-v1.md` §5.3) |
| `UI_SLOT_MISSING` | required slot has no caller content and no fallback |
| `UI_SLOT_ARG_MISSING` | outlet `args` omits a slot `accept` argument required by the slot declaration |
| `UI_SLOT_ARG_TYPE` | outlet/slot content `accept` argument type mismatch (static literal or runtime value) |
| `UI_SLOT_ARG_UNKNOWN` | outlet/slot call-site passes an argument not declared by the slot `accept` contract |
| `UI_VALUE_INVALID` | value-or-expression / expression-typed value is malformed for its position (for example non-expression in an expression position, invalid state value) |
| `UI_VALUE_WRAPPER_CONFLICT` | object mixes a reserved wrapper key (`$expr`/`$bind`/`$literal`/`$token`) with another key; use `$literal` for literal data with reserved keys |
| `UI_ID_DUPLICATE` | duplicate node `id` within one document |
| `UI_PROP_UNKNOWN` | prop not declared by the target component manifest/document `inputs` (+ suggestions) |
| `UI_INPUT_REQUIRED_MISSING` | required native prop or required composite input not supplied (static or runtime) |
| `UI_PROP_TYPE_INVALID` | static prop/value type does not match the declared input/prop type |
| `UI_INPUT_TYPE_MISMATCH` | runtime dynamic input/prop value does not match the declared composite input type |
| `UI_EVENT_UNKNOWN` | event trigger not declared by the target component manifest (+ suggestions), or legacy `on` trigger name |
| `UI_EVENT_UNDECLARED` | composite `emit.event` not declared in the composite manifest `events` |
| `UI_EVENT_PAYLOAD_INVALID` | static/literal `emit` payload does not match manifest `events.<event>.payload` |
| `UI_BIND_INVALID` | `$bind` target not writable / wrong root / malformed / field not in `allowedValueFields` |
| `UI_BIND_NOT_BINDABLE` | `$bind` on a prop/input not declared `bindable: true` |
| `UI_META_RESERVED_WRITE` | `setMeta` writes a reserved host-owned `meta` key (`mode`, `locale`, `dir`, `errors`, `touched`, `dirty`, `pending`, `data`) |
| `UI_EFFECT_PATH_ROOT_INVALID` | effect `path` root wrong for the effect (`setValue` → `values`, `setMeta` → `meta`) |
| `UI_EFFECT_TARGET_UNKNOWN` | `focus`/`scrollTo`/`measure` `target` does not match a ComponentNode `id` in the same document (static) |
| `UI_DATASOURCE_UNKNOWN` | undeclared DataSource source/key in `data.<key>`, `refreshDataSource.key`, `invalidateKey.key`, `when`/`params` wiring |
| `UI_I18N_KEY_NOT_LITERAL` | a `*Key` text prop/`messageKey`/`titleKey`/`labelKey` is not a string literal |
| `UI_I18N_PARAMS_WITHOUT_KEY` | a `*Params` map is present without its matching `<base>Key` |
| `UI_I18N_KEY_MISSING` | **warning** (runtime): i18n key absent from catalog (`i18n.t` or prop/key resolution); renders the key |
| `UI_A11Y_LABEL_MISSING` | interactive node has no accessible name (`a11y.labelKey` or declared label prop) |
| `UI_RAWHTML_INVALID` | `ui/raw-html` inline `html` content violates the normative sanitizer (`spec/components-v1.md` §6): forbidden tags/attrs/protocols/script/style/iframe/form/event handlers |
| `UI_RAWHTML_SOURCE_INVALID` | `ui/raw-html` external source (`asset`/`src`) malformed, not exactly one of `html`/`asset`/`src`, or not allowlisted shape (`UI_RAWHTML_ALLOWLIST_DENIED` for allowlist origin denial) |
| `UI_RAWHTML_ALLOWLIST_DENIED` | `ui/raw-html` inline tag/attribute or external `asset`/`src` origin not in the host/profile allowlist |
| `UI_TOAST_MESSAGE_INVALID` | `toast` effect has neither or both `messageKey` and `message` branches |
| `UI_CONDITION_NOT_BOOLEAN` | `$if`/`elif`/conditional action condition does not evaluate to boolean (expression engine may report `EXPR_OP_TYPE` instead) |
| `UI_FOR_ITEMS_NOT_ARRAY` | `$for` items expression evaluates to a non-array |
| `UI_FOR_WHERE_NOT_BOOLEAN` | `$for` `where` predicate evaluates to a non-boolean |
| `UI_FOR_KEY_INVALID` | `$for` key evaluates to an invalid/empty key value |
| `UI_FOR_KEY_DUPLICATE` | duplicate loop keys within one `$for` |
| `UI_FOR_NAME_SHADOWED` | `$for` `as`/`index` name shadows reserved/root/input/alias/logic name, or duplicates a nested `$for` name |
| `UI_LIMIT_EXCEEDED` | any document/plan/expression limit in `spec/language-v1.md` §9 and `spec/render-plan-v1.md` §8 exceeded (static or runtime) |
| `UI_COMMAND_UNKNOWN` | `command` action names a command not declared by the target manifest (+ suggestions) |
| `UI_COMMAND_TARGET_UNKNOWN` | `command.target` does not match a ComponentNode `id` in the same document |
| `UI_COMMAND_INPUT_INVALID` | `command.input` violates A6 arity/key rule or `itemKey` missing/ambiguous for a foreign `$for` target |
| `UI_COMMAND_FORWARD_INVALID` | composite command `forward.target` not a child node `id` in the composite document, or `forward.command` not declared/forwardable on that child |
| `UI_TYPE_UNRESOLVED` | component `type` not found in registry/manifest |
| `UI_TYPE_DUPLICATE` | duplicate component type registration |
| `UI_NAMESPACE_RESERVED` | user component declares reserved namespace `ui` |
| `UI_TYPE_UNSUPPORTED_PROFILE` | resolved component does not support the selected profile (`manifest.profiles`) |
| `UI_COMPONENT_CYCLE` | composite component dependency cycle |
| `UI_MANIFEST_INVALID` | invalid manifest: composite `document.name` ≠ manifest `type` name segment, bad payload type, invalid `commands`/`forward`/`i18n`/`dataSources`/`deprecated`/`version`/`dependencies`, native `profiles`/`implementation` set mismatch, missing required manifest field |
| `UI_VERSION_UNRESOLVED` | no component version satisfies the node `version` pin + manifest dependency constraints |
| `UI_VERSION_INCOMPATIBLE` | resolved component version violates a declared semver range/dependency or peer constraint |
| `UI_VERSION_DEPRECATED` | compiled document uses a component version marked `deprecated` in its manifest (fail-loud error, names replacement when declared) |
| `UI_VERSION_BUMP_REQUIRED` | manifest/composite changed its public contract (props/events/slots/commands) without a semver major/minor bump per policy |
| `UI_MANIFEST_DRIFT` | `ui-json manifest check` finds generated manifest differs from document/registry contract (`generate` drift gate) |
| `UI_FORM_TARGET_UNKNOWN` | `resetForm { formId }`, `reset`/`validate` command or form-scoped effect targets an unknown `ui/form` node id |
| `UI_EDITION_UNSUPPORTED` | tooling envelope/header declares an edition other than `v1`, or artifact from an unsupported schema edition |
| `UI_TOOLING_ENVELOPE_INVALID` | malformed `ui-json.workspace.json` tooling envelope |

### 4.2 Style (`STYLE_*`, `PROFILE_STYLE_*`)

| Code | Owner | Trigger / example |
|---|---|---|
| `STYLE_UNKNOWN_PROPERTY` | compiler | property outside the closed catalog (`root.style.colr`, utility class mapping to unknown property) |
| `STYLE_CLASS_UNKNOWN` | compiler | `className` token outside the closed utility grammar/catalog (arbitrary brackets, unknown utility, unknown variant prefix, unknown theme key; `root.className`) |
| `STYLE_VALUE_INVALID` | compiler | wrong type/range/enum/unit, raw CSS string, wrapper other than `$token`/`$expr`, nested object, invalid `$expr` result type, RN `lineHeight` without resolved `fontSize`, print break outside base (`root.style.padding = "16px"`, `opacity: 2`) |
| `STYLE_TOKEN_UNKNOWN` | compiler/host TokenProvider | token reference missing (single final code, no separate `STYLE_TOKEN_MISSING`): `{ "$token": "space.99" }` |
| `STYLE_STATE_UNKNOWN` | compiler | state outside the closed set: `root.style.states.pressed` |
| `STYLE_BREAKPOINT_UNKNOWN` | compiler | breakpoint outside `sm`/`md`/`lg`/`xl`: `root.style.breakpoints.xxl` |
| `STYLE_CONTAINER_INVALID` | compiler | invalid container declaration/query (`container.name`/`type` or `containerBreakpoints` key/shape outside the closed grammar) |
| `STYLE_TRANSITION_INVALID` | compiler | malformed transition (unknown property/closed token, invalid duration/delay/easing, transition on email/print profile or unsupported property) |
| `STYLE_ANIMATION_INVALID` | compiler | unknown animation name (outside closed set), invalid duration/easing/delay/iteration/direction/fill/reducedMotion or malformed keyframes mapping |
| `PROFILE_STYLE_UNSUPPORTED` | compiler (host capability manifest) | property/state/breakpoint/className utility/container query/transition/animation/print-break unsupported by the selected profile (for example `visibility` on react-native, `display: flex` on email, dynamic `lineHeight` unresolvable for RN) |

### 4.3 Actions, effects, profiles, runtime

| Code | Owner | Trigger |
|---|---|---|
| `PROFILE_UNKNOWN` | compiler | unknown/invalid profile id (for example `web:react`, `flutter-web`, `compose`, `swiftui`) |
| `PROFILE_RAWHTML_UNSUPPORTED` | compiler (host capability) | `ui/raw-html` used where `capabilities.rawHtml` is `false` (always in `web-ssr`/`flutter`/`react-native`/`print`) |
| `PROFILE_LAYER_H_UNSUPPORTED` | runtime/compiler | Layer H would have to execute during render (never at document level in `web-ssr` v1; `false` in email/print) |
| `PROFILE_ACTION_UNSUPPORTED` | compiler (host capability) | action type not in `capabilities.actions`, or any interactive action/event in `email` |
| `PROFILE_COMMAND_UNSUPPORTED` | compiler (host capability) | `command` action where `capabilities.actions` omits `command` (including `email`) |
| `PROFILE_EFFECT_UNSUPPORTED` | compiler (host capability) | effect type not in `capabilities.effects` when declared, or effect unsupported by profile kind (imperative effects/navigate in `email`/`print`, all effects in `email`) |
| `PROFILE_OVERLAY_UNSUPPORTED` | compiler (host capability) | overlay component (`ui/dialog` etc.) on a profile without overlay capability (`email`, `print`) |
| `PROFILE_ROUTER_UNSUPPORTED` | compiler (host capability) | `RouterDocument`/route runtime on `email` or `print` |
| `ACTION_ACTION_MISSING` | runtime | action descriptor missing its `type`/variant field at dispatch |
| `ACTION_HANDLER_MISSING` | runtime | host `handlerKey` capability absent |
| `ACTION_ADAPTER_FAILED` | runtime | adapter/operation/URL/model/command execution failure without a more specific code |
| `ACTION_RESULT_INVALID` | runtime | adapter returned a malformed `ActionResult` |
| `ACTION_EFFECT_FAILED` | runtime | an effect or hook failed; remaining effects/actions cancelled, action result `ok: false` |
| `ACTION_TIMEOUT` | runtime | action exceeded `timeoutMs` / host timeout (failure result, runs `onError`/`onSettled`) |
| `ACTION_CANCELLED` | runtime | action/command cancelled (unmount/document close/navigation); callbacks suppressed |
| `ACTION_UNKNOWN_TYPE` | runtime | action `type` outside closed enum 7 |
| `EFFECT_ERROR` | runtime | generic effect execution failure (missing capability/argument evaluation) when no more specific code applies |
| `EFFECT_TARGET_UNAVAILABLE` | runtime | `focus`/`scrollTo`/`measure` target node not mounted or not focusable/measurable |
| `EFFECT_MEASURE_FAILED` | runtime | `measure` layout measurement failed or returned invalid box |
| `DATA_SOURCE_KIND_INVALID` | runtime | resolved manifest DataSource `kind` (`list\|record\|value`) does not match the payload shape (`spec/components-v1.md` §3.6) |

### 4.4 Logic (`LOGIC_*`)

| Code | Trigger |
|---|---|
| `LOGIC_SCHEMA_INVALID` | module/export/step shape does not match schema |
| `LOGIC_STATEMENT_NOT_ALLOWED` | unknown/forbidden step key |
| `LOGIC_FORBIDDEN_CONSTRUCT` | forbidden construct (`while`/unbounded loop, `try`/`catch`/`finally`, `throw`, `break`, `continue`, `await`, `parallel`, `sequence`, `eval`, `class`, `discard` expression, imperative statement); bounded `for`/`forEach`, `switch`/`match` and nested lambda are v1 valid |
| `LOGIC_NAME_DUPLICATE` | duplicate export/param/let name |
| `LOGIC_NAME_SHADOWED` | name shadows builtin/namespace/root/alias or reserved `args` name (`event`, `value`, `result`, `route`) |
| `LOGIC_ARITY_MISMATCH` | computed/handler call or `input` object key arity mismatch |
| `LOGIC_REF_UNRESOLVED` | `ref`/`uses` export cannot be resolved |
| `LOGIC_REF_MISSING` | missing external module/export |
| `LOGIC_REF_KIND_MISMATCH` | calling a pure computed as handler or a handler in Layer P |
| `LOGIC_CALLACTION_ACTION_INVALID` | `callAction` with `model`/`url`/`handler`/`command` or inside a computed export |
| `LOGIC_MODULE_PIN_MISMATCH` | `uses` cross-module version/sha256 mismatch |
| `LOGIC_DEPTH_EXCEEDED` | statement depth > 64 |
| `LOGIC_STEP_BUDGET_EXCEEDED` | step budget > 10,000 (shared across loops/branches per invocation) |
| `LOGIC_LOOP_NOT_ARRAY` | `forEach.in` evaluates to a non-array |
| `LOGIC_LOOP_INVALID_RANGE` | `for` `from`/`to` not finite integer numbers, or invalid `step` (0/non-integer) |
| `LOGIC_LOOP_LIMIT_EXCEEDED` | loop iteration count exceeds the per-loop maximum (1000) or would exceed budget |
| `LOGIC_CONDITION_NOT_BOOLEAN` | logic `if`/`elif`/`match` predicate/loop condition evaluates to non-boolean |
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
| `EXPR_CALL_UNKNOWN_FN` | `call.fn` does not resolve to a builtin, inline computed, or `uses` pure export (includes forbidden names); `suggestions` may list candidates |
| `EXPR_CALL_FN_PLATFORM` | `call.fn` names a host/platform function that documents may not call |
| `EXPR_CALL_ARG_TYPE` | wrong builtin argument type or argument count (including invalid lambda argument) |
| `EXPR_CYCLE` | direct/indirect computed recursion |
| `EXPR_DEPTH_EXCEEDED` | expression depth > 64 |
| `EXPR_STEP_BUDGET_EXCEEDED` | expression step budget > 10,000 |
| `EXPR_TEXT_SYNTAX` | expression text grammar violation (`spec/expression-text-v1.md`) including invalid lambda params and lambda in non-argument position |
| `EXPR_TEXT_TOO_LONG` | expression text > 4096 UTF-16 code units, parser nesting > 256 nested expression constructs, or text AST depth > 64 |
| `EXPR_TEXT_LAMBDA_DEPTH` | nested lambda nesting depth > 2 levels |
| `EXPR_I18N_MESSAGE_INVALID` | `i18n.t` key grammar or ICU subset message/plural-category syntax invalid |
| `EXPR_I18N_ARG_MISSING` | `i18n.t` message placeholder/plural/select variable missing from `params` |
| `EXPR_I18N_ARG_TYPE` | `i18n.t` argument/param value has wrong type |
| `EXPR_OBJECT_PATH_INVALID` | `object.get` path empty/malformed/forbidden segment (`__proto__`, `constructor`, `prototype`) or wildcard/recursive-descent syntax |

### 4.6 Validation and form runtime (`VALIDATION_*`, `FORM_*`)

| Code | Owner | Trigger |
|---|---|---|
| `VALIDATION_RULE_INVALID` | compiler/runtime | malformed rule declaration (missing required field, unknown property, bad `messageKey` grammar, invalid `pattern`/`field` shape, duplicate/empty rule array semantics) |
| `VALIDATION_RULE_UNKNOWN` | compiler | rule `type` outside the closed rule set (`spec/data-v1.md` §7.4) |
| `VALIDATION_RULE_TYPE` | runtime | rule evaluation hit an incompatible value or custom validator result (`min` on string, non-boolean custom result, non-boolean `when`) |
| `VALIDATION_PATTERN_INVALID` | compiler | `matches.pattern` outside the safe regexp subset or invalid regexp |
| `VALIDATION_VALIDATOR_UNRESOLVED` | compiler | `custom.validator` export missing or not a pure computed export (handler target) |
| `FORM_PATH_INVALID` | compiler/runtime | malformed values-relative path in `rules` key/`sameAs.field`/`setError.path`/error path (`lines[0].qty` grammar, or wildcard misuse where concrete path required) |

Generated form-entry validation errors use `VALIDATION_<TYPE_UPPERCASE>` codes (for example
`VALIDATION_REQUIRED`; `spec/data-v1.md` §7.4). These are per-entry form error codes, not
diagnostic registry codes; the diagnostic codes for validation configuration/evaluation remain the
`VALIDATION_*`/`FORM_*` table above.

### 4.7 Router (`ROUTER_*`)

| Code | Owner | Trigger |
|---|---|---|
| `ROUTER_UNKNOWN_ROUTE` | static/runtime | `to`/`redirect.to`/`navigate.to` names an unknown route or path pattern cannot resolve |
| `ROUTER_PARAM_MISSING` | runtime | required `:param` missing from navigation/redirect params |
| `ROUTER_REDIRECT_LOOP` | runtime | redirect chain exceeds the limit (5 redirects) |
| `ROUTER_GUARD_NOT_BOOLEAN` | runtime | route guard expression evaluates to a non-boolean |
| `ROUTER_GUARD_ERROR` | runtime | async guard resolver rejected/failed (status error / SSR 500 or mapped 503) |
| `ROUTER_GUARD_TIMEOUT` | runtime | async guard exceeded `timeoutMs` (cancel + error; SSR 503) |
| `ROUTER_ACCESS_DENIED` | runtime | guard denial/forbidden route result (SSR 403) |
| `ROUTER_DUPLICATE_ROUTE` | static | duplicate route `name` or duplicate route pattern/order ambiguity |
| `ROUTER_UNKNOWN_REDIRECT` | static/runtime | redirect target invalid shape |
| `ROUTER_NESTED_INVALID` | static | invalid nested route structure (child path absolute or malformed relative path, `""` index route misplacement) |
| `ROUTER_LAYOUT_INVALID` | static | layout object binds both `$outlet` conflicts/missing required outlet, invalid named slot bindings |
| `ROUTER_SLOT_MISSING` | runtime | required layout/route named slot has no binding/content |
| `ROUTER_UNKNOWN_SLOT` | static/runtime | layout/named slot reference names an undeclared slot |
| `ROUTER_KEEP_ALIVE_INVALID` | static | invalid keep-alive policy object (unknown eviction policy, non-positive `maxEntries`, mode outside `lru`/`fifo`) |
| `ROUTER_TRANSITION_INVALID` | static | transition token/object outside the closed token/object grammar (duration/easing/name/reducedMotion invalid) |
| `ROUTER_REQUIREMENT_INVALID` | static | route `requirements.dataSources[]` malformed, duplicate key, unknown source, or invalid `preload` value |
| `ROUTER_DATA_SOURCE_CONFLICT` | static | route requirement key conflicts with another requirement in the same route chain or document `dataSources` declaration |
| `ROUTER_HEAD_INVALID` | static | malformed head descriptor (`title`/`titleKey`/description/canonical/robots/OG/Twitter/JSON-LD/lang/dir types or invalid URL/JSON-LD shape) |
| `ROUTER_HEAD_CONFLICT` | static | both `titleKey` and `head.title` (or conflicting duplicate head source) in the same head source |

### 4.8 SSR, hydration and codec

| Code | Owner | Trigger |
|---|---|---|
| `HYDRATION_MISMATCH` | runtime (client hydration) | SSR/client structural/value/locale/snapshot divergence (`spec/runtime-v1.md` §9) |
| `SSR_RENDER_ERROR` | runtime (SSR) | node failed during SSR evaluation/render; accessible fallback emitted and diagnostic recorded |
| `UI_SNAPSHOT_TOO_LARGE` | runtime (SSR) | serialized hydration snapshot exceeds configured bound (default 1 MiB, max 8 MiB) |
| `CODEC_JSON_INVALID` | codec | malformed JSON/JSONC JSON grammar |
| `CODEC_JSON_DUPLICATE_KEY` | codec | duplicate object key in JSON/JSONC |
| `CODEC_JSONC_BOM` | codec | UTF-8 BOM present in JSONC/JSON authoring input |
| `CODEC_JSONC_TRAILING_COMMA` | codec | trailing comma rejected |
| `CODEC_JSONC_UNTERMINATED_COMMENT` | codec | block comment missing `*/` |
| `CODEC_YAML_DUPLICATE_KEY` | codec | duplicate mapping key |
| `CODEC_YAML_CYCLE` | codec | cyclic alias/merge |
| `CODEC_YAML_UNSUPPORTED_TAG` | codec | custom tag other than `!expr`/`!logic` |
| `CODEC_YAML_TAG_TYPE` | codec | `!expr`/`!logic` applied to non-string or structural node |
| `CODEC_YAML_MERGE_KEY_UNSUPPORTED` | codec | `<<` merge key |
| `CODEC_YAML_NON_STRING_KEY` | codec | non-string mapping key |
| `CODEC_YAML_MULTI_DOCUMENT` | codec | multi-document YAML stream |
| `CODEC_XML_INVALID` | codec | malformed XML / invalid text / namespace / comment placement |
| `CODEC_XML_XXE` | codec | DTD, entity declaration, external entity or unknown named entity |
| `CODEC_XML_MULTIPLE_ROOTS` | codec | more than one root element |
| `CODEC_XML_TRAILING_CONTENT` | codec | non-whitespace content after root |
| `CODEC_XML_UNKNOWN_ROOT` | codec | root element not one of `ui-document`/`ui-logic`/`ui-router`/`ui-manifest`/`ui-profile` |
| `CODEC_XML_UNKNOWN_ELEMENT` | codec | unknown value/field element or name |
| `CODEC_XML_ATTRIBUTE_INVALID` | codec | missing/extra/invalid attribute (`name` missing, unknown attribute) |
| `CODEC_XML_DUPLICATE_FIELD` | codec | duplicate `<field name>` in one object |
| `CODEC_XML_NUMBER_INVALID` | codec | `<number>` not matching canonical JSON number grammar |
| `CODEC_XML_CDATA_UNSUPPORTED` | codec | CDATA section used |

## 5. Removed pre-release codes

The following old codes are removed and replaced:

| Removed | Replacement |
|---|---|
| `UI_NODE_VARIANT_INVALID` | `UI_UNKNOWN_NODE_KIND` / `UI_DISCRIMINATOR_CONFLICT` |
| `UI_NODE_VERSION_TARGET` | pre-release placeholder removed; node `version` pin + semver resolution are final v1 with `UI_VERSION_UNRESOLVED` / `UI_VERSION_INCOMPATIBLE` / `UI_VERSION_DEPRECATED` / `UI_VERSION_BUMP_REQUIRED` / `UI_MANIFEST_DRIFT` |
| `UI_COMPONENT_UNRESOLVED` | `UI_TYPE_UNRESOLVED` |
| `UI_COMPONENT_INVALID` | `UI_MANIFEST_INVALID` / `UI_TYPE_UNSUPPORTED_PROFILE` |
| `UI_ELSE_WITHOUT_IF` | structurally impossible (`else`/`elif` exist only on `$if`); schema rejection |
| `UI_REPEAT_ITEMS_NOT_ARRAY` | `UI_FOR_ITEMS_NOT_ARRAY` |
| `UI_REPEAT_KEY_INVALID` | `UI_FOR_KEY_INVALID` |
| `UI_REPEAT_KEY_DUPLICATE` | `UI_FOR_KEY_DUPLICATE` |
| `UI_REPEAT_NAME_SHADOWED` | `UI_FOR_NAME_SHADOWED` |
| `STYLE_TOKEN_MISSING` (never shipped) | `STYLE_TOKEN_UNKNOWN` |
| `EXPR_TEXT_LAMBDA_NOT_FIRST_CLASS` (never shipped) | `EXPR_TEXT_SYNTAX` (message explains lambda not first-class) |
| `EXPR_CALL_UNKNOWN` | `EXPR_CALL_UNKNOWN_FN` |
| `EXPR_CALL_ARITY` | `EXPR_CALL_ARG_TYPE` (builtin argument count mismatch is reported as `EXPR_CALL_ARG_TYPE`) |
| `EXPR_CALL_FAILED` | removed; no replacement (builtin failures use their specific error codes) |

Mentions here are explicit removals, not valid codes.
