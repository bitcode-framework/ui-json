import { makeDiagnostic } from '../validation/common.js';
export class RuntimeError extends Error {
    code;
    path;
    nodePath;
    constructor(code, message, path, nodePath) {
        super(message);
        this.name = 'RuntimeError';
        this.code = code;
        if (path !== undefined)
            this.path = path;
        if (nodePath !== undefined)
            this.nodePath = nodePath;
    }
    toDiagnostic() {
        const diagnostic = makeDiagnostic(this.code, this.path, this.message);
        if (this.nodePath !== undefined)
            diagnostic.nodePath = this.nodePath;
        return diagnostic;
    }
}
export function isRuntimeError(value) {
    return value instanceof RuntimeError;
}
export function runtimeError(code, message, path) {
    return new RuntimeError(code, message, path);
}
export function diagnosticOf(error, fallbackCode = 'ACTION_ADAPTER_FAILED') {
    if (error instanceof RuntimeError)
        return error.toDiagnostic();
    if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
        const record = error;
        if (typeof record.code === 'string' && typeof record.message === 'string') {
            const diagnostic = makeDiagnostic(record.code, typeof record.path === 'string' ? record.path : undefined, record.message);
            if (typeof record.nodePath === 'string')
                diagnostic.nodePath = record.nodePath;
            return diagnostic;
        }
    }
    const message = error instanceof Error ? error.message : String(error);
    return makeDiagnostic(fallbackCode, undefined, message);
}
