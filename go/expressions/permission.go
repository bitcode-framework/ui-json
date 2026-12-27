package expressions

// PathAuthorizationResult mirrors PathAuthorizationResult.
type PathAuthorizationResult struct {
	Allowed bool
	Reason  string
}

var gatedAllowlistKey = map[string]string{
	"values":   "allowedValueFields",
	"data":     "allowedDataKeys",
	"services": "allowedServices",
}

// DenyReasonForRoot mirrors denyReasonForRoot.
func DenyReasonForRoot(root string) string {
	if root == "services" {
		return "unauthorized-service"
	}
	return "unauthorized-field"
}

func isGatedNamespace(root string) bool {
	return root == "values" || root == "data" || root == "services"
}

func readAllowlist(snapshot *PermissionSnapshot, key string) ([]string, bool) {
	if snapshot == nil {
		return nil, false
	}
	var ptr *[]string
	switch key {
	case "allowedValueFields":
		ptr = snapshot.AllowedValueFields
	case "allowedDataKeys":
		ptr = snapshot.AllowedDataKeys
	case "allowedServices":
		ptr = snapshot.AllowedServices
	case "superuser":
		if snapshot.HasSuperuser {
			if snapshot.Superuser {
				return []string{"true"}, true
			}
			return []string{"false"}, true
		}
		return nil, false
	}
	if ptr == nil {
		return nil, false
	}
	return *ptr, true
}

func allowlistMember(allowlist []string, segment string) bool {
	for _, entry := range allowlist {
		if entry == segment {
			return true
		}
	}
	return false
}

func isActiveSnapshot(snapshot *PermissionSnapshot) bool {
	if snapshot == nil {
		return false
	}
	if super, ok := readAllowlist(snapshot, "superuser"); ok && len(super) == 1 && super[0] == "true" {
		return false
	}
	return true
}

func anyAllowlistDefined(snapshot *PermissionSnapshot) bool {
	for _, key := range []string{"allowedValueFields", "allowedDataKeys", "allowedServices"} {
		if _, ok := readAllowlist(snapshot, key); ok {
			return true
		}
	}
	return false
}

// AuthorizePathAccess mirrors authorizePathAccess in src/expressions/permission.ts.
func AuthorizePathAccess(root string, firstAccessor *PathAccessor, snapshot *PermissionSnapshot) PathAuthorizationResult {
	if !isGatedNamespace(root) {
		return PathAuthorizationResult{Allowed: true}
	}
	if !isActiveSnapshot(snapshot) {
		return PathAuthorizationResult{Allowed: true}
	}
	reason := DenyReasonForRoot(root)
	if firstAccessor == nil || firstAccessor.Kind != "property" {
		return PathAuthorizationResult{Allowed: false, Reason: reason}
	}
	allowlistKey := gatedAllowlistKey[root]
	allowlist, defined := readAllowlist(snapshot, allowlistKey)
	if !defined {
		if anyAllowlistDefined(snapshot) {
			return PathAuthorizationResult{Allowed: false, Reason: reason}
		}
		return PathAuthorizationResult{Allowed: true}
	}
	if allowlistMember(allowlist, firstAccessor.Name) {
		return PathAuthorizationResult{Allowed: true}
	}
	return PathAuthorizationResult{Allowed: false, Reason: reason}
}

func filterRecord(record map[string]any, allowlist []string, defined bool) map[string]any {
	if !defined {
		return map[string]any{}
	}
	out := map[string]any{}
	for key, value := range record {
		if allowlistMember(allowlist, key) {
			out[key] = value
		}
	}
	return out
}

// BuildPermissionFilteredScope mirrors buildPermissionFilteredScope.
func BuildPermissionFilteredScope(scope ExpressionScope) ExpressionScope {
	snapshot := scope.Permissions
	copy := scope
	if !isActiveSnapshot(snapshot) {
		return copy
	}
	vf, vfDefined := readAllowlist(snapshot, "allowedValueFields")
	dk, dkDefined := readAllowlist(snapshot, "allowedDataKeys")
	sv, svDefined := readAllowlist(snapshot, "allowedServices")
	copy.Values = filterRecord(scope.Values, vf, vfDefined)
	copy.Data = filterRecord(scope.Data, dk, dkDefined)
	copy.Services = filterRecord(scope.Services, sv, svDefined)
	return copy
}
