import { makeCliDiagnostic } from './diagnostics.js';
export const VALIDATION_KINDS = [
    'ui-json',
    'logic',
    'manifest',
    'router',
    'profile',
    'render-plan',
    'conformance',
];
export const SCHEMA_FILES = {
    'ui-json': 'ui-json.schema.json',
    logic: 'logic.schema.json',
    manifest: 'component-manifest.schema.json',
    router: 'router.schema.json',
    profile: 'profile.schema.json',
    'render-plan': 'render-plan.schema.json',
    conformance: 'conformance.schema.json',
};
export function isValidationKind(value) {
    return VALIDATION_KINDS.includes(value);
}
/** Converts an Ajv JSON pointer (`/root/children/0`) into a dotted ui-json path (`root.children[0]`). */
export function jsonPointerToPath(pointer) {
    if (pointer.length === 0 || pointer === '/')
        return '';
    const segments = pointer
        .split('/')
        .slice(1)
        .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
    let out = '';
    for (const segment of segments) {
        if (/^\d+$/.test(segment)) {
            out += `[${segment}]`;
        }
        else if (out.length === 0) {
            out = segment;
        }
        else {
            out += `.${segment}`;
        }
    }
    return out;
}
const AGGREGATE_KEYWORDS = new Set(['oneOf', 'anyOf', 'if']);
export function mapAjvError(error) {
    let path = jsonPointerToPath(error.instancePath);
    let message = error.message ?? 'is invalid';
    if (error.keyword === 'additionalProperties') {
        const extra = error.params.additionalProperty;
        if (typeof extra === 'string') {
            path = path.length > 0 ? `${path}.${extra}` : extra;
            message = `unknown field '${extra}'`;
        }
    }
    else if (error.keyword === 'required') {
        const missing = error.params.missingProperty;
        if (typeof missing === 'string') {
            path = path.length > 0 ? `${path}.${missing}` : missing;
            message = `missing required field '${missing}'`;
        }
    }
    else if (error.keyword === 'propertyNames') {
        const name = error.params.propertyName;
        if (typeof name === 'string')
            message = `invalid property name '${name}'`;
    }
    else if (error.keyword === 'enum') {
        const allowed = error.params.allowedValues;
        message = `must be one of ${JSON.stringify(allowed)}`;
    }
    return { path, message };
}
/**
 * Builds a `SchemaValidators` adapter from a map of per-kind validator functions.
 * Used by the Node CLI (Ajv compiled at runtime) and by the static playground
 * (Ajv standalone ESM modules generated at build time).
 */
export function createSchemaValidators(functions, schemaDir = '') {
    return {
        schemaDir,
        validate(kind, value) {
            const validate = functions[kind];
            if (validate === undefined)
                return [];
            if (validate(value))
                return [];
            const errors = validate.errors ?? [];
            const specific = errors.filter((error) => !AGGREGATE_KEYWORDS.has(error.keyword));
            const selected = specific.length > 0 ? specific : errors;
            const diagnostics = [];
            const seen = new Set();
            for (const error of selected) {
                const mapped = mapAjvError(error);
                const key = `${mapped.path}|${mapped.message}`;
                if (seen.has(key))
                    continue;
                seen.add(key);
                diagnostics.push(makeCliDiagnostic('UI_SCHEMA_INVALID', `schema (${kind}): ${mapped.message}`, {
                    path: mapped.path,
                }));
            }
            return diagnostics;
        },
    };
}
