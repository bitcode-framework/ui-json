export interface CodecErrorOptions {
  line?: number;
  column?: number;
  path?: string;
}

export class CodecError extends Error {
  readonly code: string;
  readonly line: number | undefined;
  readonly column: number | undefined;
  readonly path: string | undefined;

  constructor(code: string, message: string, options: CodecErrorOptions = {}) {
    super(message);
    this.name = 'CodecError';
    this.code = code;
    this.line = options.line;
    this.column = options.column;
    this.path = options.path;
  }
}

export function isCodecError(value: unknown): value is CodecError {
  return value instanceof CodecError;
}

export function formatCodecError(error: CodecError): string {
  const location =
    error.line !== undefined
      ? ` at line ${String(error.line)}, column ${String(error.column ?? 1)}`
      : '';
  const path = error.path !== undefined ? ` (path ${error.path})` : '';
  return `${error.code}${location}${path}: ${error.message}`;
}
