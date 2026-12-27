package expressions

import "strconv"

// NodePathFor mirrors nodePathFor.
func NodePathFor(location, kind string) string {
	if location == "" {
		return kind
	}
	return location + "." + kind
}

// FieldPathFor mirrors fieldPathFor.
func FieldPathFor(location, kind, field string) string {
	return NodePathFor(location, kind) + "." + field
}

// ArgLocation mirrors argLocation.
func ArgLocation(location, kind string, index int) string {
	return NodePathFor(location, kind) + ".args[" + strconv.Itoa(index) + "]"
}

// BranchLocation mirrors branchLocation.
func BranchLocation(location, kind, branch string) string {
	return NodePathFor(location, kind) + "." + branch
}

// NodeErrorPath mirrors nodeErrorPath.
func NodeErrorPath(location, kind string) (string, bool) {
	if location == "" {
		return "", false
	}
	if kind == "" {
		return location, true
	}
	return NodePathFor(location, kind), true
}
