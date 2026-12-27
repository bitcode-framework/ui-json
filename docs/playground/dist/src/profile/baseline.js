// Canonical baseline manifests matching examples/positive/profile/*.json (spec/profiles-v1.md §7).
export const BASELINE_PROFILE_MANIFESTS = {
    'web': {
        "profile": "web",
        "description": "Web SPA host with rawHtml enabled and full Layer H + commands.",
        "capabilities": {
            "rawHtml": true,
            "layerH": true,
            "actions": [
                "operation",
                "model",
                "url",
                "local",
                "handler",
                "ref",
                "command"
            ],
            "effects": [
                "setValue",
                "setMeta",
                "setError",
                "resetForm",
                "refreshDataSource",
                "invalidateKey",
                "toast",
                "navigate",
                "emit",
                "focus",
                "scrollTo",
                "measure"
            ],
            "components": [
                "ui/text",
                "ui/heading",
                "ui/button",
                "ui/form",
                "ui/input-text",
                "ui/input-number",
                "ui/input-boolean",
                "ui/textarea",
                "ui/select",
                "ui/alert",
                "ui/badge",
                "ui/card",
                "ui/spinner",
                "ui/dialog",
                "ui/raw-html",
                "sales/order-card",
                "acme/chart"
            ],
            "styles": {
                "reactive": true,
                "states": [
                    "hover",
                    "focus",
                    "focusVisible",
                    "active",
                    "disabled",
                    "selected",
                    "invalid"
                ],
                "breakpoints": [
                    "sm",
                    "md",
                    "lg",
                    "xl"
                ],
                "containerQueries": true,
                "transitions": true,
                "animations": true,
                "printBreaks": false
            }
        }
    },
    'web-ssr': {
        "profile": "web-ssr",
        "description": "SSR HTML host: descriptors inert, no Layer H execution, rawHtml rejected.",
        "capabilities": {
            "rawHtml": false,
            "layerH": false,
            "actions": [
                "operation",
                "model",
                "url",
                "local",
                "command"
            ],
            "effects": [
                "setValue",
                "setMeta",
                "setError",
                "resetForm",
                "refreshDataSource",
                "invalidateKey",
                "toast",
                "navigate",
                "emit",
                "focus",
                "scrollTo",
                "measure"
            ],
            "components": [
                "ui/text",
                "ui/heading",
                "ui/button",
                "ui/form",
                "ui/input-text",
                "ui/input-number",
                "ui/input-boolean",
                "ui/textarea",
                "ui/select",
                "ui/alert",
                "ui/badge",
                "ui/card",
                "ui/spinner",
                "ui/dialog",
                "sales/order-card"
            ],
            "styles": {
                "reactive": true,
                "states": [
                    "hover",
                    "focus",
                    "focusVisible",
                    "active",
                    "disabled",
                    "selected",
                    "invalid"
                ],
                "breakpoints": [
                    "sm",
                    "md",
                    "lg",
                    "xl"
                ],
                "containerQueries": true,
                "transitions": true,
                "animations": true,
                "printBreaks": false
            }
        }
    },
    'flutter': {
        "profile": "flutter",
        "description": "Flutter widget host (including Flutter Web); rawHtml disabled.",
        "capabilities": {
            "rawHtml": false,
            "layerH": true,
            "actions": [
                "operation",
                "model",
                "url",
                "local",
                "handler",
                "ref",
                "command"
            ],
            "effects": [
                "setValue",
                "setMeta",
                "setError",
                "resetForm",
                "refreshDataSource",
                "invalidateKey",
                "toast",
                "navigate",
                "emit"
            ],
            "components": [
                "ui/text",
                "ui/heading",
                "ui/button",
                "ui/form",
                "ui/input-text",
                "ui/input-number",
                "ui/input-boolean",
                "ui/textarea",
                "ui/select",
                "ui/alert",
                "ui/badge",
                "ui/card",
                "ui/spinner",
                "ui/dialog",
                "sales/order-card"
            ],
            "styles": {
                "reactive": true,
                "states": [
                    "hover",
                    "focus",
                    "focusVisible",
                    "active",
                    "disabled",
                    "selected",
                    "invalid"
                ],
                "breakpoints": [
                    "sm",
                    "md",
                    "lg",
                    "xl"
                ],
                "containerQueries": false,
                "transitions": true,
                "animations": true,
                "printBreaks": false
            }
        }
    },
    'react-native': {
        "profile": "react-native",
        "description": "React Native primitives host; rawHtml disabled.",
        "capabilities": {
            "rawHtml": false,
            "layerH": true,
            "actions": [
                "operation",
                "model",
                "url",
                "local",
                "handler",
                "ref",
                "command"
            ],
            "effects": [
                "setValue",
                "setMeta",
                "setError",
                "resetForm",
                "refreshDataSource",
                "invalidateKey",
                "toast",
                "navigate",
                "emit"
            ],
            "components": [
                "ui/text",
                "ui/button",
                "ui/form",
                "ui/input-text",
                "ui/alert",
                "ui/card",
                "ui/spinner",
                "ui/dialog"
            ],
            "styles": {
                "reactive": true,
                "states": [
                    "hover",
                    "focus",
                    "focusVisible",
                    "active",
                    "disabled",
                    "selected",
                    "invalid"
                ],
                "breakpoints": [
                    "sm",
                    "md",
                    "lg",
                    "xl"
                ],
                "containerQueries": false,
                "transitions": true,
                "animations": true,
                "printBreaks": false
            }
        }
    },
    'email': {
        "profile": "email",
        "description": "Static HTML email host: no interactivity, inline/table-safe styles, rawHtml host opt-in (default false).",
        "capabilities": {
            "rawHtml": false,
            "layerH": false,
            "actions": [],
            "effects": [],
            "components": [
                "ui/text",
                "ui/heading",
                "ui/card",
                "ui/badge",
                "ui/alert",
                "sales/order-card"
            ],
            "styles": {
                "reactive": false,
                "states": [],
                "breakpoints": [],
                "containerQueries": false,
                "transitions": false,
                "animations": false,
                "printBreaks": false
            }
        }
    },
    'print': {
        "profile": "print",
        "description": "Static paged print/PDF host: print breaks enabled, no states/breakpoints/container queries/transitions/animations, actions inert.",
        "capabilities": {
            "rawHtml": false,
            "layerH": false,
            "actions": [
                "local"
            ],
            "effects": [],
            "components": [
                "ui/text",
                "ui/heading",
                "ui/card",
                "ui/badge",
                "ui/alert",
                "sales/order-card"
            ],
            "styles": {
                "reactive": false,
                "states": [],
                "breakpoints": [],
                "containerQueries": false,
                "transitions": false,
                "animations": false,
                "printBreaks": true
            }
        }
    },
};
