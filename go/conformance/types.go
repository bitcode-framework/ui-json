package conformance

import (
	"encoding/json"

	"github.com/bitcode-framework/ui-json/go/expressions"
)

const (
	DefaultConformanceClock  = "2026-01-01T00:00:00.000Z"
	DefaultConformanceLocale = "en"
)

// DefaultImplementedSuites are the suites the Go runner executes.
var DefaultImplementedSuites = []string{
	"expressions",
	"text-expressions",
	"logic",
	"document",
	"render-plan",
	"profiles",
	"router",
	"styles",
	"components",
}

// RunnerSupportedSuites are suites with a Go executor.
var RunnerSupportedSuites = func() map[string]bool {
	out := map[string]bool{}
	for _, name := range DefaultImplementedSuites {
		out[name] = true
	}
	return out
}()

// Actual kinds.
const (
	ActualValue       = "value"
	ActualCanonical   = "canonical"
	ActualDenied      = "denied"
	ActualError       = "error"
	ActualException   = "exception"
	ActualValid       = "valid"
	ActualDiagnostics = "diagnostics"
	ActualPlan        = "plan"
	ActualStyle       = "style"
	ActualRoute       = "route"
	ActualResolved    = "resolved"
	ActualActions     = "actions"
	ActualSSR         = "ssr"
	ActualTrace       = "trace"
)

// ResolvedEntry is one resolved component type/version pair.
type ResolvedEntry struct {
	Type    string `json:"type"`
	Version string `json:"version"`
}

// Actual is the outcome of executing one conformance case.
type Actual struct {
	Kind            string
	Value           any
	HasValue        bool
	AST             any
	Reason          string
	Code            string
	Message         string
	Path            string
	HasPath         bool
	NodePath        string
	HasNodePath     bool
	Diagnostics     []expressions.Diagnostic
	Plan            any
	Head            any
	RootDiagnostics []expressions.Diagnostic
	Style           any
	Route           any
	Resolved        []ResolvedEntry
	Events          []any
	Calls           []string
	State           any
	HTML            string
	Status          float64
	Location        string
	HasLocation     bool
	Snapshot        any
	Trace           []any
}

// MarshalJSON mirrors the ConformanceActual discriminated union from
// src/conformance/runner.ts: only fields belonging to Kind are emitted, lists
// are emitted as [] rather than null, and dynamic values use the WTF-8-aware
// JSONStringify (so lone surrogates serialize like JSON.stringify).
func (a Actual) MarshalJSON() ([]byte, error) {
	record := map[string]any{"kind": a.Kind}
	raw := func(value any) json.RawMessage {
		return json.RawMessage(expressions.JSONStringify(value))
	}
	diagnostics := func(list []expressions.Diagnostic) any {
		if list == nil {
			return []expressions.Diagnostic{}
		}
		return list
	}
	switch a.Kind {
	case ActualValue:
		record["value"] = raw(a.Value)
	case ActualCanonical:
		record["ast"] = raw(a.AST)
	case ActualDenied:
		record["reason"] = a.Reason
		record["code"] = a.Code
		if a.HasPath {
			record["path"] = a.Path
		}
		if a.HasNodePath {
			record["nodePath"] = a.NodePath
		}
	case ActualError:
		record["code"] = a.Code
		record["message"] = a.Message
		if a.HasPath {
			record["path"] = a.Path
		}
		if a.HasNodePath {
			record["nodePath"] = a.NodePath
		}
	case ActualException:
		record["message"] = a.Message
	case ActualValid, ActualDiagnostics:
		record["diagnostics"] = diagnostics(a.Diagnostics)
	case ActualPlan:
		record["plan"] = raw(a.Plan)
		record["diagnostics"] = diagnostics(a.Diagnostics)
		record["rootDiagnostics"] = diagnostics(a.RootDiagnostics)
	case ActualStyle:
		record["style"] = raw(a.Style)
		record["diagnostics"] = diagnostics(a.Diagnostics)
	case ActualRoute:
		record["route"] = raw(a.Route)
		record["diagnostics"] = diagnostics(a.Diagnostics)
	case ActualResolved:
		resolved := a.Resolved
		if resolved == nil {
			resolved = []ResolvedEntry{}
		}
		record["resolved"] = resolved
		record["diagnostics"] = diagnostics(a.Diagnostics)
	case ActualActions:
		events := a.Events
		if events == nil {
			events = []any{}
		}
		calls := a.Calls
		if calls == nil {
			calls = []string{}
		}
		record["events"] = raw(events)
		record["diagnostics"] = diagnostics(a.Diagnostics)
		record["calls"] = calls
		record["state"] = raw(a.State)
	case ActualSSR:
		record["html"] = a.HTML
		record["plan"] = raw(a.Plan)
		record["head"] = raw(a.Head)
		record["status"] = a.Status
		if a.HasLocation {
			record["location"] = a.Location
		}
		record["snapshot"] = raw(a.Snapshot)
		record["diagnostics"] = diagnostics(a.Diagnostics)
	case ActualTrace:
		trace := a.Trace
		if trace == nil {
			trace = []any{}
		}
		record["trace"] = raw(trace)
		record["diagnostics"] = diagnostics(a.Diagnostics)
	}
	return json.Marshal(record)
}

// Failure records one failing case.
type Failure struct {
	Fixture  string `json:"fixture"`
	Suite    string `json:"suite"`
	CaseID   string `json:"caseId"`
	Message  string `json:"message"`
	Expected any    `json:"expected"`
	Actual   Actual `json:"actual"`
}

// SkippedCase records one skipped case.
type SkippedCase struct {
	Fixture string `json:"fixture"`
	CaseID  string `json:"caseId"`
	Reason  string `json:"reason"`
}

// SuiteReport is the per-suite summary.
type SuiteReport struct {
	Suite        string        `json:"suite"`
	Status       string        `json:"status"` // "implemented" | "skipped"
	Fixtures     []string      `json:"fixtures"`
	Cases        int           `json:"cases"`
	Passed       int           `json:"passed"`
	Failed       int           `json:"failed"`
	SkippedCases []SkippedCase `json:"skippedCases"`
}

// Report is the full conformance report.
type Report struct {
	OK           bool          `json:"ok"`
	Clock        string        `json:"clock"`
	Locale       string        `json:"locale"`
	Suites       []SuiteReport `json:"suites"`
	Failures     []Failure     `json:"failures"`
	Fatal        []string      `json:"fatal"`
	TotalCases   int           `json:"totalCases"`
	TotalPassed  int           `json:"totalPassed"`
	TotalFailed  int           `json:"totalFailed"`
	TotalSkipped int           `json:"totalSkipped"`
}

// MarshalJSON normalizes nil slices to empty JSON arrays to match the TS report.
func (r Report) MarshalJSON() ([]byte, error) {
	type reportJSON Report
	out := reportJSON(r)
	if out.Suites == nil {
		out.Suites = []SuiteReport{}
	}
	if out.Failures == nil {
		out.Failures = []Failure{}
	}
	if out.Fatal == nil {
		out.Fatal = []string{}
	}
	for i := range out.Suites {
		if out.Suites[i].Fixtures == nil {
			out.Suites[i].Fixtures = []string{}
		}
		if out.Suites[i].SkippedCases == nil {
			out.Suites[i].SkippedCases = []SkippedCase{}
		}
	}
	return json.Marshal(out)
}

// Input carries the manifest and loaded fixtures.
type Input struct {
	Manifest any
	Fixtures map[string]any
}

// Options customizes RunConformance.
//
// Suites, Clock and Locale are always honored when set: a non-nil Suites slice
// filters the run (an explicitly empty slice is fatal), and a non-empty Clock or
// Locale overrides the default. The Has* flags exist only to represent an
// explicitly provided empty value (for example Clock: "", HasClock: true), which
// is validated and reported as fatal like the TS reference.
type Options struct {
	Suites            []string
	HasSuites         bool
	ImplementedSuites []string
	Clock             string
	HasClock          bool
	Locale            string
	HasLocale         bool
	ValidateManifest  func(manifest any) []string
	ValidateFixture   func(relPath string, fixture any) []string
}
