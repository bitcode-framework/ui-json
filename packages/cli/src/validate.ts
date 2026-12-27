import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CliError,
  hasErrors,
  makeCliDiagnostic,
  usageError,
} from './diagnostics.ts';
import type { CliDiagnostic } from './diagnostics.ts';
import { loadSchemaValidators, isValidationKind, VALIDATION_KINDS } from './schemas.ts';
import type { ValidationKind } from './schemas.ts';
import { decodeFileText, resolveAuthoringSyntax } from './syntax.ts';
import type { AuthoringSyntax } from './syntax.ts';
import { loadWorkspace } from './workspace.ts';
import type { WorkspaceConfig } from './workspace.ts';
import { validateDecodedValue } from './validate-core.ts';
import type { ValidateFileResult } from './validate-core.ts';

export { inferKind, layer2Diagnostics, validateDecodedValue } from './validate-core.ts';
export type { KindInference, ValidateFileResult } from './validate-core.ts';

export interface ValidateOptions {
  files: string[];
  kind?: string;
  syntax?: string;
  profile?: string;
  json?: boolean;
  workspace?: string;
}

export function runValidate(options: ValidateOptions): {
  results: ValidateFileResult[];
  diagnostics: CliDiagnostic[];
  exitCode: number;
} {
  if (options.files.length === 0) {
    throw usageError('UI_CLI_USAGE', 'validate requires at least one file argument.');
  }
  let requestedKind: ValidationKind | undefined;
  if (options.kind !== undefined) {
    if (!isValidationKind(options.kind)) {
      throw usageError(
        'UI_CLI_USAGE',
        `Unsupported --kind '${options.kind}'. Expected one of: ${VALIDATION_KINDS.join(', ')}.`,
      );
    }
    requestedKind = options.kind;
  }
  const workspace: WorkspaceConfig | null = loadWorkspace(
    options.workspace !== undefined ? { workspace: options.workspace } : {},
  );
  const validators = loadSchemaValidators(workspace?.schemaDir);

  const results: ValidateFileResult[] = [];
  const all: CliDiagnostic[] = [];
  for (const file of options.files) {
    const absolute = resolve(file);
    let text: string;
    try {
      text = readFileSync(absolute, 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const diagnostic = makeCliDiagnostic('UI_CLI_IO', `Cannot read file: ${message}`, { file });
      results.push({ file, kind: null, diagnostics: [diagnostic] });
      all.push(diagnostic);
      continue;
    }
    let syntax: AuthoringSyntax;
    try {
      syntax = resolveAuthoringSyntax(file, options.syntax);
    } catch (error) {
      if (error instanceof CliError) {
        const diagnostic = error.diagnostics[0] ?? makeCliDiagnostic('UI_CLI_SYNTAX_UNKNOWN', error.message);
        const withFile = { ...diagnostic, file };
        results.push({ file, kind: null, diagnostics: [withFile] });
        all.push(withFile);
        continue;
      }
      throw error;
    }
    const decoded = decodeFileText(text, syntax, file);
    if (decoded.diagnostics.length > 0) {
      results.push({ file, kind: null, diagnostics: decoded.diagnostics });
      all.push(...decoded.diagnostics);
      continue;
    }
    const result = validateDecodedValue(decoded.value, {
      ...(requestedKind !== undefined ? { kind: requestedKind } : {}),
      ...(options.profile !== undefined ? { profile: options.profile } : {}),
      file,
      validators,
    });
    results.push(result);
    all.push(...result.diagnostics);
  }
  return { results, diagnostics: all, exitCode: hasErrors(all) ? 1 : 0 };
}
