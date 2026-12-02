import { checkFixture } from '@portfolio/demo';
import { mosaicRuntime } from '@portfolio/mosaic-core';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// S6: each app validates its recorded fixtures against its OWN registry (domain components exist only here).
it('every recorded Mosaic fixture passes integrity and validates against the Mosaic registry', async () => {
  const dir = join(import.meta.dirname, 'recorded');
  const files = readdirSync(dir).filter((f) => f.endsWith('.recorded.json'));
  expect(files.length).toBeGreaterThanOrEqual(9);
  const registry = mosaicRuntime().registry;
  for (const f of files)
    expect(await checkFixture(JSON.parse(readFileSync(join(dir, f), 'utf8')), registry), f).toEqual(
      { ok: true, problems: [] },
    );
});
