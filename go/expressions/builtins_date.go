package expressions

import (
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"
)

const maxDateMs = 8640000000000000.0

var isoDateRe = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?([Zz]|[+-]\d{2}:?\d{2})?$`)

type isoComponents struct {
	year      int
	month     int
	day       int
	hour      int
	minute    int
	second    int
	ms        int
	offsetMs  int64
	hasOffset bool
}

func isLeapYear(year int) bool {
	return (year%4 == 0 && year%100 != 0) || year%400 == 0
}

func daysInMonth(year, month int) int {
	table := [12]int{31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31}
	if month == 2 && isLeapYear(year) {
		return 29
	}
	if month < 1 || month > 12 {
		return 0
	}
	return table[month-1]
}

func utcMsFromParts(year, month, day, hour, minute, second, ms int) int64 {
	t := time.Date(year, time.Month(month), day, hour, minute, second, ms*1_000_000, time.UTC)
	return t.UnixMilli()
}

func msOfEpoch(epochMs int64) int {
	ms := epochMs % 1000
	if ms < 0 {
		ms += 1000
	}
	return int(ms)
}

func loadTimeZone(tz string) (*time.Location, bool) {
	switch tz {
	case "UTC", "utc", "GMT", "Etc/UTC", "Etc/GMT":
		return time.UTC, true
	}
	if tz == "" || tz == "Local" {
		return nil, false
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		return nil, false
	}
	return loc, true
}

type zonedPartsValue struct {
	year, month, day, hour, minute, second int
}

func zonedPartsOf(epochMs int64, loc *time.Location) zonedPartsValue {
	t := time.UnixMilli(epochMs).In(loc)
	return zonedPartsValue{
		year:   t.Year(),
		month:  int(t.Month()),
		day:    t.Day(),
		hour:   t.Hour(),
		minute: t.Minute(),
		second: t.Second(),
	}
}

func zonedOffsetMs(epochMs int64, loc *time.Location) int64 {
	parts := zonedPartsOf(epochMs, loc)
	localAsUtc := utcMsFromParts(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second, msOfEpoch(epochMs))
	return localAsUtc - epochMs
}

func zonedTimeToUtcMs(year, month, day, hour, minute, second, ms int, loc *time.Location) int64 {
	guess := utcMsFromParts(year, month, day, hour, minute, second, ms)
	epoch := guess - zonedOffsetMs(guess, loc)
	for i := 0; i < 2; i++ {
		next := guess - zonedOffsetMs(epoch, loc)
		if next == epoch {
			break
		}
		epoch = next
	}
	return epoch
}

func parseIsoComponents(fn, raw, label string) (*isoComponents, error) {
	match := isoDateRe.FindStringSubmatch(raw)
	if match == nil {
		return nil, argError(fn, label+" is not a valid ISO-8601 date: "+raw)
	}
	year, _ := strconv.Atoi(match[1])
	month, _ := strconv.Atoi(match[2])
	day, _ := strconv.Atoi(match[3])
	hour := 0
	if match[4] != "" {
		hour, _ = strconv.Atoi(match[4])
	}
	minute := 0
	if match[5] != "" {
		minute, _ = strconv.Atoi(match[5])
	}
	second := 0
	if match[6] != "" {
		second, _ = strconv.Atoi(match[6])
	}
	fraction := match[7]
	ms := 0
	if len(fraction) > 0 {
		padded := fraction + strings.Repeat("0", 3)
		ms, _ = strconv.Atoi(padded[:3])
	}
	if month < 1 || month > 12 {
		return nil, argError(fn, label+" has invalid month: "+raw)
	}
	if day < 1 || day > daysInMonth(year, month) {
		return nil, argError(fn, label+" has invalid day: "+raw)
	}
	if hour > 23 || minute > 59 || second > 59 {
		return nil, argError(fn, label+" has invalid time: "+raw)
	}
	out := &isoComponents{year: year, month: month, day: day, hour: hour, minute: minute, second: second, ms: ms}
	zone := match[8]
	if zone != "" {
		if zone == "Z" || zone == "z" {
			out.offsetMs = 0
			out.hasOffset = true
		} else {
			sign := int64(1)
			if strings.HasPrefix(zone, "-") {
				sign = -1
			}
			digits := strings.Replace(zone[1:], ":", "", 1)
			offsetHours, _ := strconv.Atoi(digits[:2])
			offsetMinutes, _ := strconv.Atoi(digits[2:4])
			if offsetHours > 23 || offsetMinutes > 59 {
				return nil, argError(fn, label+" has invalid offset: "+raw)
			}
			out.offsetMs = sign * int64(offsetHours*60+offsetMinutes) * 60000
			out.hasOffset = true
		}
	}
	return out, nil
}

func parseDateArg(fn string, value any, label string, tz string) (int64, error) {
	raw, err := asString(fn, value, label)
	if err != nil {
		return 0, err
	}
	components, err := parseIsoComponents(fn, raw, label)
	if err != nil {
		return 0, err
	}
	if components.hasOffset {
		return utcMsFromParts(components.year, components.month, components.day, components.hour, components.minute, components.second, components.ms) - components.offsetMs, nil
	}
	loc, ok := loadTimeZone(tz)
	if !ok {
		return 0, argError(fn, "invalid timezone '"+tz+"'")
	}
	return zonedTimeToUtcMs(components.year, components.month, components.day, components.hour, components.minute, components.second, components.ms, loc), nil
}

func formatYear(year int) string {
	if year >= 0 && year <= 9999 {
		return padLeftZeros(strconv.Itoa(year), 4)
	}
	sign := "+"
	abs := year
	if year < 0 {
		sign = "-"
		abs = -year
	}
	return sign + padLeftZeros(strconv.Itoa(abs), 6)
}

// isoFromEpochMs mirrors Date.prototype.toISOString.
func isoFromEpochMs(epoch int64) string {
	t := time.UnixMilli(epoch).UTC()
	ms := epoch % 1000
	if ms < 0 {
		ms += 1000
	}
	return formatYear(t.Year()) + "-" + padLeftZeros(strconv.Itoa(int(t.Month())), 2) + "-" + padLeftZeros(strconv.Itoa(t.Day()), 2) +
		"T" + padLeftZeros(strconv.Itoa(t.Hour()), 2) + ":" + padLeftZeros(strconv.Itoa(t.Minute()), 2) + ":" + padLeftZeros(strconv.Itoa(t.Second()), 2) +
		"." + padLeftZeros(strconv.Itoa(int(ms)), 3) + "Z"
}

func isValidDateMs(epoch int64) bool {
	return math.Abs(float64(epoch)) <= maxDateMs
}

func monthName(locale string, month int, long bool) string {
	names := englishMonthsLong
	if !long {
		names = englishMonthsShort
	}
	if strings.HasPrefix(strings.ToLower(NormalizeLocale(locale)), "de") {
		if long {
			names = germanMonthsLong
		} else {
			names = germanMonthsShort
		}
	} else if strings.HasPrefix(strings.ToLower(NormalizeLocale(locale)), "fr") {
		if long {
			names = frenchMonthsLong
		} else {
			names = frenchMonthsShort
		}
	} else if strings.HasPrefix(strings.ToLower(NormalizeLocale(locale)), "es") {
		if long {
			names = spanishMonthsLong
		} else {
			names = spanishMonthsShort
		}
	} else if strings.HasPrefix(strings.ToLower(NormalizeLocale(locale)), "id") {
		if long {
			names = indonesianMonthsLong
		} else {
			names = indonesianMonthsShort
		}
	}
	if month < 1 || month > 12 {
		return ""
	}
	return names[month-1]
}

func weekdayName(locale string, weekday time.Weekday, long bool) string {
	names := englishWeekdaysLong
	if !long {
		names = englishWeekdaysShort
	}
	lower := strings.ToLower(NormalizeLocale(locale))
	if strings.HasPrefix(lower, "de") {
		if long {
			names = germanWeekdaysLong
		} else {
			names = germanWeekdaysShort
		}
	} else if strings.HasPrefix(lower, "fr") {
		if long {
			names = frenchWeekdaysLong
		} else {
			names = frenchWeekdaysShort
		}
	} else if strings.HasPrefix(lower, "es") {
		if long {
			names = spanishWeekdaysLong
		} else {
			names = spanishWeekdaysShort
		}
	} else if strings.HasPrefix(lower, "id") {
		if long {
			names = indonesianWeekdaysLong
		} else {
			names = indonesianWeekdaysShort
		}
	}
	return names[int(weekday)]
}

var englishMonthsLong = []string{"January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"}
var englishMonthsShort = []string{"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"}
var germanMonthsLong = []string{"Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"}
var germanMonthsShort = []string{"Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."}
var frenchMonthsLong = []string{"janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"}
var frenchMonthsShort = []string{"janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."}
var spanishMonthsLong = []string{"enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"}
var spanishMonthsShort = []string{"ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"}
var indonesianMonthsLong = []string{"Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"}
var indonesianMonthsShort = []string{"Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"}

var englishWeekdaysLong = []string{"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"}
var englishWeekdaysShort = []string{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}
var germanWeekdaysLong = []string{"Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"}
var germanWeekdaysShort = []string{"So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"}
var frenchWeekdaysLong = []string{"dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"}
var frenchWeekdaysShort = []string{"dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."}
var spanishWeekdaysLong = []string{"domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"}
var spanishWeekdaysShort = []string{"dom", "lun", "mar", "mié", "jue", "vie", "sáb"}
var indonesianWeekdaysLong = []string{"Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"}
var indonesianWeekdaysShort = []string{"Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"}

var formatTokenOrder = []string{"MMMM", "MMM", "EEEE", "EEE", "SSS", "yyyy", "yy", "MM", "M", "dd", "d", "HH", "H", "mm", "m", "ss", "s"}

func formatDatePattern(epochMs int64, pattern, tz, locale, fn string) (string, error) {
	loc, ok := loadTimeZone(tz)
	if !ok {
		return "", argError(fn, "invalid timezone '"+tz+"'")
	}
	parts := zonedPartsOf(epochMs, loc)
	needsNames := strings.Contains(pattern, "MMMM") || strings.Contains(pattern, "MMM") || strings.Contains(pattern, "EEEE") || strings.Contains(pattern, "EEE")
	monthLong := ""
	monthShort := ""
	weekdayLong := ""
	weekdayShort := ""
	if needsNames {
		if !isValidLocale(locale) {
			return "", argError(fn, "invalid locale '"+locale+"'")
		}
		monthLong = monthName(locale, parts.month, true)
		monthShort = monthName(locale, parts.month, false)
		weekdayLong = weekdayName(locale, time.UnixMilli(epochMs).In(loc).Weekday(), true)
		weekdayShort = weekdayName(locale, time.UnixMilli(epochMs).In(loc).Weekday(), false)
	}
	tokens := map[string]string{
		"MMMM": monthLong,
		"MMM":  monthShort,
		"EEEE": weekdayLong,
		"EEE":  weekdayShort,
		"SSS":  padLeftZeros(strconv.Itoa(msOfEpoch(epochMs)), 3),
		"yyyy": formatYear(parts.year),
		"yy":   padLeftZeros(strconv.Itoa(absInt(parts.year)%100), 2),
		"MM":   padLeftZeros(strconv.Itoa(parts.month), 2),
		"M":    strconv.Itoa(parts.month),
		"dd":   padLeftZeros(strconv.Itoa(parts.day), 2),
		"d":    strconv.Itoa(parts.day),
		"HH":   padLeftZeros(strconv.Itoa(parts.hour), 2),
		"H":    strconv.Itoa(parts.hour),
		"mm":   padLeftZeros(strconv.Itoa(parts.minute), 2),
		"m":    strconv.Itoa(parts.minute),
		"ss":   padLeftZeros(strconv.Itoa(parts.second), 2),
		"s":    strconv.Itoa(parts.second),
	}
	var b strings.Builder
	i := 0
	for i < len(pattern) {
		matched := ""
		for _, token := range formatTokenOrder {
			if strings.HasPrefix(pattern[i:], token) {
				matched = token
				break
			}
		}
		if matched != "" {
			b.WriteString(tokens[matched])
			i += len(matched)
		} else {
			b.WriteByte(pattern[i])
			i++
		}
	}
	return b.String(), nil
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

var isoDurationRe = regexp.MustCompile(`^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$`)

type durationParts struct {
	years, months, weeks, days, hours, minutes, seconds int
}

func parseDuration(fn, duration string) (durationParts, error) {
	match := isoDurationRe.FindStringSubmatch(duration)
	allMissing := match == nil
	if match != nil {
		allMissing = true
		for _, part := range match[1:] {
			if part != "" {
				allMissing = false
				break
			}
		}
	}
	if match == nil || allMissing {
		return durationParts{}, argError(fn, "invalid duration '"+duration+"'")
	}
	atoiOrZero := func(s string) int {
		if s == "" {
			return 0
		}
		n, _ := strconv.Atoi(s)
		return n
	}
	return durationParts{
		years:   atoiOrZero(match[1]),
		months:  atoiOrZero(match[2]),
		weeks:   atoiOrZero(match[3]),
		days:    atoiOrZero(match[4]),
		hours:   atoiOrZero(match[5]),
		minutes: atoiOrZero(match[6]),
		seconds: atoiOrZero(match[7]),
	}, nil
}

// NormalizeHostIsoString mirrors normalizeHostIsoString in impl.ts.
func NormalizeHostIsoString(raw string) (string, bool) {
	components, err := parseIsoComponents("host.now", raw, "host.now")
	if err != nil {
		return "", false
	}
	var epoch int64
	if components.hasOffset {
		epoch = utcMsFromParts(components.year, components.month, components.day, components.hour, components.minute, components.second, components.ms) - components.offsetMs
	} else {
		epoch = zonedTimeToUtcMs(components.year, components.month, components.day, components.hour, components.minute, components.second, components.ms, time.UTC)
	}
	if !isValidDateMs(epoch) {
		return "", false
	}
	return isoFromEpochMs(epoch), true
}
