package expressions

import (
	"regexp"
	"strconv"
	"strings"
)

// PathRoots are the allowed path roots (scope roots + sigils).
var PathRoots = map[string]bool{
	"values": true, "meta": true, "data": true, "services": true,
	"permissions": true, "args": true, "$self": true, "$parent": true, "$root": true,
}

// IndexSigils are the allowed bracket index sigils.
var IndexSigils = map[string]bool{
	"$index": true, "$self": true, "$parent": true, "$root": true,
}

// ForbiddenSegments are prototype-pollution property names.
var ForbiddenSegments = map[string]bool{
	"__proto__": true, "constructor": true, "prototype": true,
}

var propertyNameRe = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*$`)
var digitsRe = regexp.MustCompile(`^[0-9]+$`)

// PathAccessor is a property or index accessor.
type PathAccessor struct {
	Kind  string // "property" | "index"
	Name  string
	Value float64
	Sigil string
}

// ParsedPath is a parsed path AST.
type ParsedPath struct {
	Root      string
	Accessors []PathAccessor
}

// PathParseResult mirrors PathParseResult.
type PathParseResult struct {
	OK       bool
	Parsed   ParsedPath
	Message  string
	Position int
}

func pathFail(message string, position int) PathParseResult {
	return PathParseResult{OK: false, Message: message, Position: position}
}

// ParsePath mirrors parsePath in src/expressions/path.ts.
func ParsePath(path any) PathParseResult {
	text, ok := path.(string)
	if !ok {
		return pathFail("Path must be a string.", 0)
	}
	if len(text) == 0 {
		return pathFail("Path must not be empty.", 0)
	}
	cursor := 0
	for cursor < len(text) && text[cursor] != '.' && text[cursor] != '[' {
		cursor++
	}
	rootText := text[:cursor]
	if rootText == "$index" {
		return pathFail("'$index' is not a valid path root; use it as an index accessor.", 0)
	}
	if !PathRoots[rootText] {
		return pathFail("Unknown path root '"+rootText+"'.", 0)
	}
	accessors := []PathAccessor{}
	for cursor < len(text) {
		ch := text[cursor]
		if ch == '.' {
			start := cursor + 1
			end := start
			for end < len(text) && text[end] != '.' && text[end] != '[' {
				end++
			}
			name := text[start:end]
			if len(name) == 0 {
				return pathFail("Empty property segment.", start)
			}
			if !propertyNameRe.MatchString(name) {
				return pathFail("Invalid property segment '"+name+"'.", start)
			}
			if ForbiddenSegments[name] {
				return pathFail("Forbidden property segment '"+name+"'.", start)
			}
			accessors = append(accessors, PathAccessor{Kind: "property", Name: name})
			cursor = end
		} else if ch == '[' {
			close := strings.IndexByte(text[cursor+1:], ']')
			if close == -1 {
				return pathFail("Unterminated index accessor.", cursor)
			}
			close += cursor + 1
			inner := text[cursor+1 : close]
			if len(inner) == 0 {
				return pathFail("Empty index accessor.", cursor+1)
			}
			if IndexSigils[inner] {
				accessors = append(accessors, PathAccessor{Kind: "index", Sigil: inner})
			} else if digitsRe.MatchString(inner) {
				value, err := strconv.ParseFloat(inner, 64)
				if err != nil || value > maxSafeInteger || value < 0 {
					return pathFail("Invalid index '"+inner+"'; must be a non-negative safe integer.", cursor+1)
				}
				accessors = append(accessors, PathAccessor{Kind: "index", Value: value})
			} else {
				return pathFail("Invalid index '"+inner+"'.", cursor+1)
			}
			cursor = close + 1
		} else {
			return pathFail("Unexpected character '"+string(ch)+"'.", cursor)
		}
	}
	return PathParseResult{OK: true, Parsed: ParsedPath{Root: rootText, Accessors: accessors}}
}

const maxSafeInteger = 9007199254740991.0

// IsValidPath reports whether path parses.
func IsValidPath(path any) bool {
	return ParsePath(path).OK
}

// CanonicalPath mirrors canonicalPath.
func CanonicalPath(parsed ParsedPath) string {
	var b strings.Builder
	b.WriteString(parsed.Root)
	for _, accessor := range parsed.Accessors {
		if accessor.Kind == "property" {
			b.WriteByte('.')
			b.WriteString(accessor.Name)
		} else {
			b.WriteByte('[')
			if accessor.Sigil != "" {
				b.WriteString(accessor.Sigil)
			} else {
				b.WriteString(FormatJSNumber(accessor.Value))
			}
			b.WriteByte(']')
		}
	}
	return b.String()
}
