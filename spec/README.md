# ui-json specification — edition v1

Status: **normative v1 specification (locked contract + Amendment 1 + Amendment 2 + Amendment 3) +
TypeScript reference core for expressions (WP-UJ-02)**. WP-UJ-02b revises the pre-release v1 spec in
place to `ADR-026` Lampiran A (firm) (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`), adds the Style
AST, expression text grammar, component manifest + typed commands, router, data/meta/events/args,
profiles/hydration and codec contracts, rewrites schemas/examples/tests, and introduces the TS
toolchain (`typescript` pinned devDependency + `tsconfig.json`). Amendment 3: no feature is deferred
to `v1.x`; remaining v1 completeness scope is in WP-UJ-02d (still edition v1). Document validation,
the logic interpreter, the RenderPlan compiler, the expression text parser and the Go module are
not implemented yet (see [roadmap](#roadmap)).

## Normative language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHOULD**, **SHOULD NOT**, **MAY** are to be
interpreted as described in RFC 2119. A conforming implementation MUST implement every MUST rule
of the parts listed in [conformance-v1.md](conformance-v1.md) for the features it implements.

## Terminology

| Term | Meaning |
|---|---|
| **Document** | A `ui-json` definition file (`.json`/YAML authoring) rooted at `spec/language-v1.md`'s document object. Its identity is its file path (path-identified), never its `name`. |
| **Node** | `ComponentNode \| ControlNode` (`$if`, `$for`, `$slot`). Every node-list position accepts one node or a non-empty array. |
| **Component type** | `<namespace>/<name>` logical identity resolved via a **Component Manifest**; no paths, no implicit/reflection components. |
| **Composite / native component** | Composite = document + manifest (`inputs`/`slots` contract from the document); native = manifest with props/events/slots/commands + per-profile `implementation`. |
| **Typed command** | Manifest `commands` declaration (native params/result; composite `forward`), invoked only by the `command` action (action enum 7). |
| **Expression AST** | Canonical JSON expression tree (5 node kinds) in [expressions-v1.md](expressions-v1.md); text grammar in [expression-text-v1.md](expression-text-v1.md) canonicalizes to it. |
| **Scope** | Explicit evaluation scope (`values`, `meta`, `data`, `services`, `permissions`, `args`) and sigils (`$self`, `$parent`, `$root`, `$index`). |
| **Logic** | Inline `logic` block or external logic module (`uses`). Layers: **Layer P** (computed/pure) and **Layer H** (handlers). |
| **Profile** | Output target with declared capabilities: `web`, `web-ssr`, `flutter`, `react-native`. |
| **Capability manifest** | The profile declaration validated by `schema/v1/profile.schema.json`. |
| **Style AST** | Typed style object in [style-v1.md](style-v1.md) (`style` on ComponentNode: base + states + breakpoints; no CSS strings/Tailwind). |
| **CompiledDocument** | Static, scope-free cacheable artifact ([render-plan-v1.md](render-plan-v1.md) §2). |
| **RenderPlan** | Per-render-pass artifact `CompiledDocument + scope + profile`, validated by `schema/v1/render-plan.schema.json`; consumed by renderers. |
| **DataSource** | Document `dataSources` key referencing a host source; status at `meta.data.<key>` ([data-v1.md](data-v1.md)). |
| **RouterDocument** | Separate router artifact ([router-v1.md](router-v1.md)), not a ui-json document. |
| **Action / effect** | Declarative IO/command descriptor (7 types) and effect (9 types) ([runtime-v1.md](runtime-v1.md)). |
| **Wrapper** | Conformance manifest/fixture file that may carry `specVersion: "v1"`. |

## Spec map

| File | Normative subject |
|---|---|
| [language-v1.md](language-v1.md) | Document model, node/control node shapes, `props` unified + `$expr`/`$bind`/`$literal`, `state`, `dataSources`, `uses`, `logic`, `root`, slots, i18n, a11y, limits, removed surface. |
| [style-v1.md](style-v1.md) | Style AST shape, closed property catalog, tokens, states, breakpoints, box model, precedence/merging, RenderPlan canonical style, diagnostics. |
| [data-v1.md](data-v1.md) | `dataSources`, `meta` baseline, event payload/`emit` boundary, `args` reserved names, `ref`/handler/`callAction` input rules, typed component `command` action. |
| [logic-v1.md](logic-v1.md) | Inline/external exports, `computed`/`handlers`, op-keyed steps, naming, `uses`, limits, logic diagnostics. |
| [runtime-v1.md](runtime-v1.md) | Event dispatch, actions (7), effects (9), lifecycle, `ActionResult`, scope, bindings, host services, runtime diagnostics. |
| [expressions-v1.md](expressions-v1.md) | Canonical expression AST, 25 operators, path grammar/authorization, 70 builtins + A5 additive builtins, budgets, error vocabulary, validation order, legacy compatibility. |
| [expression-text-v1.md](expression-text-v1.md) | Authoring text grammar (EBNF, precedence, literals, paths/sigils, sugar, lambda text, canonicalization, text errors/limits). |
| [render-plan-v1.md](render-plan-v1.md) | `CompiledDocument` vs `RenderPlan`, node kinds (5), key derivation, ordering, effective flags/bindings, deferred descriptors, parity, limits. |
| [profiles-v1.md](profiles-v1.md) | Interactive profiles (`web`, `web-ssr`, `flutter`, `react-native`); v1 profile family closed set is six with `email`/`print` normative in WP-UJ-02d (same edition); capability manifest, fail-loud checks, `web-ssr` + hydration snapshot + parity, baseline manifests. |
| [components-v1.md](components-v1.md) | Manifest as static ABI (+ strict manifest gates `generate`/`check`/semver guard), composite/native shapes, typed commands/forward, registry/resolution, props/slots/events/a11y, `$bind` forwarding, baseline `ui/*` catalog + `ui/raw-html` sanitizer. |
| [router-v1.md](router-v1.md) | `RouterDocument` shape, path grammar/first-match, params/query, route scope/guards, redirects, layout/title, navigate, SSR HTTP mapping, diagnostics. |
| [codec-v1.md](codec-v1.md) | Canonical JSON, YAML 1.2 data-mode rules/round-trip, typed UI-XML direction, codec package placement, formatter, tooling diagnostics. |
| [diagnostics-v1.md](diagnostics-v1.md) | Diagnostic shape, final code registry, ownership/severity, stable paths, removed codes. |
| [conformance-v1.md](conformance-v1.md) | Manifest/fixture wrappers, suites/case forms, expect kinds, runner contract, frozen expression fixtures. |

## Schema map (`schema/v1/`)

| Schema | `$id` | Validates |
|---|---|---|
| `ui-json.schema.json` | `…/schema/v1/ui-json.schema.json` | A ui-json document (incl. inline logic, values/wrappers, style, actions/effects, commands). |
| `logic.schema.json` | `…/schema/v1/logic.schema.json` | An external logic module. |
| `component-manifest.schema.json` | `…/schema/v1/component-manifest.schema.json` | A composite or native component manifest (incl. typed `commands`). |
| `router.schema.json` | `…/schema/v1/router.schema.json` | A `RouterDocument`. |
| `render-plan.schema.json` | `…/schema/v1/render-plan.schema.json` | A `RenderPlan` artifact. |
| `profile.schema.json` | `…/schema/v1/profile.schema.json` | A profile capability manifest (4 interactive profiles; `email`/`print` v1 families in WP-UJ-02d, same edition). |
| `conformance.schema.json` | `…/schema/v1/conformance.schema.json` | A conformance manifest or fixture wrapper. |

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
  ([components-v1.md](components-v1.md) §2); per-node version pinning is v1 scope (WP-UJ-02d).
- Conformance case ids are stable forever; a case is deprecated, never renamed. The 13 expression
  fixtures (214 cases) are frozen byte-identically.

## Roadmap

| Work package | Scope | Status |
|---|---|---|
| WP-UJ-01 | Specification + JSON Schema + conformance contract + examples/tests/CI | Done |
| WP-UJ-02 | TypeScript reference core: expression evaluator/validator + 122 migrated conformance cases + runner | Done |
| WP-UJ-02b | In-place v1 spec revision to locked contract (+Amendment 1/2), Style AST, new specs/schemas/examples/tests, TS toolchain | Done (this WP) |
| WP-UJ-02d | v1 completeness after WP-UJ-02b (Amendment 3: remaining v1 features stay in edition v1, no `v1.x` deferral) | Planned |
| WP-UJ-02c | Expression text parser/canonicalizer + additive A5 builtins (`types.*`, `array.append/removeAt/concat`) | Planned |
| WP-UJ-03 | Document validation, control flow, RenderPlan compiler, profiles + `CompiledDocument` | Planned |
| WP-UJ-04 | Logic layer runtime (Layer P + Layer H) and logic/action conformance | Planned |
| WP-UJ-05 | Go module: Layer P evaluator, document validation, SSR RenderPlan subset | Planned |
| WP-UJ-06 | Playground + manifest generator tooling | Planned |

`src/expressions/` is the expression reference core (pure TypeScript, zero runtime dependencies,
no host/Node access) and `src/conformance/` is the pure conformance runner module; `scripts/` and
`test/` remain non-production checks. Only expressions are implemented in WP-UJ-02/02b; text
parsing, document validation, logic, RenderPlan, codec and Go runtimes land in later WPs.

## License

MIT — see [../LICENSE](../LICENSE).
