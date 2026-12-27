import { renderPlan } from '../../../src/compiler/render-plan.ts';
import type { CompiledDocument, RenderNode, RenderPlanOptions, RenderPlanResult } from '../../../src/compiler/types.ts';
import type { EvaluateHost, ExpressionScope } from '../../../src/expressions/types.ts';
import {
  mountPreview,
  previewToHtml,
  renderPlanToPreview,
} from './renderer.ts';
import type { PreviewNode, PreviewRenderOptions } from './renderer.ts';

export {
  renderPlanToPreview,
  previewToHtml,
  previewToDom,
  mountPreview,
} from './renderer.ts';
export type {
  PreviewNode,
  PreviewTextNode,
  PreviewElementNode,
  PreviewFragmentNode,
  PreviewRenderOptions,
} from './renderer.ts';

export {
  generateUiJsonWrappers,
  resolveCodegenOutDir,
  findManifestForDocument,
  referencesDocument,
  relativeOutDir,
  CODEGEN_HEADER,
  DEFAULT_DOCUMENTS_DIR,
  DEFAULT_OUT_DIR,
  DOCUMENT_EXTENSIONS,
  WORKSPACE_FILE_NAME,
} from './codegen.ts';
export type {
  CodegenOptions,
  CodegenResult,
  CodegenDiagnostic,
  ResolvedCodegenDirs,
} from './codegen.ts';

export interface UiJsonComponentRenderOptions<Events extends object = Record<string, unknown>> {
  /** EvaluateHost used by the central runtime (datasources, clock, i18n, etc). */
  host?: EvaluateHost;
  /** Extra render-plan options (tokens, i18n catalog, rawHtml allowlist, router metadata). */
  plan?: Omit<RenderPlanOptions, 'profile' | 'scope' | 'host'>;
  /** Preview event handlers keyed by document event name. */
  eventHandlers?: Partial<Record<keyof Events & string, (payload: unknown, event: Event) => void>>;
}

export interface UiJsonComponentRenderResult {
  plan: RenderPlanResult;
  preview: PreviewNode;
  html: string;
}

export interface UiJsonComponentDefinition<
  Props extends object = Record<string, unknown>,
  Events extends object = Record<string, unknown>,
> {
  readonly documentName: string;
  readonly compiled: CompiledDocument;
  /** Builds a `web` RenderPlan for the supplied expression scope. */
  render(scope?: ExpressionScope, options?: UiJsonComponentRenderOptions<Events>): RenderPlanResult;
  /** Renders the `web` RenderPlan and returns the plan plus preview tree/html. */
  renderPreview(scope?: ExpressionScope, options?: UiJsonComponentRenderOptions<Events>): UiJsonComponentRenderResult;
  /** Mounts the preview tree into a DOM element (replacing children) and returns the plan. */
  mount(
    target: Element,
    scope?: ExpressionScope,
    options?: UiJsonComponentRenderOptions<Events>,
  ): RenderPlanResult;
  /** Declared event names known at build time (from the top-level component contract). */
  readonly eventNames: readonly string[];
  readonly props: Props | undefined;
}

function scopeFromArgs(args: unknown): ExpressionScope | undefined {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return undefined;
  return { args: args as Record<string, unknown> };
}

/**
 * Creates a thin runtime component definition around a precompiled `CompiledDocument`.
 * The definition only delegates to the central `renderPlan`/`renderer`; it contains no
 * layout or logic semantics of its own.
 */
export function createUiJsonComponent<
  Props extends object = Record<string, unknown>,
  Events extends object = Record<string, unknown>,
>(compiled: CompiledDocument, options: { eventNames?: readonly string[] } = {}): UiJsonComponentDefinition<Props, Events> {
  if (typeof compiled !== 'object' || compiled === null || typeof compiled.document !== 'object') {
    throw new TypeError('createUiJsonComponent requires a compiled ui-json document.');
  }
  const documentName = typeof compiled.document.name === 'string' ? compiled.document.name : '';
  const eventNames = [...(options.eventNames ?? [])].sort();

  const definition: UiJsonComponentDefinition<Props, Events> = {
    documentName,
    compiled,
    eventNames,
    props: undefined,
    render(scope?: ExpressionScope, renderOptions?: UiJsonComponentRenderOptions<Events>): RenderPlanResult {
      const planOptions: RenderPlanOptions = {
        profile: 'web',
        ...(renderOptions?.plan ?? {}),
        ...(scope !== undefined ? { scope } : {}),
        ...(renderOptions?.host !== undefined ? { host: renderOptions.host } : {}),
      };
      return renderPlan(compiled, planOptions);
    },
    renderPreview(scope?: ExpressionScope, renderOptions?: UiJsonComponentRenderOptions<Events>): UiJsonComponentRenderResult {
      const plan = definition.render(scope, renderOptions);
      const preview = renderPlanToPreview(plan, {
        ...(renderOptions?.eventHandlers !== undefined
          ? { eventHandlers: renderOptions.eventHandlers as PreviewRenderOptions['eventHandlers'] }
          : {}),
      });
      return { plan, preview, html: previewToHtml(preview) };
    },
    mount(target: Element, scope?: ExpressionScope, renderOptions?: UiJsonComponentRenderOptions<Events>): RenderPlanResult {
      const plan = definition.render(scope, renderOptions);
      mountPreview(target, plan, {
        ...(renderOptions?.eventHandlers !== undefined
          ? { eventHandlers: renderOptions.eventHandlers as PreviewRenderOptions['eventHandlers'] }
          : {}),
      });
      return plan;
    },
  };
  return definition;
}

export { scopeFromArgs };
export type { RenderNode };
