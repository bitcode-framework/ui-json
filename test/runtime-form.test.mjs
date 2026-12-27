import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDocument } from '../src/compiler/index.ts';
import { CONCRETE_FORM_PATH_RE } from '../src/form/rules.ts';
import { compositeInstancePath, encodeItemKey } from '../src/form/composite.ts';
import { hasForbiddenSegment } from '../src/validation/common.ts';
import {
  DOCUMENT_FORM_ID,
  DocumentRuntime,
  FormRuntime,
  executeEffects,
  getPathValue,
  setPathValue,
} from '../src/runtime/index.ts';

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

  // A mapped server error on a mounted field not covered by rules is preserved by validateAll
  // and blocks a later submit with an `invalid` event and no action dispatch (spec §7.3 steps 3-4).
  const preserveCompiled = compileDocument({
    name: 'preserve-page',
    state: { name: '', email: '' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onSubmit', rules: { name: [{ type: 'required' }] } },
      },
      events: {
        submit: [{ type: 'operation', name: 'records.save', input: { name: { $expr: 'values.name' } } }],
      },
      children: [
        { type: 'ui/input-text', props: { name: 'name', value: { $bind: 'values.name' }, labelKey: 'n' } },
        { type: 'ui/input-text', props: { name: 'email', value: { $bind: 'values.email' }, labelKey: 'e' } },
      ],
    },
  }, { profile: 'web' });
  const preserveCalls = [];
  const preserveEmitted = [];
  const preserveRt = new DocumentRuntime(preserveCompiled, {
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

test('form: syncFormMeta mirrors form.errors exactly, preserves unrelated server errors and clears server errors on success (R3-F2a)', async () => {
  const compiled = compileDocument({
    name: 'meta-mirror',
    state: { name: '', email: '' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: {
          mode: 'onSubmit',
          rules: { name: [{ type: 'required' }], email: [{ type: 'required' }] },
        },
      },
      children: [
        { type: 'ui/input-text', props: { name: 'name', value: { $bind: 'values.name' }, labelKey: 'n' } },
        { type: 'ui/input-text', props: { name: 'email', value: { $bind: 'values.email' }, labelKey: 'e' } },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, {
    host,
    evaluateHost: host,
    initialMeta: { errors: { unrelated: { messageKey: 'server.unrelated' } } },
  });
  const invalid = await rt.submitForm('f');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(rt.state.meta.errors).sort(), ['email', 'name', 'unrelated']);
  assert.equal(rt.state.meta.errors.name.code, 'VALIDATION_REQUIRED');
  assert.equal(rt.state.meta.errors.email.code, 'VALIDATION_REQUIRED');

  // Successful re-validation removes both local errors from form.errors AND meta.errors.
  rt.state.values.name = 'Ada';
  rt.state.values.email = 'ada@example.test';
  const valid = await rt.submitForm('f');
  assert.equal(valid.valid, true);
  assert.deepEqual(rt.forms.getForm('f').errors, {});
  assert.deepEqual(rt.state.meta.errors, { unrelated: { messageKey: 'server.unrelated' } });

  // Server-mapped error is cleared by the next successful validation of that path.
  const serverRt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  serverRt.state.values.name = 'Ada';
  serverRt.state.values.email = 'ada@example.test';
  serverRt.forms.applyServerErrors('f', { name: 'server.dup' }, []);
  serverRt.onFieldChange('f', 'email', 'ada@example.test');
  assert.deepEqual(serverRt.state.meta.errors.name, { code: 'VALIDATION_FAILED', messageKey: 'server.dup' });
  const serverValid = await serverRt.submitForm('f');
  assert.equal(serverValid.valid, true);
  assert.equal(serverRt.state.meta.errors.name, undefined);
  assert.deepEqual(serverRt.state.meta.errors, {});
});

test('form: syncFormMeta keeps other forms errors when one form re-validates (R3-F2a)', async () => {
  const compiled = compileDocument({
    name: 'two-forms-meta',
    state: { a: '', b: '' },
    root: {
      type: 'ui/card',
      children: [
        {
          type: 'ui/form',
          id: 'f1',
          props: { titleKey: 'a.t', validation: { mode: 'onSubmit', rules: { a: [{ type: 'required' }] } } },
          children: [{ type: 'ui/input-text', props: { name: 'a', value: { $bind: 'values.a' }, labelKey: 'a' } }],
        },
        {
          type: 'ui/form',
          id: 'f2',
          props: { titleKey: 'b.t', validation: { mode: 'onSubmit', rules: { b: [{ type: 'required' }] } } },
          children: [{ type: 'ui/input-text', props: { name: 'b', value: { $bind: 'values.b' }, labelKey: 'b' } }],
        },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.equal((await rt.submitForm('f1')).valid, false);
  assert.equal((await rt.submitForm('f2')).valid, false);
  assert.deepEqual(Object.keys(rt.state.meta.errors).sort(), ['a', 'b']);

  rt.state.values.a = 'ok';
  assert.equal((await rt.submitForm('f1')).valid, true);
  assert.deepEqual(Object.keys(rt.state.meta.errors), ['b']);
  rt.state.values.b = 'ok';
  assert.equal((await rt.submitForm('f2')).valid, true);
  assert.deepEqual(rt.state.meta.errors, {});
});

test('form: submit skips unmounted $if branch rules (field-level and form-level) and retains unmounted errors/touched (R3-F2b)', async () => {
  const doc = (show) => ({
    name: 'if-rules',
    state: { show, name: 'x' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onSubmit', rules: { name: [{ type: 'minLength', value: 3 }] } },
      },
      children: [
        {
          $if: 'values.show',
          then: {
            type: 'ui/input-text',
            props: {
              name: 'name',
              value: { $bind: 'values.name' },
              labelKey: 'n',
              rules: [{ type: 'email' }],
            },
          },
        },
      ],
    },
  });

  const hiddenCompiled = compileDocument(doc(false), { profile: 'web' });
  const hiddenRt = new DocumentRuntime(hiddenCompiled, { host, evaluateHost: host });
  const hiddenResult = await hiddenRt.submitForm('f');
  assert.equal(hiddenResult.valid, true, 'unmounted branch field-level and form-level rules are skipped');
  assert.deepEqual(hiddenResult.errors, {});
  assert.deepEqual(hiddenRt.forms.getForm('f').errors, {});
  assert.deepEqual(hiddenRt.state.meta.errors, {});
  assert.deepEqual(hiddenRt.state.meta.touched, {});

  const shownCompiled = compileDocument(doc(true), { profile: 'web' });
  const shownRt = new DocumentRuntime(shownCompiled, { host, evaluateHost: host });
  const invalid = await shownRt.submitForm('f');
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors.name.code, 'VALIDATION_MINLENGTH');
  assert.equal(shownRt.state.meta.touched.name, true);

  // Unmounting the branch retains existing errors/touched but they no longer block submit.
  shownRt.state.values.show = false;
  const unmounted = await shownRt.submitForm('f');
  assert.equal(unmounted.valid, true);
  assert.deepEqual(unmounted.errors, {});
  assert.equal(shownRt.forms.getForm('f').errors.name.code, 'VALIDATION_MINLENGTH');
  assert.equal(shownRt.state.meta.errors.name.code, 'VALIDATION_MINLENGTH');
  assert.equal(shownRt.state.meta.touched.name, true);
});

test('form: unmounted $if branch with required rule is skipped on submit (R3-F2b)', async () => {
  const compiled = compileDocument({
    name: 'if-required',
    state: { show: false, name: '' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $if: 'values.show',
          then: {
            type: 'ui/input-text',
            props: {
              name: 'name',
              value: { $bind: 'values.name' },
              labelKey: 'n',
              rules: [{ type: 'required' }],
            },
          },
        },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const result = await rt.submitForm('f');
  assert.equal(result.valid, true);
  assert.deepEqual(rt.state.meta.errors, {});
  assert.deepEqual(rt.state.meta.touched, {});

  rt.state.values.show = true;
  const shown = await rt.submitForm('f');
  assert.equal(shown.valid, false);
  assert.equal(shown.errors.name.code, 'VALIDATION_REQUIRED');
});

test('form: mount runs one validation pass for onChange forms with non-empty initial values (R3-F2c)', async () => {
  const compiled = compileDocument({
    name: 'mount-change',
    state: { email: 'not-an-email' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onChange', rules: { email: [{ type: 'email' }] } },
      },
      children: [{ type: 'ui/input-text', props: { name: 'email', value: { $bind: 'values.email' }, labelKey: 'e' } }],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.deepEqual(rt.state.meta.errors, {});
  let validationCalls = 0;
  const originalValidateInitial = rt.forms.validateInitialValues.bind(rt.forms);
  rt.forms.validateInitialValues = (...args) => {
    validationCalls += 1;
    return originalValidateInitial(...args);
  };
  await rt.mount();
  assert.equal(validationCalls, 1);
  assert.equal(rt.state.meta.errors.email.code, 'VALIDATION_EMAIL');
  assert.deepEqual(rt.state.meta.touched, {});
  assert.equal(rt.forms.getForm('f').submitted, false);
  await rt.mount();
  assert.equal(validationCalls, 1, 'initial validation runs once per runtime');

  // Subsequent successful change validation clears the stale error.
  rt.onFieldChange('f', 'email', 'ada@example.test');
  assert.equal(rt.state.meta.errors.email, undefined);
  assert.deepEqual(rt.state.meta.errors, {});

  // Empty initial values and onSubmit modes do not run initial validation.
  const emptyCompiled = compileDocument({
    name: 'mount-empty',
    state: { email: '' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t', validation: { mode: 'onChange', rules: { email: [{ type: 'email' }] } } },
      children: [{ type: 'ui/input-text', props: { name: 'email', value: { $bind: 'values.email' }, labelKey: 'e' } }],
    },
  }, { profile: 'web' });
  const emptyRt = new DocumentRuntime(emptyCompiled, { host, evaluateHost: host });
  await emptyRt.mount();
  assert.deepEqual(emptyRt.state.meta.errors, {});

  const onSubmitCompiled = compileDocument({
    name: 'mount-submit-mode',
    state: { email: 'not-an-email' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t', validation: { mode: 'onSubmit', rules: { email: [{ type: 'email' }] } } },
      children: [{ type: 'ui/input-text', props: { name: 'email', value: { $bind: 'values.email' }, labelKey: 'e' } }],
    },
  }, { profile: 'web' });
  const onSubmitRt = new DocumentRuntime(onSubmitCompiled, { host, evaluateHost: host });
  await onSubmitRt.mount();
  assert.deepEqual(onSubmitRt.state.meta.errors, {});
});

test('form: wildcard rule expansion uses bracket concrete paths (R4-F1)', async () => {
  const compiled = compileDocument({
    name: 'wildcard-bracket',
    state: { lines: [{ qty: 0 }, { qty: 5 }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onChange', rules: { 'lines[*].qty': [{ type: 'min', value: 1 }] } },
      },
      children: [
        { type: 'ui/input-number', props: { name: 'lines[0].qty', value: { $bind: 'values.lines[0].qty' }, labelKey: 'q0' } },
        { type: 'ui/input-number', props: { name: 'lines[1].qty', value: { $bind: 'values.lines[1].qty' }, labelKey: 'q1' } },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const invalid = await rt.submitForm('f');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(invalid.errors), ['lines[0].qty']);
  for (const path of Object.keys(invalid.errors)) assert.match(path, CONCRETE_FORM_PATH_RE);
  assert.deepEqual(Object.keys(rt.forms.getForm('f').errors), ['lines[0].qty']);
  assert.deepEqual(Object.keys(rt.state.meta.errors), ['lines[0].qty']);
  assert.deepEqual(Object.keys(rt.state.meta.touched).sort(), ['lines[0].qty', 'lines[1].qty']);

  // validateField and onChange address the field by its concrete bracket name.
  assert.equal(rt.forms.validateField('f', 'lines[0].qty', rt.currentScope()).code, 'VALIDATION_MIN');
  assert.equal(rt.forms.validateField('f', 'lines.0.qty', rt.currentScope()), null);
  rt.onFieldChange('f', 'lines[0].qty', 0);
  assert.equal(rt.forms.getForm('f').errors['lines[0].qty'].code, 'VALIDATION_MIN');
  assert.equal(rt.forms.getForm('f').errors['lines.0.qty'], undefined);
  assert.equal(rt.state.meta.errors['lines[0].qty'].code, 'VALIDATION_MIN');
  rt.onFieldChange('f', 'lines[0].qty', 2);
  assert.equal(rt.forms.getForm('f').errors['lines[0].qty'], undefined);
  assert.equal(rt.state.meta.errors['lines[0].qty'], undefined);

  // resetForm clears the expanded bracket keys.
  rt.resetForm('f');
  assert.deepEqual(rt.state.meta.errors, {});
  assert.deepEqual(rt.state.meta.touched, {});
});

test('form: nested wildcard rules expand every array level to bracket concrete paths (R4-F1)', async () => {
  const compiled = compileDocument({
    name: 'wildcard-nested',
    state: { groups: [{ items: [{ qty: 0 }] }, { items: [{ qty: 0 }, { qty: 3 }] }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onSubmit', rules: { 'groups[*].items[*].qty': [{ type: 'min', value: 1 }] } },
      },
      children: [{ type: 'ui/text', props: { textKey: 'x.t' } }],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const result = await rt.submitForm('f');
  assert.equal(result.valid, false);
  assert.deepEqual(
    Object.keys(result.errors).sort(),
    ['groups[0].items[0].qty', 'groups[1].items[0].qty'],
  );
  for (const path of Object.keys(result.errors)) assert.match(path, CONCRETE_FORM_PATH_RE);
});

test('form: $for fields resolve per item to bracket concrete paths (R4-F2)', async () => {
  const compiled = compileDocument({
    name: 'for-paths',
    state: { lines: [{ qty: 0 }, { qty: 0 }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onSubmit', rules: { 'lines[*].qty': [{ type: 'min', value: 1 }] } },
      },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: {
            type: 'ui/input-number',
            props: { name: 'lines[0].qty', value: { $bind: 'values.lines[0].qty' }, labelKey: 'q' },
          },
        },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const result = await rt.submitForm('f');
  assert.equal(result.valid, false);
  assert.deepEqual(Object.keys(result.errors).sort(), ['lines[0].qty', 'lines[1].qty']);
  for (const path of Object.keys(result.errors)) assert.match(path, CONCRETE_FORM_PATH_RE);
  assert.deepEqual(Object.keys(rt.state.meta.touched).sort(), ['lines[0].qty', 'lines[1].qty']);
  assert.deepEqual(Object.keys(rt.state.meta.errors).sort(), ['lines[0].qty', 'lines[1].qty']);

  // Relative field names inside $for resolve against the loop item.
  const relative = compileDocument({
    name: 'for-relative',
    state: { lines: [{ qty: 0 }, { qty: 0 }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onSubmit', rules: { 'lines[*].qty': [{ type: 'min', value: 1 }] } },
      },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: {
            type: 'ui/input-number',
            props: { name: 'qty', value: { $bind: 'values.lines[$index].qty' }, labelKey: 'q' },
          },
        },
      ],
    },
  }, { profile: 'web' });
  const relativeRt = new DocumentRuntime(relative, { host, evaluateHost: host });
  const relativeResult = await relativeRt.submitForm('f');
  assert.equal(relativeResult.valid, false);
  assert.deepEqual(Object.keys(relativeResult.errors).sort(), ['lines[0].qty', 'lines[1].qty']);
});

test('form: $for where-excluded and $if-unmounted items are skipped per item path (R4-F2)', async () => {
  const makeDoc = ({ show, lines, where }) => ({
    name: 'for-where-paths',
    state: { show, lines },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onSubmit', rules: { 'lines[*].qty': [{ type: 'min', value: 1 }] } },
      },
      children: [
        {
          $if: 'values.show',
          then: {
            $for: {
              items: 'values.lines',
              as: 'line',
              index: 'i',
              key: { kind: 'path', path: 'args.i' },
              ...(where ? { where } : {}),
            },
            children: {
              type: 'ui/input-number',
              props: { name: 'lines[0].qty', value: { $bind: 'values.lines[0].qty' }, labelKey: 'q' },
            },
          },
        },
      ],
    },
  });

  // where excludes item 1: only item 0 is validated and touched.
  const whereRt = new DocumentRuntime(
    compileDocument(makeDoc({ show: true, lines: [{ qty: 0 }, { qty: 0, hidden: true }], where: '!args.line.hidden' }), { profile: 'web' }),
    { host, evaluateHost: host },
  );
  const whereResult = await whereRt.submitForm('f');
  assert.equal(whereResult.valid, false);
  assert.deepEqual(Object.keys(whereResult.errors), ['lines[0].qty']);
  assert.deepEqual(Object.keys(whereRt.state.meta.touched), ['lines[0].qty']);
  assert.deepEqual(Object.keys(whereRt.state.meta.errors), ['lines[0].qty']);
  whereRt.state.values.lines[0].qty = 2;
  assert.equal((await whereRt.submitForm('f')).valid, true);

  // $if false around the $for: no item validated, no error/touched entry.
  const ifRt = new DocumentRuntime(
    compileDocument(makeDoc({ show: false, lines: [{ qty: 0 }, { qty: 0 }] }), { profile: 'web' }),
    { host, evaluateHost: host },
  );
  const ifResult = await ifRt.submitForm('f');
  assert.equal(ifResult.valid, true);
  assert.deepEqual(ifResult.errors, {});
  assert.deepEqual(ifRt.state.meta.errors, {});
  assert.deepEqual(ifRt.state.meta.touched, {});
  ifRt.state.values.show = true;
  const shown = await ifRt.submitForm('f');
  assert.equal(shown.valid, false);
  assert.deepEqual(Object.keys(shown.errors).sort(), ['lines[0].qty', 'lines[1].qty']);
});

test('form: nested $for fields resolve to per-item concrete paths (R4-F2)', async () => {
  const compiled = compileDocument({
    name: 'for-nested-paths',
    state: { groups: [{ items: [{ qty: 0 }] }, { items: [{ qty: 0 }] }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onSubmit', rules: { 'groups[*].items[*].qty': [{ type: 'min', value: 1 }] } },
      },
      children: [
        {
          $for: { items: 'values.groups', as: 'group', index: 'gi', key: { kind: 'path', path: 'args.gi' } },
          children: [
            {
              $for: { items: 'args.group.items', as: 'item', index: 'ii', key: { kind: 'path', path: 'args.ii' } },
              children: {
                type: 'ui/input-number',
                props: { name: 'qty', value: { $bind: 'values.groups[0].items[0].qty' }, labelKey: 'q' },
              },
            },
          ],
        },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const result = await rt.submitForm('f');
  assert.equal(result.valid, false);
  assert.deepEqual(
    Object.keys(result.errors).sort(),
    ['groups[0].items[0].qty', 'groups[1].items[0].qty'],
  );
  for (const path of Object.keys(result.errors)) assert.match(path, CONCRETE_FORM_PATH_RE);
});

test('form: field-level rules inside $for apply per item (R4-F2)', async () => {
  for (const name of ['qty', 'lines[0].qty']) {
    const compiled = compileDocument({
      name: 'for-field-rules',
      state: { lines: [{ qty: 0 }, { qty: 0 }] },
      root: {
        type: 'ui/form',
        id: 'f',
        props: { titleKey: 'f.t' },
        children: [
          {
            $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
            children: {
              type: 'ui/input-number',
              props: {
                name,
                value: { $bind: 'values.lines[0].qty' },
                labelKey: 'q',
                rules: [{ type: 'min', value: 1 }],
              },
            },
          },
        ],
      },
    }, { profile: 'web' });
    const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
    const result = await rt.submitForm('f');
    assert.equal(result.valid, false, `name=${name}`);
    assert.deepEqual(Object.keys(result.errors).sort(), ['lines[0].qty', 'lines[1].qty'], `name=${name}`);
    for (const path of Object.keys(result.errors)) assert.match(path, CONCRETE_FORM_PATH_RE);
    assert.deepEqual(Object.keys(rt.state.meta.touched).sort(), ['lines[0].qty', 'lines[1].qty']);
    rt.state.values.lines[0].qty = 2;
    rt.state.values.lines[1].qty = 3;
    assert.equal((await rt.submitForm('f')).valid, true, `name=${name}`);
  }
});

test('form: an unmounted field server error does not block submit with or without a local rule (R4-F3)', async () => {
  const makeDoc = (withRule, show) => ({
    name: 'unmounted-server-error',
    state: { show, name: 'Ada', email: 'a@b.co' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $if: 'values.show',
          then: {
            type: 'ui/input-text',
            props: {
              name: 'email',
              value: { $bind: 'values.email' },
              labelKey: 'e',
              ...(withRule ? { rules: [{ type: 'required' }] } : {}),
            },
          },
        },
        { type: 'ui/input-text', props: { name: 'name', value: { $bind: 'values.name' }, labelKey: 'n' } },
      ],
    },
  });

  for (const withRule of [false, true]) {
    const rt = new DocumentRuntime(compileDocument(makeDoc(withRule, false), { profile: 'web' }), { host, evaluateHost: host });
    rt.forms.applyServerErrors('f', { email: 'server.dup' }, []);
    const result = await rt.submitForm('f');
    assert.equal(result.valid, true, `withRule=${withRule}`);
    assert.deepEqual(result.errors, {});
    assert.equal(rt.forms.getForm('f').errors.email.messageKey, 'server.dup');
    assert.equal(rt.state.meta.errors.email.messageKey, 'server.dup');
  }

  // A mounted field server error (no local rule) still blocks submit.
  const mounted = new DocumentRuntime(compileDocument(makeDoc(false, true), { profile: 'web' }), { host, evaluateHost: host });
  mounted.forms.applyServerErrors('f', { email: 'server.dup' }, []);
  const blocked = await mounted.submitForm('f');
  assert.equal(blocked.valid, false);
  assert.equal(blocked.errors.email.messageKey, 'server.dup');
});

test('form: field-level rules in nested $for rebase per item (R5-F1)', async () => {
  for (const items of ['args.group.items', '$self.items']) {
    for (const name of ['qty', 'groups[0].items[0].qty']) {
      const compiled = compileDocument({
        name: 'nested-field-rules',
        state: { groups: [{ items: [{ qty: 0 }] }, { items: [{ qty: 0 }] }] },
        root: {
          type: 'ui/form',
          id: 'f',
          props: { titleKey: 'f.t' },
          children: [
            {
              $for: { items: 'values.groups', as: 'group', index: 'gi', key: { kind: 'path', path: 'args.gi' } },
              children: [
                {
                  $for: { items, as: 'item', index: 'ii', key: { kind: 'path', path: 'args.ii' } },
                  children: {
                    type: 'ui/input-number',
                    props: {
                      name,
                      value: { $bind: 'values.groups[0].items[0].qty' },
                      labelKey: 'q',
                      rules: [{ type: 'min', value: 1 }],
                    },
                  },
                },
              ],
            },
          ],
        },
      }, { profile: 'web' });
      const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
      const result = await rt.submitForm('f');
      assert.equal(result.valid, false, `${items}/${name}`);
      assert.deepEqual(
        Object.keys(result.errors).sort(),
        ['groups[0].items[0].qty', 'groups[1].items[0].qty'],
        `${items}/${name}`,
      );
      for (const path of Object.keys(result.errors)) assert.match(path, CONCRETE_FORM_PATH_RE);
      assert.deepEqual(
        Object.keys(rt.state.meta.touched).sort(),
        ['groups[0].items[0].qty', 'groups[1].items[0].qty'],
        `${items}/${name}`,
      );
      rt.state.values.groups[0].items[0].qty = 2;
      rt.state.values.groups[1].items[0].qty = 2;
      assert.equal((await rt.submitForm('f')).valid, true, `${items}/${name}`);
    }
  }
});

test('form: $for empty branch field-level rules use the parent scope (R5-F2)', async () => {
  const makeDoc = () => ({
    name: 'for-empty-field-rules',
    state: { lines: [], note: '' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: { type: 'ui/input-number', props: { name: 'qty', value: { $bind: 'values.lines[0].qty' }, labelKey: 'q' } },
          empty: {
            type: 'ui/input-text',
            props: { name: 'note', value: { $bind: 'values.note' }, labelKey: 'n', rules: [{ type: 'required' }] },
          },
        },
      ],
    },
  });

  const emptyRt = new DocumentRuntime(compileDocument(makeDoc(), { profile: 'web' }), { host, evaluateHost: host });
  const emptyResult = await emptyRt.submitForm('f');
  assert.equal(emptyResult.valid, false);
  assert.deepEqual(Object.keys(emptyResult.errors), ['note']);
  assert.equal(emptyResult.errors.note.code, 'VALIDATION_REQUIRED');
  assert.deepEqual(Object.keys(emptyRt.state.meta.touched), ['note']);
  emptyRt.state.values.note = 'ok';
  assert.equal((await emptyRt.submitForm('f')).valid, true);

  const nonEmptyRt = new DocumentRuntime(compileDocument(makeDoc(), { profile: 'web' }), { host, evaluateHost: host });
  nonEmptyRt.state.values.lines = [{ qty: 1 }];
  const nonEmptyResult = await nonEmptyRt.submitForm('f');
  assert.equal(nonEmptyResult.valid, true);
  assert.deepEqual(nonEmptyResult.errors, {});
  assert.deepEqual(nonEmptyRt.state.meta.touched, {});
  assert.deepEqual(nonEmptyRt.forms.getForm('f').errors, {});
});

test('form: a field named like the loop array resolves item-relative under $for where (R5-F3)', async () => {
  const compiled = compileDocument({
    name: 'name-eq-array',
    state: { lines: [{ lines: 2, hidden: false }, { lines: 0, hidden: true }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $for: {
            items: 'values.lines',
            as: 'line',
            index: 'i',
            key: { kind: 'path', path: 'args.i' },
            where: '!args.line.hidden',
          },
          children: {
            type: 'ui/input-number',
            props: { name: 'lines', value: { $bind: 'values.lines[0].lines' }, labelKey: 'q', rules: [{ type: 'min', value: 1 }] },
          },
        },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const result = await rt.submitForm('f');
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, {});
  assert.deepEqual(Object.keys(rt.state.meta.touched), ['lines[0].lines']);

  rt.state.values.lines[1].hidden = false;
  const both = await rt.submitForm('f');
  assert.equal(both.valid, false);
  assert.deepEqual(Object.keys(both.errors), ['lines[1].lines']);
  assert.deepEqual(Object.keys(rt.state.meta.touched).sort(), ['lines[0].lines', 'lines[1].lines']);
});

test('form: array-prefixed non-index field names resolve item-relative (R6-F1)', async () => {
  const makeDoc = ({ name, where, formRule }) => ({
    name: 'array-prefixed-no-index',
    state: { lines: [{ lines: { qty: 0 }, hidden: false }, { lines: { qty: 0 }, hidden: true }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        ...(formRule ? { validation: { mode: 'onSubmit', rules: { 'lines[*].lines.qty': [{ type: 'min', value: 1 }] } } } : {}),
      },
      children: [
        {
          $for: {
            items: 'values.lines',
            as: 'line',
            index: 'i',
            key: { kind: 'path', path: 'args.i' },
            ...(where ? { where: '!args.line.hidden' } : {}),
          },
          children: {
            type: 'ui/input-number',
            props: {
              name,
              value: { $bind: 'values.lines[0].lines.qty' },
              labelKey: 'q',
              ...(formRule ? {} : { rules: [{ type: 'min', value: 1 }] }),
            },
          },
        },
      ],
    },
  });

  // Field-level rule: lines.qty is item-relative (lines[i].lines.qty), one concrete path per item.
  const rt = new DocumentRuntime(compileDocument(makeDoc({ name: 'lines.qty', where: false, formRule: false }), { profile: 'web' }), { host, evaluateHost: host });
  const result = await rt.submitForm('f');
  assert.equal(result.valid, false);
  assert.deepEqual(Object.keys(result.errors).sort(), ['lines[0].lines.qty', 'lines[1].lines.qty']);
  for (const path of Object.keys(result.errors)) assert.match(path, CONCRETE_FORM_PATH_RE);
  assert.deepEqual(Object.keys(rt.state.meta.touched).sort(), ['lines[0].lines.qty', 'lines[1].lines.qty']);
  assert.deepEqual(Object.keys(rt.state.meta.errors).sort(), ['lines[0].lines.qty', 'lines[1].lines.qty']);

  // validateField / onFieldChange / dirty / resetForm use the same concrete item path.
  assert.equal(rt.forms.validateField('f', 'lines[0].lines.qty', rt.currentScope()).code, 'VALIDATION_MIN');
  assert.equal(rt.forms.validateField('f', 'lines.qty', rt.currentScope()), null);
  rt.onFieldChange('f', 'lines[0].lines.qty', 5);
  assert.equal(rt.forms.getForm('f').errors['lines[0].lines.qty'], undefined);
  assert.equal(rt.forms.getForm('f').errors['lines.qty'], undefined);
  assert.equal(rt.state.meta.dirty['lines[0].lines.qty'], true);
  rt.state.values.lines[0].lines.qty = 5;
  rt.state.values.lines[1].lines.qty = 5;
  assert.equal((await rt.submitForm('f')).valid, true);
  rt.resetForm('f');
  assert.deepEqual(rt.state.meta.errors, {});
  assert.deepEqual(rt.state.meta.touched, {});
  assert.deepEqual(rt.state.meta.dirty, {});

  // Form-level wildcard rule with the same field name.
  const formRt = new DocumentRuntime(compileDocument(makeDoc({ name: 'lines.qty', where: false, formRule: true }), { profile: 'web' }), { host, evaluateHost: host });
  const formResult = await formRt.submitForm('f');
  assert.equal(formResult.valid, false);
  assert.deepEqual(Object.keys(formResult.errors).sort(), ['lines[0].lines.qty', 'lines[1].lines.qty']);

  // $for where: the hidden item's path is not validated or touched.
  const whereRt = new DocumentRuntime(compileDocument(makeDoc({ name: 'lines.qty', where: true, formRule: false }), { profile: 'web' }), { host, evaluateHost: host });
  const whereResult = await whereRt.submitForm('f');
  assert.equal(whereResult.valid, false);
  assert.deepEqual(Object.keys(whereResult.errors), ['lines[0].lines.qty']);
  assert.deepEqual(Object.keys(whereRt.state.meta.touched), ['lines[0].lines.qty']);

  // Nested property array path: values.order.lines + name order.lines.qty -> order.lines[i].order.lines.qty.
  const nested = compileDocument({
    name: 'nested-array-prefix-path',
    state: { order: { lines: [{ order: { lines: { qty: 0 } } }, { order: { lines: { qty: 0 } } }] } },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $for: { items: 'values.order.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: {
            type: 'ui/input-number',
            props: {
              name: 'order.lines.qty',
              value: { $bind: 'values.order.lines[0].order.lines.qty' },
              labelKey: 'q',
              rules: [{ type: 'min', value: 1 }],
            },
          },
        },
      ],
    },
  }, { profile: 'web' });
  const nestedRt = new DocumentRuntime(nested, { host, evaluateHost: host });
  const nestedResult = await nestedRt.submitForm('f');
  assert.equal(nestedResult.valid, false);
  assert.deepEqual(
    Object.keys(nestedResult.errors).sort(),
    ['order.lines[0].order.lines.qty', 'order.lines[1].order.lines.qty'],
  );
  assert.deepEqual(
    Object.keys(nestedRt.state.meta.touched).sort(),
    ['order.lines[0].order.lines.qty', 'order.lines[1].order.lines.qty'],
  );
});

const bindableFieldManifest = {
  type: 'acme/field',
  version: '1.0.0',
  tier: 'native',
  profiles: ['web'],
  props: {
    name: { type: 'string', bindable: true },
    value: { type: 'any', bindable: true },
    labelKey: { type: 'string' },
    rules: { type: 'array' },
  },
  implementation: { web: './field.ts' },
};

test('form: field-level rules follow $expr and $bind names outside $for (R7-F1)', async () => {
  const compiled = compileDocument({
    name: 'dynamic-field-rules',
    state: { qty: '', price: 0 },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          type: 'ui/input-text',
          props: {
            name: { $expr: "'qty'" },
            value: { $bind: 'values.qty' },
            labelKey: 'q',
            rules: [{ type: 'required' }],
          },
        },
        {
          type: 'acme/field',
          props: {
            name: { $bind: 'values.price' },
            value: { $bind: 'values.price' },
            labelKey: 'p',
            rules: [{ type: 'min', value: 1 }],
          },
        },
      ],
    },
  }, { manifests: [bindableFieldManifest], profile: 'web' });
  assert.deepEqual(compiled.validation, {}, 'dynamic field names never compile to a literal path');

  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.equal(rt.forms.validateField('f', 'qty').code, 'VALIDATION_REQUIRED');
  assert.equal(rt.forms.validateField('f', 'price').code, 'VALIDATION_MIN');
  assert.equal(rt.forms.validateField('f', 'field'), null);

  const invalid = await rt.submitForm('f');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(invalid.errors).sort(), ['price', 'qty']);
  assert.equal(invalid.errors.qty.code, 'VALIDATION_REQUIRED');
  assert.equal(invalid.errors.price.code, 'VALIDATION_MIN');
  assert.deepEqual(Object.keys(rt.state.meta.errors).sort(), ['price', 'qty']);
  assert.deepEqual(Object.keys(rt.state.meta.touched).sort(), ['price', 'qty']);

  rt.onFieldChange('f', 'qty', 'Ada');
  rt.onFieldChange('f', 'price', 2);
  assert.equal(rt.state.meta.dirty.qty, true);
  assert.equal(rt.state.meta.dirty.price, true);
  assert.deepEqual(rt.state.meta.errors, {});
  assert.equal((await rt.submitForm('f')).valid, true);

  rt.resetForm('f');
  assert.deepEqual(rt.state.meta.errors, {});
  assert.deepEqual(rt.state.meta.touched, {});
  assert.deepEqual(rt.state.meta.dirty, {});
});

test('form: implicit document form registers dynamic field rules (R7-F1)', async () => {
  const compiled = compileDocument({
    name: 'doc-dynamic-field',
    state: { name: '' },
    root: {
      type: 'ui/input-text',
      props: {
        name: { $expr: "'name'" },
        value: { $bind: 'values.name' },
        labelKey: 'n',
        rules: [{ type: 'required' }],
      },
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.equal(rt.forms.hasForm(DOCUMENT_FORM_ID), true);
  const invalid = await rt.submitForm(DOCUMENT_FORM_ID);
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors.name.code, 'VALIDATION_REQUIRED');
  assert.equal(rt.state.meta.errors.name.code, 'VALIDATION_REQUIRED');
});

test('form: $expr field names inside $for resolve field-level rules per item (R7-F1)', async () => {
  const makeDoc = ({ where, items }) => ({
    name: 'dynamic-field-rules-for',
    state: { lines: items },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $for: {
            items: 'values.lines',
            as: 'line',
            index: 'i',
            key: { kind: 'path', path: 'args.i' },
            ...(where ? { where: '!args.line.hidden' } : {}),
          },
          children: {
            type: 'ui/input-text',
            props: {
              name: { $expr: 'args.line.field' },
              value: { $bind: 'values.lines[0].qty' },
              labelKey: 'q',
              rules: [{ type: 'required' }],
            },
          },
        },
      ],
    },
  });

  const items = [
    { field: 'qty', qty: '', hidden: false },
    { field: 'price', qty: '', hidden: false },
  ];
  const compiled = compileDocument(makeDoc({ where: false, items }), { profile: 'web' });
  assert.deepEqual(compiled.validation, {});
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.equal(rt.forms.validateField('f', 'lines[0].qty').code, 'VALIDATION_REQUIRED');
  assert.equal(rt.forms.validateField('f', 'lines[1].price').code, 'VALIDATION_REQUIRED');
  assert.equal(rt.forms.validateField('f', 'lines[0].field'), null);
  assert.equal(rt.forms.validateField('f', 'lines[1].field'), null);

  const invalid = await rt.submitForm('f');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(invalid.errors).sort(), ['lines[0].qty', 'lines[1].price']);
  for (const path of Object.keys(invalid.errors)) assert.match(path, CONCRETE_FORM_PATH_RE);
  assert.deepEqual(Object.keys(rt.state.meta.touched).sort(), ['lines[0].qty', 'lines[1].price']);
  assert.deepEqual(Object.keys(rt.state.meta.errors).sort(), ['lines[0].qty', 'lines[1].price']);

  rt.onFieldChange('f', 'lines[0].qty', 'a');
  rt.onFieldChange('f', 'lines[1].price', 'b');
  assert.equal(rt.state.meta.dirty['lines[0].qty'], true);
  assert.equal(rt.state.meta.dirty['lines[1].price'], true);
  assert.deepEqual(rt.state.meta.errors, {});
  assert.equal((await rt.submitForm('f')).valid, true);

  rt.resetForm('f');
  assert.deepEqual(rt.state.meta.errors, {});
  assert.deepEqual(rt.state.meta.touched, {});
  assert.deepEqual(rt.state.meta.dirty, {});

  // $for where: the hidden item's dynamic field path is not validated or touched.
  const whereRt = new DocumentRuntime(
    compileDocument(makeDoc({
      where: true,
      items: [
        { field: 'qty', qty: '', hidden: false },
        { field: 'price', qty: '', hidden: true },
      ],
    }), { profile: 'web' }),
    { host, evaluateHost: host },
  );
  const whereResult = await whereRt.submitForm('f');
  assert.equal(whereResult.valid, false);
  assert.deepEqual(Object.keys(whereResult.errors), ['lines[0].qty']);
  assert.deepEqual(Object.keys(whereRt.state.meta.touched), ['lines[0].qty']);
});

test('form: $bind field names inside $for resolve field-level rules per item (R7-F1)', async () => {
  const compiled = compileDocument({
    name: 'bind-field-rules-for',
    state: { lines: [{ qty: '' }, { qty: '' }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: {
            type: 'acme/field',
            props: {
              name: { $bind: 'values.lines[0].qty' },
              value: { $bind: 'values.lines[0].qty' },
              labelKey: 'q',
              rules: [{ type: 'required' }],
            },
          },
        },
      ],
    },
  }, { manifests: [bindableFieldManifest], profile: 'web' });
  assert.deepEqual(compiled.validation, {});

  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const invalid = await rt.submitForm('f');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(invalid.errors).sort(), ['lines[0].qty', 'lines[1].qty']);
  assert.deepEqual(Object.keys(rt.state.meta.touched).sort(), ['lines[0].qty', 'lines[1].qty']);

  rt.state.values.lines[0].qty = 'a';
  rt.state.values.lines[1].qty = 'b';
  assert.equal((await rt.submitForm('f')).valid, true);
});

test('form: stale error for a renamed dynamic field name is retained but non-blocking (R8-F1)', async () => {
  const compiled = compileDocument({
    name: 'stale-rename',
    state: { field: 'qty', qty: '', price: 'ok' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          type: 'ui/input-text',
          props: {
            name: { $expr: 'values.field' },
            value: { $bind: 'values.qty' },
            labelKey: 'q',
            rules: [{ type: 'required' }],
          },
        },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const first = await rt.submitForm('f');
  assert.equal(first.valid, false);
  assert.deepEqual(Object.keys(first.errors), ['qty']);
  assert.equal(rt.state.meta.errors.qty.code, 'VALIDATION_REQUIRED');

  rt.state.values.field = 'price';
  const second = await rt.submitForm('f');
  assert.equal(second.valid, true, 'the renamed field (price) is valid; stale qty error does not block');
  assert.deepEqual(second.errors, {});
  assert.equal(rt.state.meta.errors.qty.code, 'VALIDATION_REQUIRED');
  assert.equal(rt.forms.validateField('f', 'qty'), null);
});

test('form: stale error for a removed $for item is retained but non-blocking (R8-F1)', async () => {
  const compiled = compileDocument({
    name: 'stale-remove',
    state: { lines: [{ qty: '' }, { qty: '' }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: {
            type: 'ui/input-text',
            props: {
              name: 'qty',
              value: { $bind: 'values.lines[0].qty' },
              labelKey: 'q',
              rules: [{ type: 'required' }],
            },
          },
        },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const first = await rt.submitForm('f');
  assert.equal(first.valid, false);
  assert.deepEqual(Object.keys(first.errors).sort(), ['lines[0].qty', 'lines[1].qty']);

  rt.state.values.lines = [{ qty: 'ok' }];
  rt.onFieldChange('f', 'lines[0].qty', 'ok');
  const second = await rt.submitForm('f');
  assert.equal(second.valid, true, 'the removed item error does not block');
  assert.deepEqual(second.errors, {});
  assert.equal(rt.state.meta.errors['lines[1].qty'].code, 'VALIDATION_REQUIRED');
});

test('form: stale wildcard error after array shrink is retained but non-blocking (R8-F1)', async () => {
  const compiled = compileDocument({
    name: 'stale-wildcard-shrink',
    state: { lines: [{ qty: '' }, { qty: '' }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: {
        titleKey: 'f.t',
        validation: { mode: 'onSubmit', rules: { 'lines[*].qty': [{ type: 'required' }] } },
      },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: {
            type: 'ui/input-text',
            props: { name: 'qty', value: { $bind: 'values.lines[0].qty' }, labelKey: 'q' },
          },
        },
      ],
    },
  }, { profile: 'web' });
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const first = await rt.submitForm('f');
  assert.equal(first.valid, false);
  assert.deepEqual(Object.keys(first.errors).sort(), ['lines[0].qty', 'lines[1].qty']);

  rt.state.values.lines = [{ qty: 'ok' }];
  const second = await rt.submitForm('f');
  assert.equal(second.valid, true, 'the stale wildcard error for the removed item does not block');
  assert.deepEqual(second.errors, {});
  assert.equal(rt.state.meta.errors['lines[1].qty'].code, 'VALIDATION_REQUIRED');
});

const compositeWrapperManifest = {
  type: 'acme/wrapper',
  version: '1.0.0',
  tier: 'composite',
  profiles: ['web'],
  source: './wrapper.json',
};

const compositeWrapperDoc = {
  name: 'wrapper',
  inputs: { fieldName: { type: 'string', bindable: true } },
  root: {
    type: 'ui/form',
    id: 'inner',
    props: { titleKey: 'inner.t' },
    children: [
      {
        type: 'acme/field',
        props: {
          name: { $bind: 'args.fieldName' },
          value: { $bind: 'values.qty' },
          labelKey: 'q',
          rules: [{ type: 'required' }],
        },
      },
    ],
  },
};

test('form: unbound composite inputs key fields by the composite instance path (R8-F2)', async () => {
  for (const fieldName of ['qty', { $expr: "'qty'" }]) {
    const compiled = compileDocument({
      name: 'composite-instance',
      state: { qty: '' },
      root: { type: 'acme/wrapper', props: { fieldName } },
    }, {
      manifests: [compositeWrapperManifest, bindableFieldManifest],
      documents: { wrapper: compositeWrapperDoc },
      profile: 'web',
    });
    assert.deepEqual(compiled.diagnostics, []);
    const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
    const invalid = await rt.submitForm('inner');
    assert.equal(invalid.valid, false);
    assert.deepEqual(Object.keys(invalid.errors), ['acme-wrapper-0.qty']);
    assert.deepEqual(Object.keys(rt.state.meta.touched), ['acme-wrapper-0.qty']);
    assert.equal(rt.forms.validateField('inner', 'acme-wrapper-0.qty').code, 'VALIDATION_REQUIRED');
    assert.equal(rt.forms.validateField('inner', 'args.fieldName'), null);

    rt.onFieldChange('inner', 'acme-wrapper-0.qty', 'filled');
    assert.deepEqual(rt.state.values['acme-wrapper-0'], { qty: 'filled' });
    const valid = await rt.submitForm('inner');
    assert.equal(valid.valid, true);
    assert.deepEqual(valid.errors, {});
  }
});

test('form: bound composite input keeps the outer caller values path (R8-F2)', async () => {
  const compiled = compileDocument({
    name: 'composite-bound',
    state: { qty: '' },
    root: { type: 'acme/wrapper', props: { fieldName: { $bind: 'values.qty' } } },
  }, {
    manifests: [compositeWrapperManifest, bindableFieldManifest],
    documents: { wrapper: compositeWrapperDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const invalid = await rt.submitForm('inner');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(invalid.errors), ['qty']);
  assert.deepEqual(Object.keys(rt.state.meta.touched), ['qty']);

  rt.onFieldChange('inner', 'qty', 'filled');
  assert.equal(rt.state.values.qty, 'filled');
  assert.equal((await rt.submitForm('inner')).valid, true);
});

test('form: multiple composite instances key local fields by distinct instance paths (R8-F2)', async () => {
  const compiled = compileDocument({
    name: 'two-composites',
    state: {},
    root: [
      { type: 'acme/wrapper', id: 'billing', props: { fieldName: 'qty' } },
      { type: 'acme/wrapper', id: 'shipping', props: { fieldName: 'qty' } },
    ],
  }, {
    manifests: [compositeWrapperManifest, bindableFieldManifest],
    documents: { wrapper: compositeWrapperDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const invalid = await rt.submitForm('inner');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(invalid.errors).sort(), ['billing.qty', 'shipping.qty']);

  rt.onFieldChange('inner', 'billing.qty', '1');
  rt.onFieldChange('inner', 'shipping.qty', '2');
  assert.deepEqual(rt.state.values, { billing: { qty: '1' }, shipping: { qty: '2' } });
  assert.equal((await rt.submitForm('inner')).valid, true);
});

test('form: composite inside $for keys local fields with the loop item key (R8-F2)', async () => {
  const compiled = compileDocument({
    name: 'composite-loop',
    state: { rows: [{ k: 'a' }, { k: 'b' }] },
    root: {
      $for: { items: 'values.rows', as: 'row', index: 'i', key: 'args.row.k' },
      children: { type: 'acme/wrapper', id: 'box', props: { fieldName: 'qty' } },
    },
  }, {
    manifests: [compositeWrapperManifest, bindableFieldManifest],
    documents: { wrapper: compositeWrapperDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const invalid = await rt.submitForm('inner');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(invalid.errors).sort(), ['box#a.qty', 'box#b.qty']);
  assert.deepEqual(Object.keys(rt.state.meta.touched).sort(), ['box#a.qty', 'box#b.qty']);

  rt.onFieldChange('inner', 'box#a.qty', 'A');
  assert.deepEqual(rt.state.values['box#a'], { qty: 'A' });
  const second = await rt.submitForm('inner');
  assert.equal(second.valid, false);
  assert.deepEqual(Object.keys(second.errors), ['box#b.qty']);
  rt.onFieldChange('inner', 'box#b.qty', 'B');
  assert.equal((await rt.submitForm('inner')).valid, true);
});

test('form: nested composite instances prefix local fields with the outer instance path (R8-F2)', async () => {
  const outerManifest = {
    type: 'acme/outer',
    version: '1.0.0',
    tier: 'composite',
    profiles: ['web'],
    source: './outer.json',
  };
  const outerDoc = {
    name: 'outer',
    inputs: {},
    root: {
      type: 'acme/wrapper',
      id: 'innerC',
      props: { fieldName: 'qty' },
    },
  };
  const compiled = compileDocument({
    name: 'nested-composite',
    state: {},
    root: { type: 'acme/outer', id: 'outerC', props: {} },
  }, {
    manifests: [outerManifest, compositeWrapperManifest, bindableFieldManifest],
    documents: { outer: outerDoc, wrapper: compositeWrapperDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const invalid = await rt.submitForm('inner');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(invalid.errors), ['outerC.innerC.qty']);

  rt.onFieldChange('inner', 'outerC.innerC.qty', 'ok');
  assert.deepEqual(rt.state.values, { outerC: { innerC: { qty: 'ok' } } });
  assert.equal((await rt.submitForm('inner')).valid, true);
});

test('form: composite with a static inner field and form-level validation prefixes rules (R8-F2)', async () => {
  const staticWrapperDoc = {
    name: 'wrapper',
    inputs: {},
    root: {
      type: 'ui/form',
      id: 'inner',
      props: {
        validation: { mode: 'onBlur', rules: { qty: [{ type: 'required' }] } },
      },
      children: [
        {
          type: 'acme/field',
          props: { name: 'qty', value: { $bind: 'values.qty' }, labelKey: 'q' },
        },
      ],
    },
  };
  const compiled = compileDocument({
    name: 'composite-static',
    state: {},
    root: { type: 'acme/wrapper', props: {} },
  }, {
    manifests: [compositeWrapperManifest, bindableFieldManifest],
    documents: { wrapper: staticWrapperDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.equal(rt.forms.getForm('inner').mode, 'onBlur');
  const invalid = await rt.submitForm('inner');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(invalid.errors), ['acme-wrapper-0.qty']);

  rt.onFieldChange('inner', 'acme-wrapper-0.qty', 'ok');
  assert.deepEqual(rt.state.values['acme-wrapper-0'], { qty: 'ok' });
  assert.equal((await rt.submitForm('inner')).valid, true);
});

test('form: reserved prototype names cannot pollute values or Object.prototype (R9-F1)', async () => {
  assert.equal(getPathValue({ a: { b: 1 } }, 'a.b'), 1);
  assert.equal(getPathValue({}, '__proto__.polluted'), undefined);
  assert.throws(
    () => setPathValue({}, '__proto__.polluted', 'x'),
    (error) => error.code === 'FORM_PATH_INVALID',
  );
  assert.throws(
    () => setPathValue({}, 'a.constructor.prototype.polluted', 'x'),
    (error) => error.code === 'FORM_PATH_INVALID',
  );
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);

  const diagnostics = [];
  const plain = compileDocument({
    name: 'proto-field',
    state: { x: '' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          type: 'ui/input-text',
          props: { name: '__proto__', value: { $bind: 'values.x' }, labelKey: 'q', rules: [{ type: 'required' }] },
        },
      ],
    },
  }, { profile: 'web' });
  const plainRuntime = new DocumentRuntime(plain, {
    host: { ...host, diagnosticSink: (diagnostic) => diagnostics.push(diagnostic) },
    evaluateHost: host,
  });
  plainRuntime.onFieldChange('f', '__proto__', 'polluted');
  plainRuntime.onFieldChange('f', 'a.__proto__.b', 'polluted');
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  assert.ok(diagnostics.some((diagnostic) => diagnostic.code === 'FORM_PATH_INVALID'));

  const compiled = compileDocument({
    name: 'proto-composite',
    state: {},
    root: { type: 'acme/wrapper', id: '__proto__', props: { fieldName: 'qty' } },
  }, {
    manifests: [compositeWrapperManifest, bindableFieldManifest],
    documents: { wrapper: compositeWrapperDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const invalid = await rt.submitForm('inner');
  assert.equal(invalid.valid, false);
  assert.deepEqual(Object.keys(invalid.errors), ['acme-wrapper-0.qty']);
  assert.equal(Object.hasOwn(Object.prototype, 'qty'), false);
  rt.onFieldChange('inner', 'acme-wrapper-0.qty', 'ok');
  assert.deepEqual(rt.state.values, { 'acme-wrapper-0': { qty: 'ok' } });
  assert.equal((await rt.submitForm('inner')).valid, true);
});

const slotChartManifest = {
  type: 'acme/chart',
  version: '1.0.0',
  tier: 'composite',
  profiles: ['web'],
  source: './chart.json',
};

test('form: caller slot content inside a composite stays in the caller frame (R9-F2)', async () => {
  const defaultSlotDoc = {
    name: 'chart',
    inputs: {},
    slots: { default: {} },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [{ $slot: 'default' }],
    },
  };
  const compiled = compileDocument({
    name: 'slot-caller-frame',
    state: { qty: '' },
    root: {
      type: 'ui/form',
      id: 'outer',
      props: { titleKey: 'outer.t' },
      children: [
        {
          type: 'acme/chart',
          id: 'card1',
          children: {
            type: 'ui/input-text',
            props: { name: 'qty', value: { $bind: 'values.qty' }, labelKey: 'q', rules: [{ type: 'required' }] },
          },
        },
      ],
    },
  }, {
    manifests: [slotChartManifest],
    documents: { chart: defaultSlotDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const outerInvalid = await rt.submitForm('outer');
  assert.equal(outerInvalid.valid, false);
  assert.deepEqual(Object.keys(outerInvalid.errors), ['qty']);
  assert.deepEqual(Object.keys(rt.state.meta.touched), ['qty']);
  assert.equal(rt.state.values.card1, undefined);
  const innerSubmit = await rt.submitForm('inner');
  assert.equal(innerSubmit.valid, true, 'caller slot content is not owned by the inner composite form');
  rt.onFieldChange('outer', 'qty', 'ok');
  assert.equal(rt.state.values.qty, 'ok');
  assert.equal(rt.state.values.card1, undefined);
  assert.equal((await rt.submitForm('outer')).valid, true);

  const namedSlotDoc = {
    name: 'chart',
    inputs: {},
    slots: { header: {} },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [{ $slot: 'header' }],
    },
  };
  const namedCompiled = compileDocument({
    name: 'named-slot-caller-frame',
    state: { qty: '' },
    root: {
      type: 'acme/chart',
      id: 'card1',
      slots: {
        header: {
          type: 'ui/input-text',
          props: { name: 'qty', value: { $bind: 'values.qty' }, labelKey: 'q', rules: [{ type: 'required' }] },
        },
      },
    },
  }, {
    manifests: [slotChartManifest],
    documents: { chart: namedSlotDoc },
    profile: 'web',
  });
  assert.deepEqual(namedCompiled.diagnostics, []);
  const namedRuntime = new DocumentRuntime(namedCompiled, { host, evaluateHost: host });
  const namedInvalid = await namedRuntime.submitForm(DOCUMENT_FORM_ID);
  assert.equal(namedInvalid.valid, false);
  assert.deepEqual(Object.keys(namedInvalid.errors), ['qty']);
  assert.equal(namedRuntime.state.values.card1, undefined);
});

test('form: missing or non-string composite input does not leak args field paths (R9-F3)', async () => {
  const anyInputDoc = {
    name: 'wrapper',
    inputs: { fieldName: { type: 'any', bindable: true } },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [
        {
          type: 'acme/field',
          props: {
            name: { $bind: 'args.fieldName' },
            value: { $bind: 'values.qty' },
            labelKey: 'q',
            rules: [{ type: 'required' }],
          },
        },
      ],
    },
  };
  for (const props of [{}, { fieldName: 42 }]) {
    const compiled = compileDocument({
      name: 'composite-missing-input',
      state: {},
      root: { type: 'acme/wrapper', id: 'box', props },
    }, {
      manifests: [compositeWrapperManifest, bindableFieldManifest],
      documents: { wrapper: anyInputDoc },
      profile: 'web',
    });
    assert.deepEqual(compiled.diagnostics, []);
    const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
    const result = await rt.submitForm('inner');
    assert.equal(result.valid, true);
    assert.deepEqual(result.errors, {});
    assert.deepEqual(rt.state.meta.errors, {});
    assert.deepEqual(rt.state.meta.touched, {});
  }
});

test('form: composite state defaults are materialized into values and initial values (R9-F4)', async () => {
  const stateDoc = {
    name: 'wrapper',
    inputs: {},
    state: { qty: 'ok' },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [
        {
          type: 'ui/input-text',
          props: {
            name: 'qty',
            value: { $bind: 'values.qty' },
            labelKey: 'q',
            rules: [{ type: 'required' }, { type: 'minLength', value: 3 }],
          },
        },
      ],
    },
  };
  const compiled = compileDocument({
    name: 'composite-state-default',
    state: {},
    root: { type: 'acme/wrapper', id: 'box', props: {} },
  }, {
    manifests: [compositeWrapperManifest],
    documents: { wrapper: stateDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.deepEqual(rt.state.values, { box: { qty: 'ok' } });
  assert.deepEqual(rt.state.initialValues, { box: { qty: 'ok' } });
  assert.deepEqual(rt.forms.getForm('inner').initialValues, { box: { qty: 'ok' } });
  const initial = await rt.submitForm('inner');
  assert.equal(initial.valid, false);
  assert.equal(initial.errors['box.qty'].code, 'VALIDATION_MINLENGTH');
  rt.onFieldChange('inner', 'box.qty', 'ok');
  assert.equal(rt.state.meta.dirty['box.qty'], false, 'default equals the initial baseline');
  rt.onFieldChange('inner', 'box.qty', 'good');
  assert.equal(rt.state.meta.dirty['box.qty'], true);
  assert.equal((await rt.submitForm('inner')).valid, true);
  rt.resetForm('inner');
  assert.deepEqual(rt.state.values, { box: { qty: 'ok' } });
  assert.deepEqual(rt.state.meta.dirty, {});

  const loopDoc = {
    name: 'wrapper',
    inputs: {},
    state: { lines: [{ qty: 'a' }, { qty: 'b' }] },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: {
            type: 'ui/input-text',
            props: { name: 'qty', value: { $bind: 'values.lines[0].qty' }, labelKey: 'q', rules: [{ type: 'required' }] },
          },
        },
      ],
    },
  };
  const loopCompiled = compileDocument({
    name: 'composite-state-loop',
    state: {},
    root: { type: 'acme/wrapper', id: 'box', props: {} },
  }, {
    manifests: [compositeWrapperManifest],
    documents: { wrapper: loopDoc },
    profile: 'web',
  });
  assert.deepEqual(loopCompiled.diagnostics, []);
  const loopRt = new DocumentRuntime(loopCompiled, { host, evaluateHost: host });
  assert.deepEqual(loopRt.state.values, { box: { lines: [{ qty: 'a' }, { qty: 'b' }] } });
  const loopSubmit = await loopRt.submitForm('inner');
  assert.equal(loopSubmit.valid, true);
  loopRt.onFieldChange('inner', 'box.lines[0].qty', 'changed');
  assert.equal((await loopRt.submitForm('inner')).valid, true);
  loopRt.resetForm('inner');
  assert.deepEqual(loopRt.state.values, { box: { lines: [{ qty: 'a' }, { qty: 'b' }] } });
});

test('form: bound composite input name inside a caller $for rebases per item (R9-F5)', async () => {
  const compiled = compileDocument({
    name: 'composite-bound-loop',
    state: { lines: [{ qty: '' }, { qty: '' }] },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          $for: { items: 'values.lines', as: 'line', index: 'i', key: { kind: 'path', path: 'args.i' } },
          children: { type: 'acme/wrapper', id: 'box', props: { fieldName: { $bind: 'values.lines[0].qty' } } },
        },
      ],
    },
  }, {
    manifests: [compositeWrapperManifest, bindableFieldManifest],
    documents: { wrapper: compositeWrapperDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const initial = await rt.submitForm('inner');
  assert.equal(initial.valid, false);
  assert.deepEqual(Object.keys(initial.errors).sort(), ['lines[0].qty', 'lines[1].qty']);
  rt.onFieldChange('inner', 'lines[0].qty', 'first');
  const second = await rt.submitForm('inner');
  assert.equal(second.valid, false);
  assert.deepEqual(Object.keys(second.errors), ['lines[1].qty']);
  rt.onFieldChange('inner', 'lines[1].qty', 'second');
  assert.equal((await rt.submitForm('inner')).valid, true);
  assert.deepEqual(rt.state.values.lines, [{ qty: 'first' }, { qty: 'second' }]);
});

test('form: $for item key encoding is collision-free (R9-F6)', async () => {
  assert.equal(encodeItemKey(''), '_');
  assert.equal(encodeItemKey('_'), '_005f');
  assert.equal(encodeItemKey('a/b'), 'a_002fb');
  assert.equal(encodeItemKey('a-b'), 'a-b');
  assert.equal(encodeItemKey('a_002fb'), 'a_005f002fb');
  assert.equal(compositeInstancePath({ id: '__proto__', key: 'acme/wrapper:0' }, ['a/b']), 'acme-wrapper-0#a_002fb');
  const compiled = compileDocument({
    name: 'composite-key-collision',
    state: { rows: [{ k: 'a/b' }, { k: 'a-b' }, { k: '_' }, { k: 'a_002fb' }] },
    root: {
      $for: { items: 'values.rows', as: 'row', index: 'i', key: { kind: 'path', path: 'args.row.k' } },
      children: { type: 'acme/wrapper', id: 'box', props: { fieldName: 'qty' } },
    },
  }, {
    manifests: [compositeWrapperManifest, bindableFieldManifest],
    documents: { wrapper: compositeWrapperDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  const initial = await rt.submitForm('inner');
  assert.equal(initial.valid, false);
  assert.deepEqual(Object.keys(initial.errors).sort(), [
    'box#_005f.qty',
    'box#a-b.qty',
    'box#a_002fb.qty',
    'box#a_005f002fb.qty',
  ]);
  rt.onFieldChange('inner', 'box#a-b.qty', 'one');
  const afterOne = await rt.submitForm('inner');
  assert.equal(afterOne.valid, false);
  assert.deepEqual(Object.keys(afterOne.errors).sort(), [
    'box#_005f.qty',
    'box#a_002fb.qty',
    'box#a_005f002fb.qty',
  ]);
  assert.deepEqual(rt.state.values['box#a-b'], { qty: 'one' });
});

test('form: bracket-notation forbidden paths are rejected everywhere (R10-F1)', async () => {
  assert.equal(hasForbiddenSegment('box.__proto__.qty'), true);
  assert.equal(hasForbiddenSegment('box[__proto__].qty'), true);
  assert.equal(hasForbiddenSegment('a[constructor].b'), true);
  assert.equal(hasForbiddenSegment('a[prototype][b]'), true);
  assert.equal(hasForbiddenSegment('a[0].b'), false);
  assert.throws(
    () => setPathValue({}, 'box[__proto__].polluted', 'yes'),
    (error) => error.code === 'FORM_PATH_INVALID',
  );
  assert.throws(
    () => setPathValue({}, 'a[constructor].prototype.polluted', 'yes'),
    (error) => error.code === 'FORM_PATH_INVALID',
  );
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  assert.equal(getPathValue({}, 'box[__proto__].polluted'), undefined);

  const diagnostics = [];
  const form = new FormRuntime({
    host,
    diagnosticSink: (diagnostic) => diagnostics.push(diagnostic),
  });
  form.registerForm({ id: 'f', currentValues: { box: {} } });
  form.onFieldChange('f', 'box[__proto__].polluted', 'yes');
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  assert.deepEqual(form.getForm('f').values, { box: {} });
  assert.ok(diagnostics.some((diagnostic) => diagnostic.code === 'FORM_PATH_INVALID'));

  for (const name of ['box[__proto__].polluted', 'box[constructor].x', 'box[prototype][x]']) {
    const compiled = compileDocument({
      name: 'bracket-forbidden-static',
      state: { x: '' },
      root: {
        type: 'ui/form',
        id: 'f',
        props: { titleKey: 'f.t' },
        children: [
          {
            type: 'ui/input-text',
            props: { name, value: { $bind: 'values.x' }, labelKey: 'q', rules: [{ type: 'required' }] },
          },
          {
            type: 'ui/input-text',
            props: { name: 'x', value: { $bind: 'values.x' }, labelKey: 'x', rules: [{ type: 'required' }] },
          },
        ],
      },
    }, { profile: 'web' });
    assert.deepEqual(compiled.diagnostics, []);
    const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
    const result = await rt.submitForm('f');
    assert.equal(result.valid, false);
    assert.deepEqual(Object.keys(result.errors), ['x']);
    assert.deepEqual(Object.keys(rt.state.meta.errors), ['x']);
    assert.deepEqual(Object.keys(rt.state.meta.touched), ['x']);
    rt.onFieldChange('f', name, 'yes');
    assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
    assert.equal(rt.state.values.box, undefined);
    assert.deepEqual(Object.keys(rt.state.meta.errors), ['x']);
  }

  const exprCompiled = compileDocument({
    name: 'bracket-forbidden-expr',
    state: { x: '' },
    root: {
      type: 'ui/form',
      id: 'f',
      props: { titleKey: 'f.t' },
      children: [
        {
          type: 'ui/input-text',
          props: {
            name: { $expr: "'box[__proto__].polluted'" },
            value: { $bind: 'values.x' },
            labelKey: 'q',
            rules: [{ type: 'required' }],
          },
        },
        {
          type: 'ui/input-text',
          props: { name: 'x', value: { $bind: 'values.x' }, labelKey: 'x', rules: [{ type: 'required' }] },
        },
      ],
    },
  }, { profile: 'web' });
  assert.deepEqual(exprCompiled.diagnostics, []);
  const exprRt = new DocumentRuntime(exprCompiled, { host, evaluateHost: host });
  const exprResult = await exprRt.submitForm('f');
  assert.equal(exprResult.valid, false);
  assert.deepEqual(Object.keys(exprResult.errors), ['x']);
  exprRt.onFieldChange('f', 'box[__proto__].polluted', 'yes');
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  assert.deepEqual(exprRt.state.values, { x: '' });
});

test('form: slot args shadow caller and fallback scope in form mounting (R10-F2)', async () => {
  const chartManifest = {
    type: 'acme/chart',
    version: '1.0.0',
    tier: 'composite',
    profiles: ['web'],
    source: './chart.json',
  };
  const defaultSlotDoc = {
    name: 'chart',
    inputs: {},
    slots: { default: { accept: { fieldName: { type: 'string' } } } },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [{ $slot: 'default', args: { fieldName: 'qty' } }],
    },
  };
  const compiled = compileDocument({
    name: 'slot-args-caller',
    state: { qty: '', extra: '' },
    root: {
      type: 'acme/chart',
      id: 'card1',
      children: [
        {
          type: 'ui/input-text',
          props: {
            name: { $expr: 'args.fieldName' },
            value: { $bind: 'values.qty' },
            labelKey: 'q',
            rules: [{ type: 'required' }],
          },
        },
        {
          $if: "args.fieldName == 'qty'",
          then: {
            type: 'ui/input-text',
            props: {
              name: 'extra',
              value: { $bind: 'values.extra' },
              labelKey: 'e',
              rules: [{ type: 'required' }],
            },
          },
        },
      ],
    },
  }, {
    manifests: [chartManifest],
    documents: { chart: defaultSlotDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  const rt = new DocumentRuntime(compiled, { host, evaluateHost: host });
  assert.equal((await rt.submitForm('inner')).valid, true);
  const docResult = await rt.submitForm(DOCUMENT_FORM_ID);
  assert.equal(docResult.valid, false);
  assert.deepEqual(Object.keys(docResult.errors).sort(), ['extra', 'qty']);
  rt.onFieldChange(DOCUMENT_FORM_ID, 'qty', 'a');
  rt.onFieldChange(DOCUMENT_FORM_ID, 'extra', 'b');
  assert.equal((await rt.submitForm(DOCUMENT_FORM_ID)).valid, true);

  const fallbackDoc = {
    name: 'chart',
    inputs: {},
    slots: {
      default: {
        accept: { fieldName: { type: 'string', default: 'fb' } },
        fallback: [
          {
            type: 'ui/input-text',
            props: {
              name: { $expr: 'args.fieldName' },
              value: { $bind: 'values.fb' },
              labelKey: 'f',
              rules: [{ type: 'required' }],
            },
          },
        ],
      },
    },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [{ $slot: 'default', args: {} }],
    },
  };
  const fallbackCompiled = compileDocument({
    name: 'slot-args-fallback',
    state: {},
    root: { type: 'acme/chart', id: 'card1' },
  }, {
    manifests: [chartManifest],
    documents: { chart: fallbackDoc },
    profile: 'web',
  });
  assert.deepEqual(fallbackCompiled.diagnostics, []);
  const fallbackRt = new DocumentRuntime(fallbackCompiled, { host, evaluateHost: host });
  const fallbackInvalid = await fallbackRt.submitForm('inner');
  assert.equal(fallbackInvalid.valid, false);
  assert.deepEqual(Object.keys(fallbackInvalid.errors), ['card1.fb']);
  fallbackRt.onFieldChange('inner', 'card1.fb', 'ok');
  assert.equal((await fallbackRt.submitForm('inner')).valid, true);

  const namedDoc = {
    name: 'chart',
    inputs: {},
    slots: { header: { accept: { fieldName: { type: 'string' } } } },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [{ $slot: 'header', args: { fieldName: 'title' } }],
    },
  };
  const namedCompiled = compileDocument({
    name: 'slot-args-named',
    state: { title: '' },
    root: {
      type: 'acme/chart',
      id: 'card1',
      slots: {
        header: [
          {
            type: 'ui/input-text',
            props: {
              name: { $expr: 'args.fieldName' },
              value: { $bind: 'values.title' },
              labelKey: 't',
              rules: [{ type: 'required' }],
            },
          },
        ],
      },
    },
  }, {
    manifests: [chartManifest],
    documents: { chart: namedDoc },
    profile: 'web',
  });
  assert.deepEqual(namedCompiled.diagnostics, []);
  const namedRt = new DocumentRuntime(namedCompiled, { host, evaluateHost: host });
  const namedResult = await namedRt.submitForm(DOCUMENT_FORM_ID);
  assert.equal(namedResult.valid, false);
  assert.deepEqual(Object.keys(namedResult.errors), ['title']);
});

test('form: failing slot arg expressions are fail-loud instead of using accept defaults (R11-F3)', () => {
  const chartManifest = {
    type: 'acme/chart',
    version: '1.0.0',
    tier: 'composite',
    profiles: ['web'],
    source: './chart.json',
  };
  const chartDoc = {
    name: 'chart',
    inputs: {},
    slots: {
      default: {
        accept: { fieldName: { type: 'string', default: 'fb' } },
      },
    },
    root: {
      type: 'ui/form',
      id: 'inner',
      props: { titleKey: 'inner.t' },
      children: [{ $slot: 'default', args: { fieldName: { $expr: 'values.missing' } } }],
    },
  };
  const compiled = compileDocument({
    name: 'slot-arg-failure',
    state: { x: '' },
    root: {
      type: 'acme/chart',
      id: 'card1',
      children: [
        {
          type: 'ui/input-text',
          props: {
            name: { $expr: 'args.fieldName' },
            value: { $bind: 'values.x' },
            labelKey: 'q',
            rules: [{ type: 'required' }],
          },
        },
      ],
    },
  }, {
    manifests: [chartManifest],
    documents: { chart: chartDoc },
    profile: 'web',
  });
  assert.deepEqual(compiled.diagnostics, []);
  assert.throws(
    () => new DocumentRuntime(compiled, { host, evaluateHost: host }),
    (error) => error.code === 'EXPR_PATH_MISSING',
  );
});
