package expressions

import "fmt"

// OperatorSpec mirrors OperatorSpec in src/expressions/operators.ts.
type OperatorSpec struct {
	Op          string
	Family      string
	MinArgs     int
	MaxArgs     int
	HasMaxArgs  bool
	Operands    string
	Result      string
	Description string
}

// OperatorSpecs is the canonical 27-operator table.
var OperatorSpecs = []OperatorSpec{
	{Op: "eq", Family: "comparison", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "value, value", Result: "boolean", Description: "Deep structural equality without coercion."},
	{Op: "ne", Family: "comparison", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "value, value", Result: "boolean", Description: "Negated deep structural equality."},
	{Op: "gt", Family: "comparison", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "number, number", Result: "boolean", Description: "Greater than."},
	{Op: "gte", Family: "comparison", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "number, number", Result: "boolean", Description: "Greater than or equal."},
	{Op: "lt", Family: "comparison", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "number, number", Result: "boolean", Description: "Less than."},
	{Op: "lte", Family: "comparison", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "number, number", Result: "boolean", Description: "Less than or equal."},
	{Op: "and", Family: "boolean", MinArgs: 2, Operands: "boolean...", Result: "boolean", Description: "Short-circuit boolean conjunction."},
	{Op: "or", Family: "boolean", MinArgs: 2, Operands: "boolean...", Result: "boolean", Description: "Short-circuit boolean disjunction."},
	{Op: "not", Family: "boolean", MinArgs: 1, MaxArgs: 1, HasMaxArgs: true, Operands: "boolean", Result: "boolean", Description: "Boolean negation."},
	{Op: "add", Family: "arithmetic", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "number, number", Result: "number", Description: "Addition."},
	{Op: "sub", Family: "arithmetic", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "number, number", Result: "number", Description: "Subtraction."},
	{Op: "mul", Family: "arithmetic", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "number, number", Result: "number", Description: "Multiplication."},
	{Op: "div", Family: "arithmetic", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "number, number", Result: "number", Description: "Division; divisor zero is EXPR_OP_DIV_ZERO."},
	{Op: "mod", Family: "arithmetic", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "number, number", Result: "number", Description: "Remainder; divisor zero is EXPR_OP_DIV_ZERO."},
	{Op: "neg", Family: "arithmetic", MinArgs: 1, MaxArgs: 1, HasMaxArgs: true, Operands: "number", Result: "number", Description: "Numeric negation."},
	{Op: "sum", Family: "aggregation", MinArgs: 1, Operands: "list...", Result: "number", Description: "Sum of numeric list elements; empty gives 0."},
	{Op: "count", Family: "aggregation", MinArgs: 1, Operands: "list...", Result: "number", Description: "Element count across lists."},
	{Op: "min", Family: "aggregation", MinArgs: 1, Operands: "list...", Result: "number", Description: "Minimum of numeric list elements; empty is EXPR_OP_TYPE."},
	{Op: "max", Family: "aggregation", MinArgs: 1, Operands: "list...", Result: "number", Description: "Maximum of numeric list elements; empty is EXPR_OP_TYPE."},
	{Op: "avg", Family: "aggregation", MinArgs: 1, Operands: "list...", Result: "number", Description: "Average of numeric list elements; empty is EXPR_OP_TYPE."},
	{Op: "concat", Family: "string-list", MinArgs: 0, Operands: "string... | list...", Result: "string | list", Description: "Concatenate strings or lists; no args gives \"\"."},
	{Op: "contains", Family: "string-list", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "string|list, string|value", Result: "boolean", Description: "Substring or deep-equality element containment."},
	{Op: "startsWith", Family: "string-list", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "string, string", Result: "boolean", Description: "String prefix check."},
	{Op: "endsWith", Family: "string-list", MinArgs: 2, MaxArgs: 2, HasMaxArgs: true, Operands: "string, string", Result: "boolean", Description: "String suffix check."},
	{Op: "isEmpty", Family: "null-empty", MinArgs: 1, MaxArgs: 1, HasMaxArgs: true, Operands: "value", Result: "boolean", Description: "True for null, \"\", [] and {}."},
	{Op: "isNotEmpty", Family: "null-empty", MinArgs: 1, MaxArgs: 1, HasMaxArgs: true, Operands: "value", Result: "boolean", Description: "Negated isEmpty."},
	{Op: "coalesce", Family: "null-empty", MinArgs: 2, Operands: "value...", Result: "value", Description: "First non-null argument; all null gives null."},
}

var operatorLookup = func() map[string]OperatorSpec {
	out := make(map[string]OperatorSpec, len(OperatorSpecs))
	for _, spec := range OperatorSpecs {
		out[spec.Op] = spec
	}
	return out
}()

// OperatorNames is the set of the 27 canonical operator names.
var OperatorNames = operatorLookup

// GetOperatorSpec returns the operator spec when present.
func GetOperatorSpec(op any) (OperatorSpec, bool) {
	name, ok := op.(string)
	if !ok {
		return OperatorSpec{}, false
	}
	spec, found := operatorLookup[name]
	return spec, found
}

// IsOperatorName reports whether op is one of the 27 canonical operators.
func IsOperatorName(op any) bool {
	_, ok := GetOperatorSpec(op)
	return ok
}

// ArityError mirrors arityError: nil when arity is acceptable.
func ArityError(op string, argCount int) *string {
	spec, ok := operatorLookup[op]
	if !ok {
		msg := fmt.Sprintf("Unknown operator '%s'.", op)
		return &msg
	}
	if argCount < spec.MinArgs {
		msg := fmt.Sprintf("Operator '%s' requires at least %d argument(s), got %d.", op, spec.MinArgs, argCount)
		return &msg
	}
	if spec.HasMaxArgs && argCount > spec.MaxArgs {
		msg := fmt.Sprintf("Operator '%s' accepts at most %d argument(s), got %d.", op, spec.MaxArgs, argCount)
		return &msg
	}
	return nil
}
