// Package jsregex implements the JavaScript regular expression subset used by
// the ui-json v1 schemas, conformance wrapper and form validation rules. It
// matches over UTF-16 code units with ECMAScript semantics for alternation,
// groups (capturing, non-capturing, lookahead, named), character classes,
// quantifiers, anchors and the common escape sequences. It never uses a host
// regex engine, so schemas that rely on lookahead compile and match with the
// same semantics as ECMAScript RegExp (non-unicode mode).
package jsregex

import (
	"fmt"
	"strings"

	"github.com/bitcode-framework/ui-json/go/internal/wtf8"
)

// Regex is a compiled JavaScript-compatible regular expression.
type Regex struct {
	pattern    string
	root       node
	groupCount int
}

// String mirrors RegExp.prototype.source roughly (the original pattern).
func (r *Regex) String() string {
	return r.pattern
}

func runeInRanges(r rune, ranges []runeRange) bool {
	lo, hi := 0, len(ranges)-1
	for lo <= hi {
		mid := int(uint(lo+hi) >> 1)
		current := ranges[mid]
		switch {
		case r < current.lo:
			hi = mid - 1
		case r > current.hi:
			lo = mid + 1
		default:
			return true
		}
	}
	return false
}

// isGroupNameStart mirrors ECMAScript RegExpIdentifierStart: Unicode 17.0
// ID_Start plus $ and _.
func isGroupNameStart(r rune) bool {
	return r == '$' || r == '_' || runeInRanges(r, idStartRanges)
}

// isGroupNamePart mirrors ECMAScript RegExpIdentifierPart: Unicode 17.0
// ID_Continue plus $, ZWNJ and ZWJ.
func isGroupNamePart(r rune) bool {
	return r == '$' || r == '_' || r == '\u200c' || r == '\u200d' || runeInRanges(r, idContinueRanges)
}

func isValidGroupName(name string) bool {
	if name == "" {
		return false
	}
	for i, r := range name {
		if i == 0 {
			if !isGroupNameStart(r) {
				return false
			}
		} else if !isGroupNamePart(r) {
			return false
		}
	}
	return true
}

// decodeRegExpUnicodeEscape decodes a \uXXXX or \u{...} escape at the start of
// src. The returned braced flag is true for \u{...}; ECMAScript only allows a
// surrogate pair formed by two fixed 4-hex \uXXXX escapes (never a \u{...}
// escape, which always denotes a single code point).
func decodeRegExpUnicodeEscape(src []uint16) (value rune, consumed int, braced bool, err error) {
	invalid := fmt.Errorf("invalid regex: Invalid Unicode escape")
	if len(src) < 2 || src[0] != '\\' || src[1] != 'u' {
		return 0, 0, false, invalid
	}
	if len(src) >= 3 && src[2] == '{' {
		end := 3
		for end < len(src) && src[end] != '}' {
			end++
		}
		if end >= len(src) || end == 3 {
			return 0, 0, true, invalid
		}
		var result uint32
		for _, u := range src[3:end] {
			var digit uint32
			switch {
			case u >= '0' && u <= '9':
				digit = uint32(u - '0')
			case u >= 'a' && u <= 'f':
				digit = uint32(u - 'a' + 10)
			case u >= 'A' && u <= 'F':
				digit = uint32(u - 'A' + 10)
			default:
				return 0, 0, true, invalid
			}
			if result > (0x10FFFF-digit)/16 {
				return 0, 0, true, invalid
			}
			result = result*16 + digit
		}
		if result > 0x10FFFF {
			return 0, 0, true, invalid
		}
		return rune(result), end + 1, true, nil
	}
	if len(src) < 6 {
		return 0, 0, false, invalid
	}
	var result uint32
	for _, u := range src[2:6] {
		var digit uint32
		switch {
		case u >= '0' && u <= '9':
			digit = uint32(u - '0')
		case u >= 'a' && u <= 'f':
			digit = uint32(u - 'a' + 10)
		case u >= 'A' && u <= 'F':
			digit = uint32(u - 'A' + 10)
		default:
			return 0, 0, false, invalid
		}
		result = result*16 + digit
	}
	return rune(result), 6, false, nil
}

func decodeGroupName(units []uint16) (string, error) {
	invalidName := fmt.Errorf("invalid regex: Invalid capture group name")
	runes := make([]rune, 0, len(units))
	for i := 0; i < len(units); {
		u := units[i]
		if u == '\\' {
			value, consumed, braced, err := decodeRegExpUnicodeEscape(units[i:])
			if err != nil {
				return "", err
			}
			i += consumed
			if value >= 0xD800 && value <= 0xDBFF {
				// A surrogate pair is only valid as two fixed 4-hex \uXXXX escapes.
				if !braced && i < len(units) && units[i] == '\\' {
					if low, lowConsumed, lowBraced, lowErr := decodeRegExpUnicodeEscape(units[i:]); lowErr == nil && !lowBraced && low >= 0xDC00 && low <= 0xDFFF {
						runes = append(runes, 0x10000+(value-0xD800)*0x400+(low-0xDC00))
						i += lowConsumed
						continue
					}
				}
				return "", invalidName
			}
			if value >= 0xDC00 && value <= 0xDFFF {
				return "", invalidName
			}
			runes = append(runes, value)
			continue
		}
		if u >= 0xD800 && u <= 0xDBFF {
			// A raw surrogate pair must be two raw UTF-16 code units.
			if i+1 < len(units) && units[i+1] >= 0xDC00 && units[i+1] <= 0xDFFF {
				runes = append(runes, 0x10000+(rune(u)-0xD800)*0x400+(rune(units[i+1])-0xDC00))
				i += 2
				continue
			}
			return "", invalidName
		}
		if u >= 0xDC00 && u <= 0xDFFF {
			return "", invalidName
		}
		runes = append(runes, rune(u))
		i++
	}
	return string(runes), nil
}

// scanCaptures counts capturing groups and detects named captures before
// parsing, because a decimal escape is a backreference only when its value
// does not exceed the total number of capturing groups in the pattern and a
// \k escape is a named backreference only when the pattern contains a named
// group (possibly later in the pattern).
func scanCaptures(src []uint16) (int, bool, error) {
	count := 0
	hasNamed := false
	for i := 0; i < len(src); {
		u := src[i]
		if u == '\\' {
			i += 2
			continue
		}
		if u == '[' {
			i++
			if i < len(src) && src[i] == '^' {
				i++
			}
			for i < len(src) {
				if src[i] == '\\' {
					i += 2
					continue
				}
				if src[i] == ']' {
					i++
					break
				}
				i++
			}
			continue
		}
		if u == '(' {
			if i+1 < len(src) && src[i+1] == '?' && i+2 < len(src) && src[i+2] == '<' &&
				(i+3 >= len(src) || (src[i+3] != '=' && src[i+3] != '!')) {
				end := i + 3
				for end < len(src) && src[end] != '>' {
					end++
				}
				if end >= len(src) {
					return 0, false, fmt.Errorf("invalid regex: Invalid group")
				}
				count++
				hasNamed = true
				i = end + 1
				continue
			}
			if !(i+1 < len(src) && src[i+1] == '?') {
				count++
			}
		}
		i++
	}
	return count, hasNamed, nil
}

// Compile parses a JavaScript regular expression pattern.
func Compile(pattern string) (*Regex, error) {
	src := wtf8.Units(pattern)
	groupCount, hasNamedGroup, err := scanCaptures(src)
	if err != nil {
		return nil, err
	}
	parser := &parser{
		src:           src,
		pos:           0,
		groupCount:    groupCount,
		hasNamedGroup: hasNamedGroup,
	}
	root, err := parser.parseAlternation()
	if err != nil {
		return nil, err
	}
	if err := parser.resolveNamedGroups(); err != nil {
		return nil, err
	}
	if parser.pos < len(parser.src) {
		if parser.src[parser.pos] == ')' {
			return nil, fmt.Errorf("invalid regex: Unmatched ')'")
		}
		return nil, fmt.Errorf("invalid regex %q: unexpected character at position %d", pattern, parser.pos)
	}
	return &Regex{pattern: pattern, root: root, groupCount: groupCount}, nil
}

// MatchString reports whether the regular expression matches anywhere in s.
func (r *Regex) MatchString(s string) bool {
	input := wtf8.Units(s)
	ctx := &matchCtx{input: input, captures: make([]captureValue, r.groupCount+1)}
	for start := 0; start <= len(input); start++ {
		for i := range ctx.captures {
			ctx.captures[i] = captureValue{}
		}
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

type captureValue struct {
	matched bool
	start   int
	end     int
}

type matchCtx struct {
	input    []uint16
	captures []captureValue
}

func (ctx *matchCtx) snapshot() []captureValue {
	if len(ctx.captures) == 0 {
		return nil
	}
	out := make([]captureValue, len(ctx.captures))
	copy(out, ctx.captures)
	return out
}

func (ctx *matchCtx) restore(snapshot []captureValue) {
	copy(ctx.captures, snapshot)
}

type node interface {
	match(ctx *matchCtx, pos int, cont func(int) bool) bool
}

type anchorStartNode struct{}
type anchorEndNode struct{}
type dotNode struct{}
type wordBoundaryNode struct{ negated bool }
type literalNode struct{ ch uint16 }
type classNode struct {
	negated bool
	ranges  []unitRange
	classes []byte // 'd','D','w','W','s','S'
}
type seqNode struct{ items []node }
type altNode struct{ options []node }
type groupNode struct {
	child node
	index int
}
type backrefNode struct{ indexes []int }
type lookaheadNode struct {
	child    node
	negative bool
}
type repeatNode struct {
	child          node
	min            int
	max            int // -1 means unbounded
	greedy         bool
	captureIndexes []int
}
type unitRange struct{ lo, hi uint16 }

func isLineTerminator(u uint16) bool {
	return u == 0x000A || u == 0x000D || u == 0x2028 || u == 0x2029
}

func isECMAScriptWhitespace(u uint16) bool {
	switch {
	case u == 0x0009 || u == 0x000A || u == 0x000B || u == 0x000C || u == 0x000D:
		return true
	case u == 0x0020 || u == 0x00A0 || u == 0x1680:
		return true
	case u >= 0x2000 && u <= 0x200A:
		return true
	case u == 0x2028 || u == 0x2029 || u == 0x202F || u == 0x205F || u == 0x3000 || u == 0xFEFF:
		return true
	}
	return false
}

func isWordUnit(u uint16) bool {
	return (u >= 'a' && u <= 'z') || (u >= 'A' && u <= 'Z') || (u >= '0' && u <= '9') || u == '_'
}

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
	if pos >= len(ctx.input) || isLineTerminator(ctx.input[pos]) {
		return false
	}
	return cont(pos + 1)
}

func (n *wordBoundaryNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	before := pos > 0 && isWordUnit(ctx.input[pos-1])
	after := pos < len(ctx.input) && isWordUnit(ctx.input[pos])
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

func matchEscapeClass(class byte, u uint16) bool {
	isDigit := u >= '0' && u <= '9'
	isWord := isDigit || (u >= 'a' && u <= 'z') || (u >= 'A' && u <= 'Z') || u == '_'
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
		return isECMAScriptWhitespace(u)
	case 'S':
		return !isECMAScriptWhitespace(u)
	}
	return false
}

func (n *classNode) matches(u uint16) bool {
	matched := false
	for _, rng := range n.ranges {
		if u >= rng.lo && u <= rng.hi {
			matched = true
			break
		}
	}
	if !matched {
		for _, class := range n.classes {
			if matchEscapeClass(class, u) {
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
		saved := ctx.snapshot()
		if option.match(ctx, pos, cont) {
			return true
		}
		ctx.restore(saved)
	}
	return false
}

func (n *groupNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	saved := ctx.snapshot()
	if n.index <= 0 {
		if n.child.match(ctx, pos, cont) {
			return true
		}
		ctx.restore(saved)
		return false
	}
	if n.child.match(ctx, pos, func(next int) bool {
		prior := ctx.captures[n.index]
		ctx.captures[n.index] = captureValue{matched: true, start: pos, end: next}
		if cont(next) {
			return true
		}
		ctx.captures[n.index] = prior
		return false
	}) {
		return true
	}
	ctx.restore(saved)
	return false
}

func (n *backrefNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	var captured captureValue
	found := false
	for _, index := range n.indexes {
		if index > 0 && index < len(ctx.captures) && ctx.captures[index].matched {
			captured = ctx.captures[index]
			found = true
			break
		}
	}
	if !found {
		return cont(pos)
	}
	length := captured.end - captured.start
	if pos+length > len(ctx.input) {
		return false
	}
	for i := 0; i < length; i++ {
		if ctx.input[pos+i] != ctx.input[captured.start+i] {
			return false
		}
	}
	return cont(pos + length)
}

func (n *lookaheadNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	saved := ctx.snapshot()
	matched := n.child.match(ctx, pos, func(int) bool { return true })
	if n.negative {
		ctx.restore(saved)
		if matched {
			return false
		}
		if cont(pos) {
			return true
		}
		ctx.restore(saved)
		return false
	}
	if !matched {
		ctx.restore(saved)
		return false
	}
	if cont(pos) {
		return true
	}
	ctx.restore(saved)
	return false
}

func (n *repeatNode) match(ctx *matchCtx, pos int, cont func(int) bool) bool {
	saved := ctx.snapshot()
	if n.matchCount(ctx, pos, 0, cont) {
		return true
	}
	ctx.restore(saved)
	return false
}

// matchIteration mirrors ECMAScript RepeatMatcher: before matching the atom for
// an iteration, captures inside the atom are cleared (set to undefined), and if
// the atom fails the previous captures are restored so that leaving the
// repetition observes the captures of the last completed iteration.
func (n *repeatNode) matchIteration(ctx *matchCtx, pos int, cont func(int) bool) bool {
	if len(n.captureIndexes) == 0 {
		return n.child.match(ctx, pos, cont)
	}
	saved := make([]captureValue, len(n.captureIndexes))
	for i, index := range n.captureIndexes {
		saved[i] = ctx.captures[index]
		ctx.captures[index] = captureValue{}
	}
	if n.child.match(ctx, pos, cont) {
		return true
	}
	for i, index := range n.captureIndexes {
		ctx.captures[index] = saved[i]
	}
	return false
}

func (n *repeatNode) matchCount(ctx *matchCtx, pos, count int, cont func(int) bool) bool {
	if count < n.min {
		// ECMAScript RepeatMatcher always performs every mandatory iteration; a
		// zero-width match while min > 0 is allowed and the remaining mandatory
		// iterations must still be attempted (they may consume input or change
		// captures on a later iteration).
		return n.matchIteration(ctx, pos, func(next int) bool {
			return n.matchCount(ctx, next, count+1, cont)
		})
	}
	if n.greedy {
		if n.max < 0 || count < n.max {
			if n.matchIteration(ctx, pos, func(next int) bool {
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
		return n.matchIteration(ctx, pos, func(next int) bool {
			if next == pos {
				return false
			}
			return n.matchCount(ctx, next, count+1, cont)
		})
	}
	return false
}

func collectCaptureIndexes(current node, out []int) []int {
	switch typed := current.(type) {
	case *seqNode:
		for _, item := range typed.items {
			out = collectCaptureIndexes(item, out)
		}
	case *altNode:
		for _, option := range typed.options {
			out = collectCaptureIndexes(option, out)
		}
	case *groupNode:
		if typed.index > 0 {
			out = append(out, typed.index)
		}
		out = collectCaptureIndexes(typed.child, out)
	case *lookaheadNode:
		out = collectCaptureIndexes(typed.child, out)
	case *repeatNode:
		out = collectCaptureIndexes(typed.child, out)
	}
	return out
}

// --- parser ---

type altStep struct {
	id     int
	option int
}

type namedGroupOccurrence struct {
	name    string
	index   int
	altPath []altStep
}

type namedReference struct {
	node *backrefNode
	name string
}

type parser struct {
	src              []uint16
	pos              int
	groupCount       int
	hasNamedGroup    bool
	nextGroupIndex   int
	altCounter       int
	altPath          []altStep
	namedOccurrences []namedGroupOccurrence
	namedReferences  []namedReference
}

func (p *parser) parseAlternation() (node, error) {
	options := []node{}
	p.altCounter++
	altID := p.altCounter
	optionIndex := 0
	for {
		p.altPath = append(p.altPath, altStep{id: altID, option: optionIndex})
		option, err := p.parseSequence()
		p.altPath = p.altPath[:len(p.altPath)-1]
		if err != nil {
			return nil, err
		}
		options = append(options, option)
		if p.pos >= len(p.src) || p.src[p.pos] != '|' {
			break
		}
		p.pos++
		optionIndex++
	}
	if len(options) == 1 {
		return options[0], nil
	}
	return &altNode{options: options}, nil
}

func altPathsOverlap(a, b []altStep) bool {
	for _, stepA := range a {
		for _, stepB := range b {
			if stepA.id == stepB.id && stepA.option != stepB.option {
				return false
			}
		}
	}
	return true
}

func (p *parser) resolveNamedGroups() error {
	byName := map[string][]namedGroupOccurrence{}
	for _, occurrence := range p.namedOccurrences {
		byName[occurrence.name] = append(byName[occurrence.name], occurrence)
	}
	indexesByName := map[string][]int{}
	for name, occurrences := range byName {
		for i := 0; i < len(occurrences); i++ {
			for j := i + 1; j < len(occurrences); j++ {
				if altPathsOverlap(occurrences[i].altPath, occurrences[j].altPath) {
					return fmt.Errorf("invalid regex: Duplicate capture group name")
				}
			}
		}
		indexes := make([]int, len(occurrences))
		for i, occurrence := range occurrences {
			indexes[i] = occurrence.index
		}
		indexesByName[name] = indexes
	}
	for _, reference := range p.namedReferences {
		indexes, ok := indexesByName[reference.name]
		if !ok {
			return fmt.Errorf("invalid regex: Invalid named capture referenced")
		}
		reference.node.indexes = indexes
	}
	return nil
}

func (p *parser) parseSequence() (node, error) {
	items := []node{}
	for p.pos < len(p.src) {
		ch := p.src[p.pos]
		if ch == '|' || ch == ')' {
			break
		}
		atom, quantifiable, err := p.parseAtom()
		if err != nil {
			return nil, err
		}
		if p.quantifierStart() {
			if !quantifiable {
				return nil, fmt.Errorf("invalid regex: Nothing to repeat")
			}
			atom, err = p.parseQuantifier(atom)
			if err != nil {
				return nil, err
			}
		}
		items = append(items, atom)
	}
	return &seqNode{items: items}, nil
}

func (p *parser) parseAtom() (node, bool, error) {
	ch := p.src[p.pos]
	switch ch {
	case '^':
		p.pos++
		return &anchorStartNode{}, false, nil
	case '$':
		p.pos++
		return &anchorEndNode{}, false, nil
	case '.':
		p.pos++
		return &dotNode{}, true, nil
	case '(':
		return p.parseGroup()
	case '[':
		class, err := p.parseClass()
		if err != nil {
			return nil, false, err
		}
		return class, true, nil
	case '\\':
		atom, quantifiable, err := p.parseEscape()
		if err != nil {
			return nil, false, err
		}
		return atom, quantifiable, nil
	case '*', '+', '?':
		return nil, false, fmt.Errorf("invalid regex: Nothing to repeat")
	case '{':
		if _, _, _, ok := p.braceQuantifier(p.pos); ok {
			return nil, false, fmt.Errorf("invalid regex: Nothing to repeat")
		}
		p.pos++
		return &literalNode{ch: ch}, true, nil
	}
	p.pos++
	return &literalNode{ch: ch}, true, nil
}

func (p *parser) parseGroup() (node, bool, error) {
	p.pos++ // consume '('
	capturing := true
	groupName := ""
	named := false
	if p.pos < len(p.src) && p.src[p.pos] == '?' {
		p.pos++
		if p.pos >= len(p.src) {
			return nil, false, fmt.Errorf("invalid regex: Invalid group")
		}
		switch p.src[p.pos] {
		case ':':
			p.pos++
			capturing = false
		case '=':
			p.pos++
			child, err := p.parseAlternation()
			if err != nil {
				return nil, false, err
			}
			if err := p.expectCloseParen(); err != nil {
				return nil, false, err
			}
			return &lookaheadNode{child: child, negative: false}, true, nil
		case '!':
			p.pos++
			child, err := p.parseAlternation()
			if err != nil {
				return nil, false, err
			}
			if err := p.expectCloseParen(); err != nil {
				return nil, false, err
			}
			return &lookaheadNode{child: child, negative: true}, true, nil
		case '<':
			p.pos++
			if p.pos < len(p.src) && (p.src[p.pos] == '=' || p.src[p.pos] == '!') {
				return nil, false, fmt.Errorf("invalid regex: Invalid group")
			}
			start := p.pos
			for p.pos < len(p.src) && p.src[p.pos] != '>' {
				p.pos++
			}
			if p.pos >= len(p.src) || p.pos == start {
				return nil, false, fmt.Errorf("invalid regex: Invalid group")
			}
			name, err := decodeGroupName(p.src[start:p.pos])
			if err != nil {
				return nil, false, err
			}
			if !isValidGroupName(name) {
				return nil, false, fmt.Errorf("invalid regex: Invalid capture group name")
			}
			p.pos++ // consume '>'
			groupName = name
			named = true
		default:
			return nil, false, fmt.Errorf("invalid regex: Invalid group")
		}
	}
	group := &groupNode{}
	if capturing {
		p.nextGroupIndex++
		group.index = p.nextGroupIndex
	}
	if named {
		altPath := append([]altStep(nil), p.altPath...)
		p.namedOccurrences = append(p.namedOccurrences, namedGroupOccurrence{
			name:    groupName,
			index:   group.index,
			altPath: altPath,
		})
	}
	child, err := p.parseAlternation()
	if err != nil {
		return nil, false, err
	}
	if err := p.expectCloseParen(); err != nil {
		return nil, false, err
	}
	group.child = child
	return group, true, nil
}

func (p *parser) expectCloseParen() error {
	if p.pos >= len(p.src) || p.src[p.pos] != ')' {
		return fmt.Errorf("invalid regex: Unterminated group")
	}
	p.pos++
	return nil
}

func (p *parser) hexValue(count int) (uint16, bool) {
	if p.pos+count > len(p.src) {
		return 0, false
	}
	var value uint16
	for i := 0; i < count; i++ {
		u := p.src[p.pos+i]
		var digit uint16
		switch {
		case u >= '0' && u <= '9':
			digit = u - '0'
		case u >= 'a' && u <= 'f':
			digit = u - 'a' + 10
		case u >= 'A' && u <= 'F':
			digit = u - 'A' + 10
		default:
			return 0, false
		}
		value = value*16 + digit
	}
	return value, true
}

func (p *parser) octalEscape(first uint16) uint16 {
	value := first - '0'
	limit := 2
	if first > '3' {
		limit = 1
	}
	for i := 0; i < limit && p.pos < len(p.src) && p.src[p.pos] >= '0' && p.src[p.pos] <= '7'; i++ {
		value = value*8 + (p.src[p.pos] - '0')
		p.pos++
	}
	return value
}

func (p *parser) parseEscape() (node, bool, error) {
	p.pos++ // consume '\\'
	if p.pos >= len(p.src) {
		return nil, false, fmt.Errorf("invalid regex: \\ at end of pattern")
	}
	ch := p.src[p.pos]
	p.pos++
	switch ch {
	case 'b':
		return &wordBoundaryNode{negated: false}, false, nil
	case 'B':
		return &wordBoundaryNode{negated: true}, false, nil
	case 'd', 'D', 'w', 'W', 's', 'S':
		return &classNode{classes: []byte{byte(ch)}}, true, nil
	case 'n':
		return &literalNode{ch: '\n'}, true, nil
	case 'r':
		return &literalNode{ch: '\r'}, true, nil
	case 't':
		return &literalNode{ch: '\t'}, true, nil
	case 'f':
		return &literalNode{ch: '\f'}, true, nil
	case 'v':
		return &literalNode{ch: '\v'}, true, nil
	case '0':
		return &literalNode{ch: p.octalEscape(ch)}, true, nil
	case '1', '2', '3', '4', '5', '6', '7', '8', '9':
		value := int(ch - '0')
		end := p.pos
		overflow := false
		for end < len(p.src) && p.src[end] >= '0' && p.src[end] <= '9' {
			if value <= 1<<30 {
				value = value*10 + int(p.src[end]-'0')
			} else {
				overflow = true
			}
			end++
		}
		if !overflow && value >= 1 && value <= p.groupCount {
			p.pos = end
			return &backrefNode{indexes: []int{value}}, true, nil
		}
		if ch <= '7' {
			return &literalNode{ch: p.octalEscape(ch)}, true, nil
		}
		return &literalNode{ch: ch}, true, nil
	case 'k':
		if p.hasNamedGroup {
			if p.pos >= len(p.src) || p.src[p.pos] != '<' {
				return nil, false, fmt.Errorf("invalid regex: Invalid named reference")
			}
			p.pos++
			start := p.pos
			for p.pos < len(p.src) && p.src[p.pos] != '>' {
				p.pos++
			}
			if p.pos >= len(p.src) {
				return nil, false, fmt.Errorf("invalid regex: Invalid capture group name")
			}
			name, err := decodeGroupName(p.src[start:p.pos])
			if err != nil {
				return nil, false, err
			}
			p.pos++ // consume '>'
			if !isValidGroupName(name) {
				return nil, false, fmt.Errorf("invalid regex: Invalid capture group name")
			}
			referenceNode := &backrefNode{}
			p.namedReferences = append(p.namedReferences, namedReference{node: referenceNode, name: name})
			return referenceNode, true, nil
		}
		return &literalNode{ch: 'k'}, true, nil
	case 'x':
		if value, ok := p.hexValue(2); ok {
			p.pos += 2
			return &literalNode{ch: value}, true, nil
		}
		return &literalNode{ch: 'x'}, true, nil
	case 'u':
		if value, ok := p.hexValue(4); ok {
			p.pos += 4
			return &literalNode{ch: value}, true, nil
		}
		return &literalNode{ch: 'u'}, true, nil
	case 'c':
		if p.pos < len(p.src) {
			next := p.src[p.pos]
			if (next >= 'a' && next <= 'z') || (next >= 'A' && next <= 'Z') {
				p.pos++
				return &literalNode{ch: next % 32}, true, nil
			}
		}
		// ECMAScript Annex B: a \c not followed by a control letter is a
		// literal backslash followed by the next atom ('c').
		p.pos--
		return &literalNode{ch: '\\'}, true, nil
	}
	return &literalNode{ch: ch}, true, nil
}

type classToken struct {
	isClass bool
	class   byte
	ch      uint16
}

func (p *parser) parseClass() (node, error) {
	p.pos++ // consume '['
	class := &classNode{}
	if p.pos < len(p.src) && p.src[p.pos] == '^' {
		class.negated = true
		p.pos++
	}
	tokens := []classToken{}
	closed := false
	for p.pos < len(p.src) {
		ch := p.src[p.pos]
		if ch == ']' {
			p.pos++
			closed = true
			break
		}
		if ch == '\\' {
			token, err := p.parseClassEscape()
			if err != nil {
				return nil, err
			}
			tokens = append(tokens, token)
			continue
		}
		p.pos++
		tokens = append(tokens, classToken{ch: ch})
	}
	if !closed {
		return nil, fmt.Errorf("invalid regex: Unterminated character class")
	}
	for i := 0; i < len(tokens); {
		if tokens[i].isClass {
			class.classes = append(class.classes, tokens[i].class)
			i++
			continue
		}
		if tokens[i].ch == '-' && (i+1 >= len(tokens) || tokens[i+1].isClass || tokens[i+1].ch != '-') {
			class.ranges = append(class.ranges, unitRange{lo: '-', hi: '-'})
			i++
			continue
		}
		if i+2 < len(tokens) && !tokens[i+1].isClass && tokens[i+1].ch == '-' && !tokens[i+2].isClass {
			lo, hi := tokens[i].ch, tokens[i+2].ch
			if hi < lo {
				return nil, fmt.Errorf("invalid regex: Range out of order in character class")
			}
			class.ranges = append(class.ranges, unitRange{lo: lo, hi: hi})
			i += 3
			continue
		}
		if tokens[i].ch == '-' && i+1 < len(tokens) && !tokens[i+1].isClass && tokens[i+1].ch == '-' {
			class.ranges = append(class.ranges, unitRange{lo: '-', hi: '-'})
			i++
			continue
		}
		class.ranges = append(class.ranges, unitRange{lo: tokens[i].ch, hi: tokens[i].ch})
		i++
	}
	return class, nil
}

func (p *parser) parseClassEscape() (classToken, error) {
	p.pos++ // consume '\\'
	if p.pos >= len(p.src) {
		return classToken{}, fmt.Errorf("invalid regex: \\ at end of pattern")
	}
	ch := p.src[p.pos]
	p.pos++
	switch ch {
	case 'd', 'D', 'w', 'W', 's', 'S':
		return classToken{isClass: true, class: byte(ch)}, nil
	case 'b':
		return classToken{ch: '\b'}, nil
	case 'n':
		return classToken{ch: '\n'}, nil
	case 'r':
		return classToken{ch: '\r'}, nil
	case 't':
		return classToken{ch: '\t'}, nil
	case 'f':
		return classToken{ch: '\f'}, nil
	case 'v':
		return classToken{ch: '\v'}, nil
	case '0', '1', '2', '3', '4', '5', '6', '7':
		return classToken{ch: p.octalEscape(ch)}, nil
	case '8', '9':
		return classToken{ch: ch}, nil
	case 'x':
		if value, ok := p.hexValue(2); ok {
			p.pos += 2
			return classToken{ch: value}, nil
		}
		return classToken{ch: 'x'}, nil
	case 'u':
		if value, ok := p.hexValue(4); ok {
			p.pos += 4
			return classToken{ch: value}, nil
		}
		return classToken{ch: 'u'}, nil
	case 'c':
		if p.pos < len(p.src) {
			next := p.src[p.pos]
			if (next >= 'a' && next <= 'z') || (next >= 'A' && next <= 'Z') || (next >= '0' && next <= '9') || next == '_' {
				p.pos++
				return classToken{ch: next % 32}, nil
			}
		}
		// ECMAScript Annex B: a \c not followed by a ClassControlLetter is a
		// literal backslash; 'c' and the following units remain class atoms.
		p.pos--
		return classToken{ch: '\\'}, nil
	}
	return classToken{ch: ch}, nil
}

// braceQuantifier parses {digits}, {digits,} or {digits,digits} starting at
// pos. It returns the position just after the closing brace, the min/max
// bounds and whether a syntactically valid quantifier was found.
func (p *parser) braceQuantifier(pos int) (end, min, max int, ok bool) {
	if pos >= len(p.src) || p.src[pos] != '{' {
		return 0, 0, 0, false
	}
	i := pos + 1
	digitStart := i
	for i < len(p.src) && p.src[i] >= '0' && p.src[i] <= '9' {
		i++
	}
	if i == digitStart {
		return 0, 0, 0, false
	}
	min = atoiUnits(p.src[digitStart:i])
	max = min
	if i < len(p.src) && p.src[i] == ',' {
		i++
		secondStart := i
		for i < len(p.src) && p.src[i] >= '0' && p.src[i] <= '9' {
			i++
		}
		if i == secondStart {
			max = -1
		} else {
			max = atoiUnits(p.src[secondStart:i])
		}
	}
	if i >= len(p.src) || p.src[i] != '}' {
		return 0, 0, 0, false
	}
	return i + 1, min, max, true
}

func (p *parser) quantifierStart() bool {
	if p.pos >= len(p.src) {
		return false
	}
	switch p.src[p.pos] {
	case '*', '+', '?':
		return true
	case '{':
		_, _, _, ok := p.braceQuantifier(p.pos)
		return ok
	}
	return false
}

func (p *parser) parseQuantifier(atom node) (node, error) {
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
		end, minVal, maxVal, ok := p.braceQuantifier(p.pos)
		if !ok {
			return atom, nil
		}
		if maxVal >= 0 && maxVal < minVal {
			return nil, fmt.Errorf("invalid regex: numbers out of order in {} quantifier")
		}
		p.pos = end
		min, max = minVal, maxVal
	default:
		return atom, nil
	}
	greedy := true
	if p.pos < len(p.src) && p.src[p.pos] == '?' {
		greedy = false
		p.pos++
	}
	if p.quantifierStart() {
		return nil, fmt.Errorf("invalid regex: Nothing to repeat")
	}
	return &repeatNode{child: atom, min: min, max: max, greedy: greedy, captureIndexes: collectCaptureIndexes(atom, nil)}, nil
}

func atoiUnits(units []uint16) int {
	out := 0
	for _, u := range units {
		out = out*10 + int(u-'0')
		if out > 1<<30 {
			out = 1 << 30
		}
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
