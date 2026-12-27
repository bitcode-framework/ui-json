package components

import (
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/bitcode-framework/ui-json/go/expressions"
)

// RawHtmlAllowlist mirrors RawHtmlAllowlist.
type RawHtmlAllowlist struct {
	Origins       []string
	HasOrigins    bool
	Assets        []string
	HasAssets     bool
	Tags          []string
	HasTags       bool
	Attributes    []string
	HasAttributes bool
}

// ParseRawHtmlAllowlist converts a JSON object into a RawHtmlAllowlist.
func ParseRawHtmlAllowlist(value any) *RawHtmlAllowlist {
	record, ok := value.(map[string]any)
	if !ok {
		return nil
	}
	out := &RawHtmlAllowlist{}
	readList := func(key string) ([]string, bool) {
		v, exists := record[key]
		if !exists {
			return nil, false
		}
		items, ok := v.([]any)
		if !ok {
			return nil, false
		}
		list := []string{}
		for _, item := range items {
			if text, ok := item.(string); ok {
				list = append(list, text)
			}
		}
		return list, true
	}
	if list, ok := readList("origins"); ok {
		out.Origins, out.HasOrigins = list, true
	}
	if list, ok := readList("assets"); ok {
		out.Assets, out.HasAssets = list, true
	}
	if list, ok := readList("tags"); ok {
		out.Tags, out.HasTags = list, true
	}
	if list, ok := readList("attributes"); ok {
		out.Attributes, out.HasAttributes = list, true
	}
	return out
}

// SanitizedRawHtml mirrors SanitizedRawHtml.
type SanitizedRawHtml struct {
	Mode              string
	HTML              string
	Asset             *string
	Src               *string
	AllowedTags       []string
	AllowedAttributes []string
}

// AllowedRawHtmlElements mirrors ALLOWED_RAW_HTML_ELEMENTS.
var AllowedRawHtmlElements = []string{
	"div", "span", "p", "br", "hr", "strong", "em", "b", "i", "u", "s", "small",
	"sub", "sup", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody",
	"tfoot", "tr", "th", "td", "code", "pre", "blockquote", "h1", "h2", "h3",
	"h4", "h5", "h6", "a", "img", "section", "article", "header", "footer",
	"figure", "figcaption",
}

// AllowedRawHtmlAttributes mirrors ALLOWED_RAW_HTML_ATTRIBUTES.
var AllowedRawHtmlAttributes = []string{
	"id", "class", "title", "lang", "dir", "alt", "width", "height", "colspan",
	"rowspan", "href", "src", "target", "rel", "aria-label", "aria-describedby",
	"aria-hidden", "aria-expanded", "aria-controls", "aria-current", "aria-level",
	"aria-live", "aria-atomic", "role",
}

var allowedAria = stringSet([]string{
	"aria-label", "aria-describedby", "aria-hidden", "aria-expanded",
	"aria-controls", "aria-current", "aria-level", "aria-live", "aria-atomic",
})

var allowedRoles = stringSet([]string{
	"note", "status", "alert", "presentation", "none", "table", "row", "cell",
	"columnheader", "rowheader", "list", "listitem", "link", "img",
})

var allowedElementSet = stringSet(AllowedRawHtmlElements)
var voidElements = stringSet([]string{"br", "hr", "img"})
var allowedRawHtmlAttributeSet = stringSet(AllowedRawHtmlAttributes)

var (
	assetRe                = regexp.MustCompile(`^[a-z0-9][a-z0-9/_.-]*$`)
	templatingRe           = regexp.MustCompile(`\{\{|\}\}|<%=?|%>`)
	httpsOriginRe          = regexp.MustCompile(`^https://([^/?#]+)([^\n\r\x{2028}\x{2029}]*)$`)
	hrefSchemeRe           = regexp.MustCompile(`^(https?):\/\/([^/?#]+)`)
	rawHTMLAttrNameRe      = regexp.MustCompile(`^[A-Za-z_:][A-Za-z0-9_:.-]*`)
	rawHTMLTagNameRe       = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9-]*`)
	rawHTMLUnquotedValueRe = regexp.MustCompile(`^[^ \t\n\v\f\r\x{00a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}"'=<>` + "`" + `]+`)
	rawHTMLIdRe            = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]*$`)
)

// RawIssue mirrors RawIssue.
type RawIssue struct {
	Code    string
	Message string
}

func rawIssue(code, message string) RawIssue {
	return RawIssue{Code: code, Message: message}
}

type originParts struct {
	origin string
	rest   string
}

func parseHttpsOrigin(value string) *originParts {
	match := httpsOriginRe.FindStringSubmatch(value)
	if match == nil {
		return nil
	}
	authority := match[1]
	if len(authority) == 0 {
		return nil
	}
	if strings.Contains(authority, "@") {
		return nil
	}
	return &originParts{origin: "https://" + strings.ToLower(authority), rest: match[2]}
}

// ValidateRawHtmlAsset mirrors validateRawHtmlAsset.
func ValidateRawHtmlAsset(value string, allowlist *RawHtmlAllowlist) []RawIssue {
	issues := []RawIssue{}
	if !assetRe.MatchString(value) || slicesContain(strings.Split(value, "/"), "..") {
		issues = append(issues, rawIssue("UI_RAWHTML_SOURCE_INVALID", "Raw HTML asset reference is invalid."))
		return issues
	}
	if allowlist != nil && allowlist.HasAssets && !slicesContain(allowlist.Assets, value) {
		issues = append(issues, rawIssue("UI_RAWHTML_ALLOWLIST_DENIED", "Raw HTML asset is outside the host allowlist."))
	}
	return issues
}

// ValidateRawHtmlSrc mirrors validateRawHtmlSrc.
func ValidateRawHtmlSrc(value string, allowlist *RawHtmlAllowlist) []RawIssue {
	issues := []RawIssue{}
	if strings.Contains(value, "#") {
		issues = append(issues, rawIssue("UI_RAWHTML_SOURCE_INVALID", "Raw HTML src must not contain a fragment."))
		return issues
	}
	parsed := parseHttpsOrigin(value)
	if parsed == nil {
		issues = append(issues, rawIssue("UI_RAWHTML_SOURCE_INVALID", "Raw HTML src must be an absolute https URL without credentials."))
		return issues
	}
	if allowlist != nil && allowlist.HasOrigins {
		allowed := []string{}
		for _, origin := range allowlist.Origins {
			allowed = append(allowed, strings.ToLower(origin))
		}
		if !slicesContain(allowed, parsed.origin) {
			issues = append(issues, rawIssue("UI_RAWHTML_ALLOWLIST_DENIED", "Raw HTML src origin is outside the host allowlist."))
		}
	}
	return issues
}

// RawHtmlSourceValidation mirrors RawHtmlSourceValidation.
type RawHtmlSourceValidation struct {
	Code    string
	Message string
}

// ValidateRawHtmlSource mirrors validateRawHtmlSource.
func ValidateRawHtmlSource(kind, value string, allowlist *RawHtmlAllowlist) []RawHtmlSourceValidation {
	var issues []RawIssue
	if kind == "asset" {
		issues = ValidateRawHtmlAsset(value, allowlist)
	} else {
		issues = ValidateRawHtmlSrc(value, allowlist)
	}
	out := make([]RawHtmlSourceValidation, len(issues))
	for i, item := range issues {
		out[i] = RawHtmlSourceValidation{Code: item.Code, Message: item.Message}
	}
	return out
}

func escapeText(value string) string {
	value = strings.ReplaceAll(value, "&", "&amp;")
	value = strings.ReplaceAll(value, "<", "&lt;")
	value = strings.ReplaceAll(value, ">", "&gt;")
	return value
}

func escapeAttribute(value string) string {
	value = strings.ReplaceAll(value, "&", "&amp;")
	value = strings.ReplaceAll(value, "<", "&lt;")
	value = strings.ReplaceAll(value, ">", "&gt;")
	value = strings.ReplaceAll(value, "\"", "&quot;")
	value = strings.ReplaceAll(value, "'", "&#39;")
	return value
}

func isSafeHref(value string) bool {
	lower := strings.ToLower(strings.TrimSpace(value))
	if strings.HasPrefix(lower, "#") || strings.HasPrefix(lower, "/") {
		return !strings.HasPrefix(lower, "//")
	}
	return strings.HasPrefix(lower, "https://") || strings.HasPrefix(lower, "http://") ||
		strings.HasPrefix(lower, "mailto:") || strings.HasPrefix(lower, "tel:")
}

func isForbiddenHref(value string) bool {
	lower := strings.ToLower(strings.TrimSpace(value))
	for _, prefix := range []string{"javascript:", "data:", "vbscript:", "file:", "filesystem:", "//"} {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	return false
}

func hrefAllowed(value string, allowlist *RawHtmlAllowlist) bool {
	lower := strings.ToLower(strings.TrimSpace(value))
	if strings.HasPrefix(lower, "https://") || strings.HasPrefix(lower, "http://") {
		match := hrefSchemeRe.FindStringSubmatch(lower)
		if match == nil {
			return false
		}
		origin := match[1] + "://" + match[2]
		if allowlist == nil || !allowlist.HasOrigins {
			return false
		}
		for _, item := range allowlist.Origins {
			if strings.ToLower(item) == origin {
				return true
			}
		}
		return false
	}
	return true
}

func imgSrcAllowed(value string, allowlist *RawHtmlAllowlist) bool {
	lower := strings.ToLower(strings.TrimSpace(value))
	if strings.HasPrefix(lower, "https://") || strings.HasPrefix(lower, "http://") {
		match := hrefSchemeRe.FindStringSubmatch(lower)
		if match == nil {
			return false
		}
		origin := match[1] + "://" + match[2]
		if allowlist == nil || !allowlist.HasOrigins {
			return false
		}
		for _, item := range allowlist.Origins {
			if strings.ToLower(item) == origin {
				return true
			}
		}
		return false
	}
	return allowlist != nil && allowlist.HasAssets && slicesContain(allowlist.Assets, value)
}

type parsedAttribute struct {
	name  string
	value string
}

type tagToken struct {
	kind        string // "text" | "open" | "close"
	text        string
	name        string
	attrs       []parsedAttribute
	selfClosing bool
}

// skipJSWhitespace advances past ECMAScript whitespace code points (the set
// matched by /\s/ in the TS reference).
func skipJSWhitespace(source string, index int) int {
	for index < len(source) {
		r, size := utf8.DecodeRuneInString(source[index:])
		if !expressions.IsJSWhitespace(r) {
			break
		}
		index += size
	}
	return index
}

func parseRawHtmlAttributes(source string, start int) (attrs []parsedAttribute, end int, errIssue *RawIssue) {
	attrs = []parsedAttribute{}
	index := start
	for index < len(source) {
		index = skipJSWhitespace(source, index)
		if index >= len(source) {
			issue := rawIssue("UI_RAWHTML_INVALID", "Unclosed tag.")
			return nil, 0, &issue
		}
		if source[index] == '>' || strings.HasPrefix(source[index:], "/>") {
			return attrs, index, nil
		}
		nameMatch := rawHTMLAttrNameRe.FindString(source[index:])
		if nameMatch == "" {
			issue := rawIssue("UI_RAWHTML_INVALID", "Malformed attribute.")
			return nil, 0, &issue
		}
		name := strings.ToLower(nameMatch)
		index += len(nameMatch)
		index = skipJSWhitespace(source, index)
		value := ""
		if index < len(source) && source[index] == '=' {
			index++
			index = skipJSWhitespace(source, index)
			if index < len(source) && (source[index] == '"' || source[index] == '\'') {
				quote := source[index]
				index++
				endIdx := strings.IndexByte(source[index:], quote)
				if endIdx == -1 {
					issue := rawIssue("UI_RAWHTML_INVALID", "Unclosed attribute value.")
					return nil, 0, &issue
				}
				value = source[index : index+endIdx]
				index = index + endIdx + 1
			} else {
				unquoted := rawHTMLUnquotedValueRe.FindString(source[index:])
				if unquoted == "" {
					issue := rawIssue("UI_RAWHTML_INVALID", "Malformed attribute value.")
					return nil, 0, &issue
				}
				value = unquoted
				index += len(unquoted)
			}
		}
		attrs = append(attrs, parsedAttribute{name: name, value: value})
	}
	issue := rawIssue("UI_RAWHTML_INVALID", "Unclosed tag.")
	return nil, 0, &issue
}

func tokenizeHTML(html string) ([]tagToken, []RawIssue) {
	tokens := []tagToken{}
	index := 0
	textStart := 0
	flushText := func(end int) {
		if end > textStart {
			tokens = append(tokens, tagToken{kind: "text", text: html[textStart:end]})
		}
	}
	for index < len(html) {
		ltRel := strings.IndexByte(html[index:], '<')
		if ltRel == -1 {
			break
		}
		lt := index + ltRel
		if strings.HasPrefix(html[lt:], "<!--") {
			return nil, []RawIssue{rawIssue("UI_RAWHTML_INVALID", "HTML comments are not allowed.")}
		}
		if strings.HasPrefix(html[lt:], "<!") || strings.HasPrefix(html[lt:], "<?") {
			return nil, []RawIssue{rawIssue("UI_RAWHTML_INVALID", "Doctype or processing instructions are not allowed.")}
		}
		flushText(lt)
		cursor := lt + 1
		cursor = skipJSWhitespace(html, cursor)
		if cursor < len(html) && html[cursor] == '/' {
			cursor++
			nameMatch := rawHTMLTagNameRe.FindString(html[cursor:])
			if nameMatch == "" {
				return nil, []RawIssue{rawIssue("UI_RAWHTML_INVALID", "Malformed closing tag.")}
			}
			cursor += len(nameMatch)
			cursor = skipJSWhitespace(html, cursor)
			if cursor >= len(html) || html[cursor] != '>' {
				return nil, []RawIssue{rawIssue("UI_RAWHTML_INVALID", "Malformed closing tag.")}
			}
			tokens = append(tokens, tagToken{kind: "close", name: strings.ToLower(nameMatch)})
			index = cursor + 1
			textStart = index
			continue
		}
		nameMatch := rawHTMLTagNameRe.FindString(html[cursor:])
		if nameMatch == "" {
			return nil, []RawIssue{rawIssue("UI_RAWHTML_INVALID", "Malformed tag.")}
		}
		name := strings.ToLower(nameMatch)
		attrs, end, errIssue := parseRawHtmlAttributes(html, cursor+len(nameMatch))
		if errIssue != nil {
			return nil, []RawIssue{*errIssue}
		}
		selfClosing := false
		if strings.HasPrefix(html[end:], "/>") {
			selfClosing = true
			end += 2
		} else if end < len(html) && html[end] == '>' {
			end++
		} else {
			return nil, []RawIssue{rawIssue("UI_RAWHTML_INVALID", "Malformed tag.")}
		}
		tokens = append(tokens, tagToken{kind: "open", name: name, attrs: attrs, selfClosing: selfClosing})
		index = end
		textStart = index
	}
	flushText(len(html))
	return tokens, nil
}

// SanitizeResult mirrors SanitizeResult.
type SanitizeResult struct {
	OK          bool
	HTML        string
	Descriptor  *SanitizedRawHtml
	Diagnostics []expressions.Diagnostic
}

func rawErrorResult(issues []RawIssue, path string, hasPath bool) SanitizeResult {
	diagnostics := make([]expressions.Diagnostic, len(issues))
	for i, item := range issues {
		d := expressions.Diagnostic{
			Code:     item.Code,
			Message:  item.Message,
			Severity: "error",
			Source:   "language",
		}
		if hasPath {
			d.Path = path
		}
		diagnostics[i] = d
	}
	return SanitizeResult{OK: false, HTML: "", Diagnostics: diagnostics}
}

// SanitizeOptions mirrors SanitizeOptions.
type SanitizeOptions struct {
	Allowlist *RawHtmlAllowlist
	Path      string
	HasPath   bool
	Mode      string
}

// SanitizeRawHtml mirrors sanitizeRawHtml.
func SanitizeRawHtml(html string, options *SanitizeOptions) SanitizeResult {
	var allowlist *RawHtmlAllowlist
	path := ""
	hasPath := false
	mode := ""
	if options != nil {
		allowlist = options.Allowlist
		path = options.Path
		hasPath = options.HasPath
		mode = options.Mode
	}
	if templatingRe.MatchString(html) {
		return rawErrorResult([]RawIssue{rawIssue("UI_RAWHTML_INVALID", "Templating sequences are not allowed in raw HTML.")}, path, hasPath)
	}
	tokens, issues := tokenizeHTML(html)
	if issues != nil {
		return rawErrorResult(issues, path, hasPath)
	}

	issues = []RawIssue{}
	output := []string{}
	idSet := map[string]bool{}
	stack := []string{}
	skipImgDepth := 0
	skipImgTag := ""
	skipImgNested := 0

	emitOpen := func(name string, attrs []parsedAttribute, selfClosing bool) {
		outAttrs := []parsedAttribute{}
		targetBlank := false
		relValue := ""
		hasRelValue := false
		hrefValue := ""
		hasHrefValue := false
		srcValue := ""
		hasSrcValue := false
		srcDisallowed := false
		droppedHref := false
		seen := map[string]bool{}

		for _, attr := range attrs {
			attrName := attr.name
			if seen[attrName] {
				issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Duplicate attribute '"+attrName+"'."))
				continue
			}
			seen[attrName] = true
			if strings.HasPrefix(attrName, "on") {
				issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Event handler attribute '"+attrName+"' is forbidden."))
				continue
			}
			if attrName == "style" || attrName == "srcdoc" || attrName == "srcset" || attrName == "formaction" ||
				attrName == "contenteditable" || attrName == "tabindex" || attrName == "autofocus" ||
				strings.HasPrefix(attrName, "xlink:") || attrName == "xmlns" || strings.HasPrefix(attrName, "data-") {
				issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Attribute '"+attrName+"' is forbidden."))
				continue
			}
			if attrName == "href" {
				if name != "a" {
					issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Attribute 'href' is only allowed on 'a'."))
					continue
				}
				if isForbiddenHref(attr.value) || !isSafeHref(attr.value) {
					issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Href URL scheme is forbidden."))
					continue
				}
				if !hrefAllowed(attr.value, allowlist) {
					droppedHref = true
					continue
				}
				hrefValue = attr.value
				hasHrefValue = true
				continue
			}
			if attrName == "src" {
				if name != "img" {
					issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Attribute 'src' is only allowed on 'img'."))
					continue
				}
				lower := strings.ToLower(strings.TrimSpace(attr.value))
				if strings.HasPrefix(lower, "javascript:") || strings.HasPrefix(lower, "data:") ||
					strings.HasPrefix(lower, "blob:") || strings.HasPrefix(lower, "file:") ||
					strings.HasPrefix(lower, "//") {
					issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Image src scheme is forbidden."))
					continue
				}
				if !imgSrcAllowed(attr.value, allowlist) {
					srcDisallowed = true
					continue
				}
				srcValue = attr.value
				hasSrcValue = true
				continue
			}
			if attrName == "target" {
				if name != "a" || (attr.value != "_blank" && attr.value != "_self") {
					issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Target attribute is invalid."))
					continue
				}
				if attr.value == "_blank" {
					targetBlank = true
				}
				outAttrs = append(outAttrs, parsedAttribute{name: "target", value: attr.value})
				continue
			}
			if attrName == "rel" {
				if name != "a" {
					issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Attribute 'rel' is only allowed on 'a'."))
					continue
				}
				relValue = attr.value
				hasRelValue = true
				continue
			}
			if attrName == "role" {
				if !allowedRoles[attr.value] {
					issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Role '"+attr.value+"' is not allowed."))
					continue
				}
				outAttrs = append(outAttrs, attr)
				continue
			}
			if allowedAria[attrName] {
				outAttrs = append(outAttrs, attr)
				continue
			}
			if attrName == "id" {
				if len(attr.value) == 0 || idSet[attr.value] || !rawHTMLIdRe.MatchString(attr.value) {
					issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Raw HTML id is invalid or duplicated."))
					continue
				}
				idSet[attr.value] = true
				outAttrs = append(outAttrs, attr)
				continue
			}
			if allowedRawHtmlAttributeSet[attrName] {
				outAttrs = append(outAttrs, attr)
				continue
			}
			issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Attribute '"+attrName+"' is not allowed."))
		}

		if srcDisallowed {
			skipImgDepth = 1
			skipImgTag = name
			skipImgNested = 0
			return
		}
		if droppedHref {
			hasHrefValue = false
		}
		if hasHrefValue {
			outAttrs = append(outAttrs, parsedAttribute{name: "href", value: hrefValue})
		}
		if hasSrcValue {
			outAttrs = append(outAttrs, parsedAttribute{name: "src", value: srcValue})
		}
		if targetBlank {
			merged := "noopener noreferrer"
			if hasRelValue {
				merged = relValue + " noopener noreferrer"
			}
			outAttrs = append(outAttrs, parsedAttribute{name: "rel", value: merged})
		} else if hasRelValue {
			outAttrs = append(outAttrs, parsedAttribute{name: "rel", value: relValue})
		}

		attrText := ""
		for _, attr := range outAttrs {
			attrText += " " + attr.name + "=\"" + escapeAttribute(attr.value) + "\""
		}
		selfClose := ""
		if selfClosing {
			selfClose = " /"
		}
		output = append(output, "<"+name+attrText+selfClose+">")
		if !selfClosing && !voidElements[name] {
			stack = append(stack, name)
		}
	}

	for _, token := range tokens {
		if skipImgDepth > 0 {
			if token.kind == "open" {
				if token.name == skipImgTag && !token.selfClosing {
					skipImgNested++
				}
			} else if token.kind == "close" {
				if token.name == skipImgTag {
					if skipImgNested == 0 {
						skipImgDepth = 0
						skipImgTag = ""
					} else {
						skipImgNested--
					}
				}
			}
			continue
		}
		if token.kind == "text" {
			output = append(output, escapeText(token.text))
			continue
		}
		if token.kind == "open" {
			if !allowedElementSet[token.name] {
				issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Element '"+token.name+"' is not allowed."))
				continue
			}
			emitOpen(token.name, token.attrs, token.selfClosing)
			continue
		}
		if !allowedElementSet[token.name] {
			issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Element '"+token.name+"' is not allowed."))
			continue
		}
		if !voidElements[token.name] {
			top := ""
			if len(stack) > 0 {
				top = stack[len(stack)-1]
				stack = stack[:len(stack)-1]
			} else {
				stack = stack[:0]
			}
			if top != token.name {
				issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Mismatched closing tag '"+token.name+"'."))
				continue
			}
		}
		output = append(output, "</"+token.name+">")
	}
	if len(stack) > 0 {
		issues = append(issues, rawIssue("UI_RAWHTML_INVALID", "Unclosed element '"+stack[len(stack)-1]+"'."))
	}
	if len(issues) > 0 {
		return rawErrorResult(issues, path, hasPath)
	}

	allowedTags := append([]string{}, AllowedRawHtmlElements...)
	allowedAttributes := append([]string{}, AllowedRawHtmlAttributes...)
	htmlOut := strings.Join(output, "")
	descriptor := &SanitizedRawHtml{
		Mode:              "html",
		HTML:              htmlOut,
		AllowedTags:       allowedTags,
		AllowedAttributes: allowedAttributes,
	}
	if mode != "" {
		descriptor.Mode = mode
	}
	return SanitizeResult{OK: true, HTML: htmlOut, Descriptor: descriptor, Diagnostics: []expressions.Diagnostic{}}
}

// IsRawHtmlAllowlist mirrors isRawHtmlAllowlist.
func IsRawHtmlAllowlist(value any) bool {
	_, ok := value.(map[string]any)
	return ok
}

// RawHtmlDiagnostic mirrors rawHtmlDiagnostic.
func RawHtmlDiagnostic(code, message string, path string, hasPath bool) expressions.Diagnostic {
	d := expressions.Diagnostic{
		Code:     code,
		Message:  message,
		Severity: expressions.DiagnosticSeverity(code),
		Source:   expressions.DiagnosticSource(code),
	}
	if hasPath {
		d.Path = path
	}
	return d
}
