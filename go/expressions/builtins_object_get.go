package expressions

import (
	"regexp"
	"strconv"
	"strings"
)

var objPropRe = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$-]*$`)
var objDigitsRe = regexp.MustCompile(`^[0-9]+$`)
var objFirstCharRe = regexp.MustCompile(`^[A-Za-z_$]`)

type objectPathSegment struct {
	kind  string // "property" | "index"
	name  string
	index int
}

func objPathError(message string) error {
	return ExprError("EXPR_OBJECT_PATH_INVALID", "object.get: "+message, nil)
}

func checkObjectProperty(name string) error {
	if !objPropRe.MatchString(name) {
		return objPathError("invalid property segment '" + name + "'")
	}
	return checkObjectForbiddenKey(name)
}

func checkObjectForbiddenKey(name string) error {
	if ForbiddenSegments[name] {
		return objPathError("forbidden property segment '" + name + "'")
	}
	return nil
}

func parseQuotedKey(raw string, start int) (string, int, error) {
	quote := raw[start]
	if quote != '"' && quote != '\'' {
		return "", 0, objPathError("expected quoted key")
	}
	i := start + 1
	var key strings.Builder
	for i < len(raw) {
		ch := raw[i]
		if ch == quote {
			return key.String(), i + 1, nil
		}
		if ch == '\\' {
			if i+1 >= len(raw) {
				return "", 0, objPathError("unterminated quoted key")
			}
			next := raw[i+1]
			if next == quote || next == '\\' || next == '/' {
				key.WriteByte(next)
				i += 2
				continue
			}
			return "", 0, objPathError("unsupported escape '\\" + string(next) + "' in quoted key")
		}
		key.WriteByte(ch)
		i++
	}
	return "", 0, objPathError("unterminated quoted key")
}

// ParseObjectPath mirrors parseObjectPath in src/expressions/builtins/object-get.ts.
func ParseObjectPath(raw string) ([]objectPathSegment, error) {
	if len(raw) == 0 {
		return nil, objPathError("path must not be empty")
	}
	segments := []objectPathSegment{}
	i := 0
	if raw[0] == '$' {
		i = 1
	} else if raw[0] != '[' {
		if !objFirstCharRe.MatchString(raw[0:1]) {
			return nil, objPathError("path must start with an optional $, a property name or a bracket segment")
		}
		start := i
		for i < len(raw) && raw[i] != '.' && raw[i] != '[' {
			i++
		}
		name := raw[start:i]
		if err := checkObjectProperty(name); err != nil {
			return nil, err
		}
		segments = append(segments, objectPathSegment{kind: "property", name: name})
	}
	for i < len(raw) {
		ch := raw[i]
		if ch == '.' {
			i++
			if i >= len(raw) || raw[i] == '.' {
				return nil, objPathError("empty or recursive descent segment")
			}
			start := i
			for i < len(raw) && raw[i] != '.' && raw[i] != '[' {
				i++
			}
			name := raw[start:i]
			if len(name) == 0 {
				return nil, objPathError("empty property segment")
			}
			if err := checkObjectProperty(name); err != nil {
				return nil, err
			}
			segments = append(segments, objectPathSegment{kind: "property", name: name})
			continue
		}
		if ch == '[' {
			i++
			if i >= len(raw) {
				return nil, objPathError("unterminated bracket")
			}
			if raw[i] == '"' || raw[i] == '\'' {
				key, end, err := parseQuotedKey(raw, i)
				if err != nil {
					return nil, err
				}
				i = end
				if i >= len(raw) || raw[i] != ']' {
					return nil, objPathError("expected ] after quoted key")
				}
				i++
				if err := checkObjectForbiddenKey(key); err != nil {
					return nil, err
				}
				segments = append(segments, objectPathSegment{kind: "property", name: key})
				continue
			}
			start := i
			for i < len(raw) && raw[i] != ']' {
				i++
			}
			if i >= len(raw) {
				return nil, objPathError("unterminated bracket")
			}
			inner := raw[start:i]
			if !objDigitsRe.MatchString(inner) {
				return nil, objPathError("invalid bracket segment '[" + inner + "]'")
			}
			index, err := strconv.ParseFloat(inner, 64)
			if err != nil || index > maxSafeInteger {
				return nil, objPathError("index '" + inner + "' exceeds the safe integer range")
			}
			i++
			segments = append(segments, objectPathSegment{kind: "index", index: int(index)})
			continue
		}
		return nil, objPathError("unexpected character '" + string(ch) + "'")
	}
	return segments, nil
}

func isObjectValue(value any) bool {
	_, ok := value.(map[string]any)
	return ok
}

// RunObjectGet mirrors runObjectGet in src/expressions/builtins/object-get.ts.
func RunObjectGet(args []any) (any, error) {
	if len(args) < 2 || len(args) > 3 {
		return nil, ExprError("EXPR_CALL_ARG_TYPE", "object.get: expected 2..3 argument(s), got "+strconv.Itoa(len(args))+".", nil)
	}
	path, ok := args[1].(string)
	if !ok {
		return nil, ExprError("EXPR_CALL_ARG_TYPE", "object.get: path must be a string.", nil)
	}
	segments, err := ParseObjectPath(path)
	if err != nil {
		return nil, err
	}
	var fallback any = nil
	if len(args) == 3 {
		fallback = args[2]
	}
	if len(segments) == 0 {
		root := args[0]
		if isObjectValue(root) {
			return root, nil
		}
		if _, ok := root.([]any); ok {
			return root, nil
		}
		return fallback, nil
	}
	current := args[0]
	for _, segment := range segments {
		if segment.kind == "property" {
			record, ok := current.(map[string]any)
			if !ok {
				return fallback, nil
			}
			value, has := record[segment.name]
			if !has {
				return fallback, nil
			}
			current = value
			continue
		}
		arr, ok := current.([]any)
		if !ok || segment.index >= len(arr) {
			return fallback, nil
		}
		current = arr[segment.index]
	}
	return current, nil
}
