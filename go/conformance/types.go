package conformance

import "github.com/bitcode-framework/ui-json/go/expressions"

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
	Type    string
	Version string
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

// Failure records one failing case.
type Failure struct {
	Fixture  string
	Suite    string
	CaseID   string
	Message  string
	Expected any
	Actual   Actual
}

// SkippedCase records one skipped case.
type SkippedCase struct {
	Fixture string
	CaseID  string
	Reason  string
}

// SuiteReport is the per-suite summary.
type SuiteReport struct {
	Suite        string
	Status       string // "implemented" | "skipped"
	Fixtures     []string
	Cases        int
	Passed       int
	Failed       int
	SkippedCases []SkippedCase
}

// Report is the full conformance report.
type Report struct {
	OK           bool
	Clock        string
	Locale       string
	Suites       []SuiteReport
	Failures     []Failure
	Fatal        []string
	TotalCases   int
	TotalPassed  int
	TotalFailed  int
	TotalSkipped int
}

// Input carries the manifest and loaded fixtures.
type Input struct {
	Manifest any
	Fixtures map[string]any
}

// Options customizes RunConformance.
type Options struct {
	Suites            []string
	HasSuites         bool
	ImplementedSuites []string
	Clock             string
	Locale            string
	ValidateManifest  func(manifest any) []string
	ValidateFixture   func(relPath string, fixture any) []string
}
