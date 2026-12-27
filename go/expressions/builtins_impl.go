package expressions

import (
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/bitcode-framework/ui-json/go/jsregex"
)

func mustCompileJS(pattern string) *jsregex.Regex {
	re, err := jsregex.Compile(pattern)
	if err != nil {
		panic(err)
	}
	return re
}

func argError(fn, message string) error {
	return ExprError("EXPR_CALL_ARG_TYPE", fn+": "+message, nil)
}

func expectArgs(fn string, args []any, min, max int) error {
	if len(args) < min || len(args) > max {
		expected := strconv.Itoa(min)
		if min != max {
			expected = strconv.Itoa(min) + ".." + strconv.Itoa(max)
		}
		return argError(fn, "expected "+expected+" argument(s), got "+strconv.Itoa(len(args)))
	}
	return nil
}

func asString(fn string, value any, label string) (string, error) {
	text, ok := value.(string)
	if !ok {
		return "", argError(fn, label+" must be a string")
	}
	return text, nil
}

func asNumber(fn string, value any, label string) (float64, error) {
	n, ok := isNumber(value)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0, argError(fn, label+" must be a finite number")
	}
	return n, nil
}

func asArray(fn string, value any, label string) ([]any, error) {
	arr, ok := value.([]any)
	if !ok {
		return nil, argError(fn, label+" must be an array")
	}
	return arr, nil
}

func numberList(fn string, value any) ([]float64, error) {
	arr, err := asArray(fn, value, "argument")
	if err != nil {
		return nil, err
	}
	out := make([]float64, 0, len(arr))
	for i, item := range arr {
		n, err := asNumber(fn, item, "element "+strconv.Itoa(i))
		if err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, nil
}

func finiteResult(fn string, value float64) (any, error) {
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return nil, argError(fn, "result is not a finite number")
	}
	return value, nil
}

func assertTimeZone(fn string, value any, label string) (string, error) {
	tz, err := asString(fn, value, label)
	if err != nil {
		return "", err
	}
	if _, ok := loadTimeZone(tz); !ok {
		return "", argError(fn, "invalid "+label+" '"+tz+"'")
	}
	return tz, nil
}

func assertLocale(fn string, value any, label string) (string, error) {
	locale, err := asString(fn, value, label)
	if err != nil {
		return "", err
	}
	if !isValidLocale(locale) {
		return "", argError(fn, "invalid "+label+" '"+locale+"'")
	}
	return locale, nil
}

func defaultLocale(ctx *BuiltinCallContext) string {
	if ctx != nil && ctx.DefaultLocale != nil {
		return ctx.DefaultLocale()
	}
	return "en"
}

func unaryMath(fn string, transform func(float64) float64) BuiltinFunc {
	return func(args []any, ctx *BuiltinCallContext) (any, error) {
		if err := expectArgs(fn, args, 1, 1); err != nil {
			return nil, err
		}
		v, err := asNumber(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		return finiteResult(fn, transform(v))
	}
}

func binaryMath(fn string, compute func(a, b float64) float64) BuiltinFunc {
	return func(args []any, ctx *BuiltinCallContext) (any, error) {
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		a, err := asNumber(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		b, err := asNumber(fn, args[1], "argument")
		if err != nil {
			return nil, err
		}
		return finiteResult(fn, compute(a, b))
	}
}

func minMaxMath(fn string, pickMin bool) BuiltinFunc {
	return func(args []any, ctx *BuiltinCallContext) (any, error) {
		if len(args) == 0 {
			return nil, argError(fn, "expected at least 1 argument")
		}
		var values []float64
		if len(args) == 1 {
			if _, ok := args[0].([]any); ok {
				list, err := numberList(fn, args[0])
				if err != nil {
					return nil, err
				}
				values = list
			}
		}
		if values == nil {
			values = make([]float64, 0, len(args))
			for i, arg := range args {
				v, err := asNumber(fn, arg, "argument "+strconv.Itoa(i))
				if err != nil {
					return nil, err
				}
				values = append(values, v)
			}
		}
		if len(values) == 0 {
			return nil, argError(fn, "expected at least 1 number")
		}
		result := values[0]
		for _, v := range values[1:] {
			if pickMin {
				if v < result {
					result = v
				}
			} else if v > result {
				result = v
			}
		}
		return finiteResult(fn, result)
	}
}

func stringUnary(fn string, transform func(string) any) BuiltinFunc {
	return func(args []any, ctx *BuiltinCallContext) (any, error) {
		if err := expectArgs(fn, args, 1, 1); err != nil {
			return nil, err
		}
		v, err := asString(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		return transform(v), nil
	}
}

func stringPair(fn string, transform func(a, b string) any) BuiltinFunc {
	return func(args []any, ctx *BuiltinCallContext) (any, error) {
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		a, err := asString(fn, args[0], "argument 0")
		if err != nil {
			return nil, err
		}
		b, err := asString(fn, args[1], "argument 1")
		if err != nil {
			return nil, err
		}
		return transform(a, b), nil
	}
}

func arrayNumberAgg(fn, mode string) BuiltinFunc {
	return func(args []any, ctx *BuiltinCallContext) (any, error) {
		if err := expectArgs(fn, args, 1, 1); err != nil {
			return nil, err
		}
		numbers, err := numberList(fn, args[0])
		if err != nil {
			return nil, err
		}
		if mode == "sum" {
			total := 0.0
			for _, v := range numbers {
				total += v
			}
			return finiteResult(fn, total)
		}
		if len(numbers) == 0 {
			return nil, argError(fn, "cannot aggregate an empty list")
		}
		switch mode {
		case "min":
			result := numbers[0]
			for _, v := range numbers[1:] {
				if v < result {
					result = v
				}
			}
			return finiteResult(fn, result)
		case "max":
			result := numbers[0]
			for _, v := range numbers[1:] {
				if v > result {
					result = v
				}
			}
			return finiteResult(fn, result)
		default:
			total := 0.0
			for _, v := range numbers {
				total += v
			}
			return finiteResult(fn, total/float64(len(numbers)))
		}
	}
}

func arrayCount(fn string) BuiltinFunc {
	return func(args []any, ctx *BuiltinCallContext) (any, error) {
		if err := expectArgs(fn, args, 1, 1); err != nil {
			return nil, err
		}
		arr, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		return float64(len(arr)), nil
	}
}

func invokePredicate(fn string, ctx *BuiltinCallContext, lambda any, item any, index int, array []any) (bool, error) {
	result, err := ctx.InvokeLambda(lambda, LambdaBinding{
		Self:  item,
		Index: float64(index),
		ArgsOverrides: map[string]any{
			"array": array,
			"index": float64(index),
		},
	})
	if err != nil {
		return false, err
	}
	flag, ok := result.(bool)
	if !ok {
		return false, argError(fn, "predicate must return a boolean")
	}
	return flag, nil
}

// stableSortIndices returns indices sorted by comparator (stable, comparator < 0 means less).
func stableSortIndices(count int, compare func(i, j int) (int, error)) ([]int, error) {
	indices := make([]int, count)
	for i := range indices {
		indices[i] = i
	}
	var mergeSort func(arr []int) ([]int, error)
	mergeSort = func(arr []int) ([]int, error) {
		if len(arr) <= 1 {
			return arr, nil
		}
		mid := len(arr) / 2
		left, err := mergeSort(arr[:mid])
		if err != nil {
			return nil, err
		}
		right, err := mergeSort(arr[mid:])
		if err != nil {
			return nil, err
		}
		merged := make([]int, 0, len(left)+len(right))
		i, j := 0, 0
		for i < len(left) && j < len(right) {
			cmp, err := compare(left[i], right[j])
			if err != nil {
				return nil, err
			}
			if cmp <= 0 {
				merged = append(merged, left[i])
				i++
			} else {
				merged = append(merged, right[j])
				j++
			}
		}
		merged = append(merged, left[i:]...)
		merged = append(merged, right[j:]...)
		return merged, nil
	}
	return mergeSort(indices)
}

var (
	builtinEmailRe    = mustCompileJS(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)
	builtinURLRe      = mustCompileJS(`^[A-Za-z][A-Za-z0-9+.-]*://[^\s/$.?#][^\s]*$`)
	builtinUUIDRe     = mustCompileJS(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	builtinNumericRe  = regexp.MustCompile(`^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$`)
	builtinAlphaRe    = regexp.MustCompile(`^[A-Za-z]+$`)
	builtinAlphaNumRe = regexp.MustCompile(`^[A-Za-z0-9]+$`)
	builtinHexRe      = mustCompileJS(`^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$`)
	toNumberRe        = regexp.MustCompile(`^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$`)
	ipv4PartRe        = regexp.MustCompile(`^(0|[1-9]\d{0,2})$`)
	ipv6CharsRe       = regexp.MustCompile(`^[0-9A-Fa-f:]+$`)
	ipv6GroupRe       = regexp.MustCompile(`^[0-9A-Fa-f]{1,4}$`)
)

func isIPv4(text string) bool {
	parts := strings.Split(text, ".")
	if len(parts) != 4 {
		return false
	}
	for _, part := range parts {
		if !ipv4PartRe.MatchString(part) {
			return false
		}
		n, err := strconv.Atoi(part)
		if err != nil || n > 255 {
			return false
		}
	}
	return true
}

func isIPv6(text string) bool {
	if !strings.Contains(text, ":") {
		return false
	}
	if !ipv6CharsRe.MatchString(text) {
		return false
	}
	doubleColonCount := strings.Count(text, "::")
	if doubleColonCount > 1 {
		return false
	}
	groups := []string{}
	for _, group := range strings.Split(text, ":") {
		if len(group) > 0 {
			groups = append(groups, group)
		}
	}
	allValid := true
	for _, group := range groups {
		if !ipv6GroupRe.MatchString(group) {
			allValid = false
			break
		}
	}
	if doubleColonCount == 0 {
		return len(groups) == 8 && allValid
	}
	return len(groups) <= 7 && allValid
}

func builtinDateNow(args []any, ctx *BuiltinCallContext) (any, error) {
	if err := expectArgs("date.now", args, 0, 0); err != nil {
		return nil, err
	}
	value, err := ctx.NowIso()
	if err != nil {
		return nil, err
	}
	return value, nil
}

func builtinDateParse(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.parse"
	if err := expectArgs(fn, args, 1, 2); err != nil {
		return nil, err
	}
	tz := ""
	if len(args) == 2 {
		var err error
		tz, err = assertTimeZone(fn, args[1], "timezone")
		if err != nil {
			return nil, err
		}
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	return isoFromEpochMs(epoch), nil
}

func builtinDateFormat(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.format"
	if err := expectArgs(fn, args, 3, 4); err != nil {
		return nil, err
	}
	tz, err := assertTimeZone(fn, args[2], "timezone")
	if err != nil {
		return nil, err
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	pattern, err := asString(fn, args[1], "pattern")
	if err != nil {
		return nil, err
	}
	locale := defaultLocale(ctx)
	if len(args) == 4 {
		locale, err = assertLocale(fn, args[3], "locale")
		if err != nil {
			return nil, err
		}
	}
	return formatDatePattern(epoch, pattern, tz, locale, fn)
}

func builtinDateAddDuration(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.addDuration"
	if err := expectArgs(fn, args, 2, 3); err != nil {
		return nil, err
	}
	tz := "UTC"
	if len(args) == 3 {
		var err error
		tz, err = assertTimeZone(fn, args[2], "timezone")
		if err != nil {
			return nil, err
		}
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	duration, err := asString(fn, args[1], "duration")
	if err != nil {
		return nil, err
	}
	parts, err := parseDuration(fn, duration)
	if err != nil {
		return nil, err
	}
	loc, _ := loadTimeZone(tz)
	local := zonedPartsOf(epoch, loc)
	year := local.year + parts.years
	month := local.month + parts.months
	for month > 12 {
		month -= 12
		year++
	}
	for month < 1 {
		month += 12
		year--
	}
	day := local.day
	if dim := daysInMonth(year, month); day > dim {
		day = dim
	}
	day = day + parts.weeks*7 + parts.days
	calendarMs := zonedTimeToUtcMs(year, month, day, local.hour, local.minute, local.second, msOfEpoch(epoch), loc)
	timeMs := int64(((parts.hours*60+parts.minutes)*60 + parts.seconds) * 1000)
	result := calendarMs + timeMs
	if !isValidDateMs(result) {
		return nil, argError(fn, "result is outside the representable date range")
	}
	return isoFromEpochMs(result), nil
}

func builtinDateDiff(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.diff"
	if err := expectArgs(fn, args, 3, 4); err != nil {
		return nil, err
	}
	tz := "UTC"
	if len(args) == 4 {
		var err error
		tz, err = assertTimeZone(fn, args[3], "timezone")
		if err != nil {
			return nil, err
		}
	}
	a, err := parseDateArg(fn, args[0], "a", tz)
	if err != nil {
		return nil, err
	}
	b, err := parseDateArg(fn, args[1], "b", tz)
	if err != nil {
		return nil, err
	}
	unit, err := asString(fn, args[2], "unit")
	if err != nil {
		return nil, err
	}
	if unit == "months" || unit == "years" {
		loc, _ := loadTimeZone(tz)
		pa := zonedPartsOf(a, loc)
		pb := zonedPartsOf(b, loc)
		if unit == "years" {
			return float64(int64(pa.year - pb.year)), nil
		}
		return float64(int64((pa.year-pb.year)*12 + (pa.month - pb.month))), nil
	}
	diffMs := a - b
	unitMs := map[string]int64{
		"milliseconds": 1,
		"ms":           1,
		"seconds":      1000,
		"minutes":      60000,
		"hours":        3600000,
		"days":         86400000,
		"weeks":        604800000,
	}
	factor, ok := unitMs[unit]
	if !ok {
		return nil, argError(fn, "unknown unit '"+unit+"'")
	}
	return float64(diffMs / factor), nil
}

func builtinDateStartOfDay(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.startOfDay"
	if err := expectArgs(fn, args, 2, 2); err != nil {
		return nil, err
	}
	tz, err := assertTimeZone(fn, args[1], "timezone")
	if err != nil {
		return nil, err
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	loc, _ := loadTimeZone(tz)
	parts := zonedPartsOf(epoch, loc)
	return isoFromEpochMs(zonedTimeToUtcMs(parts.year, parts.month, parts.day, 0, 0, 0, 0, loc)), nil
}

func builtinDateEndOfDay(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.endOfDay"
	if err := expectArgs(fn, args, 2, 2); err != nil {
		return nil, err
	}
	tz, err := assertTimeZone(fn, args[1], "timezone")
	if err != nil {
		return nil, err
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	loc, _ := loadTimeZone(tz)
	parts := zonedPartsOf(epoch, loc)
	next := zonedTimeToUtcMs(parts.year, parts.month, parts.day+1, 0, 0, 0, 0, loc)
	return isoFromEpochMs(next - 1), nil
}

func builtinDateStartOfMonth(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.startOfMonth"
	if err := expectArgs(fn, args, 2, 2); err != nil {
		return nil, err
	}
	tz, err := assertTimeZone(fn, args[1], "timezone")
	if err != nil {
		return nil, err
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	loc, _ := loadTimeZone(tz)
	parts := zonedPartsOf(epoch, loc)
	return isoFromEpochMs(zonedTimeToUtcMs(parts.year, parts.month, 1, 0, 0, 0, 0, loc)), nil
}

func builtinDateEndOfMonth(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.endOfMonth"
	if err := expectArgs(fn, args, 2, 2); err != nil {
		return nil, err
	}
	tz, err := assertTimeZone(fn, args[1], "timezone")
	if err != nil {
		return nil, err
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	loc, _ := loadTimeZone(tz)
	parts := zonedPartsOf(epoch, loc)
	return isoFromEpochMs(zonedTimeToUtcMs(parts.year, parts.month, daysInMonth(parts.year, parts.month), 23, 59, 59, 999, loc)), nil
}

func builtinDateIsWeekend(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.isWeekend"
	if err := expectArgs(fn, args, 2, 2); err != nil {
		return nil, err
	}
	tz, err := assertTimeZone(fn, args[1], "timezone")
	if err != nil {
		return nil, err
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	loc, _ := loadTimeZone(tz)
	weekday := time.UnixMilli(epoch).In(loc).Weekday()
	return weekday == time.Saturday || weekday == time.Sunday, nil
}

func builtinDateIsBefore(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.isBefore"
	if err := expectArgs(fn, args, 2, 3); err != nil {
		return nil, err
	}
	tz := "UTC"
	if len(args) == 3 {
		var err error
		tz, err = assertTimeZone(fn, args[2], "timezone")
		if err != nil {
			return nil, err
		}
	}
	a, err := parseDateArg(fn, args[0], "a", tz)
	if err != nil {
		return nil, err
	}
	b, err := parseDateArg(fn, args[1], "b", tz)
	if err != nil {
		return nil, err
	}
	return a < b, nil
}

func builtinDateIsAfter(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.isAfter"
	if err := expectArgs(fn, args, 2, 3); err != nil {
		return nil, err
	}
	tz := "UTC"
	if len(args) == 3 {
		var err error
		tz, err = assertTimeZone(fn, args[2], "timezone")
		if err != nil {
			return nil, err
		}
	}
	a, err := parseDateArg(fn, args[0], "a", tz)
	if err != nil {
		return nil, err
	}
	b, err := parseDateArg(fn, args[1], "b", tz)
	if err != nil {
		return nil, err
	}
	return a > b, nil
}

func builtinDateDaysInMonth(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.daysInMonth"
	if err := expectArgs(fn, args, 2, 2); err != nil {
		return nil, err
	}
	yearVal, err := asNumber(fn, args[0], "year")
	if err != nil {
		return nil, err
	}
	var monthVal float64
	if monthStr, ok := args[1].(string); ok && regexp.MustCompile(`^\d+$`).MatchString(monthStr) {
		monthVal, _ = strconv.ParseFloat(monthStr, 64)
	} else {
		monthVal, err = asNumber(fn, args[1], "month")
		if err != nil {
			return nil, err
		}
	}
	if yearVal != math.Trunc(yearVal) {
		return nil, argError(fn, "year must be an integer")
	}
	if monthVal != math.Trunc(monthVal) || monthVal < 1 || monthVal > 12 {
		return nil, argError(fn, "month must be 1..12")
	}
	return float64(daysInMonth(int(yearVal), int(monthVal))), nil
}

func builtinDateIsLeapYear(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.isLeapYear"
	if err := expectArgs(fn, args, 1, 1); err != nil {
		return nil, err
	}
	yearVal, err := asNumber(fn, args[0], "year")
	if err != nil {
		return nil, err
	}
	if yearVal != math.Trunc(yearVal) {
		return nil, argError(fn, "year must be an integer")
	}
	return isLeapYear(int(yearVal)), nil
}

func builtinDateToISO(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.toISO"
	if err := expectArgs(fn, args, 1, 2); err != nil {
		return nil, err
	}
	tz := ""
	if len(args) == 2 {
		var err error
		tz, err = assertTimeZone(fn, args[1], "timezone")
		if err != nil {
			return nil, err
		}
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	return isoFromEpochMs(epoch), nil
}

func builtinDateFromISO(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.fromISO"
	if err := expectArgs(fn, args, 1, 1); err != nil {
		return nil, err
	}
	epoch, err := parseDateArg(fn, args[0], "date", "")
	if err != nil {
		return nil, err
	}
	return isoFromEpochMs(epoch), nil
}

func builtinDateToUnix(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.toUnix"
	if err := expectArgs(fn, args, 1, 2); err != nil {
		return nil, err
	}
	tz := ""
	if len(args) == 2 {
		var err error
		tz, err = assertTimeZone(fn, args[1], "timezone")
		if err != nil {
			return nil, err
		}
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	return math.Floor(float64(epoch) / 1000), nil
}

func builtinDateFromUnix(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "date.fromUnix"
	if err := expectArgs(fn, args, 1, 2); err != nil {
		return nil, err
	}
	seconds, err := asNumber(fn, args[0], "seconds")
	if err != nil {
		return nil, err
	}
	if len(args) == 2 {
		if _, err := assertTimeZone(fn, args[1], "timezone"); err != nil {
			return nil, err
		}
	}
	msFloat := seconds * 1000
	if math.IsNaN(msFloat) || math.IsInf(msFloat, 0) || math.Abs(math.Trunc(msFloat)) > maxDateMs {
		return nil, argError(fn, "seconds is outside the representable date range")
	}
	epoch := int64(math.Trunc(msFloat))
	return isoFromEpochMs(epoch), nil
}

func builtinFormatNumber(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "format.number"
	if err := expectArgs(fn, args, 1, 3); err != nil {
		return nil, err
	}
	value, err := asNumber(fn, args[0], "value")
	if err != nil {
		return nil, err
	}
	hasDecimals := false
	decimals := 0
	locale := defaultLocale(ctx)
	if len(args) >= 2 {
		switch v := args[1].(type) {
		case string:
			locale = v
		default:
			if n, ok := isNumber(v); ok {
				hasDecimals = true
				decimals = int(n)
				if n != math.Trunc(n) {
					return nil, argError(fn, "decimals must be an integer 0..20")
				}
			} else {
				return nil, argError(fn, "second argument must be decimals (number) or locale (string)")
			}
		}
	}
	if len(args) == 3 {
		text, ok := args[2].(string)
		if !ok {
			return nil, argError(fn, "third argument must be locale (string)")
		}
		locale = text
	}
	if hasDecimals && (decimals < 0 || decimals > 20) {
		return nil, argError(fn, "decimals must be an integer 0..20")
	}
	if !isValidLocale(locale) {
		return nil, argError(fn, "invalid locale '"+locale+"'")
	}
	return intlNumberFormat(value, hasDecimals, decimals, locale)
}

func formatBytesValue(value float64) string {
	units := []string{"B", "KB", "MB", "GB", "TB"}
	if value == 0 {
		return "0 B"
	}
	sign := ""
	if value < 0 {
		sign = "-"
	}
	scaled := math.Abs(value)
	unitIndex := 0
	for scaled >= 1024 && unitIndex < len(units)-1 {
		scaled /= 1024
		unitIndex++
	}
	rounded := jsRound(scaled*10) / 10
	if rounded >= 1024 && unitIndex < len(units)-1 {
		scaled /= 1024
		unitIndex++
		rounded = jsRound(scaled*10) / 10
	}
	var text string
	if rounded == math.Trunc(rounded) {
		text = FormatJSNumber(rounded)
	} else {
		text = strconv.FormatFloat(rounded, 'f', 1, 64)
	}
	return sign + text + " " + units[unitIndex]
}

func builtinFormatBytes(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "format.bytes"
	if err := expectArgs(fn, args, 1, 1); err != nil {
		return nil, err
	}
	value, err := asNumber(fn, args[0], "value")
	if err != nil {
		return nil, err
	}
	return formatBytesValue(value), nil
}

func builtinFormatPercent(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "format.percent"
	if err := expectArgs(fn, args, 1, 2); err != nil {
		return nil, err
	}
	value, err := asNumber(fn, args[0], "value")
	if err != nil {
		return nil, err
	}
	locale := defaultLocale(ctx)
	if len(args) == 2 {
		locale, err = asString(fn, args[1], "locale")
		if err != nil {
			return nil, err
		}
	}
	return intlPercentFormat(value, locale)
}

func builtinFormatDate(args []any, ctx *BuiltinCallContext) (any, error) {
	fn := "format.date"
	if err := expectArgs(fn, args, 3, 4); err != nil {
		return nil, err
	}
	tz, err := assertTimeZone(fn, args[2], "timezone")
	if err != nil {
		return nil, err
	}
	epoch, err := parseDateArg(fn, args[0], "date", tz)
	if err != nil {
		return nil, err
	}
	pattern, err := asString(fn, args[1], "pattern")
	if err != nil {
		return nil, err
	}
	locale := defaultLocale(ctx)
	if len(args) == 4 {
		locale, err = assertLocale(fn, args[3], "locale")
		if err != nil {
			return nil, err
		}
	}
	return formatDatePattern(epoch, pattern, tz, locale, fn)
}

var builtinImplementations = map[string]BuiltinFunc{
	"math.abs":   unaryMath("math.abs", math.Abs),
	"math.ceil":  unaryMath("math.ceil", math.Ceil),
	"math.floor": unaryMath("math.floor", math.Floor),
	"math.round": unaryMath("math.round", jsRound),
	"math.sqrt":  unaryMath("math.sqrt", math.Sqrt),
	"math.sign":  unaryMath("math.sign", jsSign),
	"math.min":   minMaxMath("math.min", true),
	"math.max":   minMaxMath("math.max", false),
	"math.pow":   binaryMath("math.pow", math.Pow),
	"math.mod": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "math.mod"
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		a, err := asNumber(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		b, err := asNumber(fn, args[1], "argument")
		if err != nil {
			return nil, err
		}
		if b == 0 {
			return nil, argError(fn, "divisor must not be zero")
		}
		return finiteResult(fn, math.Mod(a, b))
	},
	"math.clamp": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "math.clamp"
		if err := expectArgs(fn, args, 3, 3); err != nil {
			return nil, err
		}
		value, err := asNumber(fn, args[0], "value")
		if err != nil {
			return nil, err
		}
		minVal, err := asNumber(fn, args[1], "min")
		if err != nil {
			return nil, err
		}
		maxVal, err := asNumber(fn, args[2], "max")
		if err != nil {
			return nil, err
		}
		if minVal > maxVal {
			return nil, argError(fn, "min must be <= max")
		}
		if value < minVal {
			value = minVal
		}
		if value > maxVal {
			value = maxVal
		}
		return value, nil
	},
	"string.concat": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "string.concat"
		var b strings.Builder
		for i, arg := range args {
			text, err := asString(fn, arg, "argument "+strconv.Itoa(i))
			if err != nil {
				return nil, err
			}
			b.WriteString(text)
		}
		return b.String(), nil
	},
	"string.upper": stringUnary("string.upper", func(s string) any { return jsToUpper(s) }),
	"string.lower": stringUnary("string.lower", func(s string) any { return jsToLower(s) }),
	"string.trim":  stringUnary("string.trim", func(s string) any { return jsTrim(s) }),
	"string.length": stringUnary("string.length", func(s string) any {
		return float64(UTF16Len(s))
	}),
	"string.split": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "string.split"
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		text, err := asString(fn, args[0], "argument 0")
		if err != nil {
			return nil, err
		}
		separator, err := asString(fn, args[1], "separator")
		if err != nil {
			return nil, err
		}
		var parts []string
		if separator == "" {
			for _, r := range text {
				parts = append(parts, string(r))
			}
		} else {
			parts = strings.Split(text, separator)
		}
		out := make([]any, len(parts))
		for i, part := range parts {
			out[i] = part
		}
		return out, nil
	},
	"string.contains":   stringPair("string.contains", func(a, b string) any { return strings.Contains(a, b) }),
	"string.startsWith": stringPair("string.startsWith", func(a, b string) any { return strings.HasPrefix(a, b) }),
	"string.endsWith":   stringPair("string.endsWith", func(a, b string) any { return strings.HasSuffix(a, b) }),
	"string.substring": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "string.substring"
		if err := expectArgs(fn, args, 2, 3); err != nil {
			return nil, err
		}
		text, err := asString(fn, args[0], "argument 0")
		if err != nil {
			return nil, err
		}
		start, err := asNumber(fn, args[1], "start")
		if err != nil {
			return nil, err
		}
		if len(args) == 3 {
			end, err := asNumber(fn, args[2], "end")
			if err != nil {
				return nil, err
			}
			return jsSubstring(text, start, end), nil
		}
		return jsSubstring(text, start, float64(UTF16Len(text))), nil
	},
	"string.replace": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "string.replace"
		if err := expectArgs(fn, args, 3, 3); err != nil {
			return nil, err
		}
		text, err := asString(fn, args[0], "argument 0")
		if err != nil {
			return nil, err
		}
		search, err := asString(fn, args[1], "search")
		if err != nil {
			return nil, err
		}
		replacement, err := asString(fn, args[2], "replacement")
		if err != nil {
			return nil, err
		}
		return strings.Replace(text, search, replacement, 1), nil
	},
	"string.padLeft": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "string.padLeft"
		if err := expectArgs(fn, args, 2, 3); err != nil {
			return nil, err
		}
		text, err := asString(fn, args[0], "argument 0")
		if err != nil {
			return nil, err
		}
		length, err := asNumber(fn, args[1], "length")
		if err != nil {
			return nil, err
		}
		pad := " "
		if len(args) == 3 {
			pad, err = asString(fn, args[2], "pad")
			if err != nil {
				return nil, err
			}
		}
		return jsPadStart(text, jsToLength(length), pad), nil
	},
	"string.padRight": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "string.padRight"
		if err := expectArgs(fn, args, 2, 3); err != nil {
			return nil, err
		}
		text, err := asString(fn, args[0], "argument 0")
		if err != nil {
			return nil, err
		}
		length, err := asNumber(fn, args[1], "length")
		if err != nil {
			return nil, err
		}
		pad := " "
		if len(args) == 3 {
			pad, err = asString(fn, args[2], "pad")
			if err != nil {
				return nil, err
			}
		}
		return jsPadEnd(text, jsToLength(length), pad), nil
	},
	"string.slugify": stringUnary("string.slugify", func(s string) any { return slugifyText(s) }),

	"array.from": func(args []any, ctx *BuiltinCallContext) (any, error) {
		out := make([]any, len(args))
		copy(out, args)
		return out, nil
	},
	"array.sum":   arrayNumberAgg("array.sum", "sum"),
	"array.count": arrayCount("array.count"),
	"array.min":   arrayNumberAgg("array.min", "min"),
	"array.max":   arrayNumberAgg("array.max", "max"),
	"array.avg":   arrayNumberAgg("array.avg", "avg"),
	"array.includes": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.includes"
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		arr, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		for _, item := range arr {
			if DeepEqual(item, args[1]) {
				return true, nil
			}
		}
		return false, nil
	},
	"array.length": arrayCount("array.length"),
	"array.find": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.find"
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		arr, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		if err := ctx.ValidateLambda(args[1]); err != nil {
			return nil, err
		}
		for i, item := range arr {
			matched, err := invokePredicate(fn, ctx, args[1], item, i, arr)
			if err != nil {
				return nil, err
			}
			if matched {
				return item, nil
			}
		}
		return nil, nil
	},
	"array.filter": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.filter"
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		arr, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		if err := ctx.ValidateLambda(args[1]); err != nil {
			return nil, err
		}
		out := []any{}
		for i, item := range arr {
			matched, err := invokePredicate(fn, ctx, args[1], item, i, arr)
			if err != nil {
				return nil, err
			}
			if matched {
				out = append(out, item)
			}
		}
		return out, nil
	},
	"array.map": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.map"
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		arr, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		if err := ctx.ValidateLambda(args[1]); err != nil {
			return nil, err
		}
		out := make([]any, 0, len(arr))
		for i, item := range arr {
			mapped, err := ctx.InvokeLambda(args[1], LambdaBinding{
				Self:  item,
				Index: float64(i),
				ArgsOverrides: map[string]any{
					"array": arr,
					"index": float64(i),
				},
			})
			if err != nil {
				return nil, err
			}
			out = append(out, mapped)
		}
		return out, nil
	},
	"array.reduce": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.reduce"
		if err := expectArgs(fn, args, 3, 3); err != nil {
			return nil, err
		}
		arr, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		if err := ctx.ValidateLambda(args[1]); err != nil {
			return nil, err
		}
		accumulator := args[2]
		for i, item := range arr {
			accumulator, err = ctx.InvokeLambda(args[1], LambdaBinding{
				Self:  item,
				Index: float64(i),
				ArgsOverrides: map[string]any{
					"acc": accumulator,
				},
			})
			if err != nil {
				return nil, err
			}
		}
		return accumulator, nil
	},
	"array.sort": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.sort"
		if err := expectArgs(fn, args, 1, 2); err != nil {
			return nil, err
		}
		input, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		if len(args) == 2 {
			if err := ctx.ValidateLambda(args[1]); err != nil {
				return nil, err
			}
			lambda := args[1]
			indices, err := stableSortIndices(len(input), func(i, j int) (int, error) {
				result, err := ctx.InvokeLambda(lambda, LambdaBinding{
					Self:  input[i],
					Index: float64(i),
					ArgsOverrides: map[string]any{
						"other": input[j],
					},
				})
				if err != nil {
					return 0, err
				}
				n, ok := isNumber(result)
				if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
					return 0, argError(fn, "comparator must return a finite number")
				}
				if n < 0 {
					return -1, nil
				}
				if n > 0 {
					return 1, nil
				}
				return 0, nil
			})
			if err != nil {
				return nil, err
			}
			out := make([]any, len(indices))
			for i, idx := range indices {
				out[i] = input[idx]
			}
			return out, nil
		}
		allNumbers := true
		for _, item := range input {
			if _, ok := isNumber(item); !ok {
				allNumbers = false
				break
			}
		}
		indices, err := stableSortIndices(len(input), func(i, j int) (int, error) {
			if allNumbers {
				a, _ := isNumber(input[i])
				b, _ := isNumber(input[j])
				if a == b {
					if i < j {
						return -1, nil
					}
					return 1, nil
				}
				if a < b {
					return -1, nil
				}
				return 1, nil
			}
			a := JSString(input[i])
			b := JSString(input[j])
			if a == b {
				if i < j {
					return -1, nil
				}
				return 1, nil
			}
			return CompareUTF16(a, b), nil
		})
		if err != nil {
			return nil, err
		}
		out := make([]any, len(indices))
		for i, idx := range indices {
			out[i] = input[idx]
		}
		return out, nil
	},
	"array.slice": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.slice"
		if err := expectArgs(fn, args, 2, 3); err != nil {
			return nil, err
		}
		arr, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		start, err := asNumber(fn, args[1], "start")
		if err != nil {
			return nil, err
		}
		if len(args) == 3 {
			end, err := asNumber(fn, args[2], "end")
			if err != nil {
				return nil, err
			}
			return jsArraySlice(arr, start, end), nil
		}
		return jsSliceWithLengthEnd(arr, start), nil
	},
	"array.compact": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.compact"
		if err := expectArgs(fn, args, 1, 1); err != nil {
			return nil, err
		}
		arr, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		out := []any{}
		for _, item := range arr {
			if jsTruthy(item) {
				out = append(out, item)
			}
		}
		return out, nil
	},
	"array.append": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.append"
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		arr, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		out := make([]any, 0, len(arr)+1)
		out = append(out, arr...)
		out = append(out, args[1])
		return out, nil
	},
	"array.removeAt": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.removeAt"
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		arr, err := asArray(fn, args[0], "argument")
		if err != nil {
			return nil, err
		}
		indexVal, err := asNumber(fn, args[1], "index")
		if err != nil {
			return nil, err
		}
		if indexVal != math.Trunc(indexVal) {
			return nil, argError(fn, "index must be an integer")
		}
		index := int(indexVal)
		if index < 0 || index >= len(arr) {
			out := make([]any, len(arr))
			copy(out, arr)
			return out, nil
		}
		out := make([]any, 0, len(arr)-1)
		out = append(out, arr[:index]...)
		out = append(out, arr[index+1:]...)
		return out, nil
	},
	"array.concat": func(args []any, ctx *BuiltinCallContext) (any, error) {
		fn := "array.concat"
		if err := expectArgs(fn, args, 2, 2); err != nil {
			return nil, err
		}
		left, err := asArray(fn, args[0], "argument 0")
		if err != nil {
			return nil, err
		}
		right, err := asArray(fn, args[1], "argument 1")
		if err != nil {
			return nil, err
		}
		out := make([]any, 0, len(left)+len(right))
		out = append(out, left...)
		out = append(out, right...)
		return out, nil
	},
	"types.isNull": func(args []any, ctx *BuiltinCallContext) (any, error) {
		if err := expectArgs("types.isNull", args, 1, 1); err != nil {
			return nil, err
		}
		return args[0] == nil, nil
	},
	"types.toNumber": func(args []any, ctx *BuiltinCallContext) (any, error) {
		if err := expectArgs("types.toNumber", args, 1, 1); err != nil {
			return nil, err
		}
		value := args[0]
		if n, ok := isNumber(value); ok {
			if math.IsNaN(n) || math.IsInf(n, 0) {
				return nil, nil
			}
			return n, nil
		}
		text, ok := value.(string)
		if !ok {
			return nil, nil
		}
		text = jsTrim(text)
		if !toNumberRe.MatchString(text) {
			return nil, nil
		}
		parsed, err := strconv.ParseFloat(text, 64)
		if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) {
			return nil, nil
		}
		return parsed, nil
	},
	"i18n.t": runI18nT,
	"object.get": func(args []any, ctx *BuiltinCallContext) (any, error) {
		return RunObjectGet(args)
	},

	"date.now":          builtinDateNow,
	"date.parse":        builtinDateParse,
	"date.format":       builtinDateFormat,
	"date.addDuration":  builtinDateAddDuration,
	"date.diff":         builtinDateDiff,
	"date.startOfDay":   builtinDateStartOfDay,
	"date.endOfDay":     builtinDateEndOfDay,
	"date.startOfMonth": builtinDateStartOfMonth,
	"date.endOfMonth":   builtinDateEndOfMonth,
	"date.isWeekend":    builtinDateIsWeekend,
	"date.isBefore":     builtinDateIsBefore,
	"date.isAfter":      builtinDateIsAfter,
	"date.daysInMonth":  builtinDateDaysInMonth,
	"date.isLeapYear":   builtinDateIsLeapYear,
	"date.toISO":        builtinDateToISO,
	"date.fromISO":      builtinDateFromISO,
	"date.toUnix":       builtinDateToUnix,
	"date.fromUnix":     builtinDateFromUnix,

	"format.number":  builtinFormatNumber,
	"format.bytes":   builtinFormatBytes,
	"format.percent": builtinFormatPercent,
	"format.date":    builtinFormatDate,

	"validate.isEmail":    stringUnary("validate.isEmail", func(s string) any { return builtinEmailRe.MatchString(s) }),
	"validate.isURL":      stringUnary("validate.isURL", func(s string) any { return builtinURLRe.MatchString(s) }),
	"validate.isUUID":     stringUnary("validate.isUUID", func(s string) any { return builtinUUIDRe.MatchString(s) }),
	"validate.isIP":       stringUnary("validate.isIP", func(s string) any { return isIPv4(s) || isIPv6(s) }),
	"validate.isNumeric":  stringUnary("validate.isNumeric", func(s string) any { return builtinNumericRe.MatchString(s) }),
	"validate.isAlpha":    stringUnary("validate.isAlpha", func(s string) any { return builtinAlphaRe.MatchString(s) }),
	"validate.isAlphaNum": stringUnary("validate.isAlphaNum", func(s string) any { return builtinAlphaNumRe.MatchString(s) }),
	"validate.isHexColor": stringUnary("validate.isHexColor", func(s string) any { return builtinHexRe.MatchString(s) }),
}

func jsToLength(v float64) int {
	if math.IsNaN(v) || v <= 0 {
		return 0
	}
	v = math.Floor(v)
	if v > float64(maxSafeInteger) {
		return int(maxSafeInteger)
	}
	return int(v)
}

// GetBuiltinImplementation returns the Go implementation for a builtin name.
func GetBuiltinImplementation(name string) BuiltinFunc {
	if fn, ok := builtinImplementations[name]; ok {
		return fn
	}
	return nil
}
