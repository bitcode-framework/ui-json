import { decodeJson, decodeJsonc, encodeJson } from '../../../packages/codec-jsonc/src/index.ts';
import { decodeYaml, encodeYaml } from '../../../packages/codec-yaml/src/index.ts';
import { decodeUiXml, encodeUiXml } from '../../../packages/codec-xml/src/index.ts';
import { compileDocument } from '../../../src/compiler/compile.ts';
import { renderPlan } from '../../../src/compiler/render-plan.ts';
import type { CompiledDocument, RenderNode, RenderPlanResult } from '../../../src/compiler/types.ts';
import { isExpressionError } from '../../../src/expressions/errors.ts';
import type { Diagnostic, ExpressionError } from '../../../src/expressions/errors.ts';
import { evaluateExpression } from '../../../src/expressions/evaluate.ts';
import { parseExpressionText } from '../../../src/expressions/text.ts';
import type { EvaluateHost, Expression, ExpressionScope } from '../../../src/expressions/types.ts';
import { validateExpression } from '../../../src/expressions/validate.ts';
import { cloneJsonValue, canonicalizeExpressions } from '../../../packages/cli/src/canonicalize.ts';
import { hasErrors, isPlainObject, makeCliDiagnostic } from '../../../packages/cli/src/diagnostics.ts';
import type { CliDiagnostic } from '../../../packages/cli/src/diagnostics.ts';
import { createSchemaValidators, isValidationKind } from '../../../packages/cli/src/schema-core.ts';
import type {
  SchemaValidateFunction,
  SchemaValidators,
  ValidationKind,
} from '../../../packages/cli/src/schema-core.ts';
import { validateDecodedValue } from '../../../packages/cli/src/validate-core.ts';
import { LogicRuntime } from '../../../src/runtime/logic.ts';
import { RuntimeError } from '../../../src/runtime/errors.ts';
import { renderSsrDocument } from '../../../src/runtime/ssr.ts';
import type { ActionResult } from '../../../src/runtime/types.ts';
import { previewToHtml, renderPlanToPreview } from '../../../packages/web/src/renderer.ts';

export const PLAYGROUND_SYNTAXES = ['json', 'jsonc', 'yaml', 'xml'] as const;
export type PlaygroundSyntax = (typeof PLAYGROUND_SYNTAXES)[number];

export const PLAYGROUND_PROFILES = [
  'web',
  'web-ssr',
  'flutter',
  'react-native',
  'email',
  'print',
] as const;
export type PlaygroundProfile = (typeof PLAYGROUND_PROFILES)[number];

export const PLAYGROUND_KINDS: readonly ValidationKind[] = [
  'ui-json',
  'logic',
  'manifest',
  'router',
  'profile',
  'render-plan',
  'conformance',
];

export function isPlaygroundSyntax(value: string): value is PlaygroundSyntax {
  return (PLAYGROUND_SYNTAXES as readonly string[]).includes(value);
}

export function isPlaygroundProfile(value: string): value is PlaygroundProfile {
  return (PLAYGROUND_PROFILES as readonly string[]).includes(value);
}

export function isPlaygroundKind(value: string): value is ValidationKind {
  return isValidationKind(value);
}

function diagnosticFromCore(diagnostic: Diagnostic): CliDiagnostic {
  return makeCliDiagnostic(diagnostic.code, diagnostic.message, {
    severity: diagnostic.severity,
    ...(diagnostic.path !== undefined ? { path: diagnostic.path } : {}),
    ...(diagnostic.nodePath !== undefined ? { nodePath: diagnostic.nodePath } : {}),
  });
}

function diagnosticFromExpressionError(error: ExpressionError): CliDiagnostic {
  return makeCliDiagnostic(error.code, error.message, {
    ...(error.path !== undefined ? { path: error.path } : {}),
    ...(error.nodePath !== undefined ? { nodePath: error.nodePath } : {}),
  });
}

export function errorToDiagnostic(error: unknown, fallbackCode: string): CliDiagnostic {
  if (isExpressionError(error)) return diagnosticFromExpressionError(error);
  if (error instanceof RuntimeError) {
    return makeCliDiagnostic(error.code, error.message, {
      ...(error.path !== undefined ? { path: error.path } : {}),
      ...(error.nodePath !== undefined ? { nodePath: error.nodePath } : {}),
    });
  }
  if (typeof error === 'object' && error !== null && !Array.isArray(error)) {
    const record = error as Record<string, unknown>;
    if (typeof record.code === 'string' && typeof record.message === 'string') {
      return makeCliDiagnostic(record.code, record.message, {
        ...(typeof record.path === 'string' ? { path: record.path } : {}),
        ...(typeof record.nodePath === 'string' ? { nodePath: record.nodePath } : {}),
        ...(typeof record.line === 'number' ? { line: record.line } : {}),
        ...(typeof record.column === 'number' ? { column: record.column } : {}),
      });
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return makeCliDiagnostic(fallbackCode, message);
}

export function dedupeDiagnostics(diagnostics: readonly CliDiagnostic[]): CliDiagnostic[] {
  const seen = new Set<string>();
  const out: CliDiagnostic[] = [];
  for (const diagnostic of diagnostics) {
    const key = `${diagnostic.code}|${diagnostic.path ?? ''}|${diagnostic.nodePath ?? ''}|${diagnostic.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(diagnostic);
  }
  return out;
}

export interface DecodePlaygroundResult {
  ok: boolean;
  value?: unknown;
  diagnostics: CliDiagnostic[];
}

export function decodePlaygroundText(syntax: PlaygroundSyntax, text: string): DecodePlaygroundResult {
  try {
    switch (syntax) {
      case 'json':
        return { ok: true, value: decodeJson(text), diagnostics: [] };
      case 'jsonc':
        return { ok: true, value: decodeJsonc(text), diagnostics: [] };
      case 'yaml':
        return { ok: true, value: decodeYaml(text), diagnostics: [] };
      case 'xml':
        return { ok: true, value: decodeUiXml(text), diagnostics: [] };
    }
  } catch (error) {
    return { ok: false, diagnostics: [errorToDiagnostic(error, 'CODEC_JSON_INVALID')] };
  }
}

export function encodePlaygroundText(syntax: PlaygroundSyntax, value: unknown): string {
  switch (syntax) {
    case 'json':
    case 'jsonc':
      return encodeJson(value);
    case 'yaml':
      return encodeYaml(value);
    case 'xml':
      return encodeUiXml(value, { root: 'ui-document' });
  }
}

export interface CanonicalizePlaygroundResult {
  value: unknown;
  canonicalJson: string;
  diagnostics: CliDiagnostic[];
}

/** Canonicalizes expression text to canonical AST and renders canonical JSON (2-space, UTF-16 sorted keys). */
export function canonicalizePlaygroundValue(value: unknown): CanonicalizePlaygroundResult {
  const canonical = canonicalizeExpressions(value);
  return {
    value: canonical.value,
    canonicalJson: encodeJson(canonical.value),
    diagnostics: canonical.diagnostics,
  };
}

export interface FormatPlaygroundResult {
  ok: boolean;
  value?: unknown;
  output?: string;
  canonicalJson?: string;
  diagnostics: CliDiagnostic[];
}

export function formatPlaygroundText(syntax: PlaygroundSyntax, text: string): FormatPlaygroundResult {
  const decoded = decodePlaygroundText(syntax, text);
  if (!decoded.ok) return { ok: false, diagnostics: decoded.diagnostics };
  const canonical = canonicalizePlaygroundValue(decoded.value);
  const diagnostics = dedupeDiagnostics(canonical.diagnostics);
  if (hasErrors(diagnostics)) {
    return { ok: false, value: canonical.value, canonicalJson: canonical.canonicalJson, diagnostics };
  }
  try {
    return {
      ok: true,
      value: canonical.value,
      output: encodePlaygroundText('json', canonical.value),
      canonicalJson: canonical.canonicalJson,
      diagnostics,
    };
  } catch (error) {
    return {
      ok: false,
      value: canonical.value,
      canonicalJson: canonical.canonicalJson,
      diagnostics: dedupeDiagnostics([...diagnostics, errorToDiagnostic(error, 'CODEC_JSON_INVALID')]),
    };
  }
}

export function createPlaygroundValidators(
  functions: Readonly<Partial<Record<ValidationKind, SchemaValidateFunction>>>,
): SchemaValidators {
  return createSchemaValidators(functions, 'generated-standalone');
}

export interface ValidatePlaygroundOptions {
  validators: SchemaValidators;
  kind?: ValidationKind | 'auto';
  profile?: string;
  file?: string;
}

export interface ValidatePlaygroundResult {
  ok: boolean;
  kind: ValidationKind | null;
  value?: unknown;
  diagnostics: CliDiagnostic[];
}

export function validatePlaygroundText(
  syntax: PlaygroundSyntax,
  text: string,
  options: ValidatePlaygroundOptions,
): ValidatePlaygroundResult {
  const decoded = decodePlaygroundText(syntax, text);
  if (!decoded.ok) {
    return { ok: false, kind: null, diagnostics: decoded.diagnostics };
  }
  const result = validateDecodedValue(decoded.value, {
    ...(options.kind !== undefined && options.kind !== 'auto' ? { kind: options.kind } : {}),
    ...(options.profile !== undefined ? { profile: options.profile } : {}),
    file: options.file ?? 'playground',
    validators: options.validators,
  });
  return {
    ok: !hasErrors(result.diagnostics),
    kind: result.kind,
    value: decoded.value,
    diagnostics: result.diagnostics,
  };
}

export const PLAYGROUND_MOCK_HOST: EvaluateHost = {
  now: () => new Date('2026-01-01T00:00:00.000Z'),
  locale: 'en',
};

function buildMockScope(): ExpressionScope {
  return {
    values: {
      greeting: 'Hello',
      customer: 'Ada Lovelace',
      username: 'Ada',
      total: 120,
      count: 0,
      open: false,
      busy: false,
      showDetails: true,
      quantity: 2,
      price: 40,
      items: [
        { id: 'sku-1', name: 'Widget', price: 40, qty: 2 },
        { id: 'sku-2', name: 'Gadget', price: 20, qty: 2 },
      ],
      rows: [
        { id: 'row-1', name: 'Alpha', amount: 10 },
        { id: 'row-2', name: 'Beta', amount: 20 },
      ],
      products: [
        { id: 'p-1', name: 'Widget', price: 40 },
        { id: 'p-2', name: 'Gadget', price: 20 },
      ],
      line: { price: 40, qty: 2 },
    },
    meta: {
      locale: 'en',
      dir: 'ltr',
      mode: 'edit',
      errors: {},
      pending: {},
      touched: {},
      dirty: {},
      data: {},
      ui: {},
      route: { path: '/products/sku-1', params: { id: 'sku-1' }, query: {} },
    },
    data: {
      customer: { id: 'C-1', name: 'Ada Lovelace' },
      orders: [],
    },
    services: {},
    permissions: {},
    args: {
      orderId: 'ORD-1',
      status: 'open',
      line: { price: 40, qty: 2 },
      x: 21,
      amount: 100,
      product: { id: 'p-1', name: 'Widget', price: 40 },
      row: { id: 'r-1', name: 'alpha' },
      idx: 0,
    },
  };
}

/** Fresh deep copy of the deterministic mock scope used by expression, render and logic previews. */
export function createPlaygroundMockScope(): ExpressionScope {
  return cloneJsonValue(buildMockScope());
}

export interface ExpressionPreviewResult {
  ok: boolean;
  ast?: Expression;
  canonicalJson?: string;
  value?: unknown;
  valueText?: string;
  diagnostics: CliDiagnostic[];
}

function formatJsonValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  const text = JSON.stringify(value, null, 2);
  return text === undefined ? String(value) : text;
}

export function previewExpressionText(
  text: string,
  options: { scope?: ExpressionScope; host?: EvaluateHost } = {},
): ExpressionPreviewResult {
  let ast: Expression;
  try {
    ast = parseExpressionText(text);
  } catch (error) {
    return { ok: false, diagnostics: [errorToDiagnostic(error, 'EXPR_TEXT_SYNTAX')] };
  }
  const validation = validateExpression(ast);
  const diagnostics: CliDiagnostic[] = [];
  for (const error of validation.errors) diagnostics.push(diagnosticFromExpressionError(error));
  for (const warning of validation.warnings) {
    diagnostics.push({ ...diagnosticFromExpressionError(warning), severity: 'warning' });
  }
  const canonicalJson = encodeJson(ast);
  if (validation.errors.length > 0) {
    return { ok: false, ast, canonicalJson, diagnostics };
  }
  try {
    const scope = options.scope ?? createPlaygroundMockScope();
    const value = evaluateExpression(ast, scope, options.host ?? PLAYGROUND_MOCK_HOST);
    return {
      ok: true,
      ast,
      canonicalJson,
      value,
      valueText: formatJsonValue(value),
      diagnostics,
    };
  } catch (error) {
    diagnostics.push(errorToDiagnostic(error, 'EXPR_NODE_INVALID'));
    return { ok: false, ast, canonicalJson, diagnostics };
  }
}

export interface LogicExportSummary {
  kind: 'computed' | 'handler';
  name: string;
  params: string[];
}

export interface LogicSourceInfo {
  computed: Record<string, unknown>;
  handlers: Record<string, unknown>;
  diagnostics: CliDiagnostic[];
}

/** Accepts a logic module document or a ui-json document carrying a `logic` section. */
export function extractLogicSource(value: unknown): LogicSourceInfo {
  if (!isPlainObject(value)) {
    return {
      computed: {},
      handlers: {},
      diagnostics: [
        makeCliDiagnostic('LOGIC_SCHEMA_INVALID', 'Logic source must be a JSON object.'),
      ],
    };
  }
  const logic = isPlainObject(value.logic) ? value.logic : value;
  const computed = isPlainObject(logic.computed) ? logic.computed : {};
  const handlers = isPlainObject(logic.handlers) ? logic.handlers : {};
  return { computed, handlers, diagnostics: [] };
}

function paramsOf(body: unknown): string[] {
  if (!isPlainObject(body)) return [];
  const params = body.params;
  if (!Array.isArray(params) || !params.every((item) => typeof item === 'string')) return [];
  return [...(params as string[])];
}

export function listLogicExports(value: unknown): LogicExportSummary[] {
  const source = extractLogicSource(value);
  const out: LogicExportSummary[] = [];
  for (const [name, body] of Object.entries(source.computed)) {
    out.push({ kind: 'computed', name, params: paramsOf(body) });
  }
  for (const [name, body] of Object.entries(source.handlers)) {
    out.push({ kind: 'handler', name, params: paramsOf(body) });
  }
  return out;
}

export function createMockCallAction(
  options: { host?: EvaluateHost } = {},
): (descriptor: Record<string, unknown>, scope: ExpressionScope) => Promise<ActionResult> {
  const host = options.host ?? PLAYGROUND_MOCK_HOST;
  return async (descriptor, scope) => {
    let input: unknown = descriptor.input ?? null;
    if (isPlainObject(input) && typeof input.$expr === 'string') {
      try {
        input = evaluateExpression(parseExpressionText(input.$expr), scope, host);
      } catch {
        input = descriptor.input;
      }
    }
    return {
      ok: true,
      data: {
        mocked: true,
        type: typeof descriptor.type === 'string' ? descriptor.type : 'unknown',
        name: typeof descriptor.name === 'string' ? descriptor.name : 'unknown',
        input,
      },
    };
  };
}

export interface LogicRunRequest {
  kind: 'computed' | 'handler';
  name: string;
  args?: unknown[];
}

export interface LogicRunOptions {
  scope?: ExpressionScope;
  host?: EvaluateHost;
  callAction?: (
    descriptor: Record<string, unknown>,
    scope: ExpressionScope,
  ) => Promise<ActionResult>;
}

export interface LogicRunResult {
  ok: boolean;
  kind: 'computed' | 'handler';
  name: string;
  args: unknown[];
  result?: unknown;
  resultText?: string;
  exports: LogicExportSummary[];
  diagnostics: CliDiagnostic[];
}

export async function runLogicPreview(
  value: unknown,
  request: LogicRunRequest,
  options: LogicRunOptions = {},
): Promise<LogicRunResult> {
  const source = extractLogicSource(value);
  const exportsList = listLogicExports(value);
  const args = [...(request.args ?? [])];
  const diagnostics: CliDiagnostic[] = [...source.diagnostics];
  const base = {
    kind: request.kind,
    name: request.name,
    args,
    exports: exportsList,
  };
  if (hasErrors(diagnostics)) {
    return { ...base, ok: false, diagnostics };
  }
  const scope = options.scope ?? createPlaygroundMockScope();
  const host = options.host ?? PLAYGROUND_MOCK_HOST;
  let runtime: LogicRuntime;
  try {
    runtime = new LogicRuntime(
      { computed: source.computed, handlers: source.handlers, modules: {} },
      { host, callAction: options.callAction ?? createMockCallAction({ host }) },
    );
  } catch (error) {
    return {
      ...base,
      ok: false,
      diagnostics: dedupeDiagnostics([...diagnostics, errorToDiagnostic(error, 'LOGIC_SCHEMA_INVALID')]),
    };
  }
  try {
    if (request.kind === 'computed') {
      const result = runtime.evaluateComputed(request.name, args, scope);
      return { ...base, ok: true, result, resultText: formatJsonValue(result), diagnostics };
    }
    const result = await runtime.executeHandler(request.name, args, scope);
    return { ...base, ok: true, result, resultText: formatJsonValue(result), diagnostics };
  } catch (error) {
    return {
      ...base,
      ok: false,
      diagnostics: dedupeDiagnostics([...diagnostics, errorToDiagnostic(error, 'LOGIC_EVAL_FAILED')]),
    };
  }
}

export interface CompilePlaygroundOptions {
  manifests?: unknown[];
  documents?: Record<string, unknown>;
}

export interface CompilePlaygroundResult {
  ok: boolean;
  compiled?: CompiledDocument;
  diagnostics: CliDiagnostic[];
}

export function compilePlaygroundDocument(
  value: unknown,
  options: CompilePlaygroundOptions = {},
): CompilePlaygroundResult {
  try {
    const compiled = compileDocument(value, {
      ...(options.manifests !== undefined ? { manifests: options.manifests } : {}),
      ...(options.documents !== undefined ? { documents: options.documents } : {}),
    });
    const diagnostics = dedupeDiagnostics(compiled.diagnostics.map(diagnosticFromCore));
    return { ok: !hasErrors(diagnostics), compiled, diagnostics };
  } catch (error) {
    return { ok: false, diagnostics: [errorToDiagnostic(error, 'UI_COMPILE_ERROR')] };
  }
}

export type PreviewKind = 'web' | 'web-ssr' | 'none';

export interface RenderPlaygroundOptions extends CompilePlaygroundOptions {
  scope?: ExpressionScope;
  host?: EvaluateHost;
}

export interface RenderPlaygroundResult {
  profile: PlaygroundProfile;
  ok: boolean;
  compiled?: CompiledDocument;
  plan?: RenderPlanResult;
  planText: string;
  previewKind: PreviewKind;
  previewHtml?: string;
  ssrStatus?: number;
  snapshotText?: string;
  diagnostics: CliDiagnostic[];
}

function collectRenderErrorDiagnostics(node: RenderNode, out: Diagnostic[] = []): Diagnostic[] {
  switch (node.kind) {
    case 'error':
      out.push(...node.diagnostics);
      break;
    case 'element':
      for (const child of node.children ?? []) collectRenderErrorDiagnostics(child, out);
      break;
    case 'fragment':
      for (const child of node.children) collectRenderErrorDiagnostics(child, out);
      break;
    case 'slot':
      for (const child of node.children ?? []) collectRenderErrorDiagnostics(child, out);
      for (const child of node.fallback ?? []) collectRenderErrorDiagnostics(child, out);
      break;
    case 'repeat':
      for (const item of node.items) collectRenderErrorDiagnostics(item.node, out);
      for (const child of node.empty ?? []) collectRenderErrorDiagnostics(child, out);
      break;
  }
  return out;
}

function planDiagnostics(plan: RenderPlanResult): CliDiagnostic[] {
  const out: CliDiagnostic[] = [];
  for (const diagnostic of plan.diagnostics ?? []) out.push(diagnosticFromCore(diagnostic));
  for (const diagnostic of collectRenderErrorDiagnostics(plan.root)) {
    out.push(diagnosticFromCore(diagnostic));
  }
  return out;
}

export function renderPlaygroundProfile(
  value: unknown,
  profile: PlaygroundProfile,
  options: RenderPlaygroundOptions = {},
): RenderPlaygroundResult {
  const compiledResult = compilePlaygroundDocument(value, options);
  const diagnostics: CliDiagnostic[] = [...compiledResult.diagnostics];
  if (compiledResult.compiled === undefined) {
    return {
      profile,
      ok: false,
      planText: '',
      previewKind: 'none',
      diagnostics: dedupeDiagnostics(diagnostics),
    };
  }
  const compiled = compiledResult.compiled;
  const scope = options.scope ?? createPlaygroundMockScope();
  const host = options.host ?? PLAYGROUND_MOCK_HOST;
  try {
    if (profile === 'web-ssr') {
      const ssr = renderSsrDocument(compiled, { scope });
      diagnostics.push(...ssr.diagnostics.map(diagnosticFromCore));
      diagnostics.push(...planDiagnostics(ssr.plan));
      const merged = dedupeDiagnostics(diagnostics);
      return {
        profile,
        ok: !hasErrors(merged),
        compiled,
        plan: ssr.plan,
        planText: encodeJson(ssr.plan),
        previewKind: 'web-ssr',
        previewHtml: ssr.html,
        ssrStatus: ssr.status,
        snapshotText: ssr.snapshotText,
        diagnostics: merged,
      };
    }
    const plan = renderPlan(compiled, { profile, scope, host });
    diagnostics.push(...planDiagnostics(plan));
    const merged = dedupeDiagnostics(diagnostics);
    if (profile === 'web') {
      const preview = renderPlanToPreview(plan);
      return {
        profile,
        ok: !hasErrors(merged),
        compiled,
        plan,
        planText: encodeJson(plan),
        previewKind: 'web',
        previewHtml: previewToHtml(preview),
        diagnostics: merged,
      };
    }
    return {
      profile,
      ok: !hasErrors(merged),
      compiled,
      plan,
      planText: encodeJson(plan),
      previewKind: 'none',
      diagnostics: merged,
    };
  } catch (error) {
    diagnostics.push(errorToDiagnostic(error, 'RENDER_ERROR'));
    return {
      profile,
      ok: false,
      compiled,
      planText: '',
      previewKind: 'none',
      diagnostics: dedupeDiagnostics(diagnostics),
    };
  }
}

export function renderPlaygroundProfiles(
  value: unknown,
  options: RenderPlaygroundOptions = {},
): Record<PlaygroundProfile, RenderPlaygroundResult> {
  const out = {} as Record<PlaygroundProfile, RenderPlaygroundResult>;
  for (const profile of PLAYGROUND_PROFILES) {
    out[profile] = renderPlaygroundProfile(value, profile, options);
  }
  return out;
}

const PERMALINK_PREFIX = '#playground=';
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const BASE64_LOOKUP: ReadonlyMap<string, number> = new Map(
  Array.from(BASE64_ALPHABET).map((char, index) => [char, index]),
);

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += BASE64_ALPHABET[b0 >> 2] ?? '';
    out += BASE64_ALPHABET[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)] ?? '';
    if (b1 !== undefined) out += BASE64_ALPHABET[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)] ?? '';
    if (b2 !== undefined) out += BASE64_ALPHABET[b2 & 63] ?? '';
  }
  return out;
}

function base64UrlToBytes(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  if (text.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = BASE64_LOOKUP.get(char);
    if (value === undefined) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

export interface PlaygroundShareState {
  syntax: PlaygroundSyntax;
  text: string;
  manifestText?: string;
  kind?: ValidationKind | 'auto';
  profile?: PlaygroundProfile;
}

export function encodePlaygroundPermalink(state: PlaygroundShareState): string {
  const payload: Record<string, unknown> = { syntax: state.syntax, text: state.text };
  if (state.kind !== undefined) payload.kind = state.kind;
  if (state.profile !== undefined) payload.profile = state.profile;
  if (state.manifestText !== undefined && state.manifestText.length > 0) {
    payload.manifestText = state.manifestText;
  }
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return `${PERMALINK_PREFIX}${bytesToBase64Url(bytes)}`;
}

export function decodePlaygroundPermalink(hash: string): PlaygroundShareState | null {
  if (!hash.startsWith(PERMALINK_PREFIX)) return null;
  const encoded = hash.slice(PERMALINK_PREFIX.length);
  const bytes = base64UrlToBytes(encoded);
  if (bytes === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const { syntax, text, manifestText, kind, profile } = parsed;
  if (typeof syntax !== 'string' || !isPlaygroundSyntax(syntax)) return null;
  if (typeof text !== 'string') return null;
  if (manifestText !== undefined && typeof manifestText !== 'string') return null;
  if (kind !== undefined && kind !== 'auto' && (typeof kind !== 'string' || !isValidationKind(kind))) {
    return null;
  }
  if (profile !== undefined && (typeof profile !== 'string' || !isPlaygroundProfile(profile))) {
    return null;
  }
  const state: PlaygroundShareState = { syntax, text };
  if (typeof manifestText === 'string') state.manifestText = manifestText;
  if (kind !== undefined) state.kind = kind as ValidationKind | 'auto';
  if (profile !== undefined) state.profile = profile as PlaygroundProfile;
  return state;
}
