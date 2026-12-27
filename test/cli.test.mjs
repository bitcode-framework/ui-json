import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeJsonc, encodeJson } from '../packages/codec-jsonc/src/index.ts';
import { canonicalizeExpressions } from '../packages/cli/src/canonicalize.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'packages', 'cli', 'src', 'cli.ts');
const fixtureDir = path.join(root, 'test', 'fixtures', 'manifest');
const workDir = mkdtempSync(path.join(tmpdir(), 'ui-json-cli-'));

function run(args, options = {}) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: options.cwd ?? root,
    input: options.input,
    encoding: 'utf8',
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function writeFile(name, content) {
  const file = path.join(workDir, name);
  writeFileSync(file, content, 'utf8');
  return file;
}

function parseJsonOutput(text) {
  return JSON.parse(text);
}

// ---------------------------------------------------------------------------
// Help / version / usage
// ---------------------------------------------------------------------------

test('cli --version prints package version and help works for root and every subcommand', () => {
  const version = run(['--version']);
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), '0.1.0');

  const rootHelp = run(['--help']);
  assert.equal(rootHelp.status, 0);
  assert.match(rootHelp.stdout, /Usage: ui-json <command>/);
  for (const command of ['validate', 'format', 'manifest', 'migrate', 'codec', 'conformance']) {
    assert.match(rootHelp.stdout, new RegExp(`\\b${command}\\b`));
  }

  const noArgs = run([]);
  assert.equal(noArgs.status, 0);
  assert.match(noArgs.stdout, /Usage: ui-json <command>/);

  for (const args of [
    ['validate', '--help'],
    ['format', '--help'],
    ['manifest', '--help'],
    ['migrate', '--help'],
    ['codec', '--help'],
    ['conformance', '--help'],
    ['manifest', 'generate', '--help'],
    ['manifest', 'check', '--help'],
  ]) {
    const help = run(args);
    assert.equal(help.status, 0, args.join(' '));
    assert.match(help.stdout, /Usage: ui-json/);
  }
});

test('cli unknown commands, options and missing files fail loudly with UI_CLI_USAGE and no stack trace', () => {
  const unknownCommand = run(['frobnicate']);
  assert.equal(unknownCommand.status, 2);
  assert.match(unknownCommand.stderr, /UI_CLI_USAGE/);
  assert.match(unknownCommand.stderr, /Unknown command 'frobnicate'/);
  assert.equal(/\bat\s+.+:\d+:\d+/.test(unknownCommand.stderr), false, 'no raw stack trace');

  const unknownOption = run(['validate', '--nope', 'x.json']);
  assert.equal(unknownOption.status, 2);
  assert.match(unknownOption.stderr, /UI_CLI_USAGE/);
  assert.match(unknownOption.stderr, /Unknown option '--nope'/);

  const missingValue = run(['migrate', '--from']);
  assert.equal(missingValue.status, 2);
  assert.match(missingValue.stderr, /UI_CLI_USAGE/);

  const noFiles = run(['validate']);
  assert.equal(noFiles.status, 2);
  assert.match(noFiles.stderr, /UI_CLI_USAGE/);

  const missingManifestOut = run([
    'manifest',
    'generate',
    '--source',
    path.join(fixtureDir, 'input-mask.contract.ts'),
    '--config',
    path.join(fixtureDir, 'input-mask.config.json'),
  ]);
  assert.equal(missingManifestOut.status, 2);
  assert.match(missingManifestOut.stderr, /UI_CLI_USAGE/);
});

// ---------------------------------------------------------------------------
// validate
// ---------------------------------------------------------------------------

test('validate accepts ui-json documents across JSON, JSONC, YAML and XML inputs', () => {
  for (const file of [
    path.join(root, 'examples', 'positive', 'ui-json', 'page-form.json'),
    path.join(root, 'examples', 'positive', 'ui-json', 'i18n-a11y.json'),
  ]) {
    const result = run(['validate', file, '--kind', 'ui-json', '--json']);
    assert.equal(result.status, 0, `${file}: ${result.stderr}`);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  }

  const jsonc = writeFile(
    'doc.jsonc',
    `// comment\n{\n  "name": "jsonc-doc",\n  "root": { "type": "ui/text", "props": { "textKey": "hello" } }\n}\n`,
  );
  const jsoncResult = run(['validate', jsonc, '--json']);
  assert.equal(jsoncResult.status, 0, jsoncResult.stdout + jsoncResult.stderr);

  const yaml = writeFile('doc.yaml', 'name: yaml-doc\nroot:\n  type: ui/text\n  props:\n    textKey: hello\n');
  const yamlResult = run(['validate', yaml, '--json']);
  assert.equal(yamlResult.status, 0, yamlResult.stdout + yamlResult.stderr);

  const xml = writeFile(
    'doc.xml',
    '<?xml version="1.0" encoding="UTF-8"?>\n<ui-document><field name="name"><string>xml-doc</string></field><field name="root"><object><field name="type"><string>ui/text</string></field><field name="props"><object><field name="textKey"><string>hello</string></field></object></field></object></field></ui-document>',
  );
  const xmlResult = run(['validate', xml, '--json']);
  assert.equal(xmlResult.status, 0, xmlResult.stdout + xmlResult.stderr);

  const explicitSyntax = run(['validate', jsonc, '--syntax', 'jsonc', '--kind', 'ui-json', '--json']);
  assert.equal(explicitSyntax.status, 0, explicitSyntax.stdout + explicitSyntax.stderr);
});

test('validate reports schema, semantic and expression diagnostics as JSON array with exit 1', () => {
  const badExpr = writeFile(
    'bad-expr.json',
    JSON.stringify({ name: 'bad', root: { type: 'ui/text', props: { text: { $expr: 'values.a +' } } } }),
  );
  const exprResult = run(['validate', badExpr, '--json']);
  assert.equal(exprResult.status, 1);
  const exprDiags = parseJsonOutput(exprResult.stdout);
  assert.ok(Array.isArray(exprDiags));
  assert.ok(exprDiags.some((d) => d.code === 'EXPR_TEXT_SYNTAX' && d.path === 'root.props.text'));
  assert.equal(exprDiags.every((d) => d.severity === 'error'), true);

  const broken = writeFile('broken.json', '{ "name": ');
  const brokenResult = run(['validate', broken, '--kind', 'ui-json', '--json']);
  assert.equal(brokenResult.status, 1);
  const brokenDiags = parseJsonOutput(brokenResult.stdout);
  assert.equal(brokenDiags[0].code, 'CODEC_JSON_INVALID');
  assert.equal(typeof brokenDiags[0].line, 'number');
  assert.equal(typeof brokenDiags[0].column, 'number');

  const unknownField = writeFile(
    'unknown-field.json',
    JSON.stringify({ name: 'bad', root: { type: 'ui/text' }, unknownField: 1 }),
  );
  const unknownResult = run(['validate', unknownField, '--json']);
  assert.equal(unknownResult.status, 1);
  const unknownDiags = parseJsonOutput(unknownResult.stdout);
  assert.ok(unknownDiags.some((d) => d.code === 'UI_SCHEMA_INVALID'));
  assert.ok(unknownDiags.some((d) => d.code === 'UI_UNKNOWN_FIELD' && d.path === 'unknownField'));

  const ambiguous = writeFile(
    'ambiguous.json',
    JSON.stringify({ name: 'x', root: { type: 'ui/text' }, routes: [] }),
  );
  const ambiguousResult = run(['validate', ambiguous, '--json']);
  assert.equal(ambiguousResult.status, 1);
  const ambiguousDiags = parseJsonOutput(ambiguousResult.stdout);
  assert.ok(ambiguousDiags.some((d) => d.code === 'UI_CLI_KIND_UNKNOWN'));

  const unknownProfile = run(['validate', unknownField, '--profile', 'desktop', '--json']);
  assert.equal(unknownProfile.status, 1);
  const profileDiags = parseJsonOutput(unknownProfile.stdout);
  assert.ok(profileDiags.some((d) => d.code === 'PROFILE_UNKNOWN' && d.path === 'profile'));
});

test('validate supports logic, router, profile, render-plan and conformance kinds', () => {
  const logic = writeFile(
    'logic.json',
    JSON.stringify({
      version: '1.0.0',
      computed: { double: { params: ['x'], expr: 'args.x * 2' } },
      handlers: { submit: { steps: [{ return: 1 }] } },
    }),
  );
  assert.equal(run(['validate', logic, '--json']).status, 0);

  const router = writeFile(
    'router.json',
    JSON.stringify({ name: 'r', routes: [{ path: '/', to: 'app/home', name: 'home' }] }),
  );
  assert.equal(run(['validate', router, '--json']).status, 0);

  const profile = writeFile(
    'profile.json',
    JSON.stringify({ profile: 'web', capabilities: { rawHtml: true, layerH: true, actions: [] } }),
  );
  assert.equal(run(['validate', profile, '--json']).status, 0);

  const plan = writeFile(
    'plan.json',
    JSON.stringify({
      profile: 'web',
      root: { kind: 'element', key: 'root', type: 'ui/text', props: { text: 'hi' } },
    }),
  );
  assert.equal(run(['validate', plan, '--json']).status, 0);

  const conformance = run(['validate', path.join(root, 'conformance', 'manifest.json'), '--json']);
  assert.equal(conformance.status, 0, conformance.stdout + conformance.stderr);
});

test('validate enforces workspace envelope edition and shape', () => {
  const workspaceDir = mkdtempSync(path.join(tmpdir(), 'ui-json-ws-'));
  const doc = writeFile('ws-doc.json', JSON.stringify({ name: 'ws', root: { type: 'ui/text' } }));
  writeFileSync(
    path.join(workspaceDir, 'ui-json.workspace.json'),
    JSON.stringify({ uiJson: { edition: 'v2' } }),
    'utf8',
  );
  const unsupported = run(['validate', doc, '--json'], { cwd: workspaceDir });
  assert.equal(unsupported.status, 2);
  assert.match(unsupported.stderr, /UI_EDITION_UNSUPPORTED/);
  assert.equal(/\bat\s+.+:\d+:\d+/.test(unsupported.stderr), false);

  writeFileSync(
    path.join(workspaceDir, 'ui-json.workspace.json'),
    JSON.stringify({ uiJson: { edition: 'v1', bogus: true } }),
    'utf8',
  );
  const malformed = run(['validate', doc, '--json'], { cwd: workspaceDir });
  assert.equal(malformed.status, 2);
  assert.match(malformed.stderr, /UI_TOOLING_ENVELOPE_INVALID/);

  const missingExplicit = run(['validate', doc, '--workspace', path.join(workspaceDir, 'missing.json')]);
  assert.equal(missingExplicit.status, 2);
  assert.match(missingExplicit.stderr, /UI_CLI_IO/);
});

// ---------------------------------------------------------------------------
// format
// ---------------------------------------------------------------------------

test('format canonicalizes JSONC, keys and expression text ASTs', () => {
  const messy = writeFile(
    'messy.jsonc',
    [
      '{',
      '  // comment',
      '  "name": "messy",',
      '  "inputs": { "title": { "type": "string", "required": true } },',
      '  "root": { "type": "ui/text", "props": { "text": { "$expr": "args.title + values.suffix" } } }',
      '}',
      '',
    ].join('\n'),
  );
  const result = run(['format', messy]);
  assert.equal(result.status, 0, result.stderr);
  const formatted = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(formatted), ['inputs', 'name', 'root']);
  assert.deepEqual(formatted.root.props.text.$expr, {
    kind: 'op',
    op: 'add',
    args: [
      { kind: 'path', path: 'args.title' },
      { kind: 'path', path: 'values.suffix' },
    ],
  });
  assert.ok(result.stdout.endsWith('\n'));
  assert.equal(result.stdout.endsWith('\n\n'), false);

  const check = run(['format', messy, '--check', '--json']);
  assert.equal(check.status, 1);
  const diags = parseJsonOutput(check.stderr);
  assert.ok(diags.some((d) => d.code === 'UI_FORMAT_DIFF'));

  const write = run(['format', messy, '--write']);
  assert.equal(write.status, 0);
  assert.equal(write.stdout, '');
  assert.equal(run(['format', messy, '--check']).status, 0);
  assert.equal(readFileSync(messy, 'utf8'), result.stdout);

  const checkAndWrite = run(['format', messy, '--check', '--write']);
  assert.equal(checkAndWrite.status, 2);
  assert.match(checkAndWrite.stderr, /UI_CLI_USAGE/);
});

test('format preserves plain literal strings and supports YAML/XML output', () => {
  const literal = writeFile(
    'literal.json',
    JSON.stringify({ name: 'literal', root: { type: 'ui/text', props: { text: 'values.a + values.b' } } }),
  );
  const literalResult = run(['format', literal]);
  assert.equal(literalResult.status, 0, literalResult.stderr);
  assert.equal(JSON.parse(literalResult.stdout).root.props.text, 'values.a + values.b');

  const yaml = run(['format', literal, '--syntax', 'yaml']);
  assert.equal(yaml.status, 0, yaml.stderr);
  assert.match(yaml.stdout, /^name: literal$/m);
  const yamlCheck = writeFile('canonical.yaml', yaml.stdout);
  assert.equal(run(['format', yamlCheck, '--syntax', 'yaml', '--check']).status, 0);

  const xml = run(['format', literal, '--syntax', 'xml']);
  assert.equal(xml.status, 0, xml.stderr);
  assert.match(xml.stdout, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml.stdout, /<ui-document>/);

  const xmlCheck = writeFile('canonical.xml', xml.stdout);
  assert.equal(run(['format', xmlCheck, '--syntax', 'xml', '--check']).status, 0);
});

test('format reports unknown extensions and honors --input-syntax', () => {
  const unknownExt = writeFile('doc.txt', JSON.stringify({ name: 'x', root: { type: 'ui/text' } }));
  const unknown = run(['format', unknownExt, '--json']);
  assert.equal(unknown.status, 1);
  const diags = parseJsonOutput(unknown.stderr);
  assert.ok(diags.some((d) => d.code === 'UI_CLI_SYNTAX_UNKNOWN'));
  assert.equal(run(['format', unknownExt, '--input-syntax', 'json']).status, 0);
});

// ---------------------------------------------------------------------------
// migrate
// ---------------------------------------------------------------------------

test('migrate rewrites the v0 surface to v1 control nodes with diagnostics', () => {
  const v0 = writeFile(
    'v0.json',
    JSON.stringify({
      name: 'legacy',
      blocks: [
        {
          blockId: 'ui/card',
          children: [
            {
              componentRef: 'ui/text',
              visible: 'values.show',
              repeat: { items: 'data.rows', as: 'row' },
              props: { text: 'hello' },
            },
          ],
        },
      ],
    }),
  );
  const preview = run(['migrate', '--from', 'v0', '--to', 'v1', '--json', v0]);
  assert.equal(preview.status, 0, preview.stderr);
  const migrated = JSON.parse(preview.stdout);
  assert.equal(migrated.root.type, 'ui/card');
  assert.equal(migrated.root.id, 'ui/card');
  const ifNode = migrated.root.children[0];
  assert.equal(ifNode.$if, 'values.show');
  const forNode = ifNode.then;
  assert.deepEqual(forNode.$for, { items: 'data.rows', as: 'row' });
  assert.equal(forNode.children[0].type, 'ui/text');
  const codes = parseJsonOutput(preview.stderr).map((d) => d.code);
  for (const code of [
    'UI_MIGRATE_BLOCKS_TO_ROOT',
    'UI_MIGRATE_BLOCK_ID_TO_ID',
    'UI_MIGRATE_COMPONENT_REF_TO_TYPE',
    'UI_MIGRATE_REPEAT_TO_FOR',
    'UI_MIGRATE_VISIBLE_TO_IF',
  ]) {
    assert.ok(codes.includes(code), `missing migration diagnostic ${code} (got ${codes.join(', ')})`);
  }
  assert.equal(readFileSync(v0, 'utf8').includes('"blocks"'), true, 'preview must not write');

  const write = run(['migrate', '--from', 'v0', '--to', 'v1', '--write', v0]);
  assert.equal(write.status, 0, write.stderr);
  assert.equal(write.stdout, '');
  assert.equal(JSON.parse(readFileSync(v0, 'utf8')).root.type, 'ui/card');
});

test('migrate reports ambiguous changes and refuses --write', () => {
  const ambiguous = writeFile(
    'ambiguous-v0.json',
    JSON.stringify({ name: 'ambiguous', root: { $fragment: 'legacy', children: [] } }),
  );
  const before = readFileSync(ambiguous, 'utf8');
  const preview = run(['migrate', '--from', 'v0', '--to', 'v1', '--json', ambiguous]);
  assert.equal(preview.status, 1);
  const codes = parseJsonOutput(preview.stderr).map((d) => d.code);
  assert.ok(codes.includes('UI_MIGRATE_AMBIGUOUS_FRAGMENT'));

  const write = run(['migrate', '--from', 'v0', '--to', 'v1', '--write', ambiguous]);
  assert.equal(write.status, 1);
  assert.equal(readFileSync(ambiguous, 'utf8'), before, 'ambiguous migration must not write');
});

test('migrate validates edition arguments and supports v1 pass-through', () => {
  const v1 = writeFile('v1-doc.json', JSON.stringify({ name: 'v1', root: { type: 'ui/text' } }));
  const passThrough = run(['migrate', '--from', 'v1', '--to', 'v1', v1]);
  assert.equal(passThrough.status, 0, passThrough.stderr);
  assert.deepEqual(JSON.parse(passThrough.stdout), { name: 'v1', root: { type: 'ui/text' } });

  const badTo = run(['migrate', '--from', 'v0', '--to', 'v2', v1]);
  assert.equal(badTo.status, 2);
  assert.match(badTo.stderr, /UI_EDITION_UNSUPPORTED/);

  const badFrom = run(['migrate', '--from', 'v9', '--to', 'v1', v1]);
  assert.equal(badFrom.status, 2);
  assert.match(badFrom.stderr, /UI_EDITION_UNSUPPORTED/);

  const missingFrom = run(['migrate', '--to', 'v1', v1]);
  assert.equal(missingFrom.status, 2);
  assert.match(missingFrom.stderr, /UI_CLI_USAGE/);
});

// ---------------------------------------------------------------------------
// codec
// ---------------------------------------------------------------------------

test('codec decode/encode round-trip for JSONC, YAML and XML', () => {
  const sample = writeFile('sample.jsonc', '{\n  // hello\n  "b": 1,\n  "a": "x"\n}\n');
  const decode = run(['codec', 'decode', '--syntax', 'jsonc', '--in', sample]);
  assert.equal(decode.status, 0, decode.stderr);
  assert.equal(decode.stdout, '{\n  "a": "x",\n  "b": 1\n}\n');

  const json = writeFile('sample.json', JSON.stringify({ b: 1, a: 'x' }));
  const yaml = run(['codec', 'encode', '--syntax', 'yaml', '--in', json]);
  assert.equal(yaml.status, 0, yaml.stderr);
  assert.equal(yaml.stdout, 'a: x\nb: 1\n');
  const yamlFile = writeFile('encoded.yaml', yaml.stdout);
  const back = run(['codec', 'decode', '--syntax', 'yaml', '--in', yamlFile]);
  assert.equal(back.status, 0, back.stderr);
  assert.deepEqual(JSON.parse(back.stdout), { a: 'x', b: 1 });

  const xml = run(['codec', 'encode', '--syntax', 'xml', '--in', json, '--xml-root', 'ui-document']);
  assert.equal(xml.status, 0, xml.stderr);
  assert.match(xml.stdout, /<ui-document><field name="b"><number>1<\/number><\/field>/);
  const xmlFile = writeFile('encoded.xml', xml.stdout);
  const xmlBack = run(['codec', 'decode', '--syntax', 'xml', '--in', xmlFile]);
  assert.equal(xmlBack.status, 0, xmlBack.stderr);
  assert.deepEqual(JSON.parse(xmlBack.stdout), { a: 'x', b: 1 });

  const outFile = path.join(workDir, 'out.yaml');
  const out = run(['codec', 'encode', '--syntax', 'yaml', '--in', json, '--out', outFile]);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, '');
  assert.equal(readFileSync(outFile, 'utf8'), 'a: x\nb: 1\n');
});

test('codec reads stdin and reports codec diagnostics with codes and positions', () => {
  const stdin = run(['codec', 'decode', '--syntax', 'jsonc'], {
    input: '{ "a": 1, // inline\n "b": 2 }',
  });
  assert.equal(stdin.status, 0, stdin.stderr);
  assert.deepEqual(JSON.parse(stdin.stdout), { a: 1, b: 2 });

  const trailing = writeFile('trailing.jsonc', '{"a":1,}');
  const bad = run(['codec', 'decode', '--syntax', 'jsonc', '--in', trailing]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /error CODEC_JSONC_TRAILING_COMMA/);
  assert.match(bad.stderr, /\[[^\]]*: line 1, column 7\]/);
  assert.match(bad.stderr, /Trailing comma is not allowed\./);

  const encodeFromJsonc = run(['codec', 'encode', '--syntax', 'yaml', '--in', trailing]);
  assert.equal(encodeFromJsonc.status, 1);
  assert.match(encodeFromJsonc.stderr, /error CODEC_JSON_INVALID/);

  const badSyntax = run(['codec', 'decode', '--syntax', 'toml', '--in', trailing]);
  assert.equal(badSyntax.status, 2);
  assert.match(badSyntax.stderr, /UI_CLI_USAGE/);

  const missingAction = run(['codec', '--syntax', 'jsonc', '--in', trailing]);
  assert.equal(missingAction.status, 2);
  assert.match(missingAction.stderr, /UI_CLI_USAGE/);
});

// ---------------------------------------------------------------------------
// manifest generate/check
// ---------------------------------------------------------------------------

test('manifest generate produces a canonical native manifest and manifest check passes', () => {
  const outFile = path.join(workDir, 'manifest.json');
  const gen = run([
    'manifest',
    'generate',
    '--source',
    path.join(fixtureDir, 'input-mask.contract.ts'),
    '--config',
    path.join(fixtureDir, 'input-mask.config.json'),
    '--out',
    outFile,
    '--stdout',
  ]);
  assert.equal(gen.status, 0, gen.stderr);
  assert.equal(gen.stderr, '');
  const doc = JSON.parse(gen.stdout);
  assert.equal(doc.type, 'acme/input-mask');
  assert.equal(doc.tier, 'native');
  assert.equal(doc.version, '1.0.0');
  assert.deepEqual(Object.keys(doc).slice(0, 5), ['type', 'version', 'tier', 'implementation', 'profiles']);
  assert.equal(doc.props.value.bindable, true);
  assert.equal(doc.props.name.required, true);
  assert.notEqual(doc.props.value.required, true);
  assert.equal(doc.props.value.type, 'string');
  assert.equal(doc.props.options.type, 'any');
  assert.equal(doc.props.tags.type, 'array');
  assert.equal(doc.props.disabled.type, 'boolean');
  assert.deepEqual(doc.events.input, { payload: { valid: 'boolean', value: 'string' } });
  assert.deepEqual(doc.events.reset, { payload: {} });
  assert.deepEqual(doc.events.error, { payload: { value: 'any' } });
  assert.equal(doc.props.mask.description, 'Mask pattern, for example `000-000`.');
  assert.equal(readFileSync(outFile, 'utf8'), gen.stdout);
  assert.ok(gen.stdout.endsWith('\n'));

  const check = run([
    'manifest',
    'check',
    '--manifest',
    outFile,
    '--source',
    path.join(fixtureDir, 'input-mask.contract.ts'),
    '--config',
    path.join(fixtureDir, 'input-mask.config.json'),
  ]);
  assert.equal(check.status, 0, check.stderr);
  assert.equal(check.stderr, '');
});

test('manifest generate/check support composite components bound to a document', () => {
  const documentFile = writeFile(
    'order-card.json',
    JSON.stringify({
      name: 'order-card',
      root: {
        type: 'ui/card',
        children: [
          {
            type: 'ui/input-text',
            id: 'customerInput',
            props: { name: 'customer', labelKey: 'order.customer' },
          },
          {
            type: 'ui/button',
            props: { textKey: 'order.focus' },
            events: { press: { type: 'command', target: 'customerInput', command: 'focus' } },
          },
        ],
      },
    }),
  );
  const outFile = path.join(workDir, 'order-card.manifest.json');
  const gen = run([
    'manifest',
    'generate',
    '--source',
    path.join(fixtureDir, 'order-card.contract.ts'),
    '--config',
    path.join(fixtureDir, 'order-card.config.json'),
    '--document',
    documentFile,
    '--out',
    outFile,
  ]);
  assert.equal(gen.status, 0, gen.stderr);
  assert.equal(gen.stdout, '');
  const manifest = JSON.parse(readFileSync(outFile, 'utf8'));
  assert.equal(manifest.type, 'sales/order-card');
  assert.equal(manifest.tier, 'composite');
  assert.equal(manifest.source, 'order-card.json');

  const check = run([
    'manifest',
    'check',
    '--manifest',
    outFile,
    '--source',
    path.join(fixtureDir, 'order-card.contract.ts'),
    '--config',
    path.join(fixtureDir, 'order-card.config.json'),
    '--document',
    documentFile,
  ]);
  assert.equal(check.status, 0, check.stderr);
});

test('manifest check detects drift against the committed manifest', () => {
  const committed = writeFile(
    'drifted.json',
    JSON.stringify({ type: 'acme/input-mask', version: '1.0.0', tier: 'native' }),
  );
  const check = run([
    'manifest',
    'check',
    '--manifest',
    committed,
    '--source',
    path.join(fixtureDir, 'input-mask.contract.ts'),
    '--config',
    path.join(fixtureDir, 'input-mask.config.json'),
  ]);
  assert.equal(check.status, 1);
  const diags = parseJsonOutput(check.stderr);
  assert.ok(diags.some((d) => d.code === 'UI_MANIFEST_DRIFT'));
});

// ---------------------------------------------------------------------------
// conformance
// ---------------------------------------------------------------------------

test('conformance CLI runs the codec suite with the same output format as the script', () => {
  const codecOnly = run(['conformance', '--suite', 'codec']);
  assert.equal(codecOnly.status, 0, codecOnly.stderr);
  assert.match(codecOnly.stdout, /PASS {2}codec: 7\/7 cases, 0 failed/);
  assert.match(
    codecOnly.stdout,
    /total: 7 passed, 0 failed, 0 skipped \(2026-01-01T00:00:00\.000Z, locale en\)/,
  );

  const unknown = run(['conformance', '--suite', 'nope']);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stdout, /FATAL:/);
  assert.match(unknown.stdout, /unknown suite 'nope'/);
});

test('conformance CLI full run matches scripts/run-conformance.mjs output', () => {
  const cliRun = run(['conformance']);
  const scriptRun = spawnSync(process.execPath, [path.join(root, 'scripts', 'run-conformance.mjs')], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(cliRun.status, 0, cliRun.stderr);
  assert.equal(scriptRun.status, 0, scriptRun.stderr);
  assert.equal(cliRun.stdout, scriptRun.stdout);
  assert.match(cliRun.stdout, /PASS {2}codec: 7\/7 cases, 0 failed/);
  assert.match(
    cliRun.stdout,
    /total: 864 passed, 0 failed, 0 skipped \(2026-01-01T00:00:00\.000Z, locale en\)/,
  );
  assert.equal(existsSync(path.join(root, 'conformance', 'codec', 'sample.json')), true);
});

test('yaml and xml codec errors keep their original code and positions through validate, format and codec', () => {
  const dupYaml = writeFile('dup-key.yaml', 'name: page\nroot:\n  type: ui/text\nname: again\n');
  for (const args of [
    ['validate', dupYaml, '--kind', 'ui-json', '--json'],
    ['format', dupYaml, '--json'],
  ]) {
    const result = run(args);
    assert.equal(result.status, 1, args.join(' '));
    const stream = args[0] === 'validate' ? result.stdout : result.stderr;
    const diags = parseJsonOutput(stream);
    const diag = diags.find((d) => d.code === 'CODEC_YAML_DUPLICATE_KEY');
    assert.ok(diag, `${args[0]}: ${JSON.stringify(diags)}`);
    assert.equal(diag.line, 4);
    assert.equal(diag.column, 1);
    assert.equal(diag.path, 'name');
  }
  const codecYaml = run(['codec', 'decode', '--syntax', 'yaml', '--in', dupYaml]);
  assert.equal(codecYaml.status, 1);
  assert.match(codecYaml.stderr, /CODEC_YAML_DUPLICATE_KEY/);
  assert.match(codecYaml.stderr, /line 4, column 1/);

  const badXml = writeFile(
    'bad-tag.xml',
    '<?xml version="1.0"?><ui-document><field name="a"></ui-document>',
  );
  for (const args of [
    ['validate', badXml, '--kind', 'ui-json', '--json'],
    ['format', badXml, '--json'],
  ]) {
    const result = run(args);
    assert.equal(result.status, 1, args.join(' '));
    const stream = args[0] === 'validate' ? result.stdout : result.stderr;
    const diags = parseJsonOutput(stream);
    assert.ok(
      diags.some((d) => d.code === 'CODEC_XML_INVALID' && d.line === 1 && d.column === 51),
      `${args[0]}: ${JSON.stringify(diags)}`,
    );
  }
  const codecXml = run(['codec', 'decode', '--syntax', 'xml', '--in', badXml]);
  assert.equal(codecXml.status, 1);
  assert.match(codecXml.stderr, /CODEC_XML_INVALID/);
  assert.match(codecXml.stderr, /line 1, column 51/);
});

test('format and canonicalize preserve own __proto__ keys without prototype pollution', () => {
  const protoFile = writeFile('proto.json', '{"__proto__": {"polluted": true}, "a": 1}');
  const formatted = run(['format', protoFile]);
  assert.equal(formatted.status, 0, formatted.stderr);
  assert.equal({}.polluted, undefined);
  const parsed = JSON.parse(formatted.stdout);
  assert.equal(Object.hasOwn(parsed, '__proto__'), true);
  assert.deepEqual(parsed.__proto__, { polluted: true });
  assert.equal(parsed.a, 1);
  assert.match(formatted.stdout, /"__proto__": \{/);

  const canonical = canonicalizeExpressions(decodeJsonc('{"__proto__": {"polluted": true}, "a": 1}'));
  assert.deepEqual(canonical.diagnostics, []);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.hasOwn(canonical.value, '__proto__'), true);
  assert.deepEqual(canonical.value.__proto__, { polluted: true });
  assert.equal(
    encodeJson(canonical.value),
    '{\n  "__proto__": {\n    "polluted": true\n  },\n  "a": 1\n}\n',
  );
});

test('migrate emits human diagnostics by default and JSON only with --json', () => {
  const v0 = writeFile(
    'migrate-human.json',
    JSON.stringify({
      name: 'legacy',
      blocks: [{ blockId: 'ui/card', children: [{ componentRef: 'ui/text' }] }],
    }),
  );
  const human = run(['migrate', '--from', 'v0', '--to', 'v1', v0]);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stderr, /UI_MIGRATE_BLOCKS_TO_ROOT/);
  assert.throws(() => JSON.parse(human.stderr));

  const json = run(['migrate', '--from', 'v0', '--to', 'v1', '--json', v0]);
  assert.equal(json.status, 0, json.stderr);
  const diags = parseJsonOutput(json.stderr);
  assert.ok(diags.some((d) => d.code === 'UI_MIGRATE_BLOCKS_TO_ROOT'));
});

test('manifest check keeps line and column for an invalid committed manifest', () => {
  const bad = writeFile('invalid-manifest.json', '{\n  "type": "acme/input-mask",\n  "props": {\n');
  const result = run(['manifest', 'check', '--manifest', bad]);
  assert.equal(result.status, 1);
  const diags = parseJsonOutput(result.stderr);
  const diag = diags.find((d) => d.code === 'CODEC_JSON_INVALID');
  assert.ok(diag, JSON.stringify(diags));
  assert.equal(typeof diag.line, 'number');
  assert.equal(typeof diag.column, 'number');
});
