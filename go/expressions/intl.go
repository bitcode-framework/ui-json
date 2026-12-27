package expressions

import (
	"math"
	"math/big"
	"regexp"
	"strings"
)

var localeTagRe = regexp.MustCompile(`^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$`)

// isValidLocaleTags mirrors the structural rejection of Intl constructors.
func isValidLocale(locale string) bool {
	return localeTagRe.MatchString(locale)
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

func groupIntegerDigits(intPart string, data numberLocaleData) string {
	if data.group == "" {
		return intPart
	}
	primary := data.primaryGroup
	if primary <= 0 {
		primary = 3
	}
	secondary := data.secondaryGroup
	if secondary <= 0 {
		secondary = primary
	}
	minGroup := data.minGroupingDigits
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
	intPart = mapDecimalDigits(groupIntegerDigits(intPart, data), data.digits)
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
