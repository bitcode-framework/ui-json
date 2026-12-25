# ui-json expression text grammar v1

Normative authoring text grammar for expressions. Text is an authoring surface only: the compiler
canonicalizes it deterministically into the canonical expression AST defined in
[`expressions-v1.md`](expressions-v1.md), and RenderPlan/runtime never evaluate text. The AST node
kinds stay exactly five (`literal`, `path`, `op`, `call`, `if`) and the 214 frozen expression
conformance cases are unchanged.

> Implementation status: this document locks the grammar and canonicalization. The text parser is
> implemented by WP-UJ-02c in the TypeScript reference core (`parseExpressionText` in
> `src/expressions/text.ts`, exported from `@bitcode/ui-json` / `@bitcode/ui-json/expressions`); the
> `text-expressions` conformance suite is executed by the reference runner and passes all 133 cases
> (contract fixtures in `conformance/text-expressions/`). The grammar remains normative for every
> language implementation.

## 1. Positions that accept text

Expression text (a JSON string) is accepted wherever the position is **expression-typed**:

- `$if`, `elif[].when`, conditional action `if`/`when`, logic `if`/`elif[].when`, logic
  `match[].when`
- `$for` `$for` (shorthand), `items`, `key` and `where`
- logic computed `expr`, logic `forEach.in`, `for` `from`/`to`/`step`, `switch` subject, route
  `guard` (sync or guard `expr`), route `inputs`/redirect params/route `requirements`
  `params`/`when`, DataSource `when`
- the value of `{ "$expr": "<text>" }` wrappers in value-or-expression positions
- computed call arguments are expression nodes by construction
- style `{ "$expr": "<text>" }` wrappers

A plain JSON string in a value-or-expression position is a **literal string**, never an expression
(`{ "return": "args.placed" }` returns the literal text, not the value). Wrap with
`{ "$expr": "args.placed" }` for an expression.

## 2. Lexical structure

- Input is a string, maximum **4096 UTF-16 code units** (`EXPR_TEXT_TOO_LONG`). Length is
  measured in UTF-16 code units (equivalent to JavaScript `String.prototype.length`); Go and other
  implementations MUST count UTF-16 code units (not UTF-8 bytes and not Unicode scalar values).
  Canonical AST depth derived from text must not exceed **64** (`EXPR_TEXT_TOO_LONG`; depth is
  measured as in `expressions-v1.md`); evaluation depth/steps limits remain `EXPR_DEPTH_EXCEEDED` /
  `EXPR_STEP_BUDGET_EXCEEDED`. The reference parser also caps nested expression constructs at
  **256** (`EXPR_TEXT_TOO_LONG`): up to 256 nested constructs beyond the top-level expression are
  accepted and the 257th is rejected. This defensive parser-nesting cap is independent of the
  canonical AST depth limit, so it can reject an expression whose canonical AST depth is within 64
  (for example deeply parenthesized input with 257 nested parentheses has canonical AST depth 1).
- Whitespace (space, tab, CR, LF) separates tokens and is ignored elsewhere.
- **Comments are not part of the grammar** (no `//`, `/* */`, `#`). A comment marker is
  `EXPR_TEXT_SYNTAX`.
- Identifiers: `[A-Za-z_][A-Za-z0-9_]*`. Keywords: `true`, `false`, `null` (case-sensitive).
  There is no `undefined`, `typeof`, `new`, `this`, `function`, `let`, `var`, `const`, `if`, `else`,
  `for`, `while`, `return`, `export`, `import`, `eval`.
- Numbers: JSON-style decimal literals `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?`.
  Hex/octal/binary literals, `NaN`, `Infinity`, and numeric separators are rejected. A literal
  `-0` (including `-0.0`, `-0e3`) normalizes to the canonical literal value `0`.
- Strings: double-quoted (`"..."`) or single-quoted (`'...'`) literals. Escapes: `\"`, `\'`,
  `\\`, `\/`, `\b`, `\f`, `\n`, `\r`, `\t`, `\uXXXX` (4 hex digits). Any other escape, an unescaped
  control character, or an unterminated string is `EXPR_TEXT_SYNTAX`.
- Literals are restricted to JSON primitives: string, number, boolean, `null`. **Array and object
  literals are NOT part of the text grammar** (`EXPR_TEXT_SYNTAX`); build arrays/objects in the
  canonical AST or document data/state (this is the coordinator decision for v1).
- No regex literals, no template literals, no assignment (`=` is only part of `==`, `!=`, `>=`,
  `<=`, `=>`), no increment/decrement, no optional-call `?.(`, no spread.

## 3. Grammar (EBNF)

```ebnf
expression   = lambda | ternary ;
lambda       = [ "(" [ ident ( "," ident )* ] ")" | ident ] "=>" expression ;
ternary      = coalesce [ "?" expression ":" expression ] ;
coalesce     = or ( "??" or )* ;
or           = and ( "||" and )* ;
and          = equality ( "&&" equality )* ;
equality     = comparison ( ( "==" | "!=" ) comparison )* ;
comparison   = additive ( ( ">" | ">=" | "<" | "<=" ) additive )* ;
additive     = multiplicative ( ( "+" | "-" ) multiplicative )* ;
multiplicative = unary ( ( "*" | "/" | "%" ) unary )* ;
unary        = ( "!" | "-" ) unary | primary ;
primary      = number | string | "true" | "false" | "null"
             | call
             | path
             | "(" expression ")" ;
call         = ident ( "." ident )* "(" args ")" ;
path         = ( ident | "$" ident ) path-accessor* ;
path-accessor = "?." ident | "." ident | "[" bracket-key "]" ;
bracket-key  = digits | "$index" | "$self" | "$parent" | "$root" | string ;
args         = [ expression ( "," expression )* ] ;
```

(Spaces in `"?. "` above are illustrative; the token is `?.`.)

Call recognition: an `ident` (or dotted `ident ( "." ident )*` chain) immediately followed by `(` is
a `call` primary: the dotted name is always a canonical `call` node syntactically, so
`values.x.fn(1)` canonicalizes to `{ "kind": "call", "fn": "values.x.fn", "args": [...] }` (it is
not a method call on a runtime value) and semantic validation rejects it as
`EXPR_CALL_UNKNOWN_FN` unless it resolves to a `uses` alias export or builtin namespace function.
Otherwise the leading `ident` begins a `path`. Call syntax is only a `call` primary: a call after a
path accessor (for example `data.items[0]` followed by argument parentheses) or after a
parenthesized/lambda expression is rejected with `EXPR_TEXT_SYNTAX` (for example a call after
`data.items[0]` reports "Method calls on path values are not part of the text grammar.").
`path-accessor` brackets follow the canonical path grammar of
`expressions-v1.md` §3: `digits` is a non-negative integer index (`[digits]`), the four index
sigils are `$index`/`$self`/`$parent`/`$root`, and a quoted key is accepted only when it
normalizes to a canonical property segment `.name` (matching `[A-Za-z_$][A-Za-z0-9_$]*` and not a
forbidden segment); see §4.

### 3.1 Precedence and associativity (lowest to highest)

| Level | Operators | Associativity |
|---|---|---|
| 1 | `x => expr` (lambda) | right (body is full expression; nested lambdas allowed up to depth 2, §8) |
| 2 | `cond ? a : b` | right |
| 3 | `??` | left |
| 4 | `\|\|` | left |
| 5 | `&&` | left |
| 6 | `==`, `!=` | left, non-chaining semantics (left-assoc) |
| 7 | `>`, `>=`, `<`, `<=` | left |
| 8 | `+`, `-` | left |
| 9 | `*`, `/`, `%` | left |
| 10 | unary `!`, `-` | prefix |
| 11 | path accessors: `.`, `?.`, `[...]` (on path bases only; no postfix calls) | left |
| 12 | primary literals, identifiers, dotted calls `name(.name)*(...)`, `$sigil`, parentheses | — |

Parentheses override precedence. `%` maps to the `mod` operator (with `math.mod` semantics; divisor
zero is `EXPR_OP_DIV_ZERO`). Unary `-` maps to `op neg` on a numeric expression; `-5` as a literal
is `{ "kind": "literal", "value": -5 }`. There is no `+` unary.

### 3.2 Length/chaining notes

- Chained comparison `a < b < c` parses left-associatively and is a type error at evaluation
  (`(a < b) < c` → `EXPR_OP_TYPE`); authors should write `a < b && b < c`.
- `==`/`!=` bind tighter than `&&`/`||`; `??` binds looser than `&&` so `a ?? b && c` is
  `a ?? (b && c)`.
- Lambda body extends to the end of the expression or enclosing parentheses: `x => x + 1`
  parses as `x => (x + 1)`. To pass a lambda as a call argument with trailing operators, parenthesize
  it: `map(xs, (x => x * 2))`.

## 4. Paths, scope roots and sigils

Path references use the same root-qualified grammar as canonical AST paths
(`expressions-v1.md` §3): root `values | meta | data | services | permissions | args`, then
segments `.name`, a numeric index `[digits]`, or a bracket index sigil
(`[$index]`, `[$self]`, `[$parent]`, `[$root]`).

- Quoted bracket keys (`values["first_name"]`) are accepted only when the decoded key normalizes
  to a canonical property segment (matches `[A-Za-z_$][A-Za-z0-9_$]*` and is not a forbidden
  segment) and canonicalize to `.name`; any other quoted key (for example `values["display-name"]`)
  is `EXPR_PATH_MALFORMED`.
- Arbitrary expressions in brackets (`[expression]`, for example `values[values.k]`) and
  fractional or negative indexes (`values[1.5]`, `values[-1]`) are **not supported** in expression
  text and are `EXPR_PATH_MALFORMED`, because a canonical `path` node is a string that cannot
  represent arbitrary/dynamic keys. Use `object.get` for JSONPath-lite dynamic/arbitrary key lookup.
- A bare identifier that is not `true`/`false`/`null`, not a builtin call, and not a computed name
  is rejected: there is no implicit/bare-name root (`EXPR_PATH_MALFORMED`).
- Sigils `$self`, `$parent`, `$root`, `$index` are written literally with `$` and may appear in
  path positions inside `$for`/composites (`$self.id`, `$index`, `$root.values.x` — root sigil
  rules per `expressions-v1.md` §2).
- Optional access: `a?.b.c` parses as a single `path` node with the additive `"optional": true`
  field; authorization runs before optional resolution (`EXPR_PATH_UNAUTHORIZED` wins).
  `a?.b?.c` is normalized to the same single optional path node (per-segment optional flags are not
  represented in v1).

## 5. Operators in text form

`eq` is written `==`, `ne` is `!=`, `and`/`or`/`not` are `&&`/`||`/`!`, arithmetic operators map to
`add`/`sub`/`mul`/`div`/`mod` (`%`), unary minus to `neg`, comparisons to `gt`/`gte`/`lt`/`lte`.
`isEmpty`, `isNotEmpty`, `sum`, `count`, `min`, `max`, `avg`, `concat`, `contains`,
`startsWith`, `endsWith`, `coalesce` are **operators** that also accept call form
(`isEmpty(x)`, `sum(xs)`, `not(x)`). All 27 operators (including canonical `mod` and `neg`) are
available; call form (`mod(x, y)`, `neg(x)`, etc.) maps to
`{ "kind": "op", "op": "<name>", "args": [...] }` and rejects wrong arity with `EXPR_OP_ARITY`
(call-form arity errors are reported as `EXPR_OP_ARITY` at canonicalization; builtin namespace
functions use `EXPR_CALL_ARG_TYPE` for argument count/type errors).

## 6. Calls and builtins

Calls are `name(args...)` or `namespace.name(args...)`:

- Builtin namespaces: `math`, `string`, `array`, `date`, `format`, `validate`, plus additive A5
  `types`, plus v1 completeness `i18n` (`i18n.t`) and `object` (`object.get`). The 70 legacy v1
  builtins (canonical manifest `src/expressions/builtins/manifest.ts`):
  - `math.*` (11): `abs`, `ceil`, `floor`, `round`, `min`, `max`, `pow`, `sqrt`, `mod`, `clamp`,
    `sign`
  - `string.*` (15): `concat`, `upper`, `lower`, `trim`, `split`, `contains`, `startsWith`,
    `endsWith`, `substring`, `replace`, `padLeft`, `padRight`, `slugify`, `length`
  - `array.*` (15): `sum`, `count`, `min`, `max`, `avg`, `includes`, `find`, `filter`, `map`,
    `reduce`, `sort`, `slice`, `compact`, `length`, `from`
  - `date.*` (17): `now`, `parse`, `format`, `addDuration`, `diff`, `startOfDay`, `endOfDay`,
    `startOfMonth`, `endOfMonth`, `isWeekend`, `isBefore`, `isAfter`, `daysInMonth`, `isLeapYear`,
    `toISO`, `fromISO`, `toUnix`, `fromUnix` (locale/timezone args explicit; `date.now` uses host
    `Clock`)
  - `format.*` (4): `number`, `bytes`, `percent`, `date`
  - `validate.*` (8): `isEmail`, `isURL`, `isUUID`, `isIP`, `isNumeric`, `isAlpha`, `isAlphaNum`,
    `isHexColor`
- Additive A5 builtins (text + AST):
  - `types.isNull(any) -> boolean` (true only for `null`)
  - `types.toNumber(any) -> number | null` (number as-is; valid numeric string → number; otherwise
    `null`)
  - `array.append(array, item) -> array`
  - `array.removeAt(array, index) -> array` (out-of-range returns the array unchanged)
  - `array.concat(array, array) -> array`
- v1 completeness builtins (text + AST, semantics in `expressions-v1.md` §6.1/§6.2):
  - `i18n.t(key, params?, locale?) -> string` (catalog/fallback/ICU subset)
  - `object.get(value, path, default?) -> any` (JSONPath-lite own-property lookup, no wildcards)
- Calls to inline computed exports use `<name>(...)`; external modules use `<alias>.<export>(...)`.
  Positional arguments map to `params`. Arity mismatch is `LOGIC_ARITY_MISMATCH`; recursion is
  `EXPR_CYCLE`.
- No method calls on values, no `new`, no dynamic function names. A dotted name resolves, in order,
  as: (a) `uses` alias + export, then (b) builtin namespace + function. Inline computed exports have
  no dot and are called as `<name>(...)`. A dotted name that is neither a `uses` alias export nor a
  builtin namespace function is `EXPR_CALL_UNKNOWN_FN` (or `LOGIC_REF_UNRESOLVED` for an unresolved
  `uses` alias).

## 7. Sugar (A5) canonicalization

| Text | Canonical AST | Notes |
|---|---|---|
| `x == null` / `null == x` | `{ "kind": "call", "fn": "types.isNull", "args": [<x>] }` | only the `null` literal triggers this; `x == y` stays `{ "kind": "op", "op": "eq", ... }` |
| `x != null` / `null != x` | `{ "kind": "op", "op": "not", "args": [{ "kind": "call", "fn": "types.isNull", "args": [<x>] }] }` | negation of the same sugar |
| `x ?? y` (chain) | `{ "kind": "op", "op": "coalesce", "args": [...] }` | left-assoc; all-null yields `null` |
| `a?.b.c` | `{ "kind": "path", "path": "a.b.c", "optional": true }` | authorization still first; `EXPR_PATH_UNAUTHORIZED` wins |
| `a ? b : c` | `{ "kind": "if", "test": <a>, "then": <b>, "else": <c> }` | lazy; `a` must be boolean |
| `!x` | `{ "kind": "op", "op": "not", "args": [<x>] }` | |
| `a && b` (chain) | `{ "kind": "op", "op": "and", "args": [...] }` | short-circuit, min 2 args |
| `a \|\| b` (chain) | `{ "kind": "op", "op": "or", "args": [...] }` | short-circuit, min 2 args |
| `isEmpty(x)`, `not(x)`, `sum(xs)`, `mod(x, y)`, `neg(x)` (any of the 27 operators) | `{ "kind": "op", "op": "<op>", "args": [...] }` | operator call form; wrong arity is `EXPR_OP_ARITY` |
| `-x` | `{ "kind": "op", "op": "neg", "args": [<x>] }` | literal negative numbers stay literal |
| `x % y` | `{ "kind": "op", "op": "mod", "args": [<x>, <y>] }` | |

`eq`/`ne` with a `null` literal in the **canonical AST** remains `EXPR_OP_TYPE` (frozen fixture
`null-eq-throws`/`null-ne-throws`). Only text `== null`/`!= null` canonicalizes to `types.isNull`.

## 8. Lambda text and higher-order builtins (A5)

Lambdas are only valid as function arguments to higher-order builtins (or a computed lambda value
where the existing lambda convention applies). There is no new AST node kind: lambdas canonicalize
to the existing convention using `args.fn` as the lambda value, the bound variables mapped into
`args` per the builtin contract:

| Text | Canonical binding convention |
|---|---|
| `x => expr` | one-parameter lambda: `x` is `$self` (i.e. `args.fn`'s parameter `$self`) |
| `(a, b) => expr` | two-parameter lambda: for `sort`, `a` is `$self` and `b` is `args.other` |
| `(acc, x) => expr` (reduce) | `acc` is `args.acc`, `x` is `$self` |

| Builtin | Lambda argument position | Signature |
|---|---|---|
| `array.map(array, fn)` | 2nd | `(item, index?) => value`; `item` = `$self`, second param (`index`) = `args.index` |
| `array.filter(array, fn)` | 2nd | `(item, index?) => boolean`; same mapping |
| `array.find(array, fn)` | 2nd | `(item, index?) => boolean`; same mapping |
| `array.reduce(array, fn, initial)` | 2nd | `(acc, item) => value`; `acc` = `args.acc`, `item` = `$self` |
| `array.sort(array, fn?)` | 2nd (optional) | `(a, b) => number`; `a` = `$self`, `b` = `args.other` |

- `$index` remains available inside the lambda body (current index).
- Nested lambdas are v1 normative: a lambda may appear in the lambda argument position of a
  higher-order builtin inside another lambda's body, for example
  `array.map(groups, g => array.map(g.vals, v => v * g.factor))`. Canonicalization keeps the five
  AST node kinds and the existing lambda convention: the inner lambda's own parameter becomes
  `$self`, builtin-specific parameters keep their existing `args.*` slots, and references to the
  immediately enclosing lambda's parameter become `$parent` (for example `g.factor` becomes
  `$parent.factor`). Maximum lambda nesting depth is **2** (one enclosing lambda capture); a
  deeper nesting emits `EXPR_TEXT_LAMBDA_DEPTH`. Returning a lambda as a first-class value (a
  lambda body that is itself an unapplied lambda or a lambda outside lambda argument position, for
  example standalone `x => y => x + y`) is not part of v1 and emits `EXPR_TEXT_SYNTAX`
  (`EXPR_TEXT_LAMBDA_NOT_FIRST_CLASS` is not a separate code; the reason is included in the
  diagnostic message). Captured lambda parameters are lexical: the inner body may reference
  `$parent` (the outer lambda's `$self`) and any scope roots, but not the outer lambda's other
  bound names; an unresolved bare identifier remains `EXPR_PATH_MALFORMED`.
- Lambda parameters must be unique identifiers and must not be the A4 reserved `args` names
  (`event`, `value`, `result`, `route`); a violation is `EXPR_TEXT_SYNTAX`. `fn`, `acc`, and
  `other` are allowed parameter names because parameters are rewritten positionally to canonical
  slots (`array.sort(..., (other, b) => other - b)` maps the first parameter to `$self` and the
  second to `args.other`; `array.reduce(..., (acc, x) => acc + x, 0)` maps `acc` to `args.acc`).
  Lambda arity is validated eagerly against the higher-order builtin at canonicalization
  (`EXPR_CALL_ARG_TYPE` for arity/type mismatch); evaluation shares the outer AST depth (64) and step
  budgets (10,000).
- Lambda-position evaluation is deterministic (see `expressions-v1.md` §6): at the 2nd argument of
  a higher-order builtin, an argument that is exactly a canonical `path` node with path `args.fn`,
  `args.outer`, or `args.inner` is a legacy lambda reference resolved from `args` at the call
  boundary (missing → `EXPR_PATH_MISSING`; non-AST → `EXPR_CALL_ARG_TYPE`; AST → used). All other
  lambda-position arguments are inline lambda body ASTs passed as-is without call-boundary
  evaluation, including bodies such as `x => args.k`, `x => args.rec`, `x => args.nope`, or
  `x => args.index`; the body paths are evaluated per element inside the lambda frame (`x =>
  args.nope` returns `[]` over an empty array and raises `EXPR_PATH_MISSING` over a non-empty
  array). Limitation: an inline body that is exactly `args.fn`/`args.outer`/`args.inner` is
  indistinguishable from a legacy reference and is treated as one (fail-loud `EXPR_CALL_ARG_TYPE`
  when its value is not an AST).
- A lambda expression is canonicalized to a canonical AST value following the existing lambda
  representation in `expressions-v1.md` (`args.fn` scope value or inline lambda-position AST,
  `$self`/`$parent`); no new node kind and no new operator.

## 9. Canonicalization

Text → canonical AST is a pure deterministic function:

1. Tokenize and parse per §2–§8.
2. Apply sugar normalization (§7) and operator call-form mapping (§5).
3. Fold literal negatives into `literal` nodes when directly written (`-5`), but `-(x)` stays
   `op neg`.
4. `a?.b.c` becomes a single `path` node with `"optional": true`.
5. Dotted/bare call names resolve as builtin namespace functions, inline computed, or `uses`
   aliases per §6; unknown names stay `call` nodes so semantic validation reports
   `EXPR_CALL_UNKNOWN_FN`/`LOGIC_REF_UNRESOLVED` with the source path.
6. Emit canonical AST with fields in canonical order: `kind` first, then kind-specific fields;
   `op`/`call` `args` in source order; `if` fields `test`,`then`,`else`.
7. Formatting back to text is not required to be byte-identical to source; `canonical AST` is the
   canonical form. `encode(decode(text))` canonical AST output MUST be deterministic and stable.

The canonical AST produced MUST validate against `ui-json.schema.json` `$defs.expression` and MUST
satisfy the evaluation semantics and error vocabulary of `expressions-v1.md` (including
`EXPR_PATH_UNAUTHORIZED` before optional resolution, `EXPR_OP_TYPE` for null `eq`/`ne`, and the
frozen 214 conformance cases).

## 10. Errors and limits

| Code | Trigger |
|---|---|
| `EXPR_TEXT_SYNTAX` | any grammar/lexing violation: unknown token, comment, array/object literal, forbidden keyword/construct, bad escape, unbalanced parentheses, invalid lambda params, lambda in non-argument position, missing `:` in ternary, trailing tokens |
| `EXPR_TEXT_TOO_LONG` | text length > 4096 UTF-16 code units, parser nesting > 256 nested expression constructs, or canonicalized AST depth > 64 |
| `EXPR_TEXT_LAMBDA_DEPTH` | nested lambda nesting depth > 2 levels |
| `EXPR_PATH_MALFORMED` | malformed path root/segment/bracket inside text |
| `EXPR_OP_ARITY` | operator call form with wrong arity |
| `EXPR_CALL_UNKNOWN_FN` / `EXPR_CALL_FN_PLATFORM` / `EXPR_CALL_ARG_TYPE` | builtin resolution/platform/arity/type errors from canonical AST validation |
| `EXPR_I18N_MESSAGE_INVALID` / `EXPR_I18N_ARG_MISSING` / `EXPR_I18N_ARG_TYPE` / `EXPR_OBJECT_PATH_INVALID` | builtin evaluation errors from `expressions-v1.md` §6.1/§6.2 |
| `LOGIC_ARITY_MISMATCH`, `LOGIC_REF_UNRESOLVED`, `EXPR_CYCLE` | computed/`uses` call errors surfaced statically |

Evaluation-time errors remain those of `expressions-v1.md` (`EXPR_*`). There is no evaluation of
text in RenderPlan/runtime.

## 11. Security

- No assignment, statement, loop, `eval`, `new`, reflection, regex, global/DOM/process access, or
  dynamic name construction. Text is parsed to a closed AST; only allowlisted scope roots,
  builtins, operators and computed exports are reachable.
- Permission authorization (`EXPR_PATH_UNAUTHORIZED`, see `expressions-v1.md` §4) is applied
  on the canonical AST path before optional access resolves.
- Resource limits (§2, §10) are enforced at parse/canonicalize time.

## 12. Conformance fixtures

Suite `text-expressions` fixtures use `{ "id", "text", "expect" }` cases where `expect` is
`{ "kind": "canonical", "ast": <canonical AST> }` or `{ "kind": "error", "code": "EXPR_TEXT_*" }`.
The reference runner executes this suite (canonical AST deep equality or exact error code contrast):
7 fixtures / 133 cases in `conformance/text-expressions/` (`sample.json` 3, `grammar.json` 30,
`sugar.json` 11, `lambdas.json` 15, `errors.json` 39, `operators.json` 27, `limits.json` 8; mirrored
by `examples/positive/conformance/text-expression-fixture.json`), covering all 27 operator call forms,
nested lambdas, sugar, grammar/paths/call forms, A4 reserved lambda params, errors and resource
limits (4096 UTF-16 code units, AST depth 64, parser nesting 256, `-0`). No fixture in
`conformance/expressions/*.json` is changed (13 files / 214 cases remain byte-identical).
