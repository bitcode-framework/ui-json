package router_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/router"
)

func readJSON(t *testing.T, rel string) any {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", rel))
	if err != nil {
		t.Fatalf("read %s: %v", rel, err)
	}
	var out any
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatalf("parse %s: %v", rel, err)
	}
	return out
}

func diagnosticCodes(diagnostics []expressions.Diagnostic) []string {
	out := make([]string, len(diagnostics))
	for i, diagnostic := range diagnostics {
		out[i] = diagnostic.Code
	}
	return out
}

func hasCode(diagnostics []expressions.Diagnostic, code string) bool {
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == code {
			return true
		}
	}
	return false
}

func TestValidateRouterExamplesAndDuplicates(t *testing.T) {
	for _, rel := range []string{
		"examples/positive/router/minimal-router.json",
		"examples/positive/router/nested-router.json",
		"examples/positive/router/erp-router.json",
		"examples/positive/router/guards-router.json",
		"examples/positive/router/redirects-router.json",
		"examples/positive/router/document-head.json",
	} {
		doc := readJSON(t, rel)
		if diagnostics := router.ValidateRouter(doc, nil); len(diagnostics) != 0 {
			t.Errorf("%s rejected: %v", rel, diagnosticCodes(diagnostics))
		}
	}

	for _, rel := range []string{
		"examples/negative/router/empty-routes.json",
		"examples/negative/router/missing-routes.json",
		"examples/negative/router/route-missing-path.json",
		"examples/negative/router/route-missing-to.json",
		"examples/negative/router/path-missing-leading-slash.json",
		"examples/negative/router/path-param-bad-name.json",
		"examples/negative/router/path-wildcard-not-last.json",
		"examples/negative/router/unknown-top-level-field.json",
		"examples/negative/router/route-unknown-field.json",
		"examples/negative/router/redirect-empty-string.json",
		"examples/negative/router/guard-number.json",
		"examples/negative/router/v1-async-guard-missing-key.json",
		"examples/negative/router/v1-async-guard-timeout-too-small.json",
	} {
		doc := readJSON(t, rel)
		if diagnostics := router.ValidateRouter(doc, nil); len(diagnostics) == 0 {
			t.Errorf("%s accepted without diagnostics", rel)
		}
	}

	duplicateName := map[string]any{
		"name": "dup-name",
		"routes": []any{
			map[string]any{"path": "/a", "name": "dup", "to": "app/a"},
			map[string]any{"path": "/b", "name": "dup", "to": "app/b"},
		},
	}
	diagnostics := router.ValidateRouter(duplicateName, nil)
	if !hasCode(diagnostics, "ROUTER_DUPLICATE_ROUTE") {
		t.Fatalf("duplicate name diagnostics = %v", diagnosticCodes(diagnostics))
	}

	duplicatePath := map[string]any{
		"name": "dup-path",
		"routes": []any{
			map[string]any{"path": "/a", "name": "a1", "to": "app/a"},
			map[string]any{"path": "/a", "name": "a2", "to": "app/a"},
		},
	}
	diagnostics = router.ValidateRouter(duplicatePath, nil)
	if !hasCode(diagnostics, "ROUTER_DUPLICATE_ROUTE") {
		t.Fatalf("duplicate path diagnostics = %v", diagnosticCodes(diagnostics))
	}
	foundPath := false
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == "ROUTER_DUPLICATE_ROUTE" && diagnostic.Path == "routes[1].path" {
			foundPath = true
		}
	}
	if !foundPath {
		t.Fatalf("expected ROUTER_DUPLICATE_ROUTE at routes[1].path, got %#v", diagnostics)
	}

	nestedAbsolute := map[string]any{
		"name": "validation-router",
		"routes": []any{
			map[string]any{
				"path": "/sales", "name": "sales",
				"children": []any{
					map[string]any{"path": "/orders", "name": "orders", "to": "app/orders"},
				},
			},
		},
	}
	if diagnostics := router.ValidateRouter(nestedAbsolute, nil); !hasCode(diagnostics, "ROUTER_NESTED_INVALID") {
		t.Fatalf("nested absolute diagnostics = %v", diagnosticCodes(diagnostics))
	}
}

func TestValidateHeadRejectsECMAScriptWhitespace(t *testing.T) {
	for _, canonical := range []string{"https://a\u00a0b", "https://a\u1680b", "https://a\u2028b", "https://a\u2029b"} {
		diagnostics := router.ValidateHead(map[string]any{"canonical": canonical}, nil)
		if !hasCode(diagnostics, "ROUTER_HEAD_INVALID") {
			t.Errorf("canonical %q diagnostics = %v, want ROUTER_HEAD_INVALID", canonical, diagnosticCodes(diagnostics))
		}
		foundPath := false
		for _, diagnostic := range diagnostics {
			if diagnostic.Code == "ROUTER_HEAD_INVALID" && diagnostic.Path == "head.canonical" {
				foundPath = true
			}
		}
		if !foundPath {
			t.Errorf("canonical %q diagnostics = %#v, want ROUTER_HEAD_INVALID at head.canonical", canonical, diagnostics)
		}
	}
	if diagnostics := router.ValidateHead(map[string]any{"canonical": "https://example.test/path"}, nil); len(diagnostics) != 0 {
		t.Fatalf("valid canonical rejected: %v", diagnosticCodes(diagnostics))
	}
}

func resolveOptions(facts map[string]bool) *router.ResolveRouteOptions {
	return &router.ResolveRouteOptions{
		Scope: &router.RouteScope{
			Permissions: &expressions.PermissionSnapshot{Facts: facts, HasFacts: true},
		},
		GuardResolver: func(request router.GuardResolverRequest) (any, error) {
			fact, ok := facts[request.Key]
			return ok && fact, nil
		},
		Clock: &router.RouterClock{
			SetTimeout:   func(func(), float64) any { return "timer" },
			ClearTimeout: func(any) {},
		},
	}
}

func TestResolveNestedRoute(t *testing.T) {
	doc := readJSON(t, "examples/positive/router/nested-router.json")
	resolution := router.ResolveRoute(doc, "/sales/orders/42?tab=lines", resolveOptions(map[string]bool{"canViewOrder": true}))
	if len(resolution.Diagnostics) != 0 {
		t.Fatalf("unexpected diagnostics: %v", diagnosticCodes(resolution.Diagnostics))
	}
	if resolution.Name == nil || *resolution.Name != "orderDetail" {
		t.Fatalf("name = %v", resolution.Name)
	}
	if resolution.Path != "/sales/orders/42" {
		t.Fatalf("path = %q", resolution.Path)
	}
	if resolution.Params["id"] != "42" {
		t.Fatalf("params = %#v", resolution.Params)
	}
	if resolution.Query["tab"] != "lines" {
		t.Fatalf("query = %#v", resolution.Query)
	}
	if len(resolution.Matched) != 2 || resolution.Matched[0] != "sales" || resolution.Matched[1] != "orderDetail" {
		t.Fatalf("matched = %#v", resolution.Matched)
	}
	if resolution.Status != 200 {
		t.Fatalf("status = %d", resolution.Status)
	}
	if resolution.Outlet["detail"] != "detail" {
		t.Fatalf("outlet = %#v", resolution.Outlet)
	}
	if resolution.Meta["section"] != "sales" || resolution.Meta["requiresAuth"] != true {
		t.Fatalf("meta = %#v", resolution.Meta)
	}
	if resolution.Transition == nil || resolution.Transition.Name != "slide-left" || resolution.Transition.Duration != 200 {
		t.Fatalf("transition = %#v", resolution.Transition)
	}
	if len(resolution.KeepAlive) != 1 || resolution.KeepAlive[0] != "orderDetail" {
		t.Fatalf("keepAlive = %#v", resolution.KeepAlive)
	}
	if resolution.Head["title"] == nil {
		t.Fatalf("head = %#v", resolution.Head)
	}

	index := router.ResolveRoute(doc, "/sales/", nil)
	if index.Name == nil || *index.Name != "salesIndex" {
		t.Fatalf("trailing slash index name = %v", index.Name)
	}
	if index.Path != "/sales" {
		t.Fatalf("trailing slash path = %q", index.Path)
	}

	denied := router.ResolveRoute(doc, "/sales/orders/42", resolveOptions(map[string]bool{"canViewOrder": false}))
	if denied.Status != 403 {
		t.Fatalf("denied status = %d (diagnostics %v)", denied.Status, diagnosticCodes(denied.Diagnostics))
	}

	missing := router.ResolveRoute(doc, "/missing", nil)
	if missing.Status != 404 {
		t.Fatalf("missing status = %d", missing.Status)
	}
	if missing.Name != nil {
		t.Fatalf("missing name = %v", missing.Name)
	}
}

func TestResolveRedirectsAndWildcards(t *testing.T) {
	redirects := readJSON(t, "examples/positive/router/redirects-router.json")
	resolution := router.ResolveRoute(redirects, "/start", nil)
	if resolution.Status != 302 || resolution.Redirect == nil {
		t.Fatalf("redirect /start = %#v", resolution)
	}
	if resolution.Redirect.Path != "/" || resolution.Redirect.Name == nil || *resolution.Redirect.Name != "home" {
		t.Fatalf("redirect /start target = %#v", resolution.Redirect)
	}

	erp := readJSON(t, "examples/positive/router/erp-router.json")
	wildcard := router.ResolveRoute(erp, "/admin/a/b%20c", nil)
	if wildcard.Name == nil || *wildcard.Name != "admin" {
		t.Fatalf("wildcard name = %v (status %d, diagnostics %v)", wildcard.Name, wildcard.Status, diagnosticCodes(wildcard.Diagnostics))
	}
	if wildcard.Params["*"] != "a/b c" {
		t.Fatalf("wildcard params = %#v", wildcard.Params)
	}
	redirect := router.ResolveRoute(erp, "/old", nil)
	if redirect.Status != 302 || redirect.Redirect == nil {
		t.Fatalf("redirect = %#v (status %d, diagnostics %v)", redirect.Redirect, redirect.Status, diagnosticCodes(redirect.Diagnostics))
	}
	if redirect.Redirect.Path != "/" || redirect.Redirect.Replace {
		t.Fatalf("redirect target = %#v", redirect.Redirect)
	}

	badRedirect := router.ResolveRoute(erp, "/legacy/orders/9", resolveOptions(map[string]bool{
		"canCreateOrders": true,
		"canViewOrders":   true,
	}))
	if badRedirect.Redirect != nil || badRedirect.Status != 404 {
		t.Fatalf("redirect with unexpected param = %#v (status %d)", badRedirect.Redirect, badRedirect.Status)
	}
	if !hasCode(badRedirect.Diagnostics, "ROUTER_UNKNOWN_ROUTE") {
		t.Fatalf("expected ROUTER_UNKNOWN_ROUTE for redirect param not in target path, got %v", diagnosticCodes(badRedirect.Diagnostics))
	}

	unknownNoFallback := router.ResolveRoute(map[string]any{
		"name":   "no-fallback",
		"routes": []any{map[string]any{"path": "/", "to": "app/home"}},
	}, "/nope", nil)
	if !hasCode(unknownNoFallback.Diagnostics, "ROUTER_UNKNOWN_ROUTE") || unknownNoFallback.Status != 404 {
		t.Fatalf("unknown route = %#v", unknownNoFallback)
	}

	malformed := router.ResolveRoute(erp, "/sales/orders/42?x=%zz", nil)
	if !hasCode(malformed.Diagnostics, "ROUTER_UNKNOWN_ROUTE") {
		t.Fatalf("malformed percent encoding diagnostics = %v", diagnosticCodes(malformed.Diagnostics))
	}
}

func TestResolveRouteMalformedInputsDoNotPanic(t *testing.T) {
	inputs := []any{nil, "router", 42, map[string]any{"routes": "nope"}, map[string]any{"name": "x", "routes": []any{nil, 1, "x"}}}
	for _, input := range inputs {
		_ = router.ValidateRouter(input, nil)
		_ = router.ResolveRoute(input, "/", nil)
	}
	for _, location := range []any{nil, "", 42, map[string]any{"path": 5}, map[string]any{"path": "/x", "query": "nope"}} {
		_ = router.ResolveRoute(map[string]any{"name": "x", "routes": []any{map[string]any{"path": "/", "to": "app/home"}}}, location, nil)
	}
}

func TestValidatorsReturnNonNilEmptySlices(t *testing.T) {
	cases := []struct {
		name        string
		diagnostics []expressions.Diagnostic
	}{
		{"ValidateHead", router.ValidateHead(readJSON(t, "examples/positive/router/document-head.json"), nil)},
		{"ValidateRouter", router.ValidateRouter(readJSON(t, "examples/positive/router/minimal-router.json"), nil)},
	}
	for _, tc := range cases {
		if tc.diagnostics == nil || len(tc.diagnostics) != 0 {
			t.Fatalf("%s = %#v, want non-nil empty slice", tc.name, tc.diagnostics)
		}
		encoded, err := json.Marshal(tc.diagnostics)
		if err != nil {
			t.Fatalf("%s json.Marshal: %v", tc.name, err)
		}
		if string(encoded) != "[]" {
			t.Fatalf("%s JSON = %s, want []", tc.name, encoded)
		}
	}
}
