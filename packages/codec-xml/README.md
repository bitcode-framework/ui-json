# @bitcode/ui-json-codec-xml

Typed UI-XML v1 codec for ui-json (`spec/codec-v1.md`), plus the compact element
shorthand used by the frozen codec conformance fixture. Zero runtime dependencies.

## Usage

```js
import { decodeUiXml, encodeUiXml } from '@bitcode/ui-json-codec-xml';

const value = decodeUiXml(`<ui-document name="welcome-page">
  <node type="ui/text" props-text="Hello" />
</ui-document>`);

// Typed canonical UI-XML grammar (spec/codec-v1.md §3.2), with XML declaration.
const typed = encodeUiXml(value);

// Compact element-shorthand form (used by the frozen conformance fixture).
const compact = encodeUiXml(value, { form: 'compact' });
```

## API

| Export | Description |
| --- | --- |
| `decodeUiXml(text, options?)` | Decodes typed or compact UI-XML (`form: 'auto'` by default). |
| `encodeUiXml(value, options?)` | Encodes JSON to UI-XML. Defaults: `form: 'typed'`, `root: 'ui-document'`. |
| `UI_XML_ROOTS` | Allowed root element names: `ui-document`, `ui-logic`, `ui-router`, `ui-manifest`, `ui-profile`. |
| `XmlParser`, `LineIndex`, `isValidXmlName` | Lexical XML parser and helpers. |
| `escapeXmlText(text)`, `escapeXmlAttribute(text)` | Escaping helpers. |
| `decode` / `encode` | Uniform codec aliases. |
| `CodecError`, `isCodecError`, `formatCodecError` | Shared codec error type. |

### Forms

- `typed`: uniform `<field name="KEY">` fields with `<object>`, `<array>`, `<string>`,
  `<number>`, `<boolean>`, `<null/>` values from `spec/codec-v1.md` §3.2. This is
  the default output of `encodeUiXml`.
- `compact`: element shorthand (`<ui/text text="..."/>`) that mirrors the frozen fixture
  `conformance/codec/sample.json`; root string members are emitted as root attributes so the
  output auto-detects as compact. `decodeUiXml` auto-detects either form (`form: 'auto'`).
  The conformance adapter uses `form: 'compact'` so the frozen expected output is reproduced
  byte-for-byte.

## Rules

- DTD declarations, `<!DOCTYPE>`, and external entities are rejected (`CODEC_XML_XXE`).
- `<![CDATA[` sections are rejected (`CODEC_XML_CDATA_UNSUPPORTED`).
- Exactly one root element; multiple roots fail with `CODEC_XML_MULTIPLE_ROOTS`; trailing
  content fails with `CODEC_XML_TRAILING_CONTENT`.
- Root element must be one of `UI_XML_ROOTS` (`CODEC_XML_UNKNOWN_ROOT`); unknown elements fail
  with `CODEC_XML_UNKNOWN_ELEMENT`.
- Duplicate fields fail with `CODEC_XML_DUPLICATE_FIELD`; malformed attributes fail with
  `CODEC_XML_ATTRIBUTE_INVALID`.
- Numbers must be finite JSON numbers (`CODEC_XML_NUMBER_INVALID`).
- `encodeUiXml` escapes `&`, `<`, `>` in text content and `&`, `<`, `>`, `"` in attribute
  values, emits `\r` (`&#13;`) in text and `\r` (`&#13;`), `\n` (`&#10;`), `\t` (`&#9;`) in
  attribute values so XML attribute-value normalization cannot change decoded values or field
  keys, rejects characters that cannot be represented in XML 1.0, and the output re-decodes to
  the same JSON value.

## Error codes

- `CODEC_XML_INVALID` — malformed XML.
- `CODEC_XML_UNKNOWN_ROOT` — root element not in `UI_XML_ROOTS`.
- `CODEC_XML_UNKNOWN_ELEMENT` — unsupported element name.
- `CODEC_XML_ATTRIBUTE_INVALID` — malformed attribute.
- `CODEC_XML_CDATA_UNSUPPORTED` — CDATA section.
- `CODEC_XML_XXE` — DTD/entity declaration.
- `CODEC_XML_MULTIPLE_ROOTS` — more than one root element.
- `CODEC_XML_TRAILING_CONTENT` — text after the root element.
- `CODEC_XML_DUPLICATE_FIELD` — duplicate field or structure field.
- `CODEC_XML_NUMBER_INVALID` — number that is not a finite JSON number.
- `CODEC_JSON_INVALID` — value passed to encode is not a JSON value.

## Tests

```bash
node --test --test-reporter=spec test/codec-xml.test.mjs
```
