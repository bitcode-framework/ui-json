import type { Diagnostic } from '../expressions/errors.ts';
import { makeDiagnostic } from '../validation/common.ts';

export class RuntimeError extends Error {
  readonly code: string;
  readonly path?: string;
  readonly nodePath?: string;

  constructor(code: string, message: string, path?: string, nodePath?: string) {
    super(message);
    this.name = 'RuntimeError';
    this.code = code;
    if (path !== undefined) this.path = path;
    if (nodePath !== undefined) this.nodePath = nodePath;
  }

  toDiagnostic(): Diagnostic {
    const diagnostic = makeDiagnostic(this.code, this.path, this.message);
    if (this.nodePath !== undefined) diagnostic.nodePath = this.nodePath;
    return diagnostic;
  }
}

export function isRuntimeError(value: unknown): value is RuntimeError {
  return value instanceof RuntimeError;
}

export function runtimeError(code: string, message: string, path?: string): RuntimeError {
  return new RuntimeError(code, message, path);
}

export function diagnosticOf(error: unknown, fallbackCode = 'ACTION_ADAPTER_FAILED'): Diagnostic {
  if (error instanceof RuntimeError) return error.toDiagnostic();
  if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
    const record = error as { code?: unknown; message?: unknown; path?: unknown; nodePath?: unknown };
    if (typeof record.code === 'string' && typeof record.message === 'string') {
      const diagnostic = makeDiagnostic(record.code, typeof record.path === 'string' ? record.path : undefined, record.message);
      if (typeof record.nodePath === 'string') diagnostic.nodePath = record.nodePath;
      return diagnostic;
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return makeDiagnostic(fallbackCode, undefined, message);
}
