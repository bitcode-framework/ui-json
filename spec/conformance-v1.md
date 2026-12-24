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
  root. Legacy fixture files omit `specVersion` (implicitly `v1`); when a fixture declares
  `specVersion`, it MUST also declare `suite` (enforced by `conformance.schema.json`).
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
| `suite` | required when `specVersion` is present | One of the suite names; omitted in legacy expression files (implicitly `expressions`). |
| `category` | no | Legacy expression category (`comparison`, `path`, `null`, `aggregation`, `string-list`, `date`, `function`, `error`, `permission`). |
| `cases` | yes | Non-empty array of cases. |

A fixture MAY mix only cases of one suite; a runner validates each case against the suite's case
form below and MUST reject unknown case shapes rather than skipping them.

### 3.1 Case forms

All cases have `id` (`^[A-Za-z0-9][A-Za-z0-9_-]*$`, unique within the fixture), optional
`description` and `notes`, and `expect`. The id pattern accepts legacy shapes unchanged
(`AGG-001`, `sl-startsWith`, `sl-endsWith`, `sl-startsWith-list-error`, `path-01`, `perm-*`).
New cases SHOULD use lowercase-hyphen ids (e.g. `ui-repeat-visible-01`) for consistency; case
ids are stable forever and never renamed.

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
facts object, optional `superuser` boolean) as defined in
[expressions-v1.md](expressions-v1.md) §4.1. Legacy fixtures place the same snapshot either in
`scope.permissions` or at case level `permissions` (case-level wins for permission cases).
When present in a fixture, a `permissions` value (case-level or `scope.permissions`) MUST be a
JSON object containing only `allowedValueFields`/`allowedDataKeys`/`allowedServices` (arrays of
strings), `facts` (object of booleans), and/or `superuser` (boolean); a non-object value (including
`null`, arrays, strings, numbers) or malformed field is invalid fixture content reported as a
fatal validation error. Omit the key to represent an absent snapshot in fixtures (the evaluator
API still accepts a `null` snapshot per §4.2).
Permission authorization follows [expressions-v1.md](expressions-v1.md) §4.2 exactly: only
`values`/`data`/`services` are gated; `meta`/`permissions`/`args`/sigils are ungated; absent/null
snapshot or `superuser: true` bypasses; bare namespace roots and non-property first accessors are
denied under an active snapshot; an undefined allowlist allows named fields when no allowlist at
all is defined (facts-only/empty) and denies the namespace when any other allowlist is defined
(mixed); defined allowlists check membership (array `includes` or Set `has`, empty array denies
all). Runners apply these evaluator rules directly to the case scope + snapshot; the legacy
harness additionally runs the host pre-filter builder for case-level `permissions`, with
identical outcomes on the fixture suite.

### 3.2 Expected outcomes (`expect`)

`expect` is a strict discriminated object: only the fields listed for its `kind` are allowed
(`conformance.schema.json` uses `oneOf` with closed objects). Fields belonging to another kind
are rejected by schema.

| `kind` | Required | Allowed fields | Meaning |
|---|---|---|---|
| `value` | `value` | `kind`, `value` | Evaluation succeeds and deep-equals `value`. |
| `error` | `code` | `kind`, `code`, `pathPattern` | Evaluation/validation fails with that code; optional `pathPattern` is a regex matched against the error's `nodePath` or `path`. |
| `denied` | `reason` (`unauthorized-field` or `unauthorized-service`) | `kind`, `reason` | The evaluator/scope builder rejects the read with `EXPR_PATH_UNAUTHORIZED`. |
| `valid` | — | `kind` | Document/manifest/case is valid (no `error` diagnostics). |
| `diagnostic` | `code` | `kind`, `code`, `pathPattern` | Validation/compilation reports that diagnostic code; optional `pathPattern`. |
| `plan` | `plan` | `kind`, `plan` | Compiled RenderPlan deep-equals `plan` (canonical JSON). |

Runners MUST compare expected `value`/`plan` structurally (deep equality with exact number
types: integers stay integers; no loose coercion) and MUST fail the case when the actual outcome
has a different `kind`, a different `code`/`reason`, or an unexpected error.

`expect.kind` is also constrained per suite; a well-formed kind that does not belong to the case's
suite is invalid fixture content (fatal validation error, not a case failure):

| Suite | Allowed `expect.kind` |
|---|---|
| `expressions` | `value`, `error`, `denied` (legacy golden cases use `denied`) |
| `logic` | `value`, `error`, `denied` |
| `document` | `valid`, `diagnostic` |
| `render-plan` | `plan`, `diagnostic` |
| `profiles` | `valid`, `diagnostic` |
| `actions` (reserved) | not constrained until its contract/fixtures land |

The wrapper schema (`conformance.schema.json`) still describes the generic discriminated object
(WP-UJ-01 surface unchanged); runners and structural fixture validators MUST enforce the table.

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
| `render-plan` | render-plan | Canonical RenderPlan output per profile, including `visible` -> `hidden`, `repeat` -> `repeat` (per-item `visible`; item entries kept), deterministic keys and `inputs`; see [render-plan-v1.md](render-plan-v1.md). |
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
| fixture absence of `specVersion` | implicit `v1` (legacy files omit the marker; still schema-valid) |
| fixture absence of `suite` | implicit `expressions` |
| `cases[].id` | stable case id; unique per fixture; legacy forms (`AGG-001`, `sl-startsWith`, `sl-endsWith`, `sl-startsWith-list-error`, `path-01`, `perm-*`) are accepted by `caseId`; never renamed |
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

`PortableExpressionEnvelope` migration: the legacy `@bitcode/ui-schema` envelope
`{ "schemaVersion": 1, "expr": <PortableExpression> }` is **not** part of ui-json v1. It is not
accepted by `$defs.expression`, and conformance v1 expression cases carry the bare AST in
`cases[].expr` (never an envelope). When WP-UJ-02 reads legacy fixture inputs/tooling that use the
envelope, it unwraps it (`schemaVersion` must equal `1`, then take `expr`) and stores the bare
AST; the envelope is never written into v1 documents, conformance fixtures or RenderPlans.

Legacy `__IGNORE__` sentinel: the legacy `dates.json` case `date-now-utc` uses
`expect.kind = "value"` with value `"__IGNORE__"` because the legacy fixture predates the injected
clock. It is a **legacy-only** sentinel: a runner MUST accept it only in a legacy fixture (a fixture
that omits `specVersion`) and assert that the actual value is an ISO-8601 UTC instant matching
`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`. `"__IGNORE__"` is forbidden in v1 fixtures (any
fixture declaring `specVersion`) and a runner MUST reject such a fixture as invalid.

Schema compatibility verification: the wrapper schema accepts the 9 legacy files' exact shape
(`name`/`description`/`category`/`cases`, case keys `id`/`description`/`notes`/`expr`/`scope`/
`permissions`/`expect`, scope keys `values`/`meta`/`data`/`services`/`args`/`permissions`, expect
kinds `value`/`error`/`denied`). WP-UJ-01's test suite uses inline legacy ids/shapes (no
dependency on the parent path); validating the 9 actual files byte-identically against the
wrapper schema happens in WP-UJ-02 (and was checked manually during WP-UJ-01, see handoff).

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
   arguments. Runners MUST NOT read the machine clock, locale or timezone. The injected clock
   option MUST be a full ISO-8601 instant string matching
   `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})$`: 4-digit year, valid
   calendar month/day (Gregorian leap rules), hour 00-23, minute 00-59, second 00-59, optional
   fractional seconds of 1-9 digits, and a mandatory offset written as uppercase `Z` or
   `±HH:MM`/`±HHMM` with offset hours 00-23 and minutes 00-59 (for example
   `2026-01-01T00:00:00Z`, `2020-05-06T07:08:09.123Z`, `2026-01-01T00:00:00+07:00`); the string
   must also parse to a finite instant. Date-only strings such as `2026-01-01`, local datetimes
   without offset, invalid calendar/clock components, and malformed/out-of-range offsets are
   fatal options errors. A runner validates case-level/scope `permissions` snapshots and
   suite-specific `expect.kind` structurally per §3.1/§3.2 before executing any case.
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
- `test/permission.test.mjs` locks the evaluator permission-authorization rules of
  [expressions-v1.md](expressions-v1.md) §4.2 with a test-only decision helper and verifies the 15
  legacy permission cases plus the facts-only/mixed/bare-root/superuser fixture.
- `test/operators.test.mjs` locks the 25 canonical operator names/arities in the spec table
  against the canonical explicit list.
- The 122 legal golden cases were migrated byte-identically into `conformance/expressions/` in
  WP-UJ-02 (9 files, 122 cases, 9/9 sha256 parity) and are registered in `conformance/manifest.json`.
- `scripts/run-conformance.mjs` (WP-UJ-02) loads the manifest and fixtures, validates wrappers with
  Ajv, executes the `expressions` suite through the TypeScript reference core, reports
  unimplemented suites (such as `profiles`) explicitly as skipped, and exits non-zero on any fatal
  or failing case. `test/fixtures-legacy.test.mjs` locks legacy sha256 parity and case counts;
  `test/conformance-runner.test.mjs` locks runner contract behavior.
