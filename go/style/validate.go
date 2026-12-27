package style

import (
	"math"
	"sort"
	"strings"

	"github.com/bitcode-framework/ui-json/go/expressions"
)

// StyleValidationContext mirrors StyleValidationContext in src/style/validate.ts.
type StyleValidationContext struct {
	Gate                 StyleGate
	Tokens               map[string]bool
	HasAncestorContainer *bool
	OnExpr               func(expr any, path string)
}

var transitionKeys = stringSet([]string{
	"properties",
	"duration",
	"easing",
	"delay",
	"reducedMotion",
})

var animationKeys = stringSet([]string{
	"name",
	"duration",
	"easing",
	"delay",
	"iterations",
	"direction",
	"reducedMotion",
})

var containerKeys = stringSet([]string{"name", "type"})

func asFiniteNumber(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return 0, false
		}
		return v, true
	case float32:
		n := float64(v)
		if math.IsNaN(n) || math.IsInf(n, 0) {
			return 0, false
		}
		return n, true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	}
	return 0, false
}

func sortedKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func tokenNamespace(token string) string {
	dot := strings.Index(token, ".")
	if dot == -1 {
		return ""
	}
	return token[:dot]
}

func formatProfile(profile *string) string {
	if profile == nil {
		return "null"
	}
	return *profile
}

// StyleCollector accumulates deduplicated diagnostics.
type StyleCollector struct {
	Diagnostics []expressions.Diagnostic
	seen        map[string]bool
}

// Add records a diagnostic unless the same code+path was already recorded.
func (c *StyleCollector) Add(code, path, message string) {
	if c.seen == nil {
		c.seen = map[string]bool{}
	}
	key := code + "|" + path
	if c.seen[key] {
		return
	}
	c.seen[key] = true
	c.Diagnostics = append(c.Diagnostics, expressions.MakeDiagnostic(code, path, message))
}

func (c *StyleCollector) addUnique(diagnostic expressions.Diagnostic) {
	for _, existing := range c.Diagnostics {
		if existing.Code == diagnostic.Code && existing.Path == diagnostic.Path {
			return
		}
	}
	c.Diagnostics = append(c.Diagnostics, diagnostic)
}

func checkRange(spec StylePropertySpec, value float64) bool {
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return false
	}
	if spec.Min != nil {
		if spec.ExclusiveMin {
			if !(value > *spec.Min) {
				return false
			}
		} else if !(value >= *spec.Min) {
			return false
		}
	}
	if spec.Max != nil && value > *spec.Max {
		return false
	}
	return true
}

func enumValuesContain(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func effectiveTokens(tokens map[string]bool) map[string]bool {
	if tokens == nil {
		return DefaultTokens
	}
	return tokens
}

func validatePropertyValue(
	prop string,
	spec StylePropertySpec,
	value any,
	path string,
	context StyleValidationContext,
	collector *StyleCollector,
) {
	tokens := effectiveTokens(context.Tokens)
	if record, ok := asRecord(value); ok {
		keys := make([]string, 0, len(record))
		for key := range record {
			keys = append(keys, key)
		}
		if _, ok := record["$token"]; ok {
			if len(keys) != 1 {
				collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' token wrapper has extra keys.")
				return
			}
			token := record["$token"]
			tokenText, isString := token.(string)
			if !isString || !TokenRefRE.MatchString(tokenText) || !tokens[tokenText] {
				collector.Add("STYLE_TOKEN_UNKNOWN", path, "Unknown style token '"+expressions.JSString(token)+"'.")
				return
			}
			if spec.TokenNamespace == "" || tokenNamespace(tokenText) != spec.TokenNamespace {
				collector.Add("STYLE_VALUE_INVALID", path, "Token '"+tokenText+"' is not valid for style property '"+prop+"'.")
			}
			return
		}
		if exprValue, ok := record["$expr"]; ok {
			if len(keys) != 1 {
				collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' expression wrapper has extra keys.")
				return
			}
			if !ReactiveSupported(context.Gate) {
				collector.Add("PROFILE_STYLE_UNSUPPORTED", path+".$expr", "Reactive style expressions are unsupported.")
			}
			if context.OnExpr != nil {
				context.OnExpr(exprValue, path+".$expr")
			}
			return
		}
		collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' has an unsupported value object.")
		return
	}
	switch typed := value.(type) {
	case string:
		if spec.Kind == StyleKindEnum {
			if !enumValuesContain(spec.Values, typed) {
				collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' has an invalid enum value.")
			}
			return
		}
		if spec.Kind == StyleKindSizing {
			if !PercentValueRE.MatchString(typed) {
				collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' has an invalid percentage value.")
			}
			return
		}
		collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' does not accept strings.")
		return
	case bool:
		collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' has an invalid value type.")
		return
	}
	if number, ok := asFiniteNumber(value); ok {
		if spec.Kind == StyleKindEnum || spec.Kind == StyleKindToken {
			collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' expects an enum/token value.")
			return
		}
		if !checkRange(spec, number) {
			collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' is out of range.")
		}
		return
	}
	if _, isFloat := value.(float64); isFloat {
		// NaN/Inf are not finite numbers; JS falls through typeof === 'number' and reports out of range.
		collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' is out of range.")
		return
	}
	collector.Add("STYLE_VALUE_INVALID", path, "Style property '"+prop+"' has an invalid value type.")
}

func validateLayerProperty(
	prop string,
	value any,
	path string,
	context StyleValidationContext,
	collector *StyleCollector,
) {
	spec, ok := StyleProperties[prop]
	if !ok {
		return
	}
	profile := context.Gate.Profile
	if spec.Group == StyleGroupLayout && !FlexLayoutSupported(profile, prop) {
		collector.Add("PROFILE_STYLE_UNSUPPORTED", path, "Layout property '"+prop+"' is unsupported on "+formatProfile(profile)+".")
	}
	if spec.VisibilityProperty && !VisibilitySupported(profile) {
		collector.Add("PROFILE_STYLE_UNSUPPORTED", path, "Property '"+prop+"' is unsupported on "+formatProfile(profile)+".")
	}
	if spec.OverflowProperty && !OverflowSupported(profile) {
		collector.Add("PROFILE_STYLE_UNSUPPORTED", path, "Property '"+prop+"' is unsupported on "+formatProfile(profile)+".")
	}
	if StyleBreakPropertySet[prop] && !BreakPropertiesSupported(context.Gate) {
		collector.Add("PROFILE_STYLE_UNSUPPORTED", path, "Print break property '"+prop+"' is unsupported on "+formatProfile(profile)+".")
	}
	validatePropertyValue(prop, spec, value, path, context, collector)
}

// ValidateStylePropertyValue mirrors validateStylePropertyValue in src/style/validate.ts.
func ValidateStylePropertyValue(prop string, value any, path string, gate StyleGate, tokens map[string]bool) []expressions.Diagnostic {
	collector := &StyleCollector{Diagnostics: []expressions.Diagnostic{}}
	if !IsStylePropertyName(prop) {
		collector.Add("STYLE_UNKNOWN_PROPERTY", path, "Unknown style property '"+prop+"'.")
		return collector.Diagnostics
	}
	validateLayerProperty(prop, value, path, StyleValidationContext{Gate: gate, Tokens: tokens}, collector)
	return collector.Diagnostics
}

// ValidateLayer mirrors validateLayer in src/style/validate.ts.
func ValidateLayer(layer any, path string, context StyleValidationContext, collector *StyleCollector) {
	record, ok := asRecord(layer)
	if !ok {
		collector.Add("STYLE_VALUE_INVALID", path, "Style layer must be an object.")
		return
	}
	if len(record) == 0 {
		collector.Add("STYLE_VALUE_INVALID", path, "Style layer must not be empty.")
		return
	}
	for _, prop := range sortedKeys(record) {
		value := record[prop]
		propPath := path + "." + prop
		if StyleReservedSet[prop] {
			collector.Add("STYLE_UNKNOWN_PROPERTY", propPath, "Reserved style key '"+prop+"' is not allowed inside a layer.")
			continue
		}
		if !IsStylePropertyName(prop) {
			collector.Add("STYLE_UNKNOWN_PROPERTY", propPath, "Unknown style property '"+prop+"'.")
			continue
		}
		if !StyleLayerPropertySet[prop] {
			collector.Add("STYLE_VALUE_INVALID", propPath, "Property '"+prop+"' is only valid in the base style layer.")
			continue
		}
		validateLayerProperty(prop, value, propPath, context, collector)
	}
}

func validateStateOrBreakpointMap(
	kind string,
	value any,
	path string,
	context StyleValidationContext,
	collector *StyleCollector,
) {
	record, ok := asRecord(value)
	if !ok {
		collector.Add("STYLE_VALUE_INVALID", path, "Style '"+kind+"' must be an object.")
		return
	}
	if len(record) == 0 {
		collector.Add("STYLE_VALUE_INVALID", path, "Style '"+kind+"' must not be empty.")
		return
	}
	if kind == "containerBreakpoints" {
		if context.HasAncestorContainer != nil && !*context.HasAncestorContainer {
			collector.Add(
				"STYLE_CONTAINER_INVALID",
				path,
				"containerBreakpoints requires an ancestor node with a container style.",
			)
		}
		if !FeatureSupported(context.Gate, "containerQueries", "") {
			collector.Add("PROFILE_STYLE_UNSUPPORTED", path, "Container queries are unsupported on this profile.")
		}
	} else if kind == "states" && !StatesSupported(context.Gate) {
		collector.Add("PROFILE_STYLE_UNSUPPORTED", path, "Style states are unsupported on this profile.")
	} else if kind == "breakpoints" && !BreakpointsSupported(context.Gate) {
		collector.Add("PROFILE_STYLE_UNSUPPORTED", path, "Style breakpoints are unsupported on this profile.")
	}
	for _, name := range sortedKeys(record) {
		layer := record[name]
		entryPath := path + "." + name
		if kind == "states" {
			if !StyleStateSet[name] {
				collector.Add("STYLE_STATE_UNKNOWN", entryPath, "Unknown style state '"+name+"'.")
			} else if !FeatureSupported(context.Gate, "states", name) {
				collector.Add("PROFILE_STYLE_UNSUPPORTED", entryPath, "Style state '"+name+"' is unsupported on this profile.")
			}
		} else {
			if !StyleBreakpointSet[name] {
				collector.Add("STYLE_BREAKPOINT_UNKNOWN", entryPath, "Unknown style breakpoint '"+name+"'.")
			} else if kind == "breakpoints" && !FeatureSupported(context.Gate, "breakpoints", name) {
				collector.Add("PROFILE_STYLE_UNSUPPORTED", entryPath, "Style breakpoint '"+name+"' is unsupported on this profile.")
			} else if kind == "containerBreakpoints" && !FeatureSupported(context.Gate, "containerQueries", "") {
				collector.Add("PROFILE_STYLE_UNSUPPORTED", entryPath, "Container queries are unsupported on this profile.")
			}
		}
		ValidateLayer(layer, entryPath, context, collector)
	}
}

// ValidateContainer mirrors validateContainer in src/style/validate.ts.
func ValidateContainer(value any, path string, gate StyleGate) []expressions.Diagnostic {
	collector := &StyleCollector{Diagnostics: []expressions.Diagnostic{}}
	record, ok := asRecord(value)
	if !ok {
		collector.Add("STYLE_CONTAINER_INVALID", path, "Style container must be an object.")
		return collector.Diagnostics
	}
	for _, key := range sortedKeys(record) {
		if !containerKeys[key] {
			collector.Add("STYLE_CONTAINER_INVALID", path+"."+key, "Unknown container key '"+key+"'.")
		}
	}
	if nameValue, has := record["name"]; has {
		nameText, isString := nameValue.(string)
		if !isString || !ContainerNameRE.MatchString(nameText) {
			collector.Add("STYLE_CONTAINER_INVALID", path+".name", "Invalid container name.")
		}
	}
	if typeValue, has := record["type"]; has {
		if typeText, ok := typeValue.(string); !ok || typeText != "inline-size" {
			collector.Add("STYLE_CONTAINER_INVALID", path+".type", "Invalid container type.")
		}
	}
	if !FeatureSupported(gate, "containerQueries", "") {
		collector.Add("PROFILE_STYLE_UNSUPPORTED", path, "Container queries are unsupported on this profile.")
	}
	return collector.Diagnostics
}

// ValidateTransition mirrors validateTransition in src/style/validate.ts.
func ValidateTransition(value any, path string, gate StyleGate) []expressions.Diagnostic {
	collector := &StyleCollector{Diagnostics: []expressions.Diagnostic{}}
	record, ok := asRecord(value)
	if !ok {
		collector.Add("STYLE_TRANSITION_INVALID", path, "Style transition must be an object.")
	} else {
		for _, key := range sortedKeys(record) {
			if !transitionKeys[key] {
				collector.Add("STYLE_TRANSITION_INVALID", path+"."+key, "Unknown transition key '"+key+"'.")
			}
		}
		properties := record["properties"]
		if propertiesText, isString := properties.(string); !isString || propertiesText != "all" {
			items, isArray := properties.([]any)
			if !isArray || len(items) == 0 {
				collector.Add("STYLE_TRANSITION_INVALID", path+".properties", "Transition properties must be \"all\" or a non-empty array.")
			} else {
				seen := map[string]bool{}
				for _, item := range items {
					prop, isString := item.(string)
					if !isString || !IsStylePropertyName(prop) {
						collector.Add("STYLE_TRANSITION_INVALID", path+".properties", "Transition property is not in the style catalog.")
						break
					}
					if seen[prop] {
						collector.Add("STYLE_TRANSITION_INVALID", path+".properties", "Transition properties must be unique.")
						break
					}
					seen[prop] = true
				}
			}
		}
		if duration, ok := asFiniteNumber(record["duration"]); !ok || duration < 0 {
			collector.Add("STYLE_TRANSITION_INVALID", path+".duration", "Transition duration must be a number >= 0.")
		}
		if easing, has := record["easing"]; has {
			text, isString := easing.(string)
			if !isString || !StyleEasingSet[text] {
				collector.Add("STYLE_TRANSITION_INVALID", path+".easing", "Invalid transition easing.")
			}
		}
		if delay, has := record["delay"]; has {
			d, ok := asFiniteNumber(delay)
			if !ok || d < 0 {
				collector.Add("STYLE_TRANSITION_INVALID", path+".delay", "Transition delay must be a number >= 0.")
			}
		}
		if reducedMotion, has := record["reducedMotion"]; has {
			text, isString := reducedMotion.(string)
			if !isString || !StyleReducedMotionSet[text] {
				collector.Add("STYLE_TRANSITION_INVALID", path+".reducedMotion", "Invalid transition reducedMotion mode.")
			}
		}
	}
	if !FeatureSupported(gate, "transitions", "") {
		collector.Add("PROFILE_STYLE_UNSUPPORTED", path, "Style transitions are unsupported on this profile.")
	}
	return collector.Diagnostics
}

// ValidateAnimation mirrors validateAnimation in src/style/validate.ts.
func ValidateAnimation(value any, path string, gate StyleGate) []expressions.Diagnostic {
	collector := &StyleCollector{Diagnostics: []expressions.Diagnostic{}}
	record, ok := asRecord(value)
	if !ok {
		collector.Add("STYLE_ANIMATION_INVALID", path, "Style animation must be an object.")
	} else {
		for _, key := range sortedKeys(record) {
			if !animationKeys[key] {
				collector.Add("STYLE_ANIMATION_INVALID", path+"."+key, "Unknown animation key '"+key+"'.")
			}
		}
		name := record["name"]
		nameText, isString := name.(string)
		validName := isString && StyleAnimationSet[nameText]
		if !validName {
			collector.Add("STYLE_ANIMATION_INVALID", path+".name", "Unknown animation name.")
		}
		if duration, ok := asFiniteNumber(record["duration"]); !ok || duration <= 0 {
			collector.Add("STYLE_ANIMATION_INVALID", path+".duration", "Animation duration must be a number > 0.")
		}
		if easing, has := record["easing"]; has {
			text, isString := easing.(string)
			if !isString || !StyleEasingSet[text] {
				collector.Add("STYLE_ANIMATION_INVALID", path+".easing", "Invalid animation easing.")
			}
		}
		if delay, has := record["delay"]; has {
			d, ok := asFiniteNumber(delay)
			if !ok || d < 0 {
				collector.Add("STYLE_ANIMATION_INVALID", path+".delay", "Animation delay must be a number >= 0.")
			}
		}
		if iterations, has := record["iterations"]; has {
			text, isString := iterations.(string)
			if isString && text == "infinite" {
				if !validName || !StyleInfiniteAnimations[nameText] {
					collector.Add("STYLE_ANIMATION_INVALID", path+".iterations", "Infinite iterations are only valid for pulse and spin.")
				}
			} else {
				number, isNumber := asFiniteNumber(iterations)
				if !isNumber || number != math.Trunc(number) || number < 1 {
					collector.Add("STYLE_ANIMATION_INVALID", path+".iterations", "Animation iterations must be a positive integer or \"infinite\".")
				}
			}
		}
		if direction, has := record["direction"]; has {
			text, isString := direction.(string)
			if !isString || !StyleAnimationDirectionSet[text] {
				collector.Add("STYLE_ANIMATION_INVALID", path+".direction", "Invalid animation direction.")
			}
		}
		if reducedMotion, has := record["reducedMotion"]; has {
			text, isString := reducedMotion.(string)
			if !isString || !StyleReducedMotionSet[text] {
				collector.Add("STYLE_ANIMATION_INVALID", path+".reducedMotion", "Invalid animation reducedMotion mode.")
			}
		}
	}
	if !FeatureSupported(gate, "animations", "") {
		collector.Add("PROFILE_STYLE_UNSUPPORTED", path, "Style animations are unsupported on this profile.")
	}
	return collector.Diagnostics
}

// ValidateStyleNode mirrors validateStyleNode in src/style/validate.ts.
func ValidateStyleNode(style any, path string, context StyleValidationContext) []expressions.Diagnostic {
	collector := &StyleCollector{Diagnostics: []expressions.Diagnostic{}}
	record, ok := asRecord(style)
	if !ok {
		collector.Add("STYLE_VALUE_INVALID", path, "Style must be an object.")
		return collector.Diagnostics
	}
	if len(record) == 0 {
		collector.Add("STYLE_VALUE_INVALID", path, "Style must not be empty.")
		return collector.Diagnostics
	}
	for _, key := range sortedKeys(record) {
		value := record[key]
		keyPath := path + "." + key
		switch key {
		case "states", "breakpoints", "containerBreakpoints":
			validateStateOrBreakpointMap(key, value, keyPath, context, collector)
			continue
		case "container":
			for _, diagnostic := range ValidateContainer(value, keyPath, context.Gate) {
				collector.addUnique(diagnostic)
			}
			continue
		case "transition":
			for _, diagnostic := range ValidateTransition(value, keyPath, context.Gate) {
				collector.addUnique(diagnostic)
			}
			continue
		case "animation":
			for _, diagnostic := range ValidateAnimation(value, keyPath, context.Gate) {
				collector.addUnique(diagnostic)
			}
			continue
		}
		if !IsStylePropertyName(key) {
			collector.Add("STYLE_UNKNOWN_PROPERTY", keyPath, "Unknown style property '"+key+"'.")
			continue
		}
		validateLayerProperty(key, value, keyPath, context, collector)
	}
	return collector.Diagnostics
}
