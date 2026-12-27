import { diagnosticSeverity, diagnosticSource, isPlainObject } from '../validation/common.js';
export const ALLOWED_RAW_HTML_ELEMENTS = [
    'div',
    'span',
    'p',
    'br',
    'hr',
    'strong',
    'em',
    'b',
    'i',
    'u',
    's',
    'small',
    'sub',
    'sup',
    'ul',
    'ol',
    'li',
    'dl',
    'dt',
    'dd',
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'code',
    'pre',
    'blockquote',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'a',
    'img',
    'section',
    'article',
    'header',
    'footer',
    'figure',
    'figcaption',
];
export const ALLOWED_RAW_HTML_ATTRIBUTES = [
    'id',
    'class',
    'title',
    'lang',
    'dir',
    'alt',
    'width',
    'height',
    'colspan',
    'rowspan',
    'href',
    'src',
    'target',
    'rel',
    'aria-label',
    'aria-describedby',
    'aria-hidden',
    'aria-expanded',
    'aria-controls',
    'aria-current',
    'aria-level',
    'aria-live',
    'aria-atomic',
    'role',
];
const ALLOWED_ARIA = new Set([
    'aria-label',
    'aria-describedby',
    'aria-hidden',
    'aria-expanded',
    'aria-controls',
    'aria-current',
    'aria-level',
    'aria-live',
    'aria-atomic',
]);
const ALLOWED_ROLES = new Set([
    'note',
    'status',
    'alert',
    'presentation',
    'none',
    'table',
    'row',
    'cell',
    'columnheader',
    'rowheader',
    'list',
    'listitem',
    'link',
    'img',
]);
const ALLOWED_ELEMENT_SET = new Set(ALLOWED_RAW_HTML_ELEMENTS);
const VOID_ELEMENTS = new Set(['br', 'hr', 'img']);
const ASSET_RE = /^[a-z0-9][a-z0-9/_.-]*$/;
const TEMPLATING_RE = /\{\{|\}\}|<%=?|%>/;
function issue(code, message) {
    return { code, message };
}
function parseHttpsOrigin(value) {
    const match = /^https:\/\/([^/?#]+)(.*)$/.exec(value);
    if (match === null)
        return null;
    const authority = match[1];
    if (authority.length === 0)
        return null;
    if (authority.includes('@'))
        return null;
    return { origin: `https://${authority.toLowerCase()}`, rest: match[2] };
}
export function validateRawHtmlAsset(value, allowlist) {
    const issues = [];
    if (!ASSET_RE.test(value) || value.split('/').includes('..')) {
        issues.push(issue('UI_RAWHTML_SOURCE_INVALID', 'Raw HTML asset reference is invalid.'));
        return issues;
    }
    if (allowlist !== undefined &&
        allowlist.assets !== undefined &&
        !allowlist.assets.includes(value)) {
        issues.push(issue('UI_RAWHTML_ALLOWLIST_DENIED', 'Raw HTML asset is outside the host allowlist.'));
    }
    return issues;
}
export function validateRawHtmlSrc(value, allowlist) {
    const issues = [];
    if (value.includes('#')) {
        issues.push(issue('UI_RAWHTML_SOURCE_INVALID', 'Raw HTML src must not contain a fragment.'));
        return issues;
    }
    const parsed = parseHttpsOrigin(value);
    if (parsed === null) {
        issues.push(issue('UI_RAWHTML_SOURCE_INVALID', 'Raw HTML src must be an absolute https URL without credentials.'));
        return issues;
    }
    if (allowlist?.origins !== undefined) {
        const allowed = allowlist.origins.map((origin) => origin.toLowerCase());
        if (!allowed.includes(parsed.origin)) {
            issues.push(issue('UI_RAWHTML_ALLOWLIST_DENIED', 'Raw HTML src origin is outside the host allowlist.'));
        }
    }
    return issues;
}
export function validateRawHtmlSource(kind, value, options = {}) {
    const issues = kind === 'asset' ? validateRawHtmlAsset(value, options.allowlist) : validateRawHtmlSrc(value, options.allowlist);
    return issues.map((item) => ({ code: item.code, message: item.message }));
}
function escapeText(value) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttribute(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function isSafeHref(value) {
    const lower = value.trim().toLowerCase();
    if (lower.startsWith('#') || lower.startsWith('/')) {
        return !lower.startsWith('//');
    }
    return lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('mailto:') || lower.startsWith('tel:');
}
function isForbiddenHref(value) {
    const lower = value.trim().toLowerCase();
    return (lower.startsWith('javascript:') ||
        lower.startsWith('data:') ||
        lower.startsWith('vbscript:') ||
        lower.startsWith('file:') ||
        lower.startsWith('filesystem:') ||
        lower.startsWith('//'));
}
function hrefAllowed(value, allowlist) {
    const lower = value.trim().toLowerCase();
    if (lower.startsWith('https://') || lower.startsWith('http://')) {
        const match = /^(https?):\/\/([^/?#]+)/.exec(lower);
        if (match === null)
            return false;
        const origin = `${match[1]}://${match[2]}`;
        const origins = allowlist?.origins?.map((item) => item.toLowerCase()) ?? [];
        return origins.includes(origin);
    }
    return true;
}
function imgSrcAllowed(value, allowlist) {
    const lower = value.trim().toLowerCase();
    if (lower.startsWith('https://') || lower.startsWith('http://')) {
        const match = /^(https?):\/\/([^/?#]+)/.exec(lower);
        if (match === null)
            return false;
        const origin = `${match[1]}://${match[2]}`;
        const origins = allowlist?.origins?.map((item) => item.toLowerCase()) ?? [];
        return origins.includes(origin);
    }
    return allowlist?.assets?.includes(value) === true;
}
function parseAttributes(source, start) {
    const attrs = [];
    let index = start;
    while (index < source.length) {
        while (index < source.length && /\s/.test(source[index]))
            index += 1;
        if (index >= source.length)
            return { error: issue('UI_RAWHTML_INVALID', 'Unclosed tag.') };
        if (source[index] === '>' || source.startsWith('/>', index)) {
            return { attrs, end: index };
        }
        const nameMatch = /^[A-Za-z_:][A-Za-z0-9_:.-]*/.exec(source.slice(index));
        if (nameMatch === null)
            return { error: issue('UI_RAWHTML_INVALID', 'Malformed attribute.') };
        const name = nameMatch[0].toLowerCase();
        index += nameMatch[0].length;
        while (index < source.length && /\s/.test(source[index]))
            index += 1;
        let value = '';
        if (source[index] === '=') {
            index += 1;
            while (index < source.length && /\s/.test(source[index]))
                index += 1;
            const quote = source[index];
            if (quote === '"' || quote === "'") {
                index += 1;
                const end = source.indexOf(quote, index);
                if (end === -1)
                    return { error: issue('UI_RAWHTML_INVALID', 'Unclosed attribute value.') };
                value = source.slice(index, end);
                index = end + 1;
            }
            else {
                const unquoted = /^[^\s"'=<>`]+/.exec(source.slice(index));
                if (unquoted === null)
                    return { error: issue('UI_RAWHTML_INVALID', 'Malformed attribute value.') };
                value = unquoted[0];
                index += unquoted[0].length;
            }
        }
        attrs.push({ name, value });
    }
    return { error: issue('UI_RAWHTML_INVALID', 'Unclosed tag.') };
}
function tokenizeHtml(html) {
    const tokens = [];
    let index = 0;
    let textStart = 0;
    const flushText = (end) => {
        if (end > textStart) {
            tokens.push({ kind: 'text', text: html.slice(textStart, end) });
        }
    };
    while (index < html.length) {
        const lt = html.indexOf('<', index);
        if (lt === -1)
            break;
        if (html.startsWith('<!--', lt)) {
            return { ok: false, issues: [issue('UI_RAWHTML_INVALID', 'HTML comments are not allowed.')] };
        }
        if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
            return { ok: false, issues: [issue('UI_RAWHTML_INVALID', 'Doctype or processing instructions are not allowed.')] };
        }
        flushText(lt);
        let cursor = lt + 1;
        while (cursor < html.length && /\s/.test(html[cursor]))
            cursor += 1;
        if (html[cursor] === '/') {
            cursor += 1;
            const nameMatch = /^[A-Za-z][A-Za-z0-9-]*/.exec(html.slice(cursor));
            if (nameMatch === null)
                return { ok: false, issues: [issue('UI_RAWHTML_INVALID', 'Malformed closing tag.')] };
            cursor += nameMatch[0].length;
            while (cursor < html.length && /\s/.test(html[cursor]))
                cursor += 1;
            if (html[cursor] !== '>')
                return { ok: false, issues: [issue('UI_RAWHTML_INVALID', 'Malformed closing tag.')] };
            tokens.push({ kind: 'close', name: nameMatch[0].toLowerCase() });
            index = cursor + 1;
            textStart = index;
            continue;
        }
        const nameMatch = /^[A-Za-z][A-Za-z0-9-]*/.exec(html.slice(cursor));
        if (nameMatch === null)
            return { ok: false, issues: [issue('UI_RAWHTML_INVALID', 'Malformed tag.')] };
        const name = nameMatch[0].toLowerCase();
        const attrResult = parseAttributes(html, cursor + nameMatch[0].length);
        if ('error' in attrResult)
            return { ok: false, issues: [attrResult.error] };
        let end = attrResult.end;
        let selfClosing = false;
        if (html.startsWith('/>', end)) {
            selfClosing = true;
            end += 2;
        }
        else if (html[end] === '>') {
            end += 1;
        }
        else {
            return { ok: false, issues: [issue('UI_RAWHTML_INVALID', 'Malformed tag.')] };
        }
        tokens.push({ kind: 'open', name, attrs: attrResult.attrs, selfClosing });
        index = end;
        textStart = index;
    }
    flushText(html.length);
    return { ok: true, tokens };
}
function errorResult(issues, path) {
    return {
        ok: false,
        html: '',
        diagnostics: issues.map((item) => ({
            code: item.code,
            message: item.message,
            severity: 'error',
            source: 'language',
            ...(path !== undefined ? { path } : {}),
        })),
    };
}
export function sanitizeRawHtml(html, options = {}) {
    if (TEMPLATING_RE.test(html)) {
        return errorResult([issue('UI_RAWHTML_INVALID', 'Templating sequences are not allowed in raw HTML.')], options.path);
    }
    const parsed = tokenizeHtml(html);
    if (!parsed.ok)
        return errorResult(parsed.issues, options.path);
    const issues = [];
    const output = [];
    const idSet = new Set();
    const stack = [];
    let skipImgDepth = 0;
    let skipImgTag = '';
    let skipImgNested = 0;
    const emitOpen = (name, attrs, selfClosing) => {
        const outAttrs = [];
        let targetBlank = false;
        let relValue = null;
        let hrefValue = null;
        let srcValue = null;
        let srcDisallowed = false;
        let droppedHref = false;
        const seen = new Set();
        for (const attr of attrs) {
            const attrName = attr.name;
            if (seen.has(attrName)) {
                issues.push(issue('UI_RAWHTML_INVALID', `Duplicate attribute '${attrName}'.`));
                continue;
            }
            seen.add(attrName);
            if (attrName.startsWith('on')) {
                issues.push(issue('UI_RAWHTML_INVALID', `Event handler attribute '${attrName}' is forbidden.`));
                continue;
            }
            if (attrName === 'style' || attrName === 'srcdoc' || attrName === 'srcset' || attrName === 'formaction' || attrName === 'contenteditable' || attrName === 'tabindex' || attrName === 'autofocus' || attrName.startsWith('xlink:') || attrName === 'xmlns' || attrName.startsWith('data-')) {
                issues.push(issue('UI_RAWHTML_INVALID', `Attribute '${attrName}' is forbidden.`));
                continue;
            }
            if (attrName === 'href') {
                if (name !== 'a') {
                    issues.push(issue('UI_RAWHTML_INVALID', `Attribute 'href' is only allowed on 'a'.`));
                    continue;
                }
                if (isForbiddenHref(attr.value) || !isSafeHref(attr.value)) {
                    issues.push(issue('UI_RAWHTML_INVALID', 'Href URL scheme is forbidden.'));
                    continue;
                }
                if (!hrefAllowed(attr.value, options.allowlist)) {
                    droppedHref = true;
                    continue;
                }
                hrefValue = attr.value;
                continue;
            }
            if (attrName === 'src') {
                if (name !== 'img') {
                    issues.push(issue('UI_RAWHTML_INVALID', `Attribute 'src' is only allowed on 'img'.`));
                    continue;
                }
                const lower = attr.value.trim().toLowerCase();
                if (lower.startsWith('javascript:') ||
                    lower.startsWith('data:') ||
                    lower.startsWith('blob:') ||
                    lower.startsWith('file:') ||
                    lower.startsWith('//')) {
                    issues.push(issue('UI_RAWHTML_INVALID', 'Image src scheme is forbidden.'));
                    continue;
                }
                if (!imgSrcAllowed(attr.value, options.allowlist)) {
                    srcDisallowed = true;
                    continue;
                }
                srcValue = attr.value;
                continue;
            }
            if (attrName === 'target') {
                if (name !== 'a' || (attr.value !== '_blank' && attr.value !== '_self')) {
                    issues.push(issue('UI_RAWHTML_INVALID', 'Target attribute is invalid.'));
                    continue;
                }
                if (attr.value === '_blank')
                    targetBlank = true;
                outAttrs.push({ name: 'target', value: attr.value });
                continue;
            }
            if (attrName === 'rel') {
                if (name !== 'a') {
                    issues.push(issue('UI_RAWHTML_INVALID', `Attribute 'rel' is only allowed on 'a'.`));
                    continue;
                }
                relValue = attr.value;
                continue;
            }
            if (attrName === 'role') {
                if (!ALLOWED_ROLES.has(attr.value)) {
                    issues.push(issue('UI_RAWHTML_INVALID', `Role '${attr.value}' is not allowed.`));
                    continue;
                }
                outAttrs.push(attr);
                continue;
            }
            if (ALLOWED_ARIA.has(attrName)) {
                outAttrs.push(attr);
                continue;
            }
            if (attrName === 'id') {
                if (attr.value.length === 0 || idSet.has(attr.value) || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(attr.value)) {
                    issues.push(issue('UI_RAWHTML_INVALID', 'Raw HTML id is invalid or duplicated.'));
                    continue;
                }
                idSet.add(attr.value);
                outAttrs.push(attr);
                continue;
            }
            if (ALLOWED_RAW_HTML_ATTRIBUTES.includes(attrName)) {
                outAttrs.push(attr);
                continue;
            }
            issues.push(issue('UI_RAWHTML_INVALID', `Attribute '${attrName}' is not allowed.`));
        }
        if (srcDisallowed) {
            skipImgDepth = 1;
            skipImgTag = name;
            skipImgNested = 0;
            return;
        }
        if (droppedHref)
            hrefValue = null;
        if (hrefValue !== null)
            outAttrs.push({ name: 'href', value: hrefValue });
        if (srcValue !== null)
            outAttrs.push({ name: 'src', value: srcValue });
        if (targetBlank) {
            const merged = relValue === null ? 'noopener noreferrer' : `${relValue} noopener noreferrer`;
            outAttrs.push({ name: 'rel', value: merged });
        }
        else if (relValue !== null) {
            outAttrs.push({ name: 'rel', value: relValue });
        }
        const attrText = outAttrs
            .map((attr) => ` ${attr.name}="${escapeAttribute(attr.value)}"`)
            .join('');
        output.push(`<${name}${attrText}${selfClosing ? ' /' : ''}>`);
        if (!selfClosing && !VOID_ELEMENTS.has(name))
            stack.push(name);
    };
    for (const token of parsed.tokens) {
        if (skipImgDepth > 0) {
            if (token.kind === 'open') {
                if (token.name === skipImgTag && !token.selfClosing)
                    skipImgNested += 1;
            }
            else if (token.kind === 'close') {
                if (token.name === skipImgTag) {
                    if (skipImgNested === 0) {
                        skipImgDepth = 0;
                        skipImgTag = '';
                    }
                    else {
                        skipImgNested -= 1;
                    }
                }
            }
            continue;
        }
        if (token.kind === 'text') {
            output.push(escapeText(token.text));
            continue;
        }
        if (token.kind === 'open') {
            if (!ALLOWED_ELEMENT_SET.has(token.name)) {
                issues.push(issue('UI_RAWHTML_INVALID', `Element '${token.name}' is not allowed.`));
                continue;
            }
            emitOpen(token.name, token.attrs, token.selfClosing);
            continue;
        }
        if (!ALLOWED_ELEMENT_SET.has(token.name)) {
            issues.push(issue('UI_RAWHTML_INVALID', `Element '${token.name}' is not allowed.`));
            continue;
        }
        if (!VOID_ELEMENTS.has(token.name)) {
            const top = stack.pop();
            if (top !== token.name) {
                issues.push(issue('UI_RAWHTML_INVALID', `Mismatched closing tag '${token.name}'.`));
                continue;
            }
        }
        output.push(`</${token.name}>`);
    }
    if (stack.length > 0) {
        issues.push(issue('UI_RAWHTML_INVALID', `Unclosed element '${stack[stack.length - 1]}'.`));
    }
    if (issues.length > 0)
        return errorResult(issues, options.path);
    const allowedTags = [...ALLOWED_RAW_HTML_ELEMENTS];
    const allowedAttributes = [...ALLOWED_RAW_HTML_ATTRIBUTES];
    const descriptor = {
        mode: options.mode ?? 'html',
        html: output.join(''),
        allowedTags,
        allowedAttributes,
    };
    return { ok: true, html: output.join(''), descriptor, diagnostics: [] };
}
export function isRawHtmlAllowlist(value) {
    return isPlainObject(value);
}
export function rawHtmlDiagnostic(code, message, path) {
    const diagnostic = {
        code,
        message,
        severity: diagnosticSeverity(code),
        source: diagnosticSource(code),
    };
    if (path !== undefined)
        diagnostic.path = path;
    return diagnostic;
}
