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
    if (value instanceof CodecError)
        return true;
    return isCodecErrorShape(value);
}
/** Structural check shared across the three codec packages (separate class identities). */
export function isCodecErrorShape(value) {
    if (!(value instanceof Error) || value.name !== 'CodecError')
        return false;
    const candidate = value;
    if (typeof candidate.code !== 'string' || candidate.code.length === 0)
        return false;
    if (candidate.line !== undefined && typeof candidate.line !== 'number')
        return false;
    if (candidate.column !== undefined && typeof candidate.column !== 'number')
        return false;
    if (candidate.path !== undefined && typeof candidate.path !== 'string')
        return false;
    return true;
}
export function formatCodecError(error) {
    const location = error.line !== undefined
        ? ` at line ${String(error.line)}, column ${String(error.column ?? 1)}`
        : '';
    const path = error.path !== undefined ? ` (path ${error.path})` : '';
    return `${error.code}${location}${path}: ${error.message}`;
}
