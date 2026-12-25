# ui-json expressions v1

Normative rules for the canonical expression AST, its evaluation semantics, scope, permissions,
budgets and error vocabulary. The canonical representation is the JSON AST below; authoring
documents may also use expression text (strings), which the compiler canonicalizes deterministically
to this AST. The normative text surface grammar (EBNF, precedence, A5 sugar and lambda text) lives
in [expression-text-v1.md](expression-text-v1.md); the text parser is delivered in the TypeScript
reference core (`parseExpressionText`, WP-UJ-02c). AST node kinds remain exactly five and the 214
expression conformance cases are frozen.

Schema definitions live in [`../schema/v1/ui-json.schema.json`](../schema/v1/ui-json.schema.json)
(`$defs.expression`, `$defs.expressionTyped`, `$defs.jsonValue`).

## 1. Node kinds

An expression node is a JSON object with a string `kind`. Exactly **five** kinds exist; unknown
kinds are `EXPR_NODE_INVALID`. No other fields are allowed on a node.

### `literal`

```json
{ "kind": "literal", "value": 42 }
```

`value` MUST be a JSON primitive: string, number, boolean, or null. Objects/arrays are NOT
literals (use `data`/`inputs` scope values). Non-finite numbers are invalid JSON and therefore
invalid. A missing or non-primitive `value` is `EXPR_LITERAL_INVALID`.

### `path`

```json
{ "kind": "path", "path": "values.customer.address.zip" }
```

`path` is a non-empty string conforming to §3. Invalid syntax is `EXPR_PATH_MALFORMED`.

Additive A5 field: a `path` node MAY carry `"optional": true` (canonicalized from text `a?.b.c`).
With `optional: true`, missing intermediate segments evaluate to `null` instead of
`EXPR_PATH_MISSING`; permission authorization still runs first (`EXPR_PATH_UNAUTHORIZED` wins).
An absent `optional` field is a strict path. No other extra fields are allowed.

### `op`

```json
{ "kind": "op", "op": "mul", "args": [ { "kind": "path", "path": "args.price" }, { "kind": "literal", "value": 2 } ] }
```

`op` MUST be one of the **27** operators in §5. `args` MUST be an array of expression nodes.
Unknown operator or wrong arity is `EXPR_OP_ARITY` (see §5 and the legacy compatibility table
§9.1). Operand type failures at evaluation are `EXPR_OP_TYPE`; division by zero is
`EXPR_OP_DIV_ZERO`.

The structural JSON Schema for `op` deliberately does **not** enumerate operator names: an
unknown operator is reported by semantic validation as `EXPR_OP_ARITY` (one canonical path),
never pre-empted by a generic `UI_SCHEMA_INVALID` error (see §9.2).

### `call`

```json
{ "kind": "call", "fn": "format.number", "args": [ { "kind": "path", "path": "values.total" }, { "kind": "literal", "value": "en" } ] }
```

`fn` matches `^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*$` (one or more dot-separated
segments, each starting with a letter). `fn` resolution order (§6):

1. Builtin namespaces (`math.*`, `string.*`, `array.*`, `date.*`, `format.*`, `validate.*`) — a
   canonical builtin from the builtin manifest (§7).
2. `uses` alias: `<alias>.<export>` where `<alias>` is a document/module `uses` key — resolves to
   an external logic export that MUST be `kind: "pure"` (Layer P). Missing export →
   `LOGIC_REF_UNRESOLVED`; kind mismatch → `LOGIC_REF_KIND_MISMATCH`; static arity mismatch →
   `LOGIC_ARITY_MISMATCH` ([logic-v1.md](logic-v1.md)).
3. Inline `logic.computed.<name>` (bare single-segment `fn`) — resolves to an inline pure export.
   Same resolution/arity rules.
4. Anything else → `EXPR_CALL_UNKNOWN_FN`. An `fn` classified by the runtime as a host/platform
   capability function (not builtin/computed/uses) called from a document expression is
   `EXPR_CALL_FN_PLATFORM`; documents cannot call host functions (use an action/operation).

Reserved/unsafe names (`eval`, `Function`, `constructor`, `__proto__`, `prototype`, host globals)
are never resolvable in a document; calling them is `EXPR_CALL_UNKNOWN_FN`. A `fn` whose syntax is
not the grammar above (e.g. empty string) is `EXPR_NODE_INVALID` (matches the legacy
`err-call-fn-undefined` expectation).

Argument evaluator errors propagate; wrong argument count/types for builtins are
`EXPR_CALL_ARG_TYPE` (or `EXPR_OP_TYPE` where the builtin wraps an operator; implementations MUST
document which; the canonical code for builtin argument type is `EXPR_CALL_ARG_TYPE`).

### `if`

```json
{ "kind": "if", "test": <expr>, "then": <expr>, "else": <expr> }
```

`test` MUST evaluate to a boolean (no truthiness coercion; else `EXPR_OP_TYPE`). Only the selected
branch is evaluated (short-circuit). Both `then` and `else` are REQUIRED.

## 2. Scope roots

An expression scope is an object with the fixed roots:

| Root | Meaning | Permission-filtered |
|---|---|---|
| `values` | Form/page values for the current subtree. | Yes — `permissions.allowedValueFields` (§4) |
| `meta` | UI/form metadata (touched, errors, mode, locale facts supplied by host). | No (ungated, always readable) |
| `data` | Data snapshots (records/lists). | Yes — `permissions.allowedDataKeys` (§4) |
| `services` | Host-provided service values (read-only snapshots). | Yes — `permissions.allowedServices` (§4) |
| `permissions` | Permission facts (`permissions.facts.<name>`). | No (ungated, always readable) |
| `args` | Caller-bound local values: document inputs, logic params, locals, repeat bindings, action event/value. | No (host pre-authorizes what it puts in `args`) |

Plus sigils for nested/repeat scopes:

| Sigil | Role |
|---|---|
| `$self` | Current item (inside `repeat`) or current context value. Usable as a path root and as a bracket index. |
| `$parent` | Enclosing item/context value. Usable as a path root and as a bracket index. |
| `$root` | Root scope value. Usable as a path root and as a bracket index. |
| `$index` | Current repeat index (number). **Only** usable as a bracket index (`data.items[$index]`, `$parent[$index].name`); `$index` as a path root is malformed (`EXPR_PATH_MALFORMED`). |

Local bindings (logic params, `let`, `callAction.result`, repeat `as`/`index`) are entries in
`args` (`args.<name>`). The engine binds them; documents MUST NOT assume arbitrary `args` entries
exist unless a declared input or binding provides them.

## 3. Path grammar

Aligned with the canonical evaluator path parser (`parsePath` in `@bitcode/ui-schema`
`src/expressions/scope.ts`; semantics only — no code is copied here). The evaluator parser is
authoritative; the JSON Schema regex is an editor aid for the same grammar.

```ebnf
path      := root ( "." name | index )*
root      := "values" | "meta" | "data" | "services" | "permissions" | "args"
           | "$self" | "$parent" | "$root"
name      := [A-Za-z_$][A-Za-z0-9_$]*
index     := "[" ( digits | "$index" | "$self" | "$parent" | "$root" ) "]"
digits    := [0-9]+
```

Roots are the six scope roots plus the three nested-scope sigils `$self`/`$parent`/`$root`
(§2). Sigils are a separate concept from scope roots: `$index` is a valid **index** expression
only and is NOT a valid root; `$self`/`$parent`/`$root` are valid both as a root and as an index
expression. A bracketed sigil index resolves to a number supplied by the nested scope.

Rules (exact evaluator behavior):

- The root is required and must be one of the nine names above (`values`, `meta`, `data`,
  `services`, `permissions`, `args`, `$self`, `$parent`, `$root`). Any other root (including
  `$index`) → `EXPR_PATH_MALFORMED`.
- Property access uses `.name`; names match `[A-Za-z_$][A-Za-z0-9_$]*` (a leading `$` is
  allowed in property names; digits cannot start a name).
- Bracket access is the only array index syntax (`data.items[0]`, `data.items[$index]`).
  Indices are decimal digits `[0-9]+` with **non-negative safe-integer value**
  (`0 ≤ n ≤ 2^53−1`); **leading zeros are accepted** by the parser and normalized to the numeric
  value (`[007]` = index `7`); negative indices (`[-1]`, `[-0]`) and values above `2^53−1` are
  rejected (`EXPR_PATH_MALFORMED`). `$index`, `$self`, `$parent`, `$root` are the only non-digit
  index expressions; empty brackets `[]`, quoted keys and expressions are rejected.
- `__proto__`, `constructor`, `prototype` are forbidden as **any** property segment (at any
  depth) → `EXPR_PATH_MALFORMED`.
- Multiple indices and mixed accessors are allowed (`data.items[0][1].name`,
  `$parent[$index].name`, `values[0].a`).
- No whitespace, no quoted keys, no wildcard, no function-call syntax, no trailing dot/bracket
  (`values.`, `values[`) — all `EXPR_PATH_MALFORMED`.
- Empty path → `EXPR_PATH_MALFORMED`.
- Schema regex note: the `expression.path` JSON Schema pattern encodes roots, names, sigils,
  brackets and the forbidden-segment rule. It is a syntactic editor aid and cannot express the
  safe-integer numeric bound (`[0-9]+` of arbitrary length); implementations MUST enforce the
  evaluator bound above. (The static `validatePath` helper in `@bitcode/ui-schema` must also
  enforce the safe-integer bound; WP-UJ-02 reconciles it with `parsePath`.)

## 4. Permission filtering

Adopted verbatim from the canonical evaluator (`@bitcode/ui` `evaluator.ts`
`checkPathAuthorization` + `@bitcode/ui-schema` `permission-scope.ts`). There is no separate
deny-all rule for facts-only snapshots.

### 4.1 Snapshot

The host builds a `PermissionSnapshot` before evaluation:

```json
{
  "allowedValueFields": ["name"],
  "allowedDataKeys": ["product"],
  "allowedServices": ["currency"],
  "facts": { "canApprove": true },
  "superuser": false
}
```

| Field | Type | Meaning |
|---|---|---|
| `allowedValueFields` | array of strings (or Set in-process) | Allowed top-level keys under `values` (the first path segment). |
| `allowedDataKeys` | array of strings (or Set) | Allowed top-level keys under `data`. |
| `allowedServices` | array of strings (or Set) | Allowed top-level keys under `services`. |
| `facts` | object of booleans | Exposed at `permissions.facts`; always readable (ungated). |
| `superuser` | boolean | Host-adapter bypass only; never in documents/catalogs. |

JSON form uses arrays; in-process hosts may pass `Set<string>`. Membership is tested with array
`includes` or Set `has`.

### 4.2 Evaluator path authorization (normative)

When evaluating a `path` expression, authorization is checked on the **first accessor** (the
first property segment after the root) before resolving the path:

1. If the root is not `values`, `data` or `services` → **allowed** (no gating for `meta`,
   `permissions`, `args`, `$self`, `$parent`, `$root`).
2. If the snapshot is absent (`undefined`/`null`) or `snapshot.superuser === true` → **allowed**
   (bypass).
3. Otherwise a snapshot is active and non-superuser:
   - If the first accessor is not a property segment — i.e. the path is a **bare namespace root**
     (`values`, `data`, `services` with no accessor) or the first accessor is a bracket index
     (`values[0]`, `data[$index]`; dynamic non-property access) — → **deny**
     `EXPR_PATH_UNAUTHORIZED` (defense-in-depth).
   - Select the namespace allowlist: `allowedValueFields` for `values`, `allowedDataKeys` for
     `data`, `allowedServices` for `services`.
   - If the allowlist is **undefined**:
     - **facts-only / empty snapshot** (none of the three allowlists is defined) → **allow**
       named property fields (`values.name`, `data.record`, `services.currency`);
     - **mixed snapshot** (at least one of the three allowlists is defined) → **deny**
       `EXPR_PATH_UNAUTHORIZED` for the namespace whose allowlist is undefined.
   - If the allowlist is defined (including an empty array/Set) → **allow** iff the first segment
     is a member, else **deny** `EXPR_PATH_UNAUTHORIZED`. A present-but-empty allowlist denies
     every field in that namespace.
4. Denial fails evaluation with `EXPR_PATH_UNAUTHORIZED` (conformance `expect.kind = "denied"`,
   `reason` `unauthorized-field` for `values`/`data`, `unauthorized-service` for `services`).
   Non-gated roots are never denied; a path that is authorized but does not resolve yields
   `EXPR_PATH_MISSING` (e.g. the legacy `perm-args-always-readable` case, or
   `permissions.facts.missing`).

### 4.3 Host pre-filter builder (optional host step)

The canonical host scope builder (`buildPermissionFilteredScope`) produces a filtered copy
before evaluation:

- snapshot absent, `null` or `superuser === true` → scope returned unchanged (shallow copy);
- otherwise `values`, `data`, `services` are filtered to keys present in the respective allowlist
  (an undefined allowlist filters that namespace to `{}`); `permissions`/`meta`/`args` survive
  intact.

This builder is a host-side defense-in-depth optimization. Conformance runners apply the
evaluator rules of §4.2 directly to the case scope + snapshot; the legacy reference harness also
runs the builder for case-level `permissions` cases and produces identical outcomes for all
fixtures (verified below).

### 4.4 Legacy permission compatibility (verified)

`superuser` is reserved for host adapters; document expressions MUST NOT depend on it being
`true`. The 122 golden fixtures remain compatible with §4.2:

- 9 files / 122 cases; every fixture declares `scope.permissions` on 112 cases (empty `{}`: 79
  cases; facts-only `{facts:{...}}`: 11 cases; allowlists/superuser: 22 cases) and 10 cases use
  case-level `permissions` (`permission-denial.json`); 79+11+22+10 = 122.
- The 15 permission-focused cases (10 `perm-*` in `permission-denial.json` + `path-01`,
  `path-02`, `path-03`, `path-05`, `path-07`) match §4.2 exactly:

| Case id | Path / snapshot | Outcome under §4.2 |
|---|---|---|
| `perm-allowed-field` | `values.name`, allowedValueFields `["name"]` | allowed → value `"Alice"` |
| `perm-denied-field` | `values.salary`, allowedValueFields `["name"]` | `EXPR_PATH_UNAUTHORIZED` |
| `perm-denied-field-in-op` | `values.salary` inside `add` | `EXPR_PATH_UNAUTHORIZED` |
| `perm-allowed-service` | `services.currency`, allowedServices `["currency"]` | allowed → `"USD"` |
| `perm-denied-service` | `services.stripeKey`, allowedServices `["currency"]` | `EXPR_PATH_UNAUTHORIZED` |
| `perm-allowed-data-key` | `data.product.price`, allowedDataKeys `["product"]` | allowed → `9.99` |
| `perm-denied-data-key` | `data.secret`, allowedDataKeys `["product"]` | `EXPR_PATH_UNAUTHORIZED` |
| `perm-facts-always-readable` | `permissions.facts.canApprove`, facts only | ungated → `true` |
| `perm-args-always-readable` | `args.q`, facts only, `args` empty | ungated → `EXPR_PATH_MISSING` |
| `perm-superuser-bypass` | `values.salary`, `superuser: true` | bypass → `50000` |
| `path-01` | `values.qty`, allowedValueFields `["qty"]` | allowed → `5` |
| `path-02` | `values.customer.address.zip`, allowedValueFields `["customer"]` (first segment gated) | allowed → `"12345"` |
| `path-03` | `data.items[0].price`, allowedDataKeys `["items"]` | allowed → `9.99` |
| `path-05` | `permissions.facts.canApprove`, `{facts:{...}}` | ungated → `true` |
| `path-07` | `values.missing`, allowedValueFields `["missing"]` | allowed then missing → `EXPR_PATH_MISSING` |

Examples for facts-only, mixed, bare-root and superuser snapshots are in
[`../examples/positive/conformance/permissions-fixture.json`](../examples/positive/conformance/permissions-fixture.json)
and tested by `test/permission.test.mjs`.

### 4.5 Legacy helper reconciliation (`pathAuthorization()`)

Normative behavior is the canonical evaluator `checkPathAuthorization` codified in §4.2; for host
pre-filtering, `buildPermissionFilteredScope` (§4.3) is the documented builder. The TypeScript
reference core (`src/expressions/`) implements §4.2 directly: facts-only and empty snapshots allow
named property fields; a namespace with an `undefined` allowlist is denied only in a mixed snapshot.
The standalone validator helper `pathAuthorization()` in
`packages/ui-schema/src/expressions/permission-scope.ts` currently returns `'denied'` when a
namespace allowlist is `undefined` ("absent allowlist = deny all"), which **contradicts** §4.2 for
facts-only/empty snapshots. Parent reconciliation of `pathAuthorization()` is tracked in WP-UI-18;
until then `pathAuthorization()` is not authoritative for facts-only snapshots, and documents,
conformance and the reference core follow §4.2.

## 5. Operators

Operators are a closed set of **27**. `arity` is exact; variadic operators use
`minArgs`/`maxArgs`. Unknown operators and arity violations are `EXPR_OP_ARITY` (arity and
membership are checked by semantic validation and at evaluation; see §9.2). The canonical
operator table lives in `@bitcode/ui-json` `operators.ts` (`OPERATOR_SPECS`; `mod` and `neg` are
canonical members added for expression-text `%`/unary `-` and operator call forms) and mirrors the
frozen `@bitcode/ui-schema` `PORTABLE_OPERATORS` plus the additive `mod`/`neg` rows; the names and
arities below are locked by `test/operators.test.mjs`.
Operand type mismatches are `EXPR_OP_TYPE`. There is **no implicit coercion**:
strings are not numbers; numbers are not booleans; null is not zero/false. Only explicit operators
change representation.

| Op | Family | Arity | Operands | Semantics |
|---|---|---|---|---|
| `eq` | comparison | 2 | any | Deep equality (primitives by value; arrays/objects structurally; types must match, `1 != "1"`). A `null` operand → `EXPR_OP_TYPE`. |
| `ne` | comparison | 2 | any | Negation of `eq`; a `null` operand → `EXPR_OP_TYPE`. |
| `gt` | comparison | 2 | number | Numeric greater-than. |
| `gte` | comparison | 2 | number | Numeric greater-or-equal. |
| `lt` | comparison | 2 | number | Numeric less-than. |
| `lte` | comparison | 2 | number | Numeric less-or-equal. |
| `and` | boolean | ≥2 | boolean | Logical AND, left-to-right short-circuit; returns boolean. |
| `or` | boolean | ≥2 | boolean | Logical OR, left-to-right short-circuit; returns boolean. |
| `not` | boolean | 1 | boolean | Logical NOT. |
| `add` | arithmetic | 2 | number | Numeric addition. |
| `sub` | arithmetic | 2 | number | Numeric subtraction. |
| `mul` | arithmetic | 2 | number | Numeric multiplication. |
| `div` | arithmetic | 2 | number | Numeric division; divisor `0` → `EXPR_OP_DIV_ZERO`. |
| `mod` | arithmetic | 2 | number | Numeric remainder; divisor `0` → `EXPR_OP_DIV_ZERO`. |
| `neg` | arithmetic | 1 | number | Numeric negation. |
| `sum` | aggregation | ≥1 | list | Sum of all numbers across the given list args (empty total = 0). Non-number elements → `EXPR_OP_TYPE`. |
| `count` | aggregation | ≥1 | list | Total number of elements across the given list args. |
| `min` | aggregation | ≥1 | list | Minimum number across all elements. Empty → `EXPR_OP_TYPE`. |
| `max` | aggregation | ≥1 | list | Maximum number across all elements. Empty → `EXPR_OP_TYPE`. |
| `avg` | aggregation | ≥1 | list | Arithmetic mean across all elements. Empty → `EXPR_OP_TYPE`. |
| `concat` | string-list | ≥0 | any | Concatenate strings or lists of the same family; empty args → empty string. Mixed families → `EXPR_OP_TYPE`. |
| `contains` | string-list | 2 | any | `(haystack, needle)`: string substring or array membership (deep equality). |
| `startsWith` | string-list | 2 | string | String prefix test. |
| `endsWith` | string-list | 2 | string | String suffix test. |
| `isEmpty` | null-empty | 1 | any | True for `null`, `""`, `[]`, `{}`; false otherwise. |
| `isNotEmpty` | null-empty | 1 | any | Negation of `isEmpty`. |
| `coalesce` | null-empty | ≥2 | any | First non-null argument; `null` if all are null. |

`mod` and `neg` are canonical operators (the table above has 27 rows), added for the
expression-text forms `x % y` → `op mod` and non-literal unary negation `-x` → `op neg`, and
available in canonical AST and operator call form (`mod(x, y)`, `neg(x)`) like every other
row. Negative numeric literals fold into `literal` (including `-0` normalizing to `0`). The
frozen legacy semantics are unchanged; the 214 frozen expression conformance fixtures remain
byte-identical.

`if` (node, not operator) is the only conditional AST node. In authoring text syntax, `&&`, `||`,
`!`, ternary `?:` and the A5 sugar (`== null`, `??`, `?.`, call-form operators) canonicalize to
these same operators and nodes ([expression-text-v1.md](expression-text-v1.md)); there is no
arithmetic on strings/dates (use builtins). Text `x == null` / `null == x` canonicalizes to
`call types.isNull(x)`; the canonical AST `eq`/`ne` with a `null` literal remains `EXPR_OP_TYPE`.

Clarification (legacy-authoritative, non-breaking): the 122 legacy fixtures are canonical where the
table above is terse. `eq`/`ne` reject a `null` operand with `EXPR_OP_TYPE` (use `coalesce` or
`isEmpty` for null handling), and `min`/`max`/`avg` over an empty list (or empty total) raise
`EXPR_OP_TYPE` rather than returning `null`; `sum` over an empty list remains `0` and `count`
remains `0`.

## 6. Calls and builtins

- Builtins are grouped by namespace: `math.*`, `string.*`, `array.*`, `date.*`, `format.*`,
  `validate.*`, plus the additive A5 `types.*` namespace (the canonical manifest is the
  `@bitcode/ui-schema` builtin manifest; its names and argument shapes are part of this contract),
  plus the v1 completeness namespaces `i18n.t` and `object.get` (§6.1/§6.2). Adding a builtin is
  additive only if every required runtime implements it and conformance covers it; the 70-name
  legacy registry plus the additive A5 builtins (`types.isNull`, `types.toNumber`,
  `array.append`, `array.removeAt`, `array.concat`) and `i18n.t`/`object.get` forms the complete v1
  expression builtin surface (**77 names** in the canonical manifest). Additive A5 builtins (they do
  not change the 214 frozen cases): `types.isNull(any) -> boolean` (true only for `null`),
  `types.toNumber(any) -> number | null` (finite number as-is; whitespace-trimmed finite decimal
  string matching `^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$` -> number; otherwise
  `null`), `array.append(array, item) -> array` (new array),
  `array.removeAt(array, index) -> array` (new array; non-integer index -> `EXPR_CALL_ARG_TYPE`;
  negative/out-of-range index returns a copy unchanged), `array.concat(array, array) -> array` (new
  array).
- `date.now` is the **only** non-deterministic builtin: it reads the injected clock (§8), never
  the platform clock.
- `date.*` functions take explicit timezone arguments; `format.*` take explicit locale arguments.
  There is no ambient locale/timezone.
- Higher-order `array.find/filter/map/reduce/sort` accept a lambda AST passed as a value (the
  `args.fn` convention in the baseline contract): the lambda is an expression AST node (not a
  closure) evaluated per element with `$self`/`$index`/`args` bound. No separate lambda literal
  AST node kind exists; canonical text lambdas are the body AST with parameters rewritten per
  [expression-text-v1.md](expression-text-v1.md) §8, and higher-order call lambda-position
  arguments carry that body AST as the lambda value.
- Lambda-position resolution is deterministic, with no runtime type probing: at the lambda
  argument position (the 2nd argument) of the higher-order builtins, an argument that is exactly a
  canonical `path` node with path `args.fn`, `args.outer`, or `args.inner` is a **legacy lambda
  reference** and is resolved from the evaluation scope's `args` at the call boundary (missing
  path → `EXPR_PATH_MISSING`; non-AST value → `EXPR_CALL_ARG_TYPE`; valid AST → used as the
  lambda). Every other lambda-position argument is an **inline lambda body AST** and is passed
  through as-is without call-boundary evaluation, including bodies consisting only of paths such
  as `args.k`, `args.rec`, `args.array`, `args.index`, `args.acc`, `args.other`, or `args.nope`;
  those paths are evaluated per element inside the lambda frame (so `x => args.nope` returns `[]`
  for an empty array and raises `EXPR_PATH_MISSING` for a non-empty array). Limitation: an inline
  lambda whose entire body is exactly `args.fn`, `args.outer`, or `args.inner` is indistinguishable
  from a legacy reference and is treated as one (fail-loud `EXPR_CALL_ARG_TYPE` when its value is
  not an AST).
- Lambda binding rules: the AST is supplied as a lambda value (for example `args.fn` or an inline
  lambda-position argument AST) and is validated as an expression AST; an invalid AST or non-AST
  value raises `EXPR_CALL_ARG_TYPE`. Validation happens **eagerly at the call boundary** — each
  higher-order builtin validates its lambda argument once before iterating, so
  `array.map/filter/find/reduce` over an empty array and `array.sort` over zero or one element
  still reject an invalid lambda with `EXPR_CALL_ARG_TYPE` (the error carries the call node
  `nodePath`, as for non-empty arrays); a valid lambda over an empty array returns `[]`, `null`,
  or the initial accumulator as applicable. The lambda frame inherits `values`/`meta`/`data`/
  `services`/`permissions` and a shallow copy of `args`, with `$self` bound to the current element
  (or comparator argument `a`), `$index` to the element index (usable only as a bracket index),
  `$parent` to the outer `$self`, and `$root` preserved from the outer binding. Higher-order
  builtins add `args.array` (`map`/`filter`/`find`), `args.acc` (`reduce`) and `args.other` (`sort`
  comparator argument `b`). Predicates must return a boolean strictly and comparators a finite
  number (`EXPR_CALL_ARG_TYPE` otherwise); `array.sort` without a lambda orders all-number arrays
  numerically ascending and other arrays by UTF-16 code units, and all sorts are stable. Lambda
  evaluation shares the outer step budget and propagates errors unchanged.
- Nested lambdas: lambda text/semantic value may appear nested inside the body of another lambda
  at higher-order call lambda positions (for example
  `array.map(groups, g => array.map(g.vals, v => v * g.factor))`). Canonical AST remains the
  existing five node kinds: each lambda body uses `$self` for its own parameter, `args.*` for
  builtin-specific parameters, and `$parent` for the immediately enclosing lambda parameter.
  Nesting is bounded to a maximum of **2 lambda levels** (one enclosing capture via `$parent`),
  enforced statically as `EXPR_TEXT_LAMBDA_DEPTH`; deeper nesting is rejected because v1 has no
  closures and each lambda frame exposes exactly one `$parent` slot. Returning a lambda as a
  first-class value (for example a bare `x => y => x + y` in a value/return position) is a
  permanent non-goal (`EXPR_TEXT_SYNTAX`); lambdas are only valid at lambda argument positions.
  Lambda nesting depth counts toward the AST depth limit (64), and nested lambda evaluation shares
  the 10,000-step budget and propagates errors unchanged; arity/parameter validation happens
  eagerly at each call boundary as above. Nested lambdas never add new node kinds and never alter
  the 214 frozen conformance cases.
- `i18n.t(key, params?, locale?) -> string` is the v1 completeness translation builtin (§6.1).
  `object.get(value, path, default?) -> any` is the v1 JSONPath-lite value helper (§6.2). Both are
  pure for a fixed scope/catalog/locale and never read ambient host globals.
### 6.1 `i18n.t(key, params?, locale?)`

- Arguments: `key` (string expression; must match the i18n key grammar
  `^[a-z][a-zA-Z0-9_]*(\.[a-z][a-zA-Z0-9_]*)*$`; a non-string key is `EXPR_I18N_ARG_TYPE`, a
  malformed key string is `EXPR_I18N_MESSAGE_INVALID`); `params` (optional object mapping
  placeholder/category names to values; non-object is `EXPR_I18N_ARG_TYPE`); `locale` (optional
  string BCP 47 tag; non-string is `EXPR_I18N_ARG_TYPE`). Wrong argument count is
  `EXPR_CALL_ARG_TYPE`.
- Locale resolution: explicit `locale` argument, else `meta.locale` from the evaluation scope when
  it is a string, else the host injected default locale (`en`). Fallback chain is
  exact normalized locale (for example `pt-BR`) → base language (`pt`) → `en` → the key itself.
- Catalog: the host provides a read-only message catalog map `locale -> key -> message` through the
  expression host (`i18nCatalog`); `i18n.t` never reads files, network, globals or platform
  `Intl` state. Missing key across the fallback chain emits one warning
  `UI_I18N_KEY_MISSING` per missing-key lookup/evaluation (reported through the host diagnostic
  sink; there is no cross-call deduplication, so each repeated evaluation of a missing key emits
  its own warning) and returns the key string. Missing/empty catalog is treated as missing keys
  (never throws).
- Message format (closed ICU subset): plain text, `{name}` simple interpolation,
  `{name, plural, =0{...} one{...} other{...}}` and `{name, select, value{...} other{...}}`.
  Whitespace inside the message is significant; single quotes escape syntax (`'{'`/`'}'`, `''` is
  a literal quote). Nested braces are allowed up to depth 4; other ICU argument types/formats
  (number/date/time/selectordinal/custom) or malformed braces/categories are
  `EXPR_I18N_MESSAGE_INVALID`. Plural categories are the closed set `zero`, `one`, `two`, `few`,
  `many`, `other` plus exact `=N` integer selectors; required `other` branch; selection uses the
  host-injected plural rules for the resolved locale, with `#` in a plural branch replaced by the
  formatted number. Select matches exact string keys (else `other`).
- Params validation: simple interpolation accepts string, number, boolean, null (stringified:
  `null` -> empty string per ICU? canonical: `null` -> `""`; boolean -> `"true"`/`"false"`;
  numbers -> canonical decimal without locale separators); objects/arrays as simple values or
  plural numbers as non-finite are `EXPR_I18N_ARG_TYPE`. Plural param must be a finite number;
  select param must be a string (`EXPR_I18N_ARG_TYPE`). A referenced placeholder/category variable
  missing from `params` is `EXPR_I18N_ARG_MISSING`. Extra params are ignored. Missing `params` for
  a message with placeholders is `EXPR_I18N_ARG_MISSING`; missing params for a placeholder-free
  message is allowed.
- SSR/hydration parity: output is a pure deterministic function of key, params, injected catalog
  and resolved locale. SSR uses the request locale; client hydration uses the snapshot locale and
  catalog; for the same locale/catalog/params the returned string MUST be byte-identical on both,
  and `i18n.t` never mutates scope/catalog state. If hydration locale differs from the SSR snapshot
  locale, the hydration mismatch rules of `spec/runtime-v1.md` §9 apply (`HYDRATION_MISMATCH`).

### 6.2 `object.get(value, path, default?)`

- Arguments: `value` (any JSON value; evaluated normally with scope permission gating applying to
  its path expressions), `path` (non-empty string), `default` (optional any JSON value; omitted
  means `null`). Wrong argument count is `EXPR_CALL_ARG_TYPE`.
- JSONPath-lite path grammar (closed, no new expression syntax and no wildcards): optional leading
  `$` then dot-property segments `[A-Za-z_$][A-Za-z0-9_$-]*` separated by `.`, and/or bracket
  numeric index `[digits]` (`0 <= n <= 2^53-1`, leading zeros allowed, normalized) or bracket
  quoted key `["key"]`/`['key']`; e.g. `a.b[0].c`, `$.items[2]["display-name"]`. Empty path,
  wildcards (`*`), recursive descent (`..`), filters/slices/unions and malformed brackets are
  `EXPR_OBJECT_PATH_INVALID`. Prototype-pollution segments (`__proto__`, `constructor`,
  `prototype`) are forbidden in any segment (`EXPR_OBJECT_PATH_INVALID`).
- Resolution: own-property access only (`Object.hasOwn`); traversing objects/arrays; for the root
  path `$` (zero segments) the root is returned only when it is an object or array, and a
  primitive or `null` root returns the `default` argument (when provided) or `null`; missing
  property, out-of-range index, `null`/primitive intermediate, or root not object/array returns the
  `default` argument (when provided) or `null`. Array traversal uses numeric index segments only;
  property access on an array (for example `length`) is not supported and returns the default.
  Never throws for missing data; never mutates `value`. Result is deterministic and locale-neutral.
  This helper is value access only, not a replacement for scope path expressions (which retain
  permission gating and missing-path errors).

- Date/format pattern tokens (clarification, non-breaking): `date.format` and `format.date` accept
  the tokens `yyyy` (zero-padded year), `yy` (absolute year modulo 100, two digits, zero-padded),
  `MM`/`M`, `dd`/`d`, `HH`/`H`, `mm`/`m`, `ss`/`s`, `SSS` (milliseconds), and localized
  `MMMM`/`MMM`/`EEEE`/`EEE`; other characters pass through literally. Year formatting follows the
  year field of `date.toISO` (ISO-8601): years `0000`-`9999` format as exactly 4 zero-padded
  digits (year 1 -> `yyyy` `0001`, `yy` `01`; year 0 -> `yyyy` `0000`, `yy` `00`); years outside
  `0000`-`9999` (reachable through timezone-offset arithmetic, e.g. `0000-01-01T00:30:00+02:00`
  in UTC is year -1) use the ISO-8601 expanded form, a sign `+`/`-` followed by 6 zero-padded
  digits (`-000001`, `+010000`), identical to `date.toISO`; `yy` is `abs(year) mod 100`
  zero-padded to 2 digits (`-000001` -> `01`, `+010000` -> `00`). There is no single-`y` token
  (a lone `y` is emitted literally). This is an **intentional, pinned drift** from the legacy
  `@bitcode/ui` formatter, whose `yyyy`/`yy` emit the platform `Intl` year string without 4-digit
  padding (`1`/`1` for year 1) and whose era-less `Intl` year misrenders astronomical year 0 as
  `1` (`0001`/`01`); the legacy 122 fixtures never exercise years below 1000 or non-positive
  years.
- Platform/host functions are not callable from documents (§1 `call`).
- Inline computed and external pure exports are called through the same `call` node; their
  parameter count is checked (`LOGIC_ARITY_MISMATCH`).

## 7. Budgets and determinism

| Guard | Value | Error |
|---|---|---|
| AST nesting depth | 64 | `EXPR_DEPTH_EXCEEDED` |
| Evaluation steps (one per node visit) | 10,000 | `EXPR_STEP_BUDGET_EXCEEDED` |
| Computed/export recursion cycle | — | `EXPR_CYCLE` |

- Evaluation is deterministic for a fixed scope, injected clock and injected locale.
- Computed/export calls MUST be acyclic; recursive references (direct or indirect) are rejected at
  validation time with `EXPR_CYCLE` (no recursion in v1).
- No ambient globals (`window`, `document`, `process`, `globalThis`, `fetch`, filesystem) are
  reachable from expressions. Any host value is explicit scope data.

## 8. Injected clock, locale and host state

- `date.now` and date defaults MUST use a host-injected clock value. SSR MUST inject a fixed
  request clock; tests and conformance inject explicit clock/locale values.
- Locale for `format.*`/`date.*` is always an explicit argument in v1; the host MAY expose the
  current locale as `meta.locale` data for documents to pass explicitly. `i18n.t` resolves its
  locale from its explicit argument, then `meta.locale`, then the host injected default locale;
  its message catalog and plural rules are injected host state (read-only) and are never read
  from ambient platform globals. Reference host additions (optional/additive): `i18nCatalog`,
  `i18nPluralRules(locale, count)`, and `diagnosticSink(diagnostic)` (receives one
  `UI_I18N_KEY_MISSING` warning per missing-key lookup/evaluation, with no cross-call
  deduplication; deterministic defaults apply when absent, including a built-in plural category
  table for common locales).
- Timezone is always explicit per `date.*` contract; no ambient timezone.
- No randomness exists in v1.

## 9. Error object and codes

Error object shape (matches `@bitcode/ui-schema`'s `ExpressionError`):

```json
{
  "code": "EXPR_PATH_MISSING",
  "message": "Human-readable message.",
  "nodePath": "op.args[1].call",
  "path": "values.customer.name",
  "suggestions": ["otherFn"]
}
```

`code` and `message` are REQUIRED; `nodePath` (dotted AST node path), `path` (resolved data path)
and `suggestions` (top-K similar names for typos) are optional. Diagnostics lifted into the
general diagnostic shape keep the same `code` ([diagnostics-v1.md](diagnostics-v1.md)).

`nodePath` convention (clarification, non-breaking): a non-root node's path is
`<location>.<kind>`, where child locations append `args[i]` for `op`/`call` and `test`/`then`/`else`
for `if` (for example `op.args[1].call`, `if.then.path`); field errors append `.<field>` to the
node path (for example `call.fn`, `literal.value`, `literal.extra`, `op.args`); operand type errors
use the offending operand node path (for example `op.args[1].literal`). At the root, node-level
errors (non-object, missing/unknown `kind`) omit `nodePath`, operator membership/arity errors use
`op`, and field-level errors use `<kind>.<field>` (for example `literal.value`, `call.fn`,
`op.args`); a root malformed path carries only `path`. `path` is the canonical dot/bracket path for
missing/unauthorized errors and the raw path string for `EXPR_PATH_MALFORMED`.

Canonical `EXPR_*` vocabulary (v1 final; legacy 14 plus v1 completeness codes):

| Code | Trigger |
|---|---|
| `EXPR_PATH_MISSING` | Path is syntactically valid and authorized but the property/index does not exist or traverses `null`/primitive. |
| `EXPR_PATH_UNAUTHORIZED` | Path reads a `values`/`data`/`services` entry denied by the permission snapshot. |
| `EXPR_PATH_MALFORMED` | Path violates §3 grammar. |
| `EXPR_OP_ARITY` | Unknown operator or wrong operator arity. |
| `EXPR_OP_TYPE` | Operand type mismatch (including non-boolean `if.test`/`and`/`or`/`not`). |
| `EXPR_OP_DIV_ZERO` | Division by zero. |
| `EXPR_CALL_UNKNOWN_FN` | `call.fn` does not resolve to a builtin, inline computed, or `uses` pure export (includes forbidden names). |
| `EXPR_CALL_FN_PLATFORM` | `call.fn` names a host/platform function that documents may not call. |
| `EXPR_CALL_ARG_TYPE` | Builtin/export call argument type or count mismatch at evaluation. |
| `EXPR_LITERAL_INVALID` | `literal.value` missing or not a JSON primitive. |
| `EXPR_NODE_INVALID` | Node is not an object, lacks `kind`, has unknown kind, or malformed `fn` syntax. |
| `EXPR_DEPTH_EXCEEDED` | AST nesting depth > 64. |
| `EXPR_STEP_BUDGET_EXCEEDED` | Evaluation steps > 10,000. |
| `EXPR_CYCLE` | Cyclic computed/export reference. |
| `EXPR_I18N_MESSAGE_INVALID` | `i18n.t` key/message shape or ICU subset syntax invalid. |
| `EXPR_I18N_ARG_MISSING` | `i18n.t` message placeholder/category variable missing from `params`. |
| `EXPR_I18N_ARG_TYPE` | `i18n.t` argument or param value has wrong type. |
| `EXPR_OBJECT_PATH_INVALID` | `object.get` path empty/malformed/forbidden segment or wildcard. |

Text-grammar codes (delivered by WP-UJ-02c; recorded in [diagnostics-v1.md](diagnostics-v1.md)):

| Code | Trigger |
|---|---|
| `EXPR_TEXT_SYNTAX` | Expression text fails the grammar of [expression-text-v1.md](expression-text-v1.md) (including invalid lambda params and lambda in a non-argument position). |
| `EXPR_TEXT_TOO_LONG` | Expression text exceeds 4096 UTF-16 code units, parser nesting exceeds 256 nested expression constructs, or canonical text AST depth exceeds 64 (see the text spec). |
| `EXPR_TEXT_LAMBDA_DEPTH` | Nested lambda nesting depth exceeds 2 levels. |

### 9.1 Legacy fixture compatibility (migration note)

The 122 golden expression cases in `@bitcode/ui-schema/test/fixtures/expressions/*.json` are the
canonical migration source. WP-UJ-01 does not copy or edit them; WP-UJ-02 brings them into
`conformance/expressions/` unchanged. Their expected outcomes are authoritative. Known cases
where the **current** `@bitcode/ui-schema` validator drifts and WP-UJ-02 MUST reconcile the
validator to the fixture expectation (never weaken the fixture):

| Legacy case id | Candidate | Canonical expectation | Current validator note |
|---|---|---|---|
| `err-op-unknown` | `op: "xor"` | `EXPR_OP_ARITY` | current validator emits `EXPR_NODE_INVALID`; reconcile validator to `EXPR_OP_ARITY` |
| `err-call-fn-undefined` | `call.fn: ""` | `EXPR_NODE_INVALID` | matches |
| `err-unknown-member-access` | `call.fn: "constructor"` | `EXPR_CALL_UNKNOWN_FN` | matches |
| `err-eval-like-fn` | `call.fn: "eval"` | `EXPR_CALL_UNKNOWN_FN` | matches |
| `perm-args-always-readable` | path `args.q` absent | `EXPR_PATH_MISSING` | matches |

Additional WP-UJ-02 note: the TypeScript reference core (`src/expressions/`) implements the
normative §4.2 evaluator rules directly (facts-only and empty snapshots allow named property
fields; an `undefined` namespace allowlist is denied only in a mixed snapshot). The legacy
`pathAuthorization()` helper in `packages/ui-schema/src/expressions/permission-scope.ts` still
returns `'denied'` for an `undefined` allowlist; parent reconciliation is tracked in WP-UI-18 and
does not change conformance expectations (see §4.5).

Legacy `PortableExpressionEnvelope` (`{ "schemaVersion": 1, "expr": <AST> }`) is an
`@bitcode/ui-schema` wrapper, **not** a ui-json expression node: it is not accepted by
`$defs.expression` and MUST NOT appear in a ui-json document, logic module or conformance v1
fixture. WP-UJ-02 migration unwraps the envelope (`schemaVersion` must be `1`, then use `expr`)
when reading legacy inputs; v1 artifacts carry bare ASTs only.

### 9.2 Validation order and unknown-operator path

Validation runs in one order with one canonical code per failure:

1. **Layer 1 — structural schema** (`schema/v1/*.schema.json`). Checks JSON shape, required
   fields, closed objects, literals as primitives, `fn` syntax grammar, path regex, and the
   value-or-expression rule (`kind` ∈ five kinds must be a valid expression). It does **not**
   enumerate operators, so an unknown operator is not pre-empted as `UI_SCHEMA_INVALID`.
2. **Layer 2 — semantic validation**: operator membership and arity (`EXPR_OP_ARITY`), forbidden
   function names (`EXPR_CALL_UNKNOWN_FN`), export/alias resolution and arity
   (`LOGIC_*`), name collisions, capability/profile checks (`PROFILE_*`), limits, cycles.
3. **Layer 3 — evaluation/compilation**: operand types (`EXPR_OP_TYPE`), missing/unauthorized
   paths (`EXPR_PATH_MISSING`/`EXPR_PATH_UNAUTHORIZED`), division by zero
   (`EXPR_OP_DIV_ZERO`), depth/steps budgets, directive resolution, RenderPlan emission.

Compatibility table:

| Input defect | Canonical code |
|---|---|
| Unknown operator name (`op: "xor"`) | `EXPR_OP_ARITY` |
| Wrong operator arity (`eq` with 1 or 3 args) | `EXPR_OP_ARITY` |
| `op.args` not an array | `EXPR_NODE_INVALID` |
| `call.fn` syntax invalid/empty | `EXPR_NODE_INVALID` |
| `call.fn` forbidden/unsafe name (`eval`, `constructor`) | `EXPR_CALL_UNKNOWN_FN` |
| `literal.value` missing/non-primitive | `EXPR_LITERAL_INVALID` |
| Unknown node `kind` / missing `kind` | `EXPR_NODE_INVALID` |
| Malformed path | `EXPR_PATH_MALFORMED` |
| Malformed expression-like object in a value-or-expression position (`{"kind":"path"}`) | structural schema rejection (`UI_SCHEMA_INVALID`); it is not a literal |

Conformance expression cases carry the candidate AST as an opaque object: invalid-on-purpose
ASTs (unknown kinds, malformed paths, unsafe names, unknown operators) MUST remain valid fixture
content.

## 10. Serialization

- Canonical serialization is plain JSON of the AST object; field order is insignificant.
- No `$schema`/`schema_version`/`specVersion` marker is added to ASTs or documents.
- Unknown fields on AST nodes are invalid; the canonical `expression` JSON Schema rejects them.
- Canonical output MUST NOT include evaluated values, scope contents, or secrets.
