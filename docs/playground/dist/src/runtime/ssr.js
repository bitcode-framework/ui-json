import { renderPlan } from '../compiler/render-plan.js';
import { PERCENT_VALUE_RE, STYLE_PROPERTIES } from '../style/catalog.js';
import { isPlainObject, makeDiagnostic } from '../validation/common.js';
import { buildHydrationSnapshot, serializeHydrationSnapshot, compareHydrationSnapshots, validateHydrationSnapshot } from '../profile/hydration.js';
import { cloneJsonValue } from './json.js';
import { RuntimeError } from './errors.js';
import { authorizePathAccess } from '../expressions/permission.js';
import { DataSourceRuntime } from './data-sources.js';
const HTML_ESCAPES = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};
export function escapeHtmlText(value) {
    return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}
export function escapeHtmlAttribute(value) {
    return value
        .replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}
/** JSON island escaping: `<` -> `\u003c`, U+2028/U+2029 escaped (spec §3.1 head + §3.2 snapshot). */
export function escapeJsonIsland(json) {
    return json
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}
/**
 * Render-plan element types -> HTML mapping for the reference SSR renderer.
 * This is the reference renderer's skeleton mapping (profiles §3.1); platform renderers
 * use their own mappings behind the same plan.
 */
const TAG_MAP = {
    'ui/text': { tag: 'div' },
    'ui/heading': { tag: 'h2' },
    'ui/button': { tag: 'button' },
    'ui/card': { tag: 'div' },
    'ui/input-text': { tag: 'input', void: true },
    'ui/input-number': { tag: 'input', void: true },
    'ui/input-password': { tag: 'input', void: true },
    'ui/input-email': { tag: 'input', void: true },
    'ui/input-date': { tag: 'input', void: true },
    'ui/textarea': { tag: 'textarea' },
    'ui/select': { tag: 'select' },
    'ui/checkbox': { tag: 'input', void: true },
    'ui/radio': { tag: 'input', void: true },
    'ui/list': { tag: 'div' },
    'ui/grid': { tag: 'div' },
    'ui/stack': { tag: 'div' },
    'ui/form': { tag: 'form' },
    'ui/dialog': { tag: 'div' },
    'ui/image': { tag: 'img', void: true },
    'ui/link': { tag: 'a' },
    'ui/label': { tag: 'label' },
    'ui/divider': { tag: 'hr', void: true },
    'ui/spacer': { tag: 'div' },
    'ui/badge': { tag: 'span' },
    'ui/table': { tag: 'table' },
    'ui/tabs': { tag: 'div' },
    'ui/accordion': { tag: 'div' },
    'ui/raw-html': { tag: 'div' },
};
function kebabCase(name) {
    return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}
const BREAKPOINT_MIN_WIDTH = {
    sm: 640,
    md: 768,
    lg: 1024,
    xl: 1280,
};
const BREAKPOINT_ORDER = ['sm', 'md', 'lg', 'xl'];
/** style-v1 §5 closed state set -> web/web-ssr selector suffixes. */
const STATE_SELECTORS = {
    hover: [':hover'],
    focus: [':focus'],
    focusVisible: [':focus-visible'],
    active: [':active'],
    disabled: ['[disabled]', ':disabled', '[aria-disabled="true"]'],
    selected: ['[aria-selected="true"]', '[data-state="selected"]'],
    invalid: ['[aria-invalid="true"]', ':invalid'],
};
const STATE_ORDER = ['hover', 'focus', 'focusVisible', 'active', 'disabled', 'selected', 'invalid'];
/** style-v1 §7.2 normative keyframes (`ui-<name>`). */
const ANIMATION_KEYFRAMES = {
    fadeIn: 'from{opacity:0}to{opacity:1}',
    fadeOut: 'from{opacity:1}to{opacity:0}',
    slideInUp: 'from{transform:translateY(100%);opacity:0}to{transform:translateY(0);opacity:1}',
    slideInDown: 'from{transform:translateY(-100%);opacity:0}to{transform:translateY(0);opacity:1}',
    slideInLeft: 'from{transform:translateX(-100%);opacity:0}to{transform:translateX(0);opacity:1}',
    slideInRight: 'from{transform:translateX(100%);opacity:0}to{transform:translateX(0);opacity:1}',
    scaleIn: 'from{transform:scale(0.95);opacity:0}to{transform:scale(1);opacity:1}',
    pulse: '0%{opacity:1}50%{opacity:0.5}100%{opacity:1}',
    spin: 'from{transform:rotate(0deg)}to{transform:rotate(360deg)}',
};
/** style-v1 §2: props whose logical number stays a bare CSS number (0.5, 1.5). */
const UNITLESS_STYLE_PROPERTIES = new Set(['opacity', 'lineHeight']);
/** style-v1 §2.4: fontWeight enum -> CSS numeric weight. */
const FONT_WEIGHT_CSS = {
    normal: '400',
    medium: '500',
    semibold: '600',
    bold: '700',
};
function cssTokenRef(token) {
    return `var(--ui-${token.split('.').map((segment) => kebabCase(segment)).join('-')})`;
}
/**
 * style-v1 §2 value mapping for web/web-ssr: lengths map 1 logical unit -> 1px, sizing accepts
 * bounded percentages, `opacity`/`lineHeight` stay unitless, `fontWeight` maps to 400..700,
 * tokens map to `var(--ui-...)`. Values outside the catalog mapping are skipped.
 */
function cssValueForProperty(prop, value) {
    const spec = STYLE_PROPERTIES[prop];
    if (spec === undefined)
        return null;
    if (isPlainObject(value) && typeof value.$token === 'string' && Object.keys(value).length === 1) {
        return cssTokenRef(value.$token);
    }
    if (spec.kind === 'sizing') {
        if (typeof value === 'number' && Number.isFinite(value))
            return `${value}px`;
        if (typeof value === 'string' && PERCENT_VALUE_RE.test(value))
            return value;
        return null;
    }
    if (spec.kind === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value))
            return null;
        return UNITLESS_STYLE_PROPERTIES.has(prop) ? String(value) : `${value}px`;
    }
    if (spec.kind === 'enum') {
        if (typeof value !== 'string')
            return null;
        if (prop === 'fontWeight')
            return FONT_WEIGHT_CSS[value] ?? null;
        return spec.values?.includes(value) === true ? value : null;
    }
    return null;
}
/** Serializes one closed-catalog style layer (property -> scalar/token) to CSS declarations. */
function layerToCss(layer) {
    const declarations = [];
    const entries = Object.entries(layer);
    // style-v1 §2.3: sizing properties always mean border-box.
    if (entries.some(([key]) => STYLE_PROPERTIES[key]?.kind === 'sizing')) {
        declarations.push('box-sizing:border-box');
    }
    for (const [key, value] of entries) {
        const css = cssValueForProperty(key, value);
        if (css === null)
            continue;
        declarations.push(`${kebabCase(key)}:${css}`);
    }
    return declarations.join(';');
}
function containerDeclarations(container) {
    if (!isPlainObject(container))
        return [];
    const out = [];
    const type = typeof container.type === 'string' && container.type !== '' ? container.type : 'inline-size';
    out.push(`container-type:${type}`);
    if (typeof container.name === 'string' && container.name !== '')
        out.push(`container-name:${container.name}`);
    return out;
}
function cssAttrValue(value) {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/</g, '\\3c ');
}
function cssKeySelector(key) {
    return `[data-ui-key="${cssAttrValue(key)}"]`;
}
/** style-v1 §8 layer order: base < state < containerBreakpoints < breakpoint. */
const CSS_LAYER_ORDER = ['ui-base', 'ui-state', 'ui-container', 'ui-breakpoint'];
/**
 * Deterministic SSR stylesheet for style layers (spec/style-v1.md §5-§8, profiles-v1.md §3.1):
 * `@keyframes ui-<name>` first, then layered rules in §8 order (`@layer ui-base, ui-state,
 * ui-container, ui-breakpoint;`): base (`[data-ui-key]` declarations + container declarations),
 * states (`[data-ui-key]` pseudo/attribute selectors), `@container` rules targeting the nearest
 * ANCESTOR container (anonymous when unnamed; no rule when none), breakpoint `@media` rules
 * (ascending sm->md->lg->xl), then transitions/animations wrapped in
 * `@media (prefers-reduced-motion: no-preference)` unless `reducedMotion: "ignore"`.
 * No base declarations are emitted inline on the element.
 */
function collectSsrCss(root) {
    const layered = {
        base: [],
        state: [],
        container: [],
        breakpoint: [],
    };
    const motion = [];
    const keyframes = [];
    const seenKeyframes = new Set();
    const addKeyframes = (name) => {
        if (seenKeyframes.has(name))
            return;
        const frames = ANIMATION_KEYFRAMES[name];
        if (frames === undefined)
            return;
        seenKeyframes.add(name);
        keyframes.push(`@keyframes ui-${name}{${frames}}`);
    };
    const reducedMotionWrap = (rule, setting) => setting === 'ignore' ? rule : `@media (prefers-reduced-motion: no-preference){${rule}}`;
    const walk = (node, ancestor) => {
        if (Array.isArray(node)) {
            for (const item of node)
                walk(item, ancestor);
            return;
        }
        if (!isPlainObject(node))
            return;
        const record = node;
        let childAncestor = ancestor;
        if (record.kind === 'element' && isPlainObject(record.style)) {
            const style = record.style;
            if (isPlainObject(style.container)) {
                const container = style.container;
                childAncestor = {
                    name: typeof container.name === 'string' && container.name !== '' ? container.name : null,
                };
            }
            if (typeof record.key === 'string' && record.key !== '') {
                const selector = cssKeySelector(record.key);
                const baseLayer = isPlainObject(style.base) ? style.base : {};
                const baseParts = [];
                const baseCss = layerToCss(baseLayer);
                if (baseCss !== '')
                    baseParts.push(baseCss);
                const containerCss = containerDeclarations(style.container);
                if (containerCss.length > 0)
                    baseParts.push(containerCss.join(';'));
                if (baseParts.length > 0)
                    layered.base.push(`${selector}{${baseParts.join(';')}}`);
                if (isPlainObject(style.states)) {
                    const states = style.states;
                    for (const state of STATE_ORDER) {
                        if (!Object.hasOwn(states, state))
                            continue;
                        const layer = states[state];
                        if (!isPlainObject(layer))
                            continue;
                        const decls = layerToCss(layer);
                        if (decls === '')
                            continue;
                        const suffixes = STATE_SELECTORS[state] ?? [];
                        if (suffixes.length === 0)
                            continue;
                        layered.state.push(`${suffixes.map((suffix) => `${selector}${suffix}`).join(',')}{${decls}}`);
                    }
                }
                // §6.1: containerBreakpoints measures the nearest ANCESTOR container (never itself).
                if (ancestor !== null && isPlainObject(style.containerBreakpoints)) {
                    const layers = style.containerBreakpoints;
                    const name = ancestor.name !== null ? `${ancestor.name} ` : '';
                    for (const bp of BREAKPOINT_ORDER) {
                        if (!Object.hasOwn(layers, bp))
                            continue;
                        const layer = layers[bp];
                        if (!isPlainObject(layer))
                            continue;
                        const decls = layerToCss(layer);
                        if (decls === '')
                            continue;
                        layered.container.push(`@container ${name}(min-width: ${BREAKPOINT_MIN_WIDTH[bp]}px){${selector}{${decls}}}`);
                    }
                }
                if (isPlainObject(style.breakpoints)) {
                    const layers = style.breakpoints;
                    for (const bp of BREAKPOINT_ORDER) {
                        if (!Object.hasOwn(layers, bp))
                            continue;
                        const layer = layers[bp];
                        if (!isPlainObject(layer))
                            continue;
                        const decls = layerToCss(layer);
                        if (decls === '')
                            continue;
                        layered.breakpoint.push(`@media (min-width: ${BREAKPOINT_MIN_WIDTH[bp]}px){${selector}{${decls}}}`);
                    }
                }
                if (isPlainObject(style.transition)) {
                    const transition = style.transition;
                    const rawProps = Array.isArray(transition.properties) ? transition.properties : [];
                    const properties = rawProps
                        .filter((prop) => typeof prop === 'string')
                        .map((prop) => (prop === 'all' ? 'all' : kebabCase(prop)))
                        .join(',');
                    if (properties !== '') {
                        const duration = typeof transition.duration === 'number' ? transition.duration : 0;
                        const easing = typeof transition.easing === 'string' ? transition.easing : 'ease';
                        const delay = typeof transition.delay === 'number' ? transition.delay : 0;
                        const decls = `transition-property:${properties};transition-duration:${duration}ms;transition-timing-function:${easing};transition-delay:${delay}ms`;
                        motion.push(reducedMotionWrap(`${selector}{${decls}}`, transition.reducedMotion));
                    }
                }
                if (isPlainObject(style.animation)) {
                    const animation = style.animation;
                    const name = typeof animation.name === 'string' ? animation.name : '';
                    if (name !== '' && Object.hasOwn(ANIMATION_KEYFRAMES, name)) {
                        addKeyframes(name);
                        const duration = typeof animation.duration === 'number' ? animation.duration : 0;
                        const easing = typeof animation.easing === 'string' ? animation.easing : 'ease';
                        const delay = typeof animation.delay === 'number' ? animation.delay : 0;
                        const iterations = typeof animation.iterations === 'number' || animation.iterations === 'infinite'
                            ? String(animation.iterations)
                            : '1';
                        const direction = typeof animation.direction === 'string' ? animation.direction : 'normal';
                        const decls = `animation:ui-${name} ${duration}ms ${easing} ${delay}ms ${iterations} ${direction}`;
                        motion.push(reducedMotionWrap(`${selector}{${decls}}`, animation.reducedMotion));
                    }
                }
            }
        }
        for (const field of ['children', 'items', 'fallback', 'empty']) {
            const child = record[field];
            if (Array.isArray(child)) {
                for (const item of child)
                    walk(item, childAncestor);
            }
        }
        if (record.node !== undefined)
            walk(record.node, childAncestor);
    };
    walk(root, null);
    const hasLayered = layered.base.length > 0 ||
        layered.state.length > 0 ||
        layered.container.length > 0 ||
        layered.breakpoint.length > 0;
    if (!hasLayered && motion.length === 0 && keyframes.length === 0)
        return '';
    const parts = [...keyframes];
    if (hasLayered) {
        parts.push(`@layer ${CSS_LAYER_ORDER.join(', ')};`);
        if (layered.base.length > 0)
            parts.push(`@layer ui-base{${layered.base.join('')}}`);
        if (layered.state.length > 0)
            parts.push(`@layer ui-state{${layered.state.join('')}}`);
        if (layered.container.length > 0)
            parts.push(`@layer ui-container{${layered.container.join('')}}`);
        if (layered.breakpoint.length > 0)
            parts.push(`@layer ui-breakpoint{${layered.breakpoint.join('')}}`);
    }
    parts.push(...motion);
    return parts.join('').replace(/</g, '\\3c ');
}
function textContentFor(node) {
    const props = isPlainObject(node.props) ? node.props : {};
    if (typeof props.text === 'string' || typeof props.text === 'number' || typeof props.text === 'boolean') {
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
    if (typeof props.value === 'string' && node.type === 'ui/button')
        return props.value;
    return null;
}
function inputValueFor(node, bindings, scope) {
    const props = isPlainObject(node.props) ? node.props : {};
    if (typeof props.value === 'string' || typeof props.value === 'number')
        return String(props.value);
    const binding = bindings?.value;
    if (isPlainObject(binding) && typeof binding.path === 'string') {
        const path = binding.path;
        if (path.startsWith('values.')) {
            const segments = path.slice('values.'.length).split('.');
            let current = scope.values ?? {};
            for (const seg of segments) {
                if (current === null || current === undefined)
                    return null;
                current = current[seg];
            }
            if (typeof current === 'string' || typeof current === 'number')
                return String(current);
            if (current === null || current === undefined)
                return null;
            return String(current);
        }
    }
    return null;
}
function escapeAttrValue(value) {
    if (value === null || value === undefined)
        return '';
    return escapeHtmlAttribute(String(value));
}
function renderAttributes(node, scope) {
    const type = typeof node.type === 'string' ? node.type : '';
    const props = isPlainObject(node.props) ? node.props : {};
    const attrs = [`data-bc="${escapeHtmlAttribute(type)}"`];
    if (typeof node.key === 'string' && node.key !== '') {
        attrs.push(`data-ui-key="${escapeAttrValue(node.key)}"`);
    }
    if (typeof node.id === 'string')
        attrs.push(`id="${escapeAttrValue(node.id)}"`);
    if (typeof node.key === 'string' && node.key.includes('#')) {
        attrs.push(`data-bc-key="${escapeAttrValue(node.key)}"`);
    }
    if (type === 'ui/heading') {
        const a11y = isPlainObject(node.a11y) ? node.a11y : {};
        const level = typeof a11y.headingLevel === 'number' ? a11y.headingLevel : typeof props.headingLevel === 'number' ? props.headingLevel : 2;
        attrs.push(`data-heading-level="${level}"`);
    }
    if (type === 'ui/dialog') {
        const open = props.open;
        attrs.push(`role="dialog"`);
        if (open === true)
            attrs.push(`aria-modal="true"`);
        if (typeof props.labelKey === 'string')
            attrs.push(`aria-label="${escapeAttrValue(props.labelKey)}"`);
        else if (typeof props.titleKey === 'string')
            attrs.push(`aria-label="${escapeAttrValue(props.titleKey)}"`);
    }
    if (type === 'ui/button') {
        attrs.push(`type="button"`);
    }
    if (type.startsWith('ui/input-') || type === 'ui/textarea' || type === 'ui/select') {
        if (typeof props.name === 'string')
            attrs.push(`name="${escapeAttrValue(props.name)}"`);
        const bindings = isPlainObject(node.bindings) ? node.bindings : undefined;
        const value = inputValueFor(node, bindings, scope);
        if (value !== null && type !== 'ui/textarea' && type !== 'ui/select')
            attrs.push(`value="${escapeAttrValue(value)}"`);
        if (typeof props.labelKey === 'string')
            attrs.push(`aria-label="${escapeAttrValue(props.labelKey)}"`);
        else if (typeof props.label === 'string')
            attrs.push(`aria-label="${escapeAttrValue(props.label)}"`);
    }
    if (type === 'ui/image') {
        if (typeof props.src === 'string')
            attrs.push(`src="${escapeAttrValue(props.src)}"`);
        if (typeof props.alt === 'string')
            attrs.push(`alt="${escapeAttrValue(props.alt)}"`);
        else
            attrs.push(`alt=""`);
    }
    if (type === 'ui/link') {
        if (typeof props.href === 'string')
            attrs.push(`href="${escapeAttrValue(props.href)}"`);
        else if (typeof props.to === 'string')
            attrs.push(`href="${escapeAttrValue(props.to.startsWith('/') ? props.to : `/${props.to}`)}"`);
    }
    // No inline style: every style layer (base included) is emitted in the deterministic
    // `[data-ui-key]` stylesheet so §8 precedence holds in the browser cascade.
    return attrs.join(' ');
}
function renderNodeToHtml(node, scope) {
    if (!isPlainObject(node))
        return '';
    const kind = node.kind;
    if (kind === 'error') {
        const diagnostics = Array.isArray(node.diagnostics) ? node.diagnostics : [];
        const first = diagnostics[0];
        const code = typeof first?.code === 'string' ? first.code : 'SSR_RENDER_ERROR';
        const message = typeof first?.message === 'string' ? first.message : 'Render failed.';
        return `<div data-bc="ui/error" role="alert" data-bc-error="${escapeHtmlAttribute(code)}">${escapeHtmlText(message)}</div>`;
    }
    if (kind === 'fragment') {
        const children = Array.isArray(node.children) ? node.children : [];
        return children.map((child) => renderNodeToHtml(child, scope)).join('');
    }
    if (kind === 'slot') {
        const children = Array.isArray(node.children) ? node.children : Array.isArray(node.fallback) ? node.fallback : [];
        return children.map((child) => renderNodeToHtml(child, scope)).join('');
    }
    if (kind === 'repeat') {
        const items = Array.isArray(node.items) ? node.items : [];
        return items.map((item) => {
            if (isPlainObject(item) && 'node' in item)
                return renderNodeToHtml(item.node, scope);
            return renderNodeToHtml(item, scope);
        }).join('');
    }
    if (kind === 'element') {
        const type = typeof node.type === 'string' ? node.type : '';
        const mapping = TAG_MAP[type] ?? { tag: 'div' };
        let tag = mapping.tag;
        if (type === 'ui/heading') {
            const props = isPlainObject(node.props) ? node.props : {};
            const a11y = isPlainObject(node.a11y) ? node.a11y : {};
            const level = typeof a11y.headingLevel === 'number' ? a11y.headingLevel : typeof props.headingLevel === 'number' ? props.headingLevel : 2;
            tag = `h${Math.min(6, Math.max(1, Math.trunc(level)))}`;
        }
        const attrs = renderAttributes(node, scope);
        const children = Array.isArray(node.children) ? node.children : [];
        const text = textContentFor(node);
        if ('void' in mapping && mapping.void === true) {
            return `<${tag} ${attrs}>`;
        }
        let inner = '';
        if (children.length > 0) {
            inner = children.map((child) => renderNodeToHtml(child, scope)).join('');
        }
        else if (text !== null) {
            inner = escapeHtmlText(text);
        }
        else if (type === 'ui/textarea') {
            const props = isPlainObject(node.props) ? node.props : {};
            if (typeof props.value === 'string')
                inner = escapeHtmlText(props.value);
        }
        return `<${tag} ${attrs}>${inner}</${tag}>`;
    }
    return '';
}
function headTitle(head) {
    if (head === null || head === undefined)
        return null;
    const title = head.title;
    if (isPlainObject(title)) {
        if (typeof title.text === 'string')
            return title.text;
        if (typeof title.key === 'string')
            return title.key;
    }
    return null;
}
function headMetaValue(head, name) {
    if (head === null || head === undefined)
        return null;
    const meta = head.meta;
    if (isPlainObject(meta) && typeof meta[name] === 'string')
        return meta[name];
    const direct = head[name];
    return typeof direct === 'string' ? direct : null;
}
function buildHeadHtml(head, locale, dir) {
    const parts = [];
    const title = headTitle(head);
    if (title !== null)
        parts.push(`<title>${escapeHtmlText(title)}</title>`);
    const description = headMetaValue(head, 'description');
    if (description !== null)
        parts.push(`<meta name="description" content="${escapeHtmlAttribute(description)}">`);
    const canonical = headMetaValue(head, 'canonical');
    if (canonical !== null)
        parts.push(`<link rel="canonical" href="${escapeHtmlAttribute(canonical)}">`);
    const robots = headMetaValue(head, 'robots');
    if (robots !== null)
        parts.push(`<meta name="robots" content="${escapeHtmlAttribute(robots)}">`);
    if (isPlainObject(head?.openGraph)) {
        const og = head.openGraph;
        for (const [key, value] of Object.entries(og)) {
            if (typeof value === 'string')
                parts.push(`<meta property="og:${escapeHtmlAttribute(key)}" content="${escapeHtmlAttribute(value)}">`);
        }
    }
    if (isPlainObject(head?.twitter)) {
        const tw = head.twitter;
        for (const [key, value] of Object.entries(tw)) {
            if (typeof value === 'string')
                parts.push(`<meta name="twitter:${escapeHtmlAttribute(key)}" content="${escapeHtmlAttribute(value)}">`);
        }
    }
    const jsonLd = head?.jsonLd;
    if (jsonLd !== undefined && jsonLd !== null) {
        parts.push(`<script type="application/ld+json">${escapeJsonIsland(JSON.stringify(jsonLd))}</script>`);
    }
    void locale;
    void dir;
    return parts.join('');
}
function collectRenderDiagnostics(plan) {
    const diagnostics = [];
    const walk = (node) => {
        if (!isPlainObject(node))
            return;
        if (node.kind === 'error' && Array.isArray(node.diagnostics)) {
            for (const d of node.diagnostics) {
                if (isPlainObject(d))
                    diagnostics.push(d);
            }
        }
        for (const child of Object.values(node)) {
            if (Array.isArray(child))
                child.forEach(walk);
            else if (isPlainObject(child))
                walk(child);
        }
    };
    walk(plan.root);
    if (plan.diagnostics !== undefined)
        diagnostics.push(...plan.diagnostics);
    return diagnostics;
}
function hasErrorPlan(plan) {
    return collectRenderDiagnostics(plan).some((d) => d.severity === 'error');
}
/**
 * SSR data source preload (spec/data-v1.md §1.2, §1.1): loads enabled document sources
 * plus route requirements whose preload policy is `ssr`/`both`, with all lifecycle hooks
 * inert. `client` requirements are skipped (data stays null, status idle). Reuses the
 * DataSourceRuntime lifecycle (generation, abort, stale discard, kind checks, permissions)
 * without running hooks or effects.
 */
export async function preloadSsrDataSources(compiled, options = {}) {
    const scope = options.scope ?? {};
    const initialMeta = isPlainObject(scope.meta) ? cloneJsonValue(scope.meta) : {};
    if (!isPlainObject(initialMeta.data))
        initialMeta.data = {};
    const initialData = isPlainObject(scope.data) ? cloneJsonValue(scope.data) : {};
    const state = {
        values: isPlainObject(scope.values) ? cloneJsonValue(scope.values) : {},
        meta: initialMeta,
        data: initialData,
        services: isPlainObject(scope.services) ? cloneJsonValue(scope.services) : {},
        permissions: isPlainObject(scope.permissions) ? cloneJsonValue(scope.permissions) : {},
        args: isPlainObject(scope.args) ? cloneJsonValue(scope.args) : {},
        initialValues: isPlainObject(scope.values) ? cloneJsonValue(scope.values) : {},
    };
    const routeEntries = new Map();
    for (const entry of compiled.requirements.route.dataSources ?? []) {
        if (isPlainObject(entry) && typeof entry.key === 'string')
            routeEntries.set(entry.key, entry);
    }
    const policyFor = (key) => {
        const explicit = options.preload?.[key];
        if (explicit !== undefined)
            return explicit;
        const routeEntry = routeEntries.get(key);
        const routePreload = routeEntry?.preload;
        if (routePreload === 'client' || routePreload === 'ssr' || routePreload === 'both')
            return routePreload;
        return 'ssr';
    };
    const declarations = [];
    const declaredKeys = new Set();
    for (const requirement of compiled.requirements.dataSources) {
        declaredKeys.add(requirement.key);
        const routeEntry = routeEntries.get(requirement.key);
        const params = routeEntry !== undefined && routeEntry.params !== undefined ? routeEntry.params : requirement.params;
        const when = routeEntry !== undefined && routeEntry.when !== undefined ? routeEntry.when : requirement.when;
        declarations.push({
            key: requirement.key,
            source: requirement.source,
            ...(requirement.kind !== undefined ? { kind: requirement.kind } : {}),
            ...(params !== undefined ? { params } : {}),
            ...(when !== undefined ? { when } : {}),
        });
    }
    for (const [key, routeEntry] of routeEntries) {
        if (declaredKeys.has(key))
            continue;
        if (typeof routeEntry.source !== 'string')
            continue;
        declarations.push({
            key,
            source: routeEntry.source,
            ...(typeof routeEntry.kind === 'string' ? { kind: routeEntry.kind } : {}),
            ...(routeEntry.params !== undefined ? { params: routeEntry.params } : {}),
            ...(routeEntry.when !== undefined ? { when: routeEntry.when } : {}),
        });
    }
    const active = [];
    for (const declaration of declarations) {
        if (policyFor(declaration.key) === 'client') {
            if (!Object.hasOwn(state.data, declaration.key))
                state.data[declaration.key] = null;
            state.meta.data[declaration.key] = { status: 'idle', error: null, requestId: null };
            continue;
        }
        active.push(declaration);
    }
    const permissionSnapshot = state.permissions;
    const canLoadSource = (source, key) => {
        if (options.canLoadSource !== undefined && !options.canLoadSource(source, key))
            return false;
        return authorizePathAccess('data', { kind: 'property', name: key }, permissionSnapshot).allowed;
    };
    const runtime = new DataSourceRuntime({
        host: { dataSources: options.loader },
        state,
        evaluateHost: options.evaluateHost ?? {},
        canLoadSource,
        hooksInert: true,
    });
    runtime.registerAll(active);
    await runtime.sync();
    const diagnostics = [];
    for (const key of runtime.keys()) {
        const meta = runtime.metaFor(key);
        if (meta !== undefined && meta.status === 'error' && isPlainObject(meta.error)) {
            const code = typeof meta.error.code === 'string' ? meta.error.code : 'DATA_SOURCE_FAILED';
            const message = typeof meta.error.message === 'string' ? meta.error.message : code;
            diagnostics.push(makeDiagnostic(code, key, message));
        }
    }
    return {
        preloadedData: cloneJsonValue(state.data),
        preloadedMetaData: cloneJsonValue(state.meta.data),
        diagnostics,
    };
}
/**
 * Reference SSR renderer (§3.1): renders `RenderPlan(web-ssr)` to escaped HTML,
 * emits the head block, and writes the hydration snapshot JSON island.
 * A node failure renders an accessible diagnostic fallback (`SSR_RENDER_ERROR`).
 */
export function renderSsrDocument(compiled, options = {}) {
    const scope = {
        values: options.scope?.values ?? {},
        meta: options.scope?.meta ?? {},
        data: options.scope?.data ?? {},
        services: options.scope?.services ?? {},
        permissions: options.scope?.permissions ?? {},
        args: options.scope?.args ?? {},
    };
    if (options.preloadedData !== undefined) {
        scope.data = { ...(scope.data ?? {}), ...cloneJsonValue(options.preloadedData) };
    }
    const plan = renderPlan(compiled, { profile: 'web-ssr', scope });
    const renderDiagnostics = collectRenderDiagnostics(plan);
    const errored = hasErrorPlan(plan);
    const diagnostics = [...(options.extraDiagnostics ?? []), ...renderDiagnostics];
    if (errored) {
        diagnostics.push(makeDiagnostic('SSR_RENDER_ERROR', 'root', 'SSR render failed; accessible diagnostic fallback emitted.'));
    }
    const locale = options.locale ?? (typeof scope.meta?.locale === 'string' ? scope.meta.locale : 'en');
    const dir = options.dir ?? (scope.meta?.dir === 'rtl' ? 'rtl' : 'ltr');
    const clock = options.clock ?? 0;
    const metaForSnapshot = {
        ...(isPlainObject(scope.meta) ? cloneJsonValue(scope.meta) : {}),
        locale,
        dir,
        errors: isPlainObject(scope.meta?.errors) ? cloneJsonValue(scope.meta.errors) : {},
        touched: isPlainObject(scope.meta?.touched) ? cloneJsonValue(scope.meta.touched) : {},
        dirty: isPlainObject(scope.meta?.dirty) ? cloneJsonValue(scope.meta.dirty) : {},
        pending: isPlainObject(scope.meta?.pending) ? cloneJsonValue(scope.meta.pending) : {},
        data: options.preloadedMetaData !== undefined ? cloneJsonValue(options.preloadedMetaData) : (isPlainObject(scope.meta?.data) ? cloneJsonValue(scope.meta.data) : {}),
    };
    const snapshot = buildHydrationSnapshot({
        values: cloneJsonValue(scope.values ?? {}),
        data: cloneJsonValue(scope.data ?? {}),
        meta: metaForSnapshot,
        permissions: cloneJsonValue(scope.permissions ?? {}),
        locale,
        dir,
        clock,
        ...(options.route !== undefined
            ? {
                route: {
                    name: options.route.name ?? null,
                    path: options.route.path,
                    params: options.route.params ?? {},
                    query: options.route.query ?? {},
                    meta: (options.route.meta ?? {}),
                },
            }
            : {}),
        ...(options.catalogVersion !== undefined ? { catalogVersion: options.catalogVersion } : {}),
        diagnostics,
    });
    const snapshotErrors = validateHydrationSnapshot(snapshot);
    if (snapshotErrors.length > 0) {
        diagnostics.push(...snapshotErrors);
    }
    const serialized = serializeHydrationSnapshot(snapshot, { maxBytes: options.maxSnapshotBytes });
    if (serialized.diagnostics.length > 0)
        diagnostics.push(...serialized.diagnostics);
    const bodyHtml = renderNodeToHtml(plan.root, scope);
    const headHtml = buildHeadHtml(options.head ?? null, locale, dir);
    const styleCss = collectSsrCss(plan.root);
    const styleBlock = styleCss === '' ? '' : `<style data-bc-styles>${styleCss}</style>`;
    const snapshotIsland = `<script type="application/json" data-bc-hydration>${escapeJsonIsland(serialized.text)}</script>`;
    // SSR HTTP status mapping (spec/router-v1.md §10, spec/profiles-v1.md §3.1):
    // redirect (302/303) -> guard timeout (503) -> render/guard error (500) ->
    // forbidden (403) -> notFound (404) -> explicit status -> 200.
    let status = 200;
    let location;
    const redirect = options.redirect ?? options.route?.redirect;
    if (redirect !== undefined) {
        location = redirect.location;
        status = redirect.replace === true ? 303 : 302;
    }
    else if (options.guardTimeout === true || options.route?.guardTimeout === true) {
        status = 503;
    }
    else if (errored || options.error === true || options.route?.error === true) {
        status = 500;
    }
    else if (options.forbidden === true || options.route?.forbidden === true) {
        status = 403;
    }
    else if (options.notFound === true || options.route?.notFound === true) {
        status = 404;
    }
    else {
        const requested = options.status ?? options.route?.status;
        if (requested === 302)
            status = 302;
        else if (requested === 303)
            status = 303;
        else if (requested === 403)
            status = 403;
        else if (requested === 404)
            status = 404;
        else if (requested === 500)
            status = 500;
        else if (requested === 503)
            status = 503;
        else
            status = 200;
    }
    // Redirect responses carry an empty body + Location header (router-v1 §10).
    const html = status === 302 || status === 303
        ? ''
        : `<html lang="${escapeHtmlAttribute(locale)}" dir="${dir}"><head>${headHtml}${styleBlock}</head><body>${bodyHtml}${snapshotIsland}</body></html>`;
    return {
        html,
        plan,
        snapshot,
        snapshotText: serialized.text,
        diagnostics,
        status,
        ...(location !== undefined ? { location } : {}),
    };
}
/**
 * Async SSR entry point that performs the data-source preload pass (injected loader,
 * hooks inert, `ssr`/`both` loaded, `client` skipped) and then renders the full HTML
 * document; use this when the document has client `dataSources` or route requirements.
 */
export async function renderSsrDocumentAsync(compiled, options = {}) {
    const mergedScope = buildSsrScope(options);
    if (options.preload !== undefined && options.preload.loader !== undefined) {
        const preload = await preloadSsrDataSources(compiled, {
            ...options.preload,
            scope: mergedScope,
        });
        const preloadedData = { ...(options.preloadedData ?? {}), ...preload.preloadedData };
        const preloadedMetaData = { ...(options.preloadedMetaData ?? {}), ...preload.preloadedMetaData };
        return renderSsrDocument(compiled, {
            ...options,
            preloadedData,
            preloadedMetaData,
            extraDiagnostics: [...(options.extraDiagnostics ?? []), ...preload.diagnostics],
        });
    }
    return renderSsrDocument(compiled, options);
}
function buildSsrScope(options) {
    return {
        values: options.scope?.values ?? {},
        meta: options.scope?.meta ?? {},
        data: options.scope?.data ?? {},
        services: options.scope?.services ?? {},
        permissions: options.scope?.permissions ?? {},
        args: options.scope?.args ?? {},
    };
}
/**
 * Hydration parity (§3.3): client `RenderPlan(web)` must structurally match
 * `RenderPlan(web-ssr)` for the same scope, except the closed inert differences.
 * Any structural/value/locale divergence is fail-loud `HYDRATION_MISMATCH`.
 */
export function compareHydrationPlans(compiled, ssrPlan, clientPlan) {
    const diagnostics = [];
    const ssr = stripInert(cloneJsonValue(ssrPlan.root));
    const client = stripInert(cloneJsonValue(clientPlan.root));
    if (JSON.stringify(ssr) !== JSON.stringify(client)) {
        diagnostics.push(makeDiagnostic('HYDRATION_MISMATCH', 'root', 'Client plan structurally diverges from the SSR plan.'));
    }
    void compiled;
    return { ok: diagnostics.length === 0, diagnostics };
}
function stripInert(node) {
    if (Array.isArray(node))
        return node.map(stripInert);
    if (isPlainObject(node)) {
        const out = {};
        for (const [key, value] of Object.entries(node)) {
            if (key === 'inert' || key === 'events')
                continue;
            out[key] = stripInert(value);
        }
        return out;
    }
    return node;
}
export function compareHydrationSnapshotParity(server, client) {
    const diagnostics = compareHydrationSnapshots(server, client);
    const mapped = diagnostics.map((d) => d.code === 'HYDRATION_MISMATCH' ? d : { ...d, code: 'HYDRATION_MISMATCH' });
    return { ok: mapped.length === 0, diagnostics: mapped };
}
export { RuntimeError };
