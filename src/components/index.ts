export {
  PROFILE_IDS,
  PROFILE_ID_SET,
  VALUE_TYPE_NAMES,
  VALUE_TYPE_NAME_SET,
  isValidComponentType,
  matchesDeclaredType,
  validateManifest,
  normalizeManifest,
  checkCompositeContract,
  isManifestDeprecated,
} from './manifest.ts';
export type {
  ProfileId,
  ValueTypeName,
  PropDeclaration,
  SlotArgDeclaration,
  SlotDeclaration,
  ForwardDeclaration,
  CommandDeclaration,
  EventDeclaration,
  DataSourceDescriptor,
  I18nMarker,
  DeprecatedMarkerObject,
  A11yDeclaration,
  ComponentManifest,
  NormalizedManifest,
  ValidateManifestOptions,
  CompositeContractOptions,
} from './manifest.ts';

export {
  BUILTIN_MANIFESTS,
  BUILTIN_UI_TYPES,
  BUILTIN_NORMALIZED,
  OVERLAY_TYPES,
  INTERACTIVE_REQUIRES_LABEL,
} from './builtin.ts';

export {
  buildRegistry,
  resolveComponentVersion,
  resolveConstraints,
  resolveManifestDependencies,
  registerBuiltins,
  normalizeManifestCollection,
  isValidRegistryType,
} from './registry.ts';
export type {
  Registry,
  RegistryEntry,
  VersionConstraint,
  VersionResolution,
  BuildRegistryOptions,
  ResolveConstraintsResult,
  DependencyResolution,
  ManifestCollectionItem,
} from './registry.ts';

export {
  parseVersion,
  formatVersion,
  compareVersions,
  parseRange,
  satisfies,
  satisfiesRangeString,
  isExactVersion,
  selectHighest,
} from './semver.ts';
export type { SemverVersion, ComparatorOp, Comparator, VersionRange } from './semver.ts';

export {
  ALLOWED_RAW_HTML_ELEMENTS,
  ALLOWED_RAW_HTML_ATTRIBUTES,
  validateRawHtmlAsset,
  validateRawHtmlSrc,
  validateRawHtmlSource,
  sanitizeRawHtml,
  isRawHtmlAllowlist,
  rawHtmlDiagnostic,
} from './raw-html.ts';
export type {
  RawIssue,
  RawHtmlAllowlist,
  SanitizedRawHtml,
  RawHtmlSourceValidation,
  SanitizeResult,
  SanitizeOptions,
} from './raw-html.ts';
