// Package compiler implements the ui-json document compiler and RenderPlan
// compiler, mirroring src/compiler/{compile,actions,dependencies,render-plan}.ts.
package compiler

import (
	"github.com/bitcode-framework/ui-json/go/components"
	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/value"
)

// CompiledFlags mirrors CompiledFlags.
type CompiledFlags struct {
	Disabled bool
	ReadOnly bool
	Required bool
}

// CompiledBinding mirrors CompiledBinding.
type CompiledBinding struct {
	Prop  string
	Path  string
	Kind  string // "bind" | "forward"
	Owner string
}

// CompiledA11y mirrors CompiledA11y.
type CompiledA11y struct {
	LabelKey          *string
	DescriptionKey    *string
	LabelParams       map[string]*value.CompiledValue
	DescriptionParams map[string]*value.CompiledValue
	Role              *string
	HeadingLevel      *float64
}

// CompiledSlotAcceptArg mirrors CompiledSlotAcceptArg.
type CompiledSlotAcceptArg struct {
	Type       *string
	Required   *bool
	Default    any
	HasDefault bool
}

// CompiledSlot mirrors CompiledSlot.
type CompiledSlot struct {
	Children []CompiledNode
	Args     map[string]*value.CompiledValue
	Accept   map[string]CompiledSlotAcceptArg
}

// CompiledInputDeclaration mirrors CompiledInputDeclaration.
type CompiledInputDeclaration struct {
	Type       *string
	Required   *bool
	Bindable   *bool
	Default    any
	HasDefault bool
}

// CompiledNode is any compiled node kind.
type CompiledNode interface {
	NodeKind() string
	NodeKey() string
}

// CompiledComponentNode mirrors CompiledComponentNode.
type CompiledComponentNode struct {
	Kind            string
	Key             string
	Type            string
	Version         *string
	ID              *string
	Props           map[string]*value.CompiledValue
	Events          map[string]any
	Children        []CompiledNode
	Slots           map[string]CompiledSlot
	A11y            *CompiledA11y
	Style           map[string]any
	Bindings        []CompiledBinding
	Flags           CompiledFlags
	ValidationRules []map[string]any
	FieldRules      []map[string]any
	RawHtml         *components.SanitizedRawHtml
	Dependencies    []string
	Profiles        []string
	Inherits        []string
	Boundary        bool
	CallArgs        map[string]*value.CompiledValue
	CallInputs      map[string]CompiledInputDeclaration
	ExpansionState  map[string]*value.CompiledValue
	CallChildren    []CompiledNode
	SourcePath      *string
}

func (n *CompiledComponentNode) NodeKind() string { return "component" }
func (n *CompiledComponentNode) NodeKey() string  { return n.Key }

// CompiledIfBranch mirrors CompiledIfBranch.
type CompiledIfBranch struct {
	When any
	Then []CompiledNode
}

// CompiledIfNode mirrors CompiledIfNode.
type CompiledIfNode struct {
	Kind       string
	Key        string
	Branches   []CompiledIfBranch
	Else       []CompiledNode
	HasElse    bool
	SourcePath *string
}

func (n *CompiledIfNode) NodeKind() string { return "if" }
func (n *CompiledIfNode) NodeKey() string  { return n.Key }

// CompiledForNode mirrors CompiledForNode.
type CompiledForNode struct {
	Kind       string
	Key        string
	Items      any
	Where      any
	HasWhere   bool
	As         string
	Index      string
	ItemKey    any
	Children   []CompiledNode
	Empty      []CompiledNode
	HasEmpty   bool
	Frame      string
	SourcePath *string
}

func (n *CompiledForNode) NodeKind() string { return "for" }
func (n *CompiledForNode) NodeKey() string  { return n.Key }

// CompiledSlotNode mirrors CompiledSlotNode.
type CompiledSlotNode struct {
	Kind         string
	Key          string
	Name         string
	Args         map[string]*value.CompiledValue
	Fallback     []CompiledNode
	CallChildren []CompiledNode
	CallOwner    *string
	Accept       map[string]CompiledSlotAcceptArg
	Required     bool
	SourcePath   *string
}

func (n *CompiledSlotNode) NodeKind() string { return "slot" }
func (n *CompiledSlotNode) NodeKey() string  { return n.Key }

// CompiledFragmentNode mirrors CompiledFragmentNode.
type CompiledFragmentNode struct {
	Kind       string
	Key        string
	Children   []CompiledNode
	SourcePath *string
}

func (n *CompiledFragmentNode) NodeKind() string { return "fragment" }
func (n *CompiledFragmentNode) NodeKey() string  { return n.Key }

// CompiledErrorNode mirrors CompiledErrorNode.
type CompiledErrorNode struct {
	Kind        string
	Key         string
	Diagnostics []expressions.Diagnostic
	SourcePath  *string
}

func (n *CompiledErrorNode) NodeKind() string { return "error" }
func (n *CompiledErrorNode) NodeKey() string  { return n.Key }

// CompiledDataSourceRequirement mirrors CompiledDataSourceRequirement.
type CompiledDataSourceRequirement struct {
	Key    string
	Source string
	Kind   *string
	Params map[string]*value.CompiledValue
	When   *value.CompiledValue
	Hooks  map[string]any
}

// CompiledRouteDataSourceRequirement mirrors CompiledRouteDataSourceRequirement.
type CompiledRouteDataSourceRequirement struct {
	Key     string
	RouteID string
	Preload string
}

// CompiledRouteRequirements mirrors CompiledRouteRequirements.
type CompiledRouteRequirements struct {
	Guards      []any
	Head        map[string]any
	Preload     string
	DataSources []any
}

// CompiledRequirements mirrors CompiledRequirements.
type CompiledRequirements struct {
	DataSources []CompiledDataSourceRequirement
	Route       CompiledRouteRequirements
}

// CompiledComponentSummary mirrors CompiledComponentSummary.
type CompiledComponentSummary struct {
	Tier     string
	Version  string
	Profiles []string
}

// CompiledRawHtmlAllowlist mirrors CompiledRawHtmlAllowlist.
type CompiledRawHtmlAllowlist struct {
	Origins    []string
	Tags       []string
	Attributes []string
}

// CompiledLogicModule mirrors CompiledLogicModule.
type CompiledLogicModule struct {
	Computed map[string]any
	Handlers map[string]any
}

// CompiledLogic mirrors CompiledLogic.
type CompiledLogic struct {
	Computed map[string]any
	Handlers map[string]any
	Modules  map[string]*CompiledLogicModule
}

// CompiledDocument mirrors CompiledDocument.
type CompiledDocument struct {
	Document         map[string]any
	ProfileSet       []string
	Root             CompiledNode
	Requirements     CompiledRequirements
	Components       map[string]CompiledComponentSummary
	Validation       map[string][]map[string]any
	RawHtmlAllowlist CompiledRawHtmlAllowlist
	Diagnostics      []expressions.Diagnostic
	State            map[string]*value.CompiledValue
	Inputs           map[string]CompiledInputDeclaration
	Logic            *CompiledLogic
}

// CompileDocumentOptions mirrors CompileDocumentOptions.
type CompileDocumentOptions struct {
	Profile            any
	HasProfile         bool
	ProfileManifest    any
	HasProfileManifest bool
	Manifests          any
	Documents          map[string]any
	Modules            map[string]any
	LogicModules       map[string]any
	Tokens             any
	RawHtmlAllowlist   *components.RawHtmlAllowlist
	RouteRequirements  map[string]any
}

// RenderFlagSet mirrors RenderFlagSet.
type RenderFlagSet struct {
	Disabled bool
	ReadOnly bool
	Required bool
}

// RenderNode is any rendered RenderPlan node.
type RenderNode interface {
	NodeKind() string
	NodeKey() string
	ToMap() map[string]any
}

// RenderElementNode mirrors RenderElementNode.
type RenderElementNode struct {
	Kind            string
	Key             string
	Type            string
	Props           map[string]any
	Flags           RenderFlagSet
	Bindings        map[string]map[string]any
	A11y            map[string]any
	Style           map[string]any
	Children        []RenderNode
	Events          map[string]any
	Inert           *bool
	Version         *string
	ID              *string
	RawHtml         map[string]any
	ValidationRules []map[string]any
	HasValidation   bool
	Dependencies    []string
}

func (n *RenderElementNode) NodeKind() string { return "element" }
func (n *RenderElementNode) NodeKey() string  { return n.Key }

// RenderFragmentNode mirrors RenderFragmentNode.
type RenderFragmentNode struct {
	Kind     string
	Key      string
	Children []RenderNode
}

func (n *RenderFragmentNode) NodeKind() string { return "fragment" }
func (n *RenderFragmentNode) NodeKey() string  { return n.Key }

// RenderSlotNode mirrors RenderSlotNode.
type RenderSlotNode struct {
	Kind     string
	Key      string
	Name     string
	Children []RenderNode
	Args     map[string]any
	Fallback []RenderNode
}

func (n *RenderSlotNode) NodeKind() string { return "slot" }
func (n *RenderSlotNode) NodeKey() string  { return n.Key }

// RenderRepeatItem mirrors RenderRepeatItem.
type RenderRepeatItem struct {
	Key   string
	Index int
	Node  RenderNode
}

// RenderRepeatNode mirrors RenderRepeatNode.
type RenderRepeatNode struct {
	Kind  string
	Key   string
	Items []RenderRepeatItem
	Empty []RenderNode
}

func (n *RenderRepeatNode) NodeKind() string { return "repeat" }
func (n *RenderRepeatNode) NodeKey() string  { return n.Key }

// RenderErrorNode mirrors RenderErrorNode.
type RenderErrorNode struct {
	Kind        string
	Key         string
	Diagnostics []expressions.Diagnostic
}

func (n *RenderErrorNode) NodeKind() string { return "error" }
func (n *RenderErrorNode) NodeKey() string  { return n.Key }

// RenderPlanLogicOptions mirrors RenderPlanLogicOptions.
type RenderPlanLogicOptions struct {
	Logic   *CompiledLogic
	Modules map[string]any
}

// RenderPlanOptions mirrors RenderPlanOptions.
type RenderPlanOptions struct {
	Profile          any
	ProfileManifest  any
	Scope            *expressions.ExpressionScope
	Host             expressions.EvaluateHost
	Router           any
	Tokens           any
	I18nCatalog      map[string]map[string]string
	RawHtmlAllowlist *components.RawHtmlAllowlist
	LogicRuntime     *RenderPlanLogicOptions
}

// RenderPlanResult mirrors RenderPlanResult.
type RenderPlanResult struct {
	Profile     string
	Root        RenderNode
	Diagnostics []expressions.Diagnostic
	Router      map[string]any
}
