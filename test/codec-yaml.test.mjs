import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CodecError,
  decodeYaml,
  encodeYaml,
  formatCodecError,
  isCodecError,
  needsYamlQuotes,
} from '../packages/codec-yaml/src/index.ts';

const expectCodecError = (fn, code, extra = {}) => {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof CodecError, `expected CodecError, got ${String(error)}`);
    assert.equal(error.code, code);
    assert.equal(error.name, 'CodecError');
    for (const [key, value] of Object.entries(extra)) {
      if (key === 'messagePattern') {
        assert.match(error.message, value);
      } else {
        assert.equal(error[key], value, key);
      }
    }
    return error;
  }
  assert.fail(`expected ${code}`);
};

test('yaml decodes YAML 1.2 core scalars and preserves string-like values', () => {
  const doc = decodeYaml(
    [
      'nullA: null',
      'nullB: ~',
      'nullC:',
      't: true',
      'f: false',
      'i: 42',
      'neg: -7',
      'oct: 0o17',
      'hex: 0x10',
      'flt: 1.5',
      'exp: 1e3',
      'yes1: yes',
      'no1: no',
      'on1: on',
      'off1: off',
      'y1: y',
      'n1: n',
      'date: 2026-12-25',
      'ts: 2026-12-25T10:00:00Z',
      'inf: .inf',
      'ninf: -.Inf',
      'nan: .NaN',
      'sexa: 1:20',
      'under: 1_000',
      'bin: 0b101',
      'str: plain text',
      'quoted: "123"',
      'single: \'yes\'',
    ].join('\n'),
  );
  assert.deepEqual(doc, {
    nullA: null,
    nullB: null,
    nullC: null,
    t: true,
    f: false,
    i: 42,
    neg: -7,
    oct: 15,
    hex: 16,
    flt: 1.5,
    exp: 1000,
    yes1: 'yes',
    no1: 'no',
    on1: 'on',
    off1: 'off',
    y1: 'y',
    n1: 'n',
    date: '2026-12-25',
    ts: '2026-12-25T10:00:00Z',
    inf: '.inf',
    ninf: '-.Inf',
    nan: '.NaN',
    sexa: '1:20',
    under: '1_000',
    bin: '0b101',
    str: 'plain text',
    quoted: '123',
    single: 'yes',
  });
});

test('yaml decodes block/flow collections, comments and block scalars', () => {
  const doc = decodeYaml(
    [
      '# heading',
      'flow: { a: 1, b: [true, null, "x"] }',
      'items:',
      '  - one   # trailing comment',
      '  - { nested: [1, 2] }',
      'literal: |',
      '  line1',
      '  line2',
      'folded: >',
      '  line1',
      '  line2',
    ].join('\n'),
  );
  assert.deepEqual(doc, {
    flow: { a: 1, b: [true, null, 'x'] },
    items: ['one', { nested: [1, 2] }],
    literal: 'line1\nline2\n',
    folded: 'line1 line2\n',
  });
  assert.deepEqual(decodeYaml(''), null);
  assert.deepEqual(decodeYaml('# only comment\n'), null);
  assert.deepEqual(decodeYaml('---\na: 1\n'), { a: 1 });
  assert.deepEqual(decodeYaml('a: 1\n...\n'), { a: 1 });
});

test('yaml anchors and aliases resolve to independent deep copies', () => {
  const doc = decodeYaml(
    [
      'base: &base',
      '  list: [1, 2]',
      '  nested: { a: 1 }',
      'copy: *base',
      'scalar: &s "hello"',
      'scalarCopy: *s',
    ].join('\n'),
  );
  assert.deepEqual(doc, {
    base: { list: [1, 2], nested: { a: 1 } },
    copy: { list: [1, 2], nested: { a: 1 } },
    scalar: 'hello',
    scalarCopy: 'hello',
  });
  assert.notEqual(doc.base, doc.copy);
  assert.notEqual(doc.base.list, doc.copy.list);
  assert.notEqual(doc.base.nested, doc.copy.nested);
});

test('yaml rejects cyclic aliases with CODEC_YAML_CYCLE', () => {
  expectCodecError(() => decodeYaml('a: &x [*x]\n'), 'CODEC_YAML_CYCLE', { line: 1 });
  expectCodecError(() => decodeYaml('a: &x { b: *x }\n'), 'CODEC_YAML_CYCLE');
  expectCodecError(
    () => decodeYaml('a: &x\n  b: &y\n    c: *x\n  d: *y\n'),
    'CODEC_YAML_CYCLE',
  );
});

test('yaml !expr and !logic tags decode to canonical wrapper objects', () => {
  assert.deepEqual(decodeYaml('text: !expr values.title\n'), {
    text: { $expr: 'values.title' },
  });
  assert.deepEqual(decodeYaml('text: !logic "a > 1"\n'), { text: { $expr: 'a > 1' } });
  assert.deepEqual(decodeYaml("text: !expr 'single quoted'\n"), {
    text: { $expr: 'single quoted' },
  });
  assert.deepEqual(decodeYaml('text: !expr |\n  a +\n  b\n'), {
    text: { $expr: 'a +\nb\n' },
  });
  assert.deepEqual(decodeYaml('text: !logic >\n  a\n  b\n'), {
    text: { $expr: 'a b\n' },
  });
  assert.deepEqual(decodeYaml('text: !expr yes\n'), { text: { $expr: 'yes' } });
  assert.deepEqual(decodeYaml('text: { $expr: "values.qty * 2" }\n'), {
    text: { $expr: 'values.qty * 2' },
  });
});

test('yaml !expr/!logic tags reject non-string targets with CODEC_YAML_TAG_TYPE', () => {
  for (const input of [
    'text: !expr 123\n',
    'text: !expr 1.5\n',
    'text: !expr true\n',
    'text: !expr false\n',
    'text: !expr null\n',
    'text: !expr ~\n',
    'text: !expr\n',
    'text: !expr [1, 2]\n',
    'text: !logic { a: 1 }\n',
    '!expr key: value\n',
    'a: &x 1\nb: !expr *x\n',
  ]) {
    expectCodecError(() => decodeYaml(input), 'CODEC_YAML_TAG_TYPE');
  }
  assert.deepEqual(decodeYaml('text: !expr "123"\n'), { text: { $expr: '123' } });
});

test('yaml rejects unsupported tags and tag directives', () => {
  for (const input of [
    'text: !unknown value\n',
    'text: !include secrets.yaml\n',
    'text: !!python/object foo\n',
    '%TAG !e! tag:example.com,2000:\n---\na: 1\n',
    'a: !foo { b: 1 }\n',
  ]) {
    expectCodecError(() => decodeYaml(input), 'CODEC_YAML_UNSUPPORTED_TAG');
  }
});

test('yaml standard tags resolve explicitly and reject invalid values', () => {
  assert.deepEqual(
    decodeYaml('a: !!str 123\nb: !!int 0x10\nc: !!float 1.5\nd: !!bool false\ne: !!null null\n'),
    { a: '123', b: 16, c: 1.5, d: false, e: null },
  );
  assert.deepEqual(decodeYaml('a: !!map { b: 1 }\nc: !!seq [1]\n'), {
    a: { b: 1 },
    c: [1],
  });
  expectCodecError(() => decodeYaml('a: !!int nope\n'), 'CODEC_YAML_INVALID');
  expectCodecError(() => decodeYaml('a: !!bool yes\n'), 'CODEC_YAML_INVALID');
  expectCodecError(() => decodeYaml('a: !!float nope\n'), 'CODEC_YAML_INVALID');
  expectCodecError(() => decodeYaml('a: !!float .inf\n'), 'CODEC_YAML_INVALID');
  expectCodecError(() => decodeYaml('a: !!null nope\n'), 'CODEC_YAML_INVALID');
  expectCodecError(() => decodeYaml('a: !!seq { b: 1 }\n'), 'CODEC_YAML_INVALID');
  expectCodecError(() => decodeYaml('a: !!timestamp 2026-12-25\n'), 'CODEC_YAML_UNSUPPORTED_TAG');
});

test('yaml rejects duplicate keys with path and location', () => {
  expectCodecError(() => decodeYaml('a: 1\na: 2\n'), 'CODEC_YAML_DUPLICATE_KEY', {
    line: 2,
    column: 1,
    path: 'a',
  });
  expectCodecError(() => decodeYaml('outer:\n  inner: 1\n  inner: 2\n'), 'CODEC_YAML_DUPLICATE_KEY', {
    line: 3,
    column: 3,
    path: 'outer.inner',
  });
  expectCodecError(() => decodeYaml('list:\n  - x: 1\n    x: 2\n'), 'CODEC_YAML_DUPLICATE_KEY', {
    path: 'list[0].x',
  });
});

test('yaml rejects merge keys and non-string mapping keys', () => {
  expectCodecError(() => decodeYaml('<<: { a: 1 }\n'), 'CODEC_YAML_MERGE_KEY_UNSUPPORTED', {
    line: 1,
    column: 1,
  });
  expectCodecError(
    () => decodeYaml('base: &b { x: 1 }\nchild:\n  <<: *b\n'),
    'CODEC_YAML_MERGE_KEY_UNSUPPORTED',
  );
  expectCodecError(() => decodeYaml('1: a\n'), 'CODEC_YAML_NON_STRING_KEY');
  expectCodecError(() => decodeYaml('true: a\n'), 'CODEC_YAML_NON_STRING_KEY');
  expectCodecError(() => decodeYaml('null: a\n'), 'CODEC_YAML_NON_STRING_KEY');
  expectCodecError(() => decodeYaml(': a\n'), 'CODEC_YAML_NON_STRING_KEY');
  expectCodecError(() => decodeYaml('? [a, b]\n: c\n'), 'CODEC_YAML_NON_STRING_KEY');
  expectCodecError(() => decodeYaml('a: &k key\n? *k\n: 1\n'), 'CODEC_YAML_NON_STRING_KEY');
  assert.deepEqual(decodeYaml('"1": a\n'), { '1': 'a' });
  assert.deepEqual(decodeYaml('"<<": a\n'), { '<<': 'a' });
});

test('yaml rejects multi-document streams', () => {
  expectCodecError(() => decodeYaml('---\na: 1\n---\nb: 2\n'), 'CODEC_YAML_MULTI_DOCUMENT', {
    line: 4,
  });
  expectCodecError(() => decodeYaml('a: 1\n---\n'), 'CODEC_YAML_MULTI_DOCUMENT');
});

test('yaml decode errors are fail-loud with line and column', () => {
  const error = expectCodecError(
    () => decodeYaml('a: 1\n\tb: 2\n'),
    'CODEC_YAML_INVALID',
  );
  assert.equal(error.line, 2);
  assert.equal(typeof error.column, 'number');
  assert.match(formatCodecError(error), /^CODEC_YAML_INVALID at line 2, column \d+:/);
  expectCodecError(() => decodeYaml('a: [1, 2\n'), 'CODEC_YAML_INVALID');
  expectCodecError(() => decodeYaml('a: *missing\n'), 'CODEC_YAML_INVALID');
  expectCodecError(() => decodeYaml('%YAML 1.1\n---\na: 1\n'), 'CODEC_YAML_INVALID');
});

test('yaml encoder emits canonical deterministic YAML with safe quoting', () => {
  const value = {
    zeta: 1,
    alpha: { b: 2, a: [3, { d: 4, c: 5 }] },
    empty: {},
    list: [],
    strings: [
      'yes',
      'no',
      'on',
      'off',
      'y',
      'n',
      'true',
      'false',
      'null',
      '~',
      '123',
      '1.5',
      '2026-12-25',
      '!tag',
      '- item',
      'a: b',
      '#comment',
      'plain text',
      '',
      ' leading',
    ],
    booleans: [true, false],
    nil: null,
    unicode: 'héllo/世界',
  };
  const output = encodeYaml(value);
  assert.equal(
    output,
    [
      'alpha:',
      '  a:',
      '    - 3',
      '    - c: 5',
      '      d: 4',
      '  b: 2',
      'booleans:',
      '  - true',
      '  - false',
      'empty: {}',
      'list: []',
      'nil: null',
      'strings:',
      '  - "yes"',
      '  - "no"',
      '  - "on"',
      '  - "off"',
      '  - "y"',
      '  - "n"',
      '  - "true"',
      '  - "false"',
      '  - "null"',
      '  - "~"',
      '  - "123"',
      '  - "1.5"',
      '  - "2026-12-25"',
      '  - "!tag"',
      '  - "- item"',
      '  - "a: b"',
      '  - "#comment"',
      '  - plain text',
      '  - ""',
      '  - " leading"',
      'unicode: héllo/世界',
      'zeta: 1',
      '',
    ].join('\n'),
  );
});

test('yaml wrapper maps encode as canonical maps, never as tags', () => {
  const value = {
    text: { $expr: 'values.title' },
    nested: [{ $expr: 'a + b' }, { $bind: 'values.customer' }],
  };
  const output = encodeYaml(value);
  assert.equal(
    output,
    [
      'nested:',
      '  - $expr: a + b',
      '  - $bind: values.customer',
      'text:',
      '  $expr: values.title',
      '',
    ].join('\n'),
  );
  assert.ok(!output.includes('!expr'));
  assert.deepEqual(decodeYaml(output), value);
});

test('yaml encode is idempotent and round-trips JSON values', () => {
  const values = [
    null,
    true,
    false,
    0,
    -1.5,
    1e21,
    'text',
    'yes',
    '123',
    '2026-12-25',
    [],
    {},
    [1, 'two', null, true, { nested: [{}] }],
    { a: { b: { c: [1, 2, 3] } }, b: null, c: false },
  ];
  for (const value of values) {
    const encoded = encodeYaml(value);
    assert.deepEqual(decodeYaml(encoded), value);
    assert.equal(encodeYaml(decodeYaml(encoded)), encoded);
    assert.ok(encoded.endsWith('\n'));
    assert.ok(!encoded.endsWith('\n\n'));
  }
});

test('yaml encode rejects non-JSON values and quotes ambiguous strings', () => {
  expectCodecError(() => encodeYaml(undefined), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeYaml(NaN), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeYaml({ a: Infinity }), 'CODEC_JSON_INVALID', { path: 'a' });
  expectCodecError(() => encodeYaml([() => {}]), 'CODEC_JSON_INVALID');
  assert.equal(encodeYaml({ a: true, b: false }), 'a: true\nb: false\n');
  for (const ambiguous of [
    'yes',
    'no',
    'on',
    'off',
    'y',
    'n',
    'true',
    'false',
    'null',
    '~',
    '123',
    '1.5',
    '2026-12-25',
    '!expr',
    '- x',
    'a: b',
    '#x',
    ' lead',
    'trail ',
    '',
    'line\nbreak',
  ]) {
    assert.equal(needsYamlQuotes(ambiguous), true, JSON.stringify(ambiguous));
  }
  for (const safe of ['plain', 'values.title', '$expr', 'a/b', 'héllo']) {
    assert.equal(needsYamlQuotes(safe), false, safe);
  }
});

test('isCodecError recognises yaml codec errors only', () => {
  let caught;
  try {
    decodeYaml('a: [');
  } catch (error) {
    caught = error;
  }
  assert.equal(isCodecError(caught), true);
  assert.equal(isCodecError(new Error('plain')), false);
});

test('yaml encoder quotes << mapping keys so encoded output decodes back', () => {
  const flat = { '<<': 1 };
  const nested = { a: { '<<': 1 } };
  assert.equal(needsYamlQuotes('<<'), true);
  assert.equal(encodeYaml(flat), '"<<": 1\n');
  assert.equal(encodeYaml(nested), 'a:\n  "<<": 1\n');
  assert.deepEqual(decodeYaml(encodeYaml(flat)), flat);
  assert.deepEqual(decodeYaml(encodeYaml(nested)), nested);
});

test('yaml decoder keeps overflowing numeric literals as strings instead of non-finite numbers', () => {
  const decoded = decodeYaml('pos: 1e999\nneg: -1e999\nfinite: 1e308\n');
  assert.equal(decoded.pos, '1e999');
  assert.equal(decoded.neg, '-1e999');
  assert.equal(decoded.finite, 1e308);
  for (const value of Object.values(decoded)) {
    if (typeof value === 'number') assert.equal(Number.isFinite(value), true);
  }
});

test('yaml encoder escapes DEL and C1 control characters inside quoted scalars', () => {
  for (const value of ['\u007f', '\u0080', '\u0085', '\u009f', 'a\u007fb\u0085c']) {
    const encoded = encodeYaml({ a: value });
    assert.equal(/[\u007f-\u009f]/.test(encoded), false, JSON.stringify(encoded));
    assert.deepEqual(decodeYaml(encoded), { a: value });
  }
  assert.ok(encodeYaml({ a: '\u007f' }).includes('\\u007f'));
  assert.ok(encodeYaml({ a: '\u0085' }).includes('\\u0085'));
});

test('yaml encoder preserves negative zero', () => {
  const encoded = encodeYaml({ a: -0, list: [-0] });
  assert.equal(encoded, 'a: -0\nlist:\n  - -0\n');
  const decoded = decodeYaml(encoded);
  assert.equal(Object.is(decoded.a, -0), true);
  assert.equal(Object.is(decoded.list[0], -0), true);
});
