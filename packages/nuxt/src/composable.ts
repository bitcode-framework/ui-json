import { renderPlan } from '../../../src/compiler/render-plan.ts';
import type { CompiledDocument, RenderPlanResult } from '../../../src/compiler/types.ts';
import {
  compareHydrationPlans,
  compareHydrationSnapshotParity,
} from '../../../src/runtime/ssr.ts';
import { validateHydrationSnapshot } from '../../../src/profile/hydration.ts';
import type { HydrationSnapshot } from '../../../src/profile/hydration.ts';
import type { Diagnostic } from '../../../src/expressions/errors.ts';
import type { ExpressionScope } from '../../../src/expressions/types.ts';
import { makeDiagnostic } from '../../../src/validation/common.ts';
import { previewToHtml, renderPlanToPreview } from '../../web/src/renderer.ts';
import {
  HYDRATION_ISLAND_ATTR,
  HYDRATION_STATE_ATTR,
  hydrationStateKey,
  loadCompiledDocument,
  toUseHeadInput,
} from './ssr.ts';
import type { NuxtCodegenConfig, UseHeadInput } from './ssr.ts';

export interface NuxtStateRef<T = unknown> {
  value: T;
}

export interface NuxtDomQueryable {
  querySelector(selector: string): { textContent: string | null } | null;
}

export interface UseUiJsonDocumentDeps extends NuxtCodegenConfig {
  /** Explicit hydration snapshot (skips `useState`/DOM island lookup). */
  payload?: unknown;
  /** Nuxt `useState` implementation (defaults to `globalThis.useState` when present). */
  useState?: <T = unknown>(key: string) => NuxtStateRef<T>;
  /** Nuxt `useHead` implementation (defaults to `globalThis.useHead` when present). */
  useHead?: (input: UseHeadInput) => void;
  /** Compiled document loader (defaults to filesystem `loadCompiledDocument`). */
  loadCompiled?: (name: string) => CompiledDocument | null;
  /** DOM-like object used to read the hydration island on the client. */
  document?: NuxtDomQueryable | null;
  translate?: (key: string) => string;
  head?: Record<string, unknown> | null;
  /**
   * `hydrate` (default) requires a server snapshot and fails loud with `HYDRATION_MISMATCH`
   * when absent, invalid or divergent; `render` renders from `scope` without a snapshot.
   */
  mode?: 'hydrate' | 'render';
}

export interface UseUiJsonDocumentResult {
  documentName: string;
  ok: boolean;
  hydrationMismatch: boolean;
  compiled: CompiledDocument | null;
  snapshot: HydrationSnapshot | null;
  plan: RenderPlanResult | null;
  previewHtml: string;
  useHeadInput: UseHeadInput | null;
  diagnostics: Diagnostic[];
}

interface GlobalNuxtBindings {
  useState?: <T = unknown>(key: string) => NuxtStateRef<T>;
  useHead?: (input: UseHeadInput) => void;
  document?: NuxtDomQueryable | null;
}

function globalNuxtBindings(): GlobalNuxtBindings {
  const scope = globalThis as unknown as GlobalNuxtBindings;
  return {
    ...(typeof scope.useState === 'function' ? { useState: scope.useState } : {}),
    ...(typeof scope.useHead === 'function' ? { useHead: scope.useHead } : {}),
    ...(scope.document !== undefined ? { document: scope.document } : {}),
  };
}

/**
 * Reads the hydration snapshot island emitted by the Nuxt SSR handler from a DOM-like object:
 * prefers `script[data-bc-hydration-state="ui-json:<name>"]`, falls back to the core
 * `script[data-bc-hydration]` island.
 */
export function readHydrationIsland(
  doc: NuxtDomQueryable | null | undefined,
  stateKey: string,
): unknown {
  if (doc === undefined || doc === null) return undefined;
  let element = doc.querySelector(`script[${HYDRATION_STATE_ATTR}="${stateKey}"]`);
  if (element === null) element = doc.querySelector(`script[${HYDRATION_ISLAND_ATTR}]`);
  if (element === null || typeof element.textContent !== 'string' || element.textContent.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(element.textContent);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Explicit Nuxt composable for hydrating a ui-json document.
 *
 * It reads the SSR `HydrationSnapshot` (from `useState(hydrationStateKey(name))`, an explicit
 * `payload`, or the DOM island), validates it, verifies the client scope is snapshot-consistent
 * (divergence = `HYDRATION_MISMATCH`), renders the `web` RenderPlan from the same precompiled
 * `compiled.json` used by the server, and checks `RenderPlan(web)` against `RenderPlan(web-ssr)`
 * through the core `compareHydrationPlans` (any structural divergence = `HYDRATION_MISMATCH`).
 *
 * There is no auto-import magic: consumers import `useUiJsonDocument` from
 * `@bitcode/ui-json-nuxt` explicitly. All Nuxt hooks are injectable for tests.
 */
export function useUiJsonDocument(
  name: string,
  scope: Partial<ExpressionScope> = {},
  deps: UseUiJsonDocumentDeps = {},
): UseUiJsonDocumentResult {
  const diagnostics: Diagnostic[] = [];
  const globals = globalNuxtBindings();
  const useStateHook = deps.useState ?? globals.useState;
  const useHeadHook = deps.useHead ?? globals.useHead;
  const dom = deps.document !== undefined ? deps.document : globals.document;
  const mode = deps.mode ?? 'hydrate';
  const stateKey = hydrationStateKey(name);

  let compiled: CompiledDocument | null = null;
  if (deps.loadCompiled !== undefined) {
    compiled = deps.loadCompiled(name);
    if (compiled === null) {
      diagnostics.push(
        makeDiagnostic(
          'UI_NUXT_DOCUMENT_NOT_FOUND',
          name,
          `Compiled document '${name}' could not be loaded by the supplied loader.`,
        ),
      );
    }
  } else {
    const loaded = loadCompiledDocument(name, deps);
    diagnostics.push(...loaded.diagnostics);
    compiled = loaded.compiled;
  }

  let snapshot: HydrationSnapshot | null = null;
  if (mode === 'hydrate') {
    let candidate: unknown;
    if (deps.payload !== undefined) {
      candidate = deps.payload;
    } else if (useStateHook !== undefined) {
      const state = useStateHook<unknown>(stateKey);
      if (state.value !== undefined && state.value !== null) {
        candidate = state.value;
      } else {
        candidate = readHydrationIsland(dom, stateKey);
        if (candidate !== undefined) state.value = candidate;
      }
    } else {
      candidate = readHydrationIsland(dom, stateKey);
    }

    if (candidate === undefined || candidate === null) {
      diagnostics.push(
        makeDiagnostic(
          'HYDRATION_MISMATCH',
          'snapshot',
          `Hydration snapshot for document '${name}' is missing (state key '${stateKey}').`,
        ),
      );
    } else {
      const validation = validateHydrationSnapshot(candidate);
      if (validation.length > 0) {
        diagnostics.push(...validation);
        diagnostics.push(
          makeDiagnostic(
            'HYDRATION_MISMATCH',
            'snapshot',
            `Hydration snapshot for document '${name}' is invalid.`,
          ),
        );
      } else {
        snapshot = candidate as HydrationSnapshot;
      }
    }
  }

  let plan: RenderPlanResult | null = null;
  let previewHtml = '';
  let useHeadInput: UseHeadInput | null = null;

  if (compiled !== null) {
    let clientScope: ExpressionScope;
    if (snapshot !== null) {
      const providedValues = isRecord(scope.values) ? scope.values : {};
      const providedData = isRecord(scope.data) ? scope.data : {};
      const providedMeta = isRecord(scope.meta) ? scope.meta : {};
      const mergedValues = { ...snapshot.values, ...providedValues };
      const mergedData = { ...snapshot.data, ...providedData };
      const mergedMeta = { ...snapshot.meta, ...providedMeta };
      const mergedPermissions =
        scope.permissions !== undefined ? scope.permissions : snapshot.permissions;
      const clientSnapshotCandidate = {
        ...snapshot,
        values: mergedValues,
        data: mergedData,
        meta: mergedMeta,
        permissions: isRecord(mergedPermissions) ? mergedPermissions : {},
      };
      const parity = compareHydrationSnapshotParity(snapshot, clientSnapshotCandidate);
      if (!parity.ok) diagnostics.push(...parity.diagnostics);
      clientScope = {
        values: mergedValues,
        data: mergedData,
        meta: mergedMeta,
        permissions: mergedPermissions,
        services: scope.services ?? {},
        args: scope.args ?? {},
      };
    } else {
      clientScope = {
        values: scope.values ?? {},
        data: scope.data ?? {},
        meta: scope.meta ?? {},
        ...(scope.permissions !== undefined ? { permissions: scope.permissions } : {}),
        services: scope.services ?? {},
        args: scope.args ?? {},
      };
    }

    plan = renderPlan(compiled, { profile: 'web', scope: clientScope });
    previewHtml = previewToHtml(renderPlanToPreview(plan));

    if (compiled !== null) {
      const ssrPlan = renderPlan(compiled, { profile: 'web-ssr', scope: clientScope });
      const planParity = compareHydrationPlans(compiled, ssrPlan, plan);
      if (!planParity.ok) diagnostics.push(...planParity.diagnostics);
    }

    const head = deps.head ?? null;
    if (head !== null) {
      useHeadInput = toUseHeadInput(head, deps.translate);
      if (useHeadHook !== undefined) useHeadHook(useHeadInput);
    }
  }

  const hydrationMismatch = diagnostics.some((diagnostic) => diagnostic.code === 'HYDRATION_MISMATCH');
  return {
    documentName: name,
    ok: !diagnostics.some((diagnostic) => diagnostic.severity === 'error'),
    hydrationMismatch,
    compiled,
    snapshot,
    plan,
    previewHtml,
    useHeadInput,
    diagnostics,
  };
}
