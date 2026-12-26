export const STYLE_STATES = [
  'hover',
  'focus',
  'focusVisible',
  'active',
  'disabled',
  'selected',
  'invalid',
] as const;

export type StyleStateName = (typeof STYLE_STATES)[number];
export const STYLE_STATE_SET: ReadonlySet<string> = new Set(STYLE_STATES);

export const STYLE_BREAKPOINTS = [
  ['sm', 640],
  ['md', 768],
  ['lg', 1024],
  ['xl', 1280],
] as const;

export const STYLE_BREAKPOINT_NAMES = STYLE_BREAKPOINTS.map(([name]) => name);
export const STYLE_BREAKPOINT_SET: ReadonlySet<string> = new Set(STYLE_BREAKPOINT_NAMES);

export const STYLE_RESERVED_KEYS = [
  'states',
  'breakpoints',
  'containerBreakpoints',
  'container',
  'transition',
  'animation',
] as const;

export const STYLE_RESERVED_SET: ReadonlySet<string> = new Set(STYLE_RESERVED_KEYS);

export const STYLE_ANIMATIONS = [
  'fadeIn',
  'fadeOut',
  'slideInUp',
  'slideInDown',
  'slideInLeft',
  'slideInRight',
  'scaleIn',
  'pulse',
  'spin',
] as const;

export const STYLE_ANIMATION_SET: ReadonlySet<string> = new Set(STYLE_ANIMATIONS);
export const STYLE_INFINITE_ANIMATIONS: ReadonlySet<string> = new Set(['pulse', 'spin']);

export const STYLE_EASINGS = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'] as const;
export const STYLE_EASING_SET: ReadonlySet<string> = new Set(STYLE_EASINGS);

export const STYLE_REDUCED_MOTION_MODES = ['disable', 'ignore'] as const;
export const STYLE_REDUCED_MOTION_SET: ReadonlySet<string> = new Set(STYLE_REDUCED_MOTION_MODES);

export const STYLE_ANIMATION_DIRECTIONS = [
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
] as const;
export const STYLE_ANIMATION_DIRECTION_SET: ReadonlySet<string> = new Set(
  STYLE_ANIMATION_DIRECTIONS,
);

export const STYLE_BREAK_PROPERTIES = ['breakBefore', 'breakAfter', 'breakInside'] as const;
export const STYLE_BREAK_PROPERTY_SET: ReadonlySet<string> = new Set(STYLE_BREAK_PROPERTIES);

export const STYLE_TOKEN_NAMESPACES = ['color', 'space', 'radius', 'font'] as const;
export type StyleTokenNamespace = (typeof STYLE_TOKEN_NAMESPACES)[number];
export const STYLE_TOKEN_NAMESPACE_SET: ReadonlySet<string> = new Set(STYLE_TOKEN_NAMESPACES);

export const TOKEN_REF_RE = /^(?:color|space|radius|font)\.[a-z0-9][a-z0-9-]*$/;

export const DEFAULT_TOKEN_VALUES: Readonly<Record<string, string | number>> = {
  'color.background': '#ffffff',
  'color.foreground': '#0f172a',
  'color.primary': '#2563eb',
  'color.card': '#ffffff',
  'color.destructive': '#dc2626',
  'color.accent': '#f1f5f9',
  'color.border': '#e2e8f0',
  'space.0': 0,
  'space.1': 4,
  'space.2': 8,
  'space.3': 12,
  'space.4': 16,
  'space.5': 20,
  'space.6': 24,
  'space.8': 32,
  'space.10': 40,
  'space.12': 48,
  'radius.none': 0,
  'radius.sm': 4,
  'radius.md': 8,
  'radius.lg': 12,
  'radius.full': 9999,
  'font.sans': 'system-ui, -apple-system, sans-serif',
  'font.serif': 'ui-serif, Georgia, serif',
  'font.mono': 'ui-monospace, SFMono-Regular, monospace',
};

export const DEFAULT_TOKENS: ReadonlySet<string> = new Set(Object.keys(DEFAULT_TOKEN_VALUES));

export const STYLE_UTILITY_SCALES = ['0', '1', '2', '3', '4', '5', '6', '8', '10', '12'] as const;
export const STYLE_UTILITY_SCALE_SET: ReadonlySet<string> = new Set(STYLE_UTILITY_SCALES);

export const STYLE_COLOR_NAMES = [
  'background',
  'foreground',
  'primary',
  'card',
  'destructive',
  'accent',
  'border',
] as const;
export const STYLE_COLOR_NAME_SET: ReadonlySet<string> = new Set(STYLE_COLOR_NAMES);

export const STYLE_FONT_NAMES = ['sans', 'serif', 'mono'] as const;
export const STYLE_RADIUS_NAMES = ['none', 'sm', 'md', 'lg', 'full'] as const;

export type StylePropertyKind = 'number' | 'enum' | 'sizing' | 'token';
export type StylePropertyGroup =
  | 'layout'
  | 'spacing'
  | 'sizing'
  | 'typography'
  | 'surface'
  | 'print';

export interface StylePropertySpec {
  kind: StylePropertyKind;
  values?: readonly string[];
  min?: number;
  exclusiveMin?: boolean;
  max?: number;
  tokenNamespace?: StyleTokenNamespace;
  group: StylePropertyGroup;
  baseOnly?: boolean;
  /** True when profile matrix supports visibility (web/web-ssr/flutter/print only). */
  visibilityProperty?: boolean;
  overflowProperty?: boolean;
}

const LAYOUT_ENUMS: Record<string, readonly string[]> = {
  display: ['flex', 'none'],
  flexDirection: ['row', 'row-reverse', 'column', 'column-reverse'],
  flexWrap: ['nowrap', 'wrap', 'wrap-reverse'],
  justifyContent: ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'],
  alignItems: ['flex-start', 'center', 'flex-end', 'stretch', 'baseline'],
  alignSelf: ['auto', 'flex-start', 'center', 'flex-end', 'stretch', 'baseline'],
};

const SPACE_PROPERTIES = [
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'paddingX',
  'paddingY',
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'marginX',
  'marginY',
  'borderWidth',
] as const;
const PADDING_PROPERTIES: ReadonlySet<string> = new Set([
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'paddingX',
  'paddingY',
]);
const SIZING_PROPERTIES = [
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
] as const;

const TYPOGRAPHY_ENUMS: Record<string, readonly string[]> = {
  fontWeight: ['normal', 'medium', 'semibold', 'bold'],
  textAlign: ['left', 'center', 'right', 'justify'],
  textDecoration: ['none', 'underline', 'line-through'],
  textTransform: ['none', 'uppercase', 'lowercase', 'capitalize'],
};

const SURFACE_ENUMS: Record<string, readonly string[]> = {
  borderStyle: ['solid', 'none'],
  overflow: ['visible', 'hidden'],
  visibility: ['visible', 'hidden'],
};

const BREAK_ENUM: readonly string[] = ['auto', 'avoid', 'page', 'column'];

function buildCatalog(): Readonly<Record<string, StylePropertySpec>> {
  const catalog: Record<string, StylePropertySpec> = {};

  for (const [prop, values] of Object.entries(LAYOUT_ENUMS)) {
    catalog[prop] = { kind: 'enum', values, group: 'layout' };
  }
  for (const prop of ['gap', 'rowGap', 'columnGap'] as const) {
    catalog[prop] = { kind: 'number', min: 0, tokenNamespace: 'space', group: 'layout' };
  }
  for (const prop of SPACE_PROPERTIES) {
    const spec: StylePropertySpec = { kind: 'number', tokenNamespace: 'space', group: 'spacing' };
    if (PADDING_PROPERTIES.has(prop)) spec.min = 0;
    catalog[prop] = spec;
  }
  for (const prop of SIZING_PROPERTIES) {
    catalog[prop] = { kind: 'sizing', min: 0, tokenNamespace: 'space', group: 'sizing' };
  }
  catalog.fontSize = { kind: 'number', exclusiveMin: true, min: 0, group: 'typography' };
  for (const [prop, values] of Object.entries(TYPOGRAPHY_ENUMS)) {
    catalog[prop] = { kind: 'enum', values, group: 'typography' };
  }
  catalog.fontFamily = { kind: 'token', tokenNamespace: 'font', group: 'typography' };
  catalog.lineHeight = { kind: 'number', exclusiveMin: true, min: 0, group: 'typography' };
  catalog.letterSpacing = { kind: 'number', group: 'typography' };
  catalog.color = { kind: 'token', tokenNamespace: 'color', group: 'typography' };
  catalog.backgroundColor = { kind: 'token', tokenNamespace: 'color', group: 'surface' };
  catalog.borderColor = { kind: 'token', tokenNamespace: 'color', group: 'surface' };
  catalog.borderRadius = {
    kind: 'number',
    min: 0,
    tokenNamespace: 'radius',
    group: 'surface',
  };
  for (const [prop, values] of Object.entries(SURFACE_ENUMS)) {
    const spec: StylePropertySpec = { kind: 'enum', values, group: 'surface' };
    if (prop === 'visibility') spec.visibilityProperty = true;
    if (prop === 'overflow') spec.overflowProperty = true;
    catalog[prop] = spec;
  }
  catalog.opacity = { kind: 'number', min: 0, max: 1, group: 'surface' };
  for (const prop of STYLE_BREAK_PROPERTIES) {
    catalog[prop] = {
      kind: 'enum',
      values: BREAK_ENUM,
      group: 'print',
      baseOnly: true,
    };
  }
  return catalog;
}

export const STYLE_PROPERTIES: Readonly<Record<string, StylePropertySpec>> = buildCatalog();

export const STYLE_PROPERTY_NAMES: readonly string[] = Object.keys(STYLE_PROPERTIES);
export const STYLE_PROPERTY_SET: ReadonlySet<string> = new Set(STYLE_PROPERTY_NAMES);

/** Properties allowed inside style layers (states/breakpoints/containerBreakpoints). */
export const STYLE_LAYER_PROPERTY_SET: ReadonlySet<string> = new Set(
  STYLE_PROPERTY_NAMES.filter((name) => STYLE_PROPERTIES[name]?.baseOnly !== true),
);

export function isReservedStyleKey(key: string): boolean {
  return STYLE_RESERVED_SET.has(key);
}

export function isStylePropertyName(key: string): boolean {
  return STYLE_PROPERTY_SET.has(key);
}

export function tokenNamespaceForProperty(prop: string): string | null {
  return STYLE_PROPERTIES[prop]?.tokenNamespace ?? null;
}

/** Shorthand expansion target sides. */
export const SHORTHAND_EXPANSIONS: Readonly<Record<string, readonly [string, string]>> = {
  paddingX: ['paddingLeft', 'paddingRight'],
  paddingY: ['paddingTop', 'paddingBottom'],
  marginX: ['marginLeft', 'marginRight'],
  marginY: ['marginTop', 'marginBottom'],
};

export const PERCENT_VALUE_RE = /^(?:100(?:\.0+)?|[0-9]{1,2}(?:\.[0-9]+)?)%$/;
export const CONTAINER_NAME_RE = /^[a-z][a-zA-Z0-9_-]*$/;
