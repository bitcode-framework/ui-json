import { normalizeManifest, } from './manifest.js';
const ALL_PROFILES = ['web', 'web-ssr', 'flutter', 'react-native', 'email', 'print'];
const INTERACTIVE_PROFILES = ['web', 'web-ssr', 'flutter', 'react-native'];
const STATIC_PROFILES = ['web', 'web-ssr', 'flutter', 'react-native', 'email', 'print'];
function implementationFor(type, profiles) {
    const out = {};
    for (const profile of profiles)
        out[profile] = `builtin://${type}/${profile}`;
    return out;
}
function nativeManifest(type, props, extra = {}) {
    const profiles = extra.profiles ?? ALL_PROFILES;
    return {
        type,
        version: '1.0.0',
        tier: 'native',
        profiles,
        props,
        implementation: implementationFor(type, profiles),
        ...extra,
    };
}
const INPUT_FIELD_PROPS = {
    name: { type: 'string', required: true },
    value: { type: 'any', bindable: true },
    labelKey: { type: 'string' },
    description: { type: 'string' },
    descriptionKey: { type: 'string' },
    placeholderKey: { type: 'string' },
    error: { type: 'any' },
    errorKey: { type: 'string' },
    disabled: { type: 'boolean', bindable: true },
    readOnly: { type: 'boolean', bindable: true },
    required: { type: 'boolean', bindable: true },
    rules: { type: 'array' },
};
const FIELD_COMMANDS = {
    focus: {},
    blur: {},
    reset: {},
    validate: {},
};
const FORM_SLOTS = {
    default: { required: false },
    header: { required: false },
    footer: { required: false },
};
export const BUILTIN_MANIFESTS = {
    'ui/text': nativeManifest('ui/text', {
        textKey: { type: 'string' },
        text: { type: 'any' },
        params: { type: 'object' },
    }, { profiles: STATIC_PROFILES }),
    'ui/heading': nativeManifest('ui/heading', {
        textKey: { type: 'string' },
        text: { type: 'any' },
        params: { type: 'object' },
        headingLevel: { type: 'number' },
    }, { profiles: STATIC_PROFILES }),
    'ui/button': nativeManifest('ui/button', {
        textKey: { type: 'string' },
        text: { type: 'any' },
        params: { type: 'object' },
        variant: { type: 'string' },
        size: { type: 'string' },
        disabled: { type: 'boolean', bindable: true },
        loading: { type: 'boolean' },
    }, {
        profiles: INTERACTIVE_PROFILES,
        events: { press: { payload: {} } },
        commands: { focus: {}, blur: {} },
        slots: { default: { required: false } },
    }),
    'ui/form': nativeManifest('ui/form', {
        titleKey: { type: 'string' },
        disabled: { type: 'boolean', bindable: true },
        readOnly: { type: 'boolean', bindable: true },
        required: { type: 'boolean', bindable: true },
        validation: { type: 'object' },
    }, {
        profiles: INTERACTIVE_PROFILES,
        events: {
            submit: { payload: {} },
            change: { payload: { value: 'any', name: 'string' } },
        },
        commands: { submit: {}, reset: {}, validate: {}, focus: {} },
        slots: FORM_SLOTS,
        inherits: ['disabled', 'readOnly', 'required'],
    }),
    'ui/input-text': nativeManifest('ui/input-text', INPUT_FIELD_PROPS, {
        profiles: INTERACTIVE_PROFILES,
        events: { change: { payload: { value: 'string', name: 'string' } } },
        commands: FIELD_COMMANDS,
    }),
    'ui/input-number': nativeManifest('ui/input-number', INPUT_FIELD_PROPS, {
        profiles: INTERACTIVE_PROFILES,
        events: { change: { payload: { value: 'number', name: 'string' } } },
        commands: { ...FIELD_COMMANDS, increment: {}, decrement: {} },
    }),
    'ui/input-boolean': nativeManifest('ui/input-boolean', INPUT_FIELD_PROPS, {
        profiles: INTERACTIVE_PROFILES,
        events: { change: { payload: { value: 'boolean', name: 'string' } } },
        commands: FIELD_COMMANDS,
    }),
    'ui/textarea': nativeManifest('ui/textarea', { ...INPUT_FIELD_PROPS, rows: { type: 'number' } }, {
        profiles: INTERACTIVE_PROFILES,
        events: { change: { payload: { value: 'string', name: 'string' } } },
        commands: FIELD_COMMANDS,
    }),
    'ui/select': nativeManifest('ui/select', { ...INPUT_FIELD_PROPS, options: { type: 'array' } }, {
        profiles: INTERACTIVE_PROFILES,
        events: { change: { payload: { value: 'any', name: 'string' } } },
        commands: FIELD_COMMANDS,
    }),
    'ui/alert': nativeManifest('ui/alert', {
        messageKey: { type: 'string' },
        message: { type: 'any' },
        messageParams: { type: 'object' },
        params: { type: 'object' },
        level: { type: 'string' },
    }, { profiles: STATIC_PROFILES }),
    'ui/badge': nativeManifest('ui/badge', {
        textKey: { type: 'string' },
        text: { type: 'any' },
        params: { type: 'object' },
        tone: { type: 'string' },
    }, { profiles: STATIC_PROFILES }),
    'ui/card': nativeManifest('ui/card', {
        titleKey: { type: 'string' },
        title: { type: 'any' },
        params: { type: 'object' },
    }, {
        profiles: STATIC_PROFILES,
        slots: {
            default: { required: false },
            header: { required: false },
            footer: { required: false },
        },
    }),
    'ui/spinner': nativeManifest('ui/spinner', { labelKey: { type: 'string' } }, { profiles: STATIC_PROFILES }),
    'ui/dialog': nativeManifest('ui/dialog', {
        open: { type: 'boolean', bindable: true },
        titleKey: { type: 'string' },
        title: { type: 'any' },
        params: { type: 'object' },
        titleParams: { type: 'object' },
    }, {
        profiles: INTERACTIVE_PROFILES,
        events: { close: { payload: { reason: 'string' } } },
        commands: { focus: {}, close: {} },
        slots: { default: { required: false } },
    }),
    'ui/raw-html': nativeManifest('ui/raw-html', {
        html: { type: 'any', bindable: false },
        asset: { type: 'string', bindable: false },
        src: { type: 'string', bindable: false },
    }, { profiles: ['web'] }),
};
export const BUILTIN_UI_TYPES = Object.keys(BUILTIN_MANIFESTS);
export const BUILTIN_NORMALIZED = Object.fromEntries(Object.entries(BUILTIN_MANIFESTS).map(([type, manifest]) => [type, normalizeManifest(manifest)]));
export const OVERLAY_TYPES = new Set(['ui/dialog']);
export const INTERACTIVE_REQUIRES_LABEL = new Set([
    'ui/button',
    'ui/input-text',
    'ui/input-number',
    'ui/input-boolean',
    'ui/textarea',
    'ui/select',
]);
