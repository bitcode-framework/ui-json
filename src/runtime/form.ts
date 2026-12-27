import { evaluateExpression } from '../expressions/evaluate.ts';
import { parseExpressionText } from '../expressions/text.ts';
import type { EvaluateHost, ExpressionScope } from '../expressions/types.ts';
import { CONCRETE_FORM_PATH_RE } from '../form/rules.ts';
import {
  hasForbiddenSegment,
  isForbiddenSegmentName,
  isPlainObject,
  makeDiagnostic,
  type JsonRecord,
} from '../validation/common.ts';
import { cloneJsonValue } from './json.ts';
import { RuntimeError, diagnosticOf } from './errors.ts';
import type { Diagnostic } from '../expressions/errors.ts';
import type { RuntimeDiagnosticSink, ValidatorResolver } from './types.ts';

export type ValidationMode = 'onSubmit' | 'onChange' | 'onBlur';

export interface FieldValidationRule {
  type: string;
  messageKey?: string;
  message?: string;
  when?: unknown;
  params?: unknown;
  value?: unknown;
  pattern?: unknown;
  field?: unknown;
  validator?: unknown;
  [key: string]: unknown;
}

export interface ValidationErrorEntry {
  code: string;
  messageKey?: string;
  message?: string;
  params?: Record<string, unknown>;
}

export interface FormInstanceState {
  id: string;
  mode: ValidationMode;
  values: Record<string, unknown>;
  initialValues: Record<string, unknown>;
  touched: Record<string, boolean>;
  dirty: Record<string, boolean>;
  /** values-relative path -> first validation error (spec §7.4: first error stored). */
  errors: Record<string, ValidationErrorEntry>;
  submitted: boolean;
  submitInFlight: boolean;
  validating: Record<string, boolean>;
  rules: Record<string, FieldValidationRule[]>;
}

const RULE_TYPES: ReadonlySet<string> = new Set([
  'required', 'minLength', 'maxLength', 'min', 'max', 'minItems', 'maxItems',
  'email', 'url', 'uuid', 'ip', 'numeric', 'integer', 'alpha', 'alphaNum', 'hexColor',
  'matches', 'sameAs', 'custom',
]);

const VALIDATE_BUILTIN: Record<string, string> = {
  email: 'validate.isEmail',
  url: 'validate.isURL',
  uuid: 'validate.isUUID',
  ip: 'validate.isIP',
  numeric: 'validate.isNumeric',
  alpha: 'validate.isAlpha',
  alphaNum: 'validate.isAlphaNum',
  hexColor: 'validate.isHexColor',
};

function deepEqualValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqualValue(item, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => deepEqualValue(a[k], b[k]));
  }
  return false;
}

/** §7.4 `isEmpty` semantics: null, missing, "", [], {} fail `required`; false/0 are valid. */
export function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value === '';
  if (Array.isArray(value)) return value.length === 0;
  if (isPlainObject(value)) return Object.keys(value).length === 0;
  return false;
}

/** True when the value tree contains at least one non-empty leaf (§7.2 step 7). */
function hasNonEmptyValue(value: unknown): boolean {
  if (isEmptyValue(value)) return false;
  if (Array.isArray(value)) return value.some((item) => hasNonEmptyValue(item));
  if (isPlainObject(value)) return Object.values(value).some((item) => hasNonEmptyValue(item));
  return true;
}

function lengthOf(value: unknown): number {
  if (typeof value === 'string' || Array.isArray(value)) return value.length;
  return -1;
}

/** Parses a values-relative path into segments (`lines[0].qty` -> `['lines', '0', 'qty']`). */
export function parseFormPathSegments(path: string): string[] {
  const segments: string[] = [];
  for (const segment of path.split('.')) {
    if (segment === '') continue;
    const match = /^([^\[\]]*)((?:\[[^\]]*\])*)$/.exec(segment);
    if (match === null) { segments.push(segment); continue; }
    if (match[1] !== '') segments.push(match[1]);
    const brackets = match[2].match(/\[[^\]]*\]/g) ?? [];
    for (const bracket of brackets) segments.push(bracket.slice(1, -1));
  }
  return segments;
}

/** Serializes path segments to the canonical concrete form path: array indices use brackets. */
export function formatFormPath(segments: readonly string[]): string {
  let out = '';
  for (const segment of segments) {
    if (/^\d+$/.test(segment)) out += `[${segment}]`;
    else out += out === '' ? segment : `.${segment}`;
  }
  return out;
}

export function getPathValue(root: Record<string, unknown>, path: string): unknown {
  if (hasForbiddenSegment(path)) return undefined;
  const segments = parseFormPathSegments(path);
  if (segments.some((segment) => isForbiddenSegmentName(segment))) return undefined;
  let current: unknown = root;
  for (const seg of segments) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) current = current[Number(seg)];
    else if (isPlainObject(current)) current = Object.hasOwn(current, seg) ? current[seg] : undefined;
    else return undefined;
  }
  return current;
}

export function setPathValue(root: Record<string, unknown>, path: string, value: unknown): void {
  const segments = parseFormPathSegments(path);
  if (segments.length === 0) throw new RuntimeError('FORM_PATH_INVALID', 'Path must not be empty.');
  if (hasForbiddenSegment(path) || segments.some((segment) => isForbiddenSegmentName(segment))) {
    throw new RuntimeError('FORM_PATH_INVALID', `Path '${path}' contains a forbidden segment.`);
  }
  let current: Record<string, unknown> | unknown[] = root;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i] as string;
    const nextSeg = segments[i + 1] as string;
    const wantArray = /^\d+$/.test(nextSeg);
    let child: unknown;
    if (Array.isArray(current)) {
      const idx = Number(seg);
      child = current[idx];
      if (child === undefined || child === null || typeof child !== 'object') {
        child = wantArray ? [] : {};
        current[idx] = child;
      }
    } else {
      child = Object.hasOwn(current, seg) ? current[seg] : undefined;
      if (child === undefined || child === null || typeof child !== 'object') {
        child = wantArray ? [] : {};
        current[seg] = child;
      }
    }
    current = child as Record<string, unknown> | unknown[];
  }
  const last = segments[segments.length - 1] as string;
  if (Array.isArray(current)) current[Number(last)] = value;
  else current[last] = value;
}

function readPathSegment(parent: unknown, segment: string): unknown {
  if (Array.isArray(parent)) return /^\d+$/.test(segment) ? parent[Number(segment)] : undefined;
  if (isPlainObject(parent)) return Object.hasOwn(parent, segment) ? parent[segment] : undefined;
  return undefined;
}

/** Expands `[*]` segments into concrete `lines[0].qty` paths (spec/data-v1.md §7.4). */
export function expandWildcard(pattern: string, valuesRoot: Record<string, unknown>): string[] {
  if (!pattern.includes('[*]')) return [pattern];
  const segments = parseFormPathSegments(pattern);
  const expanded: string[] = [];
  const walk = (position: number, current: unknown, prefix: string[]): void => {
    if (position >= segments.length) {
      const path = formatFormPath(prefix);
      if (CONCRETE_FORM_PATH_RE.test(path)) expanded.push(path);
      return;
    }
    const segment = segments[position] as string;
    if (segment === '*') {
      if (!Array.isArray(current)) return;
      for (let index = 0; index < current.length; index += 1) {
        walk(position + 1, current[index], [...prefix, String(index)]);
      }
      return;
    }
    walk(position + 1, readPathSegment(current, segment), [...prefix, segment]);
  };
  walk(0, valuesRoot, []);
  return expanded;
}

/** Loop-item context for resolving a field `name` inside `$for` (spec/data-v1.md §7.3). */
export interface LoopFieldPathContext {
  /** values-relative segments of the `$for` source array (e.g. `['lines']`). */
  arraySegments: readonly string[];
  /** values-relative segments of the current item (e.g. `['lines', '0']`). */
  itemSegments: readonly string[];
  /** Source index of the current item (`$index`). */
  index: number;
}

/**
 * Resolves a field `name` inside `$for` against the current item: a name that starts with the
 * loop array path plus an index/wildcard segment (`lines[0].qty`, `lines[*].qty`,
 * `lines[$index].qty`) is rebased to the item's source index; any other concrete path is
 * relative to the item (`qty` -> `lines[0].qty`).
 */
export function resolveLoopFieldPath(raw: string, context: LoopFieldPathContext | null): string {
  if (context === null) return raw;
  const rawSegments = parseFormPathSegments(raw);
  if (rawSegments.length === 0) return raw;
  const { arraySegments, itemSegments, index } = context;
  let prefixed = rawSegments.length > arraySegments.length;
  if (prefixed) {
    for (let i = 0; i < arraySegments.length; i += 1) {
      if (rawSegments[i] !== arraySegments[i]) { prefixed = false; break; }
    }
  }
  if (prefixed) {
    const next = rawSegments[arraySegments.length] as string;
    if (next === '*' || next === '$index' || /^\d+$/.test(next)) {
      return formatFormPath([...arraySegments, String(index), ...rawSegments.slice(arraySegments.length + 1)]);
    }
  }
  if (!CONCRETE_FORM_PATH_RE.test(raw)) return raw;
  return formatFormPath([...itemSegments, ...rawSegments]);
}

function isSafeIntegerValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isSafeInteger(value);
  if (typeof value === 'string') return /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value));
  return false;
}

function unsafePattern(pattern: string): boolean {
  return /\\[1-9]|\(\?<=|\(\?<!|\(\?=|\(\?!/.test(pattern);
}

interface RuleOutcome {
  valid: boolean;
  code: string;
  typeError?: boolean;
}

function evalWhen(
  rule: FieldValidationRule,
  value: unknown,
  valuesRoot: Record<string, unknown>,
  name: string,
  scope: ExpressionScope,
  host: EvaluateHost,
): boolean {
  if (rule.when === undefined) return true;
  const ruleScope: ExpressionScope = {
    ...scope,
    values: scope.values ?? valuesRoot,
    args: { ...(scope.args ?? {}), value, values: valuesRoot, name },
  };
  let evaluated: unknown;
  if (typeof rule.when === 'boolean') evaluated = rule.when;
  else if (typeof rule.when === 'string') {
    try { evaluated = evaluateExpression(parseExpressionText(rule.when), ruleScope, host); }
    catch (error) { throw new RuntimeError('VALIDATION_RULE_TYPE', `Rule when evaluation failed: ${error instanceof Error ? error.message : String(error)}`); }
  } else if (isPlainObject(rule.when) && typeof rule.when.kind === 'string') {
    evaluated = evaluateExpression(rule.when as never, ruleScope, host);
  } else {
    evaluated = rule.when;
  }
  if (typeof evaluated !== 'boolean') {
    throw new RuntimeError('VALIDATION_RULE_TYPE', 'Validation rule "when" must evaluate to a boolean.');
  }
  return evaluated;
}

function evalParams(
  rule: FieldValidationRule,
  value: unknown,
  valuesRoot: Record<string, unknown>,
  name: string,
  scope: ExpressionScope,
  host: EvaluateHost,
): Record<string, unknown> | undefined {
  if (rule.params === undefined) return undefined;
  const ruleScope: ExpressionScope = {
    ...scope,
    values: scope.values ?? valuesRoot,
    args: { ...(scope.args ?? {}), value, values: valuesRoot, name },
  };
  const evaluate = (raw: unknown): unknown => {
    if (isPlainObject(raw) && Object.hasOwn(raw, '$expr') && typeof raw['$expr'] === 'string') {
      return evaluateExpression(parseExpressionText(raw['$expr'] as string), ruleScope, host);
    }
    if (isPlainObject(raw) && typeof raw.kind === 'string') {
      return evaluateExpression(raw as never, ruleScope, host);
    }
    if (Array.isArray(raw)) return raw.map(evaluate);
    if (isPlainObject(raw)) {
      const out: JsonRecord = {};
      for (const [k, child] of Object.entries(raw)) out[k] = evaluate(child);
      return out;
    }
    return raw;
  };
  const evaluated = evaluate(rule.params);
  return isPlainObject(evaluated) ? (evaluated as Record<string, unknown>) : undefined;
}

function applyRule(
  rule: FieldValidationRule,
  value: unknown,
  valuesRoot: Record<string, unknown>,
  name: string,
  deps: { resolveValidator?: ValidatorResolver; scope: ExpressionScope; host: EvaluateHost },
): RuleOutcome {
  const type = rule.type;
  if (!RULE_TYPES.has(type)) return { valid: false, code: 'VALIDATION_RULE_UNKNOWN' };
  if (type === 'required') {
    return { valid: !isEmptyValue(value), code: 'VALIDATION_REQUIRED' };
  }
  if (isEmptyValue(value)) return { valid: true, code: '' };
  switch (type) {
    case 'minLength': {
      const len = lengthOf(value);
      if (len < 0) return { valid: false, code: 'VALIDATION_RULE_TYPE', typeError: true };
      return { valid: len >= Number(rule.value), code: 'VALIDATION_MINLENGTH' };
    }
    case 'maxLength': {
      const len = lengthOf(value);
      if (len < 0) return { valid: false, code: 'VALIDATION_RULE_TYPE', typeError: true };
      return { valid: len <= Number(rule.value), code: 'VALIDATION_MAXLENGTH' };
    }
    case 'min': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return { valid: false, code: 'VALIDATION_RULE_TYPE', typeError: true };
      return { valid: value >= Number(rule.value), code: 'VALIDATION_MIN' };
    }
    case 'max': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return { valid: false, code: 'VALIDATION_RULE_TYPE', typeError: true };
      return { valid: value <= Number(rule.value), code: 'VALIDATION_MAX' };
    }
    case 'minItems': {
      if (!Array.isArray(value)) return { valid: false, code: 'VALIDATION_RULE_TYPE', typeError: true };
      return { valid: value.length >= Number(rule.value), code: 'VALIDATION_MINITEMS' };
    }
    case 'maxItems': {
      if (!Array.isArray(value)) return { valid: false, code: 'VALIDATION_RULE_TYPE', typeError: true };
      return { valid: value.length <= Number(rule.value), code: 'VALIDATION_MAXITEMS' };
    }
    case 'integer':
      return { valid: isSafeIntegerValue(value), code: 'VALIDATION_INTEGER' };
    case 'numeric': {
      if (typeof value === 'number') return { valid: Number.isFinite(value), code: 'VALIDATION_NUMERIC' };
      if (typeof value !== 'string') return { valid: false, code: 'VALIDATION_NUMERIC' };
      return { valid: evaluateExpression({ kind: 'call', fn: 'validate.isNumeric', args: [{ kind: 'literal', value }] }, {}, deps.host) === true, code: 'VALIDATION_NUMERIC' };
    }
    case 'matches': {
      if (typeof value !== 'string') return { valid: false, code: 'VALIDATION_RULE_TYPE', typeError: true };
      const pattern = typeof rule.pattern === 'string' ? rule.pattern : '';
      if (pattern === '' || pattern.length > 256 || unsafePattern(pattern)) {
        return { valid: false, code: 'VALIDATION_PATTERN_INVALID' };
      }
      let re: RegExp;
      try { re = new RegExp(`^(?:${pattern})$`); } catch { return { valid: false, code: 'VALIDATION_PATTERN_INVALID' }; }
      return { valid: re.test(value), code: 'VALIDATION_MATCHES' };
    }
    case 'sameAs': {
      const field = typeof rule.field === 'string' ? rule.field : '';
      if (field === '' || field.includes('[*]')) return { valid: false, code: 'FORM_PATH_INVALID' };
      const other = getPathValue(valuesRoot, field);
      if (other === undefined) return { valid: false, code: 'VALIDATION_SAMEAS' };
      return { valid: deepEqualValue(value, other), code: 'VALIDATION_SAMEAS' };
    }
    case 'custom': {
      const validatorName = typeof rule.validator === 'string' ? rule.validator : '';
      if (deps.resolveValidator === undefined) return { valid: false, code: 'VALIDATION_VALIDATOR_UNRESOLVED' };
      const fn = deps.resolveValidator(validatorName);
      if (fn === null) return { valid: false, code: 'VALIDATION_VALIDATOR_UNRESOLVED' };
      const scope: ExpressionScope = { ...deps.scope, values: deps.scope.values ?? valuesRoot, args: { ...(deps.scope.args ?? {}), value, values: valuesRoot, name } };
      let outcome: boolean | { valid: boolean; messageKey?: string; message?: string };
      try { outcome = fn({ value, values: valuesRoot, name, scope }); }
      catch { return { valid: false, code: 'VALIDATION_RULE_TYPE', typeError: true }; }
      if (typeof outcome === 'boolean') return { valid: outcome, code: 'VALIDATION_CUSTOM' };
      if (isPlainObject(outcome) && typeof outcome.valid === 'boolean') return { valid: outcome.valid, code: 'VALIDATION_CUSTOM' };
      return { valid: false, code: 'VALIDATION_RULE_TYPE', typeError: true };
    }
    default: {
      const builtin = VALIDATE_BUILTIN[type];
      if (builtin === undefined) return { valid: false, code: 'VALIDATION_RULE_UNKNOWN' };
      if (typeof value !== 'string') return { valid: false, code: `VALIDATION_${type.toUpperCase()}` };
      const result = evaluateExpression({ kind: 'call', fn: builtin, args: [{ kind: 'literal', value }] }, {}, deps.host);
      return { valid: result === true, code: `VALIDATION_${type.toUpperCase()}` };
    }
  }
}

function ruleErrorEntry(
  rule: FieldValidationRule,
  outcome: RuleOutcome,
  value: unknown,
  valuesRoot: Record<string, unknown>,
  name: string,
  scope: ExpressionScope,
  host: EvaluateHost,
): ValidationErrorEntry {
  const params = evalParams(rule, value, valuesRoot, name, scope, host);
  const entry: ValidationErrorEntry = { code: outcome.code };
  if (rule.messageKey !== undefined) entry.messageKey = rule.messageKey as string;
  else if (rule.message !== undefined) entry.message = rule.message as string;
  else entry.messageKey = `validation.${rule.type}`;
  if (params !== undefined) entry.params = params;
  return entry;
}

export interface FormRuntimeOptions {
  host?: EvaluateHost;
  resolveValidator?: ValidatorResolver;
  diagnosticSink?: RuntimeDiagnosticSink;
  /**
   * Live values tree shared with the document runtime (`DocumentRuntime.state.values`).
   * When provided, every form instance reads/writes this same object so `setValue`
   * and field edits stay in sync (spec/data-v1.md §7.3).
   */
  sharedValues?: Record<string, unknown>;
  /**
   * Field rules whose values path is only known at runtime (field `props.rules` with a
   * `$expr`/`$bind` `name`). Returns concrete path -> rules for the current scope; rules are
   * appended after the form's static rules in declared order (spec/data-v1.md §7.4).
   */
  dynamicRules?: (formId: string, scope: ExpressionScope) => Record<string, FieldValidationRule[]> | undefined;
}

export class FormRuntime {
  private readonly instances = new Map<string, FormInstanceState>();
  private readonly host: EvaluateHost;
  private readonly resolveValidator: ValidatorResolver | undefined;
  private readonly sink: RuntimeDiagnosticSink | undefined;
  private readonly sharedValues: Record<string, unknown> | undefined;
  private readonly dynamicRules: FormRuntimeOptions['dynamicRules'];

  constructor(options: FormRuntimeOptions = {}) {
    this.host = options.host ?? {};
    this.resolveValidator = options.resolveValidator;
    this.sink = options.diagnosticSink;
    this.sharedValues = options.sharedValues;
    this.dynamicRules = options.dynamicRules;
  }

  registerForm(input: {
    id: string;
    mode?: string;
    rules?: Record<string, FieldValidationRule[]>;
    initialValues?: Record<string, unknown>;
    currentValues?: Record<string, unknown>;
  }): FormInstanceState {
    const mode: ValidationMode =
      input.mode === 'onChange' || input.mode === 'onBlur' ? input.mode : 'onSubmit';
    const initialValues = cloneJsonValue(input.initialValues ?? input.currentValues ?? this.sharedValues ?? {}) as Record<string, unknown>;
    const liveValues = this.sharedValues ?? cloneJsonValue(initialValues) as Record<string, unknown>;
    const state: FormInstanceState = {
      id: input.id,
      mode,
      values: liveValues,
      initialValues: cloneJsonValue(initialValues) as Record<string, unknown>,
      touched: {},
      dirty: {},
      errors: {},
      submitted: false,
      submitInFlight: false,
      validating: {},
      rules: input.rules ?? {},
    };
    this.instances.set(input.id, state);
    return state;
  }

  getForm(id: string): FormInstanceState | undefined {
    return this.instances.get(id);
  }

  /** Registered form instance ids in deterministic registration order. */
  formIds(): string[] {
    return [...this.instances.keys()];
  }

  hasForm(id: string): boolean {
    return this.instances.has(id);
  }

  hasAnyForm(): boolean {
    return this.instances.size > 0;
  }

  private emit(diagnostic: Diagnostic): void {
    this.sink?.(diagnostic);
  }

  /** Static rules merged with runtime-resolved dynamic field rules (in declared order). */
  private rulesFor(
    formId: string,
    form: FormInstanceState,
    scope: ExpressionScope,
  ): Record<string, FieldValidationRule[]> {
    if (this.dynamicRules === undefined) return form.rules;
    const extra = this.dynamicRules(formId, scope);
    if (extra === undefined) return form.rules;
    const merged: Record<string, FieldValidationRule[]> = {};
    for (const [pattern, rules] of Object.entries(form.rules)) merged[pattern] = [...rules];
    for (const [pattern, rules] of Object.entries(extra)) {
      const existing = merged[pattern];
      if (existing === undefined) merged[pattern] = [...rules];
      else existing.push(...rules);
    }
    return merged;
  }

  private validateFieldWithRules(
    form: FormInstanceState,
    field: string,
    scope: ExpressionScope,
    rulesMap: Record<string, FieldValidationRule[]>,
    extraRules?: readonly FieldValidationRule[],
  ): ValidationErrorEntry | null {
    if (hasForbiddenSegment(field)) {
      this.emit(makeDiagnostic('FORM_PATH_INVALID', field, `Field path '${field}' contains a forbidden segment.`));
      return null;
    }
    const rules: FieldValidationRule[] = [];
    for (const [pattern, patternRules] of Object.entries(rulesMap)) {
      if (pattern === field || expandWildcard(pattern, form.values).includes(field)) rules.push(...patternRules);
    }
    if (extraRules !== undefined) rules.push(...extraRules);
    if (rules.length === 0) return null;
    const value = getPathValue(form.values, field);
    for (const rule of rules) {
      if (!this.ruleApplies(rule, value, form, field, scope)) continue;
      const outcome = applyRule(rule, value, form.values, field, {
        resolveValidator: this.resolveValidator,
        scope,
        host: this.host,
      });
      if (!outcome.valid) {
        const entry = ruleErrorEntry(rule, outcome, value, form.values, field, scope, this.host);
        form.errors[field] = entry;
        return entry;
      }
    }
    delete form.errors[field];
    return null;
  }

  /**
   * Effective rules for a concrete path: form-level exact/wildcard first, then field rules
   * supplied via `extraRules` (field `props.rules`), in declared order. First failing rule
   * wins; `meta.errors[path]` stores that first error. Returns null when valid.
   */
  validateField(
    formId: string,
    field: string,
    scope: ExpressionScope = {},
    extraRules?: readonly FieldValidationRule[],
  ): ValidationErrorEntry | null {
    const form = this.instances.get(formId);
    if (form === undefined) {
      this.emit(makeDiagnostic('UI_FORM_TARGET_UNKNOWN', formId, `Unknown form '${formId}'.`));
      return null;
    }
    const rulesMap = this.rulesFor(formId, form, scope);
    return this.validateFieldWithRules(form, field, scope, rulesMap, extraRules);
  }

  private ruleApplies(
    rule: FieldValidationRule,
    value: unknown,
    form: FormInstanceState,
    field: string,
    scope: ExpressionScope,
  ): boolean {
    try {
      return evalWhen(rule, value, form.values, field, scope, this.host);
    } catch (error) {
      this.emit(diagnosticOf(error, 'VALIDATION_RULE_TYPE'));
      return false;
    }
  }

  /**
   * §7.3 submit validation: every mounted field, regardless of mode; marks validated fields
   * touched. Unmounted `$if` subtree fields (`options.skipField`) are not validated, their
   * existing errors/touched entries are retained, and they do not block validity (§7.3 step 1-3).
   */
  validateAll(
    formId: string,
    scope: ExpressionScope = {},
    options: {
      skipField?: (field: string) => boolean;
      isMountedField?: (field: string) => boolean;
    } = {},
  ): { valid: boolean; errors: Record<string, ValidationErrorEntry> } {
    const form = this.instances.get(formId);
    if (form === undefined) {
      this.emit(makeDiagnostic('UI_FORM_TARGET_UNKNOWN', formId, `Unknown form '${formId}'.`));
      return { valid: true, errors: {} };
    }
    form.submitted = true;
    const rulesMap = this.rulesFor(formId, form, scope);
    const fields = new Set<string>();
    for (const pattern of Object.keys(rulesMap)) {
      for (const field of expandWildcard(pattern, form.values)) fields.add(field);
    }
    const skipField = options.skipField;
    const isSkipped = (field: string): boolean => skipField !== undefined && skipField(field);
    const isMountedField = options.isMountedField;
    // §7.3 step 3: previously mapped server errors for mounted fields that are not validated
    // in this pass stay present and keep the form invalid; entries for unmounted fields
    // (including stale paths from a renamed/removed field) are retained but do not block
    // (§7.3 step 1-3, §7.4 `$if` unmount, §7.3 composite instances).
    const preserved: Record<string, ValidationErrorEntry> = {};
    const retainedUnmounted = new Set<string>();
    for (const [field, entry] of Object.entries(form.errors)) {
      if (isSkipped(field)) {
        preserved[field] = entry;
        retainedUnmounted.add(field);
      } else if (!fields.has(field)) {
        preserved[field] = entry;
        if (isMountedField !== undefined && !isMountedField(field)) retainedUnmounted.add(field);
      }
    }
    const localErrors: Record<string, ValidationErrorEntry> = {};
    for (const field of [...fields].sort()) {
      if (isSkipped(field) || hasForbiddenSegment(field)) continue;
      form.touched[field] = true;
      const first = this.validateFieldWithRules(form, field, scope, rulesMap);
      if (first !== null) localErrors[field] = first;
    }
    const combined: Record<string, ValidationErrorEntry> = { ...preserved, ...localErrors };
    form.errors = combined;
    const blocking: Record<string, ValidationErrorEntry> = {};
    for (const [field, entry] of Object.entries(combined)) {
      if (retainedUnmounted.has(field)) continue;
      blocking[field] = entry;
    }
    return {
      valid: Object.keys(blocking).length === 0,
      errors: cloneJsonValue(blocking) as Record<string, ValidationErrorEntry>,
    };
  }

  /**
   * §7.2 step 7: when the form mode is `onChange` and the initial values are non-empty,
   * validation runs once after mount. Does not mark touched and does not emit submit/invalid.
   */
  validateInitialValues(
    formId: string,
    scope: ExpressionScope = {},
    options: { skipField?: (field: string) => boolean } = {},
  ): Record<string, ValidationErrorEntry> {
    const form = this.instances.get(formId);
    if (form === undefined) {
      this.emit(makeDiagnostic('UI_FORM_TARGET_UNKNOWN', formId, `Unknown form '${formId}'.`));
      return {};
    }
    if (form.mode !== 'onChange') return {};
    if (!hasNonEmptyValue(form.initialValues)) return {};
    const rulesMap = this.rulesFor(formId, form, scope);
    const fields = new Set<string>();
    for (const pattern of Object.keys(rulesMap)) {
      for (const field of expandWildcard(pattern, form.values)) fields.add(field);
    }
    const skipField = options.skipField;
    const errors: Record<string, ValidationErrorEntry> = {};
    for (const field of [...fields].sort()) {
      if (skipField !== undefined && skipField(field)) continue;
      const first = this.validateFieldWithRules(form, field, scope, rulesMap);
      if (first !== null) errors[field] = first;
    }
    return cloneJsonValue(errors) as Record<string, ValidationErrorEntry>;
  }

  onFieldChange(formId: string, field: string, value: unknown, scope: ExpressionScope = {}): void {
    const form = this.instances.get(formId);
    if (form === undefined) return;
    if (hasForbiddenSegment(field)) {
      this.emit(makeDiagnostic('FORM_PATH_INVALID', field, `Field path '${field}' contains a forbidden segment.`));
      return;
    }
    setPathValue(form.values, field, cloneJsonValue(value));
    form.touched[field] = true;
    form.dirty[field] = !deepEqualValue(value, getPathValue(form.initialValues, field));
    if (form.mode === 'onChange' || form.submitted) this.validateField(formId, field, scope);
  }

  onFieldBlur(formId: string, field: string, scope: ExpressionScope = {}): void {
    const form = this.instances.get(formId);
    if (form === undefined) return;
    if (hasForbiddenSegment(field)) {
      this.emit(makeDiagnostic('FORM_PATH_INVALID', field, `Field path '${field}' contains a forbidden segment.`));
      return;
    }
    form.touched[field] = true;
    if (form.mode === 'onBlur' || form.mode === 'onChange' || form.submitted) this.validateField(formId, field, scope);
  }

  /**
   * Resets values in place (so a shared values tree keeps its identity) and clears
   * errors/touched/dirty for this form only. Returns the values paths owned by the
   * form so the document runtime can clear only those `meta.*` entries (spec/data-v1.md §7.3).
   */
  resetForm(formId?: string): string[] {
    const form = formId === undefined ? this.firstForm() : this.instances.get(formId);
    if (form === undefined) {
      this.emit(makeDiagnostic('UI_FORM_TARGET_UNKNOWN', formId ?? '', 'Unknown form for resetForm.'));
      return [];
    }
    const cleared = new Set<string>([
      ...Object.keys(form.errors),
      ...Object.keys(form.touched),
      ...Object.keys(form.dirty),
    ]);
    const rulesMap = this.rulesFor(form.id, form, {});
    for (const pattern of Object.keys(rulesMap)) {
      if (!pattern.includes('[*]')) { cleared.add(pattern); continue; }
      for (const field of expandWildcard(pattern, form.values)) cleared.add(field);
    }
    const next = cloneJsonValue(form.initialValues) as Record<string, unknown>;
    for (const key of Object.keys(form.values)) delete form.values[key];
    for (const [key, value] of Object.entries(next)) form.values[key] = value;
    form.errors = {};
    form.touched = {};
    form.dirty = {};
    form.submitted = false;
    form.submitInFlight = false;
    return [...cleared];
  }

  /** `setError` writes `meta.errors.<path>`; `null` clears. */
  setError(formId: string | undefined, relativePath: string, error: unknown): void {
    const form = formId === undefined ? this.firstForm() : this.instances.get(formId);
    if (form === undefined) {
      this.emit(makeDiagnostic('UI_FORM_TARGET_UNKNOWN', formId ?? '', 'Unknown form for setError.'));
      return;
    }
    if (hasForbiddenSegment(relativePath)) {
      this.emit(makeDiagnostic('FORM_PATH_INVALID', relativePath, `Field path '${relativePath}' contains a forbidden segment.`));
      return;
    }
    if (error === null) {
      delete form.errors[relativePath];
      return;
    }
    let entry: ValidationErrorEntry;
    if (typeof error === 'string') {
      entry = { code: 'VALIDATION_FAILED', messageKey: error };
    } else if (isPlainObject(error)) {
      entry = {
        code: typeof error.code === 'string' ? error.code : 'VALIDATION_FAILED',
        ...(typeof error.messageKey === 'string' ? { messageKey: error.messageKey } : {}),
        ...(typeof error.message === 'string' ? { message: error.message } : {}),
        ...(isPlainObject(error.params) ? { params: error.params as Record<string, unknown> } : {}),
      };
      if (entry.messageKey === undefined && entry.message === undefined) entry.messageKey = 'validation.failed';
    } else {
      entry = { code: 'VALIDATION_FAILED', message: String(error) };
    }
    form.errors[relativePath] = entry;
  }

  /** Auto-map server errors into `meta.errors` (§ §2/§7.3 step 4). */
  applyServerErrors(
    formId: string | undefined,
    errorsMap: Record<string, unknown> | undefined,
    errorList: Array<{ field?: string; code: string; message?: string; messageKey?: string; params?: Record<string, unknown> }> | undefined,
  ): void {
    const form = formId === undefined ? this.firstForm() : this.instances.get(formId);
    if (form === undefined) return;
    if (errorsMap !== undefined) {
      for (const [field, raw] of Object.entries(errorsMap)) {
        if (hasForbiddenSegment(field)) {
          this.emit(makeDiagnostic('FORM_PATH_INVALID', field, `Field path '${field}' contains a forbidden segment.`));
          continue;
        }
        if (typeof raw === 'string') form.errors[field] = { code: 'VALIDATION_FAILED', messageKey: raw };
        else if (Array.isArray(raw)) {
          const first = raw[0];
          if (isPlainObject(first)) form.errors[field] = this.serverEntry(first as JsonRecord);
          else if (first !== undefined) form.errors[field] = { code: 'VALIDATION_FAILED', message: String(first) };
        } else if (isPlainObject(raw)) form.errors[field] = this.serverEntry(raw as JsonRecord);
        else form.errors[field] = { code: 'VALIDATION_FAILED', message: String(raw) };
      }
    }
    if (errorList !== undefined) {
      for (const entry of errorList) {
        if (entry.field === undefined) continue;
        if (hasForbiddenSegment(entry.field)) {
          this.emit(makeDiagnostic('FORM_PATH_INVALID', entry.field, `Field path '${entry.field}' contains a forbidden segment.`));
          continue;
        }
        form.errors[entry.field] = {
          code: entry.code,
          ...(entry.message !== undefined ? { message: entry.message } : {}),
          ...(entry.messageKey !== undefined ? { messageKey: entry.messageKey } : {}),
          ...(entry.params !== undefined ? { params: entry.params } : {}),
        };
      }
    }
  }

  private serverEntry(record: JsonRecord): ValidationErrorEntry {
    return {
      code: typeof record.code === 'string' ? record.code : 'VALIDATION_FAILED',
      ...(typeof record.message === 'string' ? { message: record.message } : {}),
      ...(typeof record.messageKey === 'string' ? { messageKey: record.messageKey } : {}),
    };
  }

  private firstForm(): FormInstanceState | undefined {
    return this.instances.values().next().value as FormInstanceState | undefined;
  }
}

export function diagnosticFromFormError(error: unknown): Diagnostic {
  return diagnosticOf(error, 'VALIDATION_FAILED');
}
