package expressions

import (
	"math"
	"strconv"
	"strings"

	"github.com/bitcode-framework/ui-json/go/internal/wtf8"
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

// jsRound mirrors Math.round (half toward +Infinity) on the exact fractional
// part, avoiding the floor(v+0.5) misround at 0.49999999999999994.
func jsRound(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v == 0 {
		return v
	}
	if v > 0 && v < 0.5 {
		return 0
	}
	if v < 0 && v >= -0.5 {
		return math.Copysign(0, -1)
	}
	floor := math.Floor(v)
	if v-floor >= 0.5 {
		return floor + 1
	}
	return floor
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

// IsJSWhitespace reports whether r is ECMAScript WhiteSpace or LineTerminator.
func IsJSWhitespace(r rune) bool {
	return isJSWhitespace(r)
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
	return wtf8.FromUnits(filled)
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
	return wtf8.FromUnits(out)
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
	return wtf8.FromUnits(units[a:b])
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
	var decomposed []byte
	for _, r := range wtf8.Runes(text) {
		if mapped, ok := slugNFKDTable[r]; ok {
			decomposed = append(decomposed, mapped...)
		} else {
			decomposed = wtf8.AppendRune(decomposed, r)
		}
	}
	var stripped []byte
	for _, r := range wtf8.Runes(string(decomposed)) {
		if r >= 0x0300 && r <= 0x036f {
			continue
		}
		stripped = wtf8.AppendRune(stripped, r)
	}
	lower := jsToLower(string(stripped))
	var b strings.Builder
	inRun := false
	for _, r := range wtf8.Runes(lower) {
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

// formatJSInt mirrors String(n) for integers.
func formatJSInt(n int64) string {
	return strconv.FormatInt(n, 10)
}
