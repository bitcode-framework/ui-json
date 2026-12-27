import { CodecError } from './errors.js';
export class LineIndex {
    starts;
    constructor(text) {
        this.starts = [0];
        for (let i = 0; i < text.length; i += 1) {
            if (text[i] === '\n')
                this.starts.push(i + 1);
        }
    }
    at(offset) {
        const limit = offset < 0 ? 0 : offset;
        let low = 0;
        let high = this.starts.length - 1;
        while (low < high) {
            const mid = (low + high + 1) >> 1;
            const start = this.starts[mid] ?? 0;
            if (start <= limit)
                low = mid;
            else
                high = mid - 1;
        }
        const lineStart = this.starts[low] ?? 0;
        return { line: low + 1, column: limit - lineStart + 1 };
    }
}
const MAX_DEPTH = 512;
export function isXmlSpace(ch) {
    return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}
export function isXmlWhitespaceOnly(text) {
    for (let i = 0; i < text.length; i += 1) {
        if (!isXmlSpace(text[i] ?? ''))
            return false;
    }
    return true;
}
export function isXmlChar(cp) {
    if (cp === 0x9 || cp === 0xa || cp === 0xd)
        return true;
    if (cp >= 0x20 && cp <= 0xd7ff)
        return true;
    if (cp >= 0xe000 && cp <= 0xfffd)
        return true;
    if (cp >= 0x10000 && cp <= 0x10ffff)
        return true;
    return false;
}
function isNameStartChar(cp) {
    if (cp === 0x3a || cp === 0x5f)
        return true;
    if (cp >= 0x41 && cp <= 0x5a)
        return true;
    if (cp >= 0x61 && cp <= 0x7a)
        return true;
    if (cp >= 0xc0 && cp <= 0xd6)
        return true;
    if (cp >= 0xd8 && cp <= 0xf6)
        return true;
    if (cp >= 0xf8 && cp <= 0x2ff)
        return true;
    if (cp >= 0x370 && cp <= 0x37d)
        return true;
    if (cp >= 0x37f && cp <= 0x1fff)
        return true;
    if (cp >= 0x200c && cp <= 0x200d)
        return true;
    if (cp >= 0x2070 && cp <= 0x218f)
        return true;
    if (cp >= 0x2c00 && cp <= 0x2fef)
        return true;
    if (cp >= 0x3001 && cp <= 0xd7ff)
        return true;
    if (cp >= 0xf900 && cp <= 0xfdcf)
        return true;
    if (cp >= 0xfdf0 && cp <= 0xfffd)
        return true;
    if (cp >= 0x10000 && cp <= 0xeffff)
        return true;
    return false;
}
function isNameChar(cp) {
    if (isNameStartChar(cp))
        return true;
    if (cp === 0x2d || cp === 0x2e || cp === 0xb7)
        return true;
    if (cp >= 0x30 && cp <= 0x39)
        return true;
    if (cp >= 0x300 && cp <= 0x36f)
        return true;
    if (cp >= 0x203f && cp <= 0x2040)
        return true;
    return false;
}
export function isValidXmlName(name) {
    if (name.length === 0 || name.includes(':'))
        return false;
    const first = name.codePointAt(0);
    if (first === undefined || !isNameStartChar(first))
        return false;
    let offset = first > 0xffff ? 2 : 1;
    while (offset < name.length) {
        const cp = name.codePointAt(offset);
        if (cp === undefined || !isNameChar(cp))
            return false;
        offset += cp > 0xffff ? 2 : 1;
    }
    return true;
}
const PREDEFINED_ENTITIES = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
};
/**
 * Strict XML 1.0 (Fifth Edition) parser for the UI-XML v1 codec.
 *
 * Lexical rules implemented here: XML declaration (optional, version 1.0,
 * UTF-8), DTD/ENTITY rejection (`CODEC_XML_XXE`), CDATA rejection
 * (`CODEC_XML_CDATA_UNSUPPORTED`), comments only outside the root
 * (`CODEC_XML_INVALID` inside elements), no processing instructions, no
 * namespaces (`xmlns` / prefixed names), predefined + numeric entities with
 * unknown named entities reported as `CODEC_XML_XXE`, line ending
 * normalization (`\r\n`/`\r` -> `\n`), and trailing/multiple root detection.
 */
export class XmlParser {
    text;
    lines;
    pos = 0;
    constructor(text) {
        let normalized = text.replace(/\r\n?/g, '\n');
        if (normalized.charCodeAt(0) === 0xfeff)
            normalized = normalized.slice(1);
        this.text = normalized;
        this.lines = new LineIndex(normalized);
    }
    lineColumn(offset) {
        return this.lines.at(offset);
    }
    error(code, message, offset = this.pos) {
        const { line, column } = this.lines.at(offset);
        throw new CodecError(code, message, { line, column });
    }
    startsWith(prefix) {
        return this.text.startsWith(prefix, this.pos);
    }
    skipSpace() {
        while (this.pos < this.text.length && isXmlSpace(this.text[this.pos] ?? ''))
            this.pos += 1;
    }
    codePointAt(offset) {
        const cp = this.text.codePointAt(offset);
        return cp === undefined ? -1 : cp;
    }
    advanceCodePoint() {
        const cp = this.codePointAt(this.pos);
        if (cp < 0)
            return cp;
        this.pos += cp > 0xffff ? 2 : 1;
        return cp;
    }
    readName() {
        const start = this.pos;
        const first = this.codePointAt(this.pos);
        if (first < 0 || !isNameStartChar(first)) {
            const shown = first < 0 ? 'end of input' : `'${String.fromCodePoint(first)}'`;
            this.error('CODEC_XML_INVALID', `Expected an XML name, got ${shown}.`, start);
        }
        this.advanceCodePoint();
        for (;;) {
            const cp = this.codePointAt(this.pos);
            if (cp < 0 || !isNameChar(cp))
                break;
            this.advanceCodePoint();
        }
        return this.text.slice(start, this.pos);
    }
    parseDocument() {
        if (this.text.startsWith('<?xml')) {
            const after = this.text[5] ?? '';
            if (after === '' || isXmlSpace(after))
                this.parseXmlDeclaration();
        }
        this.skipSpace();
        for (;;) {
            this.skipSpace();
            if (this.startsWith('<!--')) {
                this.parseComment();
                continue;
            }
            if (this.startsWith('<!DOCTYPE')) {
                this.error('CODEC_XML_XXE', 'DTD / DOCTYPE declarations are not allowed.');
            }
            if (this.startsWith('<!ENTITY')) {
                this.error('CODEC_XML_XXE', 'Entity declarations are not allowed.');
            }
            if (this.startsWith('<![CDATA[')) {
                this.error('CODEC_XML_CDATA_UNSUPPORTED', 'CDATA sections are not supported.');
            }
            if (this.startsWith('<!')) {
                this.error('CODEC_XML_INVALID', 'Unsupported markup declaration before the root element.');
            }
            if (this.startsWith('<?')) {
                this.error('CODEC_XML_INVALID', 'Processing instructions are not allowed.');
            }
            if (this.pos >= this.text.length) {
                this.error('CODEC_XML_INVALID', 'Missing root element.', this.pos);
            }
            if (this.text[this.pos] !== '<') {
                this.error('CODEC_XML_TRAILING_CONTENT', 'Unexpected text outside the root element.');
            }
            break;
        }
        const root = this.parseElement(0);
        for (;;) {
            this.skipSpace();
            if (this.pos >= this.text.length)
                break;
            if (this.startsWith('<!--')) {
                this.parseComment();
                continue;
            }
            if (this.startsWith('<!DOCTYPE')) {
                this.error('CODEC_XML_XXE', 'DTD / DOCTYPE declarations are not allowed.');
            }
            if (this.startsWith('<!ENTITY')) {
                this.error('CODEC_XML_XXE', 'Entity declarations are not allowed.');
            }
            if (this.startsWith('<![CDATA[')) {
                this.error('CODEC_XML_CDATA_UNSUPPORTED', 'CDATA sections are not supported.');
            }
            if (this.startsWith('<!')) {
                this.error('CODEC_XML_INVALID', 'Unsupported markup declaration after the root element.');
            }
            if (this.startsWith('<?')) {
                this.error('CODEC_XML_INVALID', 'Processing instructions are not allowed.');
            }
            if (this.text[this.pos] === '<') {
                if (this.startsWith('</')) {
                    this.error('CODEC_XML_INVALID', 'Unexpected closing tag after the root element.');
                }
                this.error('CODEC_XML_MULTIPLE_ROOTS', 'Multiple root elements are not allowed.');
            }
            this.error('CODEC_XML_TRAILING_CONTENT', 'Unexpected content after the root element.');
        }
        return root;
    }
    parseXmlDeclaration() {
        const start = this.pos;
        this.pos += 5;
        const order = ['version', 'encoding', 'standalone'];
        const seen = [];
        let version;
        let encoding;
        let standalone;
        for (;;) {
            const beforeWs = this.pos;
            this.skipSpace();
            if (this.startsWith('?>')) {
                this.pos += 2;
                break;
            }
            if (this.pos >= this.text.length) {
                this.error('CODEC_XML_INVALID', 'Unterminated XML declaration.', start);
            }
            if (this.pos === beforeWs) {
                this.error('CODEC_XML_INVALID', 'Expected whitespace in XML declaration.', this.pos);
            }
            const nameOffset = this.pos;
            const name = this.readName();
            this.skipSpace();
            if (this.text[this.pos] !== '=') {
                this.error('CODEC_XML_INVALID', "Expected '=' in XML declaration.", this.pos);
            }
            this.pos += 1;
            this.skipSpace();
            const quote = this.text[this.pos] ?? '';
            if (quote !== '"' && quote !== "'") {
                this.error('CODEC_XML_INVALID', 'Expected a quoted value in XML declaration.', this.pos);
            }
            this.pos += 1;
            const close = this.text.indexOf(quote, this.pos);
            if (close === -1) {
                this.error('CODEC_XML_INVALID', 'Unterminated XML declaration value.', this.pos);
            }
            const value = this.text.slice(this.pos, close);
            this.pos = close + 1;
            if (seen.includes(name)) {
                this.error('CODEC_XML_INVALID', `Duplicate XML declaration attribute '${name}'.`, nameOffset);
            }
            if (!order.includes(name)) {
                this.error('CODEC_XML_INVALID', `Unknown XML declaration attribute '${name}'.`, nameOffset);
            }
            if (seen.length > 0 && order.indexOf(name) < order.indexOf(seen[seen.length - 1] ?? '')) {
                this.error('CODEC_XML_INVALID', `XML declaration attribute '${name}' is out of order.`, nameOffset);
            }
            seen.push(name);
            if (name === 'version')
                version = value;
            else if (name === 'encoding')
                encoding = value;
            else
                standalone = value;
        }
        if (version !== '1.0') {
            this.error('CODEC_XML_INVALID', 'XML declaration version must be "1.0".', start);
        }
        if (encoding !== undefined && encoding.toUpperCase() !== 'UTF-8') {
            this.error('CODEC_XML_INVALID', `Unsupported XML encoding '${encoding}'; only UTF-8 is supported.`, start);
        }
        if (standalone !== undefined && standalone !== 'yes' && standalone !== 'no') {
            this.error('CODEC_XML_INVALID', 'XML declaration standalone must be "yes" or "no".', start);
        }
    }
    parseComment() {
        const start = this.pos;
        const end = this.text.indexOf('-->', start + 4);
        if (end === -1) {
            this.error('CODEC_XML_INVALID', 'Unterminated comment.', start);
        }
        const body = this.text.slice(start + 4, end);
        const doubleDash = body.indexOf('--');
        if (doubleDash !== -1) {
            this.error('CODEC_XML_INVALID', "Comment text must not contain '--'.", start + 4 + doubleDash);
        }
        this.pos = end + 3;
    }
    readEntity() {
        const start = this.pos;
        this.pos += 1;
        const semi = this.text.indexOf(';', this.pos);
        if (semi === -1) {
            this.error('CODEC_XML_INVALID', 'Unterminated entity reference.', start);
        }
        const body = this.text.slice(this.pos, semi);
        if (body.length === 0 || /[\s<&]/.test(body)) {
            this.error('CODEC_XML_INVALID', 'Malformed entity reference.', start);
        }
        if (Object.hasOwn(PREDEFINED_ENTITIES, body)) {
            this.pos = semi + 1;
            return PREDEFINED_ENTITIES[body] ?? '';
        }
        if (body.startsWith('#')) {
            const hex = body.startsWith('#x');
            const digits = hex ? body.slice(2) : body.slice(1);
            const valid = hex ? /^[0-9a-fA-F]+$/.test(digits) : /^[0-9]+$/.test(digits);
            if (!valid) {
                this.error('CODEC_XML_INVALID', `Invalid numeric character reference '&${body};'.`, start);
            }
            const cp = Number.parseInt(digits, hex ? 16 : 10);
            if (!Number.isFinite(cp) || !isXmlChar(cp)) {
                this.error('CODEC_XML_INVALID', `Character reference '&${body};' is not a valid XML character.`, start);
            }
            this.pos = semi + 1;
            return String.fromCodePoint(cp);
        }
        this.error('CODEC_XML_XXE', `Unknown named entity reference '&${body};'.`, start);
    }
    readAttributeValue(quote) {
        let out = '';
        for (;;) {
            if (this.pos >= this.text.length) {
                this.error('CODEC_XML_INVALID', 'Unterminated attribute value.');
            }
            const ch = this.text[this.pos] ?? '';
            if (ch === quote) {
                this.pos += 1;
                return out;
            }
            if (ch === '<') {
                this.error('CODEC_XML_INVALID', "'<' is not allowed in attribute values.");
            }
            if (ch === '&') {
                out += this.readEntity();
                continue;
            }
            const cp = this.codePointAt(this.pos);
            if (cp < 0 || !isXmlChar(cp)) {
                this.error('CODEC_XML_INVALID', 'Invalid character in attribute value.');
            }
            out += ch === '\n' || ch === '\t' ? ' ' : String.fromCodePoint(cp);
            this.advanceCodePoint();
        }
    }
    readTextContent() {
        let out = '';
        while (this.pos < this.text.length && this.text[this.pos] !== '<') {
            const ch = this.text[this.pos] ?? '';
            if (ch === '&') {
                out += this.readEntity();
                continue;
            }
            if (ch === ']' && this.text.startsWith(']]>', this.pos)) {
                this.error('CODEC_XML_INVALID', "The sequence ']]>' is not allowed in character data.");
            }
            const cp = this.codePointAt(this.pos);
            if (cp < 0 || !isXmlChar(cp)) {
                this.error('CODEC_XML_INVALID', 'Invalid XML character.');
            }
            out += String.fromCodePoint(cp);
            this.advanceCodePoint();
        }
        return out;
    }
    parseElement(depth) {
        const offset = this.pos;
        const { line, column } = this.lines.at(offset);
        if (depth > MAX_DEPTH) {
            this.error('CODEC_XML_INVALID', 'XML nesting depth limit exceeded.', offset);
        }
        if (this.text[this.pos] !== '<') {
            this.error('CODEC_XML_INVALID', 'Expected an element.', offset);
        }
        if (this.startsWith('</')) {
            this.error('CODEC_XML_INVALID', 'Unexpected closing tag.', offset);
        }
        if (this.startsWith('<!--')) {
            this.error('CODEC_XML_INVALID', 'Comments are not allowed inside elements.', offset);
        }
        if (this.startsWith('<![CDATA[')) {
            this.error('CODEC_XML_CDATA_UNSUPPORTED', 'CDATA sections are not supported.', offset);
        }
        if (this.startsWith('<!DOCTYPE') || this.startsWith('<!ENTITY')) {
            this.error('CODEC_XML_XXE', 'DTD / entity declarations are not allowed.', offset);
        }
        if (this.startsWith('<!')) {
            this.error('CODEC_XML_INVALID', 'Unsupported markup declaration.', offset);
        }
        if (this.startsWith('<?')) {
            this.error('CODEC_XML_INVALID', 'Processing instructions are not allowed.', offset);
        }
        this.pos += 1;
        const nameOffset = this.pos;
        const name = this.readName();
        if (name.includes(':')) {
            this.error('CODEC_XML_INVALID', `Namespaced or prefixed element name '${name}' is not allowed.`, nameOffset);
        }
        if (name === 'xmlns') {
            this.error('CODEC_XML_INVALID', "XML namespaces ('xmlns') are not allowed.", nameOffset);
        }
        const attributes = [];
        let selfClosing = false;
        for (;;) {
            const beforeWs = this.pos;
            this.skipSpace();
            if (this.pos >= this.text.length) {
                this.error('CODEC_XML_INVALID', `Unterminated start tag <${name}>.`, offset);
            }
            const ch = this.text[this.pos] ?? '';
            if (ch === '/') {
                if (this.text[this.pos + 1] !== '>') {
                    this.error('CODEC_XML_INVALID', `Malformed empty-element tag <${name}>.`, this.pos);
                }
                this.pos += 2;
                selfClosing = true;
                break;
            }
            if (ch === '>') {
                this.pos += 1;
                break;
            }
            if (this.pos === beforeWs) {
                this.error('CODEC_XML_INVALID', `Expected whitespace before attribute in <${name}>.`, this.pos);
            }
            const attrOffset = this.pos;
            const attrName = this.readName();
            if (attrName.includes(':')) {
                this.error('CODEC_XML_INVALID', `Namespaced or prefixed attribute name '${attrName}' is not allowed.`, attrOffset);
            }
            if (attrName === 'xmlns') {
                this.error('CODEC_XML_INVALID', "XML namespaces ('xmlns') are not allowed.", attrOffset);
            }
            this.skipSpace();
            if (this.text[this.pos] !== '=') {
                this.error('CODEC_XML_INVALID', `Expected '=' after attribute '${attrName}'.`, this.pos);
            }
            this.pos += 1;
            this.skipSpace();
            const quote = this.text[this.pos] ?? '';
            if (quote !== '"' && quote !== "'") {
                this.error('CODEC_XML_INVALID', `Expected a quoted value for attribute '${attrName}'.`, this.pos);
            }
            this.pos += 1;
            const value = this.readAttributeValue(quote);
            if (attributes.some((attr) => attr.name === attrName)) {
                this.error('CODEC_XML_INVALID', `Duplicate attribute '${attrName}'.`, attrOffset);
            }
            const lc = this.lines.at(attrOffset);
            attributes.push({
                name: attrName,
                value,
                offset: attrOffset,
                line: lc.line,
                column: lc.column,
            });
        }
        if (selfClosing) {
            return {
                name,
                attributes,
                children: [],
                text: '',
                offset,
                endOffset: this.pos,
                line,
                column,
            };
        }
        const children = [];
        let text = '';
        for (;;) {
            if (this.pos >= this.text.length) {
                this.error('CODEC_XML_INVALID', `Unclosed element <${name}>.`, offset);
            }
            if (this.startsWith('</')) {
                const closeOffset = this.pos;
                this.pos += 2;
                const closeName = this.readName();
                this.skipSpace();
                if (this.text[this.pos] !== '>') {
                    this.error('CODEC_XML_INVALID', `Malformed closing tag </${closeName}>.`, closeOffset);
                }
                this.pos += 1;
                if (closeName !== name) {
                    this.error('CODEC_XML_INVALID', `Mismatched closing tag </${closeName}> for <${name}>.`, closeOffset);
                }
                return {
                    name,
                    attributes,
                    children,
                    text,
                    offset,
                    endOffset: this.pos,
                    line,
                    column,
                };
            }
            if (this.startsWith('<!--')) {
                this.error('CODEC_XML_INVALID', 'Comments are only allowed before or after the root element.');
            }
            if (this.startsWith('<![CDATA[')) {
                this.error('CODEC_XML_CDATA_UNSUPPORTED', 'CDATA sections are not supported.');
            }
            if (this.startsWith('<!DOCTYPE') || this.startsWith('<!ENTITY')) {
                this.error('CODEC_XML_XXE', 'DTD / entity declarations are not allowed.');
            }
            if (this.startsWith('<!')) {
                this.error('CODEC_XML_INVALID', 'Unsupported markup declaration inside an element.');
            }
            if (this.startsWith('<?')) {
                this.error('CODEC_XML_INVALID', 'Processing instructions are not allowed.');
            }
            if (this.text[this.pos] === '<') {
                children.push(this.parseElement(depth + 1));
                continue;
            }
            text += this.readTextContent();
        }
    }
}
