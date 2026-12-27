import type { Diagnostic } from '../expressions/errors.ts';
import { expressionErrorToDiagnostic, isExpressionError } from '../expressions/errors.ts';
import { isLiteralPrimitive } from '../expressions/ast.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import type { EvaluateHost, Expression, ExpressionScope } from '../expressions/types.ts';
import { hasForbiddenSegment, makeDiagnostic, isPlainObject, type JsonRecord } from '../validation/common.ts';
import type { NormalizedProfileCapabilities, ProfileId } from '../profile/manifest.ts';
import { ACTION_TYPE_SET, EFFECT_TYPE_SET, resolveProfileManifest } from '../profile/manifest.ts';
import type { ValueTypeName } from '../components/manifest.ts';
import { VALUE_TYPE_NAME_SET, matchesDeclaredType } from '../components/manifest.ts';
import {
  profileComponentListed,
  profileDescriptorsInert,
  profileSupportsAction,
  profileSupportsEffect,
  profileSupportsOverlay,
  profileSupportsRawHtml,
  profileSupportsRouter,
} from '../profile/capabilities.ts';
import { sanitizeRawHtml, type RawHtmlAllowlist } from '../components/raw-html.ts';
import { LogicRuntime, logicSourceFromCompiled } from '../runtime/logic.ts';
import { parseFormPathSegments, resolveLoopFieldPath, type LoopFieldPathContext } from '../runtime/form.ts';
import {
  compositeInstancePath,
  joinValuesPath,
  readValuesAtPath,
  stripValuesRoot,
} from '../form/composite.ts';
import { resolveStyle } from '../style/resolve.ts';
import { descriptorToPlan } from './actions.ts';
import { cloneJson, isJsonValue, type CompiledValue } from './value.ts';
import type {
  CompiledA11y,
  CompiledComponentNode,
  CompiledDocument,
  CompiledErrorNode,
  CompiledForNode,
  CompiledFragmentNode,
  CompiledIfNode,
  CompiledInputDeclaration,
  CompiledNode,
  CompiledSlotNode,
  RenderElementNode,
  RenderFlagSet,
  RenderFragmentNode,
  RenderNode,
  RenderPlanOptions,
  RenderPlanResult,
  RenderRepeatItem,
  RenderRepeatNode,
  RenderSlotNode,
} from './types.ts';

const MAX_PLAN_NODES = 50_000;
const MAX_EXPR_STEPS = 1_000_000;
const MAX_REPEAT_ITEMS = 1_000;

const AST_PATH_RE =
  /^(?:values|meta|data|services|permissions|args|\$self|\$parent|\$root)(?:\.(?!(?:__proto__|constructor|prototype)(?:[.\[]|$))[A-Za-z_$][A-Za-z0-9_$]*|\[(?:[0-9]+|\$index|\$self|\$parent|\$root)\])*$/;
const SIMPLE_QUOTED_KEY_RE = /\[(['"])([A-Za-z_$][A-Za-z0-9_$]*)\1\]/g;
const FORBIDDEN_SEGMENTS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const FLAG_NAMES = ['disabled', 'readOnly', 'required'] as const;

interface RebaseRule {
  marker: string;
  replacement: string;
}

interface RenderContext {
  compiled: CompiledDocument;
  host: EvaluateHost;
  logicRuntime: LogicRuntime | null;
  profile: ProfileId;
  capabilities: NormalizedProfileCapabilities;
  profileManifest: unknown;
  tokens: readonly string[] | ReadonlySet<string> | undefined;
  rawHtmlAllowlist: RawHtmlAllowlist;
  i18nCatalog: RenderPlanOptions['i18nCatalog'];
  diagnostics: Diagnostic[];
  nodeCount: number;
  stepCount: number;
  slotCounters: Map<string, number>;
  callerFrames: Map<string, RenderCallerFrame>;
  aborted: boolean;
  abortDiagnostic: Diagnostic | null;
}

interface RenderLoopFrame {
  asName: string;
  arraySegments: string[] | null;
  itemSegments: string[] | null;
  index: number;
  /** Canonical `$for` key for this item (the source index when the key is defaulted). */
  itemKey: string;
}

interface RenderCompositeFrame {
  /** Full values-relative instance path from the document values root. */
  path: string;
  /** Instance path relative to the caller values scope. */
  localPath: string;
  /** Resolved input values for this composite instance. */
  inputs: JsonRecord;
  /** Full path of the caller composite instance ('' at the document root). */
  callerPath: string;
  /** Loop context active in the caller scope when the composite was expanded. */
  callerLoopContext: LoopFieldPathContext | null;
}

function renderLoopContextOf(loops: readonly RenderLoopFrame[]): LoopFieldPathContext | null {
  const frame = loops[loops.length - 1];
  return frame !== undefined && frame.arraySegments !== null && frame.itemSegments !== null
    ? { arraySegments: frame.arraySegments, itemSegments: frame.itemSegments, index: frame.index }
    : null;
}

function resolveCallArgPath(path: string, loops: readonly RenderLoopFrame[]): string {
  if (!path.startsWith('values.')) return path;
  const rest = stripValuesRoot(path);
  if (rest === '') return path;
  const loopContext = renderLoopContextOf(loops);
  if (loopContext === null) return path;
  return `values.${resolveLoopFieldPath(rest, loopContext)}`;
}

interface RenderCallerFrame {
  scope: ExpressionScope;
  loops: readonly RenderLoopFrame[];
  composite: RenderCompositeFrame | null;
}

interface RenderPosition {
  scope: ExpressionScope;
  inherited: RenderFlagSet;
  rebase: readonly RebaseRule[];
  planPath: string;
  loops: readonly RenderLoopFrame[];
  composite: RenderCompositeFrame | null;
}

function renderLoopArraySegments(
  expression: Expression,
  loops: readonly RenderLoopFrame[],
): string[] | null {
  if (expression.kind !== 'path') return null;
  const segments = parseFormPathSegments(expression.path);
  if (segments.length === 0) return null;
  const root = segments[0] as string;
  const innermost = loops[loops.length - 1];
  let valuesSegments: string[];
  if (root === 'values') {
    valuesSegments = segments.slice(1);
  } else if (root === 'args' && segments.length >= 2) {
    const asName = segments[1] as string;
    let owner: RenderLoopFrame | undefined;
    for (let i = loops.length - 1; i >= 0; i -= 1) {
      if (loops[i]?.asName === asName) {
        owner = loops[i];
        break;
      }
    }
    if (owner === undefined || owner.itemSegments === null) return null;
    valuesSegments = [...owner.itemSegments, ...segments.slice(2)];
  } else if (root === '$self') {
    if (innermost === undefined || innermost.itemSegments === null) return null;
    valuesSegments = [...innermost.itemSegments, ...segments.slice(1)];
  } else {
    return null;
  }
  const resolved: string[] = [];
  for (const segment of valuesSegments) {
    if (segment === '$index') {
      if (innermost === undefined) return null;
      resolved.push(String(innermost.index));
      continue;
    }
    if (segment === '$self' || segment === '$parent' || segment === '$root' || segment === '*') return null;
    resolved.push(segment);
  }
  return resolved.length > 0 ? resolved : null;
}

type EvalOutcome = { ok: true; value: unknown } | { ok: false; diagnostics: Diagnostic[] };

type JsonOutcome = { ok: true; value: unknown } | { ok: false; diagnostics: Diagnostic[] };

function rebaseKey(key: string, rules: readonly RebaseRule[]): string {
  let out = key;
  for (const rule of rules) {
    if (out.includes(rule.marker)) out = out.split(rule.marker).join(rule.replacement);
  }
  return out;
}

function cloneDiagnostic(diagnostic: Diagnostic): Diagnostic {
  const out: Diagnostic = {
    code: diagnostic.code,
    message: diagnostic.message,
    severity: diagnostic.severity,
  };
  if (diagnostic.source !== undefined) out.source = diagnostic.source;
  if (diagnostic.path !== undefined) out.path = diagnostic.path;
  if (diagnostic.nodePath !== undefined) out.nodePath = diagnostic.nodePath;
  if (diagnostic.suggestions !== undefined) out.suggestions = [...diagnostic.suggestions];
  return out;
}

function errorNodeFrom(key: string, diagnostics: readonly Diagnostic[]): CompiledErrorNode {
  return { kind: 'error', key, diagnostics: diagnostics.map(cloneDiagnostic) };
}

function limitDiagnostic(path: string, message: string): Diagnostic {
  return makeDiagnostic('UI_LIMIT_EXCEEDED', path, message);
}

function markAborted(ctx: RenderContext, diagnostic: Diagnostic): void {
  ctx.aborted = true;
  if (ctx.abortDiagnostic === null) ctx.abortDiagnostic = diagnostic;
}

function nextSlotKey(ctx: RenderContext, name: string): string {
  const count = (ctx.slotCounters.get(name) ?? 0) + 1;
  ctx.slotCounters.set(name, count);
  return count === 1 ? `slot:${name}` : `slot:${name}#${count}`;
}

function normalizeScope(scope: ExpressionScope | undefined): ExpressionScope {
  const provided = scope ?? {};
  const out: ExpressionScope = {
    ...provided,
    values: provided.values ?? {},
    meta: provided.meta ?? {},
    data: provided.data ?? {},
    services: provided.services ?? {},
    args: provided.args ?? {},
  };
  return out;
}

function validateInputValue(
  name: string,
  decl: CompiledInputDeclaration,
  value: unknown,
  path: string,
): Diagnostic[] {
  const errors: Diagnostic[] = [];
  if (decl.required === true && value === null) {
    errors.push(
      makeDiagnostic('UI_INPUT_REQUIRED_MISSING', path, `Required input '${name}' is missing.`),
    );
  }
  if (
    typeof decl.type === 'string' &&
    VALUE_TYPE_NAME_SET.has(decl.type) &&
    decl.type !== 'any' &&
    value !== null &&
    !matchesDeclaredType(decl.type as ValueTypeName, value)
  ) {
    errors.push(
      makeDiagnostic('UI_INPUT_TYPE_MISMATCH', path, `Input '${name}' does not match declared type '${decl.type}'.`),
    );
  }
  return errors;
}

function resolveScopedInputs(
  declarations: Record<string, CompiledInputDeclaration> | undefined,
  provided: JsonRecord,
  pathPrefix: string,
): { args: JsonRecord; errors: Diagnostic[] } {
  const args: JsonRecord = { ...provided };
  const errors: Diagnostic[] = [];
  if (declarations === undefined) return { args, errors };
  for (const [name, decl] of Object.entries(declarations)) {
    const path = `${pathPrefix}${name}`;
    if (Object.hasOwn(provided, name)) {
      const value = provided[name];
      errors.push(...validateInputValue(name, decl, value, path));
      args[name] = value;
      continue;
    }
    if (decl.required === true) {
      errors.push(makeDiagnostic('UI_INPUT_REQUIRED_MISSING', path, `Required input '${name}' is missing.`));
      args[name] = null;
      continue;
    }
    if (Object.hasOwn(decl, 'default')) {
      const value = cloneJson(decl.default);
      errors.push(...validateInputValue(name, decl, value, path));
      args[name] = value;
      continue;
    }
    args[name] = null;
  }
  return { args, errors };
}

function countAst(ast: unknown): number {
  if (!isPlainObject(ast)) return 1;
  const kind = ast.kind;
  if (kind === 'literal' || kind === 'path') return 1;
  if (kind === 'op' || kind === 'call') {
    let total = 1;
    if (Array.isArray(ast.args)) {
      for (const arg of ast.args) total += countAst(arg);
    }
    return total;
  }
  if (kind === 'if') {
    return 1 + countAst(ast.test) + countAst(ast.then) + countAst(ast.else);
  }
  return 1;
}

function evaluateAst(
  ctx: RenderContext,
  ast: Expression,
  scope: ExpressionScope,
  path: string,
): EvalOutcome {
  ctx.stepCount += Math.max(1, countAst(ast));
  if (ctx.stepCount > MAX_EXPR_STEPS) {
    const diagnostic = limitDiagnostic(path, `Expression step limit of ${MAX_EXPR_STEPS} exceeded.`);
    markAborted(ctx, diagnostic);
    return { ok: false, diagnostics: [diagnostic] };
  }
  try {
    const value = evaluateExpression(ast, scope, ctx.host);
    return { ok: true, value };
  } catch (error) {
    if (isExpressionError(error)) {
      return { ok: false, diagnostics: [expressionErrorToDiagnostic(error, { path })] };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, diagnostics: [makeDiagnostic('EXPR_NODE_INVALID', path, message)] };
  }
}

function jsonOutcome(value: unknown, path: string): JsonOutcome {
  if (value === undefined) return { ok: true, value: null };
  if (isJsonValue(value)) return { ok: true, value };
  return { ok: false, diagnostics: [makeDiagnostic('UI_SCHEMA_INVALID', path, 'Evaluated value is not JSON.')] };
}

function evaluateCompiledToJson(
  ctx: RenderContext,
  value: CompiledValue,
  scope: ExpressionScope,
  path: string,
): JsonOutcome {
  switch (value.kind) {
    case 'literal':
      return jsonOutcome(cloneJson(value.value), path);
    case 'expr': {
      const evaluated = evaluateAst(ctx, value.ast, scope, path);
      if (!evaluated.ok) return { ok: false, diagnostics: evaluated.diagnostics };
      return jsonOutcome(evaluated.value, path);
    }
    case 'bind':
      return {
        ok: false,
        diagnostics: [
          makeDiagnostic('UI_BIND_INVALID', path, 'Binding is only allowed as a direct prop or input value.'),
        ],
      };
    case 'array': {
      const items: unknown[] = [];
      for (let index = 0; index < value.items.length; index += 1) {
        const item = value.items[index];
        if (item === undefined) continue;
        const result = evaluateCompiledToJson(ctx, item, scope, `${path}[${index}]`);
        if (!result.ok) return { ok: false, diagnostics: result.diagnostics };
        items.push(result.value);
      }
      return { ok: true, value: items };
    }
    case 'object': {
      const out: JsonRecord = {};
      for (const [key, child] of Object.entries(value.value)) {
        const result = evaluateCompiledToJson(ctx, child, scope, `${path}.${key}`);
        if (!result.ok) return { ok: false, diagnostics: result.diagnostics };
        out[key] = result.value;
      }
      return { ok: true, value: out };
    }
  }
}

function evaluateCompiledToPlanValue(
  ctx: RenderContext,
  value: CompiledValue,
  scope: ExpressionScope,
  path: string,
): JsonOutcome {
  switch (value.kind) {
    case 'literal':
      if (isLiteralPrimitive(value.value)) return { ok: true, value: value.value };
      return { ok: true, value: { $literal: cloneJson(value.value) } };
    case 'bind':
      return { ok: true, value: { $bind: value.path } };
    case 'expr': {
      const evaluated = evaluateAst(ctx, value.ast, scope, path);
      if (!evaluated.ok) return { ok: false, diagnostics: evaluated.diagnostics };
      const normalized = jsonOutcome(evaluated.value, path);
      if (!normalized.ok) return normalized;
      if (isLiteralPrimitive(normalized.value)) return normalized;
      return { ok: true, value: { $literal: normalized.value } };
    }
    case 'array': {
      const items: unknown[] = [];
      for (let index = 0; index < value.items.length; index += 1) {
        const item = value.items[index];
        if (item === undefined) continue;
        const result = evaluateCompiledToPlanValue(ctx, item, scope, `${path}[${index}]`);
        if (!result.ok) return { ok: false, diagnostics: result.diagnostics };
        items.push(result.value);
      }
      return { ok: true, value: items };
    }
    case 'object': {
      if (Object.keys(value.value).some((key) => key.startsWith('$') || key === 'kind')) {
        const asJson = evaluateCompiledToJson(ctx, value, scope, path);
        if (!asJson.ok) return asJson;
        return { ok: true, value: { $literal: asJson.value } };
      }
      const out: JsonRecord = {};
      for (const [key, child] of Object.entries(value.value)) {
        const result = evaluateCompiledToPlanValue(ctx, child, scope, `${path}.${key}`);
        if (!result.ok) return { ok: false, diagnostics: result.diagnostics };
        out[key] = result.value;
      }
      return { ok: true, value: out };
    }
  }
}

function readManualPath(scope: ExpressionScope, path: string): { ok: true; value: unknown } | { ok: false } {
  const rootMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(path);
  if (rootMatch === null) return { ok: false };
  const root = rootMatch[1] ?? '';
  const roots: Record<string, unknown> = {
    values: scope.values ?? {},
    meta: scope.meta ?? {},
    data: scope.data ?? {},
    services: scope.services ?? {},
    permissions: scope.permissions ?? null,
    args: scope.args ?? {},
    $self: scope.$self,
    $parent: scope.$parent,
    $root: scope.$root,
    $index: scope.$index,
  };
  if (!Object.hasOwn(roots, root)) return { ok: false };
  let current = roots[root];
  let rest = path.slice(root.length);
  while (rest.length > 0) {
    if (rest.startsWith('.')) {
      const match = /^\.([A-Za-z_$][A-Za-z0-9_$]*)/.exec(rest);
      if (match === null) return { ok: false };
      const key = match[1] ?? '';
      if (FORBIDDEN_SEGMENTS.has(key)) return { ok: false };
      if (typeof current !== 'object' || current === null) return { ok: false };
      if (!Object.hasOwn(current, key)) return { ok: false };
      current = (current as Record<string, unknown>)[key];
      rest = rest.slice(match[0].length);
      continue;
    }
    if (rest.startsWith('[')) {
      const end = rest.indexOf(']');
      if (end <= 1) return { ok: false };
      const rawKey = rest.slice(1, end).trim();
      let key: string | number;
      if (/^[0-9]+$/.test(rawKey)) key = Number.parseInt(rawKey, 10);
      else if (
        (rawKey.startsWith('"') && rawKey.endsWith('"') && rawKey.length > 2) ||
        (rawKey.startsWith("'") && rawKey.endsWith("'") && rawKey.length > 2)
      ) {
        key = rawKey.slice(1, -1);
        if (FORBIDDEN_SEGMENTS.has(key)) return { ok: false };
      } else if (rawKey === '$index' || rawKey === '$self' || rawKey === '$parent' || rawKey === '$root') {
        const sigilValue = roots[rawKey];
        if (typeof sigilValue !== 'number' && typeof sigilValue !== 'string') return { ok: false };
        key = sigilValue;
      } else {
        return { ok: false };
      }
      if (Array.isArray(current)) {
        if (typeof key !== 'number' || key < 0 || key >= current.length) return { ok: false };
        current = current[key];
      } else if (typeof current === 'object' && current !== null) {
        const recordKey = String(key);
        if (FORBIDDEN_SEGMENTS.has(recordKey)) return { ok: false };
        if (!Object.hasOwn(current, recordKey)) return { ok: false };
        current = (current as Record<string, unknown>)[recordKey];
      } else {
        return { ok: false };
      }
      rest = rest.slice(end + 1);
      continue;
    }
    return { ok: false };
  }
  return { ok: true, value: current };
}

function readBindPathValue(
  ctx: RenderContext,
  path: string,
  scope: ExpressionScope,
  diagPath: string,
): EvalOutcome {
  const normalized = path.replace(SIMPLE_QUOTED_KEY_RE, '.$2');
  if (AST_PATH_RE.test(normalized)) {
    const ast: Expression = { kind: 'path', path: normalized };
    return evaluateAst(ctx, ast, scope, diagPath);
  }
  const manual = readManualPath(scope, path);
  if (manual.ok) return { ok: true, value: manual.value };
  return {
    ok: false,
    diagnostics: [makeDiagnostic('EXPR_PATH_MISSING', diagPath, `Path ${path} is missing.`)],
  };
}

function evaluateCallArg(
  ctx: RenderContext,
  value: CompiledValue,
  scope: ExpressionScope,
  path: string,
): EvalOutcome {
  if (value.kind === 'bind') return readBindPathValue(ctx, value.path, scope, path);
  const result = evaluateCompiledToJson(ctx, value, scope, path);
  if (!result.ok) return { ok: false, diagnostics: result.diagnostics };
  return { ok: true, value: result.value };
}

function canonicalLoopKey(value: unknown): string | null {
  if (typeof value === 'string') return value.length > 0 ? value : null;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value === 'boolean') return String(value);
  return null;
}

function makeLoopScope(
  scope: ExpressionScope,
  item: unknown,
  index: number,
  asName: string,
  indexName: string,
): ExpressionScope {
  const args: Record<string, unknown> = { ...(scope.args ?? {}) };
  args[asName] = item;
  args[indexName] = index;
  return {
    ...scope,
    $self: item,
    $parent: scope.$self,
    $root: scope.$root ?? scope.$self ?? item,
    $index: index,
    args,
  };
}

function childInheritedFlags(
  inherited: RenderFlagSet,
  effective: RenderFlagSet,
  inherits: readonly string[],
): RenderFlagSet {
  return {
    disabled: inherits.includes('disabled') ? effective.disabled : inherited.disabled,
    readOnly: inherits.includes('readOnly') ? effective.readOnly : inherited.readOnly,
    required: inherits.includes('required') ? effective.required : inherited.required,
  };
}

function renderNodeList(
  ctx: RenderContext,
  nodes: readonly CompiledNode[],
  pos: RenderPosition,
  planPathFor: (index: number) => string,
): RenderNode[] {
  const out: RenderNode[] = [];
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (node === undefined) continue;
    if (ctx.aborted) break;
    const rendered = renderNode(ctx, node, { ...pos, planPath: planPathFor(index) });
    if (rendered !== null) out.push(rendered);
  }
  return out;
}

function renderErrorNode(_ctx: RenderContext, node: CompiledErrorNode, pos: RenderPosition): RenderNode {
  const key = rebaseKey(node.key, pos.rebase);
  return { kind: 'error', key, diagnostics: node.diagnostics.map(cloneDiagnostic) };
}

function renderIfBranch(
  ctx: RenderContext,
  nodes: readonly CompiledNode[],
  pos: RenderPosition,
  baseKey: string,
): RenderNode | null {
  const rendered = renderNodeList(ctx, nodes, pos, (index) =>
    nodes.length === 1 ? pos.planPath : `${pos.planPath}.children[${index}]`,
  );
  if (rendered.length === 0) return null;
  if (rendered.length === 1) return rendered[0] ?? null;
  const first = rendered[0];
  let wrapperKey = baseKey;
  if (first !== undefined) {
    const colon = first.key.indexOf(':');
    const childPath = colon >= 0 ? first.key.slice(colon + 1) : '';
    const ifPath = baseKey.slice(baseKey.indexOf(':') + 1);
    if (childPath.startsWith(`${ifPath}.`)) {
      const ordinalSegment = childPath.slice(ifPath.length + 1).split('.')[0];
      if (ordinalSegment !== undefined && ordinalSegment.length > 0) {
        wrapperKey = `fragment:${ifPath}.${ordinalSegment}`;
      }
    }
  }
  return { kind: 'fragment', key: wrapperKey, children: rendered };
}

function renderIf(ctx: RenderContext, node: CompiledIfNode, pos: RenderPosition): RenderNode | null {
  const key = rebaseKey(node.key, pos.rebase);
  const baseSource = node.sourcePath ?? 'root';
  for (let index = 0; index < node.branches.length; index += 1) {
    const branch = node.branches[index];
    if (branch === undefined) continue;
    const conditionPath = index === 0 ? `${baseSource}.$if` : `${baseSource}.elif[${index - 1}].when`;
    const condition = evaluateAst(ctx, branch.when, pos.scope, conditionPath);
    if (!condition.ok) return errorNodeFrom(key, condition.diagnostics);
    if (typeof condition.value !== 'boolean') {
      return errorNodeFrom(key, [
        makeDiagnostic('UI_CONDITION_NOT_BOOLEAN', conditionPath, '$if condition must evaluate to a boolean.'),
      ]);
    }
    if (condition.value) return renderIfBranch(ctx, branch.then, pos, key);
  }
  if (node.else !== undefined) return renderIfBranch(ctx, node.else, pos, key);
  return null;
}

function renderFor(ctx: RenderContext, node: CompiledForNode, pos: RenderPosition): RenderNode | null {
  const key = rebaseKey(node.key, pos.rebase);
  const colon = key.indexOf(':');
  const repeatPath = colon >= 0 ? key.slice(colon + 1) : key;
  const baseSource = node.sourcePath ?? 'root';
  const itemsOutcome = evaluateAst(ctx, node.items, pos.scope, `${baseSource}.$for.items`);
  if (!itemsOutcome.ok) return errorNodeFrom(key, itemsOutcome.diagnostics);
  const sourceItems = itemsOutcome.value;
  if (!Array.isArray(sourceItems)) {
    return errorNodeFrom(key, [
      makeDiagnostic('UI_FOR_ITEMS_NOT_ARRAY', `${baseSource}.$for.items`, '$for items must evaluate to an array.'),
    ]);
  }
  if (sourceItems.length > MAX_REPEAT_ITEMS) {
    const diagnostic = limitDiagnostic(
      `${baseSource}.$for.items`,
      `$for supports at most ${MAX_REPEAT_ITEMS} items.`,
    );
    markAborted(ctx, diagnostic);
    return errorNodeFrom(key, [diagnostic]);
  }
  interface Retained {
    index: number;
    loopScope: ExpressionScope;
  }
  const retained: Retained[] = [];
  for (let index = 0; index < sourceItems.length; index += 1) {
    if (ctx.aborted) break;
    const item = sourceItems[index];
    const loopScope = makeLoopScope(pos.scope, item, index, node.as, node.index);
    if (node.where !== undefined) {
      const whereOutcome = evaluateAst(ctx, node.where, loopScope, `${baseSource}.$for.where`);
      if (!whereOutcome.ok) return errorNodeFrom(key, whereOutcome.diagnostics);
      if (typeof whereOutcome.value !== 'boolean') {
        return errorNodeFrom(key, [
          makeDiagnostic(
            'UI_FOR_WHERE_NOT_BOOLEAN',
            `${baseSource}.$for.where`,
            '$for where must evaluate to a boolean.',
          ),
        ]);
      }
      if (!whereOutcome.value) continue;
    }
    if (retained.length >= MAX_REPEAT_ITEMS) {
      const diagnostic = limitDiagnostic(
        `${baseSource}.$for.items`,
        `$for supports at most ${MAX_REPEAT_ITEMS} items.`,
      );
      markAborted(ctx, diagnostic);
      return errorNodeFrom(key, [diagnostic]);
    }
    retained.push({ index, loopScope });
  }
  const renderedItems: RenderRepeatItem[] = [];
  const seenKeys = new Set<string>();
  const arraySegments = renderLoopArraySegments(node.items, pos.loops);
  for (const entry of retained) {
    if (ctx.aborted) break;
    const keyOutcome = evaluateAst(ctx, node.itemKey, entry.loopScope, `${baseSource}.$for.key`);
    if (!keyOutcome.ok) return errorNodeFrom(key, keyOutcome.diagnostics);
    const canonical = canonicalLoopKey(keyOutcome.value);
    if (canonical === null) {
      return errorNodeFrom(key, [
        makeDiagnostic(
          'UI_FOR_KEY_INVALID',
          `${baseSource}.$for.key`,
          '$for key must resolve to a non-empty string or finite number.',
        ),
      ]);
    }
    if (seenKeys.has(canonical)) {
      return errorNodeFrom(key, [
        makeDiagnostic('UI_FOR_KEY_DUPLICATE', `${baseSource}.$for.key`, `Duplicate $for item key '${canonical}'.`),
      ]);
    }
    seenKeys.add(canonical);
    const itemOrdinal = renderedItems.length;
    const itemNodePath = `${pos.planPath}.items[${itemOrdinal}].node`;
    const itemRules: RebaseRule[] = [
      ...pos.rebase,
      { marker: node.frame, replacement: `${repeatPath}.${entry.index}` },
    ];
    const loopFrame: RenderLoopFrame = {
      asName: node.as,
      arraySegments,
      itemSegments: arraySegments !== null ? [...arraySegments, String(entry.index)] : null,
      index: entry.index,
      itemKey: canonical,
    };
    const body = renderNodeList(
      ctx,
      node.children,
      { ...pos, scope: entry.loopScope, rebase: itemRules, loops: [...pos.loops, loopFrame] },
      (index) => (node.children.length === 1 ? itemNodePath : `${itemNodePath}.children[${index}]`),
    );
    if (body.length === 0) continue;
    let itemNode: RenderNode;
    if (body.length === 1) {
      const only = body[0];
      if (only === undefined) continue;
      itemNode = only;
    } else {
      itemNode = { kind: 'fragment', key: `fragment:${repeatPath}.${entry.index}`, children: body };
    }
    renderedItems.push({ key: canonical, index: entry.index, node: itemNode });
  }
  let emptyNodes: RenderNode[] | undefined;
  if (renderedItems.length === 0 && node.empty !== undefined && !ctx.aborted) {
    const emptyRules: RebaseRule[] = [...pos.rebase, { marker: node.frame, replacement: repeatPath }];
    const rendered = renderNodeList(
      ctx,
      node.empty,
      { ...pos, rebase: emptyRules },
      (index) => `${pos.planPath}.empty[${index}]`,
    );
    if (rendered.length > 0) emptyNodes = rendered;
  }
  const out: RenderRepeatNode = { kind: 'repeat', key, items: renderedItems };
  if (emptyNodes !== undefined) out.empty = emptyNodes;
  return out;
}

function renderSlot(ctx: RenderContext, node: CompiledSlotNode, pos: RenderPosition): RenderNode {
  const baseSource = node.sourcePath ?? 'root';
  const slotKey = nextSlotKey(ctx, node.name);
  const argsMap: JsonRecord = {};
  if (node.accept !== undefined) {
    for (const [argName, decl] of Object.entries(node.accept)) {
      if (decl.default !== undefined) argsMap[argName] = cloneJson(decl.default);
    }
  }
  if (node.args !== undefined) {
    for (const [argName, compiledValue] of Object.entries(node.args)) {
      const result = evaluateCompiledToJson(ctx, compiledValue, pos.scope, `${baseSource}.args.${argName}`);
      if (!result.ok) return errorNodeFrom(slotKey, result.diagnostics);
      argsMap[argName] = result.value;
    }
  }
  const hasArgs = Object.keys(argsMap).length > 0;
  const shadowArgs = (base: ExpressionScope): ExpressionScope => ({ ...base, args: { ...argsMap } });

  const fallbackRendered =
    node.fallback !== undefined
      ? renderNodeList(
          ctx,
          node.fallback,
          { ...pos, scope: shadowArgs(pos.scope) },
          (index) => `${pos.planPath}.fallback[${index}]`,
        )
      : undefined;

  const callerPresent = node.callChildren !== undefined && node.callChildren.length > 0;
  let callerRendered: RenderNode[] | undefined;
  if (callerPresent) {
    const ownerKey = node.callOwner !== undefined ? rebaseKey(node.callOwner, pos.rebase) : undefined;
    const saved = ownerKey !== undefined ? ctx.callerFrames.get(ownerKey) : undefined;
    const callerScope = saved?.scope ?? pos.scope;
    const callerLoops = saved?.loops ?? pos.loops;
    const callerComposite = saved !== undefined ? saved.composite : pos.composite;
    callerRendered = renderNodeList(
      ctx,
      node.callChildren ?? [],
      { ...pos, scope: shadowArgs(callerScope), loops: callerLoops, composite: callerComposite },
      (index) => `${pos.planPath}.children[${index}]`,
    );
  }

  const childrenNodes = callerPresent ? callerRendered ?? [] : fallbackRendered ?? [];
  if (node.required === true && childrenNodes.length === 0) {
    return errorNodeFrom(slotKey, [
      makeDiagnostic('UI_SLOT_MISSING', `${baseSource}.$slot`, `Required slot '${node.name}' has no content.`),
    ]);
  }
  const out: RenderSlotNode = { kind: 'slot', key: slotKey, name: node.name };
  if (childrenNodes.length > 0) out.children = childrenNodes;
  if (hasArgs) out.args = argsMap;
  if (callerPresent && fallbackRendered !== undefined && fallbackRendered.length > 0) {
    out.fallback = fallbackRendered;
  }
  return out;
}

function renderFragment(ctx: RenderContext, node: CompiledFragmentNode, pos: RenderPosition): RenderNode | null {
  const key = rebaseKey(node.key, pos.rebase);
  const children = renderNodeList(
    ctx,
    node.children,
    pos,
    (index) => `${pos.planPath}.children[${index}]`,
  );
  if (children.length === 0) return null;
  const out: RenderFragmentNode = { kind: 'fragment', key, children };
  return out;
}

function checkEffectDescriptors(
  tree: unknown,
  path: string,
  ctx: RenderContext,
  errors: Diagnostic[],
): void {
  if (Array.isArray(tree)) {
    tree.forEach((item, index) => checkEffectDescriptors(item, `${path}[${index}]`, ctx, errors));
    return;
  }
  if (!isPlainObject(tree)) return;
  const effectType = tree.type;
  if (typeof effectType === 'string' && EFFECT_TYPE_SET.has(effectType)) {
    if (!profileSupportsEffect(ctx.capabilities, effectType)) {
      errors.push(
        makeDiagnostic(
          'PROFILE_EFFECT_UNSUPPORTED',
          path,
          `Profile '${ctx.profile}' does not support '${effectType}' effects.`,
        ),
      );
    }
    if (effectType === 'measure') {
      if (Object.hasOwn(tree, 'onResult')) checkEffectDescriptors(tree.onResult, `${path}.onResult`, ctx, errors);
      if (Object.hasOwn(tree, 'onError')) checkEffectDescriptors(tree.onError, `${path}.onError`, ctx, errors);
    }
  }
}

function checkActionDescriptors(
  tree: unknown,
  path: string,
  ctx: RenderContext,
  errors: Diagnostic[],
): void {
  if (Array.isArray(tree)) {
    tree.forEach((item, index) => checkActionDescriptors(item, `${path}[${index}]`, ctx, errors));
    return;
  }
  if (!isPlainObject(tree)) return;
  if (Object.hasOwn(tree, 'if') && Object.hasOwn(tree, 'then') && !Object.hasOwn(tree, 'type')) {
    checkActionDescriptors(tree.then, `${path}.then`, ctx, errors);
    if (Array.isArray(tree.elif)) {
      tree.elif.forEach((branch, index) => {
        if (isPlainObject(branch)) checkActionDescriptors(branch.then, `${path}.elif[${index}].then`, ctx, errors);
      });
    }
    if (Object.hasOwn(tree, 'else')) checkActionDescriptors(tree.else, `${path}.else`, ctx, errors);
    return;
  }
  const actionType = tree.type;
  if (typeof actionType !== 'string' || !ACTION_TYPE_SET.has(actionType)) return;
  const check = profileSupportsAction(ctx.capabilities, actionType);
  if (!check.ok) {
    errors.push(
      makeDiagnostic(check.code, path, `Profile '${ctx.profile}' does not support '${actionType}' actions.`),
    );
  }
  for (const hook of ['onStart', 'onSuccess', 'onError', 'onSettled'] as const) {
    if (Object.hasOwn(tree, hook)) checkEffectDescriptors(tree[hook], `${path}.${hook}`, ctx, errors);
  }
  if (actionType === 'local' && Array.isArray(tree.effects)) {
    checkEffectDescriptors(tree.effects, `${path}.effects`, ctx, errors);
  }
}

function collectI18nWarnings(
  ctx: RenderContext,
  node: CompiledComponentNode,
  evaluatedProps: JsonRecord,
  bindProps: ReadonlySet<string>,
  planA11y: JsonRecord | undefined,
  scope: ExpressionScope,
  planPath: string,
): void {
  if (ctx.i18nCatalog === undefined) return;
  const hostLocale = typeof ctx.host.locale === 'string' ? ctx.host.locale : undefined;
  const metaLocale =
    isPlainObject(scope.meta) && typeof scope.meta.locale === 'string' ? scope.meta.locale : undefined;
  const locale = hostLocale ?? metaLocale ?? 'en';
  const catalog = ctx.i18nCatalog[locale] ?? ctx.i18nCatalog['en'] ?? {};
  const warn = (key: string, path: string): void => {
    if (Object.hasOwn(catalog, key)) return;
    ctx.diagnostics.push({
      code: 'UI_I18N_KEY_MISSING',
      message: `Key ${key} is missing from the locale catalog.`,
      severity: 'warning',
      source: 'runtime',
      path,
    });
  };
  for (const [propName, value] of Object.entries(evaluatedProps)) {
    if (!propName.endsWith('Key') || bindProps.has(propName)) continue;
    if (typeof value === 'string' && value.length > 0) warn(value, `${planPath}.props.${propName}`);
  }
  if (planA11y !== undefined) {
    if (typeof planA11y.labelKey === 'string' && planA11y.labelKey.length > 0) {
      warn(planA11y.labelKey, `${planPath}.a11y.labelKey`);
    }
    if (typeof planA11y.descriptionKey === 'string' && planA11y.descriptionKey.length > 0) {
      warn(planA11y.descriptionKey, `${planPath}.a11y.descriptionKey`);
    }
  }
  void node;
}

function evaluateA11y(
  ctx: RenderContext,
  a11y: CompiledA11y,
  scope: ExpressionScope,
  baseSource: string,
): { ok: true; value: JsonRecord | undefined } | { ok: false; diagnostics: Diagnostic[] } {
  const out: JsonRecord = {};
  if (a11y.labelKey !== undefined) out.labelKey = a11y.labelKey;
  if (a11y.descriptionKey !== undefined) out.descriptionKey = a11y.descriptionKey;
  if (a11y.role !== undefined) out.role = a11y.role;
  if (a11y.headingLevel !== undefined) out.headingLevel = a11y.headingLevel;
  if (a11y.labelParams !== undefined) {
    const params: JsonRecord = {};
    for (const [key, value] of Object.entries(a11y.labelParams)) {
      const result = evaluateCompiledToPlanValue(ctx, value, scope, `${baseSource}.a11y.labelParams.${key}`);
      if (!result.ok) return { ok: false, diagnostics: result.diagnostics };
      params[key] = result.value;
    }
    if (Object.keys(params).length > 0) out.labelParams = params;
  }
  if (a11y.descriptionParams !== undefined) {
    const params: JsonRecord = {};
    for (const [key, value] of Object.entries(a11y.descriptionParams)) {
      const result = evaluateCompiledToPlanValue(
        ctx,
        value,
        scope,
        `${baseSource}.a11y.descriptionParams.${key}`,
      );
      if (!result.ok) return { ok: false, diagnostics: result.diagnostics };
      params[key] = result.value;
    }
    if (Object.keys(params).length > 0) out.descriptionParams = params;
  }
  return { ok: true, value: Object.keys(out).length > 0 ? out : undefined };
}

function resolvePlanFieldPath(
  node: CompiledComponentNode,
  evaluatedProps: JsonRecord,
  pos: RenderPosition,
): string | null {
  const loopContext = renderLoopContextOf(pos.loops);
  const composite = pos.composite;
  const localPath = (raw: string): string | null => {
    const resolved = resolveLoopFieldPath(raw, loopContext);
    const path = composite !== null ? joinValuesPath(composite.path, resolved) : resolved;
    return hasForbiddenSegment(path) ? null : path;
  };
  const outerPath = (path: string): string | null => {
    if (!path.startsWith('values.')) return null;
    let rest = stripValuesRoot(path);
    if (rest === '') return null;
    rest = resolveLoopFieldPath(rest, composite !== null ? composite.callerLoopContext : loopContext);
    if (composite === null) return hasForbiddenSegment(rest) ? null : rest;
    const resolved = composite.callerPath === '' ? rest : joinValuesPath(composite.callerPath, rest);
    return hasForbiddenSegment(resolved) ? null : resolved;
  };
  const inputName = (path: string): string | null => {
    if (composite === null || !path.startsWith('args.')) return null;
    const input = path.slice('args.'.length);
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(input)) return null;
    const value = composite.inputs[input];
    return typeof value === 'string' && value !== '' ? value : null;
  };
  if (typeof evaluatedProps.name === 'string' && evaluatedProps.name !== '') {
    return localPath(evaluatedProps.name);
  }
  if (evaluatedProps.name === undefined) {
    for (const binding of node.bindings) {
      if (binding.prop !== 'name') continue;
      if (composite !== null) {
        if (binding.kind === 'forward' && binding.path.startsWith('values.')) {
          return outerPath(binding.path);
        }
        const fromInput = inputName(binding.path);
        if (fromInput !== null) return localPath(fromInput);
        if (binding.path.startsWith('args.')) {
          const value = composite.inputs[binding.path.slice('args.'.length)];
          return typeof value === 'string' && value !== '' ? localPath(value) : null;
        }
        const local = stripValuesRoot(binding.path);
        if (local !== '') return localPath(local);
        return null;
      }
      const path = stripValuesRoot(binding.path);
      if (path !== '') return resolveLoopFieldPath(path, loopContext);
      break;
    }
  }
  return null;
}

function renderComponent(
  ctx: RenderContext,
  node: CompiledComponentNode,
  pos: RenderPosition,
): RenderNode | null {
  const key = rebaseKey(node.key, pos.rebase);
  const baseSource = node.sourcePath ?? 'root';

  if (node.type === 'ui/raw-html' && !profileSupportsRawHtml(ctx.capabilities)) {
    return errorNodeFrom(key, [
      makeDiagnostic(
        'PROFILE_RAWHTML_UNSUPPORTED',
        `${baseSource}.type`,
        `Profile '${ctx.profile}' does not support ui/raw-html.`,
      ),
    ]);
  }
  if (node.type === 'ui/dialog' && !profileSupportsOverlay(ctx.capabilities)) {
    return errorNodeFrom(key, [
      makeDiagnostic(
        'PROFILE_OVERLAY_UNSUPPORTED',
        `${baseSource}.type`,
        `Profile '${ctx.profile}' does not support overlays.`,
      ),
    ]);
  }
  if (!node.profiles.includes(ctx.profile)) {
    return errorNodeFrom(key, [
      makeDiagnostic(
        'UI_TYPE_UNSUPPORTED_PROFILE',
        `${baseSource}.type`,
        `Component type '${node.type}' is not supported by profile '${ctx.profile}'.`,
      ),
    ]);
  }
  if (profileComponentListed(ctx.capabilities, node.type) === false) {
    return errorNodeFrom(key, [
      makeDiagnostic(
        'UI_TYPE_UNSUPPORTED_PROFILE',
        `${baseSource}.type`,
        `Component type '${node.type}' is not listed by profile '${ctx.profile}'.`,
      ),
    ]);
  }

  const evaluatedProps: JsonRecord = {};
  const bindProps = new Set<string>();
  for (const [propName, compiledValue] of Object.entries(node.props)) {
    if (compiledValue.kind === 'bind') {
      bindProps.add(propName);
      continue;
    }
    const result = evaluateCompiledToJson(ctx, compiledValue, pos.scope, `${baseSource}.props.${propName}`);
    if (!result.ok) return errorNodeFrom(key, result.diagnostics);
    evaluatedProps[propName] = result.value;
  }

  const ownFlags: RenderFlagSet = {
    disabled: bindProps.has('disabled') ? node.flags.disabled : evaluatedProps.disabled === true,
    readOnly: bindProps.has('readOnly') ? node.flags.readOnly : evaluatedProps.readOnly === true,
    required: bindProps.has('required') ? node.flags.required : evaluatedProps.required === true,
  };
  const effectiveFlags: RenderFlagSet = {
    disabled: ownFlags.disabled || pos.inherited.disabled,
    readOnly: ownFlags.readOnly || pos.inherited.readOnly,
    required: ownFlags.required || pos.inherited.required,
  };
  const nextInherited = childInheritedFlags(pos.inherited, effectiveFlags, node.inherits);

  const planProps: JsonRecord = {};
  for (const [propName, value] of Object.entries(evaluatedProps)) {
    if (bindProps.has(propName)) continue;
    if (propName === 'className') continue;
    if (node.type === 'ui/raw-html' && (propName === 'html' || propName === 'asset' || propName === 'src')) {
      continue;
    }
    planProps[propName] = value;
  }

  let bindings: Record<string, { path: string; kind: 'bind' | 'forward'; owner: string }> | undefined;
  if (node.bindings.length > 0) {
    bindings = {};
    const localLoopContext = renderLoopContextOf(pos.loops);
    for (const binding of node.bindings) {
      let bindingPath = binding.path;
      if (pos.composite !== null) {
        if (binding.kind === 'bind' && bindingPath.startsWith('values.')) {
          const rest = resolveLoopFieldPath(stripValuesRoot(bindingPath), localLoopContext);
          bindingPath = `values.${joinValuesPath(pos.composite.path, rest)}`;
        } else if (binding.kind === 'forward') {
          if (bindingPath.startsWith('values.')) {
            const rest = resolveLoopFieldPath(
              stripValuesRoot(bindingPath),
              pos.composite.callerLoopContext,
            );
            bindingPath = `values.${pos.composite.callerPath === '' ? rest : joinValuesPath(pos.composite.callerPath, rest)}`;
          } else if (binding.prop === 'name' && bindingPath.startsWith('args.')) {
            const fieldPath = resolvePlanFieldPath(node, evaluatedProps, pos);
            if (fieldPath !== null) bindingPath = `values.${fieldPath}`;
          }
        }
      }
      bindings[binding.prop] = {
        path: bindingPath,
        kind: binding.kind,
        owner: rebaseKey(binding.owner, pos.rebase),
      };
    }
  }

  let planA11y: JsonRecord | undefined;
  if (node.a11y !== undefined) {
    const a11yResult = evaluateA11y(ctx, node.a11y, pos.scope, baseSource);
    if (!a11yResult.ok) return errorNodeFrom(key, a11yResult.diagnostics);
    planA11y = a11yResult.value;
  }

  let planStyle: JsonRecord | undefined;
  if (node.style !== undefined) {
    const rawStyle: JsonRecord = {};
    if (node.style.base !== undefined) Object.assign(rawStyle, node.style.base);
    if (node.style.states !== undefined) rawStyle.states = node.style.states;
    if (node.style.breakpoints !== undefined) rawStyle.breakpoints = node.style.breakpoints;
    if (node.style.containerBreakpoints !== undefined) rawStyle.containerBreakpoints = node.style.containerBreakpoints;
    if (node.style.container !== undefined) rawStyle.container = node.style.container;
    if (node.style.transition !== undefined) rawStyle.transition = node.style.transition;
    if (node.style.animation !== undefined) rawStyle.animation = node.style.animation;
    const resolved = resolveStyle({
      style: rawStyle,
      profile: ctx.profile,
      manifest: ctx.profileManifest,
      tokens: ctx.tokens,
      scope: pos.scope,
      path: baseSource,
    });
    if (resolved.diagnostics.length > 0) {
      const errors = resolved.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
      if (errors.length > 0) return errorNodeFrom(key, errors);
      for (const diagnostic of resolved.diagnostics) ctx.diagnostics.push(cloneDiagnostic(diagnostic));
    }
    if (resolved.style !== null) planStyle = resolved.style as unknown as JsonRecord;
  }

  let rawHtml: JsonRecord | undefined;
  if (node.type === 'ui/raw-html') {
    if (node.rawHtml !== undefined) {
      rawHtml = node.rawHtml as unknown as JsonRecord;
    } else {
      const htmlValue = evaluatedProps.html;
      if (typeof htmlValue === 'string') {
        const sanitized = sanitizeRawHtml(htmlValue, {
          allowlist: ctx.rawHtmlAllowlist,
          path: `${baseSource}.props.html`,
          mode: 'html',
        });
        if (!sanitized.ok) return errorNodeFrom(key, sanitized.diagnostics);
        if (sanitized.descriptor !== undefined) rawHtml = sanitized.descriptor as unknown as JsonRecord;
      } else {
        return errorNodeFrom(key, [
          makeDiagnostic(
            'UI_RAWHTML_INVALID',
            `${baseSource}.props.html`,
            'Raw HTML html must evaluate to a string.',
          ),
        ]);
      }
    }
  }

  let planEvents: Record<string, unknown> | undefined;
  if (Object.keys(node.events).length > 0) {
    planEvents = {};
    const eventErrors: Diagnostic[] = [];
    for (const trigger of Object.keys(node.events).sort()) {
      const compiledDescriptor = node.events[trigger];
      const planDescriptor = descriptorToPlan(compiledDescriptor);
      planEvents[trigger] = planDescriptor;
      checkActionDescriptors(planDescriptor, `${baseSource}.events.${trigger}`, ctx, eventErrors);
    }
    if (eventErrors.length > 0) return errorNodeFrom(key, eventErrors);
  }

  let resolvedValidationRules: Array<Record<string, unknown>> | undefined;
  if (node.validationRules !== undefined && node.validationRules.length > 0) {
    const compositeFrame = pos.composite;
    if (compositeFrame !== null) {
      const loopContext = renderLoopContextOf(pos.loops);
      resolvedValidationRules = [];
      for (const rule of node.validationRules) {
        const rawPath = typeof rule.path === 'string' ? rule.path : '';
        const localPath =
          node.type === 'ui/form' ? rawPath : resolveLoopFieldPath(rawPath, loopContext);
        const path = joinValuesPath(compositeFrame.path, localPath);
        if (hasForbiddenSegment(path)) continue;
        resolvedValidationRules.push({
          ...(cloneJson(rule) as Record<string, unknown>),
          path,
        });
      }
    } else {
      resolvedValidationRules = (cloneJson(node.validationRules) as Array<Record<string, unknown>>).filter(
        (rule) => !(typeof rule.path === 'string' && hasForbiddenSegment(rule.path)),
      );
    }
  }
  if (node.fieldRules !== undefined && node.fieldRules.length > 0) {
    const fieldPath = resolvePlanFieldPath(node, evaluatedProps, pos);
    if (fieldPath !== null) {
      const resolved = node.fieldRules.map((rule) => ({
        path: fieldPath,
        ...(cloneJson(rule) as Record<string, unknown>),
      }));
      resolvedValidationRules = [...(resolvedValidationRules ?? []), ...resolved];
    }
  }

  collectI18nWarnings(ctx, node, evaluatedProps, bindProps, planA11y, pos.scope, pos.planPath);

  let children: RenderNode[];
  if (node.boundary === true) {
    const rawInputs: JsonRecord = {};
    for (const [inputName, callArg] of Object.entries(node.callArgs ?? {})) {
      const effectiveCallArg: CompiledValue =
        callArg.kind === 'bind'
          ? { kind: 'bind', path: resolveCallArgPath(callArg.path, pos.loops) }
          : callArg;
      const result = evaluateCallArg(ctx, effectiveCallArg, pos.scope, `${baseSource}.props.${inputName}`);
      if (!result.ok) return errorNodeFrom(key, result.diagnostics);
      rawInputs[inputName] = result.value;
    }
    const resolvedInputs = resolveScopedInputs(node.callInputs, rawInputs, `${baseSource}.props.`);
    if (resolvedInputs.errors.length > 0) return errorNodeFrom(key, resolvedInputs.errors);
    const inputs = resolvedInputs.args;
    const stateValues: JsonRecord = {};
    if (node.expansionState !== undefined) {
      const initScope: ExpressionScope = { args: inputs };
      for (const [stateKey, stateValue] of Object.entries(node.expansionState)) {
        const result = evaluateCompiledToJson(ctx, stateValue, initScope, `state.${stateKey}`);
        if (!result.ok) return errorNodeFrom(key, result.diagnostics);
        stateValues[stateKey] = result.value;
      }
    }
    const localPath = compositeInstancePath(node, pos.loops.map((loop) => loop.itemKey));
    const callerPath = pos.composite?.path ?? '';
    const fullPath = joinValuesPath(callerPath, localPath);
    const existingLocal = readValuesAtPath(pos.scope.values, localPath);
    const localValues: JsonRecord = {
      ...stateValues,
      ...(isPlainObject(existingLocal) ? existingLocal : {}),
    };
    const composite: RenderCompositeFrame = {
      path: fullPath,
      localPath,
      inputs,
      callerPath,
      callerLoopContext: renderLoopContextOf(pos.loops),
    };
    const compositeScope: ExpressionScope = {
      values: localValues,
      meta: pos.scope.meta ?? {},
      data: pos.scope.data ?? {},
      services: pos.scope.services ?? {},
      permissions: pos.scope.permissions,
      args: inputs,
    };
    ctx.callerFrames.set(key, { scope: pos.scope, loops: pos.loops, composite: pos.composite });
    children = renderNodeList(
      ctx,
      node.children,
      { ...pos, scope: compositeScope, composite, loops: [], inherited: nextInherited },
      (index) => `${pos.planPath}.children[${index}]`,
    );
  } else {
    children = renderNodeList(
      ctx,
      node.children,
      { ...pos, scope: pos.scope, inherited: nextInherited },
      (index) => `${pos.planPath}.children[${index}]`,
    );
    const slotNames = Object.keys(node.slots).sort();
    for (const slotName of slotNames) {
      const slot = node.slots[slotName];
      if (slot === undefined) continue;
      const childOrdinal = children.length;
      const childBase = `${pos.planPath}.children[${childOrdinal}]`;
      if (ctx.aborted) break;
      const slotChildren = renderNodeList(
        ctx,
        slot.children,
        { ...pos, scope: pos.scope, inherited: nextInherited },
        (index) => `${childBase}.children[${index}]`,
      );
      if (slotChildren.length === 0) continue;
      const slotNode: RenderSlotNode = { kind: 'slot', key: nextSlotKey(ctx, slotName), name: slotName, children: slotChildren };
      children.push(slotNode);
    }
  }

  const planNode: RenderElementNode = {
    kind: 'element',
    key,
    type: node.type,
    props: planProps,
    flags: effectiveFlags,
  };
  if (node.version !== undefined) planNode.version = node.version;
  if (node.id !== undefined) planNode.id = node.id;
  if (bindings !== undefined) planNode.bindings = bindings;
  if (planA11y !== undefined) planNode.a11y = planA11y;
  if (planStyle !== undefined) planNode.style = planStyle;
  if (children.length > 0) planNode.children = children;
  if (planEvents !== undefined) planNode.events = planEvents;
  if (profileDescriptorsInert(ctx.capabilities)) {
    planNode.inert = true;
  } else if (planEvents !== undefined) {
    planNode.inert = false;
  }
  if (rawHtml !== undefined) planNode.rawHtml = rawHtml;
  if (resolvedValidationRules !== undefined) planNode.validationRules = resolvedValidationRules;
  if (node.dependencies !== undefined && node.dependencies.length > 0) {
    planNode.dependencies = [...node.dependencies];
  }
  void FLAG_NAMES;
  return planNode;
}

function renderNode(ctx: RenderContext, node: CompiledNode, pos: RenderPosition): RenderNode | null {
  ctx.nodeCount += 1;
  if (ctx.nodeCount > MAX_PLAN_NODES) {
    const diagnostic = limitDiagnostic(pos.planPath, `RenderPlan node limit of ${MAX_PLAN_NODES} exceeded.`);
    markAborted(ctx, diagnostic);
    return errorNodeFrom(rebaseKey(node.key, pos.rebase), [diagnostic]);
  }
  switch (node.kind) {
    case 'error':
      return renderErrorNode(ctx, node, pos);
    case 'fragment':
      return renderFragment(ctx, node, pos);
    case 'if':
      return renderIf(ctx, node, pos);
    case 'for':
      return renderFor(ctx, node, pos);
    case 'slot':
      return renderSlot(ctx, node, pos);
    case 'component':
      return renderComponent(ctx, node, pos);
  }
}

function buildRouterMeta(router: unknown): Record<string, unknown> | undefined {
  if (!isPlainObject(router)) return undefined;
  const fields = [
    'name',
    'path',
    'params',
    'query',
    'meta',
    'matched',
    'outlet',
    'head',
    'status',
    'transition',
    'keepAlive',
  ] as const;
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (router[field] !== undefined) out[field] = cloneJson(router[field]);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Renders a canonical `CompiledDocument` into a `RenderPlan` for one profile and scope. */
export function renderPlan(
  compiled: CompiledDocument,
  options: RenderPlanOptions = { profile: 'web' },
): RenderPlanResult {
  const profileInput: unknown = options.profileManifest ?? options.profile ?? 'web';
  const resolvedProfile = resolveProfileManifest(profileInput);
  if (resolvedProfile.profile === null || resolvedProfile.capabilities === null) {
    const diagnostics =
      resolvedProfile.diagnostics.length > 0
        ? resolvedProfile.diagnostics
        : [makeDiagnostic('PROFILE_UNKNOWN', 'profile', `Unknown profile '${String(options.profile)}'.`)];
    return {
      profile: 'web',
      root: {
        kind: 'error',
        key: 'root',
        diagnostics: diagnostics.map((diagnostic) => ({ ...cloneDiagnostic(diagnostic), severity: 'error' as const })),
      },
    };
  }
  const profile: ProfileId = resolvedProfile.profile;
  const capabilities = resolvedProfile.capabilities;

  const compiledAllowlist = compiled.rawHtmlAllowlist;
  const rawHtmlAllowlist: RawHtmlAllowlist = options.rawHtmlAllowlist ?? {
    origins: [...compiledAllowlist.origins],
    tags: [...compiledAllowlist.tags],
    attributes: [...compiledAllowlist.attributes],
  };

  const baseHost: EvaluateHost = options.host ?? {};
  let logicRuntime: LogicRuntime | null = null;
  if (options.logicRuntime !== undefined) {
    const explicitLogic = options.logicRuntime.logic;
    const source =
      explicitLogic !== undefined
        ? {
            computed: explicitLogic.computed,
            handlers: explicitLogic.handlers,
            modules: Object.fromEntries(
              Object.entries(explicitLogic.modules).map(([alias, mod]) => [
                alias,
                { computed: mod.computed, handlers: mod.handlers },
              ]),
            ),
          }
        : logicSourceFromCompiled(compiled);
    logicRuntime = new LogicRuntime(source, { host: baseHost, modules: options.logicRuntime.modules });
  } else if (compiled.logic !== undefined) {
    const hasLogic =
      Object.keys(compiled.logic.computed).length > 0 ||
      Object.keys(compiled.logic.handlers).length > 0 ||
      Object.keys(compiled.logic.modules).length > 0;
    if (hasLogic) logicRuntime = new LogicRuntime(logicSourceFromCompiled(compiled), { host: baseHost });
  }
  const ctx: RenderContext = {
    compiled,
    host: logicRuntime === null ? baseHost : logicRuntime.hostWithFunctions(baseHost),
    logicRuntime,
    profile,
    capabilities,
    profileManifest: resolvedProfile.manifest,
    tokens: options.tokens,
    rawHtmlAllowlist,
    i18nCatalog: options.i18nCatalog,
    diagnostics: [],
    nodeCount: 0,
    stepCount: 0,
    slotCounters: new Map<string, number>(),
    callerFrames: new Map<string, RenderCallerFrame>(),
    aborted: false,
    abortDiagnostic: null,
  };

  for (const diagnostic of compiled.diagnostics) {
    if (diagnostic.severity === 'warning') ctx.diagnostics.push(cloneDiagnostic(diagnostic));
  }

  const preErrors: Diagnostic[] = [];
  for (const dataSource of compiled.requirements.dataSources) {
    for (const hook of ['onStart', 'onSuccess', 'onError', 'onSettled'] as const) {
      if (dataSource[hook] === undefined) continue;
      const planHook = descriptorToPlan(dataSource[hook]);
      checkEffectDescriptors(planHook, `dataSources.${dataSource.key}.${hook}`, ctx, preErrors);
    }
  }
  if (options.router !== undefined) {
    if (!isPlainObject(options.router)) {
      preErrors.push(makeDiagnostic('UI_SCHEMA_INVALID', 'router', 'Router plan metadata must be an object.'));
    } else if (!profileSupportsRouter(capabilities)) {
      preErrors.push(
        makeDiagnostic(
          'PROFILE_ROUTER_UNSUPPORTED',
          'router',
          `Profile '${profile}' does not support router metadata.`,
        ),
      );
    }
  }
  if (preErrors.length > 0) {
    return { profile, root: { kind: 'error', key: 'root', diagnostics: preErrors } };
  }

  const baseScope = normalizeScope(options.scope);
  const resolvedDocInputs = resolveScopedInputs(compiled.inputs, baseScope.args ?? {}, 'inputs.');
  if (resolvedDocInputs.errors.length > 0) {
    return { profile, root: { kind: 'error', key: 'root', diagnostics: resolvedDocInputs.errors } };
  }
  const baseArgs = resolvedDocInputs.args;
  const inputScope: ExpressionScope = { ...baseScope, args: baseArgs };
  let rootNode: RenderNode | null;

  if (compiled.root.kind === 'error') {
    rootNode = renderNode(ctx, compiled.root, {
      scope: inputScope,
      inherited: { disabled: false, readOnly: false, required: false },
      rebase: [],
      planPath: 'root',
      loops: [],
      composite: null,
    });
  } else {
    const stateValues: JsonRecord = {};
    if (compiled.state !== undefined) {
      const initScope: ExpressionScope = { args: baseArgs };
      for (const [stateKey, stateValue] of Object.entries(compiled.state)) {
        const result = evaluateCompiledToJson(ctx, stateValue, initScope, `state.${stateKey}`);
        if (!result.ok) {
          return { profile, root: { kind: 'error', key: 'root', diagnostics: result.diagnostics } };
        }
        stateValues[stateKey] = result.value;
      }
    }
    const renderScope: ExpressionScope = {
      ...inputScope,
      values: { ...stateValues, ...(baseScope.values ?? {}) },
    };
    rootNode = renderNode(ctx, compiled.root, {
      scope: renderScope,
      inherited: { disabled: false, readOnly: false, required: false },
      rebase: [],
      planPath: 'root',
      loops: [],
      composite: null,
    });
  }

  if (rootNode === null) {
    const diagnostic =
      ctx.abortDiagnostic ??
      makeDiagnostic('UI_SCHEMA_INVALID', 'root', 'Document root produced no mounted node.');
    rootNode = { kind: 'error', key: 'root', diagnostics: [diagnostic] };
  }

  const result: RenderPlanResult = { profile, root: rootNode };
  if (ctx.diagnostics.length > 0) result.diagnostics = ctx.diagnostics.map(cloneDiagnostic);
  const routerMeta = buildRouterMeta(options.router);
  if (routerMeta !== undefined) result.router = routerMeta;
  return result;
}
