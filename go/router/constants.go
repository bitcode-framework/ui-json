// Package router implements RouterDocument validation, compilation and route
// resolution, mirroring src/router/*.
package router

import (
	"regexp"

	"github.com/bitcode-framework/ui-json/go/jsregex"
)

func mustCompileJS(pattern string) *jsregex.Regex {
	re, err := jsregex.Compile(pattern)
	if err != nil {
		panic(err)
	}
	return re
}

// ROUTER_ROOT_FIELDS mirrors ROUTER_ROOT_FIELDS.
var ROUTER_ROOT_FIELDS = []string{
	"name", "routes", "notFound", "forbidden", "errorBoundary", "head", "meta",
}

// ROUTER_ROUTE_FIELDS mirrors ROUTER_ROUTE_FIELDS.
var ROUTER_ROUTE_FIELDS = []string{
	"path", "to", "name", "inputs", "guard", "redirect", "layout", "outlet",
	"children", "titleKey", "head", "keepAlive", "transition", "requirements",
	"errorBoundary", "meta",
}

// HEAD_FIELDS mirrors HEAD_FIELDS.
var HEAD_FIELDS = []string{
	"title", "description", "canonical", "robots", "openGraph", "twitter", "jsonLd", "lang", "dir",
}

// HEAD_SCALAR_FIELDS mirrors HEAD_SCALAR_FIELDS.
var HEAD_SCALAR_FIELDS = []string{
	"title", "description", "canonical", "robots", "jsonLd", "lang", "dir",
}

// DOCUMENT_HEAD_ANCHOR_FIELDS mirrors DOCUMENT_HEAD_ANCHOR_FIELDS.
var DOCUMENT_HEAD_ANCHOR_FIELDS = []string{
	"title", "description", "canonical", "robots", "openGraph", "twitter", "jsonLd",
}

// HEAD_ROBOTS mirrors HEAD_ROBOTS.
var HEAD_ROBOTS = []string{"index,follow", "noindex,follow", "index,nofollow", "noindex,nofollow"}

// OPEN_GRAPH_FIELDS mirrors OPEN_GRAPH_FIELDS.
var OPEN_GRAPH_FIELDS = []string{"title", "description", "type", "image", "url", "siteName", "locale"}

// TWITTER_FIELDS mirrors TWITTER_FIELDS.
var TWITTER_FIELDS = []string{"card", "title", "description", "image", "site"}

// OPEN_GRAPH_TYPES mirrors OPEN_GRAPH_TYPES.
var OPEN_GRAPH_TYPES = []string{"website", "article", "product", "profile"}

// TWITTER_CARDS mirrors TWITTER_CARDS.
var TWITTER_CARDS = []string{"summary", "summary_large_image"}

// TRANSITION_TOKENS mirrors TRANSITION_TOKENS.
var TRANSITION_TOKENS = []string{
	"none", "fade", "slide-left", "slide-right", "slide-up", "slide-down", "zoom",
}

// TRANSITION_NAMES mirrors TRANSITION_NAMES.
var TRANSITION_NAMES = []string{
	"fade", "slide-left", "slide-right", "slide-up", "slide-down", "zoom",
}

// TRANSITION_EASINGS mirrors TRANSITION_EASINGS.
var TRANSITION_EASINGS = []string{"linear", "ease", "ease-in", "ease-out", "ease-in-out"}

// REDUCED_MOTION_VALUES mirrors REDUCED_MOTION_VALUES.
var REDUCED_MOTION_VALUES = []string{"disable", "ignore"}

// PRELOAD_VALUES mirrors PRELOAD_VALUES.
var PRELOAD_VALUES = []string{"ssr", "client", "both"}

// KEEP_ALIVE_EVICT mirrors KEEP_ALIVE_EVICT.
var KEEP_ALIVE_EVICT = []string{"lru", "fifo"}

// KEEP_ALIVE_SCOPE mirrors KEEP_ALIVE_SCOPE.
var KEEP_ALIVE_SCOPE = []string{"route", "outlet"}

// Numeric limits mirrored from constants.ts.
const (
	TRANSITION_DEFAULT_DURATION       = 200
	TRANSITION_DEFAULT_EASING         = "ease"
	TRANSITION_DEFAULT_REDUCED_MOTION = "disable"
	TRANSITION_MIN_DURATION           = 50
	TRANSITION_MAX_DURATION           = 2000
	KEEP_ALIVE_DEFAULT_MAX            = 1
	KEEP_ALIVE_MIN_MAX                = 1
	KEEP_ALIVE_MAX_MAX                = 50
	GUARD_DEFAULT_TIMEOUT_MS          = 10000
	GUARD_MIN_TIMEOUT_MS              = 100
	GUARD_MAX_TIMEOUT_MS              = 60000
	ROUTER_MAX_REDIRECTS              = 5
	JSON_LD_MAX_BYTES                 = 32768
	ROUTE_META_MAX_KEYS               = 64
	ROUTE_META_MAX_STRING             = 1024
)

// Regexes mirrored from constants.ts (Go RE2-compatible forms).
var (
	COMPONENT_TYPE_RE    = regexp.MustCompile(`^[a-z][a-z0-9-]*(?:/[a-z][a-z0-9-]*)+$`)
	DOCUMENT_NAME_RE     = regexp.MustCompile(`^[a-z][a-z0-9-]*$`)
	ROUTE_NAME_RE        = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
	SLOT_NAME_RE         = regexp.MustCompile(`^[a-z][a-zA-Z0-9_-]*$`)
	DATASOURCE_KEY_RE    = regexp.MustCompile(`^[a-z][a-zA-Z0-9]*$`)
	ASYNC_GUARD_KEY_RE   = regexp.MustCompile(`^[a-z][a-zA-Z0-9._-]*$`)
	ROOT_PATH_RE         = regexp.MustCompile(`^/(?:(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*)(?:/(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*))*)?(?:/\*)?$`)
	CHILD_PATH_RE        = regexp.MustCompile(`^(?:(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*)(?:/(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]*))*(?:/\*)?)?$`)
	HEAD_KEY_RE          = regexp.MustCompile(`^[a-z0-9_]+(?:\.[a-z0-9_]+)+$`)
	CANONICAL_URL_RE     = mustCompileJS(`^(?:https?://[^\s#]+|/[^\s#]*)$`)
	ABS_URL_RE           = mustCompileJS(`^https?://[^\s#]+$`)
	OPEN_GRAPH_LOCALE_RE = regexp.MustCompile(`^[a-z]{2}(?:-[A-Z]{2})?$`)
	TWITTER_SITE_RE      = regexp.MustCompile(`^@[A-Za-z0-9_]{1,30}$`)
	LANG_RE              = regexp.MustCompile(`^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$`)
)

// GUARD_REQUEST_IDLE mirrors GUARD_REQUEST_IDLE.
const GUARD_REQUEST_IDLE = "idle"

func stringSet(items []string) map[string]bool {
	out := make(map[string]bool, len(items))
	for _, item := range items {
		out[item] = true
	}
	return out
}

var (
	routerRootFieldSet  = stringSet(ROUTER_ROOT_FIELDS)
	routerRouteFieldSet = stringSet(ROUTER_ROUTE_FIELDS)
	headFieldSet        = stringSet(HEAD_FIELDS)
	openGraphFieldSet   = stringSet(OPEN_GRAPH_FIELDS)
	twitterFieldSet     = stringSet(TWITTER_FIELDS)
	transitionTokenSet  = stringSet(TRANSITION_TOKENS)
	transitionNameSet   = stringSet(TRANSITION_NAMES)
	transitionEasingSet = stringSet(TRANSITION_EASINGS)
	reducedMotionSet    = stringSet(REDUCED_MOTION_VALUES)
	preloadSet          = stringSet(PRELOAD_VALUES)
	keepAliveEvictSet   = stringSet(KEEP_ALIVE_EVICT)
	keepAliveScopeSet   = stringSet(KEEP_ALIVE_SCOPE)
	headRobotsSet       = stringSet(HEAD_ROBOTS)
	openGraphTypeSet    = stringSet(OPEN_GRAPH_TYPES)
	twitterCardSet      = stringSet(TWITTER_CARDS)
)
