package compiler

import (
	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/value"
)

const CompiledValueKey = "$compiledValue"

type CompiledValueMarker map[string]any

type DescriptorCompileOptions struct {
	AllowedFunctions map[string]bool
	Diagnostics      *[]expressions.Diagnostic
}

func (o *DescriptorCompileOptions) push(diagnostics ...expressions.Diagnostic) {
	if o.Diagnostics == nil {
		return
	}
	*o.Diagnostics = append(*o.Diagnostics, diagnostics...)
}

func IsCompiledValueMarker(raw any) (CompiledValueMarker, bool) {
	record, ok := raw.(map[string]any)
	if !ok || len(record) != 1 {
		return nil, false
	}
	if _, ok := record[CompiledValueKey]; !ok {
		return nil, false
	}
	return CompiledValueMarker(record), true
}

func CompiledValueMarkerOf(compiled *value.CompiledValue) map[string]any {
	return map[string]any{CompiledValueKey: compiled}
}

func compileValuePosition(raw any, path string, options *DescriptorCompileOptions) map[string]any {
	compiled := value.CompileValue(raw, path, &value.CanonicalizeOptions{AllowedFunctions: options.AllowedFunctions})
	options.push(compiled.Diagnostics...)
	return CompiledValueMarkerOf(compiled.Value)
}

func copyStaticFields(raw map[string]any, out map[string]any, fields []string) {
	for _, field := range fields {
		if hasOwn(raw, field) {
			out[field] = value.CloneJSON(raw[field])
		}
	}
}

var actionHooks = []string{"onStart", "onSuccess", "onError", "onSettled"}

func compileHooks(raw map[string]any, path string, out map[string]any, options *DescriptorCompileOptions) {
	for _, hook := range actionHooks {
		if !hasOwn(raw, hook) {
			continue
		}
		compiled := CompileEffectList(raw[hook], path+"."+hook, options)
		if compiled != nil {
			out[hook] = compiled
		}
	}
}

func compileCondition(raw any, path string, options *DescriptorCompileOptions) map[string]any {
	if flag, ok := raw.(bool); ok {
		return CompiledValueMarkerOf(&value.CompiledValue{Kind: value.KindLiteral, Value: flag})
	}
	return compileConditionExpression(raw, path, options)
}

func compileConditionExpression(raw any, path string, options *DescriptorCompileOptions) map[string]any {
	compiled := value.CanonicalizeExpression(raw, path, &value.CanonicalizeOptions{AllowedFunctions: options.AllowedFunctions})
	options.push(compiled.Diagnostics...)
	if compiled.AST == nil {
		return CompiledValueMarkerOf(&value.CompiledValue{Kind: value.KindLiteral, Value: false})
	}
	return CompiledValueMarkerOf(&value.CompiledValue{Kind: value.KindExpr, AST: compiled.AST})
}

func compileConditionalAction(raw map[string]any, path string, options *DescriptorCompileOptions) map[string]any {
	out := map[string]any{}
	out["if"] = compileCondition(raw["if"], path+".if", options)
	then := CompileActionItemOrList(raw["then"], path+".then", options)
	if then != nil {
		out["then"] = then
	}
	if elif, ok := raw["elif"].([]any); ok {
		branches := make([]any, 0, len(elif))
		for index, branchRaw := range elif {
			branchPath := path + ".elif[" + itoa(index) + "]"
			compiledBranch := map[string]any{}
			if branch, ok := branchRaw.(map[string]any); ok {
				compiledBranch["when"] = compileCondition(branch["when"], branchPath+".when", options)
				branchThen := CompileActionItemOrList(branch["then"], branchPath+".then", options)
				if branchThen != nil {
					compiledBranch["then"] = branchThen
				}
			}
			branches = append(branches, compiledBranch)
		}
		out["elif"] = branches
	}
	if hasOwn(raw, "else") {
		compiledElse := CompileActionItemOrList(raw["else"], path+".else", options)
		if compiledElse != nil {
			out["else"] = compiledElse
		}
	}
	return out
}

func CompileActionItem(raw any, path string, options *DescriptorCompileOptions) map[string]any {
	rawRecord, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	if hasOwn(rawRecord, "if") {
		return compileConditionalAction(rawRecord, path, options)
	}
	switch rawRecord["type"] {
	case "operation":
		out := map[string]any{}
		copyStaticFields(rawRecord, out, []string{"type", "name", "timeoutMs", "idempotent"})
		if hasOwn(rawRecord, "input") {
			out["input"] = compileValuePosition(rawRecord["input"], path+".input", options)
		}
		compileHooks(rawRecord, path, out, options)
		return out
	case "model":
		out := map[string]any{}
		copyStaticFields(rawRecord, out, []string{"type", "model", "operation", "adapter", "customOperation"})
		if hasOwn(rawRecord, "id") {
			out["id"] = compileValuePosition(rawRecord["id"], path+".id", options)
		}
		if hasOwn(rawRecord, "payload") {
			out["payload"] = compileValuePosition(rawRecord["payload"], path+".payload", options)
		}
		compileHooks(rawRecord, path, out, options)
		return out
	case "url":
		out := map[string]any{}
		copyStaticFields(rawRecord, out, []string{"type", "method", "url", "headers", "idempotencyKey"})
		if hasOwn(rawRecord, "body") {
			out["body"] = compileValuePosition(rawRecord["body"], path+".body", options)
		}
		compileHooks(rawRecord, path, out, options)
		return out
	case "local":
		out := map[string]any{}
		copyStaticFields(rawRecord, out, []string{"type"})
		effects := CompileEffectList(rawRecord["effects"], path+".effects", options)
		if effects != nil {
			out["effects"] = effects
		}
		compileHooks(rawRecord, path, out, options)
		return out
	case "handler":
		out := map[string]any{}
		copyStaticFields(rawRecord, out, []string{"type", "handlerKey", "timeoutMs"})
		if hasOwn(rawRecord, "input") {
			out["input"] = compileValuePosition(rawRecord["input"], path+".input", options)
		}
		compileHooks(rawRecord, path, out, options)
		return out
	case "ref":
		out := map[string]any{}
		copyStaticFields(rawRecord, out, []string{"type", "ref"})
		if hasOwn(rawRecord, "input") {
			out["input"] = compileValuePosition(rawRecord["input"], path+".input", options)
		}
		compileHooks(rawRecord, path, out, options)
		return out
	case "command":
		out := map[string]any{}
		copyStaticFields(rawRecord, out, []string{"type", "target", "command", "timeoutMs"})
		if hasOwn(rawRecord, "input") {
			out["input"] = compileValuePosition(rawRecord["input"], path+".input", options)
		}
		if hasOwn(rawRecord, "itemKey") {
			out["itemKey"] = compileValuePosition(rawRecord["itemKey"], path+".itemKey", options)
		}
		compileHooks(rawRecord, path, out, options)
		return out
	default:
		cloned, _ := value.CloneJSON(rawRecord).(map[string]any)
		return cloned
	}
}

func CompileActionItemOrList(raw any, path string, options *DescriptorCompileOptions) any {
	if items, ok := raw.([]any); ok {
		out := make([]any, 0, len(items))
		for index, item := range items {
			compiled := CompileActionItem(item, path+"["+itoa(index)+"]", options)
			if compiled == nil {
				compiled = map[string]any{}
			}
			out = append(out, compiled)
		}
		return out
	}
	compiled := CompileActionItem(raw, path, options)
	if compiled == nil {
		return map[string]any{}
	}
	return compiled
}

func CompileEffectList(raw any, path string, options *DescriptorCompileOptions) []any {
	if items, ok := raw.([]any); ok {
		out := make([]any, 0, len(items))
		for index, item := range items {
			out = append(out, CompileEffect(item, path+"["+itoa(index)+"]", options))
		}
		return out
	}
	return nil
}

func compileDescriptorValueMap(raw any, path string, options *DescriptorCompileOptions) map[string]any {
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	out := map[string]any{}
	for _, key := range sortedKeys(record) {
		out[key] = compileValuePosition(record[key], path+"."+key, options)
	}
	return out
}

func CompileEffect(raw any, path string, options *DescriptorCompileOptions) map[string]any {
	rawRecord, ok := raw.(map[string]any)
	if !ok {
		return map[string]any{}
	}
	out := map[string]any{}
	switch rawRecord["type"] {
	case "setValue":
		copyStaticFields(rawRecord, out, []string{"type", "path"})
		if hasOwn(rawRecord, "value") {
			out["value"] = compileValuePosition(rawRecord["value"], path+".value", options)
		}
		return out
	case "setMeta":
		copyStaticFields(rawRecord, out, []string{"type", "path"})
		if hasOwn(rawRecord, "meta") {
			out["meta"] = compileValuePosition(rawRecord["meta"], path+".meta", options)
		}
		return out
	case "setError":
		copyStaticFields(rawRecord, out, []string{"type", "path"})
		if hasOwn(rawRecord, "error") {
			out["error"] = compileValuePosition(rawRecord["error"], path+".error", options)
		}
		return out
	case "resetForm":
		copyStaticFields(rawRecord, out, []string{"type", "formId"})
		return out
	case "refreshDataSource", "invalidateKey":
		copyStaticFields(rawRecord, out, []string{"type", "key"})
		return out
	case "toast":
		copyStaticFields(rawRecord, out, []string{"type", "level", "messageKey", "fallbackMessage"})
		if hasOwn(rawRecord, "message") {
			out["message"] = compileValuePosition(rawRecord["message"], path+".message", options)
		}
		if hasOwn(rawRecord, "messageParams") {
			params := compileDescriptorValueMap(rawRecord["messageParams"], path+".messageParams", options)
			if params != nil {
				out["messageParams"] = params
			}
		}
		return out
	case "navigate":
		copyStaticFields(rawRecord, out, []string{"type", "to", "replace"})
		if hasOwn(rawRecord, "params") {
			params := compileDescriptorValueMap(rawRecord["params"], path+".params", options)
			if params != nil {
				out["params"] = params
			}
		}
		if hasOwn(rawRecord, "query") {
			query := compileDescriptorValueMap(rawRecord["query"], path+".query", options)
			if query != nil {
				out["query"] = query
			}
		}
		return out
	case "emit":
		copyStaticFields(rawRecord, out, []string{"type", "event"})
		if hasOwn(rawRecord, "payload") {
			out["payload"] = compileValuePosition(rawRecord["payload"], path+".payload", options)
		}
		return out
	case "focus":
		copyStaticFields(rawRecord, out, []string{"type", "target", "select", "preventScroll"})
		if hasOwn(rawRecord, "itemKey") {
			out["itemKey"] = compileValuePosition(rawRecord["itemKey"], path+".itemKey", options)
		}
		return out
	case "scrollTo":
		copyStaticFields(rawRecord, out, []string{"type", "target", "block", "inline", "behavior"})
		if hasOwn(rawRecord, "itemKey") {
			out["itemKey"] = compileValuePosition(rawRecord["itemKey"], path+".itemKey", options)
		}
		return out
	case "measure":
		copyStaticFields(rawRecord, out, []string{"type", "target"})
		if hasOwn(rawRecord, "itemKey") {
			out["itemKey"] = compileValuePosition(rawRecord["itemKey"], path+".itemKey", options)
		}
		if hasOwn(rawRecord, "onResult") {
			onResult := CompileEffectList(rawRecord["onResult"], path+".onResult", options)
			if onResult != nil {
				out["onResult"] = onResult
			}
		}
		if hasOwn(rawRecord, "onError") {
			onError := CompileEffectList(rawRecord["onError"], path+".onError", options)
			if onError != nil {
				out["onError"] = onError
			}
		}
		return out
	default:
		cloned, _ := value.CloneJSON(rawRecord).(map[string]any)
		return cloned
	}
}

func compiledValueToJSON(compiled *value.CompiledValue) any {
	switch compiled.Kind {
	case value.KindLiteral:
		return value.CloneJSON(compiled.Value)
	case value.KindBind, value.KindExpr:
		return nil
	case value.KindArray:
		out := make([]any, 0, len(compiled.Items))
		for _, item := range compiled.Items {
			out = append(out, compiledValueToJSON(item))
		}
		return out
	case value.KindObject:
		out := map[string]any{}
		for _, key := range sortedCompiledKeys(compiled.Object) {
			out[key] = compiledValueToJSON(compiled.Object[key])
		}
		return out
	}
	return nil
}

func sortedCompiledKeys(record map[string]*value.CompiledValue) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	for i := 1; i < len(keys); i++ {
		for j := i; j > 0 && expressions.CompareUTF16(keys[j], keys[j-1]) < 0; j-- {
			keys[j], keys[j-1] = keys[j-1], keys[j]
		}
	}
	return keys
}

func hasUnsafeObjectKey(record map[string]*value.CompiledValue) bool {
	for key := range record {
		if len(key) > 0 && key[0] == '$' {
			return true
		}
		if key == "kind" {
			return true
		}
	}
	return false
}

// CompiledValueToPlanValue converts a compiled value into a RenderPlan valueOrExpr.
func CompiledValueToPlanValue(compiled *value.CompiledValue) any {
	switch compiled.Kind {
	case value.KindLiteral:
		if expressions.IsLiteralPrimitive(compiled.Value) {
			return compiled.Value
		}
		return map[string]any{"$literal": value.CloneJSON(compiled.Value)}
	case value.KindExpr:
		return map[string]any{"$expr": compiled.AST}
	case value.KindBind:
		return map[string]any{"$bind": compiled.Path}
	case value.KindArray:
		out := make([]any, 0, len(compiled.Items))
		for _, item := range compiled.Items {
			out = append(out, CompiledValueToPlanValue(item))
		}
		return out
	case value.KindObject:
		if hasUnsafeObjectKey(compiled.Object) {
			return map[string]any{"$literal": compiledValueToJSON(compiled)}
		}
		out := map[string]any{}
		for _, key := range sortedCompiledKeys(compiled.Object) {
			out[key] = CompiledValueToPlanValue(compiled.Object[key])
		}
		return out
	}
	return nil
}

func compiledValueToConditionPlan(compiled *value.CompiledValue) any {
	if compiled.Kind == value.KindLiteral {
		if flag, ok := compiled.Value.(bool); ok {
			return flag
		}
	}
	if compiled.Kind == value.KindExpr {
		return value.CloneJSON(compiled.AST)
	}
	return CompiledValueToPlanValue(compiled)
}

// DescriptorToPlan converts a compiled deferred descriptor tree into its plan form.
func DescriptorToPlan(tree any) any {
	if items, ok := tree.([]any); ok {
		out := make([]any, 0, len(items))
		for _, item := range items {
			out = append(out, DescriptorToPlan(item))
		}
		return out
	}
	record, ok := tree.(map[string]any)
	if !ok {
		return tree
	}
	if marker, ok := IsCompiledValueMarker(record); ok {
		if compiled, ok := marker[CompiledValueKey].(*value.CompiledValue); ok {
			return CompiledValueToPlanValue(compiled)
		}
		return nil
	}
	_, hasIfKey := record["if"]
	_, hasTypeKey := record["type"]
	conditional := hasIfKey && !hasTypeKey
	out := map[string]any{}
	for _, key := range sortedKeys(record) {
		child := record[key]
		if conditional && key == "if" {
			if marker, ok := IsCompiledValueMarker(child); ok {
				if compiled, ok := marker[CompiledValueKey].(*value.CompiledValue); ok {
					out["if"] = compiledValueToConditionPlan(compiled)
					continue
				}
			}
		}
		if conditional && key == "elif" {
			if branches, ok := child.([]any); ok {
				convertedBranches := make([]any, 0, len(branches))
				for _, branch := range branches {
					branchRecord, ok := branch.(map[string]any)
					if !ok {
						convertedBranches = append(convertedBranches, DescriptorToPlan(branch))
						continue
					}
					converted := map[string]any{}
					for _, branchKey := range sortedKeys(branchRecord) {
						branchValue := branchRecord[branchKey]
						if branchKey == "when" {
							if marker, ok := IsCompiledValueMarker(branchValue); ok {
								if compiled, ok := marker[CompiledValueKey].(*value.CompiledValue); ok {
									converted["when"] = compiledValueToConditionPlan(compiled)
									continue
								}
							}
						}
						converted[branchKey] = DescriptorToPlan(branchValue)
					}
					convertedBranches = append(convertedBranches, converted)
				}
				out["elif"] = convertedBranches
				continue
			}
		}
		out[key] = DescriptorToPlan(child)
	}
	return out
}
