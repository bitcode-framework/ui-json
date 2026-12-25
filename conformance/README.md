# ui-json conformance (v1)

Canonical, language-neutral conformance fixtures and the manifest that lists them.
The normative contract lives in [`../spec/conformance-v1.md`](../spec/conformance-v1.md); the
wrapper schema is [`../schema/v1/conformance.schema.json`](../schema/v1/conformance.schema.json).

## Fixtures

- `manifest.json` - the v1 manifest (`specVersion: "v1"`, suites, fixture paths relative to this folder).
- `expressions/aggregation.json`, `comparisons.json`, `dates.json`, `errors.json`, `functions.json`, `null-propagation.json`, `paths.json`, `permission-denial.json`, `strings-lists.json` - the 9 legacy expression fixtures migrated byte-identically from `@bitcode/ui-schema` (122 cases total, 9/9 sha256 parity locked by `test/fixtures-legacy.test.mjs`). They omit `specVersion`/`suite` (implicitly v1 and `expressions`). These files are frozen and MUST NOT be modified.
- `expressions/sample.json` - sample expression fixture using the existing `GoldenFixture`/`GoldenCase` shape (3 cases).
- `expressions/core-edge.json` - 45 new v1 edge cases: validation node paths, short-circuiting, budgets, path grammar, and permission modes.
- `expressions/core-lambda.json` - 31 new v1 lambda cases: AST values in `args.fn`, `$self`/`$index`/`$parent`/`$root`/`args` bindings, strict predicates, comparator strictness and stability, shared step budget, and eager call-boundary validation for empty/single-element arrays.
- `expressions/core-format.json` - 13 new v1 date/format cases pinning `yyyy` year formatting: 4-digit zero padding for `0001`/`0099`/`0999`/`1000`/`2026`, astronomical year `0000` (`yyyy` `0000`, `yy` `00`) via `date.format` and `format.date`, `yy` two digits (`abs(year) mod 100`), literal lone `y`, and timezone-offset year boundaries that format as ISO expanded years `-000001` and `+010000`, matching `date.toISO`.
- `profiles/sample.json` - 2 profile capability cases (`web-ssr` rawHtml diagnostic; minimal `web` valid document). Each case carries its own capability manifest and expecting `diagnostic`/`valid`.
- `render-plan/sample.json` - 2 cases: a minimal deterministic `element` plan (`expect.kind: "plan"`) and an unknown-prop description (`expect.kind: "diagnostic"`).
- `ssr/sample.json` - 1 `web-ssr` case with expected HTML skeleton, inert plan descriptor and `expect.kind: "ssr"`.
- `text-expressions/sample.json` - 3 expression-text grammar cases: two canonical AST expectations (`expect.kind: "canonical"`) and one `EXPR_TEXT_SYNTAX` error.

Manifest totals: 5 suites / 222 cases. The `expressions` suite has 214 cases (13 fixtures: 122
legacy + 3 sample + 45 core-edge + 31 core-lambda + 13 core-format); `profiles` has 2 cases;
`render-plan` has 2; `ssr` has 1; `text-expressions` has 3. The `expressions` fixture directory
contains exactly the 13 fixtures registered in `manifest.json`.

The contract defines eight suites (`expressions`, `logic`, `document`, `render-plan`, `profiles`,
`actions`, `ssr`, `text-expressions`); the v1 manifest registers the five suites with published
fixtures above.

## Reference runner (WP-UJ-02 + WP-UJ-02b)

`npm run conformance` runs `scripts/run-conformance.mjs`, which loads this manifest and its
fixtures, validates wrappers with Ajv, executes the `expressions` suite through the TypeScript
reference core (`src/`), injects the fixed clock `2026-01-01T00:00:00.000Z` and locale `en`, reports
unimplemented suites (`profiles`, `render-plan`, `ssr`, `text-expressions`) explicitly as skipped
(never passed), and exits non-zero on any fatal or failing case. It also supports `--suite <name>`
and `--manifest <path>`. The workload for the new suites is owned by later WPs (WP-UJ-03 for
RenderPlan/document/profiles/SSR, WP-UJ-02c for text expressions).

## Wrapper rules (v1)

`specVersion: "v1"` is required at a manifest root and allowed at a fixture root; when a fixture
declares `specVersion` it MUST also declare `suite`. `expect` is a strict closed object per `kind`
(8 kinds: `value`, `error`, `denied`, `valid`, `diagnostic`, `plan`, `canonical`, `ssr`). Legacy
case ids (`AGG-001`, `sl-startsWith`, ...) are accepted. A present `permissions` snapshot (case or
scope) must be a JSON object with string-array allowlists, boolean `facts`, and boolean `superuser`;
other values are fatal fixture errors. `expect.kind` is restricted per suite:
expressions/logic `value|error|denied`; document/profiles `valid|diagnostic`; render-plan
`plan|diagnostic`; ssr `ssr`; text-expressions `canonical|error`. The runner clock option must be a
full ISO-8601 instant matching
`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})$` with valid calendar/clock
components and an offset of `Z` or `±HH:MM`/`±HHMM` in range (hours 00-23, minutes 00-59). The
wrapper schema is unchanged; these checks live in the reference runner/validator.

`specVersion` is wrapper metadata only. ui-json definition documents (`examples/positive/ui-json`,
`examples/positive/logic`, `examples/positive/component-manifest`,
`examples/positive/router`, `examples/positive/render-plan`, `examples/positive/profile`) never
carry `$schema`/`schema_version`/`specVersion`.

## Intentional drift from the legacy parent (`@bitcode/ui`)

`date.format`/`format.date` year tokens follow the ISO-8601 / `date.toISO` year field. Years
`0000`-`9999` are 4-digit zero-padded (`padStart(4, '0')`; year 1 -> `0001`, year 0 -> `0000`);
years outside that range (reachable via timezone-offset arithmetic) use a sign plus 6 zero-padded
digits (`-000001`, `+010000`); `yy` is `abs(year) mod 100` as two digits (`01`, `00`). The parent
formatter emits the unpadded platform `Intl` year and its era-less `Intl` year misrenders
astronomical year 0 as `1` (`0001`/`01`). The 122 legacy fixtures do not cover years below 1000 or
non-positive years. Pinned in [`../spec/expressions-v1.md`](../spec/expressions-v1.md) §6 and
covered by `core-format.json`.

## Legacy-only sentinel

The legacy `dates.json` case `date-now-utc` uses
`expect = { "kind": "value", "value": "__IGNORE__" }` because the legacy file predates the injected
clock. A runner accepts `__IGNORE__` only in legacy fixtures (absent `specVersion`) and asserts the
actual value matches an ISO-8601 UTC instant (`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`).
`__IGNORE__` is forbidden in v1 fixtures and rejected as an invalid fixture.
