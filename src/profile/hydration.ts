import type { Diagnostic } from '../expressions/errors.ts';
import { deepEqual } from '../expressions/ast.ts';
import {
  diagnosticSeverity,
  diagnosticSource,
  isPlainObject,
  makeDiagnostic,
  type JsonRecord,
} from '../validation/common.ts';

export const HYDRATION_SNAPSHOT_FIELDS = [
  'values',
  'data',
  'meta',
  'permissions',
  'locale',
  'dir',
  'clock',
  'route',
  'catalogVersion',
  'diagnostics',
] as const;

export const HYDRATION_SNAPSHOT_REQUIRED_FIELDS = [
  'values',
  'data',
  'meta',
  'permissions',
  'locale',
  'dir',
  'clock',
] as const;

export const HYDRATION_SNAPSHOT_DEFAULT_MAX_BYTES = 1048576;
export const HYDRATION_SNAPSHOT_HARD_MAX_BYTES = 8388608;

const ROUTE_FIELDS: ReadonlySet<string> = new Set(['name', 'path', 'params', 'query', 'meta']);
const DIAGNOSTIC_FIELDS: ReadonlySet<string> = new Set([
  'code',
  'message',
  'severity',
  'source',
  'path',
  'nodePath',
  'suggestions',
]);
const SNAPSHOT_FIELD_SET: ReadonlySet<string> = new Set(HYDRATION_SNAPSHOT_FIELDS);
const DIAGNOSTIC_CODE_RE = /^(?:EXPR|UI|LOGIC|PROFILE|ACTION|STYLE|ROUTER|EFFECT|DATA_SOURCE|VALIDATION|FORM|HYDRATION|SSR|CODEC)_[A-Z0-9_]+$/;

export interface HydrationRouteSnapshot {
  name?: string | null;
  path: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
  meta?: Record<string, string | number | boolean | null>;
}

export interface HydrationSnapshot {
  values: JsonRecord;
  data: JsonRecord;
  meta: JsonRecord;
  permissions: JsonRecord;
  locale: string;
  dir: 'ltr' | 'rtl';
  clock: number;
  route?: HydrationRouteSnapshot;
  catalogVersion?: string;
  diagnostics?: Diagnostic[];
}

export interface HydrationSnapshotInput {
  values?: unknown;
  data?: unknown;
  meta?: unknown;
  permissions?: unknown;
  locale: string;
  dir: 'ltr' | 'rtl';
  clock: number;
  route?: HydrationRouteSnapshot;
  catalogVersion?: string;
  diagnostics?: Diagnostic[];
}

export interface HydrationSerializeOptions {
  /** Host-configurable bound; default 1 MiB, hard maximum 8 MiB. */
  maxBytes?: number;
}

export interface HydrationSerializeResult {
  text: string;
  bytes: number;
  diagnostics: Diagnostic[];
}

class HydrationCollector {
  readonly items: Diagnostic[] = [];
  private readonly seen = new Set<string>();

  add(code: string, path?: string, message?: string): void {
    const key = `${code}|${path ?? ''}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const diagnostic: Diagnostic = {
      code,
      message: message ?? `ui-json diagnostic ${code}.`,
      severity: diagnosticSeverity(code),
      source: diagnosticSource(code),
    };
    if (path !== undefined) diagnostic.path = path;
    this.items.push(diagnostic);
  }
}

function cloneJson<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneJson(item)) as unknown as T;
  if (isPlainObject(value)) {
    const out: JsonRecord = {};
    for (const [key, child] of Object.entries(value)) out[key] = cloneJson(child);
    return out as unknown as T;
  }
  return value;
}

function asRecord(value: unknown): JsonRecord {
  return isPlainObject(value) ? cloneJson(value) : {};
}

/** Builds a closed-shape hydration snapshot in canonical field order. */
export function buildHydrationSnapshot(input: HydrationSnapshotInput): HydrationSnapshot {
  const snapshot: HydrationSnapshot = {
    values: asRecord(input.values),
    data: asRecord(input.data),
    meta: asRecord(input.meta),
    permissions: asRecord(input.permissions),
    locale: input.locale,
    dir: input.dir,
    clock: input.clock,
  };
  if (input.route !== undefined) snapshot.route = cloneJson(input.route);
  if (input.catalogVersion !== undefined) snapshot.catalogVersion = input.catalogVersion;
  if (input.diagnostics !== undefined) snapshot.diagnostics = cloneJson(input.diagnostics);
  return snapshot;
}

function validateRouteSnapshot(value: unknown, path: string, out: HydrationCollector): void {
  if (!isPlainObject(value)) {
    out.add('UI_SCHEMA_INVALID', path, 'route must be an object.');
    return;
  }
  for (const key of Object.keys(value)) {
    if (!ROUTE_FIELDS.has(key)) {
      out.add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown route field '${key}'.`);
    }
  }
  if (typeof value.path !== 'string' || value.path.length === 0) {
    out.add('UI_SCHEMA_INVALID', `${path}.path`, 'route.path must be a non-empty string.');
  }
  if (Object.hasOwn(value, 'name') && value.name !== null && typeof value.name !== 'string') {
    out.add('UI_SCHEMA_INVALID', `${path}.name`, 'route.name must be a string or null.');
  }
  for (const mapField of ['params', 'query'] as const) {
    if (!Object.hasOwn(value, mapField)) continue;
    const map = value[mapField];
    if (!isPlainObject(map)) {
      out.add('UI_SCHEMA_INVALID', `${path}.${mapField}`, `route.${mapField} must be an object.`);
      continue;
    }
    for (const [key, entry] of Object.entries(map)) {
      if (typeof entry !== 'string') {
        out.add('UI_SCHEMA_INVALID', `${path}.${mapField}.${key}`, `route.${mapField} values must be strings.`);
      }
    }
  }
  if (Object.hasOwn(value, 'meta')) {
    const meta = value.meta;
    if (!isPlainObject(meta)) {
      out.add('UI_SCHEMA_INVALID', `${path}.meta`, 'route.meta must be an object.');
    } else {
      const keys = Object.keys(meta);
      if (keys.length > 64) out.add('UI_SCHEMA_INVALID', `${path}.meta`, 'route.meta allows at most 64 keys.');
      for (const [key, entry] of Object.entries(meta)) {
        const scalar =
          entry === null ||
          typeof entry === 'number' ||
          typeof entry === 'boolean' ||
          (typeof entry === 'string' && entry.length <= 1024);
        if (!scalar) {
          out.add('UI_SCHEMA_INVALID', `${path}.meta.${key}`, 'route.meta values must be scalars.');
        }
      }
    }
  }
}

function validateDiagnostics(value: unknown, path: string, out: HydrationCollector): void {
  if (!Array.isArray(value)) {
    out.add('UI_SCHEMA_INVALID', path, 'diagnostics must be an array.');
    return;
  }
  value.forEach((entry, index) => {
    const entryPath = `${path}[${index}]`;
    if (!isPlainObject(entry)) {
      out.add('UI_SCHEMA_INVALID', entryPath, 'diagnostics entries must be objects.');
      return;
    }
    for (const key of Object.keys(entry)) {
      if (!DIAGNOSTIC_FIELDS.has(key)) {
        out.add('UI_UNKNOWN_FIELD', `${entryPath}.${key}`, `Unknown diagnostic field '${key}'.`);
      }
    }
    if (typeof entry.code !== 'string' || !DIAGNOSTIC_CODE_RE.test(entry.code)) {
      out.add('UI_SCHEMA_INVALID', `${entryPath}.code`, 'diagnostic code is invalid.');
    }
    if (typeof entry.message !== 'string' || entry.message.length === 0) {
      out.add('UI_SCHEMA_INVALID', `${entryPath}.message`, 'diagnostic message must be a non-empty string.');
    }
    if (entry.severity !== 'error' && entry.severity !== 'warning') {
      out.add('UI_SCHEMA_INVALID', `${entryPath}.severity`, 'diagnostic severity must be error or warning.');
    }
    if (Object.hasOwn(entry, 'path') && (typeof entry.path !== 'string' || entry.path.length === 0)) {
      out.add('UI_SCHEMA_INVALID', `${entryPath}.path`, 'diagnostic path must be a non-empty string.');
    }
    if (Object.hasOwn(entry, 'nodePath') && (typeof entry.nodePath !== 'string' || entry.nodePath.length === 0)) {
      out.add('UI_SCHEMA_INVALID', `${entryPath}.nodePath`, 'diagnostic nodePath must be a non-empty string.');
    }
    if (Object.hasOwn(entry, 'suggestions')) {
      const suggestions = entry.suggestions;
      if (!Array.isArray(suggestions) || !suggestions.every((item) => typeof item === 'string')) {
        out.add('UI_SCHEMA_INVALID', `${entryPath}.suggestions`, 'diagnostic suggestions must be a string array.');
      }
    }
  });
}

/** Validates a hydration snapshot shape (closed fields, scalar/route/diagnostic types). */
export function validateHydrationSnapshot(snapshot: unknown): Diagnostic[] {
  const out = new HydrationCollector();
  if (!isPlainObject(snapshot)) {
    out.add('UI_SCHEMA_INVALID', '', 'HydrationSnapshot must be an object.');
    return out.items;
  }
  for (const key of Object.keys(snapshot)) {
    if (!SNAPSHOT_FIELD_SET.has(key)) {
      out.add('UI_UNKNOWN_FIELD', key, `Unknown HydrationSnapshot field '${key}'.`);
    }
  }
  for (const key of HYDRATION_SNAPSHOT_REQUIRED_FIELDS) {
    if (!Object.hasOwn(snapshot, key)) {
      out.add('UI_SCHEMA_INVALID', key, `HydrationSnapshot field '${key}' is required.`);
    }
  }
  for (const mapField of ['values', 'data', 'meta', 'permissions'] as const) {
    if (Object.hasOwn(snapshot, mapField) && !isPlainObject(snapshot[mapField])) {
      out.add('UI_SCHEMA_INVALID', mapField, `${mapField} must be an object.`);
    }
  }
  if (Object.hasOwn(snapshot, 'locale') && (typeof snapshot.locale !== 'string' || snapshot.locale.length === 0)) {
    out.add('UI_SCHEMA_INVALID', 'locale', 'locale must be a non-empty BCP-47 string.');
  }
  if (Object.hasOwn(snapshot, 'dir') && snapshot.dir !== 'ltr' && snapshot.dir !== 'rtl') {
    out.add('UI_SCHEMA_INVALID', 'dir', 'dir must be ltr or rtl.');
  }
  if (
    Object.hasOwn(snapshot, 'clock') &&
    (typeof snapshot.clock !== 'number' || !Number.isFinite(snapshot.clock))
  ) {
    out.add('UI_SCHEMA_INVALID', 'clock', 'clock must be a finite epoch millisecond number.');
  }
  if (Object.hasOwn(snapshot, 'route')) validateRouteSnapshot(snapshot.route, 'route', out);
  if (
    Object.hasOwn(snapshot, 'catalogVersion') &&
    (typeof snapshot.catalogVersion !== 'string' || snapshot.catalogVersion.length === 0)
  ) {
    out.add('UI_SCHEMA_INVALID', 'catalogVersion', 'catalogVersion must be a non-empty string.');
  }
  if (Object.hasOwn(snapshot, 'diagnostics')) validateDiagnostics(snapshot.diagnostics, 'diagnostics', out);
  return out.items;
}

function orderedSnapshot(snapshot: HydrationSnapshot): JsonRecord {
  const out: JsonRecord = {
    values: cloneJson(snapshot.values),
    data: cloneJson(snapshot.data),
    meta: cloneJson(snapshot.meta),
    permissions: cloneJson(snapshot.permissions),
    locale: snapshot.locale,
    dir: snapshot.dir,
    clock: snapshot.clock,
  };
  if (snapshot.route !== undefined) out.route = cloneJson(snapshot.route);
  if (snapshot.catalogVersion !== undefined) out.catalogVersion = snapshot.catalogVersion;
  if (snapshot.diagnostics !== undefined) out.diagnostics = cloneJson(snapshot.diagnostics);
  return out;
}

function escapeJsonIsland(text: string): string {
  return text
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** UTF-8 byte length without relying on host `TextEncoder`/`Buffer`. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else bytes += 3;
  }
  return bytes;
}

/** Serializes a snapshot as a safely escaped JSON island bounded by `maxBytes` (default 1 MiB). */
export function serializeHydrationSnapshot(
  snapshot: HydrationSnapshot,
  options: HydrationSerializeOptions = {},
): HydrationSerializeResult {
  const diagnostics = validateHydrationSnapshot(snapshot);
  let maxBytes = options.maxBytes ?? HYDRATION_SNAPSHOT_DEFAULT_MAX_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    diagnostics.push(
      makeDiagnostic(
        'UI_SCHEMA_INVALID',
        'maxBytes',
        `maxBytes must be a positive integer byte bound (got ${String(options.maxBytes)}).`,
      ),
    );
    return { text: '', bytes: 0, diagnostics };
  }
  if (maxBytes > HYDRATION_SNAPSHOT_HARD_MAX_BYTES) maxBytes = HYDRATION_SNAPSHOT_HARD_MAX_BYTES;
  if (diagnostics.length > 0) return { text: '', bytes: 0, diagnostics };
  const text = escapeJsonIsland(JSON.stringify(orderedSnapshot(snapshot)));
  const bytes = utf8ByteLength(text);
  if (bytes > maxBytes) {
    const out = new HydrationCollector();
    out.add(
      'UI_SNAPSHOT_TOO_LARGE',
      '',
      `HydrationSnapshot is ${bytes} bytes, exceeding the ${maxBytes} byte bound.`,
    );
    return { text: '', bytes, diagnostics: out.items };
  }
  return { text, bytes, diagnostics: [] };
}

function firstDifference(a: unknown, b: unknown, path: string): string | null {
  if (deepEqual(a, b)) return null;
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      const child = `${path}.${key}`;
      if (!Object.hasOwn(a, key) || !Object.hasOwn(b, key)) return child;
      const diff = firstDifference(a[key], b[key], child);
      if (diff !== null) return diff;
    }
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const length = Math.max(a.length, b.length);
    for (let index = 0; index < length; index += 1) {
      const child = `${path}[${index}]`;
      if (index >= a.length || index >= b.length) return child;
      const diff = firstDifference(a[index], b[index], child);
      if (diff !== null) return diff;
    }
  }
  return path;
}

/** Fails loud with `HYDRATION_MISMATCH` when the client snapshot diverges from the SSR snapshot. */
export function compareHydrationSnapshots(server: unknown, client: unknown): Diagnostic[] {
  if (deepEqual(server, client)) return [];
  const out = new HydrationCollector();
  const diffPath = firstDifference(server, client, 'snapshot') ?? 'snapshot';
  out.add('HYDRATION_MISMATCH', diffPath, `HydrationSnapshot diverges at ${diffPath}.`);
  return out.items;
}
