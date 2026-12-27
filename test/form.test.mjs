import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VALIDATION_RULE_TYPES,
  VALIDATION_RULE_TYPE_SET,
  VALIDATION_MODES,
  VALIDATION_MODE_SET,
  FORM_PATH_RE,
  CONCRETE_FORM_PATH_RE,
  I18N_KEY_RE,
  VALIDATOR_NAME_RE,
  isSafeValidationPattern,
  compileValidationRule,
  compileValidationRuleList,
  compileFormValidation,
  compileFieldRules,
  toValidationRuleDescriptor,
} from '../src/index.ts';

const codePaths = (diagnostics) =>
  diagnostics.map((diagnostic) => `${diagnostic.code}@${diagnostic.path ?? ''}`);

test('form validation constants expose rule types, modes and path grammars', () => {
  assert.deepEqual(VALIDATION_RULE_TYPES, [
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
  ]);
  assert.equal(VALIDATION_RULE_TYPE_SET.size, 19);
  assert.deepEqual(VALIDATION_MODES, ['onSubmit', 'onBlur', 'onChange']);
  assert.equal(VALIDATION_MODE_SET.size, 3);

  for (const path of [
    'values.a',
    'items[0].name',
    'a-b',
    'items[*].x',
    'acme-wrapper-0.qty',
    'box#a.qty',
    'outerC.innerC.qty',
  ]) {
    assert.equal(FORM_PATH_RE.test(path), true, path);
  }
  for (const path of ['__proto__.x', 'a..b']) {
    assert.equal(FORM_PATH_RE.test(path), false, path);
  }
  assert.equal(CONCRETE_FORM_PATH_RE.test('values.a'), true);
  assert.equal(CONCRETE_FORM_PATH_RE.test('items[0].name'), true);
  assert.equal(CONCRETE_FORM_PATH_RE.test('acme-wrapper-0.qty'), true);
  assert.equal(CONCRETE_FORM_PATH_RE.test('box#a.qty'), true);
  assert.equal(CONCRETE_FORM_PATH_RE.test('outerC.innerC.qty'), true);
  assert.equal(CONCRETE_FORM_PATH_RE.test('items[*].x'), false);
  assert.equal(CONCRETE_FORM_PATH_RE.test('__proto__'), false);

  assert.equal(I18N_KEY_RE.test('validation.required'), true);
  assert.equal(I18N_KEY_RE.test('Bad Key'), false);
  assert.equal(VALIDATOR_NAME_RE.test('isValid'), true);
  assert.equal(VALIDATOR_NAME_RE.test('form.check'), true);
  assert.equal(VALIDATOR_NAME_RE.test('a.b.c'), false);
  assert.equal(VALIDATOR_NAME_RE.test('1bad'), false);
});

test('isSafeValidationPattern accepts a safe regexp subset and rejects risky constructs', () => {
  for (const pattern of ['^[a-z]+$', '^\\d{3}$', 'a+|b+', '[a-z]+']) {
    assert.equal(isSafeValidationPattern(pattern), true, pattern);
  }
  for (const pattern of ['(a+)+$', '(?=x)a', '(a)\\1', '((a)', 'a*+', '(?:ab)+', 'x'.repeat(257), '']) {
    assert.equal(isSafeValidationPattern(pattern), false, pattern);
  }
});

test('compileValidationRule compiles each rule kind and carries context mode', () => {
  assert.deepEqual(compileValidationRule({ type: 'required' }, { path: 'root.rules.email[0]' }), {
    rule: { path: 'root.rules.email[0]', type: 'required' },
    diagnostics: [],
  });
  assert.deepEqual(
    compileValidationRule(
      { type: 'minLength', value: 3, messageKey: 'validation.min' },
      { path: 'root.rules.email[0]', mode: 'onBlur' },
    ),
    {
      rule: {
        path: 'root.rules.email[0]',
        type: 'minLength',
        value: 3,
        messageKey: 'validation.min',
        mode: 'onBlur',
      },
      diagnostics: [],
    },
  );
  assert.deepEqual(
    compileValidationRule({ type: 'matches', pattern: '^[a-z]+$' }, { path: 'p' }).rule,
    { path: 'p', type: 'matches', pattern: '^[a-z]+$' },
  );
  assert.deepEqual(compileValidationRule({ type: 'sameAs', field: 'values.password' }, { path: 'p' }).rule, {
    path: 'p',
    type: 'sameAs',
    field: 'values.password',
  });
  assert.deepEqual(
    compileValidationRule(
      { type: 'custom', validator: 'form.isUnique', when: 'values.country == "ID"', params: { a: 1 } },
      { path: 'p' },
    ).rule,
    {
      path: 'p',
      type: 'custom',
      validator: 'form.isUnique',
      params: { a: 1 },
      when: { $expr: 'values.country == "ID"' },
    },
  );
  assert.deepEqual(
    compileValidationRule({ type: 'required', when: true }, { path: 'p' }).rule,
    { path: 'p', type: 'required', when: true },
  );
  assert.deepEqual(
    compileValidationRule({ type: 'min', value: 1.5 }, { path: 'p' }).rule,
    { path: 'p', type: 'min', value: 1.5 },
  );
});

test('compileValidationRule reports invalid shapes, unknown types, unsafe patterns and bad paths', () => {
  const inv = (raw, context = { path: 'p' }) => codePaths(compileValidationRule(raw, context).diagnostics);
  assert.deepEqual(inv(null), ['VALIDATION_RULE_INVALID@p']);
  assert.deepEqual(inv({}), ['VALIDATION_RULE_INVALID@p.type']);
  assert.deepEqual(inv({ type: 'magic' }), ['VALIDATION_RULE_UNKNOWN@p.type']);
  assert.deepEqual(inv({ type: 'required', value: 1 }), ['VALIDATION_RULE_INVALID@p.value']);
  assert.deepEqual(inv({ type: 'minLength' }), ['VALIDATION_RULE_INVALID@p.value']);
  assert.deepEqual(inv({ type: 'minLength', value: -1 }), ['VALIDATION_RULE_INVALID@p.value']);
  assert.deepEqual(inv({ type: 'minLength', value: 1.5 }), ['VALIDATION_RULE_INVALID@p.value']);
  assert.deepEqual(inv({ type: 'required', pattern: '^a$' }), ['VALIDATION_RULE_INVALID@p.pattern']);
  assert.deepEqual(inv({ type: 'matches', pattern: 5 }), ['VALIDATION_RULE_INVALID@p.pattern']);
  assert.deepEqual(inv({ type: 'matches', pattern: '(a+)+$' }), ['VALIDATION_PATTERN_INVALID@p.pattern']);
  assert.deepEqual(inv({ type: 'matches' }), ['VALIDATION_RULE_INVALID@p.pattern']);
  assert.deepEqual(inv({ type: 'min', value: 1, field: 'x' }), ['VALIDATION_RULE_INVALID@p.field']);
  assert.deepEqual(inv({ type: 'sameAs' }), ['VALIDATION_RULE_INVALID@p.field']);
  assert.deepEqual(inv({ type: 'sameAs', field: 'a..b' }), ['FORM_PATH_INVALID@p.field']);
  assert.deepEqual(inv({ type: 'sameAs', field: 'items[*].x' }), ['FORM_PATH_INVALID@p.field']);
  assert.deepEqual(inv({ type: 'required', validator: 'x.y' }), ['VALIDATION_RULE_INVALID@p.validator']);
  assert.deepEqual(inv({ type: 'custom' }), ['VALIDATION_RULE_INVALID@p.validator']);
  assert.deepEqual(inv({ type: 'custom', validator: 'a.b.c' }), ['VALIDATION_RULE_INVALID@p.validator']);
  assert.deepEqual(inv({ type: 'required', messageKey: 'a.b', message: 'x' }), [
    'VALIDATION_RULE_INVALID@p',
  ]);
  assert.deepEqual(inv({ type: 'required', messageKey: 'Bad Key' }), ['VALIDATION_RULE_INVALID@p.messageKey']);
  assert.deepEqual(inv({ type: 'required', message: '' }), ['VALIDATION_RULE_INVALID@p.message']);
  assert.deepEqual(inv({ type: 'required', params: 5 }), ['VALIDATION_RULE_INVALID@p.params']);
  assert.deepEqual(inv({ type: 'required', when: 5 }), ['VALIDATION_RULE_INVALID@p.when']);
  assert.deepEqual(inv({ type: 'required', when: 'values.a ==' }), ['EXPR_TEXT_SYNTAX@p.when']);
  assert.deepEqual(inv({ type: 'required', extra: 1 }), ['VALIDATION_RULE_INVALID@p.extra']);
});

test('compileValidationRule resolves custom validators and validates AST when inputs', () => {
  assert.deepEqual(
    compileValidationRule({ type: 'custom', validator: 'x.y' }, { path: 'p', resolveValidator: () => 'ok' })
      .diagnostics,
    [],
  );
  assert.deepEqual(
    codePaths(
      compileValidationRule({ type: 'custom', validator: 'x.y' }, { path: 'p', resolveValidator: () => 'missing' })
        .diagnostics,
    ),
    ['VALIDATION_VALIDATOR_UNRESOLVED@p.validator'],
  );
  assert.deepEqual(
    codePaths(
      compileValidationRule(
        { type: 'custom', validator: 'x.y' },
        { path: 'p', resolveValidator: () => 'kind-mismatch' },
      ).diagnostics,
    ),
    ['LOGIC_REF_KIND_MISMATCH@p.validator'],
  );

  const seen = [];
  const astRule = compileValidationRule(
    { type: 'required', when: { kind: 'path', path: 'values.a' } },
    { path: 'p', onAstExpr: (expr, path) => seen.push({ expr, path }) },
  );
  assert.deepEqual(astRule.diagnostics, []);
  assert.deepEqual(astRule.rule.when, { $expr: { kind: 'path', path: 'values.a' } });
  assert.deepEqual(seen, [{ expr: { kind: 'path', path: 'values.a' }, path: 'p.when' }]);
});

test('compileValidationRuleList validates non-empty lists and prefixes item paths', () => {
  assert.deepEqual(compileValidationRuleList([], { path: 'p' }), {
    rules: [],
    diagnostics: [
      {
        code: 'VALIDATION_RULE_INVALID',
        message: 'Validation rule list must be a non-empty array.',
        severity: 'error',
        source: 'form',
        path: 'p',
      },
    ],
  });
  const compiled = compileValidationRuleList([{ type: 'required' }, { type: 'email' }], {
    path: 'p',
    mode: 'onChange',
  });
  assert.deepEqual(compiled.diagnostics, []);
  assert.deepEqual(compiled.rules, [
    { path: 'p[0]', type: 'required', mode: 'onChange' },
    { path: 'p[1]', type: 'email', mode: 'onChange' },
  ]);

  // Checklist B F3: a rule that produced an error diagnostic is excluded from the
  // returned descriptors (diagnostics kept) — no partially-populated `matches`.
  const mixed = compileValidationRuleList([{ type: 'matches' }, { type: 'required' }], { path: 'p' });
  assert.deepEqual(codePaths(mixed.diagnostics), ['VALIDATION_RULE_INVALID@p[0].pattern']);
  assert.deepEqual(mixed.rules, [{ path: 'p[1]', type: 'required' }]);
});

test('compileFormValidation compiles rule maps with mode inheritance and error reporting', () => {
  const basic = compileFormValidation(
    {
      mode: 'onBlur',
      rules: {
        email: [{ type: 'required' }, { type: 'email' }],
        'items[0].name': [{ type: 'maxLength', value: 10 }],
      },
    },
    'root.validation',
  );
  assert.deepEqual(basic.diagnostics, []);
  assert.equal(basic.mode, 'onBlur');
  assert.deepEqual(basic.rules, [
    {
      rulePath: 'email',
      rules: [
        { path: 'root.validation.rules.email[0]', type: 'required', mode: 'onBlur' },
        { path: 'root.validation.rules.email[1]', type: 'email', mode: 'onBlur' },
      ],
    },
    {
      rulePath: 'items[0].name',
      rules: [
        { path: 'root.validation.rules.items[0].name[0]', type: 'maxLength', value: 10, mode: 'onBlur' },
      ],
    },
  ]);

  assert.deepEqual(compileFormValidation({}, 'root.validation'), {
    mode: undefined,
    rules: [],
    diagnostics: [],
  });

  const nonObject = compileFormValidation(null, 'root.validation');
  assert.deepEqual(codePaths(nonObject.diagnostics), ['VALIDATION_RULE_INVALID@root.validation']);

  const badMode = compileFormValidation(
    { mode: 'always', rules: { a: [{ type: 'required' }] } },
    'root.validation',
  );
  assert.deepEqual(codePaths(badMode.diagnostics), ['VALIDATION_RULE_INVALID@root.validation.mode']);
  assert.equal(badMode.rules.length, 1);
  assert.equal('mode' in badMode.rules[0].rules[0], false);

  const unknownField = compileFormValidation({ rules: {}, extra: 1 }, 'root.validation');
  assert.deepEqual(codePaths(unknownField.diagnostics), [
    'VALIDATION_RULE_INVALID@root.validation.extra',
    'VALIDATION_RULE_INVALID@root.validation.rules',
  ]);

  assert.deepEqual(codePaths(compileFormValidation({ rules: {} }, 'root.validation').diagnostics), [
    'VALIDATION_RULE_INVALID@root.validation.rules',
  ]);

  assert.deepEqual(
    codePaths(
      compileFormValidation({ rules: { '__proto__.x': [{ type: 'required' }] } }, 'root.validation').diagnostics,
    ),
    ['FORM_PATH_INVALID@root.validation.rules.__proto__.x'],
  );

  const ruleError = compileFormValidation(
    { rules: { email: [{ type: 'nope' }] } },
    'root.validation',
  );
  assert.deepEqual(codePaths(ruleError.diagnostics), [
    'VALIDATION_RULE_UNKNOWN@root.validation.rules.email[0].type',
  ]);
  assert.deepEqual(ruleError.rules, [{ rulePath: 'email', rules: [] }]);
});

test('compileFieldRules overrides rule paths to the field path while keeping diagnostics at the base path', () => {
  const ok = compileFieldRules([{ type: 'required' }], 'root.children[0].props.rules', 'root.children[0].validation');
  assert.deepEqual(ok.diagnostics, []);
  assert.deepEqual(ok.rules, [{ path: 'root.children[0].props.rules', type: 'required' }]);

  const failing = compileFieldRules(
    [{ type: 'custom', validator: 'v.x' }],
    'field',
    'base',
    { resolveValidator: () => 'missing' },
  );
  assert.deepEqual(codePaths(failing.diagnostics), ['VALIDATION_VALIDATOR_UNRESOLVED@base[0].validator']);
  // Checklist B F3: the unresolved-validator rule is excluded, diagnostic retained.
  assert.deepEqual(failing.rules, []);
});

test('toValidationRuleDescriptor copies only defined fields in descriptor order', () => {
  assert.deepEqual(
    toValidationRuleDescriptor({ path: 'p[0]', type: 'minLength', value: 2, messageKey: 'k', mode: 'onBlur' }),
    { path: 'p[0]', type: 'minLength', value: 2, messageKey: 'k', mode: 'onBlur' },
  );
  const descriptor = toValidationRuleDescriptor({
    path: 'p[0]',
    type: 'custom',
    validator: 'v',
    pattern: '^a$',
    field: 'f',
    message: 'm',
    params: { a: 1 },
    mode: 'onSubmit',
  });
  assert.deepEqual(descriptor, {
    path: 'p[0]',
    type: 'custom',
    pattern: '^a$',
    field: 'f',
    validator: 'v',
    message: 'm',
    params: { a: 1 },
    mode: 'onSubmit',
  });
  assert.deepEqual(Object.keys(descriptor), [
    'path',
    'type',
    'pattern',
    'field',
    'validator',
    'message',
    'params',
    'mode',
  ]);
});
