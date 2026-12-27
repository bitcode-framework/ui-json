# ui-json conformance v1

Language-neutral contract for conformance manifests, fixtures, expected outcomes and runners
(TypeScript reference, Dart/Flutter, Go SSR subset). Fixtures are JSON; a runner in any language
reads the same bytes and must produce the same outcome (ADR-025 D3). Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) and Amendments 1/2/3.

Machine-readable wrapper schema:
[`../schema/v1/conformance.schema.json`](../schema/v1/conformance.schema.json).
Canonical files: [`../conformance/`](../conformance/README.md).

## 1. Wrapper and markers

- A **manifest** (`conformance/manifest.json` or any equivalent file) and a **fixture file** are
  **wrappers**. `specVersion: "v1"` is REQUIRED at the manifest root and ALLOWED at a fixture
  root. Legacy fixture files omit `specVersion` (implicitly `v1`); when a fixture declares
  `specVersion`, it MUST also declare `suite` (enforced by `conformance.schema.json`).
- `specVersion` is the **only** version marker in conformance wrappers, and wrappers MUST NOT
  appear as definition documents. ui-json documents, logic modules, manifests, RouterDocuments,
  profiles and RenderPlans carry no `$schema`, `schema_version`, `specVersion` or `profile`
  marker (`RenderPlan.profile` is an artifact field, not a document marker).
- A manifest lists suites (`expressions`, `logic`, `document`, `render-plan`, `profiles`,
  `actions`, `ssr`, `text-expressions`, `router`, `styles`, `data-sources`, `components`,
  `codec`) with fixture paths relative to the manifest directory
  (`^[a-z0-9][a-z0-9/_.-]*\.json$`, unique). Suite names are unique per manifest.
- A fixture's `suite` (when present) MUST match the manifest suite it is listed under. A fixture
  without `suite` is implicitly `expressions` and only valid under the `expressions` suite
  (legacy files).

## 2. Fixture wrapper shape

```json
{
  "specVersion": "v1",
  "name": "render-plan-sample",
  "description": "optional",
  "suite": "render-plan",
  "category": "optional expressions-only category",
  "cases": [ /* non-empty */ ]
}
```

| Field | Required | Rule |
|---|---|---|
| `specVersion` | conditional | `"v1"` when present; legacy expression fixtures omit it |
| `name` | yes | `^[a-z][a-zA-Z0-9_-]*$` |
| `description` | no | string |
| `suite` | required when `specVersion` present | one of the 13 suite names |
| `category` | no | expressions-only: `comparison`, `path`, `null`, `aggregation`, `string-list`, `date`, `function`, `error`, `permission` |
| `cases` | yes | non-empty array; case `id`s unique within a fixture (`^[A-Za-z0-9][A-Za-z0-9_-]*$`) |

Case fields `description` and `notes` are optional strings everywhere. Unknown fields are
rejected. `expect` is a strict closed object per `kind` (§4).

## 3. Suites and case forms

| Suite | Status (TS reference) | Case form |
|---|---|---|
| `expressions` | **implemented** (214 cases) | `expressionCase` |
| `logic` | **implemented** (37 cases, WP-UJ-04) | `logicCase` |
| `document` | **implemented** (46 cases, WP-UJ-03) | `documentCase` |
| `render-plan` | **implemented** (43 cases, WP-UJ-03) | `renderPlanCase` |
| `profiles` | **implemented** (36 cases, WP-UJ-03) | `profileCase` |
| `actions` | **implemented** (18 cases, WP-UJ-04) | `actionCase` |
| `ssr` | **implemented** (21 cases, WP-UJ-04) | `ssrCase` |
| `text-expressions` | **implemented** (133 cases, WP-UJ-02c) | `textExpressionCase` |
| `router` | **implemented** (90 cases, WP-UJ-03) | `routerCase` |
| `styles` | **implemented** (65 cases, WP-UJ-03) | `styleCase` |
| `data-sources` | **implemented** (11 cases, WP-UJ-04) | `dataSourceCase` |
| `components` | **implemented** (143 cases, WP-UJ-03) | `componentCase` |
| `codec` | **implemented via injected codecs** (7 cases, WP-UJ-06) | `codecCase` |

### 3.1 `expressionCase`

`{ id, description?, notes?, expr, scope, permissions?, expect }`. `expr` is a canonical
expression node (non-empty object). `scope` is a scope object (`values`, `meta`, `data`,
`services`, `args`, `permissions`). `permissions` at case level or inside `scope` is a permission
snapshot (`allowedValueFields`, `allowedDataKeys`, `allowedServices` string arrays, boolean
`facts`, boolean `superuser`); case-level `permissions` wins when both are present. `expect` is
`value | error | denied`. Legacy `expr` validation and the `__IGNORE__` sentinel rule (legacy-only,
`dates.json`) are unchanged. The 13 expression fixtures (214 cases) are frozen byte-identically.

### 3.2 `logicCase`

`{ id, target, modules, export, args?, scope?, expect }`. `target` is a fixture path; `modules` a
non-empty map path → object; `export` a safe identifier (forbidden names such as `eval`,
`Function`, `constructor`, `__proto__`, `prototype`, `window`, `document`, `fetch`, `process`,
`globalThis`, `require`, `setTimeout`, `setInterval`, `setImmediate`, `reflect` rejected); `args`
an array of JSON values; `scope` a scope object; `expect` is `value | error | denied`. Covers
bounded `for`/`forEach`, `switch`/`match`, loop limits and new `LOGIC_*` codes.

### 3.3 `documentCase`

`{ id, document, manifests?, profile?, expect }`. `document` non-empty object; `manifests?` map
type → manifest object; `profile?` profile capability manifest or profile id; `expect` is
`valid | diagnostic`. Covers `className`, scoped slots/args, `$for where`, validation rules,
composite inputs/form, raw-html sanitization, node `version` pin and manifest checks.

### 3.4 `renderPlanCase`

`{ id, document, profile, scope, expect }`. `document` non-empty object; `profile` one of the six
v1 profiles (`web`, `web-ssr`, `flutter`, `react-native`, `email`, `print`); `scope` scope object.
`expect` is `plan | diagnostic`. For `kind: "plan"`, `expect.plan` is the expected RenderPlan JSON
value (`spec/render-plan-v1.md`); `expect.diagnostics?` is an optional list of expected diagnostic
codes for non-fatal warnings.

### 3.5 `profileCase`

`{ id, manifest, document?, router?, expect }`. `manifest` is a capability manifest object
(`spec/profiles-v1.md`); `document` or `router` (exactly one) is a non-empty object. `expect` is
`valid | diagnostic`. Covers per-profile capability checks, email/print subset rejections and
profile manifest invariants (e.g. `email` actions empty, `web-ssr` `rawHtml: false`).

### 3.6 `actionCase`

`{ id, document, profile?, scope, trigger?, action?, expect }`. `document` non-empty object;
`profile?` capability manifest/profile id (default web); `scope` scope object; `trigger` names a
node event trigger to dispatch or `action` provides a standalone action descriptor; `expect` is
`actions | diagnostic`. `actions` expect `{ events: [ActionResult | { ok, data?, errors?,
errorList?, pending? }] }` records the deterministic `ActionResult`/pending trace for the
dispatch including failed-list stop, timeout/cancel semantics and hook ordering.

### 3.7 `ssrCase`

`{ id, document, manifest, scope, expect }`. `manifest` is a capability manifest object with
`profile: "web-ssr"`; `expect` is `ssr | diagnostic`. For `kind: "ssr"`, `expect.html` is the
expected HTML skeleton/string, optional `expect.plan` is the client plan for parity
(`spec/profiles-v1.md` §3.3), optional `expect.head` is the expected head descriptor emission,
optional `expect.status` is the mapped HTTP status integer (200..599 for routed documents) and
optional `expect.snapshot` is the expected hydration snapshot subset. Safe SSR error rendering
expects `html` with accessible fallback and `diagnostics` including `SSR_RENDER_ERROR`.

### 3.8 `textExpressionCase`

`{ id, text, expect }`. `text` is a non-empty string; the fixture wrapper schema bounds `text` at
`maxLength: 4096`, while the normative parser length limit is 4096 UTF-16 code units (see
[expression-text-v1.md](expression-text-v1.md) §2, including astral boundary fixtures). `expect` is
`canonical | error` (canonical AST or error code `EXPR_TEXT_*`). Covers nested lambdas (depth 2),
sugar, grammar/call-form/path canonicalization, all 27 operator call forms, errors and resource
limits (text length, AST depth, parser nesting, `-0`); the reference runner executes the suite
(canonical AST deep equality or exact error-code compare) and passes 133/133 cases across 7 fixtures.

### 3.9 `routerCase`

`{ id, router, profile?, manifest?, scope?, location, expect }`. `router` is a `RouterDocument`
object (`spec/router-v1.md`); `profile?` is a capability manifest or profile id (default `web`);
`manifest?` is the component manifest map/object used for document compilation; `scope?` is the
navigation scope; `location` is `{ path: string, query?: object }`. `expect` is
`route | ssr | diagnostic`. For `kind: "route"`, fields: `name` (string or `null` for not-found),
`path` (string), `params` (object), `query` (object), `meta?` (object), `matched` (array of route
names root→leaf), `outlet?` (resolved outlet route name/layout slot map), `head?` (resolved head
descriptor), `status?` (integer HTTP mapping 200..599), `redirect?` (resolved redirect target
`{ name?, path, replace? }`), `guards?` (array of guard outcomes `"allow"|"deny"|"error"|"timeout"|"cancel"`),
`keepAlive?` (array of route names whose instances remain mounted), `transition?` (resolved
transition object/token or `null`). Covers nested routes/index/relative paths, `$outlet`/named
layout slots, async guards and precedence, redirects, keep-alive, transitions, requirements
preload policy and per-route error boundaries.

### 3.10 `styleCase`

`{ id, document, profile?, scope?, expect }`. `document` non-empty object; `profile?` capability
manifest or profile id (default `web`); `scope?` scope object. `expect` is `style | diagnostic`.
For `kind: "style"`, `expect.style` is the expected canonical style layers object for the node
matched by `expect.path?` (values-relative node path; default root) per `spec/style-v1.md` §8
(`{ base?, states?, containerBreakpoints?, breakpoints?, container?, transition?, animation? }`).
Covers `className` utility resolution, transitions/animations, container queries and profile
style rejection.

### 3.11 `dataSourceCase`

`{ id, document, manifest?, scope, steps, expect }`. `document` non-empty object; `manifest?`
capability manifest/profile id; `scope` scope object; `steps` is a non-empty array of closed step
objects: `{ "type": "mount" }`, `{ "type": "resolve", "key": string, "payload": <JSON> }`,
`{ "type": "reject", "key": string, "error": <JSON error> }`, `{ "type": "refresh", "key":
string }`, `{ "type": "setScope", "scope": object }`, `{ "type": "unmount" }`. `expect` is
`trace | diagnostic`. For `kind: "trace"`, `expect.trace` is an array of `{ key, status:
"idle"|"loading"|"success"|"error", requestId?: integer|null, data?: <JSON>, stale?: boolean,
events?: string[] }` in deterministic settlement order (hooks/effects listed as `events` labels
such as `"onStart"`, `"onSuccess"`, `"onError"`, `"onSettled"`). Covers race/stale discard,
dedup, rapid params change, `when` toggle, refresh-while-loading, kind validation, error/retry and
SSR preload parity expectations.

### 3.12 `componentCase`

`{ id, manifest, document?, registry?, expect }`. `manifest` required manifest object (or
registry map when `registry` supplies additional versions); `document?` optional composite
document for manifest drift/generate checks; `registry?` map component type → map version →
manifest object for version resolution fixtures. `expect` is `valid | diagnostic | resolved`. For
`kind: "resolved"`, `expect.resolved` is `{ type, version }` (highest satisfying version) and
optional `expect.diagnostics` lists non-fatal codes. Covers scoped slots/`accept`/args, manifest
`i18n` keys, `dataSources` kinds, node `version` pin/semver resolution/upgrade diagnostics,
manifest `generate`/`check` drift and semver bump guard.

### 3.13 `codecCase`

`{ id, syntax, input?, value?, expect }`. `syntax` is `"jsonc" | "yaml" | "xml"`; exactly one of
`input` (authoring text decode) or `value` (JSON value encode) is present. `expect` is `decoded |
encoded | diagnostic`. For `decoded`, `expect.value` is the decoded JSON value; for `encoded`,
`expect.text` is the exact canonical encoded text (`spec/codec-v1.md`); `diagnostic` carries
`code`/`pathPattern` (e.g. `CODEC_YAML_UNSUPPORTED_TAG`, `CODEC_XML_XXE`,
`CODEC_JSONC_TRAILING_COMMA`). Covers JSONC comments, YAML tags/restrictions and typed UI-XML v1
grammar/round-trip/error mapping.

## 4. Expect kinds

| `kind` | Fields | Meaning |
|---|---|---|
| `value` | `value` (JSON) | expression/logic evaluation value |
| `error` | `code`, optional `pathPattern` (regex validated at load) | expected error code (and optional path match on `path` or `nodePath`) |
| `denied` | `reason`: `unauthorized-field \| unauthorized-service` | expected permission denial |
| `valid` | — | document/profile/manifest is valid under the schema + semantics |
| `diagnostic` | `code`, optional `pathPattern` | expected diagnostic code (validation failure) |
| `plan` | `plan` (JSON value), optional `diagnostics` (code array) | expected resolved RenderPlan |
| `canonical` | `ast` (canonical expression node) | expected canonical AST from expression text |
| `ssr` | `html` (non-empty string), optional `plan` (JSON value), optional `head` (JSON), optional `status` (integer 200..599), optional `snapshot` (JSON), optional `diagnostics` (code array) | expected SSR output (+ client plan parity, head, status, snapshot) |
| `actions` | `events` (non-empty array of `ActionResult`/pending trace objects) | expected action dispatch trace |
| `route` | `name` (string\|null), `path`, `params`, `query`, optional `meta`, `matched` (string array), `outlet`, `head`, `status`, `redirect`, `guards`, `keepAlive`, `transition` | expected router resolution |
| `style` | `style` (canonical style layers), optional `path` (string, default root node path) | expected resolved canonical style |
| `trace` | `trace` (non-empty array of dataSource state entries) | expected DataSource lifecycle/race trace |
| `resolved` | `resolved` (`{ type, version }`), optional `diagnostics` (code array) | expected component version resolution |
| `decoded` | `value` (JSON) | expected decoded JSON value from codec input |
| `encoded` | `text` (string) | expected canonical encoded codec text |

Suite → allowed expect kinds:

| Suite | Allowed `expect.kind` |
|---|---|
| `expressions`, `logic` | `value`, `error`, `denied` |
| `document` | `valid`, `diagnostic` |
| `profiles` | `valid`, `diagnostic` |
| `render-plan` | `plan`, `diagnostic` |
| `actions` | `actions`, `diagnostic` |
| `ssr` | `ssr`, `diagnostic` |
| `text-expressions` | `canonical`, `error` |
| `router` | `route`, `ssr`, `diagnostic` |
| `styles` | `style`, `diagnostic` |
| `data-sources` | `trace`, `diagnostic` |
| `components` | `valid`, `diagnostic`, `resolved` |
| `codec` | `decoded`, `encoded`, `diagnostic` |

`pathPattern` is a JavaScript-compatible regular expression string; an invalid regex is a fatal
fixture error. `code` must match `^[A-Z][A-Z0-9_]+$`.

## 5. Runner contract

- A runner loads the manifest and every listed fixture, validates wrappers, and dispatches each
  suite through the same case semantics. The TypeScript reference runner (`src/conformance/`)
  implements `expressions`, `text-expressions`, `document`, `render-plan`, `profiles`, `router`,
  `styles` and `components` (WP-UJ-03) plus `logic`, `actions`, `ssr` and `data-sources`
  (WP-UJ-04); the core runner has no codec imports and reports `codec` with status `skipped` and
  per-case skipped entries when no codecs are injected (never passed, never silently ignored, never
  fake-passed). Codecs are injected through `runConformance` options as `{ decode(syntax, text),
  encode(syntax, value) }`; when injected, `codec` is included as an implemented suite.
  `implementedSuites` containing `codec` without injected codecs is fatal.
- The Go conforming core runner (`go/cmd/ui-json-conformance`, module
  `github.com/bitcode-framework/ui-json/go`) loads the same manifest and fixture bytes, validates
  the manifest and every fixture wrapper against `schema/v1/conformance.schema.json`, injects the
  same fixed clock `2026-01-01T00:00:00.000Z` and locale `en`, and implements 9 suites:
  `expressions` (214), `text-expressions` (133), `logic` (37), `document` (46), `render-plan` (43),
  `profiles` (36), `router` (90), `styles` (65) and `components` (143). It reports `actions` (18),
  `data-sources` (11), `ssr` (21) and `codec` (7) with explicit `SKIP` lines (never passed, never
  omitted). Its output format, defaults and exit codes match the TypeScript runner (`-manifest`,
  repeatable `-suite`; exit 0 only when there are no fatal errors and zero failed cases). See
  `go/README.md`.
- Fixed defaults: clock `2026-01-01T00:00:00.000Z`, locale `en`. The clock option must be a full
  ISO-8601 instant (`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})$`)
  with valid calendar/clock components and offset in range.
- `--suite <name>` filters suites; unknown or non-manifest suites are fatal.
- A fatal wrapper error exits non-zero before executing cases.
- `expressions` output must remain `PASS expressions: 214/214 cases, 0 failed`; `text-expressions`
  output must be `PASS text-expressions: 133/133 cases, 0 failed`. The WP-UJ-03 implemented suites
  must print `PASS document: 46/46 cases, 0 failed`, `PASS render-plan: 43/43 cases, 0 failed`,
  `PASS profiles: 36/36 cases, 0 failed`, `PASS router: 90/90 cases, 0 failed`,
  `PASS styles: 65/65 cases, 0 failed` and `PASS components: 143/143 cases, 0 failed`. The WP-UJ-04
  implemented suites must print `PASS logic: 37/37 cases, 0 failed`, `PASS actions: 18/18 cases, 0 failed`,
  `PASS ssr: 21/21 cases, 0 failed` and `PASS data-sources: 11/11 cases, 0 failed`. The `codec`
  suite must print `PASS  codec: 7/7 cases, 0 failed` when codecs are injected; without injected
  codecs it must print an explicit `SKIP` line, never be omitted or counted as passed. With injected
  codecs the total line is `total: 864 passed, 0 failed, 0 skipped
  (2026-01-01T00:00:00.000Z, locale en)`.
- `conformance/expressions/*.json` is frozen: 13 files, 214 cases; 9 legacy files are byte-identical
  to their original sha256 (pinned by `test/fixtures-legacy.test.mjs`; 4 v1 files pinned by the same
  suite). No WP may modify these fixtures.
- Suite runners are language-neutral: Go and Dart runners implement the same fixture bytes and
  expect kinds; the Go conforming core implements the 9 suites listed above (SSR-relevant Layer P/H,
  validation and RenderPlan subset) and explicitly SKIPs the 4 remaining suites (client runtime
  suites owned by the TS reference, SSR HTML renderer owned by WP-ENG-17, codec owned by WP-UJ-06).
  Dart/Flutter targets RenderPlan parity.

## 6. Fixtures shipped in v1

| Path | Suite | Cases |
|---|---|---|
| `expressions/aggregation.json`, `comparisons.json`, `dates.json`, `errors.json`, `functions.json`, `null-propagation.json`, `paths.json`, `permission-denial.json`, `strings-lists.json` | `expressions` | 122 legacy (frozen, byte-identical) |
| `expressions/sample.json` | `expressions` | 3 |
| `expressions/core-edge.json` | `expressions` | 45 |
| `expressions/core-lambda.json` | `expressions` | 31 |
| `expressions/core-format.json` | `expressions` | 13 |
| `logic/sample.json` | `logic` | 37 (executed) |
| `document/sample.json` | `document` | 3 (executed) |
| `document/valid.json` | `document` | 4 (executed) |
| `document/diagnostics.json` | `document` | 27 (executed) |
| `document/raw-html.json` | `document` | 12 (executed) |
| `render-plan/sample.json` | `render-plan` | 2 (executed) |
| `render-plan/control-flow.json` | `render-plan` | 23 (executed) |
| `render-plan/elements.json` | `render-plan` | 18 (executed) |
| `profiles/sample.json` | `profiles` | 2 (executed) |
| `profiles/valid.json` | `profiles` | 8 (executed) |
| `profiles/rejections.json` | `profiles` | 26 (executed) |
| `actions/sample.json` | `actions` | 18 (executed) |
| `ssr/sample.json` | `ssr` | 21 (executed) |
| `text-expressions/sample.json` | `text-expressions` | 3 (executed) |
| `text-expressions/grammar.json` | `text-expressions` | 30 (executed) |
| `text-expressions/sugar.json` | `text-expressions` | 11 (executed) |
| `text-expressions/lambdas.json` | `text-expressions` | 15 (executed) |
| `text-expressions/errors.json` | `text-expressions` | 39 (executed) |
| `text-expressions/operators.json` | `text-expressions` | 27 (executed) |
| `text-expressions/limits.json` | `text-expressions` | 8 (executed) |
| `router/sample.json` | `router` | 3 (executed) |
| `router/matching.json` | `router` | 13 (executed) |
| `router/guards-redirects.json` | `router` | 16 (executed) |
| `router/validation.json` | `router` | 58 (executed) |
| `styles/sample.json` | `styles` | 2 (executed) |
| `styles/catalog.json` | `styles` | 14 (executed) |
| `styles/diagnostics.json` | `styles` | 49 (executed) |
| `data-sources/sample.json` | `data-sources` | 11 (executed) |
| `components/sample.json` | `components` | 4 (executed) |
| `components/manifests.json` | `components` | 111 (executed) |
| `components/registry.json` | `components` | 19 (executed) |
| `components/composite-contract.json` | `components` | 9 (executed) |
| `codec/sample.json` | `codec` | 7 (executed via injected codecs) |

Totals: 13 suites / 864 cases (864 executed and passing with injected codecs;
857 executed and passing plus 7 skipped in 1 suite without injected codecs).

## 7. Versioning

- Wrapper schema is `v1`; additive fields require an ADR amendment and schema update. Existing
  frozen expression fixtures and their sha256 are never regenerated.
- New suites are additive: adding a suite to the manifest does not change `expressions` output,
  and runners explicitly SKIP suites they do not implement.
- No suite is `v1.x`-deferred: every v1 capability has a suite/case form in this edition; lack of
  a runtime implementation is reported as explicit `SKIP`, never as missing contract.
