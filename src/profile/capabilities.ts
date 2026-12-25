import type { NormalizedProfileCapabilities } from './manifest.ts';
import { IMPERATIVE_EFFECTS, PRINT_FORBIDDEN_EFFECTS } from './manifest.ts';

export type ActionCapabilityCheck =
  | { ok: true }
  | { ok: false; code: 'PROFILE_ACTION_UNSUPPORTED' | 'PROFILE_COMMAND_UNSUPPORTED' };

export function profileSupportsRawHtml(caps: NormalizedProfileCapabilities): boolean {
  return caps.rawHtml === true;
}

export function profileSupportsAction(
  caps: NormalizedProfileCapabilities,
  type: string,
): ActionCapabilityCheck {
  if (type === 'command') {
    return caps.actions.includes('command') ? { ok: true } : { ok: false, code: 'PROFILE_COMMAND_UNSUPPORTED' };
  }
  if (!caps.actions.includes(type)) return { ok: false, code: 'PROFILE_ACTION_UNSUPPORTED' };
  return { ok: true };
}

export function profileSupportsEffect(
  caps: NormalizedProfileCapabilities,
  type: string,
): boolean {
  if (caps.profile === 'email') return false;
  if (caps.profile === 'print' && PRINT_FORBIDDEN_EFFECTS.has(type)) return false;
  if (caps.effects !== null && !caps.effects.includes(type)) return false;
  return true;
}

export function profileSupportsImperativeEffect(
  caps: NormalizedProfileCapabilities,
  type: string,
): boolean {
  if (!IMPERATIVE_EFFECTS.has(type)) return profileSupportsEffect(caps, type);
  return profileSupportsEffect(caps, type);
}

export function profileSupportsOverlay(caps: NormalizedProfileCapabilities): boolean {
  return caps.profile !== 'email' && caps.profile !== 'print';
}

export function profileSupportsRouter(caps: NormalizedProfileCapabilities): boolean {
  return caps.profile !== 'email' && caps.profile !== 'print';
}

export function profileDescriptorsInert(caps: NormalizedProfileCapabilities): boolean {
  return caps.profile === 'web-ssr' || caps.profile === 'email' || caps.profile === 'print';
}

export function profileSupportsLayerH(caps: NormalizedProfileCapabilities): boolean {
  return caps.layerH === true;
}

export function profileComponentListed(
  caps: NormalizedProfileCapabilities,
  type: string,
): boolean | null {
  if (caps.components === null) return null;
  return caps.components.includes(type);
}
