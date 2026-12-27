package expressions

import (
	"math"
	"strconv"
	"strings"
	"time"
)

type evalBudget struct {
	steps  int
	active map[string]bool
}

type evalScope struct {
	raw             *ExpressionScope
	values          any
	meta            map[string]any
	data            any
	services        any
	permissions     *PermissionSnapshot
	permissionsView map[string]any
	args            any
	argsRecord      map[string]any
}

func createEvalScope(scope *ExpressionScope) *evalScope {
	if scope == nil {
		scope = &ExpressionScope{}
	}
	values := any(scope.Values)
	if scope.Values == nil {
		values = map[string]any{}
	}
	meta := scope.Meta
	if meta == nil {
		meta = map[string]any{}
	}
	data := any(scope.Data)
	if scope.Data == nil {
		data = map[string]any{}
	}
	services := any(scope.Services)
	if scope.Services == nil {
		services = map[string]any{}
	}
	args := any(scope.Args)
	if scope.Args == nil {
		args = map[string]any{}
	}
	argsRecord := scope.Args
	if argsRecord == nil {
		argsRecord = map[string]any{}
	}
	return &evalScope{
		raw:             scope,
		values:          values,
		meta:            meta,
		data:            data,
		services:        services,
		permissions:     scope.Permissions,
		permissionsView: scope.Permissions.View(),
		args:            args,
		argsRecord:      argsRecord,
	}
}

func rootValue(root string, scope *evalScope) any {
	switch root {
	case "values":
		return scope.values
	case "meta":
		return scope.meta
	case "data":
		return scope.data
	case "services":
		return scope.services
	case "permissions":
		return scope.permissionsView
	case "args":
		return scope.args
	}
	return map[string]any{}
}

var legacyLambdaReferencePaths = map[string]bool{
	"args.fn":    true,
	"args.outer": true,
	"args.inner": true,
}

func isLegacyLambdaReference(node any) bool {
	record, ok := node.(map[string]any)
	if !ok || record["kind"] != "path" {
		return false
	}
	path, ok := record["path"].(string)
	if !ok {
		return false
	}
	return legacyLambdaReferencePaths[path]
}

var higherOrderLambdaFns = map[string]bool{
	"array.map":    true,
	"array.filter": true,
	"array.find":   true,
	"array.reduce": true,
	"array.sort":   true,
}

func isNumberValue(value any) (float64, bool) {
	n, ok := isNumber(value)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0, false
	}
	return n, true
}

func isEmptyValue(value any) bool {
	if value == nil {
		return true
	}
	switch v := value.(type) {
	case string:
		return len(v) == 0
	case []any:
		return len(v) == 0
	case map[string]any:
		return len(v) == 0
	}
	return false
}

type lambdaFailure struct {
	err *ExpressionError
}

func (l *lambdaFailure) Error() string { return l.err.Error() }

type evaluation struct {
	host              EvaluateHost
	budget            *evalBudget
	platformFunctions []string
	platformSet       map[string]bool
	locale            string
}

func newEvaluation(host EvaluateHost, budget *evalBudget) *evaluation {
	platforms := append([]string(nil), host.PlatformFunctions...)
	set := make(map[string]bool, len(platforms))
	for _, name := range platforms {
		set[name] = true
	}
	locale := "en"
	if host.Locale != "" {
		locale = host.Locale
	}
	return &evaluation{
		host:              host,
		budget:            budget,
		platformFunctions: platforms,
		platformSet:       set,
		locale:            locale,
	}
}

func (e *evaluation) derive(host EvaluateHost) *evaluation {
	return newEvaluation(host, e.budget)
}

func (e *evaluation) run(expr any, scope *ExpressionScope) (any, error) {
	return e.evalNode(expr, createEvalScope(scope), "", 0)
}

func (e *evaluation) evalNode(node any, scope *evalScope, location string, depth int) (any, error) {
	record, isRec := node.(map[string]any)
	kind := ""
	if isRec {
		if k, ok := IsExpressionKind(record["kind"]); ok {
			kind = k
		}
	}
	nodeOptions := func() *ErrorOptions {
		if kind == "" {
			return nil
		}
		nodePath, ok := NodeErrorPath(location, kind)
		if !ok {
			return nil
		}
		return &ErrorOptions{NodePath: nodePath, HasNodePath: true}
	}

	if depth > ExprMaxDepth {
		return nil, ExprError(
			"EXPR_DEPTH_EXCEEDED",
			"Expression nesting exceeds max depth "+strconv.Itoa(ExprMaxDepth)+".",
			nodeOptions(),
		)
	}
	e.budget.steps++
	if e.budget.steps > ExprMaxSteps {
		return nil, ExprError(
			"EXPR_STEP_BUDGET_EXCEEDED",
			"Expression evaluation exceeded step budget "+strconv.Itoa(ExprMaxSteps)+".",
			nodeOptions(),
		)
	}
	if !isRec {
		options := locationOptions(location)
		return nil, ExprError("EXPR_NODE_INVALID", "Node must be an object.", options)
	}
	if kind == "" {
		rawKind := record["kind"]
		options := locationOptions(location)
		return nil, ExprError("EXPR_NODE_INVALID", "Unknown node kind '"+JSString(rawKind)+"'.", options)
	}
	pointer := nodePointer(record)
	if e.budget.active[pointer] {
		return nil, ExprError("EXPR_CYCLE", "Expression AST contains a cycle.", nodeOptions())
	}
	e.budget.active[pointer] = true
	defer delete(e.budget.active, pointer)

	switch kind {
	case "literal":
		return e.evalLiteral(record, location)
	case "path":
		return e.evalPath(record, scope, location)
	case "op":
		return e.evalOp(record, scope, location, depth)
	case "call":
		return e.evalCall(record, scope, location, depth)
	case "if":
		return e.evalIf(record, scope, location, depth)
	}
	return nil, ExprError("EXPR_NODE_INVALID", "Unknown node kind '"+JSString(record["kind"])+"'.", nodeOptions())
}

func (e *evaluation) evalLiteral(node map[string]any, location string) (any, error) {
	value, has := node["value"]
	if has && IsLiteralPrimitive(value) {
		return value, nil
	}
	return nil, ExprError(
		"EXPR_LITERAL_INVALID",
		"Literal value must be string | number | boolean | null.",
		&ErrorOptions{NodePath: FieldPathFor(location, "literal", "value"), HasNodePath: true},
	)
}

func (e *evaluation) pathError(code, message, location, path string) *ExpressionError {
	options := &ErrorOptions{Path: path, HasPath: true}
	if nodePath, ok := NodeErrorPath(location, "path"); ok {
		options.NodePath = nodePath
		options.HasNodePath = true
	}
	return ExprError(code, message, options)
}

func (e *evaluation) missingPath(canonical, location string) *ExpressionError {
	return e.pathError("EXPR_PATH_MISSING", "Path '"+canonical+"' did not resolve.", location, canonical)
}

func (e *evaluation) evalPath(node map[string]any, scope *evalScope, location string) (any, error) {
	rawPath, ok := node["path"]
	if !ok {
		rawPath = nil
	}
	pathText, isString := rawPath.(string)
	if !isString {
		return nil, e.pathError("EXPR_PATH_MALFORMED", "Path must be a string.", location, JSString(rawPath))
	}
	parsedResult := ParsePath(pathText)
	if !parsedResult.OK {
		return nil, e.pathError("EXPR_PATH_MALFORMED", parsedResult.Message, location, pathText)
	}
	parsed := parsedResult.Parsed
	canonical := CanonicalPath(parsed)
	var firstAccessor *PathAccessor
	if len(parsed.Accessors) > 0 {
		firstAccessor = &parsed.Accessors[0]
	}
	authorization := AuthorizePathAccess(parsed.Root, firstAccessor, scope.permissions)
	if !authorization.Allowed {
		return nil, e.pathError("EXPR_PATH_UNAUTHORIZED", "Path '"+canonical+"' is not authorized.", location, canonical)
	}
	optional, _ := node["optional"].(bool)
	var current any
	if IsScopeRoot(parsed.Root) {
		current = rootValue(parsed.Root, scope)
	} else {
		lookup := LookupSigil(parsed.Root, scope.raw, e.host.Nested)
		if !lookup.Found {
			if optional {
				return nil, nil
			}
			return nil, e.missingPath(canonical, location)
		}
		current = lookup.Value
	}
	for _, accessor := range parsed.Accessors {
		stepped, found := e.stepAccessor(current, accessor, scope)
		if !found {
			if optional {
				return nil, nil
			}
			return nil, e.missingPath(canonical, location)
		}
		current = stepped
	}
	return current, nil
}

func (e *evaluation) stepAccessor(current any, accessor PathAccessor, scope *evalScope) (any, bool) {
	if current == nil {
		return nil, false
	}
	if accessor.Kind == "property" {
		record, ok := current.(map[string]any)
		if !ok {
			return nil, false
		}
		value, has := record[accessor.Name]
		if !has {
			return nil, false
		}
		return value, true
	}
	index := 0.0
	if accessor.Sigil == "" {
		index = accessor.Value
	} else {
		lookup := LookupSigil(accessor.Sigil, scope.raw, e.host.Nested)
		if !lookup.Found {
			return nil, false
		}
		resolved, ok := lookup.Value.(float64)
		if !ok {
			if n, numOK := isNumber(lookup.Value); numOK {
				resolved = n
			} else {
				return nil, false
			}
		}
		if resolved != math.Trunc(resolved) || resolved < 0 {
			return nil, false
		}
		index = resolved
	}
	arr, ok := current.([]any)
	if !ok || index >= float64(len(arr)) {
		return nil, false
	}
	return arr[int(index)], true
}

func (e *evaluation) evalIf(node map[string]any, scope *evalScope, location string, depth int) (any, error) {
	testLocation := BranchLocation(location, "if", "test")
	test, err := e.evalNode(node["test"], scope, testLocation, depth+1)
	if err != nil {
		return nil, err
	}
	testBool, ok := test.(bool)
	if !ok {
		return nil, ExprError("EXPR_OP_TYPE", "'if' test must evaluate to a boolean.", &ErrorOptions{NodePath: testLocation, HasNodePath: true})
	}
	if testBool {
		return e.evalNode(node["then"], scope, BranchLocation(location, "if", "then"), depth+1)
	}
	return e.evalNode(node["else"], scope, BranchLocation(location, "if", "else"), depth+1)
}

func (e *evaluation) evalOp(node map[string]any, scope *evalScope, location string, depth int) (any, error) {
	rawOp := node["op"]
	opPath := NodePathFor(location, "op")
	opName, isString := rawOp.(string)
	if !isString || !IsOperatorName(opName) {
		return nil, ExprError("EXPR_OP_ARITY", "Unknown operator '"+JSString(rawOp)+"'.", &ErrorOptions{NodePath: opPath, HasNodePath: true})
	}
	rawArgs, ok := node["args"].([]any)
	if !ok {
		return nil, ExprError("EXPR_NODE_INVALID", "Operator '"+opName+"' args must be an array.", &ErrorOptions{NodePath: FieldPathFor(location, "op", "args"), HasNodePath: true})
	}
	if message := ArityError(opName, len(rawArgs)); message != nil {
		return nil, ExprError("EXPR_OP_ARITY", *message, &ErrorOptions{NodePath: opPath, HasNodePath: true})
	}
	evalArg := func(index int) (any, error) {
		return e.evalNode(rawArgs[index], scope, ArgLocation(location, "op", index), depth+1)
	}
	operandPath := func(index int) string {
		arg := rawArgs[index]
		argLoc := ArgLocation(location, "op", index)
		if record, ok := arg.(map[string]any); ok {
			if kind, ok := IsExpressionKind(record["kind"]); ok {
				return NodePathFor(argLoc, kind)
			}
		}
		return argLoc
	}
	typeError := func(message string, index int) *ExpressionError {
		return ExprError("EXPR_OP_TYPE", message, &ErrorOptions{NodePath: operandPath(index), HasNodePath: true})
	}

	if opName == "and" || opName == "or" {
		stopOn := opName == "or"
		for i := range rawArgs {
			value, err := evalArg(i)
			if err != nil {
				return nil, err
			}
			flag, ok := value.(bool)
			if !ok {
				return nil, typeError("Operator '"+opName+"' operand "+strconv.Itoa(i)+" must be a boolean.", i)
			}
			if flag == stopOn {
				return stopOn, nil
			}
		}
		return !stopOn, nil
	}

	if opName == "coalesce" {
		for i := range rawArgs {
			value, err := evalArg(i)
			if err != nil {
				return nil, err
			}
			if value != nil {
				return value, nil
			}
		}
		return nil, nil
	}

	values := make([]any, len(rawArgs))
	for i := range rawArgs {
		value, err := evalArg(i)
		if err != nil {
			return nil, err
		}
		values[i] = value
	}

	switch opName {
	case "eq", "ne":
		first := values[0]
		second := values[1]
		if first == nil {
			return nil, typeError("Operator '"+opName+"' cannot compare null; use coalesce or isEmpty.", 0)
		}
		if second == nil {
			return nil, typeError("Operator '"+opName+"' cannot compare null; use coalesce or isEmpty.", 1)
		}
		equal := DeepEqual(first, second)
		if opName == "eq" {
			return equal, nil
		}
		return !equal, nil
	case "gt", "gte", "lt", "lte":
		first, ok := isNumberValue(values[0])
		if !ok {
			return nil, typeError("Operator '"+opName+"' operand 0 must be a number.", 0)
		}
		second, ok := isNumberValue(values[1])
		if !ok {
			return nil, typeError("Operator '"+opName+"' operand 1 must be a number.", 1)
		}
		switch opName {
		case "gt":
			return first > second, nil
		case "gte":
			return first >= second, nil
		case "lt":
			return first < second, nil
		default:
			return first <= second, nil
		}
	case "not":
		value, ok := values[0].(bool)
		if !ok {
			return nil, typeError("Operator 'not' operand must be a boolean.", 0)
		}
		return !value, nil
	case "neg":
		value, ok := isNumberValue(values[0])
		if !ok {
			return nil, typeError("Operator 'neg' operand must be a number.", 0)
		}
		result := -value
		if math.IsNaN(result) || math.IsInf(result, 0) {
			return nil, ExprError("EXPR_OP_TYPE", "Operator 'neg' result is not a finite number.", &ErrorOptions{NodePath: opPath, HasNodePath: true})
		}
		return result, nil
	case "add", "sub", "mul", "div", "mod":
		first, ok := isNumberValue(values[0])
		if !ok {
			return nil, typeError("Operator '"+opName+"' operand 0 must be a number.", 0)
		}
		second, ok := isNumberValue(values[1])
		if !ok {
			return nil, typeError("Operator '"+opName+"' operand 1 must be a number.", 1)
		}
		if (opName == "div" || opName == "mod") && second == 0 {
			return nil, ExprError("EXPR_OP_DIV_ZERO", "Operator '"+opName+"' cannot divide by zero.", &ErrorOptions{NodePath: operandPath(1), HasNodePath: true})
		}
		var result float64
		switch opName {
		case "add":
			result = first + second
		case "sub":
			result = first - second
		case "mul":
			result = first * second
		case "div":
			result = first / second
		default:
			result = math.Mod(first, second)
		}
		if math.IsNaN(result) || math.IsInf(result, 0) {
			return nil, ExprError("EXPR_OP_TYPE", "Operator '"+opName+"' result is not a finite number.", &ErrorOptions{NodePath: opPath, HasNodePath: true})
		}
		return result, nil
	case "sum", "count", "min", "max", "avg":
		lists := make([][]any, len(values))
		for i, value := range values {
			list, ok := value.([]any)
			if !ok {
				return nil, typeError("Operator '"+opName+"' operand "+strconv.Itoa(i)+" must be a list.", i)
			}
			lists[i] = list
		}
		if opName == "count" {
			total := 0
			for _, list := range lists {
				total += len(list)
			}
			return float64(total), nil
		}
		if opName == "sum" {
			total := 0.0
			for i, list := range lists {
				for _, item := range list {
					n, ok := isNumberValue(item)
					if !ok {
						return nil, typeError("Operator 'sum' list contains a non-number element.", i)
					}
					total += n
				}
			}
			if math.IsNaN(total) || math.IsInf(total, 0) {
				return nil, ExprError("EXPR_OP_TYPE", "Operator 'sum' result is not a finite number.", &ErrorOptions{NodePath: opPath, HasNodePath: true})
			}
			return total, nil
		}
		numbers := []float64{}
		for i, list := range lists {
			for _, item := range list {
				n, ok := isNumberValue(item)
				if !ok {
					return nil, typeError("Operator '"+opName+"' list contains a non-number element.", i)
				}
				numbers = append(numbers, n)
			}
		}
		if len(numbers) == 0 {
			return nil, typeError("Operator '"+opName+"' cannot aggregate an empty list.", 0)
		}
		var result float64
		switch opName {
		case "min":
			result = numbers[0]
			for _, n := range numbers[1:] {
				if n < result {
					result = n
				}
			}
		case "max":
			result = numbers[0]
			for _, n := range numbers[1:] {
				if n > result {
					result = n
				}
			}
		default:
			total := 0.0
			for _, n := range numbers {
				total += n
			}
			result = total / float64(len(numbers))
		}
		if math.IsNaN(result) || math.IsInf(result, 0) {
			return nil, ExprError("EXPR_OP_TYPE", "Operator '"+opName+"' result is not a finite number.", &ErrorOptions{NodePath: opPath, HasNodePath: true})
		}
		return result, nil
	case "concat":
		if len(values) == 0 {
			return "", nil
		}
		allStrings := true
		for _, value := range values {
			if _, ok := value.(string); !ok {
				allStrings = false
				break
			}
		}
		if allStrings {
			var b strings.Builder
			for _, value := range values {
				b.WriteString(value.(string))
			}
			return b.String(), nil
		}
		allLists := true
		for _, value := range values {
			if _, ok := value.([]any); !ok {
				allLists = false
				break
			}
		}
		if allLists {
			out := []any{}
			for _, value := range values {
				out = append(out, value.([]any)...)
			}
			return out, nil
		}
		return nil, ExprError("EXPR_OP_TYPE", "Operator 'concat' requires all string or all list operands (no coercion).", &ErrorOptions{NodePath: opPath, HasNodePath: true})
	case "contains":
		haystack := values[0]
		needle := values[1]
		if text, ok := haystack.(string); ok {
			needleText, ok := needle.(string)
			if !ok {
				return nil, typeError("Operator 'contains' needle must be a string when haystack is a string.", 1)
			}
			return strings.Contains(text, needleText), nil
		}
		if arr, ok := haystack.([]any); ok {
			for _, item := range arr {
				if DeepEqual(item, needle) {
					return true, nil
				}
			}
			return false, nil
		}
		return nil, typeError("Operator 'contains' haystack must be a string or a list.", 0)
	case "startsWith", "endsWith":
		haystack, ok := values[0].(string)
		if !ok {
			return nil, typeError("Operator '"+opName+"' haystack must be a string.", 0)
		}
		needle, ok := values[1].(string)
		if !ok {
			return nil, typeError("Operator '"+opName+"' needle must be a string.", 1)
		}
		if opName == "startsWith" {
			return strings.HasPrefix(haystack, needle), nil
		}
		return strings.HasSuffix(haystack, needle), nil
	case "isEmpty", "isNotEmpty":
		empty := isEmptyValue(values[0])
		if opName == "isEmpty" {
			return empty, nil
		}
		return !empty, nil
	}
	return nil, ExprError("EXPR_OP_ARITY", "Unknown operator '"+opName+"'.", &ErrorOptions{NodePath: opPath, HasNodePath: true})
}

func (e *evaluation) evalCall(node map[string]any, scope *evalScope, location string, depth int) (any, error) {
	self := NodePathFor(location, "call")
	fnField := FieldPathFor(location, "call", "fn")
	rawFn, ok := node["fn"]
	fnName, isString := rawFn.(string)
	if !ok || !isString || len(fnName) == 0 {
		return nil, ExprError("EXPR_NODE_INVALID", "call.fn must be a non-empty string.", &ErrorOptions{NodePath: fnField, HasNodePath: true})
	}
	if !SafeFnNameRe.MatchString(fnName) {
		return nil, ExprError("EXPR_NODE_INVALID", "Malformed function name '"+fnName+"'.", &ErrorOptions{NodePath: fnField, HasNodePath: true})
	}
	if IsForbiddenFunctionName(fnName) {
		return nil, ExprError("EXPR_CALL_UNKNOWN_FN", "Unsafe/forbidden function name '"+fnName+"'.", &ErrorOptions{NodePath: fnField, HasNodePath: true})
	}
	rawArgs, ok := node["args"].([]any)
	if !ok {
		return nil, ExprError("EXPR_NODE_INVALID", "call.args must be an array.", &ErrorOptions{NodePath: FieldPathFor(location, "call", "args"), HasNodePath: true})
	}
	impl := GetBuiltinImplementation(fnName)
	var logicHook func(LogicFunctionCall) (any, error)
	if impl == nil {
		if e.host.Functions != nil {
			logicHook = e.host.Functions[fnName]
		}
	}
	if impl == nil && logicHook != nil {
		hookArgs := make([]any, len(rawArgs))
		for i := range rawArgs {
			value, err := e.evalNode(rawArgs[i], scope, ArgLocation(location, "call", i), depth+1)
			if err != nil {
				return nil, err
			}
			hookArgs[i] = value
		}
		value, err := logicHook(LogicFunctionCall{Args: hookArgs, Scope: *scope.raw})
		if err != nil {
			return nil, attachCallError(err, fnName, self)
		}
		return value, nil
	}
	if impl == nil {
		if e.platformSet[fnName] {
			return nil, ExprError("EXPR_CALL_FN_PLATFORM", "Function '"+fnName+"' is host/platform-only and cannot be called from a document.", &ErrorOptions{NodePath: fnField, HasNodePath: true})
		}
		candidates := make([]string, 0, len(BuiltinFunctions)+len(e.platformFunctions))
		for _, spec := range BuiltinFunctions {
			candidates = append(candidates, spec.Name)
		}
		candidates = append(candidates, e.platformFunctions...)
		suggestions := SuggestFunctionNames(fnName, candidates)
		options := &ErrorOptions{NodePath: fnField, HasNodePath: true}
		if len(suggestions) > 0 {
			options.Suggestions = suggestions
		}
		return nil, ExprError("EXPR_CALL_UNKNOWN_FN", "Unknown function '"+fnName+"'.", options)
	}

	values := make([]any, len(rawArgs))
	for i := range rawArgs {
		if i == 1 && higherOrderLambdaFns[fnName] {
			if isLegacyLambdaReference(rawArgs[i]) {
				value, err := e.evalNode(rawArgs[i], scope, ArgLocation(location, "call", i), depth+1)
				if err != nil {
					return nil, err
				}
				values[i] = value
				continue
			}
			values[i] = rawArgs[i]
			continue
		}
		value, err := e.evalNode(rawArgs[i], scope, ArgLocation(location, "call", i), depth+1)
		if err != nil {
			return nil, err
		}
		values[i] = value
	}

	metaLocale := ""
	hasMetaLocale := false
	if scope.meta != nil {
		if v, ok := scope.meta["locale"].(string); ok {
			metaLocale = v
			hasMetaLocale = true
		}
	}
	ctx := &BuiltinCallContext{
		ValidateLambda: func(lambda any) error {
			return e.assertValidLambda(lambda)
		},
		InvokeLambda: func(lambda any, binding LambdaBinding) (any, error) {
			return e.invokeLambda(lambda, binding, scope, depth+1)
		},
		NowIso:        e.nowIso,
		DefaultLocale: func() string { return e.locale },
		MetaLocale:    func() (string, bool) { return metaLocale, hasMetaLocale },
		I18nCatalog:   func() map[string]map[string]string { return e.host.I18nCatalog },
		EmitDiagnostic: func(d Diagnostic) {
			if e.host.DiagnosticSink != nil {
				e.host.DiagnosticSink(d)
			}
		},
	}
	ctx.PluralLocale = func(locale string, count float64) string {
		if e.host.I18nPluralRules != nil {
			var out string
			panicked := false
			func() {
				defer func() {
					if r := recover(); r != nil {
						panicked = true
					}
				}()
				out = e.host.I18nPluralRules(locale, count)
			}()
			if !panicked {
				return out
			}
		}
		return DefaultPluralCategory(locale, count)
	}

	value, err := impl(values, ctx)
	if err != nil {
		if failure, ok := err.(*lambdaFailure); ok {
			return nil, failure.err
		}
		return nil, attachCallError(err, fnName, self)
	}
	return value, nil
}

func attachCallError(err error, fnName, self string) error {
	if exprErr, ok := err.(*ExpressionError); ok {
		if exprErr.NodePath != "" {
			return exprErr
		}
		copyErr := *exprErr
		copyErr.NodePath = self
		return &copyErr
	}
	return ExprError("EXPR_CALL_ARG_TYPE", fnName+" failed: "+err.Error(), &ErrorOptions{NodePath: self, HasNodePath: true})
}

func (e *evaluation) assertValidLambda(lambda any) error {
	allowed := []string{}
	if e.host.Functions != nil {
		for name := range e.host.Functions {
			allowed = append(allowed, name)
		}
	}
	validation := ValidateExpression(lambda, &ValidateExpressionOptions{
		PlatformFunctions: e.platformFunctions,
		AllowedFunctions:  allowed,
	})
	if !validation.Valid {
		return ExprError("EXPR_CALL_ARG_TYPE", "Higher-order callable must be a valid expression AST.", nil)
	}
	return nil
}

func (e *evaluation) invokeLambda(lambda any, binding LambdaBinding, outerScope *evalScope, depth int) (any, error) {
	outerSelf := LookupSigil("$self", outerScope.raw, e.host.Nested)
	outerRoot := LookupSigil("$root", outerScope.raw, e.host.Nested)
	lambdaArgs := make(map[string]any, len(outerScope.argsRecord)+len(binding.ArgsOverrides))
	for k, v := range outerScope.argsRecord {
		lambdaArgs[k] = v
	}
	for k, v := range binding.ArgsOverrides {
		lambdaArgs[k] = v
	}
	lambdaScope := ExpressionScope{
		Values:      outerScope.raw.Values,
		Meta:        outerScope.raw.Meta,
		Data:        outerScope.raw.Data,
		Services:    outerScope.raw.Services,
		Permissions: outerScope.raw.Permissions,
		Args:        lambdaArgs,
	}
	nested := make(NestedBindings, len(e.host.Nested)+4)
	for k, v := range e.host.Nested {
		nested[k] = v
	}
	nested["$self"] = binding.Self
	nested["$index"] = binding.Index
	if outerSelf.Found {
		nested["$parent"] = outerSelf.Value
	} else {
		delete(nested, "$parent")
	}
	if outerRoot.Found {
		nested["$root"] = outerRoot.Value
	} else {
		delete(nested, "$root")
	}
	derivedHost := e.host
	derivedHost.Nested = nested
	evaluator := e.derive(derivedHost)
	result, err := evaluator.evalNode(lambda, createEvalScope(&lambdaScope), "", depth)
	if err != nil {
		if exprErr, ok := err.(*ExpressionError); ok {
			return nil, &lambdaFailure{err: exprErr}
		}
		return nil, err
	}
	return result, nil
}

func (e *evaluation) nowIso() (string, error) {
	if e.host.Now == nil {
		return "", ExprError("EXPR_CALL_ARG_TYPE", "date.now requires an injected host clock (host.now).", nil)
	}
	value := e.host.Now()
	switch v := value.(type) {
	case time.Time:
		return isoFromEpochMs(v.UnixMilli()), nil
	case *time.Time:
		if v == nil {
			return "", ExprError("EXPR_CALL_ARG_TYPE", "host.now returned an invalid Date.", nil)
		}
		return isoFromEpochMs(v.UnixMilli()), nil
	case string:
		normalized, ok := NormalizeHostIsoString(v)
		if !ok {
			return "", ExprError("EXPR_CALL_ARG_TYPE", "host.now returned an invalid ISO-8601 string.", nil)
		}
		return normalized, nil
	default:
		return "", ExprError("EXPR_CALL_ARG_TYPE", "host.now must return a Date or an ISO-8601 string.", nil)
	}
}

// EvaluateExpression mirrors evaluateExpression in src/expressions/evaluate.ts.
func EvaluateExpression(expr any, scope *ExpressionScope, host *EvaluateHost) (any, error) {
	if scope == nil {
		scope = &ExpressionScope{}
	}
	effectiveHost := EvaluateHost{}
	if host != nil {
		effectiveHost = *host
	}
	platformFunctions := append([]string(nil), effectiveHost.PlatformFunctions...)
	allowedFunctions := []string{}
	if effectiveHost.Functions != nil {
		for name := range effectiveHost.Functions {
			allowedFunctions = append(allowedFunctions, name)
		}
	}
	validation := ValidateExpression(expr, &ValidateExpressionOptions{
		PlatformFunctions: platformFunctions,
		AllowedFunctions:  allowedFunctions,
	})
	if !validation.Valid {
		if len(validation.Errors) > 0 {
			return nil, validation.Errors[0]
		}
		return nil, ExprError("EXPR_NODE_INVALID", "Expression is invalid.", nil)
	}
	evaluation := newEvaluation(effectiveHost, &evalBudget{steps: 0, active: map[string]bool{}})
	return evaluation.run(expr, scope)
}
