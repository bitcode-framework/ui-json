export const EXPRESSION_ERROR_CODES = [
  'EXPR_PATH_MISSING',
  'EXPR_PATH_UNAUTHORIZED',
  'EXPR_PATH_MALFORMED',
  'EXPR_OP_ARITY',
  'EXPR_OP_TYPE',
  'EXPR_OP_DIV_ZERO',
  'EXPR_CALL_UNKNOWN_FN',
  'EXPR_CALL_FN_PLATFORM',
  'EXPR_CALL_ARG_TYPE',
  'EXPR_LITERAL_INVALID',
  'EXPR_NODE_INVALID',
  'EXPR_DEPTH_EXCEEDED',
  'EXPR_STEP_BUDGET_EXCEEDED',
  'EXPR_CYCLE',
  'EXPR_TEXT_SYNTAX',
  'EXPR_TEXT_TOO_LONG',
  'EXPR_TEXT_LAMBDA_DEPTH',
  'EXPR_I18N_MESSAGE_INVALID',
  'EXPR_I18N_ARG_MISSING',
  'EXPR_I18N_ARG_TYPE',
  'EXPR_OBJECT_PATH_INVALID',
] as const;

export type ExpressionErrorCode = (typeof EXPRESSION_ERROR_CODES)[number];

const ERROR_CODE_SET: ReadonlySet<string> = new Set(EXPRESSION_ERROR_CODES);

export interface ExpressionError {
  code: ExpressionErrorCode;
  message: string;
  nodePath?: string;
  path?: string;
  suggestions?: string[];
}

export interface ExpressionErrorOptions {
  nodePath?: string;
  path?: string;
  suggestions?: string[];
}

export const EXPR_MAX_DEPTH = 64;
export const EXPR_MAX_STEPS = 10_000;

export function exprError(
  code: ExpressionErrorCode,
  message: string,
  options: ExpressionErrorOptions = {},
): ExpressionError {
  const error: ExpressionError = { code, message };
  if (options.nodePath !== undefined) error.nodePath = options.nodePath;
  if (options.path !== undefined) error.path = options.path;
  if (options.suggestions !== undefined) error.suggestions = options.suggestions;
  return error;
}

export function isExpressionError(value: unknown): value is ExpressionError {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.code === 'string' &&
    ERROR_CODE_SET.has(record.code) &&
    typeof record.message === 'string'
  );
}

export type DiagnosticSeverity = 'error' | 'warning';
export type DiagnosticSource =
  | 'language'
  | 'expression'
  | 'logic'
  | 'profile'
  | 'runtime'
  | 'style'
  | 'router'
  | 'form'
  | 'ssr'
  | 'codec'
  | 'manifest';

export interface Diagnostic {
  code: string;
  message: string;
  severity: DiagnosticSeverity;
  source?: DiagnosticSource;
  path?: string;
  nodePath?: string;
  suggestions?: string[];
}

export interface DiagnosticLiftOptions {
  severity?: DiagnosticSeverity;
  source?: DiagnosticSource;
  path?: string;
}

export function expressionErrorToDiagnostic(
  error: ExpressionError,
  options: DiagnosticLiftOptions = {},
): Diagnostic {
  const diagnostic: Diagnostic = {
    code: error.code,
    message: error.message,
    severity: options.severity ?? 'error',
    source: options.source ?? 'expression',
  };
  const path = options.path ?? error.path;
  if (path !== undefined) diagnostic.path = path;
  if (error.nodePath !== undefined) diagnostic.nodePath = error.nodePath;
  if (error.suggestions !== undefined && error.suggestions.length > 0) {
    diagnostic.suggestions = [...error.suggestions];
  }
  return diagnostic;
}
