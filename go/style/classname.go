package style

import (
	"regexp"
	"strings"

	"github.com/bitcode-framework/ui-json/go/expressions"
)

// ClassNameLayers mirrors ClassNameLayers in src/style/classname.ts.
type ClassNameLayers struct {
	Base                 map[string]any
	States               map[string]any
	Breakpoints          map[string]any
	ContainerBreakpoints map[string]any
}

// ClassNameParseResult mirrors ClassNameParseResult in src/style/classname.ts.
type ClassNameParseResult struct {
	Layers      ClassNameLayers
	Diagnostics []expressions.Diagnostic
}

type utilityMatch struct {
	property string
	value    any
}

var statePrefixes = map[string]string{
	"hover":         "hover",
	"focus":         "focus",
	"focus-visible": "focusVisible",
	"active":        "active",
	"disabled":      "disabled",
	"selected":      "selected",
	"invalid":       "invalid",
}

var containerPrefixToName = map[string]string{
	"cq-sm": "sm",
	"cq-md": "md",
	"cq-lg": "lg",
	"cq-xl": "xl",
}

func tokenValue(prefix, name string) map[string]any {
	return map[string]any{"$token": prefix + "." + name}
}

func scaleSuffix(core, prefix string) (string, bool) {
	if !strings.HasPrefix(core, prefix+"-") {
		return "", false
	}
	suffix := core[len(prefix)+1:]
	if StyleUtilityScaleSet[suffix] {
		return suffix, true
	}
	return "", false
}

var displayUtilities = map[string]utilityMatch{
	"flex":   {property: "display", value: "flex"},
	"hidden": {property: "display", value: "none"},
}

var flexDirectionUtilities = map[string]utilityMatch{
	"flex-row":         {property: "flexDirection", value: "row"},
	"flex-row-reverse": {property: "flexDirection", value: "row-reverse"},
	"flex-col":         {property: "flexDirection", value: "column"},
	"flex-col-reverse": {property: "flexDirection", value: "column-reverse"},
}

var flexWrapUtilities = map[string]utilityMatch{
	"flex-wrap":         {property: "flexWrap", value: "wrap"},
	"flex-wrap-reverse": {property: "flexWrap", value: "wrap-reverse"},
	"flex-nowrap":       {property: "flexWrap", value: "nowrap"},
}

var alignItemsValues = map[string]string{
	"start":    "flex-start",
	"center":   "center",
	"end":      "flex-end",
	"stretch":  "stretch",
	"baseline": "baseline",
}

var justifyContentValues = map[string]string{
	"start":   "flex-start",
	"center":  "center",
	"end":     "flex-end",
	"between": "space-between",
	"around":  "space-around",
	"evenly":  "space-evenly",
}

var alignSelfValues = map[string]string{
	"auto":     "auto",
	"start":    "flex-start",
	"center":   "center",
	"end":      "flex-end",
	"stretch":  "stretch",
	"baseline": "baseline",
}

var paddingShorthands = map[string]string{
	"p":  "padding",
	"px": "paddingX",
	"py": "paddingY",
	"pt": "paddingTop",
	"pr": "paddingRight",
	"pb": "paddingBottom",
	"pl": "paddingLeft",
}

var marginShorthands = map[string]string{
	"m":  "margin",
	"mx": "marginX",
	"my": "marginY",
	"mt": "marginTop",
	"mr": "marginRight",
	"mb": "marginBottom",
	"ml": "marginLeft",
}

var sizingShorthands = map[string]string{
	"w":     "width",
	"h":     "height",
	"min-w": "minWidth",
	"min-h": "minHeight",
	"max-w": "maxWidth",
	"max-h": "maxHeight",
}

var sizePercentUtilities = map[string]utilityMatch{
	"w-full": {property: "width", value: "100%"},
	"w-half": {property: "width", value: "50%"},
	"h-full": {property: "height", value: "100%"},
	"h-half": {property: "height", value: "50%"},
}

var fontSizeUtilities = map[string]float64{
	"xs": 12,
	"sm": 14,
	"md": 16,
	"lg": 20,
	"xl": 24,
}

var fontWeightUtilities = map[string]utilityMatch{
	"font-normal":   {property: "fontWeight", value: "normal"},
	"font-medium":   {property: "fontWeight", value: "medium"},
	"font-semibold": {property: "fontWeight", value: "semibold"},
	"font-bold":     {property: "fontWeight", value: "bold"},
}

var lineHeights = map[string]float64{
	"leading-tight":  1.25,
	"leading-normal": 1.5,
	"leading-loose":  1.75,
}

var letterSpacings = map[string]float64{
	"tracking-tight":  -0.5,
	"tracking-normal": 0,
	"tracking-wide":   0.5,
}

var fontFamilies = map[string]utilityMatch{
	"font-sans":  {property: "fontFamily", value: map[string]any{"$token": "font.sans"}},
	"font-serif": {property: "fontFamily", value: map[string]any{"$token": "font.serif"}},
	"font-mono":  {property: "fontFamily", value: map[string]any{"$token": "font.mono"}},
}

var textAlignValues = map[string]string{
	"left":    "left",
	"center":  "center",
	"right":   "right",
	"justify": "justify",
}

var textDecorationUtilities = map[string]utilityMatch{
	"underline":    {property: "textDecoration", value: "underline"},
	"line-through": {property: "textDecoration", value: "line-through"},
	"no-underline": {property: "textDecoration", value: "none"},
}

var textTransformUtilities = map[string]utilityMatch{
	"uppercase":   {property: "textTransform", value: "uppercase"},
	"lowercase":   {property: "textTransform", value: "lowercase"},
	"capitalize":  {property: "textTransform", value: "capitalize"},
	"normal-case": {property: "textTransform", value: "none"},
}

var borderWidthUtilities = map[string]utilityMatch{
	"border-0": {property: "borderWidth", value: float64(0)},
	"border":   {property: "borderWidth", value: float64(1)},
	"border-2": {property: "borderWidth", value: float64(2)},
	"border-4": {property: "borderWidth", value: float64(4)},
}

var borderStyleUtilities = map[string]utilityMatch{
	"border-solid": {property: "borderStyle", value: "solid"},
	"border-none":  {property: "borderStyle", value: "none"},
}

var radiusNames = stringSet([]string{"none", "sm", "md", "lg", "full"})

var opacityUtilities = map[string]float64{
	"opacity-0":   0,
	"opacity-25":  0.25,
	"opacity-50":  0.5,
	"opacity-75":  0.75,
	"opacity-100": 1,
}

var overflowUtilities = map[string]utilityMatch{
	"overflow-visible": {property: "overflow", value: "visible"},
	"overflow-hidden":  {property: "overflow", value: "hidden"},
	"visible":          {property: "visibility", value: "visible"},
	"invisible":        {property: "visibility", value: "hidden"},
}

var breakSuffixes = stringSet([]string{"auto", "avoid", "page", "column"})

var breakPrefixes = []struct {
	prefix string
	prop   string
}{
	{"break-before-", "breakBefore"},
	{"break-after-", "breakAfter"},
	{"break-inside-", "breakInside"},
}

func exactUtility(core string, table map[string]utilityMatch) (utilityMatch, bool) {
	match, ok := table[core]
	return match, ok
}

func matchUtility(core string) (utilityMatch, bool) {
	if direct, ok := exactUtility(core, displayUtilities); ok {
		return direct, true
	}
	if direction, ok := exactUtility(core, flexDirectionUtilities); ok {
		return direction, true
	}
	if wrap, ok := exactUtility(core, flexWrapUtilities); ok {
		return wrap, true
	}

	if strings.HasPrefix(core, "items-") {
		suffix := core[len("items-"):]
		if value, ok := alignItemsValues[suffix]; ok {
			return utilityMatch{property: "alignItems", value: value}, true
		}
	}
	if strings.HasPrefix(core, "justify-") {
		suffix := core[len("justify-"):]
		if value, ok := justifyContentValues[suffix]; ok {
			return utilityMatch{property: "justifyContent", value: value}, true
		}
	}
	if strings.HasPrefix(core, "self-") {
		suffix := core[len("self-"):]
		if value, ok := alignSelfValues[suffix]; ok {
			return utilityMatch{property: "alignSelf", value: value}, true
		}
	}

	gapPrefixes := []struct {
		prefix string
		prop   string
	}{
		{"gap", "gap"},
		{"row-gap", "rowGap"},
		{"col-gap", "columnGap"},
	}
	for _, entry := range gapPrefixes {
		if suffix, ok := scaleSuffix(core, entry.prefix); ok {
			return utilityMatch{property: entry.prop, value: tokenValue("space", suffix)}, true
		}
	}

	for _, prefix := range []string{"p", "px", "py", "pt", "pr", "pb", "pl"} {
		if suffix, ok := scaleSuffix(core, prefix); ok {
			return utilityMatch{property: paddingShorthands[prefix], value: tokenValue("space", suffix)}, true
		}
	}
	for _, prefix := range []string{"m", "mx", "my", "mt", "mr", "mb", "ml"} {
		if suffix, ok := scaleSuffix(core, prefix); ok {
			return utilityMatch{property: marginShorthands[prefix], value: tokenValue("space", suffix)}, true
		}
	}
	for _, prefix := range []string{"w", "h", "min-w", "min-h", "max-w", "max-h"} {
		if suffix, ok := scaleSuffix(core, prefix); ok {
			return utilityMatch{property: sizingShorthands[prefix], value: tokenValue("space", suffix)}, true
		}
	}
	if percent, ok := exactUtility(core, sizePercentUtilities); ok {
		return percent, true
	}

	if strings.HasPrefix(core, "text-") {
		suffix := core[len("text-"):]
		if size, ok := fontSizeUtilities[suffix]; ok {
			return utilityMatch{property: "fontSize", value: size}, true
		}
	}
	if weight, ok := exactUtility(core, fontWeightUtilities); ok {
		return weight, true
	}
	if value, ok := lineHeights[core]; ok {
		return utilityMatch{property: "lineHeight", value: value}, true
	}
	if value, ok := letterSpacings[core]; ok {
		return utilityMatch{property: "letterSpacing", value: value}, true
	}
	if family, ok := exactUtility(core, fontFamilies); ok {
		return family, true
	}
	if strings.HasPrefix(core, "text-") {
		suffix := core[len("text-"):]
		if value, ok := textAlignValues[suffix]; ok {
			return utilityMatch{property: "textAlign", value: value}, true
		}
	}
	if decoration, ok := exactUtility(core, textDecorationUtilities); ok {
		return decoration, true
	}
	if transform, ok := exactUtility(core, textTransformUtilities); ok {
		return transform, true
	}

	colorPrefixes := []struct {
		prefix string
		prop   string
	}{
		{"text-", "color"},
		{"bg-", "backgroundColor"},
		{"border-", "borderColor"},
	}
	for _, entry := range colorPrefixes {
		if strings.HasPrefix(core, entry.prefix) {
			suffix := core[len(entry.prefix):]
			if StyleColorNameSet[suffix] {
				return utilityMatch{property: entry.prop, value: tokenValue("color", suffix)}, true
			}
		}
	}

	if width, ok := exactUtility(core, borderWidthUtilities); ok {
		return width, true
	}
	if borderStyle, ok := exactUtility(core, borderStyleUtilities); ok {
		return borderStyle, true
	}

	if strings.HasPrefix(core, "rounded-") {
		suffix := core[len("rounded-"):]
		if radiusNames[suffix] {
			return utilityMatch{property: "borderRadius", value: tokenValue("radius", suffix)}, true
		}
	}
	if value, ok := opacityUtilities[core]; ok {
		return utilityMatch{property: "opacity", value: value}, true
	}
	if overflow, ok := exactUtility(core, overflowUtilities); ok {
		return overflow, true
	}

	for _, entry := range breakPrefixes {
		if strings.HasPrefix(core, entry.prefix) {
			suffix := core[len(entry.prefix):]
			if breakSuffixes[suffix] {
				return utilityMatch{property: entry.prop, value: suffix}, true
			}
		}
	}
	return utilityMatch{}, false
}

func emptyClassNameLayers() ClassNameLayers {
	return ClassNameLayers{
		Base:                 map[string]any{},
		States:               map[string]any{},
		Breakpoints:          map[string]any{},
		ContainerBreakpoints: map[string]any{},
	}
}

var (
	classNameTrimRe     = regexp.MustCompile(`^[ \t]+|[ \t]+$`)
	classNameSplitRe    = regexp.MustCompile(`[ \t]+`)
	jsWhitespacePattern = regexp.MustCompile(`[\t\n\v\f\r \x{00a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]`)
)

// ParseClassName mirrors parseClassName in src/style/classname.ts.
func ParseClassName(className any, path string, gate StyleGate, tokens map[string]bool) ClassNameParseResult {
	layers := emptyClassNameLayers()
	diagnostics := []expressions.Diagnostic{}
	seen := map[string]bool{}
	add := func(code, p, message string) {
		key := code + "|" + p
		if seen[key] {
			return
		}
		seen[key] = true
		diagnostics = append(diagnostics, expressions.MakeDiagnostic(code, p, message))
	}
	push := func(items []expressions.Diagnostic) {
		for _, item := range items {
			key := item.Code + "|" + item.Path
			if seen[key] {
				continue
			}
			seen[key] = true
			diagnostics = append(diagnostics, item)
		}
	}
	classNameText, isString := className.(string)
	if !isString {
		add("STYLE_CLASS_UNKNOWN", path, "className must be a literal string.")
		return ClassNameParseResult{Layers: layers, Diagnostics: diagnostics}
	}
	trimmed := classNameTrimRe.ReplaceAllString(classNameText, "")
	if len(trimmed) == 0 {
		add("STYLE_CLASS_UNKNOWN", path, "className must not be empty.")
		return ClassNameParseResult{Layers: layers, Diagnostics: diagnostics}
	}
	withoutSpaces := strings.ReplaceAll(strings.ReplaceAll(trimmed, " ", ""), "\t", "")
	if jsWhitespacePattern.MatchString(withoutSpaces) {
		add("STYLE_CLASS_UNKNOWN", path, "className contains unsupported whitespace.")
		return ClassNameParseResult{Layers: layers, Diagnostics: diagnostics}
	}
	tokenList := classNameSplitRe.Split(trimmed, -1)
	tokenSet := tokens
	if tokenSet == nil {
		tokenSet = DefaultTokens
	}
	for _, raw := range tokenList {
		parts := strings.Split(raw, ":")
		var stateName *string
		var breakpointName *string
		var containerName *string
		var core *string
		if len(parts) == 1 {
			value := parts[0]
			core = &value
		} else if len(parts) == 2 {
			first := parts[0]
			second := parts[1]
			if name, ok := statePrefixes[first]; ok {
				value := name
				stateName = &value
				coreValue := second
				core = &coreValue
			} else if StyleBreakpointSet[first] {
				value := first
				breakpointName = &value
				coreValue := second
				core = &coreValue
			} else if name, ok := containerPrefixToName[first]; ok {
				value := name
				containerName = &value
				coreValue := second
				core = &coreValue
			}
		}
		if core == nil || len(*core) == 0 {
			add("STYLE_CLASS_UNKNOWN", path, "Unknown className utility '"+raw+"'.")
			continue
		}
		match, ok := matchUtility(*core)
		if !ok {
			add("STYLE_CLASS_UNKNOWN", path, "Unknown className utility '"+raw+"'.")
			continue
		}
		utilityPath := path + "." + raw
		var target map[string]any
		if stateName != nil {
			if !FeatureSupported(gate, "states", *stateName) {
				add("PROFILE_STYLE_UNSUPPORTED", utilityPath, "Style state utility '"+raw+"' is unsupported on this profile.")
			}
			bucket, exists := layers.States[*stateName].(map[string]any)
			if !exists {
				bucket = map[string]any{}
				layers.States[*stateName] = bucket
			}
			target = bucket
		} else if breakpointName != nil {
			if !FeatureSupported(gate, "breakpoints", *breakpointName) {
				add("PROFILE_STYLE_UNSUPPORTED", utilityPath, "Breakpoint utility '"+raw+"' is unsupported on this profile.")
			}
			bucket, exists := layers.Breakpoints[*breakpointName].(map[string]any)
			if !exists {
				bucket = map[string]any{}
				layers.Breakpoints[*breakpointName] = bucket
			}
			target = bucket
		} else if containerName != nil {
			if !FeatureSupported(gate, "containerQueries", "") {
				add("PROFILE_STYLE_UNSUPPORTED", utilityPath, "Container query utility '"+raw+"' is unsupported on this profile.")
			}
			bucket, exists := layers.ContainerBreakpoints[*containerName].(map[string]any)
			if !exists {
				bucket = map[string]any{}
				layers.ContainerBreakpoints[*containerName] = bucket
			}
			target = bucket
		} else {
			target = layers.Base
		}
		if existing, exists := target[match.property]; exists {
			if expressions.DeepEqual(existing, match.value) {
				continue
			}
			add("STYLE_VALUE_INVALID", utilityPath, "Conflicting className utilities target '"+match.property+"'.")
			continue
		}
		target[match.property] = match.value
		push(ValidateStylePropertyValue(match.property, match.value, utilityPath, gate, tokenSet))
	}
	return ClassNameParseResult{Layers: layers, Diagnostics: diagnostics}
}

// ClassNameToStyle mirrors classNameToStyle in src/style/classname.ts.
func ClassNameToStyle(className any, path string, gate StyleGate) map[string]any {
	if _, ok := className.(string); !ok {
		return nil
	}
	parsed := ParseClassName(className, path, gate, nil)
	style := map[string]any{}
	if len(parsed.Layers.Base) > 0 {
		for key, value := range parsed.Layers.Base {
			style[key] = value
		}
	}
	if len(parsed.Layers.States) > 0 {
		style["states"] = parsed.Layers.States
	}
	if len(parsed.Layers.Breakpoints) > 0 {
		style["breakpoints"] = parsed.Layers.Breakpoints
	}
	if len(parsed.Layers.ContainerBreakpoints) > 0 {
		style["containerBreakpoints"] = parsed.Layers.ContainerBreakpoints
	}
	if len(style) == 0 {
		return nil
	}
	return style
}
