import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, hashContent, sha256Hex } from '../src/runtime/index.ts';

test('hash: sha256Hex matches standard SHA-256 vectors (UTF-8 and block boundaries)', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex('a'.repeat(55)), '9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318');
  assert.equal(sha256Hex('a'.repeat(56)), 'b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a');
  assert.equal(sha256Hex('héllo 世界 😀'), '18e9cb691e303ac25bc5d374955bf4239a9f7ce6ca7895230613908612e84d78');
});

test('hash: canonicalJson sorts object keys, preserves array order and omits undefined members', () => {
  assert.equal(
    canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: 3 }, u: undefined }),
    '{"a":{"c":3,"d":[2,{"y":2,"z":1}]},"b":1}',
  );
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
});

test('hash: hashContent is a stable digest independent of object key order and sensitive to values', () => {
  assert.equal(hashContent({ b: 1, a: 2 }), hashContent({ a: 2, b: 1 }));
  assert.notEqual(hashContent({ a: 1 }), hashContent({ a: 2 }));
  assert.match(hashContent({ version: '1.0.0' }), /^[0-9a-f]{64}$/);
});
