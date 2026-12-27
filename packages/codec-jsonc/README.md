# @bitcode/ui-json-codec-jsonc

JSONC authoring decoder and canonical JSON encoder for ui-json v1 (`spec/codec-v1.md`).
Zero runtime dependencies.

## Usage

```js
import { decodeJson, decodeJsonc, encodeJson } from '@bitcode/ui-json-codec-jsonc';

const value = decodeJsonc(`{
  // comment
  "name": "welcome-page", /* block comment */
  "root": { "type": "ui/card" }
}`);
const canonical = encodeJson(value); // 2-space indent, UTF-16 sorted keys, trailing newline
```

## API

| Export | Description |
| --- | --- |
| `decodeJson(text)` | Strict JSON parser (no comments, no trailing commas). |
| `decodeJsonc(text)` | JSONC decoder: `//` and `/* */` comments; trailing commas are rejected. |
| `encodeJson(value)` | Canonical JSON encoder (alias: `encodeCanonicalJson`). |
| `decode` / `encode` | Uniform codec aliases (`decode = decodeJsonc`, `encode = encodeJson`). |
| `stripJsoncComments(text)` | Returns `{ text, positions }` with comments blanked while preserving offsets. |
| `computeLineColumn(text, index)` | 1-based line/column for an offset. |
| `CodecError`, `isCodecError`, `formatCodecError` | Shared codec error type (`code`, `line`, `column`, `path`). |

## Rules

- Comments are replaced by a single space before parsing; comment markers inside strings are
  data.
- Trailing commas (a comma before `}` or `]`) are **not allowed** in JSONC: `decodeJsonc`
  fails with `CODEC_JSONC_TRAILING_COMMA` and exact line/column. `decodeJson` reports
  `CODEC_JSON_INVALID` for them.
- Duplicate object keys are rejected (`CODEC_JSON_DUPLICATE_KEY`).
- A leading UTF-8 BOM is rejected (`CODEC_JSONC_BOM`), as is an unterminated block comment
  (`CODEC_JSONC_UNTERMINATED_COMMENT`).
- Single-quoted strings, unquoted keys, template literals, hex numbers, `NaN`/`Infinity` and
  other non-JSON constructs fail with `CODEC_JSON_INVALID`.
- `encodeJson` emits 2-space indentation, sorts object keys by UTF-16 code units, uses minimal
  string escaping, and terminates the output with a single `\n`.

## Error codes

- `CODEC_JSON_INVALID` — malformed JSON/JSONC syntax (including a trailing comma in strict `decodeJson`).
- `CODEC_JSONC_BOM` — byte order mark at the start of input.
- `CODEC_JSONC_UNTERMINATED_COMMENT` — `/*` without a closing `*/`.
- `CODEC_JSONC_TRAILING_COMMA` — trailing comma before `}` or `]` in JSONC input.
- `CODEC_JSON_DUPLICATE_KEY` — duplicate object key.

Every codec error carries `code`, `message`, and optional `line`, `column`, `path`.

## Tests

```bash
node --test --test-reporter=spec test/codec-jsonc.test.mjs
```
