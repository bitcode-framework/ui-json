// Package components implements the component manifest, registry, semver range
// resolution and raw-html sanitizer, mirroring src/components/*.
package components

import (
	"regexp"
	"strconv"
	"strings"
)

// SemverVersion mirrors SemverVersion in src/components/semver.ts.
type SemverVersion struct {
	Major int
	Minor int
	Patch int
	Raw   string
}

var (
	versionRe    = regexp.MustCompile(`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$`)
	partialRe    = regexp.MustCompile(`^(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?(?:\.(0|[1-9]\d*))?$`)
	comparatorRe = regexp.MustCompile(`^(>=|<=|>|<|=|\^|~)?([^\n\r\x{2028}\x{2029}]+)$`)
)

// ParseVersion mirrors parseVersion in src/components/semver.ts.
func ParseVersion(value any) *SemverVersion {
	text, ok := value.(string)
	if !ok {
		return nil
	}
	match := versionRe.FindStringSubmatch(text)
	if match == nil {
		return nil
	}
	major, _ := strconv.Atoi(match[1])
	minor, _ := strconv.Atoi(match[2])
	patch, _ := strconv.Atoi(match[3])
	return &SemverVersion{Major: major, Minor: minor, Patch: patch, Raw: text}
}

// FormatVersion mirrors formatVersion in src/components/semver.ts.
func FormatVersion(version SemverVersion) string {
	return strconv.Itoa(version.Major) + "." + strconv.Itoa(version.Minor) + "." + strconv.Itoa(version.Patch)
}

// CompareVersions mirrors compareVersions in src/components/semver.ts.
func CompareVersions(a, b SemverVersion) int {
	if a.Major != b.Major {
		return a.Major - b.Major
	}
	if a.Minor != b.Minor {
		return a.Minor - b.Minor
	}
	return a.Patch - b.Patch
}

// Comparator mirrors Comparator in src/components/semver.ts.
type Comparator struct {
	Op      string
	Version SemverVersion
}

// VersionRange mirrors VersionRange in src/components/semver.ts.
type VersionRange struct {
	Raw  string
	Sets [][]Comparator
}

type partialVersion struct {
	major int
	minor *int
	patch *int
	parts int
}

func parseIntPtr(value string) *int {
	n, _ := strconv.Atoi(value)
	return &n
}

func parsePartial(text string) *partialVersion {
	match := partialRe.FindStringSubmatch(text)
	if match == nil {
		return nil
	}
	out := &partialVersion{major: mustAtoi(match[1]), parts: len(strings.Split(text, "."))}
	if match[2] != "" {
		out.minor = parseIntPtr(match[2])
	}
	if match[3] != "" {
		out.patch = parseIntPtr(match[3])
	}
	return out
}

func mustAtoi(value string) int {
	n, _ := strconv.Atoi(value)
	return n
}

func versionOf(major, minor, patch int) SemverVersion {
	return SemverVersion{
		Major: major,
		Minor: minor,
		Patch: patch,
		Raw:   strconv.Itoa(major) + "." + strconv.Itoa(minor) + "." + strconv.Itoa(patch),
	}
}

func orZero(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}

func lowerBound(partial *partialVersion) SemverVersion {
	return versionOf(partial.major, orZero(partial.minor), orZero(partial.patch))
}

func expandComparator(operator string, partial *partialVersion) []Comparator {
	major := partial.major
	minor := orZero(partial.minor)
	patch := orZero(partial.patch)
	switch operator {
	case "", "=":
		if partial.parts == 3 {
			exact := versionOf(major, minor, patch)
			return []Comparator{{Op: ">=", Version: exact}, {Op: "<=", Version: exact}}
		}
		if partial.parts == 2 {
			return []Comparator{
				{Op: ">=", Version: versionOf(major, minor, 0)},
				{Op: "<", Version: versionOf(major, minor+1, 0)},
			}
		}
		return []Comparator{
			{Op: ">=", Version: versionOf(major, 0, 0)},
			{Op: "<", Version: versionOf(major+1, 0, 0)},
		}
	case "^":
		lower := lowerBound(partial)
		var upper SemverVersion
		if major > 0 {
			upper = versionOf(major+1, 0, 0)
		} else if partial.parts == 1 {
			upper = versionOf(1, 0, 0)
		} else if minor > 0 {
			upper = versionOf(0, minor+1, 0)
		} else if partial.parts == 2 {
			upper = versionOf(0, 1, 0)
		} else {
			upper = versionOf(0, 0, patch+1)
		}
		return []Comparator{{Op: ">=", Version: lower}, {Op: "<", Version: upper}}
	case "~":
		lower := lowerBound(partial)
		var upper SemverVersion
		if partial.parts == 1 {
			upper = versionOf(major+1, 0, 0)
		} else {
			upper = versionOf(major, minor+1, 0)
		}
		return []Comparator{{Op: ">=", Version: lower}, {Op: "<", Version: upper}}
	case ">=":
		return []Comparator{{Op: ">=", Version: lowerBound(partial)}}
	case ">":
		if partial.parts == 1 {
			return []Comparator{{Op: ">=", Version: versionOf(major+1, 0, 0)}}
		}
		if partial.parts == 2 {
			return []Comparator{{Op: ">=", Version: versionOf(major, minor+1, 0)}}
		}
		return []Comparator{{Op: ">", Version: lowerBound(partial)}}
	case "<=":
		if partial.parts == 1 {
			return []Comparator{{Op: "<", Version: versionOf(major+1, 0, 0)}}
		}
		if partial.parts == 2 {
			return []Comparator{{Op: "<", Version: versionOf(major, minor+1, 0)}}
		}
		return []Comparator{{Op: "<=", Version: lowerBound(partial)}}
	case "<":
		return []Comparator{{Op: "<", Version: lowerBound(partial)}}
	default:
		return nil
	}
}

// ParseRange mirrors parseRange in src/components/semver.ts.
func ParseRange(value any) *VersionRange {
	text, ok := value.(string)
	if !ok {
		return nil
	}
	raw := strings.TrimSpace(text)
	if len(raw) == 0 {
		return nil
	}
	setsText := strings.Split(raw, " || ")
	sets := [][]Comparator{}
	for _, setText := range setsText {
		tokens := splitSpaces(setText)
		for _, token := range tokens {
			if len(token) == 0 {
				return nil
			}
		}
		comparators := []Comparator{}
		anyComparator := false
		wildcardOnly := false
		for _, token := range tokens {
			if token == "*" {
				if len(tokens) > 1 {
					return nil
				}
				wildcardOnly = true
				anyComparator = true
				continue
			}
			if wildcardOnly {
				return nil
			}
			match := comparatorRe.FindStringSubmatch(token)
			if match == nil {
				return nil
			}
			partial := parsePartial(match[2])
			if partial == nil {
				return nil
			}
			expanded := expandComparator(match[1], partial)
			if expanded == nil {
				return nil
			}
			comparators = append(comparators, expanded...)
			anyComparator = true
		}
		if !anyComparator {
			return nil
		}
		sets = append(sets, comparators)
	}
	if len(sets) == 0 {
		return nil
	}
	return &VersionRange{Raw: raw, Sets: sets}
}

func splitSpaces(text string) []string {
	out := []string{}
	start := 0
	for i := 0; i <= len(text); i++ {
		if i == len(text) || text[i] == ' ' {
			out = append(out, text[start:i])
			start = i + 1
		}
	}
	return out
}

func satisfiesComparator(version SemverVersion, comparator Comparator) bool {
	cmp := CompareVersions(version, comparator.Version)
	switch comparator.Op {
	case ">=":
		return cmp >= 0
	case ">":
		return cmp > 0
	case "<=":
		return cmp <= 0
	case "<":
		return cmp < 0
	case "=":
		return cmp == 0
	default:
		return false
	}
}

// Satisfies mirrors satisfies in src/components/semver.ts.
func Satisfies(version SemverVersion, rng *VersionRange) bool {
	if rng == nil {
		return false
	}
	for _, set := range rng.Sets {
		all := true
		for _, comparator := range set {
			if !satisfiesComparator(version, comparator) {
				all = false
				break
			}
		}
		if all {
			return true
		}
	}
	return false
}

// SatisfiesRangeString mirrors satisfiesRangeString in src/components/semver.ts.
func SatisfiesRangeString(version SemverVersion, rng string) bool {
	parsed := ParseRange(rng)
	return parsed != nil && Satisfies(version, parsed)
}

// IsExactVersion mirrors isExactVersion in src/components/semver.ts.
func IsExactVersion(value any) bool {
	return ParseVersion(value) != nil
}

// SelectHighest mirrors selectHighest in src/components/semver.ts.
func SelectHighest(versions []SemverVersion, rng *VersionRange) *SemverVersion {
	var best *SemverVersion
	for i := range versions {
		version := versions[i]
		if !Satisfies(version, rng) {
			continue
		}
		if best == nil || CompareVersions(version, *best) > 0 {
			best = &versions[i]
		}
	}
	return best
}
