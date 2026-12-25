# ui-json profiles v1

Normative rules for the v1 output profile families (closed set of six: `web`, `web-ssr`,
`flutter`, `react-native`, `email`, `print`), their capability manifests, outputs, SSR +
hydration (`web-ssr`) and fail-loud capability checks. All six families are complete v1 normative
contracts (Amendment 3: no profile is deferred). Aligned with `ADR-026` (monorepo
`docs/adr/026-ui-json-v1-locked-contract.md`) §10.1, §11, §13 (Amendment 1 A7/A10, Amendment 3).
Machine-readable shape: [`../schema/v1/profile.schema.json`](../schema/v1/profile.schema.json).

## 1. Profile families (v1 closed set: six)

| Profile | Renderer / capability family | Notes |
|---|---|---|
| `web` | DOM/SPA (React, Vue, Svelte, vanilla, Tauri, Electron) | framework binding is a host adapter, not a profile; `rawHtml` host opt-in; Layer H allowed; router/overlay/transitions/container queries supported |
| `web-ssr` | initial HTML output mode (compile the **whole** document; event/action/command/hooks inert; Layer H **never executed**; `rawHtml: false`) | hydrated by the client `web` profile; primary Go SSR conformance target; router SSR + head/HTTP mapping |
| `flutter` | Flutter widgets (Android/iOS/desktop/Flutter Web) | one profile; Flutter Web remains `flutter`; `rawHtml: false`; Layer H allowed; router/commands supported |
| `react-native` | React Native primitives (iOS/Android; RN Web capability-based) | no DOM; `rawHtml: false`; RN style/effect/action mapping; Layer H allowed; router supported; RN Web host picks `web` or `react-native` explicitly, never implicitly both |
| `email` | Static HTML email renderer (inline/table-safe subset) | no interactivity: actions/effects/commands/events/router/overlay inert or rejected; inline/table-safe style subset only; sanitized `raw-html` policy; static content only |
| `print` | Static paged-media renderer (print CSS / PDF host adapter) | paged media + print breaks; static inert render: actions/commands/events/effects/hooks never execute; no transitions/animations/container queries/states/breakpoints; router rejected |

A profile is an output capability contract (renderer + capability manifest), **not** a
platform × framework combination (`web:react`, `desktop:flutter`, `ios:react-native`,
`flutter-web`, `email:web`, `print:pdf` are rejected / `PROFILE_UNKNOWN`) and not a device.

**Compose and SwiftUI** are pinned **out-of-product permanently**: the canonical BitCode stack is
web + Flutter + React Native/Tauri. They are not profiles, not tech debt and not future work;
adding such a target would be a new product contract, never a v1 profile addition.

Device capabilities (camera, file picker, clipboard, notification) belong to a separate **host
capability manifest**, not to a profile. Actions/effects requiring an absent capability fail loud
in the host.

`flutter` and `react-native` have **no** SSR profile (`web-ssr` is HTML-only); a Flutter "first
frame" is not a hydration claim. `email` and `print` have no client hydration model: their output
is a single static artifact per render.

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
    "effects": ["setValue", "setMeta", "setError", "resetForm", "refreshDataSource", "invalidateKey", "toast", "navigate", "emit", "focus", "scrollTo", "measure"],
    "components": ["ui/form", "ui/input-text", "ui/button", "ui/alert", "ui/text", "ui/raw-html"],
    "styles": {
      "reactive": true,
      "states": ["hover", "focus", "focusVisible", "active", "disabled", "selected", "invalid"],
      "breakpoints": ["sm", "md", "lg", "xl"],
      "containerQueries": true,
      "transitions": true,
      "animations": true,
      "printBreaks": false
    }
  }
}
```

| Field | Required | Contract |
|---|---|---|
| `profile` | yes | one of `web`, `web-ssr`, `flutter`, `react-native`, `email`, `print` |
| `description` | no | human note |
| `capabilities` | yes | capability object |
| `capabilities.rawHtml` | yes | boolean; MUST be `false` for `web-ssr`, `flutter`, `react-native` and `print` (schema enforced); `web` and `email` are host opt-in (default `false`) |
| `capabilities.layerH` | yes | boolean; MUST be `false` for `web-ssr`, `email`, `print`; when `false`, `capabilities.actions` may not include `handler` or `ref` |
| `capabilities.actions` | yes | unique list from the closed action enum 7 (`operation`, `model`, `url`, `local`, `handler`, `ref`, `command`); MUST be empty (`[]`) for `email` |
| `capabilities.effects` | no | unique list from the closed effect enum 12 (`setValue`, `setMeta`, `setError`, `resetForm`, `refreshDataSource`, `invalidateKey`, `toast`, `navigate`, `emit`, `focus`, `scrollTo`, `measure`); MUST be empty (`[]`) when present for `email` |
| `capabilities.components` | no | unique list of component types available on this host (baseline `ui/*` + host components) |
| `capabilities.styles` | no | `{ reactive?: boolean, states?: StyleState[], breakpoints?: Breakpoint[], containerQueries?: boolean, transitions?: boolean, animations?: boolean, printBreaks?: boolean }`; omitted capability flags mean unsupported (`PROFILE_STYLE_UNSUPPORTED`); for `email` and `print` `reactive` MUST be `false` when present, states/breakpoints MUST be empty when present and `containerQueries`/`transitions`/`animations` MUST be `false`; for `print` `printBreaks` MUST be `true` when present (defaults `true`); `web-ssr` declares the same style capability flags as `web` (CSS emitted; interactive states inert, no interaction) |

Capability mismatches are fail-loud, decided by the compiler using the selected host capability
manifest:

| Condition | Code |
|---|---|
| Unknown profile / invalid profile id | `PROFILE_UNKNOWN` |
| `ui/raw-html` used where `capabilities.rawHtml` is `false` | `PROFILE_RAWHTML_UNSUPPORTED` |
| Action type not in `capabilities.actions` | `PROFILE_ACTION_UNSUPPORTED` |
| Action/event/effect/hook used in `email` (no interactivity) | `PROFILE_ACTION_UNSUPPORTED` / `PROFILE_EFFECT_UNSUPPORTED` |
| `command` action where `capabilities.actions` lacks `command` | `PROFILE_COMMAND_UNSUPPORTED` |
| Effect type not in `capabilities.effects` (when the list is present) or effect unsupported by the profile kind | `PROFILE_EFFECT_UNSUPPORTED` |
| Style property/state/breakpoint/transition/animation/container query/print break not supported by the profile capability manifest | `PROFILE_STYLE_UNSUPPORTED` |
| Overlay component (`ui/dialog` etc.) on profile without overlay capability | `PROFILE_OVERLAY_UNSUPPORTED` |
| Router artifact/document on `email`/`print` | `PROFILE_ROUTER_UNSUPPORTED` |
| Layer H must be executed during render (never happens in v1) | `PROFILE_LAYER_H_UNSUPPORTED` |

`PROFILE_LAYER_H_UNSUPPORTED` does **not** apply at document level in `web-ssr`: Layer H actions in
a `web-ssr` document compile to inert deferred descriptors and are never executed during render. It
is reserved for a host that would need to execute Layer H during SSR, which v1 never requires.

## 3. `web-ssr` + hydration (A7)

The same document is compiled for `web-ssr` and for `web`; there is no separate SSR document.

### 3.1 SSR rules

- Compile the whole document; `RenderPlan(web-ssr)` is structurally equal to `RenderPlan(web)` on
  the same scope, except the closed list:
  1. event/listener handling (event/action/command/hook descriptors present but marked `inert`,
     no listener attached, no HTML event attribute emitted, never executed);
  2. inert Layer H markers;
  3. imperative layout effects `focus`/`scrollTo`/`measure` inert and overlays inert;
  4. `ui/raw-html` nodes (`rawHtml: false` in `web-ssr`; a document containing `ui/raw-html` is
     `web` only and `PROFILE_RAWHTML_UNSUPPORTED` in `web-ssr`; it is excluded from the hydration
     scope).
  - Transitions/animations are emitted as SSR CSS (or a small inert style block) and inert for
    hydration; `reducedMotion` is honored in emitted CSS. Container queries emit CSS
    `@container` rules in SSR output.
- Key derivation is profile-independent (same keys in both plans).
- `web-ssr` preloads `requirements.dataSources[]` before render (route requirements follow
  `spec/router-v1.md` §5.2 with `preload: "ssr" | "both"`) and writes resulting values and
  `meta.data.<key>` statuses into the hydration snapshot.
- SSR emits HTML with full escaping of text, attributes and JSON islands.
- `meta.viewport` does not exist in `web-ssr`; layout branching uses style `breakpoints`
  (CSS `@media`) and container queries (CSS `@container`), never a guessed viewport.
- **Head:** route head/standalone `DocumentHead` descriptors (`spec/router-v1.md` §6) emit
  `<title>`, `<meta name="description">`, `<link rel="canonical">`, `<meta name="robots">`,
  Open Graph (`og:*`), Twitter card, JSON-LD `<script type="application/ld+json">` (escaped
  `<`->`\u003c`, U+2028/U+2029 escaped), `<html lang="…" dir="…">` from the resolved head/metadata.
  Values are fully escaped; host fallback (< standalone DocumentHead < router root head < route
  chain root→leaf) is applied before emission. `ROUTER_HEAD_CONFLICT` is fail-loud.
- **SSR HTTP mapping** for routed documents follows `spec/router-v1.md` §6: 200, 302/303 redirect,
  403 forbidden guard, 404 not found, 500 render/guard error, 503 guard timeout/unavailable.
- **SSR render error:** a node failure renders an accessible diagnostic fallback with
  `SSR_RENDER_ERROR` recorded in SSR diagnostics/snapshot; response mapping per route rules.
- **Async guards:** resolved on the server for SSR; pending/error/cancel/timeout rules are in
  `spec/router-v1.md` §3.

### 3.2 HydrationSnapshot

The server serializes the initial scope used for SSR as a JSON island shaped exactly:

```json
{
  "values": { },
  "data": { },
  "meta": { "mode": "edit", "locale": "en", "dir": "ltr", "errors": {}, "touched": {}, "dirty": {}, "pending": {}, "data": {} },
  "permissions": { },
  "locale": "en",
  "dir": "ltr",
  "clock": 1767225600000,
  "route": { "name": "order", "path": "/orders/42", "params": { "id": "42" }, "query": {}, "meta": {} },
  "catalogVersion": "1",
  "diagnostics": []
}
```

| Field | Contract |
|---|---|
| `values` | initial document state snapshot |
| `data` | preloaded `data.<key>` payloads (values or `null`) |
| `meta` | baseline `meta` snapshot (errors/touched/dirty/pending/data per `spec/data-v1.md` §2) |
| `permissions` | permission facts snapshot (allowed value fields / data keys / permission facts) |
| `locale` | BCP-47 locale string (same as `meta.locale`) |
| `dir` | `ltr` or `rtl` (same as `meta.dir`) |
| `clock` | deterministic clock value (epoch ms) for `date.now` during hydration; the server value is kept until its dependency changes |
| `route` | optional for routed documents: matched route name, path, params, query, inherited meta |
| `catalogVersion` | optional host i18n catalog version marker used for `i18n.t` parity |
| `diagnostics` | optional SSR diagnostics (e.g. `SSR_RENDER_ERROR` entries); omission means empty |

Snapshot rules:

- The island must be safely escaped: `<`, `</`, `>`, `&` in HTML context, and U+2028/U+2029 in
  JavaScript string contexts; embed as a JSON island, never as inline executable script.
- Never include secrets, tokens, credentials or server-only data; only the permission-filtered
  scope. Snapshot fields are closed; unknown fields are rejected fail-loud.
- Size is bounded: default 1 MiB serialized, host-configurable up to 8 MiB; exceeding it is
  fail-loud `UI_SNAPSHOT_TOO_LARGE`.
- The client `web` profile boots with the same snapshot as its initial scope, so hydration matches
  SSR output; any structural/value/locale divergence is `HYDRATION_MISMATCH` (fail-loud,
  `spec/runtime-v1.md` §9). `meta.touched`/`meta.errors`/`meta.dirty` start empty and are not
  seeded through `state`.

### 3.3 Parity rule

For the same document + profile pair and the same scope `S`:
`RenderPlan(web-ssr, S)` is structurally equal to `RenderPlan(web, S)` except for the closed list
(listener/event handling, inert Layer H markers, imperative effects/overlays inert, `ui/raw-html`).
The conformance suite `ssr` (`spec/conformance-v1.md`) validates SSR HTML skeleton + client plan
parity + safe SSR error rendering for TS/Go (and Dart when relevant).

## 4. `email` profile (v1 complete contract)

`email` produces a single static HTML document suitable for email clients. It is not interactive
and has no hydration.

- **Capabilities:** `rawHtml` host opt-in (default `false`); `layerH: false`; `actions: []`;
  `effects: []`; `styles.reactive` false; `states: []`; `breakpoints: []`;
  `containerQueries: false`; `transitions: false`; `animations: false`; `printBreaks: false`.
- **Interactive surface rejection:** any `events`, action descriptor, hook (`onStart`/`onSuccess`/
  `onError`/`onSettled`), effect, command, router artifact/route, overlay or `dataSources` fetch
  that requires client execution is rejected fail-loud: `PROFILE_ACTION_UNSUPPORTED`,
  `PROFILE_EFFECT_UNSUPPORTED`, `PROFILE_COMMAND_UNSUPPORTED`, `PROFILE_ROUTER_UNSUPPORTED`,
  `PROFILE_OVERLAY_UNSUPPORTED`. DataSources declared for preload only (server-side) may be
  resolved before render on the host; client callbacks/effects are rejected.
- **Style subset (inline/table-safe):** only base style properties that map to inline CSS and
  table-safe layout are allowed: box model (`padding*`, `margin*`, `width`, `minWidth`, `maxWidth`,
  `height`, `minHeight`, `maxHeight`), typography (`fontSize`, `fontWeight`, `fontFamily`,
  `lineHeight`, `letterSpacing`, `textAlign`, `textDecoration`, `color`, `textTransform`),
  background (`backgroundColor`; token-only solid colors, no `backgroundImage`), borders
  (`border*`, `borderRadius` only where safe values), `display` limited to `block | inline |
  inline-block | table | table-row | table-cell | none` (no `flex`/`grid`/`inline-flex` layout),
  `verticalAlign`, `whiteSpace`, `opacity`; no `position` other than `static`, no `overflow`
  (`overflow`, `overflowX`, `overflowY`) / `visibility`, no `zIndex`, no `cursor`, no `transform`,
  no `filter`, no `boxShadow` (email clients), no `gap`/flex properties, no transitions/animations/
  states/breakpoints/container queries/print breaks. Unsupported properties or values are
  `PROFILE_STYLE_UNSUPPORTED`; raw `display: "flex"` and `position: "absolute"` are rejected.
  The compiler emits a table-safe inline CSS mapping (`style="..."` per element; table layout for
  row/column primitives). Base style `$expr`/`$token` resolve at compile/preload time; unresolvable
  values fail loud.
- **Raw HTML:** only when `capabilities.rawHtml: true`; the normative sanitizer applies
  (`spec/components-v1.md` §6) with the email-safe tag/attribute allowlist (no `<script>`,
  `<style>`, `<iframe>`, `<form>`, event handlers, `javascript:`/`data:` URLs); otherwise
  `PROFILE_RAWHTML_UNSUPPORTED`.
- **Output:** a complete standalone HTML email document (inline styles, no client JS); SSR-like
  single render; head metadata maps to `<title>`/meta where supported by the email host; no
  hydration snapshot.
- **Conformance:** `profiles` suite fixtures cover valid email documents and rejection of
  interactive/flex/transition/raw-html-unsafe input.

## 5. `print` profile (v1 complete contract)

`print` produces static paged output (print CSS or a print/PDF host adapter input).

- **Capabilities:** `rawHtml: false`; `layerH: false`; `styles.reactive: false`;
  `styles.states: []`; `styles.breakpoints: []`; `styles.containerQueries: false`;
  `styles.transitions: false`; `styles.animations: false`; `styles.printBreaks: true`. `actions`/`effects` may be listed in the
  manifest but are **inert**: print renders statically and never executes actions, commands,
  hooks, events or effects (no interactive runtime). `command` actions compile inert and never
  run; `handler`/`ref` are forbidden because `layerH: false`. No router (`PROFILE_ROUTER_UNSUPPORTED`),
  no overlays (`PROFILE_OVERLAY_UNSUPPORTED`), no DataSource client callbacks (preload only on the
  host before render, if any).
- **Paged media mapping:** style `breakBefore`/`breakAfter`/`breakInside` (base-only) map to CSS
  `break-before`/`break-after`/`break-inside` (with `page-break-*` legacy aliases);
  `@page` size/margin comes from host print configuration (not document style in v1). All base
  style properties that map to print CSS are allowed; states, breakpoints, container queries,
  transitions and animations are rejected with `PROFILE_STYLE_UNSUPPORTED`.
- **Static inert render:** `events`/actions/effects are compiled to inert descriptors (or
  rejected where interactive: `focus`/`scrollTo`/`measure`, overlays, transitive/navigation
  effects are `PROFILE_EFFECT_UNSUPPORTED`; `navigate`/`toast`/`refreshDataSource` are unsupported).
  `setValue`/`setMeta`/`setError`/`resetForm`/`emit`/`invalidateKey` are inert if present in a
  manifest but never execute; user-visible content must be rendered from initial state/preloaded
  data.
- **Raw HTML:** not supported (`rawHtml: false`; `PROFILE_RAWHTML_UNSUPPORTED`).
- **Output:** static paged HTML/print CSS artifact (single render), scanned for print breaks;
  optional PDF generation is a host adapter concern, not part of the profile contract.
- **Conformance:** `profiles` suite validates break mapping, print manifest invariants,
  rejection of states/breakpoints/transitions/animations/container queries/overlays/router and
  interactive effects.

## 6. Profile-specific style and effects (summary)

- Style property/state/breakpoint/container-query/transition/animation/print-break support and
  mappings (CSS, Flutter, react-native, inline email, paged print) are normative in
  `spec/style-v1.md`. A feature unsupported by the selected profile capability manifest is
  `PROFILE_STYLE_UNSUPPORTED`, never silently dropped.
- `ui/raw-html` is baseline native with `profiles: ["web"]` by default; requires
  `capabilities.rawHtml: true`; sanitizer normative (`spec/components-v1.md` §6). `email` may
  enable it with the email-safe allowlist; `web-ssr`, `flutter`, `react-native`, `print` reject.
- Typed component `commands` are inert in `web-ssr`/`print` and require the `command` action
  capability; missing capability is `PROFILE_COMMAND_UNSUPPORTED`; `email` rejects them.
- Imperative effects `focus`/`scrollTo`/`measure` require the corresponding `capabilities.effects`
  entry and a layout/interactivity capability; `email` rejects them; `print` reports
  `PROFILE_EFFECT_UNSUPPORTED` for `focus`/`scrollTo`/`measure` and `navigate`; `web`/`web-ssr`
  (inert)/`flutter`/`react-native` support them when declared.
- Overlays (`ui/dialog` controlled) require overlay capability; unsupported on `email`/`print`
  (`PROFILE_OVERLAY_UNSUPPORTED`).

## 7. Baseline profile manifests

Hosts may ship these canonical default manifests (schema-valid examples under
`examples/positive/profile/`):

| Profile | `rawHtml` | `layerH` | `actions` | `styles` defaults | Notes |
|---|---|---|---|---|---|
| `web` | host opt-in (default `false`) | `true` | all 7 | `reactive: true`, all 7 states, 4 breakpoints, `containerQueries/transitions/animations: true`, `printBreaks: false` | full interactive |
| `web-ssr` | `false` | `false` | `operation`, `model`, `url`, `local`, `command` (inert) | `reactive: true`, all 7 states, 4 breakpoints, `containerQueries/transitions/animations: true` (CSS emitted; states no interaction), `printBreaks: false` | no `handler`/`ref`; descriptors inert; same style capabilities as `web` |
| `flutter` | `false` | `true` | all 7 | `reactive: true`, all states/breakpoints, `containerQueries: false` (unsupported by default), `transitions/animations: true` | `visibility` supported; container queries host opt-in only |
| `react-native` | `false` | `true` | all 7 | `reactive: true`, all states/breakpoints, `containerQueries: false`, `transitions/animations: true` | `visibility` unsupported by default (`PROFILE_STYLE_UNSUPPORTED`) unless host adapter declares support |
| `email` | opt-in (default `false`) | `false` | `[]` | `reactive: false`, `states: []`, `breakpoints: []`, `containerQueries/transitions/animations/printBreaks: false` | static inline/table-safe subset |
| `print` | `false` | `false` | none or inert list (no `handler`/`ref`) | `reactive: false`, `states: []`, `breakpoints: []`, `containerQueries/transitions/animations: false`, `printBreaks: true` | static paged render |
