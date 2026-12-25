# ui-json profiles v1

Normative rules for the v1 output profile families (closed set of six: `web`, `web-ssr`,
`flutter`, `react-native`, `email`, `print`), their capability manifests, SSR + hydration
(`web-ssr`) and fail-loud capability checks. This WP-UJ-02b schema/spec revision covers the
**four interactive profiles** (`web`, `web-ssr`, `flutter`, `react-native`) in full; `email` and
`print` (capability manifests, mappings, conformance) are v1 completeness normative in WP-UJ-02d
in the same edition v1 (Amendment 3), not deferred outside v1. Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §10.1, §11, §13 (Amendment 1 A7/A10).
Machine-readable shape: [`../schema/v1/profile.schema.json`](../schema/v1/profile.schema.json).

## 1. Profile families (v1 closed set: six)

The v1 profile family closed set is **six**: `web`, `web-ssr`, `flutter`, `react-native`,
`email`, `print`. This WP-UJ-02b schema/spec revision ships and validates the **four interactive
profiles** (`web`, `web-ssr`, `flutter`, `react-native`); `email` and `print` (capability manifests,
mappings, conformance) are v1 completeness normative in WP-UJ-02d in the same edition v1
(Amendment 3) - there is no deferral outside edition v1.

| Profile | Renderer / capability family | Notes |
|---|---|---|
| `web` | DOM/SPA (React, Vue, Svelte, vanilla, Tauri, Electron) | framework binding is a host adapter, not a profile; `rawHtml` opt-in; Layer H allowed |
| `web-ssr` | initial HTML output mode (compile the **whole** document; event/action/command descriptors inert/deferred; Layer H **never executed**; `rawHtml: false`) | hydrated by the client `web` profile; primary Go SSR conformance target |
| `flutter` | Flutter widgets (Android/iOS/desktop/Flutter Web) | one profile; Flutter Web remains `flutter`; `rawHtml: false`; Layer H allowed |
| `react-native` | React Native primitives (iOS/Android; RN Web capability-based) | no DOM; `rawHtml: false`; RN style/effect/action mapping; Layer H allowed; RN Web host picks `web` or `react-native` explicitly, never implicitly both |

A profile is an output capability contract (renderer + capability manifest), **not** a
platform × framework combination (`web:react`, `desktop:flutter`, `ios:react-native`,
`flutter-web` are rejected / `PROFILE_UNKNOWN`) and not a device.

Device capabilities (camera, file picker, clipboard, notification) belong to a separate **host
capability manifest**, not to a profile. Actions/effects requiring an absent capability fail loud
in the host.

`flutter` and `react-native` have **no** SSR profile (`web-ssr` is HTML-only); a Flutter "first
frame" is not a hydration claim.

## 2. Capability manifest (`profile` artifact)

A host declares one selected profile capability manifest:

```json
{
  "profile": "web",
  "description": "Scope: web SPA host with rawHtml enabled",
  "capabilities": {
    "rawHtml": true,
    "layerH": true,
    "actions": ["operation", "model", "url", "local", "handler", "ref", "command"],
    "effects": ["setValue", "setMeta", "setError", "resetForm", "refreshDataSource", "invalidateKey", "toast", "navigate", "emit"],
    "components": ["ui/form", "ui/input-text", "ui/button", "ui/alert", "ui/text", "ui/raw-html"],
    "styles": {
      "reactive": true,
      "states": ["hover", "focus", "focusVisible", "active", "disabled", "selected", "invalid"],
      "breakpoints": ["sm", "md", "lg", "xl"]
    }
  }
}
```

| Field | Required | Contract |
|---|---|---|
| `profile` | yes | one of `web`, `web-ssr`, `flutter`, `react-native` |
| `description` | no | human note |
| `capabilities` | yes | capability object |
| `capabilities.rawHtml` | yes | boolean; MUST be `false` for `web-ssr`, `flutter` and `react-native` (schema enforced) |
| `capabilities.layerH` | yes | boolean; MUST be `false` for `web-ssr`; when `false`, `capabilities.actions` may not include `handler` or `ref` |
| `capabilities.actions` | yes | unique list from the closed action enum 7 (`operation`, `model`, `url`, `local`, `handler`, `ref`, `command`) |
| `capabilities.effects` | no | unique list from the closed effect enum 9 |
| `capabilities.components` | no | unique list of component types available on this host (baseline `ui/*` + host components) |
| `capabilities.styles` | no | `{ reactive?: boolean, states?: StyleState[], breakpoints?: Breakpoint[] }`; omitted states/breakpoints are unsupported (`PROFILE_STYLE_UNSUPPORTED`) |

Capability mismatches are fail-loud, decided by the compiler using the selected host capability
manifest:

| Condition | Code |
|---|---|
| Unknown profile / invalid profile id | `PROFILE_UNKNOWN` |
| `ui/raw-html` used where `capabilities.rawHtml` is `false` (always in `web-ssr`/`flutter`/`react-native`) | `PROFILE_RAWHTML_UNSUPPORTED` |
| Action type not in `capabilities.actions` | `PROFILE_ACTION_UNSUPPORTED` |
| `command` action where `capabilities.actions` lacks `command` | `PROFILE_COMMAND_UNSUPPORTED` |
| Effect type not in `capabilities.effects` (when the list is present) | `PROFILE_EFFECT_UNSUPPORTED` |
| Style property/state/breakpoint not supported by the profile capability manifest | `PROFILE_STYLE_UNSUPPORTED` |
| Layer H must be executed during render (never happens in v1) | `PROFILE_LAYER_H_UNSUPPORTED` |

`PROFILE_LAYER_H_UNSUPPORTED` does **not** apply at document level in `web-ssr`: Layer H actions in
a `web-ssr` document compile to inert deferred descriptors and are never executed during render. It
is reserved for a host that would need to execute Layer H during SSR, which v1 never requires.

## 3. `web-ssr` + hydration (A7)

The same document is compiled for `web-ssr` and for `web`; there is no separate SSR document.

### 3.1 SSR rules

- Compile the whole document; `RenderPlan(web-ssr)` is structurally equal to `RenderPlan(web)` on
  the same scope, except the closed list:
  1. event/listener handling (event/action/command descriptors present but marked `inert`, no
     listener attached, no HTML event attribute emitted, never executed);
  2. inert Layer H markers;
  3. `ui/raw-html` nodes (`rawHtml: false` in `web-ssr`; a document containing `ui/raw-html` is
     `web` only and `PROFILE_RAWHTML_UNSUPPORTED` in `web-ssr`; it is excluded from the hydration
     scope).
- Key derivation is profile-independent (same keys in both plans).
- `web-ssr` preloads `requirements.dataSources[]` before render and writes resulting values and
  `meta.data.<key>` statuses into the hydration snapshot.
- SSR emits HTML with full escaping of text, attributes and JSON islands.
- `meta.viewport` does not exist in `web-ssr`; layout branching uses style `breakpoints`
  (CSS `@media`), never a guessed viewport.
- Head v1: `<title>` from route `titleKey` (missing key = `UI_I18N_KEY_MISSING` warning) and
  `<html lang="…" dir="…">` from `meta.locale` / `meta.dir` (`spec/router-v1.md`).

### 3.2 HydrationSnapshot

The server serializes the initial scope used for SSR as a JSON island shaped exactly:

```json
{
  "values": { },
  "data": { },
  "meta": { "mode": "edit", "locale": "en", "dir": "ltr", "errors": {}, "touched": {}, "pending": {}, "data": {} },
  "permissions": { },
  "locale": "en",
  "dir": "ltr",
  "clock": 1767225600000
}
```

| Field | Contract |
|---|---|
| `values` | initial document state snapshot |
| `data` | preloaded `data.<key>` payloads (values or `null`) |
| `meta` | baseline `meta` snapshot (errors/touched/pending/data per `spec/data-v1.md` §2) |
| `permissions` | permission facts snapshot (allowed value fields / data keys / permission facts) |
| `locale` | BCP-47 locale string (same as `meta.locale`) |
| `dir` | `ltr` or `rtl` (same as `meta.dir`) |
| `clock` | deterministic clock value (epoch ms) for `date.now` during hydration; the server value is kept until its dependency changes |

Snapshot rules:

- The island must be safely escaped: `<`, `</`, `>`, `&` in HTML context, and U+2028/U+2029 in
  JavaScript string contexts; embed as a JSON island, never as inline executable script.
- Never include secrets or server-only data; only the permission-filtered scope.
- Size is bounded (host limit; exceeding it is fail-loud `UI_LIMIT_EXCEEDED`).
- The client `web` profile boots with the same snapshot as its initial scope, so hydration matches
  SSR output. `meta.touched`/`meta.errors` start empty and are not seeded through `state`.

### 3.3 Parity rule

For the same document + profile pair and the same scope `S`:
`RenderPlan(web-ssr, S)` is structurally equal to `RenderPlan(web, S)` except for the closed list
(listener/event handling, inert Layer H markers, `ui/raw-html`). The conformance suite `ssr`
(`spec/conformance-v1.md`) validates SSR HTML skeleton + client plan parity for TS/Go (and Dart when
relevant).

## 4. Profile-specific style and effects

- Style property/state/breakpoint support and mappings (CSS, Flutter, react-native) are normative in
  `spec/style-v1.md`. A property/state/breakpoint unsupported by the selected profile capability
  manifest is `PROFILE_STYLE_UNSUPPORTED`, never silently dropped.
- `ui/raw-html` is baseline native with `profiles: ["web"]`; requires `capabilities.rawHtml: true`;
  sanitizer normative (`spec/components-v1.md`).
- Typed component `commands` are inert in `web-ssr` and require the `command` action capability;
  missing capability is `PROFILE_COMMAND_UNSUPPORTED`.

## 5. Baseline profile manifests

Hosts may ship these canonical default manifests:

| Profile | `rawHtml` | `layerH` | `actions` | Notes |
|---|---|---|---|---|
| `web` | host opt-in (default `false`) | `true` | all 7 | `styles.reactive: true`, all states/breakpoints |
| `web-ssr` | `false` | `false` | `operation`, `model`, `url`, `local`, `command` (inert) | no `handler`/`ref` because `layerH: false`; descriptors inert |
| `flutter` | `false` | `true` | all 7 | `command` supported; `visibility` supported; breakpoints runtime |
| `react-native` | `false` | `true` | all 7 | `command` supported; `visibility` unsupported by default (`PROFILE_STYLE_UNSUPPORTED`) unless host adapter declares support |
