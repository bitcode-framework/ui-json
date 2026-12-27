#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CliError,
  formatDiagnosticsHuman,
  makeCliDiagnostic,
  usageError,
} from './diagnostics.ts';
import type { CliDiagnostic } from './diagnostics.ts';
import { runValidate } from './validate.ts';
import { runFormat } from './format.ts';
import { runManifestGenerate, runManifestCheck } from './manifest.ts';
import { runMigrate } from './migrate.ts';
import { parseCodecArgs, runCodecCommand } from './codec.ts';
import { parseConformanceArgs, runConformanceCli } from './conformance.ts';

type OptionSpec = 'boolean' | 'string' | 'repeatable';

interface ParsedArgs {
  options: Record<string, boolean | string | string[]>;
  positionals: string[];
  help: boolean;
}

const VERSION = (() => {
  try {
    const raw = readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

const ROOT_HELP = `ui-json ${VERSION} - ui-json v1 reference tooling

Usage: ui-json <command> [options]

Commands:
  validate <file...> [--kind <ui-json|logic|manifest|router|profile|render-plan|conformance>]
                       [--syntax <json|jsonc|yaml|xml>] [--profile <profile>] [--json]
                       [--workspace <file>]
  format <file...> [--check] [--write] [--syntax <json|jsonc|yaml|xml>]
                     [--input-syntax <json|jsonc|yaml|xml>] [--xml-root <root>]
                     [--json] [--workspace <file>]
  manifest generate --source <contract.ts> --config <metadata.json>
                      [--out <manifest.json>] [--document <doc.json>] [--stdout]
  manifest check --manifest <manifest.json> [--source <contract.ts>] [--config <metadata.json>]
                   [--document <doc.json>] [--base <ref>]
  migrate --from <v0|v1> --to v1 [--write] [--json] <file...>
  codec decode --syntax <jsonc|yaml|xml> [--in <file>] [--out <file>]
  codec encode --syntax <jsonc|yaml|xml> [--in <file>] [--out <file>] [--xml-root <root>]
  conformance [--manifest <path>] [--suite <name>]...

Options:
  -h, --help     Show help
  --version      Show version
`;

const VALIDATE_HELP = `Usage: ui-json validate <file...> [options]

Decode authoring text (JSON/JSONC/YAML/UI-XML), validate it against the v1
JSON Schema (draft 2020-12) and Layer 2 semantics.

Options:
  --kind <kind>       One of: ui-json, logic, manifest, router, profile, render-plan, conformance
                        (inferred deterministically from the document shape when omitted)
  --syntax <syntax>   One of: json, jsonc, yaml, xml (inferred from extension when omitted)
  --profile <profile> Profile id used to validate profile-typed positions
  --json                Emit the diagnostics as a JSON array on stdout
  --workspace <file>  Explicit ui-json.workspace.json path
  -h, --help           Show help

Exit codes: 0 no error diagnostics; 1 diagnostic errors; 2 usage/config error.
`;

const FORMAT_HELP = `Usage: ui-json format <file...> [options]

Decode, canonicalize expression text to canonical ASTs and emit canonical JSON
(or canonical YAML/UI-XML with --syntax).

Options:
  --check                 Do not write; exit non-zero when the file is not canonical
  --write                 Write formatted output in-place
  --syntax <syntax>      Output syntax: json (default), jsonc, yaml, xml
  --input-syntax <syntax> Input syntax override: json, jsonc, yaml, xml
  --xml-root <root>      UI-XML root element for --syntax xml (default ui-document)
  --json                   Emit diagnostics as a JSON array on stderr
  --workspace <file>     Explicit ui-json.workspace.json path
  -h, --help              Show help

Exit codes: 0 formatted; 1 diagnostic errors or --check diff; 2 usage/config error.
`;

const MANIFEST_HELP = `Usage: ui-json manifest <generate|check> [options]

manifest generate --source <contract.ts> --config <metadata.json>
                    [--out <manifest.json>] [--document <doc.json>] [--stdout]
  Generate a canonical component manifest from a .contract.ts interface and a
  metadata config. --out and/or --stdout is required.

manifest check --manifest <manifest.json> [--source <contract.ts>] [--config <metadata.json>]
                 [--document <doc.json>] [--base <ref>]
  Validate a committed manifest and, when --source is given, detect drift
  (UI_MANIFEST_DRIFT). With --base, run the semver guard
  (UI_VERSION_BUMP_REQUIRED / UI_VERSION_INCOMPATIBLE).

Diagnostics are emitted as a JSON array on stderr. Exit codes: 0 ok; 1 diagnostics; 2 usage error.
`;

const MIGRATE_HELP = `Usage: ui-json migrate --from <v0|v1> --to v1 [--write] [--json] <file...>

Deterministically migrate a pre-release v0 document to the v1 document surface.
Ambiguous changes are reported and block --write.

Options:
  --from <edition>  Source edition: v0 or v1
  --to <edition>    Target edition: v1 (required)
  --write             Write migrated output in-place (only when zero ambiguous changes)
  --json              Emit diagnostics as a JSON array on stderr
  -h, --help         Show help

Exit codes: 0 migrated; 1 diagnostics/ambiguous changes; 2 usage error.
`;

const CODEC_HELP = `Usage: ui-json codec <decode|encode> --syntax <jsonc|yaml|xml> [options]

codec decode --syntax <jsonc|yaml|xml> [--in <file>] [--out <file>]
  Decode authoring text into canonical JSON. Reads stdin when --in is omitted.

codec encode --syntax <jsonc|yaml|xml> [--in <file>] [--out <file>] [--xml-root <root>]
  Encode canonical JSON into canonical codec text. Reads stdin when --in is omitted.

Options:
  --syntax <syntax>   Codec syntax: jsonc, yaml, xml
  --in <file>          Input file (default: stdin)
  --out <file>        Output file (default: stdout)
  --xml-root <root>   UI-XML root element for encode
                        (ui-document, ui-logic, ui-router, ui-manifest, ui-profile)
  -h, --help           Show help

Exit codes: 0 ok; 1 codec/IO diagnostic; 2 usage error.
`;

const CONFORMANCE_HELP = `Usage: ui-json conformance [--manifest <path>] [--suite <name>]...

Run the reference conformance runner (12 core suites plus the codec suite via
injected codec implementations) with output identical to scripts/run-conformance.mjs.

Options:
  --manifest <path>  Conformance manifest path (default conformance/manifest.json)
  --suite <name>     Run only the named suite (repeatable)
  -h, --help         Show help

Exit codes: 0 all suites passed; 1 failure or fatal error; 2 usage error.
`;

function parseArgs(argv: readonly string[], spec: Record<string, OptionSpec>): ParsedArgs {
  const options: Record<string, boolean | string | string[]> = {};
  const positionals: string[] = [];
  let help = false;
  let endOfOptions = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (endOfOptions) {
      positionals.push(arg);
      continue;
    }
    if (arg === '--') {
      endOfOptions = true;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (!arg.startsWith('-') || arg === '-') {
      positionals.push(arg);
      continue;
    }
    if (!arg.startsWith('--')) {
      throw usageError('UI_CLI_USAGE', `Unknown option '${arg}'.`);
    }
    const eq = arg.indexOf('=');
    const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    const inline = eq === -1 ? undefined : arg.slice(eq + 1);
    const kind = spec[key];
    if (kind === undefined) {
      throw usageError('UI_CLI_USAGE', `Unknown option '--${key}'.`);
    }
    if (kind === 'boolean') {
      if (inline !== undefined) {
        throw usageError('UI_CLI_USAGE', `Option '--${key}' does not take a value.`);
      }
      options[key] = true;
      continue;
    }
    const value = inline !== undefined ? inline : argv[i + 1];
    if (inline === undefined) i += 1;
    if (typeof value !== 'string' || value.length === 0) {
      throw usageError('UI_CLI_USAGE', `Option '--${key}' requires a value.`);
    }
    if (kind === 'repeatable') {
      const existing = options[key];
      options[key] = Array.isArray(existing) ? [...existing, value] : [value];
    } else {
      options[key] = value;
    }
  }
  return { options, positionals, help };
}

function optionString(parsed: ParsedArgs, key: string): string | undefined {
  const value = parsed.options[key];
  return typeof value === 'string' ? value : undefined;
}

function optionBoolean(parsed: ParsedArgs, key: string): boolean {
  return parsed.options[key] === true;
}

function writeDiagnostics(
  diagnostics: readonly CliDiagnostic[],
  json: boolean,
  stream: NodeJS.WritableStream,
): void {
  if (diagnostics.length === 0) return;
  if (json) {
    stream.write(`${JSON.stringify(diagnostics, null, 2)}\n`);
  } else {
    stream.write(formatDiagnosticsHuman(diagnostics));
  }
}

async function runValidateCommand(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    kind: 'string',
    syntax: 'string',
    profile: 'string',
    json: 'boolean',
    workspace: 'string',
  });
  if (parsed.help) {
    process.stdout.write(VALIDATE_HELP);
    return 0;
  }
  const kind = optionString(parsed, 'kind');
  const syntax = optionString(parsed, 'syntax');
  const profile = optionString(parsed, 'profile');
  const workspace = optionString(parsed, 'workspace');
  const json = optionBoolean(parsed, 'json');
  const result = runValidate({
    files: parsed.positionals,
    ...(kind !== undefined ? { kind } : {}),
    ...(syntax !== undefined ? { syntax } : {}),
    ...(profile !== undefined ? { profile } : {}),
    ...(workspace !== undefined ? { workspace } : {}),
  });
  writeDiagnostics(result.diagnostics, json, process.stdout);
  return result.exitCode;
}

async function runFormatCommand(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    check: 'boolean',
    write: 'boolean',
    syntax: 'string',
    'input-syntax': 'string',
    'xml-root': 'string',
    json: 'boolean',
    workspace: 'string',
  });
  if (parsed.help) {
    process.stdout.write(FORMAT_HELP);
    return 0;
  }
  const syntax = optionString(parsed, 'syntax');
  const inputSyntax = optionString(parsed, 'input-syntax');
  const xmlRoot = optionString(parsed, 'xml-root');
  const workspace = optionString(parsed, 'workspace');
  const result = runFormat({
    files: parsed.positionals,
    ...(optionBoolean(parsed, 'check') ? { check: true } : {}),
    ...(optionBoolean(parsed, 'write') ? { write: true } : {}),
    ...(syntax !== undefined ? { syntax } : {}),
    ...(inputSyntax !== undefined ? { inputSyntax } : {}),
    ...(xmlRoot !== undefined ? { xmlRoot } : {}),
    ...(workspace !== undefined ? { workspace } : {}),
  });
  if (result.outputs.length > 0) {
    process.stdout.write(result.outputs.join(''));
  }
  writeDiagnostics(result.diagnostics, optionBoolean(parsed, 'json'), process.stderr);
  return result.exitCode;
}

async function runManifestCommand(argv: readonly string[]): Promise<number> {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(MANIFEST_HELP);
    return argv.length === 0 ? 2 : 0;
  }
  const action = argv[0] as string;
  const rest = argv.slice(1);
  if (action === 'generate') {
    const parsed = parseArgs(rest, {
      source: 'string',
      config: 'string',
      out: 'string',
      document: 'string',
      stdout: 'boolean',
      workspace: 'string',
    });
    if (parsed.help) {
      process.stdout.write(MANIFEST_HELP);
      return 0;
    }
    if (parsed.positionals.length > 0) {
      throw usageError('UI_CLI_USAGE', `Unexpected positional argument '${parsed.positionals[0]}' for manifest generate.`);
    }
    const source = optionString(parsed, 'source');
    const config = optionString(parsed, 'config');
    const out = optionString(parsed, 'out');
    const document = optionString(parsed, 'document');
    const workspace = optionString(parsed, 'workspace');
    const result = runManifestGenerate({
      source: source ?? '',
      config: config ?? '',
      ...(out !== undefined ? { out } : {}),
      ...(document !== undefined ? { document } : {}),
      ...(optionBoolean(parsed, 'stdout') ? { stdout: true } : {}),
      ...(workspace !== undefined ? { workspace } : {}),
    });
    if (result.exitCode === 0 && optionBoolean(parsed, 'stdout')) {
      process.stdout.write(result.text);
    }
    writeDiagnostics(result.diagnostics, true, process.stderr);
    return result.exitCode;
  }
  if (action === 'check') {
    const parsed = parseArgs(rest, {
      manifest: 'string',
      source: 'string',
      config: 'string',
      document: 'string',
      base: 'string',
      workspace: 'string',
    });
    if (parsed.help) {
      process.stdout.write(MANIFEST_HELP);
      return 0;
    }
    if (parsed.positionals.length > 0) {
      throw usageError('UI_CLI_USAGE', `Unexpected positional argument '${parsed.positionals[0]}' for manifest check.`);
    }
    const manifest = optionString(parsed, 'manifest');
    const source = optionString(parsed, 'source');
    const config = optionString(parsed, 'config');
    const document = optionString(parsed, 'document');
    const base = optionString(parsed, 'base');
    const workspace = optionString(parsed, 'workspace');
    const result = runManifestCheck({
      manifest: manifest ?? '',
      ...(source !== undefined ? { source } : {}),
      ...(config !== undefined ? { config } : {}),
      ...(document !== undefined ? { document } : {}),
      ...(base !== undefined ? { base } : {}),
      ...(workspace !== undefined ? { workspace } : {}),
    });
    writeDiagnostics(result.diagnostics, true, process.stderr);
    return result.exitCode;
  }
  throw usageError('UI_CLI_USAGE', `Unknown manifest subcommand '${action}'. Expected 'generate' or 'check'.`);
}

async function runMigrateCommand(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    from: 'string',
    to: 'string',
    write: 'boolean',
    json: 'boolean',
  });
  if (parsed.help) {
    process.stdout.write(MIGRATE_HELP);
    return 0;
  }
  const from = optionString(parsed, 'from');
  const to = optionString(parsed, 'to');
  if (from === undefined) {
    throw usageError('UI_CLI_USAGE', 'migrate requires --from <v0|v1>.');
  }
  if (to === undefined) {
    throw usageError('UI_CLI_USAGE', 'migrate requires --to v1.');
  }
  const result = runMigrate({
    from,
    to,
    ...(optionBoolean(parsed, 'write') ? { write: true } : {}),
    files: parsed.positionals,
  });
  if (!optionBoolean(parsed, 'write') && result.outputs.length > 0) {
    process.stdout.write(result.outputs.join(''));
  }
  writeDiagnostics(result.diagnostics, optionBoolean(parsed, 'json'), process.stderr);
  return result.exitCode;
}

async function runCodecSubcommand(argv: readonly string[]): Promise<number> {
  if (argv.length === 0) {
    throw usageError('UI_CLI_USAGE', 'codec requires an action: decode or encode.');
  }
  const action = argv[0] as string;
  if (action === '--help' || action === '-h') {
    process.stdout.write(CODEC_HELP);
    return 0;
  }
  const rest = argv.slice(1);
  if (rest.includes('--help') || rest.includes('-h')) {
    process.stdout.write(CODEC_HELP);
    return 0;
  }
  const options = parseCodecArgs(action, rest);
  const result = runCodecCommand(options);
  if (result.output !== undefined) process.stdout.write(result.output);
  writeDiagnostics(result.diagnostics, false, process.stderr);
  return result.exitCode;
}

async function runConformanceCommand(argv: readonly string[]): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(CONFORMANCE_HELP);
    return 0;
  }
  const options = parseConformanceArgs(argv);
  const result = await runConformanceCli(options);
  for (const line of result.errorLines) process.stderr.write(`${line}\n`);
  process.stdout.write(`${result.lines.join('\n')}\n`);
  return result.exitCode;
}

/** Runs the CLI with an argv array (excluding node and script) and returns the exit code. */
export async function runCli(argv: readonly string[]): Promise<number> {
  try {
    if (argv.length === 0) {
      process.stdout.write(ROOT_HELP);
      return 0;
    }
    const first = argv[0] as string;
    if (first === '--help' || first === '-h') {
      process.stdout.write(ROOT_HELP);
      return 0;
    }
    if (first === '--version') {
      process.stdout.write(`${VERSION}\n`);
      return 0;
    }
    const rest = argv.slice(1);
    switch (first) {
      case 'validate':
        return await runValidateCommand(rest);
      case 'format':
        return await runFormatCommand(rest);
      case 'manifest':
        return await runManifestCommand(rest);
      case 'migrate':
        return await runMigrateCommand(rest);
      case 'codec':
        return await runCodecSubcommand(rest);
      case 'conformance':
        return await runConformanceCommand(rest);
      default:
        throw usageError('UI_CLI_USAGE', `Unknown command '${first}'. Run 'ui-json --help'.`);
    }
  } catch (error) {
    if (error instanceof CliError) {
      process.stderr.write(formatDiagnosticsHuman(error.diagnostics));
      return error.exitCode;
    }
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(formatDiagnosticsHuman([makeCliDiagnostic('UI_CLI_ERROR', message)]));
    return 1;
  }
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href) {
  const code = await runCli(process.argv.slice(2));
  if (code !== 0) process.exitCode = code;
}
