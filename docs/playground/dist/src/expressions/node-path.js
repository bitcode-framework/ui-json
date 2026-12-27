export function nodePathFor(location, kind) {
    return location === '' ? kind : `${location}.${kind}`;
}
export function fieldPathFor(location, kind, field) {
    return `${nodePathFor(location, kind)}.${String(field)}`;
}
export function argLocation(location, kind, index) {
    return `${nodePathFor(location, kind)}.args[${index}]`;
}
export function branchLocation(location, kind, branch) {
    return `${nodePathFor(location, kind)}.${branch}`;
}
export function nodeErrorPath(location, kind) {
    if (location === '')
        return undefined;
    return kind === undefined ? location : nodePathFor(location, kind);
}
