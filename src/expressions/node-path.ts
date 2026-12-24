import type { ExpressionKind } from './types.ts';

export function nodePathFor(location: string, kind: ExpressionKind): string {
  return location === '' ? kind : `${location}.${kind}`;
}

export function fieldPathFor(location: string, kind: ExpressionKind, field: string | number): string {
  return `${nodePathFor(location, kind)}.${String(field)}`;
}

export function argLocation(location: string, kind: ExpressionKind, index: number): string {
  return `${nodePathFor(location, kind)}.args[${index}]`;
}

export function branchLocation(
  location: string,
  kind: 'if',
  branch: 'test' | 'then' | 'else',
): string {
  return `${nodePathFor(location, kind)}.${branch}`;
}

export function nodeErrorPath(location: string, kind: ExpressionKind | undefined): string | undefined {
  if (location === '') return undefined;
  return kind === undefined ? location : nodePathFor(location, kind);
}
