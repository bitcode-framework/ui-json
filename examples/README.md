# ui-json examples

Every example is validated by `npm run validate:schema` and `npm test`.

## Structure and schema mapping

| Folder | Schema applied | Must |
|---|---|---|
| `positive/ui-json/` (22) | `schema/v1/ui-json.schema.json` | validate |
| `positive/logic/` (6) | `schema/v1/logic.schema.json` | validate |
| `positive/component-manifest/` (8) | `schema/v1/component-manifest.schema.json` | validate |
| `positive/router/` (6) | `schema/v1/router.schema.json` | validate |
| `positive/profile/` (6) | `schema/v1/profile.schema.json` | validate |
| `positive/render-plan/` (8) | `schema/v1/render-plan.schema.json` | validate |
| `positive/conformance/` (30) | `schema/v1/conformance.schema.json` | validate |
| `negative/ui-json/` (70) | `schema/v1/ui-json.schema.json` | be rejected |
| `negative/logic/` (18) | `schema/v1/logic.schema.json` | be rejected |
| `negative/component-manifest/` (29) | `schema/v1/component-manifest.schema.json` | be rejected |
| `negative/router/` (25) | `schema/v1/router.schema.json` | be rejected |
| `negative/profile/` (30) | `schema/v1/profile.schema.json` | be rejected |
| `negative/render-plan/` (26) | `schema/v1/render-plan.schema.json` | be rejected |
| `negative/conformance/` (32) | `schema/v1/conformance.schema.json` | be rejected |
| `negative/semantic/<name>/` (32) | none (schema-valid on purpose) | trigger the expected semantic codes via the test-only checker |

Totals: 86 positive artifacts, 230 schema-negative examples, 32 semantic-negative cases.

Examples are plain definition documents: they contain no `$schema`, `schema_version`,
`specVersion` (except conformance wrappers), no profile field inside documents, and no host
references.

## Positive examples

- `positive/ui-json/` - 22 documents covering `root` + control nodes (`control-flow.json`),
  slots/layout, bindings/`$bind` forwarding (`binding-forward.json`, `wrappers-bind.json`),
  `dataSources`/`meta` (`data-sources-meta.json`), events/actions, typed `command` actions
  (`command-actions.json`), inline logic, `uses` external logic, state initialization, style
  showcase, i18n/a11y, raw HTML (`raw-html-web.json`), multi-root lists, the baseline UI catalog
  and a composite order card with manifest. v1 completeness additions:
  `v1-styling-sugar.json` (`className`, transitions, animations, container queries, print breaks),
  `v1-scoped-slots.json` (typed `accept`, slot args, `$slot` inside `$for`), `v1-form-validation.json`
  (form/field validation rules, custom validator, `[*]` paths) and `v1-effects-hooks.json`
  (`focus`/`scrollTo`/`measure`, hooks, `timeoutMs`, `$for.where`, bounded logic steps).
- `positive/logic/` - external logic modules: computed-only, handlers-only, helpers, order rules
  (computed + handler), pricing and `v1-loops-switch.json` (bounded `for`/`forEach`, `switch`/`match`).
- `positive/component-manifest/` - composite manifests (`composite-minimal`,
  `composite-order-card`, `composite-layout`, `composite-scoped-slots`) and native manifests
  (`native-input`, `native-chart`, `native-raw-html`, `native-scoped-slots`), including typed
  `commands` with `params`/`result`, composite `forward`, semver `dependencies`, `i18n` markers,
  `dataSources` descriptors, `deprecated` markers and scoped-slot `accept`.
- `positive/router/` - minimal router, guards, redirects, full ERP router, `nested-router.json`
  (nested relative/index routes, named layout slot outlets, async guard, keep-alive, transitions,
  requirements, head, meta, error boundary) and standalone `document-head.json`.
- `positive/profile/` - the six v1 capability manifests: `web` (`rawHtml` host opt-in, full
  interactive capabilities, `containerQueries`/`transitions`/`animations` enabled),
  `web-ssr` (`rawHtml: false`, `layerH: false`, `reactive: true`, all 7 states CSS emitted without
  interaction), `flutter` and `react-native` (`rawHtml: false`, `containerQueries: false`), plus
  static `email` and paged `print` (`actions`/`effects`/states empty, `reactive: false`, `print`
  `printBreaks: true`).
- `positive/render-plan/` - `element`, `fragment`, `slot`, `repeat` (items + empty) and `error`
  plan artifacts, including slot root/nested, SSR inert descriptors and `v1-complete-plan.json`
  (node `version`, `rawHtml`, `validationRules`, `dependencies`, slot `args`/`fallback`, style
  container/transition/animation/print-break fields).
- `positive/conformance/` - valid conformance wrappers for all 13 suites: manifest sample plus
  expression/permission/logic/document/profile/action/SSR/text-expression/render-plan/router/styles/
  data-sources/components/codec fixtures. `text-expression-fixture.json` mirrors all 133
  `text-expressions` cases across 7 fixtures (sample 3, grammar 30, sugar 11, lambdas 15, errors 39,
  operators 27, limits 8); `profile-fixture.json` includes a
  router-only `profileCase` (`PROFILE_ROUTER_UNSUPPORTED` on `email`).
  WP-UJ-03 adds 15 mirrored fixture wrappers (30 files total in this folder):
  `document-valid-fixture.json`, `document-diagnostics-fixture.json`, `document-raw-html-fixture.json`,
  `render-plan-control-flow-fixture.json`, `render-plan-elements-fixture.json`,
  `profiles-valid-fixture.json`, `profiles-rejections-fixture.json`, `styles-catalog-fixture.json`,
  `styles-diagnostics-fixture.json`, `router-matching-fixture.json`,
  `router-guards-redirects-fixture.json`, `router-validation-fixture.json`,
  `components-manifests-fixture.json`, `components-registry-fixture.json` and
  `components-composite-contract-fixture.json`; each mirrors the cases of the same-named file under
  `conformance/` (`document/valid.json`, `document/diagnostics.json`, ...).

## Semantic negative examples (schema-valid; test-only checker)

Each folder under `negative/semantic/<name>/` has `case.json` (document file, profile manifest
name or explicit manifest file, optional module/manifest files, expected codes), `document.json`,
and optional module/manifest files. The documents are **valid** against `ui-json.schema.json`; the
rules require resolving references/profiles/manifests. They are verified by the test-only checker
[`../test/helpers/semantics.mjs`](../test/helpers/semantics.mjs) - this is a test harness, not a
runtime validator and it is not claimed as one. The normative rules and codes live in
[`../spec/diagnostics-v1.md`](../spec/diagnostics-v1.md).

| Folder | Expected code |
|---|---|
| `bind-invalid` | `UI_BIND_INVALID` |
| `bind-not-bindable` | `UI_BIND_NOT_BINDABLE` |
| `command-input-invalid` | `UI_COMMAND_INPUT_INVALID` |
| `command-target-unknown` | `UI_COMMAND_TARGET_UNKNOWN` |
| `command-unknown` | `UI_COMMAND_UNKNOWN` |
| `datasource-unknown` | `UI_DATASOURCE_UNKNOWN` |
| `effect-path-root-invalid` | `UI_EFFECT_PATH_ROOT_INVALID` |
| `event-undeclared` | `UI_EVENT_UNDECLARED` |
| `event-unknown` | `UI_EVENT_UNKNOWN` |
| `expr-op-arity` | `EXPR_OP_ARITY` |
| `for-name-shadowed` | `UI_FOR_NAME_SHADOWED` |
| `i18n-key-not-literal` | `UI_I18N_KEY_NOT_LITERAL` |
| `i18n-params-without-key` | `UI_I18N_PARAMS_WITHOUT_KEY` |
| `id-duplicate` | `UI_ID_DUPLICATE` |
| `logic-arity-mismatch` | `LOGIC_ARITY_MISMATCH` |
| `logic-callaction-in-computed` | `LOGIC_CALLACTION_ACTION_INVALID` |
| `logic-name-duplicate` | `LOGIC_NAME_DUPLICATE` |
| `logic-name-shadowed` | `LOGIC_NAME_SHADOWED` |
| `logic-ref-kind-mismatch` | `LOGIC_REF_KIND_MISMATCH` |
| `logic-ref-unresolved` | `LOGIC_REF_UNRESOLVED` |
| `logic-ref-unresolved-external` | `LOGIC_REF_UNRESOLVED` |
| `meta-reserved-write` | `UI_META_RESERVED_WRITE` |
| `profile-action-unsupported` | `PROFILE_ACTION_UNSUPPORTED` |
| `profile-command-unsupported` | `PROFILE_COMMAND_UNSUPPORTED` |
| `profile-effect-unsupported` | `PROFILE_EFFECT_UNSUPPORTED` |
| `profile-rawhtml-unsupported` | `PROFILE_RAWHTML_UNSUPPORTED` |
| `profile-style-unsupported` | `PROFILE_STYLE_UNSUPPORTED` |
| `rawhtml-source-invalid` | `UI_RAWHTML_SOURCE_INVALID` |
| `slot-repeat-forbidden` | `UI_SLOT_REPEAT_FORBIDDEN` |
| `slot-undeclared` | `UI_SLOT_UNDECLARED` |
| `style-token-namespace-mismatch` | `STYLE_VALUE_INVALID` |
| `style-token-unknown` | `STYLE_TOKEN_UNKNOWN` |

The checker also runs over all 22 positive `ui-json` documents against the `web` profile with all
positive manifests and logic modules loaded, and asserts zero findings. Style checks additionally map
each property to its allowed token namespace (`STYLE_VALUE_INVALID`) and gate style support against
the profile capability manifest/table (`PROFILE_STYLE_UNSUPPORTED`). Scoped-slot outlets inside
`$for` are accepted when the slot declares `accept` and the outlet supplies every required arg.
`ui/raw-html` source shape is flagged as `UI_RAWHTML_SOURCE_INVALID` when a source prop is missing or
duplicated or `asset`/`src` is not a static string.

Additional lock tests:
- `test/schema.test.mjs` - schema-level probes for every schema surface (wrappers, control nodes,
  commands, manifest tiers, router guards/redirects, style tokens, logic steps, profile
  invariants, render-plan kinds, conformance expect kinds, path grammar).
- `test/semantic.test.mjs` - all 32 semantic-negative cases produce exactly their expected codes.
- `test/render-plan.test.mjs` - deterministic key algorithm, repeat/empty/slot/fragment/error plan
  shapes, inert SSR descriptors, pruned schema defs and spec assertions.
- `test/operators.test.mjs`, `test/permission.test.mjs`, `expressions-*.test.mjs`,
  `conformance-text-runner.test.mjs` - expression reference-core semantics (incl. text parser/
  canonicalizer, A5/i18n/object builtins, optional paths), text-suite runner pass/fail/skip and the
  frozen legacy fixtures.
- `test/compiler.test.mjs`, `test/style.test.mjs`, `test/components.test.mjs`,
  `test/profile.test.mjs`, `test/router.test.mjs`, `test/form.test.mjs` - WP-UJ-03 unit suites for
  `compileDocument`/`renderPlan`, the style engine, component manifest/registry/raw-html, profiles
  and hydration snapshots, router validate/compile/resolve and the form validation rule compiler;
  `test/conformance-runner.test.mjs` covers pass/fail/mismatch/skip for every implemented suite.
