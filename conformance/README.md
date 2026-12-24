# ui-json conformance (v1)

Canonical, language-neutral conformance fixtures and the manifest that lists them.
The normative contract lives in [`../spec/conformance-v1.md`](../spec/conformance-v1.md); the
wrapper schema is [`../schema/v1/conformance.schema.json`](../schema/v1/conformance.schema.json).

- `manifest.json` — the v1 manifest (`specVersion: "v1"`, suites, fixture paths relative to this folder).
- `expressions/sample.json` — expression fixture using the existing `GoldenFixture`/`GoldenCase` shape.
- `profiles/sample.json` — profile capability case using the wrapper `expect` kinds.

`specVersion` is wrapper metadata only. ui-json definition documents (`examples/positive/ui-json`,
`examples/positive/logic`, `examples/positive/render-plan`) never carry `$schema`/`schema_version`.

The 122 expression golden cases from `@bitcode/ui-schema` are NOT copied here in WP-UJ-01; the
expressions fixture schema accepts them unchanged (see the mapping in `spec/conformance-v1.md`).
WP-UJ-02 brings them over byte-identically. WP-UJ-01 verified the 9 actual legacy files (122
cases) validate unchanged against `conformance.schema.json` manually (see the handoff); the repo
tests use inline legacy shapes only (no dependency on the parent path).

Wrapper rules (v1): `specVersion: "v1"` is required at a manifest root and allowed at a fixture
root; when a fixture declares `specVersion` it MUST also declare `suite`; `expect` is a strict
closed object per `kind` (`value`, `error`, `denied`, `valid`, `diagnostic`, `plan`); legacy case
ids (`AGG-001`, `sl-startsWith`, ...) are accepted.
