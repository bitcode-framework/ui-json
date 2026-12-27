package profile_test

import (
	"encoding/json"
	"sort"
	"testing"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/profile"
)

func codes(diagnostics []expressions.Diagnostic) []string {
	out := make([]string, len(diagnostics))
	for i, diagnostic := range diagnostics {
		out[i] = diagnostic.Code
	}
	return out
}

func TestBaselineProfilesAreValid(t *testing.T) {
	manifests := profile.BaselineProfileManifests()
	expected := []string{"email", "flutter", "print", "react-native", "web", "web-ssr"}
	keys := make([]string, 0, len(manifests))
	for key := range manifests {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	if len(keys) != len(expected) {
		t.Fatalf("baseline profiles = %v, want %v", keys, expected)
	}
	for i := range expected {
		if keys[i] != expected[i] {
			t.Fatalf("baseline profile key[%d] = %q, want %q", i, keys[i], expected[i])
		}
		diagnostics := profile.ValidateProfile(manifests[expected[i]])
		if len(diagnostics) != 0 {
			t.Errorf("baseline profile %s invalid: %v", expected[i], codes(diagnostics))
		}
	}
	if len(profile.BaselineProfiles()) != len(expected) {
		t.Fatalf("BaselineProfiles count = %d, want %d", len(profile.BaselineProfiles()), len(expected))
	}
}

func TestValidateProfileRejectsInvalidManifests(t *testing.T) {
	flutterRawHtml := map[string]any{
		"profile": "flutter",
		"capabilities": map[string]any{
			"rawHtml": true,
			"layerH":  true,
			"actions": []any{"local"},
		},
	}
	diagnostics := profile.ValidateProfile(flutterRawHtml)
	found := false
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == "UI_SCHEMA_INVALID" && diagnostic.Path == "capabilities.rawHtml" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected UI_SCHEMA_INVALID@capabilities.rawHtml, got %#v", diagnostics)
	}

	for _, invalid := range []any{nil, "web", map[string]any{}, map[string]any{"profile": "nope", "capabilities": map[string]any{}}} {
		diagnostics := profile.ValidateProfile(invalid)
		if len(diagnostics) == 0 {
			t.Errorf("ValidateProfile(%#v) returned no diagnostics", invalid)
		}
	}
}

func TestResolveProfileManifestAndCapabilities(t *testing.T) {
	resolved := profile.ResolveProfileManifest("web")
	if resolved.Profile == nil || *resolved.Profile != "web" {
		t.Fatalf("resolved.Profile = %v", resolved.Profile)
	}
	if resolved.Manifest == nil || resolved.Capabilities == nil {
		t.Fatalf("resolved manifest/capabilities missing: %#v", resolved)
	}
	if len(resolved.Diagnostics) != 0 {
		t.Fatalf("unexpected diagnostics: %v", codes(resolved.Diagnostics))
	}

	unknown := profile.ResolveProfileManifest("nope")
	if len(unknown.Diagnostics) == 0 || unknown.Diagnostics[0].Code != "PROFILE_UNKNOWN" {
		t.Fatalf("expected PROFILE_UNKNOWN, got %#v", unknown.Diagnostics)
	}

	web := resolved.Capabilities
	webSsr := profile.ResolveProfileManifest("web-ssr").Capabilities
	email := profile.ResolveProfileManifest("email").Capabilities
	printCaps := profile.ResolveProfileManifest("print").Capabilities

	if profile.ProfileDescriptorsInert(web) {
		t.Fatal("web descriptors must not be inert")
	}
	if !profile.ProfileDescriptorsInert(webSsr) {
		t.Fatal("web-ssr descriptors must be inert")
	}
	if !profile.ProfileSupportsRawHtml(web) {
		t.Fatal("web must support rawHtml")
	}
	if profile.ProfileSupportsRawHtml(webSsr) {
		t.Fatal("web-ssr must not support rawHtml")
	}
	if !profile.ProfileSupportsRouter(web) || profile.ProfileSupportsRouter(email) || profile.ProfileSupportsRouter(printCaps) {
		t.Fatal("router support must be web=true, email=false, print=false")
	}
	if !profile.ProfileSupportsOverlay(web) || profile.ProfileSupportsOverlay(email) {
		t.Fatal("overlay support must be web=true, email=false")
	}
	if !profile.ProfileSupportsLayerH(web) || profile.ProfileSupportsLayerH(webSsr) {
		t.Fatal("layerH support must be web=true, web-ssr=false")
	}
	if profile.ProfileSupportsImperativeEffect(web, "focus") == false {
		t.Fatal("web must support imperative effect focus")
	}

	if check := profile.ProfileSupportsAction(web, "local"); !check.OK {
		t.Fatalf("web local action rejected: %#v", check)
	}
	if check := profile.ProfileSupportsAction(email, "local"); check.OK || check.Code != "PROFILE_ACTION_UNSUPPORTED" {
		t.Fatalf("email local action check = %#v", check)
	}
	if check := profile.ProfileSupportsAction(web, "bogus"); check.OK || check.Code != "PROFILE_ACTION_UNSUPPORTED" {
		t.Fatalf("unknown action check = %#v", check)
	}

	listed, hasAllowlist := profile.ProfileComponentListed(web, "ui/text")
	if !listed || !hasAllowlist {
		t.Fatalf("ui/text listed=%v hasAllowlist=%v", listed, hasAllowlist)
	}
	listed, hasAllowlist = profile.ProfileComponentListed(web, "acme/unknown")
	if listed || !hasAllowlist {
		t.Fatalf("acme/unknown listed=%v hasAllowlist=%v", listed, hasAllowlist)
	}
	noList := &profile.NormalizedProfileCapabilities{Profile: "web", HasComponents: false}
	listed, hasAllowlist = profile.ProfileComponentListed(noList, "acme/unknown")
	if listed || hasAllowlist {
		t.Fatalf("no-list listed=%v hasAllowlist=%v", listed, hasAllowlist)
	}
	if !profile.ActionTypeSet["local"] || !profile.EffectTypeSet["toast"] {
		t.Fatal("action/effect type sets must include local and toast")
	}
}

func TestValidateProfileReturnsNonNilEmptySlice(t *testing.T) {
	diagnostics := profile.ValidateProfile(profile.BaselineProfileManifests()["web"])
	if diagnostics == nil || len(diagnostics) != 0 {
		t.Fatalf("ValidateProfile = %#v, want non-nil empty slice", diagnostics)
	}
	encoded, err := json.Marshal(diagnostics)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	if string(encoded) != "[]" {
		t.Fatalf("ValidateProfile JSON = %s, want []", encoded)
	}
}
