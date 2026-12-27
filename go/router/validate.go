package router

import (
	"math"
	"regexp"
	"sort"

	"github.com/bitcode-framework/ui-json/go/components"
	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/value"
)

var (
	routeNameRootRe = regexp.MustCompile(`^([A-Za-z_$][A-Za-z0-9_$]*)`)
	// BIND_PATH_RE mirrors BIND_PATH_RE in src/router/validate.ts.
	BIND_PATH_RE = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[[^\]]+\])*$`)
	// GUARD_COMPILE_PATH_RE mirrors GUARD_COMPILE_PATH_RE in src/router/resolve.ts.
	GUARD_COMPILE_PATH_RE = regexp.MustCompile(`^routes\[\d+\](?:\.children\[\d+\])*\.guard(?:\.|$)`)
)

// ROUTER_ROOT_FIELD_SET mirrors ROUTER_ROOT_FIELD_SET.
var ROUTER_ROOT_FIELD_SET = routerRootFieldSet

// ROUTER_ROUTE_FIELD_SET mirrors ROUTER_ROUTE_FIELD_SET.
var ROUTER_ROUTE_FIELD_SET = routerRouteFieldSet

// HEAD_FIELD_SET mirrors HEAD_FIELD_SET.
var HEAD_FIELD_SET = headFieldSet

var routeScopeForbiddenRoots = map[string]bool{"values": true, "data": true, "services": true}

var guardFieldSet = stringSet([]string{"key", "expr", "input", "timeoutMs"})
var redirectFieldSet = stringSet([]string{"to", "params", "query", "replace"})
var layoutFieldSet = stringSet([]string{"type", "slot", "slots"})
var keepAliveFieldSet = stringSet([]string{"max", "evict", "scope"})
var transitionFieldSet = stringSet([]string{"name", "duration", "easing", "reducedMotion"})
var requirementFieldSet = stringSet([]string{"key", "source", "params", "when", "preload"})
var requirementsFieldSet = stringSet([]string{"dataSources"})

type collector struct {
	items []expressions.Diagnostic
	seen  map[string]bool
}

func newCollector() *collector {
	return &collector{items: []expressions.Diagnostic{}, seen: map[string]bool{}}
}

func (c *collector) push(diagnostic expressions.Diagnostic) {
	key := diagnostic.Code + "|" + diagnostic.Path
	if c.seen[key] {
		return
	}
	c.seen[key] = true
	c.items = append(c.items, diagnostic)
}

func (c *collector) add(code, path, message string) {
	c.push(expressions.MakeDiagnostic(code, path, message))
}

func sortedKeys(record map[string]any) []string {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func itoa(i int) string {
	if i == 0 {
		return "0"
	}
	neg := i < 0
	if neg {
		i = -i
	}
	buf := [20]byte{}
	pos := len(buf)
	for i > 0 {
		pos--
		buf[pos] = byte('0' + i%10)
		i /= 10
	}
	if neg {
		pos--
		buf[pos] = '-'
	}
	return string(buf[pos:])
}

func asNumber(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		return v, true
	case float32:
		return float64(v), true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case int32:
		return float64(v), true
	}
	return 0, false
}

func isFiniteNumber(value any) (float64, bool) {
	n, ok := asNumber(value)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0, false
	}
	return n, true
}

func isIntegerNumber(value any) (float64, bool) {
	n, ok := isFiniteNumber(value)
	if !ok || math.Trunc(n) != n {
		return 0, false
	}
	return n, true
}

func parsePathRoot(path string) string {
	match := routeNameRootRe.FindStringSubmatch(path)
	if match == nil {
		return ""
	}
	return match[1]
}

func normalizeFullPattern(pattern string) string {
	out := pattern
	for len(out) > 1 && out[len(out)-1] == '/' {
		out = out[:len(out)-1]
	}
	return out
}

func joinChildPattern(parentPattern, childPath string) string {
	if childPath == "" {
		return parentPattern
	}
	if parentPattern == "/" {
		return normalizeFullPattern("/" + childPath)
	}
	return normalizeFullPattern(parentPattern + "/" + childPath)
}

// ResolveProfileID mirrors resolveProfileId in src/router/validate.ts.
func ResolveProfileID(profile any) *string {
	if text, ok := profile.(string); ok {
		if components.ProfileIdSet[text] {
			return strPtr(text)
		}
		return nil
	}
	if record, ok := profile.(map[string]any); ok {
		if text, ok := record["profile"].(string); ok && components.ProfileIdSet[text] {
			return strPtr(text)
		}
	}
	return nil
}

func manifestSlotNames(manifests any) map[string]map[string]any {
	out := map[string]map[string]any{}
	if manifests == nil {
		return out
	}
	var visit func(value any)
	visit = func(v any) {
		if items, ok := v.([]any); ok {
			for _, item := range items {
				visit(item)
			}
			return
		}
		record, ok := v.(map[string]any)
		if !ok {
			return
		}
		typ, hasType := record["type"].(string)
		_, hasVersion := record["version"].(string)
		if hasType && hasVersion {
			if _, exists := out[typ]; !exists {
				out[typ] = record
			}
			return
		}
		for _, key := range sortedKeys(record) {
			visit(record[key])
		}
	}
	visit(manifests)
	return out
}

type headContext struct {
	add func(code, path, message string)
}

func checkHeadText(v any, path string, ctx *headContext) {
	if text, ok := v.(string); ok {
		if text == "" {
			ctx.add("ROUTER_HEAD_INVALID", path, "Head text must be non-empty.")
		}
		return
	}
	record, ok := v.(map[string]any)
	if !ok {
		ctx.add("ROUTER_HEAD_INVALID", path, "Head text must be a string or { key }.")
		return
	}
	for _, key := range sortedKeys(record) {
		if key != "key" {
			ctx.add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown head text field '"+key+"'.")
		}
	}
	keyText, isStr := record["key"].(string)
	if !isStr || !HEAD_KEY_RE.MatchString(keyText) {
		ctx.add("ROUTER_HEAD_INVALID", path+".key", "Head text key must match the i18n key grammar.")
	}
}

func checkJsonLd(v any, path string, ctx *headContext) {
	var entries []any
	isArray := false
	if arr, ok := v.([]any); ok {
		isArray = true
		if len(arr) == 0 {
			ctx.add("ROUTER_HEAD_INVALID", path, "jsonLd array must be non-empty.")
			return
		}
		entries = arr
	} else {
		entries = []any{v}
	}
	for index, rawEntry := range entries {
		entryPath := path
		if isArray {
			entryPath = path + "[" + itoa(index) + "]"
		}
		entry, ok := rawEntry.(map[string]any)
		if !ok {
			ctx.add("ROUTER_HEAD_INVALID", entryPath, "jsonLd entries must be objects.")
			continue
		}
		context := entry["@context"]
		if contextText, isStr := context.(string); !isStr || contextText == "" {
			if _, isObj := context.(map[string]any); !isObj {
				ctx.add("ROUTER_HEAD_INVALID", entryPath+".@context", "jsonLd @context must be a string or object.")
			}
		}
		typeVal := entry["@type"]
		typeOk := false
		if text, ok := typeVal.(string); ok && text != "" {
			typeOk = true
		} else if arr, ok := typeVal.([]any); ok && len(arr) > 0 {
			typeOk = true
			for _, item := range arr {
				text, ok := item.(string)
				if !ok || text == "" {
					typeOk = false
					break
				}
			}
		}
		if !typeOk {
			ctx.add("ROUTER_HEAD_INVALID", entryPath+".@type", "jsonLd @type must be a string or non-empty string array.")
		}
	}
	text := expressions.JSONStringify(v)
	if len(text) > JSON_LD_MAX_BYTES {
		ctx.add("ROUTER_HEAD_INVALID", path, "jsonLd exceeds "+itoa(JSON_LD_MAX_BYTES)+" UTF-8 bytes.")
	}
}

func checkHeadDescriptor(raw any, path string, standalone bool, add func(code, path, message string)) {
	ctx := &headContext{add: add}
	record, ok := raw.(map[string]any)
	if !ok {
		add("ROUTER_HEAD_INVALID", path, "Head descriptor must be an object.")
		return
	}
	keys := sortedKeys(record)
	for _, key := range keys {
		if !headFieldSet[key] {
			add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown head field '"+key+"'.")
		}
	}
	if standalone {
		hasAnchor := false
		for _, field := range DOCUMENT_HEAD_ANCHOR_FIELDS {
			if expressions.HasOwn(record, field) {
				hasAnchor = true
				break
			}
		}
		if !hasAnchor {
			add("ROUTER_HEAD_INVALID", path, "DocumentHead must declare at least one of title, description, canonical, robots, openGraph, twitter, jsonLd.")
		}
	} else if len(keys) == 0 {
		add("ROUTER_HEAD_INVALID", path, "Head descriptor must declare at least one field.")
	}
	if expressions.HasOwn(record, "title") {
		checkHeadText(record["title"], path+".title", ctx)
	}
	if expressions.HasOwn(record, "description") {
		checkHeadText(record["description"], path+".description", ctx)
	}
	if expressions.HasOwn(record, "canonical") {
		text, ok := record["canonical"].(string)
		if !ok || !CANONICAL_URL_RE.MatchString(text) {
			add("ROUTER_HEAD_INVALID", path+".canonical", "canonical must be an absolute http(s) URL or root-relative path.")
		}
	}
	if expressions.HasOwn(record, "robots") {
		text, ok := record["robots"].(string)
		if !ok || !headRobotsSet[text] {
			add("ROUTER_HEAD_INVALID", path+".robots", "robots must be a closed enum value.")
		}
	}
	if expressions.HasOwn(record, "openGraph") {
		og, ok := record["openGraph"].(map[string]any)
		if !ok || len(og) == 0 {
			add("ROUTER_HEAD_INVALID", path+".openGraph", "openGraph must be a non-empty object.")
		} else {
			for _, key := range sortedKeys(og) {
				if !openGraphFieldSet[key] {
					add("UI_UNKNOWN_FIELD", path+".openGraph."+key, "Unknown openGraph field '"+key+"'.")
				}
			}
			if expressions.HasOwn(og, "title") {
				checkHeadText(og["title"], path+".openGraph.title", ctx)
			}
			if expressions.HasOwn(og, "description") {
				checkHeadText(og["description"], path+".openGraph.description", ctx)
			}
			if expressions.HasOwn(og, "type") {
				text, ok := og["type"].(string)
				if !ok || !openGraphTypeSet[text] {
					add("ROUTER_HEAD_INVALID", path+".openGraph.type", "openGraph.type must be a closed enum value.")
				}
			}
			if expressions.HasOwn(og, "image") {
				text, ok := og["image"].(string)
				if !ok || !ABS_URL_RE.MatchString(text) {
					add("ROUTER_HEAD_INVALID", path+".openGraph.image", "openGraph.image must be an absolute http(s) URL.")
				}
			}
			if expressions.HasOwn(og, "url") {
				text, ok := og["url"].(string)
				if !ok || !CANONICAL_URL_RE.MatchString(text) {
					add("ROUTER_HEAD_INVALID", path+".openGraph.url", "openGraph.url must be an absolute http(s) URL or root-relative path.")
				}
			}
			if expressions.HasOwn(og, "siteName") {
				checkHeadText(og["siteName"], path+".openGraph.siteName", ctx)
			}
			if expressions.HasOwn(og, "locale") {
				text, ok := og["locale"].(string)
				if !ok || !OPEN_GRAPH_LOCALE_RE.MatchString(text) {
					add("ROUTER_HEAD_INVALID", path+".openGraph.locale", "openGraph.locale must be xx or xx-YY.")
				}
			}
		}
	}
	if expressions.HasOwn(record, "twitter") {
		tw, ok := record["twitter"].(map[string]any)
		if !ok || len(tw) == 0 {
			add("ROUTER_HEAD_INVALID", path+".twitter", "twitter must be a non-empty object.")
		} else {
			for _, key := range sortedKeys(tw) {
				if !twitterFieldSet[key] {
					add("UI_UNKNOWN_FIELD", path+".twitter."+key, "Unknown twitter field '"+key+"'.")
				}
			}
			if expressions.HasOwn(tw, "card") {
				text, ok := tw["card"].(string)
				if !ok || !twitterCardSet[text] {
					add("ROUTER_HEAD_INVALID", path+".twitter.card", "twitter.card must be a closed enum value.")
				}
			}
			if expressions.HasOwn(tw, "title") {
				checkHeadText(tw["title"], path+".twitter.title", ctx)
			}
			if expressions.HasOwn(tw, "description") {
				checkHeadText(tw["description"], path+".twitter.description", ctx)
			}
			if expressions.HasOwn(tw, "image") {
				text, ok := tw["image"].(string)
				if !ok || !ABS_URL_RE.MatchString(text) {
					add("ROUTER_HEAD_INVALID", path+".twitter.image", "twitter.image must be an absolute http(s) URL.")
				}
			}
			if expressions.HasOwn(tw, "site") {
				text, ok := tw["site"].(string)
				if !ok || !TWITTER_SITE_RE.MatchString(text) {
					add("ROUTER_HEAD_INVALID", path+".twitter.site", "twitter.site must match @handle.")
				}
			}
		}
	}
	if expressions.HasOwn(record, "jsonLd") {
		checkJsonLd(record["jsonLd"], path+".jsonLd", ctx)
	}
	if expressions.HasOwn(record, "lang") {
		text, ok := record["lang"].(string)
		if !ok || !LANG_RE.MatchString(text) {
			add("ROUTER_HEAD_INVALID", path+".lang", "lang must be a BCP-47 language tag.")
		}
	}
	if expressions.HasOwn(record, "dir") {
		dir := record["dir"]
		if dir != "ltr" && dir != "rtl" {
			add("ROUTER_HEAD_INVALID", path+".dir", "dir must be ltr or rtl.")
		}
	}
}

// ValidateHead mirrors validateHead in src/router/validate.ts.
func ValidateHead(head any, options *ValidateHeadOptions) []expressions.Diagnostic {
	c := newCollector()
	standalone := options != nil && options.Standalone
	checkHeadDescriptor(head, "head", standalone, c.add)
	return c.items
}

func checkRouteMeta(v any, path string, add func(code, path, message string)) {
	record, ok := v.(map[string]any)
	if !ok {
		add("UI_SCHEMA_INVALID", path, "Route meta must be a static JSON scalar map.")
		return
	}
	keys := sortedKeys(record)
	if len(keys) > ROUTE_META_MAX_KEYS {
		add("UI_SCHEMA_INVALID", path, "Route meta allows at most "+itoa(ROUTE_META_MAX_KEYS)+" keys.")
	}
	for _, key := range keys {
		entry := record[key]
		scalar := false
		if entry == nil {
			scalar = true
		} else if _, isBool := entry.(bool); isBool {
			scalar = true
		} else if _, isNum := isFiniteNumber(entry); isNum {
			scalar = true
		} else if text, isStr := entry.(string); isStr && expressions.UTF16Len(text) <= ROUTE_META_MAX_STRING {
			scalar = true
		}
		if !scalar {
			add("UI_SCHEMA_INVALID", path+"."+key, "Route meta values must be scalars (string <= 1024 chars).")
		}
	}
}

func collectForbiddenRouteScopePaths(node any, found *[]string) {
	record, ok := node.(map[string]any)
	if !ok {
		return
	}
	kind, _ := record["kind"].(string)
	switch kind {
	case "literal":
		return
	case "path":
		path, _ := record["path"].(string)
		root := parsePathRoot(path)
		if root != "" && routeScopeForbiddenRoots[root] {
			*found = append(*found, path)
		}
		return
	case "op", "call":
		args, _ := record["args"].([]any)
		for _, arg := range args {
			collectForbiddenRouteScopePaths(arg, found)
		}
		return
	case "if":
		collectForbiddenRouteScopePaths(record["test"], found)
		collectForbiddenRouteScopePaths(record["then"], found)
		collectForbiddenRouteScopePaths(record["else"], found)
		return
	}
}

func checkRouteScopeExpression(v any, path string, c *collector) {
	result := value.CanonicalizeExpression(v, path, nil)
	for _, diagnostic := range result.Diagnostics {
		c.push(diagnostic)
	}
	if result.AST == nil {
		return
	}
	found := []string{}
	collectForbiddenRouteScopePaths(result.AST, &found)
	for _, forbiddenPath := range found {
		c.add("EXPR_PATH_UNAUTHORIZED", path, "Path '"+forbiddenPath+"' is not available in route scope (only args.route, permissions and meta are).")
	}
}

func checkExpressionTyped(v any, path string, c *collector) {
	if _, ok := v.(string); ok {
		checkRouteScopeExpression(v, path, c)
		return
	}
	if record, ok := v.(map[string]any); ok {
		if _, isKind := expressions.IsExpressionKind(record["kind"]); isKind {
			checkRouteScopeExpression(v, path, c)
			return
		}
	}
	c.add("UI_SCHEMA_INVALID", path, "Expected an expression (text or canonical AST).")
}

func checkValueOrExpr(v any, path string, c *collector, depth int) {
	if depth > 64 {
		c.add("UI_SCHEMA_INVALID", path, "Value nesting exceeds 64 levels.")
		return
	}
	if record, ok := v.(map[string]any); ok && value.IsValueWrapper(record) {
		keys := value.WrapperKeys(record)
		if len(keys) > 1 {
			c.add("UI_VALUE_WRAPPER_CONFLICT", path, "Value wrapper declares multiple kinds ("+joinStrings(keys, ", ")+").")
		}
		for _, key := range sortedKeys(record) {
			if key != "$expr" && key != "$bind" && key != "$literal" {
				c.add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown value wrapper field '"+key+"'.")
			}
		}
		if expressions.HasOwn(record, "$expr") {
			checkExpressionTyped(record["$expr"], path+".$expr", c)
		}
		if expressions.HasOwn(record, "$bind") {
			text, isStr := record["$bind"].(string)
			if !isStr || !BIND_PATH_RE.MatchString(text) {
				c.add("UI_BIND_INVALID", path+".$bind", "Binding must be a writable path string.")
			}
		}
		if expressions.HasOwn(record, "$literal") && !value.IsJSONValue(record["$literal"]) {
			c.add("UI_SCHEMA_INVALID", path+".$literal", "$literal must be a JSON value.")
		}
		return
	}
	if items, ok := v.([]any); ok {
		for index, item := range items {
			checkValueOrExpr(item, path+"["+itoa(index)+"]", c, depth+1)
		}
		return
	}
	if record, ok := v.(map[string]any); ok {
		for _, key := range sortedKeys(record) {
			if len(key) > 0 && key[0] == '$' || key == "kind" {
				c.add("UI_SCHEMA_INVALID", path+"."+key, "Reserved value key '"+key+"'.")
				continue
			}
			checkValueOrExpr(record[key], path+"."+key, c, depth+1)
		}
		return
	}
	if !value.IsJSONValue(v) {
		c.add("UI_SCHEMA_INVALID", path, "Expected a JSON value or value wrapper.")
	}
}

func checkValueOrExprMap(v any, path string, c *collector) {
	record, ok := v.(map[string]any)
	if !ok {
		c.add("UI_SCHEMA_INVALID", path, "Expected an object map of values or expressions.")
		return
	}
	for _, key := range sortedKeys(record) {
		checkValueOrExpr(record[key], path+"."+key, c, 0)
	}
}

func checkGuardObject(guard map[string]any, path string, c *collector) {
	for _, key := range sortedKeys(guard) {
		if !guardFieldSet[key] {
			c.add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown async guard field '"+key+"'.")
		}
	}
	keyText, isStr := guard["key"].(string)
	if !isStr || !ASYNC_GUARD_KEY_RE.MatchString(keyText) {
		c.add("UI_SCHEMA_INVALID", path+".key", "Async guard key must match ^[a-z][a-zA-Z0-9._-]*$.")
	}
	if expressions.HasOwn(guard, "expr") {
		expr := guard["expr"]
		if _, isBool := expr.(bool); !isBool {
			checkExpressionTyped(expr, path+".expr", c)
		}
	}
	if expressions.HasOwn(guard, "input") {
		checkValueOrExprMap(guard["input"], path+".input", c)
	}
	if expressions.HasOwn(guard, "timeoutMs") {
		timeout, ok := isIntegerNumber(guard["timeoutMs"])
		if !ok || timeout < GUARD_MIN_TIMEOUT_MS || timeout > GUARD_MAX_TIMEOUT_MS {
			c.add("UI_SCHEMA_INVALID", path+".timeoutMs", "Async guard timeoutMs must be an integer in 100..60000 (default 10000).")
		}
	}
}

func checkGuard(guard any, path string, c *collector) {
	if _, ok := guard.(bool); ok {
		return
	}
	if _, ok := guard.(string); ok {
		checkExpressionTyped(guard, path, c)
		return
	}
	if record, ok := guard.(map[string]any); ok {
		if _, isKind := expressions.IsExpressionKind(record["kind"]); isKind {
			checkExpressionTyped(guard, path, c)
			return
		}
		if expressions.HasOwn(record, "key") || expressions.HasOwn(record, "timeoutMs") || expressions.HasOwn(record, "input") {
			checkGuardObject(record, path, c)
			return
		}
	}
	c.add("UI_SCHEMA_INVALID", path, "Guard must be a boolean, a boolean expression, or an async guard object ({ key, expr?, input?, timeoutMs? }).")
}

func checkRedirect(redirect any, path string, c *collector) {
	if text, ok := redirect.(string); ok {
		if text == "" {
			c.add("ROUTER_UNKNOWN_REDIRECT", path, "Redirect target must be non-empty.")
		}
		return
	}
	record, ok := redirect.(map[string]any)
	if !ok {
		c.add("ROUTER_UNKNOWN_REDIRECT", path, "Redirect must be a string or { to, params?, query?, replace? }.")
		return
	}
	for _, key := range sortedKeys(record) {
		if !redirectFieldSet[key] {
			c.add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown redirect field '"+key+"'.")
		}
	}
	toText, isStr := record["to"].(string)
	if !isStr || toText == "" {
		c.add("ROUTER_UNKNOWN_REDIRECT", path+".to", "Redirect object requires a non-empty string to.")
	}
	if expressions.HasOwn(record, "params") {
		checkValueOrExprMap(record["params"], path+".params", c)
	}
	if expressions.HasOwn(record, "query") {
		checkValueOrExprMap(record["query"], path+".query", c)
	}
	if expressions.HasOwn(record, "replace") {
		if _, isBool := record["replace"].(bool); !isBool {
			c.add("ROUTER_UNKNOWN_REDIRECT", path+".replace", "Redirect replace must be a boolean.")
		}
	}
}

type layoutContext struct {
	c         *collector
	manifests map[string]map[string]any
}

func checkLayout(layout any, path string, ctx *layoutContext) {
	c := ctx.c
	if text, ok := layout.(string); ok {
		if !COMPONENT_TYPE_RE.MatchString(text) {
			c.add("ROUTER_LAYOUT_INVALID", path, "Layout component type is invalid.")
			return
		}
		checkLayoutManifestSlots(text, "default", nil, path, ctx)
		return
	}
	record, ok := layout.(map[string]any)
	if !ok {
		c.add("ROUTER_LAYOUT_INVALID", path, "Layout must be a component type or { type, slot?, slots? }.")
		return
	}
	for _, key := range sortedKeys(record) {
		if !layoutFieldSet[key] {
			c.add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown layout field '"+key+"'.")
		}
	}
	layoutType, typeIsStr := record["type"].(string)
	if !typeIsStr || !COMPONENT_TYPE_RE.MatchString(layoutType) {
		c.add("ROUTER_LAYOUT_INVALID", path+".type", "Layout type must be a component type.")
	}
	slot := any("default")
	slotExplicit := false
	if expressions.HasOwn(record, "slot") {
		slot = record["slot"]
		slotExplicit = true
	}
	slotStr, slotIsStr := slot.(string)
	if !slotIsStr || !SLOT_NAME_RE.MatchString(slotStr) {
		c.add("ROUTER_LAYOUT_INVALID", path+".slot", "Layout slot must match the slot-name grammar.")
	}
	bindings := map[string]string{}
	if expressions.HasOwn(record, "slots") {
		slots, isObj := record["slots"].(map[string]any)
		if !isObj || len(slots) == 0 {
			c.add("ROUTER_LAYOUT_INVALID", path+".slots", "Layout slots must be a non-empty object.")
		} else {
			for _, slotName := range sortedKeys(slots) {
				binding := slots[slotName]
				bindingPath := path + ".slots." + slotName
				if !SLOT_NAME_RE.MatchString(slotName) {
					c.add("ROUTER_LAYOUT_INVALID", bindingPath, "Layout slot name is invalid.")
				}
				if slotExplicit && slotIsStr && slotName == slotStr {
					c.add("ROUTER_LAYOUT_INVALID", bindingPath, "Layout slot '"+slotName+"' collides with the content slot.")
				}
				bindingRecord, isBinding := binding.(map[string]any)
				if !isBinding {
					c.add("ROUTER_LAYOUT_INVALID", bindingPath, "Layout slot binding must be { $outlet } or { component, inputs? }.")
					continue
				}
				hasOutlet := expressions.HasOwn(bindingRecord, "$outlet")
				hasComponent := expressions.HasOwn(bindingRecord, "component")
				if hasOutlet && hasComponent {
					c.add("ROUTER_LAYOUT_INVALID", bindingPath, "Layout slot binding cannot combine $outlet and component.")
					continue
				}
				if hasOutlet {
					for _, key := range sortedKeys(bindingRecord) {
						if key != "$outlet" {
							c.add("UI_UNKNOWN_FIELD", bindingPath+"."+key, "Unknown outlet binding field '"+key+"'.")
						}
					}
					outletStr, isStr := bindingRecord["$outlet"].(string)
					if !isStr || !SLOT_NAME_RE.MatchString(outletStr) {
						c.add("ROUTER_LAYOUT_INVALID", bindingPath+".$outlet", "Outlet binding name is invalid.")
					} else {
						if previous, ok := bindings[slotName]; ok && previous == outletStr {
							c.add("ROUTER_LAYOUT_INVALID", bindingPath, "Duplicate layout slot binding target.")
						}
						bindings[slotName] = outletStr
					}
					continue
				}
				if hasComponent {
					for _, key := range sortedKeys(bindingRecord) {
						if key != "component" && key != "inputs" {
							c.add("UI_UNKNOWN_FIELD", bindingPath+"."+key, "Unknown component binding field '"+key+"'.")
						}
					}
					componentText, isStr := bindingRecord["component"].(string)
					if !isStr || !COMPONENT_TYPE_RE.MatchString(componentText) {
						c.add("ROUTER_LAYOUT_INVALID", bindingPath+".component", "Layout binding component must be a component type.")
					}
					if expressions.HasOwn(bindingRecord, "inputs") {
						checkValueOrExprMap(bindingRecord["inputs"], bindingPath+".inputs", c)
					}
					continue
				}
				c.add("ROUTER_LAYOUT_INVALID", bindingPath, "Layout slot binding must declare $outlet or component.")
			}
		}
	}
	if typeIsStr && COMPONENT_TYPE_RE.MatchString(layoutType) && slotIsStr {
		var slotsRecord map[string]any
		if s, ok := record["slots"].(map[string]any); ok {
			slotsRecord = s
		}
		checkLayoutManifestSlots(layoutType, slotStr, slotsRecord, path, ctx)
	}
}

func checkLayoutManifestSlots(layoutType, contentSlot string, bindings map[string]any, path string, ctx *layoutContext) {
	manifest, ok := ctx.manifests[layoutType]
	if !ok {
		return
	}
	slots, isObj := manifest["slots"].(map[string]any)
	if !isObj {
		return
	}
	declared := map[string]bool{"default": true}
	required := []string{}
	for _, name := range sortedKeys(slots) {
		declared[name] = true
		if decl, ok := slots[name].(map[string]any); ok && decl["required"] == true {
			required = append(required, name)
		}
	}
	if !declared[contentSlot] {
		ctx.c.add("ROUTER_UNKNOWN_SLOT", path+".slot", "Layout "+layoutType+" does not declare slot '"+contentSlot+"'.")
	}
	bound := map[string]bool{}
	if bindings != nil {
		for _, slotName := range sortedKeys(bindings) {
			bound[slotName] = true
			if !declared[slotName] {
				ctx.c.add("ROUTER_UNKNOWN_SLOT", path+".slots."+slotName, "Layout "+layoutType+" does not declare slot '"+slotName+"'.")
			}
		}
	}
	for _, requiredSlot := range required {
		if requiredSlot == contentSlot || bound[requiredSlot] {
			continue
		}
		ctx.c.add("ROUTER_SLOT_MISSING", path+".slots", "Layout "+layoutType+" requires slot '"+requiredSlot+"'.")
	}
}

func checkKeepAlive(v any, path string, c *collector) {
	if _, ok := v.(bool); ok {
		return
	}
	record, ok := v.(map[string]any)
	if !ok {
		c.add("ROUTER_KEEP_ALIVE_INVALID", path, "keepAlive must be a boolean or { max?, evict?, scope? }.")
		return
	}
	for _, key := range sortedKeys(record) {
		if !keepAliveFieldSet[key] {
			c.add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown keepAlive field '"+key+"'.")
		}
	}
	if expressions.HasOwn(record, "max") {
		max, ok := isIntegerNumber(record["max"])
		if !ok || max < KEEP_ALIVE_MIN_MAX || max > KEEP_ALIVE_MAX_MAX {
			c.add("ROUTER_KEEP_ALIVE_INVALID", path+".max", "keepAlive.max must be an integer in 1..50.")
		}
	}
	if expressions.HasOwn(record, "evict") {
		text, ok := record["evict"].(string)
		if !ok || !keepAliveEvictSet[text] {
			c.add("ROUTER_KEEP_ALIVE_INVALID", path+".evict", "keepAlive.evict must be lru or fifo.")
		}
	}
	if expressions.HasOwn(record, "scope") {
		text, ok := record["scope"].(string)
		if !ok || !keepAliveScopeSet[text] {
			c.add("ROUTER_KEEP_ALIVE_INVALID", path+".scope", "keepAlive.scope must be route or outlet.")
		}
	}
}

func checkTransition(v any, path string, c *collector) {
	if text, ok := v.(string); ok {
		if !transitionTokenSet[text] {
			c.add("ROUTER_TRANSITION_INVALID", path, "Transition token is not in the closed token set.")
		}
		return
	}
	record, ok := v.(map[string]any)
	if !ok {
		c.add("ROUTER_TRANSITION_INVALID", path, "Transition must be a token or { name, duration, easing?, reducedMotion? }.")
		return
	}
	for _, key := range sortedKeys(record) {
		if !transitionFieldSet[key] {
			c.add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown transition field '"+key+"'.")
		}
	}
	nameText, isStr := record["name"].(string)
	if !isStr || !transitionNameSet[nameText] {
		c.add("ROUTER_TRANSITION_INVALID", path+".name", "Transition object name must be a non-none closed token.")
	}
	duration, durationOk := isFiniteNumber(record["duration"])
	if !durationOk || duration < TRANSITION_MIN_DURATION || duration > TRANSITION_MAX_DURATION {
		c.add("ROUTER_TRANSITION_INVALID", path+".duration", "Transition duration must be in 50..2000 ms.")
	}
	if expressions.HasOwn(record, "easing") {
		text, ok := record["easing"].(string)
		if !ok || !transitionEasingSet[text] {
			c.add("ROUTER_TRANSITION_INVALID", path+".easing", "Transition easing is not a closed enum value.")
		}
	}
	if expressions.HasOwn(record, "reducedMotion") {
		text, ok := record["reducedMotion"].(string)
		if !ok || !reducedMotionSet[text] {
			c.add("ROUTER_TRANSITION_INVALID", path+".reducedMotion", "Transition reducedMotion is not a closed enum value.")
		}
	}
}

func checkRequirements(v any, path string, c *collector) {
	record, ok := v.(map[string]any)
	if !ok {
		c.add("ROUTER_REQUIREMENT_INVALID", path, "requirements must be { dataSources: [...] }.")
		return
	}
	for _, key := range sortedKeys(record) {
		if !requirementsFieldSet[key] {
			c.add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown requirements field '"+key+"'.")
		}
	}
	list, ok := record["dataSources"].([]any)
	if !ok || len(list) == 0 {
		c.add("ROUTER_REQUIREMENT_INVALID", path+".dataSources", "requirements.dataSources must be a non-empty array.")
		return
	}
	seenKeys := map[string]bool{}
	for index, rawEntry := range list {
		entryPath := path + ".dataSources[" + itoa(index) + "]"
		entry, ok := rawEntry.(map[string]any)
		if !ok {
			c.add("ROUTER_REQUIREMENT_INVALID", entryPath, "Requirement descriptor must be an object.")
			continue
		}
		for _, key := range sortedKeys(entry) {
			if !requirementFieldSet[key] {
				c.add("UI_UNKNOWN_FIELD", entryPath+"."+key, "Unknown requirement field '"+key+"'.")
			}
		}
		keyText, isStr := entry["key"].(string)
		if !isStr || !DATASOURCE_KEY_RE.MatchString(keyText) {
			c.add("ROUTER_REQUIREMENT_INVALID", entryPath+".key", "Requirement key must match the dataSource key grammar.")
		} else if seenKeys[keyText] {
			c.add("ROUTER_REQUIREMENT_INVALID", entryPath+".key", "Duplicate requirement key '"+keyText+"'.")
		} else {
			seenKeys[keyText] = true
		}
		sourceText, isStr := entry["source"].(string)
		if !isStr || sourceText == "" {
			c.add("ROUTER_REQUIREMENT_INVALID", entryPath+".source", "Requirement source must be a non-empty string.")
		}
		preloadText, isStr := entry["preload"].(string)
		if !isStr || !preloadSet[preloadText] {
			c.add("ROUTER_REQUIREMENT_INVALID", entryPath+".preload", "Requirement preload must be ssr, client or both.")
		}
		if expressions.HasOwn(entry, "params") {
			checkValueOrExprMap(entry["params"], entryPath+".params", c)
		}
		if expressions.HasOwn(entry, "when") {
			when := entry["when"]
			if _, isBool := when.(bool); !isBool {
				checkExpressionTyped(when, entryPath+".when", c)
			}
		}
	}
}

func collectDocumentDataSources(documents map[string]any, typ string) map[string]any {
	if documents == nil {
		return nil
	}
	doc, ok := documents[typ].(map[string]any)
	if !ok {
		return nil
	}
	dataSources, ok := doc["dataSources"].(map[string]any)
	if !ok {
		return nil
	}
	return dataSources
}

func checkRequirementsAgainstDocuments(route map[string]any, path string, documents map[string]any, add func(code, path, message string)) {
	toText, ok := route["to"].(string)
	if !ok {
		return
	}
	requirements, ok := route["requirements"].(map[string]any)
	if !ok {
		return
	}
	list, ok := requirements["dataSources"].([]any)
	if !ok {
		return
	}
	declared := collectDocumentDataSources(documents, toText)
	if declared == nil {
		return
	}
	for index, rawEntry := range list {
		entry, ok := rawEntry.(map[string]any)
		if !ok {
			continue
		}
		key, ok := entry["key"].(string)
		if !ok {
			continue
		}
		docDeclaration, ok := declared[key].(map[string]any)
		if !ok {
			continue
		}
		entryPath := path + ".requirements.dataSources[" + itoa(index) + "]"
		docSource, isStr := docDeclaration["source"].(string)
		entrySource, entryIsStr := entry["source"].(string)
		if !isStr || !entryIsStr || docSource != entrySource {
			add("ROUTER_DATA_SOURCE_CONFLICT", entryPath, "Requirement '"+key+"' source conflicts with the document dataSource declaration.")
			continue
		}
		docParams := map[string]any{}
		if p, ok := docDeclaration["params"].(map[string]any); ok {
			docParams = p
		}
		routeParams := map[string]any{}
		if p, ok := entry["params"].(map[string]any); ok {
			routeParams = p
		}
		if !expressions.DeepEqual(docParams, routeParams) {
			add("ROUTER_DATA_SOURCE_CONFLICT", entryPath+".params", "Requirement '"+key+"' params conflict with the document dataSource declaration.")
		}
	}
}

type collectedRoute struct {
	route    map[string]any
	path     string
	fullPath string
	isRoot   bool
}

// ValidateRouter mirrors validateRouter in src/router/validate.ts.
func ValidateRouter(input any, options *ValidateRouterOptions) []expressions.Diagnostic {
	c := newCollector()
	add := c.add
	inputRecord, ok := input.(map[string]any)
	if !ok {
		add("UI_SCHEMA_INVALID", "", "RouterDocument/DocumentHead must be an object.")
		return c.items
	}
	_, routesIsArr := inputRecord["routes"].([]any)
	hasRouterKey := routesIsArr ||
		expressions.HasOwn(inputRecord, "name") ||
		expressions.HasOwn(inputRecord, "notFound") ||
		expressions.HasOwn(inputRecord, "forbidden") ||
		expressions.HasOwn(inputRecord, "errorBoundary") ||
		expressions.HasOwn(inputRecord, "meta")
	if !hasRouterKey {
		checkHeadDescriptor(inputRecord, "", true, add)
		return c.items
	}
	for _, key := range sortedKeys(inputRecord) {
		if !routerRootFieldSet[key] {
			add("UI_UNKNOWN_FIELD", key, "Unknown RouterDocument field '"+key+"'.")
		}
	}
	nameText, nameIsStr := inputRecord["name"].(string)
	if !nameIsStr || !DOCUMENT_NAME_RE.MatchString(nameText) {
		add("UI_SCHEMA_INVALID", "name", "RouterDocument name must match ^[a-z][a-z0-9-]*$.")
	}
	routesArr, routesOk := inputRecord["routes"].([]any)
	if !routesOk || len(routesArr) == 0 {
		add("UI_SCHEMA_INVALID", "routes", "RouterDocument routes must be a non-empty array.")
	}
	for _, field := range []string{"notFound", "forbidden", "errorBoundary"} {
		if expressions.HasOwn(inputRecord, field) {
			text, isStr := inputRecord[field].(string)
			if !isStr || !COMPONENT_TYPE_RE.MatchString(text) {
				add("UI_SCHEMA_INVALID", field, field+" must be a component type.")
			}
		}
	}
	if expressions.HasOwn(inputRecord, "head") {
		checkHeadDescriptor(inputRecord["head"], "head", false, add)
	}
	if expressions.HasOwn(inputRecord, "meta") {
		checkRouteMeta(inputRecord["meta"], "meta", add)
	}

	manifests := manifestSlotNames(nil)
	if options != nil {
		manifests = manifestSlotNames(options.Manifests)
	}
	layoutCtx := &layoutContext{c: c, manifests: manifests}
	names := map[string]string{}
	patterns := map[string]bool{}
	collected := []collectedRoute{}

	var walkRoute func(route any, path string, parentPattern *string, chainParams map[string]bool)
	walkRoute = func(route any, path string, parentPattern *string, chainParams map[string]bool) {
		routeRecord, ok := route.(map[string]any)
		if !ok {
			add("UI_SCHEMA_INVALID", path, "Route must be an object.")
			return
		}
		isRoot := parentPattern == nil
		for _, key := range sortedKeys(routeRecord) {
			if !routerRouteFieldSet[key] {
				add("UI_UNKNOWN_FIELD", path+"."+key, "Unknown route field '"+key+"'.")
			}
		}
		var ownPath *string
		if routePath, ok := routeRecord["path"].(string); !ok {
			add("UI_SCHEMA_INVALID", path+".path", "Route path must be a string.")
		} else if isRoot {
			if !ROOT_PATH_RE.MatchString(routePath) {
				add("UI_SCHEMA_INVALID", path+".path", "Root route path must match the absolute path grammar.")
			} else {
				ownPath = strPtr(routePath)
			}
		} else if len(routePath) > 0 && routePath[0] == '/' {
			add("ROUTER_NESTED_INVALID", path+".path", "Child route path must be relative (no leading slash).")
		} else if !CHILD_PATH_RE.MatchString(routePath) {
			add("ROUTER_NESTED_INVALID", path+".path", "Child route path is not a valid relative pattern.")
		} else {
			ownPath = strPtr(routePath)
		}

		nextParams := map[string]bool{}
		for k := range chainParams {
			nextParams[k] = true
		}
		var fullPath *string
		if ownPath != nil {
			ownStr := *ownPath
			var full string
			if isRoot {
				full = normalizeFullPattern(ownStr)
			} else {
				full = joinChildPattern(*parentPattern, ownStr)
			}
			fullPath = strPtr(full)
			if ownStr != "" {
				for _, segment := range splitSlash(ownStr) {
					if len(segment) == 0 || segment[0] != ':' {
						continue
					}
					paramName := segment[1:]
					if nextParams[paramName] {
						add("ROUTER_DUPLICATE_ROUTE", path+".path", "Parameter ':"+paramName+"' is repeated in the route chain.")
					}
					nextParams[paramName] = true
				}
			}
			patternKey := full
			if !isRoot && ownStr == "" {
				patternKey = full + "\u0000index:" + *parentPattern
			}
			if patterns[patternKey] {
				add("ROUTER_DUPLICATE_ROUTE", path+".path", "Duplicate normalized route pattern '"+full+"'.")
			} else {
				patterns[patternKey] = true
			}
			collected = append(collected, collectedRoute{route: routeRecord, path: path, fullPath: full, isRoot: isRoot})
		}

		hasTo := expressions.HasOwn(routeRecord, "to")
		hasRedirect := expressions.HasOwn(routeRecord, "redirect")
		hasChildren := expressions.HasOwn(routeRecord, "children")
		if !hasTo && !hasRedirect && !hasChildren {
			add("UI_SCHEMA_INVALID", path, "Route requires at least one of to, redirect or children.")
		}
		if hasTo {
			text, isStr := routeRecord["to"].(string)
			if !isStr || !COMPONENT_TYPE_RE.MatchString(text) {
				add("UI_SCHEMA_INVALID", path+".to", "Route to must be a component type.")
			}
		}
		if expressions.HasOwn(routeRecord, "name") {
			text, isStr := routeRecord["name"].(string)
			if !isStr || !ROUTE_NAME_RE.MatchString(text) {
				add("UI_SCHEMA_INVALID", path+".name", "Route name must match ^[A-Za-z_][A-Za-z0-9_]*$.")
			} else if existing, ok := names[text]; ok {
				add("ROUTER_DUPLICATE_ROUTE", path+".name", "Duplicate route name '"+text+"' (first at "+existing+").")
			} else {
				names[text] = path
			}
		}
		if expressions.HasOwn(routeRecord, "inputs") {
			checkValueOrExprMap(routeRecord["inputs"], path+".inputs", c)
		}
		if expressions.HasOwn(routeRecord, "guard") {
			checkGuard(routeRecord["guard"], path+".guard", c)
		}
		if hasRedirect {
			checkRedirect(routeRecord["redirect"], path+".redirect", c)
		}
		if expressions.HasOwn(routeRecord, "layout") {
			checkLayout(routeRecord["layout"], path+".layout", layoutCtx)
		}
		if expressions.HasOwn(routeRecord, "outlet") {
			outlet, isStr := routeRecord["outlet"].(string)
			if !isStr || !SLOT_NAME_RE.MatchString(outlet) {
				add("ROUTER_NESTED_INVALID", path+".outlet", "Route outlet must match the slot-name grammar.")
			} else if isRoot && outlet != "default" {
				add("ROUTER_NESTED_INVALID", path+".outlet", "Root route outlet may only be omitted or \"default\".")
			}
		}
		if expressions.HasOwn(routeRecord, "titleKey") {
			text, isStr := routeRecord["titleKey"].(string)
			if !isStr || text == "" {
				add("UI_SCHEMA_INVALID", path+".titleKey", "titleKey must be a non-empty string.")
			}
			if head, ok := routeRecord["head"].(map[string]any); ok && expressions.HasOwn(head, "title") {
				add("ROUTER_HEAD_CONFLICT", path+".head.title", "Route declares both titleKey and head.title.")
			}
		}
		if expressions.HasOwn(routeRecord, "head") {
			checkHeadDescriptor(routeRecord["head"], path+".head", false, add)
		}
		if expressions.HasOwn(routeRecord, "keepAlive") {
			checkKeepAlive(routeRecord["keepAlive"], path+".keepAlive", c)
		}
		if expressions.HasOwn(routeRecord, "transition") {
			checkTransition(routeRecord["transition"], path+".transition", c)
		}
		if expressions.HasOwn(routeRecord, "requirements") {
			checkRequirements(routeRecord["requirements"], path+".requirements", c)
		}
		if expressions.HasOwn(routeRecord, "errorBoundary") {
			text, isStr := routeRecord["errorBoundary"].(string)
			if !isStr || !COMPONENT_TYPE_RE.MatchString(text) {
				add("UI_SCHEMA_INVALID", path+".errorBoundary", "errorBoundary must be a component type.")
			}
		}
		if expressions.HasOwn(routeRecord, "meta") {
			checkRouteMeta(routeRecord["meta"], path+".meta", add)
		}
		if hasChildren {
			children, isArr := routeRecord["children"].([]any)
			if !isArr || len(children) == 0 {
				add("UI_SCHEMA_INVALID", path+".children", "Route children must be a non-empty array.")
			} else if fullPath != nil {
				for index, child := range children {
					walkRoute(child, path+".children["+itoa(index)+"]", fullPath, nextParams)
				}
			}
		}
	}

	if routes, ok := inputRecord["routes"].([]any); ok {
		for index, route := range routes {
			walkRoute(route, "routes["+itoa(index)+"]", nil, map[string]bool{})
		}
	}

	var documents map[string]any
	if options != nil {
		documents = options.Documents
	}
	for _, item := range collected {
		redirect := item.route["redirect"]
		redirectPath := item.path + ".redirect"
		targetName := func(target string) {
			if len(target) > 0 && target[0] == '/' {
				return
			}
			if _, ok := names[target]; !ok {
				add("ROUTER_UNKNOWN_ROUTE", redirectPath, "Redirect target '"+target+"' is not a declared route name.")
			}
		}
		if text, ok := redirect.(string); ok {
			targetName(text)
		} else if record, ok := redirect.(map[string]any); ok {
			if text, ok := record["to"].(string); ok && text != "" {
				targetName(text)
			}
		}
		checkRequirementsAgainstDocuments(item.route, item.path, documents, add)
	}

	var profileID *string
	if options != nil {
		profileID = ResolveProfileID(options.Profile)
	}
	if profileID != nil && (*profileID == "email" || *profileID == "print") {
		add("PROFILE_ROUTER_UNSUPPORTED", "", "RouterDocument is not supported on the "+*profileID+" profile.")
	}
	return c.items
}

func splitSlash(text string) []string {
	out := []string{}
	start := 0
	for i := 0; i < len(text); i++ {
		if text[i] == '/' {
			out = append(out, text[start:i])
			start = i + 1
		}
	}
	out = append(out, text[start:])
	return out
}

func joinStrings(items []string, sep string) string {
	out := ""
	for i, item := range items {
		if i > 0 {
			out += sep
		}
		out += item
	}
	return out
}
