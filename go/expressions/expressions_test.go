package expressions_test

import (
	"strings"
	"testing"

	"github.com/bitcode-framework/ui-json/go/expressions"
)

func literal(value any) map[string]any {
	return map[string]any{"kind": "literal", "value": value}
}

func pathExpr(path string) map[string]any {
	return map[string]any{"kind": "path", "path": path}
}

func opExpr(op string, args ...any) map[string]any {
	return map[string]any{"kind": "op", "op": op, "args": args}
}

func callExpr(fn string, args ...any) map[string]any {
	return map[string]any{"kind": "call", "fn": fn, "args": args}
}

func parseText(t *testing.T, text string) any {
	t.Helper()
	ast, err := expressions.ParseExpressionText(text, nil)
	if err != nil {
		t.Fatalf("ParseExpressionText(%q) failed: %v", text, err)
	}
	return ast
}

func evalText(t *testing.T, text string, scope *expressions.ExpressionScope, host *expressions.EvaluateHost) (any, error) {
	t.Helper()
	ast := parseText(t, text)
	return expressions.EvaluateExpression(ast, scope, host)
}

func requireErrorCode(t *testing.T, err error, code string) *expressions.ExpressionError {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error %s, got nil", code)
	}
	exprErr, ok := expressions.IsExpressionError(err)
	if !ok {
		t.Fatalf("expected ExpressionError %s, got %T: %v", code, err, err)
	}
	if exprErr.Code != code {
		t.Fatalf("expected error code %s, got %s (%s)", code, exprErr.Code, exprErr.Message)
	}
	return exprErr
}

func TestParsePathValidAndMalformed(t *testing.T) {
	valid := []string{
		"values.user.name",
		"$self",
		"$parent[0].id",
		"data.items[$index].title",
		"args.value",
		"meta.locale",
		"services.api[2]",
		"permissions.superuser",
		"values[0][1]",
	}
	for _, path := range valid {
		result := expressions.ParsePath(path)
		if !result.OK {
			t.Errorf("ParsePath(%q) unexpectedly failed: %s", path, result.Message)
			continue
		}
		if expressions.CanonicalPath(result.Parsed) != path {
			t.Errorf("CanonicalPath(%q) = %q", path, expressions.CanonicalPath(result.Parsed))
		}
	}

	invalid := []struct {
		path    any
		message string
	}{
		{"", "must not be empty"},
		{123, "must be a string"},
		{"foo.bar", "Unknown path root"},
		{"$index", "not a valid path root"},
		{"values..name", "Empty property segment"},
		{"values.", "Empty property segment"},
		{"values.1bad", "Invalid property segment"},
		{"values.__proto__", "Forbidden property segment"},
		{"values.constructor", "Forbidden property segment"},
		{"values.prototype", "Forbidden property segment"},
		{"values[", "Unterminated index accessor"},
		{"values[]", "Empty index accessor"},
		{"values[-1]", "Invalid index"},
		{"values[1.5]", "Invalid index"},
		{"values['x']", "Invalid index"},
		{"values[9007199254740992]", "Invalid index"},
	}
	for _, item := range invalid {
		result := expressions.ParsePath(item.path)
		if result.OK {
			t.Errorf("ParsePath(%v) unexpectedly succeeded", item.path)
			continue
		}
		if !strings.Contains(result.Message, item.message) {
			t.Errorf("ParsePath(%v) message %q does not contain %q", item.path, result.Message, item.message)
		}
	}
}

func TestPrototypePollutionSegmentsRejected(t *testing.T) {
	for _, path := range []string{"values.__proto__", "values.constructor", "values.prototype", "data.a.__proto__"} {
		_, err := expressions.ParseExpressionText(path, nil)
		requireErrorCode(t, err, "EXPR_PATH_MALFORMED")

		_, err = expressions.EvaluateExpression(pathExpr(path), &expressions.ExpressionScope{
			Values: map[string]any{"__proto__": map[string]any{"polluted": true}},
			Data:   map[string]any{"a": map[string]any{"__proto__": true}},
		}, nil)
		requireErrorCode(t, err, "EXPR_PATH_MALFORMED")

		validation := expressions.ValidateExpression(pathExpr(path), nil)
		if validation.Valid {
			t.Fatalf("ValidateExpression accepted forbidden path %q", path)
		}
		if len(validation.Errors) == 0 || validation.Errors[0].Code != "EXPR_PATH_MALFORMED" {
			t.Fatalf("expected EXPR_PATH_MALFORMED for %q, got %#v", path, validation.Errors)
		}
	}
}

func TestPermissionDeniedAndOptionalPaths(t *testing.T) {
	allowedValues := []string{"name"}
	allowedData := []string{"allowed"}
	allowedServices := []string{}
	scope := &expressions.ExpressionScope{
		Values:   map[string]any{"name": "Ada", "secret": "shh"},
		Data:     map[string]any{"allowed": float64(1), "hidden": float64(2)},
		Services: map[string]any{"api": map[string]any{}},
		Permissions: &expressions.PermissionSnapshot{
			AllowedValueFields: &allowedValues,
			AllowedDataKeys:    &allowedData,
			AllowedServices:    &allowedServices,
		},
	}

	value, err := evalText(t, "values.name", scope, nil)
	if err != nil || value != "Ada" {
		t.Fatalf("values.name = %#v, %v", value, err)
	}
	value, err = evalText(t, "data.allowed", scope, nil)
	if err != nil || value != float64(1) {
		t.Fatalf("data.allowed = %#v, %v", value, err)
	}

	_, err = evalText(t, "values.secret", scope, nil)
	exprErr := requireErrorCode(t, err, "EXPR_PATH_UNAUTHORIZED")
	if exprErr.Path != "values.secret" {
		t.Fatalf("unauthorized path = %q, want values.secret", exprErr.Path)
	}
	if expressions.DenyReasonForRoot("values") != "unauthorized-field" {
		t.Fatal("values must deny with unauthorized-field")
	}

	_, err = evalText(t, "data.hidden", scope, nil)
	requireErrorCode(t, err, "EXPR_PATH_UNAUTHORIZED")

	_, err = evalText(t, "services.api", scope, nil)
	requireErrorCode(t, err, "EXPR_PATH_UNAUTHORIZED")
	if expressions.DenyReasonForRoot("services") != "unauthorized-service" {
		t.Fatal("services must deny with unauthorized-service")
	}

	optionalAST := map[string]any{"kind": "path", "path": "values.secret", "optional": true}
	_, err = expressions.EvaluateExpression(optionalAST, scope, nil)
	requireErrorCode(t, err, "EXPR_PATH_UNAUTHORIZED")

	openScope := &expressions.ExpressionScope{Values: map[string]any{"name": "Ada"}}
	missingOptional := map[string]any{"kind": "path", "path": "values.missing", "optional": true}
	value, err = expressions.EvaluateExpression(missingOptional, openScope, nil)
	if err != nil || value != nil {
		t.Fatalf("optional missing path = %#v, %v; want nil, nil", value, err)
	}

	_, err = evalText(t, "values.missing", openScope, nil)
	requireErrorCode(t, err, "EXPR_PATH_MISSING")

	superScope := *scope
	superScope.Permissions = &expressions.PermissionSnapshot{Superuser: true, HasSuperuser: true}
	value, err = evalText(t, "values.secret", &superScope, nil)
	if err != nil || value != "shh" {
		t.Fatalf("superuser values.secret = %#v, %v", value, err)
	}
}

func TestOperatorArityTypeAndDivZero(t *testing.T) {
	validation := expressions.ValidateExpression(opExpr("add", literal(float64(1))), nil)
	if validation.Valid || len(validation.Errors) == 0 || validation.Errors[0].Code != "EXPR_OP_ARITY" {
		t.Fatalf("expected EXPR_OP_ARITY, got %#v", validation.Errors)
	}

	validation = expressions.ValidateExpression(opExpr("not", literal(true), literal(false)), nil)
	if validation.Valid || len(validation.Errors) == 0 || validation.Errors[0].Code != "EXPR_OP_ARITY" {
		t.Fatalf("expected EXPR_OP_ARITY for not, got %#v", validation.Errors)
	}

	scope := &expressions.ExpressionScope{Values: map[string]any{"a": "text", "n": float64(4)}}
	_, err := evalText(t, "values.a + 1", scope, nil)
	requireErrorCode(t, err, "EXPR_OP_TYPE")

	_, err = evalText(t, "values.a > 1", scope, nil)
	requireErrorCode(t, err, "EXPR_OP_TYPE")

	_, err = evalText(t, "1 && true", scope, nil)
	requireErrorCode(t, err, "EXPR_OP_TYPE")

	_, err = expressions.EvaluateExpression(opExpr("not", literal(float64(1))), scope, nil)
	requireErrorCode(t, err, "EXPR_OP_TYPE")

	_, err = expressions.EvaluateExpression(opExpr("eq", literal(nil), literal(float64(1))), scope, nil)
	requireErrorCode(t, err, "EXPR_OP_TYPE")

	_, err = evalText(t, "10 / 0", scope, nil)
	requireErrorCode(t, err, "EXPR_OP_DIV_ZERO")
	_, err = evalText(t, "10 % 0", scope, nil)
	requireErrorCode(t, err, "EXPR_OP_DIV_ZERO")

	_, err = evalText(t, "sum(1)", scope, nil)
	requireErrorCode(t, err, "EXPR_OP_TYPE")

	value, err := evalText(t, "1 + 2 * 3 - 4", scope, nil)
	if err != nil || value != float64(3) {
		t.Fatalf("arithmetic = %#v, %v; want 3", value, err)
	}
	value, err = evalText(t, "values.n > 1 && values.n < 10", scope, nil)
	if err != nil || value != true {
		t.Fatalf("comparison = %#v, %v; want true", value, err)
	}
	value, err = evalText(t, "coalesce(values.missing, values.n)", scope, nil)
	if err == nil {
		t.Fatalf("coalesce with missing path should fail loud, got %#v", value)
	}
	requireErrorCode(t, err, "EXPR_PATH_MISSING")
}

func TestBuiltinErrorsAndLambdas(t *testing.T) {
	scope := &expressions.ExpressionScope{
		Data: map[string]any{"nums": []any{float64(1), float64(2), float64(3)}},
		Args: map[string]any{"fn": float64(42)},
	}

	_, err := evalText(t, "math.abs(\"x\")", scope, nil)
	requireErrorCode(t, err, "EXPR_CALL_ARG_TYPE")

	_, err = evalText(t, "array.map(1, x => x)", scope, nil)
	requireErrorCode(t, err, "EXPR_CALL_ARG_TYPE")

	_, err = evalText(t, "array.map(data.nums, args.fn)", scope, nil)
	requireErrorCode(t, err, "EXPR_CALL_ARG_TYPE")

	_, err = evalText(t, "does.not.exist(1)", scope, nil)
	requireErrorCode(t, err, "EXPR_CALL_UNKNOWN_FN")

	value, err := evalText(t, "array.map(data.nums, x => x * 2)", scope, nil)
	if err != nil {
		t.Fatalf("array.map failed: %v", err)
	}
	items, ok := value.([]any)
	if !ok || len(items) != 3 || items[0] != float64(2) || items[1] != float64(4) || items[2] != float64(6) {
		t.Fatalf("array.map = %#v", value)
	}

	value, err = evalText(t, "array.filter(data.nums, x => x > 1)", scope, nil)
	if err != nil {
		t.Fatalf("array.filter failed: %v", err)
	}
	items, _ = value.([]any)
	if len(items) != 2 || items[0] != float64(2) || items[1] != float64(3) {
		t.Fatalf("array.filter = %#v", value)
	}

	value, err = evalText(t, "array.reduce(data.nums, (acc, x) => acc + x, 10)", scope, nil)
	if err != nil || value != float64(16) {
		t.Fatalf("array.reduce = %#v, %v; want 16", value, err)
	}
}

func TestValidateExpressionNegativeCases(t *testing.T) {
	cases := []struct {
		name string
		expr any
		code string
	}{
		{"missing kind", map[string]any{"value": 1}, "EXPR_NODE_INVALID"},
		{"unknown kind", map[string]any{"kind": "loop"}, "EXPR_NODE_INVALID"},
		{"unknown field", map[string]any{"kind": "literal", "value": 1, "extra": true}, "EXPR_NODE_INVALID"},
		{"non-primitive literal", literal(map[string]any{"a": 1}), "EXPR_LITERAL_INVALID"},
		{"malformed path", pathExpr("values..x"), "EXPR_PATH_MALFORMED"},
		{"protected path", pathExpr("values.__proto__"), "EXPR_PATH_MALFORMED"},
		{"unknown operator", opExpr("power", literal(float64(1)), literal(float64(2))), "EXPR_OP_ARITY"},
		{"unknown fn", callExpr("math.nope", literal(float64(1))), "EXPR_CALL_UNKNOWN_FN"},
		{"forbidden fn", callExpr("eval", literal("1")), "EXPR_CALL_UNKNOWN_FN"},
		{"bad optional", map[string]any{"kind": "path", "path": "values.a", "optional": "yes"}, "EXPR_NODE_INVALID"},
	}
	for _, tc := range cases {
		result := expressions.ValidateExpression(tc.expr, nil)
		if result.Valid {
			t.Errorf("%s: expected invalid expression", tc.name)
			continue
		}
		found := false
		for _, err := range result.Errors {
			if err.Code == tc.code {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("%s: expected error code %s, got %#v", tc.name, tc.code, result.Errors)
		}
	}

	platform := expressions.ValidateExpression(callExpr("native.camera", literal("front")), &expressions.ValidateExpressionOptions{
		PlatformFunctions: []string{"native.camera"},
	})
	if platform.Valid || len(platform.Errors) == 0 || platform.Errors[0].Code != "EXPR_CALL_FN_PLATFORM" {
		t.Fatalf("expected EXPR_CALL_FN_PLATFORM, got %#v", platform.Errors)
	}

	deep := literal(true)
	for i := 0; i < expressions.ExprMaxDepth+2; i++ {
		deep = opExpr("not", deep)
	}
	deepResult := expressions.ValidateExpression(deep, nil)
	if deepResult.Valid || len(deepResult.Errors) == 0 || deepResult.Errors[0].Code != "EXPR_DEPTH_EXCEEDED" {
		t.Fatalf("expected EXPR_DEPTH_EXCEEDED, got %#v", deepResult.Errors)
	}

	_, err := expressions.ParseExpression("{not json", nil)
	requireErrorCode(t, err, "EXPR_NODE_INVALID")
}

func TestTextParserSyntaxLimitsAndCanonicalSugar(t *testing.T) {
	syntaxErrors := []string{
		"",
		"1 +",
		"(1 + 2",
		"values.x @ 1",
		"while",
		"array.map(data.x, x =>)",
		"\"unterminated",
	}
	for _, text := range syntaxErrors {
		_, err := expressions.ParseExpressionText(text, nil)
		if err == nil {
			t.Errorf("ParseExpressionText(%q) expected error", text)
			continue
		}
		exprErr, ok := expressions.IsExpressionError(err)
		if !ok || (exprErr.Code != "EXPR_TEXT_SYNTAX" && exprErr.Code != "EXPR_PATH_MALFORMED") {
			t.Errorf("ParseExpressionText(%q) error = %#v", text, err)
		}
	}

	_, err := expressions.ParseExpressionText("array.map(data.groups, g => array.map(g.vals, v => array.map(v, w => w)))", nil)
	requireErrorCode(t, err, "EXPR_TEXT_LAMBDA_DEPTH")

	max3 := float64(3)
	_, err = expressions.ParseExpressionText("\"😀\"", &expressions.ParseExpressionTextOptions{MaxLength: &max3})
	requireErrorCode(t, err, "EXPR_TEXT_TOO_LONG")
	max4 := float64(4)
	if _, err := expressions.ParseExpressionText("\"😀\"", &expressions.ParseExpressionTextOptions{MaxLength: &max4}); err != nil {
		t.Fatalf("astral string of exactly 4 UTF-16 code units rejected: %v", err)
	}

	if expressions.UTF16Len("😀a") != 3 {
		t.Fatalf("UTF16Len = %d, want 3", expressions.UTF16Len("😀a"))
	}
	if expressions.UTF16Slice("😀a", 0, 2) != "😀" {
		t.Fatalf("UTF16Slice = %q", expressions.UTF16Slice("😀a", 0, 2))
	}

	scope := &expressions.ExpressionScope{Data: map[string]any{"text": "😀"}}
	value, err := evalText(t, "string.length(data.text)", scope, nil)
	if err != nil || value != float64(2) {
		t.Fatalf("string.length(astral) = %#v, %v; want 2", value, err)
	}
	value, err = evalText(t, "string.substring(data.text, 0, 2)", scope, nil)
	if err != nil || value != "😀" {
		t.Fatalf("string.substring(astral) = %#v, %v", value, err)
	}

	value, err = evalText(t, "values.x != null", &expressions.ExpressionScope{Values: map[string]any{"x": "a"}}, nil)
	if err != nil || value != true {
		t.Fatalf("x != null = %#v, %v", value, err)
	}
	value, err = evalText(t, "data.a?.b ?? 7", &expressions.ExpressionScope{Data: map[string]any{}}, nil)
	if err != nil || value != float64(7) {
		t.Fatalf("optional coalesce = %#v, %v", value, err)
	}

	ast := parseText(t, "-0")
	if !expressions.DeepEqual(ast, literal(float64(0))) {
		t.Fatalf("-0 canonical AST = %#v", ast)
	}
	serialized, err := expressions.SerializeExpression(ast, nil)
	if err != nil || serialized != "{\"kind\":\"literal\",\"value\":0}" {
		t.Fatalf("serialize -0 = %q, %v", serialized, err)
	}
}

func TestCanonicalJSONUsesUTF16KeyOrder(t *testing.T) {
	// U+1F600 (surrogate pair D83D DE00) sorts before U+FFFD in UTF-16 code
	// units, unlike Unicode code point / UTF-8 byte order.
	if expressions.CompareUTF16("😀", "\uFFFD") >= 0 {
		t.Fatal("UTF-16 compare must put astral surrogate pair before U+FFFD")
	}
	canonical := expressions.CanonicalJSON(map[string]any{
		"\uFFFD": float64(1),
		"😀":      float64(2),
		"a":      float64(3),
	})
	want := "{\"a\":3,\"😀\":2,\"\uFFFD\":1}"
	if canonical != want {
		t.Fatalf("CanonicalJSON = %q, want %q", canonical, want)
	}
	if expressions.HashContent(map[string]any{"b": float64(1), "a": float64(2)}) !=
		expressions.HashContent(map[string]any{"a": float64(2), "b": float64(1)}) {
		t.Fatal("HashContent must be independent of map insertion order")
	}
}
