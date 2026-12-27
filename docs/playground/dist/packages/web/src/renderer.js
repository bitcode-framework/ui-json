import { STYLE_PROPERTIES } from '../../../src/style/catalog.js';
const TAG_MAP = {
    'ui/text': 'div',
    'ui/heading': 'h2',
    'ui/button': 'button',
    'ui/card': 'div',
    'ui/input-text': 'input',
    'ui/input-number': 'input',
    'ui/input-password': 'input',
    'ui/input-email': 'input',
    'ui/input-date': 'input',
    'ui/textarea': 'textarea',
    'ui/select': 'select',
    'ui/checkbox': 'input',
    'ui/radio': 'input',
    'ui/list': 'div',
    'ui/grid': 'div',
    'ui/stack': 'div',
    'ui/form': 'form',
    'ui/dialog': 'div',
    'ui/image': 'img',
    'ui/link': 'a',
    'ui/label': 'label',
    'ui/divider': 'hr',
    'ui/spacer': 'div',
    'ui/badge': 'span',
    'ui/table': 'table',
    'ui/tabs': 'div',
    'ui/accordion': 'div',
    'ui/raw-html': 'div',
};
const VOID_TAGS = new Set(['input', 'img', 'hr', 'br']);
const INPUT_TYPE = {
    'ui/input-text': 'text',
    'ui/input-number': 'number',
    'ui/input-password': 'password',
    'ui/input-email': 'email',
    'ui/input-date': 'date',
    'ui/checkbox': 'checkbox',
    'ui/radio': 'radio',
};
const DIRECT_ATTRS = {
    name: 'name',
    value: 'value',
    placeholder: 'placeholder',
    src: 'src',
    alt: 'alt',
    href: 'href',
};
const UNITLESS_STYLE_PROPS = new Set(['opacity', 'lineHeight']);
const FONT_WEIGHT_CSS = {
    normal: '400',
    medium: '500',
    semibold: '600',
    bold: '700',
};
function kebabCase(name) {
    return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function styleValueToCss(prop, value) {
    const spec = STYLE_PROPERTIES[prop];
    if (spec === undefined)
        return null;
    if (isRecord(value) && typeof value.$token === 'string' && Object.keys(value).length === 1) {
        return `var(--ui-${value.$token.split('.').map((segment) => kebabCase(segment)).join('-')})`;
    }
    if (spec.kind === 'enum') {
        if (typeof value !== 'string')
            return null;
        if (prop === 'fontWeight')
            return FONT_WEIGHT_CSS[value] ?? null;
        return spec.values?.includes(value) === true ? value : null;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return UNITLESS_STYLE_PROPS.has(prop) ? String(value) : `${value}px`;
    }
    if (typeof value === 'string' && /^(?:\d+(?:\.\d+)?)%$/.test(value))
        return value;
    return null;
}
function styleLayersToCss(style) {
    const out = {};
    if (style === undefined)
        return out;
    const base = isRecord(style.base) ? style.base : {};
    for (const prop of Object.keys(base).sort()) {
        const css = styleValueToCss(prop, base[prop]);
        if (css !== null)
            out[prop] = css;
    }
    return out;
}
function textContentFor(node) {
    const props = isRecord(node.props) ? node.props : {};
    if (typeof props.text === 'string' ||
        typeof props.text === 'number' ||
        typeof props.text === 'boolean') {
        return String(props.text);
    }
    if (typeof props.textKey === 'string')
        return props.textKey;
    if (typeof props.label === 'string')
        return props.label;
    if (typeof props.labelKey === 'string')
        return props.labelKey;
    if (typeof props.title === 'string')
        return props.title;
    if (typeof props.titleKey === 'string')
        return props.titleKey;
    if (node.type === 'ui/button' && typeof props.value === 'string')
        return props.value;
    return null;
}
function renderElement(node) {
    const type = typeof node.type === 'string' ? node.type : '';
    const tag = type === 'ui/heading' ? headingTag(node) : (TAG_MAP[type] ?? 'div');
    const attrs = {};
    attrs['data-bc'] = type;
    if (typeof node.key === 'string' && node.key !== '')
        attrs['data-ui-key'] = node.key;
    if (typeof node.key === 'string' && node.key.includes('#'))
        attrs['data-bc-key'] = node.key;
    if (typeof node.id === 'string')
        attrs.id = node.id;
    const props = isRecord(node.props) ? node.props : {};
    const inputType = INPUT_TYPE[type];
    if (inputType !== undefined)
        attrs.type = inputType;
    for (const [prop, attr] of Object.entries(DIRECT_ATTRS)) {
        const value = props[prop];
        if (typeof value === 'string' || typeof value === 'number')
            attrs[attr] = String(value);
        else if (typeof value === 'boolean' && prop === 'value')
            attrs[attr] = String(value);
    }
    if (type === 'ui/heading') {
        const level = headingLevel(node);
        attrs['data-heading-level'] = String(level);
    }
    for (const prop of Object.keys(props).sort()) {
        if (prop in DIRECT_ATTRS || prop === 'type')
            continue;
        const value = props[prop];
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            attrs[`data-prop-${kebabCase(prop)}`] = String(value);
        }
    }
    const flags = isRecord(node.flags) ? node.flags : {};
    if (flags.required === true)
        attrs['data-required'] = 'true';
    if (flags.readOnly === true)
        attrs['data-readonly'] = 'true';
    if (flags.disabled === true)
        attrs.disabled = '';
    const bindings = isRecord(node.bindings) ? node.bindings : {};
    for (const prop of Object.keys(bindings).sort()) {
        const binding = bindings[prop];
        if (!isRecord(binding) || typeof binding.path !== 'string')
            continue;
        const prefix = binding.kind === 'forward' ? 'data-forward' : 'data-bind';
        attrs[`${prefix}-${kebabCase(prop)}`] = binding.path;
    }
    const events = isRecord(node.events) ? Object.keys(node.events).sort() : [];
    if (events.length > 0)
        attrs['data-events'] = events.join(',');
    const style = styleLayersToCss(isRecord(node.style) ? node.style : undefined);
    if (Object.keys(style).length > 0) {
        attrs.style = Object.keys(style)
            .sort()
            .map((prop) => `${kebabCase(prop)}:${style[prop]}`)
            .join(';');
    }
    if (isRecord(node.style) && Object.keys(node.style).length > 0) {
        attrs['data-style-keys'] = Object.keys(node.style).sort().join(',');
    }
    const rawHtml = isRecord(node.rawHtml) ? node.rawHtml : undefined;
    let rawHtmlText = null;
    if (rawHtml !== undefined) {
        const mode = typeof rawHtml.mode === 'string' ? rawHtml.mode : 'html';
        attrs['data-bc-raw-html'] = mode;
        const content = rawHtml.html ?? rawHtml.asset ?? rawHtml.src;
        if (typeof content === 'string')
            rawHtmlText = content;
    }
    const children = [];
    const planChildren = Array.isArray(node.children) ? node.children : [];
    for (const child of planChildren) {
        children.push(renderNode(child));
    }
    if (children.length === 0) {
        const text = textContentFor(node) ?? rawHtmlText;
        if (text !== null)
            children.push({ kind: 'text', text });
    }
    return { kind: 'element', tag, attrs, style, events, children };
}
function headingLevel(node) {
    if (isRecord(node.a11y) && typeof node.a11y.headingLevel === 'number') {
        return Math.min(6, Math.max(1, Math.trunc(node.a11y.headingLevel)));
    }
    const props = isRecord(node.props) ? node.props : {};
    if (typeof props.headingLevel === 'number') {
        return Math.min(6, Math.max(1, Math.trunc(props.headingLevel)));
    }
    return 2;
}
function headingTag(node) {
    return `h${headingLevel(node)}`;
}
function renderNode(value) {
    if (!isRecord(value))
        return { kind: 'text', text: '' };
    const kind = value.kind;
    if (kind === 'error') {
        const diagnostics = Array.isArray(value.diagnostics) ? value.diagnostics : [];
        const first = isRecord(diagnostics[0]) ? diagnostics[0] : {};
        const code = typeof first.code === 'string' ? first.code : 'UI_RENDER_ERROR';
        const message = typeof first.message === 'string' ? first.message : 'Render failed.';
        return {
            kind: 'element',
            tag: 'div',
            attrs: { 'data-bc': 'ui/error', role: 'alert', 'data-bc-error': code },
            style: {},
            events: [],
            children: [{ kind: 'text', text: message }],
        };
    }
    if (kind === 'fragment') {
        const children = Array.isArray(value.children) ? value.children.map((child) => renderNode(child)) : [];
        return { kind: 'fragment', children };
    }
    if (kind === 'slot') {
        const name = typeof value.name === 'string' ? value.name : '';
        const source = Array.isArray(value.children)
            ? value.children
            : Array.isArray(value.fallback)
                ? value.fallback
                : [];
        const children = source.map((child) => renderNode(child));
        return {
            kind: 'element',
            tag: 'div',
            attrs: { 'data-bc': 'ui/slot', 'data-ui-slot': name },
            style: {},
            events: [],
            children,
        };
    }
    if (kind === 'repeat') {
        const items = Array.isArray(value.items) ? value.items : [];
        const children = [];
        for (const item of items) {
            if (isRecord(item) && isRecord(item.node))
                children.push(renderNode(item.node));
            else
                children.push(renderNode(item));
        }
        if (children.length === 0 && Array.isArray(value.empty)) {
            for (const child of value.empty)
                children.push(renderNode(child));
        }
        return { kind: 'fragment', children };
    }
    return renderElement(value);
}
/** Renders a RenderPlan or RenderNode into a deterministic preview tree (no DOM required). */
export function renderPlanToPreview(plan, _options = {}) {
    if (isRecord(plan) && plan.kind === undefined && isRecord(plan.root)) {
        return renderNode(plan.root);
    }
    return renderNode(plan);
}
function escapeHtmlText(value) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeHtmlAttribute(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
/** Serializes a preview tree to deterministic escaped HTML. */
export function previewToHtml(node) {
    if (node.kind === 'text')
        return escapeHtmlText(node.text);
    if (node.kind === 'fragment')
        return node.children.map((child) => previewToHtml(child)).join('');
    const attrs = Object.keys(node.attrs)
        .sort()
        .map((key) => ` ${key}="${escapeHtmlAttribute(node.attrs[key] ?? '')}"`)
        .join('');
    if (VOID_TAGS.has(node.tag))
        return `<${node.tag}${attrs}>`;
    return `<${node.tag}${attrs}>${node.children.map((child) => previewToHtml(child)).join('')}</${node.tag}>`;
}
/** Creates a DOM node from a preview tree, optionally wiring preview event handlers. */
export function previewToDom(node, doc, eventHandlers) {
    if (node.kind === 'text')
        return doc.createTextNode(node.text);
    if (node.kind === 'fragment') {
        const fragment = doc.createDocumentFragment();
        for (const child of node.children)
            fragment.appendChild(previewToDom(child, doc, eventHandlers));
        return fragment;
    }
    const element = doc.createElement(node.tag);
    for (const key of Object.keys(node.attrs).sort()) {
        element.setAttribute(key, node.attrs[key] ?? '');
    }
    for (const child of node.children) {
        element.appendChild(previewToDom(child, doc, eventHandlers));
    }
    if (eventHandlers !== undefined) {
        for (const eventName of node.events) {
            const handler = eventHandlers[eventName];
            if (typeof handler === 'function') {
                element.addEventListener(eventName, (event) => {
                    handler(undefined, event);
                });
            }
        }
    }
    return element;
}
/** Mounts a RenderPlan preview into a DOM element, replacing its children. */
export function mountPreview(target, plan, options = {}) {
    const doc = target.ownerDocument;
    const preview = renderPlanToPreview(plan, options);
    const dom = previewToDom(preview, doc, options.eventHandlers);
    target.replaceChildren(dom);
    return dom;
}
