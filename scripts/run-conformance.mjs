import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { runConformance } from '../src/conformance/index.ts';
import { createConformanceCodecs } from '../packages/cli/src/codecs.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const options = { manifest: 'conformance/manifest.json', suites: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--manifest') {
      const value = argv[i + 1];
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error('--manifest requires a path');
      }
      options.manifest = value;
      i += 1;
    } else if (arg === '--suite') {
      const value = argv[i + 1];
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error('--suite requires a suite name');
      }
      if (options.suites === undefined) options.suites = [];
      options.suites.push(value);
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/run-conformance.mjs [--manifest <path>] [--suite <name>]...');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifestPath = resolve(repoRoot, args.manifest);
  const manifestDir = dirname(manifestPath);
  const manifest = loadJson(manifestPath);

  const schema = loadJson(resolve(repoRoot, 'schema/v1/conformance.schema.json'));
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validateManifestSchema = ajv.compile(schema);
  const validateFixtureSchema = ajv.compile(schema);

  const fixtures = {};
  const fixturePaths = {};
  if (Array.isArray(manifest?.suites)) {
    for (const suite of manifest.suites) {
      if (!Array.isArray(suite?.fixtures)) continue;
      for (const rel of suite.fixtures) {
        if (typeof rel !== 'string') continue;
        if (Object.hasOwn(fixturePaths, rel)) continue;
        const abs = resolve(manifestDir, rel);
        fixturePaths[rel] = abs;
        try {
          fixtures[rel] = loadJson(abs);
        } catch (error) {
          // Leave fixture missing so the runner reports a fatal error.
          const message = error instanceof Error ? error.message : String(error);
          console.error(`Failed to load fixture ${rel}: ${message}`);
        }
      }
    }
  }

  const report = await runConformance(
    { manifest, fixtures },
    {
      suites: args.suites,
      codecs: createConformanceCodecs(),
      validateManifest: (value) => {
        if (validateManifestSchema(value)) return null;
        return (validateManifestSchema.errors ?? []).map(
          (err) => `${err.instancePath || '/'} ${err.message ?? 'is invalid'}`,
        );
      },
      validateFixture: (rel, fixture) => {
        if (validateFixtureSchema(fixture)) return null;
        return (validateFixtureSchema.errors ?? []).map(
          (err) => `${rel}${err.instancePath || '/'} ${err.message ?? 'is invalid'}`,
        );
      },
    },
  );

  for (const suite of report.suites) {
    if (suite.status === 'skipped') {
      console.log(
        `SKIP  ${suite.suite} (${suite.cases} cases skipped: ${suite.skippedCases.length})`,
      );
    } else {
      console.log(
        `PASS  ${suite.suite}: ${suite.passed}/${suite.cases} cases, ${suite.failed} failed`,
      );
    }
  }
  if (report.fatal.length > 0) {
    console.log('');
    console.log('FATAL:');
    for (const message of report.fatal) console.log(`  - ${message}`);
  }
  if (report.failures.length > 0) {
    console.log('');
    console.log('FAILURES:');
    for (const failure of report.failures) {
      console.log(`  - ${failure.fixture} [${failure.caseId}]: ${failure.message}`);
    }
  }
  console.log('');
  console.log(
    `total: ${report.totalPassed} passed, ${report.totalFailed} failed, ${report.totalSkipped} skipped (${report.clock}, locale ${report.locale})`,
  );

  if (!report.ok) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
