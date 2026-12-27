import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CODEGEN_HEADER,
  createUiJsonComponent,
  generateUiJsonWrappers,
  previewToHtml,
  renderPlanToPreview,
  resolveCodegenOutDir,
} from '../packages/web/src/index.ts';
import {
  UI_JSON_VITE_PLUGIN_NAME,
  uiJsonVitePlugin,
} from '../packages/web/src/vite.ts';

function project(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ui-json-codegen-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'src', 'ui'), { recursive: true });
  return dir;
}

function writeDoc(dir, fileName, content) {
  const file = path.join(dir, 'src', 'ui', fileName);
  writeFileSync(file, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`, 'utf8');
  return file;
}

function readGenerated(dir, name, fileName) {
  return readFileSync(path.join(dir, 'src', 'generated', 'ui', name, fileName), 'utf8');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const PAGE_DOC = {
  name: 'page',
  inputs: {
    title: { type: 'string', required: true, default: 'Hello' },
    count: { type: 'number' },
    active: { type: 'boolean', bindable: true },
  },
  root: {
    type: 'ui/card',
    children: [
      { type: 'ui/heading', props: { text: { $expr: 'args.title' } } },
      { type: 'ui/text', props: { textKey: 'page.count' } },
    ],
  },
};

test('codegen emits compiled.json, wrapper.ts, wrapper.d.ts and index.ts for JSON/JSONC/YAML/XML documents deterministically', (t) => {
  const dir = project(t);
  writeDoc(dir, 'page.json', PAGE_DOC);
  writeDoc(
    dir,
    'comment.jsonc',
    '{\n  // comment\n  "name": "comment",\n  "root": { "type": "ui/text", "props": { "text": "hi" } }\n}\n',
  );
  writeDoc(
    dir,
    'yaml-doc.yaml',
    'name: yaml-doc\nroot:\n  type: ui/text\n  props:\n    text: "hello"\n',
  );
  writeDoc(
    dir,
    'xml-doc.xml',
    '<?xml version="1.0" encoding="UTF-8"?><ui-document><field name="name"><string>xml-doc</string></field><field name="root"><object><field name="type"><string>ui/text</string></field><field name="props"><object><field name="text"><string>hello</string></field></object></field></object></field></ui-document>',
  );

  const first = generateUiJsonWrappers({ cwd: dir });
  assert.equal(first.ok, true, JSON.stringify(first.diagnostics));
  assert.deepEqual(first.diagnostics, []);
  assert.deepEqual(first.generated, ['comment', 'page', 'xml-doc', 'yaml-doc']);
  assert.deepEqual(first.files, [
    'comment/compiled.json',
    'comment/wrapper.ts',
    'comment/wrapper.d.ts',
    'comment/index.ts',
    'page/compiled.json',
    'page/wrapper.ts',
    'page/wrapper.d.ts',
    'page/index.ts',
    'xml-doc/compiled.json',
    'xml-doc/wrapper.ts',
    'xml-doc/wrapper.d.ts',
    'xml-doc/index.ts',
    'yaml-doc/compiled.json',
    'yaml-doc/wrapper.ts',
    'yaml-doc/wrapper.d.ts',
    'yaml-doc/index.ts',
  ]);

  const snapshot = {};
  for (const name of ['comment', 'page', 'xml-doc', 'yaml-doc']) {
    for (const fileName of ['compiled.json', 'wrapper.ts', 'wrapper.d.ts', 'index.ts']) {
      snapshot[`${name}/${fileName}`] = readGenerated(dir, name, fileName);
    }
  }

  const second = generateUiJsonWrappers({ cwd: dir });
  assert.equal(second.ok, true);
  assert.deepEqual(second.files, first.files);
  for (const [key, text] of Object.entries(snapshot)) {
    const [name, fileName] = key.split('/');
    assert.equal(readGenerated(dir, name, fileName), text, `${key} must be byte-identical across runs`);
  }

  const wrapper = readGenerated(dir, 'page', 'wrapper.ts');
  assert.ok(wrapper.startsWith(`${CODEGEN_HEADER}\n`));
  assert.ok(wrapper.includes("import { createUiJsonComponent } from '@bitcode/ui-json-web';"));
  assert.ok(wrapper.includes("import type { UiJsonComponentDefinition } from '@bitcode/ui-json-web';"));
  assert.ok(wrapper.includes("import compiled from './compiled.json' with { type: 'json' };"));
  assert.ok(wrapper.includes('export const documentName = "page";'));
  assert.ok(wrapper.includes('const component: UiJsonComponentDefinition<PageProps, PageEvents> = createUiJsonComponent(compiled);'));
  assert.ok(wrapper.includes('export default component;'));
  // The wrapper carries no generated layout/logic semantics.
  assert.equal(wrapper.includes('ui/card'), false);
  assert.equal(wrapper.includes('page.count'), false);

  const dts = readGenerated(dir, 'page', 'wrapper.d.ts');
  assert.ok(dts.startsWith(`${CODEGEN_HEADER}\n`));
  assert.match(dts, /export interface PageProps \{/);
  assert.match(dts, /title: string;/);
  assert.match(dts, /count\?: number;/);
  assert.match(dts, /active\?: boolean;/);
  assert.match(dts, /export interface PageEvents \{\}/);
  assert.match(dts, /export declare const documentName: "page";/);

  const index = readGenerated(dir, 'page', 'index.ts');
  assert.equal(index, `${CODEGEN_HEADER}\nexport { default, documentName } from './wrapper.js';\n`);

  const compiled = JSON.parse(readGenerated(dir, 'page', 'compiled.json'));
  assert.equal(compiled.document.name, 'page');
  assert.equal(compiled.root.type, 'ui/card');
  assert.ok(readGenerated(dir, 'page', 'compiled.json').endsWith('\n'));
});

test('codegen derives typed events from the matching composite manifest and bindable from inputs', (t) => {
  const dir = project(t);
  writeDoc(dir, 'order-card.json', {
    name: 'order-card',
    inputs: {
      orderId: { type: 'string', required: true, bindable: true },
      lines: { type: 'array' },
      meta: { type: 'object' },
    },
    root: { type: 'ui/card', children: [{ type: 'ui/text', props: { textKey: 'order.title' } }] },
  });
  const composite = {
    type: 'sales/order-card',
    version: '1.0.0',
    tier: 'composite',
    source: './order-card.json',
    profiles: ['web', 'web-ssr'],
    events: {
      saved: { payload: { id: 'string', total: 'number' } },
      change: { payload: { open: 'boolean' } },
      closed: { payload: {} },
    },
  };
  const result = generateUiJsonWrappers({ cwd: dir, manifests: [composite] });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const dts = readGenerated(dir, 'order-card', 'wrapper.d.ts');
  assert.match(dts, /export interface OrderCardProps \{/);
  assert.match(dts, /lines\?: unknown\[\];/);
  assert.match(dts, /meta\?: Record<string, unknown>;/);
  assert.match(dts, /orderId: string;/);
  assert.match(dts, /export interface OrderCardEvents \{/);
  assert.match(dts, /change: \{ open: boolean \};/);
  assert.match(dts, /closed: Record<string, never>;/);
  assert.match(dts, /saved: \{ id: string; total: number \};/);
});

test('codegen prunes stale generated directories but keeps non-generated directories and honors prune:false', (t) => {
  const dir = project(t);
  writeDoc(dir, 'a.json', { name: 'a', root: { type: 'ui/text', props: { text: 'a' } } });
  writeDoc(dir, 'b.json', { name: 'b', root: { type: 'ui/text', props: { text: 'b' } } });
  const initial = generateUiJsonWrappers({ cwd: dir });
  assert.equal(initial.ok, true);

  const customDir = path.join(dir, 'src', 'generated', 'ui', 'custom');
  mkdirSync(customDir, { recursive: true });
  writeFileSync(path.join(customDir, 'wrapper.ts'), '// hand written\nexport default 1;\n', 'utf8');

  rmSync(path.join(dir, 'src', 'ui', 'b.json'));
  const pruned = generateUiJsonWrappers({ cwd: dir });
  assert.equal(pruned.ok, true);
  assert.deepEqual(pruned.generated, ['a']);
  assert.deepEqual(pruned.removed, ['b']);
  assert.equal(existsSync(path.join(dir, 'src', 'generated', 'ui', 'b')), false);
  assert.equal(existsSync(path.join(dir, 'src', 'generated', 'ui', 'a', 'wrapper.ts')), true);
  assert.equal(existsSync(path.join(customDir, 'wrapper.ts')), true, 'non-generated directories are never pruned');

  writeDoc(dir, 'b.json', { name: 'b', root: { type: 'ui/text', props: { text: 'b' } } });
  generateUiJsonWrappers({ cwd: dir });
  rmSync(path.join(dir, 'src', 'ui', 'b.json'));
  const noPrune = generateUiJsonWrappers({ cwd: dir, prune: false });
  assert.equal(noPrune.ok, true);
  assert.deepEqual(noPrune.removed, []);
  assert.equal(existsSync(path.join(dir, 'src', 'generated', 'ui', 'b', 'wrapper.ts')), true);
});

test('codegen writes nothing when any document fails to compile and reports stable diagnostics', (t) => {
  const dir = project(t);
  writeDoc(dir, 'good.json', { name: 'good', root: { type: 'ui/text', props: { text: 'ok' } } });
  writeDoc(dir, 'broken.json', {
    name: 'broken',
    root: { type: 'ui/not-a-real-component', props: { text: 'bad' } },
  });
  const result = generateUiJsonWrappers({ cwd: dir });
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.length > 0);
  assert.ok(result.diagnostics.some((d) => d.file !== undefined && d.file.endsWith('broken.json')));
  assert.deepEqual(result.generated, []);
  assert.deepEqual(result.files, []);
  assert.equal(existsSync(path.join(dir, 'src', 'generated', 'ui')), false, 'no partial output is written');
});

test('codegen resolves outDir from ui-json.workspace.json and fails loud on invalid workspace envelopes', (t) => {
  const dir = project(t);
  writeDoc(dir, 'page.json', PAGE_DOC);
  writeFileSync(
    path.join(dir, 'ui-json.workspace.json'),
    JSON.stringify({ uiJson: { edition: 'v1', codegen: { outDir: 'custom/generated' } } }, null, 2),
    'utf8',
  );
  const resolved = resolveCodegenOutDir({ cwd: dir });
  assert.equal(resolved.outDir, path.join(dir, 'custom', 'generated'));
  assert.deepEqual(resolved.diagnostics, []);

  const result = generateUiJsonWrappers({ cwd: dir });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.outDir, path.join(dir, 'custom', 'generated'));
  assert.ok(existsSync(path.join(dir, 'custom', 'generated', 'page', 'compiled.json')));

  writeFileSync(
    path.join(dir, 'ui-json.workspace.json'),
    JSON.stringify({ uiJson: { edition: 'v0' } }, null, 2),
    'utf8',
  );
  const unsupported = generateUiJsonWrappers({ cwd: dir });
  assert.equal(unsupported.ok, false);
  assert.ok(unsupported.diagnostics.some((d) => d.code === 'UI_EDITION_UNSUPPORTED'));

  writeFileSync(path.join(dir, 'ui-json.workspace.json'), '{ not json', 'utf8');
  const invalid = generateUiJsonWrappers({ cwd: dir });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.diagnostics.some((d) => d.code === 'UI_TOOLING_ENVELOPE_INVALID'));

  // Explicit outDir bypasses the workspace envelope.
  const explicit = generateUiJsonWrappers({ cwd: dir, outDir: 'out3' });
  assert.equal(explicit.ok, true, JSON.stringify(explicit.diagnostics));
});

test('vite plugin buildStart compiles eagerly, watches inputs, and transform recompiles on-demand', (t) => {
  const dir = project(t);
  const docFile = writeDoc(dir, 'page.json', PAGE_DOC);
  const manifestDir = path.join(dir, 'manifests');
  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(
    path.join(manifestDir, 'order-card.json'),
    JSON.stringify({
      type: 'sales/order-card',
      version: '1.0.0',
      tier: 'composite',
      source: './order-card.json',
      profiles: ['web'],
    }),
    'utf8',
  );

  const plugin = uiJsonVitePlugin({ cwd: dir, debounceMs: 5, manifestDir });
  assert.equal(plugin.name, UI_JSON_VITE_PLUGIN_NAME);
  assert.equal(plugin.enforce, 'pre');

  const watched = [];
  const errors = [];
  const context = {
    error(message) {
      errors.push(message);
      throw new Error(typeof message === 'string' ? message : String(message.message));
    },
    addWatchFile(file) {
      watched.push(file);
    },
  };

  plugin.buildStart.call(context);
  assert.deepEqual(errors, []);
  assert.ok(existsSync(path.join(dir, 'src', 'generated', 'ui', 'page', 'wrapper.ts')));
  assert.ok(watched.includes(docFile), 'document file is watched');
  assert.ok(watched.includes(path.join(manifestDir, 'order-card.json')), 'manifest files are watched');
  assert.ok(watched.includes(path.join(dir, 'src', 'generated', 'ui')), 'output dir is watched');

  // Non-document files are ignored by transform.
  assert.equal(plugin.transform.call(context, 'export const x = 1;', path.join(dir, 'src', 'main.ts')), null);

  // Changing the document and requesting it through transform recompiles the wrapper.
  writeDoc(dir, 'page.json', {
    name: 'page',
    inputs: { updated: { type: 'string', required: true } },
    root: { type: 'ui/text', props: { textKey: 'updated' } },
  });
  assert.equal(plugin.transform.call(context, '', docFile), null);
  const dts = readGenerated(dir, 'page', 'wrapper.d.ts');
  assert.match(dts, /updated: string;/);
  plugin.closeBundle();
});

test('vite plugin debounces watcher changes, invalidates generated modules and reports diagnostics to the overlay', async (t) => {
  const dir = project(t);
  writeDoc(dir, 'page.json', PAGE_DOC);
  const outDir = path.join(dir, 'src', 'generated', 'ui');

  const plugin = uiJsonVitePlugin({ cwd: dir, debounceMs: 15 });
  const context = {
    error(message) {
      context.errors.push(message);
      return undefined;
    },
    addWatchFile() {},
    errors: [],
  };
  plugin.buildStart.call(context);

  const invalidated = [];
  const sent = [];
  const watcherHandlers = new Map();
  const watchedPaths = [];
  const server = {
    moduleGraph: {
      getModules() {
        return [
          { id: path.join(outDir, 'page', 'wrapper.ts') },
          { id: path.join(outDir, 'page', 'index.ts') },
          { id: path.join(dir, 'src', 'main.ts') },
        ];
      },
      invalidateModule(module) {
        invalidated.push(module.id);
      },
    },
    watcher: {
      add(paths) {
        watchedPaths.push(...(Array.isArray(paths) ? paths : [paths]));
      },
      on(event, listener) {
        watcherHandlers.set(event, listener);
      },
    },
    ws: {
      send(payload) {
        sent.push(payload);
      },
    },
  };

  plugin.configureServer(server);
  assert.deepEqual(watchedPaths, [path.join(dir, 'src', 'ui')]);
  assert.deepEqual([...watcherHandlers.keys()], ['add', 'change', 'unlink']);

  // Two rapid document changes debounce to a single regeneration + module invalidation pass.
  const docFile = path.join(dir, 'src', 'ui', 'page.json');
  writeDoc(dir, 'page.json', { name: 'page', root: { type: 'ui/text', props: { text: 'one' } } });
  watcherHandlers.get('change')(docFile);
  writeDoc(dir, 'page.json', { name: 'page', root: { type: 'ui/text', props: { text: 'two' } } });
  watcherHandlers.get('change')(docFile);
  await sleep(70);
  assert.equal(sent.length, 0, 'no overlay error for a valid regeneration');
  assert.equal(invalidated.length, 2, 'only modules under the generated outDir are invalidated, once');
  assert.ok(
    invalidated.every((id) => id.startsWith(outDir)),
    'modules outside the generated outDir are never invalidated',
  );
  assert.ok(readGenerated(dir, 'page', 'compiled.json').includes('"two"'));

  // A broken document reports the stable diagnostic code through the overlay and this.error.
  writeDoc(dir, 'page.json', '{ "name": "page", "root": ');
  watcherHandlers.get('change')(docFile);
  await sleep(70);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'error');
  assert.equal(sent[0].err.plugin, UI_JSON_VITE_PLUGIN_NAME);
  assert.match(sent[0].err.message, /CODEC_JSON_INVALID/);
  assert.ok(context.errors.length >= 1);
  plugin.closeBundle();
});

test('vite plugin handleHotUpdate ignores non-document files and schedules documents', async (t) => {
  const dir = project(t);
  writeDoc(dir, 'page.json', PAGE_DOC);
  const plugin = uiJsonVitePlugin({ cwd: dir, debounceMs: 10 });
  const context = { error(message) { throw new Error(String(message)); }, addWatchFile() {} };
  plugin.buildStart.call(context);

  assert.equal(
    plugin.handleHotUpdate.call(context, { file: path.join(dir, 'src', 'main.ts') }),
    undefined,
  );
  assert.deepEqual(plugin.handleHotUpdate.call(context, { file: path.join(dir, 'src', 'ui', 'page.json') }), []);
  await sleep(50);
  plugin.closeBundle();
});

test('createUiJsonComponent renders a web plan through the preview renderer and exposes events', (t) => {
  const dir = project(t);
  writeDoc(dir, 'page.json', {
    name: 'page',
    inputs: { title: { type: 'string', default: 'Hello' } },
    root: {
      type: 'ui/card',
      children: [
        { type: 'ui/heading', props: { text: { $expr: 'args.title' } } },
        {
          type: 'ui/button',
          props: { textKey: 'save' },
          events: { press: [{ type: 'local', effects: [{ type: 'toast', level: 'info', messageKey: 'saved' }] }] },
        },
      ],
    },
  });
  const result = generateUiJsonWrappers({ cwd: dir });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const compiled = JSON.parse(readGenerated(dir, 'page', 'compiled.json'));
  const component = createUiJsonComponent(compiled);
  assert.equal(component.documentName, 'page');

  const rendered = component.renderPreview({ args: { title: 'Halo' } });
  assert.equal(rendered.plan.profile, 'web');
  assert.equal(rendered.plan.root.kind, 'element');
  assert.ok(rendered.html.includes('Halo'));
  assert.ok(rendered.html.includes('data-bc="ui/card"'));
  assert.ok(rendered.html.includes('data-events="press"'));
  assert.ok(rendered.html.includes('save'));

  const plain = renderPlanToPreview(rendered.plan);
  assert.equal(plain.kind, 'element');
  assert.equal(previewToHtml(plain), rendered.html);
  assert.equal(component.render().profile, 'web');
});

test('codegen reports YAML and XML codec diagnostics with original codes and positions', (t) => {
  const dir = project(t);
  writeDoc(dir, 'dup.yaml', 'name: page\nroot:\n  type: ui/text\nname: again\n');
  writeDoc(dir, 'bad.xml', '<?xml version="1.0"?><ui-document><field name="a"></ui-document>');
  const result = generateUiJsonWrappers({ cwd: dir });
  assert.equal(result.ok, false);
  const yamlDiag = result.diagnostics.find((d) => d.code === 'CODEC_YAML_DUPLICATE_KEY');
  assert.ok(yamlDiag, JSON.stringify(result.diagnostics));
  assert.equal(yamlDiag.line, 4);
  assert.equal(yamlDiag.column, 1);
  assert.equal(yamlDiag.path, 'name');
  assert.ok(yamlDiag.file.endsWith('dup.yaml'));
  const xmlDiag = result.diagnostics.find((d) => d.code === 'CODEC_XML_INVALID');
  assert.ok(xmlDiag, JSON.stringify(result.diagnostics));
  assert.equal(xmlDiag.line, 1);
  assert.equal(xmlDiag.column, 51);
  assert.ok(xmlDiag.file.endsWith('bad.xml'));
});

test('codegen keeps path and nodePath for expression diagnostics', (t) => {
  const dir = project(t);
  writeDoc(dir, 'page.json', {
    name: 'page',
    root: { type: 'ui/text', props: { text: { $expr: 'unknownFn(1)' } } },
  });
  const result = generateUiJsonWrappers({ cwd: dir });
  assert.equal(result.ok, false);
  const diag = result.diagnostics.find((d) => d.code === 'EXPR_CALL_UNKNOWN_FN');
  assert.ok(diag, JSON.stringify(result.diagnostics));
  assert.equal(diag.path, 'root.props.text.$expr');
  assert.equal(diag.nodePath, 'call.fn');
});

test('codegen resolves a relative manifestDir against cwd', (t) => {
  const dir = project(t);
  writeDoc(dir, 'order-card.json', {
    name: 'order-card',
    inputs: { orderId: { type: 'string', required: true, bindable: true } },
    root: { type: 'ui/card', children: [{ type: 'ui/text', props: { textKey: 'order.title' } }] },
  });
  const manifestDir = path.join(dir, 'manifests');
  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(
    path.join(manifestDir, 'order-card.json'),
    JSON.stringify({
      type: 'sales/order-card',
      version: '1.0.0',
      tier: 'composite',
      source: './order-card.json',
      profiles: ['web', 'web-ssr'],
      events: { saved: { payload: { id: 'string' } } },
    }),
    'utf8',
  );
  const result = generateUiJsonWrappers({ cwd: dir, manifestDir: 'manifests' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.diagnostics, []);
  assert.match(readGenerated(dir, 'order-card', 'wrapper.d.ts'), /saved: \{ id: string \};/);
});

test('vite plugin resolves a relative manifestDir against cwd for builds, watches and server', (t) => {
  const dir = project(t);
  writeDoc(dir, 'page.json', PAGE_DOC);
  const manifestDir = path.join(dir, 'manifests');
  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(
    path.join(manifestDir, 'order-card.json'),
    JSON.stringify({
      type: 'sales/order-card',
      version: '1.0.0',
      tier: 'composite',
      source: './order-card.json',
      profiles: ['web'],
    }),
    'utf8',
  );
  const plugin = uiJsonVitePlugin({ cwd: dir, manifestDir: 'manifests', debounceMs: 5 });
  const watched = [];
  const errors = [];
  const context = {
    error(message) {
      errors.push(String(message));
      throw new Error(String(message));
    },
    addWatchFile(file) {
      watched.push(file);
    },
  };
  plugin.buildStart.call(context);
  assert.deepEqual(errors, []);
  assert.ok(watched.includes(path.join(manifestDir, 'order-card.json')));
  assert.ok(existsSync(path.join(dir, 'src', 'generated', 'ui', 'page', 'wrapper.ts')));

  const watchedPaths = [];
  plugin.configureServer({
    watcher: {
      add(paths) {
        watchedPaths.push(...(Array.isArray(paths) ? paths : [paths]));
      },
      on() {},
    },
  });
  assert.deepEqual(watchedPaths, [path.join(dir, 'src', 'ui'), manifestDir]);
  plugin.closeBundle();
});
