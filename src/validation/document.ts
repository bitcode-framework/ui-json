import { OPERATOR_SPECS } from '../expressions/operators.ts';
import type { Diagnostic } from '../expressions/errors.ts';
import {
  type JsonRecord,
  diagnosticSeverity,
  diagnosticSource,
  hasForbiddenSegment,
  isPlainLiteralObject,
  isPlainObject,
  isWrapper,
  parsePathRoot,
  secondSegment,
} from './common.ts';

const SCOPE_ROOTS = ['values', 'meta', 'data', 'services', 'permissions', 'args'];
const RESERVED_NAMES = new Set<string>([
  ...SCOPE_ROOTS,
  '$self',
  '$parent',
  '$root',
  '$index',
  'math',
  'string',
  'array',
  'date',
  'format',
  'validate',
  'types',
  'i18n',
  'object',
]);
const RESERVED_ARGS = new Set(['event', 'value', 'result', 'route']);
const META_RESERVED = new Set(['mode', 'locale', 'dir', 'errors', 'touched', 'pending', 'data']);
const STYLE_COLOR_TOKEN_PROPERTIES = new Set(['color', 'backgroundColor', 'borderColor']);
const STYLE_SPACE_TOKEN_PROPERTIES = new Set([
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'paddingX',
  'paddingY',
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'marginX',
  'marginY',
  'gap',
  'rowGap',
  'columnGap',
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
  'borderWidth',
]);
const STYLE_RADIUS_TOKEN_PROPERTIES = new Set(['borderRadius']);
const STYLE_FONT_TOKEN_PROPERTIES = new Set(['fontFamily']);
const EXPR_KINDS = new Set(['literal', 'path', 'op', 'call', 'if']);
const OPERATOR_ARITY = new Map<string, readonly [number, number | null]>(
  OPERATOR_SPECS.map((spec) => [spec.op, [spec.minArgs, spec.maxArgs] as const]),
);
const BUILTIN_NAMESPACES = new Set([
  'math',
  'string',
  'array',
  'date',
  'format',
  'validate',
  'types',
  'i18n',
  'object',
]);

export const DEFAULT_TOKENS: ReadonlySet<string> = new Set([
  'color.background',
  'color.foreground',
  'color.primary',
  'color.card',
  'color.destructive',
  'color.accent',
  'color.border',
  'space.0',
  'space.1',
  'space.2',
  'space.3',
  'space.4',
  'space.5',
  'space.6',
  'space.8',
  'space.10',
  'space.12',
  'radius.none',
  'radius.sm',
  'radius.md',
  'radius.lg',
  'radius.full',
  'font.sans',
  'font.serif',
  'font.mono',
]);

interface BuiltinInfo {
  events: string[];
  props: Record<string, { bindable?: boolean }>;
  commands: Record<string, { params?: Record<string, string> }>;
}

const BUILTIN_INFO: Record<string, BuiltinInfo> = {
  'ui/text': { events: [], props: {}, commands: {} },
  'ui/heading': { events: [], props: {}, commands: {} },
  'ui/alert': { events: [], props: {}, commands: {} },
  'ui/badge': { events: [], props: {}, commands: {} },
  'ui/card': { events: [], props: {}, commands: {} },
  'ui/spinner': { events: [], props: {}, commands: {} },
  'ui/raw-html': { events: [], props: { html: { bindable: false } }, commands: {} },
  'ui/form': { events: ['submit'], props: {}, commands: {} },
  'ui/button': {
    events: ['press'],
    props: {},
    commands: { focus: { params: {} }, blur: { params: {} } },
  },
  'ui/input-text': {
    events: ['change'],
    props: {
      name: { bindable: false },
      value: { bindable: true },
      disabled: { bindable: true },
      readOnly: { bindable: true },
      required: { bindable: true },
    },
    commands: { focus: {}, blur: {}, reset: {}, validate: {} },
  },
  'ui/input-number': {
    events: ['change'],
    props: {
      name: { bindable: false },
      value: { bindable: true },
      disabled: { bindable: true },
      readOnly: { bindable: true },
      required: { bindable: true },
    },
    commands: { focus: {}, blur: {}, reset: {}, validate: {} },
  },
  'ui/input-boolean': {
    events: ['change'],
    props: {
      name: { bindable: false },
      value: { bindable: true },
      disabled: { bindable: true },
      readOnly: { bindable: true },
      required: { bindable: true },
    },
    commands: { focus: {}, blur: {}, reset: {}, validate: {} },
  },
  'ui/textarea': {
    events: ['change'],
    props: {
      name: { bindable: false },
      value: { bindable: true },
      disabled: { bindable: true },
      readOnly: { bindable: true },
      required: { bindable: true },
    },
    commands: { focus: {}, blur: {}, reset: {}, validate: {} },
  },
  'ui/select': {
    events: ['change'],
    props: {
      name: { bindable: false },
      value: { bindable: true },
      disabled: { bindable: true },
      readOnly: { bindable: true },
      required: { bindable: true },
    },
    commands: { focus: {}, blur: {}, reset: {}, validate: {} },
  },
  'ui/dialog': {
    events: ['close'],
    props: { open: { bindable: true } },
    commands: { focus: {}, close: {} },
  },
};

interface ManifestInfo {
  events: string[] | null;
  props: JsonRecord;
  commands: Record<string, { params: string[] }> | null;
  profiles: string[] | null;
  raw: JsonRecord;
}

function styleTokenNamespaces(prop: string): string[] {
  if (STYLE_COLOR_TOKEN_PROPERTIES.has(prop)) return ['color'];
  if (STYLE_SPACE_TOKEN_PROPERTIES.has(prop)) return ['space'];
  if (STYLE_RADIUS_TOKEN_PROPERTIES.has(prop)) return ['radius'];
  if (STYLE_FONT_TOKEN_PROPERTIES.has(prop)) return ['font'];
  return [];
}

function tokenNamespace(token: string): string {
  const dot = token.indexOf('.');
  return dot === -1 ? '' : token.slice(0, dot);
}

function normalizeManifestInfo(manifest: unknown): ManifestInfo | null {
  if (!isPlainObject(manifest)) return null;
  const events = Array.isArray(manifest.events)
    ? manifest.events.filter((item): item is string => typeof item === 'string')
    : isPlainObject(manifest.events)
      ? Object.keys(manifest.events)
      : null;
  const props = isPlainObject(manifest.props) ? manifest.props : {};
  let commands: Record<string, { params: string[] }> | null = null;
  if (isPlainObject(manifest.commands)) {
    commands = {};
    for (const [name, decl] of Object.entries(manifest.commands)) {
      const params = isPlainObject(decl) && isPlainObject(decl.params) ? Object.keys(decl.params) : [];
      commands[name] = { params };
    }
  } else if (Array.isArray(manifest.commands)) {
    commands = {};
    for (const name of manifest.commands) {
      if (typeof name === 'string') commands[name] = { params: [] };
    }
  }
  return {
    events,
    props,
    commands,
    profiles: Array.isArray(manifest.profiles)
      ? manifest.profiles.filter((item): item is string => typeof item === 'string')
      : null,
    raw: manifest,
  };
}

function paramsOf(decl: unknown): string[] {
  if (isPlainObject(decl) && Array.isArray(decl.params)) {
    return decl.params.filter((item): item is string => typeof item === 'string');
  }
  return [];
}

export interface ValidateDocumentOptions {
  manifest?: unknown;
  modules?: Record<string, unknown>;
  manifests?: Record<string, unknown>;
  documents?: Record<string, unknown>;
  tokens?: readonly string[] | ReadonlySet<string>;
}

export function validateDocument(
  doc: unknown,
  options: ValidateDocumentOptions = {},
): Diagnostic[] {
  const findings: Diagnostic[] = [];
  const seen = new Set<string>();
  const add = (code: string, path?: string, message?: string): void => {
    const key = `${code}|${path ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    const diagnostic: Diagnostic = {
      code,
      message: message ?? `ui-json diagnostic ${code}.`,
      severity: diagnosticSeverity(code),
      source: diagnosticSource(code),
    };
    if (path !== undefined) diagnostic.path = path;
    findings.push(diagnostic);
  };

  if (!isPlainObject(doc)) return findings;

  const { manifest = null, modules = {}, manifests = {}, documents = {}, tokens = null } = options;
  void documents;
  const tokenSet = tokens === null ? DEFAULT_TOKENS : tokens instanceof Set ? tokens : new Set(tokens);
  const profileCaps =
    isPlainObject(manifest) && isPlainObject(manifest.capabilities) ? manifest.capabilities : null;
  const profileId =
    isPlainObject(manifest) && typeof manifest.profile === 'string' ? manifest.profile : null;
  const styleCaps = profileCaps !== null && isPlainObject(profileCaps.styles) ? profileCaps.styles : null;
  const styleStates =
    styleCaps !== null && Array.isArray(styleCaps.states)
      ? new Set(styleCaps.states.filter((item): item is string => typeof item === 'string'))
      : null;
  const styleBreakpoints =
    styleCaps !== null && Array.isArray(styleCaps.breakpoints)
      ? new Set(styleCaps.breakpoints.filter((item): item is string => typeof item === 'string'))
      : null;
  const styleReactiveAllowed = styleCaps === null || styleCaps.reactive !== false;

  const docInputs = isPlainObject(doc.inputs) ? doc.inputs : {};
  const docSlots = isPlainObject(doc.slots) ? doc.slots : {};
  const docDataSources = isPlainObject(doc.dataSources) ? doc.dataSources : {};
  const uses = isPlainObject(doc.uses) ? doc.uses : {};
  const aliasNames = new Set(Object.keys(uses));

  const aliasModules = new Map<
    string,
    { module: JsonRecord | null; computed: JsonRecord; handlers: JsonRecord }
  >();
  for (const [alias, entry] of Object.entries(uses)) {
    const rawPath = isPlainObject(entry) && typeof entry.path === 'string' ? entry.path : '';
    const localPath = rawPath.replace(/^[a-z][a-zA-Z0-9_-]*::/, '').replace(/^logic@/, '');
    const mod = modules[localPath] ?? modules[rawPath];
    const modRecord = isPlainObject(mod) ? mod : null;
    aliasModules.set(alias, {
      module: modRecord,
      computed: modRecord !== null && isPlainObject(modRecord.computed) ? modRecord.computed : {},
      handlers: modRecord !== null && isPlainObject(modRecord.handlers) ? modRecord.handlers : {},
    });
  }

  let compositeDocManifest: JsonRecord | null = null;
  for (const candidate of Object.values(manifests)) {
    if (!isPlainObject(candidate) || candidate.tier !== 'composite') continue;
    if (typeof candidate.type !== 'string') continue;
    const nameSegment = candidate.type.split('/').pop();
    if (nameSegment === doc.name) {
      compositeDocManifest = candidate;
      break;
    }
  }

  const manifestInfoCache = new Map<string, ManifestInfo | null>();
  const infoForType = (type: string): ManifestInfo | null => {
    if (manifestInfoCache.has(type)) return manifestInfoCache.get(type) ?? null;
    let info: ManifestInfo | null = null;
    if (Object.hasOwn(BUILTIN_INFO, type)) {
      const builtin = BUILTIN_INFO[type];
      info = normalizeManifestInfo({
        events: builtin.events,
        props: builtin.props,
        commands: builtin.commands,
      });
    } else if (Object.hasOwn(manifests, type)) {
      info = normalizeManifestInfo(manifests[type]);
    }
    manifestInfoCache.set(type, info);
    return info;
  };

  const inline = isPlainObject(doc.logic) ? doc.logic : {};
  const computed =
    isPlainObject(inline.computed) && Object.keys(inline.computed).length > 0 ? inline.computed : {};
  const handlers =
    isPlainObject(inline.handlers) && Object.keys(inline.handlers).length > 0 ? inline.handlers : {};
  const computedNames = new Set(Object.keys(computed));
  const handlerNames = new Set(Object.keys(handlers));
  const logicNames = new Set([...computedNames, ...handlerNames]);

  const addLogicName = (name: string, kind: 'computed' | 'handler', p: string): void => {
    const other = kind === 'computed' ? handlerNames : computedNames;
    if (other.has(name) && p.endsWith(`.${name}`)) add('LOGIC_NAME_DUPLICATE', `logic.${name}`);
    if (RESERVED_NAMES.has(name) || aliasNames.has(name)) add('LOGIC_NAME_SHADOWED', p);
  };
  for (const name of computedNames) addLogicName(name, 'computed', `logic.computed.${name}`);
  for (const name of handlerNames) addLogicName(name, 'handler', `logic.handlers.${name}`);

  const checkExprAst = (expr: unknown, p: string): void => {
    if (!isPlainObject(expr) || typeof expr.kind !== 'string' || !EXPR_KINDS.has(expr.kind)) return;
    if (expr.kind === 'op') {
      if (typeof expr.op !== 'string' || !OPERATOR_ARITY.has(expr.op)) {
        add('EXPR_OP_ARITY', p);
      } else if (Array.isArray(expr.args)) {
        const [min, max] = OPERATOR_ARITY.get(expr.op) ?? [0, null];
        if (expr.args.length < min || (max !== null && expr.args.length > max)) {
          add('EXPR_OP_ARITY', p);
        }
      }
      if (Array.isArray(expr.args)) {
        expr.args.forEach((arg, index) => checkExprAst(arg, `${p}.args[${index}]`));
      }
      return;
    }
    if (expr.kind === 'if') {
      checkExprAst(expr.test, `${p}.test`);
      checkExprAst(expr.then, `${p}.then`);
      checkExprAst(expr.else, `${p}.else`);
      return;
    }
    if (expr.kind !== 'call') return;
    if (Array.isArray(expr.args)) {
      expr.args.forEach((arg, index) => checkExprAst(arg, `${p}.args[${index}]`));
    }
    if (typeof expr.fn !== 'string') return;
    const argc = Array.isArray(expr.args) ? expr.args.length : 0;
    const dot = expr.fn.indexOf('.');
    if (dot === -1) {
      if (computedNames.has(expr.fn)) {
        const decl = computed[expr.fn];
        const params = isPlainObject(decl) && Array.isArray(decl.params) ? decl.params.length : 0;
        if (argc !== params) add('LOGIC_ARITY_MISMATCH', p);
      } else if (handlerNames.has(expr.fn)) {
        add('LOGIC_REF_KIND_MISMATCH', p);
      }
      return;
    }
    const alias = expr.fn.slice(0, dot);
    const rest = expr.fn.slice(dot + 1);
    if (BUILTIN_NAMESPACES.has(alias) || !aliasNames.has(alias)) return;
    if (rest.includes('.')) {
      add('LOGIC_REF_UNRESOLVED', p);
      return;
    }
    const aliasInfo = aliasModules.get(alias);
    if (!aliasInfo || !aliasInfo.module) {
      add('LOGIC_REF_UNRESOLVED', p);
      return;
    }
    if (Object.hasOwn(aliasInfo.handlers, rest)) {
      add('LOGIC_REF_KIND_MISMATCH', p);
      return;
    }
    const decl = aliasInfo.computed[rest];
    if (!isPlainObject(decl)) {
      add('LOGIC_REF_UNRESOLVED', p);
      return;
    }
    const params = Array.isArray(decl.params) ? decl.params.length : 0;
    if (argc !== params) add('LOGIC_ARITY_MISMATCH', p);
  };

  const checkExprTyped = (value: unknown, p: string): void => {
    if (isPlainObject(value) && typeof value.kind === 'string' && EXPR_KINDS.has(value.kind)) {
      checkExprAst(value, p);
    }
  };

  const resolveHandlerRef = (ref: unknown, p: string): { params: string[] } | null => {
    if (typeof ref !== 'string') return null;
    const dot = ref.indexOf('.');
    if (dot === -1) {
      if (handlerNames.has(ref)) return { params: paramsOf(handlers[ref]) };
      if (computedNames.has(ref)) {
        add('LOGIC_REF_KIND_MISMATCH', p);
        return null;
      }
      add('LOGIC_REF_UNRESOLVED', p);
      return null;
    }
    const alias = ref.slice(0, dot);
    const name = ref.slice(dot + 1);
    if (!aliasNames.has(alias)) {
      add('LOGIC_REF_UNRESOLVED', p);
      return null;
    }
    if (name.includes('.')) {
      add('LOGIC_REF_UNRESOLVED', p);
      return null;
    }
    const aliasInfo = aliasModules.get(alias);
    if (!aliasInfo || !aliasInfo.module) {
      add('LOGIC_REF_UNRESOLVED', p);
      return null;
    }
    if (Object.hasOwn(aliasInfo.computed, name)) {
      add('LOGIC_REF_KIND_MISMATCH', p);
      return null;
    }
    const decl = aliasInfo.handlers[name];
    if (!isPlainObject(decl)) {
      add('LOGIC_REF_UNRESOLVED', p);
      return null;
    }
    return { params: paramsOf(decl) };
  };

  const checkInputArity = (params: string[], input: unknown, p: string, code: string): void => {
    if (input === undefined) return;
    if (params.length === 0) {
      add(code, p);
      return;
    }
    if (params.length > 1) {
      if (!isPlainLiteralObject(input)) {
        add(code, p);
        return;
      }
      const keys = Object.keys(input);
      const expected = new Set(params);
      if (keys.length !== expected.size || keys.some((key) => !expected.has(key))) {
        add(code, p);
      }
    }
  };

  const collectValueWrappers = (value: unknown, p: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => collectValueWrappers(item, `${p}[${index}]`));
      return;
    }
    if (!isPlainObject(value)) return;
    if (Object.hasOwn(value, '$expr')) {
      checkExprTyped(value.$expr, p);
      return;
    }
    if (Object.hasOwn(value, '$bind')) return;
    if (Object.hasOwn(value, '$literal')) return;
    for (const [key, child] of Object.entries(value)) {
      collectValueWrappers(child, `${p}.${key}`);
    }
  };

  const nodeIdMap = new Map<string, { type: string; path: string }>();
  const idOccurrences = new Map<string, number>();

  const effectListPaths = (effects: unknown, p: string): void => {
    if (!Array.isArray(effects)) return;
    effects.forEach((effect, index) => checkEffect(effect, `${p}[${index}]`));
  };

  const checkActionDescriptor = (action: JsonRecord, p: string): void => {
    const type = action.type;
    if (profileCaps !== null && Array.isArray(profileCaps.actions)) {
      const actions = profileCaps.actions.filter((item): item is string => typeof item === 'string');
      if (type === 'command') {
        if (!actions.includes('command')) add('PROFILE_COMMAND_UNSUPPORTED', `${p}.type`);
      } else if (typeof type === 'string' && !actions.includes(type)) {
        add('PROFILE_ACTION_UNSUPPORTED', `${p}.type`);
      }
    }
    switch (type) {
      case 'operation':
        collectValueWrappers(action.input, `${p}.input`);
        break;
      case 'model':
        collectValueWrappers(action.id, `${p}.id`);
        collectValueWrappers(action.payload, `${p}.payload`);
        break;
      case 'url':
        collectValueWrappers(action.headers, `${p}.headers`);
        collectValueWrappers(action.body, `${p}.body`);
        break;
      case 'local':
        effectListPaths(action.effects, `${p}.effects`);
        break;
      case 'handler':
        collectValueWrappers(action.input, `${p}.input`);
        break;
      case 'ref': {
        const resolved = resolveHandlerRef(action.ref, `${p}.ref`);
        collectValueWrappers(action.input, `${p}.input`);
        if (resolved) {
          checkInputArity(resolved.params, action.input, `${p}.input`, 'LOGIC_ARITY_MISMATCH');
        }
        break;
      }
      case 'command': {
        collectValueWrappers(action.input, `${p}.input`);
        collectValueWrappers(action.itemKey, `${p}.itemKey`);
        const target = action.target;
        const targetInfo = typeof target === 'string' ? nodeIdMap.get(target) : undefined;
        if (targetInfo === undefined) {
          add('UI_COMMAND_TARGET_UNKNOWN', `${p}.target`);
          break;
        }
        const info = infoForType(targetInfo.type);
        if (info !== null && info.commands !== null) {
          const decl = info.commands[typeof action.command === 'string' ? action.command : ''];
          if (decl === undefined) add('UI_COMMAND_UNKNOWN', `${p}.command`);
          else checkInputArity(decl.params, action.input, `${p}.input`, 'UI_COMMAND_INPUT_INVALID');
        }
        break;
      }
      default:
        break;
    }
    effectListPaths(action.onSuccess, `${p}.onSuccess`);
    effectListPaths(action.onError, `${p}.onError`);
  };

  const checkActionItem = (item: unknown, p: string): void => {
    if (Array.isArray(item)) {
      item.forEach((entry, index) => checkActionItem(entry, `${p}[${index}]`));
      return;
    }
    if (!isPlainObject(item)) return;
    if (typeof item.type === 'string') {
      checkActionDescriptor(item, p);
      return;
    }
    if (Object.hasOwn(item, 'if')) {
      checkExprTyped(item.if, `${p}.if`);
      checkActionItem(item.then, `${p}.then`);
      if (Array.isArray(item.elif)) {
        item.elif.forEach((branch, index) => {
          if (!isPlainObject(branch)) return;
          checkExprTyped(branch.when, `${p}.elif[${index}].when`);
          checkActionItem(branch.then, `${p}.elif[${index}].then`);
        });
      }
      if (Object.hasOwn(item, 'else')) checkActionItem(item.else, `${p}.else`);
    }
  };

  const checkEffect = (effect: unknown, p: string): void => {
    if (!isPlainObject(effect)) return;
    const type = effect.type;
    if (profileCaps !== null && Array.isArray(profileCaps.effects) && !profileCaps.effects.includes(type)) {
      add('PROFILE_EFFECT_UNSUPPORTED', `${p}.type`);
    }
    switch (type) {
      case 'setValue': {
        const root = parsePathRoot(effect.path);
        if (root !== 'values') add('UI_EFFECT_PATH_ROOT_INVALID', `${p}.path`);
        if (typeof effect.path === 'string' && hasForbiddenSegment(effect.path)) {
          add('UI_EFFECT_PATH_ROOT_INVALID', `${p}.path`);
        }
        collectValueWrappers(effect.value, `${p}.value`);
        break;
      }
      case 'setMeta': {
        const root = parsePathRoot(effect.path);
        if (root !== 'meta') add('UI_EFFECT_PATH_ROOT_INVALID', `${p}.path`);
        const segment = secondSegment(effect.path);
        if (root === 'meta' && segment !== null && META_RESERVED.has(segment)) {
          add('UI_META_RESERVED_WRITE', `${p}.path`);
        }
        collectValueWrappers(effect.meta, `${p}.meta`);
        break;
      }
      case 'setError':
        collectValueWrappers(effect.error, `${p}.error`);
        break;
      case 'refreshDataSource':
      case 'invalidateKey':
        if (typeof effect.key === 'string' && !Object.hasOwn(docDataSources, effect.key)) {
          add('UI_DATASOURCE_UNKNOWN', `${p}.key`);
        }
        break;
      case 'toast':
        if (effect.messageKey !== undefined) {
          if (typeof effect.messageKey !== 'string') add('UI_I18N_KEY_NOT_LITERAL', `${p}.messageKey`);
          if (isPlainObject(effect.messageParams)) {
            for (const [key, value] of Object.entries(effect.messageParams)) {
              collectValueWrappers(value, `${p}.messageParams.${key}`);
            }
          }
        } else {
          collectValueWrappers(effect.message, `${p}.message`);
        }
        break;
      case 'navigate':
        if (isPlainObject(effect.params)) {
          for (const [key, value] of Object.entries(effect.params)) {
            collectValueWrappers(value, `${p}.params.${key}`);
          }
        }
        if (isPlainObject(effect.query)) {
          for (const [key, value] of Object.entries(effect.query)) {
            collectValueWrappers(value, `${p}.query.${key}`);
          }
        }
        break;
      case 'emit':
        if (
          compositeDocManifest !== null &&
          isPlainObject(compositeDocManifest.events) &&
          typeof effect.event === 'string' &&
          !Object.hasOwn(compositeDocManifest.events, effect.event)
        ) {
          add('UI_EVENT_UNDECLARED', `${p}.event`);
        }
        collectValueWrappers(effect.payload, `${p}.payload`);
        break;
      default:
        break;
    }
  };

  const checkStyle = (style: unknown, p: string): void => {
    if (!isPlainObject(style)) return;
    const checkLayer = (layer: unknown, base: string): void => {
      if (!isPlainObject(layer)) return;
      for (const [prop, value] of Object.entries(layer)) {
        if (prop === 'states' || prop === 'breakpoints') {
          if (isPlainObject(value)) {
            for (const [name, nested] of Object.entries(value)) {
              if (profileCaps !== null) {
                const supported =
                  prop === 'states'
                    ? styleStates !== null && styleStates.has(name)
                    : styleBreakpoints !== null && styleBreakpoints.has(name);
                if (!supported) add('PROFILE_STYLE_UNSUPPORTED', `${base}.${prop}.${name}`);
              }
              checkLayer(nested, `${base}.${prop}.${name}`);
            }
          }
          continue;
        }
        if (profileCaps !== null && profileId === 'react-native' && prop === 'visibility') {
          add('PROFILE_STYLE_UNSUPPORTED', `${base}.${prop}`);
        }
        if (!isPlainObject(value)) continue;
        if (Object.hasOwn(value, '$token')) {
          if (typeof value.$token !== 'string' || !tokenSet.has(value.$token)) {
            add('STYLE_TOKEN_UNKNOWN', `${base}.${prop}`);
          } else if (!styleTokenNamespaces(prop).includes(tokenNamespace(value.$token))) {
            add('STYLE_VALUE_INVALID', `${base}.${prop}`);
          }
        } else if (Object.hasOwn(value, '$expr')) {
          if (profileCaps !== null && !styleReactiveAllowed) {
            add('PROFILE_STYLE_UNSUPPORTED', `${base}.${prop}.$expr`);
          }
          checkExprTyped(value.$expr, `${base}.${prop}.$expr`);
        }
      }
    };
    checkLayer(style, p);
  };

  const checkI18nProps = (props: unknown, p: string): void => {
    if (!isPlainObject(props)) return;
    for (const key of Object.keys(props)) {
      if (key.endsWith('Key')) {
        if (typeof props[key] !== 'string') add('UI_I18N_KEY_NOT_LITERAL', `${p}.${key}`);
      }
      if (key.endsWith('Params')) {
        const baseKey = `${key.slice(0, -'Params'.length)}Key`;
        if (!Object.hasOwn(props, baseKey)) add('UI_I18N_PARAMS_WITHOUT_KEY', `${p}.${key}`);
      }
    }
  };

  const checkBind = (pathValue: unknown, p: string, type: string, prop: string): void => {
    if (typeof pathValue !== 'string') return;
    const root = parsePathRoot(pathValue);
    if (root !== 'values' && root !== 'args') {
      add('UI_BIND_INVALID', p);
      return;
    }
    if (hasForbiddenSegment(pathValue)) {
      add('UI_BIND_INVALID', p);
      return;
    }
    if (root === 'args') {
      const inputName = secondSegment(pathValue);
      if (inputName === null || !Object.hasOwn(docInputs, inputName)) {
        add('UI_BIND_INVALID', p);
        return;
      }
      const inputDecl = docInputs[inputName];
      if (!isPlainObject(inputDecl) || inputDecl.bindable !== true) {
        add('UI_BIND_NOT_BINDABLE', p);
      }
    }
    const info = infoForType(type);
    if (info !== null && info.props && Object.keys(info.props).length > 0) {
      const decl = info.props[prop];
      if (!isPlainObject(decl) || decl.bindable !== true) add('UI_BIND_NOT_BINDABLE', p);
    }
  };

  const checkLogicExport = (
    _name: string,
    decl: unknown,
    kind: 'computed' | 'handler',
    p: string,
  ): void => {
    if (!isPlainObject(decl)) return;
    const params = paramsOf(decl);
    const localNames = new Set<string>();
    const declareName = (local: string, locPath: string): void => {
      if (localNames.has(local)) {
        add('LOGIC_NAME_DUPLICATE', locPath);
      } else if (RESERVED_NAMES.has(local) || aliasNames.has(local) || RESERVED_ARGS.has(local)) {
        add('LOGIC_NAME_SHADOWED', locPath);
      }
      localNames.add(local);
    };
    for (const param of params) {
      if (localNames.has(param)) add('LOGIC_NAME_DUPLICATE', `${p}.params`);
      if (RESERVED_NAMES.has(param) || aliasNames.has(param) || RESERVED_ARGS.has(param)) {
        add('LOGIC_NAME_SHADOWED', `${p}.params`);
      }
      localNames.add(param);
    }
    if (kind === 'computed' && Object.hasOwn(decl, 'expr')) {
      checkExprTyped(decl.expr, `${p}.expr`);
    }
    const walkSteps = (steps: unknown, base: string): void => {
      if (Array.isArray(steps)) steps.forEach((step, index) => walkStep(step, `${base}[${index}]`));
      else if (isPlainObject(steps)) walkStep(steps, base);
    };
    const walkStep = (step: unknown, sp: string): void => {
      if (!isPlainObject(step)) return;
      if (Object.hasOwn(step, 'callAction')) {
        if (kind === 'computed') add('LOGIC_CALLACTION_ACTION_INVALID', `${sp}.callAction`);
        const action = step.callAction;
        if (isPlainObject(action)) {
          if (action.type === 'ref') {
            const resolved = resolveHandlerRef(action.ref, `${sp}.callAction.ref`);
            collectValueWrappers(action.input, `${sp}.callAction.input`);
            if (resolved !== null) {
              checkInputArity(
                resolved.params,
                action.input,
                `${sp}.callAction.input`,
                'LOGIC_ARITY_MISMATCH',
              );
            }
          } else if (action.type === 'operation') {
            collectValueWrappers(action.input, `${sp}.callAction.input`);
          } else if (action.type === 'local') {
            effectListPaths(action.effects, `${sp}.callAction.effects`);
          }
        }
        if (typeof step.result === 'string') declareName(step.result, `${sp}.result`);
        return;
      }
      if (Object.hasOwn(step, 'if')) {
        checkExprTyped(step.if, `${sp}.if`);
        walkSteps(step.then, `${sp}.then`);
        if (Array.isArray(step.elif)) {
          step.elif.forEach((branch, index) => {
            if (!isPlainObject(branch)) return;
            checkExprTyped(branch.when, `${sp}.elif[${index}].when`);
            walkSteps(branch.then, `${sp}.elif[${index}].then`);
          });
        }
        if (Object.hasOwn(step, 'else')) walkSteps(step.else, `${sp}.else`);
        return;
      }
      if (Object.hasOwn(step, 'let')) {
        if (typeof step.let === 'string') declareName(step.let, `${sp}.let`);
        if (Object.hasOwn(step, 'expr')) checkExprTyped(step.expr, `${sp}.expr`);
        return;
      }
      if (Object.hasOwn(step, 'return')) collectValueWrappers(step.return, `${sp}.return`);
    };
    if (Array.isArray(decl.steps)) walkSteps(decl.steps, `${p}.steps`);
  };

  for (const [name, decl] of Object.entries(computed)) {
    checkLogicExport(name, decl, 'computed', `logic.computed.${name}`);
  }
  for (const [name, decl] of Object.entries(handlers)) {
    checkLogicExport(name, decl, 'handler', `logic.handlers.${name}`);
  }

  const checkProps = (node: JsonRecord, p: string): void => {
    if (!isPlainObject(node.props)) return;
    checkI18nProps(node.props, `${p}.props`);
    for (const [prop, value] of Object.entries(node.props)) {
      if (isPlainObject(value) && Object.hasOwn(value, '$bind')) {
        checkBind(value.$bind, `${p}.props.${prop}.$bind`, String(node.type), prop);
      } else {
        collectValueWrappers(value, `${p}.props.${prop}`);
      }
    }
  };

  interface WalkContext {
    inFor: boolean;
    forNames: Set<string>;
  }

  const walkNode = (node: unknown, p: string, ctx: WalkContext): void => {
    if (Array.isArray(node)) {
      node.forEach((child, index) => walkNode(child, `${p}[${index}]`, ctx));
      return;
    }
    if (!isPlainObject(node)) return;
    if (typeof node.type === 'string') {
      const type = node.type;
      if (typeof node.id === 'string') {
        const count = (idOccurrences.get(node.id) ?? 0) + 1;
        idOccurrences.set(node.id, count);
        if (count > 1) add('UI_ID_DUPLICATE', `${p}.id`);
        if (!nodeIdMap.has(node.id)) nodeIdMap.set(node.id, { type, path: p });
      }
      if (type === 'ui/raw-html') {
        if (profileCaps !== null && profileCaps.rawHtml !== true) {
          add('PROFILE_RAWHTML_UNSUPPORTED', `${p}.type`);
        }
        const rawProps = isPlainObject(node.props) ? node.props : {};
        const rawSources = ['html', 'asset', 'src'].filter((key) => Object.hasOwn(rawProps, key));
        if (rawSources.length !== 1) add('UI_RAWHTML_SOURCE_INVALID', `${p}.props`);
        for (const key of ['asset', 'src']) {
          if (Object.hasOwn(rawProps, key) && typeof rawProps[key] !== 'string') {
            add('UI_RAWHTML_SOURCE_INVALID', `${p}.props.${key}`);
          }
        }
      }
      const info = infoForType(type);
      if (info !== null && info.events !== null && isPlainObject(node.events)) {
        for (const trigger of Object.keys(node.events)) {
          if (!info.events.includes(trigger)) add('UI_EVENT_UNKNOWN', `${p}.events.${trigger}`);
        }
      }
      checkProps(node, p);
      if (isPlainObject(node.events)) {
        for (const [trigger, item] of Object.entries(node.events)) {
          checkActionItem(item, `${p}.events.${trigger}`);
        }
      }
      if (node.style !== undefined) checkStyle(node.style, `${p}.style`);
      if (node.children !== undefined) walkNode(node.children, `${p}.children`, ctx);
      if (isPlainObject(node.slots)) {
        for (const [slotName, content] of Object.entries(node.slots)) {
          walkNode(content, `${p}.slots.${slotName}`, ctx);
        }
      }
      return;
    }
    if (Object.hasOwn(node, '$slot')) {
      if (Object.hasOwn(docSlots, String(node.$slot)) && ctx.inFor) {
        const decl = docSlots[String(node.$slot)];
        const accept = isPlainObject(decl) && isPlainObject(decl.accept) ? decl.accept : null;
        const args = isPlainObject(node.args) ? node.args : {};
        const accepted =
          accept !== null &&
          Object.entries(accept).every(
            ([name, rule]) =>
              !isPlainObject(rule) || rule.required !== true || Object.hasOwn(args, name),
          );
        if (!accepted) add('UI_SLOT_REPEAT_FORBIDDEN', `${p}.$slot`);
      } else if (ctx.inFor) {
        add('UI_SLOT_REPEAT_FORBIDDEN', `${p}.$slot`);
      }
      if (typeof node.$slot === 'string' && !Object.hasOwn(docSlots, node.$slot)) {
        add('UI_SLOT_UNDECLARED', `${p}.$slot`);
      }
      return;
    }
    if (Object.hasOwn(node, '$if')) {
      checkExprTyped(node.$if, `${p}.$if`);
      walkNode(node.then, `${p}.then`, ctx);
      if (Array.isArray(node.elif)) {
        node.elif.forEach((branch, index) => {
          if (!isPlainObject(branch)) return;
          checkExprTyped(branch.when, `${p}.elif[${index}].when`);
          walkNode(branch.then, `${p}.elif[${index}].then`, ctx);
        });
      }
      if (Object.hasOwn(node, 'else')) walkNode(node.else, `${p}.else`, ctx);
      return;
    }
    if (Object.hasOwn(node, '$for')) {
      const spec = isPlainObject(node.$for) ? node.$for : { items: node.$for };
      const asName = typeof spec.as === 'string' ? spec.as : 'item';
      const indexName = typeof spec.index === 'string' ? spec.index : 'index';
      checkExprTyped(spec.items, `${p}.$for.items`);
      if (Object.hasOwn(spec, 'key')) checkExprTyped(spec.key, `${p}.$for.key`);
      if (Object.hasOwn(spec, 'where')) checkExprTyped(spec.where, `${p}.$for.where`);
      const shadows = (name: string): boolean =>
        RESERVED_NAMES.has(name) ||
        RESERVED_ARGS.has(name) ||
        Object.hasOwn(docInputs, name) ||
        aliasNames.has(name) ||
        logicNames.has(name) ||
        ctx.forNames.has(name);
      if (shadows(asName)) add('UI_FOR_NAME_SHADOWED', `${p}.$for.as`);
      if (shadows(indexName)) add('UI_FOR_NAME_SHADOWED', `${p}.$for.index`);
      const nextForNames = new Set(ctx.forNames);
      nextForNames.add(asName);
      nextForNames.add(indexName);
      walkNode(node.children, `${p}.children`, { inFor: true, forNames: nextForNames });
      if (Object.hasOwn(node, 'empty')) walkNode(node.empty, `${p}.empty`, ctx);
    }
  };

  for (const [key, value] of Object.entries(docSlots)) {
    if (isPlainObject(value) && value.fallback !== undefined) {
      walkNode(value.fallback, `slots.${key}.fallback`, { inFor: false, forNames: new Set() });
    }
  }
  if (isPlainObject(doc.state)) {
    const walkState = (value: unknown, p: string): void => {
      if (Array.isArray(value)) {
        value.forEach((entry, index) => walkState(entry, `${p}[${index}]`));
        return;
      }
      if (!isPlainObject(value)) return;
      if (Object.hasOwn(value, '$expr')) {
        checkExprTyped(value.$expr, p);
        return;
      }
      for (const [key, child] of Object.entries(value)) walkState(child, `${p}.${key}`);
    };
    for (const [key, value] of Object.entries(doc.state)) walkState(value, `state.${key}`);
  }
  for (const [key, source] of Object.entries(docDataSources)) {
    if (!isPlainObject(source)) continue;
    if (isPlainObject(source.params)) {
      for (const [param, value] of Object.entries(source.params)) {
        collectValueWrappers(value, `dataSources.${key}.params.${param}`);
      }
    }
    checkExprTyped(source.when, `dataSources.${key}.when`);
    effectListPaths(source.onSuccess, `dataSources.${key}.onSuccess`);
    effectListPaths(source.onError, `dataSources.${key}.onError`);
  }
  const collectIds = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(collectIds);
      return;
    }
    if (!isPlainObject(value)) return;
    if (typeof value.type === 'string' && typeof value.id === 'string' && !nodeIdMap.has(value.id)) {
      nodeIdMap.set(value.id, { type: value.type, path: 'pre' });
    }
    for (const child of Object.values(value)) collectIds(child);
  };
  collectIds(doc.root);
  walkNode(doc.root, 'root', { inFor: false, forNames: new Set() });

  void isWrapper;
  return findings;
}

export function analyzeDocument(
  doc: unknown,
  options: ValidateDocumentOptions = {},
): Array<{ code: string; path?: string }> {
  return validateDocument(doc, options).map((item) => {
    const out: { code: string; path?: string } = { code: item.code };
    if (item.path !== undefined) out.path = item.path;
    return out;
  });
}

export function analyzeModule(
  module: unknown,
  options: ValidateDocumentOptions = {},
): Array<{ code: string; path?: string }> {
  const doc = { name: 'module', logic: module, root: { type: 'ui/text', props: { textKey: 'x' } } };
  return analyzeDocument(doc, options).filter(
    (item) => !item.code.startsWith('UI_') || item.code.startsWith('UI_DATASOURCE'),
  );
}
