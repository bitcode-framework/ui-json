/**
 * Composite instance path helpers (spec/data-v1.md §7.3).
 *
 * A composite instance keeps its own values scope under a deterministic
 * values-relative path: `<nodeId>` when not repeated, `<nodeId>#<itemKey>` for
 * every enclosing `$for` (canonical loop key; source index when the `$for` key
 * is the default index). Without an author-supplied `id`, the stable structural
 * id is the compiled node key sanitized to path-safe characters.
 */

const INSTANCE_ID_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const PATH_PIECE_SAFE_RE = /[A-Za-z0-9_-]/;

function encodePiece(raw: string, requireIdentifierStart: boolean): string {
  let out = '';
  for (const char of raw) out += PATH_PIECE_SAFE_RE.test(char) ? char : '-';
  if (out === '') return '_';
  if (requireIdentifierStart && !/^[A-Za-z_]/.test(out)) return `_${out}`;
  return out;
}

/** Stable per-node instance segment: `id` when valid, else sanitized compiled node key. */
export function compositeInstanceSegment(node: { id?: unknown; key?: unknown; type?: unknown }): string {
  if (typeof node.id === 'string' && node.id !== '' && INSTANCE_ID_RE.test(node.id)) return node.id;
  const raw =
    typeof node.key === 'string' && node.key !== ''
      ? node.key
      : typeof node.type === 'string' && node.type !== ''
        ? node.type
        : 'composite';
  return encodePiece(raw, true);
}

/** Full local instance path for a composite node given the enclosing `$for` canonical item keys. */
export function compositeInstancePath(
  node: { id?: unknown; key?: unknown; type?: unknown },
  itemKeys: readonly string[],
): string {
  let out = compositeInstanceSegment(node);
  for (const itemKey of itemKeys) out += `#${encodePiece(itemKey, false)}`;
  return out;
}

/** Joins a composite instance prefix with a local values-relative field/path. */
export function joinValuesPath(prefix: string, field: string): string {
  if (prefix === '') return field;
  if (field === '') return prefix;
  return `${prefix}.${field}`;
}

export function stripValuesRoot(path: string): string {
  return path.startsWith('values.') ? path.slice('values.'.length) : path;
}

/** Reads a nested values path (dot segments, no arrays) from a values object. */
export function readValuesAtPath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split('.')) {
    if (segment === '') continue;
    if (current === null || typeof current !== 'object' || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}
