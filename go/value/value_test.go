package value_test

import (
	"testing"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/value"
)

func diagnosticCodes(diagnostics []expressions.Diagnostic) []string {
	out := make([]string, len(diagnostics))
	for i, diagnostic := range diagnostics {
		out[i] = diagnostic.Code
	}
	return out
}

func TestCompileValueKinds(t *testing.T) {
	if !value.IsValueWrapper(map[string]any{"$expr": "values.a"}) {
		t.Fatal("$expr must be a wrapper")
	}
	if value.IsValueWrapper(map[string]any{"a": 1}) {
		t.Fatal("plain object must not be a wrapper")
	}
	if value.IsValueWrapper(nil) || value.IsValueWrapper([]any{}) {
		t.Fatal("non-objects must not be wrappers")
	}

	literal := value.CompileValue("hello", "root.props.title", nil)
	if len(literal.Diagnostics) != 0 || literal.Value.Kind != value.KindLiteral || literal.Value.Value != "hello" {
		t.Fatalf("literal = %#v diags=%v", literal.Value, diagnosticCodes(literal.Diagnostics))
	}

	expr := value.CompileValue(map[string]any{"$expr": "values.count + 1"}, "root.props.count", nil)
	if len(expr.Diagnostics) != 0 || expr.Value.Kind != value.KindExpr || expr.Value.AST == nil {
		t.Fatalf("expr = %#v diags=%v", expr.Value, diagnosticCodes(expr.Diagnostics))
	}

	bind := value.CompileValue(map[string]any{"$bind": "values.name"}, "root.props.name", nil)
	if len(bind.Diagnostics) != 0 || bind.Value.Kind != value.KindBind || bind.Value.Path != "values.name" {
		t.Fatalf("bind = %#v diags=%v", bind.Value, diagnosticCodes(bind.Diagnostics))
	}

	explicitLiteral := value.CompileValue(map[string]any{"$literal": map[string]any{"x": float64(1)}}, "root.props.data", nil)
	if len(explicitLiteral.Diagnostics) != 0 || explicitLiteral.Value.Kind != value.KindLiteral {
		t.Fatalf("$literal = %#v diags=%v", explicitLiteral.Value, diagnosticCodes(explicitLiteral.Diagnostics))
	}

	object := value.CompileValue(map[string]any{"a": "x", "b": map[string]any{"$expr": "values.y"}}, "root.props", nil)
	if len(object.Diagnostics) != 0 || object.Value.Kind != value.KindObject || len(object.Value.Object) != 2 {
		t.Fatalf("object = %#v diags=%v", object.Value, diagnosticCodes(object.Diagnostics))
	}
	if object.Value.Object["a"].Kind != value.KindLiteral || object.Value.Object["b"].Kind != value.KindExpr {
		t.Fatalf("object entries = %#v", object.Value.Object)
	}

	array := value.CompileValue([]any{"x", map[string]any{"$bind": "values.z"}}, "root.props", nil)
	if len(array.Diagnostics) != 0 || array.Value.Kind != value.KindArray || len(array.Value.Items) != 2 {
		t.Fatalf("array = %#v diags=%v", array.Value, diagnosticCodes(array.Diagnostics))
	}
}

func TestCompileValueDiagnostics(t *testing.T) {
	conflict := value.CompileValue(map[string]any{"$expr": "values.a", "$bind": "values.b"}, "root.props.x", nil)
	if len(conflict.Diagnostics) == 0 || conflict.Diagnostics[0].Code != "UI_VALUE_WRAPPER_CONFLICT" {
		t.Fatalf("conflict diagnostics = %v", diagnosticCodes(conflict.Diagnostics))
	}
	if conflict.Value.Kind != value.KindLiteral || conflict.Value.Value != nil {
		t.Fatalf("conflict fallback = %#v", conflict.Value)
	}

	badBind := value.CompileValue(map[string]any{"$bind": "not a path"}, "root.props.x", nil)
	if len(badBind.Diagnostics) == 0 || badBind.Diagnostics[0].Code != "UI_BIND_INVALID" {
		t.Fatalf("bad bind diagnostics = %v", diagnosticCodes(badBind.Diagnostics))
	}

	unknownField := value.CompileValue(map[string]any{"$expr": "values.a", "bogus": true}, "root.props.x", nil)
	foundUnknown := false
	for _, diagnostic := range unknownField.Diagnostics {
		if diagnostic.Code == "UI_UNKNOWN_FIELD" && diagnostic.Path == "root.props.x.bogus" {
			foundUnknown = true
		}
	}
	if !foundUnknown {
		t.Fatalf("unknown field diagnostics = %v", diagnosticCodes(unknownField.Diagnostics))
	}

	badExpr := value.CompileValue(map[string]any{"$expr": "values.a +"}, "root.props.x", nil)
	if len(badExpr.Diagnostics) == 0 {
		t.Fatal("malformed expression must produce diagnostics")
	}
	if badExpr.Value.Kind != value.KindLiteral || badExpr.Value.Value != nil {
		t.Fatalf("bad expr fallback = %#v", badExpr.Value)
	}

	badLiteral := value.CompileValue(map[string]any{"$literal": func() {}}, "root.props.x", nil)
	if len(badLiteral.Diagnostics) == 0 || badLiteral.Diagnostics[0].Code != "UI_SCHEMA_INVALID" {
		t.Fatalf("bad literal diagnostics = %v", diagnosticCodes(badLiteral.Diagnostics))
	}

	badRaw := value.CompileValue(func() {}, "root.props.x", nil)
	if len(badRaw.Diagnostics) == 0 || badRaw.Diagnostics[0].Code != "UI_SCHEMA_INVALID" {
		t.Fatalf("bad raw diagnostics = %v", diagnosticCodes(badRaw.Diagnostics))
	}
}

func TestCanonicalizeExpressionAllowedFunctions(t *testing.T) {
	text := value.CanonicalizeExpression("custom.fn(values.a)", "root.props.x", nil)
	if text.AST != nil || len(text.Diagnostics) == 0 {
		t.Fatalf("unknown function must fail: ast=%v diags=%v", text.AST, diagnosticCodes(text.Diagnostics))
	}
	allowed := value.CanonicalizeExpression("custom.fn(values.a)", "root.props.x", &value.CanonicalizeOptions{
		AllowedFunctions: map[string]bool{"custom.fn": true},
	})
	if allowed.AST == nil || len(allowed.Diagnostics) != 0 {
		t.Fatalf("allowed function should pass: ast=%v diags=%v", allowed.AST, diagnosticCodes(allowed.Diagnostics))
	}

	astRaw := map[string]any{"kind": "literal", "value": float64(1)}
	fromAST := value.CanonicalizeExpression(astRaw, "root.props.y", nil)
	if fromAST.AST == nil || len(fromAST.Diagnostics) != 0 {
		t.Fatalf("AST canonicalization = %#v diags=%v", fromAST.AST, diagnosticCodes(fromAST.Diagnostics))
	}
	badRaw := value.CanonicalizeExpression(float64(3), "root.props.z", nil)
	if badRaw.AST != nil || len(badRaw.Diagnostics) == 0 || badRaw.Diagnostics[0].Code != "UI_SCHEMA_INVALID" {
		t.Fatalf("bad raw expression = %#v diags=%v", badRaw.AST, diagnosticCodes(badRaw.Diagnostics))
	}
}

func TestJSONHelpers(t *testing.T) {
	if !value.IsJSONValue(map[string]any{"a": []any{float64(1), "x", nil, true}}) {
		t.Fatal("valid JSON rejected")
	}
	source := map[string]any{"nested": map[string]any{"value": float64(1)}}
	cloned := value.CloneJSON(source)
	cloneMap := cloned.(map[string]any)
	cloneMap["nested"].(map[string]any)["value"] = float64(2)
	if source["nested"].(map[string]any)["value"] != float64(1) {
		t.Fatal("CloneJSON must deep clone")
	}
}
