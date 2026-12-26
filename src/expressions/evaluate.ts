import { deepEqual, isExpressionKind, isLiteralPrimitive, isRecord } from './ast.ts';
import { defaultPluralCategory } from './builtins/i18n.ts';
import { getBuiltinImplementation, normalizeHostIsoString } from './builtins/impl.ts';
import { BUILTIN_FUNCTIONS } from './builtins/manifest.ts';
import {
  EXPR_MAX_DEPTH,
  EXPR_MAX_STEPS,
  exprError,
  isExpressionError,
  type Diagnostic,
  type ExpressionError,
  type ExpressionErrorCode,
  type ExpressionErrorOptions,
} from './errors.ts';
import { isForbiddenFunctionName, SAFE_FN_NAME_RE, suggestFunctionNames } from './function-names.ts';
import { argLocation, branchLocation, fieldPathFor, nodeErrorPath, nodePathFor } from './node-path.ts';
import { arityError, isOperatorName } from './operators.ts';
import { authorizePathAccess } from './permission.ts';
import { canonicalPath, parsePath, type PathAccessor, type ParsedPath } from './path.ts';
import { isScopeRoot, lookupSigil } from './scope.ts';
import type {
  BuiltinCallContext,
  EvaluateHost,
  ExpressionKind,
  ExpressionScope,
  LambdaBinding,
  NestedBindings,
  PermissionSnapshot,
  ScopeRoot,
} from './types.ts';
import { validateExpression } from './validate.ts';

interface Budget {
  steps: number;
  active: Set<object>;
}

interface EvalScope {
  raw: ExpressionScope;
  values: unknown;
  meta: unknown;
  data: unknown;
  services: unknown;
  permissions: PermissionSnapshot | null | undefined;
  permissionsView: unknown;
  args: unknown;
  argsRecord: Record<string, unknown>;
}

function createEvalScope(scope: ExpressionScope | null | undefined): EvalScope {
  const source: ExpressionScope = scope ?? {};
  const permissions = source.permissions;
  const permissionsView = isRecord(permissions) ? permissions : {};
  const args = source.args ?? {};
  const argsRecord = isRecord(args) ? args : {};
  return {
    raw: source,
    values: source.values ?? {},
    meta: source.meta ?? {},
    data: source.data ?? {},
    services: source.services ?? {},
    permissions,
    permissionsView,
    args,
    argsRecord,
  };
}

function rootValue(root: ScopeRoot, scope: EvalScope): unknown {
  switch (root) {
    case 'values':
      return scope.values;
    case 'meta':
      return scope.meta;
    case 'data':
      return scope.data;
    case 'services':
      return scope.services;
    case 'permissions':
      return scope.permissionsView;
    case 'args':
      return scope.args;
  }
}

const LEGACY_LAMBDA_REFERENCE_PATHS: ReadonlySet<string> = new Set([
  'args.fn',
  'args.outer',
  'args.inner',
]);

function isLegacyLambdaReference(node: unknown): boolean {
  if (!isRecord(node) || node.kind !== 'path' || typeof node.path !== 'string') return false;
  return LEGACY_LAMBDA_REFERENCE_PATHS.has(node.path);
}

const HIGHER_ORDER_LAMBDA_FNS: ReadonlySet<string> = new Set([
  'array.map',
  'array.filter',
  'array.find',
  'array.reduce',
  'array.sort',
]);

function isNumberValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length === 0;
  return false;
}

class LambdaFailure {
  readonly error: ExpressionError;

  constructor(error: ExpressionError) {
    this.error = error;
  }
}

class Evaluation {
  private readonly host: EvaluateHost;
  private readonly budget: Budget;
  private readonly platformFunctions: ReadonlySet<string>;
  private readonly locale: string;

  constructor(host: EvaluateHost, budget: Budget) {
    this.host = host;
    this.budget = budget;
    this.platformFunctions = new Set(host.platformFunctions ?? []);
    this.locale = typeof host.locale === 'string' ? host.locale : 'en';
  }

  run(expr: unknown, scope: ExpressionScope): unknown {
    return this.evalNode(expr, createEvalScope(scope), '', 0);
  }

  private derive(host: EvaluateHost): Evaluation {
    return new Evaluation(host, this.budget);
  }

  private evalNode(node: unknown, scope: EvalScope, location: string, depth: number): unknown {
    const record = isRecord(node) ? node : undefined;
    const rawKind: unknown = record === undefined ? undefined : record.kind;
    const kind: ExpressionKind | undefined = isExpressionKind(rawKind) ? rawKind : undefined;
    const nodeOptions = (): ExpressionErrorOptions => {
      const nodePath = nodeErrorPath(location, kind);
      return nodePath === undefined ? {} : { nodePath };
    };

    if (depth > EXPR_MAX_DEPTH) {
      throw exprError(
        'EXPR_DEPTH_EXCEEDED',
        `Expression nesting exceeds max depth ${String(EXPR_MAX_DEPTH)}.`,
        nodeOptions(),
      );
    }
    this.budget.steps += 1;
    if (this.budget.steps > EXPR_MAX_STEPS) {
      throw exprError(
        'EXPR_STEP_BUDGET_EXCEEDED',
        `Expression evaluation exceeded step budget ${String(EXPR_MAX_STEPS)}.`,
        nodeOptions(),
      );
    }
    if (record === undefined) {
      throw exprError(
        'EXPR_NODE_INVALID',
        'Node must be an object.',
        location === '' ? {} : { nodePath: location },
      );
    }
    if (kind === undefined) {
      throw exprError(
        'EXPR_NODE_INVALID',
        `Unknown node kind '${String(rawKind)}'.`,
        location === '' ? {} : { nodePath: location },
      );
    }
    if (this.budget.active.has(record)) {
      throw exprError('EXPR_CYCLE', 'Expression AST contains a cycle.', nodeOptions());
    }
    this.budget.active.add(record);
    try {
      switch (kind) {
        case 'literal':
          return this.evalLiteral(record, location);
        case 'path':
          return this.evalPath(record, scope, location);
        case 'op':
          return this.evalOp(record, scope, location, depth);
        case 'call':
          return this.evalCall(record, scope, location, depth);
        case 'if':
          return this.evalIf(record, scope, location, depth);
      }
    } finally {
      this.budget.active.delete(record);
    }
    throw exprError('EXPR_NODE_INVALID', `Unknown node kind '${String(rawKind)}'.`, nodeOptions());
  }

  private evalLiteral(node: Record<string, unknown>, location: string): unknown {
    const value = node.value;
    if (Object.hasOwn(node, 'value') && isLiteralPrimitive(value)) return value;
    throw exprError(
      'EXPR_LITERAL_INVALID',
      'Literal value must be string | number | boolean | null.',
      { nodePath: fieldPathFor(location, 'literal', 'value') },
    );
  }

  private pathError(
    code: ExpressionErrorCode,
    message: string,
    location: string,
    path: string,
  ): ExpressionError {
    const options: ExpressionErrorOptions = { path };
    const nodePath = nodeErrorPath(location, 'path');
    if (nodePath !== undefined) options.nodePath = nodePath;
    return exprError(code, message, options);
  }

  private missingPath(canonical: string, location: string): ExpressionError {
    return this.pathError(
      'EXPR_PATH_MISSING',
      `Path '${canonical}' did not resolve.`,
      location,
      canonical,
    );
  }

  private evalPath(node: Record<string, unknown>, scope: EvalScope, location: string): unknown {
    const rawPath = node.path;
    if (typeof rawPath !== 'string') {
      throw this.pathError('EXPR_PATH_MALFORMED', 'Path must be a string.', location, String(rawPath));
    }
    const parsedResult = parsePath(rawPath);
    if (!parsedResult.ok) {
      throw this.pathError('EXPR_PATH_MALFORMED', parsedResult.message, location, rawPath);
    }
    const parsed: ParsedPath = parsedResult.parsed;
    const canonical = canonicalPath(parsed);
    const authorization = authorizePathAccess(parsed.root, parsed.accessors[0], scope.permissions);
    if (!authorization.allowed) {
      throw this.pathError(
        'EXPR_PATH_UNAUTHORIZED',
        `Path '${canonical}' is not authorized.`,
        location,
        canonical,
      );
    }
    const optional = node.optional === true;
    let current: unknown;
    if (isScopeRoot(parsed.root)) {
      current = rootValue(parsed.root, scope);
    } else {
      const lookup = lookupSigil(parsed.root, scope.raw, this.host.nested);
      if (!lookup.found) {
        if (optional) return null;
        throw this.missingPath(canonical, location);
      }
      current = lookup.value;
    }
    for (const accessor of parsed.accessors) {
      const stepped = this.stepAccessor(current, accessor, scope);
      if (!stepped.found) {
        if (optional) return null;
        throw this.missingPath(canonical, location);
      }
      current = stepped.value;
    }
    return current;
  }

  private stepAccessor(
    current: unknown,
    accessor: PathAccessor,
    scope: EvalScope,
  ): { found: boolean; value?: unknown } {
    if (current === null || current === undefined) return { found: false };
    if (accessor.kind === 'property') {
      if (!isRecord(current)) return { found: false };
      if (!Object.hasOwn(current, accessor.name)) return { found: false };
      return { found: true, value: current[accessor.name] };
    }
    let index: number;
    if (typeof accessor.value === 'number') {
      index = accessor.value;
    } else {
      const lookup = lookupSigil(accessor.value, scope.raw, this.host.nested);
      if (!lookup.found) return { found: false };
      const resolved = lookup.value;
      if (typeof resolved !== 'number' || !Number.isInteger(resolved) || resolved < 0) {
        return { found: false };
      }
      index = resolved;
    }
    if (!Array.isArray(current) || index >= current.length) return { found: false };
    return { found: true, value: current[index] };
  }

  private evalIf(
    node: Record<string, unknown>,
    scope: EvalScope,
    location: string,
    depth: number,
  ): unknown {
    const testLocation = branchLocation(location, 'if', 'test');
    const test = this.evalNode(node.test, scope, testLocation, depth + 1);
    if (typeof test !== 'boolean') {
      throw exprError('EXPR_OP_TYPE', "'if' test must evaluate to a boolean.", {
        nodePath: testLocation,
      });
    }
    if (test) {
      return this.evalNode(node.then, scope, branchLocation(location, 'if', 'then'), depth + 1);
    }
    return this.evalNode(node.else, scope, branchLocation(location, 'if', 'else'), depth + 1);
  }

  private evalOp(
    node: Record<string, unknown>,
    scope: EvalScope,
    location: string,
    depth: number,
  ): unknown {
    const rawOp: unknown = node.op;
    const opPath = nodePathFor(location, 'op');
    if (typeof rawOp !== 'string' || !isOperatorName(rawOp)) {
      throw exprError('EXPR_OP_ARITY', `Unknown operator '${String(rawOp)}'.`, { nodePath: opPath });
    }
    const rawArgs: unknown = node.args;
    if (!Array.isArray(rawArgs)) {
      throw exprError('EXPR_NODE_INVALID', `Operator '${rawOp}' args must be an array.`, {
        nodePath: fieldPathFor(location, 'op', 'args'),
      });
    }
    const arityMessage = arityError(rawOp, rawArgs.length);
    if (arityMessage !== null) {
      throw exprError('EXPR_OP_ARITY', arityMessage, { nodePath: opPath });
    }
    const argNodes = rawArgs;
    const evalArg = (index: number): unknown =>
      this.evalNode(argNodes[index], scope, argLocation(location, 'op', index), depth + 1);
    const operandPath = (index: number): string => {
      const arg = argNodes[index];
      const argLoc = argLocation(location, 'op', index);
      return isRecord(arg) && isExpressionKind(arg.kind) ? nodePathFor(argLoc, arg.kind) : argLoc;
    };
    const typeError = (message: string, index: number): ExpressionError =>
      exprError('EXPR_OP_TYPE', message, { nodePath: operandPath(index) });

    if (rawOp === 'and' || rawOp === 'or') {
      const stopOn = rawOp === 'or';
      for (let i = 0; i < argNodes.length; i += 1) {
        const value = evalArg(i);
        if (typeof value !== 'boolean') {
          throw typeError(`Operator '${rawOp}' operand ${i} must be a boolean.`, i);
        }
        if (value === stopOn) return stopOn;
      }
      return !stopOn;
    }

    if (rawOp === 'coalesce') {
      for (let i = 0; i < argNodes.length; i += 1) {
        const value = evalArg(i);
        if (value !== null && value !== undefined) return value;
      }
      return null;
    }

    const values: unknown[] = [];
    for (let i = 0; i < argNodes.length; i += 1) values.push(evalArg(i));

    switch (rawOp) {
      case 'eq':
      case 'ne': {
        const first = values[0];
        const second = values[1];
        if (first === null || first === undefined) {
          throw typeError(`Operator '${rawOp}' cannot compare null; use coalesce or isEmpty.`, 0);
        }
        if (second === null || second === undefined) {
          throw typeError(`Operator '${rawOp}' cannot compare null; use coalesce or isEmpty.`, 1);
        }
        const equal = deepEqual(first, second);
        return rawOp === 'eq' ? equal : !equal;
      }
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte': {
        const first = values[0];
        const second = values[1];
        if (!isNumberValue(first)) {
          throw typeError(`Operator '${rawOp}' operand 0 must be a number.`, 0);
        }
        if (!isNumberValue(second)) {
          throw typeError(`Operator '${rawOp}' operand 1 must be a number.`, 1);
        }
        if (rawOp === 'gt') return first > second;
        if (rawOp === 'gte') return first >= second;
        if (rawOp === 'lt') return first < second;
        return first <= second;
      }
      case 'not': {
        const value = values[0];
        if (typeof value !== 'boolean') {
          throw typeError("Operator 'not' operand must be a boolean.", 0);
        }
        return !value;
      }
      case 'neg': {
        const value = values[0];
        if (!isNumberValue(value)) {
          throw typeError("Operator 'neg' operand must be a number.", 0);
        }
        const result = -value;
        if (!Number.isFinite(result)) {
          throw exprError('EXPR_OP_TYPE', "Operator 'neg' result is not a finite number.", {
            nodePath: opPath,
          });
        }
        return result;
      }
      case 'add':
      case 'sub':
      case 'mul':
      case 'div':
      case 'mod': {
        const first = values[0];
        const second = values[1];
        if (!isNumberValue(first)) {
          throw typeError(`Operator '${rawOp}' operand 0 must be a number.`, 0);
        }
        if (!isNumberValue(second)) {
          throw typeError(`Operator '${rawOp}' operand 1 must be a number.`, 1);
        }
        if ((rawOp === 'div' || rawOp === 'mod') && second === 0) {
          throw exprError('EXPR_OP_DIV_ZERO', `Operator '${rawOp}' cannot divide by zero.`, {
            nodePath: operandPath(1),
          });
        }
        const result =
          rawOp === 'add'
            ? first + second
            : rawOp === 'sub'
              ? first - second
              : rawOp === 'mul'
                ? first * second
                : rawOp === 'div'
                  ? first / second
                  : first % second;
        if (!Number.isFinite(result)) {
          throw exprError(
            'EXPR_OP_TYPE',
            `Operator '${rawOp}' result is not a finite number.`,
            { nodePath: opPath },
          );
        }
        return result;
      }
      case 'sum':
      case 'count':
      case 'min':
      case 'max':
      case 'avg': {
        const lists: unknown[][] = [];
        for (let i = 0; i < values.length; i += 1) {
          const value = values[i];
          if (!Array.isArray(value)) {
            throw typeError(`Operator '${rawOp}' operand ${i} must be a list.`, i);
          }
          lists.push(value);
        }
        if (rawOp === 'count') {
          let total = 0;
          for (const list of lists) total += list.length;
          return total;
        }
        if (rawOp === 'sum') {
          let total = 0;
          for (let i = 0; i < lists.length; i += 1) {
            const list = lists[i];
            if (list === undefined) continue;
            for (const item of list) {
              if (!isNumberValue(item)) {
                throw typeError("Operator 'sum' list contains a non-number element.", i);
              }
              total += item;
            }
          }
          if (!Number.isFinite(total)) {
            throw exprError(
              'EXPR_OP_TYPE',
              "Operator 'sum' result is not a finite number.",
              { nodePath: opPath },
            );
          }
          return total;
        }
        const numbers: number[] = [];
        for (let i = 0; i < lists.length; i += 1) {
          const list = lists[i];
          if (list === undefined) continue;
          for (const item of list) {
            if (!isNumberValue(item)) {
              throw typeError(`Operator '${rawOp}' list contains a non-number element.`, i);
            }
            numbers.push(item);
          }
        }
        if (numbers.length === 0) {
          throw typeError(`Operator '${rawOp}' cannot aggregate an empty list.`, 0);
        }
        let result: number;
        if (rawOp === 'min') {
          result = Math.min(...numbers);
        } else if (rawOp === 'max') {
          result = Math.max(...numbers);
        } else {
          let total = 0;
          for (const number of numbers) total += number;
          result = total / numbers.length;
        }
        if (!Number.isFinite(result)) {
          throw exprError(
            'EXPR_OP_TYPE',
            `Operator '${rawOp}' result is not a finite number.`,
            { nodePath: opPath },
          );
        }
        return result;
      }
      case 'concat': {
        if (values.length === 0) return '';
        const allStrings = values.every((value) => typeof value === 'string');
        if (allStrings) {
          let out = '';
          for (const value of values) {
            if (typeof value === 'string') out += value;
          }
          return out;
        }
        const allLists = values.every((value) => Array.isArray(value));
        if (allLists) {
          const out: unknown[] = [];
          for (const value of values) {
            if (Array.isArray(value)) {
              for (const item of value) out.push(item);
            }
          }
          return out;
        }
        throw exprError(
          'EXPR_OP_TYPE',
          "Operator 'concat' requires all string or all list operands (no coercion).",
          { nodePath: opPath },
        );
      }
      case 'contains': {
        const haystack = values[0];
        const needle = values[1];
        if (typeof haystack === 'string') {
          if (typeof needle !== 'string') {
            throw typeError(
              "Operator 'contains' needle must be a string when haystack is a string.",
              1,
            );
          }
          return haystack.includes(needle);
        }
        if (Array.isArray(haystack)) {
          return haystack.some((item) => deepEqual(item, needle));
        }
        throw typeError("Operator 'contains' haystack must be a string or a list.", 0);
      }
      case 'startsWith':
      case 'endsWith': {
        const haystack = values[0];
        const needle = values[1];
        if (typeof haystack !== 'string') {
          throw typeError(`Operator '${rawOp}' haystack must be a string.`, 0);
        }
        if (typeof needle !== 'string') {
          throw typeError(`Operator '${rawOp}' needle must be a string.`, 1);
        }
        return rawOp === 'startsWith' ? haystack.startsWith(needle) : haystack.endsWith(needle);
      }
      case 'isEmpty':
      case 'isNotEmpty': {
        const empty = isEmptyValue(values[0]);
        return rawOp === 'isEmpty' ? empty : !empty;
      }
    }
    throw exprError('EXPR_OP_ARITY', `Unknown operator '${rawOp}'.`, { nodePath: opPath });
  }

  private evalCall(
    node: Record<string, unknown>,
    scope: EvalScope,
    location: string,
    depth: number,
  ): unknown {
    const self = nodePathFor(location, 'call');
    const fnField = fieldPathFor(location, 'call', 'fn');
    const rawFn: unknown = node.fn;
    if (typeof rawFn !== 'string' || rawFn.length === 0) {
      throw exprError('EXPR_NODE_INVALID', 'call.fn must be a non-empty string.', {
        nodePath: fnField,
      });
    }
    if (!SAFE_FN_NAME_RE.test(rawFn)) {
      throw exprError('EXPR_NODE_INVALID', `Malformed function name '${rawFn}'.`, {
        nodePath: fnField,
      });
    }
    if (isForbiddenFunctionName(rawFn)) {
      throw exprError('EXPR_CALL_UNKNOWN_FN', `Unsafe/forbidden function name '${rawFn}'.`, {
        nodePath: fnField,
      });
    }
    const rawArgs: unknown = node.args;
    if (!Array.isArray(rawArgs)) {
      throw exprError('EXPR_NODE_INVALID', 'call.args must be an array.', {
        nodePath: fieldPathFor(location, 'call', 'args'),
      });
    }
    const impl = getBuiltinImplementation(rawFn);
    const logicHook =
      impl === undefined
        ? (this.host.functions?.[rawFn] as ((call: { args: readonly unknown[]; scope: ExpressionScope }) => unknown) | undefined)
        : undefined;
    if (impl === undefined && logicHook !== undefined) {
      const hookArgs: unknown[] = [];
      for (let i = 0; i < rawArgs.length; i += 1) {
        hookArgs.push(this.evalNode(rawArgs[i], scope, argLocation(location, 'call', i), depth + 1));
      }
      try {
        return logicHook({ args: hookArgs, scope: scope.raw });
      } catch (error) {
        if (isExpressionError(error)) {
          if (error.nodePath !== undefined) throw error;
          throw { ...error, nodePath: self };
        }
        const message = error instanceof Error ? error.message : String(error);
        throw exprError('EXPR_CALL_ARG_TYPE', `${rawFn} failed: ${message}`, { nodePath: self });
      }
    }
    if (impl === undefined) {
      if (this.platformFunctions.has(rawFn)) {
        throw exprError(
          'EXPR_CALL_FN_PLATFORM',
          `Function '${rawFn}' is host/platform-only and cannot be called from a document.`,
          { nodePath: fnField },
        );
      }
      const candidates = [
        ...BUILTIN_FUNCTIONS.map((spec) => spec.name),
        ...this.platformFunctions,
      ];
      const suggestions = suggestFunctionNames(rawFn, candidates);
      const options: ExpressionErrorOptions = { nodePath: fnField };
      if (suggestions.length > 0) options.suggestions = suggestions;
      throw exprError('EXPR_CALL_UNKNOWN_FN', `Unknown function '${rawFn}'.`, options);
    }
    const values: unknown[] = [];
    for (let i = 0; i < rawArgs.length; i += 1) {
      if (i === 1 && HIGHER_ORDER_LAMBDA_FNS.has(rawFn)) {
        if (isLegacyLambdaReference(rawArgs[i])) {
          values.push(this.evalNode(rawArgs[i], scope, argLocation(location, 'call', i), depth + 1));
          continue;
        }
        values.push(rawArgs[i]);
        continue;
      }
      values.push(this.evalNode(rawArgs[i], scope, argLocation(location, 'call', i), depth + 1));
    }
    const metaRecord = isRecord(scope.meta) ? scope.meta : undefined;
    const metaLocale =
      metaRecord !== undefined && typeof metaRecord.locale === 'string'
        ? metaRecord.locale
        : undefined;
    const ctx: BuiltinCallContext = {
      validateLambda: (lambda) => this.assertValidLambda(lambda),
      invokeLambda: (lambda, binding) => this.invokeLambda(lambda, binding, scope, depth + 1),
      nowIso: () => this.nowIso(),
      defaultLocale: () => this.locale,
      metaLocale: () => metaLocale,
      i18nCatalog: () => this.host.i18nCatalog,
      pluralCategory: (locale, count) => {
        const rules = this.host.i18nPluralRules;
        if (typeof rules === 'function') {
          try {
            const result = rules(locale, count);
            if (typeof result === 'string') return result;
          } catch {
            return defaultPluralCategory(locale, count);
          }
        }
        return defaultPluralCategory(locale, count);
      },
      emitDiagnostic: (diagnostic: Diagnostic) => {
        const sink = this.host.diagnosticSink;
        if (typeof sink === 'function') sink(diagnostic);
      },
    };
    try {
      return impl(values, ctx);
    } catch (error) {
      if (error instanceof LambdaFailure) throw error.error;
      if (isExpressionError(error)) {
        if (error.nodePath !== undefined) throw error;
        throw { ...error, nodePath: self };
      }
      const message = error instanceof Error ? error.message : String(error);
      throw exprError('EXPR_CALL_ARG_TYPE', `${rawFn} failed: ${message}`, { nodePath: self });
    }
  }

  private assertValidLambda(lambda: unknown): void {
    const validation = validateExpression(lambda, {
      platformFunctions: this.platformFunctions,
      allowedFunctions: this.host.functions === undefined ? [] : Object.keys(this.host.functions),
    });
    if (!validation.valid) {
      throw exprError('EXPR_CALL_ARG_TYPE', 'Higher-order callable must be a valid expression AST.');
    }
  }

  private invokeLambda(
    lambda: unknown,
    binding: LambdaBinding,
    outerScope: EvalScope,
    depth: number,
  ): unknown {
    const outerSelf = lookupSigil('$self', outerScope.raw, this.host.nested);
    const outerRoot = lookupSigil('$root', outerScope.raw, this.host.nested);
    const lambdaArgs: Record<string, unknown> = {
      ...outerScope.argsRecord,
      ...(binding.argsOverrides ?? {}),
    };
    const lambdaScope: ExpressionScope = {
      values: outerScope.raw.values,
      meta: outerScope.raw.meta,
      data: outerScope.raw.data,
      services: outerScope.raw.services,
      permissions: outerScope.raw.permissions,
      args: lambdaArgs,
    };
    const nested: NestedBindings = {
      ...(this.host.nested ?? {}),
      $self: binding.$self,
      $index: binding.$index,
      $parent: outerSelf.found ? outerSelf.value : undefined,
      $root: outerRoot.found ? outerRoot.value : undefined,
    };
    const derivedHost: EvaluateHost = { ...this.host, nested };
    const evaluator = this.derive(derivedHost);
    try {
      return evaluator.evalNode(lambda, createEvalScope(lambdaScope), '', depth);
    } catch (error) {
      if (isExpressionError(error)) throw new LambdaFailure(error);
      throw error;
    }
  }

  private nowIso(): string {
    const source = this.host.now;
    if (source === undefined) {
      throw exprError(
        'EXPR_CALL_ARG_TYPE',
        'date.now requires an injected host clock (host.now).',
      );
    }
    const value = source();
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) {
        throw exprError('EXPR_CALL_ARG_TYPE', 'host.now returned an invalid Date.');
      }
      return value.toISOString();
    }
    if (typeof value === 'string') {
      const normalized = normalizeHostIsoString(value);
      if (normalized === undefined) {
        throw exprError('EXPR_CALL_ARG_TYPE', 'host.now returned an invalid ISO-8601 string.');
      }
      return normalized;
    }
    throw exprError('EXPR_CALL_ARG_TYPE', 'host.now must return a Date or an ISO-8601 string.');
  }
}

export function evaluateExpression(
  expr: unknown,
  scope: ExpressionScope = {},
  host: EvaluateHost = {},
): unknown {
  const validation = validateExpression(expr, {
    platformFunctions: host.platformFunctions,
    allowedFunctions: host.functions === undefined ? [] : Object.keys(host.functions),
  });
  if (!validation.valid) {
    const first = validation.errors[0];
    if (first !== undefined) throw first;
    throw exprError('EXPR_NODE_INVALID', 'Expression is invalid.');
  }
  const evaluation = new Evaluation(host, { steps: 0, active: new Set<object>() });
  return evaluation.run(expr, scope);
}
