import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDocument } from '../src/compiler/index.ts';
import { DocumentRuntime, FormRuntime, executeEffects } from '../src/runtime/index.ts';

const host = { now: () => new Date(0), locale: 'en' };

function formDocument(mode = 'onSubmit') {
  return {
    name: 'form-page',
    state: { name: '', email: '', other: 'keep' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: {
          mode,
          rules: {
            name: [{ type: 'required' }],
            email: [{ type: 'email' }],
          },
        },
      },
      children: [
        { type: 'ui/input-text', props: { name: 'name', value: { $bind: 'values.name' }, labelKey: 'n' } },
        { type: 'ui/input-text', props: { name: 'email', value: { $bind: 'values.email' }, labelKey: 'e' } },
      ],
    },
  };
}

test('form: rules compiled from ui/form props.validation are wired into the form runtime (B3)', async () => {
  const compiled = compileDocument(formDocument(), { profile: 'web' });
  assert.deepEqual(
    compiled.validation['ui/form:0'].map((rule) => `${rule.path}:${rule.type}:${rule.mode}`),
    ['name:required:onSubmit', 'email:email:onSubmit'],
  );
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const form = rt.forms.getForm('f');
  assert.ok(form, 'form f registered');
  assert.deepEqual(Object.keys(form.rules).sort(), ['email', 'name']);
  assert.equal(form.mode, 'onSubmit');

  const invalid = await rt.submitForm('f');
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors.name.code, 'VALIDATION_REQUIRED');

  rt.onFieldChange('f', 'name', 'Ada');
  rt.onFieldChange('f', 'email', 'not-an-email');
  const badEmail = await rt.submitForm('f');
  assert.equal(badEmail.valid, false);
  assert.equal(badEmail.errors.email.code, 'VALIDATION_EMAIL');

  rt.onFieldChange('f', 'email', 'ada@example.com');
  const valid = await rt.submitForm('f');
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.errors, {});
});

test('form: form and document share one values tree; setValue and change/blur bridge stay in sync (M16)', async () => {
  const compiled = compileDocument(formDocument(), { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const form = rt.forms.getForm('f');
  assert.equal(form.values, rt.state.values, 'form values is the document state values tree');

  const setResult = await rt.actions.dispatchList([
    {
      type: 'local',
      effects: [{ type: 'setValue', path: 'values.name', value: { $literal: 'filled' } }],
    },
  ], { scope: rt.currentScope(), nodeKey: 'f', trigger: 'change' });
  assert.equal(setResult.ok, true, JSON.stringify(setResult));
  assert.equal(rt.state.values.name, 'filled');
  assert.equal(form.values.name, 'filled');
  assert.equal(form.values, rt.state.values);

  rt.onFieldChange('f', 'email', 'ada@example.com');
  assert.equal(rt.state.values.email, 'ada@example.com');
  assert.equal(rt.state.meta.touched.email, true);
  assert.equal(rt.state.meta.dirty.email, true);

  rt.onFieldChange('f', 'email', '');
  assert.equal(rt.state.meta.dirty.email, false);

  const submitted = await rt.submitForm('f');
  assert.equal(submitted.valid, true, JSON.stringify(submitted));

  const blurDoc = compileDocument(formDocument('onBlur'), { profile: 'web' });
  const blurRt = new DocumentRuntime(blurDoc, { host, evaluateHost: host });
  blurRt.onFieldChange('f', 'email', 'broken');
  assert.equal(blurRt.state.meta.errors.email, undefined, 'onBlur mode does not validate on change');
  blurRt.onFieldBlur('f', 'email');
  assert.equal(blurRt.state.meta.errors.email.code, 'VALIDATION_EMAIL');
});

test('form: validateAll keeps previously mapped server errors for unvalidated fields (M17)', () => {
  const formRt = new FormRuntime({ host });
  formRt.registerForm({
    id: 'f',
    mode: 'onSubmit',
    rules: { name: [{ type: 'required' }] },
    initialValues: { name: 'ok' },
  });
  formRt.applyServerErrors('f', { email: 'server.taken' }, []);
  assert.equal(formRt.getForm('f').errors.email.messageKey, 'server.taken');

  const result = formRt.validateAll('f', {});
  assert.equal(result.valid, false);
  assert.equal(result.errors.email.code, 'VALIDATION_FAILED');
  assert.equal(result.errors.email.messageKey, 'server.taken');
  assert.equal(formRt.getForm('f').errors.email.messageKey, 'server.taken');
});

test('effects: resetForm with formId clears only that form meta entries and preserves others (N2)', async () => {
  const compiled = compileDocument({
    name: 'reset-doc',
    state: { a: 1 },
    root: { type: 'ui/text', props: { textKey: 'x.t' } },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host, formIds: ['f1', 'f2'] });
  rt.forms.registerForm({ id: 'f1', rules: { a: [{ type: 'required' }] }, initialValues: { a: 1 } });
  rt.forms.registerForm({ id: 'f2', rules: { b: [{ type: 'required' }] }, initialValues: { a: 1 } });
  rt.forms.setError('f1', 'a', 'validation.required');
  rt.forms.setError('f2', 'b', 'validation.required');
  rt.state.meta.errors = {
    a: { messageKey: 'validation.required' },
    b: { messageKey: 'validation.required' },
    otherField: { messageKey: 'server.err' },
  };
  rt.state.meta.touched = { a: true, b: true, otherField: true };
  rt.state.meta.dirty = { a: true, b: true, otherField: true };

  const outcome = await executeEffects([{ type: 'resetForm', formId: 'f1' }], {
    state: rt.state,
    host: {},
    evaluateHost: host,
    scope: rt.currentScope(),
    resetForm: (id) => rt.resetForm(id),
    knownFormIds: new Set(['f1', 'f2']),
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(rt.state.meta.errors.a, undefined);
  assert.equal(rt.state.meta.touched.a, undefined);
  assert.equal(rt.state.meta.dirty.a, undefined);
  assert.deepEqual(rt.state.meta.errors.b, { messageKey: 'validation.required' });
  assert.equal(rt.state.meta.touched.b, true);
  assert.equal(rt.state.meta.dirty.b, true);
  assert.deepEqual(rt.state.meta.errors.otherField, { messageKey: 'server.err' });
  assert.equal(rt.state.meta.touched.otherField, true);
  assert.equal(rt.state.meta.dirty.otherField, true);
  assert.equal(rt.forms.getForm('f1').errors.a, undefined);
  assert.deepEqual(rt.forms.getForm('f2').errors.b, { code: 'VALIDATION_FAILED', messageKey: 'validation.required' });
});
