# Changelog

## Unreleased

WP-UJ-02: TypeScript reference core for expressions v1 + migrated conformance fixtures.

- `src/expressions/`: zero-dependency, host-free TypeScript reference core — canonical expression AST (5 node kinds), 25 operators, path grammar, §4.2 permission authorization + §4.3 pre-filter builder, 70 builtins (`math`/`string`/`array`/`date`/`format`/`validate`), higher-order lambdas via `args.fn` AST values, injected clock/locale host, depth/step budgets, validation with kind-suffixed `nodePath`s, canonical serialization, and legacy `PortableExpressionEnvelope` unwrapping.
- `src/conformance/`: pure manifest/fixture structural validation + conformance runner for the `expressions` suite (explicitly reports unimplemented suites as skipped, injects deterministic clock/locale, validates the legacy-only `__IGNORE__` sentinel as ISO-8601 UTC).
- `scripts/run-conformance.mjs` (`npm run conformance`): fs + Ajv loader only in the script; runs all manifest suites (expressions implemented; profiles skipped explicitly), exits non-zero on fatal/failure.
- `conformance/expressions/`: 9 legacy fixtures migrated byte-identically (122 cases, 9/9 sha256 parity), plus new v1 fixtures `core-edge.json` (45 cases) and `core-lambda.json` (21 cases); manifest registers 12 expression fixtures (191 cases).
- Package exports (`.` / `./expressions` / `./conformance`), `src/` shipped in `files`, `conformance` script, CI runs `npm run conformance`.
- Tests: `expressions-*` unit suites, `conformance-runner.test.mjs`, `fixtures-legacy.test.mjs`; hygiene updated for the `src/` layout, host-free/dependency-free scan, and no type suppressions.
- Non-breaking spec clarifications: legacy-authoritative empty `min`/`max`/`avg` and `eq`/`ne` null (`EXPR_OP_TYPE`), lambda binding rules, node-path convention, reference core implements §4.2 (parent `pathAuthorization()` reconciliation deferred to WP-UI-18), legacy-only `__IGNORE__` sentinel.

## 0.1.0 — 2026-12-25

Language foundation (WP-UJ-01): specification + schema + conformance contract only; no runtime implementation yet.

- Repository/package bootstrap: `@bitcode/ui-json` (private, ESM, Node `>=22.18`, zero runtime dependencies, MIT).
- Normative v1 specification under `spec/`: language, render-plan (deterministic keys, `inputs` vs `props`, per-item repeat visibility, slot-outlet rules), expressions (25 operators, evaluator permission rules, validation order), logic, runtime, profiles, diagnostics (15 `UI_*` codes incl. `UI_SLOT_REPEAT_FORBIDDEN`), conformance.
- JSON Schema draft 2020-12 under `schema/v1/`: UI document, logic module, render plan, profile capability manifest, conformance fixture/manifest.
- Language-neutral conformance contract + sample manifest/fixture under `conformance/`.
- Positive/negative examples under `examples/`, validated by Node tests and `npm run validate:schema`.
- CI workflow (Node 24, `npm ci`, `npm test`, `npm run validate:schema`).
