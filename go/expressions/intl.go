package expressions

import (
	"math"
	"regexp"
	"strconv"
	"strings"
)

var localeTagRe = regexp.MustCompile(`^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$`)

// isValidLocaleTags mirrors the structural rejection of Intl constructors.
func isValidLocale(locale string) bool {
	return localeTagRe.MatchString(locale)
}

type numberLocaleInfo struct {
	group        string
	decimal      string
	percent      string
	percentSpace bool
	percentLeft  bool
}

func numberLocaleFor(locale string) numberLocaleInfo {
	normalized := strings.ToLower(NormalizeLocale(locale))
	base := strings.SplitN(normalized, "-", 2)[0]
	switch base {
	case "de", "es", "it", "nl", "da", "fi", "pt", "tr", "ca", "nb", "nn", "el", "ro", "hu", "sk", "sl", "hr", "sr", "bg", "is":
		if base == "es" {
			return numberLocaleInfo{group: ".", decimal: ",", percent: "%", percentSpace: true}
		}
		return numberLocaleInfo{group: ".", decimal: ",", percent: "%", percentSpace: true}
	case "fr":
		return numberLocaleInfo{group: "\u202f", decimal: ",", percent: "%", percentSpace: true}
	case "ru", "uk", "be", "pl", "cs", "lv", "lt", "et", "kk", "sv":
		return numberLocaleInfo{group: "\u00a0", decimal: ",", percent: "%", percentSpace: true}
	case "id", "vi":
		return numberLocaleInfo{group: ".", decimal: ",", percent: "%", percentSpace: false}
	case "ar":
		return numberLocaleInfo{group: "٬", decimal: "٫", percent: "٪", percentSpace: false}
	case "fa":
		return numberLocaleInfo{group: "٬", decimal: "٫", percent: "٪", percentSpace: true}
	default:
		return numberLocaleInfo{group: ",", decimal: ".", percent: "%", percentSpace: false}
	}
}

// formatFixedDecimal renders the absolute value with minFrac..maxFrac fractional
// digits using decimal (shortest round-trip) rounding, half away from zero.
func formatFixedDecimal(value float64, minFrac, maxFrac int) string {
	if value == 0 {
		if minFrac == 0 {
			return "0"
		}
		return "0." + strings.Repeat("0", minFrac)
	}
	text := strconv.FormatFloat(absFloat(value), 'e', -1, 64)
	mantissa := text
	exp := 0
	if idx := strings.IndexByte(text, 'e'); idx >= 0 {
		mantissa = text[:idx]
		exp, _ = strconv.Atoi(text[idx+1:])
	}
	digits := strings.Replace(mantissa, ".", "", 1)
	pointPos := exp + 1
	keep := pointPos + maxFrac
	var roundedDigits string
	newPoint := pointPos
	if keep <= 0 {
		if keep == 0 && len(digits) > 0 && digits[0] >= '5' {
			roundedDigits = "1"
			newPoint = pointPos + 1
		} else {
			roundedDigits = "0"
			newPoint = 1
		}
	} else if keep >= len(digits) {
		roundedDigits = digits
	} else {
		prefix := digits[:keep]
		if digits[keep] >= '5' {
			prefix = incrementDecimalDigits(prefix)
		}
		roundedDigits = prefix
		newPoint = pointPos + (len(prefix) - keep)
	}
	var intPart, fracPart string
	if newPoint <= 0 {
		intPart = "0"
		fracPart = strings.Repeat("0", -newPoint) + roundedDigits
	} else if newPoint >= len(roundedDigits) {
		intPart = roundedDigits + strings.Repeat("0", newPoint-len(roundedDigits))
		fracPart = ""
	} else {
		intPart = roundedDigits[:newPoint]
		fracPart = roundedDigits[newPoint:]
	}
	if len(fracPart) < maxFrac {
		fracPart += strings.Repeat("0", maxFrac-len(fracPart))
	}
	if len(fracPart) > maxFrac {
		fracPart = fracPart[:maxFrac]
	}
	for len(fracPart) > minFrac && strings.HasSuffix(fracPart, "0") {
		fracPart = fracPart[:len(fracPart)-1]
	}
	intPart = strings.TrimLeft(intPart, "0")
	if intPart == "" {
		intPart = "0"
	}
	if fracPart == "" {
		return intPart
	}
	return intPart + "." + fracPart
}

func incrementDecimalDigits(s string) string {
	digits := []byte(s)
	for i := len(digits) - 1; i >= 0; i-- {
		if digits[i] < '9' {
			digits[i]++
			return string(digits)
		}
		digits[i] = '0'
	}
	return "1" + string(digits)
}

func groupDigits(intPart, sep string) string {
	if sep == "" || len(intPart) <= 3 {
		return intPart
	}
	n := len(intPart)
	first := n % 3
	if first == 0 {
		first = 3
	}
	var b strings.Builder
	b.WriteString(intPart[:first])
	for i := first; i < n; i += 3 {
		b.WriteString(sep)
		b.WriteString(intPart[i : i+3])
	}
	return b.String()
}

// intlNumberFormat renders a number like Intl.NumberFormat(locale, options).
func intlNumberFormat(value float64, hasDecimals bool, decimals int, locale string) (string, error) {
	if !isValidLocale(locale) {
		return "", ExprError("EXPR_CALL_ARG_TYPE", "format.number: invalid locale '"+locale+"'", nil)
	}
	info := numberLocaleFor(locale)
	minFrac := 0
	maxFrac := 3
	if hasDecimals {
		minFrac = decimals
		maxFrac = decimals
	}
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return "NaN", nil
	}
	negative := math.Signbit(value)
	body := formatFixedDecimal(value, minFrac, maxFrac)
	intPart := body
	fracPart := ""
	if idx := strings.IndexByte(body, '.'); idx >= 0 {
		intPart = body[:idx]
		fracPart = body[idx+1:]
	}
	out := groupDigits(intPart, info.group)
	if fracPart != "" {
		out += info.decimal + fracPart
	}
	if negative {
		out = "-" + out
	}
	return out, nil
}

func intlPercentFormat(value float64, locale string) (string, error) {
	if !isValidLocale(locale) {
		return "", ExprError("EXPR_CALL_ARG_TYPE", "format.percent: invalid locale '"+locale+"'", nil)
	}
	info := numberLocaleFor(locale)
	scaled := value * 100
	negative := math.Signbit(scaled)
	body := formatFixedDecimal(scaled, 0, 2)
	intPart := body
	fracPart := ""
	if idx := strings.IndexByte(body, '.'); idx >= 0 {
		intPart = body[:idx]
		fracPart = body[idx+1:]
	}
	out := groupDigits(intPart, info.group)
	if fracPart != "" {
		out += info.decimal + fracPart
	}
	if negative {
		out = "-" + out
	}
	if info.percentSpace {
		return out + "\u00a0" + info.percent, nil
	}
	return out + info.percent, nil
}
