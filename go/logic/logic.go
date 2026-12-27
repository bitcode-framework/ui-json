// Package logic implements the Layer P (computed) and Layer H (handler) logic
// runtime, mirroring src/runtime/logic.ts.
package logic

import (
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/value"
)

const (
	LogicMaxSteps         = 10000
	LogicMaxDepth         = 64
	LogicMaxIterations    = 1000
	LogicMaxScopeBindings = 256
)

var forbiddenStepKeys = map[string]bool{
	"while": true, "try": true, "catch": true, "finally": true, "throw": true,
	"break": true, "continue": true, "await": true, "yield": true, "parallel": true,
	"sequence": true, "class": true, "eval": true, "kind": true, "body": true,
}

var reservedArgs = map[string]bool{"event": true, "value": true, "result": true, "route": true}

var reservedNames = map[string]bool{
	"values": true, "meta": true, "data": true, "services": true, "permissions": true, "args": true,
	"$self": true, "$parent": true, "$root": true, "$index": true,
	"math": true, "string": true, "array": true, "date": true, "format": true,
	"validate": true, "types": true, "i18n": true, "object": true,
}

var (
	seSemverRe    = regexp.MustCompile(`^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$`)
	sha256Re      = regexp.MustCompile(`^[0-9a-f]{64}$`)
	exportNameRe  = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*$`)
	aliasRe       = regexp.MustCompile(`^[a-z][a-zA-Z0-9]*$`)
	crossModuleRe = regexp.MustCompile(`^[a-z][a-zA-Z0-9_-]*::`)
)

type undefinedSentinel struct{}

// Undefined marks the absence of a value (JS undefined) in step results.
var Undefined any = undefinedSentinel{}

func isUndefined(v any) bool {
	_, ok := v.(undefinedSentinel)
	return ok
}

// ExportDef describes one registered computed/handler export.
type ExportDef struct {
	Kind     string // "computed" | "handler"
	Name     string
	FullName string
	Body     map[string]any
	Params   []string
}

// Invocation is the per-top-level-evaluation budget + recursion stack.
type Invocation struct {
	Steps     int
	CallStack []string
}

type savedBinding struct {
	name     string
	had      bool
	previous any
}

// LexicalScope is one lexical scope frame.
type LexicalScope struct {
	Names map[string]bool
	Saved []savedBinding
}

// Frame is the per-export execution frame.
type Frame struct {
	Args       map[string]any
	Scope      expressions.ExpressionScope
	Host       expressions.EvaluateHost
	Invocation *Invocation
	Scopes     []*LexicalScope
	ParamNames map[string]bool
	AliasNames map[string]bool
}

// UsesPin is one document `uses` pin declaration.
type UsesPin struct {
	Path       string
	Version    string
	HasVersion bool
	SHA256     string
	HasSHA256  bool
}

// LogicModule is one inline module source.
type LogicModule struct {
	Version  any
	Computed map[string]any
	Handlers map[string]any
}

// LogicSource mirrors LogicSource in src/runtime/types.ts.
type LogicSource struct {
	Computed map[string]any
	Handlers map[string]any
	Modules  map[string]LogicModule
}

// LogicRuntimeOptions mirrors LogicRuntimeOptions.
type LogicRuntimeOptions struct {
	Host        *expressions.EvaluateHost
	CallAction  func(descriptor map[string]any, scope expressions.ExpressionScope) (any, error)
	Uses        map[string]UsesPin
	Modules     map[string]any
	HashContent func(content any) string
}

// LogicRuntime mirrors LogicRuntime in src/runtime/logic.ts.
type LogicRuntime struct {
	host        expressions.EvaluateHost
	callAction  func(descriptor map[string]any, scope expressions.ExpressionScope) (any, error)
	exports     map[string]*ExportDef
	exportOrder []string
	aliasNames  map[string]bool
	digest      func(content any) string
}

func resolveUsesPath(entry UsesPin, modules map[string]any) (any, bool) {
	rawPath := entry.Path
	localPath := regexp.MustCompile(`^[a-z][a-zA-Z0-9_-]*::`).ReplaceAllString(rawPath, "")
	localPath = strings.TrimPrefix(localPath, "logic@")
	if content, ok := modules[localPath]; ok {
		return content, true
	}
	if content, ok := modules[rawPath]; ok {
		return content, true
	}
	return nil, false
}

func validatePins(uses map[string]UsesPin, modules map[string]any, digest func(any) string) (map[string]bool, error) {
	aliases := map[string]bool{}
	for alias, entry := range uses {
		aliases[alias] = true
		if !aliasRe.MatchString(alias) {
			return nil, logicError("LOGIC_SCHEMA_INVALID", "Invalid uses alias '"+alias+"'.")
		}
		isCrossModule := crossModuleRe.MatchString(entry.Path)
		if entry.HasVersion && !seSemverRe.MatchString(entry.Version) {
			return nil, logicError("LOGIC_SCHEMA_INVALID", "uses['"+alias+"'].version must be semver.")
		}
		if entry.HasSHA256 && !sha256Re.MatchString(entry.SHA256) {
			return nil, logicError("LOGIC_SCHEMA_INVALID", "uses['"+alias+"'].sha256 must be 64 lowercase hex characters.")
		}
		if isCrossModule && (!entry.HasVersion || !entry.HasSHA256) {
			return nil, logicError("LOGIC_SCHEMA_INVALID", "uses['"+alias+"'] is cross-module and requires both version and sha256 pins.")
		}
		content, found := resolveUsesPath(entry, modules)
		contentRecord, isRecord := content.(map[string]any)
		if !found || !isRecord {
			return nil, logicError("LOGIC_REF_UNRESOLVED", "uses['"+alias+"'] module '"+entry.Path+"' was not resolved.")
		}
		if entry.HasVersion && contentRecord["version"] != entry.Version {
			return nil, logicError("LOGIC_MODULE_PIN_MISMATCH", "uses['"+alias+"'] version pin '"+entry.Version+"' does not match module version '"+jsString(contentRecord["version"])+"'.")
		}
		if entry.HasSHA256 {
			actual := digest(content)
			if actual == "" || strings.ToLower(actual) != entry.SHA256 {
				return nil, logicError("LOGIC_MODULE_PIN_MISMATCH", "uses['"+alias+"'] sha256 pin does not match module content (expected '"+entry.SHA256+"').")
			}
		}
	}
	return aliases, nil
}

func jsString(v any) string {
	if v == nil {
		return "undefined"
	}
	return expressions.JSString(v)
}

func isAllowedActionType(t any) bool {
	text, ok := t.(string)
	return ok && (text == "operation" || text == "ref" || text == "local")
}

// NewLogicRuntime constructs a LogicRuntime; mirrors the LogicRuntime constructor.
func NewLogicRuntime(source LogicSource, options *LogicRuntimeOptions) (*LogicRuntime, error) {
	var opts LogicRuntimeOptions
	if options != nil {
		opts = *options
	}
	host := expressions.EvaluateHost{}
	if opts.Host != nil {
		host = *opts.Host
	}
	digest := opts.HashContent
	if digest == nil {
		digest = expressions.HashContent
	}
	modules := opts.Modules
	if modules == nil {
		modules = map[string]any{}
	}
	usesAliases, err := validatePins(opts.Uses, modules, digest)
	if err != nil {
		return nil, err
	}
	aliasNames := map[string]bool{}
	for alias := range usesAliases {
		aliasNames[alias] = true
	}
	for alias := range source.Modules {
		aliasNames[alias] = true
	}
	rt := &LogicRuntime{
		host:       host,
		callAction: opts.CallAction,
		exports:    map[string]*ExportDef{},
		aliasNames: aliasNames,
		digest:     digest,
	}
	register := func(computed, handlers map[string]any, prefix string) error {
		for _, name := range sortedStringKeys(computed) {
			if err := rt.registerExport("computed", name, prefix, computed[name]); err != nil {
				return err
			}
		}
		for _, name := range sortedStringKeys(handlers) {
			if err := rt.registerExport("handler", name, prefix, handlers[name]); err != nil {
				return err
			}
		}
		return nil
	}
	// Module registration order follows sorted alias order for determinism.
	if err := register(source.Computed, source.Handlers, ""); err != nil {
		return nil, err
	}
	moduleAliases := make([]string, 0, len(source.Modules))
	for alias := range source.Modules {
		moduleAliases = append(moduleAliases, alias)
	}
	sort.Strings(moduleAliases)
	for _, alias := range moduleAliases {
		module := source.Modules[alias]
		computed := module.Computed
		if computed == nil {
			computed = map[string]any{}
		}
		handlers := module.Handlers
		if handlers == nil {
			handlers = map[string]any{}
		}
		if err := register(computed, handlers, alias+"."); err != nil {
			return nil, err
		}
	}
	return rt, nil
}

func sortedStringKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func (rt *LogicRuntime) readParams(body map[string]any, fullName string) ([]string, error) {
	raw, present := body["params"]
	if !present {
		return []string{}, nil
	}
	list, ok := raw.([]any)
	if !ok {
		return nil, logicError("LOGIC_SCHEMA_INVALID", "Export '"+fullName+"' params must be a string array.")
	}
	params := []string{}
	seen := map[string]bool{}
	for _, item := range list {
		name, ok := item.(string)
		if !ok {
			return nil, logicError("LOGIC_SCHEMA_INVALID", "Export '"+fullName+"' params must be a string array.")
		}
		if !exportNameRe.MatchString(name) {
			return nil, logicError("LOGIC_SCHEMA_INVALID", "Export '"+fullName+"' has invalid param name '"+name+"'.")
		}
		if seen[name] {
			return nil, logicError("LOGIC_NAME_DUPLICATE", "Export '"+fullName+"' declares param '"+name+"' twice.")
		}
		if reservedArgs[name] || reservedNames[name] || rt.aliasNames[name] {
			return nil, logicError("LOGIC_NAME_SHADOWED", "Export '"+fullName+"' param '"+name+"' shadows a reserved name or alias.")
		}
		seen[name] = true
		params = append(params, name)
	}
	return params, nil
}

func (rt *LogicRuntime) registerExport(kind, name, prefix string, body any) error {
	if !exportNameRe.MatchString(name) {
		return logicError("LOGIC_SCHEMA_INVALID", "Invalid logic export name '"+name+"'.")
	}
	fullName := prefix + name
	if reservedNames[name] || rt.aliasNames[name] {
		return logicError("LOGIC_NAME_SHADOWED", "Logic export '"+fullName+"' shadows a reserved name or alias.")
	}
	if _, exists := rt.exports[fullName]; exists {
		return logicError("LOGIC_NAME_DUPLICATE", "Duplicate logic export '"+fullName+"'.")
	}
	bodyRecord, ok := body.(map[string]any)
	if !ok {
		return logicError("LOGIC_SCHEMA_INVALID", "Logic export '"+fullName+"' must be an object.")
	}
	params, err := rt.readParams(bodyRecord, fullName)
	if err != nil {
		return err
	}
	if kind == "computed" {
		_, hasExpr := bodyRecord["expr"]
		_, hasSteps := bodyRecord["steps"]
		if hasExpr == hasSteps {
			return logicError("LOGIC_SCHEMA_INVALID", "Computed export '"+fullName+"' requires exactly one of expr or steps.")
		}
	} else {
		if _, hasSteps := bodyRecord["steps"]; !hasSteps {
			return logicError("LOGIC_SCHEMA_INVALID", "Handler export '"+fullName+"' requires steps.")
		}
	}
	rt.exports[fullName] = &ExportDef{Kind: kind, Name: name, FullName: fullName, Body: bodyRecord, Params: params}
	rt.exportOrder = append(rt.exportOrder, fullName)
	return nil
}

// ComputedFunctionNames lists callable computed names (inline + `alias.export`).
func (rt *LogicRuntime) ComputedFunctionNames() []string {
	names := []string{}
	for _, fullName := range rt.exportOrder {
		def := rt.exports[fullName]
		if def.Kind == "computed" {
			names = append(names, def.FullName)
		}
	}
	return names
}

func (rt *LogicRuntime) resolveExport(fullName string) (*ExportDef, error) {
	def, ok := rt.exports[fullName]
	if !ok {
		return nil, logicError("LOGIC_REF_UNRESOLVED", "Logic export '"+fullName+"' was not resolved.")
	}
	return def, nil
}

func (rt *LogicRuntime) bindArgs(def *ExportDef, values []any) (map[string]any, error) {
	if len(values) != len(def.Params) {
		return nil, logicError("LOGIC_ARITY_MISMATCH", "Logic export '"+def.FullName+"' expects "+strconv.Itoa(len(def.Params))+" argument(s), got "+strconv.Itoa(len(values))+".")
	}
	args := map[string]any{}
	for index, name := range def.Params {
		args[name] = values[index]
	}
	return args, nil
}

func (rt *LogicRuntime) createFrame(def *ExportDef, values []any, scope expressions.ExpressionScope, invocation *Invocation) (*Frame, error) {
	args, err := rt.bindArgs(def, values)
	if err != nil {
		return nil, err
	}
	paramNames := map[string]bool{}
	for _, name := range def.Params {
		paramNames[name] = true
	}
	return &Frame{
		Args:       args,
		Scope:      scope,
		Host:       rt.host,
		Invocation: invocation,
		Scopes:     []*LexicalScope{{Names: map[string]bool{}, Saved: []savedBinding{}}},
		ParamNames: paramNames,
		AliasNames: rt.aliasNames,
	}, nil
}

func (rt *LogicRuntime) beginCall(def *ExportDef, invocation *Invocation) error {
	for _, name := range invocation.CallStack {
		if name == def.FullName {
			return expressions.ExprError("EXPR_CYCLE", "Recursive logic call cycle detected at '"+def.FullName+"'.", nil)
		}
	}
	invocation.CallStack = append(invocation.CallStack, def.FullName)
	return nil
}

func (rt *LogicRuntime) endCall(def *ExportDef, invocation *Invocation) {
	for i := len(invocation.CallStack) - 1; i >= 0; i-- {
		if invocation.CallStack[i] == def.FullName {
			invocation.CallStack = append(invocation.CallStack[:i], invocation.CallStack[i+1:]...)
			return
		}
	}
}

// EvaluateComputed evaluates a pure computed export (Layer P).
func (rt *LogicRuntime) EvaluateComputed(fullName string, values []any, scope expressions.ExpressionScope) (any, error) {
	def, err := rt.resolveExport(fullName)
	if err != nil {
		return nil, err
	}
	if def.Kind != "computed" {
		return nil, logicError("LOGIC_REF_KIND_MISMATCH", "Logic export '"+fullName+"' is a handler, not a computed.")
	}
	invocation := &Invocation{Steps: 0, CallStack: []string{}}
	return rt.runComputed(def, values, scope, invocation)
}

func (rt *LogicRuntime) runComputed(def *ExportDef, values []any, scope expressions.ExpressionScope, invocation *Invocation) (any, error) {
	if err := rt.beginCall(def, invocation); err != nil {
		return nil, err
	}
	defer rt.endCall(def, invocation)
	frame, err := rt.createFrame(def, values, scope, invocation)
	if err != nil {
		return nil, err
	}
	return rt.evalComputedBody(def, frame)
}

// ExecuteHandler executes a Layer H handler export and normalizes its return
// into an ActionResult object.
func (rt *LogicRuntime) ExecuteHandler(fullName string, values []any, scope expressions.ExpressionScope) (map[string]any, error) {
	def, err := rt.resolveExport(fullName)
	if err != nil {
		return nil, err
	}
	if def.Kind != "handler" {
		return nil, logicError("LOGIC_REF_KIND_MISMATCH", "Logic export '"+fullName+"' is a computed, not a handler.")
	}
	invocation := &Invocation{Steps: 0, CallStack: []string{}}
	if err := rt.beginCall(def, invocation); err != nil {
		return nil, err
	}
	defer rt.endCall(def, invocation)
	frame, err := rt.createFrame(def, values, scope, invocation)
	if err != nil {
		return nil, err
	}
	rawSteps, _ := def.Body["steps"]
	value, err := rt.runSteps(rawSteps, frame, "handler", 0)
	if err != nil {
		return nil, err
	}
	data := value
	if isUndefined(value) {
		data = nil
	}
	return map[string]any{"ok": true, "data": data}, nil
}

// HasExport reports whether an export exists (any kind).
func (rt *LogicRuntime) HasExport(fullName string) bool {
	_, ok := rt.exports[fullName]
	return ok
}

// ExportKind returns "computed", "handler", or "" when missing.
func (rt *LogicRuntime) ExportKind(fullName string) string {
	def, ok := rt.exports[fullName]
	if !ok {
		return ""
	}
	return def.Kind
}

// ExportParams returns the declared params of an export.
func (rt *LogicRuntime) ExportParams(fullName string) []string {
	def, ok := rt.exports[fullName]
	if !ok {
		return nil
	}
	return def.Params
}

// FunctionsHook builds the EvaluateHost.functions map for computed calls.
func (rt *LogicRuntime) FunctionsHook(invocation *Invocation) map[string]func(expressions.LogicFunctionCall) (any, error) {
	hook := map[string]func(expressions.LogicFunctionCall) (any, error){}
	for _, name := range rt.ComputedFunctionNames() {
		exportName := name
		hook[name] = func(call expressions.LogicFunctionCall) (any, error) {
			if invocation != nil {
				def, err := rt.resolveExport(exportName)
				if err != nil {
					return nil, err
				}
				if def.Kind != "computed" {
					return nil, logicError("LOGIC_REF_KIND_MISMATCH", "Logic export '"+exportName+"' is a handler, not a computed.")
				}
				return rt.runComputed(def, call.Args, call.Scope, invocation)
			}
			return rt.EvaluateComputed(exportName, call.Args, call.Scope)
		}
	}
	return hook
}

// HostWithFunctions merges computed-call hooks into a host, preserving
// caller-provided functions.
func (rt *LogicRuntime) HostWithFunctions(base expressions.EvaluateHost, invocation *Invocation) expressions.EvaluateHost {
	merged := map[string]func(expressions.LogicFunctionCall) (any, error){}
	for name, fn := range rt.FunctionsHook(invocation) {
		merged[name] = fn
	}
	for name, fn := range base.Functions {
		merged[name] = fn
	}
	base.Functions = merged
	return base
}

func (rt *LogicRuntime) evalComputedBody(def *ExportDef, frame *Frame) (any, error) {
	if rawExpr, hasExpr := def.Body["expr"]; hasExpr {
		return rt.evalExpressionValue(rawExpr, frame, "computed")
	}
	rawSteps, _ := def.Body["steps"]
	out, err := rt.runStepsSync(rawSteps, frame, "computed", 0)
	if err != nil {
		return nil, err
	}
	if isUndefined(out) {
		return nil, nil
	}
	return out, nil
}

func (rt *LogicRuntime) scopeFor(frame *Frame) expressions.ExpressionScope {
	scope := frame.Scope
	scope.Args = frame.Args
	return scope
}

func (rt *LogicRuntime) evalAST(ast any, frame *Frame) (any, error) {
	check := expressions.ValidateExpression(ast, &expressions.ValidateExpressionOptions{
		AllowedFunctions: rt.ComputedFunctionNames(),
	})
	if !check.Valid {
		if len(check.Errors) > 0 {
			return nil, check.Errors[0]
		}
		return nil, expressions.ExprError("EXPR_NODE_INVALID", "Expression is invalid.", nil)
	}
	scope := rt.scopeFor(frame)
	host := rt.HostWithFunctions(frame.Host, frame.Invocation)
	return expressions.EvaluateExpression(ast, &scope, &host)
}

func (rt *LogicRuntime) evalExpressionValue(raw any, frame *Frame, layer string) (any, error) {
	var ast any
	if text, ok := raw.(string); ok {
		parsed, err := expressions.ParseExpressionText(text, nil)
		if err != nil {
			return nil, logicError("LOGIC_EVAL_FAILED", "Invalid expression text in "+layer+" export.")
		}
		ast = parsed
	} else if record, ok := raw.(map[string]any); ok {
		if _, ok := record["kind"].(string); ok {
			ast = record
		} else {
			return nil, logicError("LOGIC_EVAL_FAILED", "Expression position must be text or a canonical AST.")
		}
	} else {
		return nil, logicError("LOGIC_EVAL_FAILED", "Expression position must be text or a canonical AST.")
	}
	return rt.evalAST(ast, frame)
}

func (rt *LogicRuntime) evalValuePosition(raw any, frame *Frame) (any, error) {
	if record, ok := raw.(map[string]any); ok {
		if isCompiledValue(record) {
			return rt.evalCompiledValue(record, frame)
		}
		_, hasExpr := record["$expr"]
		_, hasLiteral := record["$literal"]
		_, hasBind := record["$bind"]
		if hasExpr || hasLiteral || hasBind {
			compiled := value.CompileValue(raw, "value", &value.CanonicalizeOptions{
				AllowedFunctions: boolSet(rt.ComputedFunctionNames()),
			})
			for _, diagnostic := range compiled.Diagnostics {
				if diagnostic.Severity == "error" {
					return nil, logicError(diagnostic.Code, diagnostic.Message)
				}
			}
			return rt.evalCompiledValueRecord(compiled.Value, frame)
		}
	}
	if items, ok := raw.([]any); ok {
		out := make([]any, 0, len(items))
		for _, item := range items {
			itemValue, err := rt.evalValuePosition(item, frame)
			if err != nil {
				return nil, err
			}
			out = append(out, itemValue)
		}
		return out, nil
	}
	if record, ok := raw.(map[string]any); ok {
		out := map[string]any{}
		for _, key := range sortedStringKeys(record) {
			child, err := rt.evalValuePosition(record[key], frame)
			if err != nil {
				return nil, err
			}
			out[key] = child
		}
		return out, nil
	}
	return expressions.CloneJSON(raw), nil
}

func boolSet(items []string) map[string]bool {
	out := make(map[string]bool, len(items))
	for _, item := range items {
		out[item] = true
	}
	return out
}

func isCompiledValue(raw map[string]any) bool {
	kind, ok := raw["kind"].(string)
	if !ok {
		return false
	}
	switch kind {
	case value.KindLiteral, value.KindExpr, value.KindBind, value.KindObject, value.KindArray:
		return true
	}
	return false
}

func (rt *LogicRuntime) evalCompiledValue(raw map[string]any, frame *Frame) (any, error) {
	kind, _ := raw["kind"].(string)
	switch kind {
	case value.KindLiteral:
		return expressions.CloneJSON(raw["value"]), nil
	case value.KindExpr:
		return rt.evalAST(raw["ast"], frame)
	case value.KindBind:
		path, _ := raw["path"].(string)
		return nil, logicError("LOGIC_EVAL_FAILED", "$bind is not valid inside logic steps (got '"+path+"').")
	case value.KindArray:
		items, _ := raw["items"].([]any)
		out := make([]any, 0, len(items))
		for _, item := range items {
			itemRecord, _ := item.(map[string]any)
			resolved, err := rt.evalCompiledValue(itemRecord, frame)
			if err != nil {
				return nil, err
			}
			out = append(out, resolved)
		}
		return out, nil
	case value.KindObject:
		object, _ := raw["value"].(map[string]any)
		out := map[string]any{}
		for _, key := range sortedStringKeys(object) {
			child, _ := object[key].(map[string]any)
			resolved, err := rt.evalCompiledValue(child, frame)
			if err != nil {
				return nil, err
			}
			out[key] = resolved
		}
		return out, nil
	}
	return nil, logicError("LOGIC_EVAL_FAILED", "Unknown compiled value kind.")
}

func (rt *LogicRuntime) evalCompiledValueRecord(compiled *value.CompiledValue, frame *Frame) (any, error) {
	if compiled == nil {
		return nil, nil
	}
	switch compiled.Kind {
	case value.KindLiteral:
		return expressions.CloneJSON(compiled.Value), nil
	case value.KindExpr:
		return rt.evalAST(compiled.AST, frame)
	case value.KindBind:
		return nil, logicError("LOGIC_EVAL_FAILED", "$bind is not valid inside logic steps (got '"+compiled.Path+"').")
	case value.KindArray:
		out := make([]any, 0, len(compiled.Items))
		for _, item := range compiled.Items {
			resolved, err := rt.evalCompiledValueRecord(item, frame)
			if err != nil {
				return nil, err
			}
			out = append(out, resolved)
		}
		return out, nil
	case value.KindObject:
		keys := make([]string, 0, len(compiled.Object))
		for key := range compiled.Object {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		out := map[string]any{}
		for _, key := range keys {
			resolved, err := rt.evalCompiledValueRecord(compiled.Object[key], frame)
			if err != nil {
				return nil, err
			}
			out[key] = resolved
		}
		return out, nil
	}
	return nil, nil
}

func (rt *LogicRuntime) countStep(invocation *Invocation, depth int) error {
	if depth > LogicMaxDepth {
		return logicError("LOGIC_DEPTH_EXCEEDED", "Statement depth exceeds "+strconv.Itoa(LogicMaxDepth)+".")
	}
	invocation.Steps++
	if invocation.Steps > LogicMaxSteps {
		return logicError("LOGIC_STEP_BUDGET_EXCEEDED", "Step budget of "+strconv.Itoa(LogicMaxSteps)+" exceeded.")
	}
	return nil
}

func (rt *LogicRuntime) asStepList(raw any, what string) ([]map[string]any, error) {
	if items, ok := raw.([]any); ok {
		if len(items) == 0 {
			return nil, logicError("LOGIC_SCHEMA_INVALID", what+" must be a non-empty step list.")
		}
		out := make([]map[string]any, 0, len(items))
		for _, item := range items {
			record, ok := item.(map[string]any)
			if !ok {
				return nil, logicError("LOGIC_SCHEMA_INVALID", what+" step must be an object.")
			}
			out = append(out, record)
		}
		return out, nil
	}
	if record, ok := raw.(map[string]any); ok {
		return []map[string]any{record}, nil
	}
	return nil, logicError("LOGIC_SCHEMA_INVALID", what+" must be a step or a non-empty step list.")
}

func (rt *LogicRuntime) checkForbidden(step map[string]any) error {
	for _, key := range sortedStringKeys(step) {
		if forbiddenStepKeys[key] {
			return logicError("LOGIC_FORBIDDEN_CONSTRUCT", "Forbidden logic construct '"+key+"'.")
		}
	}
	return nil
}

func (rt *LogicRuntime) checkBindingName(name string) error {
	if !exportNameRe.MatchString(name) {
		return logicError("LOGIC_SCHEMA_INVALID", "Invalid binding name '"+name+"'.")
	}
	if reservedArgs[name] || reservedNames[name] {
		return logicError("LOGIC_NAME_SHADOWED", "Binding name '"+name+"' shadows a reserved name.")
	}
	return nil
}

func (rt *LogicRuntime) enterScope(frame *Frame, bindings [][2]any, allowParamShadow bool) (*LexicalScope, error) {
	scope := &LexicalScope{Names: map[string]bool{}, Saved: []savedBinding{}}
	frame.Scopes = append(frame.Scopes, scope)
	for _, binding := range bindings {
		name, _ := binding[0].(string)
		if err := rt.bindInScope(frame, scope, name, binding[1], allowParamShadow); err != nil {
			rt.exitScope(frame, scope)
			return nil, err
		}
	}
	return scope, nil
}

func (rt *LogicRuntime) exitScope(frame *Frame, scope *LexicalScope) {
	for i := len(scope.Saved) - 1; i >= 0; i-- {
		entry := scope.Saved[i]
		if entry.had {
			frame.Args[entry.name] = entry.previous
		} else {
			delete(frame.Args, entry.name)
		}
	}
	for i := len(frame.Scopes) - 1; i >= 0; i-- {
		if frame.Scopes[i] == scope {
			frame.Scopes = append(frame.Scopes[:i], frame.Scopes[i+1:]...)
			break
		}
	}
}

func (rt *LogicRuntime) bindInScope(frame *Frame, scope *LexicalScope, name string, value any, allowParamShadow bool) error {
	if err := rt.checkBindingName(name); err != nil {
		return err
	}
	if scope.Names[name] {
		return logicError("LOGIC_NAME_DUPLICATE", "Binding '"+name+"' is declared twice in the same scope.")
	}
	if !allowParamShadow && frame.ParamNames[name] {
		return logicError("LOGIC_NAME_DUPLICATE", "Binding '"+name+"' duplicates a parameter.")
	}
	if frame.AliasNames[name] {
		return logicError("LOGIC_NAME_SHADOWED", "Binding '"+name+"' shadows a module alias.")
	}
	if len(scope.Names) >= LogicMaxScopeBindings {
		return logicError("LOGIC_DEPTH_EXCEEDED", "Lexical scope exceeds "+strconv.Itoa(LogicMaxScopeBindings)+" bindings.")
	}
	scope.Names[name] = true
	previous, had := frame.Args[name]
	scope.Saved = append(scope.Saved, savedBinding{name: name, had: had, previous: previous})
	frame.Args[name] = value
	return nil
}

func (rt *LogicRuntime) declareLet(frame *Frame, name string, value any) error {
	if !exportNameRe.MatchString(name) {
		return logicError("LOGIC_SCHEMA_INVALID", "Invalid let name '"+name+"'.")
	}
	if reservedArgs[name] || reservedNames[name] || frame.AliasNames[name] {
		return logicError("LOGIC_NAME_SHADOWED", "Let name '"+name+"' shadows a reserved name or alias.")
	}
	if len(frame.Scopes) == 0 {
		return logicError("LOGIC_EVAL_FAILED", "No active lexical scope for let.")
	}
	scope := frame.Scopes[len(frame.Scopes)-1]
	if scope.Names[name] {
		return logicError("LOGIC_NAME_DUPLICATE", "Binding '"+name+"' is declared twice in the same scope.")
	}
	if frame.ParamNames[name] {
		return logicError("LOGIC_NAME_DUPLICATE", "Binding '"+name+"' duplicates a parameter.")
	}
	if len(scope.Names) >= LogicMaxScopeBindings {
		return logicError("LOGIC_DEPTH_EXCEEDED", "Lexical scope exceeds "+strconv.Itoa(LogicMaxScopeBindings)+" bindings.")
	}
	scope.Names[name] = true
	previous, had := frame.Args[name]
	scope.Saved = append(scope.Saved, savedBinding{name: name, had: had, previous: previous})
	frame.Args[name] = value
	return nil
}

func (rt *LogicRuntime) runStepsSync(raw any, frame *Frame, layer string, depth int) (any, error) {
	steps, err := rt.asStepList(raw, "steps")
	if err != nil {
		return nil, err
	}
	for _, step := range steps {
		out, err := rt.execStepSync(step, frame, layer, depth)
		if err != nil {
			return nil, err
		}
		if !isUndefined(out) {
			return out, nil
		}
	}
	return Undefined, nil
}

func (rt *LogicRuntime) branchesOf(step map[string]any) ([]map[string]any, error) {
	if _, ok := step["then"]; !ok {
		return nil, logicError("LOGIC_SCHEMA_INVALID", "if step requires then.")
	}
	branches := []map[string]any{{"when": step["if"], "then": step["then"]}}
	if rawElif, present := step["elif"]; present && rawElif != nil {
		elif, ok := rawElif.([]any)
		if !ok || len(elif) == 0 {
			return nil, logicError("LOGIC_SCHEMA_INVALID", "elif must be a non-empty array.")
		}
		for _, branchValue := range elif {
			branch, ok := branchValue.(map[string]any)
			if !ok {
				return nil, logicError("LOGIC_SCHEMA_INVALID", "elif branch requires when and then.")
			}
			_, hasWhen := branch["when"]
			_, hasThen := branch["then"]
			if !hasWhen || !hasThen {
				return nil, logicError("LOGIC_SCHEMA_INVALID", "elif branch requires when and then.")
			}
			branches = append(branches, map[string]any{"when": branch["when"], "then": branch["then"]})
		}
	} else if present {
		return nil, logicError("LOGIC_SCHEMA_INVALID", "elif must be a non-empty array.")
	}
	return branches, nil
}

func (rt *LogicRuntime) evalLetStep(step map[string]any, frame *Frame, layer string) error {
	name, ok := step["let"].(string)
	if !ok {
		return logicError("LOGIC_SCHEMA_INVALID", "let requires a string name.")
	}
	_, hasExpr := step["expr"]
	_, hasValue := step["value"]
	if hasExpr == hasValue {
		return logicError("LOGIC_SCHEMA_INVALID", "let requires exactly one of expr or value.")
	}
	var resolved any
	if hasExpr {
		value, err := rt.evalExpressionValue(step["expr"], frame, layer)
		if err != nil {
			return err
		}
		resolved = value
	} else {
		resolved = expressions.CloneJSON(step["value"])
	}
	return rt.declareLet(frame, name, resolved)
}

type forEachInfo struct {
	itemName  string
	indexName string
	hasIndex  bool
	items     []any
}

func (rt *LogicRuntime) forEachItems(step map[string]any, frame *Frame, layer string) (*forEachInfo, error) {
	itemName, ok := step["forEach"].(string)
	if !ok {
		return nil, logicError("LOGIC_SCHEMA_INVALID", "forEach requires a string item name.")
	}
	if _, ok := step["in"]; !ok {
		return nil, logicError("LOGIC_SCHEMA_INVALID", "forEach step requires in.")
	}
	if _, ok := step["steps"]; !ok {
		return nil, logicError("LOGIC_SCHEMA_INVALID", "forEach step requires steps.")
	}
	indexName := ""
	hasIndex := false
	if rawIndex, ok := step["index"].(string); ok {
		indexName = rawIndex
		hasIndex = true
	}
	if err := rt.checkBindingName(itemName); err != nil {
		return nil, err
	}
	if hasIndex {
		if err := rt.checkBindingName(indexName); err != nil {
			return nil, err
		}
		if indexName == itemName {
			return nil, logicError("LOGIC_NAME_DUPLICATE", "forEach item and index both use '"+itemName+"'.")
		}
	}
	itemsValue, err := rt.evalExpressionValue(step["in"], frame, layer)
	if err != nil {
		return nil, err
	}
	items, ok := itemsValue.([]any)
	if !ok {
		return nil, logicError("LOGIC_LOOP_NOT_ARRAY", "forEach requires an array value.")
	}
	if len(items) > LogicMaxIterations {
		return nil, logicError("LOGIC_LOOP_LIMIT_EXCEEDED", "forEach exceeds "+strconv.Itoa(LogicMaxIterations)+" iterations.")
	}
	return &forEachInfo{itemName: itemName, indexName: indexName, hasIndex: hasIndex, items: items}, nil
}

type forRangeInfo struct {
	indexName string
	from      float64
	stepSize  float64
	count     int
}

func (rt *LogicRuntime) evalRangeValue(raw any, frame *Frame, layer string) (any, error) {
	if _, ok := raw.(float64); ok {
		return raw, nil
	}
	if _, ok := raw.(string); ok {
		return rt.evalExpressionValue(raw, frame, layer)
	}
	if record, ok := raw.(map[string]any); ok {
		if _, ok := record["kind"].(string); ok {
			return rt.evalExpressionValue(raw, frame, layer)
		}
	}
	return rt.evalValuePosition(raw, frame)
}

func (rt *LogicRuntime) forRange(step map[string]any, frame *Frame, layer string) (*forRangeInfo, error) {
	indexName, ok := step["for"].(string)
	if !ok {
		return nil, logicError("LOGIC_SCHEMA_INVALID", "for requires a string index name.")
	}
	if err := rt.checkBindingName(indexName); err != nil {
		return nil, err
	}
	if _, ok := step["from"]; !ok {
		return nil, logicError("LOGIC_SCHEMA_INVALID", "for step requires from and to.")
	}
	if _, ok := step["to"]; !ok {
		return nil, logicError("LOGIC_SCHEMA_INVALID", "for step requires from and to.")
	}
	if _, ok := step["steps"]; !ok {
		return nil, logicError("LOGIC_SCHEMA_INVALID", "for step requires steps.")
	}
	rawFrom, err := rt.evalRangeValue(step["from"], frame, layer)
	if err != nil {
		return nil, err
	}
	rawTo, err := rt.evalRangeValue(step["to"], frame, layer)
	if err != nil {
		return nil, err
	}
	var rawStep any = float64(1)
	if stepSizeValue, present := step["step"]; present {
		rawStep, err = rt.evalRangeValue(stepSizeValue, frame, layer)
		if err != nil {
			return nil, err
		}
	}
	from, fromOk := rawFrom.(float64)
	to, toOk := rawTo.(float64)
	stepSize, stepOk := rawStep.(float64)
	isInt := func(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) && math.Trunc(v) == v }
	if !fromOk || !toOk || !stepOk || !isInt(from) || !isInt(to) || !isInt(stepSize) || stepSize == 0 {
		return nil, logicError("LOGIC_LOOP_INVALID_RANGE", "for range/step must be non-zero integers.")
	}
	var count float64
	if stepSize > 0 {
		count = math.Max(0, math.Ceil((to-from)/stepSize))
	} else {
		count = math.Max(0, math.Ceil((from-to)/-stepSize))
	}
	if count > LogicMaxIterations {
		return nil, logicError("LOGIC_LOOP_LIMIT_EXCEEDED", "for exceeds "+strconv.Itoa(LogicMaxIterations)+" iterations.")
	}
	return &forRangeInfo{indexName: indexName, from: from, stepSize: stepSize, count: int(count)}, nil
}

func (rt *LogicRuntime) execStepSync(step map[string]any, frame *Frame, layer string, depth int) (any, error) {
	if err := rt.countStep(frame.Invocation, depth); err != nil {
		return nil, err
	}
	if err := rt.checkForbidden(step); err != nil {
		return nil, err
	}
	if _, ok := step["callAction"]; ok {
		if layer == "computed" {
			return nil, logicError("LOGIC_CALLACTION_ACTION_INVALID", "callAction is forbidden inside a computed export.")
		}
		return nil, logicError("LOGIC_EVAL_FAILED", "callAction requires handler execution (async).")
	}
	if _, ok := step["if"]; ok {
		branches, err := rt.branchesOf(step)
		if err != nil {
			return nil, err
		}
		for _, branch := range branches {
			cond, err := rt.evalCondition(branch["when"], frame)
			if err != nil {
				return nil, err
			}
			if cond {
				scope, err := rt.enterScope(frame, nil, false)
				if err != nil {
					return nil, err
				}
				out, runErr := rt.runStepsSync(branch["then"], frame, layer, depth+1)
				rt.exitScope(frame, scope)
				return out, runErr
			}
		}
		if elseValue, ok := step["else"]; ok {
			scope, err := rt.enterScope(frame, nil, false)
			if err != nil {
				return nil, err
			}
			out, runErr := rt.runStepsSync(elseValue, frame, layer, depth+1)
			rt.exitScope(frame, scope)
			return out, runErr
		}
		return Undefined, nil
	}
	if _, ok := step["let"]; ok {
		if err := rt.evalLetStep(step, frame, layer); err != nil {
			return nil, err
		}
		return Undefined, nil
	}
	if ret, ok := step["return"]; ok {
		return rt.evalValuePosition(ret, frame)
	}
	if _, ok := step["forEach"]; ok {
		info, err := rt.forEachItems(step, frame, layer)
		if err != nil {
			return nil, err
		}
		if len(info.items) == 0 {
			if emptyValue, ok := step["empty"]; ok {
				scope, err := rt.enterScope(frame, nil, false)
				if err != nil {
					return nil, err
				}
				out, runErr := rt.runStepsSync(emptyValue, frame, layer, depth+1)
				rt.exitScope(frame, scope)
				return out, runErr
			}
			return Undefined, nil
		}
		for index, item := range info.items {
			bindings := [][2]any{{info.itemName, item}}
			if info.hasIndex {
				bindings = append(bindings, [2]any{info.indexName, float64(index)})
			}
			scope, err := rt.enterScope(frame, bindings, true)
			if err != nil {
				return nil, err
			}
			out, runErr := rt.runStepsSync(step["steps"], frame, layer, depth+1)
			rt.exitScope(frame, scope)
			if runErr != nil {
				return nil, runErr
			}
			if !isUndefined(out) {
				return out, nil
			}
		}
		return Undefined, nil
	}
	if _, ok := step["for"]; ok {
		info, err := rt.forRange(step, frame, layer)
		if err != nil {
			return nil, err
		}
		if info.count == 0 {
			if emptyValue, ok := step["empty"]; ok {
				scope, err := rt.enterScope(frame, nil, false)
				if err != nil {
					return nil, err
				}
				out, runErr := rt.runStepsSync(emptyValue, frame, layer, depth+1)
				rt.exitScope(frame, scope)
				return out, runErr
			}
			return Undefined, nil
		}
		for k := 0; k < info.count; k++ {
			scope, err := rt.enterScope(frame, [][2]any{{info.indexName, info.from + float64(k)*info.stepSize}}, true)
			if err != nil {
				return nil, err
			}
			out, runErr := rt.runStepsSync(step["steps"], frame, layer, depth+1)
			rt.exitScope(frame, scope)
			if runErr != nil {
				return nil, runErr
			}
			if !isUndefined(out) {
				return out, nil
			}
		}
		return Undefined, nil
	}
	if _, ok := step["switch"]; ok {
		selected, has, err := rt.selectSwitchCase(step, frame, layer)
		if err != nil {
			return nil, err
		}
		if !has {
			return Undefined, nil
		}
		scope, err := rt.enterScope(frame, nil, false)
		if err != nil {
			return nil, err
		}
		out, runErr := rt.runStepsSync(selected, frame, layer, depth+1)
		rt.exitScope(frame, scope)
		return out, runErr
	}
	if _, ok := step["match"]; ok {
		selected, has, err := rt.selectMatchCase(step, frame)
		if err != nil {
			return nil, err
		}
		if !has {
			return Undefined, nil
		}
		scope, err := rt.enterScope(frame, nil, false)
		if err != nil {
			return nil, err
		}
		out, runErr := rt.runStepsSync(selected, frame, layer, depth+1)
		rt.exitScope(frame, scope)
		return out, runErr
	}
	keys := sortedStringKeys(step)
	keyText := strings.Join(keys, ", ")
	if keyText == "" {
		keyText = "none"
	}
	return nil, logicError("LOGIC_STATEMENT_NOT_ALLOWED", "Unknown logic step (keys: "+keyText+").")
}

func (rt *LogicRuntime) selectSwitchCase(step map[string]any, frame *Frame, layer string) (any, bool, error) {
	if _, ok := step["switch"]; !ok {
		return nil, false, logicError("LOGIC_SCHEMA_INVALID", "switch step requires a subject.")
	}
	cases, ok := step["cases"].([]any)
	if !ok || len(cases) == 0 {
		return nil, false, logicError("LOGIC_SCHEMA_INVALID", "switch step requires non-empty cases.")
	}
	subject, err := rt.evalExpressionValue(step["switch"], frame, layer)
	if err != nil {
		return nil, false, err
	}
	for _, caseValue := range cases {
		caseEntry, ok := caseValue.(map[string]any)
		if !ok {
			return nil, false, logicError("LOGIC_SCHEMA_INVALID", "switch case requires when and then.")
		}
		_, hasWhen := caseEntry["when"]
		_, hasThen := caseEntry["then"]
		if !hasWhen || !hasThen {
			return nil, false, logicError("LOGIC_SCHEMA_INVALID", "switch case requires when and then.")
		}
		whenValue, err := rt.evalValuePosition(caseEntry["when"], frame)
		if err != nil {
			return nil, false, err
		}
		if expressions.DeepEqual(subject, whenValue) {
			return caseEntry["then"], true, nil
		}
	}
	if defaultStep, ok := step["default"]; ok {
		return defaultStep, true, nil
	}
	return nil, false, nil
}

func (rt *LogicRuntime) selectMatchCase(step map[string]any, frame *Frame) (any, bool, error) {
	cases, ok := step["match"].([]any)
	if !ok || len(cases) == 0 {
		return nil, false, logicError("LOGIC_SCHEMA_INVALID", "match step requires non-empty cases.")
	}
	for _, caseValue := range cases {
		caseEntry, ok := caseValue.(map[string]any)
		if !ok {
			return nil, false, logicError("LOGIC_SCHEMA_INVALID", "match case requires when and then.")
		}
		_, hasWhen := caseEntry["when"]
		_, hasThen := caseEntry["then"]
		if !hasWhen || !hasThen {
			return nil, false, logicError("LOGIC_SCHEMA_INVALID", "match case requires when and then.")
		}
		cond, err := rt.evalCondition(caseEntry["when"], frame)
		if err != nil {
			return nil, false, err
		}
		if cond {
			return caseEntry["then"], true, nil
		}
	}
	if defaultStep, ok := step["default"]; ok {
		return defaultStep, true, nil
	}
	return nil, false, nil
}

func (rt *LogicRuntime) evalCondition(raw any, frame *Frame) (bool, error) {
	if b, ok := raw.(bool); ok {
		return b, nil
	}
	var resolved any
	var err error
	if record, ok := raw.(map[string]any); ok {
		if _, hasKind := record["kind"].(string); hasKind {
			resolved, err = rt.evalAST(record, frame)
		} else {
			resolved, err = rt.evalValuePosition(raw, frame)
		}
	} else if _, ok := raw.(string); ok {
		resolved, err = rt.evalExpressionValue(raw, frame, "handler")
	} else {
		resolved, err = rt.evalValuePosition(raw, frame)
	}
	if err != nil {
		return false, err
	}
	condition, ok := resolved.(bool)
	if !ok {
		return false, logicError("LOGIC_CONDITION_NOT_BOOLEAN", "Condition must evaluate to a boolean.")
	}
	return condition, nil
}

func (rt *LogicRuntime) runSteps(raw any, frame *Frame, layer string, depth int) (any, error) {
	steps, err := rt.asStepList(raw, "steps")
	if err != nil {
		return nil, err
	}
	for _, step := range steps {
		out, err := rt.execStep(step, frame, layer, depth)
		if err != nil {
			return nil, err
		}
		if !isUndefined(out) {
			return out, nil
		}
	}
	return Undefined, nil
}

func (rt *LogicRuntime) execStep(step map[string]any, frame *Frame, layer string, depth int) (any, error) {
	if err := rt.countStep(frame.Invocation, depth); err != nil {
		return nil, err
	}
	if err := rt.checkForbidden(step); err != nil {
		return nil, err
	}
	if _, ok := step["callAction"]; ok {
		return rt.execCallAction(step, frame)
	}
	if _, ok := step["if"]; ok {
		branches, err := rt.branchesOf(step)
		if err != nil {
			return nil, err
		}
		for _, branch := range branches {
			cond, err := rt.evalCondition(branch["when"], frame)
			if err != nil {
				return nil, err
			}
			if cond {
				scope, err := rt.enterScope(frame, nil, false)
				if err != nil {
					return nil, err
				}
				out, runErr := rt.runSteps(branch["then"], frame, layer, depth+1)
				rt.exitScope(frame, scope)
				return out, runErr
			}
		}
		if elseValue, ok := step["else"]; ok {
			scope, err := rt.enterScope(frame, nil, false)
			if err != nil {
				return nil, err
			}
			out, runErr := rt.runSteps(elseValue, frame, layer, depth+1)
			rt.exitScope(frame, scope)
			return out, runErr
		}
		return Undefined, nil
	}
	if _, ok := step["let"]; ok {
		if err := rt.evalLetStep(step, frame, layer); err != nil {
			return nil, err
		}
		return Undefined, nil
	}
	if ret, ok := step["return"]; ok {
		return rt.evalValuePosition(ret, frame)
	}
	if _, ok := step["forEach"]; ok {
		info, err := rt.forEachItems(step, frame, layer)
		if err != nil {
			return nil, err
		}
		if len(info.items) == 0 {
			if emptyValue, ok := step["empty"]; ok {
				scope, err := rt.enterScope(frame, nil, false)
				if err != nil {
					return nil, err
				}
				out, runErr := rt.runSteps(emptyValue, frame, layer, depth+1)
				rt.exitScope(frame, scope)
				return out, runErr
			}
			return Undefined, nil
		}
		for index, item := range info.items {
			bindings := [][2]any{{info.itemName, item}}
			if info.hasIndex {
				bindings = append(bindings, [2]any{info.indexName, float64(index)})
			}
			scope, err := rt.enterScope(frame, bindings, true)
			if err != nil {
				return nil, err
			}
			out, runErr := rt.runSteps(step["steps"], frame, layer, depth+1)
			rt.exitScope(frame, scope)
			if runErr != nil {
				return nil, runErr
			}
			if !isUndefined(out) {
				return out, nil
			}
		}
		return Undefined, nil
	}
	if _, ok := step["for"]; ok {
		info, err := rt.forRange(step, frame, layer)
		if err != nil {
			return nil, err
		}
		if info.count == 0 {
			if emptyValue, ok := step["empty"]; ok {
				scope, err := rt.enterScope(frame, nil, false)
				if err != nil {
					return nil, err
				}
				out, runErr := rt.runSteps(emptyValue, frame, layer, depth+1)
				rt.exitScope(frame, scope)
				return out, runErr
			}
			return Undefined, nil
		}
		for k := 0; k < info.count; k++ {
			scope, err := rt.enterScope(frame, [][2]any{{info.indexName, info.from + float64(k)*info.stepSize}}, true)
			if err != nil {
				return nil, err
			}
			out, runErr := rt.runSteps(step["steps"], frame, layer, depth+1)
			rt.exitScope(frame, scope)
			if runErr != nil {
				return nil, runErr
			}
			if !isUndefined(out) {
				return out, nil
			}
		}
		return Undefined, nil
	}
	if _, ok := step["switch"]; ok {
		selected, has, err := rt.selectSwitchCase(step, frame, layer)
		if err != nil {
			return nil, err
		}
		if !has {
			return Undefined, nil
		}
		scope, err := rt.enterScope(frame, nil, false)
		if err != nil {
			return nil, err
		}
		out, runErr := rt.runSteps(selected, frame, layer, depth+1)
		rt.exitScope(frame, scope)
		return out, runErr
	}
	if _, ok := step["match"]; ok {
		selected, has, err := rt.selectMatchCase(step, frame)
		if err != nil {
			return nil, err
		}
		if !has {
			return Undefined, nil
		}
		scope, err := rt.enterScope(frame, nil, false)
		if err != nil {
			return nil, err
		}
		out, runErr := rt.runSteps(selected, frame, layer, depth+1)
		rt.exitScope(frame, scope)
		return out, runErr
	}
	keys := sortedStringKeys(step)
	keyText := strings.Join(keys, ", ")
	if keyText == "" {
		keyText = "none"
	}
	return nil, logicError("LOGIC_STATEMENT_NOT_ALLOWED", "Unknown logic step (keys: "+keyText+").")
}

func (rt *LogicRuntime) execCallAction(step map[string]any, frame *Frame) (any, error) {
	descriptor, ok := step["callAction"].(map[string]any)
	if !ok {
		return nil, logicError("LOGIC_CALLACTION_ACTION_INVALID", "callAction descriptor must be an object.")
	}
	if !isAllowedActionType(descriptor["type"]) {
		return nil, logicError("LOGIC_CALLACTION_ACTION_INVALID", "callAction type '"+jsString(descriptor["type"])+"' is not allowed in logic (only operation/ref/local).")
	}
	if rt.callAction == nil {
		return nil, logicError("ACTION_HANDLER_MISSING", "No callAction delegate is configured for logic execution.")
	}
	cloned, _ := expressions.CloneJSON(descriptor).(map[string]any)
	result, err := rt.callAction(cloned, rt.scopeFor(frame))
	if err != nil {
		return nil, err
	}
	if rawName, hasResult := step["result"]; hasResult {
		name, ok := rawName.(string)
		if !ok {
			return nil, logicError("LOGIC_SCHEMA_INVALID", "callAction result must be a string name.")
		}
		if err := rt.declareLet(frame, name, result); err != nil {
			return nil, err
		}
	}
	return Undefined, nil
}
