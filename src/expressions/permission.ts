import type { ExpressionScope, PathRoot, PermissionSnapshot } from './types.ts';
import type { PathAccessor } from './path.ts';
import { hasOwn } from './scope.ts';

export type DenyReason = 'unauthorized-field' | 'unauthorized-service';

export interface PathAuthorizationResult {
  allowed: boolean;
  reason?: DenyReason;
}

export type GatedNamespace = 'values' | 'data' | 'services';

const GATED_ALLOWLIST_KEY: Readonly<Record<GatedNamespace, keyof PermissionSnapshot>> = {
  values: 'allowedValueFields',
  data: 'allowedDataKeys',
  services: 'allowedServices',
};

const GATED_NAMESPACES: ReadonlySet<string> = new Set(['values', 'data', 'services']);

const ALLOWLIST_KEYS: readonly (keyof PermissionSnapshot)[] = [
  'allowedValueFields',
  'allowedDataKeys',
  'allowedServices',
];

function isGatedNamespace(root: string): root is GatedNamespace {
  return GATED_NAMESPACES.has(root);
}

export function denyReasonForRoot(root: string): DenyReason {
  return root === 'services' ? 'unauthorized-service' : 'unauthorized-field';
}

function readAllowlist(
  snapshot: PermissionSnapshot,
  key: keyof PermissionSnapshot,
): unknown {
  return hasOwn(snapshot, key) ? snapshot[key] : undefined;
}

function allowlistMember(allowlist: unknown, segment: string): boolean {
  if (Array.isArray(allowlist)) {
    for (const entry of allowlist) {
      if (entry === segment) return true;
    }
    return false;
  }
  if (typeof allowlist === 'object' && allowlist !== null) {
    const maybeSet = allowlist as { has?: unknown };
    if (typeof maybeSet.has === 'function') {
      return Boolean((maybeSet.has as (value: string) => boolean).call(allowlist, segment));
    }
  }
  return false;
}

function isActiveSnapshot(
  snapshot: PermissionSnapshot | null | undefined,
): snapshot is PermissionSnapshot {
  if (snapshot === null || snapshot === undefined) return false;
  if (typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
  return readAllowlist(snapshot, 'superuser') !== true;
}

function snapshotHasAllowlist(snapshot: PermissionSnapshot, key: keyof PermissionSnapshot): boolean {
  return readAllowlist(snapshot, key) !== undefined;
}

function anyAllowlistDefined(snapshot: PermissionSnapshot): boolean {
  for (const key of ALLOWLIST_KEYS) {
    if (snapshotHasAllowlist(snapshot, key)) return true;
  }
  return false;
}

export function authorizePathAccess(
  root: PathRoot,
  firstAccessor: PathAccessor | undefined,
  snapshot: PermissionSnapshot | null | undefined,
): PathAuthorizationResult {
  if (!isGatedNamespace(root)) return { allowed: true };
  if (!isActiveSnapshot(snapshot)) return { allowed: true };

  const reason = denyReasonForRoot(root);
  if (firstAccessor === undefined || firstAccessor.kind !== 'property') {
    return { allowed: false, reason };
  }
  const allowlistKey = GATED_ALLOWLIST_KEY[root];
  const allowlist = readAllowlist(snapshot, allowlistKey);
  if (allowlist === undefined) {
    if (anyAllowlistDefined(snapshot)) return { allowed: false, reason };
    return { allowed: true };
  }
  return allowlistMember(allowlist, firstAccessor.name)
    ? { allowed: true }
    : { allowed: false, reason };
}

function defineOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function filterRecord(
  record: Record<string, unknown> | undefined,
  allowlist: unknown,
): Record<string, unknown> {
  if (allowlist === undefined) return {};
  const out: Record<string, unknown> = {};
  const source = record ?? {};
  for (const key of Object.keys(source)) {
    if (allowlistMember(allowlist, key)) defineOwn(out, key, source[key]);
  }
  return out;
}

export function buildPermissionFilteredScope(scope: ExpressionScope): ExpressionScope {
  const snapshot = scope.permissions;
  const copy: ExpressionScope = { ...scope };
  if (!isActiveSnapshot(snapshot)) return copy;

  return {
    ...copy,
    values: filterRecord(scope.values, readAllowlist(snapshot, 'allowedValueFields')),
    data: filterRecord(scope.data, readAllowlist(snapshot, 'allowedDataKeys')),
    services: filterRecord(scope.services, readAllowlist(snapshot, 'allowedServices')),
  };
}
