package expressions

import (
	"regexp"
	"sort"
	"strings"
)

// SafeFnNameRe mirrors SAFE_FN_NAME_RE.
var SafeFnNameRe = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)*$`)

// ForbiddenFunctionNames mirrors FORBIDDEN_FUNCTION_NAMES.
var ForbiddenFunctionNames = map[string]bool{
	"eval": true, "Function": true, "setTimeout": true, "setInterval": true,
	"setImmediate": true, "require": true, "process": true, "globalThis": true,
	"window": true, "document": true, "fetch": true, "constructor": true,
	"__proto__": true, "prototype": true, "reflect": true,
}

// IsForbiddenFunctionName mirrors isForbiddenFunctionName.
func IsForbiddenFunctionName(name string) bool {
	if ForbiddenFunctionNames[name] {
		return true
	}
	head := name
	if dot := strings.IndexByte(name, '.'); dot != -1 {
		head = name[:dot]
	}
	return ForbiddenFunctionNames[head]
}

// Levenshtein mirrors levenshtein over UTF-16 code units.
func Levenshtein(a, b string) int {
	ua := UTF16Units(a)
	ub := UTF16Units(b)
	rows := len(ua)
	cols := len(ub)
	if rows == 0 {
		return cols
	}
	if cols == 0 {
		return rows
	}
	previous := make([]int, cols+1)
	for j := 0; j <= cols; j++ {
		previous[j] = j
	}
	for i := 1; i <= rows; i++ {
		current := make([]int, cols+1)
		current[0] = i
		for j := 1; j <= cols; j++ {
			cost := 1
			if ua[i-1] == ub[j-1] {
				cost = 0
			}
			left := current[j-1] + 1
			up := previous[j] + 1
			diagonal := previous[j-1] + cost
			m := left
			if up < m {
				m = up
			}
			if diagonal < m {
				m = diagonal
			}
			current[j] = m
		}
		previous = current
	}
	return previous[cols]
}

// SuggestFunctionNames mirrors suggestFunctionNames.
func SuggestFunctionNames(name string, candidates []string) []string {
	threshold := len(UTF16Units(name)) / 3
	if threshold < 2 {
		threshold = 2
	}
	type scoredEntry struct {
		name     string
		distance int
	}
	var scored []scoredEntry
	seen := map[string]bool{}
	for _, candidate := range candidates {
		if candidate == name || seen[candidate] {
			continue
		}
		seen[candidate] = true
		distance := Levenshtein(name, candidate)
		if distance <= threshold {
			scored = append(scored, scoredEntry{name: candidate, distance: distance})
		}
	}
	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].distance != scored[j].distance {
			return scored[i].distance < scored[j].distance
		}
		return CompareUTF16(scored[i].name, scored[j].name) < 0
	})
	if len(scored) > 3 {
		scored = scored[:3]
	}
	out := make([]string, len(scored))
	for i, e := range scored {
		out[i] = e.name
	}
	return out
}
