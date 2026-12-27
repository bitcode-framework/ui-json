import { diagnosticSeverity, diagnosticSource, isPlainObject } from '../validation/common.js';
import { checkCompositeContract, isManifestDeprecated, isValidComponentType, normalizeManifest, validateManifest, } from './manifest.js';
import { compareVersions, parseRange, parseVersion, satisfies, } from './semver.js';
import { BUILTIN_MANIFESTS } from './builtin.js';
function diagnostic(code, message, path) {
    const out = {
        code,
        message,
        severity: diagnosticSeverity(code),
        source: diagnosticSource(code),
    };
    if (path !== undefined)
        out.path = path;
    return out;
}
function looksLikeManifest(value) {
    return (isPlainObject(value) &&
        typeof value.type === 'string' &&
        typeof value.version === 'string' &&
        (value.tier === 'composite' || value.tier === 'native'));
}
export function normalizeManifestCollection(input) {
    const items = [];
    if (Array.isArray(input)) {
        input.forEach((manifest, index) => items.push({ manifest, path: `manifests[${index}]` }));
        return items;
    }
    if (!isPlainObject(input))
        return items;
    const values = Object.values(input);
    const nested = values.length > 0 &&
        values.every((value) => isPlainObject(value) &&
            Object.keys(value).length > 0 &&
            Object.values(value).every(looksLikeManifest));
    if (nested) {
        for (const [type, versions] of Object.entries(input)) {
            if (!isPlainObject(versions))
                continue;
            for (const [version, manifest] of Object.entries(versions)) {
                items.push({ manifest, path: `${type}@${version}` });
            }
        }
        return items;
    }
    for (const [type, manifest] of Object.entries(input)) {
        items.push({ manifest, path: type });
    }
    return items;
}
export function buildRegistry(input, options = {}) {
    const diagnostics = [];
    const items = normalizeManifestCollection(input);
    const entries = [];
    const byType = new Map();
    const seen = new Set();
    const namespaceOwners = new Map();
    for (const item of items) {
        const manifestDiagnostics = validateManifest(item.manifest);
        if (manifestDiagnostics.length > 0) {
            for (const itemDiagnostic of manifestDiagnostics) {
                diagnostics.push({
                    ...itemDiagnostic,
                    path: itemDiagnostic.path === undefined ? item.path : `${item.path}.${itemDiagnostic.path}`,
                });
            }
            continue;
        }
        const manifest = normalizeManifest(item.manifest);
        if (manifest.type.startsWith('ui/') && !Object.hasOwn(BUILTIN_MANIFESTS, manifest.type) && !options.allowReservedUiNamespace) {
            diagnostics.push(diagnostic('UI_NAMESPACE_RESERVED', `Namespace 'ui' is reserved (${manifest.type}).`, item.path));
        }
        const key = `${manifest.type}@${manifest.version}`;
        if (seen.has(key)) {
            diagnostics.push(diagnostic('UI_TYPE_DUPLICATE', `Duplicate manifest for ${manifest.type} version ${manifest.version}.`, item.path));
            continue;
        }
        seen.add(key);
        if (manifest.i18n?.namespace !== undefined) {
            const owner = namespaceOwners.get(manifest.i18n.namespace);
            if (owner !== undefined && owner !== manifest.type) {
                diagnostics.push(diagnostic('UI_MANIFEST_INVALID', `i18n namespace '${manifest.i18n.namespace}' is already owned by ${owner}.`, `${item.path}.i18n.namespace`));
            }
            else {
                namespaceOwners.set(manifest.i18n.namespace, manifest.type);
            }
        }
        if (manifest.tier === 'composite' && options.documents !== undefined) {
            const document = options.documents[manifest.type];
            if (document !== undefined) {
                const contract = checkCompositeContract(manifest, document, {
                    manifests: options.manifests,
                });
                for (const itemDiagnostic of contract) {
                    diagnostics.push({
                        ...itemDiagnostic,
                        path: itemDiagnostic.path === undefined ? item.path : `${item.path}.${itemDiagnostic.path}`,
                    });
                }
            }
        }
        const entry = {
            type: manifest.type,
            version: manifest.version,
            manifest,
            raw: item.manifest,
        };
        entries.push(entry);
        const list = byType.get(entry.type) ?? [];
        list.push(entry);
        byType.set(entry.type, list);
    }
    for (const list of byType.values()) {
        list.sort((a, b) => {
            const va = parseVersion(a.version);
            const vb = parseVersion(b.version);
            if (va === null || vb === null)
                return a.version.localeCompare(b.version);
            return compareVersions(va, vb);
        });
    }
    diagnostics.push(...detectCycles(byType));
    return { entries, byType, diagnostics };
}
function detectCycles(byType) {
    const diagnostics = [];
    const highest = new Map();
    for (const [type, list] of byType) {
        const last = list[list.length - 1];
        if (last !== undefined)
            highest.set(type, last.manifest);
    }
    const state = new Map();
    const stack = [];
    const visit = (type) => {
        const current = state.get(type);
        if (current === 'done')
            return;
        if (current === 'visiting') {
            const index = stack.indexOf(type);
            const cycle = [...stack.slice(index), type].join(' -> ');
            diagnostics.push(diagnostic('UI_COMPONENT_CYCLE', `Component dependency cycle: ${cycle}.`, `dependencies.${type}`));
            return;
        }
        state.set(type, 'visiting');
        stack.push(type);
        const manifest = highest.get(type);
        if (manifest !== undefined) {
            for (const dependency of Object.keys(manifest.dependencies)) {
                if (highest.has(dependency))
                    visit(dependency);
            }
        }
        stack.pop();
        state.set(type, 'done');
    };
    for (const type of [...highest.keys()].sort())
        visit(type);
    return diagnostics;
}
function comparatorForConstraint(constraint) {
    if (constraint.kind === 'exact') {
        if (parseVersion(constraint.value) === null)
            return null;
        return parseRange(constraint.value);
    }
    return parseRange(constraint.value);
}
export function resolveComponentVersion(registry, type, constraints = []) {
    const diagnostics = [];
    const pins = constraints.filter((item) => item.kind === 'exact');
    const pinPath = pins[0]?.path;
    const list = registry.byType.get(type) ?? [];
    if (list.length === 0) {
        diagnostics.push(diagnostic('UI_VERSION_UNRESOLVED', `No manifest is registered for component type ${type}.`, pinPath));
        return { type, version: null, manifest: null, entry: null, diagnostics };
    }
    const parsed = [];
    for (const entry of list) {
        const version = parseVersion(entry.version);
        if (version !== null)
            parsed.push({ entry, version });
    }
    const ranges = [];
    for (const constraint of constraints) {
        const range = comparatorForConstraint(constraint);
        if (range === null) {
            diagnostics.push(diagnostic('UI_VERSION_INCOMPATIBLE', `Constraint '${constraint.value}' for ${type} is not a valid version or range.`, constraint.path));
            return { type, version: null, manifest: null, entry: null, diagnostics };
        }
        ranges.push({ range, path: constraint.path });
    }
    const matching = parsed.filter(({ version }) => ranges.every(({ range }) => satisfies(version, range)));
    if (matching.length === 0) {
        diagnostics.push(diagnostic('UI_VERSION_INCOMPATIBLE', `No registered version of ${type} satisfies all constraints.`, pinPath ?? constraints[0]?.path));
        return { type, version: null, manifest: null, entry: null, diagnostics };
    }
    matching.sort((a, b) => compareVersions(b.version, a.version));
    const selected = matching[0];
    if (isManifestDeprecated(selected.entry.manifest)) {
        diagnostics.push(diagnostic('UI_VERSION_DEPRECATED', `Component ${type}@${selected.entry.version} is deprecated.`, pinPath));
    }
    return {
        type,
        version: selected.entry.version,
        manifest: selected.entry.manifest,
        entry: selected.entry,
        diagnostics,
    };
}
export function resolveConstraints(registry, initial) {
    let resolved = new Map();
    let diagnostics = [];
    for (let iteration = 0; iteration < 64; iteration += 1) {
        const constraintsByType = new Map();
        for (const [type, list] of initial)
            constraintsByType.set(type, [...list]);
        for (const entry of resolved.values()) {
            for (const [dependency, range] of Object.entries(entry.manifest.dependencies)) {
                const list = constraintsByType.get(dependency) ?? [];
                if (!list.some((item) => item.kind === 'range' && item.value === range && item.path === entry.type)) {
                    list.push({ kind: 'range', value: range, path: entry.type });
                    constraintsByType.set(dependency, list);
                }
            }
        }
        const nextResolved = new Map();
        const nextDiagnostics = [];
        for (const type of [...constraintsByType.keys()].sort()) {
            const constraints = constraintsByType.get(type) ?? [];
            const result = resolveComponentVersion(registry, type, constraints);
            nextDiagnostics.push(...result.diagnostics);
            if (result.entry !== null)
                nextResolved.set(type, result.entry);
        }
        const stable = nextResolved.size === resolved.size &&
            [...nextResolved].every(([type, entry]) => resolved.get(type)?.version === entry.version);
        resolved = nextResolved;
        diagnostics = nextDiagnostics;
        if (stable)
            break;
    }
    return { resolved, diagnostics };
}
export function resolveManifestDependencies(manifest, registry) {
    const normalized = normalizeManifest(manifest);
    const initial = new Map();
    for (const [type, range] of Object.entries(normalized.dependencies)) {
        const list = initial.get(type) ?? [];
        list.push({ kind: 'range', value: range });
        initial.set(type, list);
    }
    const { resolved, diagnostics } = resolveConstraints(registry, initial);
    const entries = [];
    for (const [type, entry] of resolved) {
        entries.push({ type, version: entry.version });
    }
    entries.sort((a, b) => a.type.localeCompare(b.type));
    return { resolved: entries, diagnostics };
}
export function registerBuiltins(registry) {
    for (const type of Object.keys(BUILTIN_MANIFESTS)) {
        if (registry.byType.has(type))
            continue;
        const manifest = normalizeManifest(BUILTIN_MANIFESTS[type]);
        const entry = {
            type: manifest.type,
            version: manifest.version,
            manifest,
            raw: BUILTIN_MANIFESTS[type],
        };
        registry.entries.push(entry);
        registry.byType.set(type, [entry]);
    }
}
export function isValidRegistryType(type) {
    return isValidComponentType(type);
}
