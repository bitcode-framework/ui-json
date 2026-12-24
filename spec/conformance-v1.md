# ui-json conformance v1

Language-neutral contract for conformance manifests, fixtures, expected outcomes and runners
(TypeScript reference, Dart/Flutter, Go SSR subset). Fixtures are JSON; a runner in any language
reads the same bytes and must produce the same outcome (ADR-025 D3).

Machine-readable wrapper schema:
[`../schema/v1/conformance.schema.json`](../schema/v1/conformance.schema.json).
Canonical files: [`../conformance/`](../conformance/README.md).

## 1. Wrapper and markers

- A **manifest** (`conformance/manifest.json` or any equivalent file) and a **fixture file** are
  **wrappers**. `specVersion: "v1"` is REQUIRED at the manifest root and ALLOWED at the fixture
  root (legacy fixture files omit it and are treated as v1).
- `specVersion` is the **only** version marker in conformance wrappers, and wrappers MUST NOT
  appear as definition documents. ui-json documents/logic/RenderPlan/profile manifests carry no
  `$schema`/`schema_version`/`specVersion` ([spec/README.md](README.md)).
- Unknown fields on a wrapper or case are rejected by the schema (strict).

## 2. Manifest format

```json
{
  "specVersion": "v1",
  "name": "uiJsonV1",
  "description": "optional",
  "suites": [
    { "suite": "expressions", "fixtures": ["expressions/sample.json"] },
    { "suite": "profiles", "fixtures": ["profiles/sample.json"] }
  ]
}
```

| Field | Required | Rule |
|---|---|---|
| `specVersion` | yes | `"v1"`. |
| `name` | yes | Identifier `^[a-zA-Z_][a-zA-Z0-9_]*$`. |
| `description` | no | string. |
| `suites` | yes | Non-empty array of `{ suite, fixtures }`; `suite` is one of `expressions`, `logic`, `document`, `render-plan`, `profiles`, `actions`; a suite appears at most once (duplicates are a fixture error reported by the runner); `fixtures` is a non-empty array of `.json` paths relative to the manifest directory matching `^[a-z0-9][a-z0-9/_.-]*\.json$`. |

Every listed fixture MUST exist, MUST validate against `conformance.schema.json`, and when the
fixture declares `suite` it MUST equal the manifest suite.

## 3. Fixture format

Common fields:

| Field | Required | Rule |
|---|---|---|
| `specVersion` | no (legacy) / yes (canonical) | `"v1"` when present. |
| `name` | yes | `^[a-z][a-zA-Z0-9_-]*$`. |
| `description` | no | string. |
| `suite` | no | One of the suite names; REQUIRED in canonical v1 fixtures, omitted in legacy expression files (implicitly `expressions`). |
| `category` | no | Legacy expression category (`comparison`, `path`, `null`, `aggregation`, `string-list`, `date`, `function`, `error`, `permission`). |
| `cases` | yes | Non-empty array of cases. |

A fixture MAY mix only cases of one suite; a runner validates each case against the suite's case
form below and MUST reject unknown case shapes rather than skipping them.

### 3.1 Case forms

All cases have `id` (`^[a-z0-9][a-z0-9-]*$`, unique within the fixture), optional `description`
and `notes`, and `expect`.

| Case form | Required fields | Purpose |
|---|---|---|
| **expression** | `id`, `expr` (object), `scope` (scope object), `expect` | Evaluate a candidate expression AST against a scope. Optional `permissions` (case-level snapshot for permission cases). |
| **logic** | `id`, `target` (logic path), `modules` (map path -> logic module object), `export`, `expect` | Load the logic module from `modules[target]` (other entries form the virtual module filesystem for `uses`), resolve the export, evaluate/call it, compare `expect`. Optional `args` (array) and `scope`. |
| **document** | `id`, `document` (ui-json document object), `expect` | Validate/compile the document: `expect.kind` `valid` or `diagnostic` (`code`, optional `pathPattern`). |
| **render-plan** | `id`, `document`, `profile`, `expect` | Compile the document for the profile with the given optional `scope`; `expect.kind` `plan` (canonical RenderPlan JSON, compared deeply) or `diagnostic`. |
| **profile** | `id`, `manifest` (profile capability manifest), `document`, `expect` | Run capability validation for the manifest + document; `expect.kind` `valid` or `diagnostic`. |

Scope object shape (expression/logic/render-plan cases):

```json
{
  "values": {}, "meta": {}, "data": {}, "services": {}, "args": {},
  "permissions": { "allowedValueFields": [], "allowedDataKeys": [], "allowedServices": [], "facts": {} }
}
```

All keys are optional; `permissions` carries the JSON form of the permission snapshot (arrays,
facts object) and is passed through as-is. Legacy fixtures place the same snapshot either in
`scope.permissions` or at case level `permissions` (case-level wins for permission cases).

### 3.2 Expected outcomes (`expect`)

| `kind` | Required | Meaning |
|---|---|---|
| `value` | `value` | Evaluation succeeds and deep-equals `value`. |
| `error` | `code` | Evaluation/validation fails with that code; optional `pathPattern` is a regex matched against the error's `nodePath` or `path`. |
| `denied` | `reason` (`unauthorized-field` or `unauthorized-service`) | The scope builder rejects the read before evaluation. |
| `valid` | — | Document/manifest/case is valid (no `error` diagnostics). |
| `diagnostic` | `code` | Validation/compilation reports that diagnostic code; optional `pathPattern`. |
| `plan` | `plan` | Compiled RenderPlan deep-equals `plan` (canonical JSON). |

Runners MUST compare expected `value`/`plan` structurally (deep equality with exact number
types: integers stay integers; no loose coercion) and MUST fail the case when the actual outcome
has a different `kind`, a different `code`/`reason`, or an unexpected error.

### 3.3 Candidate ASTs are opaque

Expression cases carry the candidate `expr` as an object and MUST NOT be pre-validated against
`$defs.expression`: cases intentionally include invalid ASTs (unknown kinds, malformed paths,
reserved names) to test rejection codes. The conformance schema therefore types `expr` as a
non-empty object. Logic/document/plan documents in cases are likewise raw JSON; the runner's own
validator is what is under test.

## 4. Suites

| Suite | Case form | Notes |
|---|---|---|
| `expressions` | expression | The 122 golden cases from `@bitcode/ui-schema` (see §5). Categories follow the legacy `category` enum. |
| `logic` | logic | Layer P pure exports first; Layer H handler cases (actions/operations) are added with the Layer H runtime (WP-UJ-04) using the same case form and `expect` kinds. |
| `document` | document | Structural + document-level semantic checks against `expect: valid | diagnostic`. |
| `render-plan` | render-plan | Canonical RenderPlan output per profile, including `visible` -> `hidden`, `repeat` -> `repeat`, diagnostics -> `error` nodes. |
| `profiles` | profile | Capability manifest + document checks (`PROFILE_*`). |
| `actions` | reserved | Action/effect runtime conformance (ActionRunner); schema reserves the suite name; fixtures added with the runtime work packages. |

## 5. Legacy `GoldenFixture` / `GoldenCase` mapping

The existing files `packages/ui-schema/test/fixtures/expressions/*.json` (9 files, 122 cases) define
this shape:

```ts
GoldenFixture = { name, description?, category, cases: GoldenCase[] }
GoldenCase    = { id, description?, expr, scope, expect, permissions?, notes? }
GoldenExpect  = { kind: 'value', value }
              | { kind: 'error', code, pathPattern? }
              | { kind: 'denied', reason: 'unauthorized-field' | 'unauthorized-service' }
```

Mapping to the v1 wrapper (no field renamed, no semantics changed):

| Legacy field | v1 conformance meaning |
|---|---|
| fixture `name`, `description` | same |
| fixture `category` | same; one of the 9 expression categories |
| fixture absence of `specVersion` | implicit `v1` (legacy files validate unchanged) |
| fixture absence of `suite` | implicit `expressions` |
| `cases[].id` | stable case id; unique per fixture; never renamed |
| `cases[].expr` | candidate AST (opaque object; may be invalid on purpose) |
| `cases[].scope` | scope object; existing `values`/`meta`/`data`/`services`/`permissions`/`args` keys all accepted; `permissions` may be `{}` or a snapshot with arrays/facts |
| `cases[].permissions` | case-level permission snapshot (kept; case-level wins) |
| `cases[].expect` | `value` / `error{code,pathPattern}` / `denied{reason}` exactly as defined in §3.2 |
| `cases[].notes` | same |

Acceptance rules for the legacy files:

1. They are copied **byte-identically** (except optional added wrapper `specVersion`/`suite` if the
   migration chooses to add them; not required) in WP-UJ-02 under
   `conformance/expressions/<category>.json`.
2. Their expected outcomes are canonical. Where the current `@bitcode/ui-schema` validator drifts
   (e.g. `err-op-unknown` expects `EXPR_OP_ARITY`, validator emits `EXPR_NODE_INVALID`), the
   **validator** is reconciled; the fixture is never weakened.
3. Fixture timeout/depth/budget cases remain part of the suite; runners MUST implement the same
   limits ([expressions-v1.md](expressions-v1.md) §7).
4. No existing case id is renamed or removed; new cases are appended with unique ids.

## 6. Runner contract

A conforming runner (TS reference, Dart, Go SSR subset) MUST:

1. Read the manifest, validate it against `conformance.schema.json`, validate every listed
   fixture wrapper, and fail immediately on a missing/invalid file, unknown suite, unknown case
   shape, unknown `expect.kind`, duplicate suite or duplicate case id.
2. Filter to suites it implements. A runner MAY skip an entire suite it does not implement
   (e.g. Go SSR skips Layer H `logic` cases) but MUST report the skipped suite explicitly; within
   an implemented suite, skipping a case is a failure unless the case is marked with a host
   capability error. Skipped suites MUST NOT be reported as passed.
3. Execute each case independently, with no shared mutable state between cases.
4. Supply deterministic host inputs: fixed injected clock and locale (e.g.
   `2026-01-01T00:00:00.000Z` and `en`); cases that depend on time/locale pass explicit
   arguments. Runners MUST NOT read the machine clock, locale or timezone.
5. Normalize outcomes to `{ kind, value/code/reason/plan, ... }` and compare per §3.2.
6. Report failures with: fixture path, suite, case id, expected vs actual outcome (code/kind and
   path for errors). Exit non-zero when any case fails or any fixture is invalid; exit zero only
   when every implemented case passed.
7. Never modify fixtures or manifests, never auto-fix expectations, never load host/engine code
   or network resources while evaluating a case.

Go SSR subset: `expressions`, `document`, `render-plan` (SSR subset of plans: `element`, `slot`,
`repeat`, `hidden`, `error`; web-only constructs fail profile capability as expected), Layer P
`logic`, `profiles`. Layer H logic and `actions` execution are out of scope for SSR.

## 7. Adding fixtures

1. Pick the suite folder: `conformance/<suite>/`.
2. Name the fixture file `<name>.json` (lowercase, `-`/`_` allowed) and add `specVersion: "v1"`,
   `name`, `suite`, and `cases` (each with a globally unique-within-fixture `id`, e.g.
   `<suite>-<topic>-<nn>`).
3. Add the path to the matching suite entry in `conformance/manifest.json`.
4. Validate with `npm run validate:schema` and `npm test` (wrapper schema + manifest resolution
   tests). Runtime runners in WP-UJ-02+ pick the new fixture up automatically.
5. Never edit an existing case's `id` or expected outcome to make a new runner pass; fix the
   runner or add a new case with a new id.

## 8. Repository checks (WP-UJ-01)

- `scripts/validate-schema.mjs` compiles all five schemas (draft 2020-12) with Ajv, validates all
  positive examples, and requires all schema-level negative examples to be rejected.
- `test/conformance.test.mjs` validates the manifest and every listed fixture, checks case id
  stability/uniqueness, and proves the legacy `GoldenFixture`/`GoldenCase` shape is accepted
  unchanged (including opaque invalid candidate ASTs and case-level `permissions`).
- `test/semantic.test.mjs` runs the test-only semantic checker over semantic negatives
  (cross-file/profile rules); this is a test harness, not a runtime validator.
- The 122 legal golden cases are **not** copied in WP-UJ-01 (WP-UJ-02 owns the migration).
