package wtf8_test

import (
	"bytes"
	"reflect"
	"testing"

	"github.com/bitcode-framework/ui-json/go/internal/wtf8"
)

func TestIsSurrogate(t *testing.T) {
	cases := []struct {
		r    rune
		want bool
	}{
		{0, false},
		{'A', false},
		{0xD7FF, false},
		{0xD800, true},
		{0xDBFF, true},
		{0xDC00, true},
		{0xDFFF, true},
		{0xE000, false},
		{0x1F600, false},
	}
	for _, tc := range cases {
		if got := wtf8.IsSurrogate(tc.r); got != tc.want {
			t.Errorf("IsSurrogate(%U) = %v, want %v", tc.r, got, tc.want)
		}
	}
}

func TestAppendRune(t *testing.T) {
	cases := []struct {
		name  string
		start []byte
		r     rune
		want  []byte
	}{
		{"ascii", nil, 'A', []byte{0x41}},
		{"preserves prefix", []byte("ab"), 'c', []byte("abc")},
		{"two byte", nil, 'é', []byte{0xC3, 0xA9}},
		{"three byte", nil, '€', []byte{0xE2, 0x82, 0xAC}},
		{"astral", nil, 0x1F600, []byte{0xF0, 0x9F, 0x98, 0x80}},
		{"high surrogate", nil, 0xD83D, []byte{0xED, 0xA0, 0xBD}},
		{"low surrogate", nil, 0xDE00, []byte{0xED, 0xB8, 0x80}},
		{"negative invalid", nil, -1, []byte{0xEF, 0xBF, 0xBD}},
		{"too large invalid", nil, 0x110000, []byte{0xEF, 0xBF, 0xBD}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := wtf8.AppendRune(tc.start, tc.r)
			if !bytes.Equal(got, tc.want) {
				t.Fatalf("AppendRune(%x, %U) = %x, want %x", tc.start, tc.r, got, tc.want)
			}
		})
	}
}

func TestUnits(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want []uint16
	}{
		{"empty", "", []uint16{}},
		{"ascii", "hello", []uint16{'h', 'e', 'l', 'l', 'o'}},
		{"two byte", "é", []uint16{0x00E9}},
		{"three byte", "€", []uint16{0x20AC}},
		{"astral", "😀", []uint16{0xD83D, 0xDE00}},
		{"lone high surrogate", "\xed\xa0\xbd", []uint16{0xD83D}},
		{"lone low surrogate", "\xed\xb8\x80", []uint16{0xDE00}},
		{"adjacent lone surrogates", "\xed\xa0\xbd\xed\xb8\x80", []uint16{0xD83D, 0xDE00}},
		{"mixed", "A\xed\xa0\xbd😀B", []uint16{'A', 0xD83D, 0xD83D, 0xDE00, 'B'}},
		{"invalid utf8 byte", "\xff", []uint16{0xFFFD}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := wtf8.Units(tc.in); !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("Units(%q) = %v, want %v", tc.in, got, tc.want)
			}
		})
	}
}

func TestFromUnits(t *testing.T) {
	cases := []struct {
		name  string
		units []uint16
		want  []byte
	}{
		{"empty", []uint16{}, []byte{}},
		{"ascii and two byte", []uint16{'A', 0x00E9}, []byte("A\xc3\xa9")},
		{"astral pair", []uint16{0xD83D, 0xDE00}, []byte{0xF0, 0x9F, 0x98, 0x80}},
		{"lone high", []uint16{0xD83D}, []byte{0xED, 0xA0, 0xBD}},
		{"lone low", []uint16{0xDE00}, []byte{0xED, 0xB8, 0x80}},
		{"mixed order", []uint16{0xDE00, 0xD83D}, []byte{0xED, 0xB8, 0x80, 0xED, 0xA0, 0xBD}},
		{"pair inside text", []uint16{'A', 0xD83D, 0xDE00, 'B'}, []byte("A\xf0\x9f\x98\x80B")},
		{"repeated high", []uint16{0xD83D, 0xD83D}, []byte{0xED, 0xA0, 0xBD, 0xED, 0xA0, 0xBD}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := []byte(wtf8.FromUnits(tc.units)); !bytes.Equal(got, tc.want) {
				t.Fatalf("FromUnits(%v) = %x, want %x", tc.units, got, tc.want)
			}
		})
	}
}

func TestRunes(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want []rune
	}{
		{"empty", "", []rune{}},
		{"ascii", "Ab", []rune{'A', 'b'}},
		{"astral", "A😀", []rune{'A', 0x1F600}},
		{"lone high surrogate", "\xed\xa0\xbd", []rune{0xD83D}},
		{"lone low surrogate", "\xed\xb8\x80", []rune{0xDE00}},
		{"mixed", "A\xed\xa0\xbd😀\xed\xb8\x80", []rune{'A', 0xD83D, 0x1F600, 0xDE00}},
		{"invalid utf8 byte", "\xff", []rune{0xFFFD}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := wtf8.Runes(tc.in); !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("Runes(%q) = %v, want %v", tc.in, got, tc.want)
			}
		})
	}
}

func TestFromRunes(t *testing.T) {
	cases := []struct {
		name  string
		runes []rune
		want  []byte
	}{
		{"empty", []rune{}, []byte{}},
		{"bmp and astral", []rune{'A', 0x00E9, 0x1F600}, []byte("A\xc3\xa9\xf0\x9f\x98\x80")},
		{"lone surrogates stay wtf8", []rune{0xD83D, 0xDE00}, []byte{0xED, 0xA0, 0xBD, 0xED, 0xB8, 0x80}},
		{"invalid rune", []rune{0x110000}, []byte{0xEF, 0xBF, 0xBD}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := []byte(wtf8.FromRunes(tc.runes)); !bytes.Equal(got, tc.want) {
				t.Fatalf("FromRunes(%v) = %x, want %x", tc.runes, got, tc.want)
			}
		})
	}
}

func TestUnitsFromUnitsRoundTrip(t *testing.T) {
	cases := [][]uint16{
		{},
		[]uint16{'A', 'B', 'C'},
		[]uint16{0xD83D, 0xDE00},
		[]uint16{0xD83D},
		[]uint16{0xDE00},
		[]uint16{'A', 0xD83D, 0xD83D, 0xDE00, 0xDE00, 'Z'},
		[]uint16{0x0000, 0xFFFF, 0x20AC},
	}
	for _, units := range cases {
		encoded := wtf8.FromUnits(units)
		got := wtf8.Units(encoded)
		if !reflect.DeepEqual(got, units) {
			t.Fatalf("Units(FromUnits(%v)) = %v", units, got)
		}
	}
}
