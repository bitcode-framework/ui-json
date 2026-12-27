// Package style implements the ui-json v1 style catalog, className parser,
// style validation and style resolution (port of src/style/*.ts).
package style

import (
	"regexp"
	"sort"
)

// StylePropertyKind mirrors StylePropertyKind in src/style/catalog.ts.
type StylePropertyKind string

const (
	StyleKindNumber StylePropertyKind = "number"
	StyleKindEnum   StylePropertyKind = "enum"
	StyleKindSizing StylePropertyKind = "sizing"
	StyleKindToken  StylePropertyKind = "token"
)

// StylePropertyGroup mirrors StylePropertyGroup in src/style/catalog.ts.
type StylePropertyGroup string

const (
	StyleGroupLayout     StylePropertyGroup = "layout"
	StyleGroupSpacing    StylePropertyGroup = "spacing"
	StyleGroupSizing     StylePropertyGroup = "sizing"
	StyleGroupTypography StylePropertyGroup = "typography"
	StyleGroupSurface    StylePropertyGroup = "surface"
	StyleGroupPrint      StylePropertyGroup = "print"
)

// StylePropertySpec mirrors StylePropertySpec in src/style/catalog.ts.
type StylePropertySpec struct {
	Kind               StylePropertyKind
	Values             []string
	Min                *float64
	ExclusiveMin       bool
	Max                *float64
	TokenNamespace     string
	Group              StylePropertyGroup
	BaseOnly           bool
	VisibilityProperty bool
	OverflowProperty   bool
}

func numPtr(v float64) *float64 { return &v }

func stringSet(items []string) map[string]bool {
	out := make(map[string]bool, len(items))
	for _, item := range items {
		out[item] = true
	}
	return out
}

// StyleStates lists the v1 style states.
var StyleStates = []string{
	"hover",
	"focus",
	"focusVisible",
	"active",
	"disabled",
	"selected",
	"invalid",
}

// StyleStateSet is the set form of StyleStates.
var StyleStateSet = stringSet(StyleStates)

// StyleBreakpoint is one named breakpoint threshold.
type StyleBreakpoint struct {
	Name string
	Min  int
}

// StyleBreakpoints lists the v1 style breakpoints.
var StyleBreakpoints = []StyleBreakpoint{
	{"sm", 640},
	{"md", 768},
	{"lg", 1024},
	{"xl", 1280},
}

// StyleBreakpointNames are the breakpoint names in order.
var StyleBreakpointNames = []string{"sm", "md", "lg", "xl"}

// StyleBreakpointSet is the set form of StyleBreakpointNames.
var StyleBreakpointSet = stringSet(StyleBreakpointNames)

// StyleReservedKeys are keys reserved for non-property style sections.
var StyleReservedKeys = []string{
	"states",
	"breakpoints",
	"containerBreakpoints",
	"container",
	"transition",
	"animation",
}

// StyleReservedSet is the set form of StyleReservedKeys.
var StyleReservedSet = stringSet(StyleReservedKeys)

// StyleAnimations lists the v1 animation names.
var StyleAnimations = []string{
	"fadeIn",
	"fadeOut",
	"slideInUp",
	"slideInDown",
	"slideInLeft",
	"slideInRight",
	"scaleIn",
	"pulse",
	"spin",
}

// StyleAnimationSet is the set form of StyleAnimations.
var StyleAnimationSet = stringSet(StyleAnimations)

// StyleInfiniteAnimations are animations that may use infinite iterations.
var StyleInfiniteAnimations = stringSet([]string{"pulse", "spin"})

// StyleEasings lists the v1 easing keywords.
var StyleEasings = []string{"linear", "ease", "ease-in", "ease-out", "ease-in-out"}

// StyleEasingSet is the set form of StyleEasings.
var StyleEasingSet = stringSet(StyleEasings)

// StyleReducedMotionModes lists the reduced motion modes.
var StyleReducedMotionModes = []string{"disable", "ignore"}

// StyleReducedMotionSet is the set form of StyleReducedMotionModes.
var StyleReducedMotionSet = stringSet(StyleReducedMotionModes)

// StyleAnimationDirections lists the animation directions.
var StyleAnimationDirections = []string{"normal", "reverse", "alternate", "alternate-reverse"}

// StyleAnimationDirectionSet is the set form of StyleAnimationDirections.
var StyleAnimationDirectionSet = stringSet(StyleAnimationDirections)

// StyleBreakProperties lists the print break properties.
var StyleBreakProperties = []string{"breakBefore", "breakAfter", "breakInside"}

// StyleBreakPropertySet is the set form of StyleBreakProperties.
var StyleBreakPropertySet = stringSet(StyleBreakProperties)

// StyleTokenNamespaces lists the v1 token namespaces.
var StyleTokenNamespaces = []string{"color", "space", "radius", "font"}

// TokenRefRE mirrors TOKEN_REF_RE in src/style/catalog.ts.
var TokenRefRE = regexp.MustCompile(`^(color|space|radius|font)\.[a-z0-9][a-z0-9-]*$`)

// DefaultTokenValues mirrors DEFAULT_TOKEN_VALUES in src/style/catalog.ts.
var DefaultTokenValues = map[string]any{
	"color.background":  "#ffffff",
	"color.foreground":  "#0f172a",
	"color.primary":     "#2563eb",
	"color.card":        "#ffffff",
	"color.destructive": "#dc2626",
	"color.accent":      "#f1f5f9",
	"color.border":      "#e2e8f0",
	"space.0":           float64(0),
	"space.1":           float64(4),
	"space.2":           float64(8),
	"space.3":           float64(12),
	"space.4":           float64(16),
	"space.5":           float64(20),
	"space.6":           float64(24),
	"space.8":           float64(32),
	"space.10":          float64(40),
	"space.12":          float64(48),
	"radius.none":       float64(0),
	"radius.sm":         float64(4),
	"radius.md":         float64(8),
	"radius.lg":         float64(12),
	"radius.full":       float64(9999),
	"font.sans":         "system-ui, -apple-system, sans-serif",
	"font.serif":        "ui-serif, Georgia, serif",
	"font.mono":         "ui-monospace, SFMono-Regular, monospace",
}

// DefaultTokens is the set of default token references.
var DefaultTokens = func() map[string]bool {
	out := make(map[string]bool, len(DefaultTokenValues))
	for key := range DefaultTokenValues {
		out[key] = true
	}
	return out
}()

// StyleUtilityScales lists the spacing scale suffixes supported by className utilities.
var StyleUtilityScales = []string{"0", "1", "2", "3", "4", "5", "6", "8", "10", "12"}

// StyleUtilityScaleSet is the set form of StyleUtilityScales.
var StyleUtilityScaleSet = stringSet(StyleUtilityScales)

// StyleColorNames lists the color token names.
var StyleColorNames = []string{
	"background",
	"foreground",
	"primary",
	"card",
	"destructive",
	"accent",
	"border",
}

// StyleColorNameSet is the set form of StyleColorNames.
var StyleColorNameSet = stringSet(StyleColorNames)

// StyleFontNames lists the font token names.
var StyleFontNames = []string{"sans", "serif", "mono"}

// StyleRadiusNames lists the radius token names.
var StyleRadiusNames = []string{"none", "sm", "md", "lg", "full"}

// ShorthandExpansions maps shorthand properties to their expanded sides.
var ShorthandExpansions = map[string][2]string{
	"paddingX": {"paddingLeft", "paddingRight"},
	"paddingY": {"paddingTop", "paddingBottom"},
	"marginX":  {"marginLeft", "marginRight"},
	"marginY":  {"marginTop", "marginBottom"},
}

// ShorthandExpansionOrder keeps the declaration order of ShorthandExpansions.
var ShorthandExpansionOrder = []string{"paddingX", "paddingY", "marginX", "marginY"}

// PercentValueRE mirrors PERCENT_VALUE_RE in src/style/catalog.ts.
var PercentValueRE = regexp.MustCompile(`^(100(\.0+)?|[0-9]{1,2}(\.[0-9]+)?)%$`)

// ContainerNameRE mirrors CONTAINER_NAME_RE in src/style/catalog.ts.
var ContainerNameRE = regexp.MustCompile(`^[a-z][a-zA-Z0-9_-]*$`)

// StyleProperties is the complete v1 style property catalog.
var StyleProperties = buildCatalog()

// StylePropertyNames lists catalog property names.
var StylePropertyNames = func() []string {
	out := make([]string, 0, len(StyleProperties))
	for name := range StyleProperties {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}()

// StylePropertySet is the set form of StylePropertyNames.
var StylePropertySet = stringSet(StylePropertyNames)

// StyleLayerPropertySet lists properties allowed inside style layers.
var StyleLayerPropertySet = func() map[string]bool {
	out := map[string]bool{}
	for name, spec := range StyleProperties {
		if !spec.BaseOnly {
			out[name] = true
		}
	}
	return out
}()

// IsReservedStyleKey mirrors isReservedStyleKey in src/style/catalog.ts.
func IsReservedStyleKey(key string) bool {
	return StyleReservedSet[key]
}

// IsStylePropertyName mirrors isStylePropertyName in src/style/catalog.ts.
func IsStylePropertyName(key string) bool {
	return StylePropertySet[key]
}

// TokenNamespaceForProperty mirrors tokenNamespaceForProperty in src/style/catalog.ts.
func TokenNamespaceForProperty(prop string) (string, bool) {
	spec, ok := StyleProperties[prop]
	if !ok {
		return "", false
	}
	if spec.TokenNamespace == "" {
		return "", false
	}
	return spec.TokenNamespace, true
}

func buildCatalog() map[string]StylePropertySpec {
	catalog := map[string]StylePropertySpec{}
	setEnum := func(prop string, values []string, group StylePropertyGroup) {
		catalog[prop] = StylePropertySpec{Kind: StyleKindEnum, Values: values, Group: group}
	}

	layoutEnums := []struct {
		prop   string
		values []string
	}{
		{"display", []string{"flex", "none"}},
		{"flexDirection", []string{"row", "row-reverse", "column", "column-reverse"}},
		{"flexWrap", []string{"nowrap", "wrap", "wrap-reverse"}},
		{"justifyContent", []string{"flex-start", "center", "flex-end", "space-between", "space-around", "space-evenly"}},
		{"alignItems", []string{"flex-start", "center", "flex-end", "stretch", "baseline"}},
		{"alignSelf", []string{"auto", "flex-start", "center", "flex-end", "stretch", "baseline"}},
	}
	for _, entry := range layoutEnums {
		setEnum(entry.prop, entry.values, StyleGroupLayout)
	}
	for _, prop := range []string{"gap", "rowGap", "columnGap"} {
		catalog[prop] = StylePropertySpec{
			Kind:           StyleKindNumber,
			Min:            numPtr(0),
			TokenNamespace: "space",
			Group:          StyleGroupLayout,
		}
	}

	spaceProperties := []string{
		"padding",
		"paddingTop",
		"paddingRight",
		"paddingBottom",
		"paddingLeft",
		"paddingX",
		"paddingY",
		"margin",
		"marginTop",
		"marginRight",
		"marginBottom",
		"marginLeft",
		"marginX",
		"marginY",
		"borderWidth",
	}
	paddingProperties := stringSet([]string{
		"padding",
		"paddingTop",
		"paddingRight",
		"paddingBottom",
		"paddingLeft",
		"paddingX",
		"paddingY",
	})
	for _, prop := range spaceProperties {
		spec := StylePropertySpec{
			Kind:           StyleKindNumber,
			TokenNamespace: "space",
			Group:          StyleGroupSpacing,
		}
		if paddingProperties[prop] {
			spec.Min = numPtr(0)
		}
		catalog[prop] = spec
	}

	for _, prop := range []string{"width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight"} {
		catalog[prop] = StylePropertySpec{
			Kind:           StyleKindSizing,
			Min:            numPtr(0),
			TokenNamespace: "space",
			Group:          StyleGroupSizing,
		}
	}

	catalog["fontSize"] = StylePropertySpec{
		Kind:         StyleKindNumber,
		ExclusiveMin: true,
		Min:          numPtr(0),
		Group:        StyleGroupTypography,
	}

	typographyEnums := []struct {
		prop   string
		values []string
	}{
		{"fontWeight", []string{"normal", "medium", "semibold", "bold"}},
		{"textAlign", []string{"left", "center", "right", "justify"}},
		{"textDecoration", []string{"none", "underline", "line-through"}},
		{"textTransform", []string{"none", "uppercase", "lowercase", "capitalize"}},
	}
	for _, entry := range typographyEnums {
		setEnum(entry.prop, entry.values, StyleGroupTypography)
	}

	catalog["fontFamily"] = StylePropertySpec{
		Kind:           StyleKindToken,
		TokenNamespace: "font",
		Group:          StyleGroupTypography,
	}
	catalog["lineHeight"] = StylePropertySpec{
		Kind:         StyleKindNumber,
		ExclusiveMin: true,
		Min:          numPtr(0),
		Group:        StyleGroupTypography,
	}
	catalog["letterSpacing"] = StylePropertySpec{Kind: StyleKindNumber, Group: StyleGroupTypography}
	catalog["color"] = StylePropertySpec{
		Kind:           StyleKindToken,
		TokenNamespace: "color",
		Group:          StyleGroupTypography,
	}
	catalog["backgroundColor"] = StylePropertySpec{
		Kind:           StyleKindToken,
		TokenNamespace: "color",
		Group:          StyleGroupSurface,
	}
	catalog["borderColor"] = StylePropertySpec{
		Kind:           StyleKindToken,
		TokenNamespace: "color",
		Group:          StyleGroupSurface,
	}
	catalog["borderRadius"] = StylePropertySpec{
		Kind:           StyleKindNumber,
		Min:            numPtr(0),
		TokenNamespace: "radius",
		Group:          StyleGroupSurface,
	}

	surfaceEnums := []struct {
		prop   string
		values []string
	}{
		{"borderStyle", []string{"solid", "none"}},
		{"overflow", []string{"visible", "hidden"}},
		{"visibility", []string{"visible", "hidden"}},
	}
	for _, entry := range surfaceEnums {
		spec := StylePropertySpec{Kind: StyleKindEnum, Values: entry.values, Group: StyleGroupSurface}
		if entry.prop == "visibility" {
			spec.VisibilityProperty = true
		}
		if entry.prop == "overflow" {
			spec.OverflowProperty = true
		}
		catalog[entry.prop] = spec
	}

	catalog["opacity"] = StylePropertySpec{
		Kind:  StyleKindNumber,
		Min:   numPtr(0),
		Max:   numPtr(1),
		Group: StyleGroupSurface,
	}

	breakEnum := []string{"auto", "avoid", "page", "column"}
	for _, prop := range StyleBreakProperties {
		catalog[prop] = StylePropertySpec{
			Kind:     StyleKindEnum,
			Values:   breakEnum,
			Group:    StyleGroupPrint,
			BaseOnly: true,
		}
	}
	return catalog
}
