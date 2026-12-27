package style

import (
	"sort"

	"github.com/bitcode-framework/ui-json/go/expressions"
)

// ResolveStyleInput mirrors ResolveStyleInput in src/style/resolve.ts.
// HasStyle/HasClassName distinguish an absent key from an explicit null.
type ResolveStyleInput struct {
	Style                any
	HasStyle             bool
	ClassName            any
	HasClassName         bool
	Profile              *string
	Manifest             any
	Tokens               map[string]bool
	Scope                *expressions.ExpressionScope
	Path                 string
	HasAncestorContainer *bool
	DeferExpr            bool
}

// ResolveStyleResult mirrors ResolveStyleResult in src/style/resolve.ts.
type ResolveStyleResult struct {
	Style       map[string]any
	Diagnostics []expressions.Diagnostic
}

// ResolveTokenSet normalizes a raw tokens value into a membership set.
// A nil input returns nil, meaning the default token set applies.
func ResolveTokenSet(tokens any) map[string]bool {
	if tokens == nil {
		return nil
	}
	switch v := tokens.(type) {
	case map[string]bool:
		return v
	case []any:
		out := map[string]bool{}
		for _, item := range v {
			if text, ok := item.(string); ok {
				out[text] = true
			}
		}
		return out
	case map[string]any:
		out := map[string]bool{}
		for key := range v {
			out[key] = true
		}
		return out
	}
	return nil
}

func matchesLiteral(spec StylePropertySpec, value any) bool {
	switch spec.Kind {
	case StyleKindNumber:
		number, ok := asFiniteNumber(value)
		if !ok {
			return false
		}
		if spec.Min != nil {
			if spec.ExclusiveMin {
				if !(number > *spec.Min) {
					return false
				}
			} else if !(number >= *spec.Min) {
				return false
			}
		}
		if spec.Max != nil && number > *spec.Max {
			return false
		}
		return true
	case StyleKindEnum:
		text, ok := value.(string)
		if !ok {
			return false
		}
		return enumValuesContain(spec.Values, text)
	case StyleKindSizing:
		if number, ok := asFiniteNumber(value); ok {
			return number >= 0
		}
		if text, ok := value.(string); ok {
			return PercentValueRE.MatchString(text)
		}
		return false
	}
	return false
}

func evaluateExpressionValue(exprValue any, scope *expressions.ExpressionScope) (any, bool) {
	ast := exprValue
	if text, ok := exprValue.(string); ok {
		parsed, err := expressions.ParseExpressionText(text, nil)
		if err != nil {
			return nil, false
		}
		ast = parsed
	}
	value, err := expressions.EvaluateExpression(ast, scope, nil)
	if err != nil {
		return nil, false
	}
	return value, true
}

func expandShorthands(layer map[string]any) map[string]any {
	out := map[string]any{}
	for prop, value := range layer {
		if _, shorthand := ShorthandExpansions[prop]; shorthand {
			continue
		}
		out[prop] = value
	}
	for _, shorthand := range ShorthandExpansionOrder {
		sides, ok := ShorthandExpansions[shorthand]
		if !ok {
			continue
		}
		value, has := layer[shorthand]
		if !has {
			continue
		}
		for _, side := range sides {
			if _, exists := out[side]; !exists {
				if _, inLayer := layer[side]; !inLayer {
					out[side] = value
				}
			}
		}
		for _, side := range sides {
			if sideValue, exists := layer[side]; exists {
				out[side] = sideValue
			}
		}
	}
	return out
}

type resolveCollector struct {
	diagnostics []expressions.Diagnostic
	seen        map[string]bool
}

func newResolveCollector() *resolveCollector {
	return &resolveCollector{seen: map[string]bool{}}
}

func (c *resolveCollector) add(code, path, message string) {
	key := code + "|" + path
	if c.seen[key] {
		return
	}
	c.seen[key] = true
	c.diagnostics = append(c.diagnostics, expressions.MakeDiagnostic(code, path, message))
}

func mergeLayerMaps(
	classNameLayers map[string]any,
	explicitLayers map[string]any,
) map[string]any {
	names := map[string]bool{}
	for name := range classNameLayers {
		names[name] = true
	}
	for name := range explicitLayers {
		names[name] = true
	}
	ordered := make([]string, 0, len(names))
	for name := range names {
		ordered = append(ordered, name)
	}
	sort.Strings(ordered)
	out := map[string]any{}
	for _, name := range ordered {
		bucket := map[string]any{}
		if classNameLayer, ok := classNameLayers[name].(map[string]any); ok {
			for prop, value := range classNameLayer {
				bucket[prop] = value
			}
		}
		if explicitLayer, ok := explicitLayers[name].(map[string]any); ok {
			for prop, value := range explicitLayer {
				bucket[prop] = value
			}
		}
		out[name] = bucket
	}
	return out
}

func readExplicitLayers(source any) map[string]any {
	out := map[string]any{}
	record, ok := asRecord(source)
	if !ok {
		return out
	}
	for _, name := range sortedKeys(record) {
		layer, ok := asRecord(record[name])
		if !ok {
			continue
		}
		bucket := map[string]any{}
		for _, prop := range sortedKeys(layer) {
			if !IsStylePropertyName(prop) {
				continue
			}
			bucket[prop] = layer[prop]
		}
		out[name] = bucket
	}
	return out
}

func readExplicitBase(style map[string]any) map[string]any {
	base := map[string]any{}
	for _, prop := range sortedKeys(style) {
		if StyleReservedSet[prop] {
			continue
		}
		if !IsStylePropertyName(prop) {
			continue
		}
		base[prop] = style[prop]
	}
	return base
}

func copyRecord(value any) map[string]any {
	record, ok := asRecord(value)
	if !ok {
		return nil
	}
	out := make(map[string]any, len(record))
	for key, child := range record {
		out[key] = child
	}
	return out
}

// ResolveStyle mirrors resolveStyle in src/style/resolve.ts.
func ResolveStyle(input ResolveStyleInput) ResolveStyleResult {
	nodePath := input.Path
	if nodePath == "" {
		nodePath = "root"
	}
	stylePath := nodePath + ".style"
	classNamePath := nodePath + ".className"
	gate := GateFor(input.Profile, input.Manifest)
	tokens := input.Tokens
	scope := input.Scope
	if scope == nil {
		scope = &expressions.ExpressionScope{}
	}
	collector := newResolveCollector()

	if !input.HasStyle && !input.HasClassName {
		return ResolveStyleResult{Style: nil, Diagnostics: []expressions.Diagnostic{}}
	}

	classNameLayers := emptyClassNameLayers()
	if input.HasClassName {
		parsed := ParseClassName(input.ClassName, classNamePath, gate, tokens)
		classNameLayers = parsed.Layers
		for _, diagnostic := range parsed.Diagnostics {
			path := diagnostic.Path
			if path == "" {
				path = classNamePath
			}
			collector.add(diagnostic.Code, path, diagnostic.Message)
		}
	}

	var explicit map[string]any
	if input.HasStyle {
		record, ok := asRecord(input.Style)
		if ok {
			explicit = record
			styleDiagnostics := ValidateStyleNode(input.Style, stylePath, StyleValidationContext{
				Gate:                 gate,
				Tokens:               tokens,
				HasAncestorContainer: input.HasAncestorContainer,
			})
			for _, diagnostic := range styleDiagnostics {
				path := diagnostic.Path
				if path == "" {
					path = stylePath
				}
				collector.add(diagnostic.Code, path, diagnostic.Message)
			}
		} else {
			collector.add("STYLE_VALUE_INVALID", stylePath, "Style must be an object.")
		}
	}

	explicitBase := map[string]any{}
	explicitStates := map[string]any{}
	explicitBreakpoints := map[string]any{}
	explicitContainerBreakpoints := map[string]any{}
	if explicit != nil {
		explicitBase = readExplicitBase(explicit)
		explicitStates = readExplicitLayers(explicit["states"])
		explicitBreakpoints = readExplicitLayers(explicit["breakpoints"])
		explicitContainerBreakpoints = readExplicitLayers(explicit["containerBreakpoints"])
	}

	evaluateLayer := func(layer map[string]any, layerPath string) map[string]any {
		expanded := expandShorthands(layer)
		result := map[string]any{}
		for _, prop := range sortedKeys(expanded) {
			value := expanded[prop]
			spec, ok := StyleProperties[prop]
			if !ok {
				continue
			}
			propPath := layerPath + "." + prop
			if record, isRecord := asRecord(value); isRecord {
				if exprValue, hasExpr := record["$expr"]; hasExpr && !input.DeferExpr {
					if !ReactiveSupported(gate) {
						collector.add("PROFILE_STYLE_UNSUPPORTED", propPath+".$expr", "Reactive style expressions are unsupported.")
						continue
					}
					evaluated, ok := evaluateExpressionValue(exprValue, scope)
					if !ok || !matchesLiteral(spec, evaluated) {
						collector.add("STYLE_VALUE_INVALID", propPath, "Style expression for '"+prop+"' did not resolve to a valid value.")
						continue
					}
					result[prop] = evaluated
					continue
				}
			}
			result[prop] = value
		}
		return result
	}

	baseInput := map[string]any{}
	for prop, value := range classNameLayers.Base {
		baseInput[prop] = value
	}
	for prop, value := range explicitBase {
		baseInput[prop] = value
	}
	baseExpanded := expandShorthands(baseInput)
	baseEvaluated := evaluateLayer(baseExpanded, stylePath+".base")

	statesMerged := mergeLayerMaps(classNameLayers.States, explicitStates)
	breakpointsMerged := mergeLayerMaps(classNameLayers.Breakpoints, explicitBreakpoints)
	containerBreakpointsMerged := mergeLayerMaps(classNameLayers.ContainerBreakpoints, explicitContainerBreakpoints)

	evaluateNamedLayers := func(layers map[string]any, prefix string) map[string]any {
		out := map[string]any{}
		for _, name := range sortedKeys(layers) {
			layer, ok := layers[name].(map[string]any)
			if !ok {
				continue
			}
			evaluated := evaluateLayer(layer, stylePath+"."+prefix+"."+name)
			if len(evaluated) > 0 {
				out[name] = evaluated
			}
		}
		if len(out) == 0 {
			return nil
		}
		return out
	}

	resolved := map[string]any{}
	if len(baseEvaluated) > 0 {
		resolved["base"] = baseEvaluated
	}
	if states := evaluateNamedLayers(statesMerged, "states"); states != nil {
		resolved["states"] = states
	}
	if breakpoints := evaluateNamedLayers(breakpointsMerged, "breakpoints"); breakpoints != nil {
		resolved["breakpoints"] = breakpoints
	}
	if containerBreakpoints := evaluateNamedLayers(containerBreakpointsMerged, "containerBreakpoints"); containerBreakpoints != nil {
		resolved["containerBreakpoints"] = containerBreakpoints
	}

	if explicit != nil {
		if containerRecord, ok := asRecord(explicit["container"]); ok {
			container := map[string]any{}
			if name, ok := containerRecord["name"].(string); ok {
				container["name"] = name
			}
			if containerType, ok := containerRecord["type"].(string); ok {
				container["type"] = containerType
			}
			resolved["container"] = container
		}
		if transition := copyRecord(explicit["transition"]); transition != nil {
			resolved["transition"] = transition
		}
		if animation := copyRecord(explicit["animation"]); animation != nil {
			resolved["animation"] = animation
		}
	}

	if len(resolved) == 0 {
		return ResolveStyleResult{Style: nil, Diagnostics: collector.diagnostics}
	}
	return ResolveStyleResult{Style: resolved, Diagnostics: collector.diagnostics}
}

func sortedKeysOfLayers(layers map[string]map[string]any) []string {
	keys := make([]string, 0, len(layers))
	for key := range layers {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// StyleCapabilityChecks exposes capability helpers (mirrors styleCapabilityChecks).
var StyleCapabilityChecks = map[string]any{
	"statesSupported":          StatesSupported,
	"breakpointsSupported":     BreakpointsSupported,
	"breakPropertiesSupported": BreakPropertiesSupported,
	"flexLayoutSupported":      FlexLayoutSupported,
	"visibilitySupported":      VisibilitySupported,
	"overflowSupported":        OverflowSupported,
	"featureSupported":         FeatureSupported,
	"reactiveSupported":        ReactiveSupported,
}
