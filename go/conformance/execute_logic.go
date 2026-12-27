package conformance

import (
	"regexp"
	"sort"
	"strings"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/logic"
)

var (
	nonAlnumRe    = regexp.MustCompile(`[^a-zA-Z0-9]+([a-zA-Z0-9])`)
	nonAlnumAllRe = regexp.MustCompile(`[^a-zA-Z0-9]`)
	letterRe      = regexp.MustCompile(`[a-zA-Z]`)
	upperRe       = regexp.MustCompile(`[A-Z]`)
)

// LogicAliasForPath mirrors logicAliasForPath in src/conformance/runner.ts.
func LogicAliasForPath(modulePath string, taken map[string]bool) string {
	segments := []string{}
	for _, segment := range strings.Split(modulePath, "/") {
		if len(segment) > 0 {
			segments = append(segments, segment)
		}
	}
	last := modulePath
	if len(segments) > 0 {
		last = segments[len(segments)-1]
	}
	camel := nonAlnumRe.ReplaceAllStringFunc(last, func(match string) string {
		parts := nonAlnumRe.FindStringSubmatch(match)
		return strings.ToUpper(parts[1])
	})
	camel = nonAlnumAllRe.ReplaceAllString(camel, "")
	base := camel
	if len(camel) == 0 || !letterRe.MatchString(camel[:1]) {
		base = "m" + camel
	}
	if len(base) > 0 && upperRe.MatchString(base[:1]) {
		base = strings.ToLower(base[:1]) + base[1:]
	}
	alias := base
	suffix := 2
	for taken[alias] {
		alias = base + itoa(suffix)
		suffix++
	}
	return alias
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

// ToUsesPins mirrors toUsesPins in src/conformance/runner.ts.
func ToUsesPins(raw any) map[string]logic.UsesPin {
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	out := map[string]logic.UsesPin{}
	for _, alias := range sortedKeys(record) {
		entry, ok := record[alias].(map[string]any)
		if !ok {
			continue
		}
		path, ok := entry["path"].(string)
		if !ok {
			continue
		}
		pin := logic.UsesPin{Path: path}
		if version, ok := entry["version"].(string); ok {
			pin.Version = version
			pin.HasVersion = true
		}
		if sha, ok := entry["sha256"].(string); ok {
			pin.SHA256 = sha
			pin.HasSHA256 = true
		}
		out[alias] = pin
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func callActionKey(descriptor map[string]any) string {
	if name, ok := descriptor["name"].(string); ok {
		return name
	}
	if ref, ok := descriptor["ref"].(string); ok {
		return ref
	}
	if actionType, ok := descriptor["type"].(string); ok {
		return actionType
	}
	return "local"
}

func callActionFromScript(script map[string]any, descriptor map[string]any) map[string]any {
	raw, ok := script[callActionKey(descriptor)].(map[string]any)
	if !ok {
		return map[string]any{"ok": true, "data": nil, "errors": map[string]any{}, "errorList": []any{}, "effects": []any{}}
	}
	okValue := true
	if rawOK, present := raw["ok"]; present {
		if b, isBool := rawOK.(bool); isBool && !b {
			okValue = false
		}
	}
	var data any
	if rawData, present := raw["data"]; present && rawData != nil {
		data = expressions.CloneJSON(rawData)
	}
	var errorsOut any = map[string]any{}
	if rawErrors, ok := raw["errors"].(map[string]any); ok {
		errorsOut = expressions.CloneJSON(rawErrors)
	}
	var errorList any = []any{}
	if rawList, ok := raw["errorList"].([]any); ok {
		errorList = expressions.CloneJSON(rawList)
	}
	return map[string]any{
		"ok":        okValue,
		"data":      data,
		"errors":    errorsOut,
		"errorList": errorList,
	}
}

func executeLogicCase(caseRecord map[string]any, host expressions.EvaluateHost) Actual {
	modulesRecord, ok := caseRecord["modules"].(map[string]any)
	if !ok {
		modulesRecord = map[string]any{}
	}
	modules := map[string]logic.LogicModule{}
	rawModules := map[string]any{}
	taken := map[string]bool{}
	for _, modulePath := range sortedKeys(modulesRecord) {
		moduleValue, ok := modulesRecord[modulePath].(map[string]any)
		if !ok {
			continue
		}
		alias := LogicAliasForPath(modulePath, taken)
		taken[alias] = true
		rawModules[modulePath] = moduleValue
		computed, _ := moduleValue["computed"].(map[string]any)
		if computed == nil {
			computed = map[string]any{}
		}
		handlers, _ := moduleValue["handlers"].(map[string]any)
		if handlers == nil {
			handlers = map[string]any{}
		}
		modules[alias] = logic.LogicModule{Version: moduleValue["version"], Computed: computed, Handlers: handlers}
	}
	source := logic.LogicSource{Computed: map[string]any{}, Handlers: map[string]any{}, Modules: modules}
	if len(modules) == 0 {
		return Actual{Kind: ActualError, Code: "LOGIC_SCHEMA_INVALID", Message: "logic case declares no usable modules."}
	}
	uses := ToUsesPins(caseRecord["uses"])
	baseOptions := logic.LogicRuntimeOptions{
		Host:    &host,
		Modules: rawModules,
		Uses:    uses,
	}
	preliminary, err := logic.NewLogicRuntime(source, &baseOptions)
	if err != nil {
		return actualFromError(err)
	}
	callActions, ok := caseRecord["callActions"].(map[string]any)
	if !ok {
		callActions = map[string]any{}
	}
	hostWithFunctions := preliminary.HostWithFunctions(host, nil)
	options := logic.LogicRuntimeOptions{
		Host:    &hostWithFunctions,
		Modules: rawModules,
		Uses:    uses,
		CallAction: func(descriptor map[string]any, scope expressions.ExpressionScope) (any, error) {
			return callActionFromScript(callActions, descriptor), nil
		},
	}
	runtime, err := logic.NewLogicRuntime(source, &options)
	if err != nil {
		return actualFromError(err)
	}
	exportName, _ := caseRecord["export"].(string)
	args, ok := caseRecord["args"].([]any)
	if !ok {
		args = []any{}
	}
	scopeRecord, ok := caseRecord["scope"].(map[string]any)
	if !ok {
		scopeRecord = map[string]any{}
	}
	scope := buildScopeForCase(scopeRecord, scopeRecord["permissions"], hasOwn(scopeRecord, "permissions"))
	resolvedExport := exportName
	if !runtime.HasExport(resolvedExport) {
		aliases := make([]string, 0, len(modules))
		for alias := range modules {
			aliases = append(aliases, alias)
		}
		sort.Strings(aliases)
		for _, alias := range aliases {
			candidate := alias + "." + exportName
			if runtime.HasExport(candidate) {
				resolvedExport = candidate
				break
			}
		}
	}
	if runtime.ExportKind(resolvedExport) == "handler" {
		result, err := runtime.ExecuteHandler(resolvedExport, args, scope)
		if err != nil {
			return actualFromError(err)
		}
		return Actual{Kind: ActualValue, Value: expressions.CloneJSON(result), HasValue: true}
	}
	value, err := runtime.EvaluateComputed(resolvedExport, args, scope)
	if err != nil {
		return actualFromError(err)
	}
	return Actual{Kind: ActualValue, Value: expressions.CloneJSON(value), HasValue: true}
}
