import { createRuntime, SurfaceStore, type UISpec } from '@portfolio/genui';
import { afterAll, describe, expect, it } from 'vitest';
import { upstashClient, UpstashSurfaceStateStore } from './index.js';
import { RespClient, upstashFetch } from './test/redis.js';

const REDIS_URL = process.env['REDIS_URL'];
let resp: RespClient | null = null;
afterAll(() => resp?.close());

const spec = (revision: number): UISpec => ({
  schemaVersion: '1.0',
  surfaceId: 'main',
  revision,
  intent: { label: 'compare', confidence: 'high' },
  root: 'clar',
  nodes: [
    {
      id: 'clar',
      type: 'Clarify',
      props: {
        question: 'Which Albers?',
        options: [
          { id: 'josef', label: 'Josef' },
          { id: 'anni', label: 'Anni' },
        ],
        allowFreeText: false,
      },
    },
  ],
  sources: [],
  actions: [{ id: 'a_pick', kind: 'clarify_answer', componentId: 'clar', label: 'Pick' }],
});

const event = (sessionId: string, revision: number, eventId: string) => ({
  v: 1,
  eventId,
  sessionId,
  surfaceId: 'main',
  revision,
  componentId: 'clar',
  actionId: 'a_pick',
  payload: { optionId: 'anni' },
  ts: '2026-12-01T10:00:00Z',
});

describe.skipIf(!REDIS_URL)('UpstashSurfaceStateStore on real Redis (runs in CI)', () => {
  it('enforces monotonic revisions, session scoping and replay protection', async () => {
    resp ??= await RespClient.connect(REDIS_URL as string, 2);
    await resp.send(['FLUSHDB']);
    const store = new SurfaceStore(
      createRuntime().registry,
      new UpstashSurfaceStateStore(
        upstashClient('https://fake-upstash.test', 't', upstashFetch(resp)),
      ),
    );
    await store.put('ses_visitorone1', spec(1));
    await store.put('ses_visitortwo2', spec(4));
    await expect(store.put('ses_visitorone1', spec(1))).rejects.toThrow(/non-monotonic/);
    const id = '00000000-0000-4000-8000-000000000001';
    const verdicts = await Promise.all(
      [1, 2, 3].map(() => store.handle(event('ses_visitorone1', 1, id))),
    );
    expect(verdicts.filter((v) => v.accepted)).toHaveLength(1);
    expect(
      await store.handle(event('ses_visitortwo2', 4, '00000000-0000-4000-8000-000000000002')),
    ).toMatchObject({ accepted: true });
    await store.put('ses_visitorone1', spec(2));
    expect(
      await store.handle(event('ses_visitorone1', 1, '00000000-0000-4000-8000-000000000003')),
    ).toMatchObject({ code: 'stale_revision' });
  });
});
