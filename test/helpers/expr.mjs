import assert from 'node:assert/strict';

export const lit = (value) => ({ kind: 'literal', value });
export const pathNode = (path) => ({ kind: 'path', path });
export const op = (name, ...args) => ({ kind: 'op', op: name, args });
export const call = (fn, ...args) => ({ kind: 'call', fn, args });
export const iff = (test, thenNode, elseNode) => ({
  kind: 'if',
  test,
  then: thenNode,
  else: elseNode,
});

export function captureError(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  assert.fail('expected expression to throw');
}

export function assertExprError(fn, code, checks = {}) {
  const error = captureError(fn);
  assert.equal(error?.code, code, `expected ${code}, got ${JSON.stringify(error)}`);
  assert.equal(typeof error?.message, 'string');
  if ('nodePath' in checks) assert.equal(error.nodePath, checks.nodePath);
  if ('path' in checks) assert.equal(error.path, checks.path);
  if (checks.pathPattern !== undefined) {
    const candidate = error.path ?? error.nodePath ?? '';
    assert.match(candidate, checks.pathPattern);
  }
  if ('suggestions' in checks) assert.deepEqual(error.suggestions, checks.suggestions);
  return error;
}
