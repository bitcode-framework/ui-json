package expressions

import (
	"encoding/json"
	"fmt"
)

// ExpressionErrorCodes is the canonical v1 EXPR_* vocabulary (spec/expressions-v1.md §9).
var ExpressionErrorCodes = []string{
	"EXPR_PATH_MISSING",
	"EXPR_PATH_UNAUTHORIZED",
	"EXPR_PATH_MALFORMED",
	"EXPR_OP_ARITY",
	"EXPR_OP_TYPE",
	"EXPR_OP_DIV_ZERO",
	"EXPR_CALL_UNKNOWN_FN",
	"EXPR_CALL_FN_PLATFORM",
	"EXPR_CALL_ARG_TYPE",
	"EXPR_LITERAL_INVALID",
	"EXPR_NODE_INVALID",
	"EXPR_DEPTH_EXCEEDED",
	"EXPR_STEP_BUDGET_EXCEEDED",
	"EXPR_CYCLE",
	"EXPR_TEXT_SYNTAX",
	"EXPR_TEXT_TOO_LONG",
	"EXPR_TEXT_LAMBDA_DEPTH",
	"EXPR_I18N_MESSAGE_INVALID",
	"EXPR_I18N_ARG_MISSING",
	"EXPR_I18N_ARG_TYPE",
	"EXPR_OBJECT_PATH_INVALID",
}

var expressionErrorCodeSet = func() map[string]bool {
	out := make(map[string]bool, len(ExpressionErrorCodes))
	for _, code := range ExpressionErrorCodes {
		out[code] = true
	}
	return out
}()

// ExpressionError carries a spec error code and optional AST/data locations.
type ExpressionError struct {
	Code        string   `json:"code"`
	Message     string   `json:"message"`
	NodePath    string   `json:"nodePath,omitempty"`
	Path        string   `json:"path,omitempty"`
	Suggestions []string `json:"suggestions,omitempty"`
}

func (e *ExpressionError) Error() string {
	return e.Message
}

// MarshalJSON encodes like JSON.stringify: lone surrogates (WTF-8) are emitted
// as \uXXXX escapes and optional fields are omitted when unset.
func (e *ExpressionError) MarshalJSON() ([]byte, error) {
	record := map[string]any{
		"code":    e.Code,
		"message": e.Message,
	}
	if e.NodePath != "" {
		record["nodePath"] = e.NodePath
	}
	if e.Path != "" {
		record["path"] = e.Path
	}
	if len(e.Suggestions) > 0 {
		record["suggestions"] = e.Suggestions
	}
	return []byte(JSONStringify(record)), nil
}

var _ json.Marshaler = (*ExpressionError)(nil)

// ErrorOptions mirrors ExpressionErrorOptions in src/expressions/errors.ts.
type ErrorOptions struct {
	NodePath    string
	Path        string
	Suggestions []string
	HasNodePath bool
	HasPath     bool
}

// ExprError builds an ExpressionError.
func ExprError(code, message string, options *ErrorOptions) *ExpressionError {
	err := &ExpressionError{Code: code, Message: message}
	if options != nil {
		if options.HasNodePath || options.NodePath != "" {
			err.NodePath = options.NodePath
		}
		if options.HasPath || options.Path != "" {
			err.Path = options.Path
		}
		if options.Suggestions != nil {
			err.Suggestions = append([]string(nil), options.Suggestions...)
		}
	}
	return err
}

// IsExpressionError reports whether value is an error carrying a canonical EXPR_* code.
func IsExpressionError(err error) (*ExpressionError, bool) {
	if err == nil {
		return nil, false
	}
	if e, ok := err.(*ExpressionError); ok {
		if expressionErrorCodeSet[e.Code] {
			return e, true
		}
		return nil, false
	}
	return nil, false
}

const (
	ExprMaxDepth = 64
	ExprMaxSteps = 10000
)

// Diagnostic is the general ui-json diagnostic shape (spec/diagnostics-v1.md).
type Diagnostic struct {
	Code        string   `json:"code"`
	Message     string   `json:"message"`
	Severity    string   `json:"severity"`
	Source      string   `json:"source,omitempty"`
	Path        string   `json:"path,omitempty"`
	NodePath    string   `json:"nodePath,omitempty"`
	Suggestions []string `json:"suggestions,omitempty"`
}

// DiagnosticSource maps a diagnostic code prefix to its source (src/validation/common.ts).
func DiagnosticSource(code string) string {
	switch {
	case hasPrefix(code, "PROFILE_"):
		return "profile"
	case hasPrefix(code, "EXPR_"):
		return "expression"
	case hasPrefix(code, "LOGIC_"):
		return "logic"
	case hasPrefix(code, "STYLE_"):
		return "style"
	case hasPrefix(code, "ROUTER_"):
		return "router"
	case hasPrefix(code, "VALIDATION_") || hasPrefix(code, "FORM_"):
		return "form"
	case hasPrefix(code, "SSR_") || hasPrefix(code, "HYDRATION_") || code == "UI_SNAPSHOT_TOO_LARGE":
		return "ssr"
	case hasPrefix(code, "CODEC_"):
		return "codec"
	case hasPrefix(code, "UI_VERSION_") || hasPrefix(code, "UI_MANIFEST_") || hasPrefix(code, "UI_TYPE_") ||
		hasPrefix(code, "UI_NAMESPACE_") || hasPrefix(code, "UI_COMPONENT_"):
		return "manifest"
	case code == "UI_I18N_KEY_MISSING":
		return "runtime"
	default:
		return "language"
	}
}

func hasPrefix(s, prefix string) bool {
	return len(s) >= len(prefix) && s[:len(prefix)] == prefix
}

// DiagnosticSeverity maps a code to its severity.
func DiagnosticSeverity(code string) string {
	if code == "UI_I18N_KEY_MISSING" {
		return "warning"
	}
	return "error"
}

var defaultMessages = map[string]string{
	"UI_I18N_KEY_MISSING": "Key is missing from the locale catalog.",
	"UI_SCHEMA_INVALID":   "Document structure does not match the schema.",
}

// MakeDiagnostic builds a Diagnostic with the canonical severity/source/fallback message.
func MakeDiagnostic(code, path, message string) Diagnostic {
	if message == "" {
		if m, ok := defaultMessages[code]; ok {
			message = m
		} else {
			message = fmt.Sprintf("ui-json diagnostic %s.", code)
		}
	}
	d := Diagnostic{
		Code:     code,
		Message:  message,
		Severity: DiagnosticSeverity(code),
		Source:   DiagnosticSource(code),
	}
	if path != "" {
		d.Path = path
	}
	return d
}

// DiagnosticLiftOptions mirrors DiagnosticLiftOptions in src/expressions/errors.ts.
type DiagnosticLiftOptions struct {
	Severity string
	Source   string
	Path     string
}

// ExpressionErrorToDiagnostic lifts an ExpressionError into the general Diagnostic shape.
func ExpressionErrorToDiagnostic(err *ExpressionError, options *DiagnosticLiftOptions) Diagnostic {
	severity := "error"
	source := "expression"
	path := err.Path
	if options != nil {
		if options.Severity != "" {
			severity = options.Severity
		}
		if options.Source != "" {
			source = options.Source
		}
		if options.Path != "" {
			path = options.Path
		}
	}
	d := Diagnostic{
		Code:     err.Code,
		Message:  err.Message,
		Severity: severity,
		Source:   source,
	}
	if path != "" {
		d.Path = path
	}
	if err.NodePath != "" {
		d.NodePath = err.NodePath
	}
	if len(err.Suggestions) > 0 {
		d.Suggestions = append([]string(nil), err.Suggestions...)
	}
	return d
}
