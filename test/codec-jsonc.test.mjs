import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CodecError,
  decodeJson,
  decodeJsonc,
  encodeJson,
  formatCodecError,
  isCodecError,
  stripJsoncComments,
} from '../packages/codec-jsonc/src/index.ts';

const expectCodecError = (fn, code, extra = {}) => {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof CodecError, `expected CodecError, got ${String(error)}`);
    assert.equal(error.code, code);
    assert.equal(error.name, 'CodecError');
    for (const [key, value] of Object.entries(extra)) {
      if (key === 'pathPattern') {
        assert.match(error.path ?? '', value, `path ${error.path}`);
      } else {
        assert.equal(error[key], value, key);
      }
    }
    return error;
  }
  assert.fail(`expected ${code}`);
};

test('jsonc decodes line and block comments and preserves comments inside strings', () => {
  const text = '// heading\n{ "name": "page" /* inline */, "count": 2 }\n';
  assert.deepEqual(decodeJsonc(text), { name: 'page', count: 2 });
  assert.deepEqual(decodeJsonc('{"url":"http://x/*y*/","q":"a // b"}'), {
    url: 'http://x/*y*/',
    q: 'a // b',
  });
  assert.deepEqual(decodeJsonc('{"a"/*c*/:/*c*/1}'), { a: 1 });
  assert.deepEqual(decodeJsonc('/* leading */[1, // one\n2]'), [1, 2]);
});

test('jsonc rejects trailing commas with exact location', () => {
  const objectError = expectCodecError(
    () => decodeJsonc('{ "name": "page", }\n'),
    'CODEC_JSONC_TRAILING_COMMA',
    { line: 1, column: 17, path: '' },
  );
  assert.match(formatCodecError(objectError), /CODEC_JSONC_TRAILING_COMMA at line 1, column 17/);
  expectCodecError(() => decodeJsonc('{\n  "a": 1,\n}\n'), 'CODEC_JSONC_TRAILING_COMMA', {
    line: 2,
    column: 9,
  });
  expectCodecError(() => decodeJsonc('[1, 2,]'), 'CODEC_JSONC_TRAILING_COMMA', {
    line: 1,
    column: 6,
  });
  expectCodecError(() => decodeJsonc('{"a":[1,]}'), 'CODEC_JSONC_TRAILING_COMMA');
});

test('jsonc rejects duplicate object keys with path', () => {
  expectCodecError(() => decodeJsonc('{"a":1,"a":2}'), 'CODEC_JSON_DUPLICATE_KEY', {
    line: 1,
    column: 8,
    path: 'a',
  });
  expectCodecError(() => decodeJsonc('{"outer":{"x":1,"x":2}}'), 'CODEC_JSON_DUPLICATE_KEY', {
    path: 'outer.x',
  });
  expectCodecError(() => decodeJsonc('{"arr":[{"k":1,"k":2}]}'), 'CODEC_JSON_DUPLICATE_KEY', {
    path: 'arr[0].k',
  });
  assert.equal(decodeJsonc('{"__proto__":1,"a":2}').__proto__, 1);
});

test('jsonc rejects BOM and unterminated comments', () => {
  expectCodecError(() => decodeJsonc('\uFEFF{"a":1}'), 'CODEC_JSONC_BOM', {
    line: 1,
    column: 1,
  });
  expectCodecError(() => decodeJsonc('{\n  /* never closed\n}'), 'CODEC_JSONC_UNTERMINATED_COMMENT', {
    line: 2,
    column: 3,
  });
  expectCodecError(() => decodeJsonc('/*/'), 'CODEC_JSONC_UNTERMINATED_COMMENT');
});

test('jsonc rejects every non-JSONC construct with CODEC_JSON_INVALID', () => {
  const invalids = [
    "{'a':1}",
    '{a:1}',
    '{"a":`x`}',
    '{"a":0x10}',
    '{"a":NaN}',
    '{"a":Infinity}',
    '{"a":+1}',
    '{"a":01}',
    '{"a":1.}',
    '{"a":.5}',
    '{"a":1e999}',
    '{"a":1} extra',
    '{"a":"unterminated}',
    '{"a":"line\nbreak"}',
    '{"a":"\\x41"}',
    '{"a":"\\u12"}',
    '{"a":tru}',
    '{"a":}',
    '{,}',
    '[1,,2]',
    '',
    '   ',
  ];
  for (const input of invalids) {
    expectCodecError(() => decodeJsonc(input), 'CODEC_JSON_INVALID');
  }
});

test('decode errors carry line, column and JSON path when known', () => {
  expectCodecError(
    () => decodeJsonc('{\n  "a": {\n    "b": [1, {\n      "c": nope\n    }]\n  }\n}'),
    'CODEC_JSON_INVALID',
    { line: 4, column: 12, path: 'a.b[1].c' },
  );
  expectCodecError(() => decodeJsonc('{"a":[1,2}'), 'CODEC_JSON_INVALID', {
    path: 'a',
  });
});

test('stripJsoncComments maps every stripped index back to the source', () => {
  const source = '// x\n{"a": /* y */ 1}';
  const stripped = stripJsoncComments(source);
  assert.equal(stripped.text, ' \n{"a":   1}');
  assert.equal(stripped.text.length, stripped.positions.length);
  let previous = -1;
  for (const position of stripped.positions) {
    assert.ok(position >= previous);
    previous = position;
  }
  assert.equal(stripped.positions[stripped.text.indexOf('1')], source.indexOf('1'));
});

test('strict JSON decode rejects comments, trailing commas and BOM', () => {
  expectCodecError(() => decodeJson('{"a":1 // c\n}'), 'CODEC_JSON_INVALID');
  expectCodecError(() => decodeJson('{"a":1,}'), 'CODEC_JSON_INVALID');
  expectCodecError(() => decodeJson('\uFEFF{"a":1}'), 'CODEC_JSON_INVALID');
  expectCodecError(() => decodeJson('{"a":1,"a":2}'), 'CODEC_JSON_DUPLICATE_KEY');
  assert.deepEqual(decodeJson('{"b":2,"a":[true,null,"x"]}'), { b: 2, a: [true, null, 'x'] });
});

test('canonical JSON encode sorts keys by UTF-16 code units, indents 2 spaces and ends with newline', () => {
  const value = {
    zeta: 1,
    alpha: { b: 2, a: [3, { d: 4, c: 5 }] },
    '\uE000': 'private',
    '\u{1F600}': 'astral',
    empty: {},
    list: [],
    unicode: 'héllo/世界',
  };
  const output = encodeJson(value);
  assert.equal(
    output,
    '{\n' +
      '  "alpha": {\n' +
      '    "a": [\n' +
      '      3,\n' +
      '      {\n' +
      '        "c": 5,\n' +
      '        "d": 4\n' +
      '      }\n' +
      '    ],\n' +
      '    "b": 2\n' +
      '  },\n' +
      '  "empty": {},\n' +
      '  "list": [],\n' +
      '  "unicode": "héllo/世界",\n' +
      '  "zeta": 1,\n' +
      '  "\u{1F600}": "astral",\n' +
      '  "\uE000": "private"\n' +
      '}\n',
  );
  assert.ok(output.endsWith('\n'));
  assert.ok(!output.endsWith('\n\n'));
  assert.ok(!output.includes('\r'));
});

test('canonical JSON encode round-trips every JSON value shape and is idempotent', () => {
  const values = [
    null,
    true,
    false,
    0,
    -0,
    1,
    -1.5,
    1e21,
    'text',
    '',
    '"quoted"',
    'line\nbreak\t\u0001',
    [],
    {},
    [1, 'two', null, true, { nested: [{}] }],
    { a: { b: { c: [1, 2, 3] } }, b: null, c: false },
  ];
  for (const value of values) {
    const encoded = encodeJson(value);
    assert.deepEqual(decodeJsonc(encoded), value);
    assert.equal(encodeJson(decodeJsonc(encoded)), encoded);
  }
});

test('canonical JSON encode rejects non-JSON values', () => {
  expectCodecError(() => encodeJson(undefined), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeJson(() => {}), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeJson(1n), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeJson(NaN), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeJson(Infinity), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeJson({ a: Infinity }), 'CODEC_JSON_INVALID', { path: 'a' });
  expectCodecError(() => encodeJson([1, undefined]), 'CODEC_JSON_INVALID', { path: '[1]' });
  expectCodecError(() => encodeJson(new Date()), 'CODEC_JSON_INVALID');
  assert.equal(encodeJson({ a: undefined, b: 1 }), '{\n  "b": 1\n}\n');
});

test('isCodecError recognises codec errors only', () => {
  let caught;
  try {
    decodeJsonc('{');
  } catch (error) {
    caught = error;
  }
  assert.equal(isCodecError(caught), true);
  assert.equal(isCodecError(new Error('plain')), false);
});

test('isCodecError recognises structurally identical errors from other codec packages', async () => {
  const { decodeYaml } = await import('../packages/codec-yaml/src/index.ts');
  const { decodeUiXml } = await import('../packages/codec-xml/src/index.ts');
  let yamlError;
  try {
    decodeYaml('a: [');
  } catch (error) {
    yamlError = error;
  }
  let xmlError;
  try {
    decodeUiXml('<ui-document>');
  } catch (error) {
    xmlError = error;
  }
  assert.equal(isCodecError(yamlError), true);
  assert.equal(isCodecError(xmlError), true);
  assert.equal(isCodecError({ name: 'CodecError', code: 'CODEC_JSON_INVALID' }), false);
});

test('canonical JSON encode preserves negative zero', () => {
  assert.equal(encodeJson(-0), '-0\n');
  assert.equal(Object.is(decodeJsonc('-0'), -0), true);
  const encoded = encodeJson({ a: -0, list: [-0] });
  assert.equal(Object.is(decodeJsonc(encoded).a, -0), true);
  assert.equal(Object.is(decodeJsonc(encoded).list[0], -0), true);
  assert.equal(encoded, '{\n  "a": -0,\n  "list": [\n    -0\n  ]\n}\n');
});

test('jsonc decode keeps an own __proto__ key without mutating prototypes', () => {
  const decoded = decodeJsonc('{"__proto__": {"polluted": true}, "a": 1}');
  assert.equal(Object.hasOwn(decoded, '__proto__'), true);
  assert.deepEqual(decoded.__proto__, { polluted: true });
  assert.equal(Object.getPrototypeOf(decoded), Object.prototype);
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(decoded), ['__proto__', 'a']);
});
