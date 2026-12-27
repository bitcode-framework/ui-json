package profile

// ActionCapabilityCheck mirrors ActionCapabilityCheck.
type ActionCapabilityCheck struct {
	OK   bool
	Code string
}

// ProfileSupportsRawHtml mirrors profileSupportsRawHtml.
func ProfileSupportsRawHtml(caps *NormalizedProfileCapabilities) bool {
	return caps != nil && caps.RawHTML
}

// ProfileSupportsAction mirrors profileSupportsAction.
func ProfileSupportsAction(caps *NormalizedProfileCapabilities, typ string) ActionCapabilityCheck {
	if caps == nil {
		return ActionCapabilityCheck{OK: false, Code: "PROFILE_ACTION_UNSUPPORTED"}
	}
	if typ == "command" {
		if containsString(caps.Actions, "command") {
			return ActionCapabilityCheck{OK: true}
		}
		return ActionCapabilityCheck{OK: false, Code: "PROFILE_COMMAND_UNSUPPORTED"}
	}
	if !containsString(caps.Actions, typ) {
		return ActionCapabilityCheck{OK: false, Code: "PROFILE_ACTION_UNSUPPORTED"}
	}
	return ActionCapabilityCheck{OK: true}
}

// ProfileSupportsEffect mirrors profileSupportsEffect.
func ProfileSupportsEffect(caps *NormalizedProfileCapabilities, typ string) bool {
	if caps == nil {
		return false
	}
	if caps.Profile == "email" {
		return false
	}
	if caps.Profile == "print" && PrintForbiddenEffects[typ] {
		return false
	}
	if caps.HasEffects && !containsString(caps.Effects, typ) {
		return false
	}
	return true
}

// ProfileSupportsImperativeEffect mirrors profileSupportsImperativeEffect.
func ProfileSupportsImperativeEffect(caps *NormalizedProfileCapabilities, typ string) bool {
	if !ImperativeEffects[typ] {
		return ProfileSupportsEffect(caps, typ)
	}
	return ProfileSupportsEffect(caps, typ)
}

// ProfileSupportsOverlay mirrors profileSupportsOverlay.
func ProfileSupportsOverlay(caps *NormalizedProfileCapabilities) bool {
	if caps == nil {
		return false
	}
	return caps.Profile != "email" && caps.Profile != "print"
}

// ProfileSupportsRouter mirrors profileSupportsRouter.
func ProfileSupportsRouter(caps *NormalizedProfileCapabilities) bool {
	if caps == nil {
		return false
	}
	return caps.Profile != "email" && caps.Profile != "print"
}

// ProfileDescriptorsInert mirrors profileDescriptorsInert.
func ProfileDescriptorsInert(caps *NormalizedProfileCapabilities) bool {
	if caps == nil {
		return false
	}
	return caps.Profile == "web-ssr" || caps.Profile == "email" || caps.Profile == "print"
}

// ProfileSupportsLayerH mirrors profileSupportsLayerH.
func ProfileSupportsLayerH(caps *NormalizedProfileCapabilities) bool {
	return caps != nil && caps.LayerH
}

// ProfileComponentListed mirrors profileComponentListed.
// The second return value is false when the profile lists no component allowlist (TS null).
func ProfileComponentListed(caps *NormalizedProfileCapabilities, typ string) (bool, bool) {
	if caps == nil || !caps.HasComponents {
		return false, false
	}
	return containsString(caps.Components, typ), true
}

func containsString(items []string, target string) bool {
	for _, item := range items {
		if item == target {
			return true
		}
	}
	return false
}
