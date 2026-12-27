# ui-json components and manifests v1

Normative rules for component identity, namespace ownership, Component Manifests (composite and
native), typed commands, version pinning and semver resolution, scoped slots, registry resolution,
props/inputs/slots/events contracts, `$bind` forwarding, manifest i18n/dataSources metadata, the
manifest generator and the baseline `ui/*` catalog with its normative `ui/raw-html` sanitizer.
Aligned with `ADR-026` (monorepo `docs/adr/026-ui-json-v1-locked-contract.md`) §9 (Amendment 1
A10 + Amendment 2) and Amendment 3. Machine-readable shapes:
[`../schema/v1/component-manifest.schema.json`](../schema/v1/component-manifest.schema.json) and
`ui-json.schema.json` (`$defs.componentNode`, `$defs.docSlots`).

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

A Component Manifest is the **static ABI contract for one `type` version**. It is **mandatory for
every type the compiler can resolve**:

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
    (`tier`, `profiles`, `implementation`) as a build artifact, with a CI drift test (§2.2).
  - Third-party native components author the manifest by hand (analogous to a `.d.ts` declaration).
- **Derivation for composite components:** props are the document `inputs`, slots are the document
  `slots` (never duplicated in the manifest); the manifest adds packaging metadata (`type`,
  `version`, `tier`, `source`, `profiles`) plus optional `events` (emitted payload contract),
  `commands` (typed commands with `forward`), `i18n` marker, `dataSources` descriptors,
  `dependencies` and `deprecated`. `emit` events and forwarded commands may be derived from the
  document and validated against the manifest.
- **Contract changes:** any change to props, events, commands, slots, event/command payloads,
  dataSources descriptors or `accept` slot arguments is a change to the public contract. The
  manifest MUST be updated (regenerated when generated) and `version` bumped by semver: breaking =
  major, additive = minor, non-contract = patch; adding or removing a `profile` counts as a contract
  change. Per-node version pinning and semver resolution are §4.3/§8.

### 2.1 Strict manifest gates

The manifest gates are normative:

- **Generated manifest is authoritative for source contracts.** A component with a source contract
  (`.contract.ts` or a typed adapter) MUST use a generated manifest; manual edits to that manifest
  are forbidden and MUST fail the gate.
- **`manifest --check` in build/publish and CI.** The check deterministically generates the
  manifest into a temporary location, validates it against
  `component-manifest.schema.json`, and compares it with the committed/published manifest. Any
  difference emits `UI_MANIFEST_DRIFT` and blocks the build/publish/CI run.
- **Semver guard.** The `--check` gate diffs the new contract against the previous manifest
  (previous commit/tag or `--base <ref>`): breaking change without a major bump, additive change
  without a minor bump, or non-contract change without a patch bump fails with
  `UI_VERSION_BUMP_REQUIRED` (fail-loud error). Version strings are compared by semver core
  `MAJOR.MINOR.PATCH`; downgrades are `UI_VERSION_INCOMPATIBLE`.
- **Composite document check.** A composite component MUST run `manifest check` against the
  document's `emit` events, dataSources descriptors and forwarded commands (`UI_EVENT_UNDECLARED`,
  `UI_COMMAND_UNKNOWN`, `UI_COMMAND_TARGET_UNKNOWN`, `UI_COMMAND_FORWARD_INVALID`,
  `UI_MANIFEST_INVALID`); the compiler/validator rejects any document that violates its manifest.
- **Manifest generator CLI contract:** `ui-json manifest generate --source <contract> --out
  <manifest>` writes canonical schema-valid manifest JSON (UTF-8, 2-space indent, trailing newline,
  deterministic key order: `type`, `version`, `tier`, `source`/`implementation`, `profiles`, then
  optional fields alphabetically); `ui-json manifest check --manifest <manifest> [--base <ref>]`
  performs generation+comparison+semver guard and exits non-zero with diagnostics as JSON on stderr.
  The same commands are exposed as npm scripts `manifests:generate` / `manifests:check` wired into
  the component build/CI contract (§2.2). Generator output is canonical; hand-authored native
  manifests are validated against the schema and semver guard, never rewritten.
- **Drift codes:** `UI_MANIFEST_DRIFT` (generated vs committed mismatch, stale hand-authored
  manifest fields inconsistent with component document inputs/slots/events/commands),
  `UI_VERSION_BUMP_REQUIRED` (semver guard), `UI_VERSION_INCOMPATIBLE`/
  `UI_VERSION_UNRESOLVED`/`UI_VERSION_DEPRECATED` (§4.3), `UI_MANIFEST_INVALID` (shape/field/set
  violations).

### 2.2 Generator, drift and registry contract

- `generate` derives manifest fields from the component contract: native `props`/`events`/`commands`/
  `slots`/`a11y` from the typed contract plus metadata (`tier`, `profiles`, `implementation`,
  `dependencies`, `i18n`, `dataSources`); composite `type`/`version`/`tier`/`source`/`profiles`/
  `events`/`commands`/`i18n`/`dataSources`/`dependencies` from the document + component metadata.
- `check` fails on any generated-vs-committed byte difference, schema invalidity, composite
  document mismatch, or semver-guard violation; it never silently rewrites files.
- The registry is built from manifests at boot/build: manifests are grouped by `type` and
  `version`; duplicate `(type, version)` is `UI_TYPE_DUPLICATE`; an invalid manifest blocks the
  registry (`UI_MANIFEST_INVALID`).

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
  "i18n": { "namespace": "sales.orderCard", "keys": ["sales.orderCard.title"] },
  "dataSources": {
    "order": { "source": "records.show", "kind": "record", "required": true }
  },
  "dependencies": { "ui/card": "^1.0.0" },
  "deprecated": false
}
```

| Field | Required | Contract |
|---|---|---|
| `type` | yes | `<namespace>/<name>` |
| `version` | yes | semver core `MAJOR.MINOR.PATCH` |
| `tier` | yes | `"composite"` |
| `source` | yes | document path relative to the manifest (`*.json`, no `..`, no absolute) |
| `profiles` | yes | non-empty unique subset of the six v1 profiles (`web`, `web-ssr`, `flutter`, `react-native`, `email`, `print`) |
| `events` | no | emitted events + typed payloads (keys are canonical trigger names); contract for `emit` boundary and `args.event` |
| `commands` | no | typed commands: map name → `{ params?: { <name>: <type> }, result?: <type>, forward: { target, command } }`; `forward.target` is a child node `id` in the composite document, `forward.command` a command the child declares or forwards |
| `i18n` | no | i18n key marker: `{ namespace?: <namespaceKey>, keys?: [<key>...] }`; at least one of `namespace`/`keys` required; see §3.5 |
| `dataSources` | no | map dataSource key → `{ source, kind: "list" \| "record" \| "value", required?, description? }`; see §3.6 |
| `dependencies` | no | map component type → semver range (closed range grammar §4.3); resolution and enforcement are normative (§4.3) |
| `deprecated` | no | boolean (default false); `true` makes any use fail loud (`UI_VERSION_DEPRECATED`, §4.3) |

Composite contract sources (single source of truth):

- **props** = the component document's `inputs` (the manifest NEVER duplicates a props schema);
- **slots** = the component document's `slots` (including scoped slot `accept` args);
- **events** = manifest `events` (emitted + payload);
- **a11y** = `a11y` on the composite root node in the document; the composite manifest has **no**
  `a11y` field (schema rejects it; duplicating a11y in a composite manifest is a permanent
  non-goal);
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
  "i18n": { "keys": ["acme.chart.empty"] },
  "dataSources": {
    "series": { "source": "records.list", "kind": "list", "required": false }
  },
  "implementation": { "web": "./adapters/chart-web.ts", "flutter": "./adapters/chart_flutter.dart" },
  "dependencies": { "ui/button": "^1.0.0" },
  "deprecated": false
}
```

Required: `type`, `version`, `tier: "native"`, `profiles`, `props` (non-empty), `implementation`
(non-empty map profile → adapter path). Optional: `events`, `commands`, `slots`, `a11y`, `i18n`,
`dataSources`, `dependencies`, `deprecated`. There is no `requires` field.

Native `profiles` and `implementation` MUST be the exact same set: every profile listed in
`profiles` has an `implementation.<profile>` adapter path, and every key in `implementation` is a
declared profile. A missing or extra implementation/profile entry is schema rejection and
`UI_MANIFEST_INVALID`; there are no implicit adapters.

`props.<name>` declaration: `type` (closed type set), `required?`, `bindable?`, `default?` (JSON),
`description?`. `slots.<name>`: `required?`, `description?`, `accept?` (scoped slot args, same shape
as document slots §5.3). `commands.<name>`: `{ params?: { <param>: <type> }, result?: <type> }`.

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
  `PROFILE_COMMAND_UNSUPPORTED`; `web-ssr` compiles commands as inert deferred descriptors;
  `email`/`print` compile commands inert or reject per profile matrix (`PROFILE_COMMAND_UNSUPPORTED`
  for `email`, inert host-driven for `print`, `spec/profiles-v1.md` §2).

### 3.5 Manifest `i18n` marker

`i18n` is optional on composite and native manifests:

```json
"i18n": { "namespace": "sales.orderCard", "keys": ["sales.orderCard.title", "sales.orderCard.empty"] }
```

- `namespace` matches `^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$`; it owns the dotted key prefix
  `"<namespace>."`.
- `keys` is a non-empty array of unique strings (max 256) matching the i18n key grammar
  (`spec/language-v1.md` §8: lowercase alphanumeric/underscore segments separated by dots).
- At least one of `namespace`/`keys` must be present; with both, every key MUST start with
  `"<namespace>."` and have at least one segment after the prefix (`UI_MANIFEST_INVALID`
  otherwise). A namespace may not be declared by two manifests (`UI_MANIFEST_INVALID` duplicate
  owner).
- Validation: a key listed in `keys` (and implicitly every key under a declared `namespace` when
  used by the component's contract fields such as `textKey`/`labelKey`/`a11y.labelKey`) MUST match
  the key grammar; an invalid/malformed key is `UI_MANIFEST_INVALID`. When a host i18n catalog is
  supplied to the compiler/build, a missing key emits the existing `UI_I18N_KEY_MISSING` warning
  (the only i18n warning code); runtime rendering renders the key as fallback.
- Composite marker keys are validated against the component document's i18n keys and manifest
  `a11y`/`events` keys; listed keys need not all be present in the document (marker may reserve a
  namespace), but a document key outside the declared namespace of its own manifest is
  `UI_MANIFEST_INVALID` when a namespace is declared. Native marker keys are advisory metadata for
  host catalogs and adapter contracts; the compiler validates grammar/prefix only.
- Marker keys are never translated at compile time; locale resolution stays runtime/host-owned.

### 3.6 Manifest `dataSources` descriptors

`dataSources` is optional on composite and native manifests: a map from dataSource key (same
grammar as document `dataSources` keys, `spec/data-v1.md`) to
`{ "source": <dataSourceSource>, "kind": "list" | "record" | "value", "required"?: boolean, "description"?: string }`.

- `source` uses the document dataSource source grammar and is a static string; `kind` is required;
  `required` defaults to false.
- **Document surfaces stay source-only:** a ui-json document `dataSources.<key>` has only
  `source`/`params`/`when`/`onSuccess`/`onError` (`spec/data-v1.md`) and MUST NOT contain `kind`
  (schema rejection; firm §1.1). The `kind` expectation lives in the manifest descriptor only.
- Composite validation: every manifest `dataSources` entry MUST correspond to a document
  `dataSources` declaration with the same key and `source` (`UI_MANIFEST_INVALID` otherwise); a
  required descriptor whose key is missing from the document is `UI_MANIFEST_INVALID`. The document
  may declare additional internal dataSources not listed in the manifest.
- Native validation: a native manifest descriptor declares a dataSource source/key that the host
  document/page must provide via its own `dataSources` (or route `requirements.dataSources`, keyed
  identically) for the native instance; a required descriptor missing from the hosting document is
  `UI_INPUT_REQUIRED_MISSING` at compile time (or `ROUTER_REQUIREMENT_INVALID` on route merge), and
  at runtime the host resolves it before native render when declared as required.
- Permission validation: descriptor declaration never grants permission; dataSources still run
  through the host permission/authorization check for their `source` (`spec/data-v1.md` §4),
  including per-profile permission facts. `kind` is checked against the resolved result: `list`
  requires an array value, `record` an object, `value` a string/number/boolean/null; a mismatch is
  `DATA_SOURCE_KIND_INVALID` (fail-loud; value discarded, dataSource enters `error` status with
  error code `DATA_SOURCE_KIND_INVALID`, `onError` runs with that error).

## 4. Registry, resolution and versioning

### 4.1 Registry

1. The host builds the registry at boot/build from manifests: validate manifest schema
   (`UI_MANIFEST_INVALID`), reject duplicate `(type, version)` (`UI_TYPE_DUPLICATE`), reject user
   `ui` namespace (`UI_NAMESPACE_RESERVED`), validate dependencies/cycles (`UI_COMPONENT_CYCLE`),
   validate `document.name` = manifest name (`UI_MANIFEST_INVALID`), validate manifest
   `dataSources`/`i18n` markers (§3.5/§3.6).
2. The compiler resolves every node `type` + `version` (§4.3), checks profile support
   (`UI_TYPE_UNSUPPORTED_PROFILE`), validates props/slots/events/commands against the component
   contract, and **expands** composites at compile time (caller props evaluated in the caller scope
   and bound to `args.<input>`; the instance boundary is preserved for a11y/tests/state).
3. Renderers read RenderPlan only; they never read the filesystem or registry documents.

### 4.2 ComponentNode `version` pin and manifest lifecycle

- A `ComponentNode` may carry `version`: an **exact** semver core string `MAJOR.MINOR.PATCH`
  (no `^`, `~`, `*`, `x`, prerelease or build metadata; those are schema rejection). The pin
  selects and requires the exact manifest version for that node's `type`.
- `version` on a ControlNode is unknown (`UI_UNKNOWN_NODE_KIND`). `version` is preserved in
  `CompiledDocument` binding/identity metadata; the resolved manifest version is carried in the
  RenderPlan identity/instance metadata (it is not a DOM/ARIA attribute and not passed as a prop).
- Manifest lifecycle: a manifest may mark `deprecated: true`; using any node of a deprecated
  manifest (regardless of pin) emits fail-loud `UI_VERSION_DEPRECATED` with the type/version and
  `replacedBy`/remediation when host tooling provides it. Removing a version from the registry makes
  nodes pinned to it `UI_VERSION_UNRESOLVED`/`UI_VERSION_INCOMPATIBLE` (§4.3). There is no runtime
  auto-upgrade, no silent fallback to another version, and no deprecation warning severity (all
  version diagnostics are fail-loud errors, consistent with `ADR-026` §13).

### 4.3 Semver resolution, compatibility and diagnostics

- Semver version: `MAJOR.MINOR.PATCH` (non-negative integers, no leading zeros; no prerelease/build
  in v1). Range grammar (closed): one or more comparator sets separated by `||` (OR); a set is one
  or more comparators separated by spaces (AND); a comparator is `^<version>`, `~<version>`,
  `>=<version>`, `><version>`, `<=<version>`, `<<version>`, `=<version>`, or a bare `<version>`
  (equivalent `=`); partial versions (`1`, `1.2`) are allowed only with `^`/`~`/comparators and
  expand like npm (`^1.2` = `>=1.2.0 <2.0.0`, `~1.2` = `>=1.2.0 <1.3.0`, `1` = `>=1.0.0 <2.0.0`).
  `*` is allowed only as a bare comparator matching any version. Semantics are standard npm semver
  for `MAJOR.MINOR.PATCH` (caret: `>=X.Y.Z <(X+1).0.0` for X>0, `>=0.Y.Z <0.(Y+1).0` for 0.Y;
  tilde: `>=X.Y.Z <X.(Y+1).0`). Malformed ranges/versions are schema rejection and
  `UI_MANIFEST_INVALID`.
- Resolution algorithm (deterministic, order-independent): collect constraints for every reachable
  component type from (a) every node `version` exact pin in the compiled document tree, (b) every
  dependency range in `dependencies` of every reachable composite/native manifest, and (c) each
  manifest's own `version` as an implicit `=<version>` constraint; for each type pick the single
  highest registered version satisfying **all** constraints simultaneously. Cycles are already
  rejected (`UI_COMPONENT_CYCLE`).
- Diagnostics (all fail-loud errors):
  | Code | Trigger |
  |---|---|
  | `UI_VERSION_UNRESOLVED` | the registry has no manifest version at all for a referenced type (or a dependency range references an unregistered type) and resolution cannot select a version |
  | `UI_VERSION_INCOMPATIBLE` | the registry has version(s) for the type but no registered version satisfies the intersection of constraints; a node exact `version` pin differs from the manifest version selected/provided; two constraints conflict; a dependency range is not satisfied by the resolved version; or a version downgrade |
  | `UI_VERSION_DEPRECATED` | the resolved manifest has `deprecated: true` and the node is used |
  | `UI_TYPE_DUPLICATE` | duplicate manifest `(type, version)` |
  | `UI_VERSION_BUMP_REQUIRED` | manifest `check` semver guard: contract changed without required major/minor/patch bump |
  | `UI_MANIFEST_DRIFT` | manifest `check` generated/composite-contract drift |
- Upgrade diagnostics: when a resolved version differs from a node's previously pinned version in
  tooling migration/check output, the tooling reports `UI_VERSION_INCOMPATIBLE` if old pin is no
  longer registered or violates resolution, otherwise a migration assist report lists the exact
  pin/range edit to apply (no automatic version bump, no warning diagnostic).
- `email`/`print` node manifests still follow version resolution; a component whose `profiles` do
  not include the active profile is `UI_TYPE_UNSUPPORTED_PROFILE`.

## 5. Props, inputs, slots, events, a11y

### 5.1 Props / inputs

- ComponentNode `props` is a map prop name → value-or-expression. Unknown prop is `UI_PROP_UNKNOWN`
  (+ suggestions); a missing required native prop or required composite input is
  `UI_INPUT_REQUIRED_MISSING`.
- For composites, caller props are validated against the component document's `inputs`; inside the
  composite they are read as `args.<inputName>`.
- Composite inputs: `{ type? (closed value types), required?, bindable?, default?, description? }`.
  Default evaluation: an input with `default` gets that value when the caller omits the prop; a
  `required: true` input without default must be provided by the caller
  (`UI_INPUT_REQUIRED_MISSING`); a caller-supplied `null` for a non-nullable declared type is
  `UI_PROP_TYPE_INVALID`; `bindable: true` permits `{ "$bind": "args.<inputName>" }` forwarding
  (§5.5). Caller props are type-checked against the declared input/composite contract where the
  value is a literal (`UI_PROP_TYPE_INVALID`); dynamic expressions are validated statically against
  `value` vs expression rules and at runtime. Composite `state` initializers and `inputs` ordering
  are pinned in `spec/data-v1.md` §7.
- `disabled`/`readOnly`/`required` are canonical props; `loading` is not inherited. A manifest may
  declare an inheritance chain (`inherits`: list of prop names inherited to descendants, for
  example `ui/form` inherits `disabled`, `readOnly`, `required`). The compiler resolves effective
  flags: `effective = own OR nearest ancestor declaring the prop in the manifest inherits chain`.
  `loading` is never inherited. Effective flags are emitted in RenderPlan `flags`.

### 5.2 Slots (basic resolution)

- `children` is the content of the default slot `default`; named slots use call-site `slots.<name>`.
- Call-site `slots.default` is forbidden (`UI_SLOT_CONFLICT`).
- `$slot` outlet must name a declared slot (`UI_SLOT_UNDECLARED`).
- Resolution order: caller content at the **nearest instance boundary** (`children`/`slots.<name>`),
  then the component document's `slots.<name>.fallback`, then empty (unless `required` →
  `UI_SLOT_MISSING`).
- A `$slot` outlet is not a component node and inherits no `style`/`id`/`a11y`/`events` from the
  caller.
- Caller content rendered through a `$slot` outlet stays in the caller frame: its expressions,
  bindings, form ownership, validation rules and enclosing `$for` item context resolve against the
  caller's scope, not the composite's local values scope (`spec/data-v1.md` §7.3).
- `$slot` inside a `$for` subtree is governed by §5.3 (allowed only for scoped slots with args).

### 5.3 Scoped slots and `accept`

A document slot declaration (`slots.<name>`) and a native manifest slot declaration
(`slots.<name>`) may declare typed slot arguments:

```json
"slots": {
  "row": {
    "required": true,
    "description": "One row of the list",
    "accept": {
      "item": { "type": "object", "required": true },
      "index": { "type": "number", "default": 0 }
    },
    "fallback": { "type": "ui/text", "props": { "textKey": "list.empty" } }
  }
}
```

- `accept` is a non-empty map from arg name (`^[a-zA-Z_][a-zA-Z0-9_]*$`, max 16, unique; reserved
  expression roots and dangerous names are forbidden) to `{ "type": <closed type set>, "required"?: boolean, "default"?: <JSON>, "description"?: string }`.
  Type strings are the closed type set in §3.3. `required` defaults false; `default` must match
  `type` (`UI_MANIFEST_INVALID` for invalid declarations).
- Outlet form: `{ "$slot": "<slotName>", "args"?: { "<argName>": <valueOrExpr> } }`. `$slot` may
  carry `args` only for a slot declaring `accept`; on a slot without `accept`, non-empty `args` is
  `UI_SLOT_ARG_UNKNOWN`.
- Validation at the outlet: every `accept` arg with `required: true` and no `default` MUST be
  supplied (`UI_SLOT_ARG_MISSING`); every supplied arg MUST be declared in `accept`
  (`UI_SLOT_ARG_UNKNOWN`); literal arg values MUST match the declared type (`UI_SLOT_ARG_TYPE`);
  omitted optional args take their declared `default` when present, else are absent from the slot
  arg scope. Outlet `args` expressions evaluate in the component document scope where the outlet
  appears (so a `$slot` inside `$for` can pass `$self`/`$index`).
- Call-site content supplied for a slot renders at the outlet with `args` **lexically shadowed** by
  the slot arg map: inside the caller-provided slot content subtree, `args.<argName>` resolves to
  the outlet's supplied/defaulted arg (not the caller's own `args`); outer `values`, `meta`,
  `data`, `services`, `permissions` remain the caller scope. Reading an undeclared/unpassed arg is
  `UI_SLOT_ARG_UNKNOWN`. Slot fallback content is evaluated in the component document scope with
  the same slot arg map under `args` (shadowing composite inputs inside the fallback subtree).
- Caller-authored slot content referencing `args.<x>` where `x` is not in the slot's `accept` is
  rejected at compile time (`UI_SLOT_ARG_UNKNOWN`); this validates call-site/scope consistency even
  when the outlet is not reachable in a single static pass.
- **`$slot` inside `$for`:** allowed ONLY when the slot declares a non-empty `accept` AND the
  outlet supplies args satisfying `accept` (the args expressions may reference `$self`/`$index`);
  otherwise `UI_SLOT_REPEAT_FORBIDDEN`. This is the safe escape hatch replacing the old blanket
  ban: projected content receives the loop item explicitly as a slot arg, never implicitly. The
  call-site content still cannot access the loop's `args.<as>` directly (only via the declared
  slot args), preserving boundary isolation.
- `$slot` inside `$if` is allowed and resolves normally when the branch is mounted.
- Slot args are subject to the same value-or-expression rules as props (`spec/language-v1.md`
  §3); `$expr` args are evaluated once per render pass in the outlet's component scope. A slot with
  `accept` args is opaque to profile mapping; profiles unsupported by the component manifest still
  fail `UI_TYPE_UNSUPPORTED_PROFILE`.

### 5.4 Events

`events` trigger keys must be declared by the target manifest (`UI_EVENT_UNKNOWN` + suggestions).
Payload contract: `events.<trigger> = { "payload": { "<field>": <type> } }`. `args.event` is the
payload object; `args.value` exists only when the payload declares `value`. See
`spec/data-v1.md` §3 and `spec/runtime-v1.md` §1.

### 5.5 Accessibility

ComponentNode `a11y`: `labelKey?`, `descriptionKey?`, `labelParams?`, `descriptionParams?`, `role?`,
`headingLevel?` (1-6). Interactive nodes require an accessible name (`UI_A11Y_LABEL_MISSING`).
Baseline field components read `meta.errors.<name>` and associate errors. Native manifests declare
default `a11y`; composite manifests do not (root node `a11y` is the source; composite manifest
`a11y` is schema-rejected).

### 5.6 `$bind` forwarding across boundaries

- Caller: a `bindable: true` prop/input accepts `{ "$bind": "<caller writable path>" }`.
- Composite: declare `inputs.<name>.bindable: true`; inside the document forward to a child with
  `{ "$bind": "args.<inputName>" }` (explicit path forwarding). Without `bindable: true` the binding
  is `UI_BIND_NOT_BINDABLE`.
- Native: manifest `props.<name>.bindable: true`; the adapter receives value + changes.
- A boundary never leaks into non-bindable internal state; SSR is read-only.

## 6. Partials, templates, layouts, fragments

- There is no third concept: reusable with a contract = composite component + manifest; one-off
  chunk = inline; content projection = `children`/`slots`; layout = composite with slots
  (`header`/`default`/`footer`; `default` receives `children`; router layout slots are named and
  resolved by the router contract `spec/router-v1.md` §7); a contract-less partial is an internal
  document helper and is never registered or referenced by `type`.
- `$fragment` is removed (permanent non-goal); `slots` is the only content injection mechanism.
- Legacy HTML template/partials remain frozen (ADR-023) and are not part of ui-json; `ui/raw-html`
  never carries templating.
- Multi-root composite: `root` may be an array; caller `props`/`events`/`a11y`/`style`/`id` stay on
  the caller node, `$bind` forwarding only through bindable `inputs`, and the root array adds no
  visual wrapper (RenderPlan `fragment`).
- Instance identity inside `$for`: `<id>#<itemKey>` when the node has an `id`; a composite without
  an `id` uses its stable structural id, and every enclosing `$for` appends `#<itemKey>`
  (`spec/data-v1.md` §7.3).

## 7. Baseline `ui/*` catalog (v1 locked set)

All baseline manifests follow the same schema; profiles and capabilities are per host manifest.
The locked catalog in v1 is:

| Type | Props (key ones) | Events (payload) | Commands | Notes |
|---|---|---|---|---|
| `ui/text` | `textKey?`, `text?` (value-or-expr, data-driven), `params?` | — | — | static user-facing literals are forbidden; one of `textKey`/`text` |
| `ui/heading` | `textKey?`, `text?`, `params?`, `headingLevel?` | — | — | heading semantics from `a11y.headingLevel` or prop |
| `ui/button` | `textKey?`, `text?`, `params?`, `variant?`, `size?`, `disabled?`, `loading?` | `press` `{}` | `focus`, `blur` | interactive: accessible name required |
| `ui/form` | `titleKey?`, `disabled?`, `readOnly?`, `required?`, `validation?` | `submit` (form values object), `change` `{ value, name? }` | `submit`, `reset`, `validate`, `focus` | inherits `disabled`/`readOnly`/`required`; controls `values`/`meta.errors`/`meta.dirty` for its fields; supports `resetForm { formId }`; declarative validation rules (`spec/data-v1.md` §8) |
| `ui/input-text` | `name`, `value?` (`bindable: true`), `labelKey?`, `descriptionKey?`, `placeholderKey?`, `error?`, `errorKey?`, `disabled?`, `readOnly?`, `required?`, `rules?` | `change` `{ value: "string", name: "string" }` | `focus`, `blur`, `reset`, `validate` | reads `meta.errors.<name>`; emits change `{ value, name }` |
| `ui/input-number` | same pattern with numeric `value` | `change` `{ value: "number", name: "string" }` | `focus`, `blur`, `reset`, `validate`, `increment`, `decrement` | |
| `ui/input-boolean` | `name`, `value?` (`bindable: true`), `labelKey?`, … | `change` `{ value: "boolean", name: "string" }` | `focus`, `blur`, `reset`, `validate` | |
| `ui/textarea` | `name`, `value?` (`bindable: true`), `labelKey?`, `rows?`, … | `change` `{ value: "string", name: "string" }` | `focus`, `blur`, `reset`, `validate` | |
| `ui/select` | `name`, `value?` (`bindable: true`), `options?`, `labelKey?`, … | `change` `{ value: "any", name: "string" }` | `focus`, `blur`, `reset`, `validate` | |
| `ui/alert` | `messageKey?`, `message?`, `params?`, `level?` | — | — | |
| `ui/badge` | `textKey?`, `text?`, `params?`, `tone?` | — | — | |
| `ui/card` | `titleKey?`, `title?`, `params?` | — | — | slots: `default`, `header`, `footer` |
| `ui/spinner` | `labelKey?` | — | — | |
| `ui/dialog` | `open?` (`bindable: true`), `titleKey?`, `title?`, `params?` | `close` `{ reason?: "string" }` | `focus`, `close` | controlled by props + `$if`; host overlay manager (`spec/runtime-v1.md` §10) owns stack/focus trap/Escape/backdrop/scroll lock/aria-modal |
| `ui/raw-html` | exactly one of `html`, `asset`, `src` (schema-enforced `props` `oneOf` presence; `asset`/`src` static strings enforced by the semantic check) | - | - | `profiles: ["web"]`; requires host `capabilities.rawHtml: true`; sanitizer normative (§7.1); no templating; `html` is string or `$expr`; `asset`/`src` are static strings |

Component library mapping (component-library families beyond the minimal catalog, e.g. `ui/data-table`,
`ui/list`, `ui/gantt`, `ui/markdown`) declares typed commands equivalent to their platform methods
(Amendment 2), for example: `ui/data-table`: `focus`/`scrollToIndex`/`scrollToKey`/`reset`/`exportCsv`/
`exportXlsx`/`print`; `ui/list`: `refresh`/`scrollToIndex`; `ui/gantt`: `scrollToTask`/`scrollToDate`/
`setZoom`/`toggleTask`; `ui/markdown`: `focus`/`blur`/`applyFormat`/`reset`; field inputs:
`focus`/`blur`/`reset`/`validate`/`increment`/`decrement`/`clear` where applicable. Equivalent
declarative behavior (for example dialog `open`, field `value`) stays on props/effects. Command
signatures use the closed type set for `params`/`result`.

### 7.1 `ui/raw-html` sources and normative sanitizer

**Sources:** `ui/raw-html` requires **exactly one** of:

- `html`: string literal or `$expr` resolving to a string (inline HTML, sanitized by §7.1);
- `asset`: static string asset reference (`^[a-z0-9][a-z0-9/_.-]*$`, no scheme, no `..` segment),
  resolved through the host asset registry/allowlist and fetched by the host, then sanitized by
  §7.1;
- `src`: static absolute `https://` URL (no credentials, no fragment), allowed only when its origin
  matches the host `rawHtmlAllowlist.origins`; fetched by the host, then sanitized by §7.1.

`schema/v1/ui-json.schema.json` enforces **exactly one** of the three source props (`props`
required with a `oneOf` over `html`/`asset`/`src` presence); zero or more than one source prop is
schema-invalid and also `UI_RAWHTML_SOURCE_INVALID` on the compile path when a document bypasses
schema validation. The semantic check independently enforces that `asset`/`src` are static strings
(non-static `$expr`/wrapper is `UI_RAWHTML_SOURCE_INVALID`), the `asset`/`src` allowlist
(disallowed URL/asset is `UI_RAWHTML_ALLOWLIST_DENIED`) and the sanitizer. `html`
sanitization failures are `UI_RAWHTML_INVALID`. Host fetch/sanitization failures for
`asset`/`src` render nothing and emit `UI_RAWHTML_INVALID` (no partial/unsafe fallback).

**Normative sanitizer (host may tighten, never loosen):**

- Allowed elements (closed): `div`, `span`, `p`, `br`, `hr`, `strong`, `em`, `b`, `i`, `u`, `s`,
  `small`, `sub`, `sup`, `ul`, `ol`, `li`, `dl`, `dt`, `dd`, `table`, `thead`, `tbody`, `tfoot`,
  `tr`, `th`, `td`, `code`, `pre`, `blockquote`, `h1`–`h6`, `a`, `img`, `section`, `article`,
  `header`, `footer`, `figure`, `figcaption`.
- Forbidden elements (always rejected in `html`/fetched content): `script`, `style`, `iframe`,
  `object`, `embed`, `form`, `input`, `button`, `select`, `textarea`, `option`, `link`, `meta`,
  `base`, `svg`, `math`, `template`, `noscript`, `video`, `audio`, `source`, `track`, `canvas`,
  `frame`, `frameset`, `applet`, `portal`, and any unknown element.
- Allowed attributes (closed): `id` (static, unique within the fragment), `class` (presentation
  only), `title`, `lang`, `dir`, `alt`, `width`, `height`, `colspan`, `rowspan`, `href` (`a` only),
  `src` (`img` only), `target` (`_blank`/`_self`; `_blank` implies normalized
  `rel="noopener noreferrer"`), `aria-*` (only: `aria-label`, `aria-describedby`, `aria-hidden`,
  `aria-expanded`, `aria-controls`, `aria-current`, `aria-level`, `aria-live`, `aria-atomic`),
  `role` (only: `note`, `status`, `alert`, `presentation`, `none`, `table`, `row`, `cell`,
  `columnheader`, `rowheader`, `list`, `listitem`, `link`, `img`).
- Forbidden attributes (always): all `on*` event handlers, `style`, `srcdoc`, `srcset`, `formaction`,
  `xlink:*`, `xmlns`, `data-*`? (`data-*` is forbidden too: not allowlisted), `contenteditable`,
  `tabindex`, `autofocus`, and any attribute not in the allowed list.
- URL policy:
  - `href`: allowed protocols `https:`, `http:`, `mailto:`, `tel:` or fragment `#...` / root-relative
    `/...`; `javascript:`, `data:`, `vbscript:`, `file:`, `filesystem:`, protocol-relative `//` and
    any other scheme are forbidden. `http:`/`https:` navigation targets are emitted only when the
    origin is in the host `rawHtmlAllowlist.origins`; otherwise the `href` is stripped (link text
    remains, element stays safe).
  - `src`: `img` only; allowed `https:` origin in host `rawHtmlAllowlist.origins` or a host asset
    reference in `rawHtmlAllowlist.assets`; `data:`, `http:` (unless origin allowlisted),
    `javascript:`, protocol-relative `//`, `blob:`, `file:` are forbidden. Remote image content
    whose origin is not allowlisted is **stripped** (the `img` element is removed entirely; alt text
    is not injected as HTML). Inline `data:` URLs are never allowed.
  - `src`/`asset` fetched documents are re-sanitized as full HTML fragments; remote subresources in
    fetched content follow the same URL policy and are stripped if not allowlisted.
- Inline violations: in inline `html` (literal or `$expr`), any forbidden element, forbidden/
  unknown attribute, inline `style`, event handler, `javascript:`/`data:` URL, `<style>`, templating
  sequence (`{{ }}`, `<% %>`, directives) or malformed markup is `UI_RAWHTML_INVALID` (literal is
  rejected at compile time; `$expr` result is rejected at runtime and renders nothing). Disallowed
  **remote content** (`src`/subresource URLs) is stripped by the sanitizer as described above rather
  than failing the document; stripping rules are identical on web client and SSR HTML generation.
- Attribute values are HTML-escaped (`&`, `<`, `>`, `"`, `'`); text nodes are escaped; `rel` is
  normalized on `target="_blank"`; no `<style>` blocks, no inline `style`, no CSS anywhere in
  `ui/raw-html`.
- No templating (`{{ }}`, `<% %>`, directives) and no script/DOM event execution; host renders the
  sanitized fragment inside a dedicated host container; the sanitizer is deterministic and
  locale-neutral, and produces identical sanitized output for SSR/client for the same input.

## 8. Diagnostics (component/manifest/version/slot/raw-html)

Existing component codes remain final: `UI_TYPE_UNRESOLVED`, `UI_TYPE_DUPLICATE`,
`UI_NAMESPACE_RESERVED`, `UI_TYPE_UNSUPPORTED_PROFILE`, `UI_PROP_UNKNOWN`,
`UI_PROP_TYPE_INVALID`, `UI_INPUT_REQUIRED_MISSING`, `UI_EVENT_UNKNOWN`, `UI_EVENT_UNDECLARED`,
`UI_SLOT_UNDECLARED`, `UI_SLOT_CONFLICT`, `UI_SLOT_MISSING`, `UI_BIND_NOT_BINDABLE`,
`UI_COMPONENT_CYCLE`, `UI_COMMAND_UNKNOWN`, `UI_COMMAND_TARGET_UNKNOWN`,
`UI_COMMAND_INPUT_INVALID`, `UI_COMMAND_FORWARD_INVALID`, `UI_MANIFEST_INVALID`,
`UI_A11Y_LABEL_MISSING`, `UI_RAWHTML_INVALID`. New final codes:

| Code | Trigger |
|---|---|
| `UI_SLOT_REPEAT_FORBIDDEN` | `$slot` inside `$for` without declared `accept`/passed args |
| `UI_SLOT_ARG_MISSING` | outlet omits a required accepted slot arg without default |
| `UI_SLOT_ARG_UNKNOWN` | outlet passes unknown arg, `accept` absent, or slot content reads undeclared `args.<x>` |
| `UI_SLOT_ARG_TYPE` | literal slot arg value or slot `accept` declaration type invalid |
| `UI_VERSION_UNRESOLVED` | no registered manifest version for a referenced type / resolution cannot select |
| `UI_VERSION_INCOMPATIBLE` | pin/range/constraint conflict or downgrade |
| `UI_VERSION_DEPRECATED` | resolved manifest `deprecated: true` |
| `UI_VERSION_BUMP_REQUIRED` | manifest semver guard violation |
| `UI_MANIFEST_DRIFT` | generated/composite manifest drift |
| `DATA_SOURCE_KIND_INVALID` | resolved manifest-declared dataSource result does not match `kind` |
| `UI_RAWHTML_SOURCE_INVALID` | not exactly one of `html`/`asset`/`src`, or non-static `asset`/`src` |
| `UI_RAWHTML_ALLOWLIST_DENIED` | `asset`/`src` outside host allowlist |
| `PROFILE_RAWHTML_UNSUPPORTED` | `ui/raw-html` used on a profile with `rawHtml: false` (alias family of `PROFILE_*`) |

`profile` diagnostics (`PROFILE_COMMAND_UNSUPPORTED`, `PROFILE_EFFECT_UNSUPPORTED`,
`PROFILE_STYLE_UNSUPPORTED`, `PROFILE_ROUTER_UNSUPPORTED`, `PROFILE_RAWHTML_UNSUPPORTED`) are
fail-loud errors. Diagnostics no longer include any pre-release placeholder code.
