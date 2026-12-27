package expressions

import (
	"sort"
	"strconv"
)

type validationState struct {
	errors            []*ExpressionError
	warnings          []*ExpressionError
	platformFunctions map[string]bool
	allowedFunctions  map[string]bool
	active            map[string]bool
}

// ValidateExpression mirrors validateExpression in src/expressions/validate.ts.
func ValidateExpression(expr any, options *ValidateExpressionOptions) ExpressionValidationResult {
	state := &validationState{
		errors:            []*ExpressionError{},
		warnings:          []*ExpressionError{},
		platformFunctions: map[string]bool{},
		allowedFunctions:  map[string]bool{},
		active:            map[string]bool{},
	}
	if options != nil {
		for _, name := range options.PlatformFunctions {
			state.platformFunctions[name] = true
		}
		for _, name := range options.AllowedFunctions {
			state.allowedFunctions[name] = true
		}
	}
	validateNode(expr, "", 0, state)
	return ExpressionValidationResult{
		Valid:    len(state.errors) == 0,
		Errors:   state.errors,
		Warnings: state.warnings,
	}
}

func nodeOptions(location, kind string) *ErrorOptions {
	if kind == "" {
		return nil
	}
	nodePath, ok := NodeErrorPath(location, kind)
	if !ok {
		return nil
	}
	return &ErrorOptions{NodePath: nodePath, HasNodePath: true}
}

func locationOptions(location string) *ErrorOptions {
	if location == "" {
		return nil
	}
	return &ErrorOptions{NodePath: location, HasNodePath: true}
}

func validateNode(node any, location string, depth int, state *validationState) {
	record, isRecord := node.(map[string]any)
	kindHint := ""
	if isRecord {
		if kind, ok := IsExpressionKind(record["kind"]); ok {
			kindHint = kind
		}
	}

	if depth > ExprMaxDepth {
		state.errors = append(state.errors, ExprError(
			"EXPR_DEPTH_EXCEEDED",
			"Expression nesting exceeds max depth "+strconv.Itoa(ExprMaxDepth)+".",
			nodeOptions(location, kindHint),
		))
		return
	}

	if !isRecord {
		state.errors = append(state.errors, ExprError("EXPR_NODE_INVALID", "Node must be an object.", locationOptions(location)))
		return
	}

	rawKind, ok := record["kind"]
	if !ok {
		state.errors = append(state.errors, ExprError("EXPR_NODE_INVALID", "Node is missing a string `kind`.", locationOptions(location)))
		return
	}
	kindText, ok := rawKind.(string)
	if !ok {
		state.errors = append(state.errors, ExprError("EXPR_NODE_INVALID", "Node is missing a string `kind`.", locationOptions(location)))
		return
	}

	kind, isValidKind := IsExpressionKind(kindText)
	if !isValidKind {
		state.errors = append(state.errors, ExprError("EXPR_NODE_INVALID", "Unknown node kind '"+kindText+"'.", locationOptions(location)))
		return
	}

	pointer := nodePointer(record)
	if state.active[pointer] {
		state.errors = append(state.errors, ExprError("EXPR_CYCLE", "Expression AST contains a cycle.", nodeOptions(location, kindText)))
		return
	}

	state.active[pointer] = true
	defer delete(state.active, pointer)

	unknown := GetUnknownNodeFields(record, kind)
	sort.Slice(unknown, func(i, j int) bool { return CompareUTF16(unknown[i], unknown[j]) < 0 })
	for _, field := range unknown {
		state.errors = append(state.errors, ExprError(
			"EXPR_NODE_INVALID",
			"Unknown field '"+field+"' on '"+kindText+"' node.",
			&ErrorOptions{NodePath: FieldPathFor(location, kindText, field), HasNodePath: true},
		))
	}

	switch kind {
	case "literal":
		validateLiteral(record, location, state)
		return
	case "path":
		validatePath(record, location, state)
		return
	case "op":
		validateOp(record, location, depth, state)
		return
	case "call":
		validateCall(record, location, depth, state)
		return
	case "if":
		validateIf(record, location, depth, state)
		return
	}
}

func validateLiteral(node map[string]any, location string, state *validationState) {
	value, has := node["value"]
	if !has || !IsLiteralPrimitive(value) {
		state.errors = append(state.errors, ExprError(
			"EXPR_LITERAL_INVALID",
			"Literal value must be string | number | boolean | null.",
			&ErrorOptions{NodePath: FieldPathFor(location, "literal", "value"), HasNodePath: true},
		))
	}
}

func validatePath(node map[string]any, location string, state *validationState) {
	if optional, has := node["optional"]; has {
		if _, ok := optional.(bool); !ok {
			state.errors = append(state.errors, ExprError(
				"EXPR_NODE_INVALID",
				"Path optional field must be a boolean.",
				&ErrorOptions{NodePath: FieldPathFor(location, "path", "optional"), HasNodePath: true},
			))
		}
	}
	rawPath, has := node["path"]
	if !has {
		rawPath = nil
	}
	parsed := ParsePath(rawPath)
	if !parsed.OK {
		pathText := JSString(rawPath)
		if text, ok := rawPath.(string); ok {
			pathText = text
		}
		options := &ErrorOptions{Path: pathText, HasPath: true}
		if nodePath, ok := NodeErrorPath(location, "path"); ok {
			options.NodePath = nodePath
			options.HasNodePath = true
		}
		state.errors = append(state.errors, ExprError("EXPR_PATH_MALFORMED", parsed.Message, options))
	}
}

func validateOp(node map[string]any, location string, depth int, state *validationState) {
	rawOp := node["op"]
	opPath := NodePathFor(location, "op")
	opName, ok := rawOp.(string)
	if !ok || !IsOperatorName(opName) {
		state.errors = append(state.errors, ExprError(
			"EXPR_OP_ARITY",
			"Unknown operator '"+JSString(rawOp)+"'.",
			&ErrorOptions{NodePath: opPath, HasNodePath: true},
		))
		return
	}
	rawArgs, ok := node["args"].([]any)
	if !ok {
		state.errors = append(state.errors, ExprError(
			"EXPR_NODE_INVALID",
			"Operator '"+opName+"' args must be an array.",
			&ErrorOptions{NodePath: FieldPathFor(location, "op", "args"), HasNodePath: true},
		))
		return
	}
	if message := ArityError(opName, len(rawArgs)); message != nil {
		state.errors = append(state.errors, ExprError(
			"EXPR_OP_ARITY",
			*message,
			&ErrorOptions{NodePath: opPath, HasNodePath: true},
		))
	}
	for i, arg := range rawArgs {
		validateNode(arg, ArgLocation(location, "op", i), depth+1, state)
	}
}

func validateCall(node map[string]any, location string, depth int, state *validationState) {
	fnField := FieldPathFor(location, "call", "fn")
	rawFn, ok := node["fn"]
	fnName, isString := rawFn.(string)
	if !ok || !isString || len(fnName) == 0 {
		state.errors = append(state.errors, ExprError(
			"EXPR_NODE_INVALID",
			"call.fn must be a non-empty string.",
			&ErrorOptions{NodePath: fnField, HasNodePath: true},
		))
		return
	}
	if !SafeFnNameRe.MatchString(fnName) {
		state.errors = append(state.errors, ExprError(
			"EXPR_NODE_INVALID",
			"Malformed function name '"+fnName+"'.",
			&ErrorOptions{NodePath: fnField, HasNodePath: true},
		))
		return
	}
	if IsForbiddenFunctionName(fnName) {
		state.errors = append(state.errors, ExprError(
			"EXPR_CALL_UNKNOWN_FN",
			"Unsafe/forbidden function name '"+fnName+"'.",
			&ErrorOptions{NodePath: fnField, HasNodePath: true},
		))
		return
	}
	rawArgs, ok := node["args"].([]any)
	if !ok {
		state.errors = append(state.errors, ExprError(
			"EXPR_NODE_INVALID",
			"call.args must be an array.",
			&ErrorOptions{NodePath: FieldPathFor(location, "call", "args"), HasNodePath: true},
		))
		return
	}
	if _, isBuiltin := IsBuiltinFunction(fnName); !isBuiltin && !state.allowedFunctions[fnName] {
		if state.platformFunctions[fnName] {
			state.errors = append(state.errors, ExprError(
				"EXPR_CALL_FN_PLATFORM",
				"Function '"+fnName+"' is host/platform-only and cannot be called from a document.",
				&ErrorOptions{NodePath: fnField, HasNodePath: true},
			))
		} else {
			candidates := make([]string, 0, len(BuiltinFunctions)+len(state.platformFunctions))
			for _, spec := range BuiltinFunctions {
				candidates = append(candidates, spec.Name)
			}
			for name := range state.platformFunctions {
				candidates = append(candidates, name)
			}
			suggestions := SuggestFunctionNames(fnName, candidates)
			options := &ErrorOptions{NodePath: fnField, HasNodePath: true}
			if len(suggestions) > 0 {
				options.Suggestions = suggestions
			}
			state.errors = append(state.errors, ExprError(
				"EXPR_CALL_UNKNOWN_FN",
				"Unknown function '"+fnName+"'.",
				options,
			))
		}
	}
	for i, arg := range rawArgs {
		validateNode(arg, ArgLocation(location, "call", i), depth+1, state)
	}
}

func validateIf(node map[string]any, location string, depth int, state *validationState) {
	validateNode(node["test"], BranchLocation(location, "if", "test"), depth+1, state)
	validateNode(node["then"], BranchLocation(location, "if", "then"), depth+1, state)
	validateNode(node["else"], BranchLocation(location, "if", "else"), depth+1, state)
}
