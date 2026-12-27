# @bitcode/ui-json-codec-yaml

YAML 1.2 core data-mode authoring codec with `!expr` / `!logic` sugar for ui-json v1
(`spec/codec-v1.md`). This is the only package with a YAML runtime dependency:
`yaml@2.9.1` (pinned exact in `package.json` and `package-lock.json`). The core
`@bitcode/ui-json` package never imports this codec.

## Usage

```js
import { decodeYaml, encodeYaml } from '@bitcode/ui-json-codec-yaml';

const value = decodeYaml(`name: welcome-page
root:
  type: ui/text
  props:
    text: !expr values.greeting
`);
const text = encodeYaml(value);
```

## API

| Export | Description |
| --- | --- |
| `decodeYaml(text)` | Decodes a single YAML document into JSON values. |
| `encodeYaml(value)` | Deterministic YAML encoder for JSON values. |
| `classifyCoreScalar(source)` | YAML 1.2 core scalar classification (`null`/`boolean`/`number`/`string`/`unresolved`). |
| `needsYamlQuotes(value)`, `encodeYamlString(value)` | String quoting helpers. |
| `computeLineColumn(text, index)` | 1-based line/column for an offset. |
| `decode` / `encode` | Uniform codec aliases. |
| `CodecError`, `isCodecError`, `formatCodecError` | Shared codec error type. |

## Rules

- Only a single YAML document is accepted; multi-document input fails with
  `CODEC_YAML_MULTI_DOCUMENT`.
- Merge keys (`<<`) are rejected with `CODEC_YAML_MERGE_KEY_UNSUPPORTED`.
- Anchors and aliases are supported; cycles fail with `CODEC_YAML_CYCLE`.
- Duplicate mapping keys fail with `CODEC_YAML_DUPLICATE_KEY`; non-string keys fail with
  `CODEC_YAML_NON_STRING_KEY`.
- Custom tags outside `!expr` / `!logic` and the standard YAML core tags fail with
  `CODEC_YAML_UNSUPPORTED_TAG`.
- `!expr` and `!logic` require a string scalar (plain scalar that resolves to a string,
  quoted scalar, or block string) and produce `{ "$expr": <text> }`; a non-string scalar fails
  with `CODEC_YAML_TAG_TYPE`.
- Non-finite values (`.inf`, `.nan`) and overflowing numeric literals (e.g. `1e999`) stay
  strings instead of producing non-finite numbers or throwing.
- `encodeYaml` is deterministic and idempotent: `encodeYaml(decodeYaml(text))` re-decodes to
  the same value, and quoting is minimal according to YAML 1.2 core resolution.

## Error codes

- `CODEC_YAML_INVALID` — malformed YAML.
- `CODEC_YAML_TAG_TYPE` — `!expr`/`!logic` applied to a non-string scalar.
- `CODEC_YAML_UNSUPPORTED_TAG` — unknown or unsupported tag.
- `CODEC_YAML_MULTI_DOCUMENT` — more than one document.
- `CODEC_YAML_MERGE_KEY_UNSUPPORTED` — `<<` merge key.
- `CODEC_YAML_CYCLE` — anchor/alias cycle.
- `CODEC_YAML_DUPLICATE_KEY` — duplicate mapping key.
- `CODEC_YAML_NON_STRING_KEY` — mapping key that is not a string.
- `CODEC_JSON_INVALID` — value passed to encode is not a JSON value.

## Tests

```bash
node --test --test-reporter=spec test/codec-yaml.test.mjs
```
