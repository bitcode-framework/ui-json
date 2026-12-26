import type { Diagnostic } from '../expressions/errors.ts';
import type { ExpressionScope } from '../expressions/types.ts';
import { evaluateExpression } from '../expressions/evaluate.ts';
import { parseExpressionText } from '../expressions/text.ts';
import { makeDiagnostic } from '../validation/common.ts';
import {
  DEFAULT_TOKENS,
  PERCENT_VALUE_RE,
  SHORTHAND_EXPANSIONS,
  STYLE_PROPERTIES,
  STYLE_RESERVED_SET,
  isStylePropertyName,
  type StylePropertySpec,
} from './catalog.ts';
import {
  breakPropertiesSupported,
  breakpointsSupported,
  featureSupported,
  flexLayoutSupported,
  reactiveSupported,
  statesSupported,
  visibilitySupported,
  overflowSupported,
  styleGate,
  type StyleGate,
} from './capabilities.ts';
import { parseClassName, type ClassNameLayers } from './classname.ts';
import { validateStyleNode } from './validate.ts';

export interface ResolvedStyle {
  base?: Record<string, unknown>;
  states?: Record<string, Record<string, unknown>>;
  breakpoints?: Record<string, Record<string, unknown>>;
  containerBreakpoints?: Record<string, Record<string, unknown>>;
  container?: { name?: string; type?: string };
  transition?: Record<string, unknown>;
  animation?: Record<string, unknown>;
}

export interface ResolveStyleInput {
  style?: unknown;
  className?: unknown;
  profile?: string | null;
  manifest?: unknown;
  tokens?: ReadonlySet<string> | Readonly<Record<string, unknown>> | readonly string[];
  scope?: ExpressionScope;
  /** Node path used for diagnostics, for example `root`. Defaults to `root`. */
  path?: string;
  hasAncestorContainer?: boolean;
  /** Keep `{ $expr }` wrappers in layers for render-time evaluation instead of evaluating now. */
  deferExpr?: boolean;
}

export interface ResolveStyleResult {
  style: ResolvedStyle | null;
  diagnostics: Diagnostic[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveTokenSet(
  tokens: ResolveStyleInput['tokens'],
): ReadonlySet<string> {
  if (tokens === undefined || tokens === null) return DEFAULT_TOKENS;
  if (tokens instanceof Set) return tokens as ReadonlySet<string>;
  if (Array.isArray(tokens)) return new Set(tokens);
  return new Set(Object.keys(tokens));
}

function matchesLiteral(spec: StylePropertySpec, value: unknown): boolean {
  if (spec.kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return false;
    if (spec.min !== undefined) {
      if (spec.exclusiveMin === true ? !(value > spec.min) : !(value >= spec.min)) return false;
    }
    if (spec.max !== undefined && value > spec.max) return false;
    return true;
  }
  if (spec.kind === 'enum') {
    return typeof value === 'string' && spec.values !== undefined && spec.values.includes(value);
  }
  if (spec.kind === 'sizing') {
    if (typeof value === 'number') return Number.isFinite(value) && value >= 0;
    if (typeof value === 'string') return PERCENT_VALUE_RE.test(value);
    return false;
  }
  return false;
}

function evaluateExpressionValue(
  exprValue: unknown,
  scope: ExpressionScope,
): { ok: true; value: unknown } | { ok: false } {
  try {
    const ast = typeof exprValue === 'string' ? parseExpressionText(exprValue) : exprValue;
    return { ok: true, value: evaluateExpression(ast, scope) };
  } catch {
    return { ok: false };
  }
}

function expandShorthands(layer: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [prop, value] of Object.entries(layer)) {
    if (Object.hasOwn(SHORTHAND_EXPANSIONS, prop)) continue;
    out[prop] = value;
  }
  for (const [shorthand, sides] of Object.entries(SHORTHAND_EXPANSIONS)) {
    if (!Object.hasOwn(layer, shorthand)) continue;
    const value = layer[shorthand];
    for (const side of sides) {
      if (!Object.hasOwn(out, side) && !Object.hasOwn(layer, side)) out[side] = value;
    }
    for (const side of sides) {
      if (Object.hasOwn(layer, side)) out[side] = layer[side];
    }
  }
  return out;
}

interface ResolveCollector {
  diagnostics: Diagnostic[];
  add: (code: string, path: string, message?: string) => void;
}

function makeCollector(): ResolveCollector {
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();
  const add = (code: string, path: string, message?: string): void => {
    const key = `${code}|${path}`;
    if (seen.has(key)) return;
    seen.add(key);
    diagnostics.push(makeDiagnostic(code, path, message));
  };
  return { diagnostics, add };
}

function mergeLayerMaps(
  classNameLayers: Record<string, Record<string, unknown>>,
  explicitLayers: Record<string, Record<string, unknown>>,
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  const names = new Set([...Object.keys(classNameLayers), ...Object.keys(explicitLayers)]);
  for (const name of names) {
    out[name] = { ...(classNameLayers[name] ?? {}), ...(explicitLayers[name] ?? {}) };
  }
  return out;
}

function readExplicitLayers(
  source: unknown,
  propertyFilter?: (prop: string) => boolean,
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  if (!isRecord(source)) return out;
  for (const [name, layer] of Object.entries(source)) {
    if (!isRecord(layer)) continue;
    const bucket: Record<string, unknown> = {};
    for (const [prop, value] of Object.entries(layer)) {
      if (!isStylePropertyName(prop)) continue;
      if (propertyFilter !== undefined && !propertyFilter(prop)) continue;
      bucket[prop] = value;
    }
    out[name] = bucket;
  }
  return out;
}

function readExplicitBase(style: Record<string, unknown>): Record<string, unknown> {
  const base: Record<string, unknown> = {};
  for (const [prop, value] of Object.entries(style)) {
    if (STYLE_RESERVED_SET.has(prop)) continue;
    if (!isStylePropertyName(prop)) continue;
    base[prop] = value;
  }
  return base;
}

function copyRecord(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  return { ...value };
}

export function resolveStyle(input: ResolveStyleInput): ResolveStyleResult {
  const nodePath = input.path ?? 'root';
  const stylePath = `${nodePath}.style`;
  const classNamePath = `${nodePath}.className`;
  const gate = styleGate(input.profile ?? null, input.manifest ?? null);
  const tokens = resolveTokenSet(input.tokens);
  const scope: ExpressionScope = input.scope ?? {};
  const collector = makeCollector();

  const hasStyle = input.style !== undefined;
  const hasClassName = input.className !== undefined;
  if (!hasStyle && !hasClassName) return { style: null, diagnostics: [] };

  let classNameLayers: ClassNameLayers = {
    base: {},
    states: {},
    breakpoints: {},
    containerBreakpoints: {},
  };
  if (hasClassName) {
    const parsed = parseClassName(input.className, classNamePath, gate, tokens);
    classNameLayers = parsed.layers;
    for (const diagnostic of parsed.diagnostics) {
      collector.add(diagnostic.code, diagnostic.path ?? classNamePath, diagnostic.message);
    }
  }

  let explicit: Record<string, unknown> | null = null;
  if (hasStyle) {
    if (isRecord(input.style)) {
      explicit = input.style;
      const styleDiagnostics = validateStyleNode(input.style, stylePath, {
        gate,
        tokens,
        hasAncestorContainer: input.hasAncestorContainer,
      });
      for (const diagnostic of styleDiagnostics) {
        collector.add(diagnostic.code, diagnostic.path ?? stylePath, diagnostic.message);
      }
    } else {
      collector.add('STYLE_VALUE_INVALID', stylePath, 'Style must be an object.');
    }
  }

  const explicitBase = explicit !== null ? readExplicitBase(explicit) : {};
  const explicitStates = explicit !== null ? readExplicitLayers(explicit.states) : {};
  const explicitBreakpoints = explicit !== null ? readExplicitLayers(explicit.breakpoints) : {};
  const explicitContainerBreakpoints =
    explicit !== null ? readExplicitLayers(explicit.containerBreakpoints) : {};

  const evaluateLayer = (layer: Record<string, unknown>, layerPath: string): Record<string, unknown> => {
    const expanded = expandShorthands(layer);
    const result: Record<string, unknown> = {};
    for (const [prop, value] of Object.entries(expanded)) {
      const spec = STYLE_PROPERTIES[prop];
      const propPath = `${layerPath}.${prop}`;
      if (spec === undefined) continue;
      if (isRecord(value) && Object.hasOwn(value, '$expr') && input.deferExpr !== true) {
        if (!reactiveSupported(gate)) {
          collector.add('PROFILE_STYLE_UNSUPPORTED', `${propPath}.$expr`, 'Reactive style expressions are unsupported.');
          continue;
        }
        const evaluated = evaluateExpressionValue(value.$expr, scope);
        if (!evaluated.ok || !matchesLiteral(spec, evaluated.value)) {
          collector.add('STYLE_VALUE_INVALID', propPath, `Style expression for '${prop}' did not resolve to a valid value.`);
          continue;
        }
        result[prop] = evaluated.value;
        continue;
      }
      result[prop] = value;
    }
    return result;
  };

  const baseExpanded = expandShorthands({ ...classNameLayers.base, ...explicitBase });
  const baseEvaluated = evaluateLayer(baseExpanded, `${stylePath}.base`);

  const statesMerged = mergeLayerMaps(classNameLayers.states, explicitStates);
  const breakpointsMerged = mergeLayerMaps(classNameLayers.breakpoints, explicitBreakpoints);
  const containerBreakpointsMerged = mergeLayerMaps(
    classNameLayers.containerBreakpoints,
    explicitContainerBreakpoints,
  );

  const evaluateNamedLayers = (
    layers: Record<string, Record<string, unknown>>,
    prefix: string,
  ): Record<string, Record<string, unknown>> | undefined => {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [name, layer] of Object.entries(layers)) {
      const evaluated = evaluateLayer(layer, `${stylePath}.${prefix}.${name}`);
      if (Object.keys(evaluated).length > 0) out[name] = evaluated;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const resolved: ResolvedStyle = {};
  if (Object.keys(baseEvaluated).length > 0) resolved.base = baseEvaluated;
  const states = evaluateNamedLayers(statesMerged, 'states');
  if (states !== undefined) resolved.states = states;
  const breakpoints = evaluateNamedLayers(breakpointsMerged, 'breakpoints');
  if (breakpoints !== undefined) resolved.breakpoints = breakpoints;
  const containerBreakpoints = evaluateNamedLayers(containerBreakpointsMerged, 'containerBreakpoints');
  if (containerBreakpoints !== undefined) resolved.containerBreakpoints = containerBreakpoints;

  if (explicit !== null && isRecord(explicit.container)) {
    const container: { name?: string; type?: string } = {};
    if (typeof explicit.container.name === 'string') container.name = explicit.container.name;
    if (typeof explicit.container.type === 'string') container.type = explicit.container.type;
    resolved.container = container;
  }
  if (explicit !== null) {
    const transition = copyRecord(explicit.transition);
    if (transition !== null) resolved.transition = transition;
    const animation = copyRecord(explicit.animation);
    if (animation !== null) resolved.animation = animation;
  }

  if (Object.keys(resolved).length === 0) {
    return { style: null, diagnostics: collector.diagnostics };
  }
  return { style: resolved, diagnostics: collector.diagnostics };
}

/** Exposes capability helpers for document-level checks without duplicating matrix logic. */
export const styleCapabilityChecks = {
  statesSupported,
  breakpointsSupported,
  breakPropertiesSupported,
  flexLayoutSupported,
  visibilitySupported,
  overflowSupported,
  featureSupported,
  reactiveSupported,
};

export type { StyleGate };
