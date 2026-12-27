package components_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/bitcode-framework/ui-json/go/components"
	"github.com/bitcode-framework/ui-json/go/expressions"
)

func readExample(t *testing.T, rel string) any {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "examples", rel))
	if err != nil {
		t.Fatalf("read example %s: %v", rel, err)
	}
	var out any
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatalf("parse example %s: %v", rel, err)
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

func TestBuiltinManifestsAndValidation(t *testing.T) {
	if len(components.BuiltinUITypes) == 0 {
		t.Fatal("expected builtin UI types")
	}
	for _, typ := range components.BuiltinUITypes {
		manifest, ok := components.BuiltinManifests[typ]
		if !ok || manifest == nil {
			t.Fatalf("missing builtin manifest for %s", typ)
		}
		if components.BuiltinNormalized[typ] == nil {
			t.Fatalf("missing normalized builtin manifest for %s", typ)
		}
		diagnostics := components.ValidateManifest(manifest, &components.ValidateManifestOptions{Builtin: true})
		if len(diagnostics) != 0 {
			t.Errorf("builtin manifest %s is invalid: %v", typ, diagnosticCodes(diagnostics))
		}
	}

	valid := readExample(t, "positive/component-manifest/native-input.json")
	if diagnostics := components.ValidateManifest(valid, nil); len(diagnostics) != 0 {
		t.Fatalf("valid manifest rejected: %v", diagnosticCodes(diagnostics))
	}
	invalid := readExample(t, "negative/component-manifest/type-missing-slash.json")
	diagnostics := components.ValidateManifest(invalid, nil)
	if len(diagnostics) == 0 {
		t.Fatal("invalid manifest accepted")
	}
	foundManifestInvalid := false
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == "UI_MANIFEST_INVALID" {
			foundManifestInvalid = true
		}
	}
	if !foundManifestInvalid {
		t.Fatalf("expected UI_MANIFEST_INVALID, got %v", diagnosticCodes(diagnostics))
	}

	registry := components.BuildRegistry(map[string]any{
		"acme/chart": map[string]any{
			"1.0.0": valid,
		},
	}, nil)
	if registry == nil {
		t.Fatal("BuildRegistry returned nil")
	}
}

func TestSanitizeRawHtml(t *testing.T) {
	safe := `<div><p>Hello <strong>world</strong></p></div>`
	result := components.SanitizeRawHtml(safe, nil)
	if !result.OK {
		t.Fatalf("safe HTML rejected: %v", diagnosticCodes(result.Diagnostics))
	}
	if result.HTML != safe {
		t.Fatalf("safe HTML changed: %q", result.HTML)
	}
	if result.Descriptor == nil || result.Descriptor.Mode != "html" {
		t.Fatalf("descriptor = %#v", result.Descriptor)
	}

	unsafeCases := []string{
		`<div onclick="evil()">x</div>`,
		`<script>alert(1)</script>`,
		`<a href="javascript:alert(1)">x</a>`,
		`<div style="color:red">x</div>`,
		`<img src="javascript:alert(1)">`,
		`<div>{{ template }}</div>`,
		`<!-- comment --><div>x</div>`,
		`<div><span>x</div>`,
	}
	for _, html := range unsafeCases {
		result := components.SanitizeRawHtml(html, nil)
		if result.OK {
			t.Errorf("unsafe HTML %q was accepted", html)
			continue
		}
		if len(result.Diagnostics) == 0 {
			t.Errorf("unsafe HTML %q produced no diagnostics", html)
			continue
		}
		found := false
		for _, diagnostic := range result.Diagnostics {
			if diagnostic.Code == "UI_RAWHTML_INVALID" {
				found = true
			}
		}
		if !found {
			t.Errorf("unsafe HTML %q diagnostics = %v", html, diagnosticCodes(result.Diagnostics))
		}
	}
}

func TestValidateRawHtmlSource(t *testing.T) {
	cases := []struct {
		name      string
		kind      string
		value     string
		allowlist *components.RawHtmlAllowlist
		code      string
	}{
		{"valid https src", "src", "https://cdn.example.com/a.png", nil, ""},
		{"valid asset", "asset", "assets/logo.svg", nil, ""},
		{"javascript src", "src", "javascript:alert(1)", nil, "UI_RAWHTML_SOURCE_INVALID"},
		{"fragment src", "src", "https://cdn.example.com/a.png#frag", nil, "UI_RAWHTML_SOURCE_INVALID"},
		{"credential src", "src", "https://user:pass@cdn.example.com/a.png", nil, "UI_RAWHTML_SOURCE_INVALID"},
		{"parent asset", "asset", "../secret.svg", nil, "UI_RAWHTML_SOURCE_INVALID"},
		{
			"allowlist origin denied", "src", "https://evil.example/a.png",
			&components.RawHtmlAllowlist{Origins: []string{"https://cdn.example.com"}, HasOrigins: true},
			"UI_RAWHTML_ALLOWLIST_DENIED",
		},
		{
			"allowlist origin allowed", "src", "https://cdn.example.com/a.png",
			&components.RawHtmlAllowlist{Origins: []string{"https://cdn.example.com"}, HasOrigins: true},
			"",
		},
		{
			"allowlist asset denied", "asset", "assets/logo.svg",
			&components.RawHtmlAllowlist{Assets: []string{"assets/other.svg"}, HasAssets: true},
			"UI_RAWHTML_ALLOWLIST_DENIED",
		},
	}
	for _, tc := range cases {
		issues := components.ValidateRawHtmlSource(tc.kind, tc.value, tc.allowlist)
		if tc.code == "" {
			if len(issues) != 0 {
				t.Errorf("%s: unexpected issues %#v", tc.name, issues)
			}
			continue
		}
		found := false
		for _, issue := range issues {
			if issue.Code == tc.code {
				found = true
			}
		}
		if !found {
			t.Errorf("%s: expected %s, got %#v", tc.name, tc.code, issues)
		}
	}
}

func TestSemverRegistryAndDeclaredTypes(t *testing.T) {
	version := components.ParseVersion("1.2.3")
	if version == nil {
		t.Fatal("ParseVersion(1.2.3) returned nil")
	}
	if got := components.FormatVersion(*version); got != "1.2.3" {
		t.Fatalf("FormatVersion = %q", got)
	}
	if !components.SatisfiesRangeString(*version, "^1.0.0") {
		t.Fatal("1.2.3 must satisfy ^1.0.0")
	}
	if components.SatisfiesRangeString(*version, "^2.0.0") {
		t.Fatal("1.2.3 must not satisfy ^2.0.0")
	}
	if components.ParseVersion("1.2") != nil {
		t.Fatal("1.2 is not an exact semver version")
	}

	manifests := map[string]any{
		"acme/chart": map[string]any{
			"1.0.0": map[string]any{"type": "acme/chart", "version": "1.0.0", "tier": "native", "profiles": []any{"web"}, "props": map[string]any{"title": map[string]any{"type": "string"}}, "implementation": map[string]any{"web": "./chart.ts"}},
			"1.9.3": map[string]any{"type": "acme/chart", "version": "1.9.3", "tier": "native", "profiles": []any{"web"}, "props": map[string]any{"title": map[string]any{"type": "string"}}, "implementation": map[string]any{"web": "./chart.ts"}},
			"2.0.0": map[string]any{"type": "acme/chart", "version": "2.0.0", "tier": "native", "profiles": []any{"web"}, "props": map[string]any{"title": map[string]any{"type": "string"}}, "implementation": map[string]any{"web": "./chart.ts"}},
		},
	}
	registry := components.BuildRegistry(manifests, nil)
	pageManifest := map[string]any{
		"type":         "acme/page",
		"version":      "1.0.0",
		"tier":         "composite",
		"source":       "page.json",
		"profiles":     []any{"web"},
		"dependencies": map[string]any{"acme/chart": "^1.0.0"},
	}
	resolution := components.ResolveManifestDependencies(pageManifest, registry)
	if len(resolution.Diagnostics) != 0 {
		t.Fatalf("unexpected resolution diagnostics: %#v", resolution.Diagnostics)
	}
	if len(resolution.Resolved) != 1 || resolution.Resolved[0].Type != "acme/chart" || resolution.Resolved[0].Version != "1.9.3" {
		t.Fatalf("resolved = %#v", resolution.Resolved)
	}

	unresolved := components.ResolveManifestDependencies(map[string]any{
		"type":         "acme/page",
		"version":      "1.0.0",
		"tier":         "composite",
		"source":       "page.json",
		"profiles":     []any{"web"},
		"dependencies": map[string]any{"acme/missing": "^1.0.0"},
	}, registry)
	foundUnresolved := false
	for _, diagnostic := range unresolved.Diagnostics {
		if diagnostic.Code == "UI_VERSION_UNRESOLVED" {
			foundUnresolved = true
		}
	}
	if !foundUnresolved {
		t.Fatalf("expected UI_VERSION_UNRESOLVED, got %#v", unresolved.Diagnostics)
	}

	if !components.MatchesDeclaredType("string", "a") ||
		!components.MatchesDeclaredType("number", float64(1)) ||
		!components.MatchesDeclaredType("boolean", true) ||
		!components.MatchesDeclaredType("array", []any{}) ||
		!components.MatchesDeclaredType("object", map[string]any{}) ||
		!components.MatchesDeclaredType("null", nil) ||
		!components.MatchesDeclaredType("any", map[string]any{}) {
		t.Fatal("MatchesDeclaredType rejected a valid value")
	}
	if components.MatchesDeclaredType("string", float64(1)) ||
		components.MatchesDeclaredType("number", "1") ||
		components.MatchesDeclaredType("boolean", float64(1)) ||
		components.MatchesDeclaredType("array", map[string]any{}) ||
		components.MatchesDeclaredType("object", []any{}) ||
		components.MatchesDeclaredType("null", false) {
		t.Fatal("MatchesDeclaredType accepted an invalid value")
	}

}

func TestBuiltinManifestProfilesMatchReference(t *testing.T) {
	staticProfiles := []string{"web", "web-ssr", "flutter", "react-native", "email", "print"}
	interactiveProfiles := []string{"web", "web-ssr", "flutter", "react-native"}
	expected := map[string][]string{
		"ui/text":          staticProfiles,
		"ui/heading":       staticProfiles,
		"ui/button":        interactiveProfiles,
		"ui/form":          interactiveProfiles,
		"ui/input-text":    interactiveProfiles,
		"ui/input-number":  interactiveProfiles,
		"ui/input-boolean": interactiveProfiles,
		"ui/textarea":      interactiveProfiles,
		"ui/select":        interactiveProfiles,
		"ui/alert":         staticProfiles,
		"ui/badge":         staticProfiles,
		"ui/card":          staticProfiles,
		"ui/spinner":       staticProfiles,
		"ui/dialog":        interactiveProfiles,
		"ui/raw-html":      {"web"},
	}
	if len(components.BuiltinUITypes) != len(expected) {
		t.Fatalf("builtin UI type count = %d, want %d", len(components.BuiltinUITypes), len(expected))
	}
	for typ, wantProfiles := range expected {
		manifest, ok := components.BuiltinManifests[typ].(map[string]any)
		if !ok {
			t.Fatalf("missing builtin manifest %s", typ)
		}
		gotProfiles, ok := manifest["profiles"].([]any)
		if !ok {
			t.Fatalf("%s: profiles is %T, want []any", typ, manifest["profiles"])
		}
		if len(gotProfiles) != len(wantProfiles) {
			t.Fatalf("%s: profiles = %v, want %v", typ, gotProfiles, wantProfiles)
		}
		for i, profile := range wantProfiles {
			if gotProfiles[i] != profile {
				t.Fatalf("%s: profiles[%d] = %v, want %s", typ, i, gotProfiles[i], profile)
			}
		}
		implementation, ok := manifest["implementation"].(map[string]any)
		if !ok {
			t.Fatalf("%s: implementation is %T, want object", typ, manifest["implementation"])
		}
		if len(implementation) != len(wantProfiles) {
			t.Fatalf("%s: implementation keys = %v, want only %v", typ, implementation, wantProfiles)
		}
		for _, profile := range wantProfiles {
			want := "builtin://" + typ + "/" + profile
			if implementation[profile] != want {
				t.Fatalf("%s: implementation[%s] = %v, want %s", typ, profile, implementation[profile], want)
			}
		}
	}
}

func TestValidatorsReturnNonNilEmptySlices(t *testing.T) {
	validateJSONEmpty := func(name string, diagnostics []expressions.Diagnostic) {
		t.Helper()
		if diagnostics == nil || len(diagnostics) != 0 {
			t.Fatalf("%s = %#v, want non-nil empty slice", name, diagnostics)
		}
		encoded, err := json.Marshal(diagnostics)
		if err != nil {
			t.Fatalf("%s json.Marshal: %v", name, err)
		}
		if string(encoded) != "[]" {
			t.Fatalf("%s JSON = %s, want []", name, encoded)
		}
	}
	validateJSONEmpty("ValidateManifest", components.ValidateManifest(readExample(t, "positive/component-manifest/native-input.json"), nil))
}
