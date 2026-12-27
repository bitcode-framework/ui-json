import { extname } from 'node:path';
import { isCodecError, decodeJson, decodeJsonc } from '../../codec-jsonc/src/index.ts';
import type { CodecError } from '../../codec-jsonc/src/index.ts';
import { decodeYaml } from '../../codec-yaml/src/index.ts';
import { decodeUiXml } from '../../codec-xml/src/index.ts';
import { makeCliDiagnostic, usageError } from './diagnostics.ts';
import type { CliDiagnostic } from './diagnostics.ts';

export const AUTHORING_SYNTAXES = ['json', 'jsonc', 'yaml', 'xml'] as const;
export type AuthoringSyntax = (typeof AUTHORING_SYNTAXES)[number];

export function isAuthoringSyntax(value: string): value is AuthoringSyntax {
  return (AUTHORING_SYNTAXES as readonly string[]).includes(value);
}

export function syntaxFromExtension(file: string): AuthoringSyntax | null {
  const ext = extname(file).toLowerCase();
  if (ext === '.json') return 'json';
  if (ext === '.jsonc') return 'jsonc';
  if (ext === '.yaml' || ext === '.yml') return 'yaml';
  if (ext === '.xml') return 'xml';
  return null;
}

export function resolveAuthoringSyntax(file: string | undefined, explicit?: string): AuthoringSyntax {
  if (explicit !== undefined) {
    if (!isAuthoringSyntax(explicit)) {
      throw usageError(
        'UI_CLI_USAGE',
        `Unsupported syntax '${explicit}'. Expected one of: ${AUTHORING_SYNTAXES.join(', ')}.`,
      );
    }
    return explicit;
  }
  if (file !== undefined) {
    const inferred = syntaxFromExtension(file);
    if (inferred !== null) return inferred;
  }
  throw usageError(
    'UI_CLI_SYNTAX_UNKNOWN',
    `Cannot infer syntax${file !== undefined ? ` from '${file}'` : ''}; pass --syntax <${AUTHORING_SYNTAXES.join('|')}>.`,
  );
}

export function decodeAuthoringText(syntax: AuthoringSyntax, text: string): unknown {
  switch (syntax) {
    case 'json':
      return decodeJson(text);
    case 'jsonc':
      return decodeJsonc(text);
    case 'yaml':
      return decodeYaml(text);
    case 'xml':
      return decodeUiXml(text);
  }
}

export function codecErrorToDiagnostic(error: CodecError, file?: string): CliDiagnostic {
  return makeCliDiagnostic(error.code, error.message, {
    ...(file !== undefined ? { file } : {}),
    ...(error.line !== undefined ? { line: error.line } : {}),
    ...(error.column !== undefined ? { column: error.column } : {}),
    ...(error.path !== undefined ? { path: error.path } : {}),
  });
}

export function decodeFileText(text: string, syntax: AuthoringSyntax, file?: string): {
  value?: unknown;
  diagnostics: CliDiagnostic[];
} {
  try {
    return { value: decodeAuthoringText(syntax, text), diagnostics: [] };
  } catch (error) {
    if (isCodecError(error)) {
      return { diagnostics: [codecErrorToDiagnostic(error, file)] };
    }
    const message = error instanceof Error ? error.message : String(error);
    return {
      diagnostics: [makeCliDiagnostic('CODEC_JSON_INVALID', message, file !== undefined ? { file } : {})],
    };
  }
}
