// Records the Mosaic journey into versioned demo fixtures (S6) by driving the real API over HTTP.
//   bun scripts/record.ts [--date 2026-12-01]
// The composer is the deterministic stand-in, so fixtures are labelled generator "scripted", never "model".
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { recordFixture } from '@portfolio/demo';
import { FACTS, requestFor, SIDE_SCENARIOS, SIGNATURE_JOURNEY } from '@portfolio/mosaic-core';
import { createApp } from '../src/app.js';
import { runOverHttp } from '../src/journey-client.js';

const dateArg = process.argv.indexOf('--date');
const recordedAt =
  dateArg > 0 ? (process.argv[dateArg + 1] as string) : new Date().toISOString().slice(0, 10);
const expires = new Date(`${recordedAt}T00:00:00Z`);
expires.setUTCDate(expires.getUTCDate() + 90);
const outDir = join(import.meta.dirname, '..', '..', 'web', 'src', 'recorded');

const server = createApp({ sessionSecret: 'r'.repeat(40) }).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
let n = 0;
for (const group of [SIGNATURE_JOURNEY, SIDE_SCENARIOS]) {
  for (const step of await runOverHttp(base, group)) {
    if (step.settled.outcome !== 'pass')
      throw new Error(`"${step.message}" did not pass: ${step.settled.reason}`);
    const fixture = await recordFixture({
      request: requestFor(step.message, step.stateBefore),
      spec: step.settled.spec,
      recordedAt,
      expiresAt: expires.toISOString().slice(0, 10),
      generator: {
        kind: 'scripted',
        note: 'Mosaic Phase 4 harness: Mastra tool loop with the deterministic stand-in composer over the fixture fact set. Not model output.',
      },
      provenance: FACTS.sources
        .filter((s) => step.settled.spec.sources.some((x) => x.id === s.id))
        .map((s) => ({
          sourceId: s.id,
          provider: s.provider,
          licence: s.licence,
          retrievedAt: s.retrievedAt,
        })),
      timingMs: step.ndjson
        .trim()
        .split('\n')
        .map((_, i) => (i === 0 ? 120 : 45)),
    });
    const file = join(
      outDir,
      `${String(++n).padStart(2, '0')}-${slug(step.message)}.recorded.json`,
    );
    writeFileSync(file, JSON.stringify(fixture, null, 2) + '\n');
    console.log(`recorded ${file.split('/').slice(-1)[0]} (${fixture.key})`);
  }
}
server.close();
