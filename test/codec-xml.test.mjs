import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CodecError,
  UI_XML_ROOTS,
  decodeUiXml,
  encodeUiXml,
  escapeXmlAttribute,
  escapeXmlText,
  formatCodecError,
  isCodecError,
  isValidXmlName,
} from '../packages/codec-xml/src/index.ts';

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

test('xml decodes the uniform typed grammar with all value elements', () => {
  const input = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ui-document>',
    '  <field name="title"><string> Hello &amp; &lt;world&gt; </string></field>',
    '  <field name="count"><number>42</number></field>',
    '  <field name="ratio"><number>-1.5e3</number></field>',
    '  <field name="ok"><boolean>true</boolean></field>',
    '  <field name="nope"><boolean>false</boolean></field>',
    '  <field name="empty"><null/></field>',
    '  <field name="items"><array>',
    '    <string>a</string>',
    '    <number>2</number>',
    '    <object><field name="k"><string>v</string></field></object>',
    '  </array></field>',
    '  <field name="nested"><object>',
    '    <field name="a"><expr>values.title</expr></field>',
    '    <field name="b"><bind>values.x</bind></field>',
    '    <field name="c"><token>color.primary</token></field>',
    '    <field name="d"><literal><array/></literal></field>',
    '  </object></field>',
    '</ui-document>',
  ].join('\n');
  assert.deepEqual(decodeUiXml(input), {
    title: ' Hello & <world> ',
    count: 42,
    ratio: -1500,
    ok: true,
    nope: false,
    empty: null,
    items: ['a', 2, { k: 'v' }],
    nested: {
      a: { $expr: 'values.title' },
      b: { $bind: 'values.x' },
      c: { $token: 'color.primary' },
      d: { $literal: [] },
    },
  });
});

test('xml typed root names and empty document', () => {
  for (const root of UI_XML_ROOTS) {
    assert.deepEqual(decodeUiXml(`<${root}><field name="a"><string>x</string></field></${root}>`), {
      a: 'x',
    });
    assert.deepEqual(decodeUiXml(`<${root}/>`), {});
  }
  expectCodecError(() => decodeUiXml('<foo><field name="a"><string>x</string></field></foo>'), 'CODEC_XML_UNKNOWN_ROOT', {
    line: 1,
    column: 1,
  });
});

test('xml typed encoder emits canonical declaration, no inter-element whitespace and spec escaping', () => {
  const value = {
    'q"uote&': 'text <&> \r end',
    wrapper: { $expr: 'values.x + 1' },
    bind: { $bind: 'values.customer' },
    tok: { $token: 'color.primary' },
    lit: { $literal: { $expr: 'not-sugar-at-runtime', n: 1 } },
    literalNull: { $literal: null },
    plainWrapper: { $expr: { op: 'literal', value: 'x' }, extra: 1 },
    arr: [1, true, false, null, 'héllo/世界/😀', [], {}],
    nested: { a: 'b', emptyObj: {}, emptyArr: [] },
  };
  const encoded = encodeUiXml(value);
  const expected =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<ui-document>' +
    '<field name="q&quot;uote&amp;"><string>text &lt;&amp;&gt; &#13; end</string></field>' +
    '<field name="wrapper"><expr>values.x + 1</expr></field>' +
    '<field name="bind"><bind>values.customer</bind></field>' +
    '<field name="tok"><token>color.primary</token></field>' +
    '<field name="lit"><literal><object><field name="$expr"><string>not-sugar-at-runtime</string></field><field name="n"><number>1</number></field></object></literal></field>' +
    '<field name="literalNull"><literal><null/></literal></field>' +
    '<field name="plainWrapper"><object><field name="$expr"><object><field name="op"><string>literal</string></field><field name="value"><string>x</string></field></object></field><field name="extra"><number>1</number></field></object></field>' +
    '<field name="arr"><array><number>1</number><boolean>true</boolean><boolean>false</boolean><null/><string>héllo/世界/😀</string><array/><object/></array></field>' +
    '<field name="nested"><object><field name="a"><string>b</string></field><field name="emptyObj"><object/></field><field name="emptyArr"><array/></field></object></field>' +
    '</ui-document>\n';
  assert.equal(encoded, expected);
  assert.deepEqual(decodeUiXml(encoded), value);
  assert.equal(encodeUiXml(decodeUiXml(encoded)), encoded);
});

test('xml typed encoder supports all root elements and round-trips values', () => {
  const value = { a: [1, 'x', null, { $expr: 'v' }], b: true };
  for (const root of UI_XML_ROOTS) {
    const encoded = encodeUiXml(value, { root });
    assert.ok(encoded.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'));
    assert.ok(encoded.startsWith(`<?xml version="1.0" encoding="UTF-8"?>\n<${root}>`));
    assert.deepEqual(decodeUiXml(encoded), value);
    assert.equal(encodeUiXml(decodeUiXml(encoded), { root }), encoded);
  }
  assert.equal(encodeUiXml({}, { root: 'ui-logic' }), '<?xml version="1.0" encoding="UTF-8"?>\n<ui-logic/>\n');
  expectCodecError(() => encodeUiXml({ a: 1 }, { root: 'rule' }), 'CODEC_XML_UNKNOWN_ROOT');
});

test('xml decode accepts the frozen conformance compact shorthand and encode reproduces it', () => {
  const input =
    '<ui-document name="hello"><root type="ui/text"><props><textKey>hello.greeting</textKey></props></root></ui-document>\n';
  const expected = {
    name: 'hello',
    root: { type: 'ui/text', props: { textKey: 'hello.greeting' } },
  };
  assert.deepEqual(decodeUiXml(input), expected);
  const encoded = encodeUiXml(expected, { form: 'compact' });
  assert.equal(
    encoded,
    '<ui-document name="hello"><root type="ui/text"><props><textKey>hello.greeting</textKey></props></root></ui-document>',
  );
  assert.deepEqual(decodeUiXml(encoded), expected);
  assert.equal(encodeUiXml(decodeUiXml(encoded), { form: 'compact' }), encoded);
});

test('xml compact form can be selected explicitly and rejects ambiguous or non-string leaves on encode', () => {
  assert.deepEqual(
    decodeUiXml('<ui-document><root><textKey>hello</textKey></root></ui-document>', { form: 'compact' }),
    { root: { textKey: 'hello' } },
  );
  assert.deepEqual(
    decodeUiXml('<ui-document><name>hello</name></ui-document>', { form: 'compact' }),
    { name: 'hello' },
  );
  assert.deepEqual(decodeUiXml('<ui-document/>', { form: 'compact' }), {});
  assert.deepEqual(decodeUiXml('<ui-document/>'), {});
  expectCodecError(
    () => decodeUiXml('<ui-document><name>hello</name></ui-document>'),
    'CODEC_XML_UNKNOWN_ELEMENT',
  );
  expectCodecError(
    () => encodeUiXml({ a: 1 }, { form: 'compact' }),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => encodeUiXml({ a: { b: null } }, { form: 'compact' }),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => encodeUiXml({ a: [1] }, { form: 'compact' }),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => encodeUiXml({ a: {} }, { form: 'compact' }),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => encodeUiXml({ 'a b': 'x' }, { form: 'compact' }),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => encodeUiXml({ xmlns: 'x' }, { form: 'compact' }),
    'CODEC_XML_INVALID',
  );
  assert.deepEqual(
    decodeUiXml('<ui-document name="a"><root><textKey>v</textKey></root></ui-document>'),
    { name: 'a', root: { textKey: 'v' } },
  );
  expectCodecError(
    () => decodeUiXml('<ui-document name="a"><name>b</name></ui-document>'),
    'CODEC_XML_DUPLICATE_FIELD',
  );
  assert.deepEqual(
    decodeUiXml('<ui-document name="a"><root>x</root></ui-document>'),
    { name: 'a', root: 'x' },
  );
  expectCodecError(
    () => decodeUiXml('<ui-document name="a">x<root>y</root></ui-document>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => decodeUiXml('<ui-document name="a"><root attr="1">x</root></ui-document>'),
    'CODEC_XML_INVALID',
  );
});

test('xml entities: predefined, numeric and unknown named entities', () => {
  const decoded = decodeUiXml(
    '<ui-document><field name="t"><string>&amp;&lt;&gt;&quot;&apos;&#65;&#x41;&#x1F600;</string></field></ui-document>',
  );
  assert.deepEqual(decoded, { t: '&<>"\'AA😀' });
  expectCodecError(
    () => decodeUiXml('<ui-document><field name="t"><string>&xxe;</string></field></ui-document>'),
    'CODEC_XML_XXE',
  );
  expectCodecError(
    () => decodeUiXml('<ui-document name="&custom;"/>'),
    'CODEC_XML_XXE',
  );
  expectCodecError(
    () => decodeUiXml('<ui-document><field name="t"><string>&amp</string></field></ui-document>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => decodeUiXml('<ui-document><field name="t"><string>&#x110000;</string></field></ui-document>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => decodeUiXml('<ui-document><field name="t"><string>&#0;</string></field></ui-document>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => decodeUiXml('<ui-document><field name="t"><string>&;</string></field></ui-document>'),
    'CODEC_XML_INVALID',
  );
});

test('xml rejects DTD, entity declarations and external entities with CODEC_XML_XXE', () => {
  const xxe =
    '<!DOCTYPE ui-document [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><ui-document name="bad"><root type="ui/text"/></ui-document>\n';
  expectCodecError(() => decodeUiXml(xxe), 'CODEC_XML_XXE', { line: 1, column: 1 });
  expectCodecError(() => decodeUiXml('<!DOCTYPE ui-document><ui-document/>'), 'CODEC_XML_XXE');
  expectCodecError(() => decodeUiXml('<!ENTITY x "y"><ui-document/>'), 'CODEC_XML_XXE');
  expectCodecError(() => decodeUiXml('<ui-document><!DOCTYPE x></ui-document>'), 'CODEC_XML_XXE');
  expectCodecError(
    () => decodeUiXml('<ui-document><field name="x"><string>&entity;</string></field></ui-document>'),
    'CODEC_XML_XXE',
  );
});

test('xml rejects CDATA, namespaces, processing instructions and inner comments', () => {
  expectCodecError(
    () => decodeUiXml('<ui-document><field name="x"><string><![CDATA[hi]]></string></field></ui-document>'),
    'CODEC_XML_CDATA_UNSUPPORTED',
  );
  expectCodecError(() => decodeUiXml('<![CDATA[x]]><ui-document/>'), 'CODEC_XML_CDATA_UNSUPPORTED');
  expectCodecError(() => decodeUiXml('<ui-document xmlns="urn:x"/>'), 'CODEC_XML_INVALID');
  expectCodecError(() => decodeUiXml('<ui-document xmlns:x="urn:x"/>'), 'CODEC_XML_INVALID');
  expectCodecError(
    () => decodeUiXml('<ui-document><field name="x"><string xmlns="urn:x">a</string></field></ui-document>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => decodeUiXml('<ui-document><ns:root>x</ns:root></ui-document>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => decodeUiXml('<ui-document><field name="x" xml:lang="en"><string>a</string></field></ui-document>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(() => decodeUiXml('<?pi data?><ui-document/>'), 'CODEC_XML_INVALID');
  expectCodecError(
    () => decodeUiXml('<ui-document><!-- inner --><field name="a"><string>x</string></field></ui-document>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(() => decodeUiXml('<ui-document><?php echo 1; ?></ui-document>'), 'CODEC_XML_INVALID');
});

test('xml allows comments before and after the root only', () => {
  assert.deepEqual(
    decodeUiXml('<!-- a --><ui-document><field name="x"><string>v</string></field></ui-document><!-- b -->'),
    { x: 'v' },
  );
  expectCodecError(() => decodeUiXml('<!-- unterminated'), 'CODEC_XML_INVALID');
  expectCodecError(() => decodeUiXml('<!-- bad -- comment --><ui-document/>'), 'CODEC_XML_INVALID');
  expectCodecError(
    () => decodeUiXml('<!-- a --><!-- b --><ui-document/><!-- c --><ui-document/>'),
    'CODEC_XML_MULTIPLE_ROOTS',
  );
});

test('xml reports multiple roots and trailing content distinctly', () => {
  expectCodecError(() => decodeUiXml('<ui-document/><ui-document/>'), 'CODEC_XML_MULTIPLE_ROOTS');
  expectCodecError(() => decodeUiXml('<ui-document/> <ui-logic/>'), 'CODEC_XML_MULTIPLE_ROOTS');
  expectCodecError(() => decodeUiXml('<ui-document/> trailing'), 'CODEC_XML_TRAILING_CONTENT');
  expectCodecError(() => decodeUiXml('leading<ui-document/>'), 'CODEC_XML_TRAILING_CONTENT');
  expectCodecError(() => decodeUiXml('<ui-document/> </ui-document>'), 'CODEC_XML_INVALID');
  expectCodecError(() => decodeUiXml(''), 'CODEC_XML_INVALID');
  expectCodecError(() => decodeUiXml('   \n  '), 'CODEC_XML_INVALID');
});

test('xml declaration rules', () => {
  assert.deepEqual(decodeUiXml('<?xml version="1.0"?><ui-document/>'), {});
  assert.deepEqual(
    decodeUiXml("<?xml version='1.0' encoding='utf-8' standalone='no'?><ui-document/>"),
    {},
  );
  assert.deepEqual(decodeUiXml('\uFEFF<ui-document/>'), {});
  expectCodecError(() => decodeUiXml('<?xml version="1.1"?><ui-document/>'), 'CODEC_XML_INVALID');
  expectCodecError(() => decodeUiXml('<?xml encoding="UTF-8"?><ui-document/>'), 'CODEC_XML_INVALID');
  expectCodecError(
    () => decodeUiXml('<?xml version="1.0" encoding="UTF-16"?><ui-document/>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => decodeUiXml('<?xml version="1.0" standalone="maybe"?><ui-document/>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => decodeUiXml('<?xml version="1.0" encoding="UTF-8" encoding="UTF-8"?><ui-document/>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () => decodeUiXml('<?xml version="1.0" foo="bar"?><ui-document/>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(() => decodeUiXml('<ui-document/><?xml version="1.0"?>'), 'CODEC_XML_INVALID');
});

test('xml line endings are normalized before text capture and entity CR is preserved', () => {
  const decoded = decodeUiXml(
    '<ui-document>\r\n  <field name="t">\r\n    <string>a\r\nb\rc</string>\r\n  </field>\r\n</ui-document>',
  );
  assert.deepEqual(decoded, { t: 'a\nb\nc' });
  const withRef = decodeUiXml(
    '<ui-document><field name="t"><string>a&#13;b</string></field></ui-document>',
  );
  assert.deepEqual(withRef, { t: 'a\rb' });
  assert.equal(escapeXmlText('a\rb'), 'a&#13;b');
  assert.deepEqual(
    decodeUiXml(encodeUiXml({ t: 'a\rb\nc' })),
    { t: 'a\rb\nc' },
  );
  assert.equal(escapeXmlAttribute('a&<>"\'\r'), 'a&amp;&lt;&gt;&quot;\'&#13;');
  assert.equal(escapeXmlAttribute('a\nb\tc\rd'), 'a&#10;b&#9;c&#13;d');
});

test('xml field attribute validation and duplicate fields', () => {
  expectCodecError(
    () => decodeUiXml('<ui-document><field><string>x</string></field></ui-document>'),
    'CODEC_XML_ATTRIBUTE_INVALID',
    { path: '', line: 1 },
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a" extra="1"><string>x</string></field></ui-document>',
      ),
    'CODEC_XML_ATTRIBUTE_INVALID',
    { path: '' },
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a" other="1" third="2"><string>x</string></field></ui-document>',
      ),
    'CODEC_XML_ATTRIBUTE_INVALID',
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document name="x"><field name="a"><string>x</string></field></ui-document>',
      ),
    'CODEC_XML_ATTRIBUTE_INVALID',
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><string extra="1">x</string></field></ui-document>',
      ),
    'CODEC_XML_ATTRIBUTE_INVALID',
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><string>1</string></field><field name="a"><string>2</string></field></ui-document>',
      ),
    'CODEC_XML_DUPLICATE_FIELD',
    { path: 'a', line: 1 },
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="outer"><object><field name="x"><string>1</string></field><field name="x"><string>2</string></field></object></field></ui-document>',
      ),
    'CODEC_XML_DUPLICATE_FIELD',
    { path: 'outer.x' },
  );
  assert.deepEqual(
    decodeUiXml('<ui-document><field name="a&quot;b"><string>x</string></field></ui-document>'),
    { 'a"b': 'x' },
  );
});

test('xml unknown elements and malformed field structures', () => {
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><bogus>x</bogus></field></ui-document>',
      ),
    'CODEC_XML_UNKNOWN_ELEMENT',
    { path: 'a' },
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><object><string>x</string></object></field></ui-document>',
      ),
    'CODEC_XML_UNKNOWN_ELEMENT',
    { path: 'a' },
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><array><field name="x"><string>1</string></field></array></field></ui-document>',
      ),
    'CODEC_XML_UNKNOWN_ELEMENT',
    { path: 'a[0]' },
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><string>1</string></field><bogus/></ui-document>',
      ),
    'CODEC_XML_UNKNOWN_ELEMENT',
  );
  expectCodecError(
    () => decodeUiXml('<ui-document><field name="a"></field></ui-document>'),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><string>1</string><string>2</string></field></ui-document>',
      ),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><literal></literal></field></ui-document>',
      ),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><literal><string>1</string><string>2</string></literal></field></ui-document>',
      ),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><string><string>x</string></string></field></ui-document>',
      ),
    'CODEC_XML_INVALID',
  );
});

test('xml scalar value errors', () => {
  for (const raw of [
    '',
    ' 1',
    '1 ',
    '+1',
    '01',
    '1.',
    '.5',
    '0x10',
    '1_000',
    'NaN',
    'Infinity',
    '-Infinity',
    '1e999',
  ]) {
    expectCodecError(
      () =>
        decodeUiXml(
          `<ui-document><field name="n"><number>${raw}</number></field></ui-document>`,
        ),
      'CODEC_XML_NUMBER_INVALID',
      { path: 'n' },
    );
  }
  assert.deepEqual(
    decodeUiXml(
      '<ui-document><field name="a"><number>0</number></field><field name="b"><number>-0.5e-2</number></field></ui-document>',
    ),
    { a: 0, b: -0.005 },
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><boolean>TRUE</boolean></field></ui-document>',
      ),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><boolean>1</boolean></field></ui-document>',
      ),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><null>x</null></field></ui-document>',
      ),
    'CODEC_XML_INVALID',
  );
  expectCodecError(
    () =>
      decodeUiXml(
        '<ui-document><field name="a"><expr><string>x</string></expr></field></ui-document>',
      ),
    'CODEC_XML_INVALID',
  );
  assert.deepEqual(
    decodeUiXml(
      '<ui-document><field name="a"><null>  </null></field><field name="b"><string/></field></ui-document>',
    ),
    { a: null, b: '' },
  );
});

test('xml malformed markup fails loudly with line/column', () => {
  const cases = [
    '<ui-document>',
    '<ui-document></ui-logic>',
    '<ui-document><field name="a"><string>x</string></field>',
    '<ui-document name=hello/>',
    '<ui-document name="unterminated/>',
    '<ui-document name="a"name="b"/>',
    '<ui-document><field name="a"><string>x</field></ui-document>',
    '<ui-document><field name="a"><string>a</string></field></ui-document></ui-document>',
    '<ui-document><field name="a"><string>\u0000</string></field></ui-document>',
  ];
  for (const input of cases) {
    const error = expectCodecError(() => decodeUiXml(input), 'CODEC_XML_INVALID');
    assert.equal(typeof error.line, 'number');
    assert.equal(typeof error.column, 'number');
  }
  const numbered = '<ui-document>\n  <field name="num">\n    <number>abc</number>\n  </field>\n</ui-document>';
  const error = expectCodecError(() => decodeUiXml(numbered), 'CODEC_XML_NUMBER_INVALID', {
    line: 3,
    column: 5,
    path: 'num',
  });
  assert.match(formatCodecError(error), /^CODEC_XML_NUMBER_INVALID at line 3, column 5 \(path num\): /);
});

test('xml encoder rejects non-JSON values and non-XML characters', () => {
  expectCodecError(() => encodeUiXml(undefined), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeUiXml(null), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeUiXml('x'), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeUiXml([1]), 'CODEC_JSON_INVALID');
  expectCodecError(() => encodeUiXml({ a: NaN }), 'CODEC_JSON_INVALID', { path: 'a' });
  expectCodecError(() => encodeUiXml({ a: Infinity }), 'CODEC_JSON_INVALID', { path: 'a' });
  expectCodecError(() => encodeUiXml({ a: () => {} }), 'CODEC_JSON_INVALID', { path: 'a' });
  expectCodecError(() => encodeUiXml({ a: new Date() }), 'CODEC_JSON_INVALID', { path: 'a' });
  expectCodecError(() => encodeUiXml({ a: '\u0000' }), 'CODEC_XML_INVALID', { path: 'a' });
  expectCodecError(() => encodeUiXml({ 'a\u0000': 'x' }), 'CODEC_XML_INVALID');
  assert.equal(encodeUiXml({ a: undefined, b: 1 }), '<?xml version="1.0" encoding="UTF-8"?>\n<ui-document><field name="b"><number>1</number></field></ui-document>\n');
});

test('compact xml encodes all-string root objects as attributes so default decode auto-detects it', () => {
  const value = { name: 'hello' };
  const encoded = encodeUiXml(value, { form: 'compact' });
  assert.equal(encoded, '<ui-document name="hello"/>');
  assert.deepEqual(decodeUiXml(encoded), value);
  const nested = encodeUiXml({ name: 'doc', meta: { label: 'x' } }, { form: 'compact' });
  assert.match(nested, /<meta><label>x<\/label><\/meta>/);
  assert.deepEqual(decodeUiXml(nested), { name: 'doc', meta: { label: 'x' } });
});

test('xml attribute encoding escapes newline, tab and CR so typed and compact forms round-trip', () => {
  const typed = {
    'a\nb': 'x',
    'c\td': 'y',
    'e\rf': 'z',
    ok: 'a\nb\tc\rd',
  };
  const encodedTyped = encodeUiXml(typed);
  assert.match(encodedTyped, /<field name="a&#10;b"><string>x<\/string><\/field>/);
  assert.match(encodedTyped, /<field name="c&#9;d"><string>y<\/string><\/field>/);
  assert.match(encodedTyped, /<field name="e&#13;f"><string>z<\/string><\/field>/);
  assert.match(encodedTyped, /<field name="ok"><string>a\nb\tc&#13;d<\/string><\/field>/);
  assert.deepEqual(decodeUiXml(encodedTyped), typed);
  assert.equal(encodeUiXml(decodeUiXml(encodedTyped)), encodedTyped);

  const compactRoot = { name: 'a\nb\tc\r\nd' };
  const encodedRoot = encodeUiXml(compactRoot, { form: 'compact' });
  assert.equal(encodedRoot, '<ui-document name="a&#10;b&#9;c&#13;&#10;d"/>');
  assert.deepEqual(decodeUiXml(encodedRoot), compactRoot);
  assert.deepEqual(decodeUiXml(encodedRoot, { form: 'compact' }), compactRoot);

  const compactMixed = { name: 'a\nb', meta: { label: 'c\td' } };
  const encodedMixed = encodeUiXml(compactMixed, { form: 'compact' });
  assert.equal(
    encodedMixed,
    '<ui-document name="a&#10;b"><meta><label>c\td</label></meta></ui-document>',
  );
  assert.deepEqual(decodeUiXml(encodedMixed), compactMixed);

  const compactNestedAttribute = { name: 'doc', meta: { label: 'a\nb', sub: { x: 'y' } } };
  const encodedNested = encodeUiXml(compactNestedAttribute, { form: 'compact' });
  assert.match(encodedNested, /<meta label="a&#10;b"><sub><x>y<\/x><\/sub><\/meta>/);
  assert.deepEqual(decodeUiXml(encodedNested), compactNestedAttribute);

  assert.deepEqual(
    decodeUiXml('<ui-document name="a&#10;b&#9;c&#13;d"/>'),
    { name: 'a\nb\tc\rd' },
  );
});

test('xml typed encoder preserves negative zero', () => {
  const encoded = encodeUiXml({ a: -0 });
  assert.match(encoded, /<number>-0<\/number>/);
  assert.equal(Object.is(decodeUiXml(encoded).a, -0), true);
});

test('xml helpers: name validation, escaping and error detection', () => {
  assert.equal(isValidXmlName('root'), true);
  assert.equal(isValidXmlName('_a.b-c'), true);
  assert.equal(isValidXmlName('héllo'), true);
  assert.equal(isValidXmlName(''), false);
  assert.equal(isValidXmlName('1a'), false);
  assert.equal(isValidXmlName('a b'), false);
  assert.equal(isValidXmlName('a:b'), false);
  assert.equal(escapeXmlText('a&b<c>d'), 'a&amp;b&lt;c&gt;d');
  assert.equal(escapeXmlAttribute('a&b<c>"d\''), 'a&amp;b&lt;c&gt;&quot;d\'');
  let caught;
  try {
    decodeUiXml('<ui-document>');
  } catch (error) {
    caught = error;
  }
  assert.equal(isCodecError(caught), true);
  assert.equal(isCodecError(new Error('plain')), false);
});
