import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { runConformance } from '../../../src/conformance/index.ts';
import { createConformanceCodecs } from './codecs.ts';
import { findSchemaDir } from './schemas.ts';
import { usageError } from './diagnostics.ts';

export interface ConformanceCliOptions {
  manifest?: string;
  suites?: string[];
}

export interface ConformanceCliResult {
  exitCode: number;
  lines: string[];
  errorLines: string[];
}

function repoRoot(): string {
  return dirname(dirname(findSchemaDir()));
}

function loadJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

/** Runs the same reference conformance runner and output format as `scripts/run-conformance.mjs`. */
export async function runConformanceCli(options: ConformanceCliOptions = {}): Promise<ConformanceCliResult> {
  const root = repoRoot();
  const manifestRelative = options.manifest ?? 'conformance/manifest.json';
  const manifestPath = resolve(root, manifestRelative);
  const manifestDir = dirname(manifestPath);
  const manifest = loadJson(manifestPath);

  const schema = loadJson(resolve(root, 'schema/v1/conformance.schema.json'));
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validateManifestSchema = ajv.compile(schema as object);
  const validateFixtureSchema = ajv.compile(schema as object);

  const errorLines: string[] = [];
  const fixtures: Record<string, unknown> = {};
  const fixturePaths: Record<string, string> = {};
  if (Array.isArray((manifest as { suites?: unknown })?.suites)) {
    for (const suite of (manifest as { suites: unknown[] }).suites) {
      if (!Array.isArray((suite as { fixtures?: unknown })?.fixtures)) continue;
      for (const rel of (suite as { fixtures: unknown[] }).fixtures) {
        if (typeof rel !== 'string') continue;
        if (Object.hasOwn(fixturePaths, rel)) continue;
        const abs = resolve(manifestDir, rel);
        fixturePaths[rel] = abs;
        try {
          fixtures[rel] = loadJson(abs);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          errorLines.push(`Failed to load fixture ${rel}: ${message}`);
        }
      }
    }
  }

  const report = await runConformance(
    { manifest, fixtures },
    {
      ...(options.suites !== undefined ? { suites: options.suites } : {}),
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

  const lines: string[] = [];
  for (const suite of report.suites) {
    if (suite.status === 'skipped') {
      lines.push(`SKIP  ${suite.suite} (${suite.cases} cases skipped: ${suite.skippedCases.length})`);
    } else {
      lines.push(`PASS  ${suite.suite}: ${suite.passed}/${suite.cases} cases, ${suite.failed} failed`);
    }
  }
  if (report.fatal.length > 0) {
    lines.push('');
    lines.push('FATAL:');
    for (const message of report.fatal) lines.push(`  - ${message}`);
  }
  if (report.failures.length > 0) {
    lines.push('');
    lines.push('FAILURES:');
    for (const failure of report.failures) {
      lines.push(`  - ${failure.fixture} [${failure.caseId}]: ${failure.message}`);
    }
  }
  lines.push('');
  lines.push(
    `total: ${report.totalPassed} passed, ${report.totalFailed} failed, ${report.totalSkipped} skipped (${report.clock}, locale ${report.locale})`,
  );

  return { exitCode: report.ok ? 0 : 1, lines, errorLines };
}

export function parseConformanceArgs(argv: readonly string[]): ConformanceCliOptions {
  const options: ConformanceCliOptions = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (arg === '--manifest') {
      const value = argv[i + 1];
      if (typeof value !== 'string' || value.length === 0) {
        throw usageError('UI_CLI_USAGE', '--manifest requires a path.');
      }
      options.manifest = value;
      i += 1;
    } else if (arg === '--suite') {
      const value = argv[i + 1];
      if (typeof value !== 'string' || value.length === 0) {
        throw usageError('UI_CLI_USAGE', '--suite requires a suite name.');
      }
      options.suites = [...(options.suites ?? []), value];
      i += 1;
    } else {
      throw usageError('UI_CLI_USAGE', `Unknown argument for conformance: '${arg}'.`);
    }
  }
  return options;
}
