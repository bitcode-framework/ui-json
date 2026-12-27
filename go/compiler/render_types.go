package compiler

import "github.com/bitcode-framework/ui-json/go/expressions"

func diagnosticToMap(d expressions.Diagnostic) map[string]any {
	out := map[string]any{
		"code":     d.Code,
		"message":  d.Message,
		"severity": d.Severity,
	}
	if d.Source != "" {
		out["source"] = d.Source
	}
	if d.Path != "" {
		out["path"] = d.Path
	}
	if d.NodePath != "" {
		out["nodePath"] = d.NodePath
	}
	if len(d.Suggestions) > 0 {
		items := make([]any, len(d.Suggestions))
		for i, suggestion := range d.Suggestions {
			items[i] = suggestion
		}
		out["suggestions"] = items
	}
	return out
}

func diagnosticsToAny(diagnostics []expressions.Diagnostic) []any {
	out := make([]any, len(diagnostics))
	for i, d := range diagnostics {
		out[i] = diagnosticToMap(d)
	}
	return out
}

func renderNodesToAny(nodes []RenderNode) []any {
	out := make([]any, len(nodes))
	for i, node := range nodes {
		out[i] = node.ToMap()
	}
	return out
}

// ToMap converts a RenderElementNode into its JS-shaped JSON object.
func (n *RenderElementNode) ToMap() map[string]any {
	out := map[string]any{
		"kind":  "element",
		"key":   n.Key,
		"type":  n.Type,
		"props": n.Props,
		"flags": map[string]any{
			"disabled": n.Flags.Disabled,
			"readOnly": n.Flags.ReadOnly,
			"required": n.Flags.Required,
		},
	}
	if n.Version != nil {
		out["version"] = *n.Version
	}
	if n.ID != nil {
		out["id"] = *n.ID
	}
	if n.Bindings != nil {
		bindings := map[string]any{}
		for key, binding := range n.Bindings {
			bindings[key] = binding
		}
		out["bindings"] = bindings
	}
	if n.A11y != nil {
		out["a11y"] = n.A11y
	}
	if n.Style != nil {
		out["style"] = n.Style
	}
	if len(n.Children) > 0 {
		out["children"] = renderNodesToAny(n.Children)
	}
	if n.Events != nil {
		out["events"] = n.Events
	}
	if n.Inert != nil {
		out["inert"] = *n.Inert
	}
	if n.RawHtml != nil {
		out["rawHtml"] = n.RawHtml
	}
	if n.HasValidation {
		rules := make([]any, len(n.ValidationRules))
		for i, rule := range n.ValidationRules {
			rules[i] = rule
		}
		out["validationRules"] = rules
	}
	if len(n.Dependencies) > 0 {
		deps := make([]any, len(n.Dependencies))
		for i, dep := range n.Dependencies {
			deps[i] = dep
		}
		out["dependencies"] = deps
	}
	return out
}

// ToMap converts a RenderFragmentNode into its JS-shaped JSON object.
func (n *RenderFragmentNode) ToMap() map[string]any {
	return map[string]any{
		"kind":     "fragment",
		"key":      n.Key,
		"children": renderNodesToAny(n.Children),
	}
}

// ToMap converts a RenderSlotNode into its JS-shaped JSON object.
func (n *RenderSlotNode) ToMap() map[string]any {
	out := map[string]any{
		"kind": "slot",
		"key":  n.Key,
		"name": n.Name,
	}
	if len(n.Children) > 0 {
		out["children"] = renderNodesToAny(n.Children)
	}
	if len(n.Args) > 0 {
		out["args"] = n.Args
	}
	if len(n.Fallback) > 0 {
		out["fallback"] = renderNodesToAny(n.Fallback)
	}
	return out
}

// ToMap converts a RenderRepeatNode into its JS-shaped JSON object.
func (n *RenderRepeatNode) ToMap() map[string]any {
	items := make([]any, len(n.Items))
	for i, item := range n.Items {
		items[i] = map[string]any{
			"key":   item.Key,
			"index": float64(item.Index),
			"node":  item.Node.ToMap(),
		}
	}
	out := map[string]any{
		"kind":  "repeat",
		"key":   n.Key,
		"items": items,
	}
	if len(n.Empty) > 0 {
		out["empty"] = renderNodesToAny(n.Empty)
	}
	return out
}

// ToMap converts a RenderErrorNode into its JS-shaped JSON object.
func (n *RenderErrorNode) ToMap() map[string]any {
	return map[string]any{
		"kind":        "error",
		"key":         n.Key,
		"diagnostics": diagnosticsToAny(n.Diagnostics),
	}
}
