package logic

// RuntimeError mirrors RuntimeError in src/runtime/errors.ts.
type RuntimeError struct {
	CodeValue        string
	MessageValue     string
	PathValue        string
	HasPathValue     bool
	NodePathValue    string
	HasNodePathValue bool
}

func (e *RuntimeError) Error() string {
	return e.MessageValue
}

func (e *RuntimeError) Code() string {
	return e.CodeValue
}

func (e *RuntimeError) Message() string {
	return e.MessageValue
}

func (e *RuntimeError) ErrorPath() (string, bool) {
	return e.PathValue, e.HasPathValue
}

func (e *RuntimeError) ErrorNodePath() (string, bool) {
	return e.NodePathValue, e.HasNodePathValue
}

func logicError(code, message string) *RuntimeError {
	return &RuntimeError{CodeValue: code, MessageValue: message}
}
