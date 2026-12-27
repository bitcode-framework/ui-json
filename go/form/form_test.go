package form_test

import (
	"testing"

	"github.com/bitcode-framework/ui-json/go/form"
)

func TestFormPathHelpers(t *testing.T) {
	segments := form.ParseFormPathSegments("items[0].name")
	want := []string{"items", "0", "name"}
	if len(segments) != len(want) {
		t.Fatalf("segments = %#v", segments)
	}
	for i := range want {
		if segments[i] != want[i] {
			t.Fatalf("segments[%d] = %q, want %q", i, segments[i], want[i])
		}
	}
	if got := form.FormatFormPath(segments); got != "items[0].name" {
		t.Fatalf("FormatFormPath = %q", got)
	}
	if got := form.JoinValuesPath("values.items[0]", "name"); got != "values.items[0].name" {
		t.Fatalf("JoinValuesPath = %q", got)
	}
	if got := form.StripValuesRoot("values.items[0].name"); got != "items[0].name" {
		t.Fatalf("StripValuesRoot = %q", got)
	}
	if got := form.StripValuesRoot("items.name"); got != "items.name" {
		t.Fatalf("StripValuesRoot without prefix = %q", got)
	}

	root := map[string]any{
		"customer":  map[string]any{"name": "Ada"},
		"__proto__": map[string]any{"polluted": true},
	}
	if got := form.ReadValuesAtPath(root, "customer.name"); got != "Ada" {
		t.Fatalf("ReadValuesAtPath = %#v", got)
	}
	if got := form.ReadValuesAtPath(root, "customer.missing"); got != nil {
		t.Fatalf("missing ReadValuesAtPath = %#v", got)
	}
	if got := form.ReadValuesAtPath(root, "__proto__.polluted"); got != nil {
		t.Fatalf("prototype ReadValuesAtPath = %#v", got)
	}
	if got := form.ReadValuesAtPath(root, "customer"); got == nil {
		t.Fatal("expected customer map")
	}
}

func TestLoopFieldPath(t *testing.T) {
	context := &form.LoopFieldPathContext{
		ArraySegments: []string{"items"},
		ItemSegments:  []string{"items", "2"},
		Index:         2,
	}
	if got := form.ResolveLoopFieldPath("name", context); got != "items[2].name" {
		t.Fatalf("ResolveLoopFieldPath(name) = %q", got)
	}
	if got := form.ResolveLoopFieldPath("items[0].name", context); got != "items[2].name" {
		t.Fatalf("ResolveLoopFieldPath(items[0].name) = %q", got)
	}
	if got := form.ResolveLoopFieldPath("items[*].name", context); got != "items[2].name" {
		t.Fatalf("ResolveLoopFieldPath(items[*].name) = %q", got)
	}
	if got := form.ResolveLoopFieldPath("items[$index].name", context); got != "items[2].name" {
		t.Fatalf("ResolveLoopFieldPath(items[$index].name) = %q", got)
	}
	if got := form.ResolveLoopFieldPath("other", context); got != "items[2].other" {
		t.Fatalf("ResolveLoopFieldPath(other) = %q", got)
	}
	if got := form.ResolveLoopFieldPath("name[]", context); got != "name[]" {
		t.Fatalf("ResolveLoopFieldPath(name[]) = %q", got)
	}
	if got := form.ResolveLoopFieldPath("name", nil); got != "name" {
		t.Fatalf("ResolveLoopFieldPath nil context = %q", got)
	}
}

func TestValidationRuleCompilation(t *testing.T) {
	safe := []string{`^[a-z]+$`, `^[A-Za-z0-9_.-]+$`, `^\d{3}-\d{4}$`}
	for _, pattern := range safe {
		if !form.IsSafeValidationPattern(pattern) {
			t.Errorf("expected pattern %q to be safe", pattern)
		}
	}
	unsafe := []string{"", `(a+)+`, `(a)\1`, `a++`, `a**`, `(?<x>a)\k<x>`, `(?=a)`, `(a{1,2}){3}`}
	for _, pattern := range unsafe {
		if form.IsSafeValidationPattern(pattern) {
			t.Errorf("expected pattern %q to be rejected", pattern)
		}
	}

	ruleResult := form.CompileValidationRule(map[string]any{"type": "matches", "pattern": "(a+)+"}, form.RuleCompileContext{Path: "validation.rules.email"})
	if len(ruleResult.Diagnostics) == 0 || ruleResult.Diagnostics[0].Code != "VALIDATION_PATTERN_INVALID" {
		t.Fatalf("expected VALIDATION_PATTERN_INVALID, got %#v", ruleResult.Diagnostics)
	}

	unknownResult := form.CompileValidationRule(map[string]any{"type": "mystery"}, form.RuleCompileContext{Path: "validation.rules.email"})
	if len(unknownResult.Diagnostics) == 0 || unknownResult.Diagnostics[0].Code != "VALIDATION_RULE_UNKNOWN" {
		t.Fatalf("expected VALIDATION_RULE_UNKNOWN, got %#v", unknownResult.Diagnostics)
	}

	validResult := form.CompileValidationRule(map[string]any{
		"type":    "min",
		"value":   float64(1),
		"message": "Must be at least 1.",
	}, form.RuleCompileContext{Path: "validation.rules.amount"})
	if len(validResult.Diagnostics) != 0 {
		t.Fatalf("unexpected diagnostics: %#v", validResult.Diagnostics)
	}

	config := map[string]any{
		"mode": "onSubmit",
		"rules": map[string]any{
			"email": []any{
				map[string]any{"type": "matches", "pattern": `^[a-z]+$`},
			},
		},
	}
	compiled := form.CompileFormValidation(config, "validation", nil, nil)
	if len(compiled.Diagnostics) != 0 {
		t.Fatalf("CompileFormValidation diagnostics: %#v", compiled.Diagnostics)
	}
	if len(compiled.Rules) != 1 {
		t.Fatalf("expected 1 compiled rule, got %d", len(compiled.Rules))
	}

	badConfig := form.CompileFormValidation(map[string]any{
		"mode": "sometimes",
		"rules": map[string]any{
			"bad[key": []any{map[string]any{"type": "required"}},
		},
	}, "validation", nil, nil)
	codes := map[string]bool{}
	for _, diagnostic := range badConfig.Diagnostics {
		codes[diagnostic.Code] = true
	}
	if !codes["VALIDATION_RULE_INVALID"] || !codes["FORM_PATH_INVALID"] {
		t.Fatalf("expected VALIDATION_RULE_INVALID and FORM_PATH_INVALID, got %#v", badConfig.Diagnostics)
	}
}

func TestSafeValidationPatternAssertionsAndBackrefs(t *testing.T) {
	rejected := []string{`\b+`, `\b*`, `\b?`, `\b{1,2}`, `\B+`, `^\b+$`, `^\B+$`, `\1`, `(a)\1`, `\k<x>`, `(?<x>a)\k<x>`, `(?=a)`, `(?:\b)+`}
	for _, pattern := range rejected {
		if form.IsSafeValidationPattern(pattern) {
			t.Errorf("IsSafeValidationPattern(%q) = true, want false", pattern)
		}
	}
	accepted := []string{`(\b)*`, `^\bfoo$`, `^[a-z]+$`, `^(a|b)+$`}
	for _, pattern := range accepted {
		if !form.IsSafeValidationPattern(pattern) {
			t.Errorf("IsSafeValidationPattern(%q) = false, want true", pattern)
		}
	}
}
