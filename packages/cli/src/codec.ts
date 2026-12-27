import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CodecError, encodeJson } from '../../codec-jsonc/src/index.ts';
import { UI_XML_ROOTS } from '../../codec-xml/src/decode.ts';
import { decodeCodecText, encodeCodecText, isCodecSyntax } from './codecs.ts';
import type { CodecSyntax } from './codecs.ts';
import { codecErrorToDiagnostic, decodeFileText } from './syntax.ts';
import { makeCliDiagnostic, usageError } from './diagnostics.ts';
import type { CliDiagnostic } from './diagnostics.ts';

export interface CodecCommandOptions {
  action: 'decode' | 'encode';
  syntax: string;
  input?: string;
  output?: string;
  xmlRoot?: string;
}

export interface CodecCommandResult {
  exitCode: number;
  output?: string;
  diagnostics: CliDiagnostic[];
}

function readStdin(): string {
  return readFileSync(0, 'utf8');
}

/** Runs `ui-json codec decode|encode`: authoring text ↔ canonical JSON. */
export function runCodecCommand(options: CodecCommandOptions): CodecCommandResult {
  if (options.action !== 'decode' && options.action !== 'encode') {
    throw usageError('UI_CLI_USAGE', `Unsupported codec action '${String(options.action)}'; expected decode or encode.`);
  }
  if (!isCodecSyntax(options.syntax)) {
    throw usageError(
      'UI_CLI_USAGE',
      `Unsupported --syntax '${options.syntax}'. Expected one of: jsonc, yaml, xml.`,
    );
  }
  if (options.xmlRoot !== undefined && !(UI_XML_ROOTS as readonly string[]).includes(options.xmlRoot)) {
    throw usageError(
      'UI_CLI_USAGE',
      `Unsupported --xml-root '${options.xmlRoot}'. Expected one of: ${UI_XML_ROOTS.join(', ')}.`,
    );
  }
  const syntax: CodecSyntax = options.syntax;

  let text: string;
  if (options.input !== undefined) {
    try {
      text = readFileSync(resolve(options.input), 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        exitCode: 1,
        diagnostics: [makeCliDiagnostic('UI_CLI_IO', `Cannot read input: ${message}`, { file: options.input })],
      };
    }
  } else {
    text = readStdin();
  }

  let output: string;
  try {
    if (options.action === 'decode') {
      const value = decodeCodecText(syntax, text);
      output = encodeJson(value);
    } else {
      const decoded = decodeFileText(text, 'json', options.input);
      if (decoded.diagnostics.length > 0) {
        return { exitCode: 1, diagnostics: decoded.diagnostics };
      }
      output = encodeCodecText(syntax, decoded.value, {
        ...(options.xmlRoot !== undefined
          ? { xmlRoot: options.xmlRoot as (typeof UI_XML_ROOTS)[number] }
          : {}),
      });
    }
  } catch (error) {
    if (error instanceof CodecError) {
      return {
        exitCode: 1,
        diagnostics: [codecErrorToDiagnostic(error, options.input)],
      };
    }
    const message = error instanceof Error ? error.message : String(error);
    return {
      exitCode: 1,
      diagnostics: [makeCliDiagnostic('CODEC_JSON_INVALID', message, options.input !== undefined ? { file: options.input } : {})],
    };
  }

  if (options.output !== undefined) {
    try {
      writeFileSync(resolve(options.output), output, 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        exitCode: 1,
        diagnostics: [makeCliDiagnostic('UI_CLI_IO', `Cannot write output: ${message}`, { file: options.output })],
      };
    }
    return { exitCode: 0, diagnostics: [] };
  }
  return { exitCode: 0, output, diagnostics: [] };
}

export function parseCodecArgs(action: string, argv: readonly string[]): CodecCommandOptions {
  if (action !== 'decode' && action !== 'encode') {
    throw usageError('UI_CLI_USAGE', `Unknown codec action '${action}'. Expected 'decode' or 'encode'.`);
  }
  let syntax: string | undefined;
  let input: string | undefined;
  let output: string | undefined;
  let xmlRoot: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (arg === '--syntax') {
      const value = argv[i + 1];
      if (typeof value !== 'string' || value.length === 0) {
        throw usageError('UI_CLI_USAGE', '--syntax requires a value (jsonc, yaml or xml).');
      }
      syntax = value;
      i += 1;
    } else if (arg === '--in') {
      const value = argv[i + 1];
      if (typeof value !== 'string' || value.length === 0) {
        throw usageError('UI_CLI_USAGE', '--in requires a file path.');
      }
      input = value;
      i += 1;
    } else if (arg === '--out') {
      const value = argv[i + 1];
      if (typeof value !== 'string' || value.length === 0) {
        throw usageError('UI_CLI_USAGE', '--out requires a file path.');
      }
      output = value;
      i += 1;
    } else if (arg === '--xml-root') {
      const value = argv[i + 1];
      if (typeof value !== 'string' || value.length === 0) {
        throw usageError('UI_CLI_USAGE', '--xml-root requires a root element name.');
      }
      xmlRoot = value;
      i += 1;
    } else {
      throw usageError('UI_CLI_USAGE', `Unknown argument for codec ${action}: '${arg}'.`);
    }
  }
  if (syntax === undefined) {
    throw usageError('UI_CLI_USAGE', `codec ${action} requires --syntax <jsonc|yaml|xml>.`);
  }
  return {
    action,
    syntax,
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(xmlRoot !== undefined ? { xmlRoot } : {}),
  };
}
