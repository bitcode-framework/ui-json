# ui-json specification — edition v1

Status: **normative v1 specification + TypeScript reference core for expressions (WP-UJ-02)**. This
repository ships the v1 specification, JSON Schema (draft 2020-12), examples, the conformance
contract, and a zero-dependency TypeScript reference core for the expression language
(`src/expressions/`) with a conformance runner (`src/conformance/`). Document validation,
directives, the logic layer, the RenderPlan compiler and the Go module are not implemented yet
(see [roadmap](#roadmap)).

## Normative language

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHOULD**, **SHOULD NOT**, **MAY** are to be
interpreted as described in RFC 2119. A conforming implementation MUST implement every MUST rule
of the parts listed in [conformance-v1.md](conformance-v1.md) for the features it implements.

## Terminology

| Term | Meaning |
|---|---|
| **Document** | A `ui-json` definition file (`.json`) rooted at `spec/language-v1.md`'s document object. Its identity is its file path (path-identified), never its `name`. |
| **Block node** | One node of the document tree: exactly one of `blockId`, `componentRef`, or `slot`. |
| **Component / fragment / layout** | Reusable ui-json document with typed `inputs` and named `slots` (ADR-025 D23). One artifact type, different folder conventions. |
| **Directive** | Node-level behaviour keyword: `visible`, `repeat`. |
| **Expression AST** | The canonical JSON expression tree (5 node kinds) in [expressions-v1.md](expressions-v1.md). There is no text grammar in v1. |
| **Scope** | The explicit evaluation scope (`values`, `meta`, `data`, `services`, `permissions`, `args`) and sigils (`$self`, `$parent`, `$root`, `$index`). |
| **Logic** | Inline `logic` block or external `logic/**` module. Two layers: **Layer P** (pure) and **Layer H** (handlers). |
| **Profile** | Output target with declared capabilities: `web`, `web-ssr`, `flutter` in v1. |
| **Capability manifest** | The profile declaration file validated by `schema/v1/profile.schema.json`. |
| **RenderPlan** | Portable compiler output defined in [render-plan-v1.md](render-plan-v1.md) and validated by `schema/v1/render-plan.schema.json`; consumed by renderers. |
| **Artifact** | Any JSON definition or wrapper stored on disk. |
| **Wrapper** | Conformance manifest/fixture file that carries `specVersion: "v1"`. |
| **Action / effect** | Declarative mutation/IO descriptor and its post-result effects ([runtime-v1.md](runtime-v1.md)). |
| **DataSource** | Read contract owned by the host (ADR-002/ADR-018); referenced, not redefined here. |

## Spec map

| File | Normative subject |
|---|---|
| [language-v1.md](language-v1.md) | Document model, `BlockNode`, directives `visible`/`repeat`, slots/components/fragments/layout, references, `rawHtml`, i18n, a11y, limits. |
| [render-plan-v1.md](render-plan-v1.md) | RenderPlan root/node kinds, deterministic key derivation, node ordering, `hidden`/`error`/diagnostics rules, `inputs` vs `props` precedence, per-item repeat visibility. |
| [expressions-v1.md](expressions-v1.md) | Canonical expression AST, 25 operators/arity/types, path grammar, scope and permission authorization (evaluator rules), builtins, budgets, error vocabulary, validation order, legacy fixture compatibility. |
| [logic-v1.md](logic-v1.md) | Layer P vs Layer H, external logic modules, `uses` resolution, statements, naming, determinism, limits. |
| [runtime-v1.md](runtime-v1.md) | Actions, effects, `ActionResult`, server result metadata, DataSource boundary, reactive bindings/validation, ownership boundary (language vs renderer vs host). |
| [profiles-v1.md](profiles-v1.md) | Profiles `web`, `web-ssr`, `flutter`; capability manifest; fail-loud capability validation; reserved `email`/`print`. |
| [diagnostics-v1.md](diagnostics-v1.md) | Diagnostic shape, prefix ownership (`EXPR_*`, `UI_*`, `LOGIC_*`, `PROFILE_*`), code tables, stable paths, redaction. |
| [conformance-v1.md](conformance-v1.md) | Fixture/manifest format, suites, stable case ids, expected outcomes, runner contract, mapping of existing `GoldenFixture`/`GoldenCase`. |

## Schema map (`schema/v1/`)

| Schema | `$id` | Validates |
|---|---|---|
| `ui-json.schema.json` | `…/schema/v1/ui-json.schema.json` | A ui-json document. |
| `logic.schema.json` | `…/schema/v1/logic.schema.json` | An external logic module. |
| `render-plan.schema.json` | `…/schema/v1/render-plan.schema.json` | A RenderPlan artifact. |
| `profile.schema.json` | `…/schema/v1/profile.schema.json` | A profile capability manifest. |
| `conformance.schema.json` | `…/schema/v1/conformance.schema.json` | A conformance manifest or fixture wrapper. |

`$id` base is `https://bitcode-framework.github.io/ui-json/schema/v1/`. Schemas are
self-contained: every `$ref` is local (`#/$defs/...`), shared definitions are identical across
files and guarded by a drift test (`test/drift.test.mjs`). No URL in this repository is an API
endpoint; `$id` values are identifiers only.

## Artifact markers

- **Definition documents** (`ui-json` documents, external logic modules, RenderPlan artifacts,
  profile manifests) **MUST NOT** contain `$schema`, `schema_version`, `specVersion`, or `profile`
  fields. The edition is package/spec owned (ADR-021 Decision 12). JSON Schema rejects these as
  unknown fields.
- **Conformance wrappers** (fixture files and the manifest) carry `specVersion: "v1"` at their
  root. That is the only place the marker is allowed.
- The external logic module `version` field is artifact metadata (semver of that module), not a
  schema version marker.
- JSON Schema files themselves carry `$schema` (draft 2020-12 meta) and `$id` as required by JSON
  Schema.

## Validation layers

| Layer | Input | Checks | Output |
|---|---|---|---|
| 1. Structural | one artifact | JSON Schema `schema/v1/*` | accept/reject; `UI_SCHEMA_INVALID` / `LOGIC_SCHEMA_INVALID` style diagnostics for runtime validators |
| 2. Semantic | document + `uses` targets + profile manifest | reference resolution, naming, kind matching, arity, capability checks ([diagnostics-v1.md](diagnostics-v1.md)) | diagnostics with stable codes |
| 3. Runtime | validated document + scope/data/actions | expression and logic evaluation, directive resolution, action dispatch | RenderPlan, `ActionResult`, diagnostics |

Layer 1 is fully described by the JSON Schema files. Layer 2 rules listed in
[diagnostics-v1.md](diagnostics-v1.md) are **not** all expressible in JSON Schema; implementations
MUST enforce them. Negative examples that require Layer 2 are verified by a test-only checker
(`test/helpers/semantics.mjs`) and are explicitly not claimed to be runtime validator code.

## Versioning

- Edition `v1` is owned by this package; there is no in-document version field.
- Breaking changes to the language, expression AST, logic AST, RenderPlan, profile capability
  contract, or diagnostic codes require a new edition (`v2`) plus a migration note. Additive,
  non-breaking changes (new optional fields, new builtin function names, new optional action
  fields) MAY ship within `v1` only when every required runtime can implement them and conformance
  fixtures cover them.
- Package major and schema directory major track the edition (`schema/v1/`).
- Logic module `version` is the artifact's own semver; `uses` pins it for cross-module references
  ([logic-v1.md](logic-v1.md)).
- Conformance case ids are stable forever; a case is deprecated, never renamed.

## Roadmap

| Work package | Scope | Status |
|---|---|---|
| WP-UJ-01 | Specification + JSON Schema + conformance contract + examples/tests/CI | Done |
| WP-UJ-02 | TypeScript reference core: expression evaluator/validator + 122 migrated conformance cases + runner | Done |
| WP-UJ-03 | Document validation, directives, RenderPlan compiler, profiles | Planned |
| WP-UJ-04 | Logic layer runtime (Layer P + Layer H) and logic/action conformance | Planned |
| WP-UJ-05 | Go module: Layer P evaluator, document validation, SSR RenderPlan subset | Planned |

`src/expressions/` is the expression reference core (pure TypeScript, zero runtime dependencies,
no host/Node access) and `src/conformance/` is the pure conformance runner module; `scripts/` and
`test/` remain non-production checks. Only expressions are implemented in WP-UJ-02; document,
logic, RenderPlan and Go runtimes land in WP-UJ-03..05.

## License

MIT — see [../LICENSE](../LICENSE).
