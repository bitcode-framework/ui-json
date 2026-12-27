package style

// ProfileStyleDeclaration mirrors ProfileStyleDeclaration in src/style/capabilities.ts.
type ProfileStyleDeclaration struct {
	Reactive         *bool
	States           []string
	HasStates        bool
	Breakpoints      []string
	HasBreakpoints   bool
	ContainerQueries *bool
	Transitions      *bool
	Animations       *bool
	PrintBreaks      *bool
}

// StyleGate mirrors StyleGate in src/style/capabilities.ts.
type StyleGate struct {
	Profile          *string
	ManifestProvided bool
	Declared         *ProfileStyleDeclaration
}

type matrixRow struct {
	states           bool
	breakpoints      bool
	containerQueries bool
	transitions      bool
	animations       bool
	reactive         bool
	printBreaks      bool
}

var styleMatrix = map[string]matrixRow{
	"web": {
		states: true, breakpoints: true, containerQueries: true,
		transitions: true, animations: true, reactive: true, printBreaks: true,
	},
	"web-ssr": {
		states: true, breakpoints: true, containerQueries: true,
		transitions: true, animations: true, reactive: true, printBreaks: true,
	},
	"flutter": {
		states: true, breakpoints: true, containerQueries: false,
		transitions: true, animations: true, reactive: true, printBreaks: false,
	},
	"react-native": {
		states: true, breakpoints: true, containerQueries: false,
		transitions: true, animations: true, reactive: true, printBreaks: false,
	},
	"email": {
		states: false, breakpoints: false, containerQueries: false,
		transitions: false, animations: false, reactive: false, printBreaks: false,
	},
	"print": {
		states: false, breakpoints: false, containerQueries: false,
		transitions: false, animations: false, reactive: false, printBreaks: true,
	},
}

func asRecord(value any) (map[string]any, bool) {
	record, ok := value.(map[string]any)
	return record, ok
}

func boolPtr(v bool) *bool { return &v }

func stringList(value any) ([]string, bool) {
	items, ok := value.([]any)
	if !ok {
		return nil, false
	}
	out := []string{}
	for _, item := range items {
		if text, ok := item.(string); ok {
			out = append(out, text)
		}
	}
	return out, true
}

// ParseStyleDeclaration mirrors parseStyleDeclaration in src/style/capabilities.ts.
func ParseStyleDeclaration(styles any) *ProfileStyleDeclaration {
	record, ok := asRecord(styles)
	if !ok {
		return nil
	}
	declaration := &ProfileStyleDeclaration{}
	if value, ok := record["reactive"].(bool); ok {
		declaration.Reactive = boolPtr(value)
	}
	if states, ok := stringList(record["states"]); ok {
		declaration.States = states
		declaration.HasStates = true
	}
	if breakpoints, ok := stringList(record["breakpoints"]); ok {
		declaration.Breakpoints = breakpoints
		declaration.HasBreakpoints = true
	}
	if value, ok := record["containerQueries"].(bool); ok {
		declaration.ContainerQueries = boolPtr(value)
	}
	if value, ok := record["transitions"].(bool); ok {
		declaration.Transitions = boolPtr(value)
	}
	if value, ok := record["animations"].(bool); ok {
		declaration.Animations = boolPtr(value)
	}
	if value, ok := record["printBreaks"].(bool); ok {
		declaration.PrintBreaks = boolPtr(value)
	}
	return declaration
}

// StyleGateFromManifest mirrors styleGateFromManifest in src/style/capabilities.ts.
func StyleGateFromManifest(manifest any) StyleGate {
	record, ok := asRecord(manifest)
	if !ok {
		return StyleGate{}
	}
	var profile *string
	if text, ok := record["profile"].(string); ok {
		profile = &text
	}
	capabilities, ok := asRecord(record["capabilities"])
	if !ok {
		return StyleGate{Profile: profile}
	}
	return StyleGate{
		Profile:          profile,
		ManifestProvided: true,
		Declared:         ParseStyleDeclaration(capabilities["styles"]),
	}
}

// GateFor mirrors styleGate in src/style/capabilities.ts.
func GateFor(profile *string, manifest any) StyleGate {
	if manifest != nil {
		return StyleGateFromManifest(manifest)
	}
	return StyleGate{Profile: profile}
}

func matrixFor(profile *string) (matrixRow, bool) {
	if profile == nil {
		return matrixRow{}, false
	}
	row, ok := styleMatrix[*profile]
	return row, ok
}

// ProfileSupportsFeature mirrors profileSupportsFeature in src/style/capabilities.ts.
func ProfileSupportsFeature(profile *string, feature string) bool {
	row, ok := matrixFor(profile)
	if !ok {
		return true
	}
	switch feature {
	case "states":
		return row.states
	case "breakpoints":
		return row.breakpoints
	case "containerQueries":
		return row.containerQueries
	case "transitions":
		return row.transitions
	case "animations":
		return row.animations
	case "reactive":
		return row.reactive
	case "printBreaks":
		return row.printBreaks
	}
	return false
}

// FeatureSupported mirrors featureSupported in src/style/capabilities.ts.
func FeatureSupported(gate StyleGate, feature string, name string) bool {
	if feature == "containerQueries" &&
		(gate.Profile == nil || (*gate.Profile != "email" && *gate.Profile != "print")) &&
		gate.ManifestProvided &&
		gate.Declared != nil &&
		gate.Declared.ContainerQueries != nil &&
		*gate.Declared.ContainerQueries {
		return true
	}
	if !ProfileSupportsFeature(gate.Profile, feature) {
		return false
	}
	if feature == "reactive" {
		if gate.ManifestProvided && gate.Declared != nil && gate.Declared.Reactive != nil && !*gate.Declared.Reactive {
			return false
		}
		return true
	}
	if !gate.ManifestProvided {
		return true
	}
	declared := gate.Declared
	if declared == nil {
		return false
	}
	switch feature {
	case "states":
		return declared.HasStates && name != "" && containsString(declared.States, name)
	case "breakpoints":
		return declared.HasBreakpoints && name != "" && containsString(declared.Breakpoints, name)
	case "containerQueries":
		return declared.ContainerQueries != nil && *declared.ContainerQueries
	case "transitions":
		return declared.Transitions != nil && *declared.Transitions
	case "animations":
		return declared.Animations != nil && *declared.Animations
	}
	return false
}

func containsString(items []string, target string) bool {
	for _, item := range items {
		if item == target {
			return true
		}
	}
	return false
}

// StatesSupported mirrors statesSupported in src/style/capabilities.ts.
func StatesSupported(gate StyleGate) bool {
	if !ProfileSupportsFeature(gate.Profile, "states") {
		return false
	}
	if !gate.ManifestProvided {
		return true
	}
	return gate.Declared != nil && gate.Declared.HasStates
}

// BreakpointsSupported mirrors breakpointsSupported in src/style/capabilities.ts.
func BreakpointsSupported(gate StyleGate) bool {
	if !ProfileSupportsFeature(gate.Profile, "breakpoints") {
		return false
	}
	if !gate.ManifestProvided {
		return true
	}
	return gate.Declared != nil && gate.Declared.HasBreakpoints
}

// BreakPropertiesSupported mirrors breakPropertiesSupported in src/style/capabilities.ts.
func BreakPropertiesSupported(gate StyleGate) bool {
	row, ok := matrixFor(gate.Profile)
	if ok {
		if !row.printBreaks {
			return false
		}
		if gate.Profile != nil && *gate.Profile == "print" {
			if gate.ManifestProvided && gate.Declared != nil && gate.Declared.PrintBreaks != nil && !*gate.Declared.PrintBreaks {
				return false
			}
		}
		return true
	}
	if !gate.ManifestProvided {
		return true
	}
	return gate.Declared != nil && gate.Declared.PrintBreaks != nil && *gate.Declared.PrintBreaks
}

// FlexLayoutSupported mirrors flexLayoutSupported in src/style/capabilities.ts.
func FlexLayoutSupported(profile *string, prop string) bool {
	if profile == nil || *profile != "email" {
		return true
	}
	return prop == "display"
}

// VisibilitySupported mirrors visibilitySupported in src/style/capabilities.ts.
func VisibilitySupported(profile *string) bool {
	return profile == nil || (*profile != "react-native" && *profile != "email")
}

// OverflowSupported mirrors overflowSupported in src/style/capabilities.ts.
func OverflowSupported(profile *string) bool {
	return profile == nil || *profile != "email"
}

// ReactiveSupported mirrors reactiveSupported in src/style/capabilities.ts.
func ReactiveSupported(gate StyleGate) bool {
	if gate.Profile != nil {
		if row, ok := matrixFor(gate.Profile); ok && !row.reactive {
			return false
		}
	}
	if gate.ManifestProvided && gate.Declared != nil && gate.Declared.Reactive != nil && !*gate.Declared.Reactive {
		return false
	}
	return true
}
