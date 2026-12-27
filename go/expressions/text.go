package expressions

import (
	"regexp"
	"strconv"
	"strings"

	"github.com/bitcode-framework/ui-json/go/internal/wtf8"
)

const (
	TextExpressionMaxLength       = 4096
	TextExpressionMaxParseNesting = 256
	maxLambdaDepth                = 2
	lambdaArgumentIndex           = 1
)

// ParseExpressionTextOptions mirrors ParseExpressionTextOptions.
type ParseExpressionTextOptions struct {
	MaxLength *float64
}

type textToken struct {
	kind  string
	value string
}

var textForbiddenKeywords = map[string]bool{
	"undefined": true, "typeof": true, "new": true, "this": true, "function": true,
	"let": true, "var": true, "const": true, "if": true, "else": true, "for": true,
	"while": true, "return": true, "export": true, "import": true, "eval": true,
	"NaN": true, "Infinity": true,
}

var reservedLambdaParams = map[string]bool{
	"event": true, "value": true, "result": true, "route": true,
}

var multiCharTokens = []string{"?.", "=>", "==", "!=", ">=", "<=", "&&", "||", "??"}

var singleCharTokens = map[byte]bool{
	'.': true, ',': true, '(': true, ')': true, '[': true, ']': true, '?': true,
	':': true, '+': true, '-': true, '*': true, '/': true, '%': true, '>': true,
	'<': true, '!': true,
}

var (
	textNumberLiteralRe = regexp.MustCompile(`^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$`)
	textDigitsRe        = regexp.MustCompile(`^[0-9]+$`)
	textCanonicalPropRe = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*$`)
)

func textSyntaxError(message string) error {
	return ExprError("EXPR_TEXT_SYNTAX", message, nil)
}

func textPathMalformed(message string) error {
	return ExprError("EXPR_PATH_MALFORMED", message, nil)
}

func isDigitByte(ch byte, ok bool) bool {
	return ok && ch >= '0' && ch <= '9'
}

func isIdentStartByte(ch byte) bool {
	return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch == '_'
}

func isIdentPartByte(ch byte) bool {
	return isIdentStartByte(ch) || (ch >= '0' && ch <= '9')
}

func isHexDigitByte(ch byte) bool {
	return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F')
}

func byteAt(text string, i int) (byte, bool) {
	if i < 0 || i >= len(text) {
		return 0, false
	}
	return text[i], true
}

func allowsSignedNumber(previous *textToken) bool {
	if previous == nil {
		return true
	}
	switch previous.kind {
	case "number", "string", "ident", "sigil":
		return false
	case "punct":
		if previous.value == ")" || previous.value == "]" {
			return false
		}
	}
	return true
}

func scanTextNumber(text string, start int, signed bool) (int, error) {
	i := start
	if signed {
		i++
	}
	digitStart := i
	for {
		ch, ok := byteAt(text, i)
		if !isDigitByte(ch, ok) {
			break
		}
		i++
	}
	if i == digitStart {
		return 0, textSyntaxError("Invalid number literal.")
	}
	if ch, ok := byteAt(text, i); ok && ch == '.' {
		i++
		fractionStart := i
		for {
			c, ok := byteAt(text, i)
			if !isDigitByte(c, ok) {
				break
			}
			i++
		}
		if i == fractionStart {
			return 0, textSyntaxError("Invalid number literal.")
		}
	}
	if ch, ok := byteAt(text, i); ok && (ch == 'e' || ch == 'E') {
		i++
		if c, ok := byteAt(text, i); ok && (c == '+' || c == '-') {
			i++
		}
		exponentStart := i
		for {
			c, ok := byteAt(text, i)
			if !isDigitByte(c, ok) {
				break
			}
			i++
		}
		if i == exponentStart {
			return 0, textSyntaxError("Invalid number literal.")
		}
	}
	return i, nil
}

func scanTextString(text string, start int) (string, int, error) {
	quote := text[start]
	i := start + 1
	var out []byte
	for i < len(text) {
		ch := text[i]
		if ch == quote {
			return string(out), i + 1, nil
		}
		if ch == '\\' {
			i++
			if i >= len(text) {
				return "", 0, textSyntaxError("Unterminated string literal.")
			}
			esc := text[i]
			switch esc {
			case '"', '\'', '\\', '/':
				out = append(out, esc)
				i++
				continue
			case 'b':
				out = append(out, '\b')
				i++
				continue
			case 'f':
				out = append(out, '\f')
				i++
				continue
			case 'n':
				out = append(out, '\n')
				i++
				continue
			case 'r':
				out = append(out, '\r')
				i++
				continue
			case 't':
				out = append(out, '\t')
				i++
				continue
			case 'u':
				for j := 1; j <= 4; j++ {
					c, ok := byteAt(text, i+j)
					if !ok || !isHexDigitByte(c) {
						return "", 0, textSyntaxError("Invalid unicode escape in string literal.")
					}
				}
				code, _ := strconv.ParseInt(text[i+1:i+5], 16, 32)
				r := rune(code)
				// Combine UTF-16 surrogate pairs; lone surrogates are kept as WTF-8.
				if code >= 0xD800 && code <= 0xDBFF && i+10 < len(text) && text[i+5] == '\\' && text[i+6] == 'u' {
					valid := true
					for j := 7; j <= 10; j++ {
						if !isHexDigitByte(text[i+j]) {
							valid = false
							break
						}
					}
					if valid {
						low, _ := strconv.ParseInt(text[i+7:i+11], 16, 32)
						if low >= 0xDC00 && low <= 0xDFFF {
							r = rune(0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00))
							i += 6
						}
					}
				}
				out = wtf8.AppendRune(out, r)
				i += 5
				continue
			default:
				return "", 0, textSyntaxError("Invalid escape sequence '\\" + string(esc) + "' in string literal.")
			}
		}
		if ch < 0x20 {
			return "", 0, textSyntaxError("Unescaped control character in string literal.")
		}
		out = append(out, ch)
		i++
	}
	return "", 0, textSyntaxError("Unterminated string literal.")
}

func tokenizeText(text string) ([]textToken, error) {
	tokens := []textToken{}
	i := 0
	var previous *textToken
	push := func(token textToken) {
		tokens = append(tokens, token)
		copied := token
		previous = &copied
	}
	for i < len(text) {
		ch := text[i]
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' {
			i++
			continue
		}
		if ch == '/' && i+1 < len(text) && (text[i+1] == '/' || text[i+1] == '*') {
			return nil, textSyntaxError("Comments are not part of the expression text grammar.")
		}
		if ch == '#' {
			return nil, textSyntaxError("Comments are not part of the expression text grammar.")
		}
		if ch == '"' || ch == '\'' {
			value, end, err := scanTextString(text, i)
			if err != nil {
				return nil, err
			}
			push(textToken{kind: "string", value: value})
			i = end
			continue
		}
		nextCh, hasNext := byteAt(text, i+1)
		if isDigitByte(ch, true) || (ch == '-' && hasNext && nextCh >= '0' && nextCh <= '9' && allowsSignedNumber(previous)) {
			signed := ch == '-'
			end, err := scanTextNumber(text, i, signed)
			if err != nil {
				return nil, err
			}
			push(textToken{kind: "number", value: text[i:end]})
			i = end
			continue
		}
		if isIdentStartByte(ch) {
			end := i + 1
			for end < len(text) && isIdentPartByte(text[end]) {
				end++
			}
			push(textToken{kind: "ident", value: text[i:end]})
			i = end
			continue
		}
		if ch == '$' {
			if i+1 >= len(text) || !isIdentStartByte(text[i+1]) {
				return nil, textSyntaxError("Expected a sigil name after '$'.")
			}
			end := i + 2
			for end < len(text) && isIdentPartByte(text[end]) {
				end++
			}
			push(textToken{kind: "sigil", value: text[i:end]})
			i = end
			continue
		}
		matchedMulti := ""
		for _, op := range multiCharTokens {
			if strings.HasPrefix(text[i:], op) {
				matchedMulti = op
				break
			}
		}
		if matchedMulti != "" {
			push(textToken{kind: "punct", value: matchedMulti})
			i += len(matchedMulti)
			continue
		}
		if singleCharTokens[ch] {
			push(textToken{kind: "punct", value: string(ch)})
			i++
			continue
		}
		if ch == '{' || ch == '}' {
			return nil, textSyntaxError("Object literals are not part of the text grammar.")
		}
		unit := wtf8.Units(text[i:])
		offending := ""
		if len(unit) > 0 {
			offending = wtf8.FromUnits(unit[:1])
		}
		return nil, textSyntaxError("Unexpected character '" + offending + "'.")
	}
	push(textToken{kind: "eof", value: ""})
	return tokens, nil
}

type textAccessor struct {
	kind  string // "property" | "index"
	name  string
	value int
	sigil string
}

type internalNode struct {
	kind      string // literal | identPath | op | call | if | lambda
	literal   any
	base      string
	accessors []textAccessor
	optional  bool
	op        string
	fn        string
	args      []*internalNode
	test      *internalNode
	thenNode  *internalNode
	elseNode  *internalNode
	params    []string
	body      *internalNode
}

type paramBinding struct {
	root          string
	baseAccessors []textAccessor
}

type lambdaSignature struct {
	name          string
	minParams     int
	maxParams     int
	primaryIndex  int
	paramBindings [2]paramBinding
}

var selfBinding = paramBinding{root: "$self"}

func argsParamBinding(name string) paramBinding {
	return paramBinding{
		root:          "args",
		baseAccessors: []textAccessor{{kind: "property", name: name}},
	}
}

var higherOrderSignatures = map[string]lambdaSignature{
	"array.map": {
		name: "array.map", minParams: 1, maxParams: 2, primaryIndex: 0,
		paramBindings: [2]paramBinding{selfBinding, argsParamBinding("index")},
	},
	"array.filter": {
		name: "array.filter", minParams: 1, maxParams: 2, primaryIndex: 0,
		paramBindings: [2]paramBinding{selfBinding, argsParamBinding("index")},
	},
	"array.find": {
		name: "array.find", minParams: 1, maxParams: 2, primaryIndex: 0,
		paramBindings: [2]paramBinding{selfBinding, argsParamBinding("index")},
	},
	"array.reduce": {
		name: "array.reduce", minParams: 2, maxParams: 2, primaryIndex: 1,
		paramBindings: [2]paramBinding{argsParamBinding("acc"), selfBinding},
	},
	"array.sort": {
		name: "array.sort", minParams: 2, maxParams: 2, primaryIndex: 0,
		paramBindings: [2]paramBinding{selfBinding, argsParamBinding("other")},
	},
}

type textParser struct {
	tokens  []textToken
	pos     int
	nesting int
}

func (p *textParser) peek(offset int) textToken {
	idx := p.pos + offset
	if idx < 0 || idx >= len(p.tokens) {
		return textToken{kind: "eof", value: ""}
	}
	return p.tokens[idx]
}

func (p *textParser) next() textToken {
	token := p.peek(0)
	if token.kind != "eof" {
		p.pos++
	}
	return token
}

func (p *textParser) atValue(value string) bool {
	return p.peek(0).value == value
}

func (p *textParser) expectPunct(value string, code string) (textToken, error) {
	token := p.peek(0)
	if token.kind != "punct" || token.value != value {
		got := token.value
		if got == "" {
			got = "end of input"
		}
		message := "Expected '" + value + "', got '" + got + "'."
		if code == "path" {
			return textToken{}, textPathMalformed(message)
		}
		return textToken{}, textSyntaxError(message)
	}
	return p.next(), nil
}

func (p *textParser) parseRoot() (*internalNode, error) {
	if p.peek(0).kind == "eof" {
		return nil, textSyntaxError("Expression text is empty.")
	}
	node, err := p.parseExpression(false)
	if err != nil {
		return nil, err
	}
	if p.peek(0).kind != "eof" {
		return nil, textSyntaxError("Unexpected trailing token '" + p.peek(0).value + "'.")
	}
	return node, nil
}

func (p *textParser) isLambdaStart() bool {
	first := p.peek(0)
	if first.kind == "ident" && p.peek(1).kind == "punct" && p.peek(1).value == "=>" {
		return true
	}
	if !(first.kind == "punct" && first.value == "(") {
		return false
	}
	i := 1
	if p.peek(i).kind == "punct" && p.peek(i).value == ")" {
		return p.peek(i+1).kind == "punct" && p.peek(i+1).value == "=>"
	}
	if p.peek(i).kind != "ident" {
		return false
	}
	i++
	for p.peek(i).kind == "punct" && p.peek(i).value == "," {
		i++
		if p.peek(i).kind != "ident" {
			return false
		}
		i++
	}
	return p.peek(i).kind == "punct" && p.peek(i).value == ")" &&
		p.peek(i+1).kind == "punct" && p.peek(i+1).value == "=>"
}

func (p *textParser) validateLambdaParams(params []string) error {
	seen := map[string]bool{}
	for _, param := range params {
		if param == "true" || param == "false" || param == "null" {
			return textSyntaxError("Invalid lambda parameter '" + param + "'.")
		}
		if textForbiddenKeywords[param] {
			return textSyntaxError("Invalid lambda parameter '" + param + "'.")
		}
		if reservedLambdaParams[param] {
			return textSyntaxError("Lambda parameter '" + param + "' is reserved.")
		}
		if seen[param] {
			return textSyntaxError("Duplicate lambda parameter '" + param + "'.")
		}
		seen[param] = true
	}
	return nil
}

func (p *textParser) parseLambda() (*internalNode, error) {
	params := []string{}
	if p.peek(0).kind == "punct" && p.peek(0).value == "(" {
		p.next()
		if p.peek(0).kind == "punct" && p.peek(0).value == ")" {
			p.next()
		} else {
			for {
				token := p.peek(0)
				if token.kind != "ident" {
					return nil, textSyntaxError("Invalid lambda parameter list.")
				}
				params = append(params, p.next().value)
				if p.peek(0).kind == "punct" && p.peek(0).value == "," {
					p.next()
					continue
				}
				break
			}
			if _, err := p.expectPunct(")", "syntax"); err != nil {
				return nil, err
			}
		}
	} else {
		token := p.peek(0)
		if token.kind != "ident" {
			return nil, textSyntaxError("Invalid lambda parameter.")
		}
		params = append(params, p.next().value)
	}
	if _, err := p.expectPunct("=>", "syntax"); err != nil {
		return nil, err
	}
	if err := p.validateLambdaParams(params); err != nil {
		return nil, err
	}
	body, err := p.parseExpression(false)
	if err != nil {
		return nil, err
	}
	return &internalNode{kind: "lambda", params: params, body: body}, nil
}

func (p *textParser) parseExpression(allowLambda bool) (*internalNode, error) {
	if p.nesting > TextExpressionMaxParseNesting {
		return nil, ExprError(
			"EXPR_TEXT_TOO_LONG",
			"Expression text nesting exceeds the parser limit of "+strconv.Itoa(TextExpressionMaxParseNesting)+".",
			nil,
		)
	}
	p.nesting++
	defer func() { p.nesting-- }()
	if p.isLambdaStart() {
		if !allowLambda {
			return nil, textSyntaxError("Lambdas are only valid as arguments to higher-order builtins; first-class lambdas are not supported.")
		}
		return p.parseLambda()
	}
	return p.parseTernary(allowLambda)
}

func (p *textParser) parseTernary(allowLambda bool) (*internalNode, error) {
	test, err := p.parseCoalesce(allowLambda)
	if err != nil {
		return nil, err
	}
	if !p.atValue("?") {
		return test, nil
	}
	p.next()
	thenNode, err := p.parseExpression(allowLambda)
	if err != nil {
		return nil, err
	}
	if _, err := p.expectPunct(":", "syntax"); err != nil {
		return nil, err
	}
	elseNode, err := p.parseExpression(allowLambda)
	if err != nil {
		return nil, err
	}
	return &internalNode{kind: "if", test: test, thenNode: thenNode, elseNode: elseNode}, nil
}

func (p *textParser) parseCoalesce(allowLambda bool) (*internalNode, error) {
	first, err := p.parseOr(allowLambda)
	if err != nil {
		return nil, err
	}
	if !p.atValue("??") {
		return first, nil
	}
	args := []*internalNode{first}
	for p.atValue("??") {
		p.next()
		arg, err := p.parseOr(allowLambda)
		if err != nil {
			return nil, err
		}
		args = append(args, arg)
	}
	return &internalNode{kind: "op", op: "coalesce", args: args}, nil
}

func (p *textParser) parseOr(allowLambda bool) (*internalNode, error) {
	first, err := p.parseAnd(allowLambda)
	if err != nil {
		return nil, err
	}
	if !p.atValue("||") {
		return first, nil
	}
	args := []*internalNode{first}
	for p.atValue("||") {
		p.next()
		arg, err := p.parseAnd(allowLambda)
		if err != nil {
			return nil, err
		}
		args = append(args, arg)
	}
	return &internalNode{kind: "op", op: "or", args: args}, nil
}

func (p *textParser) parseAnd(allowLambda bool) (*internalNode, error) {
	first, err := p.parseEquality(allowLambda)
	if err != nil {
		return nil, err
	}
	if !p.atValue("&&") {
		return first, nil
	}
	args := []*internalNode{first}
	for p.atValue("&&") {
		p.next()
		arg, err := p.parseEquality(allowLambda)
		if err != nil {
			return nil, err
		}
		args = append(args, arg)
	}
	return &internalNode{kind: "op", op: "and", args: args}, nil
}

func (p *textParser) makeEquality(op string, left, right *internalNode) *internalNode {
	isNull := func(node *internalNode) bool {
		return node.kind == "literal" && node.literal == nil
	}
	var other *internalNode
	if isNull(right) {
		other = left
	} else if isNull(left) {
		other = right
	}
	if other != nil {
		isNullCall := &internalNode{
			kind: "call",
			fn:   "types.isNull",
			args: []*internalNode{other},
		}
		if op == "==" {
			return isNullCall
		}
		return &internalNode{kind: "op", op: "not", args: []*internalNode{isNullCall}}
	}
	opName := "eq"
	if op == "!=" {
		opName = "ne"
	}
	return &internalNode{kind: "op", op: opName, args: []*internalNode{left, right}}
}

func (p *textParser) parseEquality(allowLambda bool) (*internalNode, error) {
	left, err := p.parseComparison(allowLambda)
	if err != nil {
		return nil, err
	}
	for p.atValue("==") || p.atValue("!=") {
		op := "=="
		if p.next().value == "!=" {
			op = "!="
		}
		right, err := p.parseComparison(allowLambda)
		if err != nil {
			return nil, err
		}
		left = p.makeEquality(op, left, right)
	}
	return left, nil
}

func (p *textParser) parseComparison(allowLambda bool) (*internalNode, error) {
	left, err := p.parseAdditive(allowLambda)
	if err != nil {
		return nil, err
	}
	for p.atValue(">") || p.atValue(">=") || p.atValue("<") || p.atValue("<=") {
		opToken := p.next().value
		op := "lte"
		switch opToken {
		case ">":
			op = "gt"
		case ">=":
			op = "gte"
		case "<":
			op = "lt"
		}
		right, err := p.parseAdditive(allowLambda)
		if err != nil {
			return nil, err
		}
		left = &internalNode{kind: "op", op: op, args: []*internalNode{left, right}}
	}
	return left, nil
}

func (p *textParser) parseAdditive(allowLambda bool) (*internalNode, error) {
	left, err := p.parseMultiplicative(allowLambda)
	if err != nil {
		return nil, err
	}
	for p.atValue("+") || p.atValue("-") {
		op := "add"
		if p.next().value == "-" {
			op = "sub"
		}
		right, err := p.parseMultiplicative(allowLambda)
		if err != nil {
			return nil, err
		}
		left = &internalNode{kind: "op", op: op, args: []*internalNode{left, right}}
	}
	return left, nil
}

func (p *textParser) parseMultiplicative(allowLambda bool) (*internalNode, error) {
	left, err := p.parseUnary(allowLambda)
	if err != nil {
		return nil, err
	}
	for p.atValue("*") || p.atValue("/") || p.atValue("%") {
		token := p.next().value
		op := "mod"
		switch token {
		case "*":
			op = "mul"
		case "/":
			op = "div"
		}
		right, err := p.parseUnary(allowLambda)
		if err != nil {
			return nil, err
		}
		left = &internalNode{kind: "op", op: op, args: []*internalNode{left, right}}
	}
	return left, nil
}

func (p *textParser) parseUnary(allowLambda bool) (*internalNode, error) {
	if p.atValue("!") {
		p.next()
		inner, err := p.parseUnary(allowLambda)
		if err != nil {
			return nil, err
		}
		return &internalNode{kind: "op", op: "not", args: []*internalNode{inner}}, nil
	}
	if p.atValue("-") {
		p.next()
		inner, err := p.parseUnary(allowLambda)
		if err != nil {
			return nil, err
		}
		return &internalNode{kind: "op", op: "neg", args: []*internalNode{inner}}, nil
	}
	primary, err := p.parsePrimary(allowLambda)
	if err != nil {
		return nil, err
	}
	return p.parsePostfix(primary)
}

func (p *textParser) isCallAt(offset int) bool {
	i := offset
	if p.peek(i).kind != "ident" {
		return false
	}
	i++
	for p.peek(i).kind == "punct" && p.peek(i).value == "." && p.peek(i+1).kind == "ident" {
		i += 2
	}
	return p.peek(i).kind == "punct" && p.peek(i).value == "("
}

func checkTextPropertyName(name string) error {
	if !textCanonicalPropRe.MatchString(name) {
		return textPathMalformed("Invalid property segment '" + name + "'.")
	}
	if ForbiddenSegments[name] {
		return textPathMalformed("Forbidden property segment '" + name + "'.")
	}
	return nil
}

func (p *textParser) parseBracketAccessor(node *internalNode) error {
	token := p.peek(0)
	switch token.kind {
	case "string":
		p.next()
		if !textCanonicalPropRe.MatchString(token.value) {
			return textPathMalformed("Quoted path key '" + token.value + "' cannot be represented in canonical path syntax.")
		}
		if ForbiddenSegments[token.value] {
			return textPathMalformed("Forbidden property segment '" + token.value + "'.")
		}
		if _, err := p.expectPunct("]", "path"); err != nil {
			return err
		}
		node.accessors = append(node.accessors, textAccessor{kind: "property", name: token.value})
		return nil
	case "number":
		p.next()
		if !textDigitsRe.MatchString(token.value) {
			return textPathMalformed("Invalid index '" + token.value + "'; text paths accept non-negative safe integers.")
		}
		value, err := strconv.ParseFloat(token.value, 64)
		if err != nil || value > maxSafeInteger || value < 0 {
			return textPathMalformed("Invalid index '" + token.value + "'; text paths accept non-negative safe integers.")
		}
		if _, err := p.expectPunct("]", "path"); err != nil {
			return err
		}
		node.accessors = append(node.accessors, textAccessor{kind: "index", value: int(value)})
		return nil
	case "sigil":
		p.next()
		if !IndexSigils[token.value] {
			return textPathMalformed("Invalid index sigil '" + token.value + "'.")
		}
		if _, err := p.expectPunct("]", "path"); err != nil {
			return err
		}
		node.accessors = append(node.accessors, textAccessor{kind: "index", sigil: token.value})
		return nil
	default:
		return textPathMalformed("Text path brackets accept only numeric indexes, index sigils or simple quoted keys.")
	}
}

func (p *textParser) parsePostfix(node *internalNode) (*internalNode, error) {
	if node.kind != "identPath" {
		token := p.peek(0)
		if token.kind == "punct" && (token.value == "." || token.value == "?." || token.value == "[" || token.value == "(") {
			return nil, textSyntaxError("Postfix access is only valid on path expressions.")
		}
		return node, nil
	}
	for {
		token := p.peek(0)
		if token.kind == "punct" && (token.value == "." || token.value == "?.") {
			optionalAccess := token.value == "?."
			p.next()
			prop := p.peek(0)
			if prop.kind != "ident" {
				if optionalAccess && prop.kind == "punct" && prop.value == "(" {
					return nil, textSyntaxError("Optional call syntax is not part of the text grammar.")
				}
				return nil, textPathMalformed("Expected a property name after dot access.")
			}
			p.next()
			if err := checkTextPropertyName(prop.value); err != nil {
				return nil, err
			}
			if optionalAccess {
				node.optional = true
			}
			node.accessors = append(node.accessors, textAccessor{kind: "property", name: prop.value})
			continue
		}
		if token.kind == "punct" && token.value == "[" {
			p.next()
			if err := p.parseBracketAccessor(node); err != nil {
				return nil, err
			}
			continue
		}
		if token.kind == "punct" && token.value == "(" {
			return nil, textSyntaxError("Method calls on path values are not part of the text grammar.")
		}
		break
	}
	return node, nil
}

func (p *textParser) parseCall() (*internalNode, error) {
	parts := []string{p.next().value}
	for p.peek(0).kind == "punct" && p.peek(0).value == "." && p.peek(1).kind == "ident" {
		p.next()
		parts = append(parts, p.next().value)
	}
	name := strings.Join(parts, ".")
	if !SafeFnNameRe.MatchString(name) {
		return nil, textSyntaxError("Invalid call name '" + name + "'.")
	}
	if _, err := p.expectPunct("(", "syntax"); err != nil {
		return nil, err
	}
	args := []*internalNode{}
	_, higherOrder := higherOrderSignatures[name]
	if !p.atValue(")") {
		for {
			allowLambda := higherOrder && len(args) == lambdaArgumentIndex
			arg, err := p.parseExpression(allowLambda)
			if err != nil {
				return nil, err
			}
			args = append(args, arg)
			if p.atValue(",") {
				p.next()
				continue
			}
			break
		}
	}
	if _, err := p.expectPunct(")", "syntax"); err != nil {
		return nil, err
	}
	if len(parts) == 1 && IsOperatorName(name) {
		if message := ArityError(name, len(args)); message != nil {
			return nil, ExprError("EXPR_OP_ARITY", *message, nil)
		}
		return &internalNode{kind: "op", op: name, args: args}, nil
	}
	return &internalNode{kind: "call", fn: name, args: args}, nil
}

func (p *textParser) parsePrimary(allowLambda bool) (*internalNode, error) {
	token := p.peek(0)
	if token.kind == "number" {
		p.next()
		if !textNumberLiteralRe.MatchString(token.value) {
			return nil, textSyntaxError("Invalid number literal '" + token.value + "'.")
		}
		value, err := strconv.ParseFloat(token.value, 64)
		if err != nil || isNaNOrInf(value) {
			return nil, textSyntaxError("Invalid number literal '" + token.value + "'.")
		}
		if value == 0 {
			value = 0
		}
		return &internalNode{kind: "literal", literal: value}, nil
	}
	if token.kind == "string" {
		p.next()
		return &internalNode{kind: "literal", literal: token.value}, nil
	}
	if token.kind == "ident" {
		if token.value == "true" {
			p.next()
			return &internalNode{kind: "literal", literal: true}, nil
		}
		if token.value == "false" {
			p.next()
			return &internalNode{kind: "literal", literal: false}, nil
		}
		if token.value == "null" {
			p.next()
			return &internalNode{kind: "literal", literal: nil}, nil
		}
		if textForbiddenKeywords[token.value] {
			return nil, textSyntaxError("Keyword '" + token.value + "' is not part of the text grammar.")
		}
		if p.isCallAt(0) {
			return p.parseCall()
		}
		p.next()
		return &internalNode{kind: "identPath", base: token.value}, nil
	}
	if token.kind == "sigil" {
		p.next()
		return &internalNode{kind: "identPath", base: token.value}, nil
	}
	if token.kind == "punct" && token.value == "(" {
		p.next()
		inner, err := p.parseExpression(allowLambda)
		if err != nil {
			return nil, err
		}
		if _, err := p.expectPunct(")", "syntax"); err != nil {
			return nil, err
		}
		return inner, nil
	}
	if token.kind == "punct" && token.value == "[" {
		return nil, textSyntaxError("Array literals are not part of the text grammar.")
	}
	shown := token.value
	if shown == "" {
		shown = "end of input"
	}
	return nil, textSyntaxError("Unexpected token '" + shown + "'.")
}

type canonicalContext struct {
	env             map[string]paramBinding
	lambdaDepth     int
	primaryParam    string
	hasPrimaryParam bool
}

func canonicalizeTextNode(node *internalNode, ctx canonicalContext) (any, error) {
	switch node.kind {
	case "literal":
		return map[string]any{"kind": "literal", "value": node.literal}, nil
	case "identPath":
		return canonicalizeTextPath(node, ctx)
	case "op":
		args := make([]any, len(node.args))
		for i, arg := range node.args {
			value, err := canonicalizeTextNode(arg, ctx)
			if err != nil {
				return nil, err
			}
			args[i] = value
		}
		return map[string]any{"kind": "op", "op": node.op, "args": args}, nil
	case "if":
		test, err := canonicalizeTextNode(node.test, ctx)
		if err != nil {
			return nil, err
		}
		thenValue, err := canonicalizeTextNode(node.thenNode, ctx)
		if err != nil {
			return nil, err
		}
		elseValue, err := canonicalizeTextNode(node.elseNode, ctx)
		if err != nil {
			return nil, err
		}
		return map[string]any{"kind": "if", "test": test, "then": thenValue, "else": elseValue}, nil
	case "call":
		return canonicalizeTextCall(node, ctx)
	case "lambda":
		return nil, textSyntaxError("Lambdas are only valid as arguments to higher-order builtins; first-class lambdas are not supported.")
	}
	return nil, textSyntaxError("Unexpected node.")
}

func canonicalizeTextCall(node *internalNode, ctx canonicalContext) (any, error) {
	signature, hasSignature := higherOrderSignatures[node.fn]
	args := make([]any, 0, len(node.args))
	for i, arg := range node.args {
		if hasSignature && i == lambdaArgumentIndex && arg.kind == "lambda" {
			value, err := canonicalizeLambda(arg, signature, ctx)
			if err != nil {
				return nil, err
			}
			args = append(args, value)
			continue
		}
		value, err := canonicalizeTextNode(arg, ctx)
		if err != nil {
			return nil, err
		}
		args = append(args, value)
	}
	return map[string]any{"kind": "call", "fn": node.fn, "args": args}, nil
}

func canonicalizeLambda(lambda *internalNode, signature lambdaSignature, ctx canonicalContext) (any, error) {
	newDepth := ctx.lambdaDepth + 1
	if newDepth > maxLambdaDepth {
		return nil, ExprError(
			"EXPR_TEXT_LAMBDA_DEPTH",
			"Lambda nesting depth "+strconv.Itoa(newDepth)+" exceeds maximum depth "+strconv.Itoa(maxLambdaDepth)+".",
			nil,
		)
	}
	count := len(lambda.params)
	if count < signature.minParams || count > signature.maxParams {
		expected := strconv.Itoa(signature.minParams)
		if signature.minParams != signature.maxParams {
			expected = strconv.Itoa(signature.minParams) + ".." + strconv.Itoa(signature.maxParams)
		}
		return nil, ExprError(
			"EXPR_CALL_ARG_TYPE",
			signature.name+" lambda expects "+expected+" parameter(s), got "+strconv.Itoa(count)+".",
			nil,
		)
	}
	env := map[string]paramBinding{}
	if newDepth > 1 && ctx.hasPrimaryParam {
		env[ctx.primaryParam] = paramBinding{root: "$parent"}
	}
	for i, param := range lambda.params {
		if i >= len(signature.paramBindings) {
			continue
		}
		env[param] = signature.paramBindings[i]
	}
	bodyCtx := canonicalContext{
		env:             env,
		lambdaDepth:     newDepth,
		primaryParam:    lambda.params[signature.primaryIndex],
		hasPrimaryParam: true,
	}
	return canonicalizeTextNode(lambda.body, bodyCtx)
}

func canonicalizeTextPath(node *internalNode, ctx canonicalContext) (any, error) {
	var root string
	var baseAccessors []textAccessor
	if strings.HasPrefix(node.base, "$") {
		if node.base == "$index" {
			return nil, textPathMalformed("'$index' is only usable as a bracket index, not as a path root.")
		}
		if node.base == "$self" || node.base == "$parent" || node.base == "$root" {
			root = node.base
		} else {
			return nil, textPathMalformed("Unknown path root '" + node.base + "'.")
		}
	} else {
		binding, hasBinding := ctx.env[node.base]
		if hasBinding {
			root = binding.root
			baseAccessors = binding.baseAccessors
		} else if PathRoots[node.base] {
			root = node.base
		} else {
			return nil, textPathMalformed("Unknown path root '" + node.base + "'.")
		}
	}
	accessors := make([]textAccessor, 0, len(baseAccessors)+len(node.accessors))
	accessors = append(accessors, baseAccessors...)
	accessors = append(accessors, node.accessors...)
	path := root
	for _, accessor := range accessors {
		if accessor.kind == "property" {
			if ForbiddenSegments[accessor.name] {
				return nil, textPathMalformed("Forbidden property segment '" + accessor.name + "'.")
			}
			path += "." + accessor.name
		} else if accessor.sigil != "" {
			path += "[" + accessor.sigil + "]"
		} else {
			path += "[" + strconv.Itoa(accessor.value) + "]"
		}
	}
	out := map[string]any{"kind": "path", "path": path}
	if node.optional {
		out["optional"] = true
	}
	return out, nil
}

func astDepth(node any, depth int) int {
	record, ok := node.(map[string]any)
	if !ok {
		return depth
	}
	switch record["kind"] {
	case "literal", "path":
		return depth
	case "op", "call":
		max := depth
		if args, ok := record["args"].([]any); ok {
			for _, arg := range args {
				childDepth := astDepth(arg, depth+1)
				if childDepth > max {
					max = childDepth
				}
			}
		}
		return max
	case "if":
		max := depth
		for _, child := range []any{record["test"], record["then"], record["else"]} {
			childDepth := astDepth(child, depth+1)
			if childDepth > max {
				max = childDepth
			}
		}
		return max
	}
	return depth
}

// ParseExpressionText mirrors parseExpressionText in src/expressions/text.ts.
func ParseExpressionText(text string, options *ParseExpressionTextOptions) (any, error) {
	maxLength := float64(TextExpressionMaxLength)
	if options != nil && options.MaxLength != nil && !isNaNOrInf(*options.MaxLength) && *options.MaxLength >= 0 {
		maxLength = *options.MaxLength
	}
	length := UTF16Len(text)
	if float64(length) > maxLength {
		return nil, ExprError(
			"EXPR_TEXT_TOO_LONG",
			"Expression text length "+strconv.Itoa(length)+" exceeds the maximum of "+FormatJSNumber(maxLength)+" UTF-16 code units.",
			nil,
		)
	}
	tokens, err := tokenizeText(text)
	if err != nil {
		return nil, err
	}
	parser := &textParser{tokens: tokens}
	internal, err := parser.parseRoot()
	if err != nil {
		return nil, err
	}
	canonical, err := canonicalizeTextNode(internal, canonicalContext{env: map[string]paramBinding{}})
	if err != nil {
		return nil, err
	}
	depth := astDepth(canonical, 0)
	if depth > ExprMaxDepth {
		return nil, ExprError(
			"EXPR_TEXT_TOO_LONG",
			"Canonical expression AST depth "+strconv.Itoa(depth)+" exceeds the maximum of "+strconv.Itoa(ExprMaxDepth)+".",
			nil,
		)
	}
	return canonical, nil
}
