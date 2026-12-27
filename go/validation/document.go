package validation

import (
	"fmt"
	"regexp"
	"sort"
	"strings"

	"github.com/bitcode-framework/ui-json/go/components"
	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/form"
	"github.com/bitcode-framework/ui-json/go/profile"
	"github.com/bitcode-framework/ui-json/go/style"
)

var scopeRoots = map[string]bool{
	"values": true, "meta": true, "data": true, "services": true, "permissions": true, "args": true,
}

var reservedNames = map[string]bool{
	"values": true, "meta": true, "data": true, "services": true, "permissions": true, "args": true,
	"$self": true, "$parent": true, "$root": true, "$index": true,
	"math": true, "string": true, "array": true, "date": true, "format": true,
	"validate": true, "types": true, "i18n": true, "object": true,
}

var reservedArgs = map[string]bool{"event": true, "value": true, "result": true, "route": true}

var metaReserved = map[string]bool{
	"mode": true, "locale": true, "dir": true, "errors": true, "touched": true, "pending": true, "data": true,
}

var documentFields = map[string]bool{
	"name": true, "description": true, "inputs": true, "slots": true, "state": true,
	"dataSources": true, "uses": true, "logic": true, "root": true,
}

var componentNodeFields = map[string]bool{
	"type": true, "version": true, "id": true, "props": true, "events": true,
	"children": true, "slots": true, "a11y": true, "style": true, "className": true,
}

var actionTypes = map[string]bool{
	"operation": true, "model": true, "url": true, "local": true,
	"handler": true, "ref": true, "command": true,
}

var effectTypes = map[string]bool{
	"setValue": true, "setMeta": true, "setError": true, "resetForm": true,
	"refreshDataSource": true, "invalidateKey": true, "toast": true, "navigate": true,
	"emit": true, "focus": true, "scrollTo": true, "measure": true,
}

var dataSourceFields = map[string]bool{
	"source": true, "params": true, "when": true, "onStart": true,
	"onSuccess": true, "onError": true, "onSettled": true,
}

var usesFields = map[string]bool{"path": true, "version": true, "sha256": true}

var logicModuleFields = map[string]bool{
	"version": true, "label": true, "description": true, "deprecated": true,
	"computed": true, "handlers": true,
}

var forbiddenStepKeys = []string{
	"while", "try", "catch", "finally", "throw", "break", "continue", "await", "yield",
}

var (
	componentTypeRE = regexp.MustCompile(`^[a-z][a-z0-9-]*(?:/[a-z][a-z0-9-]*)+$`)
	documentNameRE  = regexp.MustCompile(`^[a-z][a-z0-9-]*$`)
	slotArgNameRE   = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*$`)
	logicSemverRE   = regexp.MustCompile(`^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$`)
	sha256RE        = regexp.MustCompile(`^[0-9a-f]{64}$`)
	argsRefRE       = regexp.MustCompile(`\bargs\.([A-Za-z_$][A-Za-z0-9_$]*)`)
	pathRootRE      = regexp.MustCompile(`^([A-Za-z_$][A-Za-z0-9_$]*)`)
	secondSegmentRE = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*\.([A-Za-z_$][A-Za-z0-9_$]*)`)
	crossModuleRE   = regexp.MustCompile(`^[a-z][a-zA-Z0-9_-]*::`)
	usesPathRE      = regexp.MustCompile(`^(?:[a-z][a-zA-Z0-9_-]*::)?(?:logic@)?[a-z0-9][a-z0-9/_-]*$`)
)

var exprKinds = map[string]bool{
	"literal": true, "path": true, "op": true, "call": true, "if": true,
}

var builtinNamespaces = map[string]bool{
	"math": true, "string": true, "array": true, "date": true, "format": true,
	"validate": true, "types": true, "i18n": true, "object": true,
}

var dangerousNames = map[string]bool{"__proto__": true, "prototype": true, "constructor": true}

var metaReservedSet = metaReserved

// ValidateDocumentOptions mirrors ValidateDocumentOptions in src/validation/document-validation.ts.
type ValidateDocumentOptions struct {
	Manifest         any
	Profile          any
	ProfileManifest  any
	Modules          map[string]any
	LogicModules     map[string]any
	Manifests        map[string]any
	Documents        map[string]any
	Tokens           any
	RawHtmlAllowlist *components.RawHtmlAllowlist
	LogicModule      bool
}

type builtinInfo struct {
	Events   []string
	Props    map[string]any
	Commands map[string]any
}

var builtinInfoTable = map[string]builtinInfo{
	"ui/text":    {Events: []string{}, Props: map[string]any{}, Commands: map[string]any{}},
	"ui/heading": {Events: []string{}, Props: map[string]any{}, Commands: map[string]any{}},
	"ui/alert":   {Events: []string{}, Props: map[string]any{}, Commands: map[string]any{}},
	"ui/badge":   {Events: []string{}, Props: map[string]any{}, Commands: map[string]any{}},
	"ui/card":    {Events: []string{}, Props: map[string]any{}, Commands: map[string]any{}},
	"ui/spinner": {Events: []string{}, Props: map[string]any{}, Commands: map[string]any{}},
	"ui/raw-html": {
		Events:   []string{},
		Props:    map[string]any{"html": map[string]any{"bindable": false}},
		Commands: map[string]any{},
	},
	"ui/form": {
		Events:   []string{"submit"},
		Props:    map[string]any{},
		Commands: map[string]any{},
	},
	"ui/button": {
		Events: []string{"press"},
		Props:  map[string]any{},
		Commands: map[string]any{
			"focus": map[string]any{"params": map[string]any{}},
			"blur":  map[string]any{"params": map[string]any{}},
		},
	},
	"ui/input-text": {
		Events: []string{"change"},
		Props: map[string]any{
			"name": map[string]any{"bindable": false}, "value": map[string]any{"bindable": true},
			"disabled": map[string]any{"bindable": true}, "readOnly": map[string]any{"bindable": true},
			"required": map[string]any{"bindable": true},
		},
		Commands: map[string]any{
			"focus": map[string]any{}, "blur": map[string]any{}, "reset": map[string]any{}, "validate": map[string]any{},
		},
	},
	"ui/input-number": {
		Events: []string{"change"},
		Props: map[string]any{
			"name": map[string]any{"bindable": false}, "value": map[string]any{"bindable": true},
			"disabled": map[string]any{"bindable": true}, "readOnly": map[string]any{"bindable": true},
			"required": map[string]any{"bindable": true},
		},
		Commands: map[string]any{
			"focus": map[string]any{}, "blur": map[string]any{}, "reset": map[string]any{}, "validate": map[string]any{},
		},
	},
	"ui/input-boolean": {
		Events: []string{"change"},
		Props: map[string]any{
			"name": map[string]any{"bindable": false}, "value": map[string]any{"bindable": true},
			"disabled": map[string]any{"bindable": true}, "readOnly": map[string]any{"bindable": true},
			"required": map[string]any{"bindable": true},
		},
		Commands: map[string]any{
			"focus": map[string]any{}, "blur": map[string]any{}, "reset": map[string]any{}, "validate": map[string]any{},
		},
	},
	"ui/textarea": {
		Events: []string{"change"},
		Props: map[string]any{
			"name": map[string]any{"bindable": false}, "value": map[string]any{"bindable": true},
			"disabled": map[string]any{"bindable": true}, "readOnly": map[string]any{"bindable": true},
			"required": map[string]any{"bindable": true},
		},
		Commands: map[string]any{
			"focus": map[string]any{}, "blur": map[string]any{}, "reset": map[string]any{}, "validate": map[string]any{},
		},
	},
	"ui/select": {
		Events: []string{"change"},
		Props: map[string]any{
			"name": map[string]any{"bindable": false}, "value": map[string]any{"bindable": true},
			"disabled": map[string]any{"bindable": true}, "readOnly": map[string]any{"bindable": true},
			"required": map[string]any{"bindable": true},
		},
		Commands: map[string]any{
			"focus": map[string]any{}, "blur": map[string]any{}, "reset": map[string]any{}, "validate": map[string]any{},
		},
	},
	"ui/dialog": {
		Events: []string{"close"},
		Props:  map[string]any{"open": map[string]any{"bindable": true}},
		Commands: map[string]any{
			"focus": map[string]any{}, "close": map[string]any{},
		},
	},
}

type manifestInfo struct {
	Events   []string
	Props    map[string]any
	Commands map[string][]string
	Profiles []string
}

type propDeclInfo struct {
	Type     string
	Required bool
	Bindable bool
}

type slotDeclInfo struct {
	Required bool
	Accept   map[string]any
}

type eventsDeclInfo struct {
	Payload map[string]string
}

type rawManifestInfo struct {
	Props    map[string]propDeclInfo
	Slots    map[string]slotDeclInfo
	Events   map[string]eventsDeclInfo
	Profiles []string
}

type aliasModuleInfo struct {
	Module   map[string]any
	Computed map[string]any
	Handlers map[string]any
}

type walkContext struct {
	InFor                bool
	ForNames             map[string]bool
	HasAncestorContainer bool
}

func isMap(value any) (map[string]any, bool) {
	record, ok := value.(map[string]any)
	return record, ok
}

func hasOwn(record map[string]any, key string) bool {
	if record == nil {
		return false
	}
	_, ok := record[key]
	return ok
}

func hasOwnValue(record map[string]any, key string) bool {
	return hasOwn(record, key)
}

func sortedKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func rawManifestMap(value any) map[string]any {
	if record, ok := value.(map[string]any); ok {
		return record
	}
	if manifest, ok := value.(*profile.ProfileManifest); ok && manifest != nil {
		return manifest.Raw
	}
	return nil
}

func normalizeManifestInfo(manifest any) *manifestInfo {
	raw := rawManifestMap(manifest)
	if raw == nil {
		return nil
	}
	var events []string
	switch rawEvents := raw["events"].(type) {
	case []any:
		events = []string{}
		for _, item := range rawEvents {
			if text, ok := item.(string); ok {
				events = append(events, text)
			}
		}
	case []string:
		events = append([]string{}, rawEvents...)
	case map[string]any:
		events = sortedKeys(rawEvents)
	}
	props, ok := raw["props"].(map[string]any)
	if !ok {
		props = map[string]any{}
	}
	var commands map[string][]string
	if rawCommands, ok := raw["commands"].(map[string]any); ok {
		commands = map[string][]string{}
		for _, name := range sortedKeys(rawCommands) {
			params := []string{}
			if decl, ok := rawCommands[name].(map[string]any); ok {
				if paramsMap, ok := decl["params"].(map[string]any); ok {
					params = sortedKeys(paramsMap)
				}
			}
			commands[name] = params
		}
	} else if rawCommands, ok := raw["commands"].([]any); ok {
		commands = map[string][]string{}
		for _, item := range rawCommands {
			if name, ok := item.(string); ok {
				commands[name] = []string{}
			}
		}
	} else if rawCommands, ok := raw["commands"].([]string); ok {
		commands = map[string][]string{}
		for _, name := range rawCommands {
			commands[name] = []string{}
		}
	}
	var profiles []string
	switch rawProfiles := raw["profiles"].(type) {
	case []any:
		profiles = []string{}
		for _, item := range rawProfiles {
			if text, ok := item.(string); ok {
				profiles = append(profiles, text)
			}
		}
	case []string:
		profiles = append([]string{}, rawProfiles...)
	}
	return &manifestInfo{Events: events, Props: props, Commands: commands, Profiles: profiles}
}

func readPropDecl(raw any) *propDeclInfo {
	if text, ok := raw.(string); ok {
		if components.ValueTypeNameSet[text] {
			return &propDeclInfo{Type: text}
		}
		return nil
	}
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	typ := "any"
	if text, ok := record["type"].(string); ok && components.ValueTypeNameSet[text] {
		typ = text
	}
	return &propDeclInfo{
		Type:     typ,
		Required: record["required"] == true,
		Bindable: record["bindable"] == true,
	}
}

func buildRawManifestInfo(manifest any) *rawManifestInfo {
	record := rawManifestMap(manifest)
	if record == nil {
		return nil
	}
	props := map[string]propDeclInfo{}
	if rawProps, ok := record["props"].(map[string]any); ok {
		for _, name := range sortedKeys(rawProps) {
			if info := readPropDecl(rawProps[name]); info != nil {
				props[name] = *info
			}
		}
	}
	slots := map[string]slotDeclInfo{}
	if rawSlots, ok := record["slots"].(map[string]any); ok {
		for _, name := range sortedKeys(rawSlots) {
			decl, ok := rawSlots[name].(map[string]any)
			if !ok {
				continue
			}
			accept, _ := decl["accept"].(map[string]any)
			slots[name] = slotDeclInfo{Required: decl["required"] == true, Accept: accept}
		}
	}
	events := map[string]eventsDeclInfo{}
	if rawEvents, ok := record["events"].(map[string]any); ok {
		for _, name := range sortedKeys(rawEvents) {
			var payload map[string]string
			if decl, ok := rawEvents[name].(map[string]any); ok {
				if rawPayload, ok := decl["payload"].(map[string]any); ok {
					payload = map[string]string{}
					for _, key := range sortedKeys(rawPayload) {
						if text, ok := rawPayload[key].(string); ok {
							payload[key] = text
						}
					}
				}
			}
			events[name] = eventsDeclInfo{Payload: payload}
		}
	}
	var profiles []string
	if rawProfiles, ok := record["profiles"].([]any); ok {
		profiles = []string{}
		for _, item := range rawProfiles {
			if text, ok := item.(string); ok {
				profiles = append(profiles, text)
			}
		}
	}
	return &rawManifestInfo{Props: props, Slots: slots, Events: events, Profiles: profiles}
}

func findCompositeDocument(manifest any, documents map[string]any) map[string]any {
	manifestMap := rawManifestMap(manifest)
	if manifestMap == nil {
		return nil
	}
	typ, ok := manifestMap["type"].(string)
	if !ok {
		return nil
	}
	candidates := []any{}
	if hasOwn(documents, typ) {
		candidates = append(candidates, documents[typ])
	}
	if version, ok := manifestMap["version"].(string); ok {
		key := typ + "@" + version
		if hasOwn(documents, key) {
			candidates = append(candidates, documents[key])
		}
	}
	if source, ok := manifestMap["source"].(string); ok {
		if hasOwn(documents, source) {
			candidates = append(candidates, documents[source])
		}
		base := strings.TrimSuffix(source, ".json")
		if hasOwn(documents, base) {
			candidates = append(candidates, documents[base])
		}
	}
	for _, candidate := range candidates {
		docMap, ok := candidate.(map[string]any)
		if !ok {
			continue
		}
		if _, rootOk := docMap["root"].(map[string]any); rootOk {
			return docMap
		}
	}
	parts := strings.Split(typ, "/")
	nameSegment := parts[len(parts)-1]
	for _, key := range sortedKeys(documents) {
		candidate, ok := documents[key].(map[string]any)
		if !ok {
			continue
		}
		if candidate["name"] == nameSegment {
			if _, rootOk := candidate["root"].(map[string]any); rootOk {
				return candidate
			}
		}
	}
	return nil
}

func compositeDocumentRawInfo(base *rawManifestInfo, compDoc map[string]any, manifest map[string]any) *rawManifestInfo {
	props := map[string]propDeclInfo{}
	if rawInputs, ok := compDoc["inputs"].(map[string]any); ok {
		for _, name := range sortedKeys(rawInputs) {
			decl, ok := rawInputs[name].(map[string]any)
			if !ok {
				continue
			}
			typ := "any"
			if text, ok := decl["type"].(string); ok && components.ValueTypeNameSet[text] {
				typ = text
			}
			props[name] = propDeclInfo{
				Type:     typ,
				Required: decl["required"] == true,
				Bindable: decl["bindable"] == true,
			}
		}
	}
	slots := map[string]slotDeclInfo{}
	if rawSlots, ok := compDoc["slots"].(map[string]any); ok {
		for _, name := range sortedKeys(rawSlots) {
			decl, ok := rawSlots[name].(map[string]any)
			if !ok {
				continue
			}
			accept, _ := decl["accept"].(map[string]any)
			slots[name] = slotDeclInfo{Required: decl["required"] == true, Accept: accept}
		}
	}
	events := map[string]eventsDeclInfo{}
	if base != nil {
		for k, v := range base.Events {
			events[k] = v
		}
	}
	if rawEvents, ok := manifest["events"].(map[string]any); ok {
		for _, name := range sortedKeys(rawEvents) {
			if _, exists := events[name]; exists {
				continue
			}
			var payload map[string]string
			if decl, ok := rawEvents[name].(map[string]any); ok {
				if rawPayload, ok := decl["payload"].(map[string]any); ok {
					payload = map[string]string{}
					for _, key := range sortedKeys(rawPayload) {
						if text, ok := rawPayload[key].(string); ok {
							payload[key] = text
						}
					}
				}
			}
			events[name] = eventsDeclInfo{Payload: payload}
		}
	}
	var profiles []string
	if base != nil && base.Profiles != nil {
		profiles = base.Profiles
	} else if rawProfiles, ok := manifest["profiles"].([]any); ok {
		profiles = []string{}
		for _, item := range rawProfiles {
			if text, ok := item.(string); ok {
				profiles = append(profiles, text)
			}
		}
	}
	return &rawManifestInfo{Props: props, Slots: slots, Events: events, Profiles: profiles}
}

func parsePathRoot(path any) string {
	text, ok := path.(string)
	if !ok {
		return ""
	}
	match := pathRootRE.FindStringSubmatch(text)
	if match == nil {
		return ""
	}
	return match[1]
}

func secondSegment(path any) (string, bool) {
	text, ok := path.(string)
	if !ok {
		return "", false
	}
	match := secondSegmentRE.FindStringSubmatch(text)
	if match == nil {
		return "", false
	}
	return match[1], true
}

func hasForbiddenSegment(path string) bool {
	for _, segment := range regexp.MustCompile(`[.[\]]+`).Split(path, -1) {
		if expressions.ForbiddenSegments[segment] {
			return true
		}
	}
	return false
}

func paramsOf(decl any) []string {
	record, ok := decl.(map[string]any)
	if !ok {
		return []string{}
	}
	items, ok := record["params"].([]any)
	if !ok {
		return []string{}
	}
	out := []string{}
	for _, item := range items {
		if text, ok := item.(string); ok {
			out = append(out, text)
		}
	}
	return out
}

func includesString(items []string, target string) bool {
	for _, item := range items {
		if item == target {
			return true
		}
	}
	return false
}

func stringItems(value any) []string {
	items, ok := value.([]any)
	if !ok {
		return nil
	}
	out := []string{}
	for _, item := range items {
		if text, ok := item.(string); ok {
			out = append(out, text)
		}
	}
	return out
}

// ValidateDocument mirrors validateDocument in src/validation/document-validation.ts.
func ValidateDocument(doc any, options *ValidateDocumentOptions) []expressions.Diagnostic {
	findings := []expressions.Diagnostic{}
	seen := map[string]bool{}
	add := func(code, path, message string) {
		key := code + "|" + path
		if seen[key] {
			return
		}
		seen[key] = true
		if message == "" {
			message = fmt.Sprintf("ui-json diagnostic %s.", code)
		}
		diagnostic := expressions.Diagnostic{
			Code:     code,
			Message:  message,
			Severity: expressions.DiagnosticSeverity(code),
			Source:   expressions.DiagnosticSource(code),
		}
		if path != "" {
			diagnostic.Path = path
		}
		findings = append(findings, diagnostic)
	}

	docMap, ok := doc.(map[string]any)
	if !ok {
		return findings
	}
	if options == nil {
		options = &ValidateDocumentOptions{}
	}
	manifests := options.Manifests
	if manifests == nil {
		manifests = map[string]any{}
	}
	documents := options.Documents
	if documents == nil {
		documents = map[string]any{}
	}

	var manifest any
	var resolvedProfileManifest any
	if options.ProfileManifest != nil {
		manifest = rawManifestMap(options.ProfileManifest)
	} else if options.Manifest != nil {
		manifest = rawManifestMap(options.Manifest)
	} else if options.Profile != nil {
		resolved := profile.ResolveProfileManifest(options.Profile)
		if resolved.Manifest != nil {
			resolvedProfileManifest = resolved.Manifest.Raw
			manifest = resolvedProfileManifest
		}
	}

	modules := options.Modules
	if modules == nil {
		modules = options.LogicModules
	}
	if modules == nil {
		modules = map[string]any{}
	}

	tokenSet := style.DefaultTokens
	if options.Tokens != nil {
		if resolvedTokens := style.ResolveTokenSet(options.Tokens); resolvedTokens != nil {
			tokenSet = resolvedTokens
		}
	}
	manifestMap, _ := manifest.(map[string]any)
	profileCaps, _ := manifestMap["capabilities"].(map[string]any)
	var manifestProfile *string
	if text, ok := manifestMap["profile"].(string); ok {
		manifestProfile = &text
	}
	styleGateValue := style.GateFor(manifestProfile, manifestMap)
	rawHtmlAllowlist := options.RawHtmlAllowlist

	for _, key := range sortedKeys(docMap) {
		if !documentFields[key] {
			add("UI_UNKNOWN_FIELD", key, fmt.Sprintf("Unknown document field '%s'.", key))
		}
	}
	if name, ok := docMap["name"].(string); !ok || !documentNameRE.MatchString(name) {
		add("UI_SCHEMA_INVALID", "name", "Document name must match ^[a-z][a-z0-9-]*$.")
	}
	if !hasOwn(docMap, "root") {
		add("UI_SCHEMA_INVALID", "root", "Document requires root.")
	} else if rootArray, ok := docMap["root"].([]any); ok && len(rootArray) == 0 {
		add("UI_SCHEMA_INVALID", "root", "Root array must not be empty.")
	}
	if hasOwnValue(docMap, "slots") {
		if slotsMap, ok := docMap["slots"].(map[string]any); !ok {
			add("UI_SCHEMA_INVALID", "slots", "slots must be an object.")
		} else {
			for _, slotName := range sortedKeys(slotsMap) {
				decl, ok := slotsMap[slotName].(map[string]any)
				if !ok {
					continue
				}
				if !hasOwn(decl, "accept") {
					continue
				}
				accept, ok := decl["accept"].(map[string]any)
				if !ok || len(accept) == 0 {
					add("UI_SCHEMA_INVALID", "slots."+slotName+".accept", "accept must be a non-empty object.")
					continue
				}
				for _, argName := range sortedKeys(accept) {
					argDecl := accept[argName]
					argPath := "slots." + slotName + ".accept." + argName
					if !slotArgNameRE.MatchString(argName) || reservedArgs[argName] || reservedNames[argName] || dangerousNames[argName] {
						add("UI_SCHEMA_INVALID", argPath, fmt.Sprintf("Invalid slot argument name '%s'.", argName))
					}
					argMap, ok := argDecl.(map[string]any)
					if !ok {
						add("UI_SCHEMA_INVALID", argPath, "Slot argument declaration must be an object.")
					} else if typ, ok := argMap["type"].(string); !ok || !components.ValueTypeNameSet[typ] {
						add("UI_SCHEMA_INVALID", argPath+".type", "Slot argument type is invalid.")
					}
				}
			}
		}
	}
	if hasOwnValue(docMap, "dataSources") {
		if sources, ok := docMap["dataSources"].(map[string]any); !ok {
			add("UI_SCHEMA_INVALID", "dataSources", "dataSources must be an object.")
		} else {
			for _, key := range sortedKeys(sources) {
				decl, ok := sources[key].(map[string]any)
				if !ok {
					add("UI_SCHEMA_INVALID", "dataSources."+key, "DataSource declaration must be an object.")
					continue
				}
				for _, field := range sortedKeys(decl) {
					if !dataSourceFields[field] {
						add("UI_UNKNOWN_FIELD", "dataSources."+key+"."+field, fmt.Sprintf("Unknown dataSource field '%s'.", field))
					}
				}
				if _, ok := decl["source"].(string); !ok {
					add("UI_SCHEMA_INVALID", "dataSources."+key+".source", "DataSource requires a source string.")
				}
			}
		}
	}
	if hasOwnValue(docMap, "inputs") {
		if inputs, ok := docMap["inputs"].(map[string]any); !ok {
			add("UI_SCHEMA_INVALID", "inputs", "inputs must be an object.")
		} else {
			for _, key := range sortedKeys(inputs) {
				decl := inputs[key]
				if reservedArgs[key] {
					add("UI_SCHEMA_INVALID", "inputs."+key, fmt.Sprintf("Input name '%s' is reserved.", key))
				} else if declMap, ok := decl.(map[string]any); ok {
					if typ, ok := declMap["type"].(string); !ok || !components.ValueTypeNameSet[typ] {
						add("UI_SCHEMA_INVALID", "inputs."+key+".type", "Input type is invalid.")
					}
				}
			}
		}
	}
	if hasOwnValue(docMap, "uses") {
		if uses, ok := docMap["uses"].(map[string]any); !ok {
			add("UI_SCHEMA_INVALID", "uses", "uses must be an object.")
		} else {
			for _, alias := range sortedKeys(uses) {
				entry, ok := uses[alias].(map[string]any)
				if !ok {
					continue
				}
				for _, field := range sortedKeys(entry) {
					if !usesFields[field] {
						add("UI_UNKNOWN_FIELD", "uses."+alias+"."+field, fmt.Sprintf("Unknown uses field '%s'.", field))
					}
				}
				path, ok := entry["path"].(string)
				if !ok {
					add("UI_SCHEMA_INVALID", "uses."+alias+".path", "uses entry requires path.")
					continue
				}
				if crossModuleRE.MatchString(path) {
					version, versionOk := entry["version"].(string)
					sha, shaOk := entry["sha256"].(string)
					if !versionOk || !logicSemverRE.MatchString(version) || !shaOk || !sha256RE.MatchString(sha) {
						add("UI_SCHEMA_INVALID", "uses."+alias, "Cross-module uses entry requires exact version and sha256.")
					}
				}
				if !usesPathRE.MatchString(path) {
					add("UI_SCHEMA_INVALID", "uses."+alias+".path", "uses path must be logic@<path> or <module>::<path>.")
				}
			}
		}
	}
	if hasOwnValue(docMap, "logic") {
		if logicModule, ok := docMap["logic"].(map[string]any); ok {
			if options.LogicModule {
				for _, field := range sortedKeys(logicModule) {
					if !logicModuleFields[field] {
						add("LOGIC_SCHEMA_INVALID", "logic."+field, fmt.Sprintf("Unknown logic module field '%s'.", field))
					}
				}
				version, ok := logicModule["version"].(string)
				if !ok || !logicSemverRE.MatchString(version) {
					add("LOGIC_SCHEMA_INVALID", "logic.version", "Logic module requires an exact semver version.")
				}
			} else {
				for _, field := range sortedKeys(logicModule) {
					if field != "computed" && field != "handlers" {
						add("UI_UNKNOWN_FIELD", "logic."+field, fmt.Sprintf("Unknown inline logic field '%s'.", field))
					}
				}
			}
		}
	}

	docInputs, _ := docMap["inputs"].(map[string]any)
	if docInputs == nil {
		docInputs = map[string]any{}
	}
	docSlots, _ := docMap["slots"].(map[string]any)
	if docSlots == nil {
		docSlots = map[string]any{}
	}
	docDataSources, _ := docMap["dataSources"].(map[string]any)
	if docDataSources == nil {
		docDataSources = map[string]any{}
	}
	uses, _ := docMap["uses"].(map[string]any)
	if uses == nil {
		uses = map[string]any{}
	}
	aliasNames := map[string]bool{}
	for alias := range uses {
		aliasNames[alias] = true
	}

	aliasModules := map[string]aliasModuleInfo{}
	for _, alias := range sortedKeys(uses) {
		entry, _ := uses[alias].(map[string]any)
		rawPath := ""
		if entry != nil {
			if text, ok := entry["path"].(string); ok {
				rawPath = text
			}
		}
		localPath := regexp.MustCompile(`^[a-z][a-zA-Z0-9_-]*::`).ReplaceAllString(rawPath, "")
		localPath = strings.TrimPrefix(localPath, "logic@")
		var mod any
		if value, ok := modules[localPath]; ok {
			mod = value
		} else if value, ok := modules[rawPath]; ok {
			mod = value
		}
		modRecord, _ := mod.(map[string]any)
		info := aliasModuleInfo{Module: modRecord, Computed: map[string]any{}, Handlers: map[string]any{}}
		if modRecord != nil {
			if computed, ok := modRecord["computed"].(map[string]any); ok {
				info.Computed = computed
			}
			if handlers, ok := modRecord["handlers"].(map[string]any); ok {
				info.Handlers = handlers
			}
		}
		aliasModules[alias] = info
	}

	var compositeDocManifest map[string]any
	for _, key := range sortedKeys(manifests) {
		candidate, ok := manifests[key].(map[string]any)
		if !ok || candidate["tier"] != "composite" {
			continue
		}
		typ, ok := candidate["type"].(string)
		if !ok {
			continue
		}
		parts := strings.Split(typ, "/")
		if parts[len(parts)-1] == docMap["name"] {
			compositeDocManifest = candidate
			break
		}
	}

	manifestInfoCache := map[string]*manifestInfo{}
	manifestInfoCached := map[string]bool{}
	var infoForType func(string) *manifestInfo
	infoForType = func(typ string) *manifestInfo {
		if manifestInfoCached[typ] {
			return manifestInfoCache[typ]
		}
		var info *manifestInfo
		if builtin, ok := builtinInfoTable[typ]; ok {
			info = normalizeManifestInfo(map[string]any{
				"events": builtin.Events, "props": builtin.Props, "commands": builtin.Commands,
			})
		} else if entry, ok := manifests[typ]; ok {
			info = normalizeManifestInfo(entry)
			if entryMap, ok := entry.(map[string]any); ok && info != nil && entryMap["tier"] == "composite" {
				if compDoc := findCompositeDocument(entry, documents); compDoc != nil {
					compositeProps := map[string]any{}
					if inputs, ok := compDoc["inputs"].(map[string]any); ok {
						for _, name := range sortedKeys(inputs) {
							decl, ok := inputs[name].(map[string]any)
							if !ok {
								continue
							}
							typ := "any"
							if text, ok := decl["type"].(string); ok {
								typ = text
							}
							compositeProps[name] = map[string]any{"type": typ, "bindable": decl["bindable"] == true}
						}
					}
					copyInfo := *info
					copyInfo.Props = compositeProps
					info = &copyInfo
				}
			}
		}
		manifestInfoCache[typ] = info
		manifestInfoCached[typ] = true
		return info
	}

	rawManifestCache := map[string]*rawManifestInfo{}
	rawManifestCached := map[string]bool{}
	rawInfoForType := func(typ string) *rawManifestInfo {
		if rawManifestCached[typ] {
			return rawManifestCache[typ]
		}
		var manifestEntry any
		if entry, ok := manifests[typ]; ok && entry != nil {
			manifestEntry = entry
		}
		var source any
		if manifestEntry != nil {
			source = manifestEntry
		} else if builtin, ok := components.BuiltinManifests[typ]; ok {
			source = builtin
		}
		info := buildRawManifestInfo(source)
		if entryMap, ok := manifestEntry.(map[string]any); ok && entryMap["tier"] == "composite" {
			if compDoc := findCompositeDocument(entryMap, documents); compDoc != nil {
				info = compositeDocumentRawInfo(info, compDoc, entryMap)
			}
		}
		rawManifestCache[typ] = info
		rawManifestCached[typ] = true
		return info
	}

	inline, _ := docMap["logic"].(map[string]any)
	if inline == nil {
		inline = map[string]any{}
	}
	computed := map[string]any{}
	if c, ok := inline["computed"].(map[string]any); ok && len(c) > 0 {
		computed = c
	}
	handlers := map[string]any{}
	if h, ok := inline["handlers"].(map[string]any); ok && len(h) > 0 {
		handlers = h
	}
	computedNames := map[string]bool{}
	for name := range computed {
		computedNames[name] = true
	}
	handlerNames := map[string]bool{}
	for name := range handlers {
		handlerNames[name] = true
	}
	logicNames := map[string]bool{}
	for name := range computedNames {
		logicNames[name] = true
	}
	for name := range handlerNames {
		logicNames[name] = true
	}

	addLogicName := func(name string, kind string, p string) {
		other := computedNames
		if kind == "computed" {
			other = handlerNames
		}
		if other[name] && strings.HasSuffix(p, "."+name) {
			add("LOGIC_NAME_DUPLICATE", "logic."+name, "")
		}
		if reservedNames[name] || aliasNames[name] {
			add("LOGIC_NAME_SHADOWED", p, "")
		}
	}
	for _, name := range sortedKeys(computed) {
		addLogicName(name, "computed", "logic.computed."+name)
	}
	for _, name := range sortedKeys(handlers) {
		addLogicName(name, "handler", "logic.handlers."+name)
	}

	var checkExprAst func(expr any, p string)
	var checkExprTyped func(value any, p string)

	checkExprAst = func(expr any, p string) {
		record, ok := expr.(map[string]any)
		if !ok {
			return
		}
		kind, ok := record["kind"].(string)
		if !ok || !exprKinds[kind] {
			return
		}
		if kind == "literal" {
			if !hasOwn(record, "value") || !expressions.IsLiteralPrimitive(record["value"]) {
				add("EXPR_LITERAL_INVALID", p, "Literal value must be a JSON primitive.")
			}
			return
		}
		if kind == "path" {
			parsed := expressions.ParsePath(record["path"])
			if !parsed.OK {
				add("EXPR_PATH_MALFORMED", p, parsed.Message)
			}
			return
		}
		if kind == "op" {
			op, _ := record["op"].(string)
			spec, known := expressions.GetOperatorSpec(op)
			if !known {
				add("EXPR_OP_ARITY", p, "")
			} else if args, ok := record["args"].([]any); ok {
				if len(args) < spec.MinArgs || (spec.HasMaxArgs && len(args) > spec.MaxArgs) {
					add("EXPR_OP_ARITY", p, "")
				}
			}
			if args, ok := record["args"].([]any); ok {
				for index, arg := range args {
					checkExprAst(arg, fmt.Sprintf("%s.args[%d]", p, index))
				}
			}
			return
		}
		if kind == "if" {
			checkExprAst(record["test"], p+".test")
			checkExprAst(record["then"], p+".then")
			checkExprAst(record["else"], p+".else")
			return
		}
		if kind != "call" {
			return
		}
		args, hasArgs := record["args"].([]any)
		if hasArgs {
			for index, arg := range args {
				checkExprAst(arg, fmt.Sprintf("%s.args[%d]", p, index))
			}
		}
		fn, ok := record["fn"].(string)
		if !ok {
			return
		}
		argc := 0
		if hasArgs {
			argc = len(args)
		}
		dot := strings.Index(fn, ".")
		if dot == -1 {
			if computedNames[fn] {
				params := 0
				if decl, ok := computed[fn].(map[string]any); ok {
					if paramList, ok := decl["params"].([]any); ok {
						params = len(paramList)
					}
				}
				if argc != params {
					add("LOGIC_ARITY_MISMATCH", p, "")
				}
			} else if handlerNames[fn] {
				add("LOGIC_REF_KIND_MISMATCH", p, "")
			}
			return
		}
		alias := fn[:dot]
		rest := fn[dot+1:]
		if builtinNamespaces[alias] || !aliasNames[alias] {
			return
		}
		if strings.Contains(rest, ".") {
			add("LOGIC_REF_UNRESOLVED", p, "")
			return
		}
		aliasInfo, exists := aliasModules[alias]
		if !exists || aliasInfo.Module == nil {
			add("LOGIC_REF_UNRESOLVED", p, "")
			return
		}
		if hasOwn(aliasInfo.Handlers, rest) {
			add("LOGIC_REF_KIND_MISMATCH", p, "")
			return
		}
		decl, ok := aliasInfo.Computed[rest].(map[string]any)
		if !ok {
			add("LOGIC_REF_UNRESOLVED", p, "")
			return
		}
		params := 0
		if paramList, ok := decl["params"].([]any); ok {
			params = len(paramList)
		}
		if argc != params {
			add("LOGIC_ARITY_MISMATCH", p, "")
		}
	}

	checkExprTyped = func(value any, p string) {
		if value == nil {
			return
		}
		if _, ok := value.(bool); ok {
			return
		}
		if text, ok := value.(string); ok {
			if _, err := expressions.ParseExpressionText(text, nil); err != nil {
				if exprErr, ok := expressions.IsExpressionError(err); ok {
					add(exprErr.Code, p, exprErr.Message)
				} else {
					add("EXPR_TEXT_SYNTAX", p, "Expression text is invalid.")
				}
			}
			return
		}
		if record, ok := value.(map[string]any); ok {
			if kind, ok := record["kind"].(string); ok {
				if !exprKinds[kind] {
					add("EXPR_NODE_INVALID", p, fmt.Sprintf("Unknown expression node kind '%s'.", kind))
					return
				}
				checkExprAst(value, p)
				return
			}
		}
		add("UI_VALUE_INVALID", p, "Expression position must be an expression or boolean.")
	}

	resolveHandlerRef := func(ref any, p string) ([]string, bool) {
		text, ok := ref.(string)
		if !ok {
			return nil, false
		}
		dot := strings.Index(text, ".")
		if dot == -1 {
			if handlerNames[text] {
				return paramsOf(handlers[text]), true
			}
			if computedNames[text] {
				add("LOGIC_REF_KIND_MISMATCH", p, "")
				return nil, false
			}
			add("LOGIC_REF_UNRESOLVED", p, "")
			return nil, false
		}
		alias := text[:dot]
		name := text[dot+1:]
		if !aliasNames[alias] {
			add("LOGIC_REF_UNRESOLVED", p, "")
			return nil, false
		}
		if strings.Contains(name, ".") {
			add("LOGIC_REF_UNRESOLVED", p, "")
			return nil, false
		}
		aliasInfo, exists := aliasModules[alias]
		if !exists || aliasInfo.Module == nil {
			add("LOGIC_REF_UNRESOLVED", p, "")
			return nil, false
		}
		if hasOwn(aliasInfo.Computed, name) {
			add("LOGIC_REF_KIND_MISMATCH", p, "")
			return nil, false
		}
		decl, ok := aliasInfo.Handlers[name].(map[string]any)
		if !ok {
			add("LOGIC_REF_UNRESOLVED", p, "")
			return nil, false
		}
		return paramsOf(decl), true
	}

	checkInputArity := func(params []string, input any, p, code string) {
		if input == nil {
			return
		}
		if len(params) == 0 {
			add(code, p, "")
			return
		}
		if len(params) > 1 {
			inputMap, ok := input.(map[string]any)
			if !ok {
				add(code, p, "")
				return
			}
			expected := map[string]bool{}
			for _, param := range params {
				expected[param] = true
			}
			if len(inputMap) != len(expected) {
				add(code, p, "")
				return
			}
			for key := range inputMap {
				if !expected[key] {
					add(code, p, "")
					return
				}
			}
		}
	}

	var collectValueWrappers func(value any, p string)
	collectValueWrappers = func(value any, p string) {
		if items, ok := value.([]any); ok {
			for index, item := range items {
				collectValueWrappers(item, fmt.Sprintf("%s[%d]", p, index))
			}
			return
		}
		record, ok := value.(map[string]any)
		if !ok {
			return
		}
		keys := sortedKeys(record)
		wrapperKeys := []string{}
		for _, key := range keys {
			if key == "$expr" || key == "$bind" || key == "$literal" {
				wrapperKeys = append(wrapperKeys, key)
			}
		}
		if len(wrapperKeys) > 1 {
			add("UI_VALUE_WRAPPER_CONFLICT", p, "Value wrapper declares multiple kinds.")
			return
		}
		if len(wrapperKeys) == 1 {
			if len(keys) > 1 {
				add("UI_VALUE_WRAPPER_CONFLICT", p, "Value wrapper must not be mixed with other keys.")
				return
			}
			if hasOwn(record, "$expr") {
				checkExprTyped(record["$expr"], p)
			}
			return
		}
		for _, key := range keys {
			if strings.HasPrefix(key, "$") {
				add("UI_VALUE_INVALID", p, "Unknown dollar-prefixed key in value position.")
				return
			}
		}
		if kind, ok := record["kind"].(string); ok && exprKinds[kind] {
			add("UI_VALUE_INVALID", p, "Bare expression AST in value position; use $expr.")
			return
		}
		for _, key := range keys {
			collectValueWrappers(record[key], p+"."+key)
		}
	}

	type idTarget struct {
		Type string
		Path string
	}
	nodeIDMap := map[string]idTarget{}
	idOccurrences := map[string]int{}

	var checkEffect func(effect any, p string)
	var effectListPaths func(effects any, p string)
	var checkActionDescriptor func(action map[string]any, p string)
	var checkActionItem func(item any, p string)

	effectListPaths = func(effects any, p string) {
		items, ok := effects.([]any)
		if !ok {
			return
		}
		for index, effect := range items {
			checkEffect(effect, fmt.Sprintf("%s[%d]", p, index))
		}
	}

	checkActionDescriptor = func(action map[string]any, p string) {
		typ, _ := action["type"].(string)
		if _, ok := action["type"].(string); !ok || !actionTypes[typ] {
			add("UI_SCHEMA_INVALID", p+".type", fmt.Sprintf("Unknown action type '%v'.", action["type"]))
		}
		if profileCaps != nil {
			if rawActions, ok := profileCaps["actions"].([]any); ok {
				actions := []string{}
				for _, item := range rawActions {
					if text, ok := item.(string); ok {
						actions = append(actions, text)
					}
				}
				if typ == "command" {
					if !includesString(actions, "command") {
						add("PROFILE_COMMAND_UNSUPPORTED", p+".type", "")
					}
				} else if _, ok := action["type"].(string); ok && !includesString(actions, typ) {
					add("PROFILE_ACTION_UNSUPPORTED", p+".type", "")
				}
			}
		}
		switch typ {
		case "operation":
			collectValueWrappers(action["input"], p+".input")
		case "model":
			collectValueWrappers(action["id"], p+".id")
			collectValueWrappers(action["payload"], p+".payload")
		case "url":
			collectValueWrappers(action["headers"], p+".headers")
			collectValueWrappers(action["body"], p+".body")
		case "local":
			effectListPaths(action["effects"], p+".effects")
		case "handler":
			collectValueWrappers(action["input"], p+".input")
		case "ref":
			params, resolved := resolveHandlerRef(action["ref"], p+".ref")
			collectValueWrappers(action["input"], p+".input")
			if resolved {
				checkInputArity(params, action["input"], p+".input", "LOGIC_ARITY_MISMATCH")
			}
		case "command":
			collectValueWrappers(action["input"], p+".input")
			collectValueWrappers(action["itemKey"], p+".itemKey")
			target, _ := action["target"].(string)
			targetInfo, exists := nodeIDMap[target]
			if !exists {
				add("UI_COMMAND_TARGET_UNKNOWN", p+".target", "")
				break
			}
			info := infoForType(targetInfo.Type)
			if info != nil && info.Commands != nil {
				command, _ := action["command"].(string)
				params, exists := info.Commands[command]
				if !exists {
					add("UI_COMMAND_UNKNOWN", p+".command", "")
				} else {
					checkInputArity(params, action["input"], p+".input", "UI_COMMAND_INPUT_INVALID")
				}
			}
		}
		effectListPaths(action["onSuccess"], p+".onSuccess")
		effectListPaths(action["onError"], p+".onError")
	}

	checkActionItem = func(item any, p string) {
		if items, ok := item.([]any); ok {
			for index, entry := range items {
				checkActionItem(entry, fmt.Sprintf("%s[%d]", p, index))
			}
			return
		}
		record, ok := item.(map[string]any)
		if !ok {
			return
		}
		if _, ok := record["type"].(string); ok {
			if hasOwn(record, "if") {
				add("UI_DISCRIMINATOR_CONFLICT", p, "Action item must not have both type and if.")
			}
			checkActionDescriptor(record, p)
			return
		}
		if hasOwn(record, "if") {
			checkExprTyped(record["if"], p+".if")
			checkActionItem(record["then"], p+".then")
			if branches, ok := record["elif"].([]any); ok {
				for index, branch := range branches {
					branchMap, ok := branch.(map[string]any)
					if !ok {
						continue
					}
					checkExprTyped(branchMap["when"], fmt.Sprintf("%s.elif[%d].when", p, index))
					checkActionItem(branchMap["then"], fmt.Sprintf("%s.elif[%d].then", p, index))
				}
			}
			if hasOwn(record, "else") {
				checkActionItem(record["else"], p+".else")
			}
		}
	}

	checkEffect = func(effect any, p string) {
		record, ok := effect.(map[string]any)
		if !ok {
			return
		}
		typ, typeOk := record["type"].(string)
		if !typeOk || !effectTypes[typ] {
			add("UI_SCHEMA_INVALID", p+".type", fmt.Sprintf("Unknown effect type '%v'.", record["type"]))
		}
		if profileCaps != nil {
			if rawEffects, ok := profileCaps["effects"].([]any); ok {
				effects := []string{}
				for _, item := range rawEffects {
					if text, ok := item.(string); ok {
						effects = append(effects, text)
					}
				}
				if !typeOk || !includesString(effects, typ) {
					add("PROFILE_EFFECT_UNSUPPORTED", p+".type", "")
				}
			}
		}
		switch typ {
		case "setValue":
			root := parsePathRoot(record["path"])
			if root != "values" {
				add("UI_EFFECT_PATH_ROOT_INVALID", p+".path", "")
			}
			if path, ok := record["path"].(string); ok && hasForbiddenSegment(path) {
				add("UI_EFFECT_PATH_ROOT_INVALID", p+".path", "")
			}
			collectValueWrappers(record["value"], p+".value")
		case "setMeta":
			root := parsePathRoot(record["path"])
			if root != "meta" {
				add("UI_EFFECT_PATH_ROOT_INVALID", p+".path", "")
			}
			segment, hasSegment := secondSegment(record["path"])
			if root == "meta" && hasSegment && metaReservedSet[segment] {
				add("UI_META_RESERVED_WRITE", p+".path", "")
			}
			collectValueWrappers(record["meta"], p+".meta")
		case "setError":
			if path, ok := record["path"].(string); ok && hasForbiddenSegment(path) {
				add("FORM_PATH_INVALID", p+".path", "")
			}
			collectValueWrappers(record["error"], p+".error")
		case "refreshDataSource", "invalidateKey":
			if key, ok := record["key"].(string); ok {
				if !hasOwn(docDataSources, key) {
					add("UI_DATASOURCE_UNKNOWN", p+".key", "")
				}
			}
		case "toast":
			messageKey, hasMessageKey := record["messageKey"]
			_, hasMessage := record["message"]
			if hasMessageKey {
				if _, ok := messageKey.(string); !ok {
					add("UI_I18N_KEY_NOT_LITERAL", p+".messageKey", "")
				}
				if params, ok := record["messageParams"].(map[string]any); ok {
					for _, key := range sortedKeys(params) {
						collectValueWrappers(params[key], p+".messageParams."+key)
					}
				}
			} else {
				collectValueWrappers(record["message"], p+".message")
			}
			if hasMessageKey == hasMessage {
				add("UI_TOAST_MESSAGE_INVALID", p, "toast requires exactly one of messageKey or message.")
			}
		case "resetForm":
			for _, key := range sortedKeys(record) {
				if key != "type" && key != "formId" {
					add("UI_UNKNOWN_FIELD", p+"."+key, fmt.Sprintf("Unknown resetForm field '%s'.", key))
				}
			}
			if formID, ok := record["formId"].(string); ok {
				targetInfo, exists := nodeIDMap[formID]
				if !exists || targetInfo.Type != "ui/form" {
					add("UI_FORM_TARGET_UNKNOWN", p+".formId", "resetForm targets an unknown ui/form id.")
				}
			}
		case "focus", "scrollTo", "measure":
			if target, ok := record["target"].(string); ok {
				if _, exists := nodeIDMap[target]; !exists {
					add("UI_EFFECT_TARGET_UNKNOWN", p+".target", "Effect target does not match a node id.")
				}
			}
			collectValueWrappers(record["itemKey"], p+".itemKey")
			effectListPaths(record["onResult"], p+".onResult")
			effectListPaths(record["onError"], p+".onError")
		case "navigate":
			if params, ok := record["params"].(map[string]any); ok {
				for _, key := range sortedKeys(params) {
					collectValueWrappers(params[key], p+".params."+key)
				}
			}
			if query, ok := record["query"].(map[string]any); ok {
				for _, key := range sortedKeys(query) {
					collectValueWrappers(query[key], p+".query."+key)
				}
			}
		case "emit":
			if compositeDocManifest != nil {
				if events, ok := compositeDocManifest["events"].(map[string]any); ok {
					if event, ok := record["event"].(string); ok && !hasOwn(events, event) {
						add("UI_EVENT_UNDECLARED", p+".event", "")
					}
				}
			}
			collectValueWrappers(record["payload"], p+".payload")
		}
	}

	containerNames := map[string]bool{}
	checkStyle := func(styleValue any, p string, hasAncestorContainer bool) {
		ancestor := hasAncestorContainer
		styleDiagnostics := style.ValidateStyleNode(styleValue, p, style.StyleValidationContext{
			Gate:                 styleGateValue,
			Tokens:               tokenSet,
			HasAncestorContainer: &ancestor,
			OnExpr:               func(expr any, exprPath string) { checkExprTyped(expr, exprPath) },
		})
		for _, diagnostic := range styleDiagnostics {
			add(diagnostic.Code, diagnostic.Path, diagnostic.Message)
		}
		styleMap, ok := styleValue.(map[string]any)
		if !ok {
			return
		}
		if container, ok := styleMap["container"].(map[string]any); ok {
			if name, ok := container["name"].(string); ok {
				if containerNames[name] {
					add("STYLE_CONTAINER_INVALID", p+".container.name", "")
				} else {
					containerNames[name] = true
				}
			}
		}
	}

	checkClassName := func(className any, p string) {
		parsed := style.ParseClassName(className, p, styleGateValue, tokenSet)
		for _, diagnostic := range parsed.Diagnostics {
			add(diagnostic.Code, diagnostic.Path, diagnostic.Message)
		}
	}

	checkI18nProps := func(props any, p string) {
		propsMap, ok := props.(map[string]any)
		if !ok {
			return
		}
		for _, key := range sortedKeys(propsMap) {
			if strings.HasSuffix(key, "Key") {
				if _, ok := propsMap[key].(string); !ok {
					add("UI_I18N_KEY_NOT_LITERAL", p+"."+key, "")
				}
			}
			if strings.HasSuffix(key, "Params") {
				baseKey := strings.TrimSuffix(key, "Params") + "Key"
				if !hasOwn(propsMap, baseKey) {
					add("UI_I18N_PARAMS_WITHOUT_KEY", p+"."+key, "")
				}
			}
		}
	}

	checkBind := func(pathValue any, p, typ, prop string) {
		path, ok := pathValue.(string)
		if !ok {
			return
		}
		root := parsePathRoot(path)
		if root != "values" && root != "args" {
			add("UI_BIND_INVALID", p, "")
			return
		}
		if hasForbiddenSegment(path) {
			add("UI_BIND_INVALID", p, "")
			return
		}
		if root == "args" {
			inputName, hasInputName := secondSegment(path)
			if !hasInputName || !hasOwn(docInputs, inputName) {
				add("UI_BIND_INVALID", p, "")
				return
			}
			inputDecl, ok := docInputs[inputName].(map[string]any)
			if !ok || inputDecl["bindable"] != true {
				add("UI_BIND_NOT_BINDABLE", p, "")
			}
		}
		info := infoForType(typ)
		if info != nil && len(info.Props) > 0 {
			decl, ok := info.Props[prop].(map[string]any)
			if !ok || decl["bindable"] != true {
				add("UI_BIND_NOT_BINDABLE", p, "")
			}
		}
	}

	checkLogicExport := func(_ string, decl any, kind string, p string) {
		declMap, ok := decl.(map[string]any)
		if !ok {
			return
		}
		params := paramsOf(declMap)
		paramNames := map[string]bool{}
		rootScope := map[string]bool{}
		declareInScope := func(scope map[string]bool, local, locPath string) {
			if scope[local] {
				add("LOGIC_NAME_DUPLICATE", locPath, "")
			} else if reservedNames[local] || aliasNames[local] || reservedArgs[local] {
				add("LOGIC_NAME_SHADOWED", locPath, "")
			}
			scope[local] = true
		}
		declareName := func(local, locPath string, scope map[string]bool) {
			if paramNames[local] {
				add("LOGIC_NAME_DUPLICATE", locPath, "")
				return
			}
			declareInScope(scope, local, locPath)
		}
		for _, param := range params {
			if paramNames[param] {
				add("LOGIC_NAME_DUPLICATE", p+".params", "")
			}
			if reservedNames[param] || aliasNames[param] || reservedArgs[param] {
				add("LOGIC_NAME_SHADOWED", p+".params", "")
			}
			paramNames[param] = true
			rootScope[param] = true
		}
		if kind == "computed" && hasOwn(declMap, "expr") {
			checkExprTyped(declMap["expr"], p+".expr")
		}
		allowedExportKeys := map[string]bool{"params": true, "steps": true}
		if kind == "computed" {
			allowedExportKeys["expr"] = true
		}
		for _, key := range sortedKeys(declMap) {
			if !allowedExportKeys[key] {
				add("LOGIC_SCHEMA_INVALID", p+"."+key, fmt.Sprintf("Unknown logic export field '%s'.", key))
			}
		}
		hasExpr := hasOwn(declMap, "expr")
		hasSteps := hasOwn(declMap, "steps")
		if kind == "computed" && hasExpr == hasSteps {
			add("LOGIC_SCHEMA_INVALID", p, "Computed export requires exactly one of expr or steps.")
		}
		if kind == "handler" && !hasSteps {
			add("LOGIC_SCHEMA_INVALID", p, "Handler export requires steps.")
		}

		var walkSteps func(steps any, base string, scope map[string]bool)
		walkBranches := func(branches any, base string, requireWhen bool) {
			items, ok := branches.([]any)
			if !ok || len(items) == 0 {
				add("LOGIC_SCHEMA_INVALID", base, "branches must be a non-empty array.")
				return
			}
			for index, branch := range items {
				branchPath := fmt.Sprintf("%s[%d]", base, index)
				branchMap, ok := branch.(map[string]any)
				if !ok {
					add("LOGIC_SCHEMA_INVALID", branchPath, "Branch must be an object.")
					continue
				}
				if requireWhen && !hasOwn(branchMap, "when") {
					add("LOGIC_SCHEMA_INVALID", branchPath+".when", "Branch requires when.")
				} else if hasOwn(branchMap, "when") {
					if requireWhen {
						checkExprTyped(branchMap["when"], branchPath+".when")
					} else {
						collectValueWrappers(branchMap["when"], branchPath+".when")
					}
				}
				if !hasOwn(branchMap, "then") {
					add("LOGIC_SCHEMA_INVALID", branchPath+".then", "Branch requires then.")
				} else {
					walkSteps(branchMap["then"], branchPath+".then", map[string]bool{})
				}
			}
		}
		var walkStep func(step any, sp string, scope map[string]bool)
		walkSteps = func(steps any, base string, scope map[string]bool) {
			if items, ok := steps.([]any); ok {
				for index, step := range items {
					walkStep(step, fmt.Sprintf("%s[%d]", base, index), scope)
				}
			} else if _, ok := steps.(map[string]any); ok {
				walkStep(steps, base, scope)
			} else {
				add("LOGIC_SCHEMA_INVALID", base, "steps must be a step or a non-empty step list.")
			}
		}
		walkStep = func(step any, sp string, scope map[string]bool) {
			stepMap, ok := step.(map[string]any)
			if !ok {
				return
			}
			for _, key := range forbiddenStepKeys {
				if hasOwn(stepMap, key) {
					add("LOGIC_FORBIDDEN_CONSTRUCT", sp+"."+key, fmt.Sprintf("Forbidden logic construct '%s'.", key))
					return
				}
			}
			if hasOwn(stepMap, "callAction") {
				if kind == "computed" {
					add("LOGIC_CALLACTION_ACTION_INVALID", sp+".callAction", "")
				}
				action, ok := stepMap["callAction"].(map[string]any)
				if ok {
					switch action["type"] {
					case "ref":
						params, resolved := resolveHandlerRef(action["ref"], sp+".callAction.ref")
						collectValueWrappers(action["input"], sp+".callAction.input")
						if resolved {
							checkInputArity(params, action["input"], sp+".callAction.input", "LOGIC_ARITY_MISMATCH")
						}
					case "operation":
						collectValueWrappers(action["input"], sp+".callAction.input")
					case "local":
						effectListPaths(action["effects"], sp+".callAction.effects")
					default:
						add("LOGIC_CALLACTION_ACTION_INVALID", sp+".callAction.type", "")
					}
				}
				if result, ok := stepMap["result"].(string); ok {
					declareName(result, sp+".result", scope)
				}
				return
			}
			if hasOwn(stepMap, "if") {
				checkExprTyped(stepMap["if"], sp+".if")
				walkSteps(stepMap["then"], sp+".then", map[string]bool{})
				if branches, ok := stepMap["elif"].([]any); ok {
					for index, branch := range branches {
						branchMap, ok := branch.(map[string]any)
						if !ok {
							continue
						}
						checkExprTyped(branchMap["when"], fmt.Sprintf("%s.elif[%d].when", sp, index))
						walkSteps(branchMap["then"], fmt.Sprintf("%s.elif[%d].then", sp, index), map[string]bool{})
					}
				}
				if hasOwn(stepMap, "else") {
					walkSteps(stepMap["else"], sp+".else", map[string]bool{})
				}
				return
			}
			if hasOwn(stepMap, "let") {
				if name, ok := stepMap["let"].(string); ok {
					declareName(name, sp+".let", scope)
				}
				hasExprStep := hasOwn(stepMap, "expr")
				hasValueStep := hasOwn(stepMap, "value")
				if hasExprStep == hasValueStep {
					add("LOGIC_SCHEMA_INVALID", sp, "let requires exactly one of expr or value.")
				}
				if hasExprStep {
					checkExprTyped(stepMap["expr"], sp+".expr")
				} else if hasValueStep {
					collectValueWrappers(stepMap["value"], sp+".value")
				}
				return
			}
			if hasOwn(stepMap, "return") {
				collectValueWrappers(stepMap["return"], sp+".return")
				return
			}
			if hasOwn(stepMap, "for") {
				if !hasOwn(stepMap, "from") || !hasOwn(stepMap, "to") {
					add("LOGIC_SCHEMA_INVALID", sp, "for step requires from and to.")
				}
				bodyScope := map[string]bool{}
				if name, ok := stepMap["for"].(string); ok {
					declareInScope(bodyScope, name, sp+".for")
				}
				if !hasOwn(stepMap, "steps") {
					add("LOGIC_SCHEMA_INVALID", sp+".steps", "for step requires steps.")
				} else {
					walkSteps(stepMap["steps"], sp+".steps", bodyScope)
				}
				if hasOwn(stepMap, "empty") {
					walkSteps(stepMap["empty"], sp+".empty", map[string]bool{})
				}
				return
			}
			if hasOwn(stepMap, "forEach") {
				if !hasOwn(stepMap, "in") {
					add("LOGIC_SCHEMA_INVALID", sp+".in", "forEach step requires in.")
				} else {
					checkExprTyped(stepMap["in"], sp+".in")
				}
				bodyScope := map[string]bool{}
				if name, ok := stepMap["forEach"].(string); ok {
					declareInScope(bodyScope, name, sp+".forEach")
				}
				if name, ok := stepMap["index"].(string); ok {
					declareInScope(bodyScope, name, sp+".index")
				}
				if !hasOwn(stepMap, "steps") {
					add("LOGIC_SCHEMA_INVALID", sp+".steps", "forEach step requires steps.")
				} else {
					walkSteps(stepMap["steps"], sp+".steps", bodyScope)
				}
				if hasOwn(stepMap, "empty") {
					walkSteps(stepMap["empty"], sp+".empty", map[string]bool{})
				}
				return
			}
			if hasOwn(stepMap, "switch") {
				checkExprTyped(stepMap["switch"], sp+".switch")
				if !hasOwn(stepMap, "cases") {
					add("LOGIC_SCHEMA_INVALID", sp+".cases", "switch step requires cases.")
				} else {
					walkBranches(stepMap["cases"], sp+".cases", false)
				}
				if hasOwn(stepMap, "default") {
					walkSteps(stepMap["default"], sp+".default", map[string]bool{})
				}
				return
			}
			if hasOwn(stepMap, "match") {
				walkBranches(stepMap["match"], sp+".match", true)
				if hasOwn(stepMap, "default") {
					walkSteps(stepMap["default"], sp+".default", map[string]bool{})
				}
				return
			}
			add("LOGIC_STATEMENT_NOT_ALLOWED", sp, "Unknown logic step.")
		}
		if _, ok := declMap["steps"].([]any); ok {
			walkSteps(declMap["steps"], p+".steps", rootScope)
		} else if _, ok := declMap["steps"].(map[string]any); ok {
			walkSteps(declMap["steps"], p+".steps", rootScope)
		} else if hasSteps {
			add("LOGIC_SCHEMA_INVALID", p+".steps", "steps must be a step or a step list.")
		}
	}

	for _, name := range sortedKeys(computed) {
		checkLogicExport(name, computed[name], "computed", "logic.computed."+name)
	}
	for _, name := range sortedKeys(handlers) {
		checkLogicExport(name, handlers[name], "handler", "logic.handlers."+name)
	}

	resolveValidatorStatus := func(name string) string {
		if computedNames[name] {
			return "ok"
		}
		if handlerNames[name] {
			return "kind-mismatch"
		}
		dot := strings.Index(name, ".")
		if dot != -1 {
			alias := name[:dot]
			rest := name[dot+1:]
			if aliasNames[alias] && !strings.Contains(rest, ".") {
				if aliasInfo, ok := aliasModules[alias]; ok && aliasInfo.Module != nil {
					if hasOwn(aliasInfo.Computed, rest) {
						return "ok"
					}
					if hasOwn(aliasInfo.Handlers, rest) {
						return "kind-mismatch"
					}
				}
			}
		}
		return "missing"
	}

	isValueWrapperRecord := func(value any) bool {
		record, ok := value.(map[string]any)
		if !ok {
			return false
		}
		return hasOwn(record, "$expr") || hasOwn(record, "$bind") || hasOwn(record, "$literal")
	}

	checkA11yLabel := func(node map[string]any, typ, p string) {
		if !components.InteractiveRequiresLabel[typ] {
			return
		}
		a11y, _ := node["a11y"].(map[string]any)
		props, _ := node["props"].(map[string]any)
		ok := false
		if a11y != nil {
			if labelKey, ok2 := a11y["labelKey"].(string); ok2 && labelKey != "" {
				ok = true
			}
		}
		if !ok {
			if typ == "ui/button" {
				ok = hasOwn(props, "textKey") || hasOwn(props, "text")
			} else {
				ok = hasOwn(props, "labelKey")
			}
		}
		if !ok {
			add("UI_A11Y_LABEL_MISSING", p, fmt.Sprintf("'%s' requires an accessible label.", typ))
		}
	}

	checkProps := func(node map[string]any, p string) {
		typ, _ := node["type"].(string)
		rawInfo := rawInfoForType(typ)
		props, propsOk := node["props"].(map[string]any)
		var propsValue any
		if propsOk {
			propsValue = props
			checkI18nProps(props, p+".props")
		}
		if rawInfo != nil {
			for _, name := range sortedKeysOfPropDecls(rawInfo.Props) {
				decl := rawInfo.Props[name]
				if !decl.Required {
					continue
				}
				if !propsOk || !hasOwn(props, name) {
					add("UI_INPUT_REQUIRED_MISSING", p+".props."+name, fmt.Sprintf("Required prop '%s' is missing.", name))
				}
			}
		}
		if !propsOk {
			checkA11yLabel(node, typ, p)
			return
		}
		for _, prop := range sortedKeys(props) {
			value := props[prop]
			if rawInfo != nil {
				decl, exists := rawInfo.Props[prop]
				if !exists {
					if !strings.HasSuffix(prop, "Key") && !strings.HasSuffix(prop, "Params") {
						add("UI_PROP_UNKNOWN", p+".props."+prop, fmt.Sprintf("Unknown prop '%s' for '%s'.", prop, typ))
					}
				} else if !isValueWrapperRecord(value) && decl.Type != "any" && !components.MatchesDeclaredType(decl.Type, value) {
					add("UI_PROP_TYPE_INVALID", p+".props."+prop, fmt.Sprintf("Prop '%s' value does not match type '%s'.", prop, decl.Type))
				}
			}
			if valueMap, ok := value.(map[string]any); ok && hasOwn(valueMap, "$bind") && len(valueMap) == 1 {
				checkBind(valueMap["$bind"], p+".props."+prop+".$bind", typ, prop)
			} else {
				collectValueWrappers(value, p+".props."+prop)
			}
		}
		_ = propsValue
		checkA11yLabel(node, typ, p)
		if typ == "ui/form" && hasOwn(props, "validation") {
			compiled := form.CompileFormValidation(props["validation"], p+".props.validation", resolveValidatorStatus, nil)
			for _, diagnostic := range compiled.Diagnostics {
				add(diagnostic.Code, diagnostic.Path, diagnostic.Message)
			}
		}
		if hasOwn(props, "rules") {
			fieldPath := ""
			if name, ok := props["name"].(string); ok {
				fieldPath = name
			}
			_, diagnostics := form.CompileFieldRules(props["rules"], fieldPath, p+".props.rules", resolveValidatorStatus, nil)
			for _, diagnostic := range diagnostics {
				add(diagnostic.Code, diagnostic.Path, diagnostic.Message)
			}
		}
	}

	exprStringKeys := map[string]bool{"$if": true, "when": true, "items": true, "where": true, "key": true, "in": true, "switch": true}
	collectArgsRefs := func(value any, out map[string]bool) {
		var walk func(any)
		walk = func(v any) {
			if items, ok := v.([]any); ok {
				for _, item := range items {
					walk(item)
				}
				return
			}
			record, ok := v.(map[string]any)
			if !ok {
				return
			}
			if record["kind"] == "path" {
				if path, ok := record["path"].(string); ok {
					match := regexp.MustCompile(`^args\.([A-Za-z_$][A-Za-z0-9_$]*)`).FindStringSubmatch(path)
					if match != nil {
						out[match[1]] = true
					}
					return
				}
			}
			if exprText, ok := record["$expr"].(string); ok {
				for _, match := range argsRefRE.FindAllStringSubmatch(exprText, -1) {
					out[match[1]] = true
				}
				return
			}
			for _, key := range sortedKeys(record) {
				child := record[key]
				if text, ok := child.(string); ok && exprStringKeys[key] {
					for _, match := range argsRefRE.FindAllStringSubmatch(text, -1) {
						out[match[1]] = true
					}
				} else {
					walk(child)
				}
			}
		}
		walk(value)
	}

	var walkNode func(node any, p string, ctx walkContext)
	walkNode = func(node any, p string, ctx walkContext) {
		if items, ok := node.([]any); ok {
			for index, child := range items {
				walkNode(child, fmt.Sprintf("%s[%d]", p, index), ctx)
			}
			return
		}
		nodeMap, ok := node.(map[string]any)
		if !ok {
			return
		}
		if typ, ok := nodeMap["type"].(string); ok {
			if hasOwn(nodeMap, "$if") || hasOwn(nodeMap, "$for") || hasOwn(nodeMap, "$slot") || hasOwn(nodeMap, "$outlet") {
				add("UI_DISCRIMINATOR_CONFLICT", p+".type", "Node must not combine type with a control key.")
			}
			for _, key := range sortedKeys(nodeMap) {
				if !componentNodeFields[key] {
					add("UI_UNKNOWN_FIELD", p+"."+key, fmt.Sprintf("Unknown component node field '%s'.", key))
				}
			}
			if !componentTypeRE.MatchString(typ) {
				add("UI_SCHEMA_INVALID", p+".type", fmt.Sprintf("Invalid component type '%s'.", typ))
			}
			if id, ok := nodeMap["id"].(string); ok {
				idOccurrences[id]++
				if idOccurrences[id] > 1 {
					add("UI_ID_DUPLICATE", p+".id", "")
				}
				if _, exists := nodeIDMap[id]; !exists {
					nodeIDMap[id] = idTarget{Type: typ, Path: p}
				}
			}
			if typ == "ui/raw-html" {
				if profileCaps != nil && profileCaps["rawHtml"] != true {
					add("PROFILE_RAWHTML_UNSUPPORTED", p+".type", "")
				}
				rawProps, _ := nodeMap["props"].(map[string]any)
				if rawProps == nil {
					rawProps = map[string]any{}
				}
				rawSources := []string{}
				for _, key := range []string{"html", "asset", "src"} {
					if hasOwn(rawProps, key) {
						rawSources = append(rawSources, key)
					}
				}
				if len(rawSources) != 1 {
					add("UI_RAWHTML_SOURCE_INVALID", p+".props", "")
				}
				for _, key := range []string{"asset", "src"} {
					if !hasOwn(rawProps, key) {
						continue
					}
					value, ok := rawProps[key].(string)
					if !ok {
						add("UI_RAWHTML_SOURCE_INVALID", p+".props."+key, "")
						continue
					}
					for _, issue := range components.ValidateRawHtmlSource(key, value, rawHtmlAllowlist) {
						add(issue.Code, p+".props."+key, issue.Message)
					}
				}
				if html, ok := rawProps["html"].(string); ok {
					sanitized := components.SanitizeRawHtml(html, &components.SanitizeOptions{
						Allowlist: rawHtmlAllowlist,
						Path:      p + ".props.html",
						HasPath:   true,
						Mode:      "html",
					})
					if !sanitized.OK {
						for _, diagnostic := range sanitized.Diagnostics {
							diagPath := diagnostic.Path
							if diagPath == "" {
								diagPath = p + ".props.html"
							}
							add(diagnostic.Code, diagPath, diagnostic.Message)
						}
					}
				}
			}
			info := infoForType(typ)
			if info != nil && info.Events != nil {
				if events, ok := nodeMap["events"].(map[string]any); ok {
					for _, trigger := range sortedKeys(events) {
						if !includesString(info.Events, trigger) {
							add("UI_EVENT_UNKNOWN", p+".events."+trigger, "")
						}
					}
				}
			}
			checkProps(nodeMap, p)
			if events, ok := nodeMap["events"].(map[string]any); ok {
				for _, trigger := range sortedKeys(events) {
					checkActionItem(events[trigger], p+".events."+trigger)
				}
			}
			declaresContainer := false
			if styleMap, ok := nodeMap["style"].(map[string]any); ok {
				if _, ok := styleMap["container"].(map[string]any); ok {
					declaresContainer = true
				}
			}
			if styleValue, exists := nodeMap["style"]; exists {
				checkStyle(styleValue, p+".style", ctx.HasAncestorContainer)
			}
			if className, exists := nodeMap["className"]; exists {
				checkClassName(className, p+".className")
			}
			childCtx := ctx
			if declaresContainer {
				childCtx.HasAncestorContainer = true
			}
			if children, exists := nodeMap["children"]; exists {
				walkNode(children, p+".children", childCtx)
			}
			rawSlotInfo := rawInfoForType(typ)
			if rawSlots, ok := nodeMap["slots"].(map[string]any); ok {
				for _, slotName := range sortedKeys(rawSlots) {
					content := rawSlots[slotName]
					slotPath := p + ".slots." + slotName
					if slotName == "default" {
						add("UI_SLOT_CONFLICT", slotPath, "Call-site slots.default is forbidden; use children.")
					}
					if rawSlotInfo != nil {
						if _, exists := rawSlotInfo.Slots[slotName]; !exists {
							add("UI_SLOT_UNDECLARED", slotPath, fmt.Sprintf("Slot '%s' is not declared by '%s'.", slotName, typ))
						}
					}
					var accept map[string]any
					if rawSlotInfo != nil {
						if declaredSlot, exists := rawSlotInfo.Slots[slotName]; exists && declaredSlot.Accept != nil {
							accept = declaredSlot.Accept
						}
					}
					if accept == nil {
						if docSlot, ok := docSlots[slotName].(map[string]any); ok {
							if docAccept, ok := docSlot["accept"].(map[string]any); ok {
								accept = docAccept
							}
						}
					}
					refs := map[string]bool{}
					collectArgsRefs(content, refs)
					for _, ref := range sortedStringSet(refs) {
						if accept != nil && hasOwn(accept, ref) {
							continue
						}
						if ctx.ForNames[ref] {
							continue
						}
						add("UI_SLOT_ARG_UNKNOWN", slotPath, fmt.Sprintf("Slot content reads undeclared args.%s.", ref))
					}
					walkNode(content, slotPath, childCtx)
				}
			}
			if rawSlotInfo != nil {
				for _, slotName := range sortedKeysOfSlotDecls(rawSlotInfo.Slots) {
					decl := rawSlotInfo.Slots[slotName]
					if !decl.Required {
						continue
					}
					supplied := false
					if slotName == "default" {
						_, supplied = nodeMap["children"]
					} else {
						if slotsMap, ok := nodeMap["slots"].(map[string]any); ok {
							supplied = hasOwn(slotsMap, slotName)
						}
					}
					fallback := false
					if docSlot, ok := docSlots[slotName].(map[string]any); ok {
						fallback = hasOwn(docSlot, "fallback")
					}
					if !supplied && !fallback {
						add("UI_SLOT_MISSING", p+".slots."+slotName, fmt.Sprintf("Required slot '%s' has no content or fallback.", slotName))
					}
				}
			}
			return
		}
		if hasOwn(nodeMap, "$slot") {
			for _, key := range sortedKeys(nodeMap) {
				if key != "$slot" && key != "args" {
					add("UI_UNKNOWN_FIELD", p+"."+key, fmt.Sprintf("Unknown $slot field '%s'.", key))
				}
			}
			slotName, _ := nodeMap["$slot"].(string)
			var slotDecl map[string]any
			if value, ok := docSlots[slotName].(map[string]any); ok {
				slotDecl = value
			}
			var accept map[string]any
			if slotDecl != nil {
				accept, _ = slotDecl["accept"].(map[string]any)
			}
			argsObject, argsOk := nodeMap["args"].(map[string]any)
			hasArgs := hasOwn(nodeMap, "args")
			if hasArgs && !argsOk {
				add("UI_SCHEMA_INVALID", p+".args", "$slot args must be an object.")
			}
			if ctx.InFor {
				accepted := accept != nil && len(accept) > 0 && argsObject != nil
				if accepted {
					for _, name := range sortedKeys(accept) {
						rule, isMap := accept[name].(map[string]any)
						if isMap && rule["required"] == true && !hasOwn(argsObject, name) {
							accepted = false
							break
						}
					}
				}
				if !accepted {
					add("UI_SLOT_REPEAT_FORBIDDEN", p+".$slot", "")
				}
			}
			if _, isString := nodeMap["$slot"].(string); isString && !hasOwn(docSlots, nodeMap["$slot"].(string)) {
				add("UI_SLOT_UNDECLARED", p+".$slot", "")
			} else if _, isString := nodeMap["$slot"].(string); isString {
				if argsOk {
					if accept == nil {
						if len(argsObject) > 0 {
							add("UI_SLOT_ARG_UNKNOWN", p+".args", fmt.Sprintf("Slot '%s' does not accept args.", slotName))
						}
					} else {
						for _, argName := range sortedKeys(argsObject) {
							argValue := argsObject[argName]
							argDecl, isMap := accept[argName].(map[string]any)
							if !isMap {
								add("UI_SLOT_ARG_UNKNOWN", p+".args."+argName, fmt.Sprintf("Unknown slot arg '%s'.", argName))
								continue
							}
							if !isValueWrapperRecord(argValue) {
								if argType, ok := argDecl["type"].(string); ok && components.ValueTypeNameSet[argType] && argType != "any" && !components.MatchesDeclaredType(argType, argValue) {
									add("UI_SLOT_ARG_TYPE", p+".args."+argName, fmt.Sprintf("Slot arg '%s' does not match its declared type.", argName))
								}
							}
							collectValueWrappers(argValue, p+".args."+argName)
						}
						for _, argName := range sortedKeys(accept) {
							argDecl, isMap := accept[argName].(map[string]any)
							if isMap && argDecl["required"] == true && !hasOwn(argDecl, "default") && !hasOwn(argsObject, argName) {
								add("UI_SLOT_ARG_MISSING", p+".args."+argName, fmt.Sprintf("Required slot arg '%s' is missing.", argName))
							}
						}
					}
				} else if accept != nil {
					for _, argName := range sortedKeys(accept) {
						argDecl, isMap := accept[argName].(map[string]any)
						if isMap && argDecl["required"] == true && !hasOwn(argDecl, "default") {
							add("UI_SLOT_ARG_MISSING", p+".args."+argName, fmt.Sprintf("Required slot arg '%s' is missing.", argName))
						}
					}
				}
			}
			return
		}
		if hasOwn(nodeMap, "$outlet") {
			for _, key := range sortedKeys(nodeMap) {
				if key != "$outlet" {
					add("UI_UNKNOWN_FIELD", p+"."+key, fmt.Sprintf("Unknown $outlet field '%s'.", key))
				}
			}
			if outlet, ok := nodeMap["$outlet"].(string); !ok || outlet == "" {
				add("UI_SCHEMA_INVALID", p+".$outlet", "$outlet must be a non-empty string.")
			}
			return
		}
		if hasOwn(nodeMap, "$if") {
			for _, key := range sortedKeys(nodeMap) {
				if key == "style" || key == "className" {
					add("UI_UNKNOWN_NODE_KIND", p+"."+key, fmt.Sprintf("Control nodes must not declare '%s'.", key))
				} else if key != "$if" && key != "then" && key != "elif" && key != "else" {
					add("UI_UNKNOWN_FIELD", p+"."+key, fmt.Sprintf("Unknown $if field '%s'.", key))
				}
			}
			checkExprTyped(nodeMap["$if"], p+".$if")
			if !hasOwn(nodeMap, "then") {
				add("UI_SCHEMA_INVALID", p+".then", "$if requires then.")
			} else {
				walkNode(nodeMap["then"], p+".then", ctx)
			}
			if branches, ok := nodeMap["elif"].([]any); ok {
				for index, branch := range branches {
					branchMap, ok := branch.(map[string]any)
					if !ok {
						continue
					}
					checkExprTyped(branchMap["when"], fmt.Sprintf("%s.elif[%d].when", p, index))
					walkNode(branchMap["then"], fmt.Sprintf("%s.elif[%d].then", p, index), ctx)
				}
			}
			if hasOwn(nodeMap, "else") {
				walkNode(nodeMap["else"], p+".else", ctx)
			}
			return
		}
		if hasOwn(nodeMap, "$for") {
			for _, key := range sortedKeys(nodeMap) {
				if key == "style" || key == "className" {
					add("UI_UNKNOWN_NODE_KIND", p+"."+key, fmt.Sprintf("Control nodes must not declare '%s'.", key))
				} else if key != "$for" && key != "children" && key != "empty" {
					add("UI_UNKNOWN_FIELD", p+"."+key, fmt.Sprintf("Unknown $for field '%s'.", key))
				}
			}
			spec, specOk := nodeMap["$for"].(map[string]any)
			if !specOk {
				spec = map[string]any{"items": nodeMap["$for"]}
			} else {
				for _, key := range sortedKeys(spec) {
					if key != "items" && key != "as" && key != "index" && key != "key" && key != "where" {
						add("UI_UNKNOWN_FIELD", p+".$for."+key, fmt.Sprintf("Unknown $for spec field '%s'.", key))
					}
				}
			}
			if !hasOwn(nodeMap, "children") {
				add("UI_SCHEMA_INVALID", p+".children", "$for requires children.")
			}
			asName := "item"
			if text, ok := spec["as"].(string); ok {
				asName = text
			}
			indexName := "index"
			if text, ok := spec["index"].(string); ok {
				indexName = text
			}
			checkExprTyped(spec["items"], p+".$for.items")
			if hasOwn(spec, "key") {
				checkExprTyped(spec["key"], p+".$for.key")
			}
			if hasOwn(spec, "where") {
				checkExprTyped(spec["where"], p+".$for.where")
			}
			shadows := func(name string) bool {
				return reservedNames[name] || reservedArgs[name] || hasOwn(docInputs, name) || aliasNames[name] || logicNames[name] || ctx.ForNames[name]
			}
			if shadows(asName) {
				add("UI_FOR_NAME_SHADOWED", p+".$for.as", "")
			}
			if shadows(indexName) {
				add("UI_FOR_NAME_SHADOWED", p+".$for.index", "")
			}
			nextForNames := map[string]bool{}
			for name := range ctx.ForNames {
				nextForNames[name] = true
			}
			nextForNames[asName] = true
			nextForNames[indexName] = true
			walkNode(nodeMap["children"], p+".children", walkContext{InFor: true, ForNames: nextForNames, HasAncestorContainer: ctx.HasAncestorContainer})
			if hasOwn(nodeMap, "empty") {
				walkNode(nodeMap["empty"], p+".empty", ctx)
			}
			return
		}
		add("UI_UNKNOWN_NODE_KIND", p, "Node is neither a component node nor a control node.")
	}

	for _, key := range sortedKeys(docSlots) {
		value, ok := docSlots[key].(map[string]any)
		if ok && hasOwn(value, "fallback") {
			walkNode(value["fallback"], "slots."+key+".fallback", walkContext{ForNames: map[string]bool{}})
		}
	}
	if state, ok := docMap["state"].(map[string]any); ok {
		var walkState func(value any, p string)
		walkState = func(value any, p string) {
			if items, ok := value.([]any); ok {
				for index, entry := range items {
					walkState(entry, fmt.Sprintf("%s[%d]", p, index))
				}
				return
			}
			record, ok := value.(map[string]any)
			if !ok {
				return
			}
			if hasOwn(record, "$expr") {
				checkExprTyped(record["$expr"], p)
				return
			}
			if hasOwn(record, "$bind") {
				add("UI_BIND_INVALID", p, "state values cannot be bound.")
				return
			}
			for _, key := range sortedKeys(record) {
				if strings.HasPrefix(key, "$") {
					add("UI_VALUE_INVALID", p, "Unknown dollar-prefixed key in state value.")
					return
				}
			}
			for _, key := range sortedKeys(record) {
				walkState(record[key], p+"."+key)
			}
		}
		for _, key := range sortedKeys(state) {
			walkState(state[key], "state."+key)
		}
	}
	for _, key := range sortedKeys(docDataSources) {
		source, ok := docDataSources[key].(map[string]any)
		if !ok {
			continue
		}
		if params, ok := source["params"].(map[string]any); ok {
			for _, param := range sortedKeys(params) {
				collectValueWrappers(params[param], "dataSources."+key+".params."+param)
			}
		}
		checkExprTyped(source["when"], "dataSources."+key+".when")
		effectListPaths(source["onSuccess"], "dataSources."+key+".onSuccess")
		effectListPaths(source["onError"], "dataSources."+key+".onError")
	}
	var collectIDs func(value any)
	collectIDs = func(value any) {
		if items, ok := value.([]any); ok {
			for _, item := range items {
				collectIDs(item)
			}
			return
		}
		record, ok := value.(map[string]any)
		if !ok {
			return
		}
		if typ, ok := record["type"].(string); ok {
			if id, ok := record["id"].(string); ok {
				if _, exists := nodeIDMap[id]; !exists {
					nodeIDMap[id] = idTarget{Type: typ, Path: "pre"}
				}
			}
		}
		for _, key := range sortedKeys(record) {
			collectIDs(record[key])
		}
	}
	collectIDs(docMap["root"])
	walkNode(docMap["root"], "root", walkContext{ForNames: map[string]bool{}})

	return findings
}

func sortedKeysOfPropDecls(record map[string]propDeclInfo) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func sortedKeysOfSlotDecls(record map[string]slotDeclInfo) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func sortedStringSet(set map[string]bool) []string {
	keys := make([]string, 0, len(set))
	for key := range set {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}
