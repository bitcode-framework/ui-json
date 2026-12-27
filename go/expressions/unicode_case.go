package expressions

import (
	"strings"

	"github.com/bitcode-framework/ui-json/go/internal/wtf8"
)

func runeInRanges(r rune, ranges [][2]rune) bool {
	lo, hi := 0, len(ranges)-1
	for lo <= hi {
		mid := (lo + hi) / 2
		if r < ranges[mid][0] {
			hi = mid - 1
		} else if r > ranges[mid][1] {
			lo = mid + 1
		} else {
			return true
		}
	}
	return false
}

func isCasedRune(r rune) bool {
	return runeInRanges(r, casedRanges)
}

func isCaseIgnorableRune(r rune) bool {
	return runeInRanges(r, caseIgnorableRanges)
}

// isFinalSigma applies the Unicode Final_Sigma condition: preceded by a cased
// letter (possibly separated by case-ignorable code points) and not followed
// by a cased letter after any case-ignorable code points.
func isFinalSigma(runes []rune, i int) bool {
	casedBefore := false
	for j := i - 1; j >= 0; j-- {
		if isCaseIgnorableRune(runes[j]) {
			continue
		}
		casedBefore = isCasedRune(runes[j])
		break
	}
	if !casedBefore {
		return false
	}
	for j := i + 1; j < len(runes); j++ {
		if isCaseIgnorableRune(runes[j]) {
			continue
		}
		return !isCasedRune(runes[j])
	}
	return true
}

// jsToUpper mirrors String.prototype.toUpperCase (full Unicode case mapping).
func jsToUpper(s string) string {
	runes := wtf8.Runes(s)
	out := make([]byte, 0, len(s))
	for _, r := range runes {
		if mapped, ok := caseUpperTable[r]; ok {
			out = append(out, mapped...)
		} else {
			out = wtf8.AppendRune(out, r)
		}
	}
	return string(out)
}

// jsToLower mirrors String.prototype.toLowerCase (full Unicode case mapping plus
// the Final_Sigma condition).
func jsToLower(s string) string {
	runes := wtf8.Runes(s)
	out := make([]byte, 0, len(s))
	for i, r := range runes {
		if r == 0x03A3 {
			if isFinalSigma(runes, i) {
				out = append(out, 0xCF, 0x82)
			} else {
				out = append(out, 0xCF, 0x83)
			}
			continue
		}
		if mapped, ok := caseLowerTable[r]; ok {
			out = append(out, mapped...)
		} else {
			out = wtf8.AppendRune(out, r)
		}
	}
	return string(out)
}

// asciiLower lowercases only ASCII letters, matching JS regex /i on ASCII classes.
func asciiLower(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}
		b.WriteByte(c)
	}
	return b.String()
}
