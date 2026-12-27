package expressions

var expressionNodeKinds = map[string]bool{
	"literal": true,
	"path":    true,
	"op":      true,
	"call":    true,
	"if":      true,
}

var nodeFields = map[string]map[string]bool{
	"literal": {"kind": true, "value": true},
	"path":    {"kind": true, "path": true, "optional": true},
	"op":      {"kind": true, "op": true, "args": true},
	"call":    {"kind": true, "fn": true, "args": true},
	"if":      {"kind": true, "test": true, "then": true, "else": true},
}

// IsExpressionKind reports whether value is one of the 5 canonical expression node kinds.
func IsExpressionKind(value any) (string, bool) {
	kind, ok := value.(string)
	if !ok || !expressionNodeKinds[kind] {
		return "", false
	}
	return kind, true
}

// IsExpressionNode reports whether value is a plain object with a valid expression kind.
func IsExpressionNode(value any) bool {
	record, ok := value.(map[string]any)
	if !ok {
		return false
	}
	_, ok = IsExpressionKind(record["kind"])
	return ok
}

// GetUnknownNodeFields returns node keys not allowed for kind.
func GetUnknownNodeFields(node map[string]any, kind string) []string {
	allowed := nodeFields[kind]
	var unknown []string
	for key := range node {
		if allowed == nil || !allowed[key] {
			unknown = append(unknown, key)
		}
	}
	return unknown
}

// IsLiteralPrimitive mirrors isLiteralPrimitive: null | string | boolean | finite number.
func IsLiteralPrimitive(value any) bool {
	if value == nil {
		return true
	}
	switch value.(type) {
	case string, bool:
		return true
	}
	_, ok := isFiniteNumber(value)
	return ok
}
