// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { runParitySuite } from './test/parity-suite.js';

it('runtime outcomes under jsdom match the same parity file as Node', async () => {
  expect(typeof window).toBe('object');
  await expect(JSON.stringify(runParitySuite(), null, 2)).toMatchFileSnapshot('./test/parity.json');
});
