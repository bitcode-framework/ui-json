import type { Diagnostic } from '../expressions/errors.ts';
import {
  PROFILE_IDS,
  PROFILE_ID_SET,
  isValidComponentType,
  type ProfileId,
} from '../components/manifest.ts';
import type { ProfileStyleDeclaration } from '../style/capabilities.ts';
import { STYLE_BREAKPOINT_SET, STYLE_STATE_SET } from '../style/catalog.ts';
import { diagnosticSeverity, diagnosticSource, isPlainObject, type JsonRecord } from '../validation/common.ts';
import { BASELINE_PROFILE_MANIFESTS } from './baseline.ts';
import type { ProfileIdKey } from './baseline.ts';

export { PROFILE_IDS, PROFILE_ID_SET };
export type { ProfileId };

export const ACTION_TYPE_NAMES = [
  'operation',
  'model',
  'url',
  'local',
  'handler',
  'ref',
  'command',
] as const;
export type ActionTypeName = (typeof ACTION_TYPE_NAMES)[number];
export const ACTION_TYPE_SET: ReadonlySet<string> = new Set(ACTION_TYPE_NAMES);

export const EFFECT_TYPE_NAMES = [
  'setValue',
  'setMeta',
  'setError',
  'resetForm',
  'refreshDataSource',
  'invalidateKey',
  'toast',
  'navigate',
  'emit',
  'focus',
  'scrollTo',
  'measure',
] as const;
export type EffectTypeName = (typeof EFFECT_TYPE_NAMES)[number];
export const EFFECT_TYPE_SET: ReadonlySet<string> = new Set(EFFECT_TYPE_NAMES);

export const IMPERATIVE_EFFECTS: ReadonlySet<string> = new Set(['focus', 'scrollTo', 'measure']);
export const PRINT_FORBIDDEN_EFFECTS: ReadonlySet<string> = new Set([
  'focus',
  'scrollTo',
  'measure',
  'navigate',
]);
export const LAYER_H_ACTION_TYPES: ReadonlySet<string> = new Set(['handler', 'ref']);

export type ProfileStylesCapability = ProfileStyleDeclaration;

export interface ProfileCapabilities {
  rawHtml: boolean;
  layerH: boolean;
  actions: string[];
  effects?: string[];
  components?: string[];
  styles?: ProfileStylesCapability;
}

export interface ProfileManifest {
  profile: ProfileId;
  description?: string;
  capabilities: ProfileCapabilities;
}

export interface NormalizedProfileCapabilities {
  profile: ProfileId;
  rawHtml: boolean;
  layerH: boolean;
  actions: readonly string[];
  effects: readonly string[] | null;
  components: readonly string[] | null;
  styles: ProfileStyleDeclaration | null;
}

export interface ResolvedProfile {
  profile: ProfileId | null;
  manifest: ProfileManifest | null;
  capabilities: NormalizedProfileCapabilities | null;
  diagnostics: Diagnostic[];
}

const PROFILE_TOP_FIELDS: ReadonlySet<string> = new Set(['profile', 'description', 'capabilities']);
const CAPABILITY_FIELDS: ReadonlySet<string> = new Set([
  'rawHtml',
  'layerH',
  'actions',
  'effects',
  'components',
  'styles',
]);
const STYLE_FIELDS: ReadonlySet<string> = new Set([
  'reactive',
  'states',
  'breakpoints',
  'containerQueries',
  'transitions',
  'animations',
  'printBreaks',
]);

class ProfileCollector {
  readonly items: Diagnostic[] = [];
  private readonly seen = new Set<string>();

  add(code: string, path?: string, message?: string): void {
    const key = `${code}|${path ?? ''}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const diagnostic: Diagnostic = {
      code,
      message: message ?? `ui-json diagnostic ${code}.`,
      severity: diagnosticSeverity(code),
      source: diagnosticSource(code),
    };
    if (path !== undefined) diagnostic.path = path;
    this.items.push(diagnostic);
  }
}

function checkStringArray(
  value: unknown,
  path: string,
  out: ProfileCollector,
  allowed: ReadonlySet<string>,
  label: string,
): string[] | null {
  if (!Array.isArray(value)) {
    out.add('UI_SCHEMA_INVALID', path, `${label} must be an array.`);
    return null;
  }
  const seen = new Set<string>();
  const result: string[] = [];
  value.forEach((item, index) => {
    if (typeof item !== 'string' || !allowed.has(item)) {
      out.add('UI_SCHEMA_INVALID', `${path}[${index}]`, `${label} entry is not a valid value.`);
      return;
    }
    if (seen.has(item)) {
      out.add('UI_SCHEMA_INVALID', `${path}[${index}]`, `${label} entries must be unique.`);
      return;
    }
    seen.add(item);
    result.push(item);
  });
  return result;
}

function validateStylesCapability(
  value: unknown,
  path: string,
  out: ProfileCollector,
): JsonRecord | null {
  if (!isPlainObject(value)) {
    out.add('UI_SCHEMA_INVALID', path, 'styles capability must be an object.');
    return null;
  }
  for (const key of Object.keys(value)) {
    if (!STYLE_FIELDS.has(key)) {
      out.add('UI_UNKNOWN_FIELD', `${path}.${key}`, `Unknown styles capability field '${key}'.`);
    }
  }
  for (const flag of [
    'reactive',
    'containerQueries',
    'transitions',
    'animations',
    'printBreaks',
  ] as const) {
    if (Object.hasOwn(value, flag) && typeof value[flag] !== 'boolean') {
      out.add('UI_SCHEMA_INVALID', `${path}.${flag}`, `styles.${flag} must be a boolean.`);
    }
  }
  if (Object.hasOwn(value, 'states')) {
    checkStringArray(value.states, `${path}.states`, out, STYLE_STATE_SET, 'styles.states');
  }
  if (Object.hasOwn(value, 'breakpoints')) {
    checkStringArray(
      value.breakpoints,
      `${path}.breakpoints`,
      out,
      STYLE_BREAKPOINT_SET,
      'styles.breakpoints',
    );
  }
  return value;
}

function checkStylesInvariants(
  profile: ProfileId,
  styles: JsonRecord | null,
  path: string,
  out: ProfileCollector,
): void {
  if (styles === null) return;
  if (profile === 'email' || profile === 'print') {
    if (styles.reactive === true) {
      out.add('PROFILE_STYLE_UNSUPPORTED', `${path}.reactive`, `${profile} does not support reactive styles.`);
    }
    if (Array.isArray(styles.states) && styles.states.length > 0) {
      out.add('PROFILE_STYLE_UNSUPPORTED', `${path}.states`, `${profile} does not support style states.`);
    }
    if (Array.isArray(styles.breakpoints) && styles.breakpoints.length > 0) {
      out.add('PROFILE_STYLE_UNSUPPORTED', `${path}.breakpoints`, `${profile} does not support breakpoints.`);
    }
    for (const flag of ['containerQueries', 'transitions', 'animations'] as const) {
      if (styles[flag] === true) {
        out.add('PROFILE_STYLE_UNSUPPORTED', `${path}.${flag}`, `${profile} does not support styles.${flag}.`);
      }
    }
  }
  if (profile === 'email' && styles.printBreaks === true) {
    out.add('PROFILE_STYLE_UNSUPPORTED', `${path}.printBreaks`, 'email does not support print breaks.');
  }
  if (profile === 'print' && Object.hasOwn(styles, 'printBreaks') && styles.printBreaks !== true) {
    out.add('PROFILE_STYLE_UNSUPPORTED', `${path}.printBreaks`, 'print requires styles.printBreaks: true.');
  }
}

/**
 * Validates a profile capability manifest (schema shape plus spec/profiles-v1.md §2 invariants).
 * Unknown or invalid profile ids are `PROFILE_UNKNOWN`; shape violations reject with stable codes.
 */
export function validateProfile(manifest: unknown): Diagnostic[] {
  const out = new ProfileCollector();
  if (!isPlainObject(manifest)) {
    out.add('UI_SCHEMA_INVALID', '', 'Profile manifest must be an object.');
    return out.items;
  }
  for (const key of Object.keys(manifest)) {
    if (!PROFILE_TOP_FIELDS.has(key)) {
      out.add('UI_UNKNOWN_FIELD', key, `Unknown profile manifest field '${key}'.`);
    }
  }
  const profileRaw = manifest.profile;
  if (typeof profileRaw !== 'string' || profileRaw.length === 0) {
    out.add('PROFILE_UNKNOWN', 'profile', 'Profile manifest must declare a profile id.');
    return out.items;
  }
  if (!PROFILE_ID_SET.has(profileRaw)) {
    out.add('PROFILE_UNKNOWN', 'profile', `Unknown profile '${profileRaw}'.`);
    return out.items;
  }
  const profile = profileRaw as ProfileId;
  if (Object.hasOwn(manifest, 'description') && typeof manifest.description !== 'string') {
    out.add('UI_SCHEMA_INVALID', 'description', 'description must be a string.');
  }
  const capabilities = manifest.capabilities;
  if (!isPlainObject(capabilities)) {
    out.add('UI_SCHEMA_INVALID', 'capabilities', 'capabilities must be an object.');
    return out.items;
  }
  for (const key of Object.keys(capabilities)) {
    if (!CAPABILITY_FIELDS.has(key)) {
      out.add('UI_UNKNOWN_FIELD', `capabilities.${key}`, `Unknown capability field '${key}'.`);
    }
  }
  if (typeof capabilities.rawHtml !== 'boolean') {
    out.add('UI_SCHEMA_INVALID', 'capabilities.rawHtml', 'capabilities.rawHtml must be a boolean.');
  }
  if (typeof capabilities.layerH !== 'boolean') {
    out.add('UI_SCHEMA_INVALID', 'capabilities.layerH', 'capabilities.layerH must be a boolean.');
  }
  let actions: string[] | null = null;
  if (!Object.hasOwn(capabilities, 'actions')) {
    out.add('UI_SCHEMA_INVALID', 'capabilities.actions', 'capabilities.actions is required.');
  } else {
    actions = checkStringArray(
      capabilities.actions,
      'capabilities.actions',
      out,
      ACTION_TYPE_SET,
      'capabilities.actions',
    );
  }
  if (Object.hasOwn(capabilities, 'effects')) {
    checkStringArray(
      capabilities.effects,
      'capabilities.effects',
      out,
      EFFECT_TYPE_SET,
      'capabilities.effects',
    );
  }
  if (Object.hasOwn(capabilities, 'components')) {
    if (!Array.isArray(capabilities.components)) {
      out.add('UI_SCHEMA_INVALID', 'capabilities.components', 'capabilities.components must be an array.');
    } else {
      const seen = new Set<string>();
      capabilities.components.forEach((item, index) => {
        const path = `capabilities.components[${index}]`;
        if (typeof item !== 'string' || !isValidComponentType(item)) {
          out.add('UI_SCHEMA_INVALID', path, 'capabilities.components entries must be component types.');
          return;
        }
        if (seen.has(item)) {
          out.add('UI_SCHEMA_INVALID', path, 'capabilities.components entries must be unique.');
          return;
        }
        seen.add(item);
      });
    }
  }
  let styles: JsonRecord | null = null;
  if (Object.hasOwn(capabilities, 'styles')) {
    styles = validateStylesCapability(capabilities.styles, 'capabilities.styles', out);
  }

  // Profile family invariants (spec/profiles-v1.md §2).
  if (
    (profile === 'web-ssr' || profile === 'flutter' || profile === 'react-native' || profile === 'print') &&
    capabilities.rawHtml !== false
  ) {
    out.add('UI_SCHEMA_INVALID', 'capabilities.rawHtml', `${profile} requires capabilities.rawHtml: false.`);
  }
  if ((profile === 'web-ssr' || profile === 'email' || profile === 'print') && capabilities.layerH !== false) {
    out.add('UI_SCHEMA_INVALID', 'capabilities.layerH', `${profile} requires capabilities.layerH: false.`);
  }
  if (capabilities.layerH === false && actions !== null) {
    actions.forEach((action, index) => {
      if (LAYER_H_ACTION_TYPES.has(action)) {
        out.add(
          'PROFILE_LAYER_H_UNSUPPORTED',
          `capabilities.actions[${index}]`,
          `capabilities.layerH: false forbids the '${action}' action.`,
        );
      }
    });
  }
  if (profile === 'email') {
    if (actions !== null && actions.length > 0) {
      out.add('PROFILE_ACTION_UNSUPPORTED', 'capabilities.actions', 'email forbids interactive actions.');
    }
    if (Array.isArray(capabilities.effects) && capabilities.effects.length > 0) {
      out.add('PROFILE_EFFECT_UNSUPPORTED', 'capabilities.effects', 'email forbids effects.');
    }
  }
  checkStylesInvariants(profile, styles, 'capabilities.styles', out);
  return out.items;
}

function normalizeCapabilities(manifest: ProfileManifest): NormalizedProfileCapabilities {
  const caps = manifest.capabilities;
  return {
    profile: manifest.profile,
    rawHtml: caps.rawHtml === true,
    layerH: caps.layerH === true,
    actions: Array.isArray(caps.actions) ? [...caps.actions] : [],
    effects: Array.isArray(caps.effects) ? [...caps.effects] : null,
    components: Array.isArray(caps.components) ? [...caps.components] : null,
    styles: isPlainObject(caps.styles) ? { ...caps.styles } : null,
  };
}

/** Resolves a profile id (using the baseline manifest) or a host capability manifest object. */
export function resolveProfileManifest(input: unknown): ResolvedProfile {
  if (typeof input === 'string') {
    if (!PROFILE_ID_SET.has(input)) {
      const out = new ProfileCollector();
      out.add('PROFILE_UNKNOWN', 'profile', `Unknown profile '${input}'.`);
      return { profile: null, manifest: null, capabilities: null, diagnostics: out.items };
    }
    const manifest = getBaselineProfileManifest(input as ProfileId);
    return {
      profile: input as ProfileId,
      manifest,
      capabilities: normalizeCapabilities(manifest),
      diagnostics: [],
    };
  }
  const diagnostics = validateProfile(input);
  if (diagnostics.length > 0 || !isPlainObject(input)) {
    return { profile: null, manifest: null, capabilities: null, diagnostics };
  }
  const manifest = input as unknown as ProfileManifest;
  return {
    profile: manifest.profile,
    manifest,
    capabilities: normalizeCapabilities(manifest),
    diagnostics: [],
  };
}

function getBaselineProfileManifest(profile: ProfileId): ProfileManifest {
  return cloneJson(BASELINE_PROFILE_MANIFESTS[profile]) as unknown as ProfileManifest;
}

function cloneJson<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneJson(item)) as unknown as T;
  if (isPlainObject(value)) {
    const out: JsonRecord = {};
    for (const [key, child] of Object.entries(value)) out[key] = cloneJson(child);
    return out as unknown as T;
  }
  return value;
}

export type { ProfileIdKey };

export function baselineProfiles(): Readonly<Record<ProfileIdKey, ProfileManifest>> {
  return BASELINE_PROFILE_MANIFESTS;
}
