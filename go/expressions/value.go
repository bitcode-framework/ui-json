package expressions

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/bitcode-framework/ui-json/go/internal/wtf8"
)

// Values are dynamic JSON-shaped values: nil, bool, string, float64, []any, map[string]any.

// IsPlainObject reports whether value is a JSON object (never an array or null).
func IsPlainObject(value any) (map[string]any, bool) {
	record, ok := value.(map[string]any)
	return record, ok
}

// IsPlainRecord is the boolean form of IsPlainObject.
func IsPlainRecord(value any) bool {
	_, ok := value.(map[string]any)
	return ok
}

// HasOwn reports whether a plain object owns key.
func HasOwn(record map[string]any, key string) bool {
	if record == nil {
		return false
	}
	_, ok := record[key]
	return ok
}

// AsArray returns the value as a JSON array when it is one.
func AsArray(value any) ([]any, bool) {
	arr, ok := value.([]any)
	return arr, ok
}

// CloneJSON deep-clones JSON-shaped values.
func CloneJSON(value any) any {
	switch v := value.(type) {
	case []any:
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = CloneJSON(item)
		}
		return out
	case map[string]any:
		out := make(map[string]any, len(v))
		for key, child := range v {
			out[key] = CloneJSON(child)
		}
		return out
	default:
		return value
	}
}

// IsJSONValue reports whether value is a finite JSON value.
func IsJSONValue(value any) bool {
	switch v := value.(type) {
	case nil, string, bool:
		return true
	case float64:
		return !math.IsNaN(v) && !math.IsInf(v, 0)
	case int:
		return true
	case int64:
		return true
	case []any:
		for _, item := range v {
			if !IsJSONValue(item) {
				return false
			}
		}
		return true
	case map[string]any:
		for _, child := range v {
			if !IsJSONValue(child) {
				return false
			}
		}
		return true
	default:
		return false
	}
}

func isNumber(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		return v, true
	case float32:
		return float64(v), true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case int32:
		return float64(v), true
	}
	return 0, false
}

func isFiniteNumber(value any) (float64, bool) {
	n, ok := isNumber(value)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0, false
	}
	return n, true
}

// DeepEqual mirrors src/expressions/ast.ts deepEqual (JSON structural equality;
// object key order irrelevant, array order significant, numbers compared mathematically).
func DeepEqual(a, b any) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	if an, ok := isNumber(a); ok {
		bn, ok2 := isNumber(b)
		return ok2 && an == bn
	}
	switch av := a.(type) {
	case string:
		bv, ok := b.(string)
		return ok && av == bv
	case bool:
		bv, ok := b.(bool)
		return ok && av == bv
	case []any:
		bv, ok := b.([]any)
		if !ok || len(av) != len(bv) {
			return false
		}
		for i := range av {
			if !DeepEqual(av[i], bv[i]) {
				return false
			}
		}
		return true
	case map[string]any:
		bv, ok := b.(map[string]any)
		if !ok || len(av) != len(bv) {
			return false
		}
		for key, child := range av {
			other, exists := bv[key]
			if !exists || !DeepEqual(child, other) {
				return false
			}
		}
		return true
	}
	return false
}

// UTF16Len returns the JS String.prototype.length of s (UTF-16 code units).
func UTF16Len(s string) int {
	return len(UTF16Units(s))
}

// UTF16Units returns the UTF-16 code units of s (WTF-8 aware, so lone
// surrogates produced by JS-compatible string operations stay intact).
func UTF16Units(s string) []uint16 {
	return wtf8.Units(s)
}

// UTF16Slice slices s by UTF-16 code units, mirroring String.prototype.slice/substring.
func UTF16Slice(s string, start, end int) string {
	units := UTF16Units(s)
	if start < 0 {
		start = 0
	}
	if end > len(units) {
		end = len(units)
	}
	if start >= end {
		return ""
	}
	return wtf8.FromUnits(units[start:end])
}

// CompareUTF16 compares two strings by UTF-16 code units (JS default string sort).
func CompareUTF16(a, b string) int {
	ua := UTF16Units(a)
	ub := UTF16Units(b)
	n := len(ua)
	if len(ub) < n {
		n = len(ub)
	}
	for i := 0; i < n; i++ {
		if ua[i] != ub[i] {
			if ua[i] < ub[i] {
				return -1
			}
			return 1
		}
	}
	if len(ua) < len(ub) {
		return -1
	}
	if len(ua) > len(ub) {
		return 1
	}
	return 0
}

// FormatJSNumber formats a finite number exactly like ECMAScript Number::toString.
func FormatJSNumber(v float64) string {
	if math.IsNaN(v) {
		return "NaN"
	}
	if math.IsInf(v, 1) {
		return "Infinity"
	}
	if math.IsInf(v, -1) {
		return "-Infinity"
	}
	if v == 0 {
		return "0"
	}
	sign := ""
	if v < 0 {
		sign = "-"
		v = -v
	}
	// Shortest round-trip decimal representation.
	text := strconv.FormatFloat(v, 'e', -1, 64)
	mantissa := text
	exp := 0
	if idx := strings.IndexByte(text, 'e'); idx >= 0 {
		mantissa = text[:idx]
		exp, _ = strconv.Atoi(text[idx+1:])
	}
	digits := strings.Replace(mantissa, ".", "", 1)
	// Trailing zeros are not emitted by FormatFloat with -1 precision.
	k := len(digits)
	n := exp + 1
	if k <= n && n <= 21 {
		return sign + digits + strings.Repeat("0", n-k)
	}
	if 0 < n && n <= 21 {
		return sign + digits[:n] + "." + digits[n:]
	}
	if -6 < n && n <= 0 {
		return sign + "0." + strings.Repeat("0", -n) + digits
	}
	expSign := "+"
	if n-1 < 0 {
		expSign = "-"
	}
	expAbs := n - 1
	if expAbs < 0 {
		expAbs = -expAbs
	}
	if k == 1 {
		return sign + digits + "e" + expSign + strconv.Itoa(expAbs)
	}
	return sign + digits[:1] + "." + digits[1:] + "e" + expSign + strconv.Itoa(expAbs)
}

// JSString mirrors JS String(value) for JSON-shaped values.
func JSString(value any) string {
	switch v := value.(type) {
	case nil:
		return "null"
	case bool:
		if v {
			return "true"
		}
		return "false"
	case string:
		return v
	case float64:
		return FormatJSNumber(v)
	case float32:
		return FormatJSNumber(float64(v))
	case int:
		return FormatJSNumber(float64(v))
	case int64:
		return FormatJSNumber(float64(v))
	case []any:
		return strings.Join(mapStrings(v), ",")
	case map[string]any:
		return "[object Object]"
	}
	return fmt.Sprintf("%v", value)
}

func mapStrings(items []any) []string {
	out := make([]string, len(items))
	for i, item := range items {
		if item == nil {
			out[i] = ""
		} else {
			out[i] = JSString(item)
		}
	}
	return out
}

// JSONQuoteString quotes a Go string exactly like JSON.stringify for a JS string.
// Valid surrogate pairs are emitted as their UTF-8 character; lone surrogates
// (WTF-8 in the Go string) are emitted as \uXXXX escapes like JSON.stringify.
func JSONQuoteString(s string) string {
	units := wtf8.Units(s)
	var b strings.Builder
	b.WriteByte('"')
	for i := 0; i < len(units); i++ {
		u := units[i]
		if u >= 0xD800 && u <= 0xDBFF && i+1 < len(units) && units[i+1] >= 0xDC00 && units[i+1] <= 0xDFFF {
			r := rune(0x10000 + (int32(u-0xD800) << 10) + int32(units[i+1]-0xDC00))
			b.WriteRune(r)
			i++
			continue
		}
		switch u {
		case '"':
			b.WriteString("\\\"")
		case '\\':
			b.WriteString("\\\\")
		case '\b':
			b.WriteString("\\b")
		case '\f':
			b.WriteString("\\f")
		case '\n':
			b.WriteString("\\n")
		case '\r':
			b.WriteString("\\r")
		case '\t':
			b.WriteString("\\t")
		default:
			if u < 0x20 || (u >= 0xD800 && u <= 0xDFFF) {
				b.WriteString(fmt.Sprintf("\\u%04x", u))
			} else {
				b.WriteRune(rune(u))
			}
		}
	}
	b.WriteByte('"')
	return b.String()
}

// JSONStringify mirrors JSON.stringify for JSON-shaped values (nil -> "null").
func JSONStringify(value any) string {
	switch v := value.(type) {
	case nil:
		return "null"
	case bool:
		if v {
			return "true"
		}
		return "false"
	case string:
		return JSONQuoteString(v)
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return "null"
		}
		return FormatJSNumber(v)
	case float32:
		return JSONStringify(float64(v))
	case int:
		return FormatJSNumber(float64(v))
	case int64:
		return FormatJSNumber(float64(v))
	case []any:
		parts := make([]string, len(v))
		for i, item := range v {
			parts[i] = JSONStringify(item)
		}
		return "[" + strings.Join(parts, ",") + "]"
	case []string:
		parts := make([]string, len(v))
		for i, item := range v {
			parts[i] = JSONQuoteString(item)
		}
		return "[" + strings.Join(parts, ",") + "]"
	case []int:
		parts := make([]string, len(v))
		for i, item := range v {
			parts[i] = FormatJSNumber(float64(item))
		}
		return "[" + strings.Join(parts, ",") + "]"
	case []int64:
		parts := make([]string, len(v))
		for i, item := range v {
			parts[i] = FormatJSNumber(float64(item))
		}
		return "[" + strings.Join(parts, ",") + "]"
	case []float64:
		parts := make([]string, len(v))
		for i, item := range v {
			parts[i] = JSONStringify(item)
		}
		return "[" + strings.Join(parts, ",") + "]"
	case map[string]string:
		keys := make([]string, 0, len(v))
		for key := range v {
			keys = append(keys, key)
		}
		sort.Slice(keys, func(i, j int) bool { return CompareUTF16(keys[i], keys[j]) < 0 })
		parts := make([]string, 0, len(keys))
		for _, key := range keys {
			parts = append(parts, JSONQuoteString(key)+":"+JSONQuoteString(v[key]))
		}
		return "{" + strings.Join(parts, ",") + "}"
	case map[string]any:
		keys := make([]string, 0, len(v))
		for key := range v {
			keys = append(keys, key)
		}
		sort.Slice(keys, func(i, j int) bool { return CompareUTF16(keys[i], keys[j]) < 0 })
		parts := make([]string, 0, len(keys))
		for _, key := range keys {
			parts = append(parts, JSONQuoteString(key)+":"+JSONStringify(v[key]))
		}
		return "{" + strings.Join(parts, ",") + "}"
	}
	return "null"
}

// CanonicalJSON mirrors src/runtime/hash.ts canonicalJson: keys sorted by JS default
// (.sort(), UTF-16 code units), array order preserved.
func CanonicalJSON(value any) string {
	switch v := value.(type) {
	case nil:
		return "null"
	case bool:
		if v {
			return "true"
		}
		return "false"
	case string:
		return JSONQuoteString(v)
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return "null"
		}
		return FormatJSNumber(v)
	case float32:
		return CanonicalJSON(float64(v))
	case int:
		return FormatJSNumber(float64(v))
	case int64:
		return FormatJSNumber(float64(v))
	case []any:
		parts := make([]string, len(v))
		for i, item := range v {
			parts[i] = CanonicalJSON(item)
		}
		return "[" + strings.Join(parts, ",") + "]"
	case map[string]any:
		keys := make([]string, 0, len(v))
		for key := range v {
			keys = append(keys, key)
		}
		sort.Slice(keys, func(i, j int) bool { return CompareUTF16(keys[i], keys[j]) < 0 })
		parts := make([]string, 0, len(keys))
		for _, key := range keys {
			parts = append(parts, JSONQuoteString(key)+":"+CanonicalJSON(v[key]))
		}
		return "{" + strings.Join(parts, ",") + "}"
	}
	return "null"
}

// SHA256Hex returns the lowercase hex SHA-256 digest of the UTF-8 bytes of text.
func SHA256Hex(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

// HashContent mirrors src/runtime/hash.ts hashContent.
func HashContent(value any) string {
	return SHA256Hex(CanonicalJSON(value))
}

// ValidUTF8 returns s (helper to keep utf8 import used for potential callers).
func ValidUTF8(s string) bool {
	return utf8.ValidString(s)
}

func nodePointer(record map[string]any) string {
	return fmt.Sprintf("%p", record)
}
