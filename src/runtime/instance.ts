import type { CompiledDocument } from '../compiler/types.ts';
import type { EvaluateHost, ExpressionScope } from '../expressions/types.ts';
import { isPlainObject, makeDiagnostic, type JsonRecord } from '../validation/common.ts';
import { cloneJson } from '../compiler/value.ts';
import { LogicRuntime, logicSourceFromCompiled } from './logic.ts';
import { ActionExecutor } from './actions.ts';
import { FormRuntime, type FieldValidationRule } from './form.ts';
import { DataSourceRuntime, type DataSourceDeclaration } from './data-sources.ts';
import { OverlayManager } from './overlay.ts';
import type { DocumentRuntimeState } from './effects.ts';
import type { ActionResult, RuntimeHost } from './types.ts';
import { createAbortController } from './types.ts';
import type { Diagnostic } from '../expressions/errors.ts';
import { RuntimeError } from './errors.ts';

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
  /** Observes data-source hook execution (lifecycle labels) when hooks run. */
  dataSourceHookObserver?: (key: string, hook: 'onStart' | 'onSuccess' | 'onError' | 'onSettled') => void;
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

function initialValuesFromCompiled(compiled: CompiledDocument): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  if (compiled.state === undefined) return values;
  for (const [name, declared] of Object.entries(compiled.state)) {
    if (declared.kind === 'literal') values[name] = cloneJson(declared.value);
    else if (declared.kind === 'object' || declared.kind === 'array') values[name] = cloneJson(declared);
    else values[name] = null;
  }
  return values;
}

function dataSourceDeclarations(compiled: CompiledDocument): DataSourceDeclaration[] {
  const declarations: DataSourceDeclaration[] = [];
  for (const requirement of compiled.requirements.dataSources) {
    declarations.push({
      key: requirement.key,
      source: requirement.source,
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

function formDeclarations(compiled: CompiledDocument): Array<{ id: string; mode?: string; rules?: Record<string, FieldValidationRule[]> }> {
  const forms: Array<{ id: string; mode?: string; rules?: Record<string, FieldValidationRule[]> }> = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!isPlainObject(node)) return;
    if (node.type === 'ui/form' && typeof node.id === 'string') {
      const props = isPlainObject(node.props) ? (node.props as JsonRecord) : {};
      const validation = props.validation;
      let mode: string | undefined;
      let rules: Record<string, FieldValidationRule[]> | undefined;
      if (isPlainObject(validation)) {
        if (typeof validation.mode === 'string') mode = validation.mode;
        if (isPlainObject(validation.rules)) rules = validation.rules as Record<string, FieldValidationRule[]>;
      }
      forms.push({ id: node.id, mode, rules });
    }
    for (const child of Object.values(node)) walk(child);
  };
  walk(compiled.root);
  return forms;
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

  constructor(compiled: CompiledDocument, options: DocumentRuntimeOptions = {}) {
    this.host = options.host ?? {};
    this.evaluateHost = options.evaluateHost ?? {};

    const initialValues = options.initialValues ?? initialValuesFromCompiled(compiled);
    this.state = {
      values: cloneJson(initialValues) as Record<string, unknown>,
      meta: cloneJson(options.initialMeta ?? {}) as Record<string, unknown>,
      data: cloneJson(options.initialData ?? {}) as Record<string, unknown>,
      services: cloneJson(options.services ?? {}) as Record<string, unknown>,
      permissions: cloneJson(options.permissions ?? {}) as Record<string, unknown>,
      args: cloneJson(options.args ?? {}) as Record<string, unknown>,
      initialValues: cloneJson(initialValues) as Record<string, unknown>,
    };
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
    for (const form of formDeclarations(compiled)) {
      forms.registerForm({
        id: form.id,
        mode: form.mode,
        rules: form.rules,
        initialValues: this.state.initialValues,
        currentValues: this.state.values,
      });
    }
    const knownFormIds = new Set(forms instanceof FormRuntime ? [...formDeclarations(compiled).map((f) => f.id), ...(options.formIds ?? [])] : []);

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
      canLoadSource: undefined,
      hookObserver: options.dataSourceHookObserver,
    });
    this.dataSources.registerAll(dataSourceDeclarations(compiled));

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

  /** Dispatches a node event (trigger) with the given payload args. */
  async dispatchEvent(nodeKey: string, trigger: string, descriptor: unknown, eventArgs?: Record<string, unknown>): Promise<ActionResult> {
    const scope = this.currentScope(eventArgs !== undefined ? { args: { ...this.state.args, ...eventArgs } } : {});
    return this.actions.dispatchList(descriptor, { scope, nodeKey, trigger });
  }

  /** §7.3 submit pipeline: validate all; invalid -> emit invalid, no submit action. */
  async submitForm(formId: string, submitDescriptor?: unknown): Promise<{ valid: boolean; errors: Record<string, unknown>; result?: ActionResult }> {
    const form = this.forms.getForm(formId);
    if (form === undefined) {
      this.emit(makeDiagnostic('UI_FORM_TARGET_UNKNOWN', formId, `Unknown form '${formId}'.`));
      return { valid: false, errors: {} };
    }
    if (form.submitInFlight) return { valid: false, errors: { ...form.errors } };
    const validation = this.forms.validateAll(formId, this.currentScope());
    if (!validation.valid) {
      this.host.events?.emit?.({ event: 'invalid', payload: { errors: validation.errors } });
      this.syncFormMeta(formId);
      return { valid: false, errors: validation.errors };
    }
    this.host.events?.emit?.({ event: 'submit', payload: { values: cloneJson(this.state.values) } });
    this.syncFormMeta(formId);
    if (submitDescriptor === undefined) return { valid: true, errors: {} };
    form.submitInFlight = true;
    try {
      const result = await this.actions.dispatchList(submitDescriptor, { scope: this.currentScope(), nodeKey: formId, trigger: 'submit' });
      if (!result.ok) {
        this.forms.applyServerErrors(formId, result.errors, result.errorList);
        this.syncFormMeta(formId);
      }
      return { valid: result.ok, errors: result.ok ? {} : { ...form.errors }, result };
    } finally {
      form.submitInFlight = false;
    }
  }

  resetForm(formId?: string): void {
    this.forms.resetForm(formId);
    const form = formId === undefined ? undefined : this.forms.getForm(formId);
    if (form !== undefined) {
      this.state.values = cloneJson(form.values) as Record<string, unknown>;
      this.state.meta.errors = cloneJson(form.errors) as Record<string, unknown>;
      this.state.meta.touched = cloneJson(form.touched) as Record<string, unknown>;
      this.state.meta.dirty = cloneJson(form.dirty) as Record<string, unknown>;
    } else {
      this.state.values = cloneJson(this.state.initialValues) as Record<string, unknown>;
      this.state.meta.errors = {};
      this.state.meta.touched = {};
      this.state.meta.dirty = {};
    }
  }

  private syncFormMeta(formId: string): void {
    const form = this.forms.getForm(formId);
    if (form === undefined) return;
    this.state.meta.errors = { ...(isPlainObject(this.state.meta.errors) ? this.state.meta.errors : {}), ...form.errors };
    this.state.meta.touched = { ...(isPlainObject(this.state.meta.touched) ? this.state.meta.touched : {}), ...form.touched };
    this.state.meta.dirty = { ...(isPlainObject(this.state.meta.dirty) ? this.state.meta.dirty : {}), ...form.dirty };
    this.state.values = form.values;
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
    this.dataSources.cancelAll();
    this.overlays.reset();
  }

  /** Snapshot of runtime state for hydration seeding / tests. */
  snapshot(): { values: Record<string, unknown>; meta: Record<string, unknown>; data: Record<string, unknown> } {
    return {
      values: cloneJson(this.state.values) as Record<string, unknown>,
      meta: cloneJson(this.state.meta) as Record<string, unknown>,
      data: cloneJson(this.state.data) as Record<string, unknown>,
    };
  }

  createAbortSignal(): { signal: ReturnType<typeof createAbortController>['signal'] } {
    return { signal: createAbortController().signal };
  }
}

export function createDocumentRuntime(compiled: CompiledDocument, options: DocumentRuntimeOptions = {}): DocumentRuntime {
  return new DocumentRuntime(compiled, options);
}
