package form

import (
	"regexp"
	"strings"
)

var (
	pathSegmentRE = regexp.MustCompile(`^([^\[\]]*)((?:\[[^\]]*\])*)$`)
	pathBracketRE = regexp.MustCompile(`\[[^\]]*\]`)
	digitsOnlyRE  = regexp.MustCompile(`^\d+$`)
)

// ParseFormPathSegments mirrors parseFormPathSegments in src/runtime/form.ts.
func ParseFormPathSegments(path string) []string {
	segments := []string{}
	for _, segment := range strings.Split(path, ".") {
		if segment == "" {
			continue
		}
		match := pathSegmentRE.FindStringSubmatch(segment)
		if match == nil {
			segments = append(segments, segment)
			continue
		}
		if match[1] != "" {
			segments = append(segments, match[1])
		}
		for _, bracket := range pathBracketRE.FindAllString(match[2], -1) {
			segments = append(segments, bracket[1:len(bracket)-1])
		}
	}
	return segments
}

// FormatFormPath mirrors formatFormPath in src/runtime/form.ts.
func FormatFormPath(segments []string) string {
	out := ""
	for _, segment := range segments {
		if digitsOnlyRE.MatchString(segment) {
			out += "[" + segment + "]"
		} else if out == "" {
			out = segment
		} else {
			out += "." + segment
		}
	}
	return out
}

// LoopFieldPathContext mirrors LoopFieldPathContext in src/runtime/form.ts.
type LoopFieldPathContext struct {
	ArraySegments []string
	ItemSegments  []string
	Index         int
}

// ResolveLoopFieldPath mirrors resolveLoopFieldPath in src/runtime/form.ts.
func ResolveLoopFieldPath(raw string, context *LoopFieldPathContext) string {
	if context == nil {
		return raw
	}
	rawSegments := ParseFormPathSegments(raw)
	if len(rawSegments) == 0 {
		return raw
	}
	arraySegments := context.ArraySegments
	itemSegments := context.ItemSegments
	index := context.Index
	prefixed := len(rawSegments) > len(arraySegments)
	if prefixed {
		for i := 0; i < len(arraySegments); i++ {
			if rawSegments[i] != arraySegments[i] {
				prefixed = false
				break
			}
		}
	}
	if prefixed {
		next := rawSegments[len(arraySegments)]
		if next == "*" || next == "$index" || digitsOnlyRE.MatchString(next) {
			segments := append([]string{}, arraySegments...)
			segments = append(segments, itoa(index))
			segments = append(segments, rawSegments[len(arraySegments)+1:]...)
			return FormatFormPath(segments)
		}
	}
	if !ConcreteFormPathRE.MatchString(raw) {
		return raw
	}
	segments := append([]string{}, itemSegments...)
	segments = append(segments, rawSegments...)
	return FormatFormPath(segments)
}

func itoa(i int) string {
	if i == 0 {
		return "0"
	}
	neg := i < 0
	if neg {
		i = -i
	}
	var buf [20]byte
	pos := len(buf)
	for i > 0 {
		pos--
		buf[pos] = byte('0' + i%10)
		i /= 10
	}
	if neg {
		pos--
		buf[pos] = '-'
	}
	return string(buf[pos:])
}
