package style_test

import (
	"encoding/json"
	"testing"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/style"
)

func diagnosticCodes(diagnostics []expressions.Diagnostic) []string {
	out := make([]string, len(diagnostics))
	for i, diagnostic := range diagnostics {
		out[i] = diagnostic.Code
	}
	return out
}

func hasCode(diagnostics []expressions.Diagnostic, code string) bool {
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == code {
			return true
		}
	}
	return false
}

func TestCatalogAndTokenSets(t *testing.T) {
	for _, prop := range []string{"display", "padding", "backgroundColor", "fontSize", "borderRadius"} {
		if !style.IsStylePropertyName(prop) {
			t.Errorf("expected style property %s", prop)
		}
	}
	if style.IsStylePropertyName("bogusProperty") {
		t.Fatal("bogusProperty must not be a style property")
	}
	if style.IsStylePropertyName("transition") {
		t.Fatal("transition is a reserved key, not a style property")
	}
	if !style.IsReservedStyleKey("states") || !style.IsReservedStyleKey("breakpoints") || !style.IsReservedStyleKey("transition") {
		t.Fatal("expected reserved keys states/breakpoints/transition")
	}

	if style.ResolveTokenSet(nil) != nil {
		t.Fatal("nil token declaration must return nil (use default tokens)")
	}
	if !style.DefaultTokens["color.primary"] || !style.DefaultTokens["space.4"] {
		t.Fatalf("default tokens = %#v", style.DefaultTokens)
	}
	custom := style.ResolveTokenSet([]any{"color.brand", "space.xs"})
	if !custom["color.brand"] || !custom["space.xs"] || custom["color.primary"] {
		t.Fatalf("custom token set = %#v", custom)
	}

	if ns, ok := style.TokenNamespaceForProperty("backgroundColor"); !ok || ns != "color" {
		t.Fatalf("backgroundColor namespace = %q %v", ns, ok)
	}
	if ns, ok := style.TokenNamespaceForProperty("padding"); !ok || ns != "space" {
		t.Fatalf("padding namespace = %q %v", ns, ok)
	}
}

func TestResolveClassNameAndExplicitStyle(t *testing.T) {
	web := "web"
	result := style.ResolveStyle(style.ResolveStyleInput{
		ClassName:    "p-4 bg-primary",
		HasClassName: true,
		Style: map[string]any{
			"transition": map[string]any{
				"properties":    []any{"padding"},
				"duration":      150,
				"easing":        "ease",
				"reducedMotion": "disable",
			},
		},
		HasStyle:             true,
		Profile:              &web,
		HasAncestorContainer: boolPtr(false),
	})
	if len(result.Diagnostics) != 0 {
		t.Fatalf("unexpected diagnostics: %v", diagnosticCodes(result.Diagnostics))
	}
	base, ok := result.Style["base"].(map[string]any)
	if !ok {
		t.Fatalf("style = %#v", result.Style)
	}
	padding, ok := base["padding"].(map[string]any)
	if !ok || padding["$token"] != "space.4" {
		t.Fatalf("padding = %#v", base["padding"])
	}
	background, ok := base["backgroundColor"].(map[string]any)
	if !ok || background["$token"] != "color.primary" {
		t.Fatalf("backgroundColor = %#v", base["backgroundColor"])
	}
	transition, ok := result.Style["transition"].(map[string]any)
	if !ok || transition["duration"] != 150 {
		t.Fatalf("transition = %#v", result.Style["transition"])
	}

	states := style.ResolveStyle(style.ResolveStyleInput{
		ClassName:    "hover:bg-primary focus-visible:opacity-50",
		HasClassName: true,
		Profile:      &web,
	})
	if len(states.Diagnostics) != 0 {
		t.Fatalf("state diagnostics: %v", diagnosticCodes(states.Diagnostics))
	}
	stateLayers, ok := states.Style["states"].(map[string]any)
	if !ok {
		t.Fatalf("states = %#v", states.Style)
	}
	hover, ok := stateLayers["hover"].(map[string]any)
	if !ok {
		t.Fatalf("hover layer = %#v", stateLayers)
	}
	if bg, ok := hover["backgroundColor"].(map[string]any); !ok || bg["$token"] != "color.primary" {
		t.Fatalf("hover.backgroundColor = %#v", hover["backgroundColor"])
	}
	focusVisible, ok := stateLayers["focusVisible"].(map[string]any)
	if !ok || focusVisible["opacity"] != 0.5 {
		t.Fatalf("focusVisible layer = %#v", stateLayers["focusVisible"])
	}

	empty := style.ResolveStyle(style.ResolveStyleInput{Profile: &web})
	if empty.Style != nil || len(empty.Diagnostics) != 0 {
		t.Fatalf("empty resolve = %#v", empty)
	}
}

func TestResolveStyleDiagnostics(t *testing.T) {
	web := "web"
	email := "email"

	unknownClass := style.ResolveStyle(style.ResolveStyleInput{
		ClassName:    "p-99",
		HasClassName: true,
		Profile:      &web,
	})
	if !hasCode(unknownClass.Diagnostics, "STYLE_CLASS_UNKNOWN") {
		t.Fatalf("expected STYLE_CLASS_UNKNOWN, got %v", diagnosticCodes(unknownClass.Diagnostics))
	}

	unknownState := style.ResolveStyle(style.ResolveStyleInput{
		ClassName:    "pressed:p-4",
		HasClassName: true,
		Profile:      &web,
	})
	if !hasCode(unknownState.Diagnostics, "STYLE_CLASS_UNKNOWN") {
		t.Fatalf("expected STYLE_CLASS_UNKNOWN for pressed:, got %v", diagnosticCodes(unknownState.Diagnostics))
	}

	emailTransition := style.ResolveStyle(style.ResolveStyleInput{
		Style: map[string]any{
			"transition": map[string]any{"properties": "all", "duration": 100},
		},
		HasStyle: true,
		Profile:  &email,
	})
	if !hasCode(emailTransition.Diagnostics, "PROFILE_STYLE_UNSUPPORTED") {
		t.Fatalf("expected PROFILE_STYLE_UNSUPPORTED, got %v", diagnosticCodes(emailTransition.Diagnostics))
	}

	invalidValue := style.ResolveStyle(style.ResolveStyleInput{
		Style:    map[string]any{"opacity": "nope"},
		HasStyle: true,
		Profile:  &web,
	})
	if len(invalidValue.Diagnostics) == 0 {
		t.Fatalf("expected diagnostics for invalid opacity, got style %#v", invalidValue.Style)
	}

	nonObject := style.ResolveStyle(style.ResolveStyleInput{
		Style:    []any{1, 2},
		HasStyle: true,
		Profile:  &web,
	})
	if !hasCode(nonObject.Diagnostics, "STYLE_VALUE_INVALID") {
		t.Fatalf("expected STYLE_VALUE_INVALID, got %v", diagnosticCodes(nonObject.Diagnostics))
	}
}

func TestStyleGateCapabilities(t *testing.T) {
	web := "web"
	email := "email"
	webGate := style.GateFor(&web, nil)
	emailGate := style.GateFor(&email, nil)
	if !style.StatesSupported(webGate) {
		t.Fatal("web must support states")
	}
	if !style.BreakpointsSupported(webGate) {
		t.Fatal("web must support breakpoints")
	}
	if !style.ReactiveSupported(webGate) {
		t.Fatal("web must support reactive styles")
	}
	if style.ReactiveSupported(emailGate) {
		t.Fatal("email must not support reactive styles")
	}
	if style.FeatureSupported(emailGate, "animations", "fade") {
		t.Fatal("email must not support animations")
	}
}

func boolPtr(v bool) *bool { return &v }

func TestValidatorsReturnNonNilEmptySlices(t *testing.T) {
	web := "web"
	webGate := style.GateFor(&web, nil)
	cases := []struct {
		name        string
		diagnostics []expressions.Diagnostic
	}{
		{"ValidateStylePropertyValue", style.ValidateStylePropertyValue("opacity", float64(0.5), "root.opacity", webGate, nil)},
		{"ValidateContainer", style.ValidateContainer(map[string]any{"name": "card", "type": "inline-size"}, "root.container", webGate)},
		{"ValidateTransition", style.ValidateTransition(map[string]any{"properties": "all", "duration": float64(100)}, "root.transition", webGate)},
		{"ValidateAnimation", style.ValidateAnimation(map[string]any{"name": "fadeIn", "duration": float64(100)}, "root.animation", webGate)},
		{"ValidateStyleNode", style.ValidateStyleNode(map[string]any{"opacity": float64(0.5)}, "root", style.StyleValidationContext{Gate: webGate})},
	}
	for _, tc := range cases {
		if tc.diagnostics == nil || len(tc.diagnostics) != 0 {
			t.Fatalf("%s = %#v, want non-nil empty slice", tc.name, tc.diagnostics)
		}
		encoded, err := json.Marshal(tc.diagnostics)
		if err != nil {
			t.Fatalf("%s json.Marshal: %v", tc.name, err)
		}
		if string(encoded) != "[]" {
			t.Fatalf("%s JSON = %s, want []", tc.name, encoded)
		}
	}
}
