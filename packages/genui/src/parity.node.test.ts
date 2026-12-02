import { expect, it } from 'vitest';
import { runParitySuite } from './test/parity-suite.js';

it('runtime outcomes under Node match the recorded parity file', async () => {
  await expect(JSON.stringify(runParitySuite(), null, 2)).toMatchFileSnapshot('./test/parity.json');
});
