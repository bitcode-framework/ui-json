import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import type { ValidateFunction } from 'ajv';
import { CliError, makeCliDiagnostic } from './diagnostics.ts';
import {
  SCHEMA_FILES,
  VALIDATION_KINDS,
  createSchemaValidators,
  isValidationKind,
  jsonPointerToPath,
  mapAjvError,
} from './schema-core.ts';
import type { SchemaValidators, ValidationKind } from './schema-core.ts';

export {
  SCHEMA_FILES,
  VALIDATION_KINDS,
  createSchemaValidators,
  isValidationKind,
  jsonPointerToPath,
  mapAjvError,
};
export type { SchemaValidateFunction, SchemaValidators, ValidationKind } from './schema-core.ts';

/** Finds the repository `schema/v1` directory by walking up from this module. */
export function findSchemaDir(): string {
  let current = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidate = join(current, 'schema', 'v1');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) {
      throw new CliError(
        [
          makeCliDiagnostic(
            'UI_CLI_IO',
            'Cannot locate the ui-json schema directory (schema/v1); pass --workspace with uiJson.schemaDir.',
          ),
        ],
        2,
      );
    }
    current = parent;
  }
}

export function loadSchemaValidators(schemaDirInput?: string): SchemaValidators {
  const schemaDir = schemaDirInput !== undefined ? resolve(schemaDirInput) : findSchemaDir();
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const validators: Partial<Record<ValidationKind, ValidateFunction>> = {};
  for (const kind of VALIDATION_KINDS) {
    const file = join(schemaDir, SCHEMA_FILES[kind]);
    let schema: unknown;
    try {
      schema = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new CliError(
        [makeCliDiagnostic('UI_CLI_IO', `Cannot load schema '${file}': ${message}`, { file })],
        2,
      );
    }
    validators[kind] = ajv.compile(schema as object);
  }
  return createSchemaValidators(validators, schemaDir);
}
