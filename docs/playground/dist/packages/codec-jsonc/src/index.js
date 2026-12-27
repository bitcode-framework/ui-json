import { CodecError } from './errors.js';
import { computeLineColumn, encodeCanonicalJson, parseStrictJson } from './json.js';
export { CodecError, isCodecError, formatCodecError } from './errors.js';
export { computeLineColumn, encodeCanonicalJson } from './json.js';
/**
 * Replaces JSONC line and block comments with a single space each, keeping
 * a map from every stripped character index back to the original source index
 * so error locations stay exact.
 */
export function stripJsoncComments(text) {
    const chars = [];
    const positions = [];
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
                }
                else {
                    i += 1;
                }
                continue;
            }
            if (ch === '"')
                inString = false;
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
            while (i < text.length && text[i] !== '\n' && text[i] !== '\r')
                i += 1;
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
export function decodeJsonc(text) {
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
export function decodeJson(text) {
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
export function encodeJson(value) {
    return encodeCanonicalJson(value);
}
export const decode = decodeJsonc;
export const encode = encodeJson;
