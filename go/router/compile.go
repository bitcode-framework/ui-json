package router

import (
	"strings"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/value"
)

type parsedPath struct {
	segments []PathSegment
	params   []string
	wildcard bool
	index    bool
}

func parseRouteSegments(path string, isRoot bool) parsedPath {
	body := path
	if isRoot && strings.HasPrefix(body, "/") {
		body = body[1:]
	}
	for strings.HasSuffix(body, "/") {
		body = body[:len(body)-1]
	}
	index := body == ""
	segments := []PathSegment{}
	params := []string{}
	wildcard := false
	if !index {
		for _, raw := range splitSlash(body) {
			if raw == "*" {
				segments = append(segments, PathSegment{Kind: "wildcard"})
				wildcard = true
			} else if strings.HasPrefix(raw, ":") {
				name := raw[1:]
				segments = append(segments, PathSegment{Kind: "param", Name: name})
				params = append(params, name)
			} else {
				segments = append(segments, PathSegment{Kind: "static", Value: raw})
			}
		}
	}
	return parsedPath{segments: segments, params: params, wildcard: wildcard, index: index}
}

func normalizePath(path string) string {
	out := path
	for len(out) > 1 && out[len(out)-1] == '/' {
		out = out[:len(out)-1]
	}
	return out
}

func childFullPath(parent, childPath string) string {
	if childPath == "" {
		return parent
	}
	if parent == "/" {
		return normalizePath("/" + childPath)
	}
	return normalizePath(parent + "/" + childPath)
}

// CloneHeadDescriptor mirrors cloneHeadDescriptor in src/router/compile.ts.
func CloneHeadDescriptor(raw any) HeadDescriptor {
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	out := HeadDescriptor{}
	for _, field := range HEAD_FIELDS {
		if !expressions.HasOwn(record, field) {
			continue
		}
		out[field] = value.CloneJSON(record[field])
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func cloneHeadMap(head HeadDescriptor) HeadDescriptor {
	if head == nil {
		return nil
	}
	out := HeadDescriptor{}
	for field, v := range head {
		out[field] = value.CloneJSON(v)
	}
	return out
}

func compileValueMap(raw any) map[string]*value.CompiledValue {
	out := map[string]*value.CompiledValue{}
	record, ok := raw.(map[string]any)
	if !ok {
		return out
	}
	for _, key := range sortedKeys(record) {
		out[key] = value.CompileValue(record[key], key, nil).Value
	}
	return out
}

func compileRouteMeta(raw any) map[string]any {
	out := map[string]any{}
	record, ok := raw.(map[string]any)
	if !ok {
		return out
	}
	for _, key := range sortedKeys(record) {
		v := record[key]
		if v == nil {
			out[key] = nil
			continue
		}
		if _, ok := v.(bool); ok {
			out[key] = v
			continue
		}
		if _, ok := isFiniteNumber(v); ok {
			out[key] = v
			continue
		}
		if s, ok := v.(string); ok {
			out[key] = s
		}
	}
	return out
}

func compileTransition(raw any) *CompiledTransition {
	if text, ok := raw.(string); ok {
		if text == "none" {
			return &CompiledTransition{Name: "none"}
		}
		if !transitionTokenSet[text] || !transitionNameSet[text] {
			return nil
		}
		return &CompiledTransition{
			Name:          text,
			Duration:      TRANSITION_DEFAULT_DURATION,
			Easing:        TRANSITION_DEFAULT_EASING,
			ReducedMotion: "disable",
		}
	}
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	name, isStr := record["name"].(string)
	if !isStr || !transitionNameSet[name] {
		return nil
	}
	duration := float64(TRANSITION_DEFAULT_DURATION)
	if n, ok := isFiniteNumber(record["duration"]); ok {
		duration = n
	}
	easing := TRANSITION_DEFAULT_EASING
	if text, ok := record["easing"].(string); ok && transitionEasingSet[text] {
		easing = text
	}
	reducedMotion := "disable"
	if record["reducedMotion"] == "ignore" {
		reducedMotion = "ignore"
	}
	return &CompiledTransition{
		Name:          name,
		Duration:      duration,
		Easing:        easing,
		ReducedMotion: reducedMotion,
	}
}

func compileKeepAlive(raw any) *CompiledKeepAlive {
	if b, ok := raw.(bool); ok {
		if b {
			return &CompiledKeepAlive{Max: KEEP_ALIVE_DEFAULT_MAX, Evict: "lru", Scope: "route"}
		}
		return nil
	}
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	max := KEEP_ALIVE_DEFAULT_MAX
	if n, ok := isIntegerNumber(record["max"]); ok && n >= 1 {
		max = int(n)
	}
	evict := "lru"
	if record["evict"] == "fifo" {
		evict = "fifo"
	}
	scope := "route"
	if record["scope"] == "outlet" {
		scope = "outlet"
	}
	return &CompiledKeepAlive{Max: max, Evict: evict, Scope: scope}
}

func compileRedirect(raw any) *CompiledRedirect {
	if text, ok := raw.(string); ok && text != "" {
		return &CompiledRedirect{
			To:      text,
			IsPath:  strings.HasPrefix(text, "/"),
			Params:  map[string]*value.CompiledValue{},
			Query:   map[string]*value.CompiledValue{},
			Replace: false,
		}
	}
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	to, isStr := record["to"].(string)
	if !isStr || to == "" {
		return nil
	}
	return &CompiledRedirect{
		To:      to,
		IsPath:  strings.HasPrefix(to, "/"),
		Params:  compileValueMap(record["params"]),
		Query:   compileValueMap(record["query"]),
		Replace: record["replace"] == true,
	}
}

func compileLayout(raw any) *CompiledLayout {
	if text, ok := raw.(string); ok && text != "" {
		return &CompiledLayout{Type: text, Slot: "default", Slots: map[string]*CompiledLayoutBinding{}}
	}
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	layoutType, isStr := record["type"].(string)
	if !isStr || layoutType == "" {
		return nil
	}
	slot := "default"
	if text, ok := record["slot"].(string); ok && text != "" {
		slot = text
	}
	slots := map[string]*CompiledLayoutBinding{}
	if rawSlots, ok := record["slots"].(map[string]any); ok {
		for _, name := range sortedKeys(rawSlots) {
			binding, ok := rawSlots[name].(map[string]any)
			if !ok {
				continue
			}
			if outlet, ok := binding["$outlet"].(string); ok {
				slots[name] = &CompiledLayoutBinding{Kind: "outlet", Outlet: outlet}
			} else if component, ok := binding["component"].(string); ok {
				slots[name] = &CompiledLayoutBinding{
					Kind:      "component",
					Component: component,
					Inputs:    compileValueMap(binding["inputs"]),
				}
			}
		}
	}
	return &CompiledLayout{Type: layoutType, Slot: slot, Slots: slots}
}

func compileRequirements(raw any) []*CompiledRequirement {
	out := []*CompiledRequirement{}
	record, ok := raw.(map[string]any)
	if !ok {
		return out
	}
	list, ok := record["dataSources"].([]any)
	if !ok {
		return out
	}
	for _, rawEntry := range list {
		entry, ok := rawEntry.(map[string]any)
		if !ok {
			continue
		}
		key, keyOk := entry["key"].(string)
		source, sourceOk := entry["source"].(string)
		preload, preloadOk := entry["preload"].(string)
		if !keyOk || !sourceOk || !preloadOk || !preloadSet[preload] {
			continue
		}
		req := &CompiledRequirement{Key: key, Source: source, Preload: preload, Params: nil, When: nil}
		if params, ok := entry["params"].(map[string]any); ok {
			req.Params = compileValueMap(params)
		}
		if expressions.HasOwn(entry, "when") {
			if b, ok := entry["when"].(bool); ok {
				req.When = &value.CompiledValue{Kind: value.KindLiteral, Value: b}
			} else {
				compiled := value.CanonicalizeExpression(entry["when"], key+".when", nil)
				if compiled.AST == nil {
					req.When = &value.CompiledValue{Kind: value.KindLiteral, Value: nil}
				} else {
					req.When = &value.CompiledValue{Kind: value.KindExpr, AST: compiled.AST}
				}
			}
		}
		out = append(out, req)
	}
	return out
}

func compileGuard(raw any) *CompiledGuard {
	if b, ok := raw.(bool); ok {
		return &CompiledGuard{Kind: "sync", ValueBool: boolPtr(b)}
	}
	if text, ok := raw.(string); ok {
		ast := value.CanonicalizeExpression(text, "guard", nil).AST
		if ast == nil {
			return nil
		}
		return &CompiledGuard{Kind: "sync", ValueAST: ast}
	}
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	if _, isKind := expressions.IsExpressionKind(record["kind"]); isKind {
		ast := value.CanonicalizeExpression(record, "guard", nil).AST
		if ast == nil {
			return nil
		}
		return &CompiledGuard{Kind: "sync", ValueAST: ast}
	}
	key, isStr := record["key"].(string)
	if !isStr || key == "" {
		return nil
	}
	guard := &CompiledGuard{Kind: "async", Key: key, Input: compileValueMap(record["input"]), TimeoutMs: GUARD_DEFAULT_TIMEOUT_MS}
	if exprRaw, ok := record["expr"]; ok {
		if b, isBool := exprRaw.(bool); isBool {
			guard.ExprBool = boolPtr(b)
		} else {
			guard.ExprAST = value.CanonicalizeExpression(exprRaw, "guard.expr", nil).AST
		}
	}
	if timeout, ok := isIntegerNumber(record["timeoutMs"]); ok {
		guard.TimeoutMs = int(timeout)
	}
	return guard
}

func compileRoute(raw any, parentFullPath *string) *CompiledRoute {
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	isRoot := parentFullPath == nil
	routePath, _ := record["path"].(string)
	parsed := parseRouteSegments(routePath, isRoot)
	var fullPath string
	if isRoot {
		fullPath = normalizePath(routePath)
	} else {
		fullPath = childFullPath(*parentFullPath, routePath)
	}
	var name *string
	if text, ok := record["name"].(string); ok {
		name = strPtr(text)
	}
	routeID := fullPath
	if name != nil {
		routeID = *name
	}
	children := []*CompiledRoute{}
	if rawChildren, ok := record["children"].([]any); ok {
		for _, child := range rawChildren {
			compiled := compileRoute(child, strPtr(fullPath))
			if compiled != nil {
				children = append(children, compiled)
			}
		}
	}
	var to *string
	if text, ok := record["to"].(string); ok {
		to = strPtr(text)
	}
	var titleKey *string
	if text, ok := record["titleKey"].(string); ok {
		titleKey = strPtr(text)
	}
	var errorBoundary *string
	if text, ok := record["errorBoundary"].(string); ok {
		errorBoundary = strPtr(text)
	}
	outlet := "default"
	if text, ok := record["outlet"].(string); ok {
		outlet = text
	}
	return &CompiledRoute{
		Path:          routePath,
		FullPath:      fullPath,
		RouteID:       routeID,
		Name:          name,
		To:            to,
		Inputs:        compileValueMap(record["inputs"]),
		Guard:         compileGuard(record["guard"]),
		Redirect:      compileRedirect(record["redirect"]),
		Layout:        compileLayout(record["layout"]),
		Outlet:        outlet,
		Children:      children,
		TitleKey:      titleKey,
		Head:          CloneHeadDescriptor(record["head"]),
		KeepAlive:     compileKeepAlive(record["keepAlive"]),
		Transition:    compileTransition(record["transition"]),
		Requirements:  compileRequirements(record["requirements"]),
		ErrorBoundary: errorBoundary,
		Meta:          compileRouteMeta(record["meta"]),
		Segments:      parsed.segments,
		Params:        parsed.params,
		Wildcard:      parsed.wildcard,
		Index:         parsed.index,
	}
}

// CompileRouter mirrors compileRouter in src/router/compile.ts.
func CompileRouter(input any, options *ValidateRouterOptions) *CompiledRouter {
	diagnostics := ValidateRouter(input, options)
	if diagnostics == nil {
		diagnostics = []expressions.Diagnostic{}
	}
	record, ok := input.(map[string]any)
	if !ok {
		return &CompiledRouter{
			Compiled:    true,
			Name:        "",
			Routes:      []*CompiledRoute{},
			Head:        nil,
			Meta:        map[string]any{},
			Diagnostics: diagnostics,
		}
	}
	routes := []*CompiledRoute{}
	if rawRoutes, ok := record["routes"].([]any); ok {
		for _, rawRoute := range rawRoutes {
			compiled := compileRoute(rawRoute, nil)
			if compiled != nil {
				routes = append(routes, compiled)
			}
		}
	}
	name, _ := record["name"].(string)
	var notFound *string
	if text, ok := record["notFound"].(string); ok {
		notFound = strPtr(text)
	}
	var forbidden *string
	if text, ok := record["forbidden"].(string); ok {
		forbidden = strPtr(text)
	}
	var errorBoundary *string
	if text, ok := record["errorBoundary"].(string); ok {
		errorBoundary = strPtr(text)
	}
	return &CompiledRouter{
		Compiled:      true,
		Name:          name,
		Routes:        routes,
		NotFound:      notFound,
		Forbidden:     forbidden,
		ErrorBoundary: errorBoundary,
		Head:          CloneHeadDescriptor(record["head"]),
		Meta:          compileRouteMeta(record["meta"]),
		Diagnostics:   diagnostics,
	}
}

// IsCompiledRouter mirrors isCompiledRouter in src/router/compile.ts.
func IsCompiledRouter(input any) (*CompiledRouter, bool) {
	compiled, ok := input.(*CompiledRouter)
	if !ok || compiled == nil {
		return nil, false
	}
	if !compiled.Compiled {
		return nil, false
	}
	return compiled, true
}
