import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const SKIP_DIRS = new Set(['.git', 'node_modules']);

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkFiles(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function walkDirs(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    out.push(full);
    walkDirs(full, out);
  }
  return out;
}

function deepKeys(value, keyName, atRoot = true) {
  const hits = [];
  if (Array.isArray(value)) {
    value.forEach((v) => hits.push(...deepKeys(v, keyName, false)));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === keyName) hits.push({ atRoot, value: v });
      hits.push(...deepKeys(v, keyName, false));
    }
  }
  return hits;
}

test('package.json meets the pinned package contract', () => {
  const pkg = readJson(path.join(root, 'package.json'));
  assert.equal(pkg.name, '@bitcode/ui-json');
  assert.equal(pkg.version, '0.1.0');
  assert.equal(pkg.private, true);
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.engines.node, '>=22.18');
  assert.ok(!('dependencies' in pkg) || Object.keys(pkg.dependencies).length === 0, 'zero runtime dependencies');
  assert.ok(pkg.devDependencies && Object.keys(pkg.devDependencies).length > 0);
  for (const [name, version] of Object.entries(pkg.devDependencies)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, `${name} must be pinned to an exact version`);
  }
});

test('package.json exports the reference core entry points (WP-UJ-02 + WP-UJ-03 + WP-UJ-04)', () => {
  const pkg = readJson(path.join(root, 'package.json'));
  assert.equal(pkg.types, 'src/index.ts');
  assert.deepEqual(pkg.exports, {
    '.': './src/index.ts',
    './expressions': './src/expressions/index.ts',
    './conformance': './src/conformance/index.ts',
    './validation': './src/validation/index.ts',
    './components': './src/components/index.ts',
    './style': './src/style/index.ts',
    './profile': './src/profile/index.ts',
    './router': './src/router/index.ts',
    './form': './src/form/index.ts',
    './compiler': './src/compiler/index.ts',
    './runtime': './src/runtime/index.ts',
  });
  assert.ok(pkg.files.includes('src'), 'npm files must include src');
  assert.equal(pkg.scripts.conformance, 'node scripts/run-conformance.mjs');
});

test('lockfile exists, matches package.json, and pins devDependencies', () => {
  const lockFile = path.join(root, 'package-lock.json');
  assert.ok(existsSync(lockFile), 'package-lock.json must be committed');
  const lock = readJson(lockFile);
  const pkg = readJson(path.join(root, 'package.json'));
  assert.ok(lock.lockfileVersion >= 3);
  const rootPkg = lock.packages && lock.packages[''];
  assert.ok(rootPkg, 'lockfile has root package entry');
  assert.equal(rootPkg.name, '@bitcode/ui-json');
  assert.equal(rootPkg.version, '0.1.0');
  assert.ok(!rootPkg.dependencies || Object.keys(rootPkg.dependencies).length === 0);
  assert.deepEqual(rootPkg.devDependencies, pkg.devDependencies);
  for (const [name, version] of Object.entries(pkg.devDependencies)) {
    assert.equal(lock.packages[`node_modules/${name}`].version, version);
  }
});

test('LICENSE is MIT with the pinned copyright line', () => {
  const text = readFileSync(path.join(root, 'LICENSE'), 'utf8');
  assert.match(text, /MIT License/);
  assert.match(text, /Copyright \(c\) 2026 BitCode Framework/);
});

test('repository layout: src/packages/playground/go exist, TypeScript only in allowed directories, Go only under go/, no empty directories', () => {
  assert.equal(existsSync(path.join(root, 'src')), true, 'src/ must exist in WP-UJ-02');
  assert.equal(existsSync(path.join(root, 'packages')), true, 'packages/ must exist (WP-UJ-06 tooling packages)');
  assert.equal(
    existsSync(path.join(root, 'docs', 'playground', 'src')),
    true,
    'docs/playground/src must exist (WP-UJ-06 playground)',
  );
  const goModPath = path.join(root, 'go', 'go.mod');
  assert.equal(existsSync(goModPath), true, 'go/go.mod must exist (WP-UJ-05 Go conforming core)');
  const goMod = readFileSync(goModPath, 'utf8');
  assert.match(
    goMod,
    /^module github\.com\/bitcode-framework\/ui-json\/go$/m,
    'go/go.mod must declare module github.com/bitcode-framework/ui-json/go',
  );
  for (const dir of walkDirs(root)) {
    const entries = readdirSync(dir);
    assert.ok(entries.length > 0, `empty directory: ${path.relative(root, dir)}`);
  }
  const files = walkFiles(root);
  const goPrefix = `go${path.sep}`;
  const allowedTsPrefixes = [
    `src${path.sep}`,
    `packages${path.sep}`,
    `docs${path.sep}playground${path.sep}src${path.sep}`,
    `test${path.sep}fixtures${path.sep}`,
  ];
  let tsCount = 0;
  let coreTsCount = 0;
  for (const file of files) {
    const rel = path.relative(root, file);
    assert.ok(!/\.(tsx|dart)$/.test(file), `unexpected implementation file: ${rel}`);
    if (file.endsWith('.go')) {
      assert.ok(rel.startsWith(goPrefix), `Go file outside go/: ${rel}`);
    }
    if (file.endsWith('.ts')) {
      tsCount += 1;
      if (rel.startsWith(`src${path.sep}`)) coreTsCount += 1;
      assert.ok(
        allowedTsPrefixes.some((prefix) => rel.startsWith(prefix)),
        `TypeScript file outside allowed directories: ${rel}`,
      );
    }
  }
  assert.ok(coreTsCount >= 10, `src/ must contain the TypeScript reference core (found ${coreTsCount})`);
  assert.ok(tsCount > coreTsCount, 'tooling packages and playground must add TypeScript files');
});

test('positive examples and conformance carry no in-document $schema/schema_version markers', () => {
  const examples = walkFiles(path.join(root, 'examples')).filter(
    (f) => f.endsWith('.json') && !f.includes(`${path.sep}negative${path.sep}`),
  );
  const conformance = walkFiles(path.join(root, 'conformance')).filter((f) => f.endsWith('.json'));
  assert.ok(examples.length >= 8, `positive examples: ${examples.length}`);
  for (const file of [...examples, ...conformance]) {
    const doc = readJson(file);
    const rel = path.relative(root, file);
    assert.deepEqual(deepKeys(doc, '$schema'), [], `${rel}: $schema is not allowed`);
    assert.deepEqual(deepKeys(doc, 'schema_version'), [], `${rel}: schema_version is not allowed`);
    for (const hit of deepKeys(doc, 'specVersion')) {
      const isWrapper = rel.startsWith(`conformance${path.sep}`) || rel.startsWith(`examples${path.sep}positive${path.sep}conformance${path.sep}`);
      assert.ok(isWrapper, `${rel}: specVersion is allowed only in conformance wrapper roots`);
      assert.equal(hit.atRoot, true, `${rel}: specVersion must only appear at the wrapper root`);
      assert.equal(hit.value, 'v1');
    }
  }
});

test('schema files may carry $schema meta and use draft 2020-12', () => {
  for (const file of walkFiles(path.join(root, 'schema'))) {
    const schema = readJson(file);
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  }
});

test('examples/conformance (excluding expression fixtures) do not reference engine internals, BcSetup, /api/v1 or host globals', () => {
  const expressionsDir = path.join(root, 'conformance', 'expressions') + path.sep;
  const files = [
    ...walkFiles(path.join(root, 'examples')),
    ...walkFiles(path.join(root, 'conformance')),
  ].filter((file) => !file.startsWith(expressionsDir));
  const patterns = [
    /\/api\/v1/,
    /\bBcSetup\b/,
    /engine\/internal/,
    /bitcode-engine/,
    /\bnode_modules\b/,
    /\brequire\s*\(/,
    /\bimport\s+[A-Za-z{*"']/,
    /\bwindow\./,
    /\bprocess\./,
    /\bglobalThis\b/,
    /\bfetch\s*\(/,
  ];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of patterns) {
      assert.equal(pattern.test(text), false, `${path.relative(root, file)} matched ${pattern}`);
    }
  }
});

test('src/ is host-free, zero-dependency and free of dynamic code execution', () => {
  const files = walkFiles(path.join(root, 'src')).filter((file) => file.endsWith('.ts'));
  assert.ok(files.length >= 10);
  const patterns = [
    /\bwindow\s*\.\s*[A-Za-z_$]/,
    /\bprocess\s*\.\s*[A-Za-z_$]/,
    /\bdocument\s*\.\s*[A-Za-z_$]/,
    /\bglobalThis\s*[.[]/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /\brequire\s*\(/,
    /\bfetch\s*\(/,
    /\bimport\s*\(/,
    /from\s+['"](?!\.\.?\/)/,
    /import\s+['"](?!\.\.?\/)/,
  ];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of patterns) {
      assert.equal(pattern.test(text), false, `${path.relative(root, file)} matched ${pattern}`);
    }
  }
});

test('src/, scripts/ and test/ contain no type suppressions', () => {
  const files = [
    ...walkFiles(path.join(root, 'src')),
    ...walkFiles(path.join(root, 'scripts')),
    ...walkFiles(path.join(root, 'test')),
  ]
    .filter((file) => /\.(ts|mjs|js)$/.test(file))
    .filter((file) => !file.endsWith('hygiene.test.mjs'));
  const patterns = [/\bas\s+any\b/, /@ts-ignore/, /@ts-expect-error/, /@ts-nocheck/, /\beslint-disable\b/];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of patterns) {
      assert.equal(pattern.test(text), false, `${path.relative(root, file)} matched ${pattern}`);
    }
  }
});

test('spec map lists existing non-empty spec files and internal links resolve', () => {
  const specDir = path.join(root, 'spec');
  const specFiles = readdirSync(specDir).filter((f) => f.endsWith('.md')).sort();
  const expected = [
    'README.md',
    'codec-v1.md',
    'components-v1.md',
    'conformance-v1.md',
    'data-v1.md',
    'diagnostics-v1.md',
    'expression-text-v1.md',
    'expressions-v1.md',
    'language-v1.md',
    'logic-v1.md',
    'profiles-v1.md',
    'render-plan-v1.md',
    'router-v1.md',
    'runtime-v1.md',
    'style-v1.md',
  ];
  for (const f of expected) {
    assert.ok(specFiles.includes(f), `missing spec/${f}`);
    assert.ok(statSync(path.join(specDir, f)).size > 200, `spec/${f} too small`);
  }
  const specReadme = readFileSync(path.join(specDir, 'README.md'), 'utf8');
  for (const f of expected.filter((x) => x !== 'README.md')) {
    assert.ok(specReadme.includes(`(${f})`) || specReadme.includes(f), `spec/README.md should map ${f}`);
  }
});

test('all relative markdown links in README/spec/conformance resolve', () => {
  const mdFiles = [
    path.join(root, 'README.md'),
    ...walkFiles(path.join(root, 'spec')).filter((f) => f.endsWith('.md')),
    ...walkFiles(path.join(root, 'conformance')).filter((f) => f.endsWith('.md')),
    ...(existsSync(path.join(root, 'handoffs'))
      ? walkFiles(path.join(root, 'handoffs')).filter((f) => f.endsWith('.md'))
      : []),
  ];
  for (const file of mdFiles) {
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    const links = [...text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1].trim());
    for (const raw of links) {
      if (/^(?:https?:|mailto:|#)/.test(raw)) continue;
      const target = raw.split('#')[0];
      if (!target) continue;
      const resolved = path.resolve(path.dirname(file), target);
      assert.ok(
        existsSync(resolved),
        `${path.relative(root, file)}: broken link ${raw} -> ${path.relative(root, resolved)}`,
      );
    }
  }
});

test('spec and README contain no TBD/TODO placeholders', () => {
  const files = [
    path.join(root, 'README.md'),
    ...walkFiles(path.join(root, 'spec')),
  ].filter((f) => f.endsWith('.md'));
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    assert.equal(/\b(?:TBD|TODO|FIXME)\b/.test(text), false, `${path.relative(root, file)} contains a placeholder`);
  }
});

test('README and CHANGELOG describe the reference core and its run commands', () => {
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /foundation/i);
  assert.match(readme, /WP-UJ-02/);
  assert.match(readme, /src\//);
  assert.match(readme, /npm run conformance/);
  const changelog = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  assert.match(changelog, /0\.1\.0/);
  assert.match(changelog, /## Unreleased/);
});

test('TypeScript toolchain is pinned exact, strict, noEmit and wired into CI', () => {
  const pkg = readJson(path.join(root, 'package.json'));
  assert.match(pkg.devDependencies.typescript, /^\d+\.\d+\.\d+$/);
  assert.equal(
    pkg.scripts.typecheck,
    'tsc --noEmit && tsc -p tsconfig.packages.json --noEmit && tsc -p tsconfig.playground.json --noEmit',
  );
  const tsconfigFile = path.join(root, 'tsconfig.json');
  assert.ok(existsSync(tsconfigFile), 'tsconfig.json must exist');
  const tsconfig = readJson(tsconfigFile);
  assert.equal(tsconfig.compilerOptions.strict, true);
  assert.equal(tsconfig.compilerOptions.noEmit, true);
  assert.equal(tsconfig.compilerOptions.allowImportingTsExtensions, true);
  assert.ok(tsconfig.include.includes('src/**/*.ts'));

  const packagesTsconfig = readJson(path.join(root, 'tsconfig.packages.json'));
  assert.equal(packagesTsconfig.extends, './tsconfig.json');
  assert.ok(packagesTsconfig.include.includes('packages/**/*.ts'));
  const playgroundTsconfig = readJson(path.join(root, 'tsconfig.playground.json'));
  assert.equal(playgroundTsconfig.extends, './tsconfig.json');
  assert.ok(playgroundTsconfig.include.includes('docs/playground/src/**/*.ts'));
  const playgroundBuildTsconfig = readJson(path.join(root, 'docs', 'playground', 'tsconfig.build.json'));
  assert.equal(playgroundBuildTsconfig.extends, '../../tsconfig.json');
  assert.equal(playgroundBuildTsconfig.compilerOptions.noEmit, false);
  assert.equal(playgroundBuildTsconfig.compilerOptions.rewriteRelativeImportExtensions, true);

  const ci = readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
  const validateIndex = ci.indexOf('npm run validate:schema');
  const typecheckIndex = ci.indexOf('npm run typecheck');
  assert.ok(typecheckIndex > validateIndex, 'CI runs typecheck after validate:schema');
});

test('workspace tooling packages declare Q75 names, isolated dependencies and ready artifacts', () => {
  const pkg = readJson(path.join(root, 'package.json'));
  assert.deepEqual(pkg.workspaces, ['packages/*']);
  assert.equal(pkg.scripts['playground:build'], 'node scripts/build-playground.mjs');
  assert.equal(pkg.scripts['playground:test'], 'node --test --test-reporter=spec test/playground.test.mjs');
  assert.ok(!('dependencies' in pkg) || Object.keys(pkg.dependencies).length === 0);

  const expected = {
    'codec-jsonc': '@bitcode/ui-json-codec-jsonc',
    'codec-yaml': '@bitcode/ui-json-codec-yaml',
    'codec-xml': '@bitcode/ui-json-codec-xml',
    cli: '@bitcode/ui-json-cli',
    web: '@bitcode/ui-json-web',
    nuxt: '@bitcode/ui-json-nuxt',
  };
  for (const [dir, name] of Object.entries(expected)) {
    const packageFile = path.join(root, 'packages', dir, 'package.json');
    assert.ok(existsSync(packageFile), `missing packages/${dir}/package.json`);
    const p = readJson(packageFile);
    assert.equal(p.name, name);
    assert.equal(p.version, '0.1.0');
    assert.equal(p.private, true);
    assert.equal(p.type, 'module');
    assert.equal(p.engines.node, '>=22.18');
    assert.ok(existsSync(path.join(root, 'packages', dir, 'README.md')), `missing README for ${name}`);
    const deps = { ...(p.dependencies ?? {}), ...(p.devDependencies ?? {}) };
    if (dir === 'codec-yaml') {
      assert.equal(deps.yaml, '2.9.1', 'yaml must be pinned exact in the YAML codec');
    } else {
      assert.ok(!('yaml' in deps), `${name} must not depend on yaml`);
    }
  }

  const coreFiles = walkFiles(path.join(root, 'src')).filter((file) => file.endsWith('.ts'));
  for (const file of coreFiles) {
    const text = readFileSync(file, 'utf8');
    assert.equal(
      /@bitcode\/ui-json-codec|codec-jsonc|codec-yaml|codec-xml/.test(text),
      false,
      `${path.relative(root, file)} must not reference codec packages`,
    );
  }

  const lock = readJson(path.join(root, 'package-lock.json'));
  assert.equal(lock.packages['packages/codec-yaml'].dependencies.yaml, '2.9.1');
  assert.equal(
    existsSync(path.join(root, 'docs', 'playground', 'index.html')),
    true,
    'docs/playground/index.html must be committed',
  );
  assert.equal(
    existsSync(path.join(root, 'docs', 'playground', 'dist', 'docs', 'playground', 'src', 'main.js')),
    true,
    'docs/playground/dist must be committed and ready to serve',
  );
});

test('CI workflow runs on Node 24 with npm ci, validate:schema, typecheck, npm test and npm run conformance', () => {
  const ci = readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ci, /node-version: \[24\]/);
  assert.match(ci, /npm ci/);
  assert.match(ci, /npm run validate:schema/);
  assert.match(ci, /npm run typecheck/);
  assert.match(ci, /npm test/);
  assert.match(ci, /npm run conformance/);
});
