package components

var allProfiles = []string{"web", "web-ssr", "flutter", "react-native", "email", "print"}
var interactiveProfiles = []string{"web", "web-ssr", "flutter", "react-native"}
var staticProfiles = []string{"web", "web-ssr", "flutter", "react-native", "email", "print"}

func profileListAny(profiles []string) []any {
	out := make([]any, len(profiles))
	for i, p := range profiles {
		out[i] = p
	}
	return out
}

func implementationFor(typ string, profiles []string) map[string]any {
	out := map[string]any{}
	for _, profile := range profiles {
		out[profile] = "builtin://" + typ + "/" + profile
	}
	return out
}

func merged(base map[string]any, extra map[string]any) map[string]any {
	out := make(map[string]any, len(base)+len(extra))
	for k, v := range base {
		out[k] = v
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

func profilesFromExtra(extra map[string]any) ([]string, bool) {
	if extra == nil {
		return nil, false
	}
	switch p := extra["profiles"].(type) {
	case []string:
		return p, true
	case []any:
		out := make([]string, 0, len(p))
		for _, item := range p {
			text, ok := item.(string)
			if !ok {
				return nil, false
			}
			out = append(out, text)
		}
		return out, true
	default:
		return nil, false
	}
}

func nativeManifest(typ string, props map[string]any, extra map[string]any) map[string]any {
	profiles := allProfiles
	if p, ok := profilesFromExtra(extra); ok {
		profiles = p
	}
	manifest := map[string]any{
		"type":           typ,
		"version":        "1.0.0",
		"tier":           "native",
		"profiles":       profileListAny(profiles),
		"props":          props,
		"implementation": implementationFor(typ, profiles),
	}
	if extra != nil {
		for k, v := range extra {
			if k == "profiles" {
				manifest[k] = profileListAny(profiles)
				continue
			}
			manifest[k] = v
		}
	}
	return manifest
}

func prop(typ string) map[string]any {
	return map[string]any{"type": typ}
}

func propRequired(typ string) map[string]any {
	return map[string]any{"type": typ, "required": true}
}

func propBindable(typ string) map[string]any {
	return map[string]any{"type": typ, "bindable": true}
}

func propBindableFalse(typ string) map[string]any {
	return map[string]any{"type": typ, "bindable": false}
}

func inputFieldProps() map[string]any {
	return map[string]any{
		"name":           propRequired("string"),
		"value":          propBindable("any"),
		"labelKey":       prop("string"),
		"description":    prop("string"),
		"descriptionKey": prop("string"),
		"placeholderKey": prop("string"),
		"error":          prop("any"),
		"errorKey":       prop("string"),
		"disabled":       propBindable("boolean"),
		"readOnly":       propBindable("boolean"),
		"required":       propBindable("boolean"),
		"rules":          prop("array"),
	}
}

func fieldCommands() map[string]any {
	return map[string]any{
		"focus":    map[string]any{},
		"blur":     map[string]any{},
		"reset":    map[string]any{},
		"validate": map[string]any{},
	}
}

func formSlots() map[string]any {
	return map[string]any{
		"default": map[string]any{"required": false},
		"header":  map[string]any{"required": false},
		"footer":  map[string]any{"required": false},
	}
}

func slotNotRequired() map[string]any {
	return map[string]any{"required": false}
}

func payload(fields map[string]any) map[string]any {
	out := map[string]any{"payload": map[string]any{}}
	if fields != nil {
		out["payload"] = fields
	}
	return out
}

func inputChangePayload(typ string) map[string]any {
	return map[string]any{"value": typ, "name": "string"}
}

func interactiveInputExtra(kind string) map[string]any {
	commands := fieldCommands()
	if kind == "number" {
		commands["increment"] = map[string]any{}
		commands["decrement"] = map[string]any{}
	}
	return map[string]any{
		"profiles": interactiveProfiles,
		"events": map[string]any{
			"change": payload(inputChangePayload(kind)),
		},
		"commands": commands,
	}
}

func buildBuiltinManifests() map[string]any {
	return map[string]any{
		"ui/text": nativeManifest("ui/text", map[string]any{
			"textKey": prop("string"),
			"text":    prop("any"),
			"params":  prop("object"),
		}, map[string]any{"profiles": staticProfiles}),
		"ui/heading": nativeManifest("ui/heading", map[string]any{
			"textKey":      prop("string"),
			"text":         prop("any"),
			"params":       prop("object"),
			"headingLevel": prop("number"),
		}, map[string]any{"profiles": staticProfiles}),
		"ui/button": nativeManifest("ui/button", map[string]any{
			"textKey":  prop("string"),
			"text":     prop("any"),
			"params":   prop("object"),
			"variant":  prop("string"),
			"size":     prop("string"),
			"disabled": propBindable("boolean"),
			"loading":  prop("boolean"),
		}, map[string]any{
			"profiles": interactiveProfiles,
			"events": map[string]any{
				"press": payload(nil),
			},
			"commands": map[string]any{
				"focus": map[string]any{},
				"blur":  map[string]any{},
			},
			"slots": map[string]any{
				"default": slotNotRequired(),
			},
		}),
		"ui/form": nativeManifest("ui/form", map[string]any{
			"titleKey":   prop("string"),
			"disabled":   propBindable("boolean"),
			"readOnly":   propBindable("boolean"),
			"required":   propBindable("boolean"),
			"validation": prop("object"),
		}, map[string]any{
			"profiles": interactiveProfiles,
			"events": map[string]any{
				"submit": payload(nil),
				"change": payload(map[string]any{"value": "any", "name": "string"}),
			},
			"commands": map[string]any{
				"submit":   map[string]any{},
				"reset":    map[string]any{},
				"validate": map[string]any{},
				"focus":    map[string]any{},
			},
			"slots":    formSlots(),
			"inherits": []any{"disabled", "readOnly", "required"},
		}),
		"ui/input-text":    nativeManifest("ui/input-text", inputFieldProps(), interactiveInputExtra("string")),
		"ui/input-number":  nativeManifest("ui/input-number", inputFieldProps(), interactiveInputExtra("number")),
		"ui/input-boolean": nativeManifest("ui/input-boolean", inputFieldProps(), interactiveInputExtra("boolean")),
		"ui/textarea": nativeManifest("ui/textarea", merged(inputFieldProps(), map[string]any{
			"rows": prop("number"),
		}), interactiveInputExtra("string")),
		"ui/select": nativeManifest("ui/select", merged(inputFieldProps(), map[string]any{
			"options": prop("array"),
		}), interactiveInputExtra("any")),
		"ui/alert": nativeManifest("ui/alert", map[string]any{
			"messageKey":    prop("string"),
			"message":       prop("any"),
			"messageParams": prop("object"),
			"params":        prop("object"),
			"level":         prop("string"),
		}, map[string]any{"profiles": staticProfiles}),
		"ui/badge": nativeManifest("ui/badge", map[string]any{
			"textKey": prop("string"),
			"text":    prop("any"),
			"params":  prop("object"),
			"tone":    prop("string"),
		}, map[string]any{"profiles": staticProfiles}),
		"ui/card": nativeManifest("ui/card", map[string]any{
			"titleKey": prop("string"),
			"title":    prop("any"),
			"params":   prop("object"),
		}, map[string]any{
			"profiles": staticProfiles,
			"slots": map[string]any{
				"default": slotNotRequired(),
				"header":  slotNotRequired(),
				"footer":  slotNotRequired(),
			},
		}),
		"ui/spinner": nativeManifest("ui/spinner", map[string]any{
			"labelKey": prop("string"),
		}, map[string]any{"profiles": staticProfiles}),
		"ui/dialog": nativeManifest("ui/dialog", map[string]any{
			"open":        propBindable("boolean"),
			"titleKey":    prop("string"),
			"title":       prop("any"),
			"params":      prop("object"),
			"titleParams": prop("object"),
		}, map[string]any{
			"profiles": interactiveProfiles,
			"events": map[string]any{
				"close": payload(map[string]any{"reason": "string"}),
			},
			"commands": map[string]any{
				"focus": map[string]any{},
				"close": map[string]any{},
			},
			"slots": map[string]any{
				"default": slotNotRequired(),
			},
		}),
		"ui/raw-html": nativeManifest("ui/raw-html", map[string]any{
			"html":  propBindableFalse("any"),
			"asset": propBindableFalse("string"),
			"src":   propBindableFalse("string"),
		}, map[string]any{"profiles": []string{"web"}}),
	}
}

// BuiltinManifests mirrors BUILTIN_MANIFESTS.
var BuiltinManifests = buildBuiltinManifests()

// BuiltinUITypes mirrors BUILTIN_UI_TYPES.
var BuiltinUITypes = sortedKeys(BuiltinManifests)

// BuiltinNormalized mirrors BUILTIN_NORMALIZED.
var BuiltinNormalized = func() map[string]*NormalizedManifest {
	out := map[string]*NormalizedManifest{}
	for typ, manifest := range BuiltinManifests {
		out[typ] = NormalizeManifest(manifest)
	}
	return out
}()

// OverlayTypes mirrors OVERLAY_TYPES.
var OverlayTypes = stringSet([]string{"ui/dialog"})

// InteractiveRequiresLabel mirrors INTERACTIVE_REQUIRES_LABEL.
var InteractiveRequiresLabel = stringSet([]string{
	"ui/button",
	"ui/input-text",
	"ui/input-number",
	"ui/input-boolean",
	"ui/textarea",
	"ui/select",
})
