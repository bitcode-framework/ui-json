import { deepEqual } from '../expressions/ast.ts';
import type { Diagnostic } from '../expressions/errors.ts';
import { makeDiagnostic } from '../validation/common.ts';
import {
  DEFAULT_TOKENS,
  STYLE_BREAKPOINT_NAMES,
  STYLE_COLOR_NAME_SET,
  STYLE_UTILITY_SCALE_SET,
  type StyleTokenNamespace,
} from './catalog.ts';
import { featureSupported, type StyleGate } from './capabilities.ts';
import { validateStylePropertyValue } from './validate.ts';

export interface ClassNameLayers {
  base: Record<string, unknown>;
  states: Record<string, Record<string, unknown>>;
  breakpoints: Record<string, Record<string, unknown>>;
  containerBreakpoints: Record<string, Record<string, unknown>>;
}

export interface ClassNameParseResult {
  layers: ClassNameLayers;
  diagnostics: Diagnostic[];
}

interface UtilityMatch {
  property: string;
  value: unknown;
}

const STATE_PREFIXES: Readonly<Record<string, string>> = {
  hover: 'hover',
  focus: 'focus',
  'focus-visible': 'focusVisible',
  active: 'active',
  disabled: 'disabled',
  selected: 'selected',
  invalid: 'invalid',
};

const BREAKPOINT_PREFIX_SET: ReadonlySet<string> = new Set<string>(STYLE_BREAKPOINT_NAMES);
const CONTAINER_PREFIX_TO_NAME: Readonly<Record<string, string>> = {
  'cq-sm': 'sm',
  'cq-md': 'md',
  'cq-lg': 'lg',
  'cq-xl': 'xl',
};

function token(prefix: StyleTokenNamespace, name: string): { $token: string } {
  return { $token: `${prefix}.${name}` };
}

function scaleSuffix(core: string, prefix: string): string | null {
  if (!core.startsWith(`${prefix}-`)) return null;
  const suffix = core.slice(prefix.length + 1);
  return STYLE_UTILITY_SCALE_SET.has(suffix) ? suffix : null;
}

function exactMatch(core: string, table: Readonly<Record<string, UtilityMatch>>): UtilityMatch | null {
  return Object.hasOwn(table, core) ? (table[core] ?? null) : null;
}

const DISPLAY: Readonly<Record<string, UtilityMatch>> = {
  flex: { property: 'display', value: 'flex' },
  hidden: { property: 'display', value: 'none' },
};

const FLEX_DIRECTION: Readonly<Record<string, UtilityMatch>> = {
  'flex-row': { property: 'flexDirection', value: 'row' },
  'flex-row-reverse': { property: 'flexDirection', value: 'row-reverse' },
  'flex-col': { property: 'flexDirection', value: 'column' },
  'flex-col-reverse': { property: 'flexDirection', value: 'column-reverse' },
};

const FLEX_WRAP: Readonly<Record<string, UtilityMatch>> = {
  'flex-wrap': { property: 'flexWrap', value: 'wrap' },
  'flex-wrap-reverse': { property: 'flexWrap', value: 'wrap-reverse' },
  'flex-nowrap': { property: 'flexWrap', value: 'nowrap' },
};

const ALIGN_ITEMS: Readonly<Record<string, string>> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  stretch: 'stretch',
  baseline: 'baseline',
};

const JUSTIFY_CONTENT: Readonly<Record<string, string>> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  between: 'space-between',
  around: 'space-around',
  evenly: 'space-evenly',
};

const ALIGN_SELF: Readonly<Record<string, string>> = {
  auto: 'auto',
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  stretch: 'stretch',
  baseline: 'baseline',
};

const PADDING_SHORTHANDS: Readonly<Record<string, string>> = {
  p: 'padding',
  px: 'paddingX',
  py: 'paddingY',
  pt: 'paddingTop',
  pr: 'paddingRight',
  pb: 'paddingBottom',
  pl: 'paddingLeft',
};

const MARGIN_SHORTHANDS: Readonly<Record<string, string>> = {
  m: 'margin',
  mx: 'marginX',
  my: 'marginY',
  mt: 'marginTop',
  mr: 'marginRight',
  mb: 'marginBottom',
  ml: 'marginLeft',
};

const SIZING_SHORTHANDS: Readonly<Record<string, string>> = {
  w: 'width',
  h: 'height',
  'min-w': 'minWidth',
  'min-h': 'minHeight',
  'max-w': 'maxWidth',
  'max-h': 'maxHeight',
};

const SIZE_PERCENT: Readonly<Record<string, UtilityMatch>> = {
  'w-full': { property: 'width', value: '100%' },
  'w-half': { property: 'width', value: '50%' },
  'h-full': { property: 'height', value: '100%' },
  'h-half': { property: 'height', value: '50%' },
};

const FONT_SIZES: Readonly<Record<string, number>> = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 20,
  xl: 24,
};

const FONT_WEIGHTS: Readonly<Record<string, UtilityMatch>> = {
  'font-normal': { property: 'fontWeight', value: 'normal' },
  'font-medium': { property: 'fontWeight', value: 'medium' },
  'font-semibold': { property: 'fontWeight', value: 'semibold' },
  'font-bold': { property: 'fontWeight', value: 'bold' },
};

const LINE_HEIGHTS: Readonly<Record<string, number>> = {
  'leading-tight': 1.25,
  'leading-normal': 1.5,
  'leading-loose': 1.75,
};

const LETTER_SPACINGS: Readonly<Record<string, number>> = {
  'tracking-tight': -0.5,
  'tracking-normal': 0,
  'tracking-wide': 0.5,
};

const FONT_FAMILIES: Readonly<Record<string, UtilityMatch>> = {
  'font-sans': { property: 'fontFamily', value: token('font', 'sans') },
  'font-serif': { property: 'fontFamily', value: token('font', 'serif') },
  'font-mono': { property: 'fontFamily', value: token('font', 'mono') },
};

const TEXT_ALIGN: Readonly<Record<string, string>> = {
  left: 'left',
  center: 'center',
  right: 'right',
  justify: 'justify',
};

const TEXT_DECORATION: Readonly<Record<string, UtilityMatch>> = {
  underline: { property: 'textDecoration', value: 'underline' },
  'line-through': { property: 'textDecoration', value: 'line-through' },
  'no-underline': { property: 'textDecoration', value: 'none' },
};

const TEXT_TRANSFORM: Readonly<Record<string, UtilityMatch>> = {
  uppercase: { property: 'textTransform', value: 'uppercase' },
  lowercase: { property: 'textTransform', value: 'lowercase' },
  capitalize: { property: 'textTransform', value: 'capitalize' },
  'normal-case': { property: 'textTransform', value: 'none' },
};

const BORDER_WIDTHS: Readonly<Record<string, UtilityMatch>> = {
  'border-0': { property: 'borderWidth', value: 0 },
  border: { property: 'borderWidth', value: 1 },
  'border-2': { property: 'borderWidth', value: 2 },
  'border-4': { property: 'borderWidth', value: 4 },
};

const BORDER_STYLES: Readonly<Record<string, UtilityMatch>> = {
  'border-solid': { property: 'borderStyle', value: 'solid' },
  'border-none': { property: 'borderStyle', value: 'none' },
};

const RADIUS_NAMES = ['none', 'sm', 'md', 'lg', 'full'] as const;
const RADIUS_SET: ReadonlySet<string> = new Set(RADIUS_NAMES);

const OPACITIES: Readonly<Record<string, number>> = {
  'opacity-0': 0,
  'opacity-25': 0.25,
  'opacity-50': 0.5,
  'opacity-75': 0.75,
  'opacity-100': 1,
};

const OVERFLOW: Readonly<Record<string, UtilityMatch>> = {
  'overflow-visible': { property: 'overflow', value: 'visible' },
  'overflow-hidden': { property: 'overflow', value: 'hidden' },
  visible: { property: 'visibility', value: 'visible' },
  invisible: { property: 'visibility', value: 'hidden' },
};

const BREAK_SUFFIXES: ReadonlySet<string> = new Set(['auto', 'avoid', 'page', 'column']);
const BREAK_PREFIXES: Readonly<Record<string, string>> = {
  'break-before-': 'breakBefore',
  'break-after-': 'breakAfter',
  'break-inside-': 'breakInside',
};

function matchUtility(core: string): UtilityMatch | null {
  const direct = exactMatch(core, DISPLAY);
  if (direct !== null) return direct;
  const direction = exactMatch(core, FLEX_DIRECTION);
  if (direction !== null) return direction;
  const wrap = exactMatch(core, FLEX_WRAP);
  if (wrap !== null) return wrap;

  if (core.startsWith('items-')) {
    const suffix = core.slice('items-'.length);
    if (Object.hasOwn(ALIGN_ITEMS, suffix)) {
      return { property: 'alignItems', value: ALIGN_ITEMS[suffix] };
    }
  }
  if (core.startsWith('justify-')) {
    const suffix = core.slice('justify-'.length);
    if (Object.hasOwn(JUSTIFY_CONTENT, suffix)) {
      return { property: 'justifyContent', value: JUSTIFY_CONTENT[suffix] };
    }
  }
  if (core.startsWith('self-')) {
    const suffix = core.slice('self-'.length);
    if (Object.hasOwn(ALIGN_SELF, suffix)) {
      return { property: 'alignSelf', value: ALIGN_SELF[suffix] };
    }
  }

  for (const [prefix, prop] of [
    ['gap', 'gap'],
    ['row-gap', 'rowGap'],
    ['col-gap', 'columnGap'],
  ] as const) {
    const suffix = scaleSuffix(core, prefix);
    if (suffix !== null) return { property: prop, value: token('space', suffix) };
  }

  for (const [prefix, prop] of Object.entries(PADDING_SHORTHANDS)) {
    const suffix = scaleSuffix(core, prefix);
    if (suffix !== null) return { property: prop, value: token('space', suffix) };
  }
  for (const [prefix, prop] of Object.entries(MARGIN_SHORTHANDS)) {
    const suffix = scaleSuffix(core, prefix);
    if (suffix !== null) return { property: prop, value: token('space', suffix) };
  }
  for (const [prefix, prop] of Object.entries(SIZING_SHORTHANDS)) {
    const suffix = scaleSuffix(core, prefix);
    if (suffix !== null) return { property: prop, value: token('space', suffix) };
  }
  const percent = exactMatch(core, SIZE_PERCENT);
  if (percent !== null) return percent;

  if (core.startsWith('text-')) {
    const suffix = core.slice('text-'.length);
    if (Object.hasOwn(FONT_SIZES, suffix)) {
      return { property: 'fontSize', value: FONT_SIZES[suffix] };
    }
  }
  const weight = exactMatch(core, FONT_WEIGHTS);
  if (weight !== null) return weight;
  if (Object.hasOwn(LINE_HEIGHTS, core)) {
    return { property: 'lineHeight', value: LINE_HEIGHTS[core] };
  }
  if (Object.hasOwn(LETTER_SPACINGS, core)) {
    return { property: 'letterSpacing', value: LETTER_SPACINGS[core] };
  }
  const family = exactMatch(core, FONT_FAMILIES);
  if (family !== null) return family;
  if (core.startsWith('text-')) {
    const suffix = core.slice('text-'.length);
    if (Object.hasOwn(TEXT_ALIGN, suffix)) {
      return { property: 'textAlign', value: TEXT_ALIGN[suffix] };
    }
  }
  const decoration = exactMatch(core, TEXT_DECORATION);
  if (decoration !== null) return decoration;
  const transform = exactMatch(core, TEXT_TRANSFORM);
  if (transform !== null) return transform;

  for (const [prefix, prop] of [
    ['text-', 'color'],
    ['bg-', 'backgroundColor'],
    ['border-', 'borderColor'],
  ] as const) {
    if (core.startsWith(prefix)) {
      const suffix = core.slice(prefix.length);
      if (STYLE_COLOR_NAME_SET.has(suffix)) {
        return { property: prop, value: token('color', suffix) };
      }
    }
  }

  const borderWidth = exactMatch(core, BORDER_WIDTHS);
  if (borderWidth !== null) return borderWidth;
  const borderStyle = exactMatch(core, BORDER_STYLES);
  if (borderStyle !== null) return borderStyle;

  if (core.startsWith('rounded-')) {
    const suffix = core.slice('rounded-'.length);
    if (RADIUS_SET.has(suffix)) {
      return { property: 'borderRadius', value: token('radius', suffix) };
    }
  }
  if (Object.hasOwn(OPACITIES, core)) {
    return { property: 'opacity', value: OPACITIES[core] };
  }
  const overflow = exactMatch(core, OVERFLOW);
  if (overflow !== null) return overflow;

  for (const [prefix, prop] of Object.entries(BREAK_PREFIXES)) {
    if (core.startsWith(prefix)) {
      const suffix = core.slice(prefix.length);
      if (BREAK_SUFFIXES.has(suffix)) return { property: prop, value: suffix };
    }
  }
  return null;
}

function emptyLayers(): ClassNameLayers {
  return { base: {}, states: {}, breakpoints: {}, containerBreakpoints: {} };
}

export function parseClassName(
  className: unknown,
  path: string,
  gate: StyleGate,
  tokens?: ReadonlySet<string>,
): ClassNameParseResult {
  const layers = emptyLayers();
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();
  const add = (code: string, p: string, message: string): void => {
    const key = `${code}|${p}`;
    if (seen.has(key)) return;
    seen.add(key);
    diagnostics.push(makeDiagnostic(code, p, message));
  };
  const push = (items: readonly Diagnostic[]): void => {
    for (const item of items) {
      const key = `${item.code}|${item.path ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      diagnostics.push(item);
    }
  };
  if (typeof className !== 'string') {
    add('STYLE_CLASS_UNKNOWN', path, 'className must be a literal string.');
    return { layers, diagnostics };
  }
  const trimmed = className.replace(/^[ \t]+|[ \t]+$/g, '');
  if (trimmed.length === 0) {
    add('STYLE_CLASS_UNKNOWN', path, 'className must not be empty.');
    return { layers, diagnostics };
  }
  if (/\s/.test(trimmed.replace(/[ \t]/g, ''))) {
    // Newlines and other non-space/tab whitespace are outside the grammar.
    add('STYLE_CLASS_UNKNOWN', path, 'className contains unsupported whitespace.');
    return { layers, diagnostics };
  }
  const tokenList = trimmed.split(/[ \t]+/);
  const tokenSet = tokens ?? DEFAULT_TOKENS;
  for (const raw of tokenList) {
    const parts = raw.split(':');
    let stateName: string | null = null;
    let breakpointName: string | null = null;
    let containerName: string | null = null;
    let core: string | null = null;
    if (parts.length === 1) {
      core = parts[0] ?? null;
    } else if (parts.length === 2) {
      const first = parts[0] ?? '';
      const second = parts[1] ?? '';
      if (Object.hasOwn(STATE_PREFIXES, first)) {
        stateName = STATE_PREFIXES[first] ?? null;
        core = second;
      } else if (BREAKPOINT_PREFIX_SET.has(first)) {
        breakpointName = first;
        core = second;
      } else if (Object.hasOwn(CONTAINER_PREFIX_TO_NAME, first)) {
        containerName = CONTAINER_PREFIX_TO_NAME[first] ?? null;
        core = second;
      }
    }
    if (core === null || core.length === 0) {
      // Covers unknown prefixes and combined multi-prefix tokens (e.g. `hover:md:p-4`):
      // v1 allows at most one prefix per token (spec/style-v1.md §5/§8/§11.1), and the
      // Style AST has no combined state+breakpoint layer to represent them.
      add('STYLE_CLASS_UNKNOWN', path, `Unknown className utility '${raw}'.`);
      continue;
    }
    const match = matchUtility(core);
    if (match === null) {
      add('STYLE_CLASS_UNKNOWN', path, `Unknown className utility '${raw}'.`);
      continue;
    }
    const utilityPath = `${path}.${raw}`;
    let target: Record<string, unknown>;
    if (stateName !== null) {
      if (!featureSupported(gate, 'states', stateName)) {
        add('PROFILE_STYLE_UNSUPPORTED', utilityPath, `Style state utility '${raw}' is unsupported on this profile.`);
      }
      const bucket = layers.states[stateName] ?? {};
      layers.states[stateName] = bucket;
      target = bucket;
    } else if (breakpointName !== null) {
      if (!featureSupported(gate, 'breakpoints', breakpointName)) {
        add('PROFILE_STYLE_UNSUPPORTED', utilityPath, `Breakpoint utility '${raw}' is unsupported on this profile.`);
      }
      const bucket = layers.breakpoints[breakpointName] ?? {};
      layers.breakpoints[breakpointName] = bucket;
      target = bucket;
    } else if (containerName !== null) {
      if (!featureSupported(gate, 'containerQueries')) {
        add('PROFILE_STYLE_UNSUPPORTED', utilityPath, `Container query utility '${raw}' is unsupported on this profile.`);
      }
      const bucket = layers.containerBreakpoints[containerName] ?? {};
      layers.containerBreakpoints[containerName] = bucket;
      target = bucket;
    } else {
      target = layers.base;
    }
    if (Object.hasOwn(target, match.property)) {
      if (deepEqual(target[match.property], match.value)) continue;
      add(
        'STYLE_VALUE_INVALID',
        utilityPath,
        `Conflicting className utilities target '${match.property}'.`,
      );
      continue;
    }
    target[match.property] = match.value;
    push(validateStylePropertyValue(match.property, match.value, utilityPath, gate, tokenSet));
  }
  return { layers, diagnostics };
}

export function classNameToStyle(className: unknown, path: string, gate: StyleGate): Record<string, unknown> | null {
  if (typeof className !== 'string') return null;
  const parsed = parseClassName(className, path, gate);
  const style: Record<string, unknown> = {};
  const hasBase = Object.keys(parsed.layers.base).length > 0;
  if (hasBase) Object.assign(style, parsed.layers.base);
  if (Object.keys(parsed.layers.states).length > 0) style.states = parsed.layers.states;
  if (Object.keys(parsed.layers.breakpoints).length > 0) style.breakpoints = parsed.layers.breakpoints;
  if (Object.keys(parsed.layers.containerBreakpoints).length > 0) {
    style.containerBreakpoints = parsed.layers.containerBreakpoints;
  }
  return Object.keys(style).length > 0 ? style : null;
}
