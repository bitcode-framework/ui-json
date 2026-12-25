# ui-json conformance v1

Language-neutral contract for conformance manifests, fixtures, expected outcomes and runners
(TypeScript reference, Dart/Flutter, Go SSR subset). Fixtures are JSON; a runner in any language
reads the same bytes and must produce the same outcome (ADR-025 D3). Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) and Amendment 1/2.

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
  `actions`, `ssr`, `text-expressions`) with fixture paths relative to the manifest directory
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
| `suite` | required when `specVersion` present | one of the 8 suite names |
| `category` | no | expressions-only: `comparison`, `path`, `null`, `aggregation`, `string-list`, `date`, `function`, `error`, `permission` |
| `cases` | yes | non-empty array; case `id`s unique within a fixture (`^[A-Za-z0-9][A-Za-z0-9_-]*$`) |

Case fields `description` and `notes` are optional strings everywhere. Unknown fields are
rejected. `expect` is a strict closed object per `kind` (§4).

## 3. Suites and case forms

| Suite | Status (TS reference) | Case form |
|---|---|---|
| `expressions` | **implemented** (214 cases) | `expressionCase` |
| `logic` | reserved/skipped | `logicCase` |
| `document` | reserved/skipped | `documentCase` |
| `render-plan` | reserved/skipped | `renderPlanCase` |
| `profiles` | reserved/skipped | `profileCase` |
| `actions` | reserved/skipped | (reserved; no schema case form in v1) |
| `ssr` | reserved/skipped | `ssrCase` |
| `text-expressions` | reserved/skipped (parser WP-UJ-02c) | `textExpressionCase` |

### 3.1 `expressionCase`

`{ id, description?, notes?, expr, scope, permissions?, expect }`. `expr` is a canonical
expression node (non-empty object). `scope` is a scope object (`values`, `meta`, `data`,
`services`, `args`, `permissions`). `permissions` at case level or inside `scope` is a permission
snapshot (`allowedValueFields`, `allowedDataKeys`, `allowedServices` string arrays, boolean
`facts`, boolean `superuser`); case-level `permissions` wins when both are present. `expect` is
`value | error | denied`. Legacy `expr` validation and the `__IGNORE__` sentinel rule (legacy-only,
`dates.json`) are unchanged.

### 3.2 `logicCase`

`{ id, target, modules, export, args?, scope?, expect }`. `target` is a fixture path; `modules` a
non-empty map path → object; `export` a safe identifier (forbidden names such as `eval`,
`Function`, `constructor`, `__proto__`, `prototype`, `window`, `document`, `fetch`, `process`,
`globalThis`, `require`, `setTimeout`, `setInterval`, `setImmediate`, `reflect` rejected); `args`
an array of JSON values; `scope` a scope object; `expect` is `value | error | denied`.

### 3.3 `documentCase`

`{ id, document, manifest?, expect }`. `document` non-empty object. `expect` is
`valid | diagnostic`.

### 3.4 `renderPlanCase`

`{ id, document, profile, scope, expect }`. `document` non-empty object; `profile` one of
`web`, `web-ssr`, `flutter`, `react-native`; `scope` scope object. `expect` is
`plan | diagnostic`. For `kind: "plan"`, `expect.plan` is the expected RenderPlan JSON value
(`spec/render-plan-v1.md`).

### 3.5 `profileCase`

`{ id, manifest, document, expect }`. `manifest` is a capability manifest object
(`spec/profiles-v1.md`); `document` non-empty object. `expect` is `valid | diagnostic`.

### 3.6 `ssrCase`

`{ id, document, manifest, scope, expect }`. `manifest` is a capability manifest object with
`profile: "web-ssr"`; `expect` is `ssr | diagnostic`. For `kind: "ssr"`, `expect.html` is the
expected HTML skeleton and optional `expect.plan` is the client plan for parity
(`spec/profiles-v1.md` §3.3).

### 3.7 `textExpressionCase`

`{ id, text, expect }`. `text` is a non-empty string up to 4096 characters. `expect` is
`canonical | error` (canonical AST or error code `EXPR_TEXT_*`). The parser lands in WP-UJ-02c; the
reference runner reports the suite as explicit `SKIP` until then.

## 4. Expect kinds

| `kind` | Fields | Meaning |
|---|---|---|
| `value` | `value` (JSON) | expression/logic evaluation value |
| `error` | `code`, optional `pathPattern` (regex validated at load) | expected error code (and optional path match on `path` or `nodePath`) |
| `denied` | `reason`: `unauthorized-field \| unauthorized-service` | expected permission denial |
| `valid` | — | document/profile is valid under the schema + semantics |
| `diagnostic` | `code`, optional `pathPattern` | expected diagnostic code (validation failure) |
| `plan` | `plan` (JSON value) | expected resolved RenderPlan |
| `canonical` | `ast` (canonical expression node) | expected canonical AST from expression text |
| `ssr` | `html` (non-empty string), optional `plan` (JSON value) | expected SSR output (+ client plan parity) |

Suite → allowed expect kinds:

| Suite | Allowed `expect.kind` |
|---|---|
| `expressions`, `logic` | `value`, `error`, `denied` |
| `document`, `profiles` | `valid`, `diagnostic` |
| `render-plan` | `plan`, `diagnostic` |
| `ssr` | `ssr`, `diagnostic` |
| `text-expressions` | `canonical`, `error` |
| `actions` (reserved) | none restricted (must match a case form if used) |

`pathPattern` is a JavaScript-compatible regular expression string; an invalid regex is a fatal
fixture error. `code` must match `^[A-Z][A-Z0-9_]+$`.

## 5. Runner contract

- A runner loads the manifest and every listed fixture, validates wrappers, and dispatches each
  suite through the same case semantics. The TypeScript reference runner
  (`src/conformance/`) implements `expressions` only; all other suites are reported with
  status `skipped` and per-case skipped entries (never passed, never silently ignored).
- Fixed defaults: clock `2026-01-01T00:00:00.000Z`, locale `en`. The clock option must be a full
  ISO-8601 instant (`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})$`)
  with valid calendar/clock components and offset in range.
- `--suite <name>` filters suites; unknown or non-manifest suites are fatal.
- A fatal wrapper error exits non-zero before executing cases.
- `expressions` output must remain `PASS expressions: 214/214 cases, 0 failed`. New suites (`ssr`,
  `text-expressions`, `render-plan`, `profiles`, `logic`, `document`, `actions`) must print
  explicit `SKIP` lines until implemented, never be omitted or counted as passed.
- `conformance/expressions/*.json` is frozen: 13 files, 214 cases; 9 legacy files are byte-identical
  to their original sha256 (pinned by `test/fixtures-legacy.test.mjs`; 4 v1 files pinned by the same
  suite). No WP may modify these fixtures.
- Suite runners are language-neutral: Go and Dart runners implement the same fixture bytes and
  expect kinds; Go targets the SSR subset, Dart/Flutter targets RenderPlan parity.

## 6. Fixtures shipped in v1

| Path | Suite | Cases |
|---|---|---|
| `expressions/aggregation.json`, `comparisons.json`, `dates.json`, `errors.json`, `functions.json`, `null-propagation.json`, `paths.json`, `permission-denial.json`, `strings-lists.json` | `expressions` | 122 legacy (frozen, byte-identical) |
| `expressions/sample.json` | `expressions` | 3 |
| `expressions/core-edge.json` | `expressions` | 45 |
| `expressions/core-lambda.json` | `expressions` | 31 |
| `expressions/core-format.json` | `expressions` | 13 |
| `profiles/sample.json` | `profiles` | capability cases (new wrapper shape) |
| `render-plan/sample.json` | `render-plan` | plan fixture (schema-valid, SKIP) |
| `ssr/sample.json` | `ssr` | SSR fixture (schema-valid, SKIP) |
| `text-expressions/sample.json` | `text-expressions` | text grammar fixture (schema-valid, SKIP) |

## 7. Versioning

- Wrapper schema is `v1`; additive fields require an ADR amendment and schema update. Existing
  frozen expression fixtures and their sha256 are never regenerated.
- New suites are additive: adding a suite to the manifest does not change `expressions` output,
  and runners explicitly SKIP suites they do not implement.
