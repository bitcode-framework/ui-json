# ui-json examples

Every example is validated by `npm run validate:schema` and `npm test`.

## Structure and schema mapping

| Folder | Schema applied | Must |
|---|---|---|
| `positive/ui-json/` (18) | `schema/v1/ui-json.schema.json` | validate |
| `positive/logic/` (5) | `schema/v1/logic.schema.json` | validate |
| `positive/component-manifest/` (6) | `schema/v1/component-manifest.schema.json` | validate |
| `positive/router/` (4) | `schema/v1/router.schema.json` | validate |
| `positive/profile/` (4) | `schema/v1/profile.schema.json` | validate |
| `positive/render-plan/` (7) | `schema/v1/render-plan.schema.json` | validate |
| `positive/conformance/` (9) | `schema/v1/conformance.schema.json` | validate |
| `negative/ui-json/` (49) | `schema/v1/ui-json.schema.json` | be rejected |
| `negative/logic/` (14) | `schema/v1/logic.schema.json` | be rejected |
| `negative/component-manifest/` (22) | `schema/v1/component-manifest.schema.json` | be rejected |
| `negative/router/` (14) | `schema/v1/router.schema.json` | be rejected |
| `negative/profile/` (22) | `schema/v1/profile.schema.json` | be rejected |
| `negative/render-plan/` (20) | `schema/v1/render-plan.schema.json` | be rejected |
| `negative/conformance/` (25) | `schema/v1/conformance.schema.json` | be rejected |
| `negative/semantic/<name>/` (31) | none (schema-valid on purpose) | trigger the expected semantic codes via the test-only checker |

Totals: 53 positive artifacts, 166 schema-negative examples, 31 semantic-negative cases.

Examples are plain definition documents: they contain no `$schema`, `schema_version`,
`specVersion` (except conformance wrappers), no profile field inside documents, and no host
references.

## Positive examples

- `positive/ui-json/` - 18 documents covering `root` + control nodes (`control-flow.json`),
  slots/layout, bindings/`$bind` forwarding (`binding-forward.json`, `wrappers-bind.json`),
  `dataSources`/`meta` (`data-sources-meta.json`), events/actions, typed `command` actions
  (`command-actions.json`), inline logic, `uses` external logic, state initialization, style
  showcase, i18n/a11y, raw HTML (`raw-html-web.json`), multi-root lists, the baseline UI catalog
  and a composite order card with manifest.
- `positive/logic/` - external logic modules: computed-only, handlers-only, helpers, order rules
  (computed + handler) and pricing.
- `positive/component-manifest/` - composite manifests (`composite-minimal`,
  `composite-order-card`, `composite-layout`) and native manifests (`native-input`, `native-chart`,
  `native-raw-html`), including typed `commands` with `params`/`result` and composite `forward`.
- `positive/router/` - minimal router, guards, redirects and a full ERP router.
- `positive/profile/` - the four interactive v1 capability manifests: `web` (`rawHtml: true`,
  `layerH: true`), `web-ssr` (`rawHtml: false`, `layerH: false`), `flutter` (`rawHtml: false`) and
  `react-native` (`rawHtml: false`). `email`/`print` profile families are v1 in WP-UJ-02d (same
  edition).
- `positive/render-plan/` - `element`, `fragment`, `slot`, `repeat` (items + empty) and `error`
  plan artifacts, including slot root/nested and SSR inert descriptors.
- `positive/conformance/` - valid conformance wrappers: manifest sample, expression/permission
  fixtures, document/logic/profile fixtures, render-plan fixture with `kind: plan`, SSR fixture
  with `kind: ssr`, and text-expression fixture with `kind: canonical`/`error`.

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
| `slot-repeat-forbidden` | `UI_SLOT_REPEAT_FORBIDDEN` |
| `slot-undeclared` | `UI_SLOT_UNDECLARED` |
| `style-token-namespace-mismatch` | `STYLE_VALUE_INVALID` |
| `style-token-unknown` | `STYLE_TOKEN_UNKNOWN` |

The checker also runs over all 18 positive `ui-json` documents against the `web` profile with all
positive manifests and logic modules loaded, and asserts zero findings. Style checks additionally map
each property to its allowed token namespace (`STYLE_VALUE_INVALID`) and gate style support against
the profile capability manifest/table (`PROFILE_STYLE_UNSUPPORTED`).

Additional lock tests:
- `test/schema.test.mjs` - schema-level probes for every schema surface (wrappers, control nodes,
  commands, manifest tiers, router guards/redirects, style tokens, logic steps, profile
  invariants, render-plan kinds, conformance expect kinds, path grammar).
- `test/semantic.test.mjs` - all 31 semantic-negative cases produce exactly their expected codes.
- `test/render-plan.test.mjs` - deterministic key algorithm, repeat/empty/slot/fragment/error plan
  shapes, inert SSR descriptors, pruned schema defs and spec assertions.
- `test/operators.test.mjs`, `test/permission.test.mjs`, `expressions-*.test.mjs` - expression
  reference-core semantics and the frozen legacy fixtures.
