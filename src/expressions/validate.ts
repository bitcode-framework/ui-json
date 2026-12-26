import { getUnknownNodeFields, isExpressionKind, isLiteralPrimitive, isRecord } from './ast.ts';
import { BUILTIN_FUNCTIONS, getBuiltinFunction } from './builtins/manifest.ts';
import { EXPR_MAX_DEPTH, exprError, type ExpressionError, type ExpressionErrorOptions } from './errors.ts';
import { isForbiddenFunctionName, SAFE_FN_NAME_RE, suggestFunctionNames } from './function-names.ts';
import { argLocation, branchLocation, fieldPathFor, nodeErrorPath, nodePathFor } from './node-path.ts';
import { arityError, isOperatorName } from './operators.ts';
import { parsePath } from './path.ts';
import type { ExpressionKind, ExpressionValidationResult, ValidateExpressionOptions } from './types.ts';

interface ValidationState {
  errors: ExpressionError[];
  warnings: ExpressionError[];
  platformFunctions: ReadonlySet<string>;
  allowedFunctions: ReadonlySet<string>;
  active: Set<object>;
}

export function validateExpression(
  expr: unknown,
  options: ValidateExpressionOptions = {},
): ExpressionValidationResult {
  const state: ValidationState = {
    errors: [],
    warnings: [],
    platformFunctions: new Set(options.platformFunctions ?? []),
    allowedFunctions: new Set(options.allowedFunctions ?? []),
    active: new Set<object>(),
  };
  validateNode(expr, '', 0, state);
  return { valid: state.errors.length === 0, errors: state.errors, warnings: state.warnings };
}

function nodeOptions(location: string, kind: ExpressionKind | undefined): ExpressionErrorOptions {
  const nodePath = nodeErrorPath(location, kind);
  return nodePath === undefined ? {} : { nodePath };
}

function locationOptions(location: string): ExpressionErrorOptions {
  return location === '' ? {} : { nodePath: location };
}

function validateNode(node: unknown, location: string, depth: number, state: ValidationState): void {
  const kindHint: ExpressionKind | undefined =
    isRecord(node) && isExpressionKind(node.kind) ? node.kind : undefined;

  if (depth > EXPR_MAX_DEPTH) {
    state.errors.push(
      exprError(
        'EXPR_DEPTH_EXCEEDED',
        `Expression nesting exceeds max depth ${String(EXPR_MAX_DEPTH)}.`,
        nodeOptions(location, kindHint),
      ),
    );
    return;
  }

  if (!isRecord(node)) {
    state.errors.push(
      exprError('EXPR_NODE_INVALID', 'Node must be an object.', locationOptions(location)),
    );
    return;
  }

  const rawKind: unknown = node.kind;
  if (typeof rawKind !== 'string') {
    state.errors.push(
      exprError('EXPR_NODE_INVALID', 'Node is missing a string `kind`.', locationOptions(location)),
    );
    return;
  }

  if (!isExpressionKind(rawKind)) {
    state.errors.push(
      exprError('EXPR_NODE_INVALID', `Unknown node kind '${rawKind}'.`, locationOptions(location)),
    );
    return;
  }

  if (state.active.has(node)) {
    state.errors.push(
      exprError(
        'EXPR_CYCLE',
        'Expression AST contains a cycle.',
        nodeOptions(location, rawKind),
      ),
    );
    return;
  }

  state.active.add(node);
  try {
    for (const field of getUnknownNodeFields(node, rawKind)) {
      state.errors.push(
        exprError(
          'EXPR_NODE_INVALID',
          `Unknown field '${field}' on '${rawKind}' node.`,
          { nodePath: fieldPathFor(location, rawKind, field) },
        ),
      );
    }

    switch (rawKind) {
      case 'literal':
        validateLiteral(node, location, state);
        return;
      case 'path':
        validatePath(node, location, state);
        return;
      case 'op':
        validateOp(node, location, depth, state);
        return;
      case 'call':
        validateCall(node, location, depth, state);
        return;
      case 'if':
        validateIf(node, location, depth, state);
        return;
    }
  } finally {
    state.active.delete(node);
  }
}

function validateLiteral(
  node: Record<string, unknown>,
  location: string,
  state: ValidationState,
): void {
  if (!Object.hasOwn(node, 'value') || !isLiteralPrimitive(node.value)) {
    state.errors.push(
      exprError('EXPR_LITERAL_INVALID', 'Literal value must be string | number | boolean | null.', {
        nodePath: fieldPathFor(location, 'literal', 'value'),
      }),
    );
  }
}

function validatePath(
  node: Record<string, unknown>,
  location: string,
  state: ValidationState,
): void {
  if (Object.hasOwn(node, 'optional') && typeof node.optional !== 'boolean') {
    state.errors.push(
      exprError('EXPR_NODE_INVALID', 'Path optional field must be a boolean.', {
        nodePath: fieldPathFor(location, 'path', 'optional'),
      }),
    );
  }
  const rawPath: unknown = node.path;
  const parsed = parsePath(rawPath);
  if (!parsed.ok) {
    const pathText = typeof rawPath === 'string' ? rawPath : String(rawPath);
    const options: ExpressionErrorOptions = { ...nodeOptions(location, 'path'), path: pathText };
    state.errors.push(exprError('EXPR_PATH_MALFORMED', parsed.message, options));
  }
}

function validateOp(
  node: Record<string, unknown>,
  location: string,
  depth: number,
  state: ValidationState,
): void {
  const rawOp: unknown = node.op;
  const opPath = nodePathFor(location, 'op');
  if (typeof rawOp !== 'string' || !isOperatorName(rawOp)) {
    state.errors.push(
      exprError('EXPR_OP_ARITY', `Unknown operator '${String(rawOp)}'.`, { nodePath: opPath }),
    );
    return;
  }
  const rawArgs: unknown = node.args;
  if (!Array.isArray(rawArgs)) {
    state.errors.push(
      exprError('EXPR_NODE_INVALID', `Operator '${rawOp}' args must be an array.`, {
        nodePath: fieldPathFor(location, 'op', 'args'),
      }),
    );
    return;
  }
  const message = arityError(rawOp, rawArgs.length);
  if (message !== null) {
    state.errors.push(exprError('EXPR_OP_ARITY', message, { nodePath: opPath }));
  }
  for (let i = 0; i < rawArgs.length; i += 1) {
    validateNode(rawArgs[i], argLocation(location, 'op', i), depth + 1, state);
  }
}

function validateCall(
  node: Record<string, unknown>,
  location: string,
  depth: number,
  state: ValidationState,
): void {
  const fnField = fieldPathFor(location, 'call', 'fn');
  const rawFn: unknown = node.fn;
  if (typeof rawFn !== 'string' || rawFn.length === 0) {
    state.errors.push(
      exprError('EXPR_NODE_INVALID', 'call.fn must be a non-empty string.', { nodePath: fnField }),
    );
    return;
  }
  if (!SAFE_FN_NAME_RE.test(rawFn)) {
    state.errors.push(
      exprError('EXPR_NODE_INVALID', `Malformed function name '${rawFn}'.`, { nodePath: fnField }),
    );
    return;
  }
  if (isForbiddenFunctionName(rawFn)) {
    state.errors.push(
      exprError('EXPR_CALL_UNKNOWN_FN', `Unsafe/forbidden function name '${rawFn}'.`, {
        nodePath: fnField,
      }),
    );
    return;
  }
  const rawArgs: unknown = node.args;
  if (!Array.isArray(rawArgs)) {
    state.errors.push(
      exprError('EXPR_NODE_INVALID', 'call.args must be an array.', {
        nodePath: fieldPathFor(location, 'call', 'args'),
      }),
    );
    return;
  }
  if (getBuiltinFunction(rawFn) === undefined && !state.allowedFunctions.has(rawFn)) {
    if (state.platformFunctions.has(rawFn)) {
      state.errors.push(
        exprError(
          'EXPR_CALL_FN_PLATFORM',
          `Function '${rawFn}' is host/platform-only and cannot be called from a document.`,
          { nodePath: fnField },
        ),
      );
    } else {
      const candidates = [
        ...BUILTIN_FUNCTIONS.map((spec) => spec.name),
        ...state.platformFunctions,
      ];
      const suggestions = suggestFunctionNames(rawFn, candidates);
      const options: ExpressionErrorOptions = { nodePath: fnField };
      if (suggestions.length > 0) options.suggestions = suggestions;
      state.errors.push(
        exprError('EXPR_CALL_UNKNOWN_FN', `Unknown function '${rawFn}'.`, options),
      );
    }
  }
  for (let i = 0; i < rawArgs.length; i += 1) {
    validateNode(rawArgs[i], argLocation(location, 'call', i), depth + 1, state);
  }
}

function validateIf(
  node: Record<string, unknown>,
  location: string,
  depth: number,
  state: ValidationState,
): void {
  validateNode(node.test, branchLocation(location, 'if', 'test'), depth + 1, state);
  validateNode(node.then, branchLocation(location, 'if', 'then'), depth + 1, state);
  validateNode(node.else, branchLocation(location, 'if', 'else'), depth + 1, state);
}
