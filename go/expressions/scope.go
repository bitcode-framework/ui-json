package expressions

// ScopeRoots are the 6 scope roots.
var ScopeRoots = map[string]bool{
	"values": true, "meta": true, "data": true, "services": true, "permissions": true, "args": true,
}

// SigilRoots are the 3 path sigils.
var SigilRoots = map[string]bool{
	"$self": true, "$parent": true, "$root": true,
}

// IsScopeRoot reports whether value is a scope root.
func IsScopeRoot(value string) bool {
	return ScopeRoots[value]
}

// IsSigilRoot reports whether value is a sigil root.
func IsSigilRoot(value string) bool {
	return SigilRoots[value]
}

// NormalizedScope mirrors NormalizedScope in src/expressions/scope.ts.
type NormalizedScope struct {
	Values          map[string]any
	Meta            map[string]any
	Data            map[string]any
	Services        map[string]any
	Permissions     *PermissionSnapshot
	PermissionsView map[string]any
	Args            map[string]any
}

// NormalizeScope mirrors normalizeScope.
func NormalizeScope(scope *ExpressionScope) NormalizedScope {
	var source ExpressionScope
	if scope != nil {
		source = *scope
	}
	values := source.Values
	if values == nil {
		values = map[string]any{}
	}
	meta := source.Meta
	if meta == nil {
		meta = map[string]any{}
	}
	data := source.Data
	if data == nil {
		data = map[string]any{}
	}
	services := source.Services
	if services == nil {
		services = map[string]any{}
	}
	args := source.Args
	if args == nil {
		args = map[string]any{}
	}
	return NormalizedScope{
		Values:          values,
		Meta:            meta,
		Data:            data,
		Services:        services,
		Permissions:     source.Permissions,
		PermissionsView: source.Permissions.View(),
		Args:            args,
	}
}

// ScopeRootValue returns the value for a scope root.
func ScopeRootValue(root string, scope NormalizedScope) map[string]any {
	switch root {
	case "values":
		return scope.Values
	case "meta":
		return scope.Meta
	case "data":
		return scope.Data
	case "services":
		return scope.Services
	case "permissions":
		return scope.PermissionsView
	case "args":
		return scope.Args
	}
	return map[string]any{}
}

// SigilLookupResult mirrors SigilLookupResult.
type SigilLookupResult struct {
	Found bool
	Value any
}

// LookupSigil mirrors lookupSigil: nested bindings first, then scope sigils.
func LookupSigil(sigil string, scope *ExpressionScope, nested NestedBindings) SigilLookupResult {
	if nested != nil {
		if value, ok := nested[sigil]; ok {
			// Map presence means defined (nil is JSON null, not undefined).
			return SigilLookupResult{Found: true, Value: value}
		}
	}
	if scope != nil && scope.Sigils != nil {
		if value, ok := scope.Sigils[sigil]; ok {
			return SigilLookupResult{Found: true, Value: value}
		}
	}
	return SigilLookupResult{Found: false}
}
