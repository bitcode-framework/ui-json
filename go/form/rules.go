package form

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/jsregex"
)

var ValidationRuleTypes = []string{
	"required",
	"minLength",
	"maxLength",
	"min",
	"max",
	"minItems",
	"maxItems",
	"email",
	"url",
	"uuid",
	"ip",
	"numeric",
	"integer",
	"alpha",
	"alphaNum",
	"hexColor",
	"matches",
	"sameAs",
	"custom",
}

var ValidationModes = []string{"onSubmit", "onBlur", "onChange"}

var ValidationRuleTypeSet = stringSet(ValidationRuleTypes)
var ValidationModeSet = stringSet(ValidationModes)

func stringSet(items []string) map[string]bool {
	out := make(map[string]bool, len(items))
	for _, item := range items {
		out[item] = true
	}
	return out
}

func mustCompile(pattern string) *jsregex.Regex {
	re, err := jsregex.Compile(pattern)
	if err != nil {
		panic(err)
	}
	return re
}

var (
	FormPathRE         = mustCompile(`^(?!(?:__proto__|constructor|prototype)(?:[.[]|$))[A-Za-z_$][A-Za-z0-9_$#-]*(?:(?:\[(?:\d+|\*)\]|\.(?!(?:__proto__|constructor|prototype)(?:[.[]|$))[A-Za-z_$][A-Za-z0-9_$#-]*))*$`)
	ConcreteFormPathRE = mustCompile(`^(?!(?:__proto__|constructor|prototype)(?:[.[]|$))[A-Za-z_$][A-Za-z0-9_$#-]*(?:(?:\[\d+\]|\.(?!(?:__proto__|constructor|prototype)(?:[.[]|$))[A-Za-z_$][A-Za-z0-9_$#-]*))*$`)
	I18NKeyRE          = mustCompile(`^[a-z][a-zA-Z0-9_]*(?:\.[a-z][a-zA-Z0-9_]*)*$`)
	ValidatorNameRE    = mustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)?$`)

	backrefRE      = mustCompile(`\\[1-9]`)
	namedBackrefRE = mustCompile(`\\k<`)
	groupPrefixRE  = mustCompile(`\(\?(?!:)`)
	possessiveRE   = mustCompile(`[*+?}]\?[+*]`)
	doubleQuantRE  = mustCompile(`[*+}][+*]`)
	nestedQuantRE  = mustCompile(`\([^()]*[*+?{][^()]*\)[*+?{]`)
)

var ruleFields = stringSet([]string{
	"type", "value", "pattern", "field", "validator", "when", "messageKey", "message", "params",
})

var valueRequiredRules = stringSet([]string{
	"minLength", "maxLength", "min", "max", "minItems", "maxItems",
})

var integerValueRules = stringSet([]string{"minLength", "maxLength", "minItems", "maxItems"})

var plainRules = stringSet([]string{
	"required", "email", "url", "uuid", "ip", "numeric", "integer", "alpha", "alphaNum", "hexColor",
})

// RuleCompileContext mirrors RuleCompileContext in src/form/rules.ts.
type RuleCompileContext struct {
	Path             string
	Mode             string
	ResolveValidator func(name string) string
	OnAstExpr        func(expr any, path string)
}

// RuleCompileResult mirrors RuleCompileResult in src/form/rules.ts.
type RuleCompileResult struct {
	Rule        map[string]any
	Diagnostics []expressions.Diagnostic
}

// FormValidationCompileResult mirrors FormValidationCompileResult in src/form/rules.ts.
type FormValidationCompileResult struct {
	Mode        string
	Rules       []CompiledFormRule
	Diagnostics []expressions.Diagnostic
}

type CompiledFormRule struct {
	RulePath string
	Rules    []map[string]any
}

func isRecord(value any) (map[string]any, bool) {
	record, ok := value.(map[string]any)
	return record, ok
}

func numberValue(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		return v, !math.IsNaN(v) && !math.IsInf(v, 0)
	case float32:
		f := float64(v)
		return f, !math.IsNaN(f) && !math.IsInf(f, 0)
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case int32:
		return float64(v), true
	case uint:
		return float64(v), true
	case uint64:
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

func checkExpressionInput(value any, path string, diagnostics *[]expressions.Diagnostic, context RuleCompileContext) map[string]any {
	if text, ok := value.(string); ok {
		if _, err := expressions.ParseExpressionText(text, nil); err == nil {
			return map[string]any{"$expr": text}
		} else if exprErr, ok := expressions.IsExpressionError(err); ok {
			*diagnostics = append(*diagnostics, expressions.MakeDiagnostic(exprErr.Code, path, exprErr.Message))
		} else {
			*diagnostics = append(*diagnostics, expressions.MakeDiagnostic("EXPR_NODE_INVALID", path, "Invalid expression."))
		}
		return nil
	}
	if record, ok := isRecord(value); ok {
		if _, ok := record["kind"].(string); ok {
			if context.OnAstExpr != nil {
				context.OnAstExpr(record, path)
			}
			return map[string]any{"$expr": record}
		}
	}
	*diagnostics = append(*diagnostics, expressions.MakeDiagnostic("VALIDATION_RULE_INVALID", path, "when must be a boolean or expression."))
	return nil
}

func stripEscapedPattern(pattern string) string {
	var out strings.Builder
	for i := 0; i < len(pattern); {
		if pattern[i] == '\\' && i+1 < len(pattern) {
			out.WriteString("x")
			_, size := utf8.DecodeRuneInString(pattern[i+1:])
			i += 1 + size
			continue
		}
		_, size := utf8.DecodeRuneInString(pattern[i:])
		out.WriteString(pattern[i : i+size])
		i += size
	}
	return out.String()
}

// IsSafeValidationPattern mirrors isSafeValidationPattern in src/form/rules.ts.
func IsSafeValidationPattern(pattern string) bool {
	if expressions.UTF16Len(pattern) < 1 || expressions.UTF16Len(pattern) > 256 {
		return false
	}
	stripped := stripEscapedPattern(pattern)
	if backrefRE.MatchString(pattern) {
		return false
	}
	if namedBackrefRE.MatchString(pattern) {
		return false
	}
	if groupPrefixRE.MatchString(stripped) {
		return false
	}
	if possessiveRE.MatchString(stripped) {
		return false
	}
	if doubleQuantRE.MatchString(stripped) {
		return false
	}
	if nestedQuantRE.MatchString(stripped) {
		return false
	}
	depth := 0
	for _, char := range stripped {
		if char == '(' {
			depth++
		} else if char == ')' {
			depth--
			if depth < 0 {
				return false
			}
		}
	}
	if depth != 0 {
		return false
	}
	if _, err := jsregex.Compile(pattern); err != nil {
		return false
	}
	return true
}

// CompileValidationRule mirrors compileValidationRule in src/form/rules.ts.
func CompileValidationRule(raw any, context RuleCompileContext) RuleCompileResult {
	diagnostics := []expressions.Diagnostic{}
	add := func(code, path, message string) {
		diagnostics = append(diagnostics, expressions.MakeDiagnostic(code, path, message))
	}
	rawRecord, ok := isRecord(raw)
	if !ok {
		add("VALIDATION_RULE_INVALID", context.Path, "Validation rule must be an object.")
		return RuleCompileResult{Rule: nil, Diagnostics: diagnostics}
	}
	for _, key := range sortedKeys(rawRecord) {
		if !ruleFields[key] {
			add("VALIDATION_RULE_INVALID", context.Path+"."+key, fmt.Sprintf("Unknown validation rule field '%s'.", key))
		}
	}
	ruleType, ok := rawRecord["type"].(string)
	if !ok {
		add("VALIDATION_RULE_INVALID", context.Path+".type", "Validation rule type is required.")
		return RuleCompileResult{Rule: nil, Diagnostics: diagnostics}
	}
	if !ValidationRuleTypeSet[ruleType] {
		add("VALIDATION_RULE_UNKNOWN", context.Path+".type", fmt.Sprintf("Unknown validation rule type '%s'.", ruleType))
		return RuleCompileResult{Rule: nil, Diagnostics: diagnostics}
	}
	_, hasValue := rawRecord["value"]
	if plainRules[ruleType] && hasValue {
		add("VALIDATION_RULE_INVALID", context.Path+".value", fmt.Sprintf("Rule '%s' does not accept value.", ruleType))
	}
	if valueRequiredRules[ruleType] {
		value, ok := numberValue(rawRecord["value"])
		if !ok {
			add("VALIDATION_RULE_INVALID", context.Path+".value", fmt.Sprintf("Rule '%s' requires a numeric value.", ruleType))
		} else if integerValueRules[ruleType] {
			if value != math.Trunc(value) || value < 0 {
				add("VALIDATION_RULE_INVALID", context.Path+".value", fmt.Sprintf("Rule '%s' value must be an integer >= 0.", ruleType))
			}
		}
	}
	rule := map[string]any{"path": context.Path, "type": ruleType}
	if hasValue {
		if value, ok := numberValue(rawRecord["value"]); ok {
			rule["value"] = value
		}
	}
	if patternRaw, ok := rawRecord["pattern"]; ok {
		if ruleType != "matches" {
			add("VALIDATION_RULE_INVALID", context.Path+".pattern", fmt.Sprintf("Rule '%s' does not accept pattern.", ruleType))
		}
		pattern, ok := patternRaw.(string)
		if !ok {
			add("VALIDATION_RULE_INVALID", context.Path+".pattern", "Pattern must be a string.")
		} else if !IsSafeValidationPattern(pattern) {
			add("VALIDATION_PATTERN_INVALID", context.Path+".pattern", "Pattern is invalid or outside the safe regexp subset.")
		} else {
			rule["pattern"] = pattern
		}
	}
	if ruleType == "matches" {
		if _, ok := rawRecord["pattern"]; !ok {
			add("VALIDATION_RULE_INVALID", context.Path+".pattern", "Rule 'matches' requires pattern.")
		}
	}
	if fieldRaw, ok := rawRecord["field"]; ok {
		if ruleType != "sameAs" {
			add("VALIDATION_RULE_INVALID", context.Path+".field", fmt.Sprintf("Rule '%s' does not accept field.", ruleType))
		}
		field, ok := fieldRaw.(string)
		if !ok || field == "" {
			add("VALIDATION_RULE_INVALID", context.Path+".field", "sameAs.field must be a non-empty string.")
		} else if !ConcreteFormPathRE.MatchString(field) {
			add("FORM_PATH_INVALID", context.Path+".field", "sameAs.field must be a concrete values-relative path.")
		} else {
			rule["field"] = field
		}
	}
	if ruleType == "sameAs" {
		if _, ok := rawRecord["field"]; !ok {
			add("VALIDATION_RULE_INVALID", context.Path+".field", "Rule 'sameAs' requires field.")
		}
	}
	if validatorRaw, ok := rawRecord["validator"]; ok {
		if ruleType != "custom" {
			add("VALIDATION_RULE_INVALID", context.Path+".validator", fmt.Sprintf("Rule '%s' does not accept validator.", ruleType))
		}
		validator, ok := validatorRaw.(string)
		if !ok || !ValidatorNameRE.MatchString(validator) {
			add("VALIDATION_RULE_INVALID", context.Path+".validator", "custom.validator must be a computed export name.")
		} else {
			rule["validator"] = validator
			if context.ResolveValidator != nil {
				switch context.ResolveValidator(validator) {
				case "kind-mismatch":
					add("LOGIC_REF_KIND_MISMATCH", context.Path+".validator", "custom.validator must be a pure computed export.")
				case "missing":
					add("VALIDATION_VALIDATOR_UNRESOLVED", context.Path+".validator", "custom.validator export was not resolved.")
				}
			}
		}
	}
	if ruleType == "custom" {
		if _, ok := rawRecord["validator"]; !ok {
			add("VALIDATION_RULE_INVALID", context.Path+".validator", "Rule 'custom' requires validator.")
		}
	}
	messageKeyRaw, hasMessageKey := rawRecord["messageKey"]
	messageRaw, hasMessage := rawRecord["message"]
	if hasMessageKey && hasMessage {
		add("VALIDATION_RULE_INVALID", context.Path, "Rule must not set both messageKey and message.")
	}
	if hasMessageKey {
		messageKey, ok := messageKeyRaw.(string)
		if !ok || !I18NKeyRE.MatchString(messageKey) {
			add("VALIDATION_RULE_INVALID", context.Path+".messageKey", "messageKey must match the i18n key grammar.")
		} else {
			rule["messageKey"] = messageKey
		}
	}
	if hasMessage {
		message, ok := messageRaw.(string)
		if !ok || message == "" {
			add("VALIDATION_RULE_INVALID", context.Path+".message", "message must be a non-empty string.")
		} else {
			rule["message"] = message
		}
	}
	if paramsRaw, ok := rawRecord["params"]; ok {
		params, ok := isRecord(paramsRaw)
		if !ok {
			add("VALIDATION_RULE_INVALID", context.Path+".params", "params must be an object.")
		} else {
			copied := make(map[string]any, len(params))
			for k, v := range params {
				copied[k] = v
			}
			rule["params"] = copied
		}
	}
	if whenRaw, ok := rawRecord["when"]; ok {
		if when, ok := whenRaw.(bool); ok {
			rule["when"] = when
		} else {
			checked := checkExpressionInput(whenRaw, context.Path+".when", &diagnostics, context)
			if checked != nil {
				rule["when"] = checked
			}
		}
	}
	if context.Mode != "" {
		rule["mode"] = context.Mode
	}
	return RuleCompileResult{Rule: rule, Diagnostics: diagnostics}
}

// CompileValidationRuleList mirrors compileValidationRuleList in src/form/rules.ts.
func CompileValidationRuleList(raw any, context RuleCompileContext) ([]map[string]any, []expressions.Diagnostic) {
	diagnostics := []expressions.Diagnostic{}
	items, ok := raw.([]any)
	if !ok || len(items) == 0 {
		diagnostics = append(diagnostics, expressions.MakeDiagnostic("VALIDATION_RULE_INVALID", context.Path, "Validation rule list must be a non-empty array."))
		return []map[string]any{}, diagnostics
	}
	rules := []map[string]any{}
	for index, entry := range items {
		entryContext := context
		entryContext.Path = fmt.Sprintf("%s[%d]", context.Path, index)
		result := CompileValidationRule(entry, entryContext)
		diagnostics = append(diagnostics, result.Diagnostics...)
		hasError := false
		for _, diagnostic := range result.Diagnostics {
			if diagnostic.Severity == "error" {
				hasError = true
				break
			}
		}
		if result.Rule != nil && !hasError {
			rules = append(rules, result.Rule)
		}
	}
	return rules, diagnostics
}

// CompileFormValidation mirrors compileFormValidation in src/form/rules.ts.
func CompileFormValidation(config any, basePath string, resolveValidator func(string) string, onAstExpr func(any, string)) FormValidationCompileResult {
	diagnostics := []expressions.Diagnostic{}
	configRecord, ok := isRecord(config)
	if !ok {
		diagnostics = append(diagnostics, expressions.MakeDiagnostic("VALIDATION_RULE_INVALID", basePath, "validation must be an object."))
		return FormValidationCompileResult{Rules: []CompiledFormRule{}, Diagnostics: diagnostics}
	}
	for _, key := range sortedKeys(configRecord) {
		if key != "mode" && key != "rules" {
			diagnostics = append(diagnostics, expressions.MakeDiagnostic("VALIDATION_RULE_INVALID", basePath+"."+key, fmt.Sprintf("Unknown validation field '%s'.", key)))
		}
	}
	mode := ""
	if modeRaw, ok := configRecord["mode"]; ok {
		modeString, ok := modeRaw.(string)
		if !ok || !ValidationModeSet[modeString] {
			diagnostics = append(diagnostics, expressions.MakeDiagnostic("VALIDATION_RULE_INVALID", basePath+".mode", "Unknown validation mode."))
		} else {
			mode = modeString
		}
	}
	rules := []CompiledFormRule{}
	if rulesRaw, ok := configRecord["rules"]; ok {
		rulesRecord, ok := isRecord(rulesRaw)
		if !ok || len(rulesRecord) == 0 {
			diagnostics = append(diagnostics, expressions.MakeDiagnostic("VALIDATION_RULE_INVALID", basePath+".rules", "validation.rules must be a non-empty object."))
		} else {
			for _, rulePath := range sortedKeys(rulesRecord) {
				keyPath := basePath + ".rules." + rulePath
				if !FormPathRE.MatchString(rulePath) {
					diagnostics = append(diagnostics, expressions.MakeDiagnostic("FORM_PATH_INVALID", keyPath, "Invalid validation path."))
					continue
				}
				compiledRules, compiledDiagnostics := CompileValidationRuleList(rulesRecord[rulePath], RuleCompileContext{
					Path:             keyPath,
					Mode:             mode,
					ResolveValidator: resolveValidator,
					OnAstExpr:        onAstExpr,
				})
				diagnostics = append(diagnostics, compiledDiagnostics...)
				rules = append(rules, CompiledFormRule{RulePath: rulePath, Rules: compiledRules})
			}
		}
	}
	return FormValidationCompileResult{Mode: mode, Rules: rules, Diagnostics: diagnostics}
}

// ToValidationRuleDescriptor mirrors toValidationRuleDescriptor in src/form/rules.ts.
func ToValidationRuleDescriptor(rule map[string]any) map[string]any {
	descriptor := map[string]any{"path": rule["path"], "type": rule["type"]}
	for _, key := range []string{"value", "pattern", "field", "validator", "messageKey", "message", "params", "mode"} {
		if value, ok := rule[key]; ok {
			descriptor[key] = value
		}
	}
	return descriptor
}

// CompileFieldRules mirrors compileFieldRules in src/form/rules.ts.
func CompileFieldRules(raw any, fieldPath, basePath string, resolveValidator func(string) string, onAstExpr func(any, string)) ([]map[string]any, []expressions.Diagnostic) {
	rules, diagnostics := CompileValidationRuleList(raw, RuleCompileContext{
		Path:             basePath,
		ResolveValidator: resolveValidator,
		OnAstExpr:        onAstExpr,
	})
	out := make([]map[string]any, len(rules))
	for i, rule := range rules {
		copied := make(map[string]any, len(rule)+1)
		for k, v := range rule {
			copied[k] = v
		}
		copied["path"] = fieldPath
		out[i] = copied
	}
	return out, diagnostics
}
