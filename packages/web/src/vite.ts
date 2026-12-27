import { existsSync, readdirSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import {
  DOCUMENT_EXTENSIONS,
  generateUiJsonWrappers,
} from './codegen.ts';
import type { CodegenDiagnostic, CodegenOptions, CodegenResult } from './codegen.ts';

export const UI_JSON_VITE_PLUGIN_NAME = 'ui-json-codegen';
export const DEFAULT_DEBOUNCE_MS = 50;

export interface VitePluginContextLike {
  error(message: unknown): never;
  addWatchFile?(file: string): void;
  warn?(message: unknown): void;
}

export interface ViteModuleLike {
  id?: string | null;
  url?: string | null;
  file?: string | null;
}

export interface ViteModuleGraphLike {
  getModules(): Iterable<ViteModuleLike>;
  invalidateModule?(module: ViteModuleLike): void;
}

export interface ViteWatcherLike {
  add(paths: string | readonly string[]): void;
  on(event: string, listener: (file: string) => void): void;
}

export interface ViteDevServerLike {
  moduleGraph?: ViteModuleGraphLike;
  watcher?: ViteWatcherLike;
  ws?: { send(payload: unknown): void };
}

export interface ViteHmrContextLike {
  file: string;
  server?: ViteDevServerLike;
  modules?: ViteModuleLike[];
}

export interface UiJsonVitePluginOptions extends CodegenOptions {
  /** Debounce window for file watcher regeneration. Default 50 ms. */
  debounceMs?: number;
}

export interface UiJsonVitePlugin {
  name: string;
  enforce: 'pre';
  buildStart(this: VitePluginContextLike): void;
  transform(
    this: VitePluginContextLike,
    code: string,
    id: string,
  ): { code: string; map: null } | null;
  handleHotUpdate?(
    this: VitePluginContextLike,
    ctx: ViteHmrContextLike,
  ): ViteModuleLike[] | void;
  configureServer?(server: ViteDevServerLike): void;
  closeBundle?(): void;
}

/** Formats a codegen diagnostic with its stable code and location. */
export function formatCodegenDiagnostic(diagnostic: CodegenDiagnostic): string {
  const location =
    diagnostic.file !== undefined
      ? ` (${diagnostic.file}${diagnostic.line !== undefined ? `:${diagnostic.line}:${diagnostic.column ?? 1}` : ''})`
      : '';
  return `${diagnostic.code}: ${diagnostic.message}${location}`;
}

function isDocumentFile(id: string): boolean {
  return (DOCUMENT_EXTENSIONS as readonly string[]).includes(extname(id).toLowerCase());
}

function isInsideDir(file: string, dir: string): boolean {
  const fileAbs = resolve(file);
  const dirAbs = resolve(dir);
  return fileAbs === dirAbs || fileAbs.startsWith(`${dirAbs}${sep}`);
}

function collectWatchFiles(options: UiJsonVitePluginOptions, documentsDir: string, outDir: string): string[] {
  const files: string[] = [];
  if (existsSync(documentsDir) && statSync(documentsDir).isDirectory()) {
    for (const entry of readdirSync(documentsDir, { withFileTypes: true })) {
      if (entry.isFile() && isDocumentFile(entry.name)) files.push(join(documentsDir, entry.name));
    }
  }
  if (options.manifestDir !== undefined) {
    const manifestDir = resolve(options.manifestDir);
    if (existsSync(manifestDir) && statSync(manifestDir).isDirectory()) {
      for (const entry of readdirSync(manifestDir, { withFileTypes: true })) {
        if (entry.isFile() && isDocumentFile(entry.name)) files.push(join(manifestDir, entry.name));
      }
    }
  }
  files.push(outDir);
  files.sort();
  return files;
}

function invalidateOutDirModules(server: ViteDevServerLike | undefined, outDir: string): string[] {
  const invalidated: string[] = [];
  const graph = server?.moduleGraph;
  if (graph === undefined || typeof graph.getModules !== 'function') return invalidated;
  try {
    for (const module of graph.getModules()) {
      const id = module.id ?? module.file ?? module.url;
      if (typeof id !== 'string' || id.length === 0) continue;
      if (!isInsideDir(id, outDir)) continue;
      if (typeof graph.invalidateModule === 'function') {
        graph.invalidateModule(module);
        invalidated.push(id);
      }
    }
  } catch {
    return invalidated;
  }
  return invalidated;
}

function reportToContext(context: VitePluginContextLike, result: CodegenResult): void {
  if (result.ok) return;
  const diagnostic = result.diagnostics.find((item) => item.severity === 'error') ?? result.diagnostics[0];
  const message =
    diagnostic !== undefined
      ? formatCodegenDiagnostic(diagnostic)
      : 'UI_CODEGEN_COMPILE_ERROR: ui-json codegen failed.';
  context.error({
    message,
    plugin: UI_JSON_VITE_PLUGIN_NAME,
    ...(diagnostic?.file !== undefined ? { id: diagnostic.file } : {}),
  });
}

function overlayError(result: CodegenResult): string {
  const diagnostic = result.diagnostics.find((item) => item.severity === 'error') ?? result.diagnostics[0];
  return diagnostic !== undefined
    ? formatCodegenDiagnostic(diagnostic)
    : 'UI_CODEGEN_COMPILE_ERROR: ui-json codegen failed.';
}

/**
 * Vite plugin factory for Q66 thin-wrapper codegen.
 *
 * - `buildStart` compiles all documents eagerly (production builds and dev startup).
 * - `transform` recompiles on-demand when a document is requested directly.
 * - Document + manifest files are watched; changes are debounced (50 ms by default),
 *   regenerate wrappers, invalidate generated modules in the Vite module graph, and
 *   surface diagnostics through Vite's error overlay (`ws.send({ type: 'error' })`) and
 *   `this.error`.
 */
export function uiJsonVitePlugin(options: UiJsonVitePluginOptions = {}): UiJsonVitePlugin {
  const debounceMs = typeof options.debounceMs === 'number' && options.debounceMs >= 0 ? options.debounceMs : DEFAULT_DEBOUNCE_MS;
  const cwd = resolve(options.cwd ?? process.cwd());
  const documentsDir = resolve(cwd, options.documentsDir ?? 'src/ui');
  let lastResult: CodegenResult | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingServer: ViteDevServerLike | undefined;
  let pendingContext: VitePluginContextLike | undefined;
  let buildContext: VitePluginContextLike | undefined;

  const isWatchedFile = (file: string): boolean => {
    if (!isDocumentFile(file)) return false;
    if (isInsideDir(file, documentsDir)) return true;
    if (options.manifestDir !== undefined && isInsideDir(file, resolve(options.manifestDir))) return true;
    return false;
  };

  const regenerate = (): CodegenResult => {
    const result = generateUiJsonWrappers({ ...options, cwd });
    lastResult = result;
    return result;
  };

  const schedule = (server: ViteDevServerLike | undefined, context?: VitePluginContextLike): void => {
    pendingServer = server ?? pendingServer;
    pendingContext = context ?? pendingContext;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const result = regenerate();
      if (result.ok) {
        invalidateOutDirModules(pendingServer, result.outDir);
      } else {
        const message = overlayError(result);
        pendingServer?.ws?.send({
          type: 'error',
          err: { message, plugin: UI_JSON_VITE_PLUGIN_NAME },
        });
        const context = pendingContext ?? buildContext;
        if (context !== undefined) {
          try {
            reportToContext(context, result);
          } catch {
            // Vite surfaces the same diagnostic through the overlay payload above.
          }
        }
      }
      pendingServer = undefined;
      pendingContext = undefined;
    }, debounceMs);
  };

  const plugin: UiJsonVitePlugin = {
    name: UI_JSON_VITE_PLUGIN_NAME,
    enforce: 'pre',
    buildStart(this: VitePluginContextLike): void {
      buildContext = this;
      const result = regenerate();
      if (!result.ok) reportToContext(this, result);
      if (result.ok && typeof this.addWatchFile === 'function') {
        for (const file of collectWatchFiles(options, documentsDir, result.outDir)) {
          this.addWatchFile(file);
        }
      }
    },
    transform(this: VitePluginContextLike, _code: string, id: string): { code: string; map: null } | null {
      if (!isWatchedFile(id)) return null;
      const result = regenerate();
      if (!result.ok) reportToContext(this, result);
      return null;
    },
    handleHotUpdate(this: VitePluginContextLike, ctx: ViteHmrContextLike): ViteModuleLike[] | void {
      if (!isWatchedFile(ctx.file)) return;
      schedule(ctx.server, this);
      return [];
    },
    configureServer(server: ViteDevServerLike): void {
      const watchPaths = [documentsDir];
      if (options.manifestDir !== undefined) watchPaths.push(resolve(options.manifestDir));
      server.watcher?.add(watchPaths);
      for (const event of ['add', 'change', 'unlink']) {
        server.watcher?.on(event, (file: string) => {
          if (!isWatchedFile(file)) return;
          schedule(server);
        });
      }
    },
    closeBundle(): void {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pendingContext = undefined;
    },
  };
  void lastResult;
  return plugin;
}

export const createUiJsonVitePlugin = uiJsonVitePlugin;
export default uiJsonVitePlugin;
