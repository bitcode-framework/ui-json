import type { Diagnostic } from '../../../src/expressions/errors.ts';

export type CliSeverity = 'error' | 'warning' | 'info';

export interface CliDiagnostic {
  code: string;
  severity: CliSeverity;
  message: string;
  file?: string;
  path?: string;
  nodePath?: string;
  line?: number;
  column?: number;
  old?: unknown;
  new?: unknown;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function makeCliDiagnostic(
  code: string,
  message: string,
  options: Partial<Omit<CliDiagnostic, 'code' | 'message'>> = {},
): CliDiagnostic {
  const diagnostic: CliDiagnostic = {
    code,
    severity: options.severity ?? 'error',
    message,
  };
  if (options.file !== undefined) diagnostic.file = options.file;
  if (options.path !== undefined) diagnostic.path = options.path;
  if (options.nodePath !== undefined) diagnostic.nodePath = options.nodePath;
  if (options.line !== undefined) diagnostic.line = options.line;
  if (options.column !== undefined) diagnostic.column = options.column;
  if (options.old !== undefined) diagnostic.old = options.old;
  if (options.new !== undefined) diagnostic.new = options.new;
  return diagnostic;
}

export function coreDiagnosticToCli(
  diagnostic: Diagnostic,
  options: { file?: string; severity?: CliSeverity; code?: string; message?: string } = {},
): CliDiagnostic {
  const out: CliDiagnostic = {
    code: options.code ?? diagnostic.code,
    severity: options.severity ?? diagnostic.severity,
    message: options.message ?? diagnostic.message,
  };
  if (options.file !== undefined) out.file = options.file;
  if (diagnostic.path !== undefined) out.path = diagnostic.path;
  if (diagnostic.nodePath !== undefined) out.nodePath = diagnostic.nodePath;
  return out;
}

export function hasErrors(diagnostics: readonly CliDiagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error');
}

export function formatDiagnosticLine(diagnostic: CliDiagnostic): string {
  const parts: string[] = [diagnostic.severity, diagnostic.code];
  const location: string[] = [];
  if (diagnostic.file !== undefined) location.push(diagnostic.file);
  if (diagnostic.path !== undefined && diagnostic.path.length > 0) location.push(diagnostic.path);
  if (diagnostic.nodePath !== undefined && diagnostic.nodePath.length > 0) {
    location.push(`nodePath=${diagnostic.nodePath}`);
  }
  if (diagnostic.line !== undefined) {
    location.push(
      diagnostic.column !== undefined
        ? `line ${diagnostic.line}, column ${diagnostic.column}`
        : `line ${diagnostic.line}`,
    );
  }
  if (location.length > 0) parts.push(`[${location.join(': ')}]`);
  let line = `${parts.join(' ')}: ${diagnostic.message}`;
  if (diagnostic.old !== undefined || diagnostic.new !== undefined) {
    line += ` (old: ${JSON.stringify(diagnostic.old ?? null)}, new: ${JSON.stringify(diagnostic.new ?? null)})`;
  }
  return line;
}

export function formatDiagnosticsHuman(diagnostics: readonly CliDiagnostic[]): string {
  if (diagnostics.length === 0) return '';
  return `${diagnostics.map(formatDiagnosticLine).join('\n')}\n`;
}

export class CliError extends Error {
  readonly diagnostics: CliDiagnostic[];
  readonly exitCode: number;

  constructor(diagnostics: CliDiagnostic[], exitCode = 1) {
    super(diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`).join('; '));
    this.name = 'CliError';
    this.diagnostics = diagnostics;
    this.exitCode = exitCode;
  }
}

export function usageError(code: string, message: string): CliError {
  return new CliError([makeCliDiagnostic(code, message)], 2);
}
