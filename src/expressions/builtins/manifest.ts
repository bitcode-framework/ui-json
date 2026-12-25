export type BuiltinNamespace = 'math' | 'string' | 'array' | 'date' | 'format' | 'validate' | 'types' | 'i18n' | 'object';

export type BuiltinTimezone = 'utc' | 'explicit-arg';
export type BuiltinLocale = 'explicit-arg' | 'invariant';

export interface BuiltinFunctionSpec {
  readonly name: string;
  readonly namespace: BuiltinNamespace;
  readonly params: string;
  readonly result: string;
  readonly deterministic: boolean;
  readonly platforms: readonly string[];
  readonly timezone?: BuiltinTimezone;
  readonly locale?: BuiltinLocale;
}

const ALL_PLATFORMS: readonly string[] = ['web', 'flutter', 'react-native', 'server'];

interface SpecRow {
  name: string;
  params: string;
  result: string;
  deterministic?: boolean;
  timezone?: BuiltinTimezone;
  locale?: BuiltinLocale;
}

function row(name: string, params: string, result: string, extra: Omit<SpecRow, 'name' | 'params' | 'result'> = {}): BuiltinFunctionSpec {
  const dot = name.indexOf('.');
  return {
    name,
    namespace: name.slice(0, dot) as BuiltinNamespace,
    params,
    result,
    deterministic: extra.deterministic ?? true,
    platforms: ALL_PLATFORMS,
    ...(extra.timezone !== undefined ? { timezone: extra.timezone } : {}),
    ...(extra.locale !== undefined ? { locale: extra.locale } : {}),
  };
}

const ROWS: readonly SpecRow[] = [
  { name: 'math.abs', params: 'number', result: 'number' },
  { name: 'math.ceil', params: 'number', result: 'number' },
  { name: 'math.floor', params: 'number', result: 'number' },
  { name: 'math.round', params: 'number', result: 'number' },
  { name: 'math.min', params: 'number[]', result: 'number' },
  { name: 'math.max', params: 'number[]', result: 'number' },
  { name: 'math.pow', params: 'number,number', result: 'number' },
  { name: 'math.sqrt', params: 'number', result: 'number' },
  { name: 'math.mod', params: 'number,number', result: 'number' },
  { name: 'math.clamp', params: 'number,number,number', result: 'number' },
  { name: 'math.sign', params: 'number', result: 'number' },

  { name: 'string.concat', params: 'string[]', result: 'string' },
  { name: 'string.upper', params: 'string', result: 'string' },
  { name: 'string.lower', params: 'string', result: 'string' },
  { name: 'string.trim', params: 'string', result: 'string' },
  { name: 'string.split', params: 'string,string', result: 'string[]' },
  { name: 'string.contains', params: 'string,string', result: 'boolean' },
  { name: 'string.startsWith', params: 'string,string', result: 'boolean' },
  { name: 'string.endsWith', params: 'string,string', result: 'boolean' },
  { name: 'string.substring', params: 'string,number,number', result: 'string' },
  { name: 'string.replace', params: 'string,string,string', result: 'string' },
  { name: 'string.padLeft', params: 'string,number,string', result: 'string' },
  { name: 'string.padRight', params: 'string,number,string', result: 'string' },
  { name: 'string.slugify', params: 'string', result: 'string' },
  { name: 'string.length', params: 'string', result: 'number' },

  { name: 'array.sum', params: 'number[]', result: 'number' },
  { name: 'array.count', params: 'array', result: 'number' },
  { name: 'array.min', params: 'number[]', result: 'number' },
  { name: 'array.max', params: 'number[]', result: 'number' },
  { name: 'array.avg', params: 'number[]', result: 'number' },
  { name: 'array.includes', params: 'array,any', result: 'boolean' },
  { name: 'array.find', params: 'array,fn', result: 'any' },
  { name: 'array.filter', params: 'array,fn', result: 'array' },
  { name: 'array.map', params: 'array,fn', result: 'array' },
  { name: 'array.reduce', params: 'array,fn,any', result: 'any' },
  { name: 'array.sort', params: 'array,fn?', result: 'array' },
  { name: 'array.slice', params: 'array,number,number', result: 'array' },
  { name: 'array.compact', params: 'array', result: 'array' },
  { name: 'array.length', params: 'array', result: 'number' },
  { name: 'array.from', params: 'any...', result: 'array' },
  { name: 'array.append', params: 'array,any', result: 'array' },
  { name: 'array.removeAt', params: 'array,number', result: 'array' },
  { name: 'array.concat', params: 'array,array', result: 'array' },

  { name: 'types.isNull', params: 'any', result: 'boolean' },
  { name: 'types.toNumber', params: 'any', result: 'number|null' },

  { name: 'i18n.t', params: 'string,object?,string?', result: 'string', locale: 'explicit-arg' },
  { name: 'object.get', params: 'any,string,any?', result: 'any' },

  { name: 'date.now', params: 'none', result: 'string', deterministic: false, timezone: 'utc' },
  { name: 'date.parse', params: 'string,string', result: 'string', timezone: 'explicit-arg' },
  { name: 'date.format', params: 'string,string,string', result: 'string', timezone: 'explicit-arg', locale: 'explicit-arg' },
  { name: 'date.addDuration', params: 'string,string,number,string', result: 'string', timezone: 'explicit-arg' },
  { name: 'date.diff', params: 'string,string,string,string', result: 'number', timezone: 'explicit-arg' },
  { name: 'date.startOfDay', params: 'string,string', result: 'string', timezone: 'explicit-arg' },
  { name: 'date.endOfDay', params: 'string,string', result: 'string', timezone: 'explicit-arg' },
  { name: 'date.startOfMonth', params: 'string,string', result: 'string', timezone: 'explicit-arg' },
  { name: 'date.endOfMonth', params: 'string,string', result: 'string', timezone: 'explicit-arg' },
  { name: 'date.isWeekend', params: 'string,string', result: 'boolean', timezone: 'explicit-arg' },
  { name: 'date.isBefore', params: 'string,string,string', result: 'boolean', timezone: 'explicit-arg' },
  { name: 'date.isAfter', params: 'string,string,string', result: 'boolean', timezone: 'explicit-arg' },
  { name: 'date.daysInMonth', params: 'number,string', result: 'number', timezone: 'explicit-arg' },
  { name: 'date.isLeapYear', params: 'number', result: 'boolean' },
  { name: 'date.toISO', params: 'string,string', result: 'string', timezone: 'explicit-arg' },
  { name: 'date.fromISO', params: 'string', result: 'string' },
  { name: 'date.toUnix', params: 'string,string', result: 'number', timezone: 'explicit-arg' },
  { name: 'date.fromUnix', params: 'number,string', result: 'string', timezone: 'explicit-arg' },

  { name: 'format.number', params: 'number,string', result: 'string', locale: 'explicit-arg' },
  { name: 'format.bytes', params: 'number', result: 'string', locale: 'invariant' },
  { name: 'format.percent', params: 'number,string', result: 'string', locale: 'explicit-arg' },
  { name: 'format.date', params: 'string,string,string', result: 'string', locale: 'explicit-arg', timezone: 'explicit-arg' },

  { name: 'validate.isEmail', params: 'string', result: 'boolean' },
  { name: 'validate.isURL', params: 'string', result: 'boolean' },
  { name: 'validate.isUUID', params: 'string', result: 'boolean' },
  { name: 'validate.isIP', params: 'string', result: 'boolean' },
  { name: 'validate.isNumeric', params: 'string', result: 'boolean' },
  { name: 'validate.isAlpha', params: 'string', result: 'boolean' },
  { name: 'validate.isAlphaNum', params: 'string', result: 'boolean' },
  { name: 'validate.isHexColor', params: 'string', result: 'boolean' },
];

export const BUILTIN_FUNCTIONS: readonly BuiltinFunctionSpec[] = ROWS.map((entry) =>
  row(entry.name, entry.params, entry.result, {
    deterministic: entry.deterministic,
    timezone: entry.timezone,
    locale: entry.locale,
  }),
);

const BUILTIN_LOOKUP: ReadonlyMap<string, BuiltinFunctionSpec> = new Map(
  BUILTIN_FUNCTIONS.map((spec) => [spec.name, spec]),
);

export const BUILTIN_FUNCTION_NAMES: ReadonlySet<string> = new Set(BUILTIN_FUNCTIONS.map((spec) => spec.name));

export function isBuiltinFunction(name: unknown): name is string {
  return typeof name === 'string' && BUILTIN_LOOKUP.has(name);
}

export function getBuiltinFunction(name: unknown): BuiltinFunctionSpec | undefined {
  return typeof name === 'string' ? BUILTIN_LOOKUP.get(name) : undefined;
}
