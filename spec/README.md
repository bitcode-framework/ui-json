# ui-json specification — edition v1

Status: **normative v1 specification (locked contract + Amendment 1 + Amendment 2 + Amendment 3),
complete for edition v1 with zero feature deferral (WP-UJ-02d), + TypeScript reference core for
expressions (WP-UJ-02/02b/02c), the static compile plane (WP-UJ-03: document validation,
components, style, profiles/hydration, router, form rules, compiler/RenderPlan) and the runtime
reference (WP-UJ-04: logic, actions/effects, dataSources, form runtime, overlays, SSR renderer)**.
The v1 spec covers Style AST + `className` utility sugar, expression
text grammar + nested lambdas, component manifest + typed commands + scoped slots + version pin,
router (nested routes/`$outlet`/layout slots/async guards/keep-alive/transitions/route data/head +
standalone document head), data/meta/forms/validation, runtime (race-safe dataSources, concurrency/
pending/cancellation, `onStart`/`onSettled`, effects `focus`/`scrollTo`/`measure`, host overlay
manager, hydration/SSR errors), six output profiles (`web`, `web-ssr`, `flutter`, `react-native`,
`email`, `print`), codecs (JSONC, YAML 1.2 + opt-in tags, typed UI-XML v1), version/deprecation
policy and tooling/package contracts (Q66/Q75/TS dist). Every v1 capability has normative spec +
schema + examples + fixtures. The core runner implements twelve suites directly and executes the
`codec` suite through injected codec packages; without injected codecs it reports `codec` as an
explicit `SKIP` (see [roadmap](#roadmap)).

## Normative language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHOULD**, **SHOULD NOT**, **MAY** are to be
interpreted as described in RFC 2119. A conforming implementation MUST implement every MUST rule
of the parts listed in [conformance-v1.md](conformance-v1.md) for the features it implements.

## Terminology

| Term | Meaning |
|---|---|
| **Document** | A `ui-json` definition file (`.json`/YAML authoring) rooted at `spec/language-v1.md`'s document object. Its identity is its file path (path-identified), never its `name`. |
| **Node** | `ComponentNode \| ControlNode` (`$if`, `$for`, `$slot`). Every node-list position accepts one node or a non-empty array. |
| **Component type** | `<namespace>/<name>` logical identity resolved via a **Component Manifest**; no paths, no implicit/reflection components. Node `version` pins an exact semver; manifest dependencies are ranges resolved to the highest satisfying version. |
| **Composite / native component** | Composite = document + manifest (`inputs`/`slots` contract from the document, including typed slot `accept` args); native = manifest with props/events/slots/commands + per-profile `implementation`. |
| **Typed command** | Manifest `commands` declaration (native params/result; composite `forward`), invoked only by the `command` action (action enum 7). |
| **Expression AST** | Canonical JSON expression tree (5 node kinds) in [expressions-v1.md](expressions-v1.md); text grammar in [expression-text-v1.md](expression-text-v1.md) canonicalizes to it. Nested lambdas use the same node kinds (max depth 2). |
| **Scope** | Explicit evaluation scope (`values`, `meta`, `data`, `services`, `permissions`, `args`) and sigils (`$self`, `$parent`, `$root`, `$index`). |
| **Logic** | Inline `logic` block or external logic module (`uses`). Layers: **Layer P** (computed/pure) and **Layer H** (handlers). Bounded `for`/`forEach`, `switch`/`match`; `while`/`eval` are permanent non-goals. |
| **Profile** | Output target with declared capabilities (closed set of six): `web`, `web-ssr`, `flutter`, `react-native`, `email`, `print`. |
| **Capability manifest** | The profile declaration validated by `schema/v1/profile.schema.json`. |
| **Style AST** | Typed style object in [style-v1.md](style-v1.md) (`style` + `className` utility sugar on ComponentNode: base + states + containerBreakpoints + breakpoints + container + transition + animation; no raw CSS). |
| **CompiledDocument** | Static, scope-free cacheable artifact ([render-plan-v1.md](render-plan-v1.md) §2). |
| **RenderPlan** | Per-render-pass artifact `CompiledDocument + scope + profile`, validated by `schema/v1/render-plan.schema.json`; consumed by renderers. |
| **DataSource** | Document `dataSources` key referencing a host source; status at `meta.data.<key>` with request generation/abort/dedup ([data-v1.md](data-v1.md)). |
| **RouterDocument / DocumentHead** | Separate router artifact ([router-v1.md](router-v1.md)) with nested routes, `$outlet`, named layout slots, guards, keep-alive, transitions, requirements and head/standalone `DocumentHead`; not a ui-json document. |
| **Action / effect** | Declarative IO/command descriptor (7 types) and effect (12 types) ([runtime-v1.md](runtime-v1.md)), with `onStart`/`onSuccess`/`onError`/`onSettled` hooks. |
| **Wrapper** | Conformance manifest/fixture file that may carry `specVersion: "v1"`. |

## Spec map

| File | Normative subject |
|---|---|
| [language-v1.md](language-v1.md) | Document model, node/control node shapes, `props` unified + `$expr`/`$bind`/`$literal`, `state`, `dataSources`, `uses`, `logic`, `root`, slots, i18n, a11y, limits, removed surface. |
| [style-v1.md](style-v1.md) | Style AST shape, closed property catalog, tokens, states, breakpoints, container queries, transitions/animations, print breaks, `className` utility sugar, box model, precedence/merging, RenderPlan canonical style, six-profile mappings, diagnostics, permanent non-goals. |
| [data-v1.md](data-v1.md) | `dataSources` (race/abort/dedup/status/hooks/kind), `meta` baseline (`pending`/`dirty`), event payload/`emit` boundary, `args` reserved names, `ref`/handler/`callAction` input rules, typed component `command` action, composite inputs/init order/form lifecycle/declarative validation rules. |
| [logic-v1.md](logic-v1.md) | Inline/external exports, `computed`/`handlers`, op-keyed steps, bounded `for`/`forEach`, `switch`/`match`, naming, `uses`, limits, logic diagnostics, permanent non-goals. |
| [runtime-v1.md](runtime-v1.md) | Event dispatch, actions (7), effects (12: incl. `focus`/`scrollTo`/`measure`), lifecycle hooks (`onStart`/`onSettled`), concurrency/pending/cancellation, `ActionResult`, scope, bindings, host services + overlay manager, hydration/SSR error handling, runtime diagnostics. |
| [expressions-v1.md](expressions-v1.md) | Canonical expression AST, 27 operators, path grammar/authorization, 70 legacy builtins + A5 additive builtins + `i18n.t`/`object.get`, nested lambdas (depth 2), budgets, error vocabulary, validation order, legacy compatibility. |
| [expression-text-v1.md](expression-text-v1.md) | Authoring text grammar (EBNF, precedence, literals, paths/sigils, sugar, nested lambda text/canonicalization, builtins incl. `i18n.t`/`object.get`, text errors/limits). |
| [render-plan-v1.md](render-plan-v1.md) | `CompiledDocument` vs `RenderPlan`, node kinds (5), key derivation, ordering, effective flags/bindings, `className`/style resolution, deferred descriptors/hooks, router/validation/raw-html compilation, parity, limits. |
| [profiles-v1.md](profiles-v1.md) | Six profiles (`web`, `web-ssr`, `flutter`, `react-native`, `email`, `print`); capability manifest, fail-loud checks, `web-ssr` + hydration snapshot + parity, complete email/print contracts, Compose/SwiftUI permanent out-of-product, baseline manifests. |
| [components-v1.md](components-v1.md) | Manifest as static ABI (+ strict manifest gates `generate`/`check`/semver guard), composite/native shapes, typed commands/forward, scoped slots + `accept`/args, manifest `i18n`/`dataSources`/`deprecated`/`version`/`dependencies`, registry/version resolution, props/slots/events/a11y, `$bind` forwarding, baseline `ui/*` catalog + normative `ui/raw-html` sanitizer. |
| [router-v1.md](router-v1.md) | `RouterDocument` + standalone `DocumentHead`, nested routes/relative+index paths, `$outlet` + named layout slots, async guards, keep-alive, transitions, requirements/preload, head/SEO/JSON-LD, meta inheritance, error boundaries, SSR HTTP mapping, diagnostics. |
| [codec-v1.md](codec-v1.md) | Canonical JSON, JSONC comments, YAML 1.2 data-mode + `!expr`/`!logic` tags/restrictions/round-trip, typed UI-XML v1 uniform grammar, version/deprecation/migration policy, Q66/Q75/TS dist final, codec package placement, formatter, tooling diagnostics. |
| [diagnostics-v1.md](diagnostics-v1.md) | Diagnostic shape, final code registry (full v1 completeness codes), ownership/severity, stable paths, removed codes. |
| [conformance-v1.md](conformance-v1.md) | Manifest/fixture wrappers, 13 suites/case forms, expect kinds, runner contract (implemented suites + SKIP rules), frozen expression fixtures. |

## Schema map (`schema/v1/`)

| Schema | `$id` | Validates |
|---|---|---|
| `ui-json.schema.json` | `…/schema/v1/ui-json.schema.json` | A ui-json document (incl. inline logic, values/wrappers, `className`/style, actions/effects/hooks, commands, scoped slots, validation rules). |
| `logic.schema.json` | `…/schema/v1/logic.schema.json` | An external logic module (bounded loops, `switch`/`match`). |
| `component-manifest.schema.json` | `…/schema/v1/component-manifest.schema.json` | A composite or native component manifest (incl. typed `commands`, `i18n`, `dataSources`, `deprecated`, `version`, `dependencies`). |
| `router.schema.json` | `…/schema/v1/router.schema.json` | A `RouterDocument` or standalone `DocumentHead` (`oneOf`). |
| `render-plan.schema.json` | `…/schema/v1/render-plan.schema.json` | A `RenderPlan` artifact (six profiles, canonical style, router/hook/raw-html fields). |
| `profile.schema.json` | `…/schema/v1/profile.schema.json` | A profile capability manifest (all six v1 profiles). |
| `conformance.schema.json` | `…/schema/v1/conformance.schema.json` | A conformance manifest or fixture wrapper (13 suites, all case forms/expect kinds). |

`$id` base is `https://bitcode-framework.github.io/ui-json/schema/v1/`. Schemas are self-contained:
every `$ref` is local (`#/$defs/...`), shared definitions are byte-identical across files and
guarded by a drift test (`test/drift.test.mjs`). Style/data/meta parts are `$defs` inside the
document-related schemas (no separate style/data root schema). No URL in this repository is an API
endpoint; `$id` values are identifiers only.

## Artifact markers

- **Definition artifacts** (ui-json documents, external logic modules, component manifests,
  RouterDocuments, RenderPlans, profile manifests) **MUST NOT** contain `$schema`,
  `schema_version`, `specVersion`, or `profile` document markers. `RenderPlan.profile` is an
  artifact field of the plan root, not a document marker. JSON Schema rejects unknown fields.
- **Conformance wrappers** (fixture files and the manifest) may carry `specVersion: "v1"` at their
  root. That is the only place the marker is allowed.
- The external logic module `version` field is artifact metadata (semver of that module), not a
  schema version marker.
- JSON Schema files themselves carry `$schema` (draft 2020-12 meta) and `$id` as required by JSON
  Schema.

## Validation layers

| Layer | Input | Checks | Output |
|---|---|---|---|
| 1. Structural | one artifact | JSON Schema `schema/v1/*` | accept/reject; `UI_SCHEMA_INVALID`/`LOGIC_SCHEMA_INVALID` style diagnostics for runtime validators |
| 2. Semantic | document + manifests + profile capability manifest + `uses` targets | reference resolution, name/type checks, arity, wrappers, styles, commands, capabilities ([diagnostics-v1.md](diagnostics-v1.md)) | diagnostics with stable codes |
| 3. Runtime | validated document + scope/data/actions | expression/logic evaluation, condition/repeat resolution, action dispatch | RenderPlan, `ActionResult`, diagnostics |

Layer 1 is fully described by the JSON Schema files. Layer 2 rules in
[diagnostics-v1.md](diagnostics-v1.md) are **not** all expressible in JSON Schema; implementations
MUST enforce them. Negative semantic examples are verified by a test-only checker
(`test/helpers/semantics.mjs`) and are explicitly not claimed to be runtime validator code.

## Versioning

- Edition `v1` is owned by this package; there is no in-document version field.
- Pre-release v1 is revised in place through WP + reviewer (this WP does so). After release, breaking
  changes to the language, expression AST, logic AST, RenderPlan, profile capability contract or
  diagnostic codes require a new edition (`v2`) plus a migration note. Additive, non-breaking
  changes MAY ship within `v1` only when every required runtime can implement them and conformance
  fixtures cover them.
- Package major and schema directory major track the edition (`schema/v1/`).
- Logic module `version` is the artifact's own semver; `uses` pins it for cross-module references
  ([logic-v1.md](logic-v1.md)). Component manifest `version` follows semver contract rules
  ([components-v1.md](components-v1.md) §2); per-node `version` pinning and manifest
  `dependencies` resolution are final v1 ([components-v1.md](components-v1.md) §4). Document
  edition is package/schema owned; tooling metadata uses the separate envelope
  ([codec-v1.md](codec-v1.md) §5).
- Conformance case ids are stable forever; a case is deprecated, never renamed. The 13 expression
  fixtures (214 cases) are frozen byte-identically.

## Roadmap

| Work package | Scope | Status |
|---|---|---|
| WP-UJ-01 | Specification + JSON Schema + conformance contract + examples/tests/CI | Done |
| WP-UJ-02 | TypeScript reference core: expression evaluator/validator + 122 migrated conformance cases + runner | Done |
| WP-UJ-02b | In-place v1 spec revision to locked contract (+Amendment 1/2), Style AST, new specs/schemas/examples/tests, TS toolchain | Done |
| WP-UJ-02d | v1 completeness (Amendment 3, zero deferral): every remaining v1 feature finalized in spec/schema/examples/conformance/tests; six profiles; Q66/Q75/TS dist pinned | Done (this WP) |
| WP-UJ-02c | Expression text parser/canonicalizer (incl. nested lambda depth 2) + additive A5 builtins (`types.*`, `array.append/removeAt/concat`) + `i18n.t`/`object.get` | Done (this WP) |
| WP-UJ-03 | Document validation, control flow, RenderPlan compiler, profiles + `CompiledDocument` | Done (this WP) |
| WP-UJ-04 | Runtime reference v1 (logic Layer P/H, actions/effects, dataSources, forms, overlays, SSR) and logic/actions/data-sources/ssr conformance | Done (this WP) |
| WP-UJ-05 | Go conforming core in `packages/ui-json/go`: expressions, text parser/canonicalizer, logic runtime (Layer P/H), document validation, RenderPlan compiler, Go conformance runner + CLI (9 suites PASS / 807 cases; 4 explicit SKIP / 57 cases) | Done |
| WP-UJ-06 | Codec packages, CLI `ui-json`, Q66 web/Nuxt codegen, manifest generate/check, static playground | Done |

`src/expressions/` is the expression reference core (pure TypeScript, zero runtime dependencies,
no host/Node access), `src/validation/`, `src/components/`, `src/style/`, `src/profile/`,
`src/router/`, `src/form/` and `src/compiler/` are the WP-UJ-03 static compile plane,
`src/runtime/` is the WP-UJ-04 runtime reference (logic, actions/effects, dataSources, form
runtime, overlays, SSR renderer), and `src/conformance/` is the pure conformance runner module;
`packages/` and `docs/playground/` are the WP-UJ-06 tooling layer, `go/` is the WP-UJ-05 Go
conforming core (`github.com/bitcode-framework/ui-json/go`), and `scripts/`/`test/` remain
non-production checks. The v1 contract (spec, schema, examples, conformance cases) is complete for
every edition-v1 feature; `scripts/run-conformance.mjs` injects the codecs and executes all 13
suites (864 cases, 864 passed), while the core runner without injection executes 12 suites (857
cases) and reports `codec` (7 cases) as explicit `SKIP`. Permanent non-goals are recorded per spec
(no raw method bag, hidden overlay registry, `$fragment`, raw CSS/SCSS, CEL cost model, unbounded
loops, Compose/SwiftUI targets, AOT document codegen).

## License

MIT — see [../LICENSE](../LICENSE).
