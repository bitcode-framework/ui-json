export {
  HYDRATION_STATE_PREFIX,
  HYDRATION_ISLAND_ATTR,
  HYDRATION_STATE_ATTR,
  DEFAULT_ROUTE_PREFIX,
  DOCUMENT_ROUTE_NAME_RE,
  hydrationStateKey,
  codegenDiagnosticToDiagnostic,
  resolveNuxtCodegenDirs,
  loadCompiledDocument,
  toUseHeadInput,
  buildPreloadPolicy,
  splitRequestPath,
  documentNameFromPath,
  createUiJsonSsrHandler,
  createUiJsonNitroHandler,
} from './ssr.ts';
export type {
  NuxtCodegenConfig,
  UseHeadInput,
  LoadCompiledDocumentResult,
  PreloadPolicyValue,
  UiJsonSsrRequest,
  UiJsonHydrationPayload,
  UiJsonSsrResponse,
  UiJsonSsrHandlerOptions,
  UiJsonNitroEvent,
  UiJsonNitroHandlerOptions,
} from './ssr.ts';

export {
  useUiJsonDocument,
  readHydrationIsland,
} from './composable.ts';
export type {
  NuxtStateRef,
  NuxtDomQueryable,
  UseUiJsonDocumentDeps,
  UseUiJsonDocumentResult,
} from './composable.ts';

export {
  uiJsonNuxtModule,
  createUiJsonNuxtModule,
} from './module.ts';
export type {
  UiJsonNuxtOptions,
  NuxtLike,
  UiJsonNuxtModuleHandle,
} from './module.ts';
