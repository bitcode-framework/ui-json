// Package profile implements profile capability manifests and baselines,
// mirroring src/profile/*.
package profile

import (
	"sort"
	"strings"

	"github.com/bitcode-framework/ui-json/go/components"
	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/style"
)

// ActionTypeNames mirrors ACTION_TYPE_NAMES.
var ActionTypeNames = []string{"operation", "model", "url", "local", "handler", "ref", "command"}

// ActionTypeSet mirrors ACTION_TYPE_SET.
var ActionTypeSet = setOf(ActionTypeNames)

// EffectTypeNames mirrors EFFECT_TYPE_NAMES.
var EffectTypeNames = []string{
	"setValue", "setMeta", "setError", "resetForm", "refreshDataSource",
	"invalidateKey", "toast", "navigate", "emit", "focus", "scrollTo", "measure",
}

// EffectTypeSet mirrors EFFECT_TYPE_SET.
var EffectTypeSet = setOf(EffectTypeNames)

// ImperativeEffects mirrors IMPERATIVE_EFFECTS.
var ImperativeEffects = setOf([]string{"focus", "scrollTo", "measure"})

// PrintForbiddenEffects mirrors PRINT_FORBIDDEN_EFFECTS.
var PrintForbiddenEffects = setOf([]string{"focus", "scrollTo", "measure", "navigate"})

// LayerHActionTypes mirrors LAYER_H_ACTION_TYPES.
var LayerHActionTypes = setOf([]string{"handler", "ref"})

func setOf(items []string) map[string]bool {
	out := make(map[string]bool, len(items))
	for _, item := range items {
		out[item] = true
	}
	return out
}

// ProfileStylesCapability mirrors ProfileStylesCapability.
type ProfileStylesCapability = style.ProfileStyleDeclaration

// ProfileCapabilities mirrors ProfileCapabilities.
type ProfileCapabilities struct {
	RawHTML       bool
	LayerH        bool
	Actions       []string
	Effects       []string
	HasEffects    bool
	Components    []string
	HasComponents bool
	Styles        *style.ProfileStyleDeclaration
	HasStyles     bool
}

// ProfileManifest mirrors ProfileManifest.
type ProfileManifest struct {
	Profile      string
	Description  *string
	Capabilities ProfileCapabilities
	Raw          map[string]any
}

// NormalizedProfileCapabilities mirrors NormalizedProfileCapabilities.
type NormalizedProfileCapabilities struct {
	Profile       string
	RawHTML       bool
	LayerH        bool
	Actions       []string
	Effects       []string
	HasEffects    bool
	Components    []string
	HasComponents bool
	Styles        *style.ProfileStyleDeclaration
}

// ResolvedProfile mirrors ResolvedProfile.
type ResolvedProfile struct {
	Profile      *string
	Manifest     *ProfileManifest
	Capabilities *NormalizedProfileCapabilities
	Diagnostics  []expressions.Diagnostic
}

var profileTopFields = setOf([]string{"profile", "description", "capabilities"})
var capabilityFields = setOf([]string{"rawHtml", "layerH", "actions", "effects", "components", "styles"})
var styleFields = setOf([]string{
	"reactive", "states", "breakpoints", "containerQueries", "transitions", "animations", "printBreaks",
})

// ProfileCollector mirrors ProfileCollector.
type ProfileCollector struct {
	Items []expressions.Diagnostic
	seen  map[string]bool
}

// Add records a diagnostic deduplicated by code+path.
func (c *ProfileCollector) Add(code, path, message string) {
	if c.seen == nil {
		c.seen = map[string]bool{}
	}
	key := code + "|" + path
	if c.seen[key] {
		return
	}
	c.seen[key] = true
	c.Items = append(c.Items, expressions.MakeDiagnostic(code, path, message))
}

func checkStringArray(value any, path string, out *ProfileCollector, allowed map[string]bool, label string) []string {
	items, ok := value.([]any)
	if !ok {
		out.Add("UI_SCHEMA_INVALID", path, label+" must be an array.")
		return nil
	}
	seen := map[string]bool{}
	result := []string{}
	for index, item := range items {
		itemPath := path + "[" + itoa(index) + "]"
		text, ok := item.(string)
		if !ok || !allowed[text] {
			out.Add("UI_SCHEMA_INVALID", itemPath, label+" entry is not a valid value.")
			continue
		}
		if seen[text] {
			out.Add("UI_SCHEMA_INVALID", itemPath, label+" entries must be unique.")
			continue
		}
		seen[text] = true
		result = append(result, text)
	}
	return result
}

func itoa(i int) string {
	if i == 0 {
		return "0"
	}
	neg := i < 0
	if neg {
		i = -i
	}
	buf := [20]byte{}
	pos := len(buf)
	for i > 0 {
		pos--
		buf[pos] = byte('0' + i%10)
		i /= 10
	}
	if neg {
		pos--
		buf[pos] = '-'
	}
	return string(buf[pos:])
}

func validateStylesCapability(value any, path string, out *ProfileCollector) map[string]any {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_SCHEMA_INVALID", path, "styles capability must be an object.")
		return nil
	}
	for _, key := range sortedKeys(record) {
		if !styleFields[key] {
			out.Add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown styles capability field '"+key+"'.")
		}
	}
	for _, flag := range []string{"reactive", "containerQueries", "transitions", "animations", "printBreaks"} {
		if v, ok := record[flag]; ok {
			if _, isBool := v.(bool); !isBool {
				out.Add("UI_SCHEMA_INVALID", path+"."+flag, "styles."+flag+" must be a boolean.")
			}
		}
	}
	if v, ok := record["states"]; ok {
		checkStringArray(v, path+".states", out, style.StyleStateSet, "styles.states")
	}
	if v, ok := record["breakpoints"]; ok {
		checkStringArray(v, path+".breakpoints", out, style.StyleBreakpointSet, "styles.breakpoints")
	}
	return record
}

func checkStylesInvariants(profile string, styles map[string]any, path string, out *ProfileCollector) {
	if styles == nil {
		return
	}
	if profile == "email" || profile == "print" {
		if styles["reactive"] == true {
			out.Add("PROFILE_STYLE_UNSUPPORTED", path+".reactive", profile+" does not support reactive styles.")
		}
		if states, ok := styles["states"].([]any); ok && len(states) > 0 {
			out.Add("PROFILE_STYLE_UNSUPPORTED", path+".states", profile+" does not support style states.")
		}
		if breakpoints, ok := styles["breakpoints"].([]any); ok && len(breakpoints) > 0 {
			out.Add("PROFILE_STYLE_UNSUPPORTED", path+".breakpoints", profile+" does not support breakpoints.")
		}
		for _, flag := range []string{"containerQueries", "transitions", "animations"} {
			if styles[flag] == true {
				out.Add("PROFILE_STYLE_UNSUPPORTED", path+"."+flag, profile+" does not support styles."+flag+".")
			}
		}
	}
	if profile == "email" && styles["printBreaks"] == true {
		out.Add("PROFILE_STYLE_UNSUPPORTED", path+".printBreaks", "email does not support print breaks.")
	}
	if profile == "print" {
		if v, ok := styles["printBreaks"]; ok && v != true {
			out.Add("PROFILE_STYLE_UNSUPPORTED", path+".printBreaks", "print requires styles.printBreaks: true.")
		}
	}
}

// ValidateProfile mirrors validateProfile in src/profile/manifest.ts.
func ValidateProfile(manifest any) []expressions.Diagnostic {
	out := &ProfileCollector{Items: []expressions.Diagnostic{}}
	record, ok := manifest.(map[string]any)
	if !ok {
		out.Add("UI_SCHEMA_INVALID", "", "Profile manifest must be an object.")
		return out.Items
	}
	for _, key := range sortedKeys(record) {
		if !profileTopFields[key] {
			out.Add("UI_UNKNOWN_FIELD", key, "Unknown profile manifest field '"+key+"'.")
		}
	}
	profileRaw, profileOk := record["profile"].(string)
	if !profileOk || len(profileRaw) == 0 {
		out.Add("PROFILE_UNKNOWN", "profile", "Profile manifest must declare a profile id.")
		return out.Items
	}
	if !components.ProfileIdSet[profileRaw] {
		out.Add("PROFILE_UNKNOWN", "profile", "Unknown profile '"+profileRaw+"'.")
		return out.Items
	}
	profile := profileRaw
	if v, ok := record["description"]; ok {
		if _, isStr := v.(string); !isStr {
			out.Add("UI_SCHEMA_INVALID", "description", "description must be a string.")
		}
	}
	capabilities, ok := record["capabilities"].(map[string]any)
	if !ok {
		out.Add("UI_SCHEMA_INVALID", "capabilities", "capabilities must be an object.")
		return out.Items
	}
	for _, key := range sortedKeys(capabilities) {
		if !capabilityFields[key] {
			out.Add("UI_UNKNOWN_FIELD", "capabilities."+key, "Unknown capability field '"+key+"'.")
		}
	}
	if _, ok := capabilities["rawHtml"].(bool); !ok {
		out.Add("UI_SCHEMA_INVALID", "capabilities.rawHtml", "capabilities.rawHtml must be a boolean.")
	}
	if _, ok := capabilities["layerH"].(bool); !ok {
		out.Add("UI_SCHEMA_INVALID", "capabilities.layerH", "capabilities.layerH must be a boolean.")
	}
	var actions []string
	if _, ok := capabilities["actions"]; !ok {
		out.Add("UI_SCHEMA_INVALID", "capabilities.actions", "capabilities.actions is required.")
	} else {
		actions = checkStringArray(capabilities["actions"], "capabilities.actions", out, ActionTypeSet, "capabilities.actions")
	}
	if v, ok := capabilities["effects"]; ok {
		checkStringArray(v, "capabilities.effects", out, EffectTypeSet, "capabilities.effects")
	}
	if v, ok := capabilities["components"]; ok {
		items, isArr := v.([]any)
		if !isArr {
			out.Add("UI_SCHEMA_INVALID", "capabilities.components", "capabilities.components must be an array.")
		} else {
			seen := map[string]bool{}
			for index, item := range items {
				path := "capabilities.components[" + itoa(index) + "]"
				text, ok := item.(string)
				if !ok || !components.IsValidComponentType(text) {
					out.Add("UI_SCHEMA_INVALID", path, "capabilities.components entries must be component types.")
					continue
				}
				if seen[text] {
					out.Add("UI_SCHEMA_INVALID", path, "capabilities.components entries must be unique.")
					continue
				}
				seen[text] = true
			}
		}
	}
	var styles map[string]any
	if v, ok := capabilities["styles"]; ok {
		styles = validateStylesCapability(v, "capabilities.styles", out)
	}

	if (profile == "web-ssr" || profile == "flutter" || profile == "react-native" || profile == "print") &&
		capabilities["rawHtml"] != false {
		out.Add("UI_SCHEMA_INVALID", "capabilities.rawHtml", profile+" requires capabilities.rawHtml: false.")
	}
	if (profile == "web-ssr" || profile == "email" || profile == "print") && capabilities["layerH"] != false {
		out.Add("UI_SCHEMA_INVALID", "capabilities.layerH", profile+" requires capabilities.layerH: false.")
	}
	if capabilities["layerH"] == false && actions != nil {
		for index, action := range actions {
			if LayerHActionTypes[action] {
				out.Add("PROFILE_LAYER_H_UNSUPPORTED", "capabilities.actions["+itoa(index)+"]", "capabilities.layerH: false forbids the '"+action+"' action.")
			}
		}
	}
	if profile == "email" {
		if len(actions) > 0 {
			out.Add("PROFILE_ACTION_UNSUPPORTED", "capabilities.actions", "email forbids interactive actions.")
		}
		if effects, ok := capabilities["effects"].([]any); ok && len(effects) > 0 {
			out.Add("PROFILE_EFFECT_UNSUPPORTED", "capabilities.effects", "email forbids effects.")
		}
	}
	checkStylesInvariants(profile, styles, "capabilities.styles", out)
	return out.Items
}

func parseProfileManifest(raw map[string]any) *ProfileManifest {
	profile, _ := raw["profile"].(string)
	manifest := &ProfileManifest{Profile: profile, Raw: raw}
	if description, ok := raw["description"].(string); ok {
		manifest.Description = &description
	}
	if capabilities, ok := raw["capabilities"].(map[string]any); ok {
		caps := ProfileCapabilities{}
		if b, ok := capabilities["rawHtml"].(bool); ok {
			caps.RawHTML = b
		}
		if b, ok := capabilities["layerH"].(bool); ok {
			caps.LayerH = b
		}
		if items, ok := capabilities["actions"].([]any); ok {
			for _, item := range items {
				if text, ok := item.(string); ok {
					caps.Actions = append(caps.Actions, text)
				}
			}
		}
		if items, ok := capabilities["effects"].([]any); ok {
			caps.HasEffects = true
			for _, item := range items {
				if text, ok := item.(string); ok {
					caps.Effects = append(caps.Effects, text)
				}
			}
		}
		if items, ok := capabilities["components"].([]any); ok {
			caps.HasComponents = true
			for _, item := range items {
				if text, ok := item.(string); ok {
					caps.Components = append(caps.Components, text)
				}
			}
		}
		if styles, ok := capabilities["styles"]; ok {
			decl := style.ParseStyleDeclaration(styles)
			if decl != nil {
				caps.Styles = decl
				caps.HasStyles = true
			}
		}
		manifest.Capabilities = caps
	}
	return manifest
}

// NormalizeCapabilities mirrors normalizeCapabilities in src/profile/manifest.ts.
func NormalizeCapabilities(manifest *ProfileManifest) *NormalizedProfileCapabilities {
	if manifest == nil {
		return nil
	}
	caps := manifest.Capabilities
	out := &NormalizedProfileCapabilities{
		Profile: manifest.Profile,
		RawHTML: caps.RawHTML,
		LayerH:  caps.LayerH,
		Actions: append([]string{}, caps.Actions...),
		Styles:  caps.Styles,
	}
	if caps.HasEffects {
		out.HasEffects = true
		out.Effects = append([]string{}, caps.Effects...)
	}
	if caps.HasComponents {
		out.HasComponents = true
		out.Components = append([]string{}, caps.Components...)
	}
	return out
}

// ResolveProfileManifest mirrors resolveProfileManifest in src/profile/manifest.ts.
func ResolveProfileManifest(input any) ResolvedProfile {
	if text, ok := input.(string); ok {
		if !components.ProfileIdSet[text] {
			out := &ProfileCollector{}
			out.Add("PROFILE_UNKNOWN", "profile", "Unknown profile '"+text+"'.")
			return ResolvedProfile{Diagnostics: out.Items}
		}
		raw := cloneJSONAny(parseBaseline()[text])
		rawRecord, _ := raw.(map[string]any)
		manifest := parseProfileManifest(rawRecord)
		profile := text
		return ResolvedProfile{
			Profile:      &profile,
			Manifest:     manifest,
			Capabilities: NormalizeCapabilities(manifest),
			Diagnostics:  []expressions.Diagnostic{},
		}
	}
	diagnostics := ValidateProfile(input)
	record, ok := input.(map[string]any)
	if len(diagnostics) > 0 || !ok {
		return ResolvedProfile{Diagnostics: diagnostics}
	}
	manifest := parseProfileManifest(record)
	profile := manifest.Profile
	return ResolvedProfile{
		Profile:      &profile,
		Manifest:     manifest,
		Capabilities: NormalizeCapabilities(manifest),
		Diagnostics:  []expressions.Diagnostic{},
	}
}

func sortedKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

var _ = strings.TrimSpace
