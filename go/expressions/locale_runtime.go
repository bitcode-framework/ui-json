package expressions

import (
	"strings"
	"time"
)

// static generation from Node.js (Intl.DateTimeFormat / Intl.NumberFormat).
// Lookup mirrors Intl tag matching: exact tag, then progressively drop the
// trailing subtag, then the English fallback dataset (dataset 0).

func resolveDateLocale(locale string) dateLocaleData {
	tag := strings.ToLower(NormalizeLocale(locale))
	for t := tag; t != ""; {
		if id, ok := dateLocaleByTag[t]; ok {
			return dateLocaleDatasets[id]
		}
		idx := strings.LastIndexByte(t, '-')
		if idx < 0 {
			break
		}
		t = t[:idx]
	}
	return dateLocaleDatasets[0]
}

func resolveNumberLocale(locale string) numberLocaleData {
	tag := strings.ToLower(NormalizeLocale(locale))
	for t := tag; t != ""; {
		if id, ok := numberLocaleByTag[t]; ok {
			return numberLocaleDatasets[id]
		}
		idx := strings.LastIndexByte(t, '-')
		if idx < 0 {
			break
		}
		t = t[:idx]
	}
	return numberLocaleDatasets[0]
}

func floorDiv64(a, b int64) int64 {
	q := a / b
	if a%b != 0 && (a < 0) != (b < 0) {
		q--
	}
	return q
}

// daysBeforePersianYear is ICU's arithmetic Persian calendar year start:
// 365*(jy-1) + floor((8*jy+21)/33).
func daysBeforePersianYear(jy int64) int64 {
	return 365*(jy-1) + floorDiv64(8*jy+21, 33)
}

var (
	persianAnchorDay  = time.Date(2021, time.March, 21, 0, 0, 0, 0, time.UTC).Unix() / 86400
	persianAnchorDays = daysBeforePersianYear(1400)
)

// persianMonthIndex converts a Gregorian calendar date to the 1-based month of
// ICU's Persian calendar (same month order as Intl.DateTimeFormat with calendar
// "persian": Farvardin = 1 .. Esfand = 12).
func persianMonthIndex(year, month, day int) int {
	dayNum := time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC).Unix() / 86400
	diff := dayNum - persianAnchorDay
	jy := int64(1400) + floorDiv64(diff, 365)
	for daysBeforePersianYear(jy+1)-persianAnchorDays <= diff {
		jy++
	}
	for daysBeforePersianYear(jy)-persianAnchorDays > diff {
		jy--
	}
	doy := diff - (daysBeforePersianYear(jy) - persianAnchorDays)
	if doy < 186 {
		return int(doy/31) + 1
	}
	return int(6+(doy-186)/30) + 1
}

func monthName(data dateLocaleData, month int, long bool) string {
	if month < 1 || month > 12 {
		return ""
	}
	if long {
		return data.monthsLong[month-1]
	}
	return data.monthsShort[month-1]
}

func weekdayName(data dateLocaleData, weekday time.Weekday, long bool) string {
	if weekday < 0 || weekday > 6 {
		return ""
	}
	if long {
		return data.weekdaysLong[int(weekday)]
	}
	return data.weekdaysShort[int(weekday)]
}
