import { isAlias, isMap, isScalar, isSeq, parseAllDocuments } from 'yaml';
import type { Alias, ParsedNode, Scalar, YAMLMap, YAMLSeq } from 'yaml';
import { CodecError } from './errors.ts';
import {
  NON_FINITE_RE,
  classifyCoreScalar,
  computeLineColumn,
} from './scalar.ts';

interface DecodeContext {
  text: string;
  anchors: Map<string, ParsedNode>;
  active: Set<string>;
}

const TAG_PREFIX = 'tag:yaml.org,2002:';
const STANDARD_TAGS = new Set([
  'str',
  'int',
  'float',
  'bool',
  'null',
  'map',
  'seq',
]);

function nodeOffset(node: unknown): number | undefined {
  if (node === null || node === undefined || typeof node !== 'object') return undefined;
  const range = (node as { range?: unknown }).range;
  return Array.isArray(range) && typeof range[0] === 'number' ? range[0] : undefined;
}

function errorAt(
  code: string,
  message: string,
  ctx: DecodeContext,
  offset: number | undefined,
  path: string | undefined,
): never {
  const options: { line?: number; column?: number; path?: string } = {};
  if (offset !== undefined) {
    const { line, column } = computeLineColumn(ctx.text, offset);
    options.line = line;
    options.column = column;
  }
  if (path !== undefined) options.path = path;
  throw new CodecError(code, message, options);
}

function pathJoin(parent: string, key: string): string {
  return parent.length === 0 ? key : `${parent}.${key}`;
}

function pathIndex(parent: string, index: number): string {
  return `${parent}[${String(index)}]`;
}

function tagErrorForScalar(node: Scalar, ctx: DecodeContext, path: string | undefined): never {
  errorAt(
    'CODEC_YAML_UNSUPPORTED_TAG',
    `Unsupported YAML tag '${String(node.tag)}'.`,
    ctx,
    nodeOffset(node),
    path,
  );
}

function explicitStandardScalar(node: Scalar, kind: string, ctx: DecodeContext, path: string | undefined): unknown {
  const source = node.source ?? '';
  const offset = nodeOffset(node);
  if (kind === 'str') {
    if (node.type === 'PLAIN') return source;
    return typeof node.value === 'string' ? node.value : String(node.value ?? '');
  }
  if (kind === 'null') {
    if (source === '' || source === '~' || source === 'null' || source === 'Null' || source === 'NULL') {
      return null;
    }
    errorAt('CODEC_YAML_INVALID', `Invalid !!null scalar '${source}'.`, ctx, offset, path);
  }
  if (kind === 'bool') {
    if (source === 'true' || source === 'True' || source === 'TRUE') return true;
    if (source === 'false' || source === 'False' || source === 'FALSE') return false;
    errorAt('CODEC_YAML_INVALID', `Invalid !!bool scalar '${source}'.`, ctx, offset, path);
  }
  if (kind === 'int') {
    if (/^[-+]?[0-9]+$/.test(source) || /^0o[0-7]+$/.test(source) || /^0x[0-9a-fA-F]+$/.test(source)) {
      const value = Number(source);
      if (Number.isFinite(value)) return value;
    }
    errorAt('CODEC_YAML_INVALID', `Invalid !!int scalar '${source}'.`, ctx, offset, path);
  }
  if (kind === 'float') {
    const isFloat =
      /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/.test(source) && source !== '';
    if (isFloat) {
      const value = Number(source);
      if (Number.isFinite(value)) return value;
    }
    errorAt('CODEC_YAML_INVALID', `Invalid !!float scalar '${source}'.`, ctx, offset, path);
  }
  errorAt('CODEC_YAML_INVALID', `Tag !!${kind} cannot be applied to a scalar.`, ctx, offset, path);
}

function convertScalar(node: Scalar, ctx: DecodeContext, path: string | undefined): unknown {
  const tag = node.tag;
  if (tag === undefined) {
    if (node.type === 'PLAIN' && NON_FINITE_RE.test(node.source ?? '')) {
      return node.source;
    }
    if (typeof node.value === 'number' && !Number.isFinite(node.value)) {
      // Overflowing numeric literals (e.g. 1e999) are not JSON values; keep the source text.
      return node.source ?? '';
    }
    return node.value;
  }
  if (tag === '!expr' || tag === '!logic') {
    const isStringScalar =
      node.type !== 'PLAIN' || classifyCoreScalar(node.source ?? '').kind === 'string';
    if (!isStringScalar) {
      errorAt(
        'CODEC_YAML_TAG_TYPE',
        `Tag ${tag} requires a string scalar (plain, quoted or block string).`,
        ctx,
        nodeOffset(node),
        path,
      );
    }
    const text = typeof node.value === 'string' ? node.value : String(node.value ?? '');
    return { $expr: text };
  }
  if (tag.startsWith(TAG_PREFIX)) {
    const kind = tag.slice(TAG_PREFIX.length);
    if (!STANDARD_TAGS.has(kind)) tagErrorForScalar(node, ctx, path);
    return explicitStandardScalar(node, kind, ctx, path);
  }
  tagErrorForScalar(node, ctx, path);
}

function checkCollectionTag(
  node: YAMLMap | YAMLSeq,
  expected: 'map' | 'seq',
  ctx: DecodeContext,
  path: string | undefined,
): void {
  const tag = node.tag;
  if (tag === undefined) return;
  if (tag === '!expr' || tag === '!logic') {
    errorAt(
      'CODEC_YAML_TAG_TYPE',
      `Tag ${tag} requires a string scalar, not a ${expected === 'map' ? 'mapping' : 'sequence'}.`,
      ctx,
      nodeOffset(node),
      path,
    );
  }
  if (tag === `${TAG_PREFIX}${expected}`) return;
  if (tag.startsWith(TAG_PREFIX) && STANDARD_TAGS.has(tag.slice(TAG_PREFIX.length))) {
    errorAt(
      'CODEC_YAML_INVALID',
      `Tag '${tag}' cannot be applied to a ${expected === 'map' ? 'mapping' : 'sequence'}.`,
      ctx,
      nodeOffset(node),
      path,
    );
  }
  errorAt(
    'CODEC_YAML_UNSUPPORTED_TAG',
    `Unsupported YAML tag '${tag}'.`,
    ctx,
    nodeOffset(node),
    path,
  );
}

function resolveKey(node: unknown, ctx: DecodeContext, path: string | undefined): string {
  if (node === null || node === undefined || !isScalar(node)) {
    errorAt(
      'CODEC_YAML_NON_STRING_KEY',
      'Mapping keys must be string scalars.',
      ctx,
      nodeOffset(node),
      path,
    );
  }
  const tag = node.tag;
  if (tag !== undefined) {
    if (tag === '!expr' || tag === '!logic') {
      errorAt(
        'CODEC_YAML_TAG_TYPE',
        `Tag ${tag} is not allowed on mapping keys.`,
        ctx,
        nodeOffset(node),
        path,
      );
    }
    if (tag === `${TAG_PREFIX}merge`) {
      errorAt(
        'CODEC_YAML_MERGE_KEY_UNSUPPORTED',
        'YAML merge keys (<<) are not supported.',
        ctx,
        nodeOffset(node),
        path,
      );
    }
    if (!tag.startsWith(TAG_PREFIX) || !STANDARD_TAGS.has(tag.slice(TAG_PREFIX.length))) {
      errorAt(
        'CODEC_YAML_UNSUPPORTED_TAG',
        `Unsupported YAML tag '${tag}' on mapping key.`,
        ctx,
        nodeOffset(node),
        path,
      );
    }
  }
  if (
    (tag === undefined || tag === `${TAG_PREFIX}merge`) &&
    node.type === 'PLAIN' &&
    node.source === '<<'
  ) {
    errorAt(
      'CODEC_YAML_MERGE_KEY_UNSUPPORTED',
      'YAML merge keys (<<) are not supported.',
      ctx,
      nodeOffset(node),
      path,
    );
  }
  const resolved = convertScalar(node, ctx, path);
  if (typeof resolved !== 'string') {
    errorAt(
      'CODEC_YAML_NON_STRING_KEY',
      'Mapping keys must resolve to strings (no implicit key stringification).',
      ctx,
      nodeOffset(node),
      path,
    );
  }
  return resolved;
}

function convertAlias(node: Alias, ctx: DecodeContext, path: string): unknown {
  if (ctx.active.has(node.source)) {
    errorAt(
      'CODEC_YAML_CYCLE',
      `Alias '*${node.source}' forms a cycle.`,
      ctx,
      nodeOffset(node),
      path,
    );
  }
  const target = ctx.anchors.get(node.source);
  if (target === undefined) {
    errorAt(
      'CODEC_YAML_INVALID',
      `Alias '*${node.source}' does not match any anchor defined before it.`,
      ctx,
      nodeOffset(node),
      path,
    );
  }
  return convertNode(target, ctx, path);
}

function convertMap(node: YAMLMap, ctx: DecodeContext, path: string): Record<string, unknown> {
  checkCollectionTag(node, 'map', ctx, path);
  const out: Record<string, unknown> = {};
  for (const pair of node.items) {
    const key = resolveKey(pair.key, ctx, path);
    const childPath = pathJoin(path, key);
    if (Object.prototype.hasOwnProperty.call(out, key)) {
      errorAt(
        'CODEC_YAML_DUPLICATE_KEY',
        `Duplicate mapping key '${key}'.`,
        ctx,
        nodeOffset(pair.key),
        childPath,
      );
    }
    const value = convertNode(pair.value as ParsedNode | null, ctx, childPath);
    Object.defineProperty(out, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function convertSeq(node: YAMLSeq, ctx: DecodeContext, path: string): unknown[] {
  checkCollectionTag(node, 'seq', ctx, path);
  return node.items.map((item, index) =>
    convertNode(item as ParsedNode | null, ctx, pathIndex(path, index)),
  );
}

function convertInner(node: ParsedNode, ctx: DecodeContext, path: string): unknown {
  if (isScalar(node)) return convertScalar(node, ctx, path);
  if (isMap(node)) return convertMap(node, ctx, path);
  if (isSeq(node)) return convertSeq(node, ctx, path);
  errorAt('CODEC_YAML_INVALID', 'Unsupported YAML node.', ctx, nodeOffset(node), path);
}

function convertNode(node: ParsedNode | null, ctx: DecodeContext, path: string): unknown {
  if (node === null) return null;
  if (isAlias(node)) return convertAlias(node, ctx, path);
  const anchor = (node as { anchor?: string | null }).anchor;
  if (typeof anchor === 'string' && anchor.length > 0) {
    ctx.anchors.set(anchor, node);
    if (ctx.active.has(anchor)) {
      errorAt('CODEC_YAML_CYCLE', `Anchor '&${anchor}' forms a cycle.`, ctx, nodeOffset(node), path);
    }
    ctx.active.add(anchor);
    try {
      return convertInner(node, ctx, path);
    } finally {
      ctx.active.delete(anchor);
    }
  }
  return convertInner(node, ctx, path);
}

function yamlErrorToCodec(
  error: { code?: string; message: string; linePos?: Array<{ line: number; col: number }> },
): CodecError {
  const first = error.linePos?.[0];
  const options: { line?: number; column?: number } = {};
  if (first !== undefined) {
    options.line = first.line;
    options.column = first.col;
  }
  const message = error.message.split('\n')[0].replace(/ at line \d+, column \d+:$/, '');
  if (error.code === 'ALIAS_PROPS') {
    return new CodecError('CODEC_YAML_TAG_TYPE', message, options);
  }
  return new CodecError('CODEC_YAML_INVALID', message, options);
}

export function decodeYaml(text: string): unknown {
  if (typeof text !== 'string') {
    throw new CodecError('CODEC_YAML_INVALID', 'YAML input must be a string.');
  }
  const ctx: DecodeContext = { text, anchors: new Map(), active: new Set() };
  let docs;
  try {
    docs = parseAllDocuments(text, {
      version: '1.2',
      schema: 'core',
      merge: false,
      uniqueKeys: false,
      strict: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CodecError('CODEC_YAML_INVALID', `Invalid YAML: ${message}`);
  }
  if (docs.length > 1) {
    const second = docs[1];
    errorAt(
      'CODEC_YAML_MULTI_DOCUMENT',
      'Multi-document YAML streams are not supported.',
      ctx,
      nodeOffset(second?.contents ?? null) ?? 0,
      undefined,
    );
  }
  if (docs.length === 0) return null;
  const doc = docs[0];
  if (doc === undefined) return null;
  const version = doc.directives?.yaml?.version;
  if (version !== undefined && version !== '1.2') {
    throw new CodecError('CODEC_YAML_INVALID', `Unsupported YAML version '${String(version)}'.`, {
      line: 1,
      column: 1,
    });
  }
  const directivesTags = doc.directives?.tags;
  if (directivesTags !== undefined) {
    for (const handle of Object.keys(directivesTags)) {
      if (handle !== '!!') {
        throw new CodecError('CODEC_YAML_UNSUPPORTED_TAG', `Unsupported YAML tag directive '${handle}'.`, {
          line: 1,
          column: 1,
        });
      }
    }
  }
  for (const error of doc.errors) {
    if (error.code === 'DUPLICATE_KEY') continue;
    throw yamlErrorToCodec(error);
  }
  if (doc.contents === null || doc.contents === undefined) return null;
  return convertNode(doc.contents as ParsedNode, ctx, '');
}
