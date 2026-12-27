import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { encodeJson } from '../../codec-jsonc/src/index.ts';
import { cloneJsonValue } from './canonicalize.ts';
import { defineOwn } from './objects.ts';
import {
  hasErrors,
  isPlainObject,
  makeCliDiagnostic,
  usageError,
} from './diagnostics.ts';
import type { CliDiagnostic } from './diagnostics.ts';
import { decodeFileText, syntaxFromExtension } from './syntax.ts';
import type { AuthoringSyntax } from './syntax.ts';
import { loadWorkspace } from './workspace.ts';

const COMPONENT_TYPE_RE = /^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)+$/;

export const MIGRATE_CHANGE_CODES = [
  'UI_MIGRATE_BLOCKS_TO_ROOT',
  'UI_MIGRATE_BLOCK_ID_TO_ID',
  'UI_MIGRATE_BLOCK_ID_TO_TYPE',
  'UI_MIGRATE_COMPONENT_REF_TO_TYPE',
  'UI_MIGRATE_SLOT_TO_DOLLAR_SLOT',
  'UI_MIGRATE_VISIBLE_TO_IF',
  'UI_MIGRATE_REPEAT_TO_FOR',
  'UI_MIGRATE_CONTROL_TYPE_TO_IF',
  'UI_MIGRATE_CONTROL_TYPE_TO_FOR',
  'UI_MIGRATE_CONTROL_TYPE_TO_SLOT',
  'UI_MIGRATE_AMBIGUOUS_BLOCKS_ROOT',
  'UI_MIGRATE_AMBIGUOUS_BLOCKS_SHAPE',
  'UI_MIGRATE_AMBIGUOUS_EMPTY_BLOCKS',
  'UI_MIGRATE_AMBIGUOUS_FRAGMENT',
  'UI_MIGRATE_AMBIGUOUS_UI_IF',
  'UI_MIGRATE_AMBIGUOUS_UI_FOR',
  'UI_MIGRATE_AMBIGUOUS_UI_SLOT',
  'UI_MIGRATE_AMBIGUOUS_ACTIONS',
  'UI_MIGRATE_AMBIGUOUS_NODE_FIELD',
  'UI_MIGRATE_AMBIGUOUS_NODE_VARIANT',
  'UI_MIGRATE_AMBIGUOUS_COMPONENT_REF',
  'UI_MIGRATE_AMBIGUOUS_REPEAT',
  'UI_MIGRATE_AMBIGUOUS_CLOSE_OVERLAY',
  'UI_MIGRATE_AMBIGUOUS_CONDITIONAL_ACTION',
  'UI_MIGRATE_AMBIGUOUS_SHAPE',
] as const;

export interface MigrateOptions {
  from: string;
  to: string;
  write?: boolean;
  files: string[];
}

export interface MigrateDocumentResult {
  value: unknown;
  diagnostics: CliDiagnostic[];
  changed: boolean;
  ambiguous: number;
}

export interface MigrateFileResult {
  file: string;
  changed: boolean;
  ambiguous: number;
  output?: string;
  diagnostics: CliDiagnostic[];
}

export interface MigrateRunResult {
  results: MigrateFileResult[];
  diagnostics: CliDiagnostic[];
  outputs: string[];
  exitCode: number;
}

interface MigrateContext {
  diagnostics: CliDiagnostic[];
  changed: boolean;
}

function record(
  ctx: MigrateContext,
  code: string,
  severity: 'info' | 'error',
  path: string,
  message: string,
  oldValue: unknown,
  newValue: unknown,
): void {
  ctx.changed = true;
  ctx.diagnostics.push(
    makeCliDiagnostic(code, message, {
      severity,
      path,
      old: oldValue,
      new: newValue,
    }),
  );
}

function normalizeBlockId(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  const candidate = value.replace(/\./g, '/');
  return COMPONENT_TYPE_RE.test(candidate) ? candidate : null;
}

function normalizeComponentRef(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  let candidate = value;
  const moduleSplit = candidate.indexOf('::');
  if (moduleSplit !== -1) {
    const moduleName = candidate.slice(0, moduleSplit);
    const rest = candidate.slice(moduleSplit + 2);
    candidate = `${moduleName}/${rest}`;
  }
  candidate = candidate.replace(/^components@/, '').replace(/^components\//, '');
  const nestedMarker = '/components/';
  const nestedIndex = candidate.indexOf(nestedMarker);
  if (nestedIndex !== -1) {
    candidate = `${candidate.slice(0, nestedIndex)}/${candidate.slice(nestedIndex + nestedMarker.length)}`;
  }
  candidate = candidate.replace(/\./g, '/').replace(/^\/+|\/+$/g, '');
  return COMPONENT_TYPE_RE.test(candidate) ? candidate : null;
}

function isNodeRecord(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value);
}

function migrateNodeOrList(value: unknown, path: string, ctx: MigrateContext): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => migrateNodeOrList(item, `${path}[${index}]`, ctx));
  }
  if (!isNodeRecord(value)) return cloneJsonValue(value);
  return migrateNode(value, path, ctx);
}

function migrateIfNode(
  node: Record<string, unknown>,
  path: string,
  ctx: MigrateContext,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type') continue;
    if (key === 'then' || key === 'else') defineOwn(out, key, migrateNodeOrList(value, `${path}.${key}`, ctx));
    else if (key === 'elif' && Array.isArray(value)) {
      out.elif = value.map((branch, index) => {
        if (!isPlainObject(branch)) return cloneJsonValue(branch);
        const branchOut: Record<string, unknown> = {};
        for (const [branchKey, branchValue] of Object.entries(branch)) {
          if (branchKey === 'then') {
            branchOut.then = migrateNodeOrList(branchValue, `${path}.elif[${index}].then`, ctx);
          } else {
            defineOwn(branchOut, branchKey, cloneJsonValue(branchValue));
          }
        }
        return branchOut;
      });
    } else defineOwn(out, key, cloneJsonValue(value));
  }
  record(
    ctx,
    'UI_MIGRATE_CONTROL_TYPE_TO_IF',
    'info',
    `${path}.type`,
    "Rewrote control node 'type: \"$if\"' to the v1 `$if` control node (removed `type`).",
    '$if',
    'control node $if',
  );
  return out;
}

function migrateForNode(
  node: Record<string, unknown>,
  path: string,
  ctx: MigrateContext,
): Record<string, unknown> {
  let forSpec: unknown;
  let emptyValue: unknown;
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type') continue;
    if (key === '$for') forSpec = cloneJsonValue(value);
    else if (key === 'items' || key === 'as' || key === 'index' || key === 'key' || key === 'where') {
      if (isPlainObject(forSpec)) forSpec = { ...forSpec, [key]: cloneJsonValue(value) };
      else if (forSpec === undefined) forSpec = { [key]: cloneJsonValue(value) };
      else defineOwn(extras, key, cloneJsonValue(value));
    } else if (key === 'children') {
      extras.children = migrateNodeOrList(value, `${path}.children`, ctx);
    } else if (key === 'then') {
      if (!Object.hasOwn(extras, 'children')) {
        extras.children = migrateNodeOrList(value, `${path}.then`, ctx);
      }
    } else if (key === 'empty') {
      emptyValue = migrateNodeOrList(value, `${path}.empty`, ctx);
    } else {
      defineOwn(extras, key, cloneJsonValue(value));
    }
  }
  if (forSpec === undefined || !Object.hasOwn(extras, 'children')) {
    record(
      ctx,
      'UI_MIGRATE_AMBIGUOUS_UI_FOR',
      'error',
      path,
      'Cannot mechanically rewrite `type: "$for"` without both a `$for`/`items` spec and `children`.',
      '$for',
      null,
    );
    return cloneJsonValue(node) as Record<string, unknown>;
  }
  const out: Record<string, unknown> = { $for: forSpec };
  for (const [key, value] of Object.entries(extras)) {
    if (key === 'children') continue;
    defineOwn(out, key, value);
  }
  out.children = extras.children;
  if (emptyValue !== undefined) out.empty = emptyValue;
  record(
    ctx,
    'UI_MIGRATE_CONTROL_TYPE_TO_FOR',
    'info',
    `${path}.type`,
    'Rewrote control node `type: "$for"` to the v1 `$for` control node (removed `type`).',
    '$for',
    'control node $for',
  );
  return out;
}

function migrateSlotTypeNode(
  node: Record<string, unknown>,
  path: string,
  ctx: MigrateContext,
): Record<string, unknown> {
  const rawName = Object.hasOwn(node, 'slot') ? node.slot : node.name;
  if (typeof rawName !== 'string' || rawName.length === 0) {
    record(
      ctx,
      'UI_MIGRATE_AMBIGUOUS_UI_SLOT',
      'error',
      path,
      'Cannot mechanically rewrite `type: "$slot"` without a string `slot` or `name` field.',
      '$slot',
      null,
    );
    return cloneJsonValue(node) as Record<string, unknown>;
  }
  record(
    ctx,
    'UI_MIGRATE_CONTROL_TYPE_TO_SLOT',
    'info',
    `${path}.type`,
    `Rewrote control node \`type: "$slot"\` to \`{ "$slot": "${rawName}" }\`.`,
    '$slot',
    { $slot: rawName },
  );
  return { $slot: rawName };
}

function walkNodeSlots(value: unknown, path: string, ctx: MigrateContext): unknown {
  if (!isPlainObject(value)) return cloneJsonValue(value);
  const out: Record<string, unknown> = {};
  for (const [slotName, slotValue] of Object.entries(value)) {
    defineOwn(out, slotName, migrateNodeOrList(slotValue, `${path}.${slotName}`, ctx));
  }
  return out;
}

function migrateActions(value: unknown, path: string, ctx: MigrateContext): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => migrateActions(item, `${path}[${index}]`, ctx));
  }
  if (!isPlainObject(value)) return cloneJsonValue(value);
  if (
    Object.hasOwn(value, 'if') &&
    Object.hasOwn(value, 'then') &&
    typeof value.type === 'string' &&
    !Object.hasOwn(value, '$if')
  ) {
    record(
      ctx,
      'UI_MIGRATE_AMBIGUOUS_CONDITIONAL_ACTION',
      'error',
      `${path}.type`,
      'Conditional action objects carrying `type` were removed in v1; rewrite to `{ "if": ..., "then": ... }` manually.',
      value.type,
      null,
    );
  }
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === 'then' || key === 'else' || key === 'elif') defineOwn(out, key, migrateActions(child, `${path}.${key}`, ctx));
    else defineOwn(out, key, cloneJsonValue(child));
  }
  return out;
}

function migrateNode(
  node: Record<string, unknown>,
  path: string,
  ctx: MigrateContext,
): Record<string, unknown> {
  if (node.type === '$if') {
    if (!Object.hasOwn(node, '$if')) {
      record(
        ctx,
        'UI_MIGRATE_AMBIGUOUS_UI_IF',
        'error',
        `${path}.type`,
        'Control node `type: "$if"` is missing the `$if` expression.',
        '$if',
        null,
      );
      return cloneJsonValue(node) as Record<string, unknown>;
    }
    return migrateIfNode(node, path, ctx);
  }
  if (node.type === '$for') {
    return migrateForNode(node, path, ctx);
  }
  if (node.type === '$slot') {
    return migrateSlotTypeNode(node, path, ctx);
  }

  const base: Record<string, unknown> = {};
  let visibleValue: unknown;
  let hasVisible = false;
  let repeatValue: unknown;
  let hasRepeat = false;
  let blockIdValue: unknown;
  let hasBlockId = false;
  let componentRefValue: unknown;
  let hasComponentRef = false;
  let slotOutletValue: unknown;
  let hasSlotOutlet = false;

  for (const [key, value] of Object.entries(node)) {
    switch (key) {
      case 'blockId':
        hasBlockId = true;
        blockIdValue = value;
        break;
      case 'componentRef':
        hasComponentRef = true;
        componentRefValue = value;
        break;
      case 'slot':
        hasSlotOutlet = true;
        slotOutletValue = value;
        break;
      case 'visible':
        hasVisible = true;
        visibleValue = value;
        break;
      case 'repeat':
        hasRepeat = true;
        repeatValue = value;
        break;
      case 'actions':
        record(
          ctx,
          'UI_MIGRATE_AMBIGUOUS_ACTIONS',
          'error',
          `${path}.actions`,
          'Node-level `actions` was removed in v1; map each entry to `events.<trigger>` (action list) manually.',
          value,
          null,
        );
        base.actions = cloneJsonValue(value);
        break;
      case 'inputs':
      case 'bindings':
      case 'if':
      case 'for':
      case 'else':
        record(
          ctx,
          'UI_MIGRATE_AMBIGUOUS_NODE_FIELD',
          'error',
          `${path}.${key}`,
          `Node-level \`${key}\` was removed in v1 and cannot be migrated mechanically.`,
          value,
          null,
        );
        defineOwn(base, key, cloneJsonValue(value));
        break;
      case 'children':
        base.children = migrateNodeOrList(value, `${path}.children`, ctx);
        break;
      case 'slots':
        base.slots = walkNodeSlots(value, `${path}.slots`, ctx);
        break;
      case 'events':
        base.events = migrateActions(value, `${path}.events`, ctx);
        break;
      case 'type':
        base.type = cloneJsonValue(value);
        break;
      default:
        defineOwn(base, key, cloneJsonValue(value));
        break;
    }
  }

  const variantCount = [hasBlockId, hasComponentRef, hasSlotOutlet].filter(Boolean).length;
  if (variantCount > 1) {
    record(
      ctx,
      'UI_MIGRATE_AMBIGUOUS_NODE_VARIANT',
      'error',
      path,
      'Node declares more than one of `blockId`/`componentRef`/`slot`; v1 nodes have exactly one `type`.',
      {
        ...(hasBlockId ? { blockId: blockIdValue } : {}),
        ...(hasComponentRef ? { componentRef: componentRefValue } : {}),
        ...(hasSlotOutlet ? { slot: slotOutletValue } : {}),
      },
      null,
    );
  } else if (hasBlockId) {
    const mappedType = normalizeBlockId(blockIdValue);
    if (mappedType === null) {
      record(
        ctx,
        'UI_MIGRATE_AMBIGUOUS_COMPONENT_REF',
        'error',
        `${path}.blockId`,
        'Cannot normalize `blockId` into a v1 component type.',
        blockIdValue,
        null,
      );
    } else {
      record(
        ctx,
        'UI_MIGRATE_BLOCK_ID_TO_ID',
        'info',
        `${path}.blockId`,
        'Mapped `blockId` to `id`.',
        blockIdValue,
        blockIdValue,
      );
      record(
        ctx,
        'UI_MIGRATE_BLOCK_ID_TO_TYPE',
        'info',
        `${path}.blockId`,
        `Mapped catalog block id to component type '${mappedType}'.`,
        blockIdValue,
        mappedType,
      );
      if (!Object.hasOwn(base, 'type')) base.type = mappedType;
      if (!Object.hasOwn(base, 'id')) base.id = cloneJsonValue(blockIdValue);
    }
  } else if (hasComponentRef) {
    const mappedType = normalizeComponentRef(componentRefValue);
    if (mappedType === null) {
      record(
        ctx,
        'UI_MIGRATE_AMBIGUOUS_COMPONENT_REF',
        'error',
        `${path}.componentRef`,
        'Cannot normalize `componentRef` into a v1 component type.',
        componentRefValue,
        null,
      );
    } else {
      record(
        ctx,
        'UI_MIGRATE_COMPONENT_REF_TO_TYPE',
        'info',
        `${path}.componentRef`,
        `Mapped \`componentRef\` to \`type\` '${mappedType}'.`,
        componentRefValue,
        mappedType,
      );
      base.type = mappedType;
    }
  } else if (hasSlotOutlet) {
    if (typeof slotOutletValue === 'string' && slotOutletValue.length > 0 && !Object.hasOwn(base, 'type')) {
      record(
        ctx,
        'UI_MIGRATE_SLOT_TO_DOLLAR_SLOT',
        'info',
        `${path}.slot`,
        `Mapped legacy slot outlet \`slot\` to \`$slot\` '${slotOutletValue}'.`,
        slotOutletValue,
        { $slot: slotOutletValue },
      );
      base.$slot = slotOutletValue;
    } else {
      record(
        ctx,
        'UI_MIGRATE_AMBIGUOUS_NODE_VARIANT',
        'error',
        `${path}.slot`,
        'Cannot map legacy `slot` outlet without a non-empty string name.',
        slotOutletValue,
        null,
      );
      base.slot = cloneJsonValue(slotOutletValue);
    }
  }

  let result: Record<string, unknown> = base;
  if (hasRepeat) {
    if (isPlainObject(repeatValue)) {
      const forSpec: Record<string, unknown> = {};
      let emptyValue: unknown;
      let hasEmpty = false;
      for (const [key, value] of Object.entries(repeatValue)) {
        if (key === 'empty') {
          hasEmpty = true;
          emptyValue = value;
        } else {
          defineOwn(forSpec, key, cloneJsonValue(value));
        }
      }
      const forNode: Record<string, unknown> = {
        $for: forSpec,
        children: [result],
      };
      if (hasEmpty) {
        forNode.empty = migrateNodeOrList(emptyValue, `${path}.repeat.empty`, ctx);
      }
      record(
        ctx,
        'UI_MIGRATE_REPEAT_TO_FOR',
        'info',
        `${path}.repeat`,
        'Wrapped node in a v1 `$for` control node.',
        repeatValue,
        forNode.$for,
      );
      result = forNode;
    } else if (typeof repeatValue === 'string' || Array.isArray(repeatValue)) {
      const forNode: Record<string, unknown> = {
        $for: cloneJsonValue(repeatValue),
        children: [result],
      };
      record(
        ctx,
        'UI_MIGRATE_REPEAT_TO_FOR',
        'info',
        `${path}.repeat`,
        'Wrapped node in a v1 `$for` control node.',
        repeatValue,
        forNode.$for,
      );
      result = forNode;
    } else {
      record(
        ctx,
        'UI_MIGRATE_AMBIGUOUS_REPEAT',
        'error',
        `${path}.repeat`,
        'Cannot mechanically rewrite `repeat`; expected an object or expression.',
        repeatValue,
        null,
      );
    }
  }

  if (hasVisible) {
    const ifNode: Record<string, unknown> = {
      $if: cloneJsonValue(visibleValue),
      then: result,
    };
    record(
      ctx,
      'UI_MIGRATE_VISIBLE_TO_IF',
      'info',
      `${path}.visible`,
      'Wrapped node in a v1 `$if` control node.',
      visibleValue,
      { $if: cloneJsonValue(visibleValue) },
    );
    result = ifNode;
  }

  return result;
}

function scanAmbiguousMarkers(value: unknown, path: string, ctx: MigrateContext): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanAmbiguousMarkers(item, `${path}[${index}]`, ctx));
    return;
  }
  if (!isPlainObject(value)) return;
  const base = path.length > 0 ? path : '';
  const at = (key: string): string => (base.length > 0 ? `${base}.${key}` : key);
  if (Object.hasOwn(value, '$fragment')) {
    record(
      ctx,
      'UI_MIGRATE_AMBIGUOUS_FRAGMENT',
      'error',
      at('$fragment'),
      '`$fragment` authoring was removed in v1; use a node array or control node manually.',
      value.$fragment,
      null,
    );
  }
  if (value.type === 'ui/if') {
    record(
      ctx,
      'UI_MIGRATE_AMBIGUOUS_UI_IF',
      'error',
      at('type'),
      '`ui/if` was removed in v1; rewrite to `{ "$if": ..., "then": ... }` manually.',
      'ui/if',
      null,
    );
  }
  if (value.type === 'ui/for') {
    record(
      ctx,
      'UI_MIGRATE_AMBIGUOUS_UI_FOR',
      'error',
      at('type'),
      '`ui/for` was removed in v1; rewrite to `{ "$for": ..., "children": ... }` manually.',
      'ui/for',
      null,
    );
  }
  if (value.type === 'closeOverlay') {
    record(
      ctx,
      'UI_MIGRATE_AMBIGUOUS_CLOSE_OVERLAY',
      'error',
      at('type'),
      '`closeOverlay` was removed in v1; use the controlled overlay manager / `navigate` effect manually.',
      'closeOverlay',
      null,
    );
  }
  for (const key of Object.keys(value)) {
    if (key === 'closeOverlay' || key === 'overlayId') {
      record(
        ctx,
        'UI_MIGRATE_AMBIGUOUS_CLOSE_OVERLAY',
        'error',
        at(key),
        `\`${key}\` was removed in v1; rewrite with the controlled overlay manager manually.`,
        value[key],
        null,
      );
    }
    scanAmbiguousMarkers(value[key], at(key), ctx);
  }
}

function migrateTopLevel(value: unknown, ctx: MigrateContext): unknown {
  if (!isPlainObject(value)) {
    record(
      ctx,
      'UI_MIGRATE_AMBIGUOUS_SHAPE',
      'error',
      '',
      'Root document must be a JSON object.',
      value,
      null,
    );
    return cloneJsonValue(value);
  }
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) defineOwn(out, key, cloneJsonValue(child));

  if (Object.hasOwn(out, 'blocks')) {
    if (Object.hasOwn(out, 'root')) {
      record(
        ctx,
        'UI_MIGRATE_AMBIGUOUS_BLOCKS_ROOT',
        'error',
        'blocks',
        'Document declares both `blocks` and `root`; remove one manually before migrating.',
        out.blocks,
        out.root,
      );
    } else {
      const blocks = out.blocks;
      if (Array.isArray(blocks)) {
        if (blocks.length === 0) {
          record(
            ctx,
            'UI_MIGRATE_AMBIGUOUS_EMPTY_BLOCKS',
            'error',
            'blocks',
            'Cannot infer `root` from an empty `blocks` array.',
            blocks,
            null,
          );
        } else {
          const migrated = blocks.map((item, index) => migrateNodeOrList(item, `blocks[${index}]`, ctx));
          const root = migrated.length === 1 ? migrated[0] : migrated;
          record(
            ctx,
            'UI_MIGRATE_BLOCKS_TO_ROOT',
            'info',
            'blocks',
            migrated.length === 1
              ? 'Renamed `blocks` to `root` (single block -> object).'
              : `Renamed \`blocks\` to \`root\` (${migrated.length} blocks -> array).`,
            blocks,
            root,
          );
          delete out.blocks;
          out.root = root;
        }
      } else {
        record(
          ctx,
          'UI_MIGRATE_AMBIGUOUS_BLOCKS_SHAPE',
          'error',
          'blocks',
          '`blocks` must be an array of block nodes to migrate mechanically.',
          blocks,
          null,
        );
      }
    }
  } else if (Object.hasOwn(out, 'root')) {
    out.root = migrateNodeOrList(out.root, 'root', ctx);
  }

  if (isPlainObject(out.slots)) {
    const slots: Record<string, unknown> = {};
    for (const [slotName, slotDef] of Object.entries(out.slots)) {
      if (isPlainObject(slotDef) && Object.hasOwn(slotDef, 'fallback')) {
        const slotOut: Record<string, unknown> = {};
        for (const [slotKey, slotValue] of Object.entries(slotDef)) {
          if (slotKey === 'fallback') {
            slotOut.fallback = migrateNodeOrList(slotValue, `slots.${slotName}.fallback`, ctx);
          } else {
            defineOwn(slotOut, slotKey, cloneJsonValue(slotValue));
          }
        }
        defineOwn(slots, slotName, slotOut);
      } else {
        defineOwn(slots, slotName, cloneJsonValue(slotDef));
      }
    }
    out.slots = slots;
  }

  scanAmbiguousMarkers(out, '', ctx);
  return out;
}

/** Deterministically migrates a pre-release v0 ui-json document to the v1 document surface. */
export function migrateDocument(value: unknown): MigrateDocumentResult {
  const ctx: MigrateContext = { diagnostics: [], changed: false };
  const migrated = migrateTopLevel(value, ctx);
  const ambiguous = ctx.diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length;
  return { value: migrated, diagnostics: ctx.diagnostics, changed: ctx.changed, ambiguous };
}

export function runMigrate(options: MigrateOptions): MigrateRunResult {
  if (options.files.length === 0) {
    throw usageError('UI_CLI_USAGE', 'migrate requires at least one file argument.');
  }
  if (options.to !== 'v1') {
    throw usageError(
      'UI_EDITION_UNSUPPORTED',
      `Unsupported target edition '${options.to}'; only 'v1' is supported.`,
    );
  }
  if (options.from !== 'v0' && options.from !== 'v1') {
    throw usageError(
      'UI_EDITION_UNSUPPORTED',
      `Unsupported source edition '${options.from}'; supported editions: v0, v1.`,
    );
  }
  loadWorkspace({});

  const results: MigrateFileResult[] = [];
  const all: CliDiagnostic[] = [];
  const outputs: string[] = [];
  const pendingWrites: Array<{ file: string; output: string }> = [];

  for (const file of options.files) {
    const absolute = resolve(file);
    let text: string;
    try {
      text = readFileSync(absolute, 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const diagnostic = makeCliDiagnostic('UI_CLI_IO', `Cannot read file: ${message}`, { file });
      results.push({ file, changed: false, ambiguous: 1, diagnostics: [diagnostic] });
      all.push(diagnostic);
      continue;
    }
    const syntax: AuthoringSyntax = syntaxFromExtension(file) ?? 'json';
    const decoded = decodeFileText(text, syntax, file);
    if (decoded.diagnostics.length > 0) {
      results.push({ file, changed: false, ambiguous: 1, diagnostics: decoded.diagnostics });
      all.push(...decoded.diagnostics);
      continue;
    }
    if (options.from === 'v1') {
      const output = encodeJson(decoded.value);
      results.push({ file, changed: output !== text, ambiguous: 0, output, diagnostics: [] });
      if (options.write === true) pendingWrites.push({ file: absolute, output });
      else outputs.push(output);
      continue;
    }
    const migrated = migrateDocument(decoded.value);
    const diagnostics = migrated.diagnostics.map((diagnostic) => ({ ...diagnostic, file }));
    let output: string;
    try {
      output = encodeJson(migrated.value);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const diagnostic = makeCliDiagnostic('CODEC_JSON_INVALID', message, { file });
      results.push({ file, changed: false, ambiguous: migrated.ambiguous, diagnostics: [...diagnostics, diagnostic] });
      all.push(...diagnostics, diagnostic);
      continue;
    }
    results.push({ file, changed: migrated.changed, ambiguous: migrated.ambiguous, output, diagnostics });
    all.push(...diagnostics);
    if (options.write === true) pendingWrites.push({ file: absolute, output });
    else outputs.push(output);
  }

  const anyAmbiguous = hasErrors(all);
  if (options.write === true && !anyAmbiguous) {
    for (const pending of pendingWrites) {
      try {
        writeFileSync(pending.file, pending.output, 'utf8');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const diagnostic = makeCliDiagnostic('UI_CLI_IO', `Cannot write file: ${message}`, { file: pending.file });
        results.push({ file: pending.file, changed: false, ambiguous: 1, diagnostics: [diagnostic] });
        all.push(diagnostic);
      }
    }
  }

  return {
    results,
    diagnostics: all,
    outputs,
    exitCode: hasErrors(all) ? 1 : 0,
  };
}
