package compiler

import (
	"regexp"
	"strings"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/value"
)

var prefixRE = regexp.MustCompile(`^(\$self|\$parent|\$root|\$index|values|meta|data|services|permissions|args)(?:\.([A-Za-z_$][A-Za-z0-9_$]*)|\[([^\]]+)\])?`)

// ScopePathPrefix returns `root.firstSegment` for a scope path.
func ScopePathPrefix(path string) string {
	match := prefixRE.FindStringSubmatch(path)
	if match == nil {
		return path
	}
	root := match[1]
	if root == "$index" {
		return "$index"
	}
	if match[2] != "" {
		return root + "." + match[2]
	}
	if match[3] != "" {
		return root + "[" + match[3] + "]"
	}
	return root
}

func isArgsPath(path string) bool {
	return path == "args" || strings.HasPrefix(path, "args.") || strings.HasPrefix(path, "args[")
}

func addPath(path string, out map[string]bool, ignoreArgs bool) {
	if ignoreArgs && isArgsPath(path) {
		return
	}
	out[ScopePathPrefix(path)] = true
}

var exprStringKeys = map[string]bool{
	"$if": true, "$for": true, "if": true, "when": true, "items": true,
	"where": true, "key": true, "in": true, "from": true, "to": true,
	"step": true, "switch": true, "expr": true,
}

var astKinds = map[string]bool{"literal": true, "path": true, "op": true, "call": true, "if": true}

func isAstLike(value any) bool {
	record, ok := value.(map[string]any)
	if !ok {
		return false
	}
	kind, ok := record["kind"].(string)
	return ok && astKinds[kind]
}

type ComputedLookup struct {
	Computed map[string]any
	Aliases  map[string]map[string]any
}

var EmptyComputedLookup = ComputedLookup{Computed: map[string]any{}, Aliases: map[string]map[string]any{}}

func collectExpressionDeps(raw any, out map[string]bool, calls map[string]bool, ignoreArgs bool) {
	ast := raw
	if text, ok := raw.(string); ok {
		parsed, err := expressions.ParseExpressionText(text, nil)
		if err != nil {
			return
		}
		ast = parsed
	}
	CollectAstDeps(ast, out, calls, ignoreArgs)
}

func CollectAstDeps(node any, out map[string]bool, calls map[string]bool, ignoreArgs bool) {
	record, ok := node.(map[string]any)
	if !ok {
		return
	}
	kind, _ := record["kind"].(string)
	if kind == "literal" {
		return
	}
	if kind == "path" {
		if path, ok := record["path"].(string); ok {
			addPath(path, out, ignoreArgs)
		}
		return
	}
	if kind == "op" || kind == "call" {
		if kind == "call" {
			if fn, ok := record["fn"].(string); ok {
				calls[fn] = true
			}
		}
		if args, ok := record["args"].([]any); ok {
			for _, arg := range args {
				CollectAstDeps(arg, out, calls, ignoreArgs)
			}
		}
		return
	}
	if kind == "if" {
		CollectAstDeps(record["test"], out, calls, ignoreArgs)
		CollectAstDeps(record["then"], out, calls, ignoreArgs)
		CollectAstDeps(record["else"], out, calls, ignoreArgs)
	}
}

func CollectValueDeps(compiled *value.CompiledValue, out map[string]bool, calls map[string]bool) {
	if compiled == nil {
		return
	}
	switch compiled.Kind {
	case value.KindLiteral:
		return
	case value.KindExpr:
		CollectAstDeps(compiled.AST, out, calls, false)
		return
	case value.KindBind:
		addPath(compiled.Path, out, false)
		return
	case value.KindArray:
		for _, item := range compiled.Items {
			CollectValueDeps(item, out, calls)
		}
		return
	case value.KindObject:
		for _, key := range sortedCompiledKeys(compiled.Object) {
			CollectValueDeps(compiled.Object[key], out, calls)
		}
		return
	}
}

func collectDescriptorDeps(raw any, out map[string]bool, calls map[string]bool) {
	if items, ok := raw.([]any); ok {
		for _, item := range items {
			collectDescriptorDeps(item, out, calls)
		}
		return
	}
	record, ok := raw.(map[string]any)
	if !ok {
		return
	}
	if marker, ok := IsCompiledValueMarker(record); ok {
		if compiled, ok := marker[CompiledValueKey].(*value.CompiledValue); ok {
			CollectValueDeps(compiled, out, calls)
		}
		return
	}
	if hasOwn(record, "$expr") {
		collectExpressionDeps(record["$expr"], out, calls, false)
		return
	}
	if bind, ok := record["$bind"].(string); ok {
		addPath(bind, out, false)
		return
	}
	for _, key := range sortedKeys(record) {
		collectDescriptorDeps(record[key], out, calls)
	}
}

func collectRawWrappers(raw any, out map[string]bool, calls map[string]bool) {
	if items, ok := raw.([]any); ok {
		for _, item := range items {
			collectRawWrappers(item, out, calls)
		}
		return
	}
	record, ok := raw.(map[string]any)
	if !ok {
		return
	}
	if hasOwn(record, "$expr") {
		collectExpressionDeps(record["$expr"], out, calls, false)
		return
	}
	if bind, ok := record["$bind"].(string); ok {
		addPath(bind, out, false)
		return
	}
	if hasOwn(record, "$literal") {
		return
	}
	for _, key := range sortedKeys(record) {
		collectRawWrappers(record[key], out, calls)
	}
}

func collectCompiledNodeDeps(node CompiledNode, out map[string]bool, calls map[string]bool, lookup ComputedLookup) {
	switch n := node.(type) {
	case *CompiledComponentNode:
		for _, key := range sortedCompiledValueKeys(n.Props) {
			CollectValueDeps(n.Props[key], out, calls)
		}
		for _, binding := range n.Bindings {
			addPath(binding.Path, out, false)
		}
		collectDescriptorDeps(n.Events, out, calls)
		if n.Style != nil {
			collectDescriptorDeps(n.Style, out, calls)
		}
		if n.A11y != nil {
			for _, key := range sortedCompiledValueKeys(n.A11y.LabelParams) {
				CollectValueDeps(n.A11y.LabelParams[key], out, calls)
			}
			for _, key := range sortedCompiledValueKeys(n.A11y.DescriptionParams) {
				CollectValueDeps(n.A11y.DescriptionParams[key], out, calls)
			}
		}
		rules := make([]map[string]any, 0, len(n.ValidationRules)+len(n.FieldRules))
		rules = append(rules, n.ValidationRules...)
		rules = append(rules, n.FieldRules...)
		for _, rule := range rules {
			if when, ok := rule["when"].(map[string]any); ok && hasOwn(when, "$expr") {
				collectExpressionDeps(when["$expr"], out, calls, false)
			}
			if params, ok := rule["params"]; ok && params != nil {
				collectRawWrappers(params, out, calls)
			}
		}
		for _, key := range sortedCompiledValueKeys(n.CallArgs) {
			CollectValueDeps(n.CallArgs[key], out, calls)
		}
		if n.Boundary {
			for _, child := range n.CallChildren {
				collectCompiledNodeDeps(child, out, calls, lookup)
			}
			for _, slotKey := range sortedSlotKeys(n.Slots) {
				slot := n.Slots[slotKey]
				for _, child := range slot.Children {
					collectCompiledNodeDeps(child, out, calls, lookup)
				}
				for _, argKey := range sortedCompiledValueKeys(slot.Args) {
					CollectValueDeps(slot.Args[argKey], out, calls)
				}
			}
			return
		}
		for _, child := range n.Children {
			collectCompiledNodeDeps(child, out, calls, lookup)
		}
		for _, slotKey := range sortedSlotKeys(n.Slots) {
			slot := n.Slots[slotKey]
			for _, child := range slot.Children {
				collectCompiledNodeDeps(child, out, calls, lookup)
			}
			for _, argKey := range sortedCompiledValueKeys(slot.Args) {
				CollectValueDeps(slot.Args[argKey], out, calls)
			}
		}
		return
	case *CompiledIfNode:
		for _, branch := range n.Branches {
			CollectAstDeps(branch.When, out, calls, false)
			for _, child := range branch.Then {
				collectCompiledNodeDeps(child, out, calls, lookup)
			}
		}
		for _, child := range n.Else {
			collectCompiledNodeDeps(child, out, calls, lookup)
		}
		return
	case *CompiledForNode:
		CollectAstDeps(n.Items, out, calls, false)
		if n.HasWhere {
			CollectAstDeps(n.Where, out, calls, false)
		}
		CollectAstDeps(n.ItemKey, out, calls, false)
		for _, child := range n.Children {
			collectCompiledNodeDeps(child, out, calls, lookup)
		}
		for _, child := range n.Empty {
			collectCompiledNodeDeps(child, out, calls, lookup)
		}
		return
	case *CompiledSlotNode:
		for _, argKey := range sortedCompiledValueKeys(n.Args) {
			CollectValueDeps(n.Args[argKey], out, calls)
		}
		for _, child := range n.Fallback {
			collectCompiledNodeDeps(child, out, calls, lookup)
		}
		for _, child := range n.CallChildren {
			collectCompiledNodeDeps(child, out, calls, lookup)
		}
		return
	case *CompiledFragmentNode:
		for _, child := range n.Children {
			collectCompiledNodeDeps(child, out, calls, lookup)
		}
		return
	case *CompiledErrorNode:
		return
	}
}

func sortedCompiledValueKeys(record map[string]*value.CompiledValue) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	for i := 1; i < len(keys); i++ {
		for j := i; j > 0 && expressions.CompareUTF16(keys[j], keys[j-1]) < 0; j-- {
			keys[j], keys[j-1] = keys[j-1], keys[j]
		}
	}
	return keys
}

func sortedSlotKeys(record map[string]CompiledSlot) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	for i := 1; i < len(keys); i++ {
		for j := i; j > 0 && expressions.CompareUTF16(keys[j], keys[j-1]) < 0; j-- {
			keys[j], keys[j-1] = keys[j-1], keys[j]
		}
	}
	return keys
}

func scanComputedRaw(raw any, out map[string]bool, calls map[string]bool) {
	if items, ok := raw.([]any); ok {
		for _, item := range items {
			scanComputedRaw(item, out, calls)
		}
		return
	}
	record, ok := raw.(map[string]any)
	if !ok {
		return
	}
	if hasOwn(record, "$expr") {
		collectExpressionDeps(record["$expr"], out, calls, true)
		return
	}
	if hasOwn(record, "$bind") || hasOwn(record, "$literal") {
		return
	}
	for _, key := range sortedKeys(record) {
		child := record[key]
		if exprStringKeys[key] {
			if _, isBool := child.(bool); isBool {
				continue
			}
			if _, isString := child.(string); isString || isAstLike(child) {
				collectExpressionDeps(child, out, calls, true)
				continue
			}
		}
		scanComputedRaw(child, out, calls)
	}
}

func resolveComputedBody(fn string, lookup ComputedLookup) (any, bool) {
	if hasOwn(lookup.Computed, fn) {
		return lookup.Computed[fn], true
	}
	dot := strings.Index(fn, ".")
	if dot <= 0 {
		return nil, false
	}
	alias := fn[:dot]
	name := fn[dot+1:]
	aliasMap, ok := lookup.Aliases[alias]
	if !ok || !hasOwn(aliasMap, name) {
		return nil, false
	}
	return aliasMap[name], true
}

func scanComputedBody(body any, out map[string]bool, calls map[string]bool) {
	record, ok := body.(map[string]any)
	if !ok {
		return
	}
	if hasOwn(record, "expr") {
		collectExpressionDeps(record["expr"], out, calls, true)
		return
	}
	if hasOwn(record, "steps") {
		scanComputedRaw(record["steps"], out, calls)
	}
}

func ExpandComputedDependencies(out map[string]bool, calls map[string]bool, lookup ComputedLookup) {
	visited := map[string]bool{}
	queue := sortedStringSet(calls)
	for len(queue) > 0 {
		fn := queue[0]
		queue = queue[1:]
		if visited[fn] {
			continue
		}
		visited[fn] = true
		body, ok := resolveComputedBody(fn, lookup)
		if !ok {
			continue
		}
		nested := map[string]bool{}
		scanComputedBody(body, out, nested)
		for _, name := range sortedStringSet(nested) {
			if !visited[name] {
				queue = append(queue, name)
			}
		}
	}
}

func FinalizeDependencies(out map[string]bool) []string {
	return sortedStringSet(out)
}

// CollectNodeDependencies computes the static dependency set for a compiled node.
func CollectNodeDependencies(node CompiledNode, lookup *ComputedLookup) []string {
	out := map[string]bool{}
	calls := map[string]bool{}
	effective := EmptyComputedLookup
	if lookup != nil {
		effective = *lookup
	}
	collectCompiledNodeDeps(node, out, calls, effective)
	ExpandComputedDependencies(out, calls, effective)
	return FinalizeDependencies(out)
}
