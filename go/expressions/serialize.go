package expressions

import (
	"encoding/json"
	"strings"
)

func canonicalizeExpressionString(value any) string {
	record, ok := value.(map[string]any)
	if !ok {
		return JSONStringify(value)
	}
	kind, _ := record["kind"].(string)
	switch kind {
	case "literal":
		return "{\"kind\":\"literal\",\"value\":" + JSONStringify(record["value"]) + "}"
	case "path":
		out := "{\"kind\":\"path\",\"path\":" + JSONStringify(record["path"])
		if optional, has := record["optional"]; has {
			out += ",\"optional\":" + JSONStringify(optional)
		}
		return out + "}"
	case "op":
		return "{\"kind\":\"op\",\"op\":" + JSONStringify(record["op"]) + ",\"args\":" + canonicalizeArgs(record["args"]) + "}"
	case "call":
		return "{\"kind\":\"call\",\"fn\":" + JSONStringify(record["fn"]) + ",\"args\":" + canonicalizeArgs(record["args"]) + "}"
	case "if":
		return "{\"kind\":\"if\",\"test\":" + canonicalizeExpressionString(record["test"]) +
			",\"then\":" + canonicalizeExpressionString(record["then"]) +
			",\"else\":" + canonicalizeExpressionString(record["else"]) + "}"
	default:
		return JSONStringify(value)
	}
}

func canonicalizeArgs(args any) string {
	arr, ok := args.([]any)
	if !ok {
		return JSONStringify(args)
	}
	parts := make([]string, len(arr))
	for i, arg := range arr {
		parts[i] = canonicalizeExpressionString(arg)
	}
	return "[" + strings.Join(parts, ",") + "]"
}

// SerializeExpression mirrors serializeExpression in src/expressions/serialize.ts.
func SerializeExpression(expr any, options *ValidateExpressionOptions) (string, error) {
	result := ValidateExpression(expr, options)
	if !result.Valid {
		if len(result.Errors) > 0 {
			return "", result.Errors[0]
		}
		return "", ExprError("EXPR_NODE_INVALID", "Expression is invalid.", nil)
	}
	return canonicalizeExpressionString(expr), nil
}

// DeserializeExpression mirrors deserializeExpression.
func DeserializeExpression(value any, options *ValidateExpressionOptions) (any, error) {
	result := ValidateExpression(value, options)
	if !result.Valid {
		if len(result.Errors) > 0 {
			return nil, result.Errors[0]
		}
		return nil, ExprError("EXPR_NODE_INVALID", "Expression is invalid.", nil)
	}
	if !IsExpressionNode(value) {
		return nil, ExprError("EXPR_NODE_INVALID", "Expression is invalid.", nil)
	}
	return value, nil
}

// ParseExpression mirrors parseExpression.
func ParseExpression(text string, options *ValidateExpressionOptions) (any, error) {
	var parsed any
	if err := json.Unmarshal([]byte(text), &parsed); err != nil {
		return nil, ExprError("EXPR_NODE_INVALID", "Expression JSON is malformed: "+err.Error(), nil)
	}
	return DeserializeExpression(parsed, options)
}
