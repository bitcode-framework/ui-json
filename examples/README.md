# ui-json examples

Every example is validated by `npm run validate:schema` and `npm test`.

## Structure and schema mapping

| Folder | Schema applied | Must |
|---|---|---|
| `positive/ui-json/` | `schema/v1/ui-json.schema.json` | validate |
| `positive/logic/` | `schema/v1/logic.schema.json` | validate |
| `positive/profile/` | `schema/v1/profile.schema.json` | validate |
| `positive/render-plan/` | `schema/v1/render-plan.schema.json` | validate |
| `positive/conformance/` | `schema/v1/conformance.schema.json` | validate |
| `negative/ui-json/` | `schema/v1/ui-json.schema.json` | be rejected |
| `negative/logic/` | `schema/v1/logic.schema.json` | be rejected |
| `negative/profile/` | `schema/v1/profile.schema.json` | be rejected |
| `negative/conformance/` | `schema/v1/conformance.schema.json` | be rejected |
| `negative/semantic/<name>/` | none (schema-valid on purpose) | trigger the expected semantic codes via the test-only checker |

Examples are plain definition documents: they contain no `$schema`, `schema_version`,
`specVersion` (except conformance wrappers), no profile field inside documents, and no host
references.

## Positive examples

- `positive/ui-json/page-form.json` — order entry page: inputs/slots/logic/uses, `page.form` block,
  child components, `visible`, `repeat` (item `as`/`index`/`key`/`empty`), bindings, and every
  action class (`local`, `handler`, `url`, `model`, `operation` via `callAction`, `ref`).
- `positive/ui-json/component-fragment.json` — reusable currency field fragment with typed
  inputs, slot fallback, inherited `readOnly`, local effects.
- `positive/logic/order-rules.json` — external logic module: Layer P pure exports
  (`lineSubtotal`, `computeTotal`) and a Layer H handler (`submitOrder`) with `callAction`
  operation.
- `positive/profile/web.json`, `web-ssr.json`, `flutter.json` — the three v1 capability manifests
  (web-ssr: `layerH: false`, `rawHtml: false`; flutter: `rawHtml: false`).
- `positive/render-plan/page-plan.json` — RenderPlan artifact with `element`, `slot`, `repeat`,
  `hidden` nodes, a deferred action and a warning diagnostic.
- `positive/conformance/sample-fixture.json` — expression conformance wrapper with `value`,
  `denied` and `error` cases (including an intentionally invalid candidate AST).

## Schema-level negative examples

| File | Expected reason |
|---|---|
| `negative/ui-json/unknown-top-level-field.json` | `profile` is not a document field |
| `negative/ui-json/inline-computed-callaction.json` | `callAction` is not a Layer P statement |
| `negative/ui-json/node-two-variants.json` | node has both `blockId` and `componentRef` |
| `negative/ui-json/uses-cross-module-missing-pin.json` | cross-module `uses` missing `version`/`sha256` |
| `negative/ui-json/in-document-schema-marker.json` | `$schema` is forbidden in documents |
| `negative/ui-json/bindings-visible-legacy.json` | `visible` is node-level, not a bindings key |
| `negative/logic/forbidden-while.json` | `while` is not a logic statement |
| `negative/logic/forbidden-class.json` | `class` is not a logic statement |
| `negative/logic/forbidden-try.json` | `try`/`catch` is not a logic statement |
| `negative/logic/pure-callaction.json` | Layer P cannot call actions |
| `negative/logic/eval-export.json` | `eval` is a reserved export name |
| `negative/profile/web-ssr-rawhtml-true.json` | `web-ssr` must have `rawHtml: false` |
| `negative/profile/web-ssr-layerh-true.json` | `web-ssr` must have `layerH: false` |
| `negative/profile/flutter-rawhtml-true.json` | `flutter` must have `rawHtml: false` |
| `negative/profile/reserved-email-profile.json` | `email` is reserved, not a v1 profile |
| `negative/profile/unknown-capability-field.json` | unknown capability field |
| `negative/conformance/bad-expect-kind.json` | `expect.kind` is not in the closed enum |
| `negative/conformance/manifest-missing-specversion.json` | manifest requires `specVersion: "v1"` |
| `negative/conformance/case-missing-scope.json` | expression case requires `scope` |

## Semantic negative examples (schema-valid; test-only checker)

Each folder under `negative/semantic/<name>/` has `case.json` (document file, profile manifest
name, optional module files, expected codes), `document.json`, and optional logic module files.
The documents are **valid** against `ui-json.schema.json`; the rules below require resolving
references/profiles. They are verified by the test-only checker
[`../test/helpers/semantics.mjs`](../test/helpers/semantics.mjs) — this is a test harness, not a
runtime validator and it is not claimed as one. The normative rules and codes live in
[`../spec/diagnostics-v1.md`](../spec/diagnostics-v1.md).

| Folder | Expected code |
|---|---|
| `logic-ref-missing-export` | `LOGIC_REF_UNRESOLVED` |
| `logic-ref-kind-mismatch` | `LOGIC_REF_KIND_MISMATCH` |
| `logic-name-shadowed` | `LOGIC_NAME_SHADOWED` |
| `logic-name-duplicate` | `LOGIC_NAME_DUPLICATE` |
| `logic-arity-mismatch` | `LOGIC_ARITY_MISMATCH` |
| `profile-rawhtml-ssr` | `PROFILE_RAWHTML_UNSUPPORTED` |
| `profile-layerh-ssr` | `PROFILE_LAYER_H_UNSUPPORTED` |
| `profile-block-unsupported` | `PROFILE_BLOCK_UNSUPPORTED` |
| `profile-action-unsupported` | `PROFILE_ACTION_UNSUPPORTED` |
| `node-version-target` | `UI_NODE_VERSION_TARGET` |

The checker also runs over the positive documents (`page-form`, `component-fragment`) against the
`web` profile and asserts zero findings.
