import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  PLAYGROUND_EXAMPLES,
  findPlaygroundExample,
} from '../docs/playground/src/examples.ts';
import {
  PLAYGROUND_KINDS,
  PLAYGROUND_PROFILES,
  PLAYGROUND_SYNTAXES,
  canonicalizePlaygroundValue,
  createMockCallAction,
  createPlaygroundMockScope,
  createPlaygroundValidators,
  decodePlaygroundPermalink,
  decodePlaygroundText,
  encodePlaygroundPermalink,
  formatPlaygroundText,
  listLogicExports,
  previewExpressionText,
  renderPlaygroundProfile,
  renderPlaygroundProfiles,
  runLogicPreview,
  validatePlaygroundText,
} from '../docs/playground/src/playground.ts';
import { loadSchemaValidators } from '../packages/cli/src/schemas.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const playgroundDir = path.join(root, 'docs', 'playground');
const distDir = path.join(playgroundDir, 'dist');

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function hashTree(dir) {
  const hash = createHash('sha256');
  for (const file of walkFiles(dir).sort()) {
    hash.update(path.relative(dir, file).split(path.sep).join('/'));
    hash.update('\0');
    hash.update(readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}

async function loadGeneratedSchemas() {
  const modulePath = path.join(distDir, 'generated', 'schemas', 'index.js');
  return import(pathToFileURL(modulePath).href);
}

function generatedValidators(schemas) {
  return createPlaygroundValidators({
    'ui-json': schemas.uiJson,
    logic: schemas.logic,
    manifest: schemas.manifest,
    router: schemas.router,
    profile: schemas.profile,
    'render-plan': schemas.renderPlan,
    conformance: schemas.conformance,
  });
}

function documentsFor(example) {
  const decoded = decodePlaygroundText(example.syntax, example.text);
  assert.equal(decoded.ok, true, `example ${example.id} must decode`);
  if (example.manifestText === undefined) return { value: decoded.value, options: {} };
  const manifest = JSON.parse(example.manifestText);
  return {
    value: decoded.value,
    options: {
      manifests: [manifest],
      documents: { [decoded.value.name]: decoded.value },
    },
  };
}

test('playground decodes JSON, JSONC, YAML and UI-XML input', () => {
  assert.deepEqual([...PLAYGROUND_SYNTAXES], ['json', 'jsonc', 'yaml', 'xml']);

  const page = decodePlaygroundText('json', findPlaygroundExample('page').text);
  assert.equal(page.ok, true);
  assert.equal(page.value.name, 'welcome-page');

  const jsonc = decodePlaygroundText(
    'jsonc',
    '{\n  // line comment\n  "name": "welcome-page",\n  /* block */ "root": { "type": "ui/card" }\n}',
  );
  assert.equal(jsonc.ok, true);
  assert.equal(jsonc.value.name, 'welcome-page');
  assert.equal(jsonc.value.root.type, 'ui/card');

  const trailingComma = decodePlaygroundText('jsonc', '{ "name": "welcome-page", }');
  assert.equal(trailingComma.ok, false);
  assert.equal(trailingComma.diagnostics[0].code, 'CODEC_JSONC_TRAILING_COMMA');

  const yaml = decodePlaygroundText('yaml', findPlaygroundExample('yaml-expr').text);
  assert.equal(yaml.ok, true);
  assert.equal(yaml.value.name, 'yaml-expr-page');

  const xml = decodePlaygroundText('xml', findPlaygroundExample('ui-xml').text);
  assert.equal(xml.ok, true);
  assert.equal(xml.value.name, 'xml-page');

  const broken = decodePlaygroundText('json', '{ "name": ');
  assert.equal(broken.ok, false);
  assert.equal(broken.value, undefined);
  assert.equal(broken.diagnostics[0].code, 'CODEC_JSON_INVALID');
  assert.equal(broken.diagnostics[0].severity, 'error');
});

test('playground formats into canonical JSON with canonical expression AST', () => {
  const source = JSON.stringify({
    root: {
      props: { text: { $expr: 'values.greeting' } },
      type: 'ui/card',
    },
    name: 'welcome-page',
  });
  const result = formatPlaygroundText('json', source);
  assert.equal(result.ok, true);
  assert.equal(result.canonicalJson, result.output);
  assert.ok(result.output.endsWith('\n'));
  const parsed = JSON.parse(result.output);
  assert.deepEqual(Object.keys(parsed), ['name', 'root']);
  assert.deepEqual(Object.keys(parsed.root), ['props', 'type']);
  assert.deepEqual(parsed.root.props.text.$expr, { kind: 'path', path: 'values.greeting' });

  const canonical = canonicalizePlaygroundValue({
    root: { type: 'ui/card', props: { text: { $expr: '1 + 1' } } },
    name: 'welcome-page',
  });
  const canonicalParsed = JSON.parse(canonical.canonicalJson);
  assert.deepEqual(Object.keys(canonicalParsed), ['name', 'root']);
  assert.deepEqual(canonicalParsed.root.props.text.$expr, {
    kind: 'op',
    op: 'add',
    args: [
      { kind: 'literal', value: 1 },
      { kind: 'literal', value: 1 },
    ],
  });
  assert.deepEqual(canonical.diagnostics, []);

  const invalid = formatPlaygroundText('json', '{ nope }');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.output, undefined);
  assert.equal(invalid.diagnostics[0].code, 'CODEC_JSON_INVALID');
});

test('expression panel previews canonical AST and evaluates on the mock scope', () => {
  const ok = previewExpressionText('string.upper(values.customer)');
  assert.equal(ok.ok, true);
  assert.equal(ok.value, 'ADA LOVELACE');
  assert.deepEqual(ok.ast, {
    kind: 'call',
    fn: 'string.upper',
    args: [{ kind: 'path', path: 'values.customer' }],
  });
  assert.equal(JSON.parse(ok.canonicalJson).fn, 'string.upper');

  const syntax = previewExpressionText('1 +');
  assert.equal(syntax.ok, false);
  assert.equal(syntax.diagnostics[0].code, 'EXPR_TEXT_SYNTAX');

  const unknown = previewExpressionText('foo()');
  assert.equal(unknown.ok, false);
  assert.equal(unknown.diagnostics[0].code, 'EXPR_CALL_UNKNOWN_FN');

  const missing = previewExpressionText('values.rows.length');
  assert.equal(missing.ok, false);
  assert.equal(missing.diagnostics[0].code, 'EXPR_PATH_MISSING');

  const typeError = previewExpressionText('values.greeting + 1');
  assert.equal(typeError.ok, false);
  assert.equal(typeError.diagnostics[0].code, 'EXPR_OP_TYPE');

  const scope = createPlaygroundMockScope();
  assert.equal(scope.values.greeting, 'Hello');
  assert.equal(scope.values.quantity, 2);
  assert.equal(scope.meta.route.params.id, 'sku-1');
  scope.values.greeting = 'Mutated';
  assert.equal(createPlaygroundMockScope().values.greeting, 'Hello');
});

test('logic panel lists exports and runs computed and handler in memory with a mock adapter', async () => {
  const example = findPlaygroundExample('logic');
  const value = decodePlaygroundText(example.syntax, example.text).value;
  assert.deepEqual(listLogicExports(value), [
    { kind: 'computed', name: 'subtotal', params: ['price', 'quantity'] },
    { kind: 'computed', name: 'discounted', params: ['price', 'quantity'] },
    { kind: 'handler', name: 'quote', params: ['price', 'quantity'] },
  ]);

  const subtotal = await runLogicPreview(value, { kind: 'computed', name: 'subtotal', args: [40, 2] });
  assert.equal(subtotal.ok, true);
  assert.equal(subtotal.result, 80);
  assert.equal(subtotal.resultText, '80');

  const discounted = await runLogicPreview(value, { kind: 'computed', name: 'discounted', args: [40, 2] });
  assert.equal(discounted.ok, true);
  assert.equal(discounted.result, 80);

  const quote = await runLogicPreview(value, { kind: 'handler', name: 'quote', args: [40, 2] });
  assert.equal(quote.ok, true);
  assert.equal(quote.result.ok, true);
  assert.equal(quote.result.data.quoted.data.mocked, true);
  assert.equal(quote.result.data.quoted.data.type, 'operation');
  assert.equal(quote.result.data.quoted.data.name, 'sales.quote');

  const empty = await runLogicPreview(value, { kind: 'handler', name: 'quote', args: [40, 0] });
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.result, { ok: true, data: { ok: false, reason: 'empty' } });

  const missing = await runLogicPreview(value, { kind: 'computed', name: 'doesNotExist', args: [] });
  assert.equal(missing.ok, false);
  assert.equal(missing.diagnostics[0].code, 'LOGIC_REF_UNRESOLVED');

  const callAction = createMockCallAction();
  const mocked = await callAction(
    { type: 'operation', name: 'demo.run', input: { $expr: 'values.total + 1' } },
    createPlaygroundMockScope(),
  );
  assert.equal(mocked.ok, true);
  assert.equal(mocked.data.mocked, true);
  assert.equal(mocked.data.input, 121);
});

test('RenderPlan viewer renders all six profiles with profile-specific previews', () => {
  assert.deepEqual([...PLAYGROUND_PROFILES], [
    'web',
    'web-ssr',
    'flutter',
    'react-native',
    'email',
    'print',
  ]);

  const example = findPlaygroundExample('page');
  const { value, options } = documentsFor(example);
  const results = renderPlaygroundProfiles(value, options);
  for (const profile of PLAYGROUND_PROFILES) {
    const result = results[profile];
    assert.equal(result.plan.profile, profile);
    assert.ok(result.planText.includes(`"profile": "${profile}"`));
    assert.equal(result.compiled !== undefined, true);
  }
  assert.equal(results.web.ok, true);
  assert.equal(results.web.diagnostics.length, 0);
  assert.equal(results['web-ssr'].ok, true);
  assert.equal(results['web-ssr'].diagnostics.length, 0);
  assert.equal(results.flutter.ok, true);
  // Profile capability limits are reported as diagnostics, never silently hidden.
  assert.equal(results['react-native'].ok, false);
  assert.ok(results['react-native'].diagnostics.some((d) => d.code === 'UI_TYPE_UNSUPPORTED_PROFILE'));
  assert.equal(results.email.ok, false);
  assert.equal(results.print.ok, false);
  assert.equal(results.web.previewKind, 'web');
  assert.match(results.web.previewHtml, /<div|<h1|<p|<button/);
  assert.equal(results['web-ssr'].previewKind, 'web-ssr');
  assert.equal(results['web-ssr'].ssrStatus, 200);
  assert.match(results['web-ssr'].previewHtml, /^<html lang="en"/);
  assert.doesNotThrow(() => JSON.parse(results['web-ssr'].snapshotText));
  for (const profile of ['flutter', 'react-native', 'email', 'print']) {
    assert.equal(results[profile].previewKind, 'none');
    assert.equal(results[profile].previewHtml, undefined);
  }

  const composite = findPlaygroundExample('composite');
  const compositeInput = documentsFor(composite);
  for (const profile of PLAYGROUND_PROFILES) {
    const result = renderPlaygroundProfile(compositeInput.value, profile, compositeInput.options);
    assert.ok(result.plan !== undefined, `composite ${profile} must produce a plan`);
    if (profile === 'web' || profile === 'web-ssr' || profile === 'flutter') {
      assert.equal(result.ok, true, `composite ${profile} must render ok`);
    }
  }

  const invalid = renderPlaygroundProfile(
    {
      name: 'bad-doc',
      root: { type: 'ui/text', props: { text: { $expr: '1 + "a"' } } },
    },
    'web',
  );
  assert.equal(invalid.ok, false);
  assert.ok(invalid.diagnostics.some((diagnostic) => diagnostic.code === 'EXPR_OP_TYPE'));
  assert.equal(invalid.plan.root.kind, 'error');
});

test('permalink encodes and decodes playground state deterministically', () => {
  const first = encodePlaygroundPermalink({
    syntax: 'yaml',
    text: 'name: demo\nroot:\n  type: ui/card\n',
    manifestText: '{"type":"demo/x"}',
    kind: 'ui-json',
    profile: 'print',
  });
  const second = encodePlaygroundPermalink({
    syntax: 'yaml',
    text: 'name: demo\nroot:\n  type: ui/card\n',
    manifestText: '{"type":"demo/x"}',
    kind: 'ui-json',
    profile: 'print',
  });
  assert.equal(first, second);
  assert.ok(first.startsWith('#playground='));
  assert.match(first.slice('#playground='.length), /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodePlaygroundPermalink(first), {
    syntax: 'yaml',
    text: 'name: demo\nroot:\n  type: ui/card\n',
    manifestText: '{"type":"demo/x"}',
    kind: 'ui-json',
    profile: 'print',
  });

  const minimal = encodePlaygroundPermalink({ syntax: 'json', text: '{"name":"x","root":{"type":"ui/card"}}' });
  assert.deepEqual(decodePlaygroundPermalink(minimal), {
    syntax: 'json',
    text: '{"name":"x","root":{"type":"ui/card"}}',
  });

  assert.equal(decodePlaygroundPermalink(''), null);
  assert.equal(decodePlaygroundPermalink('#other=abc'), null);
  assert.equal(decodePlaygroundPermalink('#playground=!!!'), null);
  assert.equal(decodePlaygroundPermalink('#playground=e30'), null);
  const invalidProfile = encodePlaygroundPermalink({ syntax: 'json', text: '{}', profile: 'web' });
  assert.notEqual(decodePlaygroundPermalink(invalidProfile), null);
  const tampered = Buffer.from(JSON.stringify({ syntax: 'json', text: '{}', profile: 'nope' }), 'utf8')
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  assert.equal(decodePlaygroundPermalink(`#playground=${tampered}`), null);
});

test('example library covers every required category and all examples validate and render cleanly', async () => {
  const ids = PLAYGROUND_EXAMPLES.map((example) => example.id);
  for (const required of [
    'page',
    'form',
    'list',
    'detail',
    'control-flow',
    'events-actions',
    'logic',
    'composite',
    'router',
    'style',
    'yaml-expr',
    'ui-xml',
    'jsonc',
  ]) {
    assert.ok(ids.includes(required), `missing example ${required}`);
  }
  assert.equal(new Set(ids).size, ids.length, 'example ids must be unique');

  const schemas = await loadGeneratedSchemas();
  const builtValidators = generatedValidators(schemas);
  const nodeValidators = loadSchemaValidators();
  const controlFlow = findPlaygroundExample('control-flow');
  assert.match(controlFlow.text, /"\$if"/);
  assert.match(controlFlow.text, /"\$for"/);
  assert.match(controlFlow.text, /"\$slot"/);
  assert.match(findPlaygroundExample('yaml-expr').text, /!expr/);
  assert.ok(findPlaygroundExample('composite').manifestText.length > 0);

  for (const example of PLAYGROUND_EXAMPLES) {
    const file = `examples/${example.id}.${example.syntax}`;
    const validated = validatePlaygroundText(example.syntax, example.text, {
      validators: builtValidators,
      kind: example.kind,
      profile: example.profile,
      file,
    });
    assert.equal(validated.ok, true, `${example.id}: ${JSON.stringify(validated.diagnostics)}`);
    assert.equal(validated.diagnostics.length, 0, `${example.id} must have zero diagnostics`);
    assert.equal(validated.kind, example.kind);

    const validatedWithNode = validatePlaygroundText(example.syntax, example.text, {
      validators: nodeValidators,
      kind: example.kind,
      profile: example.profile,
      file,
    });
    assert.deepEqual(validated.diagnostics, validatedWithNode.diagnostics);

    const formatted = formatPlaygroundText(example.syntax, example.text);
    assert.equal(formatted.ok, true, `${example.id} must format`);
    assert.ok(formatted.output.endsWith('\n'));

    if (example.expression !== undefined) {
      const preview = previewExpressionText(example.expression);
      assert.equal(preview.ok, true, `${example.id} expression: ${JSON.stringify(preview.diagnostics)}`);
    }

    if (example.logicRequest !== undefined) {
      const run = await runLogicPreview(validated.value, example.logicRequest);
      assert.equal(run.ok, true, `${example.id} logic: ${JSON.stringify(run.diagnostics)}`);
    }

    if (example.kind === 'ui-json') {
      const { value, options } = documentsFor(example);
      const results = renderPlaygroundProfiles(value, options);
      for (const profile of PLAYGROUND_PROFILES) {
        const result = results[profile];
        assert.ok(result.plan !== undefined, `${example.id} ${profile} must produce a RenderPlan`);
        if (!result.ok) {
          assert.ok(
            result.diagnostics.length > 0,
            `${example.id} ${profile} failed without diagnostics`,
          );
        }
      }
      for (const profile of ['web', 'web-ssr']) {
        assert.equal(
          results[profile].ok,
          true,
          `${example.id} ${profile}: ${JSON.stringify(results[profile].diagnostics)}`,
        );
        assert.equal(results[profile].diagnostics.length, 0);
      }
    }
  }
  assert.equal(PLAYGROUND_KINDS.length, 7);
});

test('static playground artifacts exist and wire only local assets', () => {
  const htmlPath = path.join(playgroundDir, 'index.html');
  const cssPath = path.join(playgroundDir, 'styles.css');
  const mainJs = path.join(distDir, 'docs', 'playground', 'src', 'main.js');
  const playgroundJs = path.join(distDir, 'docs', 'playground', 'src', 'playground.js');
  const examplesJs = path.join(distDir, 'docs', 'playground', 'src', 'examples.js');
  const schemaIndex = path.join(distDir, 'generated', 'schemas', 'index.js');
  const yamlVendor = path.join(distDir, 'vendor', 'yaml', 'index.js');
  for (const file of [
    htmlPath,
    cssPath,
    path.join(playgroundDir, 'README.md'),
    mainJs,
    playgroundJs,
    examplesJs,
    schemaIndex,
    yamlVendor,
    path.join(playgroundDir, 'tsconfig.build.json'),
  ]) {
    assert.ok(existsSync(file), `missing playground artifact: ${path.relative(root, file)}`);
  }

  const html = readFileSync(htmlPath, 'utf8');
  const importMapMatch = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(importMapMatch, 'index.html must contain an import map');
  const importMap = JSON.parse(importMapMatch[1]);
  assert.deepEqual(importMap, { imports: { yaml: './dist/vendor/yaml/index.js' } });
  assert.match(html, /<script type="module" src="\.\/dist\/docs\/playground\/src\/main\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\.\/styles\.css" \/>/);

  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const target = match[1];
    assert.ok(target.startsWith('./'), `index.html asset must be local: ${target}`);
  }

  const ownUiSources = [
    htmlPath,
    cssPath,
    path.join(playgroundDir, 'src', 'main.ts'),
    path.join(playgroundDir, 'src', 'playground.ts'),
    path.join(playgroundDir, 'src', 'examples.ts'),
  ];
  const networkPatterns = [
    /https?:\/\//,
    /\bfetch\s*\(/,
    /\bXMLHttpRequest\b/,
    /\bWebSocket\b/,
    /\bsendBeacon\b/,
    /\bEventSource\b/,
  ];
  for (const file of ownUiSources) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of networkPatterns) {
      assert.equal(
        pattern.test(text),
        false,
        `${path.relative(root, file)} matched ${String(pattern)}`,
      );
    }
  }
  const mainSource = readFileSync(path.join(playgroundDir, 'src', 'main.ts'), 'utf8');
  assert.match(mainSource, /'\.\.\/\.\.\/\.\.\/generated\/schemas\/index\.js'/);
  assert.match(mainSource, /renderPlanToPreview|previewToHtml/);
  assert.ok(mainSource.includes('renderPlaygroundProfile'));
  assert.ok(mainSource.includes('runLogicPreview'));
  assert.ok(mainSource.includes('previewExpressionText'));

  for (const file of walkFiles(path.join(distDir, 'docs'))) {
    const code = readFileSync(file, 'utf8');
    assert.equal(/\brequire\s*\(/.test(code), false, `${path.relative(root, file)} must be ESM`);
    for (const match of code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      assert.ok(
        specifier.startsWith('.') || specifier === 'yaml',
        `${path.relative(root, file)} imports non-local specifier ${specifier}`,
      );
    }
    assert.equal(/https?:\/\//.test(code), false, `${path.relative(root, file)} must not contain URLs`);
  }
});

test('generated standalone schema validators execute without Ajv runtime requires', async () => {
  const schemas = await loadGeneratedSchemas();
  assert.deepEqual(Object.keys(schemas).sort(), [
    'conformance',
    'logic',
    'manifest',
    'profile',
    'renderPlan',
    'router',
    'uiJson',
  ]);
  for (const [name, validate] of Object.entries(schemas)) {
    assert.equal(typeof validate, 'function', `${name} must be a function`);
  }

  assert.equal(schemas.uiJson({ name: 'welcome-page', root: { type: 'ui/card' } }), true);
  assert.equal(schemas.uiJson({ name: 'Welcome Page', root: {} }), false);
  assert.ok(Array.isArray(schemas.uiJson.errors));
  assert.ok(schemas.uiJson.errors.length > 0);

  const generatedFiles = walkFiles(path.join(distDir, 'generated'));
  assert.equal(generatedFiles.length, 8);
  for (const file of generatedFiles) {
    const code = readFileSync(file, 'utf8');
    assert.equal(/\brequire\s*\(/.test(code), false, `${path.relative(root, file)} still requires a module`);
    assert.equal(/\bfetch\s*\(/.test(code), false, `${path.relative(root, file)} must not fetch`);
  }

  const validators = generatedValidators(schemas);
  const page = findPlaygroundExample('page');
  const valid = validatePlaygroundText(page.syntax, page.text, { validators, kind: 'auto', file: 'page.json' });
  assert.equal(valid.ok, true);
  assert.equal(valid.kind, 'ui-json');

  const invalid = validatePlaygroundText('json', '{"name":"Welcome Page","root":{}}', {
    validators,
    kind: 'ui-json',
    file: 'bad.json',
  });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.diagnostics.some((diagnostic) => diagnostic.code === 'UI_SCHEMA_INVALID'));
});

test('playground build is reproducible and the committed artifacts are fresh', () => {
  const buildScript = path.join(root, 'scripts', 'build-playground.mjs');
  const before = hashTree(distDir);
  const first = spawnSync(process.execPath, [buildScript], { cwd: root, encoding: 'utf8' });
  assert.equal(first.status, 0, first.stderr || first.stdout);
  const afterFirst = hashTree(distDir);
  assert.equal(afterFirst, before, 'committed docs/playground/dist must match a fresh build');
  const second = spawnSync(process.execPath, [buildScript], { cwd: root, encoding: 'utf8' });
  assert.equal(second.status, 0, second.stderr || second.stdout);
  const afterSecond = hashTree(distDir);
  assert.equal(afterSecond, afterFirst, 'playground build must be byte-for-byte reproducible');
});
