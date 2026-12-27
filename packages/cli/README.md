# @bitcode/ui-json-cli

Command line tooling for ui-json v1: validate, format, codec, migrate, conformance, and
manifest generate/check. Built on the TypeScript reference core (`src/**`) and the codec
packages; there is no second evaluator/compiler/validator.

```bash
node packages/cli/src/cli.ts --help
node packages/cli/src/cli.ts --version
```

The package exposes `bin: ui-json` -> `./src/cli.ts` (Node >= 22.18, native TypeScript
type stripping). Every command prints a help text with `-h`/`--help`.

## Commands

### `validate <file...>`

Decode authoring text (JSON/JSONC/YAML/UI-XML), validate against the v1 JSON Schema
(draft 2020-12) and Layer 2 semantics (expressions, profile, manifest, router, logic).

```bash
node packages/cli/src/cli.ts validate docs/page.json --kind ui-json --json
```

Options: `--kind <ui-json|logic|manifest|router|profile|render-plan|conformance>`,
`--syntax <json|jsonc|yaml|xml>`, `--profile <profile>`, `--json`,
`--workspace <file>`.

- Kind is inferred deterministically when omitted: `root` + `profile` -> `render-plan`;
  `root` -> `ui-json`; `suites`/`cases` -> `conformance`; `tier` -> `manifest`;
  `capabilities` -> `profile`; `routes` -> `router`; `computed`/`handlers` -> `logic`.
  No match or multiple matches -> `UI_CLI_KIND_UNKNOWN`.
- Syntax is inferred from the file extension (`.json`, `.jsonc`, `.yaml`/`.yml`, `.xml`).
- Diagnostics go to stdout: human-readable by default, or a JSON array with `--json`.
  Nothing is printed when there are zero diagnostics.
- Exit codes: `0` no error diagnostics, `1` diagnostic errors, `2` usage/config error.

### `format <file...>`

Decode, canonicalize expression text to canonical ASTs, and emit canonical JSON (or
canonical YAML/UI-XML with `--syntax`).

```bash
node packages/cli/src/cli.ts format docs/page.json --check
node packages/cli/src/cli.ts format docs/page.json --write
```

Options: `--check` (never writes; exits non-zero with `UI_FORMAT_DIFF` when the file is not
canonical), `--write` (in-place), `--syntax <json|jsonc|yaml|xml>` (output syntax, default
`json`), `--input-syntax <json|jsonc|yaml|xml>`, `--xml-root <root>` (default
`ui-document`), `--json` (diagnostics as JSON array on stderr), `--workspace <file>`.

- Formatted text goes to stdout unless `--write` is used; diagnostics always go to stderr.
- Exit codes: `0` formatted, `1` diagnostic errors or `--check` diff, `2` usage/config error.

### `manifest generate`

Generate a canonical component manifest from a `.contract.ts` interface and a metadata
config.

```bash
node packages/cli/src/cli.ts manifest generate \
  --source test/fixtures/manifest/input-mask.contract.ts \
  --config test/fixtures/manifest/input-mask.config.json \
  --out /tmp/input-mask.json
```

Options: `--source <contract.ts>`, `--config <metadata.json>`, `--out <manifest.json>`,
`--document <doc.json>` (required for composite manifests; validates the manifest against
the document), `--stdout` (in addition to or instead of `--out`). `--out` and/or `--stdout`
is required.

Config fields: required `type`, `version`, `tier`, `profiles`; native manifests require
`implementation`; composite manifests require `source`. Optional: `commands`, `slots`,
`a11y`, `i18n`, `dataSources`, `dependencies`, `bindable` (array of prop names), `props`,
`events`, `deprecated`. The exported interface ending in `Contract` is preferred; otherwise
`Props` is used. JSDoc comments become `description`. Events are derived from
`on[A-Z]*` props. Only props listed in `bindable` become bindable.

Output is canonical: fixed top-level key order (`type`, `version`, `tier`,
`source`/`implementation`, `profiles`, then optional keys alphabetically), nested maps
sorted, 2-space indentation, trailing newline. Final output is validated against
`schema/v1/component-manifest.schema.json`; a failure is `UI_MANIFEST_INVALID`.

### `manifest check`

Validate a committed manifest, detect byte drift against the generated output, and run the
semver guard against a base revision.

```bash
node packages/cli/src/cli.ts manifest check \
  --manifest /tmp/input-mask.json \
  --source test/fixtures/manifest/input-mask.contract.ts \
  --config test/fixtures/manifest/input-mask.config.json \
  --base HEAD
```

Options: `--manifest <manifest.json>`, `--source <contract.ts>`, `--config <metadata.json>`,
`--document <doc.json>`, `--base <ref>`.

- `--source` requires `--config`; without `--source`, the committed manifest is only
  validated and is never rewritten.
- Regenerating from `--source`/`--config` and byte-comparing: any difference is
  `UI_MANIFEST_DRIFT`.
- `--base <ref>` accepts an existing file path or a git ref (`git show <ref>:<relative
  path>`), then classifies changes:
  - breaking (requires major): remove/rename prop, event, command, slot, param or result;
    change prop type, event payload or command type; `required false -> true`; add a required
    prop/param/slot; `bindable true -> false`; remove a profile; change `type` or `tier`;
    remove/change i18n namespace or keys; remove/change dataSource `source`/`kind`; remove a
    dependency or narrow its range.
  - additive (requires minor): add an optional prop, event, optional command, optional slot
    or optional accept arg; add a profile; add an i18n key; add a dataSource descriptor; add
    a dependency or widen its range.
  - non-contract (requires patch): anything else (e.g. `description`, `implementation`
    path, default value).
  - A version downgrade is `UI_VERSION_INCOMPATIBLE`; an insufficient bump is
  `UI_VERSION_BUMP_REQUIRED`; no contract change requires no bump.

Diagnostics are emitted as a JSON array on stderr. Exit codes: `0` ok, `1` diagnostics,
`2` usage error.

### `migrate`

Deterministically migrate a pre-release v0 document to the v1 document surface.

```bash
node packages/cli/src/cli.ts migrate --from v0 --to v1 docs/legacy.json
```

Options: `--from <v0|v1>`, `--to <v1>` (required), `--write` (in-place; only when zero
ambiguous changes), `--json` (diagnostics as a JSON array on stderr; human-readable by
default), `--workspace <file>`.

The migrated canonical JSON is printed to stdout unless `--write` is used. Ambiguous
changes are reported (`UI_MIGRATE_AMBIGUOUS_*`) and block `--write`. Exit codes: `0`
migrated, `1` diagnostics/ambiguous changes, `2` usage error.

### `codec`

Decode authoring text to canonical JSON, or encode canonical JSON to codec text.

```bash
node packages/cli/src/cli.ts codec decode --syntax jsonc --in test/fixtures/manifest/input-mask.config.json
echo '{"name":"x","root":{"type":"ui/card"}}' | node packages/cli/src/cli.ts codec encode --syntax yaml
node packages/cli/src/cli.ts codec encode --syntax xml --in doc.json --xml-root ui-document
```

Options: `--syntax <jsonc|yaml|xml>`, `--in <file>` (default stdin), `--out <file>`
(default stdout), `--xml-root <root>` for encode (`ui-document`, `ui-logic`, `ui-router`,
`ui-manifest`, `ui-profile`).

Output goes to stdout unless `--out` is given; codec errors are printed as human-readable
diagnostics on stderr. Exit codes: `0` ok, `1` codec/IO diagnostic, `2` usage error.

### `conformance`

Run the reference conformance runner (12 core suites plus the `codec` suite via the injected
codec implementations). Output is identical to `scripts/run-conformance.mjs`.

```bash
node packages/cli/src/cli.ts conformance
node packages/cli/src/cli.ts conformance --suite codec
```

Options: `--manifest <path>` (default `conformance/manifest.json`), `--suite <name>`
(repeatable).

Expected summary on this repo:

```
PASS  codec: 7/7 cases, 0 failed
total: 864 passed, 0 failed, 0 skipped (2026-01-01T00:00:00.000Z, locale en)
```

Exit codes: `0` all suites passed, `1` failure or fatal error, `2` usage error.

## Workspace envelope (`ui-json.workspace.json`)

Optional, discovered by walking up from the current directory (or passed via `--workspace`):

```json
{
  "uiJson": {
    "edition": "v1",
    "schemaDir": "schema/v1",
    "formatter": { "indent": 2, "sortKeys": true },
    "codegen": { "outDir": "src/generated/ui" }
  }
}
```

- `uiJson.edition` is required; any value other than `"v1"` fails with
  `UI_EDITION_UNSUPPORTED` (exit 2).
- Malformed JSON, unknown top-level/`uiJson`/`formatter`/`codegen` fields, or unsupported
  formatter settings fail with `UI_TOOLING_ENVELOPE_INVALID` (exit 2).
  `formatter.indent` must be `2` and `formatter.sortKeys` must be `true` (canonical JSON is
  fixed to 2-space indentation and UTF-16 key sorting).
- `schemaDir` resolves relative to the workspace file.

## Diagnostics

Every diagnostic has the shape:

```ts
interface CliDiagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  file?: string;
  path?: string;
  nodePath?: string;
  line?: number;
  column?: number;
  old?: string;
  new?: string;
}
```

Common CLI codes: `UI_CLI_USAGE`, `UI_CLI_IO`, `UI_CLI_ERROR`, `UI_CLI_KIND_UNKNOWN`,
`UI_CLI_SYNTAX_UNKNOWN`, `UI_EDITION_UNSUPPORTED`, `UI_TOOLING_ENVELOPE_INVALID`,
`UI_SCHEMA_INVALID`, `UI_FORMAT_DIFF`, `UI_MANIFEST_DRIFT`, `UI_MANIFEST_INVALID`,
`UI_VERSION_BUMP_REQUIRED`, `UI_VERSION_INCOMPATIBLE`, plus the core/codec/logic/router
codes produced by the shared reference implementation.

## Library API

```js
import { runCli } from '@bitcode/ui-json-cli';
const exitCode = await runCli(['validate', 'docs/page.json', '--json']);
```

## Tests

```bash
node --test --test-reporter=spec test/cli.test.mjs test/manifest-generator.test.mjs
```
