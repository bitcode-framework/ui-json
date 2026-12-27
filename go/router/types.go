package router

import (
	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/value"
)

// HeadDescriptor mirrors HeadDescriptor (optional head fields).
type HeadDescriptor map[string]any

// PathSegment mirrors PathSegment.
type PathSegment struct {
	Kind  string // "static" | "param" | "wildcard"
	Value string
	Name  string
}

// CompiledGuard mirrors CompiledSyncGuard | CompiledAsyncGuard.
type CompiledGuard struct {
	Kind string // "sync" | "async"

	// Sync guard value: boolean or canonical AST.
	ValueBool *bool
	ValueAST  any

	// Async guard fields.
	Key       string
	ExprBool  *bool
	ExprAST   any
	Input     map[string]*value.CompiledValue
	TimeoutMs int
}

// CompiledRedirect mirrors CompiledRedirect.
type CompiledRedirect struct {
	To      string
	IsPath  bool
	Params  map[string]*value.CompiledValue
	Query   map[string]*value.CompiledValue
	Replace bool
}

// CompiledLayoutBinding mirrors CompiledLayoutBinding.
type CompiledLayoutBinding struct {
	Kind      string // "outlet" | "component"
	Outlet    string
	Component string
	Inputs    map[string]*value.CompiledValue
}

// CompiledLayout mirrors CompiledLayout.
type CompiledLayout struct {
	Type  string
	Slot  string
	Slots map[string]*CompiledLayoutBinding
}

// NormalizedTransition mirrors NormalizedTransition.
type NormalizedTransition struct {
	Name          string
	Duration      float64
	Easing        string
	ReducedMotion string
}

// CompiledTransition mirrors CompiledTransition.
type CompiledTransition struct {
	Name          string // "none" or transition name
	Duration      float64
	Easing        string
	ReducedMotion string
}

// CompiledKeepAlive mirrors CompiledKeepAlive.
type CompiledKeepAlive struct {
	Max   int
	Evict string
	Scope string
}

// CompiledRequirement mirrors CompiledRequirement.
type CompiledRequirement struct {
	Key     string
	Source  string
	Preload string
	Params  map[string]*value.CompiledValue // nil => null
	When    *value.CompiledValue            // nil => null
}

// CompiledRoute mirrors CompiledRoute.
type CompiledRoute struct {
	Path          string
	FullPath      string
	RouteID       string
	Name          *string
	To            *string
	Inputs        map[string]*value.CompiledValue
	Guard         *CompiledGuard
	Redirect      *CompiledRedirect
	Layout        *CompiledLayout
	Outlet        string
	Children      []*CompiledRoute
	TitleKey      *string
	Head          HeadDescriptor
	KeepAlive     *CompiledKeepAlive
	Transition    *CompiledTransition
	Requirements  []*CompiledRequirement
	ErrorBoundary *string
	Meta          map[string]any
	Segments      []PathSegment
	Params        []string
	Wildcard      bool
	Index         bool
}

// CompiledRouter mirrors CompiledRouter.
type CompiledRouter struct {
	Compiled      bool
	Name          string
	Routes        []*CompiledRoute
	NotFound      *string
	Forbidden     *string
	ErrorBoundary *string
	Head          HeadDescriptor
	Meta          map[string]any
	Diagnostics   []expressions.Diagnostic
}

// ValidateRouterOptions mirrors ValidateRouterOptions.
type ValidateRouterOptions struct {
	Manifests any
	Profile   any
	Documents map[string]any
}

// RouterClock mirrors RouterClock.
type RouterClock struct {
	Now          func() float64
	SetTimeout   func(callback func(), ms float64) any
	ClearTimeout func(handle any)
}

// RouterAbortSignal mirrors RouterAbortSignal.
type RouterAbortSignal struct {
	Aborted             func() bool
	AddEventListener    func(listener func())
	RemoveEventListener func(listener func())
}

// GuardResolverRequest mirrors GuardResolverRequest.
type GuardResolverRequest struct {
	Key   string
	Input map[string]any
	Route map[string]any
}

// GuardResolver resolves an async guard. The returned value is expected to be a
// boolean; an error maps to a rejected resolver.
type GuardResolver func(request GuardResolverRequest) (any, error)

// RouteScope mirrors RouteScope.
type RouteScope struct {
	Permissions *expressions.PermissionSnapshot
	Meta        map[string]any
}

// RouterLocation mirrors RouterLocation.
type RouterLocation struct {
	Path  string
	Query map[string]string
}

// ResolveRouteOptions mirrors ResolveRouteOptions.
type ResolveRouteOptions struct {
	Scope         *RouteScope
	Profile       any
	GuardResolver GuardResolver
	Signal        *RouterAbortSignal
	Clock         *RouterClock
	Host          *expressions.EvaluateHost
}

// ResolvedRedirect mirrors ResolvedRedirect.
type ResolvedRedirect struct {
	Name    *string
	Path    string
	Replace bool
}

// ResolvedRequirement mirrors ResolvedRequirement.
type ResolvedRequirement struct {
	Key     string
	Source  string
	Preload string
	Params  map[string]any
	When    bool
}

// RouteResolution mirrors RouteResolution.
type RouteResolution struct {
	Name          *string
	Path          string
	Params        map[string]string
	Query         map[string]string
	Meta          map[string]any
	Matched       []string
	Outlet        map[string]string
	Head          HeadDescriptor
	Status        int
	Redirect      *ResolvedRedirect
	Guards        []string
	KeepAlive     []string
	Transition    *NormalizedTransition
	ErrorBoundary *string
	Requirements  []ResolvedRequirement
	Inputs        map[string]any
	Diagnostics   []expressions.Diagnostic
}

// ValidateHeadOptions mirrors ValidateHeadOptions.
type ValidateHeadOptions struct {
	Standalone bool
}

func strPtr(s string) *string { return &s }
func boolPtr(b bool) *bool    { return &b }
