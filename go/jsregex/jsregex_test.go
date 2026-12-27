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
