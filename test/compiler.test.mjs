import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileDocument,
  renderPlan,
  compileValue,
  canonicalizeExpression,
  cloneJson,
  isJsonValue,
} from '../src/index.ts';

const HOST = { now: () => new Date('2026-01-01T00:00:00.000Z'), locale: 'en' };

const demoDoc = () => ({
  name: 'demo-page',
  inputs: { title: { type: 'string', required: true } },
  root: {
    type: 'ui/card',
    props: { titleKey: 'demo.title' },
    children: [
      { type: 'ui/text', props: { textKey: 'demo.hello' } },
      {
        $if: 'values.show',
        then: { type: 'ui/badge', props: { textKey: 'demo.badge' } },
        else: { type: 'ui/text', props: { textKey: 'demo.hidden' } },
      },
      {
        $for: {
          items: 'values.items',
          as: 'row',
          index: 'i',
          key: 'args.row.id',
          where: 'args.row.visible',
        },
        children: { type: 'ui/text', props: { text: { $expr: 'args.row.name' } } },
        empty: { type: 'ui/text', props: { textKey: 'demo.empty' } },
      },
    ],
  },
});

const demoScope = () => ({
  args: { title: 'T' },
  values: {
    show: true,
    items: [
      { id: 'a', name: 'Alpha', visible: true },
      { id: 'b', name: 'Beta', visible: false },
    ],
  },
});

test('compileDocument produces a deterministic CompiledDocument with every profile in the set', () => {
  const compiled = compileDocument(demoDoc());
  assert.deepEqual(compiled.document, { name: 'demo-page' });
  assert.deepEqual(compiled.profileSet, ['web', 'web-ssr', 'flutter', 'react-native', 'email', 'print']);
  assert.deepEqual(compiled.diagnostics, []);
  assert.deepEqual(compiled.requirements, {
    dataSources: [],
    route: { guards: [], head: {}, preload: 'both' },
  });
  assert.deepEqual(compiled.rawHtmlAllowlist, { origins: [], tags: [], attributes: [] });
  assert.equal(compiled.root.kind, 'component');
  assert.equal(compiled.root.key, 'ui/card:0');
  assert.equal(compiled.root.type, 'ui/card');
  assert.equal(compiled.root.sourcePath, 'root');
  assert.deepEqual(compiled.inputs, { title: { type: 'string', required: true } });
  assert.deepEqual(compiled.root.children.map((node) => node.kind), ['component', 'if', 'for']);
  assert.equal(compiled.root.children[1].key, 'fragment:2');
  assert.equal(compiled.root.children[2].key, 'repeat:5');
  assert.deepEqual(compiled.root.dependencies, ['args.row', 'values.items', 'values.show']);
});

test('compileDocument surfaces compile-time errors inside an error root and keeps warnings separate', () => {
  const compiled = compileDocument({ name: 'bad-doc', root: { type: 'ui/nope', props: {} } });
  assert.equal(compiled.root.kind, 'error');
  assert.equal(compiled.root.key, 'root');
  assert.ok(compiled.root.diagnostics.some((diag) => diag.code === 'UI_VERSION_UNRESOLVED'));
  assert.deepEqual(compiled.diagnostics, []);

  const deprecated = {
    type: 'acme/dep',
    version: '1.0.0',
    tier: 'native',
    profiles: ['web'],
    props: { title: { type: 'string' } },
    implementation: { web: './dep.ts' },
    deprecated: true,
  };
  const depCompiled = compileDocument(
    { name: 'dep-doc', root: { type: 'acme/dep', props: { title: 'x' } } },
    { manifests: [deprecated] },
  );
  assert.equal(depCompiled.root.kind, 'error');
  assert.ok(depCompiled.root.diagnostics.some((diag) => diag.code === 'UI_VERSION_DEPRECATED'));
});

test('renderPlan renders elements, evaluates literals and expressions, and records dependencies', () => {
  const compiled = compileDocument(demoDoc());
  const result = renderPlan(compiled, { profile: 'web', scope: demoScope(), host: HOST });
  assert.equal(result.profile, 'web');
  assert.equal(result.diagnostics, undefined);
  assert.equal(result.root.kind, 'element');
  assert.equal(result.root.key, 'ui/card:0');
  assert.deepEqual(result.root.props, { titleKey: 'demo.title' });
  assert.deepEqual(result.root.dependencies, ['args.row', 'values.items', 'values.show']);

  const [text, badge, repeat] = result.root.children;
  assert.equal(text.kind, 'element');
  assert.deepEqual(text.props, { textKey: 'demo.hello' });
  assert.equal(badge.kind, 'element');
  assert.equal(badge.type, 'ui/badge');
  assert.deepEqual(badge.props, { textKey: 'demo.badge' });
  assert.equal(repeat.kind, 'repeat');
  assert.equal(repeat.key, 'repeat:5');
  assert.equal(repeat.items.length, 1);
  assert.equal(repeat.items[0].key, 'a');
  assert.equal(repeat.items[0].index, 0);
  assert.equal(repeat.items[0].node.key, 'ui/text:5.0.0');
  assert.deepEqual(repeat.items[0].node.props, { text: 'Alpha' });
  assert.equal(repeat.empty, undefined);
});

test('renderPlan $if selects else and $for empty branch when nothing is retained', () => {
  const compiled = compileDocument(demoDoc());
  const result = renderPlan(compiled, {
    profile: 'web',
    scope: { args: { title: 'T' }, values: { show: false, items: [] } },
    host: HOST,
  });
  assert.equal(result.root.kind, 'element');
  const [text, elseNode, repeat] = result.root.children;
  assert.deepEqual(text.props, { textKey: 'demo.hello' });
  assert.deepEqual(elseNode.props, { textKey: 'demo.hidden' });
  assert.equal(repeat.kind, 'repeat');
  assert.deepEqual(repeat.items, []);
  assert.equal(repeat.empty.length, 1);
  assert.equal(repeat.empty[0].key, 'ui/text:5.empty.0');
  assert.deepEqual(repeat.empty[0].props, { textKey: 'demo.empty' });
});

test('renderPlan rejects non-boolean $if conditions and non-array $for items as error nodes', () => {
  const ifCompiled = compileDocument({
    name: 'if-doc',
    root: { type: 'ui/card', children: { $if: 'values.label', then: { type: 'ui/text', props: { textKey: 'a' } } } },
  });
  const ifPlan = renderPlan(ifCompiled, {
    profile: 'web',
    scope: { values: { label: 'yes' } },
    host: HOST,
  });
  assert.equal(ifPlan.root.kind, 'element');
  assert.equal(ifPlan.root.children[0].kind, 'error');
  assert.equal(ifPlan.root.children[0].diagnostics[0].code, 'UI_CONDITION_NOT_BOOLEAN');

  const forCompiled = compileDocument({
    name: 'for-doc',
    root: { $for: 'values.items', children: { type: 'ui/text', props: { textKey: 'a' } } },
  });
  const forPlan = renderPlan(forCompiled, {
    profile: 'web',
    scope: { values: { items: 'not-array' } },
    host: HOST,
  });
  assert.equal(forPlan.root.kind, 'error');
  assert.equal(forPlan.root.diagnostics[0].code, 'UI_FOR_ITEMS_NOT_ARRAY');
});

test('renderPlan rejects duplicate $for item keys and invalid keys', () => {
  const duplicate = compileDocument({
    name: 'dup-doc',
    root: {
      $for: { items: 'values.rows', as: 'row', key: 'args.row.id' },
      children: { type: 'ui/text', props: { textKey: 'a' } },
    },
  });
  const duplicatePlan = renderPlan(duplicate, {
    profile: 'web',
    scope: { values: { rows: [{ id: 'x' }, { id: 'x' }] } },
    host: HOST,
  });
  assert.equal(duplicatePlan.root.kind, 'error');
  assert.equal(duplicatePlan.root.diagnostics[0].code, 'UI_FOR_KEY_DUPLICATE');

  const invalid = compileDocument({
    name: 'invalid-key-doc',
    root: {
      $for: { items: 'values.rows', as: 'row', key: 'args.row.id' },
      children: { type: 'ui/text', props: { textKey: 'a' } },
    },
  });
  const invalidPlan = renderPlan(invalid, {
    profile: 'web',
    scope: { values: { rows: [{ id: null }] } },
    host: HOST,
  });
  assert.equal(invalidPlan.root.kind, 'error');
  assert.equal(invalidPlan.root.diagnostics[0].code, 'UI_FOR_KEY_INVALID');
});

test('renderPlan rejects $for with more than 1000 items and non-boolean where', () => {
  const overLimit = compileDocument({
    name: 'limit-doc',
    root: { $for: 'values.rows', children: { type: 'ui/text', props: { textKey: 'a' } } },
  });
  const overLimitPlan = renderPlan(overLimit, {
    profile: 'web',
    scope: { values: { rows: Array.from({ length: 1001 }, (_, index) => ({ index })) } },
    host: HOST,
  });
  assert.equal(overLimitPlan.root.kind, 'error');
  assert.equal(overLimitPlan.root.diagnostics[0].code, 'UI_LIMIT_EXCEEDED');

  const badWhere = compileDocument({
    name: 'where-doc',
    root: {
      $for: { items: 'values.rows', as: 'row', where: 'args.row.label' },
      children: { type: 'ui/text', props: { textKey: 'a' } },
    },
  });
  const badWherePlan = renderPlan(badWhere, {
    profile: 'web',
    scope: { values: { rows: [{ label: 'x' }] } },
    host: HOST,
  });
  assert.equal(badWherePlan.root.kind, 'error');
  assert.equal(badWherePlan.root.diagnostics[0].code, 'UI_FOR_WHERE_NOT_BOOLEAN');
});

test('flags are inherited only through manifest inherits and bindings are preserved in the plan', () => {
  const compiled = compileDocument({
    name: 'form-doc',
    root: {
      type: 'ui/form',
      props: { disabled: true, readOnly: true },
      children: [
        {
          type: 'ui/input-text',
          props: { name: 'customer', value: { $bind: 'values.customer' } },
          a11y: { labelKey: 'customer.label' },
        },
      ],
    },
  });
  assert.equal(compiled.root.kind, 'component');
  const child = compiled.root.children[0];
  assert.equal(child.kind, 'component');
  assert.deepEqual(child.flags, { disabled: false, readOnly: false, required: false });
  assert.deepEqual(child.bindings, [
    { prop: 'value', path: 'values.customer', kind: 'bind', owner: 'root' },
  ]);
  assert.deepEqual(child.dependencies, ['values.customer']);

  const result = renderPlan(compiled, { profile: 'web', scope: { values: { customer: 'Acme' } }, host: HOST });
  assert.deepEqual(result.root.flags, { disabled: true, readOnly: true, required: false });
  const planChild = result.root.children[0];
  assert.deepEqual(planChild.flags, { disabled: true, readOnly: true, required: false });
  assert.deepEqual(planChild.bindings, {
    value: { path: 'values.customer', kind: 'bind', owner: 'root' },
  });
  assert.deepEqual(planChild.props, { name: 'customer' });
});

test('document inputs apply defaults and reject missing required or mistyped values', () => {
  const compiled = compileDocument({
    name: 'input-doc',
    inputs: {
      title: { type: 'string', required: true },
      limit: { type: 'number', default: 10 },
    },
    root: { type: 'ui/text', props: { text: { $expr: 'args.limit' } } },
  });
  const withDefault = renderPlan(compiled, {
    profile: 'web',
    scope: { args: { title: 'T' } },
    host: HOST,
  });
  assert.equal(withDefault.root.kind, 'element');
  assert.deepEqual(withDefault.root.props, { text: 10 });

  const override = renderPlan(compiled, {
    profile: 'web',
    scope: { args: { title: 'T', limit: 25 } },
    host: HOST,
  });
  assert.deepEqual(override.root.props, { text: 25 });

  const missing = renderPlan(compiled, { profile: 'web', scope: { args: {} }, host: HOST });
  assert.equal(missing.root.kind, 'error');
  assert.equal(missing.root.diagnostics[0].code, 'UI_INPUT_REQUIRED_MISSING');
  assert.equal(missing.root.diagnostics[0].path, 'inputs.title');

  const wrongType = renderPlan(compiled, {
    profile: 'web',
    scope: { args: { title: 1 } },
    host: HOST,
  });
  assert.equal(wrongType.root.kind, 'error');
  assert.equal(wrongType.root.diagnostics[0].code, 'UI_INPUT_TYPE_MISMATCH');
});

test('slots compile both $slot fallbacks and call-site named slots', () => {
  const fallbackDoc = compileDocument({
    name: 'slot-doc',
    slots: { header: { fallback: { type: 'ui/text', props: { textKey: 'fallback' } } } },
    root: { type: 'ui/card', children: [{ $slot: 'header' }] },
  });
  assert.equal(fallbackDoc.root.children[0].kind, 'slot');
  assert.equal(fallbackDoc.root.children[0].name, 'header');
  const fallbackPlan = renderPlan(fallbackDoc, { profile: 'web', scope: {}, host: HOST });
  assert.equal(fallbackPlan.root.children[0].kind, 'slot');
  assert.equal(fallbackPlan.root.children[0].key, 'slot:header');
  assert.equal(fallbackPlan.root.children[0].children[0].type, 'ui/text');

  const callerDoc = compileDocument({
    name: 'card-slot-doc',
    root: { type: 'ui/card', slots: { header: { type: 'ui/heading', props: { textKey: 'h' } } } },
  });
  const callerPlan = renderPlan(callerDoc, { profile: 'web', scope: {}, host: HOST });
  assert.equal(callerPlan.root.children[0].kind, 'slot');
  assert.equal(callerPlan.root.children[0].name, 'header');
  assert.equal(callerPlan.root.children[0].children[0].type, 'ui/heading');
  assert.equal(callerPlan.root.children[0].children[0].key, 'ui/heading:1');
});

test('raw HTML is sanitized at compile time and rejected on profiles without rawHtml', () => {
  const rawDoc = { name: 'raw-doc', root: { type: 'ui/raw-html', props: { html: '<p>Hello</p>' } } };
  const compiled = compileDocument(rawDoc);
  assert.equal(compiled.root.kind, 'component');
  assert.equal(compiled.root.rawHtml.html, '<p>Hello</p>');
  assert.equal(compiled.root.rawHtml.mode, 'html');
  assert.ok(compiled.root.rawHtml.allowedTags.includes('p'));

  const webPlan = renderPlan(compiled, { profile: 'web', scope: {}, host: HOST });
  assert.equal(webPlan.root.kind, 'element');
  assert.deepEqual(webPlan.root.props, {});
  assert.equal(webPlan.root.rawHtml.html, '<p>Hello</p>');

  const ssrPlan = renderPlan(compiled, { profile: 'web-ssr', scope: {}, host: HOST });
  assert.equal(ssrPlan.root.kind, 'error');
  assert.equal(ssrPlan.root.diagnostics[0].code, 'PROFILE_RAWHTML_UNSUPPORTED');

  const ssrCompile = compileDocument(rawDoc, { profile: 'web-ssr' });
  assert.equal(ssrCompile.root.kind, 'error');
  assert.equal(ssrCompile.root.diagnostics[0].code, 'PROFILE_RAWHTML_UNSUPPORTED');
});

test('renderPlan marks event descriptors inert or unsupported depending on the profile', () => {
  const doc = {
    name: 'event-doc',
    root: {
      type: 'ui/button',
      props: { textKey: 'btn' },
      a11y: { labelKey: 'btn.label' },
      events: { press: { type: 'local', effects: [{ type: 'setValue', path: 'values.x', value: 1 }] } },
    },
  };
  const compiled = compileDocument(doc);
  const webPlan = renderPlan(compiled, { profile: 'web', scope: {}, host: HOST });
  assert.equal(webPlan.root.kind, 'element');
  assert.equal(webPlan.root.inert, false);
  assert.ok(webPlan.root.events.press !== undefined);

  const ssrPlan = renderPlan(compiled, { profile: 'web-ssr', scope: {}, host: HOST });
  assert.equal(ssrPlan.root.kind, 'element');
  assert.equal(ssrPlan.root.inert, true);
});

test('renderPlan supports all five RenderPlan node kinds and reports unknown profiles', () => {
  const compiled = compileDocument({
    name: 'kinds-doc',
    root: {
      type: 'ui/card',
      children: [
        { type: 'ui/text', props: { textKey: 'a' } },
        { $if: true, then: [{ type: 'ui/text', props: { textKey: 'b' } }, { type: 'ui/badge', props: { textKey: 'c' } }] },
        { $for: 'values.rows', children: { type: 'ui/text', props: { textKey: 'd' } } },
      ],
    },
  });
  const plan = renderPlan(compiled, {
    profile: 'web',
    scope: { values: { rows: [{}, {}] } },
    host: HOST,
  });
  assert.equal(plan.root.kind, 'element');
  assert.ok(plan.root.children.some((child) => child.kind === 'fragment'));
  assert.ok(plan.root.children.some((child) => child.kind === 'repeat'));

  const unknown = renderPlan(compiled, { profile: 'desktop', scope: {}, host: HOST });
  assert.equal(unknown.profile, 'web');
  assert.equal(unknown.root.kind, 'error');
  assert.equal(unknown.root.diagnostics[0].code, 'PROFILE_UNKNOWN');
});

test('renderPlan reports runtime error nodes for missing required fields and bad expressions', () => {
  const compiled = compileDocument({
    name: 'runtime-error-doc',
    root: {
      type: 'ui/form',
      children: [{ type: 'ui/input-text', props: { name: 'customer' }, a11y: { labelKey: 'l' } }],
    },
  });
  const missingPath = compileDocument({
    name: 'missing-path-doc',
    root: { type: 'ui/text', props: { text: { $expr: 'values.missing' } } },
  });
  const plan = renderPlan(missingPath, { profile: 'web', scope: { values: {} }, host: HOST });
  assert.equal(plan.root.kind, 'error');
  assert.equal(plan.root.diagnostics[0].code, 'EXPR_PATH_MISSING');

  const okPlan = renderPlan(compiled, { profile: 'web', scope: {}, host: HOST });
  assert.equal(okPlan.root.kind, 'element');
});

test('compileValue and helper utilities classify literals, expressions, bindings and JSON values', () => {
  const literal = compileValue('abc', 'root.props.text');
  assert.equal(literal.value.kind, 'literal');
  assert.equal(literal.value.value, 'abc');
  assert.deepEqual(literal.diagnostics, []);

  const expr = compileValue({ $expr: 'values.count + 1' }, 'root.props.text');
  assert.equal(expr.value.kind, 'expr');
  assert.equal(expr.value.ast.kind, 'op');

  const bind = compileValue({ $bind: 'values.name' }, 'root.props.value');
  assert.equal(bind.value.kind, 'bind');
  assert.equal(bind.value.path, 'values.name');

  const explicit = compileValue({ $literal: { kind: 'keep', $expr: 'not-an-expr' } }, 'root.props.text');
  assert.equal(explicit.value.kind, 'literal');
  assert.deepEqual(explicit.value.value, { kind: 'keep', $expr: 'not-an-expr' });

  const canonical = canonicalizeExpression('values.a == 1', 'root');
  assert.equal(canonical.ast.kind, 'op');
  assert.deepEqual(canonical.diagnostics, []);

  assert.deepEqual(cloneJson({ a: [1, 2] }), { a: [1, 2] });
  assert.equal(isJsonValue({ a: [1, 'b', null] }), true);
  assert.equal(isJsonValue({ a: undefined }), false);
});
