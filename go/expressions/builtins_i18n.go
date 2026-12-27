package expressions

import (
	"regexp"
	"strconv"
	"strings"
)

var i18nKeyRe = regexp.MustCompile(`^[a-z][a-zA-Z0-9_]*(\.[a-z][a-zA-Z0-9_]*)*$`)

var pluralCategories = map[string]bool{
	"zero": true, "one": true, "two": true, "few": true, "many": true, "other": true,
}

const maxBraceDepth = 4

type pluralSelector struct {
	kind  string // "exact" | "category"
	value float64
	cat   string
	key   string
}

type messageNode struct {
	kind     string // "text" | "hash" | "arg" | "plural" | "select"
	value    string
	name     string
	branches []messageBranch
}

type messageBranch struct {
	selector pluralSelector
	body     []messageNode
}

func i18nArgTypeError(message string) error {
	return ExprError("EXPR_I18N_ARG_TYPE", "i18n.t: "+message, nil)
}

func i18nMessageError(message string) error {
	return ExprError("EXPR_I18N_MESSAGE_INVALID", "i18n.t: "+message, nil)
}

func i18nArgMissingError(name string) error {
	return ExprError("EXPR_I18N_ARG_MISSING", "i18n.t: missing param '"+name+"'.", nil)
}

// NormalizeLocale mirrors normalizeLocale in src/expressions/builtins/i18n.ts.
func NormalizeLocale(raw string) string {
	cleaned := strings.ReplaceAll(strings.TrimSpace(raw), "_", "-")
	parts := []string{}
	for _, part := range strings.Split(cleaned, "-") {
		if len(part) > 0 {
			parts = append(parts, part)
		}
	}
	if len(parts) == 0 {
		return ""
	}
	out := []string{strings.ToLower(parts[0])}
	for _, part := range parts[1:] {
		if len(part) == 2 && isASCIIAlpha(part) {
			out = append(out, strings.ToUpper(part))
		} else if len(part) == 4 && isASCIIAlpha(part) {
			out = append(out, strings.ToUpper(part[0:1])+strings.ToLower(part[1:]))
		} else {
			out = append(out, strings.ToLower(part))
		}
	}
	return strings.Join(out, "-")
}

func isASCIIAlpha(s string) bool {
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')) {
			return false
		}
	}
	return true
}

func localeChain(locale string) []string {
	normalized := NormalizeLocale(locale)
	candidates := []string{}
	if len(normalized) > 0 {
		candidates = append(candidates, normalized)
		base := strings.SplitN(normalized, "-", 2)[0]
		if len(base) > 0 && base != normalized {
			candidates = append(candidates, base)
		}
	}
	for _, c := range candidates {
		if c == "en" {
			return candidates
		}
	}
	candidates = append(candidates, "en")
	return candidates
}

func lookupCatalogMessage(catalog map[string]map[string]string, locale, key string) (string, bool) {
	if catalog == nil {
		return "", false
	}
	if direct, ok := catalog[locale]; ok && direct != nil {
		if value, has := direct[key]; has {
			return value, true
		}
	}
	for catalogLocale, messages := range catalog {
		if catalogLocale == locale {
			continue
		}
		if NormalizeLocale(catalogLocale) != locale {
			continue
		}
		if messages == nil {
			continue
		}
		if value, has := messages[key]; has {
			return value, true
		}
	}
	return "", false
}

type templateParser struct {
	source string
	pos    int
}

func (p *templateParser) skipWhitespace() {
	for p.pos < len(p.source) {
		ch := p.source[p.pos]
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' {
			p.pos++
		} else {
			break
		}
	}
}

func (p *templateParser) readToken() string {
	start := p.pos
	for p.pos < len(p.source) {
		ch := p.source[p.pos]
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '{' || ch == '}' || ch == ',' {
			break
		}
		p.pos++
	}
	return p.source[start:p.pos]
}

var i18nPlaceholderRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
var pluralExactRe = regexp.MustCompile(`^-?[0-9]+$`)

func (p *templateParser) parseNodes(nested bool, depth int, pluralActive bool) ([]messageNode, error) {
	nodes := []messageNode{}
	var text strings.Builder
	flush := func() {
		if text.Len() > 0 {
			nodes = append(nodes, messageNode{kind: "text", value: text.String()})
			text.Reset()
		}
	}
	for p.pos < len(p.source) {
		ch := p.source[p.pos]
		if ch == '}' {
			if !nested {
				return nil, i18nMessageError("unmatched closing brace")
			}
			flush()
			return nodes, nil
		}
		if ch == '\'' {
			p.pos++
			if p.pos < len(p.source) && p.source[p.pos] == '\'' {
				text.WriteByte('\'')
				p.pos++
				continue
			}
			if p.pos < len(p.source) && (p.source[p.pos] == '{' || p.source[p.pos] == '}' || p.source[p.pos] == '#') {
				closeIdx := strings.IndexByte(p.source[p.pos:], '\'')
				if closeIdx == -1 {
					return nil, i18nMessageError("unterminated quoted literal")
				}
				text.WriteString(p.source[p.pos : p.pos+closeIdx])
				p.pos += closeIdx + 1
				continue
			}
			text.WriteByte('\'')
			continue
		}
		if ch == '{' {
			flush()
			p.pos++
			node, err := p.parseArgument(depth+1, pluralActive)
			if err != nil {
				return nil, err
			}
			nodes = append(nodes, node)
			continue
		}
		if ch == '#' && pluralActive {
			flush()
			nodes = append(nodes, messageNode{kind: "hash"})
			p.pos++
			continue
		}
		text.WriteByte(ch)
		p.pos++
	}
	if nested {
		return nil, i18nMessageError("unterminated brace")
	}
	flush()
	return nodes, nil
}

func (p *templateParser) parseArgument(depth int, pluralActive bool) (messageNode, error) {
	if depth > maxBraceDepth {
		return messageNode{}, i18nMessageError("braces nested too deeply")
	}
	p.skipWhitespace()
	name := p.readToken()
	if len(name) == 0 || !i18nPlaceholderRe.MatchString(name) {
		return messageNode{}, i18nMessageError("invalid placeholder name")
	}
	p.skipWhitespace()
	if p.pos >= len(p.source) {
		return messageNode{}, i18nMessageError("unterminated argument")
	}
	if p.source[p.pos] == '}' {
		p.pos++
		return messageNode{kind: "arg", name: name}, nil
	}
	if p.source[p.pos] != ',' {
		return messageNode{}, i18nMessageError("expected ',' or '}' in argument")
	}
	p.pos++
	p.skipWhitespace()
	argType := p.readToken()
	if argType != "plural" && argType != "select" {
		return messageNode{}, i18nMessageError("unsupported ICU argument type '" + argType + "'")
	}
	p.skipWhitespace()
	if p.pos >= len(p.source) || p.source[p.pos] != ',' {
		return messageNode{}, i18nMessageError("expected ',' after argument type")
	}
	p.pos++

	if argType == "plural" {
		branches := []messageBranch{}
		seen := map[string]bool{}
		for {
			p.skipWhitespace()
			if p.pos >= len(p.source) {
				return messageNode{}, i18nMessageError("unterminated plural argument")
			}
			if p.source[p.pos] == '}' {
				p.pos++
				break
			}
			rawSelector := p.readToken()
			if len(rawSelector) == 0 {
				return messageNode{}, i18nMessageError("missing plural selector")
			}
			var selector pluralSelector
			if strings.HasPrefix(rawSelector, "=") {
				digits := rawSelector[1:]
				if !pluralExactRe.MatchString(digits) {
					return messageNode{}, i18nMessageError("invalid plural selector '" + rawSelector + "'")
				}
				value, err := strconv.ParseFloat(digits, 64)
				if err != nil || value > maxSafeInteger || value < -maxSafeInteger {
					return messageNode{}, i18nMessageError("invalid plural selector '" + rawSelector + "'")
				}
				canonicalKey := "=" + FormatJSNumber(value)
				if seen[canonicalKey] {
					return messageNode{}, i18nMessageError("duplicate plural selector '" + rawSelector + "'")
				}
				seen[canonicalKey] = true
				selector = pluralSelector{kind: "exact", value: value, key: canonicalKey}
			} else {
				if !pluralCategories[rawSelector] {
					return messageNode{}, i18nMessageError("invalid plural category '" + rawSelector + "'")
				}
				if seen[rawSelector] {
					return messageNode{}, i18nMessageError("duplicate plural selector '" + rawSelector + "'")
				}
				seen[rawSelector] = true
				selector = pluralSelector{kind: "category", cat: rawSelector, key: rawSelector}
			}
			p.skipWhitespace()
			if p.pos >= len(p.source) || p.source[p.pos] != '{' {
				return messageNode{}, i18nMessageError("expected '{' after plural selector '" + rawSelector + "'")
			}
			p.pos++
			body, err := p.parseNodes(true, depth, true)
			if err != nil {
				return messageNode{}, err
			}
			if p.pos >= len(p.source) || p.source[p.pos] != '}' {
				return messageNode{}, i18nMessageError("unterminated plural branch")
			}
			p.pos++
			branches = append(branches, messageBranch{selector: selector, body: body})
		}
		if !seen["other"] {
			return messageNode{}, i18nMessageError("plural argument requires an 'other' branch")
		}
		return messageNode{kind: "plural", name: name, branches: branches}, nil
	}

	branches := []messageBranch{}
	seen := map[string]bool{}
	for {
		p.skipWhitespace()
		if p.pos >= len(p.source) {
			return messageNode{}, i18nMessageError("unterminated select argument")
		}
		if p.source[p.pos] == '}' {
			p.pos++
			break
		}
		selector := p.readToken()
		if len(selector) == 0 {
			return messageNode{}, i18nMessageError("missing select selector")
		}
		if seen[selector] {
			return messageNode{}, i18nMessageError("duplicate select selector '" + selector + "'")
		}
		seen[selector] = true
		p.skipWhitespace()
		if p.pos >= len(p.source) || p.source[p.pos] != '{' {
			return messageNode{}, i18nMessageError("expected '{' after select selector '" + selector + "'")
		}
		p.pos++
		body, err := p.parseNodes(true, depth, pluralActive)
		if err != nil {
			return messageNode{}, err
		}
		if p.pos >= len(p.source) || p.source[p.pos] != '}' {
			return messageNode{}, i18nMessageError("unterminated select branch")
		}
		p.pos++
		branches = append(branches, messageBranch{selector: pluralSelector{kind: "category", cat: selector, key: selector}, body: body})
	}
	if !seen["other"] {
		return messageNode{}, i18nMessageError("select argument requires an 'other' branch")
	}
	return messageNode{kind: "select", name: name, branches: branches}, nil
}

func parseTemplate(source string) ([]messageNode, error) {
	p := &templateParser{source: source}
	return p.parseNodes(false, 0, false)
}

func formatNumberValue(value float64) string {
	if value == 0 {
		return "0"
	}
	return FormatJSNumber(value)
}

func formatSimpleParam(name string, value any) (string, error) {
	if value == nil {
		return "", nil
	}
	switch v := value.(type) {
	case string:
		return v, nil
	case bool:
		if v {
			return "true", nil
		}
		return "false", nil
	}
	if n, ok := isNumber(value); ok {
		if !isFiniteValue(n) {
			return "", i18nArgTypeError("param '" + name + "' must be a finite number")
		}
		return formatNumberValue(n), nil
	}
	return "", i18nArgTypeError("param '" + name + "' cannot be interpolated as a simple value")
}

func isFiniteValue(v float64) bool {
	return !isNaNOrInf(v)
}

func readI18nParam(params map[string]any, name string) (any, error) {
	value, ok := params[name]
	if !ok {
		return nil, i18nArgMissingError(name)
	}
	return value, nil
}

func renderMessageNodes(nodes []messageNode, params map[string]any, locale string, ctx *BuiltinCallContext, pluralNumber *string) (string, error) {
	var out strings.Builder
	for _, node := range nodes {
		switch node.kind {
		case "text":
			out.WriteString(node.value)
		case "hash":
			if pluralNumber != nil {
				out.WriteString(*pluralNumber)
			} else {
				out.WriteByte('#')
			}
		case "arg":
			value, err := readI18nParam(params, node.name)
			if err != nil {
				return "", err
			}
			text, err := formatSimpleParam(node.name, value)
			if err != nil {
				return "", err
			}
			out.WriteString(text)
		case "plural":
			value, err := readI18nParam(params, node.name)
			if err != nil {
				return "", err
			}
			num, ok := isNumber(value)
			if !ok || !isFiniteValue(num) {
				return "", i18nArgTypeError("param '" + node.name + "' must be a finite number for plural")
			}
			var chosen *messageBranch
			for i := range node.branches {
				br := &node.branches[i]
				if br.selector.kind == "exact" && br.selector.value == num {
					chosen = br
					break
				}
			}
			if chosen == nil {
				rawCategory := ""
				if ctx.PluralLocale != nil {
					rawCategory = ctx.PluralLocale(locale, num)
				}
				if rawCategory == "" {
					rawCategory = DefaultPluralCategory(locale, num)
				}
				category := "other"
				if pluralCategories[rawCategory] {
					category = rawCategory
				}
				for i := range node.branches {
					br := &node.branches[i]
					if br.selector.kind == "category" && br.selector.cat == category {
						chosen = br
						break
					}
				}
				if chosen == nil {
					for i := range node.branches {
						br := &node.branches[i]
						if br.selector.kind == "category" && br.selector.cat == "other" {
							chosen = br
							break
						}
					}
				}
			}
			if chosen == nil {
				return "", i18nMessageError("plural argument requires an 'other' branch")
			}
			formatted := formatNumberValue(num)
			rendered, err := renderMessageNodes(chosen.body, params, locale, ctx, &formatted)
			if err != nil {
				return "", err
			}
			out.WriteString(rendered)
		case "select":
			value, err := readI18nParam(params, node.name)
			if err != nil {
				return "", err
			}
			text, ok := value.(string)
			if !ok {
				return "", i18nArgTypeError("param '" + node.name + "' must be a string for select")
			}
			var chosen *messageBranch
			for i := range node.branches {
				if node.branches[i].selector.cat == text {
					chosen = &node.branches[i]
					break
				}
			}
			if chosen == nil {
				for i := range node.branches {
					if node.branches[i].selector.cat == "other" {
						chosen = &node.branches[i]
						break
					}
				}
			}
			if chosen == nil {
				return "", i18nMessageError("select argument requires an 'other' branch")
			}
			rendered, err := renderMessageNodes(chosen.body, params, locale, ctx, pluralNumber)
			if err != nil {
				return "", err
			}
			out.WriteString(rendered)
		}
	}
	return out.String(), nil
}

// DefaultPluralCategory mirrors defaultPluralCategory in i18n.ts.
func DefaultPluralCategory(locale string, count float64) string {
	if !isFiniteValue(count) {
		return "other"
	}
	normalized := NormalizeLocale(locale)
	base := "en"
	if normalized != "" {
		base = strings.SplitN(normalized, "-", 2)[0]
	}
	absolute := absFloat(count)
	if absolute != float64(int64(absolute)) || absolute > 9e15 {
		return "other"
	}
	n := int64(absolute)
	switch base {
	case "ja", "ko", "zh", "th", "vi":
		return "other"
	case "fr":
		if n == 0 || n == 1 {
			return "one"
		}
		return "other"
	case "ru", "uk", "be":
		mod10 := n % 10
		mod100 := n % 100
		if mod10 == 1 && mod100 != 11 {
			return "one"
		}
		if mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) {
			return "few"
		}
		return "many"
	case "pl":
		mod10 := n % 10
		mod100 := n % 100
		if n == 1 {
			return "one"
		}
		if mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) {
			return "few"
		}
		return "many"
	case "ar":
		if n == 0 {
			return "zero"
		}
		if n == 1 {
			return "one"
		}
		if n == 2 {
			return "two"
		}
		mod100 := n % 100
		if mod100 >= 3 && mod100 <= 10 {
			return "few"
		}
		if mod100 >= 11 && mod100 <= 99 {
			return "many"
		}
		return "other"
	default:
		if n == 1 {
			return "one"
		}
		return "other"
	}
}

func runI18nT(args []any, ctx *BuiltinCallContext) (any, error) {
	if ctx == nil {
		return nil, i18nArgTypeError("missing runtime context")
	}
	if len(args) < 1 || len(args) > 3 {
		return nil, ExprError("EXPR_CALL_ARG_TYPE", "i18n.t: expected 1..3 argument(s), got "+strconv.Itoa(len(args))+".", nil)
	}
	key, ok := args[0].(string)
	if !ok {
		return nil, i18nArgTypeError("key must be a string")
	}
	if !i18nKeyRe.MatchString(key) {
		return nil, i18nMessageError("key '" + key + "' does not match the i18n key grammar")
	}
	params := map[string]any{}
	if len(args) >= 2 {
		rawParams, ok := args[1].(map[string]any)
		if !ok {
			return nil, i18nArgTypeError("params must be an object")
		}
		params = rawParams
	}
	locale := ""
	if len(args) >= 3 {
		text, ok := args[2].(string)
		if !ok {
			return nil, i18nArgTypeError("locale must be a string")
		}
		locale = text
	} else {
		hasMeta := false
		if ctx.MetaLocale != nil {
			if metaLocale, ok := ctx.MetaLocale(); ok {
				locale = metaLocale
				hasMeta = true
			}
		}
		if !hasMeta && ctx.DefaultLocale != nil {
			locale = ctx.DefaultLocale()
		}
	}
	resolvedLocale := NormalizeLocale(locale)
	var catalog map[string]map[string]string
	if ctx.I18nCatalog != nil {
		catalog = ctx.I18nCatalog()
	}
	message := ""
	found := false
	for _, candidate := range localeChain(locale) {
		if value, ok := lookupCatalogMessage(catalog, candidate, key); ok {
			message = value
			found = true
			break
		}
	}
	if !found {
		displayLocale := resolvedLocale
		if displayLocale == "" {
			displayLocale = "en"
		}
		if ctx.EmitDiagnostic != nil {
			ctx.EmitDiagnostic(Diagnostic{
				Code:     "UI_I18N_KEY_MISSING",
				Message:  "Missing i18n message '" + key + "' for locale '" + displayLocale + "'.",
				Severity: "warning",
				Source:   "expression",
				Path:     key,
			})
		}
		return key, nil
	}
	nodes, err := parseTemplate(message)
	if err != nil {
		return nil, err
	}
	renderLocale := resolvedLocale
	if renderLocale == "" {
		renderLocale = "en"
	}
	return renderMessageNodes(nodes, params, renderLocale, ctx, nil)
}
