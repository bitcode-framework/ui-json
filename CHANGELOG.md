# Changelog

## 0.1.0 — 2026-12-25

Language foundation (WP-UJ-01): specification + schema + conformance contract only; no runtime implementation yet.

- Repository/package bootstrap: `@bitcode/ui-json` (private, ESM, Node `>=22.18`, zero runtime dependencies, MIT).
- Normative v1 specification under `spec/`: language, render-plan (deterministic keys, `inputs` vs `props`, per-item repeat visibility, slot-outlet rules), expressions (25 operators, evaluator permission rules, validation order), logic, runtime, profiles, diagnostics (15 `UI_*` codes incl. `UI_SLOT_REPEAT_FORBIDDEN`), conformance.
- JSON Schema draft 2020-12 under `schema/v1/`: UI document, logic module, render plan, profile capability manifest, conformance fixture/manifest.
- Language-neutral conformance contract + sample manifest/fixture under `conformance/`.
- Positive/negative examples under `examples/`, validated by Node tests and `npm run validate:schema`.
- CI workflow (Node 24, `npm ci`, `npm test`, `npm run validate:schema`).
