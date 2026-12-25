export {
  STYLE_STATES,
  STYLE_STATE_SET,
  STYLE_BREAKPOINTS,
  STYLE_BREAKPOINT_NAMES,
  STYLE_BREAKPOINT_SET,
  STYLE_RESERVED_KEYS,
  STYLE_ANIMATIONS,
  STYLE_ANIMATION_SET,
  STYLE_INFINITE_ANIMATIONS,
  STYLE_EASINGS,
  STYLE_REDUCED_MOTION_MODES,
  STYLE_ANIMATION_DIRECTIONS,
  STYLE_BREAK_PROPERTIES,
  STYLE_TOKEN_NAMESPACES,
  STYLE_PROPERTIES,
  STYLE_PROPERTY_NAMES,
  STYLE_LAYER_PROPERTY_SET,
  DEFAULT_TOKEN_VALUES,
  DEFAULT_TOKENS,
  STYLE_UTILITY_SCALES,
  STYLE_COLOR_NAMES,
  TOKEN_REF_RE,
  PERCENT_VALUE_RE,
  isStylePropertyName,
  isReservedStyleKey,
  tokenNamespaceForProperty,
  SHORTHAND_EXPANSIONS,
} from './catalog.ts';
export type { StyleStateName, StylePropertyKind, StylePropertyGroup, StylePropertySpec, StyleTokenNamespace } from './catalog.ts';

export {
  parseStyleDeclaration,
  styleGate,
  styleGateFromManifest,
  profileSupportsFeature,
  featureSupported,
  statesSupported,
  breakpointsSupported,
  breakPropertiesSupported,
  flexLayoutSupported,
  visibilitySupported,
  overflowSupported,
  reactiveSupported,
} from './capabilities.ts';
export type { StyleCapabilityFeature, ProfileStyleDeclaration, StyleGate } from './capabilities.ts';

export { validateStyleNode, validateContainer, validateTransition, validateAnimation } from './validate.ts';
export type { StyleValidationContext, StyleValidationResult } from './validate.ts';

export { parseClassName, classNameToStyle } from './classname.ts';
export type { ClassNameLayers, ClassNameParseResult } from './classname.ts';

export { resolveStyle, styleCapabilityChecks } from './resolve.ts';
export type { ResolvedStyle, ResolveStyleInput, ResolveStyleResult } from './resolve.ts';
