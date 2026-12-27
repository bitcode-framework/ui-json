package compiler_test

import (
	"testing"

	"github.com/bitcode-framework/ui-json/go/compiler"
	"github.com/bitcode-framework/ui-json/go/expressions"
)

func hasDiagnosticCode(diagnostics []expressions.Diagnostic, code string) bool {
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == code {
			return true
		}
	}
	return false
}

func allRenderDiagnostics(result compiler.RenderPlanResult) []expressions.Diagnostic {
	out := append([]expressions.Diagnostic{}, result.Diagnostics...)
	var visit func(node compiler.RenderNode)
	visit = func(node compiler.RenderNode) {
		if node == nil {
			return
		}
		switch n := node.(type) {
		case *compiler.RenderErrorNode:
			out = append(out, n.Diagnostics...)
		case *compiler.RenderElementNode:
			for _, child := range n.Children {
				visit(child)
			}
		case *compiler.RenderFragmentNode:
			for _, child := range n.Children {
				visit(child)
			}
		case *compiler.RenderSlotNode:
			for _, child := range n.Children {
				visit(child)
			}
			for _, child := range n.Fallback {
				visit(child)
			}
		case *compiler.RenderRepeatNode:
			for _, item := range n.Items {
				visit(item.Node)
			}
			for _, child := range n.Empty {
				visit(child)
			}
		}
	}
	visit(result.Root)
	return out
}

func TestCompileAndRenderMinimalElement(t *testing.T) {
	doc := map[string]any{
		"name": "mini",
		"root": map[string]any{
			"type":  "ui/text",
			"props": map[string]any{"textKey": "mini.text"},
		},
	}
	compiled := compiler.CompileDocument(doc, &compiler.CompileDocumentOptions{Profile: "web", HasProfile: true})
	if len(compiled.Diagnostics) != 0 {
		t.Fatalf("unexpected compile diagnostics: %#v", compiled.Diagnostics)
	}
	result := compiler.RenderPlan(compiled, &compiler.RenderPlanOptions{
		Profile: "web",
		Scope:   &expressions.ExpressionScope{},
	})
	if result.Profile != "web" {
		t.Fatalf("profile = %q, want web", result.Profile)
	}
	root, ok := result.Root.(*compiler.RenderElementNode)
	if !ok {
		t.Fatalf("root = %T, want *compiler.RenderElementNode", result.Root)
	}
	if root.Kind != "element" || root.Key != "ui/text:0" || root.Type != "ui/text" {
		t.Fatalf("unexpected root: %#v", root)
	}
	if root.Props["textKey"] != "mini.text" {
		t.Fatalf("props = %#v", root.Props)
	}
	if root.Flags.Disabled || root.Flags.ReadOnly || root.Flags.Required {
		t.Fatalf("flags = %#v", root.Flags)
	}
	rootMap := result.Root.ToMap()
	if rootMap["kind"] != "element" || rootMap["key"] != "ui/text:0" || rootMap["type"] != "ui/text" {
		t.Fatalf("root ToMap = %#v", rootMap)
	}
	flags, ok := rootMap["flags"].(map[string]any)
	if !ok || flags["disabled"] != false || flags["readOnly"] != false || flags["required"] != false {
		t.Fatalf("flags ToMap = %#v", rootMap["flags"])
	}
}

func TestRenderPlanControlFlow(t *testing.T) {
	doc := map[string]any{
		"name": "control",
		"root": map[string]any{
			"type":  "ui/card",
			"props": map[string]any{"title": "Section"},
			"children": []any{
				map[string]any{
					"$if":  "values.show",
					"then": map[string]any{"type": "ui/text", "props": map[string]any{"text": "Visible"}},
					"else": map[string]any{"type": "ui/text", "props": map[string]any{"text": "Hidden"}},
				},
				map[string]any{
					"$for": map[string]any{
						"items": "values.rows",
						"as":    "row",
						"index": "i",
						"key":   "args.row.id",
					},
					"children": map[string]any{
						"type":  "ui/text",
						"props": map[string]any{"text": map[string]any{"$expr": "args.row.label"}},
					},
				},
			},
		},
	}
	scope := &expressions.ExpressionScope{
		Values: map[string]any{
			"show": true,
			"rows": []any{
				map[string]any{"id": float64(1), "label": "A"},
				map[string]any{"id": float64(2), "label": "B"},
			},
		},
	}
	compiled := compiler.CompileDocument(doc, &compiler.CompileDocumentOptions{Profile: "web", HasProfile: true})
	result := compiler.RenderPlan(compiled, &compiler.RenderPlanOptions{Profile: "web", Scope: scope})
	if diagnostics := allRenderDiagnostics(result); len(diagnostics) != 0 {
		t.Fatalf("unexpected diagnostics: %#v", diagnostics)
	}
	root, ok := result.Root.(*compiler.RenderElementNode)
	if !ok {
		t.Fatalf("root = %T", result.Root)
	}
	if len(root.Children) != 2 {
		t.Fatalf("expected 2 children, got %d", len(root.Children))
	}
	ifNode, ok := root.Children[0].(*compiler.RenderElementNode)
	if !ok {
		t.Fatalf("child[0] = %T, want element", root.Children[0])
	}
	if ifNode.Props["text"] != "Visible" {
		t.Fatalf("if true branch props = %#v", ifNode.Props)
	}

	repeatNode, ok := root.Children[1].(*compiler.RenderRepeatNode)
	if !ok {
		t.Fatalf("child[1] = %T, want repeat", root.Children[1])
	}
	if len(repeatNode.Items) != 2 {
		t.Fatalf("repeat items = %d, want 2", len(repeatNode.Items))
	}
	wantLabels := []string{"A", "B"}
	for i, item := range repeatNode.Items {
		element, ok := item.Node.(*compiler.RenderElementNode)
		if !ok {
			t.Fatalf("repeat item[%d] = %T", i, item.Node)
		}
		if element.Props["text"] != wantLabels[i] {
			t.Fatalf("repeat item[%d] text = %#v, want %s", i, element.Props["text"], wantLabels[i])
		}
		if item.Index != i {
			t.Fatalf("repeat item[%d] index = %v", i, item.Index)
		}
	}

	scope.Values["show"] = false
	hidden := compiler.RenderPlan(compiled, &compiler.RenderPlanOptions{Profile: "web", Scope: scope})
	hiddenRoot := hidden.Root.(*compiler.RenderElementNode)
	hiddenIf := hiddenRoot.Children[0].(*compiler.RenderElementNode)
	if hiddenIf.Props["text"] != "Hidden" {
		t.Fatalf("if false branch props = %#v", hiddenIf.Props)
	}
}

func TestRenderPlanDiagnostics(t *testing.T) {
	badProp := map[string]any{
		"name": "bad-prop",
		"root": map[string]any{
			"type":  "ui/text",
			"props": map[string]any{"bogus": "x"},
		},
	}
	compiled := compiler.CompileDocument(badProp, &compiler.CompileDocumentOptions{Profile: "flutter", HasProfile: true})
	result := compiler.RenderPlan(compiled, &compiler.RenderPlanOptions{
		Profile: "flutter",
		Scope:   &expressions.ExpressionScope{},
	})
	errorNode, ok := result.Root.(*compiler.RenderErrorNode)
	if !ok {
		t.Fatalf("root = %T, want error node", result.Root)
	}
	if errorNode.Key != "root" || !hasDiagnosticCode(errorNode.Diagnostics, "UI_PROP_UNKNOWN") {
		t.Fatalf("error node = %#v", errorNode)
	}
	errorMap := result.Root.ToMap()
	if errorMap["kind"] != "error" || errorMap["key"] != "root" {
		t.Fatalf("error ToMap = %#v", errorMap)
	}

	valid := map[string]any{
		"name": "mini",
		"root": map[string]any{
			"type":  "ui/text",
			"props": map[string]any{"textKey": "mini.text"},
		},
	}
	compiled = compiler.CompileDocument(valid, &compiler.CompileDocumentOptions{Profile: "web", HasProfile: true})
	unknownProfile := compiler.RenderPlan(compiled, &compiler.RenderPlanOptions{
		Profile: "unknown-profile",
		Scope:   &expressions.ExpressionScope{},
	})
	if !hasDiagnosticCode(allRenderDiagnostics(unknownProfile), "PROFILE_UNKNOWN") {
		t.Fatalf("expected PROFILE_UNKNOWN, got %#v", allRenderDiagnostics(unknownProfile))
	}
	if _, ok := unknownProfile.Root.(*compiler.RenderErrorNode); !ok {
		t.Fatalf("unknown profile root = %T, want error node", unknownProfile.Root)
	}

	missingPath := map[string]any{
		"name": "missing",
		"root": map[string]any{
			"type": "ui/text",
			"props": map[string]any{
				"text": map[string]any{"$expr": "values.missing"},
			},
		},
	}
	compiled = compiler.CompileDocument(missingPath, &compiler.CompileDocumentOptions{Profile: "web", HasProfile: true})
	missingResult := compiler.RenderPlan(compiled, &compiler.RenderPlanOptions{
		Profile: "web",
		Scope:   &expressions.ExpressionScope{Values: map[string]any{}},
	})
	if !hasDiagnosticCode(allRenderDiagnostics(missingResult), "EXPR_PATH_MISSING") {
		t.Fatalf("expected EXPR_PATH_MISSING, got %#v", allRenderDiagnostics(missingResult))
	}
}

func TestRenderPlanNilCompiledDocument(t *testing.T) {
	result := compiler.RenderPlan(nil, nil)
	if result.Profile != "web" {
		t.Fatalf("profile = %q, want web", result.Profile)
	}
	errorNode, ok := result.Root.(*compiler.RenderErrorNode)
	if !ok {
		t.Fatalf("root = %T, want *compiler.RenderErrorNode", result.Root)
	}
	if errorNode.Kind != "error" || errorNode.Key != "root" {
		t.Fatalf("error node = %#v", errorNode)
	}
	if !hasDiagnosticCode(errorNode.Diagnostics, "UI_SCHEMA_INVALID") {
		t.Fatalf("diagnostics = %#v, want UI_SCHEMA_INVALID", errorNode.Diagnostics)
	}
	if errorNode.Diagnostics[0].Path != "root" {
		t.Fatalf("diagnostic path = %q, want root", errorNode.Diagnostics[0].Path)
	}
}

func TestCompileAndRenderMalformedInputsDoNotPanic(t *testing.T) {
	inputs := []any{
		nil,
		"not a document",
		float64(3),
		map[string]any{},
		map[string]any{"name": "bad", "root": "not a node"},
		map[string]any{"name": "bad", "root": map[string]any{"type": 123}},
		map[string]any{"name": "bad", "root": map[string]any{"$for": map[string]any{"items": "values.x"}, "children": "bad"}},
	}
	for _, input := range inputs {
		compiled := compiler.CompileDocument(input, nil)
		if compiled == nil {
			t.Fatalf("CompileDocument(%#v) returned nil", input)
		}
		result := compiler.RenderPlan(compiled, &compiler.RenderPlanOptions{
			Profile: "web",
			Scope:   &expressions.ExpressionScope{},
		})
		if result.Profile != "web" {
			t.Fatalf("RenderPlan(%#v) profile = %q", input, result.Profile)
		}
	}
}

func TestRenderPlanNilCompiledHonorsRequestedProfile(t *testing.T) {
	result := compiler.RenderPlan(nil, &compiler.RenderPlanOptions{Profile: "flutter"})
	if result.Profile != "flutter" {
		t.Fatalf("profile = %q, want flutter", result.Profile)
	}
	errorNode, ok := result.Root.(*compiler.RenderErrorNode)
	if !ok || !hasDiagnosticCode(errorNode.Diagnostics, "UI_SCHEMA_INVALID") {
		t.Fatalf("root = %#v, want UI_SCHEMA_INVALID error node", result.Root)
	}
	unknown := compiler.RenderPlan(nil, &compiler.RenderPlanOptions{Profile: "no-such-profile"})
	if unknown.Profile != "web" {
		t.Fatalf("unknown profile = %q, want web", unknown.Profile)
	}
	unknownNode, ok := unknown.Root.(*compiler.RenderErrorNode)
	if !ok || !hasDiagnosticCode(unknownNode.Diagnostics, "PROFILE_UNKNOWN") {
		t.Fatalf("unknown profile root = %#v, want PROFILE_UNKNOWN error node", unknown.Root)
	}
}
