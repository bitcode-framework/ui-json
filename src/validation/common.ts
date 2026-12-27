import type { Diagnostic, DiagnosticSeverity, DiagnosticSource } from '../expressions/errors.ts';

export type JsonRecord = Record<string, unknown>;

export function isPlainObject(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function hasOwn(record: JsonRecord, key: string): boolean {
  return Object.hasOwn(record, key);
}

export function diagnosticSource(code: string): DiagnosticSource {
  if (code.startsWith('PROFILE_')) return 'profile';
  if (code.startsWith('EXPR_')) return 'expression';
  if (code.startsWith('LOGIC_')) return 'logic';
  if (code.startsWith('STYLE_')) return 'style';
  if (code.startsWith('ROUTER_')) return 'router';
  if (code.startsWith('VALIDATION_') || code.startsWith('FORM_')) return 'form';
  if (
    code.startsWith('SSR_') ||
    code.startsWith('HYDRATION_') ||
    code === 'UI_SNAPSHOT_TOO_LARGE'
  ) {
    return 'ssr';
  }
  if (code.startsWith('CODEC_')) return 'codec';
  if (
    code.startsWith('UI_VERSION_') ||
    code.startsWith('UI_MANIFEST_') ||
    code.startsWith('UI_TYPE_') ||
    code.startsWith('UI_NAMESPACE_') ||
    code.startsWith('UI_COMPONENT_')
  ) {
    return 'manifest';
  }
  if (code === 'UI_I18N_KEY_MISSING') return 'runtime';
  return 'language';
}

export function diagnosticSeverity(code: string): DiagnosticSeverity {
  return code === 'UI_I18N_KEY_MISSING' ? 'warning' : 'error';
}

const DEFAULT_MESSAGES: Record<string, string> = {
  UI_I18N_KEY_MISSING: 'Key is missing from the locale catalog.',
  UI_SCHEMA_INVALID: 'Document structure does not match the schema.',
};

export function makeDiagnostic(code: string, path?: string, message?: string): Diagnostic {
  const diagnostic: Diagnostic = {
    code,
    message: message ?? DEFAULT_MESSAGES[code] ?? `ui-json diagnostic ${code}.`,
    severity: diagnosticSeverity(code),
    source: diagnosticSource(code),
  };
  if (path !== undefined) diagnostic.path = path;
  return diagnostic;
}

export function parsePathRoot(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  const match = /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(path);
  return match ? match[1] : null;
}

export function secondSegment(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  const match = /^[A-Za-z_$][A-Za-z0-9_$]*\.([A-Za-z_$][A-Za-z0-9_$]*)/.exec(path);
  return match ? match[1] : null;
}

const FORBIDDEN_SEGMENTS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export function isForbiddenSegmentName(name: string): boolean {
  return FORBIDDEN_SEGMENTS.has(name);
}

export function hasForbiddenSegment(path: string): boolean {
  return path.split(/[.[\]]+/).some((segment) => FORBIDDEN_SEGMENTS.has(segment));
}

export function isWrapper(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    (Object.hasOwn(value, '$expr') || Object.hasOwn(value, '$bind') || Object.hasOwn(value, '$literal'))
  );
}

export function isPlainLiteralObject(value: unknown): value is JsonRecord {
  return isPlainObject(value) && !isWrapper(value);
}

export function sortedUnique(items: readonly string[]): string[] {
  return [...new Set(items)].sort();
}
