package conformance

import (
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/bitcode-framework/ui-json/go/jsregex"
)

var SuiteNames = []string{
	"expressions",
	"logic",
	"document",
	"render-plan",
	"profiles",
	"actions",
	"ssr",
	"text-expressions",
	"router",
	"styles",
	"data-sources",
	"components",
	"codec",
}

var ConformanceSuites = func() map[string]bool {
	out := make(map[string]bool, len(SuiteNames))
	for _, name := range SuiteNames {
		out[name] = true
	}
	return out
}()

var fixtureCategories = map[string]bool{
	"comparison": true, "path": true, "null": true, "aggregation": true,
	"string-list": true, "date": true, "function": true, "error": true,
	"permission": true,
}

var profileIDs = map[string]bool{
	"web": true, "web-ssr": true, "flutter": true,
	"react-native": true, "email": true, "print": true,
}

var (
	fixturePathRe = regexp.MustCompile(`^[a-z0-9][a-z0-9/_.-]*\.json$`)
	caseIDRe      = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]*$`)
	identifierRe  = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*$`)
	fixtureNameRe = regexp.MustCompile(`^[a-z][a-zA-Z0-9_-]*$`)
	codeRe        = regexp.MustCompile(`^[A-Z][A-Z0-9_]+$`)
	sha256HexRe   = regexp.MustCompile(`^[0-9a-f]{64}$`)
	isoUTCTimeRe  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`)
	isoInstantRe  = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$`)
)

const LegacyIgnoreSentinel = "__IGNORE__"

var ForbiddenExports = map[string]bool{
	"eval": true, "Function": true, "setTimeout": true, "setInterval": true,
	"setImmediate": true, "require": true, "process": true, "globalThis": true,
	"window": true, "document": true, "fetch": true, "constructor": true,
	"__proto__": true, "prototype": true, "reflect": true,
}

var expectKinds = map[string]bool{
	"value": true, "error": true, "denied": true, "valid": true, "diagnostic": true,
	"plan": true, "canonical": true, "ssr": true, "actions": true, "route": true,
	"style": true, "trace": true, "resolved": true, "decoded": true, "encoded": true,
}

var suiteExpectKinds = map[string][]string{
	"expressions":      {"value", "error", "denied"},
	"logic":            {"value", "error", "denied"},
	"document":         {"valid", "diagnostic"},
	"render-plan":      {"plan", "diagnostic"},
	"profiles":         {"valid", "diagnostic"},
	"actions":          {"actions", "diagnostic"},
	"ssr":              {"ssr", "diagnostic"},
	"text-expressions": {"canonical", "error"},
	"router":           {"route", "ssr", "diagnostic"},
	"styles":           {"style", "diagnostic"},
	"data-sources":     {"trace", "diagnostic"},
	"components":       {"valid", "diagnostic", "resolved"},
	"codec":            {"decoded", "encoded", "diagnostic"},
}

var deniedReasons = map[string]bool{
	"unauthorized-field":   true,
	"unauthorized-service": true,
}

func isPlainRecordAny(value any) bool {
	_, ok := value.(map[string]any)
	return ok
}

func asRecord(value any) (map[string]any, bool) {
	record, ok := value.(map[string]any)
	return record, ok
}

func hasOwn(record map[string]any, key string) bool {
	_, ok := record[key]
	return ok
}

func nonEmptyRecord(value any) bool {
	record, ok := value.(map[string]any)
	return ok && len(record) > 0
}

func sortedKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func checkClosed(record map[string]any, allowed []string, label string, errors *[]string) {
	set := make(map[string]bool, len(allowed))
	for _, key := range allowed {
		set[key] = true
	}
	for _, key := range sortedKeys(record) {
		if !set[key] {
			*errors = append(*errors, label+": unknown field '"+key+"'")
		}
	}
}

func daysInMonthForInstant(year, month int) int {
	if month == 2 {
		leap := (year%4 == 0 && year%100 != 0) || year%400 == 0
		if leap {
			return 29
		}
		return 28
	}
	lengths := []int{31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31}
	if month-1 < 0 || month-1 >= len(lengths) {
		return 0
	}
	return lengths[month-1]
}

// IsIsoInstant mirrors isIsoInstant in src/conformance/validate.ts.
func IsIsoInstant(value any) bool {
	text, ok := value.(string)
	if !ok {
		return false
	}
	match := isoInstantRe.FindStringSubmatch(text)
	if match == nil {
		return false
	}
	year, _ := strconv.Atoi(match[1])
	month, _ := strconv.Atoi(match[2])
	day, _ := strconv.Atoi(match[3])
	hour, _ := strconv.Atoi(match[4])
	minute, _ := strconv.Atoi(match[5])
	second, _ := strconv.Atoi(match[6])
	if month < 1 || month > 12 {
		return false
	}
	if day < 1 || day > daysInMonthForInstant(year, month) {
		return false
	}
	if hour > 23 || minute > 59 || second > 59 {
		return false
	}
	zone := match[8]
	if zone != "" && zone != "Z" {
		digits := strings.ReplaceAll(zone[1:], ":", "")
		offsetHours, _ := strconv.Atoi(digits[0:2])
		offsetMinutes, _ := strconv.Atoi(digits[2:4])
		if offsetHours > 23 || offsetMinutes > 59 {
			return false
		}
	}
	return jsDateParse(text)
}

// jsDateParse approximates Number.isFinite(Date.parse(value)) for the
// restricted ISO-8601 instant shape already validated by isoInstantRe.
func jsDateParse(text string) bool {
	layout := "2006-01-02T15:04:05Z07:00"
	if _, err := time.Parse(layout, text); err == nil {
		return true
	}
	// Fractional seconds: strip the fraction and keep the zone.
	if idx := strings.Index(text, "."); idx >= 0 {
		rest := text[idx+1:]
		zoneIdx := strings.IndexAny(rest, "Zz+-")
		if zoneIdx >= 0 {
			normalized := text[:idx] + rest[zoneIdx:]
			if _, err := time.Parse(layout, normalized); err == nil {
				return true
			}
		}
	}
	return false
}

func isJSONValueConformance(value any) bool {
	switch v := value.(type) {
	case nil, bool, string:
		return true
	case float64:
		return !isNaNOrInfFloat(v)
	case []any:
		for _, item := range v {
			if !isJSONValueConformance(item) {
				return false
			}
		}
		return true
	case map[string]any:
		for _, item := range v {
			if !isJSONValueConformance(item) {
				return false
			}
		}
		return true
	default:
		return false
	}
}

func isNaNOrInfFloat(v float64) bool {
	return v != v || v > 1.7976931348623157e308 || v < -1.7976931348623157e308
}

func validateRegex(pattern any, label string, errors *[]string) {
	text, ok := pattern.(string)
	if !ok || len(text) == 0 {
		*errors = append(*errors, label+": pathPattern must be a non-empty string")
		return
	}
	if _, err := jsregex.Compile(text); err != nil {
		*errors = append(*errors, label+": pathPattern is not a valid regex: "+err.Error())
	}
}

// ValidateManifest mirrors validateManifest in src/conformance/validate.ts.
func ValidateManifest(manifest any) []string {
	errors := []string{}
	record, ok := asRecord(manifest)
	if !ok {
		return []string{"manifest: must be a JSON object"}
	}
	checkClosed(record, []string{"specVersion", "name", "description", "suites"}, "manifest", &errors)
	if record["specVersion"] != "v1" {
		errors = append(errors, "manifest: specVersion must be 'v1'")
	}
	name, nameOk := record["name"].(string)
	if !nameOk || !identifierRe.MatchString(name) {
		errors = append(errors, "manifest: name must match ^[a-zA-Z_][a-zA-Z0-9_]*$")
	}
	if hasOwn(record, "description") {
		if _, ok := record["description"].(string); !ok {
			errors = append(errors, "manifest: description must be a string")
		}
	}
	suites, ok := record["suites"].([]any)
	if !ok || len(suites) == 0 {
		errors = append(errors, "manifest: suites must be a non-empty array")
		return errors
	}
	seenSuites := map[string]bool{}
	for i, entryValue := range suites {
		label := "manifest.suites[" + strconv.Itoa(i) + "]"
		entry, ok := asRecord(entryValue)
		if !ok {
			errors = append(errors, label+": must be an object")
			continue
		}
		checkClosed(entry, []string{"suite", "fixtures"}, label, &errors)
		suite, suiteOk := entry["suite"].(string)
		if !suiteOk || !ConformanceSuites[suite] {
			errors = append(errors, label+": unknown suite '"+jsString(entry["suite"])+"'")
		} else if seenSuites[suite] {
			errors = append(errors, label+": duplicate suite '"+suite+"'")
		} else {
			seenSuites[suite] = true
		}
		fixtures, fixturesOk := entry["fixtures"].([]any)
		if !fixturesOk || len(fixtures) == 0 {
			errors = append(errors, label+": fixtures must be a non-empty array")
			continue
		}
		seenFixtures := map[string]bool{}
		for j, fixtureValue := range fixtures {
			fixtureLabel := label + ".fixtures[" + strconv.Itoa(j) + "]"
			fixturePath, pathOk := fixtureValue.(string)
			if !pathOk || !fixturePathRe.MatchString(fixturePath) {
				errors = append(errors, fixtureLabel+": fixture path must match ^[a-z0-9][a-z0-9/_.-]*\\.json$")
			} else if seenFixtures[fixturePath] {
				errors = append(errors, fixtureLabel+": duplicate fixture '"+fixturePath+"'")
			} else {
				seenFixtures[fixturePath] = true
			}
		}
	}
	return errors
}

// ValidateFixtureWrapper mirrors validateFixtureWrapper in src/conformance/validate.ts.
// ajvValidator returns schema error messages for a fixture (or nil when valid).
func ValidateFixtureWrapper(
	relPath string,
	fixture any,
	manifestSuite string,
	ajvValidator func(relPath string, fixture any) []string,
) []string {
	errors := []string{}
	label := relPath
	if ajvValidator != nil {
		for _, message := range ajvValidator(relPath, fixture) {
			errors = append(errors, label+": schema: "+message)
		}
	}
	record, ok := asRecord(fixture)
	if !ok {
		errors = append(errors, label+": fixture must be a JSON object")
		return errors
	}
	checkClosed(record, []string{"specVersion", "name", "description", "suite", "category", "cases"}, label, &errors)
	_, hasSpecVersion := record["specVersion"]
	if hasSpecVersion && record["specVersion"] != "v1" {
		errors = append(errors, label+": specVersion must be 'v1' when present")
	}
	name, nameOk := record["name"].(string)
	if !nameOk || !fixtureNameRe.MatchString(name) {
		errors = append(errors, label+": name must match ^[a-z][a-zA-Z0-9_-]*$")
	}
	if hasOwn(record, "description") {
		if _, ok := record["description"].(string); !ok {
			errors = append(errors, label+": description must be a string")
		}
	}
	suiteValue, hasSuite := record["suite"]
	_ = suiteValue
	if hasSpecVersion && !hasSuite {
		errors = append(errors, label+": specVersion requires suite")
	}
	effectiveSuite := manifestSuite
	if hasSuite {
		suite, suiteOk := record["suite"].(string)
		if !suiteOk || !ConformanceSuites[suite] {
			errors = append(errors, label+": unknown suite '"+jsString(record["suite"])+"'")
			effectiveSuite = manifestSuite
		} else {
			effectiveSuite = suite
			if suite != manifestSuite {
				errors = append(errors, label+": fixture suite '"+suite+"' does not match manifest suite '"+manifestSuite+"'")
			}
		}
	} else if manifestSuite != "expressions" {
		errors = append(errors, label+": fixture omits suite (implicitly 'expressions') but manifest suite is '"+manifestSuite+"'")
	}
	if hasOwn(record, "category") {
		category, categoryOk := record["category"].(string)
		if !categoryOk || !fixtureCategories[category] {
			errors = append(errors, label+": unknown category '"+jsString(record["category"])+"'")
		}
	}
	cases, casesOk := record["cases"].([]any)
	if !casesOk || len(cases) == 0 {
		errors = append(errors, label+": cases must be a non-empty array")
		return errors
	}
	legacy := !hasSpecVersion
	seenIds := map[string]bool{}
	for i, caseValue := range cases {
		caseLabel := label + ": cases[" + strconv.Itoa(i) + "]"
		caseRecord, ok := asRecord(caseValue)
		if !ok {
			errors = append(errors, caseLabel+": must be an object")
			continue
		}
		id, idOk := caseRecord["id"].(string)
		if !idOk || !caseIDRe.MatchString(id) {
			errors = append(errors, caseLabel+": id must match ^[A-Za-z0-9][A-Za-z0-9_-]*$")
		} else if seenIds[id] {
			errors = append(errors, caseLabel+": duplicate case id '"+id+"'")
		} else {
			seenIds[id] = true
		}
		caseName := caseLabel
		if idOk {
			caseName = label + " [" + id + "]"
		}
		validateCaseForSuite(caseRecord, effectiveSuite, caseName, legacy, &errors)
	}
	return errors
}

func validateCommonCaseFields(caseValue map[string]any, label string, errors *[]string) {
	if hasOwn(caseValue, "description") {
		if _, ok := caseValue["description"].(string); !ok {
			*errors = append(*errors, label+": description must be a string")
		}
	}
	if hasOwn(caseValue, "notes") {
		if _, ok := caseValue["notes"].(string); !ok {
			*errors = append(*errors, label+": notes must be a string")
		}
	}
	if !hasOwn(caseValue, "expect") {
		*errors = append(*errors, label+": missing expect")
	} else {
		validateExpect(caseValue["expect"], label+".expect", errors)
	}
}

func validateCaseForSuite(caseValue map[string]any, suite, label string, legacy bool, errors *[]string) {
	switch suite {
	case "expressions":
		validateExpressionCase(caseValue, label, legacy, errors)
	case "logic":
		validateLogicCase(caseValue, label, errors)
	case "document":
		validateDocumentCase(caseValue, label, errors)
	case "render-plan":
		validateRenderPlanCase(caseValue, label, errors)
	case "profiles":
		validateProfileCase(caseValue, label, errors)
	case "actions":
		validateActionCase(caseValue, label, errors)
	case "ssr":
		validateSsrCase(caseValue, label, errors)
	case "text-expressions":
		validateTextExpressionCase(caseValue, label, errors)
	case "router":
		validateRouterCase(caseValue, label, errors)
	case "styles":
		validateStyleCase(caseValue, label, errors)
	case "data-sources":
		validateDataSourceCase(caseValue, label, errors)
	case "components":
		validateComponentCase(caseValue, label, errors)
	case "codec":
		validateCodecCase(caseValue, label, errors)
	default:
		validateReservedSuiteCase(caseValue, label, errors)
	}
	validateSuiteExpectKind(caseValue, suite, label, errors)
}

func validateSuiteExpectKind(caseValue map[string]any, suite, label string, errors *[]string) {
	allowed, ok := suiteExpectKinds[suite]
	if !ok {
		return
	}
	expectValue, ok := asRecord(caseValue["expect"])
	if !ok {
		return
	}
	kind, kindOk := expectValue["kind"].(string)
	if !kindOk || !expectKinds[kind] {
		return
	}
	for _, item := range allowed {
		if item == kind {
			return
		}
	}
	*errors = append(*errors, label+".expect: kind '"+kind+"' is not allowed for suite '"+suite+"' (allowed: "+strings.Join(allowed, ", ")+")")
}

func validateExpressionCase(caseValue map[string]any, label string, legacy bool, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "expr", "scope", "permissions", "expect"}, label, errors)
	if !nonEmptyRecord(caseValue["expr"]) {
		*errors = append(*errors, label+": expr must be a non-empty object")
	}
	if !hasOwn(caseValue, "scope") {
		*errors = append(*errors, label+": missing scope")
	} else {
		validateScope(caseValue["scope"], label+".scope", errors)
	}
	if hasOwn(caseValue, "permissions") {
		validatePermissionSnapshot(caseValue["permissions"], label+".permissions", errors)
	}
	validateCommonCaseFields(caseValue, label, errors)
	if expectValue, ok := asRecord(caseValue["expect"]); ok && expectValue["kind"] == "value" && expectValue["value"] == LegacyIgnoreSentinel && !legacy {
		*errors = append(*errors, label+": '"+LegacyIgnoreSentinel+"' is a legacy-only sentinel and is forbidden in v1 fixtures")
	}
}

func validateLogicCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "target", "modules", "export", "args", "scope", "uses", "callActions", "expect"}, label, errors)
	target, targetOk := caseValue["target"].(string)
	if !targetOk || !fixturePathRe.MatchString(target) {
		*errors = append(*errors, label+": target must be a fixture path")
	}
	modules, modulesOk := asRecord(caseValue["modules"])
	if !modulesOk || len(modules) == 0 {
		*errors = append(*errors, label+": modules must be a non-empty object")
	} else {
		for _, key := range sortedKeys(modules) {
			if !isPlainRecordAny(modules[key]) {
				*errors = append(*errors, label+": modules['"+key+"'] must be an object")
			}
		}
	}
	exportName, exportOk := caseValue["export"].(string)
	if !exportOk || !identifierRe.MatchString(exportName) || ForbiddenExports[exportName] {
		*errors = append(*errors, label+": export must be a safe identifier")
	}
	if hasOwn(caseValue, "args") {
		args, ok := caseValue["args"].([]any)
		if !ok || !isJSONValueConformance(args) {
			*errors = append(*errors, label+": args must be an array of JSON values")
		}
	}
	if hasOwn(caseValue, "scope") {
		validateScope(caseValue["scope"], label+".scope", errors)
	}
	if hasOwn(caseValue, "uses") {
		uses, usesOk := asRecord(caseValue["uses"])
		if !usesOk || len(uses) == 0 {
			*errors = append(*errors, label+".uses: must be a non-empty object")
		} else {
			for _, alias := range sortedKeys(uses) {
				pinLabel := label + ".uses['" + alias + "']"
				pin, pinOk := asRecord(uses[alias])
				if !pinOk {
					*errors = append(*errors, pinLabel+": must be an object")
					continue
				}
				checkClosed(pin, []string{"path", "version", "sha256"}, pinLabel, errors)
				path, pathOk := pin["path"].(string)
				if !pathOk || len(path) == 0 {
					*errors = append(*errors, pinLabel+".path: must be a non-empty string")
				}
				if hasOwn(pin, "version") {
					version, ok := pin["version"].(string)
					if !ok || len(version) == 0 {
						*errors = append(*errors, pinLabel+".version: must be a non-empty string")
					}
				}
				if hasOwn(pin, "sha256") {
					sha, ok := pin["sha256"].(string)
					if !ok || !sha256HexRe.MatchString(sha) {
						*errors = append(*errors, pinLabel+".sha256: must be 64 lowercase hex characters")
					}
				}
			}
		}
	}
	if hasOwn(caseValue, "callActions") {
		callActions, ok := asRecord(caseValue["callActions"])
		if !ok || len(callActions) == 0 {
			*errors = append(*errors, label+".callActions: must be a non-empty object")
		} else {
			for _, key := range sortedKeys(callActions) {
				if !isPlainRecordAny(callActions[key]) {
					*errors = append(*errors, label+".callActions['"+key+"']: must be an object")
				}
			}
		}
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateDocumentCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "document", "manifest", "manifests", "profile", "expect"}, label, errors)
	if !nonEmptyRecord(caseValue["document"]) {
		*errors = append(*errors, label+": document must be a non-empty object")
	}
	if hasOwn(caseValue, "manifest") && !nonEmptyRecord(caseValue["manifest"]) {
		*errors = append(*errors, label+": manifest must be a non-empty object")
	}
	if hasOwn(caseValue, "manifests") && !nonEmptyRecord(caseValue["manifests"]) {
		*errors = append(*errors, label+": manifests must be a non-empty object")
	}
	if hasOwn(caseValue, "profile") {
		validateProfileRef(caseValue["profile"], label+".profile", errors)
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateProfileRef(value any, label string, errors *[]string) {
	if text, ok := value.(string); ok {
		if !profileIDs[text] {
			*errors = append(*errors, label+": profile must be one of web, web-ssr, flutter, react-native, email, print")
		}
		return
	}
	if !nonEmptyRecord(value) {
		*errors = append(*errors, label+": must be a profile id or non-empty capability manifest object")
	}
}

func validateRenderPlanCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "document", "profile", "scope", "expect"}, label, errors)
	if !nonEmptyRecord(caseValue["document"]) {
		*errors = append(*errors, label+": document must be a non-empty object")
	}
	profile, ok := caseValue["profile"].(string)
	if !ok || !profileIDs[profile] {
		*errors = append(*errors, label+": profile must be one of web, web-ssr, flutter, react-native, email, print")
	}
	if hasOwn(caseValue, "scope") {
		validateScope(caseValue["scope"], label+".scope", errors)
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateProfileCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "manifest", "document", "router", "expect"}, label, errors)
	if !nonEmptyRecord(caseValue["manifest"]) {
		*errors = append(*errors, label+": manifest must be a non-empty object")
	}
	hasDocument := hasOwn(caseValue, "document")
	hasRouter := hasOwn(caseValue, "router")
	if hasDocument == hasRouter {
		*errors = append(*errors, label+": exactly one of document or router is required")
	}
	if hasDocument && !nonEmptyRecord(caseValue["document"]) {
		*errors = append(*errors, label+": document must be a non-empty object")
	}
	if hasRouter && !nonEmptyRecord(caseValue["router"]) {
		*errors = append(*errors, label+": router must be a non-empty object")
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateActionCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "document", "profile", "scope", "trigger", "action", "steps", "expect"}, label, errors)
	if !nonEmptyRecord(caseValue["document"]) {
		*errors = append(*errors, label+": document must be a non-empty object")
	}
	if hasOwn(caseValue, "profile") {
		validateProfileRef(caseValue["profile"], label+".profile", errors)
	}
	if !hasOwn(caseValue, "scope") {
		*errors = append(*errors, label+": missing scope")
	} else {
		validateScope(caseValue["scope"], label+".scope", errors)
	}
	if hasOwn(caseValue, "trigger") {
		trigger, ok := caseValue["trigger"].(string)
		if !ok || len(trigger) == 0 {
			*errors = append(*errors, label+": trigger must be a non-empty string")
		}
	}
	if hasOwn(caseValue, "action") && !nonEmptyRecord(caseValue["action"]) {
		*errors = append(*errors, label+": action must be a non-empty object")
	}
	if hasOwn(caseValue, "steps") {
		steps, ok := caseValue["steps"].([]any)
		if !ok || len(steps) == 0 {
			*errors = append(*errors, label+": steps must be a non-empty array")
		} else {
			for index, step := range steps {
				validateActionStep(step, label+".steps["+strconv.Itoa(index)+"]", errors)
			}
		}
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateActionStep(stepValue any, label string, errors *[]string) {
	step, ok := asRecord(stepValue)
	if !ok {
		*errors = append(*errors, label+": must be an object")
		return
	}
	stepType, _ := step["type"].(string)
	if stepType == "dispatch" {
		checkClosed(step, []string{"type", "times", "await"}, label, errors)
		if hasOwn(step, "times") {
			times, ok := step["times"].(float64)
			if !ok || times != float64(int64(times)) || times < 1 {
				*errors = append(*errors, label+".times: must be an integer >= 1")
			}
		}
		if hasOwn(step, "await") {
			if _, ok := step["await"].(bool); !ok {
				*errors = append(*errors, label+".await: must be a boolean")
			}
		}
		return
	}
	if stepType == "resolve" || stepType == "reject" {
		valueKey := "payload"
		if stepType == "reject" {
			valueKey = "error"
		}
		checkClosed(step, []string{"type", "key", valueKey}, label, errors)
		key, keyOk := step["key"].(string)
		if !keyOk || len(key) == 0 {
			*errors = append(*errors, label+".key: must be a non-empty string")
		}
		if !hasOwn(step, valueKey) {
			*errors = append(*errors, label+": missing "+valueKey)
		}
		return
	}
	if stepType == "advanceClock" {
		checkClosed(step, []string{"type", "ms"}, label, errors)
		ms, ok := step["ms"].(float64)
		if !ok || ms != float64(int64(ms)) || ms < 0 {
			*errors = append(*errors, label+".ms: must be an integer >= 0")
		}
		return
	}
	if stepType == "unmount" || stepType == "flush" {
		checkClosed(step, []string{"type"}, label, errors)
		return
	}
	*errors = append(*errors, label+": type must be one of dispatch, resolve, reject, advanceClock, unmount, flush")
}

func validateRouterCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "router", "profile", "manifest", "scope", "location", "expect"}, label, errors)
	if !nonEmptyRecord(caseValue["router"]) {
		*errors = append(*errors, label+": router must be a non-empty object")
	}
	if hasOwn(caseValue, "profile") {
		validateProfileRef(caseValue["profile"], label+".profile", errors)
	}
	if hasOwn(caseValue, "manifest") && !nonEmptyRecord(caseValue["manifest"]) {
		*errors = append(*errors, label+": manifest must be a non-empty object")
	}
	if hasOwn(caseValue, "scope") {
		validateScope(caseValue["scope"], label+".scope", errors)
	}
	location, ok := asRecord(caseValue["location"])
	if !ok {
		*errors = append(*errors, label+": location must be an object")
	} else {
		checkClosed(location, []string{"path", "query"}, label+".location", errors)
		path, pathOk := location["path"].(string)
		if !pathOk || len(path) == 0 {
			*errors = append(*errors, label+".location: path must be a non-empty string")
		}
		if hasOwn(location, "query") && !isPlainRecordAny(location["query"]) {
			*errors = append(*errors, label+".location: query must be an object")
		}
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateStyleCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "document", "profile", "scope", "expect"}, label, errors)
	if !nonEmptyRecord(caseValue["document"]) {
		*errors = append(*errors, label+": document must be a non-empty object")
	}
	if hasOwn(caseValue, "profile") {
		validateProfileRef(caseValue["profile"], label+".profile", errors)
	}
	if hasOwn(caseValue, "scope") {
		validateScope(caseValue["scope"], label+".scope", errors)
	}
	validateCommonCaseFields(caseValue, label, errors)
}

var dataSourceSteps = map[string]bool{
	"mount": true, "resolve": true, "reject": true, "refresh": true,
	"setScope": true, "unmount": true, "capture": true,
}

func validateDataSourceCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "document", "manifest", "scope", "steps", "expect"}, label, errors)
	if !nonEmptyRecord(caseValue["document"]) {
		*errors = append(*errors, label+": document must be a non-empty object")
	}
	if hasOwn(caseValue, "manifest") {
		validateProfileRef(caseValue["manifest"], label+".manifest", errors)
	}
	if !hasOwn(caseValue, "scope") {
		*errors = append(*errors, label+": missing scope")
	} else {
		validateScope(caseValue["scope"], label+".scope", errors)
	}
	steps, ok := caseValue["steps"].([]any)
	if !ok || len(steps) == 0 {
		*errors = append(*errors, label+": steps must be a non-empty array")
	} else {
		for index, stepValue := range steps {
			stepLabel := label + ".steps[" + strconv.Itoa(index) + "]"
			step, ok := asRecord(stepValue)
			if !ok {
				*errors = append(*errors, stepLabel+": must be an object")
				continue
			}
			stepType, typeOk := step["type"].(string)
			if !typeOk || !dataSourceSteps[stepType] {
				*errors = append(*errors, stepLabel+": type must be one of mount, resolve, reject, refresh, setScope, unmount, capture")
				continue
			}
			if stepType == "mount" || stepType == "unmount" || stepType == "capture" {
				checkClosed(step, []string{"type"}, stepLabel, errors)
				continue
			}
			if stepType == "setScope" {
				checkClosed(step, []string{"type", "scope"}, stepLabel, errors)
				if !hasOwn(step, "scope") {
					*errors = append(*errors, stepLabel+": missing scope")
				} else {
					validateScope(step["scope"], stepLabel+".scope", errors)
				}
				continue
			}
			if stepType == "resolve" {
				checkClosed(step, []string{"type", "key", "payload"}, stepLabel, errors)
				key, keyOk := step["key"].(string)
				if !keyOk || len(key) == 0 {
					*errors = append(*errors, stepLabel+": key must be a non-empty string")
				}
				if !hasOwn(step, "payload") {
					*errors = append(*errors, stepLabel+": missing payload")
				} else if !isJSONValueConformance(step["payload"]) {
					*errors = append(*errors, stepLabel+": payload must be a JSON value")
				}
				continue
			}
			if stepType == "reject" {
				checkClosed(step, []string{"type", "key", "error"}, stepLabel, errors)
				key, keyOk := step["key"].(string)
				if !keyOk || len(key) == 0 {
					*errors = append(*errors, stepLabel+": key must be a non-empty string")
				}
				if !hasOwn(step, "error") {
					*errors = append(*errors, stepLabel+": missing error")
				} else if !isJSONValueConformance(step["error"]) {
					*errors = append(*errors, stepLabel+": error must be a JSON value")
				}
				continue
			}
			checkClosed(step, []string{"type", "key"}, stepLabel, errors)
			key, keyOk := step["key"].(string)
			if !keyOk || len(key) == 0 {
				*errors = append(*errors, stepLabel+": key must be a non-empty string")
			}
		}
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateComponentCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "manifest", "document", "registry", "expect"}, label, errors)
	if !nonEmptyRecord(caseValue["manifest"]) {
		*errors = append(*errors, label+": manifest must be a non-empty object")
	}
	if hasOwn(caseValue, "document") && !nonEmptyRecord(caseValue["document"]) {
		*errors = append(*errors, label+": document must be a non-empty object")
	}
	if hasOwn(caseValue, "registry") {
		registry, ok := asRecord(caseValue["registry"])
		if !ok || len(registry) == 0 {
			*errors = append(*errors, label+": registry must be a non-empty object")
		} else {
			for _, componentType := range sortedKeys(registry) {
				if !nonEmptyRecord(registry[componentType]) {
					*errors = append(*errors, label+": registry['"+componentType+"'] must be a non-empty object")
				}
			}
		}
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateCodecCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "syntax", "input", "value", "expect"}, label, errors)
	syntax, _ := caseValue["syntax"].(string)
	if syntax != "jsonc" && syntax != "yaml" && syntax != "xml" {
		*errors = append(*errors, label+": syntax must be jsonc, yaml or xml")
	}
	hasInput := hasOwn(caseValue, "input")
	hasValue := hasOwn(caseValue, "value")
	if hasInput == hasValue {
		*errors = append(*errors, label+": exactly one of input or value is required")
	}
	if hasInput {
		if _, ok := caseValue["input"].(string); !ok {
			*errors = append(*errors, label+": input must be a string")
		}
	}
	if hasValue && !isJSONValueConformance(caseValue["value"]) {
		*errors = append(*errors, label+": value must be a JSON value")
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateSsrCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{
		"id", "description", "notes", "document", "manifest", "scope", "head", "status",
		"redirect", "guardTimeout", "forbidden", "notFound", "error", "preloadedData",
		"preloadedMetaData", "preload", "routeRequirements", "maxSnapshotBytes", "expect",
	}, label, errors)
	if !nonEmptyRecord(caseValue["document"]) {
		*errors = append(*errors, label+": document must be a non-empty object")
	}
	if !nonEmptyRecord(caseValue["manifest"]) {
		*errors = append(*errors, label+": manifest must be a non-empty object")
	}
	if !hasOwn(caseValue, "scope") {
		*errors = append(*errors, label+": missing scope")
	} else {
		validateScope(caseValue["scope"], label+".scope", errors)
	}
	for _, key := range []string{"head", "preloadedData", "preloadedMetaData", "routeRequirements"} {
		if hasOwn(caseValue, key) && !isPlainRecordAny(caseValue[key]) {
			*errors = append(*errors, label+"."+key+": must be an object")
		}
	}
	if hasOwn(caseValue, "status") {
		validateStatusCode(caseValue["status"], label, errors)
	}
	if hasOwn(caseValue, "redirect") {
		redirect, ok := asRecord(caseValue["redirect"])
		if !ok {
			*errors = append(*errors, label+".redirect: must be an object")
		} else {
			checkClosed(redirect, []string{"location", "replace"}, label+".redirect", errors)
			validateNonEmptyStringField(redirect, "location", label+".redirect", errors)
			if hasOwn(redirect, "replace") {
				if _, ok := redirect["replace"].(bool); !ok {
					*errors = append(*errors, label+".redirect.replace: must be a boolean")
				}
			}
		}
	}
	for _, key := range []string{"guardTimeout", "forbidden", "notFound", "error"} {
		if hasOwn(caseValue, key) {
			if _, ok := caseValue[key].(bool); !ok {
				*errors = append(*errors, label+"."+key+": must be a boolean")
			}
		}
	}
	if hasOwn(caseValue, "preload") {
		preload, ok := asRecord(caseValue["preload"])
		if !ok {
			*errors = append(*errors, label+".preload: must be an object")
		} else {
			checkClosed(preload, []string{"responses", "policy"}, label+".preload", errors)
			if hasOwn(preload, "responses") && !isPlainRecordAny(preload["responses"]) {
				*errors = append(*errors, label+".preload.responses: must be an object")
			}
			if hasOwn(preload, "policy") {
				policy, policyOk := asRecord(preload["policy"])
				if !policyOk {
					*errors = append(*errors, label+".preload.policy: must be an object")
				} else {
					for _, key := range sortedKeys(policy) {
						value := policy[key]
						if value != "ssr" && value != "both" && value != "client" {
							*errors = append(*errors, label+".preload.policy['"+key+"']: must be ssr, both or client")
						}
					}
				}
			}
		}
	}
	if hasOwn(caseValue, "maxSnapshotBytes") {
		maxBytes, ok := caseValue["maxSnapshotBytes"].(float64)
		if !ok || maxBytes != float64(int64(maxBytes)) || maxBytes < 1 || maxBytes > 8388608 {
			*errors = append(*errors, label+".maxSnapshotBytes: must be an integer between 1 and 8388608")
		}
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateTextExpressionCase(caseValue map[string]any, label string, errors *[]string) {
	checkClosed(caseValue, []string{"id", "description", "notes", "text", "expect"}, label, errors)
	text, ok := caseValue["text"].(string)
	if !ok || len(text) == 0 {
		*errors = append(*errors, label+": text must be a non-empty string")
	} else if utf8.RuneCountInString(text) > 4096 {
		*errors = append(*errors, label+": text must be at most 4096 characters")
	}
	validateCommonCaseFields(caseValue, label, errors)
}

func validateReservedSuiteCase(caseValue map[string]any, label string, errors *[]string) {
	forms := []func(map[string]any, string, *[]string){
		func(value map[string]any, name string, list *[]string) {
			validateExpressionCase(value, name, true, list)
		},
		validateLogicCase,
		validateDocumentCase,
		validateRenderPlanCase,
		validateProfileCase,
		validateActionCase,
		validateSsrCase,
		validateTextExpressionCase,
		validateRouterCase,
		validateStyleCase,
		validateDataSourceCase,
		validateComponentCase,
		validateCodecCase,
	}
	for _, form := range forms {
		probe := []string{}
		form(caseValue, label, &probe)
		if len(probe) == 0 {
			return
		}
	}
	*errors = append(*errors, label+": case does not match any defined case form")
}

func validateScope(scopeValue any, label string, errors *[]string) {
	scope, ok := asRecord(scopeValue)
	if !ok {
		*errors = append(*errors, label+": must be an object")
		return
	}
	checkClosed(scope, []string{"values", "meta", "data", "services", "args", "permissions"}, label, errors)
	for _, key := range []string{"values", "meta", "data", "services", "args"} {
		if hasOwn(scope, key) && !isPlainRecordAny(scope[key]) {
			*errors = append(*errors, label+"."+key+": must be an object")
		}
	}
	if hasOwn(scope, "permissions") {
		validatePermissionSnapshot(scope["permissions"], label+".permissions", errors)
	}
}

var permissionSnapshotFields = []string{
	"allowedValueFields", "allowedDataKeys", "allowedServices", "facts", "superuser",
}

func validatePermissionSnapshot(value any, label string, errors *[]string) {
	snapshot, ok := asRecord(value)
	if !ok {
		*errors = append(*errors, label+": permissions must be a JSON object (permission snapshot)")
		return
	}
	checkClosed(snapshot, permissionSnapshotFields, label, errors)
	for _, key := range []string{"allowedValueFields", "allowedDataKeys", "allowedServices"} {
		if !hasOwn(snapshot, key) {
			continue
		}
		raw, ok := snapshot[key].([]any)
		if !ok {
			*errors = append(*errors, label+"."+key+": must be an array of strings")
			continue
		}
		for _, item := range raw {
			if _, ok := item.(string); !ok {
				*errors = append(*errors, label+"."+key+": must be an array of strings")
				break
			}
		}
	}
	if hasOwn(snapshot, "facts") {
		facts, ok := asRecord(snapshot["facts"])
		if !ok {
			*errors = append(*errors, label+".facts: must be an object of booleans")
		} else {
			for _, name := range sortedKeys(facts) {
				if _, ok := facts[name].(bool); !ok {
					*errors = append(*errors, label+".facts."+name+": must be a boolean")
				}
			}
		}
	}
	if hasOwn(snapshot, "superuser") {
		if _, ok := snapshot["superuser"].(bool); !ok {
			*errors = append(*errors, label+".superuser: must be a boolean")
		}
	}
}

func validateCodeList(value any, label string, errors *[]string) {
	list, ok := value.([]any)
	if !ok {
		*errors = append(*errors, label+": diagnostics must be an array")
		return
	}
	for _, codeValue := range list {
		code, ok := codeValue.(string)
		if !ok || !codeRe.MatchString(code) {
			*errors = append(*errors, label+": diagnostic codes must match ^[A-Z][A-Z0-9_]+$")
		}
	}
}

func validateStatusCode(value any, label string, errors *[]string) {
	status, ok := value.(float64)
	if !ok || status != float64(int64(status)) || status < 200 || status > 599 {
		*errors = append(*errors, label+": status must be an integer between 200 and 599")
	}
}

func validateNonEmptyStringField(record map[string]any, key, label string, errors *[]string) {
	value, ok := record[key].(string)
	if !ok || len(value) == 0 {
		*errors = append(*errors, label+"."+key+": must be a non-empty string")
	}
}

func validateStringArrayField(record map[string]any, key, label string, errors *[]string) {
	value, ok := record[key].([]any)
	if !ok {
		*errors = append(*errors, label+"."+key+": must be an array of non-empty strings")
		return
	}
	for _, item := range value {
		text, ok := item.(string)
		if !ok || len(text) == 0 {
			*errors = append(*errors, label+"."+key+": must be an array of non-empty strings")
			return
		}
	}
}

func validateExpect(expectValue any, label string, errors *[]string) {
	expect, ok := asRecord(expectValue)
	if !ok {
		*errors = append(*errors, label+": must be an object")
		return
	}
	kind, kindOk := expect["kind"].(string)
	if !kindOk || !expectKinds[kind] {
		*errors = append(*errors, label+": unknown expect kind '"+jsString(expect["kind"])+"'")
		return
	}
	switch kind {
	case "value":
		checkClosed(expect, []string{"kind", "value"}, label, errors)
		if !hasOwn(expect, "value") {
			*errors = append(*errors, label+": missing value")
		} else if !isJSONValueConformance(expect["value"]) {
			*errors = append(*errors, label+": value must be a JSON value")
		}
	case "error":
		checkClosed(expect, []string{"kind", "code", "pathPattern"}, label, errors)
		code, ok := expect["code"].(string)
		if !ok || !codeRe.MatchString(code) {
			*errors = append(*errors, label+": error code must match ^[A-Z][A-Z0-9_]+$")
		}
		if hasOwn(expect, "pathPattern") {
			validateRegex(expect["pathPattern"], label, errors)
		}
	case "denied":
		checkClosed(expect, []string{"kind", "reason"}, label, errors)
		reason, ok := expect["reason"].(string)
		if !ok || !deniedReasons[reason] {
			*errors = append(*errors, label+": denied reason must be unauthorized-field or unauthorized-service")
		}
	case "valid":
		checkClosed(expect, []string{"kind"}, label, errors)
	case "diagnostic":
		checkClosed(expect, []string{"kind", "code", "pathPattern"}, label, errors)
		code, ok := expect["code"].(string)
		if !ok || !codeRe.MatchString(code) {
			*errors = append(*errors, label+": diagnostic code must match ^[A-Z][A-Z0-9_]+$")
		}
		if hasOwn(expect, "pathPattern") {
			validateRegex(expect["pathPattern"], label, errors)
		}
	case "plan":
		checkClosed(expect, []string{"kind", "plan", "diagnostics"}, label, errors)
		if !hasOwn(expect, "plan") {
			*errors = append(*errors, label+": missing plan")
		} else if !isJSONValueConformance(expect["plan"]) {
			*errors = append(*errors, label+": plan must be a JSON value")
		}
		if hasOwn(expect, "diagnostics") {
			validateCodeList(expect["diagnostics"], label+".diagnostics", errors)
		}
	case "canonical":
		checkClosed(expect, []string{"kind", "ast"}, label, errors)
		if !hasOwn(expect, "ast") {
			*errors = append(*errors, label+": missing ast")
		} else if !nonEmptyRecord(expect["ast"]) {
			*errors = append(*errors, label+": ast must be a non-empty expression object")
		}
	case "ssr":
		checkClosed(expect, []string{"kind", "html", "plan", "head", "status", "location", "snapshot", "diagnostics"}, label, errors)
		if _, ok := expect["html"].(string); !ok {
			*errors = append(*errors, label+": html must be a string")
		}
		if hasOwn(expect, "plan") && !isJSONValueConformance(expect["plan"]) {
			*errors = append(*errors, label+": plan must be a JSON value")
		}
		if hasOwn(expect, "head") && !isPlainRecordAny(expect["head"]) {
			*errors = append(*errors, label+": head must be an object")
		}
		if hasOwn(expect, "status") {
			validateStatusCode(expect["status"], label, errors)
		}
		if hasOwn(expect, "location") {
			location, ok := expect["location"].(string)
			if !ok || len(location) == 0 {
				*errors = append(*errors, label+".location: must be a non-empty string")
			}
		}
		if hasOwn(expect, "snapshot") && !isJSONValueConformance(expect["snapshot"]) {
			*errors = append(*errors, label+": snapshot must be a JSON value")
		}
		if hasOwn(expect, "diagnostics") {
			validateCodeList(expect["diagnostics"], label+".diagnostics", errors)
		}
	case "actions":
		checkClosed(expect, []string{"kind", "events", "calls", "state", "diagnostics"}, label, errors)
		events, ok := expect["events"].([]any)
		if !ok || len(events) == 0 {
			*errors = append(*errors, label+": events must be a non-empty array")
		} else {
			for _, entry := range events {
				if !isPlainRecordAny(entry) {
					*errors = append(*errors, label+": events entries must be objects")
					break
				}
			}
		}
		if hasOwn(expect, "calls") {
			validateStringArrayField(expect, "calls", label, errors)
		}
		if hasOwn(expect, "state") && !isPlainRecordAny(expect["state"]) {
			*errors = append(*errors, label+": state must be an object")
		}
		if hasOwn(expect, "diagnostics") {
			validateCodeList(expect["diagnostics"], label+".diagnostics", errors)
		}
	case "route":
		checkClosed(expect, []string{
			"kind", "name", "path", "params", "query", "meta", "matched", "outlet",
			"head", "status", "redirect", "guards", "keepAlive", "transition",
		}, label, errors)
		if v, ok := expect["name"]; !ok || (v != nil && !isStringValue(v)) {
			*errors = append(*errors, label+".name: must be a string or null")
		}
		validateNonEmptyStringField(expect, "path", label, errors)
		if !isPlainRecordAny(expect["params"]) {
			*errors = append(*errors, label+".params: must be an object")
		}
		if !isPlainRecordAny(expect["query"]) {
			*errors = append(*errors, label+".query: must be an object")
		}
		validateStringArrayField(expect, "matched", label, errors)
		if hasOwn(expect, "meta") && !isPlainRecordAny(expect["meta"]) {
			*errors = append(*errors, label+".meta: must be an object")
		}
		if hasOwn(expect, "outlet") && expect["outlet"] != nil {
			if _, ok := expect["outlet"].(string); !ok && !isPlainRecordAny(expect["outlet"]) {
				*errors = append(*errors, label+".outlet: must be a string, object or null")
			}
		}
		if hasOwn(expect, "head") && !isPlainRecordAny(expect["head"]) {
			*errors = append(*errors, label+".head: must be an object")
		}
		if hasOwn(expect, "status") {
			validateStatusCode(expect["status"], label, errors)
		}
		if hasOwn(expect, "redirect") {
			redirect, ok := asRecord(expect["redirect"])
			if !ok {
				*errors = append(*errors, label+".redirect: must be an object")
			} else {
				checkClosed(redirect, []string{"name", "path", "replace"}, label+".redirect", errors)
				path, pathOk := redirect["path"].(string)
				if !pathOk || len(path) == 0 {
					*errors = append(*errors, label+".redirect.path: must be a non-empty string")
				}
				if hasOwn(redirect, "name") {
					if _, ok := redirect["name"].(string); !ok {
						*errors = append(*errors, label+".redirect.name: must be a string")
					}
				}
				if hasOwn(redirect, "replace") {
					if _, ok := redirect["replace"].(bool); !ok {
						*errors = append(*errors, label+".redirect.replace: must be a boolean")
					}
				}
			}
		}
		if hasOwn(expect, "guards") {
			guards, ok := expect["guards"].([]any)
			valid := ok
			if ok {
				for _, item := range guards {
					text, isText := item.(string)
					if !isText || (text != "allow" && text != "deny" && text != "error" && text != "timeout" && text != "cancel") {
						valid = false
						break
					}
				}
			}
			if !valid {
				*errors = append(*errors, label+".guards: entries must be allow, deny, error, timeout or cancel")
			}
		}
		if hasOwn(expect, "keepAlive") {
			validateStringArrayField(expect, "keepAlive", label, errors)
		}
		if hasOwn(expect, "transition") && expect["transition"] != nil {
			if _, ok := expect["transition"].(string); !ok && !isPlainRecordAny(expect["transition"]) {
				*errors = append(*errors, label+".transition: must be null, a string or an object")
			}
		}
	case "style":
		checkClosed(expect, []string{"kind", "style", "path"}, label, errors)
		if !isPlainRecordAny(expect["style"]) {
			*errors = append(*errors, label+": style must be an object")
		}
		if hasOwn(expect, "path") {
			path, ok := expect["path"].(string)
			if !ok || len(path) == 0 {
				*errors = append(*errors, label+".path: must be a non-empty string")
			}
		}
	case "trace":
		checkClosed(expect, []string{"kind", "trace", "diagnostics"}, label, errors)
		if hasOwn(expect, "diagnostics") {
			validateCodeList(expect["diagnostics"], label+".diagnostics", errors)
		}
		trace, ok := expect["trace"].([]any)
		if !ok || len(trace) == 0 {
			*errors = append(*errors, label+": trace must be a non-empty array")
			return
		}
		for index, entryValue := range trace {
			entryLabel := label + ".trace[" + strconv.Itoa(index) + "]"
			entry, ok := asRecord(entryValue)
			if !ok {
				*errors = append(*errors, entryLabel+": must be an object")
				continue
			}
			checkClosed(entry, []string{"key", "status", "requestId", "data", "stale", "events"}, entryLabel, errors)
			key, keyOk := entry["key"].(string)
			if !keyOk || len(key) == 0 {
				*errors = append(*errors, entryLabel+".key: must be a non-empty string")
			}
			status, _ := entry["status"].(string)
			if status != "idle" && status != "loading" && status != "success" && status != "error" {
				*errors = append(*errors, entryLabel+".status: must be idle, loading, success or error")
			}
			if hasOwn(entry, "requestId") {
				v := entry["requestId"]
				if v != nil {
					n, ok := v.(float64)
					if !ok || n != float64(int64(n)) {
						*errors = append(*errors, entryLabel+".requestId: must be an integer or null")
					}
				}
			}
			if hasOwn(entry, "data") && !isJSONValueConformance(entry["data"]) {
				*errors = append(*errors, entryLabel+".data: must be a JSON value")
			}
			if hasOwn(entry, "stale") {
				if _, ok := entry["stale"].(bool); !ok {
					*errors = append(*errors, entryLabel+".stale: must be a boolean")
				}
			}
			if hasOwn(entry, "events") {
				validateStringArrayField(entry, "events", entryLabel, errors)
			}
		}
	case "resolved":
		checkClosed(expect, []string{"kind", "resolved", "diagnostics"}, label, errors)
		resolved, ok := asRecord(expect["resolved"])
		if !ok {
			*errors = append(*errors, label+".resolved: must be an object")
		} else {
			checkClosed(resolved, []string{"type", "version"}, label+".resolved", errors)
			validateNonEmptyStringField(resolved, "type", label+".resolved", errors)
			validateNonEmptyStringField(resolved, "version", label+".resolved", errors)
		}
		if hasOwn(expect, "diagnostics") {
			validateCodeList(expect["diagnostics"], label+".diagnostics", errors)
		}
	case "decoded":
		checkClosed(expect, []string{"kind", "value"}, label, errors)
		if !hasOwn(expect, "value") {
			*errors = append(*errors, label+": missing value")
		} else if !isJSONValueConformance(expect["value"]) {
			*errors = append(*errors, label+": value must be a JSON value")
		}
	case "encoded":
		checkClosed(expect, []string{"kind", "text"}, label, errors)
		if _, ok := expect["text"].(string); !ok {
			*errors = append(*errors, label+": text must be a string")
		}
	}
}

func isStringValue(v any) bool {
	_, ok := v.(string)
	return ok
}
