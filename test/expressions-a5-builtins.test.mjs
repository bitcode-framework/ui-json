import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateExpression,
  parseExpressionText,
} from '../src/expressions/index.ts';
import { assertExprError, call, lit, pathNode } from './helpers/expr.mjs';

const evalCall = (fn, ...args) => evaluateExpression(call(fn, ...args));

function evalArgs(fn, values, host = {}, scopeExtra = {}) {
  const data = {};
  const args = values.map((value, index) => {
    const key = `a${index}`;
    data[key] = value;
    return pathNode(`data.${key}`);
  });
  return evaluateExpression(call(fn, ...args), { data, ...scopeExtra }, host);
}

const evalText = (text, scope = {}, host = {}) =>
  evaluateExpression(parseExpressionText(text), scope, host);

test('types.isNull and types.toNumber follow A5 contracts', () => {
  assert.equal(evalCall('types.isNull', lit(null)), true);
  for (const value of [false, true, 0, 1, '', 'x', [], {}, -0]) {
    assert.equal(evalArgs('types.isNull', [value]), false);
  }

  assert.equal(evalCall('types.toNumber', lit(42)), 42);
  assert.equal(evalCall('types.toNumber', lit(-1.5)), -1.5);
  assert.equal(evalCall('types.toNumber', lit(0)), 0);

  for (const [raw, expected] of [
    ['42', 42],
    ['  42  ', 42],
    ['\t-3.5\n', -3.5],
    ['+2', 2],
    ['.5', 0.5],
    ['1.', 1],
    ['1e3', 1000],
    ['1.5e-2', 0.015],
    ['-0.25', -0.25],
    ['0007', 7],
  ]) {
    assert.equal(evalCall('types.toNumber', lit(raw)), expected, `toNumber(${JSON.stringify(raw)})`);
  }

  for (const raw of [
    '',
    '   ',
    'abc',
    '1,000',
    '0x10',
    '0b10',
    '0o10',
    'Infinity',
    '-Infinity',
    'NaN',
    '1e',
    '1e+',
    'e1',
    '.',
    '+',
    '-',
    '1 2',
    '--1',
    '1.2.3',
    '1_000',
  ]) {
    assert.equal(evalCall('types.toNumber', lit(raw)), null, `toNumber(${JSON.stringify(raw)})`);
  }

  for (const value of [true, false, null, [], {}]) {
    assert.equal(evalArgs('types.toNumber', [value]), null);
  }
  for (const nonFinite of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(evalArgs('types.toNumber', [nonFinite]), null);
  }

  assertExprError(() => evalCall('types.isNull'), 'EXPR_CALL_ARG_TYPE', { nodePath: 'call' });
  assertExprError(() => evalCall('types.isNull', lit(1), lit(2)), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('types.toNumber'), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalCall('types.toNumber', lit(1), lit(2)), 'EXPR_CALL_ARG_TYPE');
});

test('array.append, array.removeAt and array.concat are pure copy operations', () => {
  const source = Object.freeze([1, 2]);
  const appended = evalArgs('array.append', [source, 3]);
  assert.deepEqual(appended, [1, 2, 3]);
  assert.notEqual(appended, source);
  assert.deepEqual(source, [1, 2]);
  assert.deepEqual(evalArgs('array.append', [[], null]), [null]);

  const removed = evalArgs('array.removeAt', [[1, 2], 1]);
  assert.deepEqual(removed, [1]);
  const negative = evalArgs('array.removeAt', [source, -1]);
  assert.deepEqual(negative, [1, 2]);
  assert.notEqual(negative, source);
  const outOfRange = evalArgs('array.removeAt', [source, 5]);
  assert.deepEqual(outOfRange, [1, 2]);
  assert.notEqual(outOfRange, source);
  assert.deepEqual(evalArgs('array.removeAt', [[1, 2, 3], 0]), [2, 3]);
  assert.deepEqual(evalArgs('array.removeAt', [[1, 2, 3], 2]), [1, 2]);
  assert.deepEqual(evalArgs('array.removeAt', [[], 0]), []);

  const left = Object.freeze([1, 2]);
  const right = Object.freeze([3]);
  const concatenated = evalArgs('array.concat', [left, right]);
  assert.deepEqual(concatenated, [1, 2, 3]);
  assert.notEqual(concatenated, left);
  assert.notEqual(concatenated, right);
  assert.deepEqual(left, [1, 2]);
  assert.deepEqual(right, [3]);
  assert.deepEqual(evalArgs('array.concat', [[], []]), []);

  for (const [fn, values] of [
    ['array.append', [1]],
    ['array.append', [[], 1, 2]],
    ['array.append', ['x', 1]],
    ['array.removeAt', [[]]],
    ['array.removeAt', [[], 0, 1]],
    ['array.removeAt', ['x', 0]],
    ['array.removeAt', [[1], 1.5]],
    ['array.removeAt', [[1], '0']],
    ['array.removeAt', [[1], Number.NaN]],
    ['array.removeAt', [[1], Number.POSITIVE_INFINITY]],
    ['array.concat', [[]]],
    ['array.concat', [[], [], []]],
    ['array.concat', ['x', []]],
    ['array.concat', [[], 'x']],
  ]) {
    assertExprError(() => evalArgs(fn, values), 'EXPR_CALL_ARG_TYPE', { nodePath: 'call' });
  }
});

const catalog = {
  en: {
    'common.ok': 'OK',
    'greet': 'Hello {name}',
    'count': '{n, plural, =0{none} =-1{minus one} one{# item} other{# items}}',
    'pick': '{kind, select, a{Alpha} b{Beta} other{Other}}',
    'escaped': "It''s '{literal}' and '#' and '}'",
    'braces': "'{' '}' '#' ''",
    'nested': '{n, plural, other{{kind, select, x{X: #} other{O: #}}}}',
    'plain': 'No placeholders',
    'values': '{a}|{b}|{c}|{d}',
  },
  'pt-BR': { 'common.ok': 'Tudo bem' },
  pt: { 'common.ok': 'Olá', 'base': 'Base PT' },
  id: { 'common.ok': 'Baik' },
  de: { 'count': '{n, plural, one{# Eintrag} other{# Einträge}}' },
  fr: { 'count': '{n, plural, one{# élément} other{# éléments}}' },
  ru: { 'count': '{n, plural, one{# one} few{# few} many{# many} other{# other}}' },
  ar: {
    'count': '{n, plural, zero{# zero} one{# one} two{# two} few{# few} many{# many} other{# other}}',
  },
  ja: { 'count': '{n, plural, other{# 個}}' },
};

const makeHost = (overrides = {}, diagnostics = []) => ({
  locale: 'en',
  i18nCatalog: catalog,
  diagnosticSink: (diagnostic) => diagnostics.push(diagnostic),
  ...overrides,
});

test('i18n.t resolves locales, fallback chain and meta.locale with missing-key diagnostics', () => {
  const diagnostics = [];
  const host = makeHost({}, diagnostics);

  assert.equal(evalArgs('i18n.t', ['common.ok'], host), 'OK');
  assert.equal(evalArgs('i18n.t', ['common.ok', {}, 'pt-BR'], host), 'Tudo bem');
  assert.equal(evalArgs('i18n.t', ['common.ok', {}, 'pt-br'], host), 'Tudo bem');
  assert.equal(evalArgs('i18n.t', ['common.ok', {}, 'pt-PT'], host), 'Olá');
  assert.equal(evalArgs('i18n.t', ['common.ok', {}, 'pt_BR'], host), 'Tudo bem');
  assert.equal(evalArgs('i18n.t', ['base', {}, 'pt-PT'], host), 'Base PT');
  assert.equal(evalArgs('i18n.t', ['common.ok', {}, 'de'], host), 'OK');
  assert.equal(evalText('i18n.t("common.ok")', { meta: { locale: 'id' } }, host), 'Baik');
  assert.equal(
    evalText('i18n.t("common.ok", data.none, "en")', { meta: { locale: 'id' }, data: { none: undefined } }, host),
    'OK',
  );
  assert.equal(evalText('i18n.t("common.ok")', {}, { locale: 'id', i18nCatalog: catalog }), 'Baik');
  assert.equal(evalText('i18n.t("plain")', {}, host), 'No placeholders');
  assert.deepEqual(diagnostics, []);

  const missing = evalArgs('i18n.t', ['missing.key'], host);
  assert.equal(missing, 'missing.key');
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, 'UI_I18N_KEY_MISSING');
  assert.equal(diagnostics[0].severity, 'warning');
  assert.equal(diagnostics[0].source, 'expression');
  assert.equal(diagnostics[0].path, 'missing.key');
  assert.match(diagnostics[0].message, /missing\.key/);
  assert.match(diagnostics[0].message, /'en'/);

  evalArgs('i18n.t', ['missing.key', {}, 'pt-BR'], host);
  assert.equal(diagnostics.length, 2);
  assert.match(diagnostics[1].message, /pt-BR/);
  evalArgs('i18n.t', ['missing.key', {}, 'pt-BR'], host);
  assert.equal(diagnostics.length, 3);
  assert.equal(diagnostics[2].code, 'UI_I18N_KEY_MISSING');
  assert.match(diagnostics[2].message, /pt-BR/);

  assert.equal(
    evaluateExpression(call('i18n.t', lit('missing.key')), {}, { i18nCatalog: {} }),
    'missing.key',
  );
  assert.equal(
    evaluateExpression(call('i18n.t', lit('common.ok')), {}, { locale: 'en' }),
    'common.ok',
  );
  assert.equal(evalArgs('i18n.t', ['common.ok', {}, '   '], { i18nCatalog: catalog }), 'OK');
});

test('i18n.t validates key grammar, arguments, params and locale types', () => {
  const host = makeHost();

  for (const key of ['a', 'a.b', 'a.b_2.cD']) {
    assert.equal(typeof evalArgs('i18n.t', [key], host), 'string');
  }
  for (const key of ['', 'Bad', 'a..b', '.a', 'a.', 'a-b', '1a', 'a.B', 'a b', 'a.b!']) {
    assertExprError(() => evalArgs('i18n.t', [key], host), 'EXPR_I18N_MESSAGE_INVALID', {
      nodePath: 'call',
    });
  }
  assertExprError(() => evalArgs('i18n.t', [5], host), 'EXPR_I18N_ARG_TYPE');
  assertExprError(() => evalArgs('i18n.t', [], host), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalArgs('i18n.t', ['a', {}, 'en', 'x'], host), 'EXPR_CALL_ARG_TYPE');
  assertExprError(() => evalArgs('i18n.t', ['plain', null], host), 'EXPR_I18N_ARG_TYPE');
  assertExprError(() => evalArgs('i18n.t', ['plain', 'str'], host), 'EXPR_I18N_ARG_TYPE');
  assertExprError(() => evalArgs('i18n.t', ['plain', []], host), 'EXPR_I18N_ARG_TYPE');
  assertExprError(() => evalArgs('i18n.t', ['plain', 1], host), 'EXPR_I18N_ARG_TYPE');
  assertExprError(() => evalArgs('i18n.t', ['plain', {}, 5], host), 'EXPR_I18N_ARG_TYPE');
});

test('i18n.t renders ICU subset interpolation, plural, select, quoting and nesting', () => {
  const host = makeHost();

  assert.equal(evalArgs('i18n.t', ['greet', { name: 'Ana' }], host), 'Hello Ana');
  assert.equal(
    evalArgs('i18n.t', ['values', { a: null, b: true, c: false, d: 1.5 }], host),
    '|true|false|1.5',
  );
  assert.equal(
    evalArgs('i18n.t', ['values', { a: 'x', b: 0, c: -0, d: 1e3 }], host),
    'x|0|0|1000',
  );

  const count = (n, locale = 'en') => evalArgs('i18n.t', ['count', { n }, locale], host);
  assert.equal(count(0), 'none');
  assert.equal(count(1), '1 item');
  assert.equal(count(3), '3 items');
  assert.equal(count(1.5), '1.5 items');
  assert.equal(count(-1), 'minus one');
  assert.equal(count(1, 'de'), '1 Eintrag');
  assert.equal(count(2, 'de'), '2 Einträge');
  assert.equal(count(0, 'fr'), '0 élément');
  assert.equal(count(1, 'fr'), '1 élément');
  assert.equal(count(2, 'fr'), '2 éléments');
  assert.equal(count(1, 'ru'), '1 one');
  assert.equal(count(2, 'ru'), '2 few');
  assert.equal(count(5, 'ru'), '5 many');
  assert.equal(count(11, 'ru'), '11 many');
  assert.equal(count(21, 'ru'), '21 one');
  assert.equal(count(22, 'ru'), '22 few');
  assert.equal(count(1.5, 'ru'), '1.5 other');
  assert.equal(count(0, 'ar'), '0 zero');
  assert.equal(count(1, 'ar'), '1 one');
  assert.equal(count(2, 'ar'), '2 two');
  assert.equal(count(3, 'ar'), '3 few');
  assert.equal(count(11, 'ar'), '11 many');
  assert.equal(count(100, 'ar'), '100 other');
  assert.equal(count(1, 'ja'), '1 個');
  assert.equal(count(7, 'ja'), '7 個');

  const pick = (kind) => evalArgs('i18n.t', ['pick', { kind }], host);
  assert.equal(pick('a'), 'Alpha');
  assert.equal(pick('b'), 'Beta');
  assert.equal(pick('z'), 'Other');

  assert.equal(evalArgs('i18n.t', ['escaped'], host), "It's {literal} and # and }");
  assert.equal(evalArgs('i18n.t', ['braces'], host), "{ } # '");
  assert.equal(evalArgs('i18n.t', ['nested', { n: 4, kind: 'x' }], host), 'X: 4');
  assert.equal(evalArgs('i18n.t', ['nested', { n: 4, kind: 'z' }], host), 'O: 4');

  const nestedSelect = (levels) => {
    let message = '{v}';
    for (let i = levels; i >= 1; i -= 1) {
      message = `{s${i}, select, x{${message}} other{no}}`;
    }
    return message;
  };
  const nestedParams = (levels) => {
    const out = { v: 'V' };
    for (let i = 1; i <= levels; i += 1) out[`s${i}`] = 'x';
    return out;
  };
  assert.equal(
    evalArgs('i18n.t', ['deep', nestedParams(3)], makeHost({
      i18nCatalog: { en: { deep: nestedSelect(3) } },
    })),
    'V',
  );
  assertExprError(
    () =>
      evalArgs('i18n.t', ['deep', nestedParams(4)], makeHost({
        i18nCatalog: { en: { deep: nestedSelect(4) } },
      })),
    'EXPR_I18N_MESSAGE_INVALID',
  );
});

test('i18n.t validates message syntax and param values', () => {
  const hostWith = (message) => makeHost({ i18nCatalog: { en: { msg: message } } });
  const run = (message, paramsObject) => {
    const values = paramsObject === undefined ? ['msg'] : ['msg', paramsObject];
    return evalArgs('i18n.t', values, hostWith(message));
  };
  const badMessages = [
    'unmatched }',
    'unterminated {',
    '{}',
    '{1name}',
    '{name, number}',
    '{n plural, one{a} other{b}}',
    '{n, plural, one{a}}',
    '{n, plural, one{a} one{b} other{c}}',
    '{n, plural, foo{a} other{b}}',
    '{n, plural, =x{a} other{b}}',
    '{n, plural, =1.5{a} other{b}}',
    '{n, plural one{a} other{b}}',
    '{n, plural, one{a other{b}}',
    '{n, select, a{A}}',
    '{n, select, a{A} a{B} other{C}}',
    '{n, select, a A} other{C}}',
    "unterminated '{",
  ];
  for (const message of badMessages) {
    assertExprError(() => run(message, {}), 'EXPR_I18N_MESSAGE_INVALID');
  }

  assertExprError(() => run('{name}'), 'EXPR_I18N_ARG_MISSING');
  assertExprError(() => run('{name}', {}), 'EXPR_I18N_ARG_MISSING');
  assertExprError(() => run('{name}', { name: undefined }), 'EXPR_I18N_ARG_MISSING');
  assertExprError(() => run('{name}', { name: ['a'] }), 'EXPR_I18N_ARG_TYPE');
  assertExprError(() => run('{name}', { name: { a: 1 } }), 'EXPR_I18N_ARG_TYPE');
  assertExprError(() => run('{n, plural, other{#}}', { n: '1' }), 'EXPR_I18N_ARG_TYPE');
  assertExprError(() => run('{n, plural, other{#}}', { n: Number.NaN }), 'EXPR_I18N_ARG_TYPE');
  assertExprError(
    () => run('{n, plural, other{#}}', { n: Number.POSITIVE_INFINITY }),
    'EXPR_I18N_ARG_TYPE',
  );
  assertExprError(() => run('{k, select, other{x}}', { k: 1 }), 'EXPR_I18N_ARG_TYPE');

  assert.equal(run('plain text'), 'plain text');
  assert.equal(run("it's a plain ' quote"), "it's a plain ' quote");
  assert.equal(run('extra {used}', { used: 'ok', unused: { nested: true } }), 'extra ok');
  assert.equal(run('{n, plural, other{#}}', { n: 0 }), '0');
});

test('i18n.t plural selection uses injected rules and falls back safely', () => {
  const message = '{n, plural, one{ONE} other{OTHER}}';
  const run = (host, n = 5) =>
    evalArgs('i18n.t', ['msg', { n }], {
      locale: 'en',
      i18nCatalog: { en: { msg: message } },
      ...host,
    });

  assert.equal(run({ i18nPluralRules: () => 'one' }), 'ONE');
  assert.equal(run({ i18nPluralRules: (locale, count) => `${locale}:${count}` }), 'OTHER');
  assert.equal(
    run({
      i18nPluralRules: () => {
        throw new Error('rules unavailable');
      },
    }),
    'OTHER',
  );
  assert.equal(
    run({
      i18nPluralRules: () => {
        throw new Error('rules unavailable');
      },
    }, 1),
    'ONE',
  );
  assert.equal(run({ i18nPluralRules: 'not-a-function' }, 1), 'ONE');
});

test('i18n.t is deterministic and does not mutate params or catalog', () => {
  const diagnostics = [];
  const host = makeHost({}, diagnostics);
  const snapshot = JSON.stringify(catalog);
  const params = Object.freeze({ n: 2 });
  const ast = call('i18n.t', lit('count'), pathNode('data.params'));
  const scope = { data: { params } };
  const first = evaluateExpression(ast, scope, host);
  const second = evaluateExpression(ast, scope, host);
  assert.equal(first, '2 items');
  assert.equal(second, first);
  assert.equal(JSON.stringify(catalog), snapshot);
  assert.deepEqual(diagnostics, []);
});

test('object.get resolves own properties, arrays, quoted keys and defaults', () => {
  const record = {
    a: { b: [{ c: { 'display-name': 'X' } }] },
    items: [10, 20],
    matrix: [
      [1, 2],
      [3, 4],
    ],
    'a.b': 'dotted',
    '': 'empty-key',
    'quote"key': 'quoted',
    "apos'key": 'apos',
    nil: null,
    undef: undefined,
  };
  const get = (path, fallback) => {
    const values = fallback === undefined ? [record, path] : [record, path, fallback];
    return evalArgs('object.get', values);
  };

  assert.deepEqual(get('$'), record);
  assert.deepEqual(evalArgs('object.get', [[1, 2], '$']), [1, 2]);
  assert.deepEqual(evalArgs('object.get', [[1, 2], '$', 'FB']), [1, 2]);
  assert.equal(evalArgs('object.get', ['primitive', '$']), null);
  assert.equal(evalArgs('object.get', ['primitive', '$', 'FB']), 'FB');
  assert.equal(evalArgs('object.get', [5, '$', 3]), 3);
  assert.equal(evalArgs('object.get', [null, '$']), null);
  assert.equal(evalArgs('object.get', [null, '$', 'FB']), 'FB');
  assert.equal(evalArgs('object.get', [true, '$', false]), false);
  assert.equal(get('a.b[0].c["display-name"]'), 'X');
  assert.equal(get("$.a.b[0].c['display-name']"), 'X');
  assert.equal(get('items[1]'), 20);
  assert.equal(get('items[01]'), 20);
  assert.equal(get('matrix[1][0]'), 3);
  assert.equal(get('["a.b"]'), 'dotted');
  assert.equal(get("['a.b']"), 'dotted');
  assert.equal(get('[""]'), 'empty-key');
  assert.equal(get('["quote\\"key"]'), 'quoted');
  assert.equal(get("['apos\\'key']"), 'apos');
  assert.equal(get('display-name', 'none'), 'none');
  assert.equal(evalArgs('object.get', [{ 'a-b': 7 }, 'a-b']), 7);
  assert.equal(evalArgs('object.get', [{ 'display-name': 1 }, 'display-name']), 1);
  assert.equal(evalArgs('object.get', [[5, 6], '[1]']), 6);
  assert.equal(evalArgs('object.get', [{ a: 1 }, '["a"]']), 1);

  assert.equal(get('missing'), null);
  assert.equal(get('a.missing'), null);
  assert.equal(get('items[5]'), null);
  assert.equal(get('a.b[0].c.missing', false), false);
  assert.equal(get('nil.x', 9), 9);
  assert.equal(get('undef', 'fallback'), 'fallback');
  assert.equal(get('items.length', 'no'), 'no');
  assert.equal(get('a.b[0].c[0]', 'no'), 'no');
  assert.equal(evalArgs('object.get', [null, 'a']), null);
  assert.equal(evalArgs('object.get', [5, 'a', 3]), 3);
  assert.equal(evalArgs('object.get', ['x', '[0]', 4]), 4);
  assert.equal(evalArgs('object.get', [{ a: [undefined] }, 'a[0]', 'd']), 'd');
  assert.equal(evalArgs('object.get', [{ a: [] }, 'a[0]', 'd']), 'd');
  assert.equal(evalArgs('object.get', [{ a: [1, , 3] }, 'a[1]', 'd']), 'd');
  assert.equal(evalArgs('object.get', [{ a: 1 }, 'a[0]', 'd']), 'd');
  assert.equal(evalArgs('object.get', [{}, 'toString', 'own-only']), 'own-only');
  const inherited = Object.create({ inherited: 1 });
  inherited.own = 2;
  assert.equal(evalArgs('object.get', [inherited, 'inherited', 'no']), 'no');
  assert.equal(evalArgs('object.get', [inherited, 'own', 'no']), 2);
});

test('object.get rejects malformed, wildcard and prototype-pollution paths', () => {
  const record = { a: { b: 1 } };
  const get = (path) => evalArgs('object.get', [record, path]);

  assertExprError(() => get(''), 'EXPR_OBJECT_PATH_INVALID', { nodePath: 'call' });
  for (const path of [
    'a[*]',
    '*',
    'a..b',
    'a[?(@.x)]',
    'a[0:2]',
    'a[0,1]',
    'a[',
    'a[]',
    'a[01x]',
    'a[-1]',
    'a[1.5]',
    'a[1',
    "a['x]",
    "a['x'",
    'a["x"',
    'a["x"extra]',
    '.a',
    'a.',
    'a b',
    'a[0]b',
    'a[9007199254740992]',
    'a.1b',
    'a.__proto__',
    'a.constructor',
    'a.prototype',
    '__proto__',
    'constructor',
    'prototype',
    '$.a.constructor',
    'a["__proto__"]',
    "a['constructor']",
    'a[0].prototype',
    'a["x\\q"]',
    'a["unterminated',
  ]) {
    assertExprError(() => get(path), 'EXPR_OBJECT_PATH_INVALID', { nodePath: 'call' });
  }

  for (const values of [
    [record, 5],
    [record, null],
    [record],
    [],
    [record, 'a', 1, 2],
  ]) {
    assertExprError(() => evalArgs('object.get', values), 'EXPR_CALL_ARG_TYPE', {
      nodePath: 'call',
    });
  }

  const pathAt = (text) =>
    evaluateExpression(parseExpressionText(text), {
      data: { rec: record },
      permissions: { allowedDataKeys: [] },
    });
  assertExprError(() => pathAt('object.get(data.rec, "a")'), 'EXPR_PATH_UNAUTHORIZED');
});

test('object.get is pure, non-mutating and deterministic', () => {
  const value = Object.freeze({
    a: Object.freeze([1, Object.freeze({ b: 'x' })]),
  });
  const first = evalArgs('object.get', [value, 'a[1].b']);
  const second = evalArgs('object.get', [value, 'a[1].b']);
  assert.equal(first, 'x');
  assert.equal(second, 'x');
  assert.equal(value.a[1].b, 'x');
  assert.equal(evalArgs('object.get', [value, 'a[0]']), 1);
});
