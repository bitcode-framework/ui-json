package expressions

import (
	"math"
	"math/big"
	"strings"
)

func isLocaleAlpha(text string) bool {
	if text == "" {
		return false
	}
	for i := 0; i < len(text); i++ {
		c := text[i]
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) {
			return false
		}
	}
	return true
}

func isLocaleDigits(text string) bool {
	if text == "" {
		return false
	}
	for i := 0; i < len(text); i++ {
		if text[i] < '0' || text[i] > '9' {
			return false
		}
	}
	return true
}

func isLocaleAlphaNum(text string) bool {
	if text == "" {
		return false
	}
	for i := 0; i < len(text); i++ {
		c := text[i]
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) {
			return false
		}
	}
	return true
}

// isValidLocale mirrors the structural validation performed by Intl constructors
// (ECMA-402 IsStructurallyValidLanguageTag) plus the ICU limits observed in
// Node v24: a unicode language id (2-3 or 5-8 letters), optional 4-letter
// script, optional 2-letter or 3-digit region, variants (5-8 alphanumeric or
// 4 characters starting with a digit; the joined variant section is capped at
// 179 characters), optional extensions (singleton + 2-8 character subtags)
// and an optional private-use sequence (1-8 character subtags). There is no
// overall tag length cap. Incomplete singletons, duplicate variants/singletons
// and malformed subtags are rejected.
func isValidLocale(locale string) bool {
	if locale == "" {
		return false
	}
	segments := strings.Split(locale, "-")
	for _, segment := range segments {
		if !isLocaleAlphaNum(segment) {
			return false
		}
	}
	index := 0
	language := segments[index]
	if !isLocaleAlpha(language) || !((len(language) >= 2 && len(language) <= 3) || (len(language) >= 5 && len(language) <= 8)) {
		return false
	}
	index++
	if index < len(segments) && len(segments[index]) == 4 && isLocaleAlpha(segments[index]) {
		index++
	}
	if index < len(segments) && ((len(segments[index]) == 2 && isLocaleAlpha(segments[index])) || (len(segments[index]) == 3 && isLocaleDigits(segments[index]))) {
		index++
	}
	seenVariants := map[string]bool{}
	variantLength := 0
	for index < len(segments) {
		segment := segments[index]
		validVariant := (len(segment) >= 5 && len(segment) <= 8) || (len(segment) == 4 && segment[0] >= '0' && segment[0] <= '9')
		if !validVariant {
			break
		}
		lower := strings.ToLower(segment)
		if seenVariants[lower] {
			return false
		}
		seenVariants[lower] = true
		if variantLength > 0 {
			variantLength++
		}
		variantLength += len(segment)
		if variantLength > 179 {
			return false
		}
		index++
	}
	seenSingletons := map[byte]bool{}
	for index < len(segments) {
		segment := segments[index]
		if len(segment) != 1 {
			return false
		}
		singleton := segment[0]
		if singleton >= 'A' && singleton <= 'Z' {
			singleton += 'a' - 'A'
		}
		if singleton == 'x' {
			index++
			if index >= len(segments) {
				return false
			}
			for ; index < len(segments); index++ {
				if len(segments[index]) < 1 || len(segments[index]) > 8 {
					return false
				}
			}
			return true
		}
		if !((singleton >= 'a' && singleton <= 'z') || (singleton >= '0' && singleton <= '9')) {
			return false
		}
		if seenSingletons[singleton] {
			return false
		}
		seenSingletons[singleton] = true
		index++
		if index >= len(segments) {
			return false
		}
		consumed := false
		for index < len(segments) && len(segments[index]) >= 2 && len(segments[index]) <= 8 {
			consumed = true
			index++
		}
		if !consumed {
			return false
		}
	}
	return true
}

var bigTen = big.NewInt(10)

func pow10Big(n int) *big.Int {
	if n <= 0 {
		return big.NewInt(1)
	}
	return new(big.Int).Exp(bigTen, big.NewInt(int64(n)), nil)
}

// roundHalfExpandDigits rounds the exact decimal value of |value| * scale to
// maxFrac fractional digits using ECMA-402's default "halfExpand" rounding
// (ties away from zero), returning the integer and fractional digit strings.
func roundHalfExpandDigits(value float64, scale int64, maxFrac int) (string, string) {
	rat := new(big.Rat)
	if rat.SetFloat64(math.Abs(value)) == nil {
		return "0", strings.Repeat("0", maxFrac)
	}
	factor := pow10Big(maxFrac)
	if scale != 1 {
		factor.Mul(factor, big.NewInt(scale))
	}
	rat.Mul(rat, new(big.Rat).SetInt(factor))
	q, rem := new(big.Int).QuoRem(rat.Num(), rat.Denom(), new(big.Int))
	if new(big.Int).Lsh(rem, 1).Cmp(rat.Denom()) >= 0 {
		q.Add(q, big.NewInt(1))
	}
	digits := q.String()
	if len(digits) < maxFrac+1 {
		digits = strings.Repeat("0", maxFrac+1-len(digits)) + digits
	}
	intPart := digits[:len(digits)-maxFrac]
	fracPart := digits[len(digits)-maxFrac:]
	return intPart, fracPart
}

func groupIntegerDigits(intPart string, data numberLocaleData, percent bool) string {
	if data.group == "" {
		return intPart
	}
	primary := data.primaryGroup
	secondary := data.secondaryGroup
	minGroup := data.minGroupingDigits
	if percent {
		primary = data.percentPrimaryGroup
		secondary = data.percentSecondaryGroup
		minGroup = data.percentMinGroupingDigits
	}
	if primary <= 0 {
		primary = 3
	}
	if secondary <= 0 {
		secondary = primary
	}
	if minGroup < 1 {
		minGroup = 1
	}
	chunks := make([]string, 0, len(intPart)/primary+2)
	end := len(intPart)
	size := primary
	for end > 0 {
		start := end - size
		if start < 0 {
			start = 0
		}
		chunks = append(chunks, intPart[start:end])
		end = start
		size = secondary
	}
	if len(chunks) <= 1 || len(intPart) < primary+minGroup {
		return intPart
	}
	var b strings.Builder
	for i := len(chunks) - 1; i >= 0; i-- {
		if i != len(chunks)-1 {
			b.WriteString(data.group)
		}
		b.WriteString(chunks[i])
	}
	return b.String()
}

func mapDecimalDigits(text, digits string) string {
	if digits == "" || digits == "0123456789" {
		return text
	}
	mapped := []rune(digits)
	if len(mapped) < 10 {
		return text
	}
	var b strings.Builder
	b.Grow(len(text))
	for i := 0; i < len(text); i++ {
		c := text[i]
		if c >= '0' && c <= '9' {
			b.WriteRune(mapped[int(c-'0')])
		} else {
			b.WriteByte(c)
		}
	}
	return b.String()
}

func formatIntlValue(value float64, scale int64, minFrac, maxFrac int, data numberLocaleData, percent bool) string {
	if math.IsNaN(value) {
		if percent {
			return data.percentNaN
		}
		return data.nan
	}
	if math.IsInf(value, 1) {
		if percent {
			return data.percentPositiveInfinity
		}
		return data.positiveInfinity
	}
	if math.IsInf(value, -1) {
		if percent {
			return data.percentNegativeInfinity
		}
		return data.negativeInfinity
	}
	negative := math.Signbit(value)
	prefix := data.numPositivePrefix
	suffix := data.numPositiveSuffix
	if percent {
		prefix = data.percentPositivePrefix
		suffix = data.percentPositiveSuffix
	}
	if negative {
		if percent {
			prefix = data.percentNegativePrefix
			suffix = data.percentNegativeSuffix
		} else {
			prefix = data.numNegativePrefix
			suffix = data.numNegativeSuffix
		}
	}
	intPart, fracPart := roundHalfExpandDigits(value, scale, maxFrac)
	for len(fracPart) > minFrac && strings.HasSuffix(fracPart, "0") {
		fracPart = fracPart[:len(fracPart)-1]
	}
	intPart = strings.TrimLeft(intPart, "0")
	if intPart == "" {
		intPart = "0"
	}
	intPart = mapDecimalDigits(groupIntegerDigits(intPart, data, percent), data.digits)
	fracPart = mapDecimalDigits(fracPart, data.digits)
	body := intPart
	if fracPart != "" {
		body += data.decimal + fracPart
	}
	return prefix + body + suffix
}

// intlNumberFormat renders a number like Intl.NumberFormat(locale, options).
func intlNumberFormat(value float64, hasDecimals bool, decimals int, locale string) (string, error) {
	if !isValidLocale(locale) {
		return "", ExprError("EXPR_CALL_ARG_TYPE", "format.number: invalid locale '"+locale+"'", nil)
	}
	data := resolveNumberLocale(locale)
	minFrac := 0
	maxFrac := 3
	if hasDecimals {
		minFrac = decimals
		maxFrac = decimals
	}
	return formatIntlValue(value, 1, minFrac, maxFrac, data, false), nil
}

// intlPercentFormat renders a number like Intl.NumberFormat(locale, {style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: 2}).
func intlPercentFormat(value float64, locale string) (string, error) {
	if !isValidLocale(locale) {
		return "", ExprError("EXPR_CALL_ARG_TYPE", "format.percent: invalid locale '"+locale+"'", nil)
	}
	data := resolveNumberLocale(locale)
	return formatIntlValue(value, 100, 0, 2, data, true), nil
}
