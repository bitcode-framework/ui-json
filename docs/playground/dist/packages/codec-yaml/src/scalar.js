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
const NULL_LIKE = new Set(['', '~', 'null', 'Null', 'NULL']);
const TRUE_LIKE = new Set(['true', 'True', 'TRUE']);
const FALSE_LIKE = new Set(['false', 'False', 'FALSE']);
const YAML11_TRUE = new Set(['yes', 'Yes', 'YES', 'on', 'On', 'ON', 'y', 'Y']);
const YAML11_FALSE = new Set(['no', 'No', 'NO', 'off', 'Off', 'OFF', 'n', 'N']);
const NON_FINITE_RE = /^[-+]?\.(?:inf|Inf|INF|nan|NaN|NAN)$/;
const INT_DEC_RE = /^[-+]?[0-9]+$/;
const INT_OCT_RE = /^0o[0-7]+$/;
const INT_HEX_RE = /^0x[0-9a-fA-F]+$/;
const FLOAT_RE = /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/;
const TIMESTAMP_RE = /^\d{4}-\d{1,2}-\d{1,2}(?:[Tt ]\d{1,2}:\d{2}:\d{2}(?:\.\d+)?(?:[ \t]*(?:Z|[-+]\d{1,2}(?::?\d{2})?))?)?$/;
const SEXAGESIMAL_RE = /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+(?:\.[0-9_]*)?$/;
const UNRESOLVED_MARKER = Symbol('non-string');
/**
 * YAML 1.2 core schema scalar resolution used to decide whether a plain scalar
 * has string form (needed for the !expr/!logic type rule and for encoder quoting).
 * Returns `unresolved` for constructs outside JSON (`.inf`, `.nan`).
 */
export function classifyCoreScalar(source) {
    if (NULL_LIKE.has(source))
        return { kind: 'null', value: null };
    if (TRUE_LIKE.has(source))
        return { kind: 'boolean', value: true };
    if (FALSE_LIKE.has(source))
        return { kind: 'boolean', value: false };
    if (INT_DEC_RE.test(source)) {
        const value = Number(source);
        if (!Number.isFinite(value))
            return { kind: 'unresolved' };
        return { kind: 'number', value };
    }
    if (INT_OCT_RE.test(source) || INT_HEX_RE.test(source)) {
        const value = Number(source);
        if (!Number.isFinite(value))
            return { kind: 'unresolved' };
        return { kind: 'number', value };
    }
    if (FLOAT_RE.test(source) && /[.eE]/.test(source)) {
        const value = Number(source);
        if (!Number.isFinite(value))
            return { kind: 'unresolved' };
        return { kind: 'number', value };
    }
    if (NON_FINITE_RE.test(source))
        return { kind: 'unresolved' };
    return { kind: 'string', value: source };
}
export { NON_FINITE_RE, TIMESTAMP_RE, SEXAGESIMAL_RE, YAML11_TRUE, YAML11_FALSE, UNRESOLVED_MARKER };
const INDICATOR_START = /^[-?:,[\]{}#&*!|>'"%@`]/;
const UNSAFE_PLAIN_CHARS = /[:#[\]{},&*!|>'"%@`\t\n\r]/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;
export function needsYamlQuotes(value) {
    if (value.length === 0)
        return true;
    if (/^\s|\s$/.test(value))
        return true;
    if (CONTROL_CHARS.test(value))
        return true;
    if (INDICATOR_START.test(value))
        return true;
    if (UNSAFE_PLAIN_CHARS.test(value))
        return true;
    if (value.includes(': ') || value.endsWith(':'))
        return true;
    if (value.includes(' #'))
        return true;
    if (value === '---' || value === '...')
        return true;
    if (value === '<<')
        return true;
    if (NULL_LIKE.has(value) || value === 'Null' || value === 'NULL' || value === '~')
        return true;
    if (TRUE_LIKE.has(value) || FALSE_LIKE.has(value))
        return true;
    if (YAML11_TRUE.has(value) || YAML11_FALSE.has(value))
        return true;
    if (NON_FINITE_RE.test(value))
        return true;
    if (INT_DEC_RE.test(value) || INT_OCT_RE.test(value) || INT_HEX_RE.test(value))
        return true;
    if (FLOAT_RE.test(value))
        return true;
    if (TIMESTAMP_RE.test(value))
        return true;
    if (SEXAGESIMAL_RE.test(value))
        return true;
    return false;
}
export function encodeYamlString(value) {
    if (!needsYamlQuotes(value))
        return value;
    // JSON.stringify escapes U+0000-U+001F, '"' and '\\'; YAML 1.2 double-quoted scalars
    // must not contain raw DEL/C1 control characters (U+007F-U+009F) either.
    return JSON.stringify(value).replace(/[\u007f-\u009f]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
