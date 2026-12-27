import { exprError } from '../errors.js';
const I18N_KEY_RE = /^[a-z][a-zA-Z0-9_]*(\.[a-z][a-zA-Z0-9_]*)*$/;
const PLURAL_CATEGORIES = new Set([
    'zero',
    'one',
    'two',
    'few',
    'many',
    'other',
]);
const MAX_BRACE_DEPTH = 4;
function argTypeError(message) {
    throw exprError('EXPR_I18N_ARG_TYPE', `i18n.t: ${message}`);
}
function messageError(message) {
    throw exprError('EXPR_I18N_MESSAGE_INVALID', `i18n.t: ${message}`);
}
function argMissingError(name) {
    throw exprError('EXPR_I18N_ARG_MISSING', `i18n.t: missing param '${name}'.`);
}
function normalizeLocale(raw) {
    const cleaned = raw.trim().replace(/_/g, '-');
    const parts = cleaned.split('-').filter((part) => part.length > 0);
    if (parts.length === 0)
        return '';
    const out = [(parts[0] ?? '').toLowerCase()];
    for (const part of parts.slice(1)) {
        if (/^[A-Za-z]{2}$/.test(part))
            out.push(part.toUpperCase());
        else if (/^[A-Za-z]{4}$/.test(part))
            out.push(part[0].toUpperCase() + part.slice(1).toLowerCase());
        else
            out.push(part.toLowerCase());
    }
    return out.join('-');
}
function localeChain(locale) {
    const normalized = normalizeLocale(locale);
    const candidates = [];
    if (normalized.length > 0) {
        candidates.push(normalized);
        const base = normalized.split('-')[0] ?? '';
        if (base.length > 0 && base !== normalized)
            candidates.push(base);
    }
    if (!candidates.includes('en'))
        candidates.push('en');
    return candidates;
}
function lookupCatalogMessage(catalog, locale, key) {
    if (catalog === undefined || catalog === null || typeof catalog !== 'object')
        return undefined;
    const direct = Object.hasOwn(catalog, locale) ? catalog[locale] : undefined;
    if (direct !== undefined && typeof direct === 'object' && direct !== null) {
        if (Object.hasOwn(direct, key) && typeof direct[key] === 'string')
            return direct[key];
    }
    for (const catalogLocale of Object.keys(catalog)) {
        if (catalogLocale === locale)
            continue;
        if (normalizeLocale(catalogLocale) !== locale)
            continue;
        const messages = catalog[catalogLocale];
        if (messages === undefined || messages === null || typeof messages !== 'object')
            continue;
        if (Object.hasOwn(messages, key) && typeof messages[key] === 'string')
            return messages[key];
    }
    return undefined;
}
function parseTemplate(source) {
    let pos = 0;
    function skipWhitespace() {
        while (pos < source.length) {
            const ch = source[pos];
            if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n')
                pos += 1;
            else
                break;
        }
    }
    function readToken() {
        const start = pos;
        while (pos < source.length) {
            const ch = source[pos];
            if (ch === ' ' ||
                ch === '\t' ||
                ch === '\r' ||
                ch === '\n' ||
                ch === '{' ||
                ch === '}' ||
                ch === ',') {
                break;
            }
            pos += 1;
        }
        return source.slice(start, pos);
    }
    function parseNodes(nested, depth, pluralActive) {
        const nodes = [];
        let text = '';
        const flush = () => {
            if (text.length > 0) {
                nodes.push({ kind: 'text', value: text });
                text = '';
            }
        };
        while (pos < source.length) {
            const ch = source[pos];
            if (ch === '}') {
                if (!nested)
                    messageError('unmatched closing brace');
                flush();
                return nodes;
            }
            if (ch === "'") {
                pos += 1;
                if (source[pos] === "'") {
                    text += "'";
                    pos += 1;
                    continue;
                }
                if (source[pos] === '{' || source[pos] === '}' || source[pos] === '#') {
                    const close = source.indexOf("'", pos);
                    if (close === -1)
                        messageError('unterminated quoted literal');
                    text += source.slice(pos, close);
                    pos = close + 1;
                    continue;
                }
                text += "'";
                continue;
            }
            if (ch === '{') {
                flush();
                pos += 1;
                nodes.push(parseArgument(depth + 1, pluralActive));
                continue;
            }
            if (ch === '#' && pluralActive) {
                flush();
                nodes.push({ kind: 'hash' });
                pos += 1;
                continue;
            }
            text += ch;
            pos += 1;
        }
        if (nested)
            messageError('unterminated brace');
        flush();
        return nodes;
    }
    function parseArgument(depth, pluralActive) {
        if (depth > MAX_BRACE_DEPTH)
            messageError('braces nested too deeply');
        skipWhitespace();
        const name = readToken();
        if (name.length === 0 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
            messageError('invalid placeholder name');
        }
        skipWhitespace();
        if (pos >= source.length)
            messageError('unterminated argument');
        if (source[pos] === '}') {
            pos += 1;
            return { kind: 'arg', name };
        }
        if (source[pos] !== ',')
            messageError("expected ',' or '}' in argument");
        pos += 1;
        skipWhitespace();
        const argumentType = readToken();
        if (argumentType !== 'plural' && argumentType !== 'select') {
            messageError(`unsupported ICU argument type '${argumentType}'`);
        }
        skipWhitespace();
        if (source[pos] !== ',')
            messageError("expected ',' after argument type");
        pos += 1;
        if (argumentType === 'plural') {
            const branches = [];
            const seen = new Set();
            for (;;) {
                skipWhitespace();
                if (pos >= source.length)
                    messageError('unterminated plural argument');
                if (source[pos] === '}') {
                    pos += 1;
                    break;
                }
                const rawSelector = readToken();
                if (rawSelector.length === 0)
                    messageError('missing plural selector');
                let selector;
                if (rawSelector.startsWith('=')) {
                    const digits = rawSelector.slice(1);
                    if (!/^-?[0-9]+$/.test(digits))
                        messageError(`invalid plural selector '${rawSelector}'`);
                    const value = Number(digits);
                    if (!Number.isSafeInteger(value))
                        messageError(`invalid plural selector '${rawSelector}'`);
                    const canonicalKey = `=${String(value)}`;
                    if (seen.has(canonicalKey))
                        messageError(`duplicate plural selector '${rawSelector}'`);
                    seen.add(canonicalKey);
                    selector = { kind: 'exact', value, key: canonicalKey };
                }
                else {
                    if (!PLURAL_CATEGORIES.has(rawSelector)) {
                        messageError(`invalid plural category '${rawSelector}'`);
                    }
                    if (seen.has(rawSelector))
                        messageError(`duplicate plural selector '${rawSelector}'`);
                    seen.add(rawSelector);
                    selector = { kind: 'category', value: rawSelector, key: rawSelector };
                }
                skipWhitespace();
                if (source[pos] !== '{')
                    messageError(`expected '{' after plural selector '${rawSelector}'`);
                pos += 1;
                const body = parseNodes(true, depth, true);
                if (source[pos] !== '}')
                    messageError('unterminated plural branch');
                pos += 1;
                branches.push({ selector, body });
            }
            if (!seen.has('other'))
                messageError("plural argument requires an 'other' branch");
            return { kind: 'plural', name, branches };
        }
        const branches = [];
        const seen = new Set();
        for (;;) {
            skipWhitespace();
            if (pos >= source.length)
                messageError('unterminated select argument');
            if (source[pos] === '}') {
                pos += 1;
                break;
            }
            const selector = readToken();
            if (selector.length === 0)
                messageError('missing select selector');
            if (seen.has(selector))
                messageError(`duplicate select selector '${selector}'`);
            seen.add(selector);
            skipWhitespace();
            if (source[pos] !== '{')
                messageError(`expected '{' after select selector '${selector}'`);
            pos += 1;
            const body = parseNodes(true, depth, pluralActive);
            if (source[pos] !== '}')
                messageError('unterminated select branch');
            pos += 1;
            branches.push({ selector, body });
        }
        if (!seen.has('other'))
            messageError("select argument requires an 'other' branch");
        return { kind: 'select', name, branches };
    }
    return parseNodes(false, 0, false);
}
function formatNumberValue(value) {
    if (Object.is(value, -0))
        return '0';
    return String(value);
}
function formatSimpleParam(name, value) {
    if (value === null)
        return '';
    if (typeof value === 'string')
        return value;
    if (typeof value === 'boolean')
        return value ? 'true' : 'false';
    if (typeof value === 'number') {
        if (!Number.isFinite(value))
            argTypeError(`param '${name}' must be a finite number`);
        return formatNumberValue(value);
    }
    argTypeError(`param '${name}' cannot be interpolated as a simple value`);
}
function readParam(params, name) {
    if (!Object.hasOwn(params, name) || params[name] === undefined)
        argMissingError(name);
    return params[name];
}
function renderNodes(nodes, params, locale, ctx, pluralNumber) {
    let out = '';
    for (const node of nodes) {
        if (node.kind === 'text') {
            out += node.value;
        }
        else if (node.kind === 'hash') {
            out += pluralNumber ?? '#';
        }
        else if (node.kind === 'arg') {
            out += formatSimpleParam(node.name, readParam(params, node.name));
        }
        else if (node.kind === 'plural') {
            const value = readParam(params, node.name);
            if (typeof value !== 'number' || !Number.isFinite(value)) {
                argTypeError(`param '${node.name}' must be a finite number for plural`);
            }
            const exact = node.branches.find((branch) => branch.selector.kind === 'exact' && branch.selector.value === value);
            let chosen = exact;
            if (chosen === undefined) {
                const rawCategory = ctx.pluralCategory(locale, value);
                const category = PLURAL_CATEGORIES.has(rawCategory) ? rawCategory : 'other';
                chosen =
                    node.branches.find((branch) => branch.selector.kind === 'category' && branch.selector.value === category) ??
                        node.branches.find((branch) => branch.selector.kind === 'category' && branch.selector.value === 'other');
            }
            if (chosen === undefined)
                messageError("plural argument requires an 'other' branch");
            out += renderNodes(chosen.body, params, locale, ctx, formatNumberValue(value));
        }
        else {
            const value = readParam(params, node.name);
            if (typeof value !== 'string') {
                argTypeError(`param '${node.name}' must be a string for select`);
            }
            const chosen = node.branches.find((branch) => branch.selector === value) ??
                node.branches.find((branch) => branch.selector === 'other');
            if (chosen === undefined)
                messageError("select argument requires an 'other' branch");
            out += renderNodes(chosen.body, params, locale, ctx, pluralNumber);
        }
    }
    return out;
}
export function defaultPluralCategory(locale, count) {
    if (!Number.isFinite(count))
        return 'other';
    const normalized = normalizeLocale(locale);
    const base = normalized.split('-')[0] ?? 'en';
    const absolute = Math.abs(count);
    if (!Number.isInteger(absolute))
        return 'other';
    switch (base) {
        case 'ja':
        case 'ko':
        case 'zh':
        case 'th':
        case 'vi':
            return 'other';
        case 'fr':
            return absolute === 0 || absolute === 1 ? 'one' : 'other';
        case 'ru':
        case 'uk':
        case 'be': {
            const mod10 = absolute % 10;
            const mod100 = absolute % 100;
            if (mod10 === 1 && mod100 !== 11)
                return 'one';
            if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14))
                return 'few';
            return 'many';
        }
        case 'pl': {
            const mod10 = absolute % 10;
            const mod100 = absolute % 100;
            if (absolute === 1)
                return 'one';
            if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14))
                return 'few';
            return 'many';
        }
        case 'ar': {
            if (absolute === 0)
                return 'zero';
            if (absolute === 1)
                return 'one';
            if (absolute === 2)
                return 'two';
            const mod100 = absolute % 100;
            if (mod100 >= 3 && mod100 <= 10)
                return 'few';
            if (mod100 >= 11 && mod100 <= 99)
                return 'many';
            return 'other';
        }
        default:
            return absolute === 1 ? 'one' : 'other';
    }
}
export function runI18nT(args, ctx) {
    if (args.length < 1 || args.length > 3) {
        throw exprError('EXPR_CALL_ARG_TYPE', `i18n.t: expected 1..3 argument(s), got ${String(args.length)}.`);
    }
    const key = args[0];
    if (typeof key !== 'string')
        argTypeError('key must be a string');
    if (!I18N_KEY_RE.test(key))
        messageError(`key '${key}' does not match the i18n key grammar`);
    let params = {};
    if (args.length >= 2 && args[1] !== undefined) {
        const rawParams = args[1];
        if (typeof rawParams !== 'object' ||
            rawParams === null ||
            Array.isArray(rawParams)) {
            argTypeError('params must be an object');
        }
        params = rawParams;
    }
    let localeArgument;
    if (args.length >= 3 && args[2] !== undefined) {
        if (typeof args[2] !== 'string')
            argTypeError('locale must be a string');
        localeArgument = args[2];
    }
    const metaLocale = ctx.metaLocale();
    const locale = localeArgument ?? metaLocale ?? ctx.defaultLocale();
    const resolvedLocale = normalizeLocale(locale);
    const catalog = ctx.i18nCatalog();
    let message;
    for (const candidate of localeChain(locale)) {
        const found = lookupCatalogMessage(catalog, candidate, key);
        if (found !== undefined) {
            message = found;
            break;
        }
    }
    if (message === undefined) {
        ctx.emitDiagnostic({
            code: 'UI_I18N_KEY_MISSING',
            message: `Missing i18n message '${key}' for locale '${resolvedLocale.length > 0 ? resolvedLocale : 'en'}'.`,
            severity: 'warning',
            source: 'expression',
            path: key,
        });
        return key;
    }
    const nodes = parseTemplate(message);
    return renderNodes(nodes, params, resolvedLocale.length > 0 ? resolvedLocale : 'en', ctx, undefined);
}
