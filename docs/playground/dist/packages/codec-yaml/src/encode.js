import { CodecError } from './errors.js';
import { encodeYamlString } from './scalar.js';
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
function encodeScalar(value) {
    if (value === null)
        return 'null';
    if (typeof value === 'boolean')
        return value ? 'true' : 'false';
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new CodecError('CODEC_JSON_INVALID', 'Non-finite number is not a JSON value.');
        }
        return Object.is(value, -0) ? '-0' : JSON.stringify(value);
    }
    if (typeof value === 'string')
        return encodeYamlString(value);
    throw new CodecError('CODEC_JSON_INVALID', `Value of type '${typeof value}' is not a JSON value.`);
}
function isNonEmptyCollection(value) {
    if (value === null || typeof value !== 'object')
        return false;
    if (Array.isArray(value))
        return value.length > 0;
    return Object.keys(value).some((key) => value[key] !== undefined);
}
function encodeInline(value) {
    if (Array.isArray(value))
        return '[]';
    if (value !== null && typeof value === 'object')
        return '{}';
    return encodeScalar(value);
}
function encodeBlock(value, indent) {
    const pad = ' '.repeat(indent);
    if (Array.isArray(value)) {
        if (value.length === 0)
            return `${pad}[]`;
        const lines = [];
        for (const item of value) {
            if (isNonEmptyCollection(item)) {
                const childLines = encodeBlock(item, indent + 2).split('\n');
                const first = childLines[0];
                lines.push(`${pad}- ${first.slice(indent + 2)}`);
                for (let i = 1; i < childLines.length; i += 1)
                    lines.push(childLines[i]);
            }
            else {
                lines.push(`${pad}- ${encodeInline(item)}`);
            }
        }
        return lines.join('\n');
    }
    if (value !== null && typeof value === 'object') {
        const record = value;
        const keys = Object.keys(record)
            .filter((key) => record[key] !== undefined)
            .sort();
        if (keys.length === 0)
            return `${pad}{}`;
        const lines = [];
        for (const key of keys) {
            const child = record[key];
            if (isNonEmptyCollection(child)) {
                lines.push(`${pad}${encodeYamlString(key)}:`);
                lines.push(encodeBlock(child, indent + 2));
            }
            else {
                lines.push(`${pad}${encodeYamlString(key)}: ${encodeInline(child)}`);
            }
        }
        return lines.join('\n');
    }
    return `${pad}${encodeScalar(value)}`;
}
export function encodeYaml(value) {
    assertJsonValue(value, undefined);
    return `${encodeBlock(value, 0)}\n`;
}
