import { CodecError } from './errors.ts';
import { computeLineColumn, encodeCanonicalJson, parseStrictJson } from './json.ts';

export { CodecError, isCodecError, formatCodecError } from './errors.ts';
export type { CodecErrorOptions } from './errors.ts';
export { computeLineColumn, encodeCanonicalJson } from './json.ts';

export interface StrippedJsonc {
  text: string;
  positions: number[];
}

/**
 * Replaces JSONC line and block comments with a single space each, keeping
 * a map from every stripped character index back to the original source index
 * so error locations stay exact.
 */
export function stripJsoncComments(text: string): StrippedJsonc {
  const chars: string[] = [];
  const positions: number[] = [];
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const ch = text[i];
    if (inString) {
      chars.push(ch);
      positions.push(i);
      if (ch === '\\') {
        if (i + 1 < text.length) {
          chars.push(text[i + 1]);
          positions.push(i + 1);
          i += 2;
        } else {
          i += 1;
        }
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      chars.push(ch);
      positions.push(i);
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      chars.push(' ');
      positions.push(i);
      i += 2;
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const start = i;
      const end = text.indexOf('*/', i + 2);
      if (end === -1) {
        const { line, column } = computeLineColumn(text, start);
        throw new CodecError('CODEC_JSONC_UNTERMINATED_COMMENT', 'Unterminated block comment.', {
          line,
          column,
        });
      }
      chars.push(' ');
      positions.push(start);
      i = end + 2;
      continue;
    }
    chars.push(ch);
    positions.push(i);
    i += 1;
  }
  return { text: chars.join(''), positions };
}

export function decodeJsonc(text: string): unknown {
  if (typeof text !== 'string') {
    throw new CodecError('CODEC_JSON_INVALID', 'JSONC input must be a string.');
  }
  if (text.charCodeAt(0) === 0xfeff) {
    throw new CodecError('CODEC_JSONC_BOM', 'UTF-8 BOM is not allowed in JSONC input.', {
      line: 1,
      column: 1,
    });
  }
  const stripped = stripJsoncComments(text);
  return parseStrictJson(stripped.text, {
    trailingCommaCode: 'CODEC_JSONC_TRAILING_COMMA',
    positions: stripped.positions,
    original: text,
  });
}

export function decodeJson(text: string): unknown {
  if (typeof text !== 'string') {
    throw new CodecError('CODEC_JSON_INVALID', 'JSON input must be a string.');
  }
  if (text.charCodeAt(0) === 0xfeff) {
    throw new CodecError('CODEC_JSON_INVALID', 'UTF-8 BOM is not allowed in JSON input.', {
      line: 1,
      column: 1,
    });
  }
  return parseStrictJson(text);
}

export function encodeJson(value: unknown): string {
  return encodeCanonicalJson(value);
}

export const decode = decodeJsonc;
export const encode = encodeJson;
