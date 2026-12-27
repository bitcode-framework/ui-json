package components

import (
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/bitcode-framework/ui-json/go/expressions"
)

// ProfileIds mirrors PROFILE_IDS in src/components/manifest.ts.
var ProfileIds = []string{"web", "web-ssr", "flutter", "react-native", "email", "print"}

// ProfileIdSet mirrors PROFILE_ID_SET.
var ProfileIdSet = stringSet(ProfileIds)

// ValueTypeNames mirrors VALUE_TYPE_NAMES.
var ValueTypeNames = []string{"any", "string", "number", "boolean", "null", "object", "array"}

// ValueTypeNameSet mirrors VALUE_TYPE_NAME_SET.
var ValueTypeNameSet = stringSet(ValueTypeNames)

func stringSet(items []string) map[string]bool {
	out := make(map[string]bool, len(items))
	for _, item := range items {
		out[item] = true
	}
	return out
}

// PropDeclaration mirrors PropDeclaration.
type PropDeclaration struct {
	Type        string
	Required    *bool
	Bindable    *bool
	Default     any
	HasDefault  bool
	Description *string
}

// SlotArgDeclaration mirrors SlotArgDeclaration.
type SlotArgDeclaration struct {
	Type        string
	Required    *bool
	Default     any
	HasDefault  bool
	Description *string
}

// SlotDeclaration mirrors SlotDeclaration.
type SlotDeclaration struct {
	Required    *bool
	Description *string
	Accept      map[string]SlotArgDeclaration
}

// ForwardDeclaration mirrors ForwardDeclaration.
type ForwardDeclaration struct {
	Target  string
	Command string
}

// CommandDeclaration mirrors CommandDeclaration.
type CommandDeclaration struct {
	Params    map[string]any
	HasParams bool
	Result    any
	HasResult bool
	Forward   *ForwardDeclaration
}

// EventDeclaration mirrors EventDeclaration.
type EventDeclaration struct {
	Payload map[string]any
}

// DataSourceDescriptor mirrors DataSourceDescriptor.
type DataSourceDescriptor struct {
	Source      string
	Kind        string
	Required    *bool
	Description *string
}

// I18nMarker mirrors I18nMarker.
type I18nMarker struct {
	Namespace *string
	Keys      []string
}

// A11yDeclaration mirrors A11yDeclaration.
type A11yDeclaration struct {
	LabelKey          *string
	DescriptionKey    *string
	LabelParams       map[string]any
	DescriptionParams map[string]any
	Role              *string
	HeadingLevel      *float64
}

// NormalizedManifest mirrors NormalizedManifest in src/components/manifest.ts.
type NormalizedManifest struct {
	Type           string
	Version        string
	Tier           string
	Profiles       []string
	Source         *string
	Props          map[string]PropDeclaration
	Events         map[string]EventDeclaration
	Commands       map[string]CommandDeclaration
	Slots          map[string]SlotDeclaration
	A11y           *A11yDeclaration
	Implementation map[string]string
	I18n           *I18nMarker
	DataSources    map[string]DataSourceDescriptor
	Dependencies   map[string]string
	Deprecated     any // bool or map[string]any
	Inherits       []string
	Raw            map[string]any
}

// IsDeprecated mirrors isManifestDeprecated.
func (m *NormalizedManifest) IsDeprecated() bool {
	if m == nil {
		return false
	}
	if b, ok := m.Deprecated.(bool); ok {
		return b
	}
	_, ok := m.Deprecated.(map[string]any)
	return ok
}

var (
	componentTypeRe = regexp.MustCompile(`^[a-z][a-z0-9-]*(?:/[a-z][a-z0-9-]*)+$`)
	propNameRe      = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*$`)
	triggerNameRe   = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_.-]*$`)
	slotNameRe      = regexp.MustCompile(`^[a-z][a-zA-Z0-9_-]*$`)
	commandNameRe   = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*$`)
	nodeIdRe        = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_-]*$`)
	dsKeyRe         = regexp.MustCompile(`^[a-z][a-zA-Z0-9]*$`)
	slotArgNameRe   = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*$`)
	i18nKeyRe       = regexp.MustCompile(`^[a-z][a-zA-Z0-9_]*(?:\.[a-z][a-zA-Z0-9_]*)+$`)
	i18nNamespaceRe = regexp.MustCompile(`^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$`)
)

var reservedSlotArgNames = stringSet([]string{
	"event", "value", "result", "route", "values", "meta", "data", "services",
	"permissions", "args", "math", "string", "array", "date", "format",
	"validate", "types", "object", "i18n", "__proto__", "prototype", "constructor",
})

var compositeFields = stringSet([]string{
	"type", "version", "tier", "source", "profiles", "events", "commands",
	"dependencies", "i18n", "dataSources", "deprecated", "description", "inherits",
})

var nativeFields = stringSet([]string{
	"type", "version", "tier", "profiles", "props", "events", "commands", "slots",
	"a11y", "implementation", "dependencies", "i18n", "dataSources", "deprecated",
	"description", "inherits",
})

// DiagnosticsCollector mirrors the DiagnosticsCollector in components/manifest.ts.
type DiagnosticsCollector struct {
	Items []expressions.Diagnostic
	seen  map[string]bool
}

// Add records a diagnostic deduplicated by code+path.
func (c *DiagnosticsCollector) Add(code, path, message string) {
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

func (c *DiagnosticsCollector) Has() bool { return len(c.Items) > 0 }

// IsValidComponentType mirrors isValidComponentType.
func IsValidComponentType(value any) bool {
	text, ok := value.(string)
	return ok && componentTypeRe.MatchString(text)
}

func validatePayloadType(value any, path string, out *DiagnosticsCollector) {
	if text, ok := value.(string); ok {
		if !ValueTypeNameSet[text] {
			out.Add("UI_MANIFEST_INVALID", path, "")
		}
		return
	}
	if record, ok := value.(map[string]any); ok {
		if len(record) == 0 {
			out.Add("UI_MANIFEST_INVALID", path, "")
			return
		}
		for _, key := range sortedKeys(record) {
			validatePayloadType(record[key], path+"."+key, out)
		}
		return
	}
	out.Add("UI_MANIFEST_INVALID", path, "")
}

func validateJsonValue(value any) bool {
	return expressions.IsJSONValue(value)
}

// MatchesDeclaredType mirrors matchesDeclaredType in src/components/manifest.ts.
func MatchesDeclaredType(typ string, value any) bool {
	switch typ {
	case "any":
		return true
	case "null":
		return value == nil
	case "string":
		_, ok := value.(string)
		return ok
	case "number":
		switch v := value.(type) {
		case float64:
			return !math.IsNaN(v) && !math.IsInf(v, 0)
		case int:
			return true
		case int64:
			return true
		}
		return false
	case "boolean":
		_, ok := value.(bool)
		return ok
	case "object":
		_, ok := value.(map[string]any)
		return ok
	case "array":
		_, ok := value.([]any)
		return ok
	default:
		return false
	}
}

func validateProfiles(value any, path string, out *DiagnosticsCollector) {
	items, ok := value.([]any)
	if !ok || len(items) == 0 {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	seen := map[string]bool{}
	for index, item := range items {
		text, ok := item.(string)
		itemPath := path + "[" + strconv.Itoa(index) + "]"
		if !ok || !ProfileIdSet[text] {
			out.Add("UI_MANIFEST_INVALID", itemPath, "")
			continue
		}
		if seen[text] {
			out.Add("UI_MANIFEST_INVALID", itemPath, "")
			continue
		}
		seen[text] = true
	}
}

func validateSlotAccept(value any, path string, out *DiagnosticsCollector) {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	if len(record) == 0 || len(record) > 16 {
		out.Add("UI_MANIFEST_INVALID", path, "")
	}
	for _, key := range sortedKeys(record) {
		argPath := path + "." + key
		if !slotArgNameRe.MatchString(key) || reservedSlotArgNames[key] {
			out.Add("UI_MANIFEST_INVALID", argPath, "")
			continue
		}
		decl, ok := record[key].(map[string]any)
		if !ok {
			out.Add("UI_MANIFEST_INVALID", argPath, "")
			continue
		}
		for _, field := range sortedKeys(decl) {
			if field != "type" && field != "required" && field != "default" && field != "description" {
				out.Add("UI_MANIFEST_INVALID", argPath+"."+field, "")
			}
		}
		typ, typOk := decl["type"].(string)
		if !typOk || !ValueTypeNameSet[typ] {
			out.Add("UI_MANIFEST_INVALID", argPath+".type", "")
		}
		if v, ok := decl["required"]; ok {
			if _, isBool := v.(bool); !isBool {
				out.Add("UI_MANIFEST_INVALID", argPath+".required", "")
			}
		}
		if v, ok := decl["description"]; ok {
			if _, isStr := v.(string); !isStr {
				out.Add("UI_MANIFEST_INVALID", argPath+".description", "")
			}
		}
		if v, ok := decl["default"]; ok {
			if !validateJsonValue(v) {
				out.Add("UI_MANIFEST_INVALID", argPath+".default", "")
			} else if typOk && ValueTypeNameSet[typ] && !MatchesDeclaredType(typ, v) {
				out.Add("UI_MANIFEST_INVALID", argPath+".default", "")
			}
		}
	}
}

func validateSlotDeclarations(value any, path string, out *DiagnosticsCollector) {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	if len(record) == 0 {
		out.Add("UI_MANIFEST_INVALID", path, "")
	}
	for _, name := range sortedKeys(record) {
		slotPath := path + "." + name
		if !slotNameRe.MatchString(name) {
			out.Add("UI_MANIFEST_INVALID", slotPath, "")
		}
		decl, ok := record[name].(map[string]any)
		if !ok {
			out.Add("UI_MANIFEST_INVALID", slotPath, "")
			continue
		}
		for _, field := range sortedKeys(decl) {
			if field != "required" && field != "description" && field != "accept" {
				out.Add("UI_MANIFEST_INVALID", slotPath+"."+field, "")
			}
		}
		if v, ok := decl["required"]; ok {
			if _, isBool := v.(bool); !isBool {
				out.Add("UI_MANIFEST_INVALID", slotPath+".required", "")
			}
		}
		if v, ok := decl["description"]; ok {
			if _, isStr := v.(string); !isStr {
				out.Add("UI_MANIFEST_INVALID", slotPath+".description", "")
			}
		}
		if v, ok := decl["accept"]; ok {
			validateSlotAccept(v, slotPath+".accept", out)
		}
	}
}

func validateParamsMap(value any, path string, out *DiagnosticsCollector) {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	if len(record) == 0 {
		out.Add("UI_MANIFEST_INVALID", path, "")
	}
	for _, key := range sortedKeys(record) {
		if !propNameRe.MatchString(key) {
			out.Add("UI_MANIFEST_INVALID", path+"."+key, "")
		} else {
			validatePayloadType(record[key], path+"."+key, out)
		}
	}
}

func validateCommands(value any, path, tier string, out *DiagnosticsCollector) {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	if len(record) == 0 {
		out.Add("UI_MANIFEST_INVALID", path, "")
	}
	for _, name := range sortedKeys(record) {
		cmdPath := path + "." + name
		if !commandNameRe.MatchString(name) {
			out.Add("UI_MANIFEST_INVALID", cmdPath, "")
		}
		decl, ok := record[name].(map[string]any)
		if !ok {
			out.Add("UI_MANIFEST_INVALID", cmdPath, "")
			continue
		}
		allowed := map[string]bool{"params": true, "result": true}
		if tier == "composite" {
			allowed["forward"] = true
		}
		for _, field := range sortedKeys(decl) {
			if !allowed[field] {
				out.Add("UI_MANIFEST_INVALID", cmdPath+"."+field, "")
			}
		}
		if v, ok := decl["params"]; ok {
			validateParamsMap(v, cmdPath+".params", out)
		}
		if v, ok := decl["result"]; ok {
			validatePayloadType(v, cmdPath+".result", out)
		}
		if tier == "composite" {
			forward, hasForward := decl["forward"]
			if !hasForward {
				out.Add("UI_MANIFEST_INVALID", cmdPath+".forward", "")
			} else if forwardRecord, ok := forward.(map[string]any); !ok {
				out.Add("UI_MANIFEST_INVALID", cmdPath+".forward", "")
			} else {
				for _, field := range sortedKeys(forwardRecord) {
					if field != "target" && field != "command" {
						out.Add("UI_MANIFEST_INVALID", cmdPath+".forward."+field, "")
					}
				}
				target, targetOk := forwardRecord["target"].(string)
				if !targetOk || !nodeIdRe.MatchString(target) {
					out.Add("UI_MANIFEST_INVALID", cmdPath+".forward.target", "")
				}
				command, commandOk := forwardRecord["command"].(string)
				if !commandOk || !commandNameRe.MatchString(command) {
					out.Add("UI_MANIFEST_INVALID", cmdPath+".forward.command", "")
				}
			}
		} else if _, hasForward := decl["forward"]; hasForward {
			out.Add("UI_MANIFEST_INVALID", cmdPath+".forward", "")
		}
	}
}

func validateEvents(value any, path string, out *DiagnosticsCollector) {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	if len(record) == 0 {
		out.Add("UI_MANIFEST_INVALID", path, "")
	}
	for _, name := range sortedKeys(record) {
		eventPath := path + "." + name
		if !triggerNameRe.MatchString(name) {
			out.Add("UI_MANIFEST_INVALID", eventPath, "")
		}
		decl, ok := record[name].(map[string]any)
		if !ok {
			out.Add("UI_MANIFEST_INVALID", eventPath, "")
			continue
		}
		for _, field := range sortedKeys(decl) {
			if field != "payload" {
				out.Add("UI_MANIFEST_INVALID", eventPath+"."+field, "")
			}
		}
		if payload, ok := decl["payload"]; ok {
			payloadRecord, payloadOk := payload.(map[string]any)
			if !payloadOk {
				out.Add("UI_MANIFEST_INVALID", eventPath+".payload", "")
			} else {
				for _, field := range sortedKeys(payloadRecord) {
					validatePayloadType(payloadRecord[field], eventPath+".payload."+field, out)
				}
			}
		}
	}
}

func validateI18n(value any, path string, out *DiagnosticsCollector) {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	for _, field := range sortedKeys(record) {
		if field != "namespace" && field != "keys" {
			out.Add("UI_MANIFEST_INVALID", path+"."+field, "")
		}
	}
	namespaceValue, hasNamespace := record["namespace"]
	keysValue, hasKeys := record["keys"]
	if !hasNamespace && !hasKeys {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	namespace := ""
	hasValidNamespace := false
	if hasNamespace {
		ns, nsOk := namespaceValue.(string)
		if !nsOk || !i18nNamespaceRe.MatchString(ns) {
			out.Add("UI_MANIFEST_INVALID", path+".namespace", "")
		} else {
			namespace = ns
			hasValidNamespace = true
		}
	}
	if hasKeys {
		keys, keysOk := keysValue.([]any)
		if !keysOk || len(keys) == 0 || len(keys) > 256 {
			out.Add("UI_MANIFEST_INVALID", path+".keys", "")
			return
		}
		seen := map[string]bool{}
		for index, keyValue := range keys {
			keyPath := path + ".keys[" + strconv.Itoa(index) + "]"
			key, ok := keyValue.(string)
			if !ok || !i18nKeyRe.MatchString(key) {
				out.Add("UI_MANIFEST_INVALID", keyPath, "")
				continue
			}
			if seen[key] {
				out.Add("UI_MANIFEST_INVALID", keyPath, "")
				continue
			}
			seen[key] = true
			if hasValidNamespace {
				prefix := namespace + "."
				if !strings.HasPrefix(key, prefix) || len(key) <= len(prefix) {
					out.Add("UI_MANIFEST_INVALID", keyPath, "")
				}
			}
		}
	}
}

func validateDataSources(value any, path string, out *DiagnosticsCollector) {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	if len(record) == 0 {
		out.Add("UI_MANIFEST_INVALID", path, "")
	}
	for _, key := range sortedKeys(record) {
		dsPath := path + "." + key
		if !dsKeyRe.MatchString(key) {
			out.Add("UI_MANIFEST_INVALID", dsPath, "")
		}
		decl, ok := record[key].(map[string]any)
		if !ok {
			out.Add("UI_MANIFEST_INVALID", dsPath, "")
			continue
		}
		for _, field := range sortedKeys(decl) {
			if field != "source" && field != "kind" && field != "required" && field != "description" {
				out.Add("UI_MANIFEST_INVALID", dsPath+"."+field, "")
			}
		}
		source, sourceOk := decl["source"].(string)
		if !sourceOk || len(source) == 0 {
			out.Add("UI_MANIFEST_INVALID", dsPath+".source", "")
		}
		kind, _ := decl["kind"].(string)
		if kind != "list" && kind != "record" && kind != "value" {
			out.Add("UI_MANIFEST_INVALID", dsPath+".kind", "")
		}
		if v, ok := decl["required"]; ok {
			if _, isBool := v.(bool); !isBool {
				out.Add("UI_MANIFEST_INVALID", dsPath+".required", "")
			}
		}
		if v, ok := decl["description"]; ok {
			if _, isStr := v.(string); !isStr {
				out.Add("UI_MANIFEST_INVALID", dsPath+".description", "")
			}
		}
	}
}

func validateDependencies(value any, path string, out *DiagnosticsCollector) {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	for _, typ := range sortedKeys(record) {
		depPath := path + "." + typ
		if !IsValidComponentType(typ) {
			out.Add("UI_MANIFEST_INVALID", depPath, "")
			continue
		}
		if ParseRange(record[typ]) == nil {
			out.Add("UI_MANIFEST_INVALID", depPath, "")
		}
	}
}

func validateDeprecated(value any, path string, out *DiagnosticsCollector) {
	if _, ok := value.(bool); ok {
		return
	}
	record, ok := value.(map[string]any)
	if !ok || len(record) == 0 {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	for _, field := range sortedKeys(record) {
		fieldPath := path + "." + field
		fieldValue := record[field]
		if field == "messageKey" || field == "message" || field == "replacement" {
			text, ok := fieldValue.(string)
			if !ok || len(text) == 0 {
				out.Add("UI_MANIFEST_INVALID", fieldPath, "")
			}
		} else if field == "since" {
			if ParseVersion(fieldValue) == nil {
				out.Add("UI_MANIFEST_INVALID", fieldPath, "")
			}
		} else {
			out.Add("UI_MANIFEST_INVALID", fieldPath, "")
		}
	}
}

func validateA11y(value any, path string, out *DiagnosticsCollector) {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	for _, field := range sortedKeys(record) {
		fieldPath := path + "." + field
		fieldValue := record[field]
		switch field {
		case "labelKey", "descriptionKey", "role":
			text, ok := fieldValue.(string)
			if !ok || len(text) == 0 {
				out.Add("UI_MANIFEST_INVALID", fieldPath, "")
			}
		case "labelParams", "descriptionParams":
			if _, ok := fieldValue.(map[string]any); !ok {
				out.Add("UI_MANIFEST_INVALID", fieldPath, "")
			}
		case "headingLevel":
			level, ok := numberValue(fieldValue)
			if !ok || level != math.Trunc(level) || level < 1 || level > 6 {
				out.Add("UI_MANIFEST_INVALID", fieldPath, "")
			}
		default:
			out.Add("UI_MANIFEST_INVALID", fieldPath, "")
		}
	}
}

func numberValue(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		return v, true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	}
	return 0, false
}

func validateProps(value any, path string, out *DiagnosticsCollector) {
	record, ok := value.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", path, "")
		return
	}
	if len(record) == 0 {
		out.Add("UI_MANIFEST_INVALID", path, "")
	}
	for _, name := range sortedKeys(record) {
		propPath := path + "." + name
		if !propNameRe.MatchString(name) {
			out.Add("UI_MANIFEST_INVALID", propPath, "")
		}
		decl, ok := record[name].(map[string]any)
		if !ok {
			out.Add("UI_MANIFEST_INVALID", propPath, "")
			continue
		}
		for _, field := range sortedKeys(decl) {
			if field != "type" && field != "required" && field != "bindable" && field != "default" && field != "description" {
				out.Add("UI_MANIFEST_INVALID", propPath+"."+field, "")
			}
		}
		typ, typOk := decl["type"].(string)
		if !typOk || !ValueTypeNameSet[typ] {
			out.Add("UI_MANIFEST_INVALID", propPath+".type", "")
		}
		if v, ok := decl["required"]; ok {
			if _, isBool := v.(bool); !isBool {
				out.Add("UI_MANIFEST_INVALID", propPath+".required", "")
			}
		}
		if v, ok := decl["bindable"]; ok {
			if _, isBool := v.(bool); !isBool {
				out.Add("UI_MANIFEST_INVALID", propPath+".bindable", "")
			}
		}
		if v, ok := decl["description"]; ok {
			if _, isStr := v.(string); !isStr {
				out.Add("UI_MANIFEST_INVALID", propPath+".description", "")
			}
		}
		if v, ok := decl["default"]; ok && !validateJsonValue(v) {
			out.Add("UI_MANIFEST_INVALID", propPath+".default", "")
		}
	}
}

// ValidateManifestOptions mirrors ValidateManifestOptions.
type ValidateManifestOptions struct {
	Document    any
	HasDocument bool
	Builtin     bool
}

// ValidateManifest mirrors validateManifest in src/components/manifest.ts.
func ValidateManifest(manifest any, options *ValidateManifestOptions) []expressions.Diagnostic {
	out := &DiagnosticsCollector{Items: []expressions.Diagnostic{}}
	record, ok := manifest.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", "manifest", "")
		return out.Items
	}
	if !IsValidComponentType(record["type"]) {
		out.Add("UI_MANIFEST_INVALID", "type", "")
	}
	if ParseVersion(record["version"]) == nil {
		out.Add("UI_MANIFEST_INVALID", "version", "")
	}
	tier, _ := record["tier"].(string)
	if tier != "composite" && tier != "native" {
		out.Add("UI_MANIFEST_INVALID", "tier", "")
		return out.Items
	}
	validateProfiles(record["profiles"], "profiles", out)
	if v, ok := record["description"]; ok {
		if _, isStr := v.(string); !isStr {
			out.Add("UI_MANIFEST_INVALID", "description", "")
		}
	}
	allowed := nativeFields
	if tier == "composite" {
		allowed = compositeFields
	}
	for _, field := range sortedKeys(record) {
		if !allowed[field] {
			out.Add("UI_MANIFEST_INVALID", field, "")
		}
	}
	if tier == "composite" {
		source, sourceOk := record["source"].(string)
		if !sourceOk || len(source) == 0 {
			out.Add("UI_MANIFEST_INVALID", "source", "")
		} else {
			if !strings.HasSuffix(source, ".json") || strings.HasPrefix(source, "/") || hasDrivePrefix(source) ||
				slicesContain(strings.Split(source, "/"), "..") || slicesContain(strings.Split(source, "\\"), "..") {
				out.Add("UI_MANIFEST_INVALID", "source", "")
			}
		}
		if _, ok := record["a11y"]; ok {
			out.Add("UI_MANIFEST_INVALID", "a11y", "")
		}
		if _, ok := record["props"]; ok {
			out.Add("UI_MANIFEST_INVALID", "props", "")
		}
		if _, ok := record["slots"]; ok {
			out.Add("UI_MANIFEST_INVALID", "slots", "")
		}
		if _, ok := record["implementation"]; ok {
			out.Add("UI_MANIFEST_INVALID", "implementation", "")
		}
	} else {
		if _, ok := record["source"]; ok {
			out.Add("UI_MANIFEST_INVALID", "source", "")
		}
		if props, ok := record["props"]; !ok {
			out.Add("UI_MANIFEST_INVALID", "props", "")
		} else {
			validateProps(props, "props", out)
		}
		if slots, ok := record["slots"]; ok {
			validateSlotDeclarations(slots, "slots", out)
		}
		if a11y, ok := record["a11y"]; ok {
			validateA11y(a11y, "a11y", out)
		}
		implRecord, implOk := record["implementation"].(map[string]any)
		if !implOk || len(implRecord) == 0 {
			out.Add("UI_MANIFEST_INVALID", "implementation", "")
		} else {
			profileSet := map[string]bool{}
			if profiles, ok := record["profiles"].([]any); ok {
				for _, item := range profiles {
					if text, ok := item.(string); ok {
						profileSet[text] = true
					}
				}
			}
			implSet := map[string]bool{}
			for _, profile := range sortedKeys(implRecord) {
				adapterPath := "implementation." + profile
				adapter := implRecord[profile]
				if !ProfileIdSet[profile] {
					out.Add("UI_MANIFEST_INVALID", adapterPath, "")
					continue
				}
				if !profileSet[profile] {
					out.Add("UI_MANIFEST_INVALID", adapterPath, "")
				}
				text, ok := adapter.(string)
				if !ok || len(text) == 0 {
					out.Add("UI_MANIFEST_INVALID", adapterPath, "")
				}
				implSet[profile] = true
			}
			for _, profile := range sortedKeysOfBoolMap(profileSet) {
				if !implSet[profile] {
					out.Add("UI_MANIFEST_INVALID", "implementation."+profile, "")
				}
			}
		}
	}
	if events, ok := record["events"]; ok {
		validateEvents(events, "events", out)
	}
	if commands, ok := record["commands"]; ok {
		validateCommands(commands, "commands", tier, out)
	}
	if i18n, ok := record["i18n"]; ok {
		validateI18n(i18n, "i18n", out)
	}
	if dataSources, ok := record["dataSources"]; ok {
		validateDataSources(dataSources, "dataSources", out)
	}
	if dependencies, ok := record["dependencies"]; ok {
		validateDependencies(dependencies, "dependencies", out)
	}
	if deprecated, ok := record["deprecated"]; ok {
		validateDeprecated(deprecated, "deprecated", out)
	}
	if inherits, ok := record["inherits"]; ok {
		items, isArr := inherits.([]any)
		valid := isArr
		if valid {
			seen := map[string]bool{}
			for _, item := range items {
				text, ok := item.(string)
				if !ok || !propNameRe.MatchString(text) || seen[text] {
					valid = false
					break
				}
				seen[text] = true
			}
		}
		if !valid {
			out.Add("UI_MANIFEST_INVALID", "inherits", "")
		}
	}
	if options != nil && options.HasDocument && tier == "composite" && !hasNonManifestInvalid(out.Items) {
		validateCompositeDocumentContract(NormalizeManifest(manifest), options.Document, out, "", nil)
	}
	return out.Items
}

func hasNonManifestInvalid(items []expressions.Diagnostic) bool {
	for _, d := range items {
		if d.Code != "UI_MANIFEST_INVALID" {
			return true
		}
	}
	return false
}

func hasDrivePrefix(source string) bool {
	if len(source) < 2 {
		return false
	}
	c := source[0]
	return ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')) && source[1] == ':'
}

func slicesContain(items []string, target string) bool {
	for _, item := range items {
		if item == target {
			return true
		}
	}
	return false
}

// NormalizeManifest mirrors normalizeManifest in src/components/manifest.ts.
func NormalizeManifest(manifest any) *NormalizedManifest {
	raw, ok := manifest.(map[string]any)
	if !ok {
		raw = map[string]any{}
	}
	typ, _ := raw["type"].(string)
	version, versionOk := raw["version"].(string)
	if !versionOk {
		version = "0.0.0"
	}
	tier := "composite"
	if raw["tier"] == "native" {
		tier = "native"
	}
	profiles := []string{}
	if items, ok := raw["profiles"].([]any); ok {
		for _, item := range items {
			if text, ok := item.(string); ok && ProfileIdSet[text] {
				profiles = append(profiles, text)
			}
		}
	}
	props := map[string]PropDeclaration{}
	if propsRaw, ok := raw["props"].(map[string]any); ok {
		for _, name := range sortedKeys(propsRaw) {
			decl, ok := propsRaw[name].(map[string]any)
			if !ok {
				continue
			}
			declType, typeOk := decl["type"].(string)
			if !typeOk || !ValueTypeNameSet[declType] {
				continue
			}
			out := PropDeclaration{Type: declType}
			if b, ok := decl["required"].(bool); ok {
				out.Required = boolPtr(b)
			}
			if b, ok := decl["bindable"].(bool); ok {
				out.Bindable = boolPtr(b)
			}
			if v, ok := decl["default"]; ok {
				out.Default = v
				out.HasDefault = true
			}
			if text, ok := decl["description"].(string); ok {
				out.Description = stringPtr(text)
			}
			props[name] = out
		}
	}
	events := map[string]EventDeclaration{}
	if eventsRaw, ok := raw["events"].(map[string]any); ok {
		for _, name := range sortedKeys(eventsRaw) {
			decl, ok := eventsRaw[name].(map[string]any)
			if ok {
				out := EventDeclaration{}
				if payload, ok := decl["payload"].(map[string]any); ok {
					out.Payload = payload
				}
				events[name] = out
			} else {
				events[name] = EventDeclaration{}
			}
		}
	}
	commands := map[string]CommandDeclaration{}
	if commandsRaw, ok := raw["commands"].(map[string]any); ok {
		for _, name := range sortedKeys(commandsRaw) {
			decl, ok := commandsRaw[name].(map[string]any)
			if !ok {
				continue
			}
			out := CommandDeclaration{}
			if params, ok := decl["params"].(map[string]any); ok {
				out.Params = params
				out.HasParams = true
			}
			if result, ok := decl["result"]; ok {
				out.Result = result
				out.HasResult = true
			}
			if forward, ok := decl["forward"].(map[string]any); ok {
				target, targetOk := forward["target"].(string)
				command, commandOk := forward["command"].(string)
				if targetOk && commandOk {
					out.Forward = &ForwardDeclaration{Target: target, Command: command}
				}
			}
			commands[name] = out
		}
	}
	slots := map[string]SlotDeclaration{}
	if slotsRaw, ok := raw["slots"].(map[string]any); ok {
		for _, name := range sortedKeys(slotsRaw) {
			decl, ok := slotsRaw[name].(map[string]any)
			if !ok {
				continue
			}
			out := SlotDeclaration{}
			if b, ok := decl["required"].(bool); ok {
				out.Required = boolPtr(b)
			}
			if text, ok := decl["description"].(string); ok {
				out.Description = stringPtr(text)
			}
			if acceptRaw, ok := decl["accept"].(map[string]any); ok {
				accept := map[string]SlotArgDeclaration{}
				for _, argName := range sortedKeys(acceptRaw) {
					argDecl, ok := acceptRaw[argName].(map[string]any)
					if !ok {
						continue
					}
					argType, ok := argDecl["type"].(string)
					if !ok || !ValueTypeNameSet[argType] {
						continue
					}
					argOut := SlotArgDeclaration{Type: argType}
					if b, ok := argDecl["required"].(bool); ok {
						argOut.Required = boolPtr(b)
					}
					if v, ok := argDecl["default"]; ok {
						argOut.Default = v
						argOut.HasDefault = true
					}
					if text, ok := argDecl["description"].(string); ok {
						argOut.Description = stringPtr(text)
					}
					accept[argName] = argOut
				}
				out.Accept = accept
			}
			slots[name] = out
		}
	}
	dataSources := map[string]DataSourceDescriptor{}
	if dsRaw, ok := raw["dataSources"].(map[string]any); ok {
		for _, key := range sortedKeys(dsRaw) {
			decl, ok := dsRaw[key].(map[string]any)
			if !ok {
				continue
			}
			source, sourceOk := decl["source"].(string)
			kind, _ := decl["kind"].(string)
			if !sourceOk || (kind != "list" && kind != "record" && kind != "value") {
				continue
			}
			out := DataSourceDescriptor{Source: source, Kind: kind}
			if b, ok := decl["required"].(bool); ok {
				out.Required = boolPtr(b)
			}
			if text, ok := decl["description"].(string); ok {
				out.Description = stringPtr(text)
			}
			dataSources[key] = out
		}
	}
	dependencies := map[string]string{}
	if depsRaw, ok := raw["dependencies"].(map[string]any); ok {
		for _, typeName := range sortedKeys(depsRaw) {
			if rng, ok := depsRaw[typeName].(string); ok {
				dependencies[typeName] = rng
			}
		}
	}
	inherits := []string{}
	if items, ok := raw["inherits"].([]any); ok {
		for _, item := range items {
			if text, ok := item.(string); ok {
				inherits = append(inherits, text)
			}
		}
	}
	deprecated := any(false)
	if b, ok := raw["deprecated"].(bool); ok {
		deprecated = b
	} else if m, ok := raw["deprecated"].(map[string]any); ok {
		deprecated = m
	}
	normalized := &NormalizedManifest{
		Type:         typ,
		Version:      version,
		Tier:         tier,
		Profiles:     profiles,
		Props:        props,
		Events:       events,
		Commands:     commands,
		Slots:        slots,
		Dependencies: dependencies,
		Deprecated:   deprecated,
		Inherits:     inherits,
		Raw:          raw,
	}
	if source, ok := raw["source"].(string); ok {
		normalized.Source = stringPtr(source)
	}
	if a11yRaw, ok := raw["a11y"].(map[string]any); ok {
		a11y := &A11yDeclaration{}
		if text, ok := a11yRaw["labelKey"].(string); ok {
			a11y.LabelKey = stringPtr(text)
		}
		if text, ok := a11yRaw["descriptionKey"].(string); ok {
			a11y.DescriptionKey = stringPtr(text)
		}
		if params, ok := a11yRaw["labelParams"].(map[string]any); ok {
			a11y.LabelParams = params
		}
		if params, ok := a11yRaw["descriptionParams"].(map[string]any); ok {
			a11y.DescriptionParams = params
		}
		if text, ok := a11yRaw["role"].(string); ok {
			a11y.Role = stringPtr(text)
		}
		if level, ok := numberValue(a11yRaw["headingLevel"]); ok {
			a11y.HeadingLevel = &level
		}
		normalized.A11y = a11y
	}
	if implRaw, ok := raw["implementation"].(map[string]any); ok {
		implementation := map[string]string{}
		for _, profile := range sortedKeys(implRaw) {
			if adapter, ok := implRaw[profile].(string); ok {
				implementation[profile] = adapter
			}
		}
		normalized.Implementation = implementation
	}
	if i18nRaw, ok := raw["i18n"].(map[string]any); ok {
		marker := &I18nMarker{}
		if namespace, ok := i18nRaw["namespace"].(string); ok {
			marker.Namespace = stringPtr(namespace)
		}
		if keysRaw, ok := i18nRaw["keys"].([]any); ok {
			keys := []string{}
			for _, item := range keysRaw {
				if text, ok := item.(string); ok {
					keys = append(keys, text)
				}
			}
			marker.Keys = keys
		}
		normalized.I18n = marker
	}
	if len(dataSources) > 0 {
		normalized.DataSources = dataSources
	}
	return normalized
}

func boolPtr(v bool) *bool       { return &v }
func stringPtr(v string) *string { return &v }

func collectNodeIds(node any, out map[string]bool) {
	switch v := node.(type) {
	case []any:
		for _, child := range v {
			collectNodeIds(child, out)
		}
	case map[string]any:
		if _, ok := v["type"].(string); ok {
			if id, ok := v["id"].(string); ok {
				out[id] = true
			}
		}
		for _, key := range []string{"children", "slots", "then", "else", "empty"} {
			if child, ok := v[key]; ok && child != nil {
				collectNodeIds(child, out)
			}
		}
		if branches, ok := v["elif"].([]any); ok {
			for _, branch := range branches {
				if branchRecord, ok := branch.(map[string]any); ok {
					collectNodeIds(branchRecord["then"], out)
				}
			}
		}
	}
}

func collectChildTypes(node any, out map[string]string) {
	switch v := node.(type) {
	case []any:
		for _, child := range v {
			collectChildTypes(child, out)
		}
	case map[string]any:
		typ, typOk := v["type"].(string)
		id, idOk := v["id"].(string)
		if typOk && idOk {
			out[id] = typ
		}
		for _, key := range []string{"children", "slots", "then", "else", "empty"} {
			if child, ok := v[key]; ok && child != nil {
				collectChildTypes(child, out)
			}
		}
		if branches, ok := v["elif"].([]any); ok {
			for _, branch := range branches {
				if branchRecord, ok := branch.(map[string]any); ok {
					collectChildTypes(branchRecord["then"], out)
				}
			}
		}
	}
}

// CompositeContractOptions mirrors CompositeContractOptions.
type CompositeContractOptions struct {
	Manifests map[string]any
}

// CheckCompositeContract mirrors checkCompositeContract.
func CheckCompositeContract(manifest *NormalizedManifest, doc any, options *CompositeContractOptions) []expressions.Diagnostic {
	out := &DiagnosticsCollector{Items: []expressions.Diagnostic{}}
	var manifests map[string]any
	if options != nil {
		manifests = options.Manifests
	}
	validateCompositeDocumentContract(manifest, doc, out, "", manifests)
	return out.Items
}

func validateCompositeDocumentContract(
	manifest *NormalizedManifest,
	doc any,
	out *DiagnosticsCollector,
	prefix string,
	manifests map[string]any,
) {
	docRecord, ok := doc.(map[string]any)
	if !ok {
		out.Add("UI_MANIFEST_INVALID", prefix+"doc", "")
		return
	}
	parts := strings.Split(manifest.Type, "/")
	nameSegment := ""
	if len(parts) > 0 {
		nameSegment = parts[len(parts)-1]
	}
	if docName, _ := docRecord["name"].(string); docName != nameSegment {
		out.Add("UI_MANIFEST_INVALID", prefix+"doc.name", "")
	}
	docDataSources, _ := docRecord["dataSources"].(map[string]any)
	if docDataSources == nil {
		docDataSources = map[string]any{}
	}
	if manifest.DataSources != nil {
		for _, key := range sortedDataSourceKeys(manifest.DataSources) {
			descriptor := manifest.DataSources[key]
			entryRaw := docDataSources[key]
			entry, ok := entryRaw.(map[string]any)
			if !ok {
				out.Add("UI_MANIFEST_INVALID", prefix+"dataSources."+key, "")
				continue
			}
			if source, _ := entry["source"].(string); source != descriptor.Source {
				out.Add("UI_MANIFEST_INVALID", prefix+"dataSources."+key+".source", "")
			}
		}
	}

	nodeIds := map[string]bool{}
	collectNodeIds(docRecord["root"], nodeIds)
	childInfo := map[string]string{}
	collectChildTypes(docRecord["root"], childInfo)
	for _, commandName := range sortedKeysOfCommands(manifest.Commands) {
		decl := manifest.Commands[commandName]
		if decl.Forward == nil {
			continue
		}
		if !nodeIds[decl.Forward.Target] {
			out.Add("UI_COMMAND_FORWARD_INVALID", prefix+"commands."+commandName+".forward.target", "")
			continue
		}
		childType, hasChildType := childInfo[decl.Forward.Target]
		if manifests != nil && hasChildType {
			if childRaw, ok := manifests[childType]; ok {
				childManifest := NormalizeManifest(childRaw)
				childCommand, ok := childManifest.Commands[decl.Forward.Command]
				if !ok {
					out.Add("UI_COMMAND_FORWARD_INVALID", prefix+"commands."+commandName+".forward.command", "")
					continue
				}
				expectedParams := sortedKeys(decl.Params)
				actualParams := sortedKeys(childCommand.Params)
				if strings.Join(expectedParams, ",") != strings.Join(actualParams, ",") {
					out.Add("UI_MANIFEST_DRIFT", prefix+"commands."+commandName+".params", "")
				}
			}
		}
	}

	emittedEvents := map[string]bool{}
	var collectEmits func(value any)
	collectEmits = func(value any) {
		switch v := value.(type) {
		case []any:
			for _, item := range v {
				collectEmits(item)
			}
		case map[string]any:
			if typ, _ := v["type"].(string); typ == "emit" {
				if event, ok := v["event"].(string); ok {
					emittedEvents[event] = true
				}
			}
			for _, key := range sortedKeys(v) {
				collectEmits(v[key])
			}
		}
	}
	collectEmits(docRecord["root"])
	for _, event := range sortedKeysOfBoolMap(emittedEvents) {
		if _, ok := manifest.Events[event]; !ok {
			out.Add("UI_EVENT_UNDECLARED", prefix+"events."+event, "")
		}
	}
}

func sortedKeysOfCommands(commands map[string]CommandDeclaration) []string {
	keys := make([]string, 0, len(commands))
	for k := range commands {
		keys = append(keys, k)
	}
	for i := 1; i < len(keys); i++ {
		for j := i; j > 0 && keys[j] < keys[j-1]; j-- {
			keys[j], keys[j-1] = keys[j-1], keys[j]
		}
	}
	return keys
}

func sortedDataSourceKeys(m map[string]DataSourceDescriptor) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	for i := 1; i < len(keys); i++ {
		for j := i; j > 0 && keys[j] < keys[j-1]; j-- {
			keys[j], keys[j-1] = keys[j-1], keys[j]
		}
	}
	return keys
}

func sortedKeysOfBoolMap(m map[string]bool) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	for i := 1; i < len(keys); i++ {
		for j := i; j > 0 && keys[j] < keys[j-1]; j-- {
			keys[j], keys[j-1] = keys[j-1], keys[j]
		}
	}
	return keys
}

// IsManifestDeprecated mirrors isManifestDeprecated.
func IsManifestDeprecated(manifest *NormalizedManifest) bool {
	return manifest.IsDeprecated()
}

func sortedKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	for i := 1; i < len(keys); i++ {
		for j := i; j > 0 && keys[j] < keys[j-1]; j-- {
			keys[j], keys[j-1] = keys[j-1], keys[j]
		}
	}
	return keys
}
