package jsregex_test

import (
	"testing"

	"github.com/bitcode-framework/ui-json/go/jsregex"
)

func TestCompileAndMatch(t *testing.T) {
	cases := []struct {
		pattern string
		input   string
		want    bool
	}{
		{`^root\.className$`, "root.className", true},
		{`^root\.className$`, "root.style", false},
		{`^(a|b)+$`, "abba", true},
		{`^(a|b)+$`, "abc", false},
		{`^[a-z][a-zA-Z0-9_-]*$`, "orderDetail", true},
		{`^[a-z][a-zA-Z0-9_-]*$`, "Order", false},
		{`^\d{4}-\d{2}-\d{2}$`, "2026-12-27", true},
		{`^\d{4}-\d{2}-\d{2}$`, "2026-12-7", false},
		{`^a(?!b)`, "ac", true},
		{`^a(?!b)`, "ab", false},
		{`^(?:foo|bar)\s*$`, "foo  ", true},
		{`^(?:foo|bar)\s*$`, "baz", false},
		{`^a.*b$`, "ab", true},
		{`^a.*b$`, "a\nb", false},
	}
	for _, tc := range cases {
		re, err := jsregex.Compile(tc.pattern)
		if err != nil {
			t.Errorf("Compile(%q): %v", tc.pattern, err)
			continue
		}
		if got := re.MatchString(tc.input); got != tc.want {
			t.Errorf("Regex(%q).MatchString(%q) = %v, want %v", tc.pattern, tc.input, got, tc.want)
		}
		got, err := jsregex.MatchStringCompiled(tc.pattern, tc.input)
		if err != nil || got != tc.want {
			t.Errorf("MatchStringCompiled(%q, %q) = %v, %v; want %v, nil", tc.pattern, tc.input, got, err, tc.want)
		}
		if !jsregex.IsSupportedPattern(tc.pattern) {
			t.Errorf("IsSupportedPattern(%q) = false", tc.pattern)
		}
	}
}

func TestECMAScriptUnicodeSemantics(t *testing.T) {
	cases := []struct {
		pattern string
		input   string
		want    bool
	}{
		{`^.$`, "😀", false},
		{`^..$`, "😀", true},
		{`\D{2}`, "😀", true},
		{`.`, "\u2028", false},
		{`.`, "\u2029", false},
		{`\s`, "\u1680", true},
		{`\s`, "\u00a0", true},
		{`\s`, "\u2000", true},
		{`\s`, "\ufeff", true},
		{`\s`, "\u180e", false},
		{`[]`, "a", false},
		{`[^]`, "\n", true},
		{`[^]`, "😀", true},
		{`^$`, "", true},
	}
	for _, tc := range cases {
		re, err := jsregex.Compile(tc.pattern)
		if err != nil {
			t.Errorf("Compile(%q): %v", tc.pattern, err)
			continue
		}
		if got := re.MatchString(tc.input); got != tc.want {
			t.Errorf("Regex(%q).MatchString(%q) = %v, want %v", tc.pattern, tc.input, got, tc.want)
		}
	}
}

func TestCompileRejectsInvalidPatterns(t *testing.T) {
	for _, pattern := range []string{`(`, `[a-`, `*a`, `a{2,1}`, `\`, `a{1,2}{3}`} {
		if _, err := jsregex.Compile(pattern); err == nil {
			t.Errorf("Compile(%q) unexpectedly succeeded", pattern)
		} else if jsregex.NormalizeForError(err) == "" {
			t.Errorf("NormalizeForError(%q) = empty", pattern)
		}
		if jsregex.IsSupportedPattern(pattern) {
			t.Errorf("IsSupportedPattern(%q) = true for invalid pattern", pattern)
		}
	}
}

func TestBackreferences(t *testing.T) {
	cases := []struct {
		pattern string
		input   string
		want    bool
	}{
		{`(a)\1`, "aa", true},
		{`(a)\1`, "a", false},
		{`(a)\1{2}`, "aaa", true},
		{`(a)(b)\2\1`, "abba", true},
		{`(a|b)\1`, "bb", true},
		{`(a|b)\1`, "ab", false},
		{`^(a|(b))\2c$`, "ac", true},
		{`^(a|(b))\2c$`, "abc", false},
		{`^(a)?\1$`, "", true},
		{`^(a)?\1$`, "a", false},
		{`^(a)?\1$`, "aa", true},
		{`(?=(a))\1`, "a", true},
		{`(?!(a))\1`, "a", true},
		{`(?<x>a)\k<x>`, "aa", true},
		{`(?<x>a)\k<x>`, "a", false},
		{`(?<x>a|b)\k<x>`, "bb", true},
		{`\k<x>`, "k<x>", true},
		{`((a)|b)\2c`, "abc", true},
		{`(\B)\1`, "", true},
		{`(\b)\1`, "a", true},
		{`(\1)\1`, "a", true},
		{`\1`, "\x01", true},
		{`(a)\2`, "a\x02", true},
		{`(a)\10`, "a\x08", true},
		{`(a)\12`, "a\n", true},
		{`\08`, "\x00" + "8", true},
		{`\18`, "\x01" + "8", true},
		{`\8`, "8", true},
		{`\9`, "9", true},
	}
	for _, tc := range cases {
		got, err := jsregex.MatchStringCompiled(tc.pattern, tc.input)
		if err != nil {
			t.Errorf("Compile(%q): %v", tc.pattern, err)
			continue
		}
		if got != tc.want {
			t.Errorf("Regex(%q).MatchString(%q) = %v, want %v", tc.pattern, tc.input, got, tc.want)
		}
	}
}

func TestQuantifiedAssertionsAndInvalidBackrefs(t *testing.T) {
	for _, pattern := range []string{`\b+`, `\b*`, `\b?`, `\b{0}`, `\b{1,2}`, `\b+?`, `\B+`, `\B*`, `\B{1,2}`, `^\b+$`, `^\B+$`} {
		if _, err := jsregex.Compile(pattern); err == nil {
			t.Errorf("Compile(%q) unexpectedly succeeded", pattern)
		}
	}
	for _, pattern := range []string{`(\b)*`, `(?:\b)+`, `(?=a)*`, `(?!a)+`, `\b`, `\B`, `(?<x>a)`} {
		if _, err := jsregex.Compile(pattern); err != nil {
			t.Errorf("Compile(%q) failed: %v", pattern, err)
		}
	}
	for _, pattern := range []string{`(?<x>a)\k<y>`, `(?<x>a)(?<x>b)`, `(?<1>a)`, `(?<a b>a)`, `(?<x>a)\k`, `(?<x>a)\k<>`} {
		if _, err := jsregex.Compile(pattern); err == nil {
			t.Errorf("Compile(%q) unexpectedly succeeded", pattern)
		}
	}
}

func TestControlEscapeAnnexBSemantics(t *testing.T) {
	cases := []struct {
		pattern string
		input   string
		want    bool
	}{
		{`\c`, "c", false},
		{`\c`, `\c`, true},
		{`\c1`, "c1", false},
		{`\c1`, `\c1`, true},
		{`^\c$`, `\c`, true},
		{`^\c$`, "c", false},
		{`\cA`, "\x01", true},
		{`\cA`, "cA", false},
		{`[\c@]`, `\`, true},
		{`[\c@]`, "c", true},
		{`[\c@]`, "@", true},
		{`[\c@]`, "1", false},
		{`[\c1]`, "\x11", true},
		{`[\c1]`, "1", false},
		{`[\c1]`, "c", false},
		{`[\c_]`, "\x1f", true},
		{`[\c_]`, "_", false},
		{`[\cA]`, "\x01", true},
		{`[\cA]`, "A", false},
		{`[\c-]`, `\`, true},
		{`[\c-]`, "c", true},
		{`[\c-]`, "-", true},
		{`[\c-]`, "@", false},
		{`[\c]`, `\`, true},
		{`[\c]`, "c", true},
		{`[\c]`, "@", false},
		{`^\c*$`, `\`, true},
		{`^\c*$`, `\cc`, true},
		{`^\c*$`, "c", false},
		{`[\c@]*`, "\\c@", true},
	}
	for _, tc := range cases {
		got, err := jsregex.MatchStringCompiled(tc.pattern, tc.input)
		if err != nil {
			t.Errorf("Compile(%q): %v", tc.pattern, err)
			continue
		}
		if got != tc.want {
			t.Errorf("Regex(%q).MatchString(%q) = %v, want %v", tc.pattern, tc.input, got, tc.want)
		}
	}
	for _, pattern := range []string{`\c`, `\c1`, `[\c@]`, `[\c1]`, `[\c_]`, `[\cA]`, `[\c-]`, `[\c]`} {
		if !jsregex.IsSupportedPattern(pattern) {
			t.Errorf("IsSupportedPattern(%q) = false", pattern)
		}
	}
}

func TestGroupNamesUseECMAScriptIdentifiers(t *testing.T) {
	accepted := []string{
		`(?<℘>a)`,
		`(?<Ⅰ>a)`,
		`(?<〇>a)`,
		`(?<a·>a)`,
		`(?<$x>a)`,
		`(?<_x>a)`,
		`(?<\u0061>a)`,
		`(?<\u{61}>a)`,
		`(?<a\u0031>a)`,
		`(?<\uD835\uDC9C>a)`,
		`(?<\u{1D49C}>a)`,
		`(?<\uD835\uDC9C\u0031>a1)`,
		`(?<a\u200C>a)`,
		`(?<a\u200D>a)`,
	}
	for _, pattern := range accepted {
		if _, err := jsregex.Compile(pattern); err != nil {
			t.Errorf("Compile(%q) failed: %v", pattern, err)
		}
		if !jsregex.IsSupportedPattern(pattern) {
			t.Errorf("IsSupportedPattern(%q) = false", pattern)
		}
	}
	rejected := []string{
		`(?<\u0030>a)`,
		`(?<\uD835>a)`,
		`(?<\uDC9C>a)`,
		`(?<\x61>a)`,
		`(?<\a>a)`,
		`(?<\u12>a)`,
		`(?<\u{}>a)`,
		`(?<\u{110000}>a)`,
	}
	for _, pattern := range rejected {
		if _, err := jsregex.Compile(pattern); err == nil {
			t.Errorf("Compile(%q) unexpectedly succeeded", pattern)
		}
		if jsregex.IsSupportedPattern(pattern) {
			t.Errorf("IsSupportedPattern(%q) = true for invalid pattern", pattern)
		}
	}

	matches := []struct {
		pattern string
		input   string
		want    bool
	}{
		{`^(?<℘>a)\k<℘>$`, "aa", true},
		{`^(?<Ⅰ>a)\k<Ⅰ>$`, "aa", true},
		{`^(?<〇>a)\k<〇>$`, "aa", true},
		{`^(?<a·>a)\k<a·>$`, "aa", true},
		{`^(?<\u0061>x)\k<a>$`, "xx", true},
		{`^(?<a>x)\k<\u0061>$`, "xx", true},
		{`^(?<\u{61}>x)\k<a>$`, "xx", true},
		{`^(?<\uD835\uDC9C>x)\k<𝒜>$`, "xx", true},
		{`^(?<𝒜>x)\k<\uD835\uDC9C>$`, "xx", true},
		{`^(?<a\u200C>x)\k<a\u200C>$`, "xx", true},
	}
	for _, tc := range matches {
		got, err := jsregex.MatchStringCompiled(tc.pattern, tc.input)
		if err != nil {
			t.Errorf("Compile(%q): %v", tc.pattern, err)
			continue
		}
		if got != tc.want {
			t.Errorf("Regex(%q).MatchString(%q) = %v, want %v", tc.pattern, tc.input, got, tc.want)
		}
	}
}

func TestDuplicateNamedGroupsAcrossAlternatives(t *testing.T) {
	accepted := []string{
		`(?<x>a)|(?<x>b)`,
		`(?<x>a)|(?:(?<x>b))`,
		`(?:(?<x>a))|(?<x>b)`,
		`(?<x>a)|(?<x>b)|(?<x>c)`,
		`(?=(?<x>a))|(?<x>b)`,
		`(?<x>a)|(?<y>b)(?<x>c)`,
		`(?:(?<x>a)|(?<x>b))|(?<x>c)`,
		`(?<x>a)|(?:(?<x>b)|(?<x>c))`,
		`(?<x>a)|(?!(?<x>b))`,
		`(?:(?<x>a)|(?<x>b))+`,
		`(?<x>a)|(?<x>b)\k<x>`,
		`(?:(?<x>a)|(?<x>b))\k<x>`,
	}
	for _, pattern := range accepted {
		if _, err := jsregex.Compile(pattern); err != nil {
			t.Errorf("Compile(%q) failed: %v", pattern, err)
		}
		if !jsregex.IsSupportedPattern(pattern) {
			t.Errorf("IsSupportedPattern(%q) = false", pattern)
		}
	}
	rejected := []string{
		`(?<x>a)(?<x>b)`,
		`(?:(?<x>a)|(?<x>b))(?<x>c)`,
		`(?=(?<x>a))(?<x>b)`,
		`(?!(?<x>a))(?<x>b)`,
		`(?<x>a){0}(?<x>b)`,
		`(?:(?<x>a)|b)(?<x>c)`,
		`(?<x>a)(?:(?<x>b)|(?<x>c))`,
		`(?<x>a)|(?:(?<x>b)(?<x>c))`,
		`(?:(?<x>a)|(?<x>b))|(?:(?<x>c)(?<x>d))`,
		`(?:(?<x>a)|b)(?:(?<x>c)|d)`,
	}
	for _, pattern := range rejected {
		if _, err := jsregex.Compile(pattern); err == nil {
			t.Errorf("Compile(%q) unexpectedly succeeded", pattern)
		}
		if jsregex.IsSupportedPattern(pattern) {
			t.Errorf("IsSupportedPattern(%q) = true for invalid pattern", pattern)
		}
	}

	matches := []struct {
		pattern string
		input   string
		want    bool
	}{
		{`^(?:(?<x>a)|(?<x>b))\k<x>$`, "aa", true},
		{`^(?:(?<x>a)|(?<x>b))\k<x>$`, "bb", true},
		{`^(?:(?<x>a)|(?<x>b))\k<x>$`, "ab", false},
		{`^(?<x>a)|(?<x>b)\k<x>$`, "aa", true},
		{`^(?<x>a)|(?<x>b)\k<x>$`, "bb", true},
		{`^(?<x>a)|(?<x>b)\k<x>$`, "b", false},
		{`^(?:(?<x>a)|(?<x>b))+\k<x>$`, "aa", true},
		{`^(?:(?<x>a)|(?<x>b))+\k<x>$`, "bb", true},
	}
	for _, tc := range matches {
		got, err := jsregex.MatchStringCompiled(tc.pattern, tc.input)
		if err != nil {
			t.Errorf("Compile(%q): %v", tc.pattern, err)
			continue
		}
		if got != tc.want {
			t.Errorf("Regex(%q).MatchString(%q) = %v, want %v", tc.pattern, tc.input, got, tc.want)
		}
	}
}
