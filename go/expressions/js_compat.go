package expressions

import (
	"math"
	"strconv"
	"strings"
	"unicode/utf16"
)

func isNaNOrInf(v float64) bool {
	return math.IsNaN(v) || math.IsInf(v, 0)
}

func absFloat(v float64) float64 {
	if v < 0 {
		return -v
	}
	return v
}

// jsRound mirrors Math.round (half toward +Infinity).
func jsRound(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v == 0 {
		return v
	}
	if v >= -0.5 && v < 0 {
		return math.Copysign(0, -1)
	}
	return math.Floor(v + 0.5)
}

// jsSign mirrors Math.sign.
func jsSign(v float64) float64 {
	if math.IsNaN(v) {
		return math.NaN()
	}
	if v > 0 {
		return 1
	}
	if v < 0 {
		return -1
	}
	return v
}

func padLeftZeros(s string, length int) string {
	if len(s) >= length {
		return s
	}
	return strings.Repeat("0", length-len(s)) + s
}

// jsTruthy mirrors JS Boolean(value) for JSON-shaped values.
func jsTruthy(value any) bool {
	switch v := value.(type) {
	case nil:
		return false
	case bool:
		return v
	case string:
		return len(v) > 0
	case []any:
		return true
	case map[string]any:
		return true
	default:
		if n, ok := isNumber(value); ok {
			return n != 0 && !math.IsNaN(n)
		}
		return true
	}
}

// jsTrim mirrors String.prototype.trim (ECMAScript whitespace + BOM).
func jsTrim(s string) string {
	return strings.TrimFunc(s, isJSWhitespace)
}

func isJSWhitespace(r rune) bool {
	switch r {
	case '\t', '\n', '\v', '\f', '\r', ' ', '\u00a0', '\ufeff', '\u1680',
		'\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005', '\u2006',
		'\u2007', '\u2008', '\u2009', '\u200a', '\u2028', '\u2029', '\u202f',
		'\u205f', '\u3000':
		return true
	}
	return false
}

// jsPadStart mirrors String.prototype.padStart over UTF-16 code units.
func jsPadStart(text string, target int, pad string) string {
	units := UTF16Units(text)
	if target <= len(units) {
		return text
	}
	if pad == "" {
		return text
	}
	padUnits := UTF16Units(pad)
	needed := target - len(units)
	filled := make([]uint16, 0, needed+len(units))
	for len(filled) < needed {
		remaining := needed - len(filled)
		if remaining >= len(padUnits) {
			filled = append(filled, padUnits...)
		} else {
			filled = append(filled, padUnits[:remaining]...)
		}
	}
	filled = append(filled, units...)
	return string(utf16.Decode(filled))
}

// jsPadEnd mirrors String.prototype.padEnd over UTF-16 code units.
func jsPadEnd(text string, target int, pad string) string {
	units := UTF16Units(text)
	if target <= len(units) {
		return text
	}
	if pad == "" {
		return text
	}
	padUnits := UTF16Units(pad)
	needed := target - len(units)
	out := append([]uint16(nil), units...)
	for len(out) < target {
		remaining := target - len(out)
		if remaining >= len(padUnits) {
			out = append(out, padUnits...)
		} else {
			out = append(out, padUnits[:remaining]...)
		}
	}
	_ = needed
	return string(utf16.Decode(out))
}

// jsSubstring mirrors String.prototype.substring over UTF-16 code units.
func jsSubstring(text string, start, end float64) string {
	units := UTF16Units(text)
	n := float64(len(units))
	clamp := func(v float64) int {
		if math.IsNaN(v) {
			return 0
		}
		v = math.Trunc(v)
		if v < 0 {
			v = 0
		}
		if v > n {
			v = n
		}
		return int(v)
	}
	a := clamp(start)
	b := clamp(end)
	if a > b {
		a, b = b, a
	}
	return string(utf16.Decode(units[a:b]))
}

// jsArraySlice mirrors Array.prototype.slice for numeric start/end.
func jsArraySlice(arr []any, start, end float64) []any {
	length := int64(len(arr))
	normalize := func(v float64) int64 {
		if math.IsNaN(v) {
			return 0
		}
		v = math.Trunc(v)
		if v < 0 {
			v = float64(length) + v
			if v < 0 {
				v = 0
			}
		}
		if v > float64(length) {
			v = float64(length)
		}
		return int64(v)
	}
	a := normalize(start)
	b := normalize(end)
	if a >= b {
		return []any{}
	}
	out := make([]any, 0, b-a)
	out = append(out, arr[a:b]...)
	return out
}

// jsSliceWithLengthEnd mirrors array.slice(start, end) when end defaults to array length.
func jsSliceWithLengthEnd(arr []any, start float64) []any {
	return jsArraySlice(arr, start, float64(len(arr)))
}

// slugifyText mirrors the string.slugify transformation (NFKD, strip U+0300..U+036F,
// lowercase, non [a-z0-9] runs to '-', trim '-').
func slugifyText(text string) string {
	decomposed := nfkdLatin(text)
	var stripped strings.Builder
	for _, r := range decomposed {
		if r >= 0x0300 && r <= 0x036f {
			continue
		}
		stripped.WriteRune(r)
	}
	lower := strings.ToLower(stripped.String())
	var b strings.Builder
	inRun := false
	for _, r := range lower {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			inRun = false
		} else if !inRun {
			b.WriteByte('-')
			inRun = true
		}
	}
	out := b.String()
	out = strings.TrimLeft(out, "-")
	out = strings.TrimRight(out, "-")
	return out
}

var nfkdBase = map[rune]rune{
	// Latin-1 Supplement letters that canonically decompose to base + combining mark.
	'À': 'A', 'Á': 'A', 'Â': 'A', 'Ã': 'A', 'Ä': 'A', 'Å': 'A',
	'Ç': 'C', 'È': 'E', 'É': 'E', 'Ê': 'E', 'Ë': 'E',
	'Ì': 'I', 'Í': 'I', 'Î': 'I', 'Ï': 'I', 'Ñ': 'N',
	'Ò': 'O', 'Ó': 'O', 'Ô': 'O', 'Õ': 'O', 'Ö': 'O',
	'Ù': 'U', 'Ú': 'U', 'Û': 'U', 'Ü': 'U', 'Ý': 'Y',
	'à': 'a', 'á': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a', 'å': 'a',
	'ç': 'c', 'è': 'e', 'é': 'e', 'ê': 'e', 'ë': 'e',
	'ì': 'i', 'í': 'i', 'î': 'i', 'ï': 'i', 'ñ': 'n',
	'ò': 'o', 'ó': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o',
	'ù': 'u', 'ú': 'u', 'û': 'u', 'ü': 'u', 'ý': 'y', 'ÿ': 'y',
	// Latin Extended-A (canonical decompositions).
	'Ā': 'A', 'ā': 'a', 'Ă': 'A', 'ă': 'a', 'Ą': 'A', 'ą': 'a',
	'Ć': 'C', 'ć': 'c', 'Ĉ': 'C', 'ĉ': 'c', 'Ċ': 'C', 'ċ': 'c', 'Č': 'C', 'č': 'c',
	'Ď': 'D', 'ď': 'd', 'Ē': 'E', 'ē': 'e', 'Ĕ': 'E', 'ĕ': 'e', 'Ė': 'E', 'ė': 'e',
	'Ę': 'E', 'ę': 'e', 'Ě': 'E', 'ě': 'e', 'Ĝ': 'G', 'ĝ': 'g', 'Ğ': 'G', 'ğ': 'g',
	'Ġ': 'G', 'ġ': 'g', 'Ģ': 'G', 'ģ': 'g', 'Ĥ': 'H', 'ĥ': 'h', 'Ĩ': 'I', 'ĩ': 'i',
	'Ī': 'I', 'ī': 'i', 'Ĭ': 'I', 'ĭ': 'i', 'Į': 'I', 'į': 'i', 'İ': 'I', 'ı': 'i',
	'Ĵ': 'J', 'ĵ': 'j', 'Ķ': 'K', 'ķ': 'k', 'Ĺ': 'L', 'ĺ': 'l', 'Ļ': 'L', 'ļ': 'l',
	'Ľ': 'L', 'ľ': 'l', 'Ń': 'N', 'ń': 'n', 'Ņ': 'N', 'ņ': 'n', 'Ň': 'N', 'ň': 'n',
	'Ō': 'O', 'ō': 'o', 'Ŏ': 'O', 'ŏ': 'o', 'Ő': 'O', 'ő': 'o', 'Ŕ': 'R', 'ŕ': 'r',
	'Ŗ': 'R', 'ŗ': 'r', 'Ř': 'R', 'ř': 'r', 'Ś': 'S', 'ś': 's', 'Ŝ': 'S', 'ŝ': 's',
	'Ş': 'S', 'ş': 's', 'Š': 'S', 'š': 's', 'Ţ': 'T', 'ţ': 't', 'Ť': 'T', 'ť': 't',
	'Ũ': 'U', 'ũ': 'u', 'Ū': 'U', 'ū': 'u', 'Ŭ': 'U', 'ŭ': 'u', 'Ů': 'U', 'ů': 'u',
	'Ű': 'U', 'ű': 'u', 'Ų': 'U', 'ų': 'u', 'Ŵ': 'W', 'ŵ': 'w', 'Ŷ': 'Y', 'ŷ': 'y',
	'Ÿ': 'Y', 'Ź': 'Z', 'ź': 'z', 'Ż': 'Z', 'ż': 'z', 'Ž': 'Z', 'ž': 'z',
	// Common compatibility ligatures.
	'ﬀ': 'f', 'ﬁ': 'f', 'ﬂ': 'f', 'ﬃ': 'f', 'ﬄ': 'f',
}

func nfkdLatin(text string) string {
	var b strings.Builder
	for _, r := range text {
		if base, ok := nfkdBase[r]; ok {
			b.WriteRune(base)
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// formatJSInt mirrors String(n) for integers.
func formatJSInt(n int64) string {
	return strconv.FormatInt(n, 10)
}
