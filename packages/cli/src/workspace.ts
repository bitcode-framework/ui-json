import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { decodeJsonc } from '../../codec-jsonc/src/index.ts';
import { CliError, isPlainObject, makeCliDiagnostic } from './diagnostics.ts';

export const WORKSPACE_FILE_NAME = 'ui-json.workspace.json';

export interface WorkspaceConfig {
  /** Absolute path of the workspace file, when one was found. */
  file?: string;
  /** Directory containing the workspace file (project root for relative config paths). */
  dir?: string;
  edition: string;
  schemaDir?: string;
  formatter: { indent: number; sortKeys: boolean };
  codegen: { outDir: string };
  raw: Record<string, unknown>;
}

export interface LoadWorkspaceOptions {
  workspace?: string;
  startDir?: string;
}

const ENVELOPE_TOP_FIELDS = new Set(['uiJson']);
const ENVELOPE_FIELDS = new Set(['edition', 'schemaDir', 'formatter', 'codegen']);
const FORMATTER_FIELDS = new Set(['indent', 'sortKeys']);
const CODEGEN_FIELDS = new Set(['outDir']);

function findWorkspaceFile(startDir: string): string | null {
  let current = resolve(startDir);
  for (;;) {
    const candidate = join(current, WORKSPACE_FILE_NAME);
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function envelopeInvalid(message: string, file?: string): CliError {
  return new CliError(
    [makeCliDiagnostic('UI_TOOLING_ENVELOPE_INVALID', message, file !== undefined ? { file } : {})],
    2,
  );
}

/** Loads and validates the optional `ui-json.workspace.json` tooling envelope. */
export function loadWorkspace(options: LoadWorkspaceOptions = {}): WorkspaceConfig | null {
  let file: string | null;
  if (options.workspace !== undefined) {
    file = resolve(options.workspace);
    if (!existsSync(file)) {
      throw new CliError(
        [makeCliDiagnostic('UI_CLI_IO', `Workspace file '${options.workspace}' does not exist.`, { file })],
        2,
      );
    }
  } else {
    file = findWorkspaceFile(options.startDir ?? process.cwd());
  }
  if (file === null) return null;

  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError([makeCliDiagnostic('UI_CLI_IO', `Cannot read workspace file: ${message}`, { file })], 2);
  }

  let parsed: unknown;
  try {
    parsed = decodeJsonc(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw envelopeInvalid(`Workspace envelope is not valid JSON: ${message}`, file);
  }
  if (!isPlainObject(parsed)) {
    throw envelopeInvalid('Workspace envelope must be a JSON object.', file);
  }
  for (const key of Object.keys(parsed)) {
    if (!ENVELOPE_TOP_FIELDS.has(key)) {
      throw envelopeInvalid(`Unknown workspace envelope field '${key}'.`, file);
    }
  }
  const uiJson = parsed.uiJson;
  if (!isPlainObject(uiJson)) {
    throw envelopeInvalid("Workspace envelope requires an object field 'uiJson'.", file);
  }
  if (!Object.hasOwn(uiJson, 'edition')) {
    throw envelopeInvalid("Workspace envelope requires 'uiJson.edition'.", file);
  }
  if (typeof uiJson.edition !== 'string' || uiJson.edition.length === 0) {
    throw envelopeInvalid("'uiJson.edition' must be a non-empty string.", file);
  }
  if (uiJson.edition !== 'v1') {
    throw new CliError(
      [
        makeCliDiagnostic(
          'UI_EDITION_UNSUPPORTED',
          `Workspace edition '${uiJson.edition}' is not supported; this tooling implements edition 'v1'.`,
          { file, path: 'uiJson.edition' },
        ),
      ],
      2,
    );
  }
  for (const key of Object.keys(uiJson)) {
    if (!ENVELOPE_FIELDS.has(key)) {
      throw envelopeInvalid(`Unknown field 'uiJson.${key}'.`, file);
    }
  }

  let schemaDir: string | undefined;
  if (Object.hasOwn(uiJson, 'schemaDir')) {
    if (typeof uiJson.schemaDir !== 'string' || uiJson.schemaDir.length === 0) {
      throw envelopeInvalid("'uiJson.schemaDir' must be a non-empty string.", file);
    }
    schemaDir = isAbsolute(uiJson.schemaDir) ? uiJson.schemaDir : resolve(dirname(file), uiJson.schemaDir);
  }

  const formatter = { indent: 2, sortKeys: true };
  if (Object.hasOwn(uiJson, 'formatter')) {
    const raw = uiJson.formatter;
    if (!isPlainObject(raw)) {
      throw envelopeInvalid("'uiJson.formatter' must be an object.", file);
    }
    for (const key of Object.keys(raw)) {
      if (!FORMATTER_FIELDS.has(key)) {
        throw envelopeInvalid(`Unknown field 'uiJson.formatter.${key}'.`, file);
      }
    }
    if (Object.hasOwn(raw, 'indent')) {
      if (raw.indent !== 2) {
        throw envelopeInvalid(
          "'uiJson.formatter.indent' must be 2: canonical JSON is fixed to 2-space indentation.",
          file,
        );
      }
      formatter.indent = 2;
    }
    if (Object.hasOwn(raw, 'sortKeys')) {
      if (raw.sortKeys !== true) {
        throw envelopeInvalid(
          "'uiJson.formatter.sortKeys' must be true: canonical JSON sorts keys by UTF-16 code units.",
          file,
        );
      }
      formatter.sortKeys = true;
    }
  }

  const codegen = { outDir: 'src/generated/ui' };
  if (Object.hasOwn(uiJson, 'codegen')) {
    const raw = uiJson.codegen;
    if (!isPlainObject(raw)) {
      throw envelopeInvalid("'uiJson.codegen' must be an object.", file);
    }
    for (const key of Object.keys(raw)) {
      if (!CODEGEN_FIELDS.has(key)) {
        throw envelopeInvalid(`Unknown field 'uiJson.codegen.${key}'.`, file);
      }
    }
    if (Object.hasOwn(raw, 'outDir')) {
      if (typeof raw.outDir !== 'string' || raw.outDir.length === 0) {
        throw envelopeInvalid("'uiJson.codegen.outDir' must be a non-empty string.", file);
      }
      codegen.outDir = raw.outDir;
    }
  }

  return {
    file,
    dir: dirname(file),
    edition: 'v1',
    ...(schemaDir !== undefined ? { schemaDir } : {}),
    formatter,
    codegen,
    raw: uiJson,
  };
}
