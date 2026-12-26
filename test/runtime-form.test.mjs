import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDocument } from '../src/compiler/index.ts';
import { DOCUMENT_FORM_ID, DocumentRuntime, FormRuntime, executeEffects } from '../src/runtime/index.ts';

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

function submitDocument() {
  return {
    name: 'submit-page',
    state: { name: '' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onSubmit', rules: { name: [{ type: 'required' }] } },
      },
      events: {
        submit: [
          { type: 'operation', name: 'records.save', input: { name: { $expr: 'values.name' } } },
          { type: 'local', effects: [{ type: 'setMeta', path: 'meta.seenEvent', meta: { $expr: 'args.event' } }] },
        ],
      },
      children: [
        { type: 'ui/input-text', props: { name: 'name', value: { $bind: 'values.name' }, labelKey: 'n' } },
      ],
    },
  };
}

test('form: dispatchEvent ui/form submit validates first; invalid emits invalid and runs no action (F2)', async () => {
  const calls = [];
  const emitted = [];
  const compiled = compileDocument(submitDocument(), { profile: 'web' });
  const rt = new DocumentRuntime(compiled, {
    host: {
      ...host,
      actions: {
        operation: (request) => {
          calls.push(request.descriptor.name);
          return Promise.resolve({ ok: true, data: 1 });
        },
      },
      events: { emit: (event) => emitted.push(event) },
    },
    evaluateHost: host,
  });
  const descriptor = compiled.root.events.submit;

  const invalid = await rt.dispatchEvent('f', 'submit', descriptor, {});
  assert.equal(invalid.ok, false);
  assert.deepEqual(calls, []);
  assert.equal(rt.forms.getForm('f').errors.name.code, 'VALIDATION_REQUIRED');
  assert.equal(rt.state.meta.errors.name.code, 'VALIDATION_REQUIRED');
  assert.equal(rt.state.meta.touched.name, true);
  assert.deepEqual(emitted.map((event) => event.event), ['invalid']);
  assert.deepEqual(Object.keys(emitted[0].payload.errors), ['name']);
  assert.deepEqual(rt.state.meta.pending, {}, 'invalid submit sets no pending entry');

  rt.onFieldChange('f', 'name', 'Ada');
  calls.length = 0;
  emitted.length = 0;
  const valid = await rt.dispatchEvent('f', 'submit', descriptor, {});
  assert.equal(valid.ok, true);
  assert.deepEqual(calls, ['records.save'], 'submit action runs exactly once');
  assert.deepEqual(emitted.map((event) => event.event), ['submit']);
  assert.deepEqual(emitted[0].payload, { values: { name: 'Ada' } });
  assert.deepEqual(rt.state.meta.seenEvent, { values: { name: 'Ada' } });
  assert.deepEqual(rt.state.meta.pending, {});
});

test('form: submitForm binds args.event = { values } and auto-resolves the bound events.submit (F2)', async () => {
  const run = async (submitDescriptor) => {
    const calls = [];
    const emitted = [];
    const compiled = compileDocument(submitDocument(), { profile: 'web' });
    const rt = new DocumentRuntime(compiled, {
      host: {
        ...host,
        actions: {
          operation: (request) => {
            calls.push(request.descriptor.name);
            return Promise.resolve({ ok: true, data: 1 });
          },
        },
        events: { emit: (event) => emitted.push(event) },
      },
      evaluateHost: host,
    });
    rt.state.values.name = 'Ada';
    const result = submitDescriptor === undefined
      ? await rt.submitForm('f')
      : await rt.submitForm('f', submitDescriptor(compiled));
    return { result, calls, emitted, rt };
  };

  const auto = await run(undefined);
  assert.equal(auto.result.valid, true);
  assert.deepEqual(auto.calls, ['records.save']);
  assert.deepEqual(auto.emitted.map((event) => event.event), ['submit']);
  assert.deepEqual(auto.rt.state.meta.seenEvent, { values: { name: 'Ada' } });

  const explicit = await run((compiled) => compiled.root.events.submit);
  assert.equal(explicit.result.valid, true);
  assert.deepEqual(explicit.calls, ['records.save']);
  assert.deepEqual(explicit.rt.state.meta.seenEvent, { values: { name: 'Ada' } });
});

test('form: submitForm ignores a second submit while the first is pending and auto-maps server errors (F2)', async () => {
  let release;
  let calls = 0;
  const compiled = compileDocument(submitDocument(), { profile: 'web' });
  const pendingRt = new DocumentRuntime(compiled, {
    host: {
      ...host,
      actions: {
        operation: () => {
          calls += 1;
          return new Promise((resolve) => { release = () => resolve({ ok: true, data: 1 }); });
        },
      },
      events: { emit: () => {} },
    },
    evaluateHost: host,
  });
  pendingRt.state.values.name = 'Ada';
  const firstPromise = pendingRt.submitForm('f');
  await Promise.resolve();
  const second = await pendingRt.submitForm('f');
  assert.equal(second.valid, false);
  assert.equal(second.result, undefined);
  release();
  const first = await firstPromise;
  assert.equal(first.valid, true);
  assert.equal(calls, 1, 'double submit is ignored while pending');
  assert.deepEqual(pendingRt.state.meta.pending, {});

  const emitted = [];
  const serverRt = new DocumentRuntime(compiled, {
    host: {
      ...host,
      actions: {
        operation: () => Promise.resolve({ ok: false, errors: { name: 'server.dup' }, errorList: [] }),
      },
      events: { emit: (event) => emitted.push(event) },
    },
    evaluateHost: host,
  });
  serverRt.state.values.name = 'Ada';
  const failed = await serverRt.submitForm('f');
  assert.equal(failed.valid, false);
  assert.equal(serverRt.forms.getForm('f').errors.name.messageKey, 'server.dup');
  assert.equal(serverRt.state.meta.errors.name.messageKey, 'server.dup');
  await serverRt.submitForm('f');

  // A mapped server error on a field not covered by rules is preserved by validateAll and
  // blocks a later submit with an `invalid` event and no action dispatch (spec §7.3 steps 3-4).
  const preserveCalls = [];
  const preserveEmitted = [];
  const preserveRt = new DocumentRuntime(compiled, {
    host: {
      ...host,
      actions: {
        operation: (request) => {
          preserveCalls.push(request.descriptor.name);
          return Promise.resolve({ ok: true, data: 1 });
        },
      },
      events: { emit: (event) => preserveEmitted.push(event) },
    },
    evaluateHost: host,
  });
  preserveRt.state.values.name = 'Ada';
  preserveRt.forms.applyServerErrors('f', { email: 'server.taken' }, []);
  const blocked = await preserveRt.submitForm('f');
  assert.equal(blocked.valid, false);
  assert.equal(blocked.errors.email.messageKey, 'server.taken');
  assert.deepEqual(preserveCalls, []);
  assert.deepEqual(preserveEmitted.map((event) => event.event), ['invalid']);
});

test('form: id-less ui/form registers a form keyed by its compiled node key and runs field rules (F3)', async () => {
  const compiled = compileDocument({
    name: 'idless-form',
    state: { name: '' },
    root: {
      type: 'ui/form',
      props: { titleKey: 'f.t' },
      children: [
        {
          type: 'ui/input-text',
          props: { name: 'name', value: { $bind: 'values.name' }, labelKey: 'n', rules: [{ type: 'required' }] },
        },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.equal(rt.forms.hasAnyForm(), true);
  const form = rt.forms.getForm('ui/form:0');
  assert.ok(form, 'id-less ui/form is registered under its compiled node key');
  assert.deepEqual(Object.keys(form.rules), ['name']);

  const invalid = await rt.submitForm('ui/form:0');
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors.name.code, 'VALIDATION_REQUIRED');
  assert.equal(rt.state.meta.errors.name.code, 'VALIDATION_REQUIRED');
  assert.equal(rt.state.meta.touched.name, true);

  rt.onFieldChange('ui/form:0', 'name', 'Ada');
  assert.equal(rt.state.meta.dirty.name, true);
  rt.onFieldBlur('ui/form:0', 'name');
  const valid = await rt.submitForm('ui/form:0');
  assert.equal(valid.valid, true);
  rt.onFieldChange('ui/form:0', 'name', '');
  assert.equal(rt.state.meta.dirty.name, false);
});

test('form: id-less ui/form props.validation wires the form mode and rules (F3)', () => {
  const compiled = compileDocument({
    name: 'idless-validation',
    state: { name: '' },
    root: {
      type: 'ui/form',
      props: { titleKey: 'f.t', validation: { mode: 'onChange', rules: { name: [{ type: 'required' }] } } },
      children: [
        { type: 'ui/input-text', props: { name: 'name', value: { $bind: 'values.name' }, labelKey: 'n' } },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const form = rt.forms.getForm('ui/form:0');
  assert.ok(form);
  assert.equal(form.mode, 'onChange');
  rt.onFieldChange('ui/form:0', 'name', '');
  assert.equal(rt.state.meta.errors.name.code, 'VALIDATION_REQUIRED');
});

test('form: document without ui/form uses the implicit document form and document values scope (F3)', async () => {
  const compiled = compileDocument({
    name: 'doc-form',
    state: { name: '' },
    root: {
      type: 'ui/input-text',
      props: { name: 'name', value: { $bind: 'values.name' }, labelKey: 'n', rules: [{ type: 'required' }] },
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.equal(rt.forms.hasForm(DOCUMENT_FORM_ID), true);
  assert.equal(rt.forms.hasAnyForm(), true);
  assert.deepEqual(Object.keys(rt.forms.getForm(DOCUMENT_FORM_ID).rules), ['name']);

  const invalid = await rt.submitForm(DOCUMENT_FORM_ID);
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors.name.code, 'VALIDATION_REQUIRED');
  assert.equal(rt.state.meta.errors.name.code, 'VALIDATION_REQUIRED');
  assert.equal(rt.state.meta.touched.name, true);

  rt.onFieldChange(DOCUMENT_FORM_ID, 'name', 'Ada');
  assert.equal(rt.state.meta.dirty.name, true);
  const valid = await rt.submitForm(DOCUMENT_FORM_ID);
  assert.equal(valid.valid, true);

  rt.resetForm(DOCUMENT_FORM_ID);
  assert.equal(rt.state.values.name, '');
  assert.deepEqual(rt.state.meta.errors, {});
  assert.deepEqual(rt.state.meta.touched, {});
  assert.deepEqual(rt.state.meta.dirty, {});
});

test('form: a document with no validation rules registers no implicit form (F3)', () => {
  const compiled = compileDocument({
    name: 'plain-doc',
    state: { name: '' },
    root: { type: 'ui/text', props: { textKey: 'x.t' } },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.equal(rt.forms.hasAnyForm(), false);
});
