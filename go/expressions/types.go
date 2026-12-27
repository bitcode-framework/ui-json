package expressions

import "time"

// PermissionSnapshot mirrors PermissionSnapshot in src/expressions/types.ts.
// Pointer fields distinguish "absent" from an empty allowlist.
type PermissionSnapshot struct {
	AllowedValueFields *[]string
	AllowedDataKeys    *[]string
	AllowedServices    *[]string
	Facts              map[string]bool
	HasFacts           bool
	Superuser          bool
	HasSuperuser       bool
}

// View returns the JS-shaped permissions object exposed through the `permissions` path root.
func (s *PermissionSnapshot) View() map[string]any {
	out := map[string]any{}
	if s == nil {
		return out
	}
	if s.AllowedValueFields != nil {
		items := make([]any, len(*s.AllowedValueFields))
		for i, v := range *s.AllowedValueFields {
			items[i] = v
		}
		out["allowedValueFields"] = items
	}
	if s.AllowedDataKeys != nil {
		items := make([]any, len(*s.AllowedDataKeys))
		for i, v := range *s.AllowedDataKeys {
			items[i] = v
		}
		out["allowedDataKeys"] = items
	}
	if s.AllowedServices != nil {
		items := make([]any, len(*s.AllowedServices))
		for i, v := range *s.AllowedServices {
			items[i] = v
		}
		out["allowedServices"] = items
	}
	if s.HasFacts {
		facts := map[string]any{}
		for k, v := range s.Facts {
			facts[k] = v
		}
		out["facts"] = facts
	}
	if s.HasSuperuser {
		out["superuser"] = s.Superuser
	}
	return out
}

// ExpressionScope mirrors ExpressionScope in src/expressions/types.ts.
type ExpressionScope struct {
	Values      map[string]any
	Meta        map[string]any
	Data        map[string]any
	Services    map[string]any
	Args        map[string]any
	Permissions *PermissionSnapshot
	// Sigils holds optional $-prefixed bindings ($self, $parent, $root, $index).
	Sigils map[string]any
}

// NestedBindings holds lambda/sigil bindings ($self, $parent, $root, $index).
type NestedBindings map[string]any

// LogicFunctionCall is a document computed/handler call resolved by the logic runtime.
type LogicFunctionCall struct {
	Args  []any
	Scope ExpressionScope
}

// EvaluateHost mirrors EvaluateHost in src/expressions/types.ts.
type EvaluateHost struct {
	Now               func() any
	Locale            string
	Nested            NestedBindings
	PlatformFunctions []string
	Functions         map[string]func(LogicFunctionCall) (any, error)
	I18nCatalog       map[string]map[string]string
	I18nPluralRules   func(locale string, count float64) string
	DiagnosticSink    func(Diagnostic)
}

// ValidateExpressionOptions mirrors ValidateExpressionOptions.
type ValidateExpressionOptions struct {
	PlatformFunctions []string
	AllowedFunctions  []string
}

// ExpressionValidationResult mirrors ExpressionValidationResult.
type ExpressionValidationResult struct {
	Valid    bool
	Errors   []*ExpressionError
	Warnings []*ExpressionError
}

// LambdaBinding mirrors LambdaBinding.
type LambdaBinding struct {
	Self          any
	Index         float64
	ArgsOverrides map[string]any
}

// BuiltinCallContext mirrors BuiltinCallContext.
type BuiltinCallContext struct {
	ValidateLambda func(lambda any) error
	InvokeLambda   func(lambda any, binding LambdaBinding) (any, error)
	NowIso         func() (string, error)
	DefaultLocale  func() string
	MetaLocale     func() (string, bool)
	I18nCatalog    func() map[string]map[string]string
	PluralLocale   func(locale string, count float64) string
	EmitDiagnostic func(Diagnostic)
}

// BuiltinFunc is the Go shape of a builtin implementation.
type BuiltinFunc func(args []any, ctx *BuiltinCallContext) (any, error)

// HostNowValue is a convenience for hosts that need to return a clock instant.
func HostNowValue(t time.Time) any {
	return t.UTC()
}
