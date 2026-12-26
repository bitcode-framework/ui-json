import type { Diagnostic, ExpressionError } from '../expressions/errors.ts';
import { expressionErrorToDiagnostic, isExpressionError } from '../expressions/errors.ts';
import { parseExpressionText } from '../expressions/text.ts';
import type { Expression } from '../expressions/types.ts';
import { validateExpression } from '../expressions/validate.ts';
import { isPlainObject, makeDiagnostic, type JsonRecord } from '../validation/common.ts';

export type CompiledValue =
  | { kind: 'literal'; value: unknown }
  | { kind: 'expr'; ast: Expression }
  | { kind: 'bind'; path: string }
  | { kind: 'object'; value: Record<string, CompiledValue> }
  | { kind: 'array'; items: CompiledValue[] };

export interface CompileValueResult {
  value: CompiledValue;
  diagnostics: Diagnostic[];
}

const WRAPPER_KEYS = ['$expr', '$bind', '$literal'] as const;
const BIND_PATH_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[[^\]]+\])*$/;

export function isValueWrapper(value: unknown): value is JsonRecord {
  return (
    isPlainObject(value) &&
    (Object.hasOwn(value, '$expr') || Object.hasOwn(value, '$bind') || Object.hasOwn(value, '$literal'))
  );
}

export function wrapperKeys(value: JsonRecord): string[] {
  return WRAPPER_KEYS.filter((key) => Object.hasOwn(value, key));
}

export function isJsonValue(value: unknown): boolean {
  if (value === null) return true;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return true;
  if (kind === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item));
  if (isPlainObject(value)) return Object.values(value).every((item) => isJsonValue(item));
  return false;
}

export function cloneJson<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneJson(item)) as unknown as T;
  if (isPlainObject(value)) {
    const out: JsonRecord = {};
    for (const [key, child] of Object.entries(value)) out[key] = cloneJson(child);
    return out as unknown as T;
  }
  return value;
}

export interface CanonicalExpressionResult {
  ast: Expression | null;
  diagnostics: Diagnostic[];
}

export interface CanonicalizeOptions {
  /** Call names that are not platform builtins but resolve to document logic (computed/handler exports). */
  allowedFunctions?: ReadonlySet<string>;
}

const UNKNOWN_FN_RE = /^Unknown function '([^']+)'\.$/;

function filterAllowedFunctions(
  errors: readonly ExpressionError[],
  allowedFunctions: ReadonlySet<string> | undefined,
): ExpressionError[] {
  if (allowedFunctions === undefined || allowedFunctions.size === 0) return [...errors];
  return errors.filter((error) => {
    if (error.code !== 'EXPR_CALL_UNKNOWN_FN') return true;
    const match = UNKNOWN_FN_RE.exec(error.message);
    return match === null || !allowedFunctions.has(match[1]);
  });
}

/** Canonicalizes expression text or validates a canonical AST without executing it. */
export function canonicalizeExpression(
  raw: unknown,
  path: string,
  options: CanonicalizeOptions = {},
): CanonicalExpressionResult {
  const diagnostics: Diagnostic[] = [];
  if (typeof raw === 'string') {
    let ast: Expression;
    try {
      ast = parseExpressionText(raw);
    } catch (error) {
      if (isExpressionError(error)) {
        diagnostics.push(expressionErrorToDiagnostic(error, { path }));
      } else {
        const message = error instanceof Error ? error.message : String(error);
        diagnostics.push(makeDiagnostic('EXPR_TEXT_SYNTAX', path, message));
      }
      return { ast: null, diagnostics };
    }
    const validation = validateExpression(ast);
    if (!validation.valid) {
      const remaining = filterAllowedFunctions(validation.errors, options.allowedFunctions);
      if (remaining.length > 0) {
        for (const issue of remaining) {
          diagnostics.push(expressionErrorToDiagnostic(issue, { path }));
        }
        return { ast: null, diagnostics };
      }
    }
    return { ast: ast as unknown as Expression, diagnostics };
  }
  if (isPlainObject(raw)) {
    const validation = validateExpression(raw);
    if (!validation.valid) {
      const remaining = filterAllowedFunctions(validation.errors, options.allowedFunctions);
      if (remaining.length > 0) {
        for (const issue of remaining) {
          diagnostics.push(expressionErrorToDiagnostic(issue, { path }));
        }
        return { ast: null, diagnostics };
      }
    }
    return { ast: raw as unknown as Expression, diagnostics };
  }
  diagnostics.push(makeDiagnostic('UI_SCHEMA_INVALID', path, 'Expression must be expression text or a canonical AST.'));
  return { ast: null, diagnostics };
}

/** Compiles a value-or-expression document position into a canonical `CompiledValue`. */
export function compileValue(
  raw: unknown,
  path: string,
  options: CanonicalizeOptions = {},
): CompileValueResult {
  const diagnostics: Diagnostic[] = [];
  const fail = (): CompiledValue => ({ kind: 'literal', value: null });
  if (isPlainObject(raw) && isValueWrapper(raw)) {
    const keys = wrapperKeys(raw);
    if (keys.length > 1) {
      diagnostics.push(
        makeDiagnostic('UI_VALUE_WRAPPER_CONFLICT', path, `Value wrapper declares multiple kinds (${keys.join(', ')}).`),
      );
      return { value: fail(), diagnostics };
    }
    for (const key of Object.keys(raw)) {
      if (!WRAPPER_KEYS.includes(key as (typeof WRAPPER_KEYS)[number])) {
        diagnostics.push(makeDiagnostic('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown value wrapper field '${key}'.`));
      }
    }
    if (Object.hasOwn(raw, '$expr')) {
      const compiled = canonicalizeExpression(raw.$expr, `${path}.$expr`, options);
      diagnostics.push(...compiled.diagnostics);
      if (compiled.ast === null) return { value: fail(), diagnostics };
      return { value: { kind: 'expr', ast: compiled.ast }, diagnostics };
    }
    if (Object.hasOwn(raw, '$bind')) {
      const bind = raw.$bind;
      if (typeof bind !== 'string' || !BIND_PATH_RE.test(bind)) {
        diagnostics.push(makeDiagnostic('UI_BIND_INVALID', `${path}.$bind`, 'Binding must be a writable path string.'));
        return { value: fail(), diagnostics };
      }
      return { value: { kind: 'bind', path: bind }, diagnostics };
    }
    const literal = raw.$literal;
    if (!isJsonValue(literal)) {
      diagnostics.push(makeDiagnostic('UI_SCHEMA_INVALID', `${path}.$literal`, '$literal must be a JSON value.'));
      return { value: fail(), diagnostics };
    }
    return { value: { kind: 'literal', value: cloneJson(literal) }, diagnostics };
  }
  if (Array.isArray(raw)) {
    const items: CompiledValue[] = [];
    raw.forEach((item, index) => {
      const compiled = compileValue(item, `${path}[${index}]`, options);
      diagnostics.push(...compiled.diagnostics);
      items.push(compiled.value);
    });
    return { value: { kind: 'array', items }, diagnostics };
  }
  if (isPlainObject(raw)) {
    const entries: Record<string, CompiledValue> = {};
    for (const [key, child] of Object.entries(raw)) {
      const compiled = compileValue(child, `${path}.${key}`, options);
      diagnostics.push(...compiled.diagnostics);
      entries[key] = compiled.value;
    }
    return { value: { kind: 'object', value: entries }, diagnostics };
  }
  if (!isJsonValue(raw)) {
    diagnostics.push(makeDiagnostic('UI_SCHEMA_INVALID', path, 'Value must be a JSON value or a value wrapper.'));
    return { value: fail(), diagnostics };
  }
  return { value: { kind: 'literal', value: raw }, diagnostics };
}
