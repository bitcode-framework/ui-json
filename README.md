# @bitcode/ui-json

**Status: v1 language foundation (WP-UJ-01 + WP-UJ-02 + WP-UJ-02b + WP-UJ-02d + WP-UJ-02c,
zero feature deferral) and the TypeScript reference core for expressions.** `@bitcode/ui-json` is the standalone home of the
`ui-json` UI language (ADR-025): a JSON-first, renderer-independent language for UI documents, with a
canonical expression AST, a declarative logic layer, output profiles (`web`, `web-ssr`, `flutter`,
`react-native`, `email`, `print`), diagnostics and a language-neutral conformance contract. It is a
sibling of `go-json`; it does not depend on the Go engine, `go-json`, Stencil components, `BcSetup`,
`packages/ui` or host globals.

WP-UJ-02b revised the pre-release v1 spec in place to the locked contract (`ADR-026` Lampiran A,
including Amendment 1, Amendment 2 typed component `commands`, and Amendment 3: no `v1.x` feature
deferral). WP-UJ-02d completes v1 with zero deferral: every remaining v1 capability (className sugar,
transitions/animations/container queries, nested router + standalone head, scoped slots, node
version pinning, bounded logic loops/`switch`/`match`/`$for.where`, `i18n.t`/`object.get`, declarative
validation, dataSources race/dedup, action hooks/timeouts, `focus`/`scrollTo`/`measure`, host overlay
manager, hydration, `email`/`print` profiles, codecs, version/deprecation policy and tooling/package
contracts) is final v1 normative spec + schema + examples + conformance fixtures. Runtime
implementations for non-expression suites remain later WPs and report explicit `SKIP` in the reference
runner.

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
spec/               normative v1 specification (14 normative documents + index; 15 Markdown files; see spec/README.md)
schema/v1/          7 JSON Schema draft 2020-12 files (self-contained, local $refs, Ajv-validated)
conformance/        canonical manifest (13 suites / 379 cases): 13 expression fixtures (214 cases) + 7 text-expression fixtures (133 cases) + samples for the 11 other suites
examples/           71 positive artifacts, 230 schema-negative examples, 32 semantic-negative cases
src/expressions/    TypeScript reference core: AST, operators, paths, permissions, 77 builtins, expression text parser/canonicalizer, validator, evaluator, serializer, legacy envelope
src/conformance/    pure conformance manifest/fixture validation + runner
scripts/            non-production checks: schema validation + conformance runner (fs + Ajv live here only)
test/               Node built-in test runner suites (schema, semantic, render-plan, drift, conformance, conformance-runner, text runner, hygiene, expressions, operators, permissions, legacy fixtures)
handoffs/           work-package handoff + Checklist A
.github/workflows/  CI (Node 24, npm ci, validate:schema, typecheck, npm test, conformance)
```

## Specification map

Start at [`spec/README.md`](spec/README.md). The 14 normative documents (plus the `spec/README.md` index; 15 Markdown files) are:

| Document | Subject |
|---|---|
| [`spec/language-v1.md`](spec/language-v1.md) | Document model, `root`, component node, control nodes (`$if`/`$for`/`$slot`), `props` unified + `$expr`/`$bind`/`$literal`, `state`, `dataSources`, `uses`, `logic`, slots, i18n, a11y, limits, removed surface |
| [`spec/style-v1.md`](spec/style-v1.md) | Style AST shape, closed property catalog, tokens, states, breakpoints, box model, precedence/merging, RenderPlan canonical style, diagnostics |
| [`spec/data-v1.md`](spec/data-v1.md) | `dataSources`, `meta` baseline, event payload/`emit` boundary, `args` reserved names, `ref`/handler/`callAction` input rules, typed component `command` action |
| [`spec/logic-v1.md`](spec/logic-v1.md) | Inline/external exports, `computed`/`handlers`, op-keyed steps, naming, `uses`, limits, logic diagnostics |
| [`spec/runtime-v1.md`](spec/runtime-v1.md) | Event dispatch, actions (7), effects (12 incl. `focus`/`scrollTo`/`measure`), lifecycle/hooks, `ActionResult`, scope, bindings, host services/overlay manager, runtime diagnostics |
| [`spec/expressions-v1.md`](spec/expressions-v1.md) | Canonical expression AST (5 kinds), 27 operators, path grammar/authorization, 70 legacy builtins + A5 additions + `i18n.t`/`object.get` (77 names), budgets, error vocabulary, validation order, legacy compatibility |
| [`spec/expression-text-v1.md`](spec/expression-text-v1.md) | Authoring text grammar (EBNF, precedence, literals, paths/sigils, sugar, lambda text, canonicalization, text errors/limits) |
| [`spec/render-plan-v1.md`](spec/render-plan-v1.md) | `CompiledDocument` vs `RenderPlan`, node kinds (5: `element`/`fragment`/`slot`/`repeat`/`error`), key derivation, effective flags/bindings, inert SSR descriptors, parity, limits |
| [`spec/profiles-v1.md`](spec/profiles-v1.md) | Output profiles: six-member v1 closed set (`web`, `web-ssr`, `flutter`, `react-native`, `email`, `print`); capability manifest, fail-loud checks, `web-ssr` + hydration snapshot + parity, email/print subsets, baseline manifests |
| [`spec/components-v1.md`](spec/components-v1.md) | Manifest as static ABI (+ strict manifest gates `generate`/`check`/semver guard), composite/native shapes, typed commands/forward, scoped slots `accept`/args, registry/resolution/version pin, props/slots/events/a11y, `$bind` forwarding, baseline `ui/*` catalog + `ui/raw-html` sanitizer |
| [`spec/router-v1.md`](spec/router-v1.md) | `RouterDocument` + standalone `DocumentHead`, nested routes/relative/index, first-match, params/query, layout slot outlets/`$outlet`, async guards, redirects, keep-alive, transitions, requirements, head/meta, navigate, SSR HTTP mapping, diagnostics |
| [`spec/codec-v1.md`](spec/codec-v1.md) | Canonical JSON, JSONC comments, YAML 1.2 data-mode/tags/round-trip, typed UI-XML v1 direction/round-trip, codec package placement, formatter, tooling envelope/version/deprecation, diagnostics |
| [`spec/diagnostics-v1.md`](spec/diagnostics-v1.md) | Diagnostic shape, final v1 code registry, ownership/severity, stable paths, removed codes |
| [`spec/conformance-v1.md`](spec/conformance-v1.md) | Manifest/fixture wrappers, 13 suites, case forms, 15 expect kinds, runner contract, frozen expression fixtures |

## Schema map (`schema/v1/`)

| File | Validates |
|---|---|
| [`schema/v1/ui-json.schema.json`](schema/v1/ui-json.schema.json) | ui-json documents (`name`, `root`, `inputs`, `slots`, `state`, `dataSources`, `uses`, `logic`) |
| [`schema/v1/logic.schema.json`](schema/v1/logic.schema.json) | external logic modules (`computed`/`handlers`, op-keyed steps, actions) |
| [`schema/v1/component-manifest.schema.json`](schema/v1/component-manifest.schema.json) | composite and native component manifests (incl. typed `commands`) |
| [`schema/v1/router.schema.json`](schema/v1/router.schema.json) | `RouterDocument` artifacts |
| [`schema/v1/render-plan.schema.json`](schema/v1/render-plan.schema.json) | `RenderPlan` artifacts (`element`/`fragment`/`slot`/`repeat`/`error`) |
| [`schema/v1/profile.schema.json`](schema/v1/profile.schema.json) | profile capability manifests (six v1 profiles: `web`, `web-ssr`, `flutter`, `react-native`, `email`, `print`) |
| [`schema/v1/conformance.schema.json`](schema/v1/conformance.schema.json) | conformance manifest and fixture wrappers |

`$id` base: `https://bitcode-framework.github.io/ui-json/schema/v1/` (identifiers only; no API
endpoint exists). Schemas are self-contained (local `$ref` only) with shared `$defs` guarded by a
drift test. Style/data/meta parts are `$defs` inside the document-related schemas; there is no
separate style/data root schema.

## Reference core (`src/`)

- `src/expressions/` - `parseExpressionText` text parser/canonicalizer,
  `validateExpression`, `evaluateExpression`, `serializeExpression`,
  `parsePath`/`canonicalPath`, `authorizePathAccess`/`buildPermissionFilteredScope`, builtin
  manifest (77 names: 70 legacy + A5 `types.*`/`array.append`/`array.removeAt`/`array.concat` +
  `i18n.t`/`object.get`) and implementations, legacy `PortableExpressionEnvelope` unwrap helpers.
  The evaluator implements §4.2 authorization directly (including optional `path` nodes:
  authorization before optional resolution, missing -> `null`), enforces depth 64 / 10,000-step
  budgets, evaluates higher-order builtins with AST lambdas supplied via `args.fn` or inline
  lambda-position body ASTs (nested lambdas depth 2 with `$self`/`$parent`/`args.*` bindings), and
  reads only the injected host (`host.now`, `host.locale`, additive optional `i18nCatalog`,
  `i18nPluralRules`, `diagnosticSink`; never ambient platform state, `Intl`, files or network).
  `parseExpressionText` canonicalizes the v1 text grammar to deterministic, schema-valid five-kind
  ASTs with limits (4096 UTF-16 code units, AST depth 64, lambda depth 2, parser nesting 256) and security rules.
- `src/conformance/` - `validateManifest`, `validateFixtureWrapper`, `runConformance`. Validates
  manifest/fixtures structurally (no fs), executes the `expressions` and `text-expressions` suites,
  reports the other 11 contract suites explicitly as skipped, accepts all 15 `expect.kind` values
  structurally and enforces per-suite kinds, and validates the new fixture shapes (document
  `manifest`/`profile`, logic, render-plan, profile, action, SSR, text-expression, router, style,
  data-source, component and codec cases). The legacy `__IGNORE__` sentinel is accepted only in
  legacy fixtures.

## Conformance

Canonical manifest and fixtures live in [`conformance/README.md`](conformance/README.md):
13 suites / 379 total cases. The 13 expression fixtures (214 cases; 9 legacy fixtures
byte-identical, 9/9 sha256 parity), the 7 text-expression fixtures (133 cases: `sample.json` 3,
`grammar.json` 30, `sugar.json` 11, `lambdas.json` 15, `errors.json` 39, `operators.json` 27,
`limits.json` 8) plus sample fixtures for
`logic` (3), `document` (3), `render-plan` (2), `profiles` (2), `actions` (2), `ssr` (1),
`router` (3), `styles` (2), `data-sources` (3), `components` (4) and `codec` (7). Today the
reference runner passes the `expressions` suite (214/214) and the `text-expressions` suite
(133/133), and reports the 32 cases in the 11 remaining suites explicitly as skipped (never passed).

Examples: [`examples/README.md`](examples/README.md) - 71 positive artifacts, 230 schema-negative
examples and 32 semantic-negative cases per `examples/negative/semantic/` (the semantic checker is
test-only and explicitly not a runtime validator).

## Running checks

```bash
npm ci                    # install pinned devDependencies (ajv 8.20.0, typescript 7.1.2; exact)
npm run validate:schema   # compile 7 schemas (draft 2020-12), validate 71 positives, reject 230 negatives
npm run typecheck         # tsc --noEmit (strict, noEmit, src/**/*.ts)
npm test                  # node --test: schema, semantic, render-plan, drift, conformance, runner, hygiene + expression suites
npm run conformance       # reference runner: 214 expressions + 133 text-expressions cases pass; 32 cases in 11 remaining suites skipped explicitly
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
| WP-UJ-02d | v1 completeness (Amendment 3, zero deferral): every remaining v1 feature finalized in spec/schema/examples/conformance/tests; six profiles; Q66/Q75/TS dist pinned | Done |
| WP-UJ-02c | Expression text parser/canonicalizer (incl. nested lambda depth 2) + additive A5 builtins (`types.*`, `array.append/removeAt/concat`) + `i18n.t`/`object.get` | Done |
| WP-UJ-03 | Document validation, control flow, RenderPlan compiler, profiles + `CompiledDocument` | Planned |
| WP-UJ-04 | Logic layer runtime (Layer P + Layer H) and logic/action conformance | Planned |
| WP-UJ-05 | Go module: Layer P evaluator, document validation, SSR RenderPlan subset | Planned |
| WP-UJ-06 | Playground + `ui-json manifest generate|check` tooling | Planned |

Only the expression reference core (including `parseExpressionText`) and conformance runner are
exported today; document validation, logic, RenderPlan, codec and Go runtimes land in later WPs. The component
manifest contract is final v1 (WP-UJ-02d, zero deferral); manifest `generate`/`check` CLI, npm
scripts and the CI drift gate are delivered by WP-UJ-06 / WP-UI-18.

## License

MIT - see [LICENSE](LICENSE).
