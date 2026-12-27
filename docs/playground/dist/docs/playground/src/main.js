var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx, extraExtensions, ignoreCase) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        if (extraExtensions) {
            for (var extension in extraExtensions) {
                var suffix = path.slice(-extension.length);
                if (suffix === extension || ignoreCase && suffix.toLowerCase() === extension.toLowerCase()) {
                    var output = extraExtensions[extension];
                    return output === extension ? path : path.slice(0, -extension.length) + output;
                }
            }
        }
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { PLAYGROUND_EXAMPLES, findPlaygroundExample, } from './examples.js';
import { PLAYGROUND_KINDS, PLAYGROUND_PROFILES, PLAYGROUND_SYNTAXES, canonicalizePlaygroundValue, createPlaygroundValidators, decodePlaygroundPermalink, decodePlaygroundText, encodePlaygroundPermalink, formatPlaygroundText, isPlaygroundKind, isPlaygroundProfile, isPlaygroundSyntax, listLogicExports, previewExpressionText, renderPlaygroundProfile, runLogicPreview, validatePlaygroundText, } from './playground.js';
function byId(id) {
    const node = document.getElementById(id);
    if (node === null)
        throw new Error(`Missing element #${id}`);
    return node;
}
const exampleSelect = byId('example');
const exampleDescription = byId('example-description');
const syntaxSelect = byId('syntax');
const kindSelect = byId('kind');
const profileSelect = byId('profile');
const documentText = byId('document-text');
const manifestText = byId('manifest-text');
const statusText = byId('status');
const diagnosticsList = byId('diagnostics');
const canonicalOutput = byId('canonical-output');
const renderOverview = byId('render-overview');
const renderDiagnosticsList = byId('render-diagnostics');
const renderOutput = byId('render-output');
const previewNote = byId('preview-note');
const previewFrame = byId('preview-frame');
const previewHtml = byId('preview-html');
const expressionText = byId('expression-text');
const expressionDiagnostics = byId('expression-diagnostics');
const expressionOutput = byId('expression-output');
const logicExportSelect = byId('logic-export');
const logicArgsInput = byId('logic-args');
const logicDiagnostics = byId('logic-diagnostics');
const logicOutput = byId('logic-output');
const permalinkInput = byId('permalink');
const state = {
    syntax: 'json',
    kind: 'auto',
    profile: 'web',
    text: '',
    manifestText: '',
};
let validators = null;
let logicExports = [];
let lastRenderResults = {};
function populateSelect(select, values, labelOf = (value) => value) {
    select.replaceChildren();
    for (const value of values) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = labelOf(value);
        select.append(option);
    }
}
function populateStaticSelects() {
    populateSelect(exampleSelect, ['', ...PLAYGROUND_EXAMPLES.map((example) => example.id)], (id) => {
        if (id === '')
            return '(choose an example)';
        const example = findPlaygroundExample(id);
        return example === undefined ? id : `${example.title} (${example.syntax})`;
    });
    populateSelect(syntaxSelect, PLAYGROUND_SYNTAXES);
    populateSelect(kindSelect, ['auto', ...PLAYGROUND_KINDS]);
    populateSelect(profileSelect, PLAYGROUND_PROFILES);
}
function renderDiagnostics(list, diagnostics) {
    list.replaceChildren();
    if (diagnostics.length === 0) {
        const item = document.createElement('li');
        item.className = 'diagnostic-empty';
        item.textContent = 'No diagnostics.';
        list.append(item);
        return;
    }
    for (const diagnostic of diagnostics) {
        const item = document.createElement('li');
        item.className = `severity-${diagnostic.severity}`;
        const parts = [`[${diagnostic.severity}]`, diagnostic.code];
        if (diagnostic.path !== undefined)
            parts.push(`path=${diagnostic.path}`);
        if (diagnostic.nodePath !== undefined)
            parts.push(`nodePath=${diagnostic.nodePath}`);
        if (diagnostic.line !== undefined) {
            parts.push(`line=${String(diagnostic.line)}:${String(diagnostic.column ?? 1)}`);
        }
        item.textContent = `${parts.join(' ')} - ${diagnostic.message}`;
        list.append(item);
    }
}
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
function currentManifests() {
    const manifestSource = state.manifestText.trim();
    if (manifestSource.length === 0)
        return { diagnostics: [] };
    try {
        const parsed = JSON.parse(manifestSource);
        return { manifests: [parsed], diagnostics: [] };
    }
    catch (error) {
        return {
            diagnostics: [
                {
                    code: 'UI_MANIFEST_INVALID',
                    severity: 'error',
                    message: `Manifest JSON could not be parsed: ${errorMessage(error)}`,
                    file: 'manifest',
                },
            ],
        };
    }
}
function refreshLogicExports(value) {
    logicExports = listLogicExports(value);
    logicExportSelect.replaceChildren();
    if (logicExports.length === 0) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = '(no computed/handlers)';
        logicExportSelect.append(option);
        return;
    }
    for (const entry of logicExports) {
        const option = document.createElement('option');
        option.value = `${entry.kind}:${entry.name}`;
        option.textContent = `${entry.kind} ${entry.name}(${entry.params.join(', ')})`;
        logicExportSelect.append(option);
    }
}
function runValidate() {
    if (validators === null)
        return;
    state.text = documentText.value;
    state.manifestText = manifestText.value;
    const result = validatePlaygroundText(state.syntax, state.text, {
        validators,
        kind: state.kind,
        profile: state.profile,
        file: `playground.${state.syntax}`,
    });
    renderDiagnostics(diagnosticsList, result.diagnostics);
    if (result.value === undefined) {
        canonicalOutput.textContent = '';
        refreshLogicExports(null);
        statusText.textContent = `Decode failed (${state.syntax}).`;
        return;
    }
    const canonical = canonicalizePlaygroundValue(result.value);
    canonicalOutput.textContent = canonical.canonicalJson;
    const extraDiagnostics = canonical.diagnostics.filter((diagnostic) => !result.diagnostics.some((item) => item.code === diagnostic.code && item.path === diagnostic.path));
    if (extraDiagnostics.length > 0) {
        renderDiagnostics(diagnosticsList, [...result.diagnostics, ...extraDiagnostics]);
    }
    refreshLogicExports(result.value);
    const errorCount = result.diagnostics.filter((item) => item.severity === 'error').length;
    const warningCount = result.diagnostics.filter((item) => item.severity === 'warning').length;
    statusText.textContent =
        `${result.kind ?? 'unknown kind'}: ${errorCount} error(s), ${warningCount} warning(s).`;
}
function renderSelectedProfile() {
    const result = lastRenderResults[state.profile];
    if (result === undefined) {
        renderDiagnostics(renderDiagnosticsList, []);
        renderOutput.textContent = '';
        previewNote.textContent = 'Render a profile to see its RenderPlan and preview.';
        previewFrame.removeAttribute('srcdoc');
        previewHtml.textContent = '';
        return;
    }
    renderDiagnostics(renderDiagnosticsList, result.diagnostics);
    renderOutput.textContent = result.planText;
    if (result.previewKind === 'web') {
        previewNote.textContent =
            'web preview via @bitcode/ui-json-web renderPlanToPreview (preview renderer, not production).';
        previewFrame.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:12px;font-family:system-ui,sans-serif;}</style></head><body>${result.previewHtml ?? ''}</body></html>`;
        previewHtml.textContent = result.previewHtml ?? '';
    }
    else if (result.previewKind === 'web-ssr') {
        previewNote.textContent = `web-ssr preview via core renderSsrDocument (HTTP status ${String(result.ssrStatus ?? 200)}).`;
        previewFrame.srcdoc = result.previewHtml ?? '';
        previewHtml.textContent = result.previewHtml ?? '';
    }
    else {
        previewNote.textContent = `No visual preview for '${state.profile}'; inspect the RenderPlan JSON.`;
        previewFrame.removeAttribute('srcdoc');
        previewHtml.textContent = '';
    }
}
function renderAllProfiles() {
    lastRenderResults = {};
    renderOverview.replaceChildren();
    if (validators === null)
        return;
    state.text = documentText.value;
    state.manifestText = manifestText.value;
    const decoded = decodePlaygroundText(state.syntax, state.text);
    if (!decoded.ok || decoded.value === undefined) {
        renderDiagnostics(renderOverview, decoded.diagnostics);
        renderSelectedProfile();
        return;
    }
    const manifestSource = currentManifests();
    if (manifestSource.diagnostics.length > 0) {
        renderDiagnostics(renderOverview, manifestSource.diagnostics);
        renderSelectedProfile();
        return;
    }
    const value = decoded.value;
    const documents = typeof value === 'object' && value !== null && !Array.isArray(value) &&
        typeof value.name === 'string'
        ? { [value.name]: value }
        : undefined;
    for (const profile of PLAYGROUND_PROFILES) {
        try {
            lastRenderResults[profile] = renderPlaygroundProfile(value, profile, {
                ...(manifestSource.manifests !== undefined ? { manifests: manifestSource.manifests } : {}),
                ...(documents !== undefined ? { documents } : {}),
            });
        }
        catch (error) {
            renderOverview.replaceChildren();
            const item = document.createElement('li');
            item.className = 'severity-error';
            item.textContent = `[error] RENDER_ERROR - ${errorMessage(error)}`;
            renderOverview.append(item);
            renderSelectedProfile();
            return;
        }
    }
    for (const profile of PLAYGROUND_PROFILES) {
        const result = lastRenderResults[profile];
        if (result === undefined)
            continue;
        const item = document.createElement('li');
        item.className = result.ok ? 'severity-info' : 'severity-error';
        const codes = result.diagnostics.map((diagnostic) => diagnostic.code);
        item.textContent =
            `${profile}: ${result.ok ? 'ok' : 'failed'}` +
                (codes.length > 0 ? ` (${codes.join(', ')})` : '');
        renderOverview.append(item);
    }
    renderSelectedProfile();
}
function runExpressionPreview() {
    const result = previewExpressionText(expressionText.value);
    renderDiagnostics(expressionDiagnostics, result.diagnostics);
    const lines = [];
    if (result.canonicalJson !== undefined) {
        lines.push('Canonical AST:');
        lines.push(result.canonicalJson);
    }
    if (result.ok) {
        lines.push('');
        lines.push(`Value: ${result.valueText ?? 'undefined'}`);
    }
    expressionOutput.textContent = lines.join('\n');
}
async function runLogic() {
    const selected = logicExportSelect.value;
    const separator = selected.indexOf(':');
    if (separator <= 0) {
        logicOutput.textContent = 'No logic export selected.';
        renderDiagnostics(logicDiagnostics, []);
        return;
    }
    const kind = selected.slice(0, separator);
    const name = selected.slice(separator + 1);
    let args = [];
    try {
        const parsed = JSON.parse(logicArgsInput.value.trim() === '' ? '[]' : logicArgsInput.value);
        if (!Array.isArray(parsed)) {
            renderDiagnostics(logicDiagnostics, [
                {
                    code: 'LOGIC_SCHEMA_INVALID',
                    severity: 'error',
                    message: 'Args must be a JSON array.',
                },
            ]);
            logicOutput.textContent = '';
            return;
        }
        args = parsed;
    }
    catch (error) {
        renderDiagnostics(logicDiagnostics, [
            {
                code: 'LOGIC_SCHEMA_INVALID',
                severity: 'error',
                message: `Args JSON could not be parsed: ${errorMessage(error)}`,
            },
        ]);
        logicOutput.textContent = '';
        return;
    }
    const decoded = decodePlaygroundText(state.syntax, state.text);
    if (!decoded.ok || decoded.value === undefined) {
        renderDiagnostics(logicDiagnostics, decoded.diagnostics);
        logicOutput.textContent = '';
        return;
    }
    const result = await runLogicPreview(decoded.value, {
        kind: kind === 'handler' ? 'handler' : 'computed',
        name,
        args,
    });
    renderDiagnostics(logicDiagnostics, result.diagnostics);
    logicOutput.textContent = result.ok
        ? `${result.kind} ${result.name}(${result.args.map((arg) => JSON.stringify(arg)).join(', ')}) = ${result.resultText ?? 'undefined'}`
        : `Failed: ${result.diagnostics.map((diagnostic) => diagnostic.code).join(', ')}`;
}
let pendingValidateTimer;
function scheduleValidate() {
    if (pendingValidateTimer !== undefined)
        window.clearTimeout(pendingValidateTimer);
    pendingValidateTimer = window.setTimeout(() => {
        pendingValidateTimer = undefined;
        state.text = documentText.value;
        runValidate();
    }, 200);
}
function applyExample(example) {
    state.syntax = example.syntax;
    state.kind = example.kind;
    state.text = example.text;
    state.manifestText = example.manifestText ?? '';
    if (example.profile !== undefined)
        state.profile = example.profile;
    syntaxSelect.value = state.syntax;
    kindSelect.value = state.kind;
    profileSelect.value = state.profile;
    documentText.value = state.text;
    manifestText.value = state.manifestText;
    exampleDescription.textContent = example.description;
    if (example.expression !== undefined)
        expressionText.value = example.expression;
    if (example.logicRequest !== undefined) {
        logicArgsInput.value = JSON.stringify(example.logicRequest.args);
    }
    runValidate();
    renderAllProfiles();
    runExpressionPreview();
    if (example.logicRequest !== undefined) {
        logicExportSelect.value = `${example.logicRequest.kind}:${example.logicRequest.name}`;
        void runLogic();
    }
}
function decodePermalinkAndApply() {
    const parsed = decodePlaygroundPermalink(window.location.hash);
    if (parsed === null) {
        statusText.textContent = 'No valid permalink in the URL hash.';
        return false;
    }
    state.syntax = parsed.syntax;
    state.text = parsed.text;
    state.manifestText = parsed.manifestText ?? '';
    if (parsed.kind !== undefined)
        state.kind = parsed.kind;
    if (parsed.profile !== undefined)
        state.profile = parsed.profile;
    syntaxSelect.value = state.syntax;
    kindSelect.value = state.kind;
    profileSelect.value = state.profile;
    documentText.value = state.text;
    manifestText.value = state.manifestText;
    runValidate();
    renderAllProfiles();
    return true;
}
function createPermalink() {
    state.text = documentText.value;
    state.manifestText = manifestText.value;
    const hash = encodePlaygroundPermalink({
        syntax: state.syntax,
        text: state.text,
        manifestText: state.manifestText,
        kind: state.kind,
        profile: state.profile,
    });
    permalinkInput.value = `${window.location.href.split('#')[0] ?? ''}${hash}`;
    window.history.replaceState(null, '', hash);
    statusText.textContent = 'Permalink updated (URL hash).';
}
async function loadValidators() {
    const moduleUrl = new URL('../../../generated/schemas/index.js', import.meta.url).href;
    const module = (await import(__rewriteRelativeImportExtension(moduleUrl)));
    const functions = {};
    for (const kind of PLAYGROUND_KINDS) {
        const identifier = kind.replace(/-([a-z])/g, (_match, char) => char.toUpperCase());
        const candidate = module[identifier];
        if (typeof candidate === 'function') {
            functions[kind] = candidate;
        }
    }
    return createPlaygroundValidators(functions);
}
function wireEvents() {
    exampleSelect.addEventListener('change', () => {
        const example = findPlaygroundExample(exampleSelect.value);
        if (example !== undefined)
            applyExample(example);
    });
    syntaxSelect.addEventListener('change', () => {
        if (isPlaygroundSyntax(syntaxSelect.value))
            state.syntax = syntaxSelect.value;
        runValidate();
    });
    kindSelect.addEventListener('change', () => {
        if (kindSelect.value === 'auto')
            state.kind = 'auto';
        else if (isPlaygroundKind(kindSelect.value))
            state.kind = kindSelect.value;
        runValidate();
    });
    profileSelect.addEventListener('change', () => {
        if (isPlaygroundProfile(profileSelect.value))
            state.profile = profileSelect.value;
        renderAllProfiles();
    });
    documentText.addEventListener('input', scheduleValidate);
    manifestText.addEventListener('input', () => {
        state.manifestText = manifestText.value;
    });
    byId('btn-validate').addEventListener('click', () => {
        state.text = documentText.value;
        state.manifestText = manifestText.value;
        runValidate();
    });
    byId('btn-format').addEventListener('click', () => {
        state.text = documentText.value;
        const result = formatPlaygroundText(state.syntax, state.text);
        renderDiagnostics(diagnosticsList, result.diagnostics);
        if (result.output !== undefined) {
            state.text = result.output;
            state.syntax = 'json';
            syntaxSelect.value = 'json';
            documentText.value = result.output;
            canonicalOutput.textContent = result.canonicalJson ?? result.output;
            statusText.textContent = 'Formatted into canonical JSON (2-space indent, UTF-16 key order).';
            runValidate();
        }
        else {
            statusText.textContent = 'Formatting failed; see diagnostics.';
        }
    });
    byId('btn-render').addEventListener('click', () => {
        state.text = documentText.value;
        state.manifestText = manifestText.value;
        renderAllProfiles();
    });
    byId('btn-share').addEventListener('click', createPermalink);
    byId('btn-load-permalink').addEventListener('click', () => {
        decodePermalinkAndApply();
    });
    window.addEventListener('hashchange', () => {
        decodePermalinkAndApply();
    });
    byId('btn-eval-expression').addEventListener('click', runExpressionPreview);
    byId('btn-run-logic').addEventListener('click', () => {
        void runLogic();
    });
}
async function main() {
    populateStaticSelects();
    wireEvents();
    renderDiagnostics(diagnosticsList, []);
    renderDiagnostics(renderDiagnosticsList, []);
    renderDiagnostics(expressionDiagnostics, []);
    renderDiagnostics(logicDiagnostics, []);
    try {
        validators = await loadValidators();
    }
    catch (error) {
        statusText.textContent = `Failed to load schema validators: ${errorMessage(error)}`;
        return;
    }
    if (!decodePermalinkAndApply()) {
        const initial = PLAYGROUND_EXAMPLES[0];
        if (initial !== undefined) {
            exampleSelect.value = initial.id;
            applyExample(initial);
        }
    }
}
void main();
