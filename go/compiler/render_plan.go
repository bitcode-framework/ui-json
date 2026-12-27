package compiler

import (
	"fmt"
	"math"
	"regexp"
	"strings"

	"github.com/bitcode-framework/ui-json/go/components"
	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/form"
	"github.com/bitcode-framework/ui-json/go/jsregex"
	"github.com/bitcode-framework/ui-json/go/logic"
	"github.com/bitcode-framework/ui-json/go/profile"
	"github.com/bitcode-framework/ui-json/go/style"
	"github.com/bitcode-framework/ui-json/go/value"
)

const (
	maxPlanNodes   = 50000
	maxExprSteps   = 1000000
	maxRepeatItems = 1000
)

const astPathPattern = `^(?:values|meta|data|services|permissions|args|\$self|\$parent|\$root)(?:\.(?!(?:__proto__|constructor|prototype)(?:[.\[]|$))[A-Za-z_$][A-Za-z0-9_$]*|\[(?:[0-9]+|\$index|\$self|\$parent|\$root)\])*$`

func mustCompileJS(pattern string) *jsregex.Regex {
	re, err := jsregex.Compile(pattern)
	if err != nil {
		panic("compiler: invalid javascript regex " + pattern + ": " + err.Error())
	}
	return re
}

var (
	astPathRe      = mustCompileJS(astPathPattern)
	manualPathRoot = regexp.MustCompile(`^([A-Za-z_$][A-Za-z0-9_$]*)`)
	manualPathDot  = regexp.MustCompile(`^\.([A-Za-z_$][A-Za-z0-9_$]*)`)
	digitsOnlyRe   = regexp.MustCompile(`^[0-9]+$`)
)

var forbiddenSegments = map[string]bool{
	"__proto__":   true,
	"constructor": true,
	"prototype":   true,
}

var FLAG_NAMES = []string{"disabled", "readOnly", "required"}

type rebaseRule struct {
	marker      string
	replacement string
}

type renderContext struct {
	compiled         *CompiledDocument
	host             expressions.EvaluateHost
	logicRuntime     *logic.LogicRuntime
	profile          string
	capabilities     *profile.NormalizedProfileCapabilities
	profileManifest  any
	tokens           map[string]bool
	rawHtmlAllowlist *components.RawHtmlAllowlist
	i18nCatalog      map[string]map[string]string
	diagnostics      []expressions.Diagnostic
	nodeCount        int
	stepCount        int
	slotCounters     map[string]int
	callerFrames     map[string]renderCallerFrame
	aborted          bool
	abortDiagnostic  *expressions.Diagnostic
}

type renderLoopFrame struct {
	asName        string
	arraySegments []string
	itemSegments  []string
	index         int
	itemKey       string
}

type renderCompositeFrame struct {
	path              string
	localPath         string
	inputs            map[string]any
	callerPath        string
	callerLoopContext *form.LoopFieldPathContext
}

type renderCallerFrame struct {
	scope     *expressions.ExpressionScope
	loops     []renderLoopFrame
	composite *renderCompositeFrame
}

type renderPosition struct {
	scope     *expressions.ExpressionScope
	inherited RenderFlagSet
	rebase    []rebaseRule
	planPath  string
	loops     []renderLoopFrame
	composite *renderCompositeFrame
}

type evalOutcome struct {
	ok          bool
	value       any
	diagnostics []expressions.Diagnostic
}

func renderLoopContextOf(loops []renderLoopFrame) *form.LoopFieldPathContext {
	if len(loops) == 0 {
		return nil
	}
	frame := loops[len(loops)-1]
	if frame.arraySegments == nil || frame.itemSegments == nil {
		return nil
	}
	return &form.LoopFieldPathContext{
		ArraySegments: frame.arraySegments,
		ItemSegments:  frame.itemSegments,
		Index:         frame.index,
	}
}

func resolveCallArgPath(path string, loops []renderLoopFrame) string {
	if !strings.HasPrefix(path, "values.") {
		return path
	}
	rest := form.StripValuesRoot(path)
	if rest == "" {
		return path
	}
	loopContext := renderLoopContextOf(loops)
	if loopContext == nil {
		return path
	}
	return "values." + form.ResolveLoopFieldPath(rest, loopContext)
}

func renderLoopArraySegments(expression any, loops []renderLoopFrame) []string {
	record, ok := expression.(map[string]any)
	if !ok {
		return nil
	}
	if kind, _ := record["kind"].(string); kind != "path" {
		return nil
	}
	path, _ := record["path"].(string)
	segments := form.ParseFormPathSegments(path)
	if len(segments) == 0 {
		return nil
	}
	root := segments[0]
	var innermost *renderLoopFrame
	if len(loops) > 0 {
		innermost = &loops[len(loops)-1]
	}
	var valuesSegments []string
	switch {
	case root == "values":
		valuesSegments = segments[1:]
	case root == "args" && len(segments) >= 2:
		asName := segments[1]
		var owner *renderLoopFrame
		for i := len(loops) - 1; i >= 0; i-- {
			if loops[i].asName == asName {
				owner = &loops[i]
				break
			}
		}
		if owner == nil || owner.itemSegments == nil {
			return nil
		}
		valuesSegments = append(append([]string{}, owner.itemSegments...), segments[2:]...)
	case root == "$self":
		if innermost == nil || innermost.itemSegments == nil {
			return nil
		}
		valuesSegments = append(append([]string{}, innermost.itemSegments...), segments[1:]...)
	default:
		return nil
	}
	resolved := []string{}
	for _, segment := range valuesSegments {
		if segment == "$index" {
			if innermost == nil {
				return nil
			}
			resolved = append(resolved, itoa(innermost.index))
			continue
		}
		if segment == "$self" || segment == "$parent" || segment == "$root" || segment == "*" {
			return nil
		}
		resolved = append(resolved, segment)
	}
	if len(resolved) == 0 {
		return nil
	}
	return resolved
}

func rebaseKey(key string, rules []rebaseRule) string {
	out := key
	for _, rule := range rules {
		if strings.Contains(out, rule.marker) {
			out = strings.ReplaceAll(out, rule.marker, rule.replacement)
		}
	}
	return out
}

func renderErrorNodeFrom(key string, diagnostics []expressions.Diagnostic) *RenderErrorNode {
	cloned := make([]expressions.Diagnostic, len(diagnostics))
	for i, d := range diagnostics {
		cloned[i] = cloneDiagnostic(d)
	}
	return &RenderErrorNode{Kind: "error", Key: key, Diagnostics: cloned}
}

func limitDiagnostic(path, message string) expressions.Diagnostic {
	return expressions.MakeDiagnostic("UI_LIMIT_EXCEEDED", path, message)
}

func markAborted(ctx *renderContext, diagnostic expressions.Diagnostic) {
	ctx.aborted = true
	if ctx.abortDiagnostic == nil {
		copied := diagnostic
		ctx.abortDiagnostic = &copied
	}
}

func nextSlotKey(ctx *renderContext, name string) string {
	count := ctx.slotCounters[name] + 1
	ctx.slotCounters[name] = count
	if count == 1 {
		return "slot:" + name
	}
	return "slot:" + name + "#" + itoa(count)
}

func normalizeScope(scope *expressions.ExpressionScope) *expressions.ExpressionScope {
	provided := scope
	if provided == nil {
		provided = &expressions.ExpressionScope{}
	}
	out := *provided
	if out.Values == nil {
		out.Values = map[string]any{}
	}
	if out.Meta == nil {
		out.Meta = map[string]any{}
	}
	if out.Data == nil {
		out.Data = map[string]any{}
	}
	if out.Services == nil {
		out.Services = map[string]any{}
	}
	if out.Args == nil {
		out.Args = map[string]any{}
	}
	return &out
}

func validateInputValue(name string, decl CompiledInputDeclaration, inputValue any, path string) []expressions.Diagnostic {
	errors := []expressions.Diagnostic{}
	if decl.Required != nil && *decl.Required && inputValue == nil {
		errors = append(errors, expressions.MakeDiagnostic(
			"UI_INPUT_REQUIRED_MISSING",
			path,
			"Required input '"+name+"' is missing.",
		))
	}
	if decl.Type != nil && components.ValueTypeNameSet[*decl.Type] && *decl.Type != "any" && inputValue != nil && !components.MatchesDeclaredType(*decl.Type, inputValue) {
		errors = append(errors, expressions.MakeDiagnostic(
			"UI_INPUT_TYPE_MISMATCH",
			path,
			"Input '"+name+"' does not match declared type '"+*decl.Type+"'.",
		))
	}
	return errors
}

func sortedInputDeclarationNames(declarations map[string]CompiledInputDeclaration) []string {
	names := make([]string, 0, len(declarations))
	for name := range declarations {
		names = append(names, name)
	}
	sortStringsUTF16(names)
	return names
}

func resolveScopedInputs(declarations map[string]CompiledInputDeclaration, provided map[string]any, pathPrefix string) (map[string]any, []expressions.Diagnostic) {
	args := map[string]any{}
	for key, val := range provided {
		args[key] = val
	}
	errors := []expressions.Diagnostic{}
	if declarations == nil {
		return args, errors
	}
	for _, name := range sortedInputDeclarationNames(declarations) {
		decl := declarations[name]
		path := pathPrefix + name
		if hasOwn(provided, name) {
			inputValue := provided[name]
			errors = append(errors, validateInputValue(name, decl, inputValue, path)...)
			args[name] = inputValue
			continue
		}
		if decl.Required != nil && *decl.Required {
			errors = append(errors, expressions.MakeDiagnostic(
				"UI_INPUT_REQUIRED_MISSING",
				path,
				"Required input '"+name+"' is missing.",
			))
			args[name] = nil
			continue
		}
		if decl.HasDefault {
			inputValue := value.CloneJSON(decl.Default)
			errors = append(errors, validateInputValue(name, decl, inputValue, path)...)
			args[name] = inputValue
			continue
		}
		args[name] = nil
	}
	return args, errors
}

func sortStringsUTF16(items []string) {
	for i := 1; i < len(items); i++ {
		for j := i; j > 0 && expressions.CompareUTF16(items[j], items[j-1]) < 0; j-- {
			items[j], items[j-1] = items[j-1], items[j]
		}
	}
}

func countAst(ast any) int {
	record, ok := ast.(map[string]any)
	if !ok {
		return 1
	}
	kind, _ := record["kind"].(string)
	if kind == "literal" || kind == "path" {
		return 1
	}
	if kind == "op" || kind == "call" {
		total := 1
		if args, ok := record["args"].([]any); ok {
			for _, arg := range args {
				total += countAst(arg)
			}
		}
		return total
	}
	if kind == "if" {
		return 1 + countAst(record["test"]) + countAst(record["then"]) + countAst(record["else"])
	}
	return 1
}

func evaluateAst(ctx *renderContext, ast any, scope *expressions.ExpressionScope, path string) evalOutcome {
	steps := countAst(ast)
	if steps < 1 {
		steps = 1
	}
	ctx.stepCount += steps
	if ctx.stepCount > maxExprSteps {
		diagnostic := limitDiagnostic(path, "Expression step limit of "+itoa(maxExprSteps)+" exceeded.")
		markAborted(ctx, diagnostic)
		return evalOutcome{ok: false, diagnostics: []expressions.Diagnostic{diagnostic}}
	}
	result, err := expressions.EvaluateExpression(ast, scope, &ctx.host)
	if err != nil {
		if exprErr, ok := expressions.IsExpressionError(err); ok {
			return evalOutcome{
				ok: false,
				diagnostics: []expressions.Diagnostic{
					expressions.ExpressionErrorToDiagnostic(exprErr, &expressions.DiagnosticLiftOptions{Path: path}),
				},
			}
		}
		return evalOutcome{
			ok: false,
			diagnostics: []expressions.Diagnostic{
				expressions.MakeDiagnostic("EXPR_NODE_INVALID", path, err.Error()),
			},
		}
	}
	return evalOutcome{ok: true, value: result}
}

func jsonOutcome(input any, path string) evalOutcome {
	if input == nil {
		return evalOutcome{ok: true, value: nil}
	}
	if expressions.IsJSONValue(input) {
		return evalOutcome{ok: true, value: input}
	}
	return evalOutcome{
		ok: false,
		diagnostics: []expressions.Diagnostic{
			expressions.MakeDiagnostic("UI_SCHEMA_INVALID", path, "Evaluated value is not JSON."),
		},
	}
}

func evaluateCompiledToJSON(ctx *renderContext, compiled *value.CompiledValue, scope *expressions.ExpressionScope, path string) evalOutcome {
	if compiled == nil {
		return evalOutcome{ok: true, value: nil}
	}
	switch compiled.Kind {
	case value.KindLiteral:
		return jsonOutcome(expressions.CloneJSON(compiled.Value), path)
	case value.KindExpr:
		evaluated := evaluateAst(ctx, compiled.AST, scope, path)
		if !evaluated.ok {
			return evalOutcome{ok: false, diagnostics: evaluated.diagnostics}
		}
		return jsonOutcome(evaluated.value, path)
	case value.KindBind:
		return evalOutcome{
			ok: false,
			diagnostics: []expressions.Diagnostic{
				expressions.MakeDiagnostic("UI_BIND_INVALID", path, "Binding is only allowed as a direct prop or input value."),
			},
		}
	case value.KindArray:
		items := []any{}
		for index, item := range compiled.Items {
			if item == nil {
				continue
			}
			result := evaluateCompiledToJSON(ctx, item, scope, path+"["+itoa(index)+"]")
			if !result.ok {
				return evalOutcome{ok: false, diagnostics: result.diagnostics}
			}
			items = append(items, result.value)
		}
		return evalOutcome{ok: true, value: items}
	case value.KindObject:
		out := map[string]any{}
		for _, key := range sortedCompiledKeys(compiled.Object) {
			result := evaluateCompiledToJSON(ctx, compiled.Object[key], scope, path+"."+key)
			if !result.ok {
				return evalOutcome{ok: false, diagnostics: result.diagnostics}
			}
			out[key] = result.value
		}
		return evalOutcome{ok: true, value: out}
	}
	return evalOutcome{ok: true, value: nil}
}

func evaluateCompiledToPlanValue(ctx *renderContext, compiled *value.CompiledValue, scope *expressions.ExpressionScope, path string) evalOutcome {
	if compiled == nil {
		return evalOutcome{ok: true, value: nil}
	}
	switch compiled.Kind {
	case value.KindLiteral:
		if expressions.IsLiteralPrimitive(compiled.Value) {
			return evalOutcome{ok: true, value: compiled.Value}
		}
		return evalOutcome{ok: true, value: map[string]any{"$literal": expressions.CloneJSON(compiled.Value)}}
	case value.KindBind:
		return evalOutcome{ok: true, value: map[string]any{"$bind": compiled.Path}}
	case value.KindExpr:
		evaluated := evaluateAst(ctx, compiled.AST, scope, path)
		if !evaluated.ok {
			return evalOutcome{ok: false, diagnostics: evaluated.diagnostics}
		}
		normalized := jsonOutcome(evaluated.value, path)
		if !normalized.ok {
			return normalized
		}
		if expressions.IsLiteralPrimitive(normalized.value) {
			return normalized
		}
		return evalOutcome{ok: true, value: map[string]any{"$literal": normalized.value}}
	case value.KindArray:
		items := []any{}
		for index, item := range compiled.Items {
			if item == nil {
				continue
			}
			result := evaluateCompiledToPlanValue(ctx, item, scope, path+"["+itoa(index)+"]")
			if !result.ok {
				return evalOutcome{ok: false, diagnostics: result.diagnostics}
			}
			items = append(items, result.value)
		}
		return evalOutcome{ok: true, value: items}
	case value.KindObject:
		unsafe := false
		for key := range compiled.Object {
			if strings.HasPrefix(key, "$") || key == "kind" {
				unsafe = true
				break
			}
		}
		if unsafe {
			asJSON := evaluateCompiledToJSON(ctx, compiled, scope, path)
			if !asJSON.ok {
				return asJSON
			}
			return evalOutcome{ok: true, value: map[string]any{"$literal": asJSON.value}}
		}
		out := map[string]any{}
		for _, key := range sortedCompiledKeys(compiled.Object) {
			result := evaluateCompiledToPlanValue(ctx, compiled.Object[key], scope, path+"."+key)
			if !result.ok {
				return evalOutcome{ok: false, diagnostics: result.diagnostics}
			}
			out[key] = result.value
		}
		return evalOutcome{ok: true, value: out}
	}
	return evalOutcome{ok: true, value: nil}
}

func readManualPath(scope *expressions.ExpressionScope, path string) (any, bool) {
	rootMatch := manualPathRoot.FindStringSubmatch(path)
	if rootMatch == nil {
		return nil, false
	}
	root := rootMatch[1]
	values := scope.Values
	if values == nil {
		values = map[string]any{}
	}
	meta := scope.Meta
	if meta == nil {
		meta = map[string]any{}
	}
	data := scope.Data
	if data == nil {
		data = map[string]any{}
	}
	services := scope.Services
	if services == nil {
		services = map[string]any{}
	}
	args := scope.Args
	if args == nil {
		args = map[string]any{}
	}
	var permissions any
	if scope.Permissions != nil {
		permissions = scope.Permissions.View()
	}
	sigil := func(name string) any {
		if scope.Sigils == nil {
			return nil
		}
		return scope.Sigils[name]
	}
	roots := map[string]any{
		"values":      values,
		"meta":        meta,
		"data":        data,
		"services":    services,
		"permissions": permissions,
		"args":        args,
		"$self":       sigil("$self"),
		"$parent":     sigil("$parent"),
		"$root":       sigil("$root"),
		"$index":      sigil("$index"),
	}
	if !hasOwn(roots, root) {
		return nil, false
	}
	current := roots[root]
	rest := path[len(root):]
	for len(rest) > 0 {
		if strings.HasPrefix(rest, ".") {
			match := manualPathDot.FindStringSubmatch(rest)
			if match == nil {
				return nil, false
			}
			key := match[1]
			if forbiddenSegments[key] {
				return nil, false
			}
			record, ok := current.(map[string]any)
			if !ok {
				return nil, false
			}
			if !hasOwn(record, key) {
				return nil, false
			}
			current = record[key]
			rest = rest[len(match[0]):]
			continue
		}
		if strings.HasPrefix(rest, "[") {
			end := strings.Index(rest, "]")
			if end <= 1 {
				return nil, false
			}
			rawKey := strings.TrimSpace(rest[1:end])
			var key any
			if digitsOnlyRe.MatchString(rawKey) {
				parsed, err := parseDigits(rawKey)
				if err != nil {
					return nil, false
				}
				key = parsed
			} else if (strings.HasPrefix(rawKey, "\"") && strings.HasSuffix(rawKey, "\"") && len(rawKey) > 2) ||
				(strings.HasPrefix(rawKey, "'") && strings.HasSuffix(rawKey, "'") && len(rawKey) > 2) {
				text := rawKey[1 : len(rawKey)-1]
				if forbiddenSegments[text] {
					return nil, false
				}
				key = text
			} else if rawKey == "$index" || rawKey == "$self" || rawKey == "$parent" || rawKey == "$root" {
				sigilValue := roots[rawKey]
				switch sigilValue.(type) {
				case string:
					key = sigilValue
				case float64, float32, int, int64:
					key = sigilValue
				default:
					return nil, false
				}
			} else {
				return nil, false
			}
			if items, ok := current.([]any); ok {
				index, isNumber := toFloat(key)
				if !isNumber || index < 0 || index >= float64(len(items)) || index != float64(int(index)) {
					return nil, false
				}
				current = items[int(index)]
			} else if record, ok := current.(map[string]any); ok {
				recordKey := expressions.JSString(key)
				if forbiddenSegments[recordKey] {
					return nil, false
				}
				if !hasOwn(record, recordKey) {
					return nil, false
				}
				current = record[recordKey]
			} else {
				return nil, false
			}
			rest = rest[end+1:]
			continue
		}
		return nil, false
	}
	return current, true
}

func parseDigits(text string) (int, error) {
	total := 0
	for i := 0; i < len(text); i++ {
		ch := text[i]
		if ch < '0' || ch > '9' {
			return 0, fmt.Errorf("not digits")
		}
		total = total*10 + int(ch-'0')
	}
	return total, nil
}

func isIdentStartByte(ch byte) bool {
	return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_' || ch == '$'
}

func isIdentPartByte(ch byte) bool {
	return isIdentStartByte(ch) || (ch >= '0' && ch <= '9')
}

func replaceSimpleQuotedKeys(path string) string {
	var out strings.Builder
	i := 0
	for i < len(path) {
		if path[i] == '[' && i+2 < len(path) && (path[i+1] == '\'' || path[i+1] == '"') {
			quote := path[i+1]
			j := i + 2
			if j < len(path) && isIdentStartByte(path[j]) {
				k := j + 1
				for k < len(path) && isIdentPartByte(path[k]) {
					k++
				}
				if k+1 < len(path) && path[k] == quote && path[k+1] == ']' {
					out.WriteByte('.')
					out.WriteString(path[j:k])
					i = k + 2
					continue
				}
			}
		}
		out.WriteByte(path[i])
		i++
	}
	return out.String()
}

func readBindPathValue(ctx *renderContext, path string, scope *expressions.ExpressionScope, diagPath string) evalOutcome {
	normalized := replaceSimpleQuotedKeys(path)
	if astPathRe.MatchString(normalized) {
		ast := map[string]any{"kind": "path", "path": normalized}
		return evaluateAst(ctx, ast, scope, diagPath)
	}
	if manual, ok := readManualPath(scope, path); ok {
		return evalOutcome{ok: true, value: manual}
	}
	return evalOutcome{
		ok: false,
		diagnostics: []expressions.Diagnostic{
			expressions.MakeDiagnostic("EXPR_PATH_MISSING", diagPath, "Path "+path+" is missing."),
		},
	}
}

func evaluateCallArg(ctx *renderContext, compiled *value.CompiledValue, scope *expressions.ExpressionScope, path string) evalOutcome {
	if compiled != nil && compiled.Kind == value.KindBind {
		return readBindPathValue(ctx, compiled.Path, scope, path)
	}
	result := evaluateCompiledToJSON(ctx, compiled, scope, path)
	if !result.ok {
		return evalOutcome{ok: false, diagnostics: result.diagnostics}
	}
	return evalOutcome{ok: true, value: result.value}
}

func canonicalLoopKey(input any) (string, bool) {
	switch v := input.(type) {
	case string:
		return v, len(v) > 0
	case bool:
		if v {
			return "true", true
		}
		return "false", true
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return "", false
		}
		return expressions.FormatJSNumber(v), true
	case int:
		return expressions.FormatJSNumber(float64(v)), true
	case int64:
		return expressions.FormatJSNumber(float64(v)), true
	}
	return "", false
}

func makeLoopScope(scope *expressions.ExpressionScope, item any, index int, asName, indexName string) *expressions.ExpressionScope {
	args := map[string]any{}
	for key, val := range scope.Args {
		args[key] = val
	}
	args[asName] = item
	args[indexName] = float64(index)
	sigils := map[string]any{}
	for key, val := range scope.Sigils {
		sigils[key] = val
	}
	sigils["$self"] = item
	if parentSelf, ok := scope.Sigils["$self"]; ok {
		sigils["$parent"] = parentSelf
	} else {
		delete(sigils, "$parent")
	}
	if rootValue, ok := scope.Sigils["$root"]; ok && rootValue != nil {
		sigils["$root"] = rootValue
	} else if selfValue, ok := scope.Sigils["$self"]; ok && selfValue != nil {
		sigils["$root"] = selfValue
	} else {
		sigils["$root"] = item
	}
	sigils["$index"] = float64(index)
	out := *scope
	out.Args = args
	out.Sigils = sigils
	return &out
}

func childInheritedFlags(inherited, effective RenderFlagSet, inherits []string) RenderFlagSet {
	out := inherited
	if containsString(inherits, "disabled") {
		out.Disabled = effective.Disabled
	}
	if containsString(inherits, "readOnly") {
		out.ReadOnly = effective.ReadOnly
	}
	if containsString(inherits, "required") {
		out.Required = effective.Required
	}
	return out
}

func renderNodeList(ctx *renderContext, nodes []CompiledNode, pos renderPosition, planPathFor func(index int) string) []RenderNode {
	out := []RenderNode{}
	for index, node := range nodes {
		if node == nil {
			continue
		}
		if ctx.aborted {
			break
		}
		childPos := pos
		childPos.planPath = planPathFor(index)
		rendered := renderNode(ctx, node, childPos)
		if rendered != nil {
			out = append(out, rendered)
		}
	}
	return out
}

func renderErrorNode(_ *renderContext, node *CompiledErrorNode, pos renderPosition) RenderNode {
	key := rebaseKey(node.Key, pos.rebase)
	diagnostics := make([]expressions.Diagnostic, len(node.Diagnostics))
	for i, d := range node.Diagnostics {
		diagnostics[i] = cloneDiagnostic(d)
	}
	return &RenderErrorNode{Kind: "error", Key: key, Diagnostics: diagnostics}
}

func renderIfBranch(ctx *renderContext, nodes []CompiledNode, pos renderPosition, baseKey string) RenderNode {
	rendered := renderNodeList(ctx, nodes, pos, func(index int) string {
		if len(nodes) == 1 {
			return pos.planPath
		}
		return pos.planPath + ".children[" + itoa(index) + "]"
	})
	if len(rendered) == 0 {
		return nil
	}
	if len(rendered) == 1 {
		return rendered[0]
	}
	wrapperKey := baseKey
	first := rendered[0]
	if first != nil {
		firstKey := first.NodeKey()
		childPath := ""
		if colon := strings.Index(firstKey, ":"); colon >= 0 {
			childPath = firstKey[colon+1:]
		}
		ifPath := baseKey
		if colon := strings.Index(baseKey, ":"); colon >= 0 {
			ifPath = baseKey[colon+1:]
		}
		if strings.HasPrefix(childPath, ifPath+".") {
			ordinalSegment := strings.SplitN(childPath[len(ifPath)+1:], ".", 2)[0]
			if ordinalSegment != "" {
				wrapperKey = "fragment:" + ifPath + "." + ordinalSegment
			}
		}
	}
	return &RenderFragmentNode{Kind: "fragment", Key: wrapperKey, Children: rendered}
}

func renderIf(ctx *renderContext, node *CompiledIfNode, pos renderPosition) RenderNode {
	key := rebaseKey(node.Key, pos.rebase)
	baseSource := "root"
	if node.SourcePath != nil {
		baseSource = *node.SourcePath
	}
	for index, branch := range node.Branches {
		conditionPath := baseSource + ".$if"
		if index > 0 {
			conditionPath = baseSource + ".elif[" + itoa(index-1) + "].when"
		}
		condition := evaluateAst(ctx, branch.When, pos.scope, conditionPath)
		if !condition.ok {
			return renderErrorNodeFrom(key, condition.diagnostics)
		}
		flag, isBool := condition.value.(bool)
		if !isBool {
			return renderErrorNodeFrom(key, []expressions.Diagnostic{
				expressions.MakeDiagnostic("UI_CONDITION_NOT_BOOLEAN", conditionPath, "$if condition must evaluate to a boolean."),
			})
		}
		if flag {
			return renderIfBranch(ctx, branch.Then, pos, key)
		}
	}
	if node.HasElse {
		return renderIfBranch(ctx, node.Else, pos, key)
	}
	return nil
}

func renderFor(ctx *renderContext, node *CompiledForNode, pos renderPosition) RenderNode {
	key := rebaseKey(node.Key, pos.rebase)
	repeatPath := key
	if colon := strings.Index(key, ":"); colon >= 0 {
		repeatPath = key[colon+1:]
	}
	baseSource := "root"
	if node.SourcePath != nil {
		baseSource = *node.SourcePath
	}
	itemsOutcome := evaluateAst(ctx, node.Items, pos.scope, baseSource+".$for.items")
	if !itemsOutcome.ok {
		return renderErrorNodeFrom(key, itemsOutcome.diagnostics)
	}
	sourceItems, ok := itemsOutcome.value.([]any)
	if !ok {
		return renderErrorNodeFrom(key, []expressions.Diagnostic{
			expressions.MakeDiagnostic("UI_FOR_ITEMS_NOT_ARRAY", baseSource+".$for.items", "$for items must evaluate to an array."),
		})
	}
	if len(sourceItems) > maxRepeatItems {
		diagnostic := limitDiagnostic(baseSource+".$for.items", "$for supports at most "+itoa(maxRepeatItems)+" items.")
		markAborted(ctx, diagnostic)
		return renderErrorNodeFrom(key, []expressions.Diagnostic{diagnostic})
	}
	type retainedItem struct {
		index     int
		loopScope *expressions.ExpressionScope
	}
	retained := []retainedItem{}
	for index, item := range sourceItems {
		if ctx.aborted {
			break
		}
		loopScope := makeLoopScope(pos.scope, item, index, node.As, node.Index)
		if node.HasWhere {
			whereOutcome := evaluateAst(ctx, node.Where, loopScope, baseSource+".$for.where")
			if !whereOutcome.ok {
				return renderErrorNodeFrom(key, whereOutcome.diagnostics)
			}
			flag, isBool := whereOutcome.value.(bool)
			if !isBool {
				return renderErrorNodeFrom(key, []expressions.Diagnostic{
					expressions.MakeDiagnostic("UI_FOR_WHERE_NOT_BOOLEAN", baseSource+".$for.where", "$for where must evaluate to a boolean."),
				})
			}
			if !flag {
				continue
			}
		}
		if len(retained) >= maxRepeatItems {
			diagnostic := limitDiagnostic(baseSource+".$for.items", "$for supports at most "+itoa(maxRepeatItems)+" items.")
			markAborted(ctx, diagnostic)
			return renderErrorNodeFrom(key, []expressions.Diagnostic{diagnostic})
		}
		retained = append(retained, retainedItem{index: index, loopScope: loopScope})
	}
	renderedItems := []RenderRepeatItem{}
	seenKeys := map[string]bool{}
	arraySegments := renderLoopArraySegments(node.Items, pos.loops)
	for _, entry := range retained {
		if ctx.aborted {
			break
		}
		keyOutcome := evaluateAst(ctx, node.ItemKey, entry.loopScope, baseSource+".$for.key")
		if !keyOutcome.ok {
			return renderErrorNodeFrom(key, keyOutcome.diagnostics)
		}
		canonical, valid := canonicalLoopKey(keyOutcome.value)
		if !valid {
			return renderErrorNodeFrom(key, []expressions.Diagnostic{
				expressions.MakeDiagnostic("UI_FOR_KEY_INVALID", baseSource+".$for.key", "$for key must resolve to a non-empty string or finite number."),
			})
		}
		if seenKeys[canonical] {
			return renderErrorNodeFrom(key, []expressions.Diagnostic{
				expressions.MakeDiagnostic("UI_FOR_KEY_DUPLICATE", baseSource+".$for.key", "Duplicate $for item key '"+canonical+"'."),
			})
		}
		seenKeys[canonical] = true
		itemOrdinal := len(renderedItems)
		itemNodePath := pos.planPath + ".items[" + itoa(itemOrdinal) + "].node"
		itemRules := append([]rebaseRule{}, pos.rebase...)
		itemRules = append(itemRules, rebaseRule{marker: node.Frame, replacement: repeatPath + "." + itoa(entry.index)})
		var itemSegments []string
		if arraySegments != nil {
			itemSegments = append(append([]string{}, arraySegments...), itoa(entry.index))
		}
		loopFrame := renderLoopFrame{
			asName:        node.As,
			arraySegments: arraySegments,
			itemSegments:  itemSegments,
			index:         entry.index,
			itemKey:       canonical,
		}
		nextLoops := append(append([]renderLoopFrame{}, pos.loops...), loopFrame)
		bodyPos := pos
		bodyPos.scope = entry.loopScope
		bodyPos.rebase = itemRules
		bodyPos.loops = nextLoops
		body := renderNodeList(ctx, node.Children, bodyPos, func(index int) string {
			if len(node.Children) == 1 {
				return itemNodePath
			}
			return itemNodePath + ".children[" + itoa(index) + "]"
		})
		if len(body) == 0 {
			continue
		}
		var itemNode RenderNode
		if len(body) == 1 {
			itemNode = body[0]
		} else {
			itemNode = &RenderFragmentNode{
				Kind:     "fragment",
				Key:      "fragment:" + repeatPath + "." + itoa(entry.index),
				Children: body,
			}
		}
		renderedItems = append(renderedItems, RenderRepeatItem{Key: canonical, Index: entry.index, Node: itemNode})
	}
	var emptyNodes []RenderNode
	if len(renderedItems) == 0 && node.HasEmpty && !ctx.aborted {
		emptyRules := append([]rebaseRule{}, pos.rebase...)
		emptyRules = append(emptyRules, rebaseRule{marker: node.Frame, replacement: repeatPath})
		emptyPos := pos
		emptyPos.rebase = emptyRules
		rendered := renderNodeList(ctx, node.Empty, emptyPos, func(index int) string {
			return pos.planPath + ".empty[" + itoa(index) + "]"
		})
		if len(rendered) > 0 {
			emptyNodes = rendered
		}
	}
	return &RenderRepeatNode{Kind: "repeat", Key: key, Items: renderedItems, Empty: emptyNodes}
}

func shadowArgs(base *expressions.ExpressionScope, argsMap map[string]any) *expressions.ExpressionScope {
	out := *base
	args := map[string]any{}
	for key, val := range argsMap {
		args[key] = val
	}
	out.Args = args
	return &out
}

func renderSlot(ctx *renderContext, node *CompiledSlotNode, pos renderPosition) RenderNode {
	baseSource := "root"
	if node.SourcePath != nil {
		baseSource = *node.SourcePath
	}
	slotKey := nextSlotKey(ctx, node.Name)
	argsMap := map[string]any{}
	if node.Accept != nil {
		for _, argName := range sortedAcceptNames(node.Accept) {
			decl := node.Accept[argName]
			if decl.HasDefault {
				argsMap[argName] = value.CloneJSON(decl.Default)
			}
		}
	}
	if node.Args != nil {
		for _, argName := range sortedCompiledKeys(node.Args) {
			result := evaluateCompiledToJSON(ctx, node.Args[argName], pos.scope, baseSource+".args."+argName)
			if !result.ok {
				return renderErrorNodeFrom(slotKey, result.diagnostics)
			}
			argsMap[argName] = result.value
		}
	}
	hasArgs := len(argsMap) > 0

	var fallbackRendered []RenderNode
	if node.Fallback != nil {
		fallbackPos := pos
		fallbackPos.scope = shadowArgs(pos.scope, argsMap)
		fallbackRendered = renderNodeList(ctx, node.Fallback, fallbackPos, func(index int) string {
			return pos.planPath + ".fallback[" + itoa(index) + "]"
		})
	}

	callerPresent := len(node.CallChildren) > 0
	var callerRendered []RenderNode
	if callerPresent {
		var saved *renderCallerFrame
		if node.CallOwner != nil {
			ownerKey := rebaseKey(*node.CallOwner, pos.rebase)
			if frame, ok := ctx.callerFrames[ownerKey]; ok {
				copied := frame
				saved = &copied
			}
		}
		callerScope := pos.scope
		callerLoops := pos.loops
		callerComposite := pos.composite
		if saved != nil {
			callerScope = saved.scope
			callerLoops = saved.loops
			callerComposite = saved.composite
		}
		callerPos := pos
		callerPos.scope = shadowArgs(callerScope, argsMap)
		callerPos.loops = callerLoops
		callerPos.composite = callerComposite
		callerRendered = renderNodeList(ctx, node.CallChildren, callerPos, func(index int) string {
			return pos.planPath + ".children[" + itoa(index) + "]"
		})
	}

	var childrenNodes []RenderNode
	if callerPresent {
		childrenNodes = callerRendered
	} else {
		childrenNodes = fallbackRendered
	}
	if node.Required && len(childrenNodes) == 0 {
		return renderErrorNodeFrom(slotKey, []expressions.Diagnostic{
			expressions.MakeDiagnostic("UI_SLOT_MISSING", baseSource+".$slot", "Required slot '"+node.Name+"' has no content."),
		})
	}
	out := &RenderSlotNode{Kind: "slot", Key: slotKey, Name: node.Name}
	if len(childrenNodes) > 0 {
		out.Children = childrenNodes
	}
	if hasArgs {
		out.Args = argsMap
	}
	if callerPresent && len(fallbackRendered) > 0 {
		out.Fallback = fallbackRendered
	}
	return out
}

func sortedAcceptNames(accept map[string]CompiledSlotAcceptArg) []string {
	names := make([]string, 0, len(accept))
	for name := range accept {
		names = append(names, name)
	}
	sortStringsUTF16(names)
	return names
}

func renderFragment(ctx *renderContext, node *CompiledFragmentNode, pos renderPosition) RenderNode {
	key := rebaseKey(node.Key, pos.rebase)
	children := renderNodeList(ctx, node.Children, pos, func(index int) string {
		return pos.planPath + ".children[" + itoa(index) + "]"
	})
	if len(children) == 0 {
		return nil
	}
	return &RenderFragmentNode{Kind: "fragment", Key: key, Children: children}
}

func checkEffectDescriptors(tree any, path string, ctx *renderContext, errors *[]expressions.Diagnostic) {
	if items, ok := tree.([]any); ok {
		for index, item := range items {
			checkEffectDescriptors(item, path+"["+itoa(index)+"]", ctx, errors)
		}
		return
	}
	record, ok := tree.(map[string]any)
	if !ok {
		return
	}
	effectType, ok := record["type"].(string)
	if !ok || !profile.EffectTypeSet[effectType] {
		return
	}
	if !profile.ProfileSupportsEffect(ctx.capabilities, effectType) {
		*errors = append(*errors, expressions.MakeDiagnostic(
			"PROFILE_EFFECT_UNSUPPORTED",
			path,
			"Profile '"+ctx.profile+"' does not support '"+effectType+"' effects.",
		))
	}
	if effectType == "measure" {
		if hasOwn(record, "onResult") {
			checkEffectDescriptors(record["onResult"], path+".onResult", ctx, errors)
		}
		if hasOwn(record, "onError") {
			checkEffectDescriptors(record["onError"], path+".onError", ctx, errors)
		}
	}
}

func checkActionDescriptors(tree any, path string, ctx *renderContext, errors *[]expressions.Diagnostic) {
	if items, ok := tree.([]any); ok {
		for index, item := range items {
			checkActionDescriptors(item, path+"["+itoa(index)+"]", ctx, errors)
		}
		return
	}
	record, ok := tree.(map[string]any)
	if !ok {
		return
	}
	if hasOwn(record, "if") && hasOwn(record, "then") && !hasOwn(record, "type") {
		checkActionDescriptors(record["then"], path+".then", ctx, errors)
		if branches, ok := record["elif"].([]any); ok {
			for index, branchRaw := range branches {
				if branch, ok := branchRaw.(map[string]any); ok {
					checkActionDescriptors(branch["then"], path+".elif["+itoa(index)+"].then", ctx, errors)
				}
			}
		}
		if hasOwn(record, "else") {
			checkActionDescriptors(record["else"], path+".else", ctx, errors)
		}
		return
	}
	actionType, ok := record["type"].(string)
	if !ok || !profile.ActionTypeSet[actionType] {
		return
	}
	check := profile.ProfileSupportsAction(ctx.capabilities, actionType)
	if !check.OK {
		*errors = append(*errors, expressions.MakeDiagnostic(
			check.Code,
			path,
			"Profile '"+ctx.profile+"' does not support '"+actionType+"' actions.",
		))
	}
	for _, hook := range []string{"onStart", "onSuccess", "onError", "onSettled"} {
		if hasOwn(record, hook) {
			checkEffectDescriptors(record[hook], path+"."+hook, ctx, errors)
		}
	}
	if actionType == "local" {
		if effects, ok := record["effects"].([]any); ok {
			checkEffectDescriptors(effects, path+".effects", ctx, errors)
		}
	}
}

func collectI18nWarnings(
	ctx *renderContext,
	_ *CompiledComponentNode,
	evaluatedProps map[string]any,
	bindProps map[string]bool,
	planA11y map[string]any,
	scope *expressions.ExpressionScope,
	planPath string,
) {
	if ctx.i18nCatalog == nil {
		return
	}
	locale := ctx.host.Locale
	if locale == "" {
		if metaLocale, ok := scope.Meta["locale"].(string); ok {
			locale = metaLocale
		}
	}
	if locale == "" {
		locale = "en"
	}
	catalog := ctx.i18nCatalog[locale]
	if catalog == nil {
		catalog = ctx.i18nCatalog["en"]
	}
	if catalog == nil {
		catalog = map[string]string{}
	}
	warn := func(key, path string) {
		if hasOwn(catalog, key) {
			return
		}
		ctx.diagnostics = append(ctx.diagnostics, expressions.Diagnostic{
			Code:     "UI_I18N_KEY_MISSING",
			Message:  "Key " + key + " is missing from the locale catalog.",
			Severity: "warning",
			Source:   "runtime",
			Path:     path,
		})
	}
	for _, propName := range sortedStringMapKeys(evaluatedProps) {
		if !strings.HasSuffix(propName, "Key") || bindProps[propName] {
			continue
		}
		if text, ok := evaluatedProps[propName].(string); ok && len(text) > 0 {
			warn(text, planPath+".props."+propName)
		}
	}
	if planA11y != nil {
		if labelKey, ok := planA11y["labelKey"].(string); ok && len(labelKey) > 0 {
			warn(labelKey, planPath+".a11y.labelKey")
		}
		if descriptionKey, ok := planA11y["descriptionKey"].(string); ok && len(descriptionKey) > 0 {
			warn(descriptionKey, planPath+".a11y.descriptionKey")
		}
	}
}

func sortedStringMapKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sortStringsUTF16(keys)
	return keys
}

func evaluateA11y(ctx *renderContext, a11y *CompiledA11y, scope *expressions.ExpressionScope, baseSource string) (map[string]any, bool, []expressions.Diagnostic) {
	out := map[string]any{}
	if a11y.LabelKey != nil {
		out["labelKey"] = *a11y.LabelKey
	}
	if a11y.DescriptionKey != nil {
		out["descriptionKey"] = *a11y.DescriptionKey
	}
	if a11y.Role != nil {
		out["role"] = *a11y.Role
	}
	if a11y.HeadingLevel != nil {
		out["headingLevel"] = *a11y.HeadingLevel
	}
	if a11y.LabelParams != nil {
		params := map[string]any{}
		for _, key := range sortedCompiledKeys(a11y.LabelParams) {
			result := evaluateCompiledToPlanValue(ctx, a11y.LabelParams[key], scope, baseSource+".a11y.labelParams."+key)
			if !result.ok {
				return nil, false, result.diagnostics
			}
			params[key] = result.value
		}
		if len(params) > 0 {
			out["labelParams"] = params
		}
	}
	if a11y.DescriptionParams != nil {
		params := map[string]any{}
		for _, key := range sortedCompiledKeys(a11y.DescriptionParams) {
			result := evaluateCompiledToPlanValue(ctx, a11y.DescriptionParams[key], scope, baseSource+".a11y.descriptionParams."+key)
			if !result.ok {
				return nil, false, result.diagnostics
			}
			params[key] = result.value
		}
		if len(params) > 0 {
			out["descriptionParams"] = params
		}
	}
	if len(out) == 0 {
		return nil, true, nil
	}
	return out, true, nil
}

func resolvePlanFieldPath(node *CompiledComponentNode, evaluatedProps map[string]any, pos renderPosition) *string {
	loopContext := renderLoopContextOf(pos.loops)
	composite := pos.composite
	localPath := func(raw string) *string {
		resolved := form.ResolveLoopFieldPath(raw, loopContext)
		path := resolved
		if composite != nil {
			path = form.JoinValuesPath(composite.path, resolved)
		}
		if hasForbiddenSegment(path) {
			return nil
		}
		return &path
	}
	outerPath := func(path string) *string {
		if !strings.HasPrefix(path, "values.") {
			return nil
		}
		rest := form.StripValuesRoot(path)
		if rest == "" {
			return nil
		}
		var effectiveLoop *form.LoopFieldPathContext
		if composite != nil {
			effectiveLoop = composite.callerLoopContext
		} else {
			effectiveLoop = loopContext
		}
		rest = form.ResolveLoopFieldPath(rest, effectiveLoop)
		if composite == nil {
			if hasForbiddenSegment(rest) {
				return nil
			}
			return &rest
		}
		resolved := rest
		if composite.callerPath != "" {
			resolved = form.JoinValuesPath(composite.callerPath, rest)
		}
		if hasForbiddenSegment(resolved) {
			return nil
		}
		return &resolved
	}
	inputName := func(path string) *string {
		if composite == nil || !strings.HasPrefix(path, "args.") {
			return nil
		}
		input := path[len("args."):]
		if !inputNameRE.MatchString(input) {
			return nil
		}
		inputValue := composite.inputs[input]
		if text, ok := inputValue.(string); ok && text != "" {
			return &text
		}
		return nil
	}
	if name, ok := evaluatedProps["name"].(string); ok && name != "" {
		return localPath(name)
	}
	if !hasOwn(evaluatedProps, "name") {
		for _, binding := range node.Bindings {
			if binding.Prop != "name" {
				continue
			}
			if composite != nil {
				if binding.Kind == "forward" && strings.HasPrefix(binding.Path, "values.") {
					return outerPath(binding.Path)
				}
				if fromInput := inputName(binding.Path); fromInput != nil {
					return localPath(*fromInput)
				}
				if strings.HasPrefix(binding.Path, "args.") {
					inputValue := composite.inputs[binding.Path[len("args."):]]
					if text, ok := inputValue.(string); ok && text != "" {
						return localPath(text)
					}
					return nil
				}
				local := form.StripValuesRoot(binding.Path)
				if local != "" {
					return localPath(local)
				}
				return nil
			}
			path := form.StripValuesRoot(binding.Path)
			if path != "" {
				resolved := form.ResolveLoopFieldPath(path, loopContext)
				return &resolved
			}
			break
		}
	}
	return nil
}

func rawHtmlDescriptorToMap(descriptor *components.SanitizedRawHtml) map[string]any {
	if descriptor == nil {
		return nil
	}
	mode := descriptor.Mode
	if mode == "" {
		mode = "html"
	}
	switch mode {
	case "asset":
		asset := ""
		if descriptor.Asset != nil {
			asset = *descriptor.Asset
		}
		return map[string]any{"mode": "asset", "asset": asset}
	case "src":
		src := ""
		if descriptor.Src != nil {
			src = *descriptor.Src
		}
		return map[string]any{"mode": "src", "src": src}
	default:
		tags := make([]any, len(descriptor.AllowedTags))
		for i, tag := range descriptor.AllowedTags {
			tags[i] = tag
		}
		attrs := make([]any, len(descriptor.AllowedAttributes))
		for i, attr := range descriptor.AllowedAttributes {
			attrs[i] = attr
		}
		return map[string]any{
			"mode":              "html",
			"html":              descriptor.HTML,
			"allowedTags":       tags,
			"allowedAttributes": attrs,
		}
	}
}

func renderComponent(ctx *renderContext, node *CompiledComponentNode, pos renderPosition) RenderNode {
	key := rebaseKey(node.Key, pos.rebase)
	baseSource := "root"
	if node.SourcePath != nil {
		baseSource = *node.SourcePath
	}

	if node.Type == "ui/raw-html" && !profile.ProfileSupportsRawHtml(ctx.capabilities) {
		return renderErrorNodeFrom(key, []expressions.Diagnostic{
			expressions.MakeDiagnostic(
				"PROFILE_RAWHTML_UNSUPPORTED",
				baseSource+".type",
				"Profile '"+ctx.profile+"' does not support ui/raw-html.",
			),
		})
	}
	if node.Type == "ui/dialog" && !profile.ProfileSupportsOverlay(ctx.capabilities) {
		return renderErrorNodeFrom(key, []expressions.Diagnostic{
			expressions.MakeDiagnostic(
				"PROFILE_OVERLAY_UNSUPPORTED",
				baseSource+".type",
				"Profile '"+ctx.profile+"' does not support overlays.",
			),
		})
	}
	if !containsString(node.Profiles, ctx.profile) {
		return renderErrorNodeFrom(key, []expressions.Diagnostic{
			expressions.MakeDiagnostic(
				"UI_TYPE_UNSUPPORTED_PROFILE",
				baseSource+".type",
				"Component type '"+node.Type+"' is not supported by profile '"+ctx.profile+"'.",
			),
		})
	}
	listed, hasAllowlist := profile.ProfileComponentListed(ctx.capabilities, node.Type)
	if hasAllowlist && !listed {
		return renderErrorNodeFrom(key, []expressions.Diagnostic{
			expressions.MakeDiagnostic(
				"UI_TYPE_UNSUPPORTED_PROFILE",
				baseSource+".type",
				"Component type '"+node.Type+"' is not listed by profile '"+ctx.profile+"'.",
			),
		})
	}

	evaluatedProps := map[string]any{}
	bindProps := map[string]bool{}
	for _, propName := range sortedCompiledKeys(node.Props) {
		compiledValue := node.Props[propName]
		if compiledValue != nil && compiledValue.Kind == value.KindBind {
			bindProps[propName] = true
			continue
		}
		result := evaluateCompiledToJSON(ctx, compiledValue, pos.scope, baseSource+".props."+propName)
		if !result.ok {
			return renderErrorNodeFrom(key, result.diagnostics)
		}
		evaluatedProps[propName] = result.value
	}

	disabledProp, _ := evaluatedProps["disabled"].(bool)
	readOnlyProp, _ := evaluatedProps["readOnly"].(bool)
	requiredProp, _ := evaluatedProps["required"].(bool)
	ownFlags := RenderFlagSet{
		Disabled: boolOr(bindProps["disabled"], disabledProp, node.Flags.Disabled),
		ReadOnly: boolOr(bindProps["readOnly"], readOnlyProp, node.Flags.ReadOnly),
		Required: boolOr(bindProps["required"], requiredProp, node.Flags.Required),
	}
	effectiveFlags := RenderFlagSet{
		Disabled: ownFlags.Disabled || pos.inherited.Disabled,
		ReadOnly: ownFlags.ReadOnly || pos.inherited.ReadOnly,
		Required: ownFlags.Required || pos.inherited.Required,
	}
	nextInherited := childInheritedFlags(pos.inherited, effectiveFlags, node.Inherits)

	planProps := map[string]any{}
	for _, propName := range sortedStringMapKeys(evaluatedProps) {
		if bindProps[propName] {
			continue
		}
		if propName == "className" {
			continue
		}
		if node.Type == "ui/raw-html" && (propName == "html" || propName == "asset" || propName == "src") {
			continue
		}
		planProps[propName] = evaluatedProps[propName]
	}

	var bindings map[string]map[string]any
	if len(node.Bindings) > 0 {
		bindings = map[string]map[string]any{}
		localLoopContext := renderLoopContextOf(pos.loops)
		for _, binding := range node.Bindings {
			bindingPath := binding.Path
			if pos.composite != nil {
				if binding.Kind == "bind" && strings.HasPrefix(bindingPath, "values.") {
					rest := form.ResolveLoopFieldPath(form.StripValuesRoot(bindingPath), localLoopContext)
					bindingPath = "values." + form.JoinValuesPath(pos.composite.path, rest)
				} else if binding.Kind == "forward" {
					if strings.HasPrefix(bindingPath, "values.") {
						rest := form.ResolveLoopFieldPath(form.StripValuesRoot(bindingPath), pos.composite.callerLoopContext)
						joined := rest
						if pos.composite.callerPath != "" {
							joined = form.JoinValuesPath(pos.composite.callerPath, rest)
						}
						bindingPath = "values." + joined
					} else if binding.Prop == "name" && strings.HasPrefix(bindingPath, "args.") {
						if fieldPath := resolvePlanFieldPath(node, evaluatedProps, pos); fieldPath != nil {
							bindingPath = "values." + *fieldPath
						}
					}
				}
			}
			bindings[binding.Prop] = map[string]any{
				"path":  bindingPath,
				"kind":  binding.Kind,
				"owner": rebaseKey(binding.Owner, pos.rebase),
			}
		}
	}

	var planA11y map[string]any
	if node.A11y != nil {
		a11yValue, ok, diagnostics := evaluateA11y(ctx, node.A11y, pos.scope, baseSource)
		if !ok {
			return renderErrorNodeFrom(key, diagnostics)
		}
		planA11y = a11yValue
	}

	var planStyle map[string]any
	if node.Style != nil {
		rawStyle := map[string]any{}
		if base, ok := node.Style["base"].(map[string]any); ok {
			for k, v := range base {
				rawStyle[k] = v
			}
		}
		for _, styleKey := range []string{"states", "breakpoints", "containerBreakpoints", "container", "transition", "animation"} {
			if styleValue, ok := node.Style[styleKey]; ok && styleValue != nil {
				rawStyle[styleKey] = styleValue
			}
		}
		resolved := style.ResolveStyle(style.ResolveStyleInput{
			Style:    rawStyle,
			HasStyle: true,
			Profile:  &ctx.profile,
			Manifest: ctx.profileManifest,
			Tokens:   ctx.tokens,
			Scope:    pos.scope,
			Path:     baseSource,
		})
		if len(resolved.Diagnostics) > 0 {
			errorsList := []expressions.Diagnostic{}
			for _, diagnostic := range resolved.Diagnostics {
				if diagnostic.Severity == "error" {
					errorsList = append(errorsList, diagnostic)
				}
			}
			if len(errorsList) > 0 {
				return renderErrorNodeFrom(key, errorsList)
			}
			for _, diagnostic := range resolved.Diagnostics {
				ctx.diagnostics = append(ctx.diagnostics, cloneDiagnostic(diagnostic))
			}
		}
		if resolved.Style != nil {
			planStyle = resolved.Style
		}
	}

	var rawHtml map[string]any
	if node.Type == "ui/raw-html" {
		if node.RawHtml != nil {
			rawHtml = rawHtmlDescriptorToMap(node.RawHtml)
		} else {
			htmlValue := evaluatedProps["html"]
			if htmlText, ok := htmlValue.(string); ok {
				sanitized := components.SanitizeRawHtml(htmlText, &components.SanitizeOptions{
					Allowlist: ctx.rawHtmlAllowlist,
					Path:      baseSource + ".props.html",
					HasPath:   true,
					Mode:      "html",
				})
				if !sanitized.OK {
					return renderErrorNodeFrom(key, sanitized.Diagnostics)
				}
				if sanitized.Descriptor != nil {
					rawHtml = rawHtmlDescriptorToMap(sanitized.Descriptor)
				}
			} else {
				return renderErrorNodeFrom(key, []expressions.Diagnostic{
					expressions.MakeDiagnostic(
						"UI_RAWHTML_INVALID",
						baseSource+".props.html",
						"Raw HTML html must evaluate to a string.",
					),
				})
			}
		}
	}

	var planEvents map[string]any
	if len(node.Events) > 0 {
		planEvents = map[string]any{}
		eventErrors := []expressions.Diagnostic{}
		for _, trigger := range sortedStringMapKeys(node.Events) {
			planDescriptor := DescriptorToPlan(node.Events[trigger])
			planEvents[trigger] = planDescriptor
			checkActionDescriptors(planDescriptor, baseSource+".events."+trigger, ctx, &eventErrors)
		}
		if len(eventErrors) > 0 {
			return renderErrorNodeFrom(key, eventErrors)
		}
	}

	var resolvedValidationRules []map[string]any
	hasValidation := false
	if len(node.ValidationRules) > 0 {
		hasValidation = true
		if pos.composite != nil {
			loopContext := renderLoopContextOf(pos.loops)
			resolvedValidationRules = []map[string]any{}
			for _, rule := range node.ValidationRules {
				rawPath, _ := rule["path"].(string)
				localPath := rawPath
				if node.Type != "ui/form" {
					localPath = form.ResolveLoopFieldPath(rawPath, loopContext)
				}
				path := form.JoinValuesPath(pos.composite.path, localPath)
				if hasForbiddenSegment(path) {
					continue
				}
				entry, _ := value.CloneJSON(rule).(map[string]any)
				if entry == nil {
					entry = map[string]any{}
				}
				entry["path"] = path
				resolvedValidationRules = append(resolvedValidationRules, entry)
			}
		} else {
			resolvedValidationRules = []map[string]any{}
			for _, rule := range node.ValidationRules {
				if rawPath, ok := rule["path"].(string); ok && hasForbiddenSegment(rawPath) {
					continue
				}
				entry, _ := value.CloneJSON(rule).(map[string]any)
				if entry == nil {
					entry = map[string]any{}
				}
				resolvedValidationRules = append(resolvedValidationRules, entry)
			}
		}
	}
	if len(node.FieldRules) > 0 {
		fieldPath := resolvePlanFieldPath(node, evaluatedProps, pos)
		if fieldPath != nil {
			hasValidation = true
			for _, rule := range node.FieldRules {
				entry, _ := value.CloneJSON(rule).(map[string]any)
				if entry == nil {
					entry = map[string]any{}
				}
				merged := map[string]any{"path": *fieldPath}
				for k, v := range entry {
					merged[k] = v
				}
				resolvedValidationRules = append(resolvedValidationRules, merged)
			}
		}
	}

	collectI18nWarnings(ctx, node, evaluatedProps, bindProps, planA11y, pos.scope, pos.planPath)

	var children []RenderNode
	if node.Boundary {
		rawInputs := map[string]any{}
		for _, inputName := range sortedCompiledKeys(node.CallArgs) {
			callArg := node.CallArgs[inputName]
			effectiveCallArg := callArg
			if callArg != nil && callArg.Kind == value.KindBind {
				effectiveCallArg = &value.CompiledValue{Kind: value.KindBind, Path: resolveCallArgPath(callArg.Path, pos.loops)}
			}
			result := evaluateCallArg(ctx, effectiveCallArg, pos.scope, baseSource+".props."+inputName)
			if !result.ok {
				return renderErrorNodeFrom(key, result.diagnostics)
			}
			rawInputs[inputName] = result.value
		}
		inputs, inputErrors := resolveScopedInputs(node.CallInputs, rawInputs, baseSource+".props.")
		if len(inputErrors) > 0 {
			return renderErrorNodeFrom(key, inputErrors)
		}
		stateValues := map[string]any{}
		if node.ExpansionState != nil {
			initScope := &expressions.ExpressionScope{Args: inputs}
			for _, stateKey := range sortedCompiledKeys(node.ExpansionState) {
				result := evaluateCompiledToJSON(ctx, node.ExpansionState[stateKey], initScope, "state."+stateKey)
				if !result.ok {
					return renderErrorNodeFrom(key, result.diagnostics)
				}
				stateValues[stateKey] = result.value
			}
		}
		itemKeys := make([]string, len(pos.loops))
		for i, loop := range pos.loops {
			itemKeys[i] = loop.itemKey
		}
		nodeRecord := map[string]any{"key": node.Key, "type": node.Type}
		if node.ID != nil {
			nodeRecord["id"] = *node.ID
		}
		localPath := form.CompositeInstancePath(nodeRecord, itemKeys)
		callerPath := ""
		if pos.composite != nil {
			callerPath = pos.composite.path
		}
		fullPath := form.JoinValuesPath(callerPath, localPath)
		existingLocal := form.ReadValuesAtPath(pos.scope.Values, localPath)
		localValues := map[string]any{}
		for stateKey, stateValue := range stateValues {
			localValues[stateKey] = stateValue
		}
		if existing, ok := existingLocal.(map[string]any); ok {
			for k, v := range existing {
				localValues[k] = v
			}
		}
		composite := &renderCompositeFrame{
			path:              fullPath,
			localPath:         localPath,
			inputs:            inputs,
			callerPath:        callerPath,
			callerLoopContext: renderLoopContextOf(pos.loops),
		}
		compositeScope := &expressions.ExpressionScope{
			Values:      localValues,
			Meta:        pos.scope.Meta,
			Data:        pos.scope.Data,
			Services:    pos.scope.Services,
			Permissions: pos.scope.Permissions,
			Args:        inputs,
		}
		if compositeScope.Meta == nil {
			compositeScope.Meta = map[string]any{}
		}
		if compositeScope.Data == nil {
			compositeScope.Data = map[string]any{}
		}
		if compositeScope.Services == nil {
			compositeScope.Services = map[string]any{}
		}
		ctx.callerFrames[key] = renderCallerFrame{scope: pos.scope, loops: pos.loops, composite: pos.composite}
		childPos := pos
		childPos.scope = compositeScope
		childPos.composite = composite
		childPos.loops = nil
		childPos.inherited = nextInherited
		children = renderNodeList(ctx, node.Children, childPos, func(index int) string {
			return pos.planPath + ".children[" + itoa(index) + "]"
		})
	} else {
		childPos := pos
		childPos.inherited = nextInherited
		children = renderNodeList(ctx, node.Children, childPos, func(index int) string {
			return pos.planPath + ".children[" + itoa(index) + "]"
		})
		for _, slotName := range sortedSlotKeys(node.Slots) {
			slot := node.Slots[slotName]
			childOrdinal := len(children)
			childBase := pos.planPath + ".children[" + itoa(childOrdinal) + "]"
			if ctx.aborted {
				break
			}
			slotPos := pos
			slotPos.inherited = nextInherited
			slotChildren := renderNodeList(ctx, slot.Children, slotPos, func(index int) string {
				return childBase + ".children[" + itoa(index) + "]"
			})
			if len(slotChildren) == 0 {
				continue
			}
			children = append(children, &RenderSlotNode{
				Kind:     "slot",
				Key:      nextSlotKey(ctx, slotName),
				Name:     slotName,
				Children: slotChildren,
			})
		}
	}

	planNode := &RenderElementNode{
		Kind:  "element",
		Key:   key,
		Type:  node.Type,
		Props: planProps,
		Flags: effectiveFlags,
	}
	if node.Version != nil {
		planNode.Version = node.Version
	}
	if node.ID != nil {
		planNode.ID = node.ID
	}
	if bindings != nil {
		planNode.Bindings = bindings
	}
	if planA11y != nil {
		planNode.A11y = planA11y
	}
	if planStyle != nil {
		planNode.Style = planStyle
	}
	if len(children) > 0 {
		planNode.Children = children
	}
	if planEvents != nil {
		planNode.Events = planEvents
	}
	if profile.ProfileDescriptorsInert(ctx.capabilities) {
		planNode.Inert = boolPointer(true)
	} else if planEvents != nil {
		planNode.Inert = boolPointer(false)
	}
	if rawHtml != nil {
		planNode.RawHtml = rawHtml
	}
	if hasValidation {
		planNode.ValidationRules = resolvedValidationRules
		planNode.HasValidation = true
	}
	if len(node.Dependencies) > 0 {
		planNode.Dependencies = append([]string{}, node.Dependencies...)
	}
	_ = FLAG_NAMES
	return planNode
}

func boolOr(isBind bool, evaluated bool, fallback bool) bool {
	if isBind {
		return fallback
	}
	return evaluated
}

func boolPointer(v bool) *bool { return &v }

func renderNode(ctx *renderContext, node CompiledNode, pos renderPosition) RenderNode {
	if node == nil {
		return nil
	}
	ctx.nodeCount++
	if ctx.nodeCount > maxPlanNodes {
		diagnostic := limitDiagnostic(pos.planPath, "RenderPlan node limit of "+itoa(maxPlanNodes)+" exceeded.")
		markAborted(ctx, diagnostic)
		return &RenderErrorNode{
			Kind:        "error",
			Key:         rebaseKey(node.NodeKey(), pos.rebase),
			Diagnostics: []expressions.Diagnostic{diagnostic},
		}
	}
	switch n := node.(type) {
	case *CompiledErrorNode:
		return renderErrorNode(ctx, n, pos)
	case *CompiledFragmentNode:
		return renderFragment(ctx, n, pos)
	case *CompiledIfNode:
		return renderIf(ctx, n, pos)
	case *CompiledForNode:
		return renderFor(ctx, n, pos)
	case *CompiledSlotNode:
		return renderSlot(ctx, n, pos)
	case *CompiledComponentNode:
		return renderComponent(ctx, n, pos)
	}
	return nil
}

func buildRouterMeta(routerInput any) map[string]any {
	record, ok := routerInput.(map[string]any)
	if !ok {
		return nil
	}
	fields := []string{
		"name", "path", "params", "query", "meta", "matched", "outlet",
		"head", "status", "transition", "keepAlive",
	}
	out := map[string]any{}
	for _, field := range fields {
		if val, exists := record[field]; exists {
			out[field] = value.CloneJSON(val)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func logicSourceFromCompiled(compiled *CompiledDocument) logic.LogicSource {
	if compiled == nil || compiled.Logic == nil {
		return logic.LogicSource{
			Computed: map[string]any{},
			Handlers: map[string]any{},
			Modules:  map[string]logic.LogicModule{},
		}
	}
	logicDef := compiled.Logic
	modules := map[string]logic.LogicModule{}
	for alias, mod := range logicDef.Modules {
		if mod == nil {
			continue
		}
		modules[alias] = logic.LogicModule{Computed: mod.Computed, Handlers: mod.Handlers}
	}
	return logic.LogicSource{
		Computed: logicDef.Computed,
		Handlers: logicDef.Handlers,
		Modules:  modules,
	}
}

func logicDiagnosticFromError(err error) expressions.Diagnostic {
	if runtimeErr, ok := err.(*logic.RuntimeError); ok {
		d := expressions.Diagnostic{
			Code:     runtimeErr.Code(),
			Message:  runtimeErr.Message(),
			Severity: "error",
			Source:   "logic",
		}
		if path, has := runtimeErr.ErrorPath(); has {
			d.Path = path
		}
		if nodePath, has := runtimeErr.ErrorNodePath(); has {
			d.NodePath = nodePath
		}
		return d
	}
	return expressions.MakeDiagnostic("LOGIC_ERROR", "logic", err.Error())
}

// RenderPlan renders a canonical CompiledDocument into a RenderPlan for one profile and scope.
func RenderPlan(compiled *CompiledDocument, options *RenderPlanOptions) RenderPlanResult {
	if options == nil {
		options = &RenderPlanOptions{Profile: "web"}
	}
	var profileInput any = "web"
	if options.ProfileManifest != nil {
		profileInput = options.ProfileManifest
	} else if options.Profile != nil {
		profileInput = options.Profile
	}
	resolvedProfile := profile.ResolveProfileManifest(profileInput)
	if resolvedProfile.Profile == nil || resolvedProfile.Capabilities == nil {
		var diagnostics []expressions.Diagnostic
		if len(resolvedProfile.Diagnostics) > 0 {
			diagnostics = resolvedProfile.Diagnostics
		} else {
			diagnostics = []expressions.Diagnostic{
				expressions.MakeDiagnostic("PROFILE_UNKNOWN", "profile", "Unknown profile '"+expressions.JSString(options.Profile)+"'."),
			}
		}
		cloned := make([]expressions.Diagnostic, len(diagnostics))
		for i, d := range diagnostics {
			item := cloneDiagnostic(d)
			item.Severity = "error"
			cloned[i] = item
		}
		return RenderPlanResult{
			Profile: "web",
			Root:    &RenderErrorNode{Kind: "error", Key: "root", Diagnostics: cloned},
		}
	}
	profileID := *resolvedProfile.Profile
	capabilities := resolvedProfile.Capabilities

	if compiled == nil {
		return RenderPlanResult{
			Profile: profileID,
			Root: &RenderErrorNode{
				Kind: "error",
				Key:  "root",
				Diagnostics: []expressions.Diagnostic{
					expressions.MakeDiagnostic("UI_SCHEMA_INVALID", "root", "Compiled document must not be nil."),
				},
			},
		}
	}

	compiledAllowlist := compiled.RawHtmlAllowlist
	rawHtmlAllowlist := options.RawHtmlAllowlist
	if rawHtmlAllowlist == nil {
		rawHtmlAllowlist = &components.RawHtmlAllowlist{
			Origins:       append([]string{}, compiledAllowlist.Origins...),
			HasOrigins:    true,
			Tags:          append([]string{}, compiledAllowlist.Tags...),
			HasTags:       true,
			Attributes:    append([]string{}, compiledAllowlist.Attributes...),
			HasAttributes: true,
		}
	}

	baseHost := options.Host
	var logicRuntime *logic.LogicRuntime
	if options.LogicRuntime != nil {
		var source logic.LogicSource
		if options.LogicRuntime.Logic != nil {
			explicit := options.LogicRuntime.Logic
			modules := map[string]logic.LogicModule{}
			for alias, mod := range explicit.Modules {
				if mod == nil {
					continue
				}
				modules[alias] = logic.LogicModule{Computed: mod.Computed, Handlers: mod.Handlers}
			}
			source = logic.LogicSource{Computed: explicit.Computed, Handlers: explicit.Handlers, Modules: modules}
		} else {
			source = logicSourceFromCompiled(compiled)
		}
		runtime, err := logic.NewLogicRuntime(source, &logic.LogicRuntimeOptions{Host: &baseHost, Modules: options.LogicRuntime.Modules})
		if err != nil {
			return RenderPlanResult{
				Profile: profileID,
				Root: &RenderErrorNode{
					Kind:        "error",
					Key:         "root",
					Diagnostics: []expressions.Diagnostic{logicDiagnosticFromError(err)},
				},
			}
		}
		logicRuntime = runtime
	} else if compiled.Logic != nil {
		hasLogic := len(compiled.Logic.Computed) > 0 || len(compiled.Logic.Handlers) > 0 || len(compiled.Logic.Modules) > 0
		if hasLogic {
			runtime, err := logic.NewLogicRuntime(logicSourceFromCompiled(compiled), &logic.LogicRuntimeOptions{Host: &baseHost})
			if err != nil {
				return RenderPlanResult{
					Profile: profileID,
					Root: &RenderErrorNode{
						Kind:        "error",
						Key:         "root",
						Diagnostics: []expressions.Diagnostic{logicDiagnosticFromError(err)},
					},
				}
			}
			logicRuntime = runtime
		}
	}

	ctxHost := baseHost
	if logicRuntime != nil {
		ctxHost = logicRuntime.HostWithFunctions(baseHost, nil)
	}
	var profileRaw any
	if resolvedProfile.Manifest != nil {
		profileRaw = resolvedProfile.Manifest.Raw
	}
	ctx := &renderContext{
		compiled:         compiled,
		host:             ctxHost,
		logicRuntime:     logicRuntime,
		profile:          profileID,
		capabilities:     capabilities,
		profileManifest:  profileRaw,
		tokens:           style.ResolveTokenSet(options.Tokens),
		rawHtmlAllowlist: rawHtmlAllowlist,
		i18nCatalog:      options.I18nCatalog,
		diagnostics:      []expressions.Diagnostic{},
		nodeCount:        0,
		stepCount:        0,
		slotCounters:     map[string]int{},
		callerFrames:     map[string]renderCallerFrame{},
		aborted:          false,
		abortDiagnostic:  nil,
	}

	for _, diagnostic := range compiled.Diagnostics {
		if diagnostic.Severity == "warning" {
			ctx.diagnostics = append(ctx.diagnostics, cloneDiagnostic(diagnostic))
		}
	}

	preErrors := []expressions.Diagnostic{}
	for _, dataSource := range compiled.Requirements.DataSources {
		for _, hook := range []string{"onStart", "onSuccess", "onError", "onSettled"} {
			hookRaw, exists := dataSource.Hooks[hook]
			if !exists {
				continue
			}
			planHook := DescriptorToPlan(hookRaw)
			checkEffectDescriptors(planHook, "dataSources."+dataSource.Key+"."+hook, ctx, &preErrors)
		}
	}
	if options.Router != nil {
		if _, ok := options.Router.(map[string]any); !ok {
			preErrors = append(preErrors, expressions.MakeDiagnostic("UI_SCHEMA_INVALID", "router", "Router plan metadata must be an object."))
		} else if !profile.ProfileSupportsRouter(capabilities) {
			preErrors = append(preErrors, expressions.MakeDiagnostic(
				"PROFILE_ROUTER_UNSUPPORTED",
				"router",
				"Profile '"+profileID+"' does not support router metadata.",
			))
		}
	}
	if len(preErrors) > 0 {
		return RenderPlanResult{
			Profile: profileID,
			Root:    &RenderErrorNode{Kind: "error", Key: "root", Diagnostics: preErrors},
		}
	}

	baseScope := normalizeScope(options.Scope)
	baseArgs, inputErrors := resolveScopedInputs(compiled.Inputs, baseScope.Args, "inputs.")
	if len(inputErrors) > 0 {
		return RenderPlanResult{
			Profile: profileID,
			Root:    &RenderErrorNode{Kind: "error", Key: "root", Diagnostics: inputErrors},
		}
	}
	inputScope := *baseScope
	inputScope.Args = baseArgs

	var rootNode RenderNode
	if compiled.Root == nil || compiled.Root.NodeKind() == "error" {
		rootNode = renderNode(ctx, compiled.Root, renderPosition{
			scope:     &inputScope,
			inherited: RenderFlagSet{},
			planPath:  "root",
		})
	} else {
		stateValues := map[string]any{}
		if compiled.State != nil {
			initScope := &expressions.ExpressionScope{Args: baseArgs}
			for _, stateKey := range sortedCompiledKeys(compiled.State) {
				result := evaluateCompiledToJSON(ctx, compiled.State[stateKey], initScope, "state."+stateKey)
				if !result.ok {
					return RenderPlanResult{
						Profile: profileID,
						Root:    &RenderErrorNode{Kind: "error", Key: "root", Diagnostics: result.diagnostics},
					}
				}
				stateValues[stateKey] = result.value
			}
		}
		renderScope := inputScope
		values := map[string]any{}
		for stateKey, stateValue := range stateValues {
			values[stateKey] = stateValue
		}
		for k, v := range baseScope.Values {
			values[k] = v
		}
		renderScope.Values = values
		rootNode = renderNode(ctx, compiled.Root, renderPosition{
			scope:     &renderScope,
			inherited: RenderFlagSet{},
			planPath:  "root",
		})
	}

	if rootNode == nil {
		var diagnostic expressions.Diagnostic
		if ctx.abortDiagnostic != nil {
			diagnostic = *ctx.abortDiagnostic
		} else {
			diagnostic = expressions.MakeDiagnostic("UI_SCHEMA_INVALID", "root", "Document root produced no mounted node.")
		}
		rootNode = &RenderErrorNode{Kind: "error", Key: "root", Diagnostics: []expressions.Diagnostic{diagnostic}}
	}

	result := RenderPlanResult{Profile: profileID, Root: rootNode}
	if len(ctx.diagnostics) > 0 {
		diagnostics := make([]expressions.Diagnostic, len(ctx.diagnostics))
		for i, d := range ctx.diagnostics {
			diagnostics[i] = cloneDiagnostic(d)
		}
		result.Diagnostics = diagnostics
	}
	if routerMeta := buildRouterMeta(options.Router); routerMeta != nil {
		result.Router = routerMeta
	}
	return result
}
