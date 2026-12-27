import { CodecError } from './errors.js';
export function computeLineColumn(text, index) {
    let line = 1;
    let column = 1;
    const limit = Math.min(index, text.length);
    for (let i = 0; i < limit; i += 1) {
        const ch = text[i];
        if (ch === '\r') {
            if (text[i + 1] === '\n')
                i += 1;
            line += 1;
            column = 1;
        }
        else if (ch === '\n') {
            line += 1;
            column = 1;
        }
        else {
            column += 1;
        }
    }
    return { line, column };
}
function pathJoin(parent, key) {
    if (parent.length === 0)
        return key;
    return `${parent}.${key}`;
}
function pathIndex(parent, index) {
    return `${parent}[${String(index)}]`;
}
function isWs(ch) {
    return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}
function isDigit(ch) {
    return ch >= '0' && ch <= '9';
}
const NUMBER_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/;
class StrictJsonParser {
    index = 0;
    text;
    options;
    constructor(text, options) {
        this.text = text;
        this.options = options;
    }
    error(code, message, path, at = this.index) {
        const original = this.options.original ?? this.text;
        const mapped = this.options.positions !== undefined
            ? this.options.positions[Math.min(at, this.options.positions.length - 1)]
            : at;
        const originalIndex = mapped === undefined ? at : mapped;
        const { line, column } = computeLineColumn(original, originalIndex);
        throw new CodecError(code, message, { line, column, path });
    }
    peek() {
        return this.index < this.text.length ? this.text[this.index] : '';
    }
    skipWs() {
        while (this.index < this.text.length && isWs(this.text[this.index]))
            this.index += 1;
    }
    parseRoot() {
        this.skipWs();
        if (this.index >= this.text.length) {
            this.error('CODEC_JSON_INVALID', 'Unexpected end of JSON input.', undefined);
        }
        const value = this.parseValue(undefined);
        this.skipWs();
        if (this.index < this.text.length) {
            this.error('CODEC_JSON_INVALID', `Unexpected token '${this.text[this.index]}' after JSON value.`, undefined);
        }
        return value;
    }
    parseValue(path) {
        const ch = this.peek();
        if (ch === '{')
            return this.parseObject(path ?? '');
        if (ch === '[')
            return this.parseArray(path ?? '');
        if (ch === '"')
            return this.parseString(path);
        if (ch === 't' || ch === 'f' || ch === 'n')
            return this.parseLiteral(path);
        if (ch === '-' || isDigit(ch))
            return this.parseNumber(path);
        if (ch === "'") {
            this.error('CODEC_JSON_INVALID', 'Single-quoted strings are not allowed in JSON.', path);
        }
        if (ch === '') {
            this.error('CODEC_JSON_INVALID', 'Unexpected end of JSON input.', path);
        }
        this.error('CODEC_JSON_INVALID', `Unexpected token '${ch}' in JSON input.`, path);
    }
    parseObject(path) {
        this.index += 1;
        const out = {};
        this.skipWs();
        if (this.peek() === '}') {
            this.index += 1;
            return out;
        }
        for (;;) {
            this.skipWs();
            if (this.peek() !== '"') {
                const ch = this.peek();
                if (ch === "'") {
                    this.error('CODEC_JSON_INVALID', 'Single-quoted object keys are not allowed in JSON.', path);
                }
                this.error('CODEC_JSON_INVALID', ch === ''
                    ? 'Unexpected end of JSON input while parsing an object.'
                    : `Expected a quoted object key, got '${ch}'.`, path);
            }
            const keyStart = this.index;
            const key = this.parseString(path);
            const childPath = pathJoin(path, key);
            this.skipWs();
            if (this.peek() !== ':') {
                this.error('CODEC_JSON_INVALID', `Expected ':' after object key '${key}'.`, childPath);
            }
            this.index += 1;
            this.skipWs();
            if (this.peek() === '}') {
                this.error('CODEC_JSON_INVALID', `Expected a value for object key '${key}'.`, childPath);
            }
            const value = this.parseValue(childPath);
            if (Object.prototype.hasOwnProperty.call(out, key)) {
                this.error('CODEC_JSON_DUPLICATE_KEY', `Duplicate object key '${key}'.`, childPath, keyStart);
            }
            Object.defineProperty(out, key, {
                value,
                enumerable: true,
                writable: true,
                configurable: true,
            });
            this.skipWs();
            const next = this.peek();
            if (next === ',') {
                const commaIndex = this.index;
                this.index += 1;
                this.skipWs();
                if (this.peek() === '}') {
                    if (this.options.trailingCommaCode !== undefined) {
                        this.error(this.options.trailingCommaCode, 'Trailing comma is not allowed.', path, commaIndex);
                    }
                    this.error('CODEC_JSON_INVALID', 'Expected a value after comma.', path, commaIndex);
                }
                continue;
            }
            if (next === '}') {
                this.index += 1;
                return out;
            }
            this.error('CODEC_JSON_INVALID', next === ''
                ? 'Unexpected end of JSON input while parsing an object.'
                : `Expected ',' or '}' after object value, got '${next}'.`, path);
        }
    }
    parseArray(path) {
        this.index += 1;
        const out = [];
        this.skipWs();
        if (this.peek() === ']') {
            this.index += 1;
            return out;
        }
        for (;;) {
            this.skipWs();
            if (this.peek() === ']') {
                if (this.options.trailingCommaCode !== undefined) {
                    this.error(this.options.trailingCommaCode, 'Trailing comma is not allowed.', path, this.index - 1);
                }
                this.error('CODEC_JSON_INVALID', 'Expected a value in array.', path);
            }
            const itemPath = pathIndex(path, out.length);
            out.push(this.parseValue(itemPath));
            this.skipWs();
            const next = this.peek();
            if (next === ',') {
                const commaIndex = this.index;
                this.index += 1;
                this.skipWs();
                if (this.peek() === ']') {
                    if (this.options.trailingCommaCode !== undefined) {
                        this.error(this.options.trailingCommaCode, 'Trailing comma is not allowed.', path, commaIndex);
                    }
                    this.error('CODEC_JSON_INVALID', 'Expected a value after comma.', path, commaIndex);
                }
                continue;
            }
            if (next === ']') {
                this.index += 1;
                return out;
            }
            this.error('CODEC_JSON_INVALID', next === ''
                ? 'Unexpected end of JSON input while parsing an array.'
                : `Expected ',' or ']' after array value, got '${next}'.`, path);
        }
    }
    parseString(path) {
        const start = this.index;
        this.index += 1;
        let out = '';
        for (;;) {
            if (this.index >= this.text.length) {
                this.error('CODEC_JSON_INVALID', 'Unterminated string.', path, start);
            }
            const ch = this.text[this.index];
            if (ch === '"') {
                this.index += 1;
                return out;
            }
            if (ch === '\\') {
                this.index += 1;
                if (this.index >= this.text.length) {
                    this.error('CODEC_JSON_INVALID', 'Unterminated escape sequence.', path, start);
                }
                const esc = this.text[this.index];
                this.index += 1;
                switch (esc) {
                    case '"':
                        out += '"';
                        break;
                    case '\\':
                        out += '\\';
                        break;
                    case '/':
                        out += '/';
                        break;
                    case 'b':
                        out += '\b';
                        break;
                    case 'f':
                        out += '\f';
                        break;
                    case 'n':
                        out += '\n';
                        break;
                    case 'r':
                        out += '\r';
                        break;
                    case 't':
                        out += '\t';
                        break;
                    case 'u': {
                        const hex = this.text.slice(this.index, this.index + 4);
                        if (hex.length !== 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) {
                            this.error('CODEC_JSON_INVALID', 'Invalid unicode escape sequence.', path, this.index);
                        }
                        out += String.fromCharCode(Number.parseInt(hex, 16));
                        this.index += 4;
                        break;
                    }
                    default:
                        this.error('CODEC_JSON_INVALID', `Invalid escape sequence '\\${esc}'.`, path, this.index - 1);
                }
                continue;
            }
            if (ch.charCodeAt(0) < 0x20) {
                this.error('CODEC_JSON_INVALID', 'Unescaped control character in string.', path, this.index);
            }
            out += ch;
            this.index += 1;
        }
    }
    parseNumber(path) {
        const slice = this.text.slice(this.index);
        const match = NUMBER_RE.exec(slice);
        if (match === null) {
            this.error('CODEC_JSON_INVALID', 'Invalid JSON number.', path);
        }
        const token = match[0];
        const next = slice[token.length] ?? '';
        if (next !== '' &&
            !isWs(next) &&
            next !== ',' &&
            next !== ']' &&
            next !== '}') {
            this.error('CODEC_JSON_INVALID', `Invalid JSON number '${token}${next}'.`, path);
        }
        this.index += token.length;
        const value = Number(token);
        if (!Number.isFinite(value)) {
            this.error('CODEC_JSON_INVALID', `Number '${token}' is not finite.`, path, this.index - token.length);
        }
        return value;
    }
    parseLiteral(path) {
        const candidates = [
            ['true', true],
            ['false', false],
            ['null', null],
        ];
        for (const [token, value] of candidates) {
            if (!this.text.startsWith(token, this.index))
                continue;
            const next = this.text[this.index + token.length] ?? '';
            if (next !== '' && !isWs(next) && next !== ',' && next !== ']' && next !== '}') {
                continue;
            }
            this.index += token.length;
            return value;
        }
        this.error('CODEC_JSON_INVALID', `Invalid literal at '${this.text.slice(this.index, this.index + 5)}'.`, path);
    }
}
export function parseStrictJson(text, options = {}) {
    const parser = new StrictJsonParser(text, options);
    return parser.parseRoot();
}
function assertJsonValue(value, path) {
    if (value === null)
        return;
    const type = typeof value;
    if (type === 'string' || type === 'boolean')
        return;
    if (type === 'number') {
        if (!Number.isFinite(value)) {
            throw new CodecError('CODEC_JSON_INVALID', `Non-finite number is not a JSON value${path !== undefined ? ` at ${path}` : ''}.`, { path });
        }
        return;
    }
    if (type === 'object') {
        if (Array.isArray(value)) {
            for (let i = 0; i < value.length; i += 1) {
                assertJsonValue(value[i], path !== undefined ? `${path}[${String(i)}]` : `[${String(i)}]`);
            }
            return;
        }
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) {
            throw new CodecError('CODEC_JSON_INVALID', `Only plain objects are JSON values${path !== undefined ? ` at ${path}` : ''}.`, { path });
        }
        for (const [key, child] of Object.entries(value)) {
            if (child === undefined)
                continue;
            assertJsonValue(child, path !== undefined ? `${path}.${key}` : key);
        }
        return;
    }
    throw new CodecError('CODEC_JSON_INVALID', `Value of type '${type}' is not a JSON value${path !== undefined ? ` at ${path}` : ''}.`, { path });
}
function serialize(value, depth) {
    if (value === null)
        return 'null';
    if (typeof value === 'string')
        return JSON.stringify(value);
    if (typeof value === 'boolean')
        return value ? 'true' : 'false';
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new CodecError('CODEC_JSON_INVALID', 'Non-finite number is not a JSON value.');
        }
        return Object.is(value, -0) ? '-0' : JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        if (value.length === 0)
            return '[]';
        const indent = '  '.repeat(depth + 1);
        const outer = '  '.repeat(depth);
        const items = value.map((item) => `${indent}${serialize(item, depth + 1)}`);
        return `[\n${items.join(',\n')}\n${outer}]`;
    }
    if (typeof value === 'object') {
        const record = value;
        const keys = Object.keys(record)
            .filter((key) => record[key] !== undefined)
            .sort();
        if (keys.length === 0)
            return '{}';
        const indent = '  '.repeat(depth + 1);
        const outer = '  '.repeat(depth);
        const entries = keys.map((key) => `${indent}${JSON.stringify(key)}: ${serialize(record[key], depth + 1)}`);
        return `{\n${entries.join(',\n')}\n${outer}}`;
    }
    throw new CodecError('CODEC_JSON_INVALID', `Value of type '${typeof value}' is not a JSON value.`);
}
export function encodeCanonicalJson(value) {
    assertJsonValue(value, undefined);
    return `${serialize(value, 0)}\n`;
}
