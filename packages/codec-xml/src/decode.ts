import { CodecError } from './errors.ts';
import type { CodecErrorOptions } from './errors.ts';
import { XmlParser, isXmlWhitespaceOnly } from './parser.ts';
import type { XmlElement } from './parser.ts';

export const UI_XML_ROOTS = [
  'ui-document',
  'ui-logic',
  'ui-router',
  'ui-manifest',
  'ui-profile',
] as const;

export type UiXmlRoot = (typeof UI_XML_ROOTS)[number];

export type UiXmlForm = 'typed' | 'compact';

export interface DecodeUiXmlOptions {
  /** `auto` (default) detects the uniform typed grammar vs the compact element shorthand. */
  form?: 'auto' | UiXmlForm;
}

const ALLOWED_ROOTS: ReadonlySet<string> = new Set<string>(UI_XML_ROOTS);

const JSON_NUMBER_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

function pathJoin(parent: string, key: string): string {
  return parent.length === 0 ? key : `${parent}.${key}`;
}

function pathIndex(parent: string, index: number): string {
  return `${parent}[${String(index)}]`;
}

function codecError(
  code: string,
  message: string,
  at: { line: number; column: number },
  path?: string,
): never {
  const options: CodecErrorOptions = { line: at.line, column: at.column };
  if (path !== undefined) options.path = path;
  throw new CodecError(code, message, options);
}

function ensureNoAttributes(el: XmlElement, path: string): void {
  const first = el.attributes[0];
  if (first !== undefined) {
    codecError(
      'CODEC_XML_ATTRIBUTE_INVALID',
      `Element <${el.name}> does not allow attributes.`,
      first,
      path,
    );
  }
}

function ensureWhitespaceText(el: XmlElement, path: string): void {
  if (!isXmlWhitespaceOnly(el.text)) {
    codecError(
      'CODEC_XML_INVALID',
      `Unexpected character data inside <${el.name}>.`,
      el,
      path,
    );
  }
}

function ensureNoChildren(el: XmlElement, path: string): void {
  const first = el.children[0];
  if (first !== undefined) {
    codecError(
      'CODEC_XML_INVALID',
      `Scalar element <${el.name}> must not contain child elements.`,
      first,
      path,
    );
  }
}

function readFieldName(field: XmlElement, path: string): string {
  const nameAttr = field.attributes.find((attr) => attr.name === 'name');
  if (nameAttr === undefined) {
    codecError(
      'CODEC_XML_ATTRIBUTE_INVALID',
      "Missing required 'name' attribute on <field>.",
      field,
      path,
    );
  }
  const extra = field.attributes.find((attr) => attr.name !== 'name');
  if (extra !== undefined) {
    codecError(
      'CODEC_XML_ATTRIBUTE_INVALID',
      `Unknown attribute '${extra.name}' on <field>.`,
      extra,
      path,
    );
  }
  return nameAttr.value;
}

function decodeTypedFields(parent: XmlElement, path: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const child of parent.children) {
    if (child.name !== 'field') {
      codecError(
        'CODEC_XML_UNKNOWN_ELEMENT',
        `Expected <field> in <${parent.name}>, got <${child.name}>.`,
        child,
        path,
      );
    }
    const key = readFieldName(child, path);
    const childPath = pathJoin(path, key);
    if (Object.hasOwn(out, key)) {
      codecError('CODEC_XML_DUPLICATE_FIELD', `Duplicate field name '${key}'.`, child, childPath);
    }
    if (child.children.length !== 1) {
      codecError(
        'CODEC_XML_INVALID',
        `Field '${key}' must contain exactly one value element.`,
        child,
        childPath,
      );
    }
    ensureWhitespaceText(child, childPath);
    const valueEl = child.children[0];
    if (valueEl === undefined) {
      codecError(
        'CODEC_XML_INVALID',
        `Field '${key}' must contain exactly one value element.`,
        child,
        childPath,
      );
    }
    const value = decodeTypedValue(valueEl, childPath);
    Object.defineProperty(out, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function decodeTypedValue(el: XmlElement, path: string): unknown {
  switch (el.name) {
    case 'object': {
      ensureNoAttributes(el, path);
      ensureWhitespaceText(el, path);
      return decodeTypedFields(el, path);
    }
    case 'array': {
      ensureNoAttributes(el, path);
      ensureWhitespaceText(el, path);
      return el.children.map((child, index) => decodeTypedValue(child, pathIndex(path, index)));
    }
    case 'string': {
      ensureNoAttributes(el, path);
      ensureNoChildren(el, path);
      return el.text;
    }
    case 'number': {
      ensureNoAttributes(el, path);
      ensureNoChildren(el, path);
      const raw = el.text;
      if (!JSON_NUMBER_RE.test(raw)) {
        codecError(
          'CODEC_XML_NUMBER_INVALID',
          `<number> must match the JSON number grammar, got '${raw}'.`,
          el,
          path,
        );
      }
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        codecError('CODEC_XML_NUMBER_INVALID', `Number '${raw}' is not finite.`, el, path);
      }
      return value;
    }
    case 'boolean': {
      ensureNoAttributes(el, path);
      ensureNoChildren(el, path);
      if (el.text === 'true') return true;
      if (el.text === 'false') return false;
      codecError(
        'CODEC_XML_INVALID',
        `<boolean> must be 'true' or 'false', got '${el.text}'.`,
        el,
        path,
      );
    }
    case 'null': {
      ensureNoAttributes(el, path);
      ensureNoChildren(el, path);
      if (!isXmlWhitespaceOnly(el.text)) {
        codecError('CODEC_XML_INVALID', '<null> must be empty.', el, path);
      }
      return null;
    }
    case 'expr':
    case 'bind':
    case 'token': {
      ensureNoAttributes(el, path);
      ensureNoChildren(el, path);
      const key = el.name === 'expr' ? '$expr' : el.name === 'bind' ? '$bind' : '$token';
      const wrapper: Record<string, string> = {};
      Object.defineProperty(wrapper, key, {
        value: el.text,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      return wrapper;
    }
    case 'literal': {
      ensureNoAttributes(el, path);
      ensureWhitespaceText(el, path);
      if (el.children.length !== 1) {
        codecError(
          'CODEC_XML_INVALID',
          '<literal> must contain exactly one value element.',
          el,
          path,
        );
      }
      const inner = el.children[0];
      if (inner === undefined) {
        codecError(
          'CODEC_XML_INVALID',
          '<literal> must contain exactly one value element.',
          el,
          path,
        );
      }
      const wrapper: Record<string, unknown> = {};
      Object.defineProperty(wrapper, '$literal', {
        value: decodeTypedValue(inner, path),
        enumerable: true,
        writable: true,
        configurable: true,
      });
      return wrapper;
    }
    default:
      codecError('CODEC_XML_UNKNOWN_ELEMENT', `Unknown value element <${el.name}>.`, el, path);
  }
}

function decodeTypedRoot(root: XmlElement): unknown {
  const firstAttr = root.attributes[0];
  if (firstAttr !== undefined) {
    codecError(
      'CODEC_XML_ATTRIBUTE_INVALID',
      `Root element <${root.name}> does not allow attributes.`,
      firstAttr,
      '',
    );
  }
  ensureWhitespaceText(root, '');
  return decodeTypedFields(root, '');
}

function decodeCompactMembers(el: XmlElement, path: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const attr of el.attributes) {
    const childPath = pathJoin(path, attr.name);
    if (Object.hasOwn(out, attr.name)) {
      codecError('CODEC_XML_DUPLICATE_FIELD', `Duplicate field name '${attr.name}'.`, attr, childPath);
    }
    Object.defineProperty(out, attr.name, {
      value: attr.value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  for (const child of el.children) {
    const childPath = pathJoin(path, child.name);
    if (Object.hasOwn(out, child.name)) {
      codecError('CODEC_XML_DUPLICATE_FIELD', `Duplicate field name '${child.name}'.`, child, childPath);
    }
    const value = decodeCompactValue(child, childPath);
    Object.defineProperty(out, child.name, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function decodeCompactValue(el: XmlElement, path: string): unknown {
  const hasMembers = el.attributes.length > 0 || el.children.length > 0;
  if (!hasMembers) {
    return el.text;
  }
  if (!isXmlWhitespaceOnly(el.text)) {
    codecError(
      'CODEC_XML_INVALID',
      `Element <${el.name}> mixes text with attributes or child elements.`,
      el,
      path,
    );
  }
  return decodeCompactMembers(el, path);
}

function decodeCompactRoot(root: XmlElement): unknown {
  if (!isXmlWhitespaceOnly(root.text)) {
    codecError(
      'CODEC_XML_INVALID',
      `Root element <${root.name}> must contain fields, not text.`,
      root,
      '',
    );
  }
  if (root.attributes.length === 0 && root.children.length === 0) return {};
  return decodeCompactMembers(root, '');
}

function treeHasAttributes(el: XmlElement): boolean {
  if (el.attributes.length > 0) return true;
  return el.children.some((child) => treeHasAttributes(child));
}

function isTypedRoot(root: XmlElement): boolean {
  if (root.children.length === 0) return false;
  if (root.children.some((child) => child.name === 'field')) return true;
  if (root.attributes.length > 0) return false;
  if (treeHasAttributes(root)) return false;
  // Default to the normative typed grammar so unknown root-level value elements fail loudly
  // (`CODEC_XML_UNKNOWN_ELEMENT`) instead of being silently accepted as compact keys.
  return true;
}

export function decodeUiXml(text: string, options: DecodeUiXmlOptions = {}): unknown {
  if (typeof text !== 'string') {
    throw new CodecError('CODEC_XML_INVALID', 'XML input must be a string.');
  }
  const parser = new XmlParser(text);
  const root = parser.parseDocument();
  if (!ALLOWED_ROOTS.has(root.name)) {
    codecError(
      'CODEC_XML_UNKNOWN_ROOT',
      `Unknown root element <${root.name}>; expected one of ${[...UI_XML_ROOTS].join(', ')}.`,
      root,
    );
  }
  const form = options.form ?? 'auto';
  if (form === 'typed') return decodeTypedRoot(root);
  if (form === 'compact') return decodeCompactRoot(root);
  return isTypedRoot(root) ? decodeTypedRoot(root) : decodeCompactRoot(root);
}
