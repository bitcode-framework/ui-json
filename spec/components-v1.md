# ui-json components and manifests v1

Normative rules for component identity, namespace ownership, Component Manifests (composite and
native), typed commands, registry resolution, props/inputs/slots/events contracts, `$bind`
forwarding and the baseline `ui/*` catalog. Aligned with
`ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §9 (Amendment 1 A10 + Amendment 2).
Machine-readable shapes: [`../schema/v1/component-manifest.schema.json`](../schema/v1/component-manifest.schema.json)
and `ui-json.schema.json` (`$defs.componentNode`, `$defs.docSlots`).

## 1. Identity and namespace

- `type` is a logical identity `<namespace>/<name>`, never a path or URL: matches
  `^[a-z][a-z0-9-]*(?:/[a-z][a-z0-9-]*)+$`. No `$`, no un-namespaced type, no relative include paths.
- `namespace` and `name` are lowercase kebab (`^[a-z][a-z0-9-]*$`), the same grammar as the document
  `name`.
- For a **composite** component, the component document's `name` MUST equal the `name` segment of
  the manifest `type` (`UI_MANIFEST_INVALID`).
- Namespace ownership:
  - `ui` — baseline, **reserved/protected** (user components in `ui` are `UI_NAMESPACE_RESERVED`);
  - module namespaces (`sales`, `crm`, `hrm`, …) — BitCode modules (`ui/components/<name>.json` +
    `<name>.manifest.json` → `<module>/<name>`);
  - standalone package namespaces (`acme` via `package.json` `"ui-json": { "namespace": "acme",
    "components": "components" }`);
  - app-local namespace (`app` via host config `components: [{ "namespace": "app", "dir": ... }]`).
- No `include`/`extends`/path-based patching in v1; extension uses composite + slots + stable logical
  `id` (selector/path-based inheritance is rejected).

## 2. Component Manifest concept (static ABI)

A Component Manifest is the **static ABI contract for one `type`**. It is **mandatory for every
type the compiler can resolve**:

- There is **no implicit component** and **no auto-detection/introspection via runtime reflection**:
  props, events, slots and commands are never introspected from a framework, DOM element or widget.
  An unresolved type is `UI_TYPE_UNRESOLVED`; a prop/event/slot/command absent from the manifest
  contract is rejected (`UI_PROP_UNKNOWN`, `UI_EVENT_UNKNOWN`, `UI_SLOT_UNDECLARED`,
  `UI_COMMAND_UNKNOWN`).
- Core `ui-json` has **zero host dependencies** and never reads `packages/ui` (Mitosis component
  library) or `ui-schema` (the old TS expression/catalog package). `ui-schema` is **not** a
  component catalog; the manifest is the contract.
- **Derivation for native components:**
  - When a native component has a source contract (`.contract.ts` in `packages/ui`, or a typed API
    adapter in Dart/Go), host tooling **generates** the manifest from the contract plus metadata
    (`tier`, `profiles`, `implementation`) as a build artifact, with a CI drift test. The generator
    is implemented in WP-UI-18 / WP-UJ-06, **not** in WP-UJ-02b; this spec only defines the rules
    and manifest shape.
  - Third-party native components author the manifest by hand (analogous to a `.d.ts` declaration).
- **Derivation for composite components:** props are the document `inputs`, slots are the document
  `slots` (never duplicated in the manifest); the manifest adds packaging metadata (`type`,
  `version`, `tier`, `source`, `profiles`) plus `events` (emitted payload contract) and `commands`
  (typed commands with `forward`). `emit` events and forwarded commands may be derived from the
  document and validated against the manifest.
- **Contract changes:** any change to props, events, commands, slots or event/command payloads is a
  change to the public contract. The manifest MUST be updated (regenerated when generated) and
  `version` bumped by semver: breaking = major, additive = minor, non-contract = patch; adding or
  removing a `profile` counts as a contract change. Per-node version pinning is v1 scope
  (WP-UJ-02d).

### 2.1 Strict manifest gates

The manifest gates are normative; their tooling implementation is **not** part of WP-UJ-02b:

- **Generated manifest is authoritative for source contracts.** A component with a source contract
  (`.contract.ts` or a typed adapter) MUST use a generated manifest; manual edits to that manifest
  are forbidden and MUST fail the gate.
- **`manifest --check` in build/publish and CI.** The check deterministically generates the
  manifest into a temporary location, validates it against
  `component-manifest.schema.json`, and compares it with the committed/published manifest. Any
  difference blocks the build/publish/CI run.
- **Semver guard.** The `--check` gate diffs the new contract against the previous manifest:
  breaking change without a major bump, additive change without a minor bump, or non-contract
  change without a patch bump fails the gate.
- **Composite document check.** A composite component MUST run `manifest check` against the
  document's `emit` events and forwarded commands (`UI_EVENT_UNDECLARED`, `UI_COMMAND_UNKNOWN`,
  `UI_COMMAND_TARGET_UNKNOWN`, `UI_COMMAND_FORWARD_INVALID`); the compiler/validator rejects any
  document that violates its manifest.
- **Deliverables (later WPs):** CLI `ui-json manifest generate|check` lands in WP-UJ-06; npm scripts
  `manifests:generate` / `manifests:check` wired into `packages/ui` prebuild and CI land in
  WP-UI-18. WP-UJ-02b only documents these rules and manifest shapes.

## 3. Two tiers

Every component has a Component Manifest. Built-in `ui/*` components follow the same manifest path
(no special lane).

### 3.1 Composite (default, portable)

A composite is a normal ui-json document plus a manifest:

```json
{
  "type": "sales/order-card",
  "version": "1.0.0",
  "tier": "composite",
  "source": "order-card.json",
  "profiles": ["web", "web-ssr", "flutter", "react-native"],
  "events": { "open": { "payload": { "id": "string" } } },
  "commands": {
    "focusCustomer": {
      "params": { "selectAll": "boolean" },
      "forward": { "target": "customerInput", "command": "focus" }
    }
  },
  "dependencies": { "ui/card": "^1.0.0" }
}
```

| Field | Required | Contract |
|---|---|---|
| `type` | yes | `<namespace>/<name>` |
| `version` | yes | semver |
| `tier` | yes | `"composite"` |
| `source` | yes | document path relative to the manifest |
| `profiles` | yes | non-empty unique subset of `web`, `web-ssr`, `flutter`, `react-native` (the four interactive profiles in WP-UJ-02b; `email`/`print` profile family members arrive with WP-UJ-02d in the same v1 edition) |
| `events` | no | emitted events + typed payloads (keys are canonical trigger names); contract for `emit` boundary and `args.event` |
| `commands` | no | typed commands: map name → `{ params?: { <name>: <type> }, result?: <type>, forward: { target, command } }`; `forward.target` is a child node `id` in the composite document, `forward.command` a command the child declares or forwards |
| `dependencies` | no | map component type → semver range; the field is carried in this surface and range resolution plus per-node `version` pin enforcement are v1 scope defined by WP-UJ-02d in the same edition v1 (Amendment 3) - not documentation-only and not deferred outside v1 |

Composite contract sources (single source of truth):

- **props** = the component document's `inputs` (the manifest NEVER duplicates a props schema);
- **slots** = the component document's `slots`;
- **events** = manifest `events` (emitted + payload);
- **a11y** = `a11y` on the composite root node in the document; the composite manifest has **no**
  `a11y` field;
- **`requires.capabilities` is removed**: capability gating is determined by `profiles` + the host
  profile capability manifest.

### 3.2 Native

A native primitive has a manifest plus per-profile adapter implementations:

```json
{
  "type": "acme/chart",
  "version": "2.1.0",
  "tier": "native",
  "profiles": ["web", "flutter"],
  "props": {
    "series": { "type": "array", "required": true },
    "height": { "type": "number" },
    "value": { "type": "string", "bindable": true }
  },
  "events": { "select": { "payload": { "point": "object" } } },
  "commands": {
    "focusPoint": { "params": { "index": "number" } },
    "scrollToPoint": { "params": { "index": "number" }, "result": "null" }
  },
  "slots": { "header": { "required": false } },
  "a11y": { "role": "img" },
  "implementation": { "web": "./adapters/chart-web.ts", "flutter": "./adapters/chart_flutter.dart" }
}
```

Required: `type`, `version`, `tier: "native"`, `profiles`, `props` (non-empty), `implementation`
(non-empty map profile → adapter path). Optional: `events`, `commands`, `slots`, `a11y`,
`dependencies`. There is no `requires` field.

Native `profiles` and `implementation` MUST be the exact same set: every profile listed in
`profiles` has an `implementation.<profile>` adapter path, and every key in `implementation` is a
declared profile. A missing or extra implementation/profile entry is schema rejection and
`UI_MANIFEST_INVALID`; there are no implicit adapters.

`props.<name>` declaration: `type` (closed type set), `required?`, `bindable?`, `default?` (JSON),
`description?`. `slots.<name>`: `required?`, `description?`. `commands.<name>`:
`{ params?: { <param>: <type> }, result?: <type> }`.

### 3.3 Payload and value types (closed set)

`any | string | number | boolean | null | object | array`. Nested object maps are allowed where a
map field → type is declared (`events.<trigger>.payload`, `commands.<name>.params`, nested payload
fields). Any other type string is `UI_MANIFEST_INVALID`. An omitted `payload` means `{}`. Native
`profiles`/`implementation` exact-set equality is enforced structurally by the manifest schema and
reported as `UI_MANIFEST_INVALID`.

### 3.4 Typed commands (Amendment 2)

- **Native command:** `{ params?: { <name>: <type> }, result?: <type> }`, implemented by the profile
  adapter at `implementation.<profile>` (adapter maps the command to an internal native method —
  never exported as a method bag/ref handle/reflection to documents or logic).
- **Composite command:** `{ params?, result?, forward: { target, command } }`. Validation
  `UI_COMMAND_FORWARD_INVALID` when `target` is not a child node `id` in the composite document or
  `command` is not declared/forwardable on that child. Input is forwarded using the A6 convention
  (arity 0 no input, arity 1 single value, arity > 1 object with exact param keys); the composite
  result is the child result.
- Commands are invoked only by the `command` action (`spec/runtime-v1.md` §2.2): static `target`
  node `id` + static `command` name, optional `input` and `itemKey`. No `methods`, `invoke`, ref
  handle or reflection exists in documents, manifests, logic or expressions.
- Codes: `UI_COMMAND_UNKNOWN` (+ suggestions), `UI_COMMAND_TARGET_UNKNOWN`,
  `UI_COMMAND_INPUT_INVALID`, `UI_COMMAND_FORWARD_INVALID`; profile without command capability is
  `PROFILE_COMMAND_UNSUPPORTED`; `web-ssr` compiles commands as inert deferred descriptors.

## 4. Registry and resolution

1. The host builds the registry at boot/build: validate manifests, reject duplicates
   (`UI_TYPE_DUPLICATE`), reject user `ui` namespace (`UI_NAMESPACE_RESERVED`), validate
   dependencies/cycles (`UI_COMPONENT_CYCLE`), validate `document.name` = manifest name
   (`UI_MANIFEST_INVALID`).
2. The compiler resolves every node `type` (`UI_TYPE_UNRESOLVED`), checks profile support
   (`UI_TYPE_UNSUPPORTED_PROFILE`), validates props/slots/events against the component contract,
   and **expands** composites at compile time (caller props evaluated in the caller scope and bound
   to `args.<input>`; the instance boundary is preserved for a11y/tests/state).
3. Renderers read RenderPlan only; they never read the filesystem or registry documents.
4. Per-node version pinning is v1 scope (WP-UJ-02d); WP-UJ-02b node envelopes have no `version` field.

## 5. Props, inputs, slots, events, a11y

### 5.1 Props / inputs

- ComponentNode `props` is a map prop name → value-or-expression. Unknown prop is `UI_PROP_UNKNOWN`
  (+ suggestions); a missing required native prop or required composite input is
  `UI_INPUT_REQUIRED_MISSING`.
- For composites, caller props are validated against the component document's `inputs`; inside the
  composite they are read as `args.<inputName>`.
- `disabled`/`readOnly`/`required` are canonical props; `loading` is not inherited. A manifest may
  declare an inheritance chain (`inherits`: list of prop names inherited to descendants, for
  example `ui/form` inherits `disabled`, `readOnly`, `required`). The compiler resolves effective
  flags: `effective = own OR nearest ancestor declaring the prop in the manifest inherits chain`.
  `loading` is never inherited. Effective flags are emitted in RenderPlan `flags`.

### 5.2 Slots

- `children` is the content of the default slot `default`; named slots use call-site `slots.<name>`.
- Call-site `slots.default` is forbidden (`UI_SLOT_CONFLICT`).
- `$slot` outlet must name a declared slot (`UI_SLOT_UNDECLARED`).
- Resolution order: caller content at the **nearest instance boundary** (`children`/`slots.<name>`),
  then the component document's `slots.<name>.fallback`, then empty (unless `required` →
  `UI_SLOT_MISSING`).
- `$slot` inside a `$for` subtree is forbidden (`UI_SLOT_REPEAT_FORBIDDEN`): projected content is
  authored/compiled in the caller scope and cannot see the loop item. Escape hatches: pass per-item
  data through a composite row component `inputs`, or author the content inside `$for`.
- A `$slot` outlet is not a component node and inherits no `style`/`id`/`a11y`/`events`/`style`
  from the caller.

### 5.3 Events

`events` trigger keys must be declared by the target manifest (`UI_EVENT_UNKNOWN` + suggestions).
Payload contract: `events.<trigger> = { "payload": { "<field>": <type> } }`. `args.event` is the
payload object; `args.value` exists only when the payload declares `value`. See
`spec/data-v1.md` §3 and `spec/runtime-v1.md` §1.

### 5.4 Accessibility

ComponentNode `a11y`: `labelKey?`, `descriptionKey?`, `labelParams?`, `descriptionParams?`, `role?`,
`headingLevel?` (1-6). Interactive nodes require an accessible name (`UI_A11Y_LABEL_MISSING`).
Baseline field components read `meta.errors.<name>` and associate errors. Native manifests declare
default `a11y`; composite manifests do not (root node `a11y` is the source).

### 5.5 `$bind` forwarding across boundaries

- Caller: a `bindable: true` prop/input accepts `{ "$bind": "<caller writable path>" }`.
- Composite: declare `inputs.<name>.bindable: true`; inside the document forward to a child with
  `{ "$bind": "args.<inputName>" }` (explicit path forwarding). Without `bindable: true` the binding
  is `UI_BIND_NOT_BINDABLE`.
- Native: manifest `props.<name>.bindable: true`; the adapter receives value + changes.
- A boundary never leaks into non-bindable internal state; SSR is read-only.

## 6. Partials, templates, layouts, fragments

- There is no third concept: reusable with a contract = composite component + manifest; one-off
  chunk = inline; content projection = `children`/`slots`; layout = composite with slots
  (`header`/`default`/`footer`; `default` receives `children`); a contract-less partial is an
  internal document helper and is never registered or referenced by `type`.
- `$fragment` is removed; `slots` is the only content injection mechanism.
- Legacy HTML template/partials remain frozen (ADR-023) and are not part of ui-json; `ui/raw-html`
  never carries templating.
- Multi-root composite: `root` may be an array; caller `props`/`events`/`a11y`/`style`/`id` stay on
  the caller node, `$bind` forwarding only through bindable `inputs`, and the root array adds no
  visual wrapper (RenderPlan `fragment`).
- Instance identity inside `$for`: `<id>#<itemKey>` when the node has an `id`.

## 7. Baseline `ui/*` catalog (v1 minimal locked set)

All baseline manifests follow the same schema; profiles and capabilities are per host manifest.
The locked minimal catalog in v1 is:

| Type | Props (key ones) | Events (payload) | Commands | Notes |
|---|---|---|---|---|
| `ui/text` | `textKey?`, `text?` (value-or-expr, data-driven), `params?` | — | — | static user-facing literals are forbidden; one of `textKey`/`text` |
| `ui/heading` | `textKey?`, `text?`, `params?`, `headingLevel?` | — | — | heading semantics from `a11y.headingLevel` or prop |
| `ui/button` | `textKey?`, `text?`, `params?`, `variant?`, `size?`, `disabled?`, `loading?` | `press` `{}` | `focus`, `blur` | interactive: accessible name required |
| `ui/form` | `titleKey?`, `disabled?`, `readOnly?`, `required?` | `submit` (form values object), `change` `{ value, name? }` | `submit`, `reset`, `validate`, `focus` | inherits `disabled`/`readOnly`/`required`; controls `values`/`meta.errors` for its fields; supports `resetForm { formId }` |
| `ui/input-text` | `name`, `value?` (`bindable: true`), `labelKey?`, `descriptionKey?`, `placeholderKey?`, `error?`, `errorKey?`, `disabled?`, `readOnly?`, `required?`, `patterns/params` per contract | `change` `{ value: "string", name: "string" }` | `focus`, `blur`, `reset`, `validate` | reads `meta.errors.<name>`; emits change `{ value, name }` |
| `ui/input-number` | same pattern with numeric `value` | `change` `{ value: "number", name: "string" }` | `focus`, `blur`, `reset`, `validate`, `increment`, `decrement` | |
| `ui/input-boolean` | `name`, `value?` (`bindable: true`), `labelKey?`, … | `change` `{ value: "boolean", name: "string" }` | `focus`, `blur`, `reset`, `validate` | |
| `ui/textarea` | `name`, `value?` (`bindable: true`), `labelKey?`, `rows?`, … | `change` `{ value: "string", name: "string" }` | `focus`, `blur`, `reset`, `validate` | |
| `ui/select` | `name`, `value?` (`bindable: true`), `options?`, `labelKey?`, … | `change` `{ value: "any", name: "string" }` | `focus`, `blur`, `reset`, `validate` | |
| `ui/alert` | `messageKey?`, `message?`, `params?`, `level?` | — | — | |
| `ui/badge` | `textKey?`, `text?`, `params?`, `tone?` | — | — | |
| `ui/card` | `titleKey?`, `title?`, `params?` | — | — | slots: `default`, `header`, `footer` |
| `ui/spinner` | `labelKey?` | — | — | |
| `ui/dialog` | `open?` (`bindable: true`), `titleKey?`, `title?`, `params?` | `close` `{ reason?: "string" }` | `focus`, `close` | controlled by props + `$if`; renderer owns focus trap/Escape/backdrop/scroll lock |
| `ui/raw-html` | `html` (string or `$expr`, inline in WP-UJ-02b) | — | — | `profiles: ["web"]`; requires host `capabilities.rawHtml: true`; sanitizer normative (§7.1); no templating; external `asset`/`src` + host allowlist + normative sanitizer are v1 scope (WP-UJ-02d) |

Component library mapping (component-library families beyond the minimal catalog, e.g. `ui/data-table`,
`ui/list`, `ui/gantt`, `ui/markdown`) declares typed commands equivalent to their platform methods
(Amendment 2), for example: `ui/data-table`: `focus`/`scrollToIndex`/`scrollToKey`/`reset`/`exportCsv`/
`exportXlsx`/`print`; `ui/list`: `refresh`/`scrollToIndex`; `ui/gantt`: `scrollToTask`/`scrollToDate`/
`setZoom`/`toggleTask`; `ui/markdown`: `focus`/`blur`/`applyFormat`/`reset`; field inputs:
`focus`/`blur`/`reset`/`validate`/`increment`/`decrement`/`clear` where applicable. Equivalent
declarative behavior (for example dialog `open`, field `value`) stays on props/effects. Command
signatures use the closed type set for `params`/`result`.

### 7.1 `ui/raw-html` normative sanitizer

- Allowed elements (v1 inline): structural and text markup only — `div`, `span`, `p`, `br`, `hr`,
  `strong`, `em`, `b`, `i`, `u`, `s`, `small`, `sub`, `sup`, `ul`, `ol`, `li`, `dl`, `dt`, `dd`,
  `table`, `thead`, `tbody`, `tfoot`, `tr`, `th`, `td`, `code`, `pre`, `blockquote`, `h1`–`h6`,
  `a`, `img` (data/allowlisted URLs only), `section`, `article`, `header`, `footer`, `figure`,
  `figcaption`.
- Forbidden: `script`, `style`, `iframe`, `object`, `embed`, `form`, `input`, `button`, `link`,
  `meta`, `base`, `svg`, `math`, `template`, `noscript`, all event handler attributes (`on*`),
  `srcdoc`, `formaction`, `xlink:*`.
- Allowed attributes: `id` (static, unique), `class` (presentation only; no utility engine), `title`,
  `lang`, `dir`, `alt`, `width`, `height`, `colspan`, `rowspan`, `href` (http/https/mailto/tel or
  fragment; `javascript:`/`data:` rejected for `href`), `src` (allowlisted/data image only), `target`
  (with `rel="noopener noreferrer"` normalization), `aria-*` and `role` from an allowlist.
- Attribute values are escaped; URLs are validated against the host allowlist; `<style>` blocks and
  inline `style` with `url(...)`/`@import`/`expression(...)` are rejected (`UI_RAWHTML_INVALID`).
- No templating (`{{ }}`, `<% %>`, directives). External `asset`/`src` is out of the WP-UJ-02b surface
  and is v1 scope (WP-UJ-02d) with a host allowlist and the normative sanitizer.
- Hosts may tighten the sanitizer; they must not loosen the forbidden list.
