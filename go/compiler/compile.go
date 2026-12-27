package compiler

import (
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/bitcode-framework/ui-json/go/components"
	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/form"
	"github.com/bitcode-framework/ui-json/go/profile"
	"github.com/bitcode-framework/ui-json/go/style"
	"github.com/bitcode-framework/ui-json/go/validation"
	"github.com/bitcode-framework/ui-json/go/value"
)

type resolvedComponentInfo struct {
	manifest *components.NormalizedManifest
	version  *string
	builtin  bool
}

type boundaryInfo struct {
	key      string
	callArgs map[string]*value.CompiledValue
}

type logicModuleBody struct {
	computed map[string]any
	handlers map[string]any
}

type docLogicIndex struct {
	inlineComputed map[string]any
	inlineHandlers map[string]any
	aliasModules   map[string]*logicModuleBody
}

type docScope struct {
	allowedFunctions map[string]bool
	computedLookup   ComputedLookup
	logicIndex       docLogicIndex
	docSlots         map[string]any
	boundary         *boundaryInfo
	expansion        *expansionContext
}

type expansionContext struct {
	ownerKey       string
	callerChildren []CompiledNode
	callerSlots    map[string]CompiledSlot
}

type compileShared struct {
	registry            *components.Registry
	resolved            map[string]*components.RegistryEntry
	entryFor            func(string) *resolvedComponentInfo
	documents           map[string]any
	modules             map[string]any
	tokens              any
	rawHtmlAllowlist    *components.RawHtmlAllowlist
	diagnostics         []expressions.Diagnostic
	seenDiagnostics     map[string]bool
	seq                 int
	repeatSeq           int
	usedComponents      map[string]CompiledComponentSummary
	profileIntersection map[string]bool
	validationMap       map[string][]map[string]any
}

type frame struct {
	kind   string // "main" | "relative" | "repeat"
	base   string
	marker string
}

func mainFrame() frame { return frame{kind: "main"} }

func diagnosticKey(d expressions.Diagnostic) string {
	return d.Code + "|" + d.Path + "|" + d.Message
}

func pushDiagnostic(shared *compileShared, d expressions.Diagnostic) {
	key := diagnosticKey(d)
	if shared.seenDiagnostics[key] {
		return
	}
	shared.seenDiagnostics[key] = true
	shared.diagnostics = append(shared.diagnostics, d)
}

func pushDiagnostics(shared *compileShared, diagnostics []expressions.Diagnostic) {
	for _, d := range diagnostics {
		pushDiagnostic(shared, d)
	}
}

func errorNode(key string, diagnostics []expressions.Diagnostic, sourcePath *string) CompiledNode {
	return &CompiledErrorNode{Kind: "error", Key: key, Diagnostics: diagnostics, SourcePath: sourcePath}
}

func hasErrors(diagnostics []expressions.Diagnostic) bool {
	for _, d := range diagnostics {
		if d.Severity == "error" {
			return true
		}
	}
	return false
}

func errorDiagnostics(diagnostics []expressions.Diagnostic) []expressions.Diagnostic {
	out := []expressions.Diagnostic{}
	for _, d := range diagnostics {
		if d.Severity == "error" {
			out = append(out, d)
		}
	}
	return out
}

func findCompositeDocument(manifest *components.NormalizedManifest, documents map[string]any) map[string]any {
	if manifest == nil {
		return nil
	}
	typ := manifest.Type
	candidates := []any{}
	if doc, ok := documents[typ]; ok {
		candidates = append(candidates, doc)
	}
	if doc, ok := documents[typ+"@"+manifest.Version]; ok {
		candidates = append(candidates, doc)
	}
	if manifest.Source != nil {
		source := *manifest.Source
		if doc, ok := documents[source]; ok {
			candidates = append(candidates, doc)
		}
		if strings.HasSuffix(source, ".json") {
			if doc, ok := documents[source[:len(source)-5]]; ok {
				candidates = append(candidates, doc)
			}
		}
	}
	for _, candidate := range candidates {
		doc, ok := candidate.(map[string]any)
		if !ok {
			continue
		}
		if _, rootOk := doc["root"].(map[string]any); rootOk {
			return doc
		}
	}
	short := typ
	if idx := strings.LastIndex(typ, "/"); idx >= 0 {
		short = typ[idx+1:]
	}
	for _, key := range sortedKeys(documents) {
		doc, ok := documents[key].(map[string]any)
		if !ok {
			continue
		}
		if name, ok := doc["name"].(string); ok && name == short {
			if _, rootOk := doc["root"].(map[string]any); rootOk {
				return doc
			}
		}
	}
	return nil
}

func collectRawTypes(node any, out map[string]map[string]bool) {
	if items, ok := node.([]any); ok {
		for _, child := range items {
			collectRawTypes(child, out)
		}
		return
	}
	record, ok := node.(map[string]any)
	if !ok {
		return
	}
	if typ, ok := record["type"].(string); ok {
		pins := out[typ]
		if pins == nil {
			pins = map[string]bool{}
		}
		if version, ok := record["version"].(string); ok {
			pins[version] = true
		}
		out[typ] = pins
		collectRawTypes(record["children"], out)
		if slots, ok := record["slots"].(map[string]any); ok {
			for _, key := range sortedKeys(slots) {
				collectRawTypes(slots[key], out)
			}
		}
		return
	}
	if hasOwn(record, "$if") {
		collectRawTypes(record["then"], out)
		collectRawTypes(record["else"], out)
		if elif, ok := record["elif"].([]any); ok {
			for _, branchRaw := range elif {
				if branch, ok := branchRaw.(map[string]any); ok {
					collectRawTypes(branch["then"], out)
				}
			}
		}
		return
	}
	if hasOwn(record, "$for") {
		collectRawTypes(record["children"], out)
		collectRawTypes(record["empty"], out)
	}
}

func collectDocumentTypes(doc map[string]any, out map[string]map[string]bool) {
	collectRawTypes(doc["root"], out)
	if slots, ok := doc["slots"].(map[string]any); ok {
		for _, key := range sortedKeys(slots) {
			if decl, ok := slots[key].(map[string]any); ok {
				collectRawTypes(decl["fallback"], out)
			}
		}
	}
}

type docLogicResult struct {
	allowedFunctions map[string]bool
	computedLookup   ComputedLookup
	logicIndex       docLogicIndex
}

var (
	usesNamespaceRE = regexp.MustCompile(`^[a-z][a-zA-Z0-9_-]*::`)
	usesLogicRE     = regexp.MustCompile(`^logic@`)
)

func buildDocLogic(doc map[string]any, modules map[string]any) docLogicResult {
	computed := map[string]any{}
	handlers := map[string]any{}
	if logic, ok := doc["logic"].(map[string]any); ok {
		if rawComputed, ok := logic["computed"].(map[string]any); ok {
			for _, name := range sortedKeys(rawComputed) {
				computed[name] = rawComputed[name]
			}
		}
		if rawHandlers, ok := logic["handlers"].(map[string]any); ok {
			for _, name := range sortedKeys(rawHandlers) {
				handlers[name] = rawHandlers[name]
			}
		}
	}
	allowed := map[string]bool{}
	for name := range computed {
		allowed[name] = true
	}
	for name := range handlers {
		allowed[name] = true
	}
	aliasComputed := map[string]map[string]any{}
	aliasModules := map[string]*logicModuleBody{}
	if uses, ok := doc["uses"].(map[string]any); ok {
		for _, alias := range sortedKeys(uses) {
			entry := uses[alias]
			rawPath := ""
			if entryRecord, ok := entry.(map[string]any); ok {
				if p, ok := entryRecord["path"].(string); ok {
					rawPath = p
				}
			}
			localPath := usesNamespaceRE.ReplaceAllString(rawPath, "")
			localPath = usesLogicRE.ReplaceAllString(localPath, "")
			var module any
			if v, ok := modules[localPath]; ok && v != nil {
				module = v
			} else if v, ok := modules[rawPath]; ok {
				module = v
			}
			mod, ok := module.(map[string]any)
			modComputed := map[string]any{}
			modHandlers := map[string]any{}
			if ok {
				if raw, ok := mod["computed"].(map[string]any); ok {
					modComputed = raw
				}
				if raw, ok := mod["handlers"].(map[string]any); ok {
					modHandlers = raw
				}
			}
			aliasModules[alias] = &logicModuleBody{computed: modComputed, handlers: modHandlers}
			aliasComputed[alias] = modComputed
			for name := range modComputed {
				allowed[alias+"."+name] = true
			}
		}
	}
	return docLogicResult{
		allowedFunctions: allowed,
		computedLookup:   ComputedLookup{Computed: computed, Aliases: aliasComputed},
		logicIndex: docLogicIndex{
			inlineComputed: computed,
			inlineHandlers: handlers,
			aliasModules:   aliasModules,
		},
	}
}

func makeValidatorResolver(index docLogicIndex) func(string) string {
	return func(name string) string {
		if hasOwn(index.inlineComputed, name) {
			return "ok"
		}
		if hasOwn(index.inlineHandlers, name) {
			return "kind-mismatch"
		}
		dot := strings.Index(name, ".")
		if dot > 0 {
			alias := name[:dot]
			exportName := name[dot+1:]
			if mod, ok := index.aliasModules[alias]; ok {
				if hasOwn(mod.computed, exportName) {
					return "ok"
				}
				if hasOwn(mod.handlers, exportName) {
					return "kind-mismatch"
				}
			}
		}
		return "missing"
	}
}

func compileExpressionField(raw any, path string, scope *docScope, shared *compileShared, allowBoolean bool) any {
	if allowBoolean {
		if flag, ok := raw.(bool); ok {
			return map[string]any{"kind": "literal", "value": flag}
		}
	}
	result := value.CanonicalizeExpression(raw, path, &value.CanonicalizeOptions{AllowedFunctions: scope.allowedFunctions})
	pushDiagnostics(shared, result.Diagnostics)
	return result.AST
}

func compileValueField(raw any, path string, scope *docScope, shared *compileShared) *value.CompiledValue {
	result := value.CompileValue(raw, path, &value.CanonicalizeOptions{AllowedFunctions: scope.allowedFunctions})
	pushDiagnostics(shared, result.Diagnostics)
	return result.Value
}

func compileValueMap(raw any, basePath string, scope *docScope, shared *compileShared) map[string]*value.CompiledValue {
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	out := map[string]*value.CompiledValue{}
	for _, key := range sortedKeys(record) {
		out[key] = compileValueField(record[key], basePath+"."+key, scope, shared)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func compileExprOrLiteral(raw any, path string, scope *docScope, shared *compileShared) *value.CompiledValue {
	if flag, ok := raw.(bool); ok {
		return &value.CompiledValue{Kind: value.KindLiteral, Value: flag}
	}
	if _, ok := raw.(string); ok || isRawAst(raw) {
		ast := compileExpressionField(raw, path, scope, shared, true)
		if ast == nil {
			return &value.CompiledValue{Kind: value.KindLiteral, Value: nil}
		}
		return &value.CompiledValue{Kind: value.KindExpr, AST: ast}
	}
	return compileValueField(raw, path, scope, shared)
}

func compileSlotAccept(raw any) map[string]CompiledSlotAcceptArg {
	record, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	out := map[string]CompiledSlotAcceptArg{}
	for _, name := range sortedKeys(record) {
		decl, ok := record[name].(map[string]any)
		if !ok {
			continue
		}
		arg := CompiledSlotAcceptArg{}
		if typ, ok := decl["type"].(string); ok {
			arg.Type = &typ
		}
		if required, ok := decl["required"].(bool); ok {
			arg.Required = &required
		}
		if hasOwn(decl, "default") {
			arg.Default = value.CloneJSON(decl["default"])
			arg.HasDefault = true
		}
		out[name] = arg
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func nodeKey(typ, path string) string {
	return typ + ":" + path
}

func childFrameFor(f frame, path string) frame {
	if f.kind == "main" {
		return mainFrame()
	}
	return frame{kind: "relative", base: path}
}

func callerContentFrame(f frame, path, slotName string) frame {
	if f.kind == "main" {
		return mainFrame()
	}
	return frame{kind: "relative", base: path + ".slot." + slotName}
}

func compileNode(raw any, f frame, childIndex int, scope *docScope, shared *compileShared, sourcePath string) CompiledNode {
	record, ok := raw.(map[string]any)
	if !ok {
		sp := sourcePath
		return errorNode("error:"+sourcePath, []expressions.Diagnostic{
			expressions.MakeDiagnostic("UI_UNKNOWN_NODE_KIND", sourcePath, "Node is neither a component node nor a control node."),
		}, &sp)
	}
	if slotName, ok := record["$slot"].(string); ok {
		return compileSlot(record, slotName, f, childIndex, scope, shared, sourcePath)
	}
	if slotName, ok := record["$outlet"].(string); ok {
		return compileSlot(record, slotName, f, childIndex, scope, shared, sourcePath)
	}
	if f.kind == "main" {
		path := strconv.Itoa(shared.seq)
		shared.seq++
		if typ, ok := record["type"].(string); ok {
			return compileComponent(record, typ, path, f, scope, shared, sourcePath)
		}
		if hasOwn(record, "$if") {
			return compileIf(record, path, f, scope, shared, sourcePath)
		}
		if hasOwn(record, "$for") {
			return compileFor(record, path, scope, shared, sourcePath)
		}
		sp := sourcePath
		return errorNode("error:"+path, []expressions.Diagnostic{
			expressions.MakeDiagnostic("UI_UNKNOWN_NODE_KIND", sourcePath, "Node is neither a component node nor a control node."),
		}, &sp)
	}
	base := f.base
	if f.kind == "repeat" {
		base = f.marker
	}
	path := base + "." + strconv.Itoa(childIndex)
	if typ, ok := record["type"].(string); ok {
		return compileComponent(record, typ, path, f, scope, shared, sourcePath)
	}
	if hasOwn(record, "$if") {
		return compileIf(record, path, f, scope, shared, sourcePath)
	}
	if hasOwn(record, "$for") {
		return compileFor(record, path, scope, shared, sourcePath)
	}
	sp := sourcePath
	return errorNode("error:"+path, []expressions.Diagnostic{
		expressions.MakeDiagnostic("UI_UNKNOWN_NODE_KIND", sourcePath, "Node is neither a component node nor a control node."),
	}, &sp)
}

func compileList(raw any, present bool, f frame, scope *docScope, shared *compileShared, sourceBase string) []CompiledNode {
	if !present {
		return []CompiledNode{}
	}
	if items, ok := raw.([]any); ok {
		out := make([]CompiledNode, 0, len(items))
		for index, item := range items {
			out = append(out, compileNode(item, f, index, scope, shared, sourceBase+"["+strconv.Itoa(index)+"]"))
		}
		return out
	}
	return []CompiledNode{compileNode(raw, f, 0, scope, shared, sourceBase)}
}

func compileSlot(raw map[string]any, slotName string, f frame, childIndex int, scope *docScope, shared *compileShared, sourcePath string) *CompiledSlotNode {
	positionPath := ""
	hasPosition := false
	switch f.kind {
	case "main":
	case "relative":
		positionPath = f.base + "." + strconv.Itoa(childIndex)
		hasPosition = true
	default:
		positionPath = f.marker + "." + strconv.Itoa(childIndex)
		hasPosition = true
	}
	decl, ok := scope.docSlots[slotName].(map[string]any)
	if !ok {
		decl = nil
	}
	var args map[string]*value.CompiledValue
	if rawArgs, ok := raw["args"].(map[string]any); ok {
		args = compileValueMap(rawArgs, sourcePath+".args", scope, shared)
	}
	fallbackFrame := mainFrame()
	if hasPosition {
		if f.kind == "repeat" {
			fallbackFrame = frame{kind: "repeat", marker: positionPath + ".fallback"}
		} else {
			fallbackFrame = frame{kind: "relative", base: positionPath + ".fallback"}
		}
	}
	fallbackNodes := []CompiledNode{}
	if decl != nil && hasOwn(decl, "fallback") {
		fallbackNodes = compileList(decl["fallback"], true, fallbackFrame, scope, shared, sourcePath+".fallback")
	}
	var fallback []CompiledNode
	if len(fallbackNodes) > 0 {
		fallback = fallbackNodes
	}
	var callChildren []CompiledNode
	var callOwner *string
	if scope.expansion != nil {
		var source []CompiledNode
		if slotName == "default" {
			source = scope.expansion.callerChildren
		} else if slot, ok := scope.expansion.callerSlots[slotName]; ok {
			source = slot.Children
		}
		if len(source) > 0 {
			callChildren = source
			owner := scope.expansion.ownerKey
			callOwner = &owner
		}
	}
	sp := sourcePath
	node := &CompiledSlotNode{
		Kind:       "slot",
		Key:        "slot:" + slotName,
		Name:       slotName,
		SourcePath: &sp,
	}
	if args != nil {
		node.Args = args
	}
	if fallback != nil {
		node.Fallback = fallback
	}
	if callChildren != nil {
		node.CallChildren = callChildren
	}
	if callOwner != nil {
		node.CallOwner = callOwner
	}
	if decl != nil {
		if accept := compileSlotAccept(decl["accept"]); accept != nil {
			node.Accept = accept
		}
		if required, ok := decl["required"].(bool); ok && required {
			node.Required = true
		}
	}
	return node
}

func compileIf(raw map[string]any, path string, f frame, scope *docScope, shared *compileShared, sourcePath string) CompiledNode {
	key := "fragment:" + path
	condition := compileExpressionField(raw["$if"], sourcePath+".$if", scope, shared, true)
	if condition == nil {
		sp := sourcePath
		return errorNode(key, []expressions.Diagnostic{
			expressions.MakeDiagnostic("UI_SCHEMA_INVALID", sourcePath+".$if", "$if condition requires a valid expression."),
		}, &sp)
	}
	branchFrame := func(ordinal int) frame {
		if f.kind == "main" {
			return mainFrame()
		}
		return frame{kind: "relative", base: path + "." + strconv.Itoa(ordinal)}
	}
	branches := []CompiledIfBranch{}
	ordinal := 0
	thenNodes := compileList(raw["then"], hasOwn(raw, "then"), branchFrame(ordinal), scope, shared, sourcePath+".then")
	branches = append(branches, CompiledIfBranch{When: condition, Then: thenNodes})
	ordinal++
	if elif, ok := raw["elif"].([]any); ok {
		for index, branchRaw := range elif {
			branch, ok := branchRaw.(map[string]any)
			if !ok {
				continue
			}
			when := compileExpressionField(branch["when"], sourcePath+".elif["+strconv.Itoa(index)+"].when", scope, shared, true)
			if when == nil {
				continue
			}
			then := compileList(branch["then"], hasOwn(branch, "then"), branchFrame(ordinal), scope, shared, sourcePath+".elif["+strconv.Itoa(index)+"].then")
			branches = append(branches, CompiledIfBranch{When: when, Then: then})
			ordinal++
		}
	}
	sp := sourcePath
	node := &CompiledIfNode{Kind: "if", Key: key, Branches: branches, SourcePath: &sp}
	if hasOwn(raw, "else") {
		node.HasElse = true
		node.Else = compileList(raw["else"], true, branchFrame(ordinal), scope, shared, sourcePath+".else")
	}
	return node
}

func compileFor(raw map[string]any, path string, scope *docScope, shared *compileShared, sourcePath string) CompiledNode {
	key := "repeat:" + path
	spec, ok := raw["$for"].(map[string]any)
	if !ok {
		spec = map[string]any{"items": raw["$for"]}
	}
	items := compileExpressionField(spec["items"], sourcePath+".$for.items", scope, shared, false)
	asName := "item"
	if text, ok := spec["as"].(string); ok {
		asName = text
	}
	indexName := "index"
	if text, ok := spec["index"].(string); ok {
		indexName = text
	}
	var itemKey any
	if hasOwn(spec, "key") {
		itemKey = compileExpressionField(spec["key"], sourcePath+".$for.key", scope, shared, false)
	} else {
		itemKey = map[string]any{"kind": "path", "path": "args." + indexName}
	}
	var where any
	if hasOwn(spec, "where") {
		where = compileExpressionField(spec["where"], sourcePath+".$for.where", scope, shared, false)
	}
	if items == nil || itemKey == nil || (hasOwn(spec, "where") && where == nil) {
		sp := sourcePath
		return errorNode(key, []expressions.Diagnostic{
			expressions.MakeDiagnostic("UI_SCHEMA_INVALID", sourcePath+".$for", "$for expressions must compile."),
		}, &sp)
	}
	marker := "~" + strconv.Itoa(shared.repeatSeq) + "~"
	shared.repeatSeq++
	bodyFrame := frame{kind: "repeat", marker: marker}
	children := compileList(raw["children"], hasOwn(raw, "children"), bodyFrame, scope, shared, sourcePath+".children")
	emptyNodes := []CompiledNode{}
	if hasOwn(raw, "empty") {
		emptyNodes = compileList(raw["empty"], true, frame{kind: "repeat", marker: marker + ".empty"}, scope, shared, sourcePath+".empty")
	}
	sp := sourcePath
	node := &CompiledForNode{
		Kind:       "for",
		Key:        key,
		Items:      items,
		As:         asName,
		Index:      indexName,
		ItemKey:    itemKey,
		Children:   children,
		Frame:      marker,
		SourcePath: &sp,
	}
	if where != nil {
		node.HasWhere = true
		node.Where = where
	}
	if len(emptyNodes) > 0 {
		node.Empty = emptyNodes
		node.HasEmpty = true
	}
	return node
}

func canonicalizeStyleValue(raw any, path string, scope *docScope, shared *compileShared) any {
	if items, ok := raw.([]any); ok {
		out := make([]any, 0, len(items))
		for index, item := range items {
			out = append(out, canonicalizeStyleValue(item, path+"["+strconv.Itoa(index)+"]", scope, shared))
		}
		return out
	}
	record, ok := raw.(map[string]any)
	if !ok {
		return raw
	}
	if hasOwn(record, "$expr") && len(record) == 1 {
		compiled := value.CanonicalizeExpression(record["$expr"], path+".$expr", &value.CanonicalizeOptions{AllowedFunctions: scope.allowedFunctions})
		pushDiagnostics(shared, compiled.Diagnostics)
		if compiled.AST == nil {
			return raw
		}
		return map[string]any{"$expr": compiled.AST}
	}
	out := map[string]any{}
	for _, key := range sortedKeys(record) {
		out[key] = canonicalizeStyleValue(record[key], path+"."+key, scope, shared)
	}
	return out
}

func canonicalizeLayerMap(layers any, basePath string, scope *docScope, shared *compileShared) map[string]any {
	record, ok := layers.(map[string]any)
	if !ok {
		return nil
	}
	out := map[string]any{}
	for _, name := range sortedKeys(record) {
		canonical := canonicalizeStyleValue(record[name], basePath+"."+name, scope, shared)
		if layer, ok := canonical.(map[string]any); ok {
			out[name] = layer
		}
	}
	return out
}

func canonicalizeResolvedStyle(resolved map[string]any, path string, scope *docScope, shared *compileShared) map[string]any {
	out := map[string]any{}
	if baseRaw, ok := resolved["base"]; ok {
		base := canonicalizeStyleValue(baseRaw, path+".style.base", scope, shared)
		if baseMap, ok := base.(map[string]any); ok {
			out["base"] = baseMap
		}
	}
	if statesRaw, ok := resolved["states"]; ok && statesRaw != nil {
		if states := canonicalizeLayerMap(statesRaw, path+".style.states", scope, shared); states != nil {
			out["states"] = states
		}
	}
	if breakpointsRaw, ok := resolved["breakpoints"]; ok && breakpointsRaw != nil {
		if breakpoints := canonicalizeLayerMap(breakpointsRaw, path+".style.breakpoints", scope, shared); breakpoints != nil {
			out["breakpoints"] = breakpoints
		}
	}
	if containerBreakpointsRaw, ok := resolved["containerBreakpoints"]; ok && containerBreakpointsRaw != nil {
		if containerBreakpoints := canonicalizeLayerMap(containerBreakpointsRaw, path+".style.containerBreakpoints", scope, shared); containerBreakpoints != nil {
			out["containerBreakpoints"] = containerBreakpoints
		}
	}
	if container, ok := resolved["container"].(map[string]any); ok {
		copied := map[string]any{}
		for k, v := range container {
			copied[k] = v
		}
		out["container"] = copied
	}
	if transitionRaw, ok := resolved["transition"]; ok && transitionRaw != nil {
		transition := canonicalizeStyleValue(transitionRaw, path+".style.transition", scope, shared)
		if transitionMap, ok := transition.(map[string]any); ok {
			out["transition"] = transitionMap
		}
	}
	if animationRaw, ok := resolved["animation"]; ok && animationRaw != nil {
		animation := canonicalizeStyleValue(animationRaw, path+".style.animation", scope, shared)
		if animationMap, ok := animation.(map[string]any); ok {
			out["animation"] = animationMap
		}
	}
	return out
}

func compileA11y(rawA11y any, rawProps map[string]any, typ, sourcePath string, scope *docScope, shared *compileShared) *CompiledA11y {
	raw, ok := rawA11y.(map[string]any)
	if !ok {
		raw = map[string]any{}
	}
	out := &CompiledA11y{}
	if labelKey, ok := raw["labelKey"].(string); ok {
		out.LabelKey = &labelKey
	} else if typ == "ui/form" {
		if titleKey, ok := rawProps["titleKey"].(string); ok {
			out.LabelKey = &titleKey
		}
	}
	if descriptionKey, ok := raw["descriptionKey"].(string); ok {
		out.DescriptionKey = &descriptionKey
	}
	if role, ok := raw["role"].(string); ok {
		out.Role = &role
	}
	if typ == "ui/heading" {
		level := 1.0
		if v, ok := toFloat(rawProps["headingLevel"]); ok {
			level = v
		} else if v, ok := toFloat(raw["headingLevel"]); ok {
			level = v
		}
		out.HeadingLevel = &level
	} else if v, ok := toFloat(raw["headingLevel"]); ok {
		out.HeadingLevel = &v
	}
	var labelParamsRaw any
	hasLabelParams := false
	if rawLabelParams, ok := raw["labelParams"].(map[string]any); ok {
		labelParamsRaw = rawLabelParams
		hasLabelParams = true
	} else if typ == "ui/form" {
		if titleParams, ok := rawProps["titleParams"].(map[string]any); ok {
			labelParamsRaw = titleParams
			hasLabelParams = true
		}
	}
	if hasLabelParams {
		paramsPath := sourcePath + ".props.titleParams"
		if _, ok := raw["labelParams"].(map[string]any); ok {
			paramsPath = sourcePath + ".a11y.labelParams"
		}
		if params := compileValueMap(labelParamsRaw, paramsPath, scope, shared); params != nil {
			out.LabelParams = params
		}
	}
	if descriptionParams, ok := raw["descriptionParams"].(map[string]any); ok {
		if params := compileValueMap(descriptionParams, sourcePath+".a11y.descriptionParams", scope, shared); params != nil {
			out.DescriptionParams = params
		}
	}
	if out.LabelKey == nil && out.DescriptionKey == nil && out.LabelParams == nil && out.DescriptionParams == nil && out.Role == nil && out.HeadingLevel == nil {
		return nil
	}
	return out
}

type rawHtmlCompileResult struct {
	descriptor *components.SanitizedRawHtml
	failed     bool
}

func compileRawHtml(rawProps map[string]any, sourcePath string, shared *compileShared) rawHtmlCompileResult {
	allowlist := shared.rawHtmlAllowlist
	if html, ok := rawProps["html"].(string); ok {
		sanitized := components.SanitizeRawHtml(html, &components.SanitizeOptions{
			Allowlist: allowlist,
			Path:      sourcePath + ".props.html",
			HasPath:   true,
			Mode:      "html",
		})
		if !sanitized.OK {
			for _, diagnostic := range sanitized.Diagnostics {
				item := expressions.Diagnostic{
					Code:     diagnostic.Code,
					Message:  diagnostic.Message,
					Severity: "error",
					Source:   diagnostic.Source,
				}
				if diagnostic.Path != "" {
					item.Path = diagnostic.Path
				}
				pushDiagnostic(shared, item)
			}
			return rawHtmlCompileResult{failed: true}
		}
		return rawHtmlCompileResult{descriptor: sanitized.Descriptor}
	}
	for _, kind := range []string{"asset", "src"} {
		rawValue, ok := rawProps[kind]
		if !ok {
			continue
		}
		text, ok := rawValue.(string)
		if !ok {
			continue
		}
		issues := components.ValidateRawHtmlSource(kind, text, allowlist)
		if len(issues) > 0 {
			for _, issue := range issues {
				pushDiagnostic(shared, expressions.MakeDiagnostic(issue.Code, sourcePath+".props."+kind, issue.Message))
			}
			return rawHtmlCompileResult{failed: true}
		}
		descriptor := &components.SanitizedRawHtml{Mode: kind}
		if kind == "asset" {
			v := text
			descriptor.Asset = &v
		} else {
			v := text
			descriptor.Src = &v
		}
		return rawHtmlCompileResult{descriptor: descriptor}
	}
	return rawHtmlCompileResult{}
}

var inputNameRE = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*$`)

func compileComponent(raw map[string]any, typ, path string, f frame, scope *docScope, shared *compileShared, sourcePath string) CompiledNode {
	key := nodeKey(typ, path)
	info := shared.entryFor(typ)
	if info == nil {
		sp := sourcePath
		return errorNode(key, []expressions.Diagnostic{
			expressions.MakeDiagnostic("UI_TYPE_UNRESOLVED", sourcePath+".type", "Component type '"+typ+"' is not registered."),
		}, &sp)
	}
	manifest := info.manifest
	for profileID := range shared.profileIntersection {
		if !containsString(manifest.Profiles, profileID) {
			delete(shared.profileIntersection, profileID)
		}
	}
	if !info.builtin {
		version := manifest.Version
		if info.version != nil {
			version = *info.version
		}
		shared.usedComponents[typ] = CompiledComponentSummary{
			Tier:     manifest.Tier,
			Version:  version,
			Profiles: append([]string{}, manifest.Profiles...),
		}
	}

	rawProps := map[string]any{}
	if props, ok := raw["props"].(map[string]any); ok {
		rawProps = props
	}
	props := map[string]*value.CompiledValue{}
	bindings := []CompiledBinding{}
	for _, propName := range sortedKeys(rawProps) {
		rawValue := rawProps[propName]
		compiledValue := compileValueField(rawValue, sourcePath+".props."+propName, scope, shared)
		if compiledValue.Kind == value.KindBind {
			owner := "root"
			if scope.boundary != nil {
				owner = scope.boundary.key
			}
			binding := CompiledBinding{Prop: propName, Path: compiledValue.Path, Kind: "bind", Owner: owner}
			if scope.boundary != nil && strings.HasPrefix(compiledValue.Path, "args.") {
				inputName := compiledValue.Path[len("args."):]
				if inputNameRE.MatchString(inputName) && hasOwn(scope.boundary.callArgs, inputName) {
					callArg := scope.boundary.callArgs[inputName]
					forwardPath := "args." + inputName
					if callArg != nil && callArg.Kind == value.KindBind {
						forwardPath = callArg.Path
					}
					compiledValue = &value.CompiledValue{Kind: value.KindBind, Path: forwardPath}
					binding = CompiledBinding{Prop: propName, Path: forwardPath, Kind: "forward", Owner: scope.boundary.key}
				}
			}
			bindings = append(bindings, binding)
		}
		props[propName] = compiledValue
	}

	validationRules := []map[string]any{}
	resolveValidator := makeValidatorResolver(scope.logicIndex)
	if typ == "ui/form" && hasOwn(rawProps, "validation") {
		compiled := form.CompileFormValidation(rawProps["validation"], sourcePath+".props.validation", resolveValidator, nil)
		pushDiagnostics(shared, compiled.Diagnostics)
		for _, group := range compiled.Rules {
			for _, rule := range group.Rules {
				merged := make(map[string]any, len(rule)+1)
				for k, v := range rule {
					merged[k] = v
				}
				merged["path"] = group.RulePath
				validationRules = append(validationRules, form.ToValidationRuleDescriptor(merged))
			}
		}
		delete(props, "validation")
	}
	var fieldRules []map[string]any
	if hasOwn(rawProps, "rules") {
		staticFieldName := ""
		hasStaticField := false
		if name, ok := rawProps["name"].(string); ok && name != "" {
			staticFieldName = name
			hasStaticField = true
		}
		compiledRules, diagnostics := form.CompileFieldRules(rawProps["rules"], staticFieldName, sourcePath+".props.rules", resolveValidator, nil)
		pushDiagnostics(shared, diagnostics)
		if hasStaticField {
			for _, rule := range compiledRules {
				validationRules = append(validationRules, form.ToValidationRuleDescriptor(rule))
			}
		} else if len(compiledRules) > 0 {
			dynamicRules := []map[string]any{}
			for _, rule := range compiledRules {
				descriptor := form.ToValidationRuleDescriptor(rule)
				delete(descriptor, "path")
				dynamicRules = append(dynamicRules, descriptor)
			}
			fieldRules = dynamicRules
		}
		delete(props, "rules")
	}
	if len(validationRules) > 0 {
		shared.validationMap[key] = append([]map[string]any{}, validationRules...)
	}

	var styleMap map[string]any
	if hasOwn(raw, "style") || hasOwn(raw, "className") {
		resolved := style.ResolveStyle(style.ResolveStyleInput{
			Style:        raw["style"],
			HasStyle:     hasOwn(raw, "style"),
			ClassName:    raw["className"],
			HasClassName: hasOwn(raw, "className"),
			Profile:      nil,
			Manifest:     nil,
			Tokens:       style.ResolveTokenSet(shared.tokens),
			DeferExpr:    true,
			Path:         sourcePath,
		})
		pushDiagnostics(shared, resolved.Diagnostics)
		if resolved.Style != nil {
			styleMap = canonicalizeResolvedStyle(resolved.Style, sourcePath, scope, shared)
		}
	}

	a11y := compileA11y(raw["a11y"], rawProps, typ, sourcePath, scope, shared)
	disabled, _ := rawProps["disabled"].(bool)
	readOnly, _ := rawProps["readOnly"].(bool)
	requiredProp, _ := rawProps["required"].(bool)
	flags := CompiledFlags{Disabled: disabled, ReadOnly: readOnly, Required: requiredProp}

	var rawHtml *components.SanitizedRawHtml
	if typ == "ui/raw-html" {
		compiledHtml := compileRawHtml(rawProps, sourcePath, shared)
		rawHtml = compiledHtml.descriptor
	}

	events := map[string]any{}
	if rawEvents, ok := raw["events"].(map[string]any); ok {
		for _, trigger := range sortedKeys(rawEvents) {
			eventDiagnostics := []expressions.Diagnostic{}
			compiled := CompileActionItemOrList(rawEvents[trigger], sourcePath+".events."+trigger, &DescriptorCompileOptions{
				AllowedFunctions: scope.allowedFunctions,
				Diagnostics:      &eventDiagnostics,
			})
			pushDiagnostics(shared, eventDiagnostics)
			events[trigger] = compiled
		}
	}

	var compDoc map[string]any
	if manifest.Tier == "composite" {
		compDoc = findCompositeDocument(manifest, shared.documents)
	}

	if compDoc != nil {
		inputs, _ := compDoc["inputs"].(map[string]any)
		if inputs == nil {
			inputs = map[string]any{}
		}
		callArgs := map[string]*value.CompiledValue{}
		callInputs := map[string]CompiledInputDeclaration{}
		for _, inputName := range sortedKeys(inputs) {
			inputDecl := inputs[inputName]
			decl := CompiledInputDeclaration{}
			if declRecord, ok := inputDecl.(map[string]any); ok {
				if inputType, ok := declRecord["type"].(string); ok {
					decl.Type = &inputType
				}
				if requiredFlag, ok := declRecord["required"].(bool); ok && requiredFlag {
					v := true
					decl.Required = &v
				}
				if bindableFlag, ok := declRecord["bindable"].(bool); ok && bindableFlag {
					v := true
					decl.Bindable = &v
				}
				if hasOwn(declRecord, "default") {
					decl.Default = value.CloneJSON(declRecord["default"])
					decl.HasDefault = true
				}
			}
			callInputs[inputName] = decl
			if hasOwn(props, inputName) {
				callArgs[inputName] = props[inputName]
			} else if decl.HasDefault {
				callArgs[inputName] = &value.CompiledValue{Kind: value.KindLiteral, Value: value.CloneJSON(decl.Default)}
			} else {
				if decl.Required != nil && *decl.Required {
					pushDiagnostic(shared, expressions.MakeDiagnostic(
						"UI_INPUT_REQUIRED_MISSING",
						sourcePath+".props."+inputName,
						"Required input '"+inputName+"' is missing.",
					))
				}
				callArgs[inputName] = &value.CompiledValue{Kind: value.KindLiteral, Value: nil}
			}
		}
		callerChildren := []CompiledNode{}
		if hasOwn(raw, "children") {
			callerChildren = compileList(raw["children"], true, callerContentFrame(f, path, "default"), scope, shared, sourcePath+".children")
		}
		callerSlots := map[string]CompiledSlot{}
		if rawSlots, ok := raw["slots"].(map[string]any); ok {
			for _, slotName := range sortedKeys(rawSlots) {
				content := compileList(rawSlots[slotName], true, callerContentFrame(f, path, slotName), scope, shared, sourcePath+".slots."+slotName)
				slot := CompiledSlot{Children: content}
				if manifestSlot, ok := manifest.Slots[slotName]; ok {
					if accept := compileSlotAccept(slotAcceptInput(manifestSlot)); accept != nil {
						slot.Accept = accept
					}
				}
				callerSlots[slotName] = slot
			}
		}
		boundary := &boundaryInfo{key: key, callArgs: callArgs}
		compLogic := buildDocLogic(compDoc, shared.modules)
		compSlots, _ := compDoc["slots"].(map[string]any)
		if compSlots == nil {
			compSlots = map[string]any{}
		}
		expansionScope := &docScope{
			allowedFunctions: compLogic.allowedFunctions,
			computedLookup:   compLogic.computedLookup,
			logicIndex:       compLogic.logicIndex,
			docSlots:         compSlots,
			boundary:         boundary,
			expansion: &expansionContext{
				ownerKey:       key,
				callerChildren: callerChildren,
				callerSlots:    callerSlots,
			},
		}
		var expansionNodes []CompiledNode
		rawRoot := compDoc["root"]
		if rootItems, ok := rawRoot.([]any); ok && len(rootItems) > 1 {
			children := compileList(rawRoot, true, frame{kind: "relative", base: path + ".0"}, expansionScope, shared, "root")
			expansionNodes = []CompiledNode{&CompiledFragmentNode{
				Kind:       "fragment",
				Key:        "fragment:" + path + ".0",
				Children:   children,
				SourcePath: stringPtr("root"),
			}}
		} else {
			expansionNodes = compileList(rawRoot, hasOwn(compDoc, "root"), frame{kind: "relative", base: path}, expansionScope, shared, "root")
		}
		var expansionState map[string]*value.CompiledValue
		if rawState, ok := compDoc["state"].(map[string]any); ok {
			state := map[string]*value.CompiledValue{}
			for _, stateKey := range sortedKeys(rawState) {
				state[stateKey] = compileValueField(rawState[stateKey], "state."+stateKey, expansionScope, shared)
			}
			expansionState = state
		}
		sp := sourcePath
		node := &CompiledComponentNode{
			Kind:       "component",
			Key:        key,
			Type:       typ,
			Props:      props,
			Events:     events,
			Children:   expansionNodes,
			Slots:      callerSlots,
			Bindings:   bindings,
			Flags:      flags,
			Profiles:   append([]string{}, manifest.Profiles...),
			Inherits:   append([]string{}, manifest.Inherits...),
			Boundary:   true,
			CallArgs:   callArgs,
			CallInputs: callInputs,
			SourcePath: &sp,
		}
		if info.version != nil {
			node.Version = info.version
		}
		if id, ok := raw["id"].(string); ok {
			node.ID = &id
		}
		if a11y != nil {
			node.A11y = a11y
		}
		if styleMap != nil {
			node.Style = styleMap
		}
		if len(validationRules) > 0 {
			node.ValidationRules = validationRules
		}
		if fieldRules != nil {
			node.FieldRules = fieldRules
		}
		if len(callerChildren) > 0 {
			node.CallChildren = callerChildren
		}
		if expansionState != nil && len(expansionState) > 0 {
			node.ExpansionState = expansionState
		}
		dependencies := CollectNodeDependencies(node, &scope.computedLookup)
		if len(dependencies) > 0 {
			node.Dependencies = dependencies
		}
		return node
	}

	nextFrame := childFrameFor(f, path)
	children := []CompiledNode{}
	if hasOwn(raw, "children") {
		children = compileList(raw["children"], true, nextFrame, scope, shared, sourcePath+".children")
	}
	slots := map[string]CompiledSlot{}
	if rawSlots, ok := raw["slots"].(map[string]any); ok {
		for _, slotName := range sortedKeys(rawSlots) {
			content := compileList(rawSlots[slotName], true, nextFrame, scope, shared, sourcePath+".slots."+slotName)
			slot := CompiledSlot{Children: content}
			if manifestSlot, ok := manifest.Slots[slotName]; ok {
				if accept := compileSlotAccept(slotAcceptInput(manifestSlot)); accept != nil {
					slot.Accept = accept
				}
			}
			slots[slotName] = slot
		}
	}
	sp := sourcePath
	node := &CompiledComponentNode{
		Kind:       "component",
		Key:        key,
		Type:       typ,
		Props:      props,
		Events:     events,
		Children:   children,
		Slots:      slots,
		Bindings:   bindings,
		Flags:      flags,
		Profiles:   append([]string{}, manifest.Profiles...),
		Inherits:   append([]string{}, manifest.Inherits...),
		SourcePath: &sp,
	}
	if info.version != nil {
		node.Version = info.version
	}
	if id, ok := raw["id"].(string); ok {
		node.ID = &id
	}
	if a11y != nil {
		node.A11y = a11y
	}
	if styleMap != nil {
		node.Style = styleMap
	}
	if len(validationRules) > 0 {
		node.ValidationRules = validationRules
	}
	if fieldRules != nil {
		node.FieldRules = fieldRules
	}
	if rawHtml != nil {
		node.RawHtml = rawHtml
	}
	dependencies := CollectNodeDependencies(node, &scope.computedLookup)
	if len(dependencies) > 0 {
		node.Dependencies = dependencies
	}
	return node
}

func slotAcceptInput(decl components.SlotDeclaration) any {
	// SlotDeclaration.Accept is already typed: rebuild the raw shape the
	// accept compiler consumes.
	record := map[string]any{}
	for name, arg := range decl.Accept {
		entry := map[string]any{}
		if arg.Type != "" {
			entry["type"] = arg.Type
		}
		if arg.Required != nil {
			entry["required"] = *arg.Required
		}
		if arg.HasDefault {
			entry["default"] = arg.Default
		}
		record[name] = entry
	}
	return record
}

func compileRequirements(rawDoc map[string]any, options *CompileDocumentOptions, scope *docScope, shared *compileShared, compositeManifest *components.NormalizedManifest) CompiledRequirements {
	dataSources := []CompiledDataSourceRequirement{}
	if rawSources, ok := rawDoc["dataSources"].(map[string]any); ok {
		for _, key := range sortedKeys(rawSources) {
			decl, ok := rawSources[key].(map[string]any)
			if !ok {
				continue
			}
			entry := CompiledDataSourceRequirement{
				Key: key,
			}
			if source, ok := decl["source"].(string); ok {
				entry.Source = source
			}
			if compositeManifest != nil {
				if descriptor, ok := compositeManifest.DataSources[key]; ok && descriptor.Kind != "" {
					kind := descriptor.Kind
					entry.Kind = &kind
				}
			}
			if params := compileValueMap(decl["params"], "dataSources."+key+".params", scope, shared); params != nil {
				entry.Params = params
			}
			if hasOwn(decl, "when") {
				entry.When = compileExprOrLiteral(decl["when"], "dataSources."+key+".when", scope, shared)
			}
			for _, hook := range actionHooks {
				if !hasOwn(decl, hook) {
					continue
				}
				hookDiagnostics := []expressions.Diagnostic{}
				compiled := CompileEffectList(decl[hook], "dataSources."+key+"."+hook, &DescriptorCompileOptions{
					AllowedFunctions: scope.allowedFunctions,
					Diagnostics:      &hookDiagnostics,
				})
				pushDiagnostics(shared, hookDiagnostics)
				if compiled != nil {
					if entry.Hooks == nil {
						entry.Hooks = map[string]any{}
					}
					entry.Hooks[hook] = compiled
				}
			}
			dataSources = append(dataSources, entry)
		}
	}
	routeInput := map[string]any{}
	if options != nil && options.RouteRequirements != nil {
		routeInput = options.RouteRequirements
	}
	route := CompiledRouteRequirements{
		Guards:  []any{},
		Head:    map[string]any{},
		Preload: "both",
	}
	if guards, ok := routeInput["guards"].([]any); ok {
		route.Guards = value.CloneJSON(guards).([]any)
	}
	if head, ok := routeInput["head"].(map[string]any); ok {
		route.Head = value.CloneJSON(head).(map[string]any)
	}
	if preload, ok := routeInput["preload"].(string); ok {
		route.Preload = preload
	}
	if sources, ok := routeInput["dataSources"].([]any); ok {
		route.DataSources = value.CloneJSON(sources).([]any)
	}
	return CompiledRequirements{DataSources: dataSources, Route: route}
}

func findCompositeManifestForDoc(registry *components.Registry, docName string) *components.NormalizedManifest {
	for _, entry := range registry.Entries {
		if entry.Manifest.Tier != "composite" {
			continue
		}
		typ := entry.Manifest.Type
		short := typ
		if idx := strings.LastIndex(typ, "/"); idx >= 0 {
			short = typ[idx+1:]
		}
		if short == docName {
			return entry.Manifest
		}
	}
	return nil
}

func CompileDocument(document any, options *CompileDocumentOptions) *CompiledDocument {
	if options == nil {
		options = &CompileDocumentOptions{}
	}
	var profileInput any = "web"
	if options.ProfileManifest != nil {
		profileInput = options.ProfileManifest
	} else if options.Profile != nil {
		profileInput = options.Profile
	}
	resolvedProfile := profile.ResolveProfileManifest(profileInput)

	rawDoc, ok := document.(map[string]any)
	if !ok {
		rawDoc = map[string]any{}
	}
	documents := options.Documents
	if documents == nil {
		documents = map[string]any{}
	}
	modules := options.Modules
	if modules == nil {
		modules = options.LogicModules
	}
	if modules == nil {
		modules = map[string]any{}
	}

	flatManifests := map[string]any{}
	for _, item := range components.NormalizeManifestCollection(options.Manifests) {
		if manifestMap, ok := item.Manifest.(map[string]any); ok {
			if typ, ok := manifestMap["type"].(string); ok {
				if _, exists := flatManifests[typ]; !exists {
					flatManifests[typ] = manifestMap
				}
			}
		}
	}

	registry := components.BuildRegistry(options.Manifests, &components.BuildRegistryOptions{
		Documents: documents,
		Manifests: flatManifests,
	})
	components.RegisterBuiltins(registry)

	usedTypes := map[string]map[string]bool{}
	collectDocumentTypes(rawDoc, usedTypes)
	previousSize := -1
	for iteration := 0; iteration < 16 && len(usedTypes) != previousSize; iteration++ {
		previousSize = len(usedTypes)
		typeKeys := make([]string, 0, len(usedTypes))
		for typ := range usedTypes {
			typeKeys = append(typeKeys, typ)
		}
		sort.Strings(typeKeys)
		for _, typ := range typeKeys {
			for _, entry := range registry.ByType[typ] {
				if entry.Manifest.Tier != "composite" {
					continue
				}
				if compDoc := findCompositeDocument(entry.Manifest, documents); compDoc != nil {
					collectDocumentTypes(compDoc, usedTypes)
				}
			}
		}
	}

	initial := map[string][]components.VersionConstraint{}
	typeKeys := make([]string, 0, len(usedTypes))
	for typ := range usedTypes {
		typeKeys = append(typeKeys, typ)
	}
	sort.Strings(typeKeys)
	for _, typ := range typeKeys {
		pins := usedTypes[typ]
		list := registry.ByType[typ]
		if len(list) == 1 && isBuiltinEntry(list[0]) {
			continue
		}
		constraints := []components.VersionConstraint{}
		pinNames := make([]string, 0, len(pins))
		for pin := range pins {
			pinNames = append(pinNames, pin)
		}
		sort.Strings(pinNames)
		for _, pin := range pinNames {
			path := "version:" + typ
			constraints = append(constraints, components.VersionConstraint{Kind: "exact", Value: pin, Path: &path})
		}
		initial[typ] = constraints
	}
	resolution := components.ResolveConstraints(registry, initial)

	entryFor := func(typ string) *resolvedComponentInfo {
		list := registry.ByType[typ]
		if len(list) == 1 && isBuiltinEntry(list[0]) {
			manifest := components.BuiltinNormalized[typ]
			if manifest == nil {
				return nil
			}
			return &resolvedComponentInfo{manifest: manifest, builtin: true}
		}
		if entry, ok := resolution.Resolved[typ]; ok && entry != nil {
			version := entry.Version
			return &resolvedComponentInfo{manifest: entry.Manifest, version: &version, builtin: false}
		}
		if builtin := components.BuiltinNormalized[typ]; builtin != nil {
			return &resolvedComponentInfo{manifest: builtin, builtin: true}
		}
		return nil
	}

	var profileRaw any
	if resolvedProfile.Manifest != nil {
		profileRaw = resolvedProfile.Manifest.Raw
	}
	initialDiagnostics := validation.ValidateDocument(rawDoc, &validation.ValidateDocumentOptions{
		Manifest:         profileRaw,
		Manifests:        flatManifests,
		Documents:        documents,
		Modules:          modules,
		Tokens:           options.Tokens,
		RawHtmlAllowlist: options.RawHtmlAllowlist,
	})

	profileIntersection := map[string]bool{}
	for _, id := range components.ProfileIds {
		profileIntersection[id] = true
	}
	shared := &compileShared{
		registry:            registry,
		resolved:            resolution.Resolved,
		entryFor:            entryFor,
		documents:           documents,
		modules:             modules,
		tokens:              options.Tokens,
		rawHtmlAllowlist:    options.RawHtmlAllowlist,
		diagnostics:         []expressions.Diagnostic{},
		seenDiagnostics:     map[string]bool{},
		seq:                 0,
		repeatSeq:           0,
		usedComponents:      map[string]CompiledComponentSummary{},
		profileIntersection: profileIntersection,
		validationMap:       map[string][]map[string]any{},
	}

	pushDiagnostics(shared, resolvedProfile.Diagnostics)
	pushDiagnostics(shared, initialDiagnostics)
	pushDiagnostics(shared, registry.Diagnostics)
	pushDiagnostics(shared, resolution.Diagnostics)

	docLogic := buildDocLogic(rawDoc, modules)
	docSlots, _ := rawDoc["slots"].(map[string]any)
	if docSlots == nil {
		docSlots = map[string]any{}
	}
	docScope := &docScope{
		allowedFunctions: docLogic.allowedFunctions,
		computedLookup:   docLogic.computedLookup,
		logicIndex:       docLogic.logicIndex,
		docSlots:         docSlots,
		boundary:         nil,
		expansion:        nil,
	}

	docName := ""
	if name, ok := rawDoc["name"].(string); ok {
		docName = name
	}
	compositeManifest := findCompositeManifestForDoc(registry, docName)
	requirements := compileRequirements(rawDoc, options, docScope, shared, compositeManifest)

	preErrors := hasErrors(shared.diagnostics)

	var root CompiledNode
	var compiledState map[string]*value.CompiledValue
	if preErrors {
		root = &CompiledErrorNode{Kind: "error", Key: "root", Diagnostics: errorDiagnostics(shared.diagnostics)}
	} else {
		if rawState, ok := rawDoc["state"].(map[string]any); ok {
			state := map[string]*value.CompiledValue{}
			for _, stateKey := range sortedKeys(rawState) {
				state[stateKey] = compileValueField(rawState[stateKey], "state."+stateKey, docScope, shared)
			}
			compiledState = state
		}
		rawRoot := rawDoc["root"]
		if rootItems, ok := rawRoot.([]any); ok {
			_ = rootItems
			nodes := compileList(rawRoot, true, mainFrame(), docScope, shared, "root")
			if len(nodes) == 1 {
				root = nodes[0]
			} else {
				root = &CompiledFragmentNode{Kind: "fragment", Key: "fragment:0", Children: nodes}
			}
		} else {
			nodes := compileList(rawRoot, hasOwn(rawDoc, "root"), mainFrame(), docScope, shared, "root")
			if len(nodes) > 0 {
				root = nodes[0]
			} else {
				root = &CompiledErrorNode{
					Kind: "error",
					Key:  "fragment:0",
					Diagnostics: []expressions.Diagnostic{
						expressions.MakeDiagnostic("UI_SCHEMA_INVALID", "root", "Document root did not compile."),
					},
				}
			}
		}
		if len(shared.profileIntersection) == 0 {
			pushDiagnostic(shared, expressions.MakeDiagnostic(
				"UI_TYPE_UNSUPPORTED_PROFILE",
				"root",
				"No profile supports all components used by this document.",
			))
		}
	}

	errors := errorDiagnostics(shared.diagnostics)
	warnings := []expressions.Diagnostic{}
	for _, d := range shared.diagnostics {
		if d.Severity != "error" {
			warnings = append(warnings, d)
		}
	}
	if len(errors) > 0 && root.NodeKind() != "error" {
		root = &CompiledErrorNode{Kind: "error", Key: "root", Diagnostics: errors}
	}

	componentTypes := make([]string, 0, len(shared.usedComponents))
	for typ := range shared.usedComponents {
		componentTypes = append(componentTypes, typ)
	}
	sort.Slice(componentTypes, func(i, j int) bool {
		return expressions.CompareUTF16(componentTypes[i], componentTypes[j]) < 0
	})
	compiledComponents := map[string]CompiledComponentSummary{}
	for _, typ := range componentTypes {
		compiledComponents[typ] = shared.usedComponents[typ]
	}

	allowlist := options.RawHtmlAllowlist
	rawAllowlist := CompiledRawHtmlAllowlist{Origins: []string{}, Tags: []string{}, Attributes: []string{}}
	if allowlist != nil {
		if allowlist.HasOrigins {
			rawAllowlist.Origins = append([]string{}, allowlist.Origins...)
		}
		if allowlist.HasTags {
			rawAllowlist.Tags = append([]string{}, allowlist.Tags...)
		}
		if allowlist.HasAttributes {
			rawAllowlist.Attributes = append([]string{}, allowlist.Attributes...)
		}
	}

	profileSet := []string{}
	for _, id := range components.ProfileIds {
		if shared.profileIntersection[id] {
			profileSet = append(profileSet, id)
		}
	}

	compiled := &CompiledDocument{
		Document:         map[string]any{"name": docName},
		ProfileSet:       profileSet,
		Root:             root,
		Requirements:     requirements,
		Components:       compiledComponents,
		Validation:       shared.validationMap,
		RawHtmlAllowlist: rawAllowlist,
		Diagnostics:      warnings,
	}

	docInputs := map[string]CompiledInputDeclaration{}
	if rawInputs, ok := rawDoc["inputs"].(map[string]any); ok {
		for _, inputName := range sortedKeys(rawInputs) {
			rawInput, ok := rawInputs[inputName].(map[string]any)
			if !ok {
				continue
			}
			decl := CompiledInputDeclaration{}
			if inputType, ok := rawInput["type"].(string); ok {
				decl.Type = &inputType
			}
			if requiredFlag, ok := rawInput["required"].(bool); ok && requiredFlag {
				v := true
				decl.Required = &v
			}
			if bindableFlag, ok := rawInput["bindable"].(bool); ok && bindableFlag {
				v := true
				decl.Bindable = &v
			}
			if hasOwn(rawInput, "default") {
				decl.Default = value.CloneJSON(rawInput["default"])
				decl.HasDefault = true
			}
			docInputs[inputName] = decl
		}
	}
	if len(docInputs) > 0 {
		compiled.Inputs = docInputs
	}
	if compiledState != nil {
		compiled.State = compiledState
	}
	logicModules := map[string]*CompiledLogicModule{}
	for alias, mod := range docLogic.logicIndex.aliasModules {
		logicModules[alias] = &CompiledLogicModule{Computed: mod.computed, Handlers: mod.handlers}
	}
	compiled.Logic = &CompiledLogic{
		Computed: docLogic.logicIndex.inlineComputed,
		Handlers: docLogic.logicIndex.inlineHandlers,
		Modules:  logicModules,
	}
	return compiled
}
