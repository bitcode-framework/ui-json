import type { Diagnostic } from '../expressions/errors.ts';
import { isExpressionError } from '../expressions/errors.ts';
import { parseExpressionText } from '../expressions/text.ts';
import { makeDiagnostic } from '../validation/common.ts';

export const VALIDATION_RULE_TYPES = [
  'required',
  'minLength',
  'maxLength',
  'min',
  'max',
  'minItems',
  'maxItems',
  'email',
  'url',
  'uuid',
  'ip',
  'numeric',
  'integer',
  'alpha',
  'alphaNum',
  'hexColor',
  'matches',
  'sameAs',
  'custom',
] as const;

export type ValidationRuleType = (typeof VALIDATION_RULE_TYPES)[number];
export const VALIDATION_RULE_TYPE_SET: ReadonlySet<string> = new Set(VALIDATION_RULE_TYPES);

export const VALIDATION_MODES = ['onSubmit', 'onBlur', 'onChange'] as const;
export type ValidationMode = (typeof VALIDATION_MODES)[number];
export const VALIDATION_MODE_SET: ReadonlySet<string> = new Set(VALIDATION_MODES);

export const FORM_PATH_RE =
  /^(?!(?:__proto__|constructor|prototype)(?:[.[]|$))[A-Za-z_$][A-Za-z0-9_$#-]*(?:(?:\[(?:\d+|\*)\]|\.(?!(?:__proto__|constructor|prototype)(?:[.[]|$))[A-Za-z_$][A-Za-z0-9_$#-]*))*$/;
export const CONCRETE_FORM_PATH_RE =
  /^(?!(?:__proto__|constructor|prototype)(?:[.[]|$))[A-Za-z_$][A-Za-z0-9_$#-]*(?:(?:\[\d+\]|\.(?!(?:__proto__|constructor|prototype)(?:[.[]|$))[A-Za-z_$][A-Za-z0-9_$#-]*))*$/;
export const I18N_KEY_RE = /^[a-z][a-zA-Z0-9_]*(?:\.[a-z][a-zA-Z0-9_]*)*$/;
export const VALIDATOR_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)?$/;

const RULE_FIELDS: ReadonlySet<string> = new Set([
  'type',
  'value',
  'pattern',
  'field',
  'validator',
  'when',
  'messageKey',
  'message',
  'params',
]);

const VALUE_REQUIRED_RULES: ReadonlySet<string> = new Set([
  'minLength',
  'maxLength',
  'min',
  'max',
  'minItems',
  'maxItems',
]);
const INTEGER_VALUE_RULES: ReadonlySet<string> = new Set(['minLength', 'maxLength', 'minItems', 'maxItems']);
const PLAIN_RULES: ReadonlySet<string> = new Set([
  'required',
  'email',
  'url',
  'uuid',
  'ip',
  'numeric',
  'integer',
  'alpha',
  'alphaNum',
  'hexColor',
]);

export interface CompiledValidationRule {
  path: string;
  type: ValidationRuleType;
  value?: number;
  pattern?: string;
  field?: string;
  validator?: string;
  when?: boolean | { $expr: unknown };
  messageKey?: string;
  message?: string;
  params?: Record<string, unknown>;
  mode?: ValidationMode;
}

export interface RuleCompileContext {
  path: string;
  mode?: ValidationMode;
  resolveValidator?: (name: string) => 'ok' | 'missing' | 'kind-mismatch';
  onAstExpr?: (expr: unknown, path: string) => void;
}

export interface RuleCompileResult {
  rule: CompiledValidationRule | null;
  diagnostics: Diagnostic[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkExpressionInput(
  value: unknown,
  path: string,
  diagnostics: Diagnostic[],
  context: RuleCompileContext,
): { $expr: unknown } | null {
  if (typeof value === 'string') {
    try {
      parseExpressionText(value);
      return { $expr: value };
    } catch (error) {
      if (isExpressionError(error)) {
        const diagnostic = makeDiagnostic(error.code, path, error.message);
        diagnostics.push(diagnostic);
      } else {
        diagnostics.push(makeDiagnostic('EXPR_NODE_INVALID', path, 'Invalid expression.'));
      }
      return null;
    }
  }
  if (isRecord(value) && typeof value.kind === 'string') {
    context.onAstExpr?.(value, path);
    return { $expr: value };
  }
  diagnostics.push(makeDiagnostic('VALIDATION_RULE_INVALID', path, 'when must be a boolean or expression.'));
  return null;
}

/** Safe regexp subset: no backreferences, lookaround, atomic groups, inline flags or possessive quantifiers. */
export function isSafeValidationPattern(pattern: string): boolean {
  if (pattern.length < 1 || pattern.length > 256) return false;
  const stripped = pattern.replace(/\\./g, 'x');
  if (/\\[1-9]/.test(pattern)) return false;
  if (/\\k</.test(pattern)) return false;
  if (/\(\?(?!:)/.test(stripped)) return false;
  if (/[*+?}]\?[+*]/.test(stripped)) return false;
  if (/[*+}][+*]/.test(stripped)) return false;
  if (/\([^()]*[*+?{][^()]*\)[*+?{]/.test(stripped)) return false;
  let depth = 0;
  for (const char of stripped) {
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  if (depth !== 0) return false;
  try {
    new RegExp(pattern);
  } catch {
    return false;
  }
  return true;
}

export function compileValidationRule(raw: unknown, context: RuleCompileContext): RuleCompileResult {
  const diagnostics: Diagnostic[] = [];
  const add = (code: string, path: string, message?: string): void => {
    diagnostics.push(makeDiagnostic(code, path, message));
  };
  if (!isRecord(raw)) {
    add('VALIDATION_RULE_INVALID', context.path, 'Validation rule must be an object.');
    return { rule: null, diagnostics };
  }
  for (const key of Object.keys(raw)) {
    if (!RULE_FIELDS.has(key)) {
      add('VALIDATION_RULE_INVALID', `${context.path}.${key}`, `Unknown validation rule field '${key}'.`);
    }
  }
  const type = raw.type;
  if (typeof type !== 'string') {
    add('VALIDATION_RULE_INVALID', `${context.path}.type`, 'Validation rule type is required.');
    return { rule: null, diagnostics };
  }
  if (!VALIDATION_RULE_TYPE_SET.has(type)) {
    add('VALIDATION_RULE_UNKNOWN', `${context.path}.type`, `Unknown validation rule type '${type}'.`);
    return { rule: null, diagnostics };
  }
  const ruleType = type as ValidationRuleType;

  const hasValue = Object.hasOwn(raw, 'value');
  if (PLAIN_RULES.has(ruleType) && hasValue) {
    add('VALIDATION_RULE_INVALID', `${context.path}.value`, `Rule '${ruleType}' does not accept value.`);
  }
  if (VALUE_REQUIRED_RULES.has(ruleType)) {
    const value = raw.value;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      add('VALIDATION_RULE_INVALID', `${context.path}.value`, `Rule '${ruleType}' requires a numeric value.`);
    } else if (INTEGER_VALUE_RULES.has(ruleType)) {
      if (!Number.isInteger(value) || value < 0) {
        add('VALIDATION_RULE_INVALID', `${context.path}.value`, `Rule '${ruleType}' value must be an integer >= 0.`);
      }
    }
  }

  const rule: CompiledValidationRule = { path: context.path, type: ruleType };
  if (hasValue && typeof raw.value === 'number' && Number.isFinite(raw.value)) rule.value = raw.value;

  if (Object.hasOwn(raw, 'pattern')) {
    if (ruleType !== 'matches') {
      add('VALIDATION_RULE_INVALID', `${context.path}.pattern`, `Rule '${ruleType}' does not accept pattern.`);
    }
    const pattern = raw.pattern;
    if (typeof pattern !== 'string') {
      add('VALIDATION_RULE_INVALID', `${context.path}.pattern`, 'Pattern must be a string.');
    } else if (!isSafeValidationPattern(pattern)) {
      add('VALIDATION_PATTERN_INVALID', `${context.path}.pattern`, 'Pattern is invalid or outside the safe regexp subset.');
    } else {
      rule.pattern = pattern;
    }
  }
  if (ruleType === 'matches' && !Object.hasOwn(raw, 'pattern')) {
    add('VALIDATION_RULE_INVALID', `${context.path}.pattern`, "Rule 'matches' requires pattern.");
  }

  if (Object.hasOwn(raw, 'field')) {
    if (ruleType !== 'sameAs') {
      add('VALIDATION_RULE_INVALID', `${context.path}.field`, `Rule '${ruleType}' does not accept field.`);
    }
    const field = raw.field;
    if (typeof field !== 'string' || field.length === 0) {
      add('VALIDATION_RULE_INVALID', `${context.path}.field`, 'sameAs.field must be a non-empty string.');
    } else if (!CONCRETE_FORM_PATH_RE.test(field)) {
      add('FORM_PATH_INVALID', `${context.path}.field`, 'sameAs.field must be a concrete values-relative path.');
    } else {
      rule.field = field;
    }
  }
  if (ruleType === 'sameAs' && !Object.hasOwn(raw, 'field')) {
    add('VALIDATION_RULE_INVALID', `${context.path}.field`, "Rule 'sameAs' requires field.");
  }

  if (Object.hasOwn(raw, 'validator')) {
    if (ruleType !== 'custom') {
      add('VALIDATION_RULE_INVALID', `${context.path}.validator`, `Rule '${ruleType}' does not accept validator.`);
    }
    const validator = raw.validator;
    if (typeof validator !== 'string' || !VALIDATOR_NAME_RE.test(validator)) {
      add('VALIDATION_RULE_INVALID', `${context.path}.validator`, 'custom.validator must be a computed export name.');
    } else {
      rule.validator = validator;
      if (context.resolveValidator !== undefined) {
        const status = context.resolveValidator(validator);
        if (status === 'kind-mismatch') {
          add('LOGIC_REF_KIND_MISMATCH', `${context.path}.validator`, 'custom.validator must be a pure computed export.');
        } else if (status === 'missing') {
          add('VALIDATION_VALIDATOR_UNRESOLVED', `${context.path}.validator`, 'custom.validator export was not resolved.');
        }
      }
    }
  }
  if (ruleType === 'custom' && !Object.hasOwn(raw, 'validator')) {
    add('VALIDATION_RULE_INVALID', `${context.path}.validator`, "Rule 'custom' requires validator.");
  }

  const hasMessageKey = Object.hasOwn(raw, 'messageKey');
  const hasMessage = Object.hasOwn(raw, 'message');
  if (hasMessageKey && hasMessage) {
    add('VALIDATION_RULE_INVALID', context.path, 'Rule must not set both messageKey and message.');
  }
  if (hasMessageKey) {
    if (typeof raw.messageKey !== 'string' || !I18N_KEY_RE.test(raw.messageKey)) {
      add('VALIDATION_RULE_INVALID', `${context.path}.messageKey`, 'messageKey must match the i18n key grammar.');
    } else {
      rule.messageKey = raw.messageKey;
    }
  }
  if (hasMessage) {
    if (typeof raw.message !== 'string' || raw.message.length === 0) {
      add('VALIDATION_RULE_INVALID', `${context.path}.message`, 'message must be a non-empty string.');
    } else {
      rule.message = raw.message;
    }
  }

  if (Object.hasOwn(raw, 'params')) {
    if (!isRecord(raw.params)) {
      add('VALIDATION_RULE_INVALID', `${context.path}.params`, 'params must be an object.');
    } else {
      rule.params = { ...raw.params };
    }
  }

  if (Object.hasOwn(raw, 'when')) {
    const when = raw.when;
    if (typeof when === 'boolean') {
      rule.when = when;
    } else {
      const checked = checkExpressionInput(when, `${context.path}.when`, diagnostics, context);
      if (checked !== null) rule.when = checked;
    }
  }

  if (context.mode !== undefined) rule.mode = context.mode;
  return { rule, diagnostics };
}

export function compileValidationRuleList(
  raw: unknown,
  context: RuleCompileContext,
): { rules: CompiledValidationRule[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  if (!Array.isArray(raw) || raw.length === 0) {
    diagnostics.push(makeDiagnostic('VALIDATION_RULE_INVALID', context.path, 'Validation rule list must be a non-empty array.'));
    return { rules: [], diagnostics };
  }
  const rules: CompiledValidationRule[] = [];
  raw.forEach((entry, index) => {
    const result = compileValidationRule(entry, { ...context, path: `${context.path}[${index}]` });
    diagnostics.push(...result.diagnostics);
    // Exclude descriptors whose rule produced an error-severity diagnostic: returning a
    // partially-populated rule (e.g. `matches` without `pattern`) is a fail-open trap for
    // standalone list consumers. Diagnostics are kept so callers can surface the reason.
    const hasError = result.diagnostics.some((diagnostic) => diagnostic.severity === 'error');
    if (result.rule !== null && !hasError) rules.push(result.rule);
  });
  return { rules, diagnostics };
}

export interface FormValidationCompileResult {
  mode?: ValidationMode;
  rules: Array<{ rulePath: string; rules: CompiledValidationRule[] }>;
  diagnostics: Diagnostic[];
}

export function compileFormValidation(
  config: unknown,
  basePath: string,
  options: {
    resolveValidator?: RuleCompileContext['resolveValidator'];
    onAstExpr?: RuleCompileContext['onAstExpr'];
  } = {},
): FormValidationCompileResult {
  const diagnostics: Diagnostic[] = [];
  if (!isRecord(config)) {
    diagnostics.push(makeDiagnostic('VALIDATION_RULE_INVALID', basePath, 'validation must be an object.'));
    return { rules: [], diagnostics };
  }
  for (const key of Object.keys(config)) {
    if (key !== 'mode' && key !== 'rules') {
      diagnostics.push(makeDiagnostic('VALIDATION_RULE_INVALID', `${basePath}.${key}`, `Unknown validation field '${key}'.`));
    }
  }
  let mode: ValidationMode | undefined;
  if (Object.hasOwn(config, 'mode')) {
    if (typeof config.mode !== 'string' || !VALIDATION_MODE_SET.has(config.mode)) {
      diagnostics.push(makeDiagnostic('VALIDATION_RULE_INVALID', `${basePath}.mode`, 'Unknown validation mode.'));
    } else {
      mode = config.mode as ValidationMode;
    }
  }
  const rules: Array<{ rulePath: string; rules: CompiledValidationRule[] }> = [];
  if (Object.hasOwn(config, 'rules')) {
    if (!isRecord(config.rules) || Object.keys(config.rules).length === 0) {
      diagnostics.push(makeDiagnostic('VALIDATION_RULE_INVALID', `${basePath}.rules`, 'validation.rules must be a non-empty object.'));
    } else {
      for (const [rulePath, list] of Object.entries(config.rules)) {
        const keyPath = `${basePath}.rules.${rulePath}`;
        if (!FORM_PATH_RE.test(rulePath)) {
          diagnostics.push(makeDiagnostic('FORM_PATH_INVALID', keyPath, 'Invalid validation path.'));
          continue;
        }
        const compiled = compileValidationRuleList(list, {
          path: keyPath,
          mode,
          resolveValidator: options.resolveValidator,
          onAstExpr: options.onAstExpr,
        });
        diagnostics.push(...compiled.diagnostics);
        rules.push({ rulePath, rules: compiled.rules });
      }
    }
  }
  return { mode, rules, diagnostics };
}

export function toValidationRuleDescriptor(rule: CompiledValidationRule): Record<string, unknown> {
  const descriptor: Record<string, unknown> = { path: rule.path, type: rule.type };
  if (rule.value !== undefined) descriptor.value = rule.value;
  if (rule.pattern !== undefined) descriptor.pattern = rule.pattern;
  if (rule.field !== undefined) descriptor.field = rule.field;
  if (rule.validator !== undefined) descriptor.validator = rule.validator;
  if (rule.messageKey !== undefined) descriptor.messageKey = rule.messageKey;
  if (rule.message !== undefined) descriptor.message = rule.message;
  if (rule.params !== undefined) descriptor.params = rule.params;
  if (rule.mode !== undefined) descriptor.mode = rule.mode;
  return descriptor;
}

export function compileFieldRules(
  raw: unknown,
  fieldPath: string,
  basePath: string,
  options: {
    resolveValidator?: RuleCompileContext['resolveValidator'];
    onAstExpr?: RuleCompileContext['onAstExpr'];
  } = {},
): { rules: CompiledValidationRule[]; diagnostics: Diagnostic[] } {
  const result = compileValidationRuleList(raw, {
    path: basePath,
    resolveValidator: options.resolveValidator,
    onAstExpr: options.onAstExpr,
  });
  const rules = result.rules.map((rule) => ({ ...rule, path: fieldPath }));
  return { rules, diagnostics: result.diagnostics };
}
