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

func TestLogicCallActionMissingScriptIncludesEmptyEffects(t *testing.T) {
	manifest := map[string]any{
		"specVersion": "v1",
		"name":        "logicProbe",
		"description": "Synthetic logic probe.",
		"suites":      []any{map[string]any{"suite": "logic", "fixtures": []any{"logic/probe.json"}}},
	}
	fixture := map[string]any{
		"specVersion": "v1",
		"name":        "logicProbe",
		"description": "Synthetic logic probe.",
		"suite":       "logic",
		"cases": []any{map[string]any{
			"id":          "callaction-missing-script",
			"description": "missing callAction script returns the default ActionResult including empty effects",
			"target":      "logic/probe.json",
			"modules": map[string]any{
				"logic/probe": map[string]any{
					"version": "1.0.0",
					"handlers": map[string]any{
						"h": map[string]any{
							"steps": []any{
								map[string]any{
									"callAction": map[string]any{"type": "operation", "name": "nope"},
									"result":     "r",
								},
								map[string]any{"return": map[string]any{"$expr": "args.r"}},
							},
						},
					},
				},
			},
			"export": "h",
			"expect": map[string]any{
				"kind": "value",
				"value": map[string]any{
					"ok": true,
					"data": map[string]any{
						"ok":        true,
						"data":      nil,
						"errors":    map[string]any{},
						"errorList": []any{},
						"effects":   []any{},
					},
				},
			},
		}},
	}
	report := conformance.RunConformance(conformance.Input{
		Manifest: manifest,
		Fixtures: map[string]any{"logic/probe.json": fixture},
	}, conformance.Options{})
	if !report.OK || report.TotalPassed != 1 || report.TotalFailed != 0 {
		t.Fatalf("report = %#v, want 1 passed case", report)
	}
}

func TestConformanceExplicitEmptyOptionsAreFatal(t *testing.T) {
	input := loadInput(t)
	const clockError = "options.clock must be an ISO-8601 instant string with a time and Z/offset"
	const localeError = "options.locale must be a non-empty string"
	cases := []struct {
		name   string
		opts   conformance.Options
		fatals []string
	}{
		{"empty clock", conformance.Options{Clock: "", HasClock: true}, []string{clockError}},
		{"empty locale", conformance.Options{Locale: "", HasLocale: true}, []string{localeError}},
		{"empty clock and locale", conformance.Options{Clock: "", HasClock: true, Locale: "", HasLocale: true}, []string{clockError, localeError}},
		{"invalid clock", conformance.Options{Clock: "not-a-clock", HasClock: true}, []string{clockError}},
		{"defaults when absent", conformance.Options{}, nil},
	}
	for _, tc := range cases {
		matches := conformance.RunConformance(input, tc.opts)
		if tc.fatals == nil {
			if !matches.OK || len(matches.Fatal) != 0 || matches.Clock != conformance.DefaultConformanceClock || matches.Locale != conformance.DefaultConformanceLocale {
				t.Errorf("%s: OK=%v fatal=%v clock=%q locale=%q", tc.name, matches.OK, matches.Fatal, matches.Clock, matches.Locale)
			}
			continue
		}
		if matches.OK {
			t.Errorf("%s: report unexpectedly OK", tc.name)
		}
		if len(matches.Fatal) != len(tc.fatals) {
			t.Errorf("%s: fatal = %v, want %v", tc.name, matches.Fatal, tc.fatals)
			continue
		}
		for i, want := range tc.fatals {
			if matches.Fatal[i] != want {
				t.Errorf("%s: fatal[%d] = %q, want %q", tc.name, i, matches.Fatal[i], want)
			}
		}
	}
}

func TestConformanceReportAndActualJSONShape(t *testing.T) {
	report := conformance.Report{OK: true, Clock: "2026-01-01T00:00:00.000Z", Locale: "en"}
	encoded, err := json.Marshal(report)
	if err != nil {
		t.Fatalf("json.Marshal(report): %v", err)
	}
	wantReport := `{"ok":true,"clock":"2026-01-01T00:00:00.000Z","locale":"en","suites":[],"failures":[],"fatal":[],"totalCases":0,"totalPassed":0,"totalFailed":0,"totalSkipped":0}`
	if string(encoded) != wantReport {
		t.Fatalf("report JSON = %s, want %s", encoded, wantReport)
	}

	failureReport := conformance.Report{
		OK:     false,
		Clock:  "2026-01-01T00:00:00.000Z",
		Locale: "en",
		Failures: []conformance.Failure{{
			Fixture:  "expressions/probe.json",
			Suite:    "expressions",
			CaseID:   "probe-1",
			Message:  "expected value 1, got value true",
			Expected: map[string]any{"kind": "value", "value": float64(1)},
			Actual:   conformance.Actual{Kind: conformance.ActualValue, Value: true},
		}},
	}
	encoded, err = json.Marshal(failureReport)
	if err != nil {
		t.Fatalf("json.Marshal(failureReport): %v", err)
	}
	wantFailureReport := `{"ok":false,"clock":"2026-01-01T00:00:00.000Z","locale":"en","suites":[],"failures":[{"fixture":"expressions/probe.json","suite":"expressions","caseId":"probe-1","message":"expected value 1, got value true","expected":{"kind":"value","value":1},"actual":{"kind":"value","value":true}}],"fatal":[],"totalCases":0,"totalPassed":0,"totalFailed":0,"totalSkipped":0}`
	if string(encoded) != wantFailureReport {
		t.Fatalf("failure report JSON = %s, want %s", encoded, wantFailureReport)
	}

	actualCases := []struct {
		name   string
		actual conformance.Actual
		want   string
	}{
		{"value", conformance.Actual{Kind: conformance.ActualValue, Value: float64(7)}, `{"kind":"value","value":7}`},
		{"canonical", conformance.Actual{Kind: conformance.ActualCanonical, AST: map[string]any{"kind": "literal", "value": true}}, `{"ast":{"kind":"literal","value":true},"kind":"canonical"}`},
		{"denied", conformance.Actual{Kind: conformance.ActualDenied, Reason: "unauthorized-field", Code: "EXPR_PATH_UNAUTHORIZED", Path: "values.x", HasPath: true, NodePath: "path", HasNodePath: true}, `{"code":"EXPR_PATH_UNAUTHORIZED","kind":"denied","nodePath":"path","path":"values.x","reason":"unauthorized-field"}`},
		{"error", conformance.Actual{Kind: conformance.ActualError, Code: "EXPR_OP_TYPE", Message: "bad", Path: "values.x", HasPath: true}, `{"code":"EXPR_OP_TYPE","kind":"error","message":"bad","path":"values.x"}`},
		{"exception", conformance.Actual{Kind: conformance.ActualException, Message: "boom"}, `{"kind":"exception","message":"boom"}`},
		{"valid empty", conformance.Actual{Kind: conformance.ActualValid}, `{"diagnostics":[],"kind":"valid"}`},
		{"diagnostics empty", conformance.Actual{Kind: conformance.ActualDiagnostics}, `{"diagnostics":[],"kind":"diagnostics"}`},
		{"plan", conformance.Actual{Kind: conformance.ActualPlan, Plan: nil}, `{"diagnostics":[],"kind":"plan","plan":null,"rootDiagnostics":[]}`},
		{"style", conformance.Actual{Kind: conformance.ActualStyle, Style: map[string]any{"display": "flex"}}, `{"diagnostics":[],"kind":"style","style":{"display":"flex"}}`},
		{"route nil", conformance.Actual{Kind: conformance.ActualRoute}, `{"diagnostics":[],"kind":"route","route":null}`},
		{"resolved", conformance.Actual{Kind: conformance.ActualResolved, Resolved: []conformance.ResolvedEntry{{Type: "ui/card", Version: "1.4.1"}}}, `{"diagnostics":[],"kind":"resolved","resolved":[{"type":"ui/card","version":"1.4.1"}]}`},
		{"resolved empty", conformance.Actual{Kind: conformance.ActualResolved}, `{"diagnostics":[],"kind":"resolved","resolved":[]}`},
		{"actions", conformance.Actual{Kind: conformance.ActualActions}, `{"calls":[],"diagnostics":[],"events":[],"kind":"actions","state":null}`},
		{"ssr", conformance.Actual{Kind: conformance.ActualSSR, Status: float64(200)}, `{"diagnostics":[],"head":null,"html":"","kind":"ssr","plan":null,"snapshot":null,"status":200}`},
		{"trace", conformance.Actual{Kind: conformance.ActualTrace}, `{"diagnostics":[],"kind":"trace","trace":[]}`},
	}
	for _, tc := range actualCases {
		encoded, err := json.Marshal(tc.actual)
		if err != nil {
			t.Errorf("%s: json.Marshal: %v", tc.name, err)
			continue
		}
		if string(encoded) != tc.want {
			t.Errorf("%s: JSON = %s, want %s", tc.name, encoded, tc.want)
		}
	}
}

func TestFailureMessageTruncatesByUTF16CodeUnits(t *testing.T) {
	manifest := map[string]any{
		"specVersion": "v1",
		"name":        "exprProbe",
		"description": "Synthetic expression probe.",
		"suites":      []any{map[string]any{"suite": "expressions", "fixtures": []any{"expressions/probe.json"}}},
	}
	fixture := map[string]any{
		"specVersion": "v1",
		"name":        "expressions-probe",
		"description": "Synthetic expression probe.",
		"suite":       "expressions",
		"cases": []any{map[string]any{
			"id":          "long-astral-value",
			"description": "long astral value truncates by UTF-16 code units",
			"expr":        map[string]any{"kind": "literal", "value": strings.Repeat("😀", 100)},
			"scope": map[string]any{
				"values":      map[string]any{},
				"meta":        map[string]any{},
				"data":        map[string]any{},
				"services":    map[string]any{},
				"permissions": map[string]any{},
			},
			"expect": map[string]any{"kind": "value", "value": "x"},
		}},
	}
	report := conformance.RunConformance(conformance.Input{
		Manifest: manifest,
		Fixtures: map[string]any{"expressions/probe.json": fixture},
	}, conformance.Options{})
	if report.OK || report.TotalFailed != 1 || len(report.Failures) != 1 {
		t.Fatalf("report = %#v, want one failure", report)
	}
	want := `expected value "x", got value "` + strings.Repeat("😀", 78) + `...`
	if report.Failures[0].Message != want {
		t.Fatalf("message = %s, want %s", report.Failures[0].Message, want)
	}
}

func TestConformanceOptionsHonorFieldsWithoutHasFlags(t *testing.T) {
	input := loadInput(t)
	clock := "2027-02-03T04:05:06.000Z"
	report := conformance.RunConformance(input, conformance.Options{
		Clock:  clock,
		Locale: "en-US",
	})
	if !report.OK || report.Clock != clock || report.Locale != "en-US" || report.TotalPassed != 807 {
		t.Fatalf("explicit fields without flags: OK=%v clock=%q locale=%q passed=%d fatal=%v", report.OK, report.Clock, report.Locale, report.TotalPassed, report.Fatal)
	}
	filtered := conformance.RunConformance(input, conformance.Options{Suites: []string{"logic"}})
	if !filtered.OK || filtered.TotalPassed != 37 || filtered.TotalSkipped != 0 {
		t.Fatalf("Suites without flag: OK=%v passed=%d skipped=%d fatal=%v", filtered.OK, filtered.TotalPassed, filtered.TotalSkipped, filtered.Fatal)
	}
	emptySuites := conformance.RunConformance(input, conformance.Options{Suites: []string{}})
	if emptySuites.OK || len(emptySuites.Fatal) != 1 || emptySuites.Fatal[0] != "options.suites must not be empty when provided" {
		t.Fatalf("empty Suites without flag: OK=%v fatal=%v", emptySuites.OK, emptySuites.Fatal)
	}
	invalidClock := conformance.RunConformance(input, conformance.Options{Clock: "not-a-clock"})
	if invalidClock.OK || len(invalidClock.Fatal) != 1 || invalidClock.Fatal[0] != "options.clock must be an ISO-8601 instant string with a time and Z/offset" {
		t.Fatalf("invalid Clock without flag: OK=%v fatal=%v", invalidClock.OK, invalidClock.Fatal)
	}
	invalidLocale := conformance.RunConformance(input, conformance.Options{Locale: ""})
	if !invalidLocale.OK || invalidLocale.Locale != conformance.DefaultConformanceLocale {
		t.Fatalf("empty Locale without flag must use default: OK=%v locale=%q fatal=%v", invalidLocale.OK, invalidLocale.Locale, invalidLocale.Fatal)
	}
	explicitEmptyLocale := conformance.RunConformance(input, conformance.Options{Locale: "", HasLocale: true})
	if explicitEmptyLocale.OK || len(explicitEmptyLocale.Fatal) != 1 || explicitEmptyLocale.Fatal[0] != "options.locale must be a non-empty string" {
		t.Fatalf("explicit empty Locale: OK=%v fatal=%v", explicitEmptyLocale.OK, explicitEmptyLocale.Fatal)
	}
}
