const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const PARTIAL_RE = /^(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?(?:\.(0|[1-9]\d*))?$/;
const COMPARATOR_RE = /^(>=|<=|>|<|=|\^|~)?(.+)$/;
export function parseVersion(value) {
    if (typeof value !== 'string')
        return null;
    const match = VERSION_RE.exec(value);
    if (match === null)
        return null;
    return {
        major: Number(match[1]),
        minor: Number(match[2]),
        patch: Number(match[3]),
        raw: value,
    };
}
export function formatVersion(version) {
    return `${version.major}.${version.minor}.${version.patch}`;
}
export function compareVersions(a, b) {
    if (a.major !== b.major)
        return a.major - b.major;
    if (a.minor !== b.minor)
        return a.minor - b.minor;
    return a.patch - b.patch;
}
function parsePartial(text) {
    const match = PARTIAL_RE.exec(text);
    if (match === null)
        return null;
    const parts = text.split('.').length;
    const out = { major: Number(match[1]), parts };
    if (match[2] !== undefined)
        out.minor = Number(match[2]);
    if (match[3] !== undefined)
        out.patch = Number(match[3]);
    return out;
}
function versionOf(major, minor, patch) {
    const raw = `${major}.${minor}.${patch}`;
    return { major, minor, patch, raw };
}
function lowerBound(partial) {
    return versionOf(partial.major, partial.minor ?? 0, partial.patch ?? 0);
}
function expandComparator(operator, partial) {
    const major = partial.major;
    const minor = partial.minor;
    const patch = partial.patch;
    switch (operator) {
        case '':
        case '=': {
            if (partial.parts === 3) {
                const exact = versionOf(major, minor ?? 0, patch ?? 0);
                return [
                    { op: '>=', version: exact },
                    { op: '<=', version: exact },
                ];
            }
            if (partial.parts === 2) {
                return [
                    { op: '>=', version: versionOf(major, minor ?? 0, 0) },
                    { op: '<', version: versionOf(major, (minor ?? 0) + 1, 0) },
                ];
            }
            return [
                { op: '>=', version: versionOf(major, 0, 0) },
                { op: '<', version: versionOf(major + 1, 0, 0) },
            ];
        }
        case '^': {
            const lower = lowerBound(partial);
            let upper;
            if (major > 0)
                upper = versionOf(major + 1, 0, 0);
            else if (partial.parts === 1)
                upper = versionOf(1, 0, 0);
            else if ((minor ?? 0) > 0)
                upper = versionOf(0, (minor ?? 0) + 1, 0);
            else if (partial.parts === 2)
                upper = versionOf(0, 1, 0);
            else
                upper = versionOf(0, 0, (patch ?? 0) + 1);
            return [
                { op: '>=', version: lower },
                { op: '<', version: upper },
            ];
        }
        case '~': {
            const lower = lowerBound(partial);
            const upper = partial.parts === 1
                ? versionOf(major + 1, 0, 0)
                : versionOf(major, (minor ?? 0) + 1, 0);
            return [
                { op: '>=', version: lower },
                { op: '<', version: upper },
            ];
        }
        case '>=':
            return [{ op: '>=', version: lowerBound(partial) }];
        case '>': {
            if (partial.parts === 1)
                return [{ op: '>=', version: versionOf(major + 1, 0, 0) }];
            if (partial.parts === 2)
                return [{ op: '>=', version: versionOf(major, (minor ?? 0) + 1, 0) }];
            return [{ op: '>', version: lowerBound(partial) }];
        }
        case '<=': {
            if (partial.parts === 1)
                return [{ op: '<', version: versionOf(major + 1, 0, 0) }];
            if (partial.parts === 2)
                return [{ op: '<', version: versionOf(major, (minor ?? 0) + 1, 0) }];
            return [{ op: '<=', version: lowerBound(partial) }];
        }
        case '<':
            return [{ op: '<', version: lowerBound(partial) }];
        default:
            return null;
    }
}
export function parseRange(value) {
    if (typeof value !== 'string')
        return null;
    const raw = value.trim();
    if (raw.length === 0)
        return null;
    const setsText = raw.split(' || ');
    const sets = [];
    for (const setText of setsText) {
        // Comparators are separated by one or more ASCII spaces (spec/components-v1.md §4.3);
        // tabs stay invalid because a token containing a tab fails partial-version parsing.
        const tokens = setText.split(/ +/);
        if (tokens.some((token) => token.length === 0))
            return null;
        const comparators = [];
        let any = false;
        let wildcardOnly = false;
        for (const token of tokens) {
            if (token === '*') {
                if (tokens.length > 1)
                    return null;
                wildcardOnly = true;
                any = true;
                continue;
            }
            if (wildcardOnly)
                return null;
            const match = COMPARATOR_RE.exec(token);
            if (match === null)
                return null;
            const partial = parsePartial(match[2]);
            if (partial === null)
                return null;
            const expanded = expandComparator(match[1] ?? '', partial);
            if (expanded === null)
                return null;
            comparators.push(...expanded);
            any = true;
        }
        if (!any)
            return null;
        sets.push(comparators);
    }
    if (sets.length === 0)
        return null;
    return { raw, sets };
}
function satisfiesComparator(version, comparator) {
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
}
export function satisfies(version, range) {
    return range.sets.some((set) => set.every((comparator) => satisfiesComparator(version, comparator)));
}
export function satisfiesRangeString(version, range) {
    const parsed = parseRange(range);
    return parsed !== null && satisfies(version, parsed);
}
export function isExactVersion(value) {
    return parseVersion(value) !== null;
}
export function selectHighest(versions, range) {
    let best = null;
    for (const version of versions) {
        if (!satisfies(version, range))
            continue;
        if (best === null || compareVersions(version, best) > 0)
            best = version;
    }
    return best;
}
