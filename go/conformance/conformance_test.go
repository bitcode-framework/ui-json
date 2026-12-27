package conformance_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bitcode-framework/ui-json/go/conformance"
)

func loadJSON(t *testing.T, path string) any {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	var out any
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatalf("parse %s: %v", path, err)
	}
	return out
}

func loadInput(t *testing.T) conformance.Input {
	t.Helper()
	manifestPath := filepath.Join("..", "..", "conformance", "manifest.json")
	manifest := loadJSON(t, manifestPath)
	manifestDir := filepath.Dir(manifestPath)
	fixtures := map[string]any{}
	if record, ok := manifest.(map[string]any); ok {
		if entries, ok := record["suites"].([]any); ok {
			for _, entryValue := range entries {
				entry, ok := entryValue.(map[string]any)
				if !ok {
					continue
				}
				fixtureList, ok := entry["fixtures"].([]any)
				if !ok {
					continue
				}
				for _, fixtureValue := range fixtureList {
					rel, ok := fixtureValue.(string)
					if !ok {
						continue
					}
					if _, exists := fixtures[rel]; exists {
						continue
					}
					fixtures[rel] = loadJSON(t, filepath.Join(manifestDir, filepath.FromSlash(rel)))
				}
			}
		}
	}
	return conformance.Input{Manifest: manifest, Fixtures: fixtures}
}

func TestConformanceFullManifest(t *testing.T) {
	report := conformance.RunConformance(loadInput(t), conformance.Options{})
	if !report.OK {
		t.Fatalf("report not OK: fatal=%v failures=%v", report.Fatal, report.Failures)
	}
	if len(report.Fatal) != 0 {
		t.Fatalf("unexpected fatal: %v", report.Fatal)
	}
	if len(report.Failures) != 0 {
		t.Fatalf("unexpected failures: %v", report.Failures)
	}
	if report.TotalPassed != 807 || report.TotalFailed != 0 || report.TotalSkipped != 57 {
		t.Fatalf("totals = %d passed, %d failed, %d skipped", report.TotalPassed, report.TotalFailed, report.TotalSkipped)
	}
	if report.Clock != "2026-01-01T00:00:00.000Z" || report.Locale != "en" {
		t.Fatalf("clock=%q locale=%q", report.Clock, report.Locale)
	}

	wantImplemented := map[string]int{
		"expressions":      214,
		"text-expressions": 133,
		"logic":            37,
		"document":         46,
		"render-plan":      43,
		"profiles":         36,
		"router":           90,
		"styles":           65,
		"components":       143,
	}
	wantSkipped := map[string]int{
		"actions":      18,
		"data-sources": 11,
		"ssr":          21,
		"codec":        7,
	}
	if len(report.Suites) != len(wantImplemented)+len(wantSkipped) {
		t.Fatalf("suite reports = %d, want %d", len(report.Suites), len(wantImplemented)+len(wantSkipped))
	}
	for _, suite := range report.Suites {
		if want, ok := wantImplemented[suite.Suite]; ok {
			if suite.Status != "implemented" {
				t.Errorf("suite %s status = %q, want implemented", suite.Suite, suite.Status)
			}
			if suite.Cases != want || suite.Passed != want || suite.Failed != 0 {
				t.Errorf("suite %s = %d/%d (%d failed), want %d/%d", suite.Suite, suite.Passed, suite.Cases, suite.Failed, want, want)
			}
			if len(suite.SkippedCases) != 0 {
				t.Errorf("suite %s unexpectedly skipped %d cases", suite.Suite, len(suite.SkippedCases))
			}
			continue
		}
		want, ok := wantSkipped[suite.Suite]
		if !ok {
			t.Errorf("unexpected suite %q", suite.Suite)
			continue
		}
		if suite.Status != "skipped" {
			t.Errorf("suite %s status = %q, want skipped", suite.Suite, suite.Status)
		}
		if suite.Cases != want || suite.Passed != 0 || suite.Failed != 0 {
			t.Errorf("suite %s = %d cases (passed %d, failed %d), want %d skipped cases", suite.Suite, suite.Cases, suite.Passed, suite.Failed, want)
		}
		if len(suite.SkippedCases) != want {
			t.Errorf("suite %s skipped cases = %d, want %d", suite.Suite, len(suite.SkippedCases), want)
		}
	}

	formatted := conformance.FormatReport(report)
	expectedLines := []string{
		"PASS  expressions: 214/214 cases, 0 failed",
		"PASS  text-expressions: 133/133 cases, 0 failed",
		"PASS  logic: 37/37 cases, 0 failed",
		"PASS  document: 46/46 cases, 0 failed",
		"PASS  render-plan: 43/43 cases, 0 failed",
		"PASS  profiles: 36/36 cases, 0 failed",
		"PASS  router: 90/90 cases, 0 failed",
		"PASS  styles: 65/65 cases, 0 failed",
		"PASS  components: 143/143 cases, 0 failed",
		"SKIP  actions (18 cases skipped: 18)",
		"SKIP  data-sources (11 cases skipped: 11)",
		"SKIP  ssr (21 cases skipped: 21)",
		"SKIP  codec (7 cases skipped: 7)",
		"total: 807 passed, 0 failed, 57 skipped (2026-01-01T00:00:00.000Z, locale en)",
	}
	for _, line := range expectedLines {
		if !strings.Contains(formatted, line) {
			t.Errorf("report missing line %q\n%s", line, formatted)
		}
	}
	if strings.Contains(formatted, "FATAL:") || strings.Contains(formatted, "FAILURES:") {
		t.Errorf("report contains failure sections:\n%s", formatted)
	}
}

func TestConformanceSuiteFilter(t *testing.T) {
	report := conformance.RunConformance(loadInput(t), conformance.Options{Suites: []string{"logic"}, HasSuites: true})
	if !report.OK {
		t.Fatalf("filtered report not OK: fatal=%v failures=%v", report.Fatal, report.Failures)
	}
	if len(report.Suites) != 1 || report.Suites[0].Suite != "logic" || report.Suites[0].Cases != 37 {
		t.Fatalf("filtered suites = %#v", report.Suites)
	}
	if report.TotalPassed != 37 || report.TotalSkipped != 0 || report.TotalFailed != 0 {
		t.Fatalf("filtered totals = %d/%d/%d", report.TotalPassed, report.TotalFailed, report.TotalSkipped)
	}

	emptyFilter := conformance.RunConformance(loadInput(t), conformance.Options{Suites: []string{}, HasSuites: true})
	if emptyFilter.OK || len(emptyFilter.Fatal) == 0 {
		t.Fatalf("empty suite filter must fail fatally, got OK=%v fatal=%v", emptyFilter.OK, emptyFilter.Fatal)
	}

	unknownFilter := conformance.RunConformance(loadInput(t), conformance.Options{Suites: []string{"nope"}, HasSuites: true})
	if unknownFilter.OK || len(unknownFilter.Fatal) == 0 {
		t.Fatalf("unknown suite filter must fail fatally, got OK=%v fatal=%v", unknownFilter.OK, unknownFilter.Fatal)
	}
}

func TestConformanceMalformedManifestIsFatal(t *testing.T) {
	cases := []struct {
		name     string
		manifest any
	}{
		{"nil manifest", nil},
		{"non-object manifest", []any{"not", "an", "object"}},
		{"wrong specVersion", map[string]any{
			"specVersion": "v2",
			"name":        "bad",
			"suites":      []any{map[string]any{"suite": "logic", "fixtures": []any{"logic/sample.json"}}},
		}},
		{"empty suites", map[string]any{
			"specVersion": "v1",
			"name":        "bad",
			"suites":      []any{},
		}},
		{"unknown suite name", map[string]any{
			"specVersion": "v1",
			"name":        "bad",
			"suites":      []any{map[string]any{"suite": "bogus", "fixtures": []any{}}},
		}},
		{"missing fixture", map[string]any{
			"specVersion": "v1",
			"name":        "bad",
			"suites":      []any{map[string]any{"suite": "logic", "fixtures": []any{"logic/does-not-exist.json"}}},
		}},
	}
	for _, tc := range cases {
		report := conformance.RunConformance(conformance.Input{Manifest: tc.manifest, Fixtures: map[string]any{}}, conformance.Options{})
		if report.OK {
			t.Errorf("%s: report unexpectedly OK", tc.name)
		}
		if len(report.Fatal) == 0 {
			t.Errorf("%s: expected fatal messages", tc.name)
		}
		if report.TotalPassed != 0 || report.TotalFailed != 0 {
			t.Errorf("%s: expected zero totals, got %d/%d", tc.name, report.TotalPassed, report.TotalFailed)
		}
	}
}

func TestValidateManifestAndFixtureWrapper(t *testing.T) {
	input := loadInput(t)
	if errors := conformance.ValidateManifest(input.Manifest); len(errors) != 0 {
		t.Fatalf("manifest invalid: %v", errors)
	}
	if errors := conformance.ValidateManifestSchema(input.Manifest); len(errors) != 0 {
		t.Fatalf("manifest schema invalid: %v", errors)
	}
	if errors := conformance.ValidateManifest(map[string]any{"specVersion": "v1"}); len(errors) == 0 {
		t.Fatal("minimal manifest must be rejected")
	}

	validFixture := input.Fixtures["logic/sample.json"]
	if errors := conformance.ValidateFixtureWrapper("logic/sample.json", validFixture, "logic", nil); len(errors) != 0 {
		t.Fatalf("valid fixture wrapper rejected: %v", errors)
	}
	if errors := conformance.ValidateFixtureWrapper("logic/sample.json", validFixture, "document", nil); len(errors) == 0 {
		t.Fatal("fixture wrapper with mismatched manifest suite must be rejected")
	}
	invalidFixture := map[string]any{
		"specVersion": "v2",
		"name":        "Bad Name",
		"suite":       "logic",
		"cases":       "nope",
	}
	if errors := conformance.ValidateFixtureWrapper("logic/bad.json", invalidFixture, "logic", nil); len(errors) == 0 {
		t.Fatal("invalid fixture wrapper must be rejected")
	}
}
