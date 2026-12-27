import { expressionErrorToDiagnostic, isExpressionError } from '../expressions/errors.js';
import { parseExpressionText } from '../expressions/text.js';
import { validateExpression } from '../expressions/validate.js';
import { isPlainObject, makeDiagnostic } from '../validation/common.js';
const WRAPPER_KEYS = ['$expr', '$bind', '$literal'];
const BIND_PATH_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[[^\]]+\])*$/;
export function isValueWrapper(value) {
    return (isPlainObject(value) &&
        (Object.hasOwn(value, '$expr') || Object.hasOwn(value, '$bind') || Object.hasOwn(value, '$literal')));
}
export function wrapperKeys(value) {
    return WRAPPER_KEYS.filter((key) => Object.hasOwn(value, key));
}
export function isJsonValue(value) {
    if (value === null)
        return true;
    const kind = typeof value;
    if (kind === 'string' || kind === 'boolean')
        return true;
    if (kind === 'number')
        return Number.isFinite(value);
    if (Array.isArray(value))
        return value.every((item) => isJsonValue(item));
    if (isPlainObject(value))
        return Object.values(value).every((item) => isJsonValue(item));
    return false;
}
export function cloneJson(value) {
    if (Array.isArray(value))
        return value.map((item) => cloneJson(item));
    if (isPlainObject(value)) {
        const out = {};
        for (const [key, child] of Object.entries(value))
            out[key] = cloneJson(child);
        return out;
    }
    return value;
}
const UNKNOWN_FN_RE = /^Unknown function '([^']+)'\.$/;
function filterAllowedFunctions(errors, allowedFunctions) {
    if (allowedFunctions === undefined || allowedFunctions.size === 0)
        return [...errors];
    return errors.filter((error) => {
        if (error.code !== 'EXPR_CALL_UNKNOWN_FN')
            return true;
        const match = UNKNOWN_FN_RE.exec(error.message);
        return match === null || !allowedFunctions.has(match[1]);
    });
}
/** Canonicalizes expression text or validates a canonical AST without executing it. */
export function canonicalizeExpression(raw, path, options = {}) {
    const diagnostics = [];
    if (typeof raw === 'string') {
        let ast;
        try {
            ast = parseExpressionText(raw);
        }
        catch (error) {
            if (isExpressionError(error)) {
                diagnostics.push(expressionErrorToDiagnostic(error, { path }));
            }
            else {
                const message = error instanceof Error ? error.message : String(error);
                diagnostics.push(makeDiagnostic('EXPR_TEXT_SYNTAX', path, message));
            }
            return { ast: null, diagnostics };
        }
        const validation = validateExpression(ast);
        if (!validation.valid) {
            const remaining = filterAllowedFunctions(validation.errors, options.allowedFunctions);
            if (remaining.length > 0) {
                for (const issue of remaining) {
                    diagnostics.push(expressionErrorToDiagnostic(issue, { path }));
                }
                return { ast: null, diagnostics };
            }
        }
        return { ast: ast, diagnostics };
    }
    if (isPlainObject(raw)) {
        const validation = validateExpression(raw);
        if (!validation.valid) {
            const remaining = filterAllowedFunctions(validation.errors, options.allowedFunctions);
            if (remaining.length > 0) {
                for (const issue of remaining) {
                    diagnostics.push(expressionErrorToDiagnostic(issue, { path }));
                }
                return { ast: null, diagnostics };
            }
        }
        return { ast: raw, diagnostics };
    }
    diagnostics.push(makeDiagnostic('UI_SCHEMA_INVALID', path, 'Expression must be expression text or a canonical AST.'));
    return { ast: null, diagnostics };
}
/** Compiles a value-or-expression document position into a canonical `CompiledValue`. */
export function compileValue(raw, path, options = {}) {
    const diagnostics = [];
    const fail = () => ({ kind: 'literal', value: null });
    if (isPlainObject(raw) && isValueWrapper(raw)) {
        const keys = wrapperKeys(raw);
        if (keys.length > 1) {
            diagnostics.push(makeDiagnostic('UI_VALUE_WRAPPER_CONFLICT', path, `Value wrapper declares multiple kinds (${keys.join(', ')}).`));
            return { value: fail(), diagnostics };
        }
        for (const key of Object.keys(raw)) {
            if (!WRAPPER_KEYS.includes(key)) {
                diagnostics.push(makeDiagnostic('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown value wrapper field '${key}'.`));
            }
        }
        if (Object.hasOwn(raw, '$expr')) {
            const compiled = canonicalizeExpression(raw.$expr, `${path}.$expr`, options);
            diagnostics.push(...compiled.diagnostics);
            if (compiled.ast === null)
                return { value: fail(), diagnostics };
            return { value: { kind: 'expr', ast: compiled.ast }, diagnostics };
        }
        if (Object.hasOwn(raw, '$bind')) {
            const bind = raw.$bind;
            if (typeof bind !== 'string' || !BIND_PATH_RE.test(bind)) {
                diagnostics.push(makeDiagnostic('UI_BIND_INVALID', `${path}.$bind`, 'Binding must be a writable path string.'));
                return { value: fail(), diagnostics };
            }
            return { value: { kind: 'bind', path: bind }, diagnostics };
        }
        const literal = raw.$literal;
        if (!isJsonValue(literal)) {
            diagnostics.push(makeDiagnostic('UI_SCHEMA_INVALID', `${path}.$literal`, '$literal must be a JSON value.'));
            return { value: fail(), diagnostics };
        }
        return { value: { kind: 'literal', value: cloneJson(literal) }, diagnostics };
    }
    if (Array.isArray(raw)) {
        const items = [];
        raw.forEach((item, index) => {
            const compiled = compileValue(item, `${path}[${index}]`, options);
            diagnostics.push(...compiled.diagnostics);
            items.push(compiled.value);
        });
        return { value: { kind: 'array', items }, diagnostics };
    }
    if (isPlainObject(raw)) {
        const entries = {};
        for (const [key, child] of Object.entries(raw)) {
            const compiled = compileValue(child, `${path}.${key}`, options);
            diagnostics.push(...compiled.diagnostics);
            entries[key] = compiled.value;
        }
        return { value: { kind: 'object', value: entries }, diagnostics };
    }
    if (!isJsonValue(raw)) {
        diagnostics.push(makeDiagnostic('UI_SCHEMA_INVALID', path, 'Value must be a JSON value or a value wrapper.'));
        return { value: fail(), diagnostics };
    }
    return { value: { kind: 'literal', value: raw }, diagnostics };
}
