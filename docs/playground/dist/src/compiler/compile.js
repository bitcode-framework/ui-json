import { makeDiagnostic, isPlainObject } from '../validation/common.js';
import { validateDocument } from '../validation/document-validation.js';
import { buildRegistry, normalizeManifestCollection, registerBuiltins, resolveConstraints, } from '../components/registry.js';
import { BUILTIN_MANIFESTS, BUILTIN_NORMALIZED } from '../components/builtin.js';
import { PROFILE_IDS } from '../components/manifest.js';
import { sanitizeRawHtml, validateRawHtmlSource, } from '../components/raw-html.js';
import { resolveProfileManifest } from '../profile/manifest.js';
import { resolveStyle } from '../style/resolve.js';
import { compileFieldRules, compileFormValidation, toValidationRuleDescriptor, } from '../form/rules.js';
import { canonicalizeExpression, cloneJson, compileValue } from './value.js';
import { compileActionItemOrList, compileEffectList } from './actions.js';
import { collectNodeDependencies } from './dependencies.js';
const RAW_AST_KINDS = new Set(['literal', 'path', 'op', 'call', 'if']);
function isRawAst(value) {
    return isPlainObject(value) && typeof value.kind === 'string' && RAW_AST_KINDS.has(value.kind);
}
function diagnosticKey(diagnostic) {
    return `${diagnostic.code}|${diagnostic.path ?? ''}|${diagnostic.message}`;
}
function pushDiagnostic(shared, diagnostic) {
    const key = diagnosticKey(diagnostic);
    if (shared.seenDiagnostics.has(key))
        return;
    shared.seenDiagnostics.add(key);
    shared.diagnostics.push(diagnostic);
}
function pushDiagnostics(shared, diagnostics) {
    for (const diagnostic of diagnostics)
        pushDiagnostic(shared, diagnostic);
}
function errorNode(key, diagnostics, sourcePath) {
    const node = { kind: 'error', key, diagnostics };
    if (sourcePath !== undefined)
        node.sourcePath = sourcePath;
    return node;
}
function hasErrors(diagnostics) {
    return diagnostics.some((diagnostic) => diagnostic.severity === 'error');
}
function isBuiltinEntry(entry) {
    return Object.hasOwn(BUILTIN_MANIFESTS, entry.type) && entry.raw === BUILTIN_MANIFESTS[entry.type];
}
function findCompositeDocument(manifest, documents) {
    const type = manifest.type;
    const candidates = [type, `${type}@${manifest.version}`];
    if (manifest.source !== undefined) {
        candidates.push(manifest.source);
        if (manifest.source.endsWith('.json'))
            candidates.push(manifest.source.slice(0, -5));
    }
    for (const key of candidates) {
        const doc = documents[key];
        if (isPlainObject(doc) && isPlainObject(doc.root))
            return doc;
    }
    const short = type.split('/').pop();
    for (const doc of Object.values(documents)) {
        if (isPlainObject(doc) && typeof doc.name === 'string' && doc.name === short && isPlainObject(doc.root)) {
            return doc;
        }
    }
    return null;
}
function collectRawTypes(node, out) {
    if (Array.isArray(node)) {
        for (const child of node)
            collectRawTypes(child, out);
        return;
    }
    if (!isPlainObject(node))
        return;
    if (typeof node.type === 'string') {
        const pins = out.get(node.type) ?? new Set();
        if (typeof node.version === 'string')
            pins.add(node.version);
        out.set(node.type, pins);
        collectRawTypes(node.children, out);
        if (isPlainObject(node.slots)) {
            for (const content of Object.values(node.slots))
                collectRawTypes(content, out);
        }
        return;
    }
    if (Object.hasOwn(node, '$if')) {
        collectRawTypes(node.then, out);
        collectRawTypes(node.else, out);
        if (Array.isArray(node.elif)) {
            for (const branch of node.elif) {
                if (isPlainObject(branch))
                    collectRawTypes(branch.then, out);
            }
        }
        return;
    }
    if (Object.hasOwn(node, '$for')) {
        collectRawTypes(node.children, out);
        collectRawTypes(node.empty, out);
    }
}
function collectDocumentTypes(doc, out) {
    collectRawTypes(doc.root, out);
    if (isPlainObject(doc.slots)) {
        for (const decl of Object.values(doc.slots)) {
            if (isPlainObject(decl))
                collectRawTypes(decl.fallback, out);
        }
    }
}
function buildDocLogic(doc, modules) {
    const computed = {};
    const handlers = {};
    if (isPlainObject(doc.logic)) {
        if (isPlainObject(doc.logic.computed)) {
            for (const [name, body] of Object.entries(doc.logic.computed))
                computed[name] = body;
        }
        if (isPlainObject(doc.logic.handlers)) {
            for (const [name, body] of Object.entries(doc.logic.handlers))
                handlers[name] = body;
        }
    }
    const allowed = new Set(Object.keys(computed));
    for (const name of Object.keys(handlers))
        allowed.add(name);
    const aliasComputed = new Map();
    const aliasModules = new Map();
    if (isPlainObject(doc.uses)) {
        for (const [alias, entry] of Object.entries(doc.uses)) {
            const rawPath = isPlainObject(entry) && typeof entry.path === 'string' ? entry.path : '';
            const localPath = rawPath.replace(/^[a-z][a-zA-Z0-9_-]*::/, '').replace(/^logic@/, '');
            const module = modules[localPath] ?? modules[rawPath];
            const mod = isPlainObject(module) ? module : null;
            const modComputed = mod !== null && isPlainObject(mod.computed) ? mod.computed : {};
            const modHandlers = mod !== null && isPlainObject(mod.handlers) ? mod.handlers : {};
            aliasModules.set(alias, { computed: modComputed, handlers: modHandlers });
            aliasComputed.set(alias, modComputed);
            for (const name of Object.keys(modComputed))
                allowed.add(`${alias}.${name}`);
        }
    }
    return {
        allowedFunctions: allowed,
        computedLookup: { computed, aliases: aliasComputed },
        logicIndex: {
            inlineComputed: computed,
            inlineHandlers: handlers,
            aliasModules,
        },
    };
}
function makeValidatorResolver(index) {
    return (name) => {
        if (Object.hasOwn(index.inlineComputed, name))
            return 'ok';
        if (Object.hasOwn(index.inlineHandlers, name))
            return 'kind-mismatch';
        const dot = name.indexOf('.');
        if (dot > 0) {
            const alias = name.slice(0, dot);
            const exportName = name.slice(dot + 1);
            const mod = index.aliasModules.get(alias);
            if (mod !== undefined) {
                if (Object.hasOwn(mod.computed, exportName))
                    return 'ok';
                if (Object.hasOwn(mod.handlers, exportName))
                    return 'kind-mismatch';
            }
        }
        return 'missing';
    };
}
function compileExpressionField(raw, path, scope, shared, allowBoolean = false) {
    if (allowBoolean && typeof raw === 'boolean')
        return { kind: 'literal', value: raw };
    const result = canonicalizeExpression(raw, path, { allowedFunctions: scope.allowedFunctions });
    pushDiagnostics(shared, result.diagnostics);
    return result.ast;
}
function compileValueField(raw, path, scope, shared) {
    const result = compileValue(raw, path, { allowedFunctions: scope.allowedFunctions });
    pushDiagnostics(shared, result.diagnostics);
    return result.value;
}
function compileValueMap(raw, basePath, scope, shared) {
    if (!isPlainObject(raw))
        return undefined;
    const out = {};
    for (const [key, value] of Object.entries(raw)) {
        out[key] = compileValueField(value, `${basePath}.${key}`, scope, shared);
    }
    return Object.keys(out).length > 0 ? out : undefined;
}
function compileExprOrLiteral(raw, path, scope, shared) {
    if (typeof raw === 'boolean')
        return { kind: 'literal', value: raw };
    if (typeof raw === 'string' || isRawAst(raw)) {
        const ast = compileExpressionField(raw, path, scope, shared, true);
        return ast === null ? { kind: 'literal', value: null } : { kind: 'expr', ast };
    }
    return compileValueField(raw, path, scope, shared);
}
function compileSlotAccept(raw) {
    if (!isPlainObject(raw))
        return undefined;
    const out = {};
    for (const [name, decl] of Object.entries(raw)) {
        if (!isPlainObject(decl))
            continue;
        const arg = {};
        if (typeof decl.type === 'string')
            arg.type = decl.type;
        if (typeof decl.required === 'boolean')
            arg.required = decl.required;
        if (Object.hasOwn(decl, 'default'))
            arg.default = cloneJson(decl.default);
        out[name] = arg;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}
function nodeKey(type, path) {
    return `${type}:${path}`;
}
function childFrameFor(frame, path) {
    if (frame.kind === 'main')
        return { kind: 'main' };
    return { kind: 'relative', base: path };
}
function callerContentFrame(frame, path, slotName) {
    if (frame.kind === 'main')
        return { kind: 'main' };
    return { kind: 'relative', base: `${path}.slot.${slotName}` };
}
function compileNode(raw, frame, childIndex, scope, shared, sourcePath) {
    if (!isPlainObject(raw)) {
        return errorNode(`error:${sourcePath}`, [makeDiagnostic('UI_UNKNOWN_NODE_KIND', sourcePath, 'Node is neither a component node nor a control node.')], sourcePath);
    }
    if (typeof raw.$slot === 'string') {
        return compileSlot(raw, raw.$slot, frame, childIndex, scope, shared, sourcePath);
    }
    if (typeof raw.$outlet === 'string') {
        return compileSlot(raw, raw.$outlet, frame, childIndex, scope, shared, sourcePath);
    }
    if (frame.kind === 'main') {
        const path = String(shared.seq.value++);
        if (typeof raw.type === 'string')
            return compileComponent(raw, path, frame, scope, shared, sourcePath);
        if (Object.hasOwn(raw, '$if'))
            return compileIf(raw, path, frame, scope, shared, sourcePath);
        if (Object.hasOwn(raw, '$for'))
            return compileFor(raw, path, scope, shared, sourcePath);
        return errorNode(`error:${path}`, [makeDiagnostic('UI_UNKNOWN_NODE_KIND', sourcePath, 'Node is neither a component node nor a control node.')], sourcePath);
    }
    const base = frame.kind === 'relative' ? frame.base : frame.marker;
    const path = `${base}.${childIndex}`;
    if (typeof raw.type === 'string')
        return compileComponent(raw, path, frame, scope, shared, sourcePath);
    if (Object.hasOwn(raw, '$if'))
        return compileIf(raw, path, frame, scope, shared, sourcePath);
    if (Object.hasOwn(raw, '$for'))
        return compileFor(raw, path, scope, shared, sourcePath);
    return errorNode(`error:${path}`, [makeDiagnostic('UI_UNKNOWN_NODE_KIND', sourcePath, 'Node is neither a component node nor a control node.')], sourcePath);
}
function compileList(raw, frame, scope, shared, sourceBase) {
    if (raw === undefined)
        return [];
    if (Array.isArray(raw)) {
        return raw.map((item, index) => compileNode(item, frame, index, scope, shared, `${sourceBase}[${index}]`));
    }
    return [compileNode(raw, frame, 0, scope, shared, sourceBase)];
}
function compileSlot(raw, slotName, frame, childIndex, scope, shared, sourcePath) {
    const positionPath = frame.kind === 'main' ? undefined : frame.kind === 'relative' ? `${frame.base}.${childIndex}` : `${frame.marker}.${childIndex}`;
    const decl = isPlainObject(scope.docSlots[slotName]) ? scope.docSlots[slotName] : null;
    const rawArgs = raw.args;
    const args = isPlainObject(rawArgs) ? compileValueMap(rawArgs, `${sourcePath}.args`, scope, shared) : undefined;
    const fallbackFrame = positionPath === undefined
        ? { kind: 'main' }
        : frame.kind === 'repeat'
            ? { kind: 'repeat', marker: `${positionPath}.fallback` }
            : { kind: 'relative', base: `${positionPath}.fallback` };
    const fallbackRaw = decl !== null ? decl.fallback : undefined;
    const fallbackNodes = fallbackRaw !== undefined ? compileList(fallbackRaw, fallbackFrame, scope, shared, `${sourcePath}.fallback`) : [];
    const fallback = fallbackNodes.length > 0 ? fallbackNodes : undefined;
    let callChildren;
    let callOwner;
    if (scope.expansion !== null) {
        const source = slotName === 'default'
            ? scope.expansion.callerChildren
            : scope.expansion.callerSlots[slotName]?.children ?? [];
        if (source.length > 0) {
            callChildren = source;
            callOwner = scope.expansion.ownerKey;
        }
    }
    const node = {
        kind: 'slot',
        key: `slot:${slotName}`,
        name: slotName,
        sourcePath,
    };
    if (args !== undefined)
        node.args = args;
    if (fallback !== undefined)
        node.fallback = fallback;
    if (callChildren !== undefined)
        node.callChildren = callChildren;
    if (callOwner !== undefined)
        node.callOwner = callOwner;
    const accept = decl !== null ? compileSlotAccept(decl.accept) : undefined;
    if (accept !== undefined)
        node.accept = accept;
    if (decl !== null && decl.required === true)
        node.required = true;
    return node;
}
function compileIf(raw, path, frame, scope, shared, sourcePath) {
    const key = `fragment:${path}`;
    const condition = compileExpressionField(raw.$if, `${sourcePath}.$if`, scope, shared, true);
    if (condition === null) {
        return errorNode(key, [makeDiagnostic('UI_SCHEMA_INVALID', `${sourcePath}.$if`, '$if condition requires a valid expression.')], sourcePath);
    }
    const branchFrame = (ordinal) => {
        if (frame.kind === 'main')
            return { kind: 'main' };
        return { kind: 'relative', base: `${path}.${ordinal}` };
    };
    const branches = [];
    let ordinal = 0;
    const thenNodes = compileList(raw.then, branchFrame(ordinal), scope, shared, `${sourcePath}.then`);
    branches.push({ when: condition, then: thenNodes });
    ordinal += 1;
    if (Array.isArray(raw.elif)) {
        raw.elif.forEach((branchRaw, index) => {
            if (!isPlainObject(branchRaw))
                return;
            const when = compileExpressionField(branchRaw.when, `${sourcePath}.elif[${index}].when`, scope, shared, true);
            if (when === null)
                return;
            const then = compileList(branchRaw.then, branchFrame(ordinal), scope, shared, `${sourcePath}.elif[${index}].then`);
            branches.push({ when, then });
            ordinal += 1;
        });
    }
    const node = { kind: 'if', key, branches, sourcePath };
    if (Object.hasOwn(raw, 'else')) {
        node.else = compileList(raw.else, branchFrame(ordinal), scope, shared, `${sourcePath}.else`);
    }
    return node;
}
function compileFor(raw, path, scope, shared, sourcePath) {
    const key = `repeat:${path}`;
    const spec = isPlainObject(raw.$for) ? raw.$for : { items: raw.$for };
    const items = compileExpressionField(spec.items, `${sourcePath}.$for.items`, scope, shared);
    const asName = typeof spec.as === 'string' ? spec.as : 'item';
    const indexName = typeof spec.index === 'string' ? spec.index : 'index';
    const itemKey = Object.hasOwn(spec, 'key')
        ? compileExpressionField(spec.key, `${sourcePath}.$for.key`, scope, shared)
        : { kind: 'path', path: `args.${indexName}` };
    const where = Object.hasOwn(spec, 'where')
        ? compileExpressionField(spec.where, `${sourcePath}.$for.where`, scope, shared)
        : undefined;
    if (items === null || itemKey === null || (Object.hasOwn(spec, 'where') && where === null)) {
        return errorNode(key, [makeDiagnostic('UI_SCHEMA_INVALID', `${sourcePath}.$for`, '$for expressions must compile.')], sourcePath);
    }
    const marker = `~${shared.repeatSeq.value}~`;
    shared.repeatSeq.value += 1;
    const bodyFrame = { kind: 'repeat', marker };
    const children = compileList(raw.children, bodyFrame, scope, shared, `${sourcePath}.children`);
    const emptyNodes = Object.hasOwn(raw, 'empty')
        ? compileList(raw.empty, { kind: 'repeat', marker: `${marker}.empty` }, scope, shared, `${sourcePath}.empty`)
        : [];
    const node = {
        kind: 'for',
        key,
        items,
        as: asName,
        index: indexName,
        itemKey,
        children,
        frame: marker,
        sourcePath,
    };
    if (where !== undefined && where !== null)
        node.where = where;
    if (emptyNodes.length > 0)
        node.empty = emptyNodes;
    return node;
}
function canonicalizeStyleValue(raw, path, scope, shared) {
    if (Array.isArray(raw)) {
        return raw.map((item, index) => canonicalizeStyleValue(item, `${path}[${index}]`, scope, shared));
    }
    if (!isPlainObject(raw))
        return raw;
    if (Object.hasOwn(raw, '$expr') && Object.keys(raw).length === 1) {
        const compiled = canonicalizeExpression(raw.$expr, `${path}.$expr`, {
            allowedFunctions: scope.allowedFunctions,
        });
        pushDiagnostics(shared, compiled.diagnostics);
        return compiled.ast === null ? raw : { $expr: compiled.ast };
    }
    const out = {};
    for (const [key, value] of Object.entries(raw)) {
        out[key] = canonicalizeStyleValue(value, `${path}.${key}`, scope, shared);
    }
    return out;
}
function canonicalizeLayerMap(layers, basePath, scope, shared) {
    if (layers === undefined)
        return undefined;
    const out = {};
    for (const [name, layer] of Object.entries(layers)) {
        const canonical = canonicalizeStyleValue(layer, `${basePath}.${name}`, scope, shared);
        if (isPlainObject(canonical))
            out[name] = canonical;
    }
    return out;
}
function canonicalizeResolvedStyle(style, path, scope, shared) {
    const out = {};
    if (style.base !== undefined) {
        const base = canonicalizeStyleValue(style.base, `${path}.style.base`, scope, shared);
        if (isPlainObject(base))
            out.base = base;
    }
    const states = canonicalizeLayerMap(style.states, `${path}.style.states`, scope, shared);
    if (states !== undefined)
        out.states = states;
    const breakpoints = canonicalizeLayerMap(style.breakpoints, `${path}.style.breakpoints`, scope, shared);
    if (breakpoints !== undefined)
        out.breakpoints = breakpoints;
    const containerBreakpoints = canonicalizeLayerMap(style.containerBreakpoints, `${path}.style.containerBreakpoints`, scope, shared);
    if (containerBreakpoints !== undefined)
        out.containerBreakpoints = containerBreakpoints;
    if (style.container !== undefined)
        out.container = { ...style.container };
    if (style.transition !== undefined) {
        const transition = canonicalizeStyleValue(style.transition, `${path}.style.transition`, scope, shared);
        if (isPlainObject(transition))
            out.transition = transition;
    }
    if (style.animation !== undefined) {
        const animation = canonicalizeStyleValue(style.animation, `${path}.style.animation`, scope, shared);
        if (isPlainObject(animation))
            out.animation = animation;
    }
    return out;
}
function compileA11y(rawA11y, rawProps, type, sourcePath, scope, shared) {
    const raw = isPlainObject(rawA11y) ? rawA11y : {};
    const out = {};
    if (typeof raw.labelKey === 'string')
        out.labelKey = raw.labelKey;
    else if (type === 'ui/form' && typeof rawProps.titleKey === 'string')
        out.labelKey = rawProps.titleKey;
    if (typeof raw.descriptionKey === 'string')
        out.descriptionKey = raw.descriptionKey;
    if (typeof raw.role === 'string')
        out.role = raw.role;
    if (type === 'ui/heading') {
        const level = typeof rawProps.headingLevel === 'number'
            ? rawProps.headingLevel
            : typeof raw.headingLevel === 'number'
                ? raw.headingLevel
                : 1;
        out.headingLevel = level;
    }
    else if (typeof raw.headingLevel === 'number') {
        out.headingLevel = raw.headingLevel;
    }
    const labelParamsRaw = isPlainObject(raw.labelParams)
        ? raw.labelParams
        : type === 'ui/form' && isPlainObject(rawProps.titleParams)
            ? rawProps.titleParams
            : undefined;
    if (labelParamsRaw !== undefined) {
        const params = compileValueMap(labelParamsRaw, isPlainObject(raw.labelParams) ? `${sourcePath}.a11y.labelParams` : `${sourcePath}.props.titleParams`, scope, shared);
        if (params !== undefined)
            out.labelParams = params;
    }
    if (isPlainObject(raw.descriptionParams)) {
        const params = compileValueMap(raw.descriptionParams, `${sourcePath}.a11y.descriptionParams`, scope, shared);
        if (params !== undefined)
            out.descriptionParams = params;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}
function staticTrue(value) {
    return value === true;
}
function compileRawHtml(rawProps, sourcePath, shared) {
    const allowlist = shared.rawHtmlAllowlist;
    if (typeof rawProps.html === 'string') {
        const sanitized = sanitizeRawHtml(rawProps.html, {
            allowlist,
            path: `${sourcePath}.props.html`,
            mode: 'html',
        });
        if (!sanitized.ok) {
            for (const diagnostic of sanitized.diagnostics) {
                pushDiagnostic(shared, {
                    code: diagnostic.code,
                    message: diagnostic.message,
                    severity: 'error',
                    source: diagnostic.source,
                    ...(diagnostic.path !== undefined ? { path: diagnostic.path } : {}),
                });
            }
            return { failed: true };
        }
        return { descriptor: sanitized.descriptor, failed: false };
    }
    for (const kind of ['asset', 'src']) {
        const value = rawProps[kind];
        if (typeof value !== 'string')
            continue;
        const issues = validateRawHtmlSource(kind, value, { allowlist });
        if (issues.length > 0) {
            for (const issue of issues) {
                pushDiagnostic(shared, makeDiagnostic(issue.code, `${sourcePath}.props.${kind}`, issue.message));
            }
            return { failed: true };
        }
        const descriptor = { mode: kind };
        if (kind === 'asset')
            descriptor.asset = value;
        else
            descriptor.src = value;
        return { descriptor, failed: false };
    }
    return { failed: false };
}
function compileComponent(raw, path, frame, scope, shared, sourcePath) {
    const type = raw.type;
    const key = nodeKey(type, path);
    const info = shared.entryFor(type);
    if (info === null) {
        return errorNode(key, [makeDiagnostic('UI_TYPE_UNRESOLVED', `${sourcePath}.type`, `Component type '${type}' is not registered.`)], sourcePath);
    }
    const manifest = info.manifest;
    for (const profile of [...shared.profileIntersection]) {
        if (!manifest.profiles.includes(profile))
            shared.profileIntersection.delete(profile);
    }
    if (!info.builtin) {
        shared.usedComponents.set(type, {
            tier: manifest.tier,
            version: info.version ?? manifest.version,
            profiles: [...manifest.profiles],
        });
    }
    const rawProps = isPlainObject(raw.props) ? raw.props : {};
    const props = {};
    const bindings = [];
    for (const [propName, rawValue] of Object.entries(rawProps)) {
        let value = compileValueField(rawValue, `${sourcePath}.props.${propName}`, scope, shared);
        if (value.kind === 'bind') {
            const owner = scope.boundary !== null ? scope.boundary.key : 'root';
            let binding = { prop: propName, path: value.path, kind: 'bind', owner };
            if (scope.boundary !== null && value.path.startsWith('args.')) {
                const inputName = value.path.slice('args.'.length);
                if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(inputName) && Object.hasOwn(scope.boundary.callArgs, inputName)) {
                    const callArg = scope.boundary.callArgs[inputName];
                    const forwardPath = callArg !== undefined && callArg.kind === 'bind' ? callArg.path : `args.${inputName}`;
                    value = { kind: 'bind', path: forwardPath };
                    binding = { prop: propName, path: forwardPath, kind: 'forward', owner: scope.boundary.key };
                }
            }
            bindings.push(binding);
        }
        props[propName] = value;
    }
    const validationRules = [];
    const resolveValidator = makeValidatorResolver(scope.logicIndex);
    if (type === 'ui/form' && rawProps.validation !== undefined) {
        const compiled = compileFormValidation(rawProps.validation, `${sourcePath}.props.validation`, {
            resolveValidator,
        });
        pushDiagnostics(shared, compiled.diagnostics);
        for (const group of compiled.rules) {
            for (const rule of group.rules) {
                validationRules.push(toValidationRuleDescriptor({ ...rule, path: group.rulePath }));
            }
        }
        delete props.validation;
    }
    let fieldRules;
    if (rawProps.rules !== undefined) {
        const staticFieldName = typeof rawProps.name === 'string' && rawProps.name.length > 0 ? rawProps.name : null;
        const compiled = compileFieldRules(rawProps.rules, staticFieldName ?? '', `${sourcePath}.props.rules`, {
            resolveValidator,
        });
        pushDiagnostics(shared, compiled.diagnostics);
        if (staticFieldName !== null) {
            for (const rule of compiled.rules)
                validationRules.push(toValidationRuleDescriptor(rule));
        }
        else if (compiled.rules.length > 0) {
            const dynamicRules = [];
            for (const rule of compiled.rules) {
                const descriptor = toValidationRuleDescriptor(rule);
                delete descriptor.path;
                dynamicRules.push(descriptor);
            }
            fieldRules = dynamicRules;
        }
        delete props.rules;
    }
    if (validationRules.length > 0)
        shared.validationMap[key] = [...validationRules];
    let style;
    if (raw.style !== undefined || raw.className !== undefined) {
        const resolved = resolveStyle({
            style: raw.style,
            className: raw.className,
            profile: null,
            manifest: null,
            tokens: shared.tokens,
            deferExpr: true,
            path: sourcePath,
        });
        pushDiagnostics(shared, resolved.diagnostics);
        if (resolved.style !== null)
            style = canonicalizeResolvedStyle(resolved.style, sourcePath, scope, shared);
    }
    const a11y = compileA11y(raw.a11y, rawProps, type, sourcePath, scope, shared);
    const flags = {
        disabled: staticTrue(rawProps.disabled),
        readOnly: staticTrue(rawProps.readOnly),
        required: staticTrue(rawProps.required),
    };
    let rawHtml;
    if (type === 'ui/raw-html') {
        const compiledHtml = compileRawHtml(rawProps, sourcePath, shared);
        if (compiledHtml.descriptor !== undefined)
            rawHtml = compiledHtml.descriptor;
    }
    const events = {};
    if (isPlainObject(raw.events)) {
        const triggers = Object.keys(raw.events).sort();
        for (const trigger of triggers) {
            const eventDiagnostics = [];
            const compiled = compileActionItemOrList(raw.events[trigger], `${sourcePath}.events.${trigger}`, {
                allowedFunctions: scope.allowedFunctions,
                diagnostics: eventDiagnostics,
            });
            pushDiagnostics(shared, eventDiagnostics);
            events[trigger] = compiled;
        }
    }
    const compDoc = manifest.tier === 'composite' ? findCompositeDocument(manifest, shared.documents) : null;
    if (compDoc !== null) {
        const inputs = isPlainObject(compDoc.inputs) ? compDoc.inputs : {};
        const callArgs = {};
        const callInputs = {};
        for (const [inputName, inputDecl] of Object.entries(inputs)) {
            const decl = {};
            if (isPlainObject(inputDecl)) {
                if (typeof inputDecl.type === 'string')
                    decl.type = inputDecl.type;
                if (inputDecl.required === true)
                    decl.required = true;
                if (inputDecl.bindable === true)
                    decl.bindable = true;
                if (Object.hasOwn(inputDecl, 'default'))
                    decl.default = cloneJson(inputDecl.default);
            }
            callInputs[inputName] = decl;
            if (Object.hasOwn(props, inputName)) {
                callArgs[inputName] = props[inputName];
            }
            else if (Object.hasOwn(decl, 'default')) {
                callArgs[inputName] = { kind: 'literal', value: cloneJson(decl.default) };
            }
            else {
                if (decl.required === true) {
                    pushDiagnostic(shared, makeDiagnostic('UI_INPUT_REQUIRED_MISSING', `${sourcePath}.props.${inputName}`, `Required input '${inputName}' is missing.`));
                }
                callArgs[inputName] = { kind: 'literal', value: null };
            }
        }
        const callerChildren = raw.children !== undefined
            ? compileList(raw.children, callerContentFrame(frame, path, 'default'), scope, shared, `${sourcePath}.children`)
            : [];
        const callerSlots = {};
        if (isPlainObject(raw.slots)) {
            const slotNames = Object.keys(raw.slots).sort();
            for (const slotName of slotNames) {
                const content = compileList(raw.slots[slotName], callerContentFrame(frame, path, slotName), scope, shared, `${sourcePath}.slots.${slotName}`);
                const slot = { children: content };
                const manifestSlot = manifest.slots[slotName];
                const accept = manifestSlot !== undefined ? compileSlotAccept(manifestSlot.accept) : undefined;
                if (accept !== undefined)
                    slot.accept = accept;
                callerSlots[slotName] = slot;
            }
        }
        const boundary = { key, callArgs };
        const compLogic = buildDocLogic(compDoc, shared.modules);
        const expansionScope = {
            allowedFunctions: compLogic.allowedFunctions,
            computedLookup: compLogic.computedLookup,
            logicIndex: compLogic.logicIndex,
            docSlots: isPlainObject(compDoc.slots) ? compDoc.slots : {},
            boundary,
            expansion: {
                ownerKey: key,
                callerChildren,
                callerSlots,
            },
        };
        let expansionNodes;
        const rawRoot = compDoc.root;
        if (Array.isArray(rawRoot) && rawRoot.length > 1) {
            const children = compileList(rawRoot, { kind: 'relative', base: `${path}.0` }, expansionScope, shared, 'root');
            expansionNodes = [{ kind: 'fragment', key: `fragment:${path}.0`, children, sourcePath: 'root' }];
        }
        else {
            expansionNodes = compileList(rawRoot, { kind: 'relative', base: path }, expansionScope, shared, 'root');
        }
        let expansionState;
        if (isPlainObject(compDoc.state)) {
            const state = {};
            for (const [stateKey, rawState] of Object.entries(compDoc.state)) {
                state[stateKey] = compileValueField(rawState, `state.${stateKey}`, expansionScope, shared);
            }
            expansionState = state;
        }
        const node = {
            kind: 'component',
            key,
            type,
            props,
            events,
            children: expansionNodes,
            slots: callerSlots,
            bindings,
            flags,
            profiles: [...manifest.profiles],
            inherits: [...manifest.inherits],
            boundary: true,
            callArgs,
            callInputs,
            sourcePath,
        };
        if (info.version !== undefined)
            node.version = info.version;
        if (typeof raw.id === 'string')
            node.id = raw.id;
        if (a11y !== undefined)
            node.a11y = a11y;
        if (style !== undefined)
            node.style = style;
        if (validationRules.length > 0)
            node.validationRules = validationRules;
        if (fieldRules !== undefined)
            node.fieldRules = fieldRules;
        if (callerChildren.length > 0)
            node.callChildren = callerChildren;
        if (expansionState !== undefined && Object.keys(expansionState).length > 0)
            node.expansionState = expansionState;
        const dependencies = collectNodeDependencies(node, scope.computedLookup);
        if (dependencies.length > 0)
            node.dependencies = dependencies;
        return node;
    }
    const nextFrame = childFrameFor(frame, path);
    const children = raw.children !== undefined
        ? compileList(raw.children, nextFrame, scope, shared, `${sourcePath}.children`)
        : [];
    const slots = {};
    if (isPlainObject(raw.slots)) {
        const slotNames = Object.keys(raw.slots).sort();
        for (const slotName of slotNames) {
            const content = compileList(raw.slots[slotName], nextFrame, scope, shared, `${sourcePath}.slots.${slotName}`);
            const slot = { children: content };
            const manifestSlot = manifest.slots[slotName];
            const accept = manifestSlot !== undefined ? compileSlotAccept(manifestSlot.accept) : undefined;
            if (accept !== undefined)
                slot.accept = accept;
            slots[slotName] = slot;
        }
    }
    const node = {
        kind: 'component',
        key,
        type,
        props,
        events,
        children,
        slots,
        bindings,
        flags,
        profiles: [...manifest.profiles],
        inherits: [...manifest.inherits],
        sourcePath,
    };
    if (info.version !== undefined)
        node.version = info.version;
    if (typeof raw.id === 'string')
        node.id = raw.id;
    if (a11y !== undefined)
        node.a11y = a11y;
    if (style !== undefined)
        node.style = style;
    if (validationRules.length > 0)
        node.validationRules = validationRules;
    if (fieldRules !== undefined)
        node.fieldRules = fieldRules;
    if (rawHtml !== undefined)
        node.rawHtml = rawHtml;
    const dependencies = collectNodeDependencies(node, scope.computedLookup);
    if (dependencies.length > 0)
        node.dependencies = dependencies;
    return node;
}
function compileRequirements(rawDoc, options, scope, shared, compositeManifest) {
    const dataSources = [];
    if (isPlainObject(rawDoc.dataSources)) {
        for (const [key, declRaw] of Object.entries(rawDoc.dataSources)) {
            if (!isPlainObject(declRaw))
                continue;
            const decl = declRaw;
            const entry = {
                key,
                source: typeof decl.source === 'string' ? decl.source : '',
            };
            const descriptor = compositeManifest?.dataSources?.[key];
            if (descriptor !== undefined && typeof descriptor.kind === 'string')
                entry.kind = descriptor.kind;
            const params = compileValueMap(decl.params, `dataSources.${key}.params`, scope, shared);
            if (params !== undefined)
                entry.params = params;
            if (decl.when !== undefined) {
                entry.when = compileExprOrLiteral(decl.when, `dataSources.${key}.when`, scope, shared);
            }
            for (const hook of ['onStart', 'onSuccess', 'onError', 'onSettled']) {
                if (decl[hook] === undefined)
                    continue;
                const hookDiagnostics = [];
                const compiled = compileEffectList(decl[hook], `dataSources.${key}.${hook}`, {
                    allowedFunctions: scope.allowedFunctions,
                    diagnostics: hookDiagnostics,
                });
                pushDiagnostics(shared, hookDiagnostics);
                if (compiled !== null)
                    entry[hook] = compiled;
            }
            dataSources.push(entry);
        }
    }
    const routeInput = isPlainObject(options.routeRequirements) ? options.routeRequirements : {};
    const route = {
        guards: Array.isArray(routeInput.guards) ? cloneJson(routeInput.guards) : [],
        head: isPlainObject(routeInput.head) ? cloneJson(routeInput.head) : {},
        preload: typeof routeInput.preload === 'string' ? routeInput.preload : 'both',
    };
    if (Array.isArray(routeInput.dataSources))
        route.dataSources = cloneJson(routeInput.dataSources);
    return { dataSources, route };
}
function findCompositeManifestForDoc(registry, docName) {
    for (const entry of registry.entries) {
        if (entry.manifest.tier !== 'composite')
            continue;
        if (entry.manifest.type.split('/').pop() === docName)
            return entry.manifest;
    }
    return null;
}
export function compileDocument(document, options = {}) {
    const profileInput = options.profileManifest ?? options.profile ?? 'web';
    const resolvedProfile = resolveProfileManifest(profileInput);
    const rawDoc = isPlainObject(document) ? document : {};
    const documents = options.documents ?? {};
    const modules = options.modules ?? options.logicModules ?? {};
    const flatManifests = {};
    for (const item of normalizeManifestCollection(options.manifests ?? [])) {
        if (isPlainObject(item.manifest) && typeof item.manifest.type === 'string') {
            if (!Object.hasOwn(flatManifests, item.manifest.type))
                flatManifests[item.manifest.type] = item.manifest;
        }
    }
    const registry = buildRegistry(options.manifests ?? [], {
        documents,
        manifests: flatManifests,
    });
    registerBuiltins(registry);
    const usedTypes = new Map();
    collectDocumentTypes(rawDoc, usedTypes);
    let previousSize = -1;
    for (let iteration = 0; iteration < 16 && usedTypes.size !== previousSize; iteration += 1) {
        previousSize = usedTypes.size;
        for (const type of [...usedTypes.keys()]) {
            for (const entry of registry.byType.get(type) ?? []) {
                if (entry.manifest.tier !== 'composite')
                    continue;
                const compDoc = findCompositeDocument(entry.manifest, documents);
                if (compDoc !== null)
                    collectDocumentTypes(compDoc, usedTypes);
            }
        }
    }
    const initial = new Map();
    for (const [type, pins] of usedTypes) {
        const list = registry.byType.get(type) ?? [];
        if (list.length === 1 && list[0] !== undefined && isBuiltinEntry(list[0]))
            continue;
        const constraints = [];
        for (const pin of pins)
            constraints.push({ kind: 'exact', value: pin, path: `version:${type}` });
        initial.set(type, constraints);
    }
    const resolution = resolveConstraints(registry, initial);
    const entryFor = (type) => {
        const list = registry.byType.get(type) ?? [];
        if (list.length === 1 && list[0] !== undefined && isBuiltinEntry(list[0])) {
            const manifest = BUILTIN_NORMALIZED[type];
            if (manifest === undefined)
                return null;
            return { manifest, builtin: true };
        }
        const entry = resolution.resolved.get(type);
        if (entry !== undefined) {
            return { manifest: entry.manifest, version: entry.version, builtin: false };
        }
        const builtin = BUILTIN_NORMALIZED[type];
        if (builtin !== undefined)
            return { manifest: builtin, builtin: true };
        return null;
    };
    const initialDiagnostics = [
        ...validateDocument(rawDoc, {
            manifest: resolvedProfile.manifest,
            manifests: flatManifests,
            documents,
            modules,
            tokens: options.tokens,
            rawHtmlAllowlist: options.rawHtmlAllowlist,
        }),
    ];
    const shared = {
        registry,
        resolved: resolution.resolved,
        entryFor,
        documents,
        modules,
        tokens: options.tokens,
        rawHtmlAllowlist: options.rawHtmlAllowlist,
        diagnostics: [],
        seenDiagnostics: new Set(),
        seq: { value: 0 },
        repeatSeq: { value: 0 },
        usedComponents: new Map(),
        profileIntersection: new Set(PROFILE_IDS),
        validationMap: {},
    };
    for (const diagnostic of resolvedProfile.diagnostics)
        pushDiagnostic(shared, diagnostic);
    for (const diagnostic of initialDiagnostics)
        pushDiagnostic(shared, diagnostic);
    for (const diagnostic of registry.diagnostics)
        pushDiagnostic(shared, diagnostic);
    for (const diagnostic of resolution.diagnostics)
        pushDiagnostic(shared, diagnostic);
    const docLogic = buildDocLogic(rawDoc, modules);
    const docScope = {
        allowedFunctions: docLogic.allowedFunctions,
        computedLookup: docLogic.computedLookup,
        logicIndex: docLogic.logicIndex,
        docSlots: isPlainObject(rawDoc.slots) ? rawDoc.slots : {},
        boundary: null,
        expansion: null,
    };
    const docName = typeof rawDoc.name === 'string' ? rawDoc.name : '';
    const compositeManifest = findCompositeManifestForDoc(registry, docName);
    const requirements = compileRequirements(rawDoc, options, docScope, shared, compositeManifest);
    const preErrors = hasErrors(shared.diagnostics);
    let root;
    let compiledState;
    if (preErrors) {
        root = { kind: 'error', key: 'root', diagnostics: shared.diagnostics.filter((d) => d.severity === 'error') };
    }
    else {
        if (isPlainObject(rawDoc.state)) {
            const state = {};
            for (const [stateKey, rawState] of Object.entries(rawDoc.state)) {
                state[stateKey] = compileValueField(rawState, `state.${stateKey}`, docScope, shared);
            }
            compiledState = state;
        }
        const rawRoot = rawDoc.root;
        if (Array.isArray(rawRoot)) {
            const nodes = compileList(rawRoot, { kind: 'main' }, docScope, shared, 'root');
            if (nodes.length === 1) {
                root = nodes[0];
            }
            else {
                root = { kind: 'fragment', key: 'fragment:0', children: nodes };
            }
        }
        else {
            const nodes = compileList(rawRoot, { kind: 'main' }, docScope, shared, 'root');
            root = nodes[0] ?? {
                kind: 'error',
                key: 'fragment:0',
                diagnostics: [makeDiagnostic('UI_SCHEMA_INVALID', 'root', 'Document root did not compile.')],
            };
        }
        if (shared.profileIntersection.size === 0) {
            pushDiagnostic(shared, makeDiagnostic('UI_TYPE_UNSUPPORTED_PROFILE', 'root', 'No profile supports all components used by this document.'));
        }
    }
    const errors = shared.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
    const warnings = shared.diagnostics.filter((diagnostic) => diagnostic.severity !== 'error');
    if (errors.length > 0 && root.kind !== 'error') {
        root = { kind: 'error', key: 'root', diagnostics: errors };
    }
    const components = {};
    for (const [type, summary] of [...shared.usedComponents].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
        components[type] = summary;
    }
    const allowlist = options.rawHtmlAllowlist ?? {};
    const compiled = {
        document: { name: docName },
        profileSet: [...shared.profileIntersection].filter((id) => PROFILE_IDS.includes(id)),
        root,
        requirements,
        components,
        validation: shared.validationMap,
        rawHtmlAllowlist: {
            origins: allowlist.origins !== undefined ? [...allowlist.origins] : [],
            tags: allowlist.tags !== undefined ? [...allowlist.tags] : [],
            attributes: allowlist.attributes !== undefined ? [...allowlist.attributes] : [],
        },
        diagnostics: warnings,
    };
    const docInputs = {};
    if (isPlainObject(rawDoc.inputs)) {
        for (const [inputName, rawInput] of Object.entries(rawDoc.inputs)) {
            if (!isPlainObject(rawInput))
                continue;
            const decl = {};
            if (typeof rawInput.type === 'string')
                decl.type = rawInput.type;
            if (rawInput.required === true)
                decl.required = true;
            if (rawInput.bindable === true)
                decl.bindable = true;
            if (Object.hasOwn(rawInput, 'default'))
                decl.default = cloneJson(rawInput.default);
            docInputs[inputName] = decl;
        }
    }
    if (Object.keys(docInputs).length > 0)
        compiled.inputs = docInputs;
    if (compiledState !== undefined)
        compiled.state = compiledState;
    const logicModules = {};
    for (const [alias, mod] of docLogic.logicIndex.aliasModules)
        logicModules[alias] = mod;
    compiled.logic = {
        computed: docLogic.logicIndex.inlineComputed,
        handlers: docLogic.logicIndex.inlineHandlers,
        modules: logicModules,
    };
    return compiled;
}
