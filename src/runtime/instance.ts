import type { CompiledComponentNode, CompiledDocument, CompiledNode, CompiledSlotNode } from '../compiler/types.ts';
import type { CompiledValue } from '../compiler/value.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import { authorizePathAccess } from '../expressions/permission.ts';
import type { EvaluateHost, Expression, ExpressionScope, PermissionSnapshot } from '../expressions/types.ts';
import { hasForbiddenSegment, isPlainObject, makeDiagnostic, type JsonRecord } from '../validation/common.ts';
import { BUILTIN_NORMALIZED } from '../components/builtin.ts';
import { normalizeManifest, type NormalizedManifest } from '../components/manifest.ts';
import { LogicRuntime, logicSourceFromCompiled } from './logic.ts';
import { ActionExecutor } from './actions.ts';
import {
  FormRuntime,
  parseFormPathSegments,
  resolveLoopFieldPath,
  type FieldValidationRule,
  type LoopFieldPathContext,
} from './form.ts';
import {
  compositeInstancePath,
  joinValuesPath,
  readValuesAtPath,
  stripValuesRoot,
} from '../form/composite.ts';
import { DataSourceRuntime, type DataSourceDeclaration } from './data-sources.ts';
import { OverlayManager } from './overlay.ts';
import type { DocumentRuntimeState } from './effects.ts';
import type { ActionErrorEntry, ActionResult, RuntimeHost } from './types.ts';
import { createAbortController } from './types.ts';
import type { Diagnostic } from '../expressions/errors.ts';
import { RuntimeError } from './errors.ts';
import { cloneJsonValue } from './json.ts';

const RESERVED_PATH_SEGMENTS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export interface DocumentRuntimeOptions {
  host?: RuntimeHost;
  evaluateHost?: EvaluateHost;
  initialValues?: Record<string, unknown>;
  initialMeta?: Record<string, unknown>;
  initialData?: Record<string, unknown>;
  permissions?: Record<string, unknown>;
  services?: Record<string, unknown>;
  args?: Record<string, unknown>;
  /** Node ids that exist in the document (for effect target validation). */
  nodeIds?: readonly string[];
  /** Form ids registered from `ui/form` nodes. */
  formIds?: readonly string[];
  logicsModules?: Record<string, unknown>;
  logicUses?: Record<string, { path: string; version?: string; sha256?: string }>;
  profileActions?: readonly string[] | null;
  /** web-ssr/email/print: action/command/hook/effect descriptors are inert. */
  profileInert?: boolean;
  /** Observes data-source hook execution (lifecycle labels) when hooks run. */
  dataSourceHookObserver?: (key: string, hook: 'onStart' | 'onSuccess' | 'onError' | 'onSettled') => void;
  /** Custom component manifests used to resolve event payload declarations. */
  manifests?: readonly unknown[];
  /** Host allowlist of data source names (in addition to `permissions.allowedDataKeys`). */
  allowedDataSources?: readonly string[];
}

function collectNodeIds(compiled: CompiledDocument): Set<string> {
  const ids = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!isPlainObject(node)) return;
    if (typeof node.id === 'string') ids.add(node.id);
    for (const child of Object.values(node)) walk(child);
  };
  walk(compiled.root);
  return ids;
}

function evaluateStateValue(value: CompiledValue, scope: ExpressionScope, host: EvaluateHost): unknown {
  switch (value.kind) {
    case 'literal':
      return cloneJsonValue(value.value);
    case 'expr':
      return evaluateExpression(value.ast, scope, host);
    case 'array':
      return value.items.map((item) => evaluateStateValue(item, scope, host));
    case 'object': {
      const out: JsonRecord = {};
      for (const [key, child] of Object.entries(value.value)) out[key] = evaluateStateValue(child, scope, host);
      return out;
    }
    case 'bind':
      throw new RuntimeError('UI_BIND_NOT_BINDABLE', `State initializer cannot use $bind ('${value.path}').`);
  }
}

/**
 * Evaluates document `state` initializers (spec/data-v1.md §7.2 step 3): each `$expr` runs
 * once with a scope containing only `args.<inputs>`; JSON literals are frozen as-is;
 * expression failures are fail-loud (`EXPR_*`), never a silent null.
 */
function initialValuesFromCompiled(
  compiled: CompiledDocument,
  args: Record<string, unknown>,
  host: EvaluateHost,
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  if (compiled.state === undefined) return values;
  const scope: ExpressionScope = {
    values: {},
    meta: {},
    data: {},
    services: {},
    permissions: {},
    args: cloneJsonValue(args),
  };
  for (const [name, declared] of Object.entries(compiled.state)) {
    values[name] = evaluateStateValue(declared, scope, host);
  }
  return values;
}

function dataSourceDeclarations(compiled: CompiledDocument): DataSourceDeclaration[] {
  const declarations: DataSourceDeclaration[] = [];
  for (const requirement of compiled.requirements.dataSources) {
    declarations.push({
      key: requirement.key,
      source: requirement.source,
      ...(requirement.kind !== undefined ? { kind: requirement.kind } : {}),
      ...(requirement.params !== undefined ? { params: requirement.params } : {}),
      ...(requirement.when !== undefined ? { when: requirement.when } : {}),
      ...(requirement.onStart !== undefined ? { onStart: requirement.onStart } : {}),
      ...(requirement.onSuccess !== undefined ? { onSuccess: requirement.onSuccess } : {}),
      ...(requirement.onError !== undefined ? { onError: requirement.onError } : {}),
      ...(requirement.onSettled !== undefined ? { onSettled: requirement.onSettled } : {}),
    });
  }
  return declarations;
}

/** Reserved form-instance id for the document values scope when no `ui/form` node is present (§7.3). */
export const DOCUMENT_FORM_ID = '$document';

interface FormDeclaration {
  id: string;
  mode?: string;
  rules: Record<string, FieldValidationRule[]>;
}

interface LoopPatternFrame {
  asName: string;
  /** values-relative pattern segments of the `$for` source array (item indices as `*`). */
  arrayPattern: string[] | null;
  /** values-relative pattern segments of an item of the loop (item index as `*`). */
  itemPattern: string[] | null;
}

function formatRulePattern(segments: readonly string[]): string {
  let out = '';
  for (const segment of segments) {
    if (/^\d+$/.test(segment) || segment === '*') out += `[${segment}]`;
    else out += out === '' ? segment : `.${segment}`;
  }
  return out;
}

/** Resolves a `$for` items expression to a values-relative pattern path when possible. */
function loopPatternSegments(expression: Expression, loops: readonly LoopPatternFrame[]): string[] | null {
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
    let owner: LoopPatternFrame | undefined;
    for (let i = loops.length - 1; i >= 0; i -= 1) {
      if (loops[i]?.asName === asName) { owner = loops[i]; break; }
    }
    if (owner === undefined || owner.itemPattern === null) return null;
    valuesSegments = [...owner.itemPattern, ...segments.slice(2)];
  } else if (root === '$self') {
    if (innermost === undefined || innermost.itemPattern === null) return null;
    valuesSegments = [...innermost.itemPattern, ...segments.slice(1)];
  } else {
    return null;
  }
  const resolved: string[] = [];
  for (const segment of valuesSegments) {
    if (segment === '$index') {
      resolved.push('*');
      continue;
    }
    if (segment === '$self' || segment === '$parent' || segment === '$root') return null;
    resolved.push(segment);
  }
  return resolved.length > 0 ? resolved : null;
}

/**
 * Rebases a field-rule path declared inside `$for` onto the loop items: a path starting with
 * the loop array path plus an index/wildcard segment becomes `lines[*].qty`, any other concrete
 * path is relative to the item (`qty` -> `lines[*].qty`). Outside `$for` the path is unchanged.
 */
function resolveLoopRulePattern(raw: string, frame: LoopPatternFrame | null): string {
  if (frame === null || frame.arrayPattern === null || frame.itemPattern === null) return raw;
  const rawSegments = parseFormPathSegments(raw);
  if (rawSegments.length === 0) return raw;
  const { arrayPattern, itemPattern } = frame;
  let matchesPrefix = rawSegments.length > arrayPattern.length;
  if (matchesPrefix) {
    for (let i = 0; i < arrayPattern.length; i += 1) {
      const pattern = arrayPattern[i] as string;
      const actual = rawSegments[i] as string;
      if (pattern === '*') {
        if (!(/^\d+$/.test(actual) || actual === '*' || actual === '$index')) { matchesPrefix = false; break; }
      } else if (pattern !== actual) {
        matchesPrefix = false;
        break;
      }
    }
  }
  if (matchesPrefix) {
    const next = rawSegments[arrayPattern.length] as string;
    if (next === '*' || next === '$index' || /^\d+$/.test(next)) {
      return formatRulePattern([...arrayPattern, '*', ...rawSegments.slice(arrayPattern.length + 1)]);
    }
  }
  return formatRulePattern([...itemPattern, ...rawSegments]);
}

/**
 * Derives form declarations from `compiled.validation` (the compiler strips
 * `props.validation`/`props.rules` into `validationMap[<node key>]`):
 * rules are grouped by values path and attached to the enclosing `ui/form` node.
 * An id-less `ui/form` is keyed by its compiled node key (e.g. `ui/form:0`); rules not
 * enclosed in any `ui/form` attach to the implicit document-scope form (`DOCUMENT_FORM_ID`),
 * documented in spec/data-v1.md §7.3 ("or the document values scope when no form node is
 * present").
 */
function formDeclarations(compiled: CompiledDocument): FormDeclaration[] {
  const forms: FormDeclaration[] = [];
  const byId = new Map<string, FormDeclaration>();
  let documentForm: FormDeclaration | undefined;
  const ensureDocumentForm = (): FormDeclaration => {
    if (documentForm === undefined) {
      documentForm = { id: DOCUMENT_FORM_ID, rules: {} };
      forms.push(documentForm);
      byId.set(documentForm.id, documentForm);
    }
    return documentForm;
  };
  const addRules = (form: FormDeclaration, descriptors: readonly unknown[], frame: LoopPatternFrame | null): void => {
    for (const raw of descriptors) {
      if (!isPlainObject(raw)) continue;
      const descriptor = raw as JsonRecord;
      if (typeof descriptor.path !== 'string' || typeof descriptor.type !== 'string') continue;
      if (typeof descriptor.mode === 'string') form.mode = descriptor.mode;
      const rule: FieldValidationRule = { type: descriptor.type };
      for (const [key, value] of Object.entries(descriptor)) {
        if (key === 'path' || key === 'mode') continue;
        rule[key] = cloneJsonValue(value);
      }
      const path = resolveLoopRulePattern(descriptor.path, frame);
      if (hasForbiddenSegment(path)) continue;
      if (!Object.hasOwn(form.rules, path)) form.rules[path] = [];
      (form.rules[path] as FieldValidationRule[]).push(rule);
    }
  };
  const walk = (
    node: unknown,
    formId: string | undefined,
    loops: readonly LoopPatternFrame[],
    insideComposite: boolean,
  ): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item, formId, loops, insideComposite);
      return;
    }
    if (!isPlainObject(node)) return;
    let currentForm = formId;
    if (node.type === 'ui/form') {
      const key = typeof node.key === 'string' && node.key !== '' ? node.key : undefined;
      const formKey = typeof node.id === 'string' && node.id !== '' ? node.id : key;
      if (formKey !== undefined) {
        let declaration = byId.get(formKey);
        if (declaration === undefined) {
          declaration = { id: formKey, rules: {} };
          forms.push(declaration);
          byId.set(formKey, declaration);
        }
        currentForm = formKey;
      }
    }
    let childLoops = loops;
    if (node.kind === 'for') {
      const items = node.items as Expression | undefined;
      const asName = typeof node.as === 'string' ? node.as : 'item';
      const arrayPattern = items !== undefined ? loopPatternSegments(items, loops) : null;
      const itemPattern = arrayPattern !== null ? [...arrayPattern, '*'] : null;
      childLoops = [...loops, { asName, arrayPattern, itemPattern }];
    }
    if (typeof node.key === 'string') {
      const descriptors = compiled.validation[node.key];
      if (Array.isArray(descriptors)) {
        const form = currentForm !== undefined ? byId.get(currentForm) : ensureDocumentForm();
        if (form !== undefined) {
          if (insideComposite) {
            // Composite-local rules need the runtime instance path prefix; form.mode is still
            // derived here so the form instance keeps its validation mode.
            for (const raw of descriptors) {
              if (isPlainObject(raw) && typeof raw.mode === 'string') form.mode = raw.mode;
            }
          } else {
            addRules(form, descriptors, childLoops[childLoops.length - 1] ?? null);
          }
        }
      }
    }
    if (
      currentForm === undefined &&
      Array.isArray((node as JsonRecord).fieldRules) &&
      ((node as JsonRecord).fieldRules as unknown[]).length > 0
    ) {
      ensureDocumentForm();
    }
    const isBoundary = (node as JsonRecord).boundary === true;
    for (const field of ['children', 'else', 'fallback', 'callChildren']) {
      const child = (node as JsonRecord)[field];
      if (child !== undefined) {
        walk(
          child,
          currentForm,
          childLoops,
          field === 'children' && isBoundary ? true : insideComposite,
        );
      }
    }
    // `$for` `empty` is evaluated in the parent scope (spec/language-v1.md §2.2 ControlNode), not per item.
    const empty = (node as JsonRecord).empty;
    if (empty !== undefined) walk(empty, currentForm, node.kind === 'for' ? loops : childLoops, insideComposite);
    if (Array.isArray(node.branches)) {
      for (const branch of node.branches) {
        if (isPlainObject(branch)) walk(branch.then, currentForm, childLoops, insideComposite);
      }
    }
    if (isPlainObject(node.slots)) {
      for (const slot of Object.values(node.slots)) {
        if (isPlainObject(slot)) walk(slot.children, currentForm, childLoops, insideComposite);
      }
    }
  };
  walk(compiled.root, undefined, [], false);
  return forms;
}

function findNodeForDispatch(root: CompiledNode, nodeKey: string, trigger: string, descriptor: unknown): JsonRecord | null {
  let byId: JsonRecord | null = null;
  let byKey: JsonRecord | null = null;
  let byDescriptor: JsonRecord | null = null;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (!isPlainObject(node)) return;
    if (typeof node.kind === 'string' && typeof node.key === 'string') {
      if (nodeKey !== '' && node.id === nodeKey && byId === null) byId = node;
      if (nodeKey !== '' && node.key === nodeKey && byKey === null) byKey = node;
      if (byDescriptor === null && isPlainObject(node.events) && Object.hasOwn(node.events, trigger) && node.events[trigger] === descriptor) {
        byDescriptor = node;
      }
    }
    for (const field of ['children', 'else', 'empty', 'fallback', 'callChildren']) {
      const child = (node as JsonRecord)[field];
      if (child !== undefined) walk(child);
    }
    if (Array.isArray(node.branches)) {
      for (const branch of node.branches) {
        if (isPlainObject(branch)) walk(branch.then);
      }
    }
    if (isPlainObject(node.slots)) {
      for (const slot of Object.values(node.slots)) {
        if (isPlainObject(slot)) walk(slot.children);
      }
    }
  };
  walk(root);
  return byId ?? byKey ?? byDescriptor;
}

/** Finds the `ui/form` node for a form instance id (explicit `id` or id-less compiled node key). */
function findFormNode(root: CompiledNode, formId: string): JsonRecord | null {
  let found: JsonRecord | null = null;
  const walk = (node: unknown): void => {
    if (found !== null) return;
    if (Array.isArray(node)) {
      for (const item of node) {
        if (found !== null) return;
        walk(item);
      }
      return;
    }
    if (!isPlainObject(node)) return;
    if (node.type === 'ui/form' && (node.id === formId || node.key === formId)) {
      found = node;
      return;
    }
    for (const field of ['children', 'else', 'empty', 'fallback', 'callChildren']) {
      const child = (node as JsonRecord)[field];
      if (child !== undefined) walk(child);
    }
    if (Array.isArray(node.branches)) {
      for (const branch of node.branches) {
        if (isPlainObject(branch)) walk(branch.then);
      }
    }
    if (isPlainObject(node.slots)) {
      for (const slot of Object.values(node.slots)) {
        if (isPlainObject(slot)) walk(slot.children);
      }
    }
  };
  walk(root);
  return found;
}

interface FormMountInfo {
  mounted: Set<string>;
  unmounted: Set<string>;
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

function stripValuesPrefix(path: string): string {
  return path.startsWith('values.') ? path.slice('values.'.length) : path;
}

interface CompositeFieldScope {
  /** Full values-relative instance path from the document values root. */
  path: string;
  /** Instance path relative to the caller values scope. */
  localPath: string;
  /** Resolved composite input values. */
  inputs: Record<string, unknown>;
  /** Full path of the caller composite instance ('' at the document root). */
  callerPath: string;
  /** Composite-local values object used to evaluate inner expressions. */
  values: Record<string, unknown>;
  /** Loop context active in the caller scope when the composite was expanded. */
  callerLoopContext: LoopFieldPathContext | null;
}

function fieldNameString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Resolves a component node's `name` to a values-relative field path (spec/data-v1.md §7.3). */
function resolveFieldPath(
  node: CompiledComponentNode,
  scope: ExpressionScope,
  host: EvaluateHost,
  loopContext: LoopFieldPathContext | null,
  composite: CompositeFieldScope | null,
): string | null {
  const nameProp = node.props.name;
  const nameBinding = node.bindings.find((binding) => binding.prop === 'name');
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
    const resolved =
      composite !== null && composite.callerPath !== '' ? joinValuesPath(composite.callerPath, rest) : rest;
    return hasForbiddenSegment(resolved) ? null : resolved;
  };
  const inputName = (path: string): string | null => {
    if (composite === null || !path.startsWith('args.')) return null;
    const input = path.slice('args.'.length);
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(input)) return null;
    return fieldNameString(composite.inputs[input]);
  };

  if (nameProp !== undefined) {
    if (nameProp.kind === 'literal') {
      const raw = fieldNameString(nameProp.value);
      if (raw !== null) return localPath(raw);
    } else if (nameProp.kind === 'expr') {
      try {
        const raw = fieldNameString(evaluateExpression(nameProp.ast, scope, host));
        if (raw !== null) return localPath(raw);
      } catch {
        return null;
      }
    } else if (nameProp.kind === 'bind') {
      if (composite !== null) {
        if (nameBinding?.kind === 'forward' && nameProp.path.startsWith('values.')) {
          return outerPath(nameProp.path);
        }
        const fromInput = inputName(nameProp.path);
        if (fromInput !== null) return localPath(fromInput);
        if (nameProp.path.startsWith('args.')) return null;
        const local = stripValuesRoot(nameProp.path);
        return local !== '' ? localPath(local) : null;
      }
      const path = stripValuesPrefix(nameProp.path);
      return path !== '' ? resolveLoopFieldPath(path, loopContext) : null;
    }
  }
  if (nameBinding !== undefined) {
    if (composite !== null) {
      if (nameBinding.kind === 'forward' && nameBinding.path.startsWith('values.')) {
        return outerPath(nameBinding.path);
      }
      const fromInput = inputName(nameBinding.path);
      if (fromInput !== null) return localPath(fromInput);
      if (nameBinding.path.startsWith('args.')) {
        const value = fieldNameString(composite.inputs[nameBinding.path.slice('args.'.length)]);
        return value !== null ? localPath(value) : null;
      }
      const local = stripValuesRoot(nameBinding.path);
      return local !== '' ? localPath(local) : null;
    }
    const path = stripValuesPrefix(nameBinding.path);
    if (path !== '') return resolveLoopFieldPath(path, loopContext);
  }
  return null;
}

function readScopePathValue(scope: ExpressionScope, path: string): unknown {
  const rootMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)(.*)$/.exec(path);
  if (rootMatch === null) return undefined;
  const rootName = rootMatch[1] ?? '';
  let current: unknown;
  if (rootName === 'values') current = scope.values ?? {};
  else if (rootName === 'args') current = scope.args ?? {};
  else if (rootName === 'meta') current = scope.meta ?? {};
  else if (rootName === 'data') current = scope.data ?? {};
  else if (rootName === 'services') current = scope.services ?? {};
  else if (rootName === 'permissions') current = scope.permissions;
  else return undefined;
  let rest = rootMatch[2] ?? '';
  while (rest.length > 0) {
    let segment: string;
    if (rest.startsWith('.')) {
      const match = /^\.([A-Za-z0-9_$#-]+)/.exec(rest);
      if (match === null) return undefined;
      segment = match[1] ?? '';
      rest = rest.slice(match[0].length);
    } else if (rest.startsWith('[')) {
      const match = /^\[(\d+)\]/.exec(rest);
      if (match === null) return undefined;
      segment = match[1] ?? '';
      rest = rest.slice(match[0].length);
    } else {
      return undefined;
    }
    if (current === null || typeof current !== 'object') return undefined;
    current = Array.isArray(current)
      ? current[Number(segment)]
      : (current as Record<string, unknown>)[segment];
  }
  return current;
}

function canonicalLoopKey(value: unknown): string | null {
  if (typeof value === 'string') return value.length > 0 ? value : null;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value === 'boolean') return String(value);
  return null;
}

interface LoopFrame {
  asName: string;
  /** values-relative segments of the `$for` source array (null when not a values path). */
  arraySegments: string[] | null;
  /** values-relative segments of the current item (null when the array path is unknown). */
  itemSegments: string[] | null;
  /** Source index of the current item (`$index`). */
  index: number;
  /** Canonical `$for` key (source index when the key expression is defaulted). */
  itemKey: string;
}

function loopFieldContextOf(loops: readonly LoopFrame[]): LoopFieldPathContext | null {
  const frame = loops[loops.length - 1];
  return frame !== undefined && frame.arraySegments !== null && frame.itemSegments !== null
    ? { arraySegments: frame.arraySegments, itemSegments: frame.itemSegments, index: frame.index }
    : null;
}

/** Resolves a `$for` items expression to a values-relative array path when possible. */
function loopArraySegments(expression: Expression, loops: readonly LoopFrame[]): string[] | null {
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
    let owner: LoopFrame | undefined;
    for (let i = loops.length - 1; i >= 0; i -= 1) {
      if (loops[i]?.asName === asName) { owner = loops[i]; break; }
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

/**
 * Computes, per form id, which field paths are currently mounted vs inside untaken `$if`
 * branches (and filtered-out `$for` items). Uses the same `$if`/`$for`/slot selection rules as
 * the render plan; unknown/failing expressions are conservative (treated as mounted) and composite
 * boundaries are opaque (their internal scope is local, so their children count as mounted).
 * Fields inside `$for` resolve per item against the loop array path and source index
 * (spec/data-v1.md §7.3), so `$for where` and untaken `$if` branches mark the correct item paths.
 */
interface FormTreeInfo {
  mount: Map<string, FormMountInfo>;
  fieldRules: Map<string, Map<string, FieldValidationRule[]>>;
  /** Composite state defaults materialized into the values tree, keyed by instance path. */
  defaults: Map<string, Record<string, unknown>>;
}

function collectFormMountInfo(
  compiled: CompiledDocument,
  scope: ExpressionScope,
  host: EvaluateHost,
): FormTreeInfo {
  const byForm = new Map<string, FormMountInfo>();
  const fieldRules = new Map<string, Map<string, FieldValidationRule[]>>();
  const defaults = new Map<string, Record<string, unknown>>();
  const ensure = (formId: string): FormMountInfo => {
    let info = byForm.get(formId);
    if (info === undefined) {
      info = { mounted: new Set(), unmounted: new Set() };
      byForm.set(formId, info);
    }
    return info;
  };
  const addFieldRules = (
    formId: string,
    field: string,
    rules: readonly unknown[],
  ): void => {
    if (hasForbiddenSegment(field)) return;
    let byField = fieldRules.get(formId);
    if (byField === undefined) {
      byField = new Map();
      fieldRules.set(formId, byField);
    }
    let list = byField.get(field);
    if (list === undefined) {
      list = [];
      byField.set(field, list);
    }
    for (const rule of rules) {
      if (!isPlainObject(rule)) continue;
      const normalized: JsonRecord = {};
      for (const [key, value] of Object.entries(rule)) {
        if (key === 'path' || key === 'mode') continue;
        normalized[key] = cloneJsonValue(value);
      }
      list.push(normalized as unknown as FieldValidationRule);
    }
  };
  const documentValues = scope.values ?? {};
  const callerFrames = new Map<
    string,
    {
      formId: string | undefined;
      evalScope: ExpressionScope;
      loops: readonly LoopFrame[];
      composite: CompositeFieldScope | null;
    }
  >();
  const evalBoolean = (expr: Expression, evalScope: ExpressionScope): boolean | null => {
    try {
      const value = evaluateExpression(expr, evalScope, host);
      return typeof value === 'boolean' ? value : null;
    } catch {
      return null;
    }
  };
  const walk = (
    node: unknown,
    currentFormId: string | undefined,
    mounted: boolean,
    evalScope: ExpressionScope,
    evaluateControlFlow: boolean,
    loops: readonly LoopFrame[],
    composite: CompositeFieldScope | null,
  ): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item, currentFormId, mounted, evalScope, evaluateControlFlow, loops, composite);
      return;
    }
    if (!isPlainObject(node)) return;
    const record = node as JsonRecord;
    const kind = typeof record.kind === 'string' ? record.kind : '';
    let formId = currentFormId;
    if (record.type === 'ui/form') {
      if (typeof record.id === 'string' && record.id !== '') formId = record.id;
      else if (typeof record.key === 'string' && record.key !== '') formId = record.key;
    }
    if (kind === 'if') {
      const branches = Array.isArray(record.branches) ? record.branches : [];
      if (!mounted || !evaluateControlFlow) {
        for (const branch of branches) {
          if (isPlainObject(branch)) walk(branch.then, formId, mounted, evalScope, evaluateControlFlow, loops, composite);
        }
        if (record.else !== undefined) walk(record.else, formId, mounted, evalScope, evaluateControlFlow, loops, composite);
        return;
      }
      let taken = false;
      for (const branch of branches) {
        if (!isPlainObject(branch)) continue;
        if (taken) {
          walk(branch.then, formId, false, evalScope, evaluateControlFlow, loops, composite);
          continue;
        }
        const condition = evalBoolean(branch.when as Expression, evalScope);
        if (condition === true) {
          walk(branch.then, formId, true, evalScope, evaluateControlFlow, loops, composite);
          taken = true;
        } else if (condition === false) {
          walk(branch.then, formId, false, evalScope, evaluateControlFlow, loops, composite);
        } else {
          walk(branch.then, formId, true, evalScope, evaluateControlFlow, loops, composite);
          taken = true;
        }
      }
      if (record.else !== undefined) {
        walk(record.else, formId, !taken, evalScope, evaluateControlFlow, loops, composite);
      }
      return;
    }
    if (kind === 'for') {
      if (!evaluateControlFlow) {
        walk(record.children, formId, mounted, evalScope, evaluateControlFlow, loops, composite);
        if (record.empty !== undefined) walk(record.empty, formId, false, evalScope, evaluateControlFlow, loops, composite);
        return;
      }
      let items: unknown;
      try {
        items = evaluateExpression(record.items as Expression, evalScope, host);
      } catch {
        items = undefined;
      }
      if (!Array.isArray(items)) {
        walk(record.children, formId, mounted, evalScope, evaluateControlFlow, loops, composite);
        if (record.empty !== undefined) walk(record.empty, formId, false, evalScope, evaluateControlFlow, loops, composite);
        return;
      }
      const arraySegments = loopArraySegments(record.items as Expression, loops);
      const asName = typeof record.as === 'string' ? record.as : 'item';
      const indexName = typeof record.index === 'string' ? record.index : 'index';
      const where = record.where as Expression | undefined;
      let retained = 0;
      for (let index = 0; index < items.length; index += 1) {
        const loopScope = makeLoopScope(evalScope, items[index], index, asName, indexName);
        const included = where === undefined ? true : evalBoolean(where, loopScope) !== false;
        if (included) retained += 1;
        let itemKey = String(index);
        try {
          const canonical = canonicalLoopKey(evaluateExpression(record.itemKey as Expression, loopScope, host));
          if (canonical !== null) itemKey = canonical;
        } catch {
          // conservative: fall back to the source index key
        }
        const itemSegments = arraySegments !== null ? [...arraySegments, String(index)] : null;
        const frame: LoopFrame = { asName, arraySegments, itemSegments, index, itemKey };
        walk(record.children, formId, mounted && included, loopScope, evaluateControlFlow, [...loops, frame], composite);
      }
      if (record.empty !== undefined) {
        walk(record.empty, formId, mounted && retained === 0, evalScope, evaluateControlFlow, loops, composite);
      }
      return;
    }
    if (kind === 'slot') {
      const slot = record as unknown as CompiledSlotNode;
      const slotArgs: Record<string, unknown> = {};
      if (slot.accept !== undefined) {
        for (const [argName, decl] of Object.entries(slot.accept)) {
          if (decl.default !== undefined) slotArgs[argName] = cloneJsonValue(decl.default);
        }
      }
      if (slot.args !== undefined) {
        for (const [argName, compiledValue] of Object.entries(slot.args)) {
          try {
            slotArgs[argName] = evaluateStateValue(compiledValue, evalScope, host);
          } catch {
            // conservative: a failing slot arg does not hide the field
          }
        }
      }
      const shadowArgs = (base: ExpressionScope): ExpressionScope => ({ ...base, args: { ...slotArgs } });
      const callChildren = Array.isArray(slot.callChildren) ? slot.callChildren : [];
      if (callChildren.length > 0) {
        const ownerKey = typeof slot.callOwner === 'string' ? slot.callOwner : '';
        const caller = callerFrames.get(ownerKey);
        walk(
          callChildren,
          caller !== undefined ? caller.formId : formId,
          mounted,
          shadowArgs(caller !== undefined ? caller.evalScope : evalScope),
          evaluateControlFlow,
          caller !== undefined ? caller.loops : loops,
          caller !== undefined ? caller.composite : composite,
        );
        if (slot.fallback !== undefined) {
          walk(slot.fallback, formId, false, shadowArgs(evalScope), evaluateControlFlow, loops, composite);
        }
      } else if (slot.fallback !== undefined) {
        walk(slot.fallback, formId, mounted, shadowArgs(evalScope), evaluateControlFlow, loops, composite);
      }
      return;
    }
    if (kind === 'fragment') {
      walk(record.children, formId, mounted, evalScope, evaluateControlFlow, loops, composite);
      return;
    }
    if (kind === 'component') {
      const component = record as unknown as CompiledComponentNode;
      if (component.boundary === true) {
        const inputs: Record<string, unknown> = {};
        if (component.callArgs !== undefined) {
          const callLoopContext = loopFieldContextOf(loops);
          for (const [inputName, callArg] of Object.entries(component.callArgs)) {
            if (callArg.kind === 'bind') {
              let bindPath = callArg.path;
              if (callLoopContext !== null && bindPath.startsWith('values.')) {
                const rest = stripValuesRoot(bindPath);
                if (rest !== '') bindPath = `values.${resolveLoopFieldPath(rest, callLoopContext)}`;
              }
              inputs[inputName] = readScopePathValue(evalScope, bindPath);
            } else {
              try {
                inputs[inputName] = evaluateStateValue(callArg, evalScope, host);
              } catch {
                inputs[inputName] = undefined;
              }
            }
          }
        }
        const localPath = compositeInstancePath(component, loops.map((loop) => loop.itemKey));
        const callerPath = composite?.path ?? '';
        const fullPath = joinValuesPath(callerPath, localPath);
        const stateValues: Record<string, unknown> = {};
        if (component.expansionState !== undefined) {
          const initScope: ExpressionScope = {
            values: {},
            meta: evalScope.meta,
            data: evalScope.data,
            services: evalScope.services,
            permissions: evalScope.permissions,
            args: inputs,
          };
          for (const [stateKey, stateValue] of Object.entries(component.expansionState)) {
            try {
              stateValues[stateKey] = evaluateStateValue(stateValue, initScope, host);
            } catch {
              // conservative: failing composite state initializer does not hide the field
            }
          }
        }
        if (mounted && Object.keys(stateValues).length > 0) {
          mergeDefaultsAtPath(documentValues, fullPath, stateValues);
          defaults.set(fullPath, stateValues);
        }
        let existingLocal = readValuesAtPath(documentValues, fullPath);
        if (!isPlainObject(existingLocal)) {
          const fromCallerScope = readValuesAtPath(evalScope.values, localPath);
          existingLocal = isPlainObject(fromCallerScope) ? fromCallerScope : undefined;
        }
        const localValues: Record<string, unknown> = {
          ...stateValues,
          ...(isPlainObject(existingLocal) ? existingLocal : {}),
        };
        const compositeScope: ExpressionScope = {
          values: localValues,
          meta: evalScope.meta ?? {},
          data: evalScope.data ?? {},
          services: evalScope.services ?? {},
          permissions: evalScope.permissions,
          args: inputs,
        };
        const callerLoopContext = loopFieldContextOf(loops);
        const nextComposite: CompositeFieldScope = {
          path: fullPath,
          localPath,
          inputs,
          callerPath,
          values: localValues,
          callerLoopContext,
        };
        callerFrames.set(component.key, { formId, evalScope, loops, composite });
        walk(component.children, formId, mounted, compositeScope, evaluateControlFlow, [], nextComposite);
        return;
      }
      const loopContext = loopFieldContextOf(loops);
      const field = resolveFieldPath(component, evalScope, host, loopContext, composite);
      if (field !== null) {
        const formKey = formId ?? DOCUMENT_FORM_ID;
        const info = ensure(formKey);
        (mounted ? info.mounted : info.unmounted).add(field);
        if (component.fieldRules !== undefined && component.fieldRules.length > 0) {
          addFieldRules(formKey, field, component.fieldRules);
        }
        if (
          composite !== null &&
          component.validationRules !== undefined &&
          component.validationRules.length > 0
        ) {
          addFieldRules(formKey, field, component.validationRules);
        }
      }
      if (
        composite !== null &&
        component.type === 'ui/form' &&
        component.validationRules !== undefined &&
        component.validationRules.length > 0
      ) {
        const formKey = formId ?? DOCUMENT_FORM_ID;
        for (const descriptor of component.validationRules) {
          if (!isPlainObject(descriptor)) continue;
          const rawPath = typeof descriptor.path === 'string' ? descriptor.path : '';
          if (rawPath === '') continue;
          const joined = joinValuesPath(composite.path, rawPath);
          if (hasForbiddenSegment(joined)) continue;
          addFieldRules(formKey, joined, [descriptor]);
        }
      }
      walk(component.children, formId, mounted, evalScope, evaluateControlFlow, loops, composite);
      if (isPlainObject(component.slots)) {
        for (const slot of Object.values(component.slots)) {
          if (isPlainObject(slot)) {
            walk(slot.children, formId, mounted, evalScope, evaluateControlFlow, loops, composite);
          }
        }
      }
      if (component.callChildren !== undefined) {
        walk(component.callChildren, formId, mounted, evalScope, evaluateControlFlow, loops, composite);
      }
    }
  };
  walk(compiled.root, undefined, true, scope, true, [], null);
  return { mount: byForm, fieldRules, defaults };
}

/** Merges composite `state` defaults into the document values tree without overwriting existing values. */
function mergeDefaultsAtPath(
  root: Record<string, unknown>,
  path: string,
  defaults: Record<string, unknown>,
): void {
  if (path === '' || hasForbiddenSegment(path)) return;
  const segments = parseFormPathSegments(path);
  if (segments.length === 0) return;
  let current: Record<string, unknown> = root;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i] as string;
    if (RESERVED_PATH_SEGMENTS.has(seg)) return;
    if (i === segments.length - 1) {
      const existing = Object.hasOwn(current, seg) ? current[seg] : undefined;
      if (isPlainObject(existing)) fillMissingDefaults(existing as Record<string, unknown>, defaults);
      else if (existing === undefined) current[seg] = cloneJsonValue(defaults);
      return;
    }
    const next = Object.hasOwn(current, seg) ? current[seg] : undefined;
    if (isPlainObject(next)) {
      current = next as Record<string, unknown>;
    } else if (next === undefined) {
      current[seg] = {};
      current = current[seg] as Record<string, unknown>;
    } else {
      return;
    }
  }
}

function fillMissingDefaults(target: Record<string, unknown>, defaults: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(defaults)) {
    if (RESERVED_PATH_SEGMENTS.has(key)) continue;
    const existing = Object.hasOwn(target, key) ? target[key] : undefined;
    if (existing === undefined) {
      target[key] = cloneJsonValue(value);
    } else if (isPlainObject(existing) && isPlainObject(value)) {
      fillMissingDefaults(existing as Record<string, unknown>, value as Record<string, unknown>);
    }
  }
}

/** Builds a `skipField` predicate: truly unmounted fields only (mounted anywhere wins). */
function skipFieldFor(info: FormMountInfo | undefined): (field: string) => boolean {
  if (info === undefined) return () => false;
  return (field) => info.unmounted.has(field) && !info.mounted.has(field);
}

function errorListFromErrors(errors: Record<string, unknown>): ActionErrorEntry[] {
  const list: ActionErrorEntry[] = [];
  for (const [field, raw] of Object.entries(errors)) {
    const entry = isPlainObject(raw) ? (raw as JsonRecord) : {};
    list.push({
      field,
      code: typeof entry.code === 'string' ? entry.code : 'VALIDATION_FAILED',
      ...(typeof entry.message === 'string' ? { message: entry.message } : {}),
      ...(typeof entry.messageKey === 'string' ? { messageKey: entry.messageKey } : {}),
    });
  }
  return list;
}

function buildEventPayloadIndex(manifests?: readonly unknown[]): Map<string, NormalizedManifest> {
  const index = new Map<string, NormalizedManifest>();
  for (const [type, manifest] of Object.entries(BUILTIN_NORMALIZED)) index.set(type, manifest);
  for (const raw of manifests ?? []) {
    if (!isPlainObject(raw) || typeof raw.type !== 'string') continue;
    index.set(raw.type, normalizeManifest(raw));
  }
  return index;
}

export class DocumentRuntime {
  readonly state: DocumentRuntimeState;
  readonly logic: LogicRuntime;
  readonly actions: ActionExecutor;
  readonly forms: FormRuntime;
  readonly dataSources: DataSourceRuntime;
  readonly overlays: OverlayManager;
  private readonly host: RuntimeHost;
  private readonly evaluateHost: EvaluateHost;
  private readonly nodeScope: ExpressionScope;
  private readonly compiled: CompiledDocument;
  private readonly manifestIndex: Map<string, NormalizedManifest>;
  private readonly initialValuesSnapshot: Record<string, unknown>;
  /** Keys each form currently contributes to `meta.errors`/`meta.touched`/`meta.dirty`. */
  private readonly formMetaOwned = new Map<string, { errors: Set<string>; touched: Set<string>; dirty: Set<string> }>();
  private initialValidationDone = false;

  constructor(compiled: CompiledDocument, options: DocumentRuntimeOptions = {}) {
    this.compiled = compiled;
    this.host = options.host ?? {};
    this.evaluateHost = options.evaluateHost ?? {};
    this.manifestIndex = buildEventPayloadIndex(options.manifests);

    const initialValues = options.initialValues !== undefined
      ? options.initialValues
      : initialValuesFromCompiled(compiled, options.args ?? {}, this.evaluateHost);
    this.state = {
      values: cloneJsonValue(initialValues) as Record<string, unknown>,
      meta: cloneJsonValue(options.initialMeta ?? {}) as Record<string, unknown>,
      data: cloneJsonValue(options.initialData ?? {}) as Record<string, unknown>,
      services: cloneJsonValue(options.services ?? {}) as Record<string, unknown>,
      permissions: cloneJsonValue(options.permissions ?? {}) as Record<string, unknown>,
      args: cloneJsonValue(options.args ?? {}) as Record<string, unknown>,
      initialValues: cloneJsonValue(initialValues) as Record<string, unknown>,
    };
    this.initialValuesSnapshot = cloneJsonValue(initialValues) as Record<string, unknown>;
    if (!isPlainObject(this.state.meta.pending)) this.state.meta.pending = {};
    if (!isPlainObject(this.state.meta.errors)) this.state.meta.errors = {};
    if (!isPlainObject(this.state.meta.touched)) this.state.meta.touched = {};
    if (!isPlainObject(this.state.meta.dirty)) this.state.meta.dirty = {};
    if (!isPlainObject(this.state.meta.data)) this.state.meta.data = {};

    this.nodeScope = {
      values: this.state.values,
      meta: this.state.meta,
      data: this.state.data,
      services: this.state.services,
      permissions: this.state.permissions,
      args: this.state.args,
    };
    // §7.3: composite `state` defaults are materialized into the values tree before the
    // initial snapshot is frozen, so validation and dirty tracking use the same baseline.
    collectFormMountInfo(compiled, this.nodeScope, this.evaluateHost);
    this.state.initialValues = cloneJsonValue(this.state.values) as Record<string, unknown>;
    this.initialValuesSnapshot = cloneJsonValue(this.state.values) as Record<string, unknown>;

    const nodeIds = new Set(options.nodeIds ?? collectNodeIds(compiled));
    const dataSourceKeys = new Set(dataSourceDeclarations(compiled).map((d) => d.key));

    this.logic = new LogicRuntime(logicSourceFromCompiled(compiled), {
      host: this.evaluateHost,
      modules: options.logicsModules,
      uses: options.logicUses,
      callAction: (descriptor, scope, signal) =>
        this.actions.dispatchCallAction(descriptor, { ...this.nodeScope, ...scope }, signal),
    });

    const forms = new FormRuntime({
      host: this.evaluateHost,
      sharedValues: this.state.values,
      resolveValidator: (name) => {
        if (!this.logic.hasExport(name)) return null;
        if (this.logic.exportKind(name) !== 'computed') return null;
        return (input) => {
          const value = this.logic.evaluateComputed(name, [input.value, input.values, input.name], this.nodeScope);
          if (typeof value === 'boolean') return value;
          if (isPlainObject(value) && typeof value.valid === 'boolean') {
            return {
              valid: value.valid,
              ...(typeof value.messageKey === 'string' ? { messageKey: value.messageKey } : {}),
              ...(typeof value.message === 'string' ? { message: value.message } : {}),
            };
          }
          throw new RuntimeError('VALIDATION_RULE_TYPE', `Custom validator '${name}' must return a boolean or { valid }.`);
        };
      },
      diagnosticSink: (d) => this.emit(d),
      dynamicRules: (formId) => {
        const treeInfo = collectFormMountInfo(this.compiled, this.currentScope(), this.evaluateHost);
        this.absorbMaterializedDefaults(treeInfo);
        const byField = treeInfo.fieldRules.get(formId);
        if (byField === undefined) return undefined;
        const rules: Record<string, FieldValidationRule[]> = {};
        for (const [field, list] of byField) rules[field] = list;
        return rules;
      },
    });
    this.forms = forms;
    const declarations = formDeclarations(compiled);
    for (const form of declarations) {
      forms.registerForm({
        id: form.id,
        mode: form.mode,
        rules: form.rules,
        initialValues: this.state.initialValues,
        currentValues: this.state.values,
      });
    }
    const knownFormIds = new Set([...declarations.map((f) => f.id), ...(options.formIds ?? [])]);

    const allowedDataSources = options.allowedDataSources;
    this.dataSources = new DataSourceRuntime({
      host: this.host,
      state: this.state,
      evaluateHost: this.evaluateHost,
      scope: () => this.currentScope(),
      effectContextExtras: {
        nodeIds,
        resetForm: (formId) => this.resetForm(formId),
        knownFormIds,
      },
      canLoadSource: (source, key) => {
        if (allowedDataSources !== undefined && !allowedDataSources.includes(source)) return false;
        const snapshot = this.state.permissions as PermissionSnapshot;
        return authorizePathAccess('data', { kind: 'property', name: key }, snapshot).allowed;
      },
      hookObserver: options.dataSourceHookObserver,
    });
    this.dataSources.registerAll(dataSourceDeclarations(compiled));
    if (isPlainObject(options.initialData)) {
      this.dataSources.seedInitialData(options.initialData as Record<string, unknown>);
    }

    this.actions = new ActionExecutor({
      host: this.host,
      evaluateHost: this.evaluateHost,
      state: this.state,
      logic: this.logic,
      clock: this.host.clock,
      nodeIds,
      dataSourceKeys,
      refreshDataSource: (key) => this.dataSources.refresh(key),
      invalidateDataSource: (key) => this.dataSources.invalidate(key),
      resetForm: (formId) => this.resetForm(formId),
      knownFormIds,
      profileActions: options.profileActions ?? null,
      profileInert: options.profileInert === true,
    });

    this.overlays = new OverlayManager({ enabled: true });
  }

  private emit(diagnostic: Diagnostic): void {
    this.host.diagnosticSink?.(diagnostic);
  }

  private absorbMaterializedDefaults(info: FormTreeInfo): void {
    if (info.defaults.size === 0) return;
    for (const [path, defaults] of info.defaults) {
      mergeDefaultsAtPath(this.state.initialValues, path, defaults);
      mergeDefaultsAtPath(this.initialValuesSnapshot, path, defaults);
      for (const formId of this.forms.formIds()) {
        const form = this.forms.getForm(formId);
        if (form !== undefined) mergeDefaultsAtPath(form.initialValues, path, defaults);
      }
    }
  }

  currentScope(extra?: ExpressionScope): ExpressionScope {
    return {
      values: this.state.values,
      meta: this.state.meta,
      data: this.state.data,
      services: this.state.services,
      permissions: this.state.permissions,
      args: this.state.args,
      ...(extra ?? {}),
    };
  }

  private resolveDispatchNode(nodeKey: string, trigger: string, descriptor: unknown): { nodeKey: string; node: JsonRecord | null } {
    const node = findNodeForDispatch(this.compiled.root, nodeKey, trigger, descriptor);
    if (node === null) return { nodeKey: nodeKey === '' ? 'node' : nodeKey, node: null };
    const resolvedKey = typeof node.id === 'string' ? node.id : typeof node.key === 'string' ? node.key : (nodeKey === '' ? 'node' : nodeKey);
    return { nodeKey: resolvedKey, node };
  }

  /** Builds `args` per spec/data-v1.md §3.3: `args.event` always; `args.value` only when declared. */
  private buildEventScopeArgs(node: JsonRecord | null, trigger: string, eventArgs?: Record<string, unknown>): Record<string, unknown> {
    const event = eventArgs !== undefined ? cloneJsonValue(eventArgs) : {};
    const args: Record<string, unknown> = { ...this.state.args, event };
    const type = typeof node?.type === 'string' ? node.type : undefined;
    const manifest = type !== undefined ? this.manifestIndex.get(type) : undefined;
    const payloadDeclaration = manifest?.events?.[trigger]?.payload;
    if (payloadDeclaration !== undefined && Object.hasOwn(payloadDeclaration, 'value')) {
      args.value = event.value;
    }
    return args;
  }

  /**
   * Dispatches a node event (trigger) with the given payload args. A `submit` trigger on a
   * `ui/form` node routes through the single §7.3 submit pipeline (validation first, bound
   * submit dispatch, `args.event = { values }`); every other trigger dispatches directly.
   */
  async dispatchEvent(nodeKey: string, trigger: string, descriptor: unknown, eventArgs?: Record<string, unknown>): Promise<ActionResult> {
    const resolved = this.resolveDispatchNode(nodeKey, trigger, descriptor);
    if (trigger === 'submit' && resolved.node !== null && resolved.node.type === 'ui/form') {
      const node = resolved.node;
      const formId = typeof node.id === 'string' && node.id !== ''
        ? node.id
        : typeof node.key === 'string' && node.key !== '' ? node.key : resolved.nodeKey;
      if (this.forms.hasForm(formId)) {
        const outcome = await this.runSubmitPipeline(formId, node, descriptor);
        if (outcome.result !== undefined) return outcome.result;
        return {
          ok: outcome.valid,
          data: null,
          errors: outcome.errors,
          errorList: errorListFromErrors(outcome.errors as Record<string, unknown>),
          effects: [],
        };
      }
    }
    const args = this.buildEventScopeArgs(resolved.node, trigger, eventArgs);
    const scope = this.currentScope({ args });
    return this.actions.dispatchList(descriptor, { scope, nodeKey: resolved.nodeKey, trigger });
  }

  /**
   * §7.3 submit pipeline entry point (`ui/form` submit event, `submit` command or form submit
   * action): validates all fields (local rules + preserved server errors), emits `invalid` with
   * `{ errors }` and skips the submit action when invalid, otherwise emits `submit` with
   * `{ values }` and runs the form's submit action/command (explicit descriptor or the bound
   * `ui/form.events.submit`) exactly once with `args.event = { values }`. Server errors from the
   * action result are auto-mapped into `meta.errors`; double-submit is ignored while in flight.
   */
  async submitForm(formId: string, submitDescriptor?: unknown): Promise<{ valid: boolean; errors: Record<string, unknown>; result?: ActionResult }> {
    if (!this.forms.hasForm(formId)) {
      this.emit(makeDiagnostic('UI_FORM_TARGET_UNKNOWN', formId, `Unknown form '${formId}'.`));
      return { valid: false, errors: {} };
    }
    const node = findFormNode(this.compiled.root, formId);
    const outcome = await this.runSubmitPipeline(formId, node, submitDescriptor);
    return {
      valid: outcome.valid,
      errors: outcome.errors,
      ...(outcome.result !== undefined ? { result: outcome.result } : {}),
    };
  }

  private async runSubmitPipeline(
    formId: string,
    node: JsonRecord | null,
    submitDescriptor?: unknown,
  ): Promise<{ valid: boolean; errors: Record<string, unknown>; result?: ActionResult }> {
    const form = this.forms.getForm(formId);
    if (form === undefined) {
      this.emit(makeDiagnostic('UI_FORM_TARGET_UNKNOWN', formId, `Unknown form '${formId}'.`));
      return { valid: false, errors: {} };
    }
    // §7.3 step 4: a second submit while one is pending is ignored with no state change.
    if (form.submitInFlight) return { valid: false, errors: { ...form.errors } };
    const treeInfo = collectFormMountInfo(this.compiled, this.currentScope(), this.evaluateHost);
    this.absorbMaterializedDefaults(treeInfo);
    const mountInfo = treeInfo.mount.get(formId);
    const mountedField = (field: string): boolean => mountInfo?.mounted.has(field) === true;
    const validation = this.forms.validateAll(formId, this.currentScope(), {
      skipField: skipFieldFor(mountInfo),
      isMountedField: mountedField,
    });
    if (!validation.valid) {
      // §7.3 step 3: invalid -> emit invalid, no submit emit, no submit action, no pending.
      this.host.events?.emit?.({ event: 'invalid', payload: { errors: validation.errors } });
      this.syncFormMeta(formId);
      return { valid: false, errors: validation.errors };
    }
    // §7.3 step 4: valid -> emit submit with { values } and run the bound submit action once.
    const values = cloneJsonValue(form.values) as Record<string, unknown>;
    this.host.events?.emit?.({ event: 'submit', payload: { values } });
    this.syncFormMeta(formId);
    const boundDescriptor = submitDescriptor !== undefined
      ? submitDescriptor
      : isPlainObject(node?.events) ? (node?.events as JsonRecord).submit : undefined;
    if (boundDescriptor === undefined) return { valid: true, errors: {} };
    const resolvedNodeKey = node !== null
      ? (typeof node.id === 'string' && node.id !== '' ? node.id : typeof node.key === 'string' && node.key !== '' ? node.key : formId)
      : formId;
    const args = this.buildEventScopeArgs(node, 'submit', { values });
    const scope = this.currentScope({ args });
    form.submitInFlight = true;
    try {
      const result = await this.actions.dispatchList(boundDescriptor, { scope, nodeKey: resolvedNodeKey, trigger: 'submit' });
      if (!result.ok) {
        this.forms.applyServerErrors(formId, result.errors, result.errorList);
        this.syncFormMeta(formId);
      }
      return { valid: result.ok, errors: result.ok ? {} : { ...form.errors }, result };
    } finally {
      form.submitInFlight = false;
    }
  }

  /** Field change bridge: updates form values/touched/dirty/validation and syncs `meta`. */
  onFieldChange(formId: string, field: string, value: unknown): void {
    if (!this.forms.hasForm(formId)) return;
    this.absorbMaterializedDefaults(
      collectFormMountInfo(this.compiled, this.currentScope(), this.evaluateHost),
    );
    this.forms.onFieldChange(formId, field, value, this.currentScope());
    this.syncFormMeta(formId);
  }

  /** Field blur bridge: marks touched and validates per form mode. */
  onFieldBlur(formId: string, field: string): void {
    if (!this.forms.hasForm(formId)) return;
    this.absorbMaterializedDefaults(
      collectFormMountInfo(this.compiled, this.currentScope(), this.evaluateHost),
    );
    this.forms.onFieldBlur(formId, field, this.currentScope());
    this.syncFormMeta(formId);
  }

  resetForm(formId?: string): void {
    if (formId !== undefined && !this.forms.hasForm(formId)) {
      this.emit(makeDiagnostic('UI_FORM_TARGET_UNKNOWN', formId, `Unknown form '${formId}'.`));
      return;
    }
    if (formId === undefined && !this.forms.hasAnyForm()) {
      replaceValuesInPlace(this.state.values, this.initialValuesSnapshot);
      this.state.meta.errors = {};
      this.state.meta.touched = {};
      this.state.meta.dirty = {};
      return;
    }
    const targetFormId = formId ?? this.forms.formIds()[0];
    const cleared = this.forms.resetForm(formId);
    if (targetFormId !== undefined) this.formMetaOwned.delete(targetFormId);
    const form = formId === undefined ? undefined : this.forms.getForm(formId);
    if (form !== undefined && this.state.values !== form.values) {
      replaceValuesInPlace(this.state.values, form.values);
    }
    const clearedSet = new Set(cleared);
    for (const bucket of [this.state.meta.errors, this.state.meta.touched, this.state.meta.dirty]) {
      if (!isPlainObject(bucket)) continue;
      for (const path of clearedSet) delete (bucket as JsonRecord)[path];
      // Keep entries owned by other forms / generic server errors.
    }
  }

  private syncFormMeta(formId: string): void {
    const form = this.forms.getForm(formId);
    if (form === undefined) return;
    let owned = this.formMetaOwned.get(formId);
    if (owned === undefined) {
      owned = { errors: new Set(), touched: new Set(), dirty: new Set() };
      this.formMetaOwned.set(formId, owned);
    }
    this.syncMetaBucket('errors', form.errors, owned.errors, formId);
    this.syncMetaBucket('touched', form.touched, owned.touched, formId);
    this.syncMetaBucket('dirty', form.dirty, owned.dirty, formId);
    if (this.state.values !== form.values) replaceValuesInPlace(this.state.values, form.values);
  }

  /**
   * Mirrors one form bucket into `meta.<bucket>` exactly: keys the form no longer contributes
   * are removed (restored from another form if that form still contributes them), while keys not
   * owned by this form (other forms, generic/unrelated server errors, `setError` effects) are
   * preserved untouched.
   */
  private syncMetaBucket(
    bucketName: 'errors' | 'touched' | 'dirty',
    entries: Record<string, unknown>,
    owned: Set<string>,
    formId: string,
  ): void {
    const current = isPlainObject(this.state.meta[bucketName])
      ? (this.state.meta[bucketName] as JsonRecord)
      : {};
    const next: JsonRecord = { ...current };
    for (const field of owned) {
      if (Object.hasOwn(entries, field)) continue;
      let replacement: { found: boolean; value?: unknown } = { found: false };
      for (const otherId of this.forms.formIds()) {
        if (otherId === formId) continue;
        const other = this.forms.getForm(otherId);
        if (other === undefined) continue;
        const otherEntries = bucketName === 'errors'
          ? other.errors
          : bucketName === 'touched' ? other.touched : other.dirty;
        if (Object.hasOwn(otherEntries, field)) {
          replacement = { found: true, value: otherEntries[field] };
        }
      }
      if (replacement.found) next[field] = replacement.value;
      else delete next[field];
    }
    for (const [field, value] of Object.entries(entries)) next[field] = value;
    this.state.meta[bucketName] = next;
    owned.clear();
    for (const field of Object.keys(entries)) owned.add(field);
  }

  /**
   * Mounts the document runtime: loads enabled data sources, then runs the §7.2 step 7 initial
   * validation pass for `onChange` forms with non-empty initial values (once per instance).
   */
  async mount(): Promise<void> {
    await this.dataSources.sync();
    if (this.initialValidationDone) return;
    this.initialValidationDone = true;
    const treeInfo = collectFormMountInfo(this.compiled, this.currentScope(), this.evaluateHost);
    this.absorbMaterializedDefaults(treeInfo);
    for (const formId of this.forms.formIds()) {
      const form = this.forms.getForm(formId);
      if (form === undefined || form.mode !== 'onChange') continue;
      this.forms.validateInitialValues(formId, this.currentScope(), {
        skipField: skipFieldFor(treeInfo.mount.get(formId)),
      });
      this.syncFormMeta(formId);
    }
  }

  /** Loads (or reloads) data sources after a scope change. */
  async syncDataSources(): Promise<void> {
    await this.dataSources.sync();
  }

  /** Cancels all in-flight work (unmount). */
  unmount(): void {
    this.actions.cancelAll();
    this.dataSources.cancelAll();
    this.overlays.reset();
  }

  /** Snapshot of runtime state for hydration seeding / tests. */
  snapshot(): { values: Record<string, unknown>; meta: Record<string, unknown>; data: Record<string, unknown> } {
    return {
      values: cloneJsonValue(this.state.values) as Record<string, unknown>,
      meta: cloneJsonValue(this.state.meta) as Record<string, unknown>,
      data: cloneJsonValue(this.state.data) as Record<string, unknown>,
    };
  }

  createAbortSignal(): { signal: ReturnType<typeof createAbortController>['signal'] } {
    return { signal: createAbortController().signal };
  }
}

function replaceValuesInPlace(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const key of Object.keys(target)) delete target[key];
  for (const [key, value] of Object.entries(source)) target[key] = cloneJsonValue(value);
}

export function createDocumentRuntime(compiled: CompiledDocument, options: DocumentRuntimeOptions = {}): DocumentRuntime {
  return new DocumentRuntime(compiled, options);
}
