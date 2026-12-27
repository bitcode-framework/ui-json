import type { CompiledComponentNode, CompiledDocument, CompiledNode } from '../compiler/types.ts';
import type { CompiledValue } from '../compiler/value.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import { authorizePathAccess } from '../expressions/permission.ts';
import type { EvaluateHost, Expression, ExpressionScope, PermissionSnapshot } from '../expressions/types.ts';
import { isPlainObject, makeDiagnostic, type JsonRecord } from '../validation/common.ts';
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
import { DataSourceRuntime, type DataSourceDeclaration } from './data-sources.ts';
import { OverlayManager } from './overlay.ts';
import type { DocumentRuntimeState } from './effects.ts';
import type { ActionErrorEntry, ActionResult, RuntimeHost } from './types.ts';
import { createAbortController } from './types.ts';
import type { Diagnostic } from '../expressions/errors.ts';
import { RuntimeError } from './errors.ts';
import { cloneJsonValue } from './json.ts';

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
      if (!Object.hasOwn(form.rules, path)) form.rules[path] = [];
      (form.rules[path] as FieldValidationRule[]).push(rule);
    }
  };
  const walk = (node: unknown, formId: string | undefined, loops: readonly LoopPatternFrame[]): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item, formId, loops);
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
        if (form !== undefined) addRules(form, descriptors, childLoops[childLoops.length - 1] ?? null);
      }
    }
    if (
      currentForm === undefined &&
      Array.isArray((node as JsonRecord).fieldRules) &&
      ((node as JsonRecord).fieldRules as unknown[]).length > 0
    ) {
      ensureDocumentForm();
    }
    for (const field of ['children', 'else', 'fallback', 'callChildren']) {
      const child = (node as JsonRecord)[field];
      if (child !== undefined) walk(child, currentForm, childLoops);
    }
    // `$for` `empty` is evaluated in the parent scope (spec/language-v1.md §2.2 ControlNode), not per item.
    const empty = (node as JsonRecord).empty;
    if (empty !== undefined) walk(empty, currentForm, node.kind === 'for' ? loops : childLoops);
    if (Array.isArray(node.branches)) {
      for (const branch of node.branches) {
        if (isPlainObject(branch)) walk(branch.then, currentForm, childLoops);
      }
    }
    if (isPlainObject(node.slots)) {
      for (const slot of Object.values(node.slots)) {
        if (isPlainObject(slot)) walk(slot.children, currentForm, childLoops);
      }
    }
  };
  walk(compiled.root, undefined, []);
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

/** Resolves a compiled field `name` prop to a values-relative field path. */
function evaluateFieldName(
  compiled: CompiledValue | undefined,
  scope: ExpressionScope,
  host: EvaluateHost,
): string | null {
  if (compiled === undefined) return null;
  if (compiled.kind === 'literal') {
    return typeof compiled.value === 'string' && compiled.value !== '' ? compiled.value : null;
  }
  if (compiled.kind === 'bind') {
    const path = stripValuesPrefix(compiled.path);
    return path !== '' ? path : null;
  }
  if (compiled.kind === 'expr') {
    try {
      const value = evaluateExpression(compiled.ast, scope, host);
      return typeof value === 'string' && value !== '' ? value : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Values-relative field path of a component node, resolved against the enclosing `$for` item. */
function fieldPathOfNode(
  node: CompiledComponentNode,
  scope: ExpressionScope,
  host: EvaluateHost,
  loopContext: LoopFieldPathContext | null,
): string | null {
  const fromName = evaluateFieldName(node.props.name, scope, host);
  if (fromName !== null) return resolveLoopFieldPath(fromName, loopContext);
  for (const binding of node.bindings) {
    if (binding.prop !== 'name') continue;
    const path = stripValuesPrefix(binding.path);
    if (path !== '') return resolveLoopFieldPath(path, loopContext);
  }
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
}

function collectFormMountInfo(
  compiled: CompiledDocument,
  scope: ExpressionScope,
  host: EvaluateHost,
): FormTreeInfo {
  const byForm = new Map<string, FormMountInfo>();
  const fieldRules = new Map<string, Map<string, FieldValidationRule[]>>();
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
      if (isPlainObject(rule)) list.push(cloneJsonValue(rule) as unknown as FieldValidationRule);
    }
  };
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
  ): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item, currentFormId, mounted, evalScope, evaluateControlFlow, loops);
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
          if (isPlainObject(branch)) walk(branch.then, formId, mounted, evalScope, evaluateControlFlow, loops);
        }
        if (record.else !== undefined) walk(record.else, formId, mounted, evalScope, evaluateControlFlow, loops);
        return;
      }
      let taken = false;
      for (const branch of branches) {
        if (!isPlainObject(branch)) continue;
        if (taken) {
          walk(branch.then, formId, false, evalScope, evaluateControlFlow, loops);
          continue;
        }
        const condition = evalBoolean(branch.when as Expression, evalScope);
        if (condition === true) {
          walk(branch.then, formId, true, evalScope, evaluateControlFlow, loops);
          taken = true;
        } else if (condition === false) {
          walk(branch.then, formId, false, evalScope, evaluateControlFlow, loops);
        } else {
          walk(branch.then, formId, true, evalScope, evaluateControlFlow, loops);
          taken = true;
        }
      }
      if (record.else !== undefined) {
        walk(record.else, formId, !taken, evalScope, evaluateControlFlow, loops);
      }
      return;
    }
    if (kind === 'for') {
      if (!evaluateControlFlow) {
        walk(record.children, formId, mounted, evalScope, evaluateControlFlow, loops);
        if (record.empty !== undefined) walk(record.empty, formId, false, evalScope, evaluateControlFlow, loops);
        return;
      }
      let items: unknown;
      try {
        items = evaluateExpression(record.items as Expression, evalScope, host);
      } catch {
        items = undefined;
      }
      if (!Array.isArray(items)) {
        walk(record.children, formId, mounted, evalScope, evaluateControlFlow, loops);
        if (record.empty !== undefined) walk(record.empty, formId, false, evalScope, evaluateControlFlow, loops);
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
        const itemSegments = arraySegments !== null ? [...arraySegments, String(index)] : null;
        const frame: LoopFrame = { asName, arraySegments, itemSegments, index };
        walk(record.children, formId, mounted && included, loopScope, evaluateControlFlow, [...loops, frame]);
      }
      if (record.empty !== undefined) {
        walk(record.empty, formId, mounted && retained === 0, evalScope, evaluateControlFlow, loops);
      }
      return;
    }
    if (kind === 'slot') {
      const callChildren = Array.isArray(record.callChildren) ? record.callChildren : [];
      if (callChildren.length > 0) {
        walk(callChildren, formId, mounted, evalScope, evaluateControlFlow, loops);
        if (record.fallback !== undefined) walk(record.fallback, formId, false, evalScope, evaluateControlFlow, loops);
      } else if (record.fallback !== undefined) {
        walk(record.fallback, formId, mounted, evalScope, evaluateControlFlow, loops);
      }
      return;
    }
    if (kind === 'fragment') {
      walk(record.children, formId, mounted, evalScope, evaluateControlFlow, loops);
      return;
    }
    if (kind === 'component') {
      const component = record as unknown as CompiledComponentNode;
      const frame = loops[loops.length - 1];
      const loopContext: LoopFieldPathContext | null =
        frame !== undefined && frame.arraySegments !== null && frame.itemSegments !== null
          ? { arraySegments: frame.arraySegments, itemSegments: frame.itemSegments, index: frame.index }
          : null;
      const field = fieldPathOfNode(component, evalScope, host, loopContext);
      if (field !== null) {
        const formKey = formId ?? DOCUMENT_FORM_ID;
        const info = ensure(formKey);
        (mounted ? info.mounted : info.unmounted).add(field);
        if (component.fieldRules !== undefined && component.fieldRules.length > 0) {
          addFieldRules(formKey, field, component.fieldRules);
        }
      }
      const childEvaluateControlFlow = evaluateControlFlow && component.boundary !== true;
      walk(component.children, formId, mounted, evalScope, childEvaluateControlFlow, loops);
      if (isPlainObject(component.slots)) {
        for (const slot of Object.values(component.slots)) {
          if (isPlainObject(slot)) {
            walk(slot.children, formId, mounted, evalScope, childEvaluateControlFlow, loops);
          }
        }
      }
      if (component.callChildren !== undefined) {
        walk(component.callChildren, formId, mounted, evalScope, childEvaluateControlFlow, loops);
      }
    }
  };
  walk(compiled.root, undefined, true, scope, true, []);
  return { mount: byForm, fieldRules };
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
    const mountInfo = treeInfo.mount.get(formId);
    const validation = this.forms.validateAll(formId, this.currentScope(), { skipField: skipFieldFor(mountInfo) });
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
    this.forms.onFieldChange(formId, field, value, this.currentScope());
    this.syncFormMeta(formId);
  }

  /** Field blur bridge: marks touched and validates per form mode. */
  onFieldBlur(formId: string, field: string): void {
    if (!this.forms.hasForm(formId)) return;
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
