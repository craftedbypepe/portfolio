import { createRuntime, readNdjson, settleStream, toNdjson, type UISpec } from '@portfolio/genui';
import { describe, expect, it } from 'vitest';
import {
  checkFixture,
  ExpiredFixtureError,
  fixtureStatus,
  noRecordingSpec,
  playFixture,
  recordFixture,
  RecordedLibrary,
} from './index.js';

const rt = createRuntime();
const NOW = new Date('2026-12-01T12:00:00Z');
const spec: UISpec = {
  schemaVersion: '1.0',
  surfaceId: 'main',
  revision: 1,
  intent: { label: 'understand', confidence: 'high' },
  root: 't',
  nodes: [{ id: 't', type: 'Text', props: { text: 'A recorded answer.', tone: 'body' } }],
  sources: [],
  actions: [],
};
const request = {
  model: 'claude-sonnet-5-5',
  promptVersion: 'mosaic-compose-v0',
  payload: { step: 1 },
  question: 'Tell me about Bauhaus',
};
const make = (over: Partial<Parameters<typeof recordFixture>[0]> = {}) =>
  recordFixture({
    request,
    spec,
    recordedAt: '2026-12-01',
    expiresAt: '2027-03-01',
    generator: { kind: 'hand-authored', note: 'Phase 4 test fixture' },
    provenance: [],
    ...over,
  });
const read = async (s: ReadableStream<Uint8Array>) =>
  new TextDecoder().decode(new Uint8Array(await new Response(s).arrayBuffer()));

describe('recorded fixtures (S6)', () => {
  it('records with a computed key and passes the integrity check', async () => {
    const f = await make();
    expect(f.key).toMatch(/^[0-9a-f]{16}$/);
    expect(await checkFixture(f, rt.registry)).toEqual({ ok: true, problems: [] });
  });

  it('detects a tampered key, a bad final spec and a missing end unit', async () => {
    const f = await make();
    expect((await checkFixture({ ...f, key: '0000000000000000' }, rt.registry)).problems).toContain(
      'key does not match demoKey(request)',
    );
    const broken = {
      ...f,
      ndjson: toNdjson({ ...spec, nodes: [{ id: 't', type: 'Script', props: {} }] }),
    };
    expect((await checkFixture(broken, rt.registry)).problems.join()).toMatch(
      /final spec invalid: unknown_component/,
    );
    expect(
      (await checkFixture({ ...f, ndjson: f.ndjson.replace('{"end":true}\n', '') }, rt.registry))
        .problems,
    ).toContain('the stream must end with an end unit');
    expect(
      (await checkFixture({ ...f, generator: { kind: 'model', note: 'x' } }, rt.registry)).problems,
    ).toContain('model-generated fixtures must name the model');
  });

  it('plays back byte-identically on every run, through the same validator as live mode', async () => {
    const f = await make();
    const a = await read(playFixture(f, { now: NOW }));
    const b = await read(playFixture(f, { now: NOW }));
    expect(a).toBe(b);
    expect(a).toBe(f.ndjson);
    const result = await readNdjson(playFixture(f, { now: NOW }), rt.assembler());
    expect(settleStream(rt.registry, result, null)).toMatchObject({ outcome: 'pass', spec });
  });

  it('flags expiring fixtures and refuses expired ones', async () => {
    const f = await make({ expiresAt: '2026-12-20' });
    expect(fixtureStatus(f, NOW)).toBe('expiring');
    expect(fixtureStatus(f, new Date('2026-12-20T00:00:00Z'))).toBe('expired');
    expect(() => playFixture(f, { now: new Date('2026-12-21T00:00:00Z') })).toThrow(
      ExpiredFixtureError,
    );
  });

  it('looks fixtures up by request; unknown and expired requests get honest answers', async () => {
    const lib = new RecordedLibrary([await make()]);
    expect(await lib.lookup(request, NOW)).toMatchObject({ kind: 'recorded', status: 'valid' });
    expect(await lib.lookup({ ...request, question: 'Book me a ticket' }, NOW)).toMatchObject({
      kind: 'none',
    });
    expect(await lib.lookup(request, new Date('2027-04-01'))).toMatchObject({
      kind: 'expired',
      expiresAt: '2027-03-01',
    });
    expect(
      () =>
        new RecordedLibrary(
          [spec as never, spec as never].map(() => ({ key: 'aaaaaaaaaaaaaaaa' }) as never),
        ),
    ).toThrow(/Duplicate/);
  });

  it('the no-recording fallback is deterministic and valid', () => {
    const s = noRecordingSpec('main', [{ id: 'step-1', label: 'Open Bauhaus' }]);
    expect(rt.validate(s).ok).toBe(true);
    expect(JSON.stringify(noRecordingSpec('main', [{ id: 'step-1', label: 'Open Bauhaus' }]))).toBe(
      JSON.stringify(s),
    );
  });
});
