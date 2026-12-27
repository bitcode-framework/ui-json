import { validateDocument } from '../../../src/validation/document-validation.ts';
import { validateManifest as validateComponentManifest } from '../../../src/components/manifest.ts';
import { validateRouter } from '../../../src/router/validate.ts';
import { validateProfile, resolveProfileManifest } from '../../../src/profile/manifest.ts';
import { validateManifest as validateConformanceManifest, validateFixtureWrapper } from '../../../src/conformance/validate.ts';
import {
  coreDiagnosticToCli,
  isPlainObject,
  makeCliDiagnostic,
} from './diagnostics.ts';
import type { CliDiagnostic } from './diagnostics.ts';
import { VALIDATION_KINDS } from './schema-core.ts';
import type { SchemaValidators, ValidationKind } from './schema-core.ts';

export interface KindInference {
  kind: ValidationKind | null;
  candidates: ValidationKind[];
}

/** Deterministic kind inference from the decoded document shape. */
export function inferKind(value: unknown): KindInference {
  if (!isPlainObject(value)) return { kind: null, candidates: [] };
  const candidates: ValidationKind[] = [];
  if (Object.hasOwn(value, 'root')) {
    candidates.push(Object.hasOwn(value, 'profile') ? 'render-plan' : 'ui-json');
  }
  if (Object.hasOwn(value, 'suites') || Object.hasOwn(value, 'cases')) candidates.push('conformance');
  if (Object.hasOwn(value, 'tier')) candidates.push('manifest');
  if (Object.hasOwn(value, 'capabilities')) candidates.push('profile');
  if (Object.hasOwn(value, 'routes')) candidates.push('router');
  if (Object.hasOwn(value, 'computed') || Object.hasOwn(value, 'handlers')) candidates.push('logic');
  if (candidates.length === 1) return { kind: candidates[0] ?? null, candidates };
  return { kind: null, candidates };
}

export function layer2Diagnostics(
  kind: ValidationKind,
  value: unknown,
  options: { profile?: string; file?: string },
): CliDiagnostic[] {
  const fileOption = options.file !== undefined ? { file: options.file } : {};
  const out: CliDiagnostic[] = [];
  const pushCore = (items: readonly Parameters<typeof coreDiagnosticToCli>[0][]): void => {
    for (const item of items) out.push(coreDiagnosticToCli(item, fileOption));
  };
  switch (kind) {
    case 'ui-json': {
      if (options.profile !== undefined) {
        const resolved = resolveProfileManifest(options.profile);
        pushCore(resolved.diagnostics);
      }
      pushCore(validateDocument(value, options.profile !== undefined ? { profile: options.profile } : {}));
      return out;
    }
    case 'logic': {
      const synthetic = { name: 'module', logic: value, root: { type: 'ui/text', props: { textKey: 'x' } } };
      const diagnostics = validateDocument(synthetic, { logicModule: true }).filter(
        (item) => !item.code.startsWith('UI_') || item.code.startsWith('UI_DATASOURCE'),
      );
      pushCore(diagnostics);
      return out;
    }
    case 'manifest': {
      pushCore(validateComponentManifest(value));
      return out;
    }
    case 'router': {
      pushCore(validateRouter(value));
      return out;
    }
    case 'profile': {
      pushCore(validateProfile(value));
      return out;
    }
    case 'render-plan': {
      return out;
    }
    case 'conformance': {
      if (isPlainObject(value) && Object.hasOwn(value, 'suites')) {
        for (const message of validateConformanceManifest(value)) {
          out.push(makeCliDiagnostic('UI_SCHEMA_INVALID', message, fileOption));
        }
      } else {
        const suite = isPlainObject(value) && typeof value.suite === 'string' ? value.suite : 'expressions';
        for (const message of validateFixtureWrapper(options.file ?? '<input>', value, suite)) {
          out.push(makeCliDiagnostic('UI_SCHEMA_INVALID', message, fileOption));
        }
      }
      return out;
    }
  }
}

export interface ValidateFileResult {
  file: string;
  kind: ValidationKind | null;
  diagnostics: CliDiagnostic[];
}

export function validateDecodedValue(
  value: unknown,
  options: {
    kind?: ValidationKind;
    profile?: string;
    file?: string;
    validators: SchemaValidators;
  },
): ValidateFileResult {
  const file = options.file ?? '<input>';
  let kind = options.kind;
  if (kind === undefined) {
    const inferred = inferKind(value);
    if (inferred.kind === null) {
      const detail =
        inferred.candidates.length > 1
          ? `ambiguous document shape (candidates: ${inferred.candidates.join(', ')})`
          : 'document shape does not match any known kind';
      return {
        file,
        kind: null,
        diagnostics: [
          makeCliDiagnostic(
            'UI_CLI_KIND_UNKNOWN',
            `Cannot infer document kind: ${detail}; pass --kind <${VALIDATION_KINDS.join('|')}>.`,
            { file },
          ),
        ],
      };
    }
    kind = inferred.kind;
  }
  const schemaDiagnostics = options.validators.validate(kind, value);
  const layer2 = layer2Diagnostics(kind, value, { profile: options.profile, file });
  const diagnostics: CliDiagnostic[] = [];
  const seen = new Set<string>();
  for (const diagnostic of [...schemaDiagnostics, ...layer2]) {
    const key = `${diagnostic.code}|${diagnostic.path ?? ''}|${diagnostic.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    diagnostics.push(diagnostic);
  }
  return { file, kind, diagnostics };
}
