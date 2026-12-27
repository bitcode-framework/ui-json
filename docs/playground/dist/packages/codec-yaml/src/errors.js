export class CodecError extends Error {
    code;
    line;
    column;
    path;
    constructor(code, message, options = {}) {
        super(message);
        this.name = 'CodecError';
        this.code = code;
        this.line = options.line;
        this.column = options.column;
        this.path = options.path;
    }
}
export function isCodecError(value) {
    return value instanceof CodecError;
}
export function formatCodecError(error) {
    const location = error.line !== undefined
        ? ` at line ${String(error.line)}, column ${String(error.column ?? 1)}`
        : '';
    const path = error.path !== undefined ? ` (path ${error.path})` : '';
    return `${error.code}${location}${path}: ${error.message}`;
}
