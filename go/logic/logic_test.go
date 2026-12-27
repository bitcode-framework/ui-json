package logic_test

import (
	"testing"

	"github.com/bitcode-framework/ui-json/go/expressions"
	"github.com/bitcode-framework/ui-json/go/logic"
)

func newRuntime(t *testing.T, source logic.LogicSource, options *logic.LogicRuntimeOptions) *logic.LogicRuntime {
	t.Helper()
	runtime, err := logic.NewLogicRuntime(source, options)
	if err != nil {
		t.Fatalf("NewLogicRuntime failed: %v", err)
	}
	return runtime
}

func requireLogicError(t *testing.T, err error, code string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error %s, got nil", code)
	}
	if runtimeErr, ok := err.(*logic.RuntimeError); ok {
		if runtimeErr.Code() != code {
			t.Fatalf("expected error code %s, got %s (%s)", code, runtimeErr.Code(), runtimeErr.Message())
		}
		return
	}
	if exprErr, ok := expressions.IsExpressionError(err); ok {
		if exprErr.Code != code {
			t.Fatalf("expected error code %s, got %s (%s)", code, exprErr.Code, exprErr.Message)
		}
		return
	}
	t.Fatalf("expected coded error %s, got %T: %v", code, err, err)
}

func TestComputedExpressionAndStepConstructs(t *testing.T) {
	computedModule := map[string]any{
		"computed": map[string]any{
			"double": map[string]any{
				"params": []any{"x"},
				"expr":   "args.x * 2",
			},
			"gradeOf": map[string]any{
				"params": []any{"score"},
				"steps": []any{
					map[string]any{"let": "passing", "value": float64(60)},
					map[string]any{
						"if":   "args.score >= 90",
						"then": map[string]any{"return": "A"},
						"elif": []any{
							map[string]any{"when": "args.score >= args.passing", "then": map[string]any{"return": "B"}},
						},
						"else": map[string]any{"return": "F"},
					},
				},
			},
			"findIndex": map[string]any{
				"params": []any{"rows"},
				"steps": []any{
					map[string]any{
						"forEach": "row",
						"in":      "args.rows",
						"index":   "i",
						"steps": []any{
							map[string]any{"if": "args.row.amount == 3", "then": map[string]any{"return": map[string]any{"$expr": "args.i"}}},
						},
					},
					map[string]any{"return": map[string]any{"$expr": "-1"}},
				},
			},
			"nextOdd": map[string]any{
				"params": []any{"limit"},
				"steps": []any{
					map[string]any{
						"for":  "i",
						"from": float64(1),
						"to":   float64(10),
						"step": float64(2),
						"steps": []any{
							map[string]any{"if": "args.i > args.limit", "then": map[string]any{"return": map[string]any{"$expr": "args.i"}}},
						},
					},
					map[string]any{"return": float64(0)},
				},
			},
			"labelOf": map[string]any{
				"params": []any{"code"},
				"steps": []any{
					map[string]any{
						"switch": "args.code",
						"cases": []any{
							map[string]any{"when": float64(1), "then": map[string]any{"return": "one"}},
							map[string]any{"when": float64(2), "then": map[string]any{"return": "two"}},
						},
						"default": map[string]any{"return": "other"},
					},
				},
			},
			"classifyOf": map[string]any{
				"params": []any{"n"},
				"steps": []any{
					map[string]any{
						"match": []any{
							map[string]any{"when": "args.n < 0", "then": map[string]any{"return": "negative"}},
							map[string]any{"when": "args.n == 0", "then": map[string]any{"return": "zero"}},
						},
						"default": map[string]any{"return": "positive"},
					},
				},
			},
			"fallOff": map[string]any{"steps": []any{map[string]any{"let": "x", "value": float64(1)}}},
		},
		"handlers": map[string]any{
			"save": map[string]any{
				"params": []any{"payload"},
				"steps": []any{
					map[string]any{
						"callAction": map[string]any{
							"type":  "operation",
							"name":  "records.save",
							"input": map[string]any{"$expr": "args.payload"},
						},
						"result": "saved",
					},
					map[string]any{"return": map[string]any{"$expr": "args.saved.data.id"}},
				},
			},
			"fallOffHandler": map[string]any{"steps": []any{map[string]any{"let": "x", "value": float64(1)}}},
		},
	}
	computed, _ := computedModule["computed"].(map[string]any)
	handlers, _ := computedModule["handlers"].(map[string]any)
	runtime := newRuntime(t, logic.LogicSource{
		Modules: map[string]logic.LogicModule{
			"calc": {Version: "1.0.0", Computed: computed, Handlers: handlers},
		},
	}, &logic.LogicRuntimeOptions{
		CallAction: func(descriptor map[string]any, scope expressions.ExpressionScope) (any, error) {
			if descriptor["name"] != "records.save" {
				t.Fatalf("unexpected callAction descriptor: %#v", descriptor)
			}
			return map[string]any{"ok": true, "data": map[string]any{"id": float64(7)}}, nil
		},
	})

	value, err := runtime.EvaluateComputed("calc.double", []any{float64(21)}, expressions.ExpressionScope{})
	if err != nil || value != float64(42) {
		t.Fatalf("calc.double = %#v, %v; want 42", value, err)
	}
	value, err = runtime.EvaluateComputed("calc.gradeOf", []any{float64(95)}, expressions.ExpressionScope{})
	if err != nil || value != "A" {
		t.Fatalf("calc.gradeOf(95) = %#v, %v", value, err)
	}
	value, err = runtime.EvaluateComputed("calc.gradeOf", []any{float64(70)}, expressions.ExpressionScope{})
	if err != nil || value != "B" {
		t.Fatalf("calc.gradeOf(70) = %#v, %v", value, err)
	}
	value, err = runtime.EvaluateComputed("calc.gradeOf", []any{float64(10)}, expressions.ExpressionScope{})
	if err != nil || value != "F" {
		t.Fatalf("calc.gradeOf(10) = %#v, %v", value, err)
	}
	rows := []any{
		map[string]any{"amount": float64(2)},
		map[string]any{"amount": float64(3)},
		map[string]any{"amount": float64(4)},
	}
	value, err = runtime.EvaluateComputed("calc.findIndex", []any{rows}, expressions.ExpressionScope{})
	if err != nil || value != float64(1) {
		t.Fatalf("calc.findIndex = %#v, %v; want 1", value, err)
	}
	value, err = runtime.EvaluateComputed("calc.nextOdd", []any{float64(4)}, expressions.ExpressionScope{})
	if err != nil || value != float64(5) {
		t.Fatalf("calc.nextOdd = %#v, %v; want 5", value, err)
	}
	value, err = runtime.EvaluateComputed("calc.labelOf", []any{float64(2)}, expressions.ExpressionScope{})
	if err != nil || value != "two" {
		t.Fatalf("calc.labelOf(2) = %#v, %v", value, err)
	}
	value, err = runtime.EvaluateComputed("calc.labelOf", []any{float64(9)}, expressions.ExpressionScope{})
	if err != nil || value != "other" {
		t.Fatalf("calc.labelOf(9) = %#v, %v", value, err)
	}
	value, err = runtime.EvaluateComputed("calc.classifyOf", []any{float64(0)}, expressions.ExpressionScope{})
	if err != nil || value != "zero" {
		t.Fatalf("calc.classifyOf(0) = %#v, %v", value, err)
	}
	value, err = runtime.EvaluateComputed("calc.fallOff", nil, expressions.ExpressionScope{})
	if err != nil || value != nil {
		t.Fatalf("calc.fallOff = %#v, %v; want nil", value, err)
	}

	result, err := runtime.ExecuteHandler("calc.save", []any{map[string]any{"name": "A"}}, expressions.ExpressionScope{})
	if err != nil {
		t.Fatalf("calc.save failed: %v", err)
	}
	if result["ok"] != true || result["data"] != float64(7) {
		t.Fatalf("calc.save = %#v", result)
	}
	result, err = runtime.ExecuteHandler("calc.fallOffHandler", nil, expressions.ExpressionScope{})
	if err != nil {
		t.Fatalf("calc.fallOffHandler failed: %v", err)
	}
	if result["ok"] != true || result["data"] != nil {
		t.Fatalf("calc.fallOffHandler = %#v", result)
	}
}

func TestLogicLimitsForbiddenAndErrors(t *testing.T) {
	modules := map[string]logic.LogicModule{
		"limits": {
			Version: "1.0.0",
			Computed: map[string]any{
				"tooMany": map[string]any{
					"steps": []any{
						map[string]any{"for": "i", "from": float64(0), "to": float64(1001), "steps": []any{
							map[string]any{"let": "x", "value": float64(1)},
						}},
					},
				},
				"burn": map[string]any{
					"steps": []any{
						map[string]any{"for": "i", "from": float64(0), "to": float64(1000), "steps": []any{
							map[string]any{"for": "j", "from": float64(0), "to": float64(1000), "steps": []any{
								map[string]any{"let": "x", "value": float64(1)},
							}},
						}},
					},
				},
				"whileLoop": map[string]any{
					"steps": []any{
						map[string]any{"while": "true", "steps": []any{map[string]any{"return": nil}}},
					},
				},
				"zeroStep": map[string]any{
					"steps": []any{
						map[string]any{"for": "i", "from": float64(0), "to": float64(3), "step": float64(0), "steps": []any{
							map[string]any{"let": "x", "value": float64(1)},
						}},
					},
				},
				"dup": map[string]any{
					"steps": []any{
						map[string]any{"let": "x", "value": float64(1)},
						map[string]any{"let": "x", "value": float64(2)},
						map[string]any{"return": map[string]any{"$expr": "args.x"}},
					},
				},
				"callActionInComputed": map[string]any{
					"steps": []any{
						map[string]any{"callAction": map[string]any{"type": "operation", "name": "records.save"}},
					},
				},
			},
			Handlers: map[string]any{
				"commandAction": map[string]any{
					"steps": []any{
						map[string]any{"callAction": map[string]any{"type": "command", "target": "dialog", "command": "open"}},
					},
				},
			},
		},
		"cycle": {
			Version: "1.0.0",
			Computed: map[string]any{
				"loop": map[string]any{"params": []any{"x"}, "expr": "cycle.loop(args.x)"},
			},
		},
		"split": {
			Version:  "1.0.0",
			Computed: map[string]any{"flag": map[string]any{"expr": "true"}},
			Handlers: map[string]any{"run": map[string]any{"steps": []any{}}},
		},
	}
	runtime := newRuntime(t, logic.LogicSource{Modules: modules}, nil)

	_, err := runtime.EvaluateComputed("limits.tooMany", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_LOOP_LIMIT_EXCEEDED")

	_, err = runtime.EvaluateComputed("limits.burn", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_STEP_BUDGET_EXCEEDED")

	_, err = runtime.EvaluateComputed("limits.whileLoop", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_FORBIDDEN_CONSTRUCT")

	_, err = runtime.EvaluateComputed("limits.zeroStep", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_LOOP_INVALID_RANGE")

	_, err = runtime.EvaluateComputed("limits.dup", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_NAME_DUPLICATE")

	_, err = runtime.EvaluateComputed("limits.callActionInComputed", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_CALLACTION_ACTION_INVALID")

	_, err = runtime.ExecuteHandler("limits.commandAction", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_CALLACTION_ACTION_INVALID")

	_, err = runtime.EvaluateComputed("cycle.loop", []any{float64(1)}, expressions.ExpressionScope{})
	requireLogicError(t, err, "EXPR_CYCLE")

	_, err = runtime.EvaluateComputed("missing.export", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_REF_UNRESOLVED")

	_, err = runtime.EvaluateComputed("split.run", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_REF_KIND_MISMATCH")

	_, err = runtime.ExecuteHandler("split.flag", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_REF_KIND_MISMATCH")

	// arity mismatch
	arityModule := map[string]logic.LogicModule{
		"calc": {Version: "1.0.0", Computed: map[string]any{
			"double": map[string]any{"params": []any{"x"}, "expr": "args.x * 2"},
		}},
	}
	arityRuntime := newRuntime(t, logic.LogicSource{Modules: arityModule}, nil)
	_, err = arityRuntime.EvaluateComputed("calc.double", nil, expressions.ExpressionScope{})
	requireLogicError(t, err, "LOGIC_ARITY_MISMATCH")
}

func TestLogicUsesPins(t *testing.T) {
	libModule := map[string]any{"version": "1.0.0", "computed": map[string]any{"dbl": map[string]any{"params": []any{"x"}, "expr": "args.x * 2"}}}
	source := logic.LogicSource{
		Modules: map[string]logic.LogicModule{
			"lib": {Version: "1.0.0", Computed: libModule["computed"].(map[string]any)},
		},
	}

	_, err := logic.NewLogicRuntime(source, &logic.LogicRuntimeOptions{
		Modules: map[string]any{"logic/lib": libModule},
		Uses: map[string]logic.UsesPin{
			"lib": {Path: "logic/lib", Version: "2.0.0", HasVersion: true},
		},
	})
	requireLogicError(t, err, "LOGIC_MODULE_PIN_MISMATCH")

	_, err = logic.NewLogicRuntime(source, &logic.LogicRuntimeOptions{
		Modules: map[string]any{"logic/lib": libModule},
		Uses: map[string]logic.UsesPin{
			"lib": {
				Path: "logic/lib", Version: "1.0.0", HasVersion: true,
				SHA256: "0000000000000000000000000000000000000000000000000000000000000000", HasSHA256: true,
			},
		},
	})
	requireLogicError(t, err, "LOGIC_MODULE_PIN_MISMATCH")

	runtime, err := logic.NewLogicRuntime(source, &logic.LogicRuntimeOptions{
		Modules: map[string]any{"logic/lib": libModule},
		Uses: map[string]logic.UsesPin{
			"lib": {Path: "logic/lib", Version: "1.0.0", HasVersion: true},
		},
	})
	if err != nil {
		t.Fatalf("matching version pin failed: %v", err)
	}
	value, err := runtime.EvaluateComputed("lib.dbl", []any{float64(4)}, expressions.ExpressionScope{})
	if err != nil || value != float64(8) {
		t.Fatalf("lib.dbl = %#v, %v", value, err)
	}
}
