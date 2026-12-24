import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReady } from './isReady.mjs';

test('ready returns true', () => assert.equal(isReady('ready'), true));
test('empty returns false', () => assert.equal(isReady(''), false));
test('blocked returns false', () => assert.equal(isReady('blocked'), false));
test('case mismatch returns false', () => {
  assert.equal(isReady('Ready'), false);
  assert.equal(isReady('READY'), false);
});
