# ui-json conformance (v1)

Canonical, language-neutral conformance fixtures and the manifest that lists them.
The normative contract lives in [`../spec/conformance-v1.md`](../spec/conformance-v1.md); the
wrapper schema is [`../schema/v1/conformance.schema.json`](../schema/v1/conformance.schema.json).

## Fixtures

- `manifest.json` - the v1 manifest (`specVersion: "v1"`) registering all 13 suites and their fixture
  paths relative to this folder (864 cases total).
- `expressions/aggregation.json`, `comparisons.json`, `dates.json`, `errors.json`, `functions.json`, `null-propagation.json`, `paths.json`, `permission-denial.json`, `strings-lists.json` - the 9 legacy expression fixtures migrated byte-identically from `@bitcode/ui-schema` (122 cases total, 9/9 sha256 parity locked by `test/fixtures-legacy.test.mjs`). They omit `specVersion`/`suite` (implicitly v1 and `expressions`). These files are frozen and MUST NOT be modified.
- `expressions/sample.json` - sample expression fixture using the existing `GoldenFixture`/`GoldenCase` shape (3 cases).
- `expressions/core-edge.json` - 45 new v1 edge cases: validation node paths, short-circuiting, budgets, path grammar, and permission modes.
- `expressions/core-lambda.json` - 31 new v1 lambda cases: AST values in `args.fn`, `$self`/`$index`/`$parent`/`$root`/`args` bindings, strict predicates, comparator strictness and stability, shared step budget, and eager call-boundary validation for empty/single-element arrays.
- `expressions/core-format.json` - 13 new v1 date/format cases pinning `yyyy` year formatting: 4-digit zero padding for `0001`/`0099`/`0999`/`1000`/`2026`, astronomical year `0000` (`yyyy` `0000`, `yy` `00`) via `date.format` and `format.date`, `yy` two digits (`abs(year) mod 100`), literal lone `y`, and timezone-offset year boundaries that format as ISO expanded years `-000001` and `+010000`, matching `date.toISO`.
- `logic/sample.json` - 37 cases: computed expr/steps, all pure steps (`if`/`let`/`forEach`/`for`/`switch`/`match`), handler `callAction` delegation (operation/ref/local, loops), result normalization, plain-string returns, uses version/sha256 pins, and fail-loud error cases (arity, unresolved ref, pin mismatch, cycle, loop limit, step budget, non-array `forEach`, invalid range, non-boolean condition, forbidden `while`, `callAction` in computed, `command` in `callAction`, shadowed alias, duplicate `let`).
- `document/sample.json` - 3 cases: `className` utility sugar, scoped slot `accept`/`UI_SLOT_ARG_UNKNOWN` and `$for` `where` (`UI_FOR_WHERE_NOT_BOOLEAN`).
- `document/valid.json` - 4 cases: rich form document, scoped `$slot` call with typed args, document-local custom manifest and inline computed logic + state initialization.
- `document/diagnostics.json` - 27 cases: unknown props/events/commands/bindings/inputs, i18n/a11y/style/validation-rule diagnostics, duplicate ids, composite contract and profile rejection codes.
- `document/raw-html.json` - 12 cases: `ui/raw-html` sanitizer outcomes (allowed markup, stripped/forbidden elements and attributes, URL policy, allowlist, static source modes).
- `render-plan/sample.json` - 2 cases: a minimal deterministic `element` plan (`expect.kind: "plan"`) and an unknown-prop description (`expect.kind: "diagnostic"`).
- `render-plan/control-flow.json` - 23 cases: nested `$if`/`$for`/`$slot`, repeat frames/empty branch, `$for where` source indexes, slot fallback/outlets, event inertness, error nodes, limits and root warning diagnostics.
- `render-plan/elements.json` - 18 cases: element props/bindings/flags inheritance, a11y resolution, style/`className` canonical layers, rawHtml descriptor, composite boundary and `web-ssr` inert plans.
- `profiles/sample.json` - 2 profile capability cases: `web-ssr` rawHtml diagnostic and a minimal `web` manifest valid document.
- `profiles/valid.json` - 8 cases: all six baseline profile manifests with valid documents plus web-ssr/router coverage.
- `profiles/rejections.json` - 26 cases: `PROFILE_*` rejections (rawHtml, actions, effects, commands, styles, overlay, router, layerH, components) and profile manifest invariant errors.
- `actions/sample.json` - 18 cases: sequential/stop-on-failure lists, lazy conditionals, hook order and failure semantics, manual-clock timeout with hooks, unmount cancellation, node+trigger dedup, server error mapping, handler/command profiles (`web` dispatch, `web-ssr` inert, `email` rejection) and `ref` handler input arity (`A6`).
- `ssr/sample.json` - 21 `web-ssr` cases: full HTML skeleton and escaping (text/attribute/URL/JSON-LD/island), nested control, layered `data-ui-key` stylesheet for all style layers (`@layer ui-base, ui-state, ui-container, ui-breakpoint`; base is never inline; states, ancestor `@container` queries, ascending `@media` breakpoints, transition/animation keyframes, `prefers-reduced-motion`), route head merge/override, status mapping (200/302/303/403/404/500/503), safe render-error fallback, snapshot oversize and escaping, SSR preload policies (`ssr`/`both`/`client`), preload error diagnostics and `allowedDataKeys` permission denial (`expect.kind: "ssr"`).
- `text-expressions/sample.json` - 3 expression-text grammar cases: two canonical AST expectations (`expect.kind: "canonical"`) and one `EXPR_TEXT_SYNTAX` error.
- `text-expressions/grammar.json` - 30 expression-text grammar cases: precedence/associativity, literals, paths/optional access, call forms, unknown call canonical node and operator mapping.
- `text-expressions/sugar.json` - 11 A5 text sugar cases: `== null`/`!= null` canonicalization, boolean/coalesce chains and optional paths.
- `text-expressions/lambdas.json` - 15 lambda text cases: parameter rewriting to `$self`/`args.index`/`args.acc`/`args.other` (`(acc, x)`, `(other, b)`, `fn`), nested depth-2 `$parent` capture and inline lambda bodies.
- `text-expressions/errors.json` - 39 expression-text error cases: syntax/lexical violations, path/bracket/operator-arity errors, lambda depth/arity/params and resource limits.
- `text-expressions/operators.json` - 27 operator call-form cases covering all 27 canonical operators (`eq` through `coalesce`, including `mod`/`neg`).
- `text-expressions/limits.json` - 8 resource-boundary cases: UTF-16 length 4096 valid / 4097 error (astral boundary), canonical AST depth 64 valid / 65 error, parser nesting 256 valid / 257 error, and `-0` normalization.
- `router/sample.json` - 3 cases: nested route resolution with async guard/outlet/head, forbidden guard (HTTP 403) and redirect (HTTP 302).
- `router/matching.json` - 13 cases: first-match ordering, relative/index paths, params/query/`*`/percent decoding, layout slots/`$outlet`, head/meta inheritance, keep-alive, transitions, requirements, error boundaries and status mapping.
- `router/guards-redirects.json` - 15 cases: sync/async guards allow/deny/error/timeout, forbidden/notFound fallbacks, redirects (302/303), redirect chains and loops, profile rejection.
- `router/validation.json` - 56 cases: `ROUTER_*`/`PROFILE_ROUTER_UNSUPPORTED` validation diagnostics (duplicate routes, nesting, paths, params, head conflicts, meta, keep-alive, transitions, requirements, layout slots/outlets, guards, redirects, error boundaries, profile rejection) and resolve-time diagnostics (requirement `when`, malformed query encoding).
- `styles/sample.json` - 2 cases: `className` + transition canonical style resolution and email profile style rejection (`PROFILE_STYLE_UNSUPPORTED`).
- `styles/catalog.json` - 14 cases: className utility catalog (spacing, color, typography, layout, states, breakpoints, container queries, transitions/animations, print breaks) and precedence/merging.
- `styles/diagnostics.json` - 49 cases: `STYLE_*`/`PROFILE_STYLE_UNSUPPORTED` diagnostics across properties, tokens, values, states, breakpoints, container queries, transitions, animations, print breaks and profile gating.
- `data-sources/sample.json` - 11 cases: mount/load transitions and hook order, reactive params refetch, stale race discard, in-flight/after-success same-params dedup, manual refresh supersede, `when` toggling, manifest `kind` mismatch and unknown `kind` (`DATA_SOURCE_KIND_INVALID`), rejection error status, `allowedDataKeys` permission denial and hydration seeding without refetch.
- `components/sample.json` - 4 cases: manifest validity (i18n/dataSources/deprecated/slot accept), semver version resolution, deprecation diagnostic (`UI_VERSION_DEPRECATED`) and scoped slot arg diagnostic (`UI_SLOT_ARG_UNKNOWN`).
- `components/manifests.json` - 111 cases: manifest validation (native/composite tiers, metadata, props, slots/accept, events, commands/forward, a11y, i18n, dataSources, dependencies, deprecated, inherits) and node version pin/semver resolution (`resolved`).
- `components/registry.json` - 19 cases: registry construction, duplicate/reserved namespace/i18n owner conflicts, dependency cycles, transitive/range resolution, unresolved/incompatible/deprecated versions and expect kinds.
- `components/composite-contract.json` - 9 cases: composite contract valid + mismatch diagnostics (`doc.name`, `dataSources`, forward target/command/params drift, emitted events) with registry.
- `codec/sample.json` - 7 cases: JSONC comments/trailing-comma error, YAML tag decode/unsupported-tag error and typed UI-XML v1 decode/XXE rejection/canonical encode (`decoded`/`encoded`/`diagnostic`).

Manifest totals: 13 suites / 864 cases. `expressions` has 214 cases across 13 fixtures (122 legacy +
3 sample + 45 core-edge + 31 core-lambda + 13 core-format); `text-expressions` has 133 cases across 7
fixtures (3 sample + 30 grammar + 11 sugar + 15 lambdas + 39 errors + 27 operators + 8 limits);
`document` 46 (3 sample + 4 valid + 27 diagnostics + 12 raw-html); `render-plan` 43 (2 sample + 23
control-flow + 18 elements); `profiles` 36 (2 sample + 8 valid + 26 rejections); `router` 90 (3 sample
+ 13 matching + 16 guards-redirects + 58 validation); `styles` 65 (2 sample + 14 catalog + 49
diagnostics); `components` 143 (4 sample + 111 manifests + 19 registry + 9 composite-contract);
`logic` 37; `actions` 18; `ssr` 21; `data-sources` 11; `codec` 7. The `expressions` fixture directory
contains exactly the 13 fixtures registered in `manifest.json`.

The contract defines thirteen suites (`expressions`, `logic`, `document`, `render-plan`, `profiles`,
`actions`, `ssr`, `text-expressions`, `router`, `styles`, `data-sources`, `components`, `codec`);
the v1 manifest registers all thirteen with published fixtures. Every sample wrapper and its
embedded documents/routers/manifests are schema-valid against their respective v1 schemas.

## Reference runner (WP-UJ-02 + WP-UJ-02b + WP-UJ-02c + WP-UJ-02d + WP-UJ-03 + WP-UJ-04 + WP-UJ-06)

`npm run conformance` runs `scripts/run-conformance.mjs`, which loads this manifest and its
fixtures, validates wrappers with Ajv, injects the three codec packages
(`@bitcode/ui-json-codec-jsonc`, `@bitcode/ui-json-codec-yaml`, `@bitcode/ui-json-codec-xml`),
and executes all thirteen suites (`expressions`, `text-expressions`, `logic`, `document`,
`render-plan`, `profiles`, `actions`, `ssr`, `router`, `styles`, `data-sources`, `components`,
`codec`) through the TypeScript reference core (`src/`) plus the injected codecs, with the fixed
clock `2026-01-01T00:00:00.000Z` and locale `en`. It exits non-zero on any fatal or failing case
and supports `--suite <name>` and `--manifest <path>`. Current output: `PASS  codec: 7/7 cases, 0
failed` and `total: 864 passed, 0 failed, 0 skipped (2026-01-01T00:00:00.000Z, locale en)`. The
core runner never imports codec packages: without `options.codecs`, the 12 built-in suites (857
cases) execute and the 7 `codec` cases are reported explicitly as skipped.

## Go conforming core runner (WP-UJ-05)

From `../go`, `go run ./cmd/ui-json-conformance -manifest ../conformance/manifest.json` runs the Go conforming core (`github.com/bitcode-framework/ui-json/go`) against this manifest and its fixtures, validating the manifest and every fixture wrapper against `schema/v1/conformance.schema.json`. It executes the nine implemented suites (`expressions` 214, `text-expressions` 133, `logic` 37, `document` 46, `render-plan` 43, `profiles` 36, `router` 90, `styles` 65, `components` 143) and reports `actions` (18), `data-sources` (11), `ssr` (21) and `codec` (7) as explicit `SKIP` lines (never passed). Current output: 807 passed, 0 failed, 57 skipped (9 PASS suites, 4 explicit SKIP suites) with the same defaults (`2026-01-01T00:00:00.000Z`, locale `en`) and line format as the reference runner. Flags: `-manifest <path>` (default `../conformance/manifest.json`) and repeatable `-suite <name>`; exit code is 0 only when there are no fatal errors and zero failed cases. See [`../go/README.md`](../go/README.md).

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
