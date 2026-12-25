# ui-json codec v1

Normative rules for serialization syntaxes. **JSON is canonical** for wire format, RenderPlan,
formatter output and conformance. YAML 1.2 is a first-class authoring syntax; XML is a typed
UI-XML authoring codec in v1 scope (normative grammar in WP-UJ-02d). Codecs are **syntax only**: a document written in
YAML or XML decodes to the same JSON value and therefore the same semantics. No codec executes
content or adds a second semantic language. Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §12.

> Implementation status: codec implementation is out of scope for WP-UJ-02b. Codecs live in an
> optional package/subpath outside the zero-dependency core; the final codec spec is completed in
> WP-UJ-02d and the v1 tooling implementation is delivered in WP-UJ-06. Go/Flutter runtimes
> consume canonical JSON/RenderPlan only.

## 1. JSON (canonical)

- UTF-8, RFC 8259 JSON, no BOM, no comments, no trailing commas, no duplicate object keys, no
  non-finite numbers (`NaN`, `Infinity`).
- Canonical form (formatter output): 2-space indentation, object keys sorted ascending by UTF-16
  code units (except where a stable canonical ordering is explicitly specified by a schema), `\n`
  line endings, one trailing newline, no insignificant whitespace, strings escaped minimally per
  RFC 8259 (control characters, `"`, `\`).
- Canonical JSON of a document contains only canonical expression ASTs in expression positions
  (text expression canonicalization is part of compilation/formatter, `spec/expression-text-v1.md`).
- `decode(encode(value))` MUST equal `value` for every schema-valid JSON value.
- **JSONC** (comments) is authoring-only input in v1 (normative details in WP-UJ-02d); canonical wire JSON never contains comments.

## 2. YAML 1.2 (authoring, data mode, first-class)

YAML 1.2 core schema in **data mode** only. `.yaml`/`.yml` documents are accepted wherever `.json`
documents are, with identical meaning.

### 2.1 Accepted syntax

- YAML 1.2 core schema scalars: `null`/`~`/empty → `null`; `true`/`false` → booleans;
  integers/decimals/exponents per core schema → numbers; everything else → string.
- Plain mappings and sequences, flow mappings/sequences, block scalars (`|`, `>`), anchors/aliases,
  merge keys `<<` where unambiguous.
- All ui-json value-or-expression wrappers are ordinary YAML flow mappings, for example:
  `value: { $expr: "values.qty * 2" }` or `value: { $bind: "values.customer" }`.
- YAML is parsed purely as data; plain YAML is never executed.

### 2.2 Normative restrictions

| Case | Rule |
|---|---|
| Duplicate mapping key | error (fail-loud decode; never last-wins) |
| Aliases / merge keys | resolved to plain JSON data or rejected deterministically; resolution MUST NOT preserve shared references (no cycles). Circular aliases/cycles → error |
| YAML 1.1 booleans | `yes`/`no`/`on`/`off`/`y`/`n` are **strings**, never booleans |
| Timestamps | YAML timestamps are not in the core schema used; `2026-12-25` decodes as string unless quoted/typed as string, never as a date object |
| Numeric/no-type surprises | `.inf`, `.nan`, sexagesimal (`1:20`), `0o`/`0x` beyond YAML 1.2 core schema → strings or decode error; never non-JSON floats |
| Tags | Only standard `!!str`, `!!int`, `!!float`, `!!bool`, `!!null`, `!!map`, `!!seq` (and implicit resolution). Custom tags are rejected deterministically; opt-in sugar tags (`!expr`) are v1 scope (WP-UJ-02d) |
| Unknown/unsupported constructs | rejected deterministically with a decode diagnostic (`CODEC_*`), never silently ignored |
| Multidocument streams | not accepted in v1 (single document per file) |

### 2.3 Round-trip guarantees

- **Semantic round-trip:** `decode(encode(doc))` equals `doc` after canonical JSON normalization for
  every schema-valid document.
- **Encode idempotence:** `encode(decode(text))` is idempotent — encoding the result of a decode
  yields the same canonical YAML text on repeated passes.
- **Source round-trip is NOT guaranteed:** comments, whitespace, key order and anchors are not
  preserved.
- When encoding YAML, strings that could be misinterpreted (boolean-like, numeric-like, null-like,
  timestamp-like, or containing YAML indicators) MUST be quoted. `true`/`false` values must not
  encode as `yes`/`no`/`on`/`off`.
- Conformance semantics are identical across JSON and YAML: the same document decoded from either
  syntax produces the same RenderPlan/diagnostics.

## 3. XML (`UI-XML`, typed, v1 scope finalized in WP-UJ-02d)

- Direction: a **typed UI-XML** codec that is self-describing (its own grammar, not generic
  JSON-to-XML mapping), covering documents, logic and router artifacts. It is an optional codec; it
  does not add semantics.
- The detailed XML grammar is v1 scope and pinned in WP-UJ-02d; the following principles are
  already normative for this revision:
  - element/attribute names map deterministically to ui-json fields; value-or-expression wrappers
    are explicit elements/attributes (never attributes named after reserved wrapper keys with
    ambiguous values);
  - text content is data, never markup injection; no DTD/entity expansion (XXE rejected), no
    processing instructions/scripts;
  - round-trip is semantic only (`decode(encode(doc)) == doc` canonical), source formatting is not
    preserved;
  - the same schema validation and diagnostics apply after decoding.
- `ui/raw-html` content is inline HTML data inside a JSON/YAML string; it is never parsed by the
  UI-XML codec.

## 4. Package placement and zero-dependency core

- The zero-dependency `@bitcode/ui-json` core contains NO YAML/XML parser dependency and never
  executes codecs.
- Codecs live in an optional package or subpath (for example `@bitcode/ui-json/codec-yaml`,
  `@bitcode/ui-json/codec-xml`) with the host/editor tooling.
- Go/Flutter runtimes and SSR consume canonical JSON/RenderPlan only. Runtimes do not parse YAML.
- The Playground/editor may use the YAML codec for authoring while editing canonical JSON.

## 5. Tooling contract (formatter + canonicalization)

- Formatter input: any schema-valid document in JSON or YAML (authoring text, including text
  expressions).
- Formatter output: canonical JSON (or canonical YAML when requested), with expression text
  canonicalized to canonical ASTs per `spec/expression-text-v1.md`.
- Formatter is deterministic and idempotent on canonical input; formatting never changes semantics.
- Decode errors are fail-loud and carry a stable code and a location (line/column for YAML/XML) and
  the JSON path when known. Codec diagnostics use a `CODEC_*` prefix (for example
  `CODEC_YAML_DUPLICATE_KEY`, `CODEC_YAML_CYCLE`, `CODEC_YAML_UNSUPPORTED_TAG`,
  `CODEC_XML_INVALID`, `CODEC_JSON_DUPLICATE_KEY`); they are tooling diagnostics and never replace
  the document `UI_*`/`STYLE_*`/`LOGIC_*` diagnostics produced after decoding.

## 6. Permanent non-goals and boundaries

Preserve-format editing, binary codecs, encryption, schema-preserving YAML anchors on encode,
arbitrary custom YAML tags beyond the opt-in `!expr` sugar (projected to AST values in v1,
WP-UJ-02d), and comments in canonical wire JSON. JSONC authoring comments and the typed UI-XML
codec are v1 scope (WP-UJ-02d).
