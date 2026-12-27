import type { Diagnostic, ExpressionError } from './errors.ts';

export type LiteralValue = string | number | boolean | null;

export interface LiteralNode {
  kind: 'literal';
  value: LiteralValue;
}

export interface PathNode {
  kind: 'path';
  path: string;
  optional?: boolean;
}

export interface OpNode {
  kind: 'op';
  op: string;
  args: Expression[];
}

export interface CallNode {
  kind: 'call';
  fn: string;
  args: Expression[];
}

export interface IfNode {
  kind: 'if';
  test: Expression;
  then: Expression;
  else: Expression;
}

export type Expression = LiteralNode | PathNode | OpNode | CallNode | IfNode;

export type ExpressionKind = Expression['kind'];

export const EXPRESSION_NODE_KINDS: ReadonlySet<ExpressionKind> = new Set<ExpressionKind>([
  'literal',
  'path',
  'op',
  'call',
  'if',
]);

export type ScopeRoot = 'values' | 'meta' | 'data' | 'services' | 'permissions' | 'args';

export type SigilRoot = '$self' | '$parent' | '$root';

export type PathRoot = ScopeRoot | SigilRoot;

export type IndexSigil = '$index' | '$self' | '$parent' | '$root';

export type Allowlist = readonly string[] | ReadonlySet<string>;

export interface PermissionSnapshot {
  allowedValueFields?: Allowlist;
  allowedDataKeys?: Allowlist;
  allowedServices?: Allowlist;
  facts?: Record<string, boolean>;
  superuser?: boolean;
}

export interface ExpressionScope {
  values?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  data?: Record<string, unknown>;
  services?: Record<string, unknown>;
  permissions?: PermissionSnapshot | null;
  args?: Record<string, unknown>;
  $self?: unknown;
  $parent?: unknown;
  $root?: unknown;
  $index?: unknown;
}

export interface NestedBindings {
  $self?: unknown;
  $parent?: unknown;
  $root?: unknown;
  $index?: unknown;
}

/** Document-logic call resolved by the runtime (`src/runtime/logic.ts`), never by the evaluator itself. */
export interface LogicFunctionCall {
  /** Evaluated positional arguments. */
  args: readonly unknown[];
  /** Scope captured at the call site (node/dispatch scope). */
  scope: ExpressionScope;
}

export interface EvaluateHost {
  now?: () => Date | string;
  locale?: string;
  nested?: NestedBindings;
  platformFunctions?: Iterable<string>;
  /**
   * Document computed calls (`name(...)` / `alias.export(...)`). When provided, the evaluator
   * resolves those names through this hook instead of rejecting them; unknown names still fail
   * loud. The hook must throw an `ExpressionError` (or any error) to fail the call.
   */
  functions?: Readonly<Record<string, (call: LogicFunctionCall) => unknown>>;
  i18nCatalog?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  i18nPluralRules?: (locale: string, count: number) => string;
  diagnosticSink?: (diagnostic: Diagnostic) => void;
}

export interface ValidateExpressionOptions {
  platformFunctions?: Iterable<string>;
  /** Document-logic call names the validator must accept in addition to builtins. */
  allowedFunctions?: Iterable<string>;
}

export interface ExpressionValidationResult {
  valid: boolean;
  errors: ExpressionError[];
  warnings: ExpressionError[];
}

export interface LambdaBinding {
  $self: unknown;
  $index: number;
  argsOverrides?: Record<string, unknown>;
}

export interface BuiltinCallContext {
  validateLambda(lambda: unknown): void;
  invokeLambda(lambda: unknown, binding: LambdaBinding): unknown;
  nowIso(): string;
  defaultLocale(): string;
  metaLocale(): string | undefined;
  i18nCatalog(): Readonly<Record<string, Readonly<Record<string, string>>>> | undefined;
  pluralCategory(locale: string, count: number): string;
  emitDiagnostic(diagnostic: Diagnostic): void;
}
