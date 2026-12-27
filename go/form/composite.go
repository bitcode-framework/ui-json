package form

import (
	"fmt"
	"strings"
	"unicode/utf16"
)

const InstanceIDPattern = `^[A-Za-z_][A-Za-z0-9_-]*$`

var instanceIDRE = mustCompile(InstanceIDPattern)

var reservedSegments = map[string]bool{
	"__proto__":   true,
	"constructor": true,
	"prototype":   true,
}

func isPathPieceSafe(char rune) bool {
	return char == '_' || char == '-' || (char >= 'A' && char <= 'Z') || (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9')
}

func isItemKeySafe(char rune) bool {
	return char == '-' || (char >= 'A' && char <= 'Z') || (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9')
}

func encodePiece(raw string, requireIdentifierStart bool) string {
	var out strings.Builder
	for _, char := range raw {
		if isPathPieceSafe(char) {
			out.WriteRune(char)
		} else {
			out.WriteByte('-')
		}
	}
	value := out.String()
	if value == "" {
		return "_"
	}
	if requireIdentifierStart && !(value[0] >= 'A' && value[0] <= 'Z' || value[0] >= 'a' && value[0] <= 'z' || value[0] == '_') {
		value = "_" + value
	}
	if reservedSegments[value] {
		value = "_" + value
	}
	return value
}

// EncodeItemKey mirrors encodeItemKey in src/form/composite.ts.
func EncodeItemKey(raw string) string {
	if raw == "" {
		return "_"
	}
	var out strings.Builder
	units := utf16.Encode([]rune(raw))
	for _, unit := range units {
		char := rune(unit)
		if char != '_' && isItemKeySafe(char) {
			out.WriteRune(char)
		} else {
			out.WriteString(fmt.Sprintf("_%04x", unit))
		}
	}
	return out.String()
}

// CompositeInstanceSegment mirrors compositeInstanceSegment in src/form/composite.ts.
func CompositeInstanceSegment(segment map[string]any) string {
	return CompositeInstanceSegmentFields(segment["id"], segment["key"], segment["type"])
}

func CompositeInstanceSegmentFields(id any, key any, typ any) string {
	idString, ok := id.(string)
	if ok && idString != "" && !reservedSegments[idString] && instanceIDRE.MatchString(idString) {
		return idString
	}
	raw := ""
	if keyString, ok := key.(string); ok && keyString != "" {
		raw = keyString
	} else if typeString, ok := typ.(string); ok && typeString != "" {
		raw = typeString
	} else {
		raw = "composite"
	}
	return encodePiece(raw, true)
}

// CompositeInstancePath mirrors compositeInstancePath in src/form/composite.ts.
func CompositeInstancePath(node map[string]any, itemKeys []string) string {
	out := CompositeInstanceSegment(node)
	for _, itemKey := range itemKeys {
		out += "#" + EncodeItemKey(itemKey)
	}
	return out
}

// JoinValuesPath mirrors joinValuesPath in src/form/composite.ts.
func JoinValuesPath(prefix, field string) string {
	if prefix == "" {
		return field
	}
	if field == "" {
		return prefix
	}
	return prefix + "." + field
}

// StripValuesRoot mirrors stripValuesRoot in src/form/composite.ts.
func StripValuesRoot(path string) string {
	if strings.HasPrefix(path, "values.") {
		return path[len("values."):]
	}
	return path
}

// ReadValuesAtPath mirrors readValuesAtPath in src/form/composite.ts.
func ReadValuesAtPath(root any, path string) any {
	current := root
	for _, segment := range strings.Split(path, ".") {
		if segment == "" {
			continue
		}
		if reservedSegments[segment] {
			return nil
		}
		record, ok := current.(map[string]any)
		if !ok {
			return nil
		}
		value, exists := record[segment]
		if !exists {
			return nil
		}
		current = value
	}
	return current
}
