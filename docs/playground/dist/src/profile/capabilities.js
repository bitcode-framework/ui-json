import { IMPERATIVE_EFFECTS, PRINT_FORBIDDEN_EFFECTS } from './manifest.js';
export function profileSupportsRawHtml(caps) {
    return caps.rawHtml === true;
}
export function profileSupportsAction(caps, type) {
    if (type === 'command') {
        return caps.actions.includes('command') ? { ok: true } : { ok: false, code: 'PROFILE_COMMAND_UNSUPPORTED' };
    }
    if (!caps.actions.includes(type))
        return { ok: false, code: 'PROFILE_ACTION_UNSUPPORTED' };
    return { ok: true };
}
export function profileSupportsEffect(caps, type) {
    if (caps.profile === 'email')
        return false;
    if (caps.profile === 'print' && PRINT_FORBIDDEN_EFFECTS.has(type))
        return false;
    if (caps.effects !== null && !caps.effects.includes(type))
        return false;
    return true;
}
export function profileSupportsImperativeEffect(caps, type) {
    if (!IMPERATIVE_EFFECTS.has(type))
        return profileSupportsEffect(caps, type);
    return profileSupportsEffect(caps, type);
}
export function profileSupportsOverlay(caps) {
    return caps.profile !== 'email' && caps.profile !== 'print';
}
export function profileSupportsRouter(caps) {
    return caps.profile !== 'email' && caps.profile !== 'print';
}
export function profileDescriptorsInert(caps) {
    return caps.profile === 'web-ssr' || caps.profile === 'email' || caps.profile === 'print';
}
export function profileSupportsLayerH(caps) {
    return caps.layerH === true;
}
export function profileComponentListed(caps, type) {
    if (caps.components === null)
        return null;
    return caps.components.includes(type);
}
