// Package wtf8 provides UTF-16 code-unit helpers for Go strings that may hold
// unpaired UTF-16 surrogates. Go strings are UTF-8 by convention, but JS strings
// are sequences of UTF-16 code units that may contain lone surrogates; those are
// stored here as 3-byte WTF-8 sequences (the UTF-8 encoding of U+D800..U+DFFF).
package wtf8

import (
	"unicode/utf16"
	"unicode/utf8"
)

// IsSurrogate reports whether r is a UTF-16 surrogate code unit.
func IsSurrogate(r rune) bool {
	return r >= 0xD800 && r <= 0xDFFF
}

// AppendRune appends r as UTF-8, or as a 3-byte WTF-8 sequence when r is a
// lone surrogate. Invalid code points above U+10FFFF become U+FFFD.
func AppendRune(dst []byte, r rune) []byte {
	if IsSurrogate(r) {
		return append(dst, byte(0xE0|(r>>12)), byte(0x80|((r>>6)&0x3F)), byte(0x80|(r&0x3F)))
	}
	if r < 0 || r > utf8.MaxRune {
		r = utf8.RuneError
	}
	return utf8.AppendRune(dst, r)
}

// Units decodes a UTF-8/WTF-8 string into UTF-16 code units.
func Units(s string) []uint16 {
	units := make([]uint16, 0, len(s))
	for i := 0; i < len(s); {
		if i+2 < len(s) && s[i] == 0xED && s[i+1] >= 0xA0 && s[i+1] <= 0xBF && s[i+2] >= 0x80 && s[i+2] <= 0xBF {
			units = append(units, uint16((uint32(s[i])&0x0F)<<12|(uint32(s[i+1])&0x3F)<<6|(uint32(s[i+2])&0x3F)))
			i += 3
			continue
		}
		r, size := utf8.DecodeRuneInString(s[i:])
		if r <= 0xFFFF {
			units = append(units, uint16(r))
		} else {
			r1, r2 := utf16.EncodeRune(r)
			units = append(units, uint16(r1), uint16(r2))
		}
		i += size
	}
	return units
}

// FromUnits encodes UTF-16 code units as UTF-8, writing lone surrogates as
// 3-byte WTF-8 sequences so no information is lost.
func FromUnits(units []uint16) string {
	out := make([]byte, 0, len(units))
	for i := 0; i < len(units); i++ {
		u := units[i]
		if u >= 0xD800 && u <= 0xDBFF && i+1 < len(units) && units[i+1] >= 0xDC00 && units[i+1] <= 0xDFFF {
			r := rune(0x10000 + (int32(u-0xD800) << 10) + int32(units[i+1]-0xDC00))
			out = utf8.AppendRune(out, r)
			i++
			continue
		}
		out = AppendRune(out, rune(u))
	}
	return string(out)
}

// Runes decodes a UTF-8/WTF-8 string into runes, keeping lone surrogates as
// rune values in U+D800..U+DFFF.
func Runes(s string) []rune {
	out := make([]rune, 0, len(s))
	for i := 0; i < len(s); {
		if i+2 < len(s) && s[i] == 0xED && s[i+1] >= 0xA0 && s[i+1] <= 0xBF && s[i+2] >= 0x80 && s[i+2] <= 0xBF {
			out = append(out, rune((uint32(s[i])&0x0F)<<12|(uint32(s[i+1])&0x3F)<<6|(uint32(s[i+2])&0x3F)))
			i += 3
			continue
		}
		r, size := utf8.DecodeRuneInString(s[i:])
		out = append(out, r)
		i += size
	}
	return out
}

// FromRunes encodes runes as UTF-8/WTF-8.
func FromRunes(runes []rune) string {
	out := make([]byte, 0, len(runes))
	for _, r := range runes {
		out = AppendRune(out, r)
	}
	return string(out)
}
