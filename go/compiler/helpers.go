package compiler

import (
	"reflect"
	"sort"
	"strconv"
	"strings"

	"github.com/bitcode-framework/ui-json/go/components"
	"github.com/bitcode-framework/ui-json/go/expressions"
)

func itoa(i int) string { return strconv.Itoa(i) }

func toFloat(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		return v, true
	case float32:
		return float64(v), true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	}
	return 0, false
}

func mapIdentity(m map[string]any) uintptr {
	if m == nil {
		return 0
	}
	return reflect.ValueOf(m).Pointer()
}

func isBuiltinEntry(entry *components.RegistryEntry) bool {
	if entry == nil {
		return false
	}
	builtin, ok := components.BuiltinManifests[entry.Type]
	if !ok {
		return false
	}
	entryMap, ok := entry.Raw.(map[string]any)
	if !ok {
		return false
	}
	builtinMap, ok := builtin.(map[string]any)
	if !ok {
		return false
	}
	return mapIdentity(entryMap) == mapIdentity(builtinMap)
}

func hasOwn[K comparable, V any](record map[K]V, key K) bool {
	if record == nil {
		return false
	}
	_, ok := record[key]
	return ok
}

func cloneDiagnostic(d expressions.Diagnostic) expressions.Diagnostic {
	out := d
	if d.Suggestions != nil {
		out.Suggestions = append([]string(nil), d.Suggestions...)
	}
	return out
}

func sortedKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool {
		return expressions.CompareUTF16(keys[i], keys[j]) < 0
	})
	return keys
}

func sortedStringSet(items map[string]bool) []string {
	out := make([]string, 0, len(items))
	for item := range items {
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool {
		return expressions.CompareUTF16(out[i], out[j]) < 0
	})
	return out
}

func containsString(items []string, target string) bool {
	for _, item := range items {
		if item == target {
			return true
		}
	}
	return false
}

func isPlainObject(value any) (map[string]any, bool) {
	record, ok := value.(map[string]any)
	if !ok || record == nil {
		return nil, false
	}
	return record, true
}

func asStringPtr(value any) *string {
	if text, ok := value.(string); ok {
		return &text
	}
	return nil
}

func stringPtr(text string) *string { return &text }

func isRawAst(value any) bool {
	record, ok := value.(map[string]any)
	if !ok {
		return false
	}
	kind, ok := record["kind"].(string)
	if !ok {
		return false
	}
	switch kind {
	case "literal", "path", "op", "call", "if":
		return true
	}
	return false
}

func hasForbiddenSegment(path string) bool {
	for _, segment := range strings.Split(path, ".") {
		switch segment {
		case "__proto__", "constructor", "prototype":
			return true
		}
	}
	return false
}
