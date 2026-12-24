# @bitcode/ui-json

**Status: foundation v1 + TypeScript reference core for expressions (WP-UJ-01 + WP-UJ-02).**
The package ships the normative v1 specification, JSON Schema (draft 2020-12), the language-neutral
conformance contract, and a zero-dependency reference core for the expression language
(`src/expressions/`) with a conformance runner (`src/conformance/` + `scripts/run-conformance.mjs`).
Document validation, directives, the logic layer, the RenderPlan compiler and the Go module are not
implemented yet (WP-UJ-03..05).

`@bitcode/ui-json` is the standalone home of the `ui-json` UI language (ADR-025): a JSON-first,
renderer-independent language for UI documents, with a canonical expression AST, a declarative
logic layer (pure + handlers), output profiles (`web`, `web-ssr`, `flutter`), diagnostics and a
language-neutral conformance contract. It is a sibling of `go-json`; it does not depend on the Go
engine, `go-json`, Stencil components, `BcSetup` or host globals.

- Package: `@bitcode/ui-json`, version `0.1.0`, `private: true`, ESM, Node `>=22.18`, **zero runtime
  dependencies**, MIT.
- Documents are path-identified; edition `v1` is package/spec owned. Definition documents never
  carry `$schema`/`schema_version`/`specVersion`; only conformance wrappers carry
  `specVersion: "v1"`.
- Exports: `.` (`src/index.ts`), `./expressions` (`src/expressions/index.ts`), `./conformance`
  (`src/conformance/index.ts`). `src/` is pure TypeScript: no Node/fs/process/DOM access, no
  `eval`/`new Function`, no dependencies.

## Repository structure

```
spec/               normative v1 specification (language, render-plan, expressions, logic, runtime, profiles, diagnostics, conformance)
schema/v1/          JSON Schema draft 2020-12 (self-contained, local $refs, Ajv-validated)
conformance/        canonical conformance manifest + 9 legacy fixtures (122 cases) + sample + core v1 fixtures
examples/           positive documents and negative (schema + semantic) examples
src/expressions/    TypeScript reference core: AST, operators, paths, permissions, 70 builtins, validator, evaluator, serializer, legacy envelope
src/conformance/    pure conformance manifest/fixture validation + runner
scripts/            non-production checks: schema validation + conformance runner (fs + Ajv live here only)
test/               Node built-in test runner suites (schema, conformance, drift, semantics, operators, permissions, render-plan, expressions, runner, legacy fixtures, hygiene)
handoffs/           work-package handoff + Checklist A
.github/workflows/  CI (Node 24, npm ci, validate:schema, npm test, conformance)
```

## Specification map

Start at [`spec/README.md`](spec/README.md).

| Document | Subject |
|---|---|
| [`spec/language-v1.md`](spec/language-v1.md) | Document model, `BlockNode`, `visible`/`repeat`, slots/components, `rawHtml`, i18n, a11y, limits |
| [`spec/render-plan-v1.md`](spec/render-plan-v1.md) | RenderPlan root/nodes, deterministic keys, ordering, `hidden`/`error`/diagnostics, `inputs`/`props` precedence |
| [`spec/expressions-v1.md`](spec/expressions-v1.md) | Canonical AST (5 kinds), 25 operators, paths/scope/permission rules, validation order, builtins, budgets, `EXPR_*` |
| [`spec/logic-v1.md`](spec/logic-v1.md) | Layer P/H, inline + external logic, `uses` pins, statements, references, `LOGIC_*` |
| [`spec/runtime-v1.md`](spec/runtime-v1.md) | Actions, effects, `ActionResult`, DataSource boundary, reactivity/validation |
| [`spec/profiles-v1.md`](spec/profiles-v1.md) | `web`, `web-ssr`, `flutter`; capability manifest; fail-loud; reserved `email`/`print` |
| [`spec/diagnostics-v1.md`](spec/diagnostics-v1.md) | Diagnostic shape, code ownership (`EXPR_*`, `UI_*`, `LOGIC_*`, `PROFILE_*`), paths, redaction |
| [`spec/conformance-v1.md`](spec/conformance-v1.md) | Fixture/manifest format, suites, expect kinds, runner contract, legacy `GoldenFixture` mapping |

## Schema map (`schema/v1/`)

| File | Validates |
|---|---|
| [`schema/v1/ui-json.schema.json`](schema/v1/ui-json.schema.json) | ui-json documents (`name`, `inputs`, `slots`, `uses`, `logic`, `blocks`) |
| [`schema/v1/logic.schema.json`](schema/v1/logic.schema.json) | external logic modules (pure/handler exports, statements, actions) |
| [`schema/v1/render-plan.schema.json`](schema/v1/render-plan.schema.json) | RenderPlan artifacts (element/slot/repeat/hidden/error nodes) |
| [`schema/v1/profile.schema.json`](schema/v1/profile.schema.json) | profile capability manifests |
| [`schema/v1/conformance.schema.json`](schema/v1/conformance.schema.json) | conformance manifest and fixture wrappers |

`$id` base: `https://bitcode-framework.github.io/ui-json/schema/v1/` (identifiers only; no API
endpoint exists). Schemas are self-contained (local `$ref` only) with shared `$defs` guarded by a
drift test.

## Reference core (`src/`)

- `src/expressions/` — `validateExpression`, `evaluateExpression`, `serializeExpression`,
  `parseExpression`, `deserializeExpression`, `parsePath`/`canonicalPath`,
  `authorizePathAccess`/`buildPermissionFilteredScope`, builtin manifest (70 names) and
  implementations, legacy `PortableExpressionEnvelope` unwrap helpers (`schemaVersion` must be `1`).
  The evaluator implements §4.2 authorization directly, enforces depth 64 / 10,000-step budgets,
  evaluates higher-order builtins with AST lambdas supplied via `args.fn`, and reads the injected
  `host.now` clock and `host.locale` only (never ambient platform state).
- `src/conformance/` - `validateManifest`, `validateFixtureWrapper`, `runConformance`. Validates
  manifest/fixtures structurally (no fs), executes the `expressions` suite, reports unimplemented
  suites (e.g. `profiles`) explicitly as skipped, and treats the legacy `__IGNORE__` sentinel as an
  ISO-8601 UTC assertion allowed only in legacy fixtures. Fixture validation requires
  `permissions` snapshots to be well-formed objects, a full ISO-8601 instant clock, and
  suite-specific `expect.kind` values; `isIsoInstant` is exported for runners.

## Conformance

Canonical manifest and fixtures live in [`conformance/README.md`](conformance/README.md):
the 9 legacy expression fixtures (122 cases, migrated byte-identically, 9/9 sha256 parity),
`expressions/sample.json`, new v1 fixtures `core-edge.json` (45), `core-lambda.json` (31) and
`core-format.json` (13), and `profiles/sample.json`. The manifest registers 13 expression fixtures
(214 cases).

Examples: [`examples/README.md`](examples/README.md) — positive documents/artifacts and negative
examples (schema-level and semantic-level; the semantic checker is test-only and explicitly not a
runtime validator).

## Running checks

```bash
npm ci                    # install pinned devDependency (ajv 8.20.0, exact) from package-lock.json
npm run validate:schema   # compile 5 schemas (draft 2020-12), validate positives, reject negatives
npm test                  # node --test: schema, conformance, drift, semantics, operators, permissions, render-plan, expressions, runner, legacy fixtures, hygiene
npm run conformance       # reference runner: 214 expressions cases pass; profiles skipped explicitly
```

Node `>=22.18` is required (tests and the reference core are imported as TypeScript via Node's
native type stripping). There are no runtime dependencies; `ajv` (pinned exact `8.20.0`) is a
devDependency used only by tests/scripts.

## Roadmap

| WP | Scope | Status |
|---|---|---|
| WP-UJ-01 | Spec v1, JSON Schema, conformance contract, examples, tests, CI | Done |
| WP-UJ-02 | TypeScript reference core for expressions v1 + 122 migrated conformance cases + runner | Done |
| WP-UJ-03 | Document validation, directives, RenderPlan compiler, profiles | Planned |
| WP-UJ-04 | Logic layer runtime (Layer P + Layer H) and logic/action conformance | Planned |
| WP-UJ-05 | Go module: Layer P evaluator, document validation, SSR RenderPlan subset | Planned |

Only the expression reference core and conformance runner are exported today; document/logic/
RenderPlan runtime APIs arrive with WP-UJ-03..05. The `scripts/` and `test/` folders are
non-production validation harnesses.

## License

MIT — see [LICENSE](LICENSE).
