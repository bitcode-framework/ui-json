// Test-only semantic checker for ui-json v1 negative/positive examples.
// This is NOT a runtime validator and is never published as an API. It exists
// solely to prove that cross-file/semantic rules are checkable and that the
// negative examples marked "semantic" really require semantics (they are
// schema-valid on purpose).
//
// Implemented rules (subset of spec/diagnostics-v1.md):
//   EXPR_OP_ARITY, LOGIC_REF_UNRESOLVED, LOGIC_REF_KIND_MISMATCH,
//   LOGIC_NAME_SHADOWED, LOGIC_NAME_DUPLICATE, LOGIC_ARITY_MISMATCH,
//   LOGIC_CALLACTION_ACTION_INVALID, UI_NODE_VERSION_TARGET,
//   PROFILE_RAWHTML_UNSUPPORTED, PROFILE_BLOCK_UNSUPPORTED,
//   PROFILE_COMPONENT_UNSUPPORTED, PROFILE_ACTION_UNSUPPORTED,
//   PROFILE_LAYER_H_UNSUPPORTED, UI_SLOT_REPEAT_FORBIDDEN.

const SCOPE_RESERVED = new Set([
  'values',
  'meta',
  'data',
  'services',
  'permissions',
  'args',
  '$self',
  '$parent',
  '$root',
  '$index',
  'eval',
  'Function',
  'constructor',
  '__proto__',
  'prototype',
]);

const BUILTIN_NS = new Set(['math', 'string', 'array', 'date', 'format', 'validate']);
const EXPR_KINDS = new Set(['literal', 'path', 'op', 'call', 'if']);
const OPERATOR_ARITY = {
  eq: [2, 2],
  ne: [2, 2],
  gt: [2, 2],
  gte: [2, 2],
  lt: [2, 2],
  lte: [2, 2],
  and: [2, null],
  or: [2, null],
  not: [1, 1],
  add: [2, 2],
  sub: [2, 2],
  mul: [2, 2],
  div: [2, 2],
  sum: [1, null],
  count: [1, null],
  min: [1, null],
  max: [1, null],
  avg: [1, null],
  concat: [0, null],
  contains: [2, 2],
  startsWith: [2, 2],
  endsWith: [2, 2],
  isEmpty: [1, 1],
  isNotEmpty: [1, 1],
  coalesce: [2, null],
};

export function analyzeDocument(doc, { manifest = null, modules = {} } = {}) {
  const findings = [];
  const seen = new Set();
  const add = (code, p) => {
    const key = `${code}|${p ?? ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      findings.push({ code, path: p });
    }
  };

  const uses = doc && typeof doc.uses === 'object' && doc.uses ? doc.uses : {};
  const aliases = new Map();
  for (const [alias, entry] of Object.entries(uses)) {
    const rawPath = String(entry && entry.path ? entry.path : '');
    const localPath = rawPath.replace(/^[a-z][a-zA-Z0-9_-]*::/, '').replace(/^logic@/, '');
    const mod = modules[`logic/${localPath}`];
    aliases.set(alias, { mod, exports: mod && mod.exports ? mod.exports : null });
  }

  const inline = doc && typeof doc.logic === 'object' && doc.logic ? doc.logic : {};
  const computed = inline.computed && typeof inline.computed === 'object' ? inline.computed : {};
  const handlers = inline.handlers && typeof inline.handlers === 'object' ? inline.handlers : {};
  const computedNames = new Set(Object.keys(computed));
  const handlerNames = new Set(Object.keys(handlers));

  for (const n of computedNames) {
    if (handlerNames.has(n)) add('LOGIC_NAME_DUPLICATE', `logic.${n}`);
    if (aliases.has(n)) add('LOGIC_NAME_SHADOWED', `logic.computed.${n}`);
  }
  for (const n of handlerNames) {
    if (aliases.has(n)) add('LOGIC_NAME_SHADOWED', `logic.handlers.${n}`);
  }

  const checkLocals = (exp, base) => {
    const names = [];
    if (Array.isArray(exp.params)) {
      exp.params.forEach((p, i) => names.push([`${base}.params[${i}]`, p]));
    }
    const walkStmts = (stmts) => {
      if (!Array.isArray(stmts)) return;
      for (const st of stmts) {
        if (!st || typeof st !== 'object') continue;
        if (st.kind === 'let') names.push([`${base}.let.${st.name}`, st.name]);
        if (st.kind === 'callAction' && typeof st.result === 'string') {
          names.push([`${base}.callAction.${st.result}`, st.result]);
        }
        if (st.kind === 'if') {
          walkStmts(st.then);
          walkStmts(st.else);
        }
      }
    };
    walkStmts(exp.body);
    const localSeen = new Set();
    for (const [p, name] of names) {
      if (SCOPE_RESERVED.has(name)) add('LOGIC_NAME_SHADOWED', p);
      if (localSeen.has(name)) add('LOGIC_NAME_DUPLICATE', p);
      else localSeen.add(name);
    }
  };
  for (const [n, exp] of Object.entries(computed)) checkLocals(exp, `logic.computed.${n}`);
  for (const [n, exp] of Object.entries(handlers)) checkLocals(exp, `logic.handlers.${n}`);

  const resolveAliasExport = (alias, exportName, mode, p) => {
    const a = aliases.get(alias);
    if (!a) return;
    if (!a.exports) {
      add('LOGIC_REF_UNRESOLVED', p);
      return;
    }
    const exp = a.exports[exportName];
    if (!exp) {
      add('LOGIC_REF_UNRESOLVED', p);
      return;
    }
    if (mode === 'pure' && exp.kind !== 'pure') add('LOGIC_REF_KIND_MISMATCH', p);
    if (mode === 'handler' && exp.kind !== 'handler') add('LOGIC_REF_KIND_MISMATCH', p);
  };

  const checkExpr = (expr, p, ctx) => {
    if (!expr || typeof expr !== 'object' || Array.isArray(expr)) return;
    if (!EXPR_KINDS.has(expr.kind)) return;
    if (expr.kind === 'op') {
      if (typeof expr.op !== 'string' || !Object.hasOwn(OPERATOR_ARITY, expr.op)) {
        add('EXPR_OP_ARITY', p);
      } else if (Array.isArray(expr.args)) {
        const [min, max] = OPERATOR_ARITY[expr.op];
        if (expr.args.length < min || (max !== null && expr.args.length > max)) {
          add('EXPR_OP_ARITY', p);
        }
      }
    }
    if ((expr.kind === 'op' || expr.kind === 'call') && Array.isArray(expr.args)) {
      expr.args.forEach((a, i) => checkExpr(a, `${p}.args[${i}]`, ctx));
    } else if (expr.kind === 'if') {
      checkExpr(expr.test, `${p}.test`, ctx);
      checkExpr(expr.then, `${p}.then`, ctx);
      checkExpr(expr.else, `${p}.else`, ctx);
    }
    if (expr.kind !== 'call' || typeof expr.fn !== 'string') return;
    const argc = Array.isArray(expr.args) ? expr.args.length : 0;
    const dot = expr.fn.indexOf('.');
    if (dot === -1) {
      if (computedNames.has(expr.fn)) {
        const params = Array.isArray(computed[expr.fn].params) ? computed[expr.fn].params.length : 0;
        if (argc !== params) add('LOGIC_ARITY_MISMATCH', p);
      } else if (ctx === 'pure' && handlerNames.has(expr.fn)) {
        add('LOGIC_REF_KIND_MISMATCH', p);
      }
      return;
    }
    const first = expr.fn.slice(0, dot);
    const rest = expr.fn.slice(dot + 1);
    if (BUILTIN_NS.has(first) || !aliases.has(first)) return;
    if (rest.includes('.')) {
      add('LOGIC_REF_UNRESOLVED', p);
      return;
    }
    const a = aliases.get(first);
    if (a && a.exports && a.exports[rest] && a.exports[rest].kind === 'pure') {
      const params = Array.isArray(a.exports[rest].params) ? a.exports[rest].params.length : 0;
      if (argc !== params) add('LOGIC_ARITY_MISMATCH', p);
    }
    resolveAliasExport(first, rest, 'pure', p);
  };

  const checkValueOrExpr = (v, p) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && EXPR_KINDS.has(v.kind)) {
      checkExpr(v, p, 'pure');
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((item, i) => checkValueOrExpr(item, `${p}[${i}]`));
    } else if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v)) checkValueOrExpr(val, `${p}.${k}`);
    }
  };

  const checkEffects = (effects, p) => {
    if (!Array.isArray(effects)) return;
    effects.forEach((eff, i) => {
      if (!eff || typeof eff !== 'object') return;
      checkExpr(eff.value, `${p}[${i}].value`, 'pure');
      checkExpr(eff.error, `${p}[${i}].error`, 'pure');
    });
  };

  const checkAction = (action, p) => {
    if (!action || typeof action !== 'object') return;
    checkEffects(action.onSuccess, `${p}.onSuccess`);
    checkEffects(action.onError, `${p}.onError`);
    if (action.type === 'local') checkEffects(action.effects, `${p}.effects`);
    if (action.type === 'url') {
      checkValueOrExpr(action.body, `${p}.body`);
      checkValueOrExpr(action.headers, `${p}.headers`);
    }
    if (action.type === 'model') {
      checkExpr(action.id, `${p}.id`, 'pure');
      checkValueOrExpr(action.payload, `${p}.payload`);
    }
    if (action.type === 'operation' || action.type === 'ref') checkValueOrExpr(action.input, `${p}.input`);
    if (action.type === 'ref' && typeof action.ref === 'string') {
      const ref = action.ref;
      const dot = ref.indexOf('.');
      if (dot === -1) {
        if (!handlerNames.has(ref)) {
          add(computedNames.has(ref) ? 'LOGIC_REF_KIND_MISMATCH' : 'LOGIC_REF_UNRESOLVED', `${p}.ref`);
        }
      } else {
        const alias = ref.slice(0, dot);
        const exp = ref.slice(dot + 1);
        if (aliases.has(alias)) {
          if (exp.includes('.')) add('LOGIC_REF_UNRESOLVED', `${p}.ref`);
          else resolveAliasExport(alias, exp, 'handler', `${p}.ref`);
        }
      }
    }
  };

  const checkStmts = (stmts, p) => {
    if (!Array.isArray(stmts)) return;
    stmts.forEach((st, i) => {
      if (!st || typeof st !== 'object') return;
      const sp = `${p}[${i}]`;
      if (st.kind === 'let' || st.kind === 'return' || st.kind === 'expr') {
        checkExpr(st.value, `${sp}.value`, 'pure');
      } else if (st.kind === 'if') {
        checkExpr(st.test, `${sp}.test`, 'pure');
        checkStmts(st.then, `${sp}.then`);
        checkStmts(st.else, `${sp}.else`);
      } else if (st.kind === 'callAction') {
        const act = st.action;
        if (act && typeof act === 'object') {
          if (act.type !== 'operation' && act.type !== 'ref') {
            add('LOGIC_CALLACTION_ACTION_INVALID', `${sp}.action`);
          }
          checkAction(act, `${sp}.action`);
        }
        if (st.input !== undefined) checkValueOrExpr(st.input, `${sp}.input`);
      }
    });
  };

  for (const [n, exp] of Object.entries(computed)) {
    if (Array.isArray(exp.body)) checkStmts(exp.body, `logic.computed.${n}.body`);
  }
  for (const [n, exp] of Object.entries(handlers)) {
    if (Array.isArray(exp.body)) checkStmts(exp.body, `logic.handlers.${n}.body`);
  }

  let hasHandlerActions = false;
  const walkNode = (node, p) => {
    if (!node || typeof node !== 'object') return;
    if (node.version !== undefined && node.blockId === undefined) add('UI_NODE_VERSION_TARGET', `${p}.version`);
    if (node.slot !== undefined && node.repeat !== undefined) {
      add('UI_SLOT_REPEAT_FORBIDDEN', `${p}.repeat`);
    }
    checkExpr(node.visible, `${p}.visible`, 'pure');
    if (node.bindings && typeof node.bindings === 'object') {
      checkExpr(node.bindings.disabled, `${p}.bindings.disabled`, 'pure');
      checkExpr(node.bindings.readOnly, `${p}.bindings.readOnly`, 'pure');
      checkValueOrExpr(node.bindings.values, `${p}.bindings.values`);
      checkValueOrExpr(node.bindings.data, `${p}.bindings.data`);
    }
    if (node.repeat && typeof node.repeat === 'object') {
      checkExpr(node.repeat.items, `${p}.repeat.items`, 'pure');
      checkExpr(node.repeat.key, `${p}.repeat.key`, 'pure');
      if (Array.isArray(node.repeat.empty)) {
        node.repeat.empty.forEach((n, i) => walkNode(n, `${p}.repeat.empty[${i}]`));
      }
    }
    if (node.inputs && typeof node.inputs === 'object') {
      for (const [k, v] of Object.entries(node.inputs)) checkValueOrExpr(v, `${p}.inputs.${k}`);
    }
    if (node.actions && typeof node.actions === 'object') {
      for (const [trigger, act] of Object.entries(node.actions)) {
        if (act && (act.type === 'handler' || act.type === 'ref')) hasHandlerActions = true;
        checkAction(act, `${p}.actions.${trigger}`);
      }
    }
    if (Array.isArray(node.children)) node.children.forEach((c, i) => walkNode(c, `${p}.children[${i}]`));
    if (node.slots && typeof node.slots === 'object') {
      for (const [slotName, list] of Object.entries(node.slots)) {
        if (Array.isArray(list)) list.forEach((c, i) => walkNode(c, `${p}.slots.${slotName}[${i}]`));
      }
    }
  };
  const docBlocks = Array.isArray(doc && doc.blocks) ? doc.blocks : [];
  docBlocks.forEach((n, i) => walkNode(n, `blocks[${i}]`));

  if (manifest && typeof manifest === 'object') {
    const caps = manifest.capabilities || {};
    const blockSet = new Set(Array.isArray(caps.blocks) ? caps.blocks : []);
    const componentSet = new Set(Array.isArray(caps.components) ? caps.components : []);
    const actionSet = new Set(Array.isArray(caps.actions) ? caps.actions : []);
    const hasLayerH = Object.keys(handlers).length > 0 || hasHandlerActions;
    if (caps.layerH === false && hasLayerH) add('PROFILE_LAYER_H_UNSUPPORTED', 'logic.handlers');

    const walkProfile = (node, p) => {
      if (!node || typeof node !== 'object') return;
      if (typeof node.blockId === 'string') {
        if (node.blockId === 'rawHtml') {
          if (caps.rawHtml !== true) add('PROFILE_RAWHTML_UNSUPPORTED', `${p}.blockId`);
        } else if (!blockSet.has(node.blockId)) {
          add('PROFILE_BLOCK_UNSUPPORTED', `${p}.blockId`);
        }
      }
      if (typeof node.componentRef === 'string' && !componentSet.has(node.componentRef)) {
        add('PROFILE_COMPONENT_UNSUPPORTED', `${p}.componentRef`);
      }
      if (node.actions && typeof node.actions === 'object') {
        for (const [trigger, act] of Object.entries(node.actions)) {
          if (act && typeof act.type === 'string' && !actionSet.has(act.type)) {
            add('PROFILE_ACTION_UNSUPPORTED', `${p}.actions.${trigger}.type`);
          }
        }
      }
      if (Array.isArray(node.children)) node.children.forEach((c, i) => walkProfile(c, `${p}.children[${i}]`));
      if (node.repeat && Array.isArray(node.repeat.empty)) {
        node.repeat.empty.forEach((c, i) => walkProfile(c, `${p}.repeat.empty[${i}]`));
      }
      if (node.slots && typeof node.slots === 'object') {
        for (const [slotName, list] of Object.entries(node.slots)) {
          if (Array.isArray(list)) list.forEach((c, i) => walkProfile(c, `${p}.slots.${slotName}[${i}]`));
        }
      }
    };
    docBlocks.forEach((n, i) => walkProfile(n, `blocks[${i}]`));
  }

  return findings;
}
