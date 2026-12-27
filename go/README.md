# ui-json Go conforming core v1

Go module `github.com/bitcode-framework/ui-json/go`: expressions v1, text expression parser/canonicalizer,
logic runtime (Layer P/H), document/component/style/profile/router validation, RenderPlan compiler, and
the Go conformance runner + CLI. It mirrors the TypeScript reference implementation in `../src/**`
(`spec/**` is normative). The 807 implemented conformance cases produce the same results as the TS
runner; direct differential probes reported 0 differences: 807 mutated conformance cases, 78 logic
cases, 1484 regex patterns × 36 inputs, 2473 regex patterns × 52 inputs, 380×508 escape-matrix,
5159×22 regex fuzz, 67×24 extended regex, 85×23 and 110×35 adversarial regex probes, 28×17 group-name
escape probes, repeat clear-captures probes (4×10 and test262 duplicate-names cases), nullable
mandatory-repeat probes (44×23, 57×39, 3000×21, 3000×27, 2494×27, 28×22), duplicate-name
backreference probes (2×6), 10 Unicode 17 group-name code points, 75/2473/85 form safe patterns,
75,203 locale/date/number cases, 106,272 locale grammar fuzz tags, 48 percent-locale cases, 80 percent
negative/decimal cases, 35 locale-tag cases, and the long-tag boundary probes (joined variant section
179 accepted / 180 rejected; 364-character private-use tag accepted). These probes are not a proof of
full ECMAScript/ECMA-402 equivalence; known intentional or structural differences (including Node/V8
permissiveness for some duplicate named groups that ECMAScript requires to reject) and unsupported
syntax are listed under "Cross-language parity notes" below.

The module has **no dependency on Node/TypeScript, the BitCode engine, `go-json`, Stencil, the network or
the filesystem**. Core code never reads the ambient clock, locale, environment or files; host facts are
injected through `expressions.EvaluateHost` / options, and JSON Schema bytes are embedded at build time.

## Requirements

- Go `1.24` or newer (`go.mod` declares `go 1.24`; measured with Go 1.26.4)
- Module path: `github.com/bitcode-framework/ui-json/go`
- Direct dependency: `github.com/santhosh-tekuri/jsonschema/v6 v6.0.3` (JSON Schema draft 2020-12),
  with its transitive `golang.org/x/text v0.14.0`. Both are pinned in `go.mod`/`go.sum`.

## Quick start

```powershell
cd packages/ui-json/go
go build ./...
go vet ./...
go test ./... -count=1
go run ./cmd/ui-json-conformance -manifest ../conformance/manifest.json
```

Expected conformance summary (exit code `0`):

```text
PASS  expressions: 214/214 cases, 0 failed
PASS  logic: 37/37 cases, 0 failed
PASS  document: 46/46 cases, 0 failed
PASS  render-plan: 43/43 cases, 0 failed
PASS  profiles: 36/36 cases, 0 failed
SKIP  actions (18 cases skipped: 18)
SKIP  ssr (21 cases skipped: 21)
PASS  text-expressions: 133/133 cases, 0 failed
PASS  router: 90/90 cases, 0 failed
PASS  styles: 65/65 cases, 0 failed
SKIP  data-sources (11 cases skipped: 11)
PASS  components: 143/143 cases, 0 failed
SKIP  codec (7 cases skipped: 7)

total: 807 passed, 0 failed, 57 skipped (2026-01-01T00:00:00.000Z, locale en)
```

## Package map

| Package | Purpose | Main API |
|---|---|---|
| `expressions` | Expression AST (5 kinds), 27 operators, path grammar + permissions, 77 builtins, text parser/canonicalizer, validation, evaluation, serialization, diagnostics, UTF-16/JS helpers | `ParseExpressionText`, `ParseExpression`, `ValidateExpression`, `EvaluateExpression`, `SerializeExpression`, `ExpressionError`, `ExpressionScope`, `EvaluateHost`, `PermissionSnapshot`, `Diagnostic`, `ParsePath`, `CanonicalJSON` |
| `logic` | Layer P `computed` + Layer H `handlers`, inline and `uses` modules with `version`/`sha256` pins, bounded steps/loops, `callAction` injection | `NewLogicRuntime`, `(*LogicRuntime).EvaluateComputed`, `(*LogicRuntime).ExecuteHandler`, `(*LogicRuntime).HostWithFunctions`, `LogicSource`, `LogicModule`, `RuntimeError`, `Undefined` |
| `schema` | Embeds byte-identical `schema/v1/*.json` copies and validates JSON values against them | `V1`, `All`, `Names`, `V1Names`, `Validate` |
| `validation` | Layer 2 semantic document validation (components, styles, profiles, routers, raw HTML, form rules, logic/state) | `ValidateDocument`, `ValidateDocumentOptions` |
| `components` | Component manifests (builtin + custom), normalization, validation, registry/semver resolution, dependency resolution, composite contracts, raw HTML sanitizer/allowlist | `BuiltinManifests`, `BuiltinNormalized`, `ValidateManifest`, `BuildRegistry`, `RegisterBuiltins`, `ResolveManifestDependencies`, `CheckCompositeContract`, `SanitizeRawHtml`, `ValidateRawHtmlSource`, `MatchesDeclaredType` |
| `style` | Style catalog, `className` parser, validation, profile gates, style resolution | `ResolveStyle`, `ParseClassName`, `ValidateStyleNode`, `GateFor`, `ResolveTokenSet`, `DefaultTokens`, `StyleProperties` |
| `profile` | Baseline 6 profile manifests (`web`, `web-ssr`, `flutter`, `react-native`, `email`, `print`) and capability checks | `BaselineProfileManifests`, `BaselineProfiles`, `ValidateProfile`, `ResolveProfileManifest`, `NormalizeCapabilities`, `ProfileSupports*`, `ProfileSupportsAction`, `ProfileComponentListed` |
| `router` | Router document validation, compilation and route resolution (nested routes, params/query, guards, redirects, head/meta/outlets/requirements, SSR status) | `ValidateRouter`, `CompileRouter`, `ResolveRoute`, `RouteResolution`, `ResolveRouteOptions` |
| `form` | Form path/loop helpers and validation rule compilation (safe regexp subset) | `ParseFormPathSegments`, `ResolveLoopFieldPath`, `CompileValidationRule`, `CompileValidationRuleList`, `IsSafeValidationPattern` |
| `compiler` | `CompileDocument` + `RenderPlan` (5 node kinds: `element`, `fragment`, `slot`, `repeat`, `error`) for all 6 profiles including inert `web-ssr` descriptors | `CompileDocument`, `RenderPlan`, `CompiledDocument`, `RenderPlanOptions`, `RenderPlanResult`, `RenderNode`, `CompiledNode` |
| `conformance` | Manifest/fixture validation against `schema/v1/conformance.schema.json` and runner over the shared manifest | `RunConformance`, `FormatReport`, `Input`, `Options`, `Report`, `SuiteReport`, `Failure`, `DefaultImplementedSuites`, `ValidateManifest`, `ValidateFixtureWrapper`, `ValidateManifestSchema`, `ValidateFixtureSchema` |
| `value` | Value wrapper compilation (`$expr`/`$bind`/`$literal`) and expression canonicalization | `CompileValue`, `CanonicalizeExpression`, `CompiledValue`, `CanonicalizeOptions` |
| `jsregex` | Backtracking ECMAScript-compatible regex subset over UTF-16 code units used by schemas, form safe patterns, path patterns and JS-semantics validators (supports negative lookahead, capturing/named groups, backreferences and rejects quantified assertions) | `Compile`, `(*Regex).MatchString`, `MatchStringCompiled`, `IsSupportedPattern`, `NormalizeForError` |
| `internal/wtf8` | Internal UTF-16 code-unit helpers over WTF-8 strings (preserves unpaired surrogates) | `Units`, `FromUnits`, `Runes`, `FromRunes`, `AppendRune`, `IsSurrogate` |
| `cmd/ui-json-conformance` | CLI runner | `-manifest <path>`, `-suite <name>` (repeatable) |

## Usage examples

### Expressions

```go
ast, err := expressions.ParseExpressionText("values.count + 1", nil)
if err != nil {
    panic(err)
}
value, err := expressions.EvaluateExpression(ast, &expressions.ExpressionScope{
    Values: map[string]any{"count": float64(2)},
}, nil)
// value == float64(3), err == nil
```

Host clock/locale/i18n catalog/diagnostic sink are injected through
`expressions.EvaluateHost`; `nil` host means no injected facts (deterministic, no ambient reads):

```go
host := &expressions.EvaluateHost{
    Now:    func() any { return time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC) },
    Locale: "en",
    I18nCatalog: map[string]map[string]string{
        "en": {"greeting": "Hello {name}"},
    },
}
```

Expression failures are `*expressions.ExpressionError` carrying the spec code
(`EXPR_*`/`LOGIC_*`):

```go
if exprErr, ok := expressions.IsExpressionError(err); ok {
    fmt.Println(exprErr.Code, exprErr.Message, exprErr.Path)
}
```

### Logic runtime (Layer P/H)

```go
runtime, err := logic.NewLogicRuntime(logic.LogicSource{
    Computed: map[string]any{
        "double": map[string]any{
            "params": []any{"x"},
            "expr":   "args.x * 2",
        },
    },
}, nil)
if err != nil {
    panic(err)
}
result, err := runtime.EvaluateComputed("double", []any{21}, expressions.ExpressionScope{})
// result == float64(42)
```

Handlers receive `callAction` through `logic.LogicRuntimeOptions.CallAction` and return the
normalized `{ok, data}` action result map. `Uses`/`Modules` pins (`version`, `sha256`) are verified
against canonical JSON (UTF-16 key sort).

### Document validation

```go
doc := map[string]any{
    "name": "hello",
    "root": map[string]any{
        "type":  "ui/text",
        "props": map[string]any{"text": map[string]any{"$expr": "values.name"}},
    },
}
diagnostics := validation.ValidateDocument(doc, &validation.ValidateDocumentOptions{
    Profile: "web",
})
```

`ValidateDocument` returns `[]expressions.Diagnostic` (empty slice means valid). Inputs that are not
objects do not panic; they yield diagnostics (or an empty slice where no semantic check applies).
Options mirror the TS API: `Manifest`, `Profile`, `ProfileManifest`, `Modules`, `LogicModules`,
`Manifests`, `Documents`, `Tokens`, `RawHtmlAllowlist`, `LogicModule`.

### Compile + render plan

```go
doc := map[string]any{
    "name": "hello",
    "root": map[string]any{
        "type":  "ui/text",
        "props": map[string]any{"text": map[string]any{"$expr": "values.name"}},
    },
}
compiled := compiler.CompileDocument(doc, &compiler.CompileDocumentOptions{Profile: "web"})
result := compiler.RenderPlan(compiled, &compiler.RenderPlanOptions{
    Profile: "web",
    Scope:   &expressions.ExpressionScope{Values: map[string]any{"name": "World"}},
})
plan := result.Root.ToMap()
// plan["kind"] == "element", plan["type"] == "ui/text", plan["props"]["text"] == "World"
```

`RenderPlan` returns `*compiler.RenderErrorNode` diagnostics when the document cannot compile or
evaluate; `web-ssr` keeps descriptors inert and emits no Layer H execution.

### Router and profiles

```go
routerDoc := map[string]any{
    "name": "app-router",
    "routes": []any{
        map[string]any{"path": "/orders/:id", "name": "order", "to": "sales/order"},
    },
}
diagnostics := router.ValidateRouter(routerDoc, nil)
resolved := router.ResolveRoute(routerDoc, "/orders/42?tab=lines", &router.ResolveRouteOptions{
    Profile: "web",
    GuardResolver: func(req router.GuardResolverRequest) (any, error) { return true, nil },
})
// resolved.Params["id"] == "42", resolved.Query["tab"] == "lines", resolved.Status == 200
```

### JSON Schema validation

The Go core embeds the 7 v1 schemas from `schema/v1/` (`ui-json`, `logic`, `component-manifest`,
`router`, `render-plan`, `profile`, `conformance`):

```go
errors := schema.Validate("ui-json", doc)
// errors == nil when doc conforms; otherwise one string per violation
```

- `schema.V1("ui-json")` returns the raw bytes of `v1/ui-json.schema.json` (no `.schema.json`
  suffix in the name argument).
- `schema.Validate` compiles the embedded schema with `jsregex` as the regex engine (so ECMAScript
  lookahead patterns in the schemas validate with the same semantics) and returns `nil` or error
  strings. Unknown schema names return an error string.
- **Schema sync:** `go/schema/v1/*.schema.json` are byte-identical copies of `../schema/v1/*.json`.
  `go/schema/schema_test.go` asserts the SHA-256 of every embedded file equals the file on disk and
  validates all 86 positive + 230 negative examples against the matching schema.
- `conformance.ValidateManifestSchema` / `ValidateFixtureSchema` validate the manifest and every
  fixture wrapper against the embedded `conformance` schema during every runner invocation.

## Conformance runner + CLI

The Go runner loads `conformance/manifest.json`, validates the manifest and every fixture wrapper
against `schema/v1/conformance.schema.json`, and executes the cases for implemented suites. Fatal
validation errors exit non-zero before any case runs. The only file reads happen in the CLI/test loader;
`RunConformance` receives already-loaded JSON values.

```powershell
go run ./cmd/ui-json-conformance -manifest ../conformance/manifest.json
go run ./cmd/ui-json-conformance -manifest ../conformance/manifest.json -suite logic -suite profiles
```

- `-manifest <path>` (default `../conformance/manifest.json`)
- `-suite <name>` repeatable; selects only those suites (selection still validates all manifest fixtures)
- Exit code `0` iff no fatal errors and zero failed cases; `1` on fatal manifest/fixture/usage errors or
  unexpected positional args.

### Coverage matrix (v1)

| Suite | Cases | Go runner | Expect kinds |
|---|---:|---|---|
| `expressions` | 214 | PASS | `value`, `error`, `denied` |
| `text-expressions` | 133 | PASS | `canonical`, `error` |
| `logic` | 37 | PASS | `value`, `error`, `denied` |
| `document` | 46 | PASS | `valid`, `diagnostic` |
| `render-plan` | 43 | PASS | `plan`, `diagnostic` |
| `profiles` | 36 | PASS | `valid`, `diagnostic` |
| `router` | 90 | PASS | `route`, `ssr`, `diagnostic` |
| `styles` | 65 | PASS | `style`, `diagnostic` |
| `components` | 143 | PASS | `valid`, `resolved`, `diagnostic` |
| `actions` | 18 | SKIP (explicit) | interactive client runtime -> TS reference (WP-UJ-04); not SSR Layer P |
| `data-sources` | 11 | SKIP (explicit) | client data fetching runtime -> TS reference (WP-UJ-04); not SSR Layer P |
| `ssr` | 21 | SKIP (explicit) | HTML renderer -> WP-ENG-17 after WP-UJ-05 |
| `codec` | 7 | SKIP (explicit) | YAML/JSONC/XML codecs -> WP-UJ-06 |

Total: **807 passed, 0 failed, 57 skipped** (9 PASS suites, 4 explicit SKIP suites).
Defaults: clock `2026-01-01T00:00:00.000Z`, locale `en`. `__IGNORE__` is accepted only for legacy
fixtures without `specVersion` (per spec); v1 fixtures reject it.

## Cross-language parity notes

- Numbers use IEEE-754 `float64` semantics like JavaScript; `math.round`/`format.bytes` use exact
  fractional rounding (`expressions.jsRound`), and canonical JSON formatting matches JS
  `JSON.stringify` (via `expressions.FormatJSNumber` / `JSONStringify`).
- String length/slice/pad/sort and canonical JSON key sorting use **UTF-16 code units**
  (`expressions.UTF16Len`, `UTF16Slice`, `CompareUTF16`, `CanonicalJSON`), not UTF-8 bytes.
  Unpaired surrogates produced by UTF-16 slicing/padding are stored internally as WTF-8
  (`go/internal/wtf8`) and emitted as `\uXXXX` by `expressions.JSONStringify` and the conformance
  report marshaling. Generic Go `encoding/json` cannot emit lone surrogates (it substitutes U+FFFD),
  so the library's JSON boundary for such strings is `JSONStringify`/`Report`/`Actual`, not raw
  `json.Marshal` of a string.
- String case conversion (`string.upper`/`string.lower`) uses generated full Unicode 17.0 mappings
  matching `String.prototype.toUpperCase`/`toLowerCase`, including multi-character expansions and
  Greek final sigma (`go/expressions/case_tables.go`, `unicode_case.go`). `string.slugify` uses a
  generated NFKD table matching `String.prototype.normalize("NFKD")` (`nfkd_tables.go`).
- Date/number localization (`date.format`/`format.date`, `format.number`/`format.percent`) uses
  static tables generated offline from Node.js v24.22.2 (ICU 78.3, CLDR 47), covering the full
  dataset/override set (`date_locale_tables.go`, `number_locale_tables.go`) with the same locale
  fallback chain as `Intl`. Number rounding uses exact decimal `big.Rat` arithmetic with ECMA-402
  `halfExpand`, primary/secondary grouping (including percent-specific grouping and
  `minGroupingDigits`) and locale digit mapping; locale tags use the ECMA-402 structural grammar
  (language 2-3 or 5-8 letters, optional 4-letter script, optional 2-letter/3-digit region, 5-8
  character variants or 4 characters starting with a digit, extensions and private use), reject
  duplicate variants/singletons, enforce the ICU observed 179-character joined variant-section limit,
  and impose no overall tag length cap (a 364-character private-use tag is accepted). Persian calendar
  dates use ICU arithmetic. No Node.js/ICU is required at runtime.
- `null` values and missing keys are distinct (`expressions.HasOwn`, path resolution).
- Regular expressions that need JavaScript semantics are evaluated by `go/jsregex`: schema
  `pattern`, form safe validation patterns, router `pathPattern` and canonical/absolute URL checks,
  validator email/URL/UUID/hex patterns, and raw-HTML whitespace checks. `go/jsregex` matches over
  UTF-16 code units, excludes all ECMAScript line terminators from `.`, implements the ECMAScript
  `\s` set, accepts `[]`/`[^]`, implements capturing/named groups with Unicode 17.0
  `ID_Start`/`ID_Continue` names (`go/jsregex/unicode_id_tables.go`, generated from Node.js
  v24.22.2 `\p{ID_Start}`/`\p{ID_Continue}`), `$`, `_`, ZWNJ/ZWJ, `\uXXXX`/`\u{...}` escapes and
  fixed `\uXXXX\uXXXX` surrogate pairs (a `\u{...}` escape or mixed raw/escaped surrogate halves are
  rejected). It duplicates named groups only across mutually exclusive disjunction alternatives,
  implements ECMAScript `RepeatMatcher` clear-captures semantics (captures inside a repeated atom
  are cleared before each iteration; every mandatory iteration is performed even after a zero-width
  match; exiting a repetition keeps the last completed iteration's captures), decimal/octal
  backreference rules (including unmatched-group empty matches and named
  backreferences across allowed duplicate alternatives), Annex B `\c` behavior (`\c` not followed by
  a control letter becomes literal `\` + `c`), rejects stray quantifiers and quantified assertions,
  and rejects invalid named captures/backreferences. Explicitly unsupported (compile-time rejection
  or non-unicode-mode identity behavior per pattern): lookbehind `(?<=...)`/`(?<!...)`, regex flags
  (`i`, `m`, `s`, `u`, `v`), and Unicode property escapes under `u` mode. Remaining Go `regexp`
  patterns are explicit-ASCII-only patterns (identifiers, semver tokens, route/static path checks,
  ISO date parsing, character class normalization), audited so RE2 and ECMAScript match identically.
- Duplicate named capture groups: Go follows the normative ECMAScript `MightBothParticipate` early
  error rule (duplicates are allowed only when a disjunction separates every pair of occurrences).
  Node v24/V8 13.6 is more permissive for some patterns the spec requires to reject, e.g.
  `(?<x>a)(?:a|(?<x>b))` compiles in Node but is rejected by Go with
  `invalid regex: Duplicate capture group name`; Go never accepts a pattern ECMAScript requires to
  reject in this area. Node/V8 13.6 also accepts an escaped `>` as the group-name delimiter, e.g.
  `(?<a\u003e>a)` and `(?<a\u{3e}>a)`; Go rejects both because the decoded name `a>` is not a valid
  `ID_Start`/`ID_Continue` identifier, matching the normative ECMAScript grammar.
- JSON object key order: `expressions.JSONStringify` serializes object keys in UTF-16 code-unit
  order (required for canonical JSON and `sha256` pins); JS `JSON.stringify` preserves insertion order.
  Conformance comparison is semantic (key order is irrelevant). Failure message text that embeds
  JSON therefore renders keys in UTF-16 order, which is the only structural difference from TS
  messages in mutated-failure probes.
- No ambient clock, locale, environment or filesystem access in core packages; host facts are
  injected, so output is deterministic.

## Testing

```powershell
cd packages/ui-json/go
go test ./... -count=1
go test ./schema -run TestEmbeddedSchemasAreByteIdenticalToDisk -count=1
go test ./conformance -run TestConformanceFullManifest -count=1
go test ./cmd/ui-json-conformance -count=1
```

Unit tests exist for every public package: `expressions`, `logic`, `schema`, `validation`,
`components`, `style`, `profile`, `router`, `form`, `compiler`, `value`, `jsregex`, `conformance`,
`internal/wtf8`, and `cmd/ui-json-conformance`. The `conformance` test asserts the full manifest
totals (807 passed / 0 failed / 57 skipped) and per-suite counts, plus negative manifest/wrapper
cases, report/actual JSON shapes, option handling (`Options.Suites`/`Clock`/`Locale` are honored
when set; explicit empty values are fatal), and the missing-script `callAction` default. Validators
return non-nil empty `[]Diagnostic` slices so JSON output is `[]` rather than `null`. `jsregex`
tests cover Annex B `\c` escapes, ECMAScript group-name identifiers/escapes (including Unicode 17
code points and surrogate-pair escape rules), duplicate named groups across disjunction
alternatives, and `RepeatMatcher` clear-captures behavior across repeated atoms (numeric and named
backreferences, test262 duplicate-names pattern, nullable mandatory iterations with `min >= 2`);
`expressions` tests cover percent grouping,
locale-tag grammar and long-tag boundaries (179/180 variant section and 364-character private-use
tag).
