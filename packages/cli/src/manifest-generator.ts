import { makeCliDiagnostic } from './diagnostics.ts';
import { defineOwn } from './objects.ts';
import type { CliDiagnostic } from './diagnostics.ts';
import { validateDocument } from '../../../src/validation/document-validation.ts';
import { validateManifest as validateComponentManifest } from '../../../src/components/manifest.ts';
import { loadSchemaValidators } from './schemas.ts';

export type ManifestValueType = 'any' | 'string' | 'number' | 'boolean' | 'null' | 'object' | 'array';

export class ContractParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContractParseError';
  }
}

interface CommentSpan {
  start: number;
  end: number;
  kind: 'doc' | 'block' | 'line';
  text: string;
}

interface BlankedSource {
  blanked: string;
  comments: CommentSpan[];
}

interface ParsedMember {
  name: string;
  optional: boolean;
  typeText: string;
  description?: string;
}

interface ParsedInterface {
  name: string;
  exported: boolean;
  members: ParsedMember[];
}

export interface ParsedContract {
  interfaces: ParsedInterface[];
  aliases: Map<string, string>;
}

function blankSource(text: string): BlankedSource {
  const chars = text.split('');
  const comments: CommentSpan[] = [];
  const blankRange = (start: number, end: number): void => {
    for (let i = start; i < end; i += 1) {
      if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
    }
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    const next = text[i + 1] ?? '';
    if (ch === '/' && next === '/') {
      const start = i;
      while (i < text.length && text[i] !== '\n') i += 1;
      comments.push({ start, end: i, kind: 'line', text: text.slice(start, i) });
      blankRange(start, i);
      continue;
    }
    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      if (i >= text.length) {
        throw new ContractParseError(`Unterminated block comment at offset ${start}.`);
      }
      i += 2;
      const raw = text.slice(start, i);
      comments.push({ start, end: i, kind: raw.startsWith('/**') ? 'doc' : 'block', text: raw });
      blankRange(start, i);
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      const start = i;
      i += 1;
      while (i < text.length) {
        const current = text[i];
        if (current === '\\') {
          i += 2;
          continue;
        }
        if (current === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      if (i > text.length) i = text.length;
      const end = i;
      for (let j = start + 1; j < end - 1; j += 1) {
        if (chars[j] !== '\n' && chars[j] !== '\r') chars[j] = ' ';
      }
      continue;
    }
    i += 1;
  }
  return { blanked: chars.join(''), comments };
}

function matchingDelimiter(text: string, openIndex: number, open: string, close: string): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function stripDocComment(raw: string): string {
  let body = raw.slice(3, -2);
  body = body.replace(/\r\n?/g, '\n');
  const lines = body.split('\n').map((line) => line.replace(/^\s*\*\s?/, '').trimEnd());
  while (lines.length > 0 && lines[0]?.trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1]?.trim() === '') lines.pop();
  return lines.map((line) => line.trimStart()).join('\n');
}

function docBefore(comments: readonly CommentSpan[], position: number, source: string): string | undefined {
  let found: string | undefined;
  for (const comment of comments) {
    if (comment.end > position) break;
    if (source.slice(comment.end, position).trim().length > 0) continue;
    found = comment.kind === 'doc' ? stripDocComment(comment.text) : undefined;
  }
  return found;
}

function parseInterfaceMembers(
  bodyStart: number,
  bodyEnd: number,
  text: string,
  blanked: string,
  comments: readonly CommentSpan[],
): ParsedMember[] {
  const members: ParsedMember[] = [];
  let i = bodyStart + 1;
  let depth = 0;
  let memberStart = -1;
  const flush = (end: number): void => {
    if (memberStart < 0) return;
    const raw = blanked.slice(memberStart, end).trim();
    const start = memberStart;
    memberStart = -1;
    if (raw.length === 0) return;
    let cursor = 0;
    const skipWs = (): void => {
      while (cursor < raw.length && /\s/.test(raw[cursor] ?? '')) cursor += 1;
    };
    skipWs();
    const nameMatch = /^(?:readonly\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*(\?)?\s*:/.exec(raw.slice(cursor));
    if (nameMatch === null) return;
    const name = nameMatch[1] as string;
    const optional = nameMatch[2] === '?';
    const colonOffset = cursor + nameMatch[0].length;
    const typeRaw = raw.slice(colonOffset).replace(/[;,]\s*$/, '').trim();
    const description = docBefore(comments, start, text);
    const member: ParsedMember = { name, optional, typeText: typeRaw };
    if (description !== undefined && description.length > 0) member.description = description;
    members.push(member);
  };

  while (i < bodyEnd) {
    const ch = blanked[i] as string;
    if (depth === 0 && memberStart < 0 && /\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (memberStart < 0) memberStart = i;
    if (ch === '{' || ch === '[' || ch === '(' || ch === '<') depth += 1;
    else if (ch === '}' || ch === ']' || ch === ')' || ch === '>') depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === ';' || ch === ',')) {
      flush(i);
      i += 1;
      continue;
    }
    if (depth === 0 && ch === '\n') {
      const sofar = blanked.slice(memberStart, i).trim();
      let prev = sofar.slice(-1);
      let j = i;
      while (j < bodyEnd && /\s/.test(blanked[j] ?? '')) j += 1;
      const nextCh = j < bodyEnd ? (blanked[j] as string) : '';
      const continues =
        prev === '|' ||
        prev === '&' ||
        prev === ':' ||
        prev === '(' ||
        prev === '<' ||
        prev === '[' ||
        nextCh === '|' ||
        nextCh === '&' ||
        nextCh === '>';
      if (sofar.length > 0 && !continues) {
        const nextIsCommentOnly = sofar.endsWith('readonly');
        if (!nextIsCommentOnly) {
          flush(i);
          i += 1;
          continue;
        }
      }
    }
    i += 1;
  }
  flush(bodyEnd);
  return members;
}

function parseContract(text: string): ParsedContract {
  const { blanked, comments } = blankSource(text);
  const interfaces: ParsedInterface[] = [];
  const aliases = new Map<string, string>();

  const interfaceRe = /\b(export\s+)?interface\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>{}]*>)?\s*(?:extends\s+[^{]+)?\{/g;
  let match: RegExpExecArray | null;
  while ((match = interfaceRe.exec(blanked)) !== null) {
    const exported = match[1] !== undefined;
    const name = match[2] as string;
    const openIndex = match.index + match[0].length - 1;
    const closeIndex = matchingDelimiter(blanked, openIndex, '{', '}');
    if (closeIndex === -1) throw new ContractParseError(`Unterminated interface '${name}'.`);
    const members = parseInterfaceMembers(openIndex, closeIndex, text, blanked, comments);
    interfaces.push({ name, exported, members });
  }

  const aliasRe = /\b(?:export\s+)?type\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>{}]*>)?\s*=/g;
  while ((match = aliasRe.exec(blanked)) !== null) {
    const name = match[1] as string;
    const start = match.index + match[0].length;
    let i = start;
    let depth = 0;
    while (i < blanked.length) {
      const ch = blanked[i];
      if (ch === '{' || ch === '[' || ch === '(' || ch === '<') depth += 1;
      else if (ch === '}' || ch === ']' || ch === ')' || ch === '>') depth = Math.max(0, depth - 1);
      if (depth === 0 && ch === ';') break;
      if (depth === 0 && ch === '\n') {
        const before = blanked.slice(start, i).trim();
        const prev = before.slice(-1);
        let next = i + 1;
        while (next < blanked.length && /\s/.test(blanked[next] ?? '')) next += 1;
        const nextCh = next < blanked.length ? (blanked[next] as string) : '';
        const prevContinues =
          before.length === 0 ||
          prev === '|' ||
          prev === '&' ||
          prev === '=' ||
          prev === ':' ||
          prev === '(' ||
          prev === '<';
        const nextContinues = nextCh === '|' || nextCh === '&';
        if (!prevContinues && !nextContinues) break;
      }
      i += 1;
    }
    const aliasType = blanked.slice(start, i).trim();
    if (!aliases.has(name)) aliases.set(name, aliasType);
  }

  return { interfaces, aliases };
}

function topLevelSplit(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '<' || ch === '{' || ch === '[' || ch === '(') depth += 1;
    else if (ch === '>' || ch === '}' || ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && ch === separator) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function stripOuterParens(text: string): string {
  let current = text.trim();
  while (current.startsWith('(') && current.endsWith(')')) {
    const close = matchingDelimiter(current, 0, '(', ')');
    if (close !== current.length - 1) break;
    current = current.slice(1, -1).trim();
  }
  return current;
}

function genericArguments(text: string): { name: string; args: string[] } | null {
  const match = /^([A-Za-z_$][A-Za-z0-9_$]*)\s*<([\s\S]*)>$/.exec(text);
  if (match === null) return null;
  const name = match[1] as string;
  const inner = match[2] as string;
  const close = matchingDelimiter(text, text.indexOf('<'), '<', '>');
  if (close !== text.length - 1) return null;
  return { name, args: topLevelSplit(inner, ',').map((part) => part.trim()) };
}

function hasTopLevelArrow(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length - 1; i += 1) {
    const ch = text[i];
    if (ch === '<' || ch === '{' || ch === '[' || ch === '(') depth += 1;
    else if (ch === '>' || ch === '}' || ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && ch === '=' && text[i + 1] === '>') return true;
  }
  return false;
}

interface TypeResolver {
  interfaces: ReadonlySet<string>;
  aliases: ReadonlyMap<string, string>;
  memo: Map<string, ManifestValueType>;
}

function resolveAliasText(typeText: string, resolver: TypeResolver, seen: Set<string>): string {
  const trimmed = typeText.trim();
  if (resolver.aliases.has(trimmed)) {
    if (seen.has(trimmed)) return trimmed;
    seen.add(trimmed);
    return resolveAliasText(resolver.aliases.get(trimmed) as string, resolver, seen);
  }
  return trimmed;
}

function mapTypeText(typeText: string, resolver: TypeResolver): ManifestValueType {
  const original = typeText.trim();
  if (original.length === 0) return 'any';
  const cached = resolver.memo.get(original);
  if (cached !== undefined) return cached;
  const result = computeMappedType(original, resolver);
  resolver.memo.set(original, result);
  return result;
}

function computeMappedType(typeText: string, resolver: TypeResolver): ManifestValueType {
  const stripped = stripOuterParens(typeText);
  if (stripped.length === 0) return 'any';

  const unionRawParts = topLevelSplit(stripped, '|');
  const unionParts = unionRawParts.map((part) => part.trim()).filter((part) => part.length > 0);
  if (unionRawParts.length > 1) {
    const mapped = new Set<ManifestValueType>();
    for (const part of unionParts) {
      if (part === 'undefined') continue;
      mapped.add(mapTypeText(part, resolver));
    }
    if (mapped.size === 0) return 'any';
    if (mapped.size === 1) return mapped.values().next().value as ManifestValueType;
    return 'any';
  }
  if (stripped === 'undefined') return 'any';

  const intersectionParts = topLevelSplit(stripped, '&').map((part) => part.trim()).filter((part) => part.length > 0);
  if (intersectionParts.length > 1) {
    const mapped = new Set<ManifestValueType>();
    for (const part of intersectionParts) mapped.add(mapTypeText(part, resolver));
    if (mapped.size === 1) return mapped.values().next().value as ManifestValueType;
    return mapped.has('object') ? 'object' : 'any';
  }

  if (stripped.startsWith('{') && matchingDelimiter(stripped, 0, '{', '}') === stripped.length - 1) return 'object';
  if (stripped.startsWith('[') && matchingDelimiter(stripped, 0, '[', ']') === stripped.length - 1) return 'array';
  if (stripped.endsWith('[]')) {
    const base = stripped.slice(0, -2).trim();
    if (base === '') return 'array';
    return 'array';
  }
  if (stripped.startsWith("'") || stripped.startsWith('"') || stripped.startsWith('`')) return 'string';
  if (/^-?\d+(?:\.\d+)?$/.test(stripped)) return 'number';
  if (hasTopLevelArrow(stripped) || /^\(.*\)\s*=>/.test(stripped)) return 'any';

  const generic = genericArguments(stripped);
  if (generic !== null) {
    if (generic.name === 'Array' || generic.name === 'ReadonlyArray') return 'array';
    if (
      generic.name === 'Record' ||
      generic.name === 'Partial' ||
      generic.name === 'Required' ||
      generic.name === 'Readonly' ||
      generic.name === 'Pick' ||
      generic.name === 'Omit'
    ) {
      return 'object';
    }
    if (generic.name === 'Exclude' || generic.name === 'Extract' || generic.name === 'NonNullable') {
      return generic.args[0] !== undefined ? mapTypeText(generic.args[0], resolver) : 'any';
    }
    return 'any';
  }

  switch (stripped) {
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'boolean':
    case 'true':
    case 'false':
      return 'boolean';
    case 'null':
      return 'null';
    case 'object':
    case 'Object':
      return 'object';
    case 'any':
    case 'unknown':
    case 'never':
    case 'void':
      return 'any';
    default:
      break;
  }

  if (resolver.interfaces.has(stripped)) return 'object';
  if (resolver.aliases.has(stripped)) {
    const resolved = resolveAliasText(stripped, resolver, new Set());
    if (resolved !== stripped) return mapTypeText(resolved, resolver);
  }
  return 'any';
}

function eventNameFor(propName: string): string | null {
  const match = /^on([A-Z][A-Za-z0-9_]*)$/.exec(propName);
  if (match === null) return null;
  const rest = match[1] as string;
  return rest.charAt(0).toLowerCase() + rest.slice(1);
}

function namedParam(param: string): { name: string; typeText: string } | null {
  const match = /^(?:\.\.\.)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\??\s*:\s*([\s\S]+)$/.exec(param.trim());
  if (match === null) return null;
  return { name: match[1] as string, typeText: match[2] as string };
}

function eventPayload(
  typeText: string,
  resolver: TypeResolver,
): Record<string, ManifestValueType> {
  let source = stripOuterParens(typeText.trim());
  if (resolver.aliases.has(source)) {
    const resolved = resolveAliasText(source, resolver, new Set());
    if (resolved !== source) source = stripOuterParens(resolved);
  }
  const arrowIndex = topLevelSplit(source, '=').length > 0 ? source.indexOf('=>') : -1;
  if (arrowIndex === -1) {
    return { value: mapTypeText(source, resolver) };
  }
  const before = source.slice(0, arrowIndex).trim();
  if (!before.startsWith('(')) return { value: mapTypeText(source, resolver) };
  const close = matchingDelimiter(before, 0, '(', ')');
  if (close === -1) return { value: mapTypeText(source, resolver) };
  const inner = before.slice(1, close).trim();
  if (inner.length === 0) return {};
  const parts = topLevelSplit(inner, ',').map((part) => part.trim()).filter((part) => part.length > 0);
  const named = parts.map((part) => namedParam(part));
  if (named.every((entry) => entry !== null)) {
    const payload: Record<string, ManifestValueType> = {};
    for (const entry of named) {
      if (entry === null) continue;
      defineOwn(payload, entry.name, mapTypeText(entry.typeText, resolver));
    }
    return payload;
  }
  if (parts.length === 1) {
    const single = parts[0] as string;
    if (single.startsWith('{') || single.startsWith('[')) {
      const destructuredType = /:\s*([\s\S]+)$/.exec(single);
      return { value: destructuredType !== null ? mapTypeText(destructuredType[1] as string, resolver) : 'any' };
    }
    return { value: mapTypeText(single, resolver) };
  }
  return { value: 'any' };
}

export interface ContractEventsAndProps {
  props: Record<string, Record<string, unknown>>;
  events: Record<string, Record<string, unknown>>;
}

export function deriveContractMembers(parsed: ParsedContract, interfaceName: string): ContractEventsAndProps {
  const target = parsed.interfaces.find((entry) => entry.name === interfaceName);
  if (target === undefined) throw new ContractParseError(`Contract interface '${interfaceName}' was not found.`);
  const resolver: TypeResolver = {
    interfaces: new Set(parsed.interfaces.map((entry) => entry.name)),
    aliases: parsed.aliases,
    memo: new Map(),
  };
  const props: Record<string, Record<string, unknown>> = {};
  const events: Record<string, Record<string, unknown>> = {};
  for (const member of target.members) {
    const eventName = eventNameFor(member.name);
    if (eventName !== null) {
      defineOwn(events, eventName, { payload: eventPayload(member.typeText, resolver) });
      continue;
    }
    const decl: Record<string, unknown> = { type: mapTypeText(member.typeText, resolver) };
    const required = !member.optional && !topLevelSplit(member.typeText, '|').some((part) => part.trim() === 'undefined');
    if (required) decl.required = true;
    if (member.description !== undefined) decl.description = member.description;
    defineOwn(props, member.name, decl);
  }
  return { props, events };
}

export interface SelectedContract {
  interfaceName: string;
  candidates: string[];
  parsed: ParsedContract;
}

export function selectContractInterface(contractText: string): SelectedContract {
  const parsed = parseContract(contractText);
  const exported = parsed.interfaces.filter((entry) => entry.exported);
  const pick = (suffix: string): ParsedInterface | null => {
    const matches = exported.filter((entry) => entry.name.endsWith(suffix));
    if (matches.length === 1) return matches[0] as ParsedInterface;
    if (matches.length > 1) {
      throw new ContractParseError(
        `Multiple exported interfaces end with '${suffix}': ${matches.map((entry) => entry.name).join(', ')}.`,
      );
    }
    return null;
  };
  const contract = pick('Contract');
  if (contract !== null) {
    return { interfaceName: contract.name, candidates: [contract.name], parsed };
  }
  const props = pick('Props');
  if (props !== null) {
    return { interfaceName: props.name, candidates: [props.name], parsed };
  }
  const names = exported.map((entry) => entry.name);
  throw new ContractParseError(
    names.length === 0
      ? 'No exported interface ending with Contract or Props was found.'
      : `No exported interface ending with Contract or Props was found; candidates: ${names.join(', ')}.`,
  );
}

export interface GenerateManifestInput {
  contractText: string;
  config: unknown;
  document?: unknown;
}

export interface GenerateManifestResult {
  manifest?: Record<string, unknown>;
  text?: string;
  diagnostics: CliDiagnostic[];
}

const NATIVE_CONFIG_FIELDS: ReadonlySet<string> = new Set([
  'type',
  'version',
  'tier',
  'profiles',
  'implementation',
  'commands',
  'slots',
  'a11y',
  'i18n',
  'dataSources',
  'dependencies',
  'bindable',
  'props',
  'events',
  'deprecated',
]);

const COMPOSITE_CONFIG_FIELDS: ReadonlySet<string> = new Set([
  'type',
  'version',
  'tier',
  'source',
  'profiles',
  'events',
  'commands',
  'i18n',
  'dataSources',
  'dependencies',
  'deprecated',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function payloadSorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => payloadSorted(item));
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) defineOwn(out, key, payloadSorted(value[key]));
    return out;
  }
  return value;
}

function sortedMap(value: unknown, mapValue: (key: string, child: unknown) => unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isRecord(value)) return out;
  for (const key of Object.keys(value).sort()) defineOwn(out, key, mapValue(key, value[key]));
  return out;
}

function orderPropDeclaration(decl: unknown): unknown {
  if (!isRecord(decl)) return decl;
  const out: Record<string, unknown> = {};
  for (const key of ['type', 'required', 'bindable', 'default', 'description']) {
    if (Object.hasOwn(decl, key)) defineOwn(out, key, key === 'default' ? payloadSorted(decl[key]) : decl[key]);
  }
  for (const key of Object.keys(decl)) {
    if (!Object.hasOwn(out, key) && !['type', 'required', 'bindable', 'default', 'description'].includes(key)) {
      defineOwn(out, key, decl[key]);
    }
  }
  return out;
}

function orderSlotDeclaration(decl: unknown): unknown {
  if (!isRecord(decl)) return decl;
  const out: Record<string, unknown> = {};
  for (const key of ['required', 'description']) {
    if (Object.hasOwn(decl, key)) out[key] = decl[key];
  }
  if (Object.hasOwn(decl, 'accept')) {
    out.accept = sortedMap(decl.accept, (_key, arg) => {
      if (!isRecord(arg)) return arg;
      const ordered: Record<string, unknown> = {};
      for (const field of ['type', 'required', 'default', 'description']) {
        if (Object.hasOwn(arg, field)) ordered[field] = field === 'default' ? payloadSorted(arg[field]) : arg[field];
      }
      for (const field of Object.keys(arg)) {
        if (!Object.hasOwn(ordered, field) && !['type', 'required', 'default', 'description'].includes(field)) {
          defineOwn(ordered, field, arg[field]);
        }
      }
      return ordered;
    });
  }
  for (const key of Object.keys(decl)) {
    if (!Object.hasOwn(out, key) && !['required', 'description', 'accept'].includes(key)) defineOwn(out, key, decl[key]);
  }
  return out;
}

function orderEventDeclaration(decl: unknown): unknown {
  if (!isRecord(decl)) return decl;
  const out: Record<string, unknown> = {};
  if (Object.hasOwn(decl, 'payload')) out.payload = sortedMap(decl.payload, (_key, type) => payloadSorted(type));
  for (const key of Object.keys(decl)) {
    if (!Object.hasOwn(out, key)) defineOwn(out, key, decl[key]);
  }
  return out;
}

function orderForward(forward: unknown): unknown {
  if (!isRecord(forward)) return forward;
  const out: Record<string, unknown> = {};
  for (const key of ['target', 'command']) {
    if (Object.hasOwn(forward, key)) out[key] = forward[key];
  }
  for (const key of Object.keys(forward)) {
    if (!Object.hasOwn(out, key)) defineOwn(out, key, forward[key]);
  }
  return out;
}

function orderCommandDeclaration(decl: unknown): unknown {
  if (!isRecord(decl)) return decl;
  const out: Record<string, unknown> = {};
  if (Object.hasOwn(decl, 'params')) out.params = sortedMap(decl.params, (_key, type) => payloadSorted(type));
  if (Object.hasOwn(decl, 'result')) out.result = payloadSorted(decl.result);
  if (Object.hasOwn(decl, 'forward')) out.forward = orderForward(decl.forward);
  for (const key of Object.keys(decl)) {
    if (!Object.hasOwn(out, key)) defineOwn(out, key, decl[key]);
  }
  return out;
}

function orderA11y(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  const fieldOrder = ['labelKey', 'descriptionKey', 'labelParams', 'descriptionParams', 'role', 'headingLevel'];
  for (const key of fieldOrder) {
    if (Object.hasOwn(value, key)) {
      defineOwn(out, key, key === 'labelParams' || key === 'descriptionParams' ? payloadSorted(value[key]) : value[key]);
    }
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(out, key) && !fieldOrder.includes(key)) defineOwn(out, key, value[key]);
  }
  return out;
}

function orderI18n(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of ['namespace', 'keys']) if (Object.hasOwn(value, key)) out[key] = value[key];
  for (const key of Object.keys(value)) if (!Object.hasOwn(out, key)) defineOwn(out, key, value[key]);
  return out;
}

function orderDataSourceDescriptor(decl: unknown): unknown {
  if (!isRecord(decl)) return decl;
  const out: Record<string, unknown> = {};
  for (const key of ['source', 'kind', 'required', 'description']) {
    if (Object.hasOwn(decl, key)) out[key] = decl[key];
  }
  for (const key of Object.keys(decl)) if (!Object.hasOwn(out, key)) defineOwn(out, key, decl[key]);
  return out;
}

/** Stable canonical ordering of a manifest: primary fields then optional fields alphabetically. */
export function orderManifest(manifest: Record<string, unknown>): Record<string, unknown> {
  const ordered: Record<string, unknown> = {};
  ordered.type = manifest.type;
  ordered.version = manifest.version;
  ordered.tier = manifest.tier;
  if (manifest.tier === 'composite') {
    if (Object.hasOwn(manifest, 'source')) ordered.source = manifest.source;
  } else if (Object.hasOwn(manifest, 'implementation')) {
    ordered.implementation = sortedMap(manifest.implementation, (_key, adapter) => adapter);
  }
  ordered.profiles = manifest.profiles;
  const optionalKeys = Object.keys(manifest)
    .filter(
      (key) =>
        !['type', 'version', 'tier', 'source', 'implementation', 'profiles'].includes(key) &&
        manifest[key] !== undefined,
    )
    .sort();
  for (const key of optionalKeys) {
    const value = manifest[key];
    if (key === 'props') ordered.props = sortedMap(value, (_name, decl) => orderPropDeclaration(decl));
    else if (key === 'events') ordered.events = sortedMap(value, (_name, decl) => orderEventDeclaration(decl));
    else if (key === 'commands') ordered.commands = sortedMap(value, (_name, decl) => orderCommandDeclaration(decl));
    else if (key === 'slots') ordered.slots = sortedMap(value, (_name, decl) => orderSlotDeclaration(decl));
    else if (key === 'a11y') ordered.a11y = orderA11y(value);
    else if (key === 'i18n') ordered.i18n = orderI18n(value);
    else if (key === 'dataSources') {
      ordered.dataSources = sortedMap(value, (_name, decl) => orderDataSourceDescriptor(decl));
    } else if (key === 'dependencies') ordered.dependencies = sortedMap(value, (_key, range) => range);
    else if (key === 'deprecated') ordered.deprecated = payloadSorted(value);
    else defineOwn(ordered, key, value);
  }
  return ordered;
}

/** Canonical manifest JSON text: deterministic key order, 2-space indent, trailing newline. */
export function canonicalManifestText(manifest: Record<string, unknown>): string {
  return `${JSON.stringify(orderManifest(manifest), null, 2)}\n`;
}

function checkConfigShape(
  config: Record<string, unknown>,
  tier: 'native' | 'composite',
  diagnostics: CliDiagnostic[],
): void {
  const allowed = tier === 'native' ? NATIVE_CONFIG_FIELDS : COMPOSITE_CONFIG_FIELDS;
  for (const key of Object.keys(config)) {
    if (!allowed.has(key)) {
      diagnostics.push(
        makeCliDiagnostic('UI_MANIFEST_INVALID', `Unknown config field '${key}' for tier '${tier}'.`, {
          path: `config.${key}`,
        }),
      );
    }
  }
  const required =
    tier === 'native'
      ? ['type', 'version', 'tier', 'profiles', 'implementation']
      : ['type', 'version', 'tier', 'source', 'profiles'];
  for (const key of required) {
    if (!Object.hasOwn(config, key)) {
      diagnostics.push(
        makeCliDiagnostic('UI_MANIFEST_INVALID', `Config requires field '${key}'.`, { path: `config.${key}` }),
      );
    }
  }
  if (Object.hasOwn(config, 'bindable')) {
    const bindable = config.bindable;
    if (!Array.isArray(bindable) || bindable.some((item) => typeof item !== 'string')) {
      diagnostics.push(
        makeCliDiagnostic('UI_MANIFEST_INVALID', "Config 'bindable' must be an array of prop names.", {
          path: 'config.bindable',
        }),
      );
    }
  }
  if (Object.hasOwn(config, 'props') && !isRecord(config.props)) {
    diagnostics.push(
      makeCliDiagnostic('UI_MANIFEST_INVALID', "Config 'props' override must be an object.", {
        path: 'config.props',
      }),
    );
  }
  if (Object.hasOwn(config, 'events') && !isRecord(config.events)) {
    diagnostics.push(
      makeCliDiagnostic('UI_MANIFEST_INVALID', "Config 'events' override must be an object.", {
        path: 'config.events',
      }),
    );
  }
}

/** Generates a canonical component manifest from a `.contract.ts` source plus metadata config. */
export function generateManifest(input: GenerateManifestInput): GenerateManifestResult {
  const diagnostics: CliDiagnostic[] = [];
  const config = input.config;
  if (!isRecord(config)) {
    return {
      diagnostics: [
        makeCliDiagnostic('UI_MANIFEST_INVALID', 'Manifest metadata config must be a JSON object.', {
          path: 'config',
        }),
      ],
    };
  }
  const tier = config.tier;
  if (tier !== 'native' && tier !== 'composite') {
    return {
      diagnostics: [
        makeCliDiagnostic('UI_MANIFEST_INVALID', "Config 'tier' must be 'native' or 'composite'.", {
          path: 'config.tier',
        }),
      ],
    };
  }
  checkConfigShape(config, tier, diagnostics);

  let selected: SelectedContract;
  try {
    selected = selectContractInterface(input.contractText);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    diagnostics.push(makeCliDiagnostic('UI_MANIFEST_INVALID', `Contract source error: ${message}`, { path: 'source' }));
    return { diagnostics };
  }

  let derived: ContractEventsAndProps;
  try {
    derived = deriveContractMembers(selected.parsed, selected.interfaceName);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    diagnostics.push(makeCliDiagnostic('UI_MANIFEST_INVALID', `Contract source error: ${message}`, { path: 'source' }));
    return { diagnostics };
  }

  const manifest: Record<string, unknown> = {};
  manifest.type = config.type;
  manifest.version = config.version;
  manifest.tier = tier;

  if (tier === 'composite') {
    manifest.source = config.source;
    manifest.profiles = config.profiles;
    if (Object.hasOwn(config, 'events')) manifest.events = payloadSorted(config.events);
    for (const key of [
      'commands',
      'i18n',
      'dataSources',
      'dependencies',
      'deprecated',
    ]) {
      if (Object.hasOwn(config, key)) defineOwn(manifest, key, payloadSorted(config[key]));
    }
    if (input.document === undefined) {
      diagnostics.push(
        makeCliDiagnostic('UI_MANIFEST_INVALID', 'Composite manifest generation requires --document <doc.json>.', {
          path: 'document',
        }),
      );
    } else {
      for (const diagnostic of validateComponentManifest(manifest, { document: input.document })) {
        diagnostics.push(
          makeCliDiagnostic(diagnostic.code, diagnostic.message, {
            ...(diagnostic.path !== undefined ? { path: diagnostic.path } : {}),
          }),
        );
      }
      if (isRecord(input.document)) {
        const docName = typeof input.document.name === 'string' ? input.document.name : '';
        const docDiagnostics = validateDocument(input.document, {
          manifests: { [String(manifest.type)]: manifest },
          documents: {
            [docName]: input.document,
            [String(manifest.type)]: input.document,
          },
        });
        for (const diagnostic of docDiagnostics) {
          if (diagnostic.code === 'UI_SCHEMA_INVALID' && diagnostic.path === undefined) continue;
          diagnostics.push(
            makeCliDiagnostic(diagnostic.code, diagnostic.message, {
              ...(diagnostic.path !== undefined ? { path: `document.${diagnostic.path}` } : { path: 'document' }),
            }),
          );
        }
      }
    }
  } else {
    manifest.profiles = config.profiles;
    manifest.implementation = isRecord(config.implementation)
      ? sortedMap(config.implementation, (_key, adapter) => adapter)
      : config.implementation;
    const props: Record<string, unknown> = {};
    for (const [name, decl] of Object.entries(derived.props)) defineOwn(props, name, { ...decl });
    if (isRecord(config.props)) {
      for (const [name, decl] of Object.entries(config.props)) {
        if (isRecord(decl)) defineOwn(props, name, { ...(isRecord(props[name]) ? (props[name] as Record<string, unknown>) : {}), ...decl });
        else defineOwn(props, name, decl);
      }
    }
    if (Array.isArray(config.bindable)) {
      for (const name of config.bindable) {
        if (typeof name !== 'string') continue;
        if (!Object.hasOwn(props, name)) {
          diagnostics.push(
            makeCliDiagnostic('UI_MANIFEST_INVALID', `Config bindable references unknown prop '${name}'.`, {
              path: 'config.bindable',
            }),
          );
          continue;
        }
        const current = props[name];
        if (isRecord(current)) current.bindable = true;
      }
    }
    manifest.props = props;
    const events: Record<string, unknown> = { ...derived.events };
    if (isRecord(config.events)) {
      for (const [name, decl] of Object.entries(config.events)) defineOwn(events, name, payloadSorted(decl));
    }
    if (Object.keys(events).length > 0) manifest.events = events;
    for (const key of [
      'commands',
      'slots',
      'a11y',
      'i18n',
      'dataSources',
      'dependencies',
      'deprecated',
    ]) {
      if (Object.hasOwn(config, key)) defineOwn(manifest, key, payloadSorted(config[key]));
    }
  }

  for (const diagnostic of validateComponentManifest(manifest)) {
    diagnostics.push(
      makeCliDiagnostic(diagnostic.code, diagnostic.message, {
        ...(diagnostic.path !== undefined ? { path: diagnostic.path } : {}),
      }),
    );
  }

  const ordered = orderManifest(manifest);
  const schemaDiagnostics = loadSchemaValidators().validate('manifest', ordered);
  for (const diagnostic of schemaDiagnostics) {
    diagnostics.push(
      makeCliDiagnostic('UI_MANIFEST_INVALID', diagnostic.message, {
        ...(diagnostic.path !== undefined ? { path: diagnostic.path } : {}),
      }),
    );
  }

  if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return { diagnostics };
  }
  return {
    manifest: ordered,
    text: `${JSON.stringify(ordered, null, 2)}\n`,
    diagnostics,
  };
}
