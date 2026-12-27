package router

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/value"
)

type parsedLocation struct {
	path      string
	segments  []string
	query     map[string]string
	malformed bool
}

func hexValue(b byte) (int, bool) {
	switch {
	case b >= '0' && b <= '9':
		return int(b - '0'), true
	case b >= 'a' && b <= 'f':
		return int(b-'a') + 10, true
	case b >= 'A' && b <= 'F':
		return int(b-'A') + 10, true
	}
	return 0, false
}

// decodeComponent mirrors decodeComponent (decodeURIComponent with optional + as space).
func decodeComponent(text string, plusAsSpace bool) (string, bool) {
	source := text
	if plusAsSpace {
		source = strings.ReplaceAll(source, "+", " ")
	}
	out := make([]byte, 0, len(source))
	for i := 0; i < len(source); {
		ch := source[i]
		if ch == '%' {
			if i+2 >= len(source) {
				return "", false
			}
			hi, ok1 := hexValue(source[i+1])
			lo, ok2 := hexValue(source[i+2])
			if !ok1 || !ok2 {
				return "", false
			}
			out = append(out, byte(hi*16+lo))
			i += 3
			continue
		}
		out = append(out, ch)
		i++
	}
	if !utf8.Valid(out) {
		return "", false
	}
	return string(out), true
}

func parseQueryString(text string, query map[string]string) bool {
	if len(text) == 0 {
		return true
	}
	for _, pair := range strings.Split(text, "&") {
		if pair == "" {
			continue
		}
		eq := strings.IndexByte(pair, '=')
		rawKey := pair
		rawValue := ""
		if eq != -1 {
			rawKey = pair[:eq]
			rawValue = pair[eq+1:]
		}
		key, ok := decodeComponent(rawKey, true)
		if !ok {
			return false
		}
		val, ok := decodeComponent(rawValue, true)
		if !ok {
			return false
		}
		query[key] = val
	}
	return true
}

func parseLocation(location any) parsedLocation {
	rawPath := "/"
	var explicitQuery map[string]any
	switch v := location.(type) {
	case string:
		rawPath = v
	case RouterLocation:
		if v.Path != "" {
			rawPath = v.Path
		}
		if v.Query != nil {
			explicitQuery = map[string]any{}
			for k, val := range v.Query {
				explicitQuery[k] = val
			}
		}
	case *RouterLocation:
		if v != nil {
			if v.Path != "" {
				rawPath = v.Path
			}
			if v.Query != nil {
				explicitQuery = map[string]any{}
				for k, val := range v.Query {
					explicitQuery[k] = val
				}
			}
		}
	case map[string]any:
		if p, ok := v["path"].(string); ok {
			rawPath = p
		}
		if q, ok := v["query"].(map[string]any); ok {
			explicitQuery = q
		}
	}
	query := map[string]string{}
	malformed := false
	if questionIndex := strings.IndexByte(rawPath, '?'); questionIndex != -1 {
		queryText := rawPath[questionIndex+1:]
		rawPath = rawPath[:questionIndex]
		if !parseQueryString(queryText, query) {
			malformed = true
		}
	}
	if explicitQuery != nil {
		for _, key := range sortedKeys(explicitQuery) {
			val := explicitQuery[key]
			switch tv := val.(type) {
			case string:
				query[key] = tv
			case bool:
				if tv {
					query[key] = "true"
				} else {
					query[key] = "false"
				}
			default:
				if n, ok := asNumber(val); ok {
					query[key] = expressions.JSString(n)
				}
			}
		}
	}
	parts := strings.Split(rawPath, "/")
	segments := make([]string, 0, len(parts))
	for _, segment := range parts {
		if segment != "" {
			segments = append(segments, segment)
		}
	}
	path := "/"
	if len(segments) > 0 {
		path = "/" + strings.Join(segments, "/")
	}
	return parsedLocation{path: path, segments: segments, query: query, malformed: malformed}
}

type routeMatch struct {
	chain  []*CompiledRoute
	params map[string]string
}

func isTerminalRoute(route *CompiledRoute) bool {
	return route.To != nil || route.Redirect != nil
}

func matchNode(route *CompiledRoute, urlSegments []string, start int, inherited map[string]string) *routeMatch {
	params := map[string]string{}
	for k, v := range inherited {
		params[k] = v
	}
	position := start
	for _, segment := range route.Segments {
		if segment.Kind == "wildcard" {
			rest := []string{}
			for _, raw := range urlSegments[position:] {
				decoded, ok := decodeComponent(raw, false)
				if !ok {
					return nil
				}
				rest = append(rest, decoded)
			}
			params["*"] = strings.Join(rest, "/")
			return finishNode(route, urlSegments, len(urlSegments), params)
		}
		if position >= len(urlSegments) {
			return nil
		}
		raw := urlSegments[position]
		if segment.Kind == "static" {
			if raw != segment.Value {
				return nil
			}
		} else {
			decoded, ok := decodeComponent(raw, false)
			if !ok {
				return nil
			}
			params[segment.Name] = decoded
		}
		position++
	}
	return finishNode(route, urlSegments, position, params)
}

func finishNode(route *CompiledRoute, urlSegments []string, position int, params map[string]string) *routeMatch {
	consumedAll := position == len(urlSegments)
	if consumedAll && isTerminalRoute(route) {
		return &routeMatch{chain: []*CompiledRoute{route}, params: params}
	}
	if len(route.Children) > 0 {
		for _, child := range route.Children {
			matched := matchNode(child, urlSegments, position, params)
			if matched != nil {
				chain := make([]*CompiledRoute, 0, len(matched.chain)+1)
				chain = append(chain, route)
				chain = append(chain, matched.chain...)
				return &routeMatch{chain: chain, params: matched.params}
			}
		}
	}
	return nil
}

func findMatch(routes []*CompiledRoute, segments []string) *routeMatch {
	for _, route := range routes {
		if matched := matchNode(route, segments, 0, map[string]string{}); matched != nil {
			return matched
		}
	}
	return nil
}

func findByName(routes []*CompiledRoute, name string) []*CompiledRoute {
	for _, route := range routes {
		if route.Name != nil && *route.Name == name {
			return []*CompiledRoute{route}
		}
		if len(route.Children) > 0 {
			if found := findByName(route.Children, name); found != nil {
				chain := make([]*CompiledRoute, 0, len(found)+1)
				chain = append(chain, route)
				chain = append(chain, found...)
				return chain
			}
		}
	}
	return nil
}

type attemptContext struct {
	compiled *CompiledRouter
	options  *ResolveRouteOptions
	host     expressions.EvaluateHost
	clock    *RouterClock
}

type astEvalResult struct {
	ok      bool
	value   any
	code    string
	message string
}

func evalAst(ast any, scope *expressions.ExpressionScope, host *expressions.EvaluateHost) astEvalResult {
	val, err := expressions.EvaluateExpression(ast, scope, host)
	if err != nil {
		if exprErr, ok := expressions.IsExpressionError(err); ok {
			return astEvalResult{ok: false, code: exprErr.Code, message: exprErr.Message}
		}
		return astEvalResult{ok: false, code: "EXPR_NODE_INVALID", message: err.Error()}
	}
	return astEvalResult{ok: true, value: val}
}

func evalCompiledValue(cv *value.CompiledValue, scope *expressions.ExpressionScope, host *expressions.EvaluateHost, path string) (any, *expressions.Diagnostic, bool) {
	if cv == nil {
		return nil, nil, true
	}
	switch cv.Kind {
	case value.KindLiteral:
		return value.CloneJSON(cv.Value), nil, true
	case value.KindExpr:
		result := evalAst(cv.AST, scope, host)
		if !result.ok {
			d := expressions.MakeDiagnostic(result.code, path, result.message)
			return nil, &d, false
		}
		return result.value, nil, true
	case value.KindBind:
		d := expressions.MakeDiagnostic("UI_BIND_INVALID", path, "Binding '"+cv.Path+"' is not evaluable before mount.")
		return nil, &d, false
	case value.KindObject:
		out := map[string]any{}
		keys := make([]string, 0, len(cv.Object))
		for k := range cv.Object {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, key := range keys {
			evaluated, diag, ok := evalCompiledValue(cv.Object[key], scope, host, path+"."+key)
			if !ok {
				return nil, diag, false
			}
			out[key] = evaluated
		}
		return out, nil, true
	case value.KindArray:
		out := []any{}
		for index, item := range cv.Items {
			if item == nil {
				continue
			}
			evaluated, diag, ok := evalCompiledValue(item, scope, host, path+"["+itoa(index)+"]")
			if !ok {
				return nil, diag, false
			}
			out = append(out, evaluated)
		}
		return out, nil, true
	default:
		d := expressions.MakeDiagnostic("UI_SCHEMA_INVALID", path, "Unknown compiled value kind.")
		return nil, &d, false
	}
}

func mergeMeta(routerMeta map[string]any, chain []*CompiledRoute) map[string]any {
	out := map[string]any{}
	for k, v := range routerMeta {
		out[k] = v
	}
	for _, route := range chain {
		for k, v := range route.Meta {
			out[k] = v
		}
	}
	return out
}

func mergeHeadInto(current HeadDescriptor, source HeadDescriptor) HeadDescriptor {
	out := HeadDescriptor{}
	for k, v := range current {
		out[k] = v
	}
	for _, field := range HEAD_FIELDS {
		if !expressions.HasOwn(source, field) {
			continue
		}
		v := source[field]
		if field == "openGraph" || field == "twitter" {
			existing := map[string]any{}
			if m, ok := out[field].(map[string]any); ok {
				for k, mv := range m {
					existing[k] = mv
				}
			}
			incoming := map[string]any{}
			if m, ok := v.(map[string]any); ok {
				incoming = m
			}
			for k, mv := range incoming {
				existing[k] = mv
			}
			out[field] = existing
		} else {
			out[field] = value.CloneJSON(v)
		}
	}
	return out
}

func orderHead(record HeadDescriptor) HeadDescriptor {
	out := HeadDescriptor{}
	for _, field := range HEAD_FIELDS {
		if !expressions.HasOwn(record, field) {
			continue
		}
		out[field] = record[field]
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func routeHeadSource(route *CompiledRoute, diagnostics *[]expressions.Diagnostic) HeadDescriptor {
	if route.TitleKey == nil {
		return route.Head
	}
	if route.Head != nil {
		if _, has := route.Head["title"]; has {
			*diagnostics = append(*diagnostics, expressions.MakeDiagnostic("ROUTER_HEAD_CONFLICT", "head.title", "Route declares both titleKey and head.title."))
			return route.Head
		}
	}
	if route.Head == nil {
		return HeadDescriptor{"title": map[string]any{"key": *route.TitleKey}}
	}
	out := cloneHeadMap(route.Head)
	out["title"] = map[string]any{"key": *route.TitleKey}
	return out
}

func resolveHead(compiled *CompiledRouter, chain []*CompiledRoute, diagnostics *[]expressions.Diagnostic) HeadDescriptor {
	merged := HeadDescriptor{}
	if compiled.Head != nil {
		merged = mergeHeadInto(merged, compiled.Head)
	}
	for _, route := range chain {
		source := routeHeadSource(route, diagnostics)
		if source != nil {
			merged = mergeHeadInto(merged, source)
		}
	}
	return orderHead(merged)
}

func effectiveLayout(chain []*CompiledRoute) *CompiledLayout {
	for index := len(chain) - 1; index >= 0; index-- {
		route := chain[index]
		if route != nil && route.Layout != nil {
			return route.Layout
		}
	}
	return nil
}

func resolveOutlets(chain []*CompiledRoute) map[string]string {
	out := map[string]string{}
	layout := effectiveLayout(chain)
	if layout == nil {
		return out
	}
	slotNames := make([]string, 0, len(layout.Slots))
	for name := range layout.Slots {
		slotNames = append(slotNames, name)
	}
	sort.Strings(slotNames)
	for _, slotName := range slotNames {
		binding := layout.Slots[slotName]
		if binding.Kind == "outlet" {
			out[slotName] = binding.Outlet
		}
	}
	if _, has := out[layout.Slot]; !has {
		outlet := "default"
		if len(chain) > 0 {
			leaf := chain[len(chain)-1]
			outlet = leaf.Outlet
		}
		out[layout.Slot] = outlet
	}
	return out
}

func chainSlotProblem(chain []*CompiledRoute) *expressions.Diagnostic {
	for index := 1; index < len(chain); index++ {
		child := chain[index]
		if child == nil {
			continue
		}
		var ancestorLayout *CompiledLayout
		hasDocumentAncestor := false
		for ancestorIndex := index - 1; ancestorIndex >= 0; ancestorIndex-- {
			ancestor := chain[ancestorIndex]
			if ancestor == nil {
				continue
			}
			if ancestor.Layout != nil {
				ancestorLayout = ancestor.Layout
				break
			}
			if ancestor.To != nil {
				hasDocumentAncestor = true
			}
		}
		if ancestorLayout != nil {
			providedBySlot := child.Outlet == ancestorLayout.Slot
			providedByBinding := false
			for _, binding := range ancestorLayout.Slots {
				if binding.Kind == "outlet" && binding.Outlet == child.Outlet {
					providedByBinding = true
					break
				}
			}
			if !providedBySlot && !providedByBinding {
				d := expressions.MakeDiagnostic("ROUTER_SLOT_MISSING", "outlet", "Child outlet '"+child.Outlet+"' is not provided by layout "+ancestorLayout.Type+".")
				return &d
			}
		} else if hasDocumentAncestor && child.Outlet != "default" {
			d := expressions.MakeDiagnostic("ROUTER_SLOT_MISSING", "outlet", "Child outlet '"+child.Outlet+"' is not provided by the parent route document.")
			return &d
		}
	}
	return nil
}

func resolveTransition(chain []*CompiledRoute) *NormalizedTransition {
	for index := len(chain) - 1; index >= 0; index-- {
		route := chain[index]
		if route == nil || route.Transition == nil {
			continue
		}
		if route.Transition.Name == "none" {
			return nil
		}
		return &NormalizedTransition{
			Name:          route.Transition.Name,
			Duration:      route.Transition.Duration,
			Easing:        route.Transition.Easing,
			ReducedMotion: route.Transition.ReducedMotion,
		}
	}
	return nil
}

func nearestErrorBoundary(chain []*CompiledRoute, compiled *CompiledRouter) *string {
	for index := len(chain) - 1; index >= 0; index-- {
		if chain[index] != nil && chain[index].ErrorBoundary != nil {
			return chain[index].ErrorBoundary
		}
	}
	return compiled.ErrorBoundary
}

func buildRouteScope(options *ResolveRouteOptions, snapshot map[string]any) expressions.ExpressionScope {
	scope := expressions.ExpressionScope{Args: map[string]any{"route": snapshot}}
	if options != nil && options.Scope != nil {
		if options.Scope.Permissions != nil {
			scope.Permissions = options.Scope.Permissions
		}
		if options.Scope.Meta != nil {
			scope.Meta = options.Scope.Meta
		}
	}
	return scope
}

type guardExecution struct {
	outcome    string
	diagnostic *expressions.Diagnostic
}

func diagPtr(d expressions.Diagnostic) *expressions.Diagnostic { return &d }

func runSyncGuard(guard *CompiledGuard, scope *expressions.ExpressionScope, ctx *attemptContext) guardExecution {
	if guard.ValueBool != nil {
		if *guard.ValueBool {
			return guardExecution{outcome: "allow"}
		}
		return guardExecution{outcome: "deny"}
	}
	result := evalAst(guard.ValueAST, scope, &ctx.host)
	if !result.ok {
		if result.code == "EXPR_PATH_MISSING" || result.code == "EXPR_PATH_UNAUTHORIZED" {
			return guardExecution{outcome: "deny"}
		}
		return guardExecution{outcome: "error", diagnostic: diagPtr(expressions.MakeDiagnostic("ROUTER_GUARD_ERROR", "guard", result.message))}
	}
	boolVal, isBool := result.value.(bool)
	if !isBool {
		return guardExecution{outcome: "error", diagnostic: diagPtr(expressions.MakeDiagnostic("ROUTER_GUARD_NOT_BOOLEAN", "guard", "Route guard must evaluate to a boolean."))}
	}
	if boolVal {
		return guardExecution{outcome: "allow"}
	}
	return guardExecution{outcome: "deny"}
}

func signalAborted(signal *RouterAbortSignal) bool {
	return signal != nil && signal.Aborted != nil && signal.Aborted()
}

type resolverResult struct {
	value     any
	err       error
	panicked  bool
	panicText string
}

func runAsyncGuard(guard *CompiledGuard, scope *expressions.ExpressionScope, ctx *attemptContext, snapshot map[string]any) guardExecution {
	if guard.ExprBool != nil {
		if !*guard.ExprBool {
			return guardExecution{outcome: "deny"}
		}
	} else if guard.ExprAST != nil {
		result := evalAst(guard.ExprAST, scope, &ctx.host)
		if result.ok {
			boolVal, isBool := result.value.(bool)
			if !isBool {
				return guardExecution{outcome: "error", diagnostic: diagPtr(expressions.MakeDiagnostic("ROUTER_GUARD_NOT_BOOLEAN", "guard", "Async guard expr must evaluate to a boolean."))}
			}
			if !boolVal {
				return guardExecution{outcome: "deny"}
			}
		} else {
			return guardExecution{outcome: "error", diagnostic: diagPtr(expressions.MakeDiagnostic("ROUTER_GUARD_ERROR", "guard", result.message))}
		}
	}
	input := map[string]any{}
	inputKeys := make([]string, 0, len(guard.Input))
	for k := range guard.Input {
		inputKeys = append(inputKeys, k)
	}
	sort.Strings(inputKeys)
	for _, name := range inputKeys {
		evaluated, diag, ok := evalCompiledValue(guard.Input[name], scope, &ctx.host, "guard.input."+name)
		if !ok {
			return guardExecution{outcome: "error", diagnostic: diag}
		}
		input[name] = evaluated
	}
	if ctx.options == nil || ctx.options.GuardResolver == nil {
		return guardExecution{outcome: "error", diagnostic: diagPtr(expressions.MakeDiagnostic("ROUTER_GUARD_ERROR", "guard", "No guard resolver is registered for '"+guard.Key+"'."))}
	}
	if ctx.clock == nil || ctx.clock.SetTimeout == nil {
		return guardExecution{outcome: "error", diagnostic: diagPtr(expressions.MakeDiagnostic("ROUTER_GUARD_ERROR", "guard", "Async guard '"+guard.Key+"' requires an injected clock with setTimeout to enforce its "+itoa(guard.TimeoutMs)+" ms timeout."))}
	}
	signal := ctx.options.Signal
	if signalAborted(signal) {
		return guardExecution{outcome: "cancel"}
	}

	resultCh := make(chan resolverResult, 1)
	go func() {
		defer func() {
			if r := recover(); r != nil {
				resultCh <- resolverResult{panicked: true, panicText: fmt.Sprint(r)}
			}
		}()
		v, err := ctx.options.GuardResolver(GuardResolverRequest{Key: guard.Key, Input: input, Route: snapshot})
		resultCh <- resolverResult{value: v, err: err}
	}()

	abortCh := make(chan struct{}, 1)
	var onAbort func()
	if signal != nil && signal.AddEventListener != nil {
		onAbort = func() {
			select {
			case abortCh <- struct{}{}:
			default:
			}
		}
		signal.AddEventListener(onAbort)
	}
	timeoutCh := make(chan struct{}, 1)
	handle := ctx.clock.SetTimeout(func() {
		select {
		case timeoutCh <- struct{}{}:
		default:
		}
	}, float64(guard.TimeoutMs))
	cleanup := func() {
		if ctx.clock.ClearTimeout != nil {
			ctx.clock.ClearTimeout(handle)
		}
		if signal != nil && signal.RemoveEventListener != nil && onAbort != nil {
			signal.RemoveEventListener(onAbort)
		}
	}

	select {
	case result := <-resultCh:
		cleanup()
		if result.panicked {
			return guardExecution{outcome: "error", diagnostic: diagPtr(expressions.MakeDiagnostic("ROUTER_GUARD_ERROR", "guard", "Async guard '"+guard.Key+"' threw: "+result.panicText))}
		}
		if result.err != nil {
			return guardExecution{outcome: "error", diagnostic: diagPtr(expressions.MakeDiagnostic("ROUTER_GUARD_ERROR", "guard", "Async guard '"+guard.Key+"' rejected: "+result.err.Error()))}
		}
		boolVal, isBool := result.value.(bool)
		if !isBool {
			return guardExecution{outcome: "error", diagnostic: diagPtr(expressions.MakeDiagnostic("ROUTER_GUARD_NOT_BOOLEAN", "guard", "Async guard '"+guard.Key+"' must resolve to a boolean."))}
		}
		if boolVal {
			return guardExecution{outcome: "allow"}
		}
		return guardExecution{outcome: "deny"}
	case <-abortCh:
		cleanup()
		return guardExecution{outcome: "cancel"}
	case <-timeoutCh:
		cleanup()
		return guardExecution{outcome: "timeout", diagnostic: diagPtr(expressions.MakeDiagnostic("ROUTER_GUARD_TIMEOUT", "guard", "Async guard '"+guard.Key+"' exceeded "+itoa(guard.TimeoutMs)+" ms."))}
	}
}

func runGuard(guard *CompiledGuard, scope *expressions.ExpressionScope, ctx *attemptContext, snapshot map[string]any) guardExecution {
	if guard.Kind == "sync" {
		return runSyncGuard(guard, scope, ctx)
	}
	return runAsyncGuard(guard, scope, ctx, snapshot)
}

func emptyResolution(path string, query map[string]string) *RouteResolution {
	q := map[string]string{}
	for k, v := range query {
		q[k] = v
	}
	return &RouteResolution{
		Name:          nil,
		Path:          path,
		Params:        map[string]string{},
		Query:         q,
		Meta:          map[string]any{},
		Matched:       []string{},
		Outlet:        map[string]string{},
		Head:          nil,
		Status:        200,
		Redirect:      nil,
		Guards:        []string{},
		KeepAlive:     []string{},
		Transition:    nil,
		ErrorBoundary: nil,
		Requirements:  []ResolvedRequirement{},
		Inputs:        map[string]any{},
		Diagnostics:   []expressions.Diagnostic{},
	}
}

func notFoundResolution(ctx *attemptContext, location parsedLocation) *RouteResolution {
	resolution := emptyResolution(location.path, location.query)
	resolution.Status = 404
	resolution.ErrorBoundary = ctx.compiled.ErrorBoundary
	if ctx.compiled.NotFound == nil {
		resolution.Diagnostics = append(resolution.Diagnostics, expressions.MakeDiagnostic("ROUTER_UNKNOWN_ROUTE", "routes", "No route matches path '"+location.path+"'."))
	}
	return resolution
}

func deniedResolution(ctx *attemptContext, location parsedLocation, chain []*CompiledRoute, guards []string) *RouteResolution {
	resolution := emptyResolution(location.path, location.query)
	resolution.Guards = append([]string{}, guards...)
	resolution.ErrorBoundary = nearestErrorBoundary(chain, ctx.compiled)
	if ctx.compiled.Forbidden != nil {
		resolution.Status = 403
	} else if ctx.compiled.NotFound != nil {
		resolution.Status = 404
	} else {
		resolution.Status = 403
		resolution.Diagnostics = append(resolution.Diagnostics, expressions.MakeDiagnostic("ROUTER_ACCESS_DENIED", "guard", "Route guard denied navigation with no redirect/forbidden/notFound fallback."))
	}
	return resolution
}

func failureResolution(ctx *attemptContext, location parsedLocation, chain []*CompiledRoute, guards []string, status int, diagnostic *expressions.Diagnostic) *RouteResolution {
	resolution := emptyResolution(location.path, location.query)
	resolution.Guards = append([]string{}, guards...)
	resolution.Status = status
	resolution.ErrorBoundary = nearestErrorBoundary(chain, ctx.compiled)
	if diagnostic != nil {
		resolution.Diagnostics = append(resolution.Diagnostics, *diagnostic)
	}
	return resolution
}

func makeRedirectResolution(ctx *attemptContext, origin parsedLocation, target *ResolvedRedirect, guards []string) *RouteResolution {
	resolution := emptyResolution(origin.path, origin.query)
	if target.Replace {
		resolution.Status = 303
	} else {
		resolution.Status = 302
	}
	resolution.Redirect = target
	resolution.Guards = append([]string{}, guards...)
	resolution.ErrorBoundary = ctx.compiled.ErrorBoundary
	return resolution
}

func jsEncodeURIComponent(text string) string {
	const hex = "0123456789ABCDEF"
	var b strings.Builder
	for i := 0; i < len(text); i++ {
		ch := text[i]
		if (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') ||
			ch == '-' || ch == '_' || ch == '.' || ch == '!' || ch == '~' || ch == '*' || ch == '\'' || ch == '(' || ch == ')' {
			b.WriteByte(ch)
		} else {
			b.WriteByte('%')
			b.WriteByte(hex[ch>>4])
			b.WriteByte(hex[ch&0x0f])
		}
	}
	return b.String()
}

func appendQuery(path string, query map[string]string) string {
	if len(query) == 0 {
		return path
	}
	keys := make([]string, 0, len(query))
	for key := range query {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		parts = append(parts, jsEncodeURIComponent(key)+"="+jsEncodeURIComponent(query[key]))
	}
	return path + "?" + strings.Join(parts, "&")
}

type pathBuildResult struct {
	ok      bool
	path    string
	code    string
	message string
}

func buildPathFromChain(chain []*CompiledRoute, params map[string]string) pathBuildResult {
	pattern := []PathSegment{}
	for _, route := range chain {
		pattern = append(pattern, route.Segments...)
	}
	parts := []string{}
	used := map[string]bool{}
	for _, segment := range pattern {
		if segment.Kind == "static" {
			parts = append(parts, segment.Value)
		} else if segment.Kind == "param" {
			val, ok := params[segment.Name]
			if !ok || val == "" {
				return pathBuildResult{ok: false, code: "ROUTER_PARAM_MISSING", message: "Redirect target requires param '" + segment.Name + "'."}
			}
			used[segment.Name] = true
			parts = append(parts, jsEncodeURIComponent(val))
		} else {
			val, ok := params["*"]
			if !ok {
				continue
			}
			used["*"] = true
			for _, piece := range strings.Split(val, "/") {
				if piece != "" {
					parts = append(parts, jsEncodeURIComponent(piece))
				}
			}
		}
	}
	paramKeys := make([]string, 0, len(params))
	for name := range params {
		paramKeys = append(paramKeys, name)
	}
	sort.Strings(paramKeys)
	for _, name := range paramKeys {
		if !used[name] {
			return pathBuildResult{ok: false, code: "ROUTER_UNKNOWN_ROUTE", message: "Redirect param '" + name + "' is not part of the target route."}
		}
	}
	if len(parts) == 0 {
		return pathBuildResult{ok: true, path: "/"}
	}
	return pathBuildResult{ok: true, path: "/" + strings.Join(parts, "/")}
}

func buildPathTarget(target string, params map[string]string) pathBuildResult {
	parts := []string{}
	used := map[string]bool{}
	for _, raw := range strings.Split(target, "/") {
		if raw == "" {
			continue
		}
		if strings.HasPrefix(raw, ":") {
			name := raw[1:]
			val, ok := params[name]
			if !ok || val == "" {
				return pathBuildResult{ok: false, code: "ROUTER_PARAM_MISSING", message: "Redirect target requires param '" + name + "'."}
			}
			used[name] = true
			parts = append(parts, jsEncodeURIComponent(val))
			continue
		}
		parts = append(parts, raw)
	}
	paramKeys := make([]string, 0, len(params))
	for name := range params {
		paramKeys = append(paramKeys, name)
	}
	sort.Strings(paramKeys)
	for _, name := range paramKeys {
		if !used[name] {
			return pathBuildResult{ok: false, code: "ROUTER_UNKNOWN_ROUTE", message: "Redirect param '" + name + "' is not part of the target path."}
		}
	}
	return pathBuildResult{ok: true, path: "/" + strings.Join(parts, "/")}
}

func evaluatedParamMap(raw map[string]*value.CompiledValue, scope *expressions.ExpressionScope, ctx *attemptContext, basePath string) (map[string]string, *expressions.Diagnostic, bool) {
	out := map[string]string{}
	keys := make([]string, 0, len(raw))
	for name := range raw {
		keys = append(keys, name)
	}
	sort.Strings(keys)
	for _, name := range keys {
		evaluated, diag, ok := evalCompiledValue(raw[name], scope, &ctx.host, basePath+"."+name)
		if !ok {
			return nil, diag, false
		}
		switch tv := evaluated.(type) {
		case string:
			out[name] = tv
		case bool:
			if tv {
				out[name] = "true"
			} else {
				out[name] = "false"
			}
		default:
			if n, isNum := asNumber(evaluated); isNum {
				out[name] = expressions.JSString(n)
			} else {
				d := expressions.MakeDiagnostic("ROUTER_UNKNOWN_REDIRECT", basePath+"."+name, "Redirect params must be scalar values.")
				return nil, &d, false
			}
		}
	}
	return out, nil, true
}

func fireRedirect(ctx *attemptContext, node *CompiledRoute, scope *expressions.ExpressionScope, origin parsedLocation, guards []string, redirectDepth int) *RouteResolution {
	redirect := node.Redirect
	if redirect == nil {
		return nil
	}
	if redirectDepth >= ROUTER_MAX_REDIRECTS {
		return failureResolution(ctx, origin, nil, guards, 500, diagPtr(expressions.MakeDiagnostic("ROUTER_REDIRECT_LOOP", "redirect", "Redirect chain exceeds "+itoa(ROUTER_MAX_REDIRECTS)+" redirects.")))
	}
	paramsValue, diag, ok := evaluatedParamMap(redirect.Params, scope, ctx, "redirect.params")
	if !ok {
		return failureResolution(ctx, origin, nil, guards, 500, diag)
	}
	queryValue, diag, ok := evaluatedParamMap(redirect.Query, scope, ctx, "redirect.query")
	if !ok {
		return failureResolution(ctx, origin, nil, guards, 500, diag)
	}
	var target *ResolvedRedirect
	if redirect.IsPath {
		built := buildPathTarget(redirect.To, paramsValue)
		if !built.ok {
			return failureResolution(ctx, origin, nil, guards, 404, diagPtr(expressions.MakeDiagnostic(built.code, "redirect.to", built.message)))
		}
		target = &ResolvedRedirect{Path: appendQuery(built.path, queryValue), Replace: redirect.Replace}
	} else {
		chain := findByName(ctx.compiled.Routes, redirect.To)
		if chain == nil {
			return failureResolution(ctx, origin, nil, guards, 404, diagPtr(expressions.MakeDiagnostic("ROUTER_UNKNOWN_ROUTE", "redirect.to", "Redirect target route '"+redirect.To+"' is not declared.")))
		}
		built := buildPathFromChain(chain, paramsValue)
		if !built.ok {
			return failureResolution(ctx, origin, nil, guards, 404, diagPtr(expressions.MakeDiagnostic(built.code, "redirect.to", built.message)))
		}
		target = &ResolvedRedirect{Name: strPtr(redirect.To), Path: appendQuery(built.path, queryValue), Replace: redirect.Replace}
	}
	return followRedirectTarget(ctx, target, origin, guards, redirectDepth)
}

func followRedirectTarget(ctx *attemptContext, target *ResolvedRedirect, origin parsedLocation, guards []string, depth int) *RouteResolution {
	parsedTarget := parseLocation(target.Path)
	if parsedTarget.malformed {
		return makeRedirectResolution(ctx, origin, target, guards)
	}
	match := findMatch(ctx.compiled.Routes, parsedTarget.segments)
	if match == nil {
		return makeRedirectResolution(ctx, origin, target, guards)
	}
	deeper := resolveAttempt(ctx, target.Path, depth+1)
	if deeper == nil {
		return nil
	}
	if deeper.Redirect != nil && (deeper.Status == 302 || deeper.Status == 303) {
		chained := *deeper.Redirect
		chained.Replace = target.Replace
		combined := append(append([]string{}, guards...), deeper.Guards...)
		return makeRedirectResolution(ctx, origin, &chained, combined)
	}
	if deeper.Status >= 400 {
		combined := append(append([]string{}, guards...), deeper.Guards...)
		resolution := failureResolution(ctx, origin, nil, combined, deeper.Status, nil)
		resolution.Diagnostics = append([]expressions.Diagnostic{}, deeper.Diagnostics...)
		resolution.ErrorBoundary = deeper.ErrorBoundary
		return resolution
	}
	return makeRedirectResolution(ctx, origin, target, guards)
}

func resolveRequirements(chain []*CompiledRoute, scope *expressions.ExpressionScope, ctx *attemptContext) ([]ResolvedRequirement, *expressions.Diagnostic, bool) {
	type mergedRequirement struct {
		routeID string
		req     *CompiledRequirement
	}
	merged := []mergedRequirement{}
	for _, route := range chain {
		for _, requirement := range route.Requirements {
			index := -1
			for i, item := range merged {
				if item.req.Key == requirement.Key {
					index = i
					break
				}
			}
			if index == -1 {
				merged = append(merged, mergedRequirement{routeID: route.RouteID, req: requirement})
			} else {
				merged[index] = mergedRequirement{routeID: route.RouteID, req: requirement}
			}
		}
	}
	out := []ResolvedRequirement{}
	for _, item := range merged {
		requirement := item.req
		params := map[string]any{}
		if requirement.Params != nil {
			keys := make([]string, 0, len(requirement.Params))
			for name := range requirement.Params {
				keys = append(keys, name)
			}
			sort.Strings(keys)
			for _, name := range keys {
				evaluated, diag, ok := evalCompiledValue(requirement.Params[name], scope, &ctx.host, "requirements."+requirement.Key+".params."+name)
				if !ok {
					return nil, diag, false
				}
				params[name] = evaluated
			}
		}
		when := true
		if requirement.When != nil {
			evaluated, diag, ok := evalCompiledValue(requirement.When, scope, &ctx.host, "requirements."+requirement.Key+".when")
			if !ok {
				return nil, diag, false
			}
			boolVal, isBool := evaluated.(bool)
			if !isBool {
				d := expressions.MakeDiagnostic("ROUTER_REQUIREMENT_INVALID", "requirements."+requirement.Key+".when", "Requirement when must evaluate to a boolean.")
				return nil, &d, false
			}
			when = boolVal
		}
		out = append(out, ResolvedRequirement{Key: requirement.Key, Source: requirement.Source, Preload: requirement.Preload, Params: params, When: when})
	}
	return out, nil, true
}

func resolveAttempt(ctx *attemptContext, location any, redirectDepth int) *RouteResolution {
	parsed := parseLocation(location)
	if parsed.malformed {
		return failureResolution(ctx, parsed, nil, nil, 404, diagPtr(expressions.MakeDiagnostic("ROUTER_UNKNOWN_ROUTE", "location", "Malformed percent-encoding in the location.")))
	}
	match := findMatch(ctx.compiled.Routes, parsed.segments)
	if match == nil {
		return notFoundResolution(ctx, parsed)
	}
	chain := match.chain
	params := match.params
	leaf := chain[len(chain)-1]
	meta := mergeMeta(ctx.compiled.Meta, chain)
	snapshot := map[string]any{
		"params": stringMapToAny(params),
		"query":  stringMapToAny(parsed.query),
		"path":   parsed.path,
		"name":   nil,
		"meta":   meta,
	}
	if leaf != nil && leaf.Name != nil {
		snapshot["name"] = *leaf.Name
	}
	scope := buildRouteScope(ctx.options, snapshot)
	guards := []string{}
	for _, node := range chain {
		if node.Guard != nil {
			if signalAborted(ctx.options.Signal) {
				return nil
			}
			execution := runGuard(node.Guard, &scope, ctx, snapshot)
			if execution.outcome == "cancel" {
				return nil
			}
			guards = append(guards, execution.outcome)
			if execution.outcome == "deny" {
				if node.Redirect != nil {
					return fireRedirect(ctx, node, &scope, parsed, guards, redirectDepth)
				}
				return deniedResolution(ctx, parsed, chain, guards)
			}
			if execution.outcome == "error" || execution.outcome == "timeout" {
				status := 500
				if execution.outcome == "timeout" {
					status = 503
				}
				return failureResolution(ctx, parsed, chain, guards, status, execution.diagnostic)
			}
		}
		if node.Redirect != nil {
			return fireRedirect(ctx, node, &scope, parsed, guards, redirectDepth)
		}
	}

	requirements, diag, ok := resolveRequirements(chain, &scope, ctx)
	if !ok {
		return failureResolution(ctx, parsed, chain, guards, 500, diag)
	}
	slotProblem := chainSlotProblem(chain)
	if slotProblem != nil {
		return failureResolution(ctx, parsed, chain, guards, 500, slotProblem)
	}
	inputs := map[string]any{}
	if leaf != nil {
		keys := make([]string, 0, len(leaf.Inputs))
		for name := range leaf.Inputs {
			keys = append(keys, name)
		}
		sort.Strings(keys)
		for _, name := range keys {
			evaluated, diag, ok := evalCompiledValue(leaf.Inputs[name], &scope, &ctx.host, "inputs."+name)
			if !ok {
				return failureResolution(ctx, parsed, chain, guards, 500, diag)
			}
			inputs[name] = evaluated
		}
	}
	diagnostics := []expressions.Diagnostic{}
	head := resolveHead(ctx.compiled, chain, &diagnostics)
	matched := []string{}
	for _, route := range chain {
		if route.Name != nil {
			matched = append(matched, *route.Name)
		}
	}
	keepAlive := []string{}
	for _, route := range chain {
		if route.KeepAlive != nil && route.Name != nil {
			keepAlive = append(keepAlive, *route.Name)
		}
	}
	resolution := emptyResolution(parsed.path, parsed.query)
	if leaf != nil {
		resolution.Name = leaf.Name
	}
	resolution.Params = map[string]string{}
	for k, v := range params {
		resolution.Params[k] = v
	}
	resolution.Meta = meta
	resolution.Matched = matched
	resolution.Outlet = resolveOutlets(chain)
	resolution.Head = head
	resolution.Status = 200
	resolution.Guards = guards
	resolution.KeepAlive = keepAlive
	resolution.Transition = resolveTransition(chain)
	resolution.ErrorBoundary = nearestErrorBoundary(chain, ctx.compiled)
	resolution.Requirements = requirements
	resolution.Inputs = inputs
	resolution.Diagnostics = diagnostics
	return resolution
}

func guardCompileErrors(compiled *CompiledRouter) []expressions.Diagnostic {
	out := []expressions.Diagnostic{}
	for _, diagnostic := range compiled.Diagnostics {
		if diagnostic.Severity == "error" && diagnostic.Path != "" && GUARD_COMPILE_PATH_RE.MatchString(diagnostic.Path) {
			out = append(out, diagnostic)
		}
	}
	return out
}

// ResolveRoute mirrors resolveRoute in src/router/resolve.ts.
// Returns nil when navigation is cancelled via the abort signal.
func ResolveRoute(input any, location any, options *ResolveRouteOptions) *RouteResolution {
	if options == nil {
		options = &ResolveRouteOptions{}
	}
	var compiled *CompiledRouter
	if existing, ok := IsCompiledRouter(input); ok {
		compiled = existing
	} else {
		compiled = CompileRouter(input, &ValidateRouterOptions{Profile: options.Profile})
	}
	clock := options.Clock
	var host expressions.EvaluateHost
	if options.Host != nil {
		host = *options.Host
	} else {
		host = expressions.EvaluateHost{
			Now: func() any {
				ms := 0.0
				if clock != nil && clock.Now != nil {
					ms = clock.Now()
				}
				whole := math.Trunc(ms)
				return time.UnixMilli(int64(whole)).UTC()
			},
		}
	}
	ctx := &attemptContext{compiled: compiled, options: options, host: host, clock: clock}
	profileID := ResolveProfileID(options.Profile)
	if profileID != nil && (*profileID == "email" || *profileID == "print") {
		parsed := parseLocation(location)
		return failureResolution(ctx, parsed, nil, nil, 500, diagPtr(expressions.MakeDiagnostic("PROFILE_ROUTER_UNSUPPORTED", "", "Router runtime is not supported on the "+*profileID+" profile.")))
	}
	if signalAborted(options.Signal) {
		return nil
	}
	guardErrors := guardCompileErrors(compiled)
	if len(guardErrors) > 0 {
		parsed := parseLocation(location)
		resolution := failureResolution(ctx, parsed, nil, nil, 500, nil)
		resolution.Diagnostics = guardErrors
		return resolution
	}
	return resolveAttempt(ctx, location, 0)
}

func stringMapToAny(m map[string]string) map[string]any {
	out := map[string]any{}
	for k, v := range m {
		out[k] = v
	}
	return out
}

func stringSliceToAny(items []string) []any {
	out := make([]any, len(items))
	for i, item := range items {
		out[i] = item
	}
	return out
}

func diagnosticsToAny(diagnostics []expressions.Diagnostic) []any {
	out := make([]any, 0, len(diagnostics))
	for _, d := range diagnostics {
		entry := map[string]any{
			"code":     d.Code,
			"message":  d.Message,
			"severity": d.Severity,
		}
		if d.Source != "" {
			entry["source"] = d.Source
		}
		if d.Path != "" {
			entry["path"] = d.Path
		}
		if d.NodePath != "" {
			entry["nodePath"] = d.NodePath
		}
		out = append(out, entry)
	}
	return out
}

// ToMap converts a RouteResolution into its JS-shaped JSON object.
func (r *RouteResolution) ToMap() map[string]any {
	if r == nil {
		return nil
	}
	var name any
	if r.Name != nil {
		name = *r.Name
	}
	var head any
	if r.Head != nil {
		head = map[string]any(r.Head)
	}
	var redirect any
	if r.Redirect != nil {
		entry := map[string]any{"path": r.Redirect.Path, "replace": r.Redirect.Replace}
		if r.Redirect.Name != nil {
			entry["name"] = *r.Redirect.Name
		}
		redirect = entry
	}
	var transition any
	if r.Transition != nil {
		transition = map[string]any{
			"name":          r.Transition.Name,
			"duration":      r.Transition.Duration,
			"easing":        r.Transition.Easing,
			"reducedMotion": r.Transition.ReducedMotion,
		}
	}
	var errorBoundary any
	if r.ErrorBoundary != nil {
		errorBoundary = *r.ErrorBoundary
	}
	requirements := make([]any, 0, len(r.Requirements))
	for _, requirement := range r.Requirements {
		params := requirement.Params
		if params == nil {
			params = map[string]any{}
		}
		requirements = append(requirements, map[string]any{
			"key":     requirement.Key,
			"source":  requirement.Source,
			"preload": requirement.Preload,
			"params":  params,
			"when":    requirement.When,
		})
	}
	inputs := r.Inputs
	if inputs == nil {
		inputs = map[string]any{}
	}
	meta := r.Meta
	if meta == nil {
		meta = map[string]any{}
	}
	return map[string]any{
		"name":          name,
		"path":          r.Path,
		"params":        stringMapToAny(r.Params),
		"query":         stringMapToAny(r.Query),
		"meta":          meta,
		"matched":       stringSliceToAny(r.Matched),
		"outlet":        stringMapToAny(r.Outlet),
		"head":          head,
		"status":        float64(r.Status),
		"redirect":      redirect,
		"guards":        stringSliceToAny(r.Guards),
		"keepAlive":     stringSliceToAny(r.KeepAlive),
		"transition":    transition,
		"errorBoundary": errorBoundary,
		"requirements":  requirements,
		"inputs":        inputs,
		"diagnostics":   diagnosticsToAny(r.Diagnostics),
	}
}
