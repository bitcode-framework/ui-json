import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { isCodecError, decodeJsonc } from '../../codec-jsonc/src/index.ts';
import { compareVersions, parseRange, parseVersion } from '../../../src/components/semver.ts';
import type { SemverVersion, VersionRange } from '../../../src/components/semver.ts';
import { validateManifest as validateComponentManifest } from '../../../src/components/manifest.ts';
import { CliError, hasErrors, isPlainObject, makeCliDiagnostic, usageError } from './diagnostics.ts';
import type { CliDiagnostic } from './diagnostics.ts';
import { generateManifest } from './manifest-generator.ts';
import { loadSchemaValidators } from './schemas.ts';
import { loadWorkspace } from './workspace.ts';

export const MANIFEST_CHANGE_LEVELS = ['none', 'patch', 'minor', 'major'] as const;
export type ManifestChangeLevel = (typeof MANIFEST_CHANGE_LEVELS)[number];

export interface ManifestChange {
  level: ManifestChangeLevel;
  path: string;
  message: string;
}

export interface SemverGuardResult {
  changes: ManifestChange[];
  level: ManifestChangeLevel;
  diagnostics: CliDiagnostic[];
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a).sort();
    const bKeys = Object.keys(b).sort();
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key, index) => key === bKeys[index] && deepEqual(a[key], b[key]));
  }
  return false;
}

function asRecord(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {};
}

function payloadTypeEqual(a: unknown, b: unknown): boolean {
  return deepEqual(a, b);
}

function compareRemainingFields(
  oldDecl: Record<string, unknown>,
  newDecl: Record<string, unknown>,
  handled: readonly string[],
  path: string,
  label: string,
  out: ManifestChange[],
): void {
  const keys = new Set([...Object.keys(oldDecl), ...Object.keys(newDecl)]);
  for (const key of [...keys].sort()) {
    if (handled.includes(key)) continue;
    if (!deepEqual(oldDecl[key], newDecl[key])) {
      out.push({ level: 'patch', path: `${path}.${key}`, message: `${label} '${key}' changed` });
    }
  }
}

function comparePayloadMap(
  oldPayload: unknown,
  newPayload: unknown,
  path: string,
  out: ManifestChange[],
): void {
  const oldRecord = asRecord(oldPayload);
  const newRecord = asRecord(newPayload);
  for (const key of Object.keys(oldRecord).sort()) {
    const fieldPath = `${path}.${key}`;
    if (!Object.hasOwn(newRecord, key)) {
      out.push({ level: 'major', path: fieldPath, message: `payload field '${key}' was removed` });
      continue;
    }
    if (!payloadTypeEqual(oldRecord[key], newRecord[key])) {
      out.push({ level: 'major', path: fieldPath, message: `payload field '${key}' changed type` });
    }
  }
  for (const key of Object.keys(newRecord).sort()) {
    if (!Object.hasOwn(oldRecord, key)) {
      out.push({ level: 'minor', path: `${path}.${key}`, message: `payload field '${key}' was added` });
    }
  }
}

function typeNamesOfMap(map: unknown): Record<string, unknown> {
  return asRecord(map);
}

function comparePropMaps(oldProps: unknown, newProps: unknown, out: ManifestChange[]): void {
  const oldMap = typeNamesOfMap(oldProps);
  const newMap = typeNamesOfMap(newProps);
  for (const name of Object.keys(oldMap).sort()) {
    const path = `props.${name}`;
    if (!Object.hasOwn(newMap, name)) {
      out.push({ level: 'major', path, message: `prop '${name}' was removed` });
      continue;
    }
    const oldDecl = asRecord(oldMap[name]);
    const newDecl = asRecord(newMap[name]);
    if (!deepEqual(oldDecl.type, newDecl.type)) {
      out.push({ level: 'major', path: `${path}.type`, message: `prop '${name}' changed type` });
    }
    const oldRequired = oldDecl.required === true;
    const newRequired = newDecl.required === true;
    if (!oldRequired && newRequired) {
      out.push({ level: 'major', path: `${path}.required`, message: `prop '${name}' became required` });
    } else if (oldRequired && !newRequired) {
      out.push({ level: 'patch', path: `${path}.required`, message: `prop '${name}' is no longer required` });
    }
    const oldBindable = oldDecl.bindable === true;
    const newBindable = newDecl.bindable === true;
    if (oldBindable && !newBindable) {
      out.push({ level: 'major', path: `${path}.bindable`, message: `prop '${name}' is no longer bindable` });
    } else if (!oldBindable && newBindable) {
      out.push({ level: 'patch', path: `${path}.bindable`, message: `prop '${name}' became bindable` });
    }
    if (!deepEqual(oldDecl.default, newDecl.default)) {
      out.push({ level: 'patch', path: `${path}.default`, message: `prop '${name}' default changed` });
    }
    if (!deepEqual(oldDecl.description, newDecl.description)) {
      out.push({ level: 'patch', path: `${path}.description`, message: `prop '${name}' description changed` });
    }
    compareRemainingFields(oldDecl, newDecl, ['type', 'required', 'bindable', 'default', 'description'], path, `prop '${name}' field`, out);
  }
  for (const name of Object.keys(newMap).sort()) {
    if (Object.hasOwn(oldMap, name)) continue;
    const decl = asRecord(newMap[name]);
    if (decl.required === true) {
      out.push({ level: 'major', path: `props.${name}`, message: `required prop '${name}' was added` });
    } else {
      out.push({ level: 'minor', path: `props.${name}`, message: `optional prop '${name}' was added` });
    }
  }
}

function compareEvents(oldEvents: unknown, newEvents: unknown, out: ManifestChange[]): void {
  const oldMap = asRecord(oldEvents);
  const newMap = asRecord(newEvents);
  for (const name of Object.keys(oldMap).sort()) {
    const path = `events.${name}`;
    if (!Object.hasOwn(newMap, name)) {
      out.push({ level: 'major', path, message: `event '${name}' was removed` });
      continue;
    }
    comparePayloadMap(asRecord(oldMap[name]).payload, asRecord(newMap[name]).payload, `${path}.payload`, out);
    compareRemainingFields(asRecord(oldMap[name]), asRecord(newMap[name]), ['payload'], path, `event '${name}' field`, out);
  }
  for (const name of Object.keys(newMap).sort()) {
    if (Object.hasOwn(oldMap, name)) continue;
    out.push({ level: 'minor', path: `events.${name}`, message: `event '${name}' was added` });
  }
}

function compareCommands(oldCommands: unknown, newCommands: unknown, out: ManifestChange[]): void {
  const oldMap = asRecord(oldCommands);
  const newMap = asRecord(newCommands);
  for (const name of Object.keys(oldMap).sort()) {
    const path = `commands.${name}`;
    if (!Object.hasOwn(newMap, name)) {
      out.push({ level: 'major', path, message: `command '${name}' was removed` });
      continue;
    }
    const oldDist = asRecord(oldMap[name]);
    const newDist = asRecord(newMap[name]);
    const oldParams = asRecord(oldDist.params);
    const newParams = asRecord(newDist.params);
    for (const param of Object.keys(oldParams).sort()) {
      const paramPath = `${path}.params.${param}`;
      if (!Object.hasOwn(newParams, param)) {
        out.push({ level: 'major', path: paramPath, message: `command '${name}' param '${param}' was removed` });
      } else if (!payloadTypeEqual(oldParams[param], newParams[param])) {
        out.push({ level: 'major', path: paramPath, message: `command '${name}' param '${param}' changed type` });
      }
    }
    for (const param of Object.keys(newParams).sort()) {
      if (Object.hasOwn(oldParams, param)) continue;
      out.push({ level: 'major', path: `${path}.params.${param}`, message: `command '${name}' required param '${param}' was added` });
    }
    if (!payloadTypeEqual(oldDist.result, newDist.result)) {
      out.push({ level: 'major', path: `${path}.result`, message: `command '${name}' result changed` });
    }
    if (!deepEqual(oldDist.forward, newDist.forward)) {
      out.push({ level: 'major', path: `${path}.forward`, message: `command '${name}' forward changed` });
    }
    compareRemainingFields(oldDist, newDist, ['params', 'result', 'forward'], path, `command '${name}' field`, out);
  }
  for (const name of Object.keys(newMap).sort()) {
    if (Object.hasOwn(oldMap, name)) continue;
    out.push({ level: 'minor', path: `commands.${name}`, message: `command '${name}' was added` });
  }
}

function compareSlotAccept(oldAccept: unknown, newAccept: unknown, path: string, out: ManifestChange[]): void {
  const oldMap = asRecord(oldAccept);
  const newMap = asRecord(newAccept);
  for (const arg of Object.keys(oldMap).sort()) {
    const argPath = `${path}.${arg}`;
    if (!Object.hasOwn(newMap, arg)) {
      out.push({ level: 'major', path: argPath, message: `slot accept arg '${arg}' was removed` });
      continue;
    }
    const oldDecl = asRecord(oldMap[arg]);
    const newDecl = asRecord(newMap[arg]);
    if (!payloadTypeEqual(oldDecl.type, newDecl.type)) {
      out.push({ level: 'major', path: `${argPath}.type`, message: `slot accept arg '${arg}' changed type` });
    }
    if (oldDecl.required !== true && newDecl.required === true) {
      out.push({ level: 'major', path: `${argPath}.required`, message: `slot accept arg '${arg}' became required` });
    } else if (oldDecl.required === true && newDecl.required !== true) {
      out.push({ level: 'patch', path: `${argPath}.required`, message: `slot accept arg '${arg}' is no longer required` });
    }
    if (!deepEqual(oldDecl.default, newDecl.default)) {
      out.push({ level: 'patch', path: `${argPath}.default`, message: `slot accept arg '${arg}' default changed` });
    }
    if (!deepEqual(oldDecl.description, newDecl.description)) {
      out.push({ level: 'patch', path: `${argPath}.description`, message: `slot accept arg '${arg}' description changed` });
    }
    compareRemainingFields(oldDecl, newDecl, ['type', 'required', 'default', 'description'], argPath, `slot accept arg '${arg}' field`, out);
  }
  for (const arg of Object.keys(newMap).sort()) {
    if (Object.hasOwn(oldMap, arg)) continue;
    const decl = asRecord(newMap[arg]);
    if (decl.required === true) {
      out.push({ level: 'major', path: `${path}.${arg}`, message: `required slot accept arg '${arg}' was added` });
    } else {
      out.push({ level: 'minor', path: `${path}.${arg}`, message: `optional slot accept arg '${arg}' was added` });
    }
  }
}

function compareSlots(oldSlots: unknown, newSlots: unknown, out: ManifestChange[]): void {
  const oldMap = asRecord(oldSlots);
  const newMap = asRecord(newSlots);
  for (const name of Object.keys(oldMap).sort()) {
    const path = `slots.${name}`;
    if (!Object.hasOwn(newMap, name)) {
      out.push({ level: 'major', path, message: `slot '${name}' was removed` });
      continue;
    }
    const oldDecl = asRecord(oldMap[name]);
    const newDecl = asRecord(newMap[name]);
    if (oldDecl.required !== true && newDecl.required === true) {
      out.push({ level: 'major', path: `${path}.required`, message: `slot '${name}' became required` });
    } else if (oldDecl.required === true && newDecl.required !== true) {
      out.push({ level: 'patch', path: `${path}.required`, message: `slot '${name}' is no longer required` });
    }
    if (!deepEqual(oldDecl.description, newDecl.description)) {
      out.push({ level: 'patch', path: `${path}.description`, message: `slot '${name}' description changed` });
    }
    if (!deepEqual(asRecord(oldDecl.accept), asRecord(newDecl.accept))) {
      compareSlotAccept(oldDecl.accept, newDecl.accept, `${path}.accept`, out);
    }
    compareRemainingFields(oldDecl, newDecl, ['required', 'description', 'accept'], path, `slot '${name}' field`, out);
  }
  for (const name of Object.keys(newMap).sort()) {
    if (Object.hasOwn(oldMap, name)) continue;
    const decl = asRecord(newMap[name]);
    if (decl.required === true) {
      out.push({ level: 'major', path: `slots.${name}`, message: `required slot '${name}' was added` });
    } else {
      out.push({ level: 'minor', path: `slots.${name}`, message: `optional slot '${name}' was added` });
    }
  }
}

function compareProfiles(oldProfiles: unknown, newProfiles: unknown, out: ManifestChange[]): void {
  const oldSet = new Set(Array.isArray(oldProfiles) ? oldProfiles.filter((item): item is string => typeof item === 'string') : []);
  const newSet = new Set(Array.isArray(newProfiles) ? newProfiles.filter((item): item is string => typeof item === 'string') : []);
  for (const profile of [...oldSet].sort()) {
    if (!newSet.has(profile)) out.push({ level: 'major', path: 'profiles', message: `profile '${profile}' was removed` });
  }
  for (const profile of [...newSet].sort()) {
    if (!oldSet.has(profile)) out.push({ level: 'minor', path: 'profiles', message: `profile '${profile}' was added` });
  }
}

function compareI18n(oldI18n: unknown, newI18n: unknown, out: ManifestChange[]): void {
  const oldRec = isPlainObject(oldI18n) ? oldI18n : null;
  const newRec = isPlainObject(newI18n) ? newI18n : null;
  if (oldRec === null && newRec === null) return;
  if (oldRec === null && newRec !== null) {
    out.push({ level: 'minor', path: 'i18n', message: 'i18n marker was added' });
    return;
  }
  if (oldRec !== null && newRec === null) {
    out.push({ level: 'major', path: 'i18n', message: 'i18n marker was removed' });
    return;
  }
  const oldNs = oldRec?.namespace;
  const newNs = newRec?.namespace;
  if (!deepEqual(oldNs, newNs)) {
    if (typeof oldNs === 'string' && typeof newNs === 'string') {
      out.push({ level: 'major', path: 'i18n.namespace', message: `i18n namespace changed from '${oldNs}' to '${newNs}'` });
    } else if (typeof oldNs === 'string') {
      out.push({ level: 'major', path: 'i18n.namespace', message: 'i18n namespace was removed' });
    } else {
      out.push({ level: 'minor', path: 'i18n.namespace', message: 'i18n namespace was added' });
    }
  }
  const oldKeys = new Set(Array.isArray(oldRec?.keys) ? (oldRec?.keys as unknown[]).filter((k): k is string => typeof k === 'string') : []);
  const newKeys = new Set(Array.isArray(newRec?.keys) ? (newRec?.keys as unknown[]).filter((k): k is string => typeof k === 'string') : []);
  for (const key of [...oldKeys].sort()) {
    if (!newKeys.has(key)) out.push({ level: 'major', path: 'i18n.keys', message: `i18n key '${key}' was removed` });
  }
  for (const key of [...newKeys].sort()) {
    if (!oldKeys.has(key)) out.push({ level: 'minor', path: 'i18n.keys', message: `i18n key '${key}' was added` });
  }
}

function compareDataSources(oldDs: unknown, newDs: unknown, out: ManifestChange[]): void {
  const oldMap = asRecord(oldDs);
  const newMap = asRecord(newDs);
  for (const key of Object.keys(oldMap).sort()) {
    const path = `dataSources.${key}`;
    if (!Object.hasOwn(newMap, key)) {
      out.push({ level: 'major', path, message: `dataSource '${key}' was removed` });
      continue;
    }
    const oldDecl = asRecord(oldMap[key]);
    const newDecl = asRecord(newMap[key]);
    if (!deepEqual(oldDecl.source, newDecl.source) || !deepEqual(oldDecl.kind, newDecl.kind)) {
      out.push({ level: 'major', path, message: `dataSource '${key}' source or kind changed` });
    }
    if (oldDecl.required !== true && newDecl.required === true) {
      out.push({ level: 'major', path: `${path}.required`, message: `dataSource '${key}' became required` });
    } else if (oldDecl.required === true && newDecl.required !== true) {
      out.push({ level: 'patch', path: `${path}.required`, message: `dataSource '${key}' is no longer required` });
    }
    if (!deepEqual(oldDecl.description, newDecl.description)) {
      out.push({ level: 'patch', path: `${path}.description`, message: `dataSource '${key}' description changed` });
    }
    compareRemainingFields(oldDecl, newDecl, ['source', 'kind', 'required', 'description'], path, `dataSource '${key}' field`, out);
  }
  for (const key of Object.keys(newMap).sort()) {
    if (Object.hasOwn(oldMap, key)) continue;
    out.push({ level: 'minor', path: `dataSources.${key}`, message: `dataSource '${key}' was added` });
  }
}

function sampleVersions(ranges: readonly (VersionRange | null)[]): SemverVersion[] {
  const samples = new Map<string, SemverVersion>();
  const add = (major: number, minor: number, patch: number): void => {
    if (major < 0 || minor < 0 || patch < 0) return;
    const raw = `${major}.${minor}.${patch}`;
    const parsed = parseVersion(raw);
    if (parsed !== null) samples.set(raw, parsed);
  };
  add(0, 0, 0);
  add(0, 0, 1);
  add(0, 1, 0);
  add(1, 0, 0);
  add(999, 0, 0);
  for (const range of ranges) {
    if (range === null) continue;
    for (const set of range.sets) {
      for (const comparator of set) {
        const { major, minor, patch } = comparator.version;
        add(major, minor, patch);
        add(major, minor, patch + 1);
        add(major, minor, patch === 0 ? 0 : patch - 1);
        add(major, minor + 1, 0);
        add(major + 1, 0, 0);
        if (major >= 1) add(major - 1, minor, patch);
      }
    }
  }
  return [...samples.values()];
}

function includes(range: VersionRange, version: SemverVersion): boolean {
  return range.sets.some((set) => set.every((comparator) => {
    const cmp = compareVersions(version, comparator.version);
    switch (comparator.op) {
      case '>=':
        return cmp >= 0;
      case '>':
        return cmp > 0;
      case '<=':
        return cmp <= 0;
      case '<':
        return cmp < 0;
      case '=':
        return cmp === 0;
      default:
        return false;
    }
  }));
}

function classifyRangeChange(oldRangeText: string, newRangeText: string): ManifestChangeLevel {
  if (oldRangeText === newRangeText) return 'none';
  const oldRange = parseRange(oldRangeText);
  const newRange = parseRange(newRangeText);
  if (oldRange === null || newRange === null) return 'major';
  const samples = sampleVersions([oldRange, newRange]);
  let oldOnly = false;
  let newOnly = false;
  for (const version of samples) {
    const oldOk = includes(oldRange, version);
    const newOk = includes(newRange, version);
    if (oldOk && !newOk) oldOnly = true;
    if (!oldOk && newOk) newOnly = true;
  }
  if (oldOnly) return 'major';
  if (newOnly) return 'minor';
  return 'major';
}

function compareDependencies(oldDeps: unknown, newDeps: unknown, out: ManifestChange[]): void {
  const oldMap = asRecord(oldDeps);
  const newMap = asRecord(newDeps);
  for (const type of Object.keys(oldMap).sort()) {
    const path = `dependencies.${type}`;
    if (!Object.hasOwn(newMap, type)) {
      out.push({ level: 'major', path, message: `dependency '${type}' was removed` });
      continue;
    }
    const oldRange = oldMap[type];
    const newRange = newMap[type];
    if (typeof oldRange === 'string' && typeof newRange === 'string') {
      const level = classifyRangeChange(oldRange, newRange);
      if (level === 'minor') {
        out.push({ level: 'minor', path, message: `dependency '${type}' range widened to '${newRange}'` });
      } else if (level === 'major') {
        out.push({ level: 'major', path, message: `dependency '${type}' range narrowed or changed from '${oldRange}' to '${newRange}'` });
      }
    } else if (!deepEqual(oldRange, newRange)) {
      out.push({ level: 'major', path, message: `dependency '${type}' range changed` });
    }
  }
  for (const type of Object.keys(newMap).sort()) {
    if (Object.hasOwn(oldMap, type)) continue;
    out.push({ level: 'minor', path: `dependencies.${type}`, message: `dependency '${type}' was added` });
  }
}

const LEVEL_ORDER: Readonly<Record<ManifestChangeLevel, number>> = {
  none: 0,
  patch: 1,
  minor: 2,
  major: 3,
};

/** Classifies all contract changes between a base manifest and a new manifest. */
export function classifyManifestChanges(base: Record<string, unknown>, next: Record<string, unknown>): ManifestChange[] {
  const changes: ManifestChange[] = [];
  if (!deepEqual(base.type, next.type)) {
    changes.push({ level: 'major', path: 'type', message: `type changed from '${String(base.type)}' to '${String(next.type)}'` });
  }
  if (!deepEqual(base.tier, next.tier)) {
    changes.push({ level: 'major', path: 'tier', message: `tier changed from '${String(base.tier)}' to '${String(next.tier)}'` });
  }
  compareProfiles(base.profiles, next.profiles, changes);
  comparePropMaps(base.props, next.props, changes);
  compareEvents(base.events, next.events, changes);
  compareCommands(base.commands, next.commands, changes);
  compareSlots(base.slots, next.slots, changes);
  compareI18n(base.i18n, next.i18n, changes);
  compareDataSources(base.dataSources, next.dataSources, changes);
  compareDependencies(base.dependencies, next.dependencies, changes);

  const patchFields: Array<[string, unknown, unknown]> = [
    ['a11y', base.a11y, next.a11y],
    ['description', base.description, next.description],
    ['deprecated', base.deprecated, next.deprecated],
    ['source', base.source, next.source],
    ['implementation', base.implementation, next.implementation],
    ['inherits', base.inherits, next.inherits],
  ];
  for (const [path, oldValue, newValue] of patchFields) {
    if (!deepEqual(oldValue, newValue)) {
      changes.push({ level: 'patch', path, message: `${path} changed` });
    }
  }
  return changes;
}

export interface SemverGuardOptions {
  baseManifest: Record<string, unknown>;
  newManifest: Record<string, unknown>;
}

/** Runs the semver guard: breaking → major, additive → minor, other → patch; downgrades fail. */
export function runSemverGuard(options: SemverGuardOptions): SemverGuardResult {
  const diagnostics: CliDiagnostic[] = [];
  const baseVersionText = options.baseManifest.version;
  const newVersionText = options.newManifest.version;
  const baseVersion = parseVersion(baseVersionText);
  const newVersion = parseVersion(newVersionText);
  const changes = classifyManifestChanges(options.baseManifest, options.newManifest);
  let level: ManifestChangeLevel = 'none';
  for (const change of changes) {
    if (LEVEL_ORDER[change.level] > LEVEL_ORDER[level]) level = change.level;
  }
  if (baseVersion === null || newVersion === null) {
    diagnostics.push(
      makeCliDiagnostic('UI_MANIFEST_INVALID', 'Manifest version must be a semver MAJOR.MINOR.PATCH string.', {
        path: 'version',
      }),
    );
    return { changes, level, diagnostics };
  }
  const cmp = compareVersions(newVersion, baseVersion);
  if (cmp < 0) {
    diagnostics.push(
      makeCliDiagnostic(
        'UI_VERSION_INCOMPATIBLE',
        `Version downgrade from '${baseVersion.raw}' to '${newVersion.raw}' is not allowed.`,
        { path: 'version', old: baseVersion.raw, new: newVersion.raw },
      ),
    );
    return { changes, level, diagnostics };
  }
  if (level === 'none') return { changes, level, diagnostics };
  const majorBumped = newVersion.major > baseVersion.major;
  const minorBumped =
    majorBumped || (newVersion.major === baseVersion.major && newVersion.minor > baseVersion.minor);
  const patchBumped = cmp > 0;
  const sufficient =
    level === 'major' ? majorBumped : level === 'minor' ? minorBumped : patchBumped;
  if (!sufficient) {
    const required = level === 'major' ? 'major' : level === 'minor' ? 'minor' : 'patch';
    const detail = changes
      .filter((change) => change.level === level)
      .slice(0, 5)
      .map((change) => change.path)
      .join(', ');
    diagnostics.push(
      makeCliDiagnostic(
        'UI_VERSION_BUMP_REQUIRED',
        `Contract change requires a ${required} version bump (${detail}); version is '${newVersion.raw}' from '${baseVersion.raw}'.`,
        { path: 'version', old: baseVersion.raw, new: newVersion.raw },
      ),
    );
  }
  return { changes, level, diagnostics };
}

export interface ManifestGenerateOptions {
  source: string;
  config: string;
  out?: string;
  document?: string;
  stdout?: boolean;
  workspace?: string;
}

export interface ManifestGenerateResult {
  text: string;
  manifest: Record<string, unknown>;
  diagnostics: CliDiagnostic[];
  exitCode: number;
  outPath?: string;
}

function readJsonFile(file: string, path: string): { value?: unknown; diagnostic?: CliDiagnostic } {
  let text: string;
  try {
    text = readFileSync(resolve(file), 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { diagnostic: makeCliDiagnostic('UI_CLI_IO', `Cannot read file: ${message}`, { file: resolve(file), path }) };
  }
  try {
    return { value: decodeJsonc(text) };
  } catch (error) {
    if (isCodecError(error)) {
      return {
        diagnostic: makeCliDiagnostic(error.code, error.message, {
          file: resolve(file),
          path,
          ...(error.line !== undefined ? { line: error.line } : {}),
          ...(error.column !== undefined ? { column: error.column } : {}),
        }),
      };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { diagnostic: makeCliDiagnostic('CODEC_JSON_INVALID', message, { file: resolve(file), path }) };
  }
}

export function runManifestGenerate(options: ManifestGenerateOptions): ManifestGenerateResult {
  if (typeof options.source !== 'string' || options.source.length === 0) {
    throw usageError('UI_CLI_USAGE', 'manifest generate requires --source <file.contract.ts>.');
  }
  if (typeof options.config !== 'string' || options.config.length === 0) {
    throw usageError('UI_CLI_USAGE', 'manifest generate requires --config <metadata.json>.');
  }
  if ((options.out === undefined || options.out.length === 0) && options.stdout !== true) {
    throw usageError('UI_CLI_USAGE', 'manifest generate requires --out <manifest.json> or --stdout.');
  }
  loadWorkspace(options.workspace !== undefined ? { workspace: options.workspace } : {});

  const diagnostics: CliDiagnostic[] = [];
  let sourceText: string;
  try {
    sourceText = readFileSync(resolve(options.source), 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    diagnostics.push(makeCliDiagnostic('UI_CLI_IO', `Cannot read contract source: ${message}`, { file: resolve(options.source) }));
    return { text: '', manifest: {}, diagnostics, exitCode: 1 };
  }
  const configRead = readJsonFile(options.config, 'config');
  if (configRead.diagnostic !== undefined) {
    diagnostics.push(configRead.diagnostic);
    return { text: '', manifest: {}, diagnostics, exitCode: 1 };
  }
  let documentValue: unknown;
  if (options.document !== undefined) {
    const documentRead = readJsonFile(options.document, 'document');
    if (documentRead.diagnostic !== undefined) {
      diagnostics.push(documentRead.diagnostic);
      return { text: '', manifest: {}, diagnostics, exitCode: 1 };
    }
    documentValue = documentRead.value;
  }
  const generated = generateManifest({
    contractText: sourceText,
    config: configRead.value,
    ...(documentValue !== undefined ? { document: documentValue } : {}),
  });
  diagnostics.push(...generated.diagnostics);
  if (hasErrors(diagnostics) || generated.text === undefined || generated.manifest === undefined) {
    return { text: '', manifest: {}, diagnostics, exitCode: 1 };
  }
  let outPath: string | undefined;
  if (options.out !== undefined && options.out.length > 0) {
    outPath = resolve(options.out);
    try {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, generated.text, 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.push(makeCliDiagnostic('UI_CLI_IO', `Cannot write manifest: ${message}`, { file: outPath }));
      return { text: generated.text, manifest: generated.manifest, diagnostics, exitCode: 1 };
    }
  }
  return {
    text: generated.text,
    manifest: generated.manifest,
    diagnostics,
    exitCode: 0,
    ...(outPath !== undefined ? { outPath } : {}),
  };
}

export interface ManifestCheckOptions {
  manifest: string;
  source?: string;
  config?: string;
  document?: string;
  base?: string;
  workspace?: string;
}

export interface ManifestCheckResult {
  diagnostics: CliDiagnostic[];
  exitCode: number;
  drift: boolean;
  generatedText?: string;
}

function loadBaseManifest(base: string, manifestFile: string): { value?: Record<string, unknown>; diagnostic?: CliDiagnostic } {
  const direct = resolve(base);
  if (existsSync(direct) && statSync(direct).isFile()) {
    const read = readJsonFile(direct, 'base');
    if (read.diagnostic !== undefined) return { diagnostic: read.diagnostic };
    if (!isPlainObject(read.value)) {
      return {
        diagnostic: makeCliDiagnostic('UI_MANIFEST_INVALID', 'Base manifest must be a JSON object.', {
          file: direct,
          path: 'base',
        }),
      };
    }
    return { value: read.value };
  }
  try {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: process.cwd(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    const rel = relative(root, resolve(manifestFile)).split(sep).join('/');
    const output = execFileSync('git', ['show', `${base}:${rel}`], {
      cwd: process.cwd(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const parsed = decodeJsonc(output);
    if (!isPlainObject(parsed)) {
      return {
        diagnostic: makeCliDiagnostic('UI_MANIFEST_INVALID', 'Base manifest must be a JSON object.', {
          path: 'base',
        }),
      };
    }
    return { value: parsed };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      diagnostic: makeCliDiagnostic('UI_CLI_IO', `Cannot read base manifest '${base}': ${message}`, {
        path: 'base',
      }),
    };
  }
}

export function runManifestCheck(options: ManifestCheckOptions): ManifestCheckResult {
  if (typeof options.manifest !== 'string' || options.manifest.length === 0) {
    throw usageError('UI_CLI_USAGE', 'manifest check requires --manifest <manifest.json>.');
  }
  if (options.source !== undefined && (options.config === undefined || options.config.length === 0)) {
    throw usageError('UI_CLI_USAGE', 'manifest check with --source also requires --config <metadata.json>.');
  }
  loadWorkspace(options.workspace !== undefined ? { workspace: options.workspace } : {});

  const diagnostics: CliDiagnostic[] = [];
  const manifestPath = resolve(options.manifest);
  let committedText: string;
  try {
    committedText = readFileSync(manifestPath, 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    diagnostics.push(makeCliDiagnostic('UI_CLI_IO', `Cannot read manifest: ${message}`, { file: manifestPath }));
    return { diagnostics, exitCode: 1, drift: false };
  }
  let committed: unknown;
  try {
    committed = decodeJsonc(committedText);
  } catch (error) {
    if (isCodecError(error)) {
      diagnostics.push(
        makeCliDiagnostic(error.code, error.message, {
          file: manifestPath,
          path: 'manifest',
          ...(error.line !== undefined ? { line: error.line } : {}),
          ...(error.column !== undefined ? { column: error.column } : {}),
        }),
      );
    } else {
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.push(makeCliDiagnostic('CODEC_JSON_INVALID', message, { file: manifestPath, path: 'manifest' }));
    }
    return { diagnostics, exitCode: 1, drift: false };
  }
  if (!isPlainObject(committed)) {
    diagnostics.push(
      makeCliDiagnostic('UI_MANIFEST_INVALID', 'Committed manifest must be a JSON object.', {
        file: manifestPath,
        path: 'manifest',
      }),
    );
    return { diagnostics, exitCode: 1, drift: false };
  }

  let documentValue: unknown;
  if (options.document !== undefined) {
    const documentRead = readJsonFile(options.document, 'document');
    if (documentRead.diagnostic !== undefined) {
      diagnostics.push(documentRead.diagnostic);
      return { diagnostics, exitCode: 1, drift: false };
    }
    documentValue = documentRead.value;
  }

  let newManifest: Record<string, unknown> = committed;
  let generatedText: string | undefined;

  if (options.source !== undefined) {
    let sourceText: string;
    try {
      sourceText = readFileSync(resolve(options.source), 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.push(
        makeCliDiagnostic('UI_CLI_IO', `Cannot read contract source: ${message}`, { file: resolve(options.source) }),
      );
      return { diagnostics, exitCode: 1, drift: false };
    }
    const configRead = readJsonFile(options.config as string, 'config');
    if (configRead.diagnostic !== undefined) {
      diagnostics.push(configRead.diagnostic);
      return { diagnostics, exitCode: 1, drift: false };
    }
    const generated = generateManifest({
      contractText: sourceText,
      config: configRead.value,
      ...(documentValue !== undefined ? { document: documentValue } : {}),
    });
    diagnostics.push(...generated.diagnostics);
    if (!hasErrors(diagnostics) && generated.text !== undefined && generated.manifest !== undefined) {
      generatedText = generated.text;
      newManifest = generated.manifest;
      if (generated.text !== committedText) {
        diagnostics.push(
          makeCliDiagnostic(
            'UI_MANIFEST_DRIFT',
            'Generated manifest differs from the committed manifest; regenerate it with `ui-json manifest generate`.',
            { file: manifestPath },
          ),
        );
      }
    }
  } else {
    const schemaDiagnostics = loadSchemaValidators().validate('manifest', committed);
    for (const diagnostic of schemaDiagnostics) {
      diagnostics.push({ ...diagnostic, file: manifestPath });
    }
    for (const diagnostic of validateComponentManifest(
      committed,
      documentValue !== undefined ? { document: documentValue } : {},
    )) {
      diagnostics.push(
        makeCliDiagnostic(diagnostic.code, diagnostic.message, {
          file: manifestPath,
          ...(diagnostic.path !== undefined ? { path: diagnostic.path } : {}),
        }),
      );
    }
  }

  let drift = diagnostics.some((diagnostic) => diagnostic.code === 'UI_MANIFEST_DRIFT');
  if (options.base !== undefined) {
    const baseRead = loadBaseManifest(options.base, manifestPath);
    if (baseRead.diagnostic !== undefined) {
      diagnostics.push(baseRead.diagnostic);
    } else if (baseRead.value !== undefined) {
      const guard = runSemverGuard({ baseManifest: baseRead.value, newManifest });
      diagnostics.push(...guard.diagnostics);
      drift = drift || guard.diagnostics.some((diagnostic) => diagnostic.code === 'UI_MANIFEST_DRIFT');
    }
  }

  return {
    diagnostics,
    exitCode: hasErrors(diagnostics) ? 1 : 0,
    drift,
    ...(generatedText !== undefined ? { generatedText } : {}),
  };
}

export { CliError };
