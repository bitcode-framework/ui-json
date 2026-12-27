import { decodeJsonc, encodeJson } from '../../codec-jsonc/src/index.ts';
import { decodeYaml, encodeYaml } from '../../codec-yaml/src/index.ts';
import { decodeUiXml, encodeUiXml } from '../../codec-xml/src/index.ts';

export const CODEC_SYNTAXES = ['jsonc', 'yaml', 'xml'] as const;
export type CodecSyntax = (typeof CODEC_SYNTAXES)[number];

export interface EncodeTextOptions {
  /** Root element when encoding UI-XML. Defaults to `ui-document`. */
  xmlRoot?: 'ui-document' | 'ui-logic' | 'ui-router' | 'ui-manifest' | 'ui-profile';
  /** UI-XML form; canonical `typed` is the default. */
  xmlForm?: 'typed' | 'compact';
}

export function isCodecSyntax(value: string): value is CodecSyntax {
  return value === 'jsonc' || value === 'yaml' || value === 'xml';
}

export function decodeCodecText(syntax: CodecSyntax, text: string): unknown {
  switch (syntax) {
    case 'jsonc':
      return decodeJsonc(text);
    case 'yaml':
      return decodeYaml(text);
    case 'xml':
      return decodeUiXml(text);
  }
}

export function encodeCodecText(
  syntax: CodecSyntax,
  value: unknown,
  options: EncodeTextOptions = {},
): string {
  switch (syntax) {
    case 'jsonc':
      return encodeJson(value);
    case 'yaml':
      return encodeYaml(value);
    case 'xml': {
      const encodeOptions: {
        root?: NonNullable<EncodeTextOptions['xmlRoot']>;
        form?: 'typed' | 'compact';
      } = { form: options.xmlForm ?? 'typed' };
      if (options.xmlRoot !== undefined) encodeOptions.root = options.xmlRoot;
      return encodeUiXml(value, encodeOptions);
    }
  }
}

export interface ConformanceCodecSet {
  decode(syntax: string, text: string): unknown;
  encode(syntax: string, value: unknown): string;
}

/**
 * Codec set injected into the reference conformance runner. The frozen
 * `conformance/codec/sample.json` fixture uses the compact UI-XML element
 * shorthand for its `encoded` expectation, so that adapter selects the compact
 * form explicitly; the canonical default of `encodeUiXml` stays the uniform
 * typed grammar of `spec/codec-v1.md` §3.2.
 */
export function createConformanceCodecs(): ConformanceCodecSet {
  return {
    decode(syntax, text) {
      if (!isCodecSyntax(syntax)) {
        throw new Error(`Unsupported codec syntax '${syntax}'.`);
      }
      return decodeCodecText(syntax, text);
    },
    encode(syntax, value) {
      if (!isCodecSyntax(syntax)) {
        throw new Error(`Unsupported codec syntax '${syntax}'.`);
      }
      if (syntax === 'xml') return encodeCodecText(syntax, value, { xmlForm: 'compact' });
      return encodeCodecText(syntax, value);
    },
  };
}
