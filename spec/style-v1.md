# ui-json Style AST v1

> Status: normative (WP-UJ-02b, completed for v1 by WP-UJ-02d). `style` is a typed Style AST, not
> CSS/Tailwind/SCSS text. This document locks the final shape, closed property catalog, values,
> tokens, `className` utility sugar, states, breakpoints, container queries, transitions/animations,
> print properties, layer precedence, six-profile mappings, RenderPlan canonical style, and
> diagnostics required by `ADR-026` §8 and §8.3 (including A10) and Amendment 3 (monorepo
> `docs/adr/026-ui-json-v1-locked-contract.md`).

## 1. Shape

`style` is only valid on a `ComponentNode` (`spec/language-v1.md` §2.1). It never appears on a
ControlNode (it is unknown there and yields `UI_UNKNOWN_NODE_KIND`), is never inherited by
children, and is never part of a `$slot` outlet. `className` is a literal string sugar property on
`ComponentNode` only (`spec/language-v1.md` §2.1); it is compiled into Style AST layers and never
appears in `RenderPlan`.

```json
"style": {
  "padding": { "$token": "space.4" },
  "gap": { "$token": "space.3" },
  "color": { "$token": "color.foreground" },
  "states": { "hover": { "backgroundColor": { "$token": "color.accent" } } },
  "breakpoints": { "md": { "padding": { "$token": "space.6" } } }
}
```

- Base properties are flat, camelCase keys at the top level of `style`.
- Exactly six reserved keys are allowed at the top level of a style object: `states`,
  `breakpoints`, `containerBreakpoints`, `container`, `transition`, `animation`. No other reserved
  keys exist. Base properties and reserved keys may coexist in the same `style` object.
- A `style` object must contain at least one key; an empty `style` or empty layer is invalid
  (`STYLE_VALUE_INVALID`).
- A style layer (a value of `states`, `breakpoints`, `containerBreakpoints`) contains only catalog
  properties from §2; reserved keys inside a layer are `STYLE_UNKNOWN_PROPERTY` / schema rejection.
- Unknown keys (including `css`, `sx`, `media`, raw CSS strings) are `STYLE_UNKNOWN_PROPERTY` /
  schema rejection. `className` is not a key inside `style` (`STYLE_UNKNOWN_PROPERTY`); it is a
  sibling property on the component node and compiles to Style AST layers (§11).
- A style property that is not in the catalog §2 is `STYLE_UNKNOWN_PROPERTY`; a value with the
  wrong type/range/enum is `STYLE_VALUE_INVALID`.

## 2. Closed property catalog

All numeric values are **logical units** (unitless; web maps 1 logical unit to 1 CSS px, Flutter
to logical pixels, React Native to dp, print to CSS px). Strings are closed enum values (or a
bounded percentage only for sizing properties). No raw CSS units or strings (`"16px"`, `"1rem"`,
`"calc(...)"`, `"#fff"`, `"1px solid red"`) are accepted.

Every property below is in the v1 catalog. Unless a row says otherwise, the property is supported
by `web`, `web-ssr`, `flutter` and `react-native`. Email/print support is pinned normatively in
§2.6. If a host profile capability manifest declares a property/state/breakpoint/feature
unsupported, the compiler emits `PROFILE_STYLE_UNSUPPORTED` (never a silent drop).

### 2.1 Layout (flex)

| Property | Value | Range / enum | Web / web-ssr | Flutter | react-native |
|---|---|---|---|---|---|
| `display` | enum | `flex`, `none` | `display: flex` / `display: none` | `Flex` container / `Visibility`/`Offstage` mounting-hidden; `none` maps to a zero-size hidden wrapper while remaining mounted | `display: flex` / `display: none` |
| `flexDirection` | enum | `row`, `row-reverse`, `column`, `column-reverse` | `flex-direction` | `Flex(direction: ...)` | `flexDirection` |
| `flexWrap` | enum | `nowrap`, `wrap`, `wrap-reverse` | `flex-wrap` | `Wrap` vs `Flex` configuration | `flexWrap` |
| `justifyContent` | enum | `flex-start`, `center`, `flex-end`, `space-between`, `space-around`, `space-evenly` | `justify-content` | `MainAxisAlignment` / `spaceAround` mapping | `justifyContent` |
| `alignItems` | enum | `flex-start`, `center`, `flex-end`, `stretch`, `baseline` | `align-items` | `CrossAxisAlignment` | `alignItems` |
| `alignSelf` | enum | `auto`, `flex-start`, `center`, `flex-end`, `stretch`, `baseline` | `align-self` | `Align`/`Flex` child `CrossAxisAlignment` | `alignSelf` (`auto` = omit) |
| `gap` | number | `>= 0` | `gap` | `spacing` on `Flex`/`Wrap` | `gap` (supported RN >= 0.71; otherwise adapter expands to margins) |
| `rowGap` | number | `>= 0` | `row-gap` | `spacing` axis mapping | `rowGap` |
| `columnGap` | number | `>= 0` | `column-gap` | `spacing` axis mapping | `columnGap` |

### 2.2 Spacing

| Property | Value | Range | Web / web-ssr | Flutter | react-native |
|---|---|---|---|---|---|
| `padding` | number, token `space.*`, `$expr` | `>= 0` | `padding` | `Padding` / `EdgeInsets.all` | `padding` |
| `paddingTop` / `paddingRight` / `paddingBottom` / `paddingLeft` | number, token `space.*`, `$expr` | `>= 0` | `padding-*` | `EdgeInsets` side | `paddingTop` etc. |
| `paddingX` | number, token `space.*`, `$expr` | `>= 0` | expands to left + right | side padding | `paddingHorizontal` |
| `paddingY` | number, token `space.*`, `$expr` | `>= 0` | expands to top + bottom | side padding | `paddingVertical` |
| `margin` | number, token `space.*`, `$expr` | any number (negative allowed) | `margin` | `Container(margin: EdgeInsets.all)` | `margin` |
| `marginTop` / `marginRight` / `marginBottom` / `marginLeft` | number, token `space.*`, `$expr` | any number | `margin-*` | side margin | `marginTop` etc. |
| `marginX` | number, token `space.*`, `$expr` | any number | expands to left + right | side margin | `marginHorizontal` |
| `marginY` | number, token `space.*`, `$expr` | any number | expands to top + bottom | side margin | `marginVertical` |

Shorthand expansion is canonical and deterministic: `paddingX`/`marginX` expand to Left + Right,
`paddingY`/`marginY` expand to Top + Bottom. When a shorthand and its longhand are both present in
the same layer, the longhand wins (explicit beats shorthand) after mechanical expansion; do not
rely on order inside a JSON object.

### 2.3 Sizing (border-box)

| Property | Value | Range / enum | Web / web-ssr | Flutter | react-native |
|---|---|---|---|---|---|
| `width` | number, percentage string, token `space.*`, `$expr` | `>= 0`; `"0%"`–`"100%"` | `width` (+ `box-sizing: border-box`) | `SizedBox`/`ConstrainedBox` (percent via constraints) | `width` / `'50%'` |
| `height` | same | same | `height` (+ border-box) | same | `height` |
| `minWidth` | same | same | `min-width` | `BoxConstraints(minWidth)` | `minWidth` |
| `minHeight` | same | same | `min-height` | `BoxConstraints(minHeight)` | `minHeight` |
| `maxWidth` | same | same | `max-width` | `BoxConstraints(maxWidth)` | `maxWidth` |
| `maxHeight` | same | same | `max-height` | `BoxConstraints(maxHeight)` | `maxHeight` |

`boxSizing` is an **invariant**, not an authorable property: `width`/`height`/`min*`/`max*` always
mean the outer border-box size. Web/web-ssr emits `box-sizing: border-box` on the element. Flutter
and React Native follow the same outer-size semantics through their box model mapping.

### 2.4 Typography

| Property | Value | Range / enum | Web / web-ssr | Flutter | react-native |
|---|---|---|---|---|---|
| `fontSize` | number | `> 0` | `font-size` | `TextStyle(fontSize)` | `fontSize` |
| `fontWeight` | enum | `normal`, `medium`, `semibold`, `bold` | `font-weight` 400/500/600/700 | `FontWeight.w400/w500/w600/w700` | `'400'`–`'700'` |
| `fontFamily` | token `font.*`, `$expr` | token or expression resolving string | `font-family: var(--ui-font-...)` / resolved family | `TextStyle(fontFamily)` | `fontFamily` |
| `lineHeight` | number | `> 0`; **unitless multiplier** | `line-height: <number>` | `TextStyle(height: <number>)` | `lineHeight: px = resolvedFontSize * lineHeight` |
| `letterSpacing` | number | any number (logical units) | `letter-spacing: <n>px` | `letterSpacing` | `letterSpacing` |
| `textAlign` | enum | `left`, `center`, `right`, `justify` | `text-align` | `TextAlign` | `textAlign` |
| `textDecoration` | enum | `none`, `underline`, `line-through` | `text-decoration` | `TextDecoration` | `textDecorationLine` |
| `textTransform` | enum | `none`, `uppercase`, `lowercase`, `capitalize` | `text-transform` | transform text in adapter | transform text in adapter |
| `color` | token `color.*`, `$expr` | token or expression resolving color | `color` | `TextStyle(color)` | `color` |

`lineHeight` is always a unitless multiplier, never pixels. For react-native, the compiler/adapter
needs a resolved `fontSize` in the same effective style (after layer merge): `px = resolved
fontSize * lineHeight`. If `fontSize` is missing or cannot be resolved to a number (for example an
unresolved dynamic expression or a token outside the number type), the diagnostic is
`STYLE_VALUE_INVALID` when the document style itself is incomplete, or
`PROFILE_STYLE_UNSUPPORTED` when the profile adapter cannot resolve it; the property is never
silently dropped.

### 2.5 Surface, border, effect and paged print

| Property | Value | Range / enum | Web / web-ssr | Flutter | react-native |
|---|---|---|---|---|---|
| `backgroundColor` | token `color.*`, `$expr` | color token/expression | `background-color` | `Container(color)`/`DecoratedBox` | `backgroundColor` |
| `borderWidth` | number, token `space.*`, `$expr` | `>= 0` | `border-width` | `Border.all(width)` | `borderWidth` |
| `borderColor` | token `color.*`, `$expr` | color token/expression | `border-color` | `Border.all(color)` | `borderColor` |
| `borderRadius` | number, token `radius.*`, `$expr` | `>= 0` | `border-radius` | `BorderRadius.circular` | `borderRadius` |
| `borderStyle` | enum | `solid`, `none` | `border-style` | `Border.all` / `Border.none` | `borderStyle` (`none` maps to `borderWidth: 0`) |
| `opacity` | number | `0`–`1` | `opacity` | `Opacity` | `opacity` |
| `overflow` | enum | `visible`, `hidden` | `overflow` | `ClipRect`/`Clip.none` | `overflow` |
| `visibility` | enum | `visible`, `hidden` | `visibility` | `Visibility(maintainSize: true, maintainState: true)` | **not supported** (RN has no visibility primitive); emits `PROFILE_STYLE_UNSUPPORTED` unless a host native adapter declares explicit support |
| `breakBefore` | enum | `auto`, `avoid`, `page`, `column` | CSS `break-before` | unsupported (`PROFILE_STYLE_UNSUPPORTED`) | unsupported (`PROFILE_STYLE_UNSUPPORTED`) |
| `breakAfter` | enum | `auto`, `avoid`, `page`, `column` | CSS `break-after` | unsupported (`PROFILE_STYLE_UNSUPPORTED`) | unsupported (`PROFILE_STYLE_UNSUPPORTED`) |
| `breakInside` | enum | `auto`, `avoid`, `page`, `column` | CSS `break-inside` | unsupported (`PROFILE_STYLE_UNSUPPORTED`) | unsupported (`PROFILE_STYLE_UNSUPPORTED`) |

`display: none` is **mounted-hidden**: the node remains part of the tree/state/accessibility
semantics as a hidden node as defined by the platform, and differs from `$if` false, which
unmounts the subtree entirely. `visibility: hidden` preserves layout space on profiles that
support it and must fail loud (`PROFILE_STYLE_UNSUPPORTED`) where it does not.

`breakBefore`/`breakAfter`/`breakInside` are valid only in the **base** layer (not in `states`,
`breakpoints` or `containerBreakpoints`; a layer use is `STYLE_VALUE_INVALID`). They are valid
authoring properties in every document profile, and are mapped only on `web`, `web-ssr` and
`print` (on `print` they drive CSS Paged Media pagination); on other profiles setting them emits
`PROFILE_STYLE_UNSUPPORTED`. `print` also accepts the host page setup (`@page` size/margin) from
the print host adapter; page setup is never expressed as a style property.

### 2.6 Profile support matrix (final, six profiles)

The v1 profile family is closed: `web`, `web-ssr`, `flutter`, `react-native`, `email`, `print`
(`spec/profiles-v1.md`). Support below is normative even when a host capability manifest is
missing the flag (fail-loud `PROFILE_STYLE_UNSUPPORTED`):

| Feature / property group | web | web-ssr | flutter | react-native | email | print |
|---|---|---|---|---|---|---|
| Flex layout §2.1 (`display`, direction, wrap, align, gap) | yes | yes | yes | yes | `display` only (`flex` maps to block/table-safe fallback, `none` maps to hidden) | yes (CSS flex; hosts may fall back to block) |
| Spacing §2.2 | yes | yes | yes | yes | yes (inline CSS / table cell padding) | yes |
| Sizing §2.3 | yes | yes | yes | yes | yes (`width`/`maxWidth` emit `width` attribute fallback + CSS) | yes |
| Typography §2.4 | yes | yes | yes | yes | yes | yes |
| Surface §2.5 (color/border/radius/style/opacity) | yes | yes | yes | yes | yes (inline CSS; `border-radius` degrades in clients that ignore it) | yes |
| `overflow` / `visibility` | yes | yes | yes | `overflow` yes, `visibility` no | `overflow` no, `visibility` no | yes |
| Print breaks `breakBefore/After/Inside` | yes (screen CSS) | yes | no | no | no | yes (`@page`/paged CSS) |
| `states` §5 | yes | yes (CSS emitted; no interaction) | yes | yes | no | no |
| `breakpoints` §6 | yes | yes (CSS emitted; no viewport branching at render) | yes | yes | no | no |
| `container` / `containerBreakpoints` §6.1 | yes | yes (CSS emitted) | yes | yes (adapter measure) | no | no |
| `transition` §7.1 | yes | yes (CSS emitted, inert at render) | yes (implicit animation adapter) | yes (Animated adapter) | no | no |
| `animation` §7.2 | yes | yes (CSS emitted, inert at render) | yes | yes | no | no |
| `className` sugar §11 | yes | yes | yes | yes | yes (after mapping; unsupported utilities fail) | yes (after mapping; unsupported utilities fail) |

Email mapping is **inline/table-safe**: the renderer emits inline `style` attributes (and table
attributes where listed) only for the properties above; flex layout utilities/properties other
than `display`, `states`, `breakpoints`, `containerBreakpoints`, `container`, `transition`,
`animation`, `overflow`, `visibility` and print breaks emit `PROFILE_STYLE_UNSUPPORTED` on email.
Email never emits `<style>` blocks, class selectors, pseudo selectors or media queries.

Print mapping is paged CSS: `web-ssr` stylesheet emission plus `@page` host setup and the three
break properties; states/breakpoints/container/transition/animation are unsupported on print
(`PROFILE_STYLE_UNSUPPORTED`). Print is inert: transitions/animations are not run.

## 3. Values and wrappers

For each catalog property, the accepted value is one of:

1. **number** (logical unitless; property-specific range above);
2. **closed enum string** (only the enums in §2);
3. **percentage string** (only `width`, `height`, `min*`, `max*`; `"0%"`–`"100%"`, decimals allowed);
4. **token reference** `{ "$token": "<namespace>.<name>" }`;
5. **reactive expression** `{ "$expr": "<expression text | canonical AST>" }`.

There are **no other wrappers and no nested objects** in a style value. `{ "$literal": ... }`,
unknown wrappers, raw CSS strings, `calc()`, selectors, `@media`, CSS shorthand strings, `$bind`
(a style binding is not a value binding) and nested objects are `STYLE_VALUE_INVALID`.

### 3.1 Tokens

A token reference is `{ "$token": "<namespace>.<name>" }` where both segments match lowercase
kebab/digit grammar and the namespace is one of the closed v1 namespaces:

| Namespace | Used by | Reference examples | Default standalone map (host may replace) |
|---|---|---|---|
| `color` | `color`, `backgroundColor`, `borderColor` | `color.background`, `color.foreground`, `color.primary`, `color.card`, `color.destructive`, `color.accent`, `color.border` | background `#ffffff`, foreground `#0f172a`, primary `#2563eb`, card `#ffffff`, destructive `#dc2626`, accent `#f1f5f9`, border `#e2e8f0` |
| `space` | padding/margin/gap/width/height/min*/max*/borderWidth | `space.0`, `space.1`, `space.2`, `space.3`, `space.4`, `space.5`, `space.6`, `space.8`, `space.10`, `space.12` | 0, 4, 8, 12, 16, 20, 24, 32, 40, 48 logical units |
| `radius` | `borderRadius` | `radius.none`, `radius.sm`, `radius.md`, `radius.lg`, `radius.full` | 0, 4, 8, 12, 9999 |
| `font` | `fontFamily` | `font.sans`, `font.serif`, `font.mono` | system sans stack, serif stack, monospace stack |

- A token referenced by a style must exist in the host `TokenProvider`; a missing token is
  `STYLE_TOKEN_UNKNOWN` (the single final code; there is no separate `STYLE_TOKEN_MISSING`).
- A token namespace/type that is incompatible with the property (for example `color.*` for
  `padding`, or `radius.*` for `color`) is `STYLE_VALUE_INVALID` (or `STYLE_TOKEN_UNKNOWN` if the
  provider does not expose it for that namespace/type).
- RenderPlan preserves token references (it does not bake the resolved color/number), so a host
  theme switch can re-resolve them without recompiling the document. Renderers/hosts resolve the
  actual value; the token map is host-owned and may be replaced.
- `$expr` style values are evaluated once per render pass in the node scope; the result must match
  the property type/range, otherwise `STYLE_VALUE_INVALID`. Token refs inside style remain tokens
  and are not converted to `$expr`.

## 4. Box model and no hidden defaults (A10)

Canonical box order is identical on every profile:

```
margin -> size/constraints -> border -> padding -> content -> opacity -> overflow/visibility
```

- **No implicit inheritance:** a style applies to that node only. Text/glyph descendants take
  typography from their own `style`/variant, never from an ancestor `Text`/`DefaultTextStyle`.
- **No hidden platform defaults:** a property is emitted only when set by some layer. Baseline
  components declare their own defaults in their manifest (`display`, `flexDirection`,
  `alignItems`, etc.); the renderer must not inject unlisted default styles for document nodes.
- **No CSS cascade/specificity:** merging is deterministic per property by layer order (§8).
- Shorthands (`paddingX/Y`, `marginX/Y`) expand mechanically as stated above before merging.

## 5. States (closed set)

The closed state set is:

| State | Web / web-ssr selector (per node key) | Flutter mapping | react-native mapping |
|---|---|---|---|
| `hover` | `[data-ui-key="<key>"]:hover` | `MouseRegion` hovered | `Pressable` hovered (R N Web / pointer support); if unavailable -> `PROFILE_STYLE_UNSUPPORTED` |
| `focus` | `:focus` | `Focus` focused | `Pressable` focused / `onFocus` |
| `focusVisible` | `:focus-visible` | focus highlight visible | `Pressable` focus-visible where supported; otherwise capability-gated |
| `active` | `:active` | pointer/tap down | `Pressable` pressed |
| `disabled` | `[disabled]`, `:disabled`, `[aria-disabled="true"]` | `IgnorePointer`/disabled state | `disabled` prop / `accessibilityState.disabled` |
| `selected` | `[aria-selected="true"]`, `[data-state="selected"]` | selected semantic state from component adapter | `accessibilityState.selected` |
| `invalid` | `[aria-invalid="true"]`, `:invalid` | error state from component adapter | `accessibilityState.invalid` / adapter |

- Web/web-ssr emit state layers as CSS pseudo-class/attribute selectors keyed by the deterministic
  node key (never by DOM `id`; document `id` is not a selector). The same stylesheet is produced by
  SSR and the client so hydration has one source of truth. Every style layer is emitted in that
  stylesheet, base included; the base layer is never emitted as an inline `style` attribute.
  Web values follow the §2 mapping: logical lengths emit `<n>px`, `opacity`/`lineHeight` stay
  unitless, `fontWeight` maps to `400`/`500`/`600`/`700`, sizing accepts bounded percentage
  strings, and sizing properties emit `box-sizing: border-box`. CSS cascade layers are declared in
  §8 order (`@layer ui-base, ui-state, ui-container, ui-breakpoint;`) so the browser cascade
  preserves the §8 precedence.
- Flutter/RN evaluate state at runtime through their widget/primitive state props and the mapping
  table; states unavailable for a platform/component are fail-loud (`PROFILE_STYLE_UNSUPPORTED`)
  when the host capability manifest does not declare them. There is no silent drop.
- State layers never use nested states, breakpoints or container breakpoints; state overrides the
  base layer and is overridden by container breakpoint and breakpoint layers (§8).
- `email` and `print` do not support states: a `states` layer on these profiles emits
  `PROFILE_STYLE_UNSUPPORTED`.

## 6. Breakpoints (closed set)

| Name | Min-width (logical px) |
|---|---|
| `sm` | 640 |
| `md` | 768 |
| `lg` | 1024 |
| `xl` | 1280 |

- Mobile-first ascending order: `sm`, `md`, `lg`, `xl`. When multiple breakpoints match, they are
  applied in ascending order, so a larger breakpoint overrides a smaller one per property.
- An unknown breakpoint key is `STYLE_BREAKPOINT_UNKNOWN`.
- **Web / web-ssr:** emit `@media (min-width: <N>px)` rules per node key. A single deterministic
  stylesheet is shared by SSR and client. SSR never guesses a viewport and never branches on a
  viewport; `meta.viewport` does not exist in `web-ssr`. Layout must be expressed with breakpoints.
- **Flutter:** evaluated at runtime with `LayoutBuilder` constraints.
- **React Native:** evaluated at runtime with `useWindowDimensions` (or equivalent adapter hook).
- If a host capability manifest omits a breakpoint, `PROFILE_STYLE_UNSUPPORTED` is emitted.
- `email` and `print` do not support breakpoints: a `breakpoints` layer on these profiles emits
  `PROFILE_STYLE_UNSUPPORTED`.

### 6.1 Container queries

A component node becomes a query container with the top-level reserved `container` key:

```json
"root": {
  "type": "ui/card",
  "style": { "container": { "name": "card", "type": "inline-size" } },
  "children": [{
    "type": "ui/text",
    "style": {
      "containerBreakpoints": {
        "sm": { "fontWeight": "semibold" }
      }
    }
  }]
}
```

- `container` is an object with optional `name` (identifier matching `^[a-z][a-zA-Z0-9_-]*$`,
  unique per document), and optional `type` enum `inline-size` (default; v1 closed set). Any
  other key/value is `STYLE_CONTAINER_INVALID`. `container` on a node that also sets
  `containerBreakpoints` is allowed (a node may be a container and respond to an ancestor
  container).
- `containerBreakpoints` is a map from the closed breakpoint names in §6 (same min-width values,
  applied in the same ascending order) to a style layer. It measures the width of the nearest
  ancestor node whose style declares `container`; if there is none, the layer never applies and
  the compiler emits `STYLE_CONTAINER_INVALID` for a document that uses `containerBreakpoints`
  without an ancestor container. Values/validation match §3.
- Web / web-ssr emit `@container [<name>] (min-width: <N>px)` rules using the same node-key
  selectors and deterministic stylesheet as §6. The `container` declaration emits
  `container-type: inline-size` (and `container-name: <name>` when given). A rule always targets
  the nearest ancestor container: a node's own `container` never satisfies its own
  `containerBreakpoints`, anonymous ancestors emit `@container (min-width: <N>px)` without a
  name, and no `@container` rule is emitted when no ancestor container exists.
- Flutter uses a `LayoutBuilder` at each container node and propagates the container width to
  descendants; React Native uses `onLayout` width at each container node. Both evaluate layers in
  ascending order per property like viewport breakpoints.
- Capability: hosts declare `styles.containerQueries`; unsupported profile/flag emits
  `PROFILE_STYLE_UNSUPPORTED`. `email` and `print` never support container queries.

## 7. Transitions and animations

### 7.1 Transition

The top-level reserved `transition` key accepts an object:
`{ properties: [<propertyName> | "all"], duration: <number>, easing?: <enum>, delay?: <number>, reducedMotion?: "disable" | "ignore" }`.

- `properties` is a non-empty array of catalog property names from §2 or the single literal
  `"all"`; duplicates are invalid (`STYLE_TRANSITION_INVALID`).
- `duration` is a number in logical milliseconds, `>= 0`; `delay` is a number `>= 0` (default 0).
- `easing` is a closed enum: `linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out` (default
  `ease`).
- `reducedMotion` is `"disable"` (default) or `"ignore"`; with `"disable"` (and whenever the host
  declares reduced motion), the transition is not emitted/run and the property jumps to its final
  value.
- Web / web-ssr emit `transition-property`, `transition-duration`, `transition-timing-function`,
  `transition-delay` and wrap them in `@media (prefers-reduced-motion: no-preference)` when
  `reducedMotion` is `"disable"`. Flutter maps to `AnimatedContainer`/`Tween` adapters; RN maps
  to `Animated`/`LayoutAnimation` adapters; both use the platform reduced-motion signal.
- Invalid shape/easing/negative time is `STYLE_TRANSITION_INVALID`. Profile capability
  `styles.transitions: false` or profile `email`/`print` emits `PROFILE_STYLE_UNSUPPORTED`.

### 7.2 Animation

The top-level reserved `animation` key accepts an object:
`{ name: <closed animation name>, duration: <number>, easing?: <enum>, delay?: <number>, iterations?: <positive integer> | "infinite", direction?: "normal" | "reverse" | "alternate" | "alternate-reverse", reducedMotion?: "disable" | "ignore" }`.

- Closed animation names and normative keyframes:
  | Name | Keyframes (logical) |
  |---|---|
  | `fadeIn` | `opacity: 0 -> 1` |
  | `fadeOut` | `opacity: 1 -> 0` |
  | `slideInUp` | `translateY: 100% -> 0`, `opacity: 0 -> 1` |
  | `slideInDown` | `translateY: -100% -> 0`, `opacity: 0 -> 1` |
  | `slideInLeft` | `translateX: -100% -> 0`, `opacity: 0 -> 1` |
  | `slideInRight` | `translateX: 100% -> 0`, `opacity: 0 -> 1` |
  | `scaleIn` | `scale: 0.95 -> 1`, `opacity: 0 -> 1` |
  | `pulse` | `opacity: 1 -> 0.5 -> 1` |
  | `spin` | `rotate: 0deg -> 360deg` |
- `duration` is required, number in logical milliseconds `> 0`; `easing` uses the §7.1 closed enum
  (default `ease`); `delay >= 0` (default 0); `iterations` default 1 (positive integer, or
  `"infinite"` only for `pulse` and `spin`; other names with `"infinite"` are
  `STYLE_ANIMATION_INVALID`); `direction` default `normal`; `reducedMotion` default `"disable"`.
- Web / web-ssr emit deterministic `@keyframes ui-<name>` rules plus the animation shorthand per
  node key, wrapped in `@media (prefers-reduced-motion: no-preference)` when `reducedMotion` is
  `"disable"`. SSR emits the CSS (inert during render). Flutter/RN run the equivalent adapter
  animation honoring the platform reduced-motion signal.
- Invalid shape/name/time is `STYLE_ANIMATION_INVALID`. Capability `styles.animations: false` or
  profile `email`/`print` emits `PROFILE_STYLE_UNSUPPORTED`.

## 8. Layer precedence and merging

Deterministic precedence, lowest to highest:

```
component default < variant/recipe < className < explicit style base < state layer < containerBreakpoints layer < breakpoint layer
```

- Merge is per property; there is no CSS cascade or selector specificity. A later layer replaces
  the earlier layer's value for the same property; properties not set in a layer remain from the
  previous layer. In the web/web-ssr stylesheet this ordering is expressed with CSS cascade layers
  declared `@layer ui-base, ui-state, ui-container, ui-breakpoint;` in ascending precedence; the
  keyframes for animations precede the rules, motion rules follow the layered rules.
- `className` utilities populate the base, state, containerBreakpoints and breakpoints layers
  (§11); explicit `style` base and layers always win over className for the same property.
- Inside `states`, the named state overrides the merged base. Inside `containerBreakpoints` and
  `breakpoints`, breakpoints apply in ascending min-width order and override base, state and
  (for viewport breakpoints) container breakpoint layers.
- Shorthand expansion happens before the merge; longhand wins over shorthand inside the same layer.
- Layer merging is deterministic and locale-neutral.
- Component defaults and semantic variants/recipes come from the component implementation/design
  system catalog, not from document class strings: a component may map semantic props such as
  `variant`, `size`, `tone` to style partials. v1 defines no `variants` field in component
  manifests; document `style`/`className` overrides the resolved component defaults/recipe for the
  node.

## 9. RenderPlan canonical style

In a `RenderPlan` node, `style` is the canonical resolved form:

```json
"style": {
  "base": {
    "padding": { "$token": "space.4" },
    "color": { "$token": "color.foreground" }
  },
  "states": {
    "hover": { "backgroundColor": { "$token": "color.accent" } }
  },
  "breakpoints": {
    "md": { "padding": { "$token": "space.6" } }
  }
}
```

- Allowed keys: `base`, `states`, `breakpoints`, `containerBreakpoints`, `container`,
  `transition`, `animation`; at least one must be present when `style` is present. `className` is
  never present in RenderPlan (resolved into these layers at compile time).
- `$expr` values are already evaluated to literal numbers/enums/percent strings in RenderPlan;
  unresolved `$expr`/`$literal`/`$bind` must never appear in a RenderPlan style.
- Token references are preserved as `{ "$token": "..." }` so theme switching works without
  recompiling. Values must match the property catalog type/range; wrong values are
  `STYLE_VALUE_INVALID`.
- RenderPlan style is deterministic and independent of locale/time. The renderer maps it to CSS,
  Flutter styles, email inline styles, print paged CSS or RN styles according to §2; it never
  evaluates expressions or merges layers.

## 10. Diagnostics

| Code | Owner | Meaning / example path |
|---|---|---|
| `STYLE_UNKNOWN_PROPERTY` | compiler | `root.style.colr`, `root.style.states.hover.colr` — property not in the closed catalog |
| `STYLE_VALUE_INVALID` | compiler | `root.style.padding = "16px"`, `root.style.opacity = 2`, `root.style.color = { "$literal": "red" }`, nested object, wrong enum, wrapper conflict, invalid `$expr` result type, RN `lineHeight` without resolved `fontSize`, conflicting className utilities, print break property inside a layer |
| `STYLE_TOKEN_UNKNOWN` | compiler/host TokenProvider | `root.style.padding = { "$token": "space.99" }` — token missing (single final code) |
| `STYLE_STATE_UNKNOWN` | compiler | `root.style.states.pressed` — state outside §5 |
| `STYLE_BREAKPOINT_UNKNOWN` | compiler | `root.style.breakpoints.xxl`, `root.style.containerBreakpoints.xxl` — breakpoint outside §6 |
| `STYLE_CLASS_UNKNOWN` | compiler | `root.className` contains an unknown utility token, unknown variant prefix, uppercase, bracket arbitrary value `p-[13px]`, or empty result |
| `STYLE_CONTAINER_INVALID` | compiler | invalid `style.container`, or `containerBreakpoints` with no ancestor `container` |
| `STYLE_TRANSITION_INVALID` | compiler | invalid `style.transition` shape/property/easing/time |
| `STYLE_ANIMATION_INVALID` | compiler | invalid `style.animation` shape/name/easing/time/iterations |
| `PROFILE_STYLE_UNSUPPORTED` | compiler (using host capability manifest) | `root.style.visibility` on `react-native`, unsupported property/state/breakpoint/feature on the selected profile (email/print matrix §2.6), or dynamic `lineHeight` that cannot be resolved for the profile |

All style errors are fail-loud (error severity). Paths use the node path plus `.style...` or
`.className` and are reported in the document's stable node order.

## 11. `className` utility sugar

`className` is a literal string on a `ComponentNode` (never on a ControlNode and never in
`RenderPlan`). It is authoring sugar only: the compiler/tooling resolves it deterministically to
Style AST layers before layer merging, with **no Tailwind runtime or dependency** in core.

### 11.1 Token syntax

```
className  := utilityToken (WS+ utilityToken)*
utilityToken := [prefix ":"] coreUtility
prefix := statePrefix | breakpointPrefix
statePrefix := "hover" | "focus" | "focus-visible" | "active" | "disabled" | "selected" | "invalid"
breakpointPrefix := "sm" | "md" | "lg" | "xl" | "cq-sm" | "cq-md" | "cq-lg" | "cq-xl"
WS := ASCII space or tab
```

- At most **one** prefix per token: state, breakpoint and container prefixes are mutually
  exclusive (the Style AST layers in §5/§8 have no combined state+breakpoint layer; state
  overrides base and is overridden by container/breakpoint layers). A combined token such as
  `hover:md:p-4` is therefore not representable and is `STYLE_CLASS_UNKNOWN`. Anything else,
  uppercase characters, wildcard/arbitrary bracket values (`[...]`), or unknown prefixes is
  `STYLE_CLASS_UNKNOWN`.
- `sm:`…`xl:` map to the `breakpoints` layer; `cq-sm:`…`cq-xl:` map to the `containerBreakpoints`
  layer. State prefixes map to the `states` layer (`focus-visible` -> `focusVisible`).
- Duplicate utilities are idempotent; two different utilities targeting the same property in the
  same layer produce `STYLE_VALUE_INVALID`.
- An empty or whitespace-only `className` is `STYLE_CLASS_UNKNOWN`.

### 11.2 Closed utility catalog and mapping

Spacing/size/radius/gap/font utilities map to `$token` references of the theme scales in §3.1;
scale values are the closed set `0,1,2,3,4,5,6,8,10,12` for `space`, and color/font/radius names
are the closed token names in §3.1. Other utilities map to the closed literal values listed.

| Utility pattern | Style property | Value |
|---|---|---|
| `flex`, `hidden` | `display` | `flex`, `none` |
| `flex-row`, `flex-row-reverse`, `flex-col`, `flex-col-reverse` | `flexDirection` | `row`, `row-reverse`, `column`, `column-reverse` |
| `flex-wrap`, `flex-wrap-reverse`, `flex-nowrap` | `flexWrap` | `wrap`, `wrap-reverse`, `nowrap` |
| `items-start\|center\|end\|stretch\|baseline` | `alignItems` | `flex-start`, `center`, `flex-end`, `stretch`, `baseline` |
| `justify-start\|center\|end\|between\|around\|evenly` | `justifyContent` | `flex-start`, `center`, `flex-end`, `space-between`, `space-around`, `space-evenly` |
| `self-auto\|start\|center\|end\|stretch\|baseline` | `alignSelf` | `auto`, `flex-start`, `center`, `flex-end`, `stretch`, `baseline` |
| `gap-<spaceScale>`, `row-gap-<spaceScale>`, `col-gap-<spaceScale>` | `gap`, `rowGap`, `columnGap` | `{ "$token": "space.<n>" }` |
| `p\|px\|py\|pt\|pr\|pb\|pl-<spaceScale>` | `padding*` | `{ "$token": "space.<n>" }` |
| `m\|mx\|my\|mt\|mr\|mb\|ml-<spaceScale>` | `margin*` | `{ "$token": "space.<n>" }` |
| `w\|h\|min-w\|min-h\|max-w\|max-h-<spaceScale>` | sizing props | `{ "$token": "space.<n>" }` |
| `w-full`, `w-half`, `h-full`, `h-half` | `width`, `height` | `"100%"`, `"50%"`, `"100%"`, `"50%"` |
| `text-xs\|sm\|md\|lg\|xl` | `fontSize` | `12`, `14`, `16`, `20`, `24` |
| `font-normal\|medium\|semibold\|bold` | `fontWeight` | `normal`, `medium`, `semibold`, `bold` |
| `leading-tight\|normal\|loose` | `lineHeight` | `1.25`, `1.5`, `1.75` |
| `tracking-tight\|normal\|wide` | `letterSpacing` | `-0.5`, `0`, `0.5` |
| `font-sans\|serif\|mono` | `fontFamily` | `{ "$token": "font.<name>" }` |
| `text-left\|center\|right\|justify` | `textAlign` | `left`, `center`, `right`, `justify` |
| `underline`, `line-through`, `no-underline` | `textDecoration` | `underline`, `line-through`, `none` |
| `uppercase`, `lowercase`, `capitalize`, `normal-case` | `textTransform` | `uppercase`, `lowercase`, `capitalize`, `none` |
| `text-<colorName>`, `bg-<colorName>`, `border-<colorName>` | `color`, `backgroundColor`, `borderColor` | `{ "$token": "color.<name>" }` |
| `border-0`, `border`, `border-2`, `border-4` | `borderWidth` | `0`, `1`, `2`, `4` |
| `border-solid`, `border-none` | `borderStyle` | `solid`, `none` |
| `rounded-none\|sm\|md\|lg\|full` | `borderRadius` | `{ "$token": "radius.<name>" }` |
| `opacity-0\|25\|50\|75\|100` | `opacity` | `0`, `0.25`, `0.5`, `0.75`, `1` |
| `overflow-visible`, `overflow-hidden` | `overflow` | `visible`, `hidden` |
| `visible`, `invisible` | `visibility` | `visible`, `hidden` |
| `break-before-*`, `break-after-*`, `break-inside-*` (`auto\|avoid\|page\|column`) | print break props | enum value |

- `<colorName>` is one of `background`, `foreground`, `primary`, `card`, `destructive`, `accent`,
  `border`; any other token is `STYLE_CLASS_UNKNOWN`.
- Utility tokens are resolved in the fixed order of this table; a token not matched by any row is
  `STYLE_CLASS_UNKNOWN` (no arbitrary values, no bracket escapes).
- Profile mapping runs after resolution: a utility resolving to a property unsupported by the
  profile (for example `flex-col` on `email`, or any state utility on `print`) emits
  `PROFILE_STYLE_UNSUPPORTED`.
- `className` resolution is deterministic and locale-neutral; the resulting layers feed §8
  precedence and are serialized into `CompiledDocument`/`RenderPlan` style layers (className itself
  is never serialized into `RenderPlan`).

## 12. Non-goals and rejected surfaces (permanent)

- Raw CSS strings, CSS selectors, `@media` strings, `<style>` blocks, SCSS files/nesting and style
  strings are rejected (`STYLE_UNKNOWN_PROPERTY`/`STYLE_VALUE_INVALID`); SCSS is not implemented:
  nesting is the node tree, variables are tokens, mixins/variants are the design-system catalog,
  media queries are `breakpoints`, container queries are `containerBreakpoints`.
- Tailwind (or any utility CSS library) at runtime or as a dependency is a permanent non-goal;
  `className` is a closed, deterministic compile-time grammar in §11 with no arbitrary bracket
  values and no configuration-driven extensions.
- `$literal`, nested objects, `$bind` and raw color/number strings are not valid style values.
- Custom/user-defined keyframes, custom easing curves, arbitrary durations from expressions and
  custom container query units are not part of v1; named animations §7.2 and closed enums are
  final.
- `ui/raw-html` is the only sanitized escape hatch; `rawHtml` is unavailable in `web-ssr`,
  `flutter`, `react-native` and `print`. `email` may enable it as a host opt-in (default `false`
  in the capability manifest, `spec/profiles-v1.md` 4) under the email-safe allowlist; the
  document/profile compiler rejects it whenever the manifest basis is not true.
- Generic per-node imperative effects (`focus`, `scrollTo`, `measure`) are v1 effects defined in
  `spec/runtime-v1.md` §7; they are not style properties. Component methods are exposed only
  through typed `commands` and the `command` action (raw method bag / reflection is a permanent
  non-goal).
