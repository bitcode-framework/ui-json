import { uiJsonVitePlugin } from '../../web/src/vite.ts';
import type { UiJsonVitePlugin, UiJsonVitePluginOptions } from '../../web/src/vite.ts';
import { createUiJsonNitroHandler } from './ssr.ts';
import type {
  UiJsonNitroEvent,
  UiJsonNitroHandlerOptions,
  UiJsonSsrRequest,
} from './ssr.ts';

export interface UiJsonNuxtOptions extends UiJsonNitroHandlerOptions {
  /** Directory containing generated `<name>/compiled.json` + wrappers. Default `uiJson.codegen.outDir` or `src/generated/ui`. */
  codegenOutDir?: string;
  /** Public base URL exposed to the runtime config (`runtimeConfig.public.uiJson.baseUrl`). */
  baseUrl?: string;
  /** Documents source folder for codegen. Default `src/ui`. */
  documentsDir?: string;
  /** Manifest folder watched by the codegen plugin. */
  manifestDir?: string;
  /** Debounce window (ms) for the Vite codegen plugin watcher. Default 50. */
  debounceMs?: number;
  /** Optional per-request request builder used by the Nitro route. */
  resolveRequest?: (
    event: UiJsonNitroEvent,
  ) => UiJsonSsrRequest | Promise<UiJsonSsrRequest>;
}

export interface NuxtLike {
  options?: {
    uiJson?: UiJsonNuxtOptions;
    vite?: { plugins?: unknown[] };
    nitro?: { handlers?: unknown[] };
    runtimeConfig?: { public?: Record<string, unknown> };
  };
  hook?(name: string, fn: (...args: unknown[]) => unknown): void;
  addVitePlugin?(plugin: unknown): void;
  addServerHandler?(handler: unknown): void;
  addImportsDir?(dir: string): void;
}

export interface UiJsonNuxtModuleHandle {
  options: UiJsonNuxtOptions;
  routePrefix: string;
  vitePlugin: UiJsonVitePlugin;
  nitroHandler: (event: UiJsonNitroEvent) => Promise<Response>;
  vitePluginRegistered: boolean;
  nitroHandlerRegistered: boolean;
}

function mergeOptions(
  base: UiJsonNuxtOptions | undefined,
  override: UiJsonNuxtOptions,
): UiJsonNuxtOptions {
  const merged: UiJsonNuxtOptions = { ...(base ?? {}), ...override };
  if (base?.resolveRequest !== undefined && override.resolveRequest === undefined) {
    merged.resolveRequest = base.resolveRequest;
  }
  if (base?.codegenOutDir !== undefined && override.codegenOutDir === undefined) {
    merged.codegenOutDir = base.codegenOutDir;
  }
  if (base?.baseUrl !== undefined && override.baseUrl === undefined) {
    merged.baseUrl = base.baseUrl;
  }
  return merged;
}

function codegenOptionsFrom(options: UiJsonNuxtOptions): UiJsonVitePluginOptions {
  const outDir = options.codegenOutDir ?? options.outDir;
  return {
    ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
    ...(options.documentsDir !== undefined ? { documentsDir: options.documentsDir } : {}),
    ...(outDir !== undefined ? { outDir } : {}),
    ...(options.workspace !== undefined ? { workspace: options.workspace } : {}),
    ...(options.manifestDir !== undefined ? { manifestDir: options.manifestDir } : {}),
    ...(options.debounceMs !== undefined ? { debounceMs: options.debounceMs } : {}),
  };
}

/**
 * Nuxt module factory for ui-json (spec/codec-v1.md §7.3):
 *
 * 1. Registers the Q66 Vite codegen plugin (`@bitcode/ui-json-web/vite`).
 * 2. Registers a Nitro route (`<routePrefix>/**`, default `/_ui-json/**`) whose handler
 *    server-renders document requests with the core `web-ssr` renderer, applies head through
 *    `useHead`, preloads `requirements.dataSources[]` with `preload: "ssr" | "both"`, and maps
 *    SSR HTTP statuses 200/302/303/403/404/500/503.
 * 3. Serializes the `HydrationSnapshot` into a safely escaped JSON island
 *    (`script[data-bc-hydration-state="ui-json:<name>"]`) consumed by `useUiJsonDocument`.
 * 4. Exposes the explicit composable `useUiJsonDocument(name, scope)` from the package root
 *    (no auto-import magic).
 *
 * Nuxt itself is a peer dependency and is never imported at runtime by this module; the
 * `nuxt` argument is duck-typed so the module can be unit tested without Nuxt installed.
 */
export function uiJsonNuxtModule(
  nuxt: NuxtLike,
  inlineOptions: UiJsonNuxtOptions = {},
): UiJsonNuxtModuleHandle {
  const nuxtOptions = (nuxt.options ??= {});
  const options = mergeOptions(nuxtOptions.uiJson, inlineOptions);
  const routePrefix = options.routePrefix ?? '/_ui-json';
  const routePattern = `${routePrefix.replace(/\/$/, '')}/**`;

  const vitePlugin = uiJsonVitePlugin(codegenOptionsFrom(options));

  let vitePluginRegistered = false;
  if (typeof nuxt.addVitePlugin === 'function') {
    nuxt.addVitePlugin(vitePlugin);
    vitePluginRegistered = true;
  } else {
    const vite = (nuxtOptions.vite ??= {});
    vite.plugins = Array.isArray(vite.plugins) ? vite.plugins : [];
    vite.plugins.push(vitePlugin);
  }

  const nitroHandler = createUiJsonNitroHandler({
    ...options,
    routePrefix,
    ...(options.resolveRequest !== undefined ? { resolveRequest: options.resolveRequest } : {}),
  });

  let nitroHandlerRegistered = false;
  if (typeof nuxt.addServerHandler === 'function') {
    nuxt.addServerHandler({ route: routePattern, handler: nitroHandler });
    nitroHandlerRegistered = true;
  } else if (typeof nuxt.hook === 'function') {
    nuxt.hook('nitro:config', (nitroConfig: unknown) => {
      if (typeof nitroConfig === 'object' && nitroConfig !== null) {
        const record = nitroConfig as { handlers?: unknown[] };
        record.handlers = Array.isArray(record.handlers) ? record.handlers : [];
        record.handlers.push({ route: routePattern, handler: nitroHandler });
        nitroHandlerRegistered = true;
      }
    });
  } else {
    const nitro = (nuxtOptions.nitro ??= {});
    nitro.handlers = Array.isArray(nitro.handlers) ? nitro.handlers : [];
    nitro.handlers.push({ route: routePattern, handler: nitroHandler });
  }

  const runtimeConfig = (nuxtOptions.runtimeConfig ??= {});
  runtimeConfig.public = runtimeConfig.public ?? {};
  runtimeConfig.public.uiJson = {
    baseUrl: options.baseUrl ?? '',
    codegenOutDir: options.codegenOutDir ?? options.outDir ?? 'src/generated/ui',
    routePrefix,
  };

  return {
    options,
    routePrefix,
    vitePlugin,
    nitroHandler,
    vitePluginRegistered,
    nitroHandlerRegistered,
  };
}

/** Creates a Nuxt module function for `modules: [createUiJsonNuxtModule(options)]`. */
export function createUiJsonNuxtModule(
  options: UiJsonNuxtOptions = {},
): (nuxt: NuxtLike) => UiJsonNuxtModuleHandle {
  return (nuxt: NuxtLike) => uiJsonNuxtModule(nuxt, options);
}
