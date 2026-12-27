# ui-json static playground

Browser-only, static playground for ui-json v1. Everything runs in the browser: there is no
backend, no build tool server, and no runtime network calls other than loading this
directory's own static assets. It reuses the reference core (`src/**`), the codec packages
and the CLI's browser-safe schema/validation helpers — there is no second evaluator,
compiler or validator.

## Build

From the repository root:

```bash
npm run playground:build
```

`scripts/build-playground.mjs` wipes `docs/playground/dist/`, compiles the TypeScript
sources with `docs/playground/tsconfig.build.json` (ESM, `.ts` -> `.js` import rewriting),
generates standalone ESM Ajv 2020-12 validators for the 7 v1 schemas into
`docs/playground/dist/generated/schemas/`, and vendors `yaml` into
`docs/playground/dist/vendor/yaml/`. The build is deterministic: two runs produce
byte-identical output. The built `docs/playground/dist/` is committed so the playground is
ready to serve directly.

## Serve

Serve the `docs/playground/` directory with any static file server (ES modules and the
import map require HTTP, not `file://`):

```bash
npx serve docs/playground
# or
python -m http.server 8080 --directory docs/playground
```

Then open the served `index.html` (e.g. `http://localhost:8080/`).

## Features

- **Document editor** with input syntax selection (JSON / JSONC / YAML / UI-XML), validation
  kind selection (`auto` or any of the 7 v1 kinds), and a canonical JSON output panel.
- **Validation** against the v1 JSON Schema (draft 2020-12) plus Layer 2 semantics
  (expressions, profile, manifest, router, logic). Diagnostics are listed inline with code,
  severity, `path`, `nodePath`, and line/column when available.
- **Format / canonicalize** button: decodes the current text, canonicalizes expression text
  into canonical ASTs, and replaces the editor with canonical JSON (2-space indent, UTF-16
  key order, trailing newline).
- **Example library** (all examples validate with zero diagnostics):
  `page`, `form`, `list`, `detail`, `control-flow` (`$if`/`$for`/`$slot`),
  `events-actions`, `logic` (computed + handler), `composite` (with manifest text),
  `router`, `style`, `jsonc`, `yaml-expr` (`!expr`), `ui-xml`.
- **Composite manifest editor**: optional JSON manifest text used by validation and render
  examples that reference composite components.
- **Expression panel**: expression text -> canonical AST JSON + evaluation result on the
  deterministic mock scope; `EXPR_TEXT_*` and `EXPR_*` errors are displayed with their codes.
- **Logic panel**: lists the document's `computed`/`handlers` and runs the selected export
  in memory with a mock `callAction` adapter (no network), showing the result and
  diagnostics.
- **RenderPlan viewer** for all 6 profiles (`web`, `web-ssr`, `flutter`, `react-native`,
  `email`, `print`): per-profile status summary, diagnostics, RenderPlan JSON, and a preview.
  - `web` preview uses `renderPlanToPreview` / `previewToHtml` from `@bitcode/ui-json-web`
    (a preview renderer, not a production renderer).
  - `web-ssr` preview uses the core `renderSsrDocument` and shows its HTTP status.
  - Other profiles show the RenderPlan JSON only (no visual preview).
- **Permalink**: state (syntax, text, manifest text, kind, profile) is encoded in the URL
  hash as `#playground=<base64url(UTF-8 JSON)>`, deterministically and safely; loading a
  hash restores the editor state.

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | Static page shell, import map (`yaml` -> local vendor copy), controls and panels. |
| `favicon.svg` | Local inline icon referenced by `index.html` (avoids a 404 request for `/favicon.ico`). |
| `styles.css` | Local styles (no external fonts or URLs). |
| `src/main.ts` | DOM wiring: editing, validation, render viewer, expression/logic panels, permalinks. |
| `src/playground.ts` | Pure browser-safe logic: decode/validate/format/canonicalize/render/expression/logic/permalink. |
| `src/examples.ts` | The curated example library (`PLAYGROUND_EXAMPLES`). |
| `tsconfig.build.json` | Build config emitting ESM into `dist/`. |
| `dist/` | Build output (compiled modules, generated schema validators, vendored YAML). |
| `../../scripts/build-playground.mjs` | Deterministic build script (repository root `scripts/`). |

## `@bitcode/ui-json-baseline` resolution

`spec/codec-v1.md` §12.1 mentions a `@bitcode/ui-json-baseline` package for the web
preview, but that package is not part of the final Q75 package list. The baseline `ui/*`
catalog lives in the core (`src/components/builtin.ts`, `BUILTIN_MANIFESTS`, 15 types).
The playground resolves this as follows:

- web preview: the minimal RenderPlan preview renderer of `@bitcode/ui-json-web`
  (`packages/web/src/renderer.ts`), not a new baseline package;
- web-ssr preview: the core `renderSsrDocument` (`src/runtime/ssr.ts`);
- no new package was introduced.

## Offline / determinism

- No external URLs, fonts, analytics, or network requests. The only URLs embedded in the
  generated validators are JSON Schema `$id` string constants; they are never fetched.
- The mock scope is deterministic (`now = 2026-01-01T00:00:00.000Z`, locale `en`).
- The generated Ajv validators are standalone ESM with the two Ajv runtime helpers
  (`ucs2length`, `equal`) inlined by the build script; no Node `require()` remains.

## Tests

```bash
npm run playground:test
```

`test/playground.test.mjs` covers the pure logic (decode all 4 syntaxes, canonical format
with AST canonicalization, expression AST + evaluation + error codes, logic computed/handler
with the mock adapter, RenderPlan on all 6 profiles + web/web-ssr previews, permalink
round-trip, all 13 examples validating and rendering a plan on all 6 profiles; `web`/
`web-ssr` are clean, while non-web profiles may report capability diagnostics such as
`UI_TYPE_UNSUPPORTED_PROFILE`/`PROFILE_STYLE_UNSUPPORTED`) and the build artifacts (files
exist, local asset references only, no external URLs or network APIs in the UI sources,
generated validators execute, build reproducibility and freshness against the committed
`dist/`).
