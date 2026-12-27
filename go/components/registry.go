package components

import (
	"sort"
	"strconv"
	"strings"

	"github.com/bitcode-framework/ui-json/go/expressions"
)

// RegistryEntry mirrors RegistryEntry in src/components/registry.ts.
type RegistryEntry struct {
	Type     string
	Version  string
	Manifest *NormalizedManifest
	Raw      any
}

// Registry mirrors Registry.
type Registry struct {
	Entries     []*RegistryEntry
	ByType      map[string][]*RegistryEntry
	Diagnostics []expressions.Diagnostic
}

// VersionConstraint mirrors VersionConstraint.
type VersionConstraint struct {
	Kind  string // "exact" | "range"
	Value string
	Path  *string
}

// VersionResolution mirrors VersionResolution.
type VersionResolution struct {
	Type        string
	Version     *string
	Manifest    *NormalizedManifest
	Entry       *RegistryEntry
	Diagnostics []expressions.Diagnostic
}

// ManifestCollectionItem mirrors ManifestCollectionItem.
type ManifestCollectionItem struct {
	Manifest any
	Path     string
}

func diagnostic(code, message string, path *string) expressions.Diagnostic {
	d := expressions.Diagnostic{
		Code:     code,
		Message:  message,
		Severity: expressions.DiagnosticSeverity(code),
		Source:   expressions.DiagnosticSource(code),
	}
	if path != nil {
		d.Path = *path
	}
	return d
}

func looksLikeManifest(value any) bool {
	record, ok := value.(map[string]any)
	if !ok {
		return false
	}
	_, typeOk := record["type"].(string)
	_, versionOk := record["version"].(string)
	tier, _ := record["tier"].(string)
	return typeOk && versionOk && (tier == "composite" || tier == "native")
}

// NormalizeManifestCollection mirrors normalizeManifestCollection.
func NormalizeManifestCollection(input any) []ManifestCollectionItem {
	items := []ManifestCollectionItem{}
	if array, ok := input.([]any); ok {
		for index, manifest := range array {
			items = append(items, ManifestCollectionItem{Manifest: manifest, Path: "manifests[" + strconv.Itoa(index) + "]"})
		}
		return items
	}
	record, ok := input.(map[string]any)
	if !ok {
		return items
	}
	keys := sortedKeys(record)
	nested := len(keys) > 0
	for _, key := range keys {
		value, ok := record[key].(map[string]any)
		if !ok || len(value) == 0 {
			nested = false
			break
		}
		for _, child := range value {
			if !looksLikeManifest(child) {
				nested = false
				break
			}
		}
		if !nested {
			break
		}
	}
	if nested {
		for _, typ := range keys {
			versions, ok := record[typ].(map[string]any)
			if !ok {
				continue
			}
			for _, version := range sortedKeys(versions) {
				items = append(items, ManifestCollectionItem{Manifest: versions[version], Path: typ + "@" + version})
			}
		}
		return items
	}
	for _, typ := range keys {
		items = append(items, ManifestCollectionItem{Manifest: record[typ], Path: typ})
	}
	return items
}

// BuildRegistryOptions mirrors BuildRegistryOptions.
type BuildRegistryOptions struct {
	Documents                map[string]any
	Manifests                map[string]any
	AllowReservedUiNamespace bool
}

// BuildRegistry mirrors buildRegistry.
func BuildRegistry(input any, options *BuildRegistryOptions) *Registry {
	diagnostics := []expressions.Diagnostic{}
	items := NormalizeManifestCollection(input)
	entries := []*RegistryEntry{}
	byType := map[string][]*RegistryEntry{}
	seen := map[string]bool{}
	namespaceOwners := map[string]string{}
	var allowReserved bool
	var documents map[string]any
	var manifests map[string]any
	if options != nil {
		allowReserved = options.AllowReservedUiNamespace
		documents = options.Documents
		manifests = options.Manifests
	}

	for _, item := range items {
		manifestDiagnostics := ValidateManifest(item.Manifest, nil)
		if len(manifestDiagnostics) > 0 {
			for _, itemDiagnostic := range manifestDiagnostics {
				prefixed := *(&itemDiagnostic)
				if itemDiagnostic.Path == "" {
					prefixed.Path = item.Path
				} else {
					prefixed.Path = item.Path + "." + itemDiagnostic.Path
				}
				diagnostics = append(diagnostics, prefixed)
			}
			continue
		}
		manifest := NormalizeManifest(item.Manifest)
		if strings.HasPrefix(manifest.Type, "ui/") {
			if _, isBuiltin := BuiltinManifests[manifest.Type]; !isBuiltin && !allowReserved {
				p := item.Path
				diagnostics = append(diagnostics, diagnostic("UI_NAMESPACE_RESERVED", "Namespace 'ui' is reserved ("+manifest.Type+").", &p))
			}
		}
		key := manifest.Type + "@" + manifest.Version
		if seen[key] {
			p := item.Path
			diagnostics = append(diagnostics, diagnostic("UI_TYPE_DUPLICATE", "Duplicate manifest for "+manifest.Type+" version "+manifest.Version+".", &p))
			continue
		}
		seen[key] = true
		if manifest.I18n != nil && manifest.I18n.Namespace != nil {
			ns := *manifest.I18n.Namespace
			owner, hasOwner := namespaceOwners[ns]
			if hasOwner && owner != manifest.Type {
				p := item.Path + ".i18n.namespace"
				diagnostics = append(diagnostics, diagnostic("UI_MANIFEST_INVALID", "i18n namespace '"+ns+"' is already owned by "+owner+".", &p))
			} else {
				namespaceOwners[ns] = manifest.Type
			}
		}
		if manifest.Tier == "composite" && documents != nil {
			if document, ok := documents[manifest.Type]; ok {
				contract := CheckCompositeContract(manifest, document, &CompositeContractOptions{Manifests: manifests})
				for _, itemDiagnostic := range contract {
					prefixed := itemDiagnostic
					if itemDiagnostic.Path == "" {
						prefixed.Path = item.Path
					} else {
						prefixed.Path = item.Path + "." + itemDiagnostic.Path
					}
					diagnostics = append(diagnostics, prefixed)
				}
			}
		}
		entry := &RegistryEntry{
			Type:     manifest.Type,
			Version:  manifest.Version,
			Manifest: manifest,
			Raw:      item.Manifest,
		}
		entries = append(entries, entry)
		byType[entry.Type] = append(byType[entry.Type], entry)
	}

	for _, list := range byType {
		sort.SliceStable(list, func(i, j int) bool {
			va := ParseVersion(list[i].Version)
			vb := ParseVersion(list[j].Version)
			if va == nil || vb == nil {
				return jsLocaleCompare(list[i].Version, list[j].Version) < 0
			}
			return CompareVersions(*va, *vb) < 0
		})
	}

	diagnostics = append(diagnostics, detectCycles(byType)...)

	return &Registry{Entries: entries, ByType: byType, Diagnostics: diagnostics}
}

func jsLocaleCompare(a, b string) int {
	if a < b {
		return -1
	}
	if a > b {
		return 1
	}
	return 0
}

func detectCycles(byType map[string][]*RegistryEntry) []expressions.Diagnostic {
	diagnostics := []expressions.Diagnostic{}
	highest := map[string]*NormalizedManifest{}
	types := []string{}
	for typ, list := range byType {
		types = append(types, typ)
		if len(list) > 0 {
			highest[typ] = list[len(list)-1].Manifest
		}
	}
	sort.Strings(types)
	state := map[string]string{}
	stack := []string{}
	var visit func(typ string)
	visit = func(typ string) {
		current := state[typ]
		if current == "done" {
			return
		}
		if current == "visiting" {
			index := -1
			for i, item := range stack {
				if item == typ {
					index = i
					break
				}
			}
			cycleParts := append([]string{}, stack[index:]...)
			cycleParts = append(cycleParts, typ)
			p := "dependencies." + typ
			diagnostics = append(diagnostics, diagnostic("UI_COMPONENT_CYCLE", "Component dependency cycle: "+strings.Join(cycleParts, " -> ")+".", &p))
			return
		}
		state[typ] = "visiting"
		stack = append(stack, typ)
		if manifest, ok := highest[typ]; ok {
			for _, dependency := range sortedStringKeys(manifest.Dependencies) {
				if _, has := highest[dependency]; has {
					visit(dependency)
				}
			}
		}
		stack = stack[:len(stack)-1]
		state[typ] = "done"
	}
	for _, typ := range types {
		visit(typ)
	}
	return diagnostics
}

func sortedStringKeys(m map[string]string) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func comparatorForConstraint(constraint VersionConstraint) *VersionRange {
	if constraint.Kind == "exact" {
		if ParseVersion(constraint.Value) == nil {
			return nil
		}
		return ParseRange(constraint.Value)
	}
	return ParseRange(constraint.Value)
}

// ResolveComponentVersion mirrors resolveComponentVersion.
func ResolveComponentVersion(registry *Registry, typ string, constraints []VersionConstraint) VersionResolution {
	diagnostics := []expressions.Diagnostic{}
	pins := []VersionConstraint{}
	for _, c := range constraints {
		if c.Kind == "exact" {
			pins = append(pins, c)
		}
	}
	var pinPath *string
	if len(pins) > 0 {
		pinPath = pins[0].Path
	}
	list := registry.ByType[typ]
	if len(list) == 0 {
		diagnostics = append(diagnostics, diagnostic("UI_VERSION_UNRESOLVED", "No manifest is registered for component type "+typ+".", pinPath))
		return VersionResolution{Type: typ, Diagnostics: diagnostics}
	}
	type parsedEntry struct {
		entry   *RegistryEntry
		version SemverVersion
	}
	parsed := []parsedEntry{}
	for _, entry := range list {
		if version := ParseVersion(entry.Version); version != nil {
			parsed = append(parsed, parsedEntry{entry: entry, version: *version})
		}
	}
	ranges := []*VersionRange{}
	for _, constraint := range constraints {
		rng := comparatorForConstraint(constraint)
		if rng == nil {
			diagnostics = append(diagnostics, diagnostic("UI_VERSION_INCOMPATIBLE", "Constraint '"+constraint.Value+"' for "+typ+" is not a valid version or range.", constraint.Path))
			return VersionResolution{Type: typ, Diagnostics: diagnostics}
		}
		ranges = append(ranges, rng)
	}
	matching := []parsedEntry{}
	for _, item := range parsed {
		all := true
		for _, rng := range ranges {
			if !Satisfies(item.version, rng) {
				all = false
				break
			}
		}
		if all {
			matching = append(matching, item)
		}
	}
	if len(matching) == 0 {
		var path *string
		if pinPath != nil {
			path = pinPath
		} else if len(constraints) > 0 {
			path = constraints[0].Path
		}
		diagnostics = append(diagnostics, diagnostic("UI_VERSION_INCOMPATIBLE", "No registered version of "+typ+" satisfies all constraints.", path))
		return VersionResolution{Type: typ, Diagnostics: diagnostics}
	}
	sort.SliceStable(matching, func(i, j int) bool {
		return CompareVersions(matching[j].version, matching[i].version) < 0
	})
	selected := matching[0]
	if IsManifestDeprecated(selected.entry.Manifest) {
		diagnostics = append(diagnostics, diagnostic("UI_VERSION_DEPRECATED", "Component "+typ+"@"+selected.entry.Version+" is deprecated.", pinPath))
	}
	version := selected.entry.Version
	return VersionResolution{
		Type:        typ,
		Version:     &version,
		Manifest:    selected.entry.Manifest,
		Entry:       selected.entry,
		Diagnostics: diagnostics,
	}
}

// ResolveConstraintsResult mirrors ResolveConstraintsResult.
type ResolveConstraintsResult struct {
	Resolved    map[string]*RegistryEntry
	Diagnostics []expressions.Diagnostic
}

// ResolveConstraints mirrors resolveConstraints.
func ResolveConstraints(registry *Registry, initial map[string][]VersionConstraint) ResolveConstraintsResult {
	resolved := map[string]*RegistryEntry{}
	diagnostics := []expressions.Diagnostic{}
	for iteration := 0; iteration < 64; iteration++ {
		constraintsByType := map[string][]VersionConstraint{}
		for typ, list := range initial {
			constraintsByType[typ] = append([]VersionConstraint{}, list...)
		}
		for _, entryType := range sortedEntryTypes(resolved) {
			entry := resolved[entryType]
			for _, dependency := range sortedStringKeys(entry.Manifest.Dependencies) {
				rng := entry.Manifest.Dependencies[dependency]
				list := constraintsByType[dependency]
				exists := false
				for _, item := range list {
					if item.Kind == "range" && item.Value == rng && item.Path != nil && *item.Path == entry.Type {
						exists = true
						break
					}
				}
				if !exists {
					owner := entry.Type
					list = append(list, VersionConstraint{Kind: "range", Value: rng, Path: &owner})
					constraintsByType[dependency] = list
				}
			}
		}
		nextResolved := map[string]*RegistryEntry{}
		nextDiagnostics := []expressions.Diagnostic{}
		types := make([]string, 0, len(constraintsByType))
		for typ := range constraintsByType {
			types = append(types, typ)
		}
		sort.Strings(types)
		for _, typ := range types {
			result := ResolveComponentVersion(registry, typ, constraintsByType[typ])
			nextDiagnostics = append(nextDiagnostics, result.Diagnostics...)
			if result.Entry != nil {
				nextResolved[typ] = result.Entry
			}
		}
		stable := len(nextResolved) == len(resolved)
		if stable {
			for typ, entry := range nextResolved {
				other, ok := resolved[typ]
				if !ok || other.Version != entry.Version {
					stable = false
					break
				}
			}
		}
		resolved = nextResolved
		diagnostics = nextDiagnostics
		if stable {
			break
		}
	}
	return ResolveConstraintsResult{Resolved: resolved, Diagnostics: diagnostics}
}

func sortedEntryTypes(m map[string]*RegistryEntry) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// DependencyResolution mirrors DependencyResolution.
type DependencyResolution struct {
	Resolved    []ResolvedEntry
	Diagnostics []expressions.Diagnostic
}

// ResolvedEntry is one resolved component type/version pair.
type ResolvedEntry struct {
	Type    string `json:"type"`
	Version string `json:"version"`
}

// ResolveManifestDependencies mirrors resolveManifestDependencies.
func ResolveManifestDependencies(manifest any, registry *Registry) DependencyResolution {
	normalized := NormalizeManifest(manifest)
	initial := map[string][]VersionConstraint{}
	for _, typ := range sortedStringKeys(normalized.Dependencies) {
		rng := normalized.Dependencies[typ]
		initial[typ] = append(initial[typ], VersionConstraint{Kind: "range", Value: rng})
	}
	result := ResolveConstraints(registry, initial)
	entries := []ResolvedEntry{}
	for typ, entry := range result.Resolved {
		entries = append(entries, ResolvedEntry{Type: typ, Version: entry.Version})
	}
	sort.SliceStable(entries, func(i, j int) bool {
		return jsLocaleCompare(entries[i].Type, entries[j].Type) < 0
	})
	return DependencyResolution{Resolved: entries, Diagnostics: result.Diagnostics}
}

// RegisterBuiltins mirrors registerBuiltins.
func RegisterBuiltins(registry *Registry) {
	for _, typ := range BuiltinUITypes {
		if _, exists := registry.ByType[typ]; exists {
			continue
		}
		manifest := NormalizeManifest(BuiltinManifests[typ])
		entry := &RegistryEntry{
			Type:     manifest.Type,
			Version:  manifest.Version,
			Manifest: manifest,
			Raw:      BuiltinManifests[typ],
		}
		registry.Entries = append(registry.Entries, entry)
		registry.ByType[typ] = []*RegistryEntry{entry}
	}
}

// IsValidRegistryType mirrors isValidRegistryType.
func IsValidRegistryType(typ any) bool {
	return IsValidComponentType(typ)
}
