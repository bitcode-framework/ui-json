# @bitcode/ui-json

**Status: v1 language foundation (WP-UJ-01 + WP-UJ-02 + WP-UJ-02b + WP-UJ-02d + WP-UJ-02c +
WP-UJ-03 + WP-UJ-04, zero feature deferral) and the TypeScript reference core for expressions,
document compilation, RenderPlan, style, profiles, router, components, form validation and the
runtime reference (logic, actions/effects, dataSources, forms, overlays, SSR).** `@bitcode/ui-json` is the standalone home of the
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
contracts) is final v1 normative spec + schema + examples + conformance fixtures. WP-UJ-03 adds the
TypeScript static compile plane (Layer 2 semantic validation, component registry, style engine,
profiles/hydration, router, form validation compile, `compileDocument`/`renderPlan`) and implements the
`document`, `render-plan`, `profiles`, `styles`, `router` and `components` conformance suites.
WP-UJ-04 adds the runtime reference v1 (`src/runtime/`: logic Layer P/H, action/effects executor,
dataSources, form runtime, overlays, reference SSR renderer and the `DocumentRuntime` facade) and
implements the `logic`, `actions`, `data-sources` and `ssr` conformance suites. WP-UJ-05 adds the
Go conforming core under `go/` (module `github.com/bitcode-framework/ui-json/go`): expressions v1,
text expression parser/canonicalizer, logic runtime (Layer P/H), document/component/style/profile/
router validation, RenderPlan compiler and a Go conformance runner/CLI. The Go runner executes 9
suites (807 cases) and reports 4 suites explicitly as `SKIP` (57 cases); see
[`go/README.md`](go/README.md). WP-UJ-06 adds the tooling and DX layer: the three optional codec
packages, the reference runner's codec suite via injection, the `@bitcode/ui-json-cli` (`ui-json`)
CLI, Q66 thin-wrapper codegen for `@bitcode/ui-json-web` and `@bitcode/ui-json-nuxt`, manifest
generate/check with drift and semver guards, and the static browser playground. All 13 conformance
suites (864 cases) execute when the codecs are injected by `scripts/run-conformance.mjs`; the
zero-dependency core still has no codec imports and reports the `codec` suite as explicit `SKIP` when
no codecs are injected.

- Package: `@bitcode/ui-json`, version `0.1.0`, `private: true`, ESM, Node `>=22.18`, **zero runtime
  dependencies**, MIT.
- Documents are path-identified; edition `v1` is package/spec owned. Definition documents never
  carry `$schema`/`schema_version`/`specVersion`; only conformance wrappers carry
  `specVersion: "v1"`. A document root is `root` (plus optional `inputs`, `slots`, `state`,
  `dataSources`, `uses`, `logic`).
- Exports (11 subpaths): `.` (`src/index.ts`), `./expressions` (`src/expressions/index.ts`),
  `./conformance` (`src/conformance/index.ts`), `./validation` (`src/validation/index.ts`),
  `./components` (`src/components/index.ts`), `./style` (`src/style/index.ts`), `./profile`
  (`src/profile/index.ts`), `./router` (`src/router/index.ts`), `./form` (`src/form/index.ts`),
  `./compiler` (`src/compiler/index.ts`) and `./runtime` (`src/runtime/index.ts`). `src/` is pure
  TypeScript: no Node/fs/process/DOM access, no `eval`/`new Function`, no dependencies.
- Typed component commands: manifests declare `commands`; documents invoke them only through the
  `command` action (`target`, `command`, optional `input`). There are no `methods`/`invoke`/ref
  handles.

## Repository structure

```
spec/               normative v1 specification (14 normative documents + index; 15 Markdown files; see spec/README.md)
schema/v1/          7 JSON Schema draft 2020-12 files (self-contained, local $refs, Ajv-validated)
conformance/        canonical manifest (13 suites / 864 cases): expressions 214, text-expressions 133, document 46, render-plan 43, profiles 36, router 90, styles 65, components 143, logic 37, actions 18, ssr 21, data-sources 11, codec 7
packages/             tooling workspaces: codec-jsonc, codec-yaml, codec-xml, cli, web, nuxt
docs/playground/   static browser-only playground (source + committed dist/)
examples/           86 positive artifacts, 230 schema-negative examples, 32 semantic-negative cases
src/expressions/    TypeScript reference core: AST, operators, paths, permissions, 77 builtins, expression text parser/canonicalizer, validator, evaluator, serializer, legacy envelope
src/validation/     Layer 2 semantic validator, document validation, diagnostics helpers, form path/name grammars
src/components/     component manifest validation/normalization, registry, semver, builtin catalog, normative ui/raw-html sanitizer
src/style/          style catalog, capability gates, className parser, style validation, style resolution
src/profile/        profile manifest validation, six baseline manifests, capability predicates, HydrationSnapshot build/validate/serialize/compare
src/router/         RouterDocument/DocumentHead validation, compileRouter, resolveRoute (matching, guards, redirects, head, outlets, requirements)
src/form/           ui/form validation rule compiler (19 rule types, safe regexp subset, path maps)
src/compiler/       compileDocument -> CompiledDocument and renderPlan -> RenderPlan (control flow, flags, bindings, dependencies)
src/runtime/        runtime reference v1: LogicRuntime (Layer P/H), action/effects executor, dataSources, form runtime, host services, overlay/keep-alive, reference SSR renderer, DocumentRuntime facade
src/conformance/    pure conformance manifest/fixture validation + runner (12 built-in suites; codec via injected codecs)
go/                   Go conforming core (module github.com/bitcode-framework/ui-json/go; 9 conformance suites PASS / 807 cases, 4 explicit SKIP / 57 cases; see go/README.md)
scripts/            non-production checks: schema validation, conformance runner, playground build
test/               Node built-in test runner suites (core suites plus codec, CLI, manifest, web, Nuxt, playground and hygiene tests)
handoffs/           work-package handoff + Checklist A
.github/workflows/  CI (Node 24, npm ci, validate:schema, typecheck, npm test, conformance, playground build/test)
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
- `src/validation/` - Layer 2 semantic validator (`validateDocument`, `validateSemantics`), document
  validation (`validateDocument` accepts additive `profile`, `profileManifest`, `manifests`,
  `logicModules`, `rawHtmlAllowlist`), `makeDiagnostic`/`diagnosticSeverity` helpers and the
  shared form path/name grammars. `test/helpers/semantics.mjs` is a thin wrapper over this runtime.
- `src/components/` - `validateComponentManifest` (alias `validateManifest` from `./components`),
  `normalizeManifest`, `BUILTIN_MANIFESTS` (15 `ui/*` types), semver parsing/range resolution,
  `buildRegistry`, `resolveComponentVersion`, `resolveManifestDependencies`, `checkCompositeContract`
  and the normative `sanitizeRawHtml`/`validateRawHtmlAsset`/`validateRawHtmlSrc` helpers.
- `src/style/` - the closed style catalog (`STYLE_PROPERTY_NAMES` 49 names), capability gates,
  `parseClassName`/`classNameToStyle`, `validateStyleNode`/`validateContainer`/`validateTransition`/
  `validateAnimation` and `resolveStyle` (precedence merge, expression deferral/evaluation, tokens).
- `src/profile/` - `validateProfile`, `resolveProfileManifest`, `baselineProfiles()` (six profiles),
  capability predicates (`profileSupportsAction`, `profileSupportsEffect`, `profileSupportsRouter`,
  `profileDescriptorsInert`, ...) and HydrationSnapshot helpers (`buildHydrationSnapshot`,
  `validateHydrationSnapshot`, `serializeHydrationSnapshot`, `compareHydrationSnapshots`).
- `src/router/` - `validateRouter`/`validateHead`, `compileRouter`, `resolveRoute` (first-match
  nested matching, params/query decoding, layout slots/`$outlet`, sync/async guards with injected
  resolver/timeout/abort, redirects/loops, head/meta merge, requirements, keep-alive, transitions,
  error boundaries, HTTP status mapping, profile rejection). Guards fail closed: route-scope
  expressions referencing `values`/`data`/`services` are rejected statically
  (`EXPR_PATH_UNAUTHORIZED`, §4.1), an async guard `expr` evaluation error never calls the host
  resolver, a malformed guard never resolves as "no guard" (compile diagnostics surface as a 500
  outcome), and an async guard requires an injected `clock` with `setTimeout` to enforce its
  timeout — without one resolution fails loud with `ROUTER_GUARD_ERROR` instead of hanging.
- `src/form/` - `compileValidationRule`/`compileValidationRuleList`/`compileFormValidation`/
  `compileFieldRules` for the 19 closed validation rule types, safe regexp subset and form path maps.
- `src/compiler/` - `compileDocument(document, options?) -> CompiledDocument` and `renderPlan(compiled,
  options?) -> RenderPlan` per `spec/render-plan-v1.md`: deterministic keys (main/repeat frames, slot
  numbering, composite boundaries), five RenderPlan node kinds, effective flag inheritance, absolute
  bindings, transitive dependency sets, deferred/inert descriptors, requirements, validation rules,
  i18n/a11y, error nodes and limits. Compile-time validation errors are surfaced inside error nodes;
  `compiled.diagnostics` carries warnings only.
- `src/runtime/` - ui-json runtime reference v1 (WP-UJ-04): `LogicRuntime` (Layer P computed +
  Layer H handlers, bounded steps/loops, budgets, `callAction`), the action/effects executor
  (12 effects in declared order, lifecycle hooks, `meta.pending`, clock timeouts, cancellation,
  node+trigger dedup), `DataSourceRuntime` (attempt ids, stale discard, kind checks), `FormRuntime`
  (§7.4 validation modes), `OverlayManager` (LIFO) and `KeepAliveCache`, all external side effects
  behind injected host adapters (missing adapter fails loud, never a silent no-op), the reference
  SSR renderer (`renderSsrDocument`, escaped HTML, layered `data-ui-key` stylesheet for every style
  layer — base/state/ancestor-container/breakpoint `@layer` order, base never inline — hydration
  island, client-plan parity), and the `DocumentRuntime` facade
  (`mount`/`unmount`/`dispatchEvent`/`submitForm`; `ui/form` submit routes through one validated
  pipeline; id-less `ui/form` and rule-bearing documents without a form use deterministic form ids
  `ui/form:<n>` / `$document` (`DOCUMENT_FORM_ID`)).
- `src/conformance/` - `validateManifest` (conformance manifest), `validateFixtureWrapper`,
  `runConformance` (async). Validates manifest/fixtures structurally (no fs), executes the twelve
  implemented suites (`expressions`, `text-expressions`, `logic`, `document`, `render-plan`,
  `profiles`, `actions`, `ssr`, `router`, `styles`, `data-sources`, `components`; 857 cases),
  reports the remaining contract suite (`codec`; 7 cases) explicitly as skipped, accepts all 15
  `expect.kind` values structurally and enforces per-suite kinds, and validates all case shapes.
  The legacy `__IGNORE__` sentinel is accepted only in legacy fixtures.

## Go conforming core (`go/`)

`go/` is the standalone Go module `github.com/bitcode-framework/ui-json/go` (`go 1.24`), mirroring the TypeScript reference core for expressions, text expression parsing/canonicalization, logic runtime (Layer P/H), document validation, component/style/profile/router/form validation, `CompileDocument`/`RenderPlan`, and the conformance runner/CLI. Its direct dependency is the pinned `github.com/santhosh-tekuri/jsonschema/v6 v6.0.3`; all 7 v1 schema bytes are embedded from `go/schema/v1/*.schema.json` (byte-identical to `schema/v1/*.json`, SHA-256 drift-tested) and no core package reads the filesystem, clock, locale, env, network or Node/TS runtime.

```powershell
cd go
go test ./... -count=1
go run ./cmd/ui-json-conformance -manifest ../conformance/manifest.json
```

The Go conformance runner reports: 9 PASS suites / 807 cases (`expressions` 214, `text-expressions` 133, `logic` 37, `document` 46, `render-plan` 43, `profiles` 36, `router` 90, `styles` 65, `components` 143) and 4 explicit SKIP suites / 57 cases (`actions` 18, `data-sources` 11, `ssr` 21, `codec` 7): `total: 807 passed, 0 failed, 57 skipped (2026-01-01T00:00:00.000Z, locale en)`. See [`go/README.md`](go/README.md) for the package map and public APIs.

## Conformance

Canonical manifest and fixtures live in [`conformance/README.md`](conformance/README.md):
13 suites / 864 total cases. The 13 expression fixtures (214 cases; 9 legacy fixtures
byte-identical, 9/9 sha256 parity), the 7 text-expression fixtures (133 cases: `sample.json` 3,
`grammar.json` 30, `sugar.json` 11, `lambdas.json` 15, `errors.json` 39, `operators.json` 27,
`limits.json` 8), the WP-UJ-03 fixtures for `document` (4 files, 46 cases), `render-plan` (3 files,
43 cases), `profiles` (3 files, 36 cases), `router` (4 files, 90 cases), `styles` (3 files, 65 cases)
and `components` (4 files, 143 cases), and the WP-UJ-04 runtime fixtures for `logic` (37), `actions`
(18), `ssr` (21) and `data-sources` (11), plus `codec` (7). `scripts/run-conformance.mjs` injects
the three codec packages, so the reference runner passes all thirteen suites (864/864 cases),
including `codec` 7/7. Without injected codecs, the core runner defaults to the twelve built-in
suites (857 cases) and keeps the 7 `codec` cases explicitly skipped (never passed).

Examples: [`examples/README.md`](examples/README.md) - 86 positive artifacts, 230 schema-negative
examples and 32 semantic-negative cases per `examples/negative/semantic/` (the semantic checker is
test-only and explicitly not a runtime validator).

## Running checks

```bash
npm ci                    # install pinned devDependencies and workspace packages (ajv 8.20.0, typescript 7.1.2, @types/node 24.19.5; exact)
npm run validate:schema   # compile 7 schemas (draft 2020-12), validate 86 positives, reject 230 negatives
npm run typecheck         # tsc --noEmit for core, packages and playground (strict, noEmit)
npm test                  # node --test: 569 tests (schema, semantic, compiler, runtime, codecs, CLI, manifest, web, Nuxt, playground, hygiene)
npm run conformance       # injected codecs: 864 passed, 0 failed, 0 skipped across 13 suites / 864 cases
npm run playground:build  # deterministic static build into docs/playground/dist/
npm run playground:test   # playground logic + artifact tests (10 tests)

cd go
go build ./...
go vet ./...
go test ./... -count=1
go run ./cmd/ui-json-conformance -manifest ../conformance/manifest.json
# Go runner: 9 PASS suites / 807 cases, 4 explicit SKIP suites / 57 cases
# total: 807 passed, 0 failed, 57 skipped (2026-01-01T00:00:00.000Z, locale en)
```

Node `>=22.18` is required (tests and the reference core are imported as TypeScript via Node's
native type stripping). There are no runtime dependencies in the root package; `yaml@2.9.1` is a
runtime dependency only of the optional YAML codec package, and `ajv`/`typescript`/`@types/node`
are exact-pinned devDependencies used only by tests/scripts/toolchain.

## Roadmap

| WP | Scope | Status |
|---|---|---|
| WP-UJ-01 | Spec v1, JSON Schema, conformance contract, examples, tests, CI | Done |
| WP-UJ-02 | TypeScript reference core for expressions v1 + 122 migrated conformance cases + runner | Done |
| WP-UJ-02b | In-place v1 spec revision (locked contract + Amendment 1/2), new specs/schemas/examples/tests, TS toolchain | Done |
| WP-UJ-02d | v1 completeness (Amendment 3, zero deferral): every remaining v1 feature finalized in spec/schema/examples/conformance/tests; six profiles; Q66/Q75/TS dist pinned | Done |
| WP-UJ-02c | Expression text parser/canonicalizer (incl. nested lambda depth 2) + additive A5 builtins (`types.*`, `array.append/removeAt/concat`) + `i18n.t`/`object.get` | Done |
| WP-UJ-03 | Document validation, control flow, RenderPlan compiler, profiles + `CompiledDocument` | Done |
| WP-UJ-04 | Runtime reference v1 (logic Layer P/H, actions/effects, dataSources, form runtime, overlays, SSR renderer) + logic/actions/data-sources/ssr conformance | Done |
| WP-UJ-05 | Go conforming core: expressions, text parser/canonicalizer, logic runtime (Layer P/H), document/component/style/profile/router validation, RenderPlan compiler, Go conformance runner + CLI (9 suites PASS / 807 cases; 4 explicit SKIP / 57 cases) | Done |
| WP-UJ-06 | Codec packages, CLI `ui-json`, Q66 web/Nuxt codegen, manifest generate/check, static playground | Done |

The expression reference core (including `parseExpressionText`), the WP-UJ-03 static compile plane
(validation, components, style, profile/hydration, router, form rules, compiler/RenderPlan), the
WP-UJ-04 runtime reference (logic, actions/effects, dataSources, form runtime, overlays, SSR
renderer), the WP-UJ-06 codec/CLI/codegen/manifest/playground tooling, the WP-UJ-05 Go conforming
core (`go/`) and the conformance runner are exported today. The component manifest contract is final
v1 (WP-UJ-02d, zero deferral); the manifest `generate`/`check` CLI and CI drift gate are delivered
by WP-UJ-06, while real wiring to `packages/ui` remains WP-UI-18.

## License

MIT - see [LICENSE](LICENSE).
