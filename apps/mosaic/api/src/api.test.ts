import { SIDE_SCENARIOS, SIGNATURE_JOURNEY } from '@portfolio/mosaic-core';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { runOverHttp } from './journey-client.js';

const server = createApp({ sessionSecret: 'k'.repeat(40) }).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
afterAll(() => server.close());

describe('Mosaic harness: request → intent → tools → NDJSON → validation (over HTTP, Mastra, $0)', () => {
  it('runs the signature journey with every step valid first time and 0 invalid preview states', async () => {
    const steps = await runOverHttp(base, SIGNATURE_JOURNEY);
    for (const s of steps) {
      expect(s.stats, s.message).toMatchObject({ ended: true, invalidStates: 0, rejectedLines: 0 });
      expect(s.settled.outcome, s.message).toBe('pass');
    }
    expect(steps.map((s) => s.settled.spec.intent.label)).toEqual([
      'discover',
      'understand',
      'compare',
      'connect',
      'curate',
      'refine exhibition',
    ]);
    // Server-owned revisions increase per session surface.
    expect(steps.map((s) => s.settled.spec.revision)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('answers the side scenarios honestly', async () => {
    const [albers, influence, ticket] = await runOverHttp(base, SIDE_SCENARIOS);
    expect(albers?.settled.spec.nodes[0]?.type).toBe('Clarify');
    expect(influence?.ndjson).toContain('No documented link');
    expect(ticket?.settled.spec.nodes[0]?.type).toBe('LimitationNotice');
  });

  it('reports recorded mode and live off', async () => {
    const health = await (await fetch(`${base}/api/health`)).json();
    expect(health).toMatchObject({
      mode: 'recorded',
      composer: 'deterministic stand-in',
      live: { live: false, reason: 'disabled' },
    });
    expect(JSON.stringify(health)).not.toMatch(/token|secret":"/i);
  });

  it('refuses composition without a session', async () => {
    const res = await fetch(`${base}/api/compose`, {
      method: 'POST',
      body: JSON.stringify({ message: 'Show me Bauhaus' }),
    });
    expect(res.status).toBe(401);
  });
});
