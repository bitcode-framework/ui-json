import { STYLE_PROPERTIES } from '../../../src/style/catalog.ts';
import type { RenderNode, RenderPlanResult } from '../../../src/compiler/types.ts';

/**
 * Minimal preview/DOM renderer for a `RenderPlan`.
 *
 * This is intentionally a preview renderer only: it maps plan nodes to plain HTML
 * elements with stable `data-*` annotations so the playground and generated wrappers
 * can display a plan. Production framework bindings (React/Vue/Svelte/vanilla) are
 * out of scope for this package.
 */

export interface PreviewTextNode {
  kind: 'text';
  text: string;
}

export interface PreviewElementNode {
  kind: 'element';
  tag: string;
  attrs: Record<string, string>;
  style: Record<string, string>;
  events: string[];
  children: PreviewNode[];
}

export interface PreviewFragmentNode {
  kind: 'fragment';
  children: PreviewNode[];
}

export type PreviewNode = PreviewTextNode | PreviewElementNode | PreviewFragmentNode;

export interface PreviewRenderOptions {
  eventHandlers?: Record<string, (payload: unknown, event: Event) => void>;
}

const TAG_MAP: Readonly<Record<string, string>> = {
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

const VOID_TAGS: ReadonlySet<string> = new Set(['input', 'img', 'hr', 'br']);

const INPUT_TYPE: Readonly<Record<string, string>> = {
  'ui/input-text': 'text',
  'ui/input-number': 'number',
  'ui/input-password': 'password',
  'ui/input-email': 'email',
  'ui/input-date': 'date',
  'ui/checkbox': 'checkbox',
  'ui/radio': 'radio',
};

const DIRECT_ATTRS: Readonly<Record<string, string>> = {
  name: 'name',
  value: 'value',
  placeholder: 'placeholder',
  src: 'src',
  alt: 'alt',
  href: 'href',
};

const UNITLESS_STYLE_PROPS: ReadonlySet<string> = new Set(['opacity', 'lineHeight']);
const FONT_WEIGHT_CSS: Readonly<Record<string, string>> = {
  normal: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
};

function kebabCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function styleValueToCss(prop: string, value: unknown): string | null {
  const spec = STYLE_PROPERTIES[prop];
  if (spec === undefined) return null;
  if (isRecord(value) && typeof value.$token === 'string' && Object.keys(value).length === 1) {
    return `var(--ui-${value.$token.split('.').map((segment) => kebabCase(segment)).join('-')})`;
  }
  if (spec.kind === 'enum') {
    if (typeof value !== 'string') return null;
    if (prop === 'fontWeight') return FONT_WEIGHT_CSS[value] ?? null;
    return spec.values?.includes(value) === true ? value : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return UNITLESS_STYLE_PROPS.has(prop) ? String(value) : `${value}px`;
  }
  if (typeof value === 'string' && /^(?:\d+(?:\.\d+)?)%$/.test(value)) return value;
  return null;
}

function styleLayersToCss(style: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (style === undefined) return out;
  const base = isRecord(style.base) ? style.base : {};
  for (const prop of Object.keys(base).sort()) {
    const css = styleValueToCss(prop, base[prop]);
    if (css !== null) out[prop] = css;
  }
  return out;
}

function textContentFor(node: Record<string, unknown>): string | null {
  const props = isRecord(node.props) ? node.props : {};
  if (
    typeof props.text === 'string' ||
    typeof props.text === 'number' ||
    typeof props.text === 'boolean'
  ) {
    return String(props.text);
  }
  if (typeof props.textKey === 'string') return props.textKey;
  if (typeof props.label === 'string') return props.label;
  if (typeof props.labelKey === 'string') return props.labelKey;
  if (typeof props.title === 'string') return props.title;
  if (typeof props.titleKey === 'string') return props.titleKey;
  if (node.type === 'ui/button' && typeof props.value === 'string') return props.value;
  return null;
}

function renderElement(node: Record<string, unknown>): PreviewElementNode {
  const type = typeof node.type === 'string' ? node.type : '';
  const tag = type === 'ui/heading' ? headingTag(node) : (TAG_MAP[type] ?? 'div');
  const attrs: Record<string, string> = {};
  attrs['data-bc'] = type;
  if (typeof node.key === 'string' && node.key !== '') attrs['data-ui-key'] = node.key;
  if (typeof node.key === 'string' && node.key.includes('#')) attrs['data-bc-key'] = node.key;
  if (typeof node.id === 'string') attrs.id = node.id;

  const props = isRecord(node.props) ? node.props : {};
  const inputType = INPUT_TYPE[type];
  if (inputType !== undefined) attrs.type = inputType;

  for (const [prop, attr] of Object.entries(DIRECT_ATTRS)) {
    const value = props[prop];
    if (typeof value === 'string' || typeof value === 'number') attrs[attr] = String(value);
    else if (typeof value === 'boolean' && prop === 'value') attrs[attr] = String(value);
  }
  if (type === 'ui/heading') {
    const level = headingLevel(node);
    attrs['data-heading-level'] = String(level);
  }
  for (const prop of Object.keys(props).sort()) {
    if (prop in DIRECT_ATTRS || prop === 'type') continue;
    const value = props[prop];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      attrs[`data-prop-${kebabCase(prop)}`] = String(value);
    }
  }

  const flags = isRecord(node.flags) ? node.flags : {};
  if (flags.required === true) attrs['data-required'] = 'true';
  if (flags.readOnly === true) attrs['data-readonly'] = 'true';
  if (flags.disabled === true) attrs.disabled = '';

  const bindings = isRecord(node.bindings) ? node.bindings : {};
  for (const prop of Object.keys(bindings).sort()) {
    const binding = bindings[prop];
    if (!isRecord(binding) || typeof binding.path !== 'string') continue;
    const prefix = binding.kind === 'forward' ? 'data-forward' : 'data-bind';
    attrs[`${prefix}-${kebabCase(prop)}`] = binding.path;
  }

  const events = isRecord(node.events) ? Object.keys(node.events).sort() : [];
  if (events.length > 0) attrs['data-events'] = events.join(',');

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
  let rawHtmlText: string | null = null;
  if (rawHtml !== undefined) {
    const mode = typeof rawHtml.mode === 'string' ? rawHtml.mode : 'html';
    attrs['data-bc-raw-html'] = mode;
    const content = rawHtml.html ?? rawHtml.asset ?? rawHtml.src;
    if (typeof content === 'string') rawHtmlText = content;
  }

  const children: PreviewNode[] = [];
  const planChildren = Array.isArray(node.children) ? node.children : [];
  for (const child of planChildren) {
    children.push(renderNode(child));
  }
  if (children.length === 0) {
    const text = textContentFor(node) ?? rawHtmlText;
    if (text !== null) children.push({ kind: 'text', text });
  }

  return { kind: 'element', tag, attrs, style, events, children };
}

function headingLevel(node: Record<string, unknown>): number {
  if (isRecord(node.a11y) && typeof node.a11y.headingLevel === 'number') {
    return Math.min(6, Math.max(1, Math.trunc(node.a11y.headingLevel)));
  }
  const props = isRecord(node.props) ? node.props : {};
  if (typeof props.headingLevel === 'number') {
    return Math.min(6, Math.max(1, Math.trunc(props.headingLevel)));
  }
  return 2;
}

function headingTag(node: Record<string, unknown>): string {
  return `h${headingLevel(node)}`;
}

function renderNode(value: unknown): PreviewNode {
  if (!isRecord(value)) return { kind: 'text', text: '' };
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
    const children: PreviewNode[] = [];
    for (const item of items) {
      if (isRecord(item) && isRecord(item.node)) children.push(renderNode(item.node));
      else children.push(renderNode(item));
    }
    if (children.length === 0 && Array.isArray(value.empty)) {
      for (const child of value.empty) children.push(renderNode(child));
    }
    return { kind: 'fragment', children };
  }
  return renderElement(value);
}

/** Renders a RenderPlan or RenderNode into a deterministic preview tree (no DOM required). */
export function renderPlanToPreview(
  plan: RenderPlanResult | RenderNode,
  _options: PreviewRenderOptions = {},
): PreviewNode {
  if (isRecord(plan) && plan.kind === undefined && isRecord(plan.root)) {
    return renderNode(plan.root);
  }
  return renderNode(plan);
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Serializes a preview tree to deterministic escaped HTML. */
export function previewToHtml(node: PreviewNode): string {
  if (node.kind === 'text') return escapeHtmlText(node.text);
  if (node.kind === 'fragment') return node.children.map((child) => previewToHtml(child)).join('');
  const attrs = Object.keys(node.attrs)
    .sort()
    .map((key) => ` ${key}="${escapeHtmlAttribute(node.attrs[key] ?? '')}"`)
    .join('');
  if (VOID_TAGS.has(node.tag)) return `<${node.tag}${attrs}>`;
  return `<${node.tag}${attrs}>${node.children.map((child) => previewToHtml(child)).join('')}</${node.tag}>`;
}

/** Creates a DOM node from a preview tree, optionally wiring preview event handlers. */
export function previewToDom(
  node: PreviewNode,
  doc: Document,
  eventHandlers?: Record<string, (payload: unknown, event: Event) => void>,
): Node {
  if (node.kind === 'text') return doc.createTextNode(node.text);
  if (node.kind === 'fragment') {
    const fragment = doc.createDocumentFragment();
    for (const child of node.children) fragment.appendChild(previewToDom(child, doc, eventHandlers));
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
export function mountPreview(
  target: Element,
  plan: RenderPlanResult | RenderNode,
  options: PreviewRenderOptions = {},
): Node {
  const doc = target.ownerDocument;
  const preview = renderPlanToPreview(plan, options);
  const dom = previewToDom(preview, doc, options.eventHandlers);
  target.replaceChildren(dom);
  return dom;
}
