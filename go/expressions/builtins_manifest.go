package expressions

// BuiltinFunctionSpec mirrors BuiltinFunctionSpec in src/expressions/builtins/manifest.ts.
type BuiltinFunctionSpec struct {
	Name          string
	Namespace     string
	Params        string
	Result        string
	Deterministic bool
	Platforms     []string
	Timezone      string
	Locale        string
}

var allPlatforms = []string{"web", "flutter", "react-native", "server"}

type specRow struct {
	name          string
	params        string
	result        string
	deterministic *bool
	timezone      string
	locale        string
}

func boolPtr(v bool) *bool { return &v }

func rowNamespace(name string) string {
	for i := 0; i < len(name); i++ {
		if name[i] == '.' {
			return name[:i]
		}
	}
	return name
}

var builtinRows = []specRow{
	{name: "math.abs", params: "number", result: "number"},
	{name: "math.ceil", params: "number", result: "number"},
	{name: "math.floor", params: "number", result: "number"},
	{name: "math.round", params: "number", result: "number"},
	{name: "math.min", params: "number[]", result: "number"},
	{name: "math.max", params: "number[]", result: "number"},
	{name: "math.pow", params: "number,number", result: "number"},
	{name: "math.sqrt", params: "number", result: "number"},
	{name: "math.mod", params: "number,number", result: "number"},
	{name: "math.clamp", params: "number,number,number", result: "number"},
	{name: "math.sign", params: "number", result: "number"},

	{name: "string.concat", params: "string[]", result: "string"},
	{name: "string.upper", params: "string", result: "string"},
	{name: "string.lower", params: "string", result: "string"},
	{name: "string.trim", params: "string", result: "string"},
	{name: "string.split", params: "string,string", result: "string[]"},
	{name: "string.contains", params: "string,string", result: "boolean"},
	{name: "string.startsWith", params: "string,string", result: "boolean"},
	{name: "string.endsWith", params: "string,string", result: "boolean"},
	{name: "string.substring", params: "string,number,number", result: "string"},
	{name: "string.replace", params: "string,string,string", result: "string"},
	{name: "string.padLeft", params: "string,number,string", result: "string"},
	{name: "string.padRight", params: "string,number,string", result: "string"},
	{name: "string.slugify", params: "string", result: "string"},
	{name: "string.length", params: "string", result: "number"},

	{name: "array.sum", params: "number[]", result: "number"},
	{name: "array.count", params: "array", result: "number"},
	{name: "array.min", params: "number[]", result: "number"},
	{name: "array.max", params: "number[]", result: "number"},
	{name: "array.avg", params: "number[]", result: "number"},
	{name: "array.includes", params: "array,any", result: "boolean"},
	{name: "array.find", params: "array,fn", result: "any"},
	{name: "array.filter", params: "array,fn", result: "array"},
	{name: "array.map", params: "array,fn", result: "array"},
	{name: "array.reduce", params: "array,fn,any", result: "any"},
	{name: "array.sort", params: "array,fn?", result: "array"},
	{name: "array.slice", params: "array,number,number", result: "array"},
	{name: "array.compact", params: "array", result: "array"},
	{name: "array.length", params: "array", result: "number"},
	{name: "array.from", params: "any...", result: "array"},
	{name: "array.append", params: "array,any", result: "array"},
	{name: "array.removeAt", params: "array,number", result: "array"},
	{name: "array.concat", params: "array,array", result: "array"},

	{name: "types.isNull", params: "any", result: "boolean"},
	{name: "types.toNumber", params: "any", result: "number|null"},

	{name: "i18n.t", params: "string,object?,string?", result: "string", locale: "explicit-arg"},
	{name: "object.get", params: "any,string,any?", result: "any"},

	{name: "date.now", params: "none", result: "string", deterministic: boolPtr(false), timezone: "utc"},
	{name: "date.parse", params: "string,string", result: "string", timezone: "explicit-arg"},
	{name: "date.format", params: "string,string,string", result: "string", timezone: "explicit-arg", locale: "explicit-arg"},
	{name: "date.addDuration", params: "string,string,number,string", result: "string", timezone: "explicit-arg"},
	{name: "date.diff", params: "string,string,string,string", result: "number", timezone: "explicit-arg"},
	{name: "date.startOfDay", params: "string,string", result: "string", timezone: "explicit-arg"},
	{name: "date.endOfDay", params: "string,string", result: "string", timezone: "explicit-arg"},
	{name: "date.startOfMonth", params: "string,string", result: "string", timezone: "explicit-arg"},
	{name: "date.endOfMonth", params: "string,string", result: "string", timezone: "explicit-arg"},
	{name: "date.isWeekend", params: "string,string", result: "boolean", timezone: "explicit-arg"},
	{name: "date.isBefore", params: "string,string,string", result: "boolean", timezone: "explicit-arg"},
	{name: "date.isAfter", params: "string,string,string", result: "boolean", timezone: "explicit-arg"},
	{name: "date.daysInMonth", params: "number,string", result: "number", timezone: "explicit-arg"},
	{name: "date.isLeapYear", params: "number", result: "boolean"},
	{name: "date.toISO", params: "string,string", result: "string", timezone: "explicit-arg"},
	{name: "date.fromISO", params: "string", result: "string"},
	{name: "date.toUnix", params: "string,string", result: "number", timezone: "explicit-arg"},
	{name: "date.fromUnix", params: "number,string", result: "string", timezone: "explicit-arg"},

	{name: "format.number", params: "number,string", result: "string", locale: "explicit-arg"},
	{name: "format.bytes", params: "number", result: "string", locale: "invariant"},
	{name: "format.percent", params: "number,string", result: "string", locale: "explicit-arg"},
	{name: "format.date", params: "string,string,string", result: "string", locale: "explicit-arg", timezone: "explicit-arg"},

	{name: "validate.isEmail", params: "string", result: "boolean"},
	{name: "validate.isURL", params: "string", result: "boolean"},
	{name: "validate.isUUID", params: "string", result: "boolean"},
	{name: "validate.isIP", params: "string", result: "boolean"},
	{name: "validate.isNumeric", params: "string", result: "boolean"},
	{name: "validate.isAlpha", params: "string", result: "boolean"},
	{name: "validate.isAlphaNum", params: "string", result: "boolean"},
	{name: "validate.isHexColor", params: "string", result: "boolean"},
}

// BuiltinFunctions is the canonical builtin registry (77 entries).
var BuiltinFunctions = func() []BuiltinFunctionSpec {
	out := make([]BuiltinFunctionSpec, 0, len(builtinRows))
	for _, row := range builtinRows {
		spec := BuiltinFunctionSpec{
			Name:          row.name,
			Namespace:     rowNamespace(row.name),
			Params:        row.params,
			Result:        row.result,
			Deterministic: true,
			Platforms:     append([]string(nil), allPlatforms...),
			Timezone:      row.timezone,
			Locale:        row.locale,
		}
		if row.deterministic != nil {
			spec.Deterministic = *row.deterministic
		}
		out = append(out, spec)
	}
	return out
}()

var builtinLookup = func() map[string]BuiltinFunctionSpec {
	out := make(map[string]BuiltinFunctionSpec, len(BuiltinFunctions))
	for _, spec := range BuiltinFunctions {
		out[spec.Name] = spec
	}
	return out
}()

// BuiltinFunctionNames is the set of all builtin names.
var BuiltinFunctionNames = func() map[string]bool {
	out := make(map[string]bool, len(builtinLookup))
	for name := range builtinLookup {
		out[name] = true
	}
	return out
}()

// IsBuiltinFunction reports whether name is a known builtin.
func IsBuiltinFunction(name any) (string, bool) {
	text, ok := name.(string)
	if !ok {
		return "", false
	}
	_, found := builtinLookup[text]
	return text, found
}

// GetBuiltinFunction returns the builtin spec when present.
func GetBuiltinFunction(name any) (BuiltinFunctionSpec, bool) {
	text, ok := name.(string)
	if !ok {
		return BuiltinFunctionSpec{}, false
	}
	spec, found := builtinLookup[text]
	return spec, found
}
