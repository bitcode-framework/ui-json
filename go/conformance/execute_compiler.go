package conformance

import (
	"fmt"
	"sort"

	"github.com/bitcode-framework/ui-json/go/compiler"
	"github.com/bitcode-framework/ui-json/go/components"
	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/profile"
	"github.com/bitcode-framework/ui-json/go/router"
)

func jsString(value any) string {
	if value == nil {
		return "null"
	}
	return expressions.JSString(value)
}

func dedupeDiagnostics(diagnostics []expressions.Diagnostic) []expressions.Diagnostic {
	out := []expressions.Diagnostic{}
	seen := map[string]bool{}
	for _, diagnostic := range diagnostics {
		key := diagnostic.Code + "|" + diagnostic.Path + "|" + diagnostic.NodePath + "|" + diagnostic.Message
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, diagnostic)
	}
	return out
}

func withDiagnosticKind(diagnostics []expressions.Diagnostic) Actual {
	for _, diagnostic := range diagnostics {
		if diagnostic.Severity == "error" {
			return Actual{Kind: ActualDiagnostics, Diagnostics: diagnostics}
		}
	}
	return Actual{Kind: ActualValid, Diagnostics: diagnostics}
}

func stripUndefined(value any) any {
	switch v := value.(type) {
	case []any:
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = stripUndefined(item)
		}
		return out
	case map[string]any:
		out := map[string]any{}
		for key, child := range v {
			out[key] = stripUndefined(child)
		}
		return out
	default:
		return value
	}
}

func sortedUTF16Keys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool {
		return expressions.CompareUTF16(keys[i], keys[j]) < 0
	})
	return keys
}

func collectCompiledDiagnostics(compiled *compiler.CompiledDocument) []expressions.Diagnostic {
	out := append([]expressions.Diagnostic{}, compiled.Diagnostics...)
	var visit func(node compiler.CompiledNode)
	visit = func(node compiler.CompiledNode) {
		if node == nil {
			return
		}
		switch n := node.(type) {
		case *compiler.CompiledErrorNode:
			out = append(out, n.Diagnostics...)
		case *compiler.CompiledComponentNode:
			for _, child := range n.Children {
				visit(child)
			}
			slotNames := make([]string, 0, len(n.Slots))
			for name := range n.Slots {
				slotNames = append(slotNames, name)
			}
			sort.Slice(slotNames, func(i, j int) bool {
				return expressions.CompareUTF16(slotNames[i], slotNames[j]) < 0
			})
			for _, name := range slotNames {
				slot := n.Slots[name]
				for _, child := range slot.Children {
					visit(child)
				}
			}
			if n.CallChildren != nil {
				for _, child := range n.CallChildren {
					visit(child)
				}
			}
		case *compiler.CompiledIfNode:
			for _, branch := range n.Branches {
				for _, child := range branch.Then {
					visit(child)
				}
			}
			if n.Else != nil {
				for _, child := range n.Else {
					visit(child)
				}
			}
		case *compiler.CompiledForNode:
			for _, child := range n.Children {
				visit(child)
			}
			if n.HasEmpty {
				for _, child := range n.Empty {
					visit(child)
				}
			}
		case *compiler.CompiledSlotNode:
			for _, child := range n.Fallback {
				visit(child)
			}
			for _, child := range n.CallChildren {
				visit(child)
			}
		case *compiler.CompiledFragmentNode:
			for _, child := range n.Children {
				visit(child)
			}
		}
	}
	visit(compiled.Root)
	return dedupeDiagnostics(out)
}

func collectRenderDiagnostics(result compiler.RenderPlanResult) []expressions.Diagnostic {
	out := append([]expressions.Diagnostic{}, result.Diagnostics...)
	var visit func(node compiler.RenderNode)
	visit = func(node compiler.RenderNode) {
		if node == nil {
			return
		}
		switch n := node.(type) {
		case *compiler.RenderErrorNode:
			out = append(out, n.Diagnostics...)
		case *compiler.RenderElementNode:
			for _, child := range n.Children {
				visit(child)
			}
		case *compiler.RenderFragmentNode:
			for _, child := range n.Children {
				visit(child)
			}
		case *compiler.RenderSlotNode:
			for _, child := range n.Children {
				visit(child)
			}
			for _, child := range n.Fallback {
				visit(child)
			}
		case *compiler.RenderRepeatNode:
			for _, item := range n.Items {
				visit(item.Node)
			}
			for _, child := range n.Empty {
				visit(child)
			}
		}
	}
	visit(result.Root)
	return dedupeDiagnostics(out)
}

func executeDocumentCase(caseRecord map[string]any) Actual {
	options := &compiler.CompileDocumentOptions{}
	if manifests, ok := asRecord(caseRecord["manifests"]); ok {
		options.Manifests = manifests
	}
	if hasOwn(caseRecord, "manifest") {
		options.ProfileManifest = caseRecord["manifest"]
		options.HasProfileManifest = true
	} else if hasOwn(caseRecord, "profile") {
		options.Profile = caseRecord["profile"]
		options.HasProfile = true
	}
	compiled := compiler.CompileDocument(caseRecord["document"], options)
	return withDiagnosticKind(collectCompiledDiagnostics(compiled))
}

func executeRenderPlanCase(caseRecord map[string]any, host expressions.EvaluateHost) Actual {
	profileID := "web"
	if text, ok := caseRecord["profile"].(string); ok {
		profileID = text
	}
	compiled := compiler.CompileDocument(caseRecord["document"], &compiler.CompileDocumentOptions{
		Profile:    profileID,
		HasProfile: true,
	})
	scopeRecord, _ := asRecord(caseRecord["scope"])
	if scopeRecord == nil {
		scopeRecord = map[string]any{}
	}
	scope := BuildScope(scopeRecord, scopeRecord["permissions"])
	rendered := compiler.RenderPlan(compiled, &compiler.RenderPlanOptions{
		Profile:     profileID,
		Scope:       &scope,
		Host:        host,
		I18nCatalog: map[string]map[string]string{},
	})
	planSource := map[string]any{
		"profile": rendered.Profile,
		"root":    rendered.Root.ToMap(),
	}
	if rendered.Router != nil {
		planSource["router"] = rendered.Router
	}
	rootDiagnostics := rendered.Diagnostics
	if rootDiagnostics == nil {
		rootDiagnostics = []expressions.Diagnostic{}
	}
	return Actual{
		Kind:            ActualPlan,
		Plan:            stripUndefined(planSource),
		Diagnostics:     collectRenderDiagnostics(rendered),
		RootDiagnostics: rootDiagnostics,
	}
}

func executeProfileCase(caseRecord map[string]any) Actual {
	manifest := caseRecord["manifest"]
	collected := append([]expressions.Diagnostic{}, profile.ValidateProfile(manifest)...)
	resolved := profile.ResolveProfileManifest(manifest)
	if document, ok := asRecord(caseRecord["document"]); ok {
		compiled := compiler.CompileDocument(document, &compiler.CompileDocumentOptions{
			ProfileManifest:    manifest,
			HasProfileManifest: true,
		})
		collected = append(collected, collectCompiledDiagnostics(compiled)...)
		profileID := "web"
		if resolved.Profile != nil {
			profileID = *resolved.Profile
		}
		rendered := compiler.RenderPlan(compiled, &compiler.RenderPlanOptions{
			Profile:         profileID,
			ProfileManifest: manifest,
			Scope:           &expressions.ExpressionScope{},
		})
		collected = append(collected, collectRenderDiagnostics(rendered)...)
	} else if routerDoc, ok := asRecord(caseRecord["router"]); ok {
		collected = append(collected, router.ValidateRouter(routerDoc, &router.ValidateRouterOptions{Profile: manifest})...)
		resolution := router.ResolveRoute(routerDoc, "/", &router.ResolveRouteOptions{
			Profile: manifest,
			Scope:   &router.RouteScope{},
		})
		if resolution != nil {
			collected = append(collected, resolution.Diagnostics...)
		}
	}
	return withDiagnosticKind(dedupeDiagnostics(collected))
}

func executeRouterCase(caseRecord map[string]any) Actual {
	var profile any
	if hasOwn(caseRecord, "manifest") {
		profile = caseRecord["manifest"]
	} else {
		profile = caseRecord["profile"]
	}
	compiled := router.CompileRouter(caseRecord["router"], &router.ValidateRouterOptions{Profile: profile})
	collected := append([]expressions.Diagnostic{}, compiled.Diagnostics...)
	locationRecord, _ := asRecord(caseRecord["location"])
	if locationRecord == nil {
		locationRecord = map[string]any{}
	}
	path := "/"
	if p, ok := locationRecord["path"].(string); ok {
		path = p
	}
	location := map[string]any{"path": path}
	if queryRecord, ok := asRecord(locationRecord["query"]); ok {
		query := map[string]any{}
		for _, key := range sortedMapKeys(queryRecord) {
			val := queryRecord[key]
			if text, ok := val.(string); ok {
				query[key] = text
			} else if _, ok := val.(bool); ok {
				query[key] = expressions.JSString(val)
			} else if n, ok := jsNumber(val); ok {
				query[key] = expressions.JSString(n)
			}
		}
		location["query"] = query
	}
	scopeRecord, _ := asRecord(caseRecord["scope"])
	if scopeRecord == nil {
		scopeRecord = map[string]any{}
	}
	routeScope := &router.RouteScope{}
	if permissions, ok := asRecord(scopeRecord["permissions"]); ok {
		routeScope.Permissions = ToPermissionSnapshot(permissions)
	}
	if meta, ok := asRecord(scopeRecord["meta"]); ok {
		routeScope.Meta = meta
	}
	resolution := router.ResolveRoute(compiled, location, &router.ResolveRouteOptions{Profile: profile, Scope: routeScope})
	if resolution != nil {
		collected = append(collected, resolution.Diagnostics...)
	}
	var routeValue any
	if resolution != nil {
		routeValue = resolution.ToMap()
	}
	return Actual{Kind: ActualRoute, Route: routeValue, Diagnostics: dedupeDiagnostics(collected)}
}

func jsNumber(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		return v, true
	case float32:
		return float64(v), true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	}
	return 0, false
}

func sortedMapKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func executeComponentCase(caseRecord map[string]any) Actual {
	manifest := caseRecord["manifest"]
	manifestDiagnostics := components.ValidateManifest(manifest, nil)
	collected := append([]expressions.Diagnostic{}, manifestDiagnostics...)
	componentManifests := map[string]any{}
	manifestList := []any{manifest}
	if record, ok := asRecord(manifest); ok {
		if typ, ok := record["type"].(string); ok {
			componentManifests[typ] = manifest
		}
	}
	var resolved []ResolvedEntry
	if registryRecord, ok := asRecord(caseRecord["registry"]); ok {
		registry := components.BuildRegistry(registryRecord, nil)
		collected = append(collected, registry.Diagnostics...)
		for _, typ := range sortedUTF16Keys(registryRecord) {
			versions, ok := asRecord(registryRecord[typ])
			if !ok {
				continue
			}
			for _, versionKey := range sortedUTF16Keys(versions) {
				versionManifest, ok := asRecord(versions[versionKey])
				if !ok {
					continue
				}
				componentManifests[typ] = versionManifest
				manifestList = append(manifestList, versionManifest)
			}
		}
		dependencyResolution := components.ResolveManifestDependencies(manifest, registry)
		for _, entry := range dependencyResolution.Resolved {
			resolved = append(resolved, ResolvedEntry{Type: entry.Type, Version: entry.Version})
		}
		collected = append(collected, dependencyResolution.Diagnostics...)
	}
	if len(manifestDiagnostics) == 0 {
		if record, ok := asRecord(manifest); ok {
			if tier, _ := record["tier"].(string); tier == "composite" {
				if document, ok := asRecord(caseRecord["document"]); ok {
					collected = append(collected,
						components.CheckCompositeContract(components.NormalizeManifest(manifest), document, &components.CompositeContractOptions{
							Manifests: componentManifests,
						})...)
				}
			}
		}
	}
	if document, ok := asRecord(caseRecord["document"]); ok {
		compiled := compiler.CompileDocument(document, &compiler.CompileDocumentOptions{
			Manifests:  manifestList,
			Profile:    "web",
			HasProfile: true,
		})
		collected = append(collected, collectCompiledDiagnostics(compiled)...)
	}
	diagnostics := dedupeDiagnostics(collected)
	if len(resolved) > 0 {
		return Actual{Kind: ActualResolved, Resolved: resolved, Diagnostics: diagnostics}
	}
	return withDiagnosticKind(diagnostics)
}

func compareRouteExpect(expectRecord map[string]any, actual Actual) *string {
	fail := func(message string) *string { return &message }
	if actual.Kind != ActualRoute {
		return fail("expected route, got " + describeActual(actual))
	}
	routeMap, ok := actual.Route.(map[string]any)
	if !ok || routeMap == nil {
		return fail(fmt.Sprintf("expected route %s, got cancelled (null)", expectStringValue(expectRecord, "name")))
	}
	for _, field := range []string{"name", "path", "params", "query", "matched"} {
		if !expressions.DeepEqual(stripUndefined(routeMap[field]), expectRecord[field]) {
			return fail("expected route." + field + " " + describeValue(expectRecord[field]) + ", got " + describeValue(routeMap[field]))
		}
	}
	for _, field := range []string{"meta", "outlet", "head", "status", "guards", "keepAlive", "transition"} {
		if !hasOwn(expectRecord, field) {
			continue
		}
		if !expressions.DeepEqual(stripUndefined(routeMap[field]), expectRecord[field]) {
			return fail("expected route." + field + " " + describeValue(expectRecord[field]) + ", got " + describeValue(routeMap[field]))
		}
	}
	if hasOwn(expectRecord, "redirect") {
		expectedRedirect, ok := asRecord(expectRecord["redirect"])
		if !ok {
			expectedRedirect = map[string]any{}
		}
		redirect, ok := routeMap["redirect"].(map[string]any)
		if !ok || redirect == nil {
			return fail("expected redirect " + describeValue(expectedRedirect) + ", got " + describeValue(routeMap["redirect"]))
		}
		if !expressions.DeepEqual(redirect["path"], expectedRedirect["path"]) {
			return fail("expected redirect.path " + describeValue(expectedRedirect["path"]) + ", got " + describeValue(redirect["path"]))
		}
		for _, key := range []string{"name", "replace"} {
			if !hasOwn(expectedRedirect, key) {
				continue
			}
			if !expressions.DeepEqual(redirect[key], expectedRedirect[key]) {
				return fail("expected redirect." + key + " " + describeValue(expectedRedirect[key]) + ", got " + describeValue(redirect[key]))
			}
		}
	}
	return nil
}

func expectStringValue(record map[string]any, key string) string {
	value, ok := record[key]
	if !ok {
		return "undefined"
	}
	if value == nil {
		return "null"
	}
	return jsString(value)
}
