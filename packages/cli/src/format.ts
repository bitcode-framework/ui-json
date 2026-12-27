import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CodecError, encodeJson } from '../../codec-jsonc/src/index.ts';
import { encodeYaml } from '../../codec-yaml/src/index.ts';
import { encodeUiXml } from '../../codec-xml/src/index.ts';
import { UI_XML_ROOTS } from '../../codec-xml/src/decode.ts';
import { canonicalizeExpressions, sortKeysDeep } from './canonicalize.ts';
import { hasErrors, makeCliDiagnostic, usageError } from './diagnostics.ts';
import type { CliDiagnostic } from './diagnostics.ts';
import { codecErrorToDiagnostic, decodeFileText, syntaxFromExtension } from './syntax.ts';
import type { AuthoringSyntax } from './syntax.ts';
import { loadWorkspace } from './workspace.ts';

export const FORMAT_OUTPUT_SYNTAXES = ['json', 'jsonc', 'yaml', 'xml'] as const;
export type FormatOutputSyntax = (typeof FORMAT_OUTPUT_SYNTAXES)[number];

export interface FormatOptions {
  files: string[];
  check?: boolean;
  write?: boolean;
  syntax?: string;
  inputSyntax?: string;
  xmlRoot?: string;
  json?: boolean;
  workspace?: string;
}

export interface FormatFileResult {
  file: string;
  changed: boolean;
  output?: string;
  diagnostics: CliDiagnostic[];
}

export interface FormatRunResult {
  results: FormatFileResult[];
  diagnostics: CliDiagnostic[];
  exitCode: number;
  /** Formatted texts for files that succeeded when neither `--write` nor `--check` is set. */
  outputs: string[];
}

function isOutputSyntax(value: string): value is FormatOutputSyntax {
  return (FORMAT_OUTPUT_SYNTAXES as readonly string[]).includes(value);
}

function isInputSyntax(value: string): value is AuthoringSyntax {
  return value === 'json' || value === 'jsonc' || value === 'yaml' || value === 'xml';
}

function encodeFormatted(
  value: unknown,
  syntax: FormatOutputSyntax,
  xmlRoot: string,
): string {
  if (syntax === 'yaml') return encodeYaml(value);
  if (syntax === 'xml') return encodeUiXml(sortKeysDeep(value), { root: xmlRoot as (typeof UI_XML_ROOTS)[number] });
  return encodeJson(value);
}

export function runFormat(options: FormatOptions): FormatRunResult {
  if (options.files.length === 0) {
    throw usageError('UI_CLI_USAGE', 'format requires at least one file argument.');
  }
  if (options.check === true && options.write === true) {
    throw usageError('UI_CLI_USAGE', '--check and --write cannot be combined.');
  }
  const outputSyntax: FormatOutputSyntax =
    options.syntax === undefined ? 'json' : isOutputSyntax(options.syntax) ? options.syntax : (() => {
      throw usageError(
        'UI_CLI_USAGE',
        `Unsupported --syntax '${options.syntax}'. Expected one of: ${FORMAT_OUTPUT_SYNTAXES.join(', ')}.`,
      );
    })();
  if (options.inputSyntax !== undefined && !isInputSyntax(options.inputSyntax)) {
    throw usageError(
      'UI_CLI_USAGE',
      `Unsupported --input-syntax '${options.inputSyntax}'. Expected one of: json, jsonc, yaml, xml.`,
    );
  }
  const xmlRoot = options.xmlRoot ?? 'ui-document';
  if (!(UI_XML_ROOTS as readonly string[]).includes(xmlRoot)) {
    throw usageError(
      'UI_CLI_USAGE',
      `Unsupported --xml-root '${xmlRoot}'. Expected one of: ${UI_XML_ROOTS.join(', ')}.`,
    );
  }

  loadWorkspace(options.workspace !== undefined ? { workspace: options.workspace } : {});

  const results: FormatFileResult[] = [];
  const all: CliDiagnostic[] = [];
  const outputs: string[] = [];

  for (const file of options.files) {
    const absolute = resolve(file);
    let text: string;
    try {
      text = readFileSync(absolute, 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const diagnostic = makeCliDiagnostic('UI_CLI_IO', `Cannot read file: ${message}`, { file });
      results.push({ file, changed: false, diagnostics: [diagnostic] });
      all.push(diagnostic);
      continue;
    }

    const inputSyntax: AuthoringSyntax | null =
      options.inputSyntax !== undefined
        ? options.inputSyntax
        : syntaxFromExtension(file);
    if (inputSyntax === null) {
      const diagnostic = makeCliDiagnostic(
        'UI_CLI_SYNTAX_UNKNOWN',
        `Cannot infer input syntax from '${file}'; pass --input-syntax <json|jsonc|yaml|xml>.`,
        { file },
      );
      results.push({ file, changed: false, diagnostics: [diagnostic] });
      all.push(diagnostic);
      continue;
    }

    const decoded = decodeFileText(text, inputSyntax, file);
    if (decoded.diagnostics.length > 0) {
      results.push({ file, changed: false, diagnostics: decoded.diagnostics });
      all.push(...decoded.diagnostics);
      continue;
    }

    const canonical = canonicalizeExpressions(decoded.value);
    if (hasErrors(canonical.diagnostics)) {
      const diagnostics = canonical.diagnostics.map((diagnostic) => ({ ...diagnostic, file }));
      results.push({ file, changed: false, diagnostics });
      all.push(...diagnostics);
      continue;
    }

    let output: string;
    try {
      output = encodeFormatted(canonical.value, outputSyntax, xmlRoot);
    } catch (error) {
      const diagnostic =
        error instanceof CodecError
          ? codecErrorToDiagnostic(error, file)
          : makeCliDiagnostic('CODEC_JSON_INVALID', error instanceof Error ? error.message : String(error), {
              file,
            });
      results.push({ file, changed: false, diagnostics: [diagnostic] });
      all.push(diagnostic);
      continue;
    }

    const changed = output !== text;
    const diagnostics: CliDiagnostic[] = [...canonical.diagnostics.map((diagnostic) => ({ ...diagnostic, file }))];
    if (options.check === true && changed) {
      diagnostics.push(
        makeCliDiagnostic('UI_FORMAT_DIFF', 'Formatted output differs from the file contents; run `ui-json format --write`.', {
          file,
        }),
      );
    }
    if (options.write === true && changed) {
      try {
        writeFileSync(absolute, output, 'utf8');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        diagnostics.push(makeCliDiagnostic('UI_CLI_IO', `Cannot write file: ${message}`, { file }));
      }
    }
    results.push({ file, changed, output, diagnostics });
    all.push(...diagnostics);
    if (options.write !== true && options.check !== true) outputs.push(output);
  }

  return {
    results,
    diagnostics: all,
    outputs,
    exitCode: hasErrors(all) ? 1 : 0,
  };
}
