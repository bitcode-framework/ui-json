# ui-json profiles v1

A **profile** is an output target with a declared capability manifest. One language, several
outputs (ADR-025 D11): a document is compiled against exactly one profile; the compiler and
renderer MUST fail loud when a document needs a capability the profile does not declare. There is
no silent fallback, downgrade or omission.

Schema: [`../schema/v1/profile.schema.json`](../schema/v1/profile.schema.json).

## 1. Profiles in v1

| Profile | Output | `layerH` | `rawHtml` | Notes |
|---|---|---|---|---|
| `web` | Interactive web SPA/DOM (client runtime). | allowed (`true`) | opt-in (`true` or `false`) | Full action surface; hydration/reactive store owned by the web runtime. |
| `web-ssr` | Server-rendered public/initial HTML; hydration client-side later. | **MUST be `false`** | **MUST be `false`** | Compiles the SSR subset: structure, `visible`, `repeat`, expressions, bindings, slots, Layer P. Handlers are never executed; data comes from host data sources or precomputed operations. |
| `flutter` | Flutter interactive widgets (Dart runtime). | allowed (`true`) | **MUST be `false`** | Same semantic surface as `web`; raw HTML is rejected (no HTML renderer). |

Reserved and **not valid in v1**: `email`, `print`/`pdf`. They are deferred (ADR-025 D24 and the
email/print readiness gate); `profile.schema.json` rejects them, and any `uses`/manifest/compiler
input naming them is `PROFILE_UNKNOWN`. Adding them requires a new readiness-gated edition or
explicitly agreed additive change with conformance, email-safe/print block catalogs and renderer
tests.

Documents never declare a profile (`profile` is not a document field). The profile is chosen by
the host at compile/run time and paired with its capability manifest.

## 2. Capability manifest

A profile manifest is a JSON object with only:

```json
{
  "profile": "web",
  "description": "optional",
  "capabilities": {
    "blocks": ["page.form", "ui.text"],
    "components": ["components@field/text"],
    "rawHtml": true,
    "layerH": true,
    "actions": ["local", "handler", "url", "model", "operation", "ref"]
  }
}
```

| Field | Required | Rule |
|---|---|---|
| `profile` | yes | enum `web`, `web-ssr`, `flutter`. |
| `description` | no | string. |
| `capabilities.blocks` | yes | array of unique block ids (`^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*$`). Catalog block ids supported by the profile. `rawHtml` is NOT listed here (gated by the `rawHtml` flag); the schema rejects `"rawHtml"` in this array (`not: {const: "rawHtml"}`). |
| `capabilities.components` | no | array of unique component refs (`[<module>::][components@]<path>`). Component documents supported by the profile. |
| `capabilities.rawHtml` | yes | boolean. `web` may be `true`; schema forces `false` for `web-ssr` and `flutter`. |
| `capabilities.layerH` | yes | boolean. Schema forces `false` for `web-ssr`. |
| `capabilities.actions` | yes | array of unique action types from `local`, `handler`, `url`, `model`, `operation`, `ref`. Types the profile can execute. Schema enforces that when `layerH` is `false` the array cannot contain `handler`/`ref` (only `local`, `url`, `model`, `operation`); `web-ssr` normally declares `[]`. The schema does not inspect documents; missing action support for a document action is the semantic check below (`PROFILE_ACTION_UNSUPPORTED`). |

Schema conditionals enforce the matrix in §1 (web-ssr `layerH:false`/`rawHtml:false`, flutter
`rawHtml:false`, `layerH:false` forbids `handler`/`ref` in `capabilities.actions`, `blocks`
rejects `rawHtml`). The schema validates the manifest only; it does not inspect a document (that
is the semantic capability check in §3). An internally inconsistent manifest (e.g. `web-ssr` with
`layerH: true`) is structurally invalid (`PROFILE_MANIFEST_INVALID` for runtime validators
loading it). No manifest field defaults silently; a missing/invalid manifest is a hard error
(`PROFILE_MANIFEST_INVALID` / `PROFILE_UNKNOWN`).

## 3. Capability validation contract

Before rendering/compiling, the validator resolves the manifest and checks the document
deterministically:

| Check | Code |
|---|---|
| Manifest missing, not schema-valid or profile unknown | `PROFILE_UNKNOWN` / `PROFILE_MANIFEST_INVALID` |
| A node has `blockId` (other than `rawHtml`) not in `capabilities.blocks` | `PROFILE_BLOCK_UNSUPPORTED` |
| A node has `componentRef` not in `capabilities.components` | `PROFILE_COMPONENT_UNSUPPORTED` |
| A node has `blockId: "rawHtml"` and `capabilities.rawHtml !== true` | `PROFILE_RAWHTML_UNSUPPORTED` |
| An action has `type` not in `capabilities.actions` | `PROFILE_ACTION_UNSUPPORTED` |
| Document has inline `logic.handlers`, an action of type `handler` or `ref`, or a cross-module handler reference, and `capabilities.layerH !== true` | `PROFILE_LAYER_H_UNSUPPORTED` |

Rules:

- Checks are fail-loud and abort compilation/rendering of the offending node or document; no
  fallback block, no silent hide, no "best effort".
- `rawHtml` is checked by the `rawHtml` flag only; do not also report `PROFILE_BLOCK_UNSUPPORTED`
  for it.
- `web-ssr` MUST also reject documents that need Layer H before any render attempt; SSR provides
  initial state from Layer P expressions + host data/precomputed operations only.
- `capabilities.actions` controls event-bound actions and Layer H `callAction` targets where
  applicable; missing action support is `PROFILE_ACTION_UNSUPPORTED` (never silently ignored).
- Catalog entries themselves (block metadata, required adapters, block-level platform lists) are
  host/catalog-owned (ADR-017); this contract only checks the declared manifest against the
  document. A host MAY combine its catalog checks with these codes; renderer-only catalog codes
  (`BLOCK_*`) are host-contract codes propagated verbatim in diagnostics.

## 4. `rawHtml` policy

- Reserved capability block `blockId: "rawHtml"` with static `props.html` or evaluated
  `inputs.html` ([language-v1.md](language-v1.md) §6).
- `rawHtml` MUST be `true` in the profile manifest. `web` opts in explicitly per host/tenant
  policy; `web-ssr` and `flutter` are always `false`.
- Content MUST be sanitized by the renderer with an allowlist deny policy: no `<script>`, no
  event-handler attributes, no executable URLs, no unsanitized `<style>`/inline CSS. The sanitizer
  runs on every render for dynamic HTML.
- Sanitizer rejection is `UI_RAWHTML_INVALID`; the node is not rendered with raw content, and the
  failure is surfaced as a diagnostic (fail-loud).
- `rawHtml` never becomes a way back to HTML authoring: layouts/components/fragments are ui-json
  documents only; there is no `.html` component file convention (ADR-025 D12/D23).

## 5. SSR subset (`web-ssr`)

`web-ssr` compiles and renders the initial state deterministically:

- Included: block/component/slot resolution, `visible`, `repeat`, `slot` outlets/fallbacks,
  expressions (Layer P), bindings `values`/`data`/`disabled`/`readOnly`, `inputs` evaluation,
  RenderPlan to HTML serialization with escaping, i18n key resolution, a11y attributes.
- Excluded: Layer H handlers and every action that requires a handler/interaction (documents with
  them are `PROFILE_LAYER_H_UNSUPPORTED` / `PROFILE_ACTION_UNSUPPORTED`), `rawHtml`
  (`PROFILE_RAWHTML_UNSUPPORTED`), client reactivity/hydration state.
- Determinism: injected clock, locale and timezone; no ambient values; same scope produces
  identical RenderPlan/HTML.
- Initial data comes from host DataSources or precomputed server operations; SSR does not call
  client capabilities.

## 6. Host and catalog validation

- Host block/component catalogs declare which ids exist and their props/metadata (ADR-017).
  Profile manifests declare which of those a profile supports. Both are validated before render;
  a block missing from the catalog is a host `BLOCK_*` error, a block present in the catalog but
  missing from the profile is `PROFILE_BLOCK_UNSUPPORTED`.
- A profile capability manifest is data, not code; it is versioned with the profile's
  implementation and validated against `profile.schema.json` in CI/host boot.
- Adding a block/component/action capability is additive to `v1` when the profile implements it
  and its conformance fixtures pass.

## 7. Conformance

The `profiles` suite (`conformance.schema.json` `profileCase`) pairs a manifest + document with an
expected outcome (`valid` or `diagnostic` with a `PROFILE_*` code). Sample:
[`../conformance/profiles/sample.json`](../conformance/profiles/sample.json). Negative examples:
`examples/negative/profile/` (schema-level manifest constraints) and
`examples/negative/semantic/profile-*` (capability checks).
