package expressions_test

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
	"time"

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

func evalBuiltin(t *testing.T, fn string, args ...any) (any, error) {
	t.Helper()
	host := &expressions.EvaluateHost{
		Now:    func() any { return time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC) },
		Locale: "en",
	}
	return expressions.EvaluateExpression(callExpr(fn, args...), &expressions.ExpressionScope{}, host)
}

func TestBuiltinJSReferenceParity(t *testing.T) {
	cases := []struct {
		fn   string
		args []any
		want any
	}{
		{"math.round", []any{0.49999999999999994}, float64(0)},
		{"format.bytes", []any{0.049999999999999994}, "0 B"},
		{"string.upper", []any{"straße"}, "STRASSE"},
		{"string.upper", []any{"ﬁle"}, "FILE"},
		{"string.upper", []any{"ᾊ"}, "ἊΙ"},
		{"string.upper", []any{"ǰ"}, "J\u030c"},
		{"string.lower", []any{"İ"}, "i\u0307"},
		{"string.lower", []any{"ΟΣ"}, "ος"},
		{"string.lower", []any{"ΑΣ"}, "ας"},
		{"string.slugify", []any{"ﬁle"}, "file"},
		{"string.slugify", []any{"ﬃ"}, "ffi"},
		{"string.slugify", []any{"ＡＢＣ"}, "abc"},
		{"date.parse", []any{"2026-01-15"}, "2026-01-15T00:00:00.000Z"},
		{"date.toISO", []any{"2026-01-15"}, "2026-01-15T00:00:00.000Z"},
		{"date.fromISO", []any{"2026-01-15"}, "2026-01-15T00:00:00.000Z"},
		{"date.toUnix", []any{"2026-01-15"}, float64(1768435200)},
		{"date.format", []any{"2026-01-15T23:30:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "Europe/Berlin", "de"}, "2026-01-16 00:30 Freitag Januar Jan Fr"},
		{"date.format", []any{"2026-09-15T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "en-GB"}, "2026-09-15 12:00 Tuesday September Sept Tue"},
		{"date.format", []any{"2026-01-15T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "ja"}, "2026-01-15 12:00 木曜日 1月 1月 木"},
		{"date.format", []any{"2026-01-15T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "ru"}, "2026-01-15 12:00 четверг январь янв. чт"},
		{"date.format", []any{"2026-09-15T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "pt-BR"}, "2026-09-15 12:00 terça-feira setembro set. ter."},
		{"date.format", []any{"2026-09-15T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "zh-CN"}, "2026-09-15 12:00 星期二 九月 9月 周二"},
		{"date.format", []any{"2026-09-15T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "ar-SA"}, "2026-09-15 12:00 الثلاثاء سبتمبر سبتمبر الثلاثاء"},
		{"date.format", []any{"2026-01-15T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "fa-IR"}, "2026-01-15 12:00 پنجشنبه دی دی پنجشنبه"},
		{"date.format", []any{"2025-03-20T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "fa-IR"}, "2025-03-20 12:00 پنجشنبه اسفند اسفند پنجشنبه"},
		{"date.format", []any{"2025-03-21T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "fa-IR"}, "2025-03-21 12:00 جمعه فروردین فروردین جمعه"},
		{"date.format", []any{"2026-01-15T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "de-AT"}, "2026-01-15 12:00 Donnerstag Jänner Jän Do"},
		{"date.format", []any{"2026-09-15T12:00:00Z", "yyyy-MM-dd HH:mm EEEE MMMM MMM EEE", "UTC", "zz-ZZ"}, "2026-09-15 12:00 Tuesday September Sept Tue"},
		{"format.number", []any{1234567.891, "ar-SA"}, "١٬٢٣٤٬٥٦٧٫٨٩١"},
		{"format.number", []any{1234567.891, "en-IN"}, "12,34,567.891"},
		{"format.number", []any{1234567.891, "hi-IN"}, "12,34,567.891"},
		{"format.number", []any{1234567.891, "fa-IR"}, "۱٬۲۳۴٬۵۶۷٫۸۹۱"},
		{"format.number", []any{1234567.891, "es-ES"}, "1.234.567,891"},
		{"format.number", []any{1234567.891, "pl-PL"}, "1\u00a0234\u00a0567,891"},
		{"format.number", []any{1234567.891, "de-CH"}, "1'234'567.891"},
		{"format.number", []any{1234567.891, "bn-IN"}, "১২,৩৪,৫৬৭.৮৯১"},
		{"format.number", []any{1234567.891, "zz-ZZ"}, "1,234,567.891"},
		{"format.number", []any{1234.5, "ar-SA"}, "١٬٢٣٤٫٥"},
		{"format.number", []any{1000, "es-ES"}, "1000"},
		{"format.number", []any{10000, "es-ES"}, "10.000"},
		{"format.number", []any{100000, "es-ES"}, "100.000"},
		{"format.number", []any{1000, "ee"}, "1000"},
		{"format.number", []any{10000, "ee"}, "10000"},
		{"format.number", []any{100000, "ee"}, "100,000"},
		{"format.number", []any{1234.5678, 2, "en-US"}, "1,234.57"},
		{"format.number", []any{0.125, 2, "en-US"}, "0.13"},
		{"format.number", []any{0.5, 0, "en-US"}, "1"},
		{"format.number", []any{2.5, 0, "en-US"}, "3"},
		{"format.number", []any{-0.125, 2, "en-US"}, "-0.13"},
		{"format.number", []any{math.Copysign(0, -1), "en-US"}, "-0"},
		{"format.number", []any{-1234567.891, "de-DE"}, "-1.234.567,891"},
		{"format.percent", []any{0.12345, "pt-BR"}, "12,35%"},
		{"format.percent", []any{0.12345, "tr-TR"}, "%12,35"},
		{"format.percent", []any{0.12345, "ar-SA"}, "١٢٫٣٥٪؜"},
		{"format.percent", []any{0.12345, "fa-IR"}, "۱۲٫۳۵٪"},
		{"format.percent", []any{0.12345, "de-DE"}, "12,35\u00a0%"},
		{"format.percent", []any{0.12345, "pl-PL"}, "12,35%"},
		{"format.percent", []any{-0.0001, "en-US"}, "-0.01%"},
		{"format.percent", []any{0.0005, "en-US"}, "0.05%"},
		{"format.percent", []any{1, "en-US"}, "100%"},
		{"format.percent", []any{-0.12345, "ar-SA"}, "؜-١٢٫٣٥٪؜"},
	}
	for _, tc := range cases {
		args := make([]any, len(tc.args))
		for i, arg := range tc.args {
			args[i] = literal(arg)
		}
		got, err := evalBuiltin(t, tc.fn, args...)
		if err != nil {
			t.Errorf("%s(%v) error: %v", tc.fn, tc.args, err)
			continue
		}
		if !expressions.DeepEqual(got, tc.want) {
			t.Errorf("%s(%v) = %#v, want %#v", tc.fn, tc.args, got, tc.want)
		}
	}

	_, err := evalBuiltin(t, "date.format", literal("2026-01-15T12:00:00Z"), literal("MMMM"), literal("UTC"), literal("123"))
	requireErrorCode(t, err, "EXPR_CALL_ARG_TYPE")
}

func TestValidatorJSUnicodeWhitespaceParity(t *testing.T) {
	cases := []struct {
		fn   string
		arg  string
		want bool
	}{
		{"validate.isEmail", "a\u00a0b@c.com", false},
		{"validate.isEmail", "a\u1680b@c.com", false},
		{"validate.isEmail", "a\u2028b@c.com", false},
		{"validate.isEmail", "a b@c.com", false},
		{"validate.isEmail", "a@b.com", true},
		{"validate.isURL", "https://a\u00a0b", false},
		{"validate.isURL", "https://a\u1680b", false},
		{"validate.isURL", "https://a\u2028b", false},
		{"validate.isURL", "https://a.example/path", true},
	}
	for _, tc := range cases {
		got, err := evalBuiltin(t, tc.fn, literal(tc.arg))
		if err != nil {
			t.Errorf("%s(%q) error: %v", tc.fn, tc.arg, err)
			continue
		}
		if got != tc.want {
			t.Errorf("%s(%q) = %#v, want %v", tc.fn, tc.arg, got, tc.want)
		}
	}
}

func TestLoneSurrogatesPreservedAsWTF8(t *testing.T) {
	value, err := evalBuiltin(t, "string.substring", literal("😀ab"), literal(float64(0)), literal(float64(1)))
	if err != nil {
		t.Fatalf("string.substring error: %v", err)
	}
	if value != "\xed\xa0\xbd" {
		t.Fatalf("substring value bytes = % x, want WTF-8 ed a0 bd", []byte(value.(string)))
	}
	if got := expressions.JSONStringify(value); got != "\"\\ud83d\"" {
		t.Fatalf("JSONStringify = %s, want \"\\ud83d\"", got)
	}
	value, err = evalBuiltin(t, "string.substring", literal("😀ab"), literal(float64(1)), literal(float64(3)))
	if err != nil || value != "\xed\xb8\x80a" {
		t.Fatalf("substring(1,3) = %q, %v; want WTF-8 de00 + a", value, err)
	}
	if got := expressions.JSONStringify(value); got != "\"\\ude00a\"" {
		t.Fatalf("JSONStringify = %s, want \"\\ude00a\"", got)
	}
	value, err = evalBuiltin(t, "string.padLeft", literal("a"), literal(float64(4)), literal("😀"))
	if err != nil || expressions.JSONStringify(value) != "\"😀\\ud83da\"" {
		t.Fatalf("padLeft = %q (%v), JSON %s", value, err, expressions.JSONStringify(value))
	}
	value, err = evalBuiltin(t, "string.padRight", literal("a"), literal(float64(4)), literal("😀"))
	if err != nil || expressions.JSONStringify(value) != "\"a😀\\ud83d\"" {
		t.Fatalf("padRight = %q (%v), JSON %s", value, err, expressions.JSONStringify(value))
	}
}

func TestTextParserAstralErrorMessageAndJSON(t *testing.T) {
	_, err := expressions.ParseExpressionText("😀", nil)
	exprErr := requireErrorCode(t, err, "EXPR_TEXT_SYNTAX")
	if exprErr.Message != "Unexpected character '\xed\xa0\xbd'." {
		t.Fatalf("message = %q", exprErr.Message)
	}
	encoded, marshalErr := json.Marshal(exprErr)
	if marshalErr != nil {
		t.Fatalf("json.Marshal: %v", marshalErr)
	}
	if string(encoded) != `{"code":"EXPR_TEXT_SYNTAX","message":"Unexpected character '\ud83d'."}` {
		t.Fatalf("error JSON = %s", encoded)
	}
}

func TestExpressionErrorSuggestionsJSON(t *testing.T) {
	_, err := evalBuiltin(t, "array.findIndex", literal([]any{float64(1), float64(2), float64(3)}))
	exprErr := requireErrorCode(t, err, "EXPR_CALL_UNKNOWN_FN")
	encoded, marshalErr := json.Marshal(exprErr)
	if marshalErr != nil {
		t.Fatalf("json.Marshal: %v", marshalErr)
	}
	if string(encoded) != `{"code":"EXPR_CALL_UNKNOWN_FN","message":"Unknown function 'array.findIndex'.","nodePath":"call.fn","suggestions":["array.find","array.includes"]}` {
		t.Fatalf("error JSON = %s", encoded)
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

func TestPercentLocaleGroupingMatchesIntl(t *testing.T) {
	cases := []struct {
		locale string
		value  float64
		want   string
	}{
		{"bn", 1234.5, "১২৩,৪৫০%"},
		{"bn", 1000, "১০০,০০০%"},
		{"ccp", 1234.5, "𑄷𑄸𑄹,𑄺𑄻𑄶%"},
		{"gom", 1234.5, "123,450%"},
		{"kok", 1234.5, "123,450%"},
		{"kxv", 1234.5, "123,450%"},
		{"ml", 1234.5, "123,450%"},
		{"mr", 1234.5, "१२३,४५०%"},
		{"mr", 0, "०%"},
		{"or", 1234.5, "123,450%"},
		{"ory", 1234.5, "123,450%"},
		{"te", 1234.5, "123,450%"},
		{"tok", 1234.5, "123\u00a0450%"},
		{"tok", 1000, "100\u00a0000%"},
		{"blo", 1, "%\u00a01\u00a000"},
		{"blo", 1234.5, "%\u00a012\u00a034\u00a050"},
		{"blo", 1000, "%\u00a010\u00a000\u00a000"},
	}
	for _, tc := range cases {
		value, err := evalBuiltin(t, "format.percent", literal(tc.value), literal(tc.locale))
		if err != nil {
			t.Errorf("format.percent(%v, %q): %v", tc.value, tc.locale, err)
			continue
		}
		if value != tc.want {
			t.Errorf("format.percent(%v, %q) = %q, want %q", tc.value, tc.locale, value, tc.want)
		}
	}
}

func TestLocaleTagValidationMatchesIntl(t *testing.T) {
	cases := []struct {
		locale string
		valid  bool
	}{
		{"", false},
		{" ", false},
		{"en", true},
		{"en-US", true},
		{"en_US", false},
		{"en-", false},
		{"-en", false},
		{"en--US", false},
		{"123", false},
		{"abcd", false},
		{"abcdef", true},
		{"i-default", false},
		{"x-private", false},
		{"en-u", false},
		{"en-u-ca", true},
		{"en-a", false},
		{"en-12345678", true},
		{"en-123456789", false},
		{"not-a-locale", true},
		{"root", false},
		{"und", true},
		{"zh-Hant-TW", true},
		{"de-CH-1901", true},
		{"sl-rozaj-biske", true},
		{"en-US-u-ca-gregory", true},
		{"EN-us", true},
		{"en-US-POSIX", true},
		{"art-lojban", true},
		{"no-bok", false},
		{"zh-min-nan", false},
		{"en-001", true},
		{"en-x", false},
		{"en-x-a", true},
		{"en-ZZ", true},
		{"zz-ZZ", true},
		{"en-0-ab", true},
		{"en-000", true},
		{"en-a-b", false},
		{"en-u-ca-u-nu", false},
		{"de-1901-1901", false},
	}
	for _, tc := range cases {
		_, err := evalBuiltin(t, "format.number", literal(float64(1)), literal(tc.locale))
		if tc.valid && err != nil {
			t.Errorf("format.number(1, %q) error = %v, want success", tc.locale, err)
		}
		if !tc.valid {
			if err == nil {
				t.Errorf("format.number(1, %q) succeeded, want invalid locale error", tc.locale)
			} else {
				requireErrorCode(t, err, "EXPR_CALL_ARG_TYPE")
			}
		}
	}
}

func variantSubtag(i, length int) string {
	letters := make([]byte, length)
	for j := 0; j < length; j++ {
		letters[j] = byte('a' + (i % 26))
		i /= 26
	}
	return string(letters)
}

func buildVariantTag(lengths []int) string {
	parts := make([]string, len(lengths))
	for i, length := range lengths {
		parts[i] = variantSubtag(i, length)
	}
	return "en-" + strings.Join(parts, "-")
}

func TestLocaleTagBoundariesMatchIntl(t *testing.T) {
	valid := []string{
		buildVariantTag([]int{5, 5, 5}),
		buildVariantTag(append(make([]int, 0, 30), repeatInt(5, 30)...)),
		buildVariantTag(append(make([]int, 0, 20), repeatInt(8, 20)...)),
		"en-x-" + strings.Repeat("aaaaa-", 59) + "aaaaa",
		"en-u-ca-" + strings.Repeat("aaaaa-", 199) + "aaaaa",
	}
	invalid := []string{
		buildVariantTag(append(make([]int, 0, 31), repeatInt(5, 31)...)),
		buildVariantTag(append(make([]int, 0, 21), repeatInt(8, 21)...)),
		buildVariantTag(append([]int{6}, repeatInt(5, 29)...)),
		"en-abc",
		"en-ab12",
		"en-123456789",
	}
	for _, tag := range valid {
		value, err := evalBuiltin(t, "format.number", literal(float64(1)), literal(tag))
		if err != nil || value != "1" {
			t.Errorf("format.number(1, %q) = %v, %v; want \"1\", nil", tag, value, err)
		}
	}
	for _, tag := range invalid {
		_, err := evalBuiltin(t, "format.number", literal(float64(1)), literal(tag))
		requireErrorCode(t, err, "EXPR_CALL_ARG_TYPE")
	}
}

func repeatInt(value, count int) []int {
	out := make([]int, count)
	for i := range out {
		out[i] = value
	}
	return out
}
