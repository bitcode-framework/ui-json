export {
  EXPRESSION_ERROR_CODES,
  EXPR_MAX_DEPTH,
  EXPR_MAX_STEPS,
  exprError,
  isExpressionError,
  expressionErrorToDiagnostic,
} from './errors.ts';
export type {
  ExpressionErrorCode,
  ExpressionError,
  ExpressionErrorOptions,
  DiagnosticSeverity,
  DiagnosticSource,
  Diagnostic,
  DiagnosticLiftOptions,
} from './errors.ts';

export {
  NODE_FIELDS,
  isRecord,
  isExpressionKind,
  isExpressionNode,
  getUnknownNodeFields,
  isLiteralPrimitive,
  deepEqual,
} from './ast.ts';

export { OPERATOR_SPECS, OPERATOR_NAMES, getOperatorSpec, isOperatorName, arityError } from './operators.ts';
export type { OperatorFamily, OperatorSpec } from './operators.ts';

export {
  PATH_ROOTS,
  INDEX_SIGILS,
  FORBIDDEN_SEGMENTS,
  parsePath,
  isValidPath,
  canonicalPath,
} from './path.ts';
export type { PathAccessor, ParsedPath, PathParseResult } from './path.ts';

export {
  SCOPE_ROOTS,
  SIGIL_ROOTS,
  hasOwn,
  isScopeRoot,
  isSigilRoot,
  normalizeScope,
  scopeRootValue,
  lookupSigil,
} from './scope.ts';
export type { NormalizedScope, SigilLookupResult } from './scope.ts';

export { authorizePathAccess, buildPermissionFilteredScope, denyReasonForRoot } from './permission.ts';
export type { DenyReason, PathAuthorizationResult, GatedNamespace } from './permission.ts';

export {
  BUILTIN_FUNCTIONS,
  BUILTIN_FUNCTION_NAMES,
  isBuiltinFunction,
  getBuiltinFunction,
} from './builtins/manifest.ts';
export type {
  BuiltinNamespace,
  BuiltinTimezone,
  BuiltinLocale,
  BuiltinFunctionSpec,
} from './builtins/manifest.ts';

export {
  BUILTIN_IMPLEMENTATIONS,
  getBuiltinImplementation,
  normalizeHostIsoString,
} from './builtins/impl.ts';
export type { BuiltinImpl } from './builtins/impl.ts';

export { validateExpression } from './validate.ts';
export { evaluateExpression } from './evaluate.ts';
export { parseExpressionText, TEXT_EXPRESSION_MAX_LENGTH } from './text.ts';
export type { ParseExpressionTextOptions } from './text.ts';
export { serializeExpression, deserializeExpression, parseExpression } from './serialize.ts';
export {
  PORTABLE_EXPRESSION_SCHEMA_VERSION,
  isLegacyEnvelope,
  unwrapLegacyEnvelope,
  unwrapLegacyExpression,
} from './legacy.ts';

export type {
  LiteralValue,
  LiteralNode,
  PathNode,
  OpNode,
  CallNode,
  IfNode,
  Expression,
  ExpressionKind,
  ScopeRoot,
  SigilRoot,
  PathRoot,
  IndexSigil,
  Allowlist,
  PermissionSnapshot,
  ExpressionScope,
  NestedBindings,
  EvaluateHost,
  ValidateExpressionOptions,
  ExpressionValidationResult,
  LambdaBinding,
  BuiltinCallContext,
} from './types.ts';
