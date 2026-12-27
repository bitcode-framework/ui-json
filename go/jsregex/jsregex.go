// Package jsregex implements the JavaScript regular expression subset used by
// the ui-json v1 schemas and conformance wrapper. It supports alternation,
// groups (capturing and non-capturing), negative lookahead, character classes,
// quantifiers, anchors and the common escape sequences. It never uses a host
// regex engine, so schemas that rely on lookahead compile and match with the
// same semantics as ECMAScript RegExp.
package jsregex

import (
	"fmt"
	"strings"
)

// Regex is a compiled JavaScript-compatible regular expression.
type Regex struct {
	pattern string
	root    node
	source  []rune
}

// String mirrors RegExp.prototype.source roughly (the original pattern).
func (r *Regex) String() string {
	return r.pattern
}

// Compile parses a JavaScript regular expression pattern.
func Compile(pattern string) (*Regex, error) {
	parser := &parser{src: []rune(pattern), pos: 0}
	root, err := parser.parseAlternation()
	if err != nil {
		return nil, err
	}
	if parser.pos < len(parser.src) {
		return nil, fmt.Errorf("invalid regex %q: unexpected ')' at position %d", pattern, parser.pos)
	}
	return &Regex{pattern: pattern, root: root}, nil
}

// MatchString reports whether the regular expression matches anywhere in s.
func (r *Regex) MatchString(s string) bool {
	input := []rune(s)
	ctx := &matchCtx{input: input}
	if startsWithAnchor(r.root) {
		return r.root.match(ctx, 0, func(int) bool { return true })
	}
	for start := 0; start <= len(input); start++ {
		if r.root.match(ctx, start, func(int) bool { return true }) {
			return true
		}
	}
	return false
}

// MatchStringCompiled compiles and matches, returning an error for invalid patterns.
func MatchStringCompiled(pattern, s string) (bool, error) {
	re, err := Compile(pattern)
	if err != nil {
		return false, err
	}
	return re.MatchString(s), nil
}

type matchCtx struct {
	input []rune
}

type node interface {
	match(ctx *matchCtx, pos int, cont func(int) bool) bool
}

func startsWithAnchor(n node) bool {
	switch v := n.(type) {
	case *altNode:
		if len(v.options) == 0 {
			return false
		}
		return startsWithAnchor(v.options[0])
	case *seqNode:
		if len(v.items) == 0 {
			return false
		}
		return startsWithAnchor(v.items[0])
	case *anchorStartNode:
		return true
	case *groupNode:
		return startsWithAnchor(v.child)
	case *repeatNode:
		return startsWithAnchor(v.child)
	case *lookaheadNode:
		return startsWithAnchor(v.child)
	}
	return false
}

type anchorStartNode struct{}
type anchorEndNode struct{}
type dotNode struct{}
type wordBoundaryNode struct{ negated bool }
type literalNode struct{ ch rune }
type classNode struct {
	negated bool
	ranges  []runeRange
	classes []byte // 'd','D','w','W','s','S'
}
type seqNode struct{ items []node }
type altNode struct{ options []node }
type groupNode struct{ child node }
type lookaheadNode struct {
	child    node
	negative bool
}
type repeatNode struct {
	child  node
	min    int
	max    int // -1 means unbounded
	greedy bool
}
type runeRange struct{ lo, hi rune }

func (n *anchorStartNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	if pos != 0 {
		return false
	}
	return cont(pos)
}

func (n *anchorEndNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	if pos != len(ctx.input) {
		return false
	}
	return cont(pos)
}

func (n *dotNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	if pos >= len(ctx.input) {
		return false
	}
	if ctx.input[pos] == '\n' || ctx.input[pos] == '\r' {
		return false
	}
	return cont(pos + 1)
}

func (n *wordBoundaryNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	isWord := func(r rune) bool {
		return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_'
	}
	before := pos > 0 && isWord(ctx.input[pos-1])
	after := pos < len(ctx.input) && isWord(ctx.input[pos])
	boundary := before != after
	if n.negated {
		boundary = !boundary
	}
	if !boundary {
		return false
	}
	return cont(pos)
}

func (n *literalNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	if pos >= len(ctx.input) || ctx.input[pos] != n.ch {
		return false
	}
	return cont(pos + 1)
}

func matchEscapeClass(class byte, r rune) bool {
	isDigit := r >= '0' && r <= '9'
	isWord := isDigit || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r == '_'
	isSpace := r == ' ' || r == '\t' || r == '\n' || r == '\r' || r == '\f' || r == '\v' || r == 0x00a0 || r == 0xfeff || r == 0x2028 || r == 0x2029
	switch class {
	case 'd':
		return isDigit
	case 'D':
		return !isDigit
	case 'w':
		return isWord
	case 'W':
		return !isWord
	case 's':
		return isSpace
	case 'S':
		return !isSpace
	}
	return false
}

func (n *classNode) matches(r rune) bool {
	matched := false
	for _, rng := range n.ranges {
		if r >= rng.lo && r <= rng.hi {
			matched = true
			break
		}
	}
	if !matched {
		for _, class := range n.classes {
			if matchEscapeClass(class, r) {
				matched = true
				break
			}
		}
	}
	if n.negated {
		return !matched
	}
	return matched
}

func (n *classNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	if pos >= len(ctx.input) {
		return false
	}
	if !n.matches(ctx.input[pos]) {
		return false
	}
	return cont(pos + 1)
}

func (n *seqNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	return n.matchFrom(ctx, 0, pos, cont)
}

func (n *seqNode) matchFrom(ctx *matchCtx, index, pos int, cont func(int) bool) bool {
	if index >= len(n.items) {
		return cont(pos)
	}
	return n.items[index].match(ctx, pos, func(next int) bool {
		return n.matchFrom(ctx, index+1, next, cont)
	})
}

func (n *altNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	for _, option := range n.options {
		if option.match(ctx, pos, cont) {
			return true
		}
	}
	return false
}

func (n *groupNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	return n.child.match(ctx, pos, cont)
}

func (n *lookaheadNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	matched := n.child.match(ctx, pos, func(int) bool { return true })
	if n.negative {
		if matched {
			return false
		}
		return cont(pos)
	}
	if !matched {
		return false
	}
	return cont(pos)
}

func (n *repeatNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	return n.matchCount(ctx, pos, 0, cont)
}

func (n *repeatNode) matchCount(ctx *matchCtx, pos, count int, cont func(int) bool) bool {
	if count < n.min {
		return n.child.match(ctx, pos, func(next int) bool {
			if next == pos && count+1 < n.min {
				// Avoid infinite loop on empty matches; count one empty iteration.
				return n.matchCount(ctx, next, n.min, cont)
			}
			return n.matchCount(ctx, next, count+1, cont)
		})
	}
	if n.greedy {
		if n.max < 0 || count < n.max {
			if n.child.match(ctx, pos, func(next int) bool {
				if next == pos {
					return false
				}
				return n.matchCount(ctx, next, count+1, cont)
			}) {
				return true
			}
		}
		return cont(pos)
	}
	if cont(pos) {
		return true
	}
	if n.max < 0 || count < n.max {
		return n.child.match(ctx, pos, func(next int) bool {
			if next == pos {
				return false
			}
			return n.matchCount(ctx, next, count+1, cont)
		})
	}
	return false
}

// --- parser ---

type parser struct {
	src []rune
	pos int
}

func (p *parser) peek() (rune, bool) {
	if p.pos >= len(p.src) {
		return 0, false
	}
	return p.src[p.pos], true
}

func (p *parser) parseAlternation() (node, error) {
	options := []node{}
	first, err := p.parseSequence()
	if err != nil {
		return nil, err
	}
	options = append(options, first)
	for p.pos < len(p.src) && p.src[p.pos] == '|' {
		p.pos++
		next, err := p.parseSequence()
		if err != nil {
			return nil, err
		}
		options = append(options, next)
	}
	if len(options) == 1 {
		return options[0], nil
	}
	return &altNode{options: options}, nil
}

func (p *parser) parseSequence() (node, error) {
	items := []node{}
	for p.pos < len(p.src) {
		ch := p.src[p.pos]
		if ch == '|' || ch == ')' {
			break
		}
		atom, err := p.parseAtom()
		if err != nil {
			return nil, err
		}
		if atom == nil {
			continue
		}
		atom, err = p.parseQuantifier(atom)
		if err != nil {
			return nil, err
		}
		items = append(items, atom)
	}
	return &seqNode{items: items}, nil
}

func (p *parser) parseAtom() (node, error) {
	ch := p.src[p.pos]
	switch ch {
	case '^':
		p.pos++
		return &anchorStartNode{}, nil
	case '$':
		p.pos++
		return &anchorEndNode{}, nil
	case '.':
		p.pos++
		return &dotNode{}, nil
	case '(':
		return p.parseGroup()
	case '[':
		return p.parseClass()
	case '\\':
		return p.parseEscape()
	case '*', '+', '?':
		return nil, fmt.Errorf("invalid regex: nothing to repeat at position %d", p.pos)
	}
	p.pos++
	return &literalNode{ch: ch}, nil
}

func (p *parser) parseGroup() (node, error) {
	p.pos++ // consume '('
	group := &groupNode{}
	if p.pos < len(p.src) && p.src[p.pos] == '?' {
		p.pos++
		ch, ok := p.peek()
		if !ok {
			return nil, fmt.Errorf("invalid regex: unterminated group")
		}
		switch ch {
		case ':':
			p.pos++
		case '=':
			p.pos++
			child, err := p.parseAlternation()
			if err != nil {
				return nil, err
			}
			if err := p.expectCloseParen(); err != nil {
				return nil, err
			}
			return &lookaheadNode{child: child, negative: false}, nil
		case '!':
			p.pos++
			child, err := p.parseAlternation()
			if err != nil {
				return nil, err
			}
			if err := p.expectCloseParen(); err != nil {
				return nil, err
			}
			return &lookaheadNode{child: child, negative: true}, nil
		default:
			return nil, fmt.Errorf("invalid regex: unsupported group prefix '(?%c'", ch)
		}
	}
	child, err := p.parseAlternation()
	if err != nil {
		return nil, err
	}
	if err := p.expectCloseParen(); err != nil {
		return nil, err
	}
	group.child = child
	return group, nil
}

func (p *parser) expectCloseParen() error {
	if p.pos >= len(p.src) || p.src[p.pos] != ')' {
		return fmt.Errorf("invalid regex: missing ')'")
	}
	p.pos++
	return nil
}

func (p *parser) parseEscape() (node, error) {
	p.pos++ // consume '\\'
	if p.pos >= len(p.src) {
		return nil, fmt.Errorf("invalid regex: trailing backslash")
	}
	ch := p.src[p.pos]
	p.pos++
	switch ch {
	case 'b':
		return &wordBoundaryNode{negated: false}, nil
	case 'B':
		return &wordBoundaryNode{negated: true}, nil
	case 'd', 'D', 'w', 'W', 's', 'S':
		return &classNode{classes: []byte{byte(ch)}}, nil
	case 'n':
		return &literalNode{ch: '\n'}, nil
	case 'r':
		return &literalNode{ch: '\r'}, nil
	case 't':
		return &literalNode{ch: '\t'}, nil
	case 'f':
		return &literalNode{ch: '\f'}, nil
	case 'v':
		return &literalNode{ch: '\v'}, nil
	case '0':
		return &literalNode{ch: 0}, nil
	case 'u':
		// \uXXXX or \u{XXXXX}
		if p.pos < len(p.src) && p.src[p.pos] == '{' {
			p.pos++
			start := p.pos
			for p.pos < len(p.src) && p.src[p.pos] != '}' {
				p.pos++
			}
			if p.pos >= len(p.src) {
				return nil, fmt.Errorf("invalid regex: unterminated \\u{...}")
			}
			hex := string(p.src[start:p.pos])
			p.pos++
			var code rune
			if _, err := fmt.Sscanf(hex, "%x", &code); err != nil {
				return nil, fmt.Errorf("invalid regex: bad \\u{%s}", hex)
			}
			return &literalNode{ch: code}, nil
		}
		if p.pos+4 <= len(p.src) {
			hex := string(p.src[p.pos : p.pos+4])
			var code rune
			if _, err := fmt.Sscanf(hex, "%x", &code); err == nil {
				p.pos += 4
				return &literalNode{ch: code}, nil
			}
		}
		return &literalNode{ch: 'u'}, nil
	case 'x':
		if p.pos+2 <= len(p.src) {
			hex := string(p.src[p.pos : p.pos+2])
			var code rune
			if _, err := fmt.Sscanf(hex, "%x", &code); err == nil {
				p.pos += 2
				return &literalNode{ch: code}, nil
			}
		}
		return &literalNode{ch: 'x'}, nil
	}
	return &literalNode{ch: ch}, nil
}

func (p *parser) parseClass() (node, error) {
	p.pos++ // consume '['
	class := &classNode{}
	if p.pos < len(p.src) && p.src[p.pos] == '^' {
		class.negated = true
		p.pos++
	}
	first := true
	for p.pos < len(p.src) {
		ch := p.src[p.pos]
		if ch == ']' && !first {
			p.pos++
			return class, nil
		}
		first = false
		var lo rune
		if ch == '\\' {
			l, c, code, err := p.parseClassEscape()
			if err != nil {
				return nil, err
			}
			if c {
				class.classes = append(class.classes, code)
				continue
			}
			lo = l
		} else {
			lo = ch
			p.pos++
		}
		if p.pos+1 < len(p.src) && p.src[p.pos] == '-' && p.src[p.pos+1] != ']' {
			p.pos++ // consume '-'
			var hi rune
			if p.src[p.pos] == '\\' {
				h, c, code, err := p.parseClassEscape()
				if err != nil {
					return nil, err
				}
				if c {
					class.ranges = append(class.ranges, runeRange{lo: lo, hi: lo})
					class.ranges = append(class.ranges, runeRange{lo: '-', hi: '-'})
					class.classes = append(class.classes, code)
					continue
				}
				hi = h
			} else {
				hi = p.src[p.pos]
				p.pos++
			}
			if hi < lo {
				return nil, fmt.Errorf("invalid regex: range out of order in character class")
			}
			class.ranges = append(class.ranges, runeRange{lo: lo, hi: hi})
			continue
		}
		class.ranges = append(class.ranges, runeRange{lo: lo, hi: lo})
	}
	return nil, fmt.Errorf("invalid regex: unterminated character class")
}

func (p *parser) parseClassEscape() (rune, bool, byte, error) {
	p.pos++ // consume '\\'
	if p.pos >= len(p.src) {
		return 0, false, 0, fmt.Errorf("invalid regex: trailing backslash in character class")
	}
	ch := p.src[p.pos]
	p.pos++
	switch ch {
	case 'd', 'D', 'w', 'W', 's', 'S':
		return 0, true, byte(ch), nil
	case 'n':
		return '\n', false, 0, nil
	case 'r':
		return '\r', false, 0, nil
	case 't':
		return '\t', false, 0, nil
	case 'f':
		return '\f', false, 0, nil
	case 'v':
		return '\v', false, 0, nil
	case 'b':
		return '\b', false, 0, nil
	case '0':
		return 0, false, 0, nil
	case 'x':
		if p.pos+2 <= len(p.src) {
			var code rune
			if _, err := fmt.Sscanf(string(p.src[p.pos:p.pos+2]), "%x", &code); err == nil {
				p.pos += 2
				return code, false, 0, nil
			}
		}
		return 'x', false, 0, nil
	case 'u':
		if p.pos+4 <= len(p.src) {
			var code rune
			if _, err := fmt.Sscanf(string(p.src[p.pos:p.pos+4]), "%x", &code); err == nil {
				p.pos += 4
				return code, false, 0, nil
			}
		}
		return 'u', false, 0, nil
	}
	return ch, false, 0, nil
}

func (p *parser) parseQuantifier(atom node) (node, error) {
	if p.pos >= len(p.src) {
		return atom, nil
	}
	var min, max int
	switch p.src[p.pos] {
	case '*':
		min, max = 0, -1
		p.pos++
	case '+':
		min, max = 1, -1
		p.pos++
	case '?':
		min, max = 0, 1
		p.pos++
	case '{':
		saved := p.pos
		p.pos++
		numStart := p.pos
		for p.pos < len(p.src) && p.src[p.pos] >= '0' && p.src[p.pos] <= '9' {
			p.pos++
		}
		if p.pos == numStart {
			p.pos = saved
			return atom, nil
		}
		firstNum := string(p.src[numStart:p.pos])
		minVal := atoi(firstNum)
		maxVal := minVal
		if p.pos < len(p.src) && p.src[p.pos] == ',' {
			p.pos++
			secondStart := p.pos
			for p.pos < len(p.src) && p.src[p.pos] >= '0' && p.src[p.pos] <= '9' {
				p.pos++
			}
			if p.pos == secondStart {
				maxVal = -1
			} else {
				maxVal = atoi(string(p.src[secondStart:p.pos]))
			}
		}
		if p.pos >= len(p.src) || p.src[p.pos] != '}' {
			p.pos = saved
			return atom, nil
		}
		if maxVal >= 0 && maxVal < minVal {
			return nil, fmt.Errorf("invalid regex: numbers out of order in {} quantifier at position %d", saved)
		}
		p.pos++
		min, max = minVal, maxVal
	default:
		return atom, nil
	}
	greedy := true
	if p.pos < len(p.src) && p.src[p.pos] == '?' {
		greedy = false
		p.pos++
	}
	return &repeatNode{child: atom, min: min, max: max, greedy: greedy}, nil
}

func atoi(text string) int {
	out := 0
	for i := 0; i < len(text); i++ {
		out = out*10 + int(text[i]-'0')
	}
	return out
}

// IsSupportedPattern reports whether Compile accepts the pattern.
func IsSupportedPattern(pattern string) bool {
	_, err := Compile(pattern)
	return err == nil
}

// NormalizeForError renders a readable compile error.
func NormalizeForError(err error) string {
	if err == nil {
		return ""
	}
	return strings.TrimSpace(err.Error())
}
