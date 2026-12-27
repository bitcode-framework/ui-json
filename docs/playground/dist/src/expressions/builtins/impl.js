import { deepEqual } from '../ast.js';
import { exprError } from '../errors.js';
import { runI18nT } from './i18n.js';
import { runObjectGet } from './object-get.js';
function argError(fn, message) {
    throw exprError('EXPR_CALL_ARG_TYPE', `${fn}: ${message}`);
}
function expectArgs(fn, args, min, max = min) {
    if (args.length < min || args.length > max) {
        const expected = min === max ? `${min}` : `${min}..${max}`;
        argError(fn, `expected ${expected} argument(s), got ${args.length}`);
    }
}
function asString(fn, value, label = 'argument') {
    if (typeof value !== 'string')
        argError(fn, `${label} must be a string`);
    return value;
}
function asNumber(fn, value, label = 'argument') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        argError(fn, `${label} must be a finite number`);
    }
    return value;
}
function asArray(fn, value, label = 'argument') {
    if (!Array.isArray(value))
        argError(fn, `${label} must be an array`);
    return value;
}
function numberList(fn, value) {
    const arr = asArray(fn, value);
    const out = [];
    for (let i = 0; i < arr.length; i += 1)
        out.push(asNumber(fn, arr[i], `element ${i}`));
    return out;
}
function finiteResult(fn, value) {
    if (!Number.isFinite(value))
        argError(fn, 'result is not a finite number');
    return value;
}
function assertTimeZone(fn, value, label = 'timezone') {
    const tz = asString(fn, value, label);
    try {
        const formatter = new Intl.DateTimeFormat('en-US', { timeZone: tz });
        formatter.format(new Date(0));
    }
    catch {
        argError(fn, `invalid ${label} '${tz}'`);
    }
    return tz;
}
function assertLocale(fn, value, label = 'locale') {
    const locale = asString(fn, value, label);
    try {
        const formatter = new Intl.NumberFormat(locale);
        formatter.format(0);
    }
    catch {
        argError(fn, `invalid ${label} '${locale}'`);
    }
    return locale;
}
function padNumber(value, length) {
    return String(value).padStart(length, '0');
}
function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}
function daysInMonth(year, month) {
    const table = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return table[month - 1] ?? 0;
}
function utcMsFromParts(year, month, day, hour = 0, minute = 0, second = 0, ms = 0) {
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    date.setUTCHours(hour, minute, second, ms);
    return date.getTime();
}
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?([Zz]|[+-]\d{2}:?\d{2})?$/;
function parseIsoComponents(fn, raw, label) {
    const match = ISO_DATE_RE.exec(raw);
    if (match === null)
        argError(fn, `${label} is not a valid ISO-8601 date: ${raw}`);
    const year = Number(match[1] ?? 0);
    const month = Number(match[2] ?? 0);
    const day = Number(match[3] ?? 0);
    const hour = match[4] === undefined ? 0 : Number(match[4]);
    const minute = match[5] === undefined ? 0 : Number(match[5]);
    const second = match[6] === undefined ? 0 : Number(match[6]);
    const fraction = match[7] ?? '';
    const ms = fraction.length === 0 ? 0 : Number(fraction.padEnd(3, '0').slice(0, 3));
    if (month < 1 || month > 12)
        argError(fn, `${label} has invalid month: ${raw}`);
    if (day < 1 || day > daysInMonth(year, month))
        argError(fn, `${label} has invalid day: ${raw}`);
    if (hour > 23 || minute > 59 || second > 59)
        argError(fn, `${label} has invalid time: ${raw}`);
    let offsetMs;
    const zone = match[8];
    if (zone !== undefined) {
        if (zone === 'Z' || zone === 'z') {
            offsetMs = 0;
        }
        else {
            const sign = zone.startsWith('-') ? -1 : 1;
            const digits = zone.slice(1).replace(':', '');
            const offsetHours = Number(digits.slice(0, 2));
            const offsetMinutes = Number(digits.slice(2, 4));
            if (offsetHours > 23 || offsetMinutes > 59) {
                argError(fn, `${label} has invalid offset: ${raw}`);
            }
            offsetMs = sign * (offsetHours * 60 + offsetMinutes) * 60_000;
        }
    }
    return { year, month, day, hour, minute, second, ms, offsetMs };
}
function zonedParts(date, tz) {
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        era: 'short',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
    });
    const out = {
        year: 0,
        month: 1,
        day: 1,
        hour: 0,
        minute: 0,
        second: 0,
    };
    let beforeCommonEra = false;
    for (const part of formatter.formatToParts(date)) {
        if (part.type === 'era') {
            beforeCommonEra = part.value.startsWith('B');
        }
        else if (part.type === 'year' ||
            part.type === 'month' ||
            part.type === 'day' ||
            part.type === 'hour' ||
            part.type === 'minute' ||
            part.type === 'second') {
            out[part.type] = Number(part.value);
        }
    }
    if (beforeCommonEra)
        out.year = 1 - out.year;
    return out;
}
function formatYear(year) {
    if (year >= 0 && year <= 9999)
        return padNumber(year, 4);
    const sign = year < 0 ? '-' : '+';
    return `${sign}${String(Math.abs(year)).padStart(6, '0')}`;
}
function zonedOffsetMs(date, tz) {
    const parts = zonedParts(date, tz);
    const localAsUtc = utcMsFromParts(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second, date.getUTCMilliseconds());
    return localAsUtc - date.getTime();
}
function zonedTimeToUtcMs(year, month, day, hour, minute, second, ms, tz) {
    const guess = utcMsFromParts(year, month, day, hour, minute, second, ms);
    let epoch = guess - zonedOffsetMs(new Date(guess), tz);
    for (let i = 0; i < 2; i += 1) {
        const next = guess - zonedOffsetMs(new Date(epoch), tz);
        if (next === epoch)
            break;
        epoch = next;
    }
    return epoch;
}
function parseDateArg(fn, value, label, tz) {
    const raw = asString(fn, value, label);
    const components = parseIsoComponents(fn, raw, label);
    let epoch;
    if (components.offsetMs !== undefined) {
        epoch =
            utcMsFromParts(components.year, components.month, components.day, components.hour, components.minute, components.second, components.ms) - components.offsetMs;
    }
    else {
        epoch = zonedTimeToUtcMs(components.year, components.month, components.day, components.hour, components.minute, components.second, components.ms, tz ?? 'UTC');
    }
    return new Date(epoch);
}
function formatPattern(date, pattern, tz, locale, fn) {
    const parts = zonedParts(date, tz);
    let monthLong = '';
    let monthShort = '';
    let weekdayLong = '';
    let weekdayShort = '';
    if (/MMMM|MMM|EEEE|EEE/.test(pattern)) {
        try {
            monthLong = new Intl.DateTimeFormat(locale, { timeZone: tz, month: 'long' }).format(date);
            monthShort = new Intl.DateTimeFormat(locale, { timeZone: tz, month: 'short' }).format(date);
            weekdayLong = new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'long' }).format(date);
            weekdayShort = new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'short' }).format(date);
        }
        catch {
            argError(fn, `invalid locale '${locale}'`);
        }
    }
    const yearText = formatYear(parts.year);
    const tokens = {
        MMMM: monthLong,
        MMM: monthShort,
        EEEE: weekdayLong,
        EEE: weekdayShort,
        SSS: padNumber(date.getUTCMilliseconds(), 3),
        yyyy: yearText,
        yy: padNumber(Math.abs(parts.year) % 100, 2),
        MM: padNumber(parts.month, 2),
        M: String(parts.month),
        dd: padNumber(parts.day, 2),
        d: String(parts.day),
        HH: padNumber(parts.hour, 2),
        H: String(parts.hour),
        mm: padNumber(parts.minute, 2),
        m: String(parts.minute),
        ss: padNumber(parts.second, 2),
        s: String(parts.second),
    };
    return pattern.replace(/MMMM|MMM|EEEE|EEE|SSS|yyyy|yy|MM|M|dd|d|HH|H|mm|m|ss|s/g, (token) => tokens[token] ?? token);
}
function startOfLocalDay(date, tz) {
    const parts = zonedParts(date, tz);
    return new Date(zonedTimeToUtcMs(parts.year, parts.month, parts.day, 0, 0, 0, 0, tz));
}
function endOfLocalDay(date, tz) {
    const parts = zonedParts(date, tz);
    const nextDayStart = zonedTimeToUtcMs(parts.year, parts.month, parts.day + 1, 0, 0, 0, 0, tz);
    return new Date(nextDayStart - 1);
}
function startOfLocalMonth(date, tz) {
    const parts = zonedParts(date, tz);
    return new Date(zonedTimeToUtcMs(parts.year, parts.month, 1, 0, 0, 0, 0, tz));
}
function endOfLocalMonth(date, tz) {
    const parts = zonedParts(date, tz);
    return new Date(zonedTimeToUtcMs(parts.year, parts.month, daysInMonth(parts.year, parts.month), 23, 59, 59, 999, tz));
}
const ISO_DURATION_RE = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;
function parseDuration(fn, duration) {
    const match = ISO_DURATION_RE.exec(duration);
    if (match === null || match.slice(1).every((part) => part === undefined)) {
        argError(fn, `invalid duration '${duration}'`);
    }
    return {
        years: Number(match[1] ?? 0),
        months: Number(match[2] ?? 0),
        weeks: Number(match[3] ?? 0),
        days: Number(match[4] ?? 0),
        hours: Number(match[5] ?? 0),
        minutes: Number(match[6] ?? 0),
        seconds: Number(match[7] ?? 0),
    };
}
function formatNumber(fn, value, decimals, locale) {
    const options = decimals === undefined
        ? { maximumFractionDigits: 3 }
        : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
    try {
        return new Intl.NumberFormat(locale, options).format(value);
    }
    catch {
        argError(fn, `invalid locale '${locale}'`);
    }
}
function formatBytes(value) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    if (value === 0)
        return '0 B';
    const sign = value < 0 ? '-' : '';
    let scaled = Math.abs(value);
    let unitIndex = 0;
    while (scaled >= 1024 && unitIndex < units.length - 1) {
        scaled /= 1024;
        unitIndex += 1;
    }
    let rounded = Math.round(scaled * 10) / 10;
    if (rounded >= 1024 && unitIndex < units.length - 1) {
        scaled /= 1024;
        unitIndex += 1;
        rounded = Math.round(scaled * 10) / 10;
    }
    const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    return `${sign}${text} ${units[unitIndex]}`;
}
function isIpv4(text) {
    const parts = text.split('.');
    if (parts.length !== 4)
        return false;
    return parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
}
function isIpv6(text) {
    if (!text.includes(':'))
        return false;
    if (!/^[0-9A-Fa-f:]+$/.test(text))
        return false;
    const doubleColonCount = text.split('::').length - 1;
    if (doubleColonCount > 1)
        return false;
    const groups = text.split(':').filter((group) => group.length > 0);
    const allValid = groups.every((group) => /^[0-9A-Fa-f]{1,4}$/.test(group));
    if (doubleColonCount === 0)
        return groups.length === 8 && allValid;
    return groups.length <= 7 && allValid;
}
function unaryMath(fn, transform) {
    return (args) => {
        expectArgs(fn, args, 1);
        return finiteResult(fn, transform(asNumber(fn, args[0])));
    };
}
function binaryMath(fn, compute) {
    return (args) => {
        expectArgs(fn, args, 2);
        return finiteResult(fn, compute(asNumber(fn, args[0]), asNumber(fn, args[1])));
    };
}
function minMaxMath(fn, pickMin) {
    return (args) => {
        if (args.length === 0)
            argError(fn, 'expected at least 1 argument');
        let values;
        if (args.length === 1 && Array.isArray(args[0])) {
            values = numberList(fn, args[0]);
        }
        else {
            values = args.map((arg, index) => asNumber(fn, arg, `argument ${index}`));
        }
        if (values.length === 0)
            argError(fn, 'expected at least 1 number');
        const result = pickMin ? Math.min(...values) : Math.max(...values);
        return finiteResult(fn, result);
    };
}
function stringUnary(fn, transform) {
    return (args) => {
        expectArgs(fn, args, 1);
        return transform(asString(fn, args[0]));
    };
}
function stringPair(fn, transform) {
    return (args) => {
        expectArgs(fn, args, 2);
        return transform(asString(fn, args[0], 'argument 0'), asString(fn, args[1], 'argument 1'));
    };
}
function arrayNumberAgg(fn, mode) {
    return (args) => {
        expectArgs(fn, args, 1);
        const numbers = numberList(fn, args[0]);
        if (mode === 'sum') {
            const total = numbers.reduce((acc, value) => acc + value, 0);
            return finiteResult(fn, total);
        }
        if (numbers.length === 0)
            argError(fn, 'cannot aggregate an empty list');
        if (mode === 'min')
            return finiteResult(fn, Math.min(...numbers));
        if (mode === 'max')
            return finiteResult(fn, Math.max(...numbers));
        const total = numbers.reduce((acc, value) => acc + value, 0);
        return finiteResult(fn, total / numbers.length);
    };
}
function arrayCount(fn) {
    return (args) => {
        expectArgs(fn, args, 1);
        return asArray(fn, args[0]).length;
    };
}
function invokePredicate(fn, ctx, lambda, item, index, array) {
    const result = ctx.invokeLambda(lambda, {
        $self: item,
        $index: index,
        argsOverrides: { array, index },
    });
    if (typeof result !== 'boolean')
        argError(fn, 'predicate must return a boolean');
    return result;
}
export const BUILTIN_IMPLEMENTATIONS = new Map([
    ['math.abs', unaryMath('math.abs', Math.abs)],
    ['math.ceil', unaryMath('math.ceil', Math.ceil)],
    ['math.floor', unaryMath('math.floor', Math.floor)],
    ['math.round', unaryMath('math.round', Math.round)],
    ['math.sqrt', unaryMath('math.sqrt', Math.sqrt)],
    ['math.sign', unaryMath('math.sign', Math.sign)],
    ['math.min', minMaxMath('math.min', true)],
    ['math.max', minMaxMath('math.max', false)],
    ['math.pow', binaryMath('math.pow', (a, b) => Math.pow(a, b))],
    [
        'math.mod',
        binaryMath('math.mod', (a, b) => {
            if (b === 0)
                argError('math.mod', 'divisor must not be zero');
            return a % b;
        }),
    ],
    [
        'math.clamp',
        (args) => {
            const fn = 'math.clamp';
            expectArgs(fn, args, 3);
            const value = asNumber(fn, args[0], 'value');
            const min = asNumber(fn, args[1], 'min');
            const max = asNumber(fn, args[2], 'max');
            if (min > max)
                argError(fn, 'min must be <= max');
            return Math.min(max, Math.max(min, value));
        },
    ],
    [
        'string.concat',
        (args) => {
            const fn = 'string.concat';
            return args.map((arg, index) => asString(fn, arg, `argument ${index}`)).join('');
        },
    ],
    ['string.upper', stringUnary('string.upper', (value) => value.toUpperCase())],
    ['string.lower', stringUnary('string.lower', (value) => value.toLowerCase())],
    ['string.trim', stringUnary('string.trim', (value) => value.trim())],
    ['string.length', stringUnary('string.length', (value) => value.length)],
    [
        'string.split',
        (args) => {
            const fn = 'string.split';
            expectArgs(fn, args, 2);
            const text = asString(fn, args[0], 'argument 0');
            const separator = asString(fn, args[1], 'separator');
            return separator === '' ? Array.from(text) : text.split(separator);
        },
    ],
    ['string.contains', stringPair('string.contains', (haystack, needle) => haystack.includes(needle))],
    [
        'string.startsWith',
        stringPair('string.startsWith', (haystack, needle) => haystack.startsWith(needle)),
    ],
    ['string.endsWith', stringPair('string.endsWith', (haystack, needle) => haystack.endsWith(needle))],
    [
        'string.substring',
        (args) => {
            const fn = 'string.substring';
            expectArgs(fn, args, 2, 3);
            const text = asString(fn, args[0], 'argument 0');
            const start = asNumber(fn, args[1], 'start');
            if (args.length === 3)
                return text.substring(start, asNumber(fn, args[2], 'end'));
            return text.substring(start);
        },
    ],
    [
        'string.replace',
        (args) => {
            const fn = 'string.replace';
            expectArgs(fn, args, 3);
            const text = asString(fn, args[0], 'argument 0');
            const search = asString(fn, args[1], 'search');
            const replacement = asString(fn, args[2], 'replacement');
            return text.replace(search, () => replacement);
        },
    ],
    [
        'string.padLeft',
        (args) => {
            const fn = 'string.padLeft';
            expectArgs(fn, args, 2, 3);
            const text = asString(fn, args[0], 'argument 0');
            const length = asNumber(fn, args[1], 'length');
            const pad = args.length === 3 ? asString(fn, args[2], 'pad') : ' ';
            return text.padStart(length, pad);
        },
    ],
    [
        'string.padRight',
        (args) => {
            const fn = 'string.padRight';
            expectArgs(fn, args, 2, 3);
            const text = asString(fn, args[0], 'argument 0');
            const length = asNumber(fn, args[1], 'length');
            const pad = args.length === 3 ? asString(fn, args[2], 'pad') : ' ';
            return text.padEnd(length, pad);
        },
    ],
    [
        'string.slugify',
        stringUnary('string.slugify', (value) => value
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')),
    ],
    ['array.from', (args) => args.slice()],
    ['array.sum', arrayNumberAgg('array.sum', 'sum')],
    ['array.count', arrayCount('array.count')],
    ['array.min', arrayNumberAgg('array.min', 'min')],
    ['array.max', arrayNumberAgg('array.max', 'max')],
    ['array.avg', arrayNumberAgg('array.avg', 'avg')],
    [
        'array.includes',
        (args) => {
            const fn = 'array.includes';
            expectArgs(fn, args, 2);
            const array = asArray(fn, args[0]);
            return array.some((item) => deepEqual(item, args[1]));
        },
    ],
    ['array.length', arrayCount('array.length')],
    [
        'array.find',
        (args, ctx) => {
            expectArgs('array.find', args, 2);
            const array = asArray('array.find', args[0]);
            ctx.validateLambda(args[1]);
            for (let i = 0; i < array.length; i += 1) {
                if (invokePredicate('array.find', ctx, args[1], array[i], i, array))
                    return array[i];
            }
            return null;
        },
    ],
    [
        'array.filter',
        (args, ctx) => {
            expectArgs('array.filter', args, 2);
            const array = asArray('array.filter', args[0]);
            ctx.validateLambda(args[1]);
            const out = [];
            for (let i = 0; i < array.length; i += 1) {
                if (invokePredicate('array.filter', ctx, args[1], array[i], i, array))
                    out.push(array[i]);
            }
            return out;
        },
    ],
    [
        'array.map',
        (args, ctx) => {
            expectArgs('array.map', args, 2);
            const array = asArray('array.map', args[0]);
            ctx.validateLambda(args[1]);
            const out = [];
            for (let i = 0; i < array.length; i += 1) {
                out.push(ctx.invokeLambda(args[1], {
                    $self: array[i],
                    $index: i,
                    argsOverrides: { array, index: i },
                }));
            }
            return out;
        },
    ],
    [
        'array.reduce',
        (args, ctx) => {
            expectArgs('array.reduce', args, 3);
            const array = asArray('array.reduce', args[0]);
            ctx.validateLambda(args[1]);
            let accumulator = args[2];
            for (let i = 0; i < array.length; i += 1) {
                accumulator = ctx.invokeLambda(args[1], {
                    $self: array[i],
                    $index: i,
                    argsOverrides: { acc: accumulator },
                });
            }
            return accumulator;
        },
    ],
    [
        'array.sort',
        (args, ctx) => {
            const fn = 'array.sort';
            expectArgs(fn, args, 1, 2);
            const input = asArray(fn, args[0]).slice();
            if (args.length === 2) {
                ctx.validateLambda(args[1]);
                const lambda = args[1];
                const decorated = input.map((value, index) => ({ value, index }));
                decorated.sort((left, right) => {
                    const result = ctx.invokeLambda(lambda, {
                        $self: left.value,
                        $index: left.index,
                        argsOverrides: { other: right.value },
                    });
                    if (typeof result !== 'number' || !Number.isFinite(result)) {
                        argError(fn, 'comparator must return a finite number');
                    }
                    return result;
                });
                return decorated.map((entry) => entry.value);
            }
            const allNumbers = input.every((item) => typeof item === 'number');
            const decorated = input.map((value, index) => ({ value, index }));
            if (allNumbers) {
                decorated.sort((left, right) => {
                    const a = left.value;
                    const b = right.value;
                    return a === b ? left.index - right.index : a - b;
                });
            }
            else {
                decorated.sort((left, right) => {
                    const a = String(left.value);
                    const b = String(right.value);
                    if (a === b)
                        return left.index - right.index;
                    return a < b ? -1 : 1;
                });
            }
            return decorated.map((entry) => entry.value);
        },
    ],
    [
        'array.slice',
        (args) => {
            const fn = 'array.slice';
            expectArgs(fn, args, 2, 3);
            const array = asArray(fn, args[0]);
            const start = asNumber(fn, args[1], 'start');
            const end = args.length === 3 ? asNumber(fn, args[2], 'end') : array.length;
            return array.slice(start, end);
        },
    ],
    [
        'array.compact',
        (args) => {
            expectArgs('array.compact', args, 1);
            return asArray('array.compact', args[0]).filter((item) => Boolean(item));
        },
    ],
    [
        'array.append',
        (args) => {
            expectArgs('array.append', args, 2);
            const array = asArray('array.append', args[0]);
            return [...array, args[1]];
        },
    ],
    [
        'array.removeAt',
        (args) => {
            const fn = 'array.removeAt';
            expectArgs(fn, args, 2);
            const array = asArray(fn, args[0]);
            const index = asNumber(fn, args[1], 'index');
            if (!Number.isInteger(index))
                argError(fn, 'index must be an integer');
            if (index < 0 || index >= array.length)
                return array.slice();
            return [...array.slice(0, index), ...array.slice(index + 1)];
        },
    ],
    [
        'array.concat',
        (args) => {
            const fn = 'array.concat';
            expectArgs(fn, args, 2);
            const left = asArray(fn, args[0], 'argument 0');
            const right = asArray(fn, args[1], 'argument 1');
            return [...left, ...right];
        },
    ],
    [
        'types.isNull',
        (args) => {
            expectArgs('types.isNull', args, 1);
            return args[0] === null;
        },
    ],
    [
        'types.toNumber',
        (args) => {
            expectArgs('types.toNumber', args, 1);
            const value = args[0];
            if (typeof value === 'number')
                return Number.isFinite(value) ? value : null;
            if (typeof value !== 'string')
                return null;
            const text = value.trim();
            if (!/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(text))
                return null;
            const parsed = Number(text);
            return Number.isFinite(parsed) ? parsed : null;
        },
    ],
    ['i18n.t', (args, ctx) => runI18nT(args, ctx)],
    ['object.get', (args) => runObjectGet(args)],
]);
export function normalizeHostIsoString(raw) {
    try {
        const components = parseIsoComponents('host.now', raw, 'host.now');
        let epoch;
        if (components.offsetMs !== undefined) {
            epoch =
                utcMsFromParts(components.year, components.month, components.day, components.hour, components.minute, components.second, components.ms) - components.offsetMs;
        }
        else {
            epoch = zonedTimeToUtcMs(components.year, components.month, components.day, components.hour, components.minute, components.second, components.ms, 'UTC');
        }
        return new Date(epoch).toISOString();
    }
    catch {
        return undefined;
    }
}
export function getBuiltinImplementation(name) {
    if (BUILTIN_IMPLEMENTATIONS.has(name))
        return BUILTIN_IMPLEMENTATIONS.get(name);
    if (DATE_IMPLEMENTATIONS.has(name))
        return DATE_IMPLEMENTATIONS.get(name);
    if (FORMAT_IMPLEMENTATIONS.has(name))
        return FORMAT_IMPLEMENTATIONS.get(name);
    if (VALIDATE_IMPLEMENTATIONS.has(name))
        return VALIDATE_IMPLEMENTATIONS.get(name);
    return undefined;
}
const DATE_IMPLEMENTATIONS = new Map([
    [
        'date.now',
        (args, ctx) => {
            expectArgs('date.now', args, 0);
            return ctx.nowIso();
        },
    ],
    [
        'date.parse',
        (args) => {
            const fn = 'date.parse';
            expectArgs(fn, args, 1, 2);
            const tz = args.length === 2 ? assertTimeZone(fn, args[1]) : undefined;
            return parseDateArg(fn, args[0], 'date', tz).toISOString();
        },
    ],
    [
        'date.format',
        (args, ctx) => {
            const fn = 'date.format';
            expectArgs(fn, args, 3, 4);
            const tz = assertTimeZone(fn, args[2]);
            const date = parseDateArg(fn, args[0], 'date', tz);
            const pattern = asString(fn, args[1], 'pattern');
            const locale = args.length === 4 ? assertLocale(fn, args[3]) : ctx.defaultLocale();
            return formatPattern(date, pattern, tz, locale, fn);
        },
    ],
    [
        'date.addDuration',
        (args) => {
            const fn = 'date.addDuration';
            expectArgs(fn, args, 2, 3);
            const tz = args.length === 3 ? assertTimeZone(fn, args[2]) : 'UTC';
            const date = parseDateArg(fn, args[0], 'date', tz);
            const duration = asString(fn, args[1], 'duration');
            const parts = parseDuration(fn, duration);
            const local = zonedParts(date, tz);
            let year = local.year + parts.years;
            let month = local.month + parts.months;
            while (month > 12) {
                month -= 12;
                year += 1;
            }
            while (month < 1) {
                month += 12;
                year -= 1;
            }
            const day = Math.min(local.day, daysInMonth(year, month)) + parts.weeks * 7 + parts.days;
            const calendarMs = zonedTimeToUtcMs(year, month, day, local.hour, local.minute, local.second, date.getUTCMilliseconds(), tz);
            const timeMs = ((parts.hours * 60 + parts.minutes) * 60 + parts.seconds) * 1000;
            return new Date(calendarMs + timeMs).toISOString();
        },
    ],
    [
        'date.diff',
        (args) => {
            const fn = 'date.diff';
            expectArgs(fn, args, 3, 4);
            const tz = args.length === 4 ? assertTimeZone(fn, args[3]) : 'UTC';
            const a = parseDateArg(fn, args[0], 'a', tz);
            const b = parseDateArg(fn, args[1], 'b', tz);
            const unit = asString(fn, args[2], 'unit');
            if (unit === 'months' || unit === 'years') {
                const pa = zonedParts(a, tz);
                const pb = zonedParts(b, tz);
                if (unit === 'years')
                    return Math.trunc(pa.year - pb.year);
                return Math.trunc((pa.year - pb.year) * 12 + (pa.month - pb.month));
            }
            const diffMs = a.getTime() - b.getTime();
            const unitMs = {
                milliseconds: 1,
                ms: 1,
                seconds: 1000,
                minutes: 60_000,
                hours: 3_600_000,
                days: 86_400_000,
                weeks: 604_800_000,
            };
            const factor = unitMs[unit];
            if (factor === undefined)
                argError(fn, `unknown unit '${unit}'`);
            return Math.trunc(diffMs / factor);
        },
    ],
    [
        'date.startOfDay',
        (args) => {
            const fn = 'date.startOfDay';
            expectArgs(fn, args, 2);
            const tz = assertTimeZone(fn, args[1]);
            return startOfLocalDay(parseDateArg(fn, args[0], 'date', tz), tz).toISOString();
        },
    ],
    [
        'date.endOfDay',
        (args) => {
            const fn = 'date.endOfDay';
            expectArgs(fn, args, 2);
            const tz = assertTimeZone(fn, args[1]);
            return endOfLocalDay(parseDateArg(fn, args[0], 'date', tz), tz).toISOString();
        },
    ],
    [
        'date.startOfMonth',
        (args) => {
            const fn = 'date.startOfMonth';
            expectArgs(fn, args, 2);
            const tz = assertTimeZone(fn, args[1]);
            return startOfLocalMonth(parseDateArg(fn, args[0], 'date', tz), tz).toISOString();
        },
    ],
    [
        'date.endOfMonth',
        (args) => {
            const fn = 'date.endOfMonth';
            expectArgs(fn, args, 2);
            const tz = assertTimeZone(fn, args[1]);
            return endOfLocalMonth(parseDateArg(fn, args[0], 'date', tz), tz).toISOString();
        },
    ],
    [
        'date.isWeekend',
        (args) => {
            const fn = 'date.isWeekend';
            expectArgs(fn, args, 2);
            const tz = assertTimeZone(fn, args[1]);
            const date = parseDateArg(fn, args[0], 'date', tz);
            const weekday = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(date);
            return weekday === 'Sat' || weekday === 'Sun';
        },
    ],
    [
        'date.isBefore',
        (args) => {
            const fn = 'date.isBefore';
            expectArgs(fn, args, 2, 3);
            const tz = args.length === 3 ? assertTimeZone(fn, args[2]) : 'UTC';
            const a = parseDateArg(fn, args[0], 'a', tz);
            const b = parseDateArg(fn, args[1], 'b', tz);
            return a.getTime() < b.getTime();
        },
    ],
    [
        'date.isAfter',
        (args) => {
            const fn = 'date.isAfter';
            expectArgs(fn, args, 2, 3);
            const tz = args.length === 3 ? assertTimeZone(fn, args[2]) : 'UTC';
            const a = parseDateArg(fn, args[0], 'a', tz);
            const b = parseDateArg(fn, args[1], 'b', tz);
            return a.getTime() > b.getTime();
        },
    ],
    [
        'date.daysInMonth',
        (args) => {
            const fn = 'date.daysInMonth';
            expectArgs(fn, args, 2);
            const year = asNumber(fn, args[0], 'year');
            const monthRaw = args[1];
            const month = typeof monthRaw === 'string' && /^\d+$/.test(monthRaw)
                ? Number(monthRaw)
                : asNumber(fn, monthRaw, 'month');
            if (!Number.isInteger(year))
                argError(fn, 'year must be an integer');
            if (!Number.isInteger(month) || month < 1 || month > 12)
                argError(fn, 'month must be 1..12');
            return daysInMonth(year, month);
        },
    ],
    [
        'date.isLeapYear',
        (args) => {
            const fn = 'date.isLeapYear';
            expectArgs(fn, args, 1);
            const year = asNumber(fn, args[0], 'year');
            if (!Number.isInteger(year))
                argError(fn, 'year must be an integer');
            return isLeapYear(year);
        },
    ],
    [
        'date.toISO',
        (args) => {
            const fn = 'date.toISO';
            expectArgs(fn, args, 1, 2);
            const tz = args.length === 2 ? assertTimeZone(fn, args[1]) : undefined;
            return parseDateArg(fn, args[0], 'date', tz).toISOString();
        },
    ],
    [
        'date.fromISO',
        (args) => {
            const fn = 'date.fromISO';
            expectArgs(fn, args, 1);
            return parseDateArg(fn, args[0], 'date').toISOString();
        },
    ],
    [
        'date.toUnix',
        (args) => {
            const fn = 'date.toUnix';
            expectArgs(fn, args, 1, 2);
            const tz = args.length === 2 ? assertTimeZone(fn, args[1]) : undefined;
            const date = parseDateArg(fn, args[0], 'date', tz);
            return Math.floor(date.getTime() / 1000);
        },
    ],
    [
        'date.fromUnix',
        (args) => {
            const fn = 'date.fromUnix';
            expectArgs(fn, args, 1, 2);
            const seconds = asNumber(fn, args[0], 'seconds');
            if (args.length === 2)
                assertTimeZone(fn, args[1]);
            const date = new Date(seconds * 1000);
            if (Number.isNaN(date.getTime())) {
                argError(fn, 'seconds is outside the representable date range');
            }
            return date.toISOString();
        },
    ],
]);
const FORMAT_IMPLEMENTATIONS = new Map([
    [
        'format.number',
        (args, ctx) => {
            const fn = 'format.number';
            expectArgs(fn, args, 1, 3);
            const value = asNumber(fn, args[0], 'value');
            let decimals;
            let locale = ctx.defaultLocale();
            if (typeof args[1] === 'string') {
                locale = args[1];
            }
            else if (typeof args[1] === 'number') {
                decimals = args[1];
            }
            else if (args.length >= 2) {
                argError(fn, 'second argument must be decimals (number) or locale (string)');
            }
            if (args.length === 3) {
                if (typeof args[2] !== 'string')
                    argError(fn, 'third argument must be locale (string)');
                locale = args[2];
            }
            if (decimals !== undefined && (!Number.isInteger(decimals) || decimals < 0 || decimals > 20)) {
                argError(fn, 'decimals must be an integer 0..20');
            }
            return formatNumber(fn, value, decimals, locale);
        },
    ],
    [
        'format.bytes',
        (args) => {
            const fn = 'format.bytes';
            expectArgs(fn, args, 1);
            return formatBytes(asNumber(fn, args[0], 'value'));
        },
    ],
    [
        'format.percent',
        (args, ctx) => {
            const fn = 'format.percent';
            expectArgs(fn, args, 1, 2);
            const value = asNumber(fn, args[0], 'value');
            const locale = args.length === 2 ? asString(fn, args[1], 'locale') : ctx.defaultLocale();
            try {
                return new Intl.NumberFormat(locale, {
                    style: 'percent',
                    minimumFractionDigits: 0,
                    maximumFractionDigits: 2,
                }).format(value);
            }
            catch {
                argError(fn, `invalid locale '${locale}'`);
            }
        },
    ],
    [
        'format.date',
        (args, ctx) => {
            const fn = 'format.date';
            expectArgs(fn, args, 3, 4);
            const tz = assertTimeZone(fn, args[2]);
            const date = parseDateArg(fn, args[0], 'date', tz);
            const pattern = asString(fn, args[1], 'pattern');
            const locale = args.length === 4 ? assertLocale(fn, args[3]) : ctx.defaultLocale();
            return formatPattern(date, pattern, tz, locale, fn);
        },
    ],
]);
const VALIDATE_IMPLEMENTATIONS = new Map([
    ['validate.isEmail', stringUnary('validate.isEmail', (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))],
    [
        'validate.isURL',
        stringUnary('validate.isURL', (s) => /^[a-z][a-z0-9+.-]*:\/\/[^\s/$.?#][^\s]*$/i.test(s)),
    ],
    [
        'validate.isUUID',
        stringUnary('validate.isUUID', (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)),
    ],
    ['validate.isIP', stringUnary('validate.isIP', (s) => isIpv4(s) || isIpv6(s))],
    [
        'validate.isNumeric',
        stringUnary('validate.isNumeric', (s) => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)),
    ],
    ['validate.isAlpha', stringUnary('validate.isAlpha', (s) => /^[A-Za-z]+$/.test(s))],
    ['validate.isAlphaNum', stringUnary('validate.isAlphaNum', (s) => /^[A-Za-z0-9]+$/.test(s))],
    [
        'validate.isHexColor',
        stringUnary('validate.isHexColor', (s) => /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)),
    ],
]);
