package conformance

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/jsregex"
)

type ManifestSuiteEntry struct {
	Suite    string
	Fixtures []string
}

func ReadManifestSuites(manifest map[string]any) []ManifestSuiteEntry {
	entries, ok := manifest["suites"].([]any)
	if !ok {
		return nil
	}
	out := []ManifestSuiteEntry{}
	for _, entryValue := range entries {
		entry, ok := entryValue.(map[string]any)
		if !ok {
			continue
		}
		suite, ok := entry["suite"].(string)
		if !ok {
			continue
		}
		fixtures := []string{}
		if items, ok := entry["fixtures"].([]any); ok {
			for _, item := range items {
				if fixturePath, ok := item.(string); ok {
					fixtures = append(fixtures, fixturePath)
				}
			}
		}
		out = append(out, ManifestSuiteEntry{Suite: suite, Fixtures: fixtures})
	}
	return out
}

func toAllowlist(raw any) []string {
	items, ok := raw.([]any)
	if !ok {
		return []string{}
	}
	out := []string{}
	for _, item := range items {
		if text, ok := item.(string); ok {
			out = append(out, text)
		}
	}
	return out
}

// ToPermissionSnapshot mirrors toPermissionSnapshot in src/conformance/runner.ts.
func ToPermissionSnapshot(record map[string]any) *expressions.PermissionSnapshot {
	snapshot := &expressions.PermissionSnapshot{}
	if hasOwn(record, "allowedValueFields") {
		list := toAllowlist(record["allowedValueFields"])
		snapshot.AllowedValueFields = &list
	}
	if hasOwn(record, "allowedDataKeys") {
		list := toAllowlist(record["allowedDataKeys"])
		snapshot.AllowedDataKeys = &list
	}
	if hasOwn(record, "allowedServices") {
		list := toAllowlist(record["allowedServices"])
		snapshot.AllowedServices = &list
	}
	if hasOwn(record, "facts") {
		if facts, ok := asRecord(record["facts"]); ok {
			out := map[string]bool{}
			for name, value := range facts {
				if b, ok := value.(bool); ok {
					out[name] = b
				}
			}
			snapshot.Facts = out
			snapshot.HasFacts = true
		}
	}
	if superuser, ok := record["superuser"].(bool); ok {
		snapshot.Superuser = superuser
		snapshot.HasSuperuser = true
	}
	return snapshot
}

// BuildScope mirrors buildScope in src/conformance/runner.ts.
func BuildScope(scopeRecord map[string]any, permissions any) expressions.ExpressionScope {
	return buildScopeForCase(scopeRecord, permissions, true)
}

func buildScopeForCase(scopeRecord map[string]any, permissions any, hasPermissions bool) expressions.ExpressionScope {
	scope := expressions.ExpressionScope{}
	if values, ok := asRecord(scopeRecord["values"]); ok {
		scope.Values = values
	}
	if meta, ok := asRecord(scopeRecord["meta"]); ok {
		scope.Meta = meta
	}
	if data, ok := asRecord(scopeRecord["data"]); ok {
		scope.Data = data
	}
	if services, ok := asRecord(scopeRecord["services"]); ok {
		scope.Services = services
	}
	if args, ok := asRecord(scopeRecord["args"]); ok {
		scope.Args = args
	}
	if hasPermissions {
		if record, ok := asRecord(permissions); ok {
			scope.Permissions = ToPermissionSnapshot(record)
		}
	}
	return scope
}

func denyReasonForPath(path string, hasPath bool) string {
	if hasPath {
		if path == "services" || strings.HasPrefix(path, "services.") || strings.HasPrefix(path, "services[") {
			return "unauthorized-service"
		}
	}
	return "unauthorized-field"
}

func actualFromCodedError(code, message, path string, hasPath bool, nodePath string, hasNodePath bool) Actual {
	if code == "EXPR_PATH_UNAUTHORIZED" {
		actual := Actual{
			Kind:        ActualDenied,
			Reason:      denyReasonForPath(path, hasPath),
			Code:        "EXPR_PATH_UNAUTHORIZED",
			Path:        path,
			HasPath:     hasPath,
			NodePath:    nodePath,
			HasNodePath: hasNodePath,
		}
		return actual
	}
	return Actual{
		Kind:        ActualError,
		Code:        code,
		Message:     message,
		Path:        path,
		HasPath:     hasPath,
		NodePath:    nodePath,
		HasNodePath: hasNodePath,
	}
}

func actualFromError(err error) Actual {
	if err == nil {
		return Actual{Kind: ActualException, Message: "nil error"}
	}
	if exprErr, ok := err.(*expressions.ExpressionError); ok {
		return actualFromCodedError(exprErr.Code, exprErr.Message, exprErr.Path, exprErr.Path != "", exprErr.NodePath, exprErr.NodePath != "")
	}
	if coded, ok := err.(interface {
		Code() string
		Message() string
		ErrorPath() (string, bool)
		ErrorNodePath() (string, bool)
	}); ok {
		path, hasPath := coded.ErrorPath()
		nodePath, hasNodePath := coded.ErrorNodePath()
		return actualFromCodedError(coded.Code(), coded.Message(), path, hasPath, nodePath, hasNodePath)
	}
	return Actual{Kind: ActualException, Message: err.Error()}
}

func exceptionActual(err error) Actual {
	if err == nil {
		return Actual{Kind: ActualException, Message: "nil error"}
	}
	return Actual{Kind: ActualException, Message: err.Error()}
}

func executeExpressionCase(caseRecord map[string]any, host expressions.EvaluateHost) Actual {
	expr := caseRecord["expr"]
	scopeRecord, ok := asRecord(caseRecord["scope"])
	if !ok {
		scopeRecord = map[string]any{}
	}
	effectivePermissions := scopeRecord["permissions"]
	hasPermissions := hasOwn(scopeRecord, "permissions")
	if hasOwn(caseRecord, "permissions") {
		effectivePermissions = caseRecord["permissions"]
		hasPermissions = true
	}
	scope := buildScopeForCase(scopeRecord, effectivePermissions, hasPermissions)
	validation := expressions.ValidateExpression(expr, nil)
	if !validation.Valid {
		if len(validation.Errors) > 0 {
			return actualFromError(validation.Errors[0])
		}
		return Actual{Kind: ActualError, Code: "EXPR_NODE_INVALID", Message: "Expression is invalid."}
	}
	value, err := expressions.EvaluateExpression(expr, &scope, &host)
	if err != nil {
		return actualFromError(err)
	}
	return Actual{Kind: ActualValue, Value: value, HasValue: true}
}

func executeTextExpressionCase(caseRecord map[string]any) Actual {
	text, ok := caseRecord["text"].(string)
	if !ok {
		return Actual{Kind: ActualError, Code: "EXPR_TEXT_SYNTAX", Message: "text must be a string."}
	}
	ast, err := expressions.ParseExpressionText(text, nil)
	if err != nil {
		return actualFromError(err)
	}
	return Actual{Kind: ActualCanonical, AST: ast}
}

func executeCase(suiteName string, caseRecord map[string]any, host expressions.EvaluateHost) Actual {
	switch suiteName {
	case "expressions":
		return executeExpressionCase(caseRecord, host)
	case "text-expressions":
		return executeTextExpressionCase(caseRecord)
	case "logic":
		return executeLogicCase(caseRecord, host)
	case "document":
		return executeDocumentCase(caseRecord)
	case "render-plan":
		return executeRenderPlanCase(caseRecord, host)
	case "profiles":
		return executeProfileCase(caseRecord)
	case "styles":
		return executeStyleCase(caseRecord)
	case "router":
		return executeRouterCase(caseRecord)
	case "components":
		return executeComponentCase(caseRecord)
	default:
		return Actual{Kind: ActualException, Message: "suite '" + suiteName + "' is not implemented by this runner"}
	}
}

func describeValue(value any) string {
	text := expressions.JSONStringify(value)
	if expressions.UTF16Len(text) > 160 {
		return expressions.UTF16Slice(text, 0, 157) + "..."
	}
	return text
}

func diagnosticCodes(diagnostics []expressions.Diagnostic) string {
	seen := map[string]bool{}
	codes := []string{}
	for _, diagnostic := range diagnostics {
		if !seen[diagnostic.Code] {
			seen[diagnostic.Code] = true
			codes = append(codes, diagnostic.Code)
		}
	}
	if len(codes) == 0 {
		return "none"
	}
	return strings.Join(codes, ", ")
}

func describeActual(actual Actual) string {
	switch actual.Kind {
	case ActualValue:
		return "value " + describeValue(actual.Value)
	case ActualCanonical:
		return "canonical " + describeValue(actual.AST)
	case ActualDenied:
		path := "-"
		if actual.HasPath {
			path = actual.Path
		}
		nodePath := "-"
		if actual.HasNodePath {
			nodePath = actual.NodePath
		}
		return fmt.Sprintf("denied(%s) path=%s nodePath=%s", actual.Reason, path, nodePath)
	case ActualError:
		path := "-"
		if actual.HasPath {
			path = actual.Path
		}
		nodePath := "-"
		if actual.HasNodePath {
			nodePath = actual.NodePath
		}
		return fmt.Sprintf("error(%s) path=%s nodePath=%s", actual.Code, path, nodePath)
	case ActualException:
		return "exception(" + actual.Message + ")"
	case ActualValid:
		return "valid (diagnostics: " + diagnosticCodes(actual.Diagnostics) + ")"
	case ActualDiagnostics:
		return "diagnostics [" + diagnosticCodes(actual.Diagnostics) + "]"
	case ActualPlan:
		return "plan " + describeValue(actual.Plan)
	case ActualStyle:
		return "style " + describeValue(actual.Style)
	case ActualRoute:
		return "route " + describeValue(actual.Route)
	case ActualResolved:
		parts := make([]string, len(actual.Resolved))
		for i, entry := range actual.Resolved {
			parts[i] = entry.Type + "@" + entry.Version
		}
		return "resolved [" + strings.Join(parts, ", ") + "] (diagnostics: " + diagnosticCodes(actual.Diagnostics) + ")"
	case ActualActions:
		return "actions " + describeValue(actual.Events)
	case ActualSSR:
		return fmt.Sprintf("ssr status=%s html=%s", expressions.FormatJSNumber(actual.Status), describeValue(actual.HTML))
	case ActualTrace:
		return "trace " + describeValue(actual.Trace)
	}
	return "unknown"
}

func matchesPathPattern(pattern string, actual Actual) bool {
	regex, err := jsregex.Compile(pattern)
	if err != nil {
		return false
	}
	candidates := []string{}
	if actual.HasPath && actual.Path != "" {
		candidates = append(candidates, actual.Path)
	}
	if actual.HasNodePath && actual.NodePath != "" {
		candidates = append(candidates, actual.NodePath)
	}
	if len(candidates) == 0 {
		return false
	}
	for _, candidate := range candidates {
		if regex.MatchString(candidate) {
			return true
		}
	}
	return false
}

func expectString(record map[string]any, key string) string {
	text, _ := record[key].(string)
	return text
}

func compareExpressionCase(expectRecord map[string]any, actual Actual, legacy bool) *string {
	kind, _ := expectRecord["kind"].(string)
	actualText := describeActual(actual)
	fail := func(message string) *string { return &message }
	if kind == "value" {
		if actual.Kind != ActualValue {
			return fail("expected value, got " + actualText)
		}
		expectedValue := expectRecord["value"]
		if legacy && expectedValue == LegacyIgnoreSentinel {
			text, ok := actual.Value.(string)
			if !ok || !isoUTCTimeRe.MatchString(text) {
				return fail("expected an ISO-8601 UTC string for '" + LegacyIgnoreSentinel + "', got " + actualText)
			}
			return nil
		}
		if !expressions.DeepEqual(actual.Value, expectedValue) {
			return fail("expected value " + describeValue(expectedValue) + ", got " + actualText)
		}
		return nil
	}
	if kind == "error" {
		if actual.Kind != ActualError && actual.Kind != ActualDenied {
			return fail("expected error " + expectString(expectRecord, "code") + ", got " + actualText)
		}
		if actual.Code != expectString(expectRecord, "code") {
			return fail("expected error " + expectString(expectRecord, "code") + ", got " + actualText)
		}
		if pattern, ok := expectRecord["pathPattern"].(string); ok && !matchesPathPattern(pattern, actual) {
			return fail("expected error path matching /" + pattern + "/, got " + actualText)
		}
		return nil
	}
	if kind == "denied" {
		if actual.Kind != ActualDenied {
			return fail("expected denied(" + expectString(expectRecord, "reason") + "), got " + actualText)
		}
		if actual.Reason != expectString(expectRecord, "reason") {
			return fail("expected denied(" + expectString(expectRecord, "reason") + "), got " + actualText)
		}
		return nil
	}
	return fail("expect kind '" + expString(expectRecord["kind"]) + "' is not supported for expressions cases")
}

func expString(value any) string {
	if value == nil {
		return "undefined"
	}
	return expressions.JSString(value)
}

func compareTextCase(expectRecord map[string]any, actual Actual) *string {
	kind, _ := expectRecord["kind"].(string)
	actualText := describeActual(actual)
	fail := func(message string) *string { return &message }
	if kind == "canonical" {
		if actual.Kind != ActualCanonical {
			return fail("expected canonical AST, got " + actualText)
		}
		if !expressions.DeepEqual(actual.AST, expectRecord["ast"]) {
			return fail("expected canonical AST " + describeValue(expectRecord["ast"]) + ", got " + actualText)
		}
		return nil
	}
	if kind == "error" {
		if actual.Kind != ActualError && actual.Kind != ActualDenied {
			return fail("expected error " + expectString(expectRecord, "code") + ", got " + actualText)
		}
		if actual.Code != expectString(expectRecord, "code") {
			return fail("expected error " + expectString(expectRecord, "code") + ", got " + actualText)
		}
		return nil
	}
	return fail("expect kind '" + expString(expectRecord["kind"]) + "' is not supported for text-expressions cases")
}

func compareLogicExpect(expectRecord map[string]any, actual Actual) *string {
	kind, _ := expectRecord["kind"].(string)
	actualText := describeActual(actual)
	fail := func(message string) *string { return &message }
	if kind == "value" {
		if actual.Kind != ActualValue {
			return fail("expected value, got " + actualText)
		}
		if !expressions.DeepEqual(actual.Value, expectRecord["value"]) {
			return fail("expected value " + describeValue(expectRecord["value"]) + ", got " + actualText)
		}
		return nil
	}
	if kind == "error" {
		if actual.Kind != ActualError && actual.Kind != ActualDenied {
			return fail("expected error " + expectString(expectRecord, "code") + ", got " + actualText)
		}
		if actual.Code != expectString(expectRecord, "code") {
			return fail("expected error " + expectString(expectRecord, "code") + ", got " + actualText)
		}
		if pattern, ok := expectRecord["pathPattern"].(string); ok && !matchesPathPattern(pattern, actual) {
			return fail("expected error path matching /" + pattern + "/, got " + actualText)
		}
		return nil
	}
	if kind == "denied" {
		if actual.Kind != ActualDenied {
			return fail("expected denied(" + expectString(expectRecord, "reason") + "), got " + actualText)
		}
		if actual.Reason != expectString(expectRecord, "reason") {
			return fail("expected denied(" + expectString(expectRecord, "reason") + "), got " + actualText)
		}
		return nil
	}
	return fail("expect kind '" + expString(expectRecord["kind"]) + "' is not supported for logic cases")
}

func actualDiagnostics(actual Actual) ([]expressions.Diagnostic, bool) {
	switch actual.Kind {
	case ActualValid, ActualDiagnostics, ActualPlan, ActualStyle, ActualRoute, ActualResolved, ActualActions, ActualSSR, ActualTrace:
		return actual.Diagnostics, true
	}
	return nil, false
}

func compareDiagnosticExpect(expectRecord map[string]any, actual Actual) *string {
	actualText := describeActual(actual)
	fail := func(message string) *string { return &message }
	diagnostics, ok := actualDiagnostics(actual)
	if !ok {
		return fail("expected diagnostic " + expectString(expectRecord, "code") + ", got " + actualText)
	}
	code := expectString(expectRecord, "code")
	matching := []expressions.Diagnostic{}
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == code {
			matching = append(matching, diagnostic)
		}
	}
	if len(matching) == 0 {
		return fail("expected diagnostic " + code + ", got [" + diagnosticCodes(diagnostics) + "]")
	}
	if pattern, ok := expectRecord["pathPattern"].(string); ok {
		regex, err := jsregex.Compile(pattern)
		matchedPath := false
		if err == nil {
			for _, diagnostic := range matching {
				if diagnostic.Path != "" && regex.MatchString(diagnostic.Path) {
					matchedPath = true
					break
				}
				if diagnostic.NodePath != "" && regex.MatchString(diagnostic.NodePath) {
					matchedPath = true
					break
				}
			}
		}
		if !matchedPath {
			paths := make([]string, len(matching))
			for i, diagnostic := range matching {
				if diagnostic.Path != "" {
					paths[i] = diagnostic.Path
				} else if diagnostic.NodePath != "" {
					paths[i] = diagnostic.NodePath
				} else {
					paths[i] = "-"
				}
			}
			return fail("expected diagnostic " + code + " path matching /" + pattern + "/, got [" + strings.Join(paths, ", ") + "]")
		}
	}
	return nil
}

func compareValidExpect(actual Actual) *string {
	diagnostics, ok := actualDiagnostics(actual)
	if !ok {
		message := "expected valid, got " + describeActual(actual)
		return &message
	}
	errorsList := []expressions.Diagnostic{}
	for _, diagnostic := range diagnostics {
		if diagnostic.Severity == "error" {
			errorsList = append(errorsList, diagnostic)
		}
	}
	if len(errorsList) > 0 {
		message := "expected valid, got errors [" + diagnosticCodes(errorsList) + "]"
		return &message
	}
	return nil
}

func codeList(value any) []string {
	items, ok := value.([]any)
	if !ok {
		return []string{}
	}
	out := []string{}
	for _, item := range items {
		if text, ok := item.(string); ok {
			out = append(out, text)
		}
	}
	return out
}

func sortedUniqueCodes(codes []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, code := range codes {
		if !seen[code] {
			seen[code] = true
			out = append(out, code)
		}
	}
	sort.Strings(out)
	return out
}

func comparePlanExpect(expectRecord map[string]any, actual Actual) *string {
	fail := func(message string) *string { return &message }
	if actual.Kind != ActualPlan {
		return fail("expected plan, got " + describeActual(actual))
	}
	if !expressions.DeepEqual(actual.Plan, expectRecord["plan"]) {
		return fail("expected plan " + describeValue(expectRecord["plan"]) + ", got " + describeValue(actual.Plan))
	}
	expectedCodes := codeList(expectRecord["diagnostics"])
	actualCodes := make([]string, 0, len(actual.RootDiagnostics))
	for _, diagnostic := range actual.RootDiagnostics {
		actualCodes = append(actualCodes, diagnostic.Code)
	}
	expectedItems := make([]any, len(expectedCodes))
	for i, code := range expectedCodes {
		expectedItems[i] = code
	}
	actualItems := make([]any, len(actualCodes))
	for i, code := range actualCodes {
		actualItems[i] = code
	}
	if !expressions.DeepEqual(actualItems, expectedItems) {
		return fail("expected plan diagnostics [" + strings.Join(expectedCodes, ", ") + "], got [" + strings.Join(actualCodes, ", ") + "]")
	}
	return nil
}

func compareStyleExpect(expectRecord map[string]any, actual Actual) *string {
	fail := func(message string) *string { return &message }
	if actual.Kind != ActualStyle {
		return fail("expected style, got " + describeActual(actual))
	}
	if !expressions.DeepEqual(actual.Style, expectRecord["style"]) {
		return fail("expected style " + describeValue(expectRecord["style"]) + ", got " + describeValue(actual.Style))
	}
	return nil
}

func compareResolvedExpect(expectRecord map[string]any, actual Actual) *string {
	fail := func(message string) *string { return &message }
	if actual.Kind != ActualResolved && actual.Kind != ActualValid && actual.Kind != ActualDiagnostics {
		return fail("expected resolved, got " + describeActual(actual))
	}
	resolved := []ResolvedEntry{}
	if actual.Kind == ActualResolved {
		resolved = actual.Resolved
	}
	expectedEntry, _ := asRecord(expectRecord["resolved"])
	expectedType, _ := expectedEntry["type"].(string)
	expectedVersion, _ := expectedEntry["version"].(string)
	found := false
	for _, entry := range resolved {
		if entry.Type == expectedType && entry.Version == expectedVersion {
			found = true
			break
		}
	}
	if !found {
		parts := make([]string, len(resolved))
		for i, entry := range resolved {
			parts[i] = entry.Type + "@" + entry.Version
		}
		return fail("expected resolved " + expectedType + "@" + expectedVersion + ", got [" + strings.Join(parts, ", ") + "]")
	}
	if hasOwn(expectRecord, "diagnostics") {
		expectedCodes := sortedUniqueCodes(codeList(expectRecord["diagnostics"]))
		actualRaw := make([]string, 0, len(actual.Diagnostics))
		for _, diagnostic := range actual.Diagnostics {
			actualRaw = append(actualRaw, diagnostic.Code)
		}
		actualCodes := sortedUniqueCodes(actualRaw)
		expectedItems := make([]any, len(expectedCodes))
		for i, code := range expectedCodes {
			expectedItems[i] = code
		}
		actualItems := make([]any, len(actualCodes))
		for i, code := range actualCodes {
			actualItems[i] = code
		}
		if !expressions.DeepEqual(actualItems, expectedItems) {
			return fail("expected diagnostics [" + strings.Join(expectedCodes, ", ") + "], got [" + strings.Join(actualCodes, ", ") + "]")
		}
	}
	return nil
}

func compareSuiteCase(suiteName string, expectRecord map[string]any, actual Actual, legacy bool) *string {
	switch suiteName {
	case "expressions":
		return compareExpressionCase(expectRecord, actual, legacy)
	case "logic":
		return compareLogicExpect(expectRecord, actual)
	case "text-expressions":
		return compareTextCase(expectRecord, actual)
	}
	kind, _ := expectRecord["kind"].(string)
	switch kind {
	case "diagnostic":
		return compareDiagnosticExpect(expectRecord, actual)
	case "valid":
		return compareValidExpect(actual)
	case "plan":
		return comparePlanExpect(expectRecord, actual)
	case "style":
		return compareStyleExpect(expectRecord, actual)
	case "route":
		return compareRouteExpect(expectRecord, actual)
	case "resolved":
		return compareResolvedExpect(expectRecord, actual)
	}
	message := "expect kind '" + expString(expectRecord["kind"]) + "' is not supported for " + suiteName + " cases"
	return &message
}

func fatalReport(fatal []string, clock, locale string) Report {
	return Report{
		OK:     false,
		Clock:  clock,
		Locale: locale,
		Suites: []SuiteReport{},
		Fatal:  fatal,
	}
}

func parseClock(clock string) time.Time {
	if parsed, err := time.Parse(time.RFC3339Nano, clock); err == nil {
		return parsed.UTC()
	}
	fallback, _ := time.Parse(time.RFC3339Nano, DefaultConformanceClock)
	return fallback.UTC()
}

// RunConformance mirrors runConformance in src/conformance/runner.ts.
func RunConformance(input Input, options Options) Report {
	clock := DefaultConformanceClock
	if options.HasClock || options.Clock != "" {
		clock = options.Clock
	}
	locale := DefaultConformanceLocale
	if options.HasLocale || options.Locale != "" {
		locale = options.Locale
	}
	fatal := []string{}

	if !IsIsoInstant(clock) {
		fatal = append(fatal, "options.clock must be an ISO-8601 instant string with a time and Z/offset")
	}
	if locale == "" {
		fatal = append(fatal, "options.locale must be a non-empty string")
	}

	implemented := map[string]bool{}
	implementedList := options.ImplementedSuites
	if implementedList == nil {
		implementedList = DefaultImplementedSuites
	}
	for _, suite := range implementedList {
		if !ConformanceSuites[suite] {
			fatal = append(fatal, "implementedSuites: unknown suite '"+suite+"'")
		} else if !RunnerSupportedSuites[suite] {
			fatal = append(fatal, "implementedSuites: runner has no executor for suite '"+suite+"'")
		} else {
			implemented[suite] = true
		}
	}

	manifestErrors := ValidateManifest(input.Manifest)
	if len(manifestErrors) > 0 {
		fatal = append(fatal, manifestErrors...)
	}
	validateManifest := options.ValidateManifest
	if validateManifest == nil {
		validateManifest = ValidateManifestSchema
	}
	for _, message := range validateManifest(input.Manifest) {
		fatal = append(fatal, "manifest schema: "+message)
	}
	manifestRecord, manifestOk := asRecord(input.Manifest)
	if len(fatal) > 0 || !manifestOk {
		if len(fatal) == 0 {
			return fatalReport([]string{"manifest: must be a JSON object"}, clock, locale)
		}
		return fatalReport(fatal, clock, locale)
	}

	manifestSuites := ReadManifestSuites(manifestRecord)
	manifestSuiteNames := map[string]bool{}
	for _, entry := range manifestSuites {
		manifestSuiteNames[entry.Suite] = true
	}

	var selectedSuites []string
	if !options.HasSuites && options.Suites == nil {
		for _, entry := range manifestSuites {
			selectedSuites = append(selectedSuites, entry.Suite)
		}
	} else {
		selectedSuites = []string{}
		seen := map[string]bool{}
		if len(options.Suites) == 0 {
			fatal = append(fatal, "options.suites must not be empty when provided")
		}
		for _, suite := range options.Suites {
			if !ConformanceSuites[suite] {
				fatal = append(fatal, "suites filter: unknown suite '"+suite+"'")
			} else if !manifestSuiteNames[suite] {
				fatal = append(fatal, "suites filter: suite '"+suite+"' is not listed in the manifest")
			} else if seen[suite] {
				fatal = append(fatal, "suites filter: duplicate suite '"+suite+"'")
			} else {
				seen[suite] = true
				selectedSuites = append(selectedSuites, suite)
			}
		}
	}

	fixtureObjects := map[string]map[string]any{}
	for _, entry := range manifestSuites {
		for _, rel := range entry.Fixtures {
			fixture, ok := input.Fixtures[rel]
			if !ok {
				fatal = append(fatal, rel+": fixture not loaded")
				continue
			}
			validateFixture := options.ValidateFixture
			if validateFixture == nil {
				validateFixture = ValidateFixtureSchema
			}
			errorsList := ValidateFixtureWrapper(rel, fixture, entry.Suite, validateFixture)
			if len(errorsList) > 0 {
				fatal = append(fatal, errorsList...)
				continue
			}
			if record, ok := asRecord(fixture); ok {
				fixtureObjects[rel] = record
			}
		}
	}
	if len(fatal) > 0 {
		return fatalReport(fatal, clock, locale)
	}

	clockTime := parseClock(clock)
	host := expressions.EvaluateHost{
		Now:    func() any { return clockTime.UTC() },
		Locale: locale,
	}

	suiteReports := []SuiteReport{}
	failures := []Failure{}
	totalCases := 0
	totalPassed := 0
	totalFailed := 0
	totalSkipped := 0

	for _, suiteName := range selectedSuites {
		var entry *ManifestSuiteEntry
		for i := range manifestSuites {
			if manifestSuites[i].Suite == suiteName {
				entry = &manifestSuites[i]
				break
			}
		}
		if entry == nil {
			continue
		}
		status := "skipped"
		if implemented[suiteName] {
			status = "implemented"
		}
		suiteReport := SuiteReport{
			Suite:        suiteName,
			Status:       status,
			Fixtures:     append([]string{}, entry.Fixtures...),
			SkippedCases: []SkippedCase{},
		}
		for _, rel := range entry.Fixtures {
			fixture, ok := fixtureObjects[rel]
			if !ok {
				continue
			}
			cases, _ := fixture["cases"].([]any)
			_, hasSpecVersion := fixture["specVersion"]
			legacy := !hasSpecVersion
			for _, caseValue := range cases {
				caseRecord, ok := asRecord(caseValue)
				if !ok {
					continue
				}
				caseID, ok := caseRecord["id"].(string)
				if !ok {
					caseID = "(unknown)"
				}
				suiteReport.Cases++
				totalCases++
				if status == "skipped" {
					suiteReport.SkippedCases = append(suiteReport.SkippedCases, SkippedCase{
						Fixture: rel,
						CaseID:  caseID,
						Reason:  "suite '" + suiteName + "' is not implemented by this runner",
					})
					totalSkipped++
					continue
				}
				actual := executeCase(suiteName, caseRecord, host)
				expectRecord, ok := asRecord(caseRecord["expect"])
				if !ok {
					expectRecord = map[string]any{}
				}
				problem := compareSuiteCase(suiteName, expectRecord, actual, legacy)
				if problem == nil {
					suiteReport.Passed++
					totalPassed++
				} else {
					suiteReport.Failed++
					totalFailed++
					failures = append(failures, Failure{
						Fixture:  rel,
						Suite:    suiteName,
						CaseID:   caseID,
						Message:  *problem,
						Expected: expectRecord,
						Actual:   actual,
					})
				}
			}
		}
		suiteReports = append(suiteReports, suiteReport)
	}

	return Report{
		OK:           totalFailed == 0 && len(fatal) == 0,
		Clock:        clock,
		Locale:       locale,
		Suites:       suiteReports,
		Failures:     failures,
		Fatal:        fatal,
		TotalCases:   totalCases,
		TotalPassed:  totalPassed,
		TotalFailed:  totalFailed,
		TotalSkipped: totalSkipped,
	}
}

// FormatReport renders the report exactly like scripts/run-conformance.mjs.
func FormatReport(report Report) string {
	var b strings.Builder
	for _, suite := range report.Suites {
		if suite.Status == "skipped" {
			b.WriteString("SKIP  " + suite.Suite + " (" + strconv.Itoa(suite.Cases) + " cases skipped: " + strconv.Itoa(len(suite.SkippedCases)) + ")\n")
		} else {
			b.WriteString("PASS  " + suite.Suite + ": " + strconv.Itoa(suite.Passed) + "/" + strconv.Itoa(suite.Cases) + " cases, " + strconv.Itoa(suite.Failed) + " failed\n")
		}
	}
	if len(report.Fatal) > 0 {
		b.WriteString("\nFATAL:\n")
		for _, message := range report.Fatal {
			b.WriteString("  - " + message + "\n")
		}
	}
	if len(report.Failures) > 0 {
		b.WriteString("\nFAILURES:\n")
		for _, failure := range report.Failures {
			b.WriteString("  - " + failure.Fixture + " [" + failure.CaseID + "]: " + failure.Message + "\n")
		}
	}
	b.WriteString("\n")
	b.WriteString("total: " + strconv.Itoa(report.TotalPassed) + " passed, " + strconv.Itoa(report.TotalFailed) + " failed, " + strconv.Itoa(report.TotalSkipped) + " skipped (" + report.Clock + ", locale " + report.Locale + ")\n")
	return b.String()
}
