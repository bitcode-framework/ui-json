# ui-json codec v1

Normative rules for serialization syntaxes. **JSON is canonical** for wire format, RenderPlan,
formatter output and conformance. JSONC and YAML 1.2 are first-class authoring syntaxes; typed
UI-XML v1 is a complete v1 codec (normative grammar in §3). Codecs are **syntax only**: a document
written in JSONC, YAML or XML decodes to the same JSON value and therefore the same semantics. No
codec executes content or adds a second semantic language. Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §12.

> Implementation status: codecs live in optional packages outside the zero-dependency core
> (§4). The v1 codec contract is complete in this document; the tooling implementation
> (packages, CLI, playground) is delivered by WP-UJ-06.
> The core reference runner (`src/conformance/runner.ts`) contains no codec imports: codecs
> are injected through `runConformance` options, and `scripts/run-conformance.mjs` injects the
> three codec packages, so the conformance suite `codec` runs (7/7 cases) and is no longer
> skipped.
> Go/Flutter runtimes consume canonical JSON/RenderPlan only. See "Implementation status
> (tooling)" at the end of this document for the delivered packages and commands.

## 1. JSON (canonical) and JSONC authoring

### 1.1 Canonical JSON

- UTF-8, RFC 8259 JSON, no BOM, no comments, no trailing commas, no duplicate object keys, no
  non-finite numbers (`NaN`, `Infinity`).
- Canonical form (formatter output): 2-space indentation, object keys sorted ascending by UTF-16
  code units (except where a stable canonical ordering is explicitly specified by a schema), `\n`
  line endings, one trailing newline, no insignificant whitespace, strings escaped minimally per
  RFC 8259 (control characters, `"`, `\`).
- Canonical JSON of a document contains only canonical expression ASTs in expression positions
  (text expression canonicalization is part of compilation/formatter, `spec/expression-text-v1.md`).
- `decode(encode(value))` MUST equal `value` for every schema-valid JSON value.

### 1.2 JSONC authoring comments

JSONC is an **authoring-only** input accepted wherever `.json` is accepted (`.jsonc` extension or
host flag); canonical wire JSON never contains comments.

- Accepted comment forms: line comments `// ...` to end of line, and block comments `/* ... */`
  (non-nested; unterminated block comment is `CODEC_JSONC_UNTERMINATED_COMMENT`).
- Comments are replaced by a single space before JSON parsing so tokens never merge; a comment
  inside a string literal is plain string content (not a comment).
- Comments are allowed anywhere insignificant whitespace is allowed (before/after values, between
  tokens, inside objects/arrays); a comment between a key and `:` or in place of a separator is
  treated as whitespace (valid if the remaining tokens form valid JSON).
- **Not allowed** in JSONC: trailing commas (comma before `}`/`]`), duplicate object keys, BOM,
  single-quoted strings, unquoted keys, template literals, hexadecimal numbers, `NaN`/`Infinity`.
  These fail loud: `CODEC_JSONC_TRAILING_COMMA`, `CODEC_JSON_DUPLICATE_KEY`,
  `CODEC_JSONC_BOM`, `CODEC_JSON_INVALID`.
- `//` or `/*` inside strings never starts a comment; line comments end at `\n`, `\r\n` or EOF.
- Decode errors carry line/column and JSON path when known. Comments are discarded on decode;
  `decode(encode(x))` has no comment representation (source round-trip is not preserved).
- JSONC decode is a pure syntax pre-pass (`stripComments` + strict JSON parse); schema validation
  and semantic diagnostics run on the decoded value exactly as for JSON.

## 2. YAML 1.2 (authoring, data mode + contextual tags)

YAML 1.2 core schema in **data mode** only. `.yaml`/`.yml` documents are accepted wherever `.json`
documents are, with identical meaning.

### 2.1 Accepted syntax

- YAML 1.2 core schema scalars: `null`/`~`/empty → `null`; `true`/`false` → booleans;
  integers/decimals/exponents per core schema → numbers; everything else → string.
- Plain mappings and sequences, flow mappings/sequences, block scalars (`|`, `>`), anchors/aliases
  resolved to independent copies (see §2.2).
- All ui-json value-or-expression wrappers are ordinary YAML flow mappings, for example:
  `value: { $expr: "values.qty * 2" }` or `value: { $bind: "values.customer" }`.
- YAML is parsed purely as data; plain YAML is never executed.

### 2.2 Contextual opt-in tags (`!expr`, `!logic`)

Two opt-in tags are part of the v1 YAML authoring contract. They are **syntax sugar only** and
decode to the standard value-or-expression wrapper:

- `!expr "<text>"` on a **string scalar** (plain, single/double-quoted or block scalar `|`/`>`
  with string form) decodes to `{ "$expr": "<text>" }` (exactly equivalent to writing the wrapper
  map). The text is expression authoring text canonicalized by the compiler/formatter per
  `spec/expression-text-v1.md`; the codec does not parse expressions.
- `!logic "<text>"` is the logic-intent authoring alias; it is accepted only on a string scalar and
  decodes to the **same** `{ "$expr": "<text>" }` wrapper (no new semantic field or value exists).
  Tooling may use the tag name only to select logic context diagnostics; semantics are identical.
- Tags apply to a scalar only; `!expr`/`!logic` on a mapping, sequence, null, number or boolean
  scalar is `CODEC_YAML_TAG_TYPE`. Tags are not valid on mapping keys, anchors/aliases themselves
  (tagging an alias node applies to the resolved scalar), or YAML directives.
- These two tags are the **only** custom tags accepted. Every other custom tag (`!include`,
  `!env`, `!!python/...`, `!foo`, …) is rejected deterministically with
  `CODEC_YAML_UNSUPPORTED_TAG` (never silently ignored, never executed).

### 2.3 Normative restrictions

| Case | Rule |
|---|---|
| Duplicate mapping key | error `CODEC_YAML_DUPLICATE_KEY` (fail-loud decode; never last-wins) |
| Aliases | resolved to plain, independent JSON values (deep copies, no shared references, no cycles); a cyclic alias → `CODEC_YAML_CYCLE` |
| Merge keys `<<` | **rejected** with `CODEC_YAML_MERGE_KEY_UNSUPPORTED` (merge keys are not part of YAML 1.2 core; no implicit merge) |
| Non-string mapping keys | **rejected** with `CODEC_YAML_NON_STRING_KEY` (prop/state/dataSources keys must be strings; no implicit key stringification) |
| Multi-document streams | **rejected** with `CODEC_YAML_MULTI_DOCUMENT` (single document per file; `---` document start marker is allowed only once at the top) |
| YAML 1.1 booleans | `yes`/`no`/`on`/`off`/`y`/`n` are **strings**, never booleans |
| Timestamps | YAML timestamps are not in the core schema used; `2026-12-25` decodes as string unless quoted/typed as string, never as a date object |
| Numeric/no-type surprises | `.inf`, `.nan`, sexagesimal (`1:20`), `0o`/`0x` beyond YAML 1.2 core schema → strings or decode error; never non-JSON floats |
| Tags | Only standard `!!str`, `!!int`, `!!float`, `!!bool`, `!!null`, `!!map`, `!!seq` (and implicit resolution) plus the opt-in `!expr`/`!logic` sugar (§2.2). Any other tag is `CODEC_YAML_UNSUPPORTED_TAG` |
| Unknown/unsupported constructs | rejected deterministically with a decode diagnostic (`CODEC_*`), never silently ignored |

### 2.4 Round-trip guarantees

- **Semantic round-trip:** `decode(encode(doc))` equals `doc` after canonical JSON normalization for
  every schema-valid document.
- **Encode idempotence:** `encode(decode(text))` is idempotent — encoding the result of a decode
  yields the same canonical YAML text on repeated passes.
- **Source round-trip is NOT guaranteed:** comments, whitespace, key order, anchors and the
  original `!expr`/`!logic` vs wrapper-map spelling are not preserved. Canonical YAML encoding
  writes the canonical wrapper maps (`{ $expr: ... }`), not custom tags.
- When encoding YAML, strings that could be misinterpreted (boolean-like, numeric-like, null-like,
  timestamp-like, or containing YAML indicators, or beginning with a custom tag indicator) MUST be
  quoted. `true`/`false` values must not encode as `yes`/`no`/`on`/`off`.
- Conformance semantics are identical across JSON, JSONC and YAML: the same document decoded from
  any syntax produces the same RenderPlan/diagnostics.

## 3. XML (`UI-XML` v1, typed, uniform grammar)

UI-XML is a **typed, uniform** XML codec covering ui-json documents, external logic modules,
router documents, component manifests and profile manifests. It is syntax only: decode yields the
same JSON value as JSON/YAML; schema and semantic validation run on the decoded value.

### 3.1 Lexical and document rules

- XML 1.0 (Fifth Edition), UTF-8, optional XML declaration `<?xml version="1.0" encoding="UTF-8"?>`.
  No DTD (`<!DOCTYPE ...>` → `CODEC_XML_XXE`), no entity declarations, no external entities, no
  XInclude, no processing instructions other than the XML declaration, no CDATA sections
  (`CODEC_XML_CDATA_UNSUPPORTED`), no comments preserved (comments are allowed only before/after
  the root element and ignored; comments inside elements are `CODEC_XML_INVALID`).
- Predefined entities `&amp; &lt; &gt; &quot; &apos;` and numeric character references
  (`&#...;`/`&#x...;`) are decoded to characters; any other named entity is `CODEC_XML_XXE`.
  XML namespaces (`xmlns`, prefixed names) are rejected (`CODEC_XML_INVALID`); element/attribute
  names are unprefixed.
- Exactly one root element; trailing content/whitespace text outside the root is whitespace-only
  or `CODEC_XML_TRAILING_CONTENT`. Multiple roots → `CODEC_XML_MULTIPLE_ROOTS`.
- Line endings are normalized (`\r\n`/`\r` → `\n`) per XML 1.0 before text capture.
- Whitespace between structural elements (object/array/root children) is ignored; whitespace inside
  scalar `<string>` text is significant and preserved exactly (including leading/trailing); scalar
  text elements do not allow child elements or attributes.

### 3.2 Uniform value grammar

```
Document  := RootElement
RootElement := <ui-document> Field* </ui-document>
             | <ui-logic> Field* </ui-logic>
             | <ui-router> Field* </ui-router>
             | <ui-manifest> Field* </ui-manifest>
             | <ui-profile> Field* </ui-profile>
Field     := <field name="KEY"> Value </field>
Value     := <object> Field* </object>
           | <array> Value* </array>
           | <string> TEXT </string>
           | <number> JSON-NUMBER </number>
           | <boolean> true|false </boolean>
           | <null/>
           | <expr> TEXT </expr>          // { "$expr": "<TEXT>" } sugar
           | <bind> TEXT </bind>          // { "$bind": "<TEXT>" } sugar
           | <token> TEXT </token>        // { "$token": "<TEXT>" } sugar
           | <literal> Value </literal>   // { "$literal": <decoded Value> } sugar
```

- Root elements: `<ui-document>` = ui-json document, `<ui-logic>` = external logic module,
  `<ui-router>` = `RouterDocument`, `<ui-manifest>` = component manifest, `<ui-profile>` = profile
  capability manifest. The root element's `Field*` children are exactly the top-level object
  fields (equivalent to the content of an `<object>`); any other root element name is
  `CODEC_XML_UNKNOWN_ROOT`. The decoded JSON value is the object reconstructed from the root's
  fields (the artifact kind is implied by the caller's validation target; the codec does not embed
  a `kind` field).
- `Field` has exactly one required attribute `name` holding the raw JSON key (escaped as an XML
  attribute value); the field's value is the single child `Value` element. Duplicate `name` in the
  same object → `CODEC_XML_DUPLICATE_FIELD`; unknown/missing/extraneous attributes →
  `CODEC_XML_ATTRIBUTE_INVALID`.
- `<object>` fields preserve document order (keys are not sorted by the codec; the canonical JSON
  formatter sorts keys as usual).
- Scalar typing is explicit: `<string>` always decodes to a JSON string (never coerced to
  number/boolean/null), `<number>` must match the canonical JSON number grammar (no NaN/Infinity,
  no leading `+`, no hex, no underscores) else `CODEC_XML_NUMBER_INVALID`, `<boolean>` accepts only
  `true`/`false`, `<null/>` is empty.
- Reserved wrapper keys are encoded with the sugar elements when they match the exact wrapper
  shape: `{ "$expr": "<text>" }` → `<expr>text</expr>`, `{ "$bind": "<path>" }` →
  `<bind>path</bind>`, `{ "$token": "<name>" }` → `<token>name</token>`, `{ "$literal": v }` →
  `<literal>Value</literal>`. Other objects (including `{ "$expr": <AST object> }`, or objects
  with additional keys) encode as ordinary `<object>` with `<field name="$expr">` etc. Decoding
  `<expr>`/`<bind>`/`<token>` always produces the corresponding wrapper object with a string
  value; using sugar elements where the string is not valid expression text/path/token is caught
  by later validation (`EXPR_TEXT_*`/`EXPR_PATH_MALFORMED`/`STYLE_TOKEN_UNKNOWN`), never by the
  codec.
- Expression text inside `<expr>` is authoring text (canonicalized by compiler/formatter per
  `spec/expression-text-v1.md`). Canonical expression ASTs are ordinary `<object>` values.
- Optional whitespace/indentation is allowed between elements; canonical encoding emits no
  inter-element whitespace, the XML declaration `<?xml version="1.0" encoding="UTF-8"?>\n`, and
  escapes `&`, `<`, `>` in text and `&`, `<`, `>`, `"` in attribute values (plus `\r` as `&#13;`
  and non-ASCII as literal UTF-8).
- `<literal>` preserves raw text content of its child `Value` (no special escaping beyond normal
  XML escaping); it is the only way to represent a JSON object whose keys collide with wrapper
  sugar on encode.

### 3.3 Round-trip and error mapping

- **Semantic round-trip:** `decode(encode(doc))` equals `doc` after canonical JSON normalization
  for every schema-valid artifact. **Encode idempotence:** `encode(decode(text))` is stable.
  Source formatting/comments are not preserved.
- Error codes (`CODEC_XML_*`, each with line/column when available): `CODEC_XML_INVALID` (malformed
  XML, unbalanced tags, invalid text), `CODEC_XML_XXE` (DTD/entity/external entity),
  `CODEC_XML_MULTIPLE_ROOTS`, `CODEC_XML_TRAILING_CONTENT`, `CODEC_XML_UNKNOWN_ROOT`,
  `CODEC_XML_UNKNOWN_ELEMENT` (unknown value element/name), `CODEC_XML_ATTRIBUTE_INVALID`,
  `CODEC_XML_DUPLICATE_FIELD`, `CODEC_XML_NUMBER_INVALID`, `CODEC_XML_CDATA_UNSUPPORTED`.
- `ui/raw-html` content is inline HTML data inside a JSON/YAML/XML string (`<string>`), never
  parsed as UI-XML markup; nested `<`/`>` inside are XML-escaped text.

## 4. Package placement and zero-dependency core

- The zero-dependency `@bitcode/ui-json` core contains NO YAML/XML parser dependency and never
  executes codecs.
- Codecs live in optional packages (§7): `@bitcode/ui-json-codec-jsonc`,
  `@bitcode/ui-json-codec-yaml`, `@bitcode/ui-json-codec-xml`.
- Go/Flutter runtimes and SSR consume canonical JSON/RenderPlan only. Runtimes do not parse YAML,
  JSONC or XML.
- The Playground/editor may use the codecs for authoring while editing canonical JSON.
- Conformance suite `codec` (`spec/conformance-v1.md`) fixes decode/encode/error cases per syntax.

## 5. Version and deprecation policy (v1 final)

### 5.1 Documents and editions

- The **edition** (`v1`) is owned by the package/schema directory (`schema/v1/`), never by a
  document. Documents MUST NOT carry `$schema`, `schema_version`, `specVersion`, `profile`,
  `version` (document root) or `kind`; schema rejects them (`UI_UNKNOWN_FIELD`/schema failure).
- **Tooling envelope:** version/policy metadata may live only in a separate host/tooling file or
  CLI/config envelope, never merged into a definition document. Canonical envelope shape
  (`ui-json.workspace.json`, optional):
  `{ "uiJson": { "edition": "v1", "schemaDir": "schema/v1", "formatter": { "indent": 2, "sortKeys": true }, "codegen": { "outDir": "src/generated/ui" } } }`.
  The CLI reads it when present; `uiJson.edition` must equal `"v1"` else fail-loud
  `UI_EDITION_UNSUPPORTED`; malformed envelope is `UI_TOOLING_ENVELOPE_INVALID`. The envelope is
  tooling configuration, not a ui-json document, and is never validated by `ui-json.schema.json`.
- Schema/version resolution: tooling resolves schemas from the installed package's
  `schema/v1/` (the `$id` base `https://bitcode-framework.github.io/ui-json/schema/v1/`); there is
  no remote schema fetch. A runtime/tool given a document from a newer edition cannot compile it
  and fails loud `UI_EDITION_UNSUPPORTED` when an explicit envelope/header declares an unsupported
  edition.

### 5.2 Component versions and deprecation

- Component manifests carry semver `version` (MUST); dependencies are semver ranges; documents may
  pin a component per node with `version` (`spec/components-v1.md` §2/§4). Resolution picks the
  highest registry version satisfying the node pin and all manifest constraints; unresolved,
  incompatible and drift cases fail loud with `UI_VERSION_UNRESOLVED`,
  `UI_VERSION_INCOMPATIBLE`, `UI_VERSION_BUMP_REQUIRED`, `UI_MANIFEST_DRIFT`.
- Deprecation is manifest metadata: `deprecated?: boolean | { messageKey?, message?, since?:
  semver, replacement?: string }` (`spec/components-v1.md` §3.7). Using a deprecated component
  version in a compiled document is fail-loud `UI_VERSION_DEPRECATED` (an error; the only warning
  code remains `UI_I18N_KEY_MISSING`). The message names the replacement when declared.
- **Deprecation/removal policy for v1:** within edition v1, changes are additive only (no removal
  or breaking change to language, AST, RenderPlan, profile or diagnostic codes). A deprecated v1
  construct remains valid for the whole edition; removal or semantics change requires a new
  edition (`v2`) plus a migration note and a new `schema/v2/` directory. Manifest deprecation
  (`deprecated` metadata) may occur within v1 at the component registry level; usage stays an
  error per host policy `UI_VERSION_DEPRECATED` unless the host explicitly pins an older compatible
  registry that marks it non-deprecated.

### 5.3 Migration assist

- CLI/tooling provides `ui-json format --check`, `ui-json validate`, and a migration-assist entry
  `ui-json migrate --from <edition> --to v1 [--write]` (implemented by WP-UJ-06): it reads
  pre-release v1 v0/earlier artifacts, applies deterministic mechanical rewrites (removed
  pre-release surface in `spec/language-v1.md` §10, canonical wrapper/stylesheet/action shapes),
  prints per-change diagnostics and never invents semantics. Unsupported/ambiguous input is
  reported with the offending diagnostic code and left unchanged unless `--write` is given only
  when zero ambiguous changes remain. Migration never runs at runtime and never mutates documents
  implicitly.

## 6. Tooling contract (formatter + canonicalization)

- Formatter input: any schema-valid document in JSON, JSONC, YAML or UI-XML (authoring text,
  including text expressions).
- Formatter output: canonical JSON (or canonical YAML / UI-XML when requested), with expression
  text canonicalized to canonical ASTs per `spec/expression-text-v1.md`.
- Formatter is deterministic and idempotent on canonical input; formatting never changes semantics.
- Decode errors are fail-loud and carry a stable code and a location (line/column for JSONC/YAML/
  XML) and the JSON path when known. Codec diagnostics use a `CODEC_*` prefix (for example
  `CODEC_JSON_INVALID`, `CODEC_JSON_DUPLICATE_KEY`, `CODEC_JSONC_TRAILING_COMMA`,
  `CODEC_JSONC_BOM`, `CODEC_JSONC_UNTERMINATED_COMMENT`, `CODEC_YAML_DUPLICATE_KEY`,
  `CODEC_YAML_CYCLE`, `CODEC_YAML_UNSUPPORTED_TAG`, `CODEC_YAML_TAG_TYPE`,
  `CODEC_YAML_MERGE_KEY_UNSUPPORTED`, `CODEC_YAML_NON_STRING_KEY`,
  `CODEC_YAML_MULTI_DOCUMENT`, `CODEC_XML_*`); they are tooling diagnostics and never replace the
  document `UI_*`/`STYLE_*`/`ROUTER_*`/`LOGIC_*` diagnostics produced after decoding.

## 7. Tooling/package final (Q66, Q75, TS dist strategy)

### 7.1 Q75 package names and structure

Final v1 package layout (monorepo scope `@bitcode`; all ESM, `engines.node >=22.18`,
`"type": "module"`, `"sideEffects": false`, zero runtime dependencies in core):

| Package | Responsibility | Runtime deps |
|---|---|---|
| `@bitcode/ui-json` | Core: types, schemas (exported `./schema/*`), expression engine + text parser, logic engine, document/compiled compiler, RenderPlan, runtime host contracts, validation, router core, conformance runner, manifest resolution. Subpath exports: `./schema`, `./expressions`, `./logic`, `./document`, `./compiler`, `./runtime`, `./router`, `./validation`, `./conformance`. | none |
| `@bitcode/ui-json-codec-jsonc` | JSONC comment-stripping decoder + canonical JSON formatter. | none (or peer `@bitcode/ui-json`) |
| `@bitcode/ui-json-codec-yaml` | YAML 1.2 data-mode + `!expr`/`!logic` authoring codec (§2). | YAML parser dependency allowed here only |
| `@bitcode/ui-json-codec-xml` | Typed UI-XML v1 codec (§3). | XML parser dependency allowed here only |
| `@bitcode/ui-json-cli` | Bin `ui-json`: `validate`, `format`, `manifest generate|check`, `migrate`, `conformance`, `codec`. | peers |
| `@bitcode/ui-json-web` | Web/web-ssr renderer adapter, controlled overlay manager, head/SSR HTML emitter, Vite plugin (thin-wrapper codegen). | host framework peer |
| `@bitcode/ui-json-nuxt` | Nuxt SSR module wrapping `@bitcode/ui-json-web`. | Nuxt peer |

Pinned non-npm deliverables: Dart/Flutter package `bitcode_ui_json` (pub package) and Go module
`bitcode-framework/ui-json/go` (Go module path); both consume canonical JSON/RenderPlan only. A
registry/adapter contract (`@bitcode/ui-adapter`) is not part of this package; manifests for
BitCode components are generated from it by the manifest generator CLI (`spec/components-v1.md`
§3.8).

Go/Flutter runtime source layout stays in its own packages; UI-XML/JSONC/YAML parsing is never
required in runtimes.

### 7.2 Q66 thin-wrapper codegen (timing and layout)

- **Timing:** build time only, never at runtime. The Vite plugin (`@bitcode/ui-json-web/vite`)
  compiles documents during `buildStart`/`transform` (on-demand in dev, eager in production
  build), watches `.json`/`.jsonc`/`.yaml`/`.yml`/`.xml` document + manifest files and invalidates
  the module graph on change (debounced 50 ms); diagnostics are surfaced through Vite's error
  overlay/`this.error` with the stable diagnostic codes. `CompiledDocument` (Q66 "precompiled
  plan") is emitted as a static JSON artifact; no document text or expression text is compiled at
  runtime.
- **Layout:** output directory `uiJson.codegen.outDir` (default `src/generated/ui`); for each
  document `<name>`:
  - `src/generated/ui/<name>/compiled.json` — canonical `CompiledDocument` JSON (Q66 artifact);
  - `src/generated/ui/<name>/wrapper.ts` — thin-wrapper ES module: imports the runtime renderer
    from `@bitcode/ui-json-web` and the compiled JSON, exports the framework component and
    `documentName`; contains **no** generated layout/logic semantics and only the minimal glue to
    instantiate the selected renderer binding (`web`) with the compiled artifact;
  - `src/generated/ui/<name>/wrapper.d.ts` — typed component props derived from the document
    `inputs` declaration (typed `args` surface) and events payloads;
  - `src/generated/ui/<name>/index.ts` — re-export barrel (`export { default, documentName } from
    './wrapper.js'`).
  Generated files carry a header `// GENERATED by ui-json codegen - do not edit.` and are
  deterministic (same input bytes → same output bytes, keys sorted per canonical JSON); stale
  generated directories are pruned when documents are deleted. `ui-json manifest generate|check`
  additionally guards manifest drift at build time.
- **Runtime imports:** thin wrappers import the host renderer binding from `@bitcode/ui-json-web`
  (React/Vue/Svelte/vanilla bindings selected explicitly by the consumer through the package's
  subpath or framework entry, never auto-detected at runtime). No framework code generation of
  document structure exists (permanent non-goal: AOT document codegen).

### 7.3 Q66 Nuxt SSR module

- `@bitcode/ui-json-nuxt` registers a Nuxt module that: (1) registers the Vite codegen plugin
  (§7.2) for dev/build; (2) registers a Nitro server hook/route that server-renders routed
  `RouterDocument`/document requests using the SSR renderer (`web-ssr` plan; Go SSR renderer or
  the Node web-ssr renderer), applying route head/standalone `DocumentHead` metadata through Nuxt
  `useHead`, resolving async guards, preloading `requirements.dataSources[]` with
  `preload: "ssr" | "both"`, and mapping SSR HTTP status (200/302/303/403/404/500/503) per
  `spec/router-v1.md` §6; (3) serializes the `HydrationSnapshot` into a safely escaped payload
  island (`useState`/`payload`) and hydrates client-side with the `web` profile and the same
  precompiled `compiled.json`; (4) exposes an explicit composable `useUiJsonDocument(name, scope)`
  (no auto-import magic; module config `uiJson` accepts `{ codegenOutDir?, baseUrl? }`).
  SSR and CSR share the same `CompiledDocument`; mismatch is `HYDRATION_MISMATCH` (fail-loud).

### 7.4 TypeScript dist strategy

- ESM-only (`"type": "module"`); no CommonJS build. `tsconfig.json` base uses `"target":
  "ES2022"`, `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"strict": true`,
  `"declaration": true`, `"declarationMap": true`, `"sourceMap": true`, `"noUncheckedIndexedAccess":
  true`, `"exactOptionalPropertyTypes": true`, `"isolatedModules": true`, `"verbatimModuleSyntax":
  true`.
- Build: `tsc -p tsconfig.build.json` compiles `src/` → `dist/` (`.js` + `.d.ts` + maps); no
  bundler for the core or codecs; package `exports` map exposes every subpath with `types` +
  `import` pointing at `dist/` (e.g. `"./expressions": { "types": "./dist/expressions/index.d.ts",
  "import": "./dist/expressions/index.js" }`); no deep imports outside `exports`. Only `dist/`,
  `schema/`, `docs/`, `README.md`, `LICENSE` are published (`files` field).
- `typescript` is pinned exactly as a devDependency (`typescript 7.1.2`) and `ajv 8.20.0` for
  schema tests; zero runtime dependencies; `ajv` never appears in `dependencies`. Node `>=22.18`
  required (ESM + native test runner). No `as any`, `@ts-ignore` or type suppression.

## 8. Permanent non-goals and boundaries

Preserve-format editing, binary codecs, encryption, schema-preserving YAML anchors on encode,
arbitrary custom YAML tags beyond the opt-in `!expr`/`!logic` sugar, YAML merge keys `<<`,
JSONC trailing commas, comments in canonical wire JSON, DTD/entity expansion in XML, XML
namespaces, and runtime document/YAML/XML parsing inside the zero-dependency core. AOT/full
document codegen to React/Vue/Flutter as the primary model is a permanent non-goal (thin-wrapper
codegen importing the runtime + precompiled `CompiledDocument` is the v1 model).

## Implementation status (tooling)

Non-normative notes on the WP-UJ-06 implementation; this section does not change any rule
above.

- **Codec packages** (ESM, `engines.node >= 22.18`, `private: true`):
  - `packages/codec-jsonc` — `@bitcode/ui-json-codec-jsonc`: `decodeJsonc`, `decodeJson`,
    `encodeJson` (canonical JSON §1.1), `stripJsoncComments`, `CodecError`. Zero runtime
    dependencies.
  - `packages/codec-yaml` — `@bitcode/ui-json-codec-yaml`: `decodeYaml`, `encodeYaml`,
    `CodecError`. Only package with a runtime dependency: `yaml@2.9.1` (pinned exact,
    committed in `package-lock.json`). The core never imports it.
  - `packages/codec-xml` — `@bitcode/ui-json-codec-xml`: `decodeUiXml`, `encodeUiXml`,
    `CodecError`. Zero runtime dependencies.
  - All three export `decode`/`encode` aliases and a `CodecError` with `code`, `message`,
    optional `line`, `column`, `path`.
- **UI-XML forms:** the typed uniform grammar of §3.2 is the canonical form and the default
  of `encodeUiXml` (`form: 'typed'`, with the XML declaration). The frozen fixture
  `conformance/codec/sample.json` uses the compact element shorthand; `decodeUiXml`
  auto-detects the form (`form: 'auto'`) and `encodeUiXml(value, { form: 'compact' })`
  reproduces the frozen expected text. The TS conformance adapter injects the compact form for
  the frozen fixture. This is an implementation compatibility note only; the typed grammar
  remains the normative UI-XML grammar.
- **UI-XML attribute escaping:** `encodeUiXml` emits numeric character references for `\r`
  (`&#13;`), `\n` (`&#10;`) and `\t` (`&#9;`) in attribute values, so XML 1.0 attribute-value
  normalization cannot alter typed field `name` keys or compact root/mixed string attributes.
- **Conformance injection:** `ConformanceOptions.codecs` accepts
  `{ decode(syntax, text), encode(syntax, value) }`. Without injected codecs, `codec` stays
  `SKIP`; injecting codecs marks the suite implemented. `scripts/run-conformance.mjs` injects
  all three packages and prints `PASS  codec: 7/7 cases, 0 failed` (total 864 passed, 0 failed,
  0 skipped).
- **CLI** (`packages/cli`, `@bitcode/ui-json-cli`, bin `ui-json`): `validate`, `format`
  (`--check`/`--write`), `manifest generate`, `manifest check` (`--base` drift + semver guard),
  `migrate`, `codec decode|encode`, `conformance`; optional `ui-json.workspace.json` envelope
  (`uiJson.edition` must be `"v1"`, else `UI_EDITION_UNSUPPORTED`; malformed envelope is
  `UI_TOOLING_ENVELOPE_INVALID`). See `packages/cli/README.md`.
- **Web/Nuxt packages:** `packages/web` (`@bitcode/ui-json-web`: Q66 thin-wrapper codegen,
  Vite plugin, minimal preview renderer) and `packages/nuxt` (`@bitcode/ui-json-nuxt`: Nuxt
  module, Nitro SSR handler, hydration island, `useUiJsonDocument`). The preview renderer is
  not a production framework renderer (production web bindings are WP-UI-18).
- **Static playground:** `docs/playground/` (client-only, no backend, no external network
  requests). Built by `npm run playground:build`; tested by `npm run playground:test`. Web
  preview uses the `@bitcode/ui-json-web` preview renderer; SSR preview uses the core
  `renderSsrDocument`. The `@bitcode/ui-json-baseline` package mentioned elsewhere does not
  exist in the final Q75 package list; the baseline `ui/*` catalog remains in core
  (`BUILTIN_MANIFESTS`).
- **TypeScript toolchain in this WP:** `tsconfig.json` stays `strict`, `noEmit`,
  `allowImportingTsExtensions` and `verbatimModuleSyntax`; `tsconfig.packages.json` and
  `tsconfig.playground.json` extend it; packages are consumed as ESM TypeScript sources by
  Node >= 22.18 (type stripping) and are type-checked with `npm run typecheck`. The `dist/`
  build strategy of §7.4 is not implemented in this WP; the static playground has its own
  deterministic build into `docs/playground/dist/`.
