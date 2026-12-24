import type { ExpressionScope, NestedBindings, PermissionSnapshot, ScopeRoot, SigilRoot } from './types.ts';

export const SCOPE_ROOTS: ReadonlySet<ScopeRoot> = new Set<ScopeRoot>([
  'values',
  'meta',
  'data',
  'services',
  'permissions',
  'args',
]);

export const SIGIL_ROOTS: ReadonlySet<SigilRoot> = new Set<SigilRoot>([
  '$self',
  '$parent',
  '$root',
]);

export function hasOwn(target: object, key: string): boolean {
  return Object.hasOwn(target, key);
}

export function isScopeRoot(value: string): value is ScopeRoot {
  return SCOPE_ROOTS.has(value as ScopeRoot);
}

export function isSigilRoot(value: string): value is SigilRoot {
  return SIGIL_ROOTS.has(value as SigilRoot);
}

export interface NormalizedScope {
  values: Record<string, unknown>;
  meta: Record<string, unknown>;
  data: Record<string, unknown>;
  services: Record<string, unknown>;
  permissions: PermissionSnapshot | null | undefined;
  permissionsView: Record<string, unknown>;
  args: Record<string, unknown>;
}

export function normalizeScope(scope?: ExpressionScope | null): NormalizedScope {
  const source = scope ?? {};
  const permissions = source.permissions;
  const permissionsView: Record<string, unknown> =
    typeof permissions === 'object' && permissions !== null && !Array.isArray(permissions)
      ? (permissions as Record<string, unknown>)
      : {};
  return {
    values: source.values ?? {},
    meta: source.meta ?? {},
    data: source.data ?? {},
    services: source.services ?? {},
    permissions: permissions as PermissionSnapshot | null | undefined,
    permissionsView,
    args: source.args ?? {},
  };
}

export function scopeRootValue(root: ScopeRoot, scope: NormalizedScope): Record<string, unknown> {
  switch (root) {
    case 'values':
      return scope.values;
    case 'meta':
      return scope.meta;
    case 'data':
      return scope.data;
    case 'services':
      return scope.services;
    case 'permissions':
      return scope.permissionsView;
    case 'args':
      return scope.args;
  }
}

export interface SigilLookupResult {
  found: boolean;
  value?: unknown;
}

export function lookupSigil(
  sigil: SigilRoot | '$index',
  scope: ExpressionScope | null | undefined,
  nested: NestedBindings | undefined,
): SigilLookupResult {
  if (nested && typeof nested === 'object' && hasOwn(nested, sigil)) {
    const value = (nested as Record<string, unknown>)[sigil];
    if (value !== undefined) return { found: true, value };
  }
  if (scope && typeof scope === 'object' && hasOwn(scope, sigil)) {
    const value = (scope as Record<string, unknown>)[sigil];
    if (value !== undefined) return { found: true, value };
  }
  return { found: false };
}
