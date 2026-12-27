package validation_test

import (
	"testing"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/validation"
)

func codes(diagnostics []expressions.Diagnostic) []string {
	out := make([]string, len(diagnostics))
	for i, diagnostic := range diagnostics {
		out[i] = diagnostic.Code
	}
	return out
}

func hasDiagnostic(diagnostics []expressions.Diagnostic, code, path string) bool {
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == code && diagnostic.Path == path {
			return true
		}
	}
	return false
}

func describe(diagnostics []expressions.Diagnostic) []string {
	out := []string{}
	for _, diagnostic := range diagnostics {
		out = append(out, diagnostic.Code+"@"+diagnostic.Path)
	}
	return out
}

func TestValidateDocumentValidAndMalformedInputs(t *testing.T) {
	valid := map[string]any{
		"name": "home",
		"root": map[string]any{
			"type": "ui/text",
			"props": map[string]any{
				"textKey": "page.title",
			},
		},
	}
	diagnostics := validation.ValidateDocument(valid, nil)
	if len(diagnostics) != 0 {
		t.Fatalf("expected no diagnostics, got %v", describe(diagnostics))
	}

	for _, malformed := range []any{nil, "text", float64(1), []any{}} {
		if diagnostics := validation.ValidateDocument(malformed, nil); len(diagnostics) != 0 {
			t.Fatalf("non-object document %#v must produce no diagnostics, got %v", malformed, describe(diagnostics))
		}
	}
	empty := validation.ValidateDocument(map[string]any{}, nil)
	if !hasDiagnostic(empty, "UI_SCHEMA_INVALID", "name") || !hasDiagnostic(empty, "UI_SCHEMA_INVALID", "root") {
		t.Fatalf("expected name/root schema diagnostics, got %v", describe(empty))
	}
	if diagnostics := validation.ValidateDocument(map[string]any{"name": "Bad Name", "root": []any{}}, nil); !hasDiagnostic(diagnostics, "UI_SCHEMA_INVALID", "name") || !hasDiagnostic(diagnostics, "UI_SCHEMA_INVALID", "root") {
		t.Fatalf("expected invalid name/empty root diagnostics, got %v", describe(diagnostics))
	}
}

func TestValidateDocumentSemanticDiagnostics(t *testing.T) {
	doc := map[string]any{
		"name":       "home",
		"unknownTop": map[string]any{},
		"root": map[string]any{
			"type":  "ui/button",
			"id":    "dup",
			"bogus": true,
			"events": map[string]any{
				"bogus": map[string]any{"type": "local", "effects": []any{}},
			},
			"slots": map[string]any{
				"missing": map[string]any{"type": "ui/text"},
			},
			"children": []any{
				map[string]any{
					"type": "ui/button",
					"id":   "dup",
					"props": map[string]any{
						"textKey": "a.b",
					},
					"slots": map[string]any{
						"default": map[string]any{"type": "ui/text"},
					},
				},
			},
		},
	}
	diagnostics := validation.ValidateDocument(doc, nil)
	expected := []struct {
		code string
		path string
	}{
		{"UI_UNKNOWN_FIELD", "unknownTop"},
		{"UI_UNKNOWN_FIELD", "root.bogus"},
		{"UI_EVENT_UNKNOWN", "root.events.bogus"},
		{"UI_SLOT_UNDECLARED", "root.slots.missing"},
		{"UI_ID_DUPLICATE", "root.children[0].id"},
		{"UI_SLOT_CONFLICT", "root.children[0].slots.default"},
	}
	for _, want := range expected {
		if !hasDiagnostic(diagnostics, want.code, want.path) {
			t.Errorf("expected %s@%s, got %v", want.code, want.path, describe(diagnostics))
		}
	}
	if len(codes(diagnostics)) == 0 {
		t.Fatal("expected diagnostics")
	}
}

func TestValidateDocumentRawHtmlAndProfileGating(t *testing.T) {
	multipleSources := map[string]any{
		"name": "raw",
		"root": map[string]any{
			"type": "ui/raw-html",
			"props": map[string]any{
				"html": "<b>x</b>",
				"src":  "https://example.com/a.png",
			},
		},
	}
	diagnostics := validation.ValidateDocument(multipleSources, nil)
	if !hasDiagnostic(diagnostics, "UI_RAWHTML_SOURCE_INVALID", "root.props") {
		t.Fatalf("expected UI_RAWHTML_SOURCE_INVALID@root.props, got %v", describe(diagnostics))
	}

	webSsr := map[string]any{
		"name": "raw",
		"root": map[string]any{
			"type": "ui/raw-html",
			"props": map[string]any{
				"html": "<b>x</b>",
			},
		},
	}
	diagnostics = validation.ValidateDocument(webSsr, &validation.ValidateDocumentOptions{Profile: "web-ssr"})
	if !hasDiagnostic(diagnostics, "PROFILE_RAWHTML_UNSUPPORTED", "root.type") {
		t.Fatalf("expected PROFILE_RAWHTML_UNSUPPORTED@root.type, got %v", describe(diagnostics))
	}

	web := validation.ValidateDocument(webSsr, &validation.ValidateDocumentOptions{Profile: "web"})
	if hasDiagnostic(web, "PROFILE_RAWHTML_UNSUPPORTED", "root.type") {
		t.Fatalf("web profile must allow raw-html, got %v", describe(web))
	}

	unsafe := map[string]any{
		"name": "raw",
		"root": map[string]any{
			"type": "ui/raw-html",
			"props": map[string]any{
				"html": "<div onclick=\"evil()\">x</div>",
			},
		},
	}
	diagnostics = validation.ValidateDocument(unsafe, nil)
	if !hasDiagnostic(diagnostics, "UI_RAWHTML_INVALID", "root.props.html") {
		t.Fatalf("expected UI_RAWHTML_INVALID@root.props.html, got %v", describe(diagnostics))
	}
}

func TestValidateDocumentExpressionDiagnostics(t *testing.T) {
	doc := map[string]any{
		"name": "expr",
		"root": map[string]any{
			"type": "ui/text",
			"props": map[string]any{
				"textKey": "a.b",
				"text": map[string]any{
					"$expr": map[string]any{
						"kind": "op",
						"op":   "add",
						"args": []any{map[string]any{"kind": "literal", "value": float64(1)}},
					},
				},
			},
		},
	}
	diagnostics := validation.ValidateDocument(doc, nil)
	if len(diagnostics) == 0 {
		t.Fatal("expected expression diagnostics for add with one argument")
	}
	found := false
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == "EXPR_OP_ARITY" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected EXPR_OP_ARITY, got %v", describe(diagnostics))
	}
}
