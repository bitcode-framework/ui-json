# ui-json Style AST v1

> Status: normative (WP-UJ-02b). `style` is a typed Style AST, not CSS/Tailwind/SCSS text. This
> document locks the final shape, closed property catalog, values, tokens, states, breakpoints,
> layer precedence, profile mappings, RenderPlan canonical style, and diagnostics required by
> `ADR-026` §8 and §8.3 (including A10) (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`).

## 1. Shape

`style` is only valid on a `ComponentNode` (`spec/language-v1.md` §2.1). It never appears on a
ControlNode (it is unknown there and yields `UI_UNKNOWN_NODE_KIND`), is never inherited by
children, and is never part of a `$slot` outlet.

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
- Exactly two reserved keys are allowed for layers: `states` and `breakpoints`. No other reserved
  keys exist.
- `states` is a map from the closed state names in §5 to a style layer.
- `breakpoints` is a map from the closed breakpoint names in §6 to a style layer.
- An empty `style`, empty layer, or layer without properties may be rejected; an empty layer is
  invalid (`STYLE_VALUE_INVALID`).
- Unknown keys (including `className`, `css`, `sx`, `style`, `media`, raw CSS strings) are
  `STYLE_UNKNOWN_PROPERTY` / schema rejection.
- A style property that is not in the catalog §2 is `STYLE_UNKNOWN_PROPERTY`; a value with the
  wrong type/range/enum is `STYLE_VALUE_INVALID`.

## 2. Closed property catalog

All numeric values are **logical units** (unitless; web maps 1 logical unit to 1 CSS px, Flutter
to logical pixels, React Native to dp). Strings are closed enum values (or a bounded percentage
only for sizing properties). No raw CSS units or strings (`"16px"`, `"1rem"`, `"calc(...)"`,
`"#fff"`, `"1px solid red"`) are accepted.

Every property below is in the v1 catalog. Unless a row says otherwise, the property is supported
by `web`, `web-ssr`, `flutter` and `react-native`. If a host profile capability manifest declares a
property/state/breakpoint unsupported, the compiler emits `PROFILE_STYLE_UNSUPPORTED` (never a
silent drop).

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

### 2.5 Surface, border and effect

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

`display: none` is **mounted-hidden**: the node remains part of the tree/state/accessibility
semantics as a hidden node as defined by the platform, and differs from `$if` false, which
unmounts the subtree entirely. `visibility: hidden` preserves layout space on profiles that
support it and must fail loud (`PROFILE_STYLE_UNSUPPORTED`) where it does not.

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
- **No CSS cascade/specificity:** merging is deterministic per property by layer order (§7).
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
  SSR and the client so hydration has one source of truth.
- Flutter/RN evaluate state at runtime through their widget/primitive state props and the mapping
  table; states unavailable for a platform/component are fail-loud (`PROFILE_STYLE_UNSUPPORTED`)
  when the host capability manifest does not declare them. There is no silent drop.
- State layers never use nested states or breakpoints; state overrides the base layer and is
  overridden by the breakpoint layer (§7).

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

## 7. Layer precedence and merging

Deterministic precedence, lowest to highest:

```
component default  <  variant/recipe  <  document style base  <  state layer  <  breakpoint layer
```

- Merge is per property; there is no CSS cascade or selector specificity. A later layer replaces
  the earlier layer's value for the same property; properties not set in a layer remain from the
  previous layer.
- Inside `states`, the named state overrides the merged base. Inside `breakpoints`, breakpoints
  apply in ascending min-width order and override both base and state.
- Shorthand expansion happens before the merge; longhand wins over shorthand inside the same layer.
- Layer merging is deterministic and locale-neutral.
- Component defaults and semantic variants/recipes come from the component implementation/design
  system catalog, not from document class strings: a component may map semantic props such as
  `variant`, `size`, `tone` to style partials. v1 defines no `variants` field in component
  manifests; document `style` overrides the resolved component defaults/recipe for the node.

## 8. RenderPlan canonical style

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

- `base`, `states`, `breakpoints` are optional; at least one must be present when `style` is
  present.
- `$expr` values are already evaluated to literal numbers/enums/percent strings in RenderPlan;
  unresolved `$expr`/`$literal`/`$bind` must never appear in a RenderPlan style.
- Token references are preserved as `{ "$token": "..." }` so theme switching works without
  recompiling. Values must match the property catalog type/range; wrong values are
  `STYLE_VALUE_INVALID`.
- RenderPlan style is deterministic and independent of locale/time. The renderer maps it to CSS,
  Flutter styles, or RN styles according to §2; it never evaluates expressions or merges layers.

## 9. Diagnostics

| Code | Owner | Meaning / example path |
|---|---|---|
| `STYLE_UNKNOWN_PROPERTY` | compiler | `root.style.className` or `root.style.colr` — property not in the closed catalog |
| `STYLE_VALUE_INVALID` | compiler | `root.style.padding = "16px"`, `root.style.opacity = 2`, `root.style.color = { "$literal": "red" }`, nested object, wrong enum, wrapper conflict, invalid `$expr` result type, RN `lineHeight` without resolved `fontSize` |
| `STYLE_TOKEN_UNKNOWN` | compiler/host TokenProvider | `root.style.padding = { "$token": "space.99" }` — token missing (single final code) |
| `STYLE_STATE_UNKNOWN` | compiler | `root.style.states.pressed` — state outside §5 |
| `STYLE_BREAKPOINT_UNKNOWN` | compiler | `root.style.breakpoints.xxl` — breakpoint outside §6 |
| `PROFILE_STYLE_UNSUPPORTED` | compiler (using host capability manifest) | `root.style.visibility` on `react-native`, a property/state/breakpoint omitted by the selected profile manifest, or dynamic `lineHeight` that cannot be resolved for the profile |

All style errors are fail-loud (error severity). Paths use the node path plus `.style...` and are
reported in the document's stable node order.

## 10. Non-goals and rejected surfaces

- `className` utility strings (Tailwind-like) are not part of WP-UJ-02b surface (`STYLE_UNKNOWN_PROPERTY` /
  schema rejection); utility sugar is v1 scope (WP-UJ-02d) and compiles to Style AST without runtime
  Tailwind.
- SCSS is not implemented: nesting is the node tree, variables are tokens, mixins/variants are the
  design-system catalog, media queries are `breakpoints`.
- Raw CSS, CSS selectors, `@media` strings, `<style>` blocks and style strings are rejected.
- `$literal`, nested objects, `$bind` and raw color/number strings are not valid style values.
- `ui/raw-html` is the only web-only sanitized escape hatch; `rawHtml` is unavailable in
  `web-ssr`, `flutter` and `react-native`.
- Generic per-node imperative effects (`focus`, `scrollTo`, `measure`) are v1 scope (WP-UJ-02d).
  Component methods are exposed only through typed `commands` and the `command` action (raw method
  bag / reflection is a permanent non-goal).
