# ui-json conformance (v1)

Canonical, language-neutral conformance fixtures and the manifest that lists them.
The normative contract lives in [`../spec/conformance-v1.md`](../spec/conformance-v1.md); the
wrapper schema is [`../schema/v1/conformance.schema.json`](../schema/v1/conformance.schema.json).

## Fixtures

- `manifest.json` - the v1 manifest (`specVersion: "v1"`) registering all 13 suites and their fixture
  paths relative to this folder (379 cases total).
- `expressions/aggregation.json`, `comparisons.json`, `dates.json`, `errors.json`, `functions.json`, `null-propagation.json`, `paths.json`, `permission-denial.json`, `strings-lists.json` - the 9 legacy expression fixtures migrated byte-identically from `@bitcode/ui-schema` (122 cases total, 9/9 sha256 parity locked by `test/fixtures-legacy.test.mjs`). They omit `specVersion`/`suite` (implicitly v1 and `expressions`). These files are frozen and MUST NOT be modified.
- `expressions/sample.json` - sample expression fixture using the existing `GoldenFixture`/`GoldenCase` shape (3 cases).
- `expressions/core-edge.json` - 45 new v1 edge cases: validation node paths, short-circuiting, budgets, path grammar, and permission modes.
- `expressions/core-lambda.json` - 31 new v1 lambda cases: AST values in `args.fn`, `$self`/`$index`/`$parent`/`$root`/`args` bindings, strict predicates, comparator strictness and stability, shared step budget, and eager call-boundary validation for empty/single-element arrays.
- `expressions/core-format.json` - 13 new v1 date/format cases pinning `yyyy` year formatting: 4-digit zero padding for `0001`/`0099`/`0999`/`1000`/`2026`, astronomical year `0000` (`yyyy` `0000`, `yy` `00`) via `date.format` and `format.date`, `yy` two digits (`abs(year) mod 100`), literal lone `y`, and timezone-offset year boundaries that format as ISO expanded years `-000001` and `+010000`, matching `date.toISO`.
- `logic/sample.json` - 3 cases: bounded `for`/`forEach`, `switch`/`match` steps and a logic evaluation trace.
- `document/sample.json` - 3 cases: `className` utility sugar, scoped slot `accept`/`UI_SLOT_ARG_UNKNOWN` and `$for` `where` (`UI_FOR_WHERE_NOT_BOOLEAN`).
- `render-plan/sample.json` - 2 cases: a minimal deterministic `element` plan (`expect.kind: "plan"`) and an unknown-prop description (`expect.kind: "diagnostic"`).
- `profiles/sample.json` - 2 profile capability cases: `web-ssr` rawHtml diagnostic and a minimal `web` manifest valid document.
- `actions/sample.json` - 2 cases: local action effects trace and operation timeout (`ACTION_TIMEOUT`).
- `ssr/sample.json` - 1 `web-ssr` case with expected HTML skeleton, inert plan descriptor and `expect.kind: "ssr"`.
- `text-expressions/sample.json` - 3 expression-text grammar cases: two canonical AST expectations (`expect.kind: "canonical"`) and one `EXPR_TEXT_SYNTAX` error.
- `text-expressions/grammar.json` - 30 expression-text grammar cases: precedence/associativity, literals, paths/optional access, call forms, unknown call canonical node and operator mapping.
- `text-expressions/sugar.json` - 11 A5 text sugar cases: `== null`/`!= null` canonicalization, boolean/coalesce chains and optional paths.
- `text-expressions/lambdas.json` - 15 lambda text cases: parameter rewriting to `$self`/`args.index`/`args.acc`/`args.other` (`(acc, x)`, `(other, b)`, `fn`), nested depth-2 `$parent` capture and inline lambda bodies.
- `text-expressions/errors.json` - 39 expression-text error cases: syntax/lexical violations, path/bracket/operator-arity errors, lambda depth/arity/params and resource limits.
- `text-expressions/operators.json` - 27 operator call-form cases covering all 27 canonical operators (`eq` through `coalesce`, including `mod`/`neg`).
- `text-expressions/limits.json` - 8 resource-boundary cases: UTF-16 length 4096 valid / 4097 error (astral boundary), canonical AST depth 64 valid / 65 error, parser nesting 256 valid / 257 error, and `-0` normalization.
- `router/sample.json` - 3 cases: nested route resolution with async guard/outlet/head, forbidden guard (HTTP 403) and redirect (HTTP 302).
- `styles/sample.json` - 2 cases: `className` + transition canonical style resolution and email profile style rejection (`PROFILE_STYLE_UNSUPPORTED`).
- `data-sources/sample.json` - 3 cases: race/stale discard trace, `when` false idle trace and manifest `kind` mismatch (`DATA_SOURCE_KIND_INVALID`).
- `components/sample.json` - 4 cases: manifest validity (i18n/dataSources/deprecated/slot accept), semver version resolution, deprecation diagnostic (`UI_VERSION_DEPRECATED`) and scoped slot arg diagnostic (`UI_SLOT_ARG_UNKNOWN`).
- `codec/sample.json` - 7 cases: JSONC comments/trailing-comma error, YAML tag decode/unsupported-tag error and typed UI-XML v1 decode/XXE rejection/canonical encode (`decoded`/`encoded`/`diagnostic`).

Manifest totals: 13 suites / 379 cases. `expressions` has 214 cases across 13 fixtures (122 legacy +
3 sample + 45 core-edge + 31 core-lambda + 13 core-format); `text-expressions` has 133 cases across 7
fixtures (3 sample + 30 grammar + 11 sugar + 15 lambdas + 39 errors + 27 operators + 8 limits); `logic` 3; `document` 3;
`render-plan` 2; `profiles` 2; `actions` 2; `ssr` 1; `router` 3; `styles` 2; `data-sources` 3;
`components` 4; `codec` 7. The `expressions` fixture directory contains exactly the 13 fixtures
registered in `manifest.json`.

The contract defines thirteen suites (`expressions`, `logic`, `document`, `render-plan`, `profiles`,
`actions`, `ssr`, `text-expressions`, `router`, `styles`, `data-sources`, `components`, `codec`);
the v1 manifest registers all thirteen with published fixtures. Every sample wrapper and its
embedded documents/routers/manifests are schema-valid against their respective v1 schemas.

## Reference runner (WP-UJ-02 + WP-UJ-02b + WP-UJ-02c + WP-UJ-02d)

`npm run conformance` runs `scripts/run-conformance.mjs`, which loads this manifest and its
fixtures, validates wrappers with Ajv, executes the `expressions` and `text-expressions` suites
through the TypeScript reference core (`src/`), injects the fixed clock `2026-01-01T00:00:00.000Z`
and locale `en`, reports unimplemented suites (`logic`, `document`, `render-plan`, `profiles`,
`actions`, `ssr`, `router`, `styles`, `data-sources`, `components`, `codec`) explicitly as skipped
(never passed), and exits non-zero on any fatal or failing case. It also supports `--suite <name>`
and `--manifest <path>`. Runtime execution for the remaining suites is owned by later WPs
(WP-UJ-03 for RenderPlan/document/profiles/SSR, WP-UJ-04 for logic/actions, WP-UJ-06 for codecs);
their contract fixtures and expected outcomes are final v1 now.

## Wrapper rules (v1)

`specVersion: "v1"` is required at a manifest root and allowed at a fixture root; when a fixture
declares `specVersion` it MUST also declare `suite`. `expect` is a strict closed object per `kind`
(15 kinds: `value`, `error`, `denied`, `valid`, `diagnostic`, `plan`, `canonical`, `ssr`, `actions`,
`route`, `style`, `trace`, `resolved`, `decoded`, `encoded`). Legacy case ids (`AGG-001`,
`sl-startsWith`, ...) are accepted. A present `permissions` snapshot (case or scope) must be a JSON
object with string-array allowlists, boolean `facts`, and boolean `superuser`; other values are fatal
fixture errors. `expect.kind` is restricted per suite: expressions/logic `value|error|denied`;
document/profiles `valid|diagnostic`; render-plan `plan|diagnostic`; actions `actions|diagnostic`;
ssr `ssr|diagnostic`; text-expressions `canonical|error`; router `route|ssr|diagnostic`; styles
`style|diagnostic`; data-sources `trace|diagnostic`; components `valid|diagnostic|resolved`; codec
`decoded|encoded|diagnostic`. The runner clock option must be a full ISO-8601 instant matching
`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})$` with valid calendar/clock
components and an offset of `Z` or `HH:MM`/`HHMM` in range (hours 00-23, minutes 00-59). The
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
non-positive years. Pinned in [`../spec/expressions-v1.md`](../spec/expressions-v1.md) 6 and
covered by `core-format.json`.

## Legacy-only sentinel

The legacy `dates.json` case `date-now-utc` uses
`expect = { "kind": "value", "value": "__IGNORE__" }` because the legacy file predates the injected
clock. A runner accepts `__IGNORE__` only in legacy fixtures (absent `specVersion`) and asserts the
actual value matches an ISO-8601 UTC instant (`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`).
`__IGNORE__` is forbidden in v1 fixtures and rejected as an invalid fixture.
