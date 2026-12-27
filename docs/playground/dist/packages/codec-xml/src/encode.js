import { CodecError } from './errors.js';
import { UI_XML_ROOTS } from './decode.js';
import { isXmlChar, isValidXmlName } from './parser.js';
const ALLOWED_ROOTS = new Set(UI_XML_ROOTS);
const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';
function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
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
        if (!isPlainObject(value)) {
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
function assertXmlText(text, path) {
    for (let offset = 0; offset < text.length;) {
        const cp = text.codePointAt(offset);
        if (cp === undefined || !isXmlChar(cp)) {
            throw new CodecError('CODEC_XML_INVALID', `String contains a character that cannot be represented in XML 1.0${path !== undefined ? ` at ${path}` : ''}.`, { path });
        }
        offset += cp > 0xffff ? 2 : 1;
    }
}
export function escapeXmlText(text, path = undefined) {
    assertXmlText(text, path);
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\r/g, '&#13;');
}
export function escapeXmlAttribute(text, path = undefined) {
    assertXmlText(text, path);
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/\r/g, '&#13;')
        .replace(/\n/g, '&#10;')
        .replace(/\t/g, '&#9;');
}
function joinPath(parent, key) {
    return parent.length === 0 ? key : `${parent}.${key}`;
}
function encodeTypedField(key, value, path) {
    return `<field name="${escapeXmlAttribute(key, path)}">${encodeTypedValue(value, path)}</field>`;
}
function encodeTypedFields(record, path) {
    let out = '';
    for (const [key, value] of Object.entries(record)) {
        if (value === undefined)
            continue;
        out += encodeTypedField(key, value, joinPath(path, key));
    }
    return out;
}
function encodeTypedValue(value, path) {
    if (value === null)
        return '<null/>';
    if (typeof value === 'string')
        return `<string>${escapeXmlText(value, path)}</string>`;
    if (typeof value === 'boolean')
        return `<boolean>${value ? 'true' : 'false'}</boolean>`;
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new CodecError('CODEC_JSON_INVALID', `Non-finite number at ${path}.`, { path });
        }
        return `<number>${Object.is(value, -0) ? '-0' : JSON.stringify(value)}</number>`;
    }
    if (Array.isArray(value)) {
        if (value.length === 0)
            return '<array/>';
        const items = value
            .map((item, index) => encodeTypedValue(item, `${path}[${String(index)}]`))
            .join('');
        return `<array>${items}</array>`;
    }
    if (isPlainObject(value)) {
        const keys = Object.keys(value).filter((key) => value[key] !== undefined);
        if (keys.length === 1) {
            const only = keys[0];
            if (only === '$expr' && typeof value.$expr === 'string') {
                return `<expr>${escapeXmlText(value.$expr, path)}</expr>`;
            }
            if (only === '$bind' && typeof value.$bind === 'string') {
                return `<bind>${escapeXmlText(value.$bind, path)}</bind>`;
            }
            if (only === '$token' && typeof value.$token === 'string') {
                return `<token>${escapeXmlText(value.$token, path)}</token>`;
            }
            if (only === '$literal') {
                return `<literal>${encodeTypedValue(value.$literal, joinPath(path, '$literal'))}</literal>`;
            }
        }
        if (keys.length === 0)
            return '<object/>';
        return `<object>${encodeTypedFields(value, path)}</object>`;
    }
    throw new CodecError('CODEC_JSON_INVALID', `Value of type '${typeof value}' is not a JSON value at ${path}.`, { path });
}
function encodeTypedDocument(root, record) {
    const fields = encodeTypedFields(record, '');
    const element = fields.length === 0 ? `<${root}/>` : `<${root}>${fields}</${root}>`;
    return `${XML_DECLARATION}${element}\n`;
}
function assertCompactName(name, path) {
    if (!isValidXmlName(name) || name === 'xmlns') {
        throw new CodecError('CODEC_XML_INVALID', `Key '${name}' cannot be represented as an XML element name in compact UI-XML.`, { path });
    }
}
function encodeCompactElement(name, value, path) {
    assertCompactName(name, path);
    if (typeof value === 'string') {
        return `<${name}>${escapeXmlText(value, path)}</${name}>`;
    }
    if (!isPlainObject(value)) {
        throw new CodecError('CODEC_XML_INVALID', `Compact UI-XML supports only string leaves and plain object members; got ${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value} at ${path}.`, { path });
    }
    const entries = Object.entries(value).filter(([, child]) => child !== undefined);
    if (entries.length === 0 && path.length > 0) {
        throw new CodecError('CODEC_XML_INVALID', `Compact UI-XML cannot represent an empty object at ${path}.`, { path });
    }
    const allStrings = entries.length > 0 && entries.every(([, child]) => typeof child === 'string');
    const isRoot = path.length === 0;
    let attributes = '';
    let children = '';
    for (const [key, child] of entries) {
        const childPath = joinPath(path, key);
        if (allStrings && !isRoot) {
            children += encodeCompactElement(key, child, childPath);
            continue;
        }
        if (typeof child === 'string') {
            assertCompactName(key, childPath);
            attributes += ` ${key}="${escapeXmlAttribute(child, childPath)}"`;
        }
        else {
            children += encodeCompactElement(key, child, childPath);
        }
    }
    if (entries.length === 0)
        return `<${name}/>`;
    if (children.length === 0)
        return `<${name}${attributes}/>`;
    return `<${name}${attributes}>${children}</${name}>`;
}
function encodeCompactDocument(root, record) {
    return encodeCompactElement(root, record, '');
}
export function encodeUiXml(value, options = {}) {
    const root = options.root ?? 'ui-document';
    if (!ALLOWED_ROOTS.has(root)) {
        throw new CodecError('CODEC_XML_UNKNOWN_ROOT', `Unknown root element <${String(root)}>; expected one of ${[...UI_XML_ROOTS].join(', ')}.`);
    }
    assertJsonValue(value, undefined);
    if (!isPlainObject(value)) {
        throw new CodecError('CODEC_JSON_INVALID', 'UI-XML root value must be a JSON object.');
    }
    const form = options.form ?? 'typed';
    if (form === 'compact')
        return encodeCompactDocument(root, value);
    return encodeTypedDocument(root, value);
}
