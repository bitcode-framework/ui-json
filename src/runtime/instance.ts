import type { CompiledDocument, CompiledNode } from '../compiler/types.ts';
import type { CompiledValue } from '../compiler/value.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import { authorizePathAccess } from '../expressions/permission.ts';
import type { EvaluateHost, ExpressionScope, PermissionSnapshot } from '../expressions/types.ts';
import { isPlainObject, makeDiagnostic, type JsonRecord } from '../validation/common.ts';
import { BUILTIN_NORMALIZED } from '../components/builtin.ts';
import { normalizeManifest, type NormalizedManifest } from '../components/manifest.ts';
import { LogicRuntime, logicSourceFromCompiled } from './logic.ts';
import { ActionExecutor } from './actions.ts';
import { FormRuntime, type FieldValidationRule } from './form.ts';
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
  const addRules = (form: FormDeclaration, descriptors: readonly unknown[]): void => {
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
      if (!Object.hasOwn(form.rules, descriptor.path)) form.rules[descriptor.path] = [];
      (form.rules[descriptor.path] as FieldValidationRule[]).push(rule);
    }
  };
  const walk = (node: unknown, formId: string | undefined): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item, formId);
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
    if (typeof node.key === 'string') {
      const descriptors = compiled.validation[node.key];
      if (Array.isArray(descriptors)) {
        const form = currentForm !== undefined ? byId.get(currentForm) : ensureDocumentForm();
        if (form !== undefined) addRules(form, descriptors);
      }
    }
    for (const field of ['children', 'else', 'empty', 'fallback', 'callChildren']) {
      const child = (node as JsonRecord)[field];
      if (child !== undefined) walk(child, currentForm);
    }
    if (Array.isArray(node.branches)) {
      for (const branch of node.branches) {
        if (isPlainObject(branch)) walk(branch.then, currentForm);
      }
    }
    if (isPlainObject(node.slots)) {
      for (const slot of Object.values(node.slots)) {
        if (isPlainObject(slot)) walk(slot.children, currentForm);
      }
    }
  };
  walk(compiled.root, undefined);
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
    const validation = this.forms.validateAll(formId, this.currentScope());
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
    const cleared = this.forms.resetForm(formId);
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
    this.state.meta.errors = { ...(isPlainObject(this.state.meta.errors) ? this.state.meta.errors : {}), ...form.errors };
    this.state.meta.touched = { ...(isPlainObject(this.state.meta.touched) ? this.state.meta.touched : {}), ...form.touched };
    this.state.meta.dirty = { ...(isPlainObject(this.state.meta.dirty) ? this.state.meta.dirty : {}), ...form.dirty };
    if (this.state.values !== form.values) replaceValuesInPlace(this.state.values, form.values);
  }

  /** Mounts the document runtime: loads enabled data sources. */
  async mount(): Promise<void> {
    await this.dataSources.sync();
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
