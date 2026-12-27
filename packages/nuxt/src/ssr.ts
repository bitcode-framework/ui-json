import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveCodegenOutDir } from '../../web/src/codegen.ts';
import type { CodegenDiagnostic, CodegenOptions, ResolvedCodegenDirs } from '../../web/src/codegen.ts';
import { resolveRoute } from '../../../src/router/resolve.ts';
import type { GuardResolver, RouteResolution } from '../../../src/router/types.ts';
import type { CompiledDocument, CompiledRouteDataSourceRequirement, RenderPlanResult } from '../../../src/compiler/types.ts';
import { escapeJsonIsland, renderSsrDocument, renderSsrDocumentAsync } from '../../../src/runtime/ssr.ts';
import type { SsrRedirectInfo, SsrRouteRenderInfo } from '../../../src/runtime/ssr.ts';
import type { HydrationSnapshot } from '../../../src/profile/hydration.ts';
import type { Diagnostic } from '../../../src/expressions/errors.ts';
import type { ExpressionScope } from '../../../src/expressions/types.ts';
import type { RuntimeHost } from '../../../src/runtime/types.ts';
import { makeDiagnostic } from '../../../src/validation/common.ts';

export const HYDRATION_STATE_PREFIX = 'ui-json:';
export const HYDRATION_ISLAND_ATTR = 'data-bc-hydration';
export const HYDRATION_STATE_ATTR = 'data-bc-hydration-state';
export const DEFAULT_ROUTE_PREFIX = '/_ui-json';
export const DOCUMENT_ROUTE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export type PreloadPolicyValue = 'ssr' | 'both' | 'client';

export interface NuxtCodegenConfig {
  /** Directory containing `<outDir>/<name>/compiled.json`. Default `uiJson.codegen.outDir` or `src/generated/ui`. */
  codegenOutDir?: string;
  /** Alias for `codegenOutDir`. */
  outDir?: string;
  /** Source documents folder used when resolving `ui-json.workspace.json`. Default `src/ui`. */
  documentsDir?: string;
  /** Explicit `ui-json.workspace.json` path. */
  workspace?: string;
  /** Base directory for relative paths. Default `process.cwd()`. */
  cwd?: string;
}

export interface UseHeadInput {
  title?: string;
  meta?: Array<Record<string, unknown>>;
  link?: Array<Record<string, unknown>>;
  script?: Array<Record<string, unknown>>;
  htmlAttrs?: Record<string, string>;
}

export interface LoadCompiledDocumentResult {
  ok: boolean;
  documentName: string;
  compiled: CompiledDocument | null;
  file: string | null;
  outDir: string;
  diagnostics: Diagnostic[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `useState` key holding the serialized hydration payload for a document. */
export function hydrationStateKey(documentName: string): string {
  return `${HYDRATION_STATE_PREFIX}${documentName}`;
}

/** Converts a codegen diagnostic into the shared tooling diagnostic shape. */
export function codegenDiagnosticToDiagnostic(diagnostic: CodegenDiagnostic): Diagnostic {
  const out: Diagnostic = {
    code: diagnostic.code,
    message: diagnostic.message,
    severity: diagnostic.severity === 'warning' ? 'warning' : 'error',
  };
  const location = diagnostic.file;
  if (diagnostic.path !== undefined) out.path = diagnostic.path;
  else if (location !== undefined) out.path = location;
  if (diagnostic.line !== undefined) {
    const position = diagnostic.column !== undefined
      ? `${location ?? ''}:${diagnostic.line}:${diagnostic.column}`
      : `${location ?? ''}:${diagnostic.line}`;
    out.message = `${out.message} (${position})`;
  }
  return out;
}

/** Resolves the generated output directory the same way the codegen does (workspace aware). */
export function resolveNuxtCodegenDirs(options: NuxtCodegenConfig = {}): ResolvedCodegenDirs {
  const codegenOptions: CodegenOptions = {
    ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
    ...(options.documentsDir !== undefined ? { documentsDir: options.documentsDir } : {}),
    ...(options.workspace !== undefined ? { workspace: options.workspace } : {}),
    ...(options.outDir !== undefined ? { outDir: options.outDir } : {}),
    ...(options.codegenOutDir !== undefined ? { outDir: options.codegenOutDir } : {}),
  };
  return resolveCodegenOutDir(codegenOptions);
}

function isCompiledDocument(value: unknown): value is CompiledDocument {
  if (!isRecord(value)) return false;
  if (!isRecord(value.document)) return false;
  if (!isRecord(value.root)) return false;
  return typeof value.document.name === 'string' && value.document.name.length > 0;
}

/** Loads the precompiled `<outDir>/<name>/compiled.json` produced by Q66 codegen. */
export function loadCompiledDocument(
  documentName: string,
  options: NuxtCodegenConfig = {},
): LoadCompiledDocumentResult {
  const dirs = resolveNuxtCodegenDirs(options);
  const diagnostics: Diagnostic[] = dirs.diagnostics.map(codegenDiagnosticToDiagnostic);

  if (
    typeof documentName !== 'string' ||
    !DOCUMENT_ROUTE_NAME_RE.test(documentName) ||
    documentName.includes('..')
  ) {
    diagnostics.push(
      makeDiagnostic(
        'UI_NUXT_DOCUMENT_NAME_INVALID',
        'document',
        `Document name '${String(documentName)}' is not a safe route segment.`,
      ),
    );
    return {
      ok: false,
      documentName,
      compiled: null,
      file: null,
      outDir: dirs.outDir,
      diagnostics,
    };
  }

  const file = join(dirs.outDir, documentName, 'compiled.json');
  if (!existsSync(file)) {
    diagnostics.push(
      makeDiagnostic(
        'UI_NUXT_DOCUMENT_NOT_FOUND',
        documentName,
        `Compiled document '${documentName}' was not found at ${file}. Run ui-json codegen before starting the server.`,
      ),
    );
    return {
      ok: false,
      documentName,
      compiled: null,
      file: null,
      outDir: dirs.outDir,
      diagnostics,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    diagnostics.push(
      makeDiagnostic(
        'UI_NUXT_DOCUMENT_INVALID',
        documentName,
        `Compiled document '${documentName}' is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    return {
      ok: false,
      documentName,
      compiled: null,
      file,
      outDir: dirs.outDir,
      diagnostics,
    };
  }
  if (!isCompiledDocument(parsed)) {
    diagnostics.push(
      makeDiagnostic(
        'UI_NUXT_DOCUMENT_INVALID',
        documentName,
        `Compiled document '${documentName}' does not look like a CompiledDocument (missing document.name or root).`,
      ),
    );
    return {
      ok: false,
      documentName,
      compiled: null,
      file,
      outDir: dirs.outDir,
      diagnostics,
    };
  }
  const ok = !diagnostics.some((diagnostic) => diagnostic.severity === 'error');
  return {
    ok,
    documentName,
    compiled: ok ? parsed : null,
    file,
    outDir: dirs.outDir,
    diagnostics,
  };
}

function translateHeadText(value: unknown, translate: (key: string) => string): string | null {
  if (typeof value === 'string') return value;
  if (isRecord(value) && typeof value.key === 'string') return translate(value.key);
  return null;
}

/**
 * Converts a ui-json `HeadDescriptor` (router-v1 6) into a Nuxt `useHead()` input object.
 * `{ key }` texts are resolved through `translate` (default identity) - no i18n runtime is
 * assumed by this module.
 */
export function toUseHeadInput(
  head: unknown,
  translate: (key: string) => string = (key) => key,
): UseHeadInput {
  if (!isRecord(head)) return {};
  const out: UseHeadInput = {};
  const title = translateHeadText(head.title, translate);
  if (title !== null) out.title = title;
  const meta: Array<Record<string, unknown>> = [];
  const description = translateHeadText(head.description, translate);
  if (description !== null) meta.push({ name: 'description', content: description });
  if (typeof head.robots === 'string') meta.push({ name: 'robots', content: head.robots });
  if (isRecord(head.openGraph)) {
    for (const key of Object.keys(head.openGraph).sort()) {
      const value = head.openGraph[key];
      if (typeof value === 'string') meta.push({ property: `og:${key}`, content: value });
    }
  }
  if (isRecord(head.twitter)) {
    for (const key of Object.keys(head.twitter).sort()) {
      const value = head.twitter[key];
      if (typeof value === 'string') meta.push({ name: `twitter:${key}`, content: value });
    }
  }
  if (meta.length > 0) out.meta = meta;
  if (typeof head.canonical === 'string') {
    out.link = [{ rel: 'canonical', href: head.canonical }];
  }
  if (head.jsonLd !== undefined && head.jsonLd !== null) {
    out.script = [{ type: 'application/ld+json', innerHTML: escapeJsonIsland(JSON.stringify(head.jsonLd)) }];
  }
  const htmlAttrs: Record<string, string> = {};
  if (typeof head.lang === 'string') htmlAttrs.lang = head.lang;
  if (head.dir === 'ltr' || head.dir === 'rtl') htmlAttrs.dir = head.dir;
  if (Object.keys(htmlAttrs).length > 0) out.htmlAttrs = htmlAttrs;
  return out;
}

/** Extracts the route preload policy map (`ssr` | `both` | `client`) from a compiled document. */
export function buildPreloadPolicy(compiled: CompiledDocument): Record<string, PreloadPolicyValue> {
  const policy: Record<string, PreloadPolicyValue> = {};
  const entries = compiled.requirements.route.dataSources ?? [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const key = entry.key;
    const preload = entry.preload;
    if (typeof key !== 'string') continue;
    if (preload === 'ssr' || preload === 'both' || preload === 'client') policy[key] = preload;
  }
  return policy;
}

function hasPreloadableSources(compiled: CompiledDocument, policy: Record<string, PreloadPolicyValue>): boolean {
  const keys = new Set<string>();
  for (const requirement of compiled.requirements.dataSources) keys.add(requirement.key);
  for (const entry of compiled.requirements.route.dataSources ?? []) {
    if (isRecord(entry) && typeof entry.key === 'string') keys.add(entry.key);
  }
  for (const key of keys) {
    const value = policy[key] ?? 'ssr';
    if (value === 'ssr' || value === 'both') return true;
  }
  return false;
}

/** Splits a raw request path into its pathname and query map. */
export function splitRequestPath(rawPath: string): { pathname: string; query: Record<string, string> } {
  const url = new URL(rawPath, 'http://localhost');
  const query: Record<string, string> = {};
  for (const [key, value] of url.searchParams) query[key] = value;
  return { pathname: url.pathname, query };
}

/** Extracts the document name segment from `/<routePrefix>/<document>[/...]`. */
export function documentNameFromPath(
  pathname: string,
  routePrefix: string = DEFAULT_ROUTE_PREFIX,
): string | null {
  const prefix = routePrefix.endsWith('/') ? routePrefix.slice(0, -1) : routePrefix;
  if (pathname === prefix || pathname === `${prefix}/`) return null;
  if (!pathname.startsWith(`${prefix}/`)) return null;
  const rest = pathname.slice(prefix.length + 1);
  const segment = rest.split('/')[0] ?? '';
  if (segment === '') return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function componentTypeToDocumentName(type: unknown): string | null {
  if (typeof type !== 'string' || type.length === 0) return null;
  const segments = type.split('/');
  const last = segments[segments.length - 1] ?? '';
  return last.length > 0 ? last : null;
}

function kebabCaseRouteName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[_\s]+/g, '-')
    .toLowerCase();
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface UiJsonSsrRequest {
  /** Explicit document name; when omitted the name is resolved from the path (or router). */
  document?: string;
  /** Raw request path, e.g. `/_ui-json/page` or `/sales/orders/1`. */
  path?: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
  locale?: string;
  dir?: 'ltr' | 'rtl';
  clock?: number;
  scope?: Partial<ExpressionScope>;
  route?: SsrRouteRenderInfo;
  head?: Record<string, unknown> | null;
  catalogVersion?: string;
  maxSnapshotBytes?: number;
  preload?: Record<string, PreloadPolicyValue>;
  loader?: RuntimeHost['dataSources'];
  canLoadSource?: (source: string, key: string) => boolean;
  status?: number;
  redirect?: SsrRedirectInfo;
  guardTimeout?: boolean;
  forbidden?: boolean;
  notFound?: boolean;
  error?: boolean;
  translate?: (key: string) => string;
}

export interface UiJsonHydrationPayload {
  stateKey: string;
  snapshot: HydrationSnapshot;
  snapshotText: string;
  payloadText: string;
  islandHtml: string;
}

export interface UiJsonSsrResponse {
  ok: boolean;
  documentName: string;
  status: number;
  headers: Record<string, string>;
  body: string;
  html: string;
  head: Record<string, unknown> | null;
  useHead: UseHeadInput;
  hydration: UiJsonHydrationPayload | null;
  plan: RenderPlanResult | null;
  diagnostics: Diagnostic[];
  compiledPath: string | null;
  route?: RouteResolution;
}

export interface UiJsonSsrHandlerOptions extends NuxtCodegenConfig {
  /** Route prefix for document requests. Default `/_ui-json`. */
  routePrefix?: string;
  /** Data source loader used for SSR preload (hooks stay inert). */
  loader?: RuntimeHost['dataSources'];
  canLoadSource?: (source: string, key: string) => boolean;
  clock?: number;
  translate?: (key: string) => string;
  /** Optional RouterDocument (raw or compiled). When set, requests are resolved through it. */
  router?: unknown;
  guardResolver?: GuardResolver;
  /** Optional route-name -> document-name map for router-driven rendering. */
  routeDocuments?: Record<string, string>;
}

function emptyHeaders(): Record<string, string> {
  return { 'content-type': 'text/html; charset=utf-8' };
}

interface NuxtRouteRequirement extends CompiledRouteDataSourceRequirement {
  source?: string;
  params?: Record<string, unknown>;
  when?: boolean;
}

function failureResponse(
  documentName: string,
  status: number,
  diagnostics: Diagnostic[],
  compiledPath: string | null,
  route?: RouteResolution,
): UiJsonSsrResponse {
  const response: UiJsonSsrResponse = {
    ok: false,
    documentName,
    status,
    headers: emptyHeaders(),
    body: '',
    html: '',
    head: null,
    useHead: {},
    hydration: null,
    plan: null,
    diagnostics,
    compiledPath,
  };
  if (route !== undefined) response.route = route;
  return response;
}

function requestDiagnosticsHasCode(diagnostics: readonly Diagnostic[], code: string): boolean {
  return diagnostics.some((diagnostic) => diagnostic.code === code);
}

/**
 * Creates the server-render function used by the Nuxt module. It loads the precompiled
 * `compiled.json` for the requested document (or resolves a RouterDocument request), preloads
 * `requirements.dataSources[]` with `preload: "ssr" | "both"` through the injected loader,
 * renders the `web-ssr` plan with the core `renderSsrDocument`/`renderSsrDocumentAsync`, and
 * returns the HTML, head for `useHead`, HTTP status and the safely escaped hydration payload.
 */
export function createUiJsonSsrHandler(
  options: UiJsonSsrHandlerOptions = {},
): (request?: UiJsonSsrRequest) => Promise<UiJsonSsrResponse> {
  const routePrefix = options.routePrefix ?? DEFAULT_ROUTE_PREFIX;

  return async function handleUiJsonSsr(request: UiJsonSsrRequest = {}): Promise<UiJsonSsrResponse> {
    const rawPath = request.path ?? '';
    const split = rawPath === '' ? { pathname: '', query: {} } : splitRequestPath(rawPath);
    const query: Record<string, string> = { ...split.query, ...(request.query ?? {}) };
    const params: Record<string, string> = { ...(request.params ?? {}) };

    let routeResolution: RouteResolution | undefined;
    let documentName: string | null = null;
    let routeHead: Record<string, unknown> | null | undefined;
    let routeInputs: Record<string, unknown> = {};
    let routeDiagnostics: Diagnostic[] = [];
    let routePreload: Record<string, PreloadPolicyValue> = {};
    let routeInfo: SsrRouteRenderInfo | undefined = request.route;

    if (request.document === undefined && options.router !== undefined) {
      const location = rawPath !== '' ? rawPath : '/';
      const resolution = await resolveRoute(options.router, location, {
        scope: {
          ...(request.scope?.permissions !== undefined ? { permissions: request.scope.permissions } : {}),
          ...(request.scope?.meta !== undefined ? { meta: request.scope.meta } : {}),
        },
        profile: 'web-ssr',
        ...(options.guardResolver !== undefined ? { guardResolver: options.guardResolver } : {}),
      });
      if (resolution === null) {
        return failureResponse(
          '',
          500,
          [makeDiagnostic('UI_NUXT_ROUTE_CANCELLED', 'route', 'Route resolution was cancelled.')],
          null,
        );
      }
      routeResolution = resolution;
      routeDiagnostics = resolution.diagnostics;
      routeHead = isRecord(resolution.head) ? resolution.head : null;

      if (resolution.redirect !== null) {
        const location402 = resolution.redirect.path;
        return {
          ok: true,
          documentName: '',
          status: resolution.status,
          headers: { ...emptyHeaders(), location: location402 },
          body: '',
          html: '',
          head: isRecord(resolution.head) ? resolution.head : null,
          useHead: toUseHeadInput(resolution.head, request.translate ?? options.translate),
          hydration: null,
          plan: null,
          diagnostics: resolution.diagnostics,
          compiledPath: null,
          route: resolution,
        };
      }

      routeInputs = resolution.inputs;
      for (const requirement of resolution.requirements) {
        if (requirement.preload === 'ssr' || requirement.preload === 'both' || requirement.preload === 'client') {
          routePreload[requirement.key] = requirement.preload;
        }
      }
      routeInfo = {
        ...(resolution.name !== null ? { name: resolution.name } : {}),
        path: resolution.path,
        params: resolution.params,
        query: resolution.query,
        meta: resolution.meta,
      };

      const mappedName = resolution.name !== null ? options.routeDocuments?.[resolution.name] : undefined;
      const routerRecord = isRecord(options.router) ? options.router : undefined;
      const fallbackByStatus =
        resolution.status === 403
          ? componentTypeToDocumentName(routerRecord?.forbidden)
          : resolution.status === 404
            ? componentTypeToDocumentName(routerRecord?.notFound)
            : resolution.status === 500
              ? componentTypeToDocumentName(routerRecord?.errorBoundary)
              : null;
      documentName =
        mappedName ??
        fallbackByStatus ??
        (resolution.name !== null ? kebabCaseRouteName(resolution.name) : null);
      if (documentName === null) {
        return failureResponse(
          '',
          resolution.status,
          [
            ...resolution.diagnostics,
            makeDiagnostic('UI_NUXT_DOCUMENT_NOT_FOUND', 'document', 'Could not determine a document for the matched route.'),
          ],
          null,
          resolution,
        );
      }
    } else {
      documentName =
        request.document ??
        (typeof params.document === 'string' ? params.document : undefined) ??
        (typeof query.document === 'string' ? query.document : undefined) ??
        documentNameFromPath(split.pathname, routePrefix);
    }

    if (documentName === null || documentName === '') {
      return failureResponse(
        '',
        404,
        [makeDiagnostic('UI_NUXT_DOCUMENT_NOT_FOUND', 'document', 'No document name was supplied in the request path.')],
        null,
        routeResolution,
      );
    }

    const loaded = loadCompiledDocument(documentName, options);
    if (!loaded.ok || loaded.compiled === null) {
      const status =
        requestDiagnosticsHasCode(loaded.diagnostics, 'UI_NUXT_DOCUMENT_NOT_FOUND') ||
        requestDiagnosticsHasCode(loaded.diagnostics, 'UI_NUXT_DOCUMENT_NAME_INVALID')
          ? 404
          : 500;
      return failureResponse(
        documentName,
        status,
        [...loaded.diagnostics, ...routeDiagnostics],
        loaded.file,
        routeResolution,
      );
    }
    const compiled = loaded.compiled;

    let effectiveCompiled: CompiledDocument = compiled;
    if (routeResolution !== undefined && routeResolution.requirements.length > 0) {
      const existing = compiled.requirements.route.dataSources ?? [];
      const existingKeys = new Set(existing.map((entry) => entry.key));
      const merged: NuxtRouteRequirement[] = [...existing];
      for (const requirement of routeResolution.requirements) {
        if (existingKeys.has(requirement.key)) continue;
        existingKeys.add(requirement.key);
        merged.push({
          key: requirement.key,
          routeId: routeResolution.name ?? requirement.key,
          preload: requirement.preload,
          source: requirement.source,
          params: requirement.params,
          when: requirement.when,
        });
      }
      effectiveCompiled = {
        ...compiled,
        requirements: {
          ...compiled.requirements,
          route: {
            ...compiled.requirements.route,
            dataSources: merged,
          },
        },
      };
    }

    const meta = isRecord(request.scope?.meta) ? request.scope.meta : {};
    const locale =
      request.locale ??
      (typeof meta.locale === 'string' ? meta.locale : undefined) ??
      'en';
    const dir: 'ltr' | 'rtl' =
      request.dir ?? (meta.dir === 'rtl' ? 'rtl' : 'ltr');
    const args: Record<string, unknown> = {
      ...(request.scope?.args ?? {}),
      ...routeInputs,
    };
    const scope: ExpressionScope = {
      values: request.scope?.values ?? {},
      meta: request.scope?.meta ?? {},
      data: request.scope?.data ?? {},
      services: request.scope?.services ?? {},
      ...(request.scope?.permissions !== undefined ? { permissions: request.scope.permissions } : {}),
      args,
    };

    const policy: Record<string, PreloadPolicyValue> = {
      ...buildPreloadPolicy(effectiveCompiled),
      ...routePreload,
      ...(request.preload ?? {}),
    };
    const loader = request.loader ?? options.loader;
    const extraDiagnostics: Diagnostic[] = [...routeDiagnostics];
    if (request.redirect === undefined && routeResolution?.redirect !== undefined) {
      extraDiagnostics.push(
        makeDiagnostic('UI_NUXT_ROUTE_CANCELLED', 'route', 'Router redirect was not converted into an HTTP redirect.'),
      );
    }
    if (loader === undefined && hasPreloadableSources(effectiveCompiled, policy)) {
      const warning = makeDiagnostic(
        'UI_NUXT_PRELOAD_SKIPPED',
        'dataSources',
        'No data source loader was configured; SSR preloading was skipped for preload "ssr"/"both" sources.',
      );
      warning.severity = 'warning';
      extraDiagnostics.push(warning);
    }

    const head = routeHead !== undefined && routeHead !== null ? routeHead : (request.head ?? null);
    const canLoadSource = request.canLoadSource ?? options.canLoadSource;
    const renderBase = {
      scope,
      locale,
      dir,
      clock: request.clock ?? options.clock ?? 0,
      ...(routeInfo !== undefined ? { route: routeInfo } : {}),
      ...(head !== null ? { head } : {}),
      ...(request.catalogVersion !== undefined ? { catalogVersion: request.catalogVersion } : {}),
      ...(request.maxSnapshotBytes !== undefined ? { maxSnapshotBytes: request.maxSnapshotBytes } : {}),
      ...(request.status !== undefined ? { status: request.status } : {}),
      ...(request.redirect !== undefined ? { redirect: request.redirect } : {}),
      ...(request.guardTimeout !== undefined ? { guardTimeout: request.guardTimeout } : {}),
      ...(request.forbidden !== undefined
        ? { forbidden: request.forbidden }
        : routeResolution?.status === 403
          ? { forbidden: true }
          : {}),
      ...(request.notFound !== undefined
        ? { notFound: request.notFound }
        : routeResolution?.status === 404
          ? { notFound: true }
          : {}),
      ...(request.error !== undefined
        ? { error: request.error }
        : routeResolution?.status === 500
          ? { error: true }
          : {}),
      extraDiagnostics,
    };

    let result;
    try {
      if (loader !== undefined) {
        result = await renderSsrDocumentAsync(effectiveCompiled, {
          ...renderBase,
          preload: {
            loader,
            ...(canLoadSource !== undefined ? { canLoadSource } : {}),
            preload: policy,
          },
        });
      } else {
        result = renderSsrDocument(effectiveCompiled, renderBase);
      }
    } catch (error) {
      const diagnostic = makeDiagnostic(
        'UI_NUXT_RENDER_ERROR',
        'root',
        `SSR render failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return failureResponse(documentName, 500, [...extraDiagnostics, diagnostic], loaded.file, routeResolution);
    }

    const stateKey = hydrationStateKey(documentName);
    const payloadText = escapeJsonIsland(result.snapshotText);
    const islandHtml = `<script type="application/json" id="${escapeHtmlAttribute(stateKey)}" ${HYDRATION_STATE_ATTR}="${escapeHtmlAttribute(stateKey)}">${payloadText}</script>`;
    const headers: Record<string, string> = { ...emptyHeaders() };
    if (result.location !== undefined) headers.location = result.location;
    const translate = request.translate ?? options.translate ?? ((key: string) => key);
    const headObject = isRecord(head) ? head : null;

    const response: UiJsonSsrResponse = {
      ok: !result.diagnostics.some((diagnostic) => diagnostic.severity === 'error'),
      documentName,
      status: result.status,
      headers,
      body: result.html,
      html: result.html,
      head: headObject,
      useHead: toUseHeadInput(headObject, translate),
      hydration: {
        stateKey,
        snapshot: result.snapshot,
        snapshotText: result.snapshotText,
        payloadText,
        islandHtml,
      },
      plan: result.plan,
      diagnostics: result.diagnostics,
      compiledPath: loaded.file,
    };
    if (routeResolution !== undefined) response.route = routeResolution;
    return response;
  };
}

export interface UiJsonNitroEvent {
  path?: string;
  context?: { params?: Record<string, string> };
  node?: { req?: { url?: string } };
  headers?: Record<string, string | string[] | undefined>;
}

export interface UiJsonNitroHandlerOptions extends UiJsonSsrHandlerOptions {
  /** Per-request scope/locale/loader resolution hook (mocked in tests, real h3 event in Nuxt). */
  resolveRequest?: (
    event: UiJsonNitroEvent,
  ) => UiJsonSsrRequest | Promise<UiJsonSsrRequest>;
}

/**
 * Adapts the SSR handler to a Nitro/h3-like request event, returning a standard `Response`.
 * The event path is read from `event.path` or `event.node.req.url`; route params come from
 * `event.context.params`.
 */
export function createUiJsonNitroHandler(
  options: UiJsonNitroHandlerOptions = {},
): (event: UiJsonNitroEvent) => Promise<Response> {
  const handle = createUiJsonSsrHandler(options);
  return async function uiJsonNitroHandler(event: UiJsonNitroEvent): Promise<Response> {
    const path = event.path ?? event.node?.req?.url ?? '/';
    const baseRequest =
      options.resolveRequest !== undefined ? await options.resolveRequest(event) : {};
    const request: UiJsonSsrRequest = { ...baseRequest };
    if (request.path === undefined) request.path = path;
    if (request.params === undefined && event.context?.params !== undefined) {
      request.params = event.context.params;
    }
    const response = await handle(request);
    return new Response(response.body, {
      status: response.status,
      headers: response.headers,
    });
  };
}
