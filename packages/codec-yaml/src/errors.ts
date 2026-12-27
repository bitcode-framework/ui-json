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
  if (value instanceof CodecError) return true;
  return isCodecErrorShape(value);
}

/** Structural check shared across the three codec packages (separate class identities). */
export function isCodecErrorShape(value: unknown): value is CodecError {
  if (!(value instanceof Error) || value.name !== 'CodecError') return false;
  const candidate = value as { code?: unknown; line?: unknown; column?: unknown; path?: unknown };
  if (typeof candidate.code !== 'string' || candidate.code.length === 0) return false;
  if (candidate.line !== undefined && typeof candidate.line !== 'number') return false;
  if (candidate.column !== undefined && typeof candidate.column !== 'number') return false;
  if (candidate.path !== undefined && typeof candidate.path !== 'string') return false;
  return true;
}

export function formatCodecError(error: CodecError): string {
  const location =
    error.line !== undefined
      ? ` at line ${String(error.line)}, column ${String(error.column ?? 1)}`
      : '';
  const path = error.path !== undefined ? ` (path ${error.path})` : '';
  return `${error.code}${location}${path}: ${error.message}`;
}
