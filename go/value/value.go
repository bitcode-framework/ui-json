// Package value implements CompiledValue and value-or-expression compilation,
// mirroring src/compiler/value.ts.
package value

import (
	"regexp"
	"strings"

	"github.com/bitcode-framework/ui-json/go/expressions"
)

// CompiledValue kinds.
const (
	KindLiteral = "literal"
	KindExpr    = "expr"
	KindBind    = "bind"
	KindObject  = "object"
	KindArray   = "array"
)

// CompiledValue mirrors CompiledValue in src/compiler/value.ts.
type CompiledValue struct {
	Kind   string
	Value  any // literal value for KindLiteral
	AST    any // canonical AST for KindExpr
	Path   string
	Object map[string]*CompiledValue
	Items  []*CompiledValue
}

// CompileValueResult mirrors CompileValueResult.
type CompileValueResult struct {
	Value       *CompiledValue
	Diagnostics []expressions.Diagnostic
}

// CanonicalExpressionResult mirrors CanonicalExpressionResult.
type CanonicalExpressionResult struct {
	AST         any
	Diagnostics []expressions.Diagnostic
}

// CanonicalizeOptions mirrors CanonicalizeOptions.
type CanonicalizeOptions struct {
	AllowedFunctions map[string]bool
}

var (
	WrapperKeysOrder = []string{"$expr", "$bind", "$literal"}
	bindPathRe       = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[[^\]]+\])*$`)
	unknownFnRe      = regexp.MustCompile(`^Unknown function '([^']+)'\.$`)
)

// IsValueWrapper mirrors isValueWrapper.
func IsValueWrapper(raw any) bool {
	record, ok := raw.(map[string]any)
	if !ok {
		return false
	}
	for _, key := range WrapperKeysOrder {
		if _, ok := record[key]; ok {
			return true
		}
	}
	return false
}

// WrapperKeys mirrors wrapperKeys.
func WrapperKeys(record map[string]any) []string {
	out := []string{}
	for _, key := range WrapperKeysOrder {
		if _, ok := record[key]; ok {
			out = append(out, key)
		}
	}
	return out
}

// IsJSONValue mirrors isJsonValue in src/compiler/value.ts.
func IsJSONValue(value any) bool {
	return expressions.IsJSONValue(value)
}

// CloneJSON mirrors cloneJson in src/compiler/value.ts.
func CloneJSON(value any) any {
	return expressions.CloneJSON(value)
}

func filterAllowedFunctions(errorsList []*expressions.ExpressionError, allowedFunctions map[string]bool) []*expressions.ExpressionError {
	if len(allowedFunctions) == 0 {
		out := make([]*expressions.ExpressionError, len(errorsList))
		copy(out, errorsList)
		return out
	}
	out := []*expressions.ExpressionError{}
	for _, issue := range errorsList {
		if issue.Code != "EXPR_CALL_UNKNOWN_FN" {
			out = append(out, issue)
			continue
		}
		match := unknownFnRe.FindStringSubmatch(issue.Message)
		if match == nil || !allowedFunctions[match[1]] {
			out = append(out, issue)
		}
	}
	return out
}

// CanonicalizeExpression mirrors canonicalizeExpression in src/compiler/value.ts.
func CanonicalizeExpression(raw any, path string, options *CanonicalizeOptions) CanonicalExpressionResult {
	diagnostics := []expressions.Diagnostic{}
	var allowed map[string]bool
	if options != nil {
		allowed = options.AllowedFunctions
	}
	if text, ok := raw.(string); ok {
		ast, err := expressions.ParseExpressionText(text, nil)
		if err != nil {
			if exprErr, ok := expressions.IsExpressionError(err); ok {
				diagnostics = append(diagnostics, expressions.ExpressionErrorToDiagnostic(exprErr, &expressions.DiagnosticLiftOptions{Path: path}))
			} else {
				diagnostics = append(diagnostics, expressions.MakeDiagnostic("EXPR_TEXT_SYNTAX", path, err.Error()))
			}
			return CanonicalExpressionResult{AST: nil, Diagnostics: diagnostics}
		}
		validation := expressions.ValidateExpression(ast, nil)
		if !validation.Valid {
			remaining := filterAllowedFunctions(validation.Errors, allowed)
			if len(remaining) > 0 {
				for _, issue := range remaining {
					diagnostics = append(diagnostics, expressions.ExpressionErrorToDiagnostic(issue, &expressions.DiagnosticLiftOptions{Path: path}))
				}
				return CanonicalExpressionResult{AST: nil, Diagnostics: diagnostics}
			}
		}
		return CanonicalExpressionResult{AST: ast, Diagnostics: diagnostics}
	}
	if _, ok := raw.(map[string]any); ok {
		validation := expressions.ValidateExpression(raw, nil)
		if !validation.Valid {
			remaining := filterAllowedFunctions(validation.Errors, allowed)
			if len(remaining) > 0 {
				for _, issue := range remaining {
					diagnostics = append(diagnostics, expressions.ExpressionErrorToDiagnostic(issue, &expressions.DiagnosticLiftOptions{Path: path}))
				}
				return CanonicalExpressionResult{AST: nil, Diagnostics: diagnostics}
			}
		}
		return CanonicalExpressionResult{AST: raw, Diagnostics: diagnostics}
	}
	diagnostics = append(diagnostics, expressions.MakeDiagnostic("UI_SCHEMA_INVALID", path, "Expression must be expression text or a canonical AST."))
	return CanonicalExpressionResult{AST: nil, Diagnostics: diagnostics}
}

// CompileValue mirrors compileValue in src/compiler/value.ts.
func CompileValue(raw any, path string, options *CanonicalizeOptions) CompileValueResult {
	diagnostics := []expressions.Diagnostic{}
	fail := func() *CompiledValue { return &CompiledValue{Kind: KindLiteral, Value: nil} }
	if record, ok := raw.(map[string]any); ok && IsValueWrapper(record) {
		keys := WrapperKeys(record)
		if len(keys) > 1 {
			diagnostics = append(diagnostics, expressions.MakeDiagnostic("UI_VALUE_WRAPPER_CONFLICT", path, "Value wrapper declares multiple kinds ("+strings.Join(keys, ", ")+")."))
			return CompileValueResult{Value: fail(), Diagnostics: diagnostics}
		}
		allowed := map[string]bool{"$expr": true, "$bind": true, "$literal": true}
		for _, key := range sortedKeys(record) {
			if !allowed[key] {
				diagnostics = append(diagnostics, expressions.MakeDiagnostic("UI_UNKNOWN_FIELD", path+"."+key, "Unknown value wrapper field '"+key+"'."))
			}
		}
		if exprRaw, ok := record["$expr"]; ok {
			compiled := CanonicalizeExpression(exprRaw, path+".$expr", options)
			diagnostics = append(diagnostics, compiled.Diagnostics...)
			if compiled.AST == nil {
				return CompileValueResult{Value: fail(), Diagnostics: diagnostics}
			}
			return CompileValueResult{Value: &CompiledValue{Kind: KindExpr, AST: compiled.AST}, Diagnostics: diagnostics}
		}
		if bindRaw, ok := record["$bind"]; ok {
			bind, bindOk := bindRaw.(string)
			if !bindOk || !bindPathRe.MatchString(bind) {
				diagnostics = append(diagnostics, expressions.MakeDiagnostic("UI_BIND_INVALID", path+".$bind", "Binding must be a writable path string."))
				return CompileValueResult{Value: fail(), Diagnostics: diagnostics}
			}
			return CompileValueResult{Value: &CompiledValue{Kind: KindBind, Path: bind}, Diagnostics: diagnostics}
		}
		literal := record["$literal"]
		if !IsJSONValue(literal) {
			diagnostics = append(diagnostics, expressions.MakeDiagnostic("UI_SCHEMA_INVALID", path+".$literal", "$literal must be a JSON value."))
			return CompileValueResult{Value: fail(), Diagnostics: diagnostics}
		}
		return CompileValueResult{Value: &CompiledValue{Kind: KindLiteral, Value: CloneJSON(literal)}, Diagnostics: diagnostics}
	}
	if items, ok := raw.([]any); ok {
		out := make([]*CompiledValue, 0, len(items))
		for index, item := range items {
			compiled := CompileValue(item, path+"["+itoa(index)+"]", options)
			diagnostics = append(diagnostics, compiled.Diagnostics...)
			out = append(out, compiled.Value)
		}
		return CompileValueResult{Value: &CompiledValue{Kind: KindArray, Items: out}, Diagnostics: diagnostics}
	}
	if record, ok := raw.(map[string]any); ok {
		entries := map[string]*CompiledValue{}
		for _, key := range sortedKeys(record) {
			compiled := CompileValue(record[key], path+"."+key, options)
			diagnostics = append(diagnostics, compiled.Diagnostics...)
			entries[key] = compiled.Value
		}
		return CompileValueResult{Value: &CompiledValue{Kind: KindObject, Object: entries}, Diagnostics: diagnostics}
	}
	if !IsJSONValue(raw) {
		diagnostics = append(diagnostics, expressions.MakeDiagnostic("UI_SCHEMA_INVALID", path, "Value must be a JSON value or a value wrapper."))
		return CompileValueResult{Value: fail(), Diagnostics: diagnostics}
	}
	return CompileValueResult{Value: &CompiledValue{Kind: KindLiteral, Value: raw}, Diagnostics: diagnostics}
}

func itoa(i int) string {
	if i == 0 {
		return "0"
	}
	neg := i < 0
	if neg {
		i = -i
	}
	buf := [20]byte{}
	pos := len(buf)
	for i > 0 {
		pos--
		buf[pos] = byte('0' + i%10)
		i /= 10
	}
	if neg {
		pos--
		buf[pos] = '-'
	}
	return string(buf[pos:])
}

func sortedKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	// insertion sort in UTF-16 code-unit order (JS Array.prototype.sort)
	for i := 1; i < len(keys); i++ {
		for j := i; j > 0 && expressions.CompareUTF16(keys[j], keys[j-1]) < 0; j-- {
			keys[j], keys[j-1] = keys[j-1], keys[j]
		}
	}
	return keys
}
