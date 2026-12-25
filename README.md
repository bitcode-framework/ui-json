# @bitcode/ui-json

**Status: v1 language foundation revision (WP-UJ-01 + WP-UJ-02 + WP-UJ-02b) and the TypeScript reference
core for expressions.** `@bitcode/ui-json` is the standalone home of the `ui-json` UI language
(ADR-025): a JSON-first, renderer-independent language for UI documents, with a canonical expression
AST, a declarative logic layer, output profiles (`web`, `web-ssr`, `flutter`, `react-native`),
diagnostics and a language-neutral conformance contract. It is a sibling of `go-json`; it does not
depend on the Go engine, `go-json`, Stencil components, `BcSetup`, `packages/ui` or host globals.

WP-UJ-02b revises the pre-release v1 spec in place to the locked contract (`ADR-026` Lampiran A,
including Amendment 1, Amendment 2 typed component `commands`, and Amendment 3: no `v1.x` feature
deferral; remaining v1 completeness items are tracked in WP-UJ-02d). It adds the Style AST,
expression text grammar, component manifest (composite + native tiers), `RouterDocument`, data/meta/
events/args contracts, profiles/hydration and codec contracts, rewrites the 7 schemas, examples and
tests, and introduces the strict TypeScript toolchain.

- Package: `@bitcode/ui-json`, version `0.1.0`, `private: true`, ESM, Node `>=22.18`, **zero runtime
  dependencies**, MIT.
- Documents are path-identified; edition `v1` is package/spec owned. Definition documents never
  carry `$schema`/`schema_version`/`specVersion`; only conformance wrappers carry
  `specVersion: "v1"`. A document root is `root` (plus optional `inputs`, `slots`, `state`,
  `dataSources`, `uses`, `logic`).
- Exports: `.` (`src/index.ts`), `./expressions` (`src/expressions/index.ts`), `./conformance`
  (`src/conformance/index.ts`). `src/` is pure TypeScript: no Node/fs/process/DOM access, no
  `eval`/`new Function`, no dependencies.
- Typed component commands: manifests declare `commands`; documents invoke them only through the
  `command` action (`target`, `command`, optional `input`). There are no `methods`/`invoke`/ref
  handles.

## Repository structure

```
spec/               normative v1 specification (15 documents; see spec/README.md)
schema/v1/          7 JSON Schema draft 2020-12 files (self-contained, local $refs, Ajv-validated)
conformance/        canonical conformance manifest + 13 expression fixtures (214 cases) + profiles/render-plan/ssr/text-expressions samples
examples/           53 positive artifacts, 166 schema-negative examples, 31 semantic-negative cases
src/expressions/    TypeScript reference core: AST, operators, paths, permissions, 70 builtins, validator, evaluator, serializer, legacy envelope
src/conformance/    pure conformance manifest/fixture validation + runner
scripts/            non-production checks: schema validation + conformance runner (fs + Ajv live here only)
test/               Node built-in test runner suites (schema, semantic, render-plan, drift, conformance, conformance-runner, hygiene, expressions, operators, permissions, legacy fixtures)
handoffs/           work-package handoff + Checklist A
.github/workflows/  CI (Node 24, npm ci, validate:schema, typecheck, npm test, conformance)
```

## Specification map

Start at [`spec/README.md`](spec/README.md). The 15 normative files are:

| Document | Subject |
|---|---|
| [`spec/language-v1.md`](spec/language-v1.md) | Document model, `root`, component node, control nodes (`$if`/`$for`/`$slot`), `props` unified + `$expr`/`$bind`/`$literal`, `state`, `dataSources`, `uses`, `logic`, slots, i18n, a11y, limits, removed surface |
| [`spec/style-v1.md`](spec/style-v1.md) | Style AST shape, closed property catalog, tokens, states, breakpoints, box model, precedence/merging, RenderPlan canonical style, diagnostics |
| [`spec/data-v1.md`](spec/data-v1.md) | `dataSources`, `meta` baseline, event payload/`emit` boundary, `args` reserved names, `ref`/handler/`callAction` input rules, typed component `command` action |
| [`spec/logic-v1.md`](spec/logic-v1.md) | Inline/external exports, `computed`/`handlers`, op-keyed steps, naming, `uses`, limits, logic diagnostics |
| [`spec/runtime-v1.md`](spec/runtime-v1.md) | Event dispatch, actions (7), effects (9), lifecycle, `ActionResult`, scope, bindings, host services, runtime diagnostics |
| [`spec/expressions-v1.md`](spec/expressions-v1.md) | Canonical expression AST (5 kinds), 25 operators, path grammar/authorization, 70 builtins + additive A5 builtins, budgets, error vocabulary, validation order, legacy compatibility |
| [`spec/expression-text-v1.md`](spec/expression-text-v1.md) | Authoring text grammar (EBNF, precedence, literals, paths/sigils, sugar, lambda text, canonicalization, text errors/limits) |
| [`spec/render-plan-v1.md`](spec/render-plan-v1.md) | `CompiledDocument` vs `RenderPlan`, node kinds (5: `element`/`fragment`/`slot`/`repeat`/`error`), key derivation, effective flags/bindings, inert SSR descriptors, parity, limits |
| [`spec/profiles-v1.md`](spec/profiles-v1.md) | Interactive profiles (`web`, `web-ssr`, `flutter`, `react-native`); v1 profile family closed set is six with `email`/`print` normative in WP-UJ-02d (same edition); capability manifest, fail-loud checks, `web-ssr` + hydration snapshot + parity, baseline manifests |
| [`spec/components-v1.md`](spec/components-v1.md) | Manifest as static ABI (+ strict manifest gates `generate`/`check`/semver guard), composite/native shapes, typed commands/forward, registry/resolution, props/slots/events/a11y, `$bind` forwarding, baseline `ui/*` catalog + `ui/raw-html` sanitizer |
| [`spec/router-v1.md`](spec/router-v1.md) | `RouterDocument` shape, path grammar/first-match, params/query, route scope/guards, redirects, layout/title, navigate, SSR HTTP mapping, diagnostics |
| [`spec/codec-v1.md`](spec/codec-v1.md) | Canonical JSON, YAML 1.2 data-mode rules/round-trip, typed UI-XML direction, JSONC/YAML tags, codec package placement, formatter, tooling diagnostics |
| [`spec/diagnostics-v1.md`](spec/diagnostics-v1.md) | Diagnostic shape, final code registry, ownership/severity, stable paths, removed codes |
| [`spec/conformance-v1.md`](spec/conformance-v1.md) | Manifest/fixture wrappers, suites (8), case forms, expect kinds (8), runner contract, frozen expression fixtures |

## Schema map (`schema/v1/`)

| File | Validates |
|---|---|
| [`schema/v1/ui-json.schema.json`](schema/v1/ui-json.schema.json) | ui-json documents (`name`, `root`, `inputs`, `slots`, `state`, `dataSources`, `uses`, `logic`) |
| [`schema/v1/logic.schema.json`](schema/v1/logic.schema.json) | external logic modules (`computed`/`handlers`, op-keyed steps, actions) |
| [`schema/v1/component-manifest.schema.json`](schema/v1/component-manifest.schema.json) | composite and native component manifests (incl. typed `commands`) |
| [`schema/v1/router.schema.json`](schema/v1/router.schema.json) | `RouterDocument` artifacts |
| [`schema/v1/render-plan.schema.json`](schema/v1/render-plan.schema.json) | `RenderPlan` artifacts (`element`/`fragment`/`slot`/`repeat`/`error`) |
| [`schema/v1/profile.schema.json`](schema/v1/profile.schema.json) | profile capability manifests (4 interactive profiles; `email`/`print` v1 families in WP-UJ-02d, same edition) |
| [`schema/v1/conformance.schema.json`](schema/v1/conformance.schema.json) | conformance manifest and fixture wrappers |

`$id` base: `https://bitcode-framework.github.io/ui-json/schema/v1/` (identifiers only; no API
endpoint exists). Schemas are self-contained (local `$ref` only) with shared `$defs` guarded by a
drift test. Style/data/meta parts are `$defs` inside the document-related schemas; there is no
separate style/data root schema.

## Reference core (`src/`)

- `src/expressions/` - `validateExpression`, `evaluateExpression`, `serializeExpression`,
  `parsePath`/`canonicalPath`, `authorizePathAccess`/`buildPermissionFilteredScope`, builtin
  manifest (70 names) and implementations, legacy `PortableExpressionEnvelope` unwrap helpers.
  The evaluator implements §4.2 authorization directly, enforces depth 64 / 10,000-step budgets,
  evaluates higher-order builtins with AST lambdas supplied via `args.fn`, and reads the injected
  `host.now` clock and `host.locale` only (never ambient platform state). Expression semantics are
  unchanged by WP-UJ-02b.
- `src/conformance/` - `validateManifest`, `validateFixtureWrapper`, `runConformance`. Validates
  manifest/fixtures structurally (no fs), executes the `expressions` suite, reports the other
  contract suites (`profiles`, `render-plan`, `ssr`, `text-expressions`, ...) explicitly as skipped,
  accepts all eight `expect.kind` values structurally and enforces per-suite kinds, and validates
  the new fixture shapes (`manifest` on document cases, `profile`/`scope` on render-plan cases,
  `manifest`/`scope` on SSR cases, `text` on text-expression cases). The legacy `__IGNORE__`
  sentinel is accepted only in legacy fixtures.

## Conformance

Canonical manifest and fixtures live in [`conformance/README.md`](conformance/README.md):
the 13 frozen expression fixtures (214 cases; 9 legacy fixtures byte-identical, 9/9 sha256 parity),
`profiles/sample.json` (2 cases), `render-plan/sample.json` (2), `ssr/sample.json` (1) and
`text-expressions/sample.json` (3). The manifest registers 5 suites / 222 total cases; today the
reference runner passes the `expressions` suite (214/214) and reports the 8 remaining cases as
explicitly skipped (never passed).

Examples: [`examples/README.md`](examples/README.md) - 53 positive artifacts, 166 schema-negative
examples and 31 semantic-negative cases per `examples/negative/semantic/` (the semantic checker is
test-only and explicitly not a runtime validator).

## Running checks

```bash
npm ci                    # install pinned devDependencies (ajv 8.20.0, typescript 7.1.2; exact)
npm run validate:schema   # compile 7 schemas (draft 2020-12), validate 53 positives, reject 166 negatives
npm run typecheck         # tsc --noEmit (strict, noEmit, src/**/*.ts)
npm test                  # node --test: schema, semantic, render-plan, drift, conformance, runner, hygiene + expression suites
npm run conformance       # reference runner: 214 expressions cases pass; 8 cases in 4 new suites skipped explicitly
```

Node `>=22.18` is required (tests and the reference core are imported as TypeScript via Node's
native type stripping). There are no runtime dependencies; `ajv` and `typescript` are exact-pinned
devDependencies used only by tests/scripts/toolchain.

## Roadmap

| WP | Scope | Status |
|---|---|---|
| WP-UJ-01 | Spec v1, JSON Schema, conformance contract, examples, tests, CI | Done |
| WP-UJ-02 | TypeScript reference core for expressions v1 + 122 migrated conformance cases + runner | Done |
| WP-UJ-02b | In-place v1 spec revision (locked contract + Amendment 1/2), new specs/schemas/examples/tests, TS toolchain | Done |
| WP-UJ-02d | v1 completeness after WP-UJ-02b (no `v1.x` deferral; Amendment 3): remaining v1 features moved into v1 | Planned |
| WP-UJ-02c | Expression text parser/canonicalizer + additive A5 builtins (`types.*`, `array.append/removeAt/concat`) | Planned |
| WP-UJ-03 | Document validation, control flow, RenderPlan compiler, profiles + `CompiledDocument` | Planned |
| WP-UJ-04 | Logic layer runtime (Layer P + Layer H) and logic/action conformance | Planned |
| WP-UJ-05 | Go module: Layer P evaluator, document validation, SSR RenderPlan subset | Planned |
| WP-UJ-06 | Playground + `ui-json manifest generate|check` tooling | Planned |

Only the expression reference core and conformance runner are exported today; text parsing,
document validation, logic, RenderPlan, codec and Go runtimes land in later WPs. Component manifest
generation/check tooling is documentation-only in WP-UJ-02b (not implemented here).

## License

MIT - see [LICENSE](LICENSE).
