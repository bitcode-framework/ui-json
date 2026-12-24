# Changelog

## Unreleased

WP-UJ-02: TypeScript reference core for expressions v1 + migrated conformance fixtures.

- `src/expressions/`: zero-dependency, host-free TypeScript reference core — canonical expression AST (5 node kinds), 25 operators, path grammar, §4.2 permission authorization + §4.3 pre-filter builder, 70 builtins (`math`/`string`/`array`/`date`/`format`/`validate`), higher-order lambdas via `args.fn` AST values, injected clock/locale host, depth/step budgets, validation with kind-suffixed `nodePath`s, canonical serialization, and legacy `PortableExpressionEnvelope` unwrapping.
- `src/conformance/`: pure manifest/fixture structural validation + conformance runner for the `expressions` suite (explicitly reports unimplemented suites as skipped, injects deterministic clock/locale, validates the legacy-only `__IGNORE__` sentinel as ISO-8601 UTC, requires well-formed permission snapshots, full ISO-8601 instant clock options, and suite-specific `expect.kind`).
- `scripts/run-conformance.mjs` (`npm run conformance`): fs + Ajv loader only in the script; runs all manifest suites (expressions implemented; profiles skipped explicitly), exits non-zero on fatal/failure.
- `conformance/expressions/`: 9 legacy fixtures migrated byte-identically (122 cases, 9/9 sha256 parity), plus new v1 fixtures `core-edge.json` (45 cases), `core-lambda.json` (31 cases) and `core-format.json` (13 cases); manifest registers 13 expression fixtures (214 cases). `.gitattributes` marks those fixture paths `whitespace=cr-at-eol` so the byte-identical CRLF legacy files pass `git diff --check` across commit ranges without changing bytes.
- Package exports (`.` / `./expressions` / `./conformance`), `src/` shipped in `files`, `conformance` script, CI runs `npm run conformance`.
- Tests: `expressions-*` unit suites, `conformance-runner.test.mjs`, `fixtures-legacy.test.mjs`; hygiene updated for the `src/` layout, host-free/dependency-free scan, and no type suppressions.
- Non-breaking spec clarifications: legacy-authoritative empty `min`/`max`/`avg` and `eq`/`ne` null (`EXPR_OP_TYPE`), lambda binding rules + eager call-boundary lambda validation, node-path convention, `date.format`/`format.date` `yyyy`/`yy` pinned year rules (4-digit zero padding for `0000`-`9999`, ISO-8601 expanded `+`/`-` 6-digit form outside that range, `yy` = `abs(year) mod 100`, no `y` token; intentional pinned drift from the legacy parent formatter), reference core implements §4.2 (parent `pathAuthorization()` reconciliation deferred to WP-UI-18), legacy-only `__IGNORE__` sentinel.
- Review fix loop putaran 1: `.gitattributes` CRLF whitespace handling for byte-identical legacy fixtures; eager lambda validation before iteration for empty/single-element higher-order calls (`array.map/filter/find/reduce/sort`); pinned `yyyy` year padding fixture `core-format.json`; strict fixture runner validation for permission snapshots, full ISO-8601 instant clock, and per-suite `expect.kind` (schema unchanged); literal validation uses `Object.hasOwn`; `spec/README.md` roadmap split aligned (logic layer in WP-UJ-04).
- Review fix loop putaran 2 (N1/O1): date/format numeric parts are era-aware so astronomical year `0000` formats as `yyyy` `0000` / `yy` `00` (no more ICU era-less shift to `0001`/`01`), with years `0001`-`9999` unchanged; years outside `0000`-`9999` (e.g. timezone-offset year boundaries) format as ISO expanded `-000001`/`+010000` matching `date.toISO`. `core-format.json` grows to 13 cases (suite total 214). `spec/conformance-v1.md` clock rule now states the exact `isIsoInstant` contract (1-9 digit fractional seconds, `Z`/`±HH:MM`/`±HHMM` offset in range, valid calendar/clock components) with matching boundary tests.

## 0.1.0 — 2026-12-25

Language foundation (WP-UJ-01): specification + schema + conformance contract only; no runtime implementation yet.

- Repository/package bootstrap: `@bitcode/ui-json` (private, ESM, Node `>=22.18`, zero runtime dependencies, MIT).
- Normative v1 specification under `spec/`: language, render-plan (deterministic keys, `inputs` vs `props`, per-item repeat visibility, slot-outlet rules), expressions (25 operators, evaluator permission rules, validation order), logic, runtime, profiles, diagnostics (15 `UI_*` codes incl. `UI_SLOT_REPEAT_FORBIDDEN`), conformance.
- JSON Schema draft 2020-12 under `schema/v1/`: UI document, logic module, render plan, profile capability manifest, conformance fixture/manifest.
- Language-neutral conformance contract + sample manifest/fixture under `conformance/`.
- Positive/negative examples under `examples/`, validated by Node tests and `npm run validate:schema`.
- CI workflow (Node 24, `npm ci`, `npm test`, `npm run validate:schema`).
