package conformance

import (
	"regexp"
	"strconv"
	"strings"

	"github.com/bitcode-framework/ui-json/go/style"
)

var documentNodePartRe = regexp.MustCompile(`^([A-Za-z_$][A-Za-z0-9_$]*)(\[([0-9]+)\])?$`)

func resolveDocumentNode(doc any, path string) any {
	current := doc
	for _, part := range strings.Split(path, ".") {
		match := documentNodePartRe.FindStringSubmatch(part)
		if match == nil {
			return nil
		}
		record, ok := asRecord(current)
		if !ok {
			return nil
		}
		value, exists := record[match[1]]
		if !exists {
			return nil
		}
		current = value
		if match[3] != "" {
			items, ok := current.([]any)
			if !ok {
				return nil
			}
			index, err := strconv.Atoi(match[3])
			if err != nil || index < 0 || index >= len(items) {
				return nil
			}
			current = items[index]
		}
	}
	return current
}

func executeStyleCase(caseRecord map[string]any) Actual {
	expectRecord, ok := asRecord(caseRecord["expect"])
	if !ok {
		expectRecord = map[string]any{}
	}
	path := "root"
	if text, ok := expectRecord["path"].(string); ok {
		path = text
	}
	node := resolveDocumentNode(caseRecord["document"], path)
	nodeRecord, ok := asRecord(node)
	if !ok {
		return Actual{Kind: ActualException, Message: "style target path '" + path + "' does not resolve to a node"}
	}
	scopeRecord, ok := asRecord(caseRecord["scope"])
	if !ok {
		scopeRecord = map[string]any{}
	}
	profileInput := caseRecord["profile"]
	var profile *string
	var manifest any
	if text, ok := profileInput.(string); ok {
		value := text
		profile = &value
	} else if record, ok := asRecord(profileInput); ok {
		manifest = record
	}
	scope := BuildScope(scopeRecord, scopeRecord["permissions"])
	styleValue, hasStyle := nodeRecord["style"]
	classNameValue, hasClassName := nodeRecord["className"]
	result := style.ResolveStyle(style.ResolveStyleInput{
		Style:        styleValue,
		HasStyle:     hasStyle,
		ClassName:    classNameValue,
		HasClassName: hasClassName,
		Profile:      profile,
		Manifest:     manifest,
		Scope:        &scope,
		Path:         path,
	})
	var resolvedStyle any
	if result.Style != nil {
		resolvedStyle = result.Style
	}
	return Actual{
		Kind:        ActualStyle,
		Style:       resolvedStyle,
		Diagnostics: result.Diagnostics,
	}
}
